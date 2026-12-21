// Bulk edit: picker/selection/undo/staleness/close-guard, full field matrix,
// and device-local phone reminder bulk editing (hidden in PWA).
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');

const URL = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  const browser = await (process.env.TEST_BROWSER === 'webkit' ? webkit : chromium).launch();
  try{
    const context = await browser.newContext({
      viewport:{width:390,height:844},
      serviceWorkers:'block',
      timezoneId:'America/New_York',
      reducedMotion:'reduce'
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));

    const nextFrame = ()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Picker, selection persistence, explicit ops, applicability,
    //         review, staleness, guarded undo, close guard, keyboard layout
    // ════════════════════════════════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-11-01T12:00:00-04:00'));
    await page.addInitScript(()=>{
      if(!window.__bulkViewportInstalled){
        window.__bulkViewportInstalled = true;
        const viewport = new EventTarget();
        Object.assign(viewport,{width:window.innerWidth||390,height:window.innerHeight||844,offsetTop:0,offsetLeft:0,scale:1});
        Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
      }
      if(!sessionStorage.getItem('__bulk_phase')){
        localStorage.clear();
        localStorage.setItem('tings_coach_essentials_v2','done');
        localStorage.setItem('tings_coach_install_v2','done');
        localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,defaultType:'keepup',defaultTarget:7}));
      }
    });
    await page.goto(URL,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    await page.evaluate(()=>{
      const now = Date.now();
      const base = {type:'keepup',repeatMode:'routine',lastLog:null,logs:[],emoji:'',emojiBgColor:'teal',pinned:false,showOnSharedDisplay:true,allowSharedDisplayCompletion:true,priority:2,topics:[],locationIds:[],anywhereAllowed:true,locationPrefs:{},weatherProfileMode:'inherit',weatherProfileId:null,weatherLocationId:null,showWeather:false,showWeatherAtLocation:false,allowedWeekdays:[],allowedTimeStart:null,allowedTimeEnd:null,minGapMinutes:0,createdAt:now,earlyWindowDays:0,delayAllowanceDays:0,target:7,durationMinutes:20,breakable:false,minChunkMinutes:null};
      const data = [
        {...base,name:'Read',topics:['health'],target:1},
        {...base,name:'Stretch',topics:['health','evening'],target:3/7,type:'reduce'},
        {...base,name:'Inbox zero',type:'task',target:null,dueDate:now+86400000,eventTime:null,priority:1},
        {...base,name:'Filed taxes',type:'task',target:null,dueDate:now-86400000,logs:[{ts:now-3600000}],lastLog:now-3600000},
        {...base,name:'Snoozed gym',snoozedUntil:now+7*86400000,target:3},
        {...base,name:'Device meeting',type:'task',target:null,source:'device',calendarDeviceId:'abc123',calendarSeriesId:'device:1:2',calendarId:'cal',externalId:'ext-1',importedAt:now,dueDate:now+3600000,eventTime:now+3600000,showOnSharedDisplay:false,allowSharedDisplayCompletion:false},
        {...base,name:'Local event',appointment:{repeat:'once',startDate:'2026-11-05',until:'',startMinute:600,weekdays:[4],ordinalWeekdays:[],exceptions:{}},type:'task',target:null,dueDate:now+4*86400000,eventTime:now+4*86400000+600*60000,allowedTimeFixedStart:true,allowedTimeStart:600,breakable:false,autoMarkMinutes:null,earlyWindowDays:0,delayAllowanceDays:0,weatherProfileMode:'none'}
      ];
      save(data);
      render();
    });

    // ── Picker over saved items, keyed by hid ──
    await page.locator('[data-open-home-filters]').click();
    await page.locator('#home-filter-sheet.open').waitFor({state:'visible'});
    assert.ok(await page.locator('#home-filter-sheet [data-open-bulk-edit]').isVisible(),'bulk edit entry in the filters sheet');
    await page.locator('#home-filter-sheet [data-open-bulk-edit]').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'visible'});
    assert.ok(await page.locator('#bulk-edit-sheet').evaluate(el=>el.classList.contains('open')),'picker opens');
    const rowNames = await page.evaluate(()=>[...document.querySelectorAll('#bulk-rows strong')].map(el=>el.textContent));
    assert.equal(new Set(rowNames).size,rowNames.length,'one row per saved item — no duplicates');
    assert.ok(rowNames.includes('Read') && rowNames.includes('Inbox zero'),'saved items listed regardless of today’s agenda');
    assert.ok(rowNames.includes('Device meeting'),'device item listed');
    const lockedRow = page.locator('.bulk-row.locked');
    assert.equal(await lockedRow.count(),1,'device item shown unavailable');
    assert.ok((await lockedRow.first().textContent()).includes('managed by your phone calendar'),'device item explains why');
    assert.equal(await page.locator('.bulk-row.locked input').count(),0,'device item has no checkbox');

    assert.equal(await page.locator('#bulk-picker-filters').getAttribute('open'),null,'filters start collapsed so results lead');
    const openFilters = async()=>{
      if(await page.locator('#bulk-picker-filters').getAttribute('open') === null)await page.locator('#bulk-filter-summary').click();
    };

    // Search, results and the next action share the space above the keyboard.
    await page.locator('#bulk-search').focus();
    await page.evaluate(()=>{visualViewport.height=477;visualViewport.offsetTop=24;visualViewport.dispatchEvent(new Event('resize'));});
    await nextFrame();
    assert.ok(await page.locator('#bulk-edit-continue').isHidden(),'disabled picker action gives its space to results');
    await page.locator('[data-bulk-check]').first().evaluate(el=>el.click());
    const geometry = await page.evaluate(()=>{
      const rect=id=>$(id).getBoundingClientRect();
      return {search:rect('bulk-search').toJSON(),action:rect('bulk-edit-continue').toJSON(),rows:rect('bulk-rows').toJSON(),head:rect('bulk-edit-title').toJSON()};
    });
    assert.ok(geometry.head.top>=24,'sheet header stays inside the panned viewport');
    assert.ok(geometry.search.top>=24 && geometry.search.bottom<=501,'search stays above the keyboard');
    assert.ok(geometry.action.height>=40 && geometry.action.bottom<=501,'next action stays above the keyboard');
    assert.ok(geometry.rows.top<geometry.search.top-52,'matching rows stay visible above search');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/bulk-search-keyboard.png'});
    }
    await page.locator('#bulk-clear-selection').evaluate(el=>el.click());
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#bulk-search').evaluate(el=>el===document.activeElement),false,'Done dismisses search focus');
    await page.evaluate(()=>{visualViewport.height=844;visualViewport.offsetTop=0;visualViewport.dispatchEvent(new Event('resize'));});
    await nextFrame();

    // Android can resize the WebView and briefly report a second IME shrink.
    await page.evaluate(()=>{window.bulkNativeBefore=window.TingsNative;window.TingsNative={isNative:true,platform:'android'};updateKeyboardLift();});
    await page.setViewportSize({width:390,height:477});
    await page.evaluate(()=>{visualViewport.height=190;visualViewport.dispatchEvent(new Event('resize'));});
    await nextFrame();
    assert.equal(await page.locator('#bulk-edit-continue').evaluate(el=>el.getBoundingClientRect().bottom<=477),true,'Android action fits the resized layout once');
    assert.ok(await page.locator('.bulk-edit-scroll').evaluate(el=>el.clientHeight>100),'Android retains result space instead of applying the keyboard shrink twice');
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{window.TingsNative=window.bulkNativeBefore;delete window.bulkNativeBefore;visualViewport.height=844;visualViewport.dispatchEvent(new Event('resize'));});
    await nextFrame();

    // Completed and snoozed items are hidden until explicitly shown.
    await openFilters();
    await page.locator('#bulk-show-completed').click();
    assert.ok((await page.locator('#bulk-rows').textContent()).includes('Filed taxes'),'completed visible after toggle');
    await openFilters();
    await page.locator('#bulk-show-snoozed').click();
    assert.ok((await page.locator('#bulk-rows').textContent()).includes('Snoozed gym'),'snoozed visible after toggle');

    // ── Selection retained across search and filters ──
    await page.locator('#bulk-search').fill('read');
    assert.ok((await page.locator('#bulk-rows').textContent()).includes('Read'),'search narrows results');
    await page.locator('[data-bulk-check]').first().check();
    await page.locator('#bulk-search').fill('');
    assert.equal(await page.locator('#bulk-count').textContent(),'1 selected','selection survives clearing search');
    await openFilters();
    await page.locator('[data-bulk-filter="type"][data-bulk-filter-value="task"]').click();
    assert.ok((await page.locator('#bulk-rows').textContent()).includes('Inbox zero'),'type filter works in the picker');
    await page.locator('[data-bulk-check]').first().check();
    await openFilters();
    await page.locator('[data-bulk-filter="type"][data-bulk-filter-value="all"]').click();
    assert.equal(await page.locator('#bulk-count').textContent(),'2 selected','selection retained across filter changes');

    await page.locator('#bulk-select-all').click();
    const allCount = await page.evaluate(()=>bulkSelected.size);
    assert.ok(allCount >= 6,'select all results adds shown items');
    await openFilters();
    await page.locator('#bulk-show-completed').click();
    const outsideText = await page.locator('#bulk-outside-count').textContent();
    assert.ok(outsideText.includes('1 selected not in these results'),'outside count reported');
    await page.evaluate(()=>renderBulkPicker());
    const chipText = await page.locator('[data-bulk-filter="priority"]').allTextContents();
    assert.ok(chipText.some(t=>t.includes('P0 · Critical')) && chipText.some(t=>t.includes('P5 · Someday')),'priority chips show all priority labels');

    // Dedupe: checking a visible row twice cannot double-count one hid.
    await page.locator('#bulk-clear-selection').click();
    const firstHid = await page.locator('[data-bulk-check]').first().getAttribute('data-bulk-check');
    await page.locator(`[data-bulk-check="${firstHid}"]`).check();
    await page.evaluate(()=>{const hid=document.querySelector('[data-bulk-check]').dataset.bulkCheck;bulkSelected.add(hid);});
    assert.equal(await page.evaluate(()=>bulkSelected.size),1,'a hid is never counted twice');

    // ── Choose changes: nothing changes until explicitly chosen ──
    await page.evaluate(hid=>{bulkSelected.clear();bulkSelected.add(hid);},firstHid);
    await page.locator('#bulk-edit-continue').click();
    // Standalone iPhone with a safe area, keyboard toolbar and viewport pan.
    await page.evaluate(()=>{
      document.documentElement.style.setProperty('--content-safe-top','59px');
      document.documentElement.style.setProperty('--content-safe-bottom','34px');
      window.previousModeHidden = $('bulk-mode-switch').hidden;
      $('bulk-mode-switch').hidden = false;
      visualViewport.height=397;visualViewport.offsetTop=23;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await page.locator('#bulk-settings-search').fill('Topic');
    await nextFrame();
    const topicLayout = await page.evaluate(()=>{
      const search = $('bulk-settings-search');
      const row = $('bulk-edit-rows').querySelector('.bulk-op-head');
      const list = document.querySelector('.bulk-edit-scroll');
      return {height:list.clientHeight,top:row.getBoundingClientRect().top,bottom:row.getBoundingClientRect().bottom,
        search:search.getBoundingClientRect().toJSON(),font:parseFloat(getComputedStyle(search).fontSize)};
    });
    assert.ok(topicLayout.height>=200 && topicLayout.top>=82 && topicLayout.bottom<=topicLayout.search.top,
      'Topic operation is fully visible with room for more results '+JSON.stringify(topicLayout));
    assert.ok(topicLayout.search.bottom<=420 && topicLayout.font>=16,'search fits above the keyboard at readable size');
    if(process.env.SAVE_UI_SCREENSHOTS === '1')await page.screenshot({path:'test-results/bulk-topic-keyboard.png'});
    await page.keyboard.press('Enter');
    await page.evaluate(()=>{
      document.documentElement.style.removeProperty('--content-safe-top');
      document.documentElement.style.removeProperty('--content-safe-bottom');
      $('bulk-mode-switch').hidden = window.previousModeHidden;
      visualViewport.height=844;visualViewport.offsetTop=0;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await nextFrame();
    assert.ok(await page.locator('#bulk-change-summary-bar').isVisible(),'selection summary returns after keyboard dismissal');

    // Capacitor iOS removes the accessory bar and resizes the WebView itself.
    await page.evaluate(()=>{
      window.bulkNativeBefore=window.TingsNative;
      window.TingsNative={isNative:true,platform:'ios'};
      updateKeyboardLift();
    });
    await page.locator('#bulk-settings-search').focus();
    await page.setViewportSize({width:390,height:510});
    await page.evaluate(()=>{visualViewport.height=510;updateKeyboardLift();});
    await nextFrame();
    const iosSearch = await page.locator('#bulk-settings-search').boundingBox();
    assert.ok(iosSearch.y+iosSearch.height<=510 && iosSearch.y>440,'native search meets the resized keyboard edge');
    assert.ok(await page.locator('#bulk-change-summary-bar').isHidden(),'native iOS returns space to results');
    await page.keyboard.press('Enter');
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>{
      visualViewport.height=844;
      window.TingsNative=window.bulkNativeBefore;
      delete window.bulkNativeBefore;
      updateKeyboardLift();
    });
    await page.locator('#bulk-settings-search').fill('');
    const beforeP1 = await page.evaluate(()=>load().find(h=>h.name==='Read'));
    assert.equal(await page.locator('#bulk-review-continue').isDisabled(),true,'choose a change before reviewing');
    assert.deepEqual(await page.evaluate(()=>load().find(h=>h.name==='Read')),beforeP1,'keep unchanged applies nothing');

    const openGroup = async(name)=>{
      await page.evaluate(group=>{
        const details = [...document.querySelectorAll('#bulk-edit-rows details.bulk-group')]
          .find(el=>el.querySelector('summary').textContent.trim() === group);
        if(details)details.open = true;
      },name);
    };
    const openPicker = async()=>{
      await page.locator('[data-open-home-filters]').click();
      await page.locator('#home-filter-sheet [data-open-bulk-edit]').click();
      await page.locator('#bulk-edit-sheet.open').waitFor({state:'visible'});
    };
    const selectByName = async(name)=>{
      await page.evaluate(n=>{
        bulkSelected.clear();
        bulkPending = [];
        const item = load().find(h=>h.name===n);
        bulkSelected.add(item.hid);
        renderBulkPicker();
      },name);
    };

    // Mixed context: select a habit and a limit; priority shows a common value.
    await page.locator('#bulk-edit-back').click();
    await page.evaluate(()=>{
      bulkSelected.clear();
      const data = load();
      bulkSelected.add(data.find(h=>h.name==='Read').hid);
      bulkSelected.add(data.find(h=>h.name==='Stretch').hid);
    });
    await page.locator('#bulk-edit-continue').click();
    const priorityContext = await page.evaluate(()=>{
      renderBulkEditStep();
      return document.querySelector('[data-bulk-op-row="priority"] .bulk-op-context').textContent;
    });
    assert.ok(priorityContext.includes('now:'),'common value shown as context only');
    await openGroup('Repeat and dates');
    await page.locator('[data-bulk-op="repeatMode"]').selectOption('opportunity');
    const appliesLine = await page.locator('[data-bulk-applies="repeatMode"]').textContent();
    assert.ok(appliesLine.includes('1 of 2'),'applicability counts build habits');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-problems').textContent(),/needs a place or weather guidance/);
    assert.equal(await page.locator('#bulk-apply').isDisabled(),true,'an opportunity edit needs a trigger');
    await page.locator('#bulk-edit-back').click();

    // ── Applicability and dependency handling ──
    await page.locator('#bulk-edit-back').click(); // change → pick
    await page.evaluate(()=>{
      bulkSelected.clear();
      const data = load();
      bulkSelected.add(data.find(h=>h.name==='Read').hid);
      bulkSelected.add(data.find(h=>h.name==='Inbox zero').hid);
      bulkSelected.add(data.find(h=>h.name==='Local event').hid);
      renderBulkPicker();
    });
    await page.locator('#bulk-edit-continue').click();
    await openGroup('Repeat and dates');
    await page.locator('[data-bulk-op="repeatMode"]').selectOption('routine');
    assert.ok((await page.locator('[data-bulk-applies="repeatMode"]').textContent()).includes('owned by its event schedule'),'appointment excluded with a reason');
    await openGroup('Repeat and dates');
    await page.locator('[data-bulk-op="dueDate"]').selectOption('clear');
    await page.locator('#bulk-review-continue').click();
    const taskRow = await page.evaluate(()=>{
      const review = bulkComputeReview();
      const item = review.perItem.find(entry=>entry.name==='Inbox zero');
      return {changes:item.changes.map(c=>c.label)};
    });
    assert.ok(taskRow.changes.some(label=>label.includes('Due date')),'task due date change listed');
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    const applied = await page.evaluate(()=>load());
    const inbox = applied.find(h=>h.name==='Inbox zero');
    assert.equal(inbox.dueDate,null,'due date cleared');
    assert.equal(inbox.eventTime,null,'dependent start time cleared with the date');
    const localEvent = applied.find(h=>h.name==='Local event');
    assert.notEqual(localEvent.dueDate,null,'appointment-owned date untouched');
    assert.ok(await page.locator('#action-undo').isVisible(),'undo offered after bulk edit');

    // ── Guarded undo: restores only the batch's fields, preserves later edits ──
    await page.evaluate(()=>{
      const data = load();
      const read = data.find(h=>h.name==='Read');
      read.topics.push('post-batch-topic');
      save(data);
    });
    await page.locator('#action-undo').click();
    const undone = await page.evaluate(()=>load());
    assert.notEqual(undone.find(h=>h.name==='Inbox zero').dueDate,null,'undo restored the due date');
    assert.ok(undone.find(h=>h.name==='Read').topics.includes('post-batch-topic'),'undo preserved the later unrelated edit');
    assert.ok(undone.find(h=>h.name==='Read').repeatMode === 'routine','undo restored repeat mode');
    assert.ok(undone.find(h=>h.name==='Local event').repeatMode === 'routine','appointment kept its own repeat mode');

    // ── Conflict: a change re-edited after apply is kept, reported ──
    await openPicker();
    await selectByName('Read');
    await page.locator('#bulk-edit-continue').click();
    await page.locator('[data-bulk-op="priority"]').selectOption('set');
    await page.locator('[data-bulk-field="priority"]').selectOption('0');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Priority → P0/);
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>load().find(h=>h.name==='Read').priority),0,'P0 is saved as zero');
    await page.evaluate(()=>{
      const data = load();
      const read = data.find(h=>h.name==='Read');
      read.priority = 4;
      save(data);
    });
    await page.locator('#action-undo').click();
    const conflict = await page.evaluate(()=>load().find(h=>h.name==='Read').priority);
    assert.equal(conflict,4,'newer edit wins over undo');
    assert.ok((await page.evaluate(()=>document.getElementById('toast-text').textContent)).includes('kept'),'conflict reported');

    // ── Staleness: a reviewed setting changed before apply forces a re-look ──
    await openPicker();
    await selectByName('Read');
    await page.locator('#bulk-edit-continue').click();
    await page.locator('[data-bulk-op="duration"]').selectOption('set');
    await page.locator('[data-bulk-field="duration"][data-bulk-kind="number"]').fill('30');
    await page.locator('#bulk-review-continue').click();
    await page.evaluate(()=>{
      const data = load();
      data.find(h=>h.name==='Read').durationMinutes = 25;
      save(data);
    });
    await page.locator('#bulk-apply').click();
    assert.ok(await page.locator('#bulk-review-notice').isVisible(),'staleness notice shown');
    assert.equal(await page.locator('#bulk-apply').isDisabled(),true,'apply gated until re-inspected');
    assert.ok(await page.locator('#bulk-review-confirm').isVisible(),'re-inspection control offered');
    await page.locator('#bulk-review-confirm').click();
    assert.equal(await page.locator('#bulk-apply').isDisabled(),false,'apply re-enabled after inspection');
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>load().find(h=>h.name==='Read').durationMinutes),30,'applied after re-inspection');

    // ── Close guard: ask before discarding real work ──
    await openPicker();
    await selectByName('Read');
    await page.locator('#bulk-edit-continue').click();
    await page.locator('[data-bulk-op="color"]').selectOption('set');
    await page.locator('#bulk-edit-close').click();
    assert.ok(await page.locator('#bulk-edit-confirm').isVisible(),'close with chosen changes asks first');
    await page.locator('#bulk-edit-confirm-yes').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.ok(await page.locator('#bulk-edit-sheet').evaluate(el=>!el.classList.contains('open')),'discard leaves the flow');
    assert.equal(await page.evaluate(()=>bulkPending.length),0,'chosen changes cleared');

    // Reopening starts clean.
    await openPicker();
    assert.equal(await page.locator('#bulk-count').textContent(),'0 selected','fresh picker selection');
    await page.keyboard.press('Escape');
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.ok(await page.locator('#bulk-edit-sheet').evaluate(el=>!el.classList.contains('open')),'empty picker closes silently');

    // Picker filters never leak into Home filters.
    await page.evaluate(()=>{homeTypeFilter = 'task';renderHomeTagFilter(load());});
    await openPicker();
    assert.equal(await page.evaluate(()=>bulkFilters.type),'task','picker copied Home filters on open');
    await openFilters();
    await page.locator('[data-bulk-filter="type"][data-bulk-filter-value="all"]').click();
    await page.locator('#bulk-edit-close').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>homeTypeFilter),'task','changing picker filters left Home filters alone');

    await page.evaluate(()=>setMinimalMode(true));
    assert.equal(await page.locator('[data-open-bulk-edit]:visible').count(),0,'bulk edit stays out of minimal mode');
    await page.evaluate(()=>openBulkEditPicker());
    assert.equal(await page.locator('#bulk-edit-sheet').evaluate(el=>el.classList.contains('open')),false,'minimal mode cannot open the bulk picker');

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Every Bulk Edit field through its actual control + normalized save + undo
    // ════════════════════════════════════════════════════════════════════════
    await page.setViewportSize({width:1200,height:850});
    await context.clock.setFixedTime(new Date('2026-10-30T08:00:00-04:00'));
    await page.evaluate(()=>{
      sessionStorage.setItem('__bulk_phase','2');
      localStorage.clear();
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        agendaOptimizer:false,
        topics:['existing'],
        locations:[{id:'desk',name:'Desk',lat:40,lng:-73},{id:'park',name:'Park',lat:40.01,lng:-73}],
        weatherProfiles:[{id:'fair',name:'Fair weather',rules:[]}]
      }));
      localStorage.setItem('tings_v2',JSON.stringify([
        {hid:'audit-habit',name:'Audit habit',type:'keepup',target:1,durationMinutes:20,priority:2,
          locationIds:['desk'],locationPrefs:{desk:'high'},anywhereAllowed:false,
          snoozedUntil:Date.now()+8*86400000,planByDate:Date.now()+6*86400000,
          allowedTimeStartAnchor:'sunrise',allowedTimeStartOffsetMin:30,allowedTimeEnd:600,
          preferredTimeStartAnchor:'maghrib',preferredTimeStartOffsetMin:-30,preferredTimeEnd:1200},
        {hid:'audit-task',name:'Audit task',type:'task',durationMinutes:20,priority:4},
        {hid:'untouched',name:'Untouched',type:'keepup',target:7,durationMinutes:10,priority:1}
      ]));
    });
    await page.goto(URL,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    const before = await page.evaluate(()=>load());
    assert.equal(before[0].allowedTimeStartAnchor,'sunrise');
    assert.equal(before[0].preferredTimeStartAnchor,'maghrib');

    const editedIds = [];
    const setField = async(id,op)=>{
      const select = page.locator(`[data-bulk-op="${id}"]`);
      await select.evaluate(el=>{const group=el.closest('details');if(group)group.open=true;});
      await select.selectOption(op);
      editedIds.push(id);
      return page.locator(`[data-bulk-op-row="${id}"]`);
    };
    const fillField = async(id,op,value)=>{
      await setField(id,op);
      await page.locator(`input[data-bulk-field="${id}"]`).fill(value);
    };
    const selectField = async(id,op,value)=>{
      await setField(id,op);
      await page.locator(`select[data-bulk-field="${id}"]`).selectOption(value);
    };
    const chooseItems = async(names)=>{
      await page.locator('#app-bar-filters').click();
      await page.locator('#home-filter-sheet [data-open-bulk-edit]').click();
      if(names.includes('Audit habit')){
        await page.locator('#bulk-filter-summary').click();
        await page.locator('#bulk-show-snoozed').click();
      }
      for(const name of names)await page.locator('#bulk-rows .bulk-row').filter({hasText:name}).locator('input').check();
      await page.locator('#bulk-edit-continue').click();
    };
    const setWindow = async(id,op,start,end)=>{
      const row = await setField(id,op);
      await row.locator('[data-bulk-window-part="start"]').fill(start);
      await row.locator('[data-bulk-window-part="end"]').fill(end);
    };
    const setOrdinal = async(id,week,day)=>{
      const row = await setField(id,'replace');
      await row.locator('[data-bulk-ordinal-part="ordinal"]').selectOption(week);
      await row.locator('[data-bulk-ordinal-part="weekday"]').selectOption(day);
      await row.locator('[data-bulk-add-ordinal]').click();
    };

    await chooseItems(['Audit habit','Audit task']);
    await selectField('priority','set','0');
    await fillField('emoji','set','🌿');
    await selectField('color','set','purple');
    const topics = await setField('topics','add');
    await topics.locator('[data-bulk-new-topic]').fill('new topic');
    await topics.locator('[data-bulk-add-topic]').click();
    await topics.locator('[data-bulk-value="existing"]').click();
    assert.equal(await topics.locator('[data-bulk-value="new topic"]').getAttribute('aria-pressed'),'true');
    await setField('pinned','on');
    await setField('breakable','on');
    await fillField('minChunk','set','25');
    await fillField('duration','set','75');
    await fillField('minGap','set','10');
    await fillField('eventTime','set','02:30');
    await fillField('dueDate','set','2026-11-01');
    assert.match(await page.locator('[data-bulk-applies="eventTime"]').innerText(),/Applies to 1 of 2/);
    await fillField('earlyWindow','set','5');
    await fillField('delayAllowance','set','3');
    const allowedDays = await setField('allowedWeekdays','replace');
    await allowedDays.locator('[data-bulk-value="0"]').click();
    const preferredDays = await setField('preferredWeekdays','replace');
    await preferredDays.locator('[data-bulk-value="2"]').click();
    await fillField('allowedMonthDays','replace','1, 15');
    await fillField('preferredMonthDays','replace','7, 21');
    await setOrdinal('allowedOrdinals','-1','0');
    await setOrdinal('preferredOrdinals','2','3');
    await setWindow('allowedTime','fixed','00:00','07:00');
    await setWindow('preferredTime','replace','01:00','03:00');
    const placePref = await setField('placePref','set');
    await placePref.locator('[data-bulk-pref-part="locationId"]').selectOption('park');
    await placePref.locator('[data-bulk-pref-part="level"]').selectOption('little');
    const places = await setField('places','replace');
    await places.locator('[data-bulk-value="park"]').click();
    const placeTypes = await setField('locationTypes','replace');
    await placeTypes.locator('[data-bulk-value="env:indoor"]').click();
    assert.match(await page.locator('[data-bulk-applies="placePref"]').innerText(),/Applies to 2 of 2/);
    await selectField('weatherProfile','replace','fair');
    await selectField('weatherLocation','set','park');
    await setField('showWeather','on');
    await setField('showWeatherAtLocation','on');
    const rhythm = await setField('rhythm','set');
    await rhythm.locator('[data-bulk-rhythm-part="times"]').fill('1');
    await rhythm.locator('[data-bulk-rhythm-part="days"]').fill('4');
    await setField('repeatMode','opportunity');
    await fillField('planBy','set','2026-11-20');
    await setField('conditionTrigger','location');
    await fillField('conditionRadius','set','350');
    await fillField('autoMark','set','0');
    await fillField('sessionTarget','set','35');
    await setField('tapSession','on');
    await setField('autoCompleteOnVisit','on');
    await setField('trackValue','on');
    await setField('snooze','clear');
    await setField('sharedDisplay','off');
    await setField('sharedCompletion','off');
    assert.deepEqual(editedIds.sort(),await page.evaluate(()=>BULK_FIELD_OPS.filter(bulkOpVisible).map(op=>op.id).sort()),'every exposed field exercised');

    await page.locator('#bulk-review-continue').click();
    assert.equal(await page.locator('#bulk-review-summary').innerText(),'2 selected · 2 will change');
    const review = await page.locator('#bulk-review-lines').innerText();
    assert.match(review,/Priority → P0: 2 items/);
    assert.match(review,/Place types → Indoor/);
    assert.match(review,/Allowed weekdays → Sun: 2 items/i);
    assert.match(review,/Allowed monthly weekdays → last Sun: 2 items/i);
    assert.equal(await page.locator('.bulk-problem-error').count(),0);
    const preview = await page.evaluate(()=>bulkReview.next);
    await page.locator('#bulk-apply').click();
    const saved = await page.evaluate(()=>load());
    assert.deepEqual(saved,preview,'Review matches what is saved');
    assert.deepEqual(saved[2],before[2],'unselected item untouched');
    const shared = {
      priority:0,emoji:'🌿',emojiBgColor:'purple',topics:['existing','new topic'],pinned:true,
      breakable:true,minChunkMinutes:25,durationMinutes:75,minGapMinutes:10,earlyWindowDays:5,
      allowedWeekdays:[0],preferredWeekdays:[2],allowedMonthDays:[1,15],preferredMonthDays:[7,21],
      allowedOrdinalWeekdays:[{ordinal:-1,weekday:0}],preferredOrdinalWeekdays:[{ordinal:2,weekday:3}],
      allowedTimeStart:0,allowedTimeEnd:420,allowedTimeFixedStart:true,allowedTimeStartAnchor:null,allowedTimeStartOffsetMin:0,
      preferredTimeStart:60,preferredTimeEnd:180,preferredTimeStartAnchor:null,preferredTimeStartOffsetMin:0,
      locationIds:['park'],locationPrefs:{park:'little'},preferredLocationId:'park',
      locationTypes:['env:indoor'],anywhereAllowed:false,
      weatherProfileMode:'profile',weatherProfileId:'fair',weatherLocationId:'park',showWeather:true,showWeatherAtLocation:true,
      autoMarkMinutes:0,timerAutoStopMinutes:35,tapStartsSession:true,trackValue:true,showOnSharedDisplay:false,allowSharedDisplayCompletion:false
    };
    for(const item of saved.slice(0,2)){
      for(const [field,value] of Object.entries(shared))assert.deepEqual(item[field],value,`${item.name} saves ${field}`);
    }
    assert.equal(saved[0].snoozedUntil,null);
    assert.equal(saved[0].planByDate,null);
    assert.equal(saved[0].repeatMode,'opportunity');
    assert.equal(saved[0].conditionTrigger,'location');
    assert.equal(saved[0].conditionRadiusM,350);
    assert.equal(saved[1].conditionRadiusM,before[1].conditionRadiusM,'a task keeps its own distance');
    assert.equal(saved[0].target,4);
    assert.equal(saved[1].delayAllowanceDays,3);
    assert.equal(saved[1].dueDate,Date.parse('2026-11-01T00:00:00-04:00'));
    assert.equal(saved[1].eventTime,Date.parse('2026-11-01T02:30:00-05:00'),'start time uses the local clock across DST');
    await page.locator('#action-undo').click();
    assert.deepEqual(await page.evaluate(()=>load()),before,'one undo restores coupled fields, including the old anchors and places');

    await chooseItems(['Audit habit','Audit task']);
    await setField('autoCompleteOnVisit','on');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Mark done on visit → on: 2 items/);
    await page.locator('#bulk-apply').click();
    assert.deepEqual(await page.evaluate(()=>load().map(h=>h.autoCompleteOnVisit)),[true,true,false],'visit completion enables only the selected items');
    await page.locator('#action-undo').click();
    assert.deepEqual(await page.evaluate(()=>load()),before,'undo restores the visit-completion settings');

    await chooseItems(['Audit habit']);
    await setField('planBy','set');
    const planBy = page.locator('input[data-bulk-field="planBy"]');
    assert.equal(await planBy.inputValue(),await page.evaluate(()=>dateKey(load()[0].planByDate)));
    await setField('planBy','clear');
    assert.equal(await planBy.count(),0,'clearing a plan-by date does not require a date field');
    await setField('planBy','set');
    await planBy.fill('2026-11-20');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Plan-by date/);
    await page.locator('#bulk-apply').click();
    assert.equal(await page.evaluate(()=>load()[0].planByDate),Date.parse('2026-11-20T00:00:00-05:00'),'plan-by date uses the local day');
    await page.locator('#action-undo').click();

    await chooseItems(['Audit habit']);
    const snooze = await setField('snooze','until');
    await snooze.locator('[data-bulk-when-part="date"]').fill('2026-11-20');
    await snooze.locator('[data-bulk-when-part="time"]').fill('09:30');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Snooze → hide until/);
    await page.locator('#bulk-apply').click();
    assert.equal(await page.evaluate(()=>load()[0].snoozedUntil),Date.parse('2026-11-20T09:30:00-05:00'),'snooze until uses the local clock');
    await page.locator('#action-undo').click();
    assert.equal((await page.evaluate(()=>load()))[0].snoozedUntil,before[0].snoozedUntil,'undo restores the previous snooze');

    await chooseItems(['Audit habit']);
    const regularRhythm = await setField('rhythm','set');
    await regularRhythm.locator('[data-bulk-rhythm-part="times"]').fill('3');
    await regularRhythm.locator('[data-bulk-rhythm-part="days"]').fill('7');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/3× every 7 days/);
    await page.locator('#bulk-apply').click();
    assert.equal(await page.evaluate(()=>load()[0].target),7/3,'a regular habit stores days per completion');
    await page.locator('#action-undo').click();

    await chooseItems(['Audit habit']);
    const addPlaces = await setField('places','add');
    await addPlaces.locator('[data-bulk-value="park"]').click();
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Add place Park: 1 item/);
    await page.locator('#bulk-apply').click();
    assert.deepEqual(await page.evaluate(()=>load()[0].locationIds),['desk','park'],'adding a place keeps the existing one');
    await page.locator('#action-undo').click();

    await chooseItems(['Audit habit']);
    await setField('repeatMode','opportunity');
    await setField('conditionTrigger','weather');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-problems').innerText(),/add weather guidance before using weather/);
    assert.equal(await page.locator('#bulk-apply').isDisabled(),true,'a place cannot satisfy an explicit weather trigger');
    await page.locator('#bulk-edit-close').click();
    await page.locator('#bulk-edit-confirm-yes').click();
    assert.equal(await page.evaluate(()=>bulkWhen({date:'2027-03-14',time:'02:30'})),null,'a snooze cannot silently shift across the daylight saving gap');

    await chooseItems(['Audit task']);
    await setField('dueDate','set');
    await selectField('priority','set','0');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-problems').innerText(),/Due date: pick a date/);
    assert.equal(await page.locator('#bulk-apply').isDisabled(),true,'a missing value blocks the batch even when it would be a no-op');
    assert.deepEqual(await page.evaluate(()=>load()),before,'invalid review writes nothing');

    // ════════════════════════════════════════════════════════════════════════
    // PART 3: Bulk edit of device-local phone reminders + PWA isolation
    // ════════════════════════════════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-11-02T09:00:00-05:00'));
    await page.evaluate(()=>{
      sessionStorage.setItem('__bulk_phase','3');
      localStorage.clear();
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        agendaOptimizer:false,
        locations:[{id:'desk',name:'Desk',lat:40,lng:-73}]
      }));
      const base = {emoji:'•',durationMinutes:30,priority:2,locationIds:[],anywhereAllowed:true,logs:[],active:true};
      localStorage.setItem('tings_v2',JSON.stringify([
        {...base,hid:'walk',name:'Walk',type:'keepup',target:7,locationIds:['desk']},
        {...base,hid:'pay',name:'Pay bill',type:'task',target:null,dueDate:Date.parse('2026-11-12T00:00:00-05:00')},
        {...base,hid:'meet',name:'Standup',type:'keepup',target:7,appointment:{repeat:'weekly',startDate:'2026-11-02',startMinute:540,weekdays:[1],until:'',exceptions:{}}},
        {...base,hid:'errand',name:'Errand',type:'keepup',target:7,repeatMode:'opportunity',conditionTrigger:'location',locationIds:['desk']},
        {...base,hid:'quit',name:'Quit',type:'zero',target:null},
        {...base,hid:'someday',name:'Someday',type:'task',target:null},
        {...base,hid:'keep',name:'Keep',type:'keepup',target:7}
      ]));
      localStorage.setItem('tings_native_reminders_v1',JSON.stringify({
        version:4,enabled:false,
        items:{'item:walk':{start:'notification',dates:{'2026-11-03':{start:'alarm',end:'notification'}}}}
      }));
    });
    await page.addInitScript(()=>{
      if(sessionStorage.getItem('__bulk_phase') === '3'){
        window.TingsNative = {
          isNative:true,platform:'android',
          notifications:{
            permissions:async()=>({display:'granted'}),
            requestPermissions:async()=>({display:'granted'}),
            exactAlarmPermission:async()=>({exact_alarm:'granted'}),
            requestExactAlarmPermission:async()=>({exact_alarm:'granted'}),
            pending:async()=>({notifications:[]}),
            replaceAgenda:async()=>{}
          },
          alarms:{replaceAgenda:async()=>{},status:async()=>({pending:0,fullScreen:true}),completions:async()=>({actions:[]}),acknowledge:async()=>{}},
          quiet:{status:async()=>({granted:true}),reconcile:async()=>{},openSettings:async()=>{}},
          background:{status:async()=>({enabled:false,notificationChannelEnabled:true}),snapshot:async()=>{},publish:async()=>{}}
        };
      }
    });
    await page.goto(URL,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    await page.evaluate(()=>{
      window.reconcileNativeReminders = async()=>{};
      window.reconcileNativeQuiet = ()=>{};
      window.queueNativeBackgroundSnapshot = ()=>{};
    });
    const recordsBefore = await page.evaluate(()=>JSON.stringify(load()));
    const remindersBefore = await page.evaluate(()=>nativeReminderPreferences());

    await page.evaluate(()=>{TingsNative.isNative = false;});
    const openBulk = async names=>{
      await page.locator('#app-bar-filters').click();
      await page.locator('#home-filter-sheet [data-open-bulk-edit]').click();
      for(const name of names)await page.locator('#bulk-rows .bulk-row').filter({hasText:name}).locator('input').check();
      await page.locator('#bulk-edit-continue').click();
    };
    await openBulk(['Walk']);
    assert.equal(await page.locator('[data-bulk-op="reminderStart"]').count(),0,'the PWA hides phone reminders');
    assert.equal(await page.locator('[data-bulk-op="reminderDnd"]').count(),0,'the PWA hides Do Not Disturb');
    assert.equal(await page.locator('[data-bulk-op="reminderSound"]').count(),0,'the PWA hides notification sounds');
    assert.equal(await page.locator('[data-bulk-op="planBy"]').count(),1,'plan-by stays available in the PWA');
    assert.equal(await page.locator('[data-bulk-op="conditionTrigger"]').count(),1);
    assert.equal(await page.locator('[data-bulk-op="snooze"]').count(),1);
    await page.locator('#bulk-edit-close').click();
    await page.locator('#bulk-edit-confirm-yes').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    await page.evaluate(()=>{TingsNative.isNative = true;});

    const editedRem = [];
    const setRem = async(id,op)=>{
      const select = page.locator(`[data-bulk-op="${id}"]`);
      await select.evaluate(el=>{const group = el.closest('details');if(group)group.open = true;});
      await select.selectOption(op);
      editedRem.push(id);
      return page.locator(`[data-bulk-op-row="${id}"]`);
    };
    await openBulk(['Walk','Pay bill','Standup','Errand','Quit','Someday']);
    await page.locator('#bulk-settings-search').fill('alarm');
    assert.equal(await page.locator('[data-bulk-op="reminderStart"]').count(),1,'alarm search finds reminder rows');
    assert.equal(await page.locator('[data-bulk-op="duration"]').count(),0,'alarm search hides unrelated rows');
    await page.locator('#bulk-settings-search').fill('');

    await setRem('reminderAll','notification');
    await setRem('reminderStart','alarm');
    await setRem('reminderEnd','alarm');
    await setRem('reminderDue','alarm');
    await (async()=>{
      const row = await setRem('reminderDueWhen','set');
      await row.locator('[data-bulk-due-part="days"]').selectOption('1');
      await row.locator('[data-bulk-due-part="time"]').fill('');
      await page.locator('#bulk-settings-search').fill('due-date reminder time');
      assert.equal(await row.locator('[data-bulk-due-part="time"]').inputValue(),'','re-rendering an empty time preserves the empty value');
      await row.locator('[data-bulk-due-part="time"]').fill('08:30');
      await page.locator('#bulk-settings-search').fill('');
    })();
    await setRem('reminderSecond','alarm');
    const lead = async(id,minutes)=>{
      const row = await setRem(id,'set');
      await row.locator('select[data-bulk-kind="choice"]').selectOption(String(minutes));
    };
    await lead('reminderStartLead',60);
    await lead('reminderSecondLead',30);
    await setRem('reminderTravelStart','notification');
    await setRem('reminderTravelEnd','off');
    await lead('reminderTravelLead',15);
    await setRem('reminderMissed','alarm');
    await lead('reminderMissedLead',5);
    await setRem('reminderDnd','on');
    const sound = await setRem('reminderSound','set');
    await sound.locator('[data-bulk-kind="sound"]').selectOption('calm');
    assert.deepEqual(editedRem.sort(),await page.evaluate(()=>BULK_FIELD_OPS.filter(op=>op.nativeOnly).map(op=>op.id).sort()),'every phone-reminder field exercised');

    const missed = await page.locator('[data-bulk-applies="reminderMissed"]').innerText();
    assert.match(missed,/Applies to 3 of 6/);
    assert.match(missed,/planned only if conditions fit: 1/);
    assert.match(missed,/stop items have no phone reminders: 1/);
    const due = await page.locator('[data-bulk-applies="reminderDue"]').innerText();
    assert.match(due,/Applies to 1 of 6/);
    assert.match(due,/needs a due date: 1/);

    await page.locator('#bulk-review-continue').click();
    const reviewRem = await page.locator('#bulk-review-lines').innerText();
    assert.match(reviewRem,/Every reminder → all notifications: 5 items/);
    assert.match(reviewRem,/When it starts → alarm: 5 items/);
    assert.match(reviewRem,/On the due date → alarm: 1 item/);
    assert.match(reviewRem,/1 needs a due date/);
    assert.match(reviewRem,/If it may not fit → alarm: 3 items/);
    assert.match(reviewRem,/Silence the phone → on: 5 items/);
    assert.match(reviewRem,/Notification sound → Calm: 5 items/);
    assert.match(await page.locator('#bulk-review-items').textContent(),/replaces overrides on 1 date/);
    assert.equal(await page.locator('.bulk-problem-error').count(),0);
    assert.equal(await page.locator('#bulk-review-summary').innerText(),'6 selected · 5 will change');
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>JSON.stringify(load())),recordsBefore,'reminder edits do not rewrite habit records');

    const savedRem = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(savedRem.enabled,true,'turning a reminder on enables phone reminders');
    assert.deepEqual(savedRem.items['item:walk'],{
      start:'alarm',end:'alarm',travelStart:'notification',travelEnd:'off',travelLeadMinutes:15,
      missed:'alarm',missedLeadMinutes:5,dnd:true,sound:'calm'
    },'a one-date exception is replaced by the bulk choice');
    assert.deepEqual(savedRem.items['item:meet'],{
      start:'alarm',startSecond:'alarm',end:'alarm',startLeadMinutes:60,secondStartLeadMinutes:30,dnd:true,sound:'calm'
    },'an event keeps start, end, sound, and DND reminders');
    assert.equal(savedRem.items['item:pay'].due,'alarm');
    assert.equal(savedRem.items['item:pay'].dueDaysBefore,1);
    assert.equal(savedRem.items['item:pay'].dueMinute,510);
    assert.equal(savedRem.items['item:pay'].missedLeadMinutes,5);
    assert.equal(savedRem.items['item:pay'].dnd,true);
    assert.equal(savedRem.items['item:errand'].missed,undefined,'an opportunity habit has no drop warning');
    assert.equal(savedRem.items['item:errand'].dnd,true);
    assert.equal(savedRem.items['item:errand'].start,'alarm');
    assert.equal(savedRem.items['item:someday'].due,undefined,'a task without a due date skips the deadline reminder');
    assert.equal(savedRem.items['item:someday'].start,'alarm');
    assert.equal(savedRem.items['item:quit'],undefined,'a stop item stores no phone reminder');
    assert.equal(savedRem.items['item:keep'],undefined,'an unselected item is left alone');

    await page.locator('#action-undo').click();
    const restored = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(restored.enabled,false);
    assert.deepEqual(restored.items['item:walk'],remindersBefore.items['item:walk'],'undo restores the one-date exception');
    for(const hid of ['pay','meet','errand','someday','quit','keep'])assert.equal(restored.items[`item:${hid}`],undefined,`${hid} reminder removed`);

    await openBulk(['Someday']);
    await page.locator('[data-bulk-op="dueDate"]').evaluate(el=>{const group = el.closest('details');if(group)group.open = true;});
    await page.locator('[data-bulk-op="dueDate"]').selectOption('set');
    await page.locator('input[data-bulk-field="dueDate"]').fill('2026-11-12');
    await page.locator('[data-bulk-op="reminderDue"]').evaluate(el=>{const group = el.closest('details');if(group)group.open = true;});
    await page.locator('[data-bulk-op="reminderDue"]').selectOption('alarm');
    assert.match(await page.locator('[data-bulk-applies="reminderDue"]').innerText(),/Applies to 1 of 1/);
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/On the due date → alarm: 1 item/);
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>load().find(h=>h.hid === 'someday').dueDate),Date.parse('2026-11-12T00:00:00-05:00'));
    const withDue = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(withDue.items['item:someday'].due,'alarm','a due date chosen in the same batch unlocks the deadline reminder');
    assert.equal(withDue.enabled,true);
    await page.locator('#action-undo').click();
    assert.equal(await page.evaluate(()=>load().find(h=>h.hid === 'someday').dueDate),null);
    const undoneDue = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(undoneDue.items['item:someday'],undefined);
    assert.equal(undoneDue.enabled,false,'undo turns phone reminders back off when this batch turned them on');

    await page.evaluate(()=>{
      TingsNative.notifications.permissions = async()=>({display:'denied'});
      TingsNative.notifications.requestPermissions = async()=>({display:'denied'});
    });
    await openBulk(['Walk']);
    await page.locator('[data-bulk-op="priority"]').selectOption('set');
    await page.locator('[data-bulk-field="priority"]').selectOption('0');
    await page.locator('[data-bulk-op="reminderStart"]').evaluate(el=>{const group = el.closest('details');if(group)group.open = true;});
    await page.locator('[data-bulk-op="reminderStart"]').selectOption('alarm');
    await page.locator('#bulk-review-continue').click();
    await page.locator('#bulk-apply').click();
    await page.locator('#toast.show').waitFor();
    assert.match(await page.locator('#toast-text').innerText(),/Nothing was saved/);
    assert.equal(await page.locator('#bulk-edit-sheet.open').count(),1,'a denied permission leaves the review open');
    assert.equal(await page.evaluate(()=>load().find(h=>h.hid === 'walk').priority),JSON.parse(recordsBefore).find(h=>h.hid === 'walk').priority,'the paired priority edit is not saved');
    const denied = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(denied.enabled,false);
    assert.deepEqual(denied.items['item:walk'],remindersBefore.items['item:walk']);

    await page.evaluate(()=>{
      TingsNative.notifications.permissions = ()=>new Promise(resolve=>{window.finishBulkPermission = resolve;});
    });
    await page.locator('#bulk-apply').click();
    await page.waitForFunction(()=>typeof window.finishBulkPermission === 'function');
    await page.evaluate(()=>{
      const data = load();
      data.find(h=>h.hid === 'keep').priority = 4;
      save(data);
      nativeSaveReminderPatch(nativeReminderPreferences(),'item:keep',{start:'notification'});
      window.finishBulkPermission({display:'granted'});
    });
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>load().find(h=>h.hid === 'keep').priority),4,'apply preserves a record edited during the permission prompt');
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:keep'].start),'notification','apply preserves a separate reminder added during the prompt');
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:walk'].start),'alarm');

    await page.evaluate(()=>{
      nativeSaveReminderPatch(nativeReminderPreferences(),'item:walk',{travelStart:'notification'});
      nativeSaveReminderPatch(nativeReminderPreferences(),'item:walk',{end:'alarm'},'2026-11-03');
    });
    await page.locator('#action-undo').click();
    const merged = await page.evaluate(()=>nativeReminderPreferences());
    assert.equal(merged.enabled,true,'undo keeps reminders enabled after a newer reminder edit');
    assert.deepEqual(merged.items['item:walk'],{
      start:'notification',travelStart:'notification',dates:{'2026-11-03':{start:'alarm',end:'alarm'}}
    },'undo merges reminder fields and date overrides individually');
    assert.equal(merged.items['item:keep'].start,'notification');

    await page.evaluate(()=>{
      const prefs = nativeReminderPreferences();
      prefs.enabled = false;
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
      TingsNative.notifications.permissions = async()=>({display:'granted'});
    });
    await openBulk(['Keep']);
    await setRem('reminderStart','notification');
    await page.locator('#bulk-review-continue').click();
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Enable phone reminders/);
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().enabled),true,'choosing the existing mode can turn reminders back on');
    await page.locator('#action-undo').click();
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().enabled),false);

    await page.evaluate(()=>{
      const prefs = nativeReminderPreferences();
      prefs.items['item:keep'].end = 'alarm';
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
      TingsNative.notifications.permissions = async()=>({display:'denied'});
    });
    await openBulk(['Keep']);
    await setRem('reminderStart','off');
    await page.locator('#bulk-review-continue').click();
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:keep'].start),'off','turning off one edge skips permission checks for a different alarm');
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:keep'].end),'alarm');

    await page.evaluate(()=>{
      const choices = [{id:'gentle',name:'Gentle'}];
      TingsNative.sounds = {
        status:async()=>({choices,effectiveName:'Gentle'}),
        addFile:()=>new Promise(resolve=>{window.resolveSoundPicker = ()=>{
          choices.push({id:'lib:kitchen01',name:'Kitchen'});
          resolve({choices,effectiveName:'Gentle',savedId:'lib:kitchen01'});
        };})
      };
    });
    await openBulk(['Keep']);
    const soundOnly = await setRem('reminderSound','set');
    assert.equal(await soundOnly.locator('[data-bulk-sound-pick="phone"]').count(),0,'the picker follows the platform capabilities');
    await soundOnly.locator('[data-bulk-sound-pick="file"]').click();
    await page.waitForFunction(()=>typeof window.resolveSoundPicker === 'function');
    await soundOnly.locator('[data-bulk-kind="sound"]').selectOption('gentle');
    await page.locator('#bulk-review-continue').click();
    await page.evaluate(()=>window.resolveSoundPicker());
    await page.waitForFunction(()=>bulkSoundPicker === null);
    assert.equal(await page.evaluate(()=>bulkPending.find(step=>step.id==='reminderSound').value),'gentle','a late picker result leaves the reviewed draft intact');
    assert.match(await page.locator('#bulk-review-lines').innerText(),/Notification sound → Gentle: 1 item/);
    await page.locator('#bulk-apply').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({state:'hidden'});
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:keep'].sound),'gentle','a sound change does not need a new notification permission');
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:keep'].end),'alarm');

    const rollback = await page.evaluate(()=>{
      const original = localStorage.getItem(NATIVE_REMINDERS_KEY);
      const originalSave = window.save;
      const next = nativeReminderPreferences();
      next.enabled = true;
      window.save = ()=>false;
      try{
        return !bulkSaveWithReminders(load(),next) && localStorage.getItem(NATIVE_REMINDERS_KEY) === original;
      }finally{window.save = originalSave;}
    });
    assert.equal(rollback,true,'failed item persistence restores the original reminder settings');

    assert.deepEqual(errors,[],'no page errors');
    console.log('PASS bulk edit: picker/undo/staleness, all fields/normalization, and phone reminders');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode = 1;});
