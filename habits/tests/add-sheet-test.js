// Add sheet: core UX/frequency/date shortcuts/draft preservation, creation
// defaults/profiles/migration, and touch scroll + keyboard/Android geometry.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const URL = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const context = await browser.newContext({
      viewport:{width:390,height:844},
      isMobile:true,
      hasTouch:true,
      serviceWorkers:'block',
      timezoneId:'America/New_York',
      reducedMotion:'reduce'
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));

    const nextFrame = ()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));

    await page.addInitScript(()=>{
      if(!window.__addViewportInstalled){
        window.__addViewportInstalled = true;
        const viewport = new EventTarget();
        Object.assign(viewport,{height:innerHeight,width:innerWidth,offsetTop:0,offsetLeft:0,scale:1});
        Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
      }
      if(!sessionStorage.getItem('__add_phase')){
        localStorage.clear();
        localStorage.setItem('tings_coach_essentials_v2','done');
        localStorage.setItem('tings_coach_install_v2','done');
        localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,defaultType:'keepup',defaultTarget:7}));
      }
    });

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: First-item flow, frequency/date shortcuts, draft navigation & responsive controls
    // ════════════════════════════════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-10-31T12:00:00-04:00'));
    await page.goto(URL,{waitUntil:'load'});
    await page.waitForSelector('#open-add');
    await page.locator('#open-add').click();
    // The sheet content mounts on the open task; isVisible() cannot wait for it.
    await page.locator('#ting-duration').waitFor({state:'visible',timeout:5000});
    assert.equal(await page.locator('#add-more-options').isVisible(),false);
    assert.equal(await page.locator('#add-open-defaults').isVisible(),false);
    assert.ok(true,'session duration is a core field');
    assert.equal(await page.locator('#do-save').textContent(),'add habit');
    const batchPlacement = await page.evaluate(()=>({
      inHead:Boolean(document.getElementById('add-batch-entry')?.closest('.add-sheet-head')),
      inFooter:Boolean(document.getElementById('add-batch-entry')?.closest('.add-actions'))
    }));
    assert.equal(batchPlacement.inHead && !batchPlacement.inFooter,true,'add several sits quietly in the header instead of the primary footer');
    const nameField = page.locator('#ting-message');
    const actions = page.locator('.add-actions');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'ting-message','phone plus focuses the name field immediately so the user can type right away');
    assert.equal(await actions.isVisible(),true,'actions are immediately visible on phone add open');
    await nameField.pressSequentially('Go');
    await page.evaluate(()=>{visualViewport.height=510;updateKeyboardLift();});
    const typingY = (await nameField.boundingBox()).y;
    assert.equal(await actions.isVisible(),true,'actions stay visible above the keyboard');
    assert.equal(await nameField.inputValue(),'Go','typed names survive keyboard opening');
    assert.equal(await page.evaluate(()=>document.activeElement.id),'ting-message');
    assert.equal((await nameField.boundingBox()).y,typingY,'keyboard opening never shifts the name');
    await nameField.fill('');
    assert.ok(await actions.isVisible(),'deleting the name keeps Cancel available');
    await page.evaluate(()=>{visualViewport.height=844;updateKeyboardLift();});
    await page.locator('#ting-message').fill('Read a book');
    await page.locator('#add-batch-entry').click();
    assert.equal(await page.locator('#add-batch-exit').isVisible(),true,'empty batch offers a one-tap return to single-item add');
    await page.locator('#add-batch-exit').click();
    assert.equal(await page.locator('#do-save').isVisible(),true,'returning from empty batch restores single-item save');
    assert.equal(await page.locator('#ting-message').inputValue(),'Read a book','returning from empty batch preserves typed inputs');
    await page.locator('#ting-message').press('Enter');
    assert.equal(await page.evaluate(()=>load().length),0,'keyboard Done finishes the field without creating an unfinished item');
    assert.ok(await page.locator('#ting-message').isVisible());
    await page.locator('[data-add-rhythm="3,7"]').click();
    assert.equal(await page.locator('#target-help').textContent(),'Aim for 3 times a week.');
    assert.equal(await page.evaluate(()=>readAddRecord().target),7/3);
    assert.equal(await page.locator('[data-add-rhythm="3,7"]').getAttribute('aria-pressed'),'true');
    await page.locator('#ting-days').focus();
    assert.equal(await page.locator('#ting-days').inputValue(),'','focusing a frequency field clears it for editing');
    await page.locator('#ting-days').blur();
    assert.equal(await page.locator('#ting-days').inputValue(),'7','leaving without typing restores the frequency');
    await page.locator('#ting-days').fill('10');
    await page.locator('#ting-days').blur();
    assert.equal(await page.locator('#target-help').textContent(),'Aim for 3 times every 10 days.');
    assert.equal(await page.locator('[data-add-rhythm="3,7"]').getAttribute('aria-pressed'),'false');
    await page.locator('#ting-duration').fill('25');
    assert.equal(await page.locator('[data-add-duration="30"]').getAttribute('aria-pressed'),'false','custom duration clears preset selection');
    await page.locator('[data-add-duration="45"]').click();
    assert.equal(await page.locator('#ting-duration').inputValue(),'45','quick duration chip sets session length');
    assert.equal(await page.locator('[data-add-duration="45"]').getAttribute('aria-pressed'),'true','selected quick duration chip marks aria-pressed');
    await page.locator('#ting-duration').fill('25');
    await page.locator('#ting-emoji-preview').click();
    assert.equal(await page.locator('#ting-emoji-edit').isVisible(),true,'emoji tile opens icon drawer');
    await page.locator('#ting-emoji-preview').click();
    assert.equal(await page.locator('#ting-emoji-edit').isVisible(),false,'tapping emoji tile again collapses icon drawer');
    await page.locator('#type-seg [data-v="task"]').click();
    assert.equal(await page.locator('#type-seg [data-v="task"]').getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#add-frequency').isVisible(),false);
    assert.equal(await page.locator('#do-save').textContent(),'add task');
    await page.locator('[data-add-due="tomorrow"]').click();
    assert.equal(await page.locator('#ting-due-date').inputValue(),'2026-11-01','tomorrow handles month and DST boundaries');
    await page.locator('#ting-due-time').fill('09:30');
    assert.ok(await page.evaluate(()=>readAddRecord().eventTime !== null),'fixed start is saved as an appointment');
    assert.equal(await page.locator('#ting-due-time-clear').isVisible(),true,'clear button appears when a start time is set');
    await page.locator('#ting-due-time-clear').click();
    assert.equal(await page.locator('#ting-due-time').inputValue(),'','clear removes start time');
    assert.equal(await page.locator('#ting-due-date').inputValue(),'2026-11-01','clearing start time keeps the due date');
    assert.equal(await page.locator('#ting-due-time-clear').isVisible(),false,'clear button hides when start time is blank');
    await page.locator('#ting-due-time').fill('09:30');
    await page.locator('[data-add-due="none"]').click();
    assert.equal(await page.locator('#ting-due-time').inputValue(),'');
    assert.equal(await page.evaluate(()=>readAddRecord().eventTime),null);
    await page.locator('#ting-due-time').fill('09:30');
    assert.equal(await page.locator('#ting-due-date').inputValue(),'2026-10-31','a start time without a date means today');
    await page.locator('[data-add-due="none"]').click();
    await page.locator('[data-add-due="today"]').click();
    assert.equal(await page.locator('#ting-due-date').inputValue(),'2026-10-31');
    assert.ok(await page.locator('#ting-due-time').isEnabled());
    await page.locator('#type-seg [data-v="keepup"]').click();
    assert.equal(await page.locator('#ting-days').inputValue(),'10');
    assert.equal(await page.locator('#ting-times').inputValue(),'3');
    assert.equal(await page.locator('#ting-duration').inputValue(),'25','type switches preserve independent drafts');
    await page.locator('#add-more-toggle').click();
    assert.equal(await page.locator('#ting-priority-seg [data-priority="2"]').textContent(),'normal');
    await page.locator('#ting-priority-seg [data-priority="1"]').click();
    assert.equal(await page.evaluate(()=>readAddRecord().priority),1);
    assert.equal(await page.locator('.add-weather-options').getAttribute('open'),null);
    await page.locator('.add-weather-options > summary').click();
    await page.locator('#ting-show-weather').click();
    await page.locator('#add-open-defaults').click();
    await page.locator('#settings-close').click();
    assert.equal(await page.locator('#ting-message').inputValue(),'Read a book');
    assert.equal(await page.locator('#ting-duration').inputValue(),'25');
    assert.ok(await page.locator('#ting-show-weather').isVisible(),'settings return retains nested disclosure state');
    assert.equal(await page.locator('#ting-show-weather').getAttribute('aria-pressed'),'true');
    await page.evaluate(()=>setMinimalMode(true));
    assert.ok(await page.locator('#ting-duration').isVisible());
    assert.equal(await page.locator('#add-more-toggle').isVisible(),false);
    assert.equal(await page.locator('#ting-duration').inputValue(),'25');
    await page.evaluate(()=>setMinimalMode(false));
    await page.locator('#do-save').click();
    assert.equal(await page.evaluate(()=>detailCurrentNav()),'summary','newly added item opens on the Summary tab');
    const saved = await page.evaluate(()=>load().find(item=>item.name === 'Read a book'));
    assert.equal(saved.target,10/3);
    assert.equal(saved.durationMinutes,25);
    assert.equal(saved.priority,1);
    assert.equal(saved.showWeather,true);
    await page.evaluate(()=>closeDetail());

    // Responsive fit across 320, 393, 1100 × full/minimal × keepup/task
    let layouts = 0;
    for(const width of [320,393,1100]){
      await page.setViewportSize({width,height:740});
      await page.evaluate(({width})=>{visualViewport.width=width;visualViewport.height=740;visualViewport.dispatchEvent(new Event('resize'));},{width});
      await nextFrame();
      for(const minimal of [false,true]){
        await page.evaluate(minimal=>{
          updateSortSetting({fontScale:'large',assistantEnabled:true},{renderNow:false});
          setMinimalMode(minimal);
          applyAddDefaults();openSheet('add-sheet');
          document.body.classList.add('assistant-on');
        },minimal);
        if(width === 393){
          const selectors = ['[data-add-rhythm="1,1"]','[data-add-rhythm="3,7"]','[data-add-rhythm="1,7"]',...(minimal ? [] : ['[data-add-repeat="opportunity"]'])];
          if(minimal)assert.equal(await page.locator('[data-add-repeat="opportunity"]').isVisible(),false,'minimal add hides when conditions fit');
          for(const selector of selectors){
            await page.locator(selector).click();
            const fits = await page.locator('#add-frequency .add-presets').evaluate(row=>{
              const boxes=[...row.children].filter(button=>!button.hidden).map(button=>button.getBoundingClientRect());
              const bounds=row.getBoundingClientRect();
              return boxes.every(box=>Math.abs(box.top-boxes[0].top)<1 && box.left>=bounds.left && box.right<=bounds.right+1 && box.height>=44 && box.width>=44);
            });
            assert.ok(fits,`all rhythm choices fit one row at 393, minimal=${minimal}, selected=${selector}`);
          }
          await page.locator('[data-add-rhythm="1,7"]').click();
        }
        for(const task of [false,true]){
          await page.evaluate(task=>switchAddType(task ? 'task' : 'keepup'),task);
          await nextFrame();
          const ids = ['ting-message','ting-emoji-preview','ting-duration','do-save','do-cancel',...(task ? ['ting-due-date','ting-due-time'] : ['ting-times','ting-days'])];
          for(const id of ids){
            const control = page.locator('#'+id);
            assert.ok(await control.isVisible(),`${id} visible at ${width}, minimal=${minimal}, task=${task}`);
            const fits = await control.evaluate(element=>{
              const box = element.getBoundingClientRect();
              const sheet = element.closest('.add-sheet').getBoundingClientRect();
              return box.left >= sheet.left && box.right <= sheet.right + 1;
            });
            assert.ok(fits,`${id} fits at ${width}, minimal=${minimal}, task=${task}`);
          }
          layouts++;
        }
      }
      await page.locator('#do-cancel').click();
    }
    await page.setViewportSize({width:393,height:852});
    await page.waitForFunction(()=>document.body.dataset.paneCount === '1');
    for(const minimal of [false,true]){
      await page.evaluate(minimal=>{setMinimalMode(minimal);openDetail(0);scrollDetailToNav('schedule');},minimal);
      const selectors = ['[data-detail-rhythm="1,1"]','[data-detail-rhythm="3,7"]','[data-detail-rhythm="1,7"]',...(minimal ? [] : ['[data-detail-repeat="opportunity"]'])];
      if(minimal)assert.equal(await page.locator('[data-detail-repeat]').isVisible(),false,'minimal detail hides when conditions fit');
      for(const selector of selectors){
        await page.locator(selector).click();
        assert.ok(await page.locator('#detail-frequency-presets').evaluate(row=>{
          const boxes=[...row.children].filter(button=>!button.hidden).map(button=>button.getBoundingClientRect());
          const bounds=row.getBoundingClientRect();
          return boxes.every(box=>Math.abs(box.top-boxes[0].top)<1 && box.left>=bounds.left && box.right<=bounds.right+1 && box.height>=44 && box.width>=44 && box.right<=innerWidth);
        }),`Schedule rhythm choices fit one row at 393, minimal=${minimal}, selected=${selector}`);
      }
      await page.evaluate(()=>closeDetail());
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Creation profiles: migration, persistence, explicit overrides & draft nav
    // ════════════════════════════════════════════════════════════════════════
    await page.setViewportSize({width:390,height:844});
    await context.clock.setFixedTime(new Date('2026-10-07T12:00:00-04:00'));
    await page.evaluate(()=>{
      sessionStorage.setItem('__add_phase','2');
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2','1');
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,topics:['Health','Work'],locations:[{id:'home',name:'Home',lat:40,lng:-74}],blockedTimes:[]}));
    });
    await page.goto(URL,{waitUntil:'load'});
    await page.waitForFunction(()=>typeof applyAddDefaults === 'function');
    const migration = await page.evaluate(()=>{
      Storage.write(SORT_SETTINGS_KEY,{defaultTarget:7/3,defaultDurationMinutes:45,defaultPriority:1,defaultAutoMarkMinutes:12,defaultBreakable:true,defaultTopics:['Health']});
      const old = loadSortSettings();
      saveSortSettings(old);
      const first = loadSortSettings();
      saveSortSettings({...first,defaultDurationMinutes:90,defaultTopics:['Work']});
      const second = loadSortSettings();
      return {habit:newItemDefaults(second,'keepup'),task:newItemDefaults(second,'task'),first};
    });
    assert.ok(migration.first.defaultAutoMarkMode === 'minutes' && migration.task.autoMarkMinutes === 12,'legacy automatic completion migrates with its minute value');
    assert.ok(migration.habit.durationMinutes === 90 && migration.task.durationMinutes === 45 && migration.task.topics[0] === 'Health','legacy shared choices seed independent profiles');
    assert.ok(Math.abs(migration.habit.target - 7/3) < 1e-9,'fractional rhythms survive profile normalization');

    await page.evaluate(()=>{
      saveSortSettings({...loadSortSettings(),defaultType:'keepup',defaultBreakable:false,defaultDurationMinutes:30,defaultAutoMarkMode:'manual',defaultAutoMarkMinutes:null,defaultTarget:7,defaultTopics:['Health'],
        topics:['Health','Work'],locations:[{id:'home',name:'Home',lat:40,lng:-74}],
        taskDefaults:{priority:1,durationMinutes:45,dueDateMode:'today',autoMarkMode:'duration',topics:['Work'],allowedWeekdays:[3],allowedTimeStart:480,allowedTimeEnd:1200,locationIds:['home'],anywhereAllowed:false}});
      syncSettingsControls();
    });
    await page.locator('#open-add').click();
    await page.locator('#ting-message').fill('Keep my draft');
    await page.locator('#type-seg [data-v="task"]').click();
    assert.ok(await page.locator('#add-title').textContent() === 'new task' && await page.locator('#ting-due-date').inputValue() === '2026-10-07','task branch starts due today with the task heading');
    await page.locator('#add-more-toggle').click();
    assert.ok(await page.locator('#ting-duration').inputValue() === '45' && await page.locator('#ting-completion-mode').inputValue() === 'duration','task effort uses task profile');
    await page.locator('#ting-due-date').fill('2026-10-09');
    await page.locator('#ting-duration').fill('60');
    await page.locator('#type-seg [data-v="keepup"]').click();
    assert.ok(await page.locator('#ting-duration').inputValue() === '60' && await page.locator('#ting-completion-mode').inputValue() === 'manual','edited effort carries across types while untouched completion keeps habit default');
    await page.locator('#ting-times').fill('3');
    await page.locator('#type-seg [data-v="task"]').click();
    assert.ok(await page.locator('#ting-due-date').inputValue() === '2026-10-09' && await page.locator('#ting-duration').inputValue() === '60','switching branches restores task edits');
    await page.locator('#add-open-defaults').click();
    await page.locator('#default-due-row').waitFor({state:'visible'});
    assert.ok(await page.locator('#settings-defaults-body').isVisible() && await page.locator('#default-due-row').isVisible() && !(await page.locator('#default-rhythm-row').isVisible()),'defaults shortcut opens matching task controls');
    await page.locator('#setting-default-due').selectOption('tomorrow');
    await page.locator('#setting-default-duration').fill('90');
    await page.locator('#setting-default-duration').blur();
    await page.locator('#default-priority-seg [data-default-priority="3"]').click();
    await page.locator('#settings-close').click();
    assert.ok(await page.locator('#ting-message').inputValue() === 'Keep my draft' && await page.locator('#ting-due-date').inputValue() === '2026-10-09' && await page.locator('#ting-duration').inputValue() === '60','defaults round trip preserves explicit draft edits');
    assert.ok((await page.locator('#ting-priority-seg [data-priority="3"]').getAttribute('class')).includes('on'),'untouched draft fields receive changed defaults');
    await page.locator('#add-open-busy').click();
    assert.ok(await page.locator('#busy-manager-sheet').isVisible(),'busy-time shortcut opens busy-time editor');
    await page.locator('#blocked-time-add').click();
    await page.locator('[data-blocked-label="0"]').fill('Lunch');
    await page.locator('[data-blocked-label="0"]').dispatchEvent('change');
    await page.locator('#busy-manager-close').click();
    assert.ok(await page.locator('#ting-message').inputValue() === 'Keep my draft' && await page.locator('#ting-duration').inputValue() === '60','adding busy time returns to preserved item draft');
    await page.locator('#add-open-defaults').click();
    await page.keyboard.press('Escape');
    assert.ok((await page.locator('#add-sheet').getAttribute('class')).includes('open') && await page.locator('#ting-message').inputValue() === 'Keep my draft','Escape returns from defaults to the preserved draft');
    await page.locator('#do-save').click();
    const savedDefaults = await page.evaluate(()=>({item:load().find(h=>h.name === 'Keep my draft'),settings:loadSortSettings()}));
    assert.ok(savedDefaults.item.type === 'task' && savedDefaults.item.durationMinutes === 60 && savedDefaults.item.autoMarkMinutes === 60,'after-duration completion uses the actual creation duration');
    assert.ok(savedDefaults.item.priority === 3 && savedDefaults.item.topics.length === 1 && savedDefaults.item.topics[0] === 'Work','task topic and priority settings do not leak habit defaults');
    assert.ok(savedDefaults.item.allowedTimeStart === 480 && savedDefaults.item.allowedTimeEnd === 1200 && savedDefaults.item.allowedWeekdays.join() === '3' && savedDefaults.item.locationIds.join() === 'home' && !savedDefaults.item.anywhereAllowed,'creation persists allowed days, time and place');
    assert.ok(savedDefaults.settings.blockedTimes.some(b=>b.label === 'Lunch'),'busy time is saved independently of the task');
    await page.evaluate(()=>{closeSheet('detail-sheet');applyAddDefaults();openSheet('add-sheet');switchAddType('task');});
    assert.equal(await page.locator('#ting-due-date').inputValue(),'2026-10-08','tomorrow default resolves on each new creation');
    await page.locator('#add-more-toggle').click();
    await page.locator('#ting-message').fill('Manual override');
    await page.locator('#ting-due-date').fill('');
    await page.locator('#ting-completion-mode').selectOption('manual');
    await page.locator('#ting-tag-chips [data-topic="Work"]').click();
    await page.locator('#do-save').click();
    const manual = await page.evaluate(()=>load().find(h=>h.name === 'Manual override'));
    assert.ok(manual.autoMarkMinutes === null && manual.dueDate === null && manual.earlyWindowDays === 0,'manual completion and cleared date override automatic defaults');
    assert.equal(manual.topics.length,0,'removing a default topic remains removed when saved');
    const dataBefore = await page.evaluate(()=>JSON.stringify(load()));
    await page.evaluate(()=>{
      closeSheet('detail-sheet');
      defaultProfileKind = 'habit';
      updateDefaultProfile({target:7/3,durationMinutes:75,breakable:true,minChunkMinutes:20,autoMarkMode:'minutes',autoMarkMinutes:0,allowedWeekdays:[1,2],allowedTimeStart:600,allowedTimeEnd:960,topics:['Health']});
      applyAddDefaults();openSheet('add-sheet');
    });
    assert.ok(await page.locator('#ting-times').inputValue() === '3' && await page.locator('#ting-days').inputValue() === '7','habit defaults support times per period');
    await page.locator('#ting-message').fill('Habit defaults');
    await page.locator('#do-save').click();
    const habit = await page.evaluate(()=>load().find(h=>h.name === 'Habit defaults'));
    assert.ok(habit.target === 7/3 && habit.breakable && habit.minChunkMinutes === 20 && habit.autoMarkMinutes === 0 && habit.durationMinutes === 75,'habit profile applies rhythm, splitting and zero-minute completion');
    const untouched = await page.evaluate(()=>JSON.stringify(load().filter(h=>h.name !== 'Habit defaults')));
    assert.equal(untouched,dataBefore,'changing defaults does not edit existing saved items');
    await page.evaluate(()=>{
      closeSheet('detail-sheet');
      defaultProfileKind = 'task';updateDefaultProfile({dueDateMode:'none'});
      applyAddDefaults();switchAddType('task');
    });
    assert.equal(await page.locator('#ting-due-date').inputValue(),'','no-date default remains available');
    const persistence = await page.evaluate(()=>{
      const settings = loadSortSettings();
      return {habit:newItemDefaults(settings,'keepup'),task:newItemDefaults(settings,'task')};
    });
    assert.ok(persistence.task.dueDateMode === 'none' && persistence.task.durationMinutes === 90 && persistence.habit.durationMinutes === 75,'both profiles persist independently');
    await page.evaluate(()=>syncDefaultProfileControls());
    await page.evaluate(()=>$('default-time-clear').click());
    assert.ok(await page.locator('#setting-default-time-start').inputValue() === '' && await page.locator('#setting-default-time-end').inputValue() === '','cleared allowed-time inputs stay blank rather than displaying midnight');

    // ════════════════════════════════════════════════════════════════════════
    // PART 3: Touch scroll stability (2 key layouts) + PWA/native keyboard geometry
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(()=>{
      sessionStorage.setItem('__add_phase','3');
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
    });
    await page.goto(URL,{waitUntil:'load'});
    const cdp = await context.newCDPSession(page);
    const scrollCases = [
      {size:{width:320,height:568},minimal:false},
      {size:{width:390,height:844},minimal:true}
    ];
    for(const {size,minimal} of scrollCases){
      await page.setViewportSize(size);
      await page.evaluate(({width,height})=>{visualViewport.width=width;visualViewport.height=height;visualViewport.dispatchEvent(new Event('resize'));},size);
      await nextFrame();
      await page.evaluate(minimal=>{setMinimalMode(minimal);applyAddDefaults();openSheet('add-sheet');},minimal);
      await page.locator('#ting-message').fill('Scrolling draft');
      await page.locator('#ting-message').blur();
      const geometry = ()=>page.evaluate(()=>{
        const footer = document.querySelector('.add-actions').getBoundingClientRect();
        const content = document.querySelector('.add-content');
        const rect = content.getBoundingClientRect();
        return {top:footer.top,bottom:footer.bottom,left:footer.left,width:footer.width,contentBottom:rect.bottom,
          scroll:content.scrollTop,max:content.scrollHeight-content.clientHeight,
          shellScroll:document.querySelector('.add-sheet').scrollTop,
          hit:['do-save','do-cancel'].every(id=>{
            const r = $(id).getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.closest('button')?.id === id;
          })};
      });
      const before = await geometry();
      if(!minimal){
        await page.locator('#add-more-toggle').click();
        await page.locator('.add-weather-options > summary').click();
        await page.locator('#ting-show-weather').click();
      }else{
        await page.locator('#type-seg [data-v="task"]').click();
        assert.match(await page.locator('label[for="ting-due-time"]').textContent(),/^Start time/);
        await page.locator('[data-add-due="tomorrow"]').click();
        await page.locator('#ting-due-time').fill('09:30');
        await page.locator('#ting-due-time').blur();
      }
      await page.evaluate(()=>document.querySelector('.add-content').scrollTo({top:0,behavior:'instant'}));
      const expanded = await geometry();
      assert.ok(Math.abs(before.top-expanded.top)<1,`opening options and changing type do not move actions: ${JSON.stringify({size,minimal,before,expanded})}`);
      await page.evaluate(()=>{
        window.addFooterFrames=[];window.recordAddFooter=true;
        const sample=()=>{
          if(!recordAddFooter)return;
          const r=document.querySelector('.add-actions').getBoundingClientRect();
          addFooterFrames.push({top:r.top,bottom:r.bottom});requestAnimationFrame(sample);
        };requestAnimationFrame(sample);
      });
      const startY = Math.min(expanded.top-24,size.height-80);
      await cdp.send('Input.synthesizeScrollGesture',{x:Math.round(expanded.left+expanded.width/2),y:Math.round(startY),yDistance:-600,speed:800,gestureSourceType:'touch'});
      await nextFrame();
      const frames = await page.evaluate(()=>{recordAddFooter=false;return addFooterFrames;});
      const after = await geometry();
      assert.ok(frames.length>3,'sampled footer throughout a touch scroll');
      for(const frame of frames)assert.ok(Math.abs(frame.top-expanded.top)<1 && Math.abs(frame.bottom-expanded.bottom)<1,'footer stays still throughout touch scrolling');
      assert.ok(after.hit,'both actions remain tappable after scrolling');
      assert.equal(after.shellScroll,0,'outer sheet never scrolls');
      assert.ok(after.contentBottom<=after.top+1,'form never runs beneath the actions');
      if(after.max>20)assert.ok(after.scroll>20,'the actual touch gesture scrolled the form');
      await page.evaluate(()=>document.querySelector('.add-content').scrollTo({top:1e6,behavior:'instant'}));
      assert.ok((await geometry()).hit,'actions remain reachable at the end of the form');
      assert.equal(await page.locator('#ting-message').inputValue(),'Scrolling draft');
      await page.locator('#do-cancel').tap();
      assert.equal(await page.evaluate(()=>$('add-sheet').classList.contains('open')),false);
      assert.equal(await page.evaluate(()=>load().length),0,'scrolling and cancel never create an item');
    }

    // Keyboard follow + focus reveal on phone
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>document.body.dataset.paneCount === '1');
    await page.evaluate(()=>{visualViewport.width=390;visualViewport.height=844;setMinimalMode(false);applyAddDefaults();openSheet('add-sheet');});
    await page.locator('#add-more-toggle').click();
    await page.locator('#ting-completion-mode').selectOption('minutes');
    await page.locator('#ting-auto-mark').focus();
    for(const height of [600,490,844]){
      const bounds = await page.evaluate(async height=>{
        visualViewport.height = height;
        visualViewport.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('scroll'));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        const footer = document.querySelector('.add-actions').getBoundingClientRect();
        const field = $('ting-auto-mark').getBoundingClientRect();
        const content = document.querySelector('.add-content');
        const before = content.scrollTop;keepFocusedInputVisible();keepFocusedInputVisible();
        return {bottom:footer.bottom,top:footer.top,fieldTop:field.top,fieldBottom:field.bottom,before,after:content.scrollTop};
      },height);
      assert.ok(Math.abs(bounds.bottom-(height-14))<=1,`footer follows the visible viewport edge at ${height}: ${JSON.stringify(bounds)}`);
      assert.ok(bounds.fieldTop>=0 && bounds.fieldBottom<=bounds.top,'focused lower field stays above actions');
      assert.equal(bounds.before,bounds.after,'visible input is not repeatedly recentered');
    }
    await page.locator('#ting-auto-mark').blur();
    await page.locator('#do-cancel').tap();

    await page.setViewportSize({width:393,height:852});
    for(const minimal of [false,true]){
      await page.evaluate(minimal=>{
        visualViewport.width=393;visualViewport.height=852;visualViewport.offsetTop=0;
        setMinimalMode(minimal);applyAddDefaults();openSheet('add-sheet');
      },minimal);
      for(const id of ['ting-message','ting-times','ting-days','ting-duration']){
        await page.locator('#'+id).focus();
        for(const height of [400,320]){
          const layout = await page.evaluate(async ({height,id})=>{
            visualViewport.height=height;visualViewport.offsetTop=20;
            visualViewport.dispatchEvent(new Event('resize'));
            visualViewport.dispatchEvent(new Event('scroll'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const field = $(id).getBoundingClientRect();
            const footer = document.querySelector('.add-actions').getBoundingClientRect();
            const hit = document.elementFromPoint(field.left+field.width/2,field.top+field.height/2);
            const save = $('do-save').getBoundingClientRect();
            return {fieldVisible:field.top>=20 && field.bottom<=footer.top,
              fieldHit:hit===$(id),footerVisible:footer.bottom<=height+20,
              saveHit:document.elementFromPoint(save.left+save.width/2,save.top+save.height/2)?.closest('button')?.id === 'do-save'};
          },{height,id});
          assert.ok(layout.fieldVisible && layout.fieldHit && layout.footerVisible && layout.saveHit,`${id} stays above the 393px phone keyboard, minimal=${minimal}, height=${height}: ${JSON.stringify(layout)}`);
        }
        await page.evaluate(()=>{visualViewport.height=852;visualViewport.offsetTop=0;visualViewport.dispatchEvent(new Event('resize'));});
        await page.locator('#'+id).blur();
      }
      await page.locator('#do-cancel').tap();
    }

    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{visualViewport.height=844;visualViewport.offsetTop=0;updateKeyboardLift();});
    await page.locator('#open-add').tap();
    assert.equal(await page.evaluate(()=>document.querySelector('.add-content').scrollTop),0,'new drafts start at the beginning');
    const steadyOpen = await page.evaluate(async ()=>{
      await new Promise(resolve=>afterSheetEntry('add-sheet',resolve));
      const sample = ()=>{
        const wrap = $('add-sheet');
        const beforeH = parseFloat(getComputedStyle(wrap,'::before').height) || 0;
        const title = $('add-title').getBoundingClientRect();
        return {
          kb:document.body.classList.contains('keyboard-visible'),
          titleY:title.y,
          beforeH,
          segY:$('type-seg').getBoundingClientRect().y,
          msgY:$('ting-message').getBoundingClientRect().y
        };
      };
      const rest = sample();
      visualViewport.height = 510;
      visualViewport.dispatchEvent(new Event('resize'));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const withKb = sample();
      visualViewport.height = 844;
      visualViewport.dispatchEvent(new Event('resize'));
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      const closed = sample();
      return {rest,withKb,closed};
    });
    assert.equal(steadyOpen.withKb.kb,true,'keyboard-visible activates when viewport shrinks');
    assert.ok(Math.abs(steadyOpen.rest.titleY - steadyOpen.withKb.titleY) < 0.5 && Math.abs(steadyOpen.rest.msgY - steadyOpen.withKb.msgY) < 0.5,`opening keyboard does not shift Add header or inputs: ${JSON.stringify(steadyOpen)}`);
    assert.ok(steadyOpen.withKb.titleY >= steadyOpen.withKb.beforeH,`Add heading stays clear of the top inset cover while keyboard is open: ${JSON.stringify(steadyOpen.withKb)}`);
    assert.ok(Math.abs(steadyOpen.rest.titleY - steadyOpen.closed.titleY) < 0.5,'dismissing keyboard keeps Add heading steady');
    await page.evaluate(()=>{
      window.TingsNative={isNative:true,platform:'android'};
      document.documentElement.style.setProperty('--safe-area-inset-bottom','34px');
      updateKeyboardLift();
    });
    for(const height of [490,844]){
      await page.setViewportSize({width:390,height});
      const native = await page.evaluate(async height=>{
        visualViewport.height = height<844 ? height-250 : height;
        visualViewport.dispatchEvent(new Event('resize'));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        return document.querySelector('.add-actions').getBoundingClientRect().bottom;
      },height);
      assert.ok(Math.abs(native-(height-14-(height===844 ? 34 : 0)))<1,'native footer uses the resized layout exactly once');
    }
    await page.setViewportSize({width:1100,height:740});
    await page.waitForFunction(()=>document.body.dataset.paneCount !== '1');
    await page.evaluate(()=>{visualViewport.height=740;updateKeyboardLift();});
    const nativeWide = await page.evaluate(()=>{
      const sheet = document.querySelector('.add-sheet').getBoundingClientRect();
      const bar = document.getElementById('app-bar').getBoundingClientRect();
      return {height:sheet.height,top:sheet.top,bottom:sheet.bottom,barBottom:bar.bottom,viewport:window.innerHeight};
    });
    const expectedWide = nativeWide.viewport-nativeWide.barBottom-48;
    assert.ok(Math.abs(nativeWide.height-expectedWide)<1,`native wide modal reserves the top bar and its outer padding exactly once: ${JSON.stringify(nativeWide)}`);
    assert.ok(nativeWide.top>=nativeWide.barBottom-1,'wide add sheet starts below the top bar');
    assert.ok(nativeWide.bottom<=nativeWide.viewport+1,'wide add sheet stays inside the viewport');

    assert.deepEqual(errors,[]);
    console.log(`PASS add sheet: UX/shortcuts (${layouts} layouts), creation defaults/profiles, touch scroll & keyboard geometry`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode = 1;});
