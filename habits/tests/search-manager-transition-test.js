const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit} = require('./helpers/planner-test-helpers');

async function check(engine){
  const browser = await engine.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(items=>{
      localStorage.setItem('tings_v2',JSON.stringify(items));
      const locations = Array.from({length:20},(_,i)=>({id:'place-'+i,name:'Park '+i,lat:40+i/100,lng:-74}));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({locations,minimalMode:false,agendaOptimizer:false}));
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
    },Array.from({length:10},(_,i)=>baseHabit({hid:'h-'+i,name:'Habit '+i})));
    await page.goto(BASE,{waitUntil:'networkidle'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    await page.evaluate(()=>{
      window.TingsNative={isNative:true,platform:'ios'};
      document.body.classList.add('native-ios');
      setSearchOpen(true);
      window.__tingsIosKeyboard(300);
    });
    await page.fill('#habit-search','places');
    await page.locator('.home-search-action').filter({hasText:/^Places/}).waitFor();
    const result = await page.evaluate(async()=>{
      let renders = 0;
      const orig = render;
      window.render = (...args)=>{
        if(isSheetEntering('locations-manager-sheet'))renders++;
        return orig(...args);
      };
      document.querySelector('.home-search-action').click();
      const sheet = document.querySelector('#locations-manager-sheet .manager-sheet');
      const start = sheet.getBoundingClientRect().height;
      const entering = isSheetEntering('locations-manager-sheet');
      await new Promise(requestAnimationFrame);
      window.__tingsIosKeyboard(0,300);
      await new Promise(resolve=>afterSheetEntry('locations-manager-sheet',resolve));
      window.__tingsIosKeyboardDidHide();
      window.render = orig;
      return {renders,start,end:sheet.getBoundingClientRect().height,entering};
    });
    assert.ok(result.entering);
    assert.equal(result.renders,0);
    assert.equal(result.start,result.end);
    await page.waitForFunction(()=>!_homeSearchIndexCache);
    const rows = await page.evaluate(()=>{
      const list = $('location-list');
      const original = Array.from(list.children);
      const input = $('locations-manager-search');
      for(const value of ['park','park 1','park 19','zzz','']){
        input.value = value;
        input.dispatchEvent(new Event('input',{bubbles:true}));
        if(value === 'park 19' && list.childElementCount !== 1)return false;
      }
      return original.length === 20 && original.every((row,i)=>list.children[i] === row);
    });
    assert.ok(rows,'refining and clearing preserves clean place editors');
    const refreshed = await page.evaluate(()=>{
      const row = $('location-list').firstElementChild;
      const field = row.querySelector('.location-name');
      field.value = 'Uncommitted';
      field.dispatchEvent(new Event('input',{bubbles:true}));
      searchManagerPlaces('park');
      const first = $('location-list').firstElementChild;
      return first !== row && first.querySelector('.location-name').value !== 'Uncommitted';
    });
    assert.ok(refreshed,'uncommitted editor state invalidates the row cache');
    await page.evaluate(()=>{closeLocationsManager();openSettingsSheet();});
    await page.waitForFunction(()=>!isSheetEntering('settings-sheet'));
    await page.locator('#settings-search-toggle').tap();
    await page.fill('#settings-search-input','manage places');
    await page.locator('#settings-search-results button').filter({hasText:/manage places/i}).first().tap();
    await page.waitForSelector('#locations-manager-sheet.open:not(.sheet-entering)');
    await page.evaluate(()=>closeLocationsManager());
    assert.equal(await page.inputValue('#settings-search-input'),'manage places');
    assert.ok(await page.isVisible('#settings-search-panel'));
    const nav = await page.evaluate(async()=>{
      closeSettingsSheet();
      openCalendarOverview();
      await new Promise(resolve=>afterSheetEntry('overview-sheet',resolve));
      const bar = document.querySelector('.bottom-nav');
      const before = getComputedStyle(bar).visibility;
      $('overview-close').click();
      await new Promise(requestAnimationFrame);
      const style = getComputedStyle(bar);
      return [before,style.opacity,style.visibility,style.pointerEvents];
    });
    assert.deepEqual(nav,['hidden','1','visible','none']);
    assert.deepEqual(errors,[]);
    console.log(engine.name(),'search transitions and Calendar return passed');
  }finally{await browser.close();}
}
(async()=>{for(const engine of [chromium,webkit])await check(engine);})().catch(e=>{console.error(e);process.exitCode=1;});
