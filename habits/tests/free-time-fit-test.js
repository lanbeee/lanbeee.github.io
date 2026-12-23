// free-time-fit — read-only what-if analysis from the open-time sheet.
// Verifies already-open, same-day rearrangement, fixed conflict, and spill.
// HABITS_URL=http://127.0.0.1:4183/ node tests/free-time-fit-test.js
const { chromium } = require('playwright');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4183/';

let pass = 0, fail = 0;
function assert(condition,message){
  if(condition){ pass += 1; console.log(`  ok: ${message}`); }
  else { fail += 1; console.error(`  FAIL: ${message}`); }
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const pageErrors = [];
  page.on('pageerror',error=>pageErrors.push(String(error)));
  const now = Date.now();
  const tomorrowDate = new Date(now);
  tomorrowDate.setHours(0,0,0,0);
  tomorrowDate.setDate(tomorrowDate.getDate() + 1);
  const weekday = tomorrowDate.getDay();
  const names = ['Deep work','Exercise','Read','Admin','Study','Journal'];
  const data = names.map((name,index)=>({
    hid:`fit-${index}`,name,emoji:'🧠',type:'keepup',target:3,durationMinutes:60,
    allowedWeekdays:[weekday],logs:[{ts:tomorrowDate.getTime() + 12 * 3600000 + index,plan:true}],
    createdAt:now - 86400000
  }));
  const settings = {
    preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
    topics:[],locations:[],travel:{},defaultTravelMode:'driving',
    blockedTimes:[
      {label:'sleep',start:0,end:420},
      {label:'meeting',start:540,end:1020},
      {label:'sleep',start:1320,end:1440}
    ]
  };
  await page.addInitScript(({data,settings})=>{
    try{
      navigator.serviceWorker.register=()=>Promise.resolve({update:()=>Promise.resolve()});
    }catch(_){ /* no-op */ }
    localStorage.setItem('tings_v2',JSON.stringify(data));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify(settings));
  },{data,settings});
  await page.goto(baseUrl,{waitUntil:'load'});
  await page.waitForTimeout(1500);
  await page.locator('.section-header:has-text("tomorrow") .free-pill').click();
  // Header pills intentionally settle after pointerup so a sticky-header tap
  // cannot be confused with a scroll. Wait for that deferred activation.
  await page.waitForSelector('.free-fit-checker');

  assert(await page.locator('.free-fit-checker').count() === 1,'open-time sheet includes a compact what-if checker');
  assert(await page.locator('.free-day-seg[type="button"]').count() > 0,'timeline sections are tappable');
  assert(await page.locator('.free-fit-toggle').getAttribute('aria-expanded') === 'false','what-if controls are collapsed by default');
  assert(await page.locator('.free-fit-body').isHidden(),'time fields stay hidden until requested');
  await page.locator('.free-fit-toggle').click();
  assert(await page.locator('.free-fit-toggle').getAttribute('aria-expanded') === 'true','compact row expands the checker');
  assert(await page.locator('.free-fit-body').isVisible(),'expanded checker reveals time controls');
  await page.locator('.free-fit-toggle').click();
  assert(await page.locator('.free-fit-body').isHidden(),'expanded checker can be collapsed again');
  await page.locator('.free-fit-toggle').click();

  const trackBox = await page.locator('.free-day-track').boundingBox();
  await page.mouse.move(trackBox.x+trackBox.width*.70,trackBox.y+trackBox.height/2);
  await page.mouse.down();
  await page.mouse.move(trackBox.x+trackBox.width*.80,trackBox.y+trackBox.height/2,{steps:4});
  await page.mouse.up();
  await page.waitForFunction(()=>!document.querySelector('.free-fit-run')?.disabled,{timeout:20000});
  const dragWindow = await page.evaluate(()=>({
    start:document.querySelector('.free-fit-start')?.value,
    end:document.querySelector('.free-fit-end')?.value,
    width:parseFloat(document.querySelector('.free-day-selection')?.style.width || '')
  }));
  assert(dragWindow.start==='16:45' && dragWindow.end==='19:15' && Math.abs(dragWindow.width-10.4167)<.3,
    `dragging the day map picks a snapped exact window (${dragWindow.start}–${dragWindow.end}, ${dragWindow.width}%)`);

  // Gesture model: grabbing a handle stretches one edge, dragging inside the
  // window slides it whole, open ground draws a fresh window, and a press on
  // a handle that never moves must not fall through to the segment click.
  const windowState = ()=>page.evaluate(()=>{
    const track = document.querySelector('.free-day-track');
    const marker = document.querySelector('.free-day-selection');
    const rect = track.getBoundingClientRect();
    const left = parseFloat(marker?.style.left || '0');
    const width = parseFloat(marker?.style.width || '0');
    return {
      start:document.querySelector('.free-fit-start')?.value || '',
      end:document.querySelector('.free-fit-end')?.value || '',
      leftX:left/100*rect.width + rect.left,
      rightX:(left + width)/100*rect.width + rect.left,
      hasSelection:marker && marker.style.width !== ''
    };
  });
  const minutes = value=>{
    const [h,m] = value.split(':').map(Number);
    return h*60 + m;
  };
  const settled = ()=>page.waitForFunction(()=>!document.querySelector('.free-fit-run')?.disabled,{timeout:20000});

  await settled();
  const drawn = await windowState();
  const trackY = (await page.locator('.free-day-track').boundingBox()).y + 13;

  await page.mouse.move(drawn.rightX,trackY);
  await page.mouse.down();
  await page.mouse.move(drawn.rightX + 25,trackY,{steps:6});
  await page.mouse.up();
  await settled();
  const stretched = await windowState();
  assert(stretched.hasSelection && stretched.start === drawn.start && stretched.end > drawn.end,
    `grabbing the end handle stretches only the end (${drawn.start}–${drawn.end} → ${stretched.start}–${stretched.end})`);

  await page.mouse.move(stretched.rightX,trackY);
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(80);
  const edgeTap = await windowState();
  assert(edgeTap.start === stretched.start && edgeTap.end === stretched.end,
    'pressing a handle without dragging never selects the segment beneath it');

  const slideBefore = await windowState();
  const midX = (slideBefore.leftX + slideBefore.rightX)/2;
  await page.mouse.move(midX,trackY);
  await page.mouse.down();
  await page.mouse.move(midX + 18,trackY,{steps:5});
  await page.mouse.up();
  await settled();
  const slid = await windowState();
  const beforeSpan = minutes(slideBefore.end) - minutes(slideBefore.start);
  const slidSpan = minutes(slid.end) - minutes(slid.start);
  assert(slid.start > slideBefore.start && Math.abs(slidSpan - beforeSpan) <= 1,
    `dragging inside the window slides it whole, keeping its span (${slideBefore.start}–${slideBefore.end} → ${slid.start}–${slid.end})`);

  const trackBox2 = await page.locator('.free-day-track').boundingBox();
  await page.mouse.move(trackBox2.x + trackBox2.width*0.2,trackY);
  await page.mouse.down();
  await page.mouse.move(trackBox2.x + trackBox2.width*0.2 + 25,trackY,{steps:6});
  await page.mouse.up();
  await settled();
  const redrawn = await windowState();
  assert(redrawn.rightX < slideBefore.leftX && minutes(redrawn.end) - minutes(redrawn.start) >= 15,
    'dragging on open ground away from the window still draws a fresh one');

  async function check(start,end){
    await page.locator('.free-fit-start').fill(start);
    await page.locator('.free-fit-end').fill(end);
    await page.locator('.free-fit-run').click();
    await page.waitForFunction(()=>!document.querySelector('.free-fit-run')?.disabled,{timeout:20000});
    return page.locator('.free-fit-result').innerText();
  }

  const open = await check('21:00','22:00');
  assert(/already open/i.test(open),`recognizes existing space: "${open.replace(/\n/g,' · ')}"`);
  const selectedWindow = await page.evaluate(()=>{
    const strip=document.querySelector('.free-day-strip');
    const marker=strip?.querySelector('.free-day-selection');
    return {
      selected:strip?.classList.contains('has-selection'),
      tone:strip?.dataset.selectionTone || '',
      left:parseFloat(marker?.style.left || ''),
      width:parseFloat(marker?.style.width || ''),
      copy:strip?.querySelector('.free-day-focus')?.textContent || ''
    };
  });
  assert(selectedWindow.selected && selectedWindow.tone==='open'
    && Math.abs(selectedWindow.left-87.5)<.2 && Math.abs(selectedWindow.width-4.1667)<.2,
    'the exact checked hour is highlighted proportionally on the day map');
  assert(/9.*10.*1h open/i.test(selectedWindow.copy),
    `the day map prints the selected range and its open/busy split: "${selectedWindow.copy}"`);

  const rearranged = await check('17:00','18:00');
  assert(/can be made open/i.test(rearranged) && /keep everything on this day/i.test(rearranged),`finds same-day rearrangement: "${rearranged.replace(/\n/g,' · ')}"`);

  const fixed = await check('09:00','10:00');
  assert(/not movable/i.test(fixed) && /meeting/i.test(fixed),`identifies fixed conflict: "${fixed.replace(/\n/g,' · ')}"`);

  const spill = await check('17:00','22:00');
  assert(/spill|push .* out of this day/i.test(spill),`warns when the window displaces work: "${spill.replace(/\n/g,' · ')}"`);

  const timesBefore = await page.evaluate(()=>({
    start:document.querySelector('.free-fit-start')?.value || '',
    end:document.querySelector('.free-fit-end')?.value || '',
    day:document.querySelector('.free-panel')?.dataset.dayKey || ''
  }));
  assert(await page.locator('.free-day-switch').count() === 1,'open-time sheet includes a day switcher');
  assert(await page.locator('#free-time-sheet .free-day-open').count() > 0,'open-time day chips show open hours');
  assert(await page.locator('#free-time-sheet .free-day-wx').count() === 0,'open-time day chips leave the forecast off the strip');
  const nextDay = await page.evaluate(()=>{
    window.__freeSwitchBefore = document.querySelector('#free-time-sheet .free-day-switch');
    window.__freeScrollBefore = document.querySelector('#free-time-sheet .free-day-chips')?.scrollLeft || 0;
    const chips=[...document.querySelectorAll('#free-time-sheet .free-day-chip')];
    const idx=chips.findIndex(el=>el.classList.contains('on'));
    return chips[idx+1]?.dataset.freeDay || '';
  });
  await page.locator(`#free-time-sheet .free-day-chip[data-free-day="${nextDay}"]`).click();
  await page.waitForFunction(prev=>document.querySelector('.free-panel')?.dataset.dayKey && document.querySelector('.free-panel')?.dataset.dayKey !== prev, timesBefore.day);
  await settled();
  const switched = await page.evaluate(()=>({
    start:document.querySelector('.free-fit-start')?.value || '',
    end:document.querySelector('.free-fit-end')?.value || '',
    day:document.querySelector('.free-panel')?.dataset.dayKey || '',
    selected:document.querySelector('.free-day-chip.on')?.dataset.freeDay || '',
    expanded:document.querySelector('.free-fit-checker')?.classList.contains('is-expanded') || false,
    result:document.querySelector('.free-fit-result')?.innerText || '',
    switchPreserved:document.querySelector('#free-time-sheet .free-day-switch') === window.__freeSwitchBefore,
    scrollLeftAfter:document.querySelector('#free-time-sheet .free-day-chips')?.scrollLeft || 0,
    scrollLeftBefore:window.__freeScrollBefore
  }));
  assert(switched.day !== timesBefore.day && switched.selected === switched.day,
    `next-day control moves the sheet (${timesBefore.day} → ${switched.day})`);
  assert(switched.switchPreserved && Math.abs(switched.scrollLeftAfter - switched.scrollLeftBefore) <= 1,
    `switching days keeps the open-hours day strip mounted and steady (${switched.scrollLeftBefore} → ${switched.scrollLeftAfter})`);
  assert(switched.start === timesBefore.start && switched.end === timesBefore.end,
    `switching days keeps the same clock window (${switched.start}–${switched.end})`);
  assert(switched.expanded,'switching days after a check keeps the checker open');
  assert(/already open|can be made open|not movable|spill|push .* out of this day|doesn.t fit/i.test(switched.result),
    `the same window is re-checked on the new day: "${switched.result.replace(/\n/g,' · ')}"`);

  // Time labels on the open-hours day map must never overlap, even when the
  // window starts shortly before an hour mark (e.g. 5:25pm–12am) or at 320px.
  for(const width of [390, 320]){
    await page.setViewportSize({width, height:844});
    const tickChecks = await page.evaluate(async()=>{
      const base = dayStart(Date.now());
      const cases = [
        {name:'5:25pm-12am', start:base + (17 * 60 + 25) * 60000, end:base + 24 * 3600000},
        {name:'10:45pm-12am', start:base + (22 * 60 + 45) * 60000, end:base + 24 * 3600000},
        {name:'full-day', start:base, end:base + 24 * 3600000},
        {name:'8:50am-4:10pm', start:base + (8 * 60 + 50) * 60000, end:base + (16 * 60 + 10) * 60000}
      ];
      const out = [];
      for(const c of cases){
        const info = {windowStart:c.start, windowEnd:c.end, busy:[], gaps:[{start:c.start, end:c.end}], totalFreeMinutes:Math.round((c.end - c.start) / 60000), largestGapMinutes:Math.round((c.end - c.start) / 60000)};
        openFreeTimeSheet(info, 'today', {dayKey:dateKey(base)});
        await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
        const visible = [...document.querySelectorAll('#free-time-sheet .free-day-tick')]
          .filter(el=>!el.hidden && getComputedStyle(el).display !== 'none')
          .map(el=>({text:el.textContent, left:el.getBoundingClientRect().left, right:el.getBoundingClientRect().right}));
        let minGap = Infinity;
        for(let i = 1;i < visible.length;i++){
          minGap = Math.min(minGap, visible[i].left - visible[i - 1].right);
        }
        out.push({name:c.name, count:visible.length, minGap:Math.round(minGap * 10) / 10, labels:visible.map(v=>v.text)});
      }
      return out;
    });
    for(const r of tickChecks){
      assert(r.count >= 2 && r.minGap >= 4,
        `${width}px day map ticks (${r.name}) stay non-overlapping: ${r.labels.join(', ')} (minGap=${r.minGap}px)`);
    }
  }

  assert(pageErrors.length === 0,`no page errors (${pageErrors.join(', ') || 'none'})`);

  await browser.close();
  console.log(`\n${pass + fail} assertions: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(error=>{ console.error(error.stack || error); process.exit(1); });
