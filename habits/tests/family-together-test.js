// What I change reaches the shared display together with my new plan. Alone, the
// display would work out a day of its own, in another order than this phone's.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-together-test.js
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
  const context = await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
  await relay.attach(context);
  await context.route(/open-meteo/,route=>route.abort());
  const page = await context.newPage();
  page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
  await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
  await page.clock.install({time:new Date('2026-12-29T10:00:00')});
  await page.goto(baseUrl,{waitUntil:'load'});
  // Every sync, as the scopes it sent and when.
  const watch = ()=>page.evaluate(()=>{
    window.sent = [];
    const fetch = shareFetch;
    shareFetch = async(path,opts)=>{
      const scopes = [...new Set((opts.body && opts.body.records || []).map(r=>r.scope))].sort();
      if(/\/sync$/.test(path) && scopes.length) window.sent.push({at:Date.now(),scopes});
      return fetch(path,opts);
    };
  });
  const wait = async seconds=>{ for(let n = 0;n < seconds * 2;n++){ await page.clock.runFor(500); await page.evaluate(()=>new Promise(done=>{ const c = new MessageChannel(); c.port1.onmessage = done; c.port2.postMessage(0); })); } };
  const settled = async()=>{
    for(let n = 0;n < 100;n++){ await wait(1); if(!(await page.evaluate(()=>familyPlanPending()))) return true; await new Promise(done=>setTimeout(done,50)); }
    return false;
  };
  await page.evaluate(async()=>{
    save(normalize(['Gym','Oil change','Groceries','Laundry','Call home','Read'].map((name,n)=>({name,type:'keepup',target:1,durationMinutes:20 + n * 5,logs:[]}))));
    render();
    await familyCreate('Sam');
    familySetShare(true);
  });
  // A display in the family.
  const id = await page.evaluate(()=>familyStore().id);
  relay.families.get(id).devices.set('display',{id:'screen-1',role:'display',createdAt:Date.now(),lastSeenAt:Date.now()});
  await page.evaluate(()=>familySyncNow());
  assert(await settled(),'home has its plan');
  await wait(200);
  assert(await page.evaluate(async()=>!Object.keys(familyStore().outbox).length && !(await familySelfChanges(familyStore())).length),'the display has everything');
  await wait(200);

  // While the planner is still at it, nothing goes out alone.
  await watch();
  const at = await page.evaluate(()=>{
    window.real = homePlannerDirtyKey;
    homePlannerDirtyKey = data=>window.real(data) + (window.busy ? ` busy ${window.busy++}` : '');
    window.busy = 1;   // Another key each time: no plan is ever the one for this list.
    const data = load(); data.find(h=>h.name === 'Laundry').logs.push(Date.now()); save(data);
    return Date.now();
  });
  // Opening the app asks the relay at once; that must not take the list along.
  await page.evaluate(()=>familySyncNow());
  await wait(20);
  assert(!(await page.evaluate(()=>window.sent)).some(s=>s.scopes.includes('self')),'the list waits for its plan',await page.evaluate(()=>window.sent));
  await page.evaluate(()=>{ window.busy = 0; render(); });
  await settled();
  await wait(12);
  const sent = await page.evaluate(()=>window.sent), first = sent.find(s=>s.scopes.includes('self'));
  assert(first && first.scopes.includes('plan'),'both in one message',sent);
  assert(first && first.at - at < 45000,'soon after the plan is ready, not minutes later',first && (first.at - at) / 1000);

  // The planner never answers: the list goes alone in the end.
  await wait(200);
  await page.evaluate(()=>{ window.sent.length = 0; window.busy = 1; const data = load(); data.find(h=>h.name === 'Read').logs.push(Date.now()); save(data); });
  await wait(30);
  assert(!(await page.evaluate(()=>window.sent)).some(s=>s.scopes.includes('self')),'still waiting after half a minute');
  await wait(25);
  assert((await page.evaluate(()=>window.sent)).some(s=>s.scopes.includes('self')),'not longer than that',await page.evaluate(()=>window.sent));
  await page.evaluate(()=>{ window.busy = 0; render(); });
  await settled(); await wait(200);

  // A plan the closed app sent, which this one never made, is put right.
  await page.evaluate(()=>{ window.sent.length = 0; familyBridge().planOf = 1; scheduleFamilyPlan(weekSnapshotForExport()); });
  await wait(12);
  assert((await page.evaluate(()=>window.sent)).some(s=>s.scopes.includes('plan')),'this phone\'s plan counts again');
  // Quiet stays quiet.
  await wait(200);
  await page.evaluate(()=>{ window.sent.length = 0; });
  await wait(400);
  assert((await page.evaluate(()=>window.sent)).length <= 1,'nothing new, next to nothing sent',await page.evaluate(()=>window.sent));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
