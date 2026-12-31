// The family's shared records on this device: what is stored, how it reaches
// the other devices, and how a new device joins. Used by the phones and by the
// small shared display. Everything is sealed with the family key before it
// leaves the device; the relay only sees sizes and times.

const FAMILY_KEY = 'tings_family_v1';
const FAMILY_MARK_KEEP_DAYS = 21;
const FAMILY_TIMEOUT_MS = 15 * 1000;
// Newer than anything the relay has stamped so far.
const FAMILY_JUST_NOW = 9e15;
// This device speaks at most this often. After a quiet while it does so within
// seconds, so one tick is with the others at once and a busy hour is a few words.
const FAMILY_EVERY_MS = 3 * 60 * 1000;
// Long enough for the new plan to go along with the tick that caused it.
const FAMILY_GATHER_MS = 8 * 1000;
// A plan that changed what is next goes sooner, but only over an open connection,
// where it costs next to nothing: until then the screen shows another day than mine.
const FAMILY_PLAN_GAP_MS = 10 * 1000;
// With an open connection the relay tells what changed, and one that breaks is
// looked after when it is back; this is only in case a word got lost.
const FAMILY_LIVE_CHECK_MS = 6 * 60 * 60 * 1000;
// Without one: after a quarter of the time nothing has happened,
// so every three to ten minutes, and rarely while everybody is asleep or busy.
const FAMILY_CHECK_MS = 30 * 60 * 1000;
const FAMILY_POLL_MAX_MS = 10 * 60 * 1000;
const FAMILY_BATCH = 60;
const FAMILY_BATCH_BYTES = 600 * 1000;
let _family = null;
let _familySync = null;
let _familyTurn = Promise.resolve();
let _familyTimer = null;
let _familySoonTimer = null;
let _familyHurryUntil = 0;
let _familyPlanNews = false;
let _familyRetried = false;
let _familyStateCache = null;
const _familyListeners = [];

function familyStore(){
  if(globalThis.TingsNative && globalThis.TingsNative.sharingEnabled === false) return null;
  if(_family) return _family;
  try{ _family = JSON.parse(localStorage.getItem(FAMILY_KEY) || 'null'); }catch(_){ _family = null; }
  return _family;
}
function familySave(){
  _familyStateCache = null;
  try{
    if(_family) localStorage.setItem(FAMILY_KEY,JSON.stringify(_family));
    else localStorage.removeItem(FAMILY_KEY);
  }catch(_){ }
}
function familyIsMember(){ const f = familyStore(); return Boolean(f && f.role === 'member'); }
function onFamilyChange(listener){ _familyListeners.push(listener); }
function familyNotify(reason){ for(const listener of _familyListeners){ try{ listener(reason); }catch(_){ } } }

function familyRecords(...types){
  const f = familyStore(), out = [];
  if(!f) return out;
  for(const rid of Object.keys(f.records)){
    const record = f.records[rid];
    if(record.data && types.indexOf(record.data.t) >= 0) out.push(Object.assign({rid},record));
  }
  return out;
}

function familyState(){
  if(_familyStateCache) return _familyStateCache;
  const members = familyRecords('member').map(r=>familyNormalizeMember(r.data)).sort((a,b)=>a.order - b.order || (a.name < b.name ? -1 : 1));
  const marks = {}, lastDone = {}, plans = {}, deskPlans = {};
  for(const r of familyRecords('mark')){
    marks[`${r.data.id}|${r.data.key}`] = r.data;
    if(r.data.done){
      const day = familyDayKey(r.data.done);
      if(!lastDone[r.data.id] || day > lastDone[r.data.id]) lastDone[r.data.id] = day;
    }
  }
  const kept = familyStore() && familyStore().last || {};
  for(const id of Object.keys(kept)) if(!lastDone[id] || kept[id] > lastDone[id]) lastDone[id] = kept[id];
  for(const r of familyRecords('plan')){
    if(r.scope === 'desk'){ deskPlans[r.data.member] = r.data; continue; }
    const member = members.find(m=>m.pid && m.pid === r.writer);
    if(member) plans[member.id] = r.data;
  }
  for(const m of members){
    const plan = familyPickPlan(plans[m.id],deskPlans[m.id]);
    if(plan) plans[m.id] = plan;
  }
  const info = familyRecords('info')[0], desk = familyRecords('desk')[0];
  return _familyStateCache = {
    members,items:familyAttachDesk(familyRecords('item','ghost').map(r=>familyNormalizeItem(r.data)),desk && desk.data),marks,plans,lastDone,
    desk:desk ? desk.data : null,info:info ? info.data : {}
  };
}
function familyMe(){
  const f = familyStore();
  return f ? familyState().members.find(m=>m.pid === f.principalId) || null : null;
}

// Has the phone that made this plan seen everything that matters to it? Times
// are the relay's own, so no two devices' clocks are compared.
function familyPlanIsCurrent(plan,member,state){
  const f = familyStore();
  if(!plan || (plan.desk || '') !== familyDeskFor(state,member.id)) return false;
  const byId = familyIndex(state.items), own = `p:${member.id}:`;
  for(const rid of Object.keys(f.records)){
    const r = f.records[rid], data = r.data, waiting = Boolean(f.outbox[rid]);
    if(!data || (data.t !== 'item' && data.t !== 'ghost' && data.t !== 'mark') || (!waiting && (r.writer === member.pid || !(r.updatedAt > (plan.seen || 0))))) continue;
    const item = data.t !== 'mark' ? data : byId[data.id];
    if(data.t === 'mark' && String(data.id).indexOf(own) === 0) return false;
    if(item && familyTouches({who:item.who || [],doers:item.doers || []},member.id)) return false;
  }
  return true;
}

async function familyRecordId(name){
  return (await shareSha256Hex(`${familyStore().key}|${name}`)).slice(0,32);
}

// ---- changes made here --------------------------------------------------------

function familyPut(rid,scope,data){
  const f = familyStore();
  if(!f) return;
  const record = f.records[rid] || {scope,revision:0,data:null,writer:f.principalId};
  const waiting = f.outbox[rid];
  f.outbox[rid] = {scope,base:waiting ? waiting.base : record.data};
  f.records[rid] = Object.assign({},record,{scope,data,writer:scope === 'plan' ? f.principalId : record.writer});
  familySave();
  familySyncSoon();
}
function familyRemove(rid){
  const f = familyStore(), record = f && f.records[rid];
  if(!record) return;
  if(!record.revision && !(f.outbox[rid] && f.outbox[rid].sending)){ delete f.records[rid]; delete f.outbox[rid]; }
  else{
    f.outbox[rid] = {scope:record.scope,base:record.data,gone:true};
    f.records[rid] = Object.assign({},record,{data:null});
  }
  familySave();
  familySyncSoon();
}
async function familyMark(id,key,patch){
  const rid = await familyRecordId(`mark|${id}|${key}`), f = familyStore();
  const current = f.records[rid] && f.records[rid].data || {t:'mark',id,key,done:null,by:'',doer:''};
  familyPut(rid,'mark',Object.assign({},current,patch,{at:Date.now()}));
  return rid;
}

// Two people editing different parts of one thing both keep their change.
function familyMerge(base,mine,theirs){
  if(!base || !theirs) return mine;
  const out = Object.assign({},theirs);
  for(const field of Object.keys(mine)){
    if(JSON.stringify(mine[field]) !== JSON.stringify(base[field])) out[field] = mine[field];
  }
  // Taken off here: a ghost that became the real thing stays that. What a newer app
  // added and this one does not know is not mine to take off.
  for(const field of ['ghost','rule','times','only','more']) if(field in base && !(field in mine)) delete out[field];
  if(mine.edited || theirs.edited) out.edited = Math.max(mine.edited || 0,theirs.edited || 0);
  return out;
}

// ---- talking to the relay -------------------------------------------------------

// Now: somebody is waiting for it.
function scheduleFamilySync(delay){
  if(!familyStore()) return;
  if(_familyTimer) clearTimeout(_familyTimer);
  _familyTimer = setTimeout(()=>{ _familyTimer = null; familySyncNow().catch(()=>{}); },delay || 0);
}
// Somebody is setting up a device, here or elsewhere in the family.
function familyHurry(now){ return now < _familyHurryUntil || now - (familyStore().joinedAt || 0) < FAMILY_EVERY_MS; }
// Whenever it is this device's turn again. look: also when there is nothing to say.
function familySyncSoon(look){
  const f = familyStore(), now = Date.now();
  if(!f) return;
  if(look) f.look = true;
  const since = now - (f.askedAt || 0), hurry = familyHurry(now);
  const plan = _familyPlanNews && familyIsLive();
  if(_familySoonTimer && !hurry && !plan) return;
  clearTimeout(_familySoonTimer);
  const wait = hurry ? 700 : Math.max(look ? 250 : plan ? 1000 : FAMILY_GATHER_MS,since >= 0 ? (plan ? FAMILY_PLAN_GAP_MS : FAMILY_EVERY_MS) - since : 0);
  _familySoonTimer = setTimeout(()=>{ _familySoonTimer = null; void familySend(); },wait);
}
// What is waiting goes now, for instance because the phone is put away.
async function familySend(){
  clearTimeout(_familySoonTimer);
  _familySoonTimer = null;
  const f = familyStore();
  if(!f || !(f.look || Object.keys(f.outbox).length || typeof familySelfChanges === 'function' && !familySelfHeld() && (await familySelfChanges(f)).length)) return;
  await familySyncNow().catch(()=>{});
}

function familyLivePath(){ const f = familyStore(); return f ? `/v1/families/${f.id}` : ''; }
function familyLive(){
  const f = familyStore();
  if(f && typeof shareLiveStart === 'function') shareLiveStart(familyLivePath(),f.credential,familyRing);
}
function familyIsLive(){ return typeof shareLiveUp === 'function' && shareLiveUp(familyLivePath()); }
// Everybody asleep, at work or somewhere: nothing is about to change.
function familyAllBusy(now){
  const state = familyState(), key = familyDayKey(now), minute = familyMinuteOf(now), known = state.members.filter(m=>state.plans[m.id] && state.plans[m.id].busy);
  return known.length > 0 && known.every(m=>(state.plans[m.id].busy[key] || []).some(slot=>slot[2] < 2 && slot[0] <= minute && slot[1] > minute));
}
// opened: somebody just looked at this phone, so they are not asleep.
function familyCheckDue(now,opened){
  const f = familyStore(), since = now - (f.askedAt || 0), quiet = Math.max(0,now - (f.newsAt || 0)) / 4;
  const gap = familyIsLive() ? FAMILY_LIVE_CHECK_MS : !opened && familyAllBusy(now) ? FAMILY_CHECK_MS : Math.min(FAMILY_POLL_MAX_MS,Math.max(FAMILY_EVERY_MS,quiet));
  return since < 0 || since >= gap - 5000;
}

// One thing at a time: news that arrives by itself waits for a running sync.
function familyInTurn(act){
  const run = _familyTurn.then(act);
  _familyTurn = run.catch(()=>{});
  return run;
}
function familySyncNow(){
  if(!_familySync) _familySync = familyInTurn(familySyncOnce).finally(()=>{ _familySync = null; });
  return _familySync;
}

// What the relay says without being asked.
function familyRing(kind,message){
  const f = familyStore();
  if(!f) return;
  // Connected again. The sync that opened it already looks.
  if(kind === 'open'){ if(Date.now() - (f.askedAt || 0) > 5000) familySyncSoon(true); return; }
  if(!message || !Array.isArray(message.records)){ scheduleFamilySync(250); return; }
  void familyInTurn(async()=>{
    if(_family !== f || message.seq <= (f.seq || 0)) return;
    if(message.from > (f.seq || 0)){ familySyncSoon(true); return; }
    const changed = await familyTake(f,message);
    if(_family !== f) return;
    f.lastOk = Date.now();
    if(changed) f.newsAt = Date.now();
    familySave();
    if(changed) familyNotify('data');
  }).catch(()=>{});
}

async function familySyncOnce(){
  const f = familyStore();
  if(!f || navigator.onLine === false) return;
  f.askedAt = Date.now();
  f.look = false;
  _familyPlanNews = false;
  familyLive();
  let changed = false, sent = false, full = false;
  try{
    // Usually once round: everything there is to say, everything there is to hear.
    for(let round = 0,clashes = 0;round < 20;round++){
      const batch = await familyBatch(f);
      const body = (await shareFetch(`/v1/families/${f.id}/sync`,{method:'POST',credential:f.credential,timeoutMs:FAMILY_TIMEOUT_MS,
        body:{after:f.seq || 0,records:batch.records.map(r=>r.body)}})).body || {};
      if(_family !== f) return;
      const results = body.results || [];
      let clash = false;
      batch.records.forEach((record,n)=>{
        const result = results[n] || {status:0};
        if(result.status === 200) sent = true;
        else if(result.status === 409) clash = true;
        else if(result.status === 413) full = true;
        record.settle(result,body.now);
      });
      changed = await familyTake(f,body) || changed;
      if(_family !== f) return;
      if(clash) clashes += 1;
      if(full || !(body.more || batch.more || clash && clashes < 4)) break;
    }
    const now = Date.now();
    f.lastOk = now;
    f.error = full ? 'full' : '';
    _familyRetried = false;
    if(changed || sent) f.newsAt = now;
    familySave();
    familyNotify(changed ? 'data' : 'ok');
  }catch(error){
    if(_family !== f) return;
    const status = error && error.status;
    if(status === 401 || status === 404 || status === 410){ familyForget('removed'); return; }
    f.error = 'offline';
    familySave();
    // A connection that turned out to be dead: once more on a new one.
    if(!_familyRetried && !status){ _familyRetried = true; scheduleFamilySync(1000); }
    else if(Object.keys(f.outbox).length) familySyncSoon();
    familyNotify('error');
    throw error;
  }
}

// What there is to say: [{body, settle(result, the relay's time)}].
async function familyBatch(f){
  const records = [];
  let size = 0, more = false;
  const add = record=>{ size += record.body.record ? record.body.record.ciphertext.length : 0; records.push(record); };
  const full = ()=>records.length >= FAMILY_BATCH || size > FAMILY_BATCH_BYTES;
  for(const rid of Object.keys(f.outbox)){
    if(full()){ more = true; break; }
    const record = f.records[rid], waiting = f.outbox[rid], data = record.data, sent = JSON.stringify(data), revision = record.revision || 0;
    const body = {id:rid,scope:record.scope,expectedRevision:revision};
    waiting.sending = true;
    if(waiting.gone) body.deleted = true;
    else body.record = await familySeal(f,rid,new TextEncoder().encode(sent),revision + 1);
    add({body,settle:(result,at)=>{
      const live = f.records[rid];
      waiting.sending = false;
      if(result.status === 200){
        Object.assign(live,{revision:result.revision,updatedAt:Number(at) || FAMILY_JUST_NOW,writer:f.principalId});
        f.seen = Math.max(f.seen || 0,Number(at) || 0);
        // Edited again while this was on its way: the newer version goes next time.
        if(f.outbox[rid] === waiting && JSON.stringify(live.data) === sent) delete f.outbox[rid];
        else if(f.outbox[rid]){ f.outbox[rid].base = data; familySyncSoon(); }
      }else if(result.status === 403 || result.status === 400 || result.status === 404) delete f.outbox[rid];
    }});
  }
  if(typeof familySelfRecords === 'function') for(const next of full() || familySelfHeld() ? [] : await familySelfChanges(f)){
    if(full()){ more = true; break; }
    add(await familySelfRecords(f,next));
  }
  return {records,more};
}
// Packed, so that a full plan is a few kilobytes on the way.
async function familySeal(f,rid,bytes,revision){
  return shareEncrypt(f.key,bytes.length > 400 && await shareGzip(bytes) || bytes,{schemaVersion:SHARE_SCHEMA_VERSION,recordKind:'family_record',objectId:f.id,revision,operationId:rid});
}

// Takes in what the others changed, whether asked for or told.
async function familyTake(f,body){
  const rows = [];
  for(const row of body.records || []){
    let data = null;
    if(!row.deleted) try{ data = await shareDecrypt(f.key,row.record); }catch(_){ continue; }
    rows.push([row,data]);
  }
  if(_family !== f) return false;
  let changed = false;
  if(body.reset){
    for(const rid of Object.keys(f.records)) if(!f.outbox[rid]) delete f.records[rid];
    changed = true;
  }
  for(const [row,data] of rows){
    f.seen = Math.max(f.seen || 0,Number(row.updatedAt) || 0);
    // My own list is on this phone already; only its number matters here.
    if(row.scope === 'self' && f.role === 'member'){ f.self = f.self || {}; f.self[row.id] = Object.assign({},f.self[row.id],{revision:row.revision,gone:Boolean(row.deleted)}); continue; }
    const waiting = f.outbox[row.id], current = f.records[row.id];
    if(waiting){
      if(row.revision <= (current && current.revision || 0)) continue;
      if(!waiting.gone && data){ current.data = familyMerge(waiting.base,current.data,data); waiting.base = data; }
      else if(!waiting.gone && !data && !waiting.revive){ delete f.outbox[row.id]; current.data = null; }
      else if(waiting.gone && !data) delete f.outbox[row.id];
      current.revision = row.revision;
      changed = true;
      continue;
    }
    if(current && current.revision >= row.revision){ if(current.revision === row.revision){ current.updatedAt = row.updatedAt; current.writer = row.writer; } continue; }
    f.records[row.id] = {scope:row.scope,revision:row.revision,data,writer:row.writer,updatedAt:row.updatedAt};
    changed = true;
  }
  if(body.role) f.role = body.role;
  if(body.deviceId) f.principalId = body.deviceId;
  if(Array.isArray(body.devices) && body.devices.map(d=>d.id).join() !== (f.devices || []).map(d=>d.id).join()){
    // Somebody is setting up a device: for a few minutes nothing has to wait its turn.
    if(f.devices && f.devices.length) _familyHurryUntil = Date.now() + FAMILY_EVERY_MS;
    f.devices = body.devices;
  }
  f.seq = Number(body.seq) || 0;
  if(changed) familyTidy(f);
  familySave();
  return changed;
}

// Old ticks are dropped, but the last time something was done is remembered so
// "every 10 days" keeps counting on a screen nobody touches for weeks.
function familyTidy(f){
  const oldest = familyAddDays(familyDayKey(Date.now()),-FAMILY_MARK_KEEP_DAYS);
  f.last = f.last || {};
  for(const rid of Object.keys(f.records)){
    const data = f.records[rid].data;
    if(!data || data.t !== 'mark' || !data.done) continue;
    const day = familyDayKey(data.done);
    if(!f.last[data.id] || day > f.last[data.id]) f.last[data.id] = day;
    if(day < oldest && !f.outbox[rid]) delete f.records[rid];
  }
}

function familyForget(reason){
  if(typeof shareLiveStop === 'function') shareLiveStop(familyLivePath());
  clearTimeout(_familySoonTimer); _familySoonTimer = null;
  _family = null;
  familySave();
  try{ localStorage.removeItem(FAMILY_KEY); }catch(_){ }
  familyNotify(reason || 'left');
}

async function familyLeave(){
  const f = familyStore();
  if(!f) return;
  await shareFetch(`/v1/families/${f.id}/devices/${f.principalId}`,{method:'DELETE',credential:f.credential,timeoutMs:FAMILY_TIMEOUT_MS})
    .catch(error=>{ if(!(error && [401,404,410].indexOf(error.status) >= 0)) throw error; });
  familyForget('left');
}

// The code library is only loaded when a code is shown.
function familyQrSvg(text){
  const make = ()=>{ const qr = qrcode(0,'M'); qr.addData(text,'Byte'); qr.make(); return qr.createSvgTag({cellSize:4,margin:2,scalable:true}); };
  if(typeof qrcode === 'function') return Promise.resolve(make());
  return new Promise((resolve,reject)=>{
    const script = document.createElement('script');
    script.src = './lib/js/qrcode-generator.js';
    script.onload = ()=>{ try{ resolve(make()); }catch(error){ reject(error); } };
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

// ---- joining ----------------------------------------------------------------------

// The new device shows a code; someone already in the family scans it and types
// the number. The family key travels sealed to this device alone.
function familyStartJoin(kind,update){
  let stopped = false, timer = null;
  const stop = ()=>{ stopped = true; if(timer) clearTimeout(timer); };
  (async()=>{
    try{
      update({state:'making'});
      const pairing = await shareNewAgendaPairingRequest();
      const created = await shareFetch('/v1/agenda-pairings',{method:'POST',timeoutMs:FAMILY_TIMEOUT_MS,body:{
        pairingId:pairing.pairingId,pollCredential:pairing.pollCredential,deviceCredentialHash:pairing.deviceCredentialHash,
        confirmationProof:pairing.confirmationProof,displayPublicKey:pairing.displayPublicKey,protocolVersion:AGENDA_PAIR_PROTOCOL_VERSION
      }});
      if(stopped) return;
      const expiresAt = Number(created.body && created.body.expiresAt) || Date.now() + AGENDA_PAIR_WINDOW_MS;
      const href = `${agendaPairingOwnerHref(pairing)}&k=${kind === 'screen' ? 's' : 'm'}`;
      update({state:'ready',href,code:shareFormatAgendaPairCode(pairing.confirmationCode),expiresAt});
      const poll = async()=>{
        if(stopped) return;
        if(Date.now() >= expiresAt){ stop(); update({state:'expired'}); return; }
        try{
          const status = await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/status`,{credential:pairing.pollCredential,timeoutMs:FAMILY_TIMEOUT_MS});
          if(stopped) return;
          if(status.body && status.body.state === 'approved'){
            const opened = await shareAgendaPairDecrypt(status.body.transfer,pairing.privateKey,status.body.feedId,pairing.pairingId);
            stop();
            _family = {v:1,id:status.body.feedId,key:opened.contentKey,credential:pairing.deviceCredential,principalId:pairing.pairingId,
              role:kind === 'screen' ? 'display' : 'member',seq:0,records:{},outbox:{},devices:[],last:{},joinedAt:Date.now()};
            familySave();
            shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/consume`,{method:'POST',credential:pairing.pollCredential}).catch(()=>{});
            update({state:'joined'});
            await familySyncNow().catch(()=>{});
            familyNotify('joined');
            return;
          }
        }catch(error){
          if(error && error.status === 410){ stop(); update({state:'expired'}); return; }
        }
        timer = setTimeout(poll,4000);
      };
      timer = setTimeout(poll,4000);
    }catch(_){ if(!stopped){ stop(); update({state:'failed'}); } }
  })();
  return stop;
}

if(typeof document !== 'undefined') document.addEventListener('visibilitychange',()=>{ if(document.hidden && _familySoonTimer) void familySend(); });
