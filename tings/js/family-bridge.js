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
const FAMILY_FIELDS = ['name','emoji','duration','kind','repeat','date','until','days','ordinals','every','start','rule','times','from','to','only','hours','pref','weather','place'];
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
  return _familyBridge = Object.assign({items:{},extra:{},done:{},skip:{},at:{},gone:{},parked:{},ties:{},share:false,planSig:'',planAt:0},saved || {});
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

// Hours that go with the sun or a prayer, as a rule another phone can follow. One
// tied to something else on my own list stays here.
const FAMILY_TIME_PARTS = ['','Anchor','OffsetMin','DayOffset','Combine','Anchor2','OffsetMin2','FixedMin2','DayOffset2'];
function familyTimeRule(h,fields,anchored){
  const out = {}, anchors = fields.reduce((all,f)=>all.concat(h[`${f}Anchor`],h[`${f}Anchor2`]),[]).filter(Boolean);
  // Plain hours are said as from and to, unless they are exact or too wide for that.
  const exact = anchored && h.allowedTimeFixedStart === true, from = h[fields[0]], to = h[fields[1]], wide = anchored && from != null && to != null && to - from >= FAMILY_WIDE_WINDOW && !(from === 0 && to >= FAMILY_OPEN_END - 1);
  if(anchored && !exact && !wide && !fields.some(f=>h[`${f}Anchor`]) || anchors.indexOf('habit') >= 0) return null;
  if(exact) out.allowedTimeFixedStart = true;
  for(const f of fields) for(const part of FAMILY_TIME_PARTS) if(h[f + part] != null && (h[f + part] || part === '')) out[f + part] = h[f + part];
  return Object.keys(out).length ? out : null;
}
function familyPutRule(h,fields,rule){
  for(const f of fields) for(const part of FAMILY_TIME_PARTS) h[f + part] = rule && rule[f + part] != null ? rule[f + part] : (/Offset/.test(part) ? 0 : null);
  if(fields === FAMILY_HOURS) h.allowedTimeFixedStart = Boolean(rule && rule.allowedTimeFixedStart);
}
const FAMILY_HOURS = ['allowedTimeStart','allowedTimeEnd'], FAMILY_PREF = ['preferredTimeStart','preferredTimeEnd'];
function familyWeatherOf(h){
  if(typeof weatherProfileById !== 'function' || h.weatherProfileMode === 'none') return null;
  const settings = typeof sortSettings !== 'undefined' && sortSettings || loadSortSettings(), place = (h.locationIds || []).length === 1 && (settings.locations || []).find(l=>l.id === h.locationIds[0]);
  const id = h.weatherProfileMode === 'profile' ? h.weatherProfileId : place && place.weatherProfileId, found = id && weatherProfileById(id,settings);
  return found ? {name:found.name,rules:JSON.parse(JSON.stringify(found.rules))} : null;
}
// The rule as one of my own: the one I have, or a copy.
function familyKeepWeather(h,want,id){
  if(!want){ h.weatherProfileMode = 'inherit'; h.weatherProfileId = null; return; }
  const settings = typeof sortSettings !== 'undefined' && sortSettings || loadSortSettings(), mine = normalizeWeatherProfiles(settings.weatherProfiles), rules = familyJson(want.rules);
  let found = mine.find(p=>p.name === want.name && familyJson(p.rules) === rules);
  if(!found){
    found = {id:`fam-${id}`,name:want.name || 'Shared',rules:want.rules};
    const next = normalizeWeatherProfiles(mine.filter(p=>p.id !== found.id).concat(found));
    if(!next.some(p=>p.id === found.id)) return;   // no room for another
    saveSortSettings(Object.assign({},settings,{weatherProfiles:next}));
  }
  h.weatherProfileMode = 'profile'; h.weatherProfileId = found.id;
}

// The rest of how and where it is done, for the other phones: split into parts, how
// much it matters, kinds of places, and its own times for certain days and places.
// Places go by name, since each phone has its own list. Tags, reminders, colour and
// history stay mine.
const FAMILY_MORE = {breakable:false,minChunkMinutes:null,minGapMinutes:null,priority:null,repeatMode:'routine',conditionTrigger:null,conditionRadiusM:null,locationTypes:[]};
const familyPlaces = ()=>((typeof sortSettings !== 'undefined' && sortSettings || loadSortSettings()).locations || []).filter(Boolean);
const familyPlaceName = id=>(familyPlaces().find(l=>l.id === id) || {}).name || '';
const familyPlaceId = name=>(name && familyPlaces().find(l=>String(l.name || '').trim().toLowerCase() === name.trim().toLowerCase()) || {}).id || null;
function familyMoreOf(h){
  const out = {}, plain = familyMorePlain();
  for(const field of Object.keys(FAMILY_MORE)) if(h[field] != null && familyJson(h[field]) !== familyJson(plain[field])) out[field] = h[field];
  if(!out.breakable){ delete out.minChunkMinutes; delete out.minGapMinutes; }
  if(!out.repeatMode){ delete out.conditionTrigger; delete out.conditionRadiusM; }
  const options = normalizeHabitScheduleOptions(h.scheduleOptions);
  if(options.length) out.options = options.map(o=>{ const row = Object.assign({},o,{place:familyPlaceName(o.locationId)}); for(const f of ['locationId','weatherProfileMode','weatherProfileId','pref']) delete row[f]; return row; });
  const places = (h.locationIds || []).map(familyPlaceName).filter(Boolean);
  if(places.length > 1 || places.length && h.anywhereAllowed) out.places = {names:places,anywhere:Boolean(h.anywhereAllowed)};
  return Object.keys(out).length ? out : null;
}
let _familyMorePlain = null;
function familyMorePlain(){
  if(!_familyMorePlain){ const h = normalize([{name:'x',type:'keepup',target:2}])[0]; _familyMorePlain = {}; for(const field of Object.keys(FAMILY_MORE)) _familyMorePlain[field] = h[field]; }
  return _familyMorePlain;
}
function familyPutMore(h,want,place){
  const now = familyMoreOf(h) || {}, next = want || {}, plain = familyMorePlain(), same = field=>familyJson(now[field]) === familyJson(next[field]);
  for(const field of Object.keys(FAMILY_MORE)) if(!same(field)) h[field] = next[field] == null ? plain[field] : next[field];
  if(!same('options')) h.scheduleOptions = normalizeHabitScheduleOptions((next.options || []).map(o=>{
    const mine = (h.scheduleOptions || []).find(x=>x.id === o.id) || {}, row = Object.assign({},o,{locationId:o.place ? familyPlaceId(o.place) || mine.locationId || null : null,weatherProfileMode:mine.weatherProfileMode || 'inherit',weatherProfileId:mine.weatherProfileId || null,pref:mine.pref});
    delete row.place;
    return row;
  }));
  if(!same('places') && next.places){
    const ids = next.places.names.map(familyPlaceId).filter(Boolean);
    // None of them is a place I have: then not where it was either.
    h.locationIds = ids; h.anywhereAllowed = next.places.anywhere || !ids.length;
  }else if(!same('places')){
    const id = familyPlaceId(place);
    h.locationIds = id ? [id] : []; h.anywhereAllowed = !id;
  }
}

function familyFromHabit(h){
  const out = {name:familyText(h.name,FAMILY_NAME_MAX),emoji:h.emoji || '',duration:Number(h.durationMinutes) || 30,
    kind:'job',repeat:'once',date:'',until:'',days:[],ordinals:[],every:1,start:null,rule:null,times:null,from:null,to:null,changes:{},only:null,hours:null,pref:null,weather:null,more:null};
  if(!h.appointment) out.place = (h.locationIds || []).map(familyPlaceName).filter(Boolean)[0] || '';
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
      return Object.assign(out,{weather:familyWeatherOf(h),more:familyMoreOf(h)});
    }
    out.date = h.dueDate ? familyDayKey(h.dueDate) : '';
  }else{
    const target = Number(h.target) || 1, days = h.allowedWeekdays || [], dates = h.allowedMonthDays || [];
    if((h.allowedOrdinalWeekdays || []).length){ out.repeat = 'monthly'; out.ordinals = h.allowedOrdinalWeekdays; }
    else if(dates.length && target <= 31){ out.repeat = 'monthly'; out.only = familyOnly({w:days,m:dates}); }
    else if(target <= 1 || (days.length === 1 && target <= 7)){ out.repeat = 'weekly'; out.days = days.length ? days.slice() : [0,1,2,3,4,5,6]; }
    else{ out.repeat = 'every'; out.every = Math.max(1,Math.round(target)); out.only = familyOnly({w:days,m:dates}); }
  }
  const from = h.allowedTimeStartAnchor || (h.allowedTimeStart === 0 && h.allowedTimeEnd) ? null : h.allowedTimeStart, to = h.allowedTimeEndAnchor || (h.allowedTimeStart && h.allowedTimeEnd === FAMILY_OPEN_END) ? null : h.allowedTimeEnd;
  const exact = h.allowedTimeFixedStart === true && from != null;
  Object.assign(out,exact ? {from,to:Math.min(1439,from + out.duration)} : familyTidyWindow(from,to),{hours:familyTimeRule(h,FAMILY_HOURS,true),pref:familyTimeRule(h,FAMILY_PREF,false),weather:familyWeatherOf(h),more:familyMoreOf(h)});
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

// The same for hours: {froms, tos}, minutes by day.
function familyHourTimes(h){
  const froms = {}, tos = {};
  const exact = h && h.allowedTimeFixedStart === true;
  if(h && !h.appointment && h.type !== 'zero' && familyTimeRule(h,FAMILY_HOURS,true)) for(let n = 0;n < 90;n++){
    const key = familyAddDays(familyTodayKey(),n), base = familyKeyDate(key).getTime(), read = f=>h[`${f}Anchor`] ? resolveHabitTimeField(h,f,base) : null, from = read(FAMILY_HOURS[0]), to = read(FAMILY_HOURS[1]);
    if(from != null) froms[key] = Math.max(0,Math.min(1435,Math.ceil(from / 5) * 5));
    if(exact){ if(froms[key] != null) tos[key] = Math.min(1439,froms[key] + (Number(h.durationMinutes) || 30)); }
    else if(to != null) tos[key] = to <= (from == null ? h.allowedTimeStart || 0 : from) ? 1439 : Math.min(1439,Math.floor(to / 5) * 5);
  }
  return {froms,tos};
}

// ---- the family's item, said the ordinary way -------------------------------------

// Without the time it was given for a day: that is a plan, not one of its rules.
function familyUnsettled(item){
  const changes = {};
  for(const key of Object.keys(item.changes)){ changes[key] = Object.assign({},item.changes[key]); if(item.kind === 'job') delete changes[key].start; }
  return Object.assign({},item,{deskAt:null,changes});
}
function familyLocalShape(item,view){
  // A time the screen settled becomes a plan for that day (familySyncSlots), so
  // the rules of the item itself stay as they were.
  const ref = view.ref, win = item.kind === 'job' ? familyWindow(familyUnsettled(item),ref,view.byId,view.ctx,null) : {from:null,to:null};
  const out = {name:item.name,emoji:item.emoji,duration:item.duration,kind:item.kind,repeat:item.repeat,date:item.repeat === 'once' || item.kind === 'event' ? familyDateOf(item) : '',
    until:item.kind === 'event' ? item.until : '',days:item.repeat === 'weekly' ? item.days : [],ordinals:item.repeat === 'monthly' ? item.ordinals : [],
    every:item.repeat === 'every' ? item.every : 1,place:item.place,start:item.kind === 'event' ? item.start : null,rule:item.rule || null,times:null,from:null,to:null,changes:{},only:item.kind === 'job' && item.repeat !== 'once' && item.repeat !== 'weekly' && item.only || null};
  // Something else it has to come before or after decides the hours for now.
  // Unless all it says is "in time for the rest of the day", and it has hours of its own
  // or I keep that order on my own list anyway. Its own times for certain days always count.
  const order = familyBridge().order || {}, near = Object.keys(view.byId).filter(id=>view.byId[id].before === item.id).map(id=>`${id}>${item.id}`).concat(item.before && view.byId[item.before] ? `${item.id}>${item.before}` : []);
  // Kept on my own list as long as both are on it.
  const links = familyBridge().items, me = familyMe(), here = id=>Boolean(links[id]) && (!me || view.byId[id].repeat === 'once' || familyIsMine(view.byId[id],me.id));
  const mine = pair=>order[pair] !== undefined && pair.split('>').every(id=>view.byId[id] && here(id));
  const own = near.length > 0 && near.every(mine) || win.after == null && win.near == null && (item.more && item.more.options || view.options || win.open && (item.hours || item.from != null || mine(`${item.id}>${item.before}`))) || view.fixed;
  // What is done together has its time from the display, which saw to all that.
  // So has what somebody else's work goes by, from the next day it is still to do.
  const days = Array.from({length:FAMILY_DAYS},(_,n)=>familyAddDays(view.ctx.today,n)).filter(key=>familyOccursOn(item,key,view.ctx) && !(familyMarkOf(familyState(),item.id,key) || {}).done);
  const settled = item.kind === 'job' && (familyTogether(item,view.members) ? days.some(key=>familyAtOn(item,key) != null) : days.length > 0 && familyAtOn(item,days[0]) != null);
  const tied = !own && !settled && (win.chained || win.after != null || win.near != null);
  out.near = settled || view.fixed || win.near == null ? null : win.near;
  if(item.kind === 'job'){
    if(item.hours !== undefined) out.hours = tied ? null : item.hours;
    if(item.pref !== undefined && !tied && !win.late) out.pref = item.pref;
    if(item.weather !== undefined) out.weather = item.weather;
    if(item.more !== undefined || item.weather !== undefined) out.more = item.more || null;
  }
  // Wide or not, a deadline is a deadline.
  const from = win.from == null ? null : Math.max(0,win.from), to = win.to == null ? null : Math.max(5,win.to), none = from != null && to != null && to <= from;
  Object.assign(out,out.hours || own || settled ? familyTidyWindow(item.from,item.to) : {from:none ? null : from,to:none ? null : to});
  out.waits = Boolean(tied);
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
function familyWriteHabit(h,want,late,wasNear,id){
  const now = familyFromHabit(h), differs = fields=>fields.some(field=>familyJson(now[field]) !== familyJson(want[field]));
  if(differs(['name'])) h.name = want.name;
  if(differs(['emoji'])) h.emoji = want.emoji;
  if(differs(['duration'])) h.durationMinutes = want.duration;
  const schedule = ['kind','repeat','date','until','days','ordinals','every','only'];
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
  if(want.weather !== undefined && differs(['weather'])) familyKeepWeather(h,want.weather,id);
  const hoursChanged = want.hours !== undefined && differs(['hours']);
  if(hoursChanged) familyPutRule(h,FAMILY_HOURS,want.hours);
  if(want.more !== undefined && differs(['more'])) familyPutMore(h,want.more,want.place);
  const windowChanged = !want.hours && (hoursChanged || differs(['from','to']));
  if(differs(schedule) || (h.eventTime && windowChanged)){
    h.appointment = null;
    if(!want.hours) h.allowedTimeFixedStart = false;
    h.allowSharedDisplayCompletion = true;
    // Its date is the day it is for, not only a last day to have it done by.
    if(want.repeat === 'once') Object.assign(h,{type:'task',target:null,earlyWindowDays:0,flexibilityDays:0,dueDate:want.date ? familyKeyDate(want.date).getTime() : null,eventTime:null,allowedWeekdays:[],allowedOrdinalWeekdays:[],allowedMonthDays:[]});
    else Object.assign(h,{type:'keepup',repeatMode:want.more && want.more.repeatMode || 'routine',dueDate:null,eventTime:null,
      target:want.repeat === 'every' ? want.every : (want.repeat === 'monthly' ? 28 : (want.days.length === 1 ? 7 : 1)),
      allowedWeekdays:want.repeat === 'weekly' && want.days.length < 7 ? want.days : want.only ? want.only.w : [],allowedOrdinalWeekdays:want.ordinals,allowedMonthDays:want.only ? want.only.m : []});
  }
  if(windowChanged || (want.near == null ? null : want.near) !== (wasNear == null ? null : wasNear)){
    // The planner only heeds hours with both ends.
    if(!want.hours){ h.allowedTimeFixedStart = false; h.allowedTimeStart = want.from == null && want.to != null ? 0 : want.from; h.allowedTimeEnd = want.to == null && want.from != null ? FAMILY_OPEN_END : want.to;
      h.allowedTimeStartAnchor = null; h.allowedTimeEndAnchor = null; }
    // Aim for shortly before the deadline, like the shared display does.
    familyPutRule(h,FAMILY_PREF,null);
    if(want.near != null){ h.preferredTimeStart = want.near; h.preferredTimeEnd = Math.min(1439,want.near + want.duration + 15); return h; }
    h.preferredTimeStart = late && want.to != null ? Math.max(want.from || 0,want.to - want.duration - 30) : null;
    h.preferredTimeEnd = late && want.to != null ? want.to : null;
  }
  if(want.pref !== undefined && familyJson(familyTimeRule(h,FAMILY_PREF,false)) !== familyJson(want.pref)) familyPutRule(h,FAMILY_PREF,want.pref);
  return h;
}

// While something waits for somebody else its hours are not its own: those are kept
// as I set them, down to the last detail, and come back when it no longer waits.
// Returns them while it does.
const FAMILY_TIME_FIELD = /^(allowed|preferred)Time/;
// The days I set a time for myself, as changes to the family's item.
function familyPins(h,item){
  const out = {}, today = familyTodayKey();
  if(item.kind !== 'job') return out;
  for(let n = 0;n < 7;n++){
    const day = familyDateOf(item), key = item.repeat === 'once' ? (day < today ? today : day) : familyAddDays(today,n), log = timedPlanLogForDay(h,key);
    if(log && !log.held && !familyLocalDone(h,key,item.repeat === 'once')) out[key] = Object.assign({},item.changes && item.changes[key],{start:Math.min(1435,familyMinuteOf(logTime(log)))});
    if(item.repeat === 'once') break;
  }
  return out;
}
// Does somebody else's work go by when this is done, or this by theirs?
function familyOthers(item,state){
  const me = familyMe();
  return Boolean(me) && state.items.some(i=>i.id !== item.id && (i.before === item.id || item.before === i.id) && (!familyIsMine(i,me.id) || i.doers.some(id=>id !== me.id)));
}
const familyHoursSaid = x=>familyJson([x.from,x.to,x.hours || null]);
function familyOwnHours(h,own){
  for(const field of Object.keys(h)) if(FAMILY_TIME_FIELD.test(field)) delete h[field];
  Object.assign(h,JSON.parse(familyJson(own.fields)));
}
function familyHoursWhile(h,item,shape,own){
  if(item.kind !== 'job') return null;
  const said = familyHoursSaid;
  // Somebody set other hours meanwhile: those are its own now.
  if(own && own.said !== said(item)) own = null;
  if(!shape.waits){
    if(own) familyOwnHours(h,own);
    // Tied to something on my own list, which the others cannot be told: it stays so.
    if(FAMILY_HOURS.some(f=>h[`${f}Anchor`] === 'habit' || h[`${f}Anchor2`] === 'habit') && said(familyFromHabit(h)) === said(item)) Object.assign(shape,{from:item.from,to:item.to});
    return null;
  }
  if(own || said(familyFromHabit(h)) !== said(item)) return own;
  const fields = {};
  for(const field of Object.keys(h)) if(FAMILY_TIME_FIELD.test(field)) fields[field] = h[field];
  return {said:said(item),fields:JSON.parse(familyJson(fields))};
}

// Hours I set while it waits: that end of its own hours is new, the other stays.
function familyOwnEdited(h,own,patch){
  const ends = [];
  if('from' in patch || 'hours' in patch) ends.push('allowedTimeStart','allowedTimeFixedStart');
  if('to' in patch || 'hours' in patch) ends.push('allowedTimeEnd');
  if('pref' in patch) ends.push('preferredTime');
  for(const field of Object.keys(h)) if(ends.some(end=>field.indexOf(end) === 0)) own.fields[field] = h[field];
  const as = Object.assign({},h);
  familyOwnHours(as,own);
  own.said = familyHoursSaid(familyFromHabit(as));
  return as;
}

function familyLocalPlace(h,item){
  if(!item.place) return;
  const known = familyPlaceId(item.place);
  if(known){ h.locationIds = [known]; h.anywhereAllowed = false; }
}

// Moved to another place since I last looked. A place I do not have is no reason to
// stay where it was.
function familyMovePlace(h,item,was){
  const same = (a,b)=>String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(), ids = h.locationIds || [], now = ids.map(familyPlaceName)[0] || '';
  if(was === undefined || same(was,item.place) || item.more && item.more.places || ids.length > 1 || same(now,item.place)) return;
  const known = familyPlaceId(item.place);
  if(known){ h.locationIds = [known]; h.anywhereAllowed = false; }
  else if(same(now,was)){ h.locationIds = []; h.anywhereAllowed = true; }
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
    // Still there, unless a backup without it was put back.
    const kept = known && known.ts === ts && known.hid === want.hid && find(want.hid);
    if(kept && (known.off || timedPlanLogForDay(kept,familyDayKey(ts)))) continue;
    const old = known && find(known.hid);
    if(old) old.logs = (old.logs || []).filter(log=>!(planTimed(log) && logTime(log) === known.ts));
    delete bridge.at[slot];
    if(!want) continue;
    bridge.at[slot] = want;
    const h = find(want.hid), key = familyDayKey(ts);
    if(!timedPlanLogForDay(h,key)) h.logs = normalizeLogs((h.logs || []).concat(makePlanLog(ts,{timed:true,held:true})));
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
    const h = find(hid), was = Object.values(bridge.items).find(l=>l.hid === hid && l.own);
    if(h && was) familyOwnHours(h,was.own);
    // One put back from a backup is older than what I kept.
    if(h && !bridge.parked[hid] && (h.logs && h.logs.length || String(hid).indexOf('fam-') !== 0)) bridge.parked[hid] = h;
    // What I keep before or after it, for when it is mine again: the list forgets.
    const links = data.reduce((all,x)=>all.concat((x.scheduleLinks || []).filter(l=>l.anchorHid === hid).map(l=>[x.hid,l])),[]).concat((h && h.scheduleLinks || []).map(l=>['',l]));
    if(links.length && !bridge.ties[hid]) bridge.ties[hid] = links;
    drop.add(hid);
  };
  const blank = hid=>{
    const back = bridge.parked[hid];
    delete bridge.parked[hid];
    return back || {hid,name:'',type:'task',logs:[],createdAt:Date.now(),anywhereAllowed:true};
  };
  // Everything back on the list first, then what belonged to it.
  const retie = ()=>{
    for(const hid of Object.keys(bridge.ties)){
      const back = find(hid);
      if(!back || drop.has(hid)) continue;
      for(const [from,link] of bridge.ties[hid]){
        const h = from ? find(from) : back;
        if(h && find(link.anchorHid) && !(h.scheduleLinks || []).some(l=>l.anchorHid === link.anchorHid && l.direction === link.direction)) h.scheduleLinks = (h.scheduleLinks || []).concat(link);
      }
      delete bridge.ties[hid];
    }
  };
  _familyApplyDay = today;
  const slots = {};
  const hold = (h,item,key,mark)=>{
    // Left out by me for that day: the others go ahead.
    if(item.kind !== 'job' || familyAtOn(item,key) == null || key < today || mark && (mark.done || mark.skip) || (h.snoozedDates || []).indexOf(key) >= 0) return;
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
    let h = link && find(link.hid), back;   // back: where it was done when it left my list
    if(item.ghost && !h){
      // A ghost is of something I have. It never makes anything.
      h = item.src && item.src.pid === familyStore().principalId && find(item.src.hid);
      if(!h){ delete bridge.items[item.id]; continue; }
    }
    if(!wanted){
      if(h && !item.ghost) park(link.hid); else if(h && link.own) familyOwnHours(h,link.own);
      delete bridge.items[item.id];
    }else if(h || !over){
      if(!h){
        // Made on this phone and restored from a backup, or new here.
        const own = item.src && item.src.pid === familyStore().principalId ? item.src.hid : '';
        h = own && find(own);
        if(!h){
          h = blank(own || `fam-${item.id}`); data.push(h);
          if(h.name) back = familyPlaceName((h.locationIds || [])[0]);
          familyLocalPlace(h,item);
        }
      }
      const skip = once ? [] : occurs.filter(key=>mine.indexOf(key) < 0), oldSkip = link && link.skip || [];
      const ref = once ? (date || today) : (mine[0] || today);
      const win = item.kind === 'job' ? familyWindow(familyUnsettled(item),ref,byId,ctx,null) : null;
      const shape = familyLocalShape(item,{ref,byId,ctx,skip,members:state.members,options:Boolean(item.ghost) && normalizeHabitScheduleOptions(h.scheduleOptions).length > 0,
        fixed:h.eventTime != null && !h.appointment});   // a set time does not wait for anything
      // The others do not get to know all of a ghost: here it stays what it is.
      // and only its hours follow, for as long as it waits.
      const own = familyHoursWhile(h,item,shape,link && link.own);
      if(item.ghost){
        const mine = familyFromHabit(h), hours = own ? {from:shape.from,to:shape.to,near:shape.near,hours:shape.hours} : {near:null};
        for(const field of Object.keys(shape)) if(field in mine) shape[field] = mine[field];
        Object.assign(shape,hours);
        delete shape.weather; delete shape.more; delete shape.pref;
      }
      familyWriteHabit(h,shape,win && win.late && (own || !item.ghost),own || !(link && link.own) ? link && link.near : null,item.id);
      if(item.kind === 'job' && !item.ghost && link) familyMovePlace(h,item,link.place);
      else if(back !== undefined && item.kind === 'job' && !item.ghost) familyMovePlace(h,item,back);
      if(item.kind === 'job' && !once){
        const cut = oldSkip.filter(key=>skip.indexOf(key) < 0);
        h.snoozedDates = (h.snoozedDates || []).filter(key=>cut.indexOf(key) < 0).concat(skip.filter(key=>(h.snoozedDates || []).indexOf(key) < 0));
        if(item.date > today) h.snoozedUntil = familyKeyDate(item.date).getTime();
        const last = ctx.lastDone(item);
        if(item.repeat === 'every' && last && !actualLogs(h.logs || []).length) h.logs = [makeActualLog(familyMinuteTs(last,12 * 60),{source:'shared_display'})];
        if(!link && last && item.repeat === 'every') bridge.done[`${item.id}|${last}`] = familyMinuteTs(last,12 * 60);
      }
      bridge.items[item.id] = {hid:h.hid,skip,place:item.place,...(shape.near != null ? {near:shape.near} : {}),...(own ? {own} : {}),...(item.ghost ? {ghost:familyTied(item,state.items) ? 1 : 2} : {})};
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
        const win = familyWindow(familyUnsettled(item),key,byId,ctx,null);
        hold(extra,item,key,markOf(key));
        familyWriteHabit(extra,Object.assign(familyLocalShape(item,{ref:key,byId,ctx,skip:[],members:state.members}),{repeat:'once',date:key,days:[],ordinals:[],every:1}),win.late,extra.preferredTimeStart,item.id);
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
    const {hid,own,ghost} = bridge.items[id], h = find(hid), date = h && familyFromHabit(h);
    if(h && own) familyOwnHours(h,own);
    if(h && !ghost && !(date.repeat === 'once' && date.date && date.date < today)) park(hid);
    delete bridge.items[id];
  }
  familySyncSlots(slots,find);
  retie();
  // Both on my list again, and the family has them in that order too: it is mine to keep.
  const orders = familyOrderOf(data.filter(h=>!drop.has(h.hid)),bridge.items), had = bridge.order || {};
  for(const pair of Object.keys(orders)){
    const [first,then] = pair.split('>');
    if(had[pair] === undefined && byId[first] && byId[first].before === then){ bridge.order = Object.assign({},bridge.order,{[pair]:orders[pair]}); familyApplySoon(); }
  }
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
  const ties = Object.keys(bridge.ties);
  for(const hid of ties.slice(0,Math.max(0,ties.length - 40))) delete bridge.ties[hid];
  const parked = Object.keys(bridge.parked);
  for(const hid of parked.slice(0,Math.max(0,parked.length - 40))) delete bridge.parked[hid];

  const next = drop.size ? data.filter(h=>!drop.has(h.hid)) : data, changed = drop.size > 0 || familyJson(next) !== before;
  if(changed){
    _familyApplying = true;
    try{ save(next); }finally{ _familyApplying = false; }
  }
  familyRemember(changed ? load() : next);
  familyFillIn(changed ? load() : next,state,today);
  saveFamilyBridge();
  if(changed && typeof render === 'function') render();
  void familyGhosts();
  familyPlanFollows();
  return changed;
}

// Something of mine is shared now, or no longer: my plan tells it the other way from
// then on, even when nothing on the list itself changed.
function familyPlanShares(){ return Object.keys(familyBridge().items).filter(id=>familyState().items.some(i=>i.id === id)).sort().join(); }
function familyPlanFollows(){
  const bridge = familyBridge(), week = bridge.planShares !== undefined && bridge.planShares !== familyPlanShares() && typeof weekSnapshotForExport === 'function' ? weekSnapshotForExport() : null;
  if(week) scheduleFamilyPlan(week);
}

// My phone knows the rules of what I shared and where the sun is: it adds what an
// item from before lacks, and more days when they run out.
function familyFillIn(data,state,today){
  if(typeof document === 'undefined' || typeof resolveHabitTimeField !== 'function') return;
  const bridge = familyBridge(), soon = familyAddDays(today,30);
  const fresh = bridge.filled !== today;
  bridge.filled = today;
  for(const item of state.items){
    if(!fresh && (item.kind !== 'job' || item.weather !== undefined)) continue;
    const link = bridge.items[item.id], h = link && item.src && item.src.pid === familyStore().principalId && data.find(x=>x.hid === link.hid);
    if(!h) continue;
    const now = familyFromHabit(h), patch = {}, ends = map=>{ const keys = Object.keys(map || {}).sort(); return keys.length > 0 && keys[keys.length - 1] < soon; };
    if(item.kind === 'job' && item.weather === undefined && (now.hours || now.pref || now.weather || now.only || now.more)) Object.assign(patch,{hours:now.hours,pref:now.pref,weather:now.weather,only:now.only,more:now.more},familyHourTimes(h));
    else if(now.hours && item.hours && (ends(item.froms) || ends(item.tos))) Object.assign(patch,familyHourTimes(h));
    else if(item.rule && ends(item.times)) patch.times = familyRuleTimes(h);
    if(Object.keys(patch).length) void familyPutItem(Object.assign({},item,patch));
  }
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
  const found = familyRecords(...(type === 'item' ? ['item','ghost'] : [type])).find(r=>r.data.id === id);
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
      if(field !== 'times' && field in link.d && familyJson(now[field]) !== familyJson(link.d[field])) patch[field] = now[field];
    }
    const as = link.own && ['from','to','hours','pref'].some(field=>field in patch) ? familyOwnEdited(h,link.own,patch) : h;
    if(as !== h){ const own = familyFromHabit(as); for(const field of ['from','to','hours']){ delete patch[field]; if(familyJson(own[field]) !== familyJson(item[field])) patch[field] = own[field]; } }
    const keys = new Set(Object.keys(now.changes).concat(Object.keys(link.d.changes)));
    let changes = null;
    for(const key of keys){
      if(familyJson(now.changes[key]) === familyJson(link.d.changes[key])) continue;
      changes = changes || Object.assign({},item.changes);
      if(now.changes[key]) changes[key] = now.changes[key]; else delete changes[key];
    }
    // Only the parts of the rest that I changed: another phone may not know all of my places.
    if('more' in link.d && familyJson(now.more) !== familyJson(link.d.more)){
      const a = now.more || {}, b = link.d.more || {}, more = Object.assign({},item.more);
      for(const f of new Set(Object.keys(a).concat(Object.keys(b)))) if(familyJson(a[f]) !== familyJson(b[f])){ if(a[f] === undefined) delete more[f]; else more[f] = a[f]; }
      patch.more = Object.keys(more).length ? more : null;
    }
    // Somewhere else now, and I knew only one of its places: it is there and nowhere else.
    const rest = patch.more === undefined ? item.more : patch.more;
    if('place' in patch && rest && rest.places && familyJson((now.more || {}).places) === familyJson((link.d.more || {}).places)){
      const more = Object.assign({},rest);
      delete more.places;
      patch.more = Object.keys(more).length ? more : null;
    }
    // A time I gave it by hand, or took off again, is everyone's when we do it together,
    // or when somebody else's work goes by it.
    const ours = familyTogether(item,state.members) || familyOthers(item,state);
    if(item.kind === 'job') for(let n = 0;n < 7;n++){
      // Something overdue has its time today.
      const day = familyDateOf(item), key = item.repeat === 'once' ? (day < today ? today : day) : familyAddDays(today,n), slot = `${id}|${key}`, log = timedPlanLogForDay(h,key), at = log ? logTime(log) : 0, was = bridge.at[slot] ? bridge.at[slot].ts : 0, on = changes || item.changes, pin = on[key] && on[key].start != null;
      if(at !== was && (ours || was || pin) && (at || pin) && !familyLocalDone(h,key,item.repeat === 'once')){
        const entry = Object.assign({},on[key]);
        if(at) entry.start = Math.min(1435,familyMinuteOf(at)); else delete entry.start;
        changes = Object.assign({},on,{[key]:entry});
        if(at) bridge.at[slot] = {hid:h.hid,ts:at}; else delete bridge.at[slot];
      }else if(was) bridge.at[slot].off = !at;   // taken off my day by me
      if(item.repeat === 'once') break;
    }
    if(changes) patch.changes = changes;
    if(item.ghost) for(const field of FAMILY_GHOST_KEEPS.concat(item.ghost === 2 ? ['name','emoji'] : [])) delete patch[field];
    // Drop days long past instead of carrying them for ever.
    if(patch.changes) for(const key of Object.keys(patch.changes)) if(key < familyAddDays(today,-30)) delete patch.changes[key];
    if(Object.keys(patch).length){
      if('rule' in patch || 'start' in patch) patch.times = times;
      if('hours' in patch) Object.assign(patch,familyHourTimes(as));
      // Someone chose the day or the time themselves: no more looking for one.
      if(item.by && ('date' in patch || 'start' in patch)) Object.assign(patch,{by:'',date:now.date,start:now.start});
      link.d = now;
      void familyPutItem(Object.assign({},item,patch));
      touched = true;
    }
    if(item.kind === 'job') for(const key of familyTickKeys(item,today)) familySyncTick(h,id,key,state,item.repeat === 'once');
  }
  if(familyNoteOrder(next,bridge)) touched = true;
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
  void familyGhosts();
}

// Which of the things we share I keep in order on my own list: "first>then", and
// whether straight after each other. The family's items follow what I change there.
function familyOrderOf(data,items){
  const ids = {}, out = {};
  for(const id of Object.keys(items)) ids[items[id].hid] = id;
  for(const h of data) if(ids[h.hid]) for(const link of normalizeScheduleLinks(h.scheduleLinks,h.hid)){
    const other = ids[link.anchorHid];
    if(other) out[link.direction === 'after' ? `${other}>${ids[h.hid]}` : `${ids[h.hid]}>${other}`] = link.adjacency === 'direct';
  }
  return out;
}
function familyNoteOrder(data,bridge){
  const now = familyOrderOf(data,bridge.items), was = bridge.order || {};
  let touched = false;
  if(familyJson(now) === familyJson(was)) return false;
  bridge.order = now;
  // What went first, so there is room for what came instead.
  const pairs = Array.from(new Set(Object.keys(was).concat(Object.keys(now)))).sort((a,b)=>(now[a] === undefined ? 0 : 1) - (now[b] === undefined ? 0 : 1));
  for(const pair of pairs){
    if(now[pair] === was[pair]) continue;
    // As it is by now: the same save may have changed more than the order.
    const items = familyState().items, byId = familyIndex(items), [first,then] = pair.split('>'), item = byId[first];
    if(!item || !byId[then]) continue;
    // One of them is on somebody else's list now: they are still in that order.
    if(now[pair] === undefined && !(bridge.items[first] && bridge.items[then])) continue;
    if(now[pair] === undefined ? item.before !== then : item.before === then ? item.right === now[pair] : byId[item.before] || familyLeadsTo(byId[then],first,items)) continue;
    void familyPutItem(Object.assign({},item,now[pair] === undefined ? {before:'',right:false} : {before:then,right:now[pair]}));
    touched = true;
  }
  return touched;
}

// ---- ghosts ----
// Something only on my list that comes before or after a shared thing is a ghost for
// everybody else: whose it is, when, and whether it is done, so every phone keeps the
// same order. It is changed and taken away from my list only, and my list never
// changes because of it, except to wait for what somebody else does first.
const FAMILY_GHOSTS = 20;
// Nobody else plans a ghost, so where and in what weather is not told.
const FAMILY_GHOST_KEEPS = ['more','weather','place','note'];
function familyTied(item,items){ return items.some(i=>i.id === item.before || i.before === item.id); }
// Mine alone, or done together: my phone and the screen know my whole list, nothing to tell.
function familyCrosses(item,me,state){
  if(item.ghost) return false;
  return !familyIsMine(item,me) || item.kind === 'job' && item.doers.some(id=>id !== me)
    || Object.values(state.marks).some(m=>m.id === item.id && m.doer && m.doer !== me && !m.done && m.key >= familyAddDays(familyTodayKey(),-1));
}
// Whether the others see the name of something that is only mine: all of it when I
// show my own plans, and phone calendar events I chose to show in any case.
function familyShows(h){ return h.showOnSharedDisplay !== false && (Boolean(familyBridge().share) || h.source === 'device'); }
function familyGhostSight(h){ return !familyShows(h) ? 2 : h.allowSharedDisplayCompletion === false ? 3 : 1; }
function familyGhostName(h,ghost){ return ghost === 2 ? {name:'something else',emoji:''} : {name:h.name,emoji:h.emoji || ''}; }
let _familyGhosting = false;
async function familyGhosts(){
  if(_familyGhosting || !familyBridgeOn() || !familyMe()) return;
  _familyGhosting = true;
  let touched = false;
  try{
    const bridge = familyBridge(), data = load(), pid = familyStore().principalId, me = familyMe().id;
    const now = ()=>familyState().items, one = id=>now().find(i=>i.id === id), of = hid=>data.find(h=>h.hid === hid);
    const ids = {}, extra = new Set(Object.values(bridge.extra));
    for(const id of Object.keys(bridge.items)) if(one(id)) ids[bridge.items[id].hid] = id;
    // Those I gave away are not on my list any more: what they were tied to is kept.
    const links = data.reduce((all,h)=>all.concat(normalizeScheduleLinks(h.scheduleLinks,h.hid).map(link=>[h.hid,link])),[]);
    for(const hid of Object.keys(bridge.ties)) if(!of(hid)){
      const item = now().find(i=>!i.ghost && (i.src && i.src.pid === pid && i.src.hid === hid || hid === `fam-${i.id}`));
      if(!item) continue;
      ids[hid] = item.id;
      for(const [from,link] of bridge.ties[hid]) for(const l of normalizeScheduleLinks([link],from || hid)) links.push([from || hid,l]);
    }
    const pairs = [];
    for(const [hid,link] of links){
      const [first,then] = link.direction === 'after' ? [link.anchorHid,hid] : [hid,link.anchorHid], shared = [first,then].filter(hid=>ids[hid] && !one(ids[hid]).ghost);
      const own = shared[0] === first ? then : first;
      if(shared.length === 1 && of(own) && !extra.has(first) && !extra.has(then) && familyCrosses(one(ids[shared[0]]),me,familyState())) pairs.push({first,then,right:link.adjacency === 'direct',hid:own,shared:one(ids[shared[0]])});
    }
    let count = now().filter(i=>i.ghost && i.src && i.src.pid === pid).length;
    for(const {first,then,right,hid,shared} of pairs){
      const h = of(hid), a = one(ids[first]);
      if(a && (one(a.before) || ids[then] && familyLeadsTo(one(ids[then]),a.id,now()))) continue;
      if(h.type === 'task' && isTaskDone(h) || shared.repeat === 'once' && (familyState().marks[`${shared.id}|${familyDateOf(shared)}`] || {}).done) continue;
      if(!ids[hid]){
        if(count >= FAMILY_GHOSTS) break;
        const id = shareRandomHex(6), ghost = familyGhostSight(h), item = Object.assign(familyFromHabit(h),{more:null,weather:null,place:'',note:''});
        await familyPutItem(Object.assign(item,{id,times:familyRuleTimes(h),...familyHourTimes(h),src:{pid,hid},last:h.lastLog && h.type !== 'task' ? familyDayKey(h.lastLog) : '',ghost,
          who:item.kind === 'event' ? [me] : [],doers:item.kind === 'event' ? [] : [me]},familyGhostName(h,ghost),{changes:Object.assign({},item.changes,familyPins(h,item))},hid === first ? {before:ids[then],right} : {}));
        if(!bridge.items[id]) bridge.items[id] = {hid,skip:[],d:familyFromHabit(h),ghost:1};
        ids[hid] = id; count += 1; touched = true;
      }
      const from = one(ids[first]);
      if(from && from.before !== ids[then]){ await familyPutItem(Object.assign({},from,{before:ids[then],right})); touched = true; }
    }
    if(touched) bridge.order = familyOrderOf(load(),bridge.items);
    for(const item of now().filter(i=>i.ghost && i.src && i.src.pid === pid)){
      const h = of(item.src.hid), link = bridge.items[item.id];
      const tied = now().filter(i=>i.id === item.before || i.before === item.id);
      if(tied.length && !tied.some(i=>familyCrosses(i,me,familyState()))){
        // Mine again, or done together now.
        for(const i of tied) if(i.before === item.id) await familyPutItem(Object.assign({},i,{before:'',right:false}));
        const again = one(item.id);
        if(again && again.before) await familyPutItem(Object.assign({},again,{before:'',right:false}));
        bridge.order = familyOrderOf(load(),bridge.items); touched = true;
      }
      if(!h || !familyTied(one(item.id),now())){
        // First back to its own hours (familyApply), then it goes.
        if(h && link && link.ghost !== 2){ familyApplySoon(); continue; }
        familyDeleteItem(item.id); delete bridge.items[item.id]; touched = true;
      }else if(familyGhostSight(h) !== item.ghost){
        await familyPutItem(Object.assign({},one(item.id),{ghost:familyGhostSight(h)},familyGhostName(h,familyGhostSight(h)))); touched = true;
      }
    }
    if(touched){ saveFamilyBridge(); familyPlanFollows(); }
  }finally{ _familyGhosting = false; }
  if(touched) familyNotify('local');
}

// Shares one of my items, or adds a new one that may not be mine at all.
async function familyShareHabit(h,fields){
  // Waiting for somebody just now: what is shared are its own hours, not those.
  const waits = Object.values(familyBridge().items).find(link=>link.hid === h.hid && link.own);
  if(waits){
    const data = load(), mine = data.find(x=>x.hid === h.hid);
    if(mine){
      familyOwnHours(mine,waits.own); delete waits.own;
      _familyApplying = true;
      try{ save(data); }finally{ _familyApplying = false; }
      h = load().find(x=>x.hid === h.hid);
    }
  }
  const known = familyState().items.find(i=>i.ghost && i.id === familyItemIdOf(h.hid)), id = known ? known.id : shareRandomHex(6), me = familyStore().principalId;
  const item = await familyPutItem(Object.assign(familyFromHabit(h),{t:'item',id,times:familyRuleTimes(h),...familyHourTimes(h),src:{pid:me,hid:h.hid}},
    {place:((typeof sortSettings !== 'undefined' && sortSettings || {}).locations || []).filter(l=>(h.locationIds || []).indexOf(l.id) >= 0).map(l=>l.name)[0] || '',last:h.lastLog && h.type !== 'task' ? familyDayKey(h.lastLog) : ''},known ? {before:known.before,right:known.right} : {},fields));
  const bridge = familyBridge();
  // News may have come in between, and it waits again already.
  const since = bridge.items[id];
  bridge.items[id] = {hid:h.hid,skip:[],place:item.place,d:familyFromHabit(h),...(since && since.own ? {own:since.own,d:since.d} : {})};
  // A time I had set for it already holds for everybody.
  const pins = familyPins(h,item);
  if(Object.keys(pins).length && (familyTogether(item,familyState().members) || familyOthers(item,familyState()))) await familyPutItem(Object.assign({},item,{changes:Object.assign({},item.changes,pins)}));
  familyNoteOrder(load(),bridge);
  saveFamilyBridge();
  // Before it may leave my list, and its order with it.
  await familyGhosts();
  familyApplySoon();
  return item;
}

// What each person shows of their own, to put something before or after it.
function familyOwnOf(state){
  return state.members.map(member=>{
    const plan = state.plans[member.id];
    return {member,items:!plan || !member.pid ? [] : (plan.defs || []).concat(plan.open || []).filter(d=>d.id && String(d.id).indexOf('device:') !== 0 && !state.items.some(i=>i.src && i.src.pid === member.pid && i.src.hid === d.id))};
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
      const from = Math.max(0,Math.round(dayMinute(base,start))), to = Math.min(1440,Math.round(dayMinute(base,end)));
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
  return Math.floor(dayMinute(base,blocked.reduce((end,b)=>b.start >= row.end ? Math.min(end,b.start) : end,now.end)));
}
function familyReach(day){
  const settings = typeof sortSettings !== 'undefined' && sortSettings || loadSortSettings(), blocked = agendaBlockedIntervals(familyDayKey(day.dayBase),settings,day.dayBase,dayEndOf(day.dayBase));
  const rows = (Array.isArray(day.timeline) ? day.timeline : []).filter(row=>row && row.start && row.end).slice().sort((a,b)=>a.start - b.start || a.end - b.end), out = {};
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null, minutes = ms=>Math.ceil(ms / 60000);
  let limit = 1440, way = 0, after = null;
  for(const row of rows.reverse()){
    const start = Math.floor(dayMinute(day.dayBase,row.start)), length = minutes(row.end - row.start);
    if(row.kind === 'travel'){ limit -= length; way += length; continue; }
    if(after) after[1] = way;
    way = 0; after = null;
    if(row.kind === 'fill' && !row.hard && !agendaRowHasFixedStart(row) && !(doing && row.h && doing.hid === row.h.hid && isDoingNowActive(doing))){
      const give = row.h && row.h.breakable ? Math.max(0,Math.min(FAMILY_GIVE,length - clampMinChunk(row.h.minChunkMinutes))) : 0;
      let last = limit - length + give;
      const until = familyOpenUntil(row,day,settings,blocked);
      if(until != null) last = Math.min(last,until - length + give);
      else if(Number.isFinite(row.dropAt)) last = Math.min(last,Math.floor(dayMinute(day.dayBase,row.dropAt - 1)));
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
    const minuteIn = ts=>Math.round(dayMinute(day.dayBase,ts));   // by the clock, also when it is changed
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
      if(!bridge.share && !familyShows(h)) continue;
      // Not shown, but it takes its time in between the others.
      if(h.showOnSharedDisplay === false){ if(till.length && !isEventItem(h) && !completedOnDay(h,day.dayBase)) cells.push(['gap',`g${cells.length}`,'','',from,to,0,'',...till]); continue; }
      const event = isEventItem(h), canDone = !event && h.type !== 'zero' && h.allowSharedDisplayCompletion !== false;
      const id = seen[h.hid] ? `${h.hid}~${seen[h.hid]}` : h.hid;
      seen[h.hid] = (seen[h.hid] || 0) + 1;
      cells.push([event ? 'event' : 'job',id,familyText(h.name,60),h.emoji || '',from,to,(completedOnDay(h,day.dayBase) ? 1 : 0) | (canDone && id === h.hid ? 2 : 0) | (h.type === 'task' && !event && h.source !== 'device' ? 4 : 0),''].concat(event ? [] : till));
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
  // The screen has these with my list; the others need no more than the days.
  const lean = d=>{ delete d.hours; delete d.pref; delete d.weather; delete d.more; delete d.place; return d; };
  const defs = !bridge.share ? [] : data.filter(h=>!items[h.hid] && !extras[h.hid] && h.showOnSharedDisplay !== false && (h.appointment || (h.type === 'keepup' && h.repeatMode !== 'opportunity'))
    && !(h.appointment && h.appointment.repeat === 'once' && h.appointment.startDate < familyTodayKey())).slice(0,80)
    .map(h=>Object.assign(lean(familyFromHabit(h)),{t:'item',id:h.hid,times:familyRuleTimes(h),last:h.lastLog ? familyDayKey(h.lastLog) : ''}));
  // Events from my phone calendar, for the days after the ones above.
  for(const h of data.filter(h=>h.source === 'device' && Number.isFinite(h.eventTime) && familyShows(h) && !items[h.hid] && !extras[h.hid] && familyDayKey(h.eventTime) >= today && !(typeof isCalendarIgnored === 'function' && isCalendarIgnored(h,settings)))
    .sort((a,b)=>a.eventTime - b.eventTime || (a.hid < b.hid ? -1 : 1)).slice(0,60))
    defs.push(Object.assign(lean(familyFromHabit(h)),{t:'item',id:h.hid,kind:'event',date:familyDayKey(h.eventTime),start:familyMinuteOf(h.eventTime),from:null,to:null}));
  // Things still to do once, so somebody can put theirs before or after mine.
  const open = !bridge.share ? [] : data.filter(h=>h.type === 'task' && h.source !== 'device' && !h.appointment && !isTaskDone(h) && !items[h.hid] && !extras[h.hid] && h.showOnSharedDisplay !== false).slice(0,60)
    .map(h=>Object.assign(lean(familyFromHabit(h)),{t:'item',id:h.hid}));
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
    // Left from an earlier day counts today, not again tomorrow.
    for(const slot of Object.keys(p.fam)){ const day = slot.slice(slot.lastIndexOf('|') + 1); if(day === key || day < key && key === familyDayKey(now)) out[slot] = slid[slot] ? slid[slot].at : p.fam[slot][0]; }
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
  const self = familyMe().id, theirs = id=>{ const then = familyState().items.find(i=>i.id === id); return Boolean(then) && !(then.kind === 'job' && then.doers.length === 1 && then.doers[0] === self); };
  const waited = familyState().items.filter(i=>theirs(i.before)).map(i=>Object.keys(plan.fam).filter(slot=>slot.indexOf(`${i.id}|`) === 0).sort().slice(0,3).map(slot=>Math.ceil(plan.fam[slot][1] / 15)));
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
  Object.assign(bridge,{planShares:familyPlanShares(),planFirm:firm,planSig:exact,planAt:Date.now(),planOf:plan.at,trail:bridge.share ? familyTrail(week,load(),plan.at) : null});
  saveFamilyBridge();
  familyPut(await familyRecordId(`plan|${familyStore().principalId}`),'plan',plan);
  return true;
}
function familySetShare(on){
  const bridge = familyBridge();
  bridge.share = Boolean(on);
  familyShowsChanged();
}
// What the others may see of mine is different now: tell them at once.
function familyShowsChanged(){
  familyBridge().planFirm = '';
  saveFamilyBridge();
  if(typeof familySelfSoon === 'function') familySelfSoon();
  void familyGhosts();   // they lose or get their names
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
  for(const r of familyRecords('item','ghost')){
    const item = familyNormalizeItem(r.data), mark = marks[`${item.id}|${item.date}`];
    if(item.repeat === 'once' ? (item.date && (item.by || item.date) < oldest && (item.kind === 'event' || mark && mark.done)) : item.until && item.until < oldest) familyRemove(r.rid);
  }
}
// A list put back from a backup is no news for the others: what we share stays as it
// is by now, done or not.
function familyRestore(write){
  let ok = false;
  _familyApplying = true;
  try{ ok = write(); }finally{ _familyApplying = false; }
  if(!ok || !familyBridgeOn()) return ok;
  const bridge = familyBridge(), today = familyTodayKey(), pid = familyStore().principalId, state = familyState();
  let data = load();
  bridge.done = {}; bridge.skip = {};
  // Something handed to me for a day that is not mine any more, and times the display
  // gave me then: those are what it says now.
  const extra = new Set(Object.values(bridge.extra)), ghosts = new Set(state.items.filter(i=>i.ghost && bridge.items[i.id]).map(i=>bridge.items[i.id].hid));
  const planned = new Set(Object.keys(bridge.at).filter(slot=>!ghosts.has(bridge.at[slot].hid)).map(slot=>`${bridge.at[slot].hid}|${slot.slice(slot.lastIndexOf('|') + 1)}`));
  bridge.at = {};
  data = data.filter(h=>!/^fam-.+-\d{8}$/.test(h.hid) || extra.has(h.hid));
  for(const h of data){ const logs = (h.logs || []).filter(log=>!(planTimed(log) && (log.held || planned.has(`${h.hid}|${familyDayKey(logTime(log))}`)))); if(logs.length !== (h.logs || []).length) h.logs = logs; }
  for(const item of state.items){
    // Given away since: it leaves my list again (familyApply).
    const hid = item.src && item.src.pid === pid ? item.src.hid : `fam-${item.id}`;
    if(!item.ghost && !bridge.items[item.id] && data.some(x=>x.hid === hid)) bridge.items[item.id] = {hid,skip:[]};
    const link = bridge.items[item.id], h = link && data.find(x=>x.hid === link.hid);
    if(link) delete link.own;   // the backup has its own hours
    if(h && !item.ghost && familyTogether(item,state.members)) h.logs = (h.logs || []).filter(log=>!(planTimed(log) && familyDayKey(logTime(log)) >= today));
    // Those only I have are told again the way they are now.
    if(item.ghost && item.src && item.src.pid === pid){ familyDeleteItem(item.id); delete bridge.items[item.id]; continue; }
    if(h && item.kind === 'job') for(const key of familyTickKeys(item,today)){ const at = familyLocalDone(h,key,item.repeat === 'once'); if(at) bridge.done[`${item.id}|${key}`] = at; }
    if(h) link.d = familyFromHabit(h);
  }
  _familyApplying = true;
  try{ save(data); }finally{ _familyApplying = false; }
  saveFamilyBridge();
  familyApplySoon();
  return ok;
}
// My list with everybody's own hours, for a backup or when I leave.
function familyOwnList(data){
  for(const link of Object.values(familyBridge().items)){ const h = link.own && data.find(x=>x.hid === link.hid); if(h) familyOwnHours(h,link.own); }
  return data;
}
// Everything stays on this phone; it just stops being shared.
function familyBridgeForget(){
  if(Object.values(familyBridge().items).some(link=>link.own)){
    _familyApplying = true;
    try{ save(familyOwnList(load())); }finally{ _familyApplying = false; }
  }
  _familyBridge = null;
  try{ localStorage.removeItem(FAMILY_BRIDGE_KEY); }catch(_){ }
  if(typeof forgetDeviceCalendarSharing === 'function') forgetDeviceCalendarSharing();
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
