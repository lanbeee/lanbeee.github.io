// A family of three: two phones, a toddler without one, and a small screen.
// Items land in each phone's own list, ticks go both ways, the screen shows the
// phone's own times, and it keeps going offline for weeks.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-sync-test.js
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
    page.setDefaultTimeout(8000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    page.on('dialog',dialog=>dialog.accept());
    // Ten in the morning on an ordinary day, whenever this runs.
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(new URL(path,baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const [sam,noor,screen] = await Promise.all([open(),open(),open('family-display.html',{width:600,height:1024})]);
  const sync = page=>page.evaluate(async()=>{ await familySyncNow(); if(typeof familyApply === 'function') familyApply(); await familySyncNow(); });
  const all = async()=>{ for(const page of [sam,noor,screen]) await sync(page); };
  const rows = page=>page.evaluate(()=>{ const d = familyDay(familyState(),familyDayKey(Date.now()),Date.now()); return d.timed.concat(d.anytime).map(r=>({name:r.name,start:r.start,end:r.end,doer:r.doer,done:r.done,who:r.who,before:r.beforeName})); });
  const row = async(page,name)=>(await rows(page)).find(r=>r.name === name);
  const item = (page,name)=>page.evaluate(n=>{ const h = load().find(x=>x.name === n); return h ? {hid:h.hid,type:h.type,start:h.allowedTimeStart,end:h.allowedTimeEnd,logs:h.logs.length,done:completedOnDay(h,Date.now()),appointment:h.appointment,days:h.allowedWeekdays,snoozed:h.snoozedDates,minutes:h.durationMinutes} : null; },name);

  // ---- setting up ----
  await sam.evaluate(async()=>{
    save(normalize([{name:'Read',type:'keepup',target:1,durationMinutes:30,logs:[]},{name:'Private thing',type:'keepup',target:1,durationMinutes:30,logs:[]}]));
    await familyCreate('Sam');
    await familyPutMember(familyNewMember('Ali',{emoji:'🧸'}));
  });
  await screen.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('join-code').textContent));
  assert(await screen.locator('#join-qr svg').count() === 1,'a new screen shows a code to scan');
  const admit = async(device,kind,name)=>{
    const [pairingId,request] = [...relay.pairings.entries()].pop();
    const code = await device.evaluate(()=>(document.getElementById('join-code') || document.getElementById('family-join-code')).textContent);
    await sam.evaluate(({pairingId,key,kind})=>{ void openFamilyApproval({pairingId,displayPublicKey:key,kind}); },{pairingId,key:request.displayPublicKey,kind});
    if(name){ await sam.click('[data-whose=""]'); await sam.fill('#family-name',name); }
    await sam.fill('#family-code','0000-0000'.replace(/0/g,'9'));
    await sam.fill('#family-code',code);
    await sam.click('#family-dialog-ok');
    await sam.waitForFunction(()=>document.getElementById('family-dialog').hidden);
    await device.clock.runFor(2500);
  };
  await admit(screen,'s');
  await screen.waitForFunction(()=>!document.getElementById('home').hidden);
  assert(true,'the screen joins with the number typed on a phone');
  await noor.evaluate(()=>{ void familyJoin(); });
  await noor.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('family-join-code').textContent)).catch(async e=>{ console.error(await noor.evaluate(()=>[document.getElementById('family-dialog').innerText,typeof qrcode])); throw e; });
  await admit(noor,'m','Noor');
  await noor.waitForFunction(()=>familyIsMember());
  await all(); await all();
  const people = await screen.evaluate(()=>familyState().members.map(m=>[m.name,Boolean(m.pid)]));
  assert(people.length === 3 && people.filter(p=>p[1]).length === 2,'the family is Sam, Ali without a phone, and Noor',people);
  assert((await noor.evaluate(()=>familyMe().name)) === 'Noor','her phone knows it is hers');
  assert((await screen.evaluate(()=>familyStore().role)) === 'display' ,'the screen may only tick things');

  // ---- dinner, and prep before it ----
  const ids = await sam.evaluate(async()=>{
    const noorId = familyState().members.find(m=>m.name === 'Noor').id, kid = familyState().members.find(m=>m.name === 'Ali').id;
    const every = {repeat:'weekly',days:[0,1,2,3,4,5,6],date:'2026-12-01'};
    const dinner = await familyPutItem({id:'dinner',name:'Dinner',emoji:'🍲',kind:'event',start:19 * 60,duration:45,...every});
    await familyPutItem({id:'prep',name:'Dinner prep',kind:'job',doers:[noorId],before:'dinner',duration:40,...every});
    await familyPutItem({id:'bins',name:'Bins out',kind:'job',doers:['any'],duration:10,repeat:'once',date:'2026-12-29'});
    await familyPutItem({id:'nap',name:'Nap',kind:'event',who:[kid],start:13 * 60,duration:60,...every});
    await familyPutItem({id:'doctor',name:'Doctor',kind:'event',who:[kid],doers:[familyMe().id],start:15 * 60,duration:30,repeat:'once',date:'2026-12-30'});
    familyApply();
    return {noorId,kid,me:familyMe().id,dinner:dinner.id};
  });
  await all(); await all();
  const [sd,nd,np,sp,kidOnPhones,doctorSam,doctorNoor] = [await item(sam,'Dinner'),await item(noor,'Dinner'),await item(noor,'Dinner prep'),await item(sam,'Dinner prep'),(await item(sam,'Nap')) || (await item(noor,'Nap')),await item(sam,'Doctor'),await item(noor,'Doctor')];
  assert(sd && nd && sd.appointment.startMinute === 1140 && nd.appointment.startMinute === 1140,'dinner is in both phones’ own plans');
  assert(np && !sp,'dinner prep is only on Noor’s phone');
  assert(np && np.end === 1140 && np.start === 960,'and has to be finished before dinner',np);
  assert(!kidOnPhones && (await row(screen,'Nap')).who[0] === ids.kid,'the toddler’s nap is on the screen, not in the parents’ lists');
  assert(doctorSam && !doctorNoor,'the doctor visit is on the phone of the parent who takes Ali');
  assert(!(await rows(screen)).some(r=>r.name === 'Read' || r.name === 'Private thing'),'private items never reach the screen');

  // ---- the phone's times ----
  const plan = page=>page.evaluate(()=>{
    const base = dayStart(Date.now()), data = load(), h = name=>({h:data.find(x=>x.name === name)});
    const at = (kind,name,start,end)=>({kind,...h(name),start:base + start * 60000,end:base + end * 60000});
    return familyPublishPlan({days:[{dayBase:base,timeline:[at('fill','Dinner prep',1050,1090),at('fill','Read',600,630),at('scheduled','Dinner',1140,1185)].filter(r=>r.h)}]});
  });
  await plan(noor); await sync(noor); await sync(screen);
  assert((await row(screen,'Dinner prep')).start === 1050,'the screen shows the time her phone picked',await row(screen,'Dinner prep'));
  await sam.evaluate(()=>{ const i = familyState().items.find(x=>x.id === 'dinner'); return familyPutItem({...i,changes:{'2026-12-29':{start:17 * 60}}}); });
  await all(); await all();
  assert((await row(screen,'Dinner prep')).end <= 1020,'dinner moved earlier: prep moves at once, before her phone replans',await row(screen,'Dinner prep'));
  assert((await item(noor,'Dinner prep')).end === 1020,'her phone gets the new deadline');
  const moved = (await item(noor,'Dinner')).appointment;
  assert(moved.exceptions['2026-12-29'].startMinute === 1020 && moved.startMinute === 1140,'only today’s dinner moved');

  // ---- ticking ----
  await screen.evaluate(()=>{ const r = screenRows.find(x=>x.name === 'Dinner prep'); return tick(r); });
  await all(); await all();
  assert((await item(noor,'Dinner prep')).done,'a tick on the screen reaches her phone');
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Dinner prep'); h.logs = []; h.lastLog = null; save(d); });
  await all(); await all();
  assert(!(await row(screen,'Dinner prep')).done,'undone on the phone is undone on the screen');
  await sam.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Bins out'); h.logs.push(Date.now()); save(d); });
  await all(); await all();
  assert((await row(screen,'Bins out')).done && (await item(noor,'Bins out')).done,'whoever takes the bins out, it is done for everyone');

  // ---- changes made the usual way, on a phone ----
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Dinner'); h.appointment.startMinute = 18 * 60 + 30; h.name = 'Family dinner'; save(d); });
  await all(); await all();
  assert((await item(sam,'Family dinner'))?.appointment.startMinute === 1110,'an ordinary edit on her phone changes dinner for everyone');
  await noor.evaluate(()=>{ const d = load(); const prep = d.find(x=>x.name === 'Dinner prep'); prep.durationMinutes = 60; save(d); });
  await sam.evaluate(()=>{ const i = familyState().items.find(x=>x.id === 'prep'); return familyPutItem({...i,name:'Cook'}); });
  await all(); await all();
  const cook = await item(noor,'Cook');
  assert(cook && cook.minutes === 60,'two people changing different parts both keep their change',cook);

  // ---- handing over ----
  await screen.evaluate(me=>familyMark('prep','2026-12-30',{doer:me}),ids.me);
  await all(); await all();
  const extra = await item(sam,'Cook'), skipped = await item(noor,'Cook');
  assert(extra && extra.type === 'task' && skipped.snoozed.includes('2026-12-30'),'one day handed over moves to the other phone',[extra,skipped && skipped.snoozed]);
  await sam.evaluate(async ids=>{ const i = familyState().items.find(x=>x.id === 'prep'); await familyPutItem({...i,doers:[ids.me,ids.noorId]}); },ids);
  await all(); await all();
  const turns = await Promise.all([sam,noor].map(p=>item(p,'Cook')));
  const day = n=>`2026-12-${29 + n}`;
  assert(turns[0].snoozed.some(k=>k === day(2)) !== turns[1].snoozed.some(k=>k === day(2)),'taking turns gives each phone its own days',turns.map(t=>t.snoozed.slice(0,3)));

  // ---- deleting, undoing, restoring ----
  await sam.evaluate(()=>{ window.kept = load(); save(kept.filter(h=>h.name !== 'Family dinner')); });
  await all(); await all();
  assert(!(await item(noor,'Family dinner')) && !(await row(screen,'Family dinner')),'deleting it on one phone removes it for the family');
  await sam.evaluate(()=>save(kept)); await all(); await all();
  assert((await item(noor,'Family dinner')) && (await row(screen,'Family dinner')),'and undo brings it back');
  const count = await sam.evaluate(()=>familyState().items.length);
  await sam.evaluate(()=>{ save([]); }); await sam.clock.runFor(1000); await all(); await all();
  const after = await sam.evaluate(()=>[familyState().items.length,load().filter(h=>h.name === 'Family dinner').length]);
  assert(after[0] === count && after[1] === 1,'clearing a phone does not clear the family',after);

  // ---- my own plans, if I want ----
  await sam.evaluate(()=>{ save(load().concat(normalize([{name:'Gym',type:'keepup',target:1,durationMinutes:45,logs:[]}]))); familyBridge().share = true; saveFamilyBridge(); });
  await sam.evaluate(()=>{ const base = dayStart(Date.now()), h = load().find(x=>x.name === 'Gym'); return familyPublishPlan({days:[{dayBase:base,timeline:[{kind:'fill',h,start:base + 700 * 60000,end:base + 745 * 60000}]}]}); });
  await sync(sam); await sync(screen);
  assert((await row(screen,'Gym'))?.start === 700,'my own plan shows once I allow it');
  await screen.evaluate(()=>{ draw(); return tick(screenRows.find(x=>x.name === 'Gym')); });
  await all(); await all();
  assert((await item(sam,'Gym')).done,'and can be ticked there');

  // ---- weeks without anyone ----
  relay.offline = true;
  await screen.clock.setFixedTime(new Date('2027-01-19T09:00:00'));
  await screen.reload({waitUntil:'load'});
  const later = await rows(screen);
  assert(['Family dinner','Cook','Nap','Gym'].every(n=>later.some(r=>r.name === n)),'three weeks offline, the screen still knows every day',later.map(r=>r.name));
  assert(await screen.locator('.row').count() >= 4 && await screen.locator('#clock').textContent() === '9','and shows it after a restart');
  await screen.evaluate(()=>tick(screenRows.find(x=>x.name === 'Cook')));
  assert((await row(screen,'Cook')).done && await screen.evaluate(()=>Object.keys(familyStore().outbox).length) === 1,'a tick made offline waits');
  relay.offline = false;
  await screen.evaluate(()=>familySyncNow());
  assert(await screen.evaluate(()=>Object.keys(familyStore().outbox).length) === 0,'and is sent once it can be');

  // ---- removing the screen ----
  await sam.evaluate(async()=>{ const d = familyStore().devices.find(x=>x.role === 'display'); await familyRemoveDevice(d.id); });
  await screen.evaluate(()=>familySyncNow().catch(()=>{}));
  assert(await screen.evaluate(()=>!familyStore() && !document.getElementById('join').hidden),'a removed screen forgets the family');

  console.log(`\nfamily-sync-test: ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
