// Consolidated forecast & drop-reminder test suite:
//   1. Open-app forecast audit (26 cases)
//   2. Closed-app forecast audit (24 cases)
//   3. Prayer-anchored warm cache survival under forecast & adoption
//   4. Drop-reminder cutoffs, travel/hours/linked cutoffs, refinement stability
//   5. Drop-alarm full cycle (morning arming, transitions, overnight cushion, stress)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/planner-forecast-and-drop-reminders-test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
  chromium, BASE, baseHabit, openEveningSettings, glpkAvailable
} = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      timezoneId: 'America/New_York',
      serviceWorkers: 'block'
    });
    const page = await context.newPage();
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof forecastAgendaRisks === 'function');
    await page.addScriptTag({ url: '/tests/helpers/planner-cutoff-audit.js' });
    await page.addScriptTag({ url: '/tests/helpers/planner-forecast-audit.js' });

    const glpkOk = await glpkAvailable(page);
    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof clearPrayerTimesCache === 'function') clearPrayerTimesCache();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: Open-app forecast audit ─────────────────────────────
    console.log('\n[1/5] Open-app forecast audit');
    await resetPage();
    {
      const report = await page.evaluate(() => runPlannerForecastAudit());
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync('test-results/planner-forecast-audit.json', JSON.stringify(report, null, 2));
      console.log(JSON.stringify({
        cases: report.cases.length, drops: report.drops, lateWarnings: report.lateWarnings,
        replays: report.replays, probes: report.probes, forecastMs: report.forecastMs,
        confirmedChecks: report.confirmedChecks, cachedMismatch: report.cachedMismatch,
        earlierCutoffs: report.earlierCutoffs
      }));
      assert.equal(report.cases.length, 26);
      assert(report.replays > 0, 'both engines use complete feasible clock replay');
      assert(report.cases.every(c => c.forecast.probes === 1), 'shared batch has a fixed probe cap');
      assert.equal(report.lateWarnings, 0, 'fifteen-minute warnings never postpone an earlier cutoff to the future sample');
      assert.equal(report.lateLeadChecks, 0, 'every imminent warning respects its earlier deadline');
      assert(report.earlierCutoffs > 0, 'audit exercises loss before the forecast sample');
      assert.equal(report.cachedMismatch, 0, 'confirmed losses are absent from the reusable normal week');
    }

    // ── Section 2: Closed-app forecast audit ───────────────────────────
    console.log('\n[2/5] Closed-app forecast audit');
    await resetPage();
    {
      const report = await page.evaluate(() => runPlannerClosedForecastAudit());
      fs.mkdirSync('test-results', { recursive: true });
      fs.writeFileSync('test-results/planner-closed-forecast-audit.json', JSON.stringify(report, null, 2));
      assert.equal(report.cases.length, 24);
      assert(report.warnings > 0, 'complex future losses produce closed-app warnings');
      assert.equal(report.cachedMismatch, 0, 'confirmed warnings match the prepared normal agenda');
      assert(report.estimated > 0, 'closed execution retains early estimates');
      assert(report.cases.every(c => c.probes === 1), 'closed preparation has a one normal future build');
      console.log(JSON.stringify({
        cases: report.cases.length, warnings: report.warnings, estimated: report.estimated,
        probes: report.probes, elapsedMs: report.elapsedMs
      }));
    }

    // ── Section 3: Prayer-anchored forecast cache survival ─────────────
    console.log('\n[3/5] Prayer-anchored forecast cache survival');
    await resetPage();
    {
      const results = await page.evaluate(async ({ base, settings, exactAvailable }) => {
        const RealDate = Date;
        const dayBase = new RealDate(2026, 9, 5).getTime();
        let clock = dayBase + 6 * 3600000;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(clock); }
        FrozenDate.now = () => clock;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        FrozenDate.prototype = RealDate.prototype;
        Object.setPrototypeOf(FrozenDate, RealDate);
        globalThis.Date = FrozenDate;
        const previousSettings = sortSettings;
        sortSettings = settings;
        try {
          const data = normalize([
            {
              ...base, hid: 'morning', name: 'Morning critical', target: 1, priority: 0, durationMinutes: 2,
              allowedTimeStartAnchor: 'fajr', allowedTimeEndAnchor: 'sunrise', allowedTimeEndOffsetMin: -5
            },
            {
              ...base, hid: 'evening', name: 'Evening critical', target: 1, priority: 0, durationMinutes: 5,
              allowedTimeStartAnchor: 'maghrib', allowedTimeEndAnchor: 'isha', allowedTimeEndOffsetMin: -10
            },
            {
              ...base, hid: 'flex', name: 'Flexible preferred work', target: 1, priority: 0, durationMinutes: 30,
              preferredTimeStart: 240, preferredTimeEnd: 540,
              scheduleOptions: [{ id: 'flex-row', start: 0, end: 1440, sameDayMode: 'alternative' }]
            }
          ]);
          save(data);
          clearPrayerTimesCache();
          const expected = data.slice(0, 2).map(h => ({ hid: h.hid, windows: fillDayWindows(h, dayBase, 'home') }));
          const sun = weatherSunTimesFor({ dayBase });
          const window = expected[0].windows[0];
          clock = Math.max(window.start, window.end - 30 * 60000);
          const target = clock + 5 * 60000;
          const output = [];
          for (const exact of exactAvailable ? [false, true] : [false]) {
            const build = () => exact
              ? buildWeekAgendaAsync(data, { ...settings, agendaOptimizer: true }, 7)
              : buildWeekAgenda(data, { ...settings, agendaOptimizer: false }, 7);
            const first = await build();
            const forecast = await forecastAgendaRisks(first, data, settings, exact ? 'exact' : 'fast', {
              owners: ['morning', 'evening'], targetAt: target
            });
            const future = forecast.futureWeek;
            const rows = (future?.days[0]?.timeline || []).filter(r => r.kind === 'fill');
            output.push({
              exact, probes: forecast.probes, normalWeek: forecast.normalWeek,
              legal: expected.every(({ hid, windows }) => {
                const row = rows.find(r => data[r.i]?.hid === hid);
                return row && windows.some(w => row.start >= w.start && row.end <= w.end);
              }),
              morning: rows.some(r => data[r.i]?.hid === 'morning'),
              restored: JSON.stringify(expected) === JSON.stringify(
                data.slice(0, 2).map(h => ({ hid: h.hid, windows: fillDayWindows(h, dayBase, 'home') }))
              ),
              risks: Object.keys(forecast.risks).filter(k => k.startsWith('morning:'))
            });
            const again = await forecastAgendaRisks(first, data, settings, exact ? 'exact' : 'fast', {
              owners: ['morning'], targetAt: target
            });
            const morning = again.futureWeek.days[0].timeline.find(r => r.kind === 'fill' && data[r.i]?.hid === 'morning');
            output[output.length - 1].repeatLegal = Boolean(morning && morning.start >= window.start && morning.end <= window.end);
          }
          globalThis.Date = class extends RealDate {
            constructor(...args) { super(...(args.length ? args : [target])); }
            static now() { return target; }
          };
          const forecastSun = weatherSunTimesFor({ dayBase });
          return { output, sunStable: JSON.stringify(sun) === JSON.stringify(forecastSun) && Boolean(sun) };
        } finally {
          globalThis.Date = RealDate;
          sortSettings = previousSettings;
          clearPrayerTimesCache();
        }
      }, {
        base: baseHabit({ lastLog: null, createdAt: new Date(2026, 9, 1).getTime() }),
        settings: openEveningSettings({
          blockedTimes: [],
          locations: [{ id: 'home', name: 'Home', lat: 43, lng: -79 }],
          lastKnownLocationId: 'home', homeCityLat: 43, homeCityLng: -79,
          prayerMethod: 'NorthAmerica', prayerMadhab: 'hanafi'
        }),
        exactAvailable: glpkOk
      });
      for (const row of results.output) {
        const label = row.exact ? 'GLPK' : 'Fast';
        assert(row.normalWeek && row.probes === 1, `${label}: one normal future build`);
        assert(row.morning && row.legal, `${label}: forecast retains critical occurrences inside their real prayer windows`);
        assert(row.repeatLegal && row.restored, `${label}: repeat forecast and restored clock preserve cached anchors`);
        assert.deepEqual(row.risks, [], `${label}: no false morning drop`);
        console.log(`  ok: ${label} warm prayer cache survives forecast and adoption`);
      }
      assert(results.sunStable, 'cached sunrise/sunset remain valid under the forecast clock');
    }

    // ── Section 4: Drop reminders, cutoffs & refinement stability ──────
    console.log('\n[4/5] Drop reminders, cutoffs & refinement stability');
    await resetPage();
    {
      const result = await page.evaluate(async glpkOk => {
        const RealDate = Date;
        const base = dayStart(Date.now());
        const now = base + 14.5 * 3600000;
        let clock = now;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(clock); }
        FrozenDate.now = () => clock;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        FrozenDate.prototype = RealDate.prototype;
        Object.setPrototypeOf(FrozenDate, RealDate);
        globalThis.Date = FrozenDate;
        const previousSettings = sortSettings;
        try {
          const settings = {
            ...loadSortSettings(),
            blockedTimes: [], blockedTimeOverrides: {}, blockedTimeExceptions: {},
            locations: [], travel: {},
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
            availabilityOverrides: {}, agendaOptimizer: true
          };
          sortSettings = settings;
          const habit = {
            hid: 'short', name: 'Ten-minute habit', type: 'keepup', target: 1, priority: 2, durationMinutes: 10,
            allowedTimeStart: 870, allowedTimeEnd: 945, createdAt: base - 86400000, logs: []
          };
          const fixed = {
            hid: 'event', name: 'Fixed event', type: 'task', priority: 0,
            eventTime: base + 15 * 3600000, durationMinutes: 60, logs: []
          };
          const high = {
            hid: 'high', name: 'Higher priority commitment', type: 'keepup', target: 1, priority: 0,
            durationMinutes: 60, allowedTimeStart: 900, allowedTimeEnd: 960,
            createdAt: base - 86400000, logs: []
          };
          const results = [];
          for (const blocker of [fixed, high]) {
            for (const exact of glpkOk ? [false, true] : [false]) {
              clock = now;
              const data = normalize([habit, blocker]);
              const week = exact ? await buildWeekAgendaAsync(data, settings, 1) : buildWeekAgenda(data, settings, 1);
              const row = week.days[0].timeline.find(r => r.h?.hid === 'short');
              const prefs = { enabled: true, items: { 'item:short': { missed: exact ? 'alarm' : 'notification', missedLeadMinutes: 5 } } };
              const early = nativeReminderEvents(week, data, settings, prefs, now).find(e => e.reminderEdge === 'missed');
              clock = base + (14 * 60 + 45) * 60000 + 1;
              const forecast = await forecastAgendaRisks(week, data, settings, exact ? 'exact' : 'fast', { owners: ['short'] });
              forecast.revision = 'simple';
              applyAgendaRiskForecast(week, forecast, data);
              week.forecastRevision = 'simple';
              const warning = nativeReminderEvents(week, data, settings, prefs, clock).find(e => e.reminderEdge === 'missed');
              const sliding = shiftAgendaFillToNow(week.days[0].timeline, week.days[0].timeline.indexOf(row), base + (14 * 60 + 51) * 60000);
              clock = base + (14 * 60 + 51) * 60000;
              const after = exact ? await buildWeekAgendaAsync(data, settings, 1) : buildWeekAgenda(data, settings, 1);
              const dropped = nativeReminderEvents(after, data, settings, prefs, clock, week).filter(e => e.key.includes(':Slipped:'));
              results.push({
                exact, blocker: blocker.hid, dropAt: row?.dropAt, at: warning?.at, delivery: warning?.delivery,
                early: Boolean(early), stillOnAgenda: after.days[0].timeline.some(r => r.h?.hid === 'short'),
                sliding: sliding !== null, dropped: dropped.length
              });
            }
          }
          // No fragmentation loophole: two five-minute slivers cannot fit ten minutes.
          clock = now;
          const data = normalize([habit]);
          const day = { dayBase: base, timeline: [{ kind: 'fill', h: data[0], i: 0, start: now, end: now + 600000 }] };
          const fragmented = {
            ...settings,
            blockedTimes: [{ label: 'A', start: 875, end: 880, days: [] }, { label: 'B', start: 885, end: 1440, days: [] }]
          };
          const impossible = agendaOccurrenceDropAt(data[0], day.timeline[0], day, fragmented, data);
          const places = [{ id: 'home', name: 'Home', lat: 40, lng: -74 }, { id: 'shop', name: 'Shop', lat: 40.01, lng: -74 }];
          const travelSettings = {
            ...settings, locations: places, lastKnownLocationId: 'home',
            travel: { 'home|shop': { a: 'home', b: 'shop', seconds: 300, metres: 500, provider: 'manual', fetchedAt: now } }
          };
          sortSettings = travelSettings;
          const located = normalize([
            { ...habit, locationIds: ['home'], anywhereAllowed: false },
            { ...fixed, locationIds: ['shop'], anywhereAllowed: false }
          ]);
          const locatedDay = {
            dayBase: base,
            timeline: [
              { kind: 'fill', h: located[0], i: 0, locationId: 'home', start: now, end: now + 600000 },
              { kind: 'scheduled', h: located[1], i: 1, locationId: 'shop', start: base + 15 * 3600000, end: base + 16 * 3600000 }
            ]
          };
          const travelCutoff = agendaOccurrenceDropAt(located[0], locatedDay.timeline[0], locatedDay, travelSettings, located);
          const hoursSettings = {
            ...travelSettings,
            locations: [{ ...places[0], allowedTimeStart: 870, allowedTimeEnd: 895 }, places[1]],
            travel: {}
          };
          sortSettings = hoursSettings;
          const hoursCutoff = agendaOccurrenceDropAt(
            located[0], locatedDay.timeline[0],
            { ...locatedDay, timeline: locatedDay.timeline.slice(0, 1) },
            hoursSettings, located
          );
          sortSettings = settings;
          const linkedData = normalize([habit, { ...habit, hid: 'partner', name: 'Linked predecessor', priority: 5 }]);
          localStorage.setItem(KEY, JSON.stringify(linkedData));
          upsertOrderConstraint({ dayBase: base, beforeHid: 'partner', afterHid: 'short', adjacency: 'direct' });
          const linkedDay = {
            dayBase: base,
            timeline: [
              { kind: 'fill', h: linkedData[1], i: 1, start: now, end: now + 600000 },
              { kind: 'fill', h: linkedData[0], i: 0, start: now + 600000, end: now + 1200000 }
            ]
          };
          const linkedCutoff = agendaOccurrenceDropAt(linkedData[0], linkedDay.timeline[1], linkedDay, settings, linkedData);
          saveOrderConstraintsForDrop(base, []);
          // Idle polish must not remove displayed ordinary work or move imminent clocks.
          const qualityData = normalize([habit, { ...habit, hid: 'extra', priority: 0, breakable: true, durationMinutes: 60 }]);
          const row = { kind: 'fill', i: 0, start: now + 120000, end: now + 720000, occurrenceKey: 'short:main' };
          const week = rows => ({ days: [{ dayBase: base, timeline: rows }], optimized: true });
          const baseline = week([row]);
          const more = { kind: 'fill', i: 1, start: now + 1800000, end: now + 5400000 };
          const rejectsDrop = !homeAgendaRefinementIsBetter(baseline, week([more]), qualityData, settings);
          const rejectsImminentMove = !homeAgendaRefinementIsBetter(
            baseline, week([{ ...row, start: row.start + 60000, end: row.end + 60000 }, more]), qualityData, settings
          );
          const expiredTravelPlan = homeAgendaTickPlan(
            week([{ ...row, start: now + 20 * 60000, end: now + 30 * 60000, dropAt: now - 1 }]), now
          );
          return {
            base, results, impossible, rejectsDrop, rejectsImminentMove,
            travelCutoff, hoursCutoff, linkedCutoff, expiredTravelPlan
          };
        } finally {
          globalThis.Date = RealDate;
          sortSettings = previousSettings;
        }
      }, glpkOk);

      for (const r of result.results) {
        assert.equal(r.dropAt, result.base + (14 * 60 + 50) * 60000 + 1, JSON.stringify(r));
        assert.equal(r.at, result.base + (14 * 60 + 45) * 60000 + 2001, 'inside the estimated lead warns promptly, without postponing for a restored future row');
        assert.equal(r.early, true, 'constraint-aware estimate is armed before forecast');
        assert.equal(r.delivery, r.exact ? 'alarm' : 'notification');
        assert.equal(r.stillOnAgenda, false, 'at 2:51 the real planner drops this occurrence');
        assert.equal(r.sliding, false, 'clock slide cannot carry work beyond its cutoff');
        assert.equal(r.dropped, 1, 'sudden/current drop produces one actionable alert');
      }
      assert.equal(result.impossible, null, 'last fit respects contiguous gaps');
      assert.equal(result.travelCutoff, result.base + (14 * 60 + 45) * 60000 + 1, 'outbound travel makes cutoff earlier');
      assert.equal(result.hoursCutoff, result.base + (14 * 60 + 45) * 60000 + 1, 'location closing makes cutoff earlier');
      assert.equal(result.linkedCutoff, result.base + (14 * 60 + 40) * 60000 + 1, 'direct successor cutoff stays beside its lower-priority partner');
      assert(result.rejectsDrop);
      assert(result.rejectsImminentMove);
      assert.equal(result.expiredTravelPlan.kind, 'imminent-solve', 'future start must refresh when its leave-by cutoff has passed');
      assert.equal(result.expiredTravelPlan.extraBudgetAllowed, false, 'a distant-start cutoff cannot spend the extra imminent solve budget');
      console.log(`  ok: ${result.results.length} planner/collision cases, cutoffs, drop alerts, contiguity & refinement`);
    }

    // ── Section 5: Drop-alarm full cycle & stress ──────────────────────
    console.log('\n[5/5] Drop-alarm full cycle & stress');
    await resetPage();
    {
      const report = await page.evaluate(async glpkOk => {
        const RealDate = Date;
        const base = dayStart(Date.now());
        const now = base + 8 * 3600000;
        let clock = now;
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [clock])); }
          static now() { return clock; }
        }
        globalThis.Date = FrozenDate;
        const previousSettings = sortSettings;
        try {
          const settings = {
            ...loadSortSettings(),
            blockedTimes: [], blockedTimeOverrides: {}, blockedTimeExceptions: {},
            locations: [], travel: {}, availabilityMinutes: Array(7).fill(1440)
          };
          sortSettings = settings;
          const original = normalize([{
            hid: 'sunset', name: 'Sunset', type: 'keepup', target: 1, priority: 2, durationMinutes: 10,
            allowedTimeStart: 1080, allowedTimeEnd: 1200, createdAt: base - 86400000, logs: []
          }]);
          const prefs = { enabled: true, items: { 'item:sunset': { missed: 'alarm', start: 'notification' } } };
          const results = [];
          for (const exact of glpkOk ? [false, true] : [false]) {
            const build = data => exact ? buildWeekAgendaAsync(data, settings, 7) : buildWeekAgenda(data, settings, 7);
            const data = structuredClone(original);
            const week = await build(data);
            const first = nativeReminderEvents(week, data, settings, prefs, now).find(e => e.reminderEdge === 'missed');
            data.push(...normalize([{
              hid: 'new-event', name: 'Added blocker', type: 'task', priority: 0,
              eventTime: base + 19 * 3600000, durationMinutes: 90, logs: []
            }]));
            const changed = await build(data);
            const next = nativeReminderEvents(changed, data, settings, prefs, now).find(e => e.reminderEdge === 'missed');
            plannerPerfResetTryPlace();
            const repeated = nativeReminderEvents(changed, data, settings, prefs, now);
            const calls = _plannerPerfTryPlace;
            const forecast = await forecastAgendaRisks(changed, data, settings, exact ? 'exact' : 'fast', { owners: ['sunset'] });
            forecast.revision = 'cycle';
            forecast.warningAt = now + 2000;
            applyAgendaRiskForecast(changed, forecast, data);
            changed.forecastRevision = 'cycle';
            const adopted = consumeAgendaDropForecast(changed, data, 'cycle', forecast.targetAt);
            const done = structuredClone(data);
            done[0].logs = [{ ts: now }];
            done[0].lastLog = now;
            const completed = nativeReminderEvents(changed, done, settings, prefs, now).filter(e => e.reminderEdge === 'missed');
            results.push({
              exact, first, next, calls,
              count: repeated.filter(e => e.reminderEdge === 'missed').length,
              forecastCount: forecast.probes,
              adopted: agendaForecastPlanKey(adopted, data) === agendaForecastPlanKey(forecast.futureWeek, data),
              completed: completed.length,
              stale: consumeAgendaDropForecast(changed, data, 'edited', forecast.targetAt) === null,
              newOff: !repeated.some(e => e.owner === 'item:new-event')
            });
          }
          // Future evening row transitions
          const transitions = [];
          for (const exact of glpkOk ? [false, true] : [false]) {
            clock = base + 16 * 3600000;
            const data = normalize([
              {
                hid: 'evening', name: 'Evening occurrence', type: 'keepup', target: 1, priority: 0, durationMinutes: 10,
                allowedTimeStart: 1203, allowedTimeEnd: 1323, createdAt: base - 86400000, logs: []
              },
              {
                hid: 'other', name: 'Other occurrence', type: 'keepup', target: 1, priority: 2, durationMinutes: 5,
                createdAt: base - 86400000, logs: []
              }
            ]);
            const prefs = { enabled: true, items: { 'item:evening': { missed: 'alarm' } } };
            const build = () => exact ? buildWeekAgendaAsync(data, settings, 7) : buildWeekAgenda(data, settings, 7);
            const saved = await build();
            const tomorrow = base + 86400000;
            const savedRow = saved.days[1].timeline.find(r => r.h?.hid === 'evening');
            const armed = nativeReminderEvents(saved, data, settings, prefs, clock).find(e => e.dayKey === dateKey(tomorrow));
            clock = tomorrow + (19 * 60 + 53) * 60000;
            data[1].logs = [{ ts: clock }];
            data[1].lastLog = clock;
            const updated = await build();
            const row = updated.days[0].timeline.find(r => r.h?.hid === 'evening');
            const alarm = nativeReminderEvents(updated, data, settings, prefs, clock, saved).find(e => e.dayKey === dateKey(tomorrow));
            clock = tomorrow + (21 * 60 + 40) * 60000;
            const imminent = await build();
            const due = nativeReminderEvents(imminent, data, settings, prefs, clock).find(e => e.dayKey === dateKey(tomorrow));
            data[0].logs = [{ ts: clock }];
            data[0].lastLog = clock;
            const completed = nativeReminderEvents(imminent, data, settings, prefs, clock);
            transitions.push({
              exact, unannotated: savedRow.dropAt == null, start: savedRow.start,
              armed, alarm, rowCutoff: row.dropAt,
              red: agendaLeadStatus(row, data[0], tomorrow + (19 * 60 + 53) * 60000).cls === 'agenda-dropping',
              due, dueNow: clock,
              done: !completed.some(e => e.dayKey === dateKey(tomorrow)),
              future: completed.some(e => e.dayKey === dateKey(tomorrow + 86400000))
            });
          }
          // Overnight cushion
          const cushion = [];
          clock = base + 16 * 3600000;
          for (const exact of glpkOk ? [false, true] : [false]) {
            const data = normalize([
              {
                hid: 'morning', name: 'Morning', type: 'keepup', target: 1, priority: 2, durationMinutes: 10,
                allowedTimeStart: 360, allowedTimeEnd: 465, createdAt: base - 86400000, logs: []
              },
              {
                hid: 'morning-block', name: 'Morning commitment', type: 'keepup', target: 1, priority: 0, durationMinutes: 60,
                allowedTimeStart: 420, allowedTimeEnd: 480, createdAt: base - 86400000, logs: []
              },
              {
                hid: 'afternoon', name: 'Afternoon', type: 'keepup', target: 1, durationMinutes: 10,
                allowedTimeStart: 900, allowedTimeEnd: 960, createdAt: base - 86400000, logs: []
              },
              {
                hid: 'broad', name: 'Broad window', type: 'keepup', target: 1, priority: 5, durationMinutes: 10,
                createdAt: base - 86400000, logs: []
              }
            ]);
            const prefs = { enabled: true, items: Object.fromEntries(data.map(h => ['item:' + h.hid, { missed: 'alarm' }])) };
            const build = data => exact ? buildWeekAgendaAsync(data, settings, 7) : buildWeekAgenda(data, settings, 7);
            const week = await build(data);
            const tomorrow = base + 86400000;
            plannerPerfResetTryPlace();
            const events = nativeReminderEvents(week, data, settings, prefs, clock);
            const calls = _plannerPerfTryPlace;
            const early = events.find(e => e.owner === 'item:morning' && e.dayKey === dateKey(tomorrow));
            const completedToday = structuredClone(data);
            completedToday[0].logs = [{ ts: clock }];
            completedToday[0].lastLog = clock;
            const doneToday = nativeReminderEvents(week, completedToday, settings, prefs, clock).find(e => e.key === early?.key);
            const disabled = nativeReminderEvents(week, data, settings, {
              ...prefs, items: { ...prefs.items, 'item:morning': { missed: 'off' } }
            }, clock);
            clock = tomorrow + 5 * 3600000;
            const fresh = await build(data);
            const updated = nativeReminderEvents(fresh, data, settings, prefs, clock).find(e => e.owner === 'item:morning' && e.dayKey === dateKey(tomorrow));
            const completedTomorrow = structuredClone(data);
            completedTomorrow[0].logs = [{ ts: clock }];
            completedTomorrow[0].lastLog = clock;
            const doneTomorrow = nativeReminderEvents(fresh, completedTomorrow, settings, prefs, clock).some(e => e.key === early?.key);
            cushion.push({
              exact, early, updated, calls, expectedCutoff: tomorrow + 410 * 60000 + 1,
              doneToday: Boolean(doneToday), doneTomorrow,
              disabled: disabled.some(e => e.key === early?.key),
              otherFuture: events.filter(e => e.reminderEdge === 'missed' && e.dayKey !== dateKey(base)).map(e => e.owner)
            });
            clock = base + 16 * 3600000;
          }
          clock = now;
          const midnightItem = normalize([{
            hid: 'midnight', name: 'Midnight opportunity', type: 'keepup', target: 1, durationMinutes: 5,
            allowedTimeStart: 0, allowedTimeEnd: 10, logs: []
          }]);
          const nextDay = base + 86400000;
          const midnightWeek = {
            days: [{
              dayBase: nextDay, dayKey: dateKey(nextDay),
              timeline: [{ kind: 'fill', h: midnightItem[0], i: 0, start: nextDay, end: nextDay + 5 * 60000, dropAt: nextDay + 5 * 60000 + 1 }]
            }]
          };
          const midnight = nativeReminderEvents(midnightWeek, midnightItem, settings, {
            enabled: true, items: { 'item:midnight': { missed: 'alarm' } }
          }, now)[0];
          const stress = normalize(Array.from({ length: 50 }, (_, i) => ({
            hid: 'stress-' + i, name: 'Synthetic ' + i, type: 'keepup', target: 1,
            priority: i % 6, durationMinutes: 10, createdAt: base - 86400000, logs: []
          })));
          const started = performance.now();
          const week = buildWeekAgenda(stress, settings, 7);
          const buildMs = performance.now() - started;
          const stressPrefs = { enabled: true, items: Object.fromEntries(stress.map(h => ['item:' + h.hid, { missed: 'alarm' }])) };
          const projected = performance.now();
          plannerPerfResetTryPlace();
          let alarms;
          for (let i = 0; i < 20; i++) alarms = nativeReminderEvents(week, stress, settings, stressPrefs, now);
          return {
            results, transitions, cushion, midnight, nextDay,
            stress: {
              buildMs, projectionMs: performance.now() - projected, calls: _plannerPerfTryPlace,
              alarms: alarms.filter(e => e.reminderEdge === 'missed').length
            }
          };
        } finally {
          globalThis.Date = RealDate;
          sortSettings = previousSettings;
        }
      }, glpkOk);

      for (const r of report.results) {
        assert(r.first.estimated && r.first.at > r.first.agendaAt - 16 * 60000, 'evening alarm exists in morning');
        assert(r.next.at < r.first.at, 'new blocker brings cutoff and alarm forward');
        assert.equal(r.next.key, r.first.key, 'movement keeps stable occurrence key');
        assert.equal(r.count, 7, 'saved week is pre-armed');
        assert.equal(r.calls, 0);
        assert.equal(r.forecastCount, 1);
        assert(r.adopted && r.stale && r.newOff);
        assert.equal(r.completed, 6, 'completion cancels today while preserving future occurrences');
      }
      for (const r of report.transitions) {
        assert(r.unannotated, 'fixture exercises the saved future-evening fallback');
        assert(r.armed.at > r.start, 'open time after the suggestion must remain usable');
        assert.equal(r.armed.agendaAt, r.rowCutoff, 'saved estimate matches the normal current-day cutoff');
        assert.equal(r.alarm.key, r.armed.key, 'completion preserves the unfinished occurrence identity');
        assert.equal(r.alarm.at, r.armed.at, 'an unrelated completion does not create an early trigger');
        assert(!r.red, 'upcoming occurrence with ample remaining room does not show red');
        assert.equal(r.due.at, r.dueNow + 2000, 'real imminent loss still warns promptly');
        assert(r.done && r.future, 'completion cancels only the completed occurrence');
      }
      for (const r of report.cushion) {
        assert(r.early?.estimated && r.early.delivery === 'alarm', 'tomorrow morning is armed during an afternoon opening');
        assert.equal(r.early.agendaAt, r.expectedCutoff, 'higher-priority morning block advances cutoff before allowed end');
        assert.equal(r.early.agendaAt - r.early.at, 15 * 60000, 'overnight estimate keeps fifteen-minute lead');
        assert.equal(r.early.key, r.updated?.key, 'midnight refresh replaces the same occurrence');
        assert.equal(r.early.at, r.updated.at, 'unchanged overnight opportunity does not slide at midnight');
        assert(r.doneToday && !r.doneTomorrow && !r.disabled, 'completion and Off stay occurrence-aware');
        assert.equal(r.calls, 0, 'overnight projection does no UI placement');
        assert(r.otherFuture.includes('item:afternoon') && r.otherFuture.includes('item:broad'), 'future afternoons and broad windows are pre-armed too');
        assert(r.otherFuture.length >= 6, 'future saved days have provisional estimates');
      }
      assert.equal(report.midnight.at, report.nextDay - 10 * 60000 + 1, 'a next-day warning can be armed to ring before midnight');
      assert(report.midnight.at >= report.nextDay - 60 * 60000, 'overnight warning keeps the allowed-start guard');
      assert.equal(report.stress.calls, 0);
      assert.equal(report.stress.alarms, 350, 'all fifty items across the saved week are armed');
      console.log('  ok: morning arming, transitions, overnight cushion, stress ' + JSON.stringify(report.stress));
    }

    console.log('\nPASS — planner forecast and drop reminders verified');
  } finally {
    await browser.close();
  }
})().catch(e => {
  console.error(e);
  process.exitCode = 1;
});
