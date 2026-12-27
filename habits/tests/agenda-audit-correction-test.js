const assert = require('assert');
const {chromium,BASE,glpkAvailable,baseHabit,openEveningSettings} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({viewport:{width:320,height:680}});
    await page.goto(BASE);
    await page.waitForFunction(()=>typeof buildWeekAgendaAsync === 'function');
    const data = [
      baseHabit({hid:'flex',name:'Flexible',target:1,durationMinutes:20}),
      baseHabit({hid:'long',name:'Long',target:1,durationMinutes:60}),
      baseHabit({hid:'due',name:'Due',type:'task',target:null,durationMinutes:15}),
      baseHabit({hid:'short',name:'Short',target:1,durationMinutes:15})
    ];
    const settings = openEveningSettings({blockedTimes:[
      {label:'early',days:[],start:0,end:540},{label:'late',days:[],start:620,end:1440}
    ]});
    const glpkOk = await glpkAvailable(page);
    const results = await page.evaluate(async({data,settings,glpkOk})=>{
      const RealDate = Date;
      const base = +new Date(2026,11,22);
      const at = minutes=>base+minutes*60000;
      const now = at(540);
      globalThis.Date = class extends RealDate {
        constructor(...args){super(...(args.length ? args : [now]));}
        static now(){return now;}
      };
      try{
        data.forEach(h=>h.createdAt=base);
        data[2].dueDate=base;
        const pair = data.slice(0,2);
        const out = [];
        for(const exact of glpkOk ? [false,true] : [false]){
          const week = exact ? await buildWeekAgendaAsync(pair,settings,2)
            : buildWeekAgenda(pair,settings,2);
          const day = week.days[0];
          const fill = {i:0,h:pair[0]};
          const row = {...fill,kind:'fill',start:at(570),end:at(590)};
          Object.assign(day,{timeline:[row],homeDisplayedTimeline:[row],usedMinutes:20,remainingMinutes:60});
          const audit = (items,time=now)=>buildDayCapacityScorecard(items,settings,base,time,
            {weekMode:true,weekSnapshot:week});
          const before = JSON.stringify(day);
          const report = audit(pair);
          const unchanged = before === JSON.stringify(day);
          const elapsed = audit(pair,at(595));
          const constrained = audit([{...pair[0],allowedTimeStart:570,allowedTimeEnd:590},pair[1]]);
          const planned = {...pair[0],target:30,planByDate:base,lastLog:base-30*86400000};
          const tomorrow = {...week.days[1],timeline:[],usedMinutes:0,agendaItems:[]};
          const future = buildDayCapacityScorecard([planned],settings,tomorrow.dayBase,now,
            {weekMode:true,weekSnapshot:{days:[day,tomorrow]}});
          const candidates = pair.map((h,i)=>({h,i,eligible:new Set([base])}));
          const state = createDayPlacementState(day,settings);
          const fit = auditFillFitInGap(state,fill,row,20);
          fit.placeKey = 0;
          commitPlacement(state,fill,fit);
          const count = rescueDailyGapFits(candidates,[state],settings);
          day.timeline = day.homeDisplayedTimeline = finalizePlacementRows(state);
          day.usedMinutes = state.usedMinutes;
          const after = audit(pair);
          const clocks = day.timeline.map(r=>[(r.start-base)/60000,(r.end-base)/60000]);
          day.timeline = day.homeDisplayedTimeline = [row];
          day.usedMinutes = 20;
          day.totalMinutes = 70;
          const capped = audit(pair);
          day.totalMinutes = 80;
          week.days[1].timeline = [{kind:'fill',i:2,h:data[2],start:at(1980),end:at(1995)}];
          const mixed = audit(data);
          // Both partners can pull this occurrence early. Completing it on
          // the first partner day closes the window for the second one.
          const prior = base-8*86400000;
          const linked = normalize([
            {hid:'first',name:'First',type:'keepup',target:7,logs:[prior],allowedWeekdays:[6],durationMinutes:30},
            {hid:'second',name:'Second',type:'keepup',target:7,logs:[prior],allowedWeekdays:[1],durationMinutes:30},
            {hid:'shared',name:'Shared',type:'keepup',target:14,logs:[base-2*86400000],
              durationMinutes:15,earlyWindowDays:8,scheduleLinks:[
                {anchorHid:'first',direction:'after',adjacency:'sometime',requireSameDay:true},
                {anchorHid:'second',direction:'before',adjacency:'sometime',requireSameDay:true}
              ]}
          ]);
          const linkedWeek = exact ? await buildWeekAgendaAsync(linked,settings,7)
            : buildWeekAgenda(linked,settings,7);
          const linkedDays = linkedWeek.days.map(d=>d.timeline.filter(r=>r.kind==='fill').map(r=>r.h.hid));
          // A four-day rhythm moved back from tomorrow must also move
          // its following occurrence. Preserve the original pair if that
          // second transfer cannot be made.
          const recurring = {...pair[0],hid:'recurring',target:4,durationMinutes:32,
            lastLog:base-5*86400000,logs:[base-5*86400000],allowedTimeStart:1305,allowedTimeEnd:780};
          const states = linkedWeek.days.map(day=>createDayPlacementState({...day,agendaItems:[]},settings));
          const candidate = {h:recurring,i:0,eligible:new Set(states.map(s=>s.dayBase))};
          beginPlannerSolveCaches([recurring]);
          for(const index of [1,5]){
            const state = states[index];
            const f = {h:recurring,i:0};
            commitPlacement(state,f,tryPlaceOnDay(state,f,{allowNetwork:false}));
            syncDayAgendaItemsFromFills(state);
          }
          const occupied = ()=>states.flatMap((state,index)=>state.fills.map(()=>index));
          const available = states[4].slots;
          states[4].slots = [];
          recoverDueGapCycles([candidate],states,settings);
          const blocked = occupied();
          states[4].slots = available;
          recoverDueGapCycles([candidate],states,settings);
          const corrected = occupied();
          endPlannerSolveCaches();
          const repeated = {...pair[0],hid:'sessions',target:7/6,durationMinutes:40,
            scheduleOptions:[{id:'one',start:540,end:620,sameDayMode:'alternative'},
              {id:'two',start:540,end:620,sameDayMode:'separate'},
              {id:'three',start:1000,end:1080,sameDayMode:'separate'}]};
          const days = linkedWeek.days.map((day,index)=>({...day,usedMinutes:index<6?40:0,
            timeline:index<6?[{kind:'fill',i:0,h:repeated,start:day.dayBase+540*60000,end:day.dayBase+580*60000}]:[]}));
          const quota = buildDayCapacityScorecard([repeated],settings,base,now,{weekMode:true,weekSnapshot:{days}});
          // Two snapshots of the same chain. First an unrelated row takes
          // the direct successor's spot, then the pair takes the first slot
          // and leaves no room for the predecessor.
          const chain = normalize(['before','anchor','after','other'].map((hid,i)=>({
            hid,name:hid,type:'keepup',target:7,logs:[prior],durationMinutes:[30,10,10,20][i],
            scheduleLinks:i===1 ? [{anchorHid:'before',direction:'after',adjacency:'sometime'}]
              : i===2 ? [{anchorHid:'anchor',direction:'after',adjacency:'direct'}] : []
          })));
          beginPlannerSolveCaches(chain);
          const repairs = [2,0].map(missing=>{
            const s = createDayPlacementState({...day,agendaItems:[],totalMinutes:130,
              slots:[{start:at(540),end:at(670)}]},settings);
            const candidate = {i:missing,h:chain[missing],eligible:new Set([base])};
            let cursor = 540;
            for(const i of missing===2 ? [0,1,3] : [1,2,3]){
              const f = {i,h:chain[i]};
              const minutes = f.h.durationMinutes;
              const fit = auditFillFitInGap(s,f,{start:at(cursor),end:at(cursor+minutes)},minutes);
              fit.placeKey = i;
              commitPlacement(s,f,fit);
              cursor += minutes;
            }
            const report = buildPlacementDiagnostics([candidate],s);
            const anchor = s.fills.find(e=>e.fill.i===1);
            anchor.fill.pinned = true;
            recoverTodayLinkedBlock([candidate],[s],settings);
            const retained = s.fills.length===3;
            anchor.fill.pinned = false;
            recoverTodayLinkedBlock([candidate],[s],settings);
            return {retained,staticFit:report.gapAudit.gaps.some(g=>g.feasibleCandidates.length),
              block:report.items[0].shift?.block,violations:persistentLinkViolationsForState(s).size,
              clocks:s.fills.sort((a,b)=>a.fill.i-b.fill.i).map(e=>(e.fit.placeStart-base)/60000)};
          });
          endPlannerSolveCaches();
          out.push({repairs,blocked,corrected,quota:quota.outstandingLoad,exact,optimized:week.optimized,linkedDays,locked:constrained.singleShiftCount,
            future:future.unplacedItems.length,unchanged,shifts:report.singleShiftCount,
            reason:report.unplacedItems[0]?.reason,elapsed:(elapsed.placementGaps[0].start-base)/60000,
            count,clocks,missing:after.unplacedItems.length,capped:capped.singleShiftCount,
            critical:mixed.criticalMissCount,details:mixed.placementGaps.map(g=>g.explanation)});
        }
        return out;
      }finally{globalThis.Date = RealDate;}
    },{data,settings,glpkOk});
    for(const r of results){
      assert(!r.exact || r.optimized);
      assert(r.repairs.every(x=>x.retained && !x.staticFit && !x.violations));
      assert.deepStrictEqual(r.repairs.map(x=>x.block),[[1,2],[0,1,2]]);
      assert.deepStrictEqual(r.repairs.map(x=>x.clocks),[[540,600,610,580],[580,610,620,560]]);
      assert.deepStrictEqual(r.blocked,[1,5]);
      assert.deepStrictEqual(r.corrected,[0,4]);
      assert.strictEqual(r.quota,40);
      assert(r.unchanged && r.shifts===1 && r.reason.includes('Flexible'));
      assert.deepStrictEqual(r.linkedDays[4],['first','shared']);
      assert.deepStrictEqual(r.linkedDays[6],['second']);
      assert.strictEqual(r.linkedDays.flat().filter(id=>id==='shared').length,1);
      assert.strictEqual(r.elapsed,595);
      assert.strictEqual(r.locked,0);
      assert.strictEqual(r.future,0);
      assert(r.count===1 && !r.missing && !r.capped);
      assert.deepStrictEqual(r.clocks,[[540,560],[560,620]]);
      assert(r.critical===1 && r.details.some(text=>text.includes('Due') && text.includes('Short')));
    }
    console.log('PASS — gap repair, hard windows, elapsed time, prior occurrences and mixed misses');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
