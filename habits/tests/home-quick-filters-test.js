const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
  const browser = await chromium.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:700},isMobile:true,hasTouch:true});
    const errors = [];
    page.on('pageerror', error=>errors.push(error.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      if(!localStorage.getItem('tings_app_settings_v2'))localStorage.setItem('tings_app_settings_v2', JSON.stringify({agendaOptimizer:false, preset:'todayFirst', topics:[]}));
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/', {waitUntil:'domcontentloaded'});
    await page.waitForFunction(()=>typeof save === 'function' && typeof renderQuickFilters === 'function');
    await page.evaluate(()=>{
      const today = dayStart(Date.now());
      const task = (name,days,extra)=>({hid:name, name, type:'task', dueDate:days == null ? null : offsetCalendarDay(today,days), eventTime:null, lastLog:null, logs:[], priority:2, topics:[], locationIds:[], pinned:false, durationMinutes:45, ...extra});
      save([
        task('Late',-1,{durationMinutes:10}), task('Now',0,{topics:['Work']}), task('Soon',3,{priority:1}),
        task('Far',20,{topics:['Work'], priority:0}), task('Idea',null)
      ]);
      render();
    });
    const names = ()=>page.evaluate(()=>{ const data = load(); return filteredVisibleIndices(data).map(i=>data[i].name).sort(); });
    const chip = label=>page.locator('.quick-filter', {hasText:label});
    const saveBtn = page.locator('#home-filter-quick-save');
    const open = async()=>{
      await page.waitForSelector('[data-open-home-filters]');
      await page.locator('[data-open-home-filters]').click();
      await page.waitForSelector('#home-filter-sheet.open');
    };
    await open();
    assert.equal(await page.locator('#calendar-filter-sheet .quick-filter').count(), 0, 'quick filters stay on the Home filter page');
    assert.equal(await saveBtn.isVisible(), false, 'nothing to save yet');
    for(const [label,want] of [['Due now',['Late','Now']],['Quick wins',['Late']],['High priority',['Far','Soon']],['Tasks next 7 days',['Late','Now','Soon']],['Undated tasks',['Idea']]]){
      await chip(label).click();
      assert.deepEqual(await names(), want, label);
      assert.equal(await page.locator('.quick-filter.on').count(), 1, `${label} is the one active chip`);
      assert.equal(await saveBtn.isVisible(), false, 'built-ins need no saving');
    }
    await chip('Undated tasks').click();
    assert.equal((await names()).length, 5, 'tapping the active chip clears it');

    await page.locator('#home-filter-groups [data-home-topic="Work"]').click();
    await page.locator('#home-filter-groups [data-home-priority="p0"]').click();
    const rev = await page.evaluate(()=>[plannerDataRevision(), homePlannerDirtyKey()]);
    await saveBtn.click();
    assert.deepEqual(await page.evaluate(()=>[plannerDataRevision(), homePlannerDirtyKey()]), rev, 'saving never invalidates the plan');
    assert.equal(await chip('Work · P0').getAttribute('aria-pressed'), 'true');
    assert.match(await saveBtn.textContent(), /Unsave/);
    if(process.env.SHOT)await page.screenshot({path:process.env.SHOT});
    const fit = await page.evaluate(()=>{ const r = document.getElementById('home-filter-quick-save').getBoundingClientRect(); return r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth; });
    assert.ok(fit, 'strip fits at 320px');

    await page.reload({waitUntil:'domcontentloaded'});
    await open();
    await chip('Work · P0').click();
    assert.deepEqual(await names(), ['Far'], 'saved filter survives a reload');

    // A missing topic hides the chip instead of matching everything.
    await page.evaluate(()=>{ clearSharedFilters(); save(load().map(h=>({...h, topics:[]}))); render(); });
    await page.waitForFunction(()=>!document.querySelector('[data-quick-filter^="saved-"]'));
    await page.evaluate(()=>{ save(load().map(h=>h.name === 'Far' ? {...h, topics:['Work']} : h)); render(); });
    await chip('Work · P0').click();
    await saveBtn.click();
    assert.equal(await chip('Work · P0').count(), 0, 'unsave removes the chip');
    assert.deepEqual(await names(), ['Far'], 'unsave keeps the current results');
    assert.match(await saveBtn.textContent(), /Save/);

    await page.evaluate(()=>{
      updateSortSetting({savedFilters:Array.from({length:8},(_,i)=>({priority:'p3',duration:'medium',trait:['pinned','timed','breakable','opportunity','windowed','linked','weather','snoozed'][i]}))},{sync:false});
      renderHomeTagFilter(load());
    });
    await saveBtn.click();
    assert.equal(await page.evaluate(()=>sortSettings.savedFilters.length), 8, 'saving stops at the limit');
    await page.evaluate(()=>{ updateSortSetting({savedFilters:[null,'x',{topic:{a:1}},{when:'<b>'}]},{sync:false}); renderHomeTagFilter(load()); });
    assert.equal(await page.locator('.quick-filter').count(), 5, 'malformed saved filters are ignored');
    assert.deepEqual(errors, []);
    console.log('PASS quick filters: presets, save, reload, unsave, missing topic, limit');
  }finally{
    await browser.close();
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
