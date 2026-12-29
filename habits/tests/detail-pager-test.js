// Detail pager: Summary pill navigation & pinned tab strip, native horizontal
// swipe/wheel & minimal 2-column strip, and clear-or-close / motion / safe-area refinements.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {chromium,webkit,devices} = require('playwright');
const {BASE,baseHabit,waitForAssistant} = require('./helpers/planner-test-helpers');

async function rAF2(page){
  await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
}

async function runTabState(browser, name){
  const page = await browser.newPage({...devices['iPhone X'],serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    const item = baseHabit({hid:'cold-prayer',name:'Dhuhr',priority:0,durationMinutes:60,
      allowedTimeStartAnchor:'dhuhr',allowedTimeEndAnchor:'asr',minGapMinutes:25,topics:['prayer']});
    await page.addInitScript(item=>{
      localStorage.setItem('tings_v2',JSON.stringify([item]));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,localAssistant:true,
        localAssistantProvider:'needle',agendaOptimizer:false,showWeekOnHome:false}));
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
    },item);
    const visiblePanels = ()=>page.evaluate(()=>[...document.querySelectorAll('.detail-pager > .detail-page')]
      .filter(panel=>{const r=panel.getBoundingClientRect(),p=panel.parentElement.getBoundingClientRect();return r.width && r.right>p.left+1 && r.left<p.right-1;}).map(panel=>panel.dataset.detailNav));
    const waitPanel = async nav=>{
      await page.waitForFunction(nav=>{
        const panels = [...document.querySelectorAll('.detail-pager > .detail-page')]
          .filter(panel=>{const r=panel.getBoundingClientRect(),p=panel.parentElement.getBoundingClientRect();return r.width && r.right>p.left+1 && r.left<p.right-1;}).map(panel=>panel.dataset.detailNav);
        return panels.length === 1 && panels[0] === nav;
      },nav,{timeout:5000});
      await rAF2(page);
    };

    await page.goto(BASE,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    await page.locator('#list .ting-name').filter({hasText:'Dhuhr'}).first().tap();
    await page.locator('#detail-summary [data-summary-field="allowedWindow"]').waitFor();
    const summaryTab = page.locator('.detail-page-tab[aria-label="summary"]');
    const historyTab = page.locator('.detail-page-tab[aria-label="history"]');
    await historyTab.tap();
    await waitPanel('calendar');
    assert.deepEqual(await visiblePanels(),['calendar'],`${name}: the second tab fills the pager after opening detail`);
    assert.equal(await page.locator('.detail-pager').evaluate(el=>getComputedStyle(el).scrollSnapType),'x mandatory',
      `${name}: tab jumps keep native horizontal scroll-snap active`);
    await summaryTab.tap();
    await waitPanel('summary');
    await rAF2(page);
    await summaryTab.tap({trial:true});
    const summaryStart = await summaryTab.boundingBox();
    await page.locator('.detail-dots').evaluate(bar=>{bar.scrollLeft = bar.scrollWidth;});
    await rAF2(page);
    const frozen = await summaryTab.evaluate(tab=>{
      const rect = tab.getBoundingClientRect(), bar = tab.parentElement;
      const hit = document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
      return {x:rect.x,scrolled:bar.scrollLeft>0,clickable:tab.contains(hit)};
    });
    assert.ok(frozen.scrolled && frozen.clickable && Math.abs(frozen.x-summaryStart.x)<1,
      `${name}: Summary stays fixed and tappable when the tab strip is scrolled to the end`);
    await page.locator('.detail-page-tab[aria-label="actions"]').tap();
    await page.keyboard.press('ArrowLeft');
    await rAF2(page);
    const besideSummary = await page.locator('.detail-page-tab.on').evaluate(tab=>{
      const pinned = tab.parentElement.querySelector('[data-detail-pinned]');
      const rect = tab.getBoundingClientRect(), bar = tab.parentElement.getBoundingClientRect();
      return rect.left>=pinned.getBoundingClientRect().right && rect.right<=bar.right+1;
    });
    assert.ok(besideSummary,`${name}: keyboard navigation keeps the selected tab clear of Summary`);
    await summaryTab.tap();
    await waitPanel('summary');
    assert.deepEqual(await visiblePanels(),['summary'],'the pinned Summary tab opens its panel');

    await page.evaluate(()=>{
      window.detailTabExpected='summary';window.detailTabFrameErrors=[];
      document.addEventListener('click',event=>{
        const pill = event.target.closest('[data-summary-field]');
        const tab = event.target.closest('.detail-page-tab[data-detail-page]');
        if(pill){
          const selector = assistantFocusDetailSelector(pill.dataset.summaryField,assistantFocusSummarySession(detailSummaryRecord()));
          detailTabExpected = document.querySelector(selector).closest('.detail-page').dataset.detailNav;
        }else if(tab)detailTabExpected = visibleDetailPages(detailSummaryPager)[Number(tab.dataset.detailPage)].dataset.detailNav;
      },true);
      const sample = ()=>{
        if($('detail-sheet').classList.contains('open') || getPane()?.dataset.activeSheet==='detail-sheet'){
          const panels = [...detailSummaryPager.querySelectorAll('.detail-page')]
            .filter(panel=>{const r=panel.getBoundingClientRect(),p=panel.parentElement.getBoundingClientRect();return r.width && r.right>p.left+1 && r.left<p.right-1;}).map(panel=>panel.dataset.detailNav);
          if(panels.length!==1 || panels[0]!==detailTabExpected)detailTabFrameErrors.push({expected:detailTabExpected,panels});
        }
        requestAnimationFrame(sample);
      };
      requestAnimationFrame(sample);
    });

    const pills = await page.evaluate(()=>{
      const session = assistantFocusSummarySession(detailSummaryRecord());
      return [...$('detail-summary').querySelectorAll('[data-summary-field]')].map(button=>{
        const field = button.dataset.summaryField;
        const selector = assistantFocusDetailSelector(field,session);
        return {field,selector,nav:document.querySelector(selector).closest('.detail-page').dataset.detailNav};
      }).sort((a,b)=>(b.field==='allowedWindow')-(a.field==='allowedWindow'));
    });
    assert.ok(pills.length>=5,'fixture covers different destinations and the recorded prayer window');
    for(const pill of pills){
      await page.locator(`#detail-summary [data-summary-field="${pill.field}"]`).tap();
      await waitPanel(pill.nav);
      assert.deepEqual(await visiblePanels(),[pill.nav],`${name}: ${pill.field} renders its panel`);
      assert.equal(await page.locator(`.detail-page-tab[aria-controls="${await page.locator(`[data-detail-nav="${pill.nav}"]`).getAttribute('id')}"]`).getAttribute('aria-selected'),'true');
      const bounds = await page.locator(pill.selector).evaluate(target=>{
        const rect = target.getBoundingClientRect(), host = target.closest('.detail-page').getBoundingClientRect();
        return {left:rect.left>=host.left-1,right:rect.right<=host.right+1,vertical:rect.top<host.bottom && rect.bottom>host.top};
      });
      assert.ok(bounds.left && bounds.right && bounds.vertical,`${pill.field} is visible, rather than a blank panel`);
      await page.evaluate(()=>{visualViewport.dispatchEvent(new Event('resize'));});
      await rAF2(page);
      assert.deepEqual(await visiblePanels(),[pill.nav],`${pill.field} survives viewport changes`);
      if(await page.evaluate(()=>getSheetInner('detail-sheet').classList.contains('detail-field-editing'))){
        await page.evaluate(()=>document.activeElement?.blur?.());
        await page.waitForFunction(()=>!getSheetInner('detail-sheet').classList.contains('detail-field-editing'));
      }
      await page.locator('.detail-page-tab[aria-label="summary"]').tap();
      await waitPanel('summary');
    }
    assert.deepEqual(await page.evaluate(()=>detailTabFrameErrors),[],`${name}: every animation frame keeps the requested panel visible`);
    await page.locator('#detail-cool').tap();

    // Landscape short viewports
    await page.setViewportSize({width:812,height:375});
    await page.waitForFunction(()=>window.innerWidth===812 && window.innerHeight===375 && Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await rAF2(page);
    await page.locator('#list .ting-name').filter({hasText:'Dhuhr'}).first().tap();
    await page.locator('#detail-summary').waitFor({state:'visible'});
    assert.equal(await page.locator('.detail-page-nav').isVisible(),true,'short landscape keeps tab navigation available');
    await page.locator('.detail-page-tab[aria-label="name & type"]').tap();
    await waitPanel('identity');
    await page.setViewportSize({width:812,height:280});
    await rAF2(page);
    assert.equal(await page.locator('.detail-page-nav').isVisible(),true,'very short panes keep icon tabs available');
    await page.locator('.detail-page-tab[aria-label="summary"]').tap();
    await waitPanel('summary');
    assert.deepEqual(await page.evaluate(()=>detailTabFrameErrors),[],`${name}: landscape frames keep the requested panel visible`);
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}

async function runSwipe(browser, name, phone){
  const page = await browser.newPage({...phone ? devices['iPhone X'] : {viewport:{width:1440,height:1000}},serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.addInitScript(item=>{
      localStorage.setItem('tings_v2',JSON.stringify([item]));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,localAssistant:true,
        localAssistantProvider:'needle',agendaOptimizer:false,showWeekOnHome:false}));
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
    },baseHabit({hid:'native-scroll',name:'Walk',priority:0,durationMinutes:40,allowedWeekdays:[1,3,5]}));
    const client = phone && name==='chromium' ? await page.context().newCDPSession(page) : null;
    const pager = page.locator('.detail-pager');
    const select = key=>page.evaluate(key=>scrollDetailToNav(key),key);
    const settled = async key=>{
      await page.waitForFunction(key=>{
        const pager = getSheetInner('detail-sheet').querySelector('.detail-pager');
        const i = detailIsSingleView() ? Number(key !== 'summary') : detailPageIndexByNav(key);
        return detailCurrentNav()===key && Math.abs(pager.scrollLeft-i*pager.clientWidth)<1;
      },key,{timeout:5000});
      await rAF2(page);
      assert.equal(await page.evaluate(()=>detailCurrentNav()),key,'settled tab does not bounce back');
    };
    async function dragOn(selector,dx){
      const box = await page.locator(selector).boundingBox();assert.ok(box,selector);
      const checkHeight = selector === '.detail-summary-page' && await page.evaluate(()=>!detailIsSingleView());
      const startHeight = checkHeight && await pager.evaluate(el=>el.clientHeight);
      const from = {x:box.x+box.width*.6,y:box.y+Math.min(box.height/2,40)};
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{...from,id:1,radiusX:1,radiusY:1}]});
      // Pace the gesture like a real drag (16ms/step): a compressed flick gets
      // claimed by the inner scroller and the single-view swipe snaps back.
      for(let step=1;step<=14;step++){
        await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:from.x+dx*step/14,y:from.y,id:1,radiusX:1,radiusY:1}]});
        await new Promise(r=>setTimeout(r,16));
        if(step===7)assert.ok(await pager.evaluate(el=>Math.abs(el.scrollLeft/el.clientWidth-Math.round(el.scrollLeft/el.clientWidth))>.02),
          'content follows the finger before release');
      }
      if(checkHeight){
        assert.equal(await pager.evaluate(el=>el.clientHeight),startHeight,
          'Summary keeps the same pager height throughout the drag to History');
        assert.equal(await page.locator('.detail-page-tab.on').getAttribute('aria-label'),'history',
          'navbar highlight updates immediately once the drag crosses halfway');
      }
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }
    async function move(direction,key,selector='.detail-summary-note'){
      if(client)await dragOn(selector,-direction*220);
      else if(!phone){
        const box = await pager.boundingBox();await page.mouse.move(box.x+box.width*.65,box.y+80);
        await page.mouse.wheel(direction*await pager.evaluate(el=>el.clientWidth),0);
      }else await pager.evaluate((el,direction)=>el.scrollBy({left:direction*el.clientWidth,behavior:'instant'}),direction);
      await settled(key);
    }

    await page.goto(BASE,{waitUntil:'load'});
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    // Snapping a hidden strip lets WebKit park it on another tab during load.
    if(phone)assert.equal(await pager.evaluate(el=>getComputedStyle(el).scrollSnapType),'none','a closed sheet does not snap');
    await page.evaluate(()=>openDetail(0));
    await page.locator('#detail-summary [data-summary-field]').first().waitFor();
    await settled('summary');
    assert.equal(await pager.evaluate(el=>getComputedStyle(el).overflowX),'auto');
    assert.ok(await pager.evaluate(el=>el.scrollWidth>el.clientWidth*5),'real horizontal strip renders adjacent panels');

    await select('schedule');await settled('schedule');
    const heading = page.locator('#detail-rhythm-disclosure > summary');
    const open = await heading.evaluate(el=>el.parentElement.open);
    await move(1,'availability','#detail-rhythm-disclosure > summary');
    assert.equal(await heading.evaluate(el=>el.parentElement.open),open);
    await select('schedule');await settled('schedule');
    await heading.click();assert.equal(await heading.evaluate(el=>el.parentElement.open),!open);
    await heading.click();assert.equal(await heading.evaluate(el=>el.parentElement.open),open);

    await select('summary');await settled('summary');
    if(client){
      await waitForAssistant(page);
      await page.evaluate(()=>{assistantNeedleCanSend=()=>true;syncDetailSummaryDock();});
      await page.locator('#detail-ask-input').waitFor({state:'visible'});
    }
    await move(1,'calendar','.detail-summary-page');
    await move(-1,'summary','.detail-calendar-page');
    await page.locator('#detail-summary [data-summary-field="priority"]').click();
    await settled('effort');
    await page.evaluate(()=>{visualViewport.dispatchEvent(new Event('resize'));});
    await settled('effort');
    const size = page.viewportSize();
    await page.setViewportSize({...size,height:size.height-100});await settled('effort');
    await page.setViewportSize({width:size.width+60,height:size.height});await settled('effort');
    await page.setViewportSize(size);await settled('effort');

    await select('identity');await settled('identity');
    await page.evaluate(()=>{
      const host = document.createElement('div');host.id = 'native-list-fixture';
      host.style.cssText = 'height:160px;overflow-x:auto;overflow-y:hidden;overscroll-behavior-x:contain';
      host.innerHTML = '<div style="width:900px;height:150px;background:#eee">Scrollable list</div>';
      document.querySelector('[data-detail-nav="identity"]').prepend(host);
    });
    if(client){
      const box = await page.locator('#native-list-fixture').boundingBox();
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:box.x+220,y:box.y+50,id:1}]});
      for(let i=1;i<=8;i++)await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:box.x+220-i*18,y:box.y+50,id:1}]});
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }else if(!phone){
      await page.locator('#native-list-fixture').hover();await page.mouse.wheel(200,0);
    }else await page.locator('#native-list-fixture').evaluate(el=>el.scrollLeft=200);
    await settled('identity');
    assert.ok(await page.locator('#native-list-fixture').evaluate(el=>el.scrollLeft>0),'nested list scrolls independently');
    await page.locator('#native-list-fixture').evaluate(el=>el.remove());
    await page.evaluate(()=>closeDetail());

    // Minimal mode 2-column strip
    await page.evaluate(()=>{setMinimalMode(true);openDetail(0);});
    // The entry motion defers the pager's realign callback: a move made while
    // the sheet is still entering gets its scroll swallowed by the deferred
    // align() and snaps back. Wait out the entry, then let its callbacks flush.
    await page.waitForFunction(()=>{
      const pager=getSheetInner('detail-sheet').querySelector('.detail-pager');
      return pager && getComputedStyle(pager).overscrollBehaviorX==='none'
        && Math.abs(pager.scrollWidth-2*pager.getBoundingClientRect().width)<1
        && !isSheetEntering('detail-sheet');
    },{timeout:3000});
    await rAF2(page);
    assert.equal(await pager.evaluate(el=>getComputedStyle(el).overscrollBehaviorX),'none','minimal strip disables horizontal spring-back');
    await move(1,'schedule','.detail-summary-page');
    assert.equal(await page.evaluate(()=>detailMinimalView()),'settings');
    assert.ok(await pager.evaluate(el=>Math.abs(el.scrollWidth-2*el.getBoundingClientRect().width)<1),'minimal strip ends exactly at Settings');
    if(client){
      const box = await pager.boundingBox(), x = box.x+box.width*.65, y = box.y+40;
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      for(let i=1;i<=8;i++){
        await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x-i*14,y,id:1}]});
        assert.ok(await pager.evaluate(el=>Math.abs(el.scrollLeft-(el.scrollWidth-el.clientWidth))<1),'outward drag cannot overshoot Settings');
      }
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    }else if(!phone){
      const box = await pager.boundingBox();await page.mouse.move(box.x+box.width*.65,box.y+40);
      await page.mouse.wheel(await pager.evaluate(el=>el.clientWidth),0);
    }else await pager.evaluate(el=>el.scrollBy({left:el.clientWidth,behavior:'instant'}));
    await settled('schedule');
    assert.ok(await page.locator('.detail-minimal-settings').evaluate(el=>el.scrollHeight>el.clientHeight),'settings scroll vertically');
    await move(-1,'summary','#detail-rhythm-disclosure > summary');
    await page.evaluate(()=>scrollDetailToNav('identity','smooth'));
    await page.waitForFunction(()=>(document.querySelector('.detail-minimal-settings')?.scrollTop||0)>0,{timeout:3000});
    await page.evaluate(()=>{setMinimalMode(false);scrollDetailToNav('summary');});
    await settled('summary');
    assert.equal(await pager.evaluate(el=>getComputedStyle(el).overscrollBehaviorX),'contain','regular mode keeps its existing scroll behavior');
    assert.equal(await page.locator('.detail-minimal-settings').count(),0,'regular mode restores original panels');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}

async function runRefinements(browser, name, profile, safeBottom){
  const page = await browser.newPage({...profile,serviceWorkers:'block'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  try{
    await page.addInitScript(({item,safeBottom})=>{
      localStorage.setItem('tings_v2',JSON.stringify([item]));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({localAssistant:true,
        localAssistantProvider:'needle',minimalMode:false,agendaOptimizer:false,showWeekOnHome:false}));
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
      document.addEventListener('DOMContentLoaded',()=>document.documentElement.style.setProperty('--safe-area-inset-bottom',`${safeBottom}px`));
    },{item:baseHabit({hid:'motion',name:'Walk',durationMinutes:20}),safeBottom});
    await page.goto(BASE,{waitUntil:'load'});
    await waitForAssistant(page);
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    const settle = ()=>page.waitForFunction(()=>[sheetEnterMotions.get($('detail-sheet'))]
      .every(motion=>!motion || motion.playState !== 'running'),null,{timeout:5000});
    const input = page.locator('#detail-ask-input');
    const close = page.locator('#detail-cool');
    const before = await page.evaluate(()=>load());

    for(const minimal of [false,true]){
      await page.evaluate(minimal=>{setMinimalMode(minimal);openDetail(0);assistantNeedleCanSend=()=>true;syncDetailSummaryDock();},minimal);
      assert.equal(await page.evaluate(()=>sheetEnterMotions.get($('detail-sheet'))?.playState),'running','phone page slides in');
      assert.equal(await page.evaluate(()=>$('detail-sheet').getBoundingClientRect().left),0,'the opaque cover stays in place during entry');
      await settle();
      const gap = await page.evaluate(()=>innerHeight-getSheetInner('detail-sheet').querySelector('.sheet-search-dock').getBoundingClientRect().bottom);
      assert.ok(Math.abs(gap-Math.max(16,safeBottom))<1,`${name}: consistent resting clearance (${gap})`);
      if(process.env.SAVE_UI_SCREENSHOTS === '1'){
        fs.mkdirSync('test-results/detail-refinements',{recursive:true});
        await page.screenshot({path:`test-results/detail-refinements/${name}-${minimal?'minimal':'full'}.png`});
      }
      await input.fill('Make each session 30 minutes');
      await page.evaluate(()=>{detailSummaryBubble('say','Kept conversation');detailSummarySetTag('Duration');syncDetailSummaryDock();});
      const draft = await page.evaluate(()=>detailSummaryDraft());
      assert.equal(await close.getAttribute('aria-label'),'clear change');
      await close.tap();await settle();
      assert.equal(await input.isVisible(),true,'X keeps the composer available');
      assert.equal(await input.inputValue(),'','X clears typed text');
      assert.equal(await page.locator('#detail-ask-tag').isVisible(),false,'X clears the selected setting tag');
      assert.equal(await page.locator('#detail-summary-chat').isVisible(),true,'clearing preserves the conversation');
      assert.match(await page.locator('#detail-summary-thread').textContent(),/Kept conversation/);
      assert.equal(await page.evaluate(()=>$('detail-sheet').classList.contains('open')),true,'clearing keeps details open');
      assert.equal(await close.getAttribute('aria-label'),'close details');
      await page.locator('#detail-search-toggle').tap();
      await close.tap();
      assert.equal(await input.isVisible(),true);
      await page.evaluate(draft=>detailSummaryComposer(draft),draft);
      const originalBox = await input.boundingBox();
      const motion = await page.evaluate(minimal=>{
        if(minimal)showDetailMinimalTab('settings');else scrollDetailToNav('schedule','smooth');
        return {nav:detailCurrentNav()};
      },minimal);
      assert.deepEqual(await input.boundingBox(),originalBox,'composer stays in place across tabs');
      assert.equal(await page.evaluate(()=>detailSummaryDraft()),draft);
      if(!minimal){
        assert.equal(motion.nav,'schedule','ordinary tab taps select their destination');
        assert.ok(await page.locator('.detail-pager').evaluate(el=>Math.abs(el.scrollLeft-detailPageIndexByNav('schedule')*el.clientWidth)<1),'ordinary tab taps land at the native snap position');
      }
      await page.evaluate(()=>scrollDetailToNav('summary','smooth'));
      assert.deepEqual(await input.boundingBox(),originalBox,'returning to Summary keeps the same composer');
      await page.evaluate(minimal=>{
        if(minimal){showDetailMinimalTab('summary');showDetailMinimalTab('settings');showDetailMinimalTab('summary');}
        else{scrollDetailToNav('identity','smooth');scrollDetailToNav('summary','smooth');}
      },minimal);
      await settle();
      assert.equal(await page.evaluate(()=>detailCurrentNav()),'summary');
      assert.ok(await page.locator('.detail-pager').evaluate(el=>Math.abs(el.scrollLeft)<1),'rapid tab selections finish on Summary');
      const focused = await page.evaluate(()=>{
        const settings = visibleDetailPages(getSheetInner('detail-sheet').querySelector('.detail-pager'))
          .find(p=>p.dataset.detailNav !== 'summary').dataset.detailNav;
        scrollDetailToNav(settings,'auto');scrollDetailToNav('summary','smooth');
        $('detail-ask-input').focus({preventScroll:true});
        return {panel:document.querySelector('.detail-pager').getAnimations()[0]?.playState,dock:document.querySelector('.detail-bottom-bar').getAnimations()[0]?.playState,
          transform:getComputedStyle(getSheetInner('detail-sheet').querySelector('.sheet-search-dock')).transform};
      });
      assert.notEqual(focused.panel,'running','focused fields stop panel motion');
      assert.notEqual(focused.dock,'running','typing stops dock morphing before the keyboard opens');
      assert.equal(focused.transform,'none','the focused composer has its final full-size geometry');
      await input.blur();
      assert.equal(await page.evaluate(()=>appBackPlan().signature),'detail-draft');
      if(minimal)await page.evaluate(()=>appBackPlan().run());
      else{
        await page.goBack();
        await page.waitForFunction(()=>!detailSummaryDraft() && !appBackHistoryCleaning);
      }
      await settle();
      assert.equal(await page.evaluate(()=>$('detail-sheet').classList.contains('open')),true,'Back returns to the item before leaving details');
      assert.equal(await input.inputValue(),'','Back clears the pending message too');
      await close.tap();
      assert.equal(await page.evaluate(()=>$('detail-sheet').classList.contains('open')),false,'X with an empty box leaves details in one tap');
      assert.deepEqual(await page.evaluate(()=>load()),before,'navigation never saves');
    }

    const pan = await page.evaluate(()=>{
      const descriptor = Object.getOwnPropertyDescriptor(window,'visualViewport');
      const viewport = new EventTarget();
      Object.assign(viewport,{height:document.documentElement.clientHeight,offsetTop:380,scale:1});
      Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
      try{
        openDetail(0);updateKeyboardLift();
        const stale = document.documentElement.style.getPropertyValue('--detail-viewport-top');
        viewport.height -= 300;viewport.offsetTop = 60;updateKeyboardLift();
        const keyboard = document.documentElement.style.getPropertyValue('--detail-viewport-top');
        viewport.height = document.documentElement.clientHeight;updateKeyboardLift();
        const restored = document.documentElement.style.getPropertyValue('--detail-viewport-top');
        return {stale,keyboard,restored};
      }finally{
        if(descriptor)Object.defineProperty(window,'visualViewport',descriptor);
        else delete window.visualViewport;
        closeDetail();updateKeyboardLift();
      }
    });
    assert.deepEqual(pan,{stale:'0px',keyboard:'60px',restored:'0px'},'entry ignores stale pans and preserves real keyboard positioning');
    const closed = await page.evaluate(()=>{
      openDetail(0);assistantNeedleCanSend=()=>true;syncDetailSummaryDock();
      scrollDetailToNav('schedule','smooth');closeDetail();
      return {panel:document.querySelector('.detail-pager').getAnimations()[0]?.playState,dock:document.querySelector('.detail-bottom-bar').getAnimations()[0]?.playState,
        entry:sheetEnterMotions.get($('detail-sheet'))?.playState};
    });
    for(const state of Object.values(closed))assert.notEqual(state,'running','closing cancels interrupted motion');

    if(name === 'pixel-7-pro'){
      await page.evaluate(()=>{
        setMinimalMode(false);openDetail(0);detailSummaryReset(detailSummary.hid);syncDetailSummaryDock();
        window.TingsNative={isNative:true,platform:'android'};
        const viewport=new EventTarget();Object.assign(viewport,{height:892,offsetTop:0,scale:1});
        Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
        updateKeyboardLift();
      });
      await settle();await input.focus();
      await page.setViewportSize({width:412,height:540});
      await page.evaluate(()=>{visualViewport.height=190;updateKeyboardLift();});
      const keyboard = await page.locator('.detail-bottom-bar').boundingBox();
      assert.ok(Math.abs(keyboard.y+keyboard.height-540)<1,'Android uses the resized viewport once, with no extra resting gap');
      assert.equal(await close.isVisible(),true,'Close stays available above the keyboard');
      await input.blur();await page.setViewportSize({width:412,height:892});
      await page.evaluate(()=>{visualViewport.height=892;updateKeyboardLift();});
      const restored = await page.locator('.detail-bottom-bar').boundingBox();
      assert.ok(Math.abs(892-restored.y-restored.height-16)<1,'resting clearance returns after Android keyboard closes');
      await page.evaluate(()=>{delete window.TingsNative;closeDetail();});
    }

    await page.emulateMedia({reducedMotion:'reduce'});
    const reduced = await page.evaluate(()=>{
      setMinimalMode(false);openDetail(0);scrollDetailToNav('schedule','smooth');
      return {panel:document.querySelector('.detail-pager').getAnimations()[0]?.playState,dock:document.querySelector('.detail-bottom-bar').getAnimations()[0]?.playState,
        enter:sheetEnterMotions.get($('detail-sheet'))?.playState};
    });
    assert.notEqual(reduced.panel,'running');assert.notEqual(reduced.dock,'running');assert.notEqual(reduced.enter,'running');
    assert.deepEqual(errors,[]);
  }finally{await page.close();}
}

(async()=>{
  const chrom = await chromium.launch();
  try{
    await runTabState(chrom,'chromium');
    await runSwipe(chrom,'chromium',true);
    await runSwipe(chrom,'chromium',false);
    await runRefinements(chrom,'pixel-7-pro',{...devices['Pixel 7'],viewport:{width:412,height:892}},0);
    console.log('PASS chromium detail pager: tab state, phone touch swipe, desktop wheel, UI refinements');
  }finally{await chrom.close();}

  const wk = await webkit.launch();
  try{
    await runTabState(wk,'webkit');
    await runSwipe(wk,'webkit',true);
    await runRefinements(wk,'iphone-x',devices['iPhone X'],34);
    console.log('PASS webkit detail pager: tab state, phone layout/scroll, UI refinements');
  }finally{await wk.close();}
})().catch(error=>{console.error(error);process.exit(1);});
