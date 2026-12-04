// Consolidated Movable Deferral & Reservation Steering test suite:
//   1. Plan-by / movable deferral vs daily recurring breakables (16 cases, GLPK & Fast)
//   2. Non-overlap evening-gap placement, directional early/delay independence,
//      strict-due repair, loose order link & critical-miss audit (10 cases, GLPK & Fast)
//   3. Steered outside-fit deduplication guard (3 cases, GLPK & Fast)
//   4. P0 preferred-morning-gone-with-open-evening guard (4 cases, GLPK & Fast)
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/movable-deferral-test.js
const {
  chromium, BASE, atTime, baseHabit: base,
  openEveningSettings, windowedSettings,
  glpkAvailable, runPlannerPair, minutesOnDay, placedAnywhere
} = require('./helpers/planner-test-helpers');

let pass = 0, fail = 0;
function assert(cond, msg) {
  if (cond) { pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));
    await page.goto(BASE, { waitUntil: 'networkidle' });

    const glpkOk = await glpkAvailable(page);
    const runBoth = (data, settings, now) => runPlannerPair(page, data, settings, now);
    const errandCountOnDay = (res, offset, names) => {
      const d = (res && res.days && res.days[offset]) || {};
      return names.reduce((n, nm) => n + (d[nm] > 0 ? 1 : 0), 0);
    };
    const weekTotal = (res, name) => ((res && res.days) || []).reduce((s, d) => s + (d[name] || 0), 0);
    const work = () => base({
      name: 'Work', type: 'keepup', target: 1, durationMinutes: 360,
      breakable: true, minChunkMinutes: 60, priority: 0,
      allowedTimeStart: 540, allowedTimeEnd: 1170
    });
    const scarceMovable = props => base(Object.assign({
      durationMinutes: 30, priority: 2, allowedTimeStart: 540, allowedTimeEnd: 1260
    }, props));

    // ════════════════════════════════════════════════════════════════════════
    // SECTION 1: Plan-by / movable deferral vs daily recurring breakables
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== [1/4] Plan-by / movable deferral vs daily breakables ===');

    console.log('\n[1.1] core deprioritization — Work protected, errands spread');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 60, priority: 1, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Oil Change', type: 'keepup', target: 30, durationMinutes: 120, priority: 2, planByDate: todayBase + 4 * 86400000 }),
        base({ name: 'Indian Grocery', type: 'keepup', target: 30, durationMinutes: 60, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const errands = ['Oil Change', 'Indian Grocery'];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h on busy tomorrow (got ${minutesOnDay(r, 1, 'Work')})`);
        assert(errandCountOnDay(r, 1, errands) <= 1, `${label}: at most one errand tomorrow (got ${errandCountOnDay(r, 1, errands)})`);
        for (const nm of errands) assert(placedAnywhere(r, nm) > 0, `${label}: ${nm} placed somewhere in the week`);
      }
    }

    console.log('\n[1.2] no over-defer — errands that fit still place ASAP');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 60, priority: 1, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Errand A', type: 'keepup', target: 30, durationMinutes: 60, priority: 2, planByDate: todayBase + 4 * 86400000 }),
        base({ name: 'Errand B', type: 'keepup', target: 30, durationMinutes: 60, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work still hits 6h`);
        assert(errandCountOnDay(r, 1, ['Errand A', 'Errand B']) === 2, `${label}: both errands place ASAP tomorrow`);
      }
    }

    console.log('\n[1.3] no alternative day — plan-by-tomorrow item still places');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Urgent', type: 'keepup', target: 30, durationMinutes: 120, priority: 2, planByDate: todayBase + 1 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Urgent') >= 120, `${label}: no-alternative Urgent places tomorrow`);
        assert(minutesOnDay(r, 1, 'Work') >= 359, `${label}: Work still reaches target with urgent item`);
      }
    }

    console.log('\n[1.4] several movables — Work protected, errands spread');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 60, priority: 1, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Errand A', type: 'keepup', target: 30, durationMinutes: 90, priority: 2, planByDate: todayBase + 5 * 86400000 }),
        base({ name: 'Errand B', type: 'keepup', target: 30, durationMinutes: 90, priority: 2, planByDate: todayBase + 5 * 86400000 }),
        base({ name: 'Errand C', type: 'keepup', target: 30, durationMinutes: 90, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const errands = ['Errand A', 'Errand B', 'Errand C'];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h`);
        assert(errandCountOnDay(r, 1, errands) <= 1, `${label}: at most one errand tomorrow`);
        for (const nm of errands) assert(placedAnywhere(r, nm) > 0, `${label}: ${nm} placed somewhere in week`);
      }
    }

    console.log('\n[1.5] scarce narrow habit survives breakable + errand');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Zuhr', type: 'keepup', target: 1, durationMinutes: 10, priority: 5, allowedTimeStart: 828, allowedTimeEnd: 838 }),
        base({ name: 'Errand', type: 'keepup', target: 30, durationMinutes: 60, priority: 2, planByDate: todayBase + 4 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Zuhr') >= 10, `${label}: narrow Zuhr placed`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work still hits 6h`);
        assert(placedAnywhere(r, 'Errand') > 0, `${label}: Errand placed somewhere`);
      }
    }

    console.log('\n[1.6] realistic footprint — prayers + Work + errands');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Morning', type: 'keepup', target: 1, durationMinutes: 10, priority: 5, allowedTimeStart: 560, allowedTimeEnd: 570 }),
        base({ name: 'Noon', type: 'keepup', target: 1, durationMinutes: 10, priority: 5, allowedTimeStart: 830, allowedTimeEnd: 840 }),
        base({ name: 'Eve', type: 'keepup', target: 1, durationMinutes: 10, priority: 5, allowedTimeStart: 1040, allowedTimeEnd: 1050 }),
        base({ name: 'Oil Change', type: 'keepup', target: 30, durationMinutes: 120, priority: 2, planByDate: todayBase + 4 * 86400000 }),
        base({ name: 'Indian Grocery', type: 'keepup', target: 30, durationMinutes: 120, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const errands = ['Oil Change', 'Indian Grocery'];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h`);
        assert(minutesOnDay(r, 1, 'Morning') + minutesOnDay(r, 1, 'Noon') + minutesOnDay(r, 1, 'Eve') >= 30, `${label}: all three daily prayers placed`);
        assert(errandCountOnDay(r, 1, errands) <= 1, `${label}: at most one errand tomorrow`);
        for (const nm of errands) assert(placedAnywhere(r, nm) > 0, `${label}: ${nm} placed somewhere`);
      }
    }

    console.log('\n[1.7] packed + higher priority — Crisis may take a Work chunk');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 1, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Crisis', type: 'keepup', target: 30, durationMinutes: 300, priority: 0, planByDate: todayBase + 1 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Crisis') >= 300, `${label}: packed higher-pri Crisis fully placed`);
        assert(minutesOnDay(r, 1, 'Work') <= 260, `${label}: Work yields to higher-pri Crisis`);
      }
    }

    console.log('\n[1.7c] packed + lower priority — Errand must not steal Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Errand', type: 'keepup', target: 30, durationMinutes: 300, priority: 3, planByDate: todayBase + 1 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work stays full vs lower-pri packed Errand`);
        assert(minutesOnDay(r, 1, 'Errand') <= 200, `${label}: lower-pri Errand does not steal Work`);
      }
    }

    console.log('\n[1.7b] can-wait — higher-priority Oil still defers for Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 1, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 120, priority: 2, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Oil Change', type: 'keepup', target: 30, durationMinutes: 120, priority: 0, planByDate: todayBase + 4 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h; can-wait Oil must not steal`);
        assert(minutesOnDay(r, 1, 'Oil Change') === 0, `${label}: higher-priority Oil defers off busy day`);
        assert(placedAnywhere(r, 'Oil Change') >= 120, `${label}: Oil still places later`);
      }
    }

    console.log('\n[1.7d] packed + equal priority — Peer must not steal Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Peer', type: 'keepup', target: 30, durationMinutes: 300, priority: 0, planByDate: todayBase + 1 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work stays full vs equal-pri packed Peer`);
        assert(minutesOnDay(r, 1, 'Peer') <= 200, `${label}: equal-pri Peer does not steal Work`);
      }
    }

    console.log('\n[1.7e] can-wait + equal priority — Peer still defers for Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 120, priority: 2, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Peer', type: 'keepup', target: 30, durationMinutes: 120, priority: 0, planByDate: todayBase + 4 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h; equal-pri can-wait Peer defers`);
        assert(minutesOnDay(r, 1, 'Peer') === 0, `${label}: equal-pri Peer defers off busy day`);
        assert(placedAnywhere(r, 'Peer') >= 120, `${label}: Peer still places later`);
      }
    }

    console.log('\n[1.8] maximum doability — everything placed, front-loaded');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 60, priority: 1, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Read', type: 'keepup', target: 30, durationMinutes: 60, priority: 2, planByDate: todayBase + 6 * 86400000 }),
        base({ name: 'Call', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 6 * 86400000 })
      ];
      const errands = ['Read', 'Call'];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(weekTotal(r, 'Read') >= 60, `${label}: Read fully placed`);
        assert(weekTotal(r, 'Call') >= 30, `${label}: Call fully placed`);
        assert(weekTotal(r, 'Work') >= 360 * 5, `${label}: Work gets full daily target on 5 days`);
        let firstErrandDay = -1;
        for (let o = 0; o < 7; o++) {
          if (errandCountOnDay(r, o, errands) > 0) { firstErrandDay = o; break; }
        }
        assert(firstErrandDay === 1, `${label}: errands front-load to earliest day (1; got ${firstErrandDay})`);
      }
    }

    console.log('\n[1.9] fragmentation — Work hours recovered, errands still placed');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Blood Test', type: 'task', durationMinutes: 90, priority: 1, eventTime: at(1, 10, 30), createdAt: now - 86400000 }),
        base({ name: 'Oil Change', type: 'keepup', target: 30, durationMinutes: 120, priority: 0, planByDate: todayBase + 4 * 86400000 }),
        base({ name: 'Indian Grocery', type: 'keepup', target: 30, durationMinutes: 90, priority: 3, planByDate: todayBase + 5 * 86400000 })
      ];
      const errands = ['Oil Change', 'Indian Grocery'];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h after hours repair`);
        for (const nm of errands) assert(placedAnywhere(r, nm) > 0, `${label}: ${nm} still placed somewhere`);
        assert(weekTotal(r, 'Work') + weekTotal(r, 'Oil Change') + weekTotal(r, 'Indian Grocery') >= 360 + 120 + 90, `${label}: week hours cover Work+errands`);
      }
    }

    console.log('\n[1.10] name-agnostic — Study (daily breakable) protected like Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Study', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 1, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 120, priority: 2, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Oil Change', type: 'keepup', target: 30, durationMinutes: 120, priority: 0, planByDate: todayBase + 4 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Study') >= 360, `${label}: Study hits 6h`);
        assert(minutesOnDay(r, 1, 'Oil Change') === 0, `${label}: can-wait Oil defers off Study's busy day`);
        assert(placedAnywhere(r, 'Oil Change') >= 120, `${label}: Oil still places later`);
      }
    }

    console.log('\n[1.11] one-shot task can-wait — defers for Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const at = (o, h, m) => (todayBase + o * 86400000) + h * 3600000 + m * 60000;
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 1, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Clinic', type: 'task', durationMinutes: 120, priority: 2, eventTime: at(1, 10, 0), createdAt: now - 86400000 }),
        base({ name: 'Deadline Task', type: 'task', durationMinutes: 120, priority: 0, dueDate: todayBase + 4 * 86400000, flexibilityDays: 4, hardDue: false, target: null, createdAt: now - 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work hits 6h vs can-wait task`);
        assert(minutesOnDay(r, 1, 'Deadline Task') === 0, `${label}: can-wait task defers off busy day`);
        assert(placedAnywhere(r, 'Deadline Task') >= 120, `${label}: task still places later`);
      }
    }

    console.log('\n[1.12] packed lower-pri spare-fit — places without shorting Work');
    {
      const now = atTime(19);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Errand', type: 'keepup', target: 30, durationMinutes: 90, priority: 3, planByDate: todayBase + 1 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 1, 'Work') >= 360, `${label}: Work stays full`);
        assert(minutesOnDay(r, 1, 'Errand') >= 90, `${label}: spare-fit Errand still places tomorrow`);
      }
    }

    // ════════════════════════════════════════════════════════════════════════
    // SECTION 2: Movable non-overlap evening gaps & directional early/delay
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== [2/4] Movable non-overlap evening gaps & directional policy ===');

    console.log('\n[2.10] early window and delay allowance are independent');
    {
      const policy = await page.evaluate(() => {
        const today = dayStart(Date.now());
        const due = {
          name: 'Directional task', type: 'task', target: null, dueDate: today,
          eventTime: null, earlyWindowDays: 7, delayAllowanceDays: 0, durationMinutes: 30, breakable: false
        };
        const allowed = { ...due, delayAllowanceDays: 2 };
        const strictCandidate = { h: due, i: 0, pinned: false };
        const allowedCandidate = { h: allowed, i: 1, pinned: false };
        return {
          early: habitEarlyWindowDays(due),
          strictDelay: habitDelayAllowanceDays(due),
          strictToday: mustPlaceOccurrenceByDay(strictCandidate, today),
          strictMovable: isMovableWeekCandidate(strictCandidate, today),
          allowedToday: mustPlaceOccurrenceByDay(allowedCandidate, today),
          allowedMovable: isMovableWeekCandidate(allowedCandidate, today),
          allowedLastDay: mustPlaceOccurrenceByDay(allowedCandidate, today + 2 * 86400000)
        };
      });
      assert(policy.early === 7 && policy.strictDelay === 0, `large early window grants no delay (${JSON.stringify(policy)})`);
      assert(policy.strictToday && !policy.strictMovable, 'zero delay makes due-today occurrence non-deferrable');
      assert(!policy.allowedToday && policy.allowedMovable && policy.allowedLastDay, 'explicit delay keeps it movable only until last allowed day');

      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const strict = base({
        name: 'Strict directional task', type: 'task', target: null, dueDate: todayBase,
        earlyWindowDays: 7, delayAllowanceDays: 0, durationMinutes: 30, priority: 2, createdAt: now - 86400000
      });
      const strictResult = await runBoth([work(), strict], openEveningSettings(), now);
      for (const [label, r] of [['glpk', strictResult.glpk], ['fast', strictResult.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(minutesOnDay(r, 0, 'Strict directional task') === 30, `${label}: early-only due task stays today`);
      }

      const mayDelay = base({
        name: 'Delay-permitted task', type: 'task', target: null, dueDate: todayBase,
        earlyWindowDays: 0, delayAllowanceDays: 2, durationMinutes: 30, priority: 2, createdAt: now - 86400000
      });
      const delayedResult = await runBoth([work(), mayDelay], windowedSettings(), now);
      for (const [label, r] of [['glpk', delayedResult.glpk], ['fast', delayedResult.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(minutesOnDay(r, 0, 'Delay-permitted task') === 0
          && (minutesOnDay(r, 1, 'Delay-permitted task') === 30 || minutesOnDay(r, 2, 'Delay-permitted task') === 30),
          `${label}: explicit delay permits later placement when today cannot spare it`);
      }

      const rhythmWork = base({
        name: 'Rhythm Work', type: 'keepup', target: 1, durationMinutes: 360,
        breakable: true, minChunkMinutes: 60, priority: 1, allowedTimeStart: 540, allowedTimeEnd: 1125
      });
      const strictRhythm = base({
        name: 'Strict sparse rhythm', type: 'keepup', target: 3,
        lastLog: todayBase - 3 * 86400000, logs: [todayBase - 3 * 86400000],
        earlyWindowDays: 7, delayAllowanceDays: 0, durationMinutes: 30, priority: 0, createdAt: now - 30 * 86400000
      });
      const strictRhythmResult = await runBoth([rhythmWork, strictRhythm], windowedSettings(), now);
      for (const [label, r] of [['glpk', strictRhythmResult.glpk], ['fast', strictRhythmResult.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(minutesOnDay(r, 0, 'Strict sparse rhythm') === 30, `${label}: zero-delay due P0 sparse rhythm is not deferred`);
      }

      const delayedRhythm = { ...strictRhythm, name: 'Delay-permitted sparse rhythm', delayAllowanceDays: 2 };
      const delayedRhythmResult = await runBoth([rhythmWork, delayedRhythm], windowedSettings(), now);
      for (const [label, r] of [['glpk', delayedRhythmResult.glpk], ['fast', delayedRhythmResult.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(minutesOnDay(r, 0, 'Delay-permitted sparse rhythm') === 0
          && (minutesOnDay(r, 1, 'Delay-permitted sparse rhythm') === 30 || minutesOnDay(r, 2, 'Delay-permitted sparse rhythm') === 30),
          `${label}: explicit delay alone lets P0 sparse rhythm wait`);
        assert(minutesOnDay(r, 0, 'Rhythm Work') >= 285, `${label}: permitted deferral does not displace today's P1 habit`);
      }
    }

    console.log('\n[2.9] strict due rhythm pulls forward into untouched gap');
    {
      const repaired = await page.evaluate(() => {
        const today = dayStart(Date.now());
        const now = today + 11 * 3600000;
        const RealDate = Date;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
        FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        try {
          const settings = {
            ...loadSortSettings(), blockedTimes: [], locations: [], travel: {},
            availabilityMinutes: Array(7).fill(600), availabilityOverrides: {}
          };
          settings.availabilityOverrides[dateKey(today)] = 600;
          settings.availabilityOverrides[dateKey(today + 3 * 86400000)] = 600;
          const data = normalize([{
            hid: 'strict-trash', name: 'Throw Trash', type: 'reduce', target: 3.5,
            flexibilityDays: 0, durationMinutes: 10, priority: 2,
            logs: [today - 4 * 86400000], lastLog: today - 4 * 86400000, scheduleLinks: []
          }]);
          const laterBase = today + 3 * 86400000;
          const makeState = dayBase => {
            const day = buildDayAgenda([], settings, dayBase, { now, weekMode: true });
            return createDayPlacementState(day, settings, { dayBase, weekday: new Date(dayBase).getDay(), weekMode: true });
          };
          const todayState = makeState(today);
          const laterState = makeState(laterBase);
          const candidate = { h: data[0], i: 0, pinned: false, priority: 2, urgency: 100, scarcity: null, eligible: new Set([today, laterBase]) };
          candidate.scarcity = scarcityScore(candidate, [todayState, laterState]);
          const fill = { h: data[0], i: 0, priority: 2, scarcity: candidate.scarcity };
          const laterFit = tryPlaceOnDay(laterState, fill, { settings, allowNetwork: false });
          if (!laterFit) return { error: 'control could not place later' };
          commitPlacement(laterState, fill, laterFit);
          syncDayAgendaItemsFromFills(laterState);
          const moved = pullStrictDueMovablesForward([candidate], [todayState, laterState], settings);
          const has = state => (state.fills || []).some(entry => entry.fill && entry.fill.i === 0);
          return { moved, today: has(todayState), later: has(laterState) };
        } finally { globalThis.Date = RealDate; }
      });
      assert(!repaired.error, `strict-due repair control builds (${repaired.error || 'ok'})`);
      assert(repaired.moved === 1 && repaired.today && !repaired.later, `strict due row moves into today's untouched gap (${JSON.stringify(repaired)})`);
    }

    console.log('\n[2.7] loose before-Dinner link uses clean evening gap today');
    {
      const now = atTime(14);
      const dinner = base({ hid: 'dinner', name: 'Dinner', type: 'keepup', target: 1, durationMinutes: 15, priority: 1, allowedTimeStart: 1275, allowedTimeEnd: 1320 });
      const cooking = base({
        hid: 'cooking', name: 'Cooking', type: 'keepup', target: 7, durationMinutes: 90, priority: 4,
        lastLog: now - 13 * 86400000, allowedTimeStart: 840, allowedTimeEnd: 1305,
        scheduleLinks: [{ anchorHid: 'dinner', direction: 'before', adjacency: 'sometime', requireSameDay: false }]
      });
      const res = await runBoth([work(), cooking, dinner], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: linked week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Cooking') >= 90, `${label}: overdue Cooking stays TODAY`);
        assert(minutesOnDay(r, 0, 'Dinner') >= 15, `${label}: Dinner stays TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work remains protected`);
      }
    }

    console.log('\n[2.1] plan-by movable places today in evening gap');
    {
      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const res = await runBoth([work(), base({ name: 'Throw Trash', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 5 * 86400000 })], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Throw Trash') >= 30, `${label}: Throw Trash placed TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work still gets its window today`);
      }
    }

    console.log('\n[2.2] one-shot task movable places today in evening gap');
    {
      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const res = await runBoth([work(), base({ name: 'Call Plumber', type: 'task', durationMinutes: 30, priority: 2, dueDate: todayBase + 5 * 86400000, flexibilityDays: 5, hardDue: false, target: null, createdAt: now - 86400000 })], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Call Plumber') >= 30, `${label}: Call Plumber placed TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work not shorted`);
      }
    }

    console.log('\n[2.3] higher-priority movable places today (priority-independent)');
    {
      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const res = await runBoth([work(), base({ name: 'Important', type: 'keepup', target: 30, durationMinutes: 45, priority: 1, planByDate: todayBase + 5 * 86400000 })], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Important') >= 45, `${label}: Important placed TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work not shorted by higher-pri movable`);
      }
    }

    console.log('\n[2.4] sparse weekly rhythm (overdue) places today in evening gap');
    {
      const now = atTime(14);
      const res = await runBoth([work(), base({ name: 'Laundry', type: 'keepup', target: 7, durationMinutes: 30, priority: 2, lastLog: null })], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Laundry') >= 30, `${label}: Laundry placed TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work not shorted`);
      }
    }

    console.log('\n[2.5] CONTROL no-evening — movable still defers');
    {
      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 360, breakable: true, minChunkMinutes: 60, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1125 }),
        base({ name: 'Throw Trash', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const res = await runBoth(data, windowedSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Throw Trash') === 0, `${label}: no evening -> Throw Trash NOT force-placed today`);
        assert(minutesOnDay(r, 0, 'Work') >= 285, `${label}: Work keeps its window`);
      }
    }

    console.log('\n[2.6] two movables both fit evening -> both place today');
    {
      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const data = [
        work(),
        base({ name: 'Throw Trash', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 5 * 86400000 }),
        base({ name: 'Water Plants', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 5 * 86400000 })
      ];
      const res = await runBoth(data, openEveningSettings(), now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Throw Trash') >= 30, `${label}: Throw Trash placed TODAY`);
        assert(minutesOnDay(r, 0, 'Water Plants') >= 30, `${label}: Water Plants placed TODAY`);
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work not shorted with two movables`);
      }
    }

    console.log('\n[2.8] short pre-successor gap places today; bad snapshot audits critical');
    {
      const now = atTime(16, 33);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const homeSettings = openEveningSettings({
        blockedTimes: [{ label: 'sleep', days: [], start: 0, end: 420 }, { label: 'night', days: [], start: 1320, end: 1440 }]
      });
      const data = [
        base({ hid: 'long-event', name: 'Committed afternoon', type: 'task', target: null, eventTime: todayBase + 420 * 60000, durationMinutes: 573, priority: 0 }),
        base({ hid: 'work', name: 'Work', type: 'keepup', target: 1, priority: 0, durationMinutes: 360, breakable: true, minChunkMinutes: 45, allowedTimeStart: 510, allowedTimeEnd: 1140, lastLog: todayBase + 510 * 60000, logs: [{ ts: todayBase + 510 * 60000, minutes: 309 }] }),
        base({ hid: 'exercise', name: 'Exercise', type: 'keepup', target: 1, priority: 1, durationMinutes: 45, allowedTimeStart: 1020, allowedTimeEnd: 1065, lastLog: todayBase - 86400000, logs: [todayBase - 86400000] }),
        base({ hid: 'shower', name: 'Shower', type: 'keepup', target: 1, priority: 1, durationMinutes: 5, allowedTimeStart: 1065, allowedTimeEnd: 1070, lastLog: todayBase - 86400000, logs: [todayBase - 86400000], scheduleLinks: [{ anchorHid: 'exercise', direction: 'after', adjacency: 'direct', requireSameDay: true }] }),
        base({ hid: 'trash', name: 'Throw Trash', type: 'reduce', target: 3.5, priority: 2, durationMinutes: 10, lastLog: todayBase - 4 * 86400000, logs: [todayBase - 4 * 86400000], scheduleLinks: [{ anchorHid: 'shower', direction: 'before', adjacency: 'sometime', requireSameDay: false }] })
      ];
      const res = await runBoth(data, homeSettings, now);
      for (const [label, r] of [['glpk', res.glpk], ['fast', res.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: linked short-gap week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Throw Trash') === 10, `${label}: Throw Trash uses today's pre-Shower sliver`);
        assert(minutesOnDay(r, 0, 'Work') === 51, `${label}: exact remaining Work deficit is preserved`);
        assert(minutesOnDay(r, 0, 'Exercise') === 45 && minutesOnDay(r, 0, 'Shower') === 5, `${label}: linked Exercise/Shower chain intact`);
      }

      const audit = await page.evaluate(({ data, settings, now, todayBase }) => {
        const RealDate = Date;
        function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(now); }
        FrozenDate.now = () => now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
        Object.setPrototypeOf(FrozenDate, RealDate); FrozenDate.prototype = RealDate.prototype;
        globalThis.Date = FrozenDate;
        try {
          const week = buildWeekAgenda(data, { ...settings, agendaOptimizer: false }, 7);
          const trashIndex = data.findIndex(h => h.hid === 'trash');
          const today = week.days[0];
          const trashRow = (today.timeline || []).find(row => row.kind === 'fill' && row.i === trashIndex);
          if (!trashRow) return { error: 'planner did not produce the control Trash row' };
          const minutes = Math.round((trashRow.end - trashRow.start) / 60000);
          today.timeline = today.timeline.filter(row => row !== trashRow);
          today.homeDisplayedTimeline = (today.homeDisplayedTimeline || today.timeline).filter(row => !(row.kind === 'fill' && row.i === trashIndex));
          today.agendaItems = (today.agendaItems || []).filter(item => item.i !== trashIndex);
          today.usedMinutes = Math.max(0, (today.usedMinutes || 0) - minutes);
          today.remainingMinutes = Math.max(0, (today.totalMinutes || 0) - today.usedMinutes);
          const tomorrow = week.days[1];
          if (!(tomorrow.timeline || []).some(row => row.kind === 'fill' && row.i === trashIndex)) {
            const start = tomorrow.dayBase + 420 * 60000;
            tomorrow.timeline = [...(tomorrow.timeline || []), { ...trashRow, start, end: start + 10 * 60000 }];
            tomorrow.homeDisplayedTimeline = tomorrow.timeline;
          }
          week.optimized = true;
          const report = buildDayCapacityScorecard(data, settings, todayBase, now, { weekMode: true, weekSnapshot: week });
          return {
            criticalMissCount: report.criticalMissCount,
            missedOpportunityCount: report.missedOpportunityCount,
            statuses: report.placementGaps.map(gap => gap.status),
            explanations: report.placementGaps.map(gap => gap.explanation),
            text: formatDayCapacityScorecardText(report, 'today agenda audit', 'synthetic bad snapshot')
          };
        } finally { globalThis.Date = RealDate; }
      }, { data, settings: homeSettings, now, todayBase });
      assert(!audit.error, `audit control builds (${audit.error || 'ok'})`);
      assert(audit.criticalMissCount > 0 && audit.missedOpportunityCount > 0 && audit.statuses.includes('critical-miss'),
        `audit promotes due elsewhere assignment to critical miss`);
      assert((audit.explanations || []).some(text => text.includes('without moving any committed row')) && audit.text.includes('CRITICAL MISS'),
        'audit explains why elsewhere assignment is a dominated placement');
    }

    // ════════════════════════════════════════════════════════════════════════
    // SECTION 3: Steered outside-fit deduplication
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== [3/4] Steered outside-fit no-duplicate guard ===');
    {
      const assertSingleOccurrence = (label, r, name) => {
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        const day0 = minutesOnDay(r, 0, name);
        assert(day0 === 30, `${label}: ${name} places TODAY exactly once (got ${day0}m)`);
        for (let offset = 0; offset < (r.days || []).length; offset += 1) {
          const day = r.days[offset];
          if ((day[name] || 0) > 30) assert(false, `${label}: ${name} at most one 30m occurrence per day (day ${offset}: ${day[name]}m)`);
        }
      };

      const now = atTime(14);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();

      console.log('\n[3.1] steered sparse rhythm places today exactly once & protects Work');
      const study = scarceMovable({ name: 'Study', type: 'keepup', target: 2.5, lastLog: now - 10 * 86400000 });
      const res1 = await runBoth([work(), study], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res1.glpk], ['fast', res1.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assertSingleOccurrence(label, r, 'Study');
        assert(minutesOnDay(r, 0, 'Work') >= 300, `${label}: Work still protected`);
      }

      console.log('\n[3.2] steered one-shot task places today exactly once');
      const errand = scarceMovable({ name: 'Errand', type: 'task', target: null, dueDate: todayBase + 5 * 86400000, flexibilityDays: 5, hardDue: false, createdAt: now - 86400000 });
      const res2 = await runBoth([work(), errand], openEveningSettings(), now);
      for (const [label, r] of [['glpk', res2.glpk], ['fast', res2.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assertSingleOccurrence(label, r, 'Errand');
      }
    }

    // ════════════════════════════════════════════════════════════════════════
    // SECTION 4: P0 preferred-morning-gone-with-open-evening guard
    // ════════════════════════════════════════════════════════════════════════
    console.log('\n=== [4/4] Preferred-window P0 movable with open evening guard ===');
    {
      const now = atTime(15, 48);
      const todayBase = (() => { const d = new Date(now); d.setHours(0, 0, 0, 0); return d.getTime(); })();
      const quran = () => base({
        name: 'Quran', type: 'keepup', target: 7, durationMinutes: 30, priority: 0,
        preferredTimeStart: 240, preferredTimeEnd: 540, flexibilityDays: 3, anywhereAllowed: true
      });

      console.log('\n[4.1] isolated preferred-morning P0 places today in evening');
      const r1 = await runBoth([quran()], openEveningSettings(), now);
      for (const [label, r] of [['glpk', r1.glpk], ['fast', r1.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Quran') >= 30, `${label}: Quran placed TODAY in evening`);
      }

      console.log('\n[4.2] preferred-morning P0 places today with breakable deficit met');
      const r2 = await runBoth([
        base({ name: 'Work', type: 'keepup', target: 1, durationMinutes: 30, breakable: true, minChunkMinutes: 30, priority: 0, allowedTimeStart: 540, allowedTimeEnd: 1170, logs: [todayBase] }),
        quran()
      ], openEveningSettings(), now);
      for (const [label, r] of [['glpk', r2.glpk], ['fast', r2.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Quran') >= 30, `${label}: Quran placed TODAY with no active reservation`);
      }

      console.log('\n[4.3] packed day with fixed-window prayers — preferred-morning P0 places in evening gap');
      const r3 = await runBoth([
        base({ name: 'Asr', type: 'keepup', target: 1, durationMinutes: 5, priority: 0, allowedTimeStart: 972, allowedTimeEnd: 1085 }),
        base({ name: 'Maghrib', type: 'keepup', target: 1, durationMinutes: 5, priority: 0, allowedTimeStart: 1201, allowedTimeEnd: 1260 }),
        base({ name: 'Isha', type: 'keepup', target: 1, durationMinutes: 10, priority: 0, allowedTimeStart: 1289, allowedTimeEnd: 1409 }),
        base({ name: 'Camera', type: 'keepup', target: 30, durationMinutes: 30, priority: 2, planByDate: todayBase + 5 * 86400000 }),
        quran()
      ], openEveningSettings(), now);
      for (const [label, r] of [['glpk', r3.glpk], ['fast', r3.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: week builds without error ${r.error || ''}`);
        assert(minutesOnDay(r, 0, 'Quran') >= 30, `${label}: Quran placed TODAY between fixed evening items`);
      }

      console.log('\n[4.4] CONTROL no-evening — builds cleanly');
      const r4 = await runBoth([quran()], windowedSettings(), now);
      for (const [label, r] of [['glpk', r4.glpk], ['fast', r4.fast]]) {
        if (label === 'glpk' && !glpkOk) continue;
        assert(!r.error, `${label}: control week builds without error ${r.error || ''}`);
      }
    }

    console.log('\n[clean] page errors');
    assert(pageErrors.length === 0, 'no pageerrors (got: ' + JSON.stringify(pageErrors) + ')');
    console.log('\n' + (fail ? `${fail} FAILURES` : `ALL ${pass} CHECKS PASSED`) + (glpkOk ? '' : ' (GLPK unavailable — glpk column skipped)'));
    process.exitCode = fail ? 1 : 0;
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e.stack || e.message); process.exit(1); });
