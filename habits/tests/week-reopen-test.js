const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { BASE, baseHabit } = require('./helpers/planner-test-helpers');

async function check(engine){
  const browser = await engine.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const items = Array.from({length:12},(_,i)=>baseHabit({
      hid:'week-'+i,name:'Item '+i,type:i<6?'task':'keepup',target:i<6?null:1,
      emoji:'📚',dueDate:i<6?Date.now()+5*86400000:null
    }));
    await page.addInitScript(data=>{
      localStorage.setItem('tings_v2',JSON.stringify(data));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,agendaOptimizer:false}));
      for(const k of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(k,'done');
    },items);
    await page.goto(BASE,{waitUntil:'networkidle'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    const firstLabel = await page.evaluate(()=>{
      const now = Date.now();
      const started = performance.now();
      Date.now = ()=>now - now%60000 + Math.floor(performance.now()-started);
      openWeekView();
      return $('week-view-label-text').textContent;
    });
    await page.waitForFunction(()=>_weekViewBoardCache?.horizon && !isSheetEntering('week-sheet'));
    assert.equal(await page.locator('#week-view-label-text').textContent(),firstLabel);
    const results = await page.evaluate(async()=>{
      const body = $('week-view-body');
      const board = body.querySelector('.wv-board');
      const grid = body.querySelector('.wv-marker-grid');
      const emptyHeight = grid.offsetHeight;
      const passes = [];
      for(let i=0;i<3;i++){
        closeSheet('week-sheet');
        await new Promise(resolve=>requestAnimationFrame(resolve));
        openWeekView();
        const line = body.querySelector('[data-wv-elastic-now]');
        const tag = body.querySelector('.wv-nowtag');
        const aligned = line && tag && Math.abs(line.getBoundingClientRect().top -
          tag.getBoundingClientRect().top - tag.offsetHeight/2)<2;
        passes.push([!$('week-sheet').classList.contains('sheet-body-pending'),board===body.querySelector('.wv-board'),aligned]);
        await new Promise(resolve=>afterSheetEntry('week-sheet',resolve));
      }
      const scroller = body.querySelector('.wv-scroller');
      scroller.scrollLeft = weekViewColumnStep(scroller)*4;
      weekViewPaintSelection();
      const visibleHeight = grid.offsetHeight;
      closeSheet('week-sheet');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      openWeekView();
      const reused = body.contains(board) && scroller.scrollLeft === 0 && grid.offsetHeight === 0
        && weekViewDaySel === dateKey(Date.now());
      await new Promise(resolve=>afterSheetEntry('week-sheet',resolve));
      closeSheet('week-sheet');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      localStorage.setItem(WEEK_VIEW_PREFS_KEY,JSON.stringify({days:1}));
      openWeekView();
      const staleLayout = body.contains(board);
      await new Promise(resolve=>afterSheetEntry('week-sheet',resolve));
      const single = body.dataset.days === '1';
      const singleBoard = body.querySelector('.wv-board');
      closeSheet('week-sheet');
      await new Promise(resolve=>requestAnimationFrame(resolve));
      const data = load();
      data[0].name = 'Edited';
      save(data);
      openWeekView();
      const stale = body.contains(singleBoard);
      await new Promise(resolve=>afterSheetEntry('week-sheet',resolve));
      return {reused,passes,emptyHeight,visibleHeight,staleLayout,single,stale,edited:body.textContent.includes('Edited')};
    });
    assert.deepEqual(errors,[]);
    assert.deepEqual(results.passes,Array.from({length:3},()=>[true,true,true]));
    assert.equal(results.emptyHeight,0);
    assert.ok(results.visibleHeight>0 && results.visibleHeight<=34);
    assert.ok(results.reused,'reopen after swiping reuses the board and resets headers to today');
    assert.ok(!results.staleLayout && results.single);
    assert.ok(!results.stale && results.edited);
    await page.evaluate(()=>{
      _weekViewPhoneDays = 7;
      renderWeekView();
    });
    const stack = page.locator('[data-wv-stack]').first();
    await stack.tap();
    assert.equal(await page.locator('#week-quick[open] .wv-quick-row').count(),6);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('#week-sheet.open').count(),1);
    for(const mode of ['list','grid']){
      await page.evaluate(mode=>weekViewSetMode(mode),mode);
      const card = page.locator('.wv-event.has-mark .wv-event-main').first();
      await card.evaluate(el=>el.scrollIntoView({block:'center'}));
      assert.ok(await card.locator('.wv-event-emoji').isVisible());
      assert.equal(await page.locator('.week-view-sheet').evaluate(el=>el.scrollTop),0);
      await card.tap();
      await page.waitForSelector('#week-quick[open] [data-quick-done]');
      await page.keyboard.press('Escape');
    }
    await stack.tap();
    await page.locator('#week-quick [data-quick-done]').first().tap();
    await page.waitForFunction(()=>load().find(h=>h.hid==='week-0').lastLog != null);
    await page.waitForFunction(()=>document.querySelector('[data-wv-stack] .wv-marker-total')?.textContent === '5');
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'Week reopens without a placeholder, aligns time and refreshes edits');
  }finally{await browser.close();}
}
check(chromium).then(()=>check(webkit)).catch(error=>{console.error(error);process.exitCode=1;});
