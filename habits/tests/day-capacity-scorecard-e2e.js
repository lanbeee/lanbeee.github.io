/**
 * Hidden day-capacity scorecard: selected-day math, triple-tap trigger, and
 * responsive overlay layout.
 *
 * Run:
 *   python3 -m http.server 4181
 *   HABITS_URL=http://127.0.0.1:4181/ node tests/day-capacity-scorecard-e2e.js
 */

const { chromium } = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
const FAST_ONLY = process.env.HABITS_PLANNER_MODE === 'fast'
  || /[?&]planner=fast\b/.test(BASE);
// Forced-fast mode is URL-gated in data.js (agendaOptimizer coerced off). If the
// suite only sets HABITS_PLANNER_MODE=fast, still hit the page with ?planner=fast.
function withPlannerFast(url){
  if(!FAST_ONLY || /[?&]planner=fast\b/.test(url))return url;
  return url.includes('?') ? `${url}&planner=fast` : `${url.replace(/\/?$/,'/')}?planner=fast`;
}
const PAGE_URL = withPlannerFast(BASE);

function assert(condition,message){
  if(!condition)throw new Error(message);
}

function task(name,dueDate,priority = 1){
  return {
    name,type:'task',target:null,flexibilityDays:0,durationMinutes:60,
    breakable:false,minChunkMinutes:30,allowedTimeStart:null,allowedTimeEnd:null,
    preferredTimeStart:null,preferredTimeEnd:null,lastLog:null,logs:[],emoji:'',
    pinned:false,sample:false,snoozedUntil:null,topics:[],allowedWeekdays:[],
    allowedMonthDays:[],preferredWeekdays:[],preferredMonthDays:[],dueDate,
    eventTime:null,hardDue:false,markDone:true,createdAt:dueDate - 86400000,
    locationIds:[],priority
  };
}

(async()=>{
  const real = new Date();
  real.setHours(15,0,0,0);
  const clockTs = real.getTime();
  const todayBase = new Date(clockTs).setHours(0,0,0,0);
  const tomorrowBase = todayBase + 86400000;
  const data = [
    task('Today one',todayBase,0),
    task('Today two',todayBase,1),
    task('Today three',todayBase,2),
    task('Tomorrow one',tomorrowBase,0),
    task('Tomorrow two',tomorrowBase,1),
    task('Tomorrow three',tomorrowBase,2)
  ];
  const settings = {
    preset:'todayFirst',focus:'balanced',showWeekOnHome:true,
    availabilityMinutes:[1440,1440,1440,1440,1440,1440,1440],
    availabilityOverrides:(()=>{
      const key = d=>{
        const x = new Date(d); x.setHours(12,0,0,0);
        return `${x.getFullYear()}-${String(x.getMonth()+1).padStart(2,'0')}-${String(x.getDate()).padStart(2,'0')}`;
      };
      return { [key(todayBase)]:90, [key(tomorrowBase)]:90 };
    })(),
    blockedTimes:[
      {label:'sleep',days:[],start:0,end:420},
      {label:'work',days:[],start:540,end:1020},
      {label:'dinner',days:[],start:1080,end:1140}
    ],
    showScheduledTasksInAgenda:true,showDueTasksInAgenda:true,
    showPlannedItemsInAgenda:true,showDueHabitsInAgenda:true,
    showTaskDateOnCards:true,showPlansOnCards:true,showTimeWindowOnCards:true,
    agendaOptimizer:true,topics:[],locations:[],travel:{},defaultTravelMode:'driving'
  };

  const browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors = [];
  page.on('pageerror',error=>errors.push(`pageerror: ${error.message}`));
  page.on('console',message=>{ if(message.type() === 'error')errors.push(`console: ${message.text()}`); });
  await page.addInitScript(({clock, fastOnly})=>{
    if(navigator.serviceWorker){
      navigator.serviceWorker.register = ()=>Promise.resolve({update:()=>Promise.resolve()});
    }
    const RealDate = window.Date;
    function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(clock); }
    FrozenDate.now = ()=>clock;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    window.Date = FrozenDate;
    // Planner worker Date cannot be frozen via addInitScript. Late wall-clock
    // clips today's slots and the overlay gap audit reports no-fit instead of
    // budget-capped. Stub the worker so planning runs on the main thread under
    // the frozen clock (same pattern as breakable-continuous-e2e).
    try{
      if(typeof window.Worker !== 'function' || window.__tingsPlannerStubInstalled)return;
      window.__tingsPlannerStubInstalled = true;
      const RealWorker = window.Worker;
      window.Worker = class extends RealWorker {
        constructor(url, options){
          if(String(url).includes('agenda-planner-worker')){
            const listeners = { message:[], error:[] };
            const fake = {
              addEventListener(type, cb){ if(listeners[type])listeners[type].push(cb); },
              removeEventListener(type, cb){
                if(listeners[type])listeners[type] = listeners[type].filter(f => f !== cb);
              },
              terminate(){},
              postMessage(message){
                if(!message || typeof message !== 'object')return;
                const id = message.id;
                const fire = (type, data)=>{
                  for(const cb of [...(listeners[type] || [])]){
                    try{ cb({ data, type }); }catch(_){}
                  }
                };
                if(message.warm){
                  setTimeout(()=>fire('message',{ id, ready:true }),0);
                  return;
                }
                setTimeout(()=>{
                  let week = null;
                  let error = null;
                  try{
                    if(typeof buildWeekAgenda !== 'function'){
                      throw new Error('buildWeekAgenda unavailable on main thread');
                    }
                    const settings = { ...(message.settings || {}), agendaOptimizer:false };
                    week = buildWeekAgenda(message.data, settings, message.numDays || 7, {});
                    // Honor the suite's fast-only wait (!optimized) vs exact wait.
                    if(fastOnly)week.optimized = false;
                    else if(message.mode === 'exact')week.optimized = true;
                  }catch(err){
                    error = String(err && err.message ? err.message : err);
                  }
                  fire('message', error ? { id, error } : { id, week });
                },0);
              }
            };
            return fake;
          }
          super(url, options);
        }
      };
    }catch(_){}
  },{clock:clockTs, fastOnly:FAST_ONLY});
  await page.goto(PAGE_URL,{waitUntil:'networkidle'});
  await page.evaluate(({data,settings})=>{
    localStorage.clear();
    localStorage.setItem('tings_v2',JSON.stringify(data));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify(settings));
  },{data,settings});
  await page.reload({waitUntil:'networkidle'});
  await page.waitForSelector('#list:not(.is-progressive)');
  await page.waitForSelector('#list .section-header[data-capacity-day]');
  await page.waitForFunction(
    fastOnly=>typeof _homeRenderedWeek !== 'undefined'
      && Array.isArray(_homeRenderedWeek?.days)
      && (fastOnly ? !_homeRenderedWeek.optimized : _homeRenderedWeek.optimized === true),
    FAST_ONLY,
    {timeout:10000}
  );

  const model = await page.evaluate(({todayBase,tomorrowBase})=>{
    const d = load();
    const s = sortSettings || loadSortSettings();
    const today = buildDayCapacityScorecard(d,s,todayBase,Date.now(),{weekMode:true});
    const tomorrow = buildDayCapacityScorecard(d,s,tomorrowBase,Date.now(),{weekMode:true});
    const auditState = createDayPlacementState({
      scheduled:[],totalMinutes:120,
      slots:[{start:Date.now() + 3600000,end:Date.now() + 3 * 3600000}],
      dayBase:todayBase,weekday:new Date(todayBase).getDay(),isToday:true
    },s,{dayBase:todayBase,now:Date.now()});
    const emptyAudit = buildPlacementDiagnostics([{h:d[0],i:0}],auditState);
    return {
      today:{
        total:today.totalCapacity,blocked:today.blockedMinutes,net:today.netAvailable,
        unplaced:today.unplacedItems.length,rows:today.agendaRows.length,
        missed:today.missedOpportunityCount,budgetCapped:today.budgetCappedGapCount,
        gapStatuses:today.placementGaps.map(gap=>gap.status),
        traceCount:today.plannerTrace.length,
        traceOnDemand:today.plannerTraceGeneratedOnDemand,
        preview:today.plannerIsPreview,
        previewText:formatDayCapacityScorecardText(today,'today','current home agenda'),
        hasSolveRouteDiagnostics:formatDayCapacityScorecardText(today,'today','current home agenda')
          .includes('SOLVE & ROUTE DIAGNOSTICS'),
        hasRouteRunSummary:formatDayCapacityScorecardText(today,'today','current home agenda')
          .includes('location runs '),
        traceHasInputs:today.plannerTrace.some(item=>
          item.inputs.some(input=>input.startsWith('allowed '))
          && item.inputs.some(input=>input.includes('priority'))
        )
      },
      tomorrow:{total:tomorrow.totalCapacity,blocked:tomorrow.blockedMinutes,net:tomorrow.netAvailable,unplaced:tomorrow.unplacedItems.length},
      syntheticMissed:emptyAudit.gapAudit.gaps.some(gap=>gap.feasibleCandidateIndices.includes(0))
    };
  },{todayBase,tomorrowBase});
  assert(model.today.total === 540,`Today clock capacity ${model.today.total}, expected 540`);
  assert(model.today.blocked === 180,`Today blocked ${model.today.blocked}, expected 180`);
  assert(model.today.net === 360,`Today net ${model.today.net}, expected 360`);
  assert(model.tomorrow.total === 1440,`Tomorrow clock capacity ${model.tomorrow.total}, expected 1440`);
  assert(model.tomorrow.blocked === 960,`Tomorrow blocked ${model.tomorrow.blocked}, expected 960`);
  assert(model.tomorrow.net === 480,`Tomorrow net ${model.tomorrow.net}, expected 480`);
  assert(model.today.unplaced > 0,'Today should expose at least one unplaced eligible item');
  assert(model.tomorrow.unplaced > 0,'Tomorrow should expose at least one unplaced eligible item');
  assert(model.today.rows > 0,'Scorecard should expose the actual agenda output rows');
  assert(model.today.traceCount > 0,'Scorecard should expose planner decisions');
  assert(model.today.traceOnDemand === true,'Planner trace should identify itself as on-demand');
  assert(model.today.hasSolveRouteDiagnostics && model.today.hasRouteRunSummary,
    'Copied audit should include compact solve provenance and route-run diagnostics');
  if(FAST_ONLY){
    assert(model.today.preview === false,'Forced-fast audit should be a settled fast result');
    assert(!model.today.previewText.includes('FAST PREVIEW'),
      'Forced-fast audit must not imply that an optimizer is still running');
  }else{
    assert(model.today.preview === true,'Synchronous audit should label optimizer-enabled output as a fast preview/fallback');
    assert(model.today.previewText.includes('FAST PREVIEW — GLPK optimizer is still running')
      && model.today.previewText.includes('BUDGET USED / PREVIEW'),
    'Fast audit text should make provisional totals unmistakable');
  }
  assert(model.today.traceHasInputs,'Planner trace should expose resolved windows and ranking inputs');
  assert(model.today.missed === 0,`Budget-capped gaps must not be reported as scheduler misses: ${JSON.stringify(model.today)}`);
  assert(model.today.budgetCapped > 0 && model.today.gapStatuses.includes('budget-capped'),
    `Expected an obvious clock gap explained by the agenda budget: ${JSON.stringify(model.today)}`);
  assert(model.syntheticMissed,'Gap audit failed to flag an eligible item that still fits an empty final gap');

  const snapshotParity = await page.evaluate((tomorrowBase)=>{
    const rendered = _homeRenderedWeek.days.find(day=>day.dayBase === tomorrowBase);
    const report = buildDayCapacityScorecard(load(),sortSettings,tomorrowBase,Date.now(),{
      weekMode:true,
      weekSnapshot:_homeRenderedWeek
    });
    const compact = rows=>rows
      .filter(row=>row.kind === 'fill' || row.kind === 'scheduled')
      .map(row=>({kind:row.kind,i:row.i,start:row.start,end:row.end,name:row.h?.name || row.name}));
    return {
      rendered:compact(rendered.homeDisplayedTimeline || rendered.timeline || []),
      audited:report.agendaRows
        .filter(row=>row.kind === 'fill' || row.kind === 'scheduled')
        .map(row=>({kind:row.kind,i:row.i,start:row.start,end:row.end,name:row.name})),
      usesRenderedSnapshot:report.usesRenderedSnapshot,
      plannerIsPreview:report.plannerIsPreview
    };
  },tomorrowBase);
  assert(snapshotParity.usesRenderedSnapshot,'Audit did not identify the rendered Home snapshot as its source');
  assert(snapshotParity.plannerIsPreview === false,'Settled Home snapshot was mislabeled as a preview');
  assert(JSON.stringify(snapshotParity.audited) === JSON.stringify(snapshotParity.rendered),
    `Audit output diverged from rendered Home agenda:\n${JSON.stringify(snapshotParity,null,2)}`);

  async function tripleTap(selector){
    const header = page.locator(selector);
    await header.waitFor({state:'visible'});
    // Tap the day label, not the whole header: the free-pill can occupy the
    // header's center, and a header-center tap then opens Availability instead
    // of counting toward the header triple-tap.
    const headerTapTarget = header.locator('.section-header-label');
    await headerTapTarget.tap();
    await headerTapTarget.tap();
    await headerTapTarget.tap();
    await page.waitForTimeout(100);
    const opened = await page.locator('#day-capacity-sheet').evaluate(el=>el.classList.contains('open'));
    if(!opened){
      const debug = await page.evaluate(()=>({
        title:document.querySelector('#day-capacity-title')?.textContent,
        content:document.querySelector('#day-capacity-content')?.textContent,
        builder:typeof buildDayCapacityScorecard,
        opener:typeof openDayCapacityScorecard
      }));
      throw new Error(`Triple tap did not open scorecard: ${JSON.stringify(debug)}\n${errors.join('\n')}`);
    }
    await page.waitForSelector('#day-capacity-sheet.open');
  }

  const todayKey = new Date(todayBase).toISOString().slice(0,10);
  const tomorrowKey = new Date(tomorrowBase).toISOString().slice(0,10);
  await tripleTap(`#list .section-header[data-capacity-day="${todayKey}"]`);
  assert(await page.locator('#day-capacity-title').textContent() === 'today agenda audit','Today overlay title mismatch');
  assert((await page.locator('#day-capacity-sub').textContent()).includes('current home agenda'),'Audit did not identify the current Home agenda as its source');
  assert(await page.locator('#day-capacity-content').getByText('9h',{exact:true}).count() === 1,'Today overlay missing 9h capacity');
  assert(await page.locator('[data-capacity-gap-status="budget-capped"]').count() > 0,'Overlay did not explain the obvious unused gap');
  assert(await page.locator('.capacity-agenda-row').count() > 0,'Overlay did not render the agenda builder output');
  assert(await page.locator('[data-capacity-trace-item]').count() > 0,'Overlay did not render planner decision trace');
  const firstTrace = page.locator('[data-capacity-trace-item]').first();
  await firstTrace.locator('summary').click();
  assert(await firstTrace.locator('.capacity-trace-body').isVisible(),'Planner decision details did not expand');
  assert(await page.locator('#day-capacity-copy').isVisible(),'Copy week placements button missing');
  assert(await page.locator('#day-capacity-export').isVisible(),'Export week placements button missing');
  assert(await page.locator('[data-capacity-copy-day]').isVisible(),'Copy day audit link missing');
  assert(await page.locator('#shared-display-audit').count() === 1,'Shared display sync section missing from day audit');
  const copied = await page.evaluate(async ()=>{
    const week = weekSnapshotForExport();
    const weekText = formatWeekPlacementsText(week);
    const dayText = formatDayCapacityScorecardText(_dayCapacityReport,_dayCapacityTitle,_dayCapacitySub);
    return {
      hasWeekHeader:weekText.includes('WEEK PLACEMENTS'),
      hasToday: /today|wednesday|thursday|friday|saturday|sunday|monday|tuesday/i.test(weekText),
      hasDayEligible:dayText.includes('ELIGIBLE WORK'),
      hasDayAgenda:dayText.includes('HOME AGENDA OUTPUT'),
      hasDecisionTrace:dayText.includes('PLANNER DECISION TRACE')
        && dayText.includes('generated on demand')
        && dayText.includes('input allowed '),
      weekLines:weekText.split('\n').length,
      dayLines:dayText.split('\n').length
    };
  });
  assert(copied.hasWeekHeader && copied.hasToday,
    `Week placements dump missing sections: ${JSON.stringify(copied)}`);
  assert(copied.hasDayEligible && copied.hasDayAgenda,
    `Day audit text dump missing sections: ${JSON.stringify(copied)}`);
  assert(copied.hasDecisionTrace,
    `Day audit text dump missing planner decision trace: ${JSON.stringify(copied)}`);
  assert(copied.weekLines > 5,`Week placements dump too short (${copied.weekLines} lines)`);
  assert(copied.dayLines > 20,`Day audit text dump too short (${copied.dayLines} lines)`);
  if(process.env.SAVE_UI_SCREENSHOTS === '1'){
    await page.screenshot({path:'/private/tmp/habits-day-capacity-mobile.png',fullPage:true});
  }
  await page.locator('#day-capacity-close').click();

  await tripleTap(`#list .section-header[data-capacity-day="${tomorrowKey}"]`);
  assert(await page.locator('#day-capacity-content').getByText('24h',{exact:true}).count() === 1,'Tomorrow overlay must use the full day');
  assert(await page.locator('#day-capacity-sheet').getAttribute('data-day-key') === tomorrowKey,'Tomorrow overlay used the wrong date');
  await page.setViewportSize({width:1280,height:900});
  if(process.env.SAVE_UI_SCREENSHOTS === '1'){
    await page.screenshot({path:'/private/tmp/habits-day-capacity-desktop.png',fullPage:true});
  }
  const overflow = await page.evaluate(()=>document.documentElement.scrollWidth - document.documentElement.clientWidth);
  assert(overflow <= 1,`Scorecard caused ${overflow}px horizontal overflow`);
  assert(errors.length === 0,errors.join('\n'));

  await browser.close();
  console.log(`Day capacity scorecard passed: ${JSON.stringify(model)}`);
})().catch(error=>{
  console.error(error);
  process.exit(1);
});
