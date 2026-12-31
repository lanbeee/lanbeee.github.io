// What goes along when something on my list is shared, and how the shared display
// finds a time for what people do together: around both days, by the item's own
// hours, places and order, and firmer the closer it comes.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-shared-job-test.js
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
  const all = async()=>{ for(const page of [sam,noor,screen,sam,noor]) await sync(page); };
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

  // ---- two people with their own Tings, and a screen ----
  const places = page=>page.evaluate(()=>{
    const s = loadSortSettings();
    s.locations = [{id:'home',name:'Home',lat:41.8,lng:-87.6},{id:'office',name:'Office',lat:41.9,lng:-87.9},{id:'shop',name:'Shop',lat:41.81,lng:-87.61}];
    s.blockedTimes = [{label:'Sleep',start:1380,end:420,days:[],locationId:'home'},{label:'Work',start:600,end:1020,days:[],locationId:'office'}];
    s.fajrAngle = s.fajrAngle; saveSortSettings(s); sortSettings = loadSortSettings();
    const by = id=>sortSettings.locations.find(l=>l.id === id);
    setManualTravelMinutes(by('home'),by('office'),40);
    setManualTravelMinutes(by('home'),by('shop'),10);
  });
  await places(sam);
  await sam.evaluate(async()=>{
    const every = {type:'keepup',target:1,logs:[]};
    save(normalize([
      {hid:'dinner',name:'Dinner',...every,durationMinutes:45,locationIds:['home'],anywhereAllowed:false,priority:3},
      {hid:'dishes',name:'Dishes',...every,durationMinutes:20,scheduleLinks:[{anchorHid:'dinner',direction:'after',adjacency:'direct',requireSameDay:true}]},
      {hid:'walk',name:'Walk',...every,durationMinutes:30,allowedTimeStartAnchor:'maghrib',allowedTimeEnd:1380,weatherProfileMode:'profile',weatherProfileId:'dry',preferredTimeStart:1230,preferredTimeEnd:1290},
      {hid:'clean',name:'Clean house',...every,target:7,allowedWeekdays:[0,6],durationMinutes:90,breakable:true,minChunkMinutes:30},
      {hid:'rent',name:'Pay rent',...every,target:30,allowedMonthDays:[1],durationMinutes:10},
      {hid:'swim',name:'Swim',...every,durationMinutes:60,scheduleOptions:[{weekdays:[1,2,3,4,5],start:1290,end:1380,locationId:null},{weekdays:[0,6],start:540,end:660,locationId:'shop'}]},
      {hid:'pill',name:'Pill',...every,durationMinutes:5,allowedTimeStart:1200,allowedTimeFixedStart:true},
      {hid:'late',name:'Wide',...every,durationMinutes:20,allowedTimeStart:600,allowedTimeEnd:1320},
      {hid:'wash',name:'Wash',...every,durationMinutes:20},
      {hid:'dry',name:'Dry',...every,durationMinutes:20,scheduleLinks:[{anchorHid:'wash',direction:'after',adjacency:'direct'}]}
    ]));
    const s = loadSortSettings(); s.weatherProfiles = [{id:'dry',name:'Dry',rules:[{metric:'precipitationProbability',operator:'lte',value:20,hard:true}]}]; saveSortSettings(s); sortSettings = loadSortSettings();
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
    const s = loadSortSettings(); s.locations = [{id:'casa',name:'home',lat:41.8,lng:-87.6}]; s.blockedTimes = [{label:'Sleep',start:1380,end:420,days:[]},{label:'Class',start:1080,end:1140,days:[]}]; saveSortSettings(s); sortSettings = loadSortSettings();
    familySetShare(true);
  });
  await all(); await all();

  // ---- what goes along ----
  const mine = await sam.evaluate(()=>JSON.stringify(load().map(h=>Object.assign({},h,{logs:0}))));
  for(const name of ['Walk','Clean house','Pay rent','Swim','Pill','Wide','Wash']) await share(name,{who:[],doers:['any']});
  await share('Dry',{who:[],doers:['any']});
  await all(); await all();
  const now = await sam.evaluate(()=>JSON.stringify(load().map(h=>Object.assign({},h,{logs:0}))));
  const a = JSON.parse(mine), b = JSON.parse(now), diff = []; a.forEach((h,i)=>{ for(const k of Object.keys(h)) if(JSON.stringify(h[k]) !== JSON.stringify(b[i][k])) diff.push([h.name,k,h[k],b[i][k]]); });
  assert(!diff.length,'sharing changes nothing on my own items',diff);
  const walk = await habit(noor,'Walk'), dry = await noor.evaluate(()=>loadSortSettings().weatherProfiles);
  assert(walk.allowedTimeStartAnchor === 'maghrib' && walk.allowedTimeEnd === 1380,'after sunset stays after sunset on the other phone',walk);
  assert(walk.preferredTimeStart === 1230,'so does the time it is liked best',walk.preferredTimeStart);
  assert(walk.weatherProfileMode === 'profile' && dry.some(p=>p.id === walk.weatherProfileId && p.name === 'Dry' && p.rules[0].hard),'and the weather it needs',[walk.weatherProfileId,dry]);
  const clean = await habit(noor,'Clean house');
  assert(clean.target === 7 && clean.allowedWeekdays.join() === '0,6' && clean.breakable && clean.minChunkMinutes === 30,'weekends only, and in parts',clean);
  const days = await screen.evaluate(()=>{ const i = n=>familyState().items.find(i=>i.name === n), c = familyContext(familyState(),Date.now()), on = n=>Array.from({length:40},(_,k)=>familyAddDays(familyDayKey(Date.now()),k)).filter(k=>familyOccursOn(i(n),k,c)); return [on('Clean house'),on('Pay rent')]; });
  assert(days[0].length > 3 && days[0].every(k=>[0,6].includes(new Date(`${k}T12:00:00`).getDay())),'the display has it on weekends only',days[0]);
  assert(days[1].join() === '2027-01-01,2027-02-01','and the rent on the first of the month',days[1]);
  assert((await habit(noor,'Pay rent')).allowedMonthDays.join() === '1','on the other phone too');
  const swim = await habit(noor,'Swim');
  assert(swim.scheduleOptions.length === 2 && swim.scheduleOptions[0].start === 1290 && swim.scheduleOptions[1].locationId === null,'its own times for certain days, without a place that phone does not have',swim.scheduleOptions);
  assert((await habit(sam,'Swim')).scheduleOptions[1].locationId === 'shop','which stays with it here');
  const pill = await habit(noor,'Pill');
  assert(pill.allowedTimeFixedStart === true && pill.allowedTimeStart === 1200,'an exact start stays exact',pill);
  const wide = await habit(noor,'Wide');
  assert(wide.allowedTimeStart === 600 && wide.allowedTimeEnd === 1320,'wide hours stay hours',wide);
  assert((await item(noor,'Wash')).before === (await item(noor,'Dry')).id && (await item(noor,'Wash')).right,'two things kept in order on my list stay in order for everyone');
  await noor.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Walk'); h.allowedTimeStartOffsetMin = 20; save(d); });
  await noor.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Swim'); h.breakable = true; h.minChunkMinutes = 20; save(d); });
  await all(); await all();
  assert((await habit(sam,'Walk')).allowedTimeStartOffsetMin === 20 && (await habit(sam,'Walk')).weatherProfileId === 'dry','changed there, it changes here, and my weather rule is still my own');
  const back = await habit(sam,'Swim');
  assert(back.breakable && back.scheduleOptions[1].locationId === 'shop','one part changed there leaves the places here alone',back.scheduleOptions);
  await sam.evaluate(()=>{ const d = load(); d.find(h=>h.name === 'Dry').scheduleLinks = []; save(d); });
  await all();
  assert(!(await item(noor,'Wash')).before,'taking the order off takes it off for everyone');
  const quiet = await noor.evaluate(()=>{ const was = JSON.stringify(load()); familyApply(); return [JSON.stringify(load()) === was,familyApply()]; });
  assert(quiet[0] && quiet[1] === false,'and nothing is written over and over',quiet);
  await sam.evaluate(async()=>{ for(const i of familyState().items) await familyDeleteItem(i.id); });
  await all();

  // ---- together ----
  // Sam works at the office until five, forty minutes away. Noor has a class from six
  // to seven. The dishes come straight after dinner.
  await sam.evaluate(()=>{ const keep = ['Dinner','Dishes']; const d = load().filter(h=>keep.includes(h.name)); for(const h of d) h.logs = []; save(normalize(d.length === 2 ? d : [])); });
  await share('Dinner');
  await desk(); await desk();
  const first = await at(screen,'Dinner',1);
  assert(first != null && (first >= 1140 || first >= 420 && first + 45 <= 560),'dinner fits the way home and the class',first);
  assert(await at(sam,'Dinner',1) === first && await at(noor,'Dinner',1) === first,'and is at that time on every phone',[first,await at(sam,'Dinner',1),await at(noor,'Dinner',1)]);
  assert(await planned(sam,'Dinner',1) === first && await planned(noor,'Dinner',1) === first,'where each plans the rest of the day around it');
  assert((await habit(noor,'Dinner')).locationIds.join() === 'casa','at their own idea of home');
  // Dinner in the evening.
  await sam.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Dinner'); h.allowedTimeStart = 1020; h.allowedTimeEnd = 1290; save(d); });
  await desk(); await desk();
  assert(await at(screen,'Dinner') === 1140,'in the evening it is after the class',await at(screen,'Dinner'));
  // Something of Sam's own comes straight after dinner: there has to be room for that as well.
  await sam.evaluate(()=>{ const d = load(), key = familyAddDays(familyTodayKey(),2); d.push({hid:'ring',name:'Ring',type:'task',logs:[],durationMinutes:30,appointment:{repeat:'once',startDate:key,startMinute:1190,until:'',weekdays:[],ordinalWeekdays:[],exceptions:{}}}); save(d); });
  await desk(); await desk();
  assert(await at(screen,'Dinner',2) >= 1220,'no room for the dishes between dinner and a call: dinner goes after the call',await at(screen,'Dinner',2));
  await sam.evaluate(()=>save(load().filter(h=>h.name !== 'Ring')));
  // Something comes up for one of them.
  await noor.evaluate(()=>{ const d = load(); d.push({hid:'call',name:'Call',type:'task',logs:[],durationMinutes:30,appointment:{repeat:'once',startDate:familyTodayKey(),startMinute:1150,until:'',weekdays:[],ordinalWeekdays:[],exceptions:{}}}); save(d); });
  await desk(); await desk();
  const moved = await at(screen,'Dinner');
  assert(moved >= 1180 && moved <= 1200,'a call moves it for both',moved);
  await noor.evaluate(()=>save(load().filter(h=>h.name !== 'Call')));
  await desk(); await desk();
  assert(await at(screen,'Dinner') === moved,'the call falls through: later the same day it does not jump back for so little',[moved,await at(screen,'Dinner')]);
  // I put it somewhere else by hand.
  await sam.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Dinner'), key = familyTodayKey(); h.logs = h.logs.filter(l=>!planTimed(l) || familyDayKey(logTime(l)) !== key).concat(makePlanLog(familyMinuteTs(key,1230),{timed:true})); save(d); });
  await desk();
  assert(await at(screen,'Dinner') === 1230 && await planned(noor,'Dinner') === 1230,'a time I choose myself is everyone’s',[await at(screen,'Dinner'),await planned(noor,'Dinner')]);
  // I take a settled time off my own day: mine stays free, theirs stays.
  const tomorrow = await planned(noor,'Dinner',1);
  await sam.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Dinner'), key = familyAddDays(familyTodayKey(),1); h.logs = h.logs.filter(l=>familyDayKey(logTime(l)) !== key); save(d); });
  await desk();
  assert(tomorrow != null && await planned(sam,'Dinner',1) == null && await planned(noor,'Dinner',1) === await at(screen,'Dinner',1),'a time I take off again does not come back',[tomorrow,await planned(sam,'Dinner',1),await planned(noor,'Dinner',1),await at(screen,'Dinner',1)]);
  // Something from yesterday we still have to do, moved to another time today.
  await sam.evaluate(()=>{ const key = familyAddDays(familyTodayKey(),-1); save(load().concat(normalize([{hid:'overdue',name:'Hang shelf',type:'task',dueDate:familyKeyDate(key).getTime(),durationMinutes:20,logs:[]}]))); });
  await share('Hang shelf'); await desk(); await desk();
  const shelf = await planned(sam,'Hang shelf');
  await sam.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Hang shelf'), key = familyTodayKey(); h.logs = h.logs.filter(l=>!planTimed(l)).concat(makePlanLog(familyMinuteTs(key,1290),{timed:true})); save(d); });
  await desk();
  assert(shelf != null && shelf !== 1290 && await planned(noor,'Hang shelf') === 1290,'something overdue moves for both as well',[shelf,await planned(noor,'Hang shelf')]);
  await sam.evaluate(()=>save(load().filter(h=>h.name !== 'Hang shelf'))); await desk();
  // One of them leaves it out tomorrow.
  await noor.evaluate(()=>{ const d = load(), h = d.find(h=>h.name === 'Dinner'), key = familyAddDays(familyTodayKey(),1); h.snoozedDates = [key]; h.logs = h.logs.filter(l=>familyDayKey(logTime(l)) !== key); d.push({hid:'party',name:'Party',type:'task',logs:[],durationMinutes:240,appointment:{repeat:'once',startDate:key,startMinute:1080,until:'',weekdays:[],ordinalWeekdays:[],exceptions:{}}}); save(d); });
  await desk(); await desk();
  assert(await at(screen,'Dinner',1) === 1140,'the others go ahead, whatever Noor does then',await at(screen,'Dinner',1));
  assert(await planned(noor,'Dinner',1) == null,'and it stays off that list');
  // Weather and places count as their owner set them.
  await sam.evaluate(()=>{ save(load().concat(normalize([
    {hid:'park',name:'Park',type:'keepup',target:1,durationMinutes:60,logs:[],weatherProfileMode:'profile',weatherProfileId:'dry',allowedTimeStart:840,allowedTimeEnd:1260},
    {hid:'cinema',name:'Cinema',type:'keepup',target:1,durationMinutes:100,logs:[],scheduleOptions:[{weekdays:[],start:1290,end:1435,locationId:null}]}
  ]))); });
  await sam.evaluate(()=>{ const s = loadSortSettings(); s.blockedTimes = s.blockedTimes.map(b=>b.label === 'Work' ? {...b,end:900} : b); saveSortSettings(s); sortSettings = loadSortSettings(); });
  await sam.evaluate(()=>{ const s = loadSortSettings(); s.blockedTimes = s.blockedTimes.map(b=>b.label === 'Sleep' ? {...b,start:60} : b); saveSortSettings(s); sortSettings = loadSortSettings(); });
  await noor.evaluate(()=>{ const s = loadSortSettings(); s.blockedTimes = s.blockedTimes.map(b=>b.label === 'Sleep' ? {...b,start:60} : b); saveSortSettings(s); sortSettings = loadSortSettings(); save(load()); });
  await share('Park'); await share('Cinema');
  await desk(); await desk();
  const park = await at(screen,'Park',2), cinema = await at(screen,'Cinema',2);
  assert(park >= 900 && park <= 960,'the park is after work and before the rain',park);
  assert(cinema >= 1290,'a film at its own late hours, not in the usual day',cinema);
  await sam.evaluate(()=>save(load().filter(h=>!['Park','Cinema'].includes(h.name))));
  // A film after supper on a full evening: its place does not come and go.
  await sam.evaluate(()=>{ const s = loadSortSettings(); s.blockedTimes = s.blockedTimes.concat({label:'Class',start:900,end:1200,days:[]}); saveSortSettings(s); sortSettings = loadSortSettings();
    save(load().concat(normalize([{hid:'film',name:'Film',type:'keepup',target:1,durationMinutes:90,logs:[]},{hid:'supper',name:'Supper',type:'keepup',target:1,durationMinutes:30,allowedTimeStart:1140,allowedTimeEnd:1260,logs:[]}]))); });
  await share('Film'); await share('Supper',{who:[],doers:[],before:(await item(sam,'Film')).id});
  const film = [];
  for(let n = 0;n < 6;n++){ await desk(); film.push(await screen.evaluate(()=>{ const s = familyState(), i = s.items.find(i=>i.name === 'Film'), t = s.desk.times[`${i.id}|${familyAddDays(familyDayKey(Date.now()),2)}`]; return t ? t[0] : null; })); }
  assert(film.slice(2).every(t=>t != null && t === film[5] && t >= 1230),'what comes after something else keeps its place, late if need be',film);
  await sam.evaluate(()=>save(load().filter(h=>!['Film','Supper'].includes(h.name))));
  // The form.
  await sam.evaluate(()=>{ openDetail(load().findIndex(h=>h.name === 'Dinner')); });
  await sam.clock.runFor(800);
  await sam.evaluate(()=>document.getElementById('detail-family').click());
  await sam.waitForSelector('#family-set');
  const form = await sam.evaluate(()=>({open:$('family-set').open,text:$('family-set').querySelector('summary').textContent.trim(),fields:[...document.querySelectorAll('#family-body input,#family-body select')].filter(x=>x.offsetParent && x.checkVisibility()).map(x=>x.id),wide:document.documentElement.scrollWidth}));
  assert(!form.open && form.fields.length <= 3,'sharing asks who, not what is set already',form);
  await sam.click('[data-save]');
  await sam.clock.runFor(500);
  { const h = await habit(sam,'Dinner'); assert(h.allowedTimeStart === 1020 && h.allowedTimeEnd === 1290,'and saving it unopened changes nothing',[h.allowedTimeStart,h.allowedTimeEnd,await item(sam,'Dinner')]); }

  await browser.close();
  console.log(`\nfamily-shared-job-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
