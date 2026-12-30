// Keyboard layout & Summary geometry across PWA, browser overlay, and Android resize.
// Synthetic visualViewport/resize events exercise layout without a physical IME.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const playwright = require('playwright');
const {BASE,baseHabit,waitForAssistant} = require('./helpers/planner-test-helpers');

async function rAF2(page){
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}

(async()=>{
  const browserName = ['chromium','firefox','webkit'].includes(process.env.BROWSER) ? process.env.BROWSER : 'chromium';
  const engine = playwright[browserName];
  const browser = await engine.launch();
  try{
    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Boot skeleton, opaque sheet entry, Home/Detail search docks,
    //         staggered native viewport frames, and Android adjustResize
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.addInitScript(()=>{
          document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.setProperty('--safe-area-inset-bottom','34px'));
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_coach_essentials_v2','done');
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
          const viewport = new EventTarget();
          Object.assign(viewport,{height:844,width:390,offsetTop:0,offsetLeft:0,scale:1});
          Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
        });
        let releaseBoot;
        const bootGate = new Promise(resolve=>{releaseBoot = resolve;});
        await page.route('**/js/config.js',async route=>{await bootGate;await route.continue();});
        const navigation = page.goto(BASE,{waitUntil:'load'});
        await page.waitForSelector('.wordmark');
        await page.waitForFunction(()=>getComputedStyle(document.querySelector('.wordmark img')).width==='44px');
        const skeletonHeader = await page.evaluate(()=>{
          document.documentElement.style.setProperty('--safe-area-inset-top','41px');
          return {top:document.querySelector('.wordmark').getBoundingClientRect().top,
            height:document.documentElement.scrollHeight};
        });
        assert.equal(skeletonHeader.height,844,'loading Home has no extra footer scroll band');
        releaseBoot();
        await navigation;
        await page.unroute('**/js/config.js');
        assert.equal(await page.locator('.wordmark').evaluate(el=>el.getBoundingClientRect().top),
          skeletonHeader.top,'wordmark keeps its skeleton position after boot');
        await page.evaluate(data=>{save(data);render();},Array.from({length:12},(_,i)=>baseHabit({hid:`keyboard-${i}`,name:`Keyboard fixture ${i}`,type:'zero'})));
        await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length>=12);

        const detailEntry = await page.evaluate(async()=>{
          window.scrollTo({top:350,behavior:'instant'});
          await new Promise(requestAnimationFrame);
          const top = scrollY;
          openDetail(0);
          const frames = [];
          for(let i=0;i<5;i++){
            await new Promise(requestAnimationFrame);
            const wrap = $('detail-sheet'), head = $('detail-head-card');
            frames.push({opacity:getComputedStyle(wrap).opacity,
              sheetOpacity:getComputedStyle(head.parentElement).opacity,
              covered:Boolean(document.elementFromPoint(20,60)?.closest('#detail-sheet'))});
          }
          closeDetail();
          await new Promise(requestAnimationFrame);
          return {top,returned:scrollY,frames};
        });
        assert.ok(detailEntry.top>300,'detail entry starts from a scrolled Home');
        for(const frame of detailEntry.frames){
          assert.equal(frame.opacity,'1','phone detail is opaque from its first frame');
          assert.equal(frame.sheetOpacity,'1','detail header has no delayed fade');
          assert.ok(frame.covered,'detail covers the sticky day header area');
        }
        assert.equal(detailEntry.returned,detailEntry.top,'closing detail preserves Home scroll');

        const calendarEntry = await page.evaluate(async()=>{
          renderOverview();
          openSheet('overview-sheet');
          const frames = [];
          for(let i=0;i<5;i++){
            await new Promise(requestAnimationFrame);
            const wrap = $('overview-sheet');
            frames.push({opacity:getComputedStyle(wrap).opacity,
              covered:Boolean(document.elementFromPoint(20,60)?.closest('#overview-sheet'))});
          }
          closeSheet('overview-sheet');
          return frames;
        });
        for(const frame of calendarEntry){
          assert.equal(frame.opacity,'1','phone Calendar is opaque from its first frame');
          assert.ok(frame.covered,'Calendar covers the sticky day header area');
        }

        await page.evaluate(()=>{
          window.keyboardProbe = {renders:0,scrolls:0,updates:0};
          const originalRender = render;
          render = (...args)=>{keyboardProbe.renders++;return originalRender(...args);};
          const originalUpdate = updateKeyboardLift;
          updateKeyboardLift = ()=>{keyboardProbe.updates++;return originalUpdate();};
          const originalScroll = Element.prototype.scrollIntoView;
          Element.prototype.scrollIntoView = function(...args){keyboardProbe.scrolls++;return originalScroll.apply(this,args);};
          window.scrollTo({top:350,behavior:'instant'});
        });
        await page.locator('#open-search').tap();
        await page.waitForFunction(()=>document.activeElement?.id==='habit-search');
        const opening = await page.evaluate(()=>({
          ...keyboardProbe,focused:document.activeElement.id,top:scrollY,
          transition:getComputedStyle(document.querySelector('.bottom-nav')).transitionProperty,
          clearDisplay:getComputedStyle($('clear-search')).display
        }));
        assert.equal(opening.focused,'habit-search','trusted tap focuses search immediately');
        assert.equal(opening.renders,0,'opening an empty search retains the mounted agenda');
        assert.equal(opening.scrolls,0,'fixed search never scrolls the document into view');
        assert.equal(opening.top,0,'search starts at the top');
        assert.equal(opening.clearDisplay,'none','empty search hides duplicate clear button');
        assert.ok(!opening.transition.split(',').map(s=>s.trim()).includes('bottom'),'keyboard dock does not chase resize events with another animation');

        for(const height of [660,544,844]){
          const dock = await page.evaluate(async height=>{
            keyboardProbe.updates = 0;
            visualViewport.height = height;
            for(let i=0;i<4;i++){
              visualViewport.dispatchEvent(new Event('resize'));
              visualViewport.dispatchEvent(new Event('scroll'));
            }
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const r = document.querySelector('.bottom-nav').getBoundingClientRect();
            return {top:r.top,bottom:r.bottom,scrollY,scrolls:keyboardProbe.scrolls,updates:keyboardProbe.updates};
          },height);
          assert.ok(dock.top>=41 && dock.bottom<=120,`Home search stays docked at the top at ${height}: ${JSON.stringify(dock)}`);
          assert.equal(dock.scrollY,0);
          assert.equal(dock.scrolls,0);
          assert.equal(dock.updates,1,'resize and scroll bursts share one layout update');
        }

        await page.locator('#habit-search').fill('fixture 3');
        await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===1);
        await page.evaluate(()=>closeSearch());
        await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===12);
        const homeExitTransitions = await page.evaluate(()=>['.topbar','#home-tag-filter'].map(selector=>getComputedStyle(document.querySelector(selector)).transitionProperty.split(',').map(s=>s.trim())));
        for(const properties of homeExitTransitions)assert.ok(properties.every(property=>['transform','opacity'].includes(property)),'Home header restores its space without a second resize animation');

        async function checkSearchDetailEntry(native = false){
          const index = native ? 4 : 3;
          await page.evaluate(()=>{closeDetail();setSearchOpen(true);});
          await page.locator('#habit-search').fill(`Keyboard fixture ${index}`);
          await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===1);
          await page.evaluate(()=>{visualViewport.height=544;updateKeyboardLift();});
          if(native)await page.setViewportSize({width:390,height:544});
          await page.locator('#list .ting-card').tap();
          for(const height of [544,844]){
            if(native)await page.setViewportSize({width:390,height});
            const frames = await page.evaluate(async height=>{
              visualViewport.height = height;updateKeyboardLift();
              const frames = [];
              for(let i=0;i<3;i++){
                const inner = getSheetInner('detail-sheet');
                frames.push({open:$('detail-sheet').classList.contains('open'),
                  nav:getComputedStyle(inner.querySelector('.detail-page-nav')).display,
                  footer:getComputedStyle(inner.querySelector('.detail-bottom-bar')).display,
                  name:$('detail-name').textContent});
                await new Promise(requestAnimationFrame);
              }
              return frames;
            },height);
            for(const frame of frames){
              assert.ok(frame.open,'tapping a search result opens detail');
              assert.equal(frame.name,`Keyboard fixture ${index}`,'detail shows the selected search result');
              assert.notEqual(frame.nav,'none',`${native?'Android':'PWA'} detail navigation stays visible while Home search keyboard closes at ${height}`);
              assert.notEqual(frame.footer,'none','detail search/close stays available during entry');
            }
          }
          await page.evaluate(()=>closeDetail());
        }
        await checkSearchDetailEntry();

        await page.evaluate(()=>{setSearchOpen(true);document.getElementById('open-search').focus({preventScroll:true});});
        await rAF2(page);
        assert.equal(await page.evaluate(()=>document.activeElement.id),'open-search');
        await page.evaluate(()=>{closeSearch();openDetail(0);});
        await page.locator('#detail-search-toggle').tap();
        assert.equal(await page.evaluate(()=>document.activeElement.id),'detail-search-input');
        for(const height of [640,544,844]){
          const dock = await page.evaluate(async height=>{
            visualViewport.height = height;
            visualViewport.dispatchEvent(new Event('resize'));
            visualViewport.dispatchEvent(new Event('scroll'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const r = document.querySelector('.detail-bottom-bar').getBoundingClientRect();
            return {top:r.top,bottom:r.bottom};
          },height);
          assert.ok(dock.top>=0 && dock.bottom<=120,`detail search stays at the top at ${height}: ${JSON.stringify(dock)}`);
        }

        await page.evaluate(()=>{setDetailSearchOpen(false,false);scrollDetailToNav('identity','auto');});
        await page.locator('#detail-habit-message').focus();
        const editing = await page.evaluate(()=>{
          keyboardProbe.scrolls = 0;
          const host = document.activeElement.closest('.detail-page');
          const before = host.scrollTop;
          keepFocusedInputVisible();keepFocusedInputVisible();
          return {before,after:host.scrollTop};
        });
        assert.equal(editing.after,editing.before,'visible detail input is not recentered');
        assert.equal(await page.evaluate(()=>keyboardProbe.scrolls),0,'visible detail input keeps its reading position');
        await page.evaluate(()=>{visualViewport.height=544;updateKeyboardLift();document.activeElement.blur();});
        for(const height of [544,844]){
          const closing = await page.evaluate(async height=>{
            visualViewport.height = height;visualViewport.dispatchEvent(new Event('resize'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            return {editing:getSheetInner('detail-sheet').classList.contains('detail-field-editing'),
              display:getComputedStyle(document.querySelector('.detail-bottom-bar')).display};
          },height);
          assert.equal(closing.editing,height<844,'PWA editing chrome stays compact through the closing keyboard animation');
          assert.equal(closing.display==='none',height<844,'PWA Search/Close appears only at the resting bottom');
        }

        await page.evaluate(()=>{
          closeDetail();openSheet('add-sheet');
          const inner = document.querySelector('.add-content');
          const spacer = document.createElement('div');spacer.style.height = '1000px';
          const field = document.createElement('input');field.id = 'keyboard-low-field';
          inner.append(spacer,field);field.focus({preventScroll:true});
          keepFocusedInputVisible();
        });
        const revealed = await page.locator('#keyboard-low-field').boundingBox();
        const footer = await page.locator('.add-actions').boundingBox();
        assert.ok(revealed.y>=0 && revealed.y+revealed.height<=footer.y,'covered add input scrolls above the footer immediately');

        await page.evaluate(()=>{closeSheet('add-sheet');window.TingsNative={isNative:true};});
        for(const surface of ['home','detail']){
          await page.evaluate(surface=>{
            if(surface==='home')setSearchOpen(true);
            else {closeSearch();openDetail(0);setDetailSearchOpen(true);}
            document.documentElement.style.setProperty('--safe-area-inset-bottom','0px');
          },surface);
          await rAF2(page);
          await page.locator(surface==='home'?'.bottom-nav':'.detail-bottom-bar').evaluate(async dock=>{
            await Promise.all(dock.getAnimations().map(animation=>animation.finished));
          });
          if(surface==='detail')assert.equal(await page.evaluate(()=>getComputedStyle($('detail-sheet')).backgroundColor),await page.evaluate(()=>getComputedStyle(getSheetInner('detail-sheet')).backgroundColor),'opaque detail backdrop covers Home between viewport frames');
          const sample = async (height,reportedHeight,offsetTop=0)=>page.evaluate(async ({height,reportedHeight,offsetTop,surface})=>{
            Object.defineProperty(window,'innerHeight',{value:reportedHeight,configurable:true});
            visualViewport.height = height;visualViewport.offsetTop = offsetTop;
            visualViewport.dispatchEvent(new Event('resize'));
            window.dispatchEvent(new Event('resize'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const dock = document.querySelector(surface==='home'?'.bottom-nav':'.detail-bottom-bar').getBoundingClientRect();
            const inner = document.querySelector('.detail-sheet').getBoundingClientRect();
            return {bottom:dock.bottom,sheetBottom:inner.bottom,open:surface==='home'?isSearchOpen():$('detail-sheet').classList.contains('open')};
          },{height,reportedHeight,offsetTop,surface});
          const height = 544;
          const topDock = (await sample(844,844)).bottom;
          const expectedEdge = (_bottom,offset=0)=>topDock+offset;
          let frame = await sample(height,844);
          assert.ok(Math.abs(frame.bottom-expectedEdge(height))<=1,`${surface} visual-first frame stays at top: ${JSON.stringify(frame)}`);
          await page.setViewportSize({width:390,height});
          frame = await sample(height,844);
          assert.ok(Math.abs(frame.bottom-expectedEdge(height))<=1,`${surface} stale innerHeight must not shift top dock: ${JSON.stringify(frame)}`);
          if(surface==='detail')assert.ok(Math.abs(frame.sheetBottom-height)<=1,'detail surface fills the visible screen without exposing Home');
          await page.setViewportSize({width:390,height:844});
          frame = await sample(height,height);
          assert.ok(Math.abs(frame.bottom-expectedEdge(height))<=1,`${surface} layout-first close frame stays at top: ${JSON.stringify(frame)}`);
          frame = await sample(844,844);
          assert.ok(Math.abs(frame.bottom-expectedEdge(844))<=1,`${surface} stays anchored at top after keyboard closes`);
          assert.equal(frame.open,true,'asynchronous viewport steps retain the current screen');
          await page.setViewportSize({width:390,height});
          frame = await sample(844,844);
          assert.ok(Math.abs(frame.bottom-expectedEdge(height))<=1,`${surface} layout-first open frame stays at top: ${JSON.stringify(frame)}`);
          await page.setViewportSize({width:390,height:844});
          await sample(844,844);
          const panned = await sample(500,844,44);
          assert.ok(Math.abs(panned.bottom-expectedEdge(544,44))<=1,`${surface} dock follows the panned visual viewport`);
          await sample(844,844);
        }

        await page.evaluate(()=>{delete window.innerHeight;visualViewport.offsetTop=0;closeDetail();document.documentElement.style.setProperty('--safe-area-inset-bottom','34px');window.TingsNative={isNative:true,platform:'android'};updateKeyboardLift();});
        await rAF2(page);
        await checkSearchDetailEntry(true);

        for(const surface of ['home','detail']){
          await page.evaluate(surface=>{
            if(surface==='home')setSearchOpen(true);
            else {closeSearch();openDetail(0);setDetailSearchOpen(true);}
          },surface);
          const contentPadding = await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-page.tune-section')).paddingLeft);
          const historyCopy = await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-calendar-page .detail-about')).display);
          for(const height of [544,844]){
            await page.evaluate(height=>{
              visualViewport.height = height;
              document.documentElement.style.setProperty('--safe-area-inset-bottom',height===844 ? '34px' : '0px');
            },height);
            await page.setViewportSize({width:390,height});
            await page.waitForTimeout(160); // Finish the search opening transition before sampling adjustResize.
            const native = await page.evaluate(surface=>{
              const dock = document.querySelector(surface==='home'?'.bottom-nav':'.detail-bottom-bar').getBoundingClientRect();
              return {bottom:dock.bottom,focus:document.activeElement.id,lift:document.documentElement.style.getPropertyValue('--keyboard-lift'),open:surface==='home'?isSearchOpen():document.getElementById('detail-sheet').classList.contains('open')};
            },surface);
            assert.equal(native.open,true,'window resizing preserves the open surface');
            assert.equal(native.focus,surface==='home'?'habit-search':'detail-search-input');
            assert.equal(native.lift,'0px','resized WebView needs no additional keyboard lift');
            assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-page.tune-section')).paddingLeft),contentPadding,'portrait detail content keeps its padding');
            assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-calendar-page .detail-about')).display),historyCopy,'portrait history content is not hidden by keyboard');
            assert.ok(native.bottom>0 && native.bottom<=120,`native ${surface} dock stays at the top: ${JSON.stringify(native)}`);
            if(height===544){
              const baseline = await page.evaluate(()=>document.querySelector('.detail-head').getBoundingClientRect().toJSON());
              await page.evaluate(()=>document.documentElement.style.setProperty('--safe-area-inset-bottom','34px'));
              for(const transientHeight of [194,544]){
                const transient = await page.evaluate(async ({surface,transientHeight})=>{
                  visualViewport.height = transientHeight;
                  visualViewport.dispatchEvent(new Event('resize'));
                  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                  const dock = document.querySelector(surface==='home'?'.bottom-nav':'.detail-bottom-bar').getBoundingClientRect();
                  const head = document.querySelector('.detail-head').getBoundingClientRect();
                  return {bottom:dock.bottom,headerTop:head.top,headerHeight:head.height,lift:document.documentElement.style.getPropertyValue('--keyboard-lift')};
                },{surface,transientHeight});
                assert.ok(Math.abs(transient.bottom-native.bottom)<=1,`Pixel ${surface} ignores duplicate visual IME inset: ${JSON.stringify(transient)}`);
                assert.equal(transient.lift,'0px');
                if(surface==='detail'){
                  assert.equal(transient.headerTop,baseline.top,'detail header stays in place through transient viewport');
                  assert.equal(transient.headerHeight,baseline.height,'detail header stays hidden');
                }
              }
              await page.evaluate(()=>document.documentElement.style.setProperty('--safe-area-inset-bottom','0px'));
              await page.evaluate(()=>{window.realPixelUpdate=updateKeyboardLift;updateKeyboardLift=()=>{};visualViewport.height=194;});
              await page.setViewportSize({width:390,height:844});
              const closing = await page.evaluate(surface=>{
                const dock = document.querySelector(surface==='home'?'.bottom-nav':'.detail-bottom-bar').getBoundingClientRect();
                return {bottom:dock.bottom,sheetHeight:document.querySelector('.detail-sheet').getBoundingClientRect().height};
              },surface);
              assert.ok(Math.abs(closing.bottom-native.bottom)<=1,`${surface} native search stays anchored at the top during viewport restore`);
              if(surface==='detail')assert.equal(closing.sheetHeight,844,'detail exit does not wait for viewport JS');
              await page.evaluate(()=>{updateKeyboardLift=window.realPixelUpdate;visualViewport.height=544;});
              await page.setViewportSize({width:390,height:544});
              await page.evaluate(()=>updateKeyboardLift());
            }
          }
        }

        await page.setViewportSize({width:390,height:544});
        const nativeEditing = await page.evaluate(()=>{
          visualViewport.height = 544;
          setDetailSearchOpen(false,false);scrollDetailToNav('identity','auto');
          window.editingHeaderGeometry = ()=>{
            const header = document.querySelector('.detail-head'), mark = header.querySelector('.detail-mark');
            const style = getComputedStyle(header);
            return {height:header.getBoundingClientRect().height,markWidth:mark.getBoundingClientRect().width,
              markHeight:mark.getBoundingClientRect().height,padding:style.padding,margin:style.margin,
              cue:getComputedStyle(header.querySelector('.detail-cue')).display,
              actions:getComputedStyle(header.querySelector('.detail-head-actions')).display};
          };
          window.restingEditingHeader = editingHeaderGeometry();
          $('detail-habit-message').focus({preventScroll:true});updateKeyboardLift();
          keepFocusedInputVisible();
          const host = document.activeElement.closest('.detail-page'), before = host.scrollTop;
          visualViewport.height = 194;
          keepFocusedInputVisible();
          return {before,after:host.scrollTop};
        });
        assert.equal(nativeEditing.after,nativeEditing.before,'Pixel editing field ignores duplicate visual keyboard inset');
        assert.deepEqual(await page.evaluate(()=>editingHeaderGeometry()),await page.evaluate(()=>restingEditingHeader),'typing preserves full detail header');
        await page.evaluate(()=>document.activeElement.blur());
        for(const height of [360,544,844]){
          await page.setViewportSize({width:390,height});
          const closing = await page.evaluate(async height=>{
            visualViewport.height = 194;
            window.dispatchEvent(new Event('resize'));
            await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            const bar = document.querySelector('.detail-bottom-bar');
            return {editing:getSheetInner('detail-sheet').classList.contains('detail-field-editing'),
              display:getComputedStyle(bar).display,bottom:bar.getBoundingClientRect().bottom};
          },height);
          assert.equal(closing.editing,height<844,'native editing chrome waits for CSS layout to finish expanding');
          assert.equal(closing.display==='none',height<844,'native Search/Close never flashes above closing keyboard');
          assert.deepEqual(await page.evaluate(()=>editingHeaderGeometry()),await page.evaluate(()=>restingEditingHeader),'short keyboard layouts preserve header');
          if(height===844)assert.ok(Math.abs(closing.bottom-(844-34-42))<=1,'native Search/Close returns at resting bottom');
        }
        await page.evaluate(()=>{
          visualViewport.height = 844;scrollDetailToNav('identity','auto');
          $('detail-habit-message').focus({preventScroll:true});
          getSheetInner('detail-sheet').classList.add('tune-dirty');
        });
        await page.setViewportSize({width:390,height:544});
        await page.evaluate(()=>{document.activeElement.blur();updateKeyboardLift();});
        assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-head .tune-actions')).display),'flex','Save/Cancel stays in header during field blur');
        await page.locator('#detail-close').click();
        assert.ok(await page.locator('#detail-sheet.open').count(),'native Cancel stays in detail while keyboard closes');
        assert.equal(await page.evaluate(()=>getSheetInner('detail-sheet').classList.contains('tune-dirty')),false,'Cancel clears native draft');
        assert.equal(await page.evaluate(()=>getComputedStyle(document.querySelector('.detail-bottom-bar')).display),'none','native Cancel keeps footer hidden through keyboard exit');
        await page.setViewportSize({width:390,height:844});
        await page.evaluate(()=>{visualViewport.height=844;updateKeyboardLift();});
        assert.ok(await page.locator('.detail-page-nav').isVisible(),'native Cancel restores browsing navigation after keyboard exit');
        assert.ok(await page.locator('#detail-cool').isVisible(),'native Cancel restores Close after keyboard exit');
        assert.deepEqual(errors,[]);
      }finally{await page.close();}
    }

    // Cross-platform phone search parity: iOS native (full-screen WKWebView +
    // __tingsIosKeyboard), Android native (adjustResize), and PWA (visualViewport)
    // all dock Home, Detail, and Settings search at the top without moving Today,
    // hide the duplicate clear button while empty, and wait for keyboard exit
    // before revealing the resting bottom dock.
    for(const platform of ['ios','android','pwa']){
      const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      try{
        await page.addInitScript(({items,platform})=>{
          if(platform !== 'pwa')window.TingsNative = {isNative:true,platform};
          localStorage.setItem('tings_v2',JSON.stringify(items));
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,agendaOptimizer:false}));
          for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
          if(platform !== 'ios'){
            const viewport = new EventTarget();
            Object.assign(viewport,{height:844,width:390,offsetTop:0,offsetLeft:0,scale:1});
            Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
          }
        },{items:Array.from({length:12},(_,i)=>baseHabit({hid:`${platform}-${i}`,name:'Routine '+i,type:'zero'})),platform});
        const setKeyboard = async open=>{
          if(platform === 'ios'){
            await page.evaluate(open=>{
              window.__tingsIosKeyboard(open ? 334 : 0,0);
              if(!open)window.__tingsIosKeyboardDidHide();
            },open);
          }else if(platform === 'android'){
            const h = open ? 510 : 844;
            await page.evaluate(h=>{visualViewport.height = h;},h);
            await page.setViewportSize({width:390,height:h});
            await page.evaluate(()=>{window.dispatchEvent(new Event('resize'));visualViewport.dispatchEvent(new Event('resize'));});
          }else{
            const h = open ? 510 : 844;
            await page.evaluate(h=>{
              visualViewport.height = h;
              visualViewport.dispatchEvent(new Event('resize'));
            },h);
          }
          await rAF2(page);
        };
        for(const surface of ['home','detail','settings']){
          await page.setViewportSize({width:390,height:844});
          await page.goto(BASE);
          await page.locator('#open-search').waitFor({state:'visible'});
          await page.locator('#list .section-header').first().waitFor();
          await page.evaluate(surface=>{
            document.documentElement.style.setProperty('--safe-area-inset-top','47px');
            updateKeyboardLift();
            if(surface==='detail')openDetail(0);
            if(surface==='settings')openSettingsSheet();
          },surface);
          const dayGeom = surface==='home' ? await page.evaluate(()=>({
            headerY:document.querySelector('.section-header').getBoundingClientRect().y,
            labelY:document.querySelector('.section-header-label').getBoundingClientRect().y,
            cardY:document.querySelector('#list .ting-card').getBoundingClientRect().y
          })) : null;
          const dayTop = dayGeom ? dayGeom.headerY : null;
          const input = page.locator(surface==='home'?'#habit-search':'#'+surface+'-search-input');
          await page.locator(surface==='home'?'#open-search':'#'+surface+'-search-toggle').tap();
          assert.ok(await input.evaluate(el=>el===document.activeElement),`${platform} ${surface} focuses on tap`);
          if(surface==='home'){
            assert.equal(await page.locator('#clear-search').isVisible(),false,`${platform} hides empty search clear button`);
          }
          const before = await input.boundingBox();
          assert.ok(before.y>=47 && before.y<260,`${platform} ${surface} clears status area and keyboard before inset`);
          await setKeyboard(true);
          const after = await input.boundingBox();
          assert.ok(Math.abs(before.y-after.y)<=1,`${platform} ${surface} stays still during keyboard entry `+JSON.stringify({before,after}));
          if(surface!=='home'){
            const wrapHeight = await page.locator('#'+surface+'-sheet').evaluate(el=>el.getBoundingClientRect().height);
            assert.ok(wrapHeight >= (platform==='android' ? 509 : 843),`${platform} ${surface} sheet backdrop covers the screen`);
            const result = page.locator('#'+surface+'-search-results button').first();
            await result.waitFor({state:'visible'});
            const row = await result.boundingBox();
            assert.ok(row.y>=after.y+after.height && row.y+row.height<=510,`${platform} ${surface} exposes first result`);
          }else{
            const afterGeom = await page.evaluate(()=>({
              headerY:document.querySelector('.section-header').getBoundingClientRect().y,
              labelY:document.querySelector('.section-header-label').getBoundingClientRect().y,
              cardY:document.querySelector('#list .ting-card').getBoundingClientRect().y
            }));
            assert.equal(afterGeom.headerY,dayTop,`${platform} opening search preserves Today`);
            assert.equal(afterGeom.labelY,dayGeom.labelY,`${platform} opening search keeps Today label still`);
            assert.equal(afterGeom.cardY,dayGeom.cardY,`${platform} opening search keeps first card still`);
            await input.fill('Routine 3');
            assert.equal(await page.locator('#clear-search').isVisible(),true,`${platform} shows clear button once query is typed`);
            await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===1);
          }
          const close = page.locator({home:'#open-search',detail:'#detail-cool',settings:'#settings-search-dismiss'}[surface]);
          await close.tap();
          const restored = surface==='settings' ? page.locator('#settings-close') : close;
          assert.ok(!await input.isVisible(),`${platform} ${surface} hides the field immediately`);
          assert.ok(!await restored.isVisible(),`${platform} ${surface} does not flash controls at the old keyboard edge`);
          await setKeyboard(false);
          await restored.waitFor({state:'visible'});
          assert.ok((await restored.boundingBox()).y>650,`${platform} ${surface} restores controls at the resting edge`);
          if(surface==='home'){
            await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===12);
            await close.tap();
            assert.equal(await page.locator('.home-samples-link').isVisible(),false);
            await input.fill('Routine 3');
            await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===1);
          }
        }
      }finally{await page.close();}
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Phone Summary keyboard geometry (PWA pan, browser overlay, Android resize)
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',error=>errors.push(error.message));
      try{
        await page.addInitScript(()=>{
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,localAssistant:true,localAssistantProvider:'needle',agendaOptimizer:false,showWeekOnHome:false}));
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_coach_essentials_v2','done');
          const viewport = new EventTarget();
          Object.assign(viewport,{height:844,width:390,offsetTop:0,offsetLeft:0,scale:1});
          Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
        });
        await page.goto(BASE,{waitUntil:'load'});
        await waitForAssistant(page);
        await page.locator('#launch-screen').waitFor({state:'hidden'});
        await page.evaluate(item=>{
          save([item,...Array.from({length:18},(_,i)=>({...item,type:'zero',hid:`background-${i}`,name:`Background item ${i}`}))]);
          render();
        },baseHabit({hid:'keyboard-summary',name:'Gym workout',durationMinutes:60,allowedWeekdays:[1,3,5]}));
        await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length>=18);

        await page.evaluate(()=>{
          document.documentElement.style.setProperty('--safe-area-inset-bottom','34px');
          assistantNeedleCanSend = ()=>true;
          window.summaryTestDrag = (target,dx,dy)=>{
            const start = {identifier:91,clientX:180,clientY:220};
            const finish = {...start,clientX:start.clientX+dx,clientY:start.clientY+dy};
            const dispatch = (type,touch)=>{
              const event = new Event(type,{bubbles:true,cancelable:true});
              Object.defineProperties(event,{touches:{value:type==='touchend'?[]:[touch]},changedTouches:{value:[touch]}});
              target.dispatchEvent(event);
              return event.defaultPrevented;
            };
            dispatch('touchstart',start);
            const prevented = dispatch('touchmove',finish);
            dispatch('touchend',finish);
            return prevented;
          };
        });

        // Summary layout checks once
        await page.evaluate(()=>{openDetail(0);scrollDetailToNav('summary','auto');});
        await page.waitForFunction(()=>detailSummaryOnScreen());
        assert.equal(await page.locator('#detail-summary .settings-sublabel').count(),0,'Summary has no section headings');
        assert.equal(await page.locator('#detail-summary .assistant-chip-row').count(),1,'all settings share one wrapping row');
        assert.ok(await page.locator('#detail-summary [data-summary-field="durationMinutes"]').count());
        assert.ok(await page.locator('#detail-summary [data-summary-field="allowedWeekdays"]').count());
        for(const width of [320,390]){
          await page.setViewportSize({width,height:844});
          assert.equal(await page.locator('.detail-summary-entry h3').evaluate(el=>{
            const range = document.createRange();range.selectNodeContents(el);
            return range.getClientRects().length;
          }),1,`Summary heading fits one line at ${width}px`);
        }

        for(const mode of ['pwa','android-browser','android-app']){
          await page.setViewportSize({width:390,height:844});
          await page.evaluate(mode=>{
            if(mode==='android-app')window.TingsNative = {isNative:true,platform:'android'};
            else delete window.TingsNative;
            visualViewport.height = 844;visualViewport.offsetTop = 0;
            updateKeyboardLift();
          },mode);
          for(const minimal of [false,true]){
            await page.evaluate(async minimal=>{
              closeDetail();setMinimalMode(minimal);
              await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
              window.scrollTo({top:300,behavior:'instant'});
              window.summaryHomeScroll = scrollY;
              openDetail(0);scrollDetailToNav('summary','auto');
            },minimal);
            const gestures = await page.evaluate(()=>{
              const thread = detailSummaryThread();
              thread.replaceChildren(...Array.from({length:48},()=>{
                const p = document.createElement('p');p.textContent = 'A previous change in this conversation.';return p;
              }));
              $('detail-summary-chat').hidden = false;
              const scroller = getSheetInner('detail-sheet').querySelector('.detail-summary-page');
              const target = thread.firstElementChild;
              scroller.scrollTop = 100;
              const reading = summaryTestDrag(target,0,-40);
              scroller.scrollTop = 0;
              const top = summaryTestDrag(target,0,40);
              scroller.scrollTop = scroller.scrollHeight;
              const bottom = summaryTestDrag(target,0,-40);
              scroller.scrollTop = 100;
              return {reading,top,bottom,background:summaryTestDrag(document.body,0,-40),
                header:summaryTestDrag($('detail-head-card'),0,-40),
                composer:summaryTestDrag($('detail-ask-input'),0,-40)};
            });
            assert.equal(gestures.reading,false,'conversation remains scrollable');
            for(const name of ['top','bottom','background','header','composer'])assert.equal(gestures[name],true,`${name} cannot pan document underneath detail`);
            await page.locator('#detail-ask-input').tap();
            await page.locator('#detail-ask-input').fill('Make this 40 minutes');
            const baseline = await page.evaluate(()=>{
              const header = $('detail-head-card').getBoundingClientRect();
              window.summaryFocusScrolls = 0;
              window.summaryScrollToEnd = detailSummaryScrollToEnd;
              detailSummaryScrollToEnd = ()=>{summaryFocusScrolls++;summaryScrollToEnd();};
              return {top:header.top,height:header.height};
            });
            const sample = async(height,offsetTop=0,duplicate=false)=>{
              if(mode==='android-app')await page.setViewportSize({width:390,height});
              return page.evaluate(async ({height,offsetTop,duplicate})=>{
                visualViewport.height = duplicate ? height-300 : height;
                visualViewport.offsetTop = offsetTop;
                visualViewport.dispatchEvent(new Event('resize'));
                visualViewport.dispatchEvent(new Event('scroll'));
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
                const inner = getSheetInner('detail-sheet');
                return {header:$('detail-head-card').getBoundingClientRect().toJSON(),
                  shell:$('detail-sheet').getBoundingClientRect().toJSON(),
                  coversHome:Boolean(document.elementFromPoint(20,20)?.closest('#detail-sheet')),
                  dock:inner.querySelector('.sheet-search-dock').getBoundingClientRect().toJSON(),
                  input:$('detail-ask-input').getBoundingClientRect().toJSON(),
                  send:$('detail-ask-send').getBoundingClientRect().toJSON(),
                  typing:inner.classList.contains('detail-ask-typing'),focus:document.activeElement.id,
                  text:$('detail-ask-input').value,scrolls:summaryFocusScrolls};
              },{height,offsetTop,duplicate});
            };
            const steps = mode==='pwa' ? [[650,38],[480,96]] : [[650,0],[480,0]];
            for(const [height,offsetTop] of steps){
              const frame = await sample(height,offsetTop);
              const ctx = `${engine.name()} ${mode} minimal=${minimal} at ${height}/${offsetTop}`;
              assert.ok(frame.coversHome,`${ctx}: viewport panning never exposes Home above detail`);
              assert.equal(frame.shell.top,0,`${ctx}: opaque cover stays at layout origin`);
              assert.ok(Math.abs(frame.header.top-offsetTop-baseline.top)<=1,`${ctx}: header stays at visible top`);
              assert.equal(frame.header.height,baseline.height,`${ctx}: header retains its size`);
              assert.ok(Math.abs(frame.dock.bottom-(height+offsetTop))<=1,`${ctx}: dock meets keyboard once: ${JSON.stringify(frame.dock)}`);
              assert.ok(frame.input.top>=frame.header.bottom,`${ctx}: composer clears header`);
              assert.ok(frame.send.top>=frame.input.bottom-1 && frame.send.bottom<=height+offsetTop && frame.send.height>0,`${ctx}: next action is visible beneath wide input`);
              const toggle = await page.evaluate(()=>({
                rect:$('detail-search-toggle').getBoundingClientRect().toJSON(),
                label:getComputedStyle($('detail-search-toggle').querySelector('span')).display
              }));
              assert.equal(toggle.label,'none',`${ctx}: typing bar shows only the search icon`);
              assert.ok(toggle.rect.width<=40 && toggle.rect.height<=40,`${ctx}: icon-only search toggle stays compact`);
              assert.equal(frame.focus,'detail-ask-input',`${ctx}: focus survives viewport changes`);
              assert.equal(frame.text,'Make this 40 minutes');
              assert.equal(frame.scrolls,0,`${ctx}: focus never triggers delayed conversation jump`);
              if(mode==='android-app'){
                const transient = await sample(height,0,true);
                assert.ok(Math.abs(transient.dock.bottom-height)<=1,'native app ignores duplicate visual keyboard inset');
                assert.equal(transient.header.height,baseline.height);
              }
            }
            await rAF2(page);
            assert.equal(await page.evaluate(()=>summaryFocusScrolls),0,'no late focus scroll after keyboard settles');
            if(process.env.SAVE_UI_SCREENSHOTS === '1'){
              fs.mkdirSync('test-results',{recursive:true});
              await page.screenshot({path:`test-results/summary-keyboard-${engine.name()}-${mode}-${minimal?'minimal':'full'}.png`});
            }
            await page.locator('#detail-ask-input').blur();
            for(const height of [530,844]){
              const frame = await sample(height);
              assert.equal(frame.typing,height<844,'compact controls remain until keyboard finishes closing');
              const clearance = height===844 ? 34 : 0;
              assert.ok(Math.abs(frame.dock.bottom-(height-clearance))<=1,`closing dock stays at its keyboard/safe edge: ${JSON.stringify(frame.dock)}`);
            }
            await page.evaluate(()=>{detailSummaryScrollToEnd=summaryScrollToEnd;$('detail-ask-input').value='';syncDetailSummaryDock();});
            await page.locator('#detail-ask-input').tap();
            assert.equal(await page.evaluate(()=>getSheetInner('detail-sheet').classList.contains('detail-ask-typing')),true,'tapping composer enters typing layout immediately');
            await page.waitForFunction(()=>{
              const h = $('detail-ask-input').getBoundingClientRect().height;
              return getSheetInner('detail-sheet').classList.contains('detail-ask-typing') && h >= 34 && h < 52;
            });
            assert.ok(await page.locator('#detail-head-card').evaluate(el=>el.getBoundingClientRect().height < 48),'typing collapses item header to compact Editing bar');
            assert.equal(await page.locator('.detail-ask-editing-label').isVisible(),true,'compact header shows Editing label');
            assert.equal(await page.locator('.detail-summary-entry').isVisible(),false,'typing hides Item settings intro heading');
            const empty = await sample(530);
            assert.equal(await page.locator('#detail-ask-guides').isVisible(),false,'empty focus does not open suggestions card');
            await page.locator('#detail-search-toggle').tap();
            assert.equal(await page.evaluate(()=>({
              searchOpen:getSheetInner('detail-sheet').classList.contains('detail-search-open'),
              typing:getSheetInner('detail-sheet').classList.contains('detail-ask-typing'),
              active:document.activeElement.id
            })).then(s=>s.searchOpen && !s.typing && s.active==='detail-search-input'),true,'tapping search icon switches cleanly from composer to search');
            await page.evaluate(()=>setDetailSearchOpen(false,false));
            await page.locator('#detail-ask-input').tap();
            await page.locator('#detail-ask-input').blur();
            const closingEmpty = await sample(530);
            assert.equal(closingEmpty.dock.height,empty.dock.height,'empty composer stays stable during keyboard dismissal');
            await sample(844);
            assert.equal(await page.evaluate(()=>scrollY),await page.evaluate(()=>summaryHomeScroll),`${engine.name()} ${mode} minimal=${minimal}: preserves Home position`);
            await page.evaluate(()=>closeDetail());
            assert.equal(await page.evaluate(()=>scrollY),await page.evaluate(()=>summaryHomeScroll),'closing detail restores Home position');
          }
        }
        assert.deepEqual(errors,[]);
      }finally{await page.close();}
    }

    console.log('PASS keyboard layout: search/detail docks, staggered Android frames, and full/minimal Summary keyboard geometry');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
