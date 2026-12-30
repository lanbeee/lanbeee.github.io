// The second device of a personal clone. It has a normal local Tings database
// and planner; the encrypted agenda endpoint only carries changes between the
// two. This keeps it useful while the main device is closed.

const REPLICA_DISPLAY_POLL_MS = 3 * 60 * 1000;
const REPLICA_LIVE_CHECK_MS = 30 * 60 * 1000;
const REPLICA_SEND_TOGETHER = 40;
let _replicaRefreshedAt = 0;
const REPLICA_DISPLAY_TIMEOUT_MS = 15 * 1000;
const REPLICA_CHROME_HIDDEN_KEY = 'tings_replica_chrome_hidden_v1';
let _replicaRefreshBusy = false;
let _replicaFlushBusy = false;
let _replicaPull = null;
let _replicaClockTimer = null;
let _replicaPollTimer = null;
let _replicaChromeBound = false;
let _replicaLastPull = null;
let _replicaStatusText = '';

function replicaLastPullSummary(){
  return _replicaLastPull;
}

function noteReplicaPull(reason, details){
  _replicaLastPull = { at:Date.now(), reason, ...(details || {}) };
  if(typeof tingsShareLog === 'function') tingsShareLog(`replica.pull.${reason}`, _replicaLastPull);
}

function replicaEnrollmentActive(){
  const enrolled = replicaEnrollment();
  return Boolean(enrolled && enrolled.feedId && enrolled.deviceCredential && enrolled.contentKey);
}

function replicaDisplayQueryRequested(){
  try{ return new URLSearchParams(location.search).get('display') === '1'; }
  catch(_){ return false; }
}

// Installed PWAs launch manifest start_url without ?display=1. Enrollment on
// this origin means this device is the paired display, not the owner phone.
function replicaDisplayRequested(){
  // Checked before ?display=1 so the launch build never enters display mode.
  if(globalThis.TingsNative?.sharingEnabled === false) return false;
  return replicaEnrollmentActive() || replicaDisplayQueryRequested();
}

function ensureReplicaDisplayQuery(){
  if(replicaDisplayQueryRequested()) return;
  try{
    const url = new URL(location.href);
    url.searchParams.set('display','1');
    history.replaceState(null,'',url.pathname + url.search + url.hash);
  }catch(_){ }
}

function replicaEnrollment(){
  // The launch build treats saved enrollment as absent without reading it;
  // the stored record survives for a later personal build.
  if(globalThis.TingsNative?.sharingEnabled === false) return null;
  try{ return JSON.parse(localStorage.getItem(AGENDA_DISPLAY_KEY) || 'null'); }
  catch(_){ return null; }
}

function writeReplicaEnrollment(value){
  try{
    if(value){
      localStorage.setItem(AGENDA_DISPLAY_KEY,JSON.stringify(value));
      if(typeof clearSharedDisplaySessionEnded === 'function') clearSharedDisplaySessionEnded();
    }else{
      localStorage.removeItem(AGENDA_DISPLAY_KEY);
    }
  }catch(_){ }
}

function forgetReplicaDisplaySession(){
  if(typeof endSharedDisplaySession === 'function') endSharedDisplaySession();
  else writeReplicaEnrollment(null);
}

function endReplicaDisplayAuthorization(){
  // A clone is someone's working planner. Losing the link must never look like
  // losing the plans, so it stays in the app and says what happened.
  const enrolled = replicaEnrollment();
  if(enrolled && enrolled.replicaMode){
    leaveCloneLocally('unlinked');
    return;
  }
  forgetReplicaDisplaySession();
  location.replace('agenda-display.html');
}

function replicaLogFingerprint(log){
  if(typeof log === 'number') return `n:${log}`;
  if(!log || typeof log !== 'object') return '';
  return `o:${Number(log.ts) || 0}|${Number(log.minutes) || ''}|${Number(log.value) || ''}|${String(log.note || '')}`;
}

function replicaLogOperationId(log){
  const operationId = log && typeof log === 'object' ? String(log.operationId || '') : '';
  return /^[0-9a-f]{32}$/.test(operationId) ? operationId : '';
}

function replicaLogKey(log){
  const operationId = replicaLogOperationId(log);
  return operationId ? `op:${operationId}` : replicaLogFingerprint(log);
}

function replicaLogIsActual(log){
  if(log && typeof log === 'object' && log.plan) return false;
  const ts = Number(log && typeof log === 'object' ? log.ts : log);
  return Number.isFinite(ts) && ts > 0 && ts <= Date.now() + 60000;
}

function replicaActualLogs(habit){
  return (Array.isArray(habit && habit.logs) ? habit.logs : []).filter(replicaLogIsActual);
}

// Give every completion created on the replica a durable identity before
// save() writes it. Habit timestamps are deliberately snapped to a day/window
// boundary, so content alone cannot distinguish two equal-sized chunks.
function stampReplicaCompletionIds(previous,next,enrolled){
  const priorByHid = new Map((Array.isArray(previous) ? previous : [])
    .filter(h=>h && h.hid).map(h=>[h.hid,replicaActualLogs(h)]));
  for(const habit of (Array.isArray(next) ? next : [])){
    const binding = enrolled && enrolled.replicaRows && habit && enrolled.replicaRows[habit.hid];
    if(!binding || !Array.isArray(habit.logs)) continue;
    const prior = priorByHid.get(habit.hid) || [];
    const used = new Set();
    const priorByOperation = new Map();
    for(let i=0;i<prior.length;i++){
      const operationId = replicaLogOperationId(prior[i]);
      if(operationId) priorByOperation.set(operationId,i);
    }
    // Preserve explicit identities first, independent of equal-log ordering.
    for(const log of replicaActualLogs(habit)){
      const operationId = replicaLogOperationId(log);
      const index = operationId ? priorByOperation.get(operationId) : null;
      if(index != null) used.add(index);
    }
    habit.logs = habit.logs.map(log=>{
      if(!replicaLogIsActual(log)) return log;
      if(replicaLogOperationId(log)) return log;
      const fingerprint = replicaLogFingerprint(log);
      const priorIndex = prior.findIndex((candidate,index)=>
        !used.has(index) && replicaLogFingerprint(candidate) === fingerprint
      );
      if(priorIndex >= 0){
        used.add(priorIndex);
        const priorOperationId = replicaLogOperationId(prior[priorIndex]);
        if(!priorOperationId) return log;
        return {
          ...(typeof log === 'object' ? log : {ts:Number(log)}),
          source:'shared_display',operationId:priorOperationId
        };
      }
      return {
        ...(typeof log === 'object' ? log : {ts:Number(log)}),
        source:'shared_display',operationId:shareRandomHex(16)
      };
    });
  }
  return next;
}

function unionReplicaOps(primary,secondary){
  const out = [];
  const seenOp = new Set();
  const seenDefHid = new Set();
  for(const op of [...(Array.isArray(primary) ? primary : []),...(Array.isArray(secondary) ? secondary : [])]){
    if(!op || !op.operationId || seenOp.has(op.operationId)) continue;
    if(op.kind === 'definition'){
      if(seenDefHid.has(op.hid)) continue;
      seenDefHid.add(op.hid);
    }
    seenOp.add(op.operationId);
    out.push(op);
  }
  out.sort((a,b)=>{
    const ak = a && a.kind === 'definition' ? 0 : 1;
    const bk = b && b.kind === 'definition' ? 0 : 1;
    if(ak !== bk) return ak - bk;
    return (Number(a && a.createdAt) || 0) - (Number(b && b.createdAt) || 0);
  });
  // The Worker can hold at most 100 pending records at once, but that is a
  // server-side backpressure limit rather than a local durability limit. Keep
  // every unsent operation here; flushReplicaOutbox drains them as the owner
  // consumes and acknowledges batches.
  return out;
}

// Snapshot merge and same-revision GET writes replace the whole enrollment
// record. Re-read localStorage and union by operationId so a completion saved
// while a GET is in flight is not wiped.
function adoptLiveReplicaQueues(enrolled){
  const live = replicaEnrollment();
  if(!enrolled || !live) return enrolled;
  enrolled.replicaOutbox = unionReplicaOps(live.replicaOutbox,enrolled.replicaOutbox);
  enrolled.replicaPendingDefinitions = {
    ...(enrolled.replicaPendingDefinitions && typeof enrolled.replicaPendingDefinitions === 'object'
      ? enrolled.replicaPendingDefinitions : {}),
    ...(live.replicaPendingDefinitions && typeof live.replicaPendingDefinitions === 'object'
      ? live.replicaPendingDefinitions : {})
  };
  enrolled.replicaPendingCompletions = {
    ...(enrolled.replicaPendingCompletions && typeof enrolled.replicaPendingCompletions === 'object'
      ? enrolled.replicaPendingCompletions : {}),
    ...(live.replicaPendingCompletions && typeof live.replicaPendingCompletions === 'object'
      ? live.replicaPendingCompletions : {})
  };
  enrolled.replicaPendingChanges = {...(enrolled.replicaPendingChanges || {}),...(live.replicaPendingChanges || {})};
  return enrolled;
}

function replicaSnapshotOperationIds(replica){
  const ids = new Set();
  for(const item of (Array.isArray(replica && replica.items) ? replica.items : [])){
    const logs = item && item.habit && Array.isArray(item.habit.logs) ? item.habit.logs : [];
    for(const log of logs){
      const operationId = log && typeof log === 'object' ? String(log.operationId || '') : '';
      if(operationId) ids.add(operationId);
    }
  }
  return ids;
}

function applyReplicaSnapshotReceipts(enrolled,replica){
  const pendingCompletions = enrolled.replicaPendingCompletions && typeof enrolled.replicaPendingCompletions === 'object'
    ? {...enrolled.replicaPendingCompletions}
    : {};
  const pendingDefinitions = enrolled.replicaPendingDefinitions && typeof enrolled.replicaPendingDefinitions === 'object'
    ? {...enrolled.replicaPendingDefinitions}
    : {};
  const acknowledgedLogKeys = new Set();
  const acknowledgedIds = new Set();
  const receiptIds = [
    ...(Array.isArray(replica && replica.completionReceipts) ? replica.completionReceipts : []),
    ...replicaSnapshotOperationIds(replica)
  ];
  for(const operationId of receiptIds){
    const pending = pendingCompletions[operationId];
    if(pending){
      acknowledgedLogKeys.add(`${pending.hid}|${pending.logKey}`);
      delete pendingCompletions[operationId];
    }
    if(operationId) acknowledgedIds.add(operationId);
  }
  const receipts = new Map((Array.isArray(replica && replica.definitionReceipts) ? replica.definitionReceipts : [])
    .filter(item=>item && item.operationId).map(item=>[item.operationId,item]));
  const definitions=new Map((Array.isArray(replica?.items) ? replica.items : [])
    .filter(item=>item?.habit?.hid).map(item=>[item.habit.hid,item.definitionHash || replicaHabitDefinitionHash(normalize([item.habit])[0])]));
  for(const [hid,pending] of Object.entries(pendingDefinitions)){
    // Receipts are bounded. A large calendar import can outlive that receipt
    // window; the matching published definition is durable acceptance too.
    const published=pending?.action==='upsert' && definitions.has(hid) && definitions.get(hid)===pending.definitionHash;
    if(pending && (receipts.has(pending.operationId) || published)){
      delete pendingDefinitions[hid];
      acknowledgedIds.add(pending.operationId);
    }
  }
  for(const operationId of Object.keys(enrolled.replicaPendingChanges || {})){
    if(!receipts.has(operationId)) continue;
    delete enrolled.replicaPendingChanges[operationId];
    acknowledgedIds.add(operationId);
  }
  enrolled.replicaPendingCompletions = pendingCompletions;
  enrolled.replicaPendingDefinitions = pendingDefinitions;
  enrolled.replicaOutbox = (Array.isArray(enrolled.replicaOutbox) ? enrolled.replicaOutbox : [])
    .filter(op=>!op || !acknowledgedIds.has(op.operationId));
  return acknowledgedLogKeys;
}

function replicaCompletionBinding(enrolled,hid){
  if(!enrolled || !hid) return null;
  if(!enrolled.replicaRows || typeof enrolled.replicaRows !== 'object') enrolled.replicaRows = {};
  const existing = enrolled.replicaRows[hid];
  if(existing && /^[0-9a-f]{16}$/.test(String(existing.rowId || ''))) return existing;
  const pending = enrolled.replicaPendingDefinitions && enrolled.replicaPendingDefinitions[hid];
  const fromPending = String(pending && pending.rowId || '');
  const fromExisting = String(existing && existing.rowId || '');
  const rowId = /^[0-9a-f]{16}$/.test(fromPending)
    ? fromPending
    : (/^[0-9a-f]{16}$/.test(fromExisting) ? fromExisting : shareRandomHex(8));
  if(pending) pending.rowId = rowId;
  const binding = {
    rowId,
    definitionHash:String((pending && pending.definitionHash) || (existing && existing.definitionHash) || '')
  };
  enrolled.replicaRows[hid] = binding;
  return binding;
}

function queueReplicaCompletion(enrolled,habit,log,binding){
  const key = replicaLogKey(log);
  if(!key || !habit || !habit.hid || !binding) return false;
  const existingOperationId = replicaLogOperationId(log);
  if(existingOperationId && replicaOwnOperationIds(enrolled).has(existingOperationId)) return false;
  const outbox = Array.isArray(enrolled.replicaOutbox) ? enrolled.replicaOutbox.slice() : [];
  const pendingCompletions = enrolled.replicaPendingCompletions && typeof enrolled.replicaPendingCompletions === 'object'
    ? {...enrolled.replicaPendingCompletions}
    : {};
  if(outbox.some(op=>op && op.hid === habit.hid && op.logKey === key)) return false;
  if(Object.values(pendingCompletions).some(pending=>pending && pending.hid === habit.hid && pending.logKey === key)) return false;
  const operationId = existingOperationId || shareRandomHex(16);
  const completedAt = Number(log && typeof log === 'object' ? log.ts : log) || Date.now();
  const scheduledDay = /^\d{4}-\d{2}-\d{2}$/.test(String(log && log.scheduledDay || ''))
    ? String(log.scheduledDay)
    : (typeof dateKey === 'function' ? dateKey(completedAt) : '');
  outbox.push({
    operationId,hid:habit.hid,rowId:binding.rowId,logKey:key,
    minutes:Math.max(0,Math.round(Number(log && log.minutes) || 0)),
    occurrenceKey:String(log && log.occurrenceKey || '').slice(0,160),
    scheduleOptionId:String(log && log.scheduleOptionId || '').slice(0,64),
    scheduledDay,
    start:Number(log && log.start) || 0,
    completedAt,
    createdAt:Date.now(),
    // A clone's entry is kept exactly as it was logged, value and note included.
    log:normalizeLogs([log])[0] || null
  });
  pendingCompletions[operationId] = {hid:habit.hid,logKey:key};
  enrolled.replicaOutbox = unionReplicaOps(outbox,[]);
  enrolled.replicaPendingCompletions = pendingCompletions;
  return true;
}

// `history` says how far the main device's copy can be trusted: 'full', 'recent'
// (its oldest entries were trimmed to fit), or '' from an older version.
function foldReplicaLocalLogs(habits,localById,acknowledgedLogKeys,pendingCompletions,history = ''){
  const pending = pendingCompletions && typeof pendingCompletions === 'object' ? pendingCompletions : {};
  for(const habit of habits){
    const previous = localById.get(habit.hid);
    const logs = Array.isArray(habit.logs) ? habit.logs.slice() : [];
    const known = new Set(logs.map(replicaLogKey));
    const actual = logs.filter(replicaLogIsActual).map(logTime);
    const coveredFrom = history === 'full' ? 0
      : (history === 'recent' && actual.length ? Math.min(...actual) : Infinity);
    const incomingOpIds = new Set(logs.map(log=>log && typeof log === 'object' ? String(log.operationId || '') : '').filter(Boolean));
    for(const log of replicaActualLogs(previous)){
      const key = replicaLogKey(log);
      if(known.has(key) || acknowledgedLogKeys.has(`${habit.hid}|${key}`)) continue;
      const pendingOp = Object.keys(pending).find(operationId=>{
        const item = pending[operationId];
        return item && item.hid === habit.hid && item.logKey === key;
      });
      if(pendingOp && incomingOpIds.has(pendingOp)) continue;
      // An entry missing from the period the main device sent was removed
      // there, unless this device has yet to report it.
      if(!pendingOp && logTime(log) >= coveredFrom) continue;
      if(key && !known.has(key)){ logs.push(log); known.add(key); }
    }
    habit.logs = logs;
  }
}

// The first save can come before the first library has been installed (an import
// just after linking): it is queued like any other, so the first poll does not
// erase it.
function beforeReplicaDeviceDataSave(previous,next){
  if(!replicaDisplayRequested()) return next;
  const enrolled = replicaEnrollment();
  if(!enrolled || !enrolled.replicaRows) return next;
  return stampReplicaCompletionIds(previous,next,enrolled);
}

// Called by save(). Only newly-added actual logs become outbound operations;
// edits, planner caches, and presentation settings never generate traffic.
function onReplicaDeviceDataSaved(previous,next){
  if(!replicaDisplayRequested()) return;
  const enrolled = replicaEnrollment();
  if(!enrolled || !enrolled.deviceCredential) return;
  if(!enrolled.replicaRows || typeof enrolled.replicaRows !== 'object') enrolled.replicaRows = {};
  const before = new Map((Array.isArray(previous) ? previous : []).filter(h=>h && h.hid).map(h=>[
    h.hid,new Set(replicaActualLogs(h).map(replicaLogKey))
  ]));
  const outbox = Array.isArray(enrolled.replicaOutbox) ? enrolled.replicaOutbox.slice() : [];
  const pendingDefinitions = enrolled.replicaPendingDefinitions && typeof enrolled.replicaPendingDefinitions === 'object'
    ? {...enrolled.replicaPendingDefinitions}
    : {};
  const pendingCompletions = enrolled.replicaPendingCompletions && typeof enrolled.replicaPendingCompletions === 'object'
    ? {...enrolled.replicaPendingCompletions}
    : {};
  enrolled.replicaOutbox = outbox;
  enrolled.replicaPendingDefinitions = pendingDefinitions;
  enrolled.replicaPendingCompletions = pendingCompletions;
  const nextById = new Map((Array.isArray(next) ? next : []).filter(h=>h && h.hid).map(h=>[h.hid,h]));
  const previousById = new Map((Array.isArray(previous) ? previous : []).filter(h=>h && h.hid).map(h=>[h.hid,h]));
  for(const [hid,habit] of nextById){
    const prior = previousById.get(hid);
    const beforeHash = prior ? replicaHabitDefinitionHash(prior) : '';
    const afterHash = replicaHabitDefinitionHash(habit);
    if(beforeHash === afterHash) continue;
    const operationId = shareRandomHex(16);
    const binding = enrolled.replicaRows[hid];
    const pending = pendingDefinitions[hid];
    const baseDefinitionHash = pending
      ? pending.baseDefinitionHash
      : String(binding && binding.definitionHash || beforeHash || '');
    const rowId = String(binding && binding.rowId || pending && pending.rowId || shareRandomHex(8));
    const operation = {
      operationId,hid,action:'upsert',habit:replicaHabitDefinition(habit),
      definitionHash:afterHash,baseDefinitionHash,rowId,createdAt:Date.now(),
      ...(prior ? {changed:[...new Set([...(pending && pending.changed || []),...cloneChangedFields(prior,habit)])]} : {})
    };
    pendingDefinitions[hid] = operation;
    enrolled.replicaRows[hid] = {rowId,definitionHash:afterHash};
    for(let i=outbox.length-1;i>=0;i--){
      if(outbox[i] && outbox[i].kind === 'definition' && outbox[i].hid === hid) outbox.splice(i,1);
    }
    outbox.push({...operation,kind:'definition'});
  }
  for(const [hid,prior] of previousById){
    if(nextById.has(hid)) continue;
    const binding = enrolled.replicaRows[hid];
    const existingPending = pendingDefinitions[hid];
    const operation = {
      operationId:shareRandomHex(16),hid,action:'delete',
      definitionHash:'',
      baseDefinitionHash:existingPending
        ? existingPending.baseDefinitionHash
        : String(binding && binding.definitionHash || replicaHabitDefinitionHash(prior)),
      rowId:String(binding && binding.rowId || shareRandomHex(8)),
      createdAt:Date.now()
    };
    pendingDefinitions[hid] = operation;
    for(let i=outbox.length-1;i>=0;i--){
      if(outbox[i] && outbox[i].kind === 'definition' && outbox[i].hid === hid) outbox.splice(i,1);
    }
    outbox.push({...operation,kind:'definition'});
  }
  enrolled.replicaOutbox = unionReplicaOps(outbox,[]);
  queueCloneActivity(enrolled,previousById,nextById);
  for(const habit of (Array.isArray(next) ? next : [])){
    const binding = replicaCompletionBinding(enrolled,habit && habit.hid);
    if(!binding) continue;
    const known = before.get(habit.hid) || new Set();
    for(const log of replicaActualLogs(habit)){
      const key = replicaLogKey(log);
      if(!key || known.has(key)) continue;
      queueReplicaCompletion(enrolled,habit,log,binding);
    }
  }
  writeReplicaEnrollment(enrolled);
  replicaSyncSoon();
}

async function sealReplicaOperation(enrolled,op,revision){
  const isChange = op.kind === 'activity' || op.kind === 'settings';
  const isDefinition = op.kind === 'definition' || isChange;
  const payload = isChange
    ? {
        schemaVersion:1,action:op.action,operationId:op.operationId,rowId:op.rowId,hid:op.hid || '',
        change:op.change,changes:op.changes,createdAt:op.createdAt
      }
    : isDefinition
    ? {
        schemaVersion:1,action:op.action,operationId:op.operationId,
        rowId:op.rowId,hid:op.hid,habit:op.action === 'upsert' ? op.habit : undefined,
        baseDefinitionHash:op.baseDefinitionHash || '',
        changed:op.changed,createdAt:op.createdAt
      }
    : {
        schemaVersion:1,action:'complete',operationId:op.operationId,rowId:op.rowId,
        hid:op.hid,minutes:op.minutes || null,
        occurrenceKey:op.occurrenceKey || '',
        scheduleOptionId:op.scheduleOptionId || '',
        scheduledDay:op.scheduledDay || '',
        start:Number(op.start) || null,
        completedAt:Number(op.completedAt) || Number(op.createdAt) || Date.now(),
        ...(op.log ? {log:op.log} : {})
      };
  const encryptionKey = isDefinition ? enrolled.replicaKey : enrolled.contentKey;
  const envelope = await shareEncrypt(encryptionKey,payload,{
    schemaVersion:SHARE_SCHEMA_VERSION,
    recordKind:isDefinition ? 'agenda_definition' : 'agenda_completion',
    objectId:enrolled.feedId,revision,operationId:op.operationId,logId:op.rowId
  });
  return isDefinition ? {action:'definitions',body:{definition:envelope}} : {action:'completions',body:{completion:envelope}};
}
function postReplicaOperation(enrolled,request){
  return shareFetch(`/v1/agendas/${enrolled.feedId}/${request.action}`,{
    method:'POST',credential:enrolled.deviceCredential,body:request.body,timeoutMs:REPLICA_DISPLAY_TIMEOUT_MS
  });
}

// One by itself: the installed app sends a tick from a notification while Tings
// is closed (native/completion-runner.js).
async function sendReplicaOperation(enrolled,op,revision){
  return postReplicaOperation(enrolled,await sealReplicaOperation(enrolled,op,revision));
}

async function flushReplicaOutbox(){
  if(_replicaFlushBusy || navigator.onLine === false) return;
  let enrolled = replicaEnrollment();
  if(!enrolled || !enrolled.deviceCredential) return;
  _replicaFlushBusy = true;
  const skipped = new Set();
  let staleAttempts = 0;
  try{
    while(true){
      enrolled = replicaEnrollment() || enrolled;
      // Everything waiting is one message over an open connection.
      const together = typeof shareLiveUp === 'function' && shareLiveUp(`/v1/agendas/${enrolled.feedId}`) ? REPLICA_SEND_TOGETHER : 1;
      const ops = (Array.isArray(enrolled.replicaOutbox) ? enrolled.replicaOutbox : [])
        .filter(item=>item && item.operationId && !skipped.has(item.operationId)).slice(0,together);
      if(!ops.length) break;
      const revision = Number(enrolled.meta && enrolled.meta.revision);
      for(const op of ops){
        const currentBinding = enrolled.replicaRows && enrolled.replicaRows[op.hid];
        if(currentBinding && currentBinding.rowId) op.rowId = currentBinding.rowId;
      }
      if(!Number.isInteger(revision) || revision < 1 || !/^[0-9a-f]{16}$/.test(String(ops[0].rowId || ''))) break;
      noteReplicaAsked(enrolled.feedId,true);
      const ready = await Promise.all(ops.map(op=>sealReplicaOperation(enrolled,op,revision)));
      const thanks = together > 1 ? acknowledgeReplicaOperations(enrolled) : null;
      const results = await Promise.all(ready.map(request=>postReplicaOperation(enrolled,request).then(()=>null,error=>error)));
      if(thanks) await thanks;
      const done = new Set();
      let stale = false, full = false, failed = null;
      ops.forEach((op,at)=>{
        const error = results[at];
        if(!error) done.add(op.operationId);
        else if(error.status === 429) full = true;
        else if(error.status === 413 || error.status === 404) skipped.add(op.operationId);
        else if(error.status === 409){ stale = true; if(staleAttempts >= 3) skipped.add(op.operationId); }
        else failed = failed || error;
      });
      if(done.size){
        enrolled = replicaEnrollment() || enrolled;
        enrolled.replicaOutbox = (enrolled.replicaOutbox || []).filter(item=>!done.has(item.operationId));
        writeReplicaEnrollment(enrolled);
        staleAttempts = 0;
        updateReplicaSyncStatus('synced');
      }
      if(failed) throw failed;
      if(full){ updateReplicaSyncStatus('changes queued · will retry'); break; }
      if(skipped.size) updateReplicaSyncStatus('offline · changes queued');
      if(stale){
        staleAttempts += 1;
        if(staleAttempts <= 3) await pullReplicaSnapshot();
      }
    }
  }catch(error){
    updateReplicaSyncStatus(error && (error.status === 401 || error.status === 410) ? 'authorization expired' : 'offline · changes queued');
    if(error && (error.status === 401 || error.status === 410)){
      endReplicaDisplayAuthorization();
    }
  }finally{ _replicaFlushBusy = false; }
}

function mergeReplicaSnapshot(replica,enrolled){
  adoptLiveReplicaQueues(enrolled);
  let acknowledgedLogKeys = applyReplicaSnapshotReceipts(enrolled,replica);
  const incomingIds = new Set();
  const replicaRows = {};
  let incoming = replica.items.flatMap(item=>{
    const habit = item && item.habit;
    if(!habit || !habit.hid || !/^[0-9a-f]{16}$/.test(String(item.rowId || ''))) return [];
    incomingIds.add(habit.hid);
    replicaRows[habit.hid] = {
      rowId:item.rowId,
      definitionHash:String(item.definitionHash || replicaHabitDefinitionHash(habit))
    };
    return [{ ...habit,logs:Array.isArray(habit.logs) ? habit.logs.slice() : [] }];
  });
  function applyClonePending(localById){
    const byId = new Map(incoming.map(h=>[h.hid,h]));
    for(const [hid,pending] of Object.entries(enrolled.replicaPendingDefinitions || {})){
      if(!pending) continue;
      if(pending.action === 'delete'){
        byId.delete(hid);
        continue;
      }
      const localHabit = localById.get(hid);
      const published = byId.get(hid);
      if(localHabit && published && Array.isArray(pending.changed)){
        // Only the edited fields wait for confirmation; the rest stays current.
        const definition = replicaHabitDefinition(localHabit), merged = {...published};
        for(const field of pending.changed){
          if(Object.prototype.hasOwnProperty.call(definition,field)) merged[field] = definition[field];
          else delete merged[field];
        }
        byId.set(hid,merged);
      }else if(localHabit) byId.set(hid,localHabit);
      if(!replicaRows[hid] && /^[0-9a-f]{16}$/.test(String(pending.rowId || ''))){
        replicaRows[hid] = {
          rowId:pending.rowId,
          definitionHash:String(pending.definitionHash || '')
        };
      }
    }
    incoming = [...byId.values()];
  }
  const local = load();
  const localById = new Map(local.filter(h=>h && h.hid).map(h=>[h.hid,h]));
  const history = replica.fullHistory !== true ? '' : (replica.historyTruncated ? 'recent' : 'full');
  foldReplicaLocalLogs(incoming,localById,acknowledgedLogKeys,enrolled.replicaPendingCompletions,history);
  applyClonePending(localById);
  const latest = load();
  const latestById = new Map(latest.filter(h=>h && h.hid).map(h=>[h.hid,h]));
  foldReplicaLocalLogs(incoming,latestById,acknowledgedLogKeys,enrolled.replicaPendingCompletions,history);
  adoptLiveReplicaQueues(enrolled);
  acknowledgedLogKeys = applyReplicaSnapshotReceipts(enrolled,replica);
  applyClonePending(latestById);
  enrolled.replicaRows = replicaRows;
  enrolled.replicaMode = replica.mode;
  enrolled.definitionOwnerId = replica.definitionOwnerId || null;
  enrolled.replicaTruncated = Boolean(replica.truncated);
  const sharedSettings = reapplyClonePendingChanges(enrolled,incoming,sharedReplicaSettings(replica.settings));
  const mergedHabits = normalize(incoming);
  for(const habit of mergedHabits){
    if(incomingIds.has(habit.hid)) continue;
    const binding = replicaCompletionBinding(enrolled,habit && habit.hid);
    if(!binding) continue;
    for(const log of replicaActualLogs(habit)){
      if(acknowledgedLogKeys.has(`${habit.hid}|${replicaLogKey(log)}`)) continue;
      queueReplicaCompletion(enrolled,habit,log,binding);
    }
  }
  // Direct writes deliberately bypass save() so imported owner logs never
  // bounce back as new device operations. Catch-up only covers clone items
  // the owner snapshot does not yet include, so truncated history is not
  // replayed as new completions.
  Storage.writeRaw(KEY,JSON.stringify(mergedHabits));
  bumpPlannerDataRevision();
  // Only shared registries (places, busy times, weather profiles, home city)
  // are taken over. Every other setting belongs to this device, so the phone's
  // theme or planner choice never overwrites the one here.
  if(replica.settings && sharedSettings){
    Storage.write(SORT_SETTINGS_KEY,{ ...loadSortSettings(),...sharedSettings });
    sortSettings = loadSortSettings();
    if(typeof syncSettingsControls === 'function') syncSettingsControls();
    applyAppearanceSettings();
    if(typeof refreshWeatherForecast === 'function') void refreshWeatherForecast();
  }
  enrolled.replicaRows = replicaRows;
  adoptLiveReplicaQueues(enrolled);
  applyReplicaSnapshotReceipts(enrolled,replica);
  writeReplicaEnrollment(enrolled);
}

// heard: what the relay passed on by itself, so there is nothing to ask for.
async function pullReplicaSnapshot(heard){
  if(_replicaPull){
    if(!heard) return _replicaPull;
    await _replicaPull.catch(()=>{});
    return pullReplicaSnapshot(heard);
  }
  _replicaPull = (async()=>{
    let enrolled = replicaEnrollment();
    if(!enrolled || !enrolled.deviceCredential || !enrolled.contentKey){
      noteReplicaPull('missing_enrollment', {
        enrollment:typeof tingsShareEnrollmentSummary === 'function'
          ? tingsShareEnrollmentSummary(enrolled) : { enrolled:Boolean(enrolled) }
      });
      return null;
    }
    let result = {body:heard};
    if(!heard){
      noteReplicaAsked(enrolled.feedId);
      const thanks = acknowledgeReplicaOperations(enrolled);
      result = await shareFetch(shareAgendaFeedPath(enrolled.feedId,{ library:true }),{
        credential:enrolled.deviceCredential,timeoutMs:REPLICA_DISPLAY_TIMEOUT_MS
      });
      await thanks;
      if(result.live && typeof shareLiveHeard === 'function') shareLiveHeard(`/v1/agendas/${enrolled.feedId}`,true);
    }else if(Number(heard.revision) < Number(enrolled.meta && enrolled.meta.revision)) return null;
    if(result.body && result.body.pairingId && result.body.pairingId !== enrolled.pairingId){
      noteReplicaPull('pairing_mismatch', {
        local:typeof tingsShareIdTail === 'function' ? tingsShareIdTail(enrolled.pairingId) : null,
        remote:typeof tingsShareIdTail === 'function' ? tingsShareIdTail(result.body.pairingId) : null
      });
      throw Object.assign(new Error('reauth'),{status:401});
    }
    if(!result.body || !result.body.snapshot){
      noteReplicaPull('no_snapshot', {
        revision:Number(result.body && result.body.revision) || 0,
        hasBody:Boolean(result.body)
      });
      return null;
    }
    let projection;
    try{
      projection = await shareDecrypt(enrolled.contentKey,result.body.snapshot);
    }catch(error){
      noteReplicaPull('snapshot_decrypt_failed', {
        error:typeof tingsShareErrorSummary === 'function' ? tingsShareErrorSummary(error) : String(error && error.message || error)
      });
      return null;
    }
    let replica = null;
    let replicaDecrypt = null;
    if(typeof tingsShareOpenReplica === 'function'){
      const opened = await tingsShareOpenReplica(enrolled, projection, result.body.replica);
      replica = opened.replica;
      replicaDecrypt = opened.how;
    }else{
      replica = projection && projection.replica;
      replicaDecrypt = replica ? 'plaintext_replica' : 'no_envelope';
    }
    if(!projection || !replica || Number(replica.schemaVersion) !== 1){
      noteReplicaPull('no_library', {
        revision:Number(result.body.revision) || 0,
        hasPlainReplica:Boolean(projection && projection.replica),
        replicaEnvelope:typeof tingsShareEnvelopeSummary === 'function'
          ? tingsShareEnvelopeSummary(result.body.replica || (projection && projection.replicaEnvelope))
          : { present:Boolean(result.body.replica || (projection && projection.replicaEnvelope)) },
        replicaKey:typeof tingsShareKeyInfo === 'function'
          ? tingsShareKeyInfo(enrolled.replicaKey) : { present:Boolean(enrolled.replicaKey) },
        replicaDecrypt,
        replicaSchema:replica ? replica.schemaVersion : null
      });
      return null;
    }
    // What was sent or changed here meanwhile stays as it is.
    const fresh = replicaEnrollment();
    if(!fresh || fresh.feedId !== enrolled.feedId) return null;
    enrolled = fresh;
    const revision = Number(result.body.revision);
    const storedRevision = Number(enrolled.meta && enrolled.meta.revision);
    const next = adoptLiveReplicaQueues({
      ...enrolled,snapshot:result.body.snapshot,meta:{generatedAt:projection.generatedAt,revision,error:null}
    });
    const weatherCue = typeof householdAgendaRememberedWeather === 'function'
      ? householdAgendaRememberedWeather(projection.currentWeather)
      : null;
    if(weatherCue) next.lastCurrentWeather = weatherCue;
    if(revision !== storedRevision){
      if(typeof sharePace === 'function') sharePace(`/v1/agendas/${enrolled.feedId}`,{news:Date.now()});
      mergeReplicaSnapshot(replica,next);
      if(typeof refreshOpenViews === 'function') refreshOpenViews();
      noteReplicaPull('installed', {
        revision,
        storedRevision,
        replicaDecrypt,
        mode:replica.mode,
        items:Array.isArray(replica.items) ? replica.items.length : 0,
        names:(replica.items || []).map(item=>item && item.habit && item.habit.name).filter(Boolean).slice(0, 8)
      });
    }else{
      adoptLiveReplicaQueues(next);
      const live = replicaEnrollment();
      if(live && live.replicaRows && typeof live.replicaRows === 'object'){
        next.replicaRows = { ...(next.replicaRows || {}), ...live.replicaRows };
      }
      writeReplicaEnrollment(next);
      noteReplicaPull('same_revision', {
        revision,
        replicaDecrypt,
        mode:replica.mode,
        items:Array.isArray(replica.items) ? replica.items.length : 0,
        replicaMode:next.replicaMode || (live && live.replicaMode) || null
      });
    }
    const queued = typeof householdAgendaQueueRecords === 'function'
      ? householdAgendaQueueRecords(result.body)
      : { completions:Array.isArray(result.body.completions) ? result.body.completions : [] };
    await applyReplicaLiveCompletions(replicaEnrollment() || next,queued.completions);
    return replica;
  })().finally(()=>{ _replicaPull = null; });
  return _replicaPull;
}

// This device said or asked something just now. news: something was new, too.
function noteReplicaAsked(feedId,news){
  _replicaRefreshedAt = Date.now();
  if(typeof sharePace === 'function') sharePace(`/v1/agendas/${feedId}`,news ? {asked:_replicaRefreshedAt,news:_replicaRefreshedAt} : {asked:_replicaRefreshedAt});
}
function replicaAskedAt(){
  const enrolled = replicaEnrollment();
  return Math.max(_replicaRefreshedAt,enrolled && typeof sharePace === 'function' && sharePace(`/v1/agendas/${enrolled.feedId}`).asked || 0);
}
// At most every three minutes: the first change after a quiet while within
// seconds, and what is left when this device is put away.
let _replicaSoonTimer = null;
function replicaSyncSoon(gather = 3000){
  if(_replicaSoonTimer) return;
  const since = Date.now() - replicaAskedAt();
  _replicaSoonTimer = setTimeout(()=>{
    _replicaSoonTimer = null;
    if(_replicaRefreshBusy) replicaSyncSoon(); else void refreshReplicaDevice({due:true});
  },Math.max(gather,since >= 0 ? REPLICA_DISPLAY_POLL_MS - since : 0));
}
function replicaRing(kind,message){
  const enrolled = replicaEnrollment(), body = message && message.body;
  if(body && enrolled){
    void (body.snapshot ? pullReplicaSnapshot(body) : applyReplicaLiveCompletions(enrolled,body.completions)).then(()=>updateReplicaSyncStatus('synced')).catch(()=>{});
    return;
  }
  if(kind === 'ring' && enrolled && typeof shareLiveHeard === 'function') shareLiveHeard(`/v1/agendas/${enrolled.feedId}`,false);
  // The sync that opened the connection looks already.
  if(kind !== 'open' || Date.now() - _replicaRefreshedAt > 5000) replicaSyncSoon(400);
}
// Is there anything to ask the relay? Not while it passes everything on.
function replicaLookDue(livePath){
  if(typeof shareLiveHeard === 'function' && shareLiveHeard(livePath)) return Date.now() - replicaAskedAt() >= REPLICA_LIVE_CHECK_MS;
  return typeof sharePaceDue !== 'function' || sharePaceDue(livePath,_replicaRefreshedAt);
}
async function refreshReplicaDevice(opts = {}){
  if(_replicaRefreshBusy || navigator.onLine === false) return;
  const enrolled = replicaEnrollment();
  if(!enrolled || !enrolled.deviceCredential || !enrolled.contentKey) return;
  const livePath = `/v1/agendas/${enrolled.feedId}`, waiting = (enrolled.replicaOutbox || []).length > 0;
  const look = opts.manual || !enrolled.replicaMode || replicaLookDue(livePath);
  if(!look && !(opts.due && waiting)){
    if(waiting) replicaSyncSoon();
    return;
  }
  if(typeof shareLiveStart === 'function') shareLiveStart(livePath,enrolled.deviceCredential,replicaRing);
  _replicaRefreshBusy = true;
  if(opts.manual) updateReplicaSyncStatus('syncing…');
  try{
    if(!look){ await flushReplicaOutbox(); return; }
    const replica = await pullReplicaSnapshot();
    await flushReplicaOutbox();
    if(!replica){
      const waiting = !(replicaEnrollment() && replicaEnrollment().replicaMode);
      updateReplicaSyncStatus(waiting ? 'waiting for library…' : 'synced');
      if(typeof tingsShareLog === 'function'){
        tingsShareLog('replica.refresh.empty', {
          manual:Boolean(opts.manual),
          waiting,
          lastPull:_replicaLastPull
        });
      }
      return;
    }
    const truncated = Boolean(replica.truncated);
    updateReplicaSyncStatus(truncated ? 'synced · recent history' : 'synced');
  }catch(error){
    if(typeof tingsShareLog === 'function'){
      tingsShareLog('replica.refresh.error', {
        manual:Boolean(opts.manual),
        error:typeof tingsShareErrorSummary === 'function' ? tingsShareErrorSummary(error) : String(error && error.message || error)
      });
    }
    if(error && (error.status === 401 || error.status === 410)){
      endReplicaDisplayAuthorization();
    }else updateReplicaSyncStatus('offline · will retry');
  }finally{ _replicaRefreshBusy = false; }
}

function replicaWeatherText(){
  try{
    const live = householdAgendaCurrentWeather(sortSettings,Date.now());
    const cue = live || (typeof householdAgendaRememberedWeather === 'function'
      ? householdAgendaRememberedWeather(replicaEnrollment() && replicaEnrollment().lastCurrentWeather)
      : null);
    return cue ? [cue.emoji,cue.temperature].filter(Boolean).join(' ') : '';
  }catch(_){ return ''; }
}

function updateReplicaChrome(){
  const now = new Date();
  const time = now.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
  const date = now.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  document.querySelectorAll('[data-replica-time]').forEach(node=>node.textContent=time);
  document.querySelectorAll('[data-replica-date]').forEach(node=>node.textContent=date);
  document.querySelectorAll('[data-replica-weather]').forEach(node=>node.textContent=replicaWeatherText());
}

function updateReplicaSyncStatus(text){
  _replicaStatusText = text;
  const node = document.getElementById('replica-sync-status');
  if(node) node.textContent = text;
  if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
}
function replicaSyncStatusText(){
  return _replicaStatusText || (replicaEnrollment()?.replicaMode ? 'ready' : 'waiting for your items…');
}

function setReplicaLocked(locked){
  const lock = document.getElementById('replica-lock');
  if(!lock) return;
  lock.hidden = !locked;
  document.documentElement.dataset.replicaLocked = String(locked);
  try{
    if(locked) localStorage.setItem('tings_replica_locked_v1','1');
    else localStorage.removeItem('tings_replica_locked_v1');
  }catch(_){ }
}

async function bootstrapReplicaLibrary(){
  for(let attempt = 0; attempt < 4; attempt++){
    if(replicaEnrollment() && replicaEnrollment().replicaMode){
      if(typeof tingsShareLog === 'function') tingsShareLog('replica.bootstrap.ready', { attempt });
      await refreshReplicaDevice();
      return;
    }
    if(typeof tingsShareLog === 'function') tingsShareLog('replica.bootstrap.attempt', { attempt });
    await refreshReplicaDevice();
    if(replicaEnrollment() && replicaEnrollment().replicaMode){
      if(typeof tingsShareLog === 'function') tingsShareLog('replica.bootstrap.ready', { attempt });
      return;
    }
    await new Promise(resolve=>setTimeout(resolve, attempt === 0 ? 4000 : 8000));
  }
  if(typeof tingsShareLog === 'function'){
    tingsShareLog('replica.bootstrap.gave_up', {
      lastPull:_replicaLastPull,
      enrollment:typeof tingsShareEnrollmentSummary === 'function'
        ? tingsShareEnrollmentSummary(replicaEnrollment()) : null
    });
  }
}

function replicaChromeHidden(){
  try{
    const saved = localStorage.getItem(REPLICA_CHROME_HIDDEN_KEY);
    if(saved) return saved === '1';
  }catch(_){ }
  // The clock and lock bar is for a screen on a wall, not someone's phone.
  return Boolean(globalThis.TingsNative?.isNative || Math.min(innerWidth,innerHeight) < 600);
}

function setReplicaChromeHidden(hidden,remember = true){
  document.body.classList.toggle('replica-chrome-hidden', Boolean(hidden));
  const bar = document.querySelector('.replica-display-bar');
  if(bar) bar.hidden = Boolean(hidden);
  if(remember) try{
    localStorage.setItem(REPLICA_CHROME_HIDDEN_KEY,hidden ? '1' : '0');
  }catch(_){ }
  const toggle = document.getElementById('settings-replica-chrome');
  if(toggle) toggle.setAttribute('aria-pressed', hidden ? 'false' : 'true');
}

function bindReplicaChromeSettings(){
  const toggle = document.getElementById('settings-replica-chrome');
  if(!toggle || _replicaChromeBound) return;
  _replicaChromeBound = true;
  toggle.addEventListener('click',()=>{
    setReplicaChromeHidden(!replicaChromeHidden());
  });
}

function replicaOwnOperationIds(enrolled){
  const ids = new Set();
  for(const op of (Array.isArray(enrolled && enrolled.replicaOutbox) ? enrolled.replicaOutbox : [])){
    if(op && op.operationId) ids.add(String(op.operationId));
  }
  for(const operationId of Object.keys((enrolled && enrolled.replicaPendingCompletions) || {})){
    if(operationId) ids.add(operationId);
  }
  for(const operationId of (Array.isArray(enrolled && enrolled.replicaLiveOperationIds) ? enrolled.replicaLiveOperationIds : [])){
    if(operationId) ids.add(String(operationId));
  }
  return ids;
}

async function applyReplicaLiveCompletions(enrolled,records,opts = {}){
  if(!enrolled || !enrolled.contentKey) return false;
  // Opened first: from load() to saving nothing may wait, or an edit made here
  // in between would be overwritten.
  const opened = new Map();
  await Promise.all((Array.isArray(records) ? records : []).map(async record=>{
    try{ opened.set(record,await shareDecrypt(enrolled.contentKey,record.envelope)); }catch(_){ }
  }));
  enrolled = replicaEnrollment() || enrolled;
  const own = replicaOwnOperationIds(enrolled);
  const liveIds = Array.isArray(enrolled.replicaLiveOperationIds) ? enrolled.replicaLiveOperationIds.slice() : [];
  const data = typeof load === 'function' ? load() : [];
  if(!Array.isArray(data) || !data.length && !(records && records.length)) return false;
  let changed = false;
  const acknowledged = [];
  for(const record of (Array.isArray(records) ? records : [])){
    const envelope = record && record.envelope;
    const operationId = String(envelope && envelope.operationId || '');
    if(!/^[0-9a-f]{32}$/.test(operationId)) continue;
    if(own.has(operationId)){ acknowledged.push(operationId); continue; }
    if(envelope.recordKind === 'agenda_definition') continue;
    const payload = opened.get(record);
    if(!payload || payload.schemaVersion !== 1 || payload.action !== 'complete' || payload.operationId !== operationId) continue;
    let hid = typeof cleanHabitId === 'function' ? cleanHabitId(payload.hid) : String(payload.hid || '');
    if(!hid && enrolled.replicaRows && typeof enrolled.replicaRows === 'object'){
      hid = Object.keys(enrolled.replicaRows).find(id=>{
        const binding = enrolled.replicaRows[id];
        return binding && String(binding.rowId || '') === String(payload.rowId || '');
      }) || '';
    }
    if(!hid) continue;
    const habit = data.find(item=>item && item.hid === hid);
    if(!habit) continue;
    const logs = typeof normalizeLogs === 'function' ? normalizeLogs(habit.logs) : (Array.isArray(habit.logs) ? habit.logs : []);
    if(logs.some(log=>replicaLogOperationId(log) === operationId)){
      acknowledged.push(operationId);
      continue;
    }
    const createdAt = Number(record && record.createdAt);
    const serverTime = Number.isFinite(createdAt) && createdAt > 0 ? Math.min(createdAt,Date.now()) : Date.now();
    const reportedAt = Number(payload.completedAt);
    const completionTime = Number.isFinite(reportedAt) && reportedAt > 0
      ? Math.min(reportedAt,Date.now())
      : serverTime;
    const occurrenceKey = String(payload.occurrenceKey || '').slice(0,160);
    const alreadyComplete = occurrenceKey
      ? logs.some(log=>typeof logOccurrenceKey === 'function' && logOccurrenceKey(log) === occurrenceKey)
      : (!habit.breakable && typeof completedOnDay === 'function' && completedOnDay(habit,completionTime));
    if(alreadyComplete){
      acknowledged.push(operationId);
      continue;
    }
    const minutes = Math.max(0,Math.min(720,Math.round(Number(payload.minutes) || 0)));
    if(habit.breakable && !minutes){
      acknowledged.push(operationId);
      continue;
    }
    const entryTs = typeof snapLogTimestamp === 'function' ? snapLogTimestamp(habit,completionTime) : completionTime;
    const entry = typeof makeActualLog === 'function'
      ? makeActualLog(entryTs,{
          minutes:minutes || null,source:'shared_display',operationId,
          occurrenceKey,
          scheduleOptionId:String(payload.scheduleOptionId || '').slice(0,64),
          scheduledDay:/^\d{4}-\d{2}-\d{2}$/.test(String(payload.scheduledDay || ''))
            ? String(payload.scheduledDay) : ''
        })
      : { ts:entryTs,source:'shared_display',operationId };
    habit.logs = typeof normalizeLogs === 'function' ? normalizeLogs([...logs,entry]) : [...logs,entry];
    if(typeof latestActualLog === 'function') habit.lastLog = latestActualLog(habit.logs);
    liveIds.push(operationId);
    own.add(operationId);
    acknowledged.push(operationId);
    changed = true;
  }
  if(!changed){
    if(opts.acknowledge !== false) thankForReplicaOperations(enrolled,acknowledged);
    return false;
  }
  enrolled.replicaLiveOperationIds = [...new Set(liveIds)].filter(id=>/^[0-9a-f]{32}$/.test(id)).slice(-100);
  writeReplicaEnrollment(enrolled);
  const next = typeof normalize === 'function' ? normalize(data) : data;
  Storage.writeRaw(KEY,JSON.stringify(next));
  if(typeof bumpPlannerDataRevision === 'function') bumpPlannerDataRevision();
  if(typeof refreshOpenViews === 'function'){
    try{ refreshOpenViews(); }
    catch(_){ /* Local logs already saved; the next render still shows them. */ }
  }
  if(opts.acknowledge !== false) thankForReplicaOperations(enrolled,acknowledged);
  return true;
}

// The relay may forget these: they are stored here. That is no reason to speak
// by itself, so it goes along with whatever is said next.
function thankForReplicaOperations(enrolled,operationIds){
  const ids = (operationIds || []).filter(id=>/^[0-9a-f]{32}$/.test(String(id || '')));
  if(!ids.length) return;
  const live = replicaEnrollment() || enrolled;
  live.replicaAcks = enrolled.replicaAcks = [...new Set([...(live.replicaAcks || []),...ids])].slice(-1000);
  writeReplicaEnrollment(live);
}
async function acknowledgeReplicaOperations(enrolled){
  const ids = (enrolled && enrolled.replicaAcks || []).slice(0,50);
  if(!ids.length || !enrolled.deviceCredential) return;
  try{
    await shareFetch(`/v1/agendas/${enrolled.feedId}/completion-acks`,{
      method:'POST',credential:enrolled.deviceCredential,
      body:{operationIds:ids},timeoutMs:REPLICA_DISPLAY_TIMEOUT_MS
    });
    const live = replicaEnrollment();
    if(live){ live.replicaAcks = (live.replicaAcks || []).filter(id=>!ids.includes(id)); writeReplicaEnrollment(live); }
  }catch(_){ /* They go again next time, which is harmless. */ }
}

function mountReplicaDisplayMode(){
  // Guard before the ?display=1 check below: the launch build never mounts
  // display mode, never redirects, and leaves saved enrollment in place.
  if(globalThis.TingsNative?.sharingEnabled === false)return;
  if(window.TingsNative?.isHeadless)return;
  const enrolled = replicaEnrollment();
  if(!replicaEnrollmentActive() && !replicaDisplayQueryRequested()) return;
  if(!enrolled || !enrolled.deviceCredential){
    forgetReplicaDisplaySession();
    location.replace('agenda-display.html');
    return;
  }
  if(!enrolled.replicaMode && !sharedDisplayIsLinked(enrolled)){ location.replace('agenda-display.html'); return; }
  ensureReplicaDisplayQuery();
  document.body.classList.add('replica-display-mode');
  if(typeof tingsShareLog === 'function'){
    tingsShareLog('replica.mount', {
      enrollment:typeof tingsShareEnrollmentSummary === 'function'
        ? tingsShareEnrollmentSummary(enrolled) : null,
      localHabits:typeof tingsShareLocalHabits === 'function' ? tingsShareLocalHabits() : null
    });
  }
  if(typeof syncHouseholdAgendaSettings === 'function') syncHouseholdAgendaSettings();
  bindReplicaChromeSettings();
  const appBar = document.getElementById('app-bar');
  if(appBar && (typeof paneTierActive === 'function' ? paneTierActive() : Number(document.body.dataset.paneCount) > 1)){
    appBar.removeAttribute('hidden');
  }
  if(typeof updateSortButton === 'function') updateSortButton();
  if(document.querySelector('.replica-display-bar')){
    setReplicaChromeHidden(replicaChromeHidden(),false);
    return;
  }
  const bar = document.createElement('aside');
  bar.className = 'replica-display-bar';
  bar.innerHTML = `<div class="replica-display-now"><time data-replica-time></time><span data-replica-weather></span></div><div class="replica-display-actions"><span id="replica-sync-status">${enrolled.replicaMode ? 'local · ready' : 'waiting for library…'}</span><button type="button" id="replica-sync-now">sync</button><button type="button" id="replica-lock-button">lock</button><button type="button" id="replica-fullscreen">full screen</button><button type="button" id="replica-hide-button">hide</button></div>`;
  document.body.insertBefore(bar, document.body.firstChild);
  const lock = document.createElement('section');
  lock.id = 'replica-lock';
  lock.className = 'replica-lock';
  lock.hidden = true;
  lock.tabIndex = 0;
  lock.setAttribute('aria-label','Tings is locked. Tap three times to return to the agenda.');
  lock.innerHTML = `<div class="replica-lock-glow"></div><div class="replica-lock-clock"><time data-replica-time></time><p data-replica-date></p><span data-replica-weather></span><small>tap three times to open Tings</small></div>`;
  document.body.appendChild(lock);
  let taps = [];
  lock.addEventListener('click',()=>{
    const now = Date.now();
    taps = taps.filter(ts=>now-ts<900); taps.push(now);
    if(taps.length >= 3){ taps=[]; setReplicaLocked(false); }
  });
  document.getElementById('replica-lock-button').addEventListener('click',()=>setReplicaLocked(true));
  document.getElementById('replica-sync-now').addEventListener('click',()=>void refreshReplicaDevice({manual:true}));
  document.getElementById('replica-hide-button').addEventListener('click',()=>setReplicaChromeHidden(true));
  document.getElementById('replica-fullscreen').addEventListener('click',async()=>{
    try{
      if(document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen({navigationUI:'hide'});
    }catch(_){ }
  });
  updateReplicaChrome();
  if(!_replicaClockTimer) _replicaClockTimer = setInterval(updateReplicaChrome,10 * 1000);
  try{ if(localStorage.getItem('tings_replica_locked_v1') === '1') setReplicaLocked(true); }catch(_){ }
  setReplicaChromeHidden(replicaChromeHidden(),false);
  void bootstrapReplicaLibrary();
  if(!_replicaPollTimer){
    _replicaPollTimer = setInterval(()=>{
      if(document.visibilityState === 'visible') void refreshReplicaDevice();
    },60 * 1000);
    window.addEventListener('online',()=>void refreshReplicaDevice());
    document.addEventListener('visibilitychange',()=>{
      if(document.visibilityState === 'visible'){ void refreshReplicaDevice(); return; }
      if(_replicaSoonTimer && (replicaEnrollment()?.replicaOutbox || []).length){
        clearTimeout(_replicaSoonTimer); _replicaSoonTimer = null;
        void flushReplicaOutbox();
      }
    });
  }
}

if(document.readyState === 'loading'){
  document.addEventListener('DOMContentLoaded',mountReplicaDisplayMode,{once:true});
}else{
  mountReplicaDisplayMode();
}
