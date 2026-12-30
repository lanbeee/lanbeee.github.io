// Optional on-device Needle 3. Only an explicit download action fetches weights.
// The WASM runtime ships with the app (executable code is never downloaded).
// Assets have an immutable revision, exact size and SHA-256; app updates keep
// this separate cache. Requests and habit data never leave the device.
const ASSISTANT_NEEDLE_CACHE = 'tings-needle-v1';
const ASSISTANT_NEEDLE_BASE = 'https://huggingface.co/Cactus-Compute/needle3/resolve/d6c7d6a2e9655505e0f8e23339356dd1705900eb/';
const ASSISTANT_NEEDLE_ASSETS = [
  {path:'wasm/needle.wasm', bundled:'./lib/needle/needle.wasm', size:930545, sha:'7b73d09c17923bf81d6bdb82e19b3c343b8994f83d512ddec52eec9f6b029802'},
  {path:'needle3.cact', size:35335380, sha:'c9d915eca282ed42d1a09b143b592adb4cc6744ffe2d294adf5cfc5548170c38'}
];
let _assistantNeedleState = {phase:'missing', progress:0, error:''};
let _assistantNeedleDownload = null;
let _assistantNeedleDownloadAbort = null;
let _assistantNeedleWorker = null;
let _assistantNeedleReady = null;
let _assistantNeedleSerial = 0;
let _assistantNeedleGeneration = 0;
const _assistantNeedlePending = new Map();
let _assistantNeedlePrimaryEpoch = 0;
let _assistantNeedlePoolEpoch = 0;
let _assistantNeedleFocusLanes = [];
const _assistantNeedleFocusWaiting = [];
let _assistantNeedleNativeAvail = null;
let _assistantNeedleNativeProgressSub = null;
let _assistantNeedleVerifiedSession = false;

function assistantNeedleNativeBridge(){
  return typeof window !== 'undefined' && window.TingsNative && window.TingsNative.needle || null;
}

async function assistantNeedleUseNative(){
  const bridge = assistantNeedleNativeBridge();
  if(!bridge){ _assistantNeedleNativeAvail = null; return false; }
  if(_assistantNeedleNativeAvail && _assistantNeedleNativeAvail.bridge === bridge){
    return _assistantNeedleNativeAvail.available;
  }
  try{
    const caps = await bridge.capabilities();
    const available = Boolean(caps && caps.available);
    _assistantNeedleNativeAvail = {bridge, available};
    return available;
  }catch(_){
    _assistantNeedleNativeAvail = {bridge, available:false};
    return false;
  }
}

function assistantNeedleBindNativeProgress(bridge){
  if(_assistantNeedleNativeProgressSub && _assistantNeedleNativeProgressSub.bridge === bridge)return;
  if(typeof bridge.onDownloadProgress !== 'function')return;
  _assistantNeedleNativeProgressSub = {bridge};
  try{
    bridge.onDownloadProgress(ev=>{
      if(!ev)return;
      if(ev.phase === 'downloading'){
        assistantNeedleState({phase:'downloading', progress:Math.min(99, Number(ev.progress) || 0), error:''});
      }else if(ev.phase === 'ready' || ev.phase === 'loaded'){
        assistantNeedleState({phase:'downloaded', progress:100, error:''});
      }else if(ev.phase === 'error'){
        assistantNeedleState({phase:'error', error:ev.error || 'Could not download the assistant.'});
      }else if(ev.phase === 'missing'){
        assistantNeedleState({phase:'missing', progress:0, error:''});
      }
    });
  }catch(_){}
}
// Adaptive lane cap. Every extra WASM runtime holds its own heap, so phones
// get fewer lanes than desktops: 1 on a native WebView or a ≤4 GB device,
// 2 on a 4–8 GB phone, 3 on desktop browsers. Computed once per load; the
// native Needle engine (when installed) owns its own concurrency and caps the
// pool outright.
function assistantNeedleWorkerLimit(){
  if(assistantNeedleWorkerLimit._limit != null)return assistantNeedleWorkerLimit._limit;
  let limit = 3;
  try{
    const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : '';
    const native = typeof window !== 'undefined' && Boolean(window.TingsNative?.isNative);
    const mobile = native || /Android|iPhone|iPad|iPod/i.test(ua);
    if(native)limit = 1;
    else if(mobile){
      let ramMb = 0;
      try{ ramMb = Number(window.TingsNative?.device?.totalRamMb) || 0; }catch(_){}
      if(!ramMb && typeof navigator !== 'undefined' && navigator.deviceMemory)ramMb = navigator.deviceMemory * 1024;
      limit = ramMb && ramMb <= 4096 ? 1 : 2;
    }
  }catch(_){ limit = 3; }
  assistantNeedleWorkerLimit._limit = limit;
  return limit;
}

function assistantNeedleState(next){
  if(next){
    _assistantNeedleState = {..._assistantNeedleState, ...next};
    document.dispatchEvent(new CustomEvent('tings-needle-state'));
  }
  return _assistantNeedleState;
}

async function assistantNeedleHasDownload(){
  if(await assistantNeedleUseNative()){
    const st = await assistantNeedleNativeBridge().status();
    return Boolean(st && (st.phase === 'ready' || st.phase === 'loaded'));
  }
  if(!globalThis.caches)return false;
  // Reading status must not create an empty model cache on every app visit.
  if(!(await caches.has(ASSISTANT_NEEDLE_CACHE)))return false;
  const cache = await caches.open(ASSISTANT_NEEDLE_CACHE);
  for(const asset of ASSISTANT_NEEDLE_ASSETS){
    if(!(await cache.match(ASSISTANT_NEEDLE_BASE + asset.path)))return false;
  }
  return true;
}

async function assistantNeedleCheckDownload(){
  if(_assistantNeedleDownload)return;
  try{
    if(await assistantNeedleUseNative()){
      const st = await assistantNeedleNativeBridge().status();
      if(_assistantNeedleDownload)return;
      const phase = st && (st.phase === 'ready' || st.phase === 'loaded') ? 'downloaded'
        : st && st.phase === 'downloading' ? 'downloading'
        : st && st.phase === 'error' ? 'error' : 'missing';
      assistantNeedleState({phase, progress:phase === 'downloaded' ? 100 : (Number(st && st.progress) || 0), error:String(st && st.error || '')});
      return;
    }
    const ready = await assistantNeedleHasDownload();
    if(!_assistantNeedleDownload)assistantNeedleState({phase:ready ? 'downloaded' : 'missing', error:''});
  }catch(_){
    assistantNeedleState({phase:'missing', error:'Device storage is unavailable. Allow site storage to download the assistant.'});
  }
}

async function assistantNeedleVerify(asset, bytes){
  if(bytes.byteLength !== asset.size)throw new Error('Assistant download was incomplete. Try downloading again.');
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  const sha = Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2,'0')).join('');
  if(sha !== asset.sha)throw new Error('Assistant download could not be verified. Try downloading again.');
}

function assistantNeedleDownload(){
  if(_assistantNeedleDownload)return _assistantNeedleDownload;
  const controller = new AbortController();
  _assistantNeedleDownloadAbort = controller;
  assistantNeedleState({phase:'downloading', progress:0, error:''});
  _assistantNeedleDownload = (async()=>{
    if(await assistantNeedleUseNative()){
      const bridge = assistantNeedleNativeBridge();
      assistantNeedleBindNativeProgress(bridge);
      await bridge.download();
      if(controller.signal.aborted)throw new DOMException('Cancelled', 'AbortError');
      assistantNeedleState({phase:'downloaded', progress:100, error:''});
      return true;
    }
    if(!globalThis.caches || !crypto.subtle)throw new Error('The assistant needs a secure page with device storage enabled.');
    const cache = await caches.open(ASSISTANT_NEEDLE_CACHE);
    const total = ASSISTANT_NEEDLE_ASSETS.reduce((n, a) => n + a.size, 0);
    let done = 0;
    for(const asset of ASSISTANT_NEEDLE_ASSETS){
      const url = ASSISTANT_NEEDLE_BASE + asset.path;
      if(await cache.match(url)){ done += asset.size; continue; }
      const res = await fetch(asset.bundled || url, {signal:controller.signal, credentials:'omit', cache:'no-store'});
      if(!res.ok)throw new Error(`Assistant download failed (${res.status}). Try again when online.`);
      const chunks = [];
      let size = 0;
      if(res.body){
        const reader = res.body.getReader();
        try{
          while(true){
            const {value, done:ended} = await reader.read();
            if(ended)break;
            size += value.byteLength;
            if(size > asset.size)throw new Error('Assistant download has an unexpected size.');
            chunks.push(value);
            assistantNeedleState({progress:Math.min(99, Math.round((done + size) / total * 100))});
          }
        }finally{ reader.releaseLock(); }
      }else{
        chunks.push(new Uint8Array(await res.arrayBuffer()));
      }
      const bytes = await new Blob(chunks).arrayBuffer();
      await assistantNeedleVerify(asset, bytes);
      if(controller.signal.aborted)throw new DOMException('Cancelled', 'AbortError');
      await cache.put(url, new Response(bytes));
      done += asset.size;
    }
    // Persistence is best effort; browsers may still clear site storage.
    try{ if(navigator.storage?.persist)await navigator.storage.persist(); }catch(_){}
    assistantNeedleState({phase:'downloaded', progress:100, error:''});
    return true;
  })().catch(err=>{
    const cancelled = err.name === 'AbortError';
    assistantNeedleState({phase:cancelled ? 'missing' : 'error', error:cancelled ? '' : (err.name === 'QuotaExceededError'
      ? 'Not enough device storage. Free some space and try again.'
      : `Could not download the assistant. ${err.message || 'Check your connection and try again.'}`)});
    return false;
  }).finally(()=>{
    _assistantNeedleDownload = null;
    _assistantNeedleDownloadAbort = null;
  });
  return _assistantNeedleDownload;
}

function assistantNeedleCancelDownload(){
  _assistantNeedleDownloadAbort?.abort();
  const bridge = assistantNeedleNativeBridge();
  if(bridge && typeof bridge.cancelDownload === 'function'){
    try{ void bridge.cancelDownload(); }catch(_){}
  }
}

function assistantNeedleStop(reason){
  _assistantNeedleGeneration += 1;
  assistantNeedleResetRuntime(reason);
}

// A broken runtime can be restarted without cancelling the user's workflow.
// Only an explicit stop invalidates the conversation generation.
function assistantNeedleResetRuntime(reason){
  _assistantNeedlePoolEpoch += 1;
  assistantNeedleResetPrimary(reason);
  for(const lane of _assistantNeedleFocusLanes)if(lane.index)assistantNeedleResetLane(lane, reason);
  _assistantNeedleFocusLanes = [];
  for(const waiting of _assistantNeedleFocusWaiting.splice(0))waiting.reject(reason || new DOMException('Cancelled', 'AbortError'));
}

function assistantNeedleResetPrimary(reason){
  _assistantNeedlePrimaryEpoch += 1;
  if(_assistantNeedleWorker)_assistantNeedleWorker.terminate();
  _assistantNeedleWorker = null;
  _assistantNeedleReady = null;
  for(const pending of _assistantNeedlePending.values()){
    clearTimeout(pending.timer);
    pending.reject(reason || new DOMException('Cancelled', 'AbortError'));
  }
  _assistantNeedlePending.clear();
}

async function assistantNeedleRemove(){
  assistantNeedleCancelDownload();
  if(_assistantNeedleDownload)await _assistantNeedleDownload;
  assistantNeedleStop();
  _assistantNeedleVerifiedSession = false;
  if(await assistantNeedleUseNative()){
    await assistantNeedleNativeBridge().remove();
  }
  if(globalThis.caches){
    try{ await caches.delete(ASSISTANT_NEEDLE_CACHE); }catch(_){}
  }
  assistantNeedleState({phase:'missing', progress:0, error:''});
}

function assistantNeedleRequest(type, payload, transfer){
  if(_assistantNeedleNativeAvail && _assistantNeedleNativeAvail.available && _assistantNeedleNativeAvail.bridge === assistantNeedleNativeBridge()){
    const bridge = _assistantNeedleNativeAvail.bridge;
    if(type === 'split'){
      return bridge.focus({
        system:'',
        tools:[{name:'requests',description:'Extract the separate requests in order. Keep all details of each item together.',
          parameters:{type:'object',required:['steps'],properties:{steps:{type:'array',items:{type:'string',description:'Exact text of a request, copied verbatim.'}}}}}],
        request:'Extract the requests record from this text: ' + String(payload && payload.request || ''),
        maxNewTokens:768
      }).then(raw=>{
        const calls = [...(raw && raw.function_calls || []), ...(raw && raw.suppressed_calls || [])];
        return {steps:calls.flatMap(call=>call.arguments && call.arguments.steps || []).filter(x=>typeof x === 'string')};
      });
    }
    if(type === 'extract'){
      const field = String(payload && payload.field || '');
      return bridge.focus({
        system:String(payload && payload.system || ''),
        tools:[{name:field,description:`Extract the ${field} record.`,
          parameters:{type:'object',properties:{[field]:{type:'string',description:payload && payload.description || '',
            ...(payload && payload.values && payload.values.length ? {enum:payload.values} : {})}},required:[field]}}],
        request:`Extract the ${field} record from this text: ${String(payload && payload.request || '')}`,
        maxNewTokens:768
      });
    }
  }
  const id = ++_assistantNeedleSerial;
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>{
      assistantNeedleResetPrimary(new Error('The assistant took too long. Retry the unfinished part.'));
    }, 180000);
    _assistantNeedlePending.set(id, {resolve,reject,timer});
    try{ _assistantNeedleWorker.postMessage({id,type,...payload}, transfer || []); }
    catch(err){ clearTimeout(timer); _assistantNeedlePending.delete(id); reject(err); }
  });
}

function assistantNeedleEnsureReady(){
  if(_assistantNeedleReady)return _assistantNeedleReady;
  const generation = _assistantNeedleGeneration;
  const epoch = _assistantNeedlePrimaryEpoch;
  _assistantNeedleReady = (async()=>{
    if(assistantNeedleNativeBridge() && await assistantNeedleUseNative()){
      await assistantNeedleNativeBridge().load();
      if(generation !== _assistantNeedleGeneration || epoch !== _assistantNeedlePrimaryEpoch)throw new DOMException('Cancelled', 'AbortError');
      return true;
    }
    if(!(await assistantNeedleHasDownload()))throw new Error('Download the assistant first using the download button in Settings.');
    const cache = await caches.open(ASSISTANT_NEEDLE_CACHE);
    const buffers = [];
    for(const asset of ASSISTANT_NEEDLE_ASSETS){
      const res = await cache.match(ASSISTANT_NEEDLE_BASE + asset.path);
      const bytes = await res.arrayBuffer();
      try{ await assistantNeedleVerify(asset, bytes); }
      catch(err){ _assistantNeedleVerifiedSession = false; await cache.delete(ASSISTANT_NEEDLE_BASE + asset.path); assistantNeedleState({phase:'missing'}); throw err; }
      buffers.push(bytes);
    }
    _assistantNeedleVerifiedSession = true;
    if(generation !== _assistantNeedleGeneration || epoch !== _assistantNeedlePrimaryEpoch)throw new DOMException('Cancelled', 'AbortError');
    const worker = new Worker('./js/assistant-needle-worker.js');
    _assistantNeedleWorker = worker;
    worker.onmessage = event=>{
      const data = event.data || {};
      const pending = _assistantNeedlePending.get(data.id);
      if(!pending)return;
      clearTimeout(pending.timer);
      _assistantNeedlePending.delete(data.id);
      if(data.error)pending.reject(new Error(data.error));
      else pending.resolve(data.result);
    };
    worker.onerror = ()=>{if(_assistantNeedleWorker === worker)assistantNeedleResetPrimary(new Error('The on-device assistant stopped unexpectedly. Retry the unfinished part to restart it.'));};
    await assistantNeedleRequest('load', {wasm:buffers[0], model:buffers[1]}, buffers);
    return true;
  })().catch(err=>{
    if(generation === _assistantNeedleGeneration && epoch === _assistantNeedlePrimaryEpoch)assistantNeedleResetPrimary();
    throw err;
  });
  return _assistantNeedleReady;
}

// Focused extractions have independent contexts. A lease covers both boot and
// inference, so concurrent callers cannot accidentally share a native engine.
function assistantNeedleAcquireLane(){
  if(!_assistantNeedleFocusLanes.length)_assistantNeedleFocusLanes = Array.from({length:assistantNeedleWorkerLimit()},
    (_,index)=>({index, busy:false, worker:null, ready:null, epoch:0, pending:new Map()}));
  const lane = _assistantNeedleFocusLanes.find(row => !row.busy && !row.disabled);
  if(lane){lane.busy = true; return Promise.resolve(lane);}
  return new Promise((resolve,reject)=>_assistantNeedleFocusWaiting.push({resolve,reject}));
}

function assistantNeedleReleaseLane(lane){
  if(!_assistantNeedleFocusLanes.includes(lane))return;
  lane.busy = false;
  const available = _assistantNeedleFocusLanes.find(row => !row.busy && !row.disabled);
  if(available && _assistantNeedleFocusWaiting.length){
    available.busy = true;_assistantNeedleFocusWaiting.shift().resolve(available);
  }
}

function assistantNeedleResetLane(lane, reason){
  lane.epoch += 1;
  lane.worker?.terminate();lane.worker = null;lane.ready = null;
  for(const pending of lane.pending.values()){
    clearTimeout(pending.timer);pending.reject(reason || new DOMException('Cancelled', 'AbortError'));
  }
  lane.pending.clear();
}

function assistantNeedleLaneRequest(lane, type, payload, transfer){
  const id = ++_assistantNeedleSerial;
  return new Promise((resolve,reject)=>{
    const timer = setTimeout(()=>assistantNeedleResetLane(lane,
      new Error('The assistant took too long. Retry the unfinished part.')), 180000);
    lane.pending.set(id, {resolve,reject,timer});
    try{lane.worker.postMessage({id,type,...payload}, transfer || []);}
    catch(error){clearTimeout(timer);lane.pending.delete(id);reject(error);}
  });
}

function assistantNeedleEnsureLane(lane){
  if(!lane.index)return assistantNeedleEnsureReady();
  if(lane.ready)return lane.ready;
  const epoch = lane.epoch, poolEpoch = _assistantNeedlePoolEpoch;
  lane.ready = (async()=>{
    if(!await assistantNeedleHasDownload())throw new Error('Download the assistant first.');
    const cache = await caches.open(ASSISTANT_NEEDLE_CACHE), buffers = [];
    for(const asset of ASSISTANT_NEEDLE_ASSETS){
      const response = await cache.match(ASSISTANT_NEEDLE_BASE + asset.path);
      if(!response)throw new Error('Download the assistant first.');
      const bytes = await response.arrayBuffer();
      if(_assistantNeedleVerifiedSession){
        if(bytes.byteLength !== asset.size)throw new Error('Assistant download was incomplete. Try downloading again.');
      }else{
        await assistantNeedleVerify(asset, bytes);
      }
      buffers.push(bytes);
    }
    if(epoch !== lane.epoch || poolEpoch !== _assistantNeedlePoolEpoch)throw new DOMException('Cancelled', 'AbortError');
    const worker = new Worker('./js/assistant-needle-worker.js');lane.worker = worker;
    worker.onmessage = event=>{
      const data = event.data || {}, pending = lane.pending.get(data.id);
      if(!pending)return;
      clearTimeout(pending.timer);lane.pending.delete(data.id);
      if(data.error)pending.reject(new Error(data.error));else pending.resolve(data.result);
    };
    worker.onerror = ()=>{if(lane.worker === worker)assistantNeedleResetLane(lane,
      new Error('The on-device assistant stopped unexpectedly. Retry the unfinished part to restart it.'));};
    await assistantNeedleLaneRequest(lane, 'load', {wasm:buffers[0], model:buffers[1]}, buffers);
  })().catch(error=>{if(epoch === lane.epoch)assistantNeedleResetLane(lane, error);throw error;});
  return lane.ready;
}

async function assistantNeedleFocusRequest(payload, type = 'focus'){
  const epoch = _assistantNeedlePoolEpoch;
  if(assistantNeedleNativeBridge() && await assistantNeedleUseNative()){
    const bridge = assistantNeedleNativeBridge();
    let raw;
    if(type === 'rankFields'){
      raw = await bridge.rankFields({
        fields:Array.isArray(payload && payload.fields) ? payload.fields.slice(0, 80) : [],
        queries:Array.isArray(payload && payload.queries) ? payload.queries.slice(0, 13) : []
      });
    }else{
      const tools = Array.isArray(payload && payload.tools) ? payload.tools.slice(0, 16) : [];
      const maxNewTokens = Math.max(16, Math.min(768, Number(payload && payload.maxNewTokens) || 768));
      raw = await bridge.focus({
        system:String(payload && payload.system || ''),
        tools,
        request:String(payload && payload.request || ''),
        maxNewTokens
      });
    }
    if(epoch !== _assistantNeedlePoolEpoch)throw new DOMException('Cancelled', 'AbortError');
    return {...raw, _workerLane:0, _readyMs:Number(raw && raw._readyMs) || 0};
  }
  const lane = await assistantNeedleAcquireLane();
  try{
    const readyStarted = performance.now();
    await assistantNeedleEnsureLane(lane);
    const readyMs = performance.now() - readyStarted;
    if(epoch !== _assistantNeedlePoolEpoch)throw new DOMException('Cancelled', 'AbortError');
    if(type==='rankFields')payload={...payload,revision:ASSISTANT_NEEDLE_BASE};
    const raw = lane.index ? await assistantNeedleLaneRequest(lane, type, payload)
      : await assistantNeedleRequest(type, payload);
    if(epoch !== _assistantNeedlePoolEpoch)throw new DOMException('Cancelled', 'AbortError');
    return {...raw, _workerLane:lane.index, _readyMs:readyMs};
  }catch(error){
    if(/memory|allocation|out of bounds/i.test(String(error.message || error))){
      if(lane.index){lane.disabled = true;assistantNeedleResetLane(lane, error);}
      else if(_assistantNeedleWorker)assistantNeedleResetPrimary(error);
    }
    throw error;
  }finally{assistantNeedleReleaseLane(lane);}
}

// Lengths stay in the user's words. An integer grammar makes the model turn
// "1.5 hours" into a minute count that is not in the request, which grounding
// then refuses. "90 minutes" only appeared to work because those digits were spoken.
const ASSISTANT_SPOKEN_DURATION_FIELDS = new Set(['durationMinutes','minChunkMinutes','autoMarkMinutes','minutes']);
const ASSISTANT_SPOKEN_DURATION_DESCRIPTION = 'the user\'s words or a minute count, such as "1.5 hours", "90 minutes", or "half an hour"';
const ASSISTANT_NEEDLE_ACTION_CHOICES = [
  ['change_frequency','Change frequency'],['change_duration','Change session length'],
  ['add_task','Add a task'],['add_habit','Add a habit'],['complete_item','Mark done'],
  ['rename_item','Rename an item'],['change_deadline','Change a task date or time'],
  ['change_availability','Change allowed days or hours'],['delete_item','Delete an item'],
  ['get_habits','List habits'],['get_tasks','List tasks'],['get_schedule','Show the agenda']
];

// Select primitive schema types instead of union dialects. Keep every supported
// field; only descriptions are shortened for Needle's 8192-token context.
function assistantNeedleSchema(schema){
  const out = {};
  if(schema.type)out.type = Array.isArray(schema.type) ? schema.type.find(t=>t !== 'null') : schema.type;
  if(schema.enum)out.enum = schema.enum.filter(v=>v !== null);
  if(schema.description)out.description = schema.description.split('. ')[0].slice(0,100);
  if(schema.required)out.required = schema.required;
  if(schema.properties){
    out.properties = Object.fromEntries(Object.entries(schema.properties).map(([key,value])=>{
      const child = assistantNeedleSchema(value);
      if(ASSISTANT_SPOKEN_DURATION_FIELDS.has(key)){
        child.type = 'string';
        const off = /manual|off/.test(String(value && value.description || ''));
        child.description = (ASSISTANT_SPOKEN_DURATION_DESCRIPTION + (off ? ', or off' : '')).slice(0,100);
      }
      return [key, child];
    }));
  }
  if(schema.items && out.type === 'array')out.items = assistantNeedleSchema(schema.items);
  return out;
}

// Plain action names and compact fields are a better fit for a tiny tool model
// than the server model's large draft contracts. The worker retrieves additional
// fields from the complete schema with Needle embeddings. Multi-part requests
// use literal slices of the original text; intent never comes from a parser.
function assistantNeedleTools(source){
  const out = [];
  // Minimal-mode controls each get a closed alias. Field retrieval must not
  // pull a neighboring setting back in, or "3 times" is read as minutes.
  const basicEditFields = ['rhythm','timesPerPeriod','periodDays','durationMinutes','windowText','weekdays','newName','habitKind','kind','due','dueTime'];
  const itemName = ()=>({type:'string',description:'Saved item title. Omit when the user says it, this, or that.'});
  const add = (original, name, description, core, fixed, spec)=>{
    const parameters = assistantNeedleSchema(original.function.parameters);
    if(fixed){
      for(const key of Object.keys(fixed))delete parameters.properties[key];
      if(parameters.required)parameters.required = parameters.required.filter(key=>!Object.hasOwn(fixed,key));
    }
    if(original.function.name === 'draft_item'){
      delete parameters.properties.needAsk;
      delete parameters.properties.ask;
      parameters.required = name === 'change_item' ? [] : ['name'];
    }
    if(name === 'change_item'){
      for(const key of basicEditFields)delete parameters.properties[key];
      parameters.required = (parameters.required || []).filter(key=>parameters.properties[key]);
    }
    let exposed = core;
    if(spec && spec.only){
      parameters.properties = Object.fromEntries(spec.only.map(key=>{
        const authored = spec.fields && spec.fields[key];
        const base = parameters.properties[key];
        return [key, authored ? {...(base || {}), ...authored} : (base || {type:'string'})];
      }));
      parameters.required = (spec.required || []).slice();
      exposed = spec.only.slice();
    }
    out.push({name,description,parameters,core:exposed,canonical:original.function.name,fixed:fixed || {},
      closed:Boolean(spec && spec.only) || original.function.name === 'answer_settings'});
  };
  for(const original of source){
    const name = original.function.name;
    if(name === 'classify_intent')continue;
    if(name === 'draft_item'){
      add(original,'add_habit','Add a repeating habit.',
        ['name','rhythm','durationMinutes'],{kind:'habit',create:true});
      const habit=out[out.length-1].parameters.properties;
      habit.frequency={type:'string',description:'How often it repeats: 3 times a week, every two days, daily, Sundays. Copy the full frequency phrase.'};
      delete habit.rhythm;
      out[out.length-1].core=out[out.length-1].core.map(key=>key === 'rhythm' ? 'frequency' : key);
      out[out.length-1].argumentNames={frequency:'rhythm'};
      out[out.length-1].parameters.required=['name','frequency'];
      habit.durationMinutes.description='Length of ONE session, only when the user names minutes or hours. Never a repetition count or period.';
      add(original,'add_task','Add a one-off task or reminder.',
        ['name','due','dueTime','durationMinutes'],{kind:'task',create:true});
      const task=out[out.length-1];
      task.parameters.properties.date=task.parameters.properties.due;delete task.parameters.properties.due;
      task.parameters.properties.time=task.parameters.properties.dueTime;delete task.parameters.properties.dueTime;
      task.core=['name','date','time','durationMinutes'];task.argumentNames={date:'due',time:'dueTime'};
      out.push({...task,name:'create_reminder',description:'Create a task to remind the user to do something.'});
      add(original,'add_event','Add a fixed-time single or repeating calendar event.',
        ['name','startDate','startTime','durationMinutes','repeat','weekdays'],{kind:'event',create:true});
      add(original,'change_item','Change the priority, topics, weather, or places of one existing task or habit.',
        ['name','priority','placeNames','weatherText','topics'],{create:false});
      add(original,'change_frequency','Change how often an existing task or habit repeats.',
        null,{create:false,kind:'habit'},{only:['name','rhythm'],required:['rhythm'],fields:{
          name:itemName(),
          rhythm:{type:'string',description:'The full repetition phrase copied from the request.'}
        }});
      add(original,'change_duration','Change how long one session of an existing task or habit lasts.',
        null,{create:false},{only:['name','durationMinutes'],required:['durationMinutes'],fields:{name:itemName()}});
      add(original,'change_availability','Change which weekdays or clock hours an existing task or habit may use. This is not how many times it repeats.',
        null,{create:false},{only:['name','weekdays','windowText'],fields:{
          name:itemName(),
          weekdays:{type:'string',description:'Weekdays it may use, such as weekdays, weekends, or Tuesday and Thursday. Not a repetition count.'},
          windowText:{type:'string',description:'Clock hours, such as between 5pm and 7pm, after 6pm, or before 9pm.'}
        }});
      add(original,'rename_item','Rename an existing task or habit.',
        null,{create:false},{only:['name','newName'],required:['newName'],fields:{name:itemName()}});
      add(original,'change_type','Change an existing item from a habit to a task, or from a task to a habit.',
        null,{create:false},{only:['name','kind'],required:['kind'],fields:{name:itemName()}});
      add(original,'change_kind','Change an existing habit to build, limit, or stop.',
        null,{create:false,kind:'habit'},{only:['name','habitKind'],required:['habitKind'],fields:{
          name:itemName(),
          habitKind:{type:'string',enum:['build','limit','stop'],description:'build, limit, or stop'}
        }});
      add(original,'change_deadline','Change the due date or start time of an existing task. Due tomorrow, next Friday, or at 3pm.',
        null,{create:false},{only:['name','due','dueTime'],fields:{name:itemName()}});
    }else if(name === 'answer_schedule'){
      add(original,'get_schedule','Read the planned agenda for one date.',
        ['date'],{query:'day'});
      add(original,'get_week_schedule','Read the agenda for the whole week.',[],{query:'week'});
      add(original,'analyze_schedule','Analyze free time, missed items, the freest day or schedule conflicts.',['query','date'],null);
    }else if(name === 'answer_weather'){
      add(original,'get_weather','Read the weather forecast for one date.',
        ['date'],{query:'day'});
      add(original,'analyze_weather','Compare weather times, find suitable hours, or check weather for a habit.', ['query','date','start','end','name'],null);
    }else if(name === 'answer_settings'){
      for(const [alias,description,kind] of [
        ['get_settings','List saved places, weather profiles, busy times or topics.',null],
        ['import_calendar','Import calendar meetings from an ICS iCal file or PDF, or sync the phone calendar.','calendar'],
        ['phone_reminders','Set up phone reminders, notifications, ringing alarms or travel alerts.','reminders'],
        ['pair_display','Set up a shared display, share a calendar with family, or link a second device.','sharing'],
        ['home_widget','Add a Tings Android home-screen widget.','widgets']
      ]){
        add(original,alias,description,[],kind ? {kind,purpose:'answer'} : null);
        if(kind){
          const tool=out[out.length-1];
          const subjects={calendar:['calendar','ics','ical','pdf'],reminders:['notification','notifications','alarm','alarms','phone reminders','travel alerts'],
            sharing:['pair','pairing','display','family','clone','qr'],widgets:['widget','widgets']};
          tool.parameters.properties.subject={type:'string',enum:subjects[kind],description:'The feature word actually present in the request.'};
          tool.parameters.required=['subject'];tool.core=['subject'];tool.evidence=['subject'];
        }
      }
      add(original,'assistant_info','Introduce yourself, explain your capabilities, or reply to a greeting or thanks.',
        null,{kind:'assistant'},{only:['query'],required:['query'],fields:{query:{type:'string',enum:['greeting','thanks','identity','help','joke','date']}}});
    }else{
      if(name === 'complete_item'){
        add(original,'undo_last_completion','Undo the most recent completion.',[],{action:'undo_today',latest:true},{only:[],required:[]});
      }
      const aliases = {
        draft_setting:['save_setting','Create or change a place, busy time, topic or weather profile.'],
        draft_batch:['add_items','Add several new tasks or habits from a list.'],
        apply_items:['change_items','Bulk edit, snooze or delete multiple saved tasks and habits matching a topic or filter.'],
        answer_schedule:['get_schedule','Get the schedule or agenda. What is on my schedule today? What do I have tomorrow? Find free time.'],
        answer_weather:['get_weather','Get the weather forecast. Will it rain today?'],
        answer_items:['get_items','List, search, count or rank saved tasks and habits.'],
        answer_settings:['get_settings','List saved places, weather profiles, busy times or topics.'],
        lookup_item:['get_item','Get history, statistics, next time or planner reason for an existing item.'],
        find_item:['find_item','Find a saved task or habit by name.'],
        complete_item:['complete_item','Mark a task or habit done, log minutes or undo a completion.'],
        plan_item:['plan_item','Plan or unplan an existing task or habit on a particular date.'],
        delete_item:['delete_item','Delete an existing task or habit.'],
        ask_user:['ask_user','Ask a short question when the request is unclear.']
      };
      if(name === 'answer_items'){
        add(original,'get_habits','List or count your saved repeating habits.',
          ['aggregate','search'],{query:'list',kind:'habit'});
        add(original,'get_tasks','List or count your saved one-off tasks.',
          ['aggregate','search'],{query:'list',kind:'task'});
        add(original,'get_events','List or count your saved calendar events.',
          ['aggregate','search'],{query:'list',kind:'event'});
      }
      const alias = aliases[name];
      const core = name === 'answer_items' ? ['kind','search','status','aggregate'] : name === 'apply_items' ? ['action','search','names','durationMinutes','priority','snooze','placeNames']
        : name === 'draft_setting' ? ['kind','name','newName','weatherText','address','windowText','days']
        : name === 'complete_item' ? ['name','action','minutes','value','note']
        : name === 'plan_item' ? ['name','action','date','time','place']
        : ['name','query','date','kind','action','question','search','purpose'];
      if(alias)add(original,alias[0],alias[1],core,name === 'answer_items' ? {query:'list'} : null);
    }
  }
  const frequency=out.find(tool=>tool.name === 'change_frequency');
  if(frequency){
    frequency.parameters.properties.frequency=frequency.parameters.properties.rhythm;
    delete frequency.parameters.properties.rhythm;
    frequency.parameters.required=['frequency'];frequency.core=['name','frequency'];
    frequency.argumentNames={frequency:'rhythm'};
  }
  return out;
}

function assistantNeedleTurn(req){
  const messages = req.messages || [];
  let envelope = null;
  for(const msg of messages){
    if(msg.role !== 'user')continue;
    try{
      const parsed = JSON.parse(msg.content);
      if(typeof parsed.request === 'string'){ envelope = parsed; break; }
    }catch(_){}
  }
  if(!envelope)throw new Error('The assistant could not read this request. Start a new chat and try again.');
  const catalog = envelope.catalog || {};
  const draft=envelope.currentDraft;
  const recent=envelope.recent;
  // The host owns draft merging and lookup. Keep only the facts needed to
  // resolve references here; replaying an earlier request can make this tiny
  // model perform that earlier action instead of the new question.
  const facts = {currentDraft:draft ? {name:draft.name,kind:draft.kind,durationMinutes:draft.durationMinutes,rhythm:draft.timesPerPeriod && `${draft.timesPerPeriod} times in ${draft.periodDays} days`,due:draft.dueDate != null ? dateKey(draft.dueDate) : undefined,dueTime:draft.dueTime,rules:draft.rules} : undefined,
    recent:recent ? {referent:recent.referent,items:recent.items,answer:recent.answer,tools:recent.tools} : undefined,
    clarification:envelope.clarification,
    places:catalog.places?.map(row=>({name:row.name})), habits:catalog.habits?.map(row=>({name:row.name,type:row.type})), weather:catalog.weather?.map(row=>({name:row.name})), topics:catalog.topics};
  const date = catalog.date?.iso || catalog.date || new Date().toLocaleDateString('en-CA');

  const results = messages.filter(m=>m.role === 'tool').map(m=>m.content);
  const system = `date: ${date}; assistant: Tings; user: ${JSON.stringify(facts)}`;
  // Server steering names canonical tools that Needle cannot call. Return
  // compact validation facts alongside the unchanged request instead.
  const feedback = req.think === false
    ? (envelope.continueWith || assistantLastSteeringText(messages)) : '';
  const invalid = feedback.match(/^That tool call was invalid \(([\s\S]*)\)\./);
  const repair = feedback ? JSON.stringify({ok:false,
    error:invalid ? invalid[1] : 'No valid tool call was returned.',request:envelope.request}) : '';
  const routingSystem=`date: ${date}; assistant: Tings; user: ${JSON.stringify({currentDraft:facts.currentDraft,recent:facts.recent,clarification:facts.clarification,habits:facts.habits,places:facts.places})}`;
  return {request:envelope.request,system,routingSystem,results,repair,entryIntent:envelope.entryIntent || null,
    selectedAction:envelope.selectedNeedleAction || null,
    hasItemContext:Boolean(draft?.name || recent?.referent?.name),itemNames:catalog.habits?.map(row=>row.name).filter(Boolean)};
}

function assistantNeedleEntryTools(tools, intent, selectedAction){
  if(selectedAction){
    if(!ASSISTANT_NEEDLE_ACTION_CHOICES.some(([name])=>name === selectedAction)
      || !tools.some(tool=>tool.name === selectedAction))throw new Error('Choose an available assistant action.');
    return tools.filter(tool=>tool.name === selectedAction || tool.name === 'ask_user').map(tool=>{
      if(selectedAction !== 'complete_item' || tool.name !== selectedAction)return tool;
      const parameters={...tool.parameters,properties:{...tool.parameters.properties}};
      delete parameters.properties.action;
      return {...tool,parameters,core:tool.core.filter(key=>key !== 'action'),fixed:{...tool.fixed,action:'log'}};
    });
  }
  const keep = intent === 'create_habit' ? ['add_habit','ask_user']
    : intent === 'create_task' ? ['add_task','create_reminder','ask_user']
    : intent === 'create_setting' ? ['save_setting','ask_user']
    : null;
  if(!keep)return tools;
  const narrowed = (tools || []).filter(tool => keep.includes(tool.name));
  return narrowed.length ? narrowed : tools;
}

function assistantNeedleGroundedArguments(call, request, ungrounded){
  if(typeof assistantSpokenDurationMatches !== 'function')return false;
  const prefix = `${call.name}.`;
  const bad = ungrounded.filter(field=>field.startsWith(prefix));
  if(!bad.length)return true;
  return bad.every(field=>{
    const nativeKey = field.slice(prefix.length);
    if(!nativeKey || nativeKey.includes('.') || !call.arguments)return false;
    // Native diagnostics sometimes use duration_minutes for durationMinutes.
    // Accept only an unambiguous spelling of an actual returned argument.
    const matches=Object.keys(call.arguments).filter(key=>key.replace(/_/g,'').toLowerCase() === nativeKey.replace(/_/g,'').toLowerCase());
    if(matches.length !== 1)return false;
    const key=matches[0];
    if(key === 'frequency' || key === 'rhythm'){
      const spoken=assistantParseRhythm(request),value=assistantParseRhythm(call.arguments[key]);
      return Boolean(spoken && value && spoken.timesPerPeriod === value.timesPerPeriod && spoken.periodDays === value.periodDays
        && JSON.stringify(spoken.weekdays || []) === JSON.stringify(value.weekdays || []));
    }
    if(key === 'time' || key === 'dueTime')return assistantNeedleFieldGrounded('time',call.arguments[key],request);
    if(key === 'date' || key === 'due')return assistantNeedleFieldGrounded('date',call.arguments[key],request);
    return ASSISTANT_SPOKEN_DURATION_FIELDS.has(key) && assistantSpokenDurationMatches(request, call.arguments[key]);
  });
}

function assistantNeedleNormalizeBasicEdit(call, request, raw){
  const args=call.arguments || {};
  let from,to,value;
  if(call.name === 'change_frequency' && args.frequency != null && !assistantParseRhythm(args.frequency)
    && assistantSpokenDurationMatches(request,args.frequency)){
    from='frequency';to='durationMinutes';value=args.frequency;
  }else if(call.name === 'change_duration' && args.durationMinutes != null
    && !assistantSpokenDurationMatches(request,args.durationMinutes)
    && assistantNeedleFrequencyMatches(request,args.durationMinutes)){
    from='durationMinutes';to='frequency';value=args.durationMinutes;
  }else return null;
  // Both aliases are the same model-selected saved-item edit. Reassign only
  // the model's own value when its unit has one valid field type. Never infer
  // a count, period, target, action, or missing value from the user's text.
  const previous=call.name,next=to === 'frequency' ? 'change_frequency' : 'change_duration';
  call.name=next;call.arguments={...args,[to]:value};delete call.arguments[from];
  if(raw.validation?.ungrounded)raw.validation.ungrounded=raw.validation.ungrounded.map(path=>{
    if(!path.startsWith(previous+'.'))return path;
    const key=path.slice(previous.length+1);
    return next+'.'+(key.replace(/_/g,'').toLowerCase() === from.toLowerCase() ? to : key);
  });
  return {kind:'field-type',from:previous,to:next,value};
}

function assistantNeedleFrequencyMatches(request, value){
  const spoken=assistantParseRhythm(request),extracted=assistantParseRhythm(value);
  return Boolean(spoken && extracted && spoken.timesPerPeriod === extracted.timesPerPeriod
    && spoken.periodDays === extracted.periodDays
    && JSON.stringify(spoken.weekdays || []) === JSON.stringify(extracted.weekdays || []));
}

// These readers check coverage only AFTER Needle has selected an action. Their
// values never populate arguments or select an operation. Every repair value
// comes from another actual model inference over the unchanged request.
function assistantNeedleTimingEvidence(request){
  const clocks=Array.from(request.matchAll(/\b(?:\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?|\d{1,2}:\d{2}|noon|midnight)\b/gi),m=>m[0]);
  const dates=Array.from(request.matchAll(/\b(?:day after tomorrow|tomorrow|today|tonight|next\s+(?:week|sunday|monday|tuesday|wednesday|thursday|friday|saturday)|\d{4}-\d{2}-\d{2}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:,?\s+\d{4})?)\b/gi),m=>m[0]);
  return {clocks,dates};
}

function assistantNeedleBasicFields(call, turn){
  const a=call.arguments || {},fields=[];
  if(!turn.hasItemContext && !a.name && ['change_frequency','change_duration','change_availability','change_deadline','rename_item','complete_item','delete_item'].includes(call.name))fields.push('name');
  if(['add_habit','change_frequency'].includes(call.name) && assistantParseRhythm(turn.request)
    && !assistantNeedleFrequencyMatches(turn.request,a.frequency))fields.push('frequency');
  if(['add_habit','add_task','create_reminder','change_duration'].includes(call.name)
    && assistantDurationHits(turn.request).length && !assistantSpokenDurationMatches(turn.request,a.durationMinutes))fields.push('duration');
  if(['add_habit','change_availability'].includes(call.name) && assistantParseWindowFromText(turn.request)
    && !assistantNeedleFieldGrounded('window',a.windowText,turn.request))fields.push('window');
  if(['add_task','create_reminder','change_deadline'].includes(call.name)){
    const evidence=assistantNeedleTimingEvidence(turn.request);
    if(evidence.dates.length && !evidence.dates.some(value=>assistantParseDue(value) != null && assistantParseDue(value) === assistantParseDue(a.date ?? a.due)))fields.push('date');
    if(evidence.clocks.length && !evidence.clocks.some(value=>assistantParseClock(value) != null && assistantParseClock(value) === assistantParseClock(a.time ?? a.dueTime)))fields.push('time');
  }
  return fields;
}

function assistantNeedleFieldGrounded(field, value, request){
  if(typeof value !== 'string' || !value.trim())return false;
  if(field === 'frequency')return assistantNeedleFrequencyMatches(request,value);
  if(field === 'duration')return assistantSpokenDurationMatches(request,value);
  if(field === 'window'){
    const spoken=assistantWindowToOptionTimes(assistantParseWindowFromText(request));
    const extracted=assistantWindowToOptionTimes(assistantParseWindowFromText(value));
    return Boolean(spoken && extracted && JSON.stringify(spoken) === JSON.stringify(extracted));
  }
  if(field === 'date' || field === 'time'){
    const timing=assistantNeedleTimingEvidence(request);
    return field === 'date' ? timing.dates.some(v=>assistantParseDue(v) != null && assistantParseDue(v) === assistantParseDue(value))
      : timing.clocks.some(v=>assistantParseClock(v) != null && assistantParseClock(v) === assistantParseClock(value));
  }
  const words=s=>' '+s.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()+' ';
  return field === 'name' && words(request).includes(words(value));
}

async function assistantNeedleRepairBasicFields(raw, turn, tools){
  if(turn.results.length || turn.repair || raw.validation?.negation || raw._needleIssue)return raw;
  let candidates=[...(raw.function_calls || []),...(raw.suppressed_calls || [])];
  if(candidates.some(call=>['change_frequency','change_duration'].includes(call.name))
    && assistantParseRhythm(turn.request) && assistantDurationHits(turn.request).length){
    return {...raw,function_calls:[{name:'ask_user',arguments:{
      question:'Please send one setting change at a time: change the frequency first, then the session length in a separate message.'}}],suppressed_calls:[]};
  }
  if(candidates.length !== 1)return raw;
  let call=candidates[0];
  if(!tools.some(t=>t.name === call.name))return raw;
  const original=JSON.parse(JSON.stringify({calls:candidates,confidence:raw.confidence,validation:raw.validation}));
  const originalHeld=Boolean(raw.suppressed_calls?.length);
  const diagnostics=[];
  const normalized=!turn.selectedAction && assistantNeedleNormalizeBasicEdit(call,turn.request,raw);
  if(normalized)diagnostics.push(normalized);
  // Reject incompatible slot types, then let the model reconsider among a
  // small set of real item schemas. No parser supplies the replacement action.
  const args=call.arguments || {};
  const incompatible=(call.name === 'add_habit' && !assistantParseRhythm(turn.request))
    || (call.name === 'change_duration' && args.durationMinutes != null
      && !assistantSpokenDurationMatches(turn.request,args.durationMinutes) && !assistantDurationHits(turn.request).length)
    || (call.name === 'change_frequency' && !assistantParseRhythm(turn.request));
  if(incompatible && !turn.selectedAction){
    const itemTools=tools.filter(t=>['add_habit','create_reminder','change_frequency','change_duration','ask_user'].includes(t.name));
    if(itemTools.length > 1){
      const retry=await assistantNeedleRequest('complete',{...turn,tools:itemTools});
      diagnostics.push({kind:'item-reconsider',raw:JSON.parse(JSON.stringify(retry))});
      candidates=[...(retry.function_calls || []),...(retry.suppressed_calls || [])];
      if(candidates.length === 1){raw=retry;call=candidates[0];}
    }
  }
  const renormalized=!turn.selectedAction && !raw.validation?.negation && assistantNeedleNormalizeBasicEdit(call,turn.request,raw);
  if(renormalized)diagnostics.push(renormalized);
  const fields=assistantNeedleBasicFields(call,turn).slice(0,3);
  for(const field of fields){
    const description={name:'Name of the existing item.',frequency:'The complete repetition phrase copied from the text.',
      duration:'Length of one session, in minutes or hours.',window:'Allowed hours copied from the text.',date:'Due date.',time:'Clock time at which the task starts.'}[field];
    const result=await assistantNeedleRequest('extract',{request:turn.request,system:turn.system,field,description,
      ...(field === 'name' && turn.itemNames?.length ? {values:turn.itemNames} : {})});
    const values=[...(result.function_calls || []),...(result.suppressed_calls || [])]
      .filter(row=>row.name === field).map(row=>row.arguments?.[field]);
    const accepted=!result.validation?.negation && values.length === 1 && assistantNeedleFieldGrounded(field,values[0],turn.request);
    diagnostics.push({kind:'field',field,accepted,raw:result});
    if(!accepted)continue;
    const key=field === 'duration' ? 'durationMinutes' : field === 'window' ? 'windowText'
      : call.name === 'change_deadline' && field === 'date' ? 'due'
      : call.name === 'change_deadline' && field === 'time' ? 'dueTime' : field;
    call.arguments={...call.arguments,[key]:values[0]};
    if(raw.validation?.ungrounded)raw.validation.ungrounded=raw.validation.ungrounded.filter(path=>path !== `${call.name}.${key}`);
    // A suppressed record remains an interpretation proposal, never an approval.
    if(result.suppressed_calls?.length && !(raw.suppressed_calls || []).includes(call)){
      raw.function_calls=(raw.function_calls || []).filter(row=>row !== call);
      raw.suppressed_calls=[...(raw.suppressed_calls || []),call];
    }
    const scores=[raw.confidence,result.confidence].filter(Number.isFinite);
    raw.confidence=scores.length ? Math.min(...scores) : undefined;
  }
  if(diagnostics.length){
    raw._basicRepairs=[{kind:'initial',...original},...diagnostics];
    const scores=[original.confidence,raw.confidence].filter(Number.isFinite);
    raw.confidence=scores.length ? Math.min(...scores) : undefined;
    raw._basicNeedsConfirmation=originalHeld;
  }
  const unfinished=assistantNeedleBasicFields(call,turn);
  if(call.name === 'change_frequency' && !assistantNeedleFrequencyMatches(turn.request,call.arguments?.frequency))unfinished.unshift('frequency');
  if(call.name === 'change_duration' && !assistantSpokenDurationMatches(turn.request,call.arguments?.durationMinutes))unfinished.unshift('duration');
  if(call.name === 'add_habit' && !assistantNeedleFrequencyMatches(turn.request,call.arguments?.frequency))unfinished.unshift('frequency');
  if(unfinished.length){
    const question={name:'Which saved task or habit should I change?',frequency:'How often should it repeat?',
      duration:'How long should one session last?',window:'During which hours should it be allowed?',date:'What date should the task be due?',time:'What time should the task start?'}[unfinished[0]];
    return {...raw,function_calls:[{name:'ask_user',arguments:{question}}],suppressed_calls:[]};
  }
  return raw;
}

async function assistantNeedleComplete(req){
  await assistantNeedleEnsureReady();
  const turn = assistantNeedleTurn(req);
  const source = req.tools?.length ? req.tools : assistantOllamaTools(['draft_item','draft_setting','draft_batch','ask_user']);
  const tools = assistantNeedleEntryTools(assistantNeedleTools(source), turn.entryIntent, turn.selectedAction);
  let raw = await assistantNeedleRequest('complete', {...turn, tools});
  if(raw.success === false || raw.type === 'error')throw new Error(raw.error || 'The assistant could not complete this request.');
  raw=await assistantNeedleRepairBasicFields(raw,turn,tools);
  // Needle explicitly allows suppressed candidates to be offered for user
  // confirmation. Writes only stage previews on the first pass. Grounded
  // read candidates can safely return authoritative app facts. A length that
  // is only the user's quantity in other units stays. Invented arguments and
  // negated actions are refused.
  const ungrounded = raw.validation?.ungrounded || [];
  const previewTools = new Set(['draft_item','draft_setting','draft_batch','apply_items','complete_item','plan_item','delete_item']);
  const safeReads = new Set(['answer_settings','answer_items','answer_schedule','answer_weather','lookup_item','find_item']);
  const held = (raw.suppressed_calls || []).filter(call=>{
    const canonical=tools.find(t=>t.name === call.name)?.canonical;
    return safeReads.has(canonical) || (!turn.results.length && previewTools.has(canonical));
  });
  const candidates = [...(raw.function_calls || []),...held];
  const seen = new Set();
  const calls = candidates.filter(call=>{
    const key = JSON.stringify(call);
    const prefix = `${call.name}.`;
    const tool=tools.find(tool=>tool.name === call.name);
    if((tool?.evidence || []).some(key=>typeof call.arguments?.[key] !== 'string' || !call.arguments[key].trim()
      || !(' '+turn.request.toLowerCase().split(/[^a-z0-9]+/).join(' ')+' ').includes(' '+call.arguments[key].toLowerCase().split(/[^a-z0-9]+/).join(' ')+' ')))return false;
    const invented = ungrounded.some(field=>field.startsWith(prefix))
      && !assistantNeedleGroundedArguments(call, turn.request, ungrounded);
    const frequency=call.arguments?.frequency;
    const invalidFrequency=frequency != null && ['add_habit','change_frequency'].includes(call.name)
      && !assistantNeedleFrequencyMatches(turn.request,frequency);
    if(!tools.some(t=>t.name === call.name) || raw.validation?.negation || seen.has(key) || invented || invalidFrequency)return false;
    seen.add(key);
    return true;
  });
  const scores=[raw.confidence,raw._route?.confidence,raw._route?.detail?.confidence].filter(value=>typeof value === 'number' && Number.isFinite(value));
  const confidence=scores.length ? Math.min(...scores) : undefined;
  return {message:{role:'assistant', content:'', thinking:raw.reasoning || '',
    tool_calls:calls.map((call,i)=>{
      const tool = tools.find(t=>t.name === call.name);
      const extracted=Object.fromEntries(Object.entries(call.arguments || {}).filter(([key])=>!tool.evidence?.includes(key)).map(([key,value])=>[tool.argumentNames?.[key] || key,value]));
      const args = {...extracted,...tool.fixed};
      return {id:`needle-${i}`, type:'function', function:{name:tool.canonical, arguments:args}};
    })},
    prompt_eval_count:raw._promptTokens || 0, _contextLimit:8192, _contextManaged:true, _needleConfidence:confidence,_needleRoute:raw._route,_needleValidation:raw.validation,_needleIssue:raw._needleIssue,
    _needleBasicRepairs:raw._basicRepairs,
    _needleNeedsConfirmation:calls.some(call=>{const tool=tools.find(t=>t.name === call.name);return tool?.canonical !== 'ask_user' && tool?.fixed?.kind !== 'assistant';})
      && ((!scores.length || confidence < 0.7) || raw._basicNeedsConfirmation || calls.some(call=>held.includes(call)))};
}
