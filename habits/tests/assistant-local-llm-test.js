// Hybrid on-device assistant: Tier 0A contract gate with a stubbed native
// llama.cpp bridge. Proves routing (unknown/null-intent question bypass),
// free-time "after" vs exact-interval behavior, duplicate-name open-item
// lookup, read-only write isolation, host-span-grounded write rescue,
// escalation boundaries, and Stop / stale-response discard. No live model is
// required; live Needle regression stays in assistant-field-jobs-test.js.
const {chromium,BASE,waitForAssistant}=require('./helpers/planner-test-helpers');
let passed=0;
function assert(ok,message){if(!ok)throw new Error(message);passed++;console.log(`  ok: ${message}`);}
(async()=>{
  let browser;try{browser=await chromium.launch({headless:true,channel:'chrome'});}catch(_){browser=await chromium.launch({headless:true});}
  try{
    const page=await browser.newPage({serviceWorkers:'block',timezoneId:'America/New_York',viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      const OriginalDate=Date,now=new OriginalDate('2026-11-08T15:00:00-05:00').getTime();
      window.Date=class extends OriginalDate{
        constructor(...args){super(...(args.length?args:[now]));}
        static now(){return now;}
      };
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
    });
    await page.goto(BASE);await waitForAssistant(page);

    console.log('\n[isolation] without window.TingsNative the fallback stays invisible');
    const isolated=await page.evaluate(()=>{
      save([{hid:'walk',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      saveSortSettings({...DEFAULT_SORT_SETTINGS,localAssistant:true});
      syncLocalAssistantControls();
      const panel=document.querySelector('[data-local-llm-panel]');
      const question='Why does the planner skip weekends for this?';
      const intent=assistantFocusQuestionIntent(question,assistantFocusOpen({operation:'edit',kind:'habit',targetId:'walk'}));
      return {
        nativeDefined:typeof window.TingsNative!=='undefined',
        supported:assistantLocalLlmSupported(),
        ready:assistantLocalLlmReady(),
        panelHidden:!panel||panel.hidden,
        intent,
        llmCalls:window.__llmCalls?window.__llmCalls.length:0
      };
    });
    assert(!isolated.nativeDefined,'the PWA page defines no TingsNative bridge');
    assert(!isolated.supported&&!isolated.ready,'assistantLocalLlmSupported/Ready are false without the bridge');
    assert(isolated.panelHidden,'the local-llm settings panel stays hidden');
    assert(isolated.intent&&isolated.intent.kind==='unknown','the fixture question classifies as {kind:"unknown"}');

    console.log('\n[stub] inject the native bridge test double');
    await page.evaluate(()=>{
      const listeners={token:null};
      window.__llmCalls=[];window.__llmAborts=[];window.__llmScript=[];window.__llmCaps=null;
      window.__llmBlocked=null;
      const complete=async req=>{
        window.__llmCalls.push({
          requestId:req.requestId,
          tools:(req.tools||[]).map(tool=>tool.name),
          messages:req.messages,
          rescue:String(req.messages?.[0]?.content||'').includes('spanIndex'),
          system:String(req.messages?.[0]?.content||'')
        });
        const next=window.__llmScript.length?window.__llmScript.shift():{text:'ok'};
        if(next&&next.block)await next.block.promise;
        return {
          text:next&&next.text||'',
          toolCalls:next&&next.toolCalls||[],
          promptTokens:110,completionTokens:24,cacheHitTokens:0
        };
      };
      window.TingsNative={isNative:true,localLlm:{
        capabilities:async()=>window.__llmCaps||{available:true,backend:'llama_cpp',totalRamMb:8192,platform:'android',
          recommendedModelId:'qwen3-1.7b',
          models:[{id:'qwen3-1.7b',label:'Qwen3 1.7B',sizeBytes:1100000000,minRamMb:5500,contextSize:4096}]},
        status:async()=>({phase:'ready',progress:100,modelId:'qwen3-1.7b'}),
        download:async()=>({}),
        cancelDownload:()=>{},
        remove:async()=>({}),
        load:async opts=>({phase:'loaded',modelId:opts&&opts.modelId}),
        unload:async()=>({}),
        complete,
        abort:async req=>{window.__llmAborts.push(req&&req.requestId);},
        onToken:cb=>{listeners.token=cb;return{};},
        onDownloadProgress:()=>({})
      }};
      window.__llmEmit=event=>{if(listeners.token)listeners.token(event);};
      assistantLocalLlmState({phase:'ready'});
      window.llmTest={
        now:new Date('2026-11-08T15:00:00-05:00').getTime(),
        seed(items,settingsPatch){
          save([...(items||[])]);
          saveSortSettings({...loadSortSettings(),...(settingsPatch||{}),
            locations:(settingsPatch&&settingsPatch.locations)||[{id:'park',name:'Park',lat:40,lng:-74}]});
        },
        refreshWeek(){
          const data=load();
          const week=buildWeekAgenda(data,loadSortSettings(),7);
          _homeRenderedWeek=week;
          if(typeof saveHomeAgendaCache==='function')saveHomeAgendaCache(data,week);
        },
        open(hid,kind,extra){return assistantFocusOpen({operation:'edit',kind:kind||'habit',targetId:hid,now:this.now,...(extra||{})});},
        script(responses){window.__llmScript=responses.slice();},
        reset(){window.__llmCalls.length=0;window.__llmAborts.length=0;},
        // Needle declines every extraction; nothing stages and nothing asks.
        decliningOptions(){
          return {
            extract:async spec=>{
              if(spec.family==='families')return {confidence:1,function_calls:[{arguments:{evidence:'',outside:''}}]};
              if(spec.family==='completeness'||spec.family==='family-routing')return {confidence:1,function_calls:[{arguments:{family:'conversation',missing:''}}]};
              const [key]=Object.entries(spec.tool.parameters.properties)[0];
              return {confidence:1,function_calls:[{arguments:{[key]:''}}]};
            },
            rank:async()=>({rankings:[]})
          };
        },
        throwingOptions(){
          const decline=this.decliningOptions();
          return {...decline,
            extract:async spec=>{if(spec.family==='retrieval')return decline.extract(spec);throw new Error('runtime failed unexpectedly');}};
        }
      };
    });

    console.log('\n[gate] unknown-intent question reaches Tier 2 read-only with zero Needle calls');
    const unknownBypass=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      const request='Why does the planner skip weekends for this?';
      const intent=assistantFocusQuestionIntent(request,llmTest.open('walk'));
      llmTest.script([{text:'Snooze days are read from your plan for this item.',toolCalls:[]}]);
      const session=llmTest.open('walk');
      const before=JSON.stringify(load());
      const out=await assistantFocusTurn(session,request,llmTest.decliningOptions());
      return {
        intent,
        calls:window.__llmCalls.map(row=>({tools:row.tools,rescue:row.rescue,user:String(row.messages?.[1]?.content||'')})),
        answer:session.answer&&session.answer.text,
        kind:session.answer&&session.answer.kind,
        changes:session.changes.length,
        actions:(session.itemActions||[]).length,
        dataSame:before===JSON.stringify(load()),
        needlePasses:(session.trace||[]).filter(row=>row.family&&row.family!=='local-llm').length
      };
    });
    assert(unknownBypass.intent&&unknownBypass.intent.kind==='unknown','the question classifies as unknown intent');
    assert(unknownBypass.calls.length===1,'exactly one Tier 2 call');
    assert(unknownBypass.calls[0]&&!unknownBypass.calls[0].rescue,'the Tier 2 call is read_only (no rescue rules)');
    assert(unknownBypass.calls[0]&&unknownBypass.calls[0].user.includes('Why does the planner skip weekends for this?'),
      'the read-only prompt includes the user question');
    assert(!unknownBypass.calls[0].tools.some(tool=>['patch_open_item','complete_open_item','plan_open_item'].includes(tool))
      && unknownBypass.calls[0].tools.filter(tool=>['answer_schedule','answer_items','lookup_item','answer_weather','answer_settings'].includes(tool)).length===5,
      'read-only tools are exactly the five read tools');
    assert(unknownBypass.answer&&/plan for this item/.test(unknownBypass.answer)&&unknownBypass.kind==='local-llm',
      'the streamed answer lands in session.answer with the on-device kind');
    assert(!unknownBypass.changes&&!unknownBypass.actions&&unknownBypass.dataSame,'read-only turn staged nothing and wrote nothing');
    assert(!unknownBypass.needlePasses,'zero Needle passes ran for the unknown-intent bypass');

    console.log('\n[free] "after 5pm" searches later gaps; exact start checks the exact window');
    const freeTurn=await page.evaluate(async()=>{
      const dow=new Date(llmTest.now).getDay();
      llmTest.seed([{hid:'walk',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}],{
        blockedTimes:[
          {label:'Busy five',days:[dow],start:17*60,end:18*60},
          {label:'Evening hold',days:[dow],start:19*60,end:23*60+59}
        ]
      });
      llmTest.refreshWeek();
      llmTest.reset();
      const request='Do I have 45 minutes free after 5pm?';
      const intent=assistantFocusQuestionIntent(request,llmTest.open('walk'));
      const session=llmTest.open('walk');
      await assistantFocusTurn(session,request,llmTest.decliningOptions());
      const exactSession=llmTest.open('walk');
      await assistantFocusTurn(exactSession,'Am I free at 5pm for 45 minutes?',llmTest.decliningOptions());
      const exact=exactSession.answer;
      return {
        intent,
        calls:window.__llmCalls.length,
        answer:session.answer&&session.answer.text,
        exact:exact.text
      };
    });
    assert(freeTurn.intent===null,'the quantity-bearing free-time question has a null deterministic intent');
    assert(freeTurn.calls===0,'a fully specified availability question uses the schedule directly');
    assert(/contiguous 45m opening from 6pm to 7pm/i.test(freeTurn.answer),
      `answer_schedule found the 6pm–7pm opening, not the 5pm conflict: ${freeTurn.answer}`);
    assert(/Only 0m of 45m/.test(freeTurn.exact)&&/mostly taken/.test(freeTurn.exact),
      `the exact 5:00–5:45 interval reports the conflict: ${freeTurn.exact}`);

    console.log('\n[lookup] duplicate names resolve by targetId; explicit misses stay structured');
    const lookupTurns=await page.evaluate(async()=>{
      const now=llmTest.now;
      llmTest.seed([
        {hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[{ts:now-86400000,minutes:20,note:'route A'}],lastLog:now-86400000},
        {hid:'walk2',name:'Walk',type:'keepup',target:7,durationMinutes:45,logs:[]},
        {hid:'stretch1',name:'Stretch',type:'keepup',target:3,logs:[]},
        {hid:'stretch2',name:'Stretch',type:'task',dueDate:now,logs:[]}
      ]);
      llmTest.refreshWeek();
      llmTest.reset();
      const session=llmTest.open('walk1');
      llmTest.script([
        {text:'',toolCalls:[{id:'h1',name:'lookup_item',arguments:{query:'history'}}]},
        {text:'Read the history above.'}
      ]);
      await assistantFocusTurn(session,'How consistent have I been with this?',llmTest.decliningOptions());
      const context=assistantBuildContext(llmTest.now);
      const pronoun=await assistantLocalLlmReadAdapter({name:'lookup_item',arguments:{name:'this',query:'history'}},session,context);
      const ambiguous=await assistantLocalLlmReadAdapter({name:'lookup_item',arguments:{name:'Stretch',query:'summary'}},session,context);
      const missing=await assistantLocalLlmReadAdapter({name:'lookup_item',arguments:{name:'Nonexistent',query:'summary'}},session,context);
      return {
        history:window.__llmCalls[1]&&((window.__llmCalls[1].messages||[]).filter(m=>m.role==='tool').pop()||{}).content||'',
        pronoun:{ok:pronoun.ok,text:pronoun.text||''},
        ambiguous:{ok:ambiguous.ok,error:ambiguous.error,choices:ambiguous.choices},
        missing:{ok:missing.ok,error:missing.error,text:missing.text||''}
      };
    });
    assert(/route A/.test(lookupTurns.history)&&/Walk/.test(lookupTurns.history),
      `omitted-name lookup resolved walk1's history through the open session: ${lookupTurns.history}`);
    assert(lookupTurns.pronoun.ok&&/route A/.test(lookupTurns.pronoun.text),
      `"this" resolves by targetId even with two saved Walk items: ${JSON.stringify(lookupTurns.pronoun)}`);
    assert(!lookupTurns.ambiguous.ok&&lookupTurns.ambiguous.error==='AMBIGUOUS'&&(lookupTurns.ambiguous.choices||[]).length>=2,
      'an explicit ambiguous name returns a structured AMBIGUOUS result');
    assert(!lookupTurns.missing.ok&&lookupTurns.missing.error==='UNKNOWN',
      'an explicit unknown name returns a structured UNKNOWN result');

    console.log('\n[read-only] pending edits and confirmations survive write-tool attempts');
    const readOnlyGuard=await page.evaluate(async()=>{
      llmTest.seed([
        {hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[{ts:llmTest.now-86400000,minutes:20,note:'route A'}],lastLog:llmTest.now-86400000},
        {hid:'gym',name:'Gym',type:'keepup',target:3,durationMinutes:60,logs:[]}
      ]);
      llmTest.refreshWeek();
      llmTest.reset();
      const session=llmTest.open('walk1');
      assistantFocusStageParsed(session,'durationMinutes',{ok:true,op:'set',value:45},'make it 45 minutes',1,false);
      const built=assistantFocusBuildAction(session,'log','I did it today');
      if(built)(session.itemActions=session.itemActions||[]).push(built);
      const pending={changes:JSON.parse(JSON.stringify(session.changes)),actions:JSON.parse(JSON.stringify(session.itemActions))};
      llmTest.script([
        {text:'',toolCalls:[
          {id:'w1',name:'complete_open_item',arguments:{action:'log',spanIndex:0}},
          {id:'w2',name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:0}]}}
        ]},
        {text:'That question is about your plan, not an edit.'}
      ]);
      await assistantFocusTurn(session,'Why does the planner skip weekends for this, and what about Gym?',llmTest.decliningOptions());
      return {
        pending,
        changes:session.changes,
        actions:session.itemActions,
        answer:session.answer&&session.answer.text,
        calls:window.__llmCalls.length,
        dataSame:JSON.stringify(load())===JSON.stringify(load())
      };
    });
    assert(readOnlyGuard.changes.length===1&&readOnlyGuard.changes[0].value===45,
      'the staged 45-minute edit survived the read-only turn byte-for-byte');
    assert(readOnlyGuard.actions.length===1&&readOnlyGuard.actions[0].pendingComplete,
      'the pending log confirmation survived the read-only turn');
    assert(/plan, not an edit/.test(readOnlyGuard.answer||''),'the final prose answer still streamed after rejection');

    console.log('\n[rescue] a clean dead-end edit stages through the review card and saves');
    // "Make this 30 minutes and pin it" nominates keyword jobs, so a scripted
    // Needle decline asks its own clarifications — the rescue must not and
    // does not override them. The rescue turn here drives the module directly,
    // the way the escalation hook calls it after a clean generic dead-end.
    const rescueStage=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,pinned:false,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      const session=llmTest.open('walk1');
      llmTest.script([
        {text:'',toolCalls:[{id:'p1',name:'patch_open_item',arguments:{edits:[
          {field:'durationMinutes',spanIndex:0},{field:'pinned',spanIndex:1}
        ]}}]}
      ]);
      const before=JSON.stringify(load());
      const out=await assistantLocalLlmRunFocusedTurn(session,'Make this 30 minutes and pin it',{mode:'rescue'});
      const stagedSame=before===JSON.stringify(load());
      const fields=session.changes.map(change=>change.field);
      const wrote=await assistantFocusCommit(session);
      const saved=load().find(item=>item.hid==='walk1');
      return {
        cancelled:Boolean(out&&out.cancelled),
        stagedSame,fields,
        actions:(session.itemActions||[]).length,
        calls:window.__llmCalls.length,
        rescue:window.__llmCalls[0]&&window.__llmCalls[0].rescue,
        wrote:wrote&&wrote.ok,
        duration:saved&&saved.durationMinutes,
        pinned:Boolean(saved&&saved.pinned)
      };
    });
    assert(rescueStage.calls===1&&rescueStage.rescue,'the rescue turn called the bridge once in rescue mode');
    assert(rescueStage.stagedSame,'nothing persisted before Save');
    assert(rescueStage.fields.includes('durationMinutes')&&rescueStage.fields.includes('pinned'),
      `both host-span edits staged into the review card: ${rescueStage.fields.join(', ')}`);
    assert(!rescueStage.actions,'the rescue did not invent an item action');
    assert(rescueStage.wrote&&rescueStage.duration===30&&rescueStage.pinned,'Save applied the staged values');

    console.log('\n[guards] negated edits, fabricated spans, and unrelated actions never stage');
    const guards=await page.evaluate(()=>{
      const session=llmTest.open('walk1');
      const verifyPatch=(request,edits)=>{
        const state={request,spans:assistantFieldSpans(request)};
        const errors=[];
        return assistantLocalLlmVerifyPatch({name:'patch_open_item',arguments:{edits}},state,session);
      };
      const negated=verifyPatch("Don't change the duration to 90 minutes",[{field:'durationMinutes',spanIndex:0}]);
      const fabricated=verifyPatch('Make this 30 minutes',[{field:'durationMinutes',spanIndex:5}]);
      const outOfRange=verifyPatch('Make this 30 minutes',[{field:'durationMinutes',spanIndex:'x'}]);
      const verifyAction=(request,call)=>{
        const state={request,spans:assistantFieldSpans(request)};
        return assistantLocalLlmVerifyAction(call,state,session,'complete');
      };
      const missingSpan=verifyAction('Push this out until next Monday',{name:'complete_open_item',arguments:{action:'log'}});
      const unrelatedSpan=verifyAction('Push this out until next Monday',{name:'complete_open_item',arguments:{action:'log',spanIndex:0}});
      const negatedAction=verifyAction("Don't mark it done yet",{name:'complete_open_item',arguments:{action:'log',spanIndex:0}});
      llmTest.seed([{hid:'walkUndo',name:'Walk',type:'keepup',target:7,durationMinutes:30,
        logs:[{ts:llmTest.now-86400000,minutes:30}],lastLog:llmTest.now-86400000}]);
      const undoSession=llmTest.open('walkUndo');
      const undoDidnt=assistantLocalLlmVerifyAction(
        {name:'complete_open_item',arguments:{action:'undo',spanIndex:0}},
        {request:"I didn't do this yesterday",spans:assistantFieldSpans("I didn't do this yesterday")},
        undoSession,'complete');
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      const splitSession=llmTest.open('walk1');
      const dontSplit=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'breakable',spanIndex:0}]}},
        {request:"Don't split this",spans:assistantFieldSpans("Don't split this")},
        splitSession);
      return {
        stagedNone:!negated.staged&&!fabricated.staged&&!outOfRange.staged&&!missingSpan.staged&&!unrelatedSpan.staged&&!negatedAction.staged,
        negated:negated.errors[0]||'',
        unrelated:unrelatedSpan.errors[0]||'',
        negatedAction:negatedAction.errors[0]||'',
        undoDidntOk:undoDidnt.staged||undoDidnt.clarified,
        dontSplitStaged:dontSplit.staged&&splitSession.changes.some(c=>c.field==='breakable'&&c.value===false),
        changes:session.changes.length,
        actions:(session.itemActions||[]).length,
        value90:JSON.stringify(session.changes).includes('90')
      };
    });
    assert(guards.stagedNone,'every hostile write attempt was rejected');
    assert(/keeps the current setting/.test(guards.negated),`the full-span negation guard fired: ${guards.negated}`);
    assert(/affirmatively request/.test(guards.unrelated),`the unrelated completion span was rejected: ${guards.unrelated}`);
    assert(/declines the action/.test(guards.negatedAction),`"Don't mark it done yet" was rejected: ${guards.negatedAction}`);
    assert(guards.undoDidntOk,'undo with "I didn\'t do this" passes the undo cue guard');
    assert(guards.dontSplitStaged,'"Don\'t split this" stages breakable=false');
    assert(!guards.changes&&!guards.actions&&!guards.value90,'nothing staged, no invented 90-minute value');

    console.log('\n[rescue] one repair retry, then a visible question — never a guess');
    const repairTurn=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      const session=llmTest.open('walk1');
      llmTest.script([
        {text:'',toolCalls:[{id:'p1',name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:9}]}}]},
        {text:'',toolCalls:[{id:'p2',name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:9}]}}]}
      ]);
      await assistantLocalLlmRunFocusedTurn(session,'Make this 30 minutes',{mode:'rescue'});
      return {
        calls:window.__llmCalls.length,
        changes:session.changes.length,
        question:(session.unresolved||[]).map(row=>row.question).join(' | ')
      };
    });
    assert(repairTurn.calls===2,'the repair retry ran exactly once more');
    assert(!repairTurn.changes,'the still-invalid span staged nothing');
    assert(/setting and value/.test(repairTurn.question)&&!/spanIndex/.test(repairTurn.question),`the validation question surfaced: ${repairTurn.question}`);

    console.log('\n[rescue] plan staging cites an affirmative plan span');
    const planStage=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      const session=llmTest.open('walk1');
      llmTest.script([
        {text:'',toolCalls:[{id:'pl1',name:'plan_open_item',arguments:{action:'add',spanIndex:0}}]}
      ]);
      const before=JSON.stringify(load());
      const out=await assistantLocalLlmRunFocusedTurn(session,'Add this to Friday',{mode:'rescue'});
      const action=(session.itemActions||[])[0]||null;
      return {
        cancelled:Boolean(out&&out.cancelled),
        stagedSame:before===JSON.stringify(load()),
        plan:action&&action.pendingPlan?{key:action.pendingPlan.key,action:action.pendingPlan.action}:null,
        summary:action&&action.summary||''
      };
    });
    assert(planStage.stagedSame&&!planStage.plan===false,'the plan staged as a confirmation, not a write');
    assert(planStage.plan&&planStage.plan.action==='add'&&/2026-11-13/.test(planStage.plan.key),
      `the one-day plan landed on Friday: ${planStage.summary}`);

    console.log('\n[boundaries] guidance pickers stay blocked; Needle runtime crashes recover via Tier 2 when ready');
    const boundaries=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      const clarified=llmTest.open('walk1');
      clarified.unresolved.push({field:'guidance',phrase:'detail',question:'Which setting?',choices:[{id:'a',label:'A'}],selection:[],blocking:true});
      const clarifiedBlocked=!assistantLocalLlmCanRescueTurn(clarified,{request:'x',revision:clarified.requestRevision,jobs:[]},{handled:false,acted:false});
      // Without Tier 2 ready, a Needle runtime crash keeps the Continue retry path.
      assistantLocalLlmState({phase:'missing'});
      const offlineRetry=llmTest.open('walk1');
      // Wording the everyday reader leaves to Needle, so the crash is reached.
      await assistantFocusTurn(offlineRetry,'Set the duration of each outing to 20 minutes',llmTest.throwingOptions());
      const offlineCalls=window.__llmCalls.length;
      const offlineFieldJobs=(offlineRetry.jobs||[]).some(job=>job.status==='retryable_failed');
      const offlineContinuation=offlineRetry.continuationError;
      // With Tier 2 ready, the exact same Needle runtime crash recovers via Tier 2.
      assistantLocalLlmState({phase:'ready'});
      llmTest.reset();
      llmTest.script([
        {text:'',toolCalls:[{id:'crash1',name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:0}]}}]}
      ]);
      const rescuedRetry=llmTest.open('walk1');
      await assistantFocusTurn(rescuedRetry,'Set the duration of each outing to 20 minutes',llmTest.throwingOptions());
      const rescuedCalls=window.__llmCalls.length;
      const rescuedStaged=rescuedRetry.changes.some(c=>c.field==='durationMinutes'&&c.value===20);
      const rescuedContinuation=rescuedRetry.continuationError;
      return {clarifiedBlocked,offlineCalls,offlineFieldJobs,offlineContinuation,rescuedCalls,rescuedStaged,rescuedContinuation};
    });
    assert(boundaries.clarifiedBlocked,'a guidance picker blocks the rescue gate');
    assert(boundaries.offlineCalls===0&&boundaries.offlineFieldJobs&&/Continue|retry/i.test(boundaries.offlineContinuation),
      'without Tier 2 ready, a retryable failure keeps the Continue path');
    assert(boundaries.rescuedCalls===1&&boundaries.rescuedStaged&&!boundaries.rescuedContinuation,
      'with Tier 2 ready, a Needle runtime crash escalates to Tier 2, stages the edit, and clears continuationError');

    console.log('\n[closed] the expanded bounded-clause fast path recognizes the new fields');
    const closed=await page.evaluate(()=>{
      const checks=(kind,extra)=>{
        const session=llmTest.open('walk1',kind,extra);
        const idFor=text=>{
          const state={request:text,spans:assistantFieldSpans(text),catalog:assistantFieldCatalog()};
          return assistantFieldClosedBoundedId(state,session,text);
        };
        return {
          frequency:idFor('every day'),
          counted:idFor('3 times a week'),
          window:idFor('9am to 5pm'),
          solar:idFor('after sunset'),
          split:idFor('allow splitting'),
          splitOff:idFor("don't split"),
          snooze:idFor('snooze until next monday'),
          due:kind==='task'?idFor('due friday'):null,
          start:kind==='task'?idFor('start at 6am'):null,
          reminder:idFor('remind me at the start')
        };
      };
      return {habit:checks('habit'),task:checks('task')};
    });
    assert(closed.habit.frequency==='frequency'&&closed.habit.counted==='frequency','frequency clauses are bounded');
    assert(closed.habit.window==='allowedWindow'&&closed.habit.solar==='allowedWindow','window clauses are bounded');
    assert(closed.habit.split==='breakable'&&closed.habit.splitOff==='breakable','splitting clauses are bounded');
    assert(closed.habit.snooze==='snoozedUntil','snooze clauses are bounded');
    assert(closed.task.due==='dueDate'&&closed.task.start==='dueTime','task due clauses are bounded');
    assert(closed.habit.reminder==='reminderStart','native reminder fields activate on the native bridge');

    console.log('\n[stop] abort fires out-of-band and late responses are discarded');
    const stopTest=await page.evaluate(async()=>{
      llmTest.seed([
        {hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]},
        {hid:'gym',name:'Gym',type:'keepup',target:3,durationMinutes:60,logs:[]}
      ]);
      llmTest.refreshWeek();
      llmTest.reset();
      let release;
      const gate=new Promise(resolve=>{release=resolve;});
      llmTest.script([{block:{promise:gate,result:{text:'LATE ANSWER'}}}]);
      const sessionA=llmTest.open('walk1');
      const pending=assistantLocalLlmRunFocusedTurn(sessionA,'Why does the planner skip weekends for this?',{mode:'read_only'});
      for(let i=0;i<200&&window.__llmCalls.length<1;i++)await new Promise(r=>setTimeout(r,5));
      const requestId=window.__llmCalls[0]&&window.__llmCalls[0].requestId;
      assistantAbortInFlight();
      const abortedBeforeResolve=window.__llmAborts.slice();
      const sessionB=llmTest.open('gym');
      const bBefore=JSON.stringify({answer:sessionB.answer,changes:sessionB.changes,actions:sessionB.itemActions});
      __llmEmit({requestId,delta:' LATE TOKEN'});
      release({text:'LATE ANSWER',toolCalls:[]});
      const out=await pending;
      __llmEmit({requestId,delta:' LATER TOKEN'});
      const bAfter=JSON.stringify({answer:sessionB.answer,changes:sessionB.changes,actions:sessionB.itemActions});
      return {
        requestId,abortedBeforeResolve,
        cancelled:Boolean(out&&out.cancelled),
        aAnswer:sessionA.answer&&sessionA.answer.text,
        bClean:bBefore===bAfter
      };
    });
    assert(stopTest.abortedBeforeResolve.includes(stopTest.requestId),
      `abort(requestId) fired immediately, without awaiting complete(): ${JSON.stringify(stopTest.abortedBeforeResolve)}`);
    assert(stopTest.cancelled,'the stale turn reported cancelled');
    assert(!stopTest.aAnswer,'the late completion never reached item A');
    assert(stopTest.bClean,'item B received zero tokens or mutations from item A');

    console.log('\n[oom] a native model error unblocks the composer and keeps the draft');
    const oomTurn=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      llmTest.script([]);
      const originalComplete=window.TingsNative.localLlm.complete;
      window.TingsNative.localLlm.complete=async()=>{throw new Error('not enough memory');};
      const session=llmTest.open('walk1');
      session.changes.push({field:'durationMinutes',op:'set',value:40,source:'kept'});
      const out=await assistantFocusTurn(session,'Why is this habit so hard for me?',llmTest.decliningOptions());
      window.TingsNative.localLlm.complete=originalComplete;
      return {
        type:out&&out.type,
        kept:session.changes.length===1&&session.changes[0].value===40,
        question:(session.unresolved||[]).map(row=>row.question).join(' | ')
      };
    });
    assert(oomTurn.type==='focus'&&!oomTurn.kept===false,'the turn returned a review instead of throwing');
    assert(oomTurn.kept,'the staged draft survived the simulated OOM');
    assert(/could not answer/.test(oomTurn.question),`the composer unblocked with a polite notice: ${oomTurn.question}`);

    console.log('\n[fallback] Needle generic dead-ends escalate cleanly while real clarifications stay blocked');
    const fallbackChecks=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      llmTest.refreshWeek();
      llmTest.reset();
      // 1. Generic fallback/unextracted rows DO allow rescue; multi-choice & real invalid errors do NOT.
      const sGeneric=llmTest.open('walk1');
      sGeneric.unresolved.push({field:'guidance',phrase:'push this out',question:'Which setting?',choices:[{id:'field:snoozedUntil',label:'Snooze'}],genericFallback:true});
      const genericAllowed=assistantLocalLlmCanRescueTurn(sGeneric,{request:'Push this out',revision:sGeneric.requestRevision,jobs:[{id:'snoozedUntil',status:'needs_input',unextracted:true,revision:sGeneric.requestRevision}]},{handled:false,acted:false});
      const sMulti=llmTest.open('walk1');
      sMulti.unresolved.push({field:'guidance',phrase:'friday',question:'Which?',choices:[{id:'a',label:'A'},{id:'b',label:'B'}],genericFallback:true});
      const multiBlocked=!assistantLocalLlmCanRescueTurn(sMulti,{request:'Friday',revision:sMulti.requestRevision,jobs:[]},{handled:false,acted:false});
      const sInvalid=llmTest.open('walk1');
      sInvalid.unresolved.push({field:'durationMinutes',question:'Too long',choices:[]});
      const invalidBlocked=!assistantLocalLlmCanRescueTurn(sInvalid,{request:'9999 min',revision:sInvalid.requestRevision,jobs:[{id:'durationMinutes',status:'needs_input',unextracted:false,revision:sInvalid.requestRevision}]},{handled:false,acted:false});

      // 2. End-to-end: Needle declines every pass on a colloquial edit -> Tier 2 rescues & clears genericFallback rows.
      const sRescue=llmTest.open('walk1');
      llmTest.script([
        {text:'',toolCalls:[{id:'r1',name:'patch_open_item',arguments:{edits:[{field:'priority',spanIndex:0}]}}]}
      ]);
      await assistantFocusTurn(sRescue,'Bump this up to high priority',llmTest.decliningOptions());
      const rescueCalls=window.__llmCalls.length;
      const rescueMode=window.__llmCalls[0]&&window.__llmCalls[0].rescue;
      const rescueStaged=sRescue.changes.some(c=>c.field==='priority'&&c.value===1);
      const staleFallback=(sRescue.unresolved||[]).some(r=>r.genericFallback||r.field==='request');

      // 3. Voice-style question without "?" & "Can you check..." / "Explain" bypass Needle in read_only mode.
      llmTest.reset();
      llmTest.script([{text:'You have 60 minutes free after 6pm.',toolCalls:[]}]);
      const sVoice=llmTest.open('walk1');
      await assistantFocusTurn(sVoice,'Can you check if I have 45 minutes free tonight',llmTest.decliningOptions());
      const voiceCalls=window.__llmCalls.length;
      const voiceReadOnly=Boolean(window.__llmCalls[0]&&!window.__llmCalls[0].rescue);
      const voiceNeedle=(sVoice.trace||[]).filter(row=>row.family&&row.family!=='local-llm').length;

      llmTest.reset();
      llmTest.script([{text:'Walk is a daily 30-minute habit.',toolCalls:[]}]);
      const sExplain=llmTest.open('walk1');
      await assistantFocusTurn(sExplain,'Explain',llmTest.decliningOptions());
      const explainCalls=window.__llmCalls.length;
      const explainReadOnly=Boolean(window.__llmCalls[0]&&!window.__llmCalls[0].rescue);
      const explainNeedle=(sExplain.trace||[]).filter(row=>row.family&&row.family!=='local-llm').length;

      // 4. Question with incidental edit words ("Should I change this to 45 minutes?")
      // tries Needle first, then escalates to Tier 2 in read_only mode (NOT rescue).
      llmTest.reset();
      llmTest.script([{text:'30 minutes fits better today than 45 minutes.',toolCalls:[]}]);
      const sShould=llmTest.open('walk1');
      await assistantFocusTurn(sShould,'Should I change this to 45 minutes?',llmTest.decliningOptions());
      const shouldCalls=window.__llmCalls.length;
      const shouldReadOnly=Boolean(window.__llmCalls[0]&&!window.__llmCalls[0].rescue);

      return {genericAllowed,multiBlocked,invalidBlocked,rescueCalls,rescueMode,rescueStaged,staleFallback,
        voiceCalls,voiceReadOnly,voiceNeedle,explainCalls,explainReadOnly,explainNeedle,shouldCalls,shouldReadOnly};
    });
    assert(fallbackChecks.genericAllowed,'generic Needle fallback/unextracted dead-ends allow Tier 2 rescue');
    assert(fallbackChecks.multiBlocked,'multi-choice ambiguity still blocks Tier 2 rescue');
    assert(fallbackChecks.invalidBlocked,'real field-level invalid-value needs_input still blocks Tier 2 rescue');
    assert(fallbackChecks.rescueCalls===1&&fallbackChecks.rescueMode&&fallbackChecks.rescueStaged&&!fallbackChecks.staleFallback,
      `unhandled Needle edit escalated to Tier 2 rescue, staged the change, and cleared stale fallback notices: ${JSON.stringify(fallbackChecks)}`);
    assert(fallbackChecks.voiceCalls===1&&fallbackChecks.voiceReadOnly&&fallbackChecks.voiceNeedle===0,
      '"Can you check..." bypassed Needle directly to Tier 2 read_only');
    assert(fallbackChecks.explainCalls===1&&fallbackChecks.explainReadOnly&&fallbackChecks.explainNeedle===0,
      '"Explain" bypassed Needle directly to Tier 2 read_only');
    assert(fallbackChecks.shouldCalls===1&&fallbackChecks.shouldReadOnly,
      '"Should I change this to 45 minutes?" escalated to Tier 2 in read_only mode (with read tools, zero writes)');

    console.log('\n[recovery] Needle parse failures and partial failures recover safely via Tier 2 canonical values');
    const parseRecovery=await page.evaluate(async()=>{
      llmTest.seed([{hid:'walk1',name:'Walk',type:'keepup',target:7,durationMinutes:30,pinned:false,logs:[]}]);
      llmTest.refreshWeek();
      const needleAccept=()=>({
        extract:async spec=>{
          if(spec.family==='families')return {confidence:1,function_calls:[{arguments:{evidence:'',outside:''}}]};
          if(spec.family==='completeness'||spec.family==='family-routing')return {confidence:1,function_calls:[{arguments:{family:'conversation',missing:''}}]};
          const [key,prop]=Object.entries(spec.tool.parameters.properties)[0];
          return {confidence:1,function_calls:[{name:spec.tool.name,arguments:{[key]:prop.enum?.[0]||''}}]};
        },
        rank:async()=>({rankings:[]})
      });
      // 1. Full Needle parse failure ("Allowed hours: after dinner until bedtime") escalates and recovers via canonical value.
      llmTest.reset();
      llmTest.script([
        {text:'',toolCalls:[{id:'pr1',name:'patch_open_item',arguments:{edits:[
          {field:'allowedWindow',spanIndex:0,value:'7pm to 10pm'}
        ]}}]}
      ]);
      const sParse=llmTest.open('walk1');
      await assistantFocusTurn(sParse,'Allowed hours: after dinner until bedtime',needleAccept());
      const parseMat=assistantFocusMaterialize(sParse);
      const parseRescued=window.__llmCalls.length===1&&window.__llmCalls[0].rescue
        &&parseMat.allowedTimeStart===1140&&parseMat.allowedTimeEnd===1320
        &&sParse.changes.some(c=>c.field==='allowedWindow'&&c.uncertain===true)
        &&!sParse.unresolved.length;
      const parsePromptHasHint=String(window.__llmCalls[0]?.messages?.[1]?.content||'').includes('Needs rescue:');

      // 2. Partial Needle success ("Set pinned to on, and snooze until the start of next month") keeps pinned and rescues snoozedUntil.
      llmTest.reset();
      llmTest.script([
        {text:'',toolCalls:[{id:'pr2',name:'patch_open_item',arguments:{edits:[
          {field:'snoozedUntil',spanIndex:1,value:'2026-12-01'}
        ]}}]}
      ]);
      const sPartial=llmTest.open('walk1');
      await assistantFocusTurn(sPartial,'Set pinned to on, and snooze until the start of next month',needleAccept());
      const partialMat=assistantFocusMaterialize(sPartial);
      const partialRescued=window.__llmCalls.length===1&&partialMat.pinned===true
        &&partialMat.snoozedUntil!=null&&!sPartial.unresolved.length;

      // 3. Anti-hallucination safety guards on canonical value:
      const sGuard=llmTest.open('walk1');
      const negWithVal=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:0,value:'90 minutes'}]}},
        {request:"Don't change the duration to 90 minutes",spans:assistantFieldSpans("Don't change the duration to 90 minutes")},sGuard);
      const sRawWins=llmTest.open('walk1');
      const rawWins=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:0,value:'90 minutes'}]}},
        {request:'Make this 30 minutes',spans:assistantFieldSpans('Make this 30 minutes')},sRawWins);
      const sMismatch=llmTest.open('walk1');
      const durMismatch=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:0,value:'90 minutes'}]}},
        {request:'Make this about 30 minutes or so',spans:assistantFieldSpans('Make this about 30 minutes or so')},sMismatch);
      const sHardPolicy=llmTest.open('walk1');
      const hardPolicyBlocked=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'allowedWindow',spanIndex:0,value:'6am to 8pm'}]}},
        {request:'Not at night',spans:assistantFieldSpans('Not at night')},sHardPolicy);
      const sUnknownPlace=llmTest.open('walk1');
      const fakePlace=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'places',spanIndex:0,value:'Mars'}]}},
        {request:'Only at Mars',spans:assistantFieldSpans('Only at Mars')},sUnknownPlace);
      // 4. Local-LLM exposes drop-warning reminder tools and rejects fabricated lengths/numbers.
      const sDrop=llmTest.open('walk1');
      const writeTools=assistantLocalLlmWriteTools(sDrop);
      const patchEnum=writeTools.find(t=>t.name==='patch_open_item')?.parameters?.properties?.edits?.items?.properties?.field?.enum||[];
      const hasDropTools=patchEnum.includes('reminderMissed')&&patchEnum.includes('reminderMissedLead')&&patchEnum.includes('reminderEnd');
      const fakeTimer=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'timerAutoStopMinutes',spanIndex:0,value:'10 min'}]}},
        {request:"Enable alarm when it's about to drop",spans:assistantFieldSpans("Enable alarm when it's about to drop")},sDrop);
      const fakeLead=assistantLocalLlmVerifyPatch(
        {name:'patch_open_item',arguments:{edits:[{field:'reminderMissedLead',spanIndex:0,value:'5 min'}]}},
        {request:"Enable alarm when it's about to drop",spans:assistantFieldSpans("Enable alarm when it's about to drop")},sDrop);
      // Repair loop: if local-LLM first hallucinates timerAutoStopMinutes=10 on "Enable alarm when it's about to drop",
      // the verifier rejects it and feeds back the error so round 2 stages reminderMissed=alarm instead.
      llmTest.reset();
      llmTest.script([
        {text:'',toolCalls:[{id:'bad1',name:'patch_open_item',arguments:{edits:[{field:'timerAutoStopMinutes',spanIndex:0,value:'10 min'}]}}]},
        {text:'',toolCalls:[{id:'fix1',name:'patch_open_item',arguments:{edits:[{field:'reminderMissed',spanIndex:0,value:'alarm'}]}}]}
      ]);
      const sDropRescue=llmTest.open('walk1');
      await assistantFocusTurn(sDropRescue,"Enable alarm when it's about to drop",llmTest.decliningOptions());
      const dropRescued=window.__llmCalls.length===2
        &&sDropRescue.changes.length===1&&sDropRescue.changes[0].field==='reminderMissed'&&sDropRescue.changes[0].value==='alarm'
        &&!sDropRescue.unresolved.length;
      // Local-LLM rescue can also stage both reminderMissed and reminderMissedLead when a lead time is named.
      llmTest.reset();
      llmTest.script([
        {text:'',toolCalls:[{id:'drop5',name:'patch_open_item',arguments:{edits:[
          {field:'reminderMissed',spanIndex:0,value:'alarm'},
          {field:'reminderMissedLead',spanIndex:0,value:'5 min'}
        ]}}]}
      ]);
      const sDropLeadRescue=llmTest.open('walk1');
      await assistantFocusTurn(sDropLeadRescue,"Enable alarm when it's about to drop 5 mins",llmTest.decliningOptions());
      const dropLeadRescued=window.__llmCalls.length===1
        &&sDropLeadRescue.changes.some(c=>c.field==='reminderMissed'&&c.value==='alarm')
        &&sDropLeadRescue.changes.some(c=>c.field==='reminderMissedLead'&&c.value===5)
        &&!sDropLeadRescue.unresolved.length;
      return {
        parseRescued,parsePromptHasHint,partialRescued,
        negBlocked:!negWithVal.staged,
        rawDurationKept:rawWins.staged&&sRawWins.changes.some(c=>c.field==='durationMinutes'&&c.value===30),
        durMismatchBlocked:!durMismatch.staged&&!sMismatch.changes.length,
        hardPolicyBlocked:!hardPolicyBlocked.staged&&!sHardPolicy.changes.length,
        fakePlaceBlocked:!fakePlace.staged&&!sUnknownPlace.changes.length,
        hasDropTools,
        fakeTimerBlocked:!fakeTimer.staged&&!fakeLead.staged&&!sDrop.changes.length,
        dropRescued,
        dropLeadRescued
      };
    });
    assert(parseRecovery.parseRescued&&parseRecovery.parsePromptHasHint,
      `Needle parse failure escalated with Needs rescue context, staged the canonical window as uncertain, and cleared stale errors: ${JSON.stringify(parseRecovery)}`);
    assert(parseRecovery.partialRescued,
      'partial Needle success preserved already-staged edits while Tier 2 rescued the failed clause');
    assert(parseRecovery.negBlocked&&parseRecovery.rawDurationKept&&parseRecovery.durMismatchBlocked&&parseRecovery.hardPolicyBlocked&&parseRecovery.fakePlaceBlocked,
      `canonical value recovery keeps negation, raw-value priority, duration-mismatch, hard-policy, and saved-catalog safety guards intact: ${JSON.stringify(parseRecovery)}`);
    assert(parseRecovery.hasDropTools&&parseRecovery.fakeTimerBlocked&&parseRecovery.dropRescued&&parseRecovery.dropLeadRescued,
      `local-llm exposes drop-warning reminder tools, blocks invented lengths/leads, repairs hallucinated timer target into reminderMissed=alarm, and stages reminderMissed+lead: ${JSON.stringify(parseRecovery)}`);

    const facts=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([
        {hid:'walk',name:'Walk',type:'keepup',target:7,priority:1,durationMinutes:30,logs:[{ts:t.now-86400000,note:'Evening loop'}]},
        {hid:'gym',name:'Gym',type:'keepup',target:3,priority:1,durationMinutes:60,logs:[]},
        {hid:'due',name:'Submit',type:'task',priority:1,durationMinutes:20,dueDate:t.now-86400000,logs:[]},
        {hid:'later',name:'Return',type:'task',priority:3,durationMinutes:10,logs:[]}
      ]);
      t.reset();
      const answers=[];
      for(const request of ['How long is Gym?','Where should I be when I do this?','How many P1 tasks do I have?','How many tasks are overdue?']){
        const s=t.open('walk');
        await assistantLocalLlmRunFocusedTurn(s,request,{mode:'read_only'});
        answers.push(s.answer?.text);
      }
      return {answers,calls:window.__llmCalls.length};
    });
    assert(!facts.calls&&/1h/.test(facts.answers[0])&&/anywhere/.test(facts.answers[1]),'item facts come from settings, never a completion note');
    assert(facts.answers.slice(2).every(answer=>/^1 task matches/.test(answer)),'counts keep the requested item kind, priority and overdue filters');
    const grounding=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([{hid:'gym',name:'Gym',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      t.reset();
      const s=t.open('gym');
      await assistantLocalLlmRunFocusedTurn(s,'Who can see this habit?',{mode:'read_only'});
      const visibility=s.answer?.text;
      const query='Make it Monday through Thursday after sunset';
      t.script([{toolCalls:[{name:'patch_open_item',arguments:{edits:[
        {field:'allowedWeekdays',spanIndex:0,value:'Sunday'},
        {field:'allowedWindow',spanIndex:0,value:'before noon'}
      ]}}]}]);
      await assistantLocalLlmRunFocusedTurn(s,query,{mode:'rescue'});
      const draft=assistantFocusMaterialize(s);
      const prompt=window.__llmCalls[0]?.messages[1]?.content||'';
      const request='Put this on my plan for Friday at 4pm';
      const mistaken=assistantLocalLlmVerifyPatch({arguments:{edits:[{field:'planByDate',spanIndex:0,value:'Friday'}]}},
        {request,spans:assistantFieldSpans(request)},s);
      return {visibility,count:window.__llmCalls.length,days:draft.allowedWeekdays,start:draft.allowedTimeStartAnchor,
        hints:prompt.includes('allowedWeekdays')&&prompt.includes('allowedWindow'),planChanged:mistaken.staged};
    });
    assert(grounding.count===1&&/individual viewers/.test(grounding.visibility),'shared display permissions cannot identify individual viewers');
    assert(grounding.hints&&grounding.days.join()==='1,2,3,4'&&grounding.start==='maghrib','the same span can supply independent verified weekday and time settings '+JSON.stringify(grounding));
    assert(!grounding.planChanged,'one-day plan requests cannot become permanent deadline changes');

    const translation=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([{hid:'task',name:'Report',type:'task',durationMinutes:90,dueDate:new Date(2026,11,12).getTime(),logs:[]}]);
      const patch=(...edits)=>({toolCalls:[{name:'patch_open_item',arguments:{edits}}]});
      const run=async(request,...script)=>{
        t.reset();
        t.script(script);
        const s=t.open('task','task');
        await assistantLocalLlmRunFocusedTurn(s,request,{mode:'rescue'});
        return {changes:Object.fromEntries(s.changes.map(c=>[c.field,c.field==='dueDate'?dateKey(c.value):c.value])),
          uncertain:s.changes.some(c=>c.uncertain),blocked:s.unresolved.some(r=>r.blocking),
          calls:window.__llmCalls.length,repair:window.__llmCalls[1]?.messages.at(-1).content};
      };
      const length={field:'durationMinutes',spanIndex:0,value:'10 minutes'};
      const windowEdit={field:'allowedWindow',spanIndex:0};
      const date={field:'dueDate',spanIndex:0,value:'2026-12-12'};
      return {
        prose:await run('I need an extra ten minutes on this',{text:'Saved!'},patch(length)),
        partial:await run('Take five minutes off it and set priority to 2',
          patch(length,{field:'priority',spanIndex:99}),patch({field:'priority',spanIndex:1})),
        rewrite:await run('Allowed hours: after dinner until bedtime',patch(windowEdit),patch({...windowEdit,value:'7pm to 10pm'})),
        wrong:await run('Take five minutes off it',{text:'Saved!'},patch(date)),
        friday:await run('I need this in by Friday',patch(date)),
        unrelated:await run('I need this in by Friday',patch(length,{field:'dueTime',spanIndex:0,value:'3pm'},
          {field:'hardDue',spanIndex:0,value:'true'},{field:'allowedWeekdays',spanIndex:0,value:'Friday'}),patch(date)),
        offset:await run('Move the deadline back a couple of days',patch(date)),
        reminder:await run('Buzz me when it starts',patch({field:'reminderStart',spanIndex:0})),
        vague:await run('This can wait another week',patch(length),patch(length))
      };
    });
    assert(translation.prose.calls===2&&translation.prose.changes.durationMinutes===100&&!translation.prose.blocked,'a prose-only response gets one verified retry with the original duration operator');
    assert(translation.partial.calls===2&&translation.partial.changes.durationMinutes===85&&translation.partial.changes.priority===2&&!translation.partial.blocked,'a bad span in a partial call is repaired without replaying the accepted subtraction');
    assert(translation.rewrite.uncertain&&!translation.rewrite.blocked&&translation.rewrite.repair.includes('Parser feedback'),'unfamiliar wording gets field-specific translation feedback and stays marked for review');
    assert(translation.wrong.blocked&&!Object.keys(translation.wrong.changes).length&&translation.wrong.calls===2,'a retry cannot change the subject or loop');
    assert([translation.friday,translation.unrelated].every(r=>Object.keys(r.changes).join()==='dueDate'&&r.changes.dueDate==='2026-11-13'&&!r.blocked),'a deadline cannot acquire an invented clock, length, recurrence or hard deadline');
    assert(translation.offset.changes.dueDate==='2026-12-14'&&translation.reminder.changes.reminderStart==='notification','conversational offsets and start notifications retain their meaning');
    assert(translation.vague.blocked&&!Object.keys(translation.vague.changes).length,'a vague delay cannot copy an unrelated session duration from the snapshot');

    const reliability=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([{hid:'task',name:'Gym',type:'task',durationMinutes:30,dueDate:new Date(2026,11,12).getTime(),logs:[]}]);
      const run=async(request,edits)=>{
        t.reset();
        t.script([{text:'Saved!',toolCalls:[{id:'edits',name:'patch_open_item',arguments:{edits}}]}]);
        const session=t.open('task','task');
        await assistantLocalLlmRunFocusedTurn(session,request,{mode:'rescue'});
        return {patch:Object.fromEntries(session.changes.map(c=>[c.field,c.field==='dueDate'?dateKey(c.value):c.value])),
          blocked:session.unresolved.some(row=>row.blocking),answer:session.answer?.text};
      };
      t.reset();
      t.script([{text:'Done! I saved the change.'}]);
      const prose=t.open('task','task');
      await assistantLocalLlmRunFocusedTurn(prose,'Change priority to 3',{mode:'rescue'});
      const date={field:'dueDate',spanIndex:0,value:'tomorrow'};
      const priority={field:'priority',spanIndex:0,value:'2'};
      t.reset();
      t.script([
        {toolCalls:[{name:'patch_open_item',arguments:{edits:[priority]}}]},
        {toolCalls:[{name:'patch_open_item',arguments:{edits:[{field:'durationMinutes',spanIndex:1}]}}]}
      ]);
      const repaired=t.open('task','task');
      await assistantLocalLlmRunFocusedTurn(repaired,'Set priority to 2 and change the duration to 40 minutes',{mode:'rescue'});
      const recovered=window.__llmCalls.length===2&&!repaired.unresolved.length&&repaired.changes.length===2
        &&assistantFocusMaterialize(repaired).durationMinutes===40&&assistantFocusMaterialize(repaired).priority===2;
      const bad=t.open('task','task'),request='Move the due date three business days later';
      const invented=assistantLocalLlmVerifyPatch({arguments:{edits:[date]}},{request,spans:assistantFieldSpans(request)},bad);
      return {
        rename:await run('Change the name to Buy milk',[{field:'name',spanIndex:0,value:'Invented title'}]),
        missing:await run('Change the due date',[date]),
        date:await run('Change the due date to 1 month later',[date,date]),
        alarm:await run('Set alarm',[{field:'reminderStart',spanIndex:0,value:'off'}]),
        duration:await run('Shorten it by 10 minutes',[{field:'durationMinutes',spanIndex:0,value:'10 min'}]),
        conflict:await run('Set priority to 2 and set priority to 4',[priority,{...priority,spanIndex:1,value:'4'}]),
        partial:await run('Set priority to 2 and change the duration to 40 minutes',[priority]),
        rejected:await run('Set priority to 2 and change the duration to 40 minutes',[priority,{field:'durationMinutes',spanIndex:99}]),
        recovered,falseSave:!prose.answer&&prose.unresolved.length>0&&!prose.changes.length,
        invented:invented.staged
      };
    });
    assert(reliability.rename.patch.name==='Buy milk','the fallback uses the requested title even when the model invents another');
    assert(reliability.missing.blocked&&!Object.keys(reliability.missing.patch).length,'a missing deadline asks for a value without staging a guessed date');
    assert(reliability.recovered,'one bounded retry recovers the omitted clause without changing the first edit');
    assert(reliability.falseSave,'a model claim alone cannot report a successful save');
    assert(reliability.date.patch.dueDate==='2027-01-12'&&!reliability.invented,'fallback cannot replace or double-apply a relative date');
    assert(reliability.alarm.patch.reminderStart==='alarm'&&reliability.duration.patch.durationMinutes===20,'spoken edits override conflicting model suggestions');
    assert(reliability.conflict.blocked&&reliability.conflict.patch.priority===2,'conflicting edits wait for an answer');
    assert(reliability.partial.blocked&&reliability.rejected.blocked&&!reliability.partial.answer,'omitted or invalid edits stay visible and model prose cannot claim a save');

    console.log('\n[native-needle] JS delegates status, download, focus, and rankFields to window.TingsNative.needle');
    const nativeNeedleCheck=await page.evaluate(async()=>{
      const calls=[];
      const prevNative=window.TingsNative;
      window.TingsNative={
        ...prevNative,
        needle:{
          async capabilities(){ calls.push('capabilities'); return {available:true,backend:'native_needle',downloaded:true,loaded:true}; },
          async status(){ calls.push('status'); return {available:true,phase:'loaded',progress:100}; },
          async download(){ calls.push('download'); return {available:true,phase:'ready',progress:100}; },
          async cancelDownload(){ calls.push('cancelDownload'); },
          async remove(){ calls.push('remove'); },
          async load(){ calls.push('load'); return {available:true,phase:'loaded',progress:100}; },
          async focus(req){ calls.push('focus'); return {success:true,confidence:0.95,function_calls:[{name:'duration',arguments:{duration:req.request}}],_readyMs:12}; },
          async rankFields(req){ calls.push('rankFields'); return {rankings:req.queries.map(()=>[{id:'durationMinutes',score:0.9}]),_readyMs:4}; },
          onDownloadProgress(){ return {remove(){}}; }
        }
      };
      const hasDl=await assistantNeedleHasDownload();
      const focusRes=await assistantNeedleFocusRequest({system:'test',request:'30 minutes',tools:[{name:'duration',description:'d',parameters:{type:'object',properties:{}}}]},'focus');
      const rankRes=await assistantNeedleFocusRequest({fields:[{id:'durationMinutes',text:'duration'}],queries:['30 minutes']},'rankFields');
      window.TingsNative=prevNative;
      return {hasDl,calls,focusOk:Boolean(focusRes&&focusRes.function_calls&&focusRes.function_calls[0].name==='duration'),
        rankOk:Boolean(rankRes&&rankRes.rankings&&rankRes.rankings[0][0].id==='durationMinutes')};
    });
    assert(nativeNeedleCheck.hasDl&&nativeNeedleCheck.focusOk&&nativeNeedleCheck.rankOk,
      'native Needle bridge handled status, focus, and rankFields with zero WASM');
    assert(nativeNeedleCheck.calls.includes('focus')&&nativeNeedleCheck.calls.includes('rankFields'),
      `native Needle bridge methods called: ${nativeNeedleCheck.calls.join(', ')}`);

    console.log('\n[os-ai] Android system AI (Gemini Nano) works out of the box with zero app download');
    const osAiCheck=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([{hid:'walk',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      let resetCalled=false;
      const origReset=typeof assistantNeedleResetRuntime==='function'?assistantNeedleResetRuntime:null;
      window.assistantNeedleResetRuntime=()=>{resetCalled=true;};
      const prevCaps=window.__llmCaps;
      const prevStatus=window.TingsNative.localLlm.status;
      window.__llmCaps={
        available:true,backend:'android_aicore',osAiStatus:'available',llamaAvailable:true,
        totalRamMb:4096,platform:'android',recommendedModelId:'system-ai',
        models:[
          {id:'system-ai',label:'Android system AI',sizeBytes:0,minRamMb:0,contextSize:4096,downloaded:true,backend:'android_aicore',osManaged:true,osStatus:'available'},
          {id:'qwen3.5-2b',label:'Qwen3.5 2B',sizeBytes:1280835840,minRamMb:5500,contextSize:4096,downloaded:false,backend:'llama_cpp',osManaged:false}
        ]
      };
      window.TingsNative.localLlm.status=async modelId=>({
        phase:modelId==='system-ai'||!modelId?'ready':'missing',
        progress:modelId==='system-ai'||!modelId?100:0,
        modelId:modelId||'system-ai'
      });
      saveSortSettings({...loadSortSettings(),localAssistant:true,localAssistantFallback:'auto',localAssistantFallbackModel:''});
      await assistantLocalLlmRefresh();
      await assistantLocalLlmCheckStatus();
      syncAssistantLocalLlmControls();
      const panel=document.querySelector('[data-local-llm-panel]');
      const statusText=panel?.querySelector('[data-local-llm-status]')?.textContent||'';
      const downloadHidden=Boolean(panel?.querySelector('[data-local-llm-download]')?.hidden);
      const removeHidden=Boolean(panel?.querySelector('[data-local-llm-remove]')?.hidden);
      const testHidden=Boolean(panel?.querySelector('[data-local-llm-test]')?.hidden);
      const modelRowHidden=Boolean(panel?.querySelector('[data-local-llm-model-row]')?.hidden);
      const selectedModel=panel?.querySelector('#setting-local-llm-model')?.value||'';

      t.reset();
      t.script([{text:'Walk is set to weekdays only, so weekends are skipped.'}]);
      const session=t.open('walk','habit');
      const out=await assistantFocusRunFieldTurn(session,'Why does the planner skip weekends for this?',t.decliningOptions());
      const html=assistantFocusReviewHtml(session);

      if(origReset)window.assistantNeedleResetRuntime=origReset;
      window.__llmCaps=prevCaps;
      window.TingsNative.localLlm.status=prevStatus;
      return {
        chosen:assistantLocalLlmChosenModelId(),
        isOs:assistantLocalLlmIsOsModel(),
        ready:assistantLocalLlmReady(),
        statusText,downloadHidden,removeHidden,testHidden,modelRowHidden,selectedModel,
        resetCalled,
        llmCalls:window.__llmCalls.length,
        answerText:session.answer?.text||'',
        osManagedAnswer:Boolean(session.answer?.osManaged),
        hasAndroidAiTag:html.includes('answered by Android AI'),
        noOffer:!html.includes('data-focus-llm-offer'),
        outType:out?.type
      };
    });
    assert(osAiCheck.chosen==='system-ai'&&osAiCheck.isOs&&osAiCheck.ready,'OS AI is chosen and ready immediately with zero download');
    assert(osAiCheck.statusText.includes('managed by Android')&&osAiCheck.downloadHidden&&osAiCheck.removeHidden&&!osAiCheck.testHidden,'Settings hides download/remove and shows Android system AI ready');
    assert(!osAiCheck.modelRowHidden&&osAiCheck.selectedModel==='system-ai','Settings model selector shows Android system AI selected when multiple backends exist');
    assert(!osAiCheck.resetCalled,'OS AI does not evict Needle WASM heap on 4 GB RAM devices');
    assert(osAiCheck.llmCalls===1&&osAiCheck.osManagedAnswer&&osAiCheck.hasAndroidAiTag&&osAiCheck.noOffer,'OS AI answers questions directly and labels the source as Android AI');

    console.log('\n[inline-download] Needle dead-ends offer inline download with progress and automatic retry');
    const inlineDownload=await page.evaluate(async()=>{
      const t=llmTest;
      t.seed([{hid:'walk',name:'Walk',type:'keepup',target:7,durationMinutes:30,logs:[]}]);
      const prevCaps=window.__llmCaps;
      const prevLocalLlm=window.TingsNative.localLlm;
      let dlListener=null;
      let dlDeferred=null;
      let dlCalls=0;
      let cancelCalls=0;
      let currentPhase='missing';
      window.__llmCaps={
        available:true,backend:'llama_cpp',osAiStatus:'unavailable',llamaAvailable:true,
        totalRamMb:8192,platform:'android',recommendedModelId:'qwen3.5-2b',
        models:[{id:'qwen3.5-2b',label:'Qwen3.5 2B',sizeBytes:1280835840,minRamMb:5500,contextSize:4096,downloaded:false,backend:'llama_cpp',osManaged:false}]
      };
      window.TingsNative={
        ...window.TingsNative,
        localLlm:{
          ...prevLocalLlm,
          capabilities:async()=>window.__llmCaps,
          status:async modelId=>({phase:currentPhase,progress:currentPhase==='ready'?100:0,bytesDownloaded:currentPhase==='ready'?1280835840:0,totalBytes:1280835840,modelId}),
          download:async()=>{
            dlCalls++;
            currentPhase='downloading';
            if(dlListener)dlListener({phase:'downloading',progress:10,bytesDownloaded:128000000,totalBytes:1280835840,modelId:'qwen3.5-2b'});
            dlDeferred={};
            dlDeferred.promise=new Promise((resolve,reject)=>{dlDeferred.resolve=resolve;dlDeferred.reject=reject;});
            await dlDeferred.promise;
            return {phase:'ready',progress:100,bytesDownloaded:1280835840,totalBytes:1280835840,modelId:'qwen3.5-2b'};
          },
          cancelDownload:()=>{
            cancelCalls++;
            currentPhase='missing';
            if(dlDeferred){dlDeferred.reject(new Error('Download cancelled.'));dlDeferred=null;}
          },
          onDownloadProgress:cb=>{dlListener=cb;return{};}
        }
      };
      saveSortSettings({...loadSortSettings(),localAssistant:true,localAssistantFallback:'auto',localAssistantFallbackModel:''});
      await assistantLocalLlmRefresh();
      await assistantLocalLlmCheckStatus();

      const countSession=t.open('walk','habit');
      await assistantFocusTurn(countSession,'How many open habits do I have?',t.decliningOptions());
      const answeredLocally=!countSession.localLlmOffer && /1/.test(countSession.answer?.text || '') && !countSession.requests.length;
      const free=t.open('walk','habit');
      await assistantFocusTurn(free,'Do I have 45 minutes free before dinner?',t.decliningOptions());
      const freeRead=free.localLlmOffer?.mode==='read_only' && !free.requests.length;

      // 1. Pre-Needle unknown question offers inline download
      const qSession=t.open('walk','habit');
      await assistantFocusRunFieldTurn(qSession,'Why does the planner skip weekends for this?',t.decliningOptions());
      const qHtml=assistantFocusReviewHtml(qSession);

      // 2. Post-Needle unhandled edit & question dead-end offer inline download
      const eSession=t.open('walk','habit');
      await assistantFocusRunFieldTurn(eSession,'Push this out until next Monday and bump it to high priority',t.decliningOptions());
      const eHtml=assistantFocusReviewHtml(eSession);

      const qDeadSession=t.open('walk','habit');
      await assistantFocusRunFieldTurn(qDeadSession,'Could I maybe squeeze this in before dinner if it is not raining?',t.decliningOptions());
      const qDeadHtml=assistantFocusReviewHtml(qDeadSession);

      // 3. Fallback turned off hides the inline offer
      saveSortSettings({...loadSortSettings(),localAssistantFallback:'off'});
      const offSession=t.open('walk','habit');
      await assistantFocusRunFieldTurn(offSession,'Why does the planner skip weekends for this?',t.decliningOptions());
      const offHtml=assistantFocusReviewHtml(offSession);
      saveSortSettings({...loadSortSettings(),localAssistantFallback:'auto'});

      // 4. Downloadable OS AI offers "enable system AI" instead of GB download
      window.__llmCaps={
        available:true,backend:'android_aicore',osAiStatus:'downloadable',llamaAvailable:true,
        totalRamMb:8192,platform:'android',recommendedModelId:'system-ai',
        models:[{id:'system-ai',label:'Android system AI',sizeBytes:0,minRamMb:0,contextSize:4096,downloaded:false,backend:'android_aicore',osManaged:true,osStatus:'downloadable'}]
      };
      await assistantLocalLlmRefresh();
      await assistantLocalLlmCheckStatus();
      const osDlSession=t.open('walk','habit');
      await assistantFocusRunFieldTurn(osDlSession,'Why does the planner skip weekends for this?',t.decliningOptions());
      const osDlHtml=assistantFocusReviewHtml(osDlSession);

      // The displayed model is the only download the user agreed to.
      const host=document.createElement('div');
      host.innerHTML=osDlHtml;
      let requested='',retried=0;
      const bridge=window.TingsNative.localLlm;
      const previousDownload=bridge.download;
      bridge.download=async({modelId})=>{
        requested=modelId;
        return {phase:'ready',modelId};
      };
      const osOffer=host.querySelector('[data-focus-llm-download]');
      const handle=()=>assistantLocalLlmHandleOffer(osDlSession,osOffer,()=>{retried++;});
      await Promise.all([handle(),handle()]);
      const single=requested==='system-ai'&&retried===1;
      bridge.download=previousDownload;
      currentPhase='missing';
      await assistantLocalLlmCheckStatus();
      const cancelled=handle();
      await assistantLocalLlmCancelDownload();
      await cancelled;
      dlListener?.({phase:'ready',modelId:'system-ai'});
      const cancelSafe=retried===1&&assistantLocalLlmState().phase==='missing';
      const abandoned=handle();
      osDlSession.localLlmOffer=null;
      dlDeferred.resolve();
      await abandoned;
      const staleSafe=retried===1;

      // A pending status request must not roll back a newer model state.
      const originalStatus=bridge.status;
      let finishStatus;
      bridge.status=()=>new Promise(resolve=>{finishStatus=resolve;});
      const oldStatus=assistantLocalLlmCheckStatus();
      bridge.status=originalStatus;
      currentPhase='missing';
      await assistantLocalLlmCheckStatus();
      finishStatus({phase:'ready',modelId:'system-ai'});
      await oldStatus;
      const staleStatusSafe=!assistantLocalLlmReady();

      const edit=t.open('walk','habit');
      const editText='Bump this up to high priority';
      await assistantFocusTurn(edit,editText,t.decliningOptions());
      const before=JSON.stringify(load());
      host.innerHTML=assistantFocusReviewHtml(edit);
      t.reset();
      t.script([{toolCalls:[{name:'patch_open_item',arguments:{edits:[{field:'priority',spanIndex:0}]}}]}]);
      const retry=assistantLocalLlmHandleOffer(edit,host.querySelector('[data-focus-llm-download]'),
        offer=>assistantFocusTurn(edit,offer.request,{localLlmOffer:offer,...t.decliningOptions()}));
      currentPhase='ready';
      dlDeferred.resolve();
      await retry;
      const rescuedOnce=edit.requests.length===1 && window.__llmCalls.length===1
        && edit.changes.some(c=>c.field==='priority' && c.value===1) && before===JSON.stringify(load());

      dlCalls=0;
      // 5. Full inline click → progress → complete → auto-retry in Detail Summary
      window.__llmCaps={
        available:true,backend:'llama_cpp',osAiStatus:'unavailable',llamaAvailable:true,
        totalRamMb:8192,platform:'android',recommendedModelId:'qwen3.5-2b',
        models:[{id:'qwen3.5-2b',label:'Qwen3.5 2B',sizeBytes:1280835840,minRamMb:5500,contextSize:4096,downloaded:false,backend:'llama_cpp',osManaged:false}]
      };
      currentPhase='missing';
      await assistantLocalLlmRefresh();
      await assistantLocalLlmCheckStatus();
      openDetail(0);
      const liveSession=detailSummaryEnsureSession();
      await assistantFocusRunFieldTurn(liveSession,'Why does the planner skip weekends for this?',t.decliningOptions());
      detailSummaryShowProposal();
      const dlBtn=document.querySelector('#detail-summary-thread [data-focus-llm-download]');
      const dlBtnText=dlBtn?.textContent||'';
      t.reset();
      t.script([{text:'Walk skips weekends because only weekdays are allowed.'}]);
      dlBtn?.click();
      await new Promise(r=>setTimeout(r,40));
      if(dlListener)dlListener({phase:'downloading',progress:45,bytesDownloaded:576000000,totalBytes:1280835840,modelId:'qwen3.5-2b'});
      const progressVal=document.querySelector('#detail-summary-thread [data-focus-llm-offer] progress')?.value||0;
      const hasCancelBtn=Boolean(document.querySelector('#detail-summary-thread [data-focus-llm-cancel]'));
      // Finish download — auto-retry should invoke local LLM and render the answer!
      currentPhase='ready';
      dlDeferred?.resolve();
      for(let i=0;i<30;i++){
        if(liveSession.answer?.kind==='local-llm')break;
        await new Promise(r=>setTimeout(r,30));
      }
      const afterText=document.querySelector('#detail-summary-thread .focus-answer')?.textContent||'';
      const offerGone=!document.querySelector('#detail-summary-thread [data-focus-llm-offer]');

      closeDetail();
      window.__llmCaps=prevCaps;
      window.TingsNative={...window.TingsNative,localLlm:prevLocalLlm};
      await assistantLocalLlmRefresh();
      await assistantLocalLlmCheckStatus();
      return {
        qOffered:Boolean(qSession.localLlmOffer)&&qHtml.includes('data-focus-llm-download')&&qHtml.includes('1.3 GB'),
        eOffered:Boolean(eSession.localLlmOffer)&&eSession.localLlmOffer.mode==='rescue'&&eHtml.includes('data-focus-llm-download'),
        qDeadOffered:Boolean(qDeadSession.localLlmOffer)&&qDeadHtml.includes('data-focus-llm-download'),
        offHidden:!offSession.localLlmOffer&&!offHtml.includes('data-focus-llm-offer'),
        osDlBtn:osDlHtml.includes('enable system AI')&&!osDlHtml.includes('1.3 GB'),
        rescuedOnce,staleStatusSafe,answeredLocally,freeRead,single,cancelSafe,staleSafe,dlCalls,cancelCalls,dlBtnText,progressVal,hasCancelBtn,
        autoRetried:liveSession.answer?.kind==='local-llm'&&afterText.includes('Walk skips weekends'),
        offerGone
      };
    });
    assert(inlineDownload.answeredLocally,'item counts use saved data without a model download or edit revision');
    assert(inlineDownload.freeRead,'quantity-bearing availability question offers read-only help without starting an edit');
    assert(inlineDownload.qOffered,'pre-Needle unknown question offers inline local model download (1.3 GB)');
    assert(inlineDownload.eOffered,'post-Needle unhandled edit offers inline local model download');
    assert(inlineDownload.qDeadOffered,'post-Needle unhandled question dead-end offers inline local model download');
    assert(inlineDownload.offHidden,'turning fallback off suppresses the inline download offer');
    assert(inlineDownload.osDlBtn,'downloadable Android system AI offers "enable system AI" with no GB download');
    assert(inlineDownload.staleStatusSafe,'late status cannot overwrite a newer model check');
    assert(inlineDownload.rescuedOnce,'an inline edit retry stages once, preserves request history and waits for Save');
    assert(inlineDownload.single,'rapid clicks prepare only the displayed system model and retry once');
    assert(inlineDownload.cancelSafe,'cancel prevents late ready events from replaying the request');
    assert(inlineDownload.staleSafe,'replacing the offer while downloading invalidates automatic retry');
    assert(inlineDownload.dlCalls===1&&inlineDownload.dlBtnText.includes('download local model'),'clicking the inline button starts the download directly from chat');
    assert(inlineDownload.progressVal===45&&inlineDownload.hasCancelBtn,'download progress and cancel control update live inside the chat card');
    assert(inlineDownload.autoRetried&&inlineDownload.offerGone,'completing the inline download automatically retries the user request and clears the offer');

    assert(errors.length===0,`no page errors (${errors.slice(0,2).join(' | ')})`);
    console.log(`\nassistant-local-llm-test: ${passed} passed`);
  }catch(err){
    console.error(err);
    process.exitCode=1;
  }finally{
    await browser.close();
  }
})();
