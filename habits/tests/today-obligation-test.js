// Reconcile the saved obligations against Home, independently of solver candidates.
const assert = require('node:assert/strict');
const { chromium, BASE, glpkAvailable } = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({timezoneId:'America/New_York',serviceWorkers:'block'});
    await page.goto(BASE,{waitUntil:'networkidle'});
    const glpk = await glpkAvailable(page);
    const results = await page.evaluate(async glpk=>{
      const now = new Date(2026,11,23,7,47).getTime();
      const RealDate = Date;
      globalThis.Date = class extends RealDate {
        constructor(...args){ super(...(args.length ? args : [now])); }
        static now(){ return now; }
      };
      try{
        const today = dayStart(now), yesterday = offsetCalendarDay(today,-1);
        const settings = {...loadSortSettings(),preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:true,
          homeCityName:'New York',homeCityLat:40.71,homeCityLng:-74.01,locations:[],travel:{},
          availabilityMinutes:Array(7).fill(1440),availabilityOverrides:{},
          blockedTimes:[{label:'Sleep',days:[new Date(today).getDay()],start:0,end:464}]};
        saveSortSettings(settings);
        sortSettings = settings;
        const daily = {type:'keepup',target:1,durationMinutes:5,priority:0,logs:[yesterday],
          earlyWindowDays:0,delayAllowanceDays:0,createdAt:offsetCalendarDay(today,-220)};
        const data = normalize([
          {...daily,hid:'dawn',name:'Fajr',allowedTimeStartAnchor:'fajr',
            allowedTimeEndAnchor:'sunrise',allowedTimeEndOffsetMin:-7},
          {...daily,hid:'fixed-window',name:'Morning',allowedTimeStart:378,allowedTimeEnd:457},
          {...daily,hid:'routine',name:'Anytime'},
          {...daily,hid:'long',name:'Six months',type:'reduce',target:180,
            logs:[offsetCalendarDay(today,-180)],durationMinutes:120,allowedTimeStart:360,allowedTimeEnd:420},
          {...daily,hid:'later',name:'Future',target:180,logs:[offsetCalendarDay(today,-179)]},
          {...daily,hid:'done',name:'Done',logs:[today+60000]},
          {...daily,hid:'paused',name:'Paused',snoozedDates:[dateKey(today)]},
          {...daily,hid:'optional',name:'Optional',repeatMode:'opportunity'},
          {...daily,hid:'off',name:'Off day',allowedWeekdays:[new Date(yesterday).getDay()]},
          {...daily,hid:'task',name:'Due task',type:'task',dueDate:today,logs:[],
            allowedTimeStart:378,allowedTimeEnd:457}
        ]);
        save(data);
        const result = [];
        for(const exact of glpk ? [false,true] : [false]){
          const week = exact ? await buildWeekAgendaAsync(data,settings,3) : buildWeekAgenda(data,settings,3);
          _homeRenderedWeek = week;
          const ids = day=>day.timeline.filter(row=>row.kind === 'fill').map(row=>data[row.i].hid);
          const placed = ids(week.days[0]);
          const missed = collectDroppedItems(data,settings,placed,now);
          const unplaced = collectUnplacedAgendaItems(data,settings,missed,now);
          const audit = ()=>buildDayCapacityScorecard(data,settings,today,now,{weekMode:true,weekSnapshot:week});
          const report = audit();
          const copied = formatDayCapacityScorecardText(report,'today','');
          report.sharedDisplay = buildSharedDisplayAuditReport();
          renderDayCapacityScorecard(report);
          const row = {exact,optimized:week.optimized && week.plannerSolveStatus,placed,tomorrow:ids(week.days[1]),missed:missed.map(r=>r.hid),
            unplaced:unplaced.map(r=>r.hid),audit:report.unplacedItems.map(r=>data[r.i].hid),
            coverage:report.eligibleCoverage,trace:report.plannerTrace.find(r=>r.name==='Fajr')?.status,
            copied:copied.includes('UNPLACED / Fajr'),
            shown:document.querySelector('#day-capacity-content .capacity-unplaced')?.textContent.includes('Fajr')};
          // Arm from last night's saved week even if there was no legal
          // slot this morning. Test both the real anchors and the reported clocks.
          const prefs = {enabled:true,items:Object.fromEntries(data.map(h=>['item:'+h.hid,
            {missed:'alarm',missedLeadMinutes:5,start:'notification',end:'alarm'}]))};
          const warnings = (at,items=data,options=prefs,plan=week)=>nativeReminderEvents(
            plan,items,settings,options,at).filter(e=>e.dayKey===dateKey(today));
          const night = yesterday+21*3600000;
          plannerPerfResetTryPlace();
          const early = warnings(night);
          const fallback = early.find(e=>e.owner==='item:dawn');
          const clock = early.find(e=>e.owner==='item:fixed-window');
          const cutoff = resolveHabitTimeField(data[0],'allowedTimeEnd',today);
          const completed = structuredClone(data);
          completed[0].logs.push(today+380*60000);
          completed[0].lastLog = today+380*60000;
          const off = structuredClone(prefs);
          off.items['item:dawn'].dates = {[dateKey(today)]:{missed:'off'}};
          row.alarm = {
            delivery:fallback?.delivery,lead:fallback?.agendaAt-fallback?.at,
            dynamic:fallback?.agendaAt===today+Math.floor((cutoff-5)/5)*300000+1,
            exact:clock?.at===today+445*60000+1,
            count:early.filter(e=>e.owner==='item:dawn').length,
            current:warnings(today+390*60000).some(e=>e.key===fallback?.key && e.at===fallback?.at),
            late:warnings(now).some(e=>e.owner==='item:dawn'),
            done:warnings(today+390*60000,completed).some(e=>e.owner==='item:dawn'),
            off:warnings(night,data,off).some(e=>e.owner==='item:dawn'),
            calls:_plannerPerfTryPlace
          };
          render({__optimizedWeek:week});
          const pill = document.querySelector('#list .dropped-pill');
          row.indicator = pill?.textContent;
          pill?.click();
          row.sheet = document.querySelector('#slipped-content [data-hid="dawn"][data-unplaced] small')?.textContent;
          closeSheet('slipped-sheet');
          // Previously displayed work belongs in Missed only, including hidden rows.
          const prior = {hids:{dawn:{first:today,lastLogAtFirst:yesterday}},
            expectations:{[dateKey(today)]:{hids:['dawn']}}};
          const previous = collectMissedFromSnapshot(data,placed,prior,{},now);
          row.previous = previous.map(r=>r.hid);
          row.duplicate = collectUnplacedAgendaItems(data,settings,previous,now).some(r=>r.hid==='dawn');
          // A scheduler-only row cannot stand in for a card that Home dropped.
          week.days[0].homeDisplayedTimeline = [];
          row.hidden = collectUnplacedAgendaItems(data,settings,[],now).some(r=>r.hid==='routine');
          row.hiddenAudit = audit().unplacedItems.some(r=>data[r.i].hid==='routine');
          // Simulate an empty solver result, including a partially satisfied
          // daily quota. A second occurrence is due despite a log today.
          const repeated = normalize([{...daily,hid:'twice',name:'Twice',target:0.5,logs:[today+60000]}]);
          _homeRenderedWeek = {days:[{...week.days[0],timeline:[],homeDisplayedTimeline:[]}]};
          row.repeated = collectUnplacedAgendaItems(repeated,settings,[],now).map(r=>r.hid);
          row.repeatMinutes = buildDayCapacityScorecard(repeated,settings,today,now,
            {weekMode:true,weekSnapshot:_homeRenderedWeek}).unplacedItems[0]?.remainingMinutes;
          // Test long rhythms without deriving the expected due set from the
          // scheduler. Include both sides of the boundary across DST.
          const days = [7,30,60,90,180,183];
          const sparse = normalize(days.flatMap(target=>[-1,0,1].map(delta=>({
            ...daily,target,hid:'gap-'+target+'-'+(delta+1),name:'Gap '+target+' '+delta,
            logs:[offsetCalendarDay(today,-target-delta)],priority:2,
            allowedTimeStart:378,allowedTimeEnd:457,delayAllowanceDays:2
          }))).concat([
            {...daily,hid:'monthly',name:'Monthly',target:30,allowedMonthDays:[23],
              logs:[new Date(2026,10,23,10).getTime()],allowedTimeStart:378,allowedTimeEnd:457},
            {...daily,hid:'two-month',name:'Every two months',target:60,allowedMonthDays:[23],
              logs:[new Date(2026,9,23,10).getTime()],allowedTimeStart:378,allowedTimeEnd:457},
            {...daily,hid:'unlogged',name:'First',target:90,logs:[],allowedTimeStart:378,allowedTimeEnd:457},
            {...daily,hid:'planned',name:'Planned',target:90,logs:[yesterday,makePlanLog(today)],
              allowedTimeStart:378,allowedTimeEnd:457},
            {...daily,hid:'due-open',name:'Open monthly',target:30,logs:[offsetCalendarDay(today,-30)]}
          ]));
          const build = items=>exact ? buildWeekAgendaAsync(items,settings,3) : buildWeekAgenda(items,settings,3);
          const horizon = await build(sparse);
          _homeRenderedWeek = horizon;
          const sparseIds = day=>day.timeline.filter(r=>r.kind==='fill').map(r=>sparse[r.i].hid);
          const current = sparseIds(horizon.days[0]);
          const suggested = {hids:{},expectations:{[dateKey(today)]:{hids:['gap-60-2','due-open']}}};
          for(const hid of suggested.expectations[dateKey(today)].hids){
            suggested.hids[hid]={first:today,lastLogAtFirst:sparse.find(h=>h.hid===hid).lastLog};
          }
          const lost = collectMissedFromSnapshot(sparse,current,suggested,{},now);
          const absent = collectUnplacedAgendaItems(sparse,settings,lost,now);
          const summary = buildDayCapacityScorecard(sparse,settings,today,now,{weekMode:true,weekSnapshot:horizon});
          const sparsePrefs = {enabled:true,items:{'item:gap-60-1':{missed:'alarm',missedLeadMinutes:15}}};
          const emptyDays = horizon.days.map(day=>({...day,timeline:[]}));
          const alarms = nativeReminderEvents({days:emptyDays},sparse,settings,sparsePrefs,night);
          row.sparse = {
            alarms:alarms.map(e=>[e.dayKey,e.at===today+435*60000+1]),
            optimized:horizon.optimized && horizon.plannerSolveStatus,placed:current,missed:lost.map(r=>r.hid),
            unplaced:absent.map(r=>r.hid),later:sparseIds(horizon.days[1]),
            audit:summary.unplacedItems.map(r=>sparse[r.i].hid),
            future:summary.excludedItems.filter(r=>r.reason.includes('due 2026-12-24')).length,
            checked:summary.excludedItems.length+summary.plannerTrace.length===sparse.length
          };
          const split = normalize([{...daily,hid:'practice',name:'Practice',target:0.5,scheduleOptions:[
            {id:'morning',start:378,end:457,sameDayMode:'alternative'},
            {id:'evening',start:1080,end:1140,sameDayMode:'separate'}
          ]}]);
          _homeRenderedWeek = await build(split);
          const evening = _homeRenderedWeek.days[0].timeline.find(r=>r.kind==='fill');
          const first = collectUnplacedAgendaItems(split,settings,[],now);
          const key = dateKey(today);
          const history = {expectations:{[key]:{hids:['practice'],occurrences:[
            {hid:'practice',occurrenceKey:'practice:'+key+':ordinary',scheduleOptionId:'morning',dropAt:now-1},
            {...evening,hid:'practice',dropAt:now-1}
          ]}}};
          const active = renderedPlannerExpectationMap(split,now,true);
          const morning = collectMissedFromSnapshot(split,['practice'],history,active,now);
          const splitPrefs = {enabled:true,items:{'item:practice':{missed:'alarm',missedLeadMinutes:5}}};
          const splitWarnings = warnings(night,split,splitPrefs,_homeRenderedWeek);
          row.sessionAlarms = splitWarnings.map(e=>e.completion.scheduleOptionId).sort();
          row.sessions = {agenda:evening.scheduleOptionId,unplaced:first.map(r=>r.scheduleOptionId),
            missed:morning.map(r=>r.scheduleOptionId),
            overlap:collectUnplacedAgendaItems(split,settings,morning,now).length};
          result.push(row);
        }
        sortSettings = {...settings,showWeekOnHome:false};
        render({__optimizerFallback:true});
        if(!collectUnplacedAgendaItems(data,sortSettings,[],now).some(r=>r.hid==='dawn')){
          throw new Error('Classic Home omitted the closed window');
        }
        return result;
      }finally{ globalThis.Date = RealDate; }
    },glpk);
    for(const row of results){
      const due = [7,30,60,90,180,183].flatMap(n=>['gap-'+n+'-1','gap-'+n+'-2'])
        .concat(['monthly','two-month','unlogged','planned']);
      if(row.exact){
        assert.match(row.optimized,/^(optimal|feasible)$/);
        assert.match(row.sparse.optimized,/^(optimal|feasible)$/);
      }
      assert.deepEqual(row.sparse.alarms,[['2026-12-23',true]]);
      assert.deepEqual(row.sessionAlarms,['evening','morning']);
      assert.deepEqual(row.sparse.placed,['due-open']);
      assert.deepEqual(row.sparse.missed,['gap-60-2']);
      assert.ok(row.sparse.later.includes('gap-60-2') && row.sparse.later.includes('gap-90-1'));
      assert.deepEqual([...row.sparse.unplaced,...row.sparse.missed].sort(),due.sort());
      assert.deepEqual(row.sparse.audit.sort(),due);
      assert.ok(row.sparse.checked && row.sparse.future===6);
      assert.deepEqual(row.sessions,{agenda:'evening',unplaced:['morning'],missed:['morning'],overlap:0});
      assert.deepEqual(row.placed,['routine']);
      assert.ok(row.tomorrow.includes('dawn') && row.tomorrow.includes('fixed-window'));
      assert.deepEqual(row.missed,[]);
      const absent = ['dawn','fixed-window','long','task'];
      assert.deepEqual(row.unplaced.sort(),absent);
      assert.deepEqual(row.audit.sort(),absent);
      assert.equal(row.trace,'unplaced');
      assert.ok(row.coverage<1 && row.copied && row.shown);
      assert.deepEqual(row.alarm,{delivery:'alarm',lead:300000,dynamic:true,exact:true,
        count:1,current:true,late:false,done:false,off:false,calls:0});
      assert.equal(row.indicator,'4 not placed');
      assert.match(row.sheet,/Window closed.*Blocked by Sleep/);
      assert.deepEqual(row.repeated,['twice']);
      assert.equal(row.repeatMinutes,5);
      assert.deepEqual(row.previous,['dawn']);
      assert.ok(!row.duplicate && row.hidden && row.hiddenAudit);
      console.log('  ok: '+(row.exact ? 'GLPK' : 'Fast')+' due work, independent sessions, audit and drop alarms');
    }
  }finally{ await browser.close(); }
})().catch(err=>{console.error(err);process.exitCode=1;});
