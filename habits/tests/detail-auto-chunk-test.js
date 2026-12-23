/**
 * Detail refinement + breakable agenda auto-log regression.
 * Run: HABITS_URL=http://127.0.0.1:4182/ node tests/detail-auto-chunk-test.js
 */
const { chromium } = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4182/';
let passed = 0;
function ok(value,message){
  if(!value)throw new Error(message);
  passed += 1;
  console.log(`  ok ${message}`);
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:667},isMobile:true,hasTouch:true});
  const pageErrors = [];
  page.on('pageerror',error=>pageErrors.push(error.message));
  await page.goto(BASE,{waitUntil:'domcontentloaded'});
  await page.evaluate(()=>{
    const now = Date.now();
    localStorage.clear();
    localStorage.setItem('tings_v2',JSON.stringify([{
      hid:'auto-breakable-test',name:'Research report',type:'task',target:null,
      durationMinutes:120,breakable:true,minChunkMinutes:30,autoMarkMinutes:10,
      timerAutoStopMinutes:null,trackValue:false,flexibilityDays:0,priority:1,
      dueDate:null,eventTime:null,hardDue:false,logs:[],lastLog:null,createdAt:now,
      emoji:'',pinned:false,sample:false,snoozedUntil:null,topics:[],
      locationIds:['home'],locationPrefs:{},preferredLocationId:null,
      allowedWeekdays:[],allowedMonthDays:[],preferredWeekdays:[],preferredMonthDays:[],
      allowedTimeStartAnchor:'fajr',allowedTimeStartOffsetMin:0,
      allowedTimeStartCombine:'later',allowedTimeStartAnchor2:'sunrise',allowedTimeStartOffsetMin2:-30,
      allowedTimeEndAnchor:'asr',allowedTimeEndOffsetMin:0,
      allowedTimeEndCombine:'earlier',allowedTimeEndAnchor2:'maghrib',allowedTimeEndOffsetMin2:-20
    }]));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify({
      preset:'alpha',showWeekOnHome:false,showScheduledTasksInAgenda:true,
      showDueTasksInAgenda:true,showPlannedItemsInAgenda:true,showDueHabitsInAgenda:true,
      availabilityMinutes:[720,720,720,720,720,720,720],blockedTimes:[],
      locations:[{id:'home',name:'Home',lat:40.7128,lng:-74.006,radiusM:75}],
      lastKnownLocationId:'home',agendaOptimizer:false
    }));
  });
  await page.reload({waitUntil:'networkidle'});

  await page.evaluate(()=>openDetail(0));
  await page.waitForSelector('#detail-sheet.open');
  await page.evaluate(()=>getSheetInner('detail-sheet').querySelectorAll('details').forEach(d=>d.open=true));
  const migratedWindows = await page.evaluate(()=>{
    const due = dayStart(Date.now());
    const migrated = normalize([{
      name:'legacy task',type:'task',dueDate:due,eventTime:null,
      flexibilityDays:4,durationMinutes:15,logs:[]
    }])[0];
    return {
      early:migrated.earlyWindowDays,
      delay:migrated.delayAllowanceDays,
      legacy:migrated.flexibilityDays,
      hardDue:migrated.hardDue
    };
  });
  ok(migratedWindows.early === 4 && migratedWindows.legacy === 4,
    'legacy flexibility migrates only into the early window');
  ok(migratedWindows.delay === 0 && migratedWindows.hardDue,
    'legacy records gain no implicit delay permission');
  const migratedDefaults = await page.evaluate(()=>{
    const previous = localStorage.getItem(SORT_SETTINGS_KEY);
    try{
      localStorage.setItem(SORT_SETTINGS_KEY,JSON.stringify({
        preset:'todayFirst',defaultFlexibilityDays:5
      }));
      const settings = loadSortSettings();
      return {
        early:settings.defaultEarlyWindowDays,
        delay:settings.defaultDelayAllowanceDays,
        legacy:Object.prototype.hasOwnProperty.call(settings,'defaultFlexibilityDays')
      };
    }finally{
      if(previous == null)localStorage.removeItem(SORT_SETTINGS_KEY);
      else localStorage.setItem(SORT_SETTINGS_KEY,previous);
    }
  });
  ok(migratedDefaults.early === 5 && migratedDefaults.delay === 0 && !migratedDefaults.legacy,
    'legacy default flexibility migrates to early-only scheduling');
  ok(await page.locator('#detail-early-window').count() === 1
    && await page.locator('#detail-delay-allowance').count() === 1,
  'schedule UI exposes separate early and delay controls');
  ok(await page.locator('#setting-default-early-window').count() === 1
    && await page.locator('#setting-default-delay-allowance').count() === 1,
  'settings exposes separate early and delay defaults');
  ok(await page.locator('.detail-page-tab').count() === 9,'detail exposes a labeled tab for each topic');
  ok(await page.locator('.detail-page-tab').allTextContents().then(items=>items.join('|')) === 'summary|progress|due & start|when & where|weather|time & order|tracking|name & type|actions','page tabs name every pane');
  const compactShell = await page.evaluate(()=>{
    const head = document.querySelector('.detail-head').getBoundingClientRect();
    const pager = document.querySelector('.detail-pager').getBoundingClientRect();
    const bar = document.querySelector('.detail-bottom-bar').getBoundingClientRect();
    const done = document.querySelector('#detail-cool');
    const tab = document.querySelector('.detail-page-tab').getBoundingClientRect();
    return {
      head:head.height,pager:pager.height,bar:bar.height,done:done.offsetWidth,doneHeight:done.offsetHeight,doneBottom:done.getBoundingClientRect().bottom,pagerTop:pager.top,tab:tab.width,
      viewport:innerHeight,overlap:Math.max(0,pager.bottom - bar.top),overflow:document.body.scrollWidth - innerWidth
    };
  });
  // The refreshed identity header intentionally has a little more breathing
  // room than the old single-line treatment, while keeping the actual pane
  // comfortably dominant on a short phone viewport.
  ok(compactShell.head <= 84 && compactShell.pager >= compactShell.viewport * 0.60,'compact header leaves most of the short viewport to pane content');
  // The bottom dock floats over the pager's lower edge (like Home's action
  // bar), so overlap is expected — what matters is that a fully scrolled page
  // can bring its lowest row above the dock, and nothing overflows.
  const clearAtEnd = await page.evaluate(()=>{
    const pageEl=document.querySelector('.detail-sheet > .detail-pager > .detail-page');
    pageEl.scrollTop=pageEl.scrollHeight;
    const box=pageEl.getBoundingClientRect();
    const contentBottom=box.bottom - parseFloat(getComputedStyle(pageEl).paddingBottom);
    const barTop=document.querySelector('.detail-bottom-bar').getBoundingClientRect().top;
    return contentBottom<=barTop+1;
  });
  ok(clearAtEnd,'a fully scrolled detail page clears the floating bottom dock');
  ok(compactShell.bar <= 60 && compactShell.overflow <= 0,'integrated bottom dock does not overflow');
  ok(compactShell.done === 44 && compactShell.doneHeight === 44 && compactShell.doneBottom <= compactShell.viewport && compactShell.doneBottom > compactShell.pagerTop,'one circular Close target stays below the scrolling pane');
  const dirtyDock = await page.evaluate(()=>{
    setDetailDirty(true);
    const save = document.querySelector('#detail-save').getBoundingClientRect();
    const cancel = document.querySelector('#detail-close').getBoundingClientRect();
    const visible = save.width > 0 && save.height > 0 && cancel.width > 0 && cancel.height > 0;
    // Editing replaces the title with Cancel/Save at the same header height.
    const head = document.querySelector('.detail-head').getBoundingClientRect();
    const bottom = Math.max(save.bottom,cancel.bottom);
    const available = document.querySelector('#detail-tune-actions').clientWidth;
    setDetailDirty(false);
    return {visible,width:save.width + cancel.width,available,
      inside:Math.min(save.top,cancel.top)>=head.top && bottom<=head.bottom && bottom<=innerHeight};
  });
  ok(dirtyDock.visible && dirtyDock.width <= dirtyDock.available && dirtyDock.inside,'save and cancel fit the stable header when editing');
  await page.locator('.detail-page-tab[aria-label="tracking"]').click();
  ok((await page.locator('#detail-auto-mark-label').textContent()) === 'auto-log agenda chunks','breakable auto-mark is named as chunk logging');
  ok(/Each chunk logs (when|\d+ min after) it ends\.$/.test(await page.locator('#detail-auto-mark-summary').textContent()),'auto-log summary explains the chunk cadence');

  await page.locator('.detail-page-tab[aria-label="when & where"]').click();
  await page.waitForTimeout(300);
  const scheduleLayout = await page.evaluate(()=>{
    const row = document.querySelector('#detail-allowed-time-row');
    const endpoints = [...row.querySelectorAll(':scope > .time-endpoint')];
    const first = endpoints[0].getBoundingClientRect();
    const second = endpoints[1].getBoundingClientRect();
    const active = document.querySelector('.detail-page-tab.on');
    return {
      display:getComputedStyle(row).display,
      stacked:second.top > first.bottom - 2,
      active:active && active.textContent.trim()
    };
  });
  ok(scheduleLayout.display === 'grid' && scheduleLayout.stacked,'start and end editors are clearly stacked');
  ok(scheduleLayout.active === 'when & where','schedule tab shows its selected panel');
  ok(await page.locator('#detail-allowed-time-row .time-expr2').count() === 2,'both comparisons retain their second expressions');
  ok(await page.locator('#detail-allowed-time-row .time-anchor').evaluateAll(selects=>selects.every(sel=>sel.selectedOptions[0] && sel.selectedOptions[0].textContent.includes(' · '))),'resolved clocks fold into the anchor dropdowns');

  await page.evaluate(()=>{$('detail-flexibility-disclosure').open=true;scrollDetailToNav('schedule');});
  await page.waitForTimeout(150);
  await page.locator('#detail-early-window').fill('6');
  await page.locator('#detail-delay-allowance').fill('2');
  await page.locator('#detail-save').click();
  const savedWindows = await page.evaluate(()=>{
    const h = load()[0];
    return {
      early:h.earlyWindowDays,
      delay:h.delayAllowanceDays,
      legacy:h.flexibilityDays
    };
  });
  ok(savedWindows.early === 6 && savedWindows.legacy === 6,
    'early window saves independently and keeps the compatibility alias');
  ok(savedWindows.delay === 2,'delay allowance saves independently');

  // Create a snapshot in the past, reload as if the app had been closed, then
  // sweep at each deadline. The live agenda is empty because this is a someday
  // task, so only the explicitly captured rows can produce progress.
  const captured = await page.evaluate(()=>{
    localStorage.removeItem(AUTO_CHUNK_PLAN_KEY);
    const data = load();
    const now = Date.now();
    const captureAt = now - 3 * 60 * 60000;
    const firstStart = captureAt + 5 * 60000;
    const firstEnd = firstStart + 60 * 60000;
    const secondStart = firstEnd + 15 * 60000;
    const secondEnd = secondStart + 60 * 60000;
    const week = {days:[{dayBase:dayStart(captureAt),timeline:[
      {kind:'fill',i:0,h:data[0],start:firstStart,end:firstEnd,chunkMinutes:60,chunkIndex:0},
      {kind:'fill',i:0,h:data[0],start:secondStart,end:secondEnd,chunkMinutes:60,chunkIndex:1}
    ]}]};
    syncAutoMarkChunkPlans(data,week,captureAt);
    // Keep the real cold-open sweep from consuming the staged rows. Restore
    // the intended 10-minute delay immediately after reload, then step the
    // synthetic deadlines explicitly below.
    data[0].autoMarkMinutes = 10000;
    save(data);
    return {firstDue:firstEnd + 10 * 60000,secondDue:secondEnd + 10 * 60000};
  });
  await page.reload({waitUntil:'networkidle'});

  const firstSweep = await page.evaluate(times=>{
    const data = load();
    data[0].autoMarkMinutes = 10;
    save(data);
    const before = sweepAutoMarkedBreakableChunks(times.firstDue - 1,{refresh:false,toast:false});
    const at = sweepAutoMarkedBreakableChunks(times.firstDue,{refresh:false,toast:false});
    return {before,at,progress:breakableProgressMinutes(load()[0])};
  },captured);
  ok(firstSweep.before === 0,'chunk is not credited before its end plus delay');
  ok(firstSweep.at === 1 && firstSweep.progress === 60,'first due chunk advances progress by its planned minutes');

  const finalSweep = await page.evaluate(times=>{
    const data = load();
    data[0].logs = normalizeLogs([...data[0].logs,makeActualLog(Date.now(),{minutes:20,note:'manual tap'})]);
    data[0].lastLog = latestActualLog(data[0].logs);
    save(data);
    const credited = sweepAutoMarkedBreakableChunks(times.secondDue,{refresh:false,toast:false});
    const h = load()[0];
    const minuteLogs = normalizeLogs(h.logs).filter(log=>logMinutes(log) !== null).map(log=>({minutes:logMinutes(log),note:logNote(log)}));
    const repeat = sweepAutoMarkedBreakableChunks(times.secondDue + 60000,{refresh:false,toast:false});
    return {credited,repeat,progress:breakableProgressMinutes(h),minuteLogs};
  },captured);
  ok(finalSweep.credited === 1 && finalSweep.progress === 120,'second chunk adds only progress not already logged manually');
  ok(finalSweep.minuteLogs.map(log=>log.minutes).sort((a,b)=>a-b).join(',') === '20,40,60'
    && finalSweep.minuteLogs.some(log=>log.minutes === 40 && log.note === 'agenda auto-log'),
  'automatic reconciliation records 40m after the manual 20m');
  ok(finalSweep.repeat === 0,'reopening or sweeping again cannot double-log a chunk');

  const scheduledPolicy = await page.evaluate(()=>{
    localStorage.removeItem(AUTO_CHUNK_PLAN_KEY);
    const data = load();
    const h = data[0];
    h.logs = [];
    h.lastLog = null;
    h.autoMarkMinutes = 0;
    h.dueDate = dayStart(Date.now()) - 86400000;
    save(data);
    const withoutShownPlan = sweepAutoDoneTasks();
    const stillManual = breakableProgressMinutes(load()[0]);

    const fresh = load();
    const now = Date.now();
    const start = now - 90 * 60000;
    const end = start + 120 * 60000;
    syncAutoMarkChunkPlans(fresh,{days:[{dayBase:dayStart(now),timeline:[{
      kind:'scheduled',i:0,h:fresh[0],start,end
    }]}]},start - 60000);
    const credited = sweepAutoMarkedBreakableChunks(end,{refresh:false,toast:false});
    return {withoutShownPlan,stillManual,credited,progress:breakableProgressMinutes(load()[0])};
  });
  ok(scheduledPolicy.withoutShownPlan === 0 && scheduledPolicy.stillManual === 0,'cold open never invents breakable work that was not shown');
  ok(scheduledPolicy.credited === 1 && scheduledPolicy.progress === 120,'fixed scheduled breakable session auto-logs at its end');
  ok(pageErrors.length === 0,`no page errors (${pageErrors.join('; ')})`);

  console.log(`\n${passed} passed, 0 failed`);
  await browser.close();
})().catch(error=>{
  console.error(error);
  process.exit(1);
});
