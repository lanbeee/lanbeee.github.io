// Consolidated GLPK Internals & Hours Repair test suite:
//   1. Overlap clique reformulation (51,200 subsets, dense compression, solver status & polish)
//   2. Mixed-35 & mixed-50 GLPK quality regression (guarded by glpkOk)
//   3. GLPK seed-pack witness (9 cases: core repro, shuffled, uneven, travel, direct link,
//      single-start negative control, witness-incomplete relax, prior clocks edit, isolation)
//   4. Breakable hours repair, refinement publication gates, progress reset & linked controls
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/glpk-internals-and-repair-test.js
const assert = require('node:assert/strict');
const fs = require('fs');
const vm = require('vm');
const {
  chromium, BASE, atTime, baseHabit,
  plannerSettings, glpkAvailable, runPlannerPair, placedAnywhere
} = require('./helpers/planner-test-helpers');
const { qualityScenarios } = require('./helpers/planner-quality-fixtures');
const { runPlannerQualityScenario } = require('./helpers/planner-quality-runner');
const { independentViolations } = require('./helpers/planner-quality-validation');

function eveningTasks(nowMs, durations, names, overrides = {}) {
  return durations.map((durationMinutes, i) => baseHabit(Object.assign({
    hid: 'seed-' + (names && names[i] ? names[i] : 't' + i),
    name: (names && names[i] ? names[i] : 'task' + i),
    type: 'task', target: null, durationMinutes,
    dueDate: nowMs, createdAt: nowMs - 86400000,
    allowedTimeStart: 1080, allowedTimeEnd: 1200
  }, overrides)));
}

const eveningSettings = plannerSettings([
  { label: 'before', days: [], start: 0, end: 1080 },
  { label: 'after', days: [], start: 1200, end: 1440 }
]);

const totalMinutes = result => (result.days || []).reduce((sum, d) =>
  sum + Object.values(d).reduce((a, b) => a + b, 0), 0);

const fillRows = (result, dayOffset, dataIndex) =>
  (((result || {}).rows || [])[dayOffset] || []).filter(row =>
    row.kind === 'fill' && (dataIndex == null || row.i === dataIndex));

function noOverlap(result, dayOffset) {
  const rows = fillRows(result, dayOffset).slice().sort((a, b) => a.start - b.start);
  for (let i = 1; i < rows.length; i += 1) {
    if (rows[i].start < rows[i - 1].end - 1) return false;
  }
  return true;
}

async function runPair(page, data, settings, nowMs, numDays = 1) {
  const previous = await page.evaluate(() => sortSettings);
  await page.evaluate(s => { sortSettings = s; }, settings);
  try {
    return await runPlannerPair(page, data, settings, nowMs, numDays, true);
  } finally {
    await page.evaluate(p => { sortSettings = p; }, previous);
  }
}

async function glpkDiagnostics(page, data, settings, nowMs, opts = {}) {
  return page.evaluate(async ({ data, settings, now, opts }) => {
    const RealDate = Date;
    function FrozenDate(...args) { return args.length === 0 ? new RealDate(now) : new RealDate(...args); }
    FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
    globalThis.Date = FrozenDate;
    try {
      const week = await buildWeekAgendaAsync(data, Object.assign({}, settings, { agendaOptimizer: true }), 1, opts);
      const solves = (week.plannerDiagnostics && week.plannerDiagnostics.daySolves) || [];
      return {
        optimized: Boolean(week.optimized),
        statuses: solves.map(s => s.status),
        rows: week.days[0].timeline.filter(row => row.kind === 'fill').map(row => ({ i: row.i, start: row.start, end: row.end })),
        relaxed: solves.map(s => Boolean(s.relaxedRequiredOccurrences)),
        options: solves.map(s => s.optionCount || 0)
      };
    } finally { globalThis.Date = RealDate; }
  }, { data, settings, now: nowMs, opts });
}

(async () => {
  // ── Section 1: Overlap clique unit proof & solver status provenance ──
  console.log('\n=== [1/4] Optimizer overlap cliques & route polish provenance ===');
  {
    const context = vm.createContext({ console, performance, Date });
    vm.runInContext(fs.readFileSync(__dirname + '/../js/agenda-optimizer-ilp.js', 'utf8'), context);
    const GLPK = { GLP_UP: 3, GLP_FX: 5 };
    const option = (i, start, end, c = i) => ({ c: { i: c }, fit: { placeStart: start, placeEnd: end }, varName: `y${i}` });
    const rowsFor = opts => { const rows = []; context.appendOptimizerOverlapCliques(GLPK, rows, opts); return rows; };

    let seed = 7491;
    const rand = n => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed % n; };
    for (let fixture = 0; fixture < 100; fixture++) {
      const opts = Array.from({ length: 9 }, (_, i) => { const start = rand(12); return option(i, start, start + 1 + rand(8), rand(5)); });
      const rows = rowsFor(opts);
      for (let mask = 0; mask < (1 << opts.length); mask++) {
        const selected = opts.filter((_, i) => mask & (1 << i));
        const unique = new Set(selected.map(o => o.c.i)).size === selected.length;
        const pairwise = unique && selected.every((a, i) => selected.slice(i + 1).every(b =>
          !(a.fit.placeStart < b.fit.placeEnd && b.fit.placeStart < a.fit.placeEnd)));
        const names = new Set(selected.map(o => o.varName));
        const clique = unique && rows.every(row => row.vars.reduce((n, v) => n + Number(names.has(v.name)), 0) <= 1);
        assert.strictEqual(clique, pairwise, `fixture ${fixture} mask ${mask}`);
      }
    }
    assert.strictEqual(rowsFor([option(0, 0, 10), option(1, 10, 20)]).length, 0, 'touching is legal');
    const dense = rowsFor(Array.from({ length: 2000 }, (_, i) => option(i, 0, 60)));
    assert.strictEqual(dense.length, 1, 'one clique replaces 1,999,000 pair rows');
    assert.strictEqual(dense[0].vars.length, 2000);
    assert(3 * 0.5 > dense[0].bnds.ub, 'clique cuts fractional triangle allowed by pair rows');

    for (const selection of [2, 5]) {
      for (const polish of [2, 5, 1]) {
        const initial = { result: { status: selection, vars: { y0: 1, z: 1 } } };
        context.ensureGlpk = async () => ({ ...GLPK, solve: () => ({ result: { status: polish, vars: { y0: 1, z: 0 } } }) });
        context.solveDayPackingIlp = () => ({
          result: initial, opts: [{ c: { i: 0 }, fill: { h: { hid: 'a' } }, fit: { placeStart: 0 }, weight: 1, varName: 'y0' }],
          problem: { objective: { vars: [{ name: 'y0', coef: 1 }, { name: 'z', coef: 0 }] }, subjectTo: [] },
          candidateOptionNames: [[0, ['y0']]], routeObjectiveVars: [{ name: 'z', coef: -1 }], nativeLimitSeconds: 4
        });
        context.optimizerWeight = () => 1;
        const result = await context.packDayWithOptimizer({}, [], [], new Set());
        assert.strictEqual(result.solveStatus, selection === 5 && polish === 5 ? 'optimal' : 'feasible');
        assert.strictEqual(result.length, 1, 'polish preserves selected work');
        assert.strictEqual(result.solveDiagnostics.routePolishApplied, polish === 2 || polish === 5);
      }
    }
    console.log('  ok: 51,200 clique subsets, dense compression & route polish provenance');
  }

  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ timezoneId: 'America/New_York', serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof buildWeekAgendaAsync === 'function');
    const glpkOk = await glpkAvailable(page);

    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 2: Mixed-35 & Mixed-50 clique regression ──────────────
    console.log('\n=== [2/4] Mixed-35 & Mixed-50 GLPK clique regression ===');
    if (glpkOk) {
      const workerSource = fs.readFileSync(__dirname + '/helpers/planner-quality-worker.js', 'utf8');
      for (const scenario of qualityScenarios().filter(s => ['mixed-35', 'mixed-50'].includes(s.id))) {
        const result = await page.evaluate(runPlannerQualityScenario, { scenario, workerSource, engines: ['exact'], repeat: true });
        for (const run of result.engines.exact) {
          assert(run.optimized, 'GLPK incumbent, not fallback');
          assert.deepStrictEqual(run.violations, []);
          assert.deepStrictEqual(independentViolations(scenario, run), []);
          assert(run.workMinutes >= (scenario.id === 'mixed-35' ? 2095 : 2375), 'retain complete-agenda work after clique reformulation');
          if (scenario.id === 'mixed-35') assert.strictEqual(run.totals['task-27'], 20, 'recover split task tail exposed by later repairs');
        }
        console.log(`  ok: ${scenario.id} GLPK clique regression`);
      }
    } else {
      console.log('  skip: GLPK unavailable');
    }

    // ── Section 3: GLPK seed-pack witness (from glpk-seed-pack-test.js) ──
    console.log('\n=== [3/4] GLPK seed-pack witness (9 cases) ===');
    await resetPage();
    {
      const nowMs = atTime(17, 50);

      // [1] core repro
      {
        const data = eveningTasks(nowMs, [70, 5, 5, 5, 5, 5, 5, 5, 5], ['long70', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
        const r = await runPair(page, data, eveningSettings, nowMs);
        assert(placedAnywhere(r.fast, 'long70') === 70 && totalMinutes(r.fast) === 110);
        if (glpkOk) {
          assert(r.glpk.optimized);
          assert.equal(placedAnywhere(r.glpk, 'long70'), 70);
          assert.equal(totalMinutes(r.glpk), 110);
          assert(noOverlap(r.glpk, 0));
          const diag = await glpkDiagnostics(page, data, eveningSettings, nowMs);
          assert(diag.optimized && diag.statuses.length > 0
            && diag.statuses.every(status => status === 'optimal' || status === 'feasible')
            && !diag.relaxed.some(Boolean));
        }
      }

      if (glpkOk) {
        // [2] shuffled data order
        {
          const data = eveningTasks(nowMs, [5, 5, 5, 5, 5, 5, 5, 5, 70], ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 'long70']);
          const r = await runPair(page, data, eveningSettings, nowMs);
          assert.equal(placedAnywhere(r.glpk, 'long70'), 70);
          assert.equal(totalMinutes(r.glpk), 110);
        }
        // [3] uneven durations
        {
          const r = await runPair(page, eveningTasks(nowMs, [70, 15, 10, 5, 5, 5]), eveningSettings, nowMs);
          assert.equal(totalMinutes(r.glpk), 110);
        }
        // [4] away venue with travel
        {
          const data = eveningTasks(nowMs, [70, 5, 5, 5, 5]);
          data[0].anywhereAllowed = false; data[0].locationIds = ['shop'];
          const settings = plannerSettings([
            { label: 'before', days: [], start: 0, end: 1080 },
            { label: 'after', days: [], start: 1200, end: 1440 }
          ], {
            lastKnownLocationId: 'home',
            locations: [{ id: 'home', name: 'Home', isHome: true, lat: 40.7, lng: -74 }, { id: 'shop', name: 'Shop', lat: 40.701, lng: -74 }],
            travel: { 'home|shop': { a: 'home', b: 'shop', seconds: 600, metres: 800, provider: 'manual', fetchedAt: nowMs } }
          });
          const r = await runPair(page, data, settings, nowMs);
          assert.equal(placedAnywhere(r.glpk, 'task0'), 70);
          assert.equal(totalMinutes(r.glpk), 90);
          const longRows = fillRows(r.glpk, 0, 0);
          assert(longRows.length === 1 && longRows[0].locationId === 'shop');
          const travelRows = (((r.glpk || {}).rows || [])[0] || []).filter(row => row.kind === 'travel');
          assert(r.glpk.travelSeconds >= 600 && travelRows.length >= 1);
        }
        // [5] direct-linked short pair
        {
          const data = eveningTasks(nowMs, [70, 5, 5, 5, 5, 5, 5, 5, 5], ['long70', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
          data[2].scheduleLinks = [{ anchorHid: 'seed-s3', direction: 'before', adjacency: 'direct', requireSameDay: true }];
          const r = await runPair(page, data, eveningSettings, nowMs);
          assert.equal(totalMinutes(r.glpk), 110);
          const s2 = fillRows(r.glpk, 0, 2), s3 = fillRows(r.glpk, 0, 3);
          assert(s2.length === 1 && s3.length === 1);
          const gapMin = (s3[0].start - s2[0].end) / 60000;
          assert(gapMin >= 0 && gapMin <= 1);
        }
        // [6] negative control: single legal start 18:30
        {
          const dayStartMs = nowMs - 1070 * 60000;
          const data = eveningTasks(nowMs, [70, 5, 5, 5, 5, 5, 5, 5, 5], ['long70', 's1', 's2', 's3', 's4', 's5', 's6', 's7', 's8']);
          data[0].allowedTimeStart = 1110; data[0].allowedTimeEnd = 1180;
          const r = await runPair(page, data, eveningSettings, nowMs);
          assert.equal(placedAnywhere(r.glpk, 'long70'), 70);
          const rows = fillRows(r.glpk, 0, 0);
          assert(Math.abs(((rows[0].start - dayStartMs) / 60000) - 1110) < 1);
          assert.equal(totalMinutes(r.glpk), 110);
        }
        // [7] witness-incomplete day keeps relaxed path
        {
          const data = eveningTasks(nowMs, [70, 20, 20, 20, 20, 5, 5, 5, 5]);
          const r = await runPair(page, data, eveningSettings, nowMs);
          const total = totalMinutes(r.glpk);
          assert(r.glpk.optimized && total <= 120 && total >= 95 && noOverlap(r.glpk, 0));
          const diag = await glpkDiagnostics(page, data, eveningSettings, nowMs);
          assert(diag.relaxed.some(Boolean));
        }
        // [8] prior clocks remain legal after window edit
        {
          const data = eveningTasks(nowMs, [70, 5, 5, 5, 5, 5, 5, 5, 5]);
          const first = await glpkDiagnostics(page, data, eveningSettings, nowMs);
          const warm = await glpkDiagnostics(page, data, eveningSettings, nowMs, { priorPlacements: first.rows });
          assert(warm.optimized && warm.rows.length === 9 && !warm.relaxed.some(Boolean));
          data[0].durationMinutes = 60; data[0].allowedTimeStart = 1110; data[0].allowedTimeEnd = 1170;
          const edited = await glpkDiagnostics(page, data, eveningSettings, nowMs, { priorPlacements: first.rows });
          const long = edited.rows.find(row => row.i === 0);
          const clockStart = new Date(nowMs); clockStart.setHours(18, 30, 0, 0);
          assert(edited.optimized && long && long.start === clockStart.getTime() && long.end - long.start === 60 * 60000);
        }
        // [9] seed route reconciliation isolation
        {
          const data = eveningTasks(nowMs, [10, 10]);
          data[0].anywhereAllowed = false; data[0].locationIds = ['home']; data[0].allowedTimeStart = 1140; data[0].allowedTimeEnd = 1150;
          data[1].anywhereAllowed = false; data[1].locationIds = ['shop'];
          const isolated = await page.evaluate(({ data, settings, now }) => {
            const RealDate = Date;
            function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
            Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype; FrozenDate.now = () => now;
            globalThis.Date = FrozenDate;
            const previous = sortSettings;
            settings = {
              ...settings, lastKnownLocationId: 'home',
              locations: [{ id: 'home', name: 'Home', isHome: true, lat: 40.7, lng: -74 }, { id: 'shop', name: 'Shop', lat: 40.701, lng: -74 }],
              travel: { 'home|shop': { a: 'home', b: 'shop', seconds: 600, provider: 'manual' } }
            };
            sortSettings = settings;
            try {
              const dayBase = dayStart(now);
              const state = createDayPlacementState({ dayBase, totalMinutes: 120, agendaItems: [] }, settings, { now, dayBase, startClock: dayBase + 1080 * 60000 });
              const existing = { h: data[0], i: 0, priority: 2, scarcity: 0 };
              const fit = tryPlaceOnDay(state, existing, { allowNetwork: false });
              if (!fit) return { setup: false };
              commitPlacement(state, existing, fit);
              const snapshot = () => JSON.stringify({ rows: state.rows, fills: state.fills, day: state.day, remaining: state.remaining, usedMinutes: state.usedMinutes, prevLocId: state.prevLocId, placed: [...state.placed] });
              const before = snapshot();
              const seed = optimizerSeedPackStarts(state, [{ h: data[1], i: 1, priority: 2, scarcity: 0 }], new Set([1]), []);
              return { setup: true, seeded: seed.length === 1, unchanged: before === snapshot() };
            } finally { sortSettings = previous; globalThis.Date = RealDate; }
          }, { data, settings: eveningSettings, now: nowMs });
          assert(isolated.setup && isolated.seeded && isolated.unchanged);
        }
      }
      console.log('  ok: seed-pack witness verified');
    }

    // ── Section 4: Breakable hours repair (from breakable-hours-repair-test.js) ──
    console.log('\n=== [4/4] Breakable hours repair & refinement gates ===');
    await resetPage();
    {
      const settings = plannerSettings([]);
      const habits = [
        baseHabit({ hid: 'work', name: 'Focused hours', target: 1, priority: 0, breakable: true, durationMinutes: 80, minChunkMinutes: 60, allowedTimeStart: 540, allowedTimeEnd: 620 }),
        baseHabit({ hid: 'first', name: 'Flexible visit', type: 'task', target: null, priority: 2, durationMinutes: 15, allowedTimeStart: 540, allowedTimeEnd: 620 }),
        baseHabit({ hid: 'second', name: 'Flexible pickup', type: 'task', target: null, priority: 3, durationMinutes: 15, allowedTimeStart: 540, allowedTimeEnd: 620 }),
        baseHabit({ hid: 'anchor', name: 'Narrow daily anchor', target: 1, priority: 0, durationMinutes: 15, allowedTimeStart: 525, allowedTimeEnd: 540 }),
        baseHabit({ hid: 'warmup', name: 'Flexible daily anchor', target: 1, priority: 0, durationMinutes: 15, allowedTimeStart: 510, allowedTimeEnd: 540, preferredTimeStart: 525, preferredTimeEnd: 540 })
      ];
      const results = await page.evaluate(async ({ habits, settings }) => {
        const RealDate = Date;
        let now = new RealDate(2026, 10, 17, 8).getTime();
        const firstDay = dayStart(now);
        const secondDay = offsetCalendarDay(firstDay, 1);
        const clock = (day, minute) => day + minute * 60000;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        beginPlannerSolveCaches(habits);
        try {
          const makeState = dayBase => createDayPlacementState({
            dayBase, weekday: new Date(dayBase).getDay(), agendaItems: [], scheduled: [], totalMinutes: 250,
            slots: [{ start: clock(dayBase, 510), end: clock(dayBase, 690) }]
          }, settings);
          const place = (state, c, start) => {
            const fill = { h: c.h, i: c.i, priority: c.priority };
            const fit = auditFillFitInGap(state, fill, { start: clock(state.dayBase, start), end: clock(state.dayBase, start + c.h.durationMinutes) }, state.remaining);
            if (!fit) throw new Error(`Invalid test fixture for ${c.h.name}`);
            fit.placeKey = c.i;
            commitPlacement(state, fill, fit);
          };
          const trial = ({ strict = false, unavailable = false } = {}) => {
            const source = makeState(firstDay), target = makeState(secondDay);
            const candidates = habits.map((habit, i) => {
              const h = { ...habit };
              if (i === 1 || i === 2) h.dueDate = strict && i === 2 ? firstDay : secondDay;
              const days = i === 0 || i > 2 || (unavailable && i === 2) ? [firstDay] : [firstDay, secondDay];
              return { h, i, priority: h.priority, eligible: new Set(days) };
            });
            place(source, candidates[4], 510);
            place(source, candidates[3], 525);
            place(source, candidates[1], 555);
            place(source, candidates[2], 590);
            placeBreakableSessions(source, { h: candidates[0].h, i: 0, priority: 0 }, { settings });
            const summarize = state => state.fills.map(({ fill, fit }) => [fill.i, Math.round((fit.placeStart - state.dayBase) / 60000), fit.durMin]).sort((a, b) => a[1] - b[1]);
            const before = summarize(source);
            const moves = repairWeekPlacedHours(candidates, [source, target], settings);
            return { before, moves, source: summarize(source), target: summarize(target) };
          };
          const repair = trial();
          const strict = trial({ strict: true });
          const unavailable = trial({ unavailable: true });
          const dated = habits.map((h, i) => i === 1 || i === 2 ? { ...h, dueDate: secondDay } : h);
          const agenda = (rows, date) => ({
            dayBase: date, plannedAt: now,
            timeline: rows.map(([i, start, minutes]) => ({
              kind: 'fill', i, start: clock(date, start), end: clock(date, start + minutes), locationId: null,
              chunkIndex: i === 0 ? 0 : null, occurrenceKey: i === 0 ? null : `${habits[i].hid}:${dateKey(date)}:general`
            }))
          });
          const incumbent = { days: [agenda(repair.before, firstDay), agenda([], secondDay)] };
          const relocated = { days: [agenda(repair.source, firstDay), agenda(repair.target, secondDay)] };
          const late = { days: [relocated.days[0], agenda([], secondDay), agenda(repair.target, offsetCalendarDay(secondDay, 1))] };
          const lost = { days: [relocated.days[0], agenda([], secondDay)] };
          const shortened = { days: [relocated.days[0], agenda(repair.target.map(([i, start, minutes]) => [i, start, minutes - 1]), secondDay)] };
          const wrongWeekday = dated.map((h, i) => i === 1 ? { ...h, allowedWeekdays: [new Date(firstDay).getDay()] } : h);
          const previousTry = now;
          now = clock(firstDay, 512);
          const shiftsActive = { days: [agenda(repair.source.map(([i, start, minutes]) => [i, i === 4 ? start + 1 : start, minutes]), firstDay), relocated.days[1]] };
          const publication = {
            accepts: homeAgendaRefinementIsBetter(incumbent, relocated, dated, settings),
            rejectsLate: !homeAgendaRefinementIsBetter(incumbent, late, dated, settings),
            rejectsLost: !homeAgendaRefinementIsBetter(incumbent, lost, dated, settings),
            rejectsShortened: !homeAgendaRefinementIsBetter(incumbent, shortened, dated, settings),
            rejectsWrongWeekday: !homeAgendaRefinementIsBetter(incumbent, relocated, wrongWeekday, settings),
            preservesActive: !homeAgendaRefinementIsBetter(incumbent, shiftsActive, dated, settings)
          };
          const progress = {
            dirty: _optimizerHomeRefinementTrackedDirty, pass: _optimizerHomeRefinementPass,
            done: _optimizerHomeRefinementDoneKey, proven: _optimizerHomeProvenDayKeys
          };
          try {
            resetHomeAgendaRefinementProgress('test');
            _optimizerHomeRefinementPass = 3;
            resetHomeAgendaRefinementProgress('test', { before: relocated, after: relocated, data: dated });
            publication.sameCoverageKeepsProgress = _optimizerHomeRefinementPass === 3;
            resetHomeAgendaRefinementProgress('test', { before: relocated, after: incumbent, data: dated });
            publication.lostHoursRestartRefinement = _optimizerHomeRefinementPass === 0;
            _optimizerHomeRefinementPass = 3;
            const transfersHours = {
              days: [{ ...relocated.days[0], timeline: relocated.days[0].timeline.map(row => row.i === 0 ? { ...row, i: dated.length } : row) }, relocated.days[1]]
            };
            resetHomeAgendaRefinementProgress('test', { before: relocated, after: transfersHours, data: [...dated, { ...dated[0], hid: 'other-work' }] });
            publication.lostHoursPerHabitRestartRefinement = _optimizerHomeRefinementPass === 0;
          } finally {
            _optimizerHomeRefinementTrackedDirty = progress.dirty;
            _optimizerHomeRefinementPass = progress.pass;
            _optimizerHomeRefinementDoneKey = progress.done;
            _optimizerHomeProvenDayKeys = progress.proven;
          }
          let publishedRepair = null;
          if (!agendaPlannerForcedFast()) {
            const refined = await buildWeekAgendaAsync(dated, settings, 2, { refine: true, memoDays: memoDaysFromWeek(incumbent) });
            publishedRepair = {
              anchored: refined.plannerDiagnostics?.incumbentHoursRepair === true,
              accepted: homeAgendaRefinementIsBetter(incumbent, refined, dated, settings),
              source: refined.days[0].timeline.filter(row => row.kind === 'fill').map(row => [row.i, (row.start - firstDay) / 60000, (row.end - row.start) / 60000]),
              rehomed: refined.days[1].timeline.filter(row => row.kind === 'fill' && [1, 2].includes(row.i)).map(row => row.i).sort()
            };
          }
          now = previousTry;
          saveOrderConstraintsForDrop(firstDay, [{ beforeHid: 'anchor', afterHid: 'first', adjacency: 'sometime' }]);
          beginPlannerSolveCaches(habits);
          const linked = trial();
          saveOrderConstraintsForDrop(firstDay, []);
          const week = rows => ({ days: [{ timeline: [] }, { timeline: rows }, { timeline: [] }] });
          const futureFill = (i, start, minutes) => ({ kind: 'fill', i, start: clock(secondDay, start), end: clock(secondDay, start + minutes) });
          return {
            repair, strict, unavailable, linked, publication, publishedRepair,
            futureRefinement: homeAgendaRefinementIsBetter(week([futureFill(1, 540, 15)]), week([futureFill(0, 540, 80), futureFill(1, 620, 15)]), habits, settings)
          };
        } finally { endPlannerSolveCaches(); globalThis.Date = RealDate; }
      }, { habits, settings });

      assert.deepEqual(results.repair.before, [[4, 510, 15], [3, 525, 15], [1, 555, 15], [2, 590, 15]]);
      assert.equal(results.repair.moves, 2);
      assert.deepEqual(results.repair.source, [[4, 510, 15], [3, 525, 15], [0, 540, 80]]);
      assert.deepEqual(results.repair.target.map(row => row[0]).sort(), [1, 2]);
      for (const control of [results.strict, results.unavailable, results.linked]) {
        assert.equal(control.moves, 0);
        assert.deepEqual(control.source, control.before);
        assert.deepEqual(control.target, []);
      }
      assert.equal(results.futureRefinement, true);
      assert.ok(Object.values(results.publication).every(Boolean), JSON.stringify(results.publication));
      if (results.publishedRepair) {
        assert.equal(results.publishedRepair.anchored, true);
        assert.equal(results.publishedRepair.accepted, true);
        assert.deepEqual(results.publishedRepair.source, results.repair.source);
        assert.deepEqual(results.publishedRepair.rehomed, [1, 2]);
      }
      console.log('  ok: breakable hours repair & refinement gates verified');
    }

    assert.deepEqual(errors, [], 'no page errors');
    console.log('\nPASS — GLPK internals and hours repair verified');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
