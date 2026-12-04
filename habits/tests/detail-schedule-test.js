// Detail schedule controls, timer/value-log, touch-scroll guard, independent
// pane scroll, and fixed-start time window UI.
const assert = require('node:assert/strict');
const {chromium,BASE,baseHabit} = require('./helpers/planner-test-helpers');

function pad(n){ return String(n).padStart(2,'0'); }
function dateInput(d){
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

async function addTestHabit(page, name, type, opts = {}){
  await page.locator('#open-add').click();
  await page.waitForSelector('#add-sheet.open');
  await page.locator('#ting-message').fill(name);
  await page.locator(`#type-seg [data-v="${type}"]`).click();
  if(type === 'task' && opts.dueDate){
    await page.locator('#ting-due-date').fill(opts.dueDate);
  }
  await page.locator('#do-save').click();
  await page.waitForSelector('#detail-sheet.open, #pane-detail .detail-sheet');
}

async function scrollDetailToSchedule(page, paneIndex = 1){
  const nav = paneIndex === 4 ? 'tracking' : paneIndex === 3 ? 'availability' : paneIndex === 2 ? 'effort' : 'schedule';
  await page.evaluate((nav) => {
    const pager = document.querySelector('#detail-sheet .detail-pager');
    const target = pager?.querySelector(`.detail-page[data-detail-nav="${nav}"]`);
    if(target){
      target.querySelectorAll('details').forEach(d=>d.open=true);
      scrollDetailToNav(nav,'instant');
    }
  }, nav);
  await page.waitForFunction((nav)=>typeof detailCurrentNav === 'function' && detailCurrentNav() === nav, nav, {timeout:3000});
}

async function openCardDetail(page,name){
  if(await page.locator('#detail-sheet.open').count()){
    await page.locator('#detail-cool').click();
    await page.waitForSelector('#detail-sheet.open',{state:'hidden'});
  }
  const card = page.locator('#list .ting-card',{hasText:name}).first();
  await card.locator('.ting-main').click();
  await page.waitForSelector('#detail-sheet.open, #pane-detail .detail-sheet');
}

async function assertAttr(page, selector, attr, expected, msg){
  const actual = await page.locator(selector).getAttribute(attr);
  if(actual !== expected) throw new Error(`${msg}: expected "${expected}", got "${actual}"`);
}

(async()=>{
  const browser = await chromium.launch({ headless: true });
  try{
    const context = await browser.newContext({
      viewport:{ width:390, height:844 },
      isMobile:true,
      hasTouch:true,
      serviceWorkers:'block',
      reducedMotion:'reduce'
    });
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    const errors = [];
    page.on('console', msg => { if(msg.type() === 'error')errors.push(`console: ${msg.text()}`); });
    page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));

    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({
        preset:'todayFirst', minimalMode:false, agendaOptimizer:false, showWeekOnHome:false
      }));
    });

    await page.goto(BASE, { waitUntil:'load' });
    await page.waitForSelector('#open-add');
    const runId = `DetailTest ${Date.now()}`;

    // ═══════════════════════════════════════════════
    // SECTION 1: Build habit schedule tab toggles
    // ═══════════════════════════════════════════════
    await addTestHabit(page, runId, 'keepup');
    await scrollDetailToSchedule(page, 2);

    const paneMap = await page.evaluate(() => Object.fromEntries([
      ['due','#detail-due-row'],
      ['earlyWindow','#detail-early-window'],
      ['delayAllowance','#detail-delay-allowance'],
      ['duration','#detail-duration'],
      ['links','#detail-link-field'],
      ['identity','#detail-type-seg'],
      ['pinned','#detail-pinned']
    ].map(([key,selector]) => [key,document.querySelector(selector)?.closest('.detail-page')?.dataset.detailNav])));
    assert.deepEqual(paneMap, {
      due:'schedule',earlyWindow:'schedule',delayAllowance:'schedule',duration:'effort',
      links:'identity',identity:'identity',pinned:'actions'
    }, 'detail controls are on expected panes');

    const breakableBtn = page.locator('#detail-breakable');
    await breakableBtn.waitFor({ state:'visible' });
    await assertAttr(page, '#detail-breakable', 'aria-pressed', 'false', 'breakable default off');
    assert.equal(await page.locator('#detail-min-chunk-row').isVisible(), false, 'min-chunk hidden by default');
    await breakableBtn.click();
    await assertAttr(page, '#detail-breakable', 'aria-pressed', 'true', 'breakable toggled on');
    assert.equal(await page.locator('#detail-min-chunk-row').isVisible(), true, 'min-chunk visible when breakable');

    await scrollDetailToSchedule(page, 4);
    const trackValBtn = page.locator('#detail-track-value');
    await assertAttr(page, '#detail-track-value', 'aria-pressed', 'false', 'track-value default off');
    await trackValBtn.click();
    await assertAttr(page, '#detail-track-value', 'aria-pressed', 'true', 'track-value on');

    await scrollDetailToSchedule(page, 2);
    const durationField = page.locator('#detail-duration');
    assert.equal(await durationField.inputValue(), '30', 'duration default 30');
    await durationField.click();
    await durationField.fill('');
    await durationField.fill('45');
    await durationField.blur();
    assert.equal(await durationField.inputValue(), '45', 'duration updated to 45');

    await scrollDetailToSchedule(page, 1);
    const earlyField = page.locator('#detail-early-window');
    const delayField = page.locator('#detail-delay-allowance');
    assert.equal(await earlyField.inputValue(), '1', 'early window default 1');
    assert.equal(await delayField.inputValue(), '0', 'delay allowance default 0');
    await earlyField.fill('3');
    await earlyField.blur();
    await delayField.fill('2');
    await delayField.blur();
    assert.equal(await earlyField.inputValue(), '3');
    assert.equal(await delayField.inputValue(), '2');

    await scrollDetailToSchedule(page, 4);
    assert.equal(await page.locator('#detail-timer-row #detail-timer-auto-stop').isVisible(), true, 'session target on timer row');

    // ═══════════════════════════════════════════════
    // SECTION 2: Timer toggle + value-log-sheet
    // ═══════════════════════════════════════════════
    const timerBtn = page.locator('#detail-timer-toggle');
    const timerDisplay = page.locator('#detail-timer-display');
    await timerBtn.click();
    assert.equal((await timerBtn.textContent()).trim(), 'stop session');
    assert.equal(await timerDisplay.isVisible(), true);

    await timerBtn.click();
    await page.locator('#value-log-sheet.open').waitFor({ state:'visible', timeout:3000 });
    assert.equal((await page.locator('#value-log-cancel').textContent()).trim(), 'discard');
    await page.evaluate(() => document.getElementById('value-log-cancel')?.click());
    await page.waitForFunction(() => !document.getElementById('value-log-sheet')?.classList.contains('open'), null, { timeout:3000 });

    // ═══════════════════════════════════════════════
    // SECTION 3: Persistence after save + home breakable slider
    // ═══════════════════════════════════════════════
    await scrollDetailToSchedule(page, 2);
    if((await breakableBtn.getAttribute('aria-pressed')) !== 'true') await breakableBtn.click();
    if((await trackValBtn.getAttribute('aria-pressed')) !== 'true') await trackValBtn.click();
    await page.locator('#detail-save').click();

    await openCardDetail(page, runId);
    await scrollDetailToSchedule(page, 2);
    await assertAttr(page, '#detail-breakable', 'aria-pressed', 'true', 'breakable persisted');
    await assertAttr(page, '#detail-track-value', 'aria-pressed', 'true', 'track-value persisted');
    assert.equal(await page.locator('#detail-duration').inputValue(), '45');
    assert.equal(await page.locator('#detail-early-window').inputValue(), '3');
    assert.equal(await page.locator('#detail-delay-allowance').inputValue(), '2');

    await page.evaluate(() => closeDetail());
    await page.waitForFunction((name) => {
      const cards = [...document.querySelectorAll('#list .ting-card')].filter(el => (el.textContent || '').includes(name));
      return cards.some(c => c.querySelector('.breakable-crown'));
    }, runId, {timeout:10000});
    const homeSlider = await page.evaluate((name) => {
      const cards = [...document.querySelectorAll('#list .ting-card')].filter(el => (el.textContent || '').includes(name));
      return {
        count:cards.length,
        sliders:cards.filter(c => c.querySelector('.breakable-crown')).length,
        trails:cards.filter(c => c.querySelector('.ting-trail')).length
      };
    }, runId);
    assert.ok(homeSlider.count >= 1, 'breakable habit card present on home');
    assert.equal(homeSlider.sliders, 1, `exactly 1 progress slider on first instance: ${JSON.stringify(homeSlider)}`);
    if(homeSlider.count > 1){
      assert.equal(homeSlider.trails, homeSlider.count - homeSlider.sliders, 'later breakable instances keep trail dots');
    }

    // ═══════════════════════════════════════════════
    // SECTION 4: Task schedule tab toggles
    // ═══════════════════════════════════════════════
    const taskName = `${runId} task`;
    const tomorrow = new Date(Date.now() + 86400000);
    await addTestHabit(page, taskName, 'task', { dueDate: dateInput(tomorrow) });
    assert.equal((await page.locator('.detail-page-tab.on').textContent()).trim(), 'summary', 'tasks open on Summary');
    await scrollDetailToSchedule(page, 1);
    assert.equal(await page.locator('#detail-due-row').isVisible(), true, 'due row shown for tasks');
    await scrollDetailToSchedule(page, 4);
    const autoMarkField = page.locator('#detail-auto-mark');
    await autoMarkField.waitFor({ state:'visible' });
    await autoMarkField.fill('30');
    await autoMarkField.blur();
    assert.equal(await autoMarkField.inputValue(), '30');

    await scrollDetailToSchedule(page, 1);
    await page.locator('#detail-due-time').fill('14:30');
    await page.locator('#detail-save').click();
    let stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tings_v2')));
    assert.ok(stored.find(h => h.name === taskName)?.eventTime, 'task with due time has eventTime');

    await openCardDetail(page, taskName);
    await scrollDetailToSchedule(page, 1);
    await page.locator('#detail-due-time').fill('');
    await scrollDetailToSchedule(page, 1);
    await page.locator('#detail-delay-allowance').fill('0');
    await page.locator('#detail-delay-allowance').blur();
    await page.locator('#detail-save').click();
    stored = await page.evaluate(() => JSON.parse(localStorage.getItem('tings_v2')));
    const taskItem = stored.find(h => h.name === taskName);
    assert.ok(!taskItem?.eventTime, 'date-only task has no eventTime');
    assert.ok(taskItem?.hardDue, 'delay allowance 0 infers hardDue');

    // ═══════════════════════════════════════════════
    // SECTION 5: Schedule view seg + chips
    // ═══════════════════════════════════════════════
    await openCardDetail(page, taskName);
    await scrollDetailToSchedule(page, 3);
    const prefSeg = page.locator('#detail-schedule-view-seg [data-schedule-view="preferred"]');
    if(await prefSeg.isVisible()){
      await prefSeg.click();
      assert.equal(await page.locator('#detail-schedule-preferred').isVisible(), true);
      assert.equal(await page.locator('#detail-schedule-allowed').isVisible(), false);
      await page.locator('#detail-schedule-view-seg [data-schedule-view="allowed"]').click();
      assert.equal(await page.locator('#detail-schedule-allowed').isVisible(), true);
      assert.equal(await page.locator('#detail-schedule-preferred').isVisible(), false);
    }
    const chip = page.locator('#detail-weekday-chips .schedule-chip').first();
    const wasOn = (await chip.getAttribute('class'))?.includes('on');
    await chip.click();
    assert.notEqual((await chip.getAttribute('class'))?.includes('on'), wasOn, 'weekday chip toggles');
    await page.evaluate(() => closeDetail());

    // ═══════════════════════════════════════════════
    // SECTION 6 & 7: Touch scroll over timer button
    // ═══════════════════════════════════════════════
    await openCardDetail(page, runId);
    await scrollDetailToSchedule(page, 4);
    const timerBtn2 = page.locator('#detail-timer-toggle');
    await timerBtn2.waitFor({ state:'visible' });
    const timerBox = await timerBtn2.boundingBox();
    assert.ok(timerBox, 'timer button has bounding box');
    assert.equal((await timerBtn2.textContent()).trim(), 'start session');
    await page.evaluate(() => { if(window.stopHabitTimer) stopHabitTimer(true, true); });

    const startY = timerBox.y - 80;
    const endY = timerBox.y + timerBox.height + 80;
    const midX = timerBox.x + timerBox.width / 2;
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: midX, y: startY, radiusX: 10, radiusY: 10, force: 0.5, id: 0 }],
      modifiers: 0, timestamp: Date.now()
    });
    const steps = 8;
    for(let i = 1; i <= steps; i++){
      const t = i / steps;
      await client.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: midX, y: startY + (endY - startY) * t, radiusX: 10, radiusY: 10, force: t, id: 0 }],
        modifiers: 0, timestamp: Date.now()
      });
      await new Promise(r => setTimeout(r, 12));
    }
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchEnd',
      touchPoints: [{ x: midX, y: endY, id: 0 }],
      modifiers: 0, timestamp: Date.now()
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.equal((await timerBtn2.textContent()).trim(), 'start session', 'touch scroll over timer button does not trigger accidental start');

    // ═══════════════════════════════════════════════
    // SECTION 8, 9, 10: Auto mark, time inputs, independent pane scrolling
    // ═══════════════════════════════════════════════
    const buildAutoMark = page.locator('#detail-auto-mark');
    assert.equal(await buildAutoMark.isVisible(), true);
    await buildAutoMark.fill('15');
    await buildAutoMark.blur();

    await scrollDetailToSchedule(page, 3);
    await page.locator('#detail-time-start').fill('09:00');
    await page.locator('#detail-time-end').fill('17:00');
    assert.equal(await page.locator('#detail-time-clear').isVisible(), true);

    await page.setViewportSize({ width:390, height:667 });
    const startEndpoint = page.locator('.time-endpoint[data-field="allowedTimeStart"]');
    const endEndpoint = page.locator('.time-endpoint[data-field="allowedTimeEnd"]');
    await startEndpoint.locator('[data-time-mode="relative"]').click();
    await endEndpoint.locator('[data-time-mode="relative"]').click();
    await startEndpoint.locator('.time-combine').selectOption('later');
    await endEndpoint.locator('.time-combine').selectOption('earlier');

    const preparedScroll = await page.evaluate(() => {
      const sheet = document.querySelector('#detail-sheet .detail-sheet');
      const pager = sheet?.querySelector('.detail-pager');
      const schedule = pager?.querySelector('[data-detail-nav="availability"]');
      const effort = pager?.querySelector('[data-detail-nav="effort"]');
      if(!sheet || !pager || !schedule || !effort)return null;
      effort.scrollTop = 0;
      schedule.scrollTop = schedule.scrollHeight;
      const scheduleTop = schedule.scrollTop;
      scrollDetailToNav('effort','instant');
      return { scheduleTop };
    });
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
    const paneScroll = await page.evaluate(() => {
      const sheet = document.querySelector('#detail-sheet .detail-sheet');
      const pager = sheet?.querySelector('.detail-pager');
      const schedule = pager?.querySelector('[data-detail-nav="availability"]');
      const effort = pager?.querySelector('[data-detail-nav="effort"]');
      if(!sheet || !pager || !schedule || !effort)return null;
      const pagerBox = pager.getBoundingClientRect();
      const effortBox = effort.getBoundingClientRect();
      return {
        sheetTop:sheet.scrollTop,
        sheetOverflow:getComputedStyle(sheet).overflowY,
        scheduleOverflow:getComputedStyle(schedule).overflowY,
        effortTop:effort.scrollTop,
        effortAligned:Math.abs(effortBox.top - pagerBox.top) <= 2
      };
    });
    assert.ok(preparedScroll && preparedScroll.scheduleTop > 0, 'expanded schedule scrolls on compact phone');
    assert.ok(paneScroll && paneScroll.sheetTop === 0 && paneScroll.sheetOverflow === 'hidden', 'detail sheet does not own vertical scroll');
    assert.equal(paneScroll.scheduleOverflow, 'auto');
    assert.ok(paneScroll.effortTop === 0 && paneScroll.effortAligned, 'new pane opens at its top');

    await scrollDetailToSchedule(page, 3);
    const restoredScheduleTop = await page.locator('[data-detail-nav="availability"]').evaluate(el => el.scrollTop);
    assert.equal(restoredScheduleTop, preparedScroll.scheduleTop, 'returning to availability retains its scroll');
    await page.evaluate(() => {
      const schedule = document.querySelector('#detail-sheet .detail-pager [data-detail-nav="availability"]');
      if(schedule)schedule.scrollTop = 0;
    });
    await startEndpoint.locator('[data-time-mode="clock"]').click();
    await endEndpoint.locator('[data-time-mode="clock"]').click();
    await page.setViewportSize({ width:390, height:844 });
    await page.locator('#detail-save').click();
    await page.evaluate(() => closeDetail());

    // ═══════════════════════════════════════════════
    // SECTION 11: Fixed-start UI (save/reopen, options, clear, minimal mode)
    // ═══════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-10-13T08:00:00-04:00'));
    await page.evaluate(h => {
      setMinimalMode(false);
      save([h]);
      openDetail(0);
      scrollDetailToNav('availability','instant');
    }, baseHabit({hid:'class-ui',name:'Class',allowedTimeStart:540,allowedTimeEnd:1020,durationMinutes:60}));
    const kind = page.locator('#detail-time-kind');
    assert.equal(await kind.inputValue(),'window','existing time windows stay flexible');
    await kind.selectOption('fixed');
    assert.equal(await page.locator('#detail-time-end').isVisible(),false,'fixed start needs no end clock');
    await page.locator('#detail-time-start').fill('10:03');
    await page.locator('#detail-save').click();
    let savedFixed = await page.evaluate(()=>load()[0]);
    assert.equal(savedFixed.allowedTimeFixedStart,true);
    assert.equal(savedFixed.allowedTimeStart,603);
    assert.equal(savedFixed.allowedTimeEnd,1020,'mode switch preserves the old end rule');
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('availability','instant');});
    assert.equal(await kind.inputValue(),'fixed','saved mode restores');
    assert.ok(await page.locator('#detail-save').isDisabled(),'reopening the fixed start has no spurious edits');
    await kind.selectOption('window');
    assert.equal(await page.locator('#detail-time-end').inputValue(),'17:00','switching back restores the end clock');
    assert.ok(await page.locator('#detail-time-end').isVisible());
    await kind.selectOption('fixed');
    await page.locator('#detail-options-disclosure > summary').click();
    await page.locator('#detail-habit-option-add').click();
    const row = page.locator('.habit-option-row').first();
    assert.equal(await row.locator('.habit-option-time-kind').inputValue(),'fixed','first option inherits fixed start');
    await row.locator('.habit-option-start').fill('14:07');
    assert.equal(await row.locator('.habit-option-end').isVisible(),false);
    await page.locator('#detail-save').click();
    savedFixed = await page.evaluate(()=>load()[0]);
    assert.equal(savedFixed.scheduleOptions[0].fixedStart,true);
    assert.equal(savedFixed.scheduleOptions[0].start,847);
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('availability','instant');});
    assert.equal(await row.locator('.habit-option-time-kind').inputValue(),'fixed');
    assert.ok(await page.locator('#detail-save').isDisabled(),'saved fixed row has no spurious edits');
    await row.locator('.habit-option-time-kind').selectOption('window');
    assert.ok(await row.locator('.habit-option-end').isVisible(),'each row can restore its flexible window');
    await row.locator('.habit-option-time-kind').selectOption('fixed');
    await page.locator('#detail-time-clear').click();
    assert.equal(await kind.inputValue(),'window');
    assert.equal(await page.evaluate(()=>currentDetailTune().allowedTimeFixedStart),false,'clear removes general fixed restriction');
    assert.equal(await page.evaluate(()=>currentDetailTune().scheduleOptions[0].fixedStart),true,'clear keeps the independent row');
    await page.locator('#detail-save').click();

    await page.evaluate(()=>{openDetail(0);setMinimalMode(true);scrollDetailToNav('availability','instant');$('detail-availability-disclosure').open=true;});
    assert.ok(await kind.isVisible(),'minimal mode supports fixed starts');
    await kind.selectOption('fixed');
    await page.locator('#detail-save').click();
    assert.equal(await page.evaluate(()=>load()[0].allowedTimeFixedStart),false,'blank fixed start is not saved');
    assert.ok(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open') || el.closest('#pane-detail')),'invalid draft remains open');
    await page.locator('#detail-time-start').fill('09:07');
    await page.locator('#detail-save').click();
    savedFixed = await page.evaluate(()=>load()[0]);
    assert.equal(savedFixed.allowedTimeFixedStart,true);
    assert.equal(savedFixed.allowedTimeStart,547);
    await page.evaluate(()=>{
      const h = load()[0];h.allowedTimeEndAnchor = 'maghrib';save([h]);openDetail(0);
    });
    await page.locator('#detail-habit-message').fill('Class session');
    await page.locator('#detail-save').click();
    assert.equal(await page.evaluate(()=>load()[0].name),'Class session','unused saved end rule does not require city setup for a clock start');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.evaluate(()=>{openDetail(0);scrollDetailToNav('availability','instant');$('detail-availability-disclosure').open=true;});
      await page.locator('#detail-time-kind').scrollIntoViewIfNeeded();
      await page.screenshot({path:'test-results/fixed-start-ui.png'});
    }

    assert.deepEqual(errors,[],`unexpected errors: ${errors.join('\n')}`);
    console.log('PASS detail schedule, timer/touch-scroll, pane scrolling, and fixed-start UI');
  }finally{await browser.close();}
})().catch(err=>{
  console.error('TEST FAILED:', err);
  process.exit(1);
});
