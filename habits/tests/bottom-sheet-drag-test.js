// Phone bottom sheets: partial height, compositor-only motion, and a handle
// that drags them down through each sheet's own dismissal path.
const assert = require('node:assert/strict');
const { chromium, BASE, baseHabit } = require('./helpers/planner-test-helpers');

const SHEETS = ['slipped','snooze','reminder-quick','activity','day-capacity','day-logs','order-link','doing-now',
  'location-permission','background-location-disclosure','location-picker','travel-edit','block-edit','value-log','bulk-batch','bulk-edit'];

(async()=>{
  const browser = await chromium.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:700},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    const now = Date.now();
    const items = Array.from({length:16},(_,i)=>baseHabit({
      hid:`drag-${i}`,name:`Habit ${i + 1}`,type:'keepup',target:1,logs:[{ts:now - 3 * 86400000}],createdAt:now - 9 * 86400000
    }));
    await page.addInitScript(items=>{
      localStorage.setItem('tings_v2',JSON.stringify(items));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,minimalMode:false,topics:[]}));
      for(const k of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(k,'done');
    },items);
    await page.goto(BASE,{waitUntil:'networkidle'});
    await page.locator('#launch-screen').waitFor({state:'hidden',timeout:15000});

    const cdp = await page.context().newCDPSession(page);
    const touch = (type,x,y)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:type === 'touchEnd' ? [] : [{x,y}]});
    // hold: rest the finger before lifting, so distance alone decides.
    async function drag(from,dy,{steps = 10,hold = true} = {}){
      await touch('touchStart',from.x,from.y);
      for(let i = 1;i <= steps;i++)await touch('touchMove',from.x,from.y + dy * i / steps);
      if(hold)await page.waitForTimeout(120);
      await touch('touchEnd');
      // Closing follows the start of the drop by two frames.
      await page.waitForFunction(()=>!sheetDragExit);
    }
    const settled = id=>page.waitForFunction(id=>!isSheetEntering(id) && !isSheetExiting(id)
      && !getSheetInner(id).getAnimations().length,id);
    const isOpen = id=>page.evaluate(id=>$(id).classList.contains('open'),id);
    const grab = async id=>{
      const box = await page.locator(`#${id} .sheet-grab`).boundingBox();
      return {x:box.x + box.width / 2,y:box.y + 10};
    };
    const clean = id=>page.evaluate(id=>{
      const inner = getSheetInner(id),scrim = sheetScrim($(id));
      return !inner.style.transform && !inner.style.willChange && !scrim.style.opacity;
    },id);

    assert.deepEqual(await page.evaluate(()=>[...document.querySelectorAll('.bottom-sheet')].map(el=>el.id.replace(/-sheet$/,'')).sort()),
      [...SHEETS].sort(),'every partial-height sheet shares the drawer');

    // Missed list: rises over a dimmed Home without moving anything but its own layers.
    const entry = await page.evaluate(async()=>{
      openSheet('slipped-sheet');
      $('slipped-content').innerHTML = '<div style="height:1800px">rows</div>';
      const props = [...$('slipped-sheet').getAnimations({subtree:true})]
        .flatMap(a=>a.effect.getKeyframes().flatMap(k=>Object.keys(k))).filter(k=>/^[a-z]/.test(k) && !['offset','easing','composite','computedOffset'].includes(k));
      const homeMoves = document.querySelector('.pane-list').getAnimations().length;
      const entering = isSheetEntering('slipped-sheet');
      await new Promise(r=>afterSheetEntry('slipped-sheet',r));
      const r = getSheetInner('slipped-sheet').getBoundingClientRect();
      return {props:[...new Set(props)].sort(),homeMoves,entering,top:r.top,bottom:r.bottom,fullPage:document.body.classList.contains('fullpage-open')};
    });
    assert.equal(entry.entering,true,'the missed list animates in');
    assert.deepEqual(entry.props,['opacity','transform'],'entry only animates compositor properties');
    assert.equal(entry.homeMoves,0,'Home stays still behind a drawer');
    assert.ok(entry.top >= 60 && Math.abs(entry.bottom - 700) < 1 && !entry.fullPage,`missed list is a partial-height drawer (${JSON.stringify(entry)})`);
    await settled('slipped-sheet');

    // The handle and close control stay put while the list scrolls; scrolling never drags.
    const top = (await grab('slipped-sheet')).y;
    await drag({x:160,y:560},-200);
    await page.waitForTimeout(500);
    const scrolled = await page.evaluate(()=>getSheetInner('slipped-sheet').scrollTop);
    assert.ok(scrolled > 50,'the list scrolls');
    assert.equal((await grab('slipped-sheet')).y,top,'the handle stays pinned');
    const headGap = await page.evaluate(()=>{
      const g = document.querySelector('#slipped-sheet .sheet-grab').getBoundingClientRect();
      const c = $('slipped-close').getBoundingClientRect();
      return c.top - g.bottom;
    });
    assert.ok(headGap >= -1 && headGap < 40,'the close button stays below the handle');
    await drag({x:160,y:400},60);
    assert.equal(await isOpen('slipped-sheet'),true,'dragging the list scrolls it instead of closing');

    // Without their own layers every finger move repaints the dimming and Home.
    assert.deepEqual(await page.evaluate(()=>[getSheetInner('slipped-sheet'),sheetScrim($('slipped-sheet'))].map(el=>getComputedStyle(el).willChange)),
      ['transform','opacity'],'the sheet and its dimming hold their own layers while open');

    // Tracks the finger, then springs back from a short pull.
    const from = await grab('slipped-sheet');
    await touch('touchStart',from.x,from.y);
    for(let i = 1;i <= 6;i++)await touch('touchMove',from.x,from.y + i * 10);
    const mid = await page.evaluate(()=>({y:new DOMMatrix(getComputedStyle(getSheetInner('slipped-sheet')).transform).m42,scrim:Number(getComputedStyle(sheetScrim($('slipped-sheet'))).opacity)}));
    assert.ok(mid.y >= 35 && mid.y <= 60 && mid.scrim < 1 && mid.scrim > .8,`sheet and dimming follow the finger (${JSON.stringify(mid)})`);
    await page.waitForTimeout(120);
    await touch('touchEnd');
    await settled('slipped-sheet');
    await page.waitForFunction(()=>!getSheetInner('slipped-sheet').style.willChange);
    assert.ok(await isOpen('slipped-sheet') && await clean('slipped-sheet'),'a short pull springs back');

    // Past the threshold it drops from where it was released.
    await page.evaluate(()=>{
      window._drops = [];
      const run = Element.prototype.animate;
      Element.prototype.animate = function(frames,opts){
        if(this.matches('.sheet')){ window._drops.push(frames[0].transform); window._openAtDrop = $('slipped-sheet').classList.contains('open'); }
        return run.call(this,frames,opts);
      };
    });
    await drag(await grab('slipped-sheet'),220);
    assert.equal(await isOpen('slipped-sheet'),false,'a long pull dismisses');
    const dropFrom = await page.evaluate(()=>parseFloat(window._drops.at(-1).split(',')[1]));
    assert.ok(dropFrom > 190,`the drop continues from the finger (${dropFrom}px)`);
    assert.deepEqual(await page.evaluate(()=>[window._drops.length,window._openAtDrop]),[1,true],'one motion starts before the closing work and carries through it');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('sheet-leaving')),true,'hidden pages stay asleep during the drop');
    await settled('slipped-sheet');
    assert.ok(await clean('slipped-sheet'),'nothing is left on the closed sheet');
    assert.equal(await page.evaluate(()=>document.body.classList.contains('sheet-leaving')),false,'they wake once it is gone');
    await page.waitForFunction(()=>!appBackHistoryCleaning && !browserOpenPages().length);

    // A quick flick is enough, and the header drags too.
    await page.evaluate(()=>openDayLogsAfterCalendarGesture(todayIso()));
    await page.waitForSelector('#day-logs-sheet.open');
    await settled('day-logs-sheet');
    const title = await page.locator('#day-logs-title').boundingBox();
    await drag({x:title.x + 20,y:title.y + 8},70,{steps:3,hold:false});
    assert.equal(await isOpen('day-logs-sheet'),false,'a flick on the header dismisses the day sheet');
    assert.equal(await page.evaluate(()=>dayLogsKey),null,'the day sheet runs its own cleanup');
    await settled('day-logs-sheet');

    // Header buttons keep their taps.
    await page.evaluate(()=>openDayLogsAfterCalendarGesture(todayIso()));
    await page.waitForSelector('#day-logs-sheet.open');
    await settled('day-logs-sheet');
    await page.locator('#day-logs-close').tap();
    await page.waitForFunction(()=>!$('day-logs-sheet').classList.contains('open'));

    // Every drawer fits, shows its handle and leaves by dragging it.
    for(const name of SHEETS){
      const id = `${name}-sheet`;
      await page.waitForFunction(()=>!appBackHistoryCleaning && !document.querySelector('.sheet-wrap.open'));
      await page.evaluate(({id})=>{ $(id).inert = false; openSheet(id); },{id});
      await settled(id);
      const fit = await page.evaluate(id=>{
        const s = getSheetInner(id).getBoundingClientRect(),g = $(id).querySelector('.sheet-grab').getBoundingClientRect();
        const x = g.x + g.width / 2,y = g.y + 11;
        return {top:s.top,handle:g.top - s.top,height:g.height,hit:document.elementFromPoint(x,y)?.className};
      },id);
      assert.ok(fit.top >= 0 && Math.abs(fit.handle) < 1 && fit.height === 28 && fit.hit === 'sheet-grab',`${id} handle ${JSON.stringify(fit)}`);
      await drag(await grab(id),240);
      assert.equal(await isOpen(id),false,`${id} drags closed`);
      await settled(id);
      assert.ok(await clean(id),`${id} leaves no drag styles`);
    }

    // Unsaved bulk work asks first, so the sheet returns instead of vanishing.
    await page.evaluate(()=>{ openBulkEditPicker(true); bulkSelected.add('drag-0'); });
    await settled('bulk-edit-sheet');
    await drag(await grab('bulk-edit-sheet'),240);
    await settled('bulk-edit-sheet');
    assert.ok(await isOpen('bulk-edit-sheet') && await page.locator('#bulk-edit-confirm').isVisible(),'unsaved bulk edits are confirmed first');

    // Tablet and desktop keep their dialogs: no handle, no drag.
    await page.evaluate(()=>{ bulkSelected.clear(); closeBulkEditSheet(); });
    await page.setViewportSize({width:1280,height:900});
    await page.waitForFunction(()=>paneTierActive());
    await page.evaluate(()=>openSheet('slipped-sheet'));
    assert.equal(await page.locator('#slipped-sheet .sheet-grab').isVisible(),false,'no handle on wide layouts');
    assert.deepEqual(errors,[]);
    console.log('PASS bottom sheets: partial height, compositor-only motion, drag, flick, spring back, cleanup');
  }finally{ await browser.close(); }
})().catch(e=>{ console.error(e); process.exit(1); });
