// App Back handling, edge-swipe gestures, and real browser history Back/Forward
// restoration across Chromium and targeted iPhone WebKit edge-ownership checks.
const assert = require('node:assert/strict');
const {chromium,webkit,devices} = require('playwright');
const {baseHabit} = require('./helpers/planner-test-helpers');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  // ══════════════════════════════════════════════════════════════════════════
  // PART 1: Chromium — App Back, Edge Swipe Gestures, and Full Browser History
  // ══════════════════════════════════════════════════════════════════════════
  {
    const browser = await chromium.launch();
    try{
      const context = await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(()=>{
        localStorage.clear();
        localStorage.setItem('tings_coach_install_v2','done');
        localStorage.setItem('tings_coach_essentials_v2','done');
        localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
      });
      await page.goto(BASE,{waitUntil:'load'});
      const back = async()=>assert.equal(await page.evaluate(()=>handleAppBack()),true);
      const closed = async id=>assert.equal(await page.locator('#'+id).evaluate(el=>el.classList.contains('open')),false,id+' closed');

      await page.evaluate(h=>{save([h]);openDetail(0);},baseHabit({hid:'back-fixture',name:'Walk'}));
      await page.evaluate(()=>{syncSettingsControls();openSheet('settings-sheet');});
      await back();await closed('settings-sheet');
      assert.ok(await page.locator('#detail-sheet.open').count(),'settings returns to detail');
      await back();await closed('detail-sheet');
      assert.equal(await page.evaluate(()=>detailIdx),null,'detail state is cleaned up');

      // Unsaved detail edits take the same cancellation path as Cancel.
      await page.evaluate(()=>openDetail(0));
      await page.locator('#detail-name').click();
      await page.locator('#detail-habit-message').fill('Unsaved name');
      await back();
      assert.ok(await page.locator('#detail-sheet.open').count(),'Back cancels editing inside detail');
      assert.equal(await page.locator('#detail-habit-message').inputValue(),'Walk');
      await back();await closed('detail-sheet');
      assert.equal(await page.evaluate(()=>load()[0].name),'Walk');
      await page.evaluate(()=>openDetail(0));
      assert.equal(await page.locator('#detail-name').textContent(),'Walk');
      await page.evaluate(()=>setDetailSearchOpen(true));
      await back();
      assert.equal(await page.locator('#detail-search-panel').getAttribute('hidden'),'');
      assert.ok(await page.locator('#detail-sheet.open').count(),'Back dismisses detail search first');
      await page.evaluate(()=>{window.__tingsForceTimePicker=true;openTimePicker(document.querySelector('#detail-allowed-time-row input[type=time]'));});
      // Opening and closing an unchanged picker creates no draft to cancel.
      await page.waitForFunction(()=>_timePickerReady);
      await page.evaluate(()=>{
        const col = document.querySelector('#time-step-picker [data-col="minute"]');
        timePickerItems(col)[timePickerCenteredIndex(col)+1].click();
      });
      await back();
      assert.equal(await page.locator('#time-step-picker').evaluate(el=>el.classList.contains('open')),false);
      assert.ok(await page.locator('#detail-sheet.open').count(),'time picker dismissal leaves details open');
      await back();
      assert.ok(await page.locator('#detail-sheet.open').count(),'Back cancels time picker edit before leaving detail');
      await back();

      // Settings opened from Add returns to intact draft.
      await page.locator('#open-add').click();
      await page.locator('#ting-message').fill('Draft habit');
      await page.evaluate(()=>openAddSettings('defaults'));
      await back();await closed('settings-sheet');
      assert.ok(await page.locator('#add-sheet.open').count());
      assert.equal(await page.locator('#ting-message').inputValue(),'Draft habit');
      await back();await closed('add-sheet');
      assert.equal(await page.evaluate(()=>load().length),1,'cancel add does not save a draft');

      // Dismissal order follows visible layer, not DOM order.
      await page.evaluate(()=>{openSheet('overview-sheet');openSheet('weather-context-sheet');openSheet('weather-metric-sheet');});
      await back();await closed('weather-metric-sheet');
      assert.ok(await page.locator('#weather-context-sheet.open').count());
      await back();await closed('weather-context-sheet');
      assert.ok(await page.locator('#overview-sheet.open').count());
      await back();await closed('overview-sheet');

      // Every standard sheet uses an existing dismissal button.
      const ids = await page.evaluate(()=>[...document.querySelectorAll('.sheet-wrap')].map(el=>el.id));
      for(const id of ids){
        if(['detail-sheet','day-logs-sheet','assistant-sheet'].includes(id))continue;
        const result = await page.evaluate(id=>{
          openSheet(id);
          const button = getSheetInner(id).querySelector('[data-sheet-dismissal]');
          let clicked = false;
          const observe = ()=>{clicked = true;};
          button?.addEventListener('click',observe,{once:true});
          const handled = handleAppBack();
          button?.removeEventListener('click',observe);
          closeSheet(id);
          return {clicked,handled};
        },id);
        assert.deepEqual(result,{clicked:true,handled:true},id+' uses its existing dismissal button');
      }

      await page.setViewportSize({width:1100,height:800});
      await page.evaluate(()=>openDetail(0));
      await back();
      assert.equal(await page.evaluate(()=>getPane().dataset.activeSheet),undefined,'wide detail pane closes too');
      await page.setViewportSize({width:390,height:844});

      await page.evaluate(()=>{openSheet('overview-sheet');openSheet('weather-context-sheet');});
      await page.goBack();
      await page.waitForFunction(()=>!$('weather-context-sheet').classList.contains('open'));
      assert.ok(await page.locator('#overview-sheet.open').count(),'browser Back dismisses only top sheet');
      await page.goBack();
      await page.waitForFunction(()=>!$('overview-sheet').classList.contains('open'));
      assert.equal(new URL(page.url()).pathname,'/','browser Back stays inside app');
      await page.evaluate(()=>openSheet('about-sheet'));
      await page.locator('#about-head-close').click();
      await page.waitForFunction(()=>!appBackHistoryCleaning && !appBackHistoryArmed);
      assert.equal(await page.evaluate(()=>Boolean(history.state?.tingsSheetBack)),false,'button dismissal consumes sheet history');
      assert.equal(await page.evaluate(()=>handleAppBack()),false,'Home is the only unhandled Back');

      await page.evaluate(()=>{
        const nativeBefore = window.Capacitor;
        const stateBefore = history.state;
        window.Capacitor = {isNativePlatform:()=>true};
        openSheet('settings-sheet');
        if(history.state !== stateBefore)throw new Error('Native sheets must not create browser history');
        if(!handleAppBack() || $('settings-sheet').classList.contains('open'))throw new Error('Native Back must still close settings');
        window.Capacitor = nativeBefore;
      });

      // Edge-swipe gesture suite
      const swipeEdge = async({edge='left', target='body', distance='commit', y=300, release=true}={})=>{
        return page.evaluate(({edge, target, distance, y, release})=>{
          const el = document.querySelector(target);
          if(!el)throw new Error('missing '+target);
          const width = window.innerWidth;
          const from = edge === 'left' ? 8 : width - 8;
          const travel = distance === 'commit' ? Math.max(170, width * 0.55) : distance === 'vertical' ? 6 : 22;
          const toX = edge === 'left' ? from + travel : from - travel;
          const toY = distance === 'vertical' ? y + 160 : y;
          const fire = (type, x, yy)=>{
            const touch = new Touch({
              identifier:4, target:el, clientX:x, clientY:yy, pageX:x, pageY:yy, screenX:x, screenY:yy, radiusX:1, radiusY:1, force:0.5
            });
            el.dispatchEvent(new TouchEvent(type, {
              bubbles:true, cancelable:true, composed:true,
              touches:type === 'touchend' ? [] : [touch],
              changedTouches:[touch]
            }));
          };
          if(release === 'end')fire('touchend', toX, toY);
          else{
            fire('touchstart', from, y);
            fire('touchmove', toX, toY);
            if(release)fire('touchend', toX, toY);
          }
          const wrap = el.closest('.sheet-wrap');
          const hint = document.getElementById('edge-back-hint');
          return {
            dragging:!!wrap?.classList.contains('edge-back-dragging'),
            transform:wrap?.style.transform || '',
            hint:!!hint?.classList.contains('show')
          };
        }, {edge, target, distance, y, release});
      };
      const edgeSettled = ()=>page.waitForFunction(()=>!document.querySelector('.edge-back-dragging,.edge-back-settle,.edge-back-hold'));

      await page.evaluate(()=>openSheet('settings-sheet'));
      let mid = await swipeEdge({target:'#settings-sheet .settings-stack', distance:'short', release:false});
      assert.equal(mid.dragging, true, 'short bezel drag tracks sheet');
      assert.match(mid.transform, /^translate3d\([1-9]/, mid.transform);
      await swipeEdge({release:'end'});
      await edgeSettled();
      assert.ok(await page.locator('#settings-sheet.open').count(), 'short edge drag does not dismiss');
      assert.equal(await page.evaluate(()=>$('settings-sheet').style.transform), '');

      await swipeEdge({target:'#settings-sheet .settings-stack', distance:'vertical'});
      assert.ok(await page.locator('#settings-sheet.open').count(), 'vertical bezel drag does not dismiss');
      await swipeEdge({target:'#settings-close', edge:'right'});
      assert.ok(await page.locator('#settings-sheet.open').count(), 'control in bezel keeps its tap');

      mid = await swipeEdge({target:'#settings-sheet .settings-stack', release:false});
      assert.match(mid.transform, /^translate3d\([1-9]/, 'left edge drags page right');
      await swipeEdge({release:'end'});
      await page.waitForFunction(()=>!$('settings-sheet').classList.contains('open'));
      await edgeSettled();
      assert.equal(await page.evaluate(()=>Boolean(history.state?.tingsSheetBack)), false, 'edge dismiss consumes history entry');
      assert.equal(new URL(page.url()).pathname, '/', 'edge dismiss stays inside app');

      await page.evaluate(h=>{save([h]);openDetail(0);openSheet('settings-sheet');}, baseHabit({hid:'edge-fixture', name:'Walk'}));
      mid = await swipeEdge({edge:'right', target:'#settings-sheet .settings-stack'});
      assert.equal(mid.transform, '', 'right edge does not go Back without Forward page');
      await swipeEdge({target:'#settings-sheet .settings-stack'});
      await page.waitForFunction(()=>!$('settings-sheet').classList.contains('open') && !appBackHistoryCleaning);
      assert.ok(await page.locator('#detail-sheet.open').count(), 'left edge dismisses only top page');
      await edgeSettled();
      // What was closed stays closed: the right edge does nothing, also with a
      // page that the Forward button of a browser would still open.
      assert.ok(await page.evaluate(()=>browserNavigationIndex < browserNavigationEntries.length - 1));
      mid = await swipeEdge({edge:'right', target:'#detail-sheet .detail-page', release:false});
      assert.deepEqual([mid.hint,mid.transform], [false,''], 'right edge offers nothing');
      await swipeEdge({edge:'right', release:'end'});
      await page.waitForTimeout(300);
      assert.deepEqual(await page.evaluate(()=>browserOpenPages().map(p=>p.id)), ['detail-sheet'], 'right edge does not open Settings again');
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!$('detail-sheet').classList.contains('open') && !appBackHistoryCleaning);
      await edgeSettled();

      // A drawer came from below and leaves that way: it does not slide aside.
      await page.evaluate(()=>openSheet('day-capacity-sheet'));
      await page.waitForFunction(()=>!document.querySelector('.sheet-entering'));
      mid = await swipeEdge({target:'#day-capacity-sheet .sheet', release:false});
      assert.deepEqual([mid.hint,mid.dragging,mid.transform], [true,false,''], 'a drawer stays in place under the finger');
      await swipeEdge({release:'end'});
      assert.ok(await page.locator('#day-capacity-sheet.sheet-exiting').count(), 'the drawer drops');
      await page.waitForFunction(()=>!$('day-capacity-sheet').matches('.open,.sheet-exiting') && !appBackHistoryCleaning);
      assert.equal(await page.evaluate(()=>Boolean(history.state?.tingsSheetBack)), false, 'and takes its history entry along');

      await page.evaluate(()=>openDetail(0));
      await page.locator('#detail-name').click();
      await page.locator('#detail-habit-message').fill('Unsaved name');
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!getSheetInner('detail-sheet').classList.contains('tune-dirty'));
      assert.ok(await page.locator('#detail-sheet.open').count(),'edge back cancels editing inside detail');
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!$('detail-sheet').classList.contains('open'));
      assert.equal(await page.evaluate(()=>load()[0].name), 'Walk', 'edge back cancels unsaved edits');

      await page.evaluate(()=>{openDetail(0);setDetailSearchOpen(true);});
      mid = await swipeEdge({target:'#detail-sheet .detail-search-panel', release:false});
      assert.equal(mid.hint, true, 'in-page back shows edge hint');
      assert.equal(mid.dragging, false, 'in-page back does not drag whole sheet');
      await swipeEdge({release:'end'});
      await page.waitForFunction(()=>$('detail-search-panel').hidden);
      assert.ok(await page.locator('#detail-sheet.open').count(), 'edge back closes detail search first');
      await page.evaluate(()=>{window.__tingsForceTimePicker=true;openTimePicker(document.querySelector('#detail-allowed-time-row input[type=time]'));});
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!$('time-step-picker').classList.contains('open'));
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!getSheetInner('detail-sheet').classList.contains('tune-dirty'));
      await swipeEdge({target:'#detail-sheet .detail-page'});
      await page.waitForFunction(()=>!$('detail-sheet').classList.contains('open'));
      await edgeSettled();

      await page.evaluate(()=>document.querySelector('.bottom-nav').classList.add('search-open'));
      await swipeEdge({target:'#list'});
      await page.waitForFunction(()=>!isSearchOpen());

      await page.evaluate(()=>{
        window.__tingsNativeBefore = window.Capacitor;
        window.Capacitor = {isNativePlatform:()=>true};
        openSheet('settings-sheet');
      });
      await swipeEdge({target:'#settings-sheet .settings-stack'});
      await swipeEdge({edge:'right',target:'#settings-sheet .settings-stack'});
      assert.ok(await page.locator('#settings-sheet.open').count(), 'installed Android shell keeps system back gesture');
      await page.evaluate(()=>{handleAppBack();window.Capacitor = window.__tingsNativeBefore;});
      await page.waitForFunction(()=>!$('settings-sheet').classList.contains('open'));

      await page.evaluate(()=>{openSheet('overview-sheet');openSheet('weather-context-sheet');});
      await swipeEdge({target:'#weather-context-sheet .sheet'});
      await page.waitForFunction(()=>!$('weather-context-sheet').classList.contains('open'));
      assert.ok(await page.locator('#overview-sheet.open').count());
      await page.goBack();
      await page.waitForFunction(()=>!$('overview-sheet').classList.contains('open'));

      // Native CDP touch input
      await page.evaluate(()=>openSheet('privacy-sheet'));
      await page.locator('#privacy-sheet .about-collapse-head').first().click();
      const cdp = await context.newCDPSession(page);
      const touchDrag = async(from,to)=>{
        await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[from]});
        for(let step = 1;step <= 20;step += 1){
          const point = {x:from.x + (to.x - from.x) * step / 20,y:from.y + (to.y - from.y) * step / 20};
          await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[point]});
          await new Promise(r=>setTimeout(r,16));
        }
        await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      };
      for(const x of [24,366]){
        await page.evaluate(()=>document.querySelector('#privacy-sheet .privacy-sheet').scrollTop = 0);
        await touchDrag({x,y:420},{x,y:160});
        await page.waitForFunction(()=>document.querySelector('#privacy-sheet .privacy-sheet').scrollTop > 100);
        assert.ok(await page.locator('#privacy-sheet.open').count(), 'vertical edge scrolling leaves sheet open');
        await page.waitForTimeout(300); // Let the previous touch fling finish before resetting the scroll position.
      }
      await page.evaluate(()=>{
        document.querySelector('#privacy-sheet .privacy-sheet').scrollTop = 0;
        window.__edgeTapCount = 0;
        $('privacy-sheet').addEventListener('click',()=>{window.__edgeTapCount += 1;},{once:true});
      });
      await page.touchscreen.tap(24,420);
      assert.equal(await page.evaluate(()=>window.__edgeTapCount),1,'edge tap retains native click');
      await touchDrag({x:24,y:420},{x:220,y:420});
      await page.waitForFunction(()=>!$('privacy-sheet').classList.contains('open'));
      await edgeSettled();
      assert.equal(new URL(page.url()).pathname, '/', 'native horizontal touch performs edge Back');

      await page.evaluate(()=>openDetail(0));
      await swipeEdge({target:'#detail-sheet .detail-page',release:false});
      await page.evaluate(()=>openDetail(0));
      await swipeEdge({release:'end'});
      await edgeSettled();
      assert.ok(await page.locator('#detail-sheet.open').count(), 'stale edge drag cannot dismiss newly opened page');
      await back();

      // ── Full browser history Back/Forward replay (1 clean round) ──
      await page.evaluate(habits=>{save(habits);render();},[
        baseHabit({hid:'nav-a',name:'First habit'}),baseHabit({hid:'nav-b',name:'Second habit'})
      ]);
      const stack = ()=>page.evaluate(()=>browserOpenPages().map(p=>p.id));
      const settled = ()=>page.waitForFunction(()=>!appBackHistoryCleaning && !browserNavigationQueued);
      const goBack = async()=>{await page.goBack();await settled();};
      const goForward = async()=>{await page.goForward();await settled();};
      const home = async()=>{
        await page.evaluate(()=>{for(let i=0;i<20 && appBackPlan();i++)handleAppBack();});
        await settled();
        assert.deepEqual(await stack(),[]);
      };
      await home();

      await page.evaluate(()=>openDetail(0));
      await page.evaluate(()=>{syncSettingsControls();openSheet('settings-sheet');});
      await page.evaluate(()=>openPrivacySheet());
      assert.deepEqual(await stack(),['detail-sheet','settings-sheet','privacy-sheet']);
      const endIndex = await page.evaluate(()=>history.state.tingsNavigation.index);
      const length = await page.evaluate(()=>history.length);
      await goBack();assert.deepEqual(await stack(),['detail-sheet','settings-sheet']);
      await goBack();assert.deepEqual(await stack(),['detail-sheet']);
      await goBack();assert.deepEqual(await stack(),[]);
      await goForward();assert.deepEqual(await stack(),['detail-sheet']);
      assert.equal(await page.evaluate(()=>load()[detailIdx]?.hid),'nav-a');
      await goForward();assert.deepEqual(await stack(),['detail-sheet','settings-sheet']);
      await goForward();assert.deepEqual(await stack(),['detail-sheet','settings-sheet','privacy-sheet']);
      assert.equal(await page.evaluate(()=>history.length),length,'Back/Forward never adds duplicate Home entries');
      assert.equal(await page.evaluate(()=>history.state.tingsNavigation.index),endIndex);
      await home();

      // Closing a page via its button leaves a useful Forward entry.
      await page.evaluate(()=>{
        const push = history.pushState;
        window.__snapshotOpenPages = [];
        history.pushState = function(...args){
          window.__snapshotOpenPages.push([...document.querySelectorAll('.sheet-wrap.open')].map(el=>el.id));
          return push.apply(this,args);
        };
      });
      await page.locator('#open-about').tap();
      assert.deepEqual(await page.evaluate(()=>window.__snapshotOpenPages),[[]],'record outgoing Home screen before revealing destination');
      await page.locator('#settings-close').tap();
      await settled();
      await goForward();
      assert.deepEqual(await stack(),['settings-sheet']);
      await home();

      // Scroll restoration across history Back/Forward
      await page.evaluate(()=>openPrivacySheet());
      await page.locator('#privacy-sheet .about-collapse-head').first().tap();
      const scroll = await page.evaluate(()=>{
        const inner = getSheetInner('privacy-sheet');
        inner.scrollTop = 240;
        return inner.scrollTop;
      });
      assert.ok(scroll > 100);
      await goBack();
      await page.evaluate(()=>getSheetInner('privacy-sheet').scrollTop = 0);
      await goForward();
      await page.waitForFunction(expected=>getSheetInner('privacy-sheet').scrollTop===expected,scroll);
      await home();

      await page.evaluate(()=>openWeekView());
      await page.locator('#week-view-display-options').tap();
      await page.locator('#week-view-mode').tap();
      await page.locator('#week-view-body.is-grid .wv-board').waitFor();
      const weekTop = await page.evaluate(()=>{
        const scroller = document.querySelector('#week-view-body .wv-yscroll');
        scroller.scrollTop = 240;
        return scroller.scrollTop;
      });
      assert.ok(weekTop > 100,'Week calendar scrolls in Grid mode');
      await goBack();
      assert.deepEqual(await stack(),[]);
      assert.equal(await page.locator('#week-view-body .wv-board').count(),0,'closed Week View releases its board');
      await goForward();
      assert.deepEqual(await stack(),['week-sheet']);
      await page.waitForFunction(expected=>document.querySelector('#week-view-body.is-grid .wv-yscroll')?.scrollTop===expected,weekTop);
      await home();

      // Utility sheets rebuild context on Forward
      await page.evaluate(()=>openActivity(0));
      await goBack();assert.equal(await page.evaluate(()=>activityIdx),null);
      await goForward();assert.equal(await page.evaluate(()=>activityIdx),0);
      await home();
      await page.evaluate(()=>openSnooze(0));
      await goBack();assert.equal(await page.evaluate(()=>snoozeIdx),null);
      await goForward();assert.equal(await page.evaluate(()=>snoozeIdx),0);
      await home();
      await page.evaluate(()=>openValueLogSheet(0));
      await goBack();assert.equal(await page.evaluate(()=>valueLogIdx),null);
      await goForward();assert.equal(await page.evaluate(()=>valueLogIdx),0);
      await home();
      assert.equal(await page.evaluate(()=>load()[0].logs.length),0,'navigation never logs an item');
      await page.evaluate(()=>{
        dayLogsKey = dateKey(Date.now());
        dayLogsScopeIndex = 0;
        dayLogsStep = 'item';
        dayLogsItemIndex = 0;
        renderDayLogs(dayLogsKey);
        openSheet('day-logs-sheet');
      });
      await goBack();assert.equal(await page.evaluate(()=>dayLogsKey),null);
      await goForward();
      assert.equal(await page.evaluate(()=>dayLogsScopeIndex),0);
      assert.equal(await page.evaluate(()=>dayLogsKey),await page.evaluate(()=>dateKey(Date.now())));
      await home();

      await page.evaluate(()=>{
        const settings = loadSortSettings();
        settings.blockedTimes = [{label:'Navigation block',days:[0,1,2,3,4,5,6],start:540,end:600}];
        saveSortSettings(settings);
        openBlockEditSheet({label:'Navigation block',start:dayStart(Date.now())+540*60000,
          blockStartMin:540,blockEndMin:600,blockIndex:0});
      });
      await goBack();assert.equal(await page.evaluate(()=>blockEditContext),null);
      await goForward();
      assert.equal(await page.evaluate(()=>blockEditContext?.blockIndex),0);
      assert.equal(await page.locator('#block-edit-start').inputValue(),'09:00');
      await home();

      // Stable habit identity after reorder
      await page.evaluate(()=>openDetail(1));
      await page.locator('#detail-name').tap();
      await page.locator('#detail-habit-message').fill('Unsaved edit');
      await goBack();
      assert.equal(await page.evaluate(()=>load()[1].name),'Second habit');
      assert.deepEqual(await stack(),['detail-sheet'],'first Back cancels inside detail');
      assert.equal(await page.locator('#detail-habit-message').inputValue(),'Second habit');
      await goBack();assert.deepEqual(await stack(),[]);
      await page.evaluate(()=>{const data=load();data.reverse();save(data);});
      await goForward();
      assert.equal(await page.evaluate(()=>detailIdx),0);
      assert.equal(await page.locator('#detail-name').textContent(),'Second habit');
      await home();

      // Add -> Settings -> Back/Forward preserves draft
      await page.locator('#open-add').tap();
      await page.locator('#ting-message').fill('Keep this draft');
      await page.evaluate(()=>openAddSettings('defaults'));
      await goBack();
      assert.deepEqual(await stack(),['add-sheet']);
      assert.equal(await page.locator('#ting-message').inputValue(),'Keep this draft');
      await goForward();
      assert.deepEqual(await stack(),['settings-sheet']);
      await goBack();
      assert.deepEqual(await stack(),['add-sheet']);
      assert.equal(await page.locator('#ting-message').inputValue(),'Keep this draft');
      await home();
      assert.equal(await page.evaluate(()=>load().length),2);

      // In-page overlay Back/Forward + Forward branch pruning
      await page.evaluate(()=>openDetail(0));
      await page.evaluate(()=>setDetailSearchOpen(true));
      await goBack();
      assert.deepEqual(await stack(),['detail-sheet']);
      assert.equal(await page.locator('#detail-search-panel').getAttribute('hidden'),'');
      await goBack();assert.deepEqual(await stack(),[]);
      await goForward();assert.deepEqual(await stack(),['detail-sheet']);
      await home();

      // Search, picking items and the voice panel close with Back too. Each has an
      // entry of its own, so Back never leaves Tings while one of them is open.
      await page.evaluate(h=>{save(Array.from({length:30},(_,i)=>({...h,hid:'row-'+i,name:'Row '+i})));render();},baseHabit({}));
      await page.waitForFunction(()=>window.tingsVoice && document.querySelectorAll('#list .ting-card').length > 10);
      const layers = [
        ['search',()=>setSearchOpen(true,{focus:false}),()=>isSearchOpen()],
        ['home-select',()=>homeSelectEnter('row-1'),()=>homeSelectActive()],
        ['voice',()=>tingsVoice.open({mic:false}),()=>tingsVoice.active()]
      ];
      const base = await page.evaluate(()=>browserNavigationIndex);
      for(const [id,open,isOpen] of layers){
        await page.evaluate(open);
        await page.waitForFunction(isOpen);await settled();
        assert.deepEqual(await stack(),[id]);
        await page.evaluate(()=>window.scrollTo({top:500,behavior:'instant'}));
        await goBack();
        assert.deepEqual(await stack(),[],'Back closes '+id);
        assert.equal(await page.evaluate(()=>browserNavigationIndex),base,id+' needs one Back');
        await page.waitForTimeout(100);
        assert.ok(Math.abs(await page.evaluate(()=>scrollY) - 500) < 60,'the list stays where it was after '+id);
        // Forward has nothing to open.
        await goForward();await settled();
        assert.deepEqual(await stack(),[]);
        assert.equal(await page.evaluate(()=>browserNavigationIndex),base);
        await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
      }
      assert.equal(await page.evaluate(()=>history.scrollRestoration),'auto');
      // A page that follows a closed layer takes its place, so one Back is enough.
      await page.evaluate(()=>tingsVoice.open({mic:false}));
      await page.waitForFunction(()=>tingsVoice.active());await settled();
      await page.evaluate(()=>openSheet('home-filter-sheet'));await settled();
      assert.deepEqual(await stack(),['home-filter-sheet'],'the voice panel steps aside');
      await goBack();
      assert.deepEqual(await stack(),[]);
      assert.equal(await page.evaluate(()=>browserNavigationIndex),base);
      // So does an item that was searched for: opening it ends the search.
      await page.evaluate(()=>setSearchOpen(true,{focus:false}));await settled();
      await page.evaluate(()=>openDetail(1));await settled();
      assert.deepEqual(await stack(),['detail-sheet']);
      await goBack();assert.deepEqual(await stack(),[]);
      assert.equal(await page.evaluate(()=>browserNavigationIndex),base);
      await home();

      assert.deepEqual(errors,[]);
      console.log('PASS Chromium navigation & history: app Back, edge swipes, utility sheets, scroll/identity restoration');
    }finally{await browser.close();}
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PART 2: Targeted iPhone WebKit pass — iOS edge-navigation ownership + Back/Forward
  // ══════════════════════════════════════════════════════════════════════════
  {
    const browser = await webkit.launch();
    try{
      const context = await browser.newContext({...devices['iPhone 13'],serviceWorkers:'block'});
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(simulateCapacitor=>{
        if(simulateCapacitor)window.Capacitor = {isNativePlatform:()=>true,getPlatform:()=>'ios'};
        localStorage.clear();
        localStorage.setItem('tings_coach_install_v2','done');
        localStorage.setItem('tings_coach_essentials_v2','done');
        localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
      },process.env.TINGS_TEST_IOS_NATIVE === "1");
      await page.goto(BASE,{waitUntil:'load'});
      await page.evaluate(habits=>{save(habits);render();},[
        baseHabit({hid:'wk-nav-a',name:'First habit'})
      ]);
      const stack = ()=>page.evaluate(()=>browserOpenPages().map(p=>p.id));
      const settled = ()=>page.waitForFunction(()=>!appBackHistoryCleaning && !browserNavigationQueued);

      await page.evaluate(()=>openDetail(0));
      const observed = await page.evaluate(()=>{
        const target = $('detail-sheet');
        const results = [];
        for(const x of [1,innerWidth-1]){
          const touch = {identifier:7,clientX:x,clientY:300,target};
          const start = new Event('touchstart',{bubbles:true,cancelable:true});
          Object.assign(start,{touches:[touch],changedTouches:[touch]});
          target.dispatchEvent(start);
          const moves = [40,80,120,210].map(distance=>{
            const moved = {...touch,clientX:x===1 ? x+distance : x-distance};
            const move = new Event('touchmove',{bubbles:true,cancelable:true});
            Object.assign(move,{touches:[moved],changedTouches:[moved]});
            target.dispatchEvent(move);
            return move.defaultPrevented;
          });
          results.push({start:start.defaultPrevented,moves,dragging:!!edgeBack,transform:target.style.transform});
          const end = new Event('touchend',{bubbles:true});
          Object.assign(end,{touches:[],changedTouches:[touch]});
          target.dispatchEvent(end);
        }
        return {owns:browserOwnsEdgeNavigation(),results};
      });
      assert.equal(observed.owns,true,'iPhone WebKit owns edge swipe navigation');
      assert.deepEqual(observed.results[0],{start:false,moves:[false,false,false,false],dragging:false,transform:''},'the system slides a whole page away');
      await page.goBack();await settled();
      assert.deepEqual(await stack(),[]);
      await page.goForward();await settled();
      assert.deepEqual(await stack(),['detail-sheet']);
      await page.goBack();await settled();

      // One finger that starts at the edge. What is prevented never reaches the system.
      const finger = (x,path,target='body')=>page.evaluate(({x,path,target})=>{
        const node = document.querySelector(target), from = x < 0 ? innerWidth + x : x;
        const fire = (type,at)=>{
          const touch = {identifier:9,clientX:at[0],clientY:at[1],target:node};
          const event = new Event(type,{bubbles:true,cancelable:true});
          Object.assign(event,{touches:type === 'touchend' ? [] : [touch],changedTouches:[touch]});
          node.dispatchEvent(event);
          return event.defaultPrevented;
        };
        fire('touchstart',[from,300]);
        const held = path.map(([dx,dy])=>fire('touchmove',[from + dx,300 + dy]));
        fire('touchend',[from + path.at(-1)[0],300 + path.at(-1)[1]]);
        return held;
      },{x,path,target});
      const inward = [[-3,0],[-40,2],[-200,4]], outward = inward.map(([x,y])=>[-x,y]), down = [[-1,4],[-2,60],[-60,160]];
      assert.ok(await page.evaluate(()=>browserNavigationIndex < browserNavigationEntries.length - 1),'a closed page is still in the history');
      assert.deepEqual(await finger(-6,inward),[true,true,true],'a swipe from the right is stopped from its first movement');
      assert.deepEqual(await finger(-6,down),[false,false,false],'scrolling along the edge is left alone');
      assert.deepEqual(await finger(-60,inward),[false,false,false],'and so is everything beside the edge');
      // After a reload Tings starts a new history, but the phone still has the old one.
      await page.reload();
      await page.waitForFunction(()=>window.tingsVoice && typeof browserOpenPages === 'function');
      // A reload breaks off what the old page was still fetching.
      assert.deepEqual(errors.splice(0).filter(message=>message !== 'Load failed'),[]);
      await page.evaluate(h=>{save([h]);render();},baseHabit({hid:'wk-nav-a',name:'First habit'}));
      assert.equal(await page.evaluate(()=>browserNavigationEntries.length),1);
      assert.deepEqual(await finger(-6,inward),[true,true,true],'nor can it lead to a page from before the reload');
      assert.deepEqual(await finger(6,outward),[false,false,false],'a browser tab may go back to another website');
      await page.evaluate(()=>{window.isStandalonePwa = ()=>true;});
      assert.deepEqual(await finger(6,outward),[true,true,true],'an app on the home screen has nothing before its list');

      // A drawer, and what lies on a page, is closed by Tings itself.
      await page.evaluate(()=>openSheet('day-capacity-sheet'));
      assert.deepEqual(await finger(6,outward,'#day-capacity-sheet .sheet'),[true,true,true]);
      await page.waitForFunction(()=>!$('day-capacity-sheet').classList.contains('open') && !appBackHistoryCleaning);
      await page.evaluate(()=>openDetail(0));await settled();
      await page.waitForFunction(()=>!document.querySelector('.sheet-entering'));
      await page.evaluate(()=>setDetailSearchOpen(true));
      await page.waitForTimeout(300);
      assert.deepEqual(await finger(6,outward,'#detail-search-input'),[true,true,true],'also from a field at the edge');
      await page.waitForFunction(()=>$('detail-search-panel').hidden);
      assert.deepEqual(await stack(),['detail-sheet'],'only the search is closed');
      // The pages of an item still turn from the very edge.
      await page.evaluate(()=>openSheet('settings-sheet'));await settled();
      await page.evaluate(()=>handleAppBack());await settled();
      await page.waitForFunction(()=>!document.querySelector('.sheet-entering,.sheet-exiting'));
      assert.deepEqual(await finger(-6,inward,'#detail-sheet .detail-page'),[true,true,true]);
      await page.waitForFunction(()=>document.querySelector('.detail-pager').scrollLeft > innerWidth * .8);
      assert.deepEqual(await stack(),['detail-sheet']);
      await page.evaluate(()=>handleAppBack());await settled();
      // Layers have no entry here: an iPhone has no Back button that would need one.
      const entries = await page.evaluate(()=>history.length);
      await page.evaluate(()=>setSearchOpen(true,{focus:false}));await settled();
      assert.equal(await page.evaluate(()=>history.length),entries);
      assert.deepEqual(await finger(6,outward),[true,true,true]);
      await page.waitForFunction(()=>!isSearchOpen());
      assert.deepEqual(errors,[]);
      console.log('PASS iPhone WebKit navigation: iOS edge ownership and Back/Forward replay');
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
