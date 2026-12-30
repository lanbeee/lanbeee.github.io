// What the shared display looks like and does when touched: one bar and Tings'
// own cards, today or tomorrow, the emoji that ticks, the clock that hides the
// list from guests, and the dim one at night.
// HABITS_URL=http://127.0.0.1:4181/ node tests/family-screen-test.js
const { chromium } = require('playwright');
const { createShareRelay } = require('./helpers/share-relay-mock');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
let pass = 0, fail = 0;
function assert(value,message,detail){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else{ fail += 1; console.error('  FAIL: ' + message,detail === undefined ? '' : JSON.stringify(detail)); }
}
const T = '2026-12-30', N = '2026-12-31', hm = (h,m = 0)=>h * 60 + m;
function family(only){
  const records = {};
  let n = 0;
  const put = (data,writer = 'p1')=>{ records[String(++n).padStart(32,'0')] = {scope:data.t === 'plan' ? 'plan' : 'item',revision:1,data,writer,updatedAt:1}; };
  put({t:'member',id:'sam',name:'Sam',emoji:'🧔',color:'#4a63b8',pid:'p1',order:1}); put({t:'member',id:'noor',name:'Noor',emoji:'👩',color:'#b5533c',pid:'p2',order:2}); put({t:'member',id:'ali',name:'Ali',emoji:'🧸',color:'#a6741a',pid:'',care:true,order:3});
  const item = o=>put(Object.assign({t:'item',emoji:'',kind:'job',who:[],doers:[],repeat:'once',date:T,duration:30,edited:1,changes:{}},o));
  item({id:'dinner',name:'Dinner',emoji:'🍲',kind:'event',start:hm(18,30),duration:60}); item({id:'prep',name:'Dinner prep',emoji:'🔪',doers:['noor'],before:'dinner',right:true,duration:45});
  item({id:'trash',name:'Take out the trash with a rather long name that needs its room',emoji:'🗑️',doers:['any'],to:hm(20)}); item({id:'diapers',name:'Order diapers',doers:['sam'],date:''});
  item({id:'fair',name:'School fair',emoji:'🎪',kind:'event',start:hm(10),duration:120,date:N}); item({id:'swim',name:'Swim class',kind:'event',start:hm(8),duration:45,who:['ali']});
  const at = new Date(`${T}T08:00:00`).getTime(), work = ['busy','b','Work','',hm(9),hm(15,30),0,''];
  put({t:'plan',at,days:{[T]:[work,['job','gym','Gym','🏋️',hm(17),hm(17,45),2,'']]},fam:{},defs:[]},'p1'); put({t:'plan',at,days:{[T]:[work,['job','yoga','Yoga','🧘',hm(9,15),hm(9,45),2,'']]},fam:{},defs:[]},'p2');
  put({t:'info',home:{lat:1,lon:2,units:'metric'}});
  if(only) for(const rid of Object.keys(records)) if(records[rid].data.t === 'member' && !only.includes(records[rid].data.id)) delete records[rid];
  return {v:1,id:'0'.repeat(32),key:'a2V5'.repeat(8),credential:'c',principalId:'s1',role:'display',joinedAt:1,seq:9,records,outbox:{},last:{}};
}
(async()=>{
  const browser = await chromium.launch({headless:true});
  const open = async(size,time,prefs = {},only = null)=>{
    const context = await browser.newContext({serviceWorkers:'block',viewport:size}), relay = createShareRelay();
    await relay.attach(context);
    relay.offline = true;
    await context.route(/open-meteo/,route=>route.abort());
    const page = await context.newPage();
    page.on('pageerror',error=>{ fail += 1; console.error('  page error:',error.stack); });
    await page.clock.install({time:new Date(`${T}T${time}:00`)});
    await page.addInitScript(([f,prefs,now])=>{
      if(localStorage.getItem('tings_family_v1')) return;
      localStorage.setItem('tings_family_v1',JSON.stringify(f));
      localStorage.setItem('tings_family_screen_v1',JSON.stringify(prefs));
      localStorage.setItem('tings_family_weather_v1',JSON.stringify({place:'1,2,metric',at:now,now:3,days:['2026-12-30','2026-12-31'],code:[2,71],high:[5,1],low:[-2,-4],rise:['2026-12-30T07:18','2026-12-31T07:18'],set:['2026-12-30T16:30','2026-12-31T16:30']}));
    },[family(only),prefs,new Date(`${T}T${time}:00`).getTime()]);
    await page.goto(new URL('family-display.html',baseUrl).href,{waitUntil:'load'});
    return page;
  };
  const text = (page,css)=>page.evaluate(css=>[...document.querySelectorAll(css)].filter(n=>n.offsetParent).map(n=>n.textContent),css);
  const names = page=>page.evaluate(()=>[...document.querySelectorAll('.row .what b')].map(n=>n.textContent));
  const [frame,phone] = await Promise.all([open({width:745,height:436},'10:42'),open({width:320,height:640},'10:42')]);

  // ---- one bar, two columns ----
  const bar = await text(frame,'#clock,#date,#weather,#day');
  assert(bar[0] === '10:42' && /Dec 30/.test(bar[1]) && /3°.*5°\/-2°/.test(bar[2]) && bar[3] === 'Tomorrow','the bar has the time, the date, the weather and the way to tomorrow',bar);
  const looks = await frame.evaluate(()=>({head:document.querySelector('header').offsetHeight,columns:document.querySelector('.page').children.length,lefts:[...new Set([...document.querySelectorAll('.row')].map(r=>Math.round(r.getBoundingClientRect().left)))].length,
    seen:[...document.querySelectorAll('.row')].filter(r=>r.getBoundingClientRect().bottom <= innerHeight).length,rows:document.querySelectorAll('.row').length}));
  assert(looks.head <= 60 && looks.columns === 2 && looks.lefts === 2 && looks.seen === looks.rows,'everything fits a small frame, in two columns',looks);
  const cards = await frame.evaluate(()=>[...document.querySelectorAll('.row')].every(r=>{ const tile = r.querySelector('.tile').getBoundingClientRect(), b = r.querySelector('b').getBoundingClientRect(), t = r.querySelector('time'); return tile.right <= b.left + 1 && (!t || t.getBoundingClientRect().left >= b.left); }));
  assert(cards,'a card is a Tings card: emoji, name, time on the right');
  const busy = await text(frame,'.row.busy');
  assert(busy.length === 1 && /Work.*Sam, Noor.*9 am to 3:30 pm/.test(busy[0]),'two people at work are one line',busy);
  assert(!(await names(frame)).includes('Swim class') && (await text(frame,'.finished'))[0] === '1 finished','what is over makes room',await names(frame));
  for(const [page,label] of [[frame,'frame'],[phone,'320 px phone']]){
    const wide = await page.evaluate(()=>[...document.querySelectorAll('header *,.row *,#alert')].filter(n=>n.offsetParent && n.getBoundingClientRect().right > innerWidth + 1).length);
    assert(wide === 0,`nothing sticks out on the ${label}`,wide);
  }
  assert(await phone.evaluate(()=>document.querySelector('.page').children.length === 1 && ['date','weather'].every(id=>document.getElementById(id).scrollWidth <= document.getElementById(id).clientWidth)),'one column on a narrow one, the date in full');

  // ---- the emoji is the button ----
  const slot = name=>frame.locator('.row',{has:frame.locator('b',{hasText:new RegExp(`^${name}$`)})});
  await slot('Yoga').locator('.tile').click();
  assert(await slot('Yoga').evaluate(r=>r.classList.contains('done')) && await frame.locator('#sheet').isHidden(),'a tap on the emoji is done');
  assert((await frame.locator('[data-person="noor"]').getAttribute('aria-label')) === 'Noor, 1 of 2 done','and her ring fills up',await frame.locator('[data-person="noor"]').getAttribute('aria-label'));
  await slot('Yoga').locator('.tile').click();
  assert(!(await slot('Yoga').evaluate(r=>r.classList.contains('done'))),'a second tap takes it back');
  await slot('Yoga').locator('.tile').click();
  await frame.clock.runFor(4000);
  assert(await slot('Yoga').count() === 1,'nothing moves under the hand');
  await frame.clock.runFor(8000);
  assert(await slot('Yoga').count() === 0 && (await text(frame,'.finished'))[0] === '2 finished','a moment later it makes room');
  await frame.click('.finished');
  assert(await slot('Yoga').count() === 1 && await slot('Swim class').count() === 1,'and can still be looked up');
  await slot('Dinner prep').locator('.what').click();
  assert(/Who does it today/.test(await frame.locator('#sheet-card').textContent()),'a tap beside it opens it');
  await frame.click('[data-close]');
  await slot('School fair').count();
  await frame.click('[data-person="sam"]');
  assert(!(await names(frame)).some(n=>n === 'Dinner prep') && (await names(frame)).includes('Gym'),'a face shows that person’s day');

  // ---- today or tomorrow ----
  await frame.click('#day');
  assert(/^Tomorrow, Thu$/.test((await text(frame,'#date'))[0]) && (await names(frame)).join() === 'School fair' && (await text(frame,'#day'))[0] === 'Today','one button goes to tomorrow',await names(frame));
  await slot('School fair').locator('.tile').click();
  assert(await frame.locator('#sheet').isVisible(),'what cannot be ticked opens instead');
  await frame.click('[data-close]');
  await frame.clock.runFor(4 * 60000);
  assert((await text(frame,'#day'))[0] === 'Tomorrow' && (await names(frame)).includes('Dinner prep'),'and it goes back to everybody’s today by itself');

  // ---- guests ----
  await frame.click('#cover-on');
  const hidden = ()=>frame.evaluate(()=>document.getElementById('home').hidden && !document.getElementById('cover').hidden);
  assert(await hidden() && !/Yoga|Dinner|Sam/.test(await frame.evaluate(()=>document.body.innerText)),'the lock hides the list behind a clock');
  assert(await frame.evaluate(()=>{ const c = document.getElementById('scene'), d = c.getContext('2d').getImageData(0,0,c.width,c.height).data, seen = new Set(); for(let i = 0;i < d.length;i += 4000) seen.add(`${d[i]},${d[i + 1]},${d[i + 2]}`); return seen.size > 40; }),'over a picture of the sky');
  await frame.reload({waitUntil:'load'});
  assert(await hidden(),'also after a power cut');
  await frame.click('#cover');
  await frame.clock.runFor(2000);
  await frame.click('#cover');
  assert(await hidden() && await frame.evaluate(()=>document.getElementById('cover-hint').classList.contains('on')),'one tap only says how');
  await frame.clock.runFor(2000);
  for(let n = 0;n < 3;n++) await frame.click('#cover');
  assert(!(await hidden()) && (await names(frame)).length > 3,'three open it');

  // ---- the secret stays one, or a code ----
  const type = async code=>{ for(const d of code) await frame.click(`[data-key="${d}"]`); await frame.waitForTimeout(80); }, title = async()=>(await text(frame,'#pad-title'))[0];
  await frame.click('#more');
  await frame.click('[data-pref="hint"][data-value="off"]');
  await frame.click('[data-close]');
  await frame.click('#cover-on');
  await frame.click('#cover');
  assert(await hidden() && !(await frame.evaluate(()=>document.getElementById('cover-hint').classList.contains('on'))) && !/three/.test(await frame.getAttribute('#cover','aria-label')),'one tap can also say nothing');
  await frame.clock.runFor(2000);
  for(let n = 0;n < 3;n++) await frame.click('#cover');
  await frame.click('#more');
  await frame.click('[data-open-by="code"]');
  await type('1234'); await type('1235');
  assert(/^Not the same/.test(await title()) && !(await frame.evaluate(()=>screenPrefs().code)),'a mistyped new code is asked for again');
  await type('4821'); await type('4821');
  assert(await frame.locator('#pad').isHidden() && await frame.locator('[data-open-by="code"].on').count() === 1 && !(await frame.evaluate(()=>JSON.stringify(localStorage).includes('4821'))),'a code can open it instead, and is not kept as it is');
  await frame.click('[data-close]');
  await frame.click('#cover-on');
  for(let n = 0;n < 3;n++) await frame.evaluate(()=>tapCover());
  assert(await hidden() && await title() === 'Type the code','then three taps no longer do');
  await frame.clock.runFor(31000);
  assert(await frame.locator('#pad').isHidden() && await hidden(),'left alone, the keys go away');
  await frame.click('#cover');
  for(let n = 0;n < 5;n++) await type('0000');
  assert(await title() === 'Try again in 1 min' && await frame.locator('#pad-help').isVisible(),'five wrong ones cost a wait',await title());
  assert(await frame.evaluate(()=>{ const p = document.getElementById('pad'); return p.scrollHeight <= p.clientHeight; }),'all of it fits on a frame on its side');
  await frame.reload({waitUntil:'load'});
  await frame.click('#cover');
  await type('4821');
  assert(await hidden(),'also after turning it off and on');
  await frame.clock.runFor(61000);
  await frame.click('#cover');
  await type('4821');
  assert(!(await hidden()) && (await names(frame)).length > 3 && await frame.evaluate(()=>!screenPrefs().wrong),'the right one opens it');
  assert(await phone.evaluate(()=>{ saveScreenPrefs({size:'xl',code:{salt:'a',hash:'b'},wrong:5,wrongUntil:Date.now() + 60000}); cover(true); openPad('open'); const p = document.getElementById('pad'), wide = document.getElementById('pad-keys').getBoundingClientRect(), fits = p.scrollHeight <= p.clientHeight && wide.left >= 0 && wide.right <= innerWidth; saveScreenPrefs({size:'',code:null,wrong:0}); cover(false); return fits; }),'the keys fit a 320 px phone with the largest text');

  // ---- night ----
  const night = await open({width:745,height:436},'23:10'), dim = ()=>night.evaluate(()=>!document.getElementById('night').hidden && document.getElementById('home').hidden);
  assert(await dim() && (await text(night,'#night-clock'))[0] === '11:10','at night there is only a dim clock');
  await night.mouse.click(40,120);
  assert(await night.evaluate(()=>Object.keys(familyStore().outbox).length) === 0,'the first touch ticks nothing');
  await night.clock.runFor(500);
  assert(!(await dim()) && await night.evaluate(()=>document.documentElement.classList.contains('dark')),'but wakes it, in dark colours');
  await night.evaluate(()=>openRow(screenRows[0]));
  await night.clock.runFor(125000);
  assert(await dim() && await night.locator('#sheet').isHidden(),'for a minute, and nothing left open stays in front');
  await night.evaluate(()=>{ saveScreenPrefs({night:'off'}); draw(); });
  assert(!(await dim()),'or never, if that is chosen');

  // ---- one person ----
  const solo = await open({width:436,height:745},'10:42',{},['sam']);
  assert(await solo.evaluate(()=>{ const day = document.getElementById('day').getBoundingClientRect(), clock = document.getElementById('clock').getBoundingClientRect(), date = document.getElementById('date'); date.textContent = 'Wed, Dec 30'; return day.top < clock.bottom && document.querySelector('header').offsetHeight <= 60 && date.scrollWidth <= date.clientWidth && document.getElementById('people').hidden; }),'one person has no faces, and everything stays on one line');

  // ---- the relay is not asked while it tells by itself ----
  const due = await frame.evaluate(()=>{ familyIsLive = ()=>true; const f = familyStore(), now = Date.now(); return [1,5.9,6.1].map(h=>{ f.askedAt = now - h * 3600000; return familyCheckDue(now); }); });
  assert(due.join() === 'false,false,true','a connected screen only makes sure every six hours',due);

  console.log(`family-screen-test: ${pass} passed, ${fail} failed`);
  await browser.close();
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error); process.exit(1); });
