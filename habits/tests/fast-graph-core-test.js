// Consolidated Fast Graph Core test suite:
//   1. Day & week graph search, hard windows, cadence, alt venue, off-main fast graph
//   2. Specialization: deadline recovery, transfer guards, task pools, revision isolation, selection recovery
//   3. Evening packing: weather-preserving alternatives, venue replay, travel tradeoffs, replay retention
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/fast-graph-core-test.js
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const {
  chromium, BASE, baseHabit, openEveningSettings, runPlannerPair, glpkAvailable
} = require('./helpers/planner-test-helpers');
const {
  qualityScenarios, eveningPackingScenario, lateEveningPackingScenario, closingErrandWeatherScenario
} = require('./helpers/planner-quality-fixtures');
const { independentViolations } = require('./helpers/planner-quality-validation');
const { runPlannerQualityScenario } = require('./helpers/planner-quality-runner');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ timezoneId: 'America/New_York', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(BASE);
    await page.waitForFunction(() => typeof fastGraphPlacement === 'function' && typeof buildWeekAgenda === 'function');

    const glpkOk = await glpkAvailable(page);
    const workerSource = fs.readFileSync(path.join(__dirname, 'helpers/planner-quality-worker.js'), 'utf8');
    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: Day & week graph core (from fast-graph-planner-test.js) ──
    console.log('\n[1/3] Fast day & week graph core');
    await resetPage();
    {
      const settings = openEveningSettings({
        blockedTimes: [
          { label: 'night', days: [], start: 0, end: 540 },
          { label: 'end', days: [], start: 720, end: 1440 }
        ]
      });
      const data = [
        baseHabit({ hid: 'a', name: 'A', type: 'task', durationMinutes: 60, allowedTimeStart: 540, allowedTimeEnd: 720 }),
        baseHabit({ hid: 'b', name: 'B', type: 'task', durationMinutes: 60, allowedTimeStart: 600, allowedTimeEnd: 720 }),
        baseHabit({ hid: 'c', name: 'C', type: 'task', durationMinutes: 60, allowedTimeStart: 540, allowedTimeEnd: 600 })
      ];
      const result = await page.evaluate(({ settings, data }) => {
        const dayBase = dayStart(Date.now());
        const now = dayBase + 540 * 60000;
        data.forEach(h => { h.dueDate = dayBase; });
        const day = buildDayAgenda(data, settings, dayBase, { weekMode: true, now, fullDay: true });
        const state = createDayPlacementState(day, settings, { dayBase, now, startClock: now, weekMode: true });
        const candidates = data.map((h, i) => ({ h, i, priority: 2, urgency: 100, eligible: new Set([dayBase]) }));
        beginPlannerSolveCaches(data);
        try {
          for (const fill of candidates.slice(0, 2)) commitPlacement(state, fill, tryPlaceOnDay(state, fill, { settings }));
          const before = JSON.stringify(state);
          const direct = tryPlaceOnDay(state, candidates[2], { settings });
          const budget = { remaining: 768, searches: 0, accepted: 0 };
          const proposal = fastGraphPlacement(state, candidates[2], { settings }, candidates, [state], budget);
          const again = fastGraphPlacement(state, candidates[2], { settings }, candidates, [state], { remaining: 768, searches: 0, accepted: 0 });
          const summary = p => p && p.replacement && p.replacement.fills.map(e => [e.fill.i, (e.fit.placeStart - dayBase) / 60000, (e.fit.placeEnd - dayBase) / 60000]).sort();
          const impossible = { ...candidates[2], h: { ...data[2], durationMinutes: 240 } };
          const failed = fastGraphPlacement(state, impossible, { settings }, candidates, [state], { remaining: 768, searches: 0, accepted: 0 });
          const originalOrder = plannerOrderConstraintsForDay;
          let linked;
          try {
            plannerOrderConstraintsForDay = () => [{ beforeHid: 'a', afterHid: 'b', adjacency: 'direct' }];
            linked = fastGraphPlacement(state, candidates[2], { settings }, candidates, [state], { remaining: 768, searches: 0, accepted: 0 });
          } finally { plannerOrderConstraintsForDay = originalOrder; }
          const exhausted = fastGraphPlacement(state, candidates[2], { settings }, candidates, [state], { remaining: 0, searches: 0, accepted: 0 });
          return {
            direct: Boolean(direct), rows: summary(proposal), repeat: summary(again),
            linked: Boolean(linked), unchanged: before === JSON.stringify(state),
            failed: Boolean(failed), exhausted: Boolean(exhausted), budget
          };
        } finally { endPlannerSolveCaches(); }
      }, { settings, data });
      assert.strictEqual(result.direct, false, 'greedy insertion is blocked');
      assert.deepStrictEqual(result.rows, [[0, 600, 660], [1, 660, 720], [2, 540, 600]], 'graph moves two earlier decisions and retains all work');
      assert.deepStrictEqual(result.repeat, result.rows, 'deterministic graph path');
      assert(result.unchanged, 'speculative branches do not mutate the incumbent');
      assert(!result.failed && !result.exhausted, 'infeasible/exhausted search preserves incumbent');
      assert(!result.linked, 'graph cannot separate a direct linked pair to make room');
      assert(result.budget.remaining >= 0 && result.budget.accepted === 1, 'bounded search finds a complete path');

      const integration = await page.evaluate(({ settings, base }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        const graph = fastGraphPlacement;
        globalThis.Date = FrozenDate;
        try {
          settings.blockedTimes[1].start = 840;
          const specs = [[60, 630, 720], [30, 570, 630], [90, 630, 810], [30, 600, 720], [60, 540, 690]];
          const data = specs.map(([durationMinutes, allowedTimeStart, allowedTimeEnd], i) => ({
            ...base, hid: `chain-${i}`, name: `chain-${i}`, type: 'task', target: null, priority: 3,
            dueDate: dayStart(now), durationMinutes, allowedTimeStart, allowedTimeEnd
          }));
          const rows = week => week.days[0].timeline.filter(row => row.kind === 'fill')
            .map(row => [row.i, (row.start - dayStart(now)) / 60000, (row.end - dayStart(now)) / 60000]);
          fastGraphPlacement = (state, fill, opts) => {
            const fit = tryPlaceOnDay(state, fill, opts);
            return fit ? { fit, replacement: null } : null;
          };
          const greedy = rows(buildWeekAgenda(data, settings, 1));
          fastGraphPlacement = graph;
          const started = performance.now();
          const week = buildWeekAgenda(data, settings, 1);
          const elapsed = performance.now() - started;
          const next = rows(week);
          const repeat = rows(buildWeekAgenda(data, settings, 1));
          return {
            greedy, next, repeat, elapsed, diagnostics: week.fastGraphDiagnostics,
            legal: next.every(([i, start, end]) => start >= specs[i][1] && end <= specs[i][2])
              && next.every((row, i) => !i || next[i - 1][2] <= row[1])
          };
        } finally { globalThis.Date = RealDate; fastGraphPlacement = graph; }
      }, { settings, base: baseHabit({}) });
      assert.strictEqual(integration.greedy.length, 4, 'fixture exposes the original fast planner omission');
      assert.strictEqual(integration.next.length, 5, 'public week planner recovers all five tasks');
      assert(integration.legal, 'public result respects windows and non-overlap');
      assert.deepStrictEqual(integration.repeat, integration.next, 'public planner is deterministic');
      console.log(`  Graph integration: 4 -> 5 tasks, ${integration.diagnostics.probes} probes, ${integration.elapsed.toFixed(1)}ms`);

      const holistic = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const graph = improveFastGraphWeek;
        try {
          const specs = [
            [90, 570, 720, 0, [1, 2, 3]], [90, 540, 660, 1, [1, 2]],
            [90, 630, 720, 1, [1, 2, 3]], [30, 600, 660, 0, [1, 2]],
            [30, 570, 720, 2, [1, 2, 3]], [90, 540, 660, 1, [1, 2]],
            [60, 630, 720, 1, [1, 2, 3]]
          ];
          const data = specs.map(([durationMinutes, allowedTimeStart, allowedTimeEnd, priority, allowedWeekdays], i) => ({
            ...base, hid: `week-${i}`, name: `week-${i}`, type: 'task', target: null,
            dueDate: dayStart(now) + 2 * 86400000, earlyWindowDays: 2,
            durationMinutes, allowedTimeStart, allowedTimeEnd, priority, allowedWeekdays
          }));
          const rows = week => week.days.map(day => day.timeline.filter(row => row.kind === 'fill')
            .map(row => [row.i, (row.start - day.dayBase) / 60000, (row.end - day.dayBase) / 60000]));
          improveFastGraphWeek = () => ({});
          const seed = rows(buildWeekAgenda(data, settings, 7));
          improveFastGraphWeek = graph;
          const started = performance.now();
          const week = buildWeekAgenda(data, settings, 7);
          const elapsed = performance.now() - started;
          const result = rows(week);
          const repeat = rows(buildWeekAgenda(data, settings, 7));
          improveFastGraphWeek = (...args) => graph(...args, { maxEvaluations: 0 });
          const exhausted = rows(buildWeekAgenda(data, settings, 7));
          const legal = result.every((day, offset) => day.every(([i, start, end], j) => {
            const spec = specs[i];
            return offset <= 2 && spec[4].includes(offset + 1) && start >= spec[1]
              && end <= spec[2] && end - start === spec[0] && (!j || day[j - 1][2] <= start);
          }));
          return { seed, result, repeat, exhausted, legal, elapsed, diagnostics: week.fastWeekGraphDiagnostics };
        } finally { globalThis.Date = RealDate; improveFastGraphWeek = graph; }
      }, { base: baseHabit({}), settings });
      assert.strictEqual(holistic.seed.flat().length, 6, 'day-local seed misses a task');
      assert.strictEqual(holistic.result.flat().length, 7, 'whole-week search recovers the seventh task');
      assert.strictEqual(new Set(holistic.result.flat().map(row => row[0])).size, 7, 'one-shot tasks are not duplicated across days');
      assert(holistic.legal, 'whole-week result respects hours, weekdays, duration, early/deadline window and non-overlap');
      assert.deepStrictEqual(holistic.result, holistic.repeat, 'whole-week graph is deterministic');
      assert.deepStrictEqual(holistic.seed, holistic.exhausted, 'zero week-search budget preserves seed');
      assert(holistic.diagnostics.evaluated <= 8 && holistic.diagnostics.depth <= 3, 'whole-week search is bounded');

      const cadence = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const data = [
            { ...base, hid: 'sparse', name: 'Sparse', target: 3, durationMinutes: 60, allowedTimeStart: 540, allowedTimeEnd: 600 },
            { ...base, hid: 'daily', name: 'Daily', target: 1, durationMinutes: 30, allowedTimeStart: 600, allowedTimeEnd: 630 },
            { ...base, hid: 'work', name: 'Work', target: 1, durationMinutes: 60, breakable: true, minChunkMinutes: 30, allowedTimeStart: 630, allowedTimeEnd: 720 }
          ];
          const week = buildWeekAgenda(data, settings, 7);
          return week.days.map(day => day.timeline.filter(row => row.kind === 'fill')
            .map(row => [row.i, (row.end - row.start) / 60000]));
        } finally { globalThis.Date = RealDate; }
      }, { base: baseHabit({}), settings });
      assert.deepStrictEqual(cadence.flatMap((day, i) => day.some(row => row[0] === 0) ? [i] : []), [0, 3, 6],
        'scarcity repair and whole-week search preserve sparse cadence');
      assert(cadence.every(day => day.filter(row => row[0] === 1).length === 1), 'daily occurrences remain independent');
      assert(cadence.every(day => day.filter(row => row[0] === 2).reduce((sum, row) => sum + row[1], 0) === 60),
        'whole-week search retains the breakable budget on each day');
      console.log(`  Week graph: 6 -> 7 tasks, ${holistic.diagnostics.evaluated} complete weeks, ${holistic.elapsed.toFixed(1)}ms`);

      const altVenue = await page.evaluate(({ base }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const locSettings = {
            preset: 'todayFirst', showWeekOnHome: true, agendaOptimizer: false, focus: 'balanced',
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
            showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
            showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
            defaultTravelMode: 'walking',
            blockedTimes: [
              { label: 'night', days: [], start: 0, end: 540 },
              { label: 'end', days: [], start: 720, end: 1440 }
            ],
            locations: [
              { id: 'near', name: 'Near', lat: 40.700, lng: -74.000, allowedTimeStart: 540, allowedTimeEnd: 720, closedDays: [1] },
              { id: 'far', name: 'Far', lat: 40.701, lng: -74.001, allowedTimeStart: 540, allowedTimeEnd: 720 }
            ]
          };
          const data = [{
            ...base, hid: 'multi-loc', name: 'multi-loc', type: 'keepup', target: 1, priority: 0,
            durationMinutes: 10, locationIds: ['near', 'far'], anywhereAllowed: false
          }];
          const week = buildWeekAgenda(data, locSettings, 1);
          const fills = week.days[0].timeline.filter(row => row.kind === 'fill');
          return { count: fills.length, loc: fills[0] && fills[0].locationId };
        } finally { globalThis.Date = RealDate; }
      }, { base: baseHabit({}) });
      assert.strictEqual(altVenue.count, 1, 'closed nearest venue still places via an open alternative');
      assert.strictEqual(altVenue.loc, 'far', 'open alternative venue is selected');

      const missedPaint = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const graph = improveFastGraphWeek;
        let weekGraphCalls = 0;
        improveFastGraphWeek = (...args) => { weekGraphCalls += 1; return graph(...args); };
        try {
          const data = Array.from({ length: 8 }, (_, i) => ({
            ...base, hid: `missed-${i}`, name: `missed-${i}`, type: 'task', target: null,
            dueDate: dayStart(now) + 86400000, earlyWindowDays: 1, durationMinutes: 30,
            allowedTimeStart: 540, allowedTimeEnd: 720, priority: 2
          }));
          const projection = computePlannerExpectationMap(data, settings, 7);
          const skipped = buildWeekAgenda(data, settings, 7, { fastGraph: false });
          return {
            weekGraphCalls,
            hidCount: Object.values(projection).reduce((n, hids) => n + (hids ? hids.length : 0), 0),
            skippedEvaluated: skipped.fastWeekGraphDiagnostics && skipped.fastWeekGraphDiagnostics.evaluated
          };
        } finally { globalThis.Date = RealDate; improveFastGraphWeek = graph; }
      }, { base: baseHabit({}), settings });
      assert.strictEqual(missedPaint.weekGraphCalls, 0, 'missed-item projection must not run the week-graph search on the UI thread');
      assert.strictEqual(missedPaint.skippedEvaluated, 0, 'fastGraph:false skips whole-week search');
      assert(missedPaint.hidCount >= 0, 'projection still returns a hid map');

      const offMain = await page.evaluate(async ({ base, settings }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const data = [{
            ...base, hid: 'off-main', name: 'off-main', type: 'task', target: null,
            dueDate: dayStart(now), durationMinutes: 30, allowedTimeStart: 540, allowedTimeEnd: 720
          }];
          const sync = buildWeekAgenda(data, { ...settings, agendaOptimizer: false }, 7);
          const lean = typeof leanAgendaWeek === 'function' ? leanAgendaWeek(sync) : null;
          let worker = null;
          if (typeof buildWeekAgendaOffMain === 'function') {
            worker = await buildWeekAgendaOffMain(data, { ...settings, agendaOptimizer: false }, 7, 'fast');
          }
          return {
            syncAlgo: sync.fastPlannerAlgorithm,
            leanAlgo: lean && lean.fastPlannerAlgorithm,
            workerAlgo: worker && worker.fastPlannerAlgorithm,
            workerOptimized: Boolean(worker && worker.optimized)
          };
        } finally { globalThis.Date = RealDate; }
      }, { base: baseHabit({}), settings });
      assert.strictEqual(offMain.syncAlgo, 'bounded-state-graph', 'optimizer-off sync week uses the Fast graph');
      assert.strictEqual(offMain.leanAlgo, 'bounded-state-graph', 'lean cache keeps Fast graph provenance');
      assert.strictEqual(offMain.workerAlgo, 'bounded-state-graph', 'optimizer-off worker week uses the Fast graph');
      assert.strictEqual(offMain.workerOptimized, false, 'optimizer-off worker is not marked as GLPK');
    }

    // ── Section 2: Fast planner specialization (from fast-planner-specialization-test.js) ──
    console.log('\n[2/3] Fast planner specialization');
    await resetPage();
    {
      const now = new Date('2026-09-14T09:00:00-04:00').getTime();
      const day = now - 9 * 3600000;
      const deadlineSettings = openEveningSettings({
        blockedTimes: [
          { label: 'night', days: [], start: 0, end: 540 },
          { label: 'end', days: [], start: 720, end: 1440 }
        ]
      });
      const later = baseHabit({
        hid: 'later', name: 'Later', type: 'task', target: null,
        dueDate: day + 86400000, earlyWindowDays: 1, delayAllowanceDays: 0, createdAt: day - 86400000,
        durationMinutes: 60, allowedTimeStart: 600, allowedTimeEnd: 660, priority: 2
      });
      const urgent = baseHabit({
        hid: 'urgent', name: 'Urgent', type: 'task', target: null,
        dueDate: day, earlyWindowDays: 0, delayAllowanceDays: 0, createdAt: day - 86400000,
        durationMinutes: 120, allowedTimeStart: 540, allowedTimeEnd: 720, priority: 2
      });
      for (const priority of [2, 0]) {
        const data = [{ ...later, priority }, urgent];
        const result = await runPlannerPair(page, data, deadlineSettings, now, 2, true);
        for (const mode of ['fast', ...(glpkOk ? ['glpk'] : [])]) {
          const r = result[mode];
          if (mode === 'glpk') assert(r.optimized, 'deadline witness uses a real GLPK solution');
          assert.strictEqual(r.days[0].Urgent, 120, mode + ' recovers due-today work without dropping higher-priority early work');
          assert.strictEqual(r.days[1].Later, 60, mode + ' retains early work on its deadline day');
          assert.strictEqual(r.rows[0].find(row => row.i === 1).start, now, 'urgent uses the contiguous morning slot');
          assert.strictEqual(r.rows[1].find(row => row.i === 0).start, day + 86400000 + 600 * 60000,
            'blocker moves to a valid window tomorrow');
        }
        const repeated = await runPlannerPair(page, data, deadlineSettings, now, 2, true);
        assert.deepStrictEqual(repeated.fast, result.fast, 'deadline recovery is deterministic');
      }
      const reserve = baseHabit({
        hid: 'reserve', name: 'Protected work', type: 'keepup', target: 1,
        durationMinutes: 120, breakable: true, minChunkMinutes: 60, priority: 2,
        allowedTimeStart: 540, allowedTimeEnd: 720, createdAt: day - 86400000
      });
      const protectedResult = await runPlannerPair(page, [later, urgent, reserve], deadlineSettings, now, 2);
      const appointment = {
        ...later, hid: 'fixed', name: 'Fixed appointment', dueDate: day,
        eventTime: day + 600 * 60000, earlyWindowDays: 0
      };
      const fixedResult = await runPlannerPair(page, [appointment, urgent], deadlineSettings, now, 2, true);
      const noAlternative = await runPlannerPair(page,
        [{ ...later, dueDate: day, earlyWindowDays: 0, priority: 0 }, urgent], deadlineSettings, now, 2);
      for (const mode of ['fast', ...(glpkOk ? ['glpk'] : [])]) {
        assert.strictEqual(protectedResult[mode].days[0]['Protected work'], 120,
          mode + ' deadline recovery preserves equal-priority breakable protection');
        assert(!protectedResult[mode].days[0].Urgent, 'no urgent insertion through protected time');
        const fixed = fixedResult[mode].rows[0].find(row => row.kind === 'scheduled');
        assert(fixed && fixed.start === appointment.eventTime, 'fixed appointment retains its literal clock');
        assert(!fixedResult[mode].days[0].Urgent, 'fixed appointment cannot be moved for the deadline');
        assert.strictEqual(noAlternative[mode].days[0].Later, 60, 'higher-priority blocker retains its deadline');
        assert(!noAlternative[mode].days[0].Urgent, 'repair cannot park a blocker beyond its last day');
      }
      await page.evaluate(() => {
        const original = insertUnplacedFastGraphChoices;
        window.deadlineRepairProbes = [];
        insertUnplacedFastGraphChoices = (...args) => {
          const budget = args[5];
          const before = budget.remaining;
          const accepted = original(...args);
          window.deadlineRepairProbes.push({ accepted, spent: before - budget.remaining, left: budget.remaining });
          return accepted;
        };
        window.restoreDeadlineRepair = () => { insertUnplacedFastGraphChoices = original; };
      });
      try {
        const pair = [
          { ...later, hid: 'early-a', name: 'Early A', durationMinutes: 30, allowedTimeStart: 570, allowedTimeEnd: 600 },
          { ...later, hid: 'early-b', name: 'Early B', durationMinutes: 30, allowedTimeStart: 630, allowedTimeEnd: 660 },
          { ...urgent, durationMinutes: 150 }
        ];
        const recovered = await runPlannerPair(page, pair, deadlineSettings, now, 2, true);
        assert.strictEqual(recovered.fast.days[0].Urgent, 150, 'two blockers release the contiguous deadline slot');
        assert.strictEqual(recovered.fast.days[1]['Early A'], 30, 'first blocker retained tomorrow');
        assert.strictEqual(recovered.fast.days[1]['Early B'], 30, 'second blocker retained tomorrow');
        const probes = await page.evaluate(() => window.deadlineRepairProbes);
        assert(probes.some(p => p.accepted > 0), 'bounded insertion/ejection recovers the pair without a week rebuild');
        assert(probes.every(p => p.spent <= 192 && p.left >= 0), 'all cheap repair probes share the deterministic cap');
        const repeated = await runPlannerPair(page, pair, deadlineSettings, now, 2, true);
        assert.deepStrictEqual(repeated.fast, recovered.fast, 'pair recovery is deterministic');
        const closed = {
          ...deadlineSettings,
          blockedTimes: [...deadlineSettings.blockedTimes, { label: 'tomorrow closed', days: [2], start: 540, end: 720 }]
        };
        const failed = await runPlannerPair(page, pair, closed, now, 2, true);
        assert(!failed.fast.days[0].Urgent, 'cannot evict blockers when neither destination is feasible');
        assert.strictEqual(failed.fast.days[0]['Early A'], 30, 'failed transaction retains first blocker');
        assert.strictEqual(failed.fast.days[0]['Early B'], 30, 'failed transaction retains second blocker');
      } finally { await page.evaluate(() => window.restoreDeadlineRepair()); }

      const transferGuards = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 14, 9).getTime();
        const ms = 86400000;
        globalThis.Date = class extends RealDate {
          constructor(...a) { super(...(a.length ? a : [now])); }
          static now() { return now; }
        };
        try {
          const day = dayStart(now);
          const check = (laterOffset, target = 2, type = 'keepup') => {
            const data = normalize([
              {
                ...base, hid: 'sparse', name: 'Sparse', type, target, lastLog: day - ms,
                logs: [day - ms], earlyWindowDays: 2, delayAllowanceDays: 0, durationMinutes: 30,
                allowedTimeStart: 570, allowedTimeEnd: 600
              },
              {
                ...base, hid: 'urgent', name: 'Urgent', type: 'task', target: null, dueDate: day,
                durationMinutes: 150, allowedTimeStart: 540, allowedTimeEnd: 720
              },
              {
                ...base, hid: 'neighbor', name: 'Neighbor', type: 'task', target: null, dueDate: day,
                durationMinutes: 30, allowedTimeStart: 690, allowedTimeEnd: 720
              }
            ]);
            save(data); saveSortSettings(settings); Object.assign(sortSettings, settings); beginPlannerSolveCaches(data);
            const dates = [day, day + ms, day + laterOffset * ms];
            const candidates = data.map((h, i) => ({
              h, i, priority: 2, urgency: 100,
              eligible: new Set(i === 0 ? dates : [day]), pinned: i === 2
            }));
            const states = dates.map(dayBase => createDayPlacementState(
              buildDayAgenda(data, settings, dayBase, { weekMode: true, now }), settings, { dayBase, now, weekMode: true }
            ));
            const put = (state, c) => {
              const fill = { h: c.h, i: c.i, priority: 2 };
              const fit = tryPlaceOnDay(state, fill, { settings, allowNetwork: false });
              if (!fit) throw new Error('transfer guard fixture cannot fit');
              commitPlacement(state, fill, fit); syncDayAgendaItemsFromFills(state);
            };
            put(states[0], candidates[0]); put(states[0], candidates[2]); put(states[2], candidates[0]);
            const before = JSON.stringify(states.map(s => s.fills));
            const clock = state => {
              const e = state.fills.find(e => e.fill.i === 2);
              return [e.fit.placeStart, e.fit.placeEnd, e.fit.locId];
            };
            const neighbor = JSON.stringify(clock(states[0]));
            const budget = { remaining: 192, searches: 0, accepted: 0 };
            const accepted = insertUnplacedFastGraphChoices([candidates[1]], candidates, states, settings, c => c.pinned, budget);
            return {
              accepted, unchanged: before === JSON.stringify(states.map(s => s.fills)),
              neighbor: neighbor === JSON.stringify(clock(states[0])),
              sparse: states.map(s => s.fills.filter(e => e.fill.i === 0).length), remaining: budget.remaining
            };
          };
          return { valid: check(3), invalid: check(2), early: check(4, 3), earlyReduce: check(4, 3, 'reduce') };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); }
      }, { base: baseHabit({ priority: 2, createdAt: day - 86400000 }), settings: deadlineSettings });
      assert.strictEqual(transferGuards.valid.accepted, 1, 'sparse blocker can move when subsequent cadence remains valid');
      assert.deepStrictEqual(transferGuards.valid.sparse, [0, 1, 1], 'both sparse occurrences survive');
      assert(transferGuards.valid.neighbor, 'pinned neighbor retains its clock and venue during ejection');
      assert.strictEqual(transferGuards.invalid.accepted, 0, 'reject moving a sparse blocker too close to its next occurrence');
      assert(transferGuards.invalid.unchanged, 'cadence rejection leaves the incumbent untouched');
      assert.strictEqual(transferGuards.early.accepted, 1, 'initial early-window permission survives cadence validation');
      assert.strictEqual(transferGuards.earlyReduce.accepted, 1, 'reduce keeps initial early-window permission during transfer');

      const controls = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new Date(2026, 8, 14, 9).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const dayBase = dayStart(now);
        try {
          const h = {
            ...base, hid: 'pool', name: 'Pool', type: 'task', target: null, breakable: true, durationMinutes: 60, minChunkMinutes: 15,
            dueDate: dayBase + 86400000, earlyWindowDays: 1, allowedTimeStart: 540, allowedTimeEnd: 660
          };
          const c = { h, i: 0, priority: 2, eligible: new Set([dayBase, dayBase + 86400000]) };
          const state = createDayPlacementState(buildDayAgenda([h], settings, dayBase), settings, { now, dayBase, weekMode: true });
          const fill = { h, i: 0, priority: 2, chunkMinutes: 30, chunkIndex: 0, placeKey: '0:0' };
          const fit = tryPlaceOnDay(state, fill, { settings, allowNetwork: false });
          commitPlacement(state, fill, fit);
          const agendaBefore = JSON.stringify(state.day.agendaItems);
          const replay = rebuildDayFromFills(state, [fill], [c], { settings, allowNetwork: false });
          const replayIsolated = JSON.stringify(state.day.agendaItems) === agendaBefore;
          const reservations = dailyBreakableReservations(state, [c]);
          let cached, edited, venueFresh, blocksFresh;
          const dynamic = { ...base, hid: 'window', allowedTimeStart: 547, allowedTimeEnd: 554 };
          const loc = { id: 'home', name: 'Home', lat: 40.7, lng: -74, allowedTimeStart: 540, allowedTimeEnd: 660 };
          beginPlannerSolveCaches([dynamic]);
          try {
            const first = fillDayWindows(dynamic, dayBase, 'home'); first[0].start = 0;
            cached = fillDayWindows(dynamic, dayBase, 'home')[0].start;
            const win = resolveLocationWindow(loc, 1); win.start = 0; venueFresh = resolveLocationWindow(loc, 1).start;
            const blocked = agendaBlockedIntervals(dateKey(dayBase), settings, dayBase, dayBase + 86400000); blocked[0].end = 0;
            blocksFresh = agendaBlockedIntervals(dateKey(dayBase), settings, dayBase, dayBase + 86400000)[0].end > 0;
          } finally { endPlannerSolveCaches(); }
          dynamic.allowedTimeStart = 548;
          beginPlannerSolveCaches([dynamic]);
          try { edited = fillDayWindows(dynamic, dayBase, 'home')[0].start; } finally { endPlannerSolveCaches(); }
          const originalTravel = travelEdgeBetweenIds;
          let routeCalls = 0;
          travelEdgeBetweenIds = (...args) => { routeCalls++; return originalTravel(...args); };
          try {
            const registry = Array.from({ length: 3 }, (_, i) => ({ id: 'site' + i, name: 'Site' + i, lat: 40.7 + i * 0.001, lng: -74 }));
            routeCandidateOrders({
              ...state, registry, seedLocId: 'site0',
              fills: Array.from({ length: 16 }, (_, i) => ({
                fill: { h: { ...base, hid: 'route' + i, locationIds: ['site' + i % 3] }, i },
                fit: { placeStart: now + i * 60000, placeEnd: now + (i + 1) * 60000 }
              }))
            });
          } finally { travelEdgeBetweenIds = originalTravel; }
          const values = [3, 1, 1, 2, NaN];
          return {
            replayIsolated, replayMinutes: placedBreakableMinutes(replay, 0), reservations: reservations.length, cached, edited,
            venueFresh, blocksFresh, dayBase, routeCalls, percentile: weatherPercentile(2, values),
            zoneDay: weatherDayKey(new RealDate('2026-09-14T01:00:00Z').getTime(), 'America/New_York')
          };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); }
      }, { base: baseHabit({}), settings: openEveningSettings({ blockedTimes: [{ label: 'night', days: [], start: 0, end: 540 }, { label: 'end', days: [], start: 1080, end: 1440 }] }) });
      assert.strictEqual(controls.replayMinutes, 30, 'task replay preserves day allocation from the shared lifetime pool');
      assert(controls.replayIsolated, 'speculative rebuild does not modify incumbent day items');
      assert.strictEqual(controls.reservations, 0, 'one-shot split task does not create daily reservations');
      assert.strictEqual(controls.cached, controls.dayBase + 547 * 60000, 'window cache cannot be changed by a caller');
      assert.strictEqual(controls.edited, controls.dayBase + 548 * 60000, 'a new solve observes edits to the same item');
      assert.strictEqual(controls.venueFresh, 540, 'venue cache cannot be changed by a caller');
      assert(controls.blocksFresh, 'blocked cache cannot be changed by a caller');
      assert(controls.routeCalls <= 512, `route transitions are reused: ${controls.routeCalls} lookups`);
      assert.strictEqual(controls.percentile, 2 / 3, 'binary percentile retains duplicate/NaN semantics');
      assert.strictEqual(controls.zoneDay, '2026-09-13', 'weather formatter respects timezone boundaries');

      const expected = { 'selection-trap': 165, 'long-block-trap': 270, 'short-hole-trap': 255 };
      for (const s of qualityScenarios().filter(s => s.id in expected || ['mixed-35', 'mixed-50'].includes(s.id))) {
        const result = await page.evaluate(runPlannerQualityScenario, { scenario: s, workerSource, engines: ['fast'], repeat: true });
        const [first, repeat] = result.engines.fast;
        assert.deepStrictEqual([...first.violations, ...independentViolations(s, first)], [], s.id + ' must be legal');
        assert.deepStrictEqual(repeat.rows, first.rows, s.id + ' is deterministic');
        if (s.id in expected) assert(first.workMinutes >= expected[s.id], s.id + ' repairs the valid GLPK selection witness');
        assert(first.selection.probes <= 768 && first.graph.probes <= 768, 'insertion and selection share the whole-build probe budget');
        if (s.id in expected) assert(first.selection.accepted > 0, 'crowded day changes its selected subset');
      }
      console.log('  ok: specialization, transfer guards, task pools, selection recovery & complex-week legality');
    }

    // ── Section 3: Evening packing (from fast-evening-packing-test.js) ──
    console.log('\n[3/3] Fast evening packing & weather/travel tradeoffs');
    await resetPage();
    {
      const scenario = eveningPackingScenario();
      const result = await page.evaluate(runPlannerQualityScenario, { scenario, workerSource, repeat: true });
      for (const mode of ['fast', 'exact']) {
        const [first, repeat] = result.engines[mode];
        if (mode === 'exact') assert(first.optimized, 'reference must be a real GLPK incumbent');
        assert.deepStrictEqual(first.violations, [], mode + ' shared feasibility');
        assert.deepStrictEqual(independentViolations(scenario, first), [], mode + ' independent legality');
        const today = first.rows.filter(r => r.day === 0 && r.kind === 'fill');
        assert.strictEqual(today.length, 9, mode + ' fits all nine evening items');
        const outdoor = today.find(r => r.hid === 'outdoor');
        const errand = today.find(r => r.hid === 'errand');
        const day = scenario.now - 1108 * 60000;
        assert(outdoor.end <= day + 1200 * 60000, 'outdoor work stays before hard weather cutoff');
        assert(errand.end <= day + 1200 * 60000, 'errand finishes before venue closes');
        assert(first.rows.filter(r => r.day === 0 && r.kind === 'travel').length >= 2, 'both directions of travel are retained');
        if (mode === 'fast') {
          assert.deepStrictEqual(repeat.rows, first.rows, 'Fast is deterministic');
          assert(first.graph.probes <= 768, 'same whole-build probe budget');
        }
      }

      const late = lateEveningPackingScenario();
      const recovered = await page.evaluate(runPlannerQualityScenario, { scenario: late, workerSource, repeat: true });
      for (const [mode, runs] of Object.entries(recovered.engines)) {
        for (const r of runs) {
          assert.deepStrictEqual(r.violations, [], mode + ' late shared legality');
          assert.deepStrictEqual(independentViolations(late, r), [], mode + ' late independent legality');
          assert.strictEqual(r.rows.filter(x => x.day === 0 && x.kind === 'fill').length, 9, mode + ' late packs nine');
          assert.strictEqual(r.rows.filter(x => x.hid === 'errand').length, 1, 'move, never duplicate the errand');
          assert(r.rows.find(x => x.day === 0 && x.hid === 'outdoor').end <= late.dayBase + 1200 * 60000);
          assert(r.rows.find(x => x.day === 0 && x.hid === 'errand').end <= late.dayBase + 1260 * 60000);
          if (mode === 'fast') assert(r.graph.probes <= 768, 'recovery shares the existing budget');
          else assert(r.optimized, 'late reference really uses GLPK');
        }
        if (mode === 'fast') assert.deepStrictEqual(runs[0].rows, runs[1].rows, 'late Fast deterministic');
      }
      assert(recovered.engines.fast[0].todayChoices.accepted > 0, 'packed-week recovery is exercised');

      const oneWay = lateEveningPackingScenario();
      oneWay.id = 'late-evening-preserve-cheaper-future-route';
      oneWay.settings.blockedTimes = oneWay.settings.blockedTimes.filter(b => b.label !== 'sleep');
      oneWay.settings.agendaScoreWeights = { travel: 100 };
      delete oneWay.dayMinutes.errand;
      const kept = await page.evaluate(runPlannerQualityScenario, { scenario: oneWay, workerSource, engines: ['fast'], repeat: false });
      const protectedRun = kept.engines.fast[0];
      assert.deepStrictEqual(protectedRun.violations, []);
      assert.deepStrictEqual(independentViolations(oneWay, protectedRun), []);
      assert(!protectedRun.rows.some(r => r.hid === 'errand' && r.day === 0),
        'an expensive extra round trip cannot outweigh the saved clock/day delay');
      assert.strictEqual(protectedRun.rows.filter(r => r.hid === 'errand').length, 1);

      const closing = closingErrandWeatherScenario();
      const closingResult = await page.evaluate(runPlannerQualityScenario, { scenario: closing, workerSource, repeat: true });
      for (const [mode, runs] of Object.entries(closingResult.engines)) {
        for (const r of runs) {
          if (mode === 'exact') assert(r.optimized, 'closing-venue reference really uses GLPK');
          assert.deepStrictEqual(r.violations, [], mode + ' closing shared legality');
          assert.deepStrictEqual(independentViolations(closing, r), [], mode + ' closing independent legality');
          const today = r.rows.filter(row => row.day === 0 && row.kind === 'fill');
          assert.strictEqual(today.length, 5, mode + ' fits the five outstanding items');
          assert(!today.some(row => row.hid === 'wash'), 'completed wash is not a pending placement');
          const walk = today.find(row => row.hid === 'walk');
          const errand = today.find(row => row.hid === 'errand');
          assert.strictEqual(walk.start, closing.now, 'retain the best weather slot');
          assert(errand.start >= walk.end + 6 * 60000, 'errand follows walk with outbound travel');
          assert(errand.end <= closing.dayBase + 1230 * 60000, 'errand finishes before closing');
          assert.strictEqual(r.rows.filter(row => row.hid === 'errand').length, 1, 'transfer never duplicates errand');
          if (mode === 'fast') assert(r.graph.probes <= 768, 'rejected proposals share the existing budget');
        }
        if (mode === 'fast') assert.deepStrictEqual(runs[0].rows, runs[1].rows, 'closing recovery deterministic');
      }
      assert(closingResult.engines.fast[0].todayChoices.accepted > 0, 'weather-preserving alternative is searched');

      const shortTrip = closingErrandWeatherScenario();
      shortTrip.settings.blockedTimes = shortTrip.settings.blockedTimes.filter(b => b.label !== 'sleep')
        .map(({ locationId, ...block }) => block);
      const tripResult = await page.evaluate(runPlannerQualityScenario, { scenario: shortTrip, workerSource, repeat: false });
      for (const [mode, [r]] of Object.entries(tripResult.engines)) {
        assert.deepStrictEqual(r.violations, []);
        assert.deepStrictEqual(independentViolations(shortTrip, r), [], mode + ' short extra trip is legal');
        assert(r.rows.some(row => row.hid === 'errand' && row.day === 0),
          mode + ' short round trip is worth avoiding the wait for a cheaper future visit');
      }
      assert(tripResult.engines.fast[0].todayChoices.accepted > 0, 'weighted travel tradeoff is exercised');

      for (const zeroDelay of [false, true]) {
        const costly = closingErrandWeatherScenario();
        costly.settings.blockedTimes = costly.settings.blockedTimes.filter(b => b.label !== 'sleep')
          .map(({ locationId, ...block }) => block);
        if (zeroDelay) costly.settings.agendaScoreWeights = { day: 0, asap: 0 };
        else costly.settings.travel['home|shop'].seconds = 12 * 60;
        delete costly.dayMinutes.errand;
        const checked = await page.evaluate(runPlannerQualityScenario, { scenario: costly, workerSource, engines: ['fast'], repeat: false });
        const r = checked.engines.fast[0];
        assert.deepStrictEqual(r.violations, []);
        assert.deepStrictEqual(independentViolations(costly, r), []);
        assert(!r.rows.some(row => row.hid === 'errand' && row.day === 0), zeroDelay
          ? 'zero delay weights cannot pay for extra travel'
          : 'a longer trip defers under the ordinary default weights');
        assert.strictEqual(r.rows.filter(row => row.hid === 'errand').length, 1);
        assert.deepStrictEqual(r.totals, tripResult.engines.fast[0].totals, 'tradeoff retains every weekly minute');
      }

      const sourceVenues = await page.evaluate(({ scenario, base }) => {
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [scenario.now])); }
          static now() { return scenario.now; }
        };
        const day = scenario.dayBase + 86400000;
        const settings = scenario.settings;
        const data = normalize([
          {
            ...base, hid: 'source-errand', name: 'Synthetic source errand', type: 'task', target: null,
            dueDate: day, earlyWindowDays: 1, durationMinutes: 30, allowedTimeStart: 600, allowedTimeEnd: 1230,
            anywhereAllowed: false, locationIds: ['shop']
          },
          {
            ...base, hid: 'source-neighbor', name: 'Synthetic source neighbor', target: 1, durationMinutes: 10,
            allowedTimeStart: 631, allowedTimeEnd: 641, anywhereAllowed: true, locationIds: ['home', 'shop'],
            locationPrefs: { home: 'little', shop: 'little' }
          }
        ]);
        save(data); saveSortSettings(settings); Object.assign(sortSettings, settings);
        beginPlannerSolveCaches(data);
        try {
          const state = createDayPlacementState(buildDayAgenda(data, settings, day, { weekMode: true, now: scenario.now }),
            settings, { dayBase: day, now: scenario.now, weekMode: true });
          for (let i = 0; i < data.length; i++) {
            const fill = { h: data[i], i, priority: 2 };
            const fit = tryPlaceOnDay(state, fill, { settings, allowNetwork: false });
            if (!fit) throw new Error('source venue fixture failed');
            commitPlacement(state, fill, fit);
          }
          reconcileCommittedTravel(state);
          const neighbor = state.fills.find(e => e.fill.i === 1);
          const before = JSON.stringify(state.fills);
          const frozen = fastLinkedGroupBase(state, new Set(['source-errand']));
          const flexible = fastLinkedGroupBase(state, new Set(['source-errand']), { keepLocations: false });
          if (frozen) reconcileCommittedTravel(frozen);
          if (flexible) reconcileCommittedTravel(flexible);
          const protectedRecovery = [];
          for (const protection of ['plan', 'weather']) {
            const cfg = {
              ...settings,
              _weatherContext: {
                ...settings._weatherContext,
                locks: protection === 'weather'
                  ? [{ hid: 'source-neighbor', start: neighbor.fit.placeStart, end: neighbor.fit.placeEnd, locationId: 'shop' }] : []
              }
            };
            const candidates = data.map((h, i) => ({
              h, i, priority: h.priority, urgency: 100,
              pinned: protection === 'plan' && i === 1, pinnedDay: i === 1 ? day : null,
              eligible: new Set(i === 0 ? [scenario.dayBase, day] : [day])
            }));
            const today = createDayPlacementState(buildDayAgenda(data, cfg, scenario.dayBase, { weekMode: true, now: scenario.now }),
              cfg, { dayBase: scenario.dayBase, now: scenario.now, weekMode: true });
            const later = cloneFastGraphState(state); later.settings = cfg;
            const diagnostics = improveFastGraphTodayChoices(candidates, [today, later], cfg, { maxProbes: 96 });
            const retained = later.fills.find(e => e.fill.i === 1);
            protectedRecovery.push({
              protection, accepted: diagnostics.accepted,
              transferred: today.fills.some(e => e.fill.i === 0), location: retained?.fit.locId,
              start: retained?.fit.placeStart, end: retained?.fit.placeEnd
            });
          }
          return {
            originalLocation: neighbor.fit.locId, originalStart: neighbor.fit.placeStart,
            originalEnd: neighbor.fit.placeEnd, protectedRecovery,
            frozenLocation: frozen?.fills[0].fit.locId, flexibleLocation: flexible?.fills[0].fit.locId,
            flexibleStart: flexible?.fills[0].fit.placeStart, remainingCount: flexible?.fills.length,
            unchanged: JSON.stringify(state.fills) === before
          };
        } finally { endPlannerSolveCaches(); globalThis.Date = RealDate; }
      }, { scenario: closing, base: baseHabit({}) });
      assert.strictEqual(sourceVenues.originalLocation, 'shop');
      assert.strictEqual(sourceVenues.frozenLocation, 'shop', 'coupled-group replay freezes neighboring venues');
      assert.strictEqual(sourceVenues.flexibleLocation, 'home', 'ordinary source may drop the errand detour');
      assert.strictEqual(sourceVenues.flexibleStart, sourceVenues.originalStart, 'source clock stays fixed');
      assert.strictEqual(sourceVenues.remainingCount, 1, 'remove only the transferred occurrence');
      assert(sourceVenues.unchanged, 'source replay is transactional');
      for (const r of sourceVenues.protectedRecovery) {
        assert(r.transferred && r.accepted === 1, r.protection + ' neighbor must not block a legal errand transfer');
        assert.strictEqual(r.location, 'shop', r.protection + ' source venue is frozen during replay');
        assert.strictEqual(r.start, sourceVenues.originalStart);
        assert.strictEqual(r.end, sourceVenues.originalEnd);
      }

      const tight = closingErrandWeatherScenario();
      tight.data.find(h => h.hid === 'critical').allowedTimeEnd = 1213;
      delete tight.dayMinutes.errand;
      const rejected = await page.evaluate(runPlannerQualityScenario, { scenario: tight, workerSource, engines: ['fast'], repeat: false });
      const tightRun = rejected.engines.fast[0];
      assert.deepStrictEqual(tightRun.violations, []);
      assert.deepStrictEqual(independentViolations(tight, tightRun), []);
      assert(!tightRun.rows.some(row => row.hid === 'errand' && row.day === 0),
        'equal-work transfer waits when weather loss outweighs the timing benefit');
      assert.strictEqual(tightRun.rows.find(row => row.hid === 'walk' && row.day === 0).start, tight.now);
      assert(tightRun.graph.probes <= 768, 'failed alternative search stays bounded');

      const mild = closingErrandWeatherScenario();
      mild.settings.agendaScoreWeights = { day: 2 };
      mild.data.find(h => h.hid === 'critical').allowedTimeEnd = 1213;
      mild.settings.weatherProfiles[0].rules[0].importance = 'low';
      mild.settings.weatherProfiles[0].rules.push(
        { metric: 'uv_index', relative: 'low', hard: false, importance: 'high' },
        { metric: 'precipitation_probability', relative: 'low', hard: false, importance: 'high' }
      );
      for (const samples of [mild.settings._weatherContext.samples, mild.settings._weatherContext.places.home.samples]) {
        for (const sample of samples) { sample.uv_index = 1; sample.precipitation_probability = 0; }
      }
      const softened = await page.evaluate(runPlannerQualityScenario, { scenario: mild, workerSource, engines: ['fast'], repeat: true });
      for (const r of softened.engines.fast) {
        assert.deepStrictEqual(r.violations, []);
        assert.deepStrictEqual(independentViolations(mild, r), []);
        assert(r.rows.some(row => row.hid === 'errand' && row.day === 0), 'small soft weather loss can yield to timing');
        assert(r.rows.find(row => row.hid === 'walk' && row.day === 0).start > mild.now, 'weather preference can flex');
        assert.deepStrictEqual(r.totals, tightRun.totals, 'soft tradeoff retains all weekly work');
      }
      assert.deepStrictEqual(softened.engines.fast[0].rows, softened.engines.fast[1].rows);

      const selectionWeather = await page.evaluate(({ scenario, base }) => {
        const RealDate = Date;
        const day = scenario.dayBase;
        const now = day + 540 * 60000;
        globalThis.Date = class extends RealDate {
          constructor(...a) { super(...(a.length ? a : [now])); }
          static now() { return now; }
        };
        const run = mode => {
          const profiles = [{
            id: 'warm', name: 'Warm',
            rules: [{ metric: 'temperature_2m', relative: 'high', min: mode === 'hard' ? 21 : null, max: null, hard: mode === 'hard' }]
          }];
          const samples = Array.from({ length: 24 }, (_, i) => ({ ts: day + i * 3600000, temperature_2m: i === 9 ? 21 : 20, source: 'weekly' }));
          const cfg = {
            ...scenario.settings, lastKnownLocationId: 'home',
            locations: [{ id: 'home', name: 'Home', isHome: true, lat: 40.7, lng: -74 }, { id: 'shop', name: 'Shop', lat: 40.701, lng: -74 }],
            travel: { 'home|shop': { a: 'home', b: 'shop', seconds: 360, metres: 500, provider: 'manual', fetchedAt: now } },
            blockedTimes: [{ label: 'morning', days: [], start: 0, end: 540 }, { label: 'end', days: [], start: 672, end: 1440 }],
            weatherProfiles: profiles,
            _weatherContext: {
              profiles, samples, places: { home: { samples, timezone: 'America/New_York' } }, timezone: 'America/New_York',
              locks: mode === 'lock' ? [{ hid: 'selection-walk', start: now, end: now + 60 * 60000 }] : []
            }
          };
          const data = normalize([
            {
              ...base, hid: 'selection-walk', name: 'Synthetic walk', target: 1, priority: 2, durationMinutes: 60,
              logs: [day - 86400000], allowedTimeStart: 540, allowedTimeEnd: 672, locationIds: ['home'], anywhereAllowed: false,
              weatherProfileMode: 'profile', weatherProfileId: 'warm'
            },
            {
              ...base, hid: 'selection-errand', name: 'Synthetic errand', target: 1, priority: 2, durationMinutes: 60,
              logs: [day - 86400000], allowedTimeStart: 546, allowedTimeEnd: 606, locationIds: ['shop'], anywhereAllowed: false
            }
          ]);
          save(data); saveSortSettings(cfg); Object.assign(sortSettings, cfg); beginPlannerSolveCaches(data);
          try {
            const state = createDayPlacementState(buildDayAgenda(data, cfg, day, { weekMode: true, now }), cfg, { dayBase: day, now, weekMode: true });
            const candidates = data.map((h, i) => ({ h, i, priority: 2, urgency: 100, eligible: new Set([day]) }));
            const fit = tryPlaceOnDay(state, candidates[0], { settings: cfg, allowNetwork: false });
            if (!fit) throw new Error('weather selection fixture failed');
            commitPlacement(state, candidates[0], fit); syncDayAgendaItemsFromFills(state);
            const before = weatherPenaltyForFit(candidates[0], fit, state, cfg);
            const diagnostics = improveFastGraphDaySelections(candidates, [state], cfg, { maxProbes: 768 });
            const walk = state.fills.find(e => e.fill.i === 0);
            return {
              diagnostics, count: state.fills.length, minutes: state.fills.reduce((n, e) => n + e.fit.durMin, 0),
              walkStart: walk?.fit.placeStart, travel: dayRouteCostSeconds(state),
              weatherBefore: before, weatherAfter: weatherPenaltyForFit(walk.fill, walk.fit, state, cfg)
            };
          } finally { endPlannerSolveCaches(); }
        };
        try { return { soft: run('soft'), repeat: run('soft'), hard: run('hard'), lock: run('lock'), now }; }
        finally { globalThis.Date = RealDate; }
      }, { scenario: closing, base: baseHabit({}) });
      assert.strictEqual(selectionWeather.soft.count, 2, 'more work takes precedence over soft temperature preference');
      assert.strictEqual(selectionWeather.soft.minutes, 120, 'retain old work and add the missing hour');
      assert(selectionWeather.soft.weatherAfter > selectionWeather.soft.weatherBefore, 'test exercises a real soft weather deterioration');
      assert(selectionWeather.soft.travel > 0, 'more work can justify an added feasible trip');
      assert(selectionWeather.soft.diagnostics.accepted > 0);
      assert.deepStrictEqual(selectionWeather.soft, selectionWeather.repeat, 'weather selection remains deterministic');
      for (const mode of ['hard', 'lock']) {
        assert.strictEqual(selectionWeather[mode].count, 1, mode + ' cannot be traded for more work');
        assert.strictEqual(selectionWeather[mode].walkStart, selectionWeather.now);
        assert.strictEqual(selectionWeather[mode].diagnostics.accepted, 0);
      }
      for (const mode of ['soft', 'hard', 'lock']) assert(selectionWeather[mode].diagnostics.probes <= 768);

      const guard = await page.evaluate(() => {
        const day = dayStart(Date.now());
        const h = { hid: 'due', type: 'keepup', target: 3, lastLog: day - 4 * 86400000, logs: [] };
        const c = { h, i: 0, priority: 2 };
        const state = (dayBase, amount = 1) => ({ dayBase, fills: Array.from({ length: amount }, () => ({ fill: { h, i: 0 }, fit: { durMin: 30 } })) });
        return {
          postponed: fastGraphReplayRetainsWork([state(day), state(day + 86400000, 0)], [state(day, 0), state(day + 86400000)], [c]),
          retained: fastGraphReplayRetainsWork([state(day)], [state(day)], [c]),
          dropped: fastGraphReplayRetainsWork([state(day)], [state(day, 0)], [c])
        };
      });
      assert(!guard.postponed, 'a weekly count cannot conceal postponing a due occurrence');
      assert(guard.retained && !guard.dropped, 'replay retains all previously selected work');
      console.log('  ok: evening packing, weather/travel tradeoffs, venue replay & retention guard');
    }

    console.log('\nPASS — fast graph core verified');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
