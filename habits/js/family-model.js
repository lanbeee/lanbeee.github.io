// What a family day looks like. Pure functions shared by the phones and the
// small shared display, so both always agree. The screen may run on an old
// WebView (Chrome 83): no newer syntax, no libraries, nothing from the planner.
//
// A person ("member") may have a phone or not (a toddler). An item is an event
// (fixed time) or a job (someone gets it done). A job can have to be finished
// before another item. Each phone also publishes its own plan; its times are
// always preferred. A screen plans for people whose phone is away and settles
// what takes more than one person ("the desk", family-coordinate.js). This file
// puts it all together and fills in whatever nobody has planned.

const FAMILY_COLORS = ['#2f7d6b','#b5533c','#4a63b8','#a6741a','#8a4fa3','#2d7fa6','#a83f68','#5f7a2b'];
const FAMILY_NAME_MAX = 60;
const FAMILY_BEFORE_WINDOW = 180;      // a "before" job starts at most this long ahead
// Today, tomorrow and the day after: what is planned, shared and shown.
const FAMILY_DAYS = 3;
const FAMILY_FIRM = 180;              // minutes before it, when a time found for everybody stops moving
const FAMILY_DAY_START = 7 * 60;
const FAMILY_DAY_END = 21 * 60;

function familyPad(n){ return (n < 10 ? '0' : '') + n; }
function familyDayKey(ts){
  const d = new Date(ts);
  return `${d.getFullYear()}-${familyPad(d.getMonth() + 1)}-${familyPad(d.getDate())}`;
}
function familyKeyDate(key){
  const p = String(key).split('-').map(Number);
  return new Date(p[0],p[1] - 1,p[2]);
}
function familyAddDays(key,days){
  const d = familyKeyDate(key);
  d.setDate(d.getDate() + days);
  return familyDayKey(d.getTime());
}
function familyDayNumber(key){
  const p = String(key).split('-').map(Number);
  return Math.round(Date.UTC(p[0],p[1] - 1,p[2]) / 86400000);
}
function familyMinuteOf(ts){ const d = new Date(ts); return d.getHours() * 60 + d.getMinutes(); }
// The minute something can start at, now that this one has begun.
function familyNextMinute(ts){ return familyMinuteOf(ts) + (ts % 60000 ? 1 : 0); }
// What nobody started moves along with the clock and pushes what comes after it,
// in the same order, as on the phone's own list. rows, in time order, each
// {start, end, till, lead, give}: `till` is the last minute it can start with
// everything after it still fitting (-1 stays where it is, null is not known),
// `lead` the way to it, `give` the minutes it can lose (work that fills a gap).
// Sets `at` and `to`, and `stuck` when the day has to be planned again:
// what is overdue is at now all the same, and the rest goes as far as it can.
function familySlide(rows,next){
  let free = null;
  // How long it still is when it starts then.
  const long = (row,at)=>{ const all = row.end - row.start, least = all - (row.give || 0); return Math.max(least,Math.min(all,row.till + least - at)); };
  for(const row of rows){ row.at = row.start; row.to = row.end; row.stuck = false; }
  for(let n = 0;n < rows.length;n++){
    const row = rows[n], after = rows[n + 1];
    if(row.till == null || row.till < 0) continue;
    let at = Math.max(row.start,next,free == null ? 0 : free + row.lead);
    // Where it pushes the next one, the phone goes to the coming five minutes.
    if(at === next && at > row.start && at <= row.till && after && at + long(row,at) + after.lead > after.start) at = Math.min(row.till,Math.ceil(at / 5) * 5);
    if(at > row.till && at > row.start){
      row.stuck = true;
      if(row.start >= next) at = Math.max(row.start,row.till);
    }
    row.at = at;
    if(at > row.start) row.to = at + long(row,at);
    free = at > row.start ? row.to : null;
  }
  return rows;
}
// One person's day as it stands now: {cell or slot: its row}. Only the day it
// was planned on; done(row) is what needs no more time.
function familySlid(plan,key,now,done){
  const out = {}, rows = [];
  if(!plan || familyDayKey(plan.at) !== key || familyDayKey(now) !== key) return out;
  const add = (id,start,end,till,lead,own,give)=>{ if(till != null && start != null) rows.push({id,own,start,end,till,lead:lead || 0,give:give || 0}); };
  for(const c of plan.days && plan.days[key] || []) if((c[0] === 'job' || c[0] === 'gap') && !(c[6] & 1)) add(c[1],c[4],c[5],c[8],c[9],true,c[10]);
  for(const slot of Object.keys(plan.fam || {})) add(slot,plan.fam[slot][0],plan.fam[slot][1],plan.fam[slot][3],plan.fam[slot][4],false);
  const open = rows.filter(row=>!done(row)).sort((a,b)=>a.start - b.start || (a.id < b.id ? -1 : 1));
  for(const row of familySlide(open,familyNextMinute(now))) out[row.id] = row;
  return out;
}
// What is still to be done on a day, in the order it was planned.
function familyPlanOrder(plan,key){
  const out = (plan && plan.days && plan.days[key] || []).filter(c=>c[0] === 'job' && !(c[6] & 1) && c[4] != null).map(c=>[c[4],c[1]]);
  for(const slot of Object.keys(plan && plan.fam || {})) if(slot.slice(slot.lastIndexOf('|') + 1) === key) out.push([plan.fam[slot][0],slot]);
  return out.sort((a,b)=>a[0] - b[0] || (a[1] < b[1] ? -1 : 1)).map(x=>x[1]).join(' ');
}
function familyMinuteTs(key,minute){
  const d = familyKeyDate(key);
  d.setHours(Math.floor(minute / 60),minute % 60,0,0);
  return d.getTime();
}

function familyText(value,max){ return String(value == null ? '' : value).replace(/\s+/g,' ').trim().slice(0,max); }
function familyIds(value){
  const out = [];
  for(const id of Array.isArray(value) ? value : []){
    const clean = String(id || '');
    if(/^[0-9a-z:_-]{1,64}$/i.test(clean) && out.indexOf(clean) < 0) out.push(clean);
  }
  return out.slice(0,12);
}
function familyMinute(value){
  const n = value === '' || value == null ? NaN : Number(value);
  return Number.isInteger(n) && n >= 0 && n < 1440 ? n : null;
}
function familyMinutes(value){
  const out = {};
  for(const key of Object.keys(value || {})) if(familyKeyOrEmpty(key) && familyMinute(value[key]) != null) out[key] = familyMinute(value[key]);
  return out;
}
function familyKeyOrEmpty(value){
  return /^\d{4}-\d{2}-\d{2}$/.test(String(value || '')) ? String(value) : '';
}

function familyNormalizeMember(raw){
  return {
    t:'member',id:String(raw.id || ''),name:familyText(raw.name,30) || 'Someone',emoji:familyText(raw.emoji,8),
    color:FAMILY_COLORS.indexOf(raw.color) >= 0 ? raw.color : FAMILY_COLORS[0],
    pid:String(raw.pid || ''),order:Number(raw.order) || 0,care:raw.care == null ? null : Boolean(raw.care)
  };
}
// Needs a grown-up around, and is never given somebody else's job. A child may
// well have a device of their own.
function familyIsChild(member){ return member.care == null ? !member.pid : member.care; }

function familyOnly(raw){
  const list = (value,from,to)=>(Array.isArray(value) ? value : []).map(Number).filter((d,i,all)=>Number.isInteger(d) && d >= from && d <= to && all.indexOf(d) === i).sort((a,b)=>a - b);
  const w = list(raw && raw.w,0,6), m = list(raw && raw.m,1,31);
  return w.length || m.length ? {w,m} : null;
}
function familyNormalizeItem(raw){
  const start = familyMinute(raw.start);
  const kind = raw.kind === 'event' && start != null ? 'event' : 'job';
  const repeat = ['weekly','monthly','every'].indexOf(raw.repeat) >= 0 ? raw.repeat : 'once';
  const days = (Array.isArray(raw.days) ? raw.days : []).map(Number)
    .filter((d,i,all)=>Number.isInteger(d) && d >= 0 && d <= 6 && all.indexOf(d) === i).sort();
  const changes = {};
  for(const key of Object.keys(raw.changes || {}).slice(0,400)){
    const patch = raw.changes[key];
    if(!familyKeyOrEmpty(key) || !patch) continue;
    const entry = {};
    if(patch.off) entry.off = true;
    if(familyMinute(patch.start) != null) entry.start = familyMinute(patch.start);
    if(Number(patch.duration) > 0) entry.duration = Math.min(1440,Math.round(patch.duration));
    if(Object.keys(entry).length) changes[key] = entry;
  }
  return {
    // A ghost goes by its own kind: an app from before it would take it for the real thing.
    t:Number(raw.ghost) > 0 ? 'ghost' : 'item',id:String(raw.id || ''),name:familyText(raw.name,FAMILY_NAME_MAX) || 'Something',emoji:familyText(raw.emoji,8),
    kind,who:familyIds(raw.who),doers:familyIds(raw.doers),
    repeat:repeat === 'weekly' && !days.length ? 'once' : repeat,
    date:familyKeyOrEmpty(raw.date),until:familyKeyOrEmpty(raw.until),days,
    ordinals:Array.isArray(raw.ordinals) ? raw.ordinals.slice(0,10).map(r=>({ordinal:Number(r.ordinal),weekday:Number(r.weekday)})) : [],
    every:Math.max(1,Math.min(183,Math.round(Number(raw.every) || 1))),
    last:familyKeyOrEmpty(raw.last),
    start:kind === 'event' ? start : null,
    // An event that can wait for the jobs before it, but starts by this time.
    latest:kind === 'event' && familyMinute(raw.latest) > start ? familyMinute(raw.latest) : null,
    from:kind === 'job' ? familyMinute(raw.from) : null,
    to:kind === 'job' ? familyMinute(raw.to) : null,
    duration:Math.max(5,Math.min(1440,Math.round(Number(raw.duration) || 30))),
    // What has to wait for this, whoever does either.
    before:String(raw.before || ''),right:Boolean(raw.before && raw.right),   // right: straight after each other
    // The one thing it needs that can only be in one place, such as the car.
    uses:familyText(raw.uses,20).toLowerCase(),
    // A one-off event for "some time up to this day": the screen finds when.
    by:kind === 'event' && repeat === 'once' && familyKeyOrEmpty(raw.by) > familyKeyOrEmpty(raw.date) ? String(raw.by) : '',
    place:familyText(raw.place,60),note:familyText(raw.note,200),
    changes,edited:Number(raw.edited) || 0,
    // A start tied to prayer or sun times is worked out by a phone, for the
    // next few months, so a screen needs no such maths.
    ...(raw.rule ? {rule:raw.rule,times:raw.times || {}} : {}),
    // Only on these weekdays, or these days of the month.
    ...(familyOnly(raw.only) ? {only:familyOnly(raw.only)} : {}),
    // What its owner set for it that a screen cannot work out: hours that go with the
    // sun (and what those come to, day by day), the time they like, the weather it needs.
    ...(raw.hours !== undefined ? {hours:raw.hours || null,froms:familyMinutes(raw.hours && raw.froms),tos:familyMinutes(raw.hours && raw.tos)} : {}),
    ...(raw.pref !== undefined ? {pref:raw.pref || null} : {}),
    ...(raw.weather !== undefined ? {weather:raw.weather && Array.isArray(raw.weather.rules) ? {name:familyText(raw.weather.name,32),rules:raw.weather.rules.slice(0,8)} : null} : {}),
    ...(raw.more && typeof raw.more === 'object' ? {more:raw.more} : {}),   // the rest, for the other phones (family-bridge.js)
    // Which item on which phone it was made from, to find it again after a restore.
    ...(raw.src && raw.src.hid ? {src:{pid:String(raw.src.pid || ''),hid:String(raw.src.hid)}} : {}),
    // Only on somebody's own list, and here for its order (family-bridge.js): 1 to see,
    // 2 not to be shown, 3 to see but not to tick.
    ...(Number(raw.ghost) > 0 ? {ghost:Math.min(3,Math.round(Number(raw.ghost)))} : {})
  };
}

// ---- which days -------------------------------------------------------------

function familyMatchesOrdinals(rules,date){
  const day = date.getDate(), last = new Date(date.getFullYear(),date.getMonth() + 1,0).getDate();
  return rules.some(r=>r.weekday === date.getDay()
    && (r.ordinal === -1 ? day + 7 > last : Math.floor((day - 1) / 7) + 1 === r.ordinal));
}

function familyOccursOn(item,key,ctx){
  if(item.changes[key] && item.changes[key].off) return false;
  if(item.repeat === 'once') return familyDateOf(item) === key;
  if(item.date && key < item.date) return false;
  if(item.until && key > item.until) return false;
  if(item.repeat === 'weekly') return item.days.indexOf(familyKeyDate(key).getDay()) >= 0;
  if(item.repeat === 'monthly') return familyMatchesOrdinals(item.ordinals,familyKeyDate(key)) || Boolean(item.only && item.only.m.length && familyMayOn(item,key));
  // Every N days counts from the last time it was done, never piling up.
  const done = ctx && ctx.lastDone ? ctx.lastDone(item) : item.last;
  if(done === key) return true;
  const today = ctx && ctx.today || key;
  if(key < today) return false;
  let due = done ? familyAddDays(done,item.every) : (item.date || today);
  if(due < today) due = today;
  if(key < due || !familyMayOn(item,key)) return false;
  // On a day it may not be done, it waits for the next one that it may.
  for(let gap = familyDayNumber(key) - familyDayNumber(due),back = 0;back <= gap && back < 62;back++){
    if(back && familyMayOn(item,familyAddDays(key,-back))) return false;
    if((gap - back) % item.every === 0) return true;
  }
  return false;
}
function familyMayOn(item,key){
  return !item.only || (!item.only.w.length || item.only.w.indexOf(familyKeyDate(key).getDay()) >= 0) && (!item.only.m.length || item.only.m.indexOf(Number(key.slice(8))) >= 0);
}

// A one-off thing's day: the one the screen found, or the one it was given.
function familyDateOf(item){ return item.deskDate || item.date; }
function familyStartOn(item,key){
  const patch = item.changes[key];
  if(patch && patch.start != null) return patch.start;
  if(item.deskStart && item.deskStart[key] != null) return item.deskStart[key];
  return item.times && item.times[key] != null ? item.times[key] : item.start;
}
// A window of many hours is told as its hours alone.
function familyHourOf(item,field){ const hours = item.hours, at = hours && !hours[`${field}Anchor`] ? familyMinute(hours[field]) : null; return at === 0 || at === 1439 ? null : at; }
function familyFromOn(item,key){ return item.froms && item.froms[key] != null ? item.froms[key] : item.from != null ? item.from : familyHourOf(item,'allowedTimeStart'); }
// What it comes before that day. When its own hours are later than that ever is, it is
// for the next time: the bag packed at eight in the evening, school at eight.
function familyBeforeOn(item,key,byId){
  const target = item.before && byId[item.before];
  if(!target) return null;
  const from = item.kind === 'event' ? familyStartOn(item,key) : familyFromOn(item,key), by = target.kind === 'event' ? Math.max(familyStartOn(target,key),target.latest || 0) : familyToOn(target,key);
  const against = (item.repeat !== 'once' || target.repeat !== 'once') && from != null && by != null && from + familyDurationOn(item,key) > by - (target.kind === 'event' ? 0 : familyDurationOn(target,key));
  return against ? null : target;
}
function familyToOn(item,key){ return item.tos && item.tos[key] != null ? item.tos[key] : item.to != null ? item.to : familyHourOf(item,'allowedTimeEnd'); }
// When something done together was settled to be, or somebody set for that day.
function familyPinOn(item,key){ const patch = item.kind === 'job' && item.changes[key]; return patch && patch.start != null ? patch.start : null; }
function familyAtOn(item,key){ return item.deskAt && item.deskAt[key] != null ? item.deskAt[key] : familyPinOn(item,key); }
function familyDurationOn(item,key){
  const patch = item.changes[key];
  return patch && patch.duration ? patch.duration : item.duration;
}

// ---- whose --------------------------------------------------------------------

// Two or more names take turns by day, so every phone works out the same turn.
// 'any' is on everyone's list until somebody has done it. 'auto' is given to one
// person with time by the shared display; until it has, it is like 'any'.
function familyDoerOn(item,key,mark){
  if(mark && mark.doer) return mark.doer;
  if(!item.doers.length) return '';
  if(item.deskDoer && item.deskDoer[key]) return item.deskDoer[key];
  if(item.doers[0] === 'auto') return 'any';
  if(item.doers.length === 1 || !key) return item.doers[0];
  return item.doers[familyDayNumber(key) % item.doers.length];
}
// Nobody in particular does it: they do it with each other, such as lunch. The
// shared display finds the time.
function familyTogether(item,members){
  return item.kind === 'job' && !item.doers.length && (item.who.length ? members.filter(m=>item.who.indexOf(m.id) >= 0) : members).length > 1;
}
function familyForAnyone(item){ return item.doers.indexOf('any') >= 0 || item.doers.indexOf('auto') >= 0; }
function familyIncludes(item,memberId){
  return !item.who.length || item.who.indexOf(memberId) >= 0;
}
// Should this person's own day carry the item?
function familyConcerns(item,key,memberId,mark){
  const doer = familyDoerOn(item,key,mark);
  if(item.kind === 'job') return doer ? doer === 'any' || doer === memberId : familyIncludes(item,memberId);
  if(doer === memberId || doer === 'any') return true;
  return familyIncludes(item,memberId);
}

// ---- what the screen settled -----------------------------------------------------

// Each answer names the version of the item it was for; an edit since makes it void.
function familyAttachDesk(items,desk){
  for(const item of items){ delete item.deskStart; delete item.deskDoer; delete item.deskDate; delete item.deskAt; }
  if(!desk) return items;
  const byId = familyIndex(items);
  for(const field of ['starts','doers','times']){
    const into = {starts:'deskStart',doers:'deskDoer',times:'deskAt'}[field], all = desk[field] || {};
    for(const slot of Object.keys(all)){
      const cut = slot.lastIndexOf('|'), item = byId[slot.slice(0,cut)];
      if(!item || all[slot][1] !== item.edited) continue;
      (item[into] = item[into] || {})[slot.slice(cut + 1)] = all[slot][0];
    }
  }
  for(const id of Object.keys(desk.dates || {})){
    const item = byId[id], found = desk.dates[id];
    if(!item || found[2] !== item.edited) continue;
    item.deskDate = found[0];
    (item.deskStart = item.deskStart || {})[found[0]] = found[1];
  }
  return items;
}
// The screen's plan for someone stands in for one particular plan of their
// phone. As soon as the phone sends another, that one counts again.
function familyPickPlan(phone,desk){
  if(!desk) return phone || null;
  return !phone || desk.over === phone.at ? desk : phone;
}
// The part of it that touches one person: when this changes, their plan is old.
function familyDeskFor(state,memberId){
  const desk = state.desk || {}, byId = familyIndex(state.items), parts = [];
  for(const field of ['starts','doers','times']) for(const slot of Object.keys(desk[field] || {}).sort()){
    const item = byId[slot.slice(0,slot.lastIndexOf('|'))], entry = desk[field][slot];
    if(item && item.edited === entry[1] && familyTouches(item,memberId)) parts.push(`${slot}=${entry[0]}`);
  }
  for(const id of Object.keys(desk.dates || {}).sort()) if(byId[id] && byId[id].edited === desk.dates[id][2] && familyTouches(byId[id],memberId)) parts.push(`${id}@${desk.dates[id].join('/')}`);
  return parts.join(',');
}
function familyTouches(item,memberId){
  return familyIncludes(item,memberId) || item.doers.indexOf(memberId) >= 0 || familyForAnyone(item);
}
// "Not today", said on the screen.
function familySkipped(mark,today){ return Boolean(mark && !mark.done && mark.skip && mark.skip === today); }

// ---- order --------------------------------------------------------------------

// When a job has to be finished on this day, following "before" links. Null
// when nothing bounds it.
function familyLatestEnd(item,key,byId,ctx,startOf,seen){
  let latest = familyToOn(item,key);
  const target = familyBeforeOn(item,key,byId);
  const trail = seen || [];
  if(target && trail.indexOf(target.id) < 0 && familyOccursOn(target,key,ctx)){
    let bound = target.kind === 'event' ? familyStartOn(target,key) : (startOf ? startOf(target) : null);
    if(bound == null && target.kind === 'job') bound = familyAtOn(target,key);
    if(bound == null){
      const end = familyLatestEnd(target,key,byId,ctx,startOf,trail.concat(item.id));
      if(end != null) bound = end - familyDurationOn(target,key);
    }
    if(bound != null) latest = latest == null ? bound : Math.min(latest,bound);
  }
  return latest;
}

// When this job, or anything it leads up to, was last changed. A phone sends the
// newest change it had seen with each time, so no two clocks are ever compared.
function familyEditedAt(item,byId){
  let at = 0;
  for(let i = item,n = 0;i && n < 12;i = i.before ? byId[i.before] : null,n++) at = Math.max(at,i.edited);
  return at;
}

// The other way round: the earliest this can start, given what comes before it.
// A job counts until the time its person's plan says; an event until it ends.
function familyAfter(state,item,key,ctx){
  let at = null, right = false, sure = 0;
  for(const other of state.items){
    if(other.before !== item.id || other.id === item.id || !familyBeforeOn(other,key,{[item.id]:item})) continue;
    const late = other.kind === 'job' && other.repeat === 'once' && other.date && other.date < key && key === ctx.today;
    const on = familyOccursOn(other,key,ctx) ? key : (late ? other.date : '');
    if(!on) continue;
    let end = null;
    if(other.kind === 'event') end = familyStartOn(other,key) + familyDurationOn(other,key);
    else{
      const mark = familyMarkOf(state,other.id,on), doer = familyDoerOn(other,on,mark) || (other.who.length === 1 ? other.who[0] : '');
      if(mark && mark.done || familySkipped(mark,key)) continue;
      const plan = state.plans[doer], cell = plan && plan.fam && plan.fam[`${other.id}|${on}`];
      if(cell && cell[2] >= other.edited) end = cell[1];
      else if(familyAtOn(other,key) != null) end = familyAtOn(other,key) + familyDurationOn(other,key);
    }
    // What fits nowhere that day does not push back what has its time.
    if(end != null && !(state.desk && (state.desk.stuck || []).indexOf(`${other.id}|${on}`) >= 0)) sure = Math.max(sure,end);
    if(end == null || (at != null && end < at)) continue;
    at = end; right = other.right;
  }
  // In quarters of an hour, so it does not creep along with somebody else's plan.
  const step = right ? 5 : 15;
  return at == null ? null : {at:Math.min(1425,Math.ceil(at / step) * step),right,end:sure};
}

// Before something that has no time of its own: early enough that all of it
// still fits the day. Once it is too late for that, there is no limit.
function familyOpenEnd(item,key,byId,ctx){
  let end = FAMILY_DAY_END;
  const seen = [item.id];
  for(let at = familyBeforeOn(item,key,byId);at && familyOccursOn(at,key,ctx);at = familyBeforeOn(at,key,byId)){
    if(seen.indexOf(at.id) >= 0) return null;
    seen.push(at.id); end -= familyDurationOn(at,key);
  }
  const need = familyDurationOn(item,key);
  return end < FAMILY_DAY_START + need || (key === ctx.today && ctx.minute + need > end) ? null : end;
}

function familyWindow(item,key,byId,ctx,startOf){
  const duration = familyDurationOn(item,key);
  const target = familyBeforeOn(item,key,byId), chained = Boolean(target && familyOccursOn(target,key,ctx));
  let to = familyLatestEnd(item,key,byId,ctx,startOf);
  const open = to == null && chained;
  if(open) to = familyOpenEnd(item,key,byId,ctx);
  const own = familyFromOn(item,key);
  let from = own;
  const wait = ctx.after ? ctx.after(item,key) : null, after = wait ? wait.at : null;
  if(after != null && (from == null || after > from)) from = to == null ? after : Math.max(from || 0,Math.min(after,to - duration));
  if(from == null && to != null && !open) from = chained ? Math.max(0,to - Math.max(FAMILY_BEFORE_WINDOW,duration)) : Math.min(FAMILY_DAY_START,Math.max(0,to - duration));
  // The time to aim for: straight after the one before it, or exactly where the
  // screen found room for both, until that has gone by.
  let near = wait && wait.right ? after : null, firm = false;
  const desk = familyAtOn(item,key);
  if(desk != null && !(key === ctx.today && ctx.minute > desk + duration + 15)){
    firm = true;
    near = from = Math.max(wait && wait.end || 0,desk);
    to = to == null ? Math.min(1440,near + duration + 30) : Math.max(near + duration,Math.min(to,near + duration + 30));
  }
  // With only a deadline, aim for the last good moment: that time stays put all
  // day, where "as soon as possible" would creep along with the clock.
  return {from,to,duration,chained,after,near,firm,open,late:near == null && !open && (chained || (to != null && own == null))};
}

function familyPlace(duration,from,to,busy,late){
  const step = 5, fits = at=>busy.every(slot=>at >= slot[1] || at + duration <= slot[0]);
  if(late){
    for(let at = to - duration;at >= from;at -= step) if(fits(at)) return at;
    return Math.max(0,to - duration);
  }
  for(let at = from;at + duration <= to;at += step) if(fits(at)) return at;
  return from;
}

// ---- one day ------------------------------------------------------------------

function familyMarkOf(state,id,key){ return state.marks[`${id}|${key}`] || null; }

function familyContext(state,now){
  const today = familyDayKey(now), ctx = {today,minute:familyMinuteOf(now),after:(item,key)=>familyAfter(state,item,key,ctx),lastDone:item=>{
    let last = item.last || '';
    const seen = state.lastDone && state.lastDone[item.id];
    if(seen && seen > last) last = seen;
    return last;
  }};
  return ctx;
}

function familyIndex(items){
  const byId = {};
  for(const item of items) byId[item.id] = item;
  return byId;
}

// state: {members, items, marks, plans, lastDone}. Returns everything to show
// for one date, in time order, with jobs that have no time listed separately.
function familyDay(state,key,now){
  const ctx = familyContext(state,now), byId = familyIndex(state.items), isToday = key === ctx.today;
  const nowMinute = isToday ? familyMinuteOf(now) : -1;
  const timed = [], anytime = [], jobs = [], busy = {};
  const block = (memberId,start,end)=>{ if(memberId){ (busy[memberId] = busy[memberId] || []).push([start,end]); } };
  const plans = {}, slides = {};
  for(const member of state.members){
    const plan = state.plans[member.id];
    if(plan && plan.days && plan.days[key]) plans[member.id] = plan;
  }

  const base = (item,on)=>{
    const mark = familyMarkOf(state,item.id,on);
    return {
      id:item.id,key:on,kind:item.kind,name:item.name,emoji:item.emoji,who:item.who,place:item.place,note:item.note,uses:item.uses,
      doer:familyDoerOn(item,on,mark),duration:familyDurationOn(item,on),done:Boolean(mark && mark.done),
      by:mark && mark.by || '',before:'',beforeName:'',needs:[],moved:null,start:null,end:null,latest:null,canDone:item.kind === 'job' && item.ghost !== 3,item
    };
  };

  for(const item of state.items){
    if(item.kind === 'event'){
      if(!familyOccursOn(item,key,ctx)) continue;
      const row = base(item,key);
      row.start = familyStartOn(item,key);
      row.end = row.start + row.duration;
      if(item.deskStart && item.deskStart[key] === row.start && !item.deskDate && !(item.changes[key] && item.changes[key].start != null)) row.moved = item.times && item.times[key] != null ? item.times[key] : item.start;
      timed.push(row);
      const people = item.who.length ? item.who : state.members.map(m=>m.id);
      for(const id of people) block(id,row.start,row.end);
      if(row.doer && row.doer !== 'any' && people.indexOf(row.doer) < 0) block(row.doer,row.start,row.end);
      continue;
    }
    let on = null;
    if(familyOccursOn(item,key,ctx)) on = key;
    else if(isToday && item.repeat === 'once' && item.date < key){
      // Unfinished one-off jobs, dated or not, stay on today's list until done.
      const mark = familyMarkOf(state,item.id,item.date);
      if(!mark || !mark.done || familyDayKey(mark.done) === key) on = item.date;
    }
    if(on != null && familySkipped(familyMarkOf(state,item.id,on),key)) on = null;
    if(on != null) jobs.push({item,on,row:base(item,on)});
  }

  // Each person's own plan, as their phone made it.
  for(const member of state.members){
    const plan = plans[member.id];
    const slid = slides[member.id] = familySlid(plan,key,now,row=>{
      const mark = familyMarkOf(state,row.own ? `p:${member.id}:${row.id}` : row.id.slice(0,row.id.lastIndexOf('|')),row.own ? key : row.id.slice(row.id.lastIndexOf('|') + 1));
      return familySkipped(mark,key) || Boolean(mark && mark.done && (!row.own || mark.at > plan.at));
    });
    for(const cell of plan ? plan.days[key] : []){
      if(cell[0] === 'gap') continue;
      const id = `p:${member.id}:${cell[1]}`, mark = familyMarkOf(state,id,key);
      if(familySkipped(mark,key)) continue;
      const row = {
        id,key,kind:cell[0],name:cell[2],emoji:cell[3],who:[member.id],place:cell[7] || '',note:'',doer:'',
        start:cell[4],end:cell[5],duration:Math.max(5,cell[5] - cell[4]),
        done:Boolean(cell[6] & 1) || Boolean(mark && mark.done && mark.at > plan.at),canDone:Boolean(cell[6] & 2),
        by:'',before:'',beforeName:'',needs:[],moved:null,latest:null,own:true
      };
      if(mark && !mark.done && mark.at > plan.at) row.done = false;
      const now2 = row.done ? null : slid[cell[1]];
      if(now2){ row.till = now2.till; row.stuck = now2.stuck; row.start = now2.at; row.end = now2.to; }
      (row.start == null ? anytime : timed).push(row);
      if(row.start != null) block(member.id,row.start,row.end);
    }
    // The phone has been off longer than its plan reaches: carry on from the
    // rules it sent along, and keep anything left unfinished in view.
    if(!plan){
      const own = state.plans[member.id];
      if(!own) continue;
      for(const item of own.defs || []){
        if(!familyOccursOn(item,key,{today:ctx.today,lastDone:it=>{
          const seen = state.lastDone && state.lastDone[`p:${member.id}:${it.id}`] || '';
          return seen > (it.last || '') ? seen : (it.last || '');
        }})) continue;
        const own2 = Object.assign({},item,{id:`p:${member.id}:${item.id}`,who:[member.id],doers:[]});
        if(familySkipped(familyMarkOf(state,own2.id,key),key)) continue;
        const row = base(own2,key);
        row.own = true;
        row.canDone = item.kind === 'job';
        if(item.kind === 'event'){
          row.start = familyStartOn(item,key); row.end = row.start + row.duration;
          timed.push(row); block(member.id,row.start,row.end);
        }else jobs.push({item:own2,on:key,row});
      }
    }
    const own = state.plans[member.id];
    if(isToday && own && own.days && familyDayKey(own.at) < key){
      const shown = {};
      for(const row of timed.concat(anytime)) shown[row.id] = true;
      for(const day of Object.keys(own.days).filter(day=>day < key).sort()){
        for(const cell of own.days[day]){
          const id = `p:${member.id}:${cell[1]}`;
          if(cell[6] & 1 || !(cell[6] & 4) || shown[id]) continue;
          const mark = familyMarkOf(state,id,day);
          if(mark && (mark.done || familySkipped(mark,key))) continue;
          shown[id] = true;
          anytime.push({id,key:day,kind:'job',name:cell[2],emoji:cell[3],who:[member.id],place:'',note:'',doer:'',start:null,end:null,
            duration:cell[5] - cell[4],done:false,canDone:Boolean(cell[6] & 2),by:'',before:'',beforeName:'',needs:[],moved:null,latest:null,own:true});
        }
      }
    }
  }

  // Jobs: the doer's phone knows best; otherwise fit them around that person's day,
  // placing the ones others wait for first.
  const placed = {};
  const startOf = item=>placed[item.id] == null ? null : placed[item.id];
  const order = jobs.map(job=>({job,end:familyLatestEnd(job.item,key,byId,ctx,null)}))
    .sort((a,b)=>(b.end == null ? -1 : b.end) - (a.end == null ? -1 : a.end) || (a.job.item.id < b.job.item.id ? -1 : 1));
  for(const {job} of order){
    const {item,on,row} = job;
    const win = familyWindow(item,key,byId,ctx,startOf);
    row.latest = win.to;
    if(win.chained){ row.before = item.before; row.beforeName = byId[item.before].name; row.right = item.right; }
    const doer = row.doer && row.doer !== 'any' ? row.doer : (item.who.length === 1 ? item.who[0] : '');
    const plan = !row.own && plans[doer], cell = plan && plan.fam && plan.fam[`${item.id}|${on}`];
    if(cell && cell[2] >= familyEditedAt(item,byId) && (row.done || win.after == null || cell[0] >= (win.firm ? win.near : win.after) || (win.to != null && !win.open))){
      row.start = cell[0]; row.end = cell[1];
      const now2 = row.done || !slides[doer] ? null : slides[doer][`${item.id}|${on}`];
      if(now2){
        row.till = now2.till; row.stuck = now2.stuck;
        const by = now2.at - now2.start;
        if(win.to == null || win.open || row.end + by <= win.to){ row.start += by; row.end += by; }
      }
      block(doer,row.start,row.end);
    }else if(win.to != null || win.from != null || win.near != null){
      let from = win.from == null ? FAMILY_DAY_START : win.from;
      const to = win.to == null ? Math.max(FAMILY_DAY_END,from + win.duration) : win.to;
      if(win.near != null && win.near + win.duration <= to) from = Math.max(from,win.near);
      if(!row.done && nowMinute > from && nowMinute + win.duration <= to) from = Math.ceil(nowMinute / 5) * 5;
      row.start = familyPlace(win.duration,from,to,busy[doer] || [],win.late);
      row.end = row.start + win.duration;
      block(doer,row.start,row.end);
    }
    if(win.firm && !row.done && familyTogether(item,state.members)){
      // Like an appointment: it does not move along with the clock.
      row.start = win.near; row.end = win.near + win.duration;
      row.till = -1;
      row.loose = familyPinOn(item,key) == null && !(isToday && row.start - nowMinute <= FAMILY_FIRM);
    }
    if(row.start != null) placed[item.id] = row.start;
    (row.start == null ? anytime : timed).push(row);
  }

  // Whoever waits for a job sees whether it is done, whoever does it.
  const all = {};
  for(const row of timed.concat(anytime)) all[row.id] = row;
  for(const job of jobs){
    const target = job.row.before && all[job.row.before];
    if(target) target.needs.push({name:job.row.name,right:job.row.right,doer:job.row.doer,done:job.row.done,by:job.row.by});
  }
  // An event is out of the way once it is over.
  for(const row of timed.slice()){
    const target = row.kind === 'event' && !row.own && row.item && familyBeforeOn(row.item,key,byId) && all[row.item.before];
    if(!target || target.id === row.id) continue;
    row.before = target.id; row.beforeName = target.name; row.right = row.item.right;
    target.needs.push({name:row.name,right:row.right,doer:row.doer || (row.who.length === 1 ? row.who[0] : ''),done:key < ctx.today || (isToday && nowMinute >= row.end),by:''});
  }
  for(const id of Object.keys(all)) if(all[id].needs.length > 1) all[id].needs.sort((a,b)=>a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  for(const row of timed){
    row.now = isToday && !row.done && nowMinute >= row.start && nowMinute < row.end;
    row.past = key < ctx.today || (isToday && nowMinute >= row.end);
    // Someone is waiting on this and it can no longer start later.
    row.urgent = isToday && !row.done && row.canDone && row.latest != null && nowMinute >= row.latest - row.duration;
    row.late = isToday && !row.done && row.canDone && row.latest != null && nowMinute >= row.latest;
    row.clash = !row.done && row.canDone && row.latest != null && row.end > row.latest;
  }
  // Kept in order, but not for others to see.
  for(const list of [timed,anytime]) for(let i = list.length;i--;) if(!list[i].own && list[i].item && list[i].item.ghost === 2) list.splice(i,1);
  // Two people at work at the same hours are one line.
  const slots = {};
  for(let i = 0;i < timed.length;i++){
    const row = timed[i], slot = `${row.start}|${row.end}|${row.name}`;
    if(row.kind !== 'busy') continue;
    if(!slots[slot]){ slots[slot] = row; continue; }
    if(slots[slot].who.indexOf(row.who[0]) < 0) slots[slot].who = slots[slot].who.concat(row.who);
    timed.splice(i--,1);
  }
  timed.sort((a,b)=>a.start - b.start || a.end - b.end || (a.name < b.name ? -1 : 1));
  anytime.sort((a,b)=>Number(a.done) - Number(b.done) || (a.name < b.name ? -1 : 1));
  const gaps = (state.desk && state.desk.gaps || []).filter(g=>g[0] === key && (!isToday || g[2] > nowMinute)).map(g=>({start:g[1],end:g[2],who:g[3]}));
  return {key,today:isToday,timed,anytime,gaps};
}

// Who a row belongs to, for colours and columns.
function familyRowPeople(row,members){
  if(row.doer && row.doer !== 'any' && row.kind === 'job') return [row.doer];
  if(row.doer === 'any') return [];
  if(!row.who.length) return members.map(m=>m.id);
  return row.who;
}

// ---- in words, the same on every device ---------------------------------------------

// The line under a name. `show` may write people in its own way.
function familyRowText(row,state,hour24,show){
  const names = {}, parts = [];
  for(const m of state.members) names[m.id] = show ? show(m) : m.name;
  if(row.kind === 'job' && row.doer) parts.push(row.doer === 'any' ? 'anyone' : names[row.doer]);
  else if(!row.own) parts.push(row.who.length ? row.who.map(id=>names[id]).filter(Boolean).join(', ') : 'everyone');
  else if(state.members.length > 1) parts.push(row.who.map(id=>names[id]).filter(Boolean).join(', '));
  if(row.kind === 'event' && row.doer === 'any') parts.push('someone needs to take this');
  else if(row.kind === 'event' && row.doer && names[row.doer] && row.who.indexOf(row.doer) < 0) parts.push(`with ${names[row.doer]}`);
  if(row.loose) parts.push('may still move');
  if(row.moved != null) parts.push(`moved from ${familyClock(row.moved,hour24)}`);
  const waits = familyNeedsText(row,state,show);
  if(waits) parts.push(waits);
  if(row.done && row.by && names[row.by] && names[row.by] !== parts[0]) parts.push(`done by ${names[row.by]}`);
  else if(row.late) parts.push(row.beforeName ? `${row.beforeName} is waiting` : 'late');
  else if(row.urgent) parts.push(row.beforeName ? `start now, before ${row.beforeName}` : 'start now');
  else if(row.beforeName && !row.done) parts.push(`${row.right ? 'right ' : ''}before ${row.beforeName}`);
  if(row.clash) parts.push('not enough time');
  if(row.uses) parts.push(row.uses);
  if(row.place) parts.push(row.place);
  return parts.filter(Boolean).join(' · ');
}
// The same line as HTML, every name in that person's colour.
function familyNameHtml(m,esc){ return `<i class="who-name" style="--who:${esc(m.color)}">${esc(m.name)}</i>`; }
function familyRowHtml(row,state,hour24,esc){
  return esc(familyRowText(row,state,hour24,m=>`\u0001${m.id}\u0002`))
    .replace(/\((\u0001[^\u0002]+\u0002)\)/g,'$1').replace(/\u0002, \u0001/g,'\u0002 \u0001')
    .replace(/^((?:\u0001[^\u0002]+\u0002 ?)+) · /,'$1 ')
    .replace(/\u0001([^\u0002]+)\u0002/g,(all,id)=>familyNameHtml(state.members.find(m=>m.id === id),esc));
}
// Under the time: when it ends, or how long a job takes.
function familySpanText(row,hour24){
  if(row.start == null || row.kind !== 'job') return row.start == null ? '' : `to ${familyClock(row.end,hour24)}`;
  const n = row.end - row.start, m = n % 60;
  return n < 60 ? `${n} min` : `${Math.floor(n / 60)} h${m ? ` ${m} min` : ''}`;
}
// What it waits for, or that it can start.
function familyNeedsText(row,state,show){
  if(!row.needs.length || row.done) return '';
  const waits = row.needs.filter(n=>!n.done), name = id=>{ const m = state.members.find(x=>x.id === id); return m && (show ? show(m) : m.name); };
  return waits.length ? `${waits.every(n=>n.right) ? 'right ' : ''}after ${waits.map(n=>n.name + (name(n.doer) ? ` (${name(n.doer)})` : '')).join(', ')}` : `ready, ${row.needs.map(n=>n.name).join(', ')} done`;
}
// The one thing most worth saying at the top of a day, or ''.
function familyAlertText(state,day,now,hour24){
  const row = day.today && day.timed.find(r=>r.urgent && r.beforeName);
  if(row){
    const who = state.members.find(m=>m.id === row.doer);
    return `${who ? who.name + ': ' : ''}${row.name} ${row.late ? 'is not done and' : 'needs to start now;'} ${row.beforeName} is at ${familyClock(row.latest,hour24)}.`;
  }
  const gap = day.gaps[0], child = gap && state.members.find(m=>m.id === gap.who);
  if(child) return `Nobody is free to be with ${child.name}, ${familyClock(gap.start,hour24)} to ${familyClock(gap.end,hour24)}.`;
  // Something that fits nobody's day.
  for(const slot of state.desk && state.desk.stuck || []){
    const cut = slot.lastIndexOf('|'), item = slot.slice(cut + 1) === day.key && state.items.find(i=>i.id === slot.slice(0,cut));
    if(!item || item.ghost === 2 || (familyMarkOf(state,item.id,day.key) || {}).done) continue;
    const when = day.today ? 'today' : 'that day';
    if(item.by) return `No time suits everyone for ${item.name}.`;
    if(familyTogether(item,state.members)) return `No time suits everyone for ${item.name} ${when}.`;
    if(item.kind === 'event' && item.latest != null) return `${item.name} does not fit ${when}. Not everything before it can be done in time.`;
    if(item.uses) return `${item.name} does not fit ${when}: no time with the ${item.uses} free.`;
    return `Nobody is free for ${item.name} ${when}.`;
  }
  return '';
}

// Changes when a screen should plan again without any news: a new day, fresh
// weather, something nobody started when its time came, or a job that holds up
// dinner. What stays late after planning again is not asked about over and over.
function familyWakeKey(state,now){
  const today = familyDayKey(now), minute = familyMinuteOf(now), day = familyDay(state,today,now), late = [];
  let holding = '';
  for(const row of day.timed){
    if(row.done || row.kind !== 'job') continue;
    if(row.till === -1 ? row.end <= minute : row.stuck || row.start < minute) late.push(row.end <= minute ? row.id + '!' : row.id);
    // Somebody waits for this one: theirs may have to move too, now and then.
    if(row.before && row.till != null && row.till >= 0 && row.start <= minute + 1) holding = String(Math.floor(minute / 5));
    if(!row.canDone) continue;
    const target = row.before && state.items.find(i=>i.id === row.before);
    if(row.urgent && target && target.latest != null && minute <= target.latest) holding = String(Math.floor(minute / 5));
  }
  return [today,Math.floor(now / 21600000),late.sort().join(','),holding].join('|');
}

function familyClock(minute,hour24){
  const m = ((minute % 1440) + 1440) % 1440, h = Math.floor(m / 60), mm = m % 60;
  if(hour24) return `${familyPad(h)}:${familyPad(mm)}`;
  return `${h % 12 || 12}${mm ? ':' + familyPad(mm) : ''} ${h < 12 ? 'am' : 'pm'}`;
}
function familyUses24(){
  try{ return !new Intl.DateTimeFormat(undefined,{hour:'numeric'}).resolvedOptions().hour12; }
  catch(_){ return false; }
}

if(typeof module !== 'undefined') module.exports = {
  FAMILY_COLORS,FAMILY_DAY_START,FAMILY_DAY_END,familyDayKey,familyAddDays,familyDayNumber,familyMinuteTs,familyNormalizeItem,familyNormalizeMember,
  FAMILY_DAYS,familyIsChild,familyAttachDesk,familyDeskFor,familyTouches,familyForAnyone,familyTogether,familyFromOn,familyToOn,familyBeforeOn,familyPinOn,familyAtOn,familyMayOn,FAMILY_FIRM,familyPickPlan,familySkipped,familyMinuteOf,familySlide,familySlid,familyPlanOrder,familyPlace,familyDateOf,familyStartOn,familyDurationOn,familyLatestEnd,familyMarkOf,
  familyOccursOn,familyDoerOn,familyIncludes,familyConcerns,familyDay,familyWakeKey,familyRowText,familyRowHtml,familySpanText,familyNeedsText,familyAlertText,familyRowPeople,familyClock,familyWindow,familyAfter,familyContext,familyIndex
};
