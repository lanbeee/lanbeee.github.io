// CPU inference is isolated from scrolling, the planner, and keyboard input.
// Vendored glue never fetches code or sends prompts over the network.
importScripts('../lib/needle/needle.js');
let engine = null;
let output = 0;
let active = null;
let usedTokens = 0;
let routeTrace = null;
const embeddings = new Map();
const OUTPUT_CAPACITY = 262144;
const NEEDLE_CONTEXT_BUDGET = 6200;
// Keep the ordinary contract stable. Embedding retrieval across the full
// catalogue used to hide frequency behind availability and exhaust extraction.
const NEEDLE_BASIC_TOOLS = new Set(['add_habit','add_task','change_frequency','change_duration',
  'change_availability','rename_item','get_habits','get_tasks','complete_item','delete_item','get_schedule','ask_user']);

function needleBasicTools(data){
  const source=data.tools.length <= 5 ? data.tools : data.tools.filter(tool=>NEEDLE_BASIC_TOOLS.has(tool.name));
  return source.map(tool=>{
    const parameters=tool.parameters || {type:'object',properties:{}};
    const keep=new Set([...(tool.core || []),...(parameters.required || [])]);
    // Preserve authored property order; order changes affect these small weights.
    return {...tool,parameters:{...parameters,properties:Object.fromEntries(
      Object.entries(parameters.properties || {}).filter(([key])=>keep.has(key)))}};
  });
}

function needleError(){ return engine.ccall('needle_last_error','string',[],[]) || 'Assistant runtime failed.'; }
function needleInit(system, tools){
  const nativeTools = tools.map(({name,description,parameters})=>({name,description,parameters}));
  engine._needle_reset();
  const n = engine.ccall('needle_init','number',['string','string','number'],[system,JSON.stringify(nativeTools),0]);
  if(n < 0)throw new Error(needleError());
  usedTokens = n;
  if(n > NEEDLE_CONTEXT_BUDGET)throw new Error('This part has too many settings for one model pass. Split it into smaller parts.');
}
function needleComplete(text, maxNewTokens = 768){
  const budget = Math.max(16, Math.min(768, Number(maxNewTokens) || 768));
  if(usedTokens + Math.ceil(text.length / 2) + budget > 8192)throw new Error('This conversation needs a fresh context. Try the unfinished part again.');
  const n = engine.ccall('needle_complete','number',
    ['string','number','number','number','number','number'],[text,0,0,budget,output,OUTPUT_CAPACITY]);
  if(n < 0)throw new Error(needleError());
  const result = JSON.parse(engine.UTF8ToString(output));
  // Native failures can arrive as JSON as well as a negative return code.
  // Both must use the same recovery/clarification path below.
  if(result.success === false || result.type === 'error')throw new Error(result.error || 'The assistant could not complete this request.');
  result._promptTokens = usedTokens + Math.ceil(text.length / 2);
  usedTokens = result._promptTokens + budget;
  return result;
}

// The index contains only static setting descriptions. Query embeddings
// always come from this worker. Use the exact pinned model and label text,
// falling back to local computation offline or after a catalog change.
// Verify SHA-256 directly instead of fetch({integrity}) so Capacitor WebViews
// (capacitor://localhost/) reuse the static index reliably instead of
// recomputing ~50+ field embeddings from scratch in WASM.
const FIELD_INDEX_SHA256 = 'UWIYSXoOKkhvAtMPOqRu6iKx5Ele6mz2fXIw4hzMpCg=';
let fieldIndex = null;
let fieldIndexHashFailed = false;
async function needleLoadFieldIndex(revision){
  if(!revision||fieldIndex||fieldIndexHashFailed)return;
  if(!(globalThis.crypto && crypto.subtle))return;
  try{
    const response=await fetch('../lib/needle/field-index.json',{
      signal:typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined
    });
    if(!response.ok)return;
    const rawBytes=await response.arrayBuffer();
    const digest=await crypto.subtle.digest('SHA-256',rawBytes);
    const b64=btoa(String.fromCharCode(...new Uint8Array(digest)));
    if(b64!==FIELD_INDEX_SHA256){fieldIndexHashFailed=true;return;}
    const index=JSON.parse(new TextDecoder().decode(rawBytes));
    if(index.revision!==revision){fieldIndexHashFailed=true;return;}
    const loaded=new Map();
    for(const [text,encoded] of Object.entries(index.fields)){
      const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
      loaded.set(text,new Float32Array(bytes.buffer));
    }
    fieldIndex=loaded;
  }catch(_){}
}
function needleFieldEmbedding(text){
  return fieldIndex?.get(text) || needleEmbedding(text);
}

function needleEmbedding(text){
  if(embeddings.has(text))return embeddings.get(text);
  const types = ['string','number','number','number','number'];
  const n = engine.ccall('needle_embed','number',types,[text,0,0,0,0]);
  if(n <= 0)throw new Error(needleError());
  const ptr = engine._malloc(n * 4);
  if(!ptr)throw new Error('Not enough memory for the assistant.');
  try{
    if(engine.ccall('needle_embed','number',types,[text,0,0,ptr,n]) < 0)throw new Error(needleError());
    const raw = new Float32Array(engine.HEAPU8.buffer,ptr,n);
    let sumSq = 0;
    for(let i = 0; i < n; i++)sumSq += raw[i] * raw[i];
    const inv = 1 / (Math.sqrt(sumSq) || 1);
    const normalized = new Float32Array(n);
    for(let i = 0; i < n; i++)normalized[i] = raw[i] * inv;
    // Bound memory across many conversations (~12 MB max at 1024 x 3072 f32);
    // model state itself is retained.
    if(embeddings.size >= 1024)embeddings.clear();
    embeddings.set(text,normalized);
    return normalized;
  }finally{ engine._free(ptr); }
}
function needleDot(a, b){
  let sum = 0;
  const len = Math.min(a.length, b.length);
  for(let i = 0; i < len; i++)sum += a[i] * b[i];
  return sum;
}
function needleSimilarity(query, text){
  return needleDot(query, needleEmbedding(text));
}
function needleCenterVector(vec, mean){
  const n = vec.length;
  const out = new Float32Array(n);
  let sumSq = 0;
  for(let i = 0; i < n; i++){
    const v = vec[i] - mean[i];
    out[i] = v;
    sumSq += v * v;
  }
  const inv = 1 / (Math.sqrt(sumSq) || 1);
  for(let i = 0; i < n; i++)out[i] *= inv;
  return out;
}

// The model selects tools. Embeddings rank only optional fields inside those
// selected schemas; they never decide whether an action or feature is relevant.
function needleSelectTools(data, selected=data.tools){
  const query=needleEmbedding(data.request);
  const choices=selected.filter(tool=>tool.name !== 'ask_user');
  const ask=data.tools.find(tool=>tool.name === 'ask_user');
  if(ask)choices.push(ask);
  let toolBudget=0;
  const compact = (schema, core=[])=>{
    if(!schema.properties){
      return schema.items ? {...schema,items:compact(schema.items)} : schema;
    }
    const entries = Object.entries(schema.properties);
    const keep = new Set([...(schema.required || []),...core]);
    // Nested filters and bulk-edit groups are real capabilities. Rank them
    // alongside scalar fields instead of silently removing their grammar.
    const ranked = entries.filter(([key])=>!keep.has(key))
      .map(([key,value])=>({key,score:needleSimilarity(query,`${key}: ${value.description || key}`)}))
      .sort((a,b)=>b.score-a.score);
    for(const row of ranked.slice(0,toolBudget))keep.add(row.key);
    const ordered=[...new Set([...core,...(schema.required || []),...keep])].filter(key=>schema.properties[key]);
    return {...schema,properties:Object.fromEntries(ordered.map(key=>[key,compact(schema.properties[key])]))};
  };
  return choices.map(tool=>{
    toolBudget=tool.closed || ['add_habit','add_task','create_reminder','get_schedule','get_week_schedule','get_habits','get_tasks'].includes(tool.name) ? 0 : 3;
    return {...tool,parameters:compact(tool.parameters,tool.core)};
  });
}

function needleSplit(request){
  needleInit('',[{name:'requests',description:'Extract the separate requests in order. Keep all details of each item together.',
    parameters:{type:'object',required:['steps'],properties:{steps:{type:'array',items:{type:'string',description:'Exact text of a request, copied verbatim.'}}}}}]);
  const raw = needleComplete('Extract the requests record from this text: '+request);
  // This is non-executable extraction metadata. Boundaries are checked against
  // the original text on the main thread; no extracted instruction is executed.
  const calls = [...(raw.function_calls || []),...(raw.suppressed_calls || [])];
  return {steps:calls.flatMap(call=>call.arguments?.steps || []).filter(x=>typeof x === 'string')};
}

// Choose an operation with identity-only schemas before exposing its fields.
// Every feature competes with ordinary actions and ask_user can always decline.
function needleRouteTools(data){
  const ask=data.tools.find(tool=>tool.name === 'ask_user');
  const menu=tools=>tools.map(tool=>{
    if(tool.name === 'ask_user')return tool;
    const properties=Object.fromEntries(Object.entries(tool.parameters?.properties || {}).filter(([key,value])=>
      ['name','query','date','kind','action','search'].includes(key) && value.type === 'string'));
    return {...tool,parameters:{type:'object',properties,required:(tool.parameters?.required || []).filter(key=>properties[key])}};
  });
  const groups=[];
  for(const tool of data.tools){
    const name=tool.closed && tool.canonical === 'draft_item' ? 'change_item' : tool.name;
    if(groups.some(row=>row.name === name))continue;
    groups.push({...tool,name,description:name === 'change_item'
      ? 'Change or rename an existing task or habit: duration, frequency, weekdays, hours, due date, priority, type, or other settings.' : tool.description});
  }
  const system=data.routingSystem || data.system;
  needleInit(system,menu(groups));
  const route=needleComplete(data.request);
  const candidates=raw=>[...(raw.function_calls || []),...(raw.suppressed_calls || [])];
  routeTrace={confidence:route.confidence,reasoning:route.reasoning,tools:candidates(route).map(call=>call.name)};
  const selected=[];
  for(const call of candidates(route)){
    let tool=data.tools.find(tool=>tool.name === call.name && tool.name !== 'ask_user');
    if(!tool)continue;
    if(tool.name === 'change_item'){
      const edits=data.tools.filter(row=>row.name === 'change_item' || (row.closed && row.canonical === 'draft_item') || row.name === 'ask_user');
      needleInit(system,menu(edits));
      const detail=needleComplete(data.request);
      routeTrace.detail={confidence:detail.confidence,reasoning:detail.reasoning,tools:candidates(detail).map(call=>call.name)};
      tool=candidates(detail).map(call=>edits.find(row=>row.name === call.name)).find(Boolean);
      if(tool?.name === 'ask_user')return {result:detail,tools:edits};
    }
    if(tool)selected.push(tool);
  }
  if(!selected.length)return {result:route,tools:ask ? [ask] : []};
  const tools=needleSelectTools(data,[...new Set(selected)].slice(0,2));
  const concrete=tools.filter(tool=>tool.name !== 'ask_user');
  if(concrete.length && concrete.every(tool=>!Object.keys(tool.parameters.properties || {}).length)){
    return {tools,result:{success:true,confidence:route.confidence,function_calls:concrete.map(tool=>({name:tool.name,arguments:{}}))}};
  }
  return {tools};
}

function needleRun(data){
  const key = JSON.stringify([data.request,data.system]);
  const allowed = new Set(data.tools.map(t=>t.name));
  const same = active && active.key === key && active.tools.every(t=>allowed.has(t.name))
    && active.results.every((r,i)=>data.results[i] === r)
    && (data.results.length > active.results.length || data.repair);
  if(!same){
    let tools=needleBasicTools(data);
    if(!tools?.length){active=null;return {success:true,function_calls:[]};}
    needleInit(data.system,tools);
    let result=needleComplete(data.request);
    const candidates=[...(result.function_calls || []),...(result.suppressed_calls || [])];
    // The host validates and normalizes candidate values. A converted unit or
    // frequency can be grounded there even when the native literal check held it.
    const actionable=candidates.some(call=>call.name !== 'ask_user' && tools.some(tool=>tool.name === call.name));
    routeTrace=null;
    if(!actionable && !data.results.length){
      const route=needleRouteTools(data);
      tools=route.tools;
      result=route.result;
      if(!result){needleInit(data.system,tools);result=needleComplete(data.request);}
    }
    active={key,tools,results:[]};
    for(const row of data.results.slice(-2))result=needleComplete(needleResultFacts(row));
    if(data.repair)result=needleComplete(data.repair);
    active.results=data.results.slice();
    result._route=routeTrace;
    return result;
  }
  let result;
  for(const row of data.results.slice(active.results.length))result=needleComplete(needleResultFacts(row));
  if(data.repair)result=needleComplete(data.repair);
  active.results=data.results.slice();
  return result;
}

function needleResultFacts(text){
  try{
    const row = JSON.parse(text);
    delete row.hint;
    // Keep valid JSON and complete names. Do not slice a serialized payload in
    // the middle of a field. The full authoritative result remains in Tings.
    if(Array.isArray(row.items))row.items = row.items.slice(0,12);
    if(typeof row.text === 'string' && row.text.length > 5000)row.text = row.text.slice(0,5000);
    return JSON.stringify(row);
  }catch(_){ return String(text).slice(0,5000); }
}

// Serialize messages even when a caller posts while the asynchronous WASM boot
// is finishing. Each worker has exactly one non-thread-safe model instance.
let queue = Promise.resolve();
self.onmessage = event=>{
  const data = event.data;
  queue = queue.then(async()=>{
    try{
      if(data.type === 'load'){
        engine = await createNeedle({wasmBinary:new Uint8Array(data.wasm), print:()=>{}, printErr:()=>{}});
        const bytes = new Uint8Array(data.model);
        const ptr = engine._malloc(bytes.length);
        if(!ptr)throw new Error('Not enough memory to load the assistant.');
        try{
          engine.HEAPU8.set(bytes,ptr);
          if(engine._needle_load(ptr,BigInt(bytes.length)) < 0)throw new Error(needleError());
        }finally{ engine._free(ptr); }
        output = engine._malloc(OUTPUT_CAPACITY);
        if(!output)throw new Error('Not enough memory to run the assistant.');
        self.postMessage({id:data.id,result:true});
      }else if(data.type === 'split'){
        if(!engine)throw new Error('The assistant is not loaded.');
        self.postMessage({id:data.id,result:needleSplit(data.request)});
      }else if(data.type === 'extract'){
        if(!engine)throw new Error('The assistant is not loaded.');
        // A separate one-field record cannot execute an action. The host
        // validates its value before merging it into the original candidate.
        active=null;
        needleInit(data.system,[{name:data.field,description:`Extract the ${data.field} record.`,
          parameters:{type:'object',properties:{[data.field]:{type:'string',description:data.description,
            ...(data.values?.length ? {enum:data.values} : {})}},required:[data.field]}}]);
        self.postMessage({id:data.id,result:needleComplete(`Extract the ${data.field} record from this text: ${data.request}`)});
      }else if(data.type === 'rankFields'){
        if(!engine)throw new Error('The assistant is not loaded.');
        active=null;
        await needleLoadFieldIndex(data.revision);
        const fields=Array.isArray(data.fields) ? data.fields.slice(0,80) : [];
        const queries=Array.isArray(data.queries) ? data.queries.slice(0,13) : [];
        const indexedFields=fields.filter(field=>fieldIndex?.has(field.text)).length;
        const topK=Math.max(1, Math.min(10, Number(data.topK) || 3));
        const useCenter=Boolean(data.center) && fields.length >= 2;
        if(useCenter){
          // Mean-centering removes Needle 3's narrow decoder anisotropy cone
          // (~0.86-0.94 raw baseline cosine) so genuine semantic matches stand
          // cleanly above background noise.
          const fieldVecs=fields.map(field=>needleFieldEmbedding(String(field.text)));
          const dim=fieldVecs[0]?.length || 0;
          const mean=new Float32Array(dim);
          for(const vec of fieldVecs)for(let i=0;i<dim;i++)mean[i]+=vec[i] / fieldVecs.length;
          const centeredFields=fieldVecs.map(vec=>needleCenterVector(vec, mean));
          const rankings=queries.map(text=>{
            const qCentered=needleCenterVector(needleEmbedding(String(text)), mean);
            return fields.map((field, idx)=>({id:field.id,score:needleDot(qCentered, centeredFields[idx])}))
              .sort((a,b)=>b.score-a.score).slice(0,topK);
          });
          self.postMessage({id:data.id,result:{rankings,indexedFields,centered:true}});
        }else{
          const rankings=queries.map(text=>{
            const query=needleEmbedding(String(text));
            return fields.map(field=>({id:field.id,score:needleDot(query,needleFieldEmbedding(String(field.text)))}))
              .sort((a,b)=>b.score-a.score).slice(0,topK);
          });
          self.postMessage({id:data.id,result:{rankings,indexedFields}});
        }
      }else if(data.type === 'focus'){
        if(!engine)throw new Error('The assistant is not loaded.');
        // A bounded routing menu or extraction schema, then a reset. The host checks the
        // original request. This pass cannot call the general tool catalog.
        active=null;
        const tools=Array.isArray(data.tools) ? data.tools.slice(0,16) : [];
        needleInit(data.system || '', tools);
        const startedAt = Date.now();
        const result = needleComplete(String(data.request || ''), data.maxNewTokens);
        result._inference = {startedAt, endedAt:Date.now(), heapBytes:engine.HEAPU8.byteLength};
        self.postMessage({id:data.id,result});
      }else if(data.type === 'complete'){
        if(!engine)throw new Error('The assistant is not loaded.');
        self.postMessage({id:data.id,result:needleRun(data)});
      }
    }catch(err){
      active=null;
      const error=String(err.message || err);
      if(data.type === 'complete' && /token budget|context|too many settings/i.test(error)){
        self.postMessage({id:data.id,result:{success:true,_needleIssue:error,function_calls:[{name:'ask_user',arguments:{
          question:'Could you restate this part in one short sentence? I couldn’t reliably finish reading it.'
        }}]}});
      }else self.postMessage({id:data.id,error});
    }
  });
};
