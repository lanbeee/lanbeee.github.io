// Consolidated Location Routing & Travel test suite:
//   1. At-location first sequencing, nearby GPS anchor & pull-forward (Fast & GLPK)
//   2. At-location store errand before home bounce & tight clinic priority (Fast & GLPK)
//   3. Breakable remote task travel consolidation & lifetime budgets (Fast & GLPK)
//   4. Locationless meeting & busy-time travel conflict preservation (Fast & GLPK)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/location-routing-and-travel-test.js
const nodeAssert = require('node:assert/strict');
const {
  chromium, BASE, baseHabit, plannerSettings,
  glpkAvailable, runPlannerPair, FAST_ONLY
} = require('./helpers/planner-test-helpers');

let pass = 0, fail = 0;
function check(cond, msg) {
  if (cond) { pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

const tenAm = (() => { const d = new Date(); d.setHours(10, 0, 0, 0); return d.getTime(); })();
function dayStartOf(n) { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n).getTime(); }

function weekOverridesFromWeekly(frozen, weekly, days = 14) {
  const out = {};
  const start = new Date(frozen);
  start.setHours(12, 0, 0, 0);
  for (let i = 0; i < days; i++) {
    const d = new Date(start.getTime() + i * 86400000);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out[key] = weekly[d.getDay()];
  }
  return out;
}

const PLACES = [
  { id: 'home', name: 'Home', lat: 40.700, lng: -74.000 },
  { id: 'farA', name: 'FarA', lat: 40.950, lng: -74.000 }
];

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));

    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof buildWeekAgenda === 'function'
      && typeof buildWeekAgendaAsync === 'function'
      && typeof compareWeekClaimPriority === 'function');
    const glpkOk = await glpkAvailable(page);

    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof setPlannerCurrentCoord === 'function') setPlannerCurrentCoord(null);
      if (typeof clearDoingNow === 'function') clearDoingNow();
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: At-location first sequencing (from at-location-first-test.js) ──
    console.log('\n=== [1/4] At-location first sequencing ===');

    async function evalAtLocScenarios(habits, settingsOverrides = {}) {
      const weekly = settingsOverrides.availabilityMinutes || [600, 600, 600, 600, 600, 600, 600];
      const overrides = Object.assign(
        weekOverridesFromWeekly(tenAm, weekly),
        settingsOverrides.availabilityOverrides || {}
      );
      const settings = {
        preset: 'todayFirst', topics: [], travel: {}, defaultTravelMode: 'walking',
        availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
        availabilityOverrides: overrides,
        blockedTimes: [{ label: 'sleep', days: [0, 1, 2, 3, 4, 5, 6], start: 0, end: 420, locationId: 'home' }],
        lastKnownLocationId: 'home', locationWeight: 80, showWeekOnHome: true,
        ...settingsOverrides,
        availabilityOverrides: Object.assign(overrides, settingsOverrides.availabilityOverrides || {})
      };
      return page.evaluate(async ({ frozen, habits, settings, glpkOk }) => {
        const RealDate = Date;
        function FrozenDate(...a) { return a.length ? new RealDate(...a) : new RealDate(frozen); }
        FrozenDate.now = () => frozen;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        FrozenDate.prototype = RealDate.prototype;
        Object.setPrototypeOf(FrozenDate, RealDate);
        globalThis.Date = FrozenDate;
        const prevSettings = sortSettings;
        try {
          localStorage.clear();
          localStorage.setItem('tings_v2', JSON.stringify(habits));
          localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
          const s = loadSortSettings();
          sortSettings = s;
          const out = {};
          for (const mode of ['fast', ...(glpkOk ? ['glpk'] : [])]) {
            const w = mode === 'glpk'
              ? await buildWeekAgendaAsync(load(), s, 7)
              : buildWeekAgenda(load(), s, 7);
            const today = w.days[0];
            out[mode] = {
              optimized: Boolean(w.optimized),
              commutes: (today.timeline || []).filter(r => r.kind === 'travel').map(r => `${r.from}->${r.to}`),
              travelSeconds: today.travelSeconds,
              fills: (today.timeline || []).filter(r => r.kind === 'fill').map(r => ({ name: r.h.name, loc: r.locationId, start: r.start })),
              daysPlaced: name => w.days.map(d => ({
                offset: Math.round((d.dayBase - dayStart(Date.now())) / 86400000),
                has: (d.timeline || []).some(r => r.kind === 'fill' && r.h.name === name)
              })).filter(d => d.has).map(d => d.offset),
              flexPlaced: w.days.map(d => ({
                offset: Math.round((d.dayBase - dayStart(Date.now())) / 86400000),
                has: (d.timeline || []).some(r => r.kind === 'fill' && r.h.name === 'farA flex habit')
              })).filter(d => d.has).map(d => d.offset)
            };
            delete out[mode].daysPlaced;
          }
          return out;
        } finally { globalThis.Date = RealDate; sortSettings = prevSettings; }
      }, { frozen: tenAm, habits, settings, glpkOk });
    }

    async function checkBoth(label, habits, settingsOverrides, fn) {
      console.log('\n[' + label + ']');
      const res = await evalAtLocScenarios(habits, settingsOverrides);
      for (const [mode, t] of Object.entries(res)) fn(t, mode);
    }

    await checkBoth('1.1 at-location task is done first (no away-and-back)', [
      { name: 'farA task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
      { name: 'home task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['home'], priority: 2, flexibilityDays: 0 }
    ], { locations: PLACES, pinnedLocationId: 'farA' }, (t, path) => {
      const firstFill = t.fills[0];
      check(firstFill && firstFill.loc === 'farA', `[${path}] first today fill is at farA - got ${firstFill && firstFill.loc}`);
      const commuteIntoFarA = t.commutes.filter(c => c.endsWith('->farA'));
      check(commuteIntoFarA.length === 0, `[${path}] zero commutes INTO farA today (got ${JSON.stringify(commuteIntoFarA)})`);
      check(t.commutes.length <= 1, `[${path}] at most one commute today (got ${JSON.stringify(t.commutes)})`);
    });

    await checkBoth('1.2 lastKnown without a live pin still does at-location first', [
      { name: 'farA task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
      { name: 'home task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['home'], priority: 2, flexibilityDays: 0 }
    ], { locations: PLACES, lastKnownLocationId: 'farA', pinnedLocationId: null, defaultTravelMode: 'driving' }, (t, path) => {
      const firstFill = t.fills[0];
      check(firstFill && firstFill.loc === 'farA', `[${path}] lastKnown farA: first fill is at farA - got ${firstFill && firstFill.loc}`);
      const commuteIntoFarA = t.commutes.filter(c => c.endsWith('->farA'));
      check(commuteIntoFarA.length === 0, `[${path}] lastKnown farA: zero commutes INTO farA (got ${JSON.stringify(commuteIntoFarA)})`);
    });

    await checkBoth('1.3 tight Home window still yields to at-location task', [
      { name: 'farA grocery', type: 'task', dueDate: dayStartOf(0), durationMinutes: 45, locationIds: ['farA'], priority: 2, flexibilityDays: 0, allowedTimeStart: 600, allowedTimeEnd: 1350, pinned: true },
      { name: 'home lunch', type: 'keepup', target: 1, durationMinutes: 15, locationIds: ['home'], priority: 1, flexibilityDays: 0, allowedTimeStart: 600, allowedTimeEnd: 720 }
    ], { locations: PLACES, lastKnownLocationId: 'farA', pinnedLocationId: null, defaultTravelMode: 'driving' }, (t, path) => {
      const firstFill = t.fills[0];
      check(firstFill && firstFill.name === 'farA grocery', `[${path}] grocery at farA is first despite lunch's tighter window - got ${firstFill && firstFill.name}`);
      const commuteIntoFarA = t.commutes.filter(c => c.endsWith('->farA'));
      check(commuteIntoFarA.length === 0, `[${path}] no Home->farA bounce after lunch (got ${JSON.stringify(commuteIntoFarA)})`);
      check(Boolean(t.fills.find(f => f.name === 'home lunch')), `[${path}] lunch still places today after grocery`);
    });

    console.log('\n[1.4 nearby unsaved GPS coordinate uses a truthful anchor]');
    {
      const nearbyAnchor = await page.evaluate(({ frozen, places }) => {
        const RealDate = Date;
        function FrozenDate(...a) { return a.length ? new RealDate(...a) : new RealDate(frozen); }
        FrozenDate.now = () => frozen; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        FrozenDate.prototype = RealDate.prototype; Object.setPrototypeOf(FrozenDate, RealDate);
        globalThis.Date = FrozenDate;
        try {
          const base = dayStart(Date.now());
          const settings = { ...loadSortSettings(), locations: places, lastKnownLocationId: 'home', pinnedLocationId: null, defaultTravelMode: 'walking' };
          setPlannerCurrentCoord({ lat: 40.947, lng: -74.000 });
          const state = createDayPlacementState({
            scheduled: [], totalMinutes: 600, slots: [{ start: base, end: base + 86400000 }],
            dayBase: base, weekday: new Date(base).getDay(), isToday: true
          }, settings, { dayBase: base, startClock: Date.now() });
          const edge = travelEdgeBetweenIds(state.seedLocId, 'farA', state.registry, state.mode, { allowNetwork: false });
          setPlannerCurrentCoord(null);
          return { seed: state.seedLocId, live: state.liveLocId, seconds: edge.seconds };
        } finally { setPlannerCurrentCoord(null); globalThis.Date = RealDate; }
      }, { frozen: tenAm, places: PLACES });
      check(nearbyAnchor.seed === '__current__' && nearbyAnchor.live === '__current__',
        `nearby GPS replaces stale Home with current-coordinate anchor (got ${JSON.stringify(nearbyAnchor)})`);
      check(nearbyAnchor.seconds > 0, `nearby GPS keeps truthful current-coordinate -> FarA leg (got ${nearbyAnchor.seconds}s)`);
    }

    await checkBoth('1.5 at-location task first even vs higher-priority away task', [
      { name: 'farA task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
      { name: 'home task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['home'], priority: 0, flexibilityDays: 0 }
    ], { locations: PLACES, pinnedLocationId: 'farA' }, (t, path) => {
      const firstFill = t.fills[0];
      check(firstFill && firstFill.loc === 'farA', `[${path}] first fill is at farA despite lower priority - got ${firstFill && firstFill.loc}`);
      const commuteIntoFarA = t.commutes.filter(c => c.endsWith('->farA'));
      check(commuteIntoFarA.length === 0, `[${path}] no away-and-back even when away task is higher priority`);
    });

    await checkBoth('1.6 at home -> home task first (symmetric)', [
      { name: 'farA task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
      { name: 'home task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['home'], priority: 2, flexibilityDays: 0 }
    ], { locations: PLACES, pinnedLocationId: 'home' }, (t, path) => {
      const firstFill = t.fills[0];
      check(firstFill && firstFill.loc === 'home', `[${path}] first today fill is at home - got ${firstFill && firstFill.loc}`);
      check(t.commutes.length <= 1, `[${path}] at most one commute today`);
    });

    await checkBoth('1.7 flexible at-location habit pulled forward to today', [
      { name: 'farA flex habit', type: 'keepup', target: 7, logs: [Date.now() - 8 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2 }
    ], { locations: PLACES, pinnedLocationId: 'farA' }, (t, path) => {
      check(t.flexPlaced.includes(0), `[${path}] flexible farA habit pulled into TODAY (got days ${JSON.stringify(t.flexPlaced)})`);
    });

    // ── Section 2: At-location before home bounce (from at-location-before-home-bounce-test.js) ──
    console.log('\n=== [2/4] At-location before home bounce & tight clinic order ===');
    await resetPage();
    {
      const result = await page.evaluate(async ({ base, glpkOk }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 23, 13, 6, 0).getTime();
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        const prevSettings = sortSettings;
        try {
          const today = dayStart(now);
          const edge = (a, b, seconds) => ({ a, b, seconds, metres: Math.round(seconds * 8), provider: 'manual', fetchedAt: now });
          const settings = {
            preset: 'todayFirst', showWeekOnHome: true, agendaOptimizer: true, focus: 'balanced',
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
            showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
            showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
            lastKnownLocationId: 'walmart', pinnedLocationId: null, defaultTravelMode: 'driving',
            agendaScoreWeights: { travel: 1, cluster: 1, day: 1, asap: 0.12, scarce: 0.05, preference: 1.5 },
            locations: [
              { id: 'home', name: 'Home', lat: 42.980, lng: -78.800 },
              { id: 'walmart', name: 'Walmart', lat: 42.981, lng: -78.801 },
              { id: 'wholefoods', name: 'WholeFoods', lat: 42.982, lng: -78.802 }
            ],
            travel: {
              'home|walmart': edge('home', 'walmart', 120),
              'home|wholefoods': edge('home', 'wholefoods', 120),
              'walmart|wholefoods': edge('walmart', 'wholefoods', 120)
            },
            blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 420, locationId: 'home' }]
          };
          sortSettings = settings;
          const ago = days => today - days * 86400000;
          const data = [
            { ...base, hid: 'grocery', name: 'Weekly grocery', type: 'keepup', target: 7, durationMinutes: 45, priority: 2, locationIds: ['walmart'], anywhereAllowed: false, lastLog: ago(8), logs: [ago(8)], createdAt: ago(30) },
            { ...base, hid: 'zuhr', name: 'Zuhr', type: 'keepup', target: 1, durationMinutes: 5, priority: 0, locationIds: ['home'], anywhereAllowed: false, allowedTimeStart: 13 * 60 + 8, allowedTimeEnd: 16 * 60 + 20, lastLog: ago(1), logs: [ago(1)], createdAt: ago(30) },
            { ...base, hid: 'lunch', name: 'Lunch', type: 'keepup', target: 1, durationMinutes: 15, priority: 1, locationIds: ['home'], anywhereAllowed: false, allowedTimeStart: 13 * 60, allowedTimeEnd: 15 * 60 + 8, lastLog: ago(1), logs: [ago(1)], createdAt: ago(30) },
            { ...base, hid: 'stool', name: 'Return stool', type: 'task', target: null, durationMinutes: 10, priority: 2, dueDate: today, flexibilityDays: 0, locationIds: ['wholefoods'], anywhereAllowed: false, createdAt: ago(3) }
          ];
          const summarize = week => {
            const day = (week.days || [])[0] || {};
            const fills = (day.timeline || []).filter(row => row.kind === 'fill').map(row => ({ name: row.h && row.h.name, loc: row.locationId || null, start: row.start }));
            const byName = name => fills.find(row => row.name === name);
            const grocery = byName('Weekly grocery');
            return {
              optimized: Boolean(week.optimized),
              fills: fills.map(row => row.name),
              groceryFirst: Boolean(grocery) && fills.filter(row => row.name !== 'Weekly grocery').every(row => row.start >= grocery.start),
              homeBeforeGrocery: fills.some(row => grocery && row.loc === 'home' && row.start < grocery.start),
              travelsToWalmart: (day.timeline || []).filter(row => row.kind === 'travel' && row.to === 'walmart').length,
              placed: { grocery: Boolean(grocery), zuhr: Boolean(byName('Zuhr')), lunch: Boolean(byName('Lunch')), stool: Boolean(byName('Return stool')) }
            };
          };
          const fastWeek = buildWeekAgenda(data, Object.assign({}, settings, { agendaOptimizer: false }), 1);
          const glpk = glpkOk ? summarize(await buildWeekAgendaAsync(data, settings, 1)) : null;
          return { fast: summarize(fastWeek), glpk };
        } finally { globalThis.Date = RealDate; sortSettings = prevSettings; }
      }, { base: baseHabit({}), glpkOk });

      const expectNoBounce = (label, s) => {
        check(s.placed.grocery && s.placed.zuhr && s.placed.lunch && s.placed.stool, `${label} places grocery, Zuhr, lunch, and stool`);
        check(s.groceryFirst && !s.homeBeforeGrocery, `${label} does Walmart errand before going home`);
        check(s.travelsToWalmart === 0, `${label} does not travel back to Walmart`);
      };
      expectNoBounce('Fast', result.fast);
      if (glpkOk) {
        check(result.glpk.optimized, 'GLPK used the optimizer');
        expectNoBounce('GLPK', result.glpk);
      }

      const tight = await page.evaluate(async ({ base, glpkOk }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 23, 13, 6, 0).getTime();
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        const prevSettings = sortSettings;
        try {
          const today = dayStart(now);
          const edge = (a, b, seconds) => ({ a, b, seconds, metres: Math.round(seconds * 8), provider: 'manual', fetchedAt: now });
          const settings = {
            preset: 'todayFirst', showWeekOnHome: true, agendaOptimizer: true, focus: 'balanced',
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
            showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
            showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
            lastKnownLocationId: 'walmart', pinnedLocationId: null, defaultTravelMode: 'driving',
            locations: [
              { id: 'home', name: 'Home', lat: 42.980, lng: -78.800 },
              { id: 'walmart', name: 'Walmart', lat: 42.981, lng: -78.801 },
              { id: 'clinic', name: 'Clinic', lat: 43.200, lng: -78.900 }
            ],
            travel: {
              'home|walmart': edge('home', 'walmart', 120),
              'home|clinic': edge('home', 'clinic', 20 * 60),
              'walmart|clinic': edge('walmart', 'clinic', 15 * 60)
            },
            blockedTimes: [
              { label: 'sleep', days: [], start: 0, end: 13 * 60 },
              { label: 'evening', days: [], start: 17 * 60 + 30, end: 1440 }
            ]
          };
          sortSettings = settings;
          const ago = days => today - days * 86400000;
          const data = [
            { ...base, hid: 'short', name: 'Short errand', type: 'keepup', target: 7, durationMinutes: 20, priority: 2, locationIds: ['walmart'], anywhereAllowed: false, lastLog: ago(8), logs: [ago(8)], createdAt: ago(30) },
            { ...base, hid: 'long', name: 'Long errand', type: 'keepup', target: 7, durationMinutes: 150, priority: 2, locationIds: ['walmart'], anywhereAllowed: false, lastLog: ago(8), logs: [ago(8)], createdAt: ago(30) },
            { ...base, hid: 'visit', name: 'Clinic visit', type: 'task', target: null, durationMinutes: 210, priority: 0, dueDate: today, flexibilityDays: 0, locationIds: ['clinic'], anywhereAllowed: false, createdAt: ago(3) }
          ];
          const summarize = week => {
            const day = (week.days || [])[0] || {};
            const fills = (day.timeline || []).filter(row => row.kind === 'fill').map(row => ({ name: row.h && row.h.name, start: row.start }));
            const visit = fills.find(row => row.name === 'Clinic visit');
            return { fills: fills.map(row => row.name), visit: Boolean(visit), beforeVisit: fills.filter(row => visit && row.start < visit.start).map(row => row.name) };
          };
          const registry = normalizeLocationRegistry(settings.locations);
          const state = {
            dayBase: today, isTodayDay: true, startClock: now, seedLocId: 'walmart', liveLocId: 'walmart',
            settings, registry, mode: 'driving', slots: [{ start: now, end: today + (17 * 60 + 30) * 60000 }]
          };
          const dayStates = [state, { dayBase: today + 86400000, isTodayDay: false }];
          const cand = (h, extra) => ({ h, priority: h.priority, eligible: new Set([today]), ...extra });
          const short = cand(data[0], {}), long = cand(data[1], {}), visit = cand(data[2], {});
          prepareAtLocationYield([long, visit, short], dayStates);
          const cmp = (a, b) => compareWeekClaimPriority(a, b, dayStates);
          const ordered = [long, visit, short].slice().sort((a, b) => cmp(a, b) || a.h.name.localeCompare(b.h.name));
          const fast = summarize(buildWeekAgenda(data, Object.assign({}, settings, { agendaOptimizer: false }), 1));
          const glpk = glpkOk ? summarize(await buildWeekAgendaAsync(data, settings, 1)) : null;
          return {
            cmp: { shortVisit: cmp(short, visit), longVisit: cmp(long, visit), shortLong: cmp(short, long) },
            order: ordered.map(item => item.h.name), fast, glpk
          };
        } finally { globalThis.Date = RealDate; sortSettings = prevSettings; }
      }, { base: baseHabit({}), glpkOk });

      check(tight.cmp.shortVisit > 0 && tight.cmp.longVisit > 0, `both Walmart errands sort after Clinic visit ${JSON.stringify(tight.cmp)}`);
      check(tight.cmp.shortLong === 0, `two at-location errands are one tier ${JSON.stringify(tight.cmp)}`);
      check(tight.order[0] === 'Clinic visit', `sort puts Clinic visit first ${JSON.stringify(tight.order)}`);
      check(tight.fast.visit && tight.fast.beforeVisit.length === 0, `Fast keeps clinic visit ahead of Walmart errands`);
      if (glpkOk) check(tight.glpk.visit && tight.glpk.beforeVisit.length === 0, `GLPK keeps clinic visit ahead of Walmart errands`);
    }

    // ── Section 3: Breakable remote task travel (from breakable-task-travel-test.js) ──
    console.log('\n=== [3/4] Breakable remote task travel consolidation ===');
    await resetPage();
    {
      const today = new Date(2026, 9, 14).getTime();
      const now = today + 9 * 3600000;
      const settings = plannerSettings([
        { label: 'sleep', days: [], start: 0, end: 540, locationId: 'home' },
        { label: 'night', days: [], start: 1080, end: 1440 }
      ], {
        lastKnownLocationId: 'home', defaultTravelMode: 'driving',
        locations: [{ id: 'home', name: 'Home', lat: 43, lng: -79 }, { id: 'far', name: 'Workshop', lat: 43.1, lng: -79.1 }],
        travel: { 'far|home': { a: 'far', b: 'home', seconds: 900, metres: 6000, provider: 'manual', fetchedAt: now } }
      });
      await page.evaluate(s => { sortSettings = s; }, settings);
      const task = baseHabit({
        hid: 'task', name: 'Remote task', type: 'task', target: null, dueDate: today,
        durationMinutes: 240, breakable: true, minChunkMinutes: 30, priority: 1,
        locationIds: ['far'], anywhereAllowed: false
      });
      const homeItems = [[9, 13], [12, 16], [15, 18]].map(([start, end], i) => baseHabit({
        hid: 'home' + i, name: 'Home ' + i, target: 1, durationMinutes: 30, priority: 1,
        allowedTimeStart: start * 60, allowedTimeEnd: end * 60,
        locationIds: ['home'], anywhereAllowed: false, createdAt: today - 86400000
      }));
      const engines = (!FAST_ONLY && glpkOk) ? ['fast', 'glpk'] : ['fast'];
      const verify = (label, result, minutes, visits, windows, numDays = 1) => {
        for (const engine of engines) {
          const plan = result[engine];
          nodeAssert.ok(plan && !plan.error, `${label}: ${engine} returns an agenda`);
          if (engine === 'glpk') nodeAssert.ok(plan.optimized, `${label}: uses GLPK`);
          const rows = plan.rows.flat();
          const chunks = rows.filter(row => ['fill', 'scheduled'].includes(row.kind) && row.i === 0);
          nodeAssert.equal(chunks.reduce((sum, row) => sum + (row.end - row.start) / 60000, 0), minutes,
            `${label}: ${engine} preserves lifetime task budget`);
          if (visits != null) {
            nodeAssert.equal(chunks.length, visits, `${label}: ${engine} uses ${visits} visit(s)`);
            nodeAssert.equal(rows.filter(row => row.kind === 'travel').length, visits * 2,
              `${label}: ${engine} only travels out and back for each required visit`);
            nodeAssert.ok(rows.filter(row => row.kind === 'travel').every(row => row.end - row.start === 900000),
              `${label}: ${engine} preserves 15-minute travel legs`);
          }
          for (let day = 0; day < numDays; day++) {
            const dayBase = today + day * 86400000;
            for (let i = 0; i < windows.length; i++) {
              const home = plan.rows[day].filter(row => row.kind === 'fill' && row.i === i + 1);
              nodeAssert.equal(home.length, 1, `${label}: ${engine} retains every home item on day ${day}`);
              nodeAssert.ok(home[0].start >= dayBase + windows[i][0] * 3600000 && home[0].end <= dayBase + windows[i][1] * 3600000,
                `${label}: ${engine} respects each home window`);
            }
            const work = plan.rows[day].filter(row => ['fill', 'scheduled', 'travel'].includes(row.kind));
            for (let i = 1; i < work.length; i++) {
              nodeAssert.ok(work[i].start >= work[i - 1].end, `${label}: ${engine} has no work/travel overlap`);
            }
          }
        }
        check(true, label);
      };
      verify('flexible home work', await runPlannerPair(page, [task, ...homeItems], settings, now, 1, true), 240, 1, [[9, 13], [12, 16], [15, 18]]);
      const timed = await runPlannerPair(page, [{ ...task, durationMinutes: 150, eventTime: today + 10 * 3600000 }, ...homeItems], settings, now, 1, true);
      verify('fixed remote first start', timed, 150, 1, [[9, 13], [12, 16], [15, 18]]);
      for (const engine of engines) {
        nodeAssert.equal(timed[engine].rows[0].find(row => row.i === 0).start, today + 10 * 3600000,
          `${engine} keeps the remote task's entered first start`);
      }
      const fixedHome = { ...homeItems[1], allowedTimeEnd: 12 * 60 + 30 };
      verify('unavoidable home interruption', await runPlannerPair(page,
        [{ ...task, allowedTimeStart: 9 * 60, allowedTimeEnd: 15 * 60 }, homeItems[0], fixedHome, homeItems[2]], settings, now, 1, true),
        240, 2, [[9, 13], [12, 12.5], [15, 18]]);
      verify('cross-day lifetime budget', await runPlannerPair(page,
        [{ ...task, durationMinutes: 480, dueDate: today + 86400000, earlyWindowDays: 1 }, ...homeItems], settings, now, 2, true),
        480, null, [[9, 13], [12, 16], [15, 18]], 2);

      const active = await page.evaluate(({ data, settings, today, now }) => {
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const state = createDayPlacementState(buildDayAgenda(data, settings, today), settings, { dayBase: today, now, weekMode: true });
          const candidates = data.map((h, i) => ({ h, i, priority: 1 }));
          for (const fill of candidates.slice(1)) {
            const fit = tryPlaceOnDay(state, fill, { settings, allowNetwork: false });
            commitPlacement(state, fill, fit);
          }
          placeBreakableSessions(state, candidates[0], { settings, allowNetwork: false });
          const chunks = state.fills.filter(entry => entry.fill.i === 0);
          setDoingNow('task', now, today, { completionMode: 'manual' });
          const snapshot = () => JSON.stringify(state.fills.map(entry => ({
            i: entry.fill.i, start: entry.fit.placeStart, end: entry.fit.placeEnd, loc: entry.fit.locId
          })));
          const before = snapshot();
          const improved = compactFastTravelRoutes([state], candidates, settings, { onlySplitTasks: true });
          return { split: chunks.length > 1, improved, unchanged: before === snapshot() };
        } finally { clearDoingNow(); globalThis.Date = RealDate; }
      }, { data: [task, ...homeItems], settings, today, now });
      check(active.split && active.improved === 0 && active.unchanged, 'route cleanup preserves clocks and location of active split work');
    }

    // ── Section 4: Meeting travel conflict (from meeting-travel-conflict-test.js) ──
    console.log('\n=== [4/4] Meeting & busy-time travel conflict preservation ===');
    await resetPage();
    {
      const today = new Date(2026, 10, 13).getTime();
      const now = today + (9 * 60 + 14) * 60000;
      const settings = plannerSettings([
        { label: 'night', days: [], start: 780, end: 1440 }
      ], {
        lastKnownLocationId: 'home', defaultTravelMode: 'driving',
        locations: [
          { id: 'home', name: 'Home', lat: 40, lng: -74 },
          { id: 'a', name: 'Store A', lat: 40.1, lng: -74 },
          { id: 'b', name: 'Store B', lat: 40.01, lng: -74 }
        ],
        travel: Object.fromEntries([['a', 'home', 14], ['b', 'home', 3], ['a', 'b', 14]].map(([a, b, minutes]) => [
          [a, b].sort().join('|'), { a, b, seconds: minutes * 60, metres: 1000, provider: 'manual', fetchedAt: now }
        ]))
      });
      const data = [
        baseHabit({ hid: 'a', name: 'Store A task', type: 'task', target: null, dueDate: today, durationMinutes: 30, priority: 0, allowedTimeStart: 628, allowedTimeEnd: 658, locationIds: ['a'], anywhereAllowed: false }),
        baseHabit({ hid: 'b', name: 'Store B task', type: 'task', target: null, dueDate: today, durationMinutes: 15, priority: 0, allowedTimeStart: 690, allowedTimeEnd: 730, locationIds: ['b'], anywhereAllowed: false }),
        baseHabit({ hid: 'meeting', name: 'Meeting', type: 'task', target: null, eventTime: today + 660 * 60000, durationMinutes: 30 })
      ];
      const cases = [
        { label: 'locationless meeting', data, settings, secondStart: 704, both: true },
        { label: 'locationless busy time', data: data.slice(0, 2), settings: { ...settings, blockedTimes: [...settings.blockedTimes, { label: 'Busy', days: [], start: 660, end: 690 }] }, secondStart: 704, both: true },
        { label: 'no valid post-meeting arrival', data: [data[0], { ...data[1], allowedTimeEnd: 712 }, data[2]], settings, both: false },
        { label: 'meeting resets the place', data: [{ ...data[0], allowedTimeStart: 610, allowedTimeEnd: 640 }, data[1], { ...data[2], locationIds: ['home'], anywhereAllowed: false }], settings, secondStart: 693, both: true },
        { label: 'morning location survives a long gap', data: [{ ...data[0], allowedTimeStart: 328, allowedTimeEnd: 358 }, data[1], data[2]], settings, now: today + (4 * 60 + 14) * 60000, secondStart: 704, both: true },
        { label: 'intervening stop establishes the meeting place', data: [{ ...data[0], allowedTimeStart: 600, allowedTimeEnd: 630 }, { ...data[1], allowedTimeEnd: 705 }, data[2], { ...data[1], hid: 'bridge', name: 'Earlier Store B stop', allowedTimeStart: 644, allowedTimeEnd: 659 }], settings, secondStart: 690, both: true, fillCount: 3 }
      ];
      for (const scenario of cases) {
        const plans = await page.evaluate(async ({ data, settings, now, glpkOk }) => {
          const RealDate = Date;
          globalThis.Date = class extends RealDate {
            constructor(...args) { super(...(args.length ? args : [now])); }
            static now() { return now; }
          };
          const previousSettings = sortSettings;
          sortSettings = settings;
          try {
            const out = {};
            for (const engine of glpkOk ? ['fast', 'glpk'] : ['fast']) {
              const week = engine === 'glpk'
                ? await buildWeekAgendaAsync(data, { ...settings, agendaOptimizer: true }, 1)
                : buildWeekAgenda(data, { ...settings, agendaOptimizer: false }, 1);
              const day = week.days[0];
              const rows = items => items.map(row => ({ kind: row.kind, i: row.i, start: row.start, end: row.end, seconds: row.seconds, from: row.from, to: row.to }));
              out[engine] = { optimized: week.optimized, solve: week.plannerSolveStatus, timeline: rows(day.timeline), home: rows(homeDaySequence(day, settings)) };
            }
            return out;
          } finally { globalThis.Date = RealDate; sortSettings = previousSettings; }
        }, { data: scenario.data, settings: scenario.settings, now: scenario.now || now, glpkOk });

        for (const [engine, plan] of Object.entries(plans)) {
          const label = `${scenario.label}: ${engine}`;
          if (engine === 'glpk') {
            nodeAssert.ok(plan.optimized, `${label} uses GLPK`);
            nodeAssert.ok(['optimal', 'feasible'].includes(plan.solve), `${label} retains a GLPK incumbent`);
          }
          for (const surface of ['timeline', 'home']) {
            const rows = plan[surface];
            const fills = rows.filter(row => row.kind === 'fill');
            if (scenario.both) {
              nodeAssert.equal(fills.length, scenario.fillCount || 2, `${label} keeps every errand on ${surface}`);
              const second = fills.find(row => row.i === 1);
              nodeAssert.equal(second.start, today + scenario.secondStart * 60000, `${label} uses real post-reservation arrival on ${surface}`);
            } else {
              nodeAssert.equal(fills.length, 1, `${label} rejects incompatible co-selection on ${surface}`);
            }
            const reservations = rows.filter(row => row.kind !== 'travel');
            for (const leg of rows.filter(row => row.kind === 'travel')) {
              nodeAssert.equal(leg.end - leg.start, leg.seconds * 1000, `${label} keeps full commute on ${surface}`);
              nodeAssert.ok(leg.end <= today + 660 * 60000 || leg.start >= today + 690 * 60000, `${label} never travels during meeting on ${surface}`);
              nodeAssert.ok(reservations.every(row => leg.end <= row.start || leg.start >= row.end), `${label} travel overlaps no work or busy time on ${surface}`);
            }
            for (const meeting of rows.filter(row => row.kind === 'scheduled')) {
              nodeAssert.equal(meeting.start, today + 660 * 60000, `${label} preserves meeting start`);
              nodeAssert.equal(meeting.end, today + 690 * 60000, `${label} preserves meeting end`);
            }
          }
        }
        check(true, scenario.label);
      }
    }

    check(pageErrors.length === 0, 'no pageerrors (got: ' + JSON.stringify(pageErrors) + ')');
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exitCode = fail ? 1 : 0;
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
