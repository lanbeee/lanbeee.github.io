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
console.log(`\nfamily-model-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
