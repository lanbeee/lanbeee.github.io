// The shared display as everybody's stand-in: it holds each person's own list,
// plans with the phone's real planner when the phone is away, and settles what
// takes more than one person. A child here has a device of their own.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-desk-test.js
const { chromium } = require('playwright');
const { createShareRelay } = require('./helpers/share-relay-mock');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}
(async()=>{
  const browser = await chromium.launch({headless:true}), relay = createShareRelay();
  const open = async(path = '',size = {width:390,height:844})=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:size});
    await relay.attach(context);
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.setDefaultTimeout(20000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    page.on('console',m=>{ if(/planning failed/.test(m.text())){ fail += 1; console.error(m.text()); } });
    page.on('dialog',dialog=>dialog.accept());
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(new URL(path,baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const [sam,noor,ali,screen] = await Promise.all([open(),open(),open(),open('family-display.html',{width:1024,height:600})]);
  const phones = [sam,noor,ali];
  const sync = page=>page.evaluate(async()=>{ await familySyncNow(); if(typeof familyApply === 'function')familyApply(); await familySyncNow(); });
  const all = async()=>{ for(const page of [...phones,screen]) await sync(page); };
  // Lets the screen's planner run to the end.
  const desk = async()=>{
    await screen.evaluate(()=>{ screenDeskNews += 1; screenPlan(); });
    // It takes as long as it takes on a busy computer; the screen's clock waits.
    for(let n = 0;n < 80;n++){
      await screen.clock.runFor(3100);
      await screen.waitForFunction(()=>!screenDesk,null,{polling:20,timeout:60000});
      if(await screen.evaluate(()=>!screenDeskTimer)) break;
    }
    await screen.evaluate(()=>familySyncNow().catch(()=>{}));
  };
  const rows = (page,n = 0)=>page.evaluate(n=>{ const d = familyDay(familyState(),familyAddDays(familyDayKey(Date.now()),n),Date.now()); return d.timed.concat(d.anytime).map(r=>({id:r.id,name:r.name,start:r.start,end:r.end,doer:r.doer,done:r.done,who:r.who,own:Boolean(r.own),needs:r.needs,moved:r.moved})); },n);
  const row = async(page,name,n)=>(await rows(page,n)).find(r=>r.name === name);
  const has = (page,name)=>page.evaluate(n=>load().some(h=>h.name === n),name);
  const every = {repeat:'weekly',days:[0,1,2,3,4,5,6],date:'2026-12-01'};

  // ---- three people with their own Tings, and a screen ----
  await sam.evaluate(async()=>{
    save(normalize([
      {name:'Gym',type:'keepup',target:1,durationMinutes:45,logs:[]},{name:'Oil change',type:'task',dueDate:new Date(2026,11,29).getTime(),durationMinutes:60,logs:[],note:'secret note'},
      {name:'Diary',type:'keepup',target:1,durationMinutes:15,logs:[],showOnSharedDisplay:false}
    ]));
    saveSortSettings({...loadSortSettings(),blockedTimes:[{label:'Sleep',start:1380,end:360,days:[]},{label:'Work',start:600,end:1020,days:[]}]});
    await familyCreate('Sam');
    await familyPutMember(familyNewMember('Ali',{emoji:'🧸',care:true}));
  });
  await screen.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('join-code').textContent));
  const admit = async(device,kind,pick)=>{
    const [pairingId,request] = [...relay.pairings.entries()].pop();
    const code = await device.evaluate(()=>(document.getElementById('join-code') || document.getElementById('family-join-code')).textContent);
    await sam.evaluate(({pairingId,key,kind})=>{ void openFamilyApproval({pairingId,displayPublicKey:key,kind}); },{pairingId,key:request.displayPublicKey,kind});
    if(pick) await pick();
    await sam.fill('#family-code',code);
    await sam.click('#family-dialog-ok');
    await sam.waitForFunction(()=>document.getElementById('family-dialog').hidden);
    await device.clock.runFor(2500);
  };
  await admit(screen,'s');
  await screen.waitForFunction(()=>!document.getElementById('home').hidden);
  const joinPhone = async(page,pick)=>{
    await page.evaluate(()=>{ void familyJoin(); });
    await page.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('family-join-code').textContent));
    await admit(page,'m',pick);
    await page.waitForFunction(()=>familyIsMember());
  };
  await joinPhone(noor,async()=>{ await sam.click('[data-whose=""]'); await sam.fill('#family-name','Noor'); });
  await noor.evaluate(()=>save(normalize([{name:'Yoga',type:'keepup',target:1,durationMinutes:30,logs:[]}])));
  await all();
  await joinPhone(ali,async()=>{ await sam.click('#family-whose >> text=Ali'); });
  await ali.evaluate(()=>{ save(normalize([{name:'Nap',type:'keepup',target:1,durationMinutes:60,allowedTimeStart:780,allowedTimeEnd:900,logs:[]},{name:'Read together',type:'keepup',target:1,durationMinutes:20,logs:[]}])); familySetShare(true); });
  await sam.evaluate(()=>familySetShare(true));
  await all(); await all();
  const people = await screen.evaluate(()=>familyState().members.map(m=>[m.name,Boolean(m.pid),familyIsChild(m)]));
  assert(JSON.stringify(people.sort()) === JSON.stringify([['Ali',true,true],['Noor',true,false],['Sam',true,false]]),'the child joins with their own device and stays a child',people);
  const selfOf = page=>page.evaluate(()=>Object.values(familyStore().records).filter(r=>r.scope === 'self' && r.data).length);
  assert(await selfOf(screen) === 20,'the screen holds Sam’s and Ali’s own lists, not Noor’s, who did not choose to',await selfOf(screen));
  assert(await selfOf(noor) === 0 && await selfOf(sam) === 0,'no phone is ever sent another person’s list');
  const text = await screen.evaluate(()=>JSON.stringify(familyStore().records));
  assert(!/secret note|Diary/.test(text) && /Private/.test(text),'notes stay on the phone, and a hidden item has no name on the screen');

  // ---- phones away: the screen plans ----
  await sam.evaluate(async()=>{
    const id = n=>familyState().members.find(m=>m.name === n).id, every = {repeat:'weekly',days:[0,1,2,3,4,5,6],date:'2026-12-01'};
    await familyPutItem({id:'dinner',name:'Dinner',kind:'event',start:19 * 60,latest:20 * 60 + 30,duration:45,...every});
    await familyPutItem({id:'prep',name:'Dinner prep',kind:'job',doers:[id('Noor')],before:'dinner',duration:40,...every});
    await familyPutItem({id:'trash',name:'Trash',kind:'job',doers:['any'],duration:5,...every});
    await familyPutItem({id:'cut',name:'Cut vegetables',kind:'job',doers:[id('Noor')],before:'cook',right:true,duration:30,date:'2027-01-07'});
    await familyPutItem({id:'cook',name:'Cook',kind:'job',doers:[id('Sam')],duration:45,date:'2027-01-07'});
    await familyPutItem({id:'wash',name:'Wash clothes',kind:'job',doers:[id('Noor')],before:'fold',duration:60,date:'2027-01-07'});
    await familyPutItem({id:'fold',name:'Fold clothes',kind:'job',doers:[id('Sam')],duration:20,date:'2027-01-07'});
    for(const [a,b,first,then] of [['soak','dry','Noor','Sam'],['shop','grill','Sam','Noor']]){
      await familyPutItem({id:a,name:a,kind:'job',doers:[id(first)],before:b,duration:60,from:a === 'shop' ? 1080 : null,date:'2026-12-31'});
      await familyPutItem({id:b,name:b,kind:'job',doers:[id(then)],duration:20,date:'2026-12-31'});
    }
    await familyPutItem({id:'floor',name:'Vacuum',kind:'job',doers:['auto'],duration:20,from:660,to:900,...every});
  });
  await all(); await all();
  relay.offline = true;                                     // nobody but the screen from here
  relay.offline = false; await desk();
  const first = await rows(screen);
  const gym = first.find(r=>r.name === 'Gym');
  assert(gym && gym.own && gym.start >= 1020 && gym.end <= 1380,'Sam’s gym is planned around work by the screen itself',gym);
  assert(first.find(r=>r.name === 'Nap').start >= 780 && first.find(r=>r.name === 'Nap').end <= 900,'and Ali’s nap in its own hours');
  assert(!first.some(r=>r.name === 'Yoga' || r.name === 'Private' || r.name === 'Diary'),'what someone keeps to themselves is not shown');
  assert(first.find(r=>r.name === 'Vacuum').doer === await screen.evaluate(()=>familyState().members.find(m=>m.name === 'Noor').id),'the job for whoever is free goes to Noor: Sam is at work',first.find(r=>r.name === 'Vacuum'));
  assert(first.find(r=>r.name === 'Trash').doer === 'any','the trash stays open to anyone');
  assert(await screen.evaluate(()=>Object.values(familyState().plans).every(p=>Object.keys(p.days).length <= 3)) && (await rows(screen,2)).some(r=>r.name === 'Gym') && await screen.locator('#day').textContent() === 'Tomorrow','today, tomorrow and the day after are planned, and no more');
  const cells = await screen.evaluate(()=>{ const all = Object.assign({},...Object.values(familyState().plans).map(p=>p.fam)); return ['soak','dry','shop','grill'].map(id=>all[`${id}|2026-12-31`]); });
  assert(cells.every(Boolean) && cells[1][0] >= cells[0][1] && cells[3][0] >= cells[2][1],'two days ahead each one’s own plan already waits for the other’s, whoever is planned first',cells);
  await all(); await all();
  assert(await has(noor,'Vacuum') && await has(noor,'Trash') && await has(sam,'Trash'),'phones follow: vacuuming on hers, the trash on both');
  assert(!(await sam.evaluate(()=>{ const h = load().find(x=>x.name === 'Vacuum'); return h && !h.snoozedDates.includes('2026-12-29'); })),'and not on his today');
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Trash'); h.logs.push(Date.now()); save(d); });
  await all(); await all();
  assert((await row(screen,'Trash')).done && await sam.evaluate(()=>completedOnDay(load().find(h=>h.name === 'Trash'),Date.now())),'she takes out the trash: done on the screen and on his phone');

  // ---- planning again without anything new ----
  // Only the screen's own: a phone may send its plan any time.
  const said = async act=>{ const hub = [...relay.families.values()][0], seq = hub.seq; await act(); return {wrote:[...hub.records.values()].filter(r=>r.seq > seq && r.scope === 'desk').length}; };
  // Nobody's clock may reach the next five minutes meanwhile: that is something new.
  await screen.clock.setSystemTime(new Date('2026-12-29T10:05:01'));
  await desk();
  // The phones' first plans are news, and on a busy computer they come late: have them all here first.
  for(const phone of phones){
    await phone.waitForFunction(()=>!familyPlanPending() && weekSnapshotForExport(),null,{polling:50,timeout:60000});
    await phone.evaluate(()=>familyPublishPlan(weekSnapshotForExport()));
  }
  await all();
  assert(await screen.evaluate(()=>new Set(familyRecords('plan').filter(r=>r.scope === 'plan').map(r=>r.writer)).size) === phones.length,'every phone has sent its plan');
  for(let n = 0;n < 3 && (await said(desk)).wrote;n++);
  const idle = await said(async()=>{ await screen.evaluate(()=>{ for(const r of familyRecords('plan')) if(r.scope === 'desk') r.data.sig = familyStore().records[r.rid].data.sig = 'old'; }); await desk(); });
  // One whose phone has sent its own by now is not planned here any more.
  assert(idle.wrote === 0 && await screen.evaluate(()=>familyRecords('plan').filter(r=>r.scope === 'desk').every(r=>r.data.sig !== 'old' || familyState().plans[r.data.member].at !== r.data.at)),'a plan that comes out the same is not sent again',idle);

  // ---- using the screen as a second Tings ----
  await screen.evaluate(()=>{ draw(); return tick(screenRows.find(r=>r.name === 'Gym')); });
  assert((await row(screen,'Gym')).done,'a tick shows at once');
  await screen.evaluate(()=>{ const r = screenRows.find(r=>r.name === 'Oil change'); openRow(r); document.querySelector('[data-later]').click(); });
  await desk();
  assert(!(await row(screen,'Oil change')),'"not today" takes the oil change off today');
  await sync(screen); await sync(sam);
  assert(await sam.evaluate(()=>{ const d = load(); return completedOnDay(d.find(h=>h.name === 'Gym'),Date.now()) && d.find(h=>h.name === 'Oil change').snoozedDates.includes('2026-12-29'); }),'both reach his phone');

  // ---- dinner prep runs late, with every phone away ----
  const to = async time=>{ await screen.clock.setSystemTime(new Date(time)); await desk(); };
  await to('2026-12-29T18:40:00');
  let dinner = await row(screen,'Dinner');
  assert(dinner.start === 19 * 60 + 30 && dinner.moved === 19 * 60,'prep not done at 6:40: dinner moves to 7:30 for everyone',dinner);
  await sam.clock.setSystemTime(new Date('2026-12-29T18:41:00')); await noor.clock.setSystemTime(new Date('2026-12-29T18:41:00'));
  await sync(screen); await sync(sam); await sync(noor);
  assert(await sam.evaluate(()=>load().find(h=>h.name === 'Dinner').appointment.exceptions['2026-12-29'].startMinute) === 1170,'his phone moves dinner too');
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Dinner prep'); h.logs.push(Date.now()); save(d); });
  await sync(noor); await sync(screen); await desk();
  dinner = await row(screen,'Dinner');
  assert(dinner.needs.length === 1 && dinner.needs[0].done,'she ticks prep on her phone: the screen says dinner is ready',dinner);
  assert(/ready/.test(await screen.evaluate(()=>{ draw(); return document.getElementById('list').innerText; })),'in words');
  await sync(sam);
  assert((await row(sam,'Dinner')).needs[0].done,'and so does his phone');

  // ---- how far things may move along ----
  const reach = await noor.evaluate(()=>{
    const base = dayStart(Date.now()), at = m=>dayClock(base,m), [read,prayer] = normalize([{name:'Read',type:'keepup',target:1,durationMinutes:30,logs:[]},{name:'Prayer',type:'keepup',target:1,durationMinutes:10,allowedTimeStart:840,allowedTimeEnd:930,logs:[]}]);
    const row = (h,i,start,end)=>({kind:'fill',i,h,start:at(start),end:at(end),dropAt:at(start) + 1});
    return Object.values(familyReach({dayBase:base,timeline:[row(read,0,840,870),row(prayer,1,870,880)]}));
  });
  assert(JSON.stringify(reach) === '[[920,0],[890,0]]','they go by their own hours, not by whether the rest could stay where it is',reach);

  // ---- days later, still alone ----
  relay.offline = true;
  await to('2027-01-07T08:00:00');
  const later = await rows(screen), week = await rows(screen,2);
  const g = later.find(r=>r.name === 'Gym');
  assert(g && (g.end <= 600 || g.start >= 1020) && !g.done && week.some(r=>r.name === 'Gym'),'nine days without a phone it still plans its days',g);
  assert(later.find(r=>r.name === 'Oil change'),'and the oil change is still waiting to be done');
  const pair = name=>later.find(r=>r.name === name);
  assert(pair('Cook').start === pair('Cut vegetables').end && (pair('Cook').end <= 600 || pair('Cook').start >= 1020),'her cutting, then his cooking right after, at a time he is not at work',[pair('Cut vegetables'),pair('Cook')]);
  assert(later.find(r=>r.name === 'dry') && pair('dry').start >= pair('soak').end,'what was left undone since keeps its order today',[pair('soak'),pair('dry')]);
  assert(pair('Fold clothes').start >= pair('Wash clothes').end,'his folding comes some time after her washing',[pair('Wash clothes'),pair('Fold clothes')]);
  await screen.evaluate(async()=>{ for(const id of ['cut','cook','wash','fold']) await familyMark(id,'2027-01-07',{done:Date.now()}); for(const id of ['soak','dry','shop','grill']) await familyMark(id,'2026-12-31',{done:Date.now()}); });
  await to('2027-01-07T20:30:00');
  const late = (await rows(screen)).find(r=>r.name === 'Gym');
  assert(late && late.start >= 20 * 60 + 30,'gym not done by evening moves later by itself',late);

  // ---- the phone comes back and leads again ----
  relay.offline = false;
  for(const page of [sam,noor,ali]) await page.clock.setSystemTime(new Date('2027-01-07T20:31:00'));
  await sync(screen); await sync(sam);
  const mine = await sam.evaluate(async()=>{
    const base = dayStart(Date.now()), h = load().find(x=>x.name === 'Gym');
    await familyPublishPlan({days:Array.from({length:7},(_,n)=>({dayBase:familyKeyDate(familyAddDays(familyDayKey(base),n)).getTime(),timeline:n ? [] : [{kind:'fill',h,start:base + 1300 * 60000,end:base + 1345 * 60000}]}))});
    // A sync that was already on its way does not have it yet.
    await familySyncNow(); await familySyncNow(); return familyState().plans[familyMe().id].at;
  });
  await sync(screen); await desk();
  assert((await row(screen,'Gym')).start === 1300,'the phone’s own times win as soon as it is back',await row(screen,'Gym'));
  assert(await screen.evaluate(at=>familyState().plans[familyState().members.find(m=>m.name === 'Sam').id].at === at,mine),'and the screen does not plan over them');

  // ---- a second screen, or a new one for a broken one ----
  const leads = joined=>screen.evaluate(async joined=>{ const f = familyStore(), rid = Object.keys(f.records).find(k=>f.records[k].scope === 'desk' && f.records[k].data.t === 'desk');
    f.records[rid].writer = 'other'; f.records[rid].updatedAt = 1; f.joinedAt = joined; f.records[rid].data.at = Date.now() - 3600000; _familyStateCache = null; return rid; },joined);
  let rid = await leads(new Date('2027-01-01').getTime());
  await desk();
  assert(await screen.evaluate(rid=>familyStore().records[rid].writer === 'other',rid),'an older screen leaves the planning to the one that does it');
  rid = await leads(new Date('2027-01-07T20:31:00').getTime());
  await desk();
  assert(await screen.evaluate(rid=>familyStore().records[rid].writer === familyStore().principalId,rid),'a screen just added takes over at once');

  // ---- nobody started it: it moves along with the clock, without any news ----
  // Only the gym is left to do, planned by his phone for 9:40.
  await screen.evaluate(()=>familyMark('trash','2027-01-07',{done:Date.now()}));
  await sync(screen); await sync(sam);
  await sam.clock.setSystemTime(new Date('2027-01-07T21:00:00'));
  await sam.evaluate(async()=>{
    const d = load(); d.find(x=>x.name === 'Oil change').logs.push(Date.now()); save(d);
    await familySyncNow();
    const base = dayStart(Date.now()), h = load().find(x=>x.name === 'Gym');
    await familyPublishPlan({days:Array.from({length:7},(_,n)=>({dayBase:familyKeyDate(familyAddDays(familyDayKey(base),n)).getTime(),timeline:n ? [] : [{kind:'fill',h,start:base + 1300 * 60000,end:base + 1345 * 60000}]}))});
    await familySyncNow(); await familySyncNow();
  });
  await screen.clock.setSystemTime(new Date('2027-01-07T21:01:00'));
  await sync(screen); await desk();
  // Only the clock moves here: no "something changed", as on a wall with the phones away.
  const clock = async(time,day = '2027-01-07')=>{
    await screen.clock.setSystemTime(new Date(`${day}T${time}`));
    await screen.evaluate(()=>{ if(!window.RealWorker){ window.RealWorker = Worker; window.runs = 0; window.Worker = class extends RealWorker{ constructor(...a){ super(...a); window.runs += 1; } }; } window.runs = 0; screenPlan(); });
    for(let n = 0;n < 20;n++){
      await screen.clock.runFor(3100);
      await screen.waitForFunction(()=>!screenDesk,null,{polling:20,timeout:60000});
      if(await screen.evaluate(()=>!screenDeskTimer)) break;
    }
    const gym = await row(screen,'Gym'), minute = await screen.evaluate(()=>familyMinuteOf(Date.now()));
    return {start:gym && gym.start,minute,runs:await screen.evaluate(()=>window.runs),waiting:await screen.evaluate(()=>Object.keys(familyStore().outbox).length)};
  };
  let at = await clock('21:39:00');
  assert(at.start === 1300 && at.runs <= 1,'planned for 9:40: at 9:39 it says so',at);
  at = await clock('21:41:00');
  assert(at.start === 1302 && at.runs === 0,'at 9:41, not started: it moved along like on the phone, without planning again',at);
  await screen.evaluate(()=>familySyncNow().catch(()=>{}));
  at = await clock('21:44:00');
  assert(at.runs === 0,'nor a little later',at);
  at = await clock('21:57:00');
  assert(at.start === 1318 && at.runs === 0 && at.waiting === 0,'at 9:57 it moved again, and nothing went over the internet for it',at);
  await sam.clock.setSystemTime(new Date('2027-01-07T21:58:00'));
  await sam.evaluate(async()=>{ setDoingNow(load().find(h=>h.name === 'Gym').hid,{startedAt:Date.now()}); await familySyncNow(); await familySyncNow(); });
  await sync(screen); await desk();
  const began = (await row(screen,'Gym')).start;
  assert(await screen.evaluate(()=>Boolean(familyRecords('self').some(r=>/doingNow/.test(r.data.j)))),'the screen knows what he is doing now');
  at = await clock('22:10:00');
  assert(began >= 1315 && at.start === began,'started on the phone: it stays where it is',[began,at]);

  // ---- it works out ahead what comes when things no longer fit ----
  // The gym can start until 9:55, then it is too late for it and the reading before sleep.
  const eve = '2027-01-08', soon = ()=>screen.evaluate(()=>({ready:screenDeskNext && familyMinuteOf(screenDeskNext.at),puts:screenDeskNext && screenDeskNext.puts.length,at:familyState().plans[familyState().members.find(m=>m.name === 'Sam').id].at}));
  await sam.clock.setSystemTime(new Date(`${eve}T21:00:00`));
  await sam.evaluate(async()=>{
    clearDoingNow();
    await familySyncNow();
    const base = dayStart(Date.now()), h = load().find(x=>x.name === 'Gym');
    await familyPublishPlan({days:Array.from({length:7},(_,n)=>({dayBase:familyKeyDate(familyAddDays(familyDayKey(base),n)).getTime(),timeline:n ? [] : [{kind:'fill',h,start:base + 1300 * 60000,end:base + 1345 * 60000}]}))});
    await familySyncNow(); await familySyncNow();
  });
  await screen.clock.setSystemTime(new Date(`${eve}T21:01:00`));
  await sync(screen); await desk();
  // As on a slow tablet: a plan takes minutes. The rest after the last one is over.
  const slow = ()=>screen.evaluate(()=>{ screenDeskTook = 180000; screenDeskRest.until = 0; });
  await clock('21:50:00',eve);
  const before = await soon();
  await slow();
  at = await clock('21:53:00',eve);
  let next = await soon();
  assert(at.runs === 1 && next.ready === 1315 && next.puts && at.start >= at.minute && next.at === before.at && at.waiting === 0,'minutes before the gym no longer fits, the next plan is ready; nothing shown or sent yet',[at,before,next]);
  const minute = next.ready;
  at = await clock('21:54:00',eve);
  assert(at.runs === 0 && (await soon()).ready === minute,'and it is made once',at);
  await screen.evaluate(day=>{ screenDeskNews += 1; screenPlan(); });
  await slow();
  assert((await soon()).ready == null,'something changed: that plan is dropped');
  await clock('21:54:20',eve);
  await slow();
  at = await clock('21:54:40',eve);
  next = await soon();
  assert(next.ready === minute && at.start >= at.minute,'and made again with the change',[at,next]);
  at = await clock(`21:${minute - 1260}:01`,eve);
  next = await soon();
  assert(at.runs === 0 && next.ready == null && next.at > before.at && (at.start == null || at.start >= at.minute),'at that minute it takes over at once, without planning',[at,next]);

  // ---- changing one's mind ----
  await sam.evaluate(async()=>{ familySetShare(false); await familySyncNow(); });
  await sync(screen);
  assert(await selfOf(screen) === 10,'stop showing my plans, and my list leaves the screen',await selfOf(screen));
  console.log(`\nfamily-desk-test: ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
