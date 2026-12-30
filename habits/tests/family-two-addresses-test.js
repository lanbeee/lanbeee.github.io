// The app is published at /habits/ and at /tings/. Someone using one can let in
// a phone that uses the other. The code itself always names /tings/.
// node tests/family-two-addresses-test.js
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { createShareRelay } = require('./helpers/share-relay-mock');
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}
(async()=>{
  const browser = await chromium.launch({headless:true}), relay = createShareRelay();
  const open = async place=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:{width:390,height:844}});
    // The public site, answered from these files.
    await context.route(/^https:\/\/lanbeee\.github\.io\//,route=>{
      const name = new URL(route.request().url()).pathname.replace(/^\/(habits|tings)\//,'') || 'index.html', file = path.join(__dirname,'..',name);
      return fs.existsSync(file) ? route.fulfill({path:file}) : route.fulfill({status:404,body:''});
    });
    await context.route(/open-meteo/,route=>route.abort());
    await relay.attach(context);
    const page = await context.newPage();
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
    await page.goto(`https://lanbeee.github.io/${place}/`,{waitUntil:'load'});
    return page;
  };
  const code = page=>page.evaluate(async()=>{
    const show = familyQrSvg;
    let href = '';
    familyQrSvg = text=>{ href = text; return show(text); };
    void familyJoin();
    while(!/\d{4}-\d{4}/.test(document.getElementById('family-join-code').textContent)) await new Promise(done=>setTimeout(done,50));
    return {href,number:document.getElementById('family-join-code').textContent};
  });
  for(const [owner,guest] of [['habits','tings'],['tings','habits']]){
    const [sam,noor] = await Promise.all([open(owner),open(guest)]);
    await sam.evaluate(()=>familyCreate('Sam'));
    const {href,number} = await code(noor);
    assert(href.startsWith('https://lanbeee.github.io/tings/#agendaPair='),`a code made on /${guest}/ names the app itself`,href.split('#')[0]);
    assert(await sam.evaluate(h=>Boolean(parseHouseholdAgendaPairingUrl(h) && parseHouseholdAgendaPairingUrl(h.replace('/tings/','/habits/'))),href),`/${owner}/ reads codes with either address`);
    assert(await sam.evaluate(h=>['https://evil.example/tings/','https://lanbeee.github.io/other/','https://lanbeee.github.io/tings/?a=1','http://lanbeee.github.io/tings/'].every(at=>!parseHouseholdAgendaPairingUrl(h.replace('https://lanbeee.github.io/tings/',at))),href),'and none from anywhere else');
    await sam.evaluate(h=>{ void handleHouseholdAgendaScannedValue(h); },href);
    await sam.fill('#family-name','Noor');
    await sam.fill('#family-code',number);
    await sam.click('#family-dialog-ok');
    await noor.waitForFunction(()=>familyIsMember(),null,{timeout:15000});
    await sam.evaluate(()=>familySyncNow());
    await noor.evaluate(()=>familySyncNow());
    assert((await noor.evaluate(()=>familyState().members.map(m=>m.name).sort().join())) === 'Noor,Sam',`a phone on /${guest}/ joins one on /${owner}/`);
    await Promise.all([sam.context().close(),noor.context().close()]);
  }
  await browser.close();
  console.log(`\nfamily-two-addresses-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
