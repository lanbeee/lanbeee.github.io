// Opportunity / conditional items UI + condition controls (place toggles, weather
// rules/units/inheritance, minimal/regular/desktop modes, assistant & native hooks).
const assert = require('node:assert/strict');
const {chromium,BASE,baseHabit,waitForAssistant} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',reducedMotion:'reduce'});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(String(e)));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false,minimalMode:false}));
    });
    await page.goto(BASE,{waitUntil:'load'});
    await page.waitForSelector('#open-add');

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Opportunity item creation, detail editing, assistant, active session,
    //         native reminders, minimal/desktop, narrow overflow, and location trigger
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(()=>{
      save([]);
      saveSortSettings({...loadSortSettings(),agendaOptimizer:false,minimalMode:true,weatherProfiles:[{id:'dry',name:'Dry',rules:[{metric:'precipitation_probability',max:30,min:null,hard:true,relative:'none'}]}]});
      sortSettings = loadSortSettings();
      document.body.classList.add('minimal-mode');
      applyAddMinimalMode();
      render();
    });
    await page.locator('#open-add').click();
    await page.locator('#ting-message').fill('Optional walk');
    assert.equal(await page.locator('[data-add-repeat="opportunity"]').isVisible(),false,'minimal add hides when conditions fit');
    await page.locator('#do-cancel').click();
    await page.evaluate(()=>setMinimalMode(false));
    await page.locator('#open-add').click();
    await page.locator('#ting-message').fill('Optional walk');
    await page.locator('[data-add-repeat="opportunity"]').click();
    assert(await page.locator('#ting-weather-profile').isVisible(),'weather control available in regular mode');
    assert(await page.locator('#ting-tag-chips .tag-row-places').isVisible(),'place controls available');
    assert(!await page.locator('#ting-times').isVisible(),'maximum gap has no repetition count');
    await page.locator('#ting-days').fill('7');
    assert(await page.locator('#do-save').isDisabled(),'a condition is required before saving');
    await page.locator('#ting-weather-profile').selectOption('dry');
    await page.waitForFunction(()=>!document.getElementById('do-save').disabled);
    assert(await page.locator('#add-conditions').isVisible(),'conditions are primary fields');
    assert(await page.locator('#ting-weather-city').isVisible(),'missing forecast city has an actionable setup control');
    const weatherOrder = await page.evaluate(()=>({rules:document.querySelector('.add-conditions .add-weather-options').getBoundingClientRect().top,places:$('add-places-label').getBoundingClientRect().top}));
    assert(weatherOrder.rules<weatherOrder.places,'weather trigger puts its rules before ordinary places');
    assert(!await page.locator('#add-more-options').isVisible(),'optional settings stay folded');
    const order = await page.evaluate(()=>({conditions:$('add-conditions').getBoundingClientRect().top,duration:$('add-minimal-effort').getBoundingClientRect().top}));
    assert(order.conditions<order.duration,'repeat limit, conditions, then duration');
    await page.locator('#type-seg [data-v="task"]').click();
    assert(!await page.locator('#add-conditions').isVisible(),'task form contains no conditional setup');
    assert.equal(await page.locator('#ting-weather-profile').inputValue(),'dry','explicit weather choice carries to task');
    await page.locator('#type-seg [data-v="event"]').click();
    assert(!await page.locator('#add-sheet').evaluate(el=>el.classList.contains('opportunity-mode')),'switching from conditional habit to event clears opportunity mode');
    await page.locator('#type-seg [data-v="keepup"]').click();
    assert(await page.locator('#add-conditions').isVisible(),'habit draft restores conditional layout');
    assert.equal(await page.locator('#ting-weather-profile').inputValue(),'dry','habit weather choice survives type switching');
    await page.locator('[data-add-rhythm="1,7"]').click();
    assert(!await page.locator('#add-conditions').isVisible(),'regular rhythm puts optional fields back in more options');
    await page.locator('[data-add-repeat="opportunity"]').click();
    assert.equal(await page.locator('#ting-weather-profile').inputValue(),'dry');
    assert((await page.evaluate(()=>readAddRecord())).repeatMode==='opportunity');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.evaluate(()=>document.querySelector('.add-content').scrollTop=0);
      await page.screenshot({path:'test-results/opportunity-add-mobile.png',fullPage:false,animations:'disabled'});
    }
    await page.setViewportSize({width:320,height:568});
    assert(!await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),'small phone has no horizontal overflow');
    await page.setViewportSize({width:390,height:844});
    await page.locator('#do-save').click();
    assert.equal(await page.evaluate(()=>load()[0].repeatMode),'opportunity');
    assert.equal(await page.evaluate(()=>detailCurrentNav()),'summary','newly added conditional habit opens on Summary');
    await page.locator('.detail-page-tab[aria-label="conditions"]').click();
    assert.equal(await page.locator('#detail-repeat-mode').inputValue(),'opportunity');
    await page.evaluate(()=>{$('detail-weather-disclosure').open=true;});
    assert(await page.locator('#detail-weather-profile').isVisible(),'weather remains editable in detail');
    assert(!await page.locator('#detail-times').isVisible());
    assert(!await page.locator('#detail-flexibility-disclosure').isVisible(),'no early/late deadlines for optional items');
    assert(!/overdue|missed/i.test(await page.locator('#detail-sub').textContent()));
    assert(await page.locator('[data-detail-repeat]').isVisible(),'conditional mode is a frequency button');
    assert(await page.locator('#detail-place-chips').isVisible(),'places are primary condition controls');
    const scheduleOrder = await page.evaluate(()=>({limit:$('detail-slider-row').getBoundingClientRect().top,conditions:$('detail-conditions').getBoundingClientRect().top,page:$('detail-conditions').closest('.detail-page')?.dataset.detailNav}));
    assert(scheduleOrder.limit<scheduleOrder.conditions && scheduleOrder.page==='schedule','repeat limit and condition trigger share conditions tab');
    await page.locator('.detail-page-tab[aria-label="days & hours"]').click();
    assert(await page.locator('#detail-availability-disclosure').isVisible(),'days and hours stay on their own tab');
    assert.equal(await page.locator('.detail-page-tab[aria-label="weather"]').count(),0,'conditional item does not keep empty Weather tab');
    await page.locator('.detail-page-tab[aria-label="conditions"]').click();
    await page.locator('[data-detail-rhythm="3,7"]').click();
    assert(await page.evaluate(()=>currentDetailTune().repeatMode==='routine'));
    assert(!await page.locator('#detail-conditions').isVisible(),'routine mode restores folded condition fields');
    assert.equal(await page.locator('#detail-weather-profile').inputValue(),'dry','weather survives switching modes');
    await page.locator('[data-detail-repeat]').click();
    assert(await page.locator('#detail-weather-profile').isVisible(),'switching to conditional mode reveals weather');
    assert.equal(await page.locator('#detail-times').inputValue(),'1','conditional mode resets frequency to 1');
    await page.locator('#detail-weather-profile').selectOption('__none__');
    assert(await page.locator('#detail-save').isDisabled(),'conditional edits require a trigger');
    assert(await page.locator('#detail-condition-hint').isVisible(),'missing condition explains disabled save');
    await page.evaluate(()=>restoreDetailTune());
    assert.equal(await page.locator('#detail-repeat-mode').inputValue(),'opportunity','cancel restores repeat mode');
    await page.locator('#detail-days').fill('14');await page.locator('#detail-days').blur();
    await page.locator('#detail-save').click();
    assert.equal(await page.evaluate(()=>load()[0].target),14,'edited maximum gap saved');
    await page.evaluate(()=>openDetail(0));
    assert(!/streak|needs care|overdue/.test(await page.locator('#detail-stats').textContent()),'optional history carries no cadence failures');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/opportunity-detail-mobile.png',fullPage:false,animations:'disabled'});
    }
    await waitForAssistant(page);
    const assistant = await page.evaluate(()=>{
      const h = load()[0], draft = assistantHabitToDraft(h,0,sortSettings,load());
      const saved = assistantDraftToHabit({...draft,durationMinutes:45},sortSettings,Date.now(),load());
      return {mode:saved.repeatMode,gap:saved.target,frequency:assistantFrequencyFacts(h).frequency,due:assistantHabitOverdueFacts(h),schema:ASSISTANT_DRAFT_ITEM_PROPERTIES.repeatMode};
    });
    assert.equal(assistant.mode,'opportunity','assistant edits retain optional mode');
    assert.equal(assistant.gap,14);
    assert.equal(assistant.due.overdueDays,0);
    assert.equal(assistant.due.dueInDays,null);
    assert(/at most/.test(assistant.frequency));
    assert(assistant.schema);

    const active = await page.evaluate(()=>{
      const h = load()[0], RealDate = Date;
      const now = new RealDate().setHours(12,0,0,0);
      function FrozenDate(...args){return args.length ? new RealDate(...args) : new RealDate(now);}
      FrozenDate.now = ()=>now;FrozenDate.parse = RealDate.parse;FrozenDate.UTC = RealDate.UTC;
      FrozenDate.prototype = RealDate.prototype;Object.setPrototypeOf(FrozenDate,RealDate);
      globalThis.Date = FrozenDate;
      setDoingNow(h.hid,now,dayStart(now),{sessionMinutes:15});
      try{
        const settings = {...loadSortSettings(),blockedTimes:[],_weatherContext:null};
        const week = buildWeekAgenda([h],settings,1);
        return week.days[0].timeline.some(row=>row.kind==='fill' && row.i===0);
      }finally{clearDoingNow(h.hid);globalThis.Date = RealDate;}
    });
    assert(active,'a session explicitly started now stays in agenda when weather becomes unknown');

    const native = await page.evaluate(()=>{
      const h = load()[0], now = Date.now(), base = dayStart(now);
      const settings = {...loadSortSettings(),blockedTimes:[]};
      const row = {kind:'fill',i:0,h,start:now+60000,end:now+31*60000,locationId:null,hard:false};
      const week = {days:[{dayBase:base,dayKey:dateKey(base),timeline:[row]}]};
      const prefs = {version:3,enabled:true,items:{[`item:${h.hid}`]:{start:'notification',missed:'alarm'}}};
      const events = nativeReminderEvents(week,[h],settings,prefs,now);
      const controls = nativeItemReminderControls(`item:${h.hid}`,h.name,{hideMissed:true});
      return {edges:events.map(event=>event.reminderEdge),dropControl:!!controls.querySelector('[data-reminder-edge="missed"]')};
    });
    assert(native.edges.includes('start'),'optional agenda rows retain ordinary phone reminders');
    assert(!native.edges.includes('missed'),'optional rows carry no missed alarm');
    assert.equal(native.dropControl,false,'optional items hide inapplicable drop alarm control');

    await page.setViewportSize({width:1280,height:900});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());await page.evaluate(()=>openDetail(0));
    await page.evaluate(()=>{setMinimalMode(true);showDetailMinimalTab('settings');});
    assert.equal(await page.locator('[data-detail-repeat]').isVisible(),false,'minimal detail hides when conditions fit');
    assert(await page.locator('#detail-weather-profile').isVisible(),'saved conditional habit shows weather in minimal detail');
    assert(await page.locator('#detail-place-chips').isVisible(),'saved conditional habit shows places in minimal detail');
    await page.evaluate(()=>{setMinimalMode(false);scrollDetailToNav('schedule');});
    assert(await page.locator('[data-detail-repeat]').isVisible(),'mode reachable on desktop');
    assert(await page.locator('#detail-weather-profile').isVisible(),'saved conditional weather open in regular mode');

    for(const width of [320,240]){
      await page.setViewportSize({width,height:844});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.evaluate(()=>{openDetail(0);document.documentElement.style.setProperty('--font-scale','2');scrollDetailToNav('schedule','instant');});
      const clipped = await page.evaluate(()=>{
        const panel = $('detail-conditions'), rect = panel.getBoundingClientRect();
        return [...panel.querySelectorAll('button,select')].filter(el=>el.getClientRects().length).some(el=>{
          const r = el.getBoundingClientRect();
          const row = el.closest('.tag-row');
          if(row && getComputedStyle(row).overflowX==='auto'){
            const viewport = row.getBoundingClientRect();
            return viewport.left<rect.left-1 || viewport.right>rect.right+1 || r.width>row.clientWidth+1;
          }
          return r.left<rect.left-1 || r.right>rect.right+1;
        });
      });
      assert(!clipped,`rounded condition controls fit a ${width}px pane with enlarged text`);
      await page.locator('#detail-conditions .location-chip-add').click({trial:true});
    }
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await page.evaluate(()=>{document.documentElement.style.removeProperty('--font-scale');scrollDetailToNav('schedule');});
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/opportunity-schedule-mobile.png',animations:'disabled'});
    }

    await page.evaluate(()=>{
      sortSettings.locations = [{id:'park',name:'Park',lat:40,lng:-74,radiusM:200}];
      saveSortSettings(sortSettings);
      renderTagChips('detail-place-chips',[],['park'],null,{},false);
    });
    await page.locator('#detail-condition-trigger').selectOption('location');
    assert(await page.locator('#detail-condition-radius-row').isVisible(),'location trigger exposes proximity');
    assert(!await page.locator('#detail-place-chips [data-anywhere]').isVisible(),'location trigger requires a named place');
    await page.locator('#detail-conditions .detail-schedule-places').scrollIntoViewIfNeeded();
    const locationOrder = await page.evaluate(()=>({places:document.querySelector('#detail-conditions .detail-schedule-places').getBoundingClientRect().top,weather:$('detail-weather-disclosure').getBoundingClientRect().top}));
    assert(locationOrder.places<locationOrder.weather,'location trigger puts places before ordinary weather guidance');
    await page.locator('#detail-condition-radius').fill('750');
    await page.locator('#detail-weather-profile').selectOption('__none__');
    assert(!await page.locator('#detail-save').isDisabled(),'location trigger works without weather rules');
    await page.locator('#detail-save').click();
    assert.deepEqual(await page.evaluate(()=>({trigger:load()[0].conditionTrigger,radius:load()[0].conditionRadiusM})),{trigger:'location',radius:750});
    assert.equal(await page.evaluate(()=>cardCue(load()[0])),'Waiting to be near a place');
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('schedule');});
    assert.equal(await page.locator('#detail-condition-radius').inputValue(),'750','radius survives reopening');
    await page.locator('#detail-condition-trigger').selectOption('weather');
    assert(!await page.locator('#detail-condition-radius-row').isVisible(),'weather trigger hides radius');
    assert(await page.locator('#detail-save').isDisabled(),'selected place cannot substitute for weather rules');
    await page.evaluate(()=>restoreDetailTune());
    assert.equal(await page.locator('#detail-condition-trigger').inputValue(),'location','cancel restores trigger');
    assert.equal(await page.locator('#detail-condition-radius').inputValue(),'750','cancel restores radius');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.evaluate(()=>scrollDetailToNav('schedule'));
      await page.screenshot({path:'test-results/opportunity-radius-mobile.png',animations:'disabled'});
    }
    await page.evaluate(()=>closeDetail());

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Condition controls — place toggles, weather explanations, units, inheritance
    // ════════════════════════════════════════════════════════════════════════
    await context.clock.setFixedTime(new Date('2026-10-14T09:00:00-04:00'));
    await page.evaluate(()=>{
      save([]);
      saveSortSettings({...loadSortSettings(),agendaOptimizer:false,minimalMode:false,themeMode:'light',
        locations:[{id:'park',name:'Park',lat:40,lng:-74},{id:'home',name:'Home',lat:40,lng:-74}],
        weatherTempUnit:'f',weatherProfiles:[
          {id:'dry',name:'Dry',rules:[{metric:'precipitation_probability',max:30}]},
          {id:'warm',name:'Warm',rules:[{metric:'temperature_2m',min:20,max:30}]},
          {id:'empty',name:'Empty',rules:[]}
        ]});
      sortSettings = loadSortSettings();
      applyAppearanceSettings();
      render();
    });

    for(const width of [390,1280]){
      await page.setViewportSize({width,height:900});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.waitForFunction(count=>document.body.dataset.paneCount===count,width>=1200 ? '3' : '1');
      for(const minimal of [false,true]){
        await page.evaluate(minimal=>setMinimalMode(minimal),minimal);
        await page.locator(width >= 1280 ? '#bar-open-add' : '#open-add').click();
        await page.locator('#type-seg [data-v="keepup"]').click();
        if(minimal){
          assert.equal(await page.locator('[data-add-repeat="opportunity"]').isVisible(),false,'minimal add hides when conditions fit');
          await page.locator('#do-cancel').click();
        }else{
          await page.locator('[data-add-repeat="opportunity"]').click();
          await page.locator('#ting-message').fill('A walk');
          const park = page.locator('#ting-tag-chips [data-location-id="park"]');
          const anywhere = page.locator('#ting-tag-chips [data-anywhere]');
          assert.equal(await anywhere.innerText(),'anywhere');
          assert(await page.locator('#do-save').isDisabled(),'weather trigger needs weather rules');
          await page.locator('#ting-condition-trigger').selectOption('location');
          assert(!await anywhere.isVisible(),'location trigger requires a named place');
          await park.click();
          assert.equal(await park.getAttribute('aria-pressed'),'true');
          assert.equal(await anywhere.getAttribute('aria-pressed'),'false','named place excludes unrestricted placement');
          assert.deepEqual(await page.evaluate(()=>readAddRecord().locationPrefs),{});
          assert(await page.locator('#do-save').isEnabled(),'selected place activates location trigger');
          await park.click();
          assert.equal(await park.getAttribute('aria-pressed'),'false','second tap removes without changing preference');
          assert.equal(await anywhere.getAttribute('aria-pressed'),'true');
          assert(await page.locator('#do-save').isDisabled(),'removed place deactivates location trigger');
          await page.locator('#ting-weather-profile').selectOption('dry');
          assert(await page.locator('#do-save').isDisabled(),'weather guidance does not activate location trigger');
          await page.locator('#ting-condition-trigger').selectOption('weather');
          await page.waitForFunction(()=>!$('do-save').disabled);
          assert.match(await page.locator('#ting-weather-guidance-hint').innerText(),/at most 30 %/);
          await park.click();
          await page.locator('#ting-tag-chips [data-location-id="home"]').click();
          assert.equal((await page.evaluate(()=>readAddRecord())).locationIds.length,2,'multiple place selection');
          const anywhereBefore = await page.evaluate(()=>readAddRecord().anywhereAllowed);
          await anywhere.click();
          const weatherPlaces = await page.evaluate(()=>readAddRecord());
          assert.equal(weatherPlaces.anywhereAllowed,!anywhereBefore,'weather trigger keeps ordinary anywhere toggle');
          assert.equal(weatherPlaces.locationIds.length,2,'anywhere does not erase ordinary place preferences');
          await page.locator('#ting-weather-profile').selectOption('warm');
          assert.match(await page.locator('#ting-weather-guidance-hint').innerText(),/68 °F to 86 °F/,'bound summary follows display units');
          await page.locator('#ting-weather-profile').selectOption('empty');
          await page.waitForFunction(()=>$('do-save').disabled);
          assert.match(await page.locator('#ting-weather-guidance-hint').innerText(),/Add a weather limit/);
          await page.locator('#do-cancel').click();
        }

        const item = baseHabit({hid:'conditional',name:'Optional walk',repeatMode:'opportunity',locationIds:['park'],anywhereAllowed:false,locationPrefs:{park:'high'}});
        await page.evaluate(item=>{save([item]);openDetail(0);scrollDetailToNav('schedule');},item);
        const detailPark = page.locator('#detail-place-chips [data-location-id="park"]');
        assert.equal(await detailPark.innerText(),'Park','conditional places do not show ranking symbols');
        assert.deepEqual(await page.evaluate(()=>currentDetailTune().locationPrefs),{park:'high'},'opening preserves saved rankings');
        if(minimal){
          assert.equal(await page.locator('[data-detail-repeat]').isVisible(),false,'minimal detail hides when conditions fit');
        }else{
          await page.locator('[data-detail-rhythm="1,7"]').click();
          assert.match(await detailPark.textContent(),/high preference/,'regular mode still exposes saved ranking');
          await page.locator('[data-detail-repeat]').click();
          assert.equal(await detailPark.innerText(),'Park');
        }
        await detailPark.click();
        assert.equal(await detailPark.getAttribute('aria-pressed'),'false');
        assert(await page.locator('#detail-save').isDisabled());
        await page.locator('#detail-weather-profile').selectOption('dry');
        assert(await page.locator('#detail-save').isDisabled(),'weather guidance cannot replace a location trigger');
        await detailPark.click();
        await page.locator('#detail-weather-profile').selectOption('__none__');
        assert(await page.locator('#detail-save').isEnabled(),'location trigger works with any weather');
        assert(!await page.locator('#detail-weather-guidance-hint').isVisible(),'unused guidance needs no explanation');
        await page.locator('#detail-save').click();
        const saved = await page.evaluate(()=>load()[0]);
        assert.equal(saved.conditionTrigger,'location');
        assert.equal(saved.anywhereAllowed,false);
        assert.deepEqual(saved.locationIds,['park']);
        assert.deepEqual(saved.locationPrefs,{});
        assert.equal(saved.weatherProfileMode,'none');
        await page.evaluate(()=>closeDetail());
      }
    }

    await page.evaluate(()=>{
      updateSortSetting({locations:locationOptions().map(loc=>({...loc,weatherProfileId:loc.id==='park'?'dry':null}))});
      openDetail(0);scrollDetailToNav('schedule');
    });
    await page.locator('#detail-place-chips [data-location-id="home"]').click();
    await page.locator('#detail-condition-trigger').selectOption('weather');
    await page.locator('#detail-weather-profile').selectOption('');
    assert.match(await page.locator('#detail-weather-profile option[value=""]').innerText(),/each place’s weather rules/);
    assert.match(await page.locator('#detail-weather-guidance-hint').innerText(),/Park · Dry/);
    await page.setViewportSize({width:320,height:844});
    await page.waitForFunction(()=>document.body.dataset.paneCount==='1');
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('schedule');hideToast();});
    await page.locator('#detail-weather-profile').selectOption('dry');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/condition-controls-schedule.png',animations:'disabled'});
    }
    await page.evaluate(()=>{closeDetail();updateSortSetting({locations:[]});setMinimalMode(true);});
    await page.locator('#open-add').click();
    await page.locator('#type-seg [data-v="keepup"]').click();
    assert.equal(await page.locator('[data-add-repeat="opportunity"]').isVisible(),false,'minimal add hides when conditions fit before places exist');
    await page.evaluate(()=>setMinimalMode(false));
    await page.locator('[data-add-repeat="opportunity"]').click();
    assert(await page.locator('#ting-tag-chips [data-anywhere]').isVisible(),'weather-triggered habit can happen anywhere');
    await page.locator('#ting-weather-profile').selectOption('dry');
    assert(await page.locator('#ting-weather-city').isVisible(),'weather-only condition offers city setup');
    await page.locator('#ting-message').fill('Walk on a dry day');
    await page.locator('#ting-message').blur();
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.evaluate(()=>{document.querySelector('.add-content').scrollTop=0;hideToast();});
      await page.screenshot({path:'test-results/condition-controls-add.png',animations:'disabled'});
    }
    await page.locator('#do-cancel').click();
    assert.deepEqual(errors,[]);
    console.log('PASS opportunity & condition controls: create/edit, place toggles, weather rules/units/inheritance, minimal & desktop');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
