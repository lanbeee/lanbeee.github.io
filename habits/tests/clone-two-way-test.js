// A personal clone keeps both devices the same: entries, undo, planned times,
// snoozes, places and different edits to one item, plus full history and leaving.
// HABITS_URL=http://127.0.0.1:4181/ node tests/clone-two-way-test.js
const { chromium } = require('playwright');
const { createShareRelay } = require('./helpers/share-relay-mock');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  const relay = createShareRelay();
  const open = async()=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
    await relay.attach(context);
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.on('pageerror',error=>console.error('  page error:',error.message));
    page.on('dialog',dialog=>dialog.accept());
    await page.goto(baseUrl,{waitUntil:'load'});
    return page;
  };
  const main = await open(), second = await open();

  const link = await main.evaluate(async()=>{
    const now = Date.now(), day = 86400000;
    const make = (hid,name,extra = {})=>({hid,name,type:'keepup',target:1,durationMinutes:20,logs:[],...extra});
    save(normalize([
      make('aaaaaaaa','Water',{logs:Array.from({length:400},(_,i)=>({ts:now - (401 - i) * day,note:`day ${i}`}))}),
      make('bbbbbbbb','Walk',{logs:[now - 2 * day]}),
      make('cccccccc','Read'),make('dddddddd','Stretch'),make('eeeeeeee','Dishes')
    ]));
    saveSortSettings({...loadSortSettings(),locations:[{id:'home',name:'Home',lat:41.9,lng:-87.6}]});
    sortSettings = loadSortSettings();
    const feed = await createHouseholdAgendaFeed();
    const pairingId = shareRandomHex(16), deviceCredential = shareRandomHex(32);
    saveAgendaFeedRecord({...feed,devices:[{pairingId,pairedAt:Date.now()}]});
    return {feedId:feed.feedId,contentKey:feed.contentKey,replicaKey:feed.replicaKey,pairingId,deviceCredential};
  });
  relay.addAgendaDevice(link.feedId,link.deviceCredential,link.pairingId);
  const publish = ()=>main.evaluate(()=>publishHouseholdAgendaNow({manual:true,forceCompletionSync:true}).then(()=>true));
  const pull = ()=>second.evaluate(async()=>{ await refreshReplicaDevice({manual:true}); await flushReplicaOutbox(); });
  const round = async()=>{ await pull(); await publish(); await pull(); };
  await publish();
  const sent = relay.agendas.get(link.feedId).replica;
  assert(sent && sent.ciphertext.length < 40000,'the whole library is compressed before it is sent',sent && sent.ciphertext.length);
  await second.evaluate(value=>localStorage.setItem(AGENDA_DISPLAY_KEY,JSON.stringify(value)),link);
  await second.goto(baseUrl,{waitUntil:'load'});
  await second.waitForFunction(()=>replicaEnrollment()?.replicaMode === 'clone' && load().length === 5);
  const first = await second.evaluate(()=>({
    logs:load().find(h=>h.hid === 'aaaaaaaa').logs.length,
    barHidden:document.querySelector('.replica-display-bar')?.hidden === true
  }));
  assert(first.logs === 400,'the second device gets the full history',first);
  assert(first.barHidden,'a phone does not get the wall-screen bar');

  // Entries with a value and note, twice in one day.
  await second.evaluate(()=>{
    const data = load(), water = data.find(h=>h.hid === 'aaaaaaaa'), now = Date.now();
    water.logs.push({ts:now - 60000,value:250,note:'glass one'},{ts:now - 30000,value:500,note:'bottle'});
    save(data);
  });
  await round();
  const water = page=>page.evaluate(()=>load().find(h=>h.hid === 'aaaaaaaa').logs.slice(-2).map(log=>[log.value,log.note]));
  assert(JSON.stringify(await water(main)) === '[[250,"glass one"],[500,"bottle"]]','amounts and notes reach the main device, both entries kept',await water(main));
  assert(JSON.stringify(await water(second)) === '[[250,"glass one"],[500,"bottle"]]','they stay on the second device too',await water(second));

  // Undo one, edit the other, on the second device.
  await second.evaluate(()=>{
    const data = load(), item = data.find(h=>h.hid === 'aaaaaaaa');
    item.logs = item.logs.filter(log=>log.note !== 'glass one').map(log=>log.note === 'bottle' ? {...log,value:750} : log);
    save(data);
  });
  await round();
  assert(JSON.stringify((await water(main))[1]) === '[750,"bottle"]' && (await water(main))[0][1] === 'day 399','an undone and an edited entry change on the main device',await water(main));
  // Undo on the main device.
  await main.evaluate(()=>{ const data = load(), item = data.find(h=>h.hid === 'aaaaaaaa'); item.logs = item.logs.filter(log=>log.note !== 'bottle'); save(data); });
  await round();
  assert((await water(second))[1][1] === 'day 399','an entry undone on the main device leaves the second one',await water(second));

  // Log and undo before anything was sent.
  await second.evaluate(()=>{
    let data = load(); data.find(h=>h.hid === 'dddddddd').logs.push(Date.now()); save(data);
    data = load(); data.find(h=>h.hid === 'dddddddd').logs = []; save(data);
  });
  await round();
  assert(await main.evaluate(()=>load().find(h=>h.hid === 'dddddddd').logs.length) === 0,'a mistaken tap undone right away never lands');

  // Planned time and snooze.
  const planned = await second.evaluate(()=>{
    const data = load(), read = data.find(h=>h.hid === 'cccccccc'), walk = data.find(h=>h.hid === 'bbbbbbbb');
    const at = dayStart(Date.now()) + 86400000 + 15 * 3600000;
    read.logs.push({ts:at,plan:true,timed:true});
    walk.snoozedUntil = Date.now() + 3 * 86400000;
    save(data);
    return {at,until:walk.snoozedUntil};
  });
  await round();
  const plans = page=>page.evaluate(()=>({
    plan:load().find(h=>h.hid === 'cccccccc').logs.find(log=>log && log.plan)?.ts || null,
    until:load().find(h=>h.hid === 'bbbbbbbb').snoozedUntil
  }));
  const mainPlans = await plans(main), secondPlans = await plans(second);
  assert(mainPlans.plan === planned.at && secondPlans.plan === planned.at,'a planned time is the same on both',[planned,mainPlans,secondPlans]);
  assert(mainPlans.until === planned.until && secondPlans.until === planned.until,'a snooze is the same on both',[planned,mainPlans,secondPlans]);
  await second.evaluate(()=>{ const data = load(), item = data.find(h=>h.hid === 'cccccccc'); item.logs = item.logs.filter(log=>!(log && log.plan)); save(data); });
  await round();
  assert((await plans(main)).plan === null && (await plans(second)).plan === null,'a removed planned time stays removed');

  // Places and busy times.
  await second.evaluate(()=>saveSortSettings({...loadSortSettings(),
    locations:[...loadSortSettings().locations,{id:'gym',name:'Gym',lat:41.8,lng:-87.7}],
    blockedTimes:[...(loadSortSettings().blockedTimes || []),{label:'school run',days:[1,2],start:480,end:510}]}));
  await main.evaluate(()=>saveSortSettings({...loadSortSettings(),
    locations:[...loadSortSettings().locations,{id:'shop',name:'Shop',lat:41.7,lng:-87.5}]}));
  await round();
  const places = page=>page.evaluate(()=>({
    names:loadSortSettings().locations.map(item=>item.name).sort().join(),
    busy:loadSortSettings().blockedTimes.some(item=>item.label === 'school run')
  }));
  const placesMain = await places(main), placesSecond = await places(second);
  assert(placesMain.names === 'Gym,Home,Shop' && placesSecond.names === 'Gym,Home,Shop','places added on each device end up on both',[placesMain,placesSecond]);
  assert(placesMain.busy && placesSecond.busy,'busy times go both ways');
  await second.evaluate(()=>saveSortSettings({...loadSortSettings(),locations:loadSortSettings().locations.filter(item=>item.id !== 'gym')}));
  await round();
  assert((await places(main)).names === 'Home,Shop','a place removed on the second device is removed on the main one');

  // The same item edited on both while apart.
  await second.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').name = 'Long walk'; save(data); });
  await main.waitForTimeout(20);
  await main.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').durationMinutes = 55; save(data); });
  await round();
  const walk = page=>page.evaluate(()=>{ const h = load().find(item=>item.hid === 'bbbbbbbb'); return `${h.name}|${h.durationMinutes}`; });
  assert(await walk(main) === 'Long walk|55' && await walk(second) === 'Long walk|55','different edits to one item are both kept',[await walk(main),await walk(second)]);
  await main.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').name = 'Old idea'; save(data); });
  await main.waitForTimeout(20);
  await second.evaluate(()=>{ const data = load(); data.find(h=>h.hid === 'bbbbbbbb').name = 'Latest idea'; save(data); });
  await round();
  assert(await walk(main) === 'Latest idea|55' && await walk(second) === 'Latest idea|55','when both change the same thing, the later edit wins',[await walk(main),await walk(second)]);

  // Offline adds and removals on both sides.
  relay.offline = true;
  await second.evaluate(()=>{ const data = load().filter(h=>h.hid !== 'eeeeeeee'); data.push(normalize([{hid:'ffffffff',name:'Added offline',type:'keepup',target:3,logs:[{ts:Date.now(),note:'first'}]}])[0]); save(data); });
  await pull();
  relay.offline = false;
  await round(); await round();
  const names = page=>page.evaluate(()=>load().map(h=>`${h.name}:${h.hid === 'ffffffff' ? h.logs.length : ''}`).sort().join());
  assert(await names(main) === await names(second) && /Added offline:1/.test(await names(main)) && !/Dishes/.test(await names(main)),'offline adds and removals arrive once the internet is back',[await names(main),await names(second)]);

  // Settings on both sides.
  const panel = await second.evaluate(()=>{ syncHouseholdAgendaSettings(); return {
    clone:!document.getElementById('settings-agenda-clone').hidden,
    owner:!document.getElementById('settings-agenda-active').hidden,
    text:document.getElementById('settings-agenda-clone-status').textContent
  }; });
  assert(panel.clone && !panel.owner && /synced/.test(panel.text),'the second device says it is linked and synced',panel);

  // Unlinked by the main device: nothing is lost.
  await main.evaluate(()=>revokeHouseholdAgendaDevice(agendaFeedRecord().devices[0].pairingId));
  await Promise.all([second.waitForNavigation({waitUntil:'load'}).catch(()=>{}),second.evaluate(()=>void refreshReplicaDevice({manual:true}))]);
  await second.waitForSelector('#clone-ended',{timeout:8000});
  const after = await second.evaluate(()=>({count:load().length,enrolled:Boolean(replicaEnrollment()),path:location.pathname}));
  assert(after.count === 5 && !after.enrolled && !/agenda-display/.test(after.path),'after unlinking, the second device keeps everything and stays in Tings',after);
  await second.click('#clone-ended button');
  assert(await second.locator('#clone-ended').count() === 0,'the notice can be closed');
  assert(await main.evaluate(()=>localStorage.getItem('tings_clone_edits_v1')) === null,'edit tracking stops with the last clone');

  // Reading compressed data without browser support.
  const inflated = await main.evaluate(async()=>{
    const text = JSON.stringify(Array.from({length:3000},(_,i)=>({i,name:`item ${i % 7}`,note:'é✓'.repeat(i % 5)})));
    const packed = await shareGzip(new TextEncoder().encode(text));
    return {same:new TextDecoder().decode(shareInflateGzip(packed)) === text,ratio:packed.length / text.length};
  });
  assert(inflated.same,'older iPhones can open compressed data too',inflated);

  await browser.close();
  console.log(`\nclone-two-way-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
