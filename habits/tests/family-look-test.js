// The shared calendar on a phone: no empty space above it, cards as on Home,
// and every name in that person's colour.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-look-test.js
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
  const context = await browser.newContext({serviceWorkers:'block',viewport:{width:320,height:640},reducedMotion:'reduce'});
  await relay.attach(context);
  await context.route(/open-meteo/,route=>route.abort());
  const page = await context.newPage();
  page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
  await page.addInitScript(()=>{ localStorage.setItem('tings_coach_essentials_v2','done'); localStorage.setItem('tings_coach_install_v2','done'); });
  await page.clock.install({time:new Date('2026-12-29T10:00:00')});
  await page.goto(baseUrl,{waitUntil:'load'});
  const ids = await page.evaluate(async()=>{
    document.documentElement.style.setProperty('--safe-area-inset-top','59px');
    save(normalize([]));
    await familyCreate('Sam');
    const me = familyMe(), noor = await familyPutMember(familyNewMember('Noor <b>',{care:false,pid:'x1'})), zayd = await familyPutMember(familyNewMember('Zayd',{emoji:'🧸'})), date = familyTodayKey();
    const put = item=>familyPutItem(Object.assign({kind:'event',repeat:'once',date,duration:45,who:[],doers:[]},item));
    await put({id:'dinner',name:'Dinner',emoji:'🍲',start:1080});
    await put({id:'prep',kind:'job',name:'Dinner prep',emoji:'🔪',doers:[noor.id],before:'dinner'});
    await put({id:'swim',name:'Swimming lesson at the community pool',emoji:'🏊',start:900,who:[zayd.id],doers:[me.id],place:'Pool'});
    await put({id:'film',name:'Movie night',start:1200,who:[me.id,noor.id]});
    familyApply(); render(); openFamilySheet();
    return {sam:me.color,noor:noor.color,zayd:zayd.color};
  });
  await page.clock.runFor(2000);
  const head = await page.evaluate(()=>{ const box = css=>document.querySelector(css).getBoundingClientRect(); return {sheet:box('#family-sheet > .sheet').top,button:box('#family-sheet-close').top,bottom:box('#family-sheet > .sheet').bottom}; });
  assert(head.sheet === 0 && head.button >= 59 && head.button <= 59 + 24 && head.bottom === 640,'the title starts right under the status bar',head);
  const cards = await page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('.family-row')].map(row=>[row.querySelector('.family-what b').textContent,{
    text:row.querySelector('small').textContent,names:[...row.querySelectorAll('.who-name')].map(n=>[n.textContent,n.style.getPropertyValue('--who')])}])));
  assert(JSON.stringify(cards['Dinner prep'].names) === JSON.stringify([['Noor <b>',ids.noor]]) && cards['Dinner prep'].text === 'Noor <b> before Dinner','a job has its doer in their colour',cards['Dinner prep']);
  assert(JSON.stringify(cards['Swimming lesson at the community pool'].names) === JSON.stringify([['Zayd',ids.zayd],['Sam',ids.sam]]) && /^Zayd with Sam · Pool$/.test(cards['Swimming lesson at the community pool'].text),'so do a child and who goes along',cards['Swimming lesson at the community pool']);
  assert(cards['Movie night'].names.map(n=>n[1]).join() === [ids.sam,ids.noor].join() && /after Dinner prep Noor <b>$/.test(cards.Dinner.text),'and everyone else a card names',[cards['Movie night'],cards.Dinner]);
  // White on each colour, as it is really drawn.
  const contrast = await page.evaluate(()=>FAMILY_COLORS.map(c=>{ const l = [1,3,5].map(i=>parseInt(c.slice(i,i + 2),16) * .86 / 255).map(v=>v <= .03928 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4); return 1.05 / (.2126 * l[0] + .7152 * l[1] + .0722 * l[2] + .05); }));
  assert(Math.min(...contrast) >= 4.5,'a name is readable on any of the colours',contrast);
  const fits = await page.evaluate(()=>[...document.querySelectorAll('.family-row')].every(row=>{ const b = row.querySelector('.family-what span').getBoundingClientRect(), t = row.querySelector('time'); return b.left >= row.querySelector('.family-tile').getBoundingClientRect().right - 1 && (!t || t.getBoundingClientRect().left >= b.right) && row.getBoundingClientRect().right <= innerWidth; }));
  assert(fits,'emoji, name and time do not touch on a 320px phone');
  const prep = page.locator('.family-row',{hasText:'🔪'});
  await prep.locator('.family-tile').click();
  await page.waitForFunction(()=>document.querySelectorAll('.family-row.done').length === 1);
  await page.locator('.family-row.done .family-tile').click();
  await page.waitForFunction(()=>!document.querySelector('.family-row.done'));
  assert(true,'the emoji is the button for done, and takes it back');
  await prep.locator('.family-what').click();
  assert(await page.evaluate(()=>$('family-sheet-title').textContent) === 'Dinner prep','a tap beside it opens it');
  const controls = await page.evaluate(()=>[...document.querySelectorAll('#family-body .family-two .family-field > :not(.field-label)')].map(n=>[n.offsetHeight,n.getBoundingClientRect().right <= innerWidth]));
  assert(controls.length && controls.every(c=>c[0] >= 44 && c[1]) && new Set(controls.map(c=>c[0])).size <= 2,'the form lines up',controls);
  await page.evaluate(()=>closeFamilySheet());
  // Home shows them once its plan is ready.
  const seen = home=>home.some(h=>h[0] === 'Zayd' && h[1]) && home.some(h=>h[0].startsWith('after Dinner prep') && h[1]);
  let home = [];
  for(let n = 0;n < 100 && !seen(home);n++){
    await page.clock.runFor(500);
    await page.waitForTimeout(100);
    home = await page.evaluate(()=>[...document.querySelectorAll('#list .family-with,#list .family-cue')].map(n=>[n.title,Boolean(n.querySelector('.who-name,.family-face'))]));
  }
  assert(seen(home),'my own cards show who else it is about',home);
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
