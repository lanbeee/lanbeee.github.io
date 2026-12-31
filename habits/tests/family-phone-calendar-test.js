// Events from a phone's own calendar on the shared calendar: only busy times
// until their owner shows a calendar, or one event, by name.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-phone-calendar-test.js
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
  const open = async(path = '',size = {width:320,height:700})=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:size,reducedMotion:'reduce'});
    await relay.attach(context);
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.setDefaultTimeout(8000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    page.on('dialog',dialog=>dialog.accept());
    await page.clock.install({time:new Date('2026-12-29T08:00:00')});
    await page.goto(new URL(path,baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const [sam,noor,screen] = await Promise.all([open(),open(),open('family-display.html',{width:600,height:1024})]);
  const sync = page=>page.evaluate(async()=>{ await familySyncNow(); if(typeof familyApply === 'function') familyApply(); await familySyncNow(); });
  // Sam's plan as home makes it, then everybody up to date.
  const all = async()=>{
    await sam.evaluate(async()=>{ if(familyStore()) await familyPublishPlan(buildWeekAgenda(load(),sortSettings,7,{skipDropAnnotation:true})); });
    for(const page of [sam,noor,screen,sam,noor,screen]) await sync(page);
  };
  const names = (page,key)=>page.evaluate(key=>{ const d = familyDay(familyState(),key,Date.now()); return d.timed.concat(d.anytime).filter(r=>r.kind !== 'busy').map(r=>r.name).sort(); },key);
  const row = (page,key,name)=>page.evaluate(([key,name])=>{ const d = familyDay(familyState(),key,Date.now()), r = d.timed.find(r=>r.name === name); return r && {kind:r.kind,start:r.start,end:r.end,canDone:r.canDone,place:r.place}; },[key,name]);
  const D = n=>new Date(Date.UTC(2026,11,29 + n)).toISOString().slice(0,10);

  await sam.evaluate(async()=>{
    saveSortSettings({...loadSortSettings(),agendaOptimizer:false,minimalMode:true}); sortSettings = loadSortSettings();
    save(normalize([{name:'Private thing',type:'keepup',target:1,durationMinutes:30,logs:[]}]));
    await familyCreate('Sam');
  });
  const admit = async(device,kind,name)=>{
    const [pairingId,request] = [...relay.pairings.entries()].pop();
    const code = await device.evaluate(()=>(document.getElementById('join-code') || document.getElementById('family-join-code')).textContent);
    await sam.evaluate(({pairingId,key,kind})=>{ void openFamilyApproval({pairingId,displayPublicKey:key,kind}); },{pairingId,key:request.displayPublicKey,kind});
    if(name) await sam.fill('#family-name',name);
    else if(await sam.getAttribute('#family-share-mine','aria-pressed') === 'true') await sam.click('#family-share-mine');
    await sam.fill('#family-code',code);
    await sam.click('#family-dialog-ok');
    await sam.waitForFunction(()=>document.getElementById('family-dialog').hidden);
    await device.clock.runFor(2500);
  };
  await screen.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('join-code').textContent));
  await admit(screen,'s');
  await noor.evaluate(()=>{ void familyJoin(); });
  await noor.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('family-join-code').textContent));
  await admit(noor,'m','Noor');
  await noor.waitForFunction(()=>familyIsMember());

  // ---- connecting the phone's calendars, the way a person does ----
  await sam.evaluate(()=>{
    const day = (n,h,m = 0)=>new Date(2026,11,29 + n,h,m).getTime(), event = (id,calendarId,subject,start,minutes,more)=>({id:`device:${calendarId}:${id}`,calendarId,subject,start,end:start + minutes * 60000,isAllDay:false,...more});
    const weekly = n=>event(`club:${n}`,'home','Chess club',day(n,17),60,{seriesId:'device:home:club'});
    window.phoneEvents = [event('review','work','Salary review',day(0,10),60,{joinUrl:'https://meet.example.test/secret'}),event('plan','work','Planning',day(1,11),30),
      event('dentist','home','Dentist',day(0,14),45),event('vet','home','Vet',day(6,9),30),weekly(1),weekly(8)];
    window.TingsNative = {isNative:true,platform:'ios',sharingEnabled:true,calendars:{requestAccess:async()=>({granted:true}),openSettings:async()=>{},onChange:async()=>{},
      list:async()=>({calendars:[{id:'home',name:'Family',account:'iCloud'},{id:'work',name:'Work',account:'Exchange'}]}),
      read:async ids=>({complete:true,calendarIds:ids,from:dayStart(Date.now()),to:dayStart(Date.now()) + 14 * 86400000,events:phoneEvents.filter(e=>ids.includes(e.calendarId))})}};
    initDeviceCalendars(); openSettingsSheet(); syncFamilySettings();
  });
  await sam.click('#settings-family-head');
  assert(await sam.isVisible('#settings-family-calendar-connect') && !await sam.isVisible('#settings-family-calendar-hint'),'without a phone calendar there is a way to connect one');
  await sam.click('#settings-family-calendar-connect');
  await sam.click('#calendar-device-choose');
  for(const id of ['home','work']) await sam.check(`#calendar-device-list input[value="${id}"]`);
  await sam.click('#calendar-device-save');
  await sam.waitForFunction(()=>load().filter(h=>h.source === 'device').length === 6);
  await all();
  for(const [page,who] of [[noor,'the other phone'],[screen,'the screen']]) assert((await names(page,D(0))).length === 0,`at first ${who} gets no names`,await names(page,D(0)));
  assert(await noor.evaluate(()=>JSON.stringify(familyState().plans).includes('[600,660,1]')),'only that he is busy');

  // ---- showing one calendar ----
  await sam.click('#calendar-device-sharing');
  const rows = sam.locator('#settings-family-calendar-list [data-family-calendar]');
  await rows.first().waitFor();
  assert(JSON.stringify(await rows.locator('b').allTextContents()) === '["Family","Work"]' && await sam.locator('#settings-family-calendar-list [aria-pressed="true"]').count() === 0,'each phone calendar has a switch, all off');
  assert(await sam.evaluate(()=>[...document.querySelectorAll('#settings-family-calendars *')].every(n=>!n.offsetParent || n.getBoundingClientRect().right <= innerWidth)),'and it fits a 320 px phone');
  await rows.first().click();
  const said = await sam.textContent('#family-dialog');
  assert(/Show events from “Family”/.test(said) && /Everyone on the shared calendar, and every screen, will see the names and times/.test(said),'turning one on says who will see what',said);
  await sam.click('#family-dialog-cancel');
  assert(await rows.first().getAttribute('aria-pressed') === 'false','cancel leaves it off');
  await rows.first().click(); await sam.click('#family-dialog-ok');
  await sam.waitForSelector('[data-family-calendar="home"][aria-pressed="true"]');
  await all();
  for(const [page,who] of [[noor,'phone'],[screen,'screen']]){
    assert(JSON.stringify([await names(page,D(0)),await names(page,D(1)),await names(page,D(6)),await names(page,'2027-01-06')]) === '[["Dentist"],["Chess club"],["Vet"],["Chess club"]]',`the ${who} shows that calendar’s events, also next week, and nothing else`,[await names(page,D(0)),await names(page,D(1)),await names(page,D(6)),await names(page,'2027-01-06')]);
    const dentist = await row(page,D(0),'Dentist'), vet = await row(page,D(6),'Vet');
    assert(dentist?.kind === 'event' && dentist.start === 840 && dentist.end === 885 && !dentist.canDone && vet?.kind === 'event' && vet.start === 540 && !vet.canDone,'at their own times, as events and not as jobs to tick',[dentist,vet]);
  }
  const sent = await noor.evaluate(()=>JSON.stringify(familyStore().records));
  assert(!/Salary|Planning|meet\.example|Private thing/.test(sent),'names of the other calendar, links and his own list are not sent at all');

  // ---- one event, or all dates of a repeating one ----
  const detail = async name=>{ await sam.evaluate(name=>{ closeSettingsSheet(); openDetail(load().findIndex(h=>h.name === name)); },name); await sam.locator('[data-detail-tab="actions"],[data-detail-nav-btn="actions"]').first().click({timeout:1000}).catch(()=>{}); await sam.locator('#detail-calendar-sharing').scrollIntoViewIfNeeded(); };
  const pick = shows=>sam.click(`#detail-calendar-sharing [data-calendar-shows="${shows ? 1 : ''}"]`);
  const state = ()=>sam.evaluate(()=>document.querySelector('#detail-calendar-sharing .on').textContent);
  await detail('Dentist');
  assert(await state() === 'name and time' && !await sam.isVisible('#detail-calendar-sharing select'),'an event says how it is shown');
  await pick(false); await detail('Planning');
  assert(await state() === 'only busy','an event of the other calendar is only busy'); await pick(true);
  await detail('Chess club');
  assert(await sam.isVisible('#detail-calendar-sharing select') && await sam.inputValue('#detail-calendar-sharing select') === 'series','a repeating event asks which dates');
  await sam.selectOption('#detail-calendar-sharing select','occurrence'); await pick(false);
  await all();
  assert(JSON.stringify([await names(noor,D(0)),await names(noor,D(1)),await names(noor,'2027-01-06')]) === '[[],["Planning"],["Chess club"]]','one event hidden, one shown, one date of a series hidden',[await names(noor,D(0)),await names(noor,D(1)),await names(noor,'2027-01-06')]);
  await sam.evaluate(()=>{ phoneEvents.find(e=>e.subject === 'Dentist').start += 1800000; phoneEvents.find(e=>e.subject === 'Planning').subject = 'Planning 2'; return refreshDeviceCalendars(); });
  await all();
  assert(JSON.stringify([await names(noor,D(0)),await names(noor,D(1))]) === '[[],["Planning 2"]]','a change in the phone calendar keeps those choices',[await names(noor,D(0)),await names(noor,D(1))]);
  await detail('Chess club'); await sam.selectOption('#detail-calendar-sharing select','series'); await pick(false); await pick(true);
  await all();
  assert((await names(noor,D(1))).includes('Chess club'),'all dates means all of them');
  await sam.evaluate(()=>{ const h = load().find(h=>h.name === 'Chess club'); saveDeviceCalendarStyle(h,'series',{emoji:'♟️'}); saveDeviceCalendarStyle(h,'series',null); });
  assert(await sam.evaluate(()=>load().filter(h=>h.name === 'Chess club').every(h=>h.showOnSharedDisplay)),'changing its icon does not change who sees it');

  // ---- closed app, and a screen left alone ----
  const mirror = await sam.evaluate(()=>{
    const storage = nativeBackgroundSnapshot().storage, prefs = JSON.parse(storage.tings_device_calendars_v1);
    const again = reconcileDeviceCalendarSnapshot(load(),{complete:true,calendarIds:['home','work'],from:dayStart(Date.now()),to:dayStart(Date.now()) + 14 * 86400000,events:phoneEvents},{calendarIds:prefs.calendarIds,sharedIds:prefs.sharedIds,styles:JSON.parse(storage.tings_device_calendar_styles_v1),sourceId:prefs.sourceId});
    return {shared:prefs.sharedIds,changed:again.changed};
  });
  assert(mirror.shared.join() === 'home' && !mirror.changed,'the closed app knows the same choices',mirror);
  const alone = await screen.evaluate(async()=>{
    const at = new Date('2026-12-30T07:00:00').getTime(), worker = new Worker('./js/family-planner-worker.js');
    const f = JSON.parse(JSON.stringify(familyStore())), me = Object.values(f.records).find(r=>r.data?.t === 'member' && r.data.name === 'Sam').data.id;
    f.records['f'.repeat(32)] = {scope:'item',revision:1,writer:f.principalId,updatedAt:at,data:{t:'item',id:'bins',name:'Bins',emoji:'',kind:'job',who:[],doers:[me],repeat:'once',date:'2026-12-30',duration:15,edited:at,changes:{}}};
    return new Promise((resolve,reject)=>{
      const plans = []; setTimeout(()=>reject(new Error('no plan from the screen')),20000);
      worker.onmessage = event=>{ if(event.data.put?.data?.t === 'plan') plans.push(event.data.put.data); if(event.data.done){ worker.terminate(); resolve({plans:plans.filter(p=>p.member === me),error:event.data.error}); } };
      worker.postMessage({family:f,weather:{},online:false,now:at});
    });
  });
  const kept = alone.plans.at(-1);
  assert(!alone.error && kept && kept.days['2026-12-30'].filter(c=>c[0] === 'event').map(c=>c[2]).sort().join() === 'Chess club,Planning 2' && kept.defs.some(d=>d.name === 'Vet'),'a screen that plans on while his phone is off keeps the names',alone.error || kept);

  // ---- hiding again, and leaving ----
  await sam.evaluate(()=>{ openSettingsSheet(); syncFamilySettings(); openSettingsSection('settings-family-head'); });
  await sam.click('[data-family-calendar="home"]');
  await sam.waitForSelector('[data-family-calendar="home"][aria-pressed="false"]');
  await all();
  assert((await names(noor,D(1))).join() === 'Planning 2' && !(await noor.evaluate(()=>JSON.stringify(familyStore().records))).includes('Chess'),'turning a calendar off takes its names away everywhere');
  await sam.evaluate(()=>familyLeaveAsMember());
  const left = await sam.evaluate(()=>[deviceCalendarPreferences().sharedIds.length,Object.values(deviceCalendarStyles()).some(s=>'shared' in s),load().some(h=>h.source === 'device' && h.showOnSharedDisplay)]);
  assert(JSON.stringify(left) === '[0,false,false]','leaving forgets what was shown, so another shared calendar starts with nothing',left);

  console.log(`\nfamily-phone-calendar-test: ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
