// App Store readiness: iPhone wording, bundled code, closed sheets, first-day
// missed items, event defaults, backup result, and small copy fixes.
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/app-store-readiness-test.js
//
const assert = require('node:assert/strict');
const {chromium, BASE} = require('./helpers/planner-test-helpers');

// A tiny one-page PDF containing one Outlook-style meeting.
function samplePdf(){
  const lines = ['Monday, July 20, 2026','Weekly priorities sync','Mon 7/20/2026 11:00 AM - 12:00 PM'];
  const stream = `BT /F1 12 Tf 40 700 Td ${lines.map(l=>`(${l}) Tj 0 -20 Td`).join(' ')} ET`;
  const objects = ['<</Type/Catalog/Pages 2 0 R>>','<</Type/Pages/Kids[3 0 R]/Count 1>>',
    '<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>',
    `<</Length ${stream.length}>>\nstream\n${stream}\nendstream`,'<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>'];
  let out = '%PDF-1.4\n';const offsets = [];
  objects.forEach((body,i)=>{offsets.push(out.length);out += `${i+1} 0 obj\n${body}\nendobj\n`;});
  const xref = out.length;
  out += `xref\n0 6\n0000000000 65535 f \n${offsets.map(o=>`${String(o).padStart(10,'0')} 00000 n \n`).join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`;
  return [...Buffer.from(out,'latin1')];
}

function freeze(page,...at){
  return page.addInitScript(parts=>{
    const RealDate = Date,offset = new RealDate(...parts).getTime() - RealDate.now();
    globalThis.Date = class extends RealDate{
      constructor(...args){super(...(args.length ? args : [RealDate.now() + offset]));}
      static now(){return RealDate.now() + offset;}
    };
  },at);
}

async function openPage(browser,{ios = false,viewport = {width:390,height:844},at = null} = {}){
  const context = await browser.newContext({viewport,serviceWorkers:'block'});
  const page = await context.newPage();
  page.errors = [];page.remote = [];
  page.on('pageerror',error=>page.errors.push(error.message));
  page.on('request',req=>{if(/jsdelivr|unpkg/.test(req.url()))page.remote.push(req.url());});
  if(at)await freeze(page,...at);
  await page.addInitScript(native=>{
    localStorage.setItem('tings_coach_install_v2','done');
    localStorage.setItem('tings_coach_essentials_v2','done');
    if(!native)return;
    const denied = async()=>({display:'denied'});
    window.TingsNative = {isNative:true,platform:'ios',sharingEnabled:false,
      assistant:{state:async()=>({enabled:false}),setEnabled:async()=>{},ready:async()=>{},addListener:async()=>{},takeLaunchRequest:async()=>({})},
      notifications:{permissions:denied,requestPermissions:denied,pending:async()=>({notifications:[]}),
        exactAlarmPermission:async()=>({exact_alarm:'granted'}),openSettings:async()=>{}},
      sounds:{status:async()=>({selected:'default',effectiveName:'Phone default',enabled:false,choices:[{id:'default',name:'Phone default'}]}),select:async()=>{},preview:async()=>{},stopPreview:async()=>{}},
      files:{shareTextFile:async()=>({filename:'x.json',completed:window.__shareCompleted === true})}};
  },ios);
  await page.goto(BASE,{waitUntil:'load'});
  await page.waitForFunction(()=>typeof load === 'function' && typeof openSettingsSheet === 'function');
  return page;
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    // 1. iPhone wording, privacy text, and backup result.
    const ios = await openPage(browser,{ios:true});
    await ios.waitForFunction(()=>window.tingsExternalAssistant && document.querySelector('#native-reminder-controls'));
    await ios.evaluate(()=>openSettingsSheet());
    await ios.locator('#settings-reminders-head').click();
    await ios.locator('[aria-label="enable phone reminders"]').click();
    await ios.waitForFunction(()=>/Notifications were not allowed/.test(document.body.textContent));
    const wording = await ios.evaluate(()=>{
      const visible = [...document.querySelectorAll('body *')].filter(el=>!el.children.length && el.checkVisibility({visibilityProperty:true}));
      return {android:visible.map(el=>el.textContent.trim()).filter(text=>/android/i.test(text)),
        section:document.getElementById('settings-android-assistant').hidden,
        reminders:document.getElementById('native-reminder-controls').textContent,
        privacy:document.querySelector('[data-ui-privacy-stack]').textContent + document.getElementById('privacy-sheet').textContent};
    });
    assert.deepEqual(wording.android,[],'iPhone shows no Android wording');
    assert(wording.section,'the Android assistant section stays hidden on iPhone');
    assert(!/Android/.test(wording.reminders),'reminder controls name the Settings app on iPhone');
    assert(!/this browser|Play listing|Android|Off by default/.test(wording.privacy),'privacy describes the phone app');
    assert(/Hugging Face/.test(wording.privacy) && /Apple Watch/.test(wording.privacy) && /Siri/.test(wording.privacy),'privacy names the model download, Watch and Siri');
    await ios.evaluate(()=>exportBackupFile());
    assert.equal(await ios.locator('#backup-status').textContent(),'Backup not saved.','a dismissed share sheet is not reported as saved');
    assert(!await ios.evaluate(()=>/backup exported/.test(document.body.textContent)),'no success toast after a dismissed share sheet');
    await ios.evaluate(()=>{window.__shareCompleted = true;return exportBackupFile();});
    assert.equal(await ios.locator('#backup-status').textContent(),'Backup exported.','a completed share reports success');
    assert.deepEqual(ios.errors,[],'no iPhone page errors');

    // 2. Closed sheets are hidden from assistive technology at every width.
    for(const viewport of [{width:390,height:844},{width:1024,height:1366}]){
      const page = await openPage(browser,{viewport});
      const exposed = await page.evaluate(()=>[...document.querySelectorAll('.sheet-wrap:not(.open) button')]
        .filter(el=>el.checkVisibility({visibilityProperty:true,contentVisibilityAuto:true})).map(el=>el.closest('.sheet-wrap').id));
      assert.deepEqual([...new Set(exposed)],[],`closed sheets are hidden at ${viewport.width}px`);
      await page.evaluate(()=>openSheet('snooze-sheet'));
      assert(await page.locator('#snooze-sheet.open').isVisible(),'an open sheet is visible');
      await page.context().close();
    }

    // 3. Bundled PDF.js reads a real PDF without any CDN request.
    const web = await openPage(browser);
    const text = await web.evaluate(bytes=>extractPdfText(new Uint8Array(bytes).buffer),samplePdf());
    assert(/Weekly priorities sync/.test(text),'the bundled PDF reader extracts text');
    assert.deepEqual(web.remote,[],'no code is requested from a CDN');
    assert(await web.evaluate(()=>!/unpkg|jsdelivr/.test(document.querySelector('meta[http-equiv="Content-Security-Policy"]').content)),'CSP trusts no CDN');
    assert.equal(await web.evaluate(async()=>{
      const bytes = await (await fetch('./lib/needle/needle.wasm')).arrayBuffer();
      await assistantNeedleVerify(ASSISTANT_NEEDLE_ASSETS[0],bytes);return ASSISTANT_NEEDLE_ASSETS[0].bundled;
    }),'./lib/needle/needle.wasm','the shipped assistant runtime matches its pinned digest');

    // 4. Copy helpers.
    const copy = await web.evaluate(()=>({
      cold:weatherTemperatureRange({low:-6,high:-1}),mixed:weatherTemperatureRange({low:-2,high:4}),warm:weatherTemperatureRange({low:5,high:13}),
      same:weatherTemperatureRange({low:-3,high:-3}),day:dayCount(1),days:dayCount(2),every:everyDays(1),
      about:aboutText({type:'keepup',target:1,logs:[],lastLog:null})}));
    assert.deepEqual([copy.cold,copy.mixed,copy.warm,copy.same],['-6° to -1°','-2° to 4°','5–13°','-3°']);
    assert.deepEqual([copy.day,copy.days,copy.every],['1 day','2 days','every day']);
    assert(!/1 days/.test(copy.about) && /every day/.test(copy.about),'daily habits read naturally');

    // 5. A habit added today is not missed today; older and planned ones are.
    const missed = await web.evaluate(()=>{
      const now = Date.now(),base = dayStart(now);
      const evidence = {renderedToday:true,rendered:true};
      const item = extra=>({hid:'x',name:'X',type:'keepup',target:1,logs:[],lastLog:null,durationMinutes:15,...extra});
      return {fresh:isMissedOccurrence(item({createdAt:base + 1}),null,now,base,evidence),
        old:isMissedOccurrence(item({createdAt:base - 1}),null,now,base,evidence),
        planned:isMissedOccurrence(item({createdAt:base + 1,logs:[{ts:base + 60000,plan:true}]}),null,now,base,evidence),
        task:isMissedOccurrence(item({type:'task',dueDate:base,eventTime:null,createdAt:base + 1}),null,now,base,evidence)};
    });
    assert.deepEqual(missed,{fresh:false,old:true,planned:true,task:true},'first-day habits are not missed');

    // 6. New events start at a time the user can still make.
    const starts = await web.evaluate(()=>{
      const at = (h,m)=>new Date(2026,6,20,h,m).getTime();
      return [at(6,5),at(13,20),at(20,30),at(23,0)].map(now=>defaultEventStart('',now)).map(row=>row.startTime)
        .concat(defaultEventStart('',at(23,0)).startDate);
    });
    assert.deepEqual(starts,['09:00','14:00','21:00','09:00','2026-07-21']);
    const late = await openPage(browser,{at:[2026,6,20,23,5]});
    await late.locator('#open-add').click();
    await late.locator('#type-seg [data-v="event"]').click();
    assert.equal(await late.locator('#add-appt-date').inputValue(),'2026-07-21','a late-evening event defaults to tomorrow');
    assert.equal(await late.locator('#add-appt-time').inputValue(),'09:00');

    // 7. The dock is centered and the clear-busy button is a full tap target.
    await web.evaluate(()=>{save([{hid:'a',name:'Walk',type:'keepup',target:1,logs:[],durationMinutes:20}]);
      const settings = loadSortSettings();saveSortSettings({...settings,blockedTimes:[{id:'b',label:'busy',start:0,end:1439,days:[0,1,2,3,4,5,6]}]});});
    await web.reload();
    await web.waitForSelector('.blocked-cancel-mark');
    const layout = await web.evaluate(()=>{
      const nav = document.querySelector('.bottom-nav').getBoundingClientRect(),mark = document.querySelector('.blocked-cancel-mark').getBoundingClientRect();
      return {offset:Math.abs(nav.left + nav.width / 2 - innerWidth / 2),width:mark.width,height:mark.height};
    });
    assert(layout.offset < 1.5,`the dock is centered (${layout.offset})`);
    assert(layout.width >= 43.5 && layout.height >= 43.5,`the clear button is 44px (${layout.width}×${layout.height})`);
    assert.deepEqual([...web.errors,...late.errors],[],'no web page errors');
    console.log('app-store-readiness-test: ok');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
