const {chromium, BASE, waitForAssistant} = require('./helpers/planner-test-helpers');
const fs = require('fs');
let passed = 0;
function assert(ok, message){
  if(!ok)throw new Error(message);
  passed++;
  console.log(`  ok: ${message}`);
}

(async()=>{
  if(!process.env.NEEDLE_MODEL_PATH || !process.env.NEEDLE_WASM_PATH){
    console.log('skip: set NEEDLE_MODEL_PATH and NEEDLE_WASM_PATH for the live focused edit checks');
    return;
  }
  let browser;
  try{ browser = await chromium.launch({headless:true, channel:'chrome'}); }
  catch(_){ browser = await chromium.launch({headless:true}); }
  try{
    const errors = [];
    const livePage = await browser.newPage({viewport:{width:390, height:844}, serviceWorkers:'block'});
    await livePage.route('https://huggingface.co/**', route => {
      return route.fulfill({body:fs.readFileSync(route.request().url().endsWith('.wasm') ? process.env.NEEDLE_WASM_PATH : process.env.NEEDLE_MODEL_PATH)});
    });
    await livePage.goto(BASE, {waitUntil:'load'});
    await waitForAssistant(livePage);
    const live = await livePage.evaluate(async()=>{
      patchLocalAssistant({localAssistant:true, localAssistantProvider:'needle'});
      await assistantNeedleDownload();
      save([{hid:'gym', name:'Gym', type:'keepup', target:7, durationMinutes:45, emoji:'🏋️', logs:[{ts:1}], priority:1}]);
      const session = assistantFocusOpen({operation:'edit', kind:'habit', targetId:'gym', entry:'home'});
      await assistantFocusTurn(session, 'Three times a week, 30 minutes each, weekdays after 6pm');
      const record = assistantFocusMaterialize(session);
      const parts = rhythmParts(record.target);
      return {
        name:record.name, emoji:record.emoji, logs:record.logs.length, priority:record.priority,
        times:parts.times, days:parts.days, duration:record.durationMinutes,
        weekdays:record.allowedWeekdays, start:record.allowedTimeStart,
        fields:session.changes.map(change => ({field:change.field, source:change.source})),
        unresolved:session.unresolved,
        passes:session.timing.passes,
        trace:(session.trace || []).map(row => ({family:row.family, args:row.args, calls:row.calls, suppressed:row.suppressed, content:String(row.content || '').slice(0, 240), reasoning:String(row.reasoning || '').slice(0, 240)}))
      };
    });
    fs.writeFileSync('test-results/needle-focus-live.json', JSON.stringify(live, null, 2));
    // Clear wording can be answered without a model pass, so passes may be empty.
    assert(Array.isArray(live.passes), 'the live Needle session reports its passes');
    assert(live.times === 3 && live.days === 7 && live.duration === 30
      && (live.weekdays || []).join() === '1,2,3,4,5' && live.start === 18 * 60
      && live.name === 'Gym' && live.emoji === '🏋️' && live.logs === 1 && live.priority === 1,
      `live Needle stages only Gym's four settings (${JSON.stringify(live)})`);
    const addRuns = [];
    livePage.on('pageerror', error => errors.push(error.message));
    for(let attempt = 0; attempt < 2; attempt++){
      await livePage.evaluate(()=>{
        closeAssistantSheet();save([]);$('open-add').click();
        $('ting-message').value = 'Walk';
        $('do-save').click();
        setDetailSearchOpen(true);
        $('detail-search-input').value = 'Every other day before sunset';
        renderDetailSearch();$('detail-search-ask').click();
      });
      await livePage.waitForFunction(()=>_assistantSession?.focus?.currentRequest === 'Every other day before sunset' && !_assistantBusy, null, {timeout:120000});
      const added = await livePage.evaluate(async()=>{
        const session = _assistantSession.focus, record = assistantFocusMaterialize(session), rhythm = rhythmParts(record.target);
        const review = assistantThreadEl().querySelector('[data-focus-review]');
        const before = load().length;
        const beforeRecord = load()[0];
        const approve = review?.querySelector('[data-focus-approve]');
        if(approve)await assistantHandleFocusClick(approve);
        const saveButton = assistantThreadEl().querySelector('[data-focus-save]');
        const ready = saveButton && !saveButton.disabled;
        if(ready)await assistantHandleFocusClick(saveButton);
        return {name:record.name, rhythm, end:record.allowedTimeEndAnchor, fixed:record.allowedTimeFixedStart,
          weekdays:record.allowedWeekdays, unresolved:session.unresolved, before, beforeRecord, ready, saved:load().length,
          savedRecord:load()[0], addClosed:!$('add-sheet').classList.contains('open'),
          errorText:/tool call truncated|token budget exhausted/i.test(assistantThreadEl().textContent), trace:session.trace};
      });
      addRuns.push(added);
      fs.writeFileSync('test-results/needle-focus-sunset-edit-live.json', JSON.stringify(addRuns, null, 2));
      assert(added.name === 'Walk' && added.rhythm.times === 1 && added.rhythm.days === 2 && added.end === 'maghrib'
        && !added.fixed && !added.weekdays.length && !added.unresolved.length && !added.errorText,
        `live detail search reads every other day before sunset (attempt ${attempt + 1})`);
      assert(added.before === 1 && !added.beforeRecord.allowedTimeEndAnchor && added.ready && added.saved === 1 && added.savedRecord.name === 'Walk'
        && added.savedRecord.allowedTimeEndAnchor === 'maghrib' && added.addClosed,
        `live detail search requires confirmation before saving the edit (attempt ${attempt + 1})`);
      const intervals = added.trace.filter(row=>row.inference).map(row=>({...row.inference,lane:row.workerLane}));
      const lanes = new Set(intervals.map(row=>row.lane));
      const overlap = intervals.some((row,index)=>intervals.slice(index+1).some(other=>row.lane!==other.lane
        && row.startedAt < other.endedAt && other.startedAt < row.endedAt));
      assert(lanes.size === 3 && overlap, `live focused edit uses three workers with overlapping inference (attempt ${attempt + 1})`);
    }
    const familyInstruction = 'Family night happens last Friday of every month duration is one hour and allowed time is from sunset to sunset Plus 2 hours .';
    await livePage.evaluate(text=>{
      closeAssistantSheet();save([]);$('open-add').click();
      $('ting-message').value='Family night';$('ting-duration').value='60';$('do-save').click();
      window.familyBefore=JSON.stringify(load());
      setDetailSearchOpen(true);$('detail-search-input').value=text;
      renderDetailSearch();$('detail-search-ask').click();
    },familyInstruction);
    await livePage.waitForFunction(text=>_assistantSession?.focus?.currentRequest===text && !_assistantBusy,familyInstruction,{timeout:120000});
    const familyEdit = await livePage.evaluate(async()=>{
      const session=_assistantSession.focus,record=assistantFocusMaterialize(session);
      const unchanged=JSON.stringify(load())===familyBefore;
      const approve=assistantThreadEl().querySelector('[data-focus-approve]');
      if(approve)await assistantHandleFocusClick(approve);
      const button=assistantThreadEl().querySelector('[data-focus-save]');
      const ready=Boolean(button&&!button.disabled);
      if(ready)await assistantHandleFocusClick(button);
      return {record,unchanged,ready,saved:load(),operation:session.operation};
    });
    assert(familyEdit.operation==='edit' && familyEdit.record.name==='Family night'
      && familyEdit.record.durationMinutes===60
      && JSON.stringify(familyEdit.record.allowedOrdinalWeekdays)===JSON.stringify([{ordinal:-1,weekday:5}])
      && familyEdit.record.allowedTimeStartAnchor==='maghrib' && familyEdit.record.allowedTimeStartOffsetMin===0
      && familyEdit.record.allowedTimeEndAnchor==='maghrib' && familyEdit.record.allowedTimeEndOffsetMin===120,
      'live Add → detail search preserves Family night and stages its monthly rule, duration and solar window');
    assert(familyEdit.unchanged && familyEdit.ready && familyEdit.saved.length===1
      && familyEdit.saved[0].allowedTimeEndOffsetMin===120,
      'Family night edits require confirmation and update the existing item');
    const liveRecovery = await livePage.evaluate(async()=>{
      save([{hid:'recovery',name:'Walk',type:'keepup',target:7,durationMinutes:45,logs:[]}]);
      const session = assistantFocusOpen({operation:'edit',kind:'habit',targetId:'recovery'});
      const original = assistantNeedleLaneRequest, originalPrimary=assistantNeedleRequest;let injected = false;
      const terminate=(type,payload,worker)=>{
        if(type==='focus' && payload.tools[0].name==='window' && worker && !injected){
          injected = true;
          setTimeout(()=>{worker.terminate();worker.onerror();},30);
        }
      };
      assistantNeedleLaneRequest = (lane,type,payload,transfer)=>{
        const pending = original(lane,type,payload,transfer);
        terminate(type,payload,lane.worker);
        return pending;
      };
      assistantNeedleRequest = (type,payload,transfer)=>{
        const pending = originalPrimary(type,payload,transfer);
        terminate(type,payload,_assistantNeedleWorker);
        return pending;
      };
      try{
        await assistantFocusTurn(session,'Three times a week, 30 minutes each, weekdays after 6pm');
        const record = assistantFocusMaterialize(session);
        return {injected,duration:record.durationMinutes,start:record.allowedTimeStart,pending:session.pendingFamilies,
          unresolved:session.unresolved,jobs:session.jobs.map(row=>({id:row.id,family:row.family,attempts:row.attempts,status:row.status})),trace:session.trace};
      }finally{assistantNeedleLaneRequest = original;assistantNeedleRequest=originalPrimary;}
    });
    fs.writeFileSync('test-results/needle-focus-worker-recovery-live.json',JSON.stringify(liveRecovery,null,2));
    assert(liveRecovery.injected && liveRecovery.duration===30 && liveRecovery.start===18*60
      && !liveRecovery.pending.length && !liveRecovery.unresolved.length
      && liveRecovery.jobs.find(row=>row.id==='durationMinutes')?.attempts===1
      && liveRecovery.jobs.find(row=>row.id==='allowedWindow')?.attempts===2,
      `live model recovers a terminated worker without restarting its successful sibling (${JSON.stringify(liveRecovery.jobs)})`);
    assert(!errors.length, `live focused edit has no page errors (${errors.join('; ')})`);
    await livePage.close();
    console.log(`\n${passed} passed`);
  }finally{
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
