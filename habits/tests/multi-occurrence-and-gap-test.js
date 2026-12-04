// Consolidated Multi-Occurrence & Min-Gap test suite:
//   1. Min gap between same-habit sessions, across busy splits, overlapping buffers & linked habits (Fast & GLPK)
//   2. Multiple daily occurrences: sibling completion, cold opens, midnight rollover & missed-sheet UI (Fast & GLPK)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/multi-occurrence-and-gap-test.js
const assert = require('node:assert/strict');
const {
  chromium, BASE, FAST_ONLY, atTime, baseHabit, openEveningSettings, glpkAvailable
} = require('./helpers/planner-test-helpers');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    // ── Section 1: Min gap (from min-gap-test.js) ─────────────────────
    console.log('\n=== [1/2] Min gap between same-habit sessions & linked habits ===');
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', error => errors.push(String(error)));
      await page.goto(BASE, { waitUntil: 'load' });
      await page.waitForFunction(() => typeof buildWeekAgendaAsync === 'function');
      const glpkOk = await glpkAvailable(page);

      const runPair = (data, plannerSettings, now, numDays = 1) =>
        page.evaluate(async ({ data, plannerSettings, now, numDays, glpkOk }) => {
          const RealDate = Date;
          function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
          FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
          Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
          globalThis.Date = FrozenDate;
          const previousSettings = sortSettings;
          sortSettings = plannerSettings;
          const normalized = normalize(data);
          const summarize = week => (week.days || []).map(day => (day.timeline || [])
            .filter(row => row.kind === 'fill')
            .map(row => ({ hid: row.h.hid, name: row.h.name, start: row.start, end: row.end })));
          try {
            let glpk = null;
            if (glpkOk) {
              try { glpk = summarize(await buildWeekAgendaAsync(normalized, { ...plannerSettings, agendaOptimizer: true }, numDays)); }
              catch (error) { glpk = { error: String(error && error.message || error) }; }
            }
            let fast;
            try { fast = summarize(buildWeekAgenda(normalized, { ...plannerSettings, agendaOptimizer: false }, numDays)); }
            catch (error) { fast = { error: String(error && error.message || error) }; }
            return { glpk, fast };
          } finally { globalThis.Date = RealDate; sortSettings = previousSettings; }
        }, { data, plannerSettings, now, numDays, glpkOk });

      const now = atTime(8);
      const openDay = {
        preset: 'todayFirst', agendaOptimizer: true, focus: 'balanced', showWeekOnHome: true,
        availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440], availabilityOverrides: {},
        showScheduledTasksInAgenda: true, showDueTasksInAgenda: true,
        showPlannedItemsInAgenda: true, showDueHabitsInAgenda: true,
        locations: [], travel: {}, defaultTravelMode: 'walking', blockedTimes: []
      };

      const model = await page.evaluate(() => {
        const target = targetFromRhythmParts(15, 7);
        return {
          target, parts: rhythmParts(target),
          gap: clampMinGapMinutes(90), empty: clampMinGapMinutes(''),
          link: normalizeScheduleLink({ anchorHid: 'a', direction: 'after', adjacency: 'sometime', minGapMinutes: 45 }, 'b')
        };
      });
      assert(model.parts.times === 15 && model.parts.days === 7, '15x/7d round-trips through rhythmParts');
      assert(model.gap === 90 && model.empty === 0, 'min gap clamps empty to 0 and keeps 90');
      assert(model.link && model.link.minGapMinutes === 45, 'schedule links keep minGapMinutes');

      const nap = [baseHabit({
        hid: 'nap', name: 'Nap', type: 'keepup', target: 1 / 3,
        durationMinutes: 30, minGapMinutes: 90, priority: 0,
        allowedTimeStart: 8 * 60, allowedTimeEnd: 20 * 60,
        scheduleOptions: [
          { id: 'one', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' },
          { id: 'two', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' },
          { id: 'three', start: 8 * 60, end: 20 * 60, sameDayMode: 'separate' }
        ]
      })];
      const napResult = await runPair(nap, openDay, now, 1);
      const gapsOk = (days, hid, minMs, label) => {
        assert(!days.error, `${label}: ${days.error || 'ok'}`);
        const rows = (days[0] || []).filter(row => row.hid === hid).sort((a, b) => a.start - b.start);
        assert(rows.length >= 2, `${label} placed at least two sessions`);
        for (let i = 1; i < rows.length; i += 1) {
          assert(rows[i].start + 1000 >= rows[i - 1].end + minMs, `${label} sessions are at least ${minMs / 60000} min apart`);
        }
      };
      gapsOk(napResult.fast, 'nap', 90 * 60000, 'fast nap');
      if (glpkOk) gapsOk(napResult.glpk, 'nap', 90 * 60000, 'glpk nap');

      const splitDay = { ...openDay, blockedTimes: [{ label: 'pause', days: [], start: 8 * 60 + 30, end: 9 * 60 }] };
      const splitResult = await runPair(nap, splitDay, now, 1);
      gapsOk(splitResult.fast, 'nap', 90 * 60000, 'fast busy-split');
      if (glpkOk) gapsOk(splitResult.glpk, 'nap', 90 * 60000, 'glpk busy-split');

      const overlappingBuffers = [
        baseHabit({ hid: 'other', name: 'Other', priority: 0, target: 1, durationMinutes: 30, allowedTimeStart: 510, allowedTimeEnd: 540 }),
        baseHabit({
          hid: 'nap', name: 'Nap', priority: 1, target: 0.5, durationMinutes: 30,
          minGapMinutes: 90, preferredTimeStart: 555, allowedTimeStart: 480, allowedTimeEnd: 1200,
          scheduleOptions: [
            { id: 'later', start: 555, end: 585, sameDayMode: 'separate' },
            { id: 'earlier', start: 480, end: 510, sameDayMode: 'separate' }
          ]
        })
      ];
      const bufferResult = await runPair(overlappingBuffers, openDay, now, 1);
      for (const mode of glpkOk ? ['fast', 'glpk'] : ['fast']) {
        const days = bufferResult[mode];
        assert(!days.error, `${mode} overlapping buffers builds successfully`);
        const rows = days[0] || [];
        assert(rows.some(row => row.hid === 'other'), `${mode} preserves the intervening item`);
        assert.equal(rows.filter(row => row.hid === 'nap').length, 1, `${mode} rejects two narrow sessions separated by 45m`);
      }

      const linked = [
        baseHabit({ hid: 'med-a', name: 'Dose A', type: 'keepup', target: 1, durationMinutes: 15, priority: 0, allowedTimeStart: 8 * 60, allowedTimeEnd: 20 * 60 }),
        baseHabit({
          hid: 'med-b', name: 'Dose B', type: 'keepup', target: 1, durationMinutes: 15, priority: 0,
          allowedTimeStart: 8 * 60, allowedTimeEnd: 20 * 60,
          scheduleLinks: [{ anchorHid: 'med-a', direction: 'after', adjacency: 'sometime', minGapMinutes: 60 }]
        })
      ];
      const linkResult = await runPair(linked, openDay, now, 1);
      for (const mode of glpkOk ? ['fast', 'glpk'] : ['fast']) {
        const days = linkResult[mode];
        assert(!days.error, `${mode} link builds`);
        const a = (days[0] || []).find(row => row.hid === 'med-a');
        const b = (days[0] || []).find(row => row.hid === 'med-b');
        assert(Boolean(a && b), `${mode} placed both linked items`);
        assert(b.start + 1000 >= a.end + 60 * 60000, `${mode} successor waits 60 min`);
      }
      assert.deepEqual(errors, [], 'no page errors in min-gap section');
      await page.close();
      console.log('  ok: min-gap same-habit, busy-split, overlapping buffers & linked habits');
    }

    // ── Section 2: Multiple daily occurrences (from multiple-daily-occurrences-test.js) ──
    console.log('\n=== [2/2] Multiple daily occurrences, rollover & missed-sheet UI ===');
    {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      const now = new Date(2026, 9, 7, 8).getTime();
      await page.addInitScript(clock => {
        const RealDate = Date;
        window.testClock = clock;
        window.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : [window.testClock])); }
          static now() { return window.testClock; }
        };
        localStorage.setItem('tings_v2', '[]');
        localStorage.setItem('tings_coach_essentials_v2', 'done');
        localStorage.setItem('tings_coach_install_v2', 'done');
        localStorage.setItem('tings_app_settings_v2', JSON.stringify({ showWeekOnHome: false, agendaOptimizer: false }));
      }, now);
      await page.goto(BASE, { waitUntil: 'load' });
      const glpkOk = await glpkAvailable(page);
      if (!FAST_ONLY) assert(glpkOk, 'GLPK is available for parity checks');
      await page.evaluate(() => {
        buildWeekAgendaOffMain = async (data, settings, numDays, opts) => buildWeekAgenda(data, settings, numDays, opts);
      });
      const settings = openEveningSettings({
        blockedTimes: [{ label: 'night', days: [], start: 0, end: 420 }, { label: 'sleep', days: [], start: 1320, end: 1440 }],
        showWeekOnHome: true, agendaOptimizer: false, minimalMode: false
      });
      const habit = baseHabit({
        hid: 'repeat', name: 'Practice', target: 1 / 3, priority: 1,
        durationMinutes: 15, createdAt: now - 30 * 86400000,
        scheduleOptions: [
          { id: 'morning', weekdays: [], start: 540, end: 600, locationId: null, sameDayMode: 'alternative' },
          { id: 'afternoon', weekdays: [], start: 840, end: 900, locationId: null, sameDayMode: 'separate' },
          { id: 'evening', weekdays: [], start: 1080, end: 1140, locationId: null, sameDayMode: 'separate' }
        ]
      });

      for (const engine of glpkOk ? ['fast', 'glpk'] : ['fast']) {
        const result = await page.evaluate(async ({ habit, settings, now, engine }) => {
          window.testClock = now;
          localStorage.removeItem(TODAY_SUGGESTED_KEY);
          sortSettings = settings;
          const build = (data, count = 1) => engine === 'glpk'
            ? buildWeekAgendaAsync(data, { ...settings, agendaOptimizer: true }, count)
            : buildWeekAgenda(data, settings, count);
          const rows = week => week.days[0].timeline.filter(row => row.kind === 'fill');
          const data = normalize([habit]);
          const initial = await build(data);
          const initialRows = rows(initial);
          const after = async optionId => {
            const row = initialRows.find(row => row.scheduleOptionId === optionId);
            const h = {
              ...data[0],
              logs: [makeActualLog(now, { occurrenceKey: row.occurrenceKey, scheduleOptionId: optionId, scheduledDay: dateKey(now) })],
              lastLog: now
            };
            const fresh = rows(await build([h]));
            return {
              fresh: fresh.map(row => row.scheduleOptionId),
              cached: agendaRowsAfterCompletions(h, initialRows, now).map(row => row.scheduleOptionId),
              single: agendaRowsAfterCompletions(h, [initialRows.find(r => r.scheduleOptionId === 'evening')], now).length
            };
          };
          const flexible = normalize([{ ...habit, scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 1140 }]);
          const flexInitial = rows(await build(flexible));
          const first = flexInitial[0];
          const h = { ...flexible[0], logs: [makeActualLog(now, { occurrenceKey: first.occurrenceKey, scheduledDay: dateKey(now) })], lastLog: now };
          const flexFresh = rows(await build([h]));
          const last = flexInitial[flexInitial.length - 1];
          const late = { ...flexible[0], logs: [makeActualLog(now, { occurrenceKey: last.occurrenceKey, scheduledDay: dateKey(now) })], lastLog: now };
          const outOfOrder = rows(await build([late]));
          const ordinaryHabit = { ...flexible[0], logs: [now], lastLog: now };
          const ordinaryFresh = rows(await build([ordinaryHabit]));
          const ordinaryOptions = { ...data[0], logs: [now], lastLog: now };
          const coldOptions = rows(await build([ordinaryOptions]));
          const priorDay = dayStart(now) - 86400000;
          const catchup = { ...flexible[0], logs: [makeActualLog(now, { occurrenceKey: `repeat:${dateKey(priorDay)}:general`, scheduledDay: dateKey(priorDay) })], lastLog: now };
          const weekday = new Date(now).getDay();
          const sparse = normalize([{
            ...habit, target: 7 / 4,
            scheduleOptions: [
              { ...habit.scheduleOptions[0], weekdays: [weekday] },
              { ...habit.scheduleOptions[1], weekdays: [weekday] },
              { ...habit.scheduleOptions[0], id: 'tomorrow', weekdays: [(weekday + 1) % 7] },
              { ...habit.scheduleOptions[0], id: 'next', weekdays: [(weekday + 2) % 7] }
            ]
          }]);
          const sparseWeek = await build(sparse, 7);
          const sparseMorning = rows(sparseWeek).find(row => row.scheduleOptionId === 'morning');
          const sparseLogged = {
            ...sparse[0],
            logs: [makeActualLog(now, { occurrenceKey: sparseMorning.occurrenceKey, scheduleOptionId: 'morning', scheduledDay: dateKey(now) })],
            lastLog: now
          };
          const sparseFresh = await build([sparseLogged], 7);
          const quotaDone = {
            ...data[0], target: 0.5,
            logs: initialRows.slice(0, 2).map(row => makeActualLog(now, {
              occurrenceKey: row.occurrenceKey, scheduleOptionId: row.scheduleOptionId, scheduledDay: dateKey(now)
            })),
            lastLog: now
          };
          return {
            optimized: initial.optimized, initial: initialRows.map(row => row.scheduleOptionId),
            morning: await after('morning'), afternoon: await after('afternoon'),
            flexible: {
              initial: flexInitial.length, fresh: flexFresh.length,
              visible: agendaRowsAfterCompletions(h, flexFresh, now).length,
              keys: flexFresh.map(row => row.occurrenceKey), done: completedToday(h),
              outOfOrder: outOfOrder.map(row => row.occurrenceKey),
              expectedOrder: flexInitial.slice(0, -1).map(row => row.occurrenceKey),
              ordinary: agendaRowsAfterCompletions(ordinaryHabit, ordinaryFresh, now).length,
              coldOptions: agendaRowsAfterCompletions(ordinaryOptions, coldOptions, now).map(row => row.scheduleOptionId),
              catchup: rows(await build([catchup])).length
            },
            quotaDone: completedToday(quotaDone),
            sparse: {
              today: rows(sparseFresh).map(row => row.scheduleOptionId),
              total: sparseFresh.days.reduce((n, day) => n + day.timeline.filter(row => row.kind === 'fill').length, 0)
            }
          };
        }, { habit, settings, now, engine });
        if (engine === 'glpk') assert(result.optimized, 'exact planner produced a usable result');
        assert.deepEqual(result.initial, ['morning', 'afternoon', 'evening']);
        for (const [done, remaining] of [['morning', ['afternoon', 'evening']], ['afternoon', ['morning', 'evening']]]) {
          assert.deepEqual(result[done].cached, remaining, `${engine}: cached siblings survive ${done} completion`);
          assert.deepEqual(result[done].fresh, remaining, `${engine}: fresh siblings survive ${done} completion`);
          assert.equal(result[done].single, 1, `${engine}: single remaining keyed sibling survives`);
        }
        assert.equal(result.flexible.initial, 3, `${engine}: flexible 3x/day schedules three sessions`);
        assert.equal(result.flexible.fresh, 2, `${engine}: two flexible sessions remain after one log`);
        assert.equal(result.flexible.visible, 2, `${engine}: fresh flexible rows stay visible`);
        assert.equal(new Set(result.flexible.keys).size, 2);
        assert.equal(result.flexible.done, false);
        assert.deepEqual(result.flexible.outOfOrder, result.flexible.expectedOrder, `${engine}: completing last flexible session leaves earlier identities`);
        assert.equal(result.flexible.ordinary, 2, `${engine}: ordinary logging on cold open keeps two flexible sessions`);
        assert.deepEqual(result.flexible.coldOptions, ['afternoon', 'evening'], `${engine}: ordinary logging on cold open keeps named siblings`);
        assert.equal(result.flexible.catchup, 3, `${engine}: prior-day catch-up does not consume today's sessions`);
        assert.deepEqual(result.sparse.today, ['afternoon'], `${engine}: sparse quota keeps same-day sibling`);
        assert.equal(result.sparse.total, 3, `${engine}: logging one of four weekly sessions leaves three`);
        assert.equal(result.quotaDone, true, `${engine}: two requested sessions complete the day even with third optional window`);
        console.log(`  ok: ${engine} repeated-session planning and completion`);
      }

      const missed = await page.evaluate(({ habit, settings, now }) => {
        localStorage.removeItem(TODAY_SUGGESTED_KEY);
        window.testClock = now;
        sortSettings = settings;
        const data = normalize([habit]);
        localStorage.setItem('tings_v2', JSON.stringify(data));
        const initial = buildWeekAgenda(data, settings, 1);
        _homeRenderedWeek = initial;
        collectDroppedItems(data, settings, ['repeat']);
        const at = hour => { window.testClock = dayStart(now) + hour * 3600000; };
        const collect = () => {
          const current = load();
          _homeRenderedWeek = buildWeekAgenda(current, settings, 1);
          const ids = _homeRenderedWeek.days[0].timeline.some(row => row.kind === 'fill') ? ['repeat'] : [];
          return collectDroppedItems(current, settings, ids).map(row => row.scheduleOptionId);
        };
        at(11); const one = collect();
        at(16); const two = collect();
        const evening = initial.days[0].timeline.find(row => row.scheduleOptionId === 'evening');
        logTing(0, { occurrenceKey: evening.occurrenceKey, scheduleOptionId: 'evening', scheduledDay: dateKey(now) });
        const afterEvening = collect();
        const cold = () => { _homeRenderedWeek = null; return collectDroppedItems(load(), settings, []).map(row => row.scheduleOptionId); };
        const reopened = cold();
        const morning = initial.days[0].timeline.find(row => row.scheduleOptionId === 'morning');
        logTing(0, { occurrenceKey: morning.occurrenceKey, scheduleOptionId: 'morning', scheduledDay: dateKey(now) });
        const afterMorning = collect();
        const duplicate = logTing(0, { occurrenceKey: morning.occurrenceKey });
        executeUndo();
        const undone = collect();
        localStorage.setItem('tings_v2', JSON.stringify([{ ...data[0], logs: [now], lastLog: now }]));
        const ordinary = collect();
        return { one, two, afterEvening, reopened, afterMorning, duplicate, undone, ordinary };
      }, { habit, settings, now });
      assert.deepEqual(missed.one, ['morning']);
      assert.deepEqual(missed.two, ['morning', 'afternoon']);
      assert.deepEqual(missed.afterEvening, ['morning', 'afternoon']);
      assert.deepEqual(missed.reopened, ['morning', 'afternoon']);
      assert.deepEqual(missed.afterMorning, ['afternoon']);
      assert.equal(missed.duplicate, false);
      assert.deepEqual(missed.undone, ['morning', 'afternoon']);
      assert.deepEqual(missed.ordinary, ['afternoon']);

      for (const flexible of [false, true]) {
        const rollover = await page.evaluate(({ habit, settings, now, flexible }) => {
          window.testClock = dayStart(now) + 16 * 3600000;
          sortSettings = settings;
          const data = normalize([{ ...habit, ...(flexible ? { scheduleOptions: [], allowedTimeStart: 540, allowedTimeEnd: 1140 } : {}) }]);
          localStorage.setItem('tings_v2', JSON.stringify(data));
          localStorage.removeItem(TODAY_SUGGESTED_KEY);
          _homeRenderedWeek = buildWeekAgenda(data, settings, 1, { fullToday: true });
          collectDroppedItems(data, settings, []);
          const yesterday = dateKey(now);
          const priorRows = loadTodaySuggested().expectations[yesterday].occurrences.length;
          const priorSnapshot = localStorage.getItem(TODAY_SUGGESTED_KEY);
          const collect = () => {
            _homeRenderedWeek = buildWeekAgenda(data, settings, 1);
            return collectDroppedItems(data, settings, ['repeat']).map(row => ({ day: row.expectedDay, option: row.scheduleOptionId }));
          };
          window.testClock = dayStart(now) + 86400000 + 82 * 60000;
          const early = collect();
          localStorage.setItem(TODAY_SUGGESTED_KEY, priorSnapshot);
          _homeRenderedWeek = null;
          const cold = collectDroppedItems(data, settings, []);
          const header = document.createElement('div');
          attachDroppedIndicator(header, document.getElementById('list'), []);
          const earlyPill = Boolean(header.querySelector('.dropped-pill'));
          const savedPriorRows = loadTodaySuggested().expectations[yesterday].occurrences.length;
          window.testClock = dayStart(Date.now()) + 16 * 3600000;
          const afternoon = collect();
          const legacy = loadTodaySuggested();
          legacy.expectations[yesterday].occurrences = [];
          localStorage.setItem(TODAY_SUGGESTED_KEY, JSON.stringify(legacy));
          const legacyAfternoon = collect();
          return { early, cold: cold.length, earlyPill, priorRows, savedPriorRows, afternoon, legacyAfternoon, today: todayIso() };
        }, { habit, settings, now, flexible });
        const kind = flexible ? 'flexible' : 'separate-window';
        assert(rollover.priorRows > 0, `${kind}: yesterday's session expectations saved`);
        assert.deepEqual(rollover.early, [], `${kind}: yesterday's sessions excluded at 1:22am`);
        assert.equal(rollover.cold, 0, `${kind}: reopening after midnight does not restore yesterday's misses`);
        assert.equal(rollover.earlyPill, false, `${kind}: no missed pill before today's windows open`);
        assert.equal(rollover.savedPriorRows, rollover.priorRows, `${kind}: prior expectations remain available as history`);
        assert(rollover.afternoon.every(row => row.day === rollover.today), `${kind}: later misses belong to today only`);
        assert.deepEqual(rollover.legacyAfternoon, rollover.afternoon, `${kind}: legacy snapshots exclude yesterday`);
        if (!flexible) assert.deepEqual(rollover.afternoon.map(row => row.option), ['morning', 'afternoon']);
      }

      await page.evaluate(({ habit, settings, now }) => {
        window.testClock = dayStart(now) + 16 * 3600000;
        buildWeekAgendaOffMain = async (data, settings, numDays, mode, opts) => (opts && opts.greedy)
          ? buildWeekAgenda(data, settings, numDays, { fullToday: true, fastGraph: false, skipDropAnnotation: true })
          : buildWeekAgenda(data, settings, numDays, opts);
        sortSettings = settings;
        localStorage.setItem('tings_v2', JSON.stringify(normalize([habit])));
        localStorage.removeItem(TODAY_SUGGESTED_KEY);
        render({ __optimizedWeek: buildWeekAgenda(load(), settings, 1) });
      }, { habit, settings, now });
      assert.equal(await page.locator('.dropped-pill').textContent(), '2 missed');
      await page.locator('.dropped-pill').click();
      await page.locator('#slipped-sheet.open .dropped-item').first().waitFor();
      assert.equal(await page.locator('#slipped-sheet .dropped-item').count(), 2);
      await page.locator('#slipped-sheet .dropped-log').first().click();
      assert.equal(await page.locator('#slipped-sheet .dropped-item').count(), 1, 'one missed sibling remains in open sheet');
      const ui = await page.evaluate(() => ({
        missed: collectDroppedItems(load(), sortSettings, ['repeat']).map(row => row.scheduleOptionId),
        log: normalizeLogs(load()[0].logs).find(log => !isPlanLog(log)),
        active: agendaRowsAfterCompletions(load()[0], _homeRenderedWeek.days[0].timeline.filter(row => row.kind === 'fill'), Date.now()).map(row => row.scheduleOptionId)
      }));
      assert.deepEqual(ui.missed, ['afternoon']);
      assert.equal(ui.log.scheduleOptionId, 'morning');
      assert.deepEqual(ui.active, ['evening']);
      await page.evaluate(() => closeSheet('slipped-sheet'));
      await page.locator('.swipe-row[data-schedule-option-id="evening"] .pulse-btn').first().click();
      await page.waitForFunction(() => normalizeLogs(load()[0].logs).filter(log => !isPlanLog(log)).length === 2);
      const afterCard = await page.evaluate(() => ({
        missed: collectDroppedItems(load(), sortSettings, []).map(row => row.scheduleOptionId),
        logged: normalizeLogs(load()[0].logs).map(log => log.scheduleOptionId)
      }));
      assert.deepEqual(afterCard.logged, ['morning', 'evening']);
      assert.deepEqual(afterCard.missed, ['afternoon']);
      await page.evaluate(({ habit, settings, now }) => {
        window.testClock = now;
        sortSettings = { ...settings, showWeekOnHome: false };
        localStorage.setItem('tings_v2', JSON.stringify(normalize([habit])));
        localStorage.removeItem(TODAY_SUGGESTED_KEY);
        render({ __optimizerFallback: true });
      }, { habit, settings, now });
      assert.equal(await page.locator(`.swipe-row[data-occurrence-key][data-day-base="${new Date(now).setHours(0, 0, 0, 0)}"]`).count(), 3);
      assert.deepEqual(errors, []);
      await page.close();
      console.log('  ok: multiple daily occurrences, midnight rollover & missed-sheet UI');
    }

    console.log('\nPASS — multi-occurrence and min-gap verified');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exit(1); });
