// Semantic field scheduler tests. Scripted adapters exercise failures and trust
// boundaries; optional pinned assets exercise actual Needle inference separately.
const {chromium,BASE,waitForAssistant}=require('./helpers/planner-test-helpers');
const fs=require('fs');
let passed=0;
function assert(ok,message){if(!ok)throw new Error(message);passed++;console.log(`  ok: ${message}`);}
(async()=>{
  let browser;try{browser=await chromium.launch({headless:true,channel:'chrome'});}catch(_){browser=await chromium.launch({headless:true});}
  try{
    const page=await browser.newPage({serviceWorkers:'block',timezoneId:'America/New_York',viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(BASE);await waitForAssistant(page);
    await page.evaluate(()=>{
      window.fieldTest={
        seed(){save([{hid:'gym',name:'Gym',type:'keepup',target:7,durationMinutes:45,priority:2,emoji:'🏋️',logs:[{ts:1}],topics:['Original'],pinned:false,breakable:false}]);},
        open(operation='edit',kind='habit'){return assistantFocusOpen({operation,kind,targetId:operation==='edit'?'gym':null,now:new Date('2026-11-01T12:00:00-05:00').getTime()});},
        reply(spec){
          if(spec.family==='families')return {confidence:0.95,function_calls:[{arguments:{evidence:'',outside:''}}]};
          if(spec.family==='completeness')return {confidence:0.95,function_calls:[{arguments:{missing:''}}]};
          if(spec.family==='family-routing')return {confidence:0.95,function_calls:[{arguments:{family:'conversation'}}]};
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
          return {confidence:0.95,function_calls:[{name:spec.tool.name,arguments:{[key]:property.enum?.[0]||''}}]};
        },
        options(extra={}){return {extract:async spec=>fieldTest.reply(spec),rank:async()=>({rankings:[]}),...extra};}
      };
    });
    const everyday=await page.evaluate(async()=>{
      const t=fieldTest,old=window.TingsNative;
      try{
        const date=(year,month,day)=>new Date(year,month-1,day).getTime();
        const run=async(text,base=date(2026,12,12))=>{
          save([{hid:'gym',name:'Gym',type:'task',durationMinutes:30,dueDate:base,logs:[]}]);
          const s=t.open('edit','task');
          const before=JSON.stringify(load());
          for(const query of [].concat(text))await assistantFocusTurn(s,query,t.options());
          if(before!==JSON.stringify(load()))throw Error('Saved without confirmation');
          return {patch:Object.fromEntries(s.changes.map(c=>[c.field,c.field==='dueDate'?dateKey(c.value):c.value])),
            questions:s.unresolved.length,answer:s.answer?.text};
        };
        const browser=await run('Set alarm');
        window.TingsNative={isNative:true};
        const checks=[];
        for(const [request,expected,base] of [
          ['Set alarm',{reminderStart:'alarm'}],
          ['Please turn off the alarm',{reminderStart:'off'}],
          ['Enable notifications',{reminderStart:'notification'}],
          ['Set alarm and change the due date to 1 month later',{reminderStart:'alarm',dueDate:'2027-01-12'}],
          ['Move the deadline two weeks earlier',{dueDate:'2026-11-28'}],
          ['Push the due date back by a month',{dueDate:'2028-02-29'},date(2028,1,31)],
          ['Set the due date in a month',{dueDate:'2026-12-01'}],
          [['Change the due date to 1 month later','Move the deadline one day later'],{dueDate:'2027-01-13'}],
          ['Shorten it by 10 minutes',{durationMinutes:20}],
          ['Cut the duration in half',{durationMinutes:15}],
          [['Add 15 minutes','Make it 5 minutes shorter'],{durationMinutes:40}]
        ]){
          const result=await run(request,base);
          if(result.questions||Object.keys(result.patch).length!==Object.keys(expected).length
            ||Object.keys(expected).some(key=>result.patch[key]!==expected[key]))checks.push({request,result});
        }
        return {browser,checks,clock:await run('Set an alarm at 7am'),invalid:await run('Shorten it by 40 minutes')};
      }finally{window.TingsNative=old;}
    });
    assert(!everyday.checks.length,'relative edits, reminders, compound requests and follow-ups match the preview '+JSON.stringify(everyday.checks));
    assert(/mobile app/.test(everyday.browser.answer)&&!Object.keys(everyday.browser.patch).length,'browser explains native alarm support');
    assert(everyday.clock.answer&&!Object.keys(everyday.clock.patch).length,'a clock alarm never moves the task');
    assert(everyday.invalid.questions&&!Object.keys(everyday.invalid.patch).length,'negative resulting duration asks for clarification');
    // Everything below covers the Needle job pipeline itself: routing, failures,
    // retries and evidence. Everyday wordings are read before Needle, and have
    // their own tests, so they are switched off here.
    await page.evaluate(()=>{window.assistantEverydayPlan=()=>null;});
    const compound=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create');let active=0,max=0;const completed=[];
      const extract=async spec=>{active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,spec.jobId==='name'?20:2));active--;completed.push(spec.jobId||spec.family);return t.reply(spec);};
      const before=JSON.stringify(load());await assistantFocusTurn(s,'Create a habit called Walk, every other day for 30 minutes, weekdays only before sunset. Set priority P1, pin it, use the 🚶 emoji and tag it Health.',t.options({extract}));
      const r=assistantFocusMaterialize(s),parts=rhythmParts(r.target);
      return {r,parts,max,completed,unresolved:s.unresolved,pending:s.pendingFamilies,unchanged:before===JSON.stringify(load()),oneTool:s.trace.filter(x=>x.jobId).every(x=>x.calls.length===1)};
    });
    const opening=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let html='';
      await assistantFocusTurn(s,'Make this 30 minutes',t.options({onProgress(){if(!html)html=assistantFocusReviewHtml(s);}}));
      return html.includes('focus-progress')&&html.includes('Reading')&&!html.includes('data-focus-choice="resume"');
    });
    assert(opening,'the first progress paint shows the meter instead of Continue');
    const editScope=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();
      const seen=[];
      await assistantFocusTurn(s,'Pin it.',t.options({extract:async spec=>{seen.push(spec);return t.reply(spec);}}));
      const jobs=seen.filter(spec=>spec.jobId);
      const isolated=jobs.length===1&&jobs[0].jobId==='pinned'&&jobs[0].system.includes('Edit only Gym.')&&jobs[0].system.includes('Read only Pinned:');
      const task={...load()[0],type:'task',dueDate:new Date('2026-10-17T00:00:00-04:00').getTime()};save([task]);
      const date=t.open('edit','task'),before=JSON.stringify(load());
      await assistantFocusTurn(date,"Let's plan for tomorrow",t.options({rank:async()=>({rankings:[['weatherLocationId','links','topics','reminderTravelLead'].map(id=>({id,score:1}))]})}));
      return isolated&&assistantFocusMaterialize(date).name==='Gym'&&date.changes.length===1&&date.changes[0].field==='dueDate'
        &&!date.unresolved.length&&before===JSON.stringify(load());
    });
    assert(editScope,'Edit reads nominated settings with the focused identity; unrelated retrieval guesses cannot add sibling changes');
    const semanticRouting=await page.evaluate(async()=>{
      const t=fieldTest,phrase='Include a quantitative reading at check-in',runs=[];
      for(const decision of ['accept','decline','invalid-route']){
        t.seed();const s=t.open(),before=JSON.stringify(load()),calls=[];
        const extract=async spec=>{
          calls.push(spec);
          if(spec.family==='families')return {confidence:1,function_calls:[{arguments:{evidence:`effort: ${phrase}`,outside:''}}]};
          if(spec.family==='field-routing'){
            await new Promise(resolve=>setTimeout(resolve,10));
            return {confidence:1,function_calls:[{arguments:{field:decision==='invalid-route'?'nonexistent':'trackValue'}}]};
          }
          if(spec.jobId==='trackValue'&&decision==='decline')return {confidence:1,function_calls:[{arguments:{[Object.keys(spec.tool.parameters.properties)[0]]:''}}]};
          return t.reply(spec);
        };
        await assistantFocusTurn(s,`Pin it, ${phrase}`,t.options({extract,rank:async()=>({rankings:[[{id:'trackValue',score:1}]]})}));
        const untouched=before===JSON.stringify(load()),r=assistantFocusMaterialize(s);
        const route=calls.filter(spec=>spec.family==='field-routing');
        const read=calls.filter(spec=>spec.jobId==='trackValue').at(-1);
        const ok=untouched&&r.pinned&&route.length===1&&route[0].tool.parameters.properties.field.enum.length<=13
          &&(decision==='accept'?r.trackValue&&assistantFocusCanSave(s)&&Object.values(read.tool.parameters.properties)[0].enum.includes(phrase)
            :!r.trackValue&&!assistantFocusCanSave(s)&&s.unresolved.length>0);
        runs.push({decision,ok,changes:s.changes,questions:s.unresolved});
      }
      return runs;
    });
    assert(semanticRouting.every(r=>r.ok),`unknown paraphrases use a bounded field menu, then independent original evidence; declined or invalid decisions block partial saves (${JSON.stringify(semanticRouting)})`);
    const retrievalWork=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open(),queries=[];
      // Include background wording to exercise retrieval rather than the
      // bounded-instruction shortcut covered by assistant-latency-test.
      await assistantFocusTurn(s,'Pin it; keep everything else unchanged.',t.options({rank:async payload=>{queries.push(...payload.queries);return {rankings:[]};}}));
      return queries.length>0&&queries.length===new Set(queries).size&&assistantFocusCanSave(s);
    });
    assert(retrievalWork,'identical context and source excerpts are embedded only once per turn');
    const basicsCoverage=await page.evaluate(async()=>{
      const t=fieldTest,runs=[];
      for(const [prompt,field,wrongFamily] of [
        ['Only on Tuesdays and Thursdays','allowedWeekdays','recurrence'],
        ['Prefer Mondays and Wednesdays','preferredWeekdays','recurrence'],
        ['Make it three times per week','frequency','schedule'],
        ['Block out three quarters of an hour for each session','durationMinutes','effort']
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load());let routes=0;
        await assistantFocusTurn(s,`${prompt}; keep everything else unchanged`,t.options({extract:async spec=>{
          if(spec.family==='families')return {function_calls:[{arguments:{evidence:`${wrongFamily}: ${prompt}`}}]};
          if(spec.family==='completeness')return {function_calls:[{arguments:{missing:`${wrongFamily}: ${prompt}`}}]};
          if(spec.family==='field-routing'){routes++;return {function_calls:[{arguments:{field:'repeatMode'}}]};}
          return t.reply(spec);
        }}));
        const correct=s.changes.every(c=>c.field===field||(field==='frequency'&&['timesPerPeriod','periodDays'].includes(c.field)))&&s.changes.length>0;
        const ready=assistantFocusCanSave(s),untouched=before===JSON.stringify(load());assistantFocusApprove(s);
        const commit=ready&&correct?await assistantFocusCommit(s):null;
        runs.push({prompt,ok:correct&&ready&&untouched&&commit?.ok&&routes===0,changes:s.changes,questions:s.unresolved,routes});
      }
      return runs;
    });
    assert(basicsCoverage.every(row=>row.ok),`completed everyday clauses cannot acquire speculative sibling questions from discovery or completeness (${JSON.stringify(basicsCoverage)})`);
    const missedRouting=await page.evaluate(async()=>{
      const t=fieldTest,phrase='Include a quantitative reading at check-in',runs=[];
      for(const answer of ['effort','','conversation']){
        t.seed();const s=t.open(),before=JSON.stringify(load());let reads=0;
        await assistantFocusTurn(s,`Pin it; ${phrase}`,t.options({extract:async spec=>{
          if(spec.family==='family-routing')return {function_calls:[{arguments:{family:answer}}]};
          if(spec.family==='field-routing')return {function_calls:[{arguments:{field:'trackValue'}}]};
          if(spec.jobId==='trackValue')reads++;
          return t.reply(spec);
        }}));
        runs.push({answer,ok:before===JSON.stringify(load())&&s.changes.some(c=>c.field==='pinned')
          &&(answer==='effort'?reads===1&&assistantFocusMaterialize(s).trackValue&&assistantFocusCanSave(s)
            :answer===''?!assistantFocusCanSave(s)&&!assistantFocusMaterialize(s).trackValue
              :assistantFocusCanSave(s)&&!assistantFocusMaterialize(s).trackValue),questions:s.unresolved});
      }
      return runs;
    });
    assert(missedRouting.every(row=>row.ok),`a missed clause gets a bounded group and field read; abstention blocks partial Save, while explicit background does not (${JSON.stringify(missedRouting)})`);
    const routingRecovery=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let failures=2;
      const options=t.options({extract:async spec=>{
        if(spec.family==='family-routing')return {function_calls:[{arguments:{family:'effort'}}]};
        if(spec.family==='field-routing'){
          if(failures-->0)throw new Error('runtime failed');
          return {function_calls:[{arguments:{field:'trackValue'}}]};
        }
        return t.reply(spec);
      }});
      const before=JSON.stringify(load());
      await assistantFocusTurn(s,'Pin it; Include a quantitative reading at check-in',options);
      const stopped=!assistantFocusCanSave(s)&&Boolean(s.continuationError)&&assistantFocusMaterialize(s).pinned&&!assistantFocusMaterialize(s).trackValue;
      await assistantFocusTurn(s,'',{...options,resume:true});
      return {stopped,untouched:before===JSON.stringify(load()),ready:assistantFocusCanSave(s),trackValue:assistantFocusMaterialize(s).trackValue,error:s.continuationError,questions:s.unresolved,jobs:s.jobs.map(job=>({id:job.id,status:job.status,error:job.error}))};
    });
    assert(routingRecovery.stopped&&routingRecovery.untouched&&routingRecovery.ready&&routingRecovery.trackValue&&!routingRecovery.error,`a failed fallback route keeps sibling proposals, retries once and can Continue without losing its clause (${JSON.stringify(routingRecovery)})`);
    const unresolvedSibling=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();
      await assistantFocusTurn(s,'Pin it; Include a quantitative reading at check-in',t.options({extract:async spec=>{
        if(spec.family==='family-routing')return {function_calls:[{arguments:{family:'effort'}}]};
        if(spec.family==='field-routing')return {function_calls:[{arguments:{field:'trackValue'}}]};
        if(spec.jobId==='trackValue')return {function_calls:[{arguments:{value:''}}]};
        return t.reply(spec);
      }}));
      const asked=s.unresolved.some(issue=>issue.field==='trackValue');
      await assistantFocusTurn(s,'Make it 60 minutes long',t.options());
      const kept=asked&&!assistantFocusCanSave(s)&&s.unresolved.some(issue=>issue.field==='trackValue')&&assistantFocusMaterialize(s).durationMinutes===60;
      await assistantFocusTurn(s,'Enable value tracking',t.options());
      return kept&&assistantFocusCanSave(s)&&assistantFocusMaterialize(s).trackValue&&assistantFocusMaterialize(s).pinned;
    });
    assert(unresolvedSibling,'a missing paraphrased setting stays unresolved across an unrelated edit and clears when its own correction succeeds');
    const effortOwnership=await page.evaluate(async()=>{
      const t=fieldTest,runs=[];
      for(const [prompt,field,value] of [
        ['Leave twenty minutes between two sessions','minGapMinutes',20],
        ['Auto-stop the timer at half an hour','timerAutoStopMinutes',30],
        ['Auto-complete once ten minutes are logged','autoMarkMinutes',10]
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load());
        const rank=async()=>({rankings:[['durationMinutes','habitKind','frequency','timerAutoStopMinutes','autoMarkMinutes','minGapMinutes'].map(id=>({id,score:1}))]});
        await assistantFocusTurn(s,prompt,t.options({rank}));
        const r=assistantFocusMaterialize(s),ready=assistantFocusCanSave(s),untouched=before===JSON.stringify(load());
        const correct=s.changes.length===1&&s.changes[0].field===field&&s.changes[0].value===value&&r.durationMinutes===45&&r.type==='keepup'&&r.target===7;
        assistantFocusApprove(s);const commit=correct&&ready?await assistantFocusCommit(s):null;
        runs.push({prompt,ok:correct&&untouched&&ready&&commit?.ok,changes:s.changes,questions:s.unresolved});
      }
      return runs;
    });
    assert(effortOwnership.every(r=>r.ok),`misleading retrieval cannot turn effort quantities into duration, recurrence or habit-mode changes (${JSON.stringify(effortOwnership)})`);
    const assignmentOwnership=await page.evaluate(async()=>{
      const t=fieldTest;
      for(const [request,field,correction,value] of [
        ['Set duration to three times a week','durationMinutes','Set duration to 20 minutes',20],
        ['Set frequency to 30 minutes','timesPerPeriod','Set frequency to three times a week',3],
        ['Set minimum gap to three times a week','minGapMinutes','Set minimum gap to 15 minutes',15],
        ['Set timer target to three times a week','timerAutoStopMinutes','Set timer target to 25 minutes',25]
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load()),baseline=JSON.stringify(assistantFocusMaterialize(s));
        await assistantFocusTurn(s,request,t.options());
        if(assistantFocusCanSave(s)||JSON.stringify(assistantFocusMaterialize(s))!==baseline||!s.unresolved.some(q=>q.field===field))return {request,changes:s.changes,questions:s.unresolved};
        await assistantFocusTurn(s,correction,t.options());
        if(!assistantFocusCanSave(s)||s.changes.some(c=>c.field!==field && !(field==='timesPerPeriod'&&c.field==='periodDays'))||s.changes.find(c=>c.field===field)?.value!==value||before!==JSON.stringify(load()))return {request,correction,changes:s.changes,questions:s.unresolved};
      }
      return true;
    });
    assert(assignmentOwnership===true,`incompatible values stay with their named field; corrections cannot retain an unintended sibling patch (${JSON.stringify(assignmentOwnership)})`);
    const adjacentFields=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();save([{...load()[0],type:'task',dueDate:new Date('2026-11-02T00:00:00-05:00').getTime()}]);const s=t.open('edit','task');
      await assistantFocusTurn(s,'Set duration to 20 minutes at 6pm',t.options());const r=assistantFocusMaterialize(s);
      return assistantFocusCanSave(s)&&r.durationMinutes===20&&new Date(r.eventTime).getHours()===18&&s.changes.length===2;
    });
    assert(adjacentFields,'a complete assigned quantity leaves a following clock available without requiring a conjunction');
    const createTitles=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      for(const [prompt,title] of [
        ['Add a task to buy milk','buy milk'],
        ['Add a workout habit','workout'],
        ['Walk on weekdays for 20 minutes','Walk'],
        ['Add a habit called Read before bed','Read before bed'],
        ['Add a habit called New Task','New Task'],
        ['Add a habit called Add Water','Add Water'],
        ['Night shift','Night shift'],
        ['New York','New York'],
        ['Call it Carry On','Carry On'],
        ['Call it Not at Night','Not at Night']
      ]){
        t.seed();save([...load(),{hid:'read',name:'Read',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
        const s=t.open('create',prompt.includes('task to')?'task':'habit'),before=JSON.stringify(load());
        await assistantFocusTurn(s,prompt,t.options());const r=assistantFocusMaterialize(s);
        const expectedFields=prompt==='Walk on weekdays for 20 minutes'?['name','allowedWeekdays','durationMinutes','timesPerPeriod','periodDays']:['name'];
        const ready=assistantFocusCanSave(s),unchanged=before===JSON.stringify(load());
        const extras=s.changes.filter(c=>!expectedFields.includes(c.field));
        const commit=ready&&!extras.length?await assistantFocusCommit(s):null;
        results.push({prompt,title:r.name,ok:r.name===title&&ready&&unchanged&&!extras.length&&commit?.ok,questions:s.unresolved,extras});
      }
      return results;
    });
    assert(createTitles.every(r=>r.ok),`create framing and field boundaries preserve literal titles through confirmed saves (${JSON.stringify(createTitles)})`);
    const createFollowup=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create');
      await assistantFocusTurn(s,'Add a journaling habit',t.options());
      await assistantFocusTurn(s,'Make it 10 minutes',t.options());
      const r=assistantFocusMaterialize(s);
      const followup=s.jobs.filter(j=>j.request==='Make it 10 minutes');
      return r.name==='journaling'&&r.durationMinutes===10&&assistantFocusCanSave(s)&&!followup.some(j=>j.id==='name');
    });
    assert(createFollowup,'a create follow-up changes duration without restaging the pronoun as its name');
    const frequencyCount=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create');
      await assistantFocusTurn(s,'Add a soda limit habit, at most one per day',t.options());
      const r=assistantFocusMaterialize(s),parts=rhythmParts(r.target);
      return r.name==='soda limit'&&parts.times===1&&parts.days===1&&assistantFocusCanSave(s);
    });
    assert(frequencyCount,'count plus period nominates the complete frequency without a times keyword');
    const missingCreateTitle=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create');
      await assistantFocusTurn(s,'Add a habit',t.options());
      return !assistantFocusCanSave(s)&&s.unresolved.some(q=>q.field==='name')&&!s.changes.some(c=>c.field==='name');
    });
    assert(missingCreateTitle,'a bare create command asks for a name instead of saving the kind noun');
    const windowOwnership=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      for(const [prompt,field] of [
        ['Not at night','allowedWindow'],
        ['Prefer not at night','preferredWindow']
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load()),baseline=JSON.stringify(assistantFocusMaterialize(s));
        await assistantFocusTurn(s,prompt,t.options());
        results.push({prompt,ok:!assistantFocusCanSave(s)&&s.unresolved.some(q=>q.field===field)
          &&!s.jobs.some(j=>j.id===(field==='preferredWindow'?'allowedWindow':'preferredWindow')||j.id==='places')
          &&before===JSON.stringify(load())&&baseline===JSON.stringify(assistantFocusMaterialize(s)),questions:s.unresolved});
      }
      for(const [prompt,field] of [
        ['Only at night','allowedWindow'],
        ['Prefer at night','preferredWindow']
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load());
        await assistantFocusTurn(s,prompt,t.options());
        const r=assistantFocusMaterialize(s);
        const start=field==='preferredWindow'?r.preferredTimeStart:r.allowedTimeStart;
        const end=field==='preferredWindow'?r.preferredTimeEnd:r.allowedTimeEnd;
        const otherStart=field==='preferredWindow'?r.allowedTimeStart:r.preferredTimeStart;
        results.push({prompt,ok:assistantFocusCanSave(s)&&start===1200&&end===0&&otherStart==null
          &&!s.jobs.some(j=>j.id===(field==='preferredWindow'?'allowedWindow':'preferredWindow')||j.id==='places')
          &&before===JSON.stringify(load()),changes:s.changes,questions:s.unresolved});
      }
      return results;
    });
    assert(windowOwnership.every(r=>r.ok),`negative day-part windows ask and positive nighttime windows stage on their own setting without touching places or sibling windows (${JSON.stringify(windowOwnership)})`);
    const naturalSchedules=await page.evaluate(async()=>{
      const t=fieldTest,runs=[];
      saveSortSettings({...loadSortSettings(),locations:[{id:'home',name:'Home',lat:40,lng:-74}]});
      // 1. Temporal vs locative disambiguation (places must stay silent on "at night"/"in the morning", active on "at Home only").
      for(const [prompt,expectFn] of [
        ['I do this at night only.',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===1200&&r.allowedTimeEnd===0&&!s.jobs.some(j=>j.id==='places'||j.id==='anywhereAllowed')],
        ['I do this in the morning only.',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===360&&r.allowedTimeEnd===720&&!s.jobs.some(j=>j.id==='places'||j.id==='anywhereAllowed')],
        ['I do this at Home only.',(s,r)=>assistantFocusCanSave(s)&&r.locationIds.join()==='home'&&r.anywhereAllowed===false],
        ['I do this at night only. Allowed hours: After 8 PM till 12.',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===1200&&r.allowedTimeEnd===0&&!s.unresolved.length&&!s.jobs.some(j=>j.id==='places')],
        ['I do this at night only. Allowed hours: 9 PM to 11 PM.',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===1260&&r.allowedTimeEnd===1380&&!s.unresolved.length],
        ['I do this in the morning, from 7am to 9am.',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===420&&r.allowedTimeEnd===540&&!s.unresolved.length],
        ['Allowed hours: from 9am to 5',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===540&&r.allowedTimeEnd===1020],
        ['Allowed hours: from 10pm until 2',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===1320&&r.allowedTimeEnd===120],
        ['Allowed hours: 9 to 5 pm',(s,r)=>assistantFocusCanSave(s)&&r.allowedTimeStart===540&&r.allowedTimeEnd===1020],
        ['I do this in the morning. Allowed hours: 8 PM to 10 PM.',(s)=>!assistantFocusCanSave(s)&&s.unresolved.some(q=>q.field==='allowedWindow')],
        ["I'm allowed to do this at any time for all the days of the week, but on Friday I'm allowed to do this only from morning sunrise to noon.",
          (s,r)=>assistantFocusCanSave(s)&&r.allowedWeekdays.join()==='0,1,2,3,4,6'&&r.allowedTimeStart==null&&r.allowedTimeEnd==null
            &&r.scheduleOptions.length===1&&r.scheduleOptions[0].weekdays.join()==='5'&&r.scheduleOptions[0].startAnchor==='sunrise'&&r.scheduleOptions[0].end===720
            &&!s.jobs.some(j=>j.id==='places')],
        ['Weekdays 9am to 5pm, but on Saturday 10am to 2pm.',
          (s,r)=>assistantFocusCanSave(s)&&r.allowedWeekdays.join()==='1,2,3,4,5'&&r.allowedTimeStart===540&&r.allowedTimeEnd===1020
            &&r.scheduleOptions.length===1&&r.scheduleOptions[0].weekdays.join()==='6'&&r.scheduleOptions[0].start===600&&r.scheduleOptions[0].end===840],
        ['Monday to Friday 9am to 5pm, but any time on weekends.',
          (s,r)=>assistantFocusCanSave(s)&&r.allowedWeekdays.join()==='0,6'&&r.allowedTimeStart==null&&r.allowedTimeEnd==null
            &&r.scheduleOptions.length===1&&r.scheduleOptions[0].weekdays.join()==='1,2,3,4,5'&&r.scheduleOptions[0].start===540&&r.scheduleOptions[0].end===1020],
        ['Any time, except on Friday only from sunrise to noon.',
          (s,r)=>assistantFocusCanSave(s)&&r.allowedWeekdays.join()==='0,1,2,3,4,6'&&r.allowedTimeStart==null&&r.allowedTimeEnd==null
            &&r.scheduleOptions.length===1&&r.scheduleOptions[0].weekdays.join()==='5'&&r.scheduleOptions[0].startAnchor==='sunrise'&&r.scheduleOptions[0].end===720]
      ]){
        t.seed();const s=t.open(),before=JSON.stringify(load());
        await assistantFocusTurn(s,prompt,t.options({extract:async spec=>{
          if(spec.family==='families'&&prompt.includes('Allowed hours:'))return {confidence:0.05,function_calls:[{arguments:{evidence:'I do this at night only',outside:'Allowed hours: After 8 PM till 12'}}]};
          return t.reply(spec);
        }}));
        const r=assistantFocusMaterialize(s);
        runs.push({prompt,ok:expectFn(s,r)&&before===JSON.stringify(load()),changes:s.changes,unresolved:s.unresolved});
      }
      // 2. Conditional schedule preserves restricted saved place instead of widening to anywhere.
      save([{hid:'gym',name:'Gym',type:'keepup',target:7,durationMinutes:45,priority:2,logs:[{ts:1}],locationIds:['home'],anywhereAllowed:false}]);
      const restricted=t.open();
      await assistantFocusTurn(restricted,"I'm allowed to do this at any time for all the days of the week, but on Friday I'm allowed to do this only from morning sunrise to noon.",t.options());
      const restrictedRecord=assistantFocusMaterialize(restricted);
      runs.push({prompt:'conditional-preserves-place',ok:assistantFocusCanSave(restricted)&&restrictedRecord.scheduleOptions[0]?.locationId==='home',options:restrictedRecord.scheduleOptions});
      // 3. Natural spoken snooze durations hit the single-call closed fast path.
      const baseNow=new Date('2026-12-06T15:00:00-05:00').getTime();
      for(const [prompt,deltaMs] of [
        ['Snooze for a day.',86400000],
        ['Snooze for a couple of days.',2*86400000],
        ['Snooze for half a day.',12*3600000],
        ['Snooze for one and a half weeks.',10.5*86400000],
        ['Snooze for a fortnight.',14*86400000]
      ]){
        t.seed();const s=assistantFocusOpen({operation:'edit',kind:'habit',targetId:'gym',now:baseNow}),seen=[];
        await assistantFocusTurn(s,prompt,t.options({extract:async spec=>{seen.push(spec.jobId||spec.family);return t.reply(spec);}}));
        const r=assistantFocusMaterialize(s);
        runs.push({prompt,ok:assistantFocusCanSave(s)&&r.snoozedUntil===baseNow+deltaMs&&seen.length===1&&seen[0]==='snoozedUntil',seen,snoozedUntil:r.snoozedUntil});
      }
      // 4. Dead-on-arrival embedding nominations skip wasted model calls.
      t.seed();const s=t.open(),called=[];
      await assistantFocusTurn(s,'I do this at night only; keep everything else unchanged.',t.options({
        rank:async()=>({rankings:[[{id:'snoozedUntil',score:0.9},{id:'reminderTravelLead',score:0.85},{id:'allowedMonthDays',score:0.8}]]}),
        extract:async spec=>{if(spec.jobId)called.push(spec.jobId);return t.reply(spec);}
      }));
      runs.push({prompt:'skip-doa-embeddings',ok:assistantFocusCanSave(s)&&called.join()==='allowedWindow',called});
      return runs;
    });
    assert(naturalSchedules.every(r=>r.ok),`natural schedules, temporal/locative disambiguation, snooze phrases, and dead-on-arrival embedding pruning work cleanly (${JSON.stringify(naturalSchedules.filter(r=>!r.ok))})`);
    const separateOrder=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();save([...load(),{hid:'meeting',name:'Meeting',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      const s=t.open(),before=JSON.stringify(load());
      await assistantFocusTurn(s,'Call it Yoga, after Meeting',t.options());
      return assistantFocusMaterialize(s).name==='Yoga'&&!assistantFocusCanSave(s)
        &&s.unresolved.some(q=>q.field==='scheduleLinks')&&before===JSON.stringify(load());
    });
    assert(separateOrder,'a naming clause cannot silently hide a separate ordering instruction');
    const otherRenameTarget=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      for(const prompt of ['Rename Meeting to Team Sync','Please rename "Meeting" to Team Sync',
        'Can you rename Meeting to Team Sync?','Pin it and rename Meeting to Team Sync']){
        t.seed();save([...load(),{hid:'meeting',name:'Meeting',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
        const s=t.open(),before=JSON.stringify(load());
        await assistantFocusTurn(s,prompt,t.options());
        const commit=await assistantFocusCommit(s);
        results.push({prompt,ok:!s.changes.length&&!assistantFocusCanSave(s)&&!commit.ok
          &&s.unresolved.some(q=>q.field==='request'&&q.question.includes('Open Meeting'))
          &&assistantFocusMaterialize(s).name==='Gym'&&before===JSON.stringify(load()),questions:s.unresolved});
      }
      return results;
    });
    assert(otherRenameTarget.every(r=>r.ok),`an explicit sibling rename cannot stage or save changes to the open item (${JSON.stringify(otherRenameTarget)})`);
    const clockBoundaries=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      for(const [kind,prompt,minute,duration] of [
        ['task','Go to park today at 12 pm and this will be for one and a half hours',720,90],
        ['task','Go to park today at 12 pm and stay for 90 minutes',720,90],
        ['event','Create an event called Park, today at 2 pm and this will be for 45 minutes',840,45]
      ]){
        t.seed();const s=t.open('create',kind),before=JSON.stringify(load());
        await assistantFocusTurn(s,prompt,t.options());const r=assistantFocusMaterialize(s);
        const time=kind==='task'?new Date(r.eventTime).getHours()*60+new Date(r.eventTime).getMinutes():r.appointment?.startMinute;
        const allowed=new Set(['name','dueDate','dueTime','durationMinutes','appointmentStartDate','appointmentStartMinute','appointmentRepeat']);
        const ready=assistantFocusCanSave(s),untouched=before===JSON.stringify(load());
        const unwanted=s.changes.filter(c=>!allowed.has(c.field));
        const saved=ready&&!unwanted.length?await assistantFocusCommit(s):null;
        results.push({kind,time,duration:r.durationMinutes,ready,untouched,unwanted,questions:s.unresolved,saved:saved?.ok,expected:time===minute&&r.durationMinutes===duration});
      }
      return results;
    });
    assert(clockBoundaries.every(r=>r.expected&&r.ready&&r.untouched&&!r.unwanted.length&&r.saved),`clock and duration evidence stay separate through confirmed create (${JSON.stringify(clockBoundaries)})`);
    const competingClocks=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();save([{...load()[0],type:'task'}]);const s=t.open('edit','task');
      await assistantFocusTurn(s,'Start at 12 pm or 1 pm for 90 minutes',t.options());
      return !assistantFocusCanSave(s)&&!s.changes.some(c=>c.field==='dueTime')&&s.unresolved.some(q=>q.field==='dueTime');
    });
    assert(competingClocks,'bounding clock evidence never drops a competing time to manufacture a valid scalar');
    const missingClockDate=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      for(const operation of ['create','edit']){
        t.seed();save([{...load()[0],type:'task',dueDate:null,eventTime:null}]);const s=t.open(operation,'task');
        const before=JSON.stringify(load());
        await assistantFocusTurn(s,operation==='create'?'Call mom at 10am':'Start at 10am',t.options());
        const blocked=!assistantFocusCanSave(s)&&s.unresolved.some(q=>q.field==='dueDate')&&!(await assistantFocusCommit(s)).ok;
        await assistantFocusTurn(s,'Tomorrow',t.options());const r=assistantFocusMaterialize(s);
        const ready=assistantFocusCanSave(s),time=new Date(r.eventTime);
        results.push(blocked&&ready&&time.getHours()===10&&time.getMinutes()===0&&before===JSON.stringify(load())&&(await assistantFocusCommit(s)).ok);
      }
      return results.every(Boolean);
    });
    assert(missingClockDate,'create and edit ask for the missing date instead of saving a clock proposal that cannot persist');
    const continuedCreate=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create','task');
      await assistantFocusTurn(s,'Call mom tomorrow at 10am for 20 minutes',t.options());
      const first=await assistantFocusCommit(s),repeated=await assistantFocusCommit(s);
      if(!first.ok||!repeated.idempotent)return {first,repeated};
      const data=load(),created=data.find(row=>row.hid===first.hid);
      created.logs=[{ts:Date.now()-1000}];created.priority=0;save(data);
      await assistantFocusTurn(s,'Make it 30 minutes long',t.options());
      const preview=assistantFocusMaterialize(s),second=await assistantFocusCommit(s),after=load();
      return second.ok&&s.operation==='edit'&&preview.hid===first.hid&&after.length===2&&after.filter(r=>r.hid===first.hid).length===1
        &&after.find(r=>r.hid===first.hid).durationMinutes===30&&after.find(r=>r.hid===first.hid).priority===0&&after.find(r=>r.hid===first.hid).logs.length===1
        &&after.find(r=>r.hid==='gym').durationMinutes===45;
    });
    assert(continuedCreate===true,`a follow-up after creating an item edits that same saved identity and preserves later logs (${JSON.stringify(continuedCreate)})`);
    const referenceDecision=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();save([{...load()[0],type:'task'}]);const s=t.open('edit','task');
      await assistantFocusTurn(s,'Set due date to tomorrow',t.options());
      const before=JSON.stringify(assistantFocusMaterialize(s));
      await assistantFocusTurn(s,'Actually Friday instead',t.options({extract:async spec=>spec.family==='reference'
        ?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{field:'Another setting'}}]}:t.reply(spec)}));
      return !assistantFocusCanSave(s)&&s.unresolved.some(issue=>issue.field==='request')
        &&JSON.stringify(assistantFocusMaterialize(s))===before&&!s.changes.some(change=>change.field==='allowedWeekdays');
    });
    assert(referenceDecision,'a declined model reference decision asks for scope without a parser fallback or a sibling edit');
    assert(compound.r.name==='Walk'&&compound.parts.times===1&&compound.parts.days===2&&compound.r.durationMinutes===30&&compound.r.allowedTimeEndAnchor==='maghrib'
      &&compound.r.allowedWeekdays.join()==='1,2,3,4,5'&&compound.r.priority===1&&compound.r.pinned&&compound.r.emoji==='🚶'&&compound.r.topics.join()==='Health'
      &&!compound.unresolved.length&&!compound.pending.length&&compound.unchanged&&compound.max===3&&compound.oneTool,'one shared pipeline fills a complex draft, uses one tool per job and caps active work at three');
    const createDefaults=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const settings=loadSortSettings();
      try{
        saveSortSettings({...settings,defaultTarget:2,defaultDurationMinutes:35,taskDefaults:{...settings.taskDefaults,durationMinutes:20}});
        const habit=t.open('create'),task=t.open('create','task');
        const form=assistantFocusOpen({operation:'create',kind:'habit',addForm:{record:{target:3,durationMinutes:50}}});
        const invalidForm=assistantFocusOpen({operation:'create',kind:'habit',addForm:{record:{target:null,durationMinutes:null}}});
        saveSortSettings({...loadSortSettings(),defaultTarget:7,defaultDurationMinutes:90});
        await assistantFocusTurn(habit,'Walk',t.options());
        await assistantFocusTurn(task,'Call mom',t.options());
        await assistantFocusTurn(form,'Read',t.options());
        await assistantFocusTurn(invalidForm,'Stretch',t.options());
        const h=assistantFocusMaterialize(habit),f=assistantFocusMaterialize(form),bad=assistantFocusMaterialize(invalidForm);
        const review=assistantFocusReviewModel(habit);
        const shown=['durationMinutes','timesPerPeriod','periodDays'].every(id=>review.rows.some(r=>r.id===id&&r.origin==='default'));
        const good=h.name==='Walk'&&h.durationMinutes===35&&h.target===2&&assistantFocusCanSave(habit)&&shown
          &&assistantFocusMaterialize(task).name==='Call mom'&&assistantFocusMaterialize(task).durationMinutes===20&&assistantFocusCanSave(task)
          &&f.target===3&&f.durationMinutes===50&&assistantFocusCanSave(form)
          &&bad.target===2&&bad.durationMinutes===35&&assistantFocusCanSave(invalidForm);
        const saved=await assistantFocusCommit(habit);
        return good&&saved.ok&&load().find(row=>row.hid===habit.draftId)?.durationMinutes===35;
      }finally{saveSortSettings(settings);}
    });
    assert(createDefaults,'name-only create uses stable kind-specific defaults, form values win, and essential defaults are reviewed and saved');
    const summaryCard=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();
      const create=t.open('create');
      await assistantFocusTurn(create,'Walk every other day before sunset',t.options());
      const createHtml=assistantFocusReviewHtml(create);
      const quiet=t.open('create');
      await assistantFocusTurn(quiet,'Walk',t.options());
      const quietHtml=assistantFocusReviewHtml(quiet);
      const formed=assistantFocusOpen({operation:'create',kind:'habit',addForm:{record:{
        type:'keepup',emoji:'🚶',priority:2,earlyWindowDays:1,delayAllowanceDays:0,breakable:false,
        minGapMinutes:0,locationIds:[],anywhereAllowed:true,weatherProfileMode:'inherit',showWeather:false,
        showWeatherAtLocation:false,allowSharedDisplayCompletion:true,durationMinutes:45,target:7
      }}});
      await assistantFocusTurn(formed,'Walk for 45 minutes every fourth day just after sunrise',t.options());
      const formedHtml=assistantFocusReviewHtml(formed);
      const edit=t.open();
      await assistantFocusTurn(edit,'Pin it.',t.options());
      const editHtml=assistantFocusReviewHtml(edit);
      const formNoise=/<small>add form<\/small>|<small>default<\/small>|Priority ·|Emoji ·|Shared display|Early window|Splitting ·|Minimum gap|Weather profile|Places ·/;
      return {
        create:createHtml.includes('assistant-preview-name')&&createHtml.includes('assistant-chip')&&createHtml.includes('Walk')&&createHtml.includes('1× / 2d')&&createHtml.includes('Allowed hours')&&!createHtml.includes('Unmentioned settings')&&!formNoise.test(createHtml)&&!createHtml.includes('focus-rows')&&!createHtml.includes('focus-origin'),
        quiet:quietHtml.includes('Walk')&&!quietHtml.includes('assistant-chip')&&!formNoise.test(quietHtml)&&!quietHtml.includes('Unmentioned settings'),
        formed:formedHtml.includes('Walk')&&formedHtml.includes('45 min')&&formedHtml.includes('1× / 4d')&&/sunrise/i.test(formedHtml)&&!formNoise.test(formedHtml),
        edit:editHtml.includes('45 min')&&/pinned/i.test(editHtml)&&!editHtml.includes('Shared display')&&!editHtml.includes('Links')&&!editHtml.includes('focus-rows')
      };
    });
    assert(summaryCard.create&&summaryCard.quiet&&summaryCard.formed&&summaryCard.edit,'the review lists what the request set; add-form defaults stay on the draft and off the summary');
    const essentialFailures=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open('create');
      await assistantFocusTurn(s,'Walk every other day for 40 minutes.',t.options({extract:async spec=>{
        if(['frequency','durationMinutes'].includes(spec.jobId)){
          const key=Object.keys(spec.tool.parameters.properties)[0];
          return {confidence:1,function_calls:[{name:spec.tool.name,arguments:{[key]:''}}]};
        }return t.reply(spec);
      }}));
      const blocked=!assistantFocusCanSave(s)&&s.unresolved.some(r=>r.field==='timesPerPeriod')&&s.unresolved.some(r=>r.field==='durationMinutes');
      const missing=t.open('create');await assistantFocusTurn(missing,'30 minutes long.',t.options({extract:async spec=>{
        if(spec.jobId==='name')return {confidence:1,function_calls:[]};return t.reply(spec);
      }}));
      const edit=t.open();await assistantFocusTurn(edit,'Pin it.',t.options());const r=assistantFocusMaterialize(edit);
      return blocked&&!assistantFocusCanSave(missing)&&missing.unresolved.some(r=>r.field==='name')
        &&r.name==='Gym'&&r.durationMinutes===45&&r.target===7&&r.pinned&&assistantFocusCanSave(edit);
    });
    assert(essentialFailures,'explicit create extraction failures and missing names block Save; edit omission preserves existing essentials');
    const followupRecovery=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();
      await assistantFocusTurn(s,'Make it 40 minutes long.',t.options());
      await assistantFocusTurn(s,'Okay, something else.',t.options());
      const blocked=!assistantFocusCanSave(s)&&s.unresolved.some(row=>row.family==='request')&&assistantFocusMaterialize(s).durationMinutes===40&&load()[0].durationMinutes===45;
      await assistantFocusTurn(s,'Make it 60 minutes long.',t.options());
      const recovered=assistantFocusCanSave(s)&&!s.unresolved.length&&assistantFocusMaterialize(s).durationMinutes===60;
      const reference='Use the first duration I mentioned earlier';
      await assistantFocusTurn(s,reference,t.options({extract:async spec=>spec.family==='completeness'
        ?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{missing:`effort: ${reference}`}}]}:t.reply(spec)}));
      const referred=assistantFocusCanSave(s)&&assistantFocusMaterialize(s).durationMinutes===40&&!s.unresolved.length;
      const poisoned=t.open();
      await assistantFocusTurn(poisoned,'Make it 40 minutes long.',t.options({extract:async spec=>spec.jobId==='durationMinutes'
        ?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{duration:'keep the current duration'}}]}:t.reply(spec)}));
      const rejected=poisoned.unresolved.some(row=>row.field==='durationMinutes')&&assistantFocusMaterialize(poisoned).durationMinutes===45;
      await assistantFocusTurn(poisoned,'Keep the current duration.',t.options());
      const preserved=!poisoned.unresolved.length&&assistantFocusMaterialize(poisoned).durationMinutes===45;
      const rhythm=t.open();
      await assistantFocusTurn(rhythm,'Three times a week.',t.options({extract:async spec=>spec.jobId==='frequency'
        ?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{frequency:''}}]}:t.reply(spec)}));
      const asked=rhythm.unresolved.some(row=>row.field==='timesPerPeriod');
      await assistantFocusTurn(rhythm,'Use that pattern again.',t.options());
      return {blocked,recovered,referred,rejected,preserved,asked,rhythmReady:!rhythm.unresolved.length&&rhythmParts(assistantFocusMaterialize(rhythm).target).times===3,questions:s.unresolved,rhythmQuestions:rhythm.unresolved};
    });
    assert(['blocked','recovered','referred','rejected','preserved','asked','rhythmReady'].every(key=>followupRecovery[key]),`an unanswered follow-up blocks the existing draft, a correction recovers, and only grounded preservation clears a field question (${JSON.stringify(followupRecovery)})`);
    const separation=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();
      await assistantFocusTurn(s,'60 minutes each, split into chunks of at least 15 minutes, with a gap of 30 minutes.',t.options());
      const r=assistantFocusMaterialize(s);return {r,unresolved:s.unresolved};
    });
    assert(separation.r.durationMinutes===60&&separation.r.breakable&&separation.r.minChunkMinutes===15&&separation.r.minGapMinutes===30&&!separation.unresolved.length,'session length, chunk length and gap never borrow each other’s values');
    const preferences=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'Three times a week for 30 minutes, weekdays only between 6pm and 9pm, preferably on Monday and Wednesday, preferably before sunset.',t.options());
      const r=assistantFocusMaterialize(s);return {r,unresolved:s.unresolved};
    });
    assert(preferences.r.allowedTimeStart===1080&&preferences.r.allowedTimeEnd===1260&&!preferences.r.allowedTimeEndAnchor&&preferences.r.preferredTimeEndAnchor==='maghrib'
      &&preferences.r.allowedWeekdays.join()==='1,2,3,4,5'&&preferences.r.preferredWeekdays.join()==='1,3'&&!preferences.unresolved.length,'hard restrictions and preferences retain separate weekdays and windows');
    const pairedHours=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      const prompts=['I have to do it after 4:00 p.m. and before 6:00 p.m.','Allowed hours: After 4:00 p.m. and before 6:00 p.m.','Allowed hours: 4:00 p.m. to 6:00 p.m.','4:00 p.m. to 6:00 p.m.'];
      for(const kind of ['habit','task'])for(const prompt of prompts){
        t.seed();if(kind==='task')save([{...load()[0],type:'task'}]);
        const before=JSON.stringify(load()),s=t.open('edit',kind),reads=[];
        await assistantFocusTurn(s,prompt,t.options({extract:async spec=>{
          if(spec.family==='families'&&prompt.startsWith('Allowed hours: After'))return {confidence:0.024,function_calls:[],suppressed_calls:[{name:spec.tool.name,arguments:{evidence:'Allowed hours',outside:'After 4:00 p.m.'}}]};
          if(spec.jobId!=='allowedWindow')return t.reply(spec);
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];reads.push(property.enum[0]);
          return {confidence:0.0698,function_calls:[],suppressed_calls:[{name:spec.tool.name,arguments:{[key]:property.enum[0]}}]};
        }}));
        const r=assistantFocusMaterialize(s),unchanged=before===JSON.stringify(load());
        const needsReview=s.changes[0]?.uncertain===true;
        assistantFocusApprove(s);const ready=assistantFocusCanSave(s);
        const committed=ready?await assistantFocusCommit(s):null;
        const saved=load()[0],baseline=JSON.parse(before)[0];
        results.push({kind,prompt,ok:unchanged&&needsReview&&ready&&committed?.ok&&reads.length===1
          &&r.allowedTimeStart===960&&r.allowedTimeEnd===1080&&saved.allowedTimeStart===960&&saved.allowedTimeEnd===1080
          &&s.changes.length===1&&s.changes[0].field==='allowedWindow'
          &&['hid','name','type','durationMinutes','priority','logs','topics','pinned','breakable'].every(key=>JSON.stringify(saved[key])===JSON.stringify(baseline[key]))});
      }
      return results;
    });
    assert(pairedHours.every(r=>r.ok),`reported dotted-clock requests retain both allowed bounds, require review, and save only that setting (${JSON.stringify(pairedHours)})`);
    const pairedHoursValidation=await page.evaluate(async()=>{
      const t=fieldTest,results=[];
      results.push(!assistantFocusSplitEvidence('After 4:00 p.m.').length
        &&assistantFocusSplitEvidence('schedule: after 4:00 p.m. and before 6:00 p.m.')[0]?.phrase==='after 4:00 p.m. and before 6:00 p.m.');
      for(const prompt of ['after 4pm and before 6pm','after 16:00 and before 18:00','before 6pm and after 4pm','no earlier than 4pm and no later than 6pm']){
        const w=assistantParseWindowFromText(prompt,true);results.push(w?.start.minutes===960&&w?.end.minutes===1080);
      }
      const anchors=assistantParseWindowFromText('after sunrise and before sunset',true);
      results.push(anchors?.start.kind==='anchor'&&anchors?.end.kind==='anchor');
      for(const prompt of ['after 4pm and before 25:00','after 4pm and before','after 4pm and after 6pm']){
        results.push(assistantParseWindowFromText(prompt,true)===null);
        t.seed();const s=t.open();await assistantFocusTurn(s,prompt,t.options());
        results.push(!s.changes.length&&!assistantFocusCanSave(s)&&s.unresolved.some(r=>r.field==='allowedWindow'));
      }
      for(const reply of ['', 'after 4:00 p.m.']){
        t.seed();const s=t.open();await assistantFocusTurn(s,'after 4:00 p.m. and before 6:00 p.m.',t.options({extract:async spec=>spec.jobId==='allowedWindow'
          ?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{window:reply}}]}:t.reply(spec)}));
        results.push(!s.changes.length&&!assistantFocusCanSave(s));
      }
      t.seed();const s=t.open();await assistantFocusTurn(s,'Prefer after 4:00 p.m. and before 6:00 p.m.',t.options());
      const r=assistantFocusMaterialize(s);results.push(r.preferredTimeStart===960&&r.preferredTimeEnd===1080&&s.changes.every(c=>c.field==='preferredWindow'));
      return results;
    });
    assert(pairedHoursValidation.every(Boolean),'paired bounds validate clocks and anchors together; invalid endpoints, dropped bounds and declined evidence never stage a partial window');
    const trust=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();
      await assistantFocusTurn(s,'Make it 30 minutes long, only before sunset.',t.options({extract:async spec=>spec.jobId==='durationMinutes'?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{duration:''}}]}:t.reply(spec)}));
      const omitted=assistantFocusMaterialize(s).durationMinutes===45&&s.unresolved.some(r=>r.field==='durationMinutes')&&!assistantFocusCanSave(s);
      const poisoned=t.open();await assistantFocusTurn(poisoned,'Do not pin it, 30 minutes long.',t.options({extract:async spec=>spec.jobId==='pinned'?{confidence:1,function_calls:[{name:spec.tool.name,arguments:{pinned:'pin'}}]}:t.reply(spec)}));
      return {omitted,poisoned:poisoned.changes.some(c=>c.field==='pinned'),blocked:!assistantFocusCanSave(poisoned),fields:poisoned.unresolved.map(r=>r.field)};
    });
    assert(trust.omitted&&!trust.poisoned&&trust.blocked&&trust.fields.includes('pinned'),'parsers never fill an omitted field, and shortened evidence cannot drop a negation');
    const negative=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'Do not pin it, do not split it, 30 minutes long.',t.options());const r=assistantFocusMaterialize(s);
      return !r.pinned&&!r.breakable&&r.durationMinutes===30&&!s.unresolved.length&&r.name==='Gym'&&r.emoji==='🏋️'&&r.topics.join()==='Original'&&r.logs.length===1;
    });
    assert(negative,'quoted negation is preserved and unrelated identity, topics and logs survive');
    const recovery=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open(),counts={};let fail=true;
      const extract=async spec=>{counts[spec.jobId||spec.family]=(counts[spec.jobId||spec.family]||0)+1;if(spec.jobId==='allowedWindow'&&fail){fail=false;throw new Error('Interrupted inference');}return t.reply(spec);};
      const opts=t.options({extract});await assistantFocusTurn(s,'30 minutes long, only before sunset.',opts);
      const partial=assistantFocusMaterialize(s).durationMinutes===30&&!assistantFocusCanSave(s)&&s.pendingFamilies.length>0;
      await assistantFocusTurn(s,'',{...opts,resume:true});const r=assistantFocusMaterialize(s);
      return partial&&r.durationMinutes===30&&r.allowedTimeEndAnchor==='maghrib'&&counts.durationMinutes===1&&counts.allowedWindow===2&&!s.pendingFamilies.length&&assistantFocusCanSave(s)&&load()[0].durationMinutes===45;
    });
    assert(recovery,'Continue retains completed fields and retries only interrupted work without saving');
    const stale=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let release,entered;
      const gate=new Promise(r=>{release=r;}),ready=new Promise(r=>{entered=r;});
      const extract=async spec=>{if(spec.jobId==='durationMinutes'&&spec.request.includes('30 minutes')){entered();await gate;}return t.reply(spec);};
      const first=assistantFocusTurn(s,'30 minutes long.',t.options({extract}));await ready;
      await assistantFocusTurn(s,'60 minutes long.',t.options({extract}));release();const old=await first;
      return old.cancelled&&assistantFocusMaterialize(s).durationMinutes===60;
    });
    assert(stale,'late replies cannot overwrite a newer field correction');
    const frozen=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let once=true;const inputs=[];
      const extract=async spec=>{if(spec.jobId==='allowedWindow'){inputs.push(spec.request);if(once){once=false;throw new Error('Interrupted');}}return t.reply(spec);};
      await assistantFocusTurn(s,'30 minutes long, only before sunset.',t.options({extract}));
      await assistantFocusTurn(s,'60 minutes long.',t.options({extract}));const r=assistantFocusMaterialize(s);
      return r.durationMinutes===60&&r.allowedTimeEndAnchor==='maghrib'&&inputs.every(x=>x.includes('before sunset'))&&!s.pendingFamilies.length;
    });
    assert(frozen,'a follow-up retains unrelated unfinished jobs with their original source text');
    const compoundLength=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'one hour and 30 minutes long.',t.options());
      return assistantFocusMaterialize(s).durationMinutes===90&&!s.unresolved.length;
    });
    assert(compoundLength,'the existing joined hour-and-minute normalizer remains supported');
    const ambiguous=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'30 minutes or 60 minutes long.',t.options());
      return assistantFocusMaterialize(s).durationMinutes===45&&!assistantFocusCanSave(s)&&s.unresolved.some(r=>r.field==='durationMinutes');
    });
    assert(ambiguous,'conflicting lengths ask for clarification instead of choosing the first number');
    const suffix=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'30 minutes with a 20 minute gap.',t.options());const r=assistantFocusMaterialize(s);
      return r.durationMinutes===30&&r.minGapMinutes===20&&!s.unresolved.length;
    });
    assert(suffix,'retrieval keeps a number before its field label attached to that setting');
    const negativeWindow=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'Not before sunset, not every day.',t.options());const r=assistantFocusMaterialize(s);
      return !r.allowedTimeEndAnchor&&rhythmParts(r.target).days===7&&!assistantFocusCanSave(s)&&s.unresolved.length>=2;
    });
    assert(negativeWindow,'unsupported negated windows and frequencies stay unresolved instead of reversing their meaning');
    const controls=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();await assistantFocusTurn(s,'Make it a habit, build this habit, use opportunity recurrence, trigger location, radius 300 meters.',t.options());
      const r=assistantFocusMaterialize(s);return {r,pending:s.pendingFamilies,unresolved:s.unresolved};
    });
    assert(controls.r.repeatMode==='opportunity'&&controls.r.conditionTrigger==='location'&&controls.r.conditionRadiusM===300&&!controls.pending.length&&!controls.unresolved.length,'kind, habit mode and recurrence dependencies form a finite ordered graph');
    const collisions=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();saveSortSettings({...loadSortSettings(),weatherProfiles:[{id:'dry',name:'Dry',rules:[]}]});
      for(const slow of ['weatherProfile','weatherRules']){
        const s=t.open();await assistantFocusTurn(s,'Use weather profile Dry, temperature above 10 C.',t.options({extract:async spec=>{if(spec.jobId===slow)await new Promise(r=>setTimeout(r,15));return t.reply(spec);}}));
        if(assistantFocusCanSave(s)||!s.unresolved.some(r=>r.field==='weatherRules'))return false;
        if(!assistantFocusChoose(s,'weatherRules','use-profile').ok||s.changes.some(c=>c.field==='weatherRules')||!assistantFocusCanSave(s))return false;
      }return true;
    });
    assert(collisions,'competing proposals for a saved weather profile and custom rules require clarification');
    const longInput=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();const background=Array.from({length:180},(_,i)=>`background context ${i}`).join(' ');
      const request=background+'; 60 minutes long; '+background+'; only before sunset; priority P1.';let max=0,ranked=0;
      const extract=async spec=>{max=Math.max(max,spec.request.length);return t.reply(spec);};
      await assistantFocusTurn(s,request,t.options({extract,rank:async payload=>{ranked+=payload.queries.length;return {rankings:[]};}}));const r=assistantFocusMaterialize(s);
      return {duration:r.durationMinutes,end:r.allowedTimeEndAnchor,priority:r.priority,max,ranked,pending:s.pendingFamilies,unresolved:s.unresolved};
    });
    assert(longInput.duration===60&&longInput.end==='maghrib'&&longInput.priority===1&&longInput.max<1300&&longInput.ranked>13&&!longInput.pending.length&&!longInput.unresolved.length,'long requests retain trailing settings while routing and extraction receive bounded original contexts');
    const reminderSafety=await page.evaluate(async()=>{
      const t=fieldTest,oldNative=window.TingsNative,oldRefresh=window.refreshOpenViews;
      window.TingsNative={isNative:true,notifications:{permissions:async()=>({display:'granted'}),exactAlarmPermission:async()=>({exact_alarm:'granted'})}};
      window.refreshOpenViews=()=>{};
      const rank=async()=>({rankings:[['durationMinutes','reminderStart','reminderTravelStart'].map(id=>({id,score:1}))]});
      try{
        for(const [prompt,field,key,supported,kind] of [
          ['Give me a 20 minute heads-up before leaving','reminderTravelLead','travelLeadMinutes',false,'habit'],
          ['Give me a 15 minute heads-up before leaving','reminderTravelLead','travelLeadMinutes',true,'habit'],
          ['Departure lead time 15 min','reminderTravelLead','travelLeadMinutes',true,'habit'],
          ['Give me fifteen minutes of warning before leaving','reminderTravelLead','travelLeadMinutes',true,'habit'],
          ['Use a 0.25-hour heads-up before I leave','reminderTravelLead','travelLeadMinutes',true,'habit'],
          ['Set the leaving reminder fifteen minutes in advance','reminderTravelLead','travelLeadMinutes',true,'habit'],
          ['Set the missed warning to fifteen minutes beforehand','reminderMissedLead','missedLeadMinutes',true,'habit'],
          ['Use a quarter hour for the missed-warning lead','reminderMissedLead','missedLeadMinutes',true,'habit'],
          ['Set the start alert advance time to a quarter hour','reminderStartLead','startLeadMinutes',true,'event'],
          ['Set the start alert advance time to three quarters of an hour','reminderStartLead','startLeadMinutes',false,'event'],
          ...[20,25,45,90,-15].map(value=>[`Give me ${value} minutes of warning before leaving`,'reminderTravelLead','travelLeadMinutes',false,'habit']),
          ['Alert me 15 minutes before it begins','reminderStartLead','startLeadMinutes',true,'event']
        ]){
          t.seed();if(kind==='event')save([{...load()[0],appointment:{repeat:'weekly',startDate:'2026-11-02',startMinute:540,weekdays:[1]}}]);
          const original={version:4,enabled:true,items:{'item:gym':{start:'off',end:'alarm',travelStart:'notification'},'item:other':{travelLeadMinutes:5}}};
          localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY,JSON.stringify(original));
          const before=JSON.stringify(load()),beforeReminders=localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY),s=t.open('edit',kind);
          if(kind==='event')assistantFocusSetScope(s,'series','2026-11-09');
          await assistantFocusTurn(s,prompt,t.options({rank}));assistantFocusApprove(s);
          if(before!==JSON.stringify(load())||beforeReminders!==localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY))return {prompt,error:'unconfirmed write'};
          if(s.changes.some(c=>c.field!==field)||assistantFocusMaterialize(s).durationMinutes!==45)return {prompt,changes:s.changes};
          if(!supported){
            const blocked=await assistantFocusCommit(s);
            if(blocked.ok||!s.unresolved.some(q=>q.field===field)||before!==JSON.stringify(load())||beforeReminders!==localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY))return {prompt,error:'unsupported value did not block safely'};
          }else{
            const commit=await assistantFocusCommit(s),saved=JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY));
            if(!commit.ok||JSON.stringify(load())!==before||JSON.stringify(saved.items)!==JSON.stringify({...original.items,'item:gym':{...original.items['item:gym'],[key]:15}}))return {prompt,commit,saved};
          }
        }
        t.seed();const shortened=t.open();
        await assistantFocusTurn(shortened,'Give me fifteen minutes of warning before leaving',t.options({rank,extract:async spec=>{
          if(spec.family==='families')return {function_calls:[{arguments:{evidence:'effort: fifteen minutes'}}]};
          if(spec.family==='completeness')return {function_calls:[{arguments:{missing:'effort: fifteen minutes'}}]};
          if(spec.family==='field-routing')return {function_calls:[{arguments:{field:'durationMinutes'}}]};
          return t.reply(spec);
        }}));
        if(!assistantFocusCanSave(shortened)||shortened.changes.length!==1||shortened.changes[0].field!=='reminderTravelLead'||assistantFocusMaterialize(shortened).durationMinutes!==45)return {error:'a shortened routing excerpt escaped the reminder owner',changes:shortened.changes,questions:shortened.unresolved};
        t.seed();localStorage.removeItem(ASSISTANT_FOCUS_REMINDER_KEY);const off=t.open();
        await assistantFocusTurn(off,'Remove all reminders for this',t.options());assistantFocusApprove(off);
        const expected=['reminderStart','reminderEnd','reminderTravelStart','reminderTravelEnd','reminderMissed'];
        if(off.changes.length!==5||expected.some(field=>!off.changes.some(c=>c.field===field&&c.value==='off'))||!(await assistantFocusCommit(off)).ok)return {error:'all-reminder off request',changes:off.changes,questions:off.unresolved};
        const stored=JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY)).items['item:gym'];
        if(['start','end','travelStart','travelEnd','missed'].some(key=>stored[key]!=='off'))return {error:'off was not persisted',stored};
        t.seed();const declined=t.open();
        await assistantFocusTurn(declined,'Give me a 15 minute heads-up before leaving',t.options({rank,extract:async spec=>spec.jobId?{function_calls:[{name:spec.tool.name,arguments:{[Object.keys(spec.tool.parameters.properties)[0]]:''}}]}:t.reply(spec)}));
        if(declined.changes.length||assistantFocusCanSave(declined)||!declined.unresolved.some(q=>q.field==='reminderTravelLead'))return {error:'declined evidence supplied a value'};

        // Drop-warning wording ("about to drop", "before it is dropped", optional 5/15 min lead) in single and bulk edits.
        for(const [prompt,expected] of [
          ["Enable alarm when it's about to drop",{reminderMissed:'alarm'}],
          ['Notify me before it is dropped',{reminderMissed:'notification'}],
          ["Enable alarm when it's about to drop 5 mins",{reminderMissed:'alarm',reminderMissedLead:5}],
          ["Enable alarm 15 mins before it's about to drop",{reminderMissed:'alarm',reminderMissedLead:15}],
          ['5 mins before it drops',{reminderMissedLead:5}]
        ]){
          t.seed();localStorage.removeItem(ASSISTANT_FOCUS_REMINDER_KEY);const s=t.open();
          await assistantFocusTurn(s,prompt,t.options({rank}));assistantFocusApprove(s);
          const got=Object.fromEntries(s.changes.map(c=>[c.field,c.value]));
          if(!assistantFocusCanSave(s)||JSON.stringify(got)!==JSON.stringify(expected)||s.unresolved.length)return {error:'drop-warning wording mismatch',prompt,got,expected,unresolved:s.unresolved};
          const commit=await assistantFocusCommit(s);
          if(!commit.ok)return {error:'drop-warning commit failed',prompt,commit};
          const storedMissed=JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY))?.items?.['item:gym']||{};
          if(expected.reminderMissed && storedMissed.missed!==expected.reminderMissed)return {error:'drop-warning mode not persisted',prompt,storedMissed};
          if(expected.reminderMissedLead && storedMissed.missedLeadMinutes!==expected.reminderMissedLead)return {error:'drop-warning lead not persisted',prompt,storedMissed};
        }
        // Bulk drop-warning edit (6 prayer habits, reproducing the feedback trace) stages reminderMissed without timerAutoStopMinutes.
        save(['Juma Prayer','Fajr','Zuhr','Asr','Maghrib','Isha'].map((name,i)=>({hid:`p${i}`,name,type:'keepup',target:7,durationMinutes:10,logs:[]})));
        localStorage.removeItem(ASSISTANT_FOCUS_REMINDER_KEY);
        const bulkSession=assistantFocusOpen({operation:'edit',kind:'habit',bulk:true,targetIds:['p0','p1','p2','p3','p4','p5'],entry:'bulk'});
        await assistantFocusTurn(bulkSession,"Enable alarm when it's about to drop",t.options({rank}));
        assistantFocusApprove(bulkSession);
        if(!assistantFocusCanSave(bulkSession)||bulkSession.changes.length!==1||bulkSession.changes[0].field!=='reminderMissed'||bulkSession.changes[0].value!=='alarm'||bulkSession.unresolved.length){
          return {error:'bulk drop-warning failed',changes:bulkSession.changes,unresolved:bulkSession.unresolved};
        }
        return true;
      }finally{window.TingsNative=oldNative;window.refreshOpenViews=oldRefresh;}
    });
    assert(reminderSafety===true,`lead times cannot change duration, delivery modes or another owner; unsupported/declined reads block Save; all-reminder off persists (${JSON.stringify(reminderSafety)})`);
    const titleSafety=await page.evaluate(async()=>{
      const t=fieldTest,oldNative=window.TingsNative,oldRefresh=window.refreshOpenViews;
      window.TingsNative={isNative:true};window.refreshOpenViews=()=>{};
      try{
        for(const poisonedQuestion of [false,true]){
          t.seed();const s=t.open(),before=JSON.stringify(load());
          for(let turn=0;turn<2;turn++){
            // Simulate the old fallback's mistaken name question. It must not
            // become permission to rename on an unrelated repeated request.
            if(poisonedQuestion)assistantFocusUnresolve(s,{field:'name',family:'identity',question:'What title?'});
            await assistantFocusTurn(s,'The start alert should ring',t.options({
              rank:async()=>({rankings:[['name','durationMinutes','reminderStart'].map(id=>({id,score:1}))]}),
              extract:async spec=>{
                if(spec.family==='families')return {function_calls:[{arguments:{evidence:'identity: The start alert should ring'}}]};
                if(spec.family==='field-routing')return {function_calls:[{arguments:{field:'name'}}]};
                return t.reply(spec);
              }
            }));
            if(assistantFocusMaterialize(s).name!=='Gym'||s.changes.some(c=>c.field!=='reminderStart')||before!==JSON.stringify(load()))return {turn,poisonedQuestion,changes:s.changes};
            if(!poisonedQuestion&&!assistantFocusCanSave(s))return {error:'repeated alert was not saveable',questions:s.unresolved};
          }
        }
        t.seed();const renamed=t.open();
        // Even a genuine title question cannot consume a later bare message.
        await assistantFocusTurn(renamed,'Rename it Evening Gym',t.options({extract:async spec=>spec.jobId==='name'
          ?{function_calls:[{name:spec.tool.name,arguments:{[Object.keys(spec.tool.parameters.properties)[0]]:''}}]}:t.reply(spec)}));
        if(!renamed.unresolved.some(issue=>issue.field==='name'))return {error:'missing title clarification',questions:renamed.unresolved};
        await assistantFocusTurn(renamed,'Evening Gym',t.options());
        if(assistantFocusMaterialize(renamed).name!=='Gym'||assistantFocusCanSave(renamed))return {error:'bare message became a title',changes:renamed.changes};
        await assistantFocusTurn(renamed,'Rename it Evening Gym',t.options());
        if(assistantFocusMaterialize(renamed).name!=='Evening Gym'||!assistantFocusCanSave(renamed))return {error:'explicit title clarification failed',changes:renamed.changes,questions:renamed.unresolved};
        return true;
      }finally{window.TingsNative=oldNative;window.refreshOpenViews=oldRefresh;}
    });
    assert(titleSafety===true,`a repeated reminder cannot become a title through retrieval, routing or an invented title question (${JSON.stringify(titleSafety)})`);
    const quotedEvidence=await page.evaluate(async()=>{
      const original=window.assistantNeedleFocusRequest,source='Call it "Evening \\ Stroll"',second='two\nlines';
      const tool=assistantFocusPackTool('name','Read name.',{name:{type:'string',enum:[source,second,'']}},['name']);
      let payload;
      try{
        window.assistantNeedleFocusRequest=async request=>{
          payload=request;
          return {function_calls:[{name:'name',arguments:{name:'evidence_1'}}],suppressed_calls:[{name:'name',arguments:JSON.stringify({name:'evidence_2'})}]};
        };
        const raw=await assistantFocusLiveExtract({request:source,tool});
        if(raw.function_calls[0].arguments.name!==source||raw.suppressed_calls[0].arguments.name!==second||payload.tools[0].parameters.properties.name.enum.some(value=>/["\\\n]/.test(value)))return false;
        window.assistantNeedleFocusRequest=async()=>({function_calls:[{name:'name',arguments:{name:'evidence_99'}}]});
        return (await assistantFocusLiveExtract({request:source,tool})).function_calls[0].arguments.name==='';
      }finally{window.assistantNeedleFocusRequest=original;}
    });
    assert(quotedEvidence,'quoted/backslash/newline evidence uses a closed token menu and restores only exact selected sources');
    const malformed=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let attempts=0;
      await assistantFocusTurn(s,'Make it 40 minutes',t.options({extract:async spec=>{
        if(spec.jobId==='durationMinutes'){attempts++;throw new Error('malformed function_calls JSON');}
        return t.reply(spec);
      }}));
      const blocked=attempts===1&&!s.continuationError&&!s.pendingFamilies.length&&!assistantFocusCanSave(s)&&s.unresolved.some(q=>q.field==='durationMinutes');
      await assistantFocusTurn(s,'Make the duration 40 minutes',t.options());
      return blocked&&assistantFocusCanSave(s)&&assistantFocusMaterialize(s).durationMinutes===40;
    });
    assert(malformed,'malformed extraction asks for new wording instead of looping Continue, and a rephrase recovers');
    const boundedCoverage=await page.evaluate(async()=>{
      const t=fieldTest;t.seed();const s=t.open();let reads=0,bounded=false;
      await assistantFocusTurn(s,'Pin it; make it 30 minutes; keep everything else unchanged',t.options({extract:async spec=>{
        if(spec.family==='completeness'){
          reads++;
          if(reads===1)throw new Error('tool call truncated: token budget exhausted');
          const menu=spec.tool.parameters.properties.missing.enum;
          bounded=Array.isArray(menu)&&menu.includes('')&&menu.some(value=>value.includes('Pin it'));
        }
        return t.reply(spec);
      }}));
      return reads===2&&bounded&&!s.continuationError&&assistantFocusCanSave(s)
        &&assistantFocusMaterialize(s).pinned&&assistantFocusMaterialize(s).durationMinutes===30;
    });
    assert(boundedCoverage,'an exhausted completeness reply retries once with a closed evidence menu and retains the draft');

    // Day + day-part combinations ("weekday mornings", "weekend evenings", "mornings on weekdays", etc.).
    const weekdayDayParts=await page.evaluate(async()=>{
      const t=fieldTest;
      const cases=[
        ['weekday mornings',{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
        ['only weekday mornings',{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
        ['weekday mornings only',{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
        ['weekend evenings',{allowedWeekdays:[0,6],allowedTimeStart:1020,allowedTimeEnd:1260}],
        ['Monday through Friday mornings',{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
        ['mornings on weekdays',{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
        ['Friday nights',{allowedWeekdays:[5],allowedTimeStart:1200,allowedTimeEnd:0}],
        ['mornings',{allowedTimeStart:360,allowedTimeEnd:720}],
        ['afternoons',{allowedTimeStart:720,allowedTimeEnd:1020}],
        ['evenings',{allowedTimeStart:1020,allowedTimeEnd:1260}],
        ['nights',{allowedTimeStart:1200,allowedTimeEnd:0}],
        ['prefer weekday mornings',{preferredWeekdays:[1,2,3,4,5],preferredTimeStart:360,preferredTimeEnd:720}]
      ];
      for(const [prompt,expected] of cases){
        t.seed();const s=t.open();
        await assistantFocusTurn(s,prompt,t.options());assistantFocusApprove(s);
        const r=assistantFocusMaterialize(s);
        const ok=assistantFocusCanSave(s)&&!s.unresolved.length
          &&Object.entries(expected).every(([k,v])=>JSON.stringify(r[k]??null)===JSON.stringify(v));
        if(!ok)return {prompt,expected,got:Object.fromEntries(Object.keys(expected).map(k=>[k,r[k]??null])),changes:s.changes,unresolved:s.unresolved};
      }
      return true;
    });
    assert(weekdayDayParts===true,`weekday + day-part phrases stage both allowed/preferred days and hours cleanly (${JSON.stringify(weekdayDayParts)})`);

    // ── Ported from assistant-focus-test.js: Islamic vs generic relative labels & token-budget subdivision ──
    const relativeTimes=await page.evaluate(()=>{
      const item=normalize([{
        hid:'relative-times',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[],
        allowedTimeStartAnchor:'maghrib',allowedTimeStartOffsetMin:15,
        allowedTimeEndAnchor:'midnight',allowedTimeEndCombine:'earlier',allowedTimeEndAnchor2:'isha',
        preferredTimeStartAnchor:'isha',
        scheduleOptions:[{weekdays:[1],startAnchor:'fajr',endAnchor:'sunrise'}]
      }])[0];
      const settings=sortSettings;
      try{
        return [false,true].map(prayerIslamicNames=>{
          sortSettings={...settings,prayerIslamicNames};
          const summary=assistantFocusItemSummary(item);
          return {
            allowed:summary.custom.find(row=>row.id==='allowedWindow')?.text,
            preferred:summary.custom.find(row=>row.id==='preferredWindow')?.text,
            option:assistantFocusFormatValue('scheduleOptions',item,summary.session)
          };
        });
      }finally{
        sortSettings=settings;
      }
    });
    const [genericTimes,prayerTimes]=relativeTimes;
    assert(genericTimes.allowed==='Sunset + 15 min to Night midpoint (earlier of Night)'
      &&genericTimes.preferred==='Night to open'&&genericTimes.option.includes('Dawn–Sunrise'),
      `Needle uses generic labels for relative times when off (${JSON.stringify(genericTimes)})`);
    assert(prayerTimes.allowed==='Maghrib (sunset) + 15 min to Islamic midnight (earlier of Isha)'
      &&prayerTimes.preferred==='Isha to open'&&prayerTimes.option.includes('Fajr–Sunrise'),
      `Needle uses Islamic labels when enabled (${JSON.stringify(prayerTimes)})`);

    const budgetSubdivision=await page.evaluate(async()=>{
      fieldTest.seed();
      const session=assistantFocusOpen({operation:'edit',kind:'habit',targetId:'gym'});
      const tool=assistantFocusToolFor('schedule',session),seen=[];
      const call=await assistantFocusModel(session,{family:'schedule',tool,request:'before sunset'},async spec=>{
        const keys=Object.keys(spec.tool.parameters.properties);seen.push(keys);
        if(keys.length>2)throw new Error('tool call truncated: token budget exhausted');
        return {confidence:0.9,function_calls:[{arguments:Object.fromEntries(keys.map(key=>[key,key]))}]};
      });
      return {keys:Object.keys(call.args),expected:Object.keys(tool.parameters.properties),calls:seen.length,
        issue:call.raw._needleIssue,recovered:call.raw._recoveredBudget};
    });
    assert(budgetSubdivision.recovered&&!budgetSubdivision.issue
      &&budgetSubdivision.keys.join()===budgetSubdivision.expected.join()&&budgetSubdivision.calls<=15,
      'budget recovery subdivides the schema with every field retained and bounded calls');

    // ── Ported from assistant-monthly-create-test.js: solar+fraction & garbled dictation ──
    const monthlyCases=[
      {id:'plus-fraction',prompt:'Family night last Friday of every month duration is one hour allowed time from sunset to sunset plus an hour and a quarter',endOffset:75},
      {id:'two-offset-bounds',prompt:'Family night last Friday of every month duration is one hour allowed time from sunset minus 30 minutes to sunset plus 30 minutes',startOffset:-30,endOffset:30},
      {id:'reported-window-correction',prompt:'Family night happens last Friday of every month after sunset duration is one hour and they allowed time and one and a half hours after sunset',question:true,correction:'After sunset to two hours after sunset',endOffset:120}
    ];
    for(const test of monthlyCases){
      const result=await page.evaluate(async test=>{
        save([{hid:'existing',name:'Existing',type:'keepup',target:7,durationMinutes:45,logs:[{ts:1}]}]);
        const options={rank:async()=>({rankings:[]}),extract:async spec=>{
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
          const args=spec.family==='families'?{evidence:'',outside:''}:spec.family==='completeness'?{missing:''}:{[key]:property.enum?.[0]||''};
          return {confidence:1,function_calls:[{name:spec.tool.name,arguments:args}]};
        }};
        const s=assistantFocusOpen({operation:'create',kind:'habit',draft:{durationMinutes:30},now:new Date('2026-11-01T12:00:00-05:00').getTime()});
        const before=JSON.stringify(load());
        await assistantFocusTurn(s,test.prompt,options);assistantFocusApprove(s);
        const first=assistantFocusMaterialize(s),questions=JSON.parse(JSON.stringify(s.unresolved));
        const originalBlocked=!assistantFocusCanSave(s);
        const clarificationOK=!test.question||(originalBlocked&&questions.length===1&&questions[0].field==='allowedWindow'
          &&first.name==='Family night'&&first.durationMinutes===60&&first.allowedOrdinalWeekdays?.[0]?.ordinal===-1);
        if(test.question){await assistantFocusTurn(s,test.correction,options);assistantFocusApprove(s);}
        const r=assistantFocusMaterialize(s),rules=r.allowedOrdinalWeekdays;
        const allowed=new Set(['name','allowedOrdinalWeekdays','allowedWindow','durationMinutes']);
        const extras=s.changes.filter(c=>!allowed.has(c.field));
        const expected=r.name==='Family night'&&r.durationMinutes===(test.duration||60)
          &&JSON.stringify(rules)===JSON.stringify([{ordinal:test.ordinal??-1,weekday:5}])
          &&r.allowedTimeStartAnchor===(test.anchor||'maghrib')&&r.allowedTimeStartOffsetMin===(test.startOffset??0)
          &&r.allowedTimeEndAnchor==='maghrib'&&r.allowedTimeEndOffsetMin===(test.endOffset||90)
          &&!r.allowedWeekdays.length&&!r.allowedMonthDays.length;
        const unchanged=before===JSON.stringify(load()),ready=assistantFocusCanSave(s);
        let committed=null;
        if(expected&&clarificationOK&&ready&&!extras.length)committed=await assistantFocusCommit(s);
        const saved=load().find(row=>row.hid===s.targetId);
        const persistence=Boolean(committed?.ok)&&JSON.stringify(load()[0])===JSON.stringify(JSON.parse(before)[0])
          &&saved?.name===r.name&&saved.durationMinutes===r.durationMinutes
          &&JSON.stringify(saved.allowedOrdinalWeekdays)===JSON.stringify(rules)
          &&saved.allowedTimeStartOffsetMin===r.allowedTimeStartOffsetMin&&saved.allowedTimeEndOffsetMin===r.allowedTimeEndOffsetMin;
        return {ok:expected&&clarificationOK&&unchanged&&ready&&!extras.length&&persistence,record:r,questions,unresolved:s.unresolved,extras,committed};
      },test);
      assert(result.ok,`monthly create (${test.id}) retains independent solar+fraction/dictation ownership (${JSON.stringify({record:result.record,questions:result.questions,extras:result.extras})})`);
    }

    // ── Merged from assistant-latency-test.js: bounded-instruction fast-path & safety guards ──
    await page.evaluate(()=>{
      window.latencyTest={
        open(){save([{hid:'latency',name:'Gym',type:'keepup',target:7,durationMinutes:45,priority:2,logs:[{ts:1}],pinned:true}]);return assistantFocusOpen({operation:'edit',kind:'habit',targetId:'latency'});},
        reply(spec){
          if(spec.family==='families')return {confidence:1,function_calls:[{arguments:{evidence:'',outside:''}}]};
          if(spec.family==='completeness')return {confidence:1,function_calls:[{arguments:{missing:''}}]};
          if(spec.family==='family-routing')return {confidence:1,function_calls:[{arguments:{family:''}}]};
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
          return {confidence:1,function_calls:[{name:spec.tool.name,arguments:{[key]:property.enum?.[0]||''}}]};
        }
      };
    });
    const latencyCases=[
      ['Make each session 20 minutes',{durationMinutes:20}],
      ['Shorten it by ten minutes',{durationMinutes:35}],
      ['Add a quarter of an hour',{durationMinutes:60}],
      ['Please make it half an hour',{durationMinutes:30}],
      ['Duration: one and a half hours',{durationMinutes:90}],
      ['Monday to Friday and make it 20 minutes',{allowedWeekdays:[1,2,3,4,5],durationMinutes:20}],
      ['Set priority P1 and pin it',{priority:1,pinned:true}],
      ['Only on Tuesdays and Thursdays',{allowedWeekdays:[2,4]}],
      ['Start with a tap',{tapStartsSession:true}],
      ['Set priority to high',{priority:1}],
      ['Set the color to blue',{emojiBgColor:'blue'}],
      ['Use the 💪 emoji',{emoji:'💪'}],
      ['Allow 2 days late',{delayAllowanceDays:2}],
      ['Unpin it',{pinned:false}]
    ];
    for(const [prompt,expected] of latencyCases){
      const result=await page.evaluate(async({prompt,expected})=>{
        const t=latencyTest,s=t.open(),before=JSON.stringify(load()),seen=[];
        await assistantFocusTurn(s,prompt,{extract:async spec=>{seen.push(spec.jobId||spec.family);return t.reply(spec);},rank:async()=>{seen.push('retrieval');return {rankings:[]};}});
        const record=assistantFocusMaterialize(s),fields=Object.keys(expected);
        return {correct:fields.every(id=>JSON.stringify(record[id])===JSON.stringify(expected[id])),
          onlyReads:seen.length===fields.length&&fields.every(id=>seen.includes(id)),
          audited:s.trace.some(row=>row.method==='closed-instructions'),canSave:assistantFocusCanSave(s),
          unchanged:before===JSON.stringify(load()),logs:record.logs.length,seen};
      },{prompt,expected});
      assert(result.correct&&result.onlyReads&&result.audited&&result.canSave&&result.unchanged&&result.logs===1,
        `bounded edit reads every field once and finishes without extra inference: ${prompt} (${JSON.stringify(result)})`);
    }
    for(const [prompt,ids,expected] of [
      ['Weekday mornings',['allowedWeekdays','allowedWindow'],{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}],
      ['Monday to Friday from 9am to 5pm',['allowedWeekdays','allowedWindow'],{allowedWeekdays:[1,2,3,4,5],allowedTimeStart:540,allowedTimeEnd:1020}],
      ['Every day for 20 minutes',['frequency','durationMinutes'],{target:1,durationMinutes:20}],
      ['Start exactly at 9am',['allowedTimeFixedStart','allowedWindow'],{allowedTimeFixedStart:true,allowedTimeStart:540}],
      ['Log it for yesterday',['log'],null]
    ]){
      const result=await page.evaluate(async({prompt,expected})=>{
        const t=latencyTest,s=t.open(),before=JSON.stringify(load()),seen=[];
        await assistantFocusTurn(s,prompt,{extract:async spec=>{seen.push(spec.jobId||spec.family);return t.reply(spec);},
          rank:async()=>{seen.push('retrieval');return {rankings:[]};}});
        const record=assistantFocusMaterialize(s);
        const correct=expected?assistantFocusCanSave(s)&&Object.entries(expected).every(([id,v])=>JSON.stringify(record[id])===JSON.stringify(v))
          :s.itemActions.length===1&&s.itemActions[0].kind==='log'&&!s.changes.length;
        return {correct,seen,unchanged:before===JSON.stringify(load())};
      },{prompt,expected});
      assert(result.correct&&result.unchanged&&result.seen.length===ids.length&&ids.every(id=>result.seen.includes(id)),
        `read only the requested settings or action and wait for confirmation: ${prompt} (${JSON.stringify(result)})`);
    }
    const latencyAdversarial=[
      'Weekday mornings unless I am travelling',
      'Start with a tap or use a fixed start',
      'Set the color to blue and log it for yesterday',
      'Every day for 20 minutes except Fridays',
      'Make it 20 minutes before sunset',
      'Make it 20 minutes and only when dry',
      'Make it 20 minutes; include a quantitative reading at check-in',
      'Make it 20 minutes unless I am travelling',
      'Make it 20 minutes or 30 minutes',
      'Make it 20 minutes, not 30 minutes',
      'Make it 20 minutes; make it 30 minutes',
      'Make it 20 minutes / pin it',
      'Make it 20 minutes but not on Fridays',
      'Only on Mondays except the first week',
      'Prefer Mondays and Wednesdays',
      'Set priority P1 tomorrow',
      'Pin it and log it for yesterday',
      'Duration: 20 minutes and remind me when it starts',
      'Set priority P1?'
    ];
    for(const prompt of latencyAdversarial){
      const result=await page.evaluate(async prompt=>{
        const t=latencyTest,s=t.open(),before=JSON.stringify(load()),seen=[];
        await assistantFocusTurn(s,prompt,{extract:async spec=>{seen.push(spec.family);return t.reply(spec);},rank:async()=>{seen.push('retrieval');return {rankings:[]};}});
        return {full:seen.includes('families')&&seen.includes('retrieval')&&seen.includes('completeness'),
          shortcut:s.trace.some(row=>row.method==='closed-instructions'),unchanged:before===JSON.stringify(load())};
      },prompt);
      assert(result.full&&!result.shortcut&&result.unchanged,`extra, conflicting or ambiguous wording retains the full audit: ${prompt}`);
    }
    for(const mode of ['decline','shortened','uncertain','suppressed','invalid','failure']){
      const result=await page.evaluate(async mode=>{
        const t=latencyTest,s=t.open(),before=JSON.stringify(load()),seen=[];
        await assistantFocusTurn(s,mode==='invalid'?'Make it 99999 minutes':'Make it 20 minutes',{
          extract:async spec=>{
            seen.push(spec.jobId||spec.family);
            if(spec.jobId==='durationMinutes'){
              if(mode==='failure')throw new Error('Worker interrupted');
              const reply=t.reply(spec),call=reply.function_calls[0],key=Object.keys(call.arguments)[0];
              if(mode==='decline')call.arguments[key]='';
              if(mode==='shortened')call.arguments[key]='20';
              if(mode==='uncertain')reply.confidence=0.4;
              if(mode==='suppressed'){reply.suppressed_calls=reply.function_calls;reply.function_calls=[];}
              return reply;
            }
            return t.reply(spec);
          },rank:async()=>{seen.push('retrieval');return {rankings:[]};}
        });
        return {full:seen.includes('families')&&seen.includes('retrieval'),shortcut:s.trace.some(row=>row.method==='closed-instructions'),
          uncertain:assistantFocusReviewModel(s).needsInterpretation,
          blocked:!assistantFocusCanSave(s),unchanged:before===JSON.stringify(load())};
      },mode);
      assert(result.unchanged&&(mode==='uncertain'?result.shortcut&&result.uncertain
        :result.full&&!result.shortcut&&(mode==='suppressed'?result.uncertain:result.blocked)),
        `${mode} field read preserves uncertainty review or restores the full audit`);
    }
    const latencyCompletion=await page.evaluate(async()=>{
      const t=latencyTest,s=t.open(),before=JSON.stringify(load());let release;
      const gate=new Promise(resolve=>{release=resolve;});
      const pending=assistantFocusTurn(s,'Set priority P1 and pin it',{extract:async spec=>{if(spec.jobId==='pinned')await gate;return t.reply(spec);}});
      await new Promise(resolve=>setTimeout(resolve,0));
      const blocked=!assistantFocusCanSave(s)&&before===JSON.stringify(load());
      release();await pending;
      const ready=assistantFocusCanSave(s),result=await assistantFocusCommit(s),saved=load()[0];
      return blocked&&ready&&result.ok&&saved.priority===1&&saved.pinned&&saved.logs.length===1;
    });
    assert(latencyCompletion,'a visible first result cannot Save until sibling reads finish; confirmed save preserves unrelated state');
    const latencyRetainedContexts=await page.evaluate(async()=>{
      const t=latencyTest,runs=[];
      for(const mode of ['create','event','history','question','unfinished']){
        let s=t.open();
        if(mode==='create')s=assistantFocusOpen({operation:'create',kind:'habit'});
        if(mode==='event'){
          save([{hid:'latency',name:'Meeting',type:'appointment',durationMinutes:45,logs:[],appointment:{repeat:'once',startDate:'2026-11-13',startMinute:540}}]);
          s=assistantFocusOpen({operation:'edit',kind:'event',targetId:'latency'});
        }
        if(mode==='history')s.requests.push('Hello');
        if(mode==='question')s.unresolved.push({field:'priority',family:'identity',question:'Which priority?'});
        const seen=[],options={extract:async spec=>{seen.push(spec.jobId||spec.family);return t.reply(spec);},rank:async()=>{seen.push('retrieval');return {rankings:[]};}};
        if(mode==='unfinished'){
          await assistantFocusTurn(s,'Set priority P1',{...options,extract:async spec=>{if(spec.jobId==='priority')throw new Error('Worker interrupted');return t.reply(spec);}});
          seen.length=0;
        }
        const before=JSON.stringify(load());
        await assistantFocusTurn(s,'Make it 20 minutes',options);
        runs.push({mode,full:seen.includes('families')&&seen.includes('retrieval'),unchanged:before===JSON.stringify(load()),shortcut:s.trace.some(row=>row.method==='closed-instructions')});
      }
      return runs;
    });
    assert(latencyRetainedContexts.every(row=>row.full&&row.unchanged&&!row.shortcut),
      `creation, events, history, open questions and unfinished work retain the full pipeline (${JSON.stringify(latencyRetainedContexts)})`);

    // Partial edits of compound settings, voice mistranscriptions, and fast-path budgets
    const expandedChecks=await page.evaluate(async()=>{
      const t=latencyTest;
      const runOne=async(prompt,opts={})=>{
        const seed={hid:'latency',name:'Gym',type:opts.kind==='task'?'task':'keepup',target:opts.kind==='task'?null:7/3,
          durationMinutes:45,priority:2,logs:[{ts:1}],topics:['Original'],pinned:false,breakable:true,
          allowedTimeStart:540,allowedTimeEnd:1020,preferredTimeStart:600,preferredTimeEnd:960,
          allowedWeekdays:[1,3],preferredWeekdays:[1,3],allowedMonthDays:[1,15],preferredMonthDays:[5,15],
          ...(opts.seed||{})};
        save([seed,...(opts.extraItems||[])]);
        saveSortSettings({...loadSortSettings(),locations:[{id:'home',name:'Home',lat:40,lng:-74}],
          weatherProfiles:opts.weatherProfiles||[{id:'wx1',name:'Wind',rules:[{metric:'wind_speed_10m',max:20,hard:true}]}]});
        const s=assistantFocusOpen({operation:'edit',kind:opts.kind||'habit',targetId:'latency',now:new Date('2026-11-01T12:00:00-05:00').getTime()});
        const seen=[],budgets={};
        const options={
          extract:async spec=>{
            const id=spec.jobId||spec.family;
            seen.push(id);
            if(spec.maxNewTokens!=null)budgets[id]=spec.maxNewTokens;
            return t.reply(spec);
          },
          rank:async()=>{seen.push('retrieval');return {rankings:[],indexedFields:50};}
        };
        await assistantFocusTurn(s,prompt,options);
        if(opts.secondPrompt)await assistantFocusTurn(s,opts.secondPrompt,options);
        const rec=assistantFocusMaterialize(s);
        return {
          rec, seen, budgets,
          shortcut:s.trace.some(row=>row.method==='closed-instructions'),
          actions:(s.itemActions||[]).map(a=>({kind:a.kind,ready:Boolean(a.ready),day:a.pendingComplete?.at?dateKey(a.pendingComplete.at):a.pendingPlan?.key||''})),
          unresolved:(s.unresolved||[]).map(u=>u.question),
          weatherRules:s.dependencies?.weatherProfile?.rules||null
        };
      };
      const results={};
      results.endTime=await runOne('Change the end time of allowed hours to 7pm');
      results.endSunset=await runOne('Set the end of allowed hours to sunset');
      results.startTime=await runOne('Change the start time of allowed hours to 8am');
      results.extendEnd=await runOne('Extend allowed hours until 9pm');
      results.clearEnd=await runOne('Clear the end time of allowed hours');
      results.clearStart=await runOne('Clear the start time of allowed hours');
      results.shiftEnd=await runOne('Push the end of allowed hours back 1 hour');
      results.twoTurnWin=await runOne('Change the end time of allowed hours to 7pm',{secondPrompt:'Change the start time of allowed hours to 8am'});
      results.prefEnd=await runOne('Change the end time of preferred hours to 6pm');
      results.taskStartAllowed=await runOne('Change the start time of allowed hours to 8am',{kind:'task',seed:{dueDate:new Date('2026-11-05T00:00:00-05:00').getTime(),eventTime:new Date('2026-11-05T14:00:00-05:00').getTime()}});
      results.periodOnly=await runOne('Change period length to 2 weeks');
      results.countOnly=await runOne('Change times per period to 5');
      results.addWeekday=await runOne('Add Friday to allowed days');
      results.alsoAllowDay=await runOne('Also allow Saturday');
      results.remWeekday=await runOne('Remove Wednesday from allowed days');
      results.remLastWeekday=await runOne('Remove Monday from allowed days',{seed:{allowedWeekdays:[1]}});
      results.addPrefDay=await runOne('Also prefer Friday');
      results.remPrefDay=await runOne('Stop preferring Monday');
      results.addMonthDay=await runOne('Add the 20th to allowed month days');
      results.remMonthDay=await runOne('Remove the 1st from allowed month days');
      results.remPrefMonthDay=await runOne('Stop preferring the 5th');
      results.mergeWeather=await runOne('Also require temperature above 15 C',{seed:{weatherProfileId:'wx1'}});
      const breakfast={hid:'brk',name:'Breakfast',type:'keepup',target:1,durationMinutes:20,logs:[]};
      const dinner={hid:'din',name:'Dinner',type:'keepup',target:1,durationMinutes:30,logs:[]};
      results.addOrder=await runOne('Also after Dinner',{seed:{scheduleLinks:[{anchorHid:'brk',direction:'after'}]},extraItems:[breakfast,dinner]});
      results.remOrder=await runOne('Remove the order link with Breakfast',{seed:{scheduleLinks:[{anchorHid:'brk',direction:'after'},{anchorHid:'din',direction:'before'}]},extraItems:[breakfast,dinner]});
      results.voicePrayer=await runOne('After magrib prayer');
      results.voicePrayerRange=await runOne('From duhr salah to asar prayer');
      results.voiceLoudClear=await runOne('Clear loud hours');
      results.voiceLoudEnd=await runOne('Change the end time of loud hours to 8pm');
      results.voiceDoDate=await runOne('Clear the do date',{kind:'task',seed:{dueDate:new Date('2026-11-05T00:00:00-05:00').getTime()}});
      results.voiceRoutine=await runOne('Make this a rootine',{seed:{repeatMode:'opportunity'}});
      results.voiceColor=await runOne('Coller blue');
      results.voiceWeekdays=await runOne('Weakdays only');
      results.notSunday=await runOne('Not on Sunday');
      results.onwards=await runOne('From 6pm onwards');
      results.oclock=await runOne('8 o\'clock am to 6 o\'clock pm');
      results.voiceAloudOurs=await runOne('Clear a loud ours');
      results.voiceWeakly=await runOne('Weakly');
      results.voiceFortnite=await runOne('Once a fortnite');
      const fwdFirst=await runOne('Push the end of allowed hours forward 1 hour');
      const fwdResolved=await runOne('Push the end of allowed hours forward 1 hour',{secondPrompt:'Later'});
      results.shiftForward={firstEnd:fwdFirst.rec.allowedTimeEnd,firstUnresolved:fwdFirst.unresolved,rec:fwdResolved.rec,unresolved:fwdResolved.unresolved};
      results.eventAddWeekday=await runOne('Add Friday',{kind:'event',seed:{type:'appointment',target:null,appointment:{repeat:'weekly',startDate:'2026-11-02',startMinute:540,weekdays:[1,3]}}});
      results.fastLogin=await runOne('Login entry for yesterday');
      results.fastLogEntry=await runOne('log entry for yesterday');
      results.fastClear=await runOne('Clear allowed hours');
      results.fastGap=await runOne('Minimum gap 30 minutes');
      // Native Capacitor WebView without native Needle bridge stays at 1 worker lane
      const prevNative=window.TingsNative;
      delete assistantNeedleWorkerLimit._limit;
      window.TingsNative={isNative:true};
      results.iosNativeLimit=assistantNeedleWorkerLimit();
      delete assistantNeedleWorkerLimit._limit;
      window.TingsNative=prevNative;
      return results;
    });
    assert(expandedChecks.endTime.rec.allowedTimeStart===540&&expandedChecks.endTime.rec.allowedTimeEnd===1140&&expandedChecks.endTime.shortcut&&expandedChecks.endTime.seen.length===1,
      `partial allowed end time preserves start and uses closed shortcut (${JSON.stringify(expandedChecks.endTime)})`);
    assert(expandedChecks.endSunset.rec.allowedTimeStart===540&&expandedChecks.endSunset.rec.allowedTimeEndAnchor==='maghrib',
      `partial allowed end anchor preserves start (${JSON.stringify(expandedChecks.endSunset)})`);
    assert(expandedChecks.startTime.rec.allowedTimeStart===480&&expandedChecks.startTime.rec.allowedTimeEnd===1020&&expandedChecks.startTime.shortcut,
      `partial allowed start time preserves end (${JSON.stringify(expandedChecks.startTime)})`);
    assert(expandedChecks.extendEnd.rec.allowedTimeStart===540&&expandedChecks.extendEnd.rec.allowedTimeEnd===1260,
      `extend allowed hours updates only end (${JSON.stringify(expandedChecks.extendEnd)})`);
    assert(expandedChecks.clearEnd.rec.allowedTimeStart===540&&expandedChecks.clearEnd.rec.allowedTimeEnd==null,
      `clear end of allowed hours keeps start (${JSON.stringify(expandedChecks.clearEnd)})`);
    assert(expandedChecks.clearStart.rec.allowedTimeStart==null&&expandedChecks.clearStart.rec.allowedTimeEnd===1020,
      `clear start of allowed hours keeps end (${JSON.stringify(expandedChecks.clearStart)})`);
    assert(expandedChecks.shiftEnd.rec.allowedTimeStart===540&&expandedChecks.shiftEnd.rec.allowedTimeEnd===1080&&expandedChecks.shiftEnd.rec.durationMinutes===45,
      `relative shift of allowed end moves end by +1h without changing duration (${JSON.stringify(expandedChecks.shiftEnd)})`);
    assert(expandedChecks.twoTurnWin.rec.allowedTimeStart===480&&expandedChecks.twoTurnWin.rec.allowedTimeEnd===1140,
      `two partial window edits compose before Save (${JSON.stringify(expandedChecks.twoTurnWin)})`);
    assert(expandedChecks.prefEnd.rec.preferredTimeStart===600&&expandedChecks.prefEnd.rec.preferredTimeEnd===1080,
      `partial preferred hours end edit preserves preferred start (${JSON.stringify(expandedChecks.prefEnd)})`);
    assert(expandedChecks.taskStartAllowed.rec.allowedTimeStart===480&&expandedChecks.taskStartAllowed.rec.allowedTimeEnd===1020&&expandedChecks.taskStartAllowed.rec.eventTime===new Date('2026-11-05T14:00:00-05:00').getTime(),
      `task allowed-hours start edit does not steal dueTime (${JSON.stringify(expandedChecks.taskStartAllowed)})`);
    assert(Math.abs(expandedChecks.periodOnly.rec.target - 14/3)<1e-6&&expandedChecks.periodOnly.shortcut,
      `period-only frequency edit preserves count (${JSON.stringify(expandedChecks.periodOnly)})`);
    assert(Math.abs(expandedChecks.countOnly.rec.target - 7/5)<1e-6&&expandedChecks.countOnly.shortcut,
      `count-only frequency edit preserves period (${JSON.stringify(expandedChecks.countOnly)})`);
    assert(JSON.stringify(expandedChecks.addWeekday.rec.allowedWeekdays)==='[1,3,5]'&&expandedChecks.addWeekday.shortcut,
      `add weekday preserves existing allowed days (${JSON.stringify(expandedChecks.addWeekday)})`);
    assert(JSON.stringify(expandedChecks.alsoAllowDay.rec.allowedWeekdays)==='[1,3,6]',
      `also allow weekday preserves existing allowed days (${JSON.stringify(expandedChecks.alsoAllowDay)})`);
    assert(JSON.stringify(expandedChecks.remWeekday.rec.allowedWeekdays)==='[1]',
      `remove weekday removes only that day (${JSON.stringify(expandedChecks.remWeekday)})`);
    assert(JSON.stringify(expandedChecks.remLastWeekday.rec.allowedWeekdays)==='[1]'&&expandedChecks.remLastWeekday.unresolved.length>0,
      `removing the last allowed weekday asks instead of clearing (${JSON.stringify(expandedChecks.remLastWeekday)})`);
    assert(JSON.stringify(expandedChecks.addPrefDay.rec.preferredWeekdays)==='[1,3,5]',
      `add preferred weekday preserves existing preferred days (${JSON.stringify(expandedChecks.addPrefDay)})`);
    assert(JSON.stringify(expandedChecks.remPrefDay.rec.preferredWeekdays)==='[3]',
      `stop preferring weekday removes only that day (${JSON.stringify(expandedChecks.remPrefDay)})`);
    assert(JSON.stringify(expandedChecks.addMonthDay.rec.allowedMonthDays)==='[1,15,20]',
      `add month day preserves existing month days (${JSON.stringify(expandedChecks.addMonthDay)})`);
    assert(JSON.stringify(expandedChecks.remMonthDay.rec.allowedMonthDays)==='[15]',
      `remove month day removes only that date (${JSON.stringify(expandedChecks.remMonthDay)})`);
    assert(JSON.stringify(expandedChecks.remPrefMonthDay.rec.preferredMonthDays)==='[15]',
      `stop preferring month day works without literal word "month" (${JSON.stringify(expandedChecks.remPrefMonthDay)})`);
    assert(Array.isArray(expandedChecks.mergeWeather.weatherRules)&&expandedChecks.mergeWeather.weatherRules.some(r=>r.metric==='wind_speed_10m')&&expandedChecks.mergeWeather.weatherRules.some(r=>r.metric==='temperature_2m'),
      `additive weather rule merges by metric without dropping existing rules (${JSON.stringify(expandedChecks.mergeWeather)})`);
    assert(expandedChecks.addOrder.rec.scheduleLinks?.length===2&&expandedChecks.addOrder.rec.scheduleLinks.some(l=>l.anchorHid==='brk')&&expandedChecks.addOrder.rec.scheduleLinks.some(l=>l.anchorHid==='din'),
      `additive order link preserves existing links (${JSON.stringify(expandedChecks.addOrder)})`);
    assert(expandedChecks.remOrder.rec.scheduleLinks?.length===1&&expandedChecks.remOrder.rec.scheduleLinks[0].anchorHid==='din',
      `remove order link drops only the named partner (${JSON.stringify(expandedChecks.remOrder)})`);
    assert(expandedChecks.voicePrayer.rec.allowedTimeStartAnchor==='maghrib'&&expandedChecks.voicePrayer.rec.allowedTimeEndAnchor==='sunrise',
      `voice-typed prayer anchor + qualifier parses cleanly (${JSON.stringify(expandedChecks.voicePrayer)})`);
    assert(expandedChecks.voicePrayerRange.rec.allowedTimeStartAnchor==='dhuhr'&&expandedChecks.voicePrayerRange.rec.allowedTimeEndAnchor==='asr',
      `voice-typed prayer range with salah/prayer suffixes parses cleanly (${JSON.stringify(expandedChecks.voicePrayerRange)})`);
    assert(expandedChecks.voiceLoudClear.rec.allowedTimeStart==null&&expandedChecks.voiceLoudClear.rec.allowedTimeEnd==null,
      `voice-typed "Clear loud hours" clears allowed hours (${JSON.stringify(expandedChecks.voiceLoudClear)})`);
    assert(expandedChecks.voiceLoudEnd.rec.allowedTimeStart===540&&expandedChecks.voiceLoudEnd.rec.allowedTimeEnd===1200,
      `voice-typed "Change the end time of loud hours to 8pm" preserves start (${JSON.stringify(expandedChecks.voiceLoudEnd)})`);
    assert(expandedChecks.voiceDoDate.rec.dueDate==null,
      `voice-typed "Clear the do date" clears task due date (${JSON.stringify(expandedChecks.voiceDoDate)})`);
    assert(expandedChecks.voiceRoutine.rec.repeatMode==='routine',
      `voice-typed "Make this a rootine" switches to routine (${JSON.stringify(expandedChecks.voiceRoutine)})`);
    assert(expandedChecks.voiceColor.rec.emojiBgColor==='blue',
      `voice-typed "Coller blue" sets color (${JSON.stringify(expandedChecks.voiceColor)})`);
    assert(JSON.stringify(expandedChecks.voiceWeekdays.rec.allowedWeekdays)==='[1,2,3,4,5]',
      `voice-typed "Weakdays only" sets weekdays (${JSON.stringify(expandedChecks.voiceWeekdays)})`);
    assert(JSON.stringify(expandedChecks.notSunday.rec.allowedWeekdays)==='[1,2,3,4,5,6]',
      `"Not on Sunday" excludes Sunday (${JSON.stringify(expandedChecks.notSunday)})`);
    assert(expandedChecks.onwards.rec.allowedTimeStart===1080&&expandedChecks.onwards.rec.allowedTimeEnd==null,
      `"From 6pm onwards" sets open-ended start (${JSON.stringify(expandedChecks.onwards)})`);
    assert(expandedChecks.oclock.rec.allowedTimeStart===480&&expandedChecks.oclock.rec.allowedTimeEnd===1080&&expandedChecks.oclock.shortcut&&expandedChecks.oclock.seen.length===1,
      `o'clock range parses cleanly and uses closed shortcut (${JSON.stringify(expandedChecks.oclock)})`);
    assert(expandedChecks.voiceAloudOurs.rec.allowedTimeStart==null&&expandedChecks.voiceAloudOurs.rec.allowedTimeEnd==null,
      `voice-typed "Clear a loud ours" clears allowed hours (${JSON.stringify(expandedChecks.voiceAloudOurs)})`);
    assert(Math.abs(expandedChecks.voiceWeakly.rec.target - 7)<1e-6,
      `voice-typed "Weakly" sets weekly rhythm (${JSON.stringify(expandedChecks.voiceWeakly)})`);
    assert(Math.abs(expandedChecks.voiceFortnite.rec.target - 14)<1e-6,
      `voice-typed "Once a fortnite" sets fortnightly rhythm (${JSON.stringify(expandedChecks.voiceFortnite)})`);
    assert(expandedChecks.shiftForward.firstEnd===1020&&expandedChecks.shiftForward.firstUnresolved.some(q=>/earlier or later/i.test(q))&&expandedChecks.shiftForward.rec.allowedTimeStart===540&&expandedChecks.shiftForward.rec.allowedTimeEnd===1080,
      `"Push the end of allowed hours forward 1 hour" asks earlier vs later and resolves on "Later" (${JSON.stringify(expandedChecks.shiftForward)})`);
    assert(JSON.stringify(expandedChecks.eventAddWeekday.rec.appointment?.weekdays)==='[1,3,5]',
      `event weekday delta adds Friday without losing existing repeat days (${JSON.stringify(expandedChecks.eventAddWeekday)})`);
    const workerSource=fs.readFileSync(require('node:path').join(__dirname,'../js/assistant-needle-worker.js'),'utf8');
    const pinnedHash=(workerSource.match(/FIELD_INDEX_SHA256\s*=\s*'([^']+)'/)||[])[1];
    const actualHash=require('node:crypto').createHash('sha256').update(fs.readFileSync(require('node:path').join(__dirname,'../lib/needle/field-index.json'))).digest('base64');
    assert(pinnedHash&&pinnedHash===actualHash,`FIELD_INDEX_SHA256 matches lib/needle/field-index.json (${pinnedHash} vs ${actualHash})`);
    assert(expandedChecks.fastLogin.actions.length===1&&expandedChecks.fastLogin.actions[0].kind==='log'&&expandedChecks.fastLogin.actions[0].day==='2026-10-31'&&expandedChecks.fastLogin.seen.length===1&&expandedChecks.fastLogin.seen[0]==='log'&&expandedChecks.fastLogin.budgets.log===128,
      `"Login entry for yesterday" logs yesterday in 1 capped action call (${JSON.stringify(expandedChecks.fastLogin)})`);
    assert(expandedChecks.fastLogEntry.actions.length===1&&expandedChecks.fastLogEntry.actions[0].kind==='log'&&expandedChecks.fastLogEntry.actions[0].day==='2026-10-31'&&expandedChecks.fastLogEntry.seen.length===1&&expandedChecks.fastLogEntry.seen[0]==='log',
      `"log entry for yesterday" logs yesterday in 1 capped action call (${JSON.stringify(expandedChecks.fastLogEntry)})`);
    assert(expandedChecks.fastClear.rec.allowedTimeStart==null&&expandedChecks.fastClear.rec.allowedTimeEnd==null&&expandedChecks.fastClear.shortcut&&expandedChecks.fastClear.seen.length===1,
      `clear command takes closed-instructions fast path (${JSON.stringify(expandedChecks.fastClear)})`);
    assert(expandedChecks.fastGap.rec.minGapMinutes===30&&expandedChecks.fastGap.shortcut&&expandedChecks.fastGap.seen.length===1,
      `effort sub-field takes closed-instructions fast path (${JSON.stringify(expandedChecks.fastGap)})`);
    assert(expandedChecks.iosNativeLimit===1,
      `native WebView without native Needle bridge caps worker limit at 1 (${expandedChecks.iosNativeLimit})`);

    assert(!errors.length,`scripted field jobs have no page errors (${errors.join('; ')})`);
    await page.close();
    if(process.env.NEEDLE_MODEL_PATH&&process.env.NEEDLE_WASM_PATH){
      const live=await browser.newPage({serviceWorkers:'block',timezoneId:'America/New_York',viewport:{width:390,height:844}});
      live.on('pageerror',e=>errors.push(e.message));
      await live.route('https://huggingface.co/**',r=>r.fulfill({body:fs.readFileSync(r.request().url().endsWith('.wasm')?process.env.NEEDLE_WASM_PATH:process.env.NEEDLE_MODEL_PATH)}));
      await live.goto(BASE);await waitForAssistant(live);
      await live.evaluate(async()=>{patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle'});await assistantNeedleDownload();});
      const parity=await live.evaluate(async()=>{
        const fields=assistantFieldCatalog().slice(0,79).map(assistantFieldRankEntry);
        fields.push({id:'new',text:'Previously unseen setting description'});
        const payload={fields,queries:['All days except Friday','Once before 4pm','Log it for yesterday','every 3 weeks','Delay my task until next Friday'],topK:10};
        const indexed=await assistantNeedleFocusRequest(payload,'rankFields');
        assistantNeedleStop();
        await assistantNeedleEnsureReady();
        // No revision in this fresh worker forces ordinary WASM embedding.
        const plain=await assistantNeedleRequest('rankFields',payload);
        return indexed.indexedFields===fields.length-1&&plain.indexedFields===0
          &&JSON.stringify(indexed.rankings)===JSON.stringify(plain.rankings);
      });
      assert(parity,'indexed and freshly computed Needle rankings and scores match, including an unknown label');
      const cases=[
        {id:'edit-after-before-dotted-clocks',operation:'edit',kind:'habit',prompt:'I have to do it after 4:00 p.m. and before 6:00 p.m.',expected:{name:'Gym',allowedTimeStart:960,allowedTimeEnd:1080}},
        {id:'edit-labeled-after-before-dotted-clocks',operation:'edit',kind:'habit',prompt:'Allowed hours: After 4:00 p.m. and before 6:00 p.m.',expected:{name:'Gym',allowedTimeStart:960,allowedTimeEnd:1080}},
        {id:'edit-task-after-before-dotted-clocks',operation:'edit',kind:'task',seed:{type:'task',target:null},prompt:'Allowed hours: After 4:00 p.m. and before 6:00 p.m.',expected:{name:'Gym',allowedTimeStart:960,allowedTimeEnd:1080}},
        {id:'edit-task-labeled-dotted-clock-range',operation:'edit',kind:'task',seed:{type:'task',target:null},prompt:'Allowed hours: 4:00 p.m. to 6:00 p.m.',expected:{name:'Gym',allowedTimeStart:960,allowedTimeEnd:1080}},
        {id:'create-habit-nine-settings',operation:'create',kind:'habit',prompt:'Create a habit called Walk, every other day for 30 minutes, weekdays only before sunset. Set priority P1, pin it, use the 🚶 emoji and tag it Health.',expected:{name:'Walk',durationMinutes:30,allowedWeekdays:[1,2,3,4,5],allowedTimeEndAnchor:'maghrib',priority:1,pinned:true,emoji:'🚶',topics:['Health']},rhythm:[1,2]},
        {id:'create-ordinal-frequency',operation:'create',kind:'habit',prompt:'Create a habit called Walk, every third day for twenty-five minutes, only before sunset. Set priority P1 and pin it.',expected:{name:'Walk',durationMinutes:25,allowedTimeEndAnchor:'maghrib',priority:1,pinned:true},rhythm:[1,3]},
        {id:'create-count-and-week-period',operation:'create',kind:'habit',prompt:'Create a habit called Study, twice every three weeks for half an hour. Tag it Learning and use the 📚 emoji.',expected:{name:'Study',durationMinutes:30,topics:['Learning'],emoji:'📚'},rhythm:[2,21]},
        {id:'create-mixed-fraction-lengths',operation:'create',kind:'habit',prompt:'Create a habit called Study, every third day for one and a half hours, split into chunks of at least a quarter hour, with a gap of half an hour. Set priority P1 and pin it.',expected:{name:'Study',durationMinutes:90,breakable:true,minChunkMinutes:15,minGapMinutes:30,priority:1,pinned:true},rhythm:[1,3]},
        {id:'create-task-eight-settings',operation:'create',kind:'task',prompt:'Create a task called Submit report, due 2026-11-10 at 9am, for 45 minutes. Set priority P0, pin it, tag it Work and use a blue color.',expected:{name:'Submit report',dueDate:1794286800000,eventTime:1794319200000,durationMinutes:45,priority:0,pinned:true,topics:['Work'],emojiBgColor:'blue'}},
        {id:'edit-habit-nine-settings',operation:'edit',kind:'habit',prompt:'Rename it Strength, four times a week, 45 minutes each, weekdays after 6pm. Set priority P1, pin it, use the 💪 emoji and tag it Fitness.',expected:{name:'Strength',durationMinutes:45,allowedWeekdays:[1,2,3,4,5],allowedTimeStart:1080,priority:1,pinned:true,emoji:'💪',topics:['Fitness']},rhythm:[4,7]},
        {id:'create-chunks-and-gap',operation:'create',kind:'habit',prompt:'Read daily for 60 minutes, split into chunks of at least 15 minutes, with a gap of 30 minutes. Set priority P2 and pin it.',expected:{name:'Read',durationMinutes:60,breakable:true,minChunkMinutes:15,minGapMinutes:30,priority:2,pinned:true},rhythm:[1,1]},
        {id:'create-natural-task',operation:'create',kind:'task',prompt:'Remind me to call mom tomorrow at 10am for 20 minutes, priority P1, pin it.',expected:{name:'call mom',dueDate:1793595600000,eventTime:1793631600000,durationMinutes:20,priority:1,pinned:true}},
        {id:'create-feedback-clock-and-duration',operation:'create',kind:'task',prompt:'Go to park today at 12 pm and this will be for one and a half hours',expected:{name:'Go to park',dueDate:1793505600000,eventTime:1793552400000,durationMinutes:90}},
        {id:'create-clock-with-duration-clause',operation:'create',kind:'task',prompt:'Go to park today at 12 pm and stay for 90 minutes',expected:{name:'Go to park',dueDate:1793505600000,eventTime:1793552400000,durationMinutes:90}},
        {id:'edit-duration-and-priority',operation:'edit',kind:'habit',prompt:'Set duration to 20 minutes and priority to P1',expected:{name:'Gym',durationMinutes:20,priority:1},rhythm:[1,7]},
        {id:'edit-duration-following-clock',operation:'edit',kind:'task',seed:{type:'task',target:null,dueDate:1793595600000,eventTime:null},prompt:'Set duration to 20 minutes at 6pm',expected:{name:'Gym',durationMinutes:20,dueDate:1793595600000,eventTime:1793660400000}},
        {id:'create-event',operation:'create',kind:'event',prompt:'Create an event called Dentist, on 2026-11-10 at 2pm, for 45 minutes. Use the 🦷 emoji, a blue color, and tag it Health.',expected:{name:'Dentist',durationMinutes:45,emoji:'🦷',emojiBgColor:'blue',topics:['Health']},appointment:{startDate:'2026-11-10',startMinute:840}},
        {id:'edit-duration-and-sunset',operation:'edit',kind:'habit',prompt:'Make it 30 minutes long, only before sunset',expected:{name:'Gym',durationMinutes:30,allowedTimeEndAnchor:'maghrib',priority:2,emoji:'🏋️',topics:['Original']}},
        {id:'edit-hard-and-preferred',operation:'edit',kind:'habit',prompt:'Three times a week for 30 minutes, weekdays only between 6pm and 9pm, preferably on Monday and Wednesday, preferably before sunset.',expected:{name:'Gym',durationMinutes:30,allowedWeekdays:[1,2,3,4,5],allowedTimeStart:1080,allowedTimeEnd:1260,allowedTimeEndAnchor:null,preferredWeekdays:[1,3],preferredTimeEndAnchor:'maghrib'},rhythm:[3,7]},
        {id:'create-many-controls',operation:'create',kind:'habit',prompt:'Create a habit called Study, every day for 60 minutes, weekdays only between 7pm and 9pm, split into chunks of at least 15 minutes, with a gap of 30 minutes. Set priority P1, pin it, use the 📚 emoji, a purple color, tag it Learning, at Home, allow anywhere, use weather profile Dry, add link https://example.com/study.',expected:{name:'Study',durationMinutes:60,allowedWeekdays:[1,2,3,4,5],allowedTimeStart:1140,allowedTimeEnd:1260,breakable:true,minChunkMinutes:15,minGapMinutes:30,priority:1,pinned:true,emoji:'📚',emojiBgColor:'purple',topics:['Learning'],locationIds:['home'],anywhereAllowed:true,weatherProfileId:'dry'},rhythm:[1,1],link:'https://example.com/study'},
        {id:'edit-negation',operation:'edit',kind:'habit',prompt:'Do not pin it, do not split it, 30 minutes long.',expected:{name:'Gym',pinned:false,breakable:false,durationMinutes:30,priority:2,emoji:'🏋️',topics:['Original']}},
        {id:'create-name-only-defaults',operation:'create',kind:'habit',prompt:'Walk',expected:{name:'Walk',durationMinutes:35},rhythm:[1,2],settings:{defaultDurationMinutes:35,defaultTarget:2}},
        {id:'create-frequency-default-duration',operation:'create',kind:'habit',prompt:'Walk every other day before sunset',expected:{name:'Walk',durationMinutes:35,allowedTimeEndAnchor:'maghrib'},rhythm:[1,2]},
        {id:'create-task-default-duration',operation:'create',kind:'task',prompt:'Call mom',expected:{name:'Call mom',durationMinutes:20},settings:{taskDefaults:{durationMinutes:20}}},
        {id:'edit-defaults-do-not-overwrite',operation:'edit',kind:'habit',prompt:'Pin it.',expected:{name:'Gym',durationMinutes:45,pinned:true},rhythm:[1,7]},
        {id:'edit-night-only',operation:'edit',kind:'habit',prompt:'I do this at night only.',expected:{name:'Gym',allowedTimeStart:1200,allowedTimeEnd:0}},
        {id:'edit-night-with-hours',operation:'edit',kind:'habit',prompt:'I do this at night only. Allowed hours: After 8 PM till 12.',expected:{name:'Gym',allowedTimeStart:1200,allowedTimeEnd:0}},
        {id:'edit-night-refined-hours',operation:'edit',kind:'habit',prompt:'I do this at night only. Allowed hours: 9 PM to 11 PM.',expected:{name:'Gym',allowedTimeStart:1260,allowedTimeEnd:1380}},
        {id:'edit-conditional-friday-sunrise',operation:'edit',kind:'habit',prompt:"I'm allowed to do this at any time for all the days of the week, but on Friday I'm allowed to do this only from morning sunrise to noon.",expected:{name:'Gym',allowedWeekdays:[0,1,2,3,4,6],allowedTimeStart:null,allowedTimeEnd:null},option:{weekdays:[5],startAnchor:'sunrise',end:720}},
        {id:'edit-weekday-mornings',operation:'edit',kind:'habit',prompt:'weekday mornings',expected:{name:'Gym',allowedWeekdays:[1,2,3,4,5],allowedTimeStart:360,allowedTimeEnd:720}},
        {id:'edit-snooze-for-a-day',operation:'edit',kind:'habit',prompt:'Snooze for a day.',expected:{name:'Gym',snoozedUntil:new Date('2026-11-01T12:00:00-05:00').getTime()+86400000}}
      ];
      const results=[],failures=[];
      for(const test of cases){
        const result=await live.evaluate(async test=>{
          save([{hid:'gym',name:'Gym',type:'keepup',target:7,durationMinutes:45,priority:2,emoji:'🏋️',logs:[{ts:1}],topics:['Original'],pinned:false,breakable:false,...test.seed}]);
          saveSortSettings({...loadSortSettings(),...test.settings,locations:[{id:'home',name:'Home',lat:40,lng:-74}],weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation',max:1}]}]});
          const before=JSON.stringify(load());const s=assistantFocusOpen({operation:test.operation,kind:test.kind,targetId:test.operation==='edit'?'gym':null,now:new Date('2026-11-01T12:00:00-05:00').getTime()});
          await assistantFocusTurn(s,test.prompt);const r=assistantFocusMaterialize(s);
          const baseline=JSON.parse(before)[0];
          const preserved=test.operation!=='edit'||(r.hid===baseline.hid&&JSON.stringify(r.logs)===JSON.stringify(baseline.logs)&&r.createdAt===baseline.createdAt);
          const unchanged=before===JSON.stringify(load());const initialCanSave=assistantFocusCanSave(s);assistantFocusApprove(s);
          const ready=assistantFocusCanSave(s);let committed=null;
          // Only commit a preview after all predefined semantic expectations match.
          const matches=Object.entries(test.expected).every(([key,value])=>JSON.stringify(r[key]??null)===JSON.stringify(value));
          const fieldForKey=key=>key==='eventTime'?'dueTime':key==='locationIds'?'places':key==='weatherProfileId'?'weatherProfile'
            :key.startsWith('allowedTime')?'allowedWindow':key.startsWith('preferredTime')?'preferredWindow':key;
          const allowed=new Set(Object.keys(test.expected).map(fieldForKey));
          if(test.rhythm){allowed.add('timesPerPeriod');allowed.add('periodDays');}
          if(test.link)allowed.add('links');
          if(test.option)allowed.add('scheduleOptions');
          for(const key of Object.keys(test.appointment||{}))allowed.add('appointment'+key[0].toUpperCase()+key.slice(1));
          const extras=s.changes.filter(change=>!allowed.has(change.field));
          const rhythm=rhythmParts(r.target),rhythmOK=!test.rhythm||(rhythm.times===test.rhythm[0]&&rhythm.days===test.rhythm[1]);
          const linkOK=!test.link||r.links.some(link=>link.value===test.link);
          const optionOK=!test.option||(r.scheduleOptions?.length===1&&Object.entries(test.option).every(([k,v])=>JSON.stringify(r.scheduleOptions[0][k]??null)===JSON.stringify(v)));
          const appointmentOK=linkOK&&optionOK&&(!test.appointment||Object.entries(test.appointment).every(([k,v])=>r.appointment?.[k]===v));
          if(matches&&rhythmOK&&appointmentOK&&ready&&!extras.length)committed=await assistantFocusCommit(s);
          return {record:r,preserved,extras,changes:s.changes,unresolved:s.unresolved,pending:s.pendingFamilies,trace:s.trace,jobs:s.jobs.map(j=>({id:j.id,status:j.status,attempts:j.attempts,spans:j.spans,error:j.error})),timing:s.timing,unchanged,initialCanSave,ready,matches,rhythmOK,appointmentOK,committed,saved:load()};
        },test);
        results.push({...test,...result});fs.writeFileSync('test-results/needle-field-jobs-live.json',JSON.stringify(results,null,2));
        const okay=result.matches&&result.rhythmOK&&result.appointmentOK&&!result.extras.length&&!result.unresolved.length&&!result.pending.length&&result.unchanged&&result.preserved&&result.ready&&result.committed?.ok;
        if(okay)assert(true,`live Needle: ${test.id} fills every expected field and saves only after confirmation`);
        else {failures.push(test.id);console.error(`  FAIL live ${test.id}: ${JSON.stringify({changes:result.changes,unresolved:result.unresolved,pending:result.pending,ready:result.ready})}`);}
      }
      assert(!failures.length,`live complex requests: ${failures.length} failures (${failures.join(', ')})`);
      const latencyLiveResults=[];
      for(const [prompt,expected] of latencyCases){
        const row=await live.evaluate(async({prompt,expected})=>{
          assistantNeedleStop();
          save([{hid:'latency',name:'Gym',type:'keepup',target:7,durationMinutes:45,priority:2,logs:[{ts:1}],pinned:true}]);
          const s=assistantFocusOpen({operation:'edit',kind:'habit',targetId:'latency'}),before=JSON.stringify(load()),started=performance.now();
          await assistantFocusTurn(s,prompt);
          const record=assistantFocusMaterialize(s),fields=Object.keys(expected);
          const correct=fields.every(id=>JSON.stringify(record[id])===JSON.stringify(expected[id]));
          const noExtras=s.changes.every(change=>fields.includes(change.field));
          const unchanged=before===JSON.stringify(load()),ready=assistantFocusCanSave(s);
          const shortcut=s.trace.some(r=>r.method==='closed-instructions');
          const ms=performance.now()-started;
          assistantFocusApprove(s);
          const result=correct&&noExtras&&ready&&shortcut?await assistantFocusCommit(s):null;
          const saved=load().find(item=>item.hid===s.targetId);
          const baseline=JSON.parse(before).find(item=>item.hid===s.targetId);
          const persisted=Boolean(result?.ok&&saved&&fields.every(id=>JSON.stringify(saved[id])===JSON.stringify(expected[id]))
            &&saved.name===baseline.name&&JSON.stringify(saved.logs)===JSON.stringify(baseline.logs));
          return {prompt,ms,correct,noExtras,unchanged,ready,shortcut,persisted,committed:result?.ok,trace:s.trace,timing:s.timing};
        },{prompt,expected});
        latencyLiveResults.push(row);
        assert(row.correct&&row.noExtras&&row.unchanged&&row.ready&&row.shortcut&&row.persisted&&row.committed,
          `live bounded edit takes the shortcut and persists every expected value after confirmation: ${prompt} (${Math.round(row.ms)} ms)`);
      }
      fs.writeFileSync('test-results/needle-latency-live.json',JSON.stringify(latencyLiveResults,null,2));
      assert(!errors.length,`live field jobs have no page errors (${errors.join('; ')})`);await live.close();
    }else console.log('  skip: live field jobs (set NEEDLE_MODEL_PATH and NEEDLE_WASM_PATH)');
    console.log(`\n${passed} passed`);
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
