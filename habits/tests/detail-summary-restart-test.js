// A new browser process shares only its profile with the preceding session.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit,waitForAssistant} = require('./helpers/planner-test-helpers');

async function restart(browser){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tings-summary-'));
  try{
    for(const first of [true,false]){
      const context=await browser.launchPersistentContext(profile,{viewport:{width:320,height:740},serviceWorkers:'block'});
      try{
        const page=context.pages()[0];
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        if(first)await page.addInitScript(items=>{
          if(location.protocol==='about:')return;
          localStorage.setItem('tings_v2',JSON.stringify(items));
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,agendaOptimizer:false,showWeekOnHome:false}));
          for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
        },[baseHabit({hid:'walk',name:'Walk',allowedTimeStart:540,allowedTimeEnd:1020,logs:[Date.now()-86400000]}),
           baseHabit({hid:'read',name:'Read'})]);
        await page.goto(BASE);
        await waitForAssistant(page);
        await page.locator('#launch-screen').waitFor({state:'hidden'});
        for(const name of ['Read','Walk']){
          const result=await page.evaluate(async name=>{
            const card=[...document.querySelectorAll('#list .ting-name')].find(el=>el.textContent.trim()===name);
            card.click();
            const host=$('detail-summary');
            const skeleton=!!host.querySelector('.detail-summary-placeholder');
            const before=host.textContent;
            await new Promise(resolve=>afterSheetEntry('detail-sheet',resolve));
            const ready=!!host.querySelector('.detail-group') && !host.hasAttribute('aria-busy');
            const same=before===host.textContent;
            closeDetail();
            return {skeleton,ready,same};
          },name);
          const cold=first || name==='Walk';
          assert.deepEqual(result,{skeleton:cold,ready:true,same:!cold},name+' checks its own log history on restart');
        }
        if(first){
          await page.waitForFunction(()=>Storage.read(DETAIL_SUMMARY_STORAGE_KEY)?.entries.length===2);
          assert.ok(await page.evaluate(()=>logTing(0,{feedback:false})),'log Walk before closing');
        }
        // Deliver pagehide as on a normal exit. Closing the entire browser
        // context directly can kill its renderer without lifecycle events.
        await page.goto('about:blank');
        assert.deepEqual(errors,[]);
      }finally{await context.close();}
    }
    console.log('PASS saved summaries survive a '+browser.name()+' restart');
  }finally{fs.rmSync(profile,{recursive:true,force:true});}
}
restart(chromium).then(()=>restart(webkit)).catch(e=>{console.error(e);process.exit(1)});
