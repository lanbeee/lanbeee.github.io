// Two-way parts of a personal clone that a task definition does not carry:
// undone and edited history, planned times, snoozes, and the shared places,
// busy times and weather profiles. Both devices load this file. The second
// device records small changes; the main device applies them and republishes.

const CLONE_EDITS_KEY = 'tings_clone_edits_v1';
const CLONE_ENDED_KEY = 'tings_clone_ended_v1';
const CLONE_EDIT_KEEP_MS = 60 * 86400000;
const CLONE_RECEIPT_LIMIT = 500;
// A second device compacting old history must not erase it on the main one.
const CLONE_MAX_LOG_REMOVALS = 20;
let _cloneApplyingAt = 0;

function cloneJson(value){ return JSON.stringify(replicaStableValue(value === undefined ? null : value)); }

// ---- history, planned times and snoozes -------------------------------------

function cloneLogKey(log){
  if(log && typeof log === 'object' && log.plan){
    return `p:${Number(log.ts) || 0}|${log.timed ? 1 : 0}|${String(log.locationId || '')}`;
  }
  return replicaLogKey(log);
}

function cloneSnoozeState(habit){
  return {
    until:habit && habit.snoozedUntil || null,
    dates:habit && habit.snoozedDates || []
  };
}

// New finished sessions already travel through the completion queue. This
// covers everything else that can happen to an item's activity.
function cloneActivityChange(prior,habit){
  const before = new Map((prior.logs || []).map(log=>[cloneLogKey(log),log]));
  const after = new Map((habit.logs || []).map(log=>[cloneLogKey(log),log]));
  const logs = [];
  let removed = 0;
  for(const [key,log] of before){
    if(after.has(key)){
      const now = after.get(key);
      if(cloneJson(now) !== cloneJson(log)) logs.push({key,log:now});
    }else{ logs.push({key,log:null}); removed += 1; }
  }
  for(const [key,log] of after){
    if(!before.has(key) && log && typeof log === 'object' && log.plan) logs.push({key,log});
  }
  if(removed > CLONE_MAX_LOG_REMOVALS){
    for(let i=logs.length-1;i>=0;i--) if(!logs[i].log) logs.splice(i,1);
  }
  const snooze = cloneSnoozeState(habit);
  const snoozeChanged = cloneJson(snooze) !== cloneJson(cloneSnoozeState(prior));
  if(!logs.length && !snoozeChanged) return null;
  return {logs,snooze:snoozeChanged ? snooze : null};
}

// Applying the same change twice gives the same result, so a retry is safe.
function applyCloneActivity(habit,change){
  if(!habit || !change) return false;
  const before = cloneJson([habit.logs || [],cloneSnoozeState(habit)]);
  let logs = normalizeLogs(habit.logs);
  for(const item of (Array.isArray(change.logs) ? change.logs : []).slice(0,MAX_LOGS)){
    const key = String(item && item.key || '');
    if(!key) continue;
    logs = logs.filter(log=>cloneLogKey(log) !== key);
    if(item.log) logs.push(item.log);
  }
  habit.logs = normalizeLogs(logs);
  habit.lastLog = latestActualLog(habit.logs);
  if(change.snooze && typeof change.snooze === 'object'){
    habit.snoozedUntil = Number(change.snooze.until) || null;
    habit.snoozedDates = Array.isArray(change.snooze.dates) ? change.snooze.dates : [];
  }
  return cloneJson([habit.logs,cloneSnoozeState(habit)]) !== before;
}

function cloneRemovedOperationIds(change){
  return (Array.isArray(change && change.logs) ? change.logs : [])
    .filter(item=>item && !item.log && /^op:[0-9a-f]{32}$/.test(String(item.key || '')))
    .map(item=>item.key.slice(3));
}

// ---- shared places, busy times, weather profiles ----------------------------

function cloneRegistryEntries(key,value){
  if(Array.isArray(value)){
    const seen = new Map();
    return value.map(item=>{
      // Busy times have no id. Their name identifies them; a repeated name
      // falls back to its position among the same-named ones.
      const base = String(item && item.id || item && item.label || cloneJson(item));
      const count = seen.get(base) || 0;
      seen.set(base,count + 1);
      return [count ? `${base}#${count}` : base,item];
    });
  }
  return Object.entries(value && typeof value === 'object' ? value : {});
}

function cloneSettingsChange(before,after){
  const changes = {};
  for(const key of CLONE_SHARED_SETTING_KEYS){
    const prev = before && before[key], next = after && after[key];
    if(cloneJson(prev) === cloneJson(next)) continue;
    const isRegistry = value=>value == null || typeof value === 'object';
    if(!isRegistry(prev) || !isRegistry(next) || (prev == null && next == null)){
      changes[key] = {value:next == null ? null : next};
      continue;
    }
    const old = new Map(cloneRegistryEntries(key,prev)), now = new Map(cloneRegistryEntries(key,next));
    const set = [], del = [];
    for(const [id,value] of now) if(!old.has(id) || cloneJson(old.get(id)) !== cloneJson(value)) set.push([id,value]);
    for(const id of old.keys()) if(!now.has(id)) del.push(id);
    changes[key] = {list:Array.isArray(next) || Array.isArray(prev),set,del};
  }
  return Object.keys(changes).length ? changes : null;
}

function applyCloneSettings(settings,changes,isStale = ()=>false){
  const next = {...settings};
  for(const key of CLONE_SHARED_SETTING_KEYS){
    const change = changes && changes[key];
    if(!change || typeof change !== 'object') continue;
    if(!Array.isArray(change.set)){
      if(!isStale(key,'')) next[key] = change.value;
      continue;
    }
    const entries = cloneRegistryEntries(key,next[key]);
    const index = new Map(entries.map(([id],i)=>[id,i]));
    for(const pair of change.set){
      const [id,value] = Array.isArray(pair) ? pair : [];
      if(!id || isStale(key,id)) continue;
      if(index.has(id)) entries[index.get(id)] = [id,value];
      else{ index.set(id,entries.length); entries.push([id,value]); }
    }
    const gone = new Set((change.del || []).filter(id=>!isStale(key,id)));
    const kept = entries.filter(([id])=>!gone.has(id));
    next[key] = change.list ? kept.map(([,value])=>value) : Object.fromEntries(kept);
  }
  return next;
}

// ---- which device edited last (main device only) ----------------------------

function cloneEdits(){
  try{ return JSON.parse(localStorage.getItem(CLONE_EDITS_KEY) || 'null'); }
  catch(_){ return null; }
}
function saveCloneEdits(edits){
  try{
    if(edits) localStorage.setItem(CLONE_EDITS_KEY,JSON.stringify(edits));
    else localStorage.removeItem(CLONE_EDITS_KEY);
  }catch(_){ }
}
function syncCloneEditTracking(feed){
  const wanted = householdAgendaDevices(feed).length > 0;
  const edits = cloneEdits();
  if(wanted && !edits) saveCloneEdits({items:{},settings:{}});
  else if(!wanted && edits) saveCloneEdits(null);
}

function cloneChangedFields(prior,habit){
  const before = prior ? replicaHabitDefinition(prior) : {}, after = replicaHabitDefinition(habit);
  return [...new Set([...Object.keys(before),...Object.keys(after)])]
    .filter(field=>JSON.stringify(before[field]) !== JSON.stringify(after[field]));
}

function cloneNoteOwnerItems(previous,next){
  const edits = cloneEdits();
  if(!edits) return;
  const at = _cloneApplyingAt || Date.now();
  const old = new Map((previous || []).filter(h=>h && h.hid).map(h=>[h.hid,h]));
  let changed = false;
  for(const habit of (next || [])){
    const prior = old.get(habit.hid);
    if(!prior || JSON.stringify(prior) === JSON.stringify(habit)) continue;
    for(const field of cloneChangedFields(prior,habit)){
      edits.items = edits.items || {};
      (edits.items[habit.hid] = edits.items[habit.hid] || {})[field] = at;
      changed = true;
    }
  }
  if(!changed) return;
  const cutoff = Date.now() - CLONE_EDIT_KEEP_MS;
  for(const [hid,fields] of Object.entries(edits.items)){
    for(const field of Object.keys(fields)) if(fields[field] < cutoff) delete fields[field];
    if(!Object.keys(fields).length) delete edits.items[hid];
  }
  saveCloneEdits(edits);
}

// Different fields edited on the two devices both survive. When both changed
// the same field, the later edit wins.
function mergeCloneDefinition(current,payload){
  const edits = (cloneEdits() || {}).items || {};
  const own = edits[payload.hid] || {};
  const at = Number(payload.createdAt) || 0;
  const merged = {...current};
  for(const field of payload.changed){
    if(field === 'hid' || field === 'logs' || Number(own[field]) > at) continue;
    if(Object.prototype.hasOwnProperty.call(payload.habit,field)) merged[field] = payload.habit[field];
    else delete merged[field];
  }
  return merged;
}
function cloneDeleteIsLatest(payload){
  const own = ((cloneEdits() || {}).items || {})[payload.hid] || {};
  return Object.values(own).every(at=>at <= (Number(payload.createdAt) || 0));
}

function applyCloneSettingsPayload(payload){
  const edits = (cloneEdits() || {}).settings || {};
  const at = Number(payload.createdAt) || 0;
  _cloneApplyingAt = at || Date.now();
  try{
    saveSortSettings(applyCloneSettings(loadSortSettings(),payload.changes,(key,id)=>Number(edits[`${key}|${id}`]) > at));
    sortSettings = loadSortSettings();
  }finally{ _cloneApplyingAt = 0; }
  if(typeof syncSettingsControls === 'function') syncSettingsControls();
  if(typeof refreshWeatherForecast === 'function') void refreshWeatherForecast();
}

// Called by saveSortSettings() on either device.
function onCloneSettingsSaved(previous,next){
  if(typeof replicaDisplayRequested === 'function' && replicaDisplayRequested()){
    const enrolled = replicaEnrollment();
    if(!enrolled || !enrolled.replicaMode) return;
    const changes = cloneSettingsChange(previous,next);
    if(!changes) return;
    queueCloneOperation(enrolled,{kind:'settings',action:'settings',hid:'',changes});
    writeReplicaEnrollment(enrolled);
    replicaSyncSoon();
    return;
  }
  const edits = cloneEdits();
  if(!edits) return;
  const changes = cloneSettingsChange(previous,next);
  if(!changes) return;
  if(typeof householdAgendaSaved === 'function') householdAgendaSaved();
  const at = _cloneApplyingAt || Date.now();
  edits.settings = edits.settings || {};
  for(const [key,change] of Object.entries(changes)){
    const ids = change.set ? [...change.set.map(pair=>pair[0]),...change.del] : [''];
    for(const id of ids) edits.settings[`${key}|${id}`] = at;
  }
  const cutoff = Date.now() - CLONE_EDIT_KEEP_MS;
  for(const id of Object.keys(edits.settings)) if(edits.settings[id] < cutoff) delete edits.settings[id];
  saveCloneEdits(edits);
}

// ---- second device queue ----------------------------------------------------

function queueCloneOperation(enrolled,op){
  const operation = {...op,operationId:shareRandomHex(16),rowId:shareRandomHex(8),createdAt:Date.now()};
  enrolled.replicaPendingChanges = {...(enrolled.replicaPendingChanges || {}),[operation.operationId]:operation};
  enrolled.replicaOutbox = unionReplicaOps(enrolled.replicaOutbox,[operation]);
  return operation;
}

function queueCloneActivity(enrolled,previousById,nextById){
  for(const [hid,habit] of nextById){
    const change = cloneActivityChange(previousById.get(hid) || {logs:[]},habit);
    if(!change) continue;
    const removed = new Set(cloneRemovedOperationIds(change));
    if(removed.size){
      enrolled.replicaOutbox = (enrolled.replicaOutbox || []).filter(op=>!(op && !op.kind && removed.has(op.operationId)));
      for(const id of removed) delete (enrolled.replicaPendingCompletions || {})[id];
    }
    queueCloneOperation(enrolled,{kind:'activity',action:'activity',hid,change});
  }
}

// Changes the main device has not confirmed yet stay visible here.
function reapplyClonePendingChanges(enrolled,habits,settings){
  let nextSettings = settings;
  const pending = Object.values(enrolled.replicaPendingChanges || {}).sort((a,b)=>a.createdAt - b.createdAt);
  for(const op of pending){
    if(op.action === 'activity') applyCloneActivity(habits.find(h=>h && h.hid === op.hid),op.change);
    else if(op.action === 'settings') nextSettings = applyCloneSettings(nextSettings || {},op.changes);
  }
  return nextSettings;
}

// ---- when the link ends -----------------------------------------------------

function cloneEndedRecord(){
  try{ return JSON.parse(localStorage.getItem(CLONE_ENDED_KEY) || 'null'); }
  catch(_){ return null; }
}
function clearCloneEnded(){
  try{ localStorage.removeItem(CLONE_ENDED_KEY); }catch(_){ }
  const banner = document.getElementById('clone-ended');
  if(banner) banner.remove();
}
function leaveCloneLocally(reason){
  try{
    localStorage.removeItem(sharedDisplayEnrollmentKey());
    if(reason) localStorage.setItem(CLONE_ENDED_KEY,JSON.stringify({reason,at:Date.now()}));
  }catch(_){ }
  const url = new URL(location.href);
  url.searchParams.delete('display');
  location.replace(url.href);
}

// The main phone may be lost, so this never needs its approval.
async function makeThisDeviceMain(){
  const enrolled = replicaEnrollment();
  if(enrolled && enrolled.feedId && enrolled.deviceCredential){
    try{
      await shareFetch(`/v1/agendas/${enrolled.feedId}/display-access`,{
        method:'DELETE',credential:enrolled.deviceCredential,timeoutMs:REPLICA_ACCESS_TIMEOUT_MS
      });
    }catch(_){ /* Offline or already signed out: the session lapses by itself. */ }
  }
  leaveCloneLocally('');
}

function mountCloneEndedBanner(){
  if(!cloneEndedRecord() || document.getElementById('clone-ended')) return;
  const banner = document.createElement('div');
  banner.id = 'clone-ended';
  banner.className = 'clone-ended';
  banner.setAttribute('role','status');
  banner.innerHTML = `<p><strong>No longer linked to your main device</strong><span>Everything is still here. Changes stay on this device until you link again.</span></p><div class="btn-row"><a class="btn" href="./agenda-display.html">link again</a><button type="button" class="btn primary">use it on its own</button></div>`;
  banner.querySelector('button').addEventListener('click',clearCloneEnded);
  document.body.appendChild(banner);
}
if(globalThis.TingsNative?.sharingEnabled !== false && !globalThis.TingsNative?.isHeadless){
  document.addEventListener('DOMContentLoaded',mountCloneEndedBanner);
}
