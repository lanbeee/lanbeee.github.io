// The shared display's planner. For every person it keeps their own list, does
// what their phone would do with the family's news (family-bridge.js), and runs
// the phone's own planning code. Started when something changed, then closed.
//
// In:  {family, weather, online, tries}   the screen's stored family, as is
// Out: {put:{name,data}} for each record to store and send, {weather}, {done}

importScripts('./agenda-planner-worker.js');
// The sharing file listens for page events as it loads; there is no page here,
// and the planner must go on seeing that.
self.window = self;
self.document = {addEventListener(){}};
importScripts('./agenda-share.js');
delete self.document;
delete self.window;
importScripts('./share-crypto.js','./family-model.js','./family-coordinate.js','./family-sync.js','./family-bridge.js');

const DESK_DRIFT_MIN = 15;            // unfinished this long after its time: plan again
const DESK_WEATHER_MS = 6 * 3600000;
const DESK_KEEP_MS = 24 * 3600000;
const DESK_LEAD_MS = 50 * 3600000;    // another screen silent this long has gone
let deskPerson = null;

// A person's phone sends its own news; here nothing leaves but the results.
familyMe = ()=>deskPerson;
familyBridgeOn = ()=>true;
familyEditorOpen = ()=>false;
familySave = ()=>{ _familyStateCache = null; };
familyPut = ()=>{};
familyMark = async()=>'';
scheduleFamilySync = ()=>{};
familyNoteItems = ()=>{};
saveFamilyBridge = ()=>{};
save = data=>{ Storage.write(KEY,normalize(data)); bumpPlannerDataRevision(); return true; };

const deskHash = text=>{ let h = 2166136261; for(let i = 0;i < text.length;i++) h = Math.imul(h ^ text.charCodeAt(i),16777619); return (h >>> 0).toString(36); };

// Everything a member's phone sent about itself, or null when a part is missing.
function deskSelf(member){
  if(!member.pid) return null;
  const parts = {};
  let updated = 0, version = '';
  for(const r of familyRecords('self')){
    if(r.writer !== member.pid) continue;
    try{ parts[r.data.part] = JSON.parse(r.data.j); }catch(_){ return null; }
    updated = Math.max(updated,r.updatedAt === FAMILY_JUST_NOW ? 0 : r.updatedAt || 0);
    version += `${r.data.part}${r.revision} `;
  }
  if(!parts.main) return null;
  const byHid = {};
  for(const name of Object.keys(parts)) if(name !== 'main') for(const h of parts[name]) byHid[h.hid] = h;
  const data = parts.main.order.map(hid=>byHid[hid]).filter(Boolean);
  if(data.length < parts.main.order.length * 0.8) return null;
  return {data,settings:parts.main.settings,bridge:parts.main.bridge,storage:parts.main.storage || {},updated,version:deskHash(version.split(' ').sort().join(' '))};
}

// Someone who keeps their list to themselves is planned around their busy
// times; someone without a phone has only what the family gave them.
function deskStandIn(member,state,phonePlan){
  const busy = phonePlan && phonePlan.busy || {}, data = [];
  for(const key of Object.keys(busy)) busy[key].forEach((slot,n)=>{
    if(slot[2] === 2) return;
    data.push({hid:`busy-${key}-${n}`,name:'Busy',type:'task',logs:[],showOnSharedDisplay:false,durationMinutes:Math.max(5,slot[1] - slot[0]),
      appointment:{repeat:'once',startDate:key,startMinute:Math.min(1435,slot[0]),until:'',weekdays:[],ordinalWeekdays:[],exceptions:{}}});
  });
  return {data,settings:data.length ? {blockedTimes:[]} : {},bridge:{},storage:{},updated:0,version:'none'};
}

// Puts one person's things in place of the last person's, then brings them up
// to date the way their phone would.
function deskOpen(member,self,weather,share){
  deskPerson = member;
  _family.principalId = member.pid || 'nobody';
  plannerStore.clear();
  for(const key of Object.keys(self.storage)) plannerStore.set(key,String(self.storage[key]));
  if(weather) Storage.write(WEATHER_CACHE_KEY,weather);
  Storage.write(SORT_SETTINGS_KEY,self.settings);
  sortSettings = loadSortSettings();
  setPlannerCurrentCoord(null);
  _familyBridge = Object.assign({items:{},extra:{},done:{},skip:{},at:{},gone:{},parked:{}},JSON.parse(JSON.stringify(self.bridge)),{share,planSig:'',planAt:0});
  Storage.write(KEY,normalize(JSON.parse(JSON.stringify(self.data))));
  familyApply();
}

async function deskWeek(days){
  sortSettings._weatherContext = weatherPlannerContext(sortSettings);
  bumpPlannerDataRevision();
  const data = load();
  if(sortSettings.agendaOptimizer && typeof buildWeekAgendaAsync === 'function'){
    try{ return await buildWeekAgendaAsync(data,sortSettings,days,{glpkLimitSeconds:4}); }catch(_){ /* The quick planner always answers. */ }
  }
  return buildWeekAgenda(data,sortSettings,days,{fastGraph:true});
}

function deskDrift(plan,member,state,now){
  const key = familyDayKey(now), minute = familyMinuteOf(now), late = [];
  for(const cell of plan && plan.days && plan.days[key] || []){
    if(cell[0] !== 'job' || cell[6] & 1 || cell[4] == null || cell[5] > minute - DESK_DRIFT_MIN) continue;
    const mark = state.marks[`p:${member.id}:${cell[1]}|${key}`];
    if(!mark || (!mark.done && mark.skip !== key)) late.push(cell[1]);
  }
  for(const slot of Object.keys(plan && plan.fam || {})){
    const cell = plan.fam[slot], cut = slot.lastIndexOf('|');
    const item = state.items.find(i=>i.id === slot.slice(0,cut)), mark = state.marks[slot];
    if(!item || item.kind !== 'job' || slot.slice(cut + 1) !== key || mark && mark.done) continue;
    if(cell[1] <= minute - DESK_DRIFT_MIN) late.push(slot);   // its time went by
  }
  return late.length > 0;
}

// Does something come before what it has to wait for?
function deskEarly(plan,waits,state){
  return waits.some(entry=>{
    const cut = entry.lastIndexOf('='), slot = entry.slice(0,cut), cell = plan && plan.fam && plan.fam[slot];
    const item = state.items.find(i=>i.id === slot.slice(0,slot.lastIndexOf('|'))), mark = state.marks[slot];
    return Boolean(cell) && item.to == null && !(mark && mark.done) && cell[0] < Number(entry.slice(cut + 1));
  });
}

// The earliest each of their jobs may start because of somebody else's.
function deskWaits(member,state,now){
  const today = familyDayKey(now), ctx = familyContext(state,now), out = [];
  for(const item of state.items){
    if(item.kind !== 'job' || !familyTouches(item,member.id) || !state.items.some(i=>i.before === item.id)) continue;
    for(let n = 0;n < FAMILY_DAYS;n++){
      const key = familyAddDays(today,n), wait = familyOccursOn(item,key,ctx) ? familyAfter(state,item,key,ctx) : null;
      if(wait && wait.at != null) out.push(`${item.id}|${key}=${wait.at}`);
    }
  }
  return out;
}

function deskSignature(member,state,self,now){
  const touched = state.items.filter(i=>familyTouches(i,member.id)), ids = new Set(touched.map(i=>i.id)), oldest = familyAddDays(familyDayKey(now),-7);
  const marks = Object.keys(state.marks).filter(slot=>{ const m = state.marks[slot]; return m.key >= oldest && (ids.has(m.id) || String(m.id).indexOf(`p:${member.id}:`) === 0); }).sort()
    .map(slot=>{ const m = state.marks[slot]; return `${slot}${m.done || ''}/${m.skip || ''}/${m.doer || ''}`; });
  // Two parts: what the days are made of, and what happened since.
  return `${deskHash(JSON.stringify([familyDayKey(now),Math.floor(now / DESK_WEATHER_MS),self.version,touched.map(i=>[i.id,i.edited]),familyDeskFor(state,member.id)]))}.${deskHash(JSON.stringify([marks,deskWaits(member,state,now)]))}`;
}

// A page whose clock is set differently (a test) is followed.
function deskClock(now){
  const RealDate = Date, shift = now - RealDate.now();
  if(!(Math.abs(shift) > 60000)) return;
  globalThis.Date = class extends RealDate {
    constructor(...args){ super(...(args.length ? args : [RealDate.now() + shift])); }
    static now(){ return RealDate.now() + shift; }
  };
}

async function familyDeskRun(message){
  deskClock(message.now);
  _family = message.family;
  _familyStateCache = null;
  const f = _family, me = f.principalId, now = Date.now(), weather = message.weather || {}, log = [];
  const deskRecord = ()=>familyRecords('desk')[0];
  const lead = deskRecord();
  // With several screens one does the planning: the one added last, so a new
  // screen in place of a broken one never waits for it.
  if(lead && lead.writer !== me && !(lead.data.at < (f.joinedAt || 0)) && lead.updatedAt !== FAMILY_JUST_NOW && now - lead.data.at < DESK_LEAD_MS) return {done:true,follower:true,log};
  const put = (rid,data)=>{
    f.records[rid] = Object.assign({},f.records[rid],{scope:'desk',data,writer:me});
    _familyStateCache = null;
    self.postMessage({family:true,put:{rid,data}});
  };
  const planRid = {}, phonePlans = {}, deskPlans = {};
  const reread = ()=>{
    for(const r of familyRecords('plan')){
      if(r.scope === 'desk'){ deskPlans[r.data.member] = r.data; planRid[r.data.member] = r.rid; }
      else{ const m = familyState().members.find(x=>x.pid && x.pid === r.writer); if(m) phonePlans[m.id] = r; }
    }
  };
  const members = familyState().members, selves = {};
  for(const m of members) selves[m.id] = deskSelf(m);

  // Another look, only for people it changes something for: someone's plan had no
  // room for what others wait for, or moved it.
  let asked = null;
  for(let pass = 1;pass <= 3;pass++){
  reread();
  // ---- between people ----
  const busy = {};
  for(const m of members){
    const own = selves[m.id], plan = familyPickPlan(phonePlans[m.id] && phonePlans[m.id].data,deskPlans[m.id]);
    if(own){
      deskOpen(m,own,null,true);
      busy[m.id] = familyBusy(load(),sortSettings,null,FAMILY_DAYS);
      for(const key of Object.keys(plan && plan.busy || {})) busy[m.id][key] = (busy[m.id][key] || []).concat(plan.busy[key].filter(slot=>slot[2] === 2));
    }else if(plan && plan.busy) busy[m.id] = plan.busy;
    else if(!m.pid) busy[m.id] = {};
  }
  _family.principalId = me;
  const fixed = {};
  for(const id of Object.keys(busy)){
    fixed[id] = {};
    for(const key of Object.keys(busy[id])) fixed[id][key] = busy[id][key];
  }
  const knows = (m,plan)=>plan.sig ? Boolean(selves[m.id]) && plan.sig.split('.')[0] === deskSignature(m,familyState(),selves[m.id],now).split('.')[0] : familyPlanIsCurrent(plan,m,familyState());
  const settled = familyCoordinate(familyState(),fixed,now,knows), before = deskRecord();
  if(!before || before.writer !== me || now - before.data.at > DESK_KEEP_MS || ['starts','doers','times','dates','gaps','stuck'].some(k=>JSON.stringify(before.data[k]) !== JSON.stringify(settled[k]))){
    put(before ? before.rid : await familyRecordId('desk'),Object.assign({t:'desk',at:now},settled));
  }

  // ---- each person ----
  const today = familyDayKey(now), work = [], answers = {};
  for(const m of members) answers[m.id] = JSON.stringify([familyDeskFor(familyState(),m.id),deskWaits(m,familyState(),now)]);
  const last = asked; asked = answers;
  for(const m of members){
    if(last && last[m.id] === answers[m.id]) continue;
    const state = familyState(), phone = phonePlans[m.id], desk = deskPlans[m.id], plan = familyPickPlan(phone && phone.data,desk);
    const own = selves[m.id] || deskStandIn(m,state,phone && phone.data);
    if(!selves[m.id] && !own.data.length && !state.items.some(i=>familyTouches(i,m.id))) continue;
    const drift = deskDrift(plan,m,state,now) || deskEarly(plan,deskWaits(m,state,now),state), sig = deskSignature(m,state,own,now);
    if(plan && plan === (phone && phone.data)){
      const missed = own.updated > (phone.updatedAt === FAMILY_JUST_NOW ? 0 : phone.updatedAt || 0) + 2 * 60000;
      const sound = !missed && familyDayKey(plan.at) === today && Boolean(plan.days && plan.days[today]) && familyPlanIsCurrent(plan,m,state);
      if(sound && !drift) continue;
    }else if(plan && plan.sig === sig && !drift) continue;
    work.push({m,own,over:phone ? phone.data.at : 0,rid:planRid[m.id]});
  }
  for(const job of work){
    const started = Date.now();
    deskOpen(job.m,job.own,weather[job.m.id],Boolean(selves[job.m.id]) || !job.m.pid);
    if(message.online && selves[job.m.id]){
      try{ await refreshWeatherForecast(); }catch(_){ }
      weather[job.m.id] = weatherCacheRead();
    }
    // What somebody planned a moment ago in this run counts already.
    const sig = deskSignature(job.m,familyState(),job.own,now);
    const plan = Object.assign(familyBuildPlan(await deskWeek(FAMILY_DAYS),load()),{member:job.m.id,over:job.over,sig});
    delete plan.seen; delete plan.desk;
    if(!job.rid) job.rid = await familyRecordId(`deskplan|${job.m.id}`);
    _family.principalId = me;
    put(job.rid,plan);
    log.push([job.m.id,Date.now() - started]);
  }
  if(!work.length) break;
  }
  _family.principalId = me;
  return {done:true,weather,log};
}

let deskQueue = Promise.resolve();
self.addEventListener('message',event=>{
  const message = event.data || {};
  if(!message.family) return;
  deskQueue = deskQueue.then(()=>familyDeskRun(message)).then(result=>self.postMessage(Object.assign({family:true},result)),
    error=>self.postMessage({family:true,done:true,error:String(error && error.stack || error)}));
});
