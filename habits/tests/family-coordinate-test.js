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
  assert(made[slot1] && made[slot1][0] === 720 && made[slot2][0] === 1000,'a job somebody waits for is not lost in a full day, and he does his when his own plan says',made);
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
// ---- done together ----
{
  const lunch = {id:'lunch',name:'Lunch',kind:'job',repeat:'weekly',days:all,date:'2026-01-01',duration:45,from:11 * 60,to:16 * 60,who:['dad','mum']}, spot = `lunch|${today}`, tomorrow = m.familyAddDays(today,1), next = `lunch|${tomorrow}`;
  const busy = {dad:{[today]:[[540,720,1]],[tomorrow]:[[540,720,1]]},mum:{[today]:[[750,780,1]],[tomorrow]:[[750,780,1]]},kid:{}};
  const st = state([lunch]);
  let desk = run(st,busy,at(8));
  assert(desk.times[spot][0] === 780 && desk.times[next][0] === 780,'lunch together goes where both are free',desk.times);
  const row = find(m.familyDay(st,today,at(8)),'lunch');
  assert(row.start === 780 && row.loose && /may still move/.test(m.familyRowText(row,st,true)),'the display says it may still move',row);
  assert(!find(m.familyDay(st,today,at(10,30)),'lunch').loose,'but not from three hours before');
  const clear = {dad:{},mum:{},kid:{}};
  desk = run(st,clear,at(8,5));
  assert(desk.times[spot][0] === 780,'a little better is no reason to tell everyone another time today',desk.times);
  const plans = {dad:{days:{[today]:[['job','x','X','',780,840,0,'',900]],[tomorrow]:[]},fam:{}}};
  st.plans = plans;
  desk = run(st,clear,at(8,10));
  assert(desk.times[spot][0] === 780,'nor is something that can move itself, when it is this near',desk.times);
  plans.dad.days[today] = [['job','x','X','',780,840,0,'',-1]];
  desk = run(st,clear,at(8,10));
  assert(desk.times[spot][0] < 736,'something that cannot move is, early in the day',desk.times);
  st.desk = Object.assign({},desk,{times:{[spot]:[780,5]}});
  desk = run(st,clear,at(10,30));
  assert(desk.times[spot][0] === 780,'and three hours before nothing like that moves it any more',desk.times);
  desk = run(st,{dad:{[today]:[[770,830,1]]},mum:{},kid:{}},at(10,30));
  assert(desk.times[spot][0] !== 780 && !desk.stuck.length,'only when one of them really cannot',desk.times);
  desk = run(st,{dad:{[today]:[[600,960,1]]},mum:{},kid:{}},at(8));
  assert(!desk.times[spot] && desk.stuck[0] === spot,'no time at all: said so',desk);
  assert(/No time suits everyone for Lunch today/.test(m.familyAlertText(st,m.familyDay(st,today,at(8)),at(8),true)),'in words');
}
{
  const lunch = {id:'lunch',name:'Lunch',kind:'job',repeat:'once',date:today,duration:45,who:['dad','mum']}, cook = {id:'cook',name:'Cook',kind:'job',repeat:'once',date:today,duration:60,doers:['mum'],before:'lunch'};
  const st = state([lunch,cook]);
  let desk = run(st,{dad:{},mum:{[today]:[[420,720,1]]},kid:{}},at(8));
  assert(desk.times[`lunch|${today}`][0] >= 780,'it waits for what comes before it',desk.times);
  const pinned = state([{...lunch,changes:{[today]:{start:1000}}},cook]);
  desk = run(pinned,free,at(8));
  assert(desk.times[`lunch|${today}`][0] === 1000 && !find(m.familyDay(pinned,today,at(8)),'lunch').loose,'a time chosen by hand holds',desk.times);
  // Her phone runs a few minutes ahead of this screen, which planned her day just now.
  const wash = {id:'wash',name:'Wash',kind:'job',repeat:'once',date:today,duration:30,doers:['mum'],before:'dry',edited:at(8,5)}, dry = {id:'dry',name:'Dry',kind:'job',repeat:'once',date:today,duration:30,doers:['dad'],edited:at(8,5)}, ahead = state([wash,dry]);
  for(const [id,own] of [['mum','wash'],['dad','dry']]) ahead.plans[id] = {at:at(8),sig:'a.b',days:{[today]:[]},fam:{[`${own}|${today}`]:own === 'wash' ? [600,630,at(8,5)] : [660,690,at(8,5)]}};
  desk = run(ahead,free,at(8));
  assert(desk.times[`wash|${today}`] && desk.times[`dry|${today}`],'a clock that runs ahead does not hold up a time for both',desk.times);
  const st2 = state([lunch]), costs = new Array(288).fill(0).map((_,n)=>n < 180 ? null : n < 200 ? 50 : 0);
  desk = familyCoordinate(st2,free,at(8),undefined,()=>({at:costs,likes:null,out:[],beside:{}}));
  assert(desk.times[`lunch|${today}`][0] === 1005,'rain keeps it off, bad weather puts it off',desk.times);
  desk = familyCoordinate(st2,{dad:{},mum:{[today]:[[420,1200,1]]},kid:{}},at(8),undefined,()=>({at:new Array(288).fill(0),likes:720,out:['mum'],beside:{}}));
  assert(desk.times[`lunch|${today}`][0] === 720,'one who leaves it out is not waited for, and it goes by the time it is liked',desk.times);
}

{
  // Two things at the best moment: whoever was told first keeps it, run after run.
  const a = {id:'a',name:'A',kind:'job',repeat:'once',date:today,duration:90}, b = {id:'b',name:'B',kind:'job',repeat:'once',date:today,duration:90}, st = state([a,b]);
  st.desk = {times:{[`b|${today}`]:[720,5],[`a|${today}`]:[1080,5]},starts:{},doers:{},dates:{},gaps:[],stuck:[]};
  const seen = [];
  for(let n = 0;n < 4;n++){ const desk = run(st,free,at(8,n * 5)); seen.push([desk.times[`a|${today}`][0],desk.times[`b|${today}`][0]].join()); }
  assert(new Set(seen).size === 1 && seen[0].endsWith(',720'),'two things done together do not swap places back and forth',seen);
  const pinned = state([a,{...b,changes:{[today]:{start:500}}}]), desk = run(pinned,free,at(8));
  assert(desk.times[`b|${today}`][0] === 500 && desk.times[`a|${today}`][0] >= 590,'and nothing takes a time chosen by hand',desk.times);
}

{
  // One can be done any time, the other only this morning: the morning goes to that one.
  const wide = {id:'any',name:'Wide',kind:'job',repeat:'once',date:today,duration:60}, tight = {id:'tight',name:'Tight',kind:'job',repeat:'once',date:today,duration:45};
  // The place is only open until ten.
  const open = item=>item.id === 'tight' ? {at:new Array(288).fill(0).map((c,n)=>n >= 108 && n * 5 + 45 <= 600 ? 0 : null),likes:null,out:[],beside:{},bound:true} : null;
  const st = state([wide,tight]), afternoon = {dad:{[today]:[[600,1080,1]]},mum:{[today]:[[600,1080,1]]},kid:{}};
  let desk = familyCoordinate(st,afternoon,at(8,55),undefined,open);
  assert(desk.times[`tight|${today}`] && desk.times[`any|${today}`] && !desk.stuck.length,'what can only be done this morning gets the morning',desk);
  // But somebody who was told a time that is near is not sent away for it.
  st.desk = {times:{[`any|${today}`]:[540,5]},starts:{},doers:{},dates:{},gaps:[],stuck:[]};
  desk = familyCoordinate(st,afternoon,at(8,30),undefined,open);
  assert(desk.times[`any|${today}`][0] === 540 && desk.stuck[0] === `tight|${today}`,'a time that is near is not given to another',desk);
}

{
  // Evening is the only time everybody has: late, but not later than eleven, and it stays.
  const film = {id:'film',name:'Film',kind:'job',repeat:'once',date:today,duration:90}, st = state([film]), slot = `film|${today}`;
  const till = end=>({dad:{[today]:[[420,end,1]]},mum:{},kid:{}}), any = ()=>({at:new Array(288).fill(0),likes:null,out:[],beside:{}});
  let desk = familyCoordinate(st,till(1230),at(8),undefined,any);
  assert(desk.times[slot] && desk.times[slot][0] === 1230,'late rather than not at all',desk);
  st.desk = desk;
  desk = familyCoordinate(st,till(1230),at(8,10),undefined,any);
  assert(desk.times[slot] && desk.times[slot][0] === 1230,'and it is still there the next time',desk);
  desk = familyCoordinate(state([film]),till(1320),at(8),undefined,any);
  assert(!desk.times[slot] && desk.stuck[0] === slot,'but not in the middle of the night',desk);
}

{
  // Straight after each other, and one of them has a time chosen by hand.
  const cook = {id:'cook',name:'Cook',kind:'job',repeat:'once',date:today,duration:60,doers:['mum'],before:'lunch',right:true}, lunch = {id:'lunch',name:'Lunch',kind:'job',repeat:'once',date:today,duration:45,changes:{[today]:{start:1000}}};
  const desk = run(state([cook,lunch]),free,at(8));
  assert(desk.times[`lunch|${today}`][0] === 1000 && desk.times[`cook|${today}`][0] === 940,'a time chosen by hand holds for what comes right before it as well',desk.times);
}

{
  // Her cooking waits for his shopping: one time for everybody, from their own plans.
  const shop = {id:'shop',name:'Shop',kind:'job',repeat:'once',date:today,duration:30,doers:['dad'],before:'cook'}, cook = {id:'cook',name:'Cook',kind:'job',repeat:'once',date:today,duration:45,doers:['mum']};
  const plan = fam=>({t:'plan',at:at(8,59),days:{[today]:[]},fam}), S = `shop|${today}`, C = `cook|${today}`, day = {dad:{},mum:{},kid:{}};
  const st = state([shop,cook],{plans:{dad:plan({[S]:[1020,1050,5]}),mum:plan({[C]:[1000,1045,5]})}});
  let desk = run(st,day,at(9));
  assert(desk.times[S][0] === 1020 && desk.times[C][0] === 1050,'he shops when his plan says, she cooks once he is back',desk.times);
  st.desk = desk; st.plans.dad = plan({[S]:[900,930,5]});
  desk = run(st,day,at(9,5));
  assert(desk.times[S][0] === 1020 && desk.times[C][0] === 1050,'and that stays, whatever a planner thinks of next',desk.times);
  desk = run(st,{...day,dad:{[today]:[[1000,1100,1]]}},at(9,10));
  assert(desk.times[S][0] + 30 <= desk.times[C][0] && (desk.times[S][0] >= 1100 || desk.times[S][0] + 30 <= 1000),'until he cannot: then both move, in order',desk.times);
  const moved = run(state([{...shop,changes:{[today]:{start:1200}}},cook],{plans:st.plans}),day,at(9));
  assert(moved.times[S][0] === 1200 && moved.times[C][0] >= 1230,'a time he chose himself counts for her too',moved.times);
}

{
  // Setting the table is right before dinner, and dinner waits for the shopping too.
  const table = {id:'table',name:'Table',kind:'job',repeat:'once',date:today,duration:10,doers:['dad'],before:'meal',right:true}, meal = {id:'meal',name:'Meal',kind:'job',repeat:'once',date:today,duration:30,doers:['dad']};
  const shop = {id:'shop',name:'Shop',kind:'job',repeat:'once',date:today,duration:20,from:1170,to:1190,doers:['mum'],before:'meal'}, desk = run(state([table,meal,shop]),{dad:{},mum:{},kid:{}},at(9));
  assert(desk.times[`meal|${today}`][0] >= 1190 && desk.times[`table|${today}`][0] === desk.times[`meal|${today}`][0] - 10,'two that go together also wait for a third',desk.times);
}

{
  // The bag is packed at eight in the evening, for school at eight the next morning.
  const daily = {kind:'job',repeat:'weekly',days:all,date:'2026-01-01'};
  const school = {id:'school',name:'School',...daily,duration:30,from:450,to:510,doers:['dad']}, bag = {id:'bag',name:'Bag',...daily,duration:10,from:1200,to:1260,doers:['mum'],before:'school'};
  const st = state([school,bag]), desk = run(st,free,at(6)), day = m.familyDay(st,today,at(6)), byId = m.familyIndex(st.items), ctx = m.familyContext(st,at(6));
  const win = m.familyWindow(st.items[1],today,byId,ctx,null), then = m.familyWindow(st.items[0],today,byId,ctx,null);
  assert(win.from === 1200 && win.to === 1260 && then.from === 450 && then.to === 510,'both keep their own hours',[win,then]);
  assert(!desk.stuck.length && !find(day,'bag').before && !find(day,'school').needs.length,'and today\'s school does not wait for tonight\'s bag',desk);
  const same = state([school,{...bag,from:420,to:480}]), row = find(m.familyDay(same,today,at(6)),'bag');
  assert(row.before === 'school','packed in the morning it does',row);
  const once = state([{...school,repeat:'once',date:today},{...bag,repeat:'once',date:today}]);
  assert(find(m.familyDay(once,today,at(6)),'bag').before === 'school','with no next time it still has to come first');
}
{
  // Anyone may open the oven, but nobody can before seven: straight after it comes the baking.
  const oven = {id:'oven',name:'Oven',kind:'job',repeat:'once',date:today,duration:10,doers:['any'],before:'bake',right:true}, bake = {id:'bake',name:'Bake',kind:'job',repeat:'once',date:today,duration:30,doers:['dad']};
  const cells = from=>Array.from({length:288},(_,n)=>n * 5 >= from ? 0 : null), rooms = {oven:{at:cells(1140),likes:null,out:[],beside:{},by:{dad:cells(1200),mum:cells(1140)}},bake:{at:cells(0),likes:null,out:[],beside:{},by:{dad:cells(0)}}};
  const desk = familyCoordinate(state([oven,bake]),{dad:{},mum:{},kid:{}},at(9),()=>true,item=>rooms[item.id] || null);
  assert(desk.times[`oven|${today}`][0] === 1140 && desk.times[`bake|${today}`][0] === 1150,'what anyone may do is set for when somebody can',desk.times);
  // Lunch for all can only be at one: what waits for it is not planned before.
  const lunch = {id:'lunch',name:'Lunch',kind:'job',repeat:'once',date:today,duration:30,before:'coffee'}, coffee = {id:'coffee',name:'Coffee',kind:'job',repeat:'once',date:today,duration:10,doers:['mum'],before:'',right:false}, cups = {id:'cups',name:'Cups',kind:'job',repeat:'once',date:today,duration:5,doers:['dad'],before:'coffee',right:true};
  const late = {lunch:{at:cells(780),likes:null,bound:true,out:[],beside:{},by:{dad:cells(780),mum:cells(780),kid:cells(780)}}};
  const set = familyCoordinate(state([lunch,coffee,cups]),{dad:{},mum:{},kid:{}},at(9),()=>true,item=>late[item.id] || null);
  assert(set.times[`lunch|${today}`][0] >= 780 && set.times[`coffee|${today}`][0] >= set.times[`lunch|${today}`][0] + 30 && set.times[`cups|${today}`][0] + 5 === set.times[`coffee|${today}`][0],'what waits for something done together is set after it',set.times);
}

{
  // He puts the second of two at ten past ten, at ten, with the first still to do.
  const wash = {id:'wash',name:'Wash',kind:'job',repeat:'once',date:today,duration:30,doers:['dad'],before:'dry',right:true}, dry = {id:'dry',name:'Dry',kind:'job',repeat:'once',date:today,duration:30,doers:['dad'],changes:{[today]:{start:610}}};
  let desk = run(state([wash,dry]),{dad:{},mum:{},kid:{}},at(10));
  assert(desk.times[`wash|${today}`][0] >= 600 && desk.times[`dry|${today}`][0] === desk.times[`wash|${today}`][0] + 30,'nothing still to do is set for a time gone by',desk.times);
  const later = state([wash,{...dry,changes:{[today]:{start:660}}}]);
  desk = run(later,{dad:{},mum:{},kid:{}},at(10));
  assert(desk.times[`wash|${today}`][0] === 630 && desk.times[`dry|${today}`][0] === 660,'with time enough it is as he said',desk.times);
  later.desk = desk;
  desk = run(later,{dad:{},mum:{},kid:{}},at(10,40));
  assert(desk.times[`wash|${today}`][0] === 630 && desk.times[`dry|${today}`][0] === 660,'and it stays while he is at it',desk.times);
}

console.log(`\nfamily-coordinate-test: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
