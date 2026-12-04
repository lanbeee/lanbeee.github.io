// Consolidated Planner Horizon & Bulk Edit test suite:
//   1. 14-day projection horizon across Fast, GLPK & off-main worker
//   2. Bulk-edited scheduling fields steer both Fast & GLPK consistently
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/planner-horizon-and-bulk-test.js
const assert = require('node:assert/strict');
const {
  chromium, BASE, FAST_ONLY, baseHabit, plannerSettings, openEveningSettings,
  runPlannerPair, minutesOnDay, placedAnywhere
} = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1200, height: 800 }, serviceWorkers: 'block' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    await page.addInitScript(() => {
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2', 'done');
      localStorage.setItem('tings_coach_install_v2', 'done');
    });
    await page.goto(BASE, { waitUntil: 'load' });
    await page.waitForFunction(() => typeof buildWeekAgendaOffMain === 'function' && typeof bulkComputeReview === 'function');

    // ── Section 1: 14-day projection horizon (from week-projection-test.js) ──
    console.log('\n=== [1/2] 14-day projection horizon (Fast, GLPK & worker) ===');
    {
      const nowBase = new Date();
      const now = new Date(nowBase.getFullYear(), nowBase.getMonth(), nowBase.getDate()).getTime() + 9 * 3600000;
      const day0Key = (() => {
        const d = new Date(now);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      })();
      const ago1d = now - 26 * 3600000;
      const settings = plannerSettings([
        { label: 'sleep', days: [], start: 0, end: 420 },
        { label: 'night', days: [], start: 1290, end: 1440 }
      ], { availabilityOverrides: { [day0Key]: 300 }, topics: ['work'] });
      const data = [
        Object.assign(baseHabit({
          name: 'Cadence Habit', type: 'keepup', target: 2, durationMinutes: 60,
          breakable: true, minChunkMinutes: 30, priority: 1,
          allowedTimeStart: 480, allowedTimeEnd: 1200,
          lastLog: ago1d, logs: [ago1d], topics: ['work'], createdAt: now - 7 * 86400000
        }), { hid: 'cadence-habit' }),
        Object.assign(baseHabit({
          name: 'Daily Stretch', type: 'keepup', target: 1, durationMinutes: 30,
          breakable: false, priority: 2,
          allowedTimeStart: 540, allowedTimeEnd: 1140,
          lastLog: ago1d, logs: [ago1d], topics: ['work'], createdAt: now - 7 * 86400000
        }), { hid: 'daily-habit' })
      ];

      const result = await page.evaluate(async ({ d, s, now, day0Key, fastOnly }) => {
        localStorage.setItem('tings_v2', JSON.stringify(d));
        localStorage.setItem('tings_app_settings_v2', JSON.stringify(s));
        sortSettings = loadSortSettings();
        const RealDate = Date;
        function FrozenDate(...args) { return args.length === 0 ? new RealDate(now) : new RealDate(...args); }
        FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        const summarize = week => {
          const loaded = load();
          return (week.days || []).map(day => {
            const fills = (day.timeline || []).filter(r => r.kind === 'fill');
            return {
              dayKey: dateKey(day.dayBase),
              cadenceMinutes: fills.filter(r => (r.h || loaded[r.i])?.hid === 'cadence-habit')
                .reduce((sum, r) => sum + Math.round((r.end - r.start) / 60000), 0),
              fillMinutes: fills.reduce((sum, r) => sum + Math.round((r.end - r.start) / 60000), 0),
              outsideWindow: fills.some(r => {
                const st = new Date(r.start), en = new Date(r.end);
                return st.getHours() * 60 + st.getMinutes() < 480 || en.getHours() * 60 + en.getMinutes() > 1200;
              })
            };
          });
        };
        const coverage = week => {
          const keys = (week.days || []).map(day => day.dayBase);
          let consecutive = keys.length > 0;
          for (let i = 1; i < keys.length; i += 1) {
            const a = new Date(keys[i - 1]), b = new Date(keys[i]);
            const expect = new Date(a); expect.setDate(expect.getDate() + 1);
            if (b.getFullYear() !== expect.getFullYear() || b.getMonth() !== expect.getMonth() || b.getDate() !== expect.getDate()) {
              consecutive = false; break;
            }
          }
          return { count: keys.length, consecutive, startsToday: keys.length ? dateKey(keys[0]) === day0Key : false };
        };
        try {
          const out = {};
          const loaded = load();
          const cfg = loadSortSettings();
          const fast = buildWeekAgenda(loaded, Object.assign({}, cfg, { agendaOptimizer: false }), 14);
          out.fast = { cov: coverage(fast), days: summarize(fast) };
          if (!fastOnly) {
            const exact = await buildWeekAgendaAsync(loaded, Object.assign({}, cfg, { agendaOptimizer: true }), 14);
            out.exact = { cov: coverage(exact), days: summarize(exact), optimized: Boolean(exact.optimized) };
          }
          const offMain = await buildWeekAgendaOffMain(loaded, Object.assign({}, cfg, { agendaOptimizer: false }), 14, 'fast', { fastGraph: true });
          out.worker = { cov: coverage(offMain) };
          return out;
        } finally { globalThis.Date = RealDate; }
      }, { d: data, s: settings, now, day0Key, fastOnly: FAST_ONLY });

      assert.equal(result.fast.cov.count, 14);
      assert.ok(result.fast.cov.consecutive && result.fast.cov.startsToday);
      assert.ok(result.fast.days.filter(d => d.cadenceMinutes > 0).length >= 4);
      assert.ok(!result.fast.days.some(d => d.outsideWindow));
      assert.ok(result.fast.days[1].fillMinutes >= result.fast.days[0].fillMinutes || result.fast.days[0].fillMinutes <= 300);

      if (!FAST_ONLY) {
        assert.equal(result.exact.cov.count, 14);
        assert.ok(result.exact.cov.consecutive && result.exact.cov.startsToday);
        assert.ok(result.exact.days.filter(d => d.cadenceMinutes > 0).length >= 4);
        assert.ok(!result.exact.days.some(d => d.outsideWindow));
      }
      assert.equal(result.worker.cov.count, 14);
      assert.ok(result.worker.cov.consecutive && result.worker.cov.startsToday);
      console.log('  ok: 14-day projection horizon verified');
    }

    // ── Section 2: Bulk edit planner steering (from bulk-edit-planner-test.js) ──
    console.log('\n=== [2/2] Bulk-edited scheduling fields steer both engines ===');
    {
      await page.evaluate(() => {
        localStorage.clear();
        localStorage.setItem('tings_coach_essentials_v2', 'done');
        localStorage.setItem('tings_coach_install_v2', 'done');
        sortSettings = loadSortSettings();
      });
      const now = new Date('2026-11-02T09:00:00-05:00').getTime();
      const base = [
        baseHabit({ hid: 'h-read', name: 'Read', type: 'keepup', target: 1, durationMinutes: 30, allowedTimeStart: null, allowedTimeEnd: null, allowedTimeFixedStart: false, preferredWeekdays: [], minChunkMinutes: null, priority: 2, locationIds: [], anywhereAllowed: true, logs: [], lastLog: null, createdAt: now }),
        baseHabit({ hid: 'h-walk', name: 'Walk', type: 'keepup', target: 7, durationMinutes: 30, allowedTimeStart: 600, allowedTimeEnd: 720, allowedTimeFixedStart: true, preferredWeekdays: [], minChunkMinutes: null, priority: 2, locationIds: [], anywhereAllowed: true, logs: [], lastLog: null, createdAt: now })
      ];
      const before = await runPlannerPair(page, base, openEveningSettings(), now, 3);
      assert.ok(!before.fast.error);
      if (!FAST_ONLY) assert.ok(!before.glpk.error);
      assert.equal(minutesOnDay(before.fast, 0, 'Walk'), 30);
      assert.ok(minutesOnDay(before.fast, 0, 'Read') > 0);

      const edited = await page.evaluate(records => {
        records[1].allowedTimeStartAnchor = 'sunrise';
        records[1].allowedTimeStartOffsetMin = 30;
        if (!save(records)) throw new Error('Could not save bulk edit fixtures');
        bulkSelected = new Set(records.map(h => h.hid));
        bulkPending = [
          { id: 'allowedTime', op: 'window', value: { start: '18:30', end: '21:30' } },
          { id: 'preferredWeekdays', op: 'replace', value: [1, 2, 3, 4, 5] }
        ];
        const review = bulkComputeReview();
        if (review.errors.length || review.changing !== 2) throw new Error(JSON.stringify(review.errors));
        return review.next;
      }, base);

      for (const record of edited) {
        assert.equal(record.allowedTimeStart, 1110);
        assert.equal(record.allowedTimeEnd, 1290);
        assert.equal(record.allowedTimeFixedStart, false);
        assert.equal(record.allowedTimeStartAnchor, null);
        assert.equal(record.allowedTimeStartCombine, null);
        assert.deepEqual(record.preferredWeekdays, [1, 2, 3, 4, 5]);
      }
      const persisted = await page.evaluate(records => {
        const d = bulkClone(records);
        return save(d) ? load().map(h => ({ name: h.name, start: h.allowedTimeStart, end: h.allowedTimeEnd, fixed: h.allowedTimeFixedStart })) : null;
      }, edited);
      assert.ok(persisted && persisted.length === 2);
      for (const item of persisted) {
        assert.equal(item.start, 1110);
        assert.equal(item.end, 1290);
      }

      const after = await runPlannerPair(page, edited, openEveningSettings(), now, 3);
      assert.ok(!after.fast.error);
      if (!FAST_ONLY) assert.ok(!after.glpk.error);
      let walkDays = 0;
      for (let day = 0; day < 3; day++) {
        const fastWalk = minutesOnDay(after.fast, day, 'Walk');
        const fastRead = minutesOnDay(after.fast, day, 'Read');
        if (!FAST_ONLY) {
          assert.equal(fastWalk, minutesOnDay(after.glpk, day, 'Walk'));
          assert.equal(fastRead, minutesOnDay(after.glpk, day, 'Read'));
        }
        assert.ok(fastWalk === 0 || fastWalk === 30);
        if (fastWalk > 0) walkDays += 1;
        assert.equal(fastRead, 30);
      }
      assert.equal(walkDays, 1);
      assert.equal(placedAnywhere(after.fast, 'Walk') + placedAnywhere(after.fast, 'Read'), 120);

      const untouched = await page.evaluate(() => {
        const read = load().find(h => h.name === 'Read');
        return { target: read.target, duration: read.durationMinutes, topics: read.topics.length };
      });
      assert.deepEqual(untouched, { target: 1, duration: 30, topics: 0 });
      console.log('  ok: bulk edit planner steering verified');
    }

    assert.deepEqual(errors, []);
    console.log(`\nPASS — planner horizon and bulk edit verified${FAST_ONLY ? ' (fast page)' : ''}`);
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
