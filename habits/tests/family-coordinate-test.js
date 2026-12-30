// What the shared display settles between people: moving dinner when its prep
// runs late, who does "anyone" jobs, stand-ins, and times nobody is with a child.
// node tests/family-coordinate-test.js   (pure; needs no server)
const m = require('../js/family-model.js');
const {familyCoordinate} = require('../js/family-coordinate.js');
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}
const people = [{id:'dad',name:'Sam',pid:'p1',order:1},{id:'mum',name:'Noor',pid:'p2',order:2},{id:'kid',name:'Ali',pid:'p3',care:true,order:3}].map(m.familyNormalizeMember);
const today = '2026-12-29', all = [0,1,2,3,4,5,6];
const at = (h,min = 0,key = today)=>m.familyMinuteTs(key,h * 60 + min);
const state = (items,extra = {})=>({members:people,items:items.map(raw=>m.familyNormalizeItem({id:'x',name:'x',edited:5,...raw})),marks:{},plans:{},lastDone:{},...extra});
const free = {dad:{},mum:{},kid:{}};
const run = (st,busy,now)=>{ const desk = familyCoordinate(st,busy,now); st.desk = desk; m.familyAttachDesk(st.items,desk); return desk; };
const find = (day,id)=>day.timed.concat(day.anytime).find(r=>r.id === id);
const dinner = {id:'dinner',name:'Dinner',kind:'event',repeat:'weekly',days:all,date:'2026-01-01',start:18 * 60 + 30,latest:20 * 60,duration:45,who:['dad','mum','kid']};
const prep = {id:'prep',name:'Dinner prep',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:40,before:'dinner',doers:['mum']};
const slot = `dinner|${today}`;

{
  const st = state([dinner,prep]), desk = run(st,free,at(9));
  assert(!Object.keys(desk.starts).length && !desk.stuck.length,'an ordinary day needs nothing settled',desk);
  const row = find(m.familyDay(st,today,at(9)),'dinner');
  assert(row.needs.length === 1 && row.needs[0].name === 'Dinner prep' && !row.needs[0].done && row.needs[0].doer === 'mum','dinner knows it waits for her prep',row.needs);
}
{
  const st = state([dinner,prep]);
  let desk = run(st,free,at(18,10));
  assert(desk.starts[slot][0] === 19 * 60,'prep not started in time: dinner moves to when it can be ready',desk.starts);
  const day = m.familyDay(st,today,at(18,10));
  assert(find(day,'dinner').start === 1140 && find(day,'dinner').moved === 1110,'and the day shows both times');
  assert(find(day,'prep').latest === 1140 && !find(day,'prep').late,'prep now counts back from the new time');
  desk = run(st,free,at(18,17));
  assert(desk.starts[slot][0] === 19 * 60,'it does not creep every minute',desk.starts);
  st.marks[`prep|${today}`] = {id:'prep',key:today,done:at(18,50),by:'mum'};
  desk = run(st,free,at(18,50));
  assert(desk.starts[slot][0] === 19 * 60,'prep done after the usual time: dinner keeps the time everyone was told',desk.starts);
  assert(find(m.familyDay(st,today,at(18,50)),'dinner').needs[0].done,'and dinner says prep is done');
  desk = run(st,free,at(19,50));
  assert(desk.starts[slot][0] === 19 * 60,'nothing moves once it is over');
  const early = state([dinner,prep],{marks:{[`prep|${today}`]:{id:'prep',key:today,done:at(17),by:'mum'}}});
  assert(!run(early,free,at(17)).starts[slot],'prep done early leaves dinner at its usual time');
}
{
  const st = state([dinner,prep]), desk = run(st,free,at(19,40));
  assert(desk.stuck.indexOf(slot) >= 0 && !desk.starts[slot],'past the latest time it says so instead of moving on',desk);
  const fixed = state([{...dinner,latest:null},prep]);
  assert(!run(fixed,free,at(18,10)).starts[slot],'an event at a set time never moves');
}
{
  const busy = {...free,dad:{[today]:[[17 * 60,19 * 60,1]]}}, st = state([dinner,prep]), desk = run(st,busy,at(9));
  assert(desk.starts[slot][0] === 19 * 60,'dinner waits until everyone is home',desk.starts);
  assert(!desk.starts['dinner|2026-12-30'],'on that day only');
  const said = state([{...dinner,changes:{[today]:{start:18 * 60}}},prep]);
  assert(!run(said,busy,at(9)).starts[slot],'a time somebody chose for the day stays');
  st.items[0].edited = 9; m.familyAttachDesk(st.items,desk);
  assert(m.familyStartOn(st.items[0],today) === 1110,'after an edit the old answer no longer counts');
}
{
  const shop = {id:'shop',name:'Buy food',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:60,before:'prep',doers:['dad']};
  const busy = {...free,dad:{[today]:[[9 * 60,17 * 60 + 30,1]]}};
  assert(run(state([dinner,prep,shop]),busy,at(9)).starts[slot][0] === 19 * 60 + 15,'shopping after work, then her prep, then dinner');
}
{
  const bins = {id:'bins',name:'Bins',kind:'job',repeat:'once',date:today,duration:10,from:19 * 60,to:20 * 60,doers:['auto']};
  const busy = {...free,dad:{[today]:[[18 * 60,21 * 60,1]]}};
  let st = state([bins]), desk = run(st,busy,at(9));
  assert(desk.doers[`bins|${today}`][0] === 'mum','"whoever is free" goes to the person who is free, never to the child',desk.doers);
  assert(find(m.familyDay(st,today,at(9)),'bins').doer === 'mum' && m.familyConcerns(st.items[0],today,'mum',null) && !m.familyConcerns(st.items[0],today,'dad',null),'and lands on her phone only');
  desk = run(st,free,at(10));
  assert(desk.doers[`bins|${today}`][0] === 'mum','it does not jump back and forth',desk.doers);
  st.marks[`bins|${today}`] = {id:'bins',key:today,doer:'dad'};
  assert(!run(st,free,at(10)).doers[`bins|${today}`] && find(m.familyDay(st,today,at(10)),'bins').doer === 'dad','a choice made by hand wins');
  const nobody = run(state([bins]),{...free,dad:{[today]:[[0,1440,1]]},mum:{[today]:[[0,1440,1]]}},at(9));
  assert(nobody.stuck.join() === `bins|${today}`,'it says when nobody can');
  assert(!run(state([bins]),free,at(21)).stuck.length,'but not about a time that has passed');
}
{
  const dishes = {id:'dishes',name:'Dishes',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:20,doers:['auto']};
  const desk = run(state([dishes]),free,at(9)), who = Object.values(desk.doers).map(x=>x[0]);
  assert(who.length === 3 && Math.abs(who.filter(x=>x === 'dad').length - who.filter(x=>x === 'mum').length) === 1,'"whoever is free" is shared out evenly',who);
  const turns = state([{...dishes,doers:['dad','mum'],from:19 * 60,to:20 * 60}]);
  const turn = m.familyDoerOn(turns.items[0],today,null), other = turn === 'dad' ? 'mum' : 'dad';
  const swapped = run(turns,{...free,[turn]:{[today]:[[18 * 60,21 * 60,1]]}},at(9));
  assert(swapped.doers[`dishes|${today}`][0] === other && Object.keys(swapped.doers).length === 1,'someone else stands in only on the day a turn does not fit',swapped.doers);
}
{
  const trash = {id:'trash',name:'Trash',kind:'job',repeat:'once',date:today,duration:5,doers:['any']}, st = state([trash]), desk = run(st,free,at(9));
  assert(!Object.keys(desk.doers).length && ['dad','mum'].every(id=>m.familyConcerns(st.items[0],today,id,null)),'"anyone" stays on everybody’s list');
  st.marks[`trash|${today}`] = {id:'trash',key:today,done:at(10),by:'mum'};
  assert(find(m.familyDay(st,today,at(10)),'trash').done,'and one tick finishes it for all');
}
{
  const only = {id:'only',name:'Sign form',kind:'job',repeat:'once',date:today,duration:30,from:600,to:720,doers:['dad']};
  const away = {...free,dad:{[today]:[[540,1020,1]]}};
  assert(run(state([only]),away,at(9)).stuck.length === 1 && !run(state([only]),free,at(9)).stuck.length,'a job only one person can do is flagged when their day has no room');
}
{
  const cut = {id:'cut',name:'Cut vegetables',kind:'job',repeat:'once',date:today,duration:30,doers:['mum'],before:'cook',right:true};
  const cook = {id:'cook',name:'Cook',kind:'job',repeat:'once',date:today,duration:45,doers:['dad']};
  const busy = {...free,mum:{[today]:[[540,660,1]]},dad:{[today]:[[690,900,1]]}}, st = state([cut,cook]), desk = run(st,busy,at(9));
  assert(desk.times[`cut|${today}`][0] === 870 && desk.times[`cook|${today}`][0] === 900,'"right after" finds a moment when she can start and he is free straight after',desk.times);
  const cooking = find(m.familyDay(st,today,at(9)),'cook');
  assert(find(m.familyDay(st,today,at(9)),'cut').start === 870 && cooking.start === 900 && cooking.needs[0].right,'and both days show it',[find(m.familyDay(st,today,at(9)),'cut').start,cooking.start,cooking.needs]);
  assert(run(st,{...free,mum:{},dad:{}},at(9,30)).times[`cut|${today}`][0] === 870,'which stays put while it still works');
  assert(run(st,busy,at(14,50)).times[`cut|${today}`][0] === 870,'also while the first one is being done');
  // Straight before something with a set time.
  const meal = {...dinner,latest:null}, near = {...prep,right:true}, when = (busy,now,extra)=>(run(state([meal,near],extra),busy,now).times[`prep|${today}`] || [])[0];
  assert(when(free,at(9)) === 1070,'"right before" a set time ends exactly when that starts',when(free,at(9)));
  assert(when({...free,mum:{[today]:[[1065,1080,1]]}},at(9)) === 1025,'or as close to it as she is free');
  assert(when(free,at(9),{desk:{times:{[`prep|${today}`]:[900,5]}}}) === 1070,'an old answer that is not next to it any more does not stay');
  assert(when(free,at(18,5)) === undefined,'and nothing is settled once it cannot be ready');
  assert(!run(state([{...cut,right:false},cook]),busy,at(9)).times[`cut|${today}`],'plain "after" leaves each planner free to choose');
  const st2 = state([{...cut,right:false},cook]), first = find(m.familyDay(st2,today,at(9)),'cut');
  // Her full day left it out: the one he waits for gets a time all the same.
  const plan = (id,fam)=>({t:'plan',at:at(8,59),days:{[today]:[['job','a','Chores','',600,660,0,'']]},fam}), slot1 = `cut|${today}`, slot2 = `cook|${today}`;
  const st3 = state([{...cut,right:false},cook],{plans:{mum:plan('mum',{}),dad:plan('dad',{[slot2]:[1000,1045,5]})}}), full = {...busy,mum:{[today]:[[540,660,1],[660,720,2]]}}, made = run(st3,full,at(9)).times;
  assert(made[slot1] && made[slot1][0] === 720 && !made[slot2],'a job somebody waits for is not lost in a full day',made);
  st3.plans.mum = plan('mum',{[slot1]:[720,750,5]});
  assert(run(st3,full,at(9,10)).times[slot1][0] === 720,'and keeps that time once her planner has it');
  const st4 = state([{...cut,right:false},cook],{plans:{mum:plan('mum',{}),dad:plan('dad',{})}}), pair = run(st4,full,at(9)).times;
  assert(pair[slot1][0] === 720 && pair[slot2][0] >= 900,'both left out: hers first, his after, each in their own gap',pair);
  assert(!Object.keys(familyCoordinate(state([{...cut,right:false},cook],{plans:{mum:plan('mum',{})}}),full,at(9),()=>false).times).length,'a plan that has not seen the latest news proves nothing');
  const past = '2026-12-27', st5 = state([{...cut,date:past},{...cook,date:past}]), due = run(st5,full,at(9)).times;
  assert(due[slot1] && due[slot2][0] === due[slot1][0] + 30 && find(m.familyDay(st5,today,at(9)),'cook').start === due[slot2][0],'an overdue pair gets its time today',due);
  const twice = [cut,cook,{...cut,id:'cut2',before:'cook2'},{...cook,id:'cook2'}], both = run(state(twice),free,at(9)).times;
  assert(both[slot1][0] !== both[`cut2|${today}`][0] && Math.abs(both[slot2][0] - both[`cook2|${today}`][0]) >= 45,'two pairs for the same two people do not land on top of each other',both);
  assert(first.latest === 21 * 60 - 45 && first.start < 600,'but the first comes early enough for the second to fit',[first.latest,first.start]);
}
{
  const swim = {id:'swim',name:'Swimming',kind:'event',repeat:'once',date:today,start:16 * 60,duration:60,who:['kid'],doers:['auto']};
  const busy = {...free,dad:{[today]:[[15 * 60,16 * 60 + 30,1]]}};
  assert(run(state([swim]),busy,at(9)).doers[`swim|${today}`][0] === 'mum','whoever is free takes the child to swimming');
}
{
  const busy = {dad:{[today]:[[9 * 60,17 * 60,1]]},mum:{[today]:[[13 * 60,14 * 60,1],[22 * 60,1440,0]]},kid:{}};
  const desk = run(state([]),busy,at(8));
  assert(JSON.stringify(desk.gaps) === JSON.stringify([[today,780,840,'kid']]),'a time nobody is free for the child is found',desk.gaps);
  const nursery = {id:'n',name:'Nursery',kind:'event',repeat:'once',date:today,start:12 * 60 + 30,duration:120,who:['kid']};
  assert(!run(state([nursery]),busy,at(8)).gaps.length,'not while the child is at nursery');
  assert(!run(state([]),{dad:busy.dad,kid:{}},at(8)).gaps.length,'and nothing is claimed about someone whose day is unknown');
  assert(m.familyDay(Object.assign(state([]),{desk}),today,at(13,30)).gaps.length === 1 && !m.familyDay(Object.assign(state([]),{desk}),today,at(15)).gaps.length,'it is shown until it has passed');
}
{
  const st = state([{id:'vac',name:'Vacuum',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:20,doers:['dad']}],{marks:{[`vac|${today}`]:{id:'vac',key:today,skip:today}}});
  assert(!find(m.familyDay(st,today,at(9)),'vac') && find(m.familyDay(st,'2026-12-30',at(9)),'vac'),'"not today" skips one day of a repeating job');
  const once = state([{id:'fix',name:'Fix tap',kind:'job',repeat:'once',date:today,duration:20,doers:['dad']}],{marks:{[`fix|${today}`]:{id:'fix',key:today,skip:today}}});
  assert(!find(m.familyDay(once,today,at(9)),'fix') && find(m.familyDay(once,'2026-12-30',at(9,0,'2026-12-30')),'fix'),'and a one-off job is back tomorrow');
}
{
  const swim = {id:'swim',name:'Swim class',kind:'event',repeat:'once',date:today,start:17 * 60,duration:60,who:['dad'],uses:'Car'};
  const shop = {id:'shop',name:'Groceries',kind:'job',repeat:'once',date:today,duration:45,from:16 * 60 + 30,to:20 * 60,doers:['mum'],uses:'car'};
  const visit = {id:'visit',name:'Visit',kind:'event',repeat:'once',date:today,start:17 * 60 + 30,duration:30,who:['mum'],uses:'car'};
  assert(!run(state([swim,shop]),free,at(9)).stuck.length,'one car, two uses that fit one after the other: fine');
  assert(run(state([swim,visit]),free,at(9)).stuck.join() === `visit|${today}`,'the car needed twice at once is said early');
  const wait = run(state([swim,{...visit,latest:19 * 60}]),free,at(9));
  assert(wait.starts[`visit|${today}`][0] === 18 * 60 && !wait.stuck.length,'and what can wait goes after the car is back',wait.starts);
}
{
  const talk = {id:'talk',name:'Plan holiday',kind:'event',repeat:'once',date:today,by:'2027-01-02',start:20 * 60,latest:21 * 60 + 30,duration:60,who:['dad','mum']};
  const busy = {...free,dad:{[today]:[[1140,1380,1]]},mum:{'2026-12-30':[[1140,1230,1]]}}, st = state([talk]), desk = run(st,busy,at(9));
  assert(desk.dates.talk.join() === '2026-12-30,1230,5','"some time this week" finds the first evening both are free',desk.dates);
  assert(!find(m.familyDay(st,today,at(9)),'talk') && find(m.familyDay(st,'2026-12-30',at(9)),'talk').start === 1230,'and shows up on that day only');
  assert(run(st,free,at(10)).dates.talk.join() === '2026-12-30,1230,5','it stays put when an earlier time opens up');
  assert(run(st,{...free,dad:{'2026-12-30':[[1200,1300,1]]}},at(10)).dates.talk.slice(0,2).join() === `${today},1200`,'and moves when the time stops working');
  const full = {}; for(let n = 0;n < 5;n++) full[m.familyAddDays(today,n)] = [[0,1440,1]];
  const later = run(state([talk]),{...free,dad:full},at(9));
  assert(later.dates.talk.slice(0,2).join() === '2027-01-01,1200' && !later.stuck.length,'no room in the days it knows: it waits for the day after them',later);
  assert(run(state([{...talk,by:'2026-12-31'}]),{...free,dad:full},at(9)).stuck.length === 1,'it says when no evening works');
}
{
  const phone = {at:10}, desk = {at:99,over:10};
  assert(m.familyPickPlan(phone,desk) === desk && m.familyPickPlan({at:11},desk).at === 11 && m.familyPickPlan(null,desk) === desk,'the screen’s plan counts until the phone sends a new one');
}
console.log(`\nfamily-coordinate-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
