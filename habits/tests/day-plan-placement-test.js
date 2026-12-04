// Consolidated Day Plan Placement test suite:
//   1. Timed & untimed day plans: normalizeLogs, planTingOnDay, movePlanTo,
//      hard scheduled rows, detail calendar sheet, untimed location override, date gates
//   2. Manual untimed day-plan placement across Fast/GLPK (direct & worker) and future-day audit
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/day-plan-placement-test.js
const nodeAssert = require('node:assert/strict');
const { chromium, BASE, glpkAvailable } = require('./helpers/planner-test-helpers');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

function seedScript() {
  return `(function(){
    const RealDate = Date;
    const frozen = new RealDate();
    frozen.setHours(10,0,0,0);
    function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(frozen); }
    FrozenDate.now = () => frozen.getTime();
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    FrozenDate.prototype = RealDate.prototype;
    Object.setPrototypeOf(FrozenDate,RealDate);
    window.Date = FrozenDate;
    const now = Date.now();
    const day = (n, hour = 12, minute = 0) => {
      const d = new Date();
      return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, hour, minute, 0, 0).getTime();
    };
    const settings = {
      preset:'todayFirst', topics:['qa'], locations:[
        { id:'home', name:'Home', lat:40.7, lng:-74.0 },
        { id:'gym', name:'Gym', lat:40.71, lng:-74.01 }
      ], travel:{}, defaultTravelMode:'walking',
      availabilityMinutes:[600,600,600,600,600,600,600], blockedTimes:[],
      availabilityOverrides:{},
      showWeekOnHome:true,
      showDueHabitsInAgenda:true, showPlannedItemsInAgenda:true,
      showDueTasksInAgenda:true, showScheduledTasksInAgenda:true,
      agendaOptimizer:false
    };
    localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
    localStorage.setItem('tings_v2', JSON.stringify([
      {
        name:'Timed Plan Habit', type:'keepup', target:3,
        logs:[day(-4)],
        emoji:'⏱️', pinned:false, sample:false, snoozedUntil:null,
        topics:['qa'], locationIds:['home','gym'], preferredLocationId:'home',
        durationMinutes:30, priority:2,
        preferredTimeStart:8 * 60, preferredTimeEnd:9 * 60,
        createdAt:now - 10*86400000, lastLog:day(-4)
      },
      {
        name:'Empty Day Habit', type:'keepup', target:7,
        logs:[day(-2)],
        emoji:'📭', pinned:false, sample:false, snoozedUntil:null,
        topics:['qa'], locationIds:['home'], durationMinutes:15, priority:3,
        createdAt:now - 5*86400000, lastLog:day(-2)
      }
    ]));
  })();`;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ── Section 1: Timed & untimed day plans (from timed-day-plan-test.js) ──
    console.log('\n=== [1/2] Timed & untimed day plans + detail calendar ===');
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
      const pageErrors = [];
      page.on('pageerror', e => pageErrors.push(String(e)));
      await page.addInitScript(seedScript());
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof planTingOnDay === 'function' && typeof buildTodayAgenda === 'function');

      console.log('\n[1.A] normalizeLogs + planTingOnDay timed/location');
      const saveShape = await page.evaluate(() => {
        const data = load();
        const idx = data.findIndex(h => h.name === 'Timed Plan Habit');
        const key = todayIso();
        planTingOnDay(idx, key, '15:45', { openAction: false, locationId: 'gym' });
        const after = load()[idx];
        const plan = normalizeLogs(after.logs).find(isPlanLog);
        const roundTrip = normalizeLogs([{ ts: plan.ts, plan: true, timed: true, locationId: 'gym', junk: 1 }])[0];
        const untimedOk = planTingOnDay(data.findIndex(h => h.name === 'Empty Day Habit'), key, '', { openAction: false });
        const untimed = normalizeLogs(load().find(h => h.name === 'Empty Day Habit').logs).find(isPlanLog);
        return {
          timed: Boolean(plan && plan.timed),
          hours: new Date(plan.ts).getHours(), minutes: new Date(plan.ts).getMinutes(),
          locationId: plan && plan.locationId,
          roundTripTimed: Boolean(roundTrip && roundTrip.timed), roundTripLoc: roundTrip && roundTrip.locationId,
          roundTripJunk: roundTrip && Object.prototype.hasOwnProperty.call(roundTrip, 'junk'),
          untimedOk, untimedHasTimed: Boolean(untimed && untimed.timed),
          helpers: typeof timedPlanLogForDay === 'function' && typeof hasTimedPlanForDay === 'function'
        };
      });
      assert(saveShape.helpers, 'timed plan helpers exist');
      assert(saveShape.timed, 'planTingOnDay with time sets timed');
      assert(saveShape.hours === 15 && saveShape.minutes === 45, 'plan clock is 15:45');
      assert(saveShape.locationId === 'gym', 'plan locationId is gym');
      assert(saveShape.roundTripTimed && saveShape.roundTripLoc === 'gym', 'normalizeLogs keeps timed + locationId');
      assert(!saveShape.roundTripJunk, 'normalizeLogs strips unknown plan fields');
      assert(saveShape.untimedOk && !saveShape.untimedHasTimed, 'empty time does not set timed');

      console.log('\n[1.B] timed plan is a hard scheduled agenda row');
      const agenda = await page.evaluate(() => {
        const data = load(), settings = loadSortSettings();
        const timeline = buildTodayTimeline(buildTodayAgenda(data, settings));
        const rows = timeline.filter(r => r.kind === 'scheduled' && r.h && r.h.name === 'Timed Plan Habit');
        const fills = timeline.filter(r => r.kind === 'fill' && r.h && r.h.name === 'Timed Plan Habit');
        const start = rows[0] ? new Date(rows[0].start) : null;
        return {
          scheduledCount: rows.length, fillCount: fills.length,
          hour: start ? start.getHours() : null, minute: start ? start.getMinutes() : null,
          locationId: rows[0] ? rows[0].locationId : null,
          collect: collectScheduledAgendaEvents(data, todayIso(), settings)
            .filter(ev => ev.h.name === 'Timed Plan Habit')
            .map(ev => ({ fromTimedPlan: !!ev.fromTimedPlan, locationId: ev.locationId || null }))
        };
      });
      assert(agenda.scheduledCount === 1, 'timed plan appears once as scheduled');
      assert(agenda.fillCount === 0, 'timed plan is not also soft-filled');
      assert(agenda.hour === 15 && agenda.minute === 45, 'scheduled row starts at 15:45');
      assert(agenda.locationId === 'gym', 'scheduled row uses plan location');
      assert(agenda.collect.length === 1 && agenda.collect[0].fromTimedPlan, 'collectScheduledAgendaEvents includes timed plan');

      console.log('\n[1.C] movePlanTo preserves timed + locationId');
      const moved = await page.evaluate(() => {
        const data = load();
        const idx = data.findIndex(h => h.name === 'Timed Plan Habit');
        const fromKey = todayIso();
        const toKey = dateKey(dayStart(Date.now()) + 86400000);
        movePlanTo(idx, fromKey, toKey);
        const plan = normalizeLogs(load()[idx].logs).find(log => isPlanLog(log) && dateKey(logTime(log)) === toKey);
        return {
          timed: Boolean(plan && plan.timed), locationId: plan && plan.locationId,
          hour: plan ? new Date(logTime(plan)).getHours() : null,
          minute: plan ? new Date(logTime(plan)).getMinutes() : null,
          day: plan ? dateKey(logTime(plan)) : null, toKey
        };
      });
      assert(moved.timed && moved.locationId === 'gym', 'moved plan keeps timed + location');
      assert(moved.hour === 15 && moved.minute === 45, 'moved plan keeps clock');
      assert(moved.day === moved.toKey, 'moved plan lands on next day');

      console.log('\n[1.D] detail calendar unmarked day opens sheet (no auto-log)');
      const detailTap = await page.evaluate(() => {
        const idx = load().findIndex(h => h.name === 'Empty Day Habit');
        const before = normalizeLogs(load()[idx].logs).filter(log => !isPlanLog(log)).length;
        openDetail(idx);
        const key = dateKey(dayStart(Date.now()) + 5 * 86400000);
        dayLogsKey = key; dayLogsScopeIndex = idx; dayLogsStep = 'item'; dayLogsItemIndex = idx; dayLogsMoving = false;
        renderDayLogs(key); openSheet('day-logs-sheet');
        const after = normalizeLogs(load()[idx].logs).filter(log => !isPlanLog(log)).length;
        return {
          before, after,
          sheetOpen: document.getElementById('day-logs-sheet')?.classList.contains('open'),
          hasLogAction: !!document.querySelector('[data-log-day-item]'),
          hasPlanAction: !!document.querySelector('#day-logs-plan')
        };
      });
      assert(detailTap.sheetOpen, 'detail day sheet opens');
      assert(detailTap.after === detailTap.before, 'unmarked day tap does not auto-log');
      assert(!detailTap.hasLogAction, 'scoped future sheet does not offer Log for this day');
      assert(detailTap.hasPlanAction, 'scoped sheet offers Plan this item');

      const addFields = await page.evaluate(() => {
        setDayLogsStep('add');
        return {
          hasTime: !!document.getElementById('day-log-time'),
          hasLocation: !!document.getElementById('day-log-location'),
          locationOptions: [...document.querySelectorAll('#day-log-location option')].map(o => o.value)
        };
      });
      assert(addFields.hasTime, 'add step has time input');
      assert(addFields.hasLocation, 'add step has location select');
      assert(addFields.locationOptions.includes('home'), 'location select lists habit places');

      console.log('\n[1.E] untimed plan with location is honored on agenda');
      const untimedLoc = await page.evaluate(() => {
        const data = load();
        const idx = data.findIndex(h => h.name === 'Timed Plan Habit');
        data[idx].logs = normalizeLogs(data[idx].logs).filter(log => !isPlanLog(log));
        save(data);
        const key = todayIso();
        planTingOnDay(idx, key, '', { openAction: false, locationId: 'gym' });
        const plan = planLogForDay(load()[idx], key);
        const timeline = buildTodayTimeline(buildTodayAgenda(load(), loadSortSettings()));
        const fills = timeline.filter(r => r.kind === 'fill' && r.h && r.h.name === 'Timed Plan Habit');
        const scheduled = timeline.filter(r => r.kind === 'scheduled' && r.h && r.h.name === 'Timed Plan Habit');
        dayLogsScopeIndex = null;
        const row = collectDayLogRows(key).find(r => r.h.name === 'Timed Plan Habit');
        return {
          helpers: typeof dayPlanLocationId === 'function' && typeof planLogForDay === 'function',
          savedLoc: plan && plan.locationId, timed: Boolean(plan && plan.timed),
          preferred: load()[idx].preferredLocationId || null,
          dayPlanLoc: dayPlanLocationId(load()[idx], key),
          fillCount: fills.length, fillLoc: fills[0] ? fills[0].locationId : null,
          scheduledCount: scheduled.length, meta: row ? dayRowMeta(row) : ''
        };
      });
      assert(untimedLoc.helpers, 'day plan location helpers exist');
      assert(untimedLoc.savedLoc === 'gym' && !untimedLoc.timed, 'untimed plan stores locationId');
      assert(untimedLoc.preferred === 'home', 'habit preferred location is home');
      assert(untimedLoc.dayPlanLoc === 'gym', 'dayPlanLocationId reads untimed plan location');
      assert(untimedLoc.scheduledCount === 0, 'untimed plan is not a hard scheduled row');
      assert(untimedLoc.fillCount === 1, 'untimed plan appears as soft fill');
      assert(untimedLoc.fillLoc === 'gym', 'soft fill uses plan location over preferred');
      assert(/Gym/i.test(untimedLoc.meta), 'day meta shows untimed plan location');

      console.log('\n[1.F] past day rejects new plans; future day rejects logs');
      const dateGates = await page.evaluate(() => {
        const idx = load().findIndex(h => h.name === 'Empty Day Habit');
        const pastKey = dateKey(dayStart(Date.now()) - 3 * 86400000);
        const futureKey = dateKey(dayStart(Date.now()) + 4 * 86400000);
        return {
          pastPlan: planTingOnDay(idx, pastKey, '', { openAction: false, locationId: 'home' }),
          futureLog: logTingAt(idx, new Date(`${futureKey}T12:00:00`).getTime()),
          canPlanPast: dayLogsCanPlan(pastKey), canLogFuture: dayLogsCanLog(futureKey)
        };
      });
      assert(!dateGates.pastPlan && !dateGates.canPlanPast, 'past days cannot take plans');
      assert(!dateGates.futureLog && !dateGates.canLogFuture, 'future days cannot take logs');
      assert(pageErrors.length === 0, 'no page errors in timed day plan section');
      await page.close();
    }

    // ── Section 2: Untimed manual plan placement & future-day audit (from untimed-plan-placement-test.js) ──
    console.log('\n=== [2/2] Manual untimed day-plan placement & future-day audit ===');
    {
      const context = await browser.newContext({ timezoneId: 'America/New_York' });
      const page = await context.newPage();
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof buildWeekAgendaAsync === 'function');
      const glpkOk = await glpkAvailable(page);

      const result = await page.evaluate(async glpkOk => {
        const now = new Date(2026, 10, 26, 0, 15).getTime();
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          const today = dayStart(now), tomorrow = offsetCalendarDay(today, 1);
          const settings = {
            ...loadSortSettings(), agendaOptimizer: true, locations: [], travel: {},
            lastKnownLocationId: null, availabilityMinutes: Array(7).fill(1440),
            availabilityOverrides: {}, blockedTimes: [{ label: 'Sleep', days: [], start: 0, end: 420 }]
          };
          const habit = extra => normalize([{
            name: 'item', type: 'keepup', target: 1, durationMinutes: 5, priority: 0,
            lastLog: today - 86400000, logs: [today - 86400000], ...extra
          }])[0];
          const data = [
            habit({ name: 'Visit', target: 14, priority: 2, durationMinutes: 200, lastLog: today - 6 * 86400000, logs: [today - 6 * 86400000, { ts: tomorrow, plan: true }], allowedTimeStart: 660, allowedTimeEnd: 1424, delayAllowanceDays: 3 }),
            habit({ name: 'Midday', allowedTimeStart: 735, allowedTimeEnd: 780, durationMinutes: 20 }),
            habit({ name: 'Afternoon', allowedTimeStart: 863, allowedTimeEnd: 988 }),
            habit({ name: 'Sunset', allowedTimeStart: 1004, allowedTimeEnd: 1043, durationMinutes: 7 }),
            habit({ name: 'Evening', allowedTimeStart: 1087, allowedTimeEnd: 1400, durationMinutes: 10 }),
            habit({ name: 'Dinner', priority: 1, allowedTimeStart: 1230, allowedTimeEnd: 1410, durationMinutes: 15 }),
            habit({ name: 'Flexible', priority: 2, allowedTimeStart: 863, allowedTimeEnd: 1439, durationMinutes: 60 }),
            habit({ name: 'Earlier sparse', priority: 2, target: 7, lastLog: today - 8 * 86400000, logs: [today - 8 * 86400000], durationMinutes: 32 })
          ];
          save(data);
          const engines = [];
          for (const worker of [false, true]) {
            for (const exact of glpkOk ? [false, true] : [false]) {
              const week = worker
                ? await buildWeekAgendaOffMain(data, settings, 7, exact ? 'exact' : 'fast', { nowTs: now })
                : exact
                ? await buildWeekAgendaAsync(data, settings, 7)
                : buildWeekAgenda(data, settings, 7);
              rehydrateAgendaWeekHabits(week, data);
              const day = week.days[1];
              const audit = buildDayCapacityScorecard(data, settings, tomorrow, now, { weekMode: true, weekSnapshot: week });
              engines.push({
                exact, worker,
                visitMinutes: day.timeline.filter(row => row.kind === 'fill' && row.i === 0).reduce((sum, row) => sum + (row.end - row.start) / 60000, 0),
                earlyVisit: week.days[0].timeline.some(row => row.kind === 'fill' && row.i === 0),
                sparsePlacedEarlier: week.days[0].timeline.some(row => row.kind === 'fill' && row.i === 7),
                sparseInAudit: audit.unplacedItems.some(row => row.i === 7),
                planTrace: audit.plannerTrace?.find(row => row.i === 0)?.inputs,
                critical: day.timeline.filter(row => row.kind === 'fill' && row.i >= 1 && row.i <= 4).length,
                planInsideWindow: day.timeline.filter(row => row.kind === 'fill' && row.i === 0).every(row => row.start >= tomorrow + 660 * 60000 && row.end <= tomorrow + 1424 * 60000)
              });
            }
          }
          return engines;
        } finally { globalThis.Date = RealDate; }
      }, glpkOk);

      for (const engine of result) {
        const name = (engine.exact ? 'GLPK' : 'Fast') + (engine.worker ? ' Worker' : ' direct');
        nodeAssert.equal(engine.visitMinutes, 200, name + ' places complete manual plan before cadence is due');
        nodeAssert.equal(engine.earlyVisit, false, name + ' retains requested calendar day');
        nodeAssert.equal(engine.critical, 4, name + ' retains all narrow daily commitments');
        nodeAssert(engine.planInsideWindow, name + ' respects allowed plan window');
        nodeAssert(engine.sparsePlacedEarlier, name + ' places sparse occurrence earlier');
        nodeAssert.equal(engine.sparseInAudit, false, name + ' audit advances cadence after earlier occurrence');
        nodeAssert(engine.planTrace?.includes('planned for this day'), name + ' trace identifies selected-day plan');
        assert(true, name + ' manual day-plan placement & audit');
      }
      await context.close();
    }

    console.log(`\n${pass} passed, ${fail} failed`);
    if (fail) process.exitCode = 1;
  } finally {
    await browser.close();
  }
})().catch(err => { console.error(err); process.exit(1); });
