// Consolidated Missed-Notification Policy & Off-Main Projection test suite:
//   1. Missed-notification policy: repeated completions, optional quotas, conditional
//      agenda evidence, backdated calendar corrections, undo, task due edits & midnight rollover
//   2. Off-main projection parity (real worker vs sync at frozen clock)
//   3. Off-main projection midnight memo invalidation & snapshot reuse
//   4. Off-main projection staleness (mid-solve data change discards stale result & re-solves once)
//   5. Off-main projection worker failure (bounded 3 retries + synchronous fallback recovery)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/missed-projection-and-policy-test.js
const assert = require('node:assert/strict');
const {
  chromium, BASE, baseHabit, plannerSettings, glpkAvailable
} = require('./helpers/planner-test-helpers');

const DAY = 86400000;
const projNow = new Date(2026, 9, 7, 10, 15).getTime();
const projEve = new Date(2026, 9, 6, 23, 55).getTime();
const projMidnight = new Date(2026, 9, 7, 0, 5).getTime();

const habitRepeat = baseHabit({
  hid: 'repeat-1', name: 'Practice', type: 'keepup',
  target: 1 / 3, priority: 1, durationMinutes: 15, createdAt: projNow - 30 * DAY,
  scheduleOptions: [
    { id: 'morning', weekdays: [], start: 540, end: 600, locationId: null, sameDayMode: 'alternative' },
    { id: 'afternoon', weekdays: [], start: 840, end: 900, locationId: null, sameDayMode: 'separate' },
    { id: 'evening', weekdays: [], start: 1080, end: 1140, locationId: null, sameDayMode: 'separate' }
  ]
});
const habitWalk = baseHabit({
  hid: 'walk-1', name: 'Walk', type: 'keepup', target: 1,
  priority: 1, durationMinutes: 30, allowedTimeStart: 360, allowedTimeEnd: 540,
  lastLog: projNow - 2 * DAY, logs: [projNow - 2 * DAY], createdAt: projNow - 30 * DAY
});
const habitRead = baseHabit({
  hid: 'read-1', name: 'Read', type: 'keepup', target: 1,
  priority: 1, durationMinutes: 30,
  lastLog: projNow - 2 * DAY, logs: [projNow - 2 * DAY], createdAt: projNow - 30 * DAY
});
const projSettings = plannerSettings(
  [{ label: 'sleep', days: [], start: 0, end: 420 }],
  { showWeekOnHome: true, agendaOptimizer: false }
);

async function newMobilePage(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
  page.__errors = errors;
  return page;
}

async function freezeClock(page, clockTs, seed) {
  await page.addInitScript(({ clockTs, seed }) => {
    const RealDate = Date;
    window.testClock = clockTs;
    window.Date = class extends RealDate {
      constructor(...args) { super(...(args.length ? args : [window.testClock])); }
      static now() { return window.testClock; }
    };
    try {
      if (navigator.serviceWorker) {
        navigator.serviceWorker.register = () => Promise.resolve({
          unregister: () => Promise.resolve(true), update: () => Promise.resolve()
        });
      }
    } catch (_) {}
    localStorage.setItem('tings_coach_essentials_v2', 'done');
    localStorage.setItem('tings_coach_install_v2', 'done');
    if (seed) {
      localStorage.setItem('tings_v2', JSON.stringify(seed.data));
      localStorage.setItem('tings_app_settings_v2', JSON.stringify(seed.appSettings));
    }
  }, { clockTs, seed });
}

async function installDeferredWorkerStub(page) {
  await page.addInitScript(() => {
    if (typeof globalThis.Worker !== 'function' || globalThis.__tingsPlannerStubInstalled) return;
    globalThis.__tingsPlannerStubInstalled = true;
    const RealWorker = globalThis.Worker;
    globalThis.Worker = class extends RealWorker {
      constructor(url, options) {
        if (String(url).includes('agenda-planner-worker')) {
          const listeners = { message: [], error: [] };
          const queue = [];
          const fire = (type, data) => { for (const cb of [...(listeners[type] || [])]) { try { cb({ data, type }); } catch (_) {} } };
          globalThis.__projectionHarness = {
            posts: 0,
            pending: () => queue.length,
            release() {
              const message = queue.shift();
              if (!message) return 0;
              setTimeout(() => {
                let week = null, error = null;
                try {
                  if (typeof buildWeekAgenda !== 'function') throw new Error('buildWeekAgenda unavailable');
                  const stubSettings = { ...(message.settings || {}), agendaOptimizer: false };
                  week = message.greedy
                    ? buildWeekAgenda(message.data, stubSettings, message.numDays || 7, { fullToday: true, fastGraph: false, skipDropAnnotation: true })
                    : buildWeekAgenda(message.data, stubSettings, message.numDays || 7, {});
                } catch (err) { error = String(err && err.message ? err.message : err); }
                fire('message', error ? { id: message.id, error } : { id: message.id, week });
              }, 0);
              return queue.length;
            }
          };
          return {
            addEventListener(type, cb) { if (listeners[type]) listeners[type].push(cb); },
            removeEventListener(type, cb) { if (listeners[type]) listeners[type] = listeners[type].filter(fn => fn !== cb); },
            terminate() {},
            postMessage(message) {
              if (!message || typeof message !== 'object') return;
              if (message.warm) { setTimeout(() => fire('message', { id: message.id, ready: true }), 0); return; }
              globalThis.__projectionHarness.posts += 1;
              queue.push(message);
            }
          };
        }
        super(url, options);
      }
    };
  });
}

async function installFailingWorkerStub(page) {
  await page.addInitScript(() => {
    if (typeof globalThis.Worker !== 'function' || globalThis.__tingsPlannerStubInstalled) return;
    globalThis.__tingsPlannerStubInstalled = true;
    globalThis.__plannerErrors = 0;
    globalThis.__plannerGreedyErrors = 0;
    const RealWorker = globalThis.Worker;
    globalThis.Worker = class extends RealWorker {
      constructor(url, options) {
        if (String(url).includes('agenda-planner-worker')) {
          const listeners = { message: [], error: [] };
          const fire = (type, data) => { for (const cb of [...(listeners[type] || [])]) { try { cb({ data, type }); } catch (_) {} } };
          return {
            addEventListener(type, cb) { if (listeners[type]) listeners[type].push(cb); },
            removeEventListener(type, cb) { if (listeners[type]) listeners[type] = listeners[type].filter(fn => fn !== cb); },
            terminate() {},
            postMessage(message) {
              if (!message || typeof message !== 'object') return;
              if (message.warm) { setTimeout(() => fire('message', { id: message.id, ready: true }), 0); return; }
              globalThis.__plannerErrors += 1;
              if (message.greedy) globalThis.__plannerGreedyErrors += 1;
              setTimeout(() => fire('message', { id: message.id, error: 'planner worker exploded' }), 0);
            }
          };
        }
        super(url, options);
      }
    };
  });
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ── Shared page for Sections 1, 2 & 3 (real worker, mutable testClock) ──
    {
      const page = await newMobilePage(browser);
      await freezeClock(page, projNow);
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof ensurePlannerProjectionAsync === 'function' && typeof collectMissedFromSnapshot === 'function');
      const exact = await glpkAvailable(page);

      // ── Section 1: Missed notification policy ───────────────────────
      console.log('\n=== [1/5] Missed notification policy ===');
      {
        const now = new Date(2026, 9, 7, 8).getTime();
        const settings = plannerSettings([], { agendaOptimizer: false });
        const habit = baseHabit({
          hid: 'repeat', name: 'Practice', target: 0.5, createdAt: now - 30 * DAY,
          scheduleOptions: [
            { id: 'morning', weekdays: [], start: 540, end: 600, sameDayMode: 'alternative' },
            { id: 'afternoon', weekdays: [], start: 840, end: 900, sameDayMode: 'separate' },
            { id: 'evening', weekdays: [], start: 1080, end: 1140, sameDayMode: 'separate' }
          ]
        });
        for (const engine of exact ? ['fast', 'glpk'] : ['fast']) {
          const result = await page.evaluate(async ({ now, habit, settings, engine }) => {
            window.testClock = now;
            sortSettings = settings;
            localStorage.removeItem(TODAY_SUGGESTED_KEY);
            const data = normalize([habit]);
            const week = engine === 'glpk'
              ? await buildWeekAgendaAsync(data, { ...settings, agendaOptimizer: true }, 1)
              : buildWeekAgenda(data, settings, 1);
            const rows = week.days[0].timeline.filter(row => row.kind === 'fill');
            const day = dateKey(now), base = dayStart(now);
            const entry = plannerDayExpectation(data, week.days[0], true);
            const snap = { hids: { repeat: { first: now } }, expectations: { [day]: entry } };
            window.testClock = base + 20 * 3600000;
            const logged = { ...data[0], logs: rows.map(row => makeActualLog(now, { occurrenceKey: row.occurrenceKey, scheduleOptionId: row.scheduleOptionId, scheduledDay: day })), lastLog: now };
            const quota = {
              ...data[0],
              logs: [
                makeActualLog(now, { occurrenceKey: `repeat:${day}:ordinary`, scheduleOptionId: 'morning', scheduledDay: day }),
                makeActualLog(now, { occurrenceKey: `repeat:${day}:afternoon`, scheduleOptionId: 'afternoon', scheduledDay: day })
              ],
              lastLog: now
            };
            const one = { ...data[0], logs: [makeActualLog(now, { occurrenceKey: rows[0].occurrenceKey, scheduleOptionId: rows[0].scheduleOptionId, scheduledDay: day })], lastLog: now };
            return {
              count: rows.length,
              one: collectMissedFromSnapshot([one], [], snap, {}, window.testClock).map(row => row.occurrenceKey),
              firstKey: rows[0].occurrenceKey,
              logged: collectMissedFromSnapshot([logged], [], snap, {}, window.testClock).length,
              quota: collectMissedFromSnapshot([quota], [], snap, {}, window.testClock).length,
              visible: agendaRowsAfterCompletions(quota, rows, base).length
            };
          }, { now, habit, settings, engine });
          assert(result.count >= 2);
          assert(!result.one.includes(result.firstKey));
          assert.equal(result.logged, 0);
          assert.equal(result.quota, 0);
          assert.equal(result.visible, 0);
        }

        const policy = await page.evaluate(({ now, settings, habit }) => {
          window.testClock = now;
          sortSettings = settings;
          const day = dateKey(now), base = dayStart(now), D = 86400000;
          const yesterday = dateKey(base - D);
          const conditional = normalize([{ ...habit, hid: 'condition', repeatMode: 'opportunity', target: 7, scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 600 }])[0];
          const unseen = { hids: {}, expectations: { [day]: { hids: ['condition'] } } };
          const seen = { hids: { condition: { first: now } }, expectations: { [day]: { hids: ['condition'], renderedHids: ['condition'] } } };
          const end = base + 16 * 3600000;
          const collect = (h, snap, at = end) => collectMissedFromSnapshot([h], [], snap, {}, at).length;
          const unseenCount = collect(conditional, unseen);
          const seenCount = collect(conditional, seen);
          const completed = collect({ ...conditional, logs: [now], lastLog: now }, seen);
          saveTodaySuggested({ day: yesterday, hids: { condition: { first: base - D } }, expectations: { [yesterday]: { hids: ['condition'], renderedHids: ['condition'], recordedAt: base - D } } });
          const reopened = collect(conditional, loadTodaySuggested(), now);
          const sparse = normalize([{ ...habit, hid: 'sparse', target: 7, scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 600, lastLog: base - 10 * D, logs: [base - 10 * D] }])[0];
          const snap = { hids: { sparse: { first: now, lastLogAtFirst: sparse.lastLog } }, expectations: { [day]: { hids: ['sparse'] } } };
          const before = collect(sparse, snap);
          const early = collect({ ...sparse, logs: [base - 3 * D], lastLog: base - 3 * D }, { hids: { sparse: { first: now, lastLogAtFirst: base - 3 * D } }, expectations: snap.expectations });
          localStorage.setItem('tings_v2', JSON.stringify([sparse]));
          logTingAt(0, base - D + 12 * 3600000);
          const afterYesterday = collect(load()[0], snap);
          localStorage.setItem('tings_v2', JSON.stringify([sparse]));
          logTingAt(0, base - 2 * D + 12 * 3600000);
          const afterTwoDays = collect(load()[0], snap);
          const backdatedBreakable = collect({ ...load()[0], breakable: true }, snap);
          executeUndo();
          const undone = collect(load()[0], snap);
          const daily = collect({ ...sparse, target: 1, logs: [base - D], lastLog: base - D }, snap);
          const correctedEarlier = collect({ ...sparse, logs: [base - D], lastLog: base - D }, { hids: { sparse: { first: now, lastLogAtFirst: base - D / 2 } }, expectations: snap.expectations });
          const task = normalize([{ ...habit, hid: 'task', type: 'task', scheduleOptions: [], dueDate: base, eventTime: null, logs: [], lastLog: null, allowedTimeStart: 540, allowedTimeEnd: 600 }])[0];
          const taskSnap = { hids: { task: { first: now } }, expectations: { [day]: { hids: ['task'], renderedHids: ['task'] } } };
          const taskBefore = collect(task, taskSnap);
          localStorage.setItem('tings_v2', JSON.stringify([task]));
          const edited = load(); edited[0].dueDate = base + D; save(edited);
          const taskMoved = collect(load()[0], taskSnap);
          const taskSomeday = collect({ ...task, dueDate: null }, taskSnap);
          const explicitlyPlanned = collect({ ...task, dueDate: base + D, logs: [makePlanLog(base + 12 * 3600000)] }, taskSnap);
          localStorage.setItem('tings_v2', JSON.stringify([task]));
          logTingAt(0, base - D + 12 * 3600000);
          const taskBackdated = collect(load()[0], taskSnap);
          return { unseenCount, seenCount, completed, reopened, before, early, afterYesterday, afterTwoDays, undone, daily, backdatedBreakable, correctedEarlier, taskBefore, taskMoved, taskSomeday, explicitlyPlanned, taskBackdated };
        }, { now, settings, habit });
        assert.equal(policy.unseenCount, 0); assert.equal(policy.seenCount, 1); assert.equal(policy.completed, 0);
        assert.equal(policy.reopened, 0); assert.equal(policy.before, 1); assert.equal(policy.early, 1);
        assert.equal(policy.afterYesterday, 0); assert.equal(policy.afterTwoDays, 0); assert.equal(policy.undone, 1);
        assert.equal(policy.daily, 1); assert.equal(policy.backdatedBreakable, 0); assert.equal(policy.correctedEarlier, 0);
        assert.equal(policy.taskBefore, 1); assert.equal(policy.taskMoved, 0); assert.equal(policy.taskSomeday, 0);
        assert.equal(policy.explicitlyPlanned, 1); assert.equal(policy.taskBackdated, 0);

        const dates = await page.evaluate(({ settings, habit }) => {
          window.testClock = new Date(2026, 10, 12, 20).getTime();
          sortSettings = settings;
          const day = dateKey(window.testClock), base = dayStart(window.testClock);
          const data = normalize([
            { ...habit, hid: 'today', scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 600 },
            { ...habit, hid: 'yesterday', scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 600 },
            { ...habit, hid: 'sunday', repeatMode: 'opportunity', scheduleOptions: [] },
            { ...habit, hid: 'tomorrow', scheduleOptions: [] },
            { ...habit, hid: 'sessions' }
          ]);
          const entry = hids => ({ hids, renderedHids: hids, occurrences: [] });
          const snap = {
            day, hids: { today: { first: window.testClock } },
            expectations: {
              '2026-11-08': entry(['sunday']),
              '2026-11-11': { ...entry(['yesterday', 'sessions']), occurrences: [{ hid: 'sessions', occurrenceKey: 'sessions:yesterday:morning', scheduleOptionId: 'morning', start: base - 86400000 + 9 * 3600000, end: base - 86400000 + 10 * 3600000, rendered: true }] },
              [day]: entry(['today']),
              '2026-11-13': entry(['tomorrow'])
            }
          };
          saveTodaySuggested(snap);
          const loaded = loadTodaySuggested();
          const before = JSON.stringify(loaded);
          const rows = collectMissedFromSnapshot(data, [], loaded, {}, window.testClock);
          const pastDirect = isMissedOccurrence(data[1], null, window.testClock, '2026-11-11', { rendered: true });
          const unchanged = before === JSON.stringify(loadTodaySuggested());
          window.testClock = new Date(2026, 10, 13, 0, 1).getTime();
          const afterMidnight = collectMissedFromSnapshot(data, [], loadTodaySuggested(), {}, window.testClock);
          return { hids: rows.map(r => r.hid), days: rows.map(r => r.expectedDay), pastDirect, unchanged, historyKept: Boolean(loaded.expectations['2026-11-08']), expired: !afterMidnight.some(r => r.hid === 'today') };
        }, { settings, habit });
        assert.deepEqual(dates.hids, ['today']);
        assert.deepEqual(dates.days, ['2026-11-12']);
        assert.equal(dates.pastDirect, false);
        assert.ok(dates.expired && dates.unchanged && dates.historyKept);
        console.log('  ok: missed notification policy verified');
      }

      // ── Section 2: Off-main projection parity (real worker) ─────────
      console.log('\n=== [2/5] Off-main projection parity (real worker vs sync) ===');
      {
        const r = await page.evaluate(async ({ habitRepeat, habitWalk, settings, now }) => {
          window.testClock = now;
          localStorage.clear();
          localStorage.setItem('tings_v2', JSON.stringify(normalize([habitRepeat, habitWalk])));
          localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
          localStorage.removeItem(TODAY_SUGGESTED_KEY);
          sortSettings = loadSortSettings();
          const data = normalize([habitRepeat, habitWalk]);
          const fp = missedPlannerFingerprint(data, settings);
          _expectationMapMemo = null; _projectionAsync = null; _projectionChainDepth = 0; _projectionWanted = false;
          const syncMap = computePlannerExpectationMap(data, settings, 7, true);
          const syncWeek = buildWeekAgenda(data, settings, 7, { fullToday: true, fastGraph: false, skipDropAnnotation: true });
          const syncRaw = projectionMapFromWeek(data, syncWeek);
          let workerErr = null, workerRaw = null, defaultClockRaw = null;
          try {
            const workerWeek = await buildWeekAgendaOffMain(data, settings, 7, 'fast', { greedy: true, nowTs: now });
            workerRaw = projectionMapFromWeek(data, workerWeek);
            const defaultClockWeek = await buildWeekAgendaOffMain(data, settings, 7, 'fast', { greedy: true });
            defaultClockRaw = projectionMapFromWeek(data, defaultClockWeek);
          } catch (err) { workerErr = String(err && err.message || err); }
          _expectationMapMemo = null;
          const landed = await ensurePlannerProjectionAsync(data, settings, fp, []);
          const rendered = renderedPlannerExpectationMap(data, now, true);
          const expected = { ...syncMap };
          const today = dateKey(now);
          for (const [day, entry] of Object.entries(rendered)) {
            if (day === today && expected[day]) {
              const prior = expected[day];
              expected[day] = {
                hids: [...new Set([...prior.hids, ...entry.hids])],
                renderedHids: entry.renderedHids,
                occurrences: normalizeSuggestedOccurrences([...prior.occurrences, ...entry.occurrences])
              };
            } else expected[day] = entry;
          }
          const todayRaw = syncRaw[today] || {};
          const occKeys = [...new Set((todayRaw.occurrences || []).map(row => row.occurrenceKey))];
          const snap = JSON.parse(localStorage.getItem(TODAY_SUGGESTED_KEY) || 'null');
          return {
            workerErr, syncDayCount: Object.keys(syncRaw).length, workerDayCount: workerRaw ? Object.keys(workerRaw).length : 0,
            rawParity: JSON.stringify(syncRaw) === JSON.stringify(workerRaw),
            defaultClockParity: JSON.stringify(syncRaw) === JSON.stringify(defaultClockRaw),
            occKeys, walkExpectedToday: (todayRaw.hids || []).includes('walk-1'),
            landedParity: JSON.stringify(landed) === JSON.stringify(expected), landedIsNull: landed === null,
            recordedToday: snap?.expectations?.[today]?.hids || null,
            recordedFp: snap?.expectations?.[today]?.fingerprint || null, fp
          };
        }, { habitRepeat, habitWalk, settings: projSettings, now: projNow });
        assert(!r.workerErr, `worker build failed: ${r.workerErr}`);
        assert(r.syncDayCount === 7 && r.workerDayCount === 7);
        assert(r.rawParity, 'worker projection matches sync projection');
        assert(r.defaultClockParity, 'worker inherits page clock');
        assert(r.occKeys.length >= 2);
        assert(r.walkExpectedToday);
        assert(r.landedParity && !r.landedIsNull);
        assert((r.recordedToday || []).includes('repeat-1') && (r.recordedToday || []).includes('walk-1'));
        assert.equal(r.recordedFp, r.fp);
        console.log('  ok: worker greedy projection parity verified');
      }

      // ── Section 3: Midnight memo invalidation ───────────────────────
      console.log('\n=== [3/5] Midnight memo invalidation & snapshot reuse ===');
      {
        const s1 = await page.evaluate(({ habitRepeat, habitWalk, settings, eve }) => {
          window.testClock = eve;
          _expectationMapMemo = null; _projectionAsync = null; _projectionChainDepth = 0; _projectionWanted = false;
          localStorage.setItem('tings_v2', JSON.stringify(normalize([habitRepeat, habitWalk])));
          localStorage.setItem('tings_app_settings_v2', JSON.stringify(settings));
          localStorage.removeItem(TODAY_SUGGESTED_KEY);
          sortSettings = loadSortSettings();
          const data = normalize([habitRepeat, habitWalk]);
          let builds = 0;
          const orig = buildWeekAgenda;
          window.__origBuildWeekAgenda = orig;
          buildWeekAgenda = (...a) => { builds += 1; return orig(...a); };
          window.__buildCount = () => builds;
          collectDroppedItems(data, settings, [], eve);
          return { warmBeforeMidnight: Boolean(peekPlannerExpectationMap(data, settings, 7, true)), buildsBefore: builds };
        }, { habitRepeat, habitWalk, settings: projSettings, eve: projEve });
        assert(s1.warmBeforeMidnight && s1.buildsBefore === 1);

        const s2 = await page.evaluate(({ habitRepeat, habitWalk, settings, midnight }) => {
          try {
            window.testClock = midnight;
            const data = normalize([habitRepeat, habitWalk]);
            const stale = peekPlannerExpectationMap(data, settings, 7, true);
            const missed = collectDroppedItems(data, settings, [], midnight);
            const buildsNoRebuild = window.__buildCount();
            const fresh = computePlannerExpectationMap(data, settings, 7, true);
            return {
              staleMemoSurvived: Boolean(stale), missedIsArray: Array.isArray(missed), buildsNoRebuild,
              buildsAfterExplicit: window.__buildCount(), freshHasNewToday: Boolean(fresh[todayIso()]),
              memoWarmAgain: Boolean(peekPlannerExpectationMap(data, settings, 7, true))
            };
          } finally { if (window.__origBuildWeekAgenda) buildWeekAgenda = window.__origBuildWeekAgenda; }
        }, { habitRepeat, habitWalk, settings: projSettings, midnight: projMidnight });
        assert.equal(s2.staleMemoSurvived, false);
        assert.equal(s2.buildsNoRebuild, 1);
        assert.ok(s2.missedIsArray && s2.buildsAfterExplicit === 2 && s2.freshHasNewToday && s2.memoWarmAgain);
        assert.deepEqual(page.__errors, []);
        await page.close();
        console.log('  ok: midnight memo invalidation verified');
      }
    }

    // ── Section 4: Mid-solve staleness (deferred worker stub) ─────────
    console.log('\n=== [4/5] Off-main projection staleness (mid-solve data change) ===');
    {
      const page = await newMobilePage(browser);
      await freezeClock(page, projNow);
      await installDeferredWorkerStub(page);
      await page.goto(BASE, { waitUntil: 'load' });
      // An empty Home may never need a planner worker. Start the stub explicitly.
      await page.evaluate(() => { ensureAgendaPlannerWorker(); });
      await page.waitForFunction(() => typeof ensurePlannerProjectionAsync === 'function' && Boolean(globalThis.__projectionHarness));
      const r = await page.evaluate(async ({ habitRepeat, habitWalk, settings, now }) => {
        window.testClock = now;
        const tick = ms => new Promise(res => setTimeout(res, ms));
        const harness = globalThis.__projectionHarness;
        for (let i = 0; i < 6 && harness.pending() > 0; i += 1) {
          while (harness.pending() > 0) harness.release();
          await tick(20);
        }
        _expectationMapMemo = null; _projectionAsync = null; _projectionChainDepth = 0; _projectionWanted = false;
        localStorage.removeItem(TODAY_SUGGESTED_KEY);
        const data1 = normalize([habitRepeat, habitWalk]);
        const data2 = normalize([habitRepeat]);
        localStorage.setItem('tings_v2', JSON.stringify(data1));
        sortSettings = loadSortSettings();
        const fp1 = missedPlannerFingerprint(data1, settings);
        const postsBefore = harness.posts;
        const p1 = ensurePlannerProjectionAsync(data1, settings, fp1, []);
        localStorage.setItem('tings_v2', JSON.stringify(data2));
        const pendingAfterKick = harness.pending();
        harness.release();
        const staleOutcome = await p1;
        const pendingAfterChain = harness.pending();
        harness.release();
        await tick(30);
        const fresh = peekPlannerExpectationMap(load(), settings, 7, true);
        const today = todayIso();
        const todayHids = fresh && fresh[today] ? fresh[today].hids : null;
        const snap = JSON.parse(localStorage.getItem(TODAY_SUGGESTED_KEY) || 'null');
        return {
          pendingAfterKick, staleOutcome, pendingAfterChain,
          memoWarm: Boolean(fresh),
          memoHasWalk: Boolean(todayHids && todayHids.includes('walk-1')),
          memoHasRepeat: Boolean(todayHids && todayHids.includes('repeat-1')),
          recordedToday: snap?.expectations?.[today]?.hids || null,
          posts: harness.posts - postsBefore,
          fingerprintMoved: missedPlannerFingerprint(load(), settings) !== fp1
        };
      }, { habitRepeat, habitWalk, settings: projSettings, now: projNow });
      assert(r.fingerprintMoved && r.pendingAfterKick === 1 && r.staleOutcome === null && r.pendingAfterChain === 1 && r.posts === 2);
      assert(r.memoWarm && r.memoHasRepeat && !r.memoHasWalk);
      assert(!(r.recordedToday || []).includes('walk-1') && (r.recordedToday || []).includes('repeat-1'));
      assert.deepEqual(page.__errors, []);
      await page.close();
      console.log('  ok: mid-solve staleness discards stale projection & re-solves once');
    }

    // ── Section 5: Failing worker bounded 3 retries + sync fallback ───
    console.log('\n=== [5/5] Off-main projection worker failure recovery ===');
    {
      const page = await newMobilePage(browser);
      await freezeClock(page, projNow, { data: [habitRead, habitWalk], appSettings: projSettings });
      await installFailingWorkerStub(page);
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof render === 'function' && typeof buildWeekAgenda === 'function');
      const boot = await page.evaluate(() => ({ greedyErrors: window.__plannerGreedyErrors, pill: Boolean(document.querySelector('.dropped-pill')) }));
      assert.equal(boot.greedyErrors, 0);
      await page.evaluate(() => {
        let syncBuilds = 0;
        const orig = buildWeekAgenda;
        buildWeekAgenda = (...a) => { syncBuilds += 1; return orig(...a); };
        window.__syncBuilds = () => syncBuilds;
        render({ __optimizedWeek: buildWeekAgenda(load(), sortSettings, 7) });
      });
      await page.waitForSelector('.dropped-pill', { timeout: 15000 });
      const state = await page.evaluate(() => ({
        pill: (document.querySelector('.dropped-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
        greedyErrors: window.__plannerGreedyErrors,
        failures: _projectionDeferFailures,
        pending: plannerProjectionPending(),
        wanted: _projectionWanted
      }));
      assert.equal(state.pill, '1 missed');
      assert.equal(state.greedyErrors, 3);
      assert.equal(state.failures, 3);
      assert(!state.pending && !state.wanted);

      const recovered = await page.evaluate(() => {
        const data = load();
        data.find(h => h.hid === 'walk-1').durationMinutes = 35;
        localStorage.setItem('tings_v2', JSON.stringify(data));
        render({ __optimizedWeek: buildWeekAgenda(load(), sortSettings, 7) });
        return {
          pill: (document.querySelector('.dropped-pill')?.textContent || '').replace(/\s+/g, ' ').trim(),
          greedyErrors: window.__plannerGreedyErrors,
          syncBuilds: window.__syncBuilds(),
          pending: plannerProjectionPending()
        };
      });
      assert(recovered.syncBuilds >= 1 && recovered.greedyErrors === state.greedyErrors && recovered.pill === '1 missed' && !recovered.pending);
      await page.waitForTimeout(250);
      const later = await page.evaluate(() => ({
        greedyErrors: window.__plannerGreedyErrors,
        pill: (document.querySelector('.dropped-pill')?.textContent || '').replace(/\s+/g, ' ').trim()
      }));
      assert.equal(later.greedyErrors, state.greedyErrors);
      assert.equal(later.pill, '1 missed');
      assert.deepEqual(page.__errors, []);
      await page.close();
      console.log('  ok: worker failure bounded retries & synchronous fallback verified');
    }

    console.log('\nPASS — missed projection and notification policy verified');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
