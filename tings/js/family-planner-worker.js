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
familyRemove = ()=>{};
familyGhosts = async()=>{};
familyApplySoon = ()=>{};
familySyncSoon = ()=>{};
familyPlanFollows = ()=>{};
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
    if(r.data.part === 'week') continue;
    updated = Math.max(updated,r.updatedAt === FAMILY_JUST_NOW ? 0 : r.updatedAt || 0);
    version += `${r.data.part}${r.revision} `;
  }
  if(!parts.main) return null;
  const byHid = {};
  for(const name of Object.keys(parts)) if(name !== 'main' && name !== 'week') for(const h of parts[name]) byHid[h.hid] = h;
  const data = parts.main.order.map(hid=>byHid[hid]).filter(Boolean);
  if(data.length < parts.main.order.length * 0.8) return null;
  return {data,settings:parts.main.settings,bridge:parts.main.bridge,storage:parts.main.storage || {},week:parts.week || null,updated,version:deskHash(version.split(' ').sort().join(' '))};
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

// Phone calendar events they do show keep their names in the plan made here.
function deskKeepEvents(plan,phonePlan){
  plan.defs = phonePlan.defs || [];
  for(const key of Object.keys(plan.days)){
    const told = phonePlan.days && phonePlan.days[key];
    const cells = told ? told.filter(c=>c[0] !== 'busy' && c[0] !== 'gap')
      : plan.defs.filter(d=>d.kind === 'event' && d.date === key).map(d=>['event',d.id,d.name,d.emoji || '',d.start,Math.min(1440,d.start + d.duration),0,'']);
    plan.days[key] = plan.days[key].concat(cells);
  }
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
  _familyBridge = Object.assign({items:{},extra:{},done:{},skip:{},at:{},gone:{},parked:{},ties:{}},JSON.parse(JSON.stringify(self.bridge)),{share,planSig:'',planAt:0});
  Storage.write(KEY,normalize(JSON.parse(JSON.stringify(self.data))));
  familyApply();
}

// Where the last plan left off: the phone's own week when its plan counts, else
// what this screen worked out itself, else just the times that were sent.
function deskPrior(plan,phone,own,mine,self,data){
  const trail = plan && plan === (phone && phone.data) ? own.week : mine;
  if(trail && plan && trail.at === plan.at && Array.isArray(trail.days)) return deskPlaced(trail,data);
  const days = {}, items = self.bridge.items || {}, extra = self.bridge.extra || {}, at = {};
  data.forEach((h,i)=>{ at[h.hid] = i; });
  const put = (key,hid,start,end)=>{ if(at[hid] != null && start != null) (days[key] = days[key] || []).push({kind:'fill',i:at[hid],hid,h:data[at[hid]],start:familyMinuteTs(key,start),end:familyMinuteTs(key,end)}); };
  for(const key of Object.keys(plan && plan.days || {})) for(const c of plan.days[key]) if(c[0] === 'job' && !(c[6] & 1)) put(key,String(c[1]).split('~')[0],c[4],c[5]);
  for(const slot of Object.keys(plan && plan.fam || {})){
    const cut = slot.lastIndexOf('|'), id = slot.slice(0,cut);
    put(slot.slice(cut + 1),extra[slot] || (items[id] && items[id].hid),plan.fam[slot][0],plan.fam[slot][1]);
  }
  return {whole:false,later:{},days:Object.keys(days).sort().map(key=>({dayBase:familyMinuteTs(key,0),timeline:days[key].sort((a,b)=>a.start - b.start)}))};
}
// A stored week with its items found again. One that is gone makes it a guide only.
function deskPlaced(trail,data){
  const at = {};
  let whole = true;
  data.forEach((h,i)=>{ at[h.hid] = i; });
  const found = rows=>(rows || []).filter(row=>{ if(row.i == null || !row.hid || at[row.hid] != null) return true; whole = false; return false; })
    .map(row=>row.i == null || !row.hid ? row : Object.assign({},row,{i:at[row.hid],h:data[at[row.hid]]}));
  const days = trail.days.map(day=>Object.assign({},day,{timeline:found(day.timeline),agendaItems:found(day.agendaItems)}));
  return {whole,later:trail.later || {},days};
}
// What moved along with the clock since, moved here too.
function deskSlid(day,now){
  if(!day || day.dayBase !== dayStart(now)) return;
  const reach = familyReach(day), minute = ts=>Math.floor(dayMinute(day.dayBase,ts));
  const rows = day.timeline.filter(row=>row.kind === 'fill' && reach[familyRowKey(row)]).sort((a,b)=>a.start - b.start)
    .map(row=>({row,start:minute(row.start),end:minute(row.start) + Math.ceil((row.end - row.start) / 60000),till:reach[familyRowKey(row)][0],lead:reach[familyRowKey(row)][1],give:reach[familyRowKey(row)][2] || 0}));
  for(const {row,at,to,start,end} of familySlide(rows,familyNextMinute(now))) if(at > start){ row.start += (at - start) * 60000; row.end += (to - end) * 60000; }
}
// Nobody waits for this at the screen, and an old tablet is slow: more time
// than on a phone, so that it finds the same good plan instead of a quick one.
const DESK_SOLVE_SECONDS = 40;
AGENDA_OPTIMIZER_DAY_SOLVE_MAX_MS = 90000;
AGENDA_OPTIMIZER_WEEK_SOLVE_BUDGET_MS = 240000;
// As the phone does it: from the plan that is showing, so what is still possible
// stays as it is. When only the clock moved, the same things in the same order.
async function deskWeek(count,prior,clockOnly,now){
  sortSettings._weatherContext = weatherPlannerContext(sortSettings);
  bumpPlannerDataRevision();
  // The phone looks a week ahead. What it put on a later day is not for today.
  const today = familyDayKey(now), data = load().map(h=>{
    const day = prior.later[h.hid];
    if(!day || day <= today) return h;
    const off = Array.from({length:count},(_,n)=>familyAddDays(today,n)).filter(key=>key < day);
    return Object.assign({},h,{snoozedDates:[...new Set((h.snoozedDates || []).concat(off))]});
  });
  const first = prior.days[0], same = clockOnly && prior.whole && Boolean(first) && first.dayBase === dayStart(now);
  if(same) deskSlid(first,now);
  const again = same && !agendaClockRefreshNeedsFarDays(first,now,data);
  const opts = {glpkLimitSeconds:4,deskLimitSeconds:DESK_SOLVE_SECONDS,dirtyKey:'desk',priorPlacements:agendaPriorPlacementsFromWeek(prior),
    day0Only:again,reuseIncumbent:clockOnly,memoDays:again ? memoDaysFromWeek(prior) : []};
  let week = null;
  if(sortSettings.agendaOptimizer && typeof buildWeekAgendaAsync === 'function'){
    try{ week = await buildWeekAgendaAsync(data,sortSettings,count,opts); }catch(_){ /* The quick planner always answers. */ }
  }
  if(!week) week = replayAgendaClockWeek(data,sortSettings,count,opts) || buildWeekAgenda(data,sortSettings,count,Object.assign({fastGraph:true},opts));
  return rehydrateAgendaWeekHabits(week,data);
}

// Where in one person's day something done together could go, by their own item and
// the phone's own rules, in steps of five minutes: what it costs, or null where it
// cannot be. Everybody has to be able to get there; the hours, places, weather and
// order count as its owner set them. null: this person leaves it out that day.
function deskRoom(h,item,key,cells,data,owner,now){
  // Its own hours, not those that what comes before or after it leaves for now.
  if(item.hours || item.from != null || item.to != null || item.before || familyState().items.some(i=>i.before === item.id)){
    h = Object.assign({},h);
    familyPutRule(h,FAMILY_HOURS,item.hours || (item.from == null && item.to == null ? null : {allowedTimeStart:item.from || 0,allowedTimeEnd:item.to == null ? FAMILY_OPEN_END : item.to}));
  }
  const base = familyKeyDate(key).getTime(), weekday = new Date(base).getDay(), length = familyDurationOn(item,key), registry = normalizeLocationRegistry(sortSettings.locations), minute = ts=>Math.round(dayMinute(base,ts));
  if((h.snoozedDates || []).indexOf(key) >= 0) return null;
  const settled = new Set(Object.values(_familyBridge.at || {}).map(x=>x.hid));   // those are placed anew
  const blocked = agendaBlockedIntervals(key,sortSettings,base,dayEndOf(base)), events = collectScheduledAgendaEvents(data,key,sortSettings).filter(e=>e.h.hid !== h.hid && !(e.fromTimedPlan && settled.has(e.h.hid)));
  const firm = blocked.map(b=>({start:minute(b.start),end:minute(b.end),place:b.locationId})).concat(events.map(e=>({start:minute(e.eventTime),end:minute(e.end || e.eventTime + scheduledEventDuration(e) * 60000),place:e.locationId || (e.h.locationIds || [])[0] || null})));
  const held = firm.map(f=>[f.start,f.end]), floor = key === familyDayKey(now) ? familyMinuteOf(now) : 0;
  // The way from where they are before it, and to where they have to be after it.
  const ways = {}, way = (from,to)=>{ const id = `${from}>${to}`; return ways[id] == null ? ways[id] = Math.ceil((Number(travelEdgeBetweenIds(from,to,registry,normalizeTravelMode(sortSettings.defaultTravelMode),{allowNetwork:false}).seconds) || 0) / 60) : ways[id]; };
  const placed = firm.filter(f=>f.place).sort((a,b)=>a.start - b.start), road = (place,at)=>{
    if(!place) return 0;
    let last = null, next = null;
    for(const f of placed){ if(f.start < at) last = f; else if(!next) next = f; }
    const there = last ? way(last.place,place) : 0, back = next ? way(place,next.place) : 0;
    return last && last.end + there > at || next && at + length + back > next.start ? null : (there + back) / 2;
  };
  // Its own hours: the usual ones, and those for certain days and places.
  const variants = !hasHabitScheduleOptions(h) ? [h] : habitScheduleOptionsForDay(h,base).map(o=>habitBoundToScheduleOption(h,o)).concat(hasGeneralAllowedSchedule(h,registry) && isDateEligibleForGeneralSchedule(h,base) ? [habitBoundToGeneralSchedule(h)] : []);
  const at = new Array(288).fill(null);
  for(const own of variants.length ? variants : [h]){
    const places = habitLocationIdsForDay(own,base,registry), sky = {};
    for(const place of places.length && !own.anywhereAllowed ? places : [null].concat(places)){
      const loc = place ? registry.find(l=>l.id === place) : null, exact = own.allowedTimeFixedStart === true ? resolveHabitTimeField(own,'allowedTimeStart',base) : null;
      let open = effectiveLocationWindow(exact == null ? own : Object.assign({},own,{allowedTimeFixedStart:false,allowedTimeStart:null,allowedTimeEnd:null,allowedTimeStartAnchor:null,allowedTimeEndAnchor:null}),loc,weekday,base);
      if(exact != null) open = open.filter(w=>w.start <= exact && w.end >= exact + length).map(()=>({start:exact,end:exact + length + 4}));
      for(const win of open) for(let t = Math.ceil(win.start / 5) * 5;t < 1440 && t + length <= win.end;t += 5){
        const drive = road(place,t);
        if(drive == null) continue;
        const q = Math.floor(t / 15), start = dayClock(base,q * 15);
        if(sky[q] === undefined){ const seen = weatherFitAssessment({h:own,durationMinutes:length,locationId:place},{placeStart:start,placeEnd:start + length * 60000,locId:place},{dayBase:base},sortSettings); sky[q] = !seen ? 0 : seen.hardFail ? null : Math.min(100,(seen.penalty || 0) / 10); }
        if(sky[q] == null) continue;
        const cost = drive + (owner ? sky[q] : 0);
        if(at[t / 5] == null || cost < at[t / 5]) at[t / 5] = cost;
      }
    }
  }
  // What they do before or after it on their own list has to fit on that side too.
  const beside = [], links = normalizeScheduleLinks(h.scheduleLinks,h.hid).map(l=>({hid:l.anchorHid,first:l.direction === 'after',direct:l.adjacency === 'direct',gap:l.minGapMinutes || 0}));
  for(const other of data) if(other.hid !== h.hid) for(const l of normalizeScheduleLinks(other.scheduleLinks,other.hid)) if(l.anchorHid === h.hid) links.push({hid:other.hid,first:l.direction === 'before',direct:l.adjacency === 'direct',gap:l.minGapMinutes || 0});
  for(const link of links){
    const cell = cells.find(c=>String(c[1]).split('~')[0] === link.hid && c[4] != null && !(c[6] & 1)), other = cell && data.find(x=>x.hid === link.hid);
    if(!other) continue;
    beside.push(link.hid);
    const long = cell[5] - cell[4], fixed = cell[0] === 'event', open = fillDayWindows(other,base) || [{start:base,end:dayEndOf(base)}];
    const early = from=>open.reduce((best,w)=>{ const t = familyFirstFree(held,Math.max(from,minute(w.start)),minute(w.end),long); return t == null || best != null && best <= t ? best : t; },null);
    const ready = fixed ? cell[4] : early(floor);
    for(let n = 0;n < 288;n++){
      if(at[n] == null) continue;
      const t = n * 5, end = t + length;
      const fits = fixed ? (link.first ? cell[5] + link.gap <= t && (!link.direct || t - cell[5] - link.gap <= 15) : end + link.gap <= cell[4] && (!link.direct || cell[4] - end - link.gap <= 15))
        : link.direct ? (link.first ? t - link.gap - long >= floor && familyFreeFor(held,t - link.gap - long,t) : familyFreeFor(held,end,end + link.gap + long))
        : link.first ? ready != null && ready + long + link.gap <= t : early(end + link.gap) != null;
      if(!fits) at[n] += 100;
    }
  }
  const likes = owner ? resolveHabitTimeField(h,'preferredTimeStart',base) : null;
  return {at,likes:likes == null ? null : Math.max(0,Math.min(1435,likes)),beside,bound:hasTimeWindow(h)};
}

// What they said on their phone they are doing right now, and the plan does not know yet.
function deskBegan(plan,self,state,now){
  try{
    const doing = getDoingNow(JSON.parse(self.storage[ORDER_CONSTRAINTS_KEY])), items = self.bridge.items || {}, key = familyDayKey(now);
    if(!doing || !isDoingNowActive(doing,now)) return false;
    return plan.days[key].some(c=>c[1] === doing.hid && !(c[6] & 1) && c[8] >= 0)
      || Object.keys(plan.fam).some(slot=>slot.slice(slot.lastIndexOf('|') + 1) === key && plan.fam[slot][3] >= 0 && (items[slot.slice(0,slot.lastIndexOf('|'))] || {}).hid === doing.hid);
  }catch(_){ return false; }
}
// Something nobody started that cannot simply move along with the clock.
function deskDrift(plan,member,state,now){
  const key = familyDayKey(now), minute = familyMinuteOf(now);
  return familyDay(state,key,now).timed.some(row=>{
    if(row.done || row.kind !== 'job') return false;
    const own = String(row.id).indexOf(`p:${member.id}:`) === 0;
    if(!own && !(plan && plan.fam && plan.fam[`${row.id}|${row.key}`])) return false;
    if(row.till === -1) return row.end <= minute;
    return Boolean(row.stuck) || row.start < minute || !own && Boolean(row.before) && plan.fam[`${row.id}|${row.key}`][0] < minute;
  });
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

// A page whose clock is set differently (a test) is followed, and so is a plan
// made ahead, for a few minutes from now.
function deskClock(now,ahead){
  const RealDate = Date, shift = now - RealDate.now();
  if(!ahead && !(Math.abs(shift) > 60000)) return;
  globalThis.Date = class extends RealDate {
    constructor(...args){ super(...(args.length ? args : [RealDate.now() + shift])); }
    static now(){ return RealDate.now() + shift; }
  };
}

async function familyDeskRun(message){
  deskClock(message.now,message.ahead);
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
  // Where in their day each could do what is done together, or straight after
  // something else (deskRoom).
  const rooms = {};
  const deskRooms = (m,plan)=>{
    const list = load(), links = _familyBridge.items || {}, ctx = familyContext(familyState(),now);
    sortSettings._weatherContext = weatherPlannerContext(sortSettings);
    for(const item of familyState().items){
      const both = familyTogether(item,members);
      if(!both && !(item.kind === 'job' && (item.right || familyTied(item,familyState().items))) || both && !familyIncludes(item,m.id)) continue;
      const h = links[item.id] && list.find(x=>x.hid === links[item.id].hid);
      if(h) for(let n = 0;n < FAMILY_DAYS;n++){
        const key = familyAddDays(familyDayKey(now),n), slot = `${item.id}|${key}`;
        if(!familyOccursOn(item,key,ctx) && !(n === 0 && item.repeat === 'once' && item.date < key)) continue;
        const seen = deskRoom(h,item,key,plan && plan.days && plan.days[key] || [],list,item.src && item.src.pid === m.pid,now), all = rooms[slot] = rooms[slot] || {at:new Array(288).fill(0),likes:null,out:[],beside:{},by:{}};
        if(!seen){ all.out.push(m.id); continue; }
        seen.at.forEach((cost,at)=>{ all.at[at] = cost == null || all.at[at] == null ? null : all.at[at] + cost; });
        if(seen.likes != null) all.likes = seen.likes;
        if(seen.bound) all.bound = true;
        all.beside[m.id] = seen.beside; all.by[m.id] = seen.at;
      }
    }
  };
  for(let pass = 1;pass <= 3;pass++){
  reread();
  // ---- between people ----
  const busy = {};
  for(const slot of Object.keys(rooms)) delete rooms[slot];
  for(const m of members){
    const own = selves[m.id], plan = familyPickPlan(phonePlans[m.id] && phonePlans[m.id].data,deskPlans[m.id]);
    if(own){
      deskOpen(m,own,weather[m.id] || null,true);
      deskRooms(m,plan);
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
  const settled = familyCoordinate(familyState(),fixed,now,knows,(item,key)=>rooms[`${item.id}|${key}`] || null), before = deskRecord();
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
    const slipped = deskDrift(plan,m,state,now), early = deskEarly(plan,deskWaits(m,state,now),state) || deskBegan(plan,own,state,now), drift = slipped || early, sig = deskSignature(m,state,own,now);
    let clockOnly = false;
    if(plan && plan === (phone && phone.data)){
      const missed = own.updated > (phone.updatedAt === FAMILY_JUST_NOW ? 0 : phone.updatedAt || 0) + 2 * 60000;
      const sound = !missed && familyDayKey(plan.at) === today && Boolean(plan.days && plan.days[today]) && familyPlanIsCurrent(plan,m,state);
      if(sound && !drift) continue;
      clockOnly = sound && !early;
    }else if(plan && plan.sig === sig){
      if(!drift) continue;
      clockOnly = !early;
    }
    work.push({m,own,plan,phone,clockOnly,over:phone ? phone.data.at : 0,rid:planRid[m.id]});
  }
  for(const job of work){
    const started = Date.now();
    deskOpen(job.m,job.own,weather[job.m.id],Boolean(selves[job.m.id]) || !job.m.pid);
    // The phone does not ask for new weather just because a minute went by either.
    if(message.online && selves[job.m.id] && !job.clockOnly){
      try{ await refreshWeatherForecast(); }catch(_){ }
      weather[job.m.id] = weatherCacheRead();
    }
    // What somebody planned a moment ago in this run counts already.
    const sig = deskSignature(job.m,familyState(),job.own,now);
    const kept = `week|${job.m.id}`, mine = [weather[kept],weather[`${kept}|before`]].find(t=>t && job.plan && t.at === job.plan.at), prior = deskPrior(job.plan,job.phone,job.own,mine,job.own,load());
    const week = await deskWeek(FAMILY_DAYS,prior,job.clockOnly,now), plan = Object.assign(familyBuildPlan(week,load()),{member:job.m.id,over:job.over,sig,at:now});   // what is ticked while it works is newer
    // A plan made ahead may not be used after all: then the one before it still counts.
    weather[`${kept}|before`] = mine || null;
    weather[kept] = Object.assign(familyTrail(week,load(),plan.at),{later:prior.later});
    delete plan.seen; delete plan.desk;
    if(!selves[job.m.id] && job.phone) deskKeepEvents(plan,job.phone.data);
    if(!job.rid) job.rid = await familyRecordId(`deskplan|${job.m.id}`);
    _family.principalId = me;
    put(job.rid,plan);
    log.push([job.m.id,Date.now() - started,job.clockOnly ? 'clock' : 'plan',week.plannerDiagnostics && week.plannerDiagnostics.clockReplay ? 'moved along' : ((week.plannerDiagnostics || {}).daySolves || []).map(d=>[d.elapsedMs,d.status].join(' ')).join(', '),(week.plannerDiagnostics || {}).solveDurationMs || 0,load().length]);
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
