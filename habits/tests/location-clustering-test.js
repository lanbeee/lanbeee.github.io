// Consolidated Location Clustering test suite:
//   1. Co-location & objective-ordering (9 scenarios: mixed habit+task, ASAP, transitive,
//      flexible deferral, near-home isolation, hard-pin priority, quantitative travel,
//      closed-day constraint, preference vs travel)
//   2. Flexibility pull-earlier for location clustering (scenarios A-I, Fast & GLPK)
//   3. Same-side neighborhood returns before a later far pin (Fast & GLPK)
//   4. Snoozed item hard gate against cluster/link resurrection (Fast & GLPK)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/location-clustering-test.js
const {
  chromium, BASE, atTime, baseHabit, openEveningSettings,
  glpkAvailable, runPlannerPair, placedAnywhere
} = require('./helpers/planner-test-helpers');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

const sixAm = (() => { const d = new Date(); d.setHours(6, 0, 0, 0); return d.getTime(); })();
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
  { id: 'farA', name: 'FarA', lat: 40.950, lng: -74.000 },
  { id: 'farB', name: 'FarB', lat: 40.954, lng: -74.004 },
  { id: 'farC', name: 'FarC', lat: 40.952, lng: -74.003 }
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
      && typeof clusterNativeDueOnDay === 'function');
    const glpkOk = await glpkAvailable(page);

    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof setPlannerCurrentCoord === 'function') setPlannerCurrentCoord(null);
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: Co-location & objective ordering (from cluster-objective-test.js) ──
    console.log('\n=== [1/4] Co-location & objective ordering ===');
    const today = Date.now();
    const homeRoutine = {
      name: 'home routine', type: 'keepup', target: 1, logs: [today - 2 * 86400000],
      durationMinutes: 10, locationIds: ['home'], priority: 2
    };

    async function evalClusterWeek(habits, settingsOverrides = {}) {
      const weekly = settingsOverrides.availabilityMinutes || [600, 600, 600, 600, 600, 600, 600];
      const overrides = Object.assign(
        weekOverridesFromWeekly(sixAm, weekly),
        settingsOverrides.availabilityOverrides || {}
      );
      const settings = {
        preset: 'todayFirst', topics: [], travel: {}, defaultTravelMode: 'walking',
        availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
        availabilityOverrides: overrides,
        blockedTimes: [{ label: 'sleep', days: [0, 1, 2, 3, 4, 5, 6], start: 0, end: 360, locationId: 'home' }],
        lastKnownLocationId: 'home', locationWeight: 80, showWeekOnHome: true,
        ...settingsOverrides,
        availabilityOverrides: Object.assign(overrides, settingsOverrides.availabilityOverrides || {})
      };
      const raw = await page.evaluate(({ frozen, habits, settings }) => {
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
          const w = buildWeekAgenda(load(), s, 7);
          const reg = normalizeLocationRegistry(s.locations);
          const mode = s.defaultTravelMode;
          const days = w.days.map(d => ({
            offset: Math.round((d.dayBase - dayStart(Date.now())) / 86400000),
            fills: d.timeline.filter(r => r.kind === 'fill').map(r => ({ name: r.h.name, loc: r.locationId })),
            travel: d.timeline.filter(r => r.kind === 'travel').map(r => ({ from: r.from, to: r.to })),
            travelSeconds: d.travelSeconds
          }));
          return {
            totalTravel: w.totalTravelSeconds,
            homeToFar: travelEdgeBetweenIds('home', 'farA', reg, mode).seconds,
            farAToFarB: travelEdgeBetweenIds('farA', 'farB', reg, mode).seconds,
            days
          };
        } finally {
          globalThis.Date = RealDate;
          sortSettings = prevSettings;
        }
      }, { frozen: sixAm, habits, settings });
      const dayOf = name => {
        for (const d of raw.days) if (d.fills.some(f => f.name === name)) return d.offset;
        return null;
      };
      const hasTravelBetween = (offset, a, b) => {
        const d = raw.days.find(x => x.offset === offset);
        return !!d && d.travel.some(t => (t.from === a && t.to === b) || (t.from === b && t.to === a));
      };
      const travelOn = offset => {
        const d = raw.days.find(x => x.offset === offset);
        return d ? d.travelSeconds : 0;
      };
      return { ...raw, dayOf, hasTravelBetween, travelOn };
    }

    // 1. Mixed habit + task, far + co-located -> ONE day
    {
      console.log('\n[1.1 mixed habit+task far+co-located cluster]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA habit', type: 'keepup', target: 7, logs: [today - 8 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2, delayAllowanceDays: 3 },
        { name: 'farB task', type: 'task', dueDate: dayStartOf(2), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA habit'), b = w.dayOf('farB task');
      assert(a !== null && b !== null, 'both far items get placed');
      assert(a === b, `farA habit + farB task share one day (got farA@d${a}, farB@d${b})`);
      assert(w.hasTravelBetween(a, 'farA', 'farB'), 'cluster day chains farA<->farB directly (not via home)');
      assert(w.travelOn(a) <= w.homeToFar + w.farAToFarB + 60, 'cluster day travel ~= one commute + short hop');
    }

    // 2. Both due today, ample room -> grouped on today AND chained
    {
      console.log('\n[1.2 both due today (ample slot) cluster on today]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA habit', type: 'keepup', target: 1, logs: [today - 2 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2 },
        { name: 'farB task', type: 'task', dueDate: dayStartOf(0), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA habit'), b = w.dayOf('farB task');
      assert(a === 0 && b === 0, `both far items land TODAY (ASAP) - farA@d${a}, farB@d${b}`);
      assert(w.hasTravelBetween(0, 'farA', 'farB'), 'today chains farA<->farB directly');
    }

    // 3. Three co-located far items -> all on the SAME day (transitive)
    {
      console.log('\n[1.3 three co-located far items cluster transitively]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA item', type: 'task', dueDate: dayStartOf(3), durationMinutes: 20, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
        { name: 'farB item', type: 'task', dueDate: dayStartOf(3), durationMinutes: 20, locationIds: ['farB'], priority: 2, flexibilityDays: 0 },
        { name: 'farC item', type: 'task', dueDate: dayStartOf(3), durationMinutes: 20, locationIds: ['farC'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA item'), b = w.dayOf('farB item'), c = w.dayOf('farC item');
      assert(a !== null && b !== null && c !== null, 'all three far items get placed');
      assert(a === b && b === c, `all three share one day (farA@d${a}, farB@d${b}, farC@d${c})`);
    }

    // 4. Flexible far item defers to join a day-pinned far partner
    {
      console.log('\n[1.4 flexible far item defers to join day-pinned far partner]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA habit', type: 'keepup', target: 7, logs: [today - 8 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2, delayAllowanceDays: 5 },
        { name: 'farB task', type: 'task', dueDate: dayStartOf(4), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA habit'), b = w.dayOf('farB task');
      assert(a !== null && b !== null, 'both placed');
      assert(a === b, `flexible farA habit joins farB task on its day (farA@d${a}, farB@d${b})`);
      assert(b === 4, `farB task lands on its due day (d4, got d${b})`);
      assert(w.totalTravel < w.homeToFar * 1.6, `one trip, not two (travel ${w.totalTravel} < 1.6x commute ${w.homeToFar})`);
    }

    // 5. Near-home item is NOT pulled into a far cluster
    {
      console.log('\n[1.5 near-home item not over-deferred by far cluster]');
      const w = await evalClusterWeek([
        { name: 'home habit', type: 'keepup', target: 1, logs: [today - 2 * 86400000], durationMinutes: 30, locationIds: ['home'], priority: 2 },
        { name: 'farA task', type: 'task', dueDate: dayStartOf(2), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
        { name: 'farB task', type: 'task', dueDate: dayStartOf(2), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const h = w.dayOf('home habit');
      assert(h === 0, `home habit stays TODAY (ASAP), not dragged to the far cluster (got d${h})`);
    }

    // 6. Hard-pinned task does not defer to chase a far cluster
    {
      console.log('\n[1.6 hard-pinned task does not defer to chase a far cluster]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA critical', type: 'task', dueDate: dayStartOf(0), hardDue: true, durationMinutes: 30, locationIds: ['farA'], priority: 0, flexibilityDays: 0 },
        { name: 'farB later', type: 'task', dueDate: dayStartOf(1), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA critical');
      assert(a === 0, `hard-due P0 task stays TODAY despite a far partner tomorrow (got d${a})`);
    }

    // 7. Quantitative min-travel: grouped < 55% of split baseline
    {
      console.log('\n[1.7 grouped travel < 55% of split baseline]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA errand', type: 'task', dueDate: dayStartOf(3), durationMinutes: 30, locationIds: ['farA'], priority: 2, flexibilityDays: 0 },
        { name: 'farB errand', type: 'task', dueDate: dayStartOf(3), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const splitBaseline = w.homeToFar * 4;
      assert(w.totalTravel < splitBaseline * 0.55, `grouped travel (${w.totalTravel}s) < 55% of split (${splitBaseline}s)`);
    }

    // 8. Closed-day defers the whole cluster
    {
      console.log('\n[1.8 closed-day defers the whole cluster]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA closed', type: 'keepup', target: 1, logs: [today - 2 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2 },
        { name: 'farB closed', type: 'keepup', target: 1, logs: [today - 2 * 86400000], durationMinutes: 30, locationIds: ['farB'], priority: 2 }
      ], {
        locations: PLACES.map(p => (p.id === 'farA' || p.id === 'farB')
          ? { ...p, allowedTimeStart: 420, allowedTimeEnd: 1320, closedDays: [new Date(sixAm).getDay()] }
          : p)
      });
      const a = w.dayOf('farA closed'), b = w.dayOf('farB closed');
      assert(a !== null && b !== null, `both far habits get placed despite today being closed (farA@d${a}, farB@d${b})`);
      assert(a !== 0 && b !== 0, `neither placed on the closed day today (farA@d${a}, farB@d${b})`);
      assert(a === b, `still cluster on the next open day (farA@d${a}, farB@d${b})`);
    }

    // 9. Soft preferred-weekday yields to min-travel clustering
    {
      console.log('\n[1.9 soft preferred-weekday yields to min-travel clustering]');
      const w = await evalClusterWeek([
        homeRoutine,
        { name: 'farA habit', type: 'keepup', target: 7, logs: [today - 8 * 86400000], durationMinutes: 30, locationIds: ['farA'], priority: 2, delayAllowanceDays: 5, preferredWeekdays: [new Date(sixAm).getDay()] },
        { name: 'farB task', type: 'task', dueDate: dayStartOf(4), durationMinutes: 30, locationIds: ['farB'], priority: 2, flexibilityDays: 0 }
      ], { locations: PLACES });
      const a = w.dayOf('farA habit'), b = w.dayOf('farB task');
      assert(a !== null && b !== null, 'both placed');
      assert(a === b, `preferred-weekday habit still clusters with farB (farA@d${a}, farB@d${b})`);
      assert(w.totalTravel < w.homeToFar * 1.6, `one trip, not two (travel ${w.totalTravel} < 1.6x commute ${w.homeToFar})`);
    }

    // ── Section 2: Flexibility pull-earlier (from cluster-flex-pull-test.js) ──
    console.log('\n=== [2/4] Flexibility pull-earlier for location clustering ===');
    await resetPage();

    async function runFlexScenario({
      flex, type = 'keepup', withPartner = true, atCluster = false,
      partnerDueOffset = 2, optionalOrder = false, withDuePeer = false,
      originFromFirstBlock = false, unknownOrigin = false, partnerImpossible = false
    }) {
      return await page.evaluate(async (cfg) => {
        localStorage.removeItem('tings_v2');
        const today = dayStart(Date.now());
        const now = today + 10 * 3600000;
        const RealDate = Date;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
        FrozenDate.now = () => now;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        FrozenDate.prototype = RealDate.prototype;
        Object.setPrototypeOf(FrozenDate, RealDate);
        globalThis.Date = FrozenDate;
        const prevSettings = sortSettings;
        try {
          const clusterId = cfg.originFromFirstBlock ? 'home' : 'gym';
          const settings = {
            preset: 'todayFirst',
            showDueHabitsInAgenda: true, showDueTasksInAgenda: true, showPlannedItemsInAgenda: true,
            availabilityMinutes: Array(7).fill(360),
            availabilityOverrides: cfg.withDuePeer ? { [dateKey(today)]: 60 } : {},
            blockedTimes: cfg.unknownOrigin ? [] : [{ label: 'sleep', days: [], start: 0, end: 420, locationId: 'home' }],
            locations: cfg.originFromFirstBlock
              ? [{ id: 'home', name: 'Home', lat: 40.700, lng: -74.000 }]
              : [{ id: 'home', name: 'Home', lat: 40.700, lng: -74.000 }, { id: 'gym', name: 'Gym', lat: 40.750, lng: -74.000 }],
            travel: {}, pinnedLocationId: null, defaultTravelMode: 'walking',
            lastKnownLocationId: cfg.atCluster ? clusterId : null
          };
          saveSortSettings(settings);
          if (typeof sortSettings !== 'undefined') Object.assign(sortSettings, settings);
          const dayMs = 86400000;
          const data = [];
          if (cfg.withPartner) {
            data.push({
              hid: 'partner', name: 'Gym errand', type: 'task', target: null,
              dueDate: today + cfg.partnerDueOffset * dayMs, eventTime: null, durationMinutes: 30, priority: 2,
              locationIds: [clusterId], flexibilityDays: 0, logs: [], emoji: '🏋️', pinned: false,
              sample: false, snoozedUntil: null, topics: [], createdAt: now,
              allowedTimeStart: cfg.partnerImpossible ? 360 : null,
              allowedTimeEnd: cfg.partnerImpossible ? 420 : null,
              scheduleLinks: cfg.optionalOrder ? [{ anchorHid: 'subject', direction: 'after', adjacency: 'direct', requireSameDay: false }] : []
            });
          }
          if (cfg.withDuePeer) {
            data.push({
              hid: 'due-peer', name: 'Due peer', type: 'task', target: null,
              dueDate: today, eventTime: null, durationMinutes: 30, priority: 2,
              locationIds: [clusterId], flexibilityDays: 0, logs: [], emoji: '✅', pinned: false,
              sample: false, snoozedUntil: null, topics: [], createdAt: now, scheduleLinks: []
            });
          }
          data.push({
            hid: 'subject', name: cfg.type === 'reduce' ? 'Skip snack' : 'Lift',
            type: cfg.type, target: 5,
            logs: [today - 1 * dayMs], lastLog: today - 1 * dayMs, durationMinutes: cfg.type === 'reduce' ? 5 : 30,
            priority: 2, locationIds: [clusterId], flexibilityDays: cfg.flex, emoji: cfg.type === 'reduce' ? '🍩' : '💪',
            pinned: false, sample: false, snoozedUntil: null, topics: [], createdAt: now - 30 * dayMs
          });
          Storage.write(KEY, data);
          const summarize = week => {
            const fills = day => (week.days[day] && Array.isArray(week.days[day].agendaItems))
              ? week.days[day].agendaItems.map(it => it.h && it.h.hid).filter(Boolean) : [];
            return { d0: fills(0), d2: fills(2), d4: fills(4) };
          };
          const out = { fast: summarize(buildWeekAgenda(load(), loadSortSettings(), 7)) };
          if (cfg.glpkOk) out.exact = summarize(await buildWeekAgendaAsync(load(), loadSortSettings(), 7, {}));
          return out;
        } finally {
          globalThis.Date = RealDate;
          sortSettings = prevSettings;
        }
      }, {
        flex, type, withPartner, atCluster, partnerDueOffset, optionalOrder, withDuePeer,
        originFromFirstBlock, unknownOrigin, partnerImpossible, glpkOk
      });
    }

    console.log('\n[2.A] keepup clusters onto a native-due same-location partner');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 2 }))) {
      assert(r.d2.includes('subject'), `${engine}: subject clusters onto partner day 2 ` + JSON.stringify(r.d2));
      assert(r.d2.includes('partner'), `${engine}: partner task placed on its due day 2 ` + JSON.stringify(r.d2));
      assert(!r.d4.includes('subject'), `${engine}: subject not also placed on native due day 4 ` + JSON.stringify(r.d4));
    }

    console.log('\n[2.B] flex=0 -> no pull-earlier');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 0 }))) {
      assert(!r.d2.includes('subject'), `${engine}: flex=0 subject NOT pulled to day 2 ` + JSON.stringify(r.d2));
      assert(r.d4.includes('subject'), `${engine}: flex=0 subject waits for native due day 4 ` + JSON.stringify(r.d4));
    }

    console.log('\n[2.C] reduce never pulls earlier onto a cluster day');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 3, type: 'reduce' }))) {
      assert(!r.d2.includes('subject'), `${engine}: reduce NOT flex-pulled onto cluster day 2 ` + JSON.stringify(r.d2));
    }

    console.log('\n[2.D] no partner -> no pull-earlier');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 2, withPartner: false }))) {
      assert(!r.d2.includes('subject'), `${engine}: no partner -> subject not pulled to day 2 ` + JSON.stringify(r.d2));
      assert(r.d4.includes('subject'), `${engine}: subject still placed on native due day 4 ` + JSON.stringify(r.d4));
    }

    console.log('\n[2.E] same-origin pair creates no travel-saving early occurrence');
    for (const [engine, r] of Object.entries(await runFlexScenario({
      flex: 4, atCluster: true, partnerDueOffset: 0, optionalOrder: true, withDuePeer: true
    }))) {
      assert(!r.d0.includes('subject'), `${engine}: being at shared location does not pull flex habit early ` + JSON.stringify(r.d0));
      assert(r.d0.includes('partner') && r.d0.includes('due-peer'), `${engine}: optional ordering leaves capacity to due work ` + JSON.stringify(r.d0));
    }

    console.log('\n[2.F] first location-bearing block is an origin fallback');
    for (const [engine, r] of Object.entries(await runFlexScenario({
      flex: 4, originFromFirstBlock: true, partnerDueOffset: 0, optionalOrder: true, withDuePeer: true
    }))) {
      assert(!r.d0.includes('subject'), `${engine}: ended Sleep at shared place supplies unknown origin ` + JSON.stringify(r.d0));
      assert(r.d0.includes('partner') && r.d0.includes('due-peer'), `${engine}: block-derived origin leaves capacity to due work ` + JSON.stringify(r.d0));
    }

    console.log('\n[2.G] current location outranks first block location');
    {
      const g = await page.evaluate(() => {
        const today = dayStart(Date.now());
        const settings = {
          ...loadSortSettings(),
          locations: [{ id: 'home', name: 'Home', lat: 1, lng: 1 }, { id: 'away', name: 'Away', lat: 2, lng: 2 }],
          blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 420, locationId: 'home' }],
          pinnedLocationId: 'away', lastKnownLocationId: null
        };
        saveSortSettings(settings);
        if (typeof sortSettings !== 'undefined') Object.assign(sortSettings, settings);
        if (typeof setPlannerCurrentCoord === 'function') setPlannerCurrentCoord({ lat: 40.7128, lng: -74.0060 });
        const day = { dayBase: today, weekday: new Date(today).getDay(), isToday: true, dayKey: dateKey(today), totalMinutes: 60, slots: [], scheduled: [] };
        const pinnedState = createDayPlacementState(day, settings, { dayBase: today, weekMode: true });
        const pinnedTimelineSeed = dayTimelineSeedLocation(day, settings);
        const unpinnedSettings = { ...settings, pinnedLocationId: null };
        saveSortSettings(unpinnedSettings);
        if (typeof sortSettings !== 'undefined') Object.assign(sortSettings, unpinnedSettings);
        const gpsState = createDayPlacementState(day, unpinnedSettings, { dayBase: today, weekMode: true });
        const tomorrow = today + 86400000;
        const futureDay = { dayBase: tomorrow, weekday: new Date(tomorrow).getDay(), isToday: false, dayKey: dateKey(tomorrow), totalMinutes: 60, slots: [], scheduled: [] };
        const futureState = createDayPlacementState(futureDay, unpinnedSettings, { dayBase: tomorrow, weekMode: true });
        const result = {
          pinnedPlannerSeed: pinnedState.seedLocId, pinnedLive: pinnedState.liveLocId,
          timelineSeed: pinnedTimelineSeed, gpsPlannerSeed: gpsState.seedLocId,
          futurePlannerSeed: futureState.seedLocId,
          currentCoordId: typeof CURRENT_COORD_ID !== 'undefined' ? CURRENT_COORD_ID : '__current__'
        };
        if (typeof setPlannerCurrentCoord === 'function') setPlannerCurrentCoord(null);
        return result;
      });
      assert(g.pinnedPlannerSeed === 'away' && g.timelineSeed === 'away' && g.pinnedLive === 'away',
        'manual Away overrides both conflicting GPS and earlier Sleep at Home ' + JSON.stringify(g));
      assert(g.gpsPlannerSeed === g.currentCoordId, 'without a pin, far live GPS overrides earlier Sleep at Home ' + JSON.stringify(g));
      assert(g.futurePlannerSeed === 'home', 'future planning ignores today GPS and uses first block location ' + JSON.stringify(g));
    }

    console.log('\n[2.H] unknown origin cannot claim a travel-saving cluster');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 2, unknownOrigin: true }))) {
      assert(!r.d2.includes('subject'), `${engine}: no origin evidence -> no speculative pull ` + JSON.stringify(r.d2));
      assert(r.d4.includes('subject'), `${engine}: subject remains on native due day ` + JSON.stringify(r.d4));
    }

    console.log('\n[2.I] unplaceable partner cannot leave an orphan early trip');
    for (const [engine, r] of Object.entries(await runFlexScenario({ flex: 2, partnerImpossible: true }))) {
      assert(!r.d2.includes('partner') && !r.d2.includes('subject'), `${engine}: blocked partner -> neither placed early ` + JSON.stringify(r.d2));
      assert(r.d4.includes('subject'), `${engine}: flexible subject remains available on native due day ` + JSON.stringify(r.d4));
    }

    // ── Section 3: Same-side far pin (from cluster-same-side-far-pin-test.js) ──
    console.log('\n=== [3/4] Same-side neighborhood returns before far pin ===');
    await resetPage();
    {
      const result = await page.evaluate(async ({ base, glpkOk }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 13, 16, 9, 0).getTime();
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate);
        FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        const prevSettings = sortSettings;
        try {
          const today = dayStart(now);
          const edge = (a, b, seconds) => ({ a, b, seconds, metres: Math.round(seconds * 8), provider: 'manual', fetchedAt: now });
          const settings = {
            preset: 'todayFirst', showWeekOnHome: true, agendaOptimizer: true, focus: 'balanced',
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
            availabilityOverrides: {},
            showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
            showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
            lastKnownLocationId: 'home', defaultTravelMode: 'driving',
            agendaScoreWeights: { travel: 1, cluster: 1, day: 1, asap: 0.12, scarce: 0.05, preference: 1.5 },
            locations: [
              { id: 'home', name: 'Home', lat: 42.985, lng: -78.816 },
              { id: 'storeA', name: 'StoreA', lat: 42.979, lng: -78.817 },
              { id: 'storeB', name: 'StoreB', lat: 42.982, lng: -78.812 },
              { id: 'farEvent', name: 'FarEvent', lat: 43.024, lng: -78.739 }
            ],
            travel: {
              'home|storeA': edge('home', 'storeA', 120),
              'home|storeB': edge('home', 'storeB', 120),
              'storeA|storeB': edge('storeA', 'storeB', 127),
              'home|farEvent': edge('home', 'farEvent', 960),
              'storeA|farEvent': edge('storeA', 'farEvent', 750),
              'storeB|farEvent': edge('storeB', 'farEvent', 754)
            },
            blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 540, locationId: 'home' }]
          };
          sortSettings = settings;
          const mkKeepup = (hid, name, start, end, dur, locIds) => ({
            ...base, hid, name, type: 'keepup', target: 1, durationMinutes: dur, priority: 0,
            allowedTimeStart: start, allowedTimeEnd: end, lastLog: today - 86400000,
            logs: [today - 86400000], locationIds: locIds, anywhereAllowed: false, createdAt: now - 10 * 86400000
          });
          const mkStore = (hid, name, loc, dur) => ({
            ...base, hid, name, type: 'task', target: null, durationMinutes: dur, priority: 2,
            dueDate: today + 2 * 86400000, earlyWindowDays: 60, delayAllowanceDays: 0,
            locationIds: [loc], anywhereAllowed: false, createdAt: now - 10 * 86400000
          });
          const farVisit = {
            ...base, hid: 'far-visit', name: 'Far visit', type: 'task', target: null,
            durationMinutes: 180, breakable: true, minChunkMinutes: 15, priority: 0,
            dueDate: today, eventTime: today + 17.5 * 3600000,
            earlyWindowDays: 0, delayAllowanceDays: 0, flexibilityDays: 0,
            locationIds: ['farEvent'], anywhereAllowed: false, createdAt: now - 86400000
          };
          const data = [
            mkKeepup('home-window', 'Home window', 16 * 60 + 42, 19 * 60 + 12, 5, ['home']),
            mkStore('store-a', 'Store A return', 'storeA', 10),
            mkStore('store-b', 'Store B return', 'storeB', 15),
            farVisit
          ];
          const summarize = week => {
            const day = (week.days || [])[0] || {};
            const fills = (day.timeline || []).filter(row => row.kind === 'fill').map(row => ({
              name: row.h && row.h.name, loc: row.locationId || null,
              start: Math.round((row.start - today) / 60000), end: Math.round((row.end - today) / 60000)
            }));
            const storeNames = ['Store A return', 'Store B return'];
            const storeFills = fills.filter(row => storeNames.includes(row.name));
            const farFills = fills.filter(row => row.name === 'Far visit');
            const firstFar = farFills.reduce((min, row) => Math.min(min, row.start), Infinity);
            const lastFar = farFills.reduce((max, row) => Math.max(max, row.end), -Infinity);
            const split = storeFills.some(row => Number.isFinite(firstFar) && Number.isFinite(lastFar) && row.start >= firstFar && row.end <= lastFar);
            return {
              fills, split,
              storesBeforePin: storeFills.length === 2 && storeFills.every(row => row.end <= firstFar + 1),
              homeWindow: fills.some(row => row.name === 'Home window')
            };
          };
          const fastWeek = buildWeekAgenda(data, Object.assign({}, settings, { agendaOptimizer: false }), 1);
          let glpk = null;
          if (glpkOk) {
            const week = await buildWeekAgendaAsync(data, settings, 1);
            glpk = Object.assign({ optimized: Boolean(week.optimized) }, summarize(week));
          }
          return { fast: summarize(fastWeek), glpk };
        } finally { globalThis.Date = RealDate; sortSettings = prevSettings; }
      }, { base: baseHabit({}), glpkOk });

      assert(result.fast.homeWindow, `Fast still places the Home window ${JSON.stringify(result.fast)}`);
      assert(result.fast.storesBeforePin, `Fast finishes both neighborhood returns before the far pin ${JSON.stringify(result.fast)}`);
      assert(!result.fast.split, `Fast does not punch a neighborhood return through the far visit ${JSON.stringify(result.fast)}`);
      if (glpkOk) {
        assert(result.glpk.optimized, `GLPK used the optimizer ${JSON.stringify(result.glpk)}`);
        assert(result.glpk.homeWindow, `GLPK still places the Home window ${JSON.stringify(result.glpk)}`);
        assert(result.glpk.storesBeforePin, `GLPK finishes both neighborhood returns before the far pin ${JSON.stringify(result.glpk)}`);
        assert(!result.glpk.split, `GLPK does not punch a neighborhood return through the far visit ${JSON.stringify(result.glpk)}`);
      } else {
        console.log('  skip GLPK (unavailable)');
      }
    }

    // ── Section 4: Snoozed cluster eligibility (from snoozed-cluster-eligibility-test.js) ──
    console.log('\n=== [4/4] Snoozed cluster eligibility gate ===');
    await resetPage();
    {
      const now = atTime(10);
      const day = 86400000;
      const settings = openEveningSettings({
        availabilityMinutes: Array(7).fill(360),
        locations: [{ id: 'shared', name: 'Shared place', lat: 40, lng: -75 }],
        travel: {}
      });
      const partner = baseHabit({
        hid: 'partner', name: 'Due partner', type: 'task', target: null,
        dueDate: now, eventTime: null, durationMinutes: 30, priority: 2,
        locationIds: ['shared'], anywhereAllowed: false
      });
      const snoozed = baseHabit({
        hid: 'snoozed', name: 'Snoozed flexible item', type: 'keepup', target: 5,
        lastLog: now - day, logs: [now - day], flexibilityDays: 4, durationMinutes: 45,
        locationIds: ['shared'], anywhereAllowed: false, snoozedUntil: now + day,
        scheduleLinks: [{ anchorHid: 'partner', direction: 'after', adjacency: 'sometime', requireSameDay: true }]
      });
      const result = await runPlannerPair(page, [snoozed, partner], settings, now);
      for (const [label, week] of [['GLPK', result.glpk], ['Fast', result.fast]]) {
        if (label === 'GLPK' && !glpkOk) { console.log('  skip: GLPK unavailable'); continue; }
        assert(!week.error, `${label}: week builds without error ${week.error || ''}`);
        assert(placedAnywhere(week, 'Due partner') >= 30, `${label}: active due partner remains scheduled`);
        assert(placedAnywhere(week, 'Snoozed flexible item') === 0, `${label}: cluster/link expansion does not schedule the snoozed item`);
      }
      const helper = await page.evaluate(({ now, day }) => {
        const RealDate = Date;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
        FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        try {
          const today = dayStart(now);
          const snoozedPartner = normalize([{
            hid: 'sleeping-anchor', name: 'Sleeping anchor', type: 'keepup', target: 1,
            lastLog: today - 2 * day, logs: [today - 2 * day], durationMinutes: 15,
            flexibilityDays: 0, locationIds: ['shared'], anywhereAllowed: false, snoozedUntil: now + day
          }])[0];
          return clusterNativeDueOnDay(
            { h: snoozedPartner, i: 0, eligible: new Set([today]) }, today, new Date(today).getDay(), {}
          );
        } finally { globalThis.Date = RealDate; }
      }, { now, day });
      assert(helper === false, 'snoozed work cannot act as a native-due cluster anchor');
    }

    assert(pageErrors.length === 0, 'no pageerrors (got: ' + JSON.stringify(pageErrors) + ')');
    console.log('\n' + pass + ' passed, ' + fail + ' failed');
    process.exitCode = fail ? 1 : 0;
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
