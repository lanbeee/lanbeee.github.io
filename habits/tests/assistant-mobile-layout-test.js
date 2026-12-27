// Browser/WebKit layout plus touch-boundary regression. Viewport events model
// keyboard shrink AND Safari panning; desktop emulation has no physical IME.
const assert = require('node:assert/strict');
const playwright = require('playwright');
const {BASE, baseHabit, waitForAssistant} = require('./helpers/planner-test-helpers');

(async()=>{
  const engine = ['chromium','firefox','webkit'].includes(process.env.BROWSER) ? process.env.BROWSER : 'chromium';
  const browser = await playwright[engine].launch({headless:true});
  try{
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block',userAgent:'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({localAssistant:true,localAssistantProvider:'needle',agendaOptimizer:false,showWeekOnHome:false}));
      const viewport = new EventTarget();
      Object.assign(viewport,{height:844,width:390,offsetTop:0,offsetLeft:0,scale:1});
      Object.defineProperty(window,'visualViewport',{value:viewport,configurable:true});
    });
    await page.goto(BASE,{waitUntil:'networkidle'});
    await waitForAssistant(page);
    await page.evaluate(items=>{save(items);render();},Array.from({length:20},(_,i)=>baseHabit({hid:`mobile-${i}`,name:`Routine ${i}`,type:'zero'})));
    await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length===20);
    await page.waitForTimeout(400);
    await page.evaluate(async()=>{
      window.scrollTo({top:350,behavior:'instant'});
      await new Promise(requestAnimationFrame);
      window.homeScroll = scrollY;
      openDetail(0);
      assistantOpenForItem('mobile-0','detail');
      await new Promise(resolve=>afterSheetEntry('assistant-sheet',resolve));
      document.documentElement.style.setProperty('--safe-area-inset-top','47px');
      document.documentElement.style.setProperty('--safe-area-inset-bottom','34px');
      // Exercise the ready chat layout without downloading or running a model.
      document.querySelector('#assistant-sheet [data-needle-panel]').hidden = true;
      for(let i=0;i<24;i++)appendAssistantBubble(i%2 ? 'user':'say',`Message ${i}: `+'A long conversation remains readable. '.repeat(4));
    });
    const measure = ()=>page.evaluate(()=>{
      const rect = selector=>{
        const r=document.querySelector(selector).getBoundingClientRect();
        return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,height:r.height};
      };
      return {sheet:rect('.assistant-sheet'),input:rect('#assistant-input'),send:rect('#assistant-send'),
        head:rect('.assistant-head'),thread:rect('#assistant-thread'),guides:rect('#assistant-guides'),
        rootLocked:document.documentElement.classList.contains('modal-open'),
        sheetScroll:document.querySelector('.assistant-sheet').scrollTop,
        overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.ok(await page.evaluate(()=>homeScroll>300),'fixture opens from scrolled Home');
    assert.ok((await measure()).rootLocked,'root scrolling locks with the modal');
    assert.equal(await page.evaluate(()=>getComputedStyle(document.body).position),'fixed','iPhone keeps the background fixed while the keyboard is open');

    for(const [height,top] of [[844,0],[620,0],[440,80],[390,140],[540,30],[844,0]]){
      await page.evaluate(async({height,top})=>{
        Object.assign(visualViewport,{height,offsetTop:top});
        visualViewport.dispatchEvent(new Event('resize'));
        visualViewport.dispatchEvent(new Event('scroll'));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      },{height,top});
      const r=await measure();
      assert.ok(Math.abs(r.sheet.top-top)<=1,JSON.stringify(r));
      assert.ok(Math.abs(r.sheet.bottom-(height+top))<=1,JSON.stringify(r));
      const safe=height===844 ? 34 : 0;
      assert.ok(Math.abs(r.input.bottom-(height+top-safe))<=1,'composer meets keyboard/safe edge: '+JSON.stringify(r));
      assert.ok(Math.abs(r.send.bottom-r.input.bottom)<=1);
      assert.ok(r.head.top>=top && r.head.bottom<r.input.top,'header and close stay in visible viewport');
      assert.ok(r.guides.bottom<=r.input.top && r.thread.height>40);
      assert.equal(r.sheetScroll,0);
      assert.equal(r.overflow,false);
    }
    await page.locator('#assistant-input').fill('Line one\nLine two\nLine three\nLine four\nLine five\nLine six');
    let r=await measure();
    assert.ok(r.input.height>44 && r.input.height<=88,'multiline draft grows within its limit');
    assert.ok(r.guides.bottom<=r.input.top,'growing composer reserves space above it');
    await page.locator('#assistant-guide-more').tap();
    await page.locator('#assistant-input').fill('');
    await page.evaluate(()=>{visualViewport.height=310;visualViewport.offsetTop=110;updateKeyboardLift();$('assistant-guide-results').scrollTop=0;});
    r=await measure();
    const result=await page.locator('#assistant-guide-results .assistant-guide').first().boundingBox();
    assert.ok(result.height>=40 && result.y+result.height<=r.input.top,'a complete search result survives a small keyboard viewport: '+JSON.stringify({result,r}));
    if(process.env.SAVE_UI_SCREENSHOTS === '1')await page.screenshot({path:`test-results/assistant-mobile-${engine}.png`});

    // This also verifies that the guard permits real internal scrolling: a
    // middle-of-list touch is native, a pull past either end is cancelled.
    const gestures=await page.evaluate(()=>{
      function drag(el,dx,dy,multi=false,startX=180){
        const p={identifier:7,target:el,clientX:startX,clientY:220};
        const touch=(x,y)=>({...p,clientX:x,clientY:y});
        const event=(type,touches)=>{const e=new Event(type,{bubbles:true,cancelable:true});Object.defineProperty(e,'touches',{value:touches});return e;};
        el.dispatchEvent(event('touchstart',[touch(startX,220)]));
        const e=event('touchmove',multi ? [touch(startX+dx,220+dy),{...p,identifier:8}] : [touch(startX+dx,220+dy)]);
        el.dispatchEvent(e);
        el.dispatchEvent(event('touchend',[]));
        return e.defaultPrevented;
      }
      const list=$('assistant-guide-results');
      list.scrollTop=0;
      const top=drag(list.firstElementChild,0,50),into=drag(list.firstElementChild,0,-50);
      list.scrollTop=80;
      const middle=drag(list.children[3],0,30);
      list.scrollTop=list.scrollHeight;
      const bottom=drag(list.lastElementChild,0,-50);
      const header=drag($('assistant-title'),0,-50),gutter=drag($('assistant-sheet'),0,50);
      const pinch=drag($('assistant-title'),0,50,true),edge=drag($('assistant-title'),90,0,false,4);
      return {top,into,middle,bottom,header,gutter,pinch,edge};
    });
    assert.deepEqual(gestures,{top:true,into:false,middle:false,bottom:true,header:true,gutter:true,pinch:false,edge:false});
    await page.locator('#assistant-input').press('Escape');
    const textarea=await page.evaluate(()=>{
      const el=$('assistant-input');
      el.value='Long multiline draft.\n'.repeat(30);assistantResizeComposer();
      el.scrollTop=50;
      return {scroll:el.scrollHeight,client:el.clientHeight,font:parseFloat(getComputedStyle(el).fontSize)};
    });
    assert.ok(textarea.scroll>textarea.client && textarea.font>=16,'long drafts scroll without iPhone focus zoom');

    // Android's native adapter resizes the layout viewport; a stale, smaller
    // visual viewport must not subtract the keyboard a second time.
    await page.evaluate(()=>{
      window.TingsNative={isNative:true,platform:'android'};
      Object.assign(visualViewport,{height:844,offsetTop:0});updateKeyboardLift();
    });
    for(const height of [540,844]){
      await page.setViewportSize({width:390,height});
      await page.evaluate(height=>{visualViewport.height=height===540?190:540;updateKeyboardLift();},height);
      r=await measure();
      assert.ok(Math.abs(r.input.bottom-height)<=1,'native composer uses resized layout once: '+JSON.stringify(r));
    }
    await page.evaluate(()=>{
      delete window.TingsNative;
      Object.assign(visualViewport,{height:844,offsetTop:0});
      closeAssistantSheet();
    });
    assert.ok(await page.evaluate(()=>document.documentElement.classList.contains('modal-open')),'closing assistant keeps the underlying detail locked');
    await page.evaluate(()=>closeDetail());
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(()=>document.documentElement.classList.contains('modal-open')),false);
    assert.equal(await page.evaluate(()=>scrollY),await page.evaluate(()=>homeScroll),'closing nested sheets restores original Home position');
    const locks=await page.evaluate(()=>{
      // Closing detail before an overlaid chat/picker must keep one owner of
      // Home's saved position, instead of replacing it with the locked zero.
      const home=scrollY;
      openDetail(0);assistantOpenForItem('mobile-0','detail');openSnooze(0);
      closeDetail();closeAssistantSheet();
      const pickerLocked=document.body.classList.contains('detail-ios-scroll-lock');
      closeSnoozeSheet();
      const afterPicker=scrollY;
      // The inverse path transfers ownership when detail opens from chat.
      assistantOpenForItem('mobile-0','home');openDetail(0);closeAssistantSheet();
      const detailLocked=document.body.classList.contains('detail-ios-scroll-lock')
        && !document.body.classList.contains('assistant-ios-scroll-lock');
      closeDetail();
      return {home,pickerLocked,afterPicker,detailLocked,returned:scrollY,
        released:!document.body.classList.contains('detail-ios-scroll-lock')};
    });
    assert.ok(locks.pickerLocked && locks.detailLocked && locks.released,JSON.stringify(locks));
    assert.equal(locks.afterPicker,locks.home,'closing detail before a picker retains Home position');
    assert.equal(locks.returned,locks.home,'chat-to-detail lock transfer retains Home position');
    assert.deepEqual(errors,[]);
    console.log(`PASS ${engine}: assistant viewport, safe areas, drafts, settings, touch boundaries, native resize and nested scroll restoration`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
