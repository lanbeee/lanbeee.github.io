const assert = require('node:assert/strict');
const playwright = require('playwright');
const { baseHabit } = require('./helpers/planner-test-helpers');
(async()=>{
  const browserName = ['chromium','firefox','webkit'].includes(process.env.BROWSER) ? process.env.BROWSER : 'chromium';
  const browser = await playwright[browserName].launch();
  try{
    const page = await browser.newPage({viewport:{width:390,height:844},reducedMotion:'reduce',serviceWorkers:'block'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    const rAF2 = ()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,showWeekOnHome:false,agendaOptimizer:false,localAssistant:false,localAssistantSetupVersion:2}));
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'load'});
    await page.evaluate(h=>{save([h,{...h,hid:'search-task',name:'Task',type:'task',dueDate:Date.now()+86400000}]);openDetail(0);},baseHabit({hid:'search-habit',name:'Search fixture'}));
    await rAF2();
    // Hardware-keyboard editing shows actions before a change, without
    // shrinking the content area by removing navigation or the footer.
    await page.setViewportSize({width:1440,height:900});
    await page.waitForFunction(()=>document.body.dataset.paneCount === '3');
    const cleanData=await page.evaluate(()=>load());
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('identity');});
    const desktopHead=await page.locator('.detail-head').boundingBox();
    const desktopField=await page.locator('#detail-habit-message').boundingBox();
    await page.locator('#detail-habit-message').focus();
    assert.ok(await page.locator('#detail-close').isVisible(),'desktop focus shows Cancel before typing');
    assert.ok(await page.locator('#detail-save').isVisible(),'desktop focus shows Save before typing');
    assert.ok(await page.locator('#detail-save').isDisabled());
    assert.ok(await page.locator('.detail-page-nav').isVisible(),'hardware keyboard retains navigation');
    assert.ok(await page.locator('#detail-search-toggle').isVisible(),'hardware keyboard retains the footer');
    assert.deepEqual(await page.locator('.detail-head').boundingBox(),desktopHead);
    assert.deepEqual(await page.locator('#detail-habit-message').boundingBox(),desktopField,'focus does not move the desktop field');
    await page.locator('#detail-close').focus();
    assert.ok(await page.locator('#detail-close').isVisible(),'keyboard focus on Cancel retains clean actions');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#detail-save').isVisible(),false,'closing clears focus actions');
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('identity');});
    await page.locator('#detail-habit-message').fill('Saved directly from focus');
    await page.locator('#detail-save').click();
    assert.equal(await page.evaluate(()=>load()[0].name),'Saved directly from focus','Save commits without a preliminary blur');
    await page.evaluate(data=>{save(data);closeDetail();},cleanData);
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>document.body.dataset.paneCount === '1');
    await page.evaluate(()=>openDetail(0));
    assert.equal(await page.locator('#detail-duration-disclosure').getAttribute('open'),'');
    assert.equal(await page.locator('#detail-logging-disclosure').getAttribute('open'),'');
    assert.equal(await page.locator('#detail-availability-disclosure').getAttribute('open'),'');
    const search=async query=>{
      if(!await page.locator('#detail-search-panel').isVisible())await page.locator('#detail-search-toggle').click();
      await page.locator('#detail-search-input').fill(query);
    };
    const result=label=>page.locator('.detail-search-result').filter({has:page.locator('b',{hasText:label})});
    const choose=async(query,label)=>{await search(query);await result(label).first().click();await rAF2();};
    const original=await page.evaluate(()=>JSON.stringify(load()));
    const tabs=page.locator('.detail-page-tab');
    assert.deepEqual(await tabs.allTextContents(),['summary','history','how often','when & where','weather','time & order','tracking','name & type','actions'],'item editor keeps a tab for each topic');
    const detailsPage=page.locator('[data-detail-nav="identity"]');
    for(const id of ['detail-name-disclosure','detail-appearance-disclosure','detail-priority-disclosure','detail-links-disclosure']){
      assert.equal(await detailsPage.locator('#'+id).count(),1,`${id} belongs to the Item details tab`);
    }
    await tabs.first().focus();await page.keyboard.press('End');
    const lastVisible=await page.evaluate(()=>{
      const bar=document.querySelector('.detail-dots'),tab=bar.querySelector('.detail-page-tab.on');
      const b=bar.getBoundingClientRect(),t=tab.getBoundingClientRect();
      return bar.scrollWidth>bar.clientWidth && bar.scrollLeft>0 && t.left>=b.left-1 && t.right<=b.right+1;
    });
    assert.ok(lastVisible,'keyboard navigation scrolls the selected tab into view');
    await tabs.nth(2).click();await rAF2();
    await tabs.nth(2).focus();await page.keyboard.press('ArrowRight');
    assert.equal(await tabs.nth(3).getAttribute('aria-selected'),'true','arrow keys navigate labeled tabs');
    const navBox=await page.locator('.detail-page-nav').boundingBox();
    const pagerBox=await page.locator('.detail-pager').boundingBox();
    const footerBox=await page.locator('.detail-bottom-bar').boundingBox();
    assert.ok(navBox.y+navBox.height<=pagerBox.y,'navigation sits above the pager');
    // The footer floats over the pager's lower edge like Home's action bar;
    // it must stay anchored to the bottom of the sheet, not push content.
    assert.ok(footerBox.y>=pagerBox.y && footerBox.y+footerBox.height<=845,'the footer floats at the bottom of the sheet');
    assert.equal(await page.locator('.detail-bottom-bar').evaluate(el=>getComputedStyle(el).borderRadius),'28px','detail action bar uses the same round pill as Home');
    assert.ok(await tabs.nth(1).locator('span').isVisible(),'tab labels are visible on a phone');
    const identityTab=page.locator('.detail-page-tab[aria-label="name & type"]');
    await identityTab.click();
    await page.evaluate(()=>{
      const panel=getSheetInner('detail-sheet').querySelector('[data-detail-nav="identity"]');
      panel.querySelectorAll('details').forEach(d=>d.open=true);panel.scrollTop=9999;
    });
    const returnScroll=await page.locator('[data-detail-nav="identity"]').evaluate(el=>el.scrollTop);
    assert.ok(returnScroll>0,'the return-position fixture scrolls');
    await search('weather');
    assert.equal(await page.locator('#detail-cool').getAttribute('aria-label'),'close detail search');
    await page.locator('#detail-search-toggle').click();
    assert.ok(await page.locator('#detail-search-panel').isVisible(),'the search icon focuses search without dismissing it');
    const fieldBox=await page.locator('.detail-bottom-bar .detail-search-control').boundingBox();
    assert.ok(fieldBox.y>=0 && fieldBox.y<100,'search opens at the top');
    assert.equal(await page.locator('#detail-head-card').isVisible(),false);
    const radius=await page.locator('.detail-bottom-bar .detail-search-control').evaluate(el=>parseFloat(getComputedStyle(el).borderRadius));
    assert.ok(radius>=fieldBox.height/2,'search container is a rounded pill');
    assert.equal(await page.locator('.detail-bottom-bar .detail-search-control').evaluate(el=>getComputedStyle(el).boxShadow),'none','focused search stays flat like Home');
    const dock=await page.locator('.detail-bottom-bar').boundingBox();
    assert.ok(dock.y+dock.height<=(await page.locator('#detail-search-scroll').boundingBox()).y,'search stays above results');
    await page.locator('#detail-cool').click();
    assert.equal(await identityTab.getAttribute('aria-selected'),'true','X returns to the same detail tab');
    assert.equal(await page.locator('[data-detail-nav="identity"]').evaluate(el=>el.scrollTop),returnScroll,'X restores the detail scroll position');
    assert.equal(await page.locator('#detail-search-input').isVisible(),false);
    await search('weather');await page.locator('#detail-cool').click();
    assert.equal(await page.evaluate(()=>detailIdx),0,'X dismisses search without closing the item');
    assert.equal(await page.locator('#detail-search-panel').isVisible(),false);
    assert.equal(await page.locator('#detail-cool').getAttribute('aria-label'),'close details');
    await page.locator('#detail-cool').click();
    assert.equal(await page.evaluate(()=>detailIdx),null,'X closes the item outside search');
    assert.equal(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open')),false);
    await page.evaluate(()=>openDetail(0));await rAF2();
    await search('duraton');
    assert.ok(await result('Duration').count()>0,'single-letter typo finds duration');
    await page.evaluate(()=>openDetail(0));
    assert.equal(await page.locator('#detail-search-input').inputValue(),'duraton','refresh preserves a live query');
    assert.ok(await page.locator('#detail-search-panel').isVisible());
    await choose('late DAYS','Delay allowance');
    assert.equal(await page.locator('#detail-flexibility-disclosure').getAttribute('open'),'');
    assert.ok(await page.locator('#detail-delay-allowance').isVisible());
    await choose('best hours','Preferred time window');
    assert.equal(await page.locator('#detail-schedule-preferred').getAttribute('hidden'),null);
    await choose('preferred places','Place preferences');
    assert.equal(await page.evaluate(()=>detailScheduleView),'preferred');
    await choose('minimum chunk','Minimum chunk');
    assert.equal(await page.locator('#detail-breakable').getAttribute('aria-pressed'),'false');
    assert.ok(await page.locator('#detail-breakable').isVisible());
    await choose('emoji color','Emoji background');
    assert.ok(await page.locator('#detail-emoji-bg').isVisible());
    await choose('weight','Log a value or note');
    assert.ok(await page.locator('#detail-track-value').isVisible());
    await search('<script>alert(1)</script>');
    assert.equal(await page.locator('.detail-search-result').count(),0);
    assert.ok((await page.locator('#detail-search-status').textContent()).includes('No matching'));
    await page.locator('#detail-search-clear').click();
    assert.ok(await page.locator('.detail-search-result').count()>40);
    await page.locator('#detail-search-input').fill('duration');
    await page.locator('#detail-search-input').press('ArrowDown');
    assert.ok(await page.locator('.detail-search-result').first().evaluate(el=>document.activeElement===el));
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#detail-duration').isVisible());
    assert.equal(await page.evaluate(()=>JSON.stringify(load())),original,'search must not mutate data');
    // Match quality table: substitution, transposition, accents, plurals.
    for(const [query,label] of [
      ['wether','Show weather'],['waether','Show weather'],['caléndar','Calendar history'],
      ['medicines','Minimum gap between sessions'],['sessions','Minimum gap between sessions']
    ]){
      await search(query);
      assert.ok(await result(label).count(),`${query} → ${label}`);
    }
    await search('weather');
    assert.equal(await page.locator('#detail-search-results .detail-search-result').first().locator('b').textContent(),'Weather guidance','weather guidance leads weather results');
    assert.ok(await page.locator('#detail-search-results mark').first().isVisible(),'matched words are marked');
    // Dynamic rows index selected content only: an unselected partner option
    // must not surface every order-link row.
    await page.evaluate(()=>{
      const items = load();
      items.push({...items[0],hid:'search-unlinked',name:'Zzyxx Unlinked'});
      items[0].scheduleLinks = [{anchorHid:'search-task',direction:'before',adjacency:'direct',requireSameDay:false}];
      save(items);openDetail(0);
    });
    await search('Zzyxx Unlinked');
    assert.equal(await page.locator('.detail-search-result').count(),0,'unselected partner options stay unindexed');
    await search('Task');
    assert.ok(await result('Item order: Task').count(),'selected partner surfaces the order row');
    await search('Task gap');
    assert.ok(await result('Item order: Task').count(),'selected partner can be combined with the row field label');
    await page.evaluate(()=>document.querySelector('.schedule-link-adjacency').hidden=true);
    await search('Task right');
    assert.equal(await result('Item order: Task').count(),0,'hidden relationship choices stay unindexed');
    await page.evaluate(()=>{
      const items = load();
      items.pop();delete items[0].scheduleLinks;
      save(items);openDetail(0);
    });
    // IME composition renders only after completion.
    await page.evaluate(()=>{
      const input = $('detail-search-input');
      input.value = 'zzzz-nothing';
      input.dispatchEvent(new InputEvent('input',{data:input.value,isComposing:true}));
    });
    assert.ok((await page.locator('#detail-search-status').textContent()).includes('match'),'IME composition does not render mid-composition');
    await page.evaluate(()=>$('detail-search-input').dispatchEvent(new Event('compositionend')));
    assert.ok((await page.locator('#detail-search-status').textContent()).includes('No matching'),'completed composition renders');
    await page.locator('#detail-search-clear').click();
    await search('weather');await page.keyboard.press('Escape');
    assert.equal(await page.locator('#detail-search-panel').isVisible(),false);
    assert.ok(await page.locator('#detail-cool').isVisible());
    // Expanding appearance is itself sufficient to expose its controls.
    await page.evaluate(()=>{closeDetail();openDetail(0);scrollDetailToNav('identity');});
    await rAF2();
    await page.locator('#detail-appearance-disclosure > summary').click();
    assert.ok(await page.locator('#detail-emoji').isVisible());
    assert.ok(await page.locator('#detail-emoji-bg').isVisible());
    assert.ok(await page.locator('#detail-generic-emoji button').count()>0);
    await page.evaluate(()=>{document.documentElement.style.setProperty('--keyboard-lift','300px');syncDetailEditingChrome();});
    assert.ok(await page.locator('.detail-page-nav').isVisible(),'keyboard from another field does not hide browsing navigation');
    const stableHead=await page.locator('.detail-head').boundingBox();
    await page.locator('#detail-habit-message').focus();
    assert.ok(await page.locator('#detail-close').isVisible(),'Cancel is available in the header before typing');
    assert.ok(await page.locator('#detail-save').isDisabled(),'Save starts disabled before a change');
    assert.deepEqual(await page.locator('.detail-head').boundingBox(),stableHead,'editing keeps the header height');
    assert.equal(await page.locator('.detail-page-nav').isVisible(),false,'field keyboard hides page navigation');
    assert.equal(await page.locator('#detail-search-toggle').isVisible(),false,'field keyboard hides search');
    assert.equal(await page.locator('#detail-cool').isVisible(),false,'field keyboard hides the close X with the search row');
    await page.locator('#detail-habit-message').blur();
    await page.waitForTimeout(50);
    assert.equal(await page.locator('#detail-cool').isVisible(),false,'exit stays hidden while the keyboard is still closing');
    await page.evaluate(()=>{document.documentElement.style.setProperty('--keyboard-lift','0px');syncDetailEditingChrome();});
    assert.ok(await page.locator('.detail-page-nav').isVisible(),'navigation returns after editing');
    assert.ok(await page.locator('#detail-cool').isVisible(),'exit returns after editing');
    assert.ok(await page.locator('#detail-search-toggle').isVisible());
    assert.ok(await page.locator('#detail-name').isVisible(),'a clean blur restores the browsing header');
    assert.equal(await page.locator('#detail-save').isVisible(),false);
    await search('name');
    assert.ok(await page.locator('#detail-search-input').isVisible(),'search keeps its own keyboard field');
    await page.locator('#detail-cool').click();
    await page.evaluate(()=>document.documentElement.style.setProperty('--keyboard-lift','0px'));
    // A tap that leaves the keyboard field must complete before the restored
    // navigation can move its intended button.
    await page.locator('#detail-habit-message').focus();
    await page.evaluate(()=>{document.documentElement.style.setProperty('--keyboard-lift','300px');syncDetailEditingChrome();});
    const taskButton=page.locator('#detail-type-seg [data-detail-type="task"]');
    const taskBox=await taskButton.boundingBox();
    await page.mouse.move(taskBox.x+taskBox.width/2,taskBox.y+taskBox.height/2);
    await page.mouse.down();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('.detail-page-nav').isVisible(),false,'navigation stays hidden until the tap finishes');
    await page.mouse.up();
    assert.ok(await taskButton.evaluate(el=>el.classList.contains('on')),'the intended type button receives the tap');
    await page.locator('#detail-close').click();
    assert.equal(await page.evaluate(()=>load()[0].type),'keepup','cancel still restores the item after keyboard editing');
    await page.evaluate(()=>{document.documentElement.style.setProperty('--keyboard-lift','0px');openDetail(0);});
    // Dirty edit Cancel restores the snapshot through the existing Cancel path.
    await choose('name','Name');await page.locator('#detail-habit-message').fill('Changed name');
    await page.locator('#detail-habit-message').blur();
    await page.evaluate(()=>syncDetailEditingChrome());
    assert.ok(await page.locator('#detail-search-toggle').isVisible(),'Search returns after typing');
    assert.ok(await page.locator('#detail-cool').isVisible(),'Close returns after typing');
    assert.ok(await page.locator('#detail-save').isVisible());
    await page.locator('#detail-close').click();
    assert.equal(await page.evaluate(()=>load()[0].name),'Search fixture');
    await page.evaluate(()=>openDetail(0));
    await choose('name','Name');await page.locator('#detail-habit-message').fill('Leftover name');
    await page.locator('#detail-habit-message').blur();
    await page.evaluate(()=>syncDetailEditingChrome());
    await page.locator('#detail-cool').click();
    assert.ok(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open')),'Close cancels a pending edit before leaving detail');
    assert.equal(await page.locator('#detail-habit-message').inputValue(),'Search fixture');
    await page.locator('#detail-cool').click();
    assert.equal(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open')),false);
    assert.equal(await page.evaluate(()=>getComputedStyle(document.getElementById('detail-tune-actions')).display),'none','Cancel/Save do not remain on Home');
    await page.evaluate(()=>openDetail(0));
    assert.ok(await page.locator('#detail-name').isVisible());
    assert.equal(await page.locator('#detail-save').isVisible(),false);
    await page.locator('#detail-cool').click();
    await page.setViewportSize({width:320,height:568});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await page.evaluate(()=>{
      const data=load();data.push({...data[0],hid:'long-title',name:'A very long habit name with link shortcuts in the header',type:'task',dueDate:Date.now()+86400000,eventTime:Date.now()+86400000,allowedTimeStartAnchor:'sunrise',allowedTimeEndAnchor:'sunset',scheduleOptions:[{weekdays:[],start:600,end:720}],scheduleLinks:[{anchorHid:'search-habit',direction:'before'}],links:[{kind:'link',value:'https://example.com'},{kind:'phone',value:'+15551234567'}]});save(data);openDetail(2);
    });await rAF2();
    assert.ok((await page.locator('.detail-title-wrap').boundingBox()).width>100,'links cannot squeeze the name');
    const linkedClose=await page.locator('#detail-cool').boundingBox();assert.ok(linkedClose.y+linkedClose.height<=568);
    assert.equal(await page.locator('.detail-page-nav .detail-page-tab').count(),9,'page navigation sits above the content');
    assert.equal(await page.locator('.detail-bottom-bar .detail-page-tab').count(),0,'footer is reserved for search and exit');
    await page.locator('#detail-cool').click();
    // Every layout keeps bottom dismissal visible after long scrolls.
    for(const [width,height] of [[320,568],[844,390],[1440,900],[390,400]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.evaluate(()=>{
        openDetail(1);scrollDetailToNav('effort');
        getSheetInner('detail-sheet').querySelectorAll('details').forEach(d=>d.open=true);
        getSheetInner('detail-sheet').querySelector('[data-detail-nav="effort"]').scrollTop=9999;
      });await rAF2();
      for(const selector of ['#detail-cool']){
        const box=await page.locator(selector).boundingBox();
        assert.ok(box && box.y>=0 && box.y+box.height<=height+1 && box.x>=0 && box.x+box.width<=width+1,`${selector} clipped ${width}x${height}: ${JSON.stringify(box)}`);
      }
      await choose('due date','Due date');assert.ok(await page.locator('#detail-due-date').isVisible());
      await page.locator('#detail-cool').click();
    }
    await page.setViewportSize({width:390,height:844});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await page.evaluate(()=>{
      openDetail(0);
      window.realDetailVisualViewport=window.visualViewport;
      Object.defineProperty(window,'visualViewport',{configurable:true,value:{height:544,offsetTop:0}});
      updateKeyboardLift();
      document.documentElement.style.setProperty('--safe-area-inset-top','36px');
      document.documentElement.style.setProperty('--safe-area-inset-bottom','24px');
      setDetailDirty(true);
    });
    await rAF2();
    for(const selector of ['#detail-save','#detail-close']){
      const box=await page.locator(selector).boundingBox();
      assert.ok(box.y>=36 && box.y+box.height<=544,`${selector} hidden under keyboard or inset: ${JSON.stringify(box)}`);
    }
    await page.evaluate(()=>{
      setDetailDirty(false);closeDetail();
      Object.defineProperty(window,'visualViewport',{configurable:true,value:window.realDetailVisualViewport});
      updateKeyboardLift();
      document.documentElement.style.setProperty('--safe-area-inset-top','0px');
      document.documentElement.style.setProperty('--safe-area-inset-bottom','0px');
    });
    // A landscape keyboard and a keyboard in a mounted desktop pane also
    // reduce the usable sheet height, rather than covering its footer.
    for(const [width,height,lift] of [[390,400,220],[844,390,180],[1440,900,350]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.evaluate(lift=>{
        openDetail(0);
        window.realDetailVisualViewport=window.visualViewport;
        Object.defineProperty(window,'visualViewport',{configurable:true,value:{height:document.documentElement.clientHeight-lift,offsetTop:0}});
        setDetailSearchOpen(true,false);
      },lift);
      await page.waitForFunction(([height,lift])=>{
        const bar=document.querySelector('.detail-bottom-bar');
        if(!bar)return false;
        const r=bar.getBoundingClientRect();
        return r.y+r.height<=height-lift+1;
      },[height,lift]);
      for(const selector of ['#detail-search-input','#detail-cool']){
        const box=await page.locator(selector).boundingBox();
        assert.ok(box && box.y>=0 && box.y+box.height<=height-lift+1,`${selector} covered by short-screen keyboard ${width}x${height}`);
      }
      if(width===390){
        const dock=await page.locator('.detail-bottom-bar').boundingBox();
        assert.ok(height-lift-(dock.y+dock.height)>=60,'short screens leave space for results');
      }
      await page.evaluate(()=>setDetailDirty(true));
      for(const selector of ['#detail-save','#detail-close']){
        const box=await page.locator(selector).boundingBox();
        assert.ok(box && box.y>=0 && box.y+box.height<=height-lift+1,`${selector} covered by short-screen keyboard`);
      }
      await page.locator('#detail-close').click();
      await page.evaluate(()=>{
        Object.defineProperty(window,'visualViewport',{configurable:true,value:window.realDetailVisualViewport});
        updateKeyboardLift();
      });
    }
    await page.setViewportSize({width:390,height:568});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await page.evaluate(()=>{sortSettings.minimalMode=true;applyAppearanceSettings();openDetail(0);});
    assert.equal(await page.locator('#detail-search-toggle').isVisible(),true,'minimal mode keeps the shared search entry');
    await search('duration');
    assert.ok(await result('Duration').count()>0,'minimal search finds essentials');
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#detail-duration').isVisible(),'minimal search opens its setting');
    await page.locator('#detail-duration').blur();
    assert.ok(await page.locator('#detail-duration').isVisible());
    assert.equal(await page.locator('#detail-priority-seg').isVisible(),false);
    assert.ok(await page.locator('#detail-rhythm-disclosure > summary').isVisible(),'minimal mode keeps section headers');
    assert.ok(await page.locator('#detail-name-disclosure > summary').isVisible(),'identity section header stays visible');
    assert.ok(await page.locator('#detail-actions-disclosure > summary').isVisible(),'actions section header stays visible');
    await search('weather');
    assert.equal(await result('Weather guidance').count(),0,'minimal search omits hidden advanced settings');
    await page.evaluate(()=>{
      window.searchRoutineBefore=load();const items=load();items[0].repeatMode='opportunity';save(items);openDetail(0);
    });
    await search('weather');
    assert.ok(await result('Weather guidance').count()>0,'minimal search keeps essential condition controls for opportunity habits');
    await page.evaluate(()=>{save(searchRoutineBefore);delete window.searchRoutineBefore;openDetail(0);setDetailSearchOpen(false,false);showDetailMinimalTab('settings');});
    const minimalPad=await page.evaluate(()=>{
      const pages=[...getSheetInner('detail-sheet').querySelectorAll('.detail-pager > .detail-page')];
      const visible=pages.filter(p=>p.getClientRects().length);
      const pad=el=>parseFloat(getComputedStyle(el).paddingBottom) || 0;
      return {last:pad(visible.at(-1)),others:visible.slice(0,-1).map(pad)};
    });
    assert.ok(minimalPad.last>=70,'the last stacked section keeps footer clearance');
    assert.ok(minimalPad.others.every(n=>n<20),'earlier stacked sections do not keep footer clearance');
    assert.equal(await page.locator('#detail-emoji').isVisible(),false,'minimal mode keeps the optional picker collapsed');
    await page.locator('#detail-emoji-preview').click();
    assert.ok(await page.locator('#detail-emoji').isVisible(),'the emoji preview also opens the picker in minimal mode');
    await page.locator('#detail-cool').click();
    // Enlarged text and effective zoom widths: check both extremes (240x420 and 1440x900).
    await page.evaluate(()=>{sortSettings.minimalMode=false;applyAppearanceSettings();window.TingsNative={isNative:true};});
    for(const [width,height] of [[240,420],[1440,900]]){
      await page.setViewportSize({width,height});
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.evaluate(()=>{document.documentElement.style.setProperty('--font-scale','2');openDetail(2);});
      await rAF2();
      for(const id of ['detail-search-toggle','detail-cool']){
        const box=await page.locator('#'+id).boundingBox();
        assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width+1 && box.y+box.height<=height+1,`${id} fits at ${width}`);
        assert.ok(box.width>=44);assert.equal(box.height,44,'footer actions keep 44px touch targets');
        if(id==='detail-cool')assert.equal(box.width,44,'Close remains circular');
        assert.ok(await page.locator('#'+id).evaluate(el=>{
          const r=el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
        }),`${id} receives taps at ${width}`);
      }
      assert.ok((await page.locator('.detail-head').boundingBox()).height<height/2,`clamped title leaves content visible at ${width}`);
      for(const nav of ['calendar','schedule','availability','effort','tracking','identity','actions']){
        await page.evaluate(nav=>{getSheetInner('detail-sheet').querySelectorAll('details').forEach(d=>d.open=true);scrollDetailToNav(nav,'instant');},nav);
        const overflow=await page.evaluate(nav=>{
          const panel=getSheetInner('detail-sheet').querySelector(`[data-detail-nav="${nav}"]`),bounds=panel.getBoundingClientRect();
          return [...panel.querySelectorAll('button,input,select,label')].filter(el=>el.getClientRects().length && !el.closest('[hidden]') && !el.closest('.tag-row,.generic-emoji-row,.app-preset-list')).filter(el=>{
            const r=el.getBoundingClientRect();return r.left<bounds.left-1 || r.right>bounds.right+1;
          }).map(el=>el.id || el.className);
        },nav);
        assert.deepEqual(overflow,[],`fields clipped at ${width}: ${nav}`);
      }
      await search('duration');
      assert.equal(await page.locator('#detail-search-input').evaluate(el=>getComputedStyle(el).boxShadow),'none');
      assert.equal(await page.locator('#detail-search-input').evaluate(el=>getComputedStyle(el).outlineStyle),'none','search has no focus glow');
      assert.equal(await page.locator('.detail-bottom-bar .detail-search-control').evaluate(el=>getComputedStyle(el).boxShadow),'none','search container has no focus ring');
      await page.keyboard.press('Escape');
      await page.evaluate(()=>setDetailDirty(true));
      assert.ok(await page.locator('#detail-search-toggle').isVisible(),'Search stays while Cancel/Save are in the header');
      assert.ok(await page.locator('#detail-cool').isVisible(),'Close stays while Cancel/Save are in the header');
      for(const id of ['detail-save','detail-close']){
        const box=await page.locator('#'+id).boundingBox();assert.ok(box && box.x>=0 && box.y>=0 && box.x+box.width<=width+1 && box.y+box.height<=height+1,`${id} fits at ${width}`);
      }
      await page.locator('#detail-close').click();
    }
    await page.evaluate(()=>{document.documentElement.style.removeProperty('--font-scale');window.TingsNative={isNative:false};});
    await page.setViewportSize({width:390,height:568});
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
    await page.evaluate(()=>{
      const data=load();
      data[0].links=[{kind:'url',value:'https://example.com',primary:true}];
      save(data);openDetail(0);scrollDetailToNav('identity','instant');
      getSheetInner('detail-sheet').querySelectorAll('details').forEach(d=>d.open=true);
    });
    await rAF2();
    const headerRow=await page.evaluate(()=>{
      const sameRow=(a,b)=>Math.abs(a.getBoundingClientRect().top - b.getBoundingClientRect().top) < 12;
      const linksHead=document.querySelector('.link-field-head .settings-sublabel');
      const addLink=document.getElementById('detail-link-add');
      const launch=document.querySelector('#detail-link-actions .detail-head-btn');
      const name=document.getElementById('detail-name');
      return {
        linksInline:sameRow(linksHead,addLink),
        launchInline:!launch || sameRow(name,launch)
      };
    });
    assert.ok(headerRow.linksInline,'add link stays on the links heading row');
    assert.ok(headerRow.launchInline,'header launch buttons stay on the title row');
    await page.locator('#detail-cool').click();
    await page.evaluate(()=>openSheet('add-sheet'));
    const addRow=await page.evaluate(()=>{
      const add=document.getElementById('do-save').getBoundingClientRect();
      const cancel=document.getElementById('do-cancel').getBoundingClientRect();
      return {sameRow:Math.abs(add.top-cancel.top)<8,cancelInFooter:Boolean(document.getElementById('do-cancel').closest('.add-actions')),topExit:!document.querySelector('#add-sheet .sheet-exit')};
    });
    assert.ok(addRow.sameRow && addRow.cancelInFooter && addRow.topExit,'cancel sits with add in the footer, not a top exit');
    await page.locator('#do-cancel').click();
    // Saving still commits the edit; cancelling above left its snapshot intact.
    await page.evaluate(()=>{openDetail(0);scrollDetailToNav('identity');});
    await page.locator('#detail-habit-message').fill('Saved fixture');await page.locator('#detail-habit-message').blur();
    await page.locator('#detail-save').click();assert.equal(await page.evaluate(()=>load()[0].name),'Saved fixture');
    assert.ok(await page.locator('#detail-sheet.open').count(),'Save keeps detail open');
    await page.evaluate(()=>closeDetail());
    await page.waitForFunction(()=>!appBackHistoryCleaning);
    // Exactly one existing exit stays reachable at both scroll extremes.
    const sheetIds=['about-sheet','privacy-sheet','overview-sheet','free-time-sheet','weather-context-sheet','weather-metric-sheet','weather-agenda-sheet','slipped-sheet','day-capacity-sheet','day-logs-sheet','settings-sheet','sample-habits-sheet','activity-sheet','snooze-sheet','value-log-sheet','home-filter-sheet','calendar-filter-sheet','presence-picker-sheet'];
    for(const viewport of [{width:390,height:568},{width:1440,height:900}]){
      await page.setViewportSize(viewport);
    await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      for(const id of sheetIds){
        if(id==='overview-sheet' && viewport.width>1000)continue; // Permanent calendar pane has no dismissal.
        await page.evaluate(id=>{
          if(id==='day-logs-sheet'){resetDayLogsStep();dayLogsKey=todayIso();renderDayLogs(dayLogsKey);}
          openSheet(id);openSheet(id); // Reopening must not add another exit.
          const inner=getSheetInner(id);
          const host=inner.querySelector('.settings-stack,.value-log-stack,#day-logs-body,#weather-agenda-content') || inner;
          let spacer=host.querySelector('.exit-test-spacer');
          if(!spacer){spacer=document.createElement('div');spacer.className='exit-test-spacer';spacer.style.height='1800px';spacer.style.flexShrink='0';host.append(spacer);}
          inner.scrollTop=0;
        },id);
        const button=page.locator(`#${id} [data-sheet-dismissal]`);
        assert.equal(await button.count(),1,`${id} has one original dismissal control`);
        if(id.includes('filter-sheet') || id==='presence-picker-sheet'){
          assert.ok(await button.evaluate(el=>Boolean(el.closest('.home-filter-sheet-head,.utility-sheet-head'))),`${id} keeps its X with the header`);
          assert.ok((await button.getAttribute('aria-label')).startsWith('close'));
        }
        const prefix=id.replace(/-sheet$/,'');
        const exitIds=[prefix+'-head-close',prefix+'-close',...(id.includes('filter-sheet') ? [] : [prefix+'-done'])];
        const visibleExits=await page.locator(`#${id} button`).evaluateAll((buttons,ids)=>buttons.filter(b=>(ids.includes(b.id)||b.hasAttribute('data-sheet-dismissal')) && b.getClientRects().length).length,exitIds);
        assert.equal(visibleExits,1,`${id} has no duplicate visible exits`);
        for(const scroll of [0,99999]){
          await page.evaluate(({id,scroll})=>{const inner=getSheetInner(id);(inner.querySelector('.settings-stack,.value-log-stack,#day-logs-body,#weather-agenda-content') || inner).scrollTop=scroll;},{id,scroll});
          const box=await button.boundingBox();
          assert.ok(box && box.y>=0 && box.y+box.height<=viewport.height,`${id} exit unreachable ${JSON.stringify(box)}`);
        }
        // Deferred sheet renders (day-logs steps, free-time hours, weather
        // rules) land a tick after openSheet and shift the exit control, the
        // entry motion slides it, and a render's scroll can arm the delegated
        // close handler's scroll guard at click time. Wait until the exit
        // button holds one geometry with the guard clear through a settle
        // window, then click; tolerate the app's deferred click dispatch.
        await page.waitForFunction(id=>{
          const sheet=document.querySelector(`#${id}`);
          const b=sheet.querySelector('[data-sheet-dismissal]');
          if(!b || isScrollGuarded(b))return false;
          const inner=getSheetInner(id);
          const r=b.getBoundingClientRect();
          if(!r.width)return false;
          const sig=id+':'+[r.left,r.top,r.width,r.height,inner.scrollTop,sheet.scrollTop].map(v=>Math.round(v)).join(',');
          if(window.__exitSig!==sig){window.__exitSig=sig;window.__exitSigAt=performance.now();return false;}
          return performance.now()-window.__exitSigAt>=200 && !isSheetEntering(id);
        },id,{timeout:8000});
        const exitBox=await button.boundingBox();
        await page.mouse.click(exitBox.x+exitBox.width/2,exitBox.y+exitBox.height/2);
        await page.waitForFunction(id=>!document.querySelector(`#${id}`).classList.contains('open'),id,{timeout:1500}).catch(()=>{});
        assert.equal(await page.locator(`#${id}`).evaluate(el=>el.classList.contains('open')),false,`${id} exit closes its sheet`);
      }
    }
    // Native controls are rendered/indexed only on native, including each edge.
    await page.evaluate(()=>{sortSettings.minimalMode=false;applyAppearanceSettings();window.TingsNative={isNative:true};openDetail(0);});
    await search('travel departure');
    assert.ok((await page.locator('#detail-search-results').textContent()).includes('travel: departure'));
    assert.equal(await result('Shared display access').count(),0);
    await page.evaluate(()=>{closeDetail();window.TingsNative={isNative:false};openDetail(0);});
    await search('ringing alarm');assert.equal(await page.locator('.detail-search-result').count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS detail groups, live search, prerequisites, keyboard, dirty cancel, native/PWA, minimal and persistent exits');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
