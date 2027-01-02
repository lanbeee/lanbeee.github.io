// Holistic navigation smoothness regression test:
// Verifies storage caching safety, closed-sheet content-visibility containment,
// batched Detail opens, lazy Settings managers, deferred Calendar filter sheet,
// in-place day selection, and Week View column sizing + cleanup.
const assert = require('node:assert/strict');
const { chromium, BASE, baseHabit } = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({
      viewport: { width: 412, height: 892 },
      isMobile: true,
      hasTouch: true,
      serviceWorkers: 'block'
    });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));

    const now = Date.now();
    const items = Array.from({ length: 40 }, (_, i) => baseHabit({
      hid: `nav-${i}`,
      name: `Habit ${i + 1}`,
      type: i % 4 === 0 ? 'task' : 'keepup',
      target: i % 4 === 0 ? null : (i % 7) + 1,
      dueDate: i % 4 === 0 ? now + ((i % 6) + 1) * 86400000 : null,
      topics: i % 2 === 0 ? ['Health'] : ['Work'],
      locationIds: ['loc-home'],
      logs: [{ ts: now - 86400000 }]
    }));
    const settings = {
      localAssistant: true,
      localAssistantProvider: 'needle',
      minimalMode: false,
      agendaOptimizer: false,
      locations: [{ id: 'loc-home', name: 'Home', lat: 40.71, lng: -74.0 }],
      topics: ['Health', 'Work'],
      blockedTimes: [{ id: 'bt-1', label: 'Sleep', start: 1380, end: 420, days: [0, 1, 2, 3, 4, 5, 6] }],
      weatherProfiles: [{ id: 'wp-1', name: 'Dry', rules: { precipitation: 'dry' } }]
    };

    await page.addInitScript(({ items, settings }) => {
      localStorage.setItem('tings_v2', JSON.stringify(items));
      localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
      for (const k of ['tings_coach_install_v2', 'tings_coach_essentials_v2']) localStorage.setItem(k, 'done');
    }, { items, settings });

    await page.goto(BASE, { waitUntil: 'networkidle' });
    await page.locator('#launch-screen').waitFor({ state: 'hidden', timeout: 15000 });

    // 1. Storage cache returns independent clones and invalidates on external localStorage writes
    const cacheCheck = await page.evaluate(() => {
      const a = load();
      a[0].name = 'MUTATED_LOCAL';
      a[0].logs.push({ ts: 123456 });
      const b = load();
      const s1 = loadSortSettings();
      s1.topics.push('MUTATED_TOPIC');
      const s2 = loadSortSettings();
      // External localStorage write must invalidate cache immediately
      const raw = JSON.parse(localStorage.getItem('tings_v2'));
      raw[0].name = 'EXTERNAL_UPDATE';
      localStorage.setItem('tings_v2', JSON.stringify(raw));
      const c = load();
      // Restore original name
      raw[0].name = 'Habit 1';
      localStorage.setItem('tings_v2', JSON.stringify(raw));
      return {
        bName: b[0].name,
        bLogsLen: b[0].logs.length,
        s2Topics: s2.topics,
        cName: c[0].name
      };
    });
    assert.equal(cacheCheck.bName, 'Habit 1', 'load() cache returns independent clones (scalar)');
    assert.equal(cacheCheck.bLogsLen, 1, 'load() cache returns independent clones (nested array)');
    assert.deepEqual(cacheCheck.s2Topics, ['Health', 'Work'], 'loadSortSettings() cache returns independent clones');
    assert.equal(cacheCheck.cName, 'EXTERNAL_UPDATE', 'external localStorage.setItem invalidates load() cache');

    const legacyCacheCheck = await page.evaluate(() => {
      const realNow = Date.now;
      const raw = localStorage.getItem(KEY);
      const eventTime = realNow() + 60_000;
      try {
        localStorage.setItem(KEY, JSON.stringify([
          { hid:'legacy-event', name:'Old event', type:'event', eventTime },
          { hid:'legacy-log', name:'Old log', type:'keepup', target:1, logs:[eventTime] }
        ]));
        Date.now = () => eventTime - 1;
        const before = load().map(h=>h.logs.filter(log=>!isPlanLog(log)).length);
        Date.now = () => eventTime + 1;
        const after = load().map(h=>h.logs.filter(log=>!isPlanLog(log)).length);
        return { before, after };
      } finally {
        Date.now = realNow;
        localStorage.setItem(KEY, raw);
      }
    });
    assert.deepEqual(legacyCacheCheck, {before:[0,0],after:[1,1]},
      'legacy events and timestamp logs age out of the cache without a write');

    const filterCacheCheck = await page.evaluate(() => {
      const raw = localStorage.getItem(KEY);
      const renderFilters = () => {
        renderHomeTagFilter(load());
        renderOverviewFilters(load(),load(),{includeSheet:true});
        return ['home','calendar'].map(prefix=>document.getElementById(`${prefix}-filter-groups`).textContent);
      };
      try {
        const before = renderFilters();
        const changed = raw.replace('"Health"', '"Sports"');
        if(changed === raw || changed.length !== raw.length)throw new Error('Expected a same-length storage change');
        localStorage.setItem(KEY, changed);
        const after = renderFilters();
        return {before:before.map(text=>text.includes('Sports')),after:after.map(text=>text.includes('Sports'))};
      } finally {
        localStorage.setItem(KEY, raw);
        renderFilters();
      }
    });
    assert.deepEqual(filterCacheCheck,{before:[false,false],after:[true,true]},
      'Home and Calendar filter options update for equal-length storage edits');

    // 2. Closed sheets apply layout/style/paint containment without permanent GPU layer promotion; open Detail batches pager sync
    const detailCheck = await page.evaluate(() => {
      const wrap = document.getElementById('detail-sheet');
      const closedContain = getComputedStyle(wrap).contain;
      const closedWillChange = getComputedStyle(wrap.querySelector('.sheet')).willChange;
      const origSync = window.syncWeatherDetailPage;
      let dotSyncs = 0;
      window.syncWeatherDetailPage = function(...args) { dotSyncs++; return origSync.apply(this, args); };
      try {
        openDetail(0);
      } finally {
        window.syncWeatherDetailPage = origSync;
      }
      const openContain = getComputedStyle(wrap).contain;
      closeSheet('detail-sheet');
      const afterCloseContain = getComputedStyle(wrap).contain;
      return { closedContain, closedWillChange, openContain, afterCloseContain, dotSyncs };
    });
    assert.match(detailCheck.closedContain, /paint|content/, 'closed sheet isolates paint via contain');
    assert.equal(detailCheck.closedWillChange, 'auto', 'closed sheet does not permanently hold a GPU will-change layer');
    assert.match(detailCheck.openContain, /layout|content/, 'open sheet keeps layout/style containment');
    assert.match(detailCheck.afterCloseContain, /paint|content/, 'closing sheet restores paint containment');
    assert.ok(detailCheck.dotSyncs <= 2, `openDetail batches updateDetailPagerDots work (got ${detailCheck.dotSyncs})`);

    // 3. Settings defers closed manager DOM, populates on manager open, and skips detail dirty when Detail closed
    const settingsCheck = await page.evaluate(async () => {
      document.getElementById('location-list').innerHTML = '';
      document.getElementById('blocked-time-list').innerHTML = '';
      document.getElementById('weather-profile-list').innerHTML = '';
      const origDirty = window.setDetailDirty;
      let dirtyCalls = 0;
      window.setDetailDirty = function(...args) { dirtyCalls++; return origDirty.apply(this, args); };
      try {
        openSettingsSheet();
        const locSummary = document.getElementById('location-list-summary').textContent;
        const busySummary = document.getElementById('busy-times-summary').textContent;
        const locListWhileClosed = document.getElementById('location-list').childElementCount;
        const busyListWhileClosed = document.getElementById('blocked-time-list').childElementCount;
        openBusyManager();
        await new Promise(resolve=>afterSheetEntry('busy-manager-sheet',resolve));
        const busyListWhenOpen = document.getElementById('blocked-time-list').childElementCount;
        closeBusyManager();
        closeSettingsSheet();
        return { locSummary, busySummary, locListWhileClosed, busyListWhileClosed, busyListWhenOpen, dirtyCalls };
      } finally {
        window.setDetailDirty = origDirty;
      }
    });
    assert.match(settingsCheck.locSummary, /1 saved place/, 'Settings summary updates without building closed manager list');
    assert.match(settingsCheck.busySummary, /1 busy time/, 'Busy summary updates without building closed manager list');
    assert.equal(settingsCheck.locListWhileClosed, 0, 'closed Locations Manager DOM is skipped on Settings open');
    assert.equal(settingsCheck.busyListWhileClosed, 0, 'closed Busy Manager DOM is skipped on Settings open');
    assert.ok(settingsCheck.busyListWhenOpen >= 1, 'opening Busy Manager builds its list');
    assert.equal(settingsCheck.dirtyCalls, 0, 'closing Settings skips setDetailDirty when Detail is closed');

    // 4. Calendar Overview defers filter sheet until opened, and day tap updates selection in-place
    const calCheck = await page.evaluate(async () => {
      openCalendarOverview({ range: 'recent' });
      await new Promise(resolve=>afterSheetEntry('overview-sheet',resolve));
      const origRenderOverview = window.renderOverview;
      let overviewRerenders = 0;
      window.renderOverview = function(...args) { overviewRerenders++; return origRenderOverview.apply(this, args); };
      try {
        const dayBtn = document.querySelector('#overview-calendar [data-log-day]');
        const dayKey = dayBtn.dataset.logDay;
        openDayLogsAfterCalendarGesture(dayKey, { refreshOverview: true });
        const selectedMatch = document.querySelector('#overview-calendar .cal-day.selected')?.dataset.logDay;
        closeDayLogsSheet({ refreshOverview: true });
        return { dayKey, selectedMatch, overviewRerenders };
      } finally {
        window.renderOverview = origRenderOverview;
      }
    });
    assert.equal(calCheck.selectedMatch, calCheck.dayKey, 'tapping a day highlights the selected cell');
    assert.equal(calCheck.overviewRerenders, 0, 'opening/closing Day Logs without edits does not re-render full Overview');

    // Verify Calendar filter sheet builds cleanly on demand
    await page.locator('#overview-filter [data-open-overview-filters]').click();
    await page.waitForSelector('#calendar-filter-sheet.open');
    const calFilterCount = await page.locator('#calendar-filter-groups .home-filter-option').count();
    assert.ok(calFilterCount >= 4, `Calendar filter sheet populates on demand (got ${calFilterCount})`);
    await page.evaluate(() => { closeSheet('calendar-filter-sheet'); closeSheet('overview-sheet'); });

    // 5. Week View sizes board properly despite content-visibility:hidden when closed, and cleans up DOM on close
    const weekCheck = await page.evaluate(async () => {
      openWeekView();
      await new Promise(resolve=>afterSheetEntry('week-sheet',resolve));
      const board = document.querySelector('#week-view-body .wv-board');
      const boardWidth = parseFloat(board?.style.width || '0');
      const colCount = document.querySelectorAll('#week-view-body .wv-col').length;
      return { boardWidth, colCount };
    });
    assert.ok(weekCheck.boardWidth > 300, `Week View sizes board width on open (${weekCheck.boardWidth}px)`);
    assert.ok(weekCheck.colCount >= 7, `Week View renders day columns (${weekCheck.colCount})`);
    await page.evaluate(() => new Promise(resolve => {
      closeSheet('week-sheet');
      afterSheetExit('week-sheet', resolve);
    }));
    await page.waitForTimeout(50);
    const weekAfterClose = await page.evaluate(() => document.getElementById('week-view-body').childElementCount);
    assert.equal(weekAfterClose, 0, 'closing Week View clears transient board DOM');

    // A normal phone feed should keep its real extent throughout a fling.
    // Measure before visiting offscreen rows so the test catches estimates.
    await page.setViewportSize({width:320,height:640});
    await page.evaluate(()=>waitForHomeAgendaRender());
    const feed = await page.evaluate(async()=>{
      const list = $('list');
      render({deferAgenda:true,preserveReadingPosition:false});
      const rows = list.querySelectorAll('.swipe-row');
      const start = list.offsetHeight;
      const step = Math.floor(innerHeight * .75);
      for(let y=0;y<start;y+=step){
        window.scrollTo({top:y,behavior:'instant'});
        await new Promise(requestAnimationFrame);
      }
      return {count:rows.length,start,end:list.offsetHeight,scrolled:scrollY>innerHeight};
    });
    assert.ok(feed.count>=30 && feed.scrolled,'exercise multiple screens of real cards');
    assert.equal(feed.end,feed.start,'scrolling through Home keeps card heights stable');

    // Keyboard values reach everything that uses them, and no card: a card that
    // inherits them is styled again each time the keyboard moves.
    const keyboard = await page.evaluate(()=>{
      const root = document.documentElement, missed = new Set(); let used = 0;
      const was = root.getAttribute('style') || '';
      KEYBOARD_VALUES.forEach((name,i)=>root.style.setProperty(name,`${i + 1}px`));
      const walk = rules=>{ for(const rule of rules){
        if(!rule.selectorText){ if(rule.cssRules)walk(rule.cssRules); continue; }
        const names = KEYBOARD_VALUES.filter(name=>rule.style.cssText.includes(`var(${name}`));
        if(!names.length)continue;
        for(const selector of rule.selectorText.split(/,(?![^(]*\))/)){
          // The same elements in any state: closed, moving, searching, on a wide screen.
          const last = selector.trim().replace(/::\w+/g,'').replace(/^body(\[[^\]]*\]|\.[\w-]+|:is\((?:\[[^\]]*\],?)+\))*/,'body')
            .replace(/\.(open|search-open|sheet-entering|sheet-exiting|detail-ask-on|detail-ask-typing)\b/g,'');
          for(const el of document.querySelectorAll(last))for(const name of names){
            used++;
            if(getComputedStyle(el).getPropertyValue(name).trim() !== root.style.getPropertyValue(name))missed.add(`${last} ${name}`);
          }
        }
      } };
      for(const sheet of document.styleSheets)walk(sheet.cssRules);
      const card = getComputedStyle(document.querySelector('#list .ting-card')).getPropertyValue('--keyboard-viewport-bottom');
      root.setAttribute('style',was);
      return {used,missed:[...missed],card};
    });
    assert.ok(keyboard.used > 60,`rules with a keyboard value are found (${keyboard.used})`);
    assert.deepEqual(keyboard.missed,[],'a keyboard value is missing where it is used: name the element in tokens.css');
    assert.equal(keyboard.card,'','a card does not inherit the keyboard values');

    // A page opens and closes on the compositor, so a busy page cannot stop it.
    const cdp = await page.context().newCDPSession(page);
    const motions = async run=>{
      const events = [];
      const take = e=>events.push(...e.value);
      cdp.on('Tracing.dataCollected',take);
      await cdp.send('Tracing.start',{traceConfig:{includedCategories:['blink.animations']}});
      await run();
      const done = new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve));
      await cdp.send('Tracing.end'); await done; cdp.off('Tracing.dataCollected',take);
      // An id is used again once its animation has ended.
      const all = [], running = new Map();
      for(const e of events){
        if(e.name !== 'Animation')continue;
        const id = e.id2?.local || e.id;
        if(e.ph === 'b'){ running.set(id,{}); all.push(running.get(id)); }
        Object.assign(running.get(id) || {},e.args?.data);
      }
      // A page is first held still off screen; its last entry is the slide.
      return ['class=\'sheet ','pane-list'].map(name=>all.findLast(a=>a.nodeName?.includes(name))?.compositeFailed);
    };
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    for(const [open,id,close] of [[()=>openDetail(1),'detail-sheet',()=>closeDetail()],[()=>document.getElementById('open-add').click(),'add-sheet',()=>closeSheet('add-sheet')]]){
      const opened = await motions(async()=>{ await page.evaluate(open); await page.waitForFunction(id=>document.getElementById(id).matches('.open:not(.sheet-entering)'),id); });
      assert.deepEqual(opened,[0,0],`${id} and the page under it open on the compositor`);
      const closed = await motions(async()=>{
        await page.evaluate(close);
        if(id === 'detail-sheet')assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('#detail-sheet .detail-pager > .detail-page')].map(tab=>tab.matches('.is-active') === (getComputedStyle(tab).contentVisibility === 'visible')).filter(ok=>!ok).length),0,'only the tab on screen is laid out while an item slides away');
        await page.waitForFunction(id=>!document.getElementById(id).matches('.sheet-exiting'),id);
      });
      assert.deepEqual(closed,[0,0],`${id} and the page under it close on the compositor`);
      await page.waitForFunction(()=>!document.body.classList.contains('sheet-leaving'));
    }

    assert.deepEqual(errors, [], `unexpected page errors: ${errors.join('; ')}`);
    console.log('navigation smoothness: cache safety, containment, batched detail, lazy managers, calendar & week ok');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
