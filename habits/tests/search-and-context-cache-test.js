// Search surfaces (busy, weather, filter sheets, bulk edit) reuse clean DOM
// instead of rebuilding per keystroke; Weather, Missed and Open Hours render
// fresh real content synchronously with no skeleton flashes.
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit} = require('./helpers/planner-test-helpers');

async function runEngine(engine){
  const browser = await engine.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));

    const clock = new Date();
    clock.setHours(11,15,0,0);
    const now = clock.getTime();
    const dayMs = 86400000;

    await page.addInitScript(({clockTs})=>{
      window.__testNow = clockTs;
      const RealDate = window.Date;
      window.Date = class extends RealDate {
        constructor(...args){ super(...(args.length ? args : [window.__testNow])); }
        static now(){ return window.__testNow; }
      };
      window.Date.parse = RealDate.parse;
      window.Date.UTC = RealDate.UTC;

      const items = [
        {hid:'h-walk',name:'Morning Walk',emoji:'🚶',type:'keepup',target:1,durationMinutes:30,
          allowedTimeStart:360,allowedTimeEnd:540,topics:['health','outdoors'],locationIds:['park-0'],
          lastLog:clockTs - 2*86400000,logs:[clockTs - 2*86400000],createdAt:clockTs - 20*86400000,priority:1},
        {hid:'h-stretch',name:'Stretch',emoji:'🧘',type:'keepup',target:1,durationMinutes:15,
          allowedTimeStart:360,allowedTimeEnd:540,topics:['health'],locationIds:['home-0'],
          lastLog:clockTs - 2*86400000,logs:[clockTs - 2*86400000],createdAt:clockTs - 20*86400000,priority:1},
        {hid:'h-read',name:'Read Book',emoji:'📚',type:'keepup',target:2,durationMinutes:30,
          topics:['focus'],locationIds:['home-0'],
          lastLog:clockTs - 86400000,logs:[clockTs - 86400000],createdAt:clockTs - 20*86400000,priority:2},
        {hid:'t-groceries',name:'Buy Groceries',emoji:'🛒',type:'task',target:null,durationMinutes:45,
          dueDate:clockTs + 86400000,topics:['errands'],locationIds:['park-0'],
          logs:[],createdAt:clockTs - 5*86400000,priority:2}
      ];
      const locations = [
        {id:'home-0',name:'Home',lat:40.71,lng:-74.0,address:'10 Main St'},
        {id:'park-0',name:'Central Park',lat:40.78,lng:-73.96,address:'Park Ave'}
      ];
      const weatherProfiles = Array.from({length:6},(_,i)=>({
        id:'wp-'+i,name:'Outdoor '+i,
        rules:[{metric:'precipitation_probability',min:null,max:35,hard:false,relative:'low',importance:'medium',boundMode:'absolute'}]
      }));
      const blockedTimes = Array.from({length:6},(_,i)=>({
        label:'Block '+i,days:[],start:60*(i+1),end:60*(i+1)+30
      }));
      localStorage.setItem('tings_v2',JSON.stringify(items));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,minimalMode:false,
        locations,weatherProfiles,blockedTimes,homeCityName:'New York',homeCityCountry:'US',homeCityLat:40.71,homeCityLng:-74.0
      }));
      for(const k of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(k,'done');
    },{clockTs:now});

    // Not "networkidle": a planner worker replaced while it loads the solver
    // leaves a request Playwright never sees finish.
    await page.goto(BASE,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});

    // Seed forecast context for today & tomorrow + render week agenda
    await page.evaluate(()=>{
      const todayBase = dayStart(Date.now());
      const samples = [];
      for(let d = 0; d < 3; d++){
        for(let h = 0; h < 24; h++){
          samples.push({
            ts:todayBase + d*86400000 + h*3600000,
            temperature_2m:18 + d*2 + (h % 6),
            apparent_temperature:17 + d*2 + (h % 6),
            precipitation_probability:h === 15 ? 55 : 10,
            precipitation:h === 15 ? 1.2 : 0,
            wind_speed_10m:12,
            wind_gusts_10m:20,
            uv_index:4,
            weather_code:h === 15 ? 61 : 2
          });
        }
      }
      sortSettings._weatherContext = {
        revision:1,weeklyFetchedAt:Date.now() - 60000,nearFetchedAt:Date.now() - 60000,
        timezone:Intl.DateTimeFormat().resolvedOptions().timeZone,
        samples,
        days:[0,1,2].map(d=>{
          const ts = todayBase + d*86400000;
          return {
            key:dateKey(ts),ts,
            weather_code:d === 0 ? 2 : 0,
            temperature_2m_min:14+d,temperature_2m_max:24+d,
            apparent_temperature_min:13+d,apparent_temperature_max:23+d,
            precipitation_probability_max:d === 0 ? 55 : 10,
            precipitation_sum:d === 0 ? 1.2 : 0,
            wind_speed_10m_max:12,wind_gusts_10m_max:20,uv_index_max:5
          };
        })
      };
      render({__optimizedWeek:buildWeekAgenda(load(),sortSettings,7)});
    });

    // 1. Busy Times manager search reuses rows even on native iOS, and invalidates on dirty edit
    const busyRes = await page.evaluate(async()=>{
      const prevNative = window.TingsNative;
      window.TingsNative = {isNative:true,platform:'ios'};
      document.body.classList.add('native-ios');
      try{
        openBusyManager();
        await new Promise(resolve=>afterSheetEntry('busy-manager-sheet',resolve));
        const list = $('blocked-time-list');
        const original = Array.from(list.children);
        const input = $('busy-manager-search');
        let matchedOne = false;
        for(const q of ['block','block 4','zzz','']){
          input.value = q;
          input.dispatchEvent(new Event('input',{bubbles:true}));
          if(q === 'block 4' && list.childElementCount === 1)matchedOne = true;
        }
        const reused = original.length === 6 && original.every((r,i)=>list.children[i] === r);
        const first = list.firstElementChild;
        const field = first.querySelector('[data-blocked-label]');
        field.value = 'Dirty';
        field.dispatchEvent(new Event('input',{bubbles:true}));
        searchManagerBusyTimes('block');
        const invalidated = list.firstElementChild !== first && list.firstElementChild.querySelector('[data-blocked-label]').value !== 'Dirty';
        closeBusyManager();
        return {matchedOne,reused,invalidated};
      }finally{
        window.TingsNative = prevNative;
        document.body.classList.remove('native-ios');
      }
    });
    assert.deepEqual(busyRes,{matchedOne:true,reused:true,invalidated:true},'busy manager search reuse & invalidation');

    // 2. Weather Profiles manager search reuses cards and invalidates on dirty edit
    const wpRes = await page.evaluate(async()=>{
      openWeatherManager();
      await new Promise(resolve=>afterSheetEntry('weather-manager-sheet',resolve));
      const list = $('weather-profile-list');
      const original = Array.from(list.children);
      const input = $('weather-manager-search');
      let matchedOne = false;
      for(const q of ['outdoor','outdoor 3','zzz','']){
        input.value = q;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        if(q === 'outdoor 3' && list.childElementCount === 1)matchedOne = true;
      }
      const reused = original.length === 6 && original.every((r,i)=>list.children[i] === r);
      const first = list.firstElementChild;
      const field = first.querySelector('[data-weather-profile-name]');
      field.value = 'Dirty';
      field.dispatchEvent(new Event('input',{bubbles:true}));
      searchManagerWeatherProfiles('outdoor');
      const invalidated = list.firstElementChild !== first && list.firstElementChild.querySelector('[data-weather-profile-name]').value !== 'Dirty';
      closeWeatherManager();
      return {matchedOne,reused,invalidated};
    });
    assert.deepEqual(wpRes,{matchedOne:true,reused:true,invalidated:true},'weather manager search reuse & invalidation');

    // 3. Home & Calendar Filter Sheet search filter in-place without full re-renders
    const filterRes = await page.evaluate(async()=>{
      renderHomeTagFilter(load());
      openSheet('home-filter-sheet');
      await new Promise(resolve=>afterSheetEntry('home-filter-sheet',resolve));
      const homeBtns = Array.from($('home-filter-groups').querySelectorAll('.home-filter-option'));
      let homeFilterRebuilds = 0;
      const origHomeFilter = window.renderHomeTagFilter;
      window.renderHomeTagFilter = (...args)=>{ homeFilterRebuilds++; return origHomeFilter(...args); };
      const homeInput = $('home-filter-search');
      homeInput.value = 'health';
      homeInput.dispatchEvent(new Event('input',{bubbles:true}));
      const homeVisible = $('home-filter-groups').querySelectorAll('.home-filter-option').length;
      homeInput.value = 'zzzznotfound';
      homeInput.dispatchEvent(new Event('input',{bubbles:true}));
      const homeEmptyShown = Boolean($('home-filter-groups').querySelector('.home-filter-search-empty'));
      closeSheet('home-filter-sheet');
      const homeClearedOnClose = homeInput.value === '' && homeBtns.every((b,i)=>$('home-filter-groups').querySelectorAll('.home-filter-option')[i] === b);
      window.renderHomeTagFilter = origHomeFilter;

      openCalendarOverview({range:'recent'});
      await new Promise(resolve=>afterSheetEntry('overview-sheet',resolve));
      ensureOverviewFilterSheetReady();
      openSheet('calendar-filter-sheet');
      await new Promise(resolve=>afterSheetEntry('calendar-filter-sheet',resolve));
      const calBtns = Array.from($('calendar-filter-groups').querySelectorAll('.home-filter-option'));
      let overviewRebuilds = 0;
      const origOverview = window.renderOverview;
      window.renderOverview = (...args)=>{ overviewRebuilds++; return origOverview(...args); };
      const calInput = $('calendar-filter-search');
      calInput.value = 'health';
      calInput.dispatchEvent(new Event('input',{bubbles:true}));
      const calVisible = $('calendar-filter-groups').querySelectorAll('.home-filter-option').length;
      closeSheet('calendar-filter-sheet');
      const calClearedOnClose = calInput.value === '' && calBtns.every((b,i)=>$('calendar-filter-groups').querySelectorAll('.home-filter-option')[i] === b);
      window.renderOverview = origOverview;
      closeSheet('overview-sheet');
      return {homeFilterRebuilds,homeVisible,homeEmptyShown,homeClearedOnClose,overviewRebuilds,calVisible,calClearedOnClose};
    });
    assert.equal(filterRes.homeFilterRebuilds,0,'home filter search skips renderHomeTagFilter');
    assert.ok(filterRes.homeVisible > 0 && filterRes.homeEmptyShown && filterRes.homeClearedOnClose,'home filter in-place search');
    assert.equal(filterRes.overviewRebuilds,0,'calendar filter search skips renderOverview');
    assert.ok(filterRes.calVisible > 0 && filterRes.calClearedOnClose,'calendar filter in-place search');

    // 4. Bulk Edit search (#bulk-search & #bulk-settings-search) filter mounted DOM in-place
    const bulkRes = await page.evaluate(async()=>{
      openBulkEditPicker(false);
      await new Promise(resolve=>afterSheetEntry('bulk-edit-sheet',resolve));
      const rows = Array.from($('bulk-rows').children);
      const search = $('bulk-search');
      search.value = 'groceries';
      search.dispatchEvent(new Event('input',{bubbles:true}));
      const visibleItems = $('bulk-rows').children.length;
      search.value = '';
      search.dispatchEvent(new Event('input',{bubbles:true}));
      const itemNodesReused = rows.every((li,i)=>$('bulk-rows').children[i] === li);
      // Select first item and advance to step 2
      $('bulk-rows').querySelector('[data-bulk-check]').click();
      $('bulk-edit-continue').click();
      const opRows = Array.from($('bulk-edit-rows').querySelectorAll('.bulk-op-row'));
      const settingsSearch = $('bulk-settings-search');
      settingsSearch.value = 'priority';
      settingsSearch.dispatchEvent(new Event('input',{bubbles:true}));
      const visibleOps = $('bulk-edit-rows').querySelectorAll('.bulk-op-row').length;
      settingsSearch.value = '';
      settingsSearch.dispatchEvent(new Event('input',{bubbles:true}));
      const opNodesReused = opRows.every((r,i)=>$('bulk-edit-rows').querySelectorAll('.bulk-op-row')[i] === r);
      $('bulk-clear-selection')?.click();
      bulkSelected.clear();
      bulkPending = [];
      closeBulkEditSheet();
      return {visibleItems,itemNodesReused,visibleOps,opNodesReused};
    });
    assert.deepEqual(bulkRes,{visibleItems:1,itemNodesReused:true,visibleOps:1,opNodesReused:true},'bulk edit searches reuse DOM');

    // 5. iOS keyboard dismissal guard on Detail opening from Home search
    const detailIos = await page.evaluate(async()=>{
      const prevNative = window.TingsNative;
      window.TingsNative = {isNative:true,platform:'ios'};
      document.body.classList.add('native-ios');
      try{
        setSearchOpen(true);
        window.__tingsIosKeyboard(300);
        searchQuery = 'walk';
        render();
        let rendersDuringSlide = 0;
        const origRender = window.render;
        window.render = (...args)=>{
          if(isSheetEntering('detail-sheet'))rendersDuringSlide++;
          return origRender(...args);
        };
        openDetail(0,{fromCard:true});
        const inner = getSheetInner('detail-sheet');
        const startH = inner.getBoundingClientRect().height;
        const entering = isSheetEntering('detail-sheet');
        await new Promise(requestAnimationFrame);
        window.__tingsIosKeyboard(0,300);
        await new Promise(resolve=>afterSheetEntry('detail-sheet',resolve));
        window.__tingsIosKeyboardDidHide();
        const endH = inner.getBoundingClientRect().height;
        window.render = origRender;
        closeDetail();
        return {entering,rendersDuringSlide,startH,endH};
      }finally{
        window.TingsNative = prevNative;
        document.body.classList.remove('native-ios');
      }
    });
    assert.ok(detailIos.entering,'detail enters with animation');
    assert.equal(detailIos.rendersDuringSlide,0,'home does not rebuild while detail slides');
    assert.equal(detailIos.startH,detailIos.endH,'detail height stays steady during iOS keyboard dismissal');

    // 6. Weather context renders immediately with no skeleton across open, day-switch, and forecast updates
    const weatherRes = await page.evaluate(async()=>{
      const todayBase = dayStart(Date.now());
      const tomorrowBase = todayBase + 86400000;
      showWeatherContextPage(todayBase);
      const immediateNoBusy = !$('weather-context-content').hasAttribute('aria-busy')
        && Boolean($('weather-context-content').querySelector('.weather-day-body'))
        && Boolean($('weather-overlay-host')?.querySelector('svg.weather-overlay-chart'));
      await new Promise(resolve=>afterSheetEntry('weather-context-sheet',resolve));
      switchWeatherContextDay(dateKey(tomorrowBase));
      const tomorrowKey = $('weather-context-content').querySelector('.free-day-chip.on')?.dataset.weatherDay;
      switchWeatherContextDay(dateKey(todayBase));
      const todayKey = $('weather-context-content').querySelector('.free-day-chip.on')?.dataset.weatherDay;
      closeSheet('weather-context-sheet');
      await new Promise(requestAnimationFrame);

      // Forecast update is immediately visible on next open with zero skeleton
      sortSettings._weatherContext = {...sortSettings._weatherContext,revision:2};
      showWeatherContextPage(todayBase);
      const freshAfterUpdate = !$('weather-context-content').hasAttribute('aria-busy')
        && Boolean($('weather-context-content').querySelector('.weather-day-body'));
      await new Promise(resolve=>afterSheetEntry('weather-context-sheet',resolve));
      closeSheet('weather-context-sheet');
      return {
        immediateNoBusy,
        switchedTomorrow:tomorrowKey === dateKey(tomorrowBase),
        switchedBack:todayKey === dateKey(todayBase),
        freshAfterUpdate
      };
    });
    assert.deepEqual(weatherRes,{immediateNoBusy:true,switchedTomorrow:true,switchedBack:true,freshAfterUpdate:true},
      'weather context renders immediately with no skeleton');

    // 7. Missed sheet renders immediately with no skeleton and updates cleanly after hide
    const missedRes = await page.evaluate(async()=>{
      openSlippedSheet(null,'today');
      const immediateNoBusy = !$('slipped-content').hasAttribute('aria-busy')
        && Boolean($('slipped-content').querySelector('.dropped-panel'));
      await new Promise(resolve=>afterSheetEntry('slipped-sheet',resolve));
      $('slipped-content').querySelector('.dropped-hide').click();
      closeSheet('slipped-sheet');
      await new Promise(requestAnimationFrame);

      openSlippedSheet(null,'today');
      const hiddenFresh = !$('slipped-content').hasAttribute('aria-busy')
        && $('slipped-content').querySelectorAll('.dropped-item.is-hidden').length === 1;
      await new Promise(resolve=>afterSheetEntry('slipped-sheet',resolve));
      closeSheet('slipped-sheet');
      return {immediateNoBusy,hiddenFresh};
    });
    assert.deepEqual(missedRes,{immediateNoBusy:true,hiddenFresh:true},
      'missed sheet renders immediately and reflects hide state');

    // 8. Open Hours renders immediately with no skeleton and starts clean after checker interaction
    const freeRes = await page.evaluate(async()=>{
      const key = todayIso();
      openFreeTimeForDay(key);
      const immediateNoBusy = !$('free-time-content').hasAttribute('aria-busy')
        && Boolean($('free-time-content').querySelector('.free-panel'));
      await new Promise(resolve=>afterSheetEntry('free-time-sheet',resolve));

      const toggle = $('free-time-content').querySelector('.free-fit-toggle');
      if(toggle)toggle.click();
      const expandedBeforeClose = Boolean($('free-time-content').querySelector('.free-fit-checker.is-expanded'));
      closeSheet('free-time-sheet');
      await new Promise(requestAnimationFrame);

      openFreeTimeForDay(key);
      const cleanReopen = !$('free-time-content').hasAttribute('aria-busy')
        && !$('free-time-content').querySelector('.free-fit-checker.is-expanded');
      await new Promise(resolve=>afterSheetEntry('free-time-sheet',resolve));
      closeSheet('free-time-sheet');
      return {immediateNoBusy,expandedBeforeClose,cleanReopen};
    });
    assert.deepEqual(freeRes,{immediateNoBusy:true,expandedBeforeClose:true,cleanReopen:true},
      'open hours renders immediately and resets checker on reopen');

    assert.deepEqual(errors,[]);
    console.log(engine.name(),'all search surface optimizations and Weather/Missed/Open Hours entry checks passed');
  }finally{
    await browser.close();
  }
}

(async()=>{
  for(const engine of [chromium,webkit])await runEngine(engine);
})().catch(e=>{console.error(e);process.exitCode=1;});
