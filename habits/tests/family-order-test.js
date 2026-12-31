// One person's thing before another person's: shared, or still their own.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-order-test.js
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
  const open = async()=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:320,height:640}});
    await relay.attach(context);
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    page.setDefaultTimeout(8000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(baseUrl,{waitUntil:'load'});
    return page;
  };
  const [sam,noor] = await Promise.all([open(),open()]);
  const sync = async()=>{ for(const page of [sam,noor,sam,noor]) await page.evaluate(async()=>{ await familySyncNow(); familyApply(); await familySyncNow(); }); };
  await sam.evaluate(()=>familyCreate('Sam'));
  await noor.evaluate(()=>{ window.joined = false; familyStartJoin('member',step=>{ window.step = step; if(step.state === 'joined') window.joined = true; }); });
  await noor.waitForFunction(()=>window.step && step.state === 'ready');
  const ask = await noor.evaluate(()=>[parseHouseholdAgendaPairingHash(new URL(step.href).hash),step.code]);
  await sam.evaluate(async([pairing,code])=>{ await familyApprove(pairing,code,'member',familyNewMember('Noor',{care:false})); await familySyncNow(); },ask);
  for(let n = 0;n < 6 && !await noor.evaluate(()=>window.joined);n++){ await noor.clock.runFor(2100); await noor.waitForTimeout(80); }

  // Noor shows her own plans; Sam has a gym habit nobody else sees.
  await noor.evaluate(()=>{ save(normalize([{name:'Yoga',type:'keepup',target:1,durationMinutes:30,logs:[]},{name:'Pick up parcel',type:'task',durationMinutes:20,logs:[]},{name:'Secret',type:'keepup',target:1,showOnSharedDisplay:false,logs:[]}])); });
  await sam.evaluate(()=>save(normalize([{name:'Gym',type:'keepup',target:1,durationMinutes:45,logs:[]}])));
  const planOf = (page,name,start)=>page.evaluate(({name,start})=>{
    const base = dayStart(Date.now()), h = load().find(x=>x.name === name);
    return familyPublishPlan({days:[{dayBase:base,timeline:[{kind:'fill',h,start:base + start * 60000,end:base + (start + h.durationMinutes) * 60000}]}]});
  },{name,start});
  await noor.evaluate(()=>{ familyBridge().share = true; saveFamilyBridge(); });
  await planOf(noor,'Yoga',900);
  await sync();

  // ---- Sam's own gym waits for Noor's own yoga ----
  await sam.evaluate(()=>{ openFamilySheet(); familyEdit(); });
  await sam.click('[data-kind="job"]');
  await sam.fill('#family-item-name','Walk the dog');
  await sam.click('.family-more summary');
  const offered = await sam.evaluate(()=>[...document.querySelectorAll('#family-after option')].map(o=>o.textContent));
  assert(offered.includes('Yoga') && offered.includes('Pick up parcel') && !offered.includes('Secret'),'I can choose from what she shows of her own, and only that',offered);
  await sam.selectOption('#family-after',{label:'Yoga'});
  await sam.click('[data-chips="doers"] >> text=Sam');
  assert(await sam.evaluate(()=>document.getElementById('family-after').selectedOptions[0].textContent) === 'Yoga','the choice stays while I fill in the rest');
  assert(await sam.evaluate(()=>document.getElementById('family-body').scrollWidth <= document.getElementById('family-body').clientWidth),'and fits a 320px phone');
  await sam.click('[data-save]');
  await sync();
  const link = await noor.evaluate(()=>{ const s = familyState(), y = s.items.find(i=>i.name === 'Yoga'), w = s.items.find(i=>i.name === 'Walk the dog'); return {before:y.before === w.id,mine:y.doers[0] === familyMe().id,copies:load().filter(h=>h.name === 'Yoga').length,target:load().find(h=>h.name === 'Yoga').target}; });
  assert(link.before && link.mine && link.copies === 1 && link.target === 1,'her yoga is still hers, once, now linked before his walk',link);
  await planOf(noor,'Yoga',900);
  await sync();
  const walk = ()=>sam.evaluate(()=>{ const h = load().find(x=>x.name === 'Walk the dog'), s = familyState(), d = familyDay(s,familyTodayKey(),Date.now()), r = d.timed.concat(d.anytime).find(x=>x.name === 'Walk the dog'); return {from:h.allowedTimeStart,start:r.start,text:familyRowText(r,s,false)}; });
  let now = await walk();
  assert(now.from === 930 && now.start >= 930,'his planner may not put the walk before her yoga ends at 3:30',now);
  assert(/after Yoga \(Noor\)/.test(now.text),'and it says what it waits for',now);
  const real = await sam.evaluate(()=>buildWeekAgenda(load(),sortSettings,1,{fastGraph:true}).days[0].timeline.filter(r=>r.h && r.h.name === 'Walk the dog').map(r=>familyMinuteOf(r.start)));
  assert(real.length === 1 && real[0] >= 930,'and his planner heeds it',real);
  await planOf(noor,'Yoga',1020);
  await sync();
  assert((await walk()).from === 1050,'she moves yoga later: his walk follows',await walk());
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Yoga'); h.logs.push(Date.now()); save(d); });
  await sync();
  now = await walk();
  assert(now.from == null && /ready, Yoga done/.test(now.text),'she does it early: the walk is ready now',now);

  // ---- "right after", the same two choices as between my own things ----
  await noor.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Yoga'); h.logs = []; h.lastLog = null; save(d); });
  await sync();
  await sam.evaluate(()=>{ openFamilySheet(); familyEdit(familyState().items.find(i=>i.name === 'Walk the dog').id,familyTodayKey()); });
  await sam.click('[data-chips="after-right"] >> text=right after');
  await sam.click('[data-save]');
  await sync();
  await planOf(noor,'Yoga',850);
  await sync();
  const close = await sam.evaluate(()=>{ const h = load().find(x=>x.name === 'Walk the dog'); return [h.allowedTimeStart,h.preferredTimeStart]; });
  assert(close[0] === 880 && close[1] === 880,'right after: his planner aims for the minute she ends',close);
  assert(/right after Yoga \(Noor\)/.test((await walk()).text),'in the same words',await walk());
  await sam.evaluate(()=>familyEdit(familyState().items.find(i=>i.name === 'Walk the dog').id,familyTodayKey()));
  await sam.click('[data-chips="after-right"] button:first-child');
  await sam.click('[data-save]');
  await sync();
  assert(await sam.evaluate(()=>load().find(x=>x.name === 'Walk the dog').preferredTimeStart) == null,'and back to plain after');

  // ---- an event first, a job after ----
  await sam.evaluate(async()=>{ const id = n=>familyState().members.find(m=>m.name === n).id, t = familyTodayKey();
    await familyPutItem({id:'home',name:'Noor comes home',kind:'event',start:17 * 60,duration:15,date:t,who:[id('Noor')],before:'bath'});
    await familyPutItem({id:'bath',name:'Bath time',kind:'job',doers:[id('Sam')],duration:20,date:t}); });
  await sync();
  assert(await sam.evaluate(()=>load().find(h=>h.name === 'Bath time').allowedTimeStart) === 1035,'a job can wait for the end of someone’s event');
  assert(await sam.evaluate(()=>{ const s = familyState(), at = familyMinuteTs(familyTodayKey(),1040), d = familyDay(s,familyTodayKey(),at), r = d.timed.concat(d.anytime).find(x=>x.name === 'Bath time'); return familyNeedsText(r,s); }) === 'ready, Noor comes home done','which is ready once it is over');

  // ---- several things before one, and taking a link away ----
  await sam.evaluate(async()=>{ const t = familyTodayKey();
    await familyPutItem({id:'dinner',name:'Dinner',kind:'event',start:19 * 60,duration:45,date:t});
    await familyPutItem({id:'a1',name:'Cook',kind:'job',date:t,before:'dinner'}); await familyPutItem({id:'a2',name:'Set table',kind:'job',date:t,before:'dinner'});
    openFamilySheet(); familyEdit('dinner',t); });
  await sam.fill('#family-item-name','Supper');
  await sam.click('[data-save]');
  assert(await sam.evaluate(()=>familyState().items.filter(i=>i.before === 'dinner').length) === 2,'saving dinner keeps both things that come before it');
  await sam.evaluate(()=>familyEdit('bath',familyTodayKey()));
  await sam.selectOption('#family-after','');
  await sam.click('[data-save]');
  await sync();
  assert(await noor.evaluate(()=>familyState().items.find(i=>i.id === 'home').before) === '' && await sam.evaluate(()=>load().find(h=>h.name === 'Bath time').allowedTimeStart) == null,'choosing "nothing" lets it start whenever');
  // ---- a time settled by the screen, on a full day ----
  const settle = (minute,name = 'cook3')=>sam.evaluate(async([minute,name])=>{ const f = familyStore(), t = familyAddDays(familyTodayKey(),1);
    if(!familyState().items.some(i=>i.id === name)) await familyPutItem({id:name,name:'Make soup',kind:'job',doers:[familyMe().id],duration:45,date:familyTodayKey(),repeat:'weekly',days:[0,1,2,3,4,5,6]});
    const item = familyState().items.find(i=>i.id === name);
    f.records.desktest = {scope:'desk',revision:1,writer:'x',updatedAt:1,data:{t:'desk',at:Date.now(),starts:{},doers:{},times:minute == null ? {} : {[`${name}|${t}`]:[familyPinOn(item,t) == null ? minute : familyPinOn(item,t),item.edited]},dates:{},gaps:[],stuck:[]}};
    _familyStateCache = null; familyApply();
    const h = load().find(x=>x.name === 'Make soup'), w = buildWeekAgenda(load(),sortSettings,3,{fastGraph:true});
    return {plans:planLogEntries(h.logs).map(l=>familyMinuteOf(l.ts)),window:[h.allowedTimeStart,h.allowedTimeEnd],days:w.days.map(d=>d.timeline.filter(r=>r.h && r.h.name === 'Make soup' && r.start).map(r=>familyMinuteOf(r.start)))}; },[minute,name]);
  await sam.evaluate(()=>{ const d = load(); for(let n = 0;n < 30;n++) d.push({name:`Chore ${n}`,type:'keepup',target:1,durationMinutes:45,logs:[]}); save(normalize(d)); });
  let soup = await settle(450);
  assert(soup.plans.length === 1 && soup.days[1].length === 1 && soup.days[1][0] === 450 && soup.window[0] == null,'on a full day it still gets exactly that time, that day only',soup);
  soup = await settle(480);
  assert(soup.plans.length === 1 && soup.days[1][0] === 480,'and moves when the screen moves it',soup);
  await sam.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Make soup'); h.logs[0].ts += 3600000; save(d); });
  soup = await settle(480);
  assert(soup.plans.length === 1 && soup.days[1][0] === 540,'a time he moved himself stays',soup);
  soup = await settle(510);
  assert(soup.plans.length === 1 && soup.days[1][0] === 540,'also when the screen finds another one',soup);
  await sam.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Make soup'); h.logs = []; save(d); });
  soup = await settle(null);
  assert(!soup.plans.length,'nothing settled: nothing held',soup);
  // Something for her that must leave room for him: the first may not come late.
  await noor.evaluate(async()=>{ const id = n=>familyState().members.find(m=>m.name === n).id, t = familyAddDays(familyTodayKey(),1);
    await familyPutItem({id:'buy',name:'Buy fish',kind:'job',doers:[id('Sam')],duration:20,date:t,before:'grill'}); await familyPutItem({id:'grill',name:'Grill fish',kind:'job',doers:[id('Noor')],duration:40,date:t}); });
  await sync();
  const fish = await sam.evaluate(()=>{ const d = load(), h = d.find(x=>x.name === 'Buy fish'); return {hours:[h.allowedTimeStart,h.allowedTimeEnd],at:buildWeekAgenda(d,sortSettings,2,{fastGraph:true}).days[1].timeline.filter(r=>r.h && r.h.name === 'Buy fish').map(r=>familyMinuteOf(r.start)),item:familyState().items.find(i=>i.id === 'buy')}; });
  assert(fish.hours[1] === 1220 && fish.at.every(at=>at + 20 <= 1220) && fish.item.from == null && fish.item.to == null,'on a full day the first of two still leaves room for the second, and its own rules stay as they were',fish);
  await sam.evaluate(()=>{ delete familyStore().records.desktest; _familyStateCache = null; familyDeleteItem('cook3'); save(load().filter(h=>!/^Chore /.test(h.name))); });
  await sync();

  // ---- a pair for tomorrow, through both people's real planners ----
  await sam.evaluate(async()=>{ const id = n=>familyState().members.find(m=>m.name === n).id, t = familyAddDays(familyTodayKey(),1);
    await familyPutItem({id:'cut',name:'Cut vegetables',kind:'job',doers:[id('Noor')],duration:30,date:t,before:'cook2',right:true});
    await familyPutItem({id:'cook2',name:'Cook it',kind:'job',doers:[id('Sam')],duration:45,date:t}); });
  await sync();
  const plan = page=>page.evaluate(async()=>{ const week = buildWeekAgenda(load(),sortSettings,3,{fastGraph:true}); await familyPublishPlan(week);
    return week.days.map(d=>d.timeline.filter(r=>r.h && /Cut veg|Cook it/.test(r.h.name)).map(r=>[r.h.name,new Date(r.start).getHours() * 60 + new Date(r.start).getMinutes()])); });
  const cut = await plan(noor);
  assert(!cut[0].length && cut[1].length === 1,'a job dated tomorrow is planned tomorrow, not today',cut);
  await sync();
  const cook = await plan(sam);
  assert(!cook[0].length && cook[1].length === 1 && cook[1][0][1] >= cut[1][0][1] + 30 && cook[1][0][1] <= cut[1][0][1] + 60,'his part lands right after hers',{cut,cook});
  await sync();
  const seen = await noor.evaluate(()=>{ const d = familyDay(familyState(),familyAddDays(familyTodayKey(),1),Date.now()); return d.timed.concat(d.anytime).filter(r=>/Cut veg|Cook it/.test(r.name)).map(r=>[r.name,r.start]); });
  assert(seen.length === 2 && seen[0][1] === cut[1][0][1] && seen[1][1] === cook[1][0][1],'the family page shows the same times as their planners',seen);
  console.log(`\nfamily-order-test: ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
