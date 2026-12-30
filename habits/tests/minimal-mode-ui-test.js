// Minimal mode UI, retained hidden scheduling policy, Summary reveals, and
// cross-mode task dates, habit kind, optional search and setup-return validation.
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await (process.env.TEST_BROWSER === 'webkit' ? webkit : chromium).launch();
  try{
    const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    await context.clock.setFixedTime(new Date('2026-10-11T08:00:00-04:00'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:true,showWeekOnHome:false,agendaOptimizer:false}));
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
    });
    await page.goto(BASE,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Minimal mode basics, retained hidden policy, Settings exit & Summary reveals
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(h=>{save([h]);openDetail(0);},baseHabit({
      hid:'minimal-fixture',name:'Reading',durationMinutes:30,
      createdAt:Date.parse('2026-09-01T12:00:00-04:00'),lastLog:Date.parse('2026-10-09T12:00:00-04:00'),logs:[Date.parse('2026-10-09T12:00:00-04:00')],
      allowedWeekdays:[1],allowedTimeStart:540,allowedTimeEnd:1020,
      allowedMonthDays:[1,15],preferredWeekdays:[3],preferredTimeStart:600,preferredTimeEnd:660,
      priority:1,earlyWindowDays:2,delayAllowanceDays:1,
      links:[{kind:'web',value:'https://example.com'}]
    }));
    assert.equal(await page.locator('.detail-page-tab.on').getAttribute('aria-label'),'summary','minimal detail opens on Summary');
    await page.locator('.detail-page-tab',{hasText:'settings'}).click();
    assert.equal(await page.locator('#detail-availability-disclosure').getAttribute('open'),null,'availability starts folded even with saved limits');
    assert.equal(await page.locator('#detail-weekday-chips').isVisible(),false);
    await page.locator('#detail-availability-disclosure > summary').click();
    await page.evaluate(()=>applyAppearanceSettings());
    await page.locator('#detail-weekday-chips').waitFor({state:'visible'});
    assert.ok(await page.locator('#detail-weekday-chips').isVisible(),'appearance refresh preserves expanded section');
    assert.ok(await page.locator('#detail-time-start').isVisible());
    assert.ok(await page.locator('#detail-duration').isVisible());
    for(const id of ['detail-monthday-toggle','detail-schedule-view-seg','detail-place-chips','detail-link-add','detail-priority-seg']){
      assert.equal(await page.locator('#'+id).isVisible(),false,id+' stays in regular mode');
    }
    assert.ok(await page.locator('#detail-link-actions').isVisible(),'saved links stay usable');
    const note = page.locator('#detail-regular-mode');
    assert.ok(await note.isVisible(),'quiet settings note sits in last section');
    assert.match(await note.innerText(),/More options in\s+settings/i);
    const actionsBox = await page.locator('#detail-actions-disclosure').boundingBox();
    const noteBox = await note.boundingBox();
    assert.ok(noteBox.y>=actionsBox.y,'note lives in item actions');
    await page.locator('#detail-weekday-chips [data-weekday="2"]').click();
    await page.locator('#detail-time-start').fill('10:00');
    await page.locator('#detail-duration').fill('45');
    const tune = await page.evaluate(()=>currentDetailTune());
    await note.click();
    assert.equal(await page.evaluate(()=>$('settings-sheet').classList.contains('open')),true,'note opens Settings');
    assert.equal(await page.evaluate(()=>loadSortSettings().minimalMode),true,'note does not switch mode itself');
    await page.locator('[data-setting-toggle="minimalMode"]').waitFor({state:'visible'});
    await page.locator('[data-setting-toggle="minimalMode"]').click();
    assert.equal(await page.evaluate(()=>loadSortSettings().minimalMode),false,'Settings switch persisted');
    assert.deepEqual(await page.evaluate(()=>currentDetailTune()),tune,'switch retains every unsaved field');
    await page.locator('#settings-close').click();
    assert.ok(await page.locator('#detail-save').isEnabled());
    assert.ok(await page.locator('#detail-schedule-view-seg').isVisible(),'leaving Settings stays on Details');
    await page.evaluate(()=>{setScheduleView('preferred');setMinimalMode(true);});
    assert.equal(await page.locator('#detail-availability-disclosure').getAttribute('open'),null,'entering minimal mode folds availability');
    await page.locator('#detail-availability-disclosure > summary').click();
    await page.locator('#detail-weekday-chips').waitFor({state:'visible'});
    assert.ok(await page.locator('#detail-weekday-chips').isVisible(),'expanding shows allowed hours rather than Preferred');
    assert.deepEqual(await page.evaluate(()=>currentDetailTune()),tune,'switching back retains advanced policy');
    await page.locator('#detail-save').click();
    const saved = await page.evaluate(()=>load()[0]);
    assert.deepEqual(saved.allowedWeekdays,[1,2]);
    assert.equal(saved.allowedTimeStart,600);
    assert.equal(saved.durationMinutes,45);
    assert.deepEqual(saved.allowedMonthDays,[1,15]);
    assert.deepEqual(saved.preferredWeekdays,[3]);
    assert.equal(saved.preferredTimeStart,600);
    assert.equal(saved.priority,1);
    assert.equal(saved.earlyWindowDays,2);
    assert.deepEqual(saved.links,tune.links);

    await page.evaluate(()=>closeDetail());
    await page.locator('#open-add').click();
    await page.locator('#ting-duration').waitFor({state:'visible'});
    assert.equal(await page.locator('#add-open-defaults').isVisible(),false);
    await page.locator('#ting-message').fill('Walk');
    await page.locator('#ting-duration').fill('25');
    await page.waitForFunction(()=>$('ting-emoji').value === '🚶');
    const draft = await page.evaluate(()=>readAddRecord());
    await page.locator('#add-regular-mode').click();
    assert.equal(await page.evaluate(()=>$('settings-sheet').classList.contains('open')),true,'Add also opens Settings');
    assert.deepEqual(await page.evaluate(()=>readAddRecord()),draft,'Add retains its draft through Settings');
    await page.locator('[data-setting-toggle="minimalMode"]').click();
    await page.locator('#settings-close').click();
    assert.ok(await page.locator('#add-more-toggle').isVisible(),'regular Add chrome returns after Settings');
    await page.locator('#add-more-toggle').click();
    assert.ok(await page.locator('#ting-duration').isVisible(),'duration remains in main flow');
    await page.evaluate(()=>setMinimalMode(true));
    assert.deepEqual(await page.evaluate(()=>readAddRecord()),draft);
    assert.ok(await page.locator('#ting-duration').isVisible());
    await page.locator('#type-seg [data-v="task"]').click();
    assert.ok(await page.locator('#ting-due-date').isVisible(),'minimal task retains deadline');
    await page.locator('#do-cancel').click();
    assert.equal(await page.evaluate(()=>load().length),1,'mode switching never saves a draft');

    // Home card trail visibility & compact no-trail height (full tasks/events + minimal cards).
    await page.evaluate(({habit,task,appt})=>{
      save([habit,task,appt]);
      setMinimalMode(false);
      updateSortSetting({showTrailOnCards:true,showCueOnCards:true,compactMode:false},{renderNow:true});
    },{
      habit:baseHabit({hid:'card-habit',name:'Card habit',target:1,durationMinutes:20,lastLog:Date.parse('2026-10-10T09:00:00-04:00'),logs:[Date.parse('2026-10-10T09:00:00-04:00')]}),
      task:baseHabit({hid:'card-task',name:'Card task',type:'task',durationMinutes:20,dueDate:Date.parse('2026-10-11T00:00:00-04:00'),lastLog:null,logs:[]}),
      appt:baseHabit({hid:'card-event',name:'Card event',type:'keepup',durationMinutes:45,appointment:{repeat:'once',startDate:'2026-10-11',weekdays:[],ordinalWeekdays:[],startMinute:11*60,until:'',exceptions:{}}})
    });
    await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length >= 3);
    const fullCards = await page.evaluate(()=>[...document.querySelectorAll('#list .ting-card')].map(card=>{
      const cb = card.getBoundingClientRect();
      const info = card.querySelector('.ting-info');
      const mb = card.querySelector('.ting-main')?.getBoundingClientRect();
      const cueEl = card.querySelector('.ting-cue');
      const cueb = cueEl?.getBoundingClientRect();
      const metaEl = card.querySelector('.ting-meta');
      const metab = metaEl && metaEl.children.length ? metaEl.getBoundingClientRect() : null;
      const pb = card.querySelector('.pulse-btn')?.getBoundingClientRect();
      return {
        name:card.querySelector('.ting-name')?.textContent?.trim(),
        cueText:cueEl?.textContent?.trim() || '',
        hasTrail:!!card.querySelector('.ting-trail'),
        noTrail:info.classList.contains('no-trail'),
        pulseW:Math.round(pb.width),
        pulseH:Math.round(pb.height),
        titleLeft:Math.round(mb.left),
        rowGap:cueb && mb ? Math.round(cueb.top - mb.bottom) : null,
        metaAligned:cueb && metab ? Math.abs((cueb.top + cueb.height/2) - (metab.top + metab.height/2)) <= 3 : null,
        cardH:Math.round(cb.height)
      };
    }));
    const fullHabit = fullCards.find(c=>c.name==='Card habit');
    const fullTask = fullCards.find(c=>c.name==='Card task');
    const fullEvent = fullCards.find(c=>c.name==='Card event');
    assert.equal(fullHabit?.hasTrail,true,'full-mode habit keeps activity dots');
    assert.equal(fullHabit?.noTrail,false,'full-mode habit with dots does not use no-trail layout');
    assert.equal(fullTask?.hasTrail,false,'full-mode task hides activity dots');
    assert.equal(fullTask?.noTrail,true,'full-mode task uses no-trail layout');
    assert.ok(fullTask.cardH < fullHabit.cardH,`no-trail task card shrinks below 3-row habit height (${fullTask.cardH} < ${fullHabit.cardH})`);
    assert.ok(fullTask.rowGap <= 8,`task title-to-cue gap stays tight (${fullTask.rowGap}px)`);
    assert.equal(fullTask.metaAligned,true,'task cue and meta align on row 2');
    assert.equal(fullTask.pulseW,fullHabit.pulseW,'task and habit icon tiles share constant width');
    assert.equal(fullTask.titleLeft,fullHabit.titleLeft,'task and habit titles align vertically');
    assert.equal(fullEvent?.hasTrail,false,'full-mode event hides activity dots');
    assert.equal(fullEvent?.noTrail,true,'full-mode event uses no-trail layout');
    assert.match(fullEvent?.cueText || '',/^Today · until /,'full-mode event shows a status line');
    assert.ok(fullEvent.cardH < fullHabit.cardH,`event card shrinks cleanly below 3-row habit height (${fullEvent.cardH} < ${fullHabit.cardH})`);
    assert.ok(fullEvent.rowGap <= 8,`event title-to-cue gap stays tight (${fullEvent.rowGap}px)`);
    assert.equal(fullEvent.pulseW,fullHabit.pulseW,'event icon tile shares constant width');
    assert.equal(fullEvent.titleLeft,fullHabit.titleLeft,'event title aligns vertically with habits and tasks');

    await page.evaluate(()=>{
      setMinimalMode(true);
      updateSortSetting({minimalShowTrailOnCards:false,minimalShowCueOnCards:true,minimalShowAgendaTimeOnCards:true},{renderNow:true});
    });
    const minimalCards = await page.evaluate(()=>[...document.querySelectorAll('#list .ting-card')].map(card=>{
      const cb = card.getBoundingClientRect();
      const info = card.querySelector('.ting-info');
      const mb = card.querySelector('.ting-main')?.getBoundingClientRect();
      const cueEl = card.querySelector('.ting-cue');
      const cueb = cueEl?.getBoundingClientRect();
      const metaEl = card.querySelector('.ting-meta');
      const metab = metaEl && metaEl.children.length ? metaEl.getBoundingClientRect() : null;
      const pb = card.querySelector('.pulse-btn')?.getBoundingClientRect();
      return {
        name:card.querySelector('.ting-name')?.textContent?.trim(),
        cueText:cueEl?.textContent?.trim() || '',
        hasTrail:!!card.querySelector('.ting-trail'),
        noTrail:info.classList.contains('no-trail'),
        pulseW:Math.round(pb.width),
        pulseH:Math.round(pb.height),
        titleLeft:Math.round(mb.left),
        rowGap:cueb && mb ? Math.round(cueb.top - mb.bottom) : null,
        metaAligned:cueb && metab ? Math.abs((cueb.top + cueb.height/2) - (metab.top + metab.height/2)) <= 3 : null,
        cardH:Math.round(cb.height)
      };
    }));
    for(const c of minimalCards){
      assert.equal(c.hasTrail,false,`minimal ${c.name} hides activity dots by default`);
      assert.equal(c.noTrail,true,`minimal ${c.name} uses no-trail layout`);
      assert.ok(c.cueText.length > 0,`minimal ${c.name} shows a status line`);
      assert.ok(c.cardH < fullHabit.cardH,`minimal ${c.name} shrinks cleanly (${c.cardH} < ${fullHabit.cardH})`);
      assert.ok(c.rowGap <= 8,`minimal ${c.name} has no awkward middle gap (${c.rowGap}px)`);
      if(c.metaAligned !== null)assert.equal(c.metaAligned,true,`minimal ${c.name} cue and meta align on row 2`);
      assert.equal(c.pulseW,fullHabit.pulseW,`minimal ${c.name} keeps constant tile width`);
      assert.equal(c.titleLeft,fullHabit.titleLeft,`minimal ${c.name} title stays vertically aligned`);
    }
    await page.evaluate(()=>{
      updateSortSetting({minimalShowTrailOnCards:true},{renderNow:true});
    });
    const minimalTrailCheck = await page.evaluate(()=>[...document.querySelectorAll('#list .ting-card')].map(card=>({
      name:card.querySelector('.ting-name')?.textContent?.trim(),
      hasTrail:!!card.querySelector('.ting-trail')
    })));
    assert.equal(minimalTrailCheck.find(c=>c.name==='Card habit')?.hasTrail,true,'minimal habit shows dots when opted in');
    assert.equal(minimalTrailCheck.find(c=>c.name==='Card task')?.hasTrail,false,'minimal task never shows dots even when opted in');
    assert.equal(minimalTrailCheck.find(c=>c.name==='Card event')?.hasTrail,false,'minimal event never shows dots even when opted in');
    await page.evaluate(h=>{
      updateSortSetting({minimalShowTrailOnCards:false},{renderNow:false});
      save([h]);
    },saved);

    const beforeNavigation = await page.evaluate(()=>load());
    await page.evaluate(()=>openDetail(0));
    const fields = await page.locator('#detail-summary [data-summary-field]').evaluateAll(nodes=>[...new Set(nodes.map(el=>el.dataset.summaryField))]);
    assert.ok(fields.includes('priority'),'advanced saved settings remain discoverable in Summary');
    for(const field of fields){
      await page.evaluate(()=>scrollDetailToNav('summary','instant'));
      await page.locator(`#detail-summary [data-summary-field="${field}"]`).first().click();
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
      const target = await page.evaluate(field=>{
        const item = detailSummaryRecord(), session = assistantFocusSummarySession(item);
        const el = getSheetInner('detail-sheet').querySelector(detailSummaryFieldSelector(field,session));
        return {visible:!!el?.getClientRects().length,mode:isMinimalMode(),view:detailMinimalView()};
      },field);
      assert.equal(target.visible,true,`${field} reveals its editor`);
      assert.equal(target.mode,true,'navigation preserves Minimal Mode');
      assert.equal(target.view,'settings','navigation switches to Settings');
    }
    await page.evaluate(()=>scrollDetailToNav('summary','instant'));
    await page.locator('[data-summary-history]').click();
    assert.equal(await page.locator('#detail-calendar').isVisible(),true,'activity reveals hidden calendar');
    await page.locator('#detail-calendar [data-entry-day]').first().click();
    await page.waitForFunction(()=>$('day-logs-sheet').classList.contains('open'));
    await page.evaluate(()=>{closeDayLogsSheet();closeDetail();openDetail(0);});
    assert.equal(await page.locator('.detail-calendar-page').isVisible(),false,'temporary calendar reveal ends on next visit');
    assert.deepEqual(await page.evaluate(()=>load()),beforeNavigation,'summary navigation never saves settings or logs');
    await page.evaluate(()=>{closeDetail();const items=load();items[0].planByDate=parseDateInput('2026-12-01');save(items);openDetail(0);});
    const withPlanBy = await page.evaluate(()=>load());
    await page.locator('[data-summary-field="planByDate"]').click();
    assert.equal(await page.locator('#detail-calendar [data-entry-day="2026-12-01"]').isVisible(),true,'plan-by opens calendar at saved date');
    await page.evaluate(()=>scrollDetailToNav('summary','instant'));
    await page.locator('[data-summary-history]').click();
    assert.equal(await page.locator('#detail-calendar [data-entry-day="2026-10-11"]').isVisible(),true,'activity returns to recent days');
    assert.deepEqual(await page.evaluate(()=>load()),withPlanBy,'opening plan-by editor keeps saved date');
    await page.evaluate(()=>closeDetail());

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Cross-mode task dates, habit kind, optional search & setup-return validation
    // ════════════════════════════════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-10-13T09:00:00-04:00'));
    await page.evaluate(()=>{
      updateSortSetting({minimalMode:false,defaultType:'reduce',themeMode:'light'},{renderNow:false});
      setMinimalMode(false);
    });
    await page.locator('#open-add').click();
    assert.equal(await page.locator('[data-add-repeat="opportunity"]').isVisible(),false,'a limit habit cannot silently become a build habit');
    assert.equal(await page.evaluate(()=>readAddRecord().type),'reduce');
    await page.locator('#do-cancel').click();

    const task = baseHabit({hid:'flow-task',name:'Book a visit',type:'task',dueDate:null,eventTime:null});
    for(const width of [390,1280,320]){
      await page.setViewportSize({width,height:844});
      await page.waitForFunction(count=>document.body.dataset.paneCount===count,width>=1200 ? '3' : '1');
      for(const minimal of [false,true]){
        await page.evaluate(({task,minimal})=>{save([task]);setMinimalMode(minimal);openDetail(0);scrollDetailToNav('schedule');},{task,minimal});
        assert.ok(await page.locator('#detail-due-time').isDisabled(),'undated task cannot collect an ignored clock');
        assert.equal(await page.locator('label[for="detail-due-time"]').textContent(),'Start time (optional)');
        const taskDraft = await page.evaluate(()=>currentDetailTune());
        if(!minimal){
          await page.evaluate(()=>{
            const entry = detailSearchEntries().find(e=>e.target.id==='detail-due-time');
            revealDetailSearchEntry(entry);
          });
          await page.waitForFunction(()=>document.activeElement.id==='detail-due-date');
          assert.ok(await page.locator('#detail-due-time').isDisabled(),'finding start time explains its prerequisite');
          await page.locator('#detail-due-date').blur();
          await page.locator('#toast-close').click();
        }
        const clipped = await page.locator('#detail-due-row').evaluate(row=>{
          const box = row.getBoundingClientRect();
          return [...row.querySelectorAll('input')].flatMap(el=>{
            const r = el.getBoundingClientRect();return r.left<box.left-1 || r.right>box.right+1
              ? [{id:el.id,left:r.left,right:r.right,bounds:[box.left,box.right]}] : [];
          });
        });
        assert.deepEqual(clipped,[],`date and clock fit ${width}px in ${minimal ? 'minimal' : 'regular'} mode`);
        if(width===390 && process.env.SAVE_UI_SCREENSHOTS === '1'){
          await page.screenshot({path:`test-results/mode-flow-task-${minimal?'minimal':'regular'}.png`,animations:'disabled'});
        }
        // Resizing from phone to desktop can finish a pending Back after the pane
        // mounts. Reopen it: a closed detail is not editable.
        const reopen = ()=>page.evaluate(()=>{if(!$('detail-due-date').checkVisibility({contentVisibilityAuto:true}) || $('detail-due-date').closest('.sheet-wrap:not(.open)')){openDetail(0);scrollDetailToNav('schedule');}});
        for(let tries = 1;;tries++){
          await reopen();
          try{ await page.locator('#detail-due-date').fill('2026-10-14',{timeout:tries < 4 ? 2000 : 30000}); break; }
          catch(error){ if(tries === 4)throw error; }
        }
        assert.ok(await page.locator('#detail-due-time').isEnabled());
        await page.locator('#detail-due-time').fill('10:30');
        await page.locator('#detail-due-date').fill('');
        assert.equal(await page.locator('#detail-due-time').inputValue(),'');
        assert.ok(await page.locator('#detail-due-time').isDisabled());
        assert.deepEqual(await page.evaluate(()=>currentDetailTune()),taskDraft,'returning to undated restores original draft');
        assert.ok(await page.locator('#detail-save').isDisabled(),'reverting task dates leaves no spurious unsaved edit');
        await page.evaluate(()=>closeDetail());
      }
    }
    await page.setViewportSize({width:390,height:844});

    for(const minimal of [false,true]){
      const appointment = await page.evaluate(({task,minimal})=>{
        const eventTime = dayStart(Date.now())+10*3600000;
        save([{...task,eventTime}]);setMinimalMode(minimal);openDetail(0);scrollDetailToNav('schedule');
        return {eventTime,date:dateInputValue(eventTime)};
      },{task,minimal});
      assert.equal(await page.locator('#detail-due-date').inputValue(),appointment.date,'event-only appointment supplies existing date');
      assert.equal(await page.locator('#detail-due-time').inputValue(),'10:00');
      assert.ok(await page.locator('#detail-due-time').isEnabled());
      assert.ok(await page.locator('#detail-save').isDisabled(),'opening legacy appointment is clean');
      await page.evaluate(()=>scrollDetailToNav('identity'));
      await page.locator('#detail-habit-message').fill('Booked visit');
      await page.locator('#detail-save').click();
      assert.equal(await page.evaluate(()=>load()[0].eventTime),appointment.eventTime,'renaming preserves appointment');
    }

    const optional = baseHabit({hid:'flow-optional',name:'Optional walk',repeatMode:'opportunity',weatherProfileMode:'profile',weatherProfileId:'dry'});
    for(const type of ['task','zero']){
      await page.evaluate(({task,type})=>{setMinimalMode(false);save([{...task,type}]);openDetail(0);},{task,type});
      const before = await page.evaluate(()=>currentDetailTune());
      await page.evaluate(()=>revealDetailSearchEntry(detailSearchEntries().find(e=>e.target.id==='detail-times')));
      await page.waitForFunction(()=>document.activeElement.closest('#detail-rhythm-disclosure'));
      assert.equal(await page.locator('#detail-times').isVisible(),false,'search does not enable inapplicable frequency');
      assert.match(await page.locator('#toast-text').textContent(),type==='zero' ? /build or limit/ : /Choose Habit/);
      assert.deepEqual(await page.evaluate(()=>currentDetailTune()),before,'prerequisite navigation preserves item');
      await page.locator('#toast-close').click();
      await page.evaluate(()=>closeDetail());
    }

    for(const width of [390,1280]){
      await page.setViewportSize({width,height:844});
      await page.waitForFunction(count=>document.body.dataset.paneCount===count,width>=1200 ? '3' : '1');
      await page.evaluate(h=>{
        setMinimalMode(false);
        updateSortSetting({weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation_probability',max:30}]}]});
        save([h]);openDetail(0);
      },optional);
      const entries = await page.evaluate(()=>detailSearchEntries().map(e=>({id:e.target.id,label:e.label})));
      assert.ok(entries.some(e=>e.id==='detail-days' && /repeat limit/i.test(e.label)),'optional frequency has its own search label');
      for(const id of ['detail-times','detail-early-window','detail-delay-allowance','detail-flexibility-disclosure']){
        assert.ok(!entries.some(e=>e.id===id),'inapplicable optional control omitted: '+id);
      }
      assert.ok(!entries.some(e=>e.label==='Place preferences'),'conditional places cannot lead search to preference-only view');

      await page.evaluate(()=>{
        updateSortSetting({weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation_probability'}]}]});
        scrollDetailToNav('identity');
      });
      await page.locator('#detail-habit-message').fill('Optional walk edited');
      assert.ok(await page.locator('#detail-save').isDisabled(),'inactive weather is not a trigger');
      const setupDraft = await page.evaluate(()=>currentDetailTune());
      await page.evaluate(()=>{
        updateSortSetting({weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation_probability',max:30}]}]});
        openSheet('settings-sheet');closeSettingsSheet();
      });
      assert.deepEqual(await page.evaluate(()=>currentDetailTune()),setupDraft,'returning from setup preserves edit');
      assert.ok(await page.locator('#detail-save').isEnabled(),'valid weather setup re-enables staged edit');
      await page.evaluate(()=>{
        updateSortSetting({weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation_probability'}]}]});
        openSheet('settings-sheet');closeSettingsSheet();
      });
      assert.ok(await page.locator('#detail-save').isDisabled(),'removing last trigger disables staged edit');
      await page.evaluate(()=>closeDetail());
    }

    assert.deepEqual(errors,[]);
    console.log('PASS minimal mode UI & cross-mode flow integration');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
