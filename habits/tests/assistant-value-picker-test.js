// Catalog spelling recovery and local, confirmed field-question controls.
const {chromium, BASE, baseHabit, waitForAssistant}=require('./helpers/planner-test-helpers');
let passed=0;
function assert(ok,message){if(!ok)throw new Error(message);passed++;console.log(`  ok: ${message}`);}
(async()=>{
  const browser=process.env.ASSISTANT_TEST_BROWSER==='webkit'
    ?await require('playwright').webkit.launch()
    :await chromium.launch({headless:true});
  try{
    const page=await browser.newPage({serviceWorkers:'block',viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto(BASE);await waitForAssistant(page);
    await page.evaluate(()=>{
      window.pickerTest={
        seed(){
          saveSortSettings({...loadSortSettings(),locations:[
            {id:'a',name:'LocationA',lat:40,lng:-74},{id:'b',name:'LocationB',lat:41,lng:-74},
            {id:'home',name:'Home',lat:40,lng:-74},{id:'work',name:'Work',lat:40,lng:-74},
            {id:'park',name:'Park',lat:40,lng:-74},{id:'gym',name:'Gym',lat:40,lng:-74}
          ],topics:['Health','Learning','Work','Travel','Family','Personal'],weatherProfiles:[{id:'dry',name:'Dry weather',rules:[]} ]});
          save([{hid:'target',name:'Walk',type:'keepup',target:7,durationMinutes:30,priority:2,logs:[],topics:['Work'],locationIds:['home'],anywhereAllowed:true}]);
        },
        open(){return assistantFocusOpen({operation:'edit',kind:'habit',targetId:'target',entry:'detail'});},
        options(decline=false){return {rank:async()=>({rankings:[]}),extract:async spec=>{
          if(spec.family==='families')return {confidence:1,function_calls:[{arguments:{evidence:'',outside:''}}]};
          if(spec.family==='completeness')return {confidence:1,function_calls:[{arguments:{missing:''}}]};
          if(spec.family==='family-routing')return {confidence:1,function_calls:[{arguments:{family:'conversation'}}]};
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
          return {confidence:1,function_calls:[{name:spec.tool.name,arguments:{[key]:decline?'':property.enum?.[0]||''}}]};
        }};}
      };
    });
    const listEdits=await page.evaluate(async()=>{
      pickerTest.seed();save([{...load()[0],locationIds:['home','work'],locationPrefs:{home:'high',work:'little'},anywhereAllowed:false}]);
      const s=pickerTest.open(),before=JSON.stringify(load());
      await assistantFocusTurn(s,'Prefer Park',pickerTest.options());
      await assistantFocusTurn(s,'Remove Park location and add Gym location',pickerTest.options());
      const draft=assistantFocusMaterialize(s);
      const preserved=draft.locationIds.join()==='home,work,gym'&&draft.locationPrefs.home==='high'&&draft.locationPrefs.work==='little'&&!draft.locationPrefs.park;
      const ready=assistantFocusCanSave(s),unchanged=JSON.stringify(load())===before;
      const committed=await assistantFocusCommit(s);
      const saved=load()[0];
      pickerTest.seed();const missing=pickerTest.open(),options=pickerTest.options();
      const extract=options.extract;
      options.extract=spec=>spec.jobId==='places'&&spec.request.includes('add Work')
        ?Promise.resolve({confidence:1,function_calls:[{name:spec.tool.name,arguments:{places:''}}]}):extract(spec);
      await assistantFocusTurn(missing,'Remove Home location and add Work location',options);
      const blocked=!assistantFocusCanSave(missing)&&missing.unresolved.some(q=>q.field==='places')&&!missing.changes.some(c=>c.field==='places');
      pickerTest.seed();const unknown=pickerTest.open();
      await assistantFocusTurn(unknown,'Remove Moonbase location and add Work location',pickerTest.options());
      const question=unknown.unresolved.find(q=>q.field==='places');
      const choice=assistantFocusPickValues(unknown,'places',['home','work']);
      let concurrent=true;
      for(const delayed of ['places','locationPrefs']){
        pickerTest.seed();save([{...load()[0],locationIds:['home','work'],locationPrefs:{home:'high'},anywhereAllowed:false}]);
        const mixed=pickerTest.open(),options=pickerTest.options(),extract=options.extract;
        options.extract=async spec=>{if(spec.jobId===delayed)await new Promise(resolve=>setTimeout(resolve,30));return extract(spec);};
        await assistantFocusTurn(mixed,'Remove Home location and prefer Work location',options);
        const record=assistantFocusMaterialize(mixed);
        concurrent&&=assistantFocusCanSave(mixed)&&record.locationIds.join()==='work'&&record.locationPrefs.work==='high'&&!record.locationPrefs.home;
      }
      return {preserved,ready,unchanged,saved:committed.ok&&saved.locationIds.join()==='home,work,gym'&&!saved.locationPrefs.park,
        blocked,concurrent,unknown:question?.question.includes('Moonbase')&&question.selection.join()==='home,work'&&choice.ok};
    });
    for(const [key,value] of Object.entries(listEdits))assert(value,`list edit: ${key}`);
    const matching=await page.evaluate(()=>{
      pickerTest.seed();const s=pickerTest.open(),def=assistantFieldCatalog().find(f=>f.id==='places');
      const parse=text=>assistantFieldNormalize(def,text,s);
      return {
        typo:parse('This will be done at locaton A'),space:parse('At Location A'),
        transpose:parse('At Wrok'),ambiguous:parse('At LocationC'),unknown:parse('At Moonbase'),
        extended:parse('At Home Annex'),negative:parse('Not at Home'),
        topic:assistantFocusNormalize('topics','Helath',s),
        newTopic:assistantFocusNormalize('topics','Astronomy',s)
      };
    });
    for(const key of ['typo','space'])assert(matching[key].ok&&matching[key].changes[0].value[0]==='a',`${key}: complete location names tolerate spacing and spelling`);
    assert(matching.transpose.ok&&matching.transpose.changes[0].value[0]==='work','adjacent typing errors resolve locally');
    assert(!matching.ambiguous.ok&&!matching.unknown.ok&&!matching.extended.ok&&!matching.negative.ok,'competing names, unknown places, longer names and negation never pick a place');
    assert(/“Moonbase” isn’t a saved place/.test(matching.unknown.error)&&/Which one/.test(matching.ambiguous.error),`questions name the place that was not found (${matching.unknown.error} / ${matching.ambiguous.error})`);
    assert(matching.topic.value[0]==='Health'&&matching.newTopic.value[0]==='Astronomy','topics recover a unique typo and still allow new names');
    const turns=await page.evaluate(async()=>{
      const results=[];
      for(const text of ['This will be done at locaton A','This is done only at locaton A','Only at Location A','This can only be done at LocationA','Do this at LocationA only','This is done at only LocationA','This is only done at LocationA']){
        pickerTest.seed();const s=pickerTest.open(),before=JSON.stringify(load());
        await assistantFocusTurn(s,text,pickerTest.options());
        results.push({text,r:assistantFocusMaterialize(s),ready:assistantFocusCanSave(s),unchanged:before===JSON.stringify(load()),questions:s.unresolved});
      }
      return results;
    });
    for(const [i,result] of turns.entries())assert(result.ready===(i!==0)&&result.unchanged&&result.r.locationIds.join()==='a'&&result.r.anywhereAllowed===(i===0)
      &&(i!==0||result.questions.some(q=>q.placeFollowup)),`full field pipeline: ${result.text} (${JSON.stringify(result.questions)})`);
    const followups=await page.evaluate(async()=>{
      const runs=[];
      for(const answer of ['yes','no']){
        pickerTest.seed();const s=pickerTest.open(),before=JSON.stringify(load());
        await assistantFocusTurn(s,'This will be done at locaton A',pickerTest.options());
        const staged=assistantFocusMaterialize(s).locationIds.join()==='a'&&!assistantFocusCanSave(s);
        const q=s.unresolved.find(row=>row.placeFollowup),trace=s.trace.length;
        const chosen=assistantFocusChoose(s,'anywhereAllowed',answer);
        assistantFocusReviewModel(s);
        const ready=assistantFocusCanSave(s),local=trace===s.trace.length,unchanged=before===JSON.stringify(load());
        const commit=await assistantFocusCommit(s);
        runs.push({ok:staged&&q.choices.length===2&&chosen.ok&&ready&&local&&unchanged&&commit.ok
          &&load()[0].locationIds.join()==='a'&&load()[0].anywhereAllowed===(answer==='yes'),answer,staged,chosen,ready,local,unchanged,commit});
      }
      pickerTest.seed();const explicit=pickerTest.open();
      await assistantFocusTurn(explicit,'Set the place to LocationA; allow anywhere',pickerTest.options());
      const noRepeat=!explicit.unresolved.length&&assistantFocusCanSave(explicit);
      pickerTest.seed();save([{...load()[0],anywhereAllowed:false}]);const restricted=pickerTest.open();
      await assistantFocusTurn(restricted,'Set the place to LocationA',pickerTest.options());
      return {runs,noRepeat,restricted:!restricted.unresolved.length&&assistantFocusCanSave(restricted)&&!assistantFocusMaterialize(restricted).anywhereAllowed};
    });
    assert(followups.runs.every(row=>row.ok),`places stage first, then either Anywhere answer resolves locally and saves only on confirmation (${JSON.stringify(followups.runs)})`);
    assert(followups.noRepeat&&followups.restricted,'explicit Anywhere instructions and existing restrictions avoid unnecessary questions');
    const resolvedFollowup=await page.evaluate(async()=>{
      pickerTest.seed();const s=pickerTest.open();await assistantFocusTurn(s,'This will be done at LocationC',pickerTest.options());
      const first=s.unresolved.some(q=>q.field==='places')&&!s.unresolved.some(q=>q.placeFollowup);
      const trace=s.trace.length;assistantFocusPickValues(s,'places',['a']);
      const next=s.unresolved.some(q=>q.placeFollowup)&&!s.unresolved.some(q=>q.field==='places')&&!assistantFocusCanSave(s);
      assistantFocusCorrect(s,'places','clear');
      return first&&next&&trace===s.trace.length&&!s.unresolved.some(q=>q.placeFollowup);
    });
    assert(resolvedFollowup,'an unknown location is resolved before asking Anywhere; clearing it removes the follow-up');
    const declined=await page.evaluate(async()=>{
      pickerTest.seed();const s=pickerTest.open();await assistantFocusTurn(s,'This will be done at locaton A',pickerTest.options(true));
      return !s.changes.length&&!assistantFocusCanSave(s)&&assistantFocusReviewHtml(s).includes('data-focus-picker="places"');
    });
    assert(declined,'a declined model read asks with saved choices and never supplies a parsed fallback');
    const assignmentGuards=await page.evaluate(async()=>{
      const results=[];
      for(const field of ['places','locationPrefs'])for(const mode of ['decline','suppressed','failure','extra-clause']){
        pickerTest.seed();const s=pickerTest.open(),before=JSON.stringify(load()),options=pickerTest.options(),read=options.extract;
        const request=field==='places'?'Change the location to Home':'Prioritize Home location';
        await assistantFocusTurn(s,request+(mode==='extra-clause'?' unless I am travelling':''),{
          ...options,extract:async spec=>{
            if(spec.jobId===field&&mode==='failure')throw new Error('Interrupted place read');
            const result=await read(spec);
            if(spec.jobId===field&&mode==='decline')Object.keys(result.function_calls[0].arguments).forEach(key=>{result.function_calls[0].arguments[key]='';});
            if(spec.jobId===field&&mode==='suppressed'){result.suppressed_calls=result.function_calls;result.function_calls=[];}
            return result;
          }
        });
        results.push({field,mode,unchanged:before===JSON.stringify(load()),full:s.trace.some(row=>row.family==='families'),
          shortcut:s.trace.some(row=>row.method==='closed-instructions'),
          guarded:mode==='suppressed'?assistantFocusReviewModel(s).needsInterpretation:!s.changes.length&&!assistantFocusCanSave(s)});
      }
      return results;
    });
    assert(assignmentGuards.every(row=>row.unchanged&&row.full&&!row.shortcut&&row.guarded),`named assignments preserve declined, suppressed, failed and qualified reads (${JSON.stringify(assignmentGuards)})`);
    const preferenceGuards=await page.evaluate(async()=>{
      const runs=[];
      for(const text of ['Do not prioritize Home location','Prioritize Home Annex location','Prefer Home or Work']){
        pickerTest.seed();const s=pickerTest.open();await assistantFocusTurn(s,text,pickerTest.options());
        runs.push(!s.changes.length&&!assistantFocusCanSave(s));
      }
      pickerTest.seed();const s=pickerTest.open(),settings=loadSortSettings();
      saveSortSettings({...settings,locations:settings.locations.concat([{id:'high-park',name:'High Park',lat:40,lng:-74},{id:'sand',name:'Sand and Sea',lat:40,lng:-74}])});
      const def=assistantFieldCatalog().find(d=>d.id==='locationPrefs');
      const park=assistantFieldNormalize(def,'Prefer High Park',s),sand=assistantFieldNormalize(def,'Avoid Sand and Sea',s);
      const unknown=assistantFieldNormalize(def,'Give Moonbase a low location preference',s);
      return runs.every(Boolean)&&park.changes[0].value['high-park']==='high'&&sand.changes[0].value.sand==='avoid'&&!unknown.ok&&unknown.preferenceLevel==='little';
    });
    assert(preferenceGuards,'preferences respect negation, complete names, alternatives, meaningful name words and requested ranking');
    const ambiguous=await page.evaluate(async()=>{
      pickerTest.seed();const s=pickerTest.open();await assistantFocusTurn(s,'Only at Home and LocationC',pickerTest.options());
      const q=s.unresolved.find(row=>row.field==='places'),picker=assistantFocusQuestionPicker(s,q);
      const before=JSON.stringify(load()),blocked=!assistantFocusCanSave(s),trace=s.trace.length;
      const picked=assistantFocusPickValues(s,'places',['home','a']);
      return {q,picker,picked,blocked,ready:assistantFocusCanSave(s),r:assistantFocusMaterialize(s),local:trace===s.trace.length,unchanged:before===JSON.stringify(load())};
    });
    assert(ambiguous.blocked&&ambiguous.q.selection.includes('home')&&ambiguous.picker.options.length===6,'a multiple-place question keeps resolved partners and exposes the complete saved catalog');
    assert(ambiguous.picked.ok&&ambiguous.ready&&ambiguous.local&&ambiguous.unchanged&&ambiguous.r.locationIds.join()==='home,a'&&!ambiguous.r.anywhereAllowed,'a choice resolves only its field, preserves only-at intent, and needs no inference or write');
    const guards=await page.evaluate(()=>{
      pickerTest.seed();const s=pickerTest.open();assistantFocusUnresolve(s,{field:'places',question:'Choose places'});
      const empty=assistantFocusPickValues(s,'places',[]),bad=assistantFocusPickValues(s,'places',['missing']);
      s._focusInFlight=true;const busy=assistantFocusPickValues(s,'places',['a']);s._focusInFlight=false;
      assistantFocusPickValues(s,'places',['a']);const stale=assistantFocusPickValues(s,'places',['b']);
      return !empty.ok&&!bad.ok&&!busy.ok&&!stale.ok&&assistantFocusMaterialize(s).locationIds.join()==='a';
    });
    assert(guards,'empty, invalid, in-flight and retired choices cannot change the draft');
    const finite=await page.evaluate(()=>{
      pickerTest.seed();const s=pickerTest.open();
      const fields=['priority','pinned','topics','weatherProfile','weatherLocationId'];
      const rows=fields.map(field=>{assistantFocusUnresolve(s,{field,question:'Choose a value'});return assistantFocusQuestionPicker(s,s.unresolved.find(row=>row.field===field));});
      const missing=assistantFocusQuestionPicker(s,{field:'reminderDnd'});
      return {rows,missing};
    });
    assert(finite.rows.every(row=>row?.options.length)&&finite.missing===null,'known values get field-specific menus while native-only controls stay absent in the PWA');
    // Exercise the actual delegated mobile controls, explicit staging, then Save.
    await page.evaluate(()=>{
      pickerTest.seed();patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle'});
      assistantOpenForItem('target','detail');const s=_assistantSession.focus;
      assistantFocusUnresolve(s,{field:'topics',family:'organization',question:'Which topics should this use?'});
      assistantShowFocusReview(s);window.pickerBefore=JSON.stringify(load());window.pickerTrace=(s.trace||[]).length;
    });
    const box=page.locator('[data-focus-picker="topics"]');
    assert(await box.locator('[data-focus-option]').count()===6,'mobile topics show every saved option as a chip');
    assert(await box.locator('[data-focus-pick]').isDisabled(),'the apply button waits for an explicit choice');
    await box.locator('[data-focus-option="Health"]').click();await box.locator('[data-focus-option="Learning"]').click();
    await box.locator('[data-focus-option="Work"]').click();await box.locator('[data-focus-option="Work"]').click();
    assert(await box.locator('[data-focus-pick]').textContent()==='Use 2 selected'&&await page.evaluate(()=>!assistantFocusMaterialize(_assistantSession.focus).topics.includes('Health')),
      'toggling chips counts the selection without staging it');
    if(process.env.SAVE_UI_SCREENSHOTS==='1')await page.screenshot({path:'test-results/assistant-value-picker-mobile.png'});
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'the mobile picker fits the viewport');
    await box.locator('[data-focus-pick]').click();
    assert(await page.evaluate(()=>{
      const s=_assistantSession.focus;return JSON.stringify(load())===pickerBefore&&(s.trace||[]).length===pickerTrace&&assistantFocusMaterialize(s).topics.join()==='Health,Learning'&&assistantFocusCanSave(s);
    }),'mobile topic choices stage immediately without a model call or persistence');
    await page.locator('[data-focus-save]').click();
    assert(await page.evaluate(()=>load()[0].topics.join()==='Health,Learning'&&load()[0].locationIds.join()==='home'),'Save persists only the chosen settings');
    await page.evaluate(()=>{
      assistantOpenForItem('target','detail');const s=_assistantSession.focus;
      assistantFocusUnresolve(s,{field:'priority',question:'Which priority?'});assistantShowFocusReview(s);
    });
    assert(await page.locator('[data-focus-picker="priority"] [data-focus-pick]').count()===0
      &&await page.locator('[data-focus-option="1"]').textContent()==='P1','single choices are labelled chips without a separate apply step');
    await page.locator('[data-focus-picker="priority"] [data-focus-option="1"]').click();
    assert(await page.evaluate(()=>assistantFocusMaterialize(_assistantSession.focus).priority===1&&load()[0].priority===2),'one tap stages priority and still waits for Save');
    // Needle's product entry is the embedded item Summary, with its own events.
    await page.evaluate(()=>{
      closeAssistantSheet();pickerTest.seed();openDetail(0);scrollDetailToNav('summary','auto');
      const s=pickerTest.open();detailSummary.session=s;
      assistantFocusStage(s,{field:'pinned',value:true,origin:'correction'});
      assistantFocusUnresolve(s,{field:'places',family:'places',question:'Choose the places where this can happen.',placeOnly:true,selection:['home']});
      detailSummaryShowProposal();window.summaryBefore=JSON.stringify(load());
    });
    const summary=page.locator('[data-detail-proposal]:not(.is-retired)');
    assert(await summary.locator('[data-focus-option="home"]').getAttribute('aria-pressed')==='true','already-resolved places start selected');
    await summary.locator('[data-focus-option="a"]').click();
    if(process.env.SAVE_UI_SCREENSHOTS==='1')await page.screenshot({path:'test-results/assistant-summary-picker-mobile.png'});
    await summary.locator('[data-focus-pick]').click();
    const product=await page.evaluate(()=>{
      const s=detailSummary.session,r=assistantFocusMaterialize(s);
      return {r,ready:assistantFocusCanSave(s),unchanged:JSON.stringify(load())===summaryBefore,questions:s.unresolved,error:s.correctionError};
    });
    assert(product.r.locationIds.slice().sort().join()==='a,home'&&!product.r.anywhereAllowed&&product.r.pinned&&product.ready&&product.unchanged,'the product Summary stages selected places, keeps earlier edits and removes Anywhere for only-at requests');
    await summary.locator('[data-focus-save]').click();
    assert(await page.evaluate(()=>load()[0].locationIds.slice().sort().join()==='a,home'&&!load()[0].anywhereAllowed&&load()[0].pinned),'Summary Save confirms the complete location restriction');
    await page.evaluate(()=>{
      pickerTest.seed();openDetail(0);scrollDetailToNav('summary','auto');
      const s=pickerTest.open();detailSummary.session=s;
      assistantFocusCorrect(s,'places','a');detailSummaryShowProposal();window.summaryBefore=JSON.stringify(load());
    });
    assert(await summary.locator('[data-focus-choice="anywhereAllowed"]').count()===2,'Summary asks Anywhere with two direct buttons after staging the place');
    await summary.locator('[data-focus-choice="anywhereAllowed"][data-focus-value="no"]').click();
    assert(await page.evaluate(()=>{
      const s=detailSummary.session,r=assistantFocusMaterialize(s);
      return r.locationIds.join()==='a'&&!r.anywhereAllowed&&assistantFocusCanSave(s)&&JSON.stringify(load())===summaryBefore;
    }),'the follow-up button keeps the requested place and stages its permission without inference or a write');
    await summary.locator('[data-focus-save]').click();
    assert(await page.evaluate(()=>load()[0].locationIds.join()==='a'&&!load()[0].anywhereAllowed),'the reviewed follow-up saves its place and Anywhere answer together');
    // Large catalogs are searched locally; filtering must not drop selections.
    await page.evaluate(()=>{
      pickerTest.seed();hideActionToast();
      const settings=loadSortSettings();
      saveSortSettings({...settings,locations:settings.locations.concat(Array.from({length:24},(_,i)=>({id:`saved-${i}`,name:`Saved place ${i}`,lat:40,lng:-74}))),
        topics:settings.topics.concat(Array.from({length:24},(_,i)=>`Topic ${i}`)),
        weatherProfiles:Array.from({length:8},(_,i)=>({id:`profile-${i}`,name:`Profile ${i}`,rules:[]}))});
      save([{...load()[0],locationPrefs:{home:'high'}}]);
      openDetail(0);scrollDetailToNav('summary','auto');
      const s=pickerTest.open();detailSummary.session=s;
      assistantFocusUnresolve(s,{field:'locationPrefs',family:'places',question:'Which places should I avoid?',preferenceLevel:'avoid'});
      detailSummaryShowProposal();window.summaryBefore=JSON.stringify(load());
    });
    const prefs=summary.locator('[data-focus-picker="locationPrefs"]');
    const search=prefs.locator('[data-focus-filter]');
    assert(await prefs.locator('[data-focus-option]').count()===30&&await prefs.locator('[data-focus-preference]').inputValue()==='avoid','place preferences have saved choices and retain the requested ranking');
    await search.fill('Work');await prefs.locator('[data-focus-option="work"]').click();
    await search.fill('Saved place 23');await prefs.locator('[data-focus-option="saved-23"]').click();
    assert(await prefs.locator('[data-focus-option]:visible').count()===1&&await prefs.locator('[data-focus-pick]').textContent()==='Use 2 selected','search narrows a large catalog while retaining hidden selections');
    await search.fill('no such place');
    assert(await prefs.locator('[data-focus-empty]').isVisible(),'an empty search explains how to recover');
    await search.fill('');
    assert(await prefs.locator('[data-focus-option]:visible').count()===30,'clearing search restores every saved choice');
    await prefs.locator('[data-focus-preference]').selectOption('little');
    await prefs.locator('[data-focus-pick]').scrollIntoViewIfNeeded();
    if(process.env.SAVE_UI_SCREENSHOTS==='1')await page.screenshot({path:'test-results/assistant-preferences-search-mobile.png'});
    await prefs.locator('[data-focus-pick]').click();
    assert(await page.evaluate(()=>{
      const s=detailSummary.session,r=assistantFocusMaterialize(s);
      return JSON.stringify(r.locationPrefs)===JSON.stringify({home:'high',work:'little','saved-23':'little'})
        &&r.anywhereAllowed&&assistantFocusCanSave(s)&&JSON.stringify(load())===summaryBefore&&!(s.trace||[]).length;
    }),'preference choices preserve other rankings and Anywhere, use no inference, and wait for Save');
    await summary.locator('[data-focus-save]').click();
    assert(await page.evaluate(()=>load()[0].locationPrefs.work==='little'&&load()[0].locationPrefs.home==='high'),'Summary saves the chosen preference');
    for(const field of ['topics','weatherLocationId']){
      await page.evaluate(field=>{
        assistantOpenForItem('target','detail');const s=_assistantSession.focus;
        assistantFocusUnresolve(s,{field,question:'Choose a saved value'});assistantShowFocusReview(s);
      },field);
      const picker=page.locator(`#assistant-thread [data-focus-picker="${field}"]`);
      await picker.locator('[data-focus-filter]').fill(field==='topics'?'Topic 17':'Saved place 23');
      const visible=await picker.locator('[data-focus-option]:visible').count();
      assert(visible===1,`${field}: saved choices share the searchable picker in the assistant sheet (${visible}; ${JSON.stringify(await picker.locator('[data-focus-option]').evaluateAll(chips=>chips.slice(-3).map(chip=>({text:chip.textContent,hidden:chip.hidden}))))})`);
    }
    await page.evaluate(()=>{
      assistantOpenForItem('target','detail');const s=_assistantSession.focus;
      assistantFocusUnresolve(s,{field:'weatherProfile',question:'Choose a profile'});assistantShowFocusReview(s);
    });
    const profiles=page.locator('#assistant-thread [data-focus-picker="weatherProfile"]');
    assert(await profiles.locator('[data-focus-option]').count()===8&&await profiles.locator('[data-focus-filter]').count()===0,'the small weather profile catalog uses direct choices');
    await profiles.locator('[data-focus-option="profile-7"]').click();
    assert(await page.evaluate(()=>assistantFocusMaterialize(_assistantSession.focus).weatherProfileId==='profile-7'),'a profile choice stages its saved ID locally');

    // Ported from assistant-saved-values-flow-test.js: representative Detail Search -> Picker -> Anywhere -> Save -> Undo UI flows.
    const savedValueCases=[
      {prompt:'Change the location to home',expected:{locationIds:['home'],anywhereAllowed:true},anywhere:'yes',bounded:true},
      {prompt:'Change the location to Home Annex',pick:['work'],anywhere:'no',expected:{locationIds:['work'],anywhereAllowed:false}},
      {prompt:'Remove Noor location and add Home Annex location',initialPlaces:['noor','work'],initialPrefs:{noor:'high',work:'little'},restricted:true,
        pick:['home'],selection:['work'],expected:{locationIds:['home','work'],locationPrefs:{work:'little'},preferredLocationId:'work'}},
      {prompt:'Avoid Home Annex location',preferences:true,pick:['home'],pickField:'locationPrefs',expected:{locationIds:['work','home'],locationPrefs:{work:'little',home:'avoid'}}}
    ];
    await page.evaluate(()=>{
      closeAssistantSheet();hideActionToast();
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle'});
      setMinimalMode(true);
      assistantNeedleCanSend=()=>true;
      const turn=assistantFocusTurn;
      assistantFocusTurn=(session,text,options)=>turn(session,text,{...options,rank:async()=>({rankings:[]}),extract:async spec=>{
        const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
        const args=spec.family==='families'?{evidence:'',outside:''}:spec.family==='completeness'?{missing:''}
          :spec.family==='family-routing'?{family:'conversation'}:{[key]:property.enum?.[0]||''};
        return {confidence:1,function_calls:[{name:spec.tool.name,arguments:args}]};
      }});
    });
    for(const test of savedValueCases){
      await page.evaluate(({fixture,test})=>{
        hideActionToast();
        saveSortSettings({...loadSortSettings(),locations:[
          {id:'home',name:'Home',lat:40,lng:-74},{id:'work',name:'Work',lat:41,lng:-74},
          {id:'a',name:'LocationA',lat:40,lng:-74},{id:'b',name:'LocationB',lat:41,lng:-74},{id:'noor',name:'Noor',lat:40,lng:-74}
        ],topics:['Health','Work'],weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation',max:1}]}]});
        save([{...fixture,hid:'target',type:'keepup',anywhereAllowed:!test.restricted,locationIds:test.initialPlaces||['work'],locationPrefs:test.initialPrefs||(test.preferences?{work:'little'}:{}),topics:['Work']},
          {...fixture,hid:'other',name:'Other item',durationMinutes:45}]);
        openDetail(0);
      },{fixture:baseHabit({name:'Reading',logs:[{ts:1}],priority:1,preferredWeekdays:[2],minGapMinutes:10}),test});
      const before=await page.evaluate(()=>load());
      await page.locator('#detail-search-toggle').click();
      await page.locator('#detail-search-input').fill(test.prompt);
      await page.locator('#detail-search-ask').click();
      await page.waitForFunction(prompt=>detailSummary.session?.currentRequest===prompt&&!detailSummary.busy&&!detailAssistantOpening,test.prompt,{timeout:120000});
      const snapshot=()=>page.evaluate(()=>{
        const s=detailSummary.session;
        return {record:assistantFocusMaterialize(s),questions:s.unresolved,changes:s.changes,trace:s.trace,
          calls:s.trace.filter(row=>row.inference).length,ready:assistantFocusCanSave(s)};
      });
      const initial=await snapshot();
      assert(JSON.stringify(await page.evaluate(()=>load()))===JSON.stringify(before),`${test.prompt}: reading must not write`);
      const proposal=page.locator('[data-detail-proposal]:not(.is-retired)');
      if(test.pick){
        const field=test.pickField||'places';
        assert(initial.changes.length===0,`${test.prompt}: unknown names cannot silently pick Home`);
        assert(initial.questions.some(q=>q.field===field),`${test.prompt}: unknown name asks for ${field}`);
        assert(!initial.questions.find(q=>q.field===field).question.includes(test.prompt),`${test.prompt}: question refers to unmatched name`);
        assert(!initial.questions.some(q=>q.placeFollowup),`${test.prompt}: place selection precedes Anywhere`);
        assert(await proposal.locator(`[data-focus-picker="${field}"] [data-focus-option]`).count()===5,`${test.prompt}: all 5 saved places are selectable`);
        if(test.selection)assert(JSON.stringify(initial.questions.find(q=>q.field===field).selection)===JSON.stringify(test.selection),`${test.prompt}: retains confirmed selection`);
        if(field==='locationPrefs')assert(await proposal.locator('[data-focus-preference]').inputValue()==='avoid',`${test.prompt}: retains requested preference`);
        for(const id of test.pick)await proposal.locator(`[data-focus-option="${id}"]`).click();
        await proposal.locator('[data-focus-pick]').click();
      }
      if(test.anywhere){
        const mid=await snapshot();
        assert(JSON.stringify(mid.record.locationIds)===JSON.stringify(test.expected.locationIds),`${test.prompt}: place stages before Anywhere`);
        assert(mid.questions.some(q=>q.placeFollowup),`${test.prompt}: plain assignment asks Anywhere`);
        assert(await proposal.locator('[data-focus-save]').isDisabled(),`${test.prompt}: Save waits for Anywhere`);
        await proposal.locator(`[data-focus-choice="anywhereAllowed"][data-focus-value="${test.anywhere}"]`).click();
      }
      const staged=await snapshot();
      assert(staged.questions.length===0,`${test.prompt}: every requested field is resolved`);
      for(const [key,value] of Object.entries(test.expected)){
        assert(JSON.stringify(staged.record[key])===JSON.stringify(value),`${test.prompt}: staged ${key}`);
      }
      if(test.expected.locationIds?.includes('home'))assert((await proposal.textContent()).includes('Home'),`${test.prompt}: preserves saved casing`);
      assert(staged.calls===initial.calls,`${test.prompt}: picker and Anywhere require no inference`);
      if(test.bounded)assert(initial.trace.some(row=>row.method==='closed-instructions'),`${test.prompt}: bounded assignment skips discovery/retrieval`);
      assert(JSON.stringify(await page.evaluate(()=>load()))===JSON.stringify(before),`${test.prompt}: choices must not write`);
      await proposal.locator('[data-focus-save]').click();
      await page.waitForFunction(()=>!detailSummary.session&&$('detail-summary-thread').textContent.includes('Saved.'));
      const after=await page.evaluate(()=>load());
      assert(JSON.stringify(after[1])===JSON.stringify(before[1]),`${test.prompt}: other item survives`);
      for(const [key,value] of Object.entries(test.expected))assert(JSON.stringify(after[0][key])===JSON.stringify(value),`${test.prompt}: persists ${key}`);
      for(const key of Object.keys(before[0]))if(!(key in test.expected))assert(JSON.stringify(after[0][key])===JSON.stringify(before[0][key]),`${test.prompt}: preserves ${key}`);
      await page.locator('#action-undo').click();
      await page.waitForFunction(prev=>JSON.stringify(load())===JSON.stringify(prev),before);
      assert(JSON.stringify(await page.evaluate(()=>load()))===JSON.stringify(before),`${test.prompt}: Undo restores item`);
    }

    assert(!errors.length,`no browser errors (${errors.join('; ')})`);
    console.log(`\n${passed} passed`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
