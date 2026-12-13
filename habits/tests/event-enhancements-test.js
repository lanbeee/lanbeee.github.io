const {chromium} = require('playwright');
const assert = require('node:assert/strict');

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
      const RealDate = Date;
      const now = new RealDate(2026,9,26,8,0,0).getTime(); // Mon Oct 26, 2026 08:00
      globalThis.Date = class extends RealDate{
        constructor(...args){ super(...(args.length ? args : [now])); }
        static now(){ return now; }
      };
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'load'});
    await page.waitForSelector('#empty');

    // 1. New user empty home screen: clicking anywhere opens samples
    assert.equal(await page.evaluate(()=>document.body.classList.contains('home-empty-samples')),true,'blank home marks body.home-empty-samples');
    await page.mouse.click(195,620); // well below #empty text
    await page.waitForSelector('#sample-habits-sheet.open');
    await page.locator('#sample-habits-close').click();
    await page.waitForFunction(()=>!$('sample-habits-sheet').classList.contains('open'));
    await page.waitForTimeout(120);
    assert.equal(await page.locator('#sample-habits-sheet.open').count(),0,'closing samples stays closed');

    // Clicking empty margin beside #empty also opens samples
    await page.mouse.click(12,260);
    await page.waitForSelector('#sample-habits-sheet.open');
    await page.locator('#sample-habits-close').click();
    await page.waitForFunction(()=>!$('sample-habits-sheet').classList.contains('open'));

    // Clicking topbar or bottom-nav opens their own controls, never samples
    await page.locator('#open-add').click();
    await page.waitForSelector('#add-sheet.open');
    assert.equal(await page.locator('#sample-habits-sheet.open').count(),0,'+ opens add sheet, not samples');

    // 2. Add screen event day selection works across 1st, 2nd, 3rd, and 4th opens
    for(let attempt = 1; attempt <= 4; attempt++){
      if(!(await page.locator('#add-sheet.open').count())){
        await page.locator('#open-add').click();
        await page.waitForSelector('#add-sheet.open');
      }
      await page.locator('#type-seg [data-v="event"]').click();
      await page.selectOption('#add-appt-repeat','weekly');
      const wed = page.locator('#add-appt-weekly [data-appointment-day="3"]');
      const fri = page.locator('#add-appt-weekly [data-appointment-day="5"]');
      assert.equal(await wed.getAttribute('aria-pressed'),'false',`attempt ${attempt}: Wed starts off`);
      await wed.click();
      assert.equal(await wed.getAttribute('aria-pressed'),'true',`attempt ${attempt}: Wed toggles on`);
      await fri.click();
      assert.equal(await fri.getAttribute('aria-pressed'),'true',`attempt ${attempt}: Fri toggles on`);
      await wed.click();
      assert.equal(await wed.getAttribute('aria-pressed'),'false',`attempt ${attempt}: Wed toggles back off`);
      await page.locator('#do-cancel').click();
      await page.waitForFunction(()=>!$('add-sheet').classList.contains('open'));
    }

    // Monthly ordinal rules survive switching Event -> Task -> Event on the Add screen
    await page.locator('#open-add').click();
    await page.waitForSelector('#add-sheet.open');
    await page.locator('#type-seg [data-v="event"]').click();
    await page.selectOption('#add-appt-repeat','monthly');
    await page.locator('#add-appt-monthly .ordinal-editor > summary').click();
    await page.locator('#add-appt-monthly [data-ordinal-pick="1"]').click();
    await page.locator('#add-appt-monthly [data-ordinal-day="1"]').click();
    assert.equal(await page.locator('#add-appt-monthly .ordinal-rule').count(),1,'monthly ordinal rule added');
    await page.locator('#type-seg [data-v="task"]').click();
    await page.locator('#type-seg [data-v="event"]').click();
    assert.equal(await page.locator('#add-appt-monthly .ordinal-rule').count(),1,'monthly ordinal rule preserved across type switch');
    await page.locator('#do-cancel').click();
    await page.waitForFunction(()=>!$('add-sheet').classList.contains('open'));

    // Multi-pane empty home: pane-list opens samples, pane-overview does not
    await page.setViewportSize({width:1280,height:900});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount || 1) >= 2);
    const listBox = await page.locator('.pane-list').boundingBox();
    const ovBox = await page.locator('.pane-overview').boundingBox();
    await page.mouse.click(ovBox.x + ovBox.width / 2, ovBox.y + ovBox.height - 60);
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#sample-habits-sheet.open').count(),0,'clicking calendar pane does not open samples');
    await page.mouse.click(listBox.x + listBox.width / 2, listBox.y + listBox.height - 60);
    await page.waitForSelector('#sample-habits-sheet.open');
    await page.locator('#sample-habits-close').click();
    await page.waitForFunction(()=>!$('sample-habits-sheet').classList.contains('open'));
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount || 1) === 1);

    // 3. Do Not Disturb for events (UI, quiet schedule compiler, occurrence overrides, device series)
    const dndResult = await page.evaluate(async ()=>{
      const quietCalls = [];
      window.TingsNative = {
        isNative:true,
        platform:'android',
        quiet:{
          status:async()=>({granted:true}),
          openSettings:async()=>{},
          reconcile:async cfg=>{ quietCalls.push(cfg); }
        },
        notifications:{
          permissions:async()=>({display:'granted'}),
          requestPermissions:async()=>({display:'granted'}),
          exactAlarmPermission:async()=>({exact_alarm:'granted'}),
          requestExactAlarmPermission:async()=>({exact_alarm:'granted'}),
          replaceAgenda:async()=>{}
        },
        alarms:{ replaceAgenda:async()=>{} }
      };
      sortSettings = {...loadSortSettings(),locations:[{id:'campus',name:'Campus',lat:40,lng:-74}],blockedTimes:[]};
      saveSortSettings(sortSettings);
      const now = Date.now(); // Mon Oct 26, 2026 08:00
      save(normalize([
        {
          hid:'bio',name:'Biology',type:'keepup',durationMinutes:60,locationIds:['campus'],
          appointment:{
            repeat:'weekly',startDate:'2026-10-26',weekdays:[1,3],startMinute:540,until:'',
            exceptions:{
              '2026-10-28':{cancelled:true},
              '2026-11-02':{startMinute:600,durationMinutes:90}
            }
          }
        },
        {
          hid:'device:1:99',name:'Team Sync',source:'device',externalId:'device:1:99',
          calendarSeriesId:'device:1:series',calendarDeviceId:'0123456789abcdef',
          type:'task',eventTime:now + 4 * 3600000,durationMinutes:45,breakable:false,autoMarkMinutes:45
        }
      ]));
      render();

      // Open local event detail and toggle series DND
      openDetail(0);
      const seriesCheckbox = document.querySelector('#detail-native-reminders .native-dnd-field input');
      const hasSeriesControl = Boolean(seriesCheckbox);
      seriesCheckbox.checked = true;
      seriesCheckbox.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>setTimeout(r,20));

      // Switch to occurrence scope on 2026-11-04 and turn DND off for that one date
      $('detail-appt-scope').value = 'date';
      $('detail-appt-occurrence').value = '2026-11-04';
      $('detail-appt-scope').dispatchEvent(new Event('change'));
      const occCheckbox = document.querySelector('#detail-native-reminders .native-dnd-field input');
      const occInheritedOn = Boolean(occCheckbox && occCheckbox.checked);
      occCheckbox.checked = false;
      occCheckbox.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>setTimeout(r,20));
      closeDetail();

      // Open device calendar series event detail and enable series DND
      openDetail(1);
      const calCheckbox = document.querySelector('#detail-native-reminders .native-dnd-field input');
      const hasCalControl = Boolean(calCheckbox);
      calCheckbox.checked = true;
      calCheckbox.dispatchEvent(new Event('change',{bubbles:true}));
      await new Promise(r=>setTimeout(r,20));
      closeDetail();

      // Quick reminders sheet shows DND for events
      openQuickReminders(0);
      const hasQuickDnd = Boolean(document.querySelector('#reminder-quick-body .native-dnd-field input'));
      closeSheet('reminder-quick-sheet');

      const compiled = compileNativeQuietSchedule(load(),loadSortSettings(),nativeReminderPreferences(),now);
      const starts = compiled.intervals.map(row=>row.startLocal);
      const nov2 = compiled.intervals.find(row=>row.startLocal.startsWith('2026-11-02'));
      const oct26Bio = compiled.intervals.find(row=>row.startLocal === '2026-10-26T09:00:00');
      const oct26Sync = compiled.intervals.find(row=>row.startLocal === '2026-10-26T12:00:00');
      const skippedCancelled = !starts.some(s=>s.startsWith('2026-10-28'));
      const skippedOccOff = !starts.some(s=>s.startsWith('2026-11-04'));

      // Non-empty home must NOT open samples on background tap
      const emptySamplesOff = !document.body.classList.contains('home-empty-samples');

      return {
        hasSeriesControl,
        occInheritedOn,
        hasCalControl,
        hasQuickDnd,
        busySelected:compiled.busySelected,
        hasOct26Bio:Boolean(oct26Bio && oct26Bio.endLocal === '2026-10-26T10:00:00'),
        hasOct26Sync:Boolean(oct26Sync && oct26Sync.endLocal === '2026-10-26T12:45:00'),
        hasNov2Override:Boolean(nov2 && nov2.startLocal === '2026-11-02T10:00:00' && nov2.endLocal === '2026-11-02T11:30:00'),
        skippedCancelled,
        skippedOccOff,
        emptySamplesOff,
        reconciledCount:quietCalls.length
      };
    });
    assert.equal(dndResult.hasSeriesControl,true,'local event detail has DND control');
    assert.equal(dndResult.occInheritedOn,true,'occurrence scope inherits series DND');
    assert.equal(dndResult.hasCalControl,true,'device calendar series event has DND control');
    assert.equal(dndResult.hasQuickDnd,true,'quick reminders sheet includes DND for events');
    assert.equal(dndResult.busySelected,true,'event DND sets busySelected');
    assert.equal(dndResult.hasOct26Bio,true,'local event DND interval compiled');
    assert.equal(dndResult.hasOct26Sync,true,'device calendar series DND interval compiled');
    assert.equal(dndResult.hasNov2Override,true,'occurrence time/duration override reflected in DND interval');
    assert.equal(dndResult.skippedCancelled,true,'cancelled event date omitted from DND schedule');
    assert.equal(dndResult.skippedOccOff,true,'per-date DND off override respected');
    assert.equal(dndResult.emptySamplesOff,true,'populated home clears empty-samples class');
    assert.ok(dndResult.reconciledCount >= 3,'reconcileNativeQuiet called on event DND toggles');

    // 4. Full assistant support for events (general + focused Needle + local LLM)
    const assistantResult = await page.evaluate(async ()=>{
      await tingsLoadAssistant();
      const now = Date.now(); // Mon Oct 26, 2026 08:00
      const ctx = () => assistantBuildContext(now);

      // 4a. General assistant: create one-off event with DND and place
      const createRes = assistantApplyDraftItem(
        {kind:'event',create:true,name:'Dentist',startDate:'2026-10-29',startTime:'2:30pm',durationMinutes:45,placeNames:['Campus'],dnd:true},
        null, ctx().catalog, now, ctx().settings, ctx().data, ''
      );
      if(!createRes.ok)throw new Error('create one-off event failed: ' + createRes.error);
      const createSummary = assistantDraftSummary(createRes.draft, ctx().settings);
      const createCommit = assistantCommitDraft(createRes.draft);
      if(!createCommit.ok)throw new Error('commit one-off event failed: ' + createCommit.error);
      const dentist = load()[createCommit.index];
      const dentistDnd = nativeReminderPreferences().items?.[`item:${dentist.hid}`]?.dnd === true;

      // 4b. General assistant: create monthly repeating event
      const monthlyRes = assistantApplyDraftItem(
        {kind:'event',create:true,name:'Board Review',repeat:'monthly',startDate:'2026-11-01',startTime:'10am',durationMinutes:90,ordinalWeekdays:'first Monday of every month'},
        null, ctx().catalog, now, ctx().settings, ctx().data, ''
      );
      if(!monthlyRes.ok)throw new Error('create monthly event failed: ' + monthlyRes.error);
      const monthlyCommit = assistantCommitDraft(monthlyRes.draft);
      if(!monthlyCommit.ok)throw new Error('commit monthly event failed: ' + monthlyCommit.error);
      const board = load()[monthlyCommit.index];

      // 4c. General assistant: edit single occurrence of weekly event
      const bioIdx = load().findIndex(h=>h.hid === 'bio');
      const bioDraft = assistantHabitToDraft(load()[bioIdx], bioIdx, ctx().settings, load());
      const occEdit = assistantApplyDraftItem(
        {kind:'event',name:'Biology',occurrenceDate:'2026-11-09',startTime:'11am',cancelDate:false},
        bioDraft, ctx().catalog, now, ctx().settings, ctx().data, ''
      );
      if(!occEdit.ok)throw new Error('occurrence edit failed: ' + occEdit.error);
      const occCommit = assistantCommitDraft(occEdit.draft);
      if(!occCommit.ok)throw new Error('occurrence commit failed: ' + occCommit.error);
      const bioAfter = load().find(h=>h.hid === 'bio');

      // 4d. General assistant: draft_batch with an event + habit
      const batchSession = assistantCreateSession();
      const batchRes = assistantApplyDraftBatch({
        items:[
          {kind:'event',name:'Lab',repeat:'weekly',startDate:'2026-10-27',startTime:'1pm',durationMinutes:120,weekdays:['Tue','Thu']},
          {kind:'habit',name:'Study',rhythm:'daily',durationMinutes:30}
        ]
      }, batchSession, ctx());
      if(!batchRes.ok)throw new Error('batch failed: ' + batchRes.error);
      const batchCommit = assistantCommitDrafts(batchRes.drafts);
      if(!batchCommit.ok)throw new Error('batch commit failed: ' + batchCommit.error);

      // 4e. General assistant: answer_items with kind:'event' lists ONLY events
      const listEvents = assistantAnswerItems({query:'list',kind:'event'}, ctx());
      const listHabits = assistantAnswerItems({query:'list',kind:'habit'}, ctx());

      // 4f. General assistant: lookup_item summary/history/stats on an event
      const foundBio = {ok:true,index:load().findIndex(h=>h.hid === 'bio'),hid:'bio',name:'Biology',habit:load().find(h=>h.hid === 'bio')};
      const lookupSum = assistantLookupSummaryText(foundBio, ctx());
      const lookupHist = assistantLookupHistoryText(foundBio);
      const lookupStats = assistantLookupStatsText(foundBio);

      // 4g. General assistant: complete_item and plan_item reject events cleanly
      const completeErr = assistantCompletePreview(foundBio, {now});
      const planErr = assistantPlanPreview(foundBio, {date:'tomorrow'}, ctx());

      // 4h. General assistant: apply_items with kind:'event' updates local events & skips device-calendar items
      const applySession = assistantCreateSession();
      const applyRes = assistantApplyItems({kind:'event',action:'edit',topics:['School']}, applySession, ctx());
      if(!applyRes.ok)throw new Error('apply_items events failed: ' + applyRes.error);
      const applyTargets = (applyRes.drafts || []).map(d=>d.name).sort();

      // 4i. Focused Needle + Local LLM event tools (DND + monthly ordinal)
      const focusSession = assistantFocusOpen({operation:'edit',kind:'event',targetId:'bio',occurrenceDate:'2026-11-02',now});
      assistantFocusSetScope(focusSession,'series','2026-11-02');
      const dndNorm = assistantFocusNormalize('reminderDnd','yes',focusSession);
      const monthNorm = assistantFocusNormalize('appointmentRepeat','every month',focusSession);
      const ordNorm = assistantFocusNormalize('appointmentOrdinalWeekdays','second Tuesday of every month',focusSession);
      const localTools = assistantLocalLlmWriteTools(focusSession);
      const patchEnum = localTools.find(t=>t.name === 'patch_open_item')?.parameters?.properties?.edits?.items?.properties?.field?.enum || [];

      return {
        dentistIsEvent:isLocalAppointment(dentist) && dentist.appointment.repeat === 'once' && dentist.appointment.startMinute === 870 && dentist.durationMinutes === 45 && dentist.locationIds[0] === 'campus',
        dentistDnd,
        createSummary,
        boardIsMonthly:isLocalAppointment(board) && board.appointment.repeat === 'monthly' && board.appointment.ordinalWeekdays[0].ordinal === 1 && board.appointment.ordinalWeekdays[0].weekday === 1,
        bioNov9Minute:bioAfter.appointment.exceptions['2026-11-09']?.startMinute,
        bioStillSeries:bioAfter.appointment.repeat === 'weekly' && bioAfter.appointment.startMinute === 540,
        batchSavedCount:batchCommit.count,
        eventNames:(listEvents.items || []).map(i=>i.name).sort(),
        habitNames:(listHabits.items || []).map(i=>i.name).sort(),
        lookupSum,
        lookupHist,
        lookupStats,
        completeBlocked:!completeErr.ok && /cannot be marked done/i.test(completeErr.error || ''),
        planBlocked:!planErr.ok && /fixed dates/i.test(planErr.error || ''),
        applyTargets,
        dndNormOk:dndNorm.ok && dndNorm.value === true,
        monthNormOk:monthNorm.ok && monthNorm.value === 'monthly',
        ordNormOk:ordNorm.ok && ordNorm.value[0].ordinal === 2 && ordNorm.value[0].weekday === 2,
        localToolNames:localTools.map(t=>t.name),
        localHasEventFields:['appointmentRepeat','appointmentStartDate','appointmentStartMinute','appointmentWeekdays','appointmentOrdinalWeekdays','reminderDnd'].every(f=>patchEnum.includes(f))
      };
    });

    assert.equal(assistantResult.dentistIsEvent,true,'draft_item creates a valid local appointment');
    assert.equal(assistantResult.dentistDnd,true,'draft_item commits DND for events');
    assert.match(assistantResult.createSummary,/event/i);
    assert.match(assistantResult.createSummary,/DND on/i);
    assert.equal(assistantResult.boardIsMonthly,true,'draft_item creates a monthly repeating event');
    assert.equal(assistantResult.bioNov9Minute,660,'draft_item edits a single event occurrence');
    assert.equal(assistantResult.bioStillSeries,true,'occurrence edit preserves series time');
    assert.equal(assistantResult.batchSavedCount,2,'draft_batch commits events and habits together');
    assert.deepEqual(assistantResult.eventNames,['Biology','Board Review','Dentist','Lab','Team Sync'],'answer_items kind:event returns all and only events');
    assert.deepEqual(assistantResult.habitNames,['Study'],'answer_items kind:habit excludes events');
    assert.match(assistantResult.lookupSum,/is an event/i);
    assert.match(assistantResult.lookupSum,/Next occurrence/i);
    assert.ok(!/No completion has been logged/i.test(assistantResult.lookupSum),'event lookup summary avoids habit completion wording');
    assert.match(assistantResult.lookupHist,/do not record completion history/i);
    assert.match(assistantResult.lookupStats,/do not track streaks/i);
    assert.equal(assistantResult.completeBlocked,true,'complete_item rejects events cleanly');
    assert.equal(assistantResult.planBlocked,true,'plan_item rejects events cleanly');
    assert.deepEqual(assistantResult.applyTargets,['Biology','Board Review','Dentist','Lab'],'apply_items kind:event edits local events and skips device-calendar meetings');
    assert.equal(assistantResult.dndNormOk,true,'focused assistant normalizes DND on events');
    assert.equal(assistantResult.monthNormOk,true,'focused assistant normalizes monthly repeat on events');
    assert.equal(assistantResult.ordNormOk,true,'focused assistant normalizes monthly ordinal weekdays on events');
    assert.deepEqual(assistantResult.localToolNames,['patch_open_item'],'local LLM hides completion/plan tools for events');
    assert.equal(assistantResult.localHasEventFields,true,'local LLM exposes event and DND fields');

    assert.deepEqual(errors,[],'no uncaught page errors');
    console.log('PASS event enhancements: empty-home samples tap anywhere, add-event weekday selection, event DND, and full assistant support');
  }finally{
    await browser.close();
  }
})().catch(e=>{
  console.error(e);
  process.exit(1);
});
