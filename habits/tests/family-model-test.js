// The family day engine: who, when, turns, "before" chains and long offline use.
// node tests/family-model-test.js   (pure; needs no server)
const m = require('../js/family-model.js');
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}
const people = [
  {id:'dad',name:'Sam',pid:'p1'},{id:'mum',name:'Noor',pid:'p2'},{id:'kid',name:'Ali',pid:''}
].map(m.familyNormalizeMember);
const item = raw=>m.familyNormalizeItem({id:'x',name:'x',...raw});
const all = [0,1,2,3,4,5,6];
const at = (key,h,min = 0)=>m.familyMinuteTs(key,h * 60 + min);
const state = (items,extra = {})=>({members:people,items:items.map(item),marks:{},plans:{},lastDone:{},...extra});
const today = '2026-12-29'; // a Tuesday
const find = (day,id)=>day.timed.concat(day.anytime).find(row=>row.id === id);

const dinner = {id:'dinner',name:'Dinner',kind:'event',repeat:'weekly',days:all,date:'2026-01-01',start:18 * 60 + 30,duration:45};
const prep = {id:'prep',name:'Dinner prep',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:40,before:'dinner',doers:['mum']};
const shop = {id:'shop',name:'Buy food',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:30,before:'prep',doers:['dad']};

{
  const day = m.familyDay(state([dinner,prep,shop]),today,at(today,9));
  const [d,p,s] = ['dinner','prep','shop'].map(id=>find(day,id));
  assert(d.start === 1110 && m.familyRowPeople(d,people).length === 3,'dinner is for everyone');
  assert(p.start === 1070 && p.end === 1110 && p.beforeName === 'Dinner','prep is placed right before dinner',p);
  assert(s.end === p.start && s.latest === p.start,'shopping comes before prep in turn',s);
  assert(m.familyRowPeople(p,people).join() === 'mum','prep belongs to the person doing it');
}
{
  const moved = {...dinner,changes:{[today]:{start:17 * 60}}};
  assert(find(m.familyDay(state([moved,prep]),today,at(today,9)),'prep').end === 1020,'moving dinner today moves its prep');
  assert(find(m.familyDay(state([moved,prep]),'2026-12-30',at(today,9)),'prep').end === 1110,'and only today');
  const off = {...dinner,changes:{[today]:{off:true}}};
  const day = m.familyDay(state([off,prep]),today,at(today,9));
  assert(!find(day,'dinner') && find(day,'prep').start === null,'with dinner off, prep has no deadline');
}
{
  const call = {id:'call',name:'Call',kind:'event',repeat:'once',date:today,start:17 * 60 + 45,duration:45,who:['mum']};
  const p = find(m.familyDay(state([dinner,prep,call]),today,at(today,9)),'prep');
  assert(p.end <= 1065,'prep moves ahead of something else that person has',p);
}
{
  const late = m.familyDay(state([dinner,prep]),today,at(today,17,55));
  assert(find(late,'prep').urgent && !find(late,'prep').late,'the screen speaks up when prep must start');
  assert(find(m.familyDay(state([dinner,prep]),today,at(today,18,31)),'prep').late,'and when it is overdue');
  const marks = {[`prep|${today}`]:{done:at(today,17),by:'mum'}};
  const done = find(m.familyDay(state([dinner,prep],{marks}),today,at(today,18,31)),'prep');
  assert(done.done && !done.late && !done.urgent,'not once it is done');
}
{
  const both = {...prep,doers:['mum','dad']};
  const who = [0,1,2,3].map(n=>find(m.familyDay(state([dinner,both]),m.familyAddDays(today,n),at(today,9)),'prep').doer);
  assert(who[0] !== who[1] && who[0] === who[2] && who[1] === who[3],'two people take turns',who);
  const marks = {[`prep|${today}`]:{doer:'dad'}};
  assert(find(m.familyDay(state([dinner,prep],{marks}),today,at(today,9)),'prep').doer === 'dad','one day can be handed over');
  assert(m.familyConcerns(item(prep),today,'dad',{doer:'dad'}) && !m.familyConcerns(item(prep),today,'mum',{doer:'dad'}),'the hand-over moves it between phones');
}
{
  const swim = {id:'swim',name:'Swimming',kind:'event',repeat:'weekly',days:[2],date:today,start:600,duration:60,who:['kid'],doers:['dad']};
  const it = item(swim);
  assert(m.familyConcerns(it,today,'dad') && !m.familyConcerns(it,today,'mum') && m.familyConcerns(it,today,'kid'),'a toddler event reaches the parent taking them, not the other');
  assert(!m.familyOccursOn(it,'2026-12-30',{today}) && m.familyOccursOn(it,'2027-01-05',{today}),'weekly events follow their day');
}
{
  const plan = {at:at(today,8),days:{[today]:[['job','h1','Run','🏃',420,450,2],['job','h2','Pay rent','',600,615,6],['busy','','Busy','',540,1020,0]]},
    fam:{[`prep|${today}`]:[1000,1040,0]},defs:[item({id:'h1',name:'Run',kind:'job',repeat:'weekly',days:all,from:420,to:480,duration:30}),item({id:'g',name:'Gym class',kind:'event',repeat:'weekly',days:[4],start:1140,duration:60})]};
  const s = state([dinner,prep],{plans:{mum:plan}});
  const day = m.familyDay(s,today,at(today,9));
  assert(find(day,'prep').start === 1000,'times planned on the phone are used as they are');
  assert(find(day,'p:mum:h1').start === 420,'her own plans show too');
  s.items[1].edited = plan.at + 1;
  assert(find(m.familyDay(s,today,at(today,9)),'prep').start !== 1000,'until the job is changed after that plan');
  s.marks[`p:mum:h1|${today}`] = {done:at(today,8,30),at:at(today,8,30)};
  assert(find(m.familyDay(s,today,at(today,9)),'p:mum:h1').done,'something ticked on the screen shows as done at once');
  const later = '2027-01-28'; // a Thursday, 30 days with every phone off
  const far = m.familyDay(s,later,at(later,9));
  assert(find(far,'dinner') && find(far,'prep').end === 1110 && find(far,'p:mum:h1').start === 420 && find(far,'p:mum:g').start === 1140,
    'a month later with every phone off, the day is still complete',far.timed.map(r=>[r.id,r.start]));
  assert(far.anytime.some(row=>row.name === 'Pay rent'),'and an unfinished task is still in view');
}
{
  const plants = {id:'plants',name:'Water plants',kind:'job',repeat:'every',every:10,date:'2026-12-01',doers:['any']};
  const s = state([plants],{lastDone:{plants:'2026-12-25'}});
  const days = Array.from({length:30},(_,n)=>m.familyAddDays(today,n)).filter(key=>find(m.familyDay(s,key,at(today,9)),'plants'));
  assert(days.join() === '2027-01-04,2027-01-14,2027-01-24','every 10 days counts from the last time',days);
  s.lastDone.plants = '2026-12-01';
  assert(find(m.familyDay(s,today,at(today,9)),'plants'),'overdue ones wait on today');
}
{
  const fix = {id:'fix',name:'Fix gate',kind:'job',repeat:'once',date:'2026-12-20',doers:['dad']};
  assert(find(m.familyDay(state([fix]),today,at(today,9)),'fix').key === '2026-12-20','an unfinished job stays on today');
  const marks = {'fix|2026-12-20':{done:at('2026-12-28',9)}};
  assert(!find(m.familyDay(state([fix],{marks}),today,at(today,9)),'fix'),'and leaves once done');
  const loop = [{id:'a',kind:'job',repeat:'weekly',days:all,before:'b'},{id:'b',kind:'job',repeat:'weekly',days:all,before:'a'}];
  assert(m.familyDay(state(loop),today,at(today,9)).anytime.length === 2,'two jobs waiting on each other do not hang');
}
{
  // ---- a plan nobody follows moves along with the clock, as on the phone ----
  const row = (id,start,end,till,lead = 0,flags = 2)=>['job',id,id,'',start,end,flags,'',till,lead];
  const plan = cells=>({plans:{dad:{t:'plan',at:at(today,8),days:{[today]:cells},fam:{},defs:[]}}});
  const seen = (cells,h,min,extra = {})=>{ const s = state([],{...plan(cells),...extra}); return Object.fromEntries(m.familyDay(s,today,at(today,h,min) + 2000).timed.map(r=>[r.name,r.start]).concat([['wake',m.familyWakeKey(s,at(today,h,min) + 2000)]])); };
  let d = seen([row('beard',660,690,720),row('lunch',750,765,900)],11,10);
  assert(d.beard === 671 && d.lunch === 750,'nobody started it at 11:00: at 11:10 it is for 11:11, and lunch stays',d);
  d = seen([row('beard',660,690,900),row('call',690,720,930),row('shop',727,760,960,7),['event','zuhr','zuhr','',1000,1010,0,'']],11,12);
  assert(d.beard === 675 && d.call === 705 && d.shop === 742,'with no room in between they all move, in the same order, from the coming five minutes',d);
  const before = seen([row('beard',660,690,900)],11,0).wake;
  assert(seen([row('beard',660,690,900)],11,30).wake === before,'and nothing has to be planned again for it');
  d = seen([row('beard',660,690,665),row('zuhr',690,700,-1)],11,10);
  assert(d.beard === 671 && d.zuhr === 690 && d.wake !== before,'without room it is never in the past either, but the day is planned again',d);
  d = seen([row('prayer',660,690,-1)],11,10);
  assert(d.prayer === 660 && !/prayer/.test(d.wake),'what has its own time, or was started, stays',d);
  assert(/prayer!/.test(seen([row('prayer',660,690,-1)],11,30).wake),'until it is over');
  d = seen([row('beard',660,690,900),['gap','g0','','',690,720,0,'',930,0],row('call',720,740,950)],11,14);
  assert(d.call === 735 && !('' in d),'something kept private takes its time, and is not shown',d);
  d = seen([row('beard',660,690,900,0,3),row('call',690,720,930)],11,14);
  assert(d.beard === 660 && d.call === 690,'what is done holds nothing up',d);
  // Work that can be split fills the time until something fixed: 11:40 to 4 pm.
  const fill = [row('beard',660,690,685),row('work',700,960,715,0,2).concat(15),row('maghrib',960,970,-1)];
  const at2 = (h,min)=>m.familyDay(state([],plan(fill)),today,at(today,h,min) + 2000).timed.find(r=>r.name === 'work');
  d = seen(fill,11,12);
  assert(d.work === 705 && at2(11,12).end === 960 && d.wake === seen(fill,11,0).wake,'work gets a few minutes shorter instead of needing a new plan',[d,at2(11,12)]);
  assert(at2(11,2).end === 960 && at2(11,2).start === 700,'and stays as it is while there is room');
  assert(seen(fill,11,26).wake !== before,'after a quarter of an hour the day is planned again');
}
console.log(`\nfamily-model-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
