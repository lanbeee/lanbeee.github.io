// Consolidated Home Agenda Runtime test suite:
//   1. While-open home tick, replay scope, prior weights & idle refinement dispatch
//   2. Home agenda identity through legacy ID migration, delete, undo, reorder & replace
//   3. Planner worker boundary, daily rescue & day-audit accounting
//   4. Always-on agenda inclusion, retired switches & card detail presets
//   5. Live removal after pulse log under delayed worker solve (no reload)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/home-agenda-runtime-test.js
const assert = require('node:assert/strict');
const {
  chromium, BASE, baseHabit, openEveningSettings, plannerSettings,
  glpkAvailable, runPlannerPair, minutesOnDay
} = require('./helpers/planner-test-helpers');

const RESOLVE_DELAY_MS = 300;
function at(hour, minute = 0) { const d = new Date(); d.setHours(hour, minute, 0, 0); return d.getTime(); }

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
    });
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof homeAgendaTickPlan === 'function' && typeof buildWeekAgendaAsync === 'function');
    const glpkOk = await glpkAvailable(page);

    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: While-open home tick (from home-agenda-tick-test.js) ──
    console.log('\n=== [1/5] Home agenda tick & idle refinement ===');
    {
      const source = await page.evaluate(() => {
        const ilp = String(solveDayPackingIlp);
        const assign = String(assignWeekCandidatesOptimized);
        const tick = String(homeAgendaTickPlan);
        const idle = String(scheduleIdlePlannerWarmAndBuild);
        const refinement = String(scheduleHomeAgendaRefinement);
        const queue = String(queueOptimizedHomeRender);
        const tickFn = String(tickHomeAgendaWhileOpen);
        return {
          coldOpenFourSeconds: ilp.includes(': 4)'),
          tickReplanGate: ilp.includes('solveOptions.tickReplan'),
          replaySkip: assign.includes('replayPriorFixedChoices') && assign.includes("status:'reused'"),
          provenReplay: assign.includes('reused-optimal') && assign.includes('provenDayKeys'),
          refineSplitsBudget: typeof refineUnprovenSolveTimeoutMs === 'function' && assign.includes('refineUnprovenSolveTimeoutMs'),
          priorAnchors: ilp.includes('priorPlacementsForDay'),
          idleKeep: idle.includes("plan.kind === 'keep'") && idle.includes('adoptHomeAgendaReadyState'),
          idleRefines: idle.includes('maybeScheduleHomeAgendaRefinement'),
          refinementWaitsForIdle: refinement.includes('requestIdleCallback') && refinement.includes('HOME_AGENDA_REFINEMENT_IDLE_TIMEOUT_MS'),
          hiddenIdleNoop: idle.includes("document.visibilityState === 'hidden'"),
          tickRefines: tickFn.includes('maybeScheduleHomeAgendaRefinement'),
          memoDays: queue.includes('memoDaysFromWeek') && queue.includes('agendaPriorPlacementsFromWeek'),
          reuseFarDaysGate: idle.includes('plan.reuseFarDays === false') && idle.includes('__reuseFarDays')
            && tickFn.includes('__reuseFarDays') && String(homeAgendaClockRefreshMayReuseFarDays).includes('__reuseFarDays === false'),
          scopedIncumbentReuse: typeof homeAgendaShouldReuseIncumbent === 'function'
            && typeof homeAgendaClockRefreshMayReuseFarDays === 'function'
            && queue.includes('homeAgendaShouldReuseIncumbent') && queue.includes('homeAgendaClockRefreshMayReuseFarDays'),
          tickDoesNotForceReplay: !assign.includes('solveOptions.tickReplan || solveOptions.day0Only || solveOptions.reuseIncumbent')
            && assign.includes('solveOptions.day0Only || solveOptions.reuseIncumbent'),
          absorbOnlyKept: refinement.includes('if(better || samePlan)absorbHomeAgendaProvenDayKeys'),
          cancelRefineForSolve: queue.includes('planner request superseded refinement'),
          tickHelper: typeof homeAgendaTickPlan === 'function' && typeof shiftAgendaFillToNow === 'function'
            && typeof replayPriorFixedChoices === 'function' && typeof maybeScheduleHomeAgendaRefinement === 'function'
            && typeof homeAgendaProvenDayKeys === 'function',
          overhead: typeof travelLegCostSeconds === 'function' && typeof TRAVEL_LEG_OVERHEAD_SECONDS === 'number' && TRAVEL_LEG_OVERHEAD_SECONDS >= 60,
          laterBudget: typeof HOME_AGENDA_REFINEMENT_LATER_BUDGET_MS === 'number' && HOME_AGENDA_REFINEMENT_LATER_BUDGET_MS > HOME_AGENDA_REFINEMENT_FIRST_BUDGET_MS
        };
      });
      for (const [k, v] of Object.entries(source)) assert.ok(v, `tick source contract failed: ${k}`);

      const later = await page.evaluate(() => ({
        split: refineUnprovenSolveTimeoutMs(30000, 7),
        last: refineUnprovenSolveTimeoutMs(40000, 1)
      }));
      assert(later.split > 0 && later.split < 30000);
      assert.equal(later.last, 40000);

      const replayScope = await page.evaluate(() => {
        const saved = { dirty: _optimizerHomeReadyDirtyKey, week: _optimizerHomeReadyWeek };
        try {
          _optimizerHomeReadyDirtyKey = 'same';
          _optimizerHomeReadyWeek = { days: [{ timeline: [] }] };
          const prior = [{ i: 0, start: Date.now() + 60000, end: Date.now() + 120000 }];
          const weatherOpts = { __forceReplan: true, __weatherChanged: true };
          const locationOpts = { __forceReplan: true, __locationChanged: true };
          const unfinishedTick = { __forceReplan: true, __tickReplan: true, __reuseFarDays: false };
          const unfinishedIdle = { __forceReplan: true, __fromIdleRefresh: true, __reuseFarDays: false };
          const weatherDay0 = Boolean(weatherOpts.__forceReplan && _optimizerHomeReadyDirtyKey === 'same' && _optimizerHomeReadyWeek && homeAgendaClockRefreshMayReuseFarDays(weatherOpts));
          const unfinishedDay0 = Boolean(unfinishedTick.__forceReplan && _optimizerHomeReadyDirtyKey === 'same' && _optimizerHomeReadyWeek && homeAgendaClockRefreshMayReuseFarDays(unfinishedTick));
          return {
            idleSame: homeAgendaShouldReuseIncumbent(false, { __fromIdleRefresh: true }, 'same', prior),
            tickSame: homeAgendaShouldReuseIncumbent(false, { __tickReplan: true }, 'same', prior),
            weatherSameDirty: !weatherDay0 && !homeAgendaShouldReuseIncumbent(true, weatherOpts, 'same', prior),
            locationSameDirty: !homeAgendaShouldReuseIncumbent(true, locationOpts, 'same', prior),
            unfinishedTickOpensWeek: !unfinishedDay0 && !homeAgendaShouldReuseIncumbent(false, unfinishedTick, 'same', prior),
            unfinishedIdleOpensWeek: !homeAgendaShouldReuseIncumbent(false, unfinishedIdle, 'same', prior)
          };
        } finally { _optimizerHomeReadyDirtyKey = saved.dirty; _optimizerHomeReadyWeek = saved.week; }
      });
      assert.ok(Object.values(replayScope).every(Boolean), JSON.stringify(replayScope));

      const dayBase = new Date(); dayBase.setHours(0, 0, 0, 0);
      const tAt = (h, m = 0) => dayBase.getTime() + (h * 60 + m) * 60000;
      const week = {
        days: [{
          dayBase: dayBase.getTime(),
          timeline: [
            { kind: 'fill', i: 0, h: { name: 'Exercise', hid: 'ex' }, start: tAt(7, 0), end: tAt(7, 20), locationId: 'home' },
            { kind: 'fill', i: 1, h: { name: 'Errand', hid: 'er' }, start: tAt(7, 32), end: tAt(7, 47), locationId: 'walmart' }
          ]
        }]
      };
      const tickPlans = await page.evaluate(({ week, times }) => ({
        far: homeAgendaTickPlan(week, times.far),
        stale: homeAgendaTickPlan(week, times.stale),
        imminent: homeAgendaTickPlan(week, times.imminent),
        late: homeAgendaTickPlan(week, times.late),
        clash: homeAgendaTickPlan(week, times.clash)
      }), { week, times: { far: tAt(2, 9), stale: tAt(10, 0), imminent: tAt(6, 58), late: tAt(7, 3), clash: tAt(7, 14) } });
      assert.equal(tickPlans.far.kind, 'keep');
      assert.ok(tickPlans.stale.kind === 'imminent-solve' && tickPlans.stale.reuseFarDays === false);
      assert.equal(tickPlans.imminent.kind, 'imminent-solve');
      assert.ok(tickPlans.late.kind === 'clock-shift' && tickPlans.late.timeline[0].start === tAt(7, 3) && tickPlans.late.timeline[0].end === tAt(7, 23) && tickPlans.late.timeline[1].start === tAt(7, 32));
      assert.equal(tickPlans.clash.kind, 'imminent-solve');

      const priorAndReplay = await page.evaluate(({ now, dayBase, week }) => {
        const opts = [
          { c: { i: 0 }, fill: { h: { hid: 'ex' } }, fit: { placeStart: 1000, locId: 'home' }, weight: 10 },
          { c: { i: 0 }, fill: { h: { hid: 'ex' } }, fit: { placeStart: 1000 + 5 * 60000, locId: 'home' }, weight: 10 }
        ];
        applyPriorPlacementWeights(opts, [{ i: 0, hid: 'ex', start: 1000, locId: 'home' }]);
        const weekPriors = agendaPriorPlacementsFromWeek({
          days: [
            { dayBase, timeline: week.days[0].timeline },
            { dayBase: dayBase + 86400000, timeline: [{ kind: 'fill', i: 2, h: { hid: 't2' }, start: now + 180 * 60000, end: now + 210 * 60000, locationId: 'home' }] }
          ]
        });
        const settings = {
          preset: 'todayFirst', agendaOptimizer: true, defaultTravelMode: 'walking', lastKnownLocationId: 'home',
          locations: [{ id: 'home', name: 'Home', lat: 40.7, lng: -74 }], travel: {},
          blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 380 }], availabilityMinutes: [720, 720, 720, 720, 720, 720, 720]
        };
        const h = { hid: 'ex', name: 'Exercise', type: 'keepup', target: 1, durationMinutes: 20, lastLog: now - 86400000, logs: [now - 86400000], locationIds: ['home'], anywhereAllowed: false, priority: 2, flexibilityDays: 0, breakable: false, pinned: false, eventTime: null, dueDate: null };
        const errand = { hid: 'er', name: 'Errand', type: 'task', target: null, durationMinutes: 15, lastLog: null, logs: [], locationIds: ['home'], anywhereAllowed: false, priority: 2, flexibilityDays: 0, breakable: false, pinned: false, eventTime: null, dueDate: now + 86400000, earlyWindowDays: 7, delayAllowanceDays: 0 };
        const day = buildDayAgenda([h], settings, dayBase, { weekMode: true, now });
        const state = createDayPlacementState(day, settings, { dayBase, weekMode: true, now, startClock: now });
        const c = { h, i: 0, priority: 2, scarcity: 1 }, taskCand = { h: errand, i: 1, priority: 2, scarcity: 1 };
        const start = now + 60 * 60000;
        const prior = [{ i: 0, hid: 'ex', start, end: start + 20 * 60000, locId: 'home', dayBase }];
        const ok = replayPriorFixedChoices(state, [c], prior, new Set());
        const blockedState = createDayPlacementState(day, settings, { dayBase, weekMode: true, now, startClock: now });
        blockedState.slots = [{ start: blockedState.startClock, end: start }];
        const blocked = replayPriorFixedChoices(blockedState, [c], prior, new Set());
        const mixedState = createDayPlacementState(day, settings, { dayBase, weekMode: true, now, startClock: now });
        const mixed = replayPriorFixedChoices(mixedState, [c, taskCand], [
          { i: 1, hid: 'er', start: now - 30 * 60000, end: now - 15 * 60000, locId: 'home', dayBase },
          { i: 0, hid: 'ex', start, end: start + 20 * 60000, locId: 'home', dayBase }
        ], new Set());
        return {
          priorPreferred: opts[0].weight > opts[1].weight,
          weekPriorsOk: weekPriors.length === 3 && weekPriors[2].dayBase === dayBase + 86400000,
          reused: Boolean(ok && ok.length === 1 && ok.solveStatus === 'reused' && Math.abs(ok[0].fit.placeStart - start) < 2 * 60000),
          blockedIsNull: blocked == null,
          expiredTaskFailsReplay: mixed == null
        };
      }, { now: tAt(6, 0), dayBase: dayBase.getTime(), week });
      assert.ok(Object.values(priorAndReplay).every(Boolean), JSON.stringify(priorAndReplay));

      const idleDispatch = await page.evaluate(async () => {
        const saved = {
          requestIdleCallback: window.requestIdleCallback, cancelIdleCallback: window.cancelIdleCallback,
          buildWeekAgendaOffMain: window.buildWeekAgendaOffMain, settings: sortSettings,
          rendered: _homeRenderedWeek, ready: _optimizerHomeReadyWeek, requestKey: _optimizerHomeRequestKey,
          refinementKey: _optimizerHomeRefinementKey, doneKey: _optimizerHomeRefinementDoneKey,
          pass: _optimizerHomeRefinementPass, tracked: _optimizerHomeRefinementTrackedDirty
        };
        let idleCallback = null, builds = 0;
        const data = load();
        const baseline = { optimized: true, plannerSolveStatus: 'feasible', refined: false, days: [{ dayBase: dayStart(Date.now()), timeline: [], agendaItems: [] }] };
        try {
          sortSettings = { ...loadSortSettings(), agendaOptimizer: true };
          _homeRenderedWeek = baseline; _optimizerHomeReadyWeek = baseline;
          _optimizerHomeRequestKey = ''; _optimizerHomeRefinementKey = ''; _optimizerHomeRefinementDoneKey = '';
          _optimizerHomeRefinementPass = 0; _optimizerHomeRefinementTrackedDirty = '';
          window.requestIdleCallback = cb => { idleCallback = cb; return 4242; };
          window.cancelIdleCallback = () => {};
          window.buildWeekAgendaOffMain = () => { builds += 1; return Promise.resolve({ ...baseline, plannerSolveStatus: 'optimal', refined: true }); };
          const scheduled = scheduleHomeAgendaRefinement(data, sortSettings, baseline);
          const beforeIdle = builds;
          if (idleCallback) idleCallback({ didTimeout: false, timeRemaining: () => 20 });
          await new Promise(resolve => setTimeout(resolve, 0));
          return { scheduled, beforeIdle, afterIdle: builds };
        } finally {
          cancelHomeAgendaRefinement();
          window.requestIdleCallback = saved.requestIdleCallback;
          window.cancelIdleCallback = saved.cancelIdleCallback;
          window.buildWeekAgendaOffMain = saved.buildWeekAgendaOffMain;
          sortSettings = saved.settings; _homeRenderedWeek = saved.rendered; _optimizerHomeReadyWeek = saved.ready;
          _optimizerHomeRequestKey = saved.requestKey; _optimizerHomeRefinementKey = saved.refinementKey;
          _optimizerHomeRefinementDoneKey = saved.doneKey; _optimizerHomeRefinementPass = saved.pass;
          _optimizerHomeRefinementTrackedDirty = saved.tracked;
        }
      });
      assert.ok(idleDispatch.scheduled && idleDispatch.beforeIdle === 0 && idleDispatch.afterIdle === 1);
      console.log('  ok: home agenda tick & idle refinement verified');
    }

    // ── Section 2: Home agenda identity (from home-agenda-identity-test.js) ──
    console.log('\n=== [2/5] Home agenda identity (delete, undo, reorder, replace) ===');
    await resetPage();
    {
      const legacy = await page.evaluate(() => {
        const raw = [{ name: 'Legacy habit', type: 'keepup', logs: [123], custom: 'retained' }, { hid: 'existing-id', name: 'Existing habit' }];
        Storage.write(KEY, raw);
        const before = plannerDataRevision();
        const first = load().map(h => h.hid);
        const migratedRevision = plannerDataRevision();
        const second = load().map(h => h.hid);
        const stored = Storage.read(KEY);
        const { hid, ...originalFields } = stored[0];
        return { first, second, hid, raw, originalFields, existing: stored[1], migrated: migratedRevision > before, stableRevision: plannerDataRevision() === migratedRevision };
      });
      assert.deepEqual(legacy.first, legacy.second);
      assert.ok(legacy.hid);
      assert.deepEqual(legacy.originalFields, legacy.raw[0]);
      assert.deepEqual(legacy.existing, legacy.raw[1]);
      assert.ok(legacy.migrated && legacy.stableRevision);

      for (const exact of glpkOk ? [false, true] : [false]) {
        const result = await page.evaluate(async ({ exact, habits, settings }) => {
          const RealDate = Date;
          let now = new RealDate(2026, 6, 22, 8).getTime();
          class FrozenDate extends RealDate {
            constructor(...args) { super(...(args.length ? args : [now])); }
            static now() { return now; }
          }
          globalThis.Date = FrozenDate;
          const originalBuild = buildWeekAgendaOffMain, originalCache = cachedHomeAgenda;
          try {
            cancelAgendaPlannerWorkerRequests('identity regression setup');
            _optimizerHomeRequestToken += 1; _optimizerHomeRequestKey = ''; _optimizerHomeReadyKey = '';
            _optimizerHomeReadyWeek = null; _optimizerHomeReadyDirtyKey = '';
            sortSettings = { ...sortSettings, ...settings, agendaOptimizer: exact };
            saveSortSettings(sortSettings);
            habits.forEach(h => { h.dueDate = now; });
            habits[0].eventTime = now + 60 * 60000;
            save(habits); saveAutoChunkPlans({ groups: {} });
            const build = data => exact ? buildWeekAgendaAsync(data, sortSettings, 1) : buildWeekAgenda(data, sortSettings, 1);
            const week = await build(load());
            render({ __fromOptimizer: true, __optimizedWeek: week });
            const rows = () => _homeRenderedWeek.days[0].timeline.filter(row => row.i != null);
            const kept = rows().find(row => row.h?.hid === 'identity-work');
            const removed = rows().find(row => row.h?.hid === 'identity-appointment');
            if (!kept || !removed) throw new Error('identity fixture was not placed');
            const expected = { start: kept.start, end: kept.end };
            now = new RealDate(2026, 6, 22, 9, 15).getTime();
            buildWeekAgendaOffMain = () => new Promise(() => {});
            cachedHomeAgenda = () => null;
            doNuke(0); render(); renderHomePresentationOnly();
            const afterDelete = rows().map(row => ({ hid: row.h?.hid, i: row.i, start: row.start, end: row.end }));
            const chunks = loadAutoChunkPlans().groups['task:identity-work']?.rows || [];
            const agendaIndices = _homeRenderedWeek.days[0].agendaItems.map(row => row.i);
            const cardIndex = document.querySelector('#list .swipe-row[data-hid="identity-work"] .ting-card')?.dataset.real;
            const fresh = await build(load());
            syncAutoMarkChunkPlans(load(), fresh);
            const refreshedChunks = loadAutoChunkPlans().groups['task:identity-work']?.rows || [];
            sweepAutoMarkedBreakableChunks(removed.end, { feedback: false });
            const prematureMinutes = breakableProgressMinutes(load()[0], dayStart(now));
            executeUndo();
            const afterUndo = rows().map(row => ({ hid: row.h?.hid, i: row.i, start: row.start, end: row.end }));
            const restored = load();
            save([restored[1], restored[0]]); render();
            const afterReorder = rows().map(row => ({ hid: row.h?.hid, i: row.i, start: row.start, end: row.end }));
            const replacement = load(); replacement[0].hid = 'identity-replacement';
            save(replacement); render(); render(); renderHomePresentationOnly();
            return {
              expected, afterDelete, chunks, agendaIndices, cardIndex, refreshedChunks, prematureMinutes,
              afterUndo, afterReorder,
              replacementChunks: loadAutoChunkPlans().groups['task:identity-replacement']?.rows || [],
              replacedRows: rows().map(row => row.h?.hid)
            };
          } finally {
            buildWeekAgendaOffMain = originalBuild; cachedHomeAgenda = originalCache;
            _optimizerHomeRequestToken += 1; _optimizerHomeRequestKey = ''; globalThis.Date = RealDate;
          }
        }, {
          exact,
          habits: [
            baseHabit({ hid: 'identity-appointment', name: 'Appointment', type: 'task', durationMinutes: 30 }),
            baseHabit({ hid: 'identity-work', name: 'Work', type: 'task', durationMinutes: 90, breakable: true, autoMarkMinutes: 0, allowedTimeStart: 570, allowedTimeEnd: 660 })
          ],
          settings: plannerSettings([])
        });
        const expectedRow = { hid: 'identity-work', i: 0, ...result.expected };
        assert.deepEqual(result.afterDelete, [expectedRow]);
        assert.deepEqual(result.agendaIndices, [0]);
        assert.equal(result.cardIndex, '0');
        for (const chunks of [result.chunks, result.refreshedChunks]) {
          assert.deepEqual(chunks.map(({ start, end }) => ({ start, end })), [result.expected]);
        }
        assert.equal(result.prematureMinutes, 0);
        assert.deepEqual(result.afterUndo, [{ ...expectedRow, i: 1 }]);
        assert.deepEqual(result.afterReorder, [expectedRow]);
        assert.deepEqual(result.replacementChunks, []);
        assert.deepEqual(result.replacedRows, []);
      }
      console.log('  ok: retained agenda identities & auto-logs verified');
    }

    // ── Section 3: Worker boundary, daily rescue & audit accounting ────
    console.log('\n=== [3/5] Worker boundary, daily rescue & audit accounting ===');
    await resetPage();
    {
      const result = await page.evaluate(async () => {
        const mkHabit = extra => normalize([{
          name: 'item', type: 'keepup', target: 1, flexibilityDays: 0, durationMinutes: 5,
          breakable: false, minChunkMinutes: 5, allowedTimeStart: null, allowedTimeEnd: null,
          preferredTimeStart: null, preferredTimeEnd: null, lastLog: null, logs: [], emoji: '',
          pinned: false, sample: false, snoozedUntil: null, topics: [], allowedWeekdays: [],
          allowedMonthDays: [], preferredWeekdays: [], preferredMonthDays: [], dueDate: null,
          eventTime: null, planByDate: null, hardDue: false, createdAt: Date.now() - 86400000,
          locationIds: [], anywhereAllowed: true, priority: 1, ...extra
        }])[0];
        const settings = {
          ...loadSortSettings(), agendaOptimizer: true, showWeekOnHome: true,
          availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
          availabilityOverrides: {}, blockedTimes: [],
          locations: [{ id: 'home', name: 'Home', lat: 40, lng: -74, radiusM: 100 }, { id: 'away', name: 'Away', lat: 41, lng: -75, radiusM: 100 }],
          travel: {}, defaultTravelMode: 'walking', lastKnownLocationId: 'home',
          _plannerCurrentCoord: { lat: 41, lng: -75 }, _plannerLiveLocationId: 'away'
        };
        saveSortSettings(settings);
        const loaded = loadSortSettings();
        const rawSaved = Storage.read(SORT_SETTINGS_KEY) || {};
        const today = dayStart(Date.now()), first = today + 86400000, second = first + 86400000;
        const daily = mkHabit({ name: 'Daily', target: 1, lastLog: today, logs: [today] });
        const sparse = mkHabit({ name: 'Sparse', target: 7, lastLog: today - 8 * 86400000, logs: [today - 8 * 86400000] });
        const data = [daily, sparse];
        const makeState = dayBase => createDayPlacementState(buildDayAgenda(data, loaded, dayBase, { weekMode: true }), loaded, { dayBase, weekday: new Date(dayBase).getDay(), weekMode: true });
        const states = [makeState(first), makeState(second)];
        const dailyCand = { h: daily, i: 0, pinned: false, priority: 1, scarcity: null, eligible: new Set([first, second]) };
        const sparseCand = { h: sparse, i: 1, pinned: false, priority: 1, scarcity: null, eligible: new Set([first]) };
        for (const [state, cand, key] of [[states[1], dailyCand, 'daily:custom'], [states[0], sparseCand, 'sparse:custom']]) {
          const fill = { h: cand.h, i: cand.i, priority: 1, scarcity: null, placeKey: key };
          const fit = tryPlaceOnDay(state, fill, { allowNetwork: false, settings: loaded });
          fit.placeKey = key;
          commitPlacement(state, fill, fit);
        }
        rescueLeftoverWeekFits([dailyCand, sparseCand], states, loaded, { allCandidates: [dailyCand, sparseCand] });
        const counts = states.map(state => [0, 1].map(i => (state.fills || []).filter(entry => entry.fill.i === i).length));

        const auditDaily = mkHabit({ name: 'Audit daily', target: 1, lastLog: today - 86400000, logs: [today - 86400000], durationMinutes: 1 });
        const auditSettings = { ...loaded, locations: [], lastKnownLocationId: null };
        const todayDay = buildDayAgenda([auditDaily], auditSettings, today, { weekMode: true });
        const tomorrowDay = buildDayAgenda([auditDaily], auditSettings, today + 86400000, { weekMode: true });
        todayDay.timeline = []; todayDay.homeDisplayedTimeline = []; todayDay.usedMinutes = 0; todayDay.remainingMinutes = todayDay.totalMinutes;
        const tomorrowStart = tomorrowDay.slots[0].start;
        tomorrowDay.timeline = [{ kind: 'fill', i: 0, start: tomorrowStart, end: tomorrowStart + 60000, locationId: null }];
        tomorrowDay.homeDisplayedTimeline = tomorrowDay.timeline; tomorrowDay.usedMinutes = 1; tomorrowDay.remainingMinutes = tomorrowDay.totalMinutes - 1;
        const unplacedReport = buildDayCapacityScorecard([auditDaily], auditSettings, today, Date.now(), { weekMode: true, weekSnapshot: { days: [todayDay, tomorrowDay], optimized: true } });

        const slot = todayDay.slots.find(item => item.end - item.start >= 60000);
        const start = slot.start;
        const duplicateDay = { ...todayDay, timeline: [{ kind: 'fill', i: 0, start, end: start + 60000, locationId: null }, { kind: 'fill', i: 0, start, end: start + 60000, locationId: null }], usedMinutes: 2, remainingMinutes: todayDay.totalMinutes - 2 };
        duplicateDay.homeDisplayedTimeline = duplicateDay.timeline;
        const duplicateReport = buildDayCapacityScorecard([auditDaily], auditSettings, today, Date.now(), { weekMode: true, weekSnapshot: { days: [duplicateDay, tomorrowDay], optimized: true } });

        const nowMinute = Math.ceil((Date.now() - today) / 60000 / 5) * 5;
        const workerDaily = mkHabit({ name: 'Worker daily', target: 1, durationMinutes: 1, lastLog: today - 86400000, logs: [today - 86400000], allowedTimeStart: nowMinute + 5, allowedTimeEnd: nowMinute + 60 });
        const workerEvent = mkHabit({ name: 'Worker later Home event', type: 'task', target: null, eventTime: today + (nowMinute + 120) * 60000, durationMinutes: 5, locationIds: ['home'], anywhereAllowed: false, lastLog: null, logs: [] });
        setPlannerCurrentCoord(null);
        const nullCoordCleared = currentCoordLocation() === null;
        const workerWeek = await buildWeekAgendaOffMain([workerDaily, workerEvent], auditSettings, 2, auditSettings.agendaOptimizer ? 'exact' : 'fast');
        rehydrateAgendaWeekHabits(workerWeek, [workerDaily, workerEvent]);
        return {
          loadedHasCoord: Object.prototype.hasOwnProperty.call(loaded, '_plannerCurrentCoord'),
          loadedHasLive: Object.prototype.hasOwnProperty.call(loaded, '_plannerLiveLocationId'),
          savedHasCoord: Object.prototype.hasOwnProperty.call(rawSaved, '_plannerCurrentCoord'),
          savedHasLive: Object.prototype.hasOwnProperty.call(rawSaved, '_plannerLiveLocationId'),
          counts,
          unplacedReason: unplacedReport.unplacedItems[0] && unplacedReport.unplacedItems[0].reason,
          missed: unplacedReport.missedOpportunityCount,
          gapStatuses: unplacedReport.placementGaps.map(gap => gap.status),
          duplicatePlaced: duplicateReport.placedLoadMinutes,
          duplicateOutstanding: duplicateReport.outstandingLoad,
          duplicateCoverage: duplicateReport.eligibleCoverage,
          nullCoordCleared,
          workerTodayCount: (workerWeek.days[0].timeline || []).filter(row => row.kind === 'fill' && row.i === 0).length
        };
      });
      assert.ok(!result.loadedHasCoord && !result.loadedHasLive);
      assert.ok(!result.savedHasCoord && !result.savedHasLive);
      assert.ok(result.counts[0][0] === 1 && result.counts[1][0] === 1);
      assert.equal(result.counts[0][1], 1);
      assert.ok(!/^assigned /.test(result.unplacedReason || ''));
      assert.ok(result.missed > 0 && result.gapStatuses.includes('missed'));
      assert.ok(result.duplicatePlaced === result.duplicateOutstanding && result.duplicateCoverage === 1);
      assert.ok(result.nullCoordCleared);
      assert.equal(result.workerTodayCount, 1);
      console.log('  ok: worker boundary, daily rescue & audit accounting verified');
    }

    // ── Section 4: Agenda settings defaults & card presets (from agenda-settings-defaults-test.js) ──
    console.log('\n=== [4/5] Always-on agenda defaults & card detail presets ===');
    await resetPage();
    {
      const now = new Date(); now.setHours(9, 0, 0, 0);
      const day = new Date(now); day.setHours(0, 0, 0, 0);
      const retired = { plansFirst: false, showScheduledTasksInAgenda: false, showDueTasksInAgenda: false, showPlannedItemsInAgenda: false, showDueHabitsInAgenda: false };
      const data = [
        baseHabit({ hid: 'fixed', name: 'Fixed appointment', type: 'task', dueDate: +day, eventTime: +day + 10 * 3600000 }),
        baseHabit({ hid: 'due', name: 'Due task', type: 'task', dueDate: +day }),
        baseHabit({ hid: 'plan', name: 'Planned habit', lastLog: +day - 86400000, logs: [{ ts: +day - 86400000 }, { ts: +day + 12 * 3600000, plan: true }] }),
        baseHabit({ hid: 'ready', name: 'Ready habit', target: 1 }),
        baseHabit({ hid: 'timed', name: 'Timed plan', lastLog: +day - 86400000, logs: [{ ts: +day - 86400000 }, { ts: +day + 11 * 3600000, plan: true, timed: true }] })
      ];
      const settings = openEveningSettings({ ...retired, blockedTimes: [] });
      const result = await runPlannerPair(page, data, settings, +now, 7);
      for (const engine of glpkOk ? ['fast', 'glpk'] : ['fast']) {
        assert(!result[engine].error, `${engine}: ${result[engine].error}`);
        for (const name of ['Due task', 'Planned habit', 'Ready habit']) assert.equal(minutesOnDay(result[engine], 0, name), 30);
        assert.equal(result[engine].days.length, 7);
      }
      if (glpkOk) assert(result.glpk.optimized);

      const checks = await page.evaluate(({ retired, data, day }) => {
        localStorage.setItem(SORT_SETTINGS_KEY, JSON.stringify({ ...sortSettings, ...retired }));
        sortSettings = loadSortSettings();
        const loaded = Object.keys(retired).every(key => !(key in sortSettings));
        saveSortSettings({ ...sortSettings, ...retired });
        const saved = Object.keys(retired).every(key => !(key in Storage.read(SORT_SETTINGS_KEY)));
        const events = collectScheduledAgendaEvents(data, dateKey(day), retired).map(row => row.h.name);
        const plannedSignal = planSignal(data[2], { ...sortSettings, ...retired });
        save(data);
        render({ __optimizedWeek: buildWeekAgenda(load(), sortSettings, 7) });
        syncSettingsControls();
        const beforeKey = homePlannerDirtyKey(load());
        const beforeWeek = _homeRenderedWeek;
        const original = buildWeekAgendaOffMain;
        let calls = 0;
        buildWeekAgendaOffMain = (...args) => { calls++; return original(...args); };
        document.querySelector('[data-card-detail="detailed"]').click();
        const detailed = sortSettings.cardDetailLevel === 'detailed' && sortSettings.showDurationOnCards && sortSettings.showLocationOnCards
          && document.querySelector('[data-card-detail="detailed"]').getAttribute('aria-pressed') === 'true';
        const persisted = loadSortSettings().cardDetailLevel === 'detailed';
        document.querySelector('[data-card-detail="simple"]').click();
        const simple = sortSettings.cardDetailLevel === 'simple' && !sortSettings.showDurationOnCards && !sortSettings.showLocationOnCards
          && !sortSettings.showDayScheduleOnCards && !sortSettings.showTimeWindowOnCards && sortSettings.showEarlyOnCards && $('card-detail-custom').hidden;
        const restrained = !sortSettings.showStatusOnCards && !sortSettings.showFlexibilityOnCards && !sortSettings.showOrderPillsOnCards;
        document.querySelector('[data-card-detail="custom"]').click();
        const customShown = !$('card-detail-custom').hidden;
        document.querySelector('[data-setting-toggle="showDayScheduleOnCards"]').click();
        document.querySelector('[data-setting-toggle="showEarlyOnCards"]').click();
        document.querySelector('[data-setting-toggle="showOrderPillsOnCards"]').click();
        const customEdited = sortSettings.cardDetailLevel === 'custom' && sortSettings.showDayScheduleOnCards && !sortSettings.showEarlyOnCards
          && sortSettings.showOrderPillsOnCards && document.querySelector('[data-setting-toggle="showOrderPillsOnCards"]').getAttribute('aria-pressed') === 'true';
        document.querySelector('[data-card-detail="detailed"]').click();
        const detailedExtras = sortSettings.showDayScheduleOnCards && sortSettings.showTimeWindowOnCards && sortSettings.showDurationOnCards
          && sortSettings.showTopicsOnCards && sortSettings.showLocationOnCards && sortSettings.showEarlyOnCards
          && !sortSettings.showStatusOnCards && !sortSettings.showFlexibilityOnCards && !sortSettings.showOrderPillsOnCards && $('card-detail-custom').hidden;
        document.querySelector('[data-card-detail="simple"]').click();
        document.querySelector('[data-card-detail="custom"]').click();
        const customRestored = sortSettings.showDayScheduleOnCards && !sortSettings.showEarlyOnCards && sortSettings.showOrderPillsOnCards;
        saveSortSettings({ ...sortSettings, showSampleOnCards: false });
        const sampleAlwaysShown = sortSettings.showSampleOnCards && !document.querySelector('[data-setting-toggle="showSampleOnCards"]');
        buildWeekAgendaOffMain = original;
        return {
          loaded, saved, events, plannedSignal, detailed, persisted, simple, calls, restrained,
          customShown, customEdited, detailedExtras, customRestored, sampleAlwaysShown,
          stable: beforeKey === homePlannerDirtyKey(load()) && beforeWeek === _homeRenderedWeek,
          removed: !document.querySelector('#settings-home-head') && Object.keys(retired).every(key => !document.querySelector(`[data-setting-toggle="${key}"]`)),
          cardToggles: [...document.querySelectorAll('#settings-cards-body [data-setting-toggle]')].map(el => el.dataset.settingToggle).sort(),
          expectedToggles: [...CARD_DETAIL_KEYS.filter(key => key !== 'showRemindersOnCards'), 'showSnoozed', 'showTrailOnCards'].sort()
        };
      }, { retired, data, day: +day });
      assert.ok(checks.loaded && checks.saved && checks.removed);
      assert.deepEqual(checks.events, ['Fixed appointment', 'Timed plan']);
      assert.ok(checks.plannedSignal > 0);
      assert.ok(checks.detailed && checks.persisted && checks.simple);
      assert.ok(checks.calls === 0 && checks.stable);
      assert.ok(checks.restrained && checks.customShown && checks.customEdited && checks.detailedExtras && checks.customRestored && checks.sampleAlwaysShown);
      assert.deepEqual(checks.cardToggles, checks.expectedToggles, 'PWA omits the native reminder bell control');
      await page.reload({ waitUntil: 'load' });
      await page.waitForFunction(() => typeof sortSettings !== 'undefined');
      assert.ok(await page.evaluate(() => sortSettings.cardDetailLevel === 'custom'
        && sortSettings.showDayScheduleOnCards && !sortSettings.showEarlyOnCards
        && sortSettings.showOrderPillsOnCards && sortSettings.showSampleOnCards));
      console.log('  ok: always-on agenda defaults & card presets verified');
    }
    assert.deepEqual(errors, []);
    await context.close();

    // ── Section 5: Live removal after pulse log (from log-live-removal-e2e.js) ──
    console.log('\n=== [5/5] Live removal after pulse log under delayed worker ===');
    {
      const livePage = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const liveErrors = [];
      livePage.on('pageerror', err => liveErrors.push(`pageerror: ${err.message}`));
      livePage.on('console', msg => { if (msg.type() === 'error') liveErrors.push(`console: ${msg.text()}`); });

      const clockTs = at(10, 0);
      const DAY = 86400000;
      const settings = {
        preset: 'todayFirst', showWeekOnHome: true, focus: 'balanced',
        availabilityMinutes: [720, 720, 720, 720, 720, 720, 720], availabilityOverrides: {},
        blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 420 }],
        showScheduledTasksInAgenda: true, showDueTasksInAgenda: true, showPlannedItemsInAgenda: true,
        showDueHabitsInAgenda: true, showTaskDateOnCards: true, showPlansOnCards: true,
        showTimeWindowOnCards: true, agendaOptimizer: false
      };
      const data = [baseHabit({
        name: 'Read', type: 'keepup', target: 2, durationMinutes: 30,
        lastLog: clockTs - 3 * DAY, logs: [clockTs - 3 * DAY], dueDate: null, priority: 1
      })];

      await livePage.addInitScript(({ clock, delay, data, settings }) => {
        const RealDate = globalThis.Date;
        function FrozenDate(...a) { return a.length ? new RealDate(...a) : new RealDate(clock); }
        FrozenDate.now = () => clock; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        localStorage.clear();
        localStorage.setItem('tings_coach_install_v2', 'done');
        localStorage.setItem('tings_coach_essentials_v2', 'done');
        localStorage.setItem('tings_v2', JSON.stringify(data));
        localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
        if (typeof globalThis.Worker === 'function' && !globalThis.__tingsPlannerStubInstalled) {
          globalThis.__tingsPlannerStubInstalled = true;
          globalThis.__stubSolveCount = 0;
          const RealWorker = globalThis.Worker;
          globalThis.Worker = class extends RealWorker {
            constructor(url, options) {
              if (String(url).includes('agenda-planner-worker')) {
                const listeners = { message: [], error: [] };
                return {
                  addEventListener(type, cb) { if (listeners[type]) listeners[type].push(cb); },
                  removeEventListener(type, cb) { if (listeners[type]) listeners[type] = listeners[type].filter(f => f !== cb); },
                  terminate() {},
                  postMessage(message) {
                    if (!message || typeof message !== 'object') return;
                    const id = message.id;
                    const fire = (type, payload) => { for (const cb of [...(listeners[type] || [])]) { try { cb({ data: payload, type }); } catch (_) {} } };
                    if (message.warm) { setTimeout(() => fire('message', { id, ready: true }), 0); return; }
                    const count = ++globalThis.__stubSolveCount;
                    setTimeout(() => {
                      let week = null, error = null;
                      try {
                        const s = { ...(message.settings || {}), agendaOptimizer: false };
                        week = buildWeekAgenda(message.data, s, message.numDays || 7, {});
                        if (message.mode === 'exact') week.optimized = true;
                      } catch (err) { error = String(err && err.message ? err.message : err); }
                      fire('message', error ? { id, error } : { id, week });
                    }, count <= 1 ? 0 : delay);
                  }
                };
              }
              super(url, options);
            }
          };
        }
      }, { clock: clockTs, delay: RESOLVE_DELAY_MS, data, settings });

      await livePage.goto(BASE, { waitUntil: 'load' });
      await livePage.waitForFunction(name => {
        const todayBase = dayStart(Date.now());
        const row = document.querySelector(`#list .swipe-row[data-day-base="${todayBase}"]`);
        return !!(row && (row.textContent || '').includes(name));
      }, 'Read', { timeout: 10000 });

      const before = await livePage.evaluate(() => normalizeLogs(load().find(x => x.name === 'Read').logs).filter(l => !isPlanLog(l)).length);
      const todayBase = await livePage.evaluate(() => dayStart(Date.now()));
      await livePage.locator(`.swipe-row[data-day-base="${todayBase}"]:has-text("Read") .pulse-btn`).first().click();
      await livePage.waitForFunction(b => normalizeLogs(load().find(x => x.name === 'Read').logs).filter(l => !isPlanLog(l)).length === b + 1, before, { timeout: 5000 });

      await livePage.waitForFunction(() => document.getElementById('list').inert, null, { timeout: 2000 });
      assert.ok(await livePage.evaluate(() => document.getElementById('list').classList.contains('is-agenda-updating')));
      const leftToday = await livePage.waitForFunction(name => {
        const tb = dayStart(Date.now());
        for (const row of document.querySelectorAll(`#list .swipe-row[data-day-base="${tb}"]`)) {
          const card = row.querySelector('.ting-card');
          if (card && (card.textContent || '').includes(name)) return false;
        }
        return true;
      }, 'Read', { timeout: 6000 }).then(() => true).catch(() => false);
      assert.ok(leftToday, 'Read card left today section live after log');
      assert.deepEqual(liveErrors, [], 'no page errors in live removal');
      await livePage.close();
      console.log('  ok: live removal after pulse log verified');
    }

    console.log('\nPASS — home agenda runtime verified');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
