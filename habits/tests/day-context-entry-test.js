// Expensive page renders must stay off the tap and the full phone slide.
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE} = require('./helpers/planner-test-helpers');

(async()=>{
  for(const engine of [chromium,webkit]){
    const browser = await engine.launch();
    try{
      const page = await browser.newPage({viewport:{width:320,height:700},serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.addInitScript(()=>{
        for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
      });
      await page.goto(BASE);
      await page.locator('#launch-screen').waitFor({state:'hidden'});
      for(const name of ['free-time','weather-context','slipped','overview','week','presence-picker',
                         'busy-manager','locations-manager','weather-manager']){
        const result = await page.evaluate(async name=>{
          const [open,work] = {
            'free-time':[()=>openFreeTimeForDay(todayIso()),'freeTimeDayForKey'],
            'weather-context':[()=>showWeatherContextPage(dayStart(Date.now())),'weatherContextSheetModel'],
            slipped:[()=>openSlippedSheet(null,'today'),'fillSlippedSheet'],
            overview:[()=>openCalendarOverview({range:'month'}),'renderOverviewFilters'],
            week:[openWeekView,'renderWeekView'],
            'presence-picker':[openPresencePicker,'renderPresencePickerBody'],
            'busy-manager':[openBusyManager,'renderBlockedTimeControls'],
            'locations-manager':[openLocationsManager,'renderLocationControls'],
            'weather-manager':[openWeatherManager,'renderWeatherControls']
          }[name];
          const id = name+'-sheet';
          const content = $(name+'-content') || $(id);
          const original = window[work];
          const calls = [];
          window[work] = (...args)=>{
            calls.push(isSheetEntering(id));
            return original(...args);
          };
          try{
            open();
            closeSheet(id);
            open();
            const left = ()=>getSheetInner(id).getBoundingClientRect().left;
            const start = left();
            await new Promise(requestAnimationFrame);
            const until = performance.now()+250;
            while(performance.now()<until){}
            await new Promise(requestAnimationFrame);
            const held = left();
            const pending = content.hasAttribute('aria-busy') && !calls.length;
            const positions = [];
            const done = new Promise(resolve=>afterSheetEntry(id,resolve));
            while(isSheetEntering(id) && positions.length<90){
              await new Promise(requestAnimationFrame);
              positions.push(left());
            }
            await done;
            const end = left();
            const ready = !content.hasAttribute('aria-busy') && content.scrollWidth<=content.clientWidth+1;
            closeSheet(id);
            return {calls,start,held,positions,end,pending,ready};
          }finally{window[work] = original;}
        },name);
        assert.ok(result.start>0 && result.held>=result.start-1 && result.pending,JSON.stringify(result));
        assert.ok(result.positions.some(x=>x>1 && x<result.start-1) && result.end===0,JSON.stringify(result));
        assert.deepEqual(result.calls,[false],name+' renders once after the surviving slide');
        assert.ok(result.ready,name+' settles at 320px');
        console.log(engine.name(),name,'passed');
      }
      // Seek each phone page's actual animation, independently of host frame rate.
      const samples = await page.evaluate(()=>Array.from(document.querySelectorAll('.sheet-wrap'))
        .filter(wrap=>isFullPageSheet(wrap.id) || wrap.id==='add-sheet')
        .map(wrap=>{
          const id = wrap.id;
          openSheet(id);
          const inner = getSheetInner(id);
          const motion = sheetEnterMotions.get(wrap);
          const vertical = typeof isModalRiseSheet === 'function' && isModalRiseSheet(id);
          const initial = vertical ? inner.getBoundingClientRect().top : inner.getBoundingClientRect().left;
          const opacity = getComputedStyle(inner).opacity;
          motion.currentTime = 1000/30;
          const next = vertical ? inner.getBoundingClientRect().top : inner.getBoundingClientRect().left;
          const span = vertical ? inner.offsetHeight : inner.offsetWidth;
          const step = (initial - next) / span;
          closeSheet(id);
          return {id,opacity,step};
        }));
      for(const {id,opacity,step} of samples){
        assert.equal(opacity,'1',id+' is visible from the first frame');
        assert.ok(step>0 && step<0.35,id+' first step as a fraction of screen span: '+step);
      }
      console.log(engine.name(),samples.length,'phone page slides passed');
      assert.deepEqual(errors,[]);
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
