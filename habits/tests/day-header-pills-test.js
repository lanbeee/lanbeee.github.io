// Day-header open-time & missed pills: rendering, sheet contents, <10m hiding,
// non-week today header, and real CDP touch paths (exact, sticky, drift, near-miss, scroll).
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function cdpTap(client, x, y){
  await client.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{x, y, radiusX:10, radiusY:10, force:1, id:0}],
    modifiers:0
  });
  await sleep(30);
  await client.send('Input.dispatchTouchEvent', {
    type:'touchEnd',
    touchPoints:[{x, y, id:0}],
    modifiers:0
  });
  await sleep(35);
}

async function cdpTapWithDrift(client, x, y, driftX, driftY = 0){
  await client.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{x, y, radiusX:10, radiusY:10, force:1, id:0}],
    modifiers:0
  });
  const steps = 6;
  for(let i = 1; i <= steps; i++){
    await client.send('Input.dispatchTouchEvent', {
      type:'touchMove',
      touchPoints:[{x:x + (driftX * i) / steps, y:y + (driftY * i) / steps, radiusX:10, radiusY:10, force:1, id:0}],
      modifiers:0
    });
    await sleep(10);
  }
  await client.send('Input.dispatchTouchEvent', {
    type:'touchEnd',
    touchPoints:[{x:x + driftX, y:y + driftY, id:0}],
    modifiers:0
  });
  await sleep(35);
}

async function closeSheetIfOpen(page, sheetSel, closeSel){
  if(await page.locator(`${sheetSel}.open`).count()){
    // Full-page destinations slide in for ~220ms; the dismissal control sits
    // off-screen mid-slide, so wait for the entry animation to finish first.
    await page.waitForSelector(`${sheetSel}.sheet-entering`,{state:'detached',timeout:2500}).catch(()=>{});
    await page.locator(closeSel).click({force:true});
    await page.waitForSelector(`${sheetSel}.open`, {state:'hidden',timeout:3000});
    // Home slides back into place as the page leaves. Measure pills after that.
    await page.waitForFunction(()=>!document.querySelector('.sheet-wrap.sheet-exiting'),null,{timeout:3000});
  }
}

async function sheetIsOpen(page, id){
  try{
    await page.waitForSelector(`${id}.open`, {timeout:1200});
    return true;
  }catch{
    return false;
  }
}

async function pillCenter(page, selector){
  const box = await page.locator(selector).first().boundingBox();
  if(!box)throw new Error('no bounding box for ' + selector);
  return {x:box.x + box.width / 2, y:box.y + box.height / 2, box};
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({
      viewport:{width:390,height:844},
      timezoneId:'America/New_York',
      isMobile:true,
      hasTouch:true,
      serviceWorkers:'block'
    });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));
    const client = await page.context().newCDPSession(page);

    const now = Date.UTC(2026,9,11,12); // 08:00 America/New_York; real time keeps ticking for tap guards
    await page.clock.setSystemTime(new Date(now));
    const dayMs = 86400000;

    const seedData = [];
    for(let i = 0; i < 14; i++){
      seedData.push({
        hid:`tap-${i}`,name:`Tap Habit ${i}`,emoji:'🧪',type:'keepup',target:1,logs:[],
        durationMinutes:20,createdAt:now - dayMs * (i + 2)
      });
    }
    seedData.push({
      hid:'miss-seed',name:'Missed Seed',emoji:'📉',type:'keepup',target:1,
      logs:[now - dayMs * 3],lastLog:now - dayMs * 3,durationMinutes:20,
      flexibilityDays:0,allowedTimeStart:0,allowedTimeEnd:1,createdAt:now - dayMs * 10
    });

    const seedSettings = {
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
      topics:[],locations:[],travel:{},defaultTravelMode:'driving',
      blockedTimes:[
        {label:'sleep',start:0,end:420},
        {label:'work',start:540,end:1020},
        {label:'sleep',start:1320,end:1440}
      ]
    };

    await page.addInitScript(({data,settings,now})=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_v2',JSON.stringify(data));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify(settings));
      const today = new Date(now).toLocaleDateString('en-CA');
      localStorage.setItem('tings_today_suggested_v1',JSON.stringify({
        day:today,
        hids:{'miss-seed':{first:now - 3600000,name:'Missed Seed'}},
        expectations:{[today]:{hids:['miss-seed'],renderedHids:['miss-seed']}}
      }));
    },{data:seedData,settings:seedSettings,now});

    await page.goto(baseUrl,{waitUntil:'load'});
    await page.waitForSelector('.free-pill',{timeout:10000});

    const freeCount = await page.locator('.free-pill').count();
    assert.ok(freeCount >= 2,`free pills render on day headers (found ${freeCount})`);
    const firstPillText = await page.locator('.free-pill').first().textContent();
    assert.match(firstPillText,/^\d+(?:\.5)?h open$/i,`pill text uses rounded hours without minutes: "${firstPillText}"`);
    const roundingCheck = await page.evaluate(()=>({
      m15:formatOpenHours(15),
      m40:formatOpenHours(40),
      m50:formatOpenHours(50),
      m95:formatOpenHours(95),
      m165:formatOpenHours(165),
      m180:formatOpenHours(180),
      m195:formatOpenHours(195),
      m215:formatOpenHours(215),
      m340:formatOpenHours(340)
    }));
    assert.deepEqual(roundingCheck,{
      m15:'0.5h',m40:'0.5h',m50:'1h',m95:'1.5h',m165:'3h',m180:'3h',m195:'3h',m215:'4h',m340:'6h'
    },`formatOpenHours rounds to nearest 0.5h up to 3h and nearest hour after: ${JSON.stringify(roundingCheck)}`);

    // ── Sheet content & free/busy strip verification (from free-time-indicator) ──
    await page.locator('.free-pill').nth(1).click();
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'free-time sheet opens on click');
    await page.locator('#free-time-sheet .free-day-strip').waitFor();
    assert.equal(await page.locator('#free-time-sheet .free-day-strip').count(),1,'day free/busy strip renders');
    const busySegs = await page.locator('#free-time-sheet .free-day-seg.busy').count();
    const freeSegs = await page.locator('#free-time-sheet .free-day-seg.free').count();
    assert.ok(busySegs + freeSegs >= 1,`strip has segments (busy=${busySegs}, free=${freeSegs})`);
    const legendText = await page.locator('#free-time-sheet .free-day-legend').textContent();
    assert.ok(/busy/i.test(legendText) && /open/i.test(legendText),`legend labels busy/open: "${legendText}"`);
    const panelRows = await page.locator('#free-time-sheet .free-panel-row').count();
    assert.ok(panelRows >= 2,`panel has summary + gap rows (found ${panelRows})`);
    const summaryText = await page.locator('#free-time-sheet .free-panel-row').first().textContent();
    assert.ok(summaryText.includes('open') && (summaryText.includes('biggest stretch') || summaryText.includes('largest')),summaryText);
    const gapText = await page.locator('#free-time-sheet .free-panel-row').nth(1).textContent();
    assert.ok(/[ap]m/.test(gapText) && gapText.includes('–'),`gap row shows range: "${gapText}"`);
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');
    assert.equal(await page.locator('#free-time-sheet.open').count(),0,'close dismisses sheet');

    // Opening another day's pill opens cleanly
    await page.locator('.free-pill').first().click();
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'second pill opens sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    // ── A. Exact CDP tap on non-sticky mid-list pill ──
    await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
    const midIdx = Math.min(freeCount - 1, 2);
    // Center the pill in the viewport: scrollIntoViewIfNeeded can bottom-align
    // it and the unstick offset then knocks it out of the viewport entirely.
    await page.locator('.free-pill').nth(midIdx).evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));
    await page.evaluate(()=>window.scrollBy({top:-40,left:0,behavior:'instant'}));
    // The programmatic scrolls arm the tap guard; let it disarm before the
    // exact tap or the pill click is swallowed as mid-scroll.
    await page.waitForFunction(idx=>{
      const pill=document.querySelectorAll('.free-pill')[idx];
      if(!pill)return false;
      const box=pill.getBoundingClientRect();
      if(box.top<0 || box.bottom>innerHeight)return false;
      const hit=document.elementFromPoint(box.left+box.width/2,box.top+box.height/2);
      return (hit===pill || pill.contains(hit)) && !isScrollGuarded(pill);
    },midIdx,{timeout:5000});
    // Measure and hit-verify in one tick: background replanning can reflow
    // the list between a separate measurement and the CDP tap coordinates.
    const pt = await page.evaluate(idx=>{
      const pill=document.querySelectorAll('.free-pill')[idx];
      const box=pill.getBoundingClientRect();
      if(box.top<0 || box.bottom>innerHeight)throw new Error('pill outside viewport: '+JSON.stringify(box));
      const x=box.left+box.width/2,y=box.top+box.height/2;
      const hit=document.elementFromPoint(x,y);
      if(!(hit===pill || pill.contains(hit)))throw new Error('pill not at tap point: '+((hit&&hit.className)||hit));
      return {x,y};
    },midIdx);
    await cdpTap(client,pt.x,pt.y);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'exact CDP tap opens open-time sheet');
    await sleep(180);
    assert.equal(await page.locator('#free-time-sheet.open').count(),1,'sheet stays open (no flash-close)');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    // ── B. Sticky stuck header tap ──
    const stickyResult = await page.evaluate(async()=>{
      const headers = [...document.querySelectorAll('#list .section-header.has-pill')];
      for(const header of headers){
        header.scrollIntoView({block:'start',behavior:'instant'});
        window.scrollBy({top:48,left:0,behavior:'instant'});
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const r = header.getBoundingClientRect();
        const pill = header.querySelector('.free-pill');
        if(!pill)continue;
        if(Math.abs(r.top) <= 2 || r.top < 8){
          const pr = pill.getBoundingClientRect();
          return {ok:true,sticky:getComputedStyle(header).position==='sticky',x:pr.left+pr.width/2,y:pr.top+pr.height/2};
        }
      }
      const first = headers[0];
      if(!first)return {ok:false};
      first.scrollIntoView({block:'start',behavior:'instant'});
      window.scrollBy({top:80,left:0,behavior:'instant'});
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const pr = first.querySelector('.free-pill').getBoundingClientRect();
      return {ok:true,sticky:getComputedStyle(first).position==='sticky',x:pr.left+pr.width/2,y:pr.top+pr.height/2};
    });
    assert.ok(stickyResult.ok && stickyResult.sticky,'found sticky header pill');
    const stuckPt = await page.evaluate(()=>{
      const pill = document.querySelector('#list .section-header.stuck .free-pill');
      if(!pill)return null;
      const r = pill.getBoundingClientRect();
      return {x:r.left+r.width/2,y:r.top+r.height/2};
    });
    if(stuckPt){ stickyResult.x = stuckPt.x; stickyResult.y = stuckPt.y; }
    await cdpTap(client,stickyResult.x,stickyResult.y);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'sticky header open pill opens sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    // ── C. 20px drift tap (forgiving path) ──
    await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
    const driftIdx = Math.min(freeCount - 1, 1);
    const driftTarget = await page.evaluate(idx=>{
      const pill = document.querySelectorAll('.free-pill')[idx];
      if(!pill)return {ok:false};
      pill.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});
      const mid = (window.innerHeight || 844) * 0.4;
      let r = pill.getBoundingClientRect();
      window.scrollBy({top:r.top+r.height/2-mid,left:0,behavior:'instant'});
      r = pill.getBoundingClientRect();
      const x = r.left+r.width/2, y = r.top+r.height/2;
      const el = document.elementFromPoint(x,y);
      return {ok:Boolean(el?.closest?.('.free-pill')),x,y};
    },driftIdx);
    assert.ok(driftTarget.ok,'drift target hits free-pill');
    await cdpTapWithDrift(client,driftTarget.x,driftTarget.y,20,4);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'20px drift tap opens open-time sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    // ── D. Near-miss start outside pill + clean hit-slop tap + sticky+drift ──
    await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
    const nearPill = page.locator('.free-pill').nth(Math.min(1,freeCount - 1));
    await nearPill.scrollIntoViewIfNeeded();
    const nearBox = await nearPill.boundingBox();
    const startX = nearBox.x - 8, startY = nearBox.y + nearBox.height / 2;
    const endX = nearBox.x + Math.min(12,nearBox.width / 4);
    await cdpTapWithDrift(client,startX,startY,endX - startX,0);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'near-miss drift onto pill opens sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    const freshNear = await nearPill.boundingBox();
    const slopX = freshNear.x - 8, slopY = freshNear.y + freshNear.height / 2;
    const hitTag = await page.evaluate(({x,y})=>{
      const el = document.elementFromPoint(x,y);
      if(!el)return 'none';
      if(el.closest('.free-pill'))return 'free-pill';
      if(el.closest('.section-header'))return 'header';
      return el.className || el.tagName;
    },{x:slopX,y:slopY});
    assert.ok(hitTag === 'free-pill' || hitTag === 'header',`clean near-miss point hits pill/header (got ${hitTag})`);
    await cdpTap(client,slopX,slopY);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'clean near-miss in hit-slop opens sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    const stickyDrift = await page.evaluate(async()=>{
      const first = document.querySelector('#list .section-header.has-pill');
      if(!first)return null;
      first.scrollIntoView({block:'start',behavior:'instant'});
      window.scrollBy({top:80,left:0,behavior:'instant'});
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const pr = first.querySelector('.free-pill')?.getBoundingClientRect();
      return pr ? {x:pr.left+pr.width/2,y:pr.top+pr.height/2} : null;
    });
    assert.ok(stickyDrift,'sticky + drift candidate available');
    await cdpTapWithDrift(client,stickyDrift.x,stickyDrift.y,16,4);
    assert.equal(await sheetIsOpen(page,'#free-time-sheet'),true,'sticky + drift opens open-time sheet');
    await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');

    // ── S. Vertical drag starting ON pill pans the page without opening sheet ──
    await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
    const scrollPill = page.locator('.free-pill').nth(Math.min(1,freeCount - 1));
    await scrollPill.scrollIntoViewIfNeeded();
    const sBox = await scrollPill.boundingBox();
    const beforeY = await page.evaluate(()=>window.scrollY);
    const sx = sBox.x + sBox.width / 2, sy = sBox.y + sBox.height / 2;
    await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:sx,y:sy,radiusX:10,radiusY:10,force:1,id:0}],modifiers:0});
    for(let i = 1; i <= 8; i++){
      await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:sx,y:sy-(80*i)/8,radiusX:10,radiusY:10,force:1,id:0}],modifiers:0});
      await sleep(10);
    }
    await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[{x:sx,y:sy-80,id:0}],modifiers:0});
    await page.waitForFunction(prev=>window.scrollY > prev + 5,beforeY,{timeout:2000});
    assert.equal(await page.locator('#free-time-sheet.open').count(),0,'scroll gesture from pill does not open sheet');

    // ── F. Missed pill via drift ──
    await page.evaluate(()=>{
      const now = Date.now(), dayMs = 86400000;
      const existing = JSON.parse(localStorage.getItem('tings_v2') || '[]');
      existing.push({
        hid:'roll-y',name:'Deep Work',emoji:'🎯',type:'keepup',target:1,flexibilityDays:0,
        durationMinutes:15,logs:[now - dayMs * 2],lastLog:now - dayMs * 2,
        createdAt:now - 30 * dayMs,allowedTimeStart:0,allowedTimeEnd:1,pinned:false
      });
      localStorage.setItem('tings_v2',JSON.stringify(existing));
      const today = dateKey(now);
      localStorage.setItem('tings_today_suggested_v1',JSON.stringify({
        day:today,hids:{'roll-y':{first:now - 3600000,name:'Deep Work'}},
        expectations:{[today]:{hids:['roll-y'],renderedHids:['roll-y']}}
      }));
      if(typeof _droppedDayBaselineDay !== 'undefined')_droppedDayBaselineDay = null;
      if(typeof _droppedDayBaseline !== 'undefined')_droppedDayBaseline = null;
      render({__optimizedWeek:buildWeekAgenda(load(),sortSettings,7)});
    });
    await page.waitForSelector('.dropped-pill',{timeout:5000});
    await page.evaluate(()=>window.scrollTo({top:0,left:0,behavior:'instant'}));
    const binderOk = await page.evaluate(()=>{
      document.querySelector('.dropped-pill')?.click();
      return document.querySelector('#slipped-sheet.open') != null;
    });
    assert.equal(binderOk,true,'missed pill click opens slipped sheet');
    await page.locator('#slipped-sheet .dropped-item').first().waitFor();
    assert.ok(await page.locator('#slipped-sheet .dropped-item').filter({hasText:'Deep Work'}).count() > 0);
    await closeSheetIfOpen(page,'#slipped-sheet','#slipped-close');

    const missedPill = page.locator('.dropped-pill').first();
    let missedOpened = false;
    for(const drift of [0,12,18]){
      await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');
      await closeSheetIfOpen(page,'#slipped-sheet','#slipped-close');
      const box = await missedPill.boundingBox();
      if(!box)break;
      if(drift)await cdpTapWithDrift(client,box.x+box.width/2,box.y+box.height/2,drift,3);
      else await cdpTap(client,box.x+box.width/2,box.y+box.height/2);
      missedOpened = await sheetIsOpen(page,'#slipped-sheet');
      if(!missedOpened && await sheetIsOpen(page,'#free-time-sheet')){
        await closeSheetIfOpen(page,'#free-time-sheet','#free-time-close');
        continue;
      }
      if(missedOpened)break;
    }
    assert.equal(missedOpened,true,'missed pill opens via touch');
    await closeSheetIfOpen(page,'#slipped-sheet','#slipped-close');

    // ── E & F (free-time-indicator): <10m free hides pill; non-week today header gets pill ──
    await page.evaluate(()=>{
      const settings = loadSortSettings();
      settings.blockedTimes = [{label:'full',start:0,end:1435}];
      saveSortSettings(settings);
      sortSettings = loadSortSettings();
      render();
    });
    await page.waitForFunction(()=>document.querySelectorAll('.free-pill').length === 0,{timeout:3000});
    assert.equal(await page.locator('.free-pill').count(),0,'no pills when days have < 10m free');

    await page.evaluate(()=>{
      const data = load();
      data.push({
        hid:'ft-today-keepup',name:'Evening stretch',emoji:'🧘',type:'keepup',target:1,
        durationMinutes:5,logs:[{ts:Date.now() + 5 * 60000,plan:true}],
        createdAt:Date.now() - 5 * 86400000
      });
      save(data);
      const settings = loadSortSettings();
      settings.showWeekOnHome = false;
      settings.blockedTimes = [
        {label:'sleep',start:0,end:420},
        {label:'work',start:540,end:720},
        {label:'work',start:780,end:1020}
      ];
      saveSortSettings(settings);
      sortSettings = loadSortSettings();
      render();
    });
    await page.waitForSelector('.section-header:has-text("today") .free-pill',{timeout:3000});
    assert.ok(await page.locator('.section-header:has-text("today") .free-pill').count() >= 1,'today header in non-week mode has free pill');

    // Sticky headers with pills (today/tomorrow) and without pills (coming up) share one consistent height.
    const headerHeights = await page.evaluate(()=>{
      const data = load();
      data.push({
        hid:'ft-coming-up',name:'Future dentist',emoji:'🦷',type:'task',target:1,
        dueDate:dateKey(dayStart(Date.now()) + 10 * 86400000),logs:[],createdAt:Date.now()
      });
      save(data);
      const settings = loadSortSettings();
      settings.showWeekOnHome = true;
      saveSortSettings(settings);
      sortSettings = loadSortSettings();
      render();
      return [...document.querySelectorAll('#list > .section-header')].map(el=>({
        label:el.dataset.label,
        height:Math.round(el.getBoundingClientRect().height)
      }));
    });
    const todayH = headerHeights.find(h=>h.label === 'today')?.height;
    const tomorrowH = headerHeights.find(h=>h.label === 'tomorrow')?.height;
    const comingUpH = headerHeights.find(h=>h.label === 'coming up')?.height;
    assert.ok(todayH && tomorrowH && comingUpH,'rendered today, tomorrow, and coming up headers');
    assert.equal(todayH,tomorrowH,`today (${todayH}px) and tomorrow (${tomorrowH}px) sticky headers share height`);
    assert.equal(todayH,comingUpH,`today (${todayH}px) and coming up (${comingUpH}px) sticky headers share height`);

    assert.deepEqual(pageErrors,[],`no page errors (${pageErrors.join(' | ')})`);
    console.log('PASS day-header pills: open-time strip, <10m hiding, non-week today pill, and CDP touch/sticky/drift/scroll paths');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1);});
