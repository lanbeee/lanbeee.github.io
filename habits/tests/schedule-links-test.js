// Persistent Schedule habit relationships — model, migration, Fast, and GLPK.
// HABITS_URL=http://127.0.0.1:4182/ node tests/schedule-links-test.js

const { chromium } = require('playwright');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4182/';
const FAST_ONLY = process.env.HABITS_PLANNER_MODE === 'fast';
let pass = 0;
let fail = 0;
function assert(value,message){
  if(value){ pass += 1; console.log('  ok: ' + message); }
  else { fail += 1; console.error('  not ok: ' + message); }
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors = [];
  page.on('pageerror',error=>errors.push(String(error)));
  await page.goto(baseUrl,{waitUntil:'domcontentloaded'});
  await page.waitForSelector('#open-add');

  console.log('\n[A] normalization + graph validation');
  const model = await page.evaluate(()=>{
    localStorage.removeItem('tings_v2');
    const anchor = normalize([{hid:'link-anchor',name:'Anchor',type:'keepup',target:7}])[0];
    const legacyRaw = {
      hid:'link-subject',name:'Subject',type:'keepup',target:7,
      allowedTimeStartAnchor:'habit',
      allowedTimeStartAnchorHabitId:anchor.hid,
      allowedTimeStartOffsetMin:0
    };
    const migrated = normalize([anchor,legacyRaw]).find(h=>h.hid === 'link-subject');
    const offsetLegacy = normalize([anchor,{
      ...legacyRaw,hid:'link-offset',name:'Offset',allowedTimeStartOffsetMin:15
    }]).find(h=>h.hid === 'link-offset');
    const legacyObject = normalize([{
      hid:'legacy-obj',name:'Legacy',type:'keepup',target:7,
      scheduleLinks:{
        before:{anchorHid:'link-anchor',adjacency:'sometime',requireSameDay:true},
        after:{anchorHid:'link-subject',adjacency:'direct',requireSameDay:false}
      }
    },anchor,{hid:'link-subject',name:'Subject',type:'keepup',target:7}])
      .find(h=>h.hid === 'legacy-obj');
    const cycleA = {...anchor,scheduleLinks:[
      {anchorHid:'link-subject',direction:'before',adjacency:'sometime',requireSameDay:false}
    ]};
    const cycleB = {...migrated,scheduleLinks:[
      {anchorHid:'link-anchor',direction:'before',adjacency:'sometime',requireSameDay:false}
    ]};
    const exercise = {hid:'ex',name:'Exercise',type:'keepup',target:7};
    const haircut = {hid:'hc',name:'Haircut',type:'keepup',target:14};
    const showerMulti = {
      hid:'shower',name:'Shower',type:'keepup',target:7,
      scheduleLinks:[
        {anchorHid:'ex',direction:'after',adjacency:'direct',requireSameDay:false},
        {anchorHid:'hc',direction:'after',adjacency:'direct',requireSameDay:false}
      ]
    };
    const twinAfter = {
      ...exercise,
      scheduleLinks:[
        {anchorHid:'shower',direction:'before',adjacency:'direct',requireSameDay:false},
        {anchorHid:'hc',direction:'before',adjacency:'direct',requireSameDay:false}
      ]
    };
    const afterLink = (migrated.scheduleLinks || []).find(l=>l.direction === 'after');
    const criticalOccurrenceWeight = optimizerWeight({
      h:{type:'keepup',target:7,flexibilityDays:0},
      priority:0,urgency:100,scarcity:10100,eligible:new Set([dayStart(Date.now())])
    });
    const flexibleLowerPriorityWeight = optimizerWeight({
      h:{type:'keepup',target:3,flexibilityDays:3},
      priority:1,urgency:130,scarcity:10100,
      eligible:new Set([0,1,2,3,4,5,6])
    });
    return {
      migratedLink:afterLink,
      migratedIsArray:Array.isArray(migrated.scheduleLinks),
      legacyMigratedCount:(legacyObject.scheduleLinks || []).length,
      legacyHasBefore:(legacyObject.scheduleLinks || []).some(l=>l.direction === 'before' && l.anchorHid === 'link-anchor'),
      migratedAnchor:migrated.allowedTimeStartAnchor,
      legacyAnchor:offsetLegacy.allowedTimeStartAnchor,
      cycle:validateScheduleLinkGraph([cycleA,cycleB]),
      multiPrev:validateScheduleLinkGraph([exercise,haircut,showerMulti]),
      twinAfter:validateScheduleLinkGraph([exercise,haircut,showerMulti,twinAfter]),
      criticalOccurrenceWeight,
      flexibleLowerPriorityWeight,
      criticalOccurrenceRequired:mustPlaceCriticalOccurrence({
        h:{type:'keepup',target:7},priority:0,
        eligible:new Set([dayStart(Date.now())])
      })
    };
  });
  assert(model.migratedIsArray,'scheduleLinks normalizes to an array');
  assert(model.migratedLink && model.migratedLink.anchorHid === 'link-anchor','zero-offset start migrates to recurring after link');
  assert(model.legacyMigratedCount === 2 && model.legacyHasBefore,'legacy {before,after} object migrates to array');
  assert(model.migratedAnchor === null,'migrated time anchor is cleared');
  assert(model.legacyAnchor === 'habit','offset completion-trigger timing remains legacy');
  assert(model.cycle && model.cycle.ok === false && /cycle/.test(model.cycle.message),'persistent cycles are rejected');
  assert(model.multiPrev && model.multiPrev.ok === true,'shower may be right-after exercise and haircut');
  assert(model.twinAfter && model.twinAfter.ok === false && /right-after/.test(model.twinAfter.message || ''),
    'one habit may not have two right-after successors (' + (model.twinAfter && model.twinAfter.message) + ')');
  assert(model.criticalOccurrenceWeight > model.flexibleLowerPriorityWeight + 1000,
    'one-day P0 occurrence outranks flexible lower-priority work');
  assert(model.criticalOccurrenceRequired === true,
    'one-day P0 occurrence is a hard must-place candidate');

  async function plannerScenario(useGlpk,variant){
    return page.evaluate(async ({useGlpk,variant})=>{
      // Keep the planner scenarios independent of the wall clock. They need
      // up to 120 minutes of today's open timeline and may run near midnight.
      const now = dayStart(Date.now()) + 9 * 3600000;
      const settings = {
        ...loadSortSettings(),
        preset:'todayFirst',
        showWeekOnHome:true,
        agendaOptimizer:useGlpk,
        availabilityMinutes:Array(7).fill(variant === 'breakable' ? 120 : 60),
        blockedTimes:[],
        locations:[],
        travel:{},
        showDueHabitsInAgenda:true,
        showDueTasksInAgenda:true,
        showScheduledTasksInAgenda:true,
        showPlannedItemsInAgenda:true
      };
      const budget = variant === 'breakable' ? 120 : 60;
      settings.availabilityOverrides = {};
      for(let offset = 0;offset < 2;offset += 1){
        settings.availabilityOverrides[dateKey(dayStart(now) + offset * 86400000)] = budget;
      }
      saveSortSettings(settings);
      if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
      const anchorLogs = variant === 'completed-after' || variant === 'completed-before'
        ? [now - 60 * 60000] : [];
      const anchor = {
        hid:'p-anchor',name:'Anchor',type:'keepup',target:7,logs:anchorLogs,
        durationMinutes:30,priority:1
      };
      const direction = variant === 'before' || variant === 'completed-before'
        || variant === 'completed-subject' ? 'before' : 'after';
      const requireSameDay = variant !== 'optional-absent';
      const subject = {
        hid:'p-subject',name:'Subject',type:'keepup',target:7,
        logs:variant === 'completed-subject' ? [now - 60 * 60000] : [],
        durationMinutes:30,priority:1,
        scheduleLinks:[{
          anchorHid:'p-anchor',
          direction,
          adjacency:'direct',
          requireSameDay
        }]
      };
      if(variant === 'breakable'){
        anchor.breakable = true;
        anchor.durationMinutes = 60;
        anchor.minChunkMinutes = 30;
        subject.breakable = true;
        subject.durationMinutes = 60;
        subject.minChunkMinutes = 30;
      }
      if(variant === 'required-absent' || variant === 'optional-absent'){
        anchor.logs = [now - 86400000];
        anchor.target = 30;
        // Reduce anchor: target is a ceiling, so a must-do link cannot pull it
        // forward. The dependent may still appear alone (must-do does not gate
        // other days). (A keepup anchor would be pulled — OR semantics, covered in [E].)
        anchor.type = 'reduce';
      }
      const noise = {
        hid:'p-noise',name:'Noise',type:'keepup',target:7,logs:[],
        durationMinutes:60,priority:5
      };
      // Freeze the planner at 9am so late-night suite runs do not clip today's
      // slots or make completion logs appear in the frozen clock's future.
      const RealDate = Date;
      const planNow = now;
      function FrozenDate(...args){
        return args.length ? new RealDate(...args) : new RealDate(planNow);
      }
      FrozenDate.now = ()=>planNow;
      FrozenDate.parse = RealDate.parse;
      FrozenDate.UTC = RealDate.UTC;
      Object.setPrototypeOf(FrozenDate,RealDate);
      FrozenDate.prototype = RealDate.prototype;
      const originalDate = globalThis.Date;
      globalThis.Date = FrozenDate;
      let week;
      try{
        // Persist and load after freezing: this makes synthetic 8am logs
        // actual completions even when the real clock is earlier than 8am.
        save([anchor,subject,noise]);
        const data = load();
        week = useGlpk
          ? await buildWeekAgendaAsync(data,loadSortSettings(),2)
          : buildWeekAgenda(data,loadSortSettings(),2);
      }finally{
        globalThis.Date = originalDate;
      }
      const targetDay = week.days[0];
      const fills = (targetDay.timeline || []).filter(row=>row.kind === 'fill');
      return {
        optimized:Boolean(week.optimized),
        order:fills.map(row=>row.h && row.h.hid),
        starts:Object.fromEntries(fills.map(row=>[row.h && row.h.hid,row.start])),
        omissions:targetDay.linkOmissions || []
      };
    },{useGlpk,variant});
  }

  for(const useGlpk of FAST_ONLY ? [false] : [false,true]){
    const label = useGlpk ? 'GLPK' : 'Fast';
    console.log(`\n[${label}] recurring placement`);
    const after = await plannerScenario(useGlpk,'after');
    assert(after.order.indexOf('p-anchor') >= 0 && after.order.indexOf('p-subject') >= 0,`${label}: required pair is placed`);
    assert(after.order.indexOf('p-anchor') < after.order.indexOf('p-subject'),`${label}: right-after order is honored`);
    assert(!after.order.includes('p-noise'),`${label}: lower-priority unrelated work yields to the linked pair`);
    const before = await plannerScenario(useGlpk,'before');
    assert(before.order.indexOf('p-subject') >= 0 && before.order.indexOf('p-anchor') >= 0,`${label}: before pair is placed`);
    assert(before.order.indexOf('p-subject') < before.order.indexOf('p-anchor'),`${label}: right-before order is honored`);
    const requiredAbsent = await plannerScenario(useGlpk,'required-absent');
    assert(requiredAbsent.order.includes('p-subject'),`${label}: must-do does not remove dependent when anchor is absent`);
    assert(!requiredAbsent.omissions.some(item=>/waiting for/.test(item.reason || '')),
      `${label}: absent anchor does not gate subject with a waiting omission`);
    const optionalAbsent = await plannerScenario(useGlpk,'optional-absent');
    assert(optionalAbsent.order.includes('p-subject'),`${label}: optional anchor does not gate dependent eligibility`);
    const completedAfter = await plannerScenario(useGlpk,'completed-after');
    assert(completedAfter.order.includes('p-subject'),`${label}: completed-today anchor satisfies after relationship`);
    assert(!completedAfter.order.includes('p-anchor'),`${label}: completed-today anchor is not scheduled again`);
    const completedBefore = await plannerScenario(useGlpk,'completed-before');
    assert(!completedBefore.order.includes('p-subject'),`${label}: incomplete before-dependent is omitted after anchor completion`);
    const completedSubject = await plannerScenario(useGlpk,'completed-subject');
    assert(completedSubject.order.includes('p-anchor'),`${label}: completed linked subject still pulls its unfinished anchor`);
    assert(!completedSubject.order.includes('p-subject'),`${label}: completed linked subject is not scheduled again`);
    const breakable = await plannerScenario(useGlpk,'breakable');
    const lastAnchor = breakable.order.lastIndexOf('p-anchor');
    const firstSubject = breakable.order.indexOf('p-subject');
    assert(lastAnchor >= 0 && firstSubject > lastAnchor,
      `${label}: breakable boundary chunks honor right-after (${breakable.order.join(' → ')})`);
  }

  console.log('\n[A2] completed occurrence cannot be pulled back by place clustering');
  for(const useGlpk of FAST_ONLY ? [false] : [false,true]){
    const label = useGlpk ? 'GLPK' : 'Fast';
    const clustered = await page.evaluate(async useGlpk=>{
      const today = dayStart(Date.now());
      const now = today + 9 * 3600000;
      const RealDate = Date;
      function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(now); }
      FrozenDate.now = ()=>now;
      FrozenDate.parse = RealDate.parse;
      FrozenDate.UTC = RealDate.UTC;
      Object.setPrototypeOf(FrozenDate,RealDate);
      FrozenDate.prototype = RealDate.prototype;
      const originalDate = globalThis.Date;
      globalThis.Date = FrozenDate;
      try{
        const settings = {
          ...loadSortSettings(),agendaOptimizer:useGlpk,showWeekOnHome:true,
          availabilityMinutes:Array(7).fill(120),availabilityOverrides:{},blockedTimes:[],travel:{},
          locations:[{id:'home',name:'Home',lat:40,lng:-75,radiusM:75}],
          showDueHabitsInAgenda:true,showDueTasksInAgenda:true,
          showScheduledTasksInAgenda:true,showPlannedItemsInAgenda:true
        };
        for(let offset=0;offset<7;offset += 1){
          settings.availabilityOverrides[dateKey(today + offset * 86400000)] = 120;
        }
        const completed = {
          hid:'cluster-complete',name:'Completed',type:'keepup',target:3,
          logs:[now - 60 * 60000],durationMinutes:15,priority:1,flexibilityDays:3,
          locationIds:['home'],anywhereAllowed:false
        };
        const due = {
          hid:'cluster-due',name:'Due',type:'keepup',target:1,
          logs:[today - 2 * 86400000],durationMinutes:15,priority:1,flexibilityDays:0,
          locationIds:['home'],anywhereAllowed:false
        };
        const data = normalize([completed,due]);
        const week = useGlpk
          ? await buildWeekAgendaAsync(data,settings,7)
          : buildWeekAgenda(data,settings,7);
        return (week.days[0].timeline || [])
          .filter(row=>row.kind === 'fill')
          .map(row=>row.h && row.h.hid);
      }finally{
        globalThis.Date = originalDate;
      }
    },useGlpk);
    assert(clustered.includes('cluster-due'),`${label}: due co-located work remains scheduled`);
    assert(!clustered.includes('cluster-complete'),`${label}: place clustering does not resurrect completed work`);
  }

  console.log('\n[B] flex pull + multi OR + early reason');
  const flexPull = await page.evaluate(()=>{
    const today = dayStart(Date.now());
    // Friday within the next 7 days (or today if already Friday).
    let friday = today;
    while(new Date(friday).getDay() !== 5)friday += 86400000;
    if(friday > today + 6 * 86400000){
      friday = today;
      while(new Date(friday).getDay() !== 5)friday -= 86400000;
    }
    const fridayOffset = Math.round((friday - today) / 86400000);
    const now = today + 9 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:false,
      availabilityMinutes:Array(7).fill(180),
      availabilityOverrides:{},
      blockedTimes:[],
      locations:[],
      travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    for(let offset = 0;offset < 7;offset += 1){
      settings.availabilityOverrides[dateKey(today + offset * 86400000)] = 180;
    }
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);

    const goingOut = {
      hid:'go-out',name:'Going out',type:'keepup',target:7,
      logs:[today - 8 * 86400000],
      allowedWeekdays:[5],
      durationMinutes:30,priority:1,flexibilityDays:0
    };
    const exercise = {
      hid:'exercise',name:'Exercise',type:'keepup',target:7,
      logs:[today - 8 * 86400000],
      allowedWeekdays:[3],
      durationMinutes:30,priority:1,flexibilityDays:0
    };
    const ageFriday = 2 + fridayOffset;
    const showerTarget = 14;
    const showerFlex = Math.max(showerTarget - ageFriday + 1, fridayOffset + 2, 5);

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;

    const fillsOn = (day)=>((day && day.timeline) || []).filter(row=>row.kind === 'fill').map(row=>row.h && row.h.hid);
    let fridayHids = [];
    let orPartnered = false;
    let alone = false;
    let partnerDaysCovered = true;
    let earlyStiff = '';
    try{
      // 1) Flex pull: only going-out link → must land Friday with going out.
      const shower = {
        hid:'shower',name:'Shower',type:'keepup',target:showerTarget,
        logs:[today - 2 * 86400000],
        durationMinutes:15,priority:1,
        flexibilityDays:showerFlex,
        scheduleLinks:[
          {anchorHid:'go-out',direction:'before',adjacency:'sometime',requireSameDay:true}
        ]
      };
      const showerNoFlex = {
        ...shower,hid:'shower-noflex',name:'Shower stiff',flexibilityDays:0
      };
      save([goingOut,shower,showerNoFlex]);
      let data = load();
      let week = buildWeekAgenda(data,loadSortSettings(),7);
      const fridayDay = week.days.find(d=>d.dayBase === friday) || week.days[fridayOffset] || null;
      fridayHids = fillsOn(fridayDay);
      earlyStiff = earlyReason(data,data.findIndex(h=>h.hid === 'shower-noflex'),loadSortSettings());

      // 2) Multi OR: going-out (Fri) + exercise (Wed) → shower with either;
      //    alone on other days is allowed (must-do does not gate other days).
      const showerOr = {
        ...shower,hid:'shower-or',name:'Shower OR',
        scheduleLinks:[
          {anchorHid:'go-out',direction:'before',adjacency:'sometime',requireSameDay:true},
          {anchorHid:'exercise',direction:'after',adjacency:'sometime',requireSameDay:true}
        ]
      };
      save([goingOut,exercise,showerOr]);
      data = load();
      week = buildWeekAgenda(data,loadSortSettings(),7);
      alone = week.days.some(d=>{
        const hids = fillsOn(d);
        return hids.includes('shower-or') && !hids.includes('go-out') && !hids.includes('exercise');
      });
      orPartnered = week.days.some(d=>{
        const hids = fillsOn(d);
        return hids.includes('shower-or') && (hids.includes('go-out') || hids.includes('exercise'));
      });
      // A partner day needs a shower only within the current early window.
      let lastShower = today - 2 * 86400000;
      partnerDaysCovered = week.days.every(d=>{
        const hids = fillsOn(d);
        const hasPartner = hids.includes('go-out') || hids.includes('exercise');
        const allowed = Math.round((d.dayBase-dayStart(lastShower))/86400000)
          >= showerTarget-showerFlex;
        const hasShower = hids.includes('shower-or');
        if(hasShower)lastShower=d.dayBase;
        return !hasPartner || !allowed || hasShower;
      });
    }finally{
      globalThis.Date = originalDate;
    }

    return {
      fridayOffset,
      // Early flex window uses raw target (not effectiveTarget = raw+flex).
      flexCoversFriday:ageFriday >= showerTarget - showerFlex,
      fridayHids,
      orPartnered,
      alone,
      partnerDaysCovered,
      earlyStiff,
      showerFlex,
      ageFriday,
      showerTarget
    };
  });
  assert(flexPull.flexCoversFriday,'test flex window covers Friday (flex=' + flexPull.showerFlex + ', ageFri=' + flexPull.ageFriday + ', target=' + flexPull.showerTarget + ')');
  assert(flexPull.fridayHids.includes('go-out'),'going out appears Friday');
  assert(flexPull.fridayHids.includes('shower'),'flex+must-do pulls shower onto Friday with going out (' + flexPull.fridayHids.join(',') + ')');
  assert(flexPull.orPartnered,'OR places shower with at least one linked partner');
  assert(flexPull.partnerDaysCovered,'must-do keeps shower on partner days within its current early window');
  // Alone is allowed under must-do; do not require !alone.
  if(flexPull.fridayOffset === 0){
    assert(true,'Friday-is-today early path covered by dedicated case below');
  }else{
    assert(true,'early reason checked when Friday is today (skipped; Friday offset ' + flexPull.fridayOffset + ')');
  }
  assert(!flexPull.earlyStiff || flexPull.earlyStiff === '','zero-flex linked habit does not get link early reason without canDoEarly');

  // Dedicated early-reason case: today has the anchor, subject is upcoming with flex.
  const earlyCase = await page.evaluate(()=>{
    const today = dayStart(Date.now());
    const now = today + 10 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showPlannedItemsInAgenda:true,
      availabilityMinutes:Array(7).fill(240),
      availabilityOverrides:{[dateKey(today)]:240},
      blockedTimes:[],locations:[],travel:{}
    };
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
    const anchor = {
      hid:'early-anchor',name:'Tennis',type:'keepup',target:1,
      logs:[today - 2 * 86400000],
      durationMinutes:30,priority:1,flexibilityDays:0
    };
    const subject = {
      hid:'early-subject',name:'Shower',type:'keepup',target:7,
      logs:[today - 1 * 86400000],
      durationMinutes:15,priority:2,flexibilityDays:6,
      scheduleLinks:[
        {anchorHid:'early-anchor',direction:'after',adjacency:'sometime',requireSameDay:true}
      ]
    };
    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let reason = '';
    let cat = null;
    try{
      save([anchor,subject]);
      const data = load();
      const idx = data.findIndex(h=>h.hid === 'early-subject');
      cat = todayCategory(data[idx],loadSortSettings());
      reason = earlyReason(data,idx,loadSortSettings());
    }finally{
      globalThis.Date = originalDate;
    }
    return {reason,cat};
  });
  assert(earlyCase.cat === 2,'link-pull subject is upcoming for early path');
  assert(/after Tennis/.test(earlyCase.reason || ''),'early reason names after Tennis (' + earlyCase.reason + ')');

  console.log('\n[B2] linked partner that cannot fit today must not leave subject alone');
  const failedPartner = await page.evaluate(()=>{
    const today = dayStart(Date.now());
    // Late evening: a long haircut no longer fits; a short shower still would.
    const now = today + 23 * 3600000 + 15 * 60000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showPlannedItemsInAgenda:true,
      availabilityMinutes:Array(7).fill(600),
      availabilityOverrides:{[dateKey(today)]:600},
      blockedTimes:[],locations:[],travel:{},
      agendaOptimizer:false
    };
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
    const haircut = {
      hid:'haircut',name:'Haircut',type:'reduce',target:14,
      logs:[today - 20 * 86400000],
      durationMinutes:60,priority:1,flexibilityDays:0
    };
    const shower = {
      hid:'shower',name:'Shower',type:'keepup',target:7,
      logs:[today - 2 * 86400000],
      durationMinutes:15,priority:1,flexibilityDays:5,
      scheduleLinks:[
        {anchorHid:'haircut',direction:'after',adjacency:'direct',requireSameDay:true}
      ]
    };
    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let out = {};
    try{
      save([haircut,shower]);
      const data = load();
      const cfg = loadSortSettings();
      const showerIdx = data.findIndex(h=>h.hid === 'shower');
      const haircutDoable = windowStillDoableToday(data.find(h=>h.hid === 'haircut'),now);
      const showerDoable = windowStillDoableToday(data.find(h=>h.hid === 'shower'),now);
      const early = earlyReason(data,showerIdx,cfg);
      const agenda = buildTodayAgenda(data,cfg);
      const timeline = buildTodayTimeline(agenda,now);
      const fills = timeline.filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
      const week = buildWeekAgenda(data,cfg,7);
      const todayDay = week.days.find(d=>d.isToday) || week.days[0];
      const weekFills = ((todayDay && todayDay.timeline) || [])
        .filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
      out = {
        haircutDoable,
        showerDoable,
        early:early || '',
        todayFills:fills,
        weekFills,
        omissions:(todayDay && todayDay.linkOmissions) || (agenda.linkOmissions) || []
      };
    }finally{
      globalThis.Date = originalDate;
    }
    return out;
  });
  console.log(failedPartner);
  assert(!failedPartner.haircutDoable,'haircut no longer fits remaining open time');
  assert(failedPartner.showerDoable,'short shower would still fit alone');
  assert(!/haircut/i.test(failedPartner.early || ''),
    'early reason does not pull shower for an undoable haircut (' + failedPartner.early + ')');
  assert(!failedPartner.todayFills.includes('shower'),
    'today agenda does not place shower alone after failed haircut (' + failedPartner.todayFills.join(',') + ')');
  assert(!failedPartner.weekFills.includes('shower') || failedPartner.weekFills.includes('haircut'),
    'week today does not leave shower without haircut (' + failedPartner.weekFills.join(',') + ')');

  console.log('\n[C] Shower keepup + Exercise + Juma — extras OK for build habits');
  const jumaCase = await page.evaluate(()=>{
    // Freeze to Monday Aug 3, 2026 9am so the week includes Mon→Fri.
    const monBase = dayStart(new Date(2026,7,3).getTime());
    const wedBase = monBase + 2 * 86400000;
    const thuBase = monBase + 3 * 86400000;
    const friBase = monBase + 4 * 86400000;
    const now = monBase + 9 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:false,
      availabilityMinutes:Array(7).fill(300),
      availabilityOverrides:{},
      blockedTimes:[],
      locations:[],
      travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    for(let o = 0;o < 7;o += 1){
      settings.availabilityOverrides[dateKey(monBase + o * 86400000)] = 300;
    }
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);

    // Shower: keepup every 3 days, flex 3. Last done Fri before this Monday → due Mon.
    // Extra showers for Exercise / Juma are fine (build habit). Links live on
    // Shower (subject): must-do with Exercise and Juma.
    const shower = {
      hid:'shower',name:'Shower',type:'keepup',target:3,flexibilityDays:3,
      logs:[monBase - 3 * 86400000],durationMinutes:5,priority:1,
      scheduleLinks:[
        {anchorHid:'exercise',direction:'after',adjacency:'sometime',requireSameDay:true},
        {anchorHid:'juma',direction:'before',adjacency:'sometime',requireSameDay:true}
      ]
    };
    // Exercise every 3 days, due Wednesday.
    const exercise = {
      hid:'exercise',name:'Exercise',type:'keepup',target:3,flexibilityDays:0,
      logs:[monBase - 1 * 86400000],durationMinutes:40,priority:1
    };
    // Juma Friday-only.
    const juma = {
      hid:'juma',name:'Juma Prayer',type:'keepup',target:7,flexibilityDays:0,
      logs:[monBase - 10 * 86400000],durationMinutes:25,priority:0,
      allowedWeekdays:[5],
      allowedTimeStart:13 * 60 + 30,allowedTimeEnd:15 * 60 + 30
    };

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let week;
    let showerElig;
    let reverseEarly = '';
    try{
      save([shower,exercise,juma]);
      const data = load();
      const days = [];
      for(let o = 0;o < 7;o += 1){
        const dayBase = monBase + o * 86400000;
        days.push({dayBase,weekday:new Date(dayBase).getDay(),isToday:o === 0,linkOmissions:[]});
      }
      const cands = data.map((h,i)=>{
        const eligible = new Set();
        days.forEach(d=>{
          if(isWeekCandidate(h,settings,d.dayBase,d.weekday))eligible.add(d.dayBase);
        });
        return {h,i,eligible,priority:1,urgency:40};
      });
      applyPersistentLinkEligibility(cands,days,settings);
      showerElig = [...(cands.find(c=>c.h.hid === 'shower').eligible || new Set())].map(dateKey);
      week = buildWeekAgenda(data,settings,7);
      const friNow = friBase + 10 * 3600000;
      FrozenDate.now = ()=>friNow;
      // Probe reverse early with Shower still upcoming into Friday.
      const friData = load().map(h=>{
        if(h.hid !== 'shower')return h;
        return {...h,logs:[friBase - 1 * 86400000],lastLog:friBase - 1 * 86400000};
      });
      const showerIdx = friData.findIndex(h=>h.hid === 'shower');
      reverseEarly = earlyReason(friData,showerIdx,settings);
    }finally{
      globalThis.Date = originalDate;
    }
    const fillsOn = (dayBase)=>{
      const day = week.days.find(d=>d.dayBase === dayBase);
      return ((day && day.timeline) || []).filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
    };
    const mon = fillsOn(monBase);
    const wed = fillsOn(wedBase);
    const thu = fillsOn(thuBase);
    const fri = fillsOn(friBase);
    const showerDays = week.days
      .filter(d=>(d.timeline || []).some(r=>r.kind === 'fill' && r.h && r.h.hid === 'shower'))
      .map(d=>dateKey(d.dayBase));
    return {
      showerElig,
      mon,
      wed,
      thu,
      fri,
      showerDays,
      exerciseBeforeShower:wed.indexOf('exercise') >= 0 && wed.indexOf('shower') >= 0
        && wed.indexOf('exercise') < wed.indexOf('shower'),
      showerBeforeJuma:fri.indexOf('shower') >= 0 && fri.indexOf('juma') >= 0
        && fri.indexOf('shower') < fri.indexOf('juma'),
      reverseEarly
    };
  });
  assert(jumaCase.showerElig.includes('2026-08-03'),'Mon due day stays eligible');
  assert(jumaCase.showerElig.includes('2026-08-05'),'Exercise Wed forward-pulls Shower');
  assert(jumaCase.showerElig.includes('2026-08-07'),'Juma Fri forward-pulls Shower');
  assert(jumaCase.mon.includes('shower'),
    'Shower still places on its 3-day rhythm Monday (' + jumaCase.showerDays.join(',') + ')');
  assert(jumaCase.wed.includes('exercise') && jumaCase.wed.includes('shower'),
    'Wednesday has Exercise and Shower (' + jumaCase.wed.join(',') + ')');
  assert(jumaCase.exerciseBeforeShower,'Shower is ordered after Exercise on Wednesday');
  assert(jumaCase.fri.includes('juma') && jumaCase.fri.includes('shower'),
    'Friday has both Juma and Shower (' + jumaCase.fri.join(',') + ')');
  assert(jumaCase.showerBeforeJuma,'Shower is ordered before Juma on Friday');
  assert(jumaCase.showerDays.length >= 3,
    'keepup Shower may land extra times for partners (' + jumaCase.showerDays.join(',') + ')');
  assert(/before Juma|after Exercise/.test(jumaCase.reverseEarly || ''),
    'early reason names a partner (' + jumaCase.reverseEarly + ')');

  console.log('\n[D] right-after Shower → Juma (direct adjacency, morning competition)');
  async function runRightAfter(label, useExact){
    return page.evaluate(async ({label, useExact})=>{
    const friBase = dayStart(new Date(2026,7,7).getTime()); // Friday Aug 7
    const now = friBase + 9 * 3600000;
    const home = {id:'home',name:'Home',lat:43.65,lng:-79.38};
    const mosque = {id:'mosque',name:'Mosque',lat:43.66,lng:-79.40};
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:!!useExact,
      availabilityMinutes:Array(7).fill(600),
      availabilityOverrides:{},
      blockedTimes:[
        {label:'sleep',start:0,end:5 * 60 + 30,locationId:'home'},
        {label:'breakfast',start:7 * 60 + 33,end:7 * 60 + 43,locationId:'home'},
        {label:'sleep',start:22 * 60 + 30,end:24 * 60,locationId:'home'}
      ],
      locations:[home,mosque],
      travel:{
        [`${home.id}|${mosque.id}`]:{seconds:10 * 60,metres:2000,provider:'test'},
        [`${mosque.id}|${home.id}`]:{seconds:10 * 60,metres:2000,provider:'test'}
      },
      defaultTravelMode:'driving',
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    settings.availabilityOverrides[dateKey(friBase)] = 600;
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);

    // Morning Home filler that would otherwise steal an early Shower.
    const trim = {
      hid:'trim',name:'Trim Beard',type:'keepup',target:1,flexibilityDays:0,
      logs:[friBase - 2 * 86400000],durationMinutes:30,priority:2,
      locationIds:['home'],
      allowedTimeStart:5 * 60 + 30,allowedTimeEnd:12 * 60
    };
    const shower = {
      hid:'shower',name:'Shower',type:'keepup',target:3,flexibilityDays:3,
      logs:[friBase - 3 * 86400000],durationMinutes:5,priority:1,
      locationIds:['home']
    };
    const work = {
      hid:'work',name:'Work',type:'keepup',target:1,flexibilityDays:0,
      logs:[friBase - 1 * 86400000],durationMinutes:300,priority:0,
      breakable:true,minChunkMinutes:45,
      locationIds:['home'],
      allowedTimeStart:9 * 60,allowedTimeEnd:18 * 60
    };
    const juma = {
      hid:'juma',name:'Juma Prayer',type:'keepup',target:7,flexibilityDays:0,
      logs:[friBase - 10 * 86400000],durationMinutes:25,priority:0,
      allowedWeekdays:[5],
      allowedTimeStart:13 * 60 + 30,allowedTimeEnd:15 * 60 + 30,
      locationIds:['mosque'],
      scheduleLinks:[
        {anchorHid:'shower',direction:'after',adjacency:'direct',requireSameDay:true}
      ]
    };
    // Extra morning options so ASAP slice would otherwise drop afternoon pack fits.
    const distractors = Array.from({length:12},(_,i)=>({
      hid:`dist-${i}`,name:`Dist ${i}`,type:'keepup',target:1,flexibilityDays:0,
      logs:[friBase - 2 * 86400000],durationMinutes:15,priority:3,
      allowedTimeStart:8 * 60,allowedTimeEnd:12 * 60
    }));

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let timeline = [];
    try{
      save([trim,shower,work,juma,...distractors]);
      const data = load();
      const week = useExact && typeof buildWeekAgendaAsync === 'function'
        ? await buildWeekAgendaAsync(data,settings,1)
        : buildWeekAgenda(data,settings,1);
      const day = week.days.find(d=>d.dayBase === friBase) || week.days[0];
      timeline = (day && day.timeline) || [];
    }finally{
      globalThis.Date = originalDate;
    }
    const fills = timeline.filter(r=>r.kind === 'fill');
    const hids = fills.map(r=>r.h && r.h.hid);
    const showerRows = fills.filter(r=>r.h && r.h.hid === 'shower');
    const jumaRow = fills.find(r=>r.h && r.h.hid === 'juma');
    const lastShower = showerRows.length
      ? showerRows.reduce((a,b)=>a.end > b.end ? a : b)
      : null;
    let gapMin = null;
    let interloper = null;
    if(lastShower && jumaRow){
      gapMin = Math.round((jumaRow.start - lastShower.end) / 60000);
      interloper = fills.some(r=>{
        const hid = r.h && r.h.hid;
        if(!hid || hid === 'shower' || hid === 'juma')return false;
        return r.start + 60000 >= lastShower.end && r.end <= jumaRow.start + 60000;
      });
    }
    return {
      label,
      hids,
      hasShower:hids.includes('shower'),
      hasJuma:hids.includes('juma'),
      showerBeforeJuma:lastShower && jumaRow && lastShower.end <= jumaRow.start + 60000,
      gapMin,
      interloper,
      showerEnd:lastShower && new Date(lastShower.end).toISOString(),
      jumaStart:jumaRow && new Date(jumaRow.start).toISOString()
    };
    }, {label, useExact});
  }
  for(const [label, useExact] of [['fast', false], ['exact', true]]){
    const rightAfter = await runRightAfter(label, useExact);
    assert(rightAfter.hasJuma,`${rightAfter.label}: Juma is placed`);
    assert(rightAfter.hasShower,`${rightAfter.label}: Shower is placed`);
    assert(rightAfter.showerBeforeJuma,`${rightAfter.label}: Shower ends before Juma starts`);
    assert(!rightAfter.interloper,
      `${rightAfter.label}: no habit between latest Shower and Juma (gap=${rightAfter.gapMin}m)`);
    assert(rightAfter.gapMin != null && rightAfter.gapMin <= 90,
      `${rightAfter.label}: Shower abuts Juma within travel slack (gap=${rightAfter.gapMin}`
        + `m, showerEnd=${rightAfter.showerEnd}, jumaStart=${rightAfter.jumaStart})`);
  }

  console.log('\n[D2] required chain keeps an early build occurrence');
  async function runRequiredChain(label,useExact,completedOptionalSuccessor){
    return page.evaluate(async ({label,useExact,completedOptionalSuccessor})=>{
      const friBase = dayStart(new Date(2026,8,25).getTime());
      const now = friBase + (12 * 60 + 31) * 60000;
      const settings = {
        ...loadSortSettings(),
        preset:'todayFirst',
        showWeekOnHome:true,
        agendaOptimizer:!!useExact,
        availabilityMinutes:Array(7).fill(480),
        availabilityOverrides:{},
        blockedTimes:[
          {label:'morning',days:[],start:0,end:12 * 60 + 30},
          {label:'evening',days:[],start:16 * 60,end:1440}
        ],
        locations:[],travel:{},
        showDueHabitsInAgenda:true,
        showDueTasksInAgenda:true,
        showScheduledTasksInAgenda:true,
        showPlannedItemsInAgenda:true
      };
      settings.availabilityOverrides[dateKey(friBase)] = 480;
      const exercise = {
        hid:'chain-exercise',name:'Chain exercise',type:'keepup',target:1,
        earlyWindowDays:0,delayAllowanceDays:0,
        logs:[friBase - 86400000],durationMinutes:45,priority:1,
        preferredTimeStart:17 * 60,preferredTimeEnd:23 * 60
      };
      const shower = {
        hid:'chain-shower',name:'Chain shower',type:'keepup',target:2.5,
        earlyWindowDays:3,delayAllowanceDays:0,
        logs:[friBase - 86400000],durationMinutes:5,priority:2,
        scheduleLinks:[
          {anchorHid:'chain-exercise',direction:'after',adjacency:'direct',requireSameDay:true},
          {anchorHid:'chain-juma',direction:'before',adjacency:'sometime',requireSameDay:true}
        ]
      };
      const juma = {
        hid:'chain-juma',name:'Chain Juma',type:'keepup',target:7,
        earlyWindowDays:0,delayAllowanceDays:0,
        logs:[friBase - 7 * 86400000],durationMinutes:20,priority:0,
        allowedWeekdays:[5],allowedTimeStart:13 * 60 + 30,allowedTimeEnd:15 * 60 + 15
      };
      // This optional subject is stored in the reverse direction: it follows
      // Shower. Completing it earlier today must not impose a past ceiling on
      // the separate Shower occurrence required by Juma.
      const optionalSuccessor = {
        hid:'chain-optional',name:'Optional successor',type:'keepup',target:11,
        logs:completedOptionalSuccessor ? [friBase] : [friBase - 12 * 86400000],
        durationMinutes:5,priority:3,
        scheduleLinks:[{
          anchorHid:'chain-shower',direction:'after',adjacency:'direct',requireSameDay:false
        }]
      };
      const RealDate = Date;
      function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(now); }
      FrozenDate.now = ()=>now;
      FrozenDate.parse = RealDate.parse;
      FrozenDate.UTC = RealDate.UTC;
      Object.setPrototypeOf(FrozenDate,RealDate);
      FrozenDate.prototype = RealDate.prototype;
      const originalDate = globalThis.Date;
      globalThis.Date = FrozenDate;
      let timeline = [];
      let plannerSolveStatus = null;
      let daySolves = [];
      try{
        saveSortSettings(settings);
        if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
        save([exercise,shower,juma,optionalSuccessor]);
        const data = load();
        const week = useExact && typeof buildWeekAgendaAsync === 'function'
          ? await buildWeekAgendaAsync(data,settings,1)
          : buildWeekAgenda(data,settings,1);
        timeline = (week.days[0] && week.days[0].timeline) || [];
        plannerSolveStatus = week.plannerSolveStatus || null;
        daySolves = week.plannerDiagnostics && week.plannerDiagnostics.daySolves || [];
      }finally{
        globalThis.Date = originalDate;
      }
      const fills = timeline.filter(row=>row.kind === 'fill');
      const find = hid=>fills.find(row=>row.h && row.h.hid === hid);
      const ex = find('chain-exercise');
      const sh = find('chain-shower');
      const ju = find('chain-juma');
      return {
        label,completedOptionalSuccessor,plannerSolveStatus,daySolves,
        hids:fills.map(row=>row.h && row.h.hid),
        hasExercise:Boolean(ex),hasShower:Boolean(sh),hasJuma:Boolean(ju),
        ordered:Boolean(ex && sh && ju && ex.end <= sh.start + 60000 && sh.end <= ju.start + 60000)
      };
    },{label,useExact,completedOptionalSuccessor});
  }
  for(const [label,useExact] of [['fast',false],['exact',true]]){
    for(const completedOptionalSuccessor of [false,true]){
      const chain = await runRequiredChain(label,useExact,completedOptionalSuccessor);
      const suffix = completedOptionalSuccessor ? 'completed optional successor' : 'uncompleted optional successor';
      assert(chain.hasExercise && chain.hasShower && chain.hasJuma,
        `${label}: required chain is fully placed with ${suffix} (${chain.hids.join(',')}; ${chain.plannerSolveStatus || 'fast'} ${JSON.stringify(chain.daySolves)})`);
      assert(chain.ordered,
        `${label}: Exercise → Shower → Juma order holds with ${suffix} (${chain.hids.join(',')})`);
    }
  }

  console.log('\n[D3] GLPK propagates linked boundaries through travel');
  const travelBoundary = await page.evaluate(async ()=>{
    const friBase = dayStart(new Date(2026,8,25).getTime());
    const now = friBase + (13 * 60 + 19) * 60000;
    const home = {id:'home',name:'Home',lat:40,lng:-75};
    const mosque = {id:'mosque',name:'Mosque',lat:40.01,lng:-75.01};
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:true,
      availabilityMinutes:Array(7).fill(480),availabilityOverrides:{},
      blockedTimes:[{label:'morning',days:[],start:0,end:13 * 60 + 19,locationId:'home'}],
      locations:[home,mosque],
      travel:{
        'home|mosque':{seconds:12 * 60,metres:3000,provider:'test'},
        'mosque|home':{seconds:12 * 60,metres:3000,provider:'test'}
      },
      defaultTravelMode:'driving',
      showDueHabitsInAgenda:true,showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,showPlannedItemsInAgenda:true
    };
    settings.availabilityOverrides[dateKey(friBase)] = 480;
    const lunch = {
      hid:'travel-lunch',name:'Lunch',type:'keepup',target:1,
      logs:[friBase - 86400000],durationMinutes:15,priority:1,
      allowedTimeStart:13 * 60,allowedTimeEnd:15 * 60 + 8,
      locationIds:['home']
    };
    const exercise = {
      hid:'travel-exercise',name:'Exercise',type:'keepup',target:1,
      logs:[friBase - 86400000],durationMinutes:45,priority:1,
      preferredTimeStart:17 * 60,preferredTimeEnd:23 * 60,
      locationIds:['home']
    };
    const shower = {
      hid:'travel-shower',name:'Shower',type:'keepup',target:2.5,
      earlyWindowDays:3,logs:[friBase - 86400000],durationMinutes:5,priority:2,
      locationIds:['home'],
      scheduleLinks:[
        {anchorHid:'travel-exercise',direction:'after',adjacency:'direct',requireSameDay:true},
        {anchorHid:'travel-juma',direction:'before',adjacency:'sometime',requireSameDay:true},
        {anchorHid:'travel-haircut',direction:'after',adjacency:'direct',requireSameDay:true}
      ]
    };
    const haircut = {
      hid:'travel-haircut',name:'Haircut',type:'reduce',target:40,
      earlyWindowDays:7,logs:[friBase - 7 * 86400000],durationMinutes:60,priority:2,
      locationIds:['home']
    };
    const juma = {
      hid:'travel-juma',name:'Juma',type:'keepup',target:7,
      logs:[friBase - 7 * 86400000],durationMinutes:20,priority:0,
      allowedWeekdays:[5],allowedTimeStart:13 * 60 + 15,allowedTimeEnd:15 * 60 + 15,
      locationIds:['mosque']
    };
    const meeting = {
      hid:'travel-meeting',name:'Meeting',type:'task',target:null,
      dueDate:friBase,eventTime:friBase + 15 * 60 * 60000,
      durationMinutes:30,priority:1
    };
    const RealDate = Date;
    function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(now); }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    try{
      saveSortSettings(settings);
      if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
      save([lunch,exercise,shower,haircut,juma,meeting]);
      const week = await buildWeekAgendaAsync(load(),settings,1);
      const fills = (week.days[0] && week.days[0].timeline || [])
        .filter(row=>row.kind === 'fill');
      const find = hid=>fills.find(row=>row.h && row.h.hid === hid);
      const ex = find('travel-exercise');
      const sh = find('travel-shower');
      const ju = find('travel-juma');
      return {
        plannerSolveStatus:week.plannerSolveStatus || null,
        daySolves:week.plannerDiagnostics && week.plannerDiagnostics.daySolves || [],
        hids:fills.map(row=>row.h && row.h.hid),
        hasExercise:Boolean(ex),hasShower:Boolean(sh),hasJuma:Boolean(ju),
        showerBeforeJuma:Boolean(sh && ju && sh.end <= ju.start),
        travelGap:sh && ju ? Math.round((ju.start - sh.end) / 60000) : null,
        jumaMinute:ju ? Math.round((ju.start - friBase) / 60000) : null
      };
    }finally{
      globalThis.Date = originalDate;
    }
  });
  assert(travelBoundary.hasExercise && travelBoundary.hasShower && travelBoundary.hasJuma,
    'GLPK keeps the required linked chain after the clock advances ('
      + JSON.stringify(travelBoundary) + ')');
  assert(travelBoundary.showerBeforeJuma && travelBoundary.travelGap >= 12,
    'Shower remains before Juma with its travel gap (' + JSON.stringify(travelBoundary) + ')');
  assert(travelBoundary.jumaMinute >= 14 * 60 + 35 && travelBoundary.jumaMinute < 14 * 60 + 40,
    'Juma uses the propagated travel-adjusted boundary (' + JSON.stringify(travelBoundary) + ')');

  console.log('\n[D4] GLPK keeps the required chain when the predecessor prefers later');
  async function runEarlyAnchorWindow(label,useExact,optionalSuccessorDue){
    return page.evaluate(async ({label,useExact,optionalSuccessorDue})=>{
      const friBase = dayStart(new Date(2026,8,25).getTime());
      const now = friBase + (13 * 60 + 19) * 60000;
      const home = {id:'home',name:'Home',lat:40,lng:-75};
      const mosque = {id:'mosque',name:'Mosque',lat:40.02,lng:-75.02};
      const settings = {
        ...loadSortSettings(),
        preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:!!useExact,
        availabilityMinutes:Array(7).fill(480),availabilityOverrides:{},
        blockedTimes:[{label:'morning',days:[],start:0,end:13 * 60 + 19,locationId:'home'}],
        locations:[home,mosque],
        travel:{
          'home|mosque':{seconds:12 * 60,metres:4000,provider:'test'},
          'mosque|home':{seconds:12 * 60,metres:4000,provider:'test'}
        },
        defaultTravelMode:'driving',
        showDueHabitsInAgenda:true,showDueTasksInAgenda:true,
        showScheduledTasksInAgenda:true,showPlannedItemsInAgenda:true
      };
      settings.availabilityOverrides[dateKey(friBase)] = 480;
      const exercise = {
        hid:'early-exercise',name:'Early exercise',type:'keepup',target:3,
        earlyWindowDays:1,logs:[friBase - 9 * 86400000],durationMinutes:45,priority:1,
        preferredTimeStart:17 * 60,preferredTimeEnd:23 * 60,locationIds:['home']
      };
      const shower = {
        hid:'early-shower',name:'Early shower',type:'keepup',target:2.5,
        earlyWindowDays:3,logs:[friBase - 86400000],durationMinutes:5,priority:2,
        locationIds:['home'],
        scheduleLinks:[
          {anchorHid:'early-exercise',direction:'after',adjacency:'direct',requireSameDay:true},
          {anchorHid:'early-juma',direction:'before',adjacency:'sometime',requireSameDay:true},
          {anchorHid:'early-haircut',direction:'after',adjacency:'direct',requireSameDay:true}
        ]
      };
      // Not due today. Its direct-after link must not remove the shower
      // occurrence that the scarce anchor still requires.
      const haircut = {
        hid:'early-haircut',name:'Early haircut',type:'reduce',target:40,
        earlyWindowDays:7,logs:[friBase - 7 * 86400000],durationMinutes:60,priority:2,
        locationIds:['home']
      };
      const juma = {
        hid:'early-juma',name:'Early juma',type:'keepup',target:7,
        logs:[friBase - 7 * 86400000],durationMinutes:20,priority:0,
        locationIds:['mosque'],
        scheduleOptions:[
          {id:'early-window',weekdays:[5],start:13 * 60 + 45,end:14 * 60 + 30,locationId:'mosque',sameDayMode:'alternative'},
          {id:'late-window',weekdays:[5],start:14 * 60 + 30,end:15 * 60 + 15,locationId:'mosque',sameDayMode:'alternative'}
        ]
      };
      const optionalSuccessor = {
        hid:'early-optional',name:'Early optional',type:'keepup',target:11,
        logs:optionalSuccessorDue ? [friBase - 20 * 86400000] : [friBase],
        durationMinutes:10,priority:4,locationIds:['home'],
        scheduleLinks:[{
          anchorHid:'early-shower',direction:'after',adjacency:'direct',requireSameDay:false
        }]
      };
      const RealDate = Date;
      function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(now); }
      FrozenDate.now = ()=>now;
      FrozenDate.parse = RealDate.parse;
      FrozenDate.UTC = RealDate.UTC;
      Object.setPrototypeOf(FrozenDate,RealDate);
      FrozenDate.prototype = RealDate.prototype;
      const originalDate = globalThis.Date;
      globalThis.Date = FrozenDate;
      try{
        saveSortSettings(settings);
        if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
        save([exercise,shower,haircut,juma,optionalSuccessor]);
        const data = load();
        const week = useExact && typeof buildWeekAgendaAsync === 'function'
          ? await buildWeekAgendaAsync(data,settings,1)
          : buildWeekAgenda(data,settings,7);
        const fills = ((week.days[0] && week.days[0].timeline) || [])
          .filter(row=>row.kind === 'fill');
        const find = hid=>fills.find(row=>row.h && row.h.hid === hid);
        const ex = find('early-exercise');
        const sh = find('early-shower');
        const ju = find('early-juma');
        return {
          label,optionalSuccessorDue,
          plannerSolveStatus:week.plannerSolveStatus || null,
          hids:fills.map(row=>row.h && row.h.hid),
          hasExercise:Boolean(ex),hasShower:Boolean(sh),hasJuma:Boolean(ju),
          ordered:Boolean(ex && sh && ju && ex.end <= sh.start + 60000 && sh.end <= ju.start + 60000),
          jumaMinute:ju ? Math.round((ju.start - friBase) / 60000) : null,
          omissions:(week.days[0] && week.days[0].linkOmissions || []).map(item=>item && item.reason)
        };
      }finally{
        globalThis.Date = originalDate;
      }
    },{label,useExact,optionalSuccessorDue});
  }
  // One open interval: the predecessor's preferred evening and the anchor's
  // earliest window cannot both be chosen. GLPK has to keep a non-preferred
  // predecessor start so the required chain stays feasible. The optional
  // direct-after successor must not take that chain's place.
  for(const optionalSuccessorDue of [false,true]){
    const early = await runEarlyAnchorWindow('exact',true,optionalSuccessorDue);
    const suffix = optionalSuccessorDue ? 'due optional successor' : 'completed optional successor';
    assert(early.hasExercise && early.hasShower && early.hasJuma,
      `GLPK: required chain stays with an early anchor window and ${suffix} (${JSON.stringify(early)})`);
    assert(early.ordered,
      `GLPK: Exercise → Shower → Juma holds with ${suffix} (${JSON.stringify(early)})`);
    assert(early.jumaMinute != null && early.jumaMinute >= 14 * 60 + 30,
      `GLPK: scarce anchor uses a later window that still admits the chain (${JSON.stringify(early)})`);
  }

  console.log('\n[E] zero early allowance wins over a same-day partner');
  const orCase = await page.evaluate(async ()=>{
    // Monday Aug 3 2026. Shower is a keepup every 4 days, flex 0, last done Sun
    // Aug 2 → next rhythm-due day is Thu Aug 6 (ageOnDay 4). Wed Aug 5 is only
    // ageOnDay 3, so rhythm alone never makes Shower eligible Wednesday. Exercise
    // (every 3 days) is due Wednesday; the link cannot spend an early day
    // when Shower has no early allowance.
    const monBase = dayStart(new Date(2026,7,3).getTime());
    const wedBase = monBase + 2 * 86400000;
    const now = monBase + 9 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:true,
      availabilityMinutes:Array(7).fill(300),
      availabilityOverrides:{},
      blockedTimes:[],locations:[],
      travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    for(let o = 0;o < 7;o += 1){
      settings.availabilityOverrides[dateKey(monBase + o * 86400000)] = 300;
    }
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);

    const shower = {
      hid:'shower',name:'Shower',type:'keepup',target:4,flexibilityDays:0,
      logs:[monBase - 1 * 86400000],durationMinutes:5,priority:1,
      scheduleLinks:[
        {anchorHid:'exercise',direction:'after',adjacency:'sometime',requireSameDay:true}
      ]
    };
    const exercise = {
      hid:'exercise',name:'Exercise',type:'keepup',target:3,flexibilityDays:0,
      logs:[monBase - 1 * 86400000],durationMinutes:40,priority:1
    };

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let showerElig = [];
    let week;
    try{
      save([shower,exercise]);
      const data = load();
      const days = [];
      for(let o = 0;o < 7;o += 1){
        const dayBase = monBase + o * 86400000;
        days.push({dayBase,weekday:new Date(dayBase).getDay(),isToday:o === 0,linkOmissions:[]});
      }
      const cands = data.map((h,i)=>{
        const eligible = new Set();
        days.forEach(d=>{
          if(isWeekCandidate(h,settings,d.dayBase,d.weekday))eligible.add(d.dayBase);
        });
        return {h,i,eligible,priority:1,urgency:40};
      });
      applyPersistentLinkEligibility(cands,days,settings);
      showerElig = [...(cands.find(c=>c.h.hid === 'shower').eligible || new Set())].map(dateKey);
      week = typeof buildWeekAgendaAsync === 'function'
        ? await buildWeekAgendaAsync(data,settings,7)
        : buildWeekAgenda(data,settings,7);
    }finally{
      globalThis.Date = originalDate;
    }
    const fillsOn = (dayBase)=>{
      const day = week.days.find(d=>d.dayBase === dayBase);
      return ((day && day.timeline) || []).filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
    };
    const wed = fillsOn(wedBase);
    return {
      showerElig,
      wedHasShower:wed.includes('shower'),
      wedHasExercise:wed.includes('exercise'),
      exerciseBeforeShower:wed.indexOf('exercise') >= 0 && wed.indexOf('shower') >= 0
        && wed.indexOf('exercise') < wed.indexOf('shower'),
      wed
    };
  });
  assert(!orCase.showerElig.includes('2026-08-05'),
    'zero-flex Shower stays ineligible Wednesday despite the Exercise link (' + orCase.showerElig.join(',') + ')');
  assert(orCase.showerElig.includes('2026-08-06'),
    'OR: rhythm-due Thursday stays eligible (link does not replace cadence)');
  assert(orCase.wedHasExercise && !orCase.wedHasShower,
    'GLPK places Exercise without inventing an early Shower on Wednesday (' + orCase.wed.join(',') + ')');
  assert(!orCase.wedHasShower,'link repair cannot resurrect an out-of-flex occurrence');

  console.log('\n[F] multi-parent right-after (exercise OR haircut → shower)');
  const multiParent = await page.evaluate(async ()=>{
    const today = dayStart(Date.now());
    const now = today + 9 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:false,
      availabilityMinutes:Array(7).fill(180),
      availabilityOverrides:{[dateKey(today)]:180},
      blockedTimes:[],
      locations:[],
      travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
    const exercise = {
      hid:'ex',name:'Exercise',type:'keepup',target:7,logs:[],
      durationMinutes:30,priority:1
    };
    const haircut = {
      hid:'hc',name:'Haircut',type:'keepup',target:7,logs:[today - 86400000],
      durationMinutes:30,priority:1,
      // Not due today — only exercise present for the single-parent path.
      allowedWeekdays:[(new Date(today).getDay() + 1) % 7]
    };
    const shower = {
      hid:'sh',name:'Shower',type:'keepup',target:7,logs:[],
      durationMinutes:15,priority:1,
      scheduleLinks:[
        {anchorHid:'ex',direction:'after',adjacency:'direct',requireSameDay:false},
        {anchorHid:'hc',direction:'after',adjacency:'direct',requireSameDay:false}
      ]
    };
    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let single = null;
    let both = null;
    let graphOk = null;
    try{
      graphOk = validateScheduleLinkGraph([exercise,haircut,shower]);
      save([exercise,haircut,shower]);
      let week = buildWeekAgenda(load(),loadSortSettings(),1);
      const fills = (week.days[0].timeline || []).filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
      single = {
        order:fills,
        afterEx:fills.indexOf('ex') >= 0 && fills.indexOf('sh') >= 0
          && fills.indexOf('ex') < fills.indexOf('sh'),
        hasHc:fills.includes('hc')
      };
      // Both parents due today — plan must stay feasible (OR adjacency).
      const haircutToday = {...haircut,logs:[],allowedWeekdays:null};
      save([exercise,haircutToday,shower]);
      week = buildWeekAgenda(load(),loadSortSettings(),1);
      const fillsBoth = (week.days[0].timeline || []).filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
      const shIdx = fillsBoth.indexOf('sh');
      const nextToEx = fillsBoth.indexOf('ex') >= 0 && shIdx === fillsBoth.indexOf('ex') + 1;
      const nextToHc = fillsBoth.indexOf('hc') >= 0 && shIdx === fillsBoth.indexOf('hc') + 1;
      both = {
        order:fillsBoth,
        hasShower:fillsBoth.includes('sh'),
        adjacentToOne:nextToEx || nextToHc,
        allThree:fillsBoth.includes('ex') && fillsBoth.includes('hc') && fillsBoth.includes('sh')
      };
    }finally{
      globalThis.Date = originalDate;
    }
    return {graphOk,single,both};
  });
  assert(multiParent.graphOk && multiParent.graphOk.ok,'multi-parent right-after graph validates');
  assert(multiParent.single && multiParent.single.afterEx && !multiParent.single.hasHc,
    'with only exercise present, shower follows exercise (' + (multiParent.single && multiParent.single.order.join(',')) + ')');
  assert(multiParent.both && multiParent.both.hasShower,
    'with both parents present, shower still places (' + (multiParent.both && multiParent.both.order.join(',')) + ')');
  assert(multiParent.both && multiParent.both.allThree && multiParent.both.adjacentToOne,
    'OR adjacency: shower sits right after at least one parent when both land');

  console.log('\n[G] must-do cadence — Exercise/Shower must not flood daily from overdue Haircut');
  const cadenceCase = await page.evaluate(()=>{
    // Monday Aug 3, 2026 — week Mon→Sun.
    const monBase = dayStart(new Date(2026,7,3).getTime());
    const wedBase = monBase + 2 * 86400000;
    const friBase = monBase + 4 * 86400000;
    const now = monBase + 9 * 3600000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:false,
      availabilityMinutes:Array(7).fill(300),
      availabilityOverrides:{},
      blockedTimes:[],
      locations:[],
      travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    for(let o = 0;o < 7;o += 1){
      settings.availabilityOverrides[dateKey(monBase + o * 86400000)] = 300;
    }
    saveSortSettings(settings);
    if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);

    // Exercise every 3 days, last done Sunday → due Wednesday (not daily).
    const exercise = {
      hid:'exercise',name:'Exercise',type:'keepup',target:3,flexibilityDays:0,
      logs:[monBase - 1 * 86400000],durationMinutes:40,priority:0
    };
    // Haircut reduce overdue — eligible every day until done (open reduce).
    const haircut = {
      hid:'haircut',name:'Haircut',type:'reduce',target:40,flexibilityDays:0,
      logs:[monBase - 50 * 86400000],durationMinutes:60,priority:2
    };
    // Juma Friday-only scarce keepup.
    const juma = {
      hid:'juma',name:'Juma Prayer',type:'keepup',target:7,flexibilityDays:0,
      logs:[monBase - 10 * 86400000],durationMinutes:25,priority:0,
      allowedWeekdays:[5],
      allowedTimeStart:13 * 60 + 30,allowedTimeEnd:15 * 60 + 30
    };
    // Shower every 4 days, last done Fri before Monday → due Mon (age 3; flex 0 → due when age≥4 Tuesday).
    // Links on Shower (user topology): must-do with Exercise, Juma, Haircut.
    const shower = {
      hid:'shower',name:'Shower',type:'keepup',target:4,flexibilityDays:0,
      logs:[monBase - 3 * 86400000],durationMinutes:5,priority:1,
      scheduleLinks:[
        {anchorHid:'exercise',direction:'after',adjacency:'direct',requireSameDay:true},
        {anchorHid:'juma',direction:'before',adjacency:'sometime',requireSameDay:true},
        {anchorHid:'haircut',direction:'after',adjacency:'direct',requireSameDay:true}
      ]
    };

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let week;
    let exerciseElig = [];
    let showerElig = [];
    try{
      save([shower,exercise,haircut,juma]);
      const data = load();
      const days = [];
      for(let o = 0;o < 7;o += 1){
        const dayBase = monBase + o * 86400000;
        days.push({dayBase,weekday:new Date(dayBase).getDay(),isToday:o === 0,linkOmissions:[]});
      }
      const cands = data.map((h,i)=>{
        const eligible = new Set();
        days.forEach(d=>{
          if(isWeekCandidate(h,settings,d.dayBase,d.weekday))eligible.add(d.dayBase);
        });
        return {h,i,eligible,priority:1,urgency:40};
      });
      applyPersistentLinkEligibility(cands,days,settings);
      exerciseElig = [...(cands.find(c=>c.h.hid === 'exercise').eligible || new Set())].map(dateKey);
      showerElig = [...(cands.find(c=>c.h.hid === 'shower').eligible || new Set())].map(dateKey);
      week = buildWeekAgenda(data,settings,7);
    }finally{
      globalThis.Date = originalDate;
    }
    const fillsOn = (dayBase)=>{
      const day = week.days.find(d=>d.dayBase === dayBase);
      return ((day && day.timeline) || []).filter(r=>r.kind === 'fill').map(r=>r.h && r.h.hid);
    };
    const showerDays = week.days
      .filter(d=>(d.timeline || []).some(r=>r.kind === 'fill' && r.h && r.h.hid === 'shower'))
      .map(d=>dateKey(d.dayBase));
    const exerciseDays = week.days
      .filter(d=>(d.timeline || []).some(r=>r.kind === 'fill' && r.h && r.h.hid === 'exercise'))
      .map(d=>dateKey(d.dayBase));
    const wed = fillsOn(wedBase);
    const fri = fillsOn(friBase);
    const haircutDay = week.days.find(d=>
      (d.timeline || []).some(r=>r.kind === 'fill' && r.h && r.h.hid === 'haircut')
    );
    const haircutWithShower = haircutDay
      ? (haircutDay.timeline || []).some(r=>r.kind === 'fill' && r.h && r.h.hid === 'shower')
      : true; // if haircut unplaced, no daily shower requirement from it
    return {
      exerciseElig,
      showerElig,
      exerciseDays,
      showerDays,
      wed,
      fri,
      haircutWithShower,
      haircutPlaced:Boolean(haircutDay)
    };
  });
  assert(cadenceCase.exerciseElig.filter(d=>d >= '2026-08-05').length >= 1,
    'Exercise is eligible on/after its due Wednesday');
  assert(!cadenceCase.exerciseElig.includes('2026-08-03'),
    'Exercise is not reverse-pulled onto Monday solely because Shower/Haircut are open ('
      + cadenceCase.exerciseElig.join(',') + ')');
  assert(cadenceCase.exerciseDays.length <= 2,
    'Exercise does not place daily (' + cadenceCase.exerciseDays.join(',') + ')');
  assert(cadenceCase.showerDays.length <= 4,
    'Shower does not place daily from overdue Haircut alone (' + cadenceCase.showerDays.join(',') + ')');
  assert(cadenceCase.wed.includes('exercise') && cadenceCase.wed.includes('shower'),
    'Exercise day still pulls Shower (' + cadenceCase.wed.join(',') + ')');
  assert(cadenceCase.fri.includes('juma') && cadenceCase.fri.includes('shower'),
    'Juma day still pulls Shower (' + cadenceCase.fri.join(',') + ')');
  assert(cadenceCase.haircutWithShower,
    'Haircut day still has Shower when Haircut lands (or Haircut unplaced)');

  // ══════════════════════════════════════════════════════════════════════
  // J. The per-fill option cap must retain a late successor that can follow
  // a preferred-evening direct predecessor. A dense set of earlier fixed
  // boundaries used to consume Shower's 16-option slice, leaving GLPK with
  // evening Exercise options but no compatible Exercise → Shower pair.
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[J] late preferred predecessor keeps a paired successor option');
  const latePair = await page.evaluate(async ()=>{
    const satBase = new Date(2026,7,22).setHours(0,0,0,0);
    const now = satBase + (14 * 60 + 18) * 60000;
    const settings = {
      ...loadSortSettings(),
      preset:'todayFirst',
      showWeekOnHome:true,
      agendaOptimizer:true,
      availabilityMinutes:Array(7).fill(1000),
      availabilityOverrides:{},
      blockedTimes:[
        {label:'sleep',days:[],start:0,end:14 * 60},
        {label:'night',days:[],start:22 * 60 + 30,end:1440}
      ],
      locations:[],travel:{},
      showDueHabitsInAgenda:true,
      showDueTasksInAgenda:true,
      showScheduledTasksInAgenda:true,
      showPlannedItemsInAgenda:true
    };
    const exercise = {
      hid:'late-pred',name:'Late predecessor',type:'keepup',target:3,
      flexibilityDays:1,logs:[satBase - 10 * 86400000],
      durationMinutes:45,priority:1,
      preferredTimeStart:17 * 60,preferredTimeEnd:22 * 60
    };
    const shower = {
      hid:'late-succ',name:'Paired successor',type:'keepup',target:3,
      flexibilityDays:3,logs:[satBase - 2 * 86400000],
      durationMinutes:5,priority:1,
      scheduleLinks:[{
        anchorHid:'late-pred',direction:'after',adjacency:'direct',requireSameDay:true
      }]
    };
    const fixed = Array.from({length:12},(_,i)=>({
      hid:`late-fixed-${i}`,name:`Fixed ${i}`,type:'keepup',target:1,
      flexibilityDays:0,logs:[satBase - 86400000],durationMinutes:5,priority:0,
      allowedTimeStart:14 * 60 + 20 + i * 13,
      allowedTimeEnd:14 * 60 + 25 + i * 13
    }));

    const RealDate = Date;
    function FrozenDate(...args){
      return args.length ? new RealDate(...args) : new RealDate(now);
    }
    FrozenDate.now = ()=>now;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate,RealDate);
    FrozenDate.prototype = RealDate.prototype;
    const originalDate = globalThis.Date;
    globalThis.Date = FrozenDate;
    let result;
    try{
      saveSortSettings(settings);
      if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
      save([exercise,shower,...fixed]);
      const week = await buildWeekAgendaAsync(load(),settings,2);
      const fills = (week.days[0].timeline || []).filter(row=>row.kind === 'fill');
      const pred = fills.find(row=>row.h && row.h.hid === 'late-pred');
      const succ = fills.find(row=>row.h && row.h.hid === 'late-succ');
      const interloper = pred && succ && fills.some(row=>{
        const hid = row.h && row.h.hid;
        if(!hid || hid === 'late-pred' || hid === 'late-succ')return false;
        return row.start + 60000 >= pred.end && row.end <= succ.start + 60000;
      });
      result = {
        pred:Boolean(pred),succ:Boolean(succ),
        ordered:Boolean(pred && succ && pred.end <= succ.start + 60000),
        noInterloper:!interloper,
        gap:pred && succ ? Math.round((succ.start - pred.end) / 60000) : null
      };
    }finally{
      globalThis.Date = originalDate;
    }
    return result;
  });
  assert(latePair.pred && latePair.succ,
    'GLPK places both members of the late direct pair today (' + JSON.stringify(latePair) + ')');
  assert(latePair.ordered && latePair.noInterloper && latePair.gap <= 90,
    'late successor remains directly after its predecessor (' + JSON.stringify(latePair) + ')');

  // ══════════════════════════════════════════════════════════════════════
  // K. Completed work vs order links & leftover plans (from completed-link-agenda-test.js)
  // ══════════════════════════════════════════════════════════════════════
  for(const useGlpk of FAST_ONLY ? [false] : [false,true]){
    const label = useGlpk ? 'GLPK' : 'Fast';
    console.log(`\n[K - ${label}] completed work vs order links`);
    const out = await page.evaluate(async useGlpk=>{
      localStorage.removeItem('tings_order_constraints_v1');
      localStorage.removeItem('tings_v2');
      const base = dayStart(Date.now());
      const now = base + 9 * 3600000;
      const morning = base + 6 * 3600000;
      const settings = {
        ...loadSortSettings(),
        preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:useGlpk,
        availabilityMinutes:Array(7).fill(300),availabilityOverrides:{},
        blockedTimes:[],locations:[],travel:{},
        showDueHabitsInAgenda:true,showDueTasksInAgenda:true,
        showScheduledTasksInAgenda:true,showPlannedItemsInAgenda:true
      };
      for(let offset = 0;offset < 7;offset += 1){
        settings.availabilityOverrides[dateKey(base + offset * 86400000)] = 300;
      }
      saveSortSettings(settings);
      if(typeof sortSettings !== 'undefined')Object.assign(sortSettings,settings);
      const RealDate = Date;
      function FrozenDate(...args){ return args.length ? new RealDate(...args) : new RealDate(now); }
      FrozenDate.now = ()=>now; FrozenDate.parse = RealDate.parse; FrozenDate.UTC = RealDate.UTC;
      Object.setPrototypeOf(FrozenDate,RealDate); FrozenDate.prototype = RealDate.prototype;
      const originalDate = globalThis.Date;
      globalThis.Date = FrozenDate;
      const todayFills = async()=>{
        const week = useGlpk
          ? await buildWeekAgendaAsync(load(),loadSortSettings(),3)
          : buildWeekAgenda(load(),loadSortSettings(),3);
        const day = week.days[0];
        return ((day && day.timeline) || [])
          .filter(row=>row.kind === 'fill' || row.kind === 'scheduled')
          .map(row=>row.h && row.h.hid);
      };
      const logAt = (hid,ts)=>{
        const data = load();
        const h = data.find(item=>item.hid === hid);
        h.logs = normalizeLogs([...(h.logs || []),makeActualLog(ts)]);
        h.lastLog = latestActualLog(h.logs);
        save(data);
      };
      const result = {};
      try{
        const chain = adjacency=>[
          {hid:'shower',name:'Shower',type:'keepup',target:2,logs:[base - 5 * 86400000],durationMinutes:15,priority:1,flexibilityDays:0},
          {hid:'exercise',name:'Exercise',type:'keepup',target:2,logs:[base - 5 * 86400000],durationMinutes:30,priority:1,flexibilityDays:0,
            scheduleLinks:[{anchorHid:'shower',direction:'after',adjacency,requireSameDay:true}]}
        ];
        save(chain('direct'));
        result.chainBefore = await todayFills();
        logAt('shower',morning);
        result.chainAfterDirect = await todayFills();
        save(chain('sometime'));
        logAt('shower',morning);
        result.chainAfterSometime = await todayFills();

        const reverse = adjacency=>[
          {hid:'shower',name:'Shower',type:'keepup',target:2,logs:[base - 5 * 86400000],durationMinutes:15,priority:1,flexibilityDays:0,
            scheduleLinks:[{anchorHid:'exercise',direction:'before',adjacency,requireSameDay:true}]},
          {hid:'exercise',name:'Exercise',type:'keepup',target:2,logs:[base - 5 * 86400000],durationMinutes:30,priority:1,flexibilityDays:0}
        ];
        save(reverse('sometime'));
        logAt('exercise',morning);
        result.reverseSometime = await todayFills();
        save(reverse('direct'));
        logAt('exercise',morning);
        result.reverseDirect = await todayFills();

        save([
          {hid:'shower',name:'Shower',type:'keepup',target:2,logs:[base - 5 * 86400000],durationMinutes:15,priority:1,flexibilityDays:0,
            scheduleLinks:[{anchorHid:'exercise',direction:'after',adjacency:'sometime',requireSameDay:true}]},
          {hid:'exercise',name:'Exercise',type:'keepup',target:7,logs:[base - 6 * 86400000],durationMinutes:30,priority:1,flexibilityDays:1}
        ]);
        result.pullBefore = await todayFills();
        logAt('shower',morning);
        result.pullAfter = await todayFills();

        save([{
          hid:'bath',name:'Bath',type:'keepup',target:7,
          logs:[base - 5 * 86400000,{ts:base + 10 * 3600000,plan:true},{ts:base + 18 * 3600000,plan:true}],
          durationMinutes:20,priority:1,flexibilityDays:0
        }]);
        result.planBefore = await todayFills();
        logAt('bath',morning);
        result.planAfter = await todayFills();
        result.planLeftover = plannedLogs(load().find(h=>h.hid === 'bath').logs).length;

        save([{
          hid:'study',name:'Study',type:'keepup',target:1,logs:[base - 86400000],
          durationMinutes:120,minChunkMinutes:30,breakable:true,priority:1,flexibilityDays:0
        }]);
        logAt('study',morning);
        const study = load().find(h=>h.hid === 'study');
        study.logs = normalizeLogs(study.logs.map(log=>logTime(log) === morning ? {ts:morning,minutes:30} : log));
        save([study]);
        result.breakableAfterChunk = await todayFills();
      }finally{ globalThis.Date = originalDate; }
      return result;
    },useGlpk);

    assert(out.chainBefore.includes('shower') && out.chainBefore.includes('exercise'),`${label}: both steps of the chain are planned`);
    assert(!out.chainAfterDirect.includes('shower'),`${label}: finished anchor leaves agenda`);
    assert(out.chainAfterDirect.includes('exercise'),`${label}: right-after follow-up survives anchor logged`);
    assert(out.chainAfterSometime.includes('exercise'),`${label}: same-day follow-up survives anchor logged`);
    assert(out.reverseSometime.includes('shower'),`${label}: sometime-before survives anchor done first`);
    assert(!out.reverseDirect.includes('shower'),`${label}: right-before omitted once anchor done`);
    assert(out.pullBefore.includes('shower') && out.pullBefore.includes('exercise'),`${label}: subject pulls anchor onto today`);
    assert(out.pullAfter.includes('exercise'),`${label}: pulled anchor stays after subject logged`);
    assert(out.planBefore.includes('bath'),`${label}: planned habit is on agenda`);
    assert(out.planLeftover > 0,`${label}: habit still carries plan entry for today`);
    assert(!out.planAfter.includes('bath'),`${label}: logged habit leaves agenda despite leftover plan entries`);
    assert(out.breakableAfterChunk.includes('study'),`${label}: partly-done breakable keeps remaining budget`);
  }

  // ══════════════════════════════════════════════════════════════════════
  // L. Linked today-only refresh repairs missing same-day partner (from linked-today-refresh-test.js)
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[L] linked today-only refresh & cadence conflict handling');
  {
    const glpkOk = !FAST_ONLY && await page.evaluate(async()=>{
      if(typeof ensureGlpk !== 'function')return false;
      try{ const g = await ensureGlpk(); return Boolean(g && typeof g.solve === 'function'); }catch(_){ return false; }
    });
    const refreshResult = await page.evaluate(async glpkOk=>{
      const RealDate = Date;
      const now = new RealDate(2026,10,22,7,40).getTime();
      globalThis.Date = class extends RealDate{
        constructor(...args){ super(...(args.length ? args : [now])); }
        static now(){ return now; }
      };
      try{
        localStorage.removeItem('tings_v2');
        localStorage.removeItem('tings_order_constraints_v1');
        const today = dayStart(now), day = offset=>today + offset * 86400000;
        const settings = {
          ...loadSortSettings(),agendaOptimizer:true,
          availabilityMinutes:Array(7).fill(1000),availabilityOverrides:{},
          locations:[],travel:{},blockedTimes:[
            {label:'Sleep',days:[],start:0,end:420},
            {label:'Night',days:[],start:1380,end:1440}
          ]
        };
        const data = normalize([
          {hid:'anchor',name:'Anchor',type:'keepup',target:3,logs:[day(-4)],durationMinutes:45,priority:1},
          {hid:'subject',name:'Subject',type:'keepup',target:3,earlyWindowDays:3,delayAllowanceDays:0,
            logs:[day(-4)],durationMinutes:5,priority:2,
            scheduleLinks:[{anchorHid:'anchor',direction:'after',adjacency:'direct',requireSameDay:true}]},
          {hid:'task',name:'Later task',type:'task',dueDate:day(2),durationMinutes:15,priority:2}
        ]);
        save(data);
        const row = (i,offset,hour,minute=0)=>({
          kind:'fill',i,h:data[i],
          start:day(offset) + (hour * 60 + minute) * 60000,
          end:day(offset) + (hour * 60 + minute + data[i].durationMinutes) * 60000
        });
        const memoDays = Array.from({length:7},(_,offset)=>({
          dayBase:day(offset),plannedAt:now,
          timeline:offset === 0 ? [row(0,0,8)] : offset === 2 ? [row(2,2,10)] : offset === 3 ? [row(0,3,8),row(1,3,8,45)] : [],
          agendaItems:[],usedMinutes:0,remainingMinutes:1000
        }));
        const summarize = week=>({
          status:week.plannerSolveStatus,solves:week.plannerDiagnostics?.daySolves,
          days:week.days.map(d=>(d.timeline || []).filter(r=>r.kind === 'fill')
            .map(r=>({hid:data[r.i].hid,start:r.start,end:r.end})))
        });
        const fast = summarize(buildWeekAgenda(data,settings,7,{skipDropAnnotation:true}));
        let exact = null, refresh = null, again = null, optional = null, conflict = null;
        if(glpkOk){
          exact = summarize(await buildWeekAgendaAsync(data,settings,7,{skipDropAnnotation:true}));
          const opts = {
            dirtyKey:'linked-today-refresh',day0Only:true,reuseIncumbent:true,
            incumbentSolveStatus:'optimal',memoDays,skipDropAnnotation:true
          };
          const repaired = await buildWeekAgendaAsync(data,settings,7,opts);
          refresh = summarize(repaired);
          refresh.retainedFuture = memoDays.slice(1).every((d,index)=>
            JSON.stringify(refresh.days[index + 1]) === JSON.stringify(d.timeline.map(r=>({hid:data[r.i].hid,start:r.start,end:r.end}))));
          again = summarize(await buildWeekAgendaAsync(data,settings,7,{
            ...opts,memoDays:memoDaysFromWeek(repaired),priorPlacements:agendaPriorPlacementsFromWeek(repaired)
          }));
          const optionalData = normalize(data.map(h=>({
            ...h,scheduleLinks:(h.scheduleLinks || []).map(link=>({...link,requireSameDay:false}))
          })));
          save(optionalData);
          optional = summarize(await buildWeekAgendaAsync(optionalData,settings,7,{...opts,dirtyKey:'optional-today-refresh'}));
          const conflictData = normalize(data.map(h=>h.hid === 'subject'
            ? {...h,target:3,earlyWindowDays:0,logs:[day(-4)],lastLog:day(-4)} : h));
          save(conflictData);
          const conflictMemo = memoDays.map((d,index)=>({...d,timeline:index === 1 ? [row(1,1,9)] : d.timeline}));
          conflict = summarize(await buildWeekAgendaAsync(conflictData,settings,7,{
            ...opts,dirtyKey:'cadence-conflict-refresh',memoDays:conflictMemo
          }));
        }
        return {fast,exact,refresh,again,optional,conflict};
      }finally{ globalThis.Date = RealDate; }
    },glpkOk);

    for(const [mode,week] of Object.entries(refreshResult)){
      if(!week)continue;
      if(mode === 'optional'){
        assert(!week.days[0].some(r=>r.hid === 'subject'),'optional ordering keeps subject assigned later');
        assert(week.days[3].some(r=>r.hid === 'subject'),'optional ordering retains later occurrence');
        assert(week.solves.length === 1,'optional ordering keeps today-only refresh');
        continue;
      }
      const rows = week.days[0];
      const anchor = rows.find(r=>r.hid === 'anchor');
      const subject = rows.find(r=>r.hid === 'subject');
      assert(Boolean(anchor),`${mode}: anchor stays on today`);
      assert(Boolean(subject),`${mode}: required subject placed today despite later memo occurrence`);
      assert(subject && anchor && subject.start === anchor.end,`${mode}: subject follows anchor directly`);
      assert(rows.filter(r=>r.hid === 'subject').length === 1,`${mode}: no duplicate subject today`);
      assert(week.days.flat().filter(r=>r.hid === 'task').length === 1,`${mode}: future one-shot task not duplicated`);
      if(mode === 'refresh')assert(week.retainedFuture,'repair preserves future rows and clocks when cadence allows');
      if(mode === 'conflict'){
        const occurrences = week.days.flat().filter(r=>r.hid === 'subject');
        for(let index = 1;index < occurrences.length;index += 1){
          assert(Math.round((occurrences[index].start - occurrences[index - 1].start) / 86400000) >= 3,
            'conflicting memo occurrence replanned to preserve cadence');
        }
        assert(week.solves.length > 1,'cadence conflict reopens the week');
      }
      for(const dayRows of week.days){
        if(dayRows.some(r=>r.hid === 'anchor')){
          assert(dayRows.some(r=>r.hid === 'subject'),`${mode}: later anchors keep required subject`);
        }
      }
    }
    if(refreshResult.again){
      assert(JSON.stringify(refreshResult.again.days.slice(1)) === JSON.stringify(refreshResult.refresh.days.slice(1)),
        'healthy subsequent refresh keeps future clocks unchanged');
      assert(refreshResult.again.solves.length === 1,'healthy subsequent refresh solves only today');
      assert(refreshResult.again.solves[0].status === 'reused','healthy subsequent refresh replays incumbent');
    }
  }

  console.log('\n[Z] a time chosen by hand is the only one that day');
  for(const [direction,adjacency] of [['before','sometime'],['after','sometime'],['before','direct'],['after','direct']]){
    const days = await page.evaluate(async({direction,adjacency,fast})=>{
      const base = dayStart(Date.now()), at = (n,minute)=>{ const d = new Date(base); d.setDate(d.getDate() + n); return d.getTime() + minute * 60000; };
      save(normalize([
        {hid:'set',name:'Set',type:'keepup',target:1,durationMinutes:30,logs:[1,2].map(n=>({ts:at(n,600),plan:true,timed:true}))},
        {hid:'tied',name:'Tied',type:'keepup',target:1,durationMinutes:20,logs:[],scheduleLinks:[{anchorHid:'set',direction,adjacency,requireSameDay:true,minGapMinutes:0}]}
      ]));
      const week = fast ? buildWeekAgenda(load(),sortSettings,3) : await buildWeekAgendaAsync(load(),sortSettings,3,{dirtyKey:`once-${direction}-${adjacency}`});
      return week.days.slice(1,3).map(day=>['set','tied'].map(hid=>(day.timeline || []).filter(row=>row.h && row.h.hid === hid).map(row=>[row.start,row.end])));
    },{direction,adjacency,fast:FAST_ONLY});
    assert(days.every(([set,tied])=>set.length === 1 && tied.length === 1 && (direction === 'before' ? tied[0][1] <= set[0][0] : tied[0][0] >= set[0][1])),
      `${direction} ${adjacency}: planned once, and in order (${JSON.stringify(days)})`);
  }

  // ══════════════════════════════════════════════════════════════════════
  // M. Required partners on opposite sides of the day. "After Gym" and
  // "before Visit" cannot both hold once Gym is evening-only: no slot meets
  // both, the exact model had no solution and both engines dropped the item.
  // ══════════════════════════════════════════════════════════════════════
  console.log('\n[M] either/or partners that cannot both be met');
  {
    const split = await page.evaluate(async useExact=>{
      const RealDate = Date;
      const base = new RealDate(2026,7,7).getTime();   // a Friday
      const minute = n=>base + n * 60000;
      const out = {};
      try{
        for(const [name,clock,work] of [
          ['midday',11 * 60 + 36,false],['midday with protected work',11 * 60 + 36,true],
          ['visit over',15 * 60,false]
        ]){
          const now = minute(clock);
          globalThis.Date = class extends RealDate{
            constructor(...args){ super(...(args.length ? args : [now])); }
            static now(){ return now; }
          };
          localStorage.removeItem('tings_v2');
          localStorage.removeItem('tings_order_constraints_v1');
          const settings = {...loadSortSettings(),agendaOptimizer:true,
            availabilityMinutes:Array(7).fill(1440),availabilityOverrides:{},
            locations:[],travel:{},blockedTimes:[{label:'Sleep',days:[],start:0,end:420}]};
          const ago = n=>base - n * 86400000 + 43200000;
          const data = normalize([
            {hid:'wash',name:'Wash',type:'keepup',target:2,earlyWindowDays:3,logs:[ago(2)],durationMinutes:10,priority:2,
              scheduleLinks:[
                {anchorHid:'gym',direction:'after',adjacency:'direct',requireSameDay:true},
                {anchorHid:'visit',direction:'before',adjacency:'sometime',requireSameDay:true}
              ]},
            {hid:'gym',name:'Gym',type:'keepup',target:3,logs:[ago(7)],durationMinutes:45,priority:1,
              allowedTimeStart:17 * 60,allowedTimeEnd:23 * 60},
            {hid:'visit',name:'Visit',type:'keepup',target:7,logs:[ago(7)],durationMinutes:20,priority:0,
              allowedWeekdays:[5],allowedTimeStart:12 * 60 + 15,allowedTimeEnd:13 * 60},
            {hid:'nails',name:'Nails',type:'keepup',target:11,logs:[ago(20)],durationMinutes:10,priority:4,
              scheduleLinks:[{anchorHid:'wash',direction:'after',adjacency:'direct',requireSameDay:false}]},
            {hid:'call',name:'Call',type:'keepup',target:2,logs:[ago(5)],durationMinutes:30,priority:2},
            ...(work ? [{hid:'work',name:'Work',type:'keepup',target:1,logs:[ago(1)],breakable:true,
              durationMinutes:480,minChunkMinutes:30,priority:0,allowedTimeStart:9 * 60,allowedTimeEnd:20 * 60}] : [])
          ]);
          save(data);
          const rows = week=>(week.days[0].timeline || []).filter(r=>r.kind === 'fill')
            .map(r=>({hid:r.h.hid,start:Math.round((r.start - base) / 60000),end:Math.round((r.end - base) / 60000)}));
          out[name] = {fast:rows(buildWeekAgenda(load(),settings,7,{skipDropAnnotation:true}))};
          if(useExact){
            const week = await buildWeekAgendaAsync(load(),settings,7,{skipDropAnnotation:true});
            out[name].exact = rows(week);
            out[name].status = week.plannerDiagnostics?.daySolves?.find(s=>s.phase === 'fixed-pack')?.status;
          }
        }
      }finally{ globalThis.Date = RealDate; }
      return out;
    },!FAST_ONLY);
    for(const [name,result] of Object.entries(split)){
      for(const engine of ['fast','exact']){
        const rows = result[engine];
        if(!rows)continue;
        const at = hid=>rows.find(r=>r.hid === hid);
        const wash = at('wash'),gym = at('gym'),visit = at('visit');
        const text = JSON.stringify(rows);
        assert(wash && gym,`${engine}, ${name}: the linked item and the evening partner are both planned (${text})`);
        assert(wash && ((visit && wash.end <= visit.start) || (gym && wash.start === gym.end)),
          `${engine}, ${name}: one side of the link is honored`);
        if(name === 'midday' || (engine === 'exact' && name !== 'visit over')){
          assert(wash && visit && wash.end <= visit.start,`${engine}, ${name}: the earlier chance is used first`);
        }
      }
      if(result.status)assert(result.status === 'optimal',`${name}: the exact plan has a solution (${result.status})`);
    }
  }

  assert(errors.length === 0,'no page errors' + (errors.length ? ': ' + errors.join('; ') : ''));
  await browser.close();
  console.log(`\n${pass} passed, ${fail} failed`);
  if(fail)process.exit(1);
})().catch(error=>{
  console.error(error);
  process.exit(1);
});
