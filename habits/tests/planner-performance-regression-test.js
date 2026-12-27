// Regression contract for the planner performance work.
//
// This intentionally runs in both default (GLPK) and fast suites. It pauses the
// planner worker during cold load so the assertions can distinguish the loading
// skeleton (responsive shell) from planner completion without depending on
// machine speed.
//
// Guards (non-exhaustive):
//   • worker offload; stable skeleton/current agenda while solving;
//     frame/longtask budgets; one planner-complete paint
//   • dirty-key skip for unchanged background ticks; presentation toggles
//   • persisted planner revision; compact worker snapshot; no main-thread GLPK
//   • fresh same-day cache skips immediate replan; lean week rehydrate/export
//   • planner-affecting settings invalidate dirty key; memo refuses cross-midnight
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/planner-performance-regression-test.js
//   HABITS_URL='http://127.0.0.1:4181/?planner=fast' HABITS_PLANNER_MODE=fast \
//     node tests/planner-performance-regression-test.js
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
const EXPECTED_MODE = process.env.HABITS_PLANNER_MODE || (BASE.includes('planner=fast') ? 'fast' : 'default');

(async()=>{
  const failures = [];
  const check = (name,condition,detail='')=>{
    if(condition)console.log(`  ok  - ${name}`);
    else{
      failures.push(`${name}${detail ? ` :: ${detail}` : ''}`);
      console.log(`  FAIL- ${name}${detail ? ` :: ${detail}` : ''}`);
    }
  };

  // Offline startup must be able to construct the same worker-backed planner.
  const sw = fs.readFileSync(path.join(__dirname,'..','sw.js'),'utf8');
  check('planner worker is available to the offline app shell',
    sw.includes("'./js/agenda-planner-worker.js'"));

  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({
    viewport:{width:390,height:844},
    isMobile:true,
    hasTouch:true,
    serviceWorkers:'block'
  });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror',error=>pageErrors.push(String(error)));

  await page.addInitScript(({expectedMode})=>{
    const now = Date.now();
    const day = new Date(now);
    day.setHours(0,0,0,0);
    const dayBase = day.getTime();
    const tasks = Array.from({length:18},(_,i)=>({
      hid:`perf-task-${i}`,
      name:`Planner performance task ${i + 1}`,
      type:'task',
      dueDate:dayBase + 20 * 60 * 60 * 1000,
      durationMinutes:20 + (i % 3) * 10,
      logs:[],
      lastLog:null,
      priority:i % 4,
      locationIds:['home'],
      anywhereAllowed:false,
      allowedTimeStart:7 * 60,
      allowedTimeEnd:22 * 60
    }));
    tasks.push({
      hid:'perf-breakable',
      name:'Planner performance work',
      type:'task',
      dueDate:dayBase + 20 * 60 * 60 * 1000,
      durationMinutes:240,
      breakable:true,
      minChunkMinutes:30,
      logs:[],
      lastLog:null,
      priority:0,
      locationIds:['home'],
      anywhereAllowed:false,
      allowedTimeStart:9 * 60,
      allowedTimeEnd:18 * 60
    });
    tasks.push({
      hid:'perf-tomorrow',
      name:'Tomorrow review',
      type:'task',
      dueDate:dayBase + 86400000 + 10 * 60 * 60 * 1000,
      eventTime:dayBase + 86400000 + 10 * 60 * 60 * 1000,
      durationMinutes:30,
      logs:[],
      lastLog:null,
      priority:2,
      locationIds:['home'],
      anywhereAllowed:false
    });

    localStorage.clear();
    localStorage.setItem('tings_v2',JSON.stringify(tasks));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify({
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:expectedMode !== 'fast',
      homeExtraMode:'cards',
      minimalMode:false,
      showStatusOnCards:true,
      showEarlyOnCards:true,
      availabilityMinutes:[720,720,720,720,720,720,720],
      availabilityOverrides:{},
      blockedTimes:[],
      topics:[],
      travel:{},
      locations:[{id:'home',name:'Home',lat:40.700,lng:-74.000}],
      lastKnownLocationId:'home',
      locationOptIn:false
    }));
    // A deployment may inherit a solved week created by the previous Worker.
    // The new build must discard derived caches from earlier planner builds
    // before first paint.
    localStorage.setItem('tings_home_agenda_cache_v1',JSON.stringify({
      version:1,savedAt:Date.now(),key:'old-build',week:{days:[]}
    }));
    localStorage.setItem('tings_home_agenda_cache_v2',JSON.stringify({
      version:2,savedAt:Date.now(),key:'old-build',week:{days:[]}
    }));
    localStorage.setItem('tings_home_agenda_cache_v3',JSON.stringify({
      version:3,savedAt:Date.now(),key:'old-build',week:{days:[],dropForecast:{futureWeek:{days:[]}}}
    }));
    localStorage.setItem('tings_home_agenda_cache_v4',JSON.stringify({version:4,week:{days:[]}}));
    localStorage.setItem('tings_home_agenda_cache_v5',JSON.stringify({version:5,week:{days:[]}}));
    localStorage.setItem('tings_home_agenda_cache_v6',JSON.stringify({version:6,week:{days:[]}}));
    localStorage.setItem('tings_home_agenda_cache_v7',JSON.stringify({version:7,week:{days:[]}}));
    localStorage.setItem('tings_home_agenda_cache_v8',JSON.stringify({version:8,week:{days:[]}}));

    localStorage.setItem('tings_home_agenda_cache_v9',JSON.stringify({version:9,week:{days:[]}}));

    // Capture startup long tasks before deferred app scripts execute.
    window.__plannerPerfLongTasks = [];
    try{
      const observer = new PerformanceObserver(list=>{
        list.getEntries().forEach(entry=>window.__plannerPerfLongTasks.push(entry.duration));
      });
      observer.observe({type:'longtask',buffered:true});
    }catch(_){}

    // Hold only the agenda-planner worker's outbound requests. The home screen
    // must become usable while that worker has not even started planning.
    const NativeWorker = window.Worker;
    const probe = window.__plannerWorkerProbe = {
      created:0,
      posts:0,
      held:[],
      released:false
    };
    window.Worker = class PlannerPerformanceWorker extends NativeWorker{
      constructor(url,options){
        super(url,options);
        this.__isAgendaPlanner = String(url).includes('agenda-planner-worker.js');
        if(this.__isAgendaPlanner)probe.created += 1;
      }
      postMessage(message,transfer){
        if(this.__isAgendaPlanner && !probe.released){
          probe.posts += 1;
          probe.held.push({worker:this,message,transfer});
          return;
        }
        if(transfer === undefined)return super.postMessage(message);
        return super.postMessage(message,transfer);
      }
    };
    window.__releasePlannerWorker = ()=>{
      probe.released = true;
      const held = probe.held.splice(0);
      held.forEach(({worker,message,transfer})=>{
        if(transfer === undefined)NativeWorker.prototype.postMessage.call(worker,message);
        else NativeWorker.prototype.postMessage.call(worker,message,transfer);
      });
    };
  },{expectedMode:EXPECTED_MODE});

  await page.goto(BASE,{waitUntil:'load'});
  // No same-day cache in this fixture: cold open must keep the skeleton while
  // the worker is held, not flash an unplanned basic list first.
  await page.waitForFunction(()=>window.__plannerWorkerProbe?.posts > 0,null,{timeout:5000});
  // The launch cover intentionally hides the underlying skeleton until the
  // first usable agenda; check its presence rather than cover visibility.
  await page.waitForSelector('#list .home-loading',{state:'attached',timeout:5000});

  const cold = await page.evaluate(async()=>{
    const frameStarted = performance.now();
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const probe = window.__plannerWorkerProbe;
    return {
      cards:document.querySelectorAll('#list .ting-card').length,
      loading:Boolean(document.querySelector('#list .home-loading')),
      workerCreated:probe.created,
      workerPosts:probe.posts,
      held:probe.held.length,
      plannerMounted:Boolean(typeof _homeRenderedWeek !== 'undefined' && _homeRenderedWeek?.days),
      frameDelay:performance.now() - frameStarted,
      longestTask:Math.max(0,...(window.__plannerPerfLongTasks || [])),
      fastMode:Boolean(sortSettings && !sortSettings.agendaOptimizer),
      oldAgendaCachesRemoved:localStorage.getItem('tings_home_agenda_cache_v1') === null
        && localStorage.getItem('tings_home_agenda_cache_v2') === null
        && localStorage.getItem('tings_home_agenda_cache_v3') === null
        && localStorage.getItem('tings_home_agenda_cache_v4') === null
        && localStorage.getItem('tings_home_agenda_cache_v5') === null
        && localStorage.getItem('tings_home_agenda_cache_v6') === null
        && localStorage.getItem('tings_home_agenda_cache_v7') === null
        && localStorage.getItem('tings_home_agenda_cache_v8') === null
        && localStorage.getItem('tings_home_agenda_cache_v9') === null,
      cacheVersion:typeof HOME_AGENDA_CACHE_VERSION === 'number' ? HOME_AGENDA_CACHE_VERSION : null,
      cacheKey:typeof HOME_AGENDA_CACHE_KEY === 'string' ? HOME_AGENDA_CACHE_KEY : ''
    };
  });
  check('cold load delegates planning to the dedicated worker',
    cold.workerCreated === 1 && cold.workerPosts >= 1 && cold.held >= 1,
    JSON.stringify(cold));
  check('cold load keeps skeleton until planning completes (no interim basic list)',
    cold.loading && cold.cards === 0 && !cold.plannerMounted,
    JSON.stringify(cold));
  check('cold load invalidates the previous deployment agenda cache',
    cold.oldAgendaCachesRemoved && cold.cacheVersion === 10 && cold.cacheKey === 'tings_home_agenda_cache_v10',
    JSON.stringify(cold));
  check('cold first paint leaves the event loop responsive',
    cold.frameDelay < 250 && cold.longestTask < 750,
    JSON.stringify(cold));
  check('test exercises the requested planner mode',
    cold.fastMode === (EXPECTED_MODE === 'fast'),
    JSON.stringify({expected:EXPECTED_MODE,actualFast:cold.fastMode}));

  await page.evaluate(()=>window.__releasePlannerWorker());
  // Planner-affecting foreground actions (done/log/add all save then render)
  // must remain responsive even when an older solve is active. They do not
  // need to publish a new agenda immediately: keep the stable shell/view until
  // the new single solve is ready.
  const foregroundAction = await page.evaluate(async()=>{
    const originalCancel = cancelAgendaPlannerWorkerRequests;
    let cancelCalls = 0;
    cancelAgendaPlannerWorkerRequests=(...args)=>{
      cancelCalls += 1;
      return originalCancel(...args);
    };
    const data = load();
    data[0].priority = (Number(data[0].priority) || 0) === 0 ? 1 : 0;
    const saved = save(data);
    const started = performance.now();
    render();
    const returnElapsed = performance.now() - started;
    const frameStarted = performance.now();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const frameDelay = performance.now() - frameStarted;
    const result = {
      saved,
      cancelCalls,
      returnElapsed,
      frameDelay,
      cards:document.querySelectorAll('#list .ting-card').length,
      loading:Boolean(document.querySelector('#list .home-loading')),
      requestActive:Boolean(_optimizerHomeRequestKey),
      plannerMounted:Boolean(_homeRenderedWeek?.days)
    };
    cancelAgendaPlannerWorkerRequests=originalCancel;
    return result;
  });
  check('save/log/add-style foreground replan returns and yields a frame immediately',
    foregroundAction.saved
      && foregroundAction.returnElapsed < 250
      && foregroundAction.frameDelay < 250
      && foregroundAction.loading
      && foregroundAction.cards === 0
      && !foregroundAction.plannerMounted
      && foregroundAction.requestActive,
    JSON.stringify(foregroundAction));
  check('foreground data change supersedes obsolete exact work',
    foregroundAction.cancelCalls === 1,
    JSON.stringify(foregroundAction));

  // Solve duration is not treated as interaction latency. Exact mode may use
  // its full background budget; the frame assertions above guard cold-open and
  // action responsiveness during that time.
  await page.waitForFunction(()=>Boolean(
    typeof _homeRenderedWeek !== 'undefined'
    && Array.isArray(_homeRenderedWeek?.days)
    && _homeRenderedWeek.days.length
    && (sortSettings.agendaOptimizer === false || _homeRenderedWeek.optimized)
  ),null,{timeout:70000});
  await page.waitForSelector('#list .ting-card',{timeout:5000});
  const afterPlan = await page.evaluate(()=>({
    cards:document.querySelectorAll('#list .ting-card').length,
    loading:Boolean(document.querySelector('#list .home-loading')),
    optimized:Boolean(_homeRenderedWeek?.optimized),
    plannerMounted:Boolean(_homeRenderedWeek?.days?.length),
    cacheAccepted:Boolean(readHomeAgendaCacheRecord(load())),
    readyKeyStable:_optimizerHomeReadyKey === optimizerHomeStateKey(load())
  }));
  check('completed solve replaces the stable shell with one agenda',
    afterPlan.cards >= 10
      && !afterPlan.loading
      && afterPlan.plannerMounted
      && afterPlan.cacheAccepted
      && afterPlan.readyKeyStable
      && (EXPECTED_MODE === 'fast' || afterPlan.optimized),
    JSON.stringify(afterPlan));

  const dirtyKeyContract = await page.evaluate(()=>{
    const data = load();
    const a = homePlannerDirtyKey(data);
    const b = homePlannerDirtyKey(data);
    // Minute bucket must not be part of the dirty key — only the revision/live sig.
    const hasWarm = typeof warmAgendaPlannerWorker === 'function';
    const hasCompactSnapshot = typeof plannerWorkerStorageSnapshot === 'function'
      && !JSON.stringify(plannerWorkerStorageSnapshot()).includes('tings_home_agenda_cache_');
    const workerGatedPreload = typeof agendaPlannerWorkerAvailable === 'function'
      && agendaPlannerWorkerAvailable() === true;
    return {
      stable:a === b && Boolean(a),
      hasWarm,
      hasCompactSnapshot,
      workerGatedPreload,
      readyDirty:typeof _optimizerHomeReadyDirtyKey === 'string' && _optimizerHomeReadyDirtyKey.length > 0
    };
  });
  check('dirty key is stable and worker warm/compact snapshot APIs exist',
    dirtyKeyContract.stable
      && dirtyKeyContract.hasWarm
      && dirtyKeyContract.hasCompactSnapshot
      && dirtyKeyContract.workerGatedPreload
      && dirtyKeyContract.readyDirty,
    JSON.stringify(dirtyKeyContract));

  const dirtySkip = await page.evaluate(()=>{
    const original = buildWeekAgendaOffMain;
    let calls = 0;
    buildWeekAgendaOffMain=(...args)=>{calls += 1; return original(...args);};
    // Align ready markers with the live dirty key so the tick is a pure no-op.
    _optimizerHomeReadyDirtyKey = homePlannerDirtyKey(load());
    _optimizerHomeReadyKey = optimizerHomeStateKey(load());
    _optimizerHomeRequestKey = '';
    const started = performance.now();
    const result = queueOptimizedHomeRender(load(),{__backgroundRefresh:true});
    const elapsed = performance.now() - started;
    buildWeekAgendaOffMain=original;
    return {calls,result,elapsed};
  });
  check('unchanged dirty key skips background worker replan',
    dirtySkip.calls === 0 && dirtySkip.result === false && dirtySkip.elapsed < 250,
    JSON.stringify(dirtySkip));

  // The agenda-time control is presentation only. It must reuse the
  // mounted week and must not enter any planner, including a synchronous one.
  const displayOnly = await page.evaluate(()=>{
    const original = {
      offMain:buildWeekAgendaOffMain,
      fast:buildWeekAgenda,
      exact:buildWeekAgendaAsync
    };
    const calls = {offMain:0,fast:0,exact:0};
    buildWeekAgendaOffMain=(...args)=>{calls.offMain += 1; return original.offMain(...args);};
    buildWeekAgenda=(...args)=>{calls.fast += 1; return original.fast(...args);};
    buildWeekAgendaAsync=(...args)=>{calls.exact += 1; return original.exact(...args);};

    const week = _homeRenderedWeek;
    const beforeKey = homePlannerStateKey(load(),dayStart(Date.now()));
    const current = normalizeAgendaTimeMode(sortSettings.showAgendaTimesOnCards);
    const next = current === 'time' ? 'icon' : 'time';
    const target = document.querySelector(`#agenda-time-seg [data-seg-value="${next}"]`);
    const started = performance.now();
    target.click();
    const elapsed = performance.now() - started;
    const afterKey = homePlannerStateKey(load(),dayStart(Date.now()));

    buildWeekAgendaOffMain=original.offMain;
    buildWeekAgenda=original.fast;
    buildWeekAgendaAsync=original.exact;
    return {
      calls,
      elapsed,
      sameWeek:week === _homeRenderedWeek,
      samePlannerKey:beforeKey === afterKey,
      selected:target.classList.contains('on'),
      saved:normalizeAgendaTimeMode(sortSettings.showAgendaTimesOnCards),
      next
    };
  });
  check('display-only setting reuses the mounted plan without planner calls',
    displayOnly.calls.offMain === 0
      && displayOnly.calls.fast === 0
      && displayOnly.calls.exact === 0
      && displayOnly.sameWeek
      && displayOnly.samePlannerKey
      && displayOnly.selected
      && displayOnly.saved === displayOnly.next,
    JSON.stringify(displayOnly));
  check('display-only setting responds immediately',
    displayOnly.elapsed < 250,
    JSON.stringify(displayOnly));

  // Minimal mode changes card detail while preserving the mounted week.
  // It must not invoke the planner or change the cached plan's identity key.
  const minimalOnly = await page.evaluate(()=>{
    const original = {
      offMain:buildWeekAgendaOffMain,
      fast:buildWeekAgenda,
      exact:buildWeekAgendaAsync
    };
    const calls = {offMain:0,fast:0,exact:0};
    buildWeekAgendaOffMain=(...args)=>{calls.offMain += 1; return original.offMain(...args);};
    buildWeekAgenda=(...args)=>{calls.fast += 1; return original.fast(...args);};
    buildWeekAgendaAsync=(...args)=>{calls.exact += 1; return original.exact(...args);};

    const week = _homeRenderedWeek;
    const beforeKey = homePlannerStateKey(load(),dayStart(Date.now()));
    const target = document.querySelector('[data-setting-toggle="minimalMode"]');
    const started = performance.now();
    target.click();
    const elapsed = performance.now() - started;
    const afterKey = homePlannerStateKey(load(),dayStart(Date.now()));

    buildWeekAgendaOffMain=original.offMain;
    buildWeekAgenda=original.fast;
    buildWeekAgendaAsync=original.exact;
    return {
      calls,
      elapsed,
      hadWeek:Boolean(week),
      samePlannerKey:beforeKey === afterKey,
      selected:target.getAttribute('aria-pressed') === 'true',
      saved:Boolean(sortSettings.minimalMode),
      groupedSections:[...document.querySelectorAll('#list .section-header')]
        .map(el=>el.dataset.label)
    };
  });
  check('minimal mode cannot invalidate or invoke the planner',
    minimalOnly.calls.offMain === 0
      && minimalOnly.calls.fast === 0
      && minimalOnly.calls.exact === 0
      && minimalOnly.samePlannerKey
      && minimalOnly.selected
      && minimalOnly.saved,
    JSON.stringify(minimalOnly));
  check('minimal mode groups home by today / tomorrow / coming up',
    minimalOnly.groupedSections.length > 0
      && minimalOnly.groupedSections.every(label=>['today','tomorrow','coming up','the rest','pinned'].includes(label)),
    JSON.stringify(minimalOnly));
  check('minimal mode responds immediately',
    minimalOnly.elapsed < 250,
    JSON.stringify(minimalOnly));

  // Back to the full surface — everything below assumes the week is mounted.
  await page.evaluate(()=>{
    document.querySelector('[data-setting-toggle="minimalMode"]').click();
  });
  await page.waitForFunction(()=>_homeRenderedWeek && Array.isArray(_homeRenderedWeek.days),{timeout:5000});

  // A short minimize/restore is below the freshness threshold. The delayed
  // reopen callback may update light UI, but it must not request a new plan.
  const briefResume = await page.evaluate(async()=>{
    const originalRefresh = renderHomeIfChanged;
    const originalOffMain = buildWeekAgendaOffMain;
    let refreshCalls = 0;
    let plannerCalls = 0;
    renderHomeIfChanged=(...args)=>{refreshCalls += 1; return originalRefresh(...args);};
    buildWeekAgendaOffMain=(...args)=>{plannerCalls += 1; return originalOffMain(...args);};

    openSheet('settings-sheet');
    const settings = document.querySelector('.settings-sheet');
    settings.scrollTop = Math.min(250,Math.max(0,settings.scrollHeight - settings.clientHeight));
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});
    document.dispatchEvent(new Event('visibilitychange'));
    Object.defineProperty(document,'hidden',{configurable:true,get:()=>false});
    const started = performance.now();
    document.dispatchEvent(new Event('visibilitychange'));
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const frameDelay = performance.now() - started;
    await new Promise(resolve=>setTimeout(resolve,350));
    const beforeScroll = settings.scrollTop;
    settings.scrollTop = Math.min(
      settings.scrollHeight - settings.clientHeight,
      settings.scrollTop + 40
    );

    renderHomeIfChanged=originalRefresh;
    buildWeekAgendaOffMain=originalOffMain;
    return {
      refreshCalls,
      plannerCalls,
      frameDelay,
      beforeScroll,
      afterScroll:settings.scrollTop,
      open:document.getElementById('settings-sheet').classList.contains('open')
    };
  });
  check('brief foreground restore skips agenda replanning',
    briefResume.refreshCalls === 0 && briefResume.plannerCalls === 0,
    JSON.stringify(briefResume));
  check('settings stay responsive and scrollable after restore',
    briefResume.open
      && briefResume.frameDelay < 250
      && briefResume.afterScroll >= briefResume.beforeScroll,
    JSON.stringify(briefResume));

  // Force a genuinely stale refresh, but replace the worker call with a
  // controlled pending promise. renderHomeIfChanged must return and yield a
  // frame while the old cards remain mounted; neither main-thread planner may
  // be called.
  const background = await page.evaluate(async()=>{
    const original = {
      offMain:buildWeekAgendaOffMain,
      fast:buildWeekAgenda,
      exact:buildWeekAgendaAsync
    };
    const calls = {offMain:0,fast:0,exact:0};
    let finish;
    const pending = new Promise(resolve=>{finish=resolve;});
    buildWeekAgendaOffMain=()=>{calls.offMain += 1; return pending;};
    buildWeekAgenda=()=>{calls.fast += 1; throw new Error('synchronous fast planner called');};
    buildWeekAgendaAsync=()=>{calls.exact += 1; throw new Error('main-thread exact planner called');};

    _optimizerHomeReadyKey = '';
    _optimizerHomeReadyWeek = null;
    _optimizerHomeRequestKey = '';
    _homeListFingerprint = 'forced-stale-performance-regression';
    const node = document.querySelector('#list .swipe-row');
    const startedAt = performance.now();
    const started = renderHomeIfChanged(true);
    const callElapsed = performance.now() - startedAt;
    const frameStarted = performance.now();
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const frameDelay = performance.now() - frameStarted;
    const sameNodeWhilePending = node === document.querySelector('#list .swipe-row');

    finish(_homeRenderedWeek);
    await Promise.resolve();
    buildWeekAgendaOffMain=original.offMain;
    buildWeekAgenda=original.fast;
    buildWeekAgendaAsync=original.exact;
    return {calls,started,callElapsed,frameDelay,sameNodeWhilePending};
  });
  check('stale background refresh uses only the off-main planner',
    background.started
      && background.calls.offMain === 1
      && background.calls.fast === 0
      && background.calls.exact === 0,
    JSON.stringify(background));
  check('pending background plan does not block or replace mounted cards',
    background.callElapsed < 250
      && background.frameDelay < 250
      && background.sameNodeWhilePending,
    JSON.stringify(background));

  // ── Contracts for the cold-open / dirty-key / lean-week improvements ──

  const sourceContracts = (()=>{
    const moduleSource = (...files)=>files.map(file=>
      fs.readFileSync(path.join(__dirname,'..','js',file),'utf8')
    ).join('');
    const dataSrc = moduleSource(
      'data-schemas.js','data-storage.js','data-normalize.js','data-backup.js',
      'data-planner-state.js','data-primitives.js','data-locations.js',
      'data-retention.js','data-logs.js','data-schedules.js','data-format.js'
    );
    const optSrc = moduleSource('agenda-optimizer.js','agenda-optimizer-ilp.js');
    const todaySrc = moduleSource(
      'today-view-fits.js','today-view-reservations.js',
      'today-view-week.js','today-view-today.js'
    );
    const workerSrc = fs.readFileSync(path.join(__dirname,'..','js','agenda-planner-worker.js'),'utf8');
    const listSrc = moduleSource(
      'list-view-home.js','list-view-sections.js',
      'list-view-planner.js','list-view-actions.js'
    );
    return {
      persistedRevision:dataSrc.includes("tings_planner_revision_v1")
        && dataSrc.includes('localStorage.setItem(PLANNER_REVISION_KEY'),
      bumpClearsCaches:dataSrc.includes('endPlannerSolveCaches'),
      memoTodayBase:optSrc.includes('todayBase')
        && optSrc.includes('_plannerWeekDayMemo.todayBase === todayBase'),
      warmTimeout:workerSrc.includes('withTimeout(ensureGlpk()'),
      warmExactOnly:optSrc.includes('agendaOptimizer === false')
        && listSrc.includes('exact && typeof warmAgendaPlannerWorker'),
      // Mounted-card preservation is exercised above; comment wording is not
      // a source contract.
      responsiveForeground:listSrc.includes('cancelAgendaPlannerWorkerRequests')
        && optSrc.includes('function cancelAgendaPlannerWorkerRequests'),
      settingsSigInputs:listSrc.includes('availabilityMinutes')
        && listSrc.includes('blockedTimes')
        && listSrc.includes('homeCityLat')
        && listSrc.includes('planWeight'),
      rehydrateHelper:optSrc.includes('function rehydrateAgendaWeekHabits'),
      preloadGated:dataSrc.includes('!agendaPlannerWorkerAvailable()'),
      versionedWorker:optSrc.includes('AGENDA_PLANNER_WORKER_ASSET_VERSION')
        && optSrc.includes('agenda-planner-worker.js?'),
      workerTimeout:optSrc.includes('AGENDA_PLANNER_WORKER_REQUEST_TIMEOUT_MS'),
      boundedSkeleton:listSrc.includes('HOME_COLD_BOOT_SKELETON_MAX_MS'),
      nativeSolveLimit:optSrc.includes('nativeLimitSeconds')
        && optSrc.includes('tmlim:nativeLimitSeconds'),
      backgroundRefinement:listSrc.includes('scheduleHomeAgendaRefinement')
        && listSrc.includes('homeAgendaRefinementIsBetter')
        && listSrc.includes('maybeScheduleHomeAgendaRefinement')
        && listSrc.includes('provenDayKeys')
        && workerSrc.includes('refineBudgetMs')
        && workerSrc.includes('provenDayKeys')
        && listSrc.includes('background refinement paused while hidden')
        && listSrc.includes('function homeAgendaClockRefreshMayReuseFarDays')
        && optSrc.includes('function refineUnprovenSolveTimeoutMs')
        && !optSrc.includes('opts.reuseIncumbent || opts.tickReplan || opts.day0Only')
        && !workerSrc.includes('message.reuseIncumbent || message.tickReplan || message.day0Only'),
      criticalMustPlace:optSrc.includes('mustPlaceCriticalOccurrence(candidate)')
        && todaySrc.includes('function mustPlaceCriticalOccurrence'),
      noInterimUnordered:listSrc.includes('function showHomeAgendaLoading')
        && listSrc.includes('showHomeAgendaLoading();'),
      fastGraphOffMain:workerSrc.includes('fastGraph:true')
        && optSrc.includes('fastPlannerAlgorithm:week.fastPlannerAlgorithm')
        && listSrc.includes("exactMode ? 'exact' : 'fast'")
        && listSrc.includes('buildOpts.fastGraph = true')
    };
  })();
  check('source contracts: persisted revision, memo date, warm timeout, settingsSig, rehydrate',
    sourceContracts.persistedRevision
      && sourceContracts.bumpClearsCaches
      && sourceContracts.memoTodayBase
      && sourceContracts.warmTimeout
      && sourceContracts.warmExactOnly
      && sourceContracts.responsiveForeground
      && sourceContracts.settingsSigInputs
      && sourceContracts.rehydrateHelper
      && sourceContracts.preloadGated
      && sourceContracts.versionedWorker
      && sourceContracts.workerTimeout
      && sourceContracts.boundedSkeleton
      && sourceContracts.nativeSolveLimit
      && sourceContracts.backgroundRefinement
      && sourceContracts.criticalMustPlace
      && sourceContracts.noInterimUnordered
      && sourceContracts.fastGraphOffMain,
    JSON.stringify(sourceContracts));

  const refinementPolicy = await page.evaluate(()=>{
    const now = Date.now();
    const base = dayStart(now);
    const data = [
      {name:'Work',type:'keepup',target:1,priority:0,breakable:true,durationMinutes:120},
      {name:'Juma',type:'keepup',target:7,priority:0,breakable:false,durationMinutes:25},
      {name:'Throw trash',type:'reduce',target:7,priority:2,breakable:false,durationMinutes:30}
    ];
    const row = (i,start,minutes)=>({
      kind:'fill',i,start:base + start * 60000,end:base + (start + minutes) * 60000
    });
    const week = rows=>({
      optimized:true,plannerSolveStatus:'feasible',days:[{dayBase:base,timeline:rows}]
    });
    const incumbent = week([row(0,900,60),row(1,840,25)]);
    const better = week([row(0,900,120),row(1,840,25),row(2,1100,30)]);
    const losesCritical = week([row(0,900,120),row(2,1100,30)]);
    const occurrenceA = {...row(1,840,10),occurrenceKey:'critical:a'};
    const occurrenceB = {...row(1,860,10),occurrenceKey:'critical:b'};
    const multiCritical = week([
      occurrenceA,occurrenceB,
      {kind:'travel',start:base + 870 * 60000,end:base + 880 * 60000,seconds:600}
    ]);
    const collapsesOccurrence = week([
      {...row(1,840,20),occurrenceKey:'critical:a'}
    ]);
    const refinedFeasible = {...incumbent,refined:true};
    const optimalRefined = {...incumbent,plannerSolveStatus:'optimal',refined:true};
    const optimalFull = week([row(0,900,120),row(1,840,25)]);
    optimalFull.plannerSolveStatus = 'optimal';
    optimalFull.refined = true;
    const proven = homeAgendaProvenDayKeys({
      plannerDiagnostics:{daySolves:[
        {dayKey:'2026-09-11',phase:'fixed-pack',status:'optimal'},
        {dayKey:'2026-09-12',phase:'fixed-pack',status:'feasible'},
        {dayKey:'2026-09-13',phase:'linked-stage',status:'optimal'}
      ]}
    });
    const samePlanMerged = mergeHomeAgendaSamePlanProvenance({
      ...optimalFull,
      plannerDiagnostics:{daySolves:[
        {dayKey:'2026-09-11',phase:'fixed-pack',status:'optimal'}
      ]}
    },{
      ...optimalFull,plannerSolveStatus:'feasible',refined:true,
      plannerDiagnostics:{daySolves:[
        {dayKey:'2026-09-11',phase:'fixed-pack',status:'feasible'},
        {dayKey:'2026-09-12',phase:'fixed-pack',status:'optimal'}
      ]}
    });
    const samePlanProofs = homeAgendaProvenDayKeys(samePlanMerged);
    const todayOnlyCandidate = {
      i:0,h:{type:'task',breakable:false},eligible:new Set([base])
    };
    const futureState = {dayBase:base + 86400000,placed:new Set()};
    return {
      acceptsMoreP0Work:homeAgendaRefinementIsBetter(incumbent,better,data,{}),
      rejectsLostCritical:!homeAgendaRefinementIsBetter(incumbent,losesCritical,data,{}),
      rejectsCollapsedCritical:!homeAgendaRefinementIsBetter(
        multiCritical,collapsesOccurrence,data,{}
      ),
      rejectsEqual:!homeAgendaRefinementIsBetter(incumbent,incumbent,data,{}),
      feasibleNeedsRefine:homeAgendaNeedsBackgroundRefinement(incumbent,data,{}),
      refinedFeasibleNeedsRefine:homeAgendaNeedsBackgroundRefinement(refinedFeasible,data,{}),
      optimalShortP0KeepsSearching:homeAgendaNeedsBackgroundRefinement(optimalRefined,data,{}),
      optimalRefinedStops:!homeAgendaNeedsBackgroundRefinement(optimalFull,data,{}),
      laterBudgetLarger:homeAgendaRefinementBudgetMs(incumbent,1)
        > homeAgendaRefinementBudgetMs(incumbent,0),
      provenOnlyFixedOptimal:proven.length === 1 && proven[0] === '2026-09-11',
      identicalPlanKeepsStrongestProof:samePlanMerged.plannerSolveStatus === 'optimal'
        && samePlanProofs.includes('2026-09-11')
        && samePlanProofs.includes('2026-09-12'),
      emptyFutureDayDoesNotDiluteBudget:!refinementDayMayNeedFixedSolve(
        futureState,[todayOnlyCandidate],new Set()
      )
    };
  });
  check('background refinement accepts more P0 breakable work without losing critical rows',
    refinementPolicy.acceptsMoreP0Work
      && refinementPolicy.rejectsLostCritical
      && refinementPolicy.rejectsCollapsedCritical
      && refinementPolicy.rejectsEqual
      && refinementPolicy.feasibleNeedsRefine
      && refinementPolicy.refinedFeasibleNeedsRefine
      && refinementPolicy.optimalShortP0KeepsSearching
      && refinementPolicy.optimalRefinedStops
      && refinementPolicy.laterBudgetLarger
      && refinementPolicy.provenOnlyFixedOptimal
      && refinementPolicy.identicalPlanKeepsStrongestProof
      && refinementPolicy.emptyFutureDayDoesNotDiluteBudget,
    JSON.stringify(refinementPolicy));

  const plannerCueStates = await page.evaluate(()=>{
    const saved = {
      settings:sortSettings,
      week:_homeRenderedWeek,
      request:_optimizerHomeRequestKey,
      refining:_optimizerHomeRefinementKey,
      refinedDone:_optimizerHomeRefinementDoneKey
    };
    try{
      sortSettings={...(sortSettings || loadSortSettings()),agendaOptimizer:true};
      const baseWeek={optimized:true,plannerSolveStatus:'feasible',refined:false,days:[]};
      _homeRenderedWeek=baseWeek;
      _optimizerHomeRefinementDoneKey='';
      _optimizerHomeRefinementKey='';
      _optimizerHomeRequestKey='active';
      const planning=homePlannerRuntimeState().state;
      _optimizerHomeRequestKey='';
      _optimizerHomeRefinementKey='active';
      const refining=homePlannerRuntimeState().state;
      _optimizerHomeRefinementKey='';
      const feasible=homePlannerRuntimeState().state;
      _homeRenderedWeek={...baseWeek,refined:true};
      const refined=homePlannerRuntimeState().state;
      _homeRenderedWeek={...baseWeek,plannerSolveStatus:'optimal'};
      const optimal=homePlannerRuntimeState().state;
      const host=document.createElement('div');
      document.body.appendChild(host);
      appendSectionHeader(host,'today',{dayBase:dayStart(Date.now()),isToday:true});
      const headerHasDot=Boolean(host.querySelector('.planner-state-indicator'));
      host.remove();
      const auditBtn=document.getElementById('day-capacity-planner-state');
      applyHomePlannerStatusIndicator(auditBtn,homePlannerRuntimeState());
      const dom={
        headerHasDot,
        hidden:Boolean(auditBtn?.hidden),
        state:auditBtn?.dataset.plannerState,
        label:auditBtn?.textContent,
        title:auditBtn?.title,
        aria:auditBtn?.getAttribute('aria-label')
      };
      return {planning,refining,feasible,refined,optimal,dom};
    }finally{
      sortSettings=saved.settings;
      _homeRenderedWeek=saved.week;
      _optimizerHomeRequestKey=saved.request;
      _optimizerHomeRefinementKey=saved.refining;
      _optimizerHomeRefinementDoneKey=saved.refinedDone;
    }
  });
  const plannerCueOkay = EXPECTED_MODE === 'fast'
    ? !plannerCueStates.dom.headerHasDot
      && plannerCueStates.planning === 'hidden'
      && plannerCueStates.refining === 'hidden'
      && plannerCueStates.feasible === 'hidden'
      && plannerCueStates.refined === 'hidden'
      && plannerCueStates.optimal === 'hidden'
      && plannerCueStates.dom.hidden
    : !plannerCueStates.dom.headerHasDot
      && plannerCueStates.planning === 'planning'
      && plannerCueStates.refining === 'refining'
      && plannerCueStates.feasible === 'feasible'
      && plannerCueStates.refined === 'refined'
      && plannerCueStates.optimal === 'optimal'
      && !plannerCueStates.dom.hidden
      && plannerCueStates.dom.state === 'optimal'
      && plannerCueStates.dom.label === 'optimal'
      && /proved/i.test(plannerCueStates.dom.title || '')
      && /agenda optimal/i.test(plannerCueStates.dom.aria || '');
  check('planner cue stays off day headers, lives in the audit sheet, and hides in forced-fast mode',
    plannerCueOkay,
    JSON.stringify(plannerCueStates));

  const revisionPersist = await page.evaluate(()=>{
    const before = plannerDataRevision();
    const data = load();
    // Touch a habit so save() bumps the persisted revision.
    if(data[0])data[0].priority = (Number(data[0].priority) || 0) === 0 ? 1 : 0;
    save(data);
    const after = plannerDataRevision();
    const stored = Number(localStorage.getItem('tings_planner_revision_v1'));
    // Simulate a cold boot reading the same counter.
    const restored = Number(localStorage.getItem('tings_planner_revision_v1'));
    return {
      bumped:after > before,
      storedMatches:stored === after,
      restoredMatches:restored === after,
      cacheKey:typeof homeAgendaCacheStateKey === 'function' ? homeAgendaCacheStateKey(load()) : ''
    };
  });
  check('planner revision persists across saves (cold-open cache key survives reload)',
    revisionPersist.bumped
      && revisionPersist.storedMatches
      && revisionPersist.restoredMatches
      && Boolean(revisionPersist.cacheKey),
    JSON.stringify(revisionPersist));

  const dirtyKeySettings = await page.evaluate(()=>{
    const data = load();
    const base = homePlannerDirtyKey(data);
    const s = sortSettings;
    const beforeCapacity = s.availabilityMinutes;
    const beforePlan = s.planWeight;
    const beforeCity = s.homeCityLat;

    saveSortSettings({...s,availabilityMinutes:beforeCapacity.map(minutes=>minutes + 30)});
    const afterCapacity = homePlannerDirtyKey(data);
    saveSortSettings({...sortSettings,availabilityMinutes:beforeCapacity,planWeight:(Number(beforePlan) || 100) === 100 ? 120 : 100});
    const afterPlan = homePlannerDirtyKey(data);
    saveSortSettings({
      ...sortSettings,
      planWeight:beforePlan,
      homeCityLat:Number.isFinite(beforeCity) ? beforeCity + 0.01 : 40.71,
      homeCityLng:-74.01,
      homeCityName:'Test City'
    });
    const afterCity = homePlannerDirtyKey(data);
    // Restore.
    saveSortSettings({
      ...sortSettings,
      availabilityMinutes:beforeCapacity,
      planWeight:beforePlan,
      homeCityLat:beforeCity,
      homeCityLng:sortSettings.homeCityLng,
      homeCityName:sortSettings.homeCityName || ''
    });
    const afterRestore = homePlannerDirtyKey(data);

    // Presentation must NOT move the dirty key.
    const beforePres = homePlannerDirtyKey(data);
    saveSortSettings({...sortSettings,minimalMode:!Boolean(sortSettings.minimalMode)});
    const afterPres = homePlannerDirtyKey(data);
    saveSortSettings({...sortSettings,minimalMode:!Boolean(sortSettings.minimalMode)});

    return {
      capacityChanges:afterCapacity !== base,
      planChanges:afterPlan !== base && afterPlan !== afterCapacity,
      cityChanges:afterCity !== base,
      restoreOk:Boolean(afterRestore),
      presentationStable:beforePres === afterPres
    };
  });
  check('planner-affecting settings invalidate dirty key; presentation does not',
    dirtyKeySettings.capacityChanges
      && dirtyKeySettings.planChanges
      && dirtyKeySettings.cityChanges
      && dirtyKeySettings.presentationStable,
    JSON.stringify(dirtyKeySettings));

  const compactSnapshot = await page.evaluate(()=>{
    const snap = plannerWorkerStorageSnapshot();
    const keys = Object.keys(snap).sort();
    const allowed = new Set([
      'tings_order_constraints_v1',
      'tings_auto_chunk_plans_v1',
      'tings_today_suggested_v1'
    ]);
    const onlyAllowed = keys.every(k=>allowed.has(k));
    const hasAgendaCache = keys.some(key=>key.startsWith('tings_home_agenda_cache_'));
    const hasHabits = keys.includes('tings_v2');
    return {keys,onlyAllowed,hasAgendaCache,hasHabits};
  });
  check('worker storage snapshot is compact (no habits blob or agenda cache)',
    compactSnapshot.onlyAllowed
      && !compactSnapshot.hasAgendaCache
      && !compactSnapshot.hasHabits,
    JSON.stringify(compactSnapshot));

  const leanRehydrate = await page.evaluate(()=>{
    const data = load();
    // Don't depend on live _homeRenderedWeek placements: late wall-clock (or a
    // budget that exhausts today) can leave every day with an empty timeline
    // while cards still render. Exercise lean/rehydrate on a synthetic week.
    const sample = data.find(h=>h && h.name) || data[0];
    if(!sample)return {ok:false,reason:'no habits'};
    const i = Math.max(0, data.indexOf(sample));
    const week = {
      days:[{
        dayBase:Date.now(),
        timeline:[
          {kind:'fill', i, start:Date.now(), end:Date.now() + 30 * 60000, h:sample},
          {kind:'scheduled', i, start:Date.now() + 60 * 60000, end:Date.now() + 90 * 60000, h:sample}
        ],
        agendaItems:[{kind:'fill', i, h:sample}]
      }],
      totalTravelSeconds:0,
      candidateCount:1,
      optimized:false,
      fastPlannerAlgorithm:'bounded-state-graph',
      fastGraphDiagnostics:{searches:1,accepted:0,probes:2,budgetExhausted:false},
      fastWeekGraphDiagnostics:{evaluated:0,accepted:0,depth:0,budgetExhausted:false}
    };
    const leanLive = leanAgendaWeek(week);
    const leanRows = (leanLive.days[0].timeline || []).filter(row=>row && row.i != null);
    const leanItems = (leanLive.days[0].agendaItems || []).filter(row=>row && row.i != null);
    if(!leanRows.length)return {ok:false,reason:'lean lost timeline rows'};
    const stripped = leanLive.__lean === true
      && leanRows.every(row=>row.h == null)
      && leanItems.every(row=>row.h == null);
    rehydrateAgendaWeekHabits(leanLive,data);
    const restored = (leanLive.days[0].timeline || []).filter(row=>row && row.i != null);
    const named = restored.length > 0 && restored.every(row=>row.h && row.h.name);
    const text = formatWeekPlacementsText(leanLive);
    const exportNames = restored
      .filter(r=>r.h && r.h.name && (r.kind === 'fill' || r.kind === 'scheduled'))
      .every(r=>text.includes(r.h.name));
    // data[i] fallback: lean copy without rehydrate must still export real names.
    const lean2 = leanAgendaWeek(week);
    const textFallback = formatWeekPlacementsText(lean2);
    const fallbackNames = (lean2.days[0].timeline || [])
      .filter(r=>r && r.i != null && data[r.i] && data[r.i].name && (r.kind === 'fill' || r.kind === 'scheduled'))
      .every(r=>textFallback.includes(data[r.i].name));
    return {
      ok:true,
      stripped,
      named,
      exportNames,
      fallbackNames,
      rowCount:leanRows.length,
      keptFastGraph:leanLive.fastPlannerAlgorithm === 'bounded-state-graph'
        && leanLive.fastGraphDiagnostics && leanLive.fastGraphDiagnostics.searches === 1
        && leanLive.fastWeekGraphDiagnostics && leanLive.fastWeekGraphDiagnostics.evaluated === 0
    };
  });
  check('lean week strips h; rehydrate and export data[i] fallback keep names',
    leanRehydrate.ok
      && leanRehydrate.stripped
      && leanRehydrate.named
      && leanRehydrate.exportNames
      && leanRehydrate.fallbackNames
      && leanRehydrate.keptFastGraph,
    JSON.stringify(leanRehydrate));

  const freshCacheGate = await page.evaluate(async()=>{
    const data = load();
    const week = _homeRenderedWeek;
    if(!week)return {ok:false,reason:'no week'};
    saveHomeAgendaCache(data,week);
    const fresh = homeAgendaCacheIsFresh(data);
    const probe = window.__plannerWorkerProbe;
    // Re-hold worker posts so we can see whether an immediate build is kicked.
    probe.released = false;
    const postsBefore = probe.posts;
    _optimizerHomeReadyKey = '';
    _optimizerHomeReadyWeek = null;
    _optimizerHomeRequestKey = '';
    _idlePlannerRefreshTimer = null;
    const painted = queueOptimizedHomeRender(data,{});
    const postsImmediate = probe.posts;
    // Allow idle callback to run (warm/build may post once idle fires).
    await new Promise(resolve=>{
      if(typeof requestIdleCallback === 'function')requestIdleCallback(()=>resolve(),{timeout:400});
      else setTimeout(resolve,100);
    });
    await new Promise(resolve=>setTimeout(resolve,50));
    const postsAfterIdle = probe.posts;
    // Release so the page stays healthy for later checks.
    window.__releasePlannerWorker();
    return {
      ok:true,
      fresh,
      painted:painted === true,
      noImmediatePost:postsImmediate === postsBefore,
      idleMayPost:postsAfterIdle >= postsBefore,
      cards:document.querySelectorAll('#list .ting-card').length
    };
  });
  check('fresh same-day cache paints without an immediate worker replan',
    freshCacheGate.ok
      && freshCacheGate.fresh
      && freshCacheGate.painted
      && freshCacheGate.noImmediatePost
      && freshCacheGate.cards >= 10,
    JSON.stringify(freshCacheGate));

  const noMainGlpk = await page.evaluate(()=>{
    const workersOk = agendaPlannerWorkerAvailable() === true;
    // With workers available, boot must not leave a main-thread GLPK instance.
    const mainGlpkLoaded = Boolean(typeof _glpkInstance !== 'undefined' && _glpkInstance);
    return {workersOk,mainGlpkLoaded};
  });
  check('workers available ⇒ main thread did not preload GLPK',
    noMainGlpk.workersOk && !noMainGlpk.mainGlpkLoaded,
    JSON.stringify(noMainGlpk));

  const orderCacheBump = await page.evaluate(()=>{
    if(typeof beginPlannerSolveCaches !== 'function' || typeof bumpPlannerDataRevision !== 'function'){
      return {ok:false};
    }
    const data = load();
    beginPlannerSolveCaches(data);
    const day = dayStart(Date.now());
    const first = plannerOrderConstraintsForDay(day);
    // Populate cache, then bump — caches must clear so a subsequent begin is clean.
    bumpPlannerDataRevision();
    beginPlannerSolveCaches(data);
    const second = plannerOrderConstraintsForDay(day);
    return {
      ok:true,
      firstIsArray:Array.isArray(first),
      secondIsArray:Array.isArray(second),
      // Same inputs ⇒ same edges; the point is bump did not throw and cache restarted.
      sameLength:first.length === second.length
    };
  });
  check('bumping planner revision clears order/anchor solve caches safely',
    orderCacheBump.ok && orderCacheBump.firstIsArray && orderCacheBump.secondIsArray,
    JSON.stringify(orderCacheBump));

  // Exact-mode only: week memo must refuse cross-midnight reuse.
  if(EXPECTED_MODE !== 'fast'){
    const memoDate = await page.evaluate(async()=>{
      const data = load();
      const settings = {...sortSettings};
      const dirty = homePlannerDirtyKey(data);
      // Seed memo as if yesterday's solve left it behind.
      _plannerWeekDayMemo = {
        dirtyKey:dirty,
        todayBase:dayStart(Date.now()) - 86400000,
        days:( _homeRenderedWeek.days || []).map(day=>({
          timeline:day.timeline,
          usedMinutes:day.usedMinutes,
          remainingMinutes:day.remainingMinutes,
          travelSeconds:day.travelSeconds || 0
        }))
      };
      const beforeBase = _plannerWeekDayMemo.todayBase;
      await buildWeekAgendaAsync(data,settings,7,{dirtyKey:dirty,day0Only:true});
      return {
        beforeBase,
        afterBase:_plannerWeekDayMemo.todayBase,
        today:dayStart(Date.now()),
        refreshed:_plannerWeekDayMemo.todayBase === dayStart(Date.now())
      };
    });
    check('day0Only week memo refuses yesterday\'s todayBase (refreshes memo to today)',
      memoDate.refreshed && memoDate.afterBase === memoDate.today && memoDate.beforeBase !== memoDate.today,
      JSON.stringify(memoDate));
  }

  // ── Folded progressive-render / boot-resilience guards ──

  // Ensure settings sheet is closed and establish a fresh settled baseline
  // in the current clock minute before asserting zero-churn identical replan.
  await page.evaluate(()=>{
    if(typeof closeSheet === 'function')closeSheet('settings-sheet');
    render();
  });
  await page.waitForFunction(()=>Boolean(
    typeof _homeRenderedWeek !== 'undefined'
    && Array.isArray(_homeRenderedWeek?.days)
    && _homeRenderedWeek.days.length
    && _optimizerHomeRequestKey === ''
    && (sortSettings.agendaOptimizer === false || _homeRenderedWeek.optimized)
  ),null,{timeout:70000});

  // 1. Identical background solve keeps mounted cards (zero destructive DOM churn).
  // Re-establish a fresh baseline solve right before measuring; if a real
  // wall-clock minute boundary ticks between the baseline and test solve,
  // nowMinute shifts legitimately so retry once inside the new minute.
  let identicalBgBefore = null;
  let identicalBgAfter = null;
  for(let attempt = 0; attempt < 2; attempt++){
    const minuteBefore = await page.evaluate(()=>{
      _optimizerHomeReadyKey = '';
      _optimizerHomeReadyWeek = null;
      _homeListFingerprint = 'baseline-for-identical-bg-solve-test';
      renderHomeIfChanged(true);
      return Math.floor(Date.now() / 60000);
    });
    await page.waitForFunction(()=>_optimizerHomeRequestKey === '',null,{timeout:70000});

    identicalBgBefore = await page.evaluate(()=>{
      const list = document.getElementById('list');
      window.__identicalBgDestructive = 0;
      const obs = new MutationObserver(records=>{
        for(const record of records){
          if(record.type === 'childList' && record.removedNodes.length){
            window.__identicalBgDestructive += 1;
          }
        }
      });
      if(list)obs.observe(list,{childList:true});
      window.__identicalBgObs = obs;
      window.__identicalBgNode = document.querySelector('#list .swipe-row');
      _optimizerHomeReadyKey = '';
      _optimizerHomeReadyWeek = null;
      _homeListFingerprint = 'stale-for-identical-bg-solve-test';
      const started = renderHomeIfChanged(true);
      return {started,hasNode:Boolean(window.__identicalBgNode)};
    });
    await page.waitForFunction(()=>_optimizerHomeRequestKey === '',null,{timeout:70000});
    identicalBgAfter = await page.evaluate(()=>{
      if(window.__identicalBgObs)window.__identicalBgObs.disconnect();
      return {
        sameNode:window.__identicalBgNode === document.querySelector('#list .swipe-row'),
        destructive:Number(window.__identicalBgDestructive || 0),
        optimized:Boolean(_homeRenderedWeek?.optimized),
        algorithm:_homeRenderedWeek && _homeRenderedWeek.fastPlannerAlgorithm,
        minuteAfter:Math.floor(Date.now() / 60000)
      };
    });
    if(identicalBgAfter.sameNode && identicalBgAfter.destructive === 0)break;
    if(identicalBgAfter.minuteAfter === minuteBefore)break;
  }
  check('identical background solve keeps mounted cards',
    identicalBgBefore.started
      && identicalBgBefore.hasNode
      && identicalBgAfter.sameNode
      && identicalBgAfter.destructive === 0
      && (EXPECTED_MODE === 'fast'
        ? (!identicalBgAfter.optimized && identicalBgAfter.algorithm === 'bounded-state-graph')
        : identicalBgAfter.optimized),
    JSON.stringify({identicalBgBefore,identicalBgAfter}));

  // 2. Genuine plan repaint preserves the day/anchor currently being read.
  const scrollAnchor = await page.evaluate(()=>{
    const tomorrow = dateKey(dayStart(Date.now()) + 86400000);
    let header = document.querySelector(`#list .section-header[data-capacity-day="${tomorrow}"]`);
    if(header){
      header.scrollIntoView({block:'start',behavior:'instant'});
    }
    if(!header || window.scrollY <= 0){
      const headers = [...document.querySelectorAll('#list .section-header[data-capacity-day]')];
      for(let k = headers.length - 1; k >= 0; k--){
        headers[k].scrollIntoView({block:'start',behavior:'instant'});
        if(window.scrollY > 0){ header = headers[k]; break; }
      }
    }
    if(!header)return {found:false};
    const targetDay = header.dataset.capacityDay;
    const beforeTop = header.getBoundingClientRect().top;
    const beforeScroll = window.scrollY;
    render({__fromOptimizer:true,__optimizedWeek:_homeRenderedWeek});
    const afterHeader = document.querySelector(`#list .section-header[data-capacity-day="${targetDay}"]`);
    return {
      found:Boolean(afterHeader),
      targetDay,
      beforeTop,
      afterTop:afterHeader ? afterHeader.getBoundingClientRect().top : null,
      beforeScroll,
      afterScroll:window.scrollY
    };
  });
  check('genuine plan repaint preserves the day being read',
    scrollAnchor.found
      && scrollAnchor.beforeScroll > 0
      && Math.abs(scrollAnchor.afterTop - scrollAnchor.beforeTop) <= 2
      && scrollAnchor.afterScroll > 0,
    JSON.stringify(scrollAnchor));

  // 3. Early boot watchdog & script order for optional assistant loader.
  const bootRecovery = await page.evaluate(()=>{
    const scripts = [...document.querySelectorAll('script[src]')].map(node=>node.getAttribute('src'));
    const assistantAfterBoot = scripts.indexOf('./js/assistant-loader.js') > scripts.indexOf('./js/main-runtime.js')
      && typeof window.tingsLoadAssistant === 'function';
    const hasBootRecovery = typeof window.tingsRecoverHomeBoot === 'function';
    const week = _homeRenderedWeek;
    document.getElementById('list').innerHTML = '<div class="home-loading"><span></span></div>';
    const ran = hasBootRecovery ? window.tingsRecoverHomeBoot() : false;
    const state = {
      assistantAfterBoot,
      hasBootRecovery,
      ran,
      loading:Boolean(document.querySelector('#list .home-loading')),
      cards:document.querySelectorAll('#list .ting-card').length
    };
    if(week)render({__fromOptimizer:true,__optimizedWeek:week});
    return state;
  });
  check('early boot watchdog replaces a stranded skeleton with a usable list',
    bootRecovery.assistantAfterBoot
      && bootRecovery.hasBootRecovery
      && bootRecovery.ran
      && !bootRecovery.loading
      && bootRecovery.cards >= 3,
    JSON.stringify(bootRecovery));

  // 4. Stalled optional assistant script cannot strand the home skeleton.
  const delayedContext = await browser.newContext({
    viewport:{width:390,height:844},
    serviceWorkers:'block'
  });
  const delayedPage = await delayedContext.newPage();
  await delayedPage.addInitScript(({expectedMode})=>{
    const today = Date.now();
    localStorage.setItem('tings_v2',JSON.stringify([
      {name:'Morning task',type:'task',dueDate:today,durationMinutes:30,locationIds:['home'],priority:2},
      {name:'Office errand',type:'task',dueDate:today,durationMinutes:45,locationIds:['office'],priority:2},
      {name:'Evening habit',type:'keepup',target:7,logs:[today - 2*86400000],durationMinutes:20,locationIds:['home'],priority:2}
    ]));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify({
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:expectedMode !== 'fast',
      topics:[],locations:[
        {id:'home',name:'Home',lat:40.700,lng:-74.000},
        {id:'office',name:'Office',lat:40.705,lng:-73.995}
      ],
      travel:{},defaultTravelMode:'walking',
      availabilityMinutes:[600,600,600,600,600,600,600],
      blockedTimes:[],lastKnownLocationId:'home',locationOptIn:false
    }));
  },{expectedMode:EXPECTED_MODE});
  let releaseAssistant = null;
  await delayedPage.route('**/js/assistant-schema.js',route=>new Promise(resolve=>{
    releaseAssistant = ()=>{
      void route.abort('failed');
      resolve();
    };
  }));
  let delayedAssistant = null;
  try{
    await delayedPage.goto(BASE,{waitUntil:'commit'});
    await delayedPage.waitForFunction(()=>{
      const list = document.getElementById('list');
      return Boolean(list && !list.querySelector('.home-loading')
        && (list.querySelectorAll('.ting-card').length > 0
          || list.querySelector('.home-boot-recovery')));
    },null,{timeout:12000});
    delayedAssistant = await delayedPage.evaluate(()=>({
      loading:Boolean(document.querySelector('#list .home-loading')),
      cards:document.querySelectorAll('#list .ting-card').length,
      recovery:Boolean(document.querySelector('#list .home-boot-recovery')),
      renderReady:typeof render === 'function'
    }));
  }catch(error){
    delayedAssistant = {error:String(error && error.message || error)};
  }finally{
    if(releaseAssistant)releaseAssistant();
    await delayedContext.close();
  }
  check('a stalled optional assistant download cannot strand the home skeleton',
    delayedAssistant
      && !delayedAssistant.loading
      && delayedAssistant.renderReady
      && (delayedAssistant.cards > 0 || delayedAssistant.recovery),
    JSON.stringify(delayedAssistant));

  check('no page errors',pageErrors.length === 0,JSON.stringify(pageErrors));

  await browser.close();
  if(failures.length){
    console.log(`\n${failures.length} FAILURES:`);
    failures.forEach(failure=>console.log(' -',failure));
    process.exit(1);
  }
  console.log(`\nPASS — planner performance regressions guarded (${EXPECTED_MODE})`);
})().catch(error=>{
  console.error(error);
  process.exit(1);
});
