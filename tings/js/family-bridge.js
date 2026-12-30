// Between the family's shared items and this person's own Tings.
//
// A family item that concerns me is an ordinary item on my phone, so my planner,
// reminders and edits all work as usual. This file keeps the two alike: what the
// family changes lands here, what I change or tick here goes to the family, and
// the times my phone picked go to the shared display.

const FAMILY_BRIDGE_KEY = 'tings_family_bridge_v1';
const FAMILY_HORIZON_DAYS = 35;
const FAMILY_PLAN_EVERY_MS = 10 * 60 * 1000;
const FAMILY_WIDE_WINDOW = 600;   // a window this wide is "any time", not a wish
const FAMILY_OPEN_END = 1439;          // "from seven", with no end
const FAMILY_FIELDS = ['name','emoji','duration','kind','repeat','date','until','days','ordinals','every','start','rule','times','from','to'];
let _familyBridge = null;
let _familyApplying = false;
let _familyApplyTimer = null;
let _familyPlanTimer = null;
let _familyPlanDue = false;
let _familyApplyDay = '';

function familyBridge(){
  if(_familyBridge) return _familyBridge;
  let saved = null;
  try{ saved = JSON.parse(localStorage.getItem(FAMILY_BRIDGE_KEY) || 'null'); }catch(_){ }
  return _familyBridge = Object.assign({items:{},extra:{},done:{},skip:{},at:{},gone:{},parked:{},share:false,planSig:'',planAt:0},saved || {});
}
function saveFamilyBridge(){
  try{ localStorage.setItem(FAMILY_BRIDGE_KEY,JSON.stringify(_familyBridge)); }catch(_){ }
}
// The second device of a clone gets everything from the main one already.
function familyBridgeOn(){
  return familyIsMember() && !(typeof replicaDisplayRequested === 'function' && replicaDisplayRequested());
}
function familyItemIdOf(hid){
  if(!hid || !familyBridgeOn()) return '';
  const bridge = familyBridge();
  for(const id of Object.keys(bridge.items)) if(bridge.items[id].hid === hid) return id;
  for(const pair of Object.keys(bridge.extra)) if(bridge.extra[pair] === hid) return pair.split('|')[0];
  return '';
}

const familyJson = value=>JSON.stringify(value === undefined ? null : value);
const familyTodayKey = ()=>familyDayKey(Date.now());

// ---- an ordinary item, said the family way --------------------------------------

function familyFromHabit(h){
  const out = {name:familyText(h.name,FAMILY_NAME_MAX),emoji:h.emoji || '',duration:Number(h.durationMinutes) || 30,
    kind:'job',repeat:'once',date:'',until:'',days:[],ordinals:[],every:1,start:null,rule:null,times:null,from:null,to:null,changes:{}};
  const a = h.appointment;
  if(a){
    Object.assign(out,{kind:'event',repeat:a.repeat,date:a.startDate,until:a.until || '',days:a.repeat === 'weekly' ? a.weekdays.slice() : [],
      ordinals:a.repeat === 'monthly' ? a.ordinalWeekdays : [],start:a.startMinute});
    if(a.startAnchor){
      out.rule = {};
      for(const field of APPOINTMENT_TIME_FIELDS) out.rule[field] = a[field];
    }
    for(const key of Object.keys(a.exceptions || {})){
      const patch = a.exceptions[key], entry = {};
      if(patch.cancelled) entry.off = true;
      if(Number.isInteger(patch.startMinute)) entry.start = patch.startMinute;
      if(patch.durationMinutes) entry.duration = patch.durationMinutes;
      if(Object.keys(entry).length) out.changes[key] = entry;
    }
    return out;
  }
  if(h.type === 'task'){
    if(h.eventTime){
      out.date = familyDayKey(h.eventTime);
      out.from = familyMinuteOf(h.eventTime);
      out.to = Math.min(1439,out.from + out.duration);
      return out;
    }
    out.date = h.dueDate ? familyDayKey(h.dueDate) : '';
  }else{
    const target = Number(h.target) || 1, days = h.allowedWeekdays || [];
    if((h.allowedOrdinalWeekdays || []).length){ out.repeat = 'monthly'; out.ordinals = h.allowedOrdinalWeekdays; }
    else if(target <= 1 || (days.length === 1 && target <= 7)){ out.repeat = 'weekly'; out.days = days.length ? days.slice() : [0,1,2,3,4,5,6]; }
    else{ out.repeat = 'every'; out.every = Math.max(1,Math.round(target)); }
  }
  const from = h.allowedTimeStartAnchor || (h.allowedTimeStart === 0 && h.allowedTimeEnd) ? null : h.allowedTimeStart, to = h.allowedTimeEndAnchor || (h.allowedTimeStart && h.allowedTimeEnd === FAMILY_OPEN_END) ? null : h.allowedTimeEnd;
  Object.assign(out,familyTidyWindow(from,to));
  return out;
}
function familyTidyWindow(from,to){
  const a = from == null ? null : from, b = to == null ? null : to;
  if(a != null && b != null && (b <= a || b - a >= FAMILY_WIDE_WINDOW)) return {from:null,to:null};
  return {from:a,to:b};
}

// Prayer and sun times for the coming months, so a screen can show them offline.
function familyRuleTimes(h){
  if(!h || !h.appointment || !h.appointment.startAnchor) return null;
  const times = {}, today = familyTodayKey();
  const plain = Object.assign({},h,{appointment:Object.assign({},h.appointment,{exceptions:{}})});
  for(let n = 0;n < 90;n++){
    const key = familyAddDays(today,n), at = appointmentOccurrence(plain,key);
    if(at) times[key] = Math.round(familyMinuteOf(at.start) / 5) * 5;
  }
  return times;
}

// ---- the family's item, said the ordinary way -------------------------------------

function familyLocalShape(item,view){
  // A time the screen settled becomes a plan for that day (familySyncSlots), so
  // the rules of the item itself stay as they were.
  const ref = view.ref, win = item.kind === 'job' ? familyWindow(Object.assign({},item,{deskAt:null}),ref,view.byId,view.ctx,null) : {from:null,to:null};
  const out = {name:item.name,emoji:item.emoji,duration:item.duration,kind:item.kind,repeat:item.repeat,date:item.repeat === 'once' || item.kind === 'event' ? familyDateOf(item) : '',
    until:item.kind === 'event' ? item.until : '',days:item.repeat === 'weekly' ? item.days : [],ordinals:item.repeat === 'monthly' ? item.ordinals : [],
    every:item.repeat === 'every' ? item.every : 1,start:item.kind === 'event' ? item.start : null,rule:item.rule || null,times:null,from:null,to:null,changes:{}};
  out.near = win.near == null ? null : win.near;
  Object.assign(out,familyTidyWindow(win.from == null ? null : Math.max(0,win.from),win.to == null ? null : Math.max(5,win.to)));
  if(item.kind === 'event'){
    if(!out.date) out.date = familyTodayKey();
    for(const key of Object.keys(item.changes)) out.changes[key] = Object.assign({},item.changes[key]);
    // Moved for the day by the screen, because a job runs late or someone is not free yet.
    if(item.deskDate) out.start = item.deskStart[item.deskDate];
    else for(const key of Object.keys(item.deskStart || {})) if(!out.changes[key] || out.changes[key].start == null) out.changes[key] = Object.assign({},out.changes[key],{start:item.deskStart[key]});
    for(const key of view.skip) out.changes[key] = Object.assign({},out.changes[key],{off:true});
  }
  return out;
}

// Writes only the parts that differ, so everything else I set on it stays.
function familyWriteHabit(h,want,late,wasNear){
  const now = familyFromHabit(h), differs = fields=>fields.some(field=>familyJson(now[field]) !== familyJson(want[field]));
  if(differs(['name'])) h.name = want.name;
  if(differs(['emoji'])) h.emoji = want.emoji;
  if(differs(['duration'])) h.durationMinutes = want.duration;
  const schedule = ['kind','repeat','date','until','days','ordinals','every'];
  if(want.kind === 'event'){
    if(differs(schedule.concat(['start','rule','changes']))){
      const prior = h.appointment && h.appointment.exceptions || {}, exceptions = {};
      for(const key of Object.keys(prior)){
        const rest = Object.assign({},prior[key]);
        delete rest.cancelled; delete rest.startMinute; delete rest.durationMinutes;
        if(Object.keys(rest).length) exceptions[key] = rest;
      }
      for(const key of Object.keys(want.changes)){
        const patch = want.changes[key], entry = exceptions[key] || (exceptions[key] = {});
        if(patch.off) entry.cancelled = true;
        if(patch.start != null) entry.startMinute = patch.start;
        if(patch.duration) entry.durationMinutes = patch.duration;
      }
      h.appointment = Object.assign({repeat:want.repeat,startDate:want.date,until:want.until,weekdays:want.days,ordinalWeekdays:want.ordinals,startMinute:want.start,exceptions},want.rule || {});
      Object.assign(h,{type:want.repeat === 'once' ? 'task' : 'keepup',repeatMode:'routine',target:want.repeat === 'once' ? null : 1,breakable:false,autoMarkMinutes:null,
        weatherProfileMode:'none',weatherProfileId:null,earlyWindowDays:0,delayAllowanceDays:0,allowedTimeFixedStart:true,allowedTimeStart:want.start,allowedTimeEnd:null,
        allowedWeekdays:want.days,allowSharedDisplayCompletion:false,dueDate:null,eventTime:null});
    }
    return h;
  }
  const windowChanged = differs(['from','to']);
  if(differs(schedule) || (h.eventTime && windowChanged)){
    h.appointment = null;
    h.allowedTimeFixedStart = false;
    h.allowSharedDisplayCompletion = true;
    // Its date is the day it is for, not only a last day to have it done by.
    if(want.repeat === 'once') Object.assign(h,{type:'task',target:null,earlyWindowDays:0,flexibilityDays:0,dueDate:want.date ? familyKeyDate(want.date).getTime() : null,eventTime:null,allowedWeekdays:[],allowedOrdinalWeekdays:[]});
    else Object.assign(h,{type:'keepup',repeatMode:'routine',dueDate:null,eventTime:null,
      target:want.repeat === 'every' ? want.every : (want.repeat === 'monthly' ? 28 : (want.days.length === 1 ? 7 : 1)),
      allowedWeekdays:want.repeat === 'weekly' && want.days.length < 7 ? want.days : [],allowedOrdinalWeekdays:want.ordinals});
  }
  if(windowChanged || (want.near == null ? null : want.near) !== (wasNear == null ? null : wasNear)){
    // The planner only heeds hours with both ends.
    h.allowedTimeStart = want.from == null && want.to != null ? 0 : want.from; h.allowedTimeEnd = want.to == null && want.from != null ? FAMILY_OPEN_END : want.to;
    h.allowedTimeStartAnchor = null; h.allowedTimeEndAnchor = null;
    // Aim for shortly before the deadline, like the shared display does.
    if(want.near != null){ h.preferredTimeStart = want.near; h.preferredTimeEnd = Math.min(1439,want.near + want.duration + 15); return h; }
    h.preferredTimeStart = late && want.to != null ? Math.max(want.from || 0,want.to - want.duration - 30) : null;
    h.preferredTimeEnd = late && want.to != null ? want.to : null;
  }
  return h;
}

function familyLocalPlace(h,item){
  if(!item.place) return;
  const known = ((typeof sortSettings !== 'undefined' && sortSettings || {}).locations || []).find(l=>l && String(l.name || '').trim().toLowerCase() === item.place.toLowerCase());
  if(known){ h.locationIds = [known.id]; h.anywhereAllowed = false; }
}

// ---- done or not ------------------------------------------------------------------------

function familyLocalDone(h,key,once){
  if(!h) return 0;
  if(h.type === 'task') return isTaskDone(h) ? (h.lastLog || latestActualLog(h.logs) || 0) : 0;
  if(once) return latestActualLog(h.logs) || 0;
  let at = 0;
  for(const ts of actualLogs(h.logs)) if(familyDayKey(ts) === key && ts > at) at = ts;
  if(at && h.breakable && !completedOnDay(h,at)) return 0;
  return at;
}
function familySetLocalDone(h,key,mark,once){
  const kept = normalizeLogs(h.logs).filter(log=>isPlanLog(log) || !(once || h.type === 'task' || familyDayKey(logTime(log)) === key));
  if(mark && mark.done){
    const who = familyState().members.find(m=>m.id === mark.by), me = familyMe();
    // Another device's clock may run ahead; a time to come would read as a plan.
    kept.push(makeActualLog(Math.min(mark.done,Date.now()),{source:'shared_display',note:who && me && who.id !== me.id ? `done by ${who.name}` : ''}));
  }
  h.logs = normalizeLogs(kept);
  h.lastLog = latestActualLog(h.logs);
}

// One tick, two places. Whichever side moved since we last looked wins.
function familySyncTick(h,id,key,state,once){
  const bridge = familyBridge(), slot = `${id}|${key}`, mark = state.marks[slot], there = mark && mark.done || 0, here = familyLocalDone(h,key,once), known = bridge.done[slot] || 0;
  if(!there && !here && !known) return false;
  if(Boolean(there) !== Boolean(known)){
    if(there) bridge.done[slot] = there; else delete bridge.done[slot];
    if(Boolean(here) === Boolean(there)) return false;
    familySetLocalDone(h,key,mark,once);
    return true;
  }
  if(Boolean(here) !== Boolean(known)){
    if(here) bridge.done[slot] = here; else delete bridge.done[slot];
    const me = familyMe();
    void familyMark(id,key,{done:here || null,by:here && me ? me.id : ''});
  }
  return false;
}
// "Not today", said on the screen: the same as skipping it here.
function familySyncSkip(h,slot,mark){
  const bridge = familyBridge(), there = mark && !mark.done && mark.skip || '', known = bridge.skip[slot] || '';
  if(there === known) return;
  if(there) bridge.skip[slot] = there; else delete bridge.skip[slot];
  h.snoozedDates = (h.snoozedDates || []).filter(key=>key !== known).concat(there && (h.snoozedDates || []).indexOf(there) < 0 ? [there] : []);
}
function familyTickKeys(item,today){
  if(item.repeat === 'once') return [item.date];
  return Array.from({length:7},(_,n)=>familyAddDays(today,-n));
}

// ---- family to phone --------------------------------------------------------------------

function familyIsMine(item,memberId){
  if(item.kind === 'job') return item.doers.length ? familyForAnyone(item) || item.doers.indexOf(memberId) >= 0 : familyIncludes(item,memberId);
  return familyIncludes(item,memberId) || item.doers.indexOf(memberId) >= 0 || familyForAnyone(item);
}

function familyApplySoon(delay = 50){
  if(_familyApplyTimer) clearTimeout(_familyApplyTimer);
  _familyApplyTimer = setTimeout(()=>{ _familyApplyTimer = null; familyApply(); },delay);
}
// An open editor points at a row of the list; wait until it is closed.
function familyEditorOpen(){
  return Boolean(document.querySelector('#detail-sheet.open,#add-sheet.open,#bulk-add-sheet.open,#bulk-edit-sheet.open'));
}

// Times the screen settled between people hold like a time I planned by hand:
// the rest of my day moves around them. One I moved or removed myself stays so.
function familySyncSlots(slots,find){
  const bridge = familyBridge();
  for(const slot of new Set(Object.keys(bridge.at).concat(Object.keys(slots)))){
    const want = slots[slot], known = bridge.at[slot], ts = want ? want.ts : 0;
    if(known && known.ts === ts && known.hid === want.hid) continue;
    const old = known && find(known.hid);
    if(old) old.logs = (old.logs || []).filter(log=>!(planTimed(log) && logTime(log) === known.ts));
    delete bridge.at[slot];
    if(!want) continue;
    bridge.at[slot] = want;
    const h = find(want.hid), key = familyDayKey(ts);
    if(!timedPlanLogForDay(h,key)) h.logs = normalizeLogs((h.logs || []).concat(makePlanLog(ts,{timed:true})));
  }
}

function familyApply(){
  if(!familyBridgeOn()) return false;
  if(familyEditorOpen()){ familyApplySoon(1500); return false; }
  const state = familyState(), me = familyMe();
  if(!me) return false;
  const bridge = familyBridge(), today = familyTodayKey(), ctx = familyContext(state,Date.now()), byId = familyIndex(state.items);
  const data = load(), drop = new Set(), before = familyJson(data);
  const find = hid=>data.find(h=>h.hid === hid);
  const park = hid=>{
    const h = find(hid);
    if(h && h.logs && h.logs.length) bridge.parked[hid] = h;
    drop.add(hid);
  };
  const blank = hid=>{
    const back = bridge.parked[hid];
    delete bridge.parked[hid];
    return back || {hid,name:'',type:'task',logs:[],createdAt:Date.now(),anywhereAllowed:true};
  };
  _familyApplyDay = today;
  const slots = {};
  const hold = (h,item,key,mark)=>{
    if(item.kind !== 'job' || !item.deskAt || item.deskAt[key] == null || key < today || mark && (mark.done || mark.skip)) return;
    const win = familyWindow(item,key,byId,ctx,null);
    if(win.firm) slots[`${item.id}|${key}`] = {hid:h.hid,ts:familyMinuteTs(key,win.near)};
  };

  for(const item of state.items){
    const once = item.repeat === 'once', link = bridge.items[item.id];
    const date = familyDateOf(item), dates = once ? [date] : Array.from({length:FAMILY_HORIZON_DAYS},(_,n)=>familyAddDays(today,n));
    const occurs = once ? dates : dates.filter(key=>familyOccursOn(item,key,ctx));
    const markOf = key=>state.marks[`${item.id}|${key}`];
    const mine = occurs.filter(key=>familyConcerns(item,key,me.id,markOf(key)));
    const wanted = once ? mine.length > 0 : familyIsMine(item,me.id);
    const over = once && date && date < today && (item.kind === 'event' || (markOf(date) || {}).done);
    let h = link && find(link.hid);
    if(!wanted){
      if(h) park(link.hid);
      delete bridge.items[item.id];
    }else if(h || !over){
      if(!h){
        // Made on this phone and restored from a backup, or new here.
        const own = item.src && item.src.pid === familyStore().principalId ? item.src.hid : '';
        h = own && find(own);
        if(!h){ h = blank(own || `fam-${item.id}`); data.push(h); familyLocalPlace(h,item); }
      }
      const skip = once ? [] : occurs.filter(key=>mine.indexOf(key) < 0), oldSkip = link && link.skip || [];
      const ref = once ? (date || today) : (mine[0] || today);
      const win = item.kind === 'job' ? familyWindow(Object.assign({},item,{deskAt:null}),ref,byId,ctx,null) : null;
      familyWriteHabit(h,familyLocalShape(item,{ref,byId,ctx,skip}),win && win.late,link && link.near);
      if(item.kind === 'job' && !once){
        const cut = oldSkip.filter(key=>skip.indexOf(key) < 0);
        h.snoozedDates = (h.snoozedDates || []).filter(key=>cut.indexOf(key) < 0).concat(skip.filter(key=>(h.snoozedDates || []).indexOf(key) < 0));
        if(item.date > today) h.snoozedUntil = familyKeyDate(item.date).getTime();
        const last = ctx.lastDone(item);
        if(item.repeat === 'every' && last && !actualLogs(h.logs || []).length) h.logs = [makeActualLog(familyMinuteTs(last,12 * 60),{source:'shared_display'})];
        if(!link && last && item.repeat === 'every') bridge.done[`${item.id}|${last}`] = familyMinuteTs(last,12 * 60);
      }
      bridge.items[item.id] = {hid:h.hid,skip,...(win && win.near != null ? {near:win.near} : {})};
      // Something overdue is planned today.
      for(const key of mine) hold(h,item,once && key < today ? today : key,markOf(key));
      if(item.kind === 'job') for(const key of familyTickKeys(item,today)){ familySyncTick(h,item.id,key,state,once); familySyncSkip(h,`${item.id}|${key}`,markOf(key)); }
    }
    // Handed to me for one day only.
    if(item.kind === 'job' && !once && !wanted){
      for(const key of mine.filter(k=>k <= familyAddDays(today,7))){
        const slot = `${item.id}|${key}`, hid = `fam-${item.id}-${key.replace(/-/g,'')}`;
        let extra = find(hid);
        if(!extra){ extra = {hid,name:item.name,type:'task',logs:[],createdAt:Date.now(),anywhereAllowed:true}; data.push(extra); familyLocalPlace(extra,item); }
        const win = familyWindow(Object.assign({},item,{deskAt:null}),key,byId,ctx,null);
        hold(extra,item,key,markOf(key));
        familyWriteHabit(extra,Object.assign(familyLocalShape(item,{ref:key,byId,ctx,skip:[]}),{repeat:'once',date:key,days:[],ordinals:[],every:1}),win.late,extra.preferredTimeStart);
        bridge.extra[slot] = hid;
      }
    }
  }
  for(const slot of Object.keys(bridge.extra)){
    const at = slot.lastIndexOf('|'), id = slot.slice(0,at), key = slot.slice(at + 1), item = byId[id], h = find(bridge.extra[slot]);
    const still = item && h && key >= familyAddDays(today,-1) && familyOccursOn(item,key,Object.assign({},ctx,{today:key})) && familyConcerns(item,key,me.id,state.marks[slot]);
    if(still){ familySyncTick(h,id,key,state,true); familySyncSkip(h,slot,state.marks[slot]); continue; }
    if(h) drop.add(h.hid);
    delete bridge.extra[slot];
  }
  // Gone from the family: gone here, unless it is simply over.
  for(const id of Object.keys(bridge.items)){
    if(byId[id]) continue;
    const h = find(bridge.items[id].hid), date = h && familyFromHabit(h);
    if(h && !(date.repeat === 'once' && date.date && date.date < today)) park(h.hid);
    delete bridge.items[id];
  }
  familySyncSlots(slots,find);
  // Ticks someone made on the screen for my own things.
  const prefix = `p:${me.id}:`;
  for(const slot of Object.keys(state.marks)){
    const mark = state.marks[slot];
    if(String(mark.id).indexOf(prefix) !== 0 || mark.key < familyAddDays(today,-6)) continue;
    const h = find(mark.id.slice(prefix.length)), known = bridge.done[slot] || 0;
    if(h && h.allowSharedDisplayCompletion !== false && h.showOnSharedDisplay !== false) familySyncSkip(h,slot,mark);
    if(!h || h.allowSharedDisplayCompletion === false || h.showOnSharedDisplay === false || Boolean(mark.done) === Boolean(known)) continue;
    if(mark.done) bridge.done[slot] = mark.done; else delete bridge.done[slot];
    if(Boolean(familyLocalDone(h,mark.key,h.type === 'task')) !== Boolean(mark.done)) familySetLocalDone(h,mark.key,mark,h.type === 'task');
  }
  const oldest = familyAddDays(today,-FAMILY_MARK_KEEP_DAYS);
  for(const slots of [bridge.done,bridge.skip]) for(const slot of Object.keys(slots)){ const key = slot.slice(slot.lastIndexOf('|') + 1); if(key && key < oldest) delete slots[slot]; }
  const parked = Object.keys(bridge.parked);
  for(const hid of parked.slice(0,Math.max(0,parked.length - 40))) delete bridge.parked[hid];

  const next = drop.size ? data.filter(h=>!drop.has(h.hid)) : data, changed = drop.size > 0 || familyJson(next) !== before;
  if(changed){
    _familyApplying = true;
    try{ save(next); }finally{ _familyApplying = false; }
  }
  familyRemember(changed ? load() : next);
  saveFamilyBridge();
  if(changed && typeof render === 'function') render();
  return changed;
}

// What each linked item looks like now, so a later edit here stands out.
function familyRemember(data){
  const bridge = familyBridge();
  for(const id of Object.keys(bridge.items)){
    const link = bridge.items[id], h = data.find(x=>x.hid === link.hid);
    if(h) link.d = familyFromHabit(h);
  }
}

// ---- phone to family ---------------------------------------------------------------------

function familyFindRid(type,id){
  const found = familyRecords(type).find(r=>r.data.id === id);
  return found && found.rid;
}
async function familyPutItem(item){
  const clean = familyNormalizeItem(Object.assign({},item,{edited:Date.now()}));
  familyPut(familyFindRid('item',clean.id) || await familyRecordId(`item|${clean.id}`),'item',clean);
  return clean;
}
function familyDeleteItem(id){
  const rid = familyFindRid('item',id);
  if(rid) familyRemove(rid);
}

// Called after every save on this phone.
function familyNoteItems(next){
  if(typeof familySelfSoon === 'function') familySelfSoon();
  if(_familyApplying || !familyBridgeOn()) return;
  const bridge = familyBridge(), ids = Object.keys(bridge.items);
  const state = familyState(), byId = familyIndex(state.items), today = familyTodayKey();
  let touched = false;
  const missing = ids.filter(id=>!next.some(h=>h.hid === bridge.items[id].hid));
  // Clearing or restoring a whole list is not the same as deleting family items.
  if(missing.length > 3){ familyApplySoon(500); return; }
  for(const id of ids){
    const link = bridge.items[id], h = next.find(x=>x.hid === link.hid), item = byId[id];
    if(!h){
      if(item){ bridge.gone[link.hid] = {item,link,at:Date.now()}; familyDeleteItem(id); }
      delete bridge.items[id];
      touched = true;
      continue;
    }
    if(!item || !link.d) continue;
    const now = familyFromHabit(h), patch = {}, times = familyRuleTimes(h);
    for(const field of FAMILY_FIELDS){
      if(field !== 'times' && familyJson(now[field]) !== familyJson(link.d[field])) patch[field] = now[field];
    }
    const keys = new Set(Object.keys(now.changes).concat(Object.keys(link.d.changes)));
    let changes = null;
    for(const key of keys){
      if(familyJson(now.changes[key]) === familyJson(link.d.changes[key])) continue;
      changes = changes || Object.assign({},item.changes);
      if(now.changes[key]) changes[key] = now.changes[key]; else delete changes[key];
    }
    if(changes) patch.changes = changes;
    // Drop days long past instead of carrying them for ever.
    if(patch.changes) for(const key of Object.keys(patch.changes)) if(key < familyAddDays(today,-30)) delete patch.changes[key];
    if(Object.keys(patch).length){
      if('rule' in patch || 'start' in patch) patch.times = times;
      // Someone chose the day or the time themselves: no more looking for one.
      if(item.by && ('date' in patch || 'start' in patch)) Object.assign(patch,{by:'',date:now.date,start:now.start});
      link.d = now;
      void familyPutItem(Object.assign({},item,patch));
      touched = true;
    }
    if(item.kind === 'job') for(const key of familyTickKeys(item,today)) familySyncTick(h,id,key,state,item.repeat === 'once');
  }
  for(const slot of Object.keys(bridge.extra)){
    const at = slot.lastIndexOf('|'), h = next.find(x=>x.hid === bridge.extra[slot]);
    if(h) familySyncTick(h,slot.slice(0,at),slot.slice(at + 1),state,true);
  }
  // Undo of a delete brings the family item back as well.
  for(const hid of Object.keys(bridge.gone)){
    const past = bridge.gone[hid];
    if(next.some(h=>h.hid === hid)){
      bridge.items[past.item.id] = past.link;
      void familyPutItem(past.item);
      delete bridge.gone[hid];
      touched = true;
    }else if(Date.now() - past.at > 15 * 60 * 1000) delete bridge.gone[hid];
  }
  saveFamilyBridge();
  if(touched) familyNotify('local');
}

// Shares one of my items, or adds a new one that may not be mine at all.
async function familyShareHabit(h,fields){
  const id = shareRandomHex(6), me = familyStore().principalId;
  const item = await familyPutItem(Object.assign(familyFromHabit(h),{t:'item',id,times:familyRuleTimes(h),src:{pid:me,hid:h.hid}},
    {place:((typeof sortSettings !== 'undefined' && sortSettings || {}).locations || []).filter(l=>(h.locationIds || []).indexOf(l.id) >= 0).map(l=>l.name)[0] || '',last:h.lastLog && h.type !== 'task' ? familyDayKey(h.lastLog) : ''},fields));
  const bridge = familyBridge();
  bridge.items[id] = {hid:h.hid,skip:[],d:familyFromHabit(h)};
  saveFamilyBridge();
  familyApplySoon();
  return item;
}

// What each person shows of their own, to put something before or after it.
function familyOwnOf(state){
  return state.members.map(member=>{
    const plan = state.plans[member.id];
    return {member,items:!plan || !member.pid ? [] : (plan.defs || []).concat(plan.open || []).filter(d=>d.id && !state.items.some(i=>i.src && i.src.pid === member.pid && i.src.hid === d.id))};
  }).filter(own=>own.items.length);
}
// One person's own thing becomes a family item that is still theirs to do. Their
// phone finds it again by the note of where it came from.
async function familyAdopt(memberId,hid){
  const own = familyOwnOf(familyState()).find(o=>o.member.id === memberId), def = own && own.items.find(d=>d.id === hid);
  if(!def) return null;
  return familyPutItem(Object.assign({},def,{id:shareRandomHex(6),src:{pid:own.member.pid,hid},who:def.kind === 'event' ? [memberId] : [],doers:def.kind === 'event' ? [] : [memberId]}));
}

// ---- my plan, for the screen -----------------------------------------------------------------

function familySleepRow(row){
  return /sleep|\bbed\b|night/i.test(String(row.label || '')) || (row.end - row.start) >= 5 * 3600000 && (new Date(row.start).getHours() >= 20 || new Date(row.start).getHours() < 4);
}
// When this person cannot be somewhere else, for fitting shared things around
// it: [start, end, how]. 0 asleep, 1 a set time, 2 planned but could move.
// Only times, never what they are for.
function familyBusy(data,settings,week,count){
  const out = {}, today = familyTodayKey(), bridge = familyBridge(), shared = new Set(Object.values(bridge.extra).concat(Object.values(bridge.items).map(link=>link.hid)));
  for(let n = 0;n < count;n++){
    const key = familyAddDays(today,n), base = familyKeyDate(key).getTime(), slots = [];
    const add = (start,end,how)=>{
      const from = Math.max(0,Math.round((start - base) / 60000)), to = Math.min(1440,Math.round((end - base) / 60000));
      if(to > from) slots.push([from,to,how]);
    };
    for(const row of agendaBlockedIntervals(key,settings,base,dayEndOf(base))) add(row.start,row.end,familySleepRow(row) ? 0 : 1);
    for(const event of collectScheduledAgendaEvents(data,key,settings)){
      if(!event.h || shared.has(event.h.hid)) continue;
      add(event.eventTime,event.end || event.eventTime + scheduledEventDuration(event) * 60000,1);
    }
    const day = (week && week.days || []).find(d=>familyDayKey(d.dayBase) === key);
    for(const row of day && day.timeline || []) if(row.kind === 'fill' && row.start && row.end && (familyRowHabit(row,data) || {}).breakable) add(row.start,row.end,2);
    slots.sort((a,b)=>a[0] - b[0] || a[1] - b[1]);
    const joined = [];
    for(const slot of slots){
      const last = joined[joined.length - 1];
      if(last && last[2] === slot[2] && slot[0] <= last[1]) last[1] = Math.max(last[1],slot[1]); else joined.push(slot);
    }
    if(joined.length) out[key] = joined;
  }
  return out;
}
// A day as home shows it, plus the busy times home left out. Trips are not shared.
function familyPlanRows(day,settings){
  const timeline = Array.isArray(day && day.timeline) ? day.timeline : [];
  const rows = (typeof homeDaySequence === 'function' ? homeDaySequence(day,settings || {}) : timeline).filter(row=>row && row.kind !== 'travel');
  const span = row=>`${Number(row.start)}|${Number(row.end)}`, seen = new Set(rows.filter(row=>row.kind === 'blocked').map(span));
  for(const row of timeline){
    if(!row || row.kind !== 'blocked' || seen.has(span(row))) continue;
    rows.push(row);
    seen.add(span(row));
  }
  return rows.sort((a,b)=>(a.start || 0) - (b.start || 0) || (a.kind === 'blocked' ? 0 : 1) - (b.kind === 'blocked' ? 0 : 1));
}
function familyRowHabit(row,data){
  const hid = row && row.h && row.h.hid;
  return hid && data.find(item=>item && item.hid === hid) || (row && row.i != null && data[row.i]) || (row && row.h) || null;
}
// How far each thing still to do today can move along with the clock before the
// day has to be planned again, and the way to it (familySlide). Work that can be
// split may lose up to a quarter of an hour first. {row key: [till, lead, give]}
const familyRowKey = row=>`${row.i}|${row.start}`;
const FAMILY_GIVE = 15;
// Until when this may last where it is planned, going by its own hours, the
// place's and the blocked times. The planner's dropAt is for warnings: it holds
// everything else still, while here all that follows moves along. null: ask dropAt.
function familyOpenUntil(row,day,settings,blocked){
  const h = row.h, base = day.dayBase;
  if(!h || timedPlanLogForDay(h,familyDayKey(base)) || (h.type === 'task' && h.eventTime != null)) return null;
  const loc = row.locationId ? normalizeLocationRegistry(settings.locations).find(l=>l.id === row.locationId) : null;
  if(row.locationId && !loc) return null;
  const open = loc ? effectiveLocationWindow(h,loc,new Date(base).getDay(),base).map(w=>({start:dayClock(base,w.start),end:dayClock(base,w.end)})) : fillDayWindows(h,base) || [{start:base,end:dayEndOf(base)}];
  const now = open.find(w=>w.start <= row.start && w.end >= row.end);
  if(!now) return null;
  return Math.floor((blocked.reduce((end,b)=>b.start >= row.end ? Math.min(end,b.start) : end,now.end) - base) / 60000);
}
function familyReach(day){
  const settings = typeof sortSettings !== 'undefined' && sortSettings || loadSortSettings(), blocked = agendaBlockedIntervals(familyDayKey(day.dayBase),settings,day.dayBase,dayEndOf(day.dayBase));
  const rows = (Array.isArray(day.timeline) ? day.timeline : []).filter(row=>row && row.start && row.end).slice().sort((a,b)=>a.start - b.start || a.end - b.end), out = {};
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null, minutes = ms=>Math.ceil(ms / 60000);
  let limit = 1440, way = 0, after = null;
  for(const row of rows.reverse()){
    const start = Math.floor((row.start - day.dayBase) / 60000), length = minutes(row.end - row.start);
    if(row.kind === 'travel'){ limit -= length; way += length; continue; }
    if(after) after[1] = way;
    way = 0; after = null;
    if(row.kind === 'fill' && !row.hard && !agendaRowHasFixedStart(row) && !(doing && row.h && doing.hid === row.h.hid && isDoingNowActive(doing))){
      const give = row.h && row.h.breakable ? Math.max(0,Math.min(FAMILY_GIVE,length - clampMinChunk(row.h.minChunkMinutes))) : 0;
      let last = limit - length + give;
      const until = familyOpenUntil(row,day,settings,blocked);
      if(until != null) last = Math.min(last,until - length + give);
      else if(Number.isFinite(row.dropAt)) last = Math.min(last,Math.floor((row.dropAt - 1 - day.dayBase) / 60000));
      limit = Math.max(start,last);
      after = out[familyRowKey(row)] = give ? [limit,0,give] : [limit,0];
    }else if(row.kind === 'fill' || row.kind === 'scheduled' || row.kind === 'blocked'){
      if(row.kind !== 'blocked') out[familyRowKey(row)] = [-1,0];
      limit = Math.min(limit,start);
    }
  }
  if(after) after[1] = way;
  return out;
}
// The plan with everything the planner needs to carry on from it, for the
// screen only. Items are named, since their places in the list may change.
function familyTrail(week,data,at){
  const lean = rows=>(rows || []).map(row=>{ const out = Object.assign({},row,{hid:data[row.i] && data[row.i].hid || ''}); delete out.h; return out; });
  const later = {};
  (week.days || []).forEach((day,n)=>{ for(const row of day.timeline || []) if(row.kind === 'fill' && data[row.i]){
    const hid = data[row.i].hid;
    if(n < FAMILY_DAYS) later[hid] = ''; else if(later[hid] == null) later[hid] = familyDayKey(day.dayBase);
  } });
  for(const hid of Object.keys(later)) if(!later[hid]) delete later[hid];
  return {at,later,days:(week.days || []).slice(0,FAMILY_DAYS).map(day=>({dayBase:day.dayBase,plannedAt:day.plannedAt,usedMinutes:day.usedMinutes,remainingMinutes:day.remainingMinutes,
    travelSeconds:day.travelSeconds || 0,timeline:lean(day.timeline),agendaItems:lean(day.agendaItems).map(item=>({i:item.i,hid:item.hid,scarcity:item.scarcity}))}))};
}
function familyBuildPlan(week,data){
  const bridge = familyBridge(), days = {}, fam = {}, settings = typeof loadSortSettings === 'function' ? loadSortSettings() : {}, round = minute=>Math.max(0,Math.min(1435,Math.round(minute / 5) * 5)), today = familyTodayKey();
  const items = {}, state = familyState(), byId = familyIndex(state.items);
  for(const id of Object.keys(bridge.items)) items[bridge.items[id].hid] = id;
  const extras = {};
  for(const slot of Object.keys(bridge.extra)) extras[bridge.extra[slot]] = slot;
  for(const day of (week.days || []).slice(0,FAMILY_DAYS)){
    const key = familyDayKey(day.dayBase), cells = days[key] = [], seen = {}, reach = key === today ? familyReach(day) : {};
    const minuteIn = ts=>Math.round((ts - day.dayBase) / 60000);
    for(const row of familyPlanRows(day,settings)){
      if(!row.start || !row.end) continue;
      const start = round(minuteIn(row.start)), end = Math.max(start + 5,Math.min(1440,Math.round(minuteIn(row.end) / 5) * 5));
      if(row.kind === 'blocked'){
        if(bridge.share && !familySleepRow(row)) cells.push(['busy',`b${cells.length}`,familyText(row.label || 'Busy',40),'',start,end,0,'']);
        continue;
      }
      const h = familyRowHabit(row,data);
      if(!h) continue;
      // To the minute, as on the phone's own list.
      const from = Math.max(0,Math.min(1435,minuteIn(row.start))), to = Math.max(from + 1,Math.min(1440,minuteIn(row.end))), till = reach[familyRowKey(row)] || [];
      const slot = extras[h.hid] || (items[h.hid] && byId[items[h.hid]] ? `${items[h.hid]}|${byId[items[h.hid]].repeat === 'once' ? byId[items[h.hid]].date : key}` : '');
      if(slot){
        const item = byId[slot.split('|')[0]];
        if(!fam[slot] && item && slot.slice(slot.lastIndexOf('|') + 1) <= key) fam[slot] = [from,to,familyEditedAt(item,byId)].concat(till.slice(0,2));
        continue;
      }
      if(!bridge.share) continue;
      // Not shown, but it takes its time in between the others.
      if(h.showOnSharedDisplay === false){ if(till.length && !isEventItem(h) && !completedOnDay(h,day.dayBase)) cells.push(['gap',`g${cells.length}`,'','',from,to,0,'',...till]); continue; }
      const event = isEventItem(h), canDone = !event && h.type !== 'zero' && h.allowSharedDisplayCompletion !== false;
      const id = seen[h.hid] ? `${h.hid}~${seen[h.hid]}` : h.hid;
      seen[h.hid] = (seen[h.hid] || 0) + 1;
      cells.push([event ? 'event' : 'job',id,familyText(h.name,60),h.emoji || '',from,to,(completedOnDay(h,day.dayBase) ? 1 : 0) | (canDone && id === h.hid ? 2 : 0) | (h.type === 'task' && !event ? 4 : 0),''].concat(event ? [] : till));
    }
    // What I already did today stays on the list, ticked.
    if(bridge.share && key === familyTodayKey()) for(const h of data){
      if(seen[h.hid] || items[h.hid] || extras[h.hid] || h.showOnSharedDisplay === false || h.type === 'zero' || h.type === 'reduce' || isEventItem(h)) continue;
      const at = actualLogs(h.logs).filter(ts=>familyDayKey(ts) === key).pop();
      if(!at || !completedOnDay(h,day.dayBase)) continue;
      const end = round(familyMinuteOf(at));
      cells.push(['job',h.hid,familyText(h.name,60),h.emoji || '',Math.max(0,end - Math.min(60,h.durationMinutes || 15)),Math.max(5,end),1 | (h.allowSharedDisplayCompletion !== false ? 2 : 0),'']);
    }
  }
  const defs = !bridge.share ? [] : data.filter(h=>!items[h.hid] && !extras[h.hid] && h.showOnSharedDisplay !== false && (h.appointment || (h.type === 'keepup' && h.repeatMode !== 'opportunity'))
    && !(h.appointment && h.appointment.repeat === 'once' && h.appointment.startDate < familyTodayKey())).slice(0,80)
    .map(h=>Object.assign(familyFromHabit(h),{t:'item',id:h.hid,times:familyRuleTimes(h),last:h.lastLog ? familyDayKey(h.lastLog) : ''}));
  // Things still to do once, so somebody can put theirs before or after mine.
  const open = !bridge.share ? [] : data.filter(h=>h.type === 'task' && !h.appointment && !isTaskDone(h) && !items[h.hid] && !extras[h.hid] && h.showOnSharedDisplay !== false).slice(0,60)
    .map(h=>Object.assign(familyFromHabit(h),{t:'item',id:h.hid}));
  const me = familyMe();
  return {t:'plan',at:Date.now(),days,fam,defs,open,busy:familyBusy(data,settings,week,FAMILY_DAYS),seen:familyStore().seen || 0,desk:me ? familyDeskFor(state,me.id) : ''};
}

function scheduleFamilyPlan(week){
  if(!familyBridgeOn() || !familyMe() || !week || !Array.isArray(week.days) || !week.days.length) return;
  if(_familyPlanTimer) clearTimeout(_familyPlanTimer);
  _familyPlanDue = true;
  _familyPlanTimer = setTimeout(()=>{ _familyPlanTimer = null; void familyPublishPlan(week).finally(familyPlanSettled); },1500);
}
// Whether home is still working out the plan for the list as it is now.
function familyPlanPending(){
  if(document.hidden || !familyBridge().share || typeof homePlannerDirtyKey !== 'function' || typeof _optimizerHomeReadyDirtyKey === 'undefined') return false;
  return _familyPlanDue || !_homeRenderedWeek || _optimizerHomeReadyDirtyKey !== homePlannerDirtyKey(load());
}
// The plan stayed the same, or is on its way: what waited for it can go too.
function familyPlanSettled(){
  _familyPlanDue = false;
  if(!_familyHeldSince || familyPlanPending()) return;
  _familyPlanNews = true;
  familySyncSoon();
}
// Everybody's screen moves things along with the clock too, so a plan that only
// did that is no news.
function familyShownSame(sent,plan,keys,now){
  const nothing = ()=>false, times = (p,key)=>{
    const slid = familySlid(p,key,now,nothing), out = {};
    for(const c of p.days[key] || []) if(c[0] !== 'gap') out[c[0] === 'busy' ? `busy ${c[2]} ${c[4]}` : c[1]] = slid[c[1]] ? slid[c[1]].at : c[4];
    for(const slot of Object.keys(p.fam)) if(slot.slice(slot.lastIndexOf('|') + 1) <= key) out[slot] = slid[slot] ? slid[slot].at : p.fam[slot][0];
    return out;
  };
  return keys.every(key=>{
    const a = times(sent,key), b = times(plan,key), ids = Object.keys(a);
    return ids.length === Object.keys(b).length && ids.every(id=>Math.abs(a[id] - b[id]) <= 2);
  });
}
async function familyPublishPlan(week){
  if(!familyBridgeOn() || !familyMe()) return false;
  const bridge = familyBridge(), plan = familyBuildPlan(week,load());
  // What is planned and done matters at once; times drifting by a few minutes can wait.
  // A screen plans for me when mine has not seen its latest news, so say it has.
  const sent = familyRecords('plan').find(r=>r.scope === 'plan' && r.writer === familyStore().principalId);
  // The screen tells my plans apart by this number, so no two are alike.
  if(sent && sent.data.at === plan.at) plan.at += 1;
  // Sent while the app was closed, or not the one this phone remembers sending.
  const other = Boolean(sent) && bridge.planOf !== sent.data.at, stale = Boolean(sent) && (other || !familyPlanIsCurrent(sent.data,familyMe(),familyState()));
  // Somebody else's agenda hangs on when these are done.
  const waited = familyState().items.filter(i=>i.before).map(i=>Object.keys(plan.fam).filter(slot=>slot.indexOf(`${i.id}|`) === 0).sort().slice(0,3).map(slot=>Math.ceil(plan.fam[slot][1] / 15)));
  const firm = familyJson([Object.keys(plan.days),Object.values(plan.days).map(cells=>cells.filter(c=>c[0] !== 'gap').map(c=>[c[1],c[2],c[6],c[8] === -1]).sort()),Object.keys(plan.fam).sort(),waited,plan.defs,plan.open,familyState().items.map(i=>i.edited),familyPlanOrder(plan,familyTodayKey())]);
  // Times further off are sent along with the next real change. So are busy
  // times: the screen has my list, or they moved because something above did.
  const soon = [familyTodayKey(),familyAddDays(familyTodayKey(),1)];
  const exact = familyJson([soon.map(key=>plan.days[key]),Object.keys(plan.fam).filter(slot=>soon.indexOf(slot.slice(slot.lastIndexOf('|') + 1)) >= 0).sort().map(slot=>plan.fam[slot]),bridge.share ? 0 : plan.busy]);
  // The screen carried on alone and came to another order than this list has.
  const shown = familyState().plans[familyMe().id], differs = Boolean(shown && shown.over) && familyPlanOrder(shown,familyTodayKey()) !== familyPlanOrder(plan,familyTodayKey());
  const moved = Boolean(sent && sent.data) && familyShownSame(sent.data,plan,soon,Date.now());
  const wait = bridge.planAt + FAMILY_PLAN_EVERY_MS - Date.now();
  if(!stale && !differs && firm === bridge.planFirm && dayStart(bridge.planAt) === dayStart(Date.now()) && (exact === bridge.planSig || wait > 0 || moved)){
    if(exact !== bridge.planSig && !moved && !_familyPlanTimer) _familyPlanTimer = setTimeout(()=>{
      _familyPlanTimer = null;
      const latest = typeof weekSnapshotForExport === 'function' ? weekSnapshotForExport() : null;
      if(latest) void familyPublishPlan(latest);
    },Math.max(5000,wait));
    return false;
  }
  if(stale || differs || firm !== bridge.planFirm) _familyPlanNews = true;
  Object.assign(bridge,{planFirm:firm,planSig:exact,planAt:Date.now(),planOf:plan.at,trail:bridge.share ? familyTrail(week,load(),plan.at) : null});
  saveFamilyBridge();
  familyPut(await familyRecordId(`plan|${familyStore().principalId}`),'plan',plan);
  return true;
}
function familySetShare(on){
  const bridge = familyBridge();
  bridge.share = Boolean(on);
  bridge.planFirm = '';
  saveFamilyBridge();
  if(typeof familySelfSoon === 'function') familySelfSoon();
  const week = typeof weekSnapshotForExport === 'function' ? weekSnapshotForExport() : null;
  if(week) void familyPublishPlan(week);
}

// ---- starting a family, letting others in -----------------------------------------------------

async function familyPutMember(member){
  const clean = familyNormalizeMember(member);
  familyPut(familyFindRid('member',clean.id) || await familyRecordId(`member|${clean.id}`),'item',clean);
  return clean;
}
function familyNewMember(name,extra){
  const members = familyState().members, used = members.map(m=>m.color);
  return Object.assign({t:'member',id:shareRandomHex(5),name,emoji:'',color:FAMILY_COLORS.find(c=>used.indexOf(c) < 0) || FAMILY_COLORS[members.length % FAMILY_COLORS.length],pid:'',order:members.length + 1},extra);
}
async function familyCreate(name){
  const id = shareRandomHex(16), principalId = shareRandomHex(16), credential = shareRandomHex(32);
  await shareFetch('/v1/families',{method:'POST',timeoutMs:FAMILY_TIMEOUT_MS,body:{id,principalId,credential}});
  _family = {v:1,id,key:shareRandomHex(32),credential,principalId,role:'member',seq:0,records:{},outbox:{},devices:[],last:{},joinedAt:Date.now()};
  familySave();
  await familyPutMember(familyNewMember(name,{pid:principalId}));
  await familyPutHome();
  familyNotify('joined');
}
// Rounded to about a kilometre: enough for the weather, not for an address.
async function familyPutHome(){
  const s = typeof sortSettings !== 'undefined' && sortSettings || {};
  const lat = s.homeCityLat, lon = s.homeCityLng;
  if(!Number.isFinite(lat) || !Number.isFinite(lon)) return;
  const home = {lat:Math.round(lat * 100) / 100,lon:Math.round(lon * 100) / 100,units:typeof weatherEffectiveTempUnit === 'function' && weatherEffectiveTempUnit(s) === 'f' ? 'us' : 'metric'};
  const info = familyState().info || {};
  if(familyJson(info.home) === familyJson(home)) return;
  familyPut(await familyRecordId('info'),'item',Object.assign({t:'info'},info,{home}));
}
async function familyApprove(pairing,code,role,person){
  const f = familyStore();
  const transfer = await shareAgendaPairEncrypt(f.key,f.id,pairing.pairingId,pairing.displayPublicKey);
  await shareFetch(`/v1/agenda-pairings/${pairing.pairingId}/approve`,{method:'POST',credential:f.credential,timeoutMs:FAMILY_TIMEOUT_MS,body:{
    feedId:f.id,confirmationCode:shareNormalizeAgendaPairCode(code),protocolVersion:AGENDA_PAIR_PROTOCOL_VERSION,transfer,familyRole:role
  }});
  if(role === 'member') await familyPutMember(Object.assign({},person,{pid:pairing.pairingId}));
  scheduleFamilySync(300);
}
async function familyRemoveDevice(deviceId){
  const f = familyStore();
  await shareFetch(`/v1/families/${f.id}/devices/${deviceId}`,{method:'DELETE',credential:f.credential,timeoutMs:FAMILY_TIMEOUT_MS})
    .catch(error=>{ if(!(error && [404,410].indexOf(error.status) >= 0)) throw error; });
  const person = familyState().members.find(m=>m.pid === deviceId);
  if(person) await familyPutMember(Object.assign({},person,{pid:''}));
  f.devices = (f.devices || []).filter(d=>d.id !== deviceId);
  familySave();
  scheduleFamilySync(100);
}
// Finished one-off things leave the family calendar after a month.
function familyClean(){
  const oldest = familyAddDays(familyTodayKey(),-30), marks = familyState().marks;
  for(const r of familyRecords('item')){
    const item = familyNormalizeItem(r.data), mark = marks[`${item.id}|${item.date}`];
    if(item.repeat === 'once' ? (item.date && (item.by || item.date) < oldest && (item.kind === 'event' || mark && mark.done)) : item.until && item.until < oldest) familyRemove(r.rid);
  }
}
// Everything stays on this phone; it just stops being shared.
function familyBridgeForget(){
  _familyBridge = null;
  try{ localStorage.removeItem(FAMILY_BRIDGE_KEY); }catch(_){ }
}

function startFamilyBridge(){
  if(globalThis.TingsNative && (globalThis.TingsNative.sharingEnabled === false || globalThis.TingsNative.isHeadless)) return;
  onFamilyChange(reason=>{
    if(reason === 'removed' || reason === 'left'){ familyBridgeForget(); return; }
    if(reason === 'data' || reason === 'joined') familyApplySoon();
    if(typeof familySelfSoon === 'function') familySelfSoon();
  });
  const beat = opened=>{
    if(document.hidden || !familyBridgeOn()) return;
    if(_familyApplyDay !== familyTodayKey()){ familyApplySoon(); familyClean(); void familyPutHome(); }
    if(familyCheckDue(Date.now(),opened)) scheduleFamilySync(0);
    else if(opened) familySyncSoon();
  };
  setInterval(()=>beat(false),60 * 1000);
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) beat(true); });
  window.addEventListener('online',()=>{ if(familyBridgeOn()) familySyncSoon(true); });
  setTimeout(()=>beat(true),1200);
}
if(typeof document !== 'undefined') document.addEventListener('DOMContentLoaded',startFamilyBridge);
