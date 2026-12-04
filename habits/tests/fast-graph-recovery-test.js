// Consolidated Fast Graph Recovery test suite:
//   1. Atomic linked recovery (due-day movement, chain recovery, rollback, both engines)
//   2. Split-rhythm replay & overdue gap recovery (both engines)
//   3. Short-fragment reclamation (local blockers, shared clock score, protections, pairs)
//   4. Last-day due pair & Saturday plan fallback
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/fast-graph-recovery-test.js
const assert = require('assert');
const {
  chromium, BASE, baseHabit, openEveningSettings, plannerSettings, runPlannerPair, glpkAvailable
} = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ timezoneId: 'America/New_York', serviceWorkers: 'block' });
    const page = await context.newPage();
    await page.goto(BASE);
    await page.waitForFunction(() => typeof buildWeekAgenda === 'function'
      && typeof reclaimDueWindowFromShortFragment === 'function'
      && typeof compareWeekClaimPriority === 'function');

    const glpkOk = await glpkAvailable(page);
    const resetPage = () => page.evaluate(() => {
      localStorage.clear();
      if (typeof clearDoingNow === 'function') clearDoingNow();
      if (typeof endPlannerSolveCaches === 'function') endPlannerSolveCaches();
      if (typeof loadSortSettings === 'function') sortSettings = loadSortSettings();
    });

    // ── Section 1: Linked recovery (from fast-linked-recovery-test.js) ──
    console.log('\n[1/4] Fast linked recovery');
    await resetPage();
    {
      const result = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new Date(2026, 9, 3, 16, 28).getTime();
        globalThis.Date = class extends RealDate {
          constructor(...a) { super(...(a.length ? a : [now])); }
          static now() { return now; }
        };
        const day = dayStart(now);
        try {
          const make = ({ end = 1439, planned = false, closedWindow = false, strictCadence = false } = {}) => {
            const data = normalize([
              {
                ...base, hid: 'activity', name: 'Activity', target: 3, logs: [day - 3 * 86400000], priority: 1,
                durationMinutes: 45, preferredTimeStart: 1020, preferredTimeEnd: 1380
              },
              {
                ...base, hid: 'recovery', name: 'Recovery', target: 2.5, logs: [day - 86400000], priority: 2,
                durationMinutes: 5, earlyWindowDays: 3, delayAllowanceDays: strictCadence ? 0 : 1,
                scheduleLinks: [{ anchorHid: 'activity', direction: 'after', adjacency: 'direct', requireSameDay: true }]
              },
              {
                ...base, hid: 'neighbor', name: 'Neighbor', target: 1, logs: [day - 86400000], priority: 2,
                durationMinutes: 60, allowedTimeStart: 988, allowedTimeEnd: 1100
              }
            ]);
            const cfg = {
              ...settings,
              blockedTimes: [{ label: 'morning', days: [], start: 0, end: 988 }, { label: 'night', days: [], start: end, end: 1440 }]
            };
            const candidates = data.map((h, i) => ({
              h, i, priority: h.priority, urgency: 100, pinned: planned && i === 0,
              pinnedDay: planned && i === 0 ? day + 86400000 : null,
              eligible: new Set([day, day + 86400000, day + 3 * 86400000])
            }));
            if (closedWindow) { data[1].allowedTimeStart = 0; data[1].allowedTimeEnd = 30; }
            save(data); saveSortSettings(cfg); Object.assign(sortSettings, cfg); beginPlannerSolveCaches(data);
            const states = [day, day + 86400000, day + 3 * 86400000].map(dayBase => createDayPlacementState(
              buildDayAgenda(data, cfg, dayBase, { weekMode: true, now }), cfg, { dayBase, now, weekMode: true }
            ));
            const put = (state, c) => {
              const fill = { h: c.h, i: c.i, priority: c.priority };
              const fit = tryPlaceOnDay(state, fill, { settings: cfg, allowNetwork: false });
              if (!fit) throw new Error('fixture placement failed');
              commitPlacement(state, fill, fit); syncDayAgendaItemsFromFills(state);
            };
            put(states[0], candidates[2]); put(states[1], candidates[0]);
            if (!closedWindow) put(states[1], candidates[1]);
            if (!closedWindow) { put(states[2], candidates[0]); put(states[2], candidates[1]); }
            const before = states.map(s => JSON.stringify(s.fills));
            const neighbor = states[0].fills.map(e => [e.fill.i, e.fit.placeStart, e.fit.placeEnd]);
            const budget = { remaining: 0, linkRemaining: 96, linkAccepted: 0 };
            const moved = pullStrictDueMovablesForward(candidates, states, cfg, budget);
            const rows = states.map(s => s.fills.map(e => ({ hid: e.fill.h.hid, start: e.fit.placeStart, end: e.fit.placeEnd })));
            const unchanged = states.every((s, i) => JSON.stringify(s.fills) === before[i]);
            const frozen = neighbor.every(([i, start, end]) => states[0].fills.some(e => e.fill.i === i && e.fit.placeStart === start && e.fit.placeEnd === end));
            endPlannerSolveCaches();
            return {
              moved, rows, unchanged, frozen, probes: 96 - budget.linkRemaining,
              paired: rows[0].some(a => a.hid === 'activity' && rows[0].some(b => b.hid === 'recovery' && b.start === a.end))
            };
          };
          return { normal: make(), strictCadence: make({ strictCadence: true }), tight: make({ end: 1097 }), planned: make({ planned: true }), closedWindow: make({ closedWindow: true }) };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); }
      }, { base: baseHabit({}), settings: openEveningSettings() });
      assert(result.normal.paired, 'due sparse occurrence and required partner move to today together');
      assert.strictEqual(result.normal.moved, 1);
      assert(result.normal.frozen, 'unrelated committed clocks are preserved');
      assert(!result.normal.rows[1].some(r => ['activity', 'recovery'].includes(r.hid)), 'old pair is removed atomically');
      assert(result.normal.rows[2].some(r => r.hid === 'activity') && result.normal.rows[2].some(r => r.hid === 'recovery'), 'subsequent cadence pair survives');
      assert(result.strictCadence.unchanged, 'moving the first pair cannot push the next fractional occurrence beyond its delay');
      assert(result.tight.unchanged, 'too-short day rolls back both dates');
      assert(result.planned.unchanged, 'explicit future plan stays on its date');
      assert(result.closedWindow.unchanged, 'closed partner window cannot produce a half pair');
      for (const item of Object.values(result)) assert(item.probes <= 96, 'coupled recovery obeys its shared budget');

      const chain = await page.evaluate(({ base, settings }) => {
        const RealDate = Date;
        const now = new Date(2026, 9, 6, 10, 34).getTime();
        const ms = 86400000;
        globalThis.Date = class extends RealDate {
          constructor(...a) { super(...(a.length ? a : [now])); }
          static now() { return now; }
        };
        const day = dayStart(now);
        try {
          const make = ({
            reverse = false, daily = false, end = 1399, planned = false, closedWindow = false,
            protectLater = false, linkedExtra = false, missingExtraPartner = false, strictDelay = false
          } = {}) => {
            const data = normalize([
              {
                ...base, hid: 'activity', name: 'Activity', type: 'reduce', target: daily ? 1 : 3,
                delayAllowanceDays: strictDelay ? 0 : 1, logs: [day - (daily ? 1 : 3) * ms],
                priority: 1, durationMinutes: 45, preferredTimeStart: 1020, preferredTimeEnd: 1380,
                scheduleLinks: reverse ? [{ anchorHid: 'recovery', direction: 'before', adjacency: 'direct', requireSameDay: true }] : []
              },
              {
                ...base, hid: 'recovery', name: 'Recovery', target: daily ? 1 : 2.5, logs: [day - ms],
                earlyWindowDays: 3, delayAllowanceDays: 3, priority: 2, durationMinutes: 5,
                scheduleLinks: reverse ? [] : [{ anchorHid: 'activity', direction: 'after', adjacency: 'direct', requireSameDay: true }]
              },
              {
                ...base, hid: 'finish', name: 'Finish', target: 7, logs: [day - 7 * ms], priority: 4, durationMinutes: 10,
                scheduleLinks: [{ anchorHid: 'recovery', direction: 'after', adjacency: 'direct', requireSameDay: false }]
              },
              {
                ...base, hid: 'work', name: 'Work', target: 1, logs: [day - ms], priority: 0, durationMinutes: 360,
                breakable: true, minChunkMinutes: 45, allowedTimeStart: 510, allowedTimeEnd: 1200
              },
              ...(protectLater ? [{
                ...base, hid: 'source-obligation', name: 'Source obligation', target: 1,
                logs: [day - ms], durationMinutes: 10,
                scheduleLinks: [{ anchorHid: 'recovery', direction: 'after', adjacency: 'sometime', requireSameDay: true }]
              }] : []),
              ...(linkedExtra ? [{
                ...base, hid: 'extra-partner', name: 'Extra partner', type: 'reduce', target: 3,
                logs: [day - 3 * ms], durationMinutes: 10
              }] : [])
            ]);
            if (linkedExtra) data[1].scheduleLinks.push({ anchorHid: 'extra-partner', direction: 'before', adjacency: 'sometime', requireSameDay: true });
            const cfg = { ...settings, blockedTimes: [{ label: 'night', days: [], start: end, end: 1440 }] };
            save(data); saveSortSettings(cfg); Object.assign(sortSettings, cfg); beginPlannerSolveCaches(data);
            const states = [day, day + ms, day + 4 * ms, ...(linkedExtra ? [day + 5 * ms] : [])].map(dayBase => createDayPlacementState(
              buildDayAgenda(data, cfg, dayBase, { weekMode: true, now }), cfg, { dayBase, now, weekMode: true }
            ));
            const candidates = data.map((h, i) => ({
              h, i, priority: h.priority, urgency: 100, pinned: planned && i === 2,
              pinnedDay: planned && i === 2 ? day : null, eligible: new Set(states.map(s => s.dayBase))
            }));
            const put = (state, i, start) => {
              const fill = { h: data[i], i, priority: data[i].priority };
              const slots = state.slots;
              if (start != null) {
                state.slots = slots.map(s => ({ ...s, start: Math.max(s.start, state.dayBase + start * 60000) }))
                  .filter(s => s.end > s.start);
              }
              const fit = tryPlaceOnDay(state, fill, { settings: cfg, allowNetwork: false, earliestFromAnchor: true });
              state.slots = slots;
              if (!fit) throw new Error('chain fixture placement failed');
              commitPlacement(state, fill, fit); syncDayAgendaItemsFromFills(state);
            };
            put(states[0], 2, 635); put(states[0], 3, 645);
            for (const state of states.slice(1, 3)) { put(state, 0); put(state, 1); }
            if (linkedExtra) {
              put(states[3], 1); if (!missingExtraPartner) put(states[3], 4);
              candidates[4].eligible = new Set([day + 5 * ms]);
            }
            if (protectLater) {
              for (const state of states.slice(1)) put(state, 4);
              candidates[4].eligible = new Set([day + ms, day + 4 * ms]);
            }
            if (closedWindow) { data[1].allowedTimeStart = 0; data[1].allowedTimeEnd = 30; }
            const before = states.map(s => JSON.stringify(s.fills));
            const work = states[0].fills.find(e => e.fill.i === 3);
            const diagnostics = improveFastGraphTodayChoices(candidates, states, cfg, { maxProbes: 96 });
            const unchanged = states.every((s, i) => JSON.stringify(s.fills) === before[i]);
            const rows = states.map(s => finalizePlacementRows(s).filter(r => r.kind === 'fill')
              .map(r => ({ hid: r.h.hid, start: r.start, end: r.end })));
            const a = rows[0].find(r => r.hid === 'activity');
            const b = rows[0].find(r => r.hid === 'recovery');
            const c = rows[0].find(r => r.hid === 'finish');
            return {
              diagnostics, rows, paired: Boolean(a && b && c && a.end === b.start && b.end === c.start),
              unchanged,
              workFrozen: rows[0].some(r => r.hid === 'work' && r.start === work.fit.placeStart && r.end === work.fit.placeEnd),
              violations: states.map(s => [...persistentLinkViolationsForState(s)])
            };
          };
          return {
            normal: make(), strictDelay: make({ strictDelay: true }), reverse: make({ reverse: true }),
            daily: make({ daily: true }), tight: make({ end: 1040 }), planned: make({ planned: true }),
            closedWindow: make({ closedWindow: true }), protectLater: make({ protectLater: true }),
            linkedExtra: make({ linkedExtra: true }), missingExtraPartner: make({ linkedExtra: true, missingExtraPartner: true })
          };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); }
      }, { base: baseHabit({}), settings: openEveningSettings() });
      for (const mode of ['normal', 'reverse', 'daily', 'linkedExtra']) {
        const r = chain[mode];
        assert(r.paired, mode + ' recovers the entire chain despite an early claimed successor');
        assert(r.workFrozen, mode + ' retains all daily Work and its clocks');
        assert(r.rows[2].some(row => row.hid === 'activity') && r.rows[2].some(row => row.hid === 'recovery'),
          mode + ' retains the later cadence cycle');
        assert(r.violations.every(v => !v.length), mode + ' preserves every persistent link');
      }
      assert(!chain.normal.rows[1].some(r => ['activity', 'recovery'].includes(r.hid)),
        'sparse recovery transfers rather than duplicates the source pair');
      assert(chain.daily.rows[1].some(r => r.hid === 'activity') && chain.daily.rows[1].some(r => r.hid === 'recovery'),
        'daily recovery adds today without stealing tomorrow\'s obligations');
      assert(chain.linkedExtra.rows[3].some(r => r.hid === 'recovery') && chain.linkedExtra.rows[3].some(r => r.hid === 'extra-partner'),
        'existing must-do rep beside a reduce partner survives despite a shorter-than-rhythm gap');
      for (const mode of ['tight', 'planned', 'closedWindow', 'protectLater', 'missingExtraPartner', 'strictDelay']) {
        assert(chain[mode].unchanged, mode + ' rolls back both dates atomically');
      }
      for (const r of Object.values(chain)) assert(r.diagnostics.probes <= 96, 'chain recovery shares the capped budget');

      const now = Date.parse('2026-10-06T10:34:00-04:00');
      const day = now - 634 * 60000;
      const ms = 86400000;
      const data = [
        baseHabit({
          hid: 'activity', name: 'Activity', type: 'reduce', target: 3, delayAllowanceDays: 1,
          preferredWeekdays: [3], logs: [day - 3 * ms], priority: 1, durationMinutes: 45,
          preferredTimeStart: 1020, preferredTimeEnd: 1380
        }),
        baseHabit({
          hid: 'recovery', name: 'Recovery', target: 2.5, earlyWindowDays: 3, delayAllowanceDays: 3,
          logs: [day - 3 * ms], priority: 2, durationMinutes: 5,
          scheduleLinks: [{ anchorHid: 'activity', direction: 'after', adjacency: 'direct', requireSameDay: true }]
        }),
        baseHabit({
          hid: 'finish', name: 'Finish', target: 7, logs: [day - 7 * ms], priority: 4, durationMinutes: 10,
          scheduleLinks: [{ anchorHid: 'recovery', direction: 'after', adjacency: 'direct', requireSameDay: false }]
        }),
        baseHabit({
          hid: 'work', name: 'Work', target: 1, logs: [day - ms], priority: 0, durationMinutes: 360,
          breakable: true, minChunkMinutes: 45, allowedTimeStart: 510, allowedTimeEnd: 1200
        })
      ];
      const cfg = openEveningSettings({ blockedTimes: [{ label: 'night', days: [], start: 1399, end: 1440 }] });
      await page.evaluate(({ data, cfg }) => { save(normalize(data)); saveSortSettings(cfg); Object.assign(sortSettings, cfg); }, { data, cfg });
      const pair = await runPlannerPair(page, data, cfg, now);
      for (const [mode, r] of Object.entries(pair)) {
        if (!r || (mode === 'glpk' && !glpkOk)) continue;
        if (mode === 'glpk') assert(r.optimized, 'reference is a real GLPK incumbent');
        assert.deepStrictEqual(r.days[0], { Work: 360, Activity: 45, Recovery: 5, Finish: 10 }, mode + ' fits the complete chain today');
      }
      console.log('  ok: linked recovery, cadence preservation, frozen neighbors, atomic rollback & plans');
    }

    // ── Section 2: Split-rhythm replay (from fast-split-replay-test.js) ──
    console.log('\n[2/4] Fast split-rhythm replay');
    await resetPage();
    {
      const now = Date.parse('2026-10-20T07:41:00-04:00');
      const day = now - 461 * 60000;
      const ms = 86400000;
      const data = [
        baseHabit({
          hid: 'review', name: 'Weekly review', target: 7, logs: [day - 8 * ms],
          durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780, priority: 2
        }),
        baseHabit({
          hid: 'work', name: 'Daily work', target: 1, logs: [day - ms], priority: 0,
          durationMinutes: 360, breakable: true, minChunkMinutes: 45,
          allowedTimeStart: 520, allowedTimeEnd: 910
        }),
        baseHabit({
          hid: 'midday', name: 'Midday break', target: 1, logs: [day - ms], priority: 1,
          durationMinutes: 30, allowedTimeStart: 780, allowedTimeEnd: 810
        }),
        baseHabit({
          hid: 'morning', name: 'Morning break', target: 1, logs: [day - ms], priority: 1,
          durationMinutes: 10, allowedTimeStart: 510, allowedTimeEnd: 520
        })
      ];
      const settings = plannerSettings([
        { label: 'morning', days: [], start: 0, end: 480 },
        { label: 'night', days: [], start: 1080, end: 1440 }
      ]);
      const result = await page.evaluate(({ data, settings, now }) => {
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        try {
          data = normalize(data); save(data); saveSortSettings(settings); sortSettings = settings;
          beginPlannerSolveCaches(data);
          const day = dayStart(now);
          const make = () => {
            const states = [day, day + 86400000].map(dayBase => createDayPlacementState(
              buildDayAgenda(data, settings, dayBase, { weekMode: true, now }),
              settings, { dayBase, now, weekMode: true }
            ));
            const candidates = data.map((h, i) => ({
              h, i, priority: h.priority, urgency: 130, eligible: new Set(states.map(s => s.dayBase))
            }));
            for (const state of states) {
              for (const i of [2, 3]) {
                const fill = { h: data[i], i, priority: data[i].priority };
                commitPlacement(state, fill, tryPlaceOnDay(state, fill, { settings, allowNetwork: false }));
              }
              placeBreakableSessions(state, { h: data[1], i: 1, priority: 0 }, { settings, allowNetwork: false });
            }
            const fill = { h: data[0], i: 0, priority: 2 };
            commitPlacement(states[1], fill, tryPlaceOnDay(states[1], fill, { settings, allowNetwork: false }));
            states.forEach(syncDayAgendaItemsFromFills);
            return { states, candidates, fill };
          };
          const { states, candidates, fill } = make();
          const chunks = states.map(s => s.fills.filter(e => e.fill.i === 1).length);
          const before = JSON.stringify(states[1]);
          const replay = rebuildDayFromFills(states[1], states[1].fills.map(e => e.fill), candidates, { settings, allowNetwork: false });
          const replayIsolated = JSON.stringify(states[1]) === before;
          const direct = tryPlaceOnDay(states[0], fill, { settings, allowNetwork: false });
          const budget = { remaining: 0, searches: 0, accepted: 0 };
          const moved = pullStrictDueMovablesForward(candidates, states, settings, budget);
          const rows = states.map(s => s.fills.filter(e => e.fill.i === 0)
            .map(e => [(e.fit.placeStart - s.dayBase) / 60000, (e.fit.placeEnd - s.dayBase) / 60000]));
          const minutes = states.map(s => placedBreakableMinutes(s, 1));
          const again = pullStrictDueMovablesForward(candidates, states, settings, budget);
          const tight = make();
          tight.states[0].startClock = day + 481 * 60000;
          const tightBefore = tight.states.map(s => JSON.stringify(s));
          const rejected = pullStrictDueMovablesForward(tight.candidates, tight.states, settings, budget);
          return {
            chunks, replayOk: !!replay, replayIsolated,
            replayMinutes: replay && placedBreakableMinutes(replay, 1), direct: !!direct,
            moved, rows, minutes, again, searches: budget.searches, rejected,
            tightUnchanged: tight.states.every((s, i) => JSON.stringify(s) === tightBefore[i])
          };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); }
      }, { data, settings, now });
      assert(result.chunks.every(n => n === 2), 'fixture splits both daily allocations into two chunks');
      assert(result.replayOk, 'replaying multiple chunks of one rhythm must not reject a feasible day');
      assert(result.replayIsolated, 'speculative replay leaves its incumbent unchanged');
      assert.strictEqual(result.replayMinutes, 360, 'replay spends the daily budget only once');
      assert(result.direct, 'today has a feasible untouched gap');
      assert.strictEqual(result.moved, 1, 'recover the overdue occurrence from the split-work day');
      assert.deepStrictEqual(result.rows, [[[480, 510]], []], 'move once into 8:00-8:30; remove tomorrow\'s copy');
      assert.deepStrictEqual(result.minutes, [360, 360], 'retain all daily work on both dates');
      assert.strictEqual(result.again, 0, 'recovery is idempotent');
      assert.strictEqual(result.searches, 0, 'direct-gap recovery needs no graph search');
      assert.strictEqual(result.rejected, 0, 'a 29-minute gap cannot hold 30 minutes');
      assert(result.tightUnchanged, 'failed recovery leaves both dates intact');

      for (const minute of [31, 36, 41]) {
        const pair = await runPlannerPair(page, data, settings, day + (420 + minute) * 60000, 3);
        for (const [mode, r] of Object.entries(pair)) {
          if (!r || (mode === 'glpk' && !glpkOk)) continue;
          assert(!r.error, mode + ': ' + r.error);
          if (mode === 'glpk') assert(r.optimized, 'comparison uses a real GLPK incumbent');
          assert.strictEqual(r.days[0]['Weekly review'], 30, mode + ' fits the due occurrence at 7:' + minute);
          for (const d of r.days) assert.strictEqual(d['Daily work'], 360, mode + ' retains daily work');
        }
      }
      console.log('  ok: split-rhythm replay, overdue gap recovery, isolation, rollback & both engines');
    }

    // ── Section 3: Short-fragment reclamation (from fast-short-fragment-test.js) ──
    console.log('\n[3/4] Short-fragment reclamation');
    await resetPage();
    {
      const now = Date.parse('2026-10-20T07:50:00-04:00');
      const day = now - 470 * 60000;
      const ms = 86400000;
      const habits = start => [
        baseHabit({ hid: 'dose', name: 'Morning dose', target: 1, logs: [day - ms], durationMinutes: 10, priority: 2 }),
        baseHabit({ hid: 'stretch', name: 'Short stretch', target: 3, logs: [day - 4 * ms], durationMinutes: 5, priority: 2 }),
        baseHabit({ hid: 'meal', name: 'Breakfast', target: 1, logs: [day - ms], priority: 2, durationMinutes: 10, allowedTimeStart: start, allowedTimeEnd: 630 }),
        baseHabit({ hid: 'work', name: 'Daily work', target: 1, logs: [day - ms], priority: 0, durationMinutes: 360, breakable: true, minChunkMinutes: 45, allowedTimeStart: 510, allowedTimeEnd: 1200 }),
        baseHabit({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * ms], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780, priority: 2 })
      ];
      const openHabits = habits(510);
      const tightHabits = habits(509);
      const row = props => baseHabit(Object.assign({ priority: 2, logs: [day - 86400000] }, props));
      const sameWindowHabits = [
        row({ hid: 'stretch', name: 'Short stretch', target: 3, logs: [day - 4 * 86400000], durationMinutes: 5 }),
        row({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 480, allowedTimeEnd: 720 })
      ];
      const pairHabits = [
        row({ hid: 'dose', name: 'Morning dose', target: 1, durationMinutes: 10 }),
        row({ hid: 'stretch-a', name: 'First stretch', target: 7, durationMinutes: 5 }),
        row({ hid: 'stretch-b', name: 'Second stretch', target: 7, durationMinutes: 5 }),
        row({ hid: 'meal', name: 'Breakfast', target: 1, durationMinutes: 10, allowedTimeStart: 510, allowedTimeEnd: 630 }),
        row({ hid: 'work', name: 'Daily work', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 45, priority: 0, allowedTimeStart: 510, allowedTimeEnd: 1200 }),
        row({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780 })
      ];
      const unrelatedHabits = [
        row({ hid: 'dose', name: 'Morning dose', target: 1, durationMinutes: 10 }),
        row({ hid: 'stretch', name: 'Noon stretch', target: 7, durationMinutes: 5 }),
        row({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780 })
      ];
      const preferredHabits = [
        row({ hid: 'stretch', name: 'Preferred stretch', target: 3, durationMinutes: 20, preferredTimeStart: 480, preferredTimeEnd: 500 }),
        row({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780 })
      ];
      const settledHabits = [
        row({ hid: 'trash', name: 'Throw trash', target: 7, durationMinutes: 10 }),
        row({ hid: 'stretch', name: 'Shower', target: 7, durationMinutes: 5 }),
        row({ hid: 'meal', name: 'Breakfast', target: 1, durationMinutes: 10, allowedTimeStart: 510, allowedTimeEnd: 630 }),
        row({ hid: 'call', name: 'Weekly call', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780 })
      ];
      const scoreTrapHabits = [
        row({ hid: 'stretch-a', name: 'First overdue item', target: 3, logs: [day - 4 * 86400000], durationMinutes: 5 }),
        row({ hid: 'stretch-b', name: 'Second overdue item', target: 3, logs: [day - 4 * 86400000], durationMinutes: 5 }),
        row({ hid: 'call', name: 'Due item', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 510 })
      ];
      const localBlockerHabits = [
        row({ hid: 'blocker', name: 'Movable blocker', target: 7, durationMinutes: 10 }),
        ...[540, 600, 660].map((start, i) => row({ hid: `pocket-${i}`, name: `Fixed pocket ${i}`, target: 7, durationMinutes: 5, allowedTimeStart: start, allowedTimeEnd: start + 5 })),
        row({ hid: 'call', name: 'Due item', target: 7, logs: [day - 8 * 86400000], durationMinutes: 30, allowedTimeStart: 1305, allowedTimeEnd: 780 })
      ];
      const scoreTrapSettings = plannerSettings([
        { label: 'sleep', days: [], start: 0, end: 480 },
        { label: 'day', days: [], start: 510, end: 1200 },
        { label: 'night', days: [], start: 1380, end: 1440 }
      ]);
      const localBlockerSettings = plannerSettings([
        { start: 0, end: 480 }, { start: 510, end: 540 }, { start: 545, end: 600 },
        { start: 605, end: 660 }, { start: 665, end: 1305 }, { start: 1380, end: 1440 }
      ].map((window, i) => ({ ...window, label: `busy-${i}`, days: [] })));
      const preferredSettings = plannerSettings([
        { label: 'sleep', days: [], start: 0, end: 480 },
        { label: 'midday', days: [], start: 510, end: 1200 },
        { label: 'night', days: [], start: 1320, end: 1440 }
      ]);
      const settings = plannerSettings([
        { label: 'sleep', days: [], start: 0, end: 470 },
        { label: 'night', days: [], start: 1380, end: 1440 }
      ]);

      const result = await page.evaluate(({
        openHabits, tightHabits, sameWindowHabits, pairHabits, unrelatedHabits,
        preferredHabits, preferredSettings, settledHabits, scoreTrapHabits,
        scoreTrapSettings, localBlockerHabits, localBlockerSettings, settings, now
      }) => {
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        };
        const clock = (state, idx) => state.fills.filter(entry => entry.fill.i === idx).map(entry => [
          Math.round((entry.fit.placeStart - state.dayBase) / 60000),
          Math.round((entry.fit.placeEnd - state.dayBase) / 60000)
        ]);
        const build = (rows, opts = {}) => {
          const data = normalize(rows);
          save(data); saveSortSettings(settings); sortSettings = settings;
          beginPlannerSolveCaches(data);
          const dayBase = dayStart(now);
          const state = createDayPlacementState(
            buildDayAgenda(data, settings, dayBase, { weekMode: true, now }),
            settings, { dayBase, now, weekMode: true }
          );
          const eligibleDays = opts.eligibleDays || [dayBase];
          const candidates = data.map((h, i) => ({ h, i, priority: h.priority, urgency: weekUrgency(h), eligible: new Set(eligibleDays) }));
          const place = idx => {
            const fill = { h: data[idx], i: idx, priority: data[idx].priority };
            if (data[idx].breakable) { placeBreakableSessions(state, fill, { settings, allowNetwork: false }); return true; }
            const fit = tryPlaceOnDay(state, fill, { settings, allowNetwork: false });
            if (!fit) return false;
            commitPlacement(state, fill, fit);
            return true;
          };
          for (const idx of [0, 1, 2, 3, 4]) {
            if (!place(idx)) return { error: 'could not seed ' + data[idx].name };
          }
          syncDayAgendaItemsFromFills(state);
          const before = { call: clock(state, 4), stretch: clock(state, 1), dose: clock(state, 0), work: placedBreakableMinutes(state, 3) };
          const snapshot = JSON.stringify(state);
          const moved = reclaimDueWindowFromShortFragment(candidates, [state], settings);
          const again = reclaimDueWindowFromShortFragment(candidates, [state], settings);
          return {
            before, moved, again,
            call: clock(state, 4), stretch: clock(state, 1), dose: clock(state, 0),
            work: placedBreakableMinutes(state, 3),
            unchanged: moved === 0 ? JSON.stringify(state) === snapshot : true
          };
        };
        const commitAt = (state, data, idx, startMin, dur) => {
          const start = state.dayBase + startMin * 60000;
          commitPlacement(state, { h: data[idx], i: idx, priority: data[idx].priority }, {
            placeStart: start, placeEnd: start + dur * 60000, durMin: dur, travelMin: 0, locId: null, placeKey: idx, edge: null
          });
        };
        const scripted = (rows, clocks, useSettings = settings) => {
          const data = normalize(rows);
          save(data); saveSortSettings(useSettings); sortSettings = useSettings;
          beginPlannerSolveCaches(data);
          const dayBase = dayStart(now);
          const state = createDayPlacementState(
            buildDayAgenda(data, useSettings, dayBase, { weekMode: true, now }),
            useSettings, { dayBase, now, weekMode: true }
          );
          const candidates = data.map((h, i) => ({ h, i, priority: h.priority, urgency: weekUrgency(h), eligible: new Set([dayBase]) }));
          for (const [idx, startMin, dur] of clocks) commitAt(state, data, idx, startMin, dur);
          for (let i = 0; i < data.length; i += 1) {
            if (!data[i].breakable) continue;
            placeBreakableSessions(state, { h: data[i], i, priority: data[i].priority }, { settings: useSettings, allowNetwork: false });
          }
          syncDayAgendaItemsFromFills(state);
          const beforeCall = clock(state, rows.findIndex(h => h.hid === 'call'));
          const beforeStretch = clock(state, rows.findIndex(h => h.hid === 'stretch' || h.hid === 'stretch-a'));
          const snapshot = JSON.stringify(state);
          const beforeRows = state.fills.map(entry => [entry.fill.i, ...clock(state, entry.fill.i)[0]]);
          const moved = reclaimDueWindowFromShortFragment(candidates, [state], useSettings);
          const callIdx = data.findIndex(h => h.hid === 'call');
          const stretchIdx = data.findIndex(h => h.hid === 'stretch' || h.hid === 'stretch-a');
          const secondIdx = data.findIndex(h => h.hid === 'stretch-b');
          return {
            moved, beforeCall, beforeStretch, beforeRows,
            call: clock(state, callIdx), stretch: clock(state, stretchIdx),
            second: secondIdx < 0 ? [] : clock(state, secondIdx),
            rows: state.fills.map(entry => [entry.fill.i, ...clock(state, entry.fill.i)[0]]),
            dose: clock(state, data.findIndex(h => h.hid === 'dose')),
            work: placedBreakableMinutes(state, data.findIndex(h => h.hid === 'work')),
            unchanged: moved === 0 ? JSON.stringify(state) === snapshot : true
          };
        };
        try {
          const open = build(openHabits);
          const tight = build(tightHabits);
          const weekEligible = [0, 1, 2, 3, 4, 5, 6].map(offset => dayStart(now) + offset * 86400000);
          const protectedPriority = build(openHabits.map(h => h.hid === 'stretch' ? { ...h, priority: 0 } : h), { eligibleDays: weekEligible });
          const protectedDaily = build(openHabits.map(h => h.hid === 'stretch' ? { ...h, target: 1, logs: [dayStart(now) - 86400000] } : h));
          const linked = build(openHabits.map(h => h.hid === 'stretch' ? { ...h, scheduleLinks: [{ anchorHid: 'dose', direction: 'after', adjacency: 'direct', requireSameDay: true }] } : h));
          const sameWindow = scripted(sameWindowHabits, [[0, 480, 5], [1, 660, 30]]);
          const pair = scripted(pairHabits, [[0, 470, 10], [1, 480, 5], [2, 485, 5], [3, 510, 10], [5, 1305, 30]]);
          const unrelated = scripted(unrelatedHabits, [[0, 470, 10], [1, 720, 5], [2, 1305, 30]]);
          const preferred = scripted(preferredHabits, [[0, 480, 20], [1, 1305, 30]], preferredSettings);
          const settled = scripted(settledHabits, [[0, 465, 10], [1, 475, 5], [2, 510, 10], [3, 480, 30]]);
          const scoreTrap = scripted(scoreTrapHabits, [[0, 480, 5], [1, 485, 5], [2, 1305, 30]], scoreTrapSettings);
          const localBlocker = scripted(localBlockerHabits,
            [[0, 480, 10], [1, 540, 5], [2, 600, 5], [3, 660, 5], [4, 1305, 30]], localBlockerSettings);
          setDoingNow('stretch', now, dayStart(now));
          const doing = build(openHabits);
          clearDoingNow();
          const data = normalize(openHabits);
          save(data); saveSortSettings(settings); sortSettings = settings;
          const week = buildWeekAgenda(data, { ...settings, agendaOptimizer: false }, 7, { skipDropAnnotation: true });
          const call = data.findIndex(h => h.name === 'Weekly call');
          const stretch = data.findIndex(h => h.name === 'Short stretch');
          const work = data.findIndex(h => h.name === 'Daily work');
          const day0 = week.days[0];
          const at = idx => day0.timeline.filter(row => row.kind === 'fill' && row.i === idx).map(row => [
            Math.round((row.start - day0.dayBase) / 60000),
            Math.round((row.end - day0.dayBase) / 60000)
          ]);
          const workMinutes = day0.timeline.filter(row => row.kind === 'fill' && row.i === work)
            .reduce((sum, row) => sum + Math.round((row.end - row.start) / 60000), 0);
          return {
            open, tight, sameWindow, pair, unrelated, protectedPriority, protectedDaily,
            linked, preferred, settled, scoreTrap, localBlocker, doing,
            week: { call: at(call), stretch: at(stretch), workMinutes }
          };
        } finally { globalThis.Date = RealDate; endPlannerSolveCaches(); clearDoingNow(); }
      }, {
        openHabits, tightHabits, sameWindowHabits, pairHabits, unrelatedHabits,
        preferredHabits, preferredSettings, settledHabits, scoreTrapHabits,
        scoreTrapSettings, localBlockerHabits, localBlockerSettings, settings, now
      });

      assert(!result.open.error, result.open.error || 'open fixture seeded');
      assert.deepStrictEqual(result.open.before.call, [[1305, 1335]], 'the due call starts in the later segment');
      assert.deepStrictEqual(result.open.before.stretch, [[480, 485]], 'a five-minute row fragments 8:00');
      assert.strictEqual(result.open.moved, 1, 'move the due call into the earlier segment');
      assert.deepStrictEqual(result.open.call, [[480, 510]], 'the call takes 8:00-8:30');
      assert.strictEqual(result.open.stretch.length, 1, 'the short row stays on the same day');
      assert.notDeepStrictEqual(result.open.stretch, [[480, 485]], 'the short row leaves the fragmented slot');
      assert.deepStrictEqual(result.open.dose, [[470, 480]], 'the daily row keeps its clock');
      assert.strictEqual(result.open.work, 360, 'daily work minutes stay whole');
      assert.strictEqual(result.open.again, 0, 'the repair does not repeat');

      assert(!result.tight.error, result.tight.error || 'tight fixture seeded');
      assert.strictEqual(result.tight.moved, 0, 'a 29-minute opening cannot hold 30 minutes');
      assert(result.tight.unchanged, 'a rejected repair leaves the day untouched');
      assert.deepStrictEqual(result.tight.call, result.tight.before.call, 'the later segment stays when the earlier one is short');

      assert.deepStrictEqual(result.week.call, [[480, 510]], 'a full fast week uses the earlier segment');
      assert.strictEqual(result.week.stretch.length, 1, 'the short row is still planned today');
      assert.strictEqual(result.week.workMinutes, 360, 'the full week keeps daily work');

      assert.strictEqual(result.sameWindow.moved, 0, 'a later minute inside one segment is left alone');
      assert.deepStrictEqual(result.sameWindow.call, [[660, 690]], 'the due item keeps its place in that segment');
      assert.deepStrictEqual(result.sameWindow.stretch, [[480, 485]], 'the short row at the open stays put');
      assert(result.sameWindow.unchanged, 'an in-segment incumbent is not rewritten');

      assert.strictEqual(result.settled.moved, 0, 'a due item already in its early segment stays there');
      assert.deepStrictEqual(result.settled.call, [[480, 510]], '8:00-8:30 is not pulled over the rows in front of it');
      assert.deepStrictEqual(result.settled.stretch, [[475, 480]], 'the short row in front keeps its clock');
      assert(result.settled.unchanged, 'a settled early segment is not rewritten');

      assert(result.pair.moved >= 1, 'two short rows can open one due slot');
      assert.deepStrictEqual(result.pair.call, [[480, 510]], 'the pair frees 8:00-8:30');
      assert.strictEqual(result.pair.stretch.length, 1, 'the first short row stays today');
      assert.strictEqual(result.pair.second.length, 1, 'the second short row stays today');
      assert.deepStrictEqual(result.pair.dose, [[470, 480]], 'the daily row keeps its clock');
      assert.strictEqual(result.pair.work, 360, 'paired repair keeps daily work');

      assert(result.unrelated.moved >= 1, 'a free earlier start does not need a victim');
      assert.deepStrictEqual(result.unrelated.call, [[480, 510]], 'the due item takes the open start');
      assert.deepStrictEqual(result.unrelated.stretch, [[720, 725]], 'a noon row outside that start stays put');

      assert.strictEqual(result.protectedPriority.moved, 0, 'a higher-priority short row is not a fragment');
      assert.deepStrictEqual(result.protectedPriority.call, result.protectedPriority.before.call, 'the due item stays when the blocker outranks it');
      assert.deepStrictEqual(result.protectedPriority.stretch, [[480, 485]], 'the higher-priority row keeps its clock');

      assert.strictEqual(result.protectedDaily.moved, 0, 'a daily row is not a fragment');
      assert.deepStrictEqual(result.protectedDaily.call, result.protectedDaily.before.call, 'the due item stays behind a daily row');
      assert.deepStrictEqual(result.protectedDaily.stretch, [[480, 485]], 'the daily row keeps its clock');

      assert.strictEqual(result.linked.moved, 0, 'a present direct neighbor freezes the short row');
      assert.deepStrictEqual(result.linked.call, result.linked.before.call, 'the due item stays when the fragment is linked');
      assert.deepStrictEqual(result.linked.stretch, [[480, 485]], 'the linked row stays attached');

      assert.strictEqual(result.preferred.moved, 0, 'preference loss can outweigh an earlier due start');
      assert.deepStrictEqual(result.preferred.stretch, result.preferred.beforeStretch, 'the preferred short row keeps its clock');
      assert.deepStrictEqual(result.preferred.call, result.preferred.beforeCall, 'the due item stays when the swap is a worse score');
      assert(result.preferred.unchanged, 'a rejected preference swap leaves the day untouched');

      assert.strictEqual(result.scoreTrap.moved, 0, 'two equally urgent delayed rows cost more than the due row gains');
      assert(result.scoreTrap.unchanged, 'a score-worsening pair leaves every clock untouched');
      assert.deepStrictEqual(result.scoreTrap.rows, result.scoreTrap.beforeRows, 'no accepted swap worsens the shared clock score');

      assert.strictEqual(result.localBlocker.moved, 1, 'unrelated narrow pockets do not hide the useful blocker');
      assert.deepStrictEqual(result.localBlocker.call, [[480, 510]], 'the due row takes the local 8:00 slot');
      assert.deepStrictEqual(result.localBlocker.rows.filter(row => row[0] >= 1 && row[0] <= 3),
        result.localBlocker.beforeRows.filter(row => row[0] >= 1 && row[0] <= 3),
        'unrelated narrow pockets retain their clocks');

      assert.strictEqual(result.doing.moved, 0, 'an active row is not moved');
      assert.deepStrictEqual(result.doing.stretch, [[480, 485]], 'the active short row keeps its clock');
      assert.deepStrictEqual(result.doing.call, result.doing.before.call, 'the due item stays behind an active row');
      console.log('  ok: short-fragment repair, local blockers, shared clock score, protections & pairs');
    }

    // ── Section 4: Last-day due pair (from last-day-due-pair-test.js) ──
    console.log('\n[4/4] Last-day due pair & Saturday plan fallback');
    await resetPage();
    {
      const result = await page.evaluate(({ base }) => {
        const RealDate = Date;
        const now = new RealDate(2026, 8, 12, 11, 30, 0).getTime();
        class FrozenDate extends RealDate {
          constructor(...args) { super(...(args.length ? args : [now])); }
          static now() { return now; }
        }
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate);
        FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        try {
          const today = dayStart(now);
          const sunday = today + 86400000;
          const settings = {
            preset: 'todayFirst', showWeekOnHome: true, agendaOptimizer: false, focus: 'balanced',
            availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
            availabilityOverrides: {},
            showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
            showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
            defaultTravelMode: 'driving',
            blockedTimes: [
              { label: 'sleep', days: [], start: 0, end: 540 },
              { label: 'night', days: [], start: 1320, end: 1440 }
            ],
            locations: [
              { id: 'home', name: 'Home', lat: 42.331, lng: -83.046, isHome: true },
              { id: 'zoo', name: 'Zoo', lat: 42.328, lng: -83.096 },
              { id: 'beach', name: 'BeaverIsland', lat: 42.59, lng: -82.66 },
              { id: 'walmart', name: 'Walmart', lat: 42.33, lng: -83.05 },
              { id: 'wholefoods', name: 'WholeFoods', lat: 42.332, lng: -83.048 }
            ]
          };
          const mkTask = (hid, name, loc, dur, extra = {}) => Object.assign({}, base, {
            hid, name, type: 'task', target: null, durationMinutes: dur, priority: 2,
            dueDate: sunday, earlyWindowDays: 1, delayAllowanceDays: 0,
            locationIds: [loc], anywhereAllowed: false, createdAt: now - 10 * 86400000
          }, extra);
          const mkDaily = (hid, name, start, end, dur, priority = 0) => Object.assign({}, base, {
            hid, name, type: 'keepup', target: 1, durationMinutes: dur, priority,
            allowedTimeStart: start, allowedTimeEnd: end, lastLog: today - 86400000,
            createdAt: now - 10 * 86400000
          });
          const dailies = [
            mkDaily('zuhr', 'Zuhr', 792, 1053, 5, 0),
            mkDaily('asr', 'Asr', 1063, 1275, 5, 0),
            mkDaily('maghrib', 'Maghrib', 1271, 1310, 5, 0),
            mkDaily('isha', 'Isha', 1250, 1370, 10, 0),
            mkDaily('lunch', 'Lunch', 792, 912, 15, 1),
            mkDaily('dinner', 'Dinner', 1260, 1410, 15, 1)
          ];
          const errands = [
            mkTask('walmart', 'Namra jeans Walmart return', 'walmart', 15, { dueDate: today, earlyWindowDays: 0 }),
            mkTask('stool', 'Return Zahra stool', 'wholefoods', 10, { dueDate: today, earlyWindowDays: 0 })
          ];
          const zoo = mkTask('zoo', 'Visit Zoo', 'zoo', 240, { logs: [{ ts: today + 12 * 3600000, plan: true }] });
          const beach = mkTask('beach', 'Beaver island beach', 'beach', 240);
          const placedDays = (week, name) => (week.days || []).map((day, i) => {
            const hit = (day.timeline || []).some(row => row.kind === 'fill' && row.h.name === name);
            return hit ? i : null;
          }).filter(x => x != null);

          const week = buildWeekAgenda([zoo, beach, ...errands, ...dailies], settings, 7);
          const pin = plannerPinnedDayBase(zoo, settings, today);
          const monday = sunday + 86400000;
          const zooCand = { h: zoo, pinned: true, pinnedDay: pin, eligible: new Set([today, sunday]) };
          const beachCand = { h: beach, pinned: false, eligible: new Set([today, sunday]) };
          const zuhrCand = {
            h: dailies[0], pinned: false, priority: 0,
            eligible: new Set([0, 1, 2, 3, 4, 5, 6].map(offset => today + offset * 86400000))
          };
          const jumaCand = {
            h: Object.assign({}, dailies[0], { hid: 'juma', name: 'Juma', durationMinutes: 20 }),
            pinned: false, priority: 0, eligible: new Set([today + 6 * 86400000])
          };
          const blockedSettings = Object.assign({}, settings, { availabilityOverrides: { [dateKey(today)]: 45 } });
          const blockedWeek = buildWeekAgenda([zoo, beach, ...dailies], blockedSettings, 7);
          return {
            pinIso: pin && dateKey(pin),
            eligibleSat: weekFillEligibleOnDay(zoo, settings, today, 6, pin),
            eligibleSun: weekFillEligibleOnDay(zoo, settings, sunday, 0, pin),
            eligibleMon: weekFillEligibleOnDay(zoo, settings, monday, 1, pin),
            zooDays: placedDays(week, 'Visit Zoo'),
            beachDays: placedDays(week, 'Beaver island beach'),
            claimZooZuhr: compareWeekClaimPriority(zooCand, zuhrCand, [{ dayBase: today }, { dayBase: sunday }]),
            claimJumaZoo: compareWeekClaimPriority(jumaCand, zooCand, [{ dayBase: today + 6 * 86400000 }]),
            claimZooBeach: compareWeekClaimPriority(zooCand, beachCand, [{ dayBase: today }, { dayBase: sunday }]),
            blockedZooDays: placedDays(blockedWeek, 'Visit Zoo'),
            blockedBeachDays: placedDays(blockedWeek, 'Beaver island beach')
          };
        } finally { globalThis.Date = RealDate; }
      }, { base: baseHabit({}) });

      assert.strictEqual(result.pinIso, '2026-09-12', 'Zoo plan log locks Saturday');
      assert.strictEqual(result.eligibleSat, true, 'planned Saturday remains eligible');
      assert.strictEqual(result.eligibleSun, true, 'Sunday due date stays eligible after a Saturday plan');
      assert.strictEqual(result.eligibleMon, false, 'a Saturday plan does not reopen Monday after the Sunday due date');
      assert.deepStrictEqual(result.zooDays, [0], 'Fast places the planned Zoo on Saturday');
      assert.deepStrictEqual(result.beachDays, [1], 'Fast places the other last-day 4h visit on Sunday');
      assert.ok(result.claimZooZuhr < 0, 'planned/last-day Zoo packs before slack daily Zuhr');
      assert.ok(result.claimJumaZoo < 0, 'scarce Friday-only P0 still outranks the 4h visit');
      assert.ok(result.claimZooBeach < 0, 'planned Zoo outranks the unpinned last-day beach');
      assert.deepStrictEqual(result.blockedZooDays, [1], 'a Saturday plan that cannot fit still lands on the Sunday due date');
      assert.deepStrictEqual(result.blockedBeachDays, [], 'Sunday keeps the planned Zoo when Saturday has no 4h budget');
      console.log('  ok: last-day due pair, Zoo Saturday, beach Sunday, due-date fallback');
    }

    console.log('\nPASS — fast graph recovery verified');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
