// Consolidated Rhythm, Cadence & Flexibility Boundaries test suite:
//   1. Constrained weekly/monthly/fractional rhythms (3x/7d, 2x/7d, 2x/30d, 5x/8d)
//   2. High-frequency weekly target (15x/7d) & busy-day redistribution (Fast & GLPK)
//   3. Allowed-flexibility boundaries: early/delay independence, DST, closed due windows,
//      cluster weekday/monthday rules, timed plans & location rules (Fast & GLPK)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/rhythm-cadence-and-flex-test.js
const nodeAssert = require('assert');
const {
  chromium, BASE, atTime, baseHabit, plannerSettings,
  glpkAvailable, runPlannerPair
} = require('./helpers/planner-test-helpers');

let passed = 0, failed = 0;
function check(condition, message, detail = '') {
  if (condition) { passed += 1; console.log(`  ok: ${message}`); }
  else { failed += 1; console.error(`  FAIL: ${message}${detail ? ` :: ${detail}` : ''}`); }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      timezoneId: 'America/New_York',
      serviceWorkers: 'block'
    });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(String(error)));

    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof buildWeekAgendaAsync === 'function');
    const glpkOk = await glpkAvailable(page);

    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: Constrained weekly/monthly/fractional rhythms ────────
    console.log('\n=== [1/3] Constrained weekly, monthly & fractional rhythms ===');
    await resetPage();
    {
      const results = await page.evaluate(() => {
        const RealDate = Date;
        const localTs = (year, monthIndex, day, hour = 8) => new RealDate(year, monthIndex, day, hour, 0, 0, 0).getTime();
        const habit = (name, target, allowedWeekdays, lastLog, allowedMonthDays = [], logs = null) => ({
          hid: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
          name, type: 'keepup', target, flexibilityDays: 0, durationMinutes: 30,
          breakable: false, minChunkMinutes: 30,
          allowedTimeStart: null, allowedTimeEnd: null, preferredTimeStart: null, preferredTimeEnd: null,
          lastLog, logs: logs || (lastLog == null ? [] : [lastLog]),
          emoji: '', pinned: false, sample: false, snoozedUntil: null, topics: [],
          allowedWeekdays, allowedMonthDays, preferredWeekdays: [], preferredMonthDays: [],
          dueDate: null, eventTime: null, planByDate: null, hardDue: false, markDone: true,
          createdAt: localTs(2026, 0, 1), locationIds: [], anywhereAllowed: true, priority: 2, scheduleLinks: []
        });
        const settings = {
          ...DEFAULT_SORT_SETTINGS,
          preset: 'todayFirst', agendaOptimizer: false, showWeekOnHome: false,
          showDueHabitsInAgenda: true, showPlannedItemsInAgenda: true,
          availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
          availabilityOverrides: {}, blockedTimes: [], locations: [], travel: {}
        };
        const withClock = (now, fn) => {
          function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
          FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
          Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
          const originalDate = globalThis.Date;
          globalThis.Date = FrozenDate;
          try { return fn(); } finally { globalThis.Date = originalDate; }
        };
        const agendaResult = ({ now, name, target, weekdays = [], monthDays = [], lastLog, logs = null }) =>
          withClock(now, () => {
            const h = habit(name, target, weekdays, lastLog, monthDays, logs);
            const agenda = buildTodayAgenda([h], settings);
            const timeline = buildTodayTimeline(agenda, now);
            return {
              weekday: new RealDate(now).getDay(),
              included: agenda.agendaItems.some(item => item.h.name === name),
              placed: timeline.some(row => row.h && row.h.name === name)
            };
          });
        const weekPlacements = ({ now, name, target, weekdays = [], monthDays = [], lastLog, logs = null, numDays = 7 }) =>
          withClock(now, () => {
            const h = habit(name, target, weekdays, lastLog, monthDays, logs);
            const week = buildWeekAgenda([h], settings, numDays);
            return week.days
              .filter(day => (day.agendaItems || []).some(item => item.h && item.h.name === name))
              .map(day => {
                const date = new RealDate(day.dayBase);
                return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
              });
          });

        const threeTimes = [
          agendaResult({ now: localTs(2026, 7, 4), name: 'Tue Fri Sat habit', target: 7 / 3, weekdays: [2, 5, 6], lastLog: localTs(2026, 7, 1, 12) }),
          agendaResult({ now: localTs(2026, 7, 7), name: 'Tue Fri Sat habit', target: 7 / 3, weekdays: [2, 5, 6], lastLog: localTs(2026, 7, 4, 12) }),
          agendaResult({ now: localTs(2026, 7, 8), name: 'Tue Fri Sat habit', target: 7 / 3, weekdays: [2, 5, 6], lastLog: localTs(2026, 7, 7, 12) })
        ];
        const twoTimes = [
          agendaResult({ now: localTs(2026, 7, 7), name: 'Fri Sat habit', target: 7 / 2, weekdays: [5, 6], lastLog: localTs(2026, 7, 1, 12) }),
          agendaResult({ now: localTs(2026, 7, 8), name: 'Fri Sat habit', target: 7 / 2, weekdays: [5, 6], lastLog: localTs(2026, 7, 7, 12) })
        ];
        const disallowed = agendaResult({ now: localTs(2026, 7, 5), name: 'Tue Fri Sat habit', target: 7 / 3, weekdays: [2, 5, 6], lastLog: localTs(2026, 7, 4, 12) });
        const monthTimes = [
          agendaResult({ now: localTs(2026, 7, 1), name: 'First second habit', target: 30 / 2, monthDays: [1, 2], lastLog: localTs(2026, 6, 2, 12) }),
          agendaResult({ now: localTs(2026, 7, 2), name: 'First second habit', target: 30 / 2, monthDays: [1, 2], lastLog: localTs(2026, 7, 1, 12) })
        ];
        const disallowedMonthDay = agendaResult({ now: localTs(2026, 7, 3), name: 'First second habit', target: 30 / 2, monthDays: [1, 2], lastLog: localTs(2026, 7, 2, 12) });

        const fiveInEightLogs = [localTs(2026, 7, 1, 12)];
        const fiveInEight = [];
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 2), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[0], logs: [...fiveInEightLogs] }));
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 3), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[0], logs: [...fiveInEightLogs] }));
        fiveInEightLogs.push(localTs(2026, 7, 3, 12));
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 4), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[1], logs: [...fiveInEightLogs] }));
        fiveInEightLogs.push(localTs(2026, 7, 4, 12));
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 5), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[2], logs: [...fiveInEightLogs] }));
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 6), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[2], logs: [...fiveInEightLogs] }));
        fiveInEightLogs.push(localTs(2026, 7, 6, 12));
        fiveInEight.push(agendaResult({ now: localTs(2026, 7, 7), name: 'Five in eight', target: 8 / 5, lastLog: fiveInEightLogs[3], logs: [...fiveInEightLogs] }));

        const weekPlans = {
          threeTimes: weekPlacements({ now: localTs(2026, 7, 4), name: 'Tue Fri Sat week', target: 7 / 3, weekdays: [2, 5, 6], lastLog: localTs(2026, 7, 1, 12) }),
          twoTimes: weekPlacements({ now: localTs(2026, 7, 7), name: 'Fri Sat week', target: 7 / 2, weekdays: [5, 6], lastLog: localTs(2026, 7, 1, 12) }),
          monthTimes: weekPlacements({ now: localTs(2026, 7, 1), name: 'First second week', target: 30 / 2, monthDays: [1, 2], lastLog: localTs(2026, 6, 2, 12) }),
          fiveInEight: weekPlacements({ now: localTs(2026, 7, 2), name: 'Five in eight week', target: 8 / 5, lastLog: localTs(2026, 7, 1, 12), logs: [localTs(2026, 7, 1, 12)] })
        };
        return { threeTimes, twoTimes, disallowed, monthTimes, disallowedMonthDay, fiveInEight, weekPlans };
      });

      ['Tuesday', 'Friday', 'Saturday'].forEach((label, i) => {
        check(results.threeTimes[i].included && results.threeTimes[i].placed, `3x/7d Tue/Fri/Sat habit on ${label}`, JSON.stringify(results.threeTimes[i]));
      });
      ['Friday', 'Saturday'].forEach((label, i) => {
        check(results.twoTimes[i].included && results.twoTimes[i].placed, `2x/7d Fri/Sat habit on ${label}`, JSON.stringify(results.twoTimes[i]));
      });
      check(!results.disallowed.included && !results.disallowed.placed, 'constrained habit stays off disallowed weekday');
      ['1st', '2nd'].forEach((label, i) => {
        check(results.monthTimes[i].included && results.monthTimes[i].placed, `2x/30d month-day habit on ${label}`);
      });
      check(!results.disallowedMonthDay.included && !results.disallowedMonthDay.placed, 'month-day habit stays off disallowed date');
      const fiveInEightExpected = [false, true, true, false, true, true];
      ['Aug 2', 'Aug 3', 'Aug 4', 'Aug 5', 'Aug 6', 'Aug 7'].forEach((label, i) => {
        const appears = results.fiveInEight[i].included && results.fiveInEight[i].placed;
        check(appears === fiveInEightExpected[i], `5x/8d cadence ${fiveInEightExpected[i] ? 'appears' : 'waits'} on ${label}`);
      });
      const weekExpectations = {
        threeTimes: ['2026-08-04', '2026-08-07', '2026-08-08'],
        twoTimes: ['2026-08-07', '2026-08-08'],
        monthTimes: ['2026-08-01', '2026-08-02'],
        fiveInEight: ['2026-08-03', '2026-08-04', '2026-08-06', '2026-08-07']
      };
      Object.entries(weekExpectations).forEach(([key, expected]) => {
        check(JSON.stringify(results.weekPlans[key]) === JSON.stringify(expected),
          `week planner places ${key} on effective-frequency dates`,
          `expected=${JSON.stringify(expected)} actual=${JSON.stringify(results.weekPlans[key])}`);
      });
    }

    // ── Section 2: High-frequency weekly target (from rhythm-weekly-target-test.js) ──
    console.log('\n=== [2/3] High-frequency weekly target (15x/7d) ===');
    await resetPage();
    {
      const roundTrip = await page.evaluate(() => {
        const target = targetFromRhythmParts(15, 7);
        return { target, parts: rhythmParts(target), twoADay: targetFromRhythmParts(2, 1), label: formatRhythmLabel(target) };
      });
      check(roundTrip.parts.times === 15 && roundTrip.parts.days === 7, '15 times in 7 days stays 15x/7d');
      check(roundTrip.target < 0.5, 'stored target is below the old 0.5 floor');
      check(roundTrip.twoADay !== roundTrip.target, '15x/7d is not stored as 2x/1d');
      check(roundTrip.label === '15×/7d', 'rhythm label shows 15x/7d');

      const now = atTime(8);
      const data = [baseHabit({
        hid: 'nap', name: 'Nap', type: 'keepup', target: 7 / 15,
        durationMinutes: 30, priority: 0, minGapMinutes: 60,
        allowedTimeStart: 8 * 60, allowedTimeEnd: 20 * 60,
        scheduleOptions: [
          { id: 'one', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' },
          { id: 'two', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' },
          { id: 'three', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' }
        ]
      })];
      const settings = {
        preset: 'todayFirst', agendaOptimizer: true, focus: 'balanced', showWeekOnHome: true,
        availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
        showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
        showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
        locations: [], travel: {}, defaultTravelMode: 'walking',
        blockedTimes: [{ label: 'busy-midweek', days: [2, 3], start: 8 * 60, end: 18 * 60 }]
      };
      const result = await page.evaluate(async ({ data, settings, now, glpkOk }) => {
        const RealDate = Date;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
        FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        const previous = sortSettings;
        sortSettings = settings;
        const count = week => (week.days || []).map(day => (day.timeline || [])
          .filter(row => row.kind === 'fill' && row.h && row.h.hid === 'nap').length);
        try {
          const normalized = normalize(data);
          const fast = count(buildWeekAgenda(normalized, { ...settings, agendaOptimizer: false }, 7));
          let glpk = null;
          if (glpkOk) {
            try { glpk = count(await buildWeekAgendaAsync(normalized, { ...settings, agendaOptimizer: true }, 7)); }
            catch (error) { glpk = { error: String(error && error.message || error) }; }
          }
          return { fast, glpk };
        } finally { globalThis.Date = RealDate; sortSettings = previous; }
      }, { data, settings, now, glpkOk });

      const fastTotal = result.fast.reduce((sum, n) => sum + n, 0);
      check(fastTotal > 7, 'fast places more than one nap per week-day average');
      check(fastTotal <= 15, 'fast respects the 15/week cap');
      const quiet = result.fast[0] + result.fast[1] + result.fast[4] + result.fast[5] + result.fast[6];
      const busy = result.fast[2] + result.fast[3];
      check(quiet >= busy, 'fast puts more extra naps on less busy days');
      if (glpkOk && !result.glpk.error) {
        const glpkTotal = result.glpk.reduce((sum, n) => sum + n, 0);
        check(glpkTotal > 7 && glpkTotal <= 15, 'glpk also uses the weekly 15 cap');
      } else if (result.glpk && result.glpk.error) {
        check(false, 'glpk ' + result.glpk.error);
      }
    }

    // ── Section 3: Allowed flexibility boundaries (from allowed-flexibility-boundaries-test.js) ──
    console.log('\n=== [3/3] Allowed flexibility boundaries ===');
    await resetPage();
    {
      const day = 86400000;
      const today = Date.parse('2026-11-03T00:00:00-05:00');
      const now = today + 10 * 3600000;
      const settings = plannerSettings([
        { label: 'morning', days: [], start: 0, end: 540, locationId: 'home' },
        { label: 'night', days: [], start: 1200, end: 1440, locationId: 'home' }
      ], {
        locations: [{ id: 'home', name: 'Home', lat: 40, lng: -74 }, { id: 'trip', name: 'Trip', lat: 40.1, lng: -74 }],
        defaultTravelMode: 'driving'
      });
      const habit = props => baseHabit({
        hid: 'subject', name: 'Subject', priority: 2,
        target: 5, lastLog: today - day, logs: [today - day], earlyWindowDays: 1, delayAllowanceDays: 0, ...props
      });
      const task = (offset, props = {}) => baseHabit({
        hid: 'partner', name: 'Partner', type: 'task', target: null, priority: 1, dueDate: today + offset * day, ...props
      });
      const verifyBoundary = async (label, data, cfg, verify) => {
        const result = await runPlannerPair(page, data, cfg, now, 7, true);
        for (const [engine, week] of Object.entries(result)) {
          if (engine === 'glpk' && !glpkOk) continue;
          nodeAssert(week && !week.error, `${label} ${engine}: ${week?.error || 'build'}`);
          if (engine === 'glpk') nodeAssert(week.optimized, `${label}: real GLPK solve`);
          const subject = week.rows.flatMap((rows, d) => rows.filter(r => r.i === 0 && ['fill', 'scheduled'].includes(r.kind)).map(r => ({ ...r, d })));
          verify(subject, engine);
        }
        check(true, label);
      };

      const link = [{ anchorHid: 'partner', direction: 'after', adjacency: 'sometime', requireSameDay: true }];
      await verifyBoundary('links cannot pull beyond early allowance', [habit({ scheduleLinks: link }), task(0)], settings, rows => {
        nodeAssert(rows.length); nodeAssert(rows.every(r => r.d >= 3), 'earliest day is due day 4 minus early 1');
      });
      await verifyBoundary('each linked occurrence uses its new rhythm reference', [
        habit({ target: 3, lastLog: today - 3 * day, logs: [today - 3 * day], scheduleLinks: link }),
        baseHabit({ hid: 'partner', name: 'Partner', target: 1, priority: 1, lastLog: today - day, logs: [today - day] })
      ], settings, rows => {
        nodeAssert(rows.length >= 2);
        for (let i = 1; i < rows.length; i++) nodeAssert(rows[i].d - rows[i - 1].d >= 2, 'no extras inside minimum gap');
      });
      for (const restriction of [{ allowedWeekdays: [6] }, { allowedMonthDays: [7] }]) {
        await verifyBoundary('cluster obeys ' + Object.keys(restriction)[0], [
          habit({ ...restriction, earlyWindowDays: 3, locationIds: ['trip'], anywhereAllowed: false }),
          task(2, { locationIds: ['trip'], anywhereAllowed: false })
        ], settings, rows => { nodeAssert(rows.length); nodeAssert(rows.every(r => r.d === 4), 'only allowed Saturday November 7'); });
      }
      for (const breakable of [false, true]) {
        await verifyBoundary('closed due window cannot extend delay ' + breakable, [habit({
          target: 3, lastLog: today - day, logs: [today - day], breakable, minChunkMinutes: 30,
          allowedTimeStart: 600, allowedTimeEnd: 660, delayAllowanceDays: 1
        })], {
          ...settings, blockedTimes: [...settings.blockedTimes, { label: 'closed', days: [4, 5, 6], start: 540, end: 1200 }]
        }, rows => nodeAssert.strictEqual(rows.length, 0, 'no placement beyond Friday last on-time day'));
      }
      await verifyBoundary('later virtual occurrences keep the delay bound', [habit({
        target: 3, lastLog: today - 3 * day, logs: [today - 3 * day], delayAllowanceDays: 1,
        allowedTimeStart: 660, allowedTimeEnd: 720
      })], {
        ...settings, blockedTimes: [...settings.blockedTimes, { label: 'next cycle closed', days: [5, 6], start: 540, end: 1200 }]
      }, rows => { nodeAssert.strictEqual(rows.length, 1); nodeAssert.strictEqual(rows[0].d, 0); });
      await verifyBoundary('last allowed delay day stays usable', [habit({
        target: 3, lastLog: today - day, logs: [today - day], delayAllowanceDays: 1,
        allowedTimeStart: 660, allowedTimeEnd: 720
      })], {
        ...settings, blockedTimes: [...settings.blockedTimes, { label: 'due closed', days: [4], start: 540, end: 1200 }]
      }, rows => { nodeAssert(rows.length); nodeAssert.strictEqual(rows[0].d, 3); });
      const beforeDst = Date.parse('2026-10-27T00:00:00-04:00');
      await verifyBoundary('DST cannot turn a due-today rhythm into overdue catch-up', [habit({
        target: 7, lastLog: beforeDst, logs: [beforeDst], allowedTimeStart: 660, allowedTimeEnd: 720
      })], {
        ...settings, blockedTimes: [...settings.blockedTimes, { label: 'due closed', days: [2], start: 540, end: 1200 }]
      }, rows => nodeAssert.strictEqual(rows.length, 0));
      await verifyBoundary('early allowance does not grant delay', [habit({
        target: 3, lastLog: today - day, logs: [today - day], earlyWindowDays: 5,
        allowedTimeStart: 600, allowedTimeEnd: 660
      })], {
        ...settings, blockedTimes: [...settings.blockedTimes, { label: 'due closed', days: [4], start: 540, end: 1200 }]
      }, rows => nodeAssert.strictEqual(rows.length, 0));
      await verifyBoundary('overdue catch-up obeys days and time', [habit({
        target: 3, lastLog: today - 10 * day, logs: [today - 10 * day],
        allowedWeekdays: [4], allowedMonthDays: [5],
        allowedTimeStart: 780, allowedTimeEnd: 840, preferredTimeStart: 540, preferredTimeEnd: 600
      })], settings, rows => {
        nodeAssert(rows.length);
        nodeAssert(rows.every(r => r.d === 2 && r.start >= today + 2 * day + 780 * 60000 && r.end <= today + 2 * day + 840 * 60000));
      });
      await verifyBoundary('unresolved allowed anchor is closed', [habit({
        target: 1, allowedTimeStartAnchor: 'habit', allowedTimeStartAnchorHabitId: 'missing', allowedTimeEnd: 840
      })], settings, rows => nodeAssert.strictEqual(rows.length, 0));
      for (const props of [
        { allowedWeekdays: [4] }, { allowedMonthDays: [5] },
        { allowedTimeStart: 780, allowedTimeEnd: 840 }, { allowedTimeStart: 570, allowedTimeEnd: 615 }
      ]) {
        await verifyBoundary('timed plans obey ' + JSON.stringify(props), [habit({
          ...props, logs: [today - day, { ts: today + 600 * 60000, plan: true, timed: true }]
        })], settings, rows => nodeAssert(!rows.some(row => row.kind === 'scheduled'), 'invalid timed plan cannot reserve a row'));
      }
      await verifyBoundary('valid timed plan remains scheduled', [habit({
        allowedTimeStart: 600, allowedTimeEnd: 660, logs: [today - day, { ts: today + 600 * 60000, plan: true, timed: true }]
      })], settings, rows => nodeAssert(rows.some(row => row.kind === 'scheduled' && row.d === 0)));
      await verifyBoundary('timed plans advance subsequent rhythm without borrowing early days', [habit({
        target: 3, earlyWindowDays: 0, allowedTimeStart: 600, allowedTimeEnd: 660,
        logs: [today - day, { ts: today + 600 * 60000, plan: true, timed: true }]
      })], settings, rows => nodeAssert.deepStrictEqual(rows.map(row => row.d), [0, 3, 6]));
      for (const anywhereAllowed of [false, true]) {
        await verifyBoundary('explicit timed place obeys anywhere=' + anywhereAllowed, [habit({
          type: 'task', target: null, lastLog: null, dueDate: today - day, locationIds: ['trip'], anywhereAllowed,
          logs: [{ ts: today + 600 * 60000, plan: true, timed: true, locationId: 'home' }]
        })], settings, rows => {
          if (anywhereAllowed) nodeAssert(rows.some(row => row.kind === 'scheduled' && row.locationId === 'home'));
          else { nodeAssert(rows.length); nodeAssert(rows.every(row => row.kind !== 'scheduled' && row.locationId === 'trip')); }
        });
      }
    }

    check(pageErrors.length === 0, 'no page errors', pageErrors.join(' | '));
    console.log(`\n# ${passed} passed, ${failed} failed`);
    if (failed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
