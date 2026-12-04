// Consolidated Fixed-Start & Appointments test suite:
//   1. Fixed starts (off-grid clock, duration, conflicts, venues, travel, links,
//      midnight, relative anchors, breakable chunks, workers, partial resume)
//   2. Breakable appointments + timed breakable interruption & route anchor invariants
//   3. Local recurring appointments (series, exceptions, overnight, DST, reminders, UI)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/fixed-start-and-appointments-test.js
const assert = require('node:assert/strict');
const {
  chromium, BASE, FAST_ONLY, baseHabit, openEveningSettings, glpkAvailable
} = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ── Section 1: Fixed starts (from fixed-start-test.js) ────────────
    console.log('\n=== [1/3] Fixed starts ===');
    {
      const context = await browser.newContext({ serviceWorkers: 'block' });
      await context.clock.setFixedTime(new Date('2026-10-13T08:00:00-04:00'));
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof buildWeekAgendaAsync === 'function');
      const glpkOk = await glpkAvailable(page);
      const settings = openEveningSettings();
      const fixed = props => baseHabit({
        hid: 'class', name: 'Class', target: 1, priority: 0,
        allowedTimeFixedStart: true, allowedTimeStart: 603, durationMinutes: 90, ...props
      });
      async function plan(data, cfg = settings, count = 2) {
        return page.evaluate(async ({ data, cfg, count, glpkOk }) => {
          const old = sortSettings;
          sortSettings = cfg;
          const summarize = week => ({
            optimized: week.optimized,
            days: week.days.map(day => day.timeline.filter(row => row.kind === 'fill').map(row => ({
              name: row.h.name, start: (row.start - day.dayBase) / 60000, end: (row.end - day.dayBase) / 60000,
              place: row.locationId, option: row.scheduleOptionId
            })))
          });
          try {
            const result = { fast: summarize(buildWeekAgenda(data, { ...cfg, agendaOptimizer: false }, count)) };
            if (glpkOk) result.glpk = summarize(await buildWeekAgendaAsync(data, { ...cfg, agendaOptimizer: true }, count));
            return result;
          } finally { sortSettings = old; }
        }, { data, cfg, count, glpkOk });
      }

      let result = await plan([fixed({ preferredTimeStart: 720, preferredTimeEnd: 900 })]);
      for (const [engine, week] of Object.entries(result)) {
        assert.equal(week.days[0][0]?.start, 603, engine + ' keeps exact off-grid start');
        assert.equal(week.days[0][0]?.end, 693, engine + ' derives finish from duration');
        assert.equal(week.days[1][0]?.start, 603, engine + ' repeats at same clock');
        if (engine === 'glpk') assert.equal(week.optimized, true, 'uses GLPK rather than fallback');
      }
      result = await plan([fixed({ durationMinutes: 45 })]);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0][0]?.end, 648, engine + ' updates finish with duration');

      result = await plan([fixed({}), baseHabit({ hid: 'flex', name: 'Flexible', target: 1 })],
        { ...settings, blockedTimes: [...settings.blockedTimes, { label: 'Conflict', days: [], start: 603, end: 615 }] });
      for (const [engine, week] of Object.entries(result)) {
        assert.ok(!week.days[0].some(row => row.name === 'Class'), engine + ' does not move conflicting fixed start');
        assert.ok(week.days[0].some(row => row.name === 'Flexible'), engine + ' still schedules flexible work');
      }

      const campus = { id: 'campus', name: 'Campus', lat: 40, lng: -74, allowedTimeStart: 540, allowedTimeEnd: 1020 };
      const studio = { id: 'studio', name: 'Studio', lat: 40, lng: -74 };
      const options = baseHabit({
        hid: 'options', name: 'Sessions', target: 1, priority: 0, durationMinutes: 45,
        anywhereAllowed: false, locationIds: [],
        scheduleOptions: [
          { id: 'tuesday-class', weekdays: [2], fixedStart: true, start: 603, end: null, locationId: 'campus' },
          { id: 'wednesday-class', weekdays: [3], fixedStart: true, start: 667, end: null, locationId: 'studio' }
        ]
      });
      result = await plan([options], { ...settings, locations: [campus, studio] });
      for (const [engine, week] of Object.entries(result)) {
        assert.equal(week.days[0][0]?.start, 603, engine + ' uses Tuesday fixed start');
        assert.equal(week.days[0][0]?.place, 'campus', engine + ' couples time and venue');
        assert.equal(week.days[1][0]?.start, 667, engine + ' uses Wednesday fixed start');
        assert.equal(week.days[1][0]?.place, 'studio', engine + ' uses Wednesday venue');
      }
      result = await plan([options], { ...settings, locations: [{ ...campus, allowedTimeStart: 615 }, studio] });
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0].length, 0, engine + ' does not slide to venue opening');

      const home = { id: 'home', name: 'Home', lat: 40.001, lng: -74 };
      const travelSettings = {
        ...settings, locations: [home, campus], lastKnownLocationId: 'home',
        travel: { 'campus|home': { a: 'campus', b: 'home', seconds: 1200, metres: 1500, provider: 'manual' } }
      };
      result = await plan([fixed({ anywhereAllowed: false, locationIds: ['campus'] })], travelSettings, 1);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0][0]?.start, 603, engine + ' travel arrives by fixed start');
      result = await plan([fixed({ anywhereAllowed: false, locationIds: ['campus'] })],
        { ...travelSettings, blockedTimes: [{ label: 'Before class', days: [], start: 0, end: 600 }] }, 1);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0].length, 0, engine + ' travel cannot push class late');

      result = await plan([
        baseHabit({ hid: 'prepare', name: 'Prepare', target: 1, priority: 0, durationMinutes: 30 }),
        fixed({ scheduleLinks: [{ anchorHid: 'prepare', direction: 'after', adjacency: 'direct', requireSameDay: true }] })
      ], settings, 1);
      for (const [engine, week] of Object.entries(result)) {
        assert.equal(week.days[0].find(row => row.name === 'Class')?.start, 603, engine + ' direct link keeps fixed class start');
        const predecessor = week.days[0].find(row => row.name === 'Prepare');
        assert.ok(predecessor && predecessor.end <= 603, engine + ' keeps linked predecessor before class');
      }

      result = await plan([fixed({ allowedTimeStart: 0, durationMinutes: 45 })], { ...settings, blockedTimes: [] }, 2);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[1][0]?.start, 0, engine + ' midnight is exact start on next day');

      const relative = fixed({ allowedTimeStart: null, allowedTimeStartAnchor: 'maghrib', allowedTimeStartOffsetMin: 15, durationMinutes: 30 });
      const city = { ...settings, homeCityLat: 40.7, homeCityLng: -74, homeCityName: 'Test city' };
      const expected = await page.evaluate(({ h, cfg }) => {
        const old = sortSettings; sortSettings = cfg;
        try { return resolveHabitTimeField(h, 'allowedTimeStart', dayStart(Date.now())); }
        finally { sortSettings = old; }
      }, { h: relative, cfg: city });
      result = await plan([relative], city, 1);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0][0]?.start, expected, engine + ' fixes resolved relative start');

      result = await plan([fixed({ breakable: true, minChunkMinutes: 30, durationMinutes: 120 })],
        { ...settings, blockedTimes: [...settings.blockedTimes, { label: 'Pause', days: [], start: 643, end: 663 }] }, 1);
      for (const [engine, week] of Object.entries(result)) {
        assert.equal(week.days[0][0]?.start, 603, engine + ' breakable first chunk starts exactly');
        assert.ok(week.days[0].every(row => row.end <= 723), engine + ' chunks stay inside duration-wide window');
      }

      const checks = await page.evaluate(h => {
        const normalized = normalize([{ ...h, allowedTimeStart: 0, allowedTimeEnd: 0 }])[0];
        const base = dayStart(Date.now()), start = base + 603 * 60000;
        const row = { kind: 'fill', h, start, end: start + 90 * 60000 };
        const options = normalizeHabitScheduleOptions([
          { start: 600, end: null, fixedStart: true, locationId: null },
          { start: 600, end: 660, locationId: null }
        ]);
        return {
          midnight: normalized.allowedTimeStart, summary: timeWindowSummary(h),
          shift: shiftAgendaFillToNow([row], 0, start + 60000),
          tick: homeAgendaTickPlan({ days: [{ dayBase: base, timeline: [row] }] }, start + 60000).kind,
          expired: windowStillDoableToday({ ...h, breakable: true }, start + 1),
          options: options.length, legacyFixed: options[1].fixedStart === true
        };
      }, fixed({}));
      assert.equal(checks.midnight, 0);
      assert.equal(checks.summary, 'starts 10:03am');
      assert.equal(checks.shift, null);
      assert.equal(checks.tick, 'keep');
      assert.equal(checks.expired, false);
      assert.equal(checks.options, 2);
      assert.equal(checks.legacyFixed, false);

      await context.clock.setFixedTime(new Date('2026-10-13T10:01:30-04:00'));
      result = await plan([fixed({})], settings, 1);
      for (const [engine, week] of Object.entries(result)) assert.equal(week.days[0][0]?.start, 603, engine + ' does not round away imminent off-grid class');
      const workers = await page.evaluate(async ({ h, cfg, glpkOk }) => {
        const res = {};
        for (const mode of glpkOk ? ['fast', 'exact'] : ['fast']) {
          const week = await buildWeekAgendaOffMain([h], cfg, 2, mode);
          const row = week.days[1].timeline.find(row => row.kind === 'fill');
          res[mode] = row ? (row.start - week.days[1].dayBase) / 60000 : null;
        }
        return res;
      }, { h: fixed({}), cfg: settings, glpkOk });
      for (const [engine, start] of Object.entries(workers)) assert.equal(start, 603, engine + ' worker enforces fixed starts');

      await context.clock.setFixedTime(new Date('2026-10-13T10:43:00-04:00'));
      const partialAt = new Date('2026-10-13T10:43:00-04:00').getTime();
      result = await plan([fixed({ breakable: true, minChunkMinutes: 30, lastLog: partialAt, logs: [{ ts: partialAt, minutes: 40 }] })], settings, 1);
      for (const [engine, week] of Object.entries(result)) {
        assert.equal(week.days[0][0]?.start, 643, engine + ' resumes after logged first chunk');
        assert.equal(week.days[0][0]?.end, 693, engine + ' keeps original finish after partial completion');
      }
      assert.deepEqual(errors, []);
      await context.close();
      console.log('  ok: fixed starts verified');
    }

    // ── Section 2: Breakable appointments + timed breakable interruption & route anchors ──
    console.log('\n=== [2/3] Breakable appointments & timed breakable semantics ===');
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', e => errors.push(String(e)));
      await page.goto(BASE, { waitUntil: 'load' });
      const exact = await glpkAvailable(page);

      const result = await page.evaluate(async ({ fixture, settings, exact }) => {
        const RealDate = Date;
        const day = new RealDate(2026, 9, 11).getTime(), at = (h, m = 0) => day + (h * 60 + m) * 60000;
        let now = at(12);
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        globalThis.Date = FrozenDate;
        settings = { ...DEFAULT_SORT_SETTINGS, ...settings, blockedTimes: [], showWeekOnHome: true };
        const event = normalize([{
          ...fixture, hid: 'event', name: 'Celebration', type: 'task', target: null,
          dueDate: day, eventTime: at(17), durationMinutes: 240, breakable: true, minChunkMinutes: 15,
          earlyWindowDays: 0, delayAllowanceDays: 0, autoMarkMinutes: null
        }])[0];
        const interruption = normalize([{
          ...fixture, hid: 'pause', name: 'Short obligation', type: 'keepup', target: 1,
          priority: 0, durationMinutes: 30, allowedTimeStart: 19 * 60, allowedTimeEnd: 19 * 60 + 30
        }])[0];
        const runs = {};
        async function run(name, data, extra = {}) {
          runs[name] = {};
          for (const engine of exact ? ['fast', 'glpk'] : ['fast']) {
            const current = { ...settings, ...extra, agendaOptimizer: engine === 'glpk' };
            const week = engine === 'glpk'
              ? await buildWeekAgendaAsync(data, current, 2, { nativeLimitSeconds: 4 })
              : buildWeekAgenda(data, current, 2);
            const rows = week.days[0].timeline.filter(r => r.i === 0 && ['fill', 'scheduled'].includes(r.kind));
            runs[name][engine] = {
              optimized: Boolean(week.optimized),
              rows: rows.map(r => ({ kind: r.kind, start: r.start, end: r.end, minutes: r.chunkMinutes, hard: r.hard, first: r.breakableStart, conflict: r.appointmentConflict, unplaced: r.appointmentUnplacedMinutes })),
              total: rows.reduce((n, r) => n + (r.end - r.start) / 60000, 0),
              tomorrow: week.days[1].timeline.some(r => r.i === 0),
              warning: appointmentStatusPill(rows.find(r => r.breakableStart)),
              shifted: shiftAgendaFillToNow(rows, 0, at(17, 5)),
              busy: week.days[0].timeline.filter(r => r.i === 1).map(r => ({ start: r.start, end: r.end }))
            };
          }
        }
        try {
          await run('interrupt', [event, interruption]);
          const prep = normalize([{
            ...fixture, hid: 'prep', name: 'Preparation', type: 'keepup', target: 1,
            durationMinutes: 30, allowedTimeStart: 16 * 60, allowedTimeEnd: 17 * 60,
            scheduleLinks: [{ anchorHid: 'event', direction: 'before', adjacency: 'direct', requireSameDay: true }]
          }])[0];
          await run('linked', [event, prep]);
          await run('zeroCapacity', [event], { availabilityOverrides: { [dateKey(day)]: 0 } });
          await run('busyStart', [event], { blockedTimes: [{ label: 'Meeting', days: [], start: 17 * 60, end: 18 * 60 }] });
          const other = { ...event, hid: 'other', name: 'Other appointment', breakable: false, durationMinutes: 60 };
          await run('collision', [event, other]);
          await run('allBusy', [event], { blockedTimes: [{ label: 'Busy day', days: [], start: 0, end: 1440 }] });
          await run('end', [{ ...event, allowedTimeStart: 17 * 60, allowedTimeEnd: 21 * 60 }, interruption]);
          await run('endOnly', [{ ...event, allowedTimeEnd: 21 * 60 }, interruption]);
          await run('flexibleDate', [{ ...event, earlyWindowDays: 7, delayAllowanceDays: 7 }, interruption]);
          await run('whole', [{ ...event, breakable: false }, interruption]);
          await run('timedPlan', [{ ...event, eventTime: null, logs: [makePlanLog(at(17), { timed: true })] }, interruption]);
          await run('planOverride', [{ ...event, logs: [makePlanLog(at(16), { timed: true })] }, interruption]);

          const locationSettings = {
            ...settings, lastKnownLocationId: 'home', defaultTravelMode: 'walking',
            locations: [{ id: 'home', name: 'Home', lat: 40, lng: -74 }, { id: 'hall', name: 'Hall', lat: 40.01, lng: -74 }]
          };
          const locatedEvent = { ...event, locationIds: ['hall'], anywhereAllowed: false };
          const locatedWeek = buildWeekAgenda([locatedEvent], locationSettings, 2);
          const reminders = nativeReminderEvents(locatedWeek, [locatedEvent], locationSettings,
            { enabled: true, items: { 'item:event': { start: 'notification', travelStart: 'notification' } } }, now);
          const firstReminder = reminders.find(r => r.reminderEdge === 'start' && r.agendaAt === at(17));
          const departure = reminders.find(r => r.reminderEdge === 'travelStart');
          const fixedReminders = Boolean(firstReminder && !firstReminder.upNext && departure && !departure.upNext);

          const workerChecks = {};
          for (const mode of exact ? ['fast', 'exact'] : ['fast']) {
            const week = await buildWeekAgendaOffMain([{ ...event }], settings, 2, mode, { glpkLimitSeconds: 4 });
            const row = week.days[0].timeline.find(row => row.breakableStart);
            workerChecks[mode] = Boolean(row && row.start === at(17) && row.hard && (mode !== 'exact' || week.optimized));
          }

          now = at(18);
          await run('afterStart', [event, interruption]);
          await run('partial', [{ ...event, logs: [{ ts: at(17, 30), minutes: 60 }], lastLog: at(17, 30) }, interruption]);
          await run('finishUp', [{ ...event, logs: [{ ts: at(17, 30), minutes: 235 }], lastLog: at(17, 30) }]);
          await run('done', [{ ...event, logs: [{ ts: at(17, 30), minutes: 240 }], lastLog: at(17, 30) }]);

          const priorSettings = sortSettings; sortSettings = settings;
          const classic = buildTodayTimeline(buildTodayAgenda([event, interruption], settings));
          sortSettings = priorSettings;
          const classicStart = classic.find(row => row.i === 0 && row.breakableStart)?.start;
          const firm = normalize([{ ...event, eventTime: null, delayAllowanceDays: 0, earlyWindowDays: 0 }])[0];
          const earlyFirm = normalize([{ ...firm, earlyWindowDays: 7 }])[0];
          const partialDescription = aboutText({ ...event, logs: [{ ts: at(17, 30), minutes: 60 }], lastLog: at(17, 30) });
          const dated = { firm: firm.hardDue, earlyFirm: earlyFirm.hardDue, fixed: isFixedTimedTask(firm), events: collectScheduledAgendaEvents([firm], dateKey(day), settings).length };

          const uiSettings = { ...settings, showWeekOnHome: true, preset: 'todayFirst', minimalMode: false, blockedTimes: [{ label: 'Meeting', days: [], start: 17 * 60, end: 18 * 60 }] };
          sortSettings = uiSettings; save([event]);
          render({ __fromOptimizer: true, __optimizedWeek: buildWeekAgenda([event], uiSettings, 2) });
          const uiConflict = document.querySelector('#list')?.textContent?.includes('Overlaps Meeting');
          const fixedRow = _homeRenderedWeek.days[0].timeline.find(row => row.breakableStart);
          const draggable = isAgendaFillDraggable(event, fixedRow);
          $('ting-due-date').value = dateKey(day); $('ting-due-time').value = '17:00';
          $('ting-breakable').setAttribute('aria-pressed', 'true'); syncTaskDueUi();
          const addHint = $('task-due-hint').textContent;
          sortSettings = priorSettings;

          // Part 1 from timed-breakable-weather-slack-test.js: Birthday + Maghrib interruption, trace, coalesce, weights, anchors
          now = new RealDate(2026, 8, 13, 12, 24, 0, 0).getTime();
          const bDay = dayStart(now);
          const bAt = (offset, hour, minute = 0) => bDay + offset * 86400000 + (hour * 60 + minute) * 60000;
          const bSettings = {
            ...DEFAULT_SORT_SETTINGS, agendaOptimizer: true, showWeekOnHome: true,
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
            blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 420 }, { label: 'night', days: [], start: 1380, end: 1440 }],
            locations: [], travel: {}, weatherProfiles: []
          };
          const birthday = normalize([{ ...fixture, hid: 'birthday', name: 'Birthday', type: 'task', target: null, dueDate: bDay, eventTime: bAt(0, 17, 30), durationMinutes: 240, priority: 0, breakable: true, minChunkMinutes: 15, createdAt: bDay - 86400000 }])[0];
          const maghrib = normalize([{ ...fixture, hid: 'maghrib', name: 'Maghrib', target: 1, lastLog: bDay - 86400000, logs: [bDay - 86400000], durationMinutes: 5, priority: 0, allowedTimeStart: 19 * 60 + 30, allowedTimeEnd: 20 * 60 + 9, createdAt: bDay - 86400000 }])[0];
          const bData = [birthday, maghrib];
          const summarizeB = week => {
            const rows = week.days[0].timeline.filter(row => (row.kind === 'fill' || row.kind === 'scheduled') && (row.h.name === 'Birthday' || row.h.name === 'Maghrib'));
            const bRows = rows.filter(row => row.h.name === 'Birthday');
            const prayer = rows.find(row => row.h.name === 'Maghrib');
            return {
              starts: bRows.map(row => row.start),
              total: bRows.reduce((sum, row) => sum + Math.round((row.end - row.start) / 60000), 0),
              prayer: prayer ? { start: prayer.start, end: prayer.end } : null,
              overlaps: prayer ? bRows.some(row => row.start < prayer.end && row.end > prayer.start) : true,
              scheduledBirthday: week.days[0].timeline.some(row => row.kind === 'scheduled' && row.h.name === 'Birthday')
            };
          };
          const traceB = week => {
            const report = buildDayCapacityScorecard(bData, bSettings, bDay, now, { weekMode: true, weekSnapshot: week });
            const item = report.plannerTrace.find(entry => entry.name === 'Birthday');
            return item ? { earliest: item.earliestClockFit, inputs: item.inputs, decision: item.decision } : null;
          };
          const bFastWeek = buildWeekAgenda(bData, { ...bSettings, agendaOptimizer: false }, 1, { fullToday: true });
          const bGlpkWeek = exact ? await buildWeekAgendaAsync(bData, bSettings, 1, { fullToday: true, nativeLimitSeconds: 4 }) : null;
          const adjacentRows = coalesceAdjacentBreakableRows([
            { kind: 'fill', h: birthday, i: 0, start: bAt(0, 17, 30), end: bAt(0, 18), locationId: 'party', chunkMinutes: 30, chunkIndex: 0, scheduledDay: '2026-09-13' },
            { kind: 'fill', h: birthday, i: 0, start: bAt(0, 18), end: bAt(0, 18, 45), locationId: 'party', chunkMinutes: 45, chunkIndex: 1, scheduledDay: '2026-09-13' },
            { kind: 'fill', h: birthday, i: 0, start: bAt(0, 19), end: bAt(0, 19, 30), locationId: 'party', chunkMinutes: 30, chunkIndex: 2, scheduledDay: '2026-09-13' }
          ]).map(row => ({ start: row.start, end: row.end, minutes: row.chunkMinutes }));
          const policyWeights = resolveAgendaScoreWeights({ agendaScoreWeights: { travel: 1, cluster: 0, day: 0, asap: 0.12, scarce: 0, preference: 0 } });
          const earlyTripCost = scoreAgendaPlacement({ travelSeconds: 2 * 60, fromLocId: 'home', toLocId: 'store', asapDelayMin: 0, urgency: 100 }, policyWeights);
          const lateNoTripCost = scoreAgendaPlacement({ travelSeconds: 0, fromLocId: 'home', toLocId: 'home', asapDelayMin: 120, urgency: 100 }, policyWeights);
          const fixedAnchors = optimizerFixedLocationAnchors({
            rows: [{ kind: 'scheduled', start: bAt(0, 16), end: bAt(0, 16, 15), locationId: 'appointment' }],
            fills: [{ fit: { placeStart: bAt(0, 17, 30), placeEnd: bAt(0, 17, 45), locId: 'event' } }]
          });

          return {
            runs, fixedReminders, workerChecks, draggable, uiConflict, addHint, partialDescription,
            at17: at(17), at16: at(16), at21: at(21), classicStart, dated,
            bDay, bFast: summarizeB(bFastWeek), bGlpk: bGlpkWeek ? summarizeB(bGlpkWeek) : null,
            bFastTrace: traceB(bFastWeek), bGlpkTrace: bGlpkWeek ? traceB(bGlpkWeek) : null,
            adjacentRows, earlyTripCost, lateNoTripCost, travelWeight: policyWeights.travel, fixedAnchors
          };
        } finally { globalThis.Date = RealDate; }
      }, { fixture: baseHabit({}), settings: openEveningSettings(), exact });

      for (const engine of exact ? ['fast', 'glpk'] : ['fast']) {
        const r = name => result.runs[name][engine];
        for (const name of ['interrupt', 'zeroCapacity', 'busyStart', 'collision', 'allBusy', 'end', 'endOnly', 'flexibleDate', 'whole', 'timedPlan', 'afterStart', 'partial', 'finishUp']) {
          assert.equal(r(name).rows[0]?.start, result.at17, `${engine}: ${name} keeps entered start`);
          assert.equal(r(name).tomorrow, false, `${engine}: ${name} does not move event to tomorrow`);
        }
        assert.ok(r('interrupt').total === 240 && r('interrupt').rows.at(-1).end > result.at21);
        assert.ok(r('interrupt').rows.every(row => r('interrupt').busy.every(b => row.start >= b.end || row.end <= b.start)));
        assert.ok(r('zeroCapacity').rows[0].hard && r('zeroCapacity').warning.includes('still not scheduled'));
        for (const name of ['busyStart', 'collision', 'allBusy']) assert.ok(r(name).warning.includes('Overlaps'));
        for (const name of ['end', 'endOnly']) assert.ok(r(name).rows.every(row => row.end <= result.at21) && r(name).total < 240 && r(name).warning.includes('still not scheduled'));
        assert.ok(r('afterStart').total === 240 && r('afterStart').rows.some(row => row.start > result.at17));
        assert.ok(r('partial').total === 180 && r('finishUp').total === 5);
        assert.equal(r('done').rows.length, 0);
        assert.ok(r('whole').rows.length === 1 && r('whole').total === 240);
        assert.ok(r('timedPlan').total === 240 && r('planOverride').rows[0].start === result.at16);
        assert.ok(r('linked').busy.length > 0 && r('linked').busy.every(row => row.end <= result.at17));
        assert.equal(r('interrupt').shifted, null);
        if (engine === 'glpk') assert.ok(r('interrupt').optimized);
      }
      assert.equal(result.classicStart, result.at17);
      assert.ok(result.dated.firm && result.dated.earlyFirm && !result.dated.fixed && result.dated.events === 0);
      assert.ok(result.fixedReminders);
      assert.ok(Object.values(result.workerChecks).every(Boolean));
      assert.ok(!result.draggable);
      assert.ok(result.uiConflict);
      assert.ok(result.addHint.includes('first session') && result.addHint.includes('total'));
      assert.ok(!result.partialDescription.startsWith('Done.'));

      for (const [engine, value] of [['Fast', result.bFast], ['GLPK', result.bGlpk]]) {
        if (!value) continue;
        assert.equal(value.starts[0], result.bDay + (17 * 60 + 30) * 60000, `${engine}: timed breakable starts at 5:30 PM`);
        assert.equal(value.total, 240, `${engine}: timed breakable retains all 240 minutes`);
        assert.ok(Boolean(value.prayer) && !value.overlaps, `${engine}: Maghrib interrupts without overlap`);
        assert.ok(value.scheduledBirthday, `${engine}: breakable appointment retains hard first start`);
      }
      for (const [engine, trace] of [['Fast', result.bFastTrace], ['GLPK', result.bGlpkTrace]]) {
        if (!trace) continue;
        assert.ok(trace.earliest === result.bDay + (17 * 60 + 30) * 60000
          && trace.inputs.some(input => input.includes('fixed first start 5:30 PM'))
          && trace.inputs.some(input => input.includes('remaining sessions may use')),
          `${engine}: audit distinguishes fixed first start from resumable time`);
      }
      assert.ok(result.adjacentRows.length === 2 && result.adjacentRows[0].minutes === 75 && result.adjacentRows[1].minutes === 30);
      assert.ok(result.earlyTripCost < result.lateNoTripCost);
      assert.ok(result.travelWeight > 1 && result.travelWeight < 1.5);
      assert.ok(result.fixedAnchors.length === 2
        && result.fixedAnchors.some(a => a.locationId === 'appointment')
        && result.fixedAnchors.some(a => a.locationId === 'event'));
      assert.deepEqual(errors, []);
      await page.close();
      console.log('  ok: breakable appointments & timed-breakable semantics verified');
    }

    // ── Section 3: Local recurring appointments (from local-appointments-test.js) ──
    console.log('\n=== [3/3] Local recurring appointments ===');
    {
      const context = await browser.newContext({ viewport: { width: 412, height: 915 }, timezoneId: 'America/New_York' });
      const page = await context.newPage();
      await page.clock.setFixedTime(new Date('2026-10-22T08:00:00-04:00'));
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      await page.addInitScript(() => {
        localStorage.setItem('tings_coach_essentials_v2', 'done');
        localStorage.setItem('tings_coach_install_v2', 'done');
      });
      await page.goto(BASE, { waitUntil: 'load' });
      const glpkOk = await glpkAvailable(page);

      const result = await page.evaluate(async glpkOk => {
        const RealDate = Date, now = new RealDate(2026, 9, 22, 8).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const rule = {
          repeat: 'weekly', startDate: '2026-10-22', until: '2026-11-08', weekdays: [0, 4], startMinute: 540,
          exceptions: { '2026-10-25': { cancelled: true }, '2026-10-29': { startMinute: 600, durationMinutes: 90, emoji: '📚' } }
        };
        const data = normalize([
          { hid: 'class', name: 'Class', type: 'keepup', durationMinutes: 60, appointment: rule, logs: [] },
          { hid: 'overlap', name: 'Meeting', type: 'task', eventTime: now + 90 * 60000, durationMinutes: 60, logs: [] },
          { hid: 'work', name: 'Flexible work', type: 'keepup', target: 1, durationMinutes: 60, logs: [] }
        ]);
        const settings = { ...loadSortSettings(), locations: [], blockedTimes: [], blockedTimeOverrides: {}, blockedTimeExceptions: {}, availabilityMinutes: [0, 0, 0, 0, 0, 0, 0] };
        const fast = buildWeekAgenda(data, settings, 8);
        const exact = glpkOk ? await buildWeekAgendaAsync(data, settings, 8, { nativeLimitSeconds: 4 }) : null;
        const summarize = week => week.days.map(day => ({
          key: day.dayKey,
          fixed: day.timeline.filter(r => r.h?.hid === 'class').map(r => ({ kind: r.kind, start: r.start, end: r.end, conflict: r.appointmentConflict })),
          fills: day.timeline.filter(r => r.kind === 'fill').length
        }));
        const roomy = { ...settings, availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440] };
        const roomyFast = buildWeekAgenda(data, roomy, 1);
        const roomyExact = glpkOk ? await buildWeekAgendaAsync(data, roomy, 1, { nativeLimitSeconds: 4 }) : null;
        const noOverlap = week => !week.days[0].timeline.some(r => r.kind === 'fill' && r.start < now + 150 * 60000 && r.end > now + 60 * 60000);
        const completed = normalize([{ ...data[0], logs: [now], lastLog: now }])[0];
        const completionRows = collectScheduledAgendaEvents([completed], '2026-10-22', settings);
        const before = appointmentOccurrence(data[0], '2026-10-22'), after = appointmentOccurrence(data[0], '2026-11-01');
        const prefs = { enabled: true, items: { 'item:class': { start: 'notification', end: 'off', startLeadMinutes: 15 } } };
        const events = nativeReminderEvents(roomyFast, data, roomy, prefs, now);
        save(data); sortSettings = roomy; openDetail(0);
        return {
          fast: summarize(fast), exact: exact ? summarize(exact) : null,
          noOverlap: [noOverlap(roomyFast), roomyExact ? noOverlap(roomyExact) : true],
          bounds: [appointmentOccurrence(data[0], '2026-10-18'), appointmentOccurrence(data[0], '2026-11-12')],
          clocks: [new Date(before.start).getHours(), new Date(after.start).getHours()],
          noCredit: data[0].autoMarkMinutes, completionRows: completionRows.length,
          missed: isMissedOccurrence(data[0], false, now + 86400000, '2026-10-22'),
          score: progressScore(data[0]),
          eventActions: { timer: habitTimerEligible(data[0]), plan: dayLogsHabitPlannable(data[0]), log: dayLogsHabitLoggable(data[0]), regularTask: dayLogsHabitLoggable(data[1]) },
          events: events.filter(e => e.owner === 'item:class').map(e => ({ at: e.at, edge: e.reminderEdge })),
          noEventCompletion: events.filter(e => e.owner === 'item:class').every(e => !e.completion),
          expectedReminder: before.start - 15 * 60000,
          dirtyBefore: homePlannerDirtyKey(data),
          dirtyAfter: homePlannerDirtyKey(normalize([{ ...data[0], appointment: { ...rule, until: '2026-11-01' } }, ...data.slice(1)]))
        };
      }, glpkOk);

      for (const days of [result.fast, ...(result.exact ? [result.exact] : [])]) {
        assert.equal(days[0].fixed.length, 1);
        assert.equal(days[0].fixed[0].kind, 'scheduled');
        assert.match(days[0].fixed[0].conflict, /Meeting/);
        assert.equal(days[3].fixed.length, 0);
        assert.equal(days[7].fixed.length, 1);
        assert.equal(days[7].fixed[0].end - days[7].fixed[0].start, 90 * 60000);
      }
      assert.deepEqual(result.noOverlap, [true, true]);
      assert.deepEqual(result.bounds, [null, null]);
      assert.deepEqual(result.clocks, [9, 9]);
      assert.equal(result.noCredit, null);
      assert.equal(result.completionRows, 1);
      assert.equal(result.missed, false);
      assert.equal(result.score, null);
      assert.deepEqual(result.eventActions, { timer: false, plan: false, log: false, regularTask: true });
      assert.notEqual(result.dirtyBefore, result.dirtyAfter);
      assert.equal(result.noEventCompletion, true);
      assert.ok(result.events.some(e => e.edge === 'start' && e.at === result.expectedReminder));

      const overnight = await page.evaluate(async glpkOk => {
        const data = normalize([
          { hid: 'night-class', name: 'Night class', type: 'keepup', durationMinutes: 120, appointment: { repeat: 'weekly', startDate: '2026-10-21', weekdays: [3], startMinute: 1380, exceptions: {} } },
          { hid: 'early-work', name: 'Early work', type: 'keepup', durationMinutes: 60, target: 1 }
        ]);
        const settings = { ...loadSortSettings(), locations: [], blockedTimes: [], availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440] };
        const RealDate = Date, now = new RealDate(2026, 9, 22, 0, 15).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const weeks = [buildWeekAgenda(data, settings, 1), ...(glpkOk ? [await buildWeekAgendaAsync(data, settings, 1, { nativeLimitSeconds: 4 })] : [])];
          const prefs = { enabled: true, items: { 'item:night-class': { end: 'off', dates: { '2026-10-21': { end: 'alarm' } } } } };
          return weeks.map(w => ({
            fixed: w.days[0].timeline.filter(r => r.kind === 'scheduled').map(r => ({ day: r.scheduledDay, end: new Date(r.end).getHours() })),
            overlap: w.days[0].timeline.some(r => r.kind === 'fill' && r.start < new Date(2026, 9, 22, 1).getTime()),
            reminders: nativeReminderEvents(w, data, settings, prefs, now).map(e => ({ day: e.dayKey, edge: e.reminderEdge, mode: e.delivery }))
          }));
        } finally { globalThis.Date = RealDate; }
      }, glpkOk);
      for (const r of overnight) {
        assert.deepEqual(r.fixed, [{ day: '2026-10-21', end: 1 }]);
        assert.equal(r.overlap, false);
        assert.deepEqual(r.reminders, [{ day: '2026-10-21', edge: 'end', mode: 'alarm' }]);
      }

      assert.equal(await page.locator('#detail-mark-log').isVisible(), false);
      assert.equal(await page.locator('#detail-snooze').isVisible(), false);
      await page.evaluate(() => scrollDetailToNav('schedule', 'instant'));
      await page.selectOption('#detail-appt-scope', 'date');
      await page.fill('#detail-appt-occurrence', '2026-10-29');
      await page.fill('#detail-appt-time', '11:00');
      await page.fill('#detail-appt-duration', '45');
      await page.click('#detail-save');
      assert.equal(await page.evaluate(() => load()[0].appointment.exceptions['2026-10-29'].startMinute), 660);
      await page.evaluate(() => openDetail(0));
      await page.selectOption('#detail-appt-scope', 'date');
      await page.fill('#detail-appt-occurrence', '2026-10-29');
      await page.click('#detail-appt-skip');
      assert.equal(await page.evaluate(() => appointmentOccurrence(load()[0], '2026-10-29')), null);
      await page.selectOption('#detail-appt-scope', 'date');
      await page.fill('#detail-appt-occurrence', '2026-10-29');
      await page.click('#detail-appt-reset');
      assert.deepEqual(await page.evaluate(() => load()[0].appointment.exceptions['2026-10-29']), { cancelled: true });
      await page.getByRole('button', { name: 'restore this date', exact: true }).click();
      assert.equal(await page.evaluate(() => load()[0].appointment.exceptions['2026-10-29']), undefined);

      await page.evaluate(() => { closeDetail(); applyAddDefaults(); openSheet('add-sheet'); });
      await page.click('#add-appointment-shortcut');
      assert.equal(await page.locator('#type-seg .on').count(), 1);
      assert.equal(await page.locator('#type-seg .on').getAttribute('data-v'), 'event');
      assert.equal(await page.locator('#add-title').textContent(), 'new event');
      assert.equal(await page.locator('#do-save').textContent(), 'add event');
      await page.selectOption('#add-appt-repeat', 'weekly');
      await page.fill('#ting-message', 'Biology class');
      await page.fill('#add-appt-date', '2026-10-22');
      await page.fill('#add-appt-time', '13:00');
      await page.fill('#ting-duration', '50');
      await page.click('#do-save');
      assert.equal(await page.evaluate(() => load().at(-1).appointment.startMinute), 780);
      assert.equal(await page.evaluate(() => detailCurrentNav()), 'summary');
      await page.evaluate(() => scrollDetailToNav('schedule', 'instant'));
      assert.equal(await page.locator('#detail-appt-rule').isVisible(), true);
      if (process.env.SAVE_UI_SCREENSHOTS === '1') {
        await page.screenshot({ path: 'test-results/local-appointment-editor.png', fullPage: true });
      }
      await page.evaluate(() => { closeDetail(); applyAddDefaults(); openSheet('add-sheet'); });
      assert.equal(await page.locator('#add-appointment-fields').isVisible(), false);
      await page.click('#add-appointment-shortcut');
      await page.selectOption('#add-appt-repeat', 'once');
      await page.fill('#ting-message', 'Dentist');
      await page.click('#do-save');
      assert.equal(await page.evaluate(() => load().at(-1).type), 'task');
      assert.equal(await page.evaluate(() => load().at(-1).appointment.repeat), 'once');

      const dst = await page.evaluate(async glpkOk => {
        closeDetail();
        const OriginalDate = Date, now = new OriginalDate(2026, 9, 31, 8).getTime();
        globalThis.Date = class extends OriginalDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const data = normalize([{
            hid: 'dst-class', name: 'Class', emoji: '📙', type: 'keepup', durationMinutes: 60,
            appointment: { repeat: 'weekly', startDate: '2026-10-01', weekdays: [0, 1, 6], startMinute: 540, exceptions: { '2026-11-02': { startMinute: 600 } } }
          }]);
          const settings = { ...loadSortSettings(), locations: [], blockedTimes: [], availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440] };
          const weeks = [buildWeekAgenda(data, settings, 3), ...(glpkOk ? [await buildWeekAgendaAsync(data, settings, 3, { nativeLimitSeconds: 4 })] : [])];
          const actualNow = performance.timeOrigin + performance.now();
          const workerData = normalize([{ ...data[0], appointment: { ...data[0].appointment, startDate: dateKey(actualNow), weekdays: [0, 1, 2, 3, 4, 5, 6], exceptions: {} } }]);
          const workerWeek = await buildWeekAgendaOffMain(workerData, settings, 3, 'fast');
          const prefs = { enabled: true, items: { 'item:dst-class': { start: 'notification', startLeadMinutes: 15, dates: { '2026-11-01': { start: 'alarm', startLeadMinutes: 30 } } } } };
          const events = nativeReminderEvents(weeks[0], data, settings, prefs, now);
          const future = normalize([{ ...data[0], emoji: '📘' }])[0];
          return {
            workerRows: workerWeek.days.map(d => d.timeline.filter(r => r.kind === 'scheduled').length),
            days: weeks.map(w => w.days.map(d => ({ key: d.dayKey, clock: new Date(d.timeline.find(r => r.kind === 'scheduled').start).getHours() }))),
            reminders: events.filter(e => e.reminderEdge === 'start').map(e => ({ day: e.dayKey, mode: e.delivery, lead: (e.agendaAt - e.at) / 60000 })),
            inherits: appointmentOccurrence(future, '2026-11-02').emoji,
            ended: homeDaySequence({ ...weeks[0].days[0], isToday: true, timeline: weeks[0].days[0].timeline.map(r => ({ ...r, end: now - 1 })) }, settings).some(r => r.h?.hid === 'dst-class')
          };
        } finally { globalThis.Date = OriginalDate; }
      }, glpkOk);
      for (const days of dst.days) assert.deepEqual(days, [{ key: '2026-10-31', clock: 9 }, { key: '2026-11-01', clock: 9 }, { key: '2026-11-02', clock: 10 }]);
      assert.deepEqual(dst.reminders, [{ day: '2026-10-31', mode: 'notification', lead: 15 }, { day: '2026-11-01', mode: 'alarm', lead: 30 }, { day: '2026-11-02', mode: 'notification', lead: 15 }]);
      assert.deepEqual(dst.workerRows, [1, 1, 1]);
      assert.equal(dst.inherits, '📘');
      assert.equal(dst.ended, false);

      await page.evaluate(() => {
        window.TingsNative = { isNative: true, notifications: { permissions: async () => ({ display: 'granted' }), exactAlarmPermission: async () => ({ exact_alarm: 'granted' }) } };
        reconcileNativeReminders = async () => {};
        localStorage.setItem(NATIVE_REMINDERS_KEY, JSON.stringify({ version: 4, enabled: false, items: {} }));
        openDetail(0); scrollDetailToNav('schedule', 'instant');
      });
      await page.selectOption('#detail-appt-scope', 'date');
      await page.fill('#detail-appt-occurrence', '2026-10-29');
      await page.evaluate(() => { $('detail-native-reminders').open = true; scrollDetailToNav('schedule', 'auto'); });
      await page.getByRole('group', { name: 'Class: first reminder', exact: true }).getByRole('button', { name: 'alarm' }).click();
      await page.waitForFunction(() => nativeReminderPreferences().items['item:class']?.dates?.['2026-10-29']?.start === 'alarm');
      await page.getByLabel('event reminder timing', { exact: true }).selectOption('30');
      assert.equal(await page.evaluate(() => nativeReminderPreferences().items['item:class'].start), undefined);
      await page.getByRole('button', { name: 'use the usual reminders for this date', exact: true }).click();
      assert.equal(await page.evaluate(() => nativeReminderPreferences().items['item:class'].dates['2026-10-29']), undefined);
      await page.fill('#detail-appt-occurrence', '');
      assert.equal(await page.getByRole('group', { name: 'Class: first reminder', exact: true }).count(), 0);
      await page.setViewportSize({ width: 1280, height: 900 });
      await page.evaluate(() => { closeDetail(); openDetail(0); scrollDetailToNav('schedule', 'instant'); });
      await page.waitForFunction(() => getSheetInner('detail-sheet').classList.contains('local-appointment'));
      assert.equal(await page.locator('#detail-appt-time').isVisible(), true);
      await page.evaluate(() => openDetail(2));
      assert.equal(await page.evaluate(() => getSheetInner('detail-sheet').classList.contains('local-appointment')), false);
      assert.deepEqual(errors, []);
      await context.close();
      console.log('  ok: local recurring appointments verified');
    }

    console.log('\nPASS — fixed starts and appointments verified');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
