// Tier 2: on-device tiny-LLM fallback behind the native llama.cpp bridge
// (window.TingsNative.localLlm). Two separated modes for the open-item
// Summary chat only:
//   read_only — 5 slim read tools answer grounded questions; the dispatcher
//               rejects any write tool, and only session.answer + trace move.
//   rescue    — the same reads plus 3 open-item write tools that must cite a
//               host-computed span (spanIndex into assistantFieldSpans) so a
//               negation or qualifier can never be stripped. Valid writes
//               stage into the existing Save / Edit / Undo review card and
//               never persist before that confirmation.
// The bridge is ID-only: model URLs, sizes and SHA-256 digests live in native
// code, never here. Every write re-validates through the same host normalizers
// the Needle field pipeline uses.
const ASSISTANT_LOCAL_LLM_CONTEXT_SIZE = 4096;
const ASSISTANT_LOCAL_LLM_MAX_TOKENS = 380;
const ASSISTANT_LOCAL_LLM_TOOL_RESULT_CHARS = 2400; // ≈600 tokens
const ASSISTANT_LOCAL_LLM_IDLE_UNLOAD_MS = 90000;
const ASSISTANT_LOCAL_LLM_MAX_ROUNDS = 3;   // total complete() calls per turn
const ASSISTANT_LOCAL_LLM_WRITE_TOOLS = new Set(['patch_open_item', 'complete_open_item', 'plan_open_item']);

let _assistantLocalLlmState = {phase:'missing', progress:0, bytesDownloaded:0, totalBytes:0, modelId:'', error:''};
let _assistantLocalLlmCaps = null;
let _assistantLocalLlmCapsAt = 0;
let _assistantLocalLlmInitPromise = null;
let _assistantLocalLlmDownloadTask = null;
let _assistantLocalLlmStatusVersion = 0;
let _assistantLocalLlmStatusTimer = null;
let _assistantLocalLlmTokenListener = false;
let _assistantLocalLlmDownloadProgress = false;
let _assistantLocalLlmLoadedModelId = '';
let _assistantLocalLlmActive = null;
let _assistantLocalLlmSerial = 0;
let _assistantLocalLlmEpoch = 0;
let _assistantLocalLlmUnloadTimer = null;

function assistantLocalLlmBridge(){
  const bridge = typeof window !== 'undefined' && window.TingsNative && window.TingsNative.localLlm;
  return bridge && typeof bridge.complete === 'function' ? bridge : null;
}

function assistantLocalLlmSupported(){
  return Boolean(assistantLocalLlmBridge());
}

// The fallback answers only when the native bridge exists, the assistant is on
// the Needle provider, the user has not turned the fallback off, and a model
// is downloaded (or already loaded).
function assistantLocalLlmReady(){
  const s = typeof assistantSettings === 'function' ? assistantSettings() : {};
  if(s.provider !== 'needle' || s.fallback === 'off')return false;
  if(!assistantLocalLlmSupported())return false;
  if(_assistantLocalLlmCaps && _assistantLocalLlmCaps.available === false)return false;
  if(_assistantLocalLlmState.modelId && _assistantLocalLlmState.modelId !== assistantLocalLlmChosenModelId())return false;
  const phase = _assistantLocalLlmState.phase;
  return phase === 'ready' || phase === 'loaded';
}

function assistantLocalLlmState(next){
  if(next){
    _assistantLocalLlmState = {..._assistantLocalLlmState, ...next};
    document.dispatchEvent(new CustomEvent('tings-local-llm-state'));
  }
  return _assistantLocalLlmState;
}

function assistantLocalLlmModels(){
  return Array.isArray(_assistantLocalLlmCaps && _assistantLocalLlmCaps.models)
    ? _assistantLocalLlmCaps.models : [];
}

function assistantLocalLlmCapabilities(){
  return _assistantLocalLlmCaps;
}

function assistantLocalLlmChosenModelId(){
  const s = typeof assistantSettings === 'function' ? assistantSettings() : {};
  const models = assistantLocalLlmModels();
  if(s.fallbackModel && models.some(row => row && row.id === s.fallbackModel))return s.fallbackModel;
  // Prefer a ready engine over asking for another download.
  const ready = models.find(row => row.downloaded && row.osManaged) || models.find(row => row.downloaded);
  return ready?.id || (_assistantLocalLlmCaps && _assistantLocalLlmCaps.recommendedModelId)
    || (models[0] && models[0].id) || '';
}

function assistantLocalLlmModel(modelId){
  const id = modelId || assistantLocalLlmChosenModelId();
  const models = assistantLocalLlmModels();
  return models.find(row => row && row.id === id) || models[0] || null;
}

function assistantLocalLlmIsOsModel(modelId){
  const model = assistantLocalLlmModel(modelId);
  return Boolean(model && (model.osManaged || model.backend === 'android_aicore'));
}

// True when the native fallback bridge can offer an inline download / OS AI
// enablement right inside the chat after Needle cannot handle a request.
// Always false in the PWA (no native bridge) and when fallback is turned off.
function assistantLocalLlmCanOfferDownload(){
  const s = typeof assistantSettings === 'function' ? assistantSettings() : {};
  if(s.provider !== 'needle' || s.fallback === 'off')return false;
  if(!assistantLocalLlmBridge()?.download)return false;
  if(assistantLocalLlmReady())return false;
  if(_assistantLocalLlmCaps && _assistantLocalLlmCaps.available === false)return false;
  return Boolean(assistantLocalLlmChosenModelId());
}

async function assistantLocalLlmRefresh(){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || typeof bridge.capabilities !== 'function')return _assistantLocalLlmCaps;
  const caps = await bridge.capabilities();
  _assistantLocalLlmCaps = caps || null;
  _assistantLocalLlmCapsAt = Date.now();
  return _assistantLocalLlmCaps;
}

function assistantLocalLlmInitIfNeeded(){
  if(!assistantLocalLlmSupported())return Promise.resolve(_assistantLocalLlmState);
  if(_assistantLocalLlmInitPromise)return _assistantLocalLlmInitPromise;
  if(_assistantLocalLlmDownloadTask || (_assistantLocalLlmCapsAt && Date.now()-_assistantLocalLlmCapsAt < 60000))return Promise.resolve(_assistantLocalLlmState);
  _assistantLocalLlmInitPromise = assistantLocalLlmRefresh()
    .then(() => assistantLocalLlmCheckStatus())
    .catch(() => _assistantLocalLlmState)
    .finally(() => { _assistantLocalLlmInitPromise = null; });
  return _assistantLocalLlmInitPromise;
}

async function assistantLocalLlmCheckStatus(){
  const bridge = assistantLocalLlmBridge();
  if(!bridge)return _assistantLocalLlmState;
  if(_assistantLocalLlmDownloadTask)return _assistantLocalLlmState;
  const version = ++_assistantLocalLlmStatusVersion;
  clearTimeout(_assistantLocalLlmStatusTimer);
  try{
    if(!_assistantLocalLlmCaps)await assistantLocalLlmRefresh();
    const chosenId = assistantLocalLlmChosenModelId();
    if(chosenId !== _assistantLocalLlmState.modelId)assistantLocalLlmState({modelId:chosenId,phase:'checking',error:''});
    const status = await bridge.status(chosenId || undefined);
    if(version !== _assistantLocalLlmStatusVersion || chosenId !== assistantLocalLlmChosenModelId())return _assistantLocalLlmState;
    if(!status || (status.modelId && status.modelId !== chosenId))throw new Error('Model status unavailable. Try again.');
    assistantLocalLlmState({
      phase:status.phase || 'missing',
      progress:Number.isFinite(status.progress) ? status.progress : 0,
      bytesDownloaded:Number.isFinite(status.bytesDownloaded) ? status.bytesDownloaded : 0,
      totalBytes:Number.isFinite(status.totalBytes) ? status.totalBytes : 0,
      modelId:status.modelId || chosenId || '',
      error:status.error || ''
    });
    // Android can already be preparing the model outside this WebView.
    if(status?.phase === 'downloading' || status?.phase === 'verifying'){
      _assistantLocalLlmStatusTimer = setTimeout(assistantLocalLlmCheckStatus, 4000);
    }
  }catch(error){
    if(version === _assistantLocalLlmStatusVersion)assistantLocalLlmState({phase:'error', error:String(error && error.message || error)});
  }
  return _assistantLocalLlmState;
}

async function assistantLocalLlmDownload(id = assistantLocalLlmChosenModelId()){
  const bridge = assistantLocalLlmBridge();
  if(!bridge?.download || !id || id !== assistantLocalLlmChosenModelId() || _assistantLocalLlmDownloadTask)return false;
  const task = {id, cancelled:false};
  _assistantLocalLlmDownloadTask = task;
  ++_assistantLocalLlmStatusVersion;
  clearTimeout(_assistantLocalLlmStatusTimer);
  assistantLocalLlmState({modelId:id,phase:'downloading',progress:0,bytesDownloaded:0,totalBytes:0,error:''});
  try{
    assistantLocalLlmEnsureDownloadProgress();
    const result = await bridge.download({modelId:id});
    if(task.cancelled || id !== assistantLocalLlmChosenModelId())return false;
    if(result?.phase === 'ready' && (!result.modelId || result.modelId === id)){
      assistantLocalLlmState({...result,modelId:id,error:''});
      return true;
    }
    _assistantLocalLlmDownloadTask = null;
    await assistantLocalLlmCheckStatus();
    return assistantLocalLlmReady();
  }catch(error){
    if(!task.cancelled)assistantLocalLlmState({phase:'error',error:String(error?.message || error)});
    return false;
  }finally{
    if(_assistantLocalLlmDownloadTask === task)_assistantLocalLlmDownloadTask = null;
    if(task.cancelled)assistantLocalLlmState({phase:'missing',progress:0,error:''});
  }
}

async function assistantLocalLlmCancelDownload(){
  const task = _assistantLocalLlmDownloadTask;
  if(task)task.cancelled = true;
  try{ await assistantLocalLlmBridge()?.cancelDownload?.(); }
  catch(error){
    if(task)task.cancelled = false;
    assistantLocalLlmState({phase:'error',error:String(error?.message || error)});
  }
}

// Only the initiating card may retry. A status notification (including a
// late ready event after cancel) is never authorization to replay an edit.
async function assistantLocalLlmHandleOffer(session, target, retry){
  const offer = session.localLlmOffer;
  if(!offer || !assistantFocusAlive(session) || !target.closest('button'))return;
  if(target.closest('[data-focus-llm-cancel]'))return assistantLocalLlmCancelDownload();
  const id = target.closest('[data-focus-llm-offer]')?.dataset.modelId;
  if(!id || id !== assistantLocalLlmChosenModelId())return;
  const revision = session.requestRevision;
  const draft = assistantFocusFingerprint(session);
  const saved = session.savedResult;
  if(target.closest('[data-focus-llm-download]')){
    if(!assistantLocalLlmCanOfferDownload() || !await assistantLocalLlmDownload(id))return;
  }
  if(saved !== session.savedResult || session.saving || draft !== assistantFocusFingerprint(session)
    || session.localLlmOffer !== offer || session.requestRevision !== revision || session._focusInFlight
    || !assistantFocusAlive(session) || !assistantLocalLlmReady() || id !== assistantLocalLlmChosenModelId())return;
  await retry(offer);
}

function assistantLocalLlmUpdateOffer(session, root){
  const card = root?.querySelector('[data-focus-llm-offer]');
  if(card && session?.localLlmOffer)card.outerHTML = assistantFocusLocalLlmOfferHtml(session);
}

async function assistantLocalLlmRemove(modelId){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || typeof bridge.remove !== 'function')return;
  const id = modelId || assistantLocalLlmChosenModelId();
  if(assistantLocalLlmIsOsModel(id))return;
  await bridge.remove({modelId:id});
  await assistantLocalLlmRefresh();
  _assistantLocalLlmLoadedModelId = '';
  await assistantLocalLlmCheckStatus();
}

// Stop must not wait behind a running decode. The native abort flips an
// atomic flag out-of-band; bumping the epoch here also orphans every late
// token and tool result this turn could still produce.
function assistantLocalLlmAbort(){
  _assistantLocalLlmEpoch += 1;
  const active = _assistantLocalLlmActive;
  _assistantLocalLlmActive = null;
  if(active){
    const bridge = assistantLocalLlmBridge();
    if(bridge && typeof bridge.abort === 'function'){
      try{ bridge.abort({requestId:active.requestId}); }catch(_){}
    }
  }
}

function assistantLocalLlmEnsureTokenListener(){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || _assistantLocalLlmTokenListener || typeof bridge.onToken !== 'function')return;
  _assistantLocalLlmTokenListener = true;
  bridge.onToken(event => {
    const active = _assistantLocalLlmActive;
    if(!active || !event || event.requestId !== active.requestId)return;
    if(active.epoch !== _assistantLocalLlmEpoch)return;
    if(active.onToken && event.delta)active.onToken(String(event.delta));
  });
}

function assistantLocalLlmEnsureDownloadProgress(){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || _assistantLocalLlmDownloadProgress || typeof bridge.onDownloadProgress !== 'function')return;
  _assistantLocalLlmDownloadProgress = true;
  bridge.onDownloadProgress(event => {
    const task = _assistantLocalLlmDownloadTask;
    if(!event || !task || task.cancelled || (event.modelId && task.id !== event.modelId))return;
    if(event.phase && !['downloading','verifying'].includes(event.phase))return;
    assistantLocalLlmState({
      phase:event.phase || 'downloading',
      progress:Number.isFinite(event.progress) ? event.progress : 0,
      bytesDownloaded:Number.isFinite(event.bytesDownloaded) ? event.bytesDownloaded : 0,
      totalBytes:Number.isFinite(event.totalBytes) ? event.totalBytes : 0,
      modelId:task.id,
      error:event.error || ''
    });
  });
}

// llama.cpp maps the model file; Needle's WASM heap is the biggest competing
// allocation. On low-RAM devices release it first (per the memory plan) so the
// GGUF load cannot push the WebView into a kill. OS-managed models (AICore)
// run outside the app process and do not compete with the WebView heap.
function assistantLocalLlmPrepareRam(modelId){
  if(assistantLocalLlmIsOsModel(modelId))return;
  let totalRamMb = 0;
  try{
    totalRamMb = Number(_assistantLocalLlmCaps && _assistantLocalLlmCaps.totalRamMb) || 0;
  }catch(_){}
  if(totalRamMb && totalRamMb < 7500 && typeof assistantNeedleResetRuntime === 'function'){
    assistantNeedleResetRuntime(new Error('Paused while the on-device fallback model runs.'));
  }
}

async function assistantLocalLlmEnsureLoaded(modelId){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || typeof bridge.load !== 'function')return;
  clearTimeout(_assistantLocalLlmUnloadTimer);
  if(_assistantLocalLlmLoadedModelId === modelId && _assistantLocalLlmState.phase === 'loaded'){
    // Native onPause/onTrimMemory can unload the GGUF while JS still thinks it
    // is resident; verify live native status (<1 ms) before skipping load().
    if(typeof bridge.status === 'function'){
      try{
        const live = await bridge.status(modelId);
        if(live && live.phase === 'loaded')return;
      }catch(_){}
    }else return;
    _assistantLocalLlmLoadedModelId = '';
  }
  const status = await bridge.load({modelId, contextSize:ASSISTANT_LOCAL_LLM_CONTEXT_SIZE});
  _assistantLocalLlmLoadedModelId = modelId;
  if(status && status.phase)assistantLocalLlmState({phase:status.phase, modelId, error:status.error || ''});
}

if(typeof document !== 'undefined'){
  document.addEventListener('visibilitychange', () => {
    if(document.hidden){
      _assistantLocalLlmLoadedModelId = '';
      if(_assistantLocalLlmState.phase === 'loaded')assistantLocalLlmState({phase:'ready'});
    }
  });
}

function assistantLocalLlmScheduleUnload(){
  const bridge = assistantLocalLlmBridge();
  if(!bridge || typeof bridge.unload !== 'function')return;
  if(_assistantLocalLlmUnloadTimer)clearTimeout(_assistantLocalLlmUnloadTimer);
  _assistantLocalLlmUnloadTimer = setTimeout(() => {
    _assistantLocalLlmUnloadTimer = null;
    if(_assistantLocalLlmActive)return;
    try{ bridge.unload(); }catch(_){}
    _assistantLocalLlmLoadedModelId = '';
    if(_assistantLocalLlmState.phase === 'loaded')assistantLocalLlmState({phase:'ready'});
  }, ASSISTANT_LOCAL_LLM_IDLE_UNLOAD_MS);
}

// One live snapshot per turn keeps the initial prompt under the ~950-token
// budget: system rules, the open item, staged work, and catalog names.
function assistantLocalLlmSystemPrompt(mode){
  if(mode === 'rescue'){
    return [
      'You stage changes on the open Tings item when the first parser could not handle or parse the wording. Call a tool immediately; do not just explain in prose.',
      'patch_open_item: setting edits. Cite spanIndex from User spans. Add optional value with concise canonical wording (e.g. "8pm to 12am", "1 day", "Mon, Wed, Fri", "every 2 days") ONLY when the raw span wording needs rephrasing to parse.',
      'For a plain alarm or notification use reminderStart. Use reminderEnd for the finish. Never move the item to set an alarm. For relative dates quote the full offset and unit instead of guessing a date.',
      'Reminders: reminderMissed = drop warning ("about to drop", "before it drops", "missed") with value off/notification/alarm; reminderMissedLead = 5 min or 15 min. Never invent numbers or lengths not in the span.',
      'complete_open_item: user already did/finished/logged it (action="log") or wants to undo a log (action="undo").',
      'plan_open_item: add/put on a day plan (action="add") or take/remove off a day plan (action="remove").',
      'Never call any tool for negations ("don\'t...", "never mind", "keep as is"), other items, or delete (say deletion is in the item menu).'
    ].join(' ');
  }
  return [
    'Tings assistant for the open item. Be brief and factual; never invent data.',
    'Answer directly without calling any tool whenever the Open item snapshot already answers the question.',
    'Otherwise call a read tool: answer_schedule (free time, freest day, agenda, missed), answer_items (lists, counts, overdue), lookup_item (summary, history, stats, why), answer_weather (forecast, best weather), answer_settings (places, topics, busy, etc.).',
    'For past dates or completion checks call lookup_item(query="history"); never apply overall stats to a past date or year with no logs.',
    'For "at 5pm" use answer_schedule(start="5pm"); use after="5pm" ONLY when user says "after 5pm".',
    'Glossary: routine=scores streak; opportunity=only when day fits; one-day plan=one attempt, not due date. When data is missing, say so plainly.'
  ].join(' ');
}

function assistantLocalLlmLogDates(source, count){
  try{
    const logs = typeof normalizeLogs === 'function' ? normalizeLogs(source && source.logs) : [];
    return logs.filter(log => !(typeof isPlanLog === 'function' && isPlanLog(log)))
      .map(log => typeof logTime === 'function' ? logTime(log) : null)
      .filter(ts => ts != null)
      .sort((a, b) => b - a)
      .slice(0, count || 3)
      .map(ts => new Date(ts).toLocaleDateString());
  }catch(_){ return []; }
}

function assistantLocalLlmOnAgenda(session){
  try{
    const data = typeof load === 'function' ? load() : [];
    const settings = typeof loadSortSettings === 'function' ? loadSortSettings() : {};
    const week = typeof assistantQueryWeek === 'function' ? assistantQueryWeek(data, settings) : null;
    const day = week && Array.isArray(week.days) ? week.days[0] : null;
    if(!day)return false;
    return (typeof assistantQueryDayRows === 'function' ? assistantQueryDayRows(day, data) : [])
      .some(row => row.hid && row.hid === session.targetId);
  }catch(_){ return false; }
}

function assistantLocalLlmSnapshot(session, request, mode, state){
  const now = Date.now();
  const lines = [];
  try{
    lines.push(`Now: ${new Date(now).toLocaleString(undefined, {weekday:'long', year:'numeric', month:'short', day:'numeric', hour:'numeric', minute:'2-digit'})} (${Intl.DateTimeFormat().resolvedOptions().timeZone || 'local time'})`);
  }catch(_){ lines.push(`Now: ${new Date(now).toLocaleString()}`); }
  const source = session.source || (typeof assistantFocusFound === 'function' ? assistantFocusFound(session) : null);
  if(session && session.bulk && typeof assistantFocusBulkItems === 'function'){
    const selected = assistantFocusBulkItems(session);
    const itemsDesc = selected.slice(0, 12).map(item => {
      const k = typeof assistantFocusKindOf === 'function' ? assistantFocusKindOf(item) : (item.type === 'task' ? 'task' : 'habit');
      const bits = [k];
      if(item.durationMinutes)bits.push(`${item.durationMinutes}m`);
      if(item.priority != null)bits.push(`P${item.priority}`);
      if(item.topics && item.topics.length)bits.push(item.topics.join('/'));
      return `${item.name} (${bits.join(', ')})`;
    }).join('; ');
    lines.push(`Selected items (${selected.length}): ${itemsDesc}${selected.length > 12 ? `; +${selected.length - 12} more` : ''}`);
    const staged = (session.changes || []).map(change => {
      const field = typeof assistantFocusField === 'function' ? assistantFocusField(change.field) : null;
      return `${(field && field.label) || change.field} (${change.source || 'staged'})`;
    });
    if(staged.length)lines.push(`Staged, not saved: ${staged.join('; ')}`);
    if((session.itemActions || []).length)lines.push(`Staged actions, not saved: ${(session.itemActions || []).map(action => action.summary || '').filter(Boolean).join('; ')}`);
  }else if(source){
    const summary = typeof assistantFocusItemSummary === 'function' ? assistantFocusItemSummary(source) : null;
    const rows = summary ? [...(summary.essentials || []), ...(summary.custom || [])] : [];
    lines.push(`Open item: ${source.name || 'this item'}${rows.length ? ` — ${rows.map(row => `${row.label}: ${row.text}`).join('; ')}` : ''}`);
    const logDates = assistantLocalLlmLogDates(source, 3);
    if(logDates.length)lines.push(`Last completions: ${logDates.join(', ')}`);
    lines.push(`On today's agenda: ${(session.targetId && assistantLocalLlmOnAgenda(session)) ? 'yes' : 'no'}`);
    const staged = (session.changes || []).map(change => {
      const field = typeof assistantFocusField === 'function' ? assistantFocusField(change.field) : null;
      return `${(field && field.label) || change.field} (${change.source || 'staged'})`;
    });
    if(staged.length)lines.push(`Staged, not saved: ${staged.join('; ')}`);
    if((session.itemActions || []).length)lines.push(`Staged actions, not saved: ${(session.itemActions || []).map(action => action.summary || '').filter(Boolean).join('; ')}`);
  }
  if(mode === 'rescue'){
    try{
      const settings = typeof assistantFocusSettings === 'function' ? assistantFocusSettings() : {};
      const places = (settings.locations || []).map(row => row && row.name).filter(Boolean).slice(0, 20);
      const topics = (settings.topics || []).slice(0, 20);
      if(places.length)lines.push(`Saved places: ${places.join(', ')}`);
      if(topics.length)lines.push(`Topics: ${topics.join(', ')}`);
    }catch(_){}
    const spans = (state && state.spans && state.spans.length) ? state.spans
      : (typeof assistantFieldSpans === 'function' ? assistantFieldSpans(request) : []);
    lines.push(`User spans: ${spans.map((span, index) => `[${index}] "${span.text}"`).join(' | ')}`);
    if(state?.hints?.length)lines.push('Matching settings (verify each against the user spans): '+state.hints.map(h=>`[${h.index}] ${h.id} = "${h.text}"`).join('; '));
    const unresolved = (session.unresolved || []).filter(row => row && (row.parseFailure || row.genericFallback || row.field === 'request'));
    if(unresolved.length){
      lines.push(`Needs rescue: ${unresolved.map(row => `${row.field || 'request'}: ${row.question || ''}`).slice(0, 3).join('; ')}`);
    }
  }else{
    lines.push(`User question: ${String(request || '').trim()}`);
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Slim read tools and their deterministic adapters onto the real
// js/assistant-tools.js handlers. Adapters never mutate draft or focus state.

const ASSISTANT_LOCAL_LLM_READ_TOOL_NAMES = new Set(['answer_schedule', 'answer_items', 'lookup_item', 'answer_weather', 'answer_settings']);

function assistantLocalLlmReadTools(){
  return [
    {name:'answer_schedule', description:'Plan: day/week agenda, free time, freest day, conflict, missed.',
      parameters:{type:'object', required:['query'], properties:{
        query:{type:'string', enum:['day','week','free','freest','conflict','missed']},
        date:{type:'string', description:'today, tomorrow, weekday, or YYYY-MM-DD'},
        start:{type:'string', description:'exact window start ("at 5pm")'},
        end:{type:'string', description:'exact window end'},
        after:{type:'string', description:'free only: open search ONLY for "after 5pm"'},
        before:{type:'string', description:'free only: search before clock'},
        minutes:{type:'integer', description:'duration in minutes (always pass when user names a length like 45)'},
        select:{type:'string', enum:['most_important','most_frequent','longest']}
      }}},
    {name:'answer_items', description:'List, filter, or count items; today progress.',
      parameters:{type:'object', required:['query'], properties:{
        query:{type:'string', enum:['list','progress']},
        kind:{type:'string', enum:['all','task','habit','event']},
        status:{type:'string', enum:['all','open','done','overdue']},
        search:{type:'string'},
        priority:{type:'integer'},
        dueWithinDays:{type:'integer'},
        countOnly:{type:'boolean'}
      }}},
    {name:'lookup_item', description:'Item summary, history, stats, or why not planned. Omit name for open item.',
      parameters:{type:'object', required:['query'], properties:{
        name:{type:'string'},
        query:{type:'string', enum:['summary','history','stats','why']},
        date:{type:'string'}
      }}},
    {name:'answer_weather', description:'Forecast: day, window, hours, item fit, or best weather.',
      parameters:{type:'object', required:['query'], properties:{
        query:{type:'string', enum:['day','window','hours','item','best']},
        date:{type:'string'},
        start:{type:'string'}, end:{type:'string'},
        name:{type:'string'},
        sortBy:{type:'string', enum:['temperature','feels','rain','wind','gusts','uv']},
        sortOrder:{type:'string', enum:['asc','desc']}
      }}},
    {name:'answer_settings', description:'Saved places, weather, topics, busy, calendar, reminders, sharing, widgets.',
      parameters:{type:'object', required:['kind'], properties:{
        kind:{type:'string', enum:['places','weather','topics','busy','calendar','reminders','sharing','widgets']}
      }}}
  ];
}

function assistantLocalLlmWriteTools(session){
  const allFieldIds = ['name','frequency','durationMinutes','dueDate','dueTime','hardDue','planByDate','earlyWindowDays','delayAllowanceDays',
    'allowedWeekdays','allowedWindow','allowedTimeFixedStart','preferredWeekdays','preferredWindow','allowedMonthDays','allowedOrdinalWeekdays',
    'scheduleOptions','priority','pinned','breakable','minChunkMinutes','minGapMinutes','timerAutoStopMinutes','autoMarkMinutes',
    'tapStartsSession','trackValue','habitKind','places','anywhereAllowed','locationPrefs','topics','snoozedUntil','scheduleLinks',
    'links','sharedDisplay','emoji','emojiBgColor',
    'appointmentRepeat','appointmentStartDate','appointmentStartMinute','appointmentWeekdays','appointmentOrdinalWeekdays','appointmentUntil',
    'exceptionTime','exceptionDuration','exceptionEmoji','exceptionColor','exceptionCancelled','exceptionReset',
    'reminderStart','reminderStartLead','reminderEnd','reminderMissed','reminderMissedLead',
    'reminderTravelStart','reminderTravelEnd','reminderTravelLead',
    'reminderDue','reminderDueDays','reminderDueTime','reminderSecond','reminderSecondLead',
    'reminderDnd','reminderSound'];
  const catalog = typeof assistantFieldCatalog === 'function' ? assistantFieldCatalog() : [];
  const fieldIds = session && catalog.length && typeof assistantFieldApplicable === 'function'
    ? allFieldIds.filter(id => {
      const def = catalog.find(row => row.id === id);
      return def && assistantFieldApplicable(def, session);
    })
    : allFieldIds;
  const isEvent = Boolean(session && session.kind === 'event');
  const tools = [];
  if(!isEvent){
    tools.push(
      {name:'complete_open_item', description:'Log a completion ("did", "finished", "done") or undo a completion on the open item.',
        parameters:{type:'object', required:['action','spanIndex'], properties:{
          action:{type:'string', enum:['log','undo']},
          spanIndex:{type:'integer'},
          dateSpanIndex:{type:'integer'},
          minutesSpanIndex:{type:'integer'}, valueSpanIndex:{type:'integer'}, noteSpanIndex:{type:'integer'}
        }}},
      {name:'plan_open_item', description:'Add ("put on plan", "schedule for Friday") or remove ("take off plan") a one-day plan on the open item.',
        parameters:{type:'object', required:['action','spanIndex'], properties:{
          action:{type:'string', enum:['add','remove']},
          spanIndex:{type:'integer'},
          dateSpanIndex:{type:'integer'}, timeSpanIndex:{type:'integer'}, placeSpanIndex:{type:'integer'}
        }}}
    );
  }
  tools.push(
    {name:'patch_open_item', description:'Change saved settings ONLY (never for completions or one-day plans). Cite spanIndex; add canonical value only if the raw span needs rephrasing.',
      parameters:{type:'object', required:['edits'], properties:{edits:{type:'array', items:{type:'object', required:['field','spanIndex'], properties:{
        field:{type:'string', enum:fieldIds},
        spanIndex:{type:'integer'},
        value:{type:'string', description:'Optional canonical wording when the raw span failed to parse (e.g. "8pm to 12am", "1 day", "Mon, Wed, Fri").'}
      }}}}}}
  );
  return tools;
}

function assistantLocalLlmParseArgs(call){
  let args = call && call.arguments;
  if(typeof args === 'string'){
    try{ args = JSON.parse(args); }catch(_){ args = {}; }
  }
  return args && typeof args === 'object' && !Array.isArray(args) ? args : {};
}

function assistantLocalLlmLocalContext(now){
  if(typeof assistantBuildContext === 'function')return assistantBuildContext(now);
  return {
    data:typeof load === 'function' ? load() : [],
    settings:typeof loadSortSettings === 'function' ? loadSortSettings() : {},
    now:now != null ? now : Date.now(),
    catalog:{}
  };
}

async function assistantLocalLlmReadAdapter(call, session, ctx){
  const args = assistantLocalLlmParseArgs(call);
  const name = call && call.name;
  try{
    if(name === 'answer_schedule'){
      const mapped = {
        query:args.query === 'today' ? 'day' : args.query,
        date:args.date != null ? args.date : (args.query === 'today' ? 'today' : undefined),
        after:args.after || undefined,
        before:args.before || undefined,
        start:args.start || undefined,
        end:args.end || undefined,
        minutes:args.minutes != null ? args.minutes : undefined,
        select:args.select || undefined
      };
      return await assistantAnswerSchedule(mapped, ctx);
    }
    if(name === 'answer_items'){
      const conditions = [];
      if(args.priority != null && Number.isFinite(Number(args.priority)))conditions.push({field:'priority', op:'eq', value:Number(args.priority)});
      if(args.dueWithinDays != null && Number.isFinite(Number(args.dueWithinDays)))conditions.push({field:'due_in_days', op:'lte', value:Number(args.dueWithinDays)});
      const mapped = {
        query:args.query === 'progress' ? 'progress' : 'list',
        kind:args.kind || 'all',
        status:args.status || 'all',
        search:args.search || undefined,
        aggregate:args.countOnly ? 'count' : undefined
      };
      if(conditions.length)mapped.conditions = conditions;
      return assistantAnswerItems(mapped, ctx);
    }
    if(name === 'lookup_item'){
      return assistantLocalLlmLookup(args, session, ctx);
    }
    if(name === 'answer_weather'){
      const pronoun = value => {
        const text = String(value || '').trim().toLowerCase();
        return !text || ['this','it','that','this item','this habit','this task','current'].includes(text);
      };
      const mapped = {
        query:args.query,
        date:args.date || undefined,
        start:args.start || undefined,
        end:args.end || undefined,
        sortBy:args.sortBy || undefined,
        sortOrder:args.sortOrder || undefined
      };
      if((args.query === 'item' || args.query === 'best') && (pronoun(args.name) || !args.name)){
        mapped.name = (session.source && session.source.name) || args.name || undefined;
      }else if(args.name)mapped.name = args.name;
      return assistantAnswerWeather(mapped, ctx);
    }
    if(name === 'answer_settings'){
      return assistantAnswerSettings({kind:args.kind}, ctx);
    }
  }catch(error){
    return {ok:false, error:String(error && error.message || error)};
  }
  return {ok:false, error:`Unknown tool ${name}`};
}

const ASSISTANT_LOCAL_LLM_OPEN_PRONOUNS = new Set(['', 'this', 'it', 'that', 'this item', 'this habit', 'this task', 'this event', 'current']);

// Open-item identity is preserved: omitted names and pronouns resolve by
// session.targetId, never by fuzzy search, so two saved "Walk" items can never
// collide. An explicit name goes through the normal ranked lookup, and a
// missing or ambiguous name returns a clean structured answer without
// reaching the text readers or hijacking focus.
function assistantLocalLlmLookup(args, session, ctx){
  const query = ['summary','history','stats','why'].includes(args.query) ? args.query : 'summary';
  const rawName = String(args.name || '').trim();
  const data = ctx.data;
  if(ASSISTANT_LOCAL_LLM_OPEN_PRONOUNS.has(rawName.toLowerCase())){
    const index = (Array.isArray(data) ? data : []).findIndex(item => item && item.hid === session.targetId);
    if(index < 0)return {ok:false, error:'The open item is no longer in your list.'};
    const found = {ok:true, index, hid:data[index].hid, name:data[index].name, habit:data[index]};
    return {ok:true, text:assistantLookupText(found, ctx, {query, date:args.date}, '')};
  }
  const found = assistantFindHabit(data, rawName);
  if(!found.ok){
    return {ok:false, error:found.error || 'UNKNOWN', text:found.ask || `I could not find “${rawName}” on your list.`,
      choices:(found.choices || []).slice(0, 6)};
  }
  return {ok:true, text:assistantLookupText(found, ctx, {query, date:args.date}, rawName)};
}

// ---------------------------------------------------------------------------
// Host-span-grounded write verification. Everything here mirrors the Needle
// field pipeline: the model only nominates a field and a span; the host owns
// the value.

// A clause that negates or preserves the setting can never stage, because the
// guard sees the whole enclosing span, not a model-chosen excerpt.
const ASSISTANT_LOCAL_LLM_NEGATION = /\b(?:don['’]?t|do not|didn['’]?t|doesn['’]?t|haven['’]?t|hasn['’]?t|not yet|never|stop)\b/i;
const ASSISTANT_LOCAL_LLM_UNDO_NEGATION = /\b(?:don['’]?t|do not|never)\s+(?:undo|unlog|un-?check|remove)\b|\b(?:never\s*mind|keep\s+(?:it|everything))\b/i;
const ASSISTANT_LOCAL_LLM_DONT_SPLIT = /^\s*(?:don['’]?t|do not|never)\s+split\b/i;
const ASSISTANT_LOCAL_LLM_PRESERVE = /\b(?:keep (?:the |its )?(?:current |existing |same)|preserve|unchanged|leave\s+\S+\s*(?:alone|same|as is)|stay(?:s)? (?:as it is|the same))\b/i;
const ASSISTANT_LOCAL_LLM_AFFIRMATIVE_DONE = /\b(?:did|done|finished|complete[ds]?|logged|checked (?:it |this |that )?off|accomplished|went|attended)\b/i;
const ASSISTANT_LOCAL_LLM_AFFIRMATIVE_UNDO = /\b(?:undo|unlog|un-?check(?:ed)?|remove (?:the |my |today'?s )?(?:log|completion|entry)|mark(?:ing|ed)? (?:it|this|that|me)? ?(?:as )?not done|wasn['’]?t done|didn['’]?t (?:do|happen|run)|shouldn'?t (?:count|be logged))\b/i;
const ASSISTANT_LOCAL_LLM_PLAN_CUE = /\b(?:plan|schedule|put|add|place)\b[^.!?;]*\b(?:on|for|at|to|in)\b\s*\S+/i;
const ASSISTANT_LOCAL_LLM_UNPLAN_CUE = /\b(?:remove|unplan|unschedule|take .* off|drop)\b[^.!?;]*\b(?:plan|schedule|agenda|the day|from)\b|\bunplan\b/i;

function assistantLocalLlmSpanAt(state, spanIndex){
  const spans = state.spans || [];
  if(typeof spanIndex!=='number'&&!(typeof spanIndex==='string'&&/^\d+$/.test(spanIndex)))return null;
  const index = Number(spanIndex);
  if(!Number.isInteger(index) || index < 0 || index >= spans.length)return null;
  const span = spans[index];
  if(!span || typeof span.start !== 'number' || typeof span.end !== 'number')return null;
  if(state.request.slice(span.start, span.end) !== span.text)return null;
  return span;
}

// Field relevance, preference routing, and the shared ASSISTANT_FIELD_OWNERSHIP
// policies all live inside assistantFieldRelevant, exactly as the Needle
// extraction pipeline applies them. A span claimed by a sibling field's
// policy never stages through a permissive parser here.
function assistantLocalLlmStageChanges(session, request, def, changes, spanText, uncertain=false){
  const context = {...session, currentRequest:request, _fieldSource:spanText};
  const staged = [];
  for(const change of changes){
    if(!assistantFocusStageParsed(context, change.field, {...change, ok:true}, spanText, uncertain ? 0 : 1, false))return {ok:false, error:`${def.label} could not be staged from that wording.`};
    staged.push(change.field);
    session.changes = context.changes;
    session.unresolved = context.unresolved;
    session.interpretationApproved = null;
    session.savedFingerprint = '';
  }
  if(typeof assistantFocusAskAnywhere === 'function')assistantFocusAskAnywhere(session);
  return {ok:true, staged};
}

// Reuse the same field-specific excerpts as Needle. One user span may
// contain several independent values, such as weekdays and a time window.
// These are suggestions only. Every edit still needs a cited model call.
function assistantLocalLlmFieldHints(state,session){
  const hints=[];
  const catalog=assistantFieldCatalog().filter(def=>assistantFieldApplicable(def,session));
  for(const [index,span] of state.spans.entries()){
    const remOff = typeof assistantReminderOffPolarity === 'function' && assistantReminderOffPolarity(span.text);
    if((!remOff && ASSISTANT_LOCAL_LLM_NEGATION.test(span.text))||ASSISTANT_LOCAL_LLM_PRESERVE.test(span.text)
      ||assistantActionCue(span.text))continue;
    for(const def of catalog){
      if(state.accepted.has(def.id)||!assistantFieldMentioned(def,span.text))continue;
      const sources=assistantFieldSource(def,state.request,[span]);
      if(sources.length!==1)continue;
      const text=sources[0].text;
      if(!text||text.length>100||state.request.slice(sources[0].start,sources[0].end)!==text)continue;
      const parsed=assistantFieldNormalize(def,text,{...session,_fieldBaseline:state.editBaseline,_fieldSource:span.text});
      if(parsed.ok)hints.push({index,id:def.id,text});
      else if(def.id!=='name'&&assistantFieldIsParseFailure(parsed)&&state.unparsed.length<6){
        state.unparsed.push({index,id:def.id,text,error:parsed.error||'Unrecognized wording'});
      }
      if(hints.length===6)return hints;
    }
  }
  return hints;
}

// A clear one-day plan or completion has its own confirmation path. Keep
// the settings tool available for mixed requests, then check each span again.
function assistantLocalLlmActionTool(text){
  const kind=assistantActionCue(text);
  if(kind==='plan'||kind==='unplan')return 'plan_open_item';
  if(kind==='log'||kind==='undo')return 'complete_open_item';
  return null;
}

// Model rewrites supply syntax, never unrelated settings from the snapshot.
// Especially on retries, "by Friday" must not acquire the existing clock,
// length, recurrence, or a hard deadline just because those fields are valid.
function assistantLocalLlmHasEvidence(def,text,session){
  if(assistantFieldMentioned(def,text))return true;
  switch(def.id){
    case 'durationMinutes':return assistantDurationHits(text).length>0;
    case 'dueTime':case 'appointmentStartMinute':case 'exceptionTime':
      return /\b(?:\d{1,2}(?::\d\d)?\s*[ap]m|\d{1,2}:\d\d|noon|midnight|time|clock)\b/i.test(text);
    case 'dueDate':case 'appointmentStartDate':case 'appointmentUntil':case 'planByDate':
      return assistantParseDue(text,session.now)!=null||/\b(?:by|until|on|date|due|deadline|tomorrow|today)\b/i.test(text);
    case 'hardDue':case 'emoji':case 'emojiBgColor':case 'pinned':
    case 'earlyWindowDays':case 'delayAllowanceDays':case 'allowedWeekdays':
    case 'preferredWeekdays':case 'appointmentWeekdays':
      return false;
    default:
      if(typeof ASSISTANT_FOCUS_REMINDER_EDGES !== 'undefined' && ASSISTANT_FOCUS_REMINDER_EDGES[def.id]){
        return /\b(?:off|notif\w*|alarm\w*|alert\w*|remind\w*|warn\w*|heads[ -]?up|drop\w*|missed|silent|mute|quiet)\b/i.test(text);
      }
      return true;
  }
}

function assistantLocalLlmVerifyPatch(call, state, session){
  const result = {staged:false, clarified:false, errors:[], fields:[]};
  const args = assistantLocalLlmParseArgs(call);
  const edits = Array.isArray(args.edits) ? args.edits : [];
  if(edits.length>6){
    result.errors.push('Please split that request into groups of six changes or fewer.');
    return result;
  }
  if(!edits.length){
    result.errors.push('patch_open_item needs at least one edit with a field and spanIndex.');
    return result;
  }
  const catalog = typeof assistantFieldCatalog === 'function' ? assistantFieldCatalog() : [];
  for(const edit of edits){
    const fieldId = String(edit && edit.field || '');
    const def = catalog.find(row => row.id === fieldId);
    if(!def || !assistantFieldApplicable(def, session)){
      result.errors.push(`“${fieldId || '?'}” is not an editable setting here.`);
      continue;
    }
    const span = assistantLocalLlmSpanAt(state, edit.spanIndex);
    if(!span){
      result.errors.push(`${fieldId}: spanIndex ${JSON.stringify(edit.spanIndex)} does not name a span in the request.`);
      continue;
    }
    const spanText = span.text;
    if(state.retryHints&&!state.retryHints.some(h=>h.id===fieldId&&h.index===Number(edit.spanIndex))){
      result.errors.push('Please clarify the remaining change.');
      continue;
    }
    if(fieldId==='name'&&!assistantFieldExplicitRename(spanText)){
      result.errors.push('Please quote an explicit rename instruction.');
      continue;
    }
    const actionTool=assistantLocalLlmActionTool(spanText);
    if(actionTool){
      result.errors.push(`Use ${actionTool} for this action. It does not change saved settings.`);
      continue;
    }
    const target = typeof assistantFocusPreferField === 'function' ? (assistantFocusPreferField(def.id, spanText) || def.id) : def.id;
    const effective = target !== def.id ? catalog.find(row => row.id === target) || def : def;
    if(!assistantFieldApplicable(effective,session)){
      result.errors.push(`${effective.label} is unavailable for this item.`);
      continue;
    }
    const reminderOff = typeof ASSISTANT_FOCUS_REMINDER_EDGES !== 'undefined'
      && Boolean(ASSISTANT_FOCUS_REMINDER_EDGES[effective.id])
      && typeof assistantReminderOffPolarity === 'function'
      && assistantReminderOffPolarity(spanText);
    const modes = reminderOff && assistantReminderOffCommand(spanText);
    if(modes?.length === 1 && !assistantReminderModeFields(session,modes,spanText).includes(effective.id)){
      result.errors.push('That reminder uses a different delivery mode.');
      continue;
    }
    const allowNegativePolarity = (effective.id === 'breakable'
      && ASSISTANT_LOCAL_LLM_DONT_SPLIT.test(spanText)
      && !/\b(?:change|edit|touch|modify|keep|preserve)\b/i.test(spanText))
      || effective.id === 'reminderDnd'
      || effective.id === 'exceptionCancelled'
      || reminderOff;
    if((!allowNegativePolarity && ASSISTANT_LOCAL_LLM_NEGATION.test(spanText)) || ASSISTANT_LOCAL_LLM_PRESERVE.test(spanText)){
      result.errors.push(`“${spanText}” keeps the current setting, so no change was staged. Do not call a write tool for it.`);
      continue;
    }
    if(!assistantLocalLlmHasEvidence(effective,spanText,session)){
      result.errors.push('I couldn’t confirm that setting. What would you like to change?');
      continue;
    }
    const relevantRaw = typeof assistantFieldRelevant !== 'function' || assistantFieldRelevant(effective, spanText);
    // A guessed canonical value must never replace a user-supplied offset,
    // or reinterpret a reminder as a change to the item's scheduled time.
    const calendarField=['dueDate','planByDate','appointmentStartDate','appointmentUntil'].includes(effective.id);
    const missingValue=assistantLocalLlmMissingSetting(spanText);
    const offset=calendarField && /\b(?:days?|weeks?|months?|years?)\b/i.test(spanText);
    const startMode=assistantFieldStartMode(spanText);
    if(startMode&&effective.id!=='reminderStart'){
      result.errors.push('A reminder cannot change the scheduled time or another setting.');
      continue;
    }
    const context={...session, currentRequest:state.request, _fieldSource:spanText, _fieldBaseline:state.editBaseline};
    const hint=state.hints?.find(row=>row.index===Number(edit.spanIndex)&&row.id===effective.id);
    const normalizedRaw = relevantRaw
      ? assistantFieldNormalize(effective, hint?.text||spanText, context)
      : null;
    let normalized = normalizedRaw && normalizedRaw.ok ? normalizedRaw : null;
    let usedCanonical = false;
    const hardNormalizedError = normalizedRaw && !normalizedRaw.ok
      && typeof assistantFieldIsParseFailure === 'function' && !assistantFieldIsParseFailure(normalizedRaw);
    const canRewrite=!normalized && effective.id!=='name' && relevantRaw && !missingValue && !offset && !hardNormalizedError;
    if(canRewrite && assistantFieldMentioned(effective,spanText)){
      // Keep a failed parse available for a constrained translation, even
      // though it could not supply a validated value for the initial hints.
      state.rewrites??=[];
      state.rewrites.push({id:effective.id,index:Number(edit.spanIndex),text:spanText,
        error:normalizedRaw?.error||'Unrecognized wording'});
    }
    if(canRewrite && typeof edit.value === 'string' && edit.value.trim()){
      const candidate = edit.value.trim();
      const isLengthField = typeof ASSISTANT_FIELD_LENGTHS !== 'undefined' && ASSISTANT_FIELD_LENGTHS.has(effective.id);
      const isQuantityField = (typeof ASSISTANT_FIELD_QUANTITIES !== 'undefined' && Boolean(ASSISTANT_FIELD_QUANTITIES[effective.id]))
        || effective.id === 'reminderDueDays';
      const rawDur = (isLengthField
        && typeof assistantDurationHits === 'function' && assistantDurationHits(spanText).length)
        ? assistantParseDuration(spanText) : null;
      const candParsed = assistantFieldNormalize(effective, candidate, context);
      if(candParsed && candParsed.ok){
        const firstChange = candParsed.changes && candParsed.changes[0];
        if(reminderOff && firstChange && firstChange.value !== 'off'){
          result.errors.push(`${effective.label}: "${spanText}" asks to turn reminders off, not to "${firstChange.value}".`);
          continue;
        }
        if((isLengthField || isQuantityField) && firstChange && firstChange.op === 'set'){
          const hasQuantityCue = /\d|[½¼¾]|\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|half|quarter|couple|double|twice|triple|minute|minutes|min|mins|hour|hours|hr|hrs|day|days|week|weeks|meter|meters|metre|metres|km|kilometer|kilometers|kilometre|kilometres|pomodoro)\b/i.test(spanText);
          if(!hasQuantityCue){
            result.errors.push(`${effective.label}: "${spanText}" does not specify a number or length. Do not invent "${candidate}"; choose a setting that matches "${spanText}" (such as reminderMissed for a drop warning) or ask the user.`);
            continue;
          }
        }
        const candDur = rawDur != null && firstChange?.op === 'set' ? Number(firstChange.value) : null;
        if(rawDur != null && candDur != null && candDur !== rawDur){
          result.errors.push(`${effective.label}: value "${candidate}" does not match the duration in "${spanText}".`);
          continue;
        }
        normalized = candParsed;
        usedCanonical = true;
      }else{
        result.errors.push(`${effective.label}: ${candParsed && candParsed.error || (normalizedRaw && normalizedRaw.error) || 'the value could not be read from that wording.'} Do not repeat "${candidate}" — translate it into concrete canonical wording (e.g. clock hours like "7pm to 10pm", a date like "2026-12-01", or weekdays like "Mon, Wed, Fri"), or answer in prose asking the user to clarify.`);
        continue;
      }
    }
    if(!normalized || !normalized.ok){
      result.errors.push(`${effective.label}: ${normalizedRaw && normalizedRaw.error || (relevantRaw ? `“${spanText}” could not be read as ${effective.label.toLowerCase()}. Pass a concise canonical value if rephrasing is needed.` : `“${spanText}” does not read as a ${effective.label.toLowerCase()} change.`)}`);
      continue;
    }
    // A rescue may fill gaps, but cannot overwrite an accepted sibling or
    // silently choose the last of two conflicting answers in this turn.
    const conflict=normalized.changes.find(change=>{
      const previous=state.accepted?.get(change.field);
      return previous&&(previous.op!==change.op||JSON.stringify(previous.value)!==JSON.stringify(change.value));
    });
    if(conflict){
      result.errors.push(`I found conflicting values for ${effective.label.toLowerCase()}. Which should I use?`);
      continue;
    }
    const staged = assistantLocalLlmStageChanges(session, state.request, effective, normalized.changes, spanText, usedCanonical);
    if(!staged.ok){ result.errors.push(staged.error); continue; }
    result.staged = true;
    state.accepted??=new Map();
    for(const change of normalized.changes)state.accepted.set(change.field,change);
    state.covered?.add(span);
    result.fields.push(...staged.staged);
  }
  if(!result.staged && state.spans && state.spans.length){
    const text = state.spans.map(s => s.text).join(' ');
    if(!ASSISTANT_LOCAL_LLM_NEGATION.test(text)){
      if(ASSISTANT_LOCAL_LLM_AFFIRMATIVE_DONE.test(text)){
        result.errors.unshift('That wording logs a completion — call complete_open_item(action="log", spanIndex=...) instead of patch_open_item.');
      }else if(ASSISTANT_LOCAL_LLM_UNPLAN_CUE.test(text)){
        result.errors.unshift('That wording removes a one-day plan — call plan_open_item(action="remove", spanIndex=...) instead of patch_open_item.');
      }else if(ASSISTANT_LOCAL_LLM_PLAN_CUE.test(text)){
        result.errors.unshift('That wording adds a one-day plan — call plan_open_item(action="add", spanIndex=...) instead of patch_open_item.');
      }
    }
  }
  return result;
}

function assistantLocalLlmVerifyAction(call, state, session, kind){
  const result = {staged:false, clarified:false, errors:[]};
  const args = assistantLocalLlmParseArgs(call);
  const action = String(args.action || '');
  if(kind === 'complete' && !['log', 'undo'].includes(action)){
    result.errors.push('complete_open_item action must be log or undo.');
    return result;
  }
  if(kind === 'plan' && !['add', 'remove'].includes(action)){
    result.errors.push('plan_open_item action must be add or remove.');
    return result;
  }
  if(args.spanIndex == null){
    result.errors.push('A spanIndex is required so Tings can verify the request wording.');
    return result;
  }
  const span = assistantLocalLlmSpanAt(state, args.spanIndex);
  if(!span){
    result.errors.push(`spanIndex ${JSON.stringify(args.spanIndex)} does not name a span in the request.`);
    return result;
  }
  const spanText = span.text;
  const negated = kind === 'complete' && action === 'undo'
    ? ASSISTANT_LOCAL_LLM_UNDO_NEGATION.test(spanText)
    : ASSISTANT_LOCAL_LLM_NEGATION.test(spanText);
  if(negated){
    result.errors.push(`“${spanText}” declines the action, so nothing was staged. Do not call a write tool for it.`);
    return result;
  }
  let cued = false;
  if(kind === 'complete'){
    cued = action === 'undo'
      ? (ASSISTANT_LOCAL_LLM_AFFIRMATIVE_UNDO.test(spanText) || (typeof assistantActionCue === 'function' && assistantActionCue(spanText) === 'undo'))
      : (ASSISTANT_LOCAL_LLM_AFFIRMATIVE_DONE.test(spanText) || (typeof assistantActionCue === 'function' && assistantActionCue(spanText) === 'log'));
  }else{
    cued = action === 'remove'
      ? (ASSISTANT_LOCAL_LLM_UNPLAN_CUE.test(spanText) || (typeof assistantActionCue === 'function' && assistantActionCue(spanText) === 'unplan'))
      : (ASSISTANT_LOCAL_LLM_PLAN_CUE.test(spanText) || (typeof assistantActionCue === 'function' && assistantActionCue(spanText) === 'plan'));
  }
  const expected=assistantActionCue(spanText);
  if(expected && expected!==({log:'log',undo:'undo',add:'plan',remove:'unplan'})[action]){
    result.errors.push(`The cited span requests ${expected}. Check the action direction.`);
    return result;
  }
  if(!cued){
    result.errors.push(`“${spanText}” does not affirmatively request that action, so nothing was staged.`);
    return result;
  }
  const hostKind = kind === 'complete' ? (action === 'undo' ? 'undo' : 'log') : (action === 'remove' ? 'unplan' : 'plan');
  if(typeof assistantFocusBuildAction !== 'function'){
    result.errors.push('Actions are unavailable in this session.');
    return result;
  }
  // Collect optional secondary modifier spans (date, time, minutes, value,
  // note, place), validated through the same host span table and joined in
  // original request order so multi-clause logs/plans keep their modifiers.
  const extraKeys = kind === 'complete'
    ? ['dateSpanIndex', 'minutesSpanIndex', 'valueSpanIndex', 'noteSpanIndex']
    : ['dateSpanIndex', 'timeSpanIndex', 'placeSpanIndex'];
  const picked = new Map([[Number(args.spanIndex), span]]);
  for(const key of extraKeys){
    if(args[key] == null)continue;
    const extraSpan = assistantLocalLlmSpanAt(state, args[key]);
    if(extraSpan && !ASSISTANT_LOCAL_LLM_NEGATION.test(extraSpan.text)){
      picked.set(Number(args[key]), extraSpan);
    }
  }
  const actionText = [...picked.values()]
    .sort((a, b) => a.start - b.start)
    .map(row => row.text)
    .join(', ');
  const built = assistantFocusBuildAction(session, hostKind, actionText);
  if(!built){
    // The host raised its own specific clarification (item-action). Surface
    // that question; a repair retry must never override it.
    result.clarified = true;
    return result;
  }
  if(!built.ready){
    result.errors.push(String(built.summary || 'That action could not be staged.'));
    return result;
  }
  session.itemActions = session.itemActions || [];
  session.itemActions.push(built);
  for(const source of picked.values())state.covered?.add(source);
  result.staged = true;
  return result;
}

// ---------------------------------------------------------------------------
// Keep diagnostic details in the repair turn, out of the user-facing review.
function assistantLocalLlmClarification(error){
  if(!error||/spanIndex|open_item|canonical|write tool|cite.*span|cited span/i.test(error)){
    return 'I couldn’t match that change to your words. Which setting and value should I use?';
  }
  return error;
}

function assistantLocalLlmReviewRescue(session,state,jobs,errors){
  session.continuationError = '';
  const covered=phrase=>phrase&&[...state.covered].some(span=>assistantFocusPhraseIn(span.text,phrase));
  for(const job of jobs){
    if(job.status!=='retryable_failed'&&!(job.status==='needs_input'&&(job.parseFailure||job.unextracted)))continue;
    if(state.accepted.has(job.id)||job.spans?.every(span=>covered(span.text)))job.status='superseded';
  }
  session.pendingFamilies = [...new Set(jobs.filter(job=>job.status==='retryable_failed').map(job=>job.family))];
  session.unresolved = (session.unresolved || []).filter(row=>{
    if(!row.genericFallback&&!row.parseFailure&&row.field!=='request')return true;
    if(state.accepted.has(row.field)||covered(row.phrase))return false;
    return state.spans.length>1 && (row.phrase||jobs.some(job=>job.id===row.field&&job.status==='needs_input'));
  });
  const missed=state.spans.find((span,index)=>!state.covered.has(span)
    && !jobs.some(job=>(job.preserved||job.status==='staged'&&job.proposal)
      && job.spans?.some(source=>source.start>=span.start&&source.end<=span.end))
    && !ASSISTANT_LOCAL_LLM_PRESERVE.test(span.text)&&!ASSISTANT_LOCAL_LLM_NEGATION.test(span.text)
    && (state.hints?.some(h=>h.index===index)||state.rewrites?.some(h=>h.index===index)||assistantFocusEditSignal(span.text)||assistantActionCue(span.text)));
  state.missed=missed;
  if(errors.length||missed){
    assistantFocusUnresolve(session,{field:'request',family:'request',blocking:true,
      question:missed?`I couldn’t confirm “${missed.text}”. What should I change for that part?`:assistantLocalLlmClarification(errors[0])});
  }
  for(const issue of assistantFocusDraftIssues(session)){
    if(!session.unresolved.some(row=>row.field===issue.field))assistantFocusUnresolve(session,issue);
  }
  return session.unresolved.some(row=>row.blocking!==false)?'partial':'staged';
}

// The bounded turn. Read-only turns can only move session.answer and trace;
// rescue turns stage through the verified host paths above. A stale turn
// (Stop, item switch, revision change) discards every late event.

function assistantLocalLlmIsCurrent(ctx){
  if(ctx.epoch !== _assistantLocalLlmEpoch)return false;
  if(_assistantLocalLlmActive && _assistantLocalLlmActive.requestId !== ctx.requestId)return false;
  if(ctx.session.targetId !== ctx.targetId)return false;
  if(ctx.session.requestRevision !== ctx.revision)return false;
  if(typeof assistantFocusAlive === 'function' && !assistantFocusAlive(ctx.session))return false;
  return true;
}

function assistantLocalLlmCompact(result){
  let text = '';
  try{ text = JSON.stringify(result); }catch(_){ text = String(result && result.text || ''); }
  if(text.length > ASSISTANT_LOCAL_LLM_TOOL_RESULT_CHARS)return text.slice(0, ASSISTANT_LOCAL_LLM_TOOL_RESULT_CHARS);
  return text;
}

function assistantLocalLlmToolDetail(call){
  const args = assistantLocalLlmParseArgs(call);
  const name = call && call.name;
  if(name === 'answer_schedule'){
    const bits = [];
    if(args.date)bits.push(String(args.date));
    if(args.minutes)bits.push(`${args.minutes}m`);
    if(args.after)bits.push(`after ${args.after}`);
    else if(args.start)bits.push(args.end ? `${args.start}–${args.end}` : String(args.start));
    return bits.join(' · ');
  }
  if(name === 'lookup_item'){
    const bits = [];
    if(args.name)bits.push(String(args.name));
    if(args.query)bits.push(String(args.query));
    return bits.join(' · ');
  }
  if(name === 'answer_items'){
    const bits = [];
    if(args.status && args.status !== 'all')bits.push(String(args.status));
    if(args.kind && args.kind !== 'all')bits.push(String(args.kind));
    if(args.search)bits.push(String(args.search));
    return bits.join(' · ');
  }
  if(name === 'answer_weather')return [args.date, args.query].filter(Boolean).join(' · ');
  if(name === 'answer_settings')return String(args.kind || '');
  if(name === 'patch_open_item'){
    const edits = Array.isArray(args.edits) ? args.edits.slice(0,6) : [];
    return edits.map(e => (typeof assistantFocusField === 'function' && assistantFocusField(e && e.field)?.label) || (e && e.field) || '').filter(Boolean).slice(0, 2).join(', ');
  }
  return '';
}

// Use the existing query engine when the entire question specifies the
// filters. A general progress summary can include other kinds or priorities.
function assistantLocalLlmVerifiedRead(request,session){
  const text=assistantNormText(request).replace(/[?.!]+$/,'');
  const count=text.match(/^(?:how many|count(?: my)?) (?:(open|done|overdue) )?(?:p([0-5]) )?(tasks|habits|events|items)(?: do i have| are there| are (open|done|overdue))?$/);
  if(count&&!(count[1]&&count[4])){
    const args={query:'list',aggregate:'count',kind:count[3]==='items'?'all':count[3].slice(0,-1),status:count[1]||count[4]||'all'};
    if(count[2])args.conditions=[{field:'priority',op:'eq',value:Number(count[2])}];
    return assistantAnswerItems(args,assistantLocalLlmLocalContext(Date.now())).text;
  }
  const duration=text.match(/^(?:how long (?:is|does)|what(?:'s| is) the duration of) (.+?)(?: take| last)?$/);
  if(duration){
    const name=duration[1];
    if(ASSISTANT_LOCAL_LLM_OPEN_PRONOUNS.has(name))return assistantFocusSavedValueAnswer('durationMinutes',session);
    const matches=load().filter(item=>assistantNormText(item.name)===name);
    if(matches.length===1&&matches[0].durationMinutes)return `${matches[0].name} takes ${assistantQueryDurationText(matches[0].durationMinutes)}.`;
  }
  if(/^where (?:should|can|must|do) i (?:be (?:when i do|for)|do) (?:it|this|this habit|this task)$/.test(text)){
    return assistantFocusSavedValueAnswer('places',session);
  }
  return '';
}

// Neither the recent-log summary nor the display preference identifies a
// viewer or reconstructs an old score. Answer these limits from the host;
// putting them in every prompt made small models decline unrelated reads.
function assistantLocalLlmReadLimit(request,session){
  const text=assistantNormText(request);
  if(/\bwho\b.*\b(?:shares?|sharing|view|see|access|viewed)\b/.test(text)&&/\b(?:this|it|my)\b/.test(text)){
    const visibility=assistantFocusFormatValue('sharedDisplay',session.source,session);
    return `I cannot identify individual viewers. The saved shared display setting for ${session.source.name} is “${visibility}”.`;
  }
  if(/\bscore\b/.test(text)&&/\b(?:last (?:year|month|week)|yesterday|in 20\d\d|score history|historical score)\b/.test(text)){
    return 'I cannot look up a score from that period. I can check your saved completions or explain the current score.';
  }
  const place=text.match(/\b(?:weather|forecast|temperature|rain|wind) (?:like )?in ([a-z][a-z .'’-]*?)(?: today| tomorrow| tonight)?[?.!]*$/i);
  if(place&&!/^(?:the |this |next |a |my |today|tomorrow|tonight|now|here|monday|tuesday|wednesday|thursday|friday|saturday|sunday)/.test(place[1])
    &&!assistantActionDatePhrases(place[1]).length
    &&!(assistantFocusSettings().locations||[]).some(row=>assistantNormText(row.name)===place[1])){
    return 'I can only check the configured forecast. I cannot look up a different city by name.';
  }
  return '';
}

async function assistantLocalLlmRunFocusedTurn(session, request, opts){
  opts = opts || {};
  const mode = opts.mode === 'rescue' ? 'rescue' : 'read_only';
  const verified=mode==='read_only'&&session.source&&(assistantLocalLlmVerifiedRead(request,session)||assistantLocalLlmReadLimit(request,session));
  if(!opts.needleState){
    if(mode==='rescue')request=assistantFocusResolveReply(session,request);
    const handled=assistantFocusLocalReply(session,request);
    if(handled)return handled;
    if(mode==='read_only'&&!session.bulk&&!verified&&!assistantFocusOtherTarget(session,request)){
      const intent=assistantFocusQuestionIntent(request,session);
      if(intent&&['field','history','state','howChange'].includes(intent.kind)){
        session.answer={...assistantFocusQuestionAnswer(intent,session,request),kind:intent.kind,field:intent.field};
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
    }
    if(mode==='rescue'){
      session.currentRequest=request;
      session.answer=null;
      session.itemActions=[];
      const missing=assistantLocalLlmMissingSetting(request);
      if(missing){
        assistantFocusUnresolve(session,{field:'request',family:'request',question:'What value should I use for '+missing+'?'});
        return {type:'focus',session,html:assistantFocusReviewHtml(session)};
      }
    }
  }
  const availability=mode==='read_only'&&assistantFocusAvailability(request,session);
  if(availability)return assistantFocusAnswerAvailability(session,availability);
  if(verified){
    session.answer={kind:'help',text:verified};
    assistantFocusThinkFinish(session,'done');
    return {type:'focus',session,html:assistantFocusReviewHtml(session)};
  }
  const bridge = assistantLocalLlmBridge();
  const started = typeof performance !== 'undefined' ? performance.now() : Date.now();
  if(!session._turnStartedAt && typeof assistantFocusThinkStart === 'function')assistantFocusThinkStart(session);
  if(request && !session.currentRequest)session.currentRequest = request;
  const state = {request, spans:assistantFieldSpans(request), accepted:new Map(), covered:new Set(), unparsed:[],
    editBaseline:opts.needleState?.editBaseline||assistantFocusMaterialize(session)};
  const jobs=(opts.needleState?.jobs||[]).filter(job=>job.request===request);
  for(const job of jobs){
    if(job.status!=='staged'||!job.proposal)continue;
    for(const change of job.proposal.changes)state.accepted.set(change.field,change);
  }
  const finish = extra => {
    const ms = Math.round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - started);
    if(typeof assistantFocusThinkFinish === 'function')assistantFocusThinkFinish(session, 'done');
    session.trace = session.trace || [];
    session.trace.push({family:'local-llm', mode, ms, ...(extra || {})});
    return {type:'focus', session, html:typeof assistantFocusReviewHtml === 'function' ? assistantFocusReviewHtml(session) : ''};
  };
  if(!bridge || !assistantLocalLlmReady()){
    assistantFocusUnresolve(session, {field:'request', family:'request', notice:'question', blocking:false,
      question:'I mainly help edit this item. You can also ask about its saved settings or open History to see your logs.'});
    return finish({outcome:'not-ready'});
  }
  const requestId = `llm-${++_assistantLocalLlmSerial}`;
  const ctx = {requestId, epoch:_assistantLocalLlmEpoch, session, targetId:session.targetId, revision:session.requestRevision, mode,
    onToken:typeof opts.onToken === 'function' ? opts.onToken : null,
    rounds:0, promptTokens:0, completionTokens:0, cacheHitTokens:0, tools:[], rejected:[], staged:[], outcome:''};
  _assistantLocalLlmActive = {requestId, epoch:_assistantLocalLlmEpoch, onToken:delta => {
    if(ctx.epoch !== _assistantLocalLlmEpoch)return;
    const text = String(delta || '');
    if(text){
      session._liveAnswerText = (session._liveAnswerText || '') + text;
      if(typeof assistantFocusThinkStep === 'function'){
        assistantFocusThinkStep(session, 'llm-write', 'Writing answer', {status:'active', engine:'local-llm'});
      }
    }
    if(ctx.onToken)ctx.onToken(text);
  }};
  assistantLocalLlmEnsureTokenListener();
  const modelId = assistantLocalLlmChosenModelId();
  let tools = mode === 'rescue'
    ? assistantLocalLlmWriteTools(session)
    : assistantLocalLlmReadTools();
  if(mode==='rescue'&&state.spans.length===1&&assistantActionClauses(request).length===1){
    const only=assistantLocalLlmActionTool(request);
    if(only&&tools.some(tool=>tool.name===only)){
      tools=tools.filter(tool=>tool.name===only);
      const direction={plan:'add',unplan:'remove',log:'log',undo:'undo'}[assistantActionCue(request)];
      tools[0].parameters.properties.action.enum=[direction];
    }
  }
  if(mode==='rescue')state.hints=assistantLocalLlmFieldHints(state,session);
  const messages = [
    {role:'system', content:assistantLocalLlmSystemPrompt(mode)},
    {role:'user', content:assistantLocalLlmSnapshot(session, request, mode, state)}
  ];
  ctx.tools = tools.map(tool => tool.name);
  let finalText = '';
  let repairUsed = false;
  let stagedWrites = false;
  // Re-translate only unfinished instructions. Keep original span indexes
  // and re-run the same host verifier, even if the model ignores the schema.
  const retrySettings = (span=null) => {
    if(repairUsed)return false;
    const patch=tools.find(tool=>tool.name==='patch_open_item');
    if(!patch)return false;
    const props=patch.parameters.properties.edits.items.properties;
    const hints=[];
    const candidates=[...state.hints,...(state.rewrites||[])];
    // A prose-only turn may have no model-selected field at all. Fall back
    // to the parser's failed candidates only for otherwise unmatched spans.
    for(const hint of [...candidates,...state.unparsed.filter(row=>!candidates.some(h=>h.index===row.index))]){
      if(span&&state.spans[hint.index]!==span||state.accepted.has(hint.id)||!props.field.enum.includes(hint.id))continue;
      if(!hints.some(h=>h.index===hint.index&&h.id===hint.id))hints.push(hint);
    }
    if(!hints.length||hints.length>6)return false;
    const indexes=[...new Set(hints.map(h=>h.index))];
    if(!span&&indexes.length!==state.spans.length)return false;
    repairUsed=true;
    state.retryHints=hints;
    tools=[patch];
    props.field.enum=[...new Set(hints.map(h=>h.id))];
    props.spanIndex.enum=indexes;
    const sources=indexes.map(i=>'['+i+'] '+JSON.stringify(state.spans[i].text));
    const matches=hints.map(h=>'['+h.index+'] '+h.id+' = '+JSON.stringify(h.text));
    const failed=hints.filter(h=>h.error);
    if(failed.length){
      const item=patch.parameters.properties.edits.items;
      if(failed.length===hints.length)item.required=[...item.required,'value'];
      for(const hint of failed){
        const help=assistantGuideHelp(hint.id);
        matches.push(hint.id+' means '+help.description+' Parser feedback: '+hint.error);
      }
      matches.push('Supply value in simple wording the parser understands. Preserve units, direction and qualifiers. Do not guess missing details.');
    }
    messages.splice(1,messages.length-1,{role:'user',content:[
      'Translate the unfinished request into patch_open_item edits. Use the original values and units. No prose.',
      'User spans: '+sources.join(' | '),'Matching settings: '+matches.join('; ')
    ].join('\n')});
    finalText='';
    return true;
  };
  const thinkStep = (id, label, extra) => {
    if(typeof assistantFocusThinkStep === 'function'){
      assistantFocusThinkStep(session, id, label, {engine:'local-llm', ...(extra || {})});
    }
  };
  const notifyProgress = label => {
    session._focusLocalLlmStatus = label;
    if(typeof opts.onProgress === 'function'){
      try{ opts.onProgress({phase:'think', family:'local-llm', label}); }catch(_){}
    }
  };
  try{
    session.localLlmOffer = null;
    assistantLocalLlmPrepareRam(modelId);
    const isOsModel = assistantLocalLlmIsOsModel(modelId);
    const needsLoad = _assistantLocalLlmLoadedModelId !== modelId || _assistantLocalLlmState.phase !== 'loaded';
    if(needsLoad){
      thinkStep('llm-load', isOsModel ? 'Connecting to Android AI' : 'Loading on-device model', {status:'active'});
      notifyProgress(isOsModel ? 'Connecting to Android AI…' : 'Loading on-device model…');
    }else{
      notifyProgress(isOsModel ? 'Thinking with Android AI…' : 'Thinking on device…');
    }
    await assistantLocalLlmEnsureLoaded(modelId);
    if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
    if(needsLoad)thinkStep('llm-load', isOsModel ? 'Connected to Android AI' : 'Loaded on-device model', {status:'done'});
    for(let round = 0; round < ASSISTANT_LOCAL_LLM_MAX_ROUNDS; round += 1){
      ctx.rounds = round + 1;
      const roundLabel = round === 0
        ? (mode === 'rescue' ? 'Understanding wording on device…' : 'Thinking on device…')
        : (repairUsed && mode === 'rescue' ? 'Refining wording on device…' : 'Writing answer on device…');
      thinkStep(`llm-round-${round}`, roundLabel.replace(/…$/, ''), {status:'active'});
      notifyProgress(roundLabel);
      const res = await bridge.complete({
        requestId, modelId, messages, tools,
        maxTokens:ASSISTANT_LOCAL_LLM_MAX_TOKENS, temperature:0, enableThinking:false
      });
      if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
      ctx.promptTokens += Number(res && res.promptTokens) || 0;
      ctx.completionTokens += Number(res && res.completionTokens) || 0;
      ctx.cacheHitTokens += Number(res && res.cacheHitTokens) || 0;
      if(res && res.cancelled)throw new Error('On-device inference was interrupted.');
      const rawText = String(res && res.text || '');
      const thinkBlocks = [...rawText.matchAll(/<think>([\s\S]*?)<\/think>/gi)].map(m => m[1].trim()).filter(Boolean);
      const reasoning = String(res && res.reasoning || '').trim();
      const extraThought = [reasoning, ...thinkBlocks].filter(Boolean).join('\n');
      if(extraThought){
        session.thinkingText = session.thinkingText ? `${session.thinkingText}\n${extraThought}` : extraThought;
      }
      finalText = rawText.replace(/<think>[\s\S]*?<\/think>\s*/gi, '').trim();
      thinkStep(`llm-round-${round}`, roundLabel.replace(/…$/, ''), {status:'done'});
      const calls = Array.isArray(res && res.toolCalls) ? res.toolCalls : [];
      if(state.retryHints&&(!calls.length||calls.some(call=>call.name!=='patch_open_item'))){
        if(!stagedWrites)assistantFocusUnresolve(session,{field:'request',family:'request',question:'No change was confirmed. Which setting and value should I use?'});
        finalText='';
        break;
      }
      const callIdFor = (call, idx) => String(call && call.id || `call-${round}-${idx}`);
      const reads = calls.filter(call => ASSISTANT_LOCAL_LLM_READ_TOOL_NAMES.has(call && call.name)).slice(0, 3);
      let writes = calls.filter(call => ASSISTANT_LOCAL_LLM_WRITE_TOOLS.has(call && call.name)).slice(0, 3);
      const unknown = calls.filter(call => !ASSISTANT_LOCAL_LLM_READ_TOOL_NAMES.has(call && call.name)
        && !ASSISTANT_LOCAL_LLM_WRITE_TOOLS.has(call && call.name));
      for(const call of unknown)ctx.rejected.push({tool:String(call && call.name), reason:'unknown-tool'});
      if(mode !== 'rescue'){
        for(const call of writes)ctx.rejected.push({tool:String(call && call.name), reason:'read-only-mode'});
        // The dispatcher rejects every write tool in read-only mode without
        // touching session.changes or session.itemActions. One bounded retry
        // without write tools lets the model finish as prose or a read call.
        if(writes.length && !repairUsed && round + 1 < ASSISTANT_LOCAL_LLM_MAX_ROUNDS){
          repairUsed = true;
          const batch = [...reads, ...writes];
          const localCtx = reads.length ? assistantLocalLlmLocalContext(Date.now()) : null;
          messages.push({role:'assistant', content:finalText || '',
            tool_calls:batch.map((call, idx) => ({id:callIdFor(call, idx), type:'function',
              function:{name:String(call.name), arguments:JSON.stringify(assistantLocalLlmParseArgs(call))}}))});
          for(let idx = 0; idx < batch.length; idx += 1){
            const call = batch[idx];
            const id = callIdFor(call, idx);
            if(ASSISTANT_LOCAL_LLM_WRITE_TOOLS.has(call.name)){
              messages.push({role:'tool', tool_call_id:id, name:String(call.name),
                content:JSON.stringify({ok:false, error:'Write tools are unavailable in this read-only chat. Use a read tool or answer in prose.'})});
            }else{
              const result = await assistantLocalLlmReadAdapter(call, session, localCtx);
              if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
              ctx.tools.push(`used:${call.name}`);
              messages.push({role:'tool', tool_call_id:id, name:String(call.name), content:assistantLocalLlmCompact(result)});
            }
          }
          finalText = '';
          continue;
        }
        writes = [];
      }
      if(mode==='rescue'&&!writes.length&&round+1<ASSISTANT_LOCAL_LLM_MAX_ROUNDS
        && !/\?\s*$/.test(finalText)&&retrySettings())continue;
      if(writes.length){
        let clarified = false;
        const errors = [];
        const perCallError = [];
        for(let idx = 0; idx < writes.length; idx += 1){
          const call = writes[idx];
          const detail = assistantLocalLlmToolDetail(call);
          const verdict = call.name === 'patch_open_item'
            ? assistantLocalLlmVerifyPatch(call, state, session)
            : assistantLocalLlmVerifyAction(call, state, session, call.name === 'complete_open_item' ? 'complete' : 'plan');
          if(verdict.staged){
            stagedWrites = true;
            ctx.staged.push(call.name);
            thinkStep(`llm-write-${round}-${idx}`, call.name === 'patch_open_item' ? 'Staged setting change' : call.name === 'complete_open_item' ? 'Prepared completion' : 'Prepared day plan', {
              status:'done', detail
            });
          }else{
            thinkStep(`llm-write-${round}-${idx}`, 'Checked wording', {status:'done', detail:detail || 'needs clearer format'});
          }
          if(verdict.clarified)clarified = true;
          errors.push(...verdict.errors);
          perCallError.push(verdict.errors.join(' ') || 'That call was rejected.');
        }
        if(stagedWrites){
          ctx.outcome=assistantLocalLlmReviewRescue(session,state,jobs,errors);
          // Only the host review can report which writes actually happened.
          finalText='';
          if(state.missed&&!clarified&&round+1<ASSISTANT_LOCAL_LLM_MAX_ROUNDS&&retrySettings(state.missed))continue;
          break;
        }
        // A host clarification (invalid action wording) is specific and must
        // not be overridden by a rescue retry. Everything else feeds the exact
        // validation message back for one repair retry; still-invalid spans
        // surface through the normal clarification UI instead of a guess.
        if(!clarified && !repairUsed && round + 1 < ASSISTANT_LOCAL_LLM_MAX_ROUNDS){
          if(retrySettings())continue;
          repairUsed = true;
          messages.push({role:'assistant', content:finalText || '',
            tool_calls:writes.map((call, idx) => ({id:callIdFor(call, idx), type:'function',
              function:{name:String(call.name), arguments:JSON.stringify(assistantLocalLlmParseArgs(call))}}))});
          for(let idx = 0; idx < writes.length; idx += 1){
            const call = writes[idx];
            messages.push({role:'tool', tool_call_id:callIdFor(call, idx), name:String(call.name),
              content:JSON.stringify({ok:false, error:perCallError[idx], retry:'Rephrase as a simple setting and value. Keep the original spanIndex and meaning. Omit unrelated settings. Ask if unclear.'})});
          }
          finalText = '';
          continue;
        }
        finalText='';
        ctx.outcome = 'write-rejected';
        if(!clarified){
          session.unresolved = (session.unresolved || []).filter(row => row.field !== 'request' && !row.genericFallback && !row.parseFailure);
          assistantFocusUnresolve(session, {field:'request', family:'request',
            question:assistantLocalLlmClarification(errors[0])});
        }
        break;
      }
      // The schedule tool already returns a complete answer. Recover a
      // dropped duration and avoid letting another pass reverse yes and no.
      if(reads.length===1&&reads[0].name==='answer_schedule'&&assistantLocalLlmParseArgs(reads[0]).query==='free'
        && !/\b(?:and|also|or)\b|[?;].+\S/i.test(request)&&assistantDurationHits(request).length===1){
        const minutes=assistantParseDuration(request);
        const call={...reads[0],arguments:{...assistantLocalLlmParseArgs(reads[0]),minutes}};
        const result=await assistantLocalLlmReadAdapter(call,session,assistantLocalLlmLocalContext(Date.now()));
        if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus',cancelled:true,session};
        if(result.ok&&result.text){
          ctx.tools.push('used:answer_schedule');
          finalText=result.text;
          ctx.outcome='answered';
          break;
        }
      }
      if(reads.length && round + 1 < ASSISTANT_LOCAL_LLM_MAX_ROUNDS){
        const now = Date.now();
        const localCtx = assistantLocalLlmLocalContext(now);
        const toolLabels = {answer_schedule:'Checking your schedule', answer_items:'Checking your items',
          lookup_item:'Checking item details', answer_weather:'Checking the forecast', answer_settings:'Checking saved settings'};
        const firstLabel = toolLabels[reads[0] && reads[0].name] || 'Checking app data';
        for(let idx = 0; idx < reads.length; idx += 1){
          const call = reads[idx];
          thinkStep(`llm-read-${round}-${idx}`, toolLabels[call.name] || 'Checking app data', {
            status:'active', detail:assistantLocalLlmToolDetail(call)
          });
        }
        notifyProgress(`${firstLabel}…`);
        messages.push({role:'assistant', content:finalText || '',
          tool_calls:reads.map((call, idx) => ({id:callIdFor(call, idx), type:'function',
            function:{name:String(call.name), arguments:JSON.stringify(assistantLocalLlmParseArgs(call))}}))});
        for(let idx = 0; idx < reads.length; idx += 1){
          const call = reads[idx];
          const result = await assistantLocalLlmReadAdapter(call, session, localCtx);
          if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
          ctx.tools.push(`used:${call.name}`);
          thinkStep(`llm-read-${round}-${idx}`, (toolLabels[call.name] || 'Checking app data').replace(/^Checking /, 'Checked '), {
            status:'done', detail:assistantLocalLlmToolDetail(call)
          });
          messages.push({role:'tool', tool_call_id:callIdFor(call, idx), name:String(call.name), content:assistantLocalLlmCompact(result)});
        }
        continue;
      }
      ctx.outcome = ctx.outcome || (reads.length ? 'answered' : 'answered-direct');
      break;
    }
    if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
  }catch(error){
    if(_assistantLocalLlmActive && _assistantLocalLlmActive.requestId === requestId)_assistantLocalLlmActive = null;
    if(error && error.name === 'AbortError')return {type:'focus', cancelled:true, session};
    if(!assistantLocalLlmIsCurrent(ctx))return {type:'focus', cancelled:true, session};
    ctx.outcome = 'error';
    if(!stagedWrites && !state.retryHints){
      session.localLlmOffer={request,mode,afterNeedle:Boolean(opts.needleState),retryPending:opts.retryPending};
    }
    if(typeof assistantFocusThinkFinish === 'function')assistantFocusThinkFinish(session, 'error');
    if(!state.retryHints && !session.unresolved.some(row=>row.field==='request' && !row.notice))assistantFocusUnresolve(session, {field:'request', family:'request', notice:'question', blocking:false,
      question:'The on-device model could not answer that. Rephrase, or try again in a moment.'});
    session.trace = session.trace || [];
    session.trace.push({family:'local-llm', error:String(error && error.message || error)});
    return finish({outcome:'error'});
  }finally{
    session._focusLocalLlmStatus = '';
    if(_assistantLocalLlmActive && _assistantLocalLlmActive.requestId === requestId)_assistantLocalLlmActive = null;
  }
  assistantLocalLlmScheduleUnload();
  // A failed tool call followed by a narrative about the item does not
  // resolve the original edit. Keep explicit questions and refusals.
  if(mode==='rescue'&&repairUsed&&!stagedWrites&&finalText&&!/\?|\b(?:cannot|can.t|unable|unavailable|unsupported)\b/i.test(finalText)){
    finalText='';
    assistantFocusUnresolve(session,{field:'request',family:'request',question:'I couldn’t confirm the change. Which setting and value should I use?'});
  }
  // Generated prose alone is never evidence that an edit was made.
  if(mode==='rescue'&&!stagedWrites&&finalText&&/\b(?:done|saved|changed|updated|scheduled|set|logged|marked|removed|added|staged|applied)\b/i.test(finalText)
    && !/\b(?:cannot|couldn.t|can.t|not|didn.t|unable|never)\b/i.test(finalText)){
    finalText='';
    assistantFocusUnresolve(session,{field:'request',family:'request',question:'No change was confirmed. What would you like to change?'});
  }
  if(finalText){
    const chosenModel = assistantLocalLlmModel(modelId);
    session.answer = {
      text:finalText,
      kind:'local-llm',
      osManaged:assistantLocalLlmIsOsModel(modelId),
      modelLabel:chosenModel && chosenModel.label || ''
    };
    // Clear stale generic fallback notices, prior question dead-end notices,
    // and transient Needle errors once Tier 2 produces a grounded answer;
    // leave non-fallback clarifications untouched.
    session.continuationError = '';
    if(mode==='read_only')session.unresolved = (session.unresolved || []).filter(row => !row.genericFallback && !row.parseFailure && row.notice !== 'question');
  }else if(!stagedWrites && ctx.outcome !== 'write-rejected' && !(session.unresolved || []).length){
    session.answer = {text:'I could not read that reliably on device. Please rephrase it.', kind:'help'};
  }
  return finish({
    outcome:ctx.outcome || (stagedWrites ? 'staged' : 'answered'),
    rounds:ctx.rounds, promptTokens:ctx.promptTokens, completionTokens:ctx.completionTokens,
    cacheHitTokens:ctx.cacheHitTokens, toolsRequested:ctx.tools, rejected:ctx.rejected, staged:ctx.staged
  });
}

const ASSISTANT_LOCAL_LLM_QUESTION_LEAD = /^(?:(?:hi|hey|hello)[,!]?\s+)?(?:do\s+i|does\s+(?:this|it)|am\s+i|can\s+i|could\s+i|would\s+i|will\s+(?:this|it|i)|should\s+(?:i|this|it)|is\s+(?:there|this|it)|are\s+(?:there|any)|was\s+(?:this|it)|were\s+there|did\s+i|have\s+i|has\s+(?:this|it)|what(?:'s|s)?|when(?:'s|s)?|where(?:'s|s)?|which|who(?:'s|s)?|why|how\s+(?!about\b))\b/i;
const ASSISTANT_LOCAL_LLM_READ_ASK = /^(?:(?:hi|hey|hello)[,!]?\s+)?(?:please\s+)?(?:(?:can|could|would|will)\s+(?:you|u)\s+(?:please\s+)?)?(?:check|tell\s+me|show\s+me|let\s+me\s+know|find\s+out|see\s+if|explain|summari[sz]e|describe|overview|list|compare)\b/i;
const ASSISTANT_LOCAL_LLM_DIRECT_EDIT_LEAD = /^(?:(?:hi|hey|hello)[,!]?\s+)?(?:please\s+)?(?:(?:can|could|would|will)\s+(?:you|u|we)\s+(?:please\s+)?)?(?:set|change|make|switch|turn|move|keep|rename|convert|reset|clear|remove|drop|delete|add|include|exclude|tag|mark|restrict|limit|put|push|bump|snooze|pin|unpin|plan|unplan|log|complete|finish|undo)\b/i;

function assistantLocalLlmLooksLikeQuestion(request){
  const text = String(request || '').trim();
  if(!text)return false;
  if(typeof assistantFocusAsksQuestion === 'function' && assistantFocusAsksQuestion(text))return true;
  if(ASSISTANT_LOCAL_LLM_READ_ASK.test(text))return true;
  if(ASSISTANT_LOCAL_LLM_QUESTION_LEAD.test(text))return true;
  return false;
}

// Decide whether a post-Needle escalation should run in read_only mode (all 5
// read tools, zero writes) vs rescue mode (open-item write tools). Questions
// that slipped past the pre-Needle gate (e.g. "Should I change this to 45
// minutes?" or "Can you check if I'm free at 5pm?") need read tools, not writes.
function assistantLocalLlmIsReadOnlyFallback(request){
  const text = String(request || '').trim();
  if(!text || !assistantLocalLlmLooksLikeQuestion(text))return false;
  if(ASSISTANT_LOCAL_LLM_DIRECT_EDIT_LEAD.test(text))return false;
  if(typeof assistantActionCue === 'function' && assistantActionCue(text) && !ASSISTANT_LOCAL_LLM_READ_ASK.test(text))return false;
  return true;
}

// Pre-Needle question eligibility (independent of whether the model is already
// downloaded). Shared by automatic Tier 2 routing and the inline download offer.
function assistantLocalLlmWouldHandleQuestion(request, session, opts){
  void opts;
  const intent = typeof assistantFocusQuestionIntent === 'function' ? assistantFocusQuestionIntent(request, session) : null;
  const asks = (intent && intent.kind === 'unknown')
    || assistantLocalLlmLooksLikeQuestion(request);
  if(!asks)return false;
  if(ASSISTANT_LOCAL_LLM_DIRECT_EDIT_LEAD.test(request))return false;
  if(typeof assistantFocusEditSignal === 'function' && assistantFocusEditSignal(request))return false;
  if(typeof assistantActionCue === 'function' && assistantActionCue(request))return false;
  if((session.unresolved || []).some(row => row.blocking !== false))return false;
  return true;
}

// Pre-Needle question gate. A pure question reaches Tier 2 only when every
// guard holds: the model is ready, the text asks rather than edits, no action
// cue waits, and no blocking clarification is open.
function assistantLocalLlmCanHandleQuestion(request, session, opts){
  return assistantLocalLlmReady() && assistantLocalLlmWouldHandleQuestion(request, session, opts);
}

function assistantLocalLlmMissingSetting(request){
  return String(request||'').match(/^(?:please )?(?:change|move|set) (?:the |its |a )?(duration|priority|due date|deadline)[.!?]*$/i)?.[1];
}

// Post-Needle escalation eligibility (independent of download state). Shared by
// automatic rescue and the inline download offer when Needle cannot handle a turn.
function assistantLocalLlmWouldRescueTurn(session, state, opts){
  if(!session || session.operation !== 'edit')return false;
  if(state && state.revision != null && session.requestRevision !== state.revision)return false;
  const o = opts || {};
  if(session.answer)return false;
  // A missing scalar needs the user's input. A second parser cannot infer it.
  if(assistantLocalLlmMissingSetting(state?.request))return false;
  const unresolved = session.unresolved || [];
  // Never override wrong-item boundaries, multi-choice ambiguity pickers, or
  // explicit non-fallback guidance pickers.
  if(unresolved.some(row => {
    if(row.notice === 'other')return true;
    if(row.choices && row.choices.length > 1)return true;
    if(!row.genericFallback && row.choices && row.choices.length)return true;
    return false;
  }))return false;
  const retryPending = o.retryPending != null ? o.retryPending
    : Boolean(state && (state.jobs || []).some(job => job.status === 'retryable_failed'));
  if(retryPending || session.continuationError)return true;
  const hasHardJobFailure = Boolean(state && (state.jobs || []).some(job => job.status === 'needs_input'
    && !job.unextracted && !job.parseFailure
    && (state.revision == null || job.revision === state.revision)));
  const hasHardUnresolved = unresolved.some(row => !row.genericFallback && !row.parseFailure
    && row.field && row.field !== 'request' && row.blocking !== false);
  if(hasHardJobFailure || hasHardUnresolved)return false;
  if(!o.handled && !o.acted)return true;
  // Partial turn: Needle staged at least one field, but another clause failed to
  // parse or went unhandled — rescue the failed part while keeping staged edits.
  const hasRecoverableFailure = unresolved.some(row => row.parseFailure || row.genericFallback)
    || Boolean(state && (state.jobs || []).some(job => job.status === 'needs_input'
      && (job.unextracted || job.parseFailure)
      && (state.revision == null || job.revision === state.revision)));
  return hasRecoverableFailure;
}

// Post-Needle escalation gate. Escalate to Tier 2 when Needle could not handle
// the turn, failed to parse part or all of it (parseFailure / unextracted /
// genericFallback), or hit a runtime failure (retryPending / continuationError).
// Hard range bounds, explicit conflicts, wrong-item notices, and multi-choice
// ambiguity pickers stay with their exact deterministic clarifications.
function assistantLocalLlmCanRescueTurn(session, state, opts){
  return assistantLocalLlmReady() && assistantLocalLlmWouldRescueTurn(session, state, opts);
}
