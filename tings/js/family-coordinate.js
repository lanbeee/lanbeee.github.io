// What takes more than one person's day to decide. Runs only on the family
// screen, which is always on and knows when everybody is busy. Pure functions.
//
//   starts  an event that can wait moves until its jobs are done and everyone is free
//   times   things straight after each other, where all of them fit; and room
//           for a job somebody waits for (or that waited) that its doer's own plan left out
//           and the time for what several people do together
//   dates   the first good time for something meant "some time this week"
//   doers   who does what "whoever is free" may do, and who stands in when a turn does not fit
//   gaps    times nobody is free to be with a child
//   stuck   things that do not fit anywhere
//
// Phones only read the answers. Everything a person decides themselves wins.

const FAMILY_DESK_STEP = 15;         // a moved event does not creep with the clock
const FAMILY_DESK_LATE = 23 * 60;      // together, rather late than not at all
const FAMILY_GAP_MIN = 15;
const FAMILY_GAP_FROM = 7 * 60;
const FAMILY_GAP_TO = 20 * 60;
if(typeof module !== 'undefined') Object.assign(globalThis,require('./family-model.js'));

function familyFreeFor(busy,start,end){
  for(const slot of busy) if(start < slot[1] && end > slot[0]) return false;
  return true;
}
function familyFirstFree(busy,from,to,duration){
  for(let at = from;at + duration <= to;at += 5) if(familyFreeFor(busy,at,at + duration)) return at;
  return null;
}

// busy: {memberId: {dayKey: [[start, end, how]]}}, each person's own times:
// 0 asleep, 1 a set time, 2 planned but could move. A person missing from it is somebody we know nothing about.
// knows(member, plan): was that plan made with everything known now?
// room(item, key): for something done together, when the people in it could: {at: the cost
// of starting at each five minutes, null where they cannot, likes: the minute they would
// rather, by: the same for each alone, bound: whether its owner gave it hours, out: who leaves it out that day, beside: {memberId: what of theirs moves with it}}.
function familyCoordinate(state,busy,now,knows = ()=>true,room = ()=>null){
  const out = {starts:{},doers:{},times:{},dates:{},gaps:[],stuck:[]}, prior = state.desk || {}, today = familyDayKey(now), nowMinute = familyMinuteOf(now);
  const items = state.items.map(item=>Object.assign({},item,{deskStart:null,deskDoer:null,deskDate:null,deskAt:null})), byId = familyIndex(items);
  const sees = Object.assign({},state,{items}), ctx = familyContext(sees,now);
  const adults = state.members.filter(m=>!familyIsChild(m)), children = state.members.filter(familyIsChild), load = {};
  for(const m of state.members) load[m.id] = 0;
  // Recent days count too, so the same person is not always the one.
  for(const slot of Object.keys(state.marks)){
    const mark = state.marks[slot], item = byId[mark.id];
    if(item && item.doers.length && mark.done && load[mark.by] != null && mark.key >= familyAddDays(today,-7)) load[mark.by] += item.duration;
  }
  const kept = (field,slot,item)=>{ const entry = prior[field] && prior[field][slot]; return entry && entry[1] === item.edited ? entry[0] : null; };

  const wide = items.filter(item=>item.by), days = [];
  for(let n = 0;n < FAMILY_DAYS;n++){
    const key = familyAddDays(today,n), isToday = n === 0, floor = isToday ? Math.ceil(nowMinute / 5) * 5 : 0, taken = {}, away = {}, soft = {};
    for(const m of state.members){
      const own = busy[m.id] && busy[m.id][key] || [];
      // What they planned but could move only counts when choosing who has time.
      taken[m.id] = own.filter(s=>s[2] !== 2).map(s=>[s[0],s[1]]);
      soft[m.id] = own.filter(s=>s[2] === 2).map(s=>[s[0],s[1]]);
      // Asleep or doing chores at home, they are still there for a child.
      away[m.id] = own.filter(s=>s[2] === 1).map(s=>[s[0],s[1]]);
    }
    const take = (id,start,end)=>{ if(taken[id]) taken[id].push([start,end]); };
    // The car is planned like one more person who can only be in one place.
    const needs = (item,ids)=>{ if(!item.uses) return ids; const id = `uses:${item.uses}`; taken[id] = taken[id] || []; return ids.concat(id); };
    const freeAt = (ids,start,end)=>ids.every(id=>!taken[id] || familyFreeFor(taken[id],start,end));
    const markOf = (item,on)=>state.marks[`${item.id}|${on}`] || null;
    const people = item=>item.who.length ? item.who : state.members.map(m=>m.id);
    const events = [], jobs = [];
    for(const each of items){
      // An order meant for the next time does not count today.
      const item = each.before && byId[each.before] && !familyBeforeOn(each,key,byId) ? Object.assign({},each,{before:'',right:false}) : each;
      if(item.kind === 'event'){ if(!item.by && familyOccursOn(item,key,ctx)) events.push({item,on:key}); continue; }
      let on = familyOccursOn(item,key,ctx) ? key : null;
      if(on == null && isToday && item.repeat === 'once' && item.date < key) on = item.date;
      if(on == null) continue;
      const mark = markOf(item,on);
      if(mark && (mark.done ? familyDayKey(mark.done) !== key : familySkipped(mark,key))) continue;
      jobs.push({item,on,done:Boolean(mark && mark.done)});
    }

    // Someone whose day we do not know is asked only when nobody else can.
    // Whose it is: a choice made by hand, then what was settled before if it
    // still works, then the person whose turn it is, then whoever has least.
    const settle = (item,on,fits,over)=>{
      const mark = markOf(item,on), any = item.doers.indexOf('auto') >= 0, slot = `${item.id}|${on}`;
      if(!item.doers.length) return '';
      if(mark && mark.doer) return mark.doer;
      if(item.doers.indexOf('any') >= 0) return 'any';
      if(mark && mark.done && !any) return familyDoerOn(item,on,null);
      if(item.doers.length === 1 && !any){
        // Only one person may do it. If their day has no room, better said now.
        const id = item.doers[0], waits = item.before && byId[item.before] && byId[item.before].latest != null;
        if(!over && !waits && !(mark && mark.done) && busy[id] && !fits(id)) out.stuck.push(slot);
        return id;
      }
      const turn = any ? '' : familyDoerOn(item,on,null);
      const able = any ? adults.map(m=>m.id) : item.doers.filter(id=>load[id] != null);
      const before = kept('doers',slot,item), sure = able.filter(id=>busy[id] && fits(id)), free = sure.length ? sure : able.filter(id=>!busy[id]);
      const easy = free.filter(id=>!busy[id] || fits(id,true));
      let pick = '';
      if(before && free.indexOf(before) >= 0) pick = before;
      else if(turn && free.indexOf(turn) >= 0) pick = turn;
      else pick = (easy.length ? easy : free).slice().sort((a,b)=>load[a] - load[b] || able.indexOf(a) - able.indexOf(b))[0] || '';
      if(!pick){ if(!over && !(mark && mark.done)) out.stuck.push(slot); return turn; }
      if(pick !== turn) out.doers[slot] = [pick,item.edited];
      return pick;
    };

    // Fixed events first: nothing moves them.
    events.sort((a,b)=>familyStartOn(a.item,key) - familyStartOn(b.item,key) || (a.item.id < b.item.id ? -1 : 1));
    const loose = [];
    for(const event of events){
      const item = event.item, start = familyStartOn(item,key), end = start + familyDurationOn(item,key);
      const doer = settle(item,key,(id,all)=>freeAt([id],start,end) && (!all || familyFreeFor(soft[id] || [],start,end)),isToday && nowMinute >= start);
      if(doer && load[doer] != null) load[doer] += end - start;
      event.people = needs(item,people(item).concat(doer && doer !== 'any' && people(item).indexOf(doer) < 0 ? [doer] : []));
      if(item.latest != null && !(item.changes[key] && item.changes[key].start != null)){ event.start = start; event.end = end; loose.push(event); continue; }
      if(item.uses && !(isToday && nowMinute >= start) && !freeAt([`uses:${item.uses}`],start,end)) out.stuck.push(`${item.id}|${key}`);
      for(const id of event.people) take(id,start,end);
    }
    // Then who does the jobs, hardest deadline first, each in a gap of their day.
    const spot = {};
    for(const job of jobs) job.end = familyLatestEnd(job.item,key,byId,ctx,null);
    jobs.sort((a,b)=>(a.end == null ? 9999 : a.end) - (b.end == null ? 9999 : b.end) || (a.item.id < b.item.id ? -1 : 1));
    for(const job of jobs){
      const {item,on} = job, win = familyWindow(item,key,byId,ctx,null), from = Math.max(floor,win.from == null ? FAMILY_DAY_START : win.from), to = win.to == null ? FAMILY_DAY_END : win.to;
      const both = id=>needs(item,[id]).reduce((list,x)=>list.concat(taken[x] || []),[]);
      job.doer = settle(item,on,(id,all)=>job.done || familyFirstFree(all ? both(id).concat(soft[id] || []) : both(id),from,to,win.duration) != null,to - win.duration < floor);
      if(!job.doer || job.doer === 'any' || load[job.doer] == null) continue;
      load[job.doer] += win.duration;
      if(job.done || (win.to == null && win.from == null)) continue;
      const at = familyPlace(win.duration,from,Math.max(to,from + win.duration),both(job.doer),win.late);
      spot[item.id] = [needs(item,[job.doer]),at,at + win.duration];
    }
    const doersOf = job=>familyTogether(job.item,state.members) ? people(job.item) : [job.doer];
    // Settled times are firm, so no two of one person's may meet.
    const held = {}, hold = (ids,start,end)=>{ for(const id of ids) (held[id] = held[id] || []).push([start,end]); };
    const open = (ids,start,end)=>freeAt(ids,start,end) && ids.every(id=>familyFreeFor(held[id] || [],start,end));
    // Where in their day whoever does it could. What anyone may do needs one person who can.
    const mayOf = job=>{
      const own = room(job.item,key), by = own && own.by || {};
      if(!own) return null;
      if(familyTogether(job.item,state.members)) return own.at;
      if(job.doer === 'any' && Object.keys(by).length) return Array.from({length:288},(_,n)=>Object.keys(by).some(id=>by[id][n] != null) ? 0 : null);
      return by[job.doer] || null;
    };
    // When could this job be done at the earliest?
    const finish = (job,trail)=>{
      if(job.done) return 0;
      const told = out.times[`${job.item.id}|${key}`];
      if(told) return told[0] + familyDurationOn(job.item,key);
      let from = Math.max(floor,familyFromOn(job.item,key) == null ? 0 : familyFromOn(job.item,key));
      for(const other of jobs) if(other.item.before === job.item.id && trail.indexOf(other.item.id) < 0) from = Math.max(from,finish(other,trail.concat(other.item.id)));
      const length = familyDurationOn(job.item,key), ids = doersOf(job), may = mayOf(job);
      for(let at = Math.ceil(from / 5) * 5;at + length <= 1440;at += 5) if((!may || may[at / 5] != null) && freeAt(ids,at,at + length)) return at + length;
      return from + length;
    };
    // What people do together: when it suits them all best. It can change while it is
    // far off; the nearer it comes the more it is an appointment.
    const together = only=>{
    const calm = Object.assign({},ctx,{after:null}), joint = jobs.filter(job=>!job.done && !out.times[`${job.item.id}|${key}`] && familyTogether(job.item,state.members)), queue = [];
    const queued = (job,trail)=>{ if(queue.indexOf(job) >= 0 || trail.indexOf(job) >= 0) return; for(const other of joint) if(other.item.before === job.item.id) queued(other,trail.concat(job)); queue.push(job); };
    // Whoever has the least choice goes first. Counted over the whole day, so the order
    // does not change while the day goes by.
    const choice = job=>{
      const own = room(job.item,key), win = familyWindow(job.item,key,byId,calm,null), from = win.from == null ? FAMILY_DAY_START : win.from, to = (win.to == null ? FAMILY_DAY_END : win.to) - win.duration;
      let count = 0;
      for(let t = Math.ceil(from / 5) * 5;t <= to;t += 5) if(!own || own.at[t / 5] != null) count += 1;
      return count;
    };
    for(const [,job] of joint.map(job=>[choice(job),job]).sort((a,b)=>a[0] - b[0])) queued(job,[]);
    // The times the others were told are spoken for; near ones, and those chosen by hand,
    // even when somebody finds no other time.
    const said = queue.map(({item})=>{
      const pin = familyPinOn(item,key), told = kept('times',`${item.id}|${key}`,item), at = pin != null ? pin : told;
      return at == null ? null : {item,at,end:at + familyDurationOn(item,key),firm:pin != null || isToday && told - nowMinute <= FAMILY_FIRM,ids:needs(item,people(item))};
    }).filter(Boolean);
    const spoken = (item,ids,start,end,pins)=>said.some(s=>s.item !== item && !out.times[`${s.item.id}|${key}`] && (s.firm || !pins) && s.at < end && s.end > start && s.ids.some(id=>ids.indexOf(id) >= 0));
    for(const {item,on} of queue){
      if(only && !only(item)) continue;
      const slot = `${item.id}|${key}`, win = familyWindow(item,key,byId,calm,null), own = room(item,key), hours = item.hours || {}, absent = own ? own.out : [], going = people(item).filter(id=>absent.indexOf(id) < 0), ids = needs(item,going.length ? going : people(item)), length = win.duration;
      // Hours too wide to call them a wish still hold.
      const begins = win.from != null ? win.from : !hours.allowedTimeStartAnchor && hours.allowedTimeStart != null ? hours.allowedTimeStart : null, ends = win.to != null ? win.to : !hours.allowedTimeEndAnchor && hours.allowedTimeEnd != null ? hours.allowedTimeEnd : null;
      const first = own && own.bound ? own.at.findIndex(c=>c != null) * 5 : FAMILY_DAY_START, opens = own && own.bound ? Math.max(begins || 0,first) : begins == null ? first : begins, to = ends == null ? own && own.bound ? 1440 : Math.max(FAMILY_DAY_END,opens + length) : ends;
      // Without hours of its own it is over by the evening, or later when nothing else suits.
      // Over before what waits for it starts, where that has its time already.
      const next = out.times[`${item.before}|${key}`], cap = next ? next[0] : 1440, most = Math.min(cap,ends == null && own ? Math.max(to,FAMILY_DESK_LATE) : to);
      const pin = familyPinOn(item,key), pinned = pin != null && nowMinute * isToday <= pin + length + 15 ? pin : null;
      // Their plans were made around the time they were told, so that one costs nothing.
      const plans = [];
      for(const id of ids){
        const plan = (state.plans || {})[id];
        const add = (start,end,till)=>{ if(start != null && end != null) plans.push([start,end,till === -1 || till != null && till - start < 30 ? 3 : 1]); };
        for(const c of plan && plan.days && plan.days[key] || []) if(c[0] !== 'busy' && !(c[6] & 1) && !(own && own.beside[id] && own.beside[id].indexOf(String(c[1]).split('~')[0]) >= 0)) add(c[4],c[5],c[8]);
        for(const other of Object.keys(plan && plan.fam || {})){
          const cut = other.lastIndexOf('|'), thing = byId[other.slice(0,cut)];
          if(other.slice(cut + 1) === key && thing && thing.id !== item.id && thing.kind === 'job' && thing.before !== item.id && item.before !== thing.id && !familyTogether(thing,state.members)) add(plan.fam[other][0],plan.fam[other][1],plan.fam[other][3]);
        }
      }
      const given = t=>own ? own.at[Math.floor(t / 5)] : 0;
      const likes = own && own.likes != null ? own.likes : item.pref && !item.pref.preferredTimeStartAnchor && item.pref.preferredTimeStart != null ? item.pref.preferredTimeStart : null;
      const cost = t=>plans.reduce((sum,p)=>sum + Math.max(0,Math.min(p[1],t + length) - Math.max(p[0],t)) * p[2],0) + (likes == null ? (t - opens) / 10 : Math.abs(t - likes) / 2) + (given(t) || 0);
      const ready = events.reduce((late,e)=>e.item.before === item.id ? Math.max(late,familyStartOn(e.item,key) + familyDurationOn(e.item,key)) : late,
        jobs.reduce((late,job)=>job.item.before === item.id && !job.done ? Math.max(late,finish(job,[job.item.id])) : late,0));
      const fits = t=>t + length <= most && open(ids,t,t + length) && given(t) != null, told = kept('times',slot,item);
      let at = pinned != null ? pinned : null;
      if(at == null && told != null && ready <= told && told >= opens && fits(told) && !spoken(item,ids,told,told + length,true) && nowMinute * isToday <= told + length + 15) at = told;
      const settled = at != null && (pinned != null || isToday && told - nowMinute <= FAMILY_FIRM);
      if(!settled){
        // In quarters of an hour, so it does not creep along with the clock.
        const soonest = Math.max(ready,floor), start = soonest > opens ? Math.ceil(soonest / FAMILY_DESK_STEP) * FAMILY_DESK_STEP : Math.ceil(opens / 5) * 5;
        let best = null;
        // Rather than no time at all, one that somebody else then makes way for.
        for(const [until,pins] of at == null ? [[Math.min(to,cap),false],[most,false],[Math.min(to,cap),true],[most,true]] : [[Math.min(to,cap),false]]) for(const step of [FAMILY_DESK_STEP,5]) if(best == null) for(let t = start;t + length <= until && (best == null || step === FAMILY_DESK_STEP);t = Math.floor(t / step) * step + step) if(fits(t) && !spoken(item,ids,t,t + length,pins) && (best == null || cost(t) < cost(best))) best = t;
        // Only for something clearly better are people told another time, and on the
        // day itself only for something much better.
        if(best != null && (at == null || cost(best) + FAMILY_DESK_STEP * (isToday ? 4 : 1) < cost(at))) at = best;
      }
      if(at == null){ if(most - length >= floor) out.stuck.push(slot); continue; }
      out.times[slot] = [at,item.edited];
      for(const id of ids) take(id,at,at + length);
    }
    };
    // Before "right after", what those wait for.
    const linked = item=>item.right || jobs.some(job=>!job.done && job.item.right && job.item.before === item.id);
    const leads = (item,trail)=>{ const next = jobs.find(job=>!job.done && job.item.id === item.before && trail.indexOf(job.item.id) < 0); return Boolean(next) && (linked(next.item) || leads(next.item,trail.concat(next.item.id))); };
    together(item=>!linked(item) && leads(item,[item.id]));
    // "Right after": one moment where each in turn has room, as early as possible.
    for(const head of jobs){
      if(head.done || !head.item.right || jobs.some(job=>!job.done && job.item.right && job.item.before === head.item.id)) continue;
      const chain = [head];
      for(let next = head;next.item.right;){
        next = jobs.find(job=>job.item.id === next.item.before && !job.done && chain.indexOf(job) < 0);
        if(!next) break;
        chain.push(next);
      }
      const last = chain[chain.length - 1].item;
      // Straight before something with a set time: then that says when, as late as it can be.
      const until = last.right && events.find(e=>e.item.id === last.before);
      if(until ? until.item.latest != null : chain.length < 2 || last.before && byId[last.before] && last.right) continue;
      const wins = chain.map(job=>familyWindow(job.item,key,byId,ctx,null));
      const may = chain.map(mayOf);
      // Each may wait for something else as well.
      const ready = chain.map(job=>jobs.reduce((late,other)=>other.item.before === job.item.id && !other.done && chain.indexOf(other) < 0 ? Math.max(late,finish(other,[job.item.id])) : late,0));
      const works = (t,all)=>{
        for(let n = 0,at = t;n < chain.length;at += wins[n].duration,n++){
          const own = chain[n].item, end = at + wins[n].duration, id = chain[n].doer;
          if(at < ready[n] && !(isToday && nowMinute > t) || may[n] && at < 1440 && may[n][Math.floor(at / 5)] == null || (familyFromOn(own,key) != null && at < familyFromOn(own,key)) || (familyToOn(own,key) != null && end > familyToOn(own,key)) || !open(needs(own,doersOf(chain[n])),at,end) || (all && soft[id] && !familyFreeFor(soft[id],at,end))) return false;
        }
        return true;
      };
      const length = wins.reduce((sum,win)=>sum + win.duration,0), told = kept('times',`${head.item.id}|${key}`,head.item);
      // Under way counts as kept: the first one may be being done right now.
      let at = told != null && told + wins[0].duration + 15 >= (isToday ? nowMinute : 0) && works(told) ? told : null;
      // A time chosen by hand for one of them says when the others are.
      let ahead = 0, pinned = null;
      for(let n = 0;n < chain.length;ahead += wins[n].duration,n++){ const pin = familyPinOn(chain[n].item,key); if(pinned == null && pin != null && pin >= ahead && nowMinute * isToday <= pin + wins[n].duration + 15) pinned = pin - ahead; }
      // Not when what comes first should have begun by then and has not.
      if(pinned != null && isToday && pinned < nowMinute && !(told === pinned && at != null)) pinned = null;
      if(pinned != null) at = pinned;
      if(until){
        const best = familyStartOn(until.item,key) - length;
        if(pinned == null && at !== best && !(isToday && at != null && nowMinute >= at)) at = null;
        for(let t = best;at == null && t >= floor;t -= 5) if(works(t)) at = t;
      }else for(const [until,all] of [[FAMILY_DAY_END,true],[FAMILY_DAY_END,false],[FAMILY_DESK_LATE,false]]) for(let t = Math.max(floor,FAMILY_DAY_START);at == null && t + length <= until;t += 5) if(works(t,all)) at = t;
      if(at == null) continue;
      for(let n = 0;n < chain.length;n++){
        const own = chain[n].item;
        out.times[`${own.id}|${key}`] = [at,own.edited];
        spot[own.id] = [needs(own,doersOf(chain[n])),at,at + wins[n].duration];
        hold(spot[own.id][0],at,at + wins[n].duration);
        at += wins[n].duration;
      }
    }
    together();
    // A full day drops what fits worst. Not what somebody else counts on.
    const chained = job=>jobs.some(other=>other.item.before === job.item.id) || events.some(e=>e.item.before === job.item.id || job.item.before === e.item.id) || jobs.some(other=>job.item.before === other.item.id);
    const first = (job,seen)=>jobs.reduce((n,other)=>other.item.before === job.item.id && seen.indexOf(other) < 0 ? Math.max(n,1 + first(other,seen.concat(other))) : n,0);
    for(const job of jobs.filter(job=>!job.done && chained(job)).map(job=>[first(job,[job]),job]).sort((a,b)=>a[0] - b[0]).map(entry=>entry[1])){
      const {item,on,doer} = job, slot = `${item.id}|${key}`, plan = (state.plans || {})[doer], member = state.members.find(m=>m.id === doer);
      if(out.times[slot] || !member || !busy[doer]) continue;
      const told = kept('times',slot,item);
      // Where one person's work waits for another's, everybody goes by one time: the one
      // their own plan has as long as the order allows it, and it stays.
      // Not before their plan has seen the news: a first guess would stay.
      // A plan of this screen says itself what it knew; a phone's clock may be ahead of ours.
      const sees = Boolean(plan) && (Boolean(plan.sig) || plan.at >= item.edited || ((plan.fam || {})[`${item.id}|${on}`] || [])[2] >= item.edited) && knows(member,plan);
      const across = Boolean(told != null || sees) && jobs.some(other=>!other.done && other.doer !== doer && other.doer !== 'any' && (other.item.before === item.id || item.before === other.item.id));
      if(told == null && !across && familyPinOn(item,key) == null && !(plan && plan.days && (plan.days[key] || []).length && !(plan.fam || {})[`${item.id}|${on}`] && sees)) continue;
      const win = familyWindow(item,key,byId,ctx,null), ids = needs(item,[doer]), length = win.duration;
      // Not before what it waits for is over; if it is being done already, so be it.
      const after = jobs.reduce((late,other)=>other.item.before === item.id && !other.done && out.times[`${other.item.id}|${key}`]
        ? Math.max(late,out.times[`${other.item.id}|${key}`][0] + familyDurationOn(other.item,key)) : late,0);
      // One that has no time yet is over at the earliest when its person could be done.
      const from = jobs.reduce((late,other)=>other.item.before === item.id && !other.done ? Math.max(late,finish(other,[item.id])) : late,Math.max(floor,win.from == null ? FAMILY_DAY_START : win.from));
      const own = across && room(item,key), may = own && own.by && own.by[doer] || null, can = t=>!may || t >= 0 && t < 1440 && may[Math.floor(t / 5)] != null;
      // Over before what waits for it starts, where that has its time already.
      const next = across && out.times[`${item.before}|${key}`], latest = next ? next[0] : 1440;
      const to = Math.min(latest,win.to == null ? FAMILY_DAY_END : win.to), most = across && (win.to == null || win.open) ? Math.min(latest,Math.max(to,FAMILY_DESK_LATE)) : to, fits = t=>t >= (told === t ? after : from) && t + length <= most && can(t) && open(ids,t,t + length);
      // Kept while it is being done, and never earlier than what it waits for.
      let at = told != null && told + length + 15 >= (isToday ? nowMinute : 0) && (win.after == null || told >= win.after) && fits(told) ? told : null;
      // Chosen by hand on somebody's phone.
      const pin = familyPinOn(item,key);
      if(pin != null && nowMinute * isToday <= pin + length + 15) at = pin;
      const cell = across && plan && plan.fam && plan.fam[`${item.id}|${on}`];
      if(at == null && cell && cell[2] >= item.edited && fits(cell[0])) at = cell[0];
      const cost = t=>(t - from) / 10 + (may && may[Math.floor(t / 5)] || 0);
      let best = null;
      for(const [until,all] of [[to,true],[to,false],[most,false]]) if(best == null) for(let t = Math.ceil(from / 5) * 5;at == null && t + length <= until && (may || best == null);t += 5) if(fits(t) && (!all || familyFreeFor(soft[doer] || [],t,t + length)) && (best == null || cost(t) < cost(best))) best = t;
      if(at == null) at = best;
      if(at == null){ if(across && most - length >= floor) out.stuck.push(slot); continue; }
      out.times[slot] = [at,item.edited];
      spot[item.id] = [ids,at,at + length];
      hold(ids,at,at + length);
    }
    // An event that can wait starts when its jobs are done and everyone is there.
    for(const event of loose){
      const {item,start,end,people:who} = event, length = end - start, slot = `${item.id}|${key}`;
      const waiting = jobs.filter(job=>job.item.before === item.id && !job.done), was = kept('starts',slot,item);
      let at = start;
      if(isToday && nowMinute >= start && !waiting.length){
        // Under way, or over: a time already moved to stays, nothing else changes.
        if(was != null) at = was;
      }else{
        const ready = events.reduce((late,other)=>other.item.before === item.id && other.item.id !== item.id
          ? Math.max(late,(out.starts[`${other.item.id}|${key}`] || [familyStartOn(other.item,key)])[0] + familyDurationOn(other.item,key)) : late,
          waiting.reduce((late,job)=>Math.max(late,finish(job,[job.item.id])),0));
        const fits = t=>freeAt(who,t,t + length);
        if(ready > start || !fits(start)){
          at = null;
          for(let t = Math.max(start,Math.ceil(ready / FAMILY_DESK_STEP) * FAMILY_DESK_STEP);t <= item.latest;t += FAMILY_DESK_STEP) if(fits(t)){ at = t; break; }
          if(at == null){ out.stuck.push(slot); at = start; }
        }
      }
      if(at !== start) out.starts[slot] = [at,item.edited];
      for(const id of who) take(id,at,at + length);
    }
    for(const id of Object.keys(spot)) for(const who of spot[id][0]) take(who,spot[id][1],spot[id][2]);
    days.push({key,floor,taken,freeAt,needs});

    // Is there always somebody for the children? Only when we know every grown-up's day.
    if(!children.length || !adults.length || !adults.every(m=>busy[m.id])) continue;
    for(const child of children){
      const steps = [];
      for(let at = Math.max(FAMILY_GAP_FROM,floor);at < FAMILY_GAP_TO;at += 5){
        const looked = events.some(e=>{ const s = out.starts[`${e.item.id}|${key}`] ? out.starts[`${e.item.id}|${key}`][0] : familyStartOn(e.item,key); return e.people.indexOf(child.id) >= 0 && at >= s && at < s + familyDurationOn(e.item,key); })
          || !familyFreeFor(away[child.id],at,at + 5);
        const alone = !looked && adults.every(m=>!familyFreeFor(away[m.id],at,at + 5) || events.some(e=>{ const s = familyStartOn(e.item,key); return e.people.indexOf(m.id) >= 0 && e.people.indexOf(child.id) < 0 && at >= s && at < s + familyDurationOn(e.item,key); }));
        const last = steps[steps.length - 1];
        if(alone){ if(last && last[1] === at) last[1] = at + 5; else steps.push([at,at + 5]); }
      }
      for(const step of steps) if(step[1] - step[0] >= FAMILY_GAP_MIN) out.gaps.push([key,step[0],step[1],child.id]);
    }
  }
  // "Some time this week": keep the time everyone was told while it still works,
  // otherwise the first day everyone has room around the hour that was asked for.
  for(const item of wide){
    const people = item.who.length ? item.who : state.members.map(m=>m.id), last = item.latest == null ? Math.min(1435,item.start + 180) : item.latest;
    const told = prior.dates && prior.dates[item.id], before = told && told[2] === item.edited ? told : null;
    if(before && (before[0] < today || (before[0] === today && before[1] <= nowMinute))){ out.dates[item.id] = before; continue; }
    const open = days.filter(day=>day.key >= item.date && day.key <= item.by && !(item.changes[day.key] && item.changes[day.key].off));
    const ok = (day,t)=>t >= day.floor && day.freeAt(day.needs(item,people),t,t + item.duration);
    let found = null;
    const same = before && open.find(day=>day.key === before[0]);
    if(same && ok(same,before[1])) found = [same.key,before[1]];
    for(const day of found ? [] : open){
      for(let t = item.start;t <= last && !found;t += FAMILY_DESK_STEP) if(ok(day,t)) found = [day.key,t];
      if(found) break;
    }
    if(!found){
      const last = days[days.length - 1].key;
      if(open.length && item.by <= last) out.stuck.push(`${item.id}|${today}`);
      // No room yet, but the days after these are still to come.
      else if(open.length) out.dates[item.id] = [familyAddDays(last,1),item.start,item.edited];
      continue;
    }
    out.dates[item.id] = [found[0],found[1],item.edited];
    const day = open.find(d=>d.key === found[0]);
    for(const id of people.concat(item.uses ? [`uses:${item.uses}`] : [])) if(day.taken[id]) day.taken[id].push([found[1],found[1] + item.duration]);
  }
  return out;
}

if(typeof module !== 'undefined') module.exports = {familyCoordinate};
