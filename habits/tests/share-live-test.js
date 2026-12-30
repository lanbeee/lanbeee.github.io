// The open connection that replaces asking every minute: what another device
// sends is there at once, waiting costs nothing, a device speaks at most every
// three minutes, and without a connection ordinary requests become rarer.
// HABITS_URL=http://127.0.0.1:4181/ node tests/share-live-test.js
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
  const open = async(path = '')=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
    await relay.attach(context);
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    page.setDefaultTimeout(8000);
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    await page.clock.install({time:new Date('2026-12-29T10:00:00')});
    await page.goto(new URL(path,baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const http = ()=>relay.plain;
  const settle = page=>page.waitForFunction(()=>!_familySync && !Object.keys(familyStore() && familyStore().outbox || {}).length);
  const pages = [];
  // Time jumps, but never past an answer that is still on its way.
  const quiet = page=>page.waitForFunction(()=>!_familySync && Object.values(_shareLive).every(l=>!l.asks.size && !l.pinged && (!l.ws || l.open)),null,{polling:10});
  const advance = async(ms,step = 120000)=>{ for(let at = 0;at < ms;at += step) await Promise.all(pages.map(async page=>{ await page.clock.fastForward(Math.min(step,ms - at)); await quiet(page); })); };

  // ---- a phone and a screen in one family ----
  const phone = await open(), screen = await open('family-display.html');
  pages.push(phone,screen);
  await phone.evaluate(async()=>{ await familyCreate('Sam'); });
  await screen.waitForFunction(()=>/\d{4}-\d{4}/.test(document.getElementById('join-code').textContent));
  const [pairingId,request] = [...relay.pairings.entries()].pop();
  const code = await screen.evaluate(()=>document.getElementById('join-code').textContent);
  await phone.evaluate(async({pairingId,key,code})=>{ await familyApprove({pairingId,displayPublicKey:key},code,'display'); },{pairingId,key:request.displayPublicKey,code});
  await screen.clock.runFor(4500);
  await screen.waitForFunction(()=>!document.getElementById('home').hidden);
  await advance(5000,500);
  await Promise.all([phone,screen].map(page=>page.waitForFunction(()=>familyIsLive())));
  assert(relay.sockets.size === 2,'each device keeps one connection',relay.sockets.size);

  const add = (page,name)=>page.evaluate(async name=>{
    const item = familyNormalizeItem({t:'item',id:shareRandomHex(5),kind:'job',name,repeat:'once',date:familyDayKey(Date.now()),edited:Date.now()});
    familyPut(await familyRecordId(`item|${item.id}`),'item',item);
  },name);
  const has = (page,name)=>page.evaluate(n=>familyState().items.some(i=>i.name === n),name);
  await advance(4 * 60000,60000);                            // setting up is over
  await add(phone,'Buy milk');
  await phone.clock.runFor(8200);
  await settle(phone);
  await screen.waitForFunction(()=>familyState().items.some(i=>i.name === 'Buy milk'));
  assert(true,'something new is on the screen within seconds, without the screen asking');

  // ---- a busy few minutes ----
  await advance(4 * 60000,60000);
  let before = {opened:relay.opened,messages:relay.messages,http:http(),told:relay.rings};
  await add(phone,'Now');
  await phone.clock.runFor(8200); await settle(phone);
  for(let n = 0;n < 12;n++){ await add(phone,`Later ${n}`); await phone.clock.runFor(10000); await quiet(phone); }
  let used = {messages:relay.messages - before.messages,told:relay.rings - before.told};
  assert(used.messages === 1 && used.told === 1 && await has(screen,'Now') && !await has(screen,'Later 0'),'the first change goes at once, the next dozen wait their turn',used);
  await phone.clock.runFor(65000); await settle(phone);
  await screen.waitForFunction(()=>familyState().items.some(i=>i.name === 'Later 11'));
  used = {messages:relay.messages - before.messages,told:relay.rings - before.told};
  assert(used.messages === 2 && used.told === 2,'and go together in one message three minutes later',used);

  await advance(5 * 60000);
  for(const page of pages) await settle(page);
  before = {opened:relay.opened,messages:relay.messages + relay.pings,http:http()};
  await advance(4 * 3600000);
  used = {opened:relay.opened - before.opened,messages:relay.messages + relay.pings - before.messages,http:http() - before.http};
  assert(used.opened <= 1 && used.http <= 1,'four quiet hours need next to no requests',used);
  assert(used.messages / 20 < 5,'and next to no messages',used);

  // ---- the connection goes away ----
  relay.cut();
  await screen.waitForFunction(()=>!familyIsLive());
  await add(phone,'Buy bread');
  await advance(20000,1000);
  await screen.waitForFunction(()=>familyIsLive());
  await advance(3 * 60000,10000);
  await settle(screen);
  assert(await has(screen,'Buy bread'),'after a break it connects again and catches up');

  // A network that lets it open but keeps cutting it: rarer tries, not a loop.
  before = relay.opened;
  for(let n = 0;n < 30;n++){ relay.cut(); await advance(120000); }
  assert(relay.opened - before <= 2 * 16,'a connection that keeps breaking is not tried without end',relay.opened - before);

  relay.live = false;
  relay.cut();
  await advance(60000,2000);
  before = http();
  await add(phone,'Buy eggs');
  // Up to three minutes until the phone may speak, up to ten until the screen looks.
  await advance(14 * 60000); await settle(screen);
  assert(await has(screen,'Buy eggs'),'where no connection is possible, ordinary requests bring it');
  await advance(2 * 3600000);
  before = http();
  await advance(4 * 3600000);
  used = http() - before;
  assert(used > 0 && used <= 2 * 28,'and with nothing happening they become rare',used);
  relay.live = true;
  await advance(15 * 60000);
  assert(await screen.evaluate(()=>familyIsLive()),'it finds its way back to a connection by itself');

  // ---- putting the phone away, taking it out ----
  const hide = hidden=>phone.evaluate(hidden=>{
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>hidden});
    Object.defineProperty(document,'visibilityState',{configurable:true,get:()=>hidden ? 'hidden' : 'visible'});
    document.dispatchEvent(new Event('visibilitychange'));
  },hidden);
  before = relay.opened;
  await hide(true); await phone.clock.runFor(10000); await hide(false);
  assert(relay.opened === before && await phone.evaluate(()=>familyIsLive()),'a quick look at another app keeps the connection');
  // Put away before its turn: what is waiting goes now.
  await advance(4 * 60000,60000);
  await add(phone,'One'); await phone.clock.runFor(8200); await settle(phone);
  await add(phone,'Two'); await phone.clock.runFor(1000);
  const words = relay.messages;
  await hide(true); await settle(phone);
  assert(relay.messages - words === 1 && await screen.waitForFunction(()=>familyState().items.some(i=>i.name === 'Two')).then(()=>true),'what is still waiting goes when the phone is put away');
  await phone.clock.runFor(40000);
  assert(!await phone.evaluate(()=>familyIsLive()),'a phone put away lets go of the connection');
  await screen.evaluate(async()=>{ await familyMark(familyState().items.find(i=>i.name === 'Buy milk').id,familyDayKey(Date.now()),{done:Date.now(),by:'screen'}); });
  await screen.clock.runFor(8200); await settle(screen);
  before = relay.opened;
  await hide(false); await phone.clock.runFor(3000);
  assert(relay.opened === before,'looking at it again a moment later costs nothing');
  await hide(true); await phone.clock.runFor(35000); await phone.clock.fastForward(10 * 60000); await hide(false);
  await phone.waitForFunction(()=>familyIsLive());
  await phone.clock.runFor(1500); await settle(phone);
  assert(relay.opened === before + 1 && await phone.evaluate(()=>Object.values(familyState().marks).some(m=>m.done)),'ten minutes later it is up to date',relay.opened - before);

  // ---- many edits in a row ----
  await phone.evaluate(()=>{ familySetShare(true); });
  await advance(4 * 60000,60000); await settle(phone);
  const lists = ()=>screen.evaluate(()=>Object.values(familyStore().records).filter(r=>r.scope === 'self' && r.data).length);
  assert(await lists() === 10,'my own list is on the screen',await lists());
  before = relay.messages;
  for(let n = 0;n < 6;n++){
    await phone.evaluate(n=>{ const data = load(); data.push(...normalize([{name:`Thing ${n}`,type:'keepup',target:1,durationMinutes:10,logs:[]}])); save(data); },n);
    await phone.clock.runFor(1000);
  }
  await advance(20000,1000); await settle(phone);
  assert(relay.messages - before <= 2,'six edits in a row, list and plan and all, are one or two messages',relay.messages - before);
  before = relay.messages;
  await advance(3600000,60000);
  assert(relay.messages - before <= 24,'and then it is quiet again',relay.messages - before);

  // ---- taken off the family ----
  await phone.evaluate(async()=>{ await familyRemoveDevice(familyStore().devices.find(d=>d.role === 'display').id); });
  await screen.waitForFunction(()=>!familyStore());
  assert(await screen.evaluate(()=>Object.keys(_shareLive).length) === 0,'a removed screen forgets everything at once');
  assert(await phone.evaluate(async()=>familyIsLive() && familyLeave().then(()=>!familyStore(),error=>error.message)) === true,'leaving works while connected, though the connection ends with it');

  await browser.close();
  console.log(`\nshare-live: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
