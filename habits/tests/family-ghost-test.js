// Something only on my list, tied to something shared, is a ghost for everybody else:
// every phone keeps the same order, and my own list stays mine.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-ghost-test.js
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
    const context = await browser.newContext({serviceWorkers:'block',viewport:size,reducedMotion:'reduce'});
    await relay.attach(context);
    // Dry until five in the afternoon, then rain, every day.
    await context.route(/osrm/,route=>route.abort());
    await context.route(/open-meteo/,route=>{
      const days = Array.from({length:7},(_,n)=>`2026-12-${29 + n}`).map((d,n)=>n > 2 ? `2027-01-0${n - 2}` : d), time = days.flatMap(d=>Array.from({length:24},(_,h)=>`${d}T${String(h).padStart(2,'0')}:00`)), all = f=>time.map((t,i)=>f(i % 24));
      const hourly = {time}; for(const k of ['temperature_2m','apparent_temperature']) hourly[k] = all(()=>15); for(const k of ['precipitation','snowfall','wind_speed_10m','wind_gusts_10m','uv_index','weather_code','us_aqi','european_aqi']) hourly[k] = all(()=>0);
      hourly.precipitation_probability = all(h=>h >= 17 ? 90 : 0); hourly.is_day = all(h=>h > 6 && h < 17 ? 1 : 0);
      const daily = {time:days}; for(const k of ['weather_code','temperature_2m_min','temperature_2m_max','apparent_temperature_min','apparent_temperature_max','precipitation_probability_max','precipitation_sum','snowfall_sum','wind_speed_10m_max','wind_gusts_10m_max','uv_index_max']) daily[k] = days.map(()=>0);
      daily.sunrise = days.map(d=>`${d}T07:15`); daily.sunset = days.map(d=>`${d}T16:25`);
      return route.fulfill({json:{timezone:'America/Chicago',utc_offset_seconds:-21600,hourly,daily,current:{temperature_2m:15}}});
    });
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.setDefaultTimeout(20000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    page.on('console',m=>{ if(/planning failed/.test(m.text())){ fail += 1; console.error(m.text()); } });
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(new URL(path,baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const [sam,noor,screen] = await Promise.all([open(),open(),open('family-display.html',{width:1024,height:600})]);
  const sync = page=>page.evaluate(async()=>{ await familySyncNow(); if(typeof familyApply === 'function')familyApply(); await familySyncNow(); });
  // The phones are open on a table: their clocks go on as well.
  const all = async()=>{ for(const page of [sam,noor,screen,sam,noor]) await sync(page); await Promise.all([sam,noor].map(p=>p.clock.runFor(1700))); await Promise.all([sam,noor].map(p=>p.evaluate(()=>new Promise(r=>{ const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); })))); for(const page of [sam,noor,screen]) await sync(page); };
  const desk = async()=>{
    await all();
    await screen.evaluate(()=>{ screenDeskNews += 1; screenPlan(); });
    for(let n = 0;n < 80;n++){
      await screen.clock.runFor(3100);
      await screen.waitForFunction(()=>!screenDesk,null,{polling:20,timeout:60000});
      if(await screen.evaluate(()=>!screenDeskTimer)) break;
    }
    await sync(screen); await all();
  };
  const at = (page,name,n = 0)=>page.evaluate(({name,n})=>{ const d = familyDay(familyState(),familyAddDays(familyDayKey(Date.now()),n),Date.now()), r = d.timed.concat(d.anytime).find(r=>r.name === name); return r ? r.start : null; },{name,n});
  const planned = (page,name,n = 0)=>page.evaluate(({name,n})=>{ const h = load().find(h=>h.name === name), log = h && timedPlanLogForDay(h,familyAddDays(familyTodayKey(),n)); return log ? familyMinuteOf(logTime(log)) : null; },{name,n});
  const share = (name,fields)=>sam.evaluate(async({name,fields})=>{ const h = load().find(h=>h.name === name); await familyShareHabit(h,fields || {who:[],doers:[]}); },{name,fields});
  const habit = (page,name)=>page.evaluate(name=>load().find(h=>h.name === name),name);
  const item = (page,name)=>page.evaluate(name=>familyState().items.find(i=>i.name === name),name);

  // What the phone's own planner makes of a day: [start, end] of that item.
  const plan = (page,name,n = 1)=>page.evaluate(async({name,n})=>{
    const w = await buildWeekAgendaAsync(load(),sortSettings,3,{dirtyKey:'t' + Math.random()}), d = w.days[n], row = d.timeline.find(r=>r.h && r.h.name === name || r.i != null && load()[r.i] && load()[r.i].name === name);
    return row ? [Math.round((row.start - d.dayBase) / 6e4),Math.round((row.end - d.dayBase) / 6e4)] : null;
  },{name,n});
  const strip = page=>page.evaluate(()=>JSON.stringify(load().map(h=>Object.assign({},h,{logs:(h.logs || []).filter(l=>!l.plan)})).sort((a,b)=>a.hid < b.hid ? -1 : 1)));

  // ---- Sam: rice, then cook, then eat. Noor: a list of her own. ----
  await sam.evaluate(async()=>{
    const s = loadSortSettings(); s.blockedTimes = [{label:'Sleep',start:1380,end:420,days:[]},{label:'Work',start:600,end:1020,days:[]}]; saveSortSettings(s); sortSettings = loadSortSettings();
    const every = {type:'keepup',target:1,logs:[]};
    save(normalize([
      {hid:'rice',name:'Soak rice',...every,durationMinutes:30,allowedTimeStart:1020,allowedTimeEnd:1200},
      {hid:'cook',name:'Cook',...every,durationMinutes:45,scheduleLinks:[{anchorHid:'rice',direction:'after',adjacency:'sometime',requireSameDay:true}]},
      {hid:'eat',name:'Eat',...every,durationMinutes:30,scheduleLinks:[{anchorHid:'cook',direction:'after',adjacency:'sometime',requireSameDay:true}]},
      {hid:'wash',name:'Wash',...every,durationMinutes:20},
      {hid:'dry',name:'Dry',...every,durationMinutes:20,scheduleLinks:[{anchorHid:'wash',direction:'after',adjacency:'sometime',requireSameDay:true}]},
      {hid:'x1',name:'Buy gift',...every,durationMinutes:20,showOnSharedDisplay:false},
      {hid:'wrap',name:'Wrap',...every,durationMinutes:20,scheduleLinks:[{anchorHid:'x1',direction:'after',adjacency:'sometime',requireSameDay:true}]},
      {hid:'walk',name:'Walk',...every,durationMinutes:30}
    ]));
    await familyCreate('Sam'); familySetShare(true);
  });
  await noor.evaluate(()=>save(normalize([{hid:'yoga',name:'Yoga',type:'keepup',target:1,durationMinutes:30,logs:[]}])));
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
  await screen.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('join-code').textContent));
  await admit(screen,'s');
  await screen.waitForFunction(()=>!document.getElementById('home').hidden);
  await noor.evaluate(()=>{ void familyJoin(); });
  await noor.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('family-join-code').textContent));
  await admit(noor,'m',async()=>{ await sam.click('[data-whose=""]'); await sam.fill('#family-name','Noor'); });
  await noor.waitForFunction(()=>familyIsMember());
  await noor.evaluate(()=>{
    const s = loadSortSettings(); s.blockedTimes = [{label:'Sleep',start:1380,end:420,days:[]},{label:'Class',start:480,end:1020,days:[]}]; saveSortSettings(s); sortSettings = loadSortSettings();
    familySetShare(true);
  });
  await all(); await all();
  const idOf = async name=>(await item(sam,name)).id, me = await sam.evaluate(()=>familyMe().id), her = await noor.evaluate(()=>familyMe().id);
  const give = (name,doers)=>sam.evaluate(async({name,doers})=>{ const i = familyState().items.find(i=>i.name === name); await familyPutItem(Object.assign({},i,{who:[],doers})); familyApply(); },{name,doers});

  // ---- shared, still mine: my phone knows it all, nothing to tell ----
  const mine = await strip(sam);
  await share('Cook',{who:[],doers:[me]});
  await desk(); await desk();
  assert(await strip(sam) === mine,'sharing something with an order leaves my own list as it was');
  assert(!await noor.evaluate(()=>familyState().items.some(i=>i.ghost)),'and as long as I do it, no ghosts');

  // ---- now hers: real there, a ghost here ----
  await give('Cook',[her]);
  await desk(); await desk();
  assert(await habit(noor,'Cook') && !await habit(sam,'Cook') && await habit(sam,'Soak rice') && await habit(sam,'Eat'),'cooking is on her list now, the rest still on mine');
  const rice = await item(noor,'Soak rice'), eat = await item(noor,'Eat');
  assert(rice && rice.ghost === 1 && rice.before === await idOf('Cook') && rice.doers.join() === me,'what comes before it is known to everyone',rice);
  assert(eat && eat.ghost === 1 && (await item(noor,'Cook')).before === eat.id,'and what comes after it');
  assert(!await item(noor,'Walk') && !await item(noor,'Wash'),'and nothing else is');
  assert(!await habit(noor,'Soak rice') && !await habit(noor,'Eat'),'neither lands on the other list');
  const label = await sam.evaluate(()=>{ openDetail(load().findIndex(h=>h.name === 'Soak rice')); const t = document.getElementById('detail-family').textContent.trim(); closeDetail && closeDetail(); return t; }).catch(error=>String(error));
  assert(/add to shared calendar/.test(label),'to me it is still not shared',label);
  const day = async()=>({rice:await plan(sam,'Soak rice'),cook:await plan(noor,'Cook'),eat:await plan(sam,'Eat')});
  let got = await day();
  assert(got.rice && got.cook && got.eat && got.rice[1] <= got.cook[0] && got.cook[1] <= got.eat[0],'and both phones keep the order: rice, cook, eat',got);
  const seen = await Promise.all([sam,noor,screen].map(async page=>[await at(page,'Soak rice',1),await at(page,'Cook',1),await at(page,'Eat',1)].join()));
  assert(new Set(seen).size === 1 && seen[0].split(',').every(Boolean),'at the same times on every device',seen);
  const sent = ()=>[...relay.families.values()].reduce((n,f)=>n + [...f.records.values()].reduce((m,r)=>m + (r.scope === 'desk' ? 0 : r.revision || 0),0),0);
  await desk();
  const was = sent();
  await desk();
  assert(sent() === was,'and then it is quiet',sent() - was);

  // ---- mine again, and back to her ----
  await give('Cook',[me]);
  await desk(); await desk();
  assert(await strip(sam) === mine,'when I take it back my list is as it was, order and all');
  assert(!await noor.evaluate(()=>familyState().items.some(i=>i.ghost)),'and the ghosts are gone');
  await give('Cook',[her]);
  await desk(); await desk();
  got = await day();
  assert(got.rice && got.cook && got.eat && got.rice[1] <= got.cook[0] && got.cook[1] <= got.eat[0],'and given away once more, the order is there once more',got);

  // ---- a time I give it myself ----
  const byHand = async minute=>{ await sam.evaluate(minute=>{ const d = load(), h = d.find(h=>h.name === 'Soak rice'), key = familyAddDays(familyTodayKey(),1); h.logs = (h.logs || []).filter(l=>!planTimed(l) || familyDayKey(logTime(l)) !== key).concat(minute ? makePlanLog(familyMinuteTs(key,minute),{timed:true}) : []); save(d); },minute); await all(); };
  const riceAt = page=>page.evaluate(()=>{ const c = familyState().items.find(i=>i.name === 'Cook'), i = familyState().items.find(i=>i.before === c.id && i.ghost), p = i && i.changes[familyAddDays(familyTodayKey(),1)]; return p ? p.start : null; });
  await sam.evaluate(()=>{ const f = familyStore(), rid = familyRecords('desk')[0].rid; familyBridge().at = {}; });
  await byHand(1080);
  assert(await riceAt(noor) === 1080,'reaches the one who waits for it, settled before or not',await riceAt(noor));
  await byHand(0);
  assert(await riceAt(noor) == null,'and so does taking it off again',await riceAt(noor));

  // ---- done on my list, she can start ----
  await sam.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Soak rice'); h.logs = normalizeLogs((h.logs || []).concat(Date.now())); h.lastLog = Date.now(); save(d); });
  await all();
  const needs = await noor.evaluate(()=>{ const d = familyDay(familyState(),familyTodayKey(),Date.now()), r = d.timed.concat(d.anytime).find(r=>r.name === 'Cook'); return r && r.needs; });
  assert(needs && needs.length === 1 && needs[0].name === 'Soak rice' && needs[0].done,'my tick reaches her',needs);

  // ---- both shared, one given away: the order stays ----
  await share('Wash',{who:[],doers:[me]}); await share('Dry',{who:[],doers:[me]});
  await all();
  await give('Dry',[her]);
  await all();
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.name === 'Walk').durationMinutes = 35; save(d); });
  await all();
  assert((await item(noor,'Wash')).before === await idOf('Dry'),'an order between two shared things outlives giving one away');
  await sam.evaluate(async()=>{ for(const n of ['Wash','Dry']) familyDeleteItem(familyState().items.find(i=>i.name === n).id); familyApply(); });

  // ---- hidden from the shared display: the order, not the name ----
  await share('Wrap',{who:[],doers:[her]});
  await desk(); await desk();
  const secret = await noor.evaluate(()=>familyState().items.find(i=>i.ghost === 2));
  assert(secret && secret.before === await idOf('Wrap') && !/gift/i.test(JSON.stringify(secret)),'a hidden one keeps the order without saying what it is',secret);
  assert(!await noor.evaluate(()=>/gift/i.test(JSON.stringify(familyState()))),'and its name is nowhere');
  const hiddenRows = await screen.evaluate(id=>{ const d = familyDay(familyState(),familyAddDays(familyDayKey(Date.now()),1),Date.now()); return d.timed.concat(d.anytime).filter(r=>r.id === id).length; },secret.id);
  assert(hiddenRows === 0,'nor is it on the screen');
  assert((await habit(sam,'Buy gift')).name === 'Buy gift','my own keeps its name');
  got = [await plan(sam,'Buy gift'),await plan(noor,'Wrap')];
  assert(got[0] && got[1] && got[0][1] <= got[1][0],'and she wraps it after I bought it',got);

  // ---- the ghost becomes a shared thing, or goes ----
  await share('Buy gift',{who:[],doers:[me]});
  await all();
  const gifts = await noor.evaluate(()=>familyState().items.filter(i=>i.name === 'Buy gift').map(i=>[i.ghost || 0,Boolean(i.before)]));
  assert(gifts.length === 1 && gifts[0][0] === 0 && gifts[0][1] === true,'sharing a ghost makes it a shared thing, once, in the same place',gifts);
  assert(!await noor.evaluate(()=>familyState().items.some(i=>i.ghost === 2)),'and no ghost of it stays');
  await noor.evaluate(()=>{ familyDeleteItem(familyState().items.find(i=>i.name === 'Cook').id); familyApply(); });
  await all(); await all(); await all();
  assert(!await item(noor,'Soak rice') && !await item(noor,'Eat'),'when the shared thing goes, its ghosts go');
  const kept = await sam.evaluate(()=>load().filter(h=>['Soak rice','Eat'].includes(h.name)).map(h=>[h.name,h.allowedTimeStart,h.allowedTimeEnd,h.preferredTimeStart || null]));
  assert(kept.length === 2 && JSON.stringify(kept.find(k=>k[0] === 'Soak rice')) === '["Soak rice",1020,1200,null]' && kept.find(k=>k[0] === 'Eat').slice(1).every(v=>v == null),'and mine are as I had them',kept);

  // ---- a settled time for tomorrow stands, whatever hours today leaves it ----
  const stands = await sam.evaluate(async()=>{
    const d = new Date(dayStart(Date.now())); d.setDate(d.getDate() + 1); const ts = d.getTime() + 855 * 60000, out = [];
    for(const held of [true,false]){
      const list = normalize([{hid:'late',name:'Late',type:'keepup',target:1,durationMinutes:30,allowedTimeStart:1110,allowedTimeEnd:1215,logs:[makePlanLog(ts,{timed:true,held})]}]);
      const week = await buildWeekAgendaAsync(list,sortSettings,2,{dirtyKey:`held-${held}`});
      out.push((week.days[1].timeline || []).filter(r=>r.h && r.h.hid === 'late').map(r=>r.start === ts));
    }
    return out;
  });
  assert(stands[0].join() === 'true' && !stands[1].includes(true),'a time the screen settled stands outside the hours of the moment; one of my own keeps to them',stands);

  // ---- a shared job that only moves along with the clock is no news ----
  const quiet = await sam.evaluate(()=>{
    const now = Date.now(), minute = familyMinuteOf(now), today = familyDayKey(now), next = familyAddDays(today,1), old = familyAddDays(today,-1);
    const plan = (at,shift,day)=>({at:at,days:{[today]:[],[next]:[]},fam:{[`a|${day}`]:[minute - 20 + shift,minute - 10 + shift,1,minute + 60,0],[`b|${next}`]:[600,610,1]}});
    const later = plan(now,20,today); later.fam[`b|${next}`] = [660,670,1];
    return [familyShownSame(plan(now - 1200000,0,today),plan(now,20,today),[today,next],now),familyShownSame(plan(now - 1200000,0,old),plan(now,20,old),[today,next],now),familyShownSame(plan(now - 1200000,0,today),later,[today,next],now)];
  });
  assert(quiet.join() === 'true,true,false','moving with the clock is not sent, another time tomorrow is',quiet);

  // ---- what a hidden thing has set: told to nobody, and still there here ----
  await sam.evaluate(()=>{
    const s = loadSortSettings();
    s.locations = [{id:'h',name:'Home',lat:41.8,lng:-87.6},{id:'c',name:'Clinic',lat:41.81,lng:-87.61},{id:'o',name:'Office',lat:41.82,lng:-87.62}];
    s.weatherProfiles = [{id:'dry',name:'Dry knee',rules:[{metric:'precipitationProbability',operator:'lte',value:20,hard:true}]}];
    saveSortSettings(s); sortSettings = loadSortSettings();
    const every = {type:'keepup',target:1,logs:[]};
    save(load().concat(normalize([
      {hid:'x2',name:'Physio',...every,durationMinutes:30,showOnSharedDisplay:false,locationIds:['h','c'],anywhereAllowed:false,weatherProfileMode:'profile',weatherProfileId:'dry',scheduleOptions:[{weekdays:[],start:1020,end:1300,locationId:'c'}]},
      {hid:'pick',name:'Pick up',...every,durationMinutes:15,scheduleLinks:[{anchorHid:'x2',direction:'after',adjacency:'sometime',requireSameDay:true}]},
      {hid:'one',name:'One',...every,durationMinutes:20,locationIds:['h'],anywhereAllowed:false},{hid:'two',name:'Two',...every,durationMinutes:20},{hid:'three',name:'Three',...every,durationMinutes:20}
    ])));
  });
  const settings = page=>page.evaluate(()=>{ const h = load().find(h=>h.name === 'Physio'); return JSON.stringify([h.name,h.locationIds,h.anywhereAllowed,h.weatherProfileMode,h.weatherProfileId,h.scheduleOptions]); });
  const set = await settings(sam);
  await share('Pick up',{who:[],doers:[her]});
  await all(); await all();
  const told = await noor.evaluate(()=>JSON.stringify(familyStore().records));
  assert(await noor.evaluate(()=>familyState().items.some(i=>i.ghost === 2)) && !/clinic|knee|physio/i.test(told),'neither its places nor its weather rule leave my phone',told.match(/.{60}(clinic|knee|physio).{60}/i));
  const shown = await screen.evaluate(()=>familyRecords('self').map(r=>r.data.j).join());
  assert(shown.length > 500 && /Home/.test(shown) && /"x2"/.test(shown) && !/clinic|knee|physio/i.test(shown),'and the display plans it without knowing what any of it is called',shown.match(/.{60}(clinic|knee|physio).{60}/i));
  assert(await settings(sam) === set,'and it keeps them itself',[set,await settings(sam)]);
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.name === 'Physio').scheduleOptions[0].start = 1050; save(d); });
  await all();
  assert(!await noor.evaluate(()=>/clinic|knee|physio/i.test(JSON.stringify(familyStore().records))) && JSON.parse(await settings(sam))[5][0].start === 1050,'not after a change either, and the change stays');
  assert(await noor.evaluate(()=>!familyRecords('item').some(r=>r.data.ghost) && familyRecords('ghost').length > 0),'an older app does not take a ghost for the real thing');
  await sam.evaluate(()=>{ familyDeleteItem(familyState().items.find(i=>i.name === 'Pick up').id); familyApply(); });
  await all(); await all(); await all();
  assert(JSON.parse(await settings(sam))[5][0].start === 1050 && !await noor.evaluate(()=>familyState().items.some(i=>i.ghost === 2)),'gone for the others, still whole here');

  // ---- one save that changes more than one thing ----
  for(const name of ['One','Two','Three']) await share(name,{who:[],doers:[me]});
  await all();
  const link = (to,minutes)=>sam.evaluate(({to,minutes})=>{ const d = load(), h = d.find(h=>h.name === 'One'); if(minutes) h.durationMinutes = minutes; h.scheduleLinks = to ? [{anchorHid:to,direction:'before',adjacency:'sometime',requireSameDay:true}] : []; save(d); },{to,minutes});
  await link('two',50); await all();
  let one = await item(noor,'One');
  assert(one.duration === 50 && one.before === await idOf('Two') && (await habit(sam,'One')).durationMinutes === 50,'a new length and a new order in one save both arrive',one);
  await link('three'); await all();
  one = await item(noor,'One');
  assert(one.before === await idOf('Three'),'put before something else instead: the new order arrives',one.before);
  await link(''); await all();
  assert(!(await item(noor,'One')).before,'and taken off it is gone');

  // ---- moved to another place ----
  await noor.evaluate(()=>{ const s = loadSortSettings(); s.locations = [{id:'n1',name:'Home',lat:41.8,lng:-87.6},{id:'n2',name:'office',lat:41.82,lng:-87.62}]; saveSortSettings(s); sortSettings = loadSortSettings(); });
  await give('One',[her]); await all();
  assert((await habit(noor,'One')).locationIds.join() === 'n1','hers to do, at home',(await habit(noor,'One')).locationIds);
  const goTo = async(page,name,ids)=>{ await page.evaluate(({name,ids})=>{ const d = load(), h = d.find(h=>h.name === name); h.locationIds = ids; h.anywhereAllowed = !ids.length; save(d); },{name,ids}); await all(); };
  await goTo(noor,'One',['n2']);
  assert((await item(sam,'One')).place.toLowerCase() === 'office','she does it at the office: everybody knows',(await item(sam,'One')).place);
  await give('One',['any']); await all();
  assert((await habit(sam,'One')).locationIds.join() === 'o','and so does my phone, by its own office',(await habit(sam,'One')).locationIds);
  await goTo(sam,'One',['c']);
  assert((await habit(noor,'One')).locationIds.length === 0 && (await habit(sam,'One')).locationIds.join() === 'c','a place she does not have: not at the office any more',(await habit(noor,'One')).locationIds);
  await goTo(sam,'One',['h','o']);
  assert((await habit(noor,'One')).locationIds.join() === 'n1,n2','two places arrive as two');
  await goTo(sam,'One',['o']);
  assert((await habit(noor,'One')).locationIds.join() === 'n2' && (await habit(sam,'One')).locationIds.join() === 'o','and one again as one',(await habit(noor,'One')).locationIds);

  // ---- a list put back from before the time was settled ----
  const back = await sam.evaluate(()=>{
    const i = familyState().items.find(i=>i.name === 'One'), key = familyAddDays(familyTodayKey(),1), ts = familyMinuteTs(key,1110), hid = familyBridge().items[i.id].hid, h = {hid,logs:[]}, slot = `${i.id}|${key}`, out = [];
    const was = familyBridge().at; familyBridge().at = {};
    familySyncSlots({[slot]:{hid,ts}},()=>h); out.push(h.logs.length);
    h.logs = []; familySyncSlots({[slot]:{hid,ts}},()=>h); out.push(h.logs.length);
    familySyncSlots({[slot]:{hid,ts}},()=>h); out.push(h.logs.length);
    familySyncSlots({},()=>h); out.push(h.logs.length);
    familyBridge().at = was;
    return out;
  });
  assert(back.join() === '1,1,1,0','gets the settled time again, once',back);

  // ---- places on both sides ----
  await noor.evaluate(()=>{ const s = loadSortSettings(); s.locations = s.locations.filter(l=>l.id === 'n2').concat({id:'n3',name:'Gym',lat:41.83,lng:-87.63}); saveSortSettings(s); sortSettings = loadSortSettings(); save(load()); });
  await all();
  await goTo(sam,'One',['h','o']);
  await goTo(noor,'One',['n3']);
  one = await item(sam,'One');
  assert(one.place === 'Gym' && !(one.more && one.more.places),'she knew one of two places and moved it: it is there, not at both',[one.place,one.more]);
  await goTo(sam,'One',['h','c']); await all();
  assert((await habit(noor,'One')).locationIds.length === 0 && (await habit(noor,'One')).anywhereAllowed,'two places she has neither of: not where it was',(await habit(noor,'One')).locationIds);
  await goTo(sam,'One',['o']); await give('One',[me]); await all();
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.name === 'One').priority = 3; save(d); });
  await give('One',[her]); await all();
  await goTo(noor,'One',['n3']); await give('One',[me]); await all();
  assert((await habit(sam,'One')).locationIds.length === 0,'moved while it was not mine: I do not go to the old place',(await habit(sam,'One')).locationIds);
  await give('One',[me]); await all();

  // ---- an order with something that is no more ----
  const gone = await sam.evaluate(async()=>{
    const i = familyState().items.find(i=>i.name === 'One');
    await familyPutItem(Object.assign({},i,{before:'nothing',right:false}));
    const d = load(); d.find(h=>h.name === 'One').scheduleLinks = [{anchorHid:'two',direction:'before',adjacency:'sometime',requireSameDay:true}]; save(d);
    await new Promise(r=>{ const c = new MessageChannel(); c.port1.onmessage = r; c.port2.postMessage(0); });
    return familyState().items.find(i=>i.name === 'One').before;
  });
  assert(gone === await idOf('Two'),'does not stand in the way of a new one',gone);

  // ---- my own thing keeps everything I set, whatever it waits for ----
  await sam.evaluate(()=>{ const s = loadSortSettings(); save(load().concat(normalize([
    {hid:'post',name:'Post letter',type:'keepup',target:1,durationMinutes:20,logs:[]},
    {hid:'cash',name:'Count cash',type:'keepup',target:1,durationMinutes:20,logs:[]},
    {hid:'bank',name:'Bank',type:'task',eventTime:familyMinuteTs(familyAddDays(familyTodayKey(),1),1110),durationMinutes:30,logs:[],allowSharedDisplayCompletion:false,scheduleLinks:[{anchorHid:'cash',direction:'before',adjacency:'sometime',requireSameDay:true}]},
    {hid:'tea',name:'Tea',type:'keepup',target:1,durationMinutes:15,logs:[],allowedTimeStart:600,allowedTimeEnd:1200,allowedTimeStartAnchor:'habit',allowedTimeStartAnchorHabitId:'bank',allowedTimeStartOffsetMin:10,scheduleLinks:[{anchorHid:'post',direction:'after',adjacency:'sometime',requireSameDay:true}]}
  ]))); });
  const own = ()=>sam.evaluate(()=>JSON.stringify(['bank','tea'].map(hid=>{ const h = load().find(h=>h.hid === hid); return [h.eventTime,h.allowSharedDisplayCompletion,h.type,h.allowedTimeStart,h.allowedTimeEnd,h.allowedTimeStartAnchor,h.allowedTimeStartAnchorHabitId,h.allowedTimeStartOffsetMin,h.preferredTimeStart]; })));
  const before = await own();
  for(const name of ['Post letter','Count cash']){
    await share(name,{who:[],doers:[her]}); await all();
    await noor.evaluate(async name=>{ await familyPutItem(Object.assign({},familyState().items.find(i=>i.name === name),name === 'Count cash' ? {changes:{[familyAddDays(familyTodayKey(),1)]:{start:1070}}} : {from:1060,to:1150})); },name);   // she counts the cash before I am back from the bank
  }
  // Changed since the display planned: until it has, it goes by her plan.
  await all(); await desk();
  await sam.evaluate(()=>{ const d = load(); for(const hid of ['tea','bank']) d.find(h=>h.hid === hid).durationMinutes = 10; save(d); }); await all();
  const waits = JSON.parse(await own());
  assert(JSON.stringify(waits[0]) === JSON.stringify(JSON.parse(before)[0]),'a set time stays set, and locked',waits[0]);
  assert(waits[1][3] >= 1080 && waits[1][4] === 1200 && !waits[1][5],'what I do after it waits',waits[1]);
  // My phone's clock is ahead of the display's by now: that must not matter.
  await desk(); await desk();
  assert(await planned(sam,'Tea') >= 1080 && JSON.stringify(JSON.parse(await own())[1]) === JSON.stringify(JSON.parse(before)[1]),'and with a time from the display its hours are its own again',[await planned(sam,'Tea'),await own()]);
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.hid === 'tea').allowedTimeEnd = 1260; save(d); });
  await all();
  assert((await item(noor,'Tea')).to === 1260 && (await item(noor,'Tea')).from == null,'only the end I changed is new',await item(noor,'Tea'));
  await give('Post letter',[me]); await give('Count cash',[me]); await all(); await all();
  assert(await own() === before.replace('1200','1260'),'and once it is mine again they are as I set them, to the last detail',[await own(),before]);

  // ---- shared itself while it waits ----
  await give('Post letter',[her]); await all(); await desk();
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.hid === 'tea').durationMinutes = 15; save(d); }); await all();
  assert(JSON.parse(await own())[1][5] == null,'it waits again',await own());
  const free = await screen.evaluate(()=>{ const main = familyRecords('self').map(r=>r.data).find(d=>d.part === 'main'), own = Object.values(JSON.parse(main.j).bridge.items).find(l=>l.hid === 'tea').own; return own && own.fields.allowedTimeStartAnchor; });
  assert(free === 'habit','and the display knows its own hours, for when my phone is off',free);
  await share('Tea',{who:[],doers:[me]}); await all();
  await give('Post letter',[me]); await all(); await all(); await desk();
  assert(JSON.stringify(JSON.parse(await own())[1]) === JSON.stringify(JSON.parse(before.replace('1200','1260'))[1]),'it has its own hours when it no longer has to',await own());
  await sam.evaluate(()=>{ familyBridge(); const i = familyState().items.find(i=>i.name === 'Tea'); delete familyBridge().items[i.id]; familyDeleteItem(i.id); }); await all();

  // ---- the display plans with a list of mine from before the ghost ----
  await give('Post letter',[her]); await all();
  await screen.route(/zz-old-list\.js/,route=>route.fulfill({contentType:'text/javascript',body:`importScripts('./family-planner-worker.js');
    onmessage = async e=>{ _family = e.data.stored; _familyStateCache = null; const count = ()=>familyState().items.filter(i=>i.ghost).length, was = count();
      deskOpen(familyState().members.find(m=>m.id === e.data.him),{storage:{},settings:{},bridge:{},data:[]},null,true); await new Promise(r=>setTimeout(r,50)); _familyStateCache = null; postMessage([was,count()]); };`}));
  const orders = await screen.evaluate(him=>new Promise((resolve,reject)=>{
    const w = new Worker('./js/zz-old-list.js'); w.onmessage = e=>{ if(Array.isArray(e.data)) resolve(e.data); }; w.onerror = e=>reject(new Error(e.message));
    w.postMessage({stored:JSON.parse(JSON.stringify(familyStore())),him});
  }),me);
  assert(orders[0] > 0 && orders[0] === orders[1],'and does not lose the order over it',orders);

  // ---- the names go when I stop sharing my day ----
  assert(await item(noor,'Tea'),'she sees what waits for her');
  assert(!/"Tea"/.test(await sam.evaluate(async()=>{ familySetShare(false); await new Promise(r=>setTimeout(r,20)); return JSON.stringify(familyState().items); })),'until I keep my day to myself: at once');
  await all();
  assert(!await noor.evaluate(()=>/"Tea"/.test(JSON.stringify(familyState().items))),'and on her phone');
  await sam.evaluate(()=>familySetShare(true)); await all();

  // ---- a deadline late in the day ----
  await sam.evaluate(async him=>{ await familyPutItem({id:'late',name:'Late one',kind:'job',repeat:'weekly',days:[0,1,2,3,4,5,6],duration:20,to:1200,who:[],doers:[him]}); },her);
  await all();
  assert((await habit(noor,'Late one')).allowedTimeEnd === 1200,'holds on the other phone too',(await habit(noor,'Late one')).allowedTimeEnd);
  await sam.evaluate(()=>{ familyDeleteItem('late'); }); await all();

  // ---- a backup put back ----
  await give('One',['any']); await all();
  await sam.evaluate(()=>{ globalThis.kept = JSON.stringify(buildBackup()); });
  await noor.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'One'); h.durationMinutes = 25; h.logs = normalizeLogs((h.logs || []).concat(Date.now())); h.lastLog = Date.now(); save(d); });
  await all();
  await sam.evaluate(()=>restoreBackup(globalThis.kept).ok); await all();
  const restored = await Promise.all([sam,noor].map(p=>p.evaluate(()=>{ const h = load().find(h=>h.name === 'One'); return [h.durationMinutes,actualLogs(h.logs).length > 0]; })));
  assert(restored.join('|') === '25,true|25,true','does not undo what the others did since',restored);

  // Given away since, and a time we both know of moved since.
  await sam.evaluate(()=>save(load().concat(normalize([{hid:'walk2',name:'Stroll',type:'keepup',target:1,durationMinutes:30,logs:[]},{hid:'mop',name:'Mop',type:'keepup',target:1,durationMinutes:30,logs:[]}]))));
  await share('Stroll'); await share('Mop',{who:[],doers:[me]});
  const stroll = async(page,minute)=>{ await page.evaluate(minute=>{ const d = load(), h = d.find(h=>h.name === 'Stroll'), key = familyAddDays(familyTodayKey(),2); h.logs = (h.logs || []).filter(l=>!planTimed(l) || familyDayKey(logTime(l)) !== key).concat(makePlanLog(familyMinuteTs(key,minute),{timed:true})); save(d); },minute); await all(); };
  await all(); await stroll(sam,800);
  await sam.evaluate(()=>{ globalThis.kept = JSON.stringify(buildBackup()); });
  await stroll(noor,900); await give('Mop',[her]); await all();
  assert(!await habit(sam,'Mop') && await planned(sam,'Stroll',2) === 900,'both changed since the backup');
  await sam.evaluate(()=>restoreBackup(globalThis.kept).ok); await all();
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.name === 'Walk').durationMinutes = 40; save(d); }); await all();
  assert(await planned(sam,'Stroll',2) === 900 && await planned(noor,'Stroll',2) === 900,'the time stays where the others have it',[await planned(sam,'Stroll',2),await planned(noor,'Stroll',2)]);
  assert(!await habit(sam,'Mop') && await habit(noor,'Mop'),'and what I gave away does not come back');
  await give('Mop',[me]); await all();
  assert((await habit(sam,'Mop') || {}).hid === 'mop','until she gives it back');

  // ---- a clash while a ghost becomes the real thing ----
  const merged = await sam.evaluate(()=>{ const g = {t:'ghost',id:'x',name:'A',duration:10,ghost:1}; return [familyMerge(g,{t:'item',id:'x',name:'A',duration:10},Object.assign({},g,{duration:20})),familyMerge(g,Object.assign({},g,{duration:30}),{t:'item',id:'x',name:'A',duration:10})]; });
  const newer = await sam.evaluate(()=>{ const g = familyNormalizeItem({id:'x',name:'A',kind:'job'}); return familyMerge(Object.assign({},g,{later:1}),familyNormalizeItem(Object.assign({},g,{name:'B'})),Object.assign({},g,{later:2})); });
  assert(newer.later === 2 && newer.name === 'B','what a newer app added is left alone',newer);
  assert(!('ghost' in merged[0]) && merged[0].t === 'item' && merged[0].duration === 20 && !('ghost' in merged[1]) && merged[1].duration === 30,'it stays the real thing, whoever was first',merged);

  // ---- leaving ----
  await desk();
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.hid === 'tea').durationMinutes = 25; save(d); }); await all();
  const left = await sam.evaluate(()=>{ const waiting = Object.values(familyBridge().items).filter(l=>l.own).map(l=>l.hid); familyBridgeForget(); return [waiting,load().find(h=>h.hid === 'tea')]; });
  assert(left[0].indexOf('tea') >= 0 && left[1].allowedTimeStartAnchor === 'habit' && left[1].allowedTimeEnd === 1260,'when I leave, my things have their own hours back',left);

  await noor.evaluate(async him=>familyRemovePerson(familyState().members.find(m=>m.id === him)),me);
  assert(!await noor.evaluate(()=>familyState().items.some(i=>i.ghost)),'and what only I had goes with me',await noor.evaluate(()=>familyState().items.filter(i=>i.ghost).map(i=>[i.name,i.doers])));

  // ---- the day the clock changes ----
  const change = await browser.newContext({serviceWorkers:'block',timezoneId:'America/New_York'}), spring = await change.newPage();
  await spring.clock.install({time:new Date('2027-03-14T05:30:00Z')});
  await spring.goto(baseUrl,{waitUntil:'load'});
  const shifted = await spring.evaluate(()=>{
    const at = familyMinuteTs('2027-03-14',600), list = normalize([{hid:'dentist',name:'Dentist',type:'task',eventTime:at,durationMinutes:60,logs:[]}]);
    return (familyBusy(list,sortSettings,null,1)['2027-03-14'] || []).filter(b=>b[2] === 1);
  });
  await change.close();
  assert(shifted.some(b=>b[0] === 600 && b[1] === 660),'ten o\'clock is ten o\'clock on the day the clock changes',shifted);

  await browser.close();
  console.log(`\nfamily-ghost-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
