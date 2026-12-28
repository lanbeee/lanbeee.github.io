const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
  const browser = await chromium.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:700},isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    // Mid-morning, so every item still fits today.
    await page.clock.setSystemTime(new Date('2026-10-26T10:00:00'));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      if(!localStorage.getItem('tings_app_settings_v2'))localStorage.setItem('tings_app_settings_v2', JSON.stringify({agendaOptimizer:false, preset:'todayFirst', topics:[]}));
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof save === 'function' && typeof renderTodayStats === 'function');
    const settled = ()=>page.waitForFunction(()=>_homeRenderedWeek && !_homeQuickLogBatch && !_optimizerHomeRequestKey && _homeAgendaUpdateStarted == null);
    const home = page.locator('#today-stats');
    const calendar = page.locator('#overview-today-stats');
    const title = host=>host.locator('.today-stats-copy b').textContent();
    const widget = ()=>page.evaluate(()=>{
      const progress = compileNativeWidgetSnapshot(mountedAgendaWeek() || {days:[_todayStatsDay]},load(),sortSettings).days[0].progress;
      return [progress.done,progress.total];
    });

    await page.evaluate(()=>{
      const habit = name=>({hid:name, name, type:'keepup', target:1, durationMinutes:20, lastLog:null, logs:[], createdAt:Date.now() - 86400000});
      save(normalize([habit('Read'),habit('Walk'),habit('Stretch')]));
      render();
    });
    await settled();
    assert.equal(await home.isVisible(), false, 'a new user sees only the agenda');
    await page.evaluate(()=>openCalendarOverview({}));
    await page.waitForSelector('#overview-sheet.open');
    assert.equal(await calendar.isVisible(), false, 'no score before the first completion');

    await page.evaluate(()=>{ logTing(0); refreshOpenViews(); });
    await settled();
    assert.equal(await title(calendar), '1 of 3 done today');
    assert.equal(await calendar.locator('small').textContent(), 'about 40m left');
    if(process.env.SHOT)await page.screenshot({path:`${process.env.SHOT}-calendar.png`});

    const rev = await page.evaluate(()=>[plannerDataRevision(), homePlannerDirtyKey()]);
    await calendar.locator('[data-today-stats-pin]').click();
    assert.equal(await calendar.isVisible(), false, 'pinning moves the card instead of copying it');
    assert.deepEqual(await page.evaluate(()=>[plannerDataRevision(), homePlannerDirtyKey()]), rev, 'pinning never invalidates the plan');
    await page.reload({waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof mountedAgendaWeek === 'function' && mountedAgendaWeek());
    await settled();
    assert.equal(await title(home), '1 of 3 done today', 'the pin survives a reload');
    assert.deepEqual(await widget(), [1,3], 'the card and the native widget agree');
    if(process.env.SHOT){ await page.waitForTimeout(900); await page.screenshot({path:`${process.env.SHOT}-home.png`}); }
    const fit = await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth
      && [...document.querySelectorAll('#today-stats button')].every(el=>{ const r = el.getBoundingClientRect(); return r.height >= 44 && r.right <= innerWidth; }));
    assert.ok(fit, 'card fits at 320px with full-size targets');

    // A tap counts at once, while Home still holds its rows in place.
    await page.locator('.swipe-row[data-hid="Walk"] .pulse-btn').first().click();
    assert.equal(await title(home), '2 of 3 done today');
    assert.ok(await page.evaluate(()=>Boolean(_homeQuickLogBatch)), 'counted before the replan');
    await settled();
    assert.equal(await title(home), '2 of 3 done today', 'the replan keeps the count');

    await page.evaluate(()=>{ setSharedFilter('type','task'); render(); });
    await page.waitForFunction(()=>!document.querySelector('#list .ting-card'));
    assert.equal(await title(home), '2 of 3 done today', 'a filter does not change the day');
    await page.evaluate(()=>{ clearSharedFilters(); render(); });
    await settled();

    // Hiding the last item for today must not leave the day unfinishable.
    await page.evaluate(()=>{ const data = load(); data[2].snoozedUntil = snoozeUntilEndOfDay(); save(data); render(); });
    await settled();
    await page.waitForFunction(()=>/All done/.test(document.getElementById('today-stats').textContent));
    assert.deepEqual(await widget(), [2,2], 'the widget drops hidden work too');
    assert.equal(await home.locator('small').count(), 0);
    if(process.env.SHOT)await page.screenshot({path:`${process.env.SHOT}-done.png`});

    await home.locator('[data-today-stats-open]').click();
    await page.waitForSelector('#day-logs-sheet.open');
    const body = await page.locator('#day-logs-body').textContent();
    assert.ok(/Read/.test(body) && /Walk/.test(body), 'opening the card lists what was done today');
    if(process.env.SHOT){ await page.waitForTimeout(400); await page.screenshot({path:`${process.env.SHOT}-day.png`}); }
    await page.locator('#day-logs-close').click();
    await page.waitForFunction(()=>!document.querySelector('#day-logs-sheet.open'));

    await home.locator('[data-today-stats-pin]').click();
    assert.equal(await home.isVisible(), false, 'one tap takes it off Home');
    await page.evaluate(()=>openSettingsSheet());
    const toggle = page.locator('[data-setting-toggle="showTodayStats"]');
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false', 'Settings follows the pin');
    await toggle.click();
    assert.equal(await page.evaluate(()=>document.getElementById('today-stats').hidden), false, 'Settings can pin it');
    await page.evaluate(()=>{ closeSettingsSheet(); setMinimalMode(true); });
    assert.equal(await home.isVisible(), true, 'a chosen pin stays in minimal mode');
    // Search needs a longer list before it is offered.
    await page.evaluate(()=>{ save(normalize([...load(),...Array.from({length:12},(_,i)=>({hid:`t${i}`, name:`Errand ${i}`, type:'task', durationMinutes:5, dueDate:dayStart(Date.now()), logs:[]}))])); render(); });
    await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length >= 10);
    await settled();
    assert.equal(await title(home), '2 of 14 done today');
    await page.locator('#open-search').click();
    await page.locator('#habit-search').fill('Errand 3');
    await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length === 1);
    assert.equal(await home.isVisible(), false, 'search results come first');
    await page.evaluate(()=>{ closeSearch({clear:true}); render(); });
    await page.waitForFunction(()=>!document.getElementById('today-stats').hidden);

    await page.evaluate(()=>{ save([]); render(); });
    await page.waitForFunction(()=>document.getElementById('today-stats').hidden);
    assert.deepEqual(errors, []);
    console.log('PASS today stats: quiet start, Calendar card, pin, instant count, widget parity, hidden work, settings');
  }finally{
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
