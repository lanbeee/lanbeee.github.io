// Detail must not reread/normalize the saved list for each Summary label.
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit,waitForAssistant} = require('./helpers/planner-test-helpers');
async function checkOpening(engine){
  const browser = await engine.launch();
  try{
    const page = await browser.newPage({viewport:{width:412,height:892},serviceWorkers:'block'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(items=>{
      localStorage.setItem('tings_v2',JSON.stringify(items));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({localAssistant:true,localAssistantProvider:'needle',minimalMode:false,agendaOptimizer:false,showWeekOnHome:false}));
      for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
    },Array.from({length:96},(_,i)=>baseHabit({hid:`item-${i}`,name:`Item ${i}`})));
    await page.goto(BASE);await waitForAssistant(page);
    await page.locator('#launch-screen').waitFor({state:'hidden'});
    const result=await page.evaluate(()=>{
      const items=load();
      items[0].scheduleLinks=[{direction:'after',anchorHid:items[1].hid,adjacency:'sometime',requireSameDay:true}];
      items[0].allowedTimeStart=540;items[0].allowedTimeEnd=1020;
      save(items);
      const originalLoad=window.load,originalPlaces=window.locationOptions,originalTune=window.currentDetailTune;
      let reads=0,places=0,tunes=0;
      window.load=()=>{reads++;return originalLoad()};
      window.locationOptions=()=>{places++;return originalPlaces()};
      window.currentDetailTune=()=>{tunes++;return originalTune()};
      try{
        const item=originalLoad()[0];
        const first=assistantFocusItemSummary(item);
        const summaryReads=reads,summaryPlaces=places;
        openDetail(0);tunes=0;reads=0;
        updateDetailPagerDots();
        const navReads=reads,navTunes=tunes;
        const saved=originalLoad();saved[1].name='Renamed partner';save(saved);
        const second=assistantFocusItemSummary(originalLoad()[0]);
        document.querySelector('#detail-type-seg [data-detail-type="task"]').click();
        const taskKind=detailNavKind();
        return {summaryReads,summaryPlaces,navReads,navTunes,first:first.custom,second:second.custom,taskKind};
      }finally{window.load=originalLoad;window.locationOptions=originalPlaces;window.currentDetailTune=originalTune;}
    });
    assert.ok(result.summaryReads<=1,`one saved-list read per Summary render (${result.summaryReads})`);
    assert.ok(result.summaryPlaces<=1,'place lookup is shared within a render');
    assert.equal(result.navTunes,0,'tab labels do not serialize the full editor draft');
    assert.ok(result.navReads<=1,'tab sync avoids repeated saved-list reads');
    assert.match(result.first.find(c=>c.id==='scheduleLinks').text,/after Item 1/);
    assert.match(result.second.find(c=>c.id==='scheduleLinks').text,/after Renamed partner/,'a later render reads fresh names');
    assert.equal(result.taskKind,'task','labels still follow unsaved type changes');
    // A whole open reuses the one list its paint loaded, reads settings once,
    // keeps unchanged chip rows in place, and leaves the viewport custom
    // properties at their CSS fallback so a closed sheet cannot dirty the
    // document for the next open.
    const open=await page.evaluate(()=>{
      const originalLoad=window.load,originalSettings=window.loadSortSettings;
      let reads=0,settings=0;
      window.load=()=>{reads++;return originalLoad()};
      window.loadSortSettings=()=>{settings++;return originalSettings()};
      try{
        closeSheet('detail-sheet');
        openDetail(2);
        const row=document.querySelector('#detail-place-chips .tag-row-places');
        syncDetailSchedulePlacesUi();
        const kept=row===document.querySelector('#detail-place-chips .tag-row-places');
        const lifted=document.documentElement.style.getPropertyValue('--detail-viewport-top');
        closeSheet('detail-sheet');
        const rested=document.documentElement.style.getPropertyValue('--detail-viewport-top');
        return {reads,settings,kept,lifted,rested};
      }finally{window.load=originalLoad;window.loadSortSettings=originalSettings;}
    });
    assert.ok(open.reads<=4,`an open loads the saved list a handful of times, not per reader (${open.reads})`);
    assert.ok(open.settings<=2,`an open normalizes settings about once (${open.settings})`);
    assert.ok(open.kept,'unchanged place rows keep their elements across dock syncs');
    assert.equal(open.lifted,'0px','open sheet pins the viewport top at the CSS fallback');
    assert.equal(open.rested,'0px','closing keeps the fallback value so the next open skips a document-wide style pass');
    const topics=await page.evaluate(()=>{
      saveSortSettings({...sortSettings,topics:['Errands']});
      // Warm the same inputs, including the container's initial dataset.
      openDetail(2);scrollDetailToNav('identity','instant');
      openDetail(2);
      $('detail-topic-chips').querySelector('[data-topic="Errands"]').click();
      const edited=selectedTopicsFrom('detail-topic-chips');
      refreshDetailView();
      const cancelled=selectedTopicsFrom('detail-topic-chips');
      $('detail-topic-chips').querySelector('[data-topic="Errands"]').click();
      openDetail(3);scrollDetailToNav('identity','instant');
      return {edited,cancelled,nextItem:selectedTopicsFrom('detail-topic-chips'),saved:load()[2].topics};
    });
    assert.deepEqual(topics.edited,['Errands'],'a topic tap updates the draft');
    assert.deepEqual(topics.cancelled,[],'Cancel restores saved topics after a cached paint');
    assert.deepEqual(topics.nextItem,[],'unsaved topics do not carry into another item with the same saved selections');
    assert.deepEqual(topics.saved,[],'cancelled topic edits stay unsaved');
    await page.setViewportSize({width:320,height:740});
    for(const minimal of [false,true]){
      const entry=await page.evaluate(minimal=>{
        closeDetail();
        setMinimalMode(minimal);
        openDetail(0);
        const pager=getSheetInner('detail-sheet').querySelector('.detail-pager');
        const settings=pager.querySelector(minimal ? '.detail-minimal-settings' : '[data-detail-nav="identity"]');
        const summary=pager.querySelector('.detail-summary-page');
        const visible=summary.getBoundingClientRect().width>0 && $('detail-summary').childElementCount>0;
        const deferred=getComputedStyle(settings).contentVisibility==='hidden' && _detailHydration?.fields===false;
        scrollDetailToNav('identity','instant');
        const ready=getComputedStyle(settings).contentVisibility==='visible' && pager.scrollLeft>0 && currentDetailTune().name;
        return {visible,deferred,ready};
      },minimal);
      assert.deepEqual(entry,{visible:true,deferred:true,ready:'Item 0'},'Summary paints first and immediate navigation reveals the correct editor');
    }
    for(const minimal of [false,true]){
      const landed=await page.evaluate(async minimal=>{
        closeDetail();
        setMinimalMode(minimal);
        openDetail(1);
        const pager=getSheetInner('detail-sheet').querySelector('.detail-pager');
        await new Promise(requestAnimationFrame);
        pager.scrollLeft=pager.clientWidth;
        await new Promise(resolve=>afterSheetEntry('detail-sheet',resolve));
        await new Promise(requestAnimationFrame);
        return pager.scrollLeft===pager.clientWidth && detailCurrentNav()!=='summary'
          && getComputedStyle(pager.children[1]).contentVisibility==='visible';
      },minimal);
      assert.ok(landed,'a swipe during entry survives the change of tab layout');
    }
    let sampledHid;
    for(const minimal of [false,true]){
      const result=await page.evaluate(async minimal=>{
        closeDetail();
        setMinimalMode(minimal);
        const cards=[...document.querySelectorAll('#list .ting-name')].slice(4,6);
        const host=$('detail-summary');
        const original=window.detailSummaryFacts;
        const paints=[];
        window.detailSummaryFacts=(item,...args)=>{
          paints.push([item.hid,isSheetEntering('detail-sheet')]);
          return original(item,...args);
        };
        try{
          cards[0].click();
          const first=detailSummary.hid;
          const firstImmediate=isSheetEntering('detail-sheet') && !host.hasAttribute('aria-busy')
            && !!host.querySelector('.detail-group') && $('detail-name').textContent===loadReadonly()[detailIdx].name;
          await new Promise(resolve=>afterSheetEntry('detail-sheet',resolve));
          closeDetail();
          cards[1].click();
          const second=detailSummary.hid;
          const secondImmediate=isSheetEntering('detail-sheet') && !host.hasAttribute('aria-busy')
            && !!host.querySelector('.detail-group') && $('detail-name').textContent===loadReadonly()[detailIdx].name;
          await new Promise(resolve=>afterSheetEntry('detail-sheet',resolve));
          const group=host.querySelector('.detail-group');
          const openPaints=paints.slice();
          // Re-rendering identical Summary HTML keeps existing DOM nodes in place.
          renderDetailSummaryOverview(loadReadonly()[detailIdx],loadReadonly());
          const stableNoOp=group===host.querySelector('.detail-group');
          closeDetail();
          return {first,second,firstImmediate,secondImmediate,stableNoOp,paints:openPaints};
        }finally{window.detailSummaryFacts=original;}
      },minimal);
      sampledHid=result.second;
      assert.notEqual(result.first,result.second);
      assert.ok(result.firstImmediate && result.secondImmediate,'card opens with real Summary content immediately and no skeleton');
      assert.ok(result.stableNoOp,'identical Summary repaint preserves mounted nodes');
      assert.deepEqual(result.paints,[[result.first,false],[result.second,false]],'Summary renders synchronously before slide starts');
    }
    // Simulate a long first render when a hidden phone sheet becomes visible.
    // Sample the actual sheet position, since a running animation can still
    // expire before the browser gets to show any of its movement.
    for(const id of ['detail-sheet','settings-sheet','overview-sheet','about-sheet']){
      const slide=await page.evaluate(async ({id,sampledHid})=>{
        if(id==='detail-sheet'){
          const card=document.querySelector(`#list .swipe-row[data-hid="${CSS.escape(sampledHid)}"] .ting-name`);
          card.click();
          if(!$('detail-summary').querySelector('.detail-group')){
            throw new Error('expected immediate Detail Summary');
          }
        }else{
          openSheet(id);
        }
        const inner=getSheetInner(id);
        const left=()=>inner.getBoundingClientRect().left;
        const start=left();
        await new Promise(requestAnimationFrame);
        const until=performance.now()+250;
        while(performance.now()<until){}
        await new Promise(requestAnimationFrame);
        const afterDelay=left();
        const positions=[];
        while(isSheetEntering(id) && positions.length<90){
          await new Promise(requestAnimationFrame);
          positions.push(left());
        }
        const end=left();
        if(id==='detail-sheet')closeDetail();
        else closeSheet(id);
        return {id,start,afterDelay,positions,end};
      },{id,sampledHid});
      assert.ok(slide.start>0 && slide.afterDelay>=slide.start-1,
        id+' entry retains its starting offset across a slow first frame '+JSON.stringify(slide));
      assert.ok(slide.positions.some(x=>x>1 && x<slide.start-1) && slide.end===0,
        id+' entry travels through intermediate positions and settles');
    }
    const refresh=await page.evaluate(()=>{
      const host=$('detail-summary');
      const items=load();
      items[1].name='New partner name';
      save(items);
      openDetail(0);
      const renamed=!host.hasAttribute('aria-busy') && host.textContent.includes('New partner name');
      closeDetail();
      items[2].allowedTimeStartAnchor='habit';
      items[2].allowedTimeStartAnchorHabitId=items[1].hid;
      items[2].allowedTimeStartOffsetMin=30;
      save(items);
      const saved=logTing(1,{feedback:false});
      openDetail(1);
      const loggedHasActivity=Boolean(host.querySelector('[data-summary-history]'));
      closeDetail();
      return {renamed,saved,loggedHasActivity};
    });
    assert.deepEqual(refresh,{renamed:true,saved:true,loggedHasActivity:true},
      'linked item edits and logs appear immediately on open with no stale cache');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.ok(await page.evaluate(()=>{
      document.querySelector('#list .ting-name').click();
      return !isSheetEntering('detail-sheet') && !!$('detail-summary').querySelector('.detail-group');
    }),'reduced motion makes settings available synchronously');
    assert.deepEqual(errors,[]);
    console.log(engine.name(), 'detail opening efficiency and smooth slide passed');
  }finally{await browser.close()}
}
checkOpening(chromium).then(()=>checkOpening(webkit)).catch(e=>{console.error(e);process.exit(1)});
