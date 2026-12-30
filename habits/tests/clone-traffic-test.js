// What a personal clone costs: an edit is one message each way however much is
// in it, listening is free, and a quiet or reopened device asks for nothing.
// HABITS_URL=http://127.0.0.1:4181/ node tests/clone-traffic-test.js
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
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
    await relay.attach(context);
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    page.on('dialog',dialog=>dialog.accept());
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(baseUrl,{waitUntil:'load'});
    return page;
  };
  const [main,second] = await Promise.all([open(),open()]), pages = [main,second];
  const still = page=>page.waitForFunction(()=>!_replicaRefreshBusy && !_replicaFlushBusy && !_replicaPull && !_agendaPublishInFlight && !_agendaHeard
    && Object.values(_shareLive).every(l=>!l.asks.size && !l.calls.length && (!l.ws || l.open)),null,{polling:10});
// Time jumps, but never past an answer that is still on its way.
  const advance = async(ms,step)=>{ for(let at = 0;at < ms;at += step) await Promise.all(pages.map(async page=>{ await page.clock.fastForward(Math.min(step,ms - at)); await still(page); })); };
  // Real answers need real moments between the ticks.
  const soon = async(ms = 12000)=>{ for(let at = 0;at < ms;at += 1000){ await advance(1000,1000); await new Promise(r=>setTimeout(r,20)); } };
  const used = ()=>({messages:relay.messages,opened:relay.opened,http:relay.plain,asked:relay.requests.filter(r=>/^GET/.test(r)).length});
  const since = before=>Object.fromEntries(Object.entries(used()).map(([key,value])=>[key,value - before[key]]));

  const link = await main.evaluate(async()=>{
    const make = (hid,name)=>({hid,name,type:'keepup',target:1,durationMinutes:20,logs:[]});
    save(normalize([make('aaaaaaaa','Water'),make('bbbbbbbb','Walk'),make('cccccccc','Read')]));
    const feed = await createHouseholdAgendaFeed(), pairingId = shareRandomHex(16), deviceCredential = shareRandomHex(32);
    saveAgendaFeedRecord({...feed,devices:[{pairingId,pairedAt:Date.now()}]});
    return {feedId:feed.feedId,contentKey:feed.contentKey,replicaKey:feed.replicaKey,pairingId,deviceCredential};
  });
  relay.addAgendaDevice(link.feedId,link.deviceCredential,link.pairingId);
  await main.evaluate(()=>publishHouseholdAgendaNow({manual:true,forceCompletionSync:true}).then(()=>true));
  await second.evaluate(value=>localStorage.setItem(AGENDA_DISPLAY_KEY,JSON.stringify(value)),link);
  await second.goto(baseUrl,{waitUntil:'load'});
  await second.waitForFunction(()=>replicaEnrollment()?.replicaMode === 'clone' && load().length === 3);
  await advance(4 * 60000,20000);
  await Promise.all(pages.map(page=>page.waitForFunction(()=>Object.values(_shareLive).some(live=>live.open && live.heard === live.since))));
  assert(relay.sockets.size === 2,'each device keeps one connection',relay.sockets.size);
  const same = ()=>Promise.all(pages.map(page=>page.evaluate(()=>JSON.stringify(load().map(h=>[h.hid,h.name,normalizeLogs(h.logs).length]).sort())))).then(([a,b])=>a === b);

  // ---- a lot at once on the second device ----
  let before = used();
  await second.evaluate(()=>{
    for(let n = 0;n < 6;n++){ const data = load(); data.push(...normalize([{name:`Thing ${n}`,type:'keepup',target:1,durationMinutes:10,logs:[]}])); save(data); }
    const data = load(); data.find(h=>h.hid === 'aaaaaaaa').logs.push(Date.now()); data.find(h=>h.hid === 'bbbbbbbb').name = 'Long walk'; save(data);
    saveSortSettings({...loadSortSettings(),locations:[{id:'gym',name:'Gym',lat:41.8,lng:-87.7}]});
  });
  await soon();
  let cost = since(before);
  assert(cost.messages === 2 && cost.asked === 0 && cost.http === 0 && cost.opened === 0,'ten changes on the second device: one message to send them, one back from the main device',cost);
  assert(await same() && await main.evaluate(()=>load().length === 9 && loadSortSettings().locations.length === 1),'and both are the same again within seconds');
  assert(await second.evaluate(()=>{ const e = replicaEnrollment(); return !(e.replicaOutbox || []).length && !Object.keys(e.replicaPendingChanges || {}).length && !Object.keys(e.replicaPendingDefinitions || {}).length; }),'nothing is left waiting on the second device');
  assert([...relay.agendas.values()][0].queue.size === 0 && await main.evaluate(()=>!agendaFeedRecord().ackIds.length),'nor at the relay');

  // ---- the main device ----
  await advance(4 * 60000,20000);
  before = used();
  await main.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'cccccccc').logs.push(Date.now()); save(data); });
  await soon();
  cost = since(before);
  assert(cost.messages === 1 && cost.asked === 0 && await same(),'a change on the main device is one message, and the second one only listens',cost);

  // ---- many in a row: at most every three minutes ----
  await advance(4 * 60000,20000);
  before = used();
  for(let n = 0;n < 9;n++){
    await main.evaluate(n=>{ const data = load(); data.find(h=>h.hid === 'cccccccc').name = `Read ${n}`; save(data); },n);
    await advance(20000,5000);
  }
  await advance(3 * 60000 + 10000,10000);
  cost = since(before);
  assert(cost.messages === 2 && await second.evaluate(()=>load().find(h=>h.hid === 'cccccccc').name === 'Read 8'),'three busy minutes are two messages',cost);

  // ---- heard, undone here, and then read again from the relay ----
  await advance(4 * 60000,20000);
  const walks = ()=>Promise.all(pages.map(page=>page.evaluate(()=>normalizeLogs(load().find(h=>h.hid === 'bbbbbbbb').logs).length)));
  await main.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'cccccccc').durationMinutes = 25; save(data); });
  await soon(6000);                                         // so it is not the main device's turn
  await second.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').logs.push(Date.now()); save(data); });
  await soon(6000);
  const heard = await walks();
  await main.evaluate(async()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').logs = []; save(data); await publishHouseholdAgendaNow({manual:true,forceCompletionSync:true}); });
  await soon(3000);
  assert(heard.join() === '1,1' && (await walks()).join() === '0,0','a tick heard from the second device and undone on the main one stays undone',[heard,await walks()]);

  // ---- an afternoon with both on and nobody touching them ----
  before = used();
  await main.evaluate(()=>scheduleHouseholdAgendaPublish());
  await advance(3 * 3600000,2 * 60000);
  cost = since(before);
  assert(cost.messages <= 2 * 6 && cost.opened === 0 && cost.http === 0,'times that move by themselves are not sent: three hours are a check each half hour at most',cost);

  // ---- put away and taken out ----
  const hide = (page,hidden)=>page.evaluate(hidden=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden ? 'hidden' : 'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  await second.evaluate(()=>{ const data = load(); data[0].name = 'first'; save(data); });
  await soon();
  before = used();
  await second.evaluate(()=>{ const data = load(); data[0].name = 'second'; save(data); });
  await hide(second,true); await soon(3000);
  assert(since(before).messages === 1,'what is waiting goes when the device is put away',since(before));
  await advance(40000,10000);
  assert(relay.sockets.size === 1,'and it lets go of the connection');
  before = used();
  for(let n = 0;n < 3;n++){ await hide(second,false); await advance(5000,1000); await hide(second,true); await advance(35000,5000); }
  cost = since(before);
  assert(cost.opened <= 1 && cost.http === 0,'looking three times in two minutes is one look at most',cost);
  await main.evaluate(()=>{ const data = load(); data[1].name = 'while away'; save(data); });
  await soon(); await advance(11 * 60000,60000);
  await hide(second,false); await soon();
  assert(await second.evaluate(()=>load().some(h=>h.name === 'while away')),'after a while away it catches up when opened');
  before = used();
  await second.reload({waitUntil:'load'}); await second.waitForFunction(()=>typeof _replicaRefreshBusy !== 'undefined'); await soon(5000);
  cost = since(before);
  assert(cost.opened === 0 && cost.http === 0 && cost.messages === 0,'starting the app again right after costs nothing',cost);

  // ---- nobody linked ----
  await main.evaluate(()=>revokeHouseholdAgendaDevice(agendaFeedRecord().devices[0].pairingId)); await soon(3000);
  // The second device finds out the next time it looks.
  await second.evaluate(()=>void refreshReplicaDevice({manual:true}));
  await second.waitForSelector('#clone-ended'); pages.splice(1,1);
  await soon(5000); await hide(main,true); await advance(40000,10000);
  before = used();
  await hide(main,false);
  await main.evaluate(()=>{ const data = load(); data[0].name = 'Tea'; save(data); });
  await advance(20 * 60000,60000);
  cost = since(before);
  assert(cost.messages === 0 && cost.http === 0 && cost.opened === 0,'with nobody linked the main device is silent',cost);
  await main.evaluate(()=>shareLiveStart(`/v1/agendas/${agendaFeedRecord().feedId}`,agendaFeedRecord().ownerCredential,()=>{}));
  await main.waitForFunction(()=>shareLiveUp(`/v1/agendas/${agendaFeedRecord().feedId}`));
  assert(await main.evaluate(()=>revokeHouseholdAgendaFeed().then(()=>!agendaFeedRecord(),error=>error.message)) === true,'turning it off works while connected, though the connection ends with it');

  await browser.close();
  console.log(`\nclone-traffic-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
