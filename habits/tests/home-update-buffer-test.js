const assert = require('node:assert/strict');
const {chromium,BASE,baseHabit,plannerSettings} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch({headless:true});
  const now = new Date(2026,10,17,10).getTime();
  try{
    for(const layout of ['mobile','desktop']){
    const page = await browser.newPage(layout === 'mobile'
      ? {viewport:{width:390,height:844},isMobile:true,hasTouch:true}
      : {viewport:{width:1280,height:900}});
    // A minute rollover supersedes the mocked planner result with a new
    // request. Pin wall time while leaving the buffer and animation timers real.
    await page.clock.setFixedTime(now);
    const settle = ()=>page.evaluate(async()=>Promise.race([
      waitForHomeAgendaRender(),
      new Promise((_,reject)=>setTimeout(()=>reject(new Error(JSON.stringify({
        pending:Boolean(_optimizerHomeRequestKey),buffering:_homeAgendaUpdateStarted != null,
        revealing:Boolean(_homeAgendaReveal),pointers:[..._homeAgendaPointers],
        focused:document.activeElement?.id,hidden:document.hidden
      }))),12000))
    ]));
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_v2','[]');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
    });
    await page.goto(BASE,{waitUntil:'load'});
    await settle();
    await page.evaluate(({habits,settings})=>{
      cancelHomeAgendaRefinement('buffer test');
      sortSettings = settings;
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,settings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      window.originalPlanner = buildWeekAgendaOffMain;
      buildWeekAgendaOffMain = (data,cfg,count)=>new Promise((resolve,reject)=>{
        const week = buildWeekAgenda(data,cfg,count);
        window.bufferWeek = week;
        window.finishBufferSolve = (replacement=week)=>resolve(replacement);
        window.failBufferSolve = ()=>reject(new Error('test solve failure'));
      });
      window.bufferPlanner = buildWeekAgendaOffMain;
    },{habits:[
      baseHabit({hid:'first',name:'First',type:'task',dueDate:now,createdAt:now-86400000}),
      baseHabit({hid:'second',name:'Second',type:'task',dueDate:now,createdAt:now-86400000}),
      baseHabit({hid:'third',name:'Third',type:'task',dueDate:now,createdAt:now-86400000})
    ],settings:plannerSettings([],{agendaOptimizer:false,minimalMode:false})});
    // Fixture population can reveal Calendar; measure navigation after that
    // initial appearance has settled, before exercising the log transition.
    await page.waitForTimeout(220);

    await page.evaluate(()=>{
      const list = $('list');
      window.beforeBufferNode = list.querySelector('.swipe-row');
      window.beforeSecondTop = list.querySelectorAll('.swipe-row')[1].getBoundingClientRect().top;
      // A resting reorder grip occupies space even though it is transparent.
      // Exercise it on every layout, including cards without a natural grip.
      const card = window.beforeBufferNode.querySelector('.ting-card');
      if(!card.querySelector('.agenda-drag-handle')){
        const grip = document.createElement('button');
        grip.className = 'agenda-drag-handle';
        card.prepend(grip);
      }
      window.beforeBufferHeight = list.getBoundingClientRect().height;
      window.beforeShell = (document.body.dataset.paneCount === '1'
        ? ['open-about','open-overview','open-add'] : ['open-about','bar-open-search']).map(id=>{
        const rect = $(id).getBoundingClientRect();
        return {id,x:rect.x,y:rect.y};
      });
      // Observe the end of the real click task: first tap marks the card done
      // in place, keeps the list stationary and interactive for rapid follow-up
      // taps, and shows the thin horizontal settling bar.
      list.querySelector('[data-pulse="0"]').addEventListener('click',()=>{
        const firstCard = list.querySelector('.swipe-row[data-hid="first"] .ting-card');
        window.batchTapImmediate = !list.inert && !list.classList.contains('is-agenda-updating')
          && firstCard.classList.contains('is-done') && firstCard.classList.contains('is-batch-logged')
          && $('home-agenda-progress').dataset.state === 'batch'
          && $('action-toast').classList.contains('show');
      },{once:true});
    });
    const logButton = page.locator('#list [data-pulse="0"]').first();
    if(layout === 'mobile')await logButton.tap();
    else await logButton.click();
    const stationary = await page.evaluate(()=>{
      const list = $('list');
      // Presentation calls during the stationary batch window must not strip
      // in-place completion marks or move cards under the user's thumb.
      renderHomePresentationOnly();
      const rows = list.querySelectorAll('.swipe-row');
      return {
        immediate:window.batchTapImmediate,
        inert:list.inert,
        masked:list.classList.contains('is-agenda-updating'),
        batchActive:homeQuickLogBatchActive(),
        progressState:$('home-agenda-progress').dataset.state,
        progressHeight:$('home-agenda-progress').getBoundingClientRect().height,
        sameNode:window.beforeBufferNode === rows[0],
        secondDelta:rows[1].getBoundingClientRect().top - window.beforeSecondTop,
        heightDelta:list.getBoundingClientRect().height - window.beforeBufferHeight,
        shellStable:window.beforeShell.every(({id,x,y})=>{
          const rect = $(id).getBoundingClientRect();
          return Math.abs(rect.x-x)<1 && Math.abs(rect.y-y)<1 && !$(id).closest('[inert]');
        })
      };
    });
    assert(stationary.immediate,'first log tap marks card done in-place, starts batch bar, and leaves list tappable');
    assert(!stationary.inert && !stationary.masked && stationary.batchActive,'list stays interactive during tap-tap-tap window');
    assert.equal(stationary.progressState,'batch','thin horizontal settling bar is active');
    assert.equal(stationary.progressHeight,0,'progress bar takes zero layout height');
    assert(stationary.sameNode && Math.abs(stationary.secondDelta)<0.5 && Math.abs(stationary.heightDelta)<1,
      'stationary window preserves mounted rows, neighbor positions, and list height');
    assert(stationary.shellStable,'page navigation stays in place and usable during batch window');

    // Accidental double-tap on the already checked-off card does not double-log
    // and preserves the active Undo toast for that completion.
    if(layout === 'mobile')await logButton.tap();
    else await logButton.click();
    const afterDoubleTap = await page.evaluate(()=>({
      logs:actualLogs(load()[0].logs).length,
      toastOpen:$('action-toast').classList.contains('show'),
      toastText:$('action-text').textContent,
      pendingHid:pendingAction?.hid || ''
    }));
    assert.equal(afterDoubleTap.logs,1,
      'double-tapping an already-checked card during the batch window does not double-log');
    assert(afterDoubleTap.toastOpen && afterDoubleTap.pendingHid === 'first'
      && afterDoubleTap.toastText.includes('Already logged First'),
      'accidental double-tap preserves the Undo action toast instead of dismissing it');

    // Immediate second tap on the next card works with zero layout shift!
    const secondButton = page.locator('#list [data-pulse="1"]').first();
    if(layout === 'mobile')await secondButton.tap();
    else await secondButton.click();
    const afterSecond = await page.evaluate(()=>{
      const list = $('list');
      const secondCard = list.querySelector('.swipe-row[data-hid="second"] .ting-card');
      return {
        firstLogs:actualLogs(load()[0].logs).length,
        secondLogs:actualLogs(load()[1].logs).length,
        secondDone:secondCard.classList.contains('is-done') && secondCard.classList.contains('is-batch-logged'),
        stillInteractive:!list.inert && !list.classList.contains('is-agenda-updating'),
        secondDelta:list.querySelectorAll('.swipe-row')[1].getBoundingClientRect().top - window.beforeSecondTop
      };
    });
    assert.equal(afterSecond.firstLogs,1);
    assert.equal(afterSecond.secondLogs,1,'second rapid tap logs immediately');
    assert(afterSecond.secondDone && afterSecond.stillInteractive && Math.abs(afterSecond.secondDelta)<0.5,
      'rapid tap-tap-tap marks multiple items done without shifting the list');
    await page.screenshot({path:`test-results/home-batch-stationary-${layout}.png`,animations:'disabled'});

    // Hold a pointer down past the normal settle time: batch must pause and
    // keep controls intact until the finger releases.
    await page.mouse.move(2,300);
    await page.mouse.down();
    const fill = ()=>page.evaluate(()=>{
      const track = $('home-agenda-progress').firstElementChild;
      return track.firstElementChild.getBoundingClientRect().width / track.getBoundingClientRect().width;
    });
    const heldFill = await fill();
    await page.waitForTimeout(1200);
    assert(Math.abs(await fill()-heldFill)<.01,'holding the list freezes the bar in place');
    assert(await page.evaluate(()=>!$('list').inert && homeQuickLogBatchActive()
      && $('home-agenda-progress').dataset.paused === 'true'),
      'holding a pointer pauses batch settling so skeletons never ambush an active gesture');
    await page.mouse.up();

    // A slow solve must not spend its remaining runtime under placeholders.
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving');
    await page.waitForTimeout(700);
    const waitingFill = await fill();
    assert(waitingFill >= heldFill-.01 && waitingFill > .5 && waitingFill < 1,
      'progress does not rewind or indicate completion while a slow solve is pending');
    assert(await page.evaluate(()=>{
      renderHomePresentationOnly();
      const list = $('list');
      return !list.inert && !list.querySelector('.agenda-skeleton-face')
        && window.beforeBufferNode === list.querySelector('.swipe-row')
        && list.querySelectorAll('.is-batch-logged').length === 2
        && Math.abs(list.querySelectorAll('.swipe-row')[1].getBoundingClientRect().top-window.beforeSecondTop)<0.5;
    }),'slow planning leaves the same checked cards and their neighbors in place');

    await page.evaluate(()=>{
      const field = document.createElement('input');
      field.id = 'buffer-note';
      document.body.appendChild(field);
      field.focus();
      field.value = 'draft';
      window.finishBufferSolve();
    });
    await page.waitForTimeout(800);
    assert(await page.evaluate(()=>!$('list').inert && document.activeElement.id === 'buffer-note'
      && $('buffer-note').value === 'draft'),'a finished solve waits while a field has focus');
    await page.evaluate(()=>{
      $('buffer-note').blur();$('buffer-note').remove();
    });
    await page.waitForFunction(()=>$('list').classList.contains('is-agenda-updating'),null,{timeout:4000});
    // Hold the cover while measuring it, even on slow screenshot runners.
    await page.mouse.down();
    const pending = await page.evaluate(()=>{
      const list = $('list');
      renderHomePresentationOnly();
      return {inert:list.inert,busy:list.getAttribute('aria-busy'),
        progressState:$('home-agenda-progress').dataset.state,
        shellStable:window.beforeShell.every(({id,x,y})=>{
          const rect = $(id).getBoundingClientRect();
          return Math.abs(rect.x-x)<1 && Math.abs(rect.y-y)<1 && !$(id).closest('[inert]');
        }),
        masked:list.classList.contains('is-agenda-updating'),
        sameNode:window.beforeBufferNode === list.querySelector('.swipe-row'),
        delta:list.getBoundingClientRect().height-window.beforeBufferHeight};
    });
    assert(pending.shellStable,'page navigation stays in place and usable during the update');
    assert(pending.inert && pending.busy === 'true' && pending.masked,'settling visibly covers and disables old controls');
    assert.equal(pending.progressState,'ready','bar finishes when the list is ready to swap');
    assert(pending.sameNode && Math.abs(pending.delta)<1,'buffer preserves mounted rows and list height');
    const slots = await page.locator('#list .swipe-row').first().evaluate(row=>{
      const face = row.querySelector('.agenda-skeleton-face');
      const rect = row.getBoundingClientRect();
      const shapes = [...face.querySelectorAll('.agenda-skeleton-part')];
      const grip = row.querySelector('.agenda-drag-handle').getBoundingClientRect();
      return {icon:shapes.some(shape=>shape.dataset.part === 'icon'),
        phantomGrip:shapes.some(shape=>{
          const slot = shape.getBoundingClientRect();
          return shape.dataset.part === 'icon' && slot.left < grip.right && slot.right > grip.left
            && Math.abs((slot.left+slot.right)/2-(grip.left+grip.right)/2) < 12;
        }),
        text:shapes.some(shape=>shape.dataset.part === 'text'),
        fits:shapes.every(shape=>{
          const slot = shape.getBoundingClientRect();
          return slot.left >= rect.left-1 && slot.right <= rect.right+1
            && slot.top >= rect.top-1 && slot.bottom <= rect.bottom+1;
        })};
    });
    assert(slots.icon && slots.text && slots.fits,'minimal placeholders trace real card slots without overflowing');
    assert(!slots.phantomGrip,'the invisible reorder grip does not create a shape beside the emoji');
    assert(await page.locator('#list .section-header-label').first().isVisible(),
      'day headings remain visible so the loading state preserves orientation');
    assert(await page.evaluate(()=>$('home-agenda-update-status').textContent === 'Updating agenda…'
      && !$('home-agenda-update-status').closest('[inert]')),
      'refresh status remains available to assistive technology outside the inert list');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await page.locator('#list .agenda-skeleton-face').first().evaluate(face=>
      getComputedStyle(face,'::after').animationName),'none','reduced motion keeps static placeholders');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.waitForTimeout(220);
    assert(Math.abs(await fill()-1)<.01,'progress reaches the end under the protective cover');
    assert.equal(await page.locator('.home-samples-link .agenda-skeleton-part[data-part="text"]').count(),2,
      'the samples shortcut retains both lines of text under the cover');
    await page.screenshot({path:`test-results/home-buffer-${layout}.png`,animations:'disabled'});
    const box = await page.locator('#list .swipe-row').first().boundingBox();
    await page.mouse.up();
    await page.mouse.click(box.x+30,box.y+box.height/2);
    assert.equal(await page.evaluate(()=>actualLogs(load()[0].logs).length),1,'a tap on the covered row cannot log it again');

    await page.evaluate(()=>{
      const closed = document.createElement('div');
      closed.id = 'buffer-closed-editor';
      closed.className = 'sheet-wrap';
      closed.innerHTML = '<input aria-label="closed editor">';
      document.body.appendChild(closed);
      closed.querySelector('input').focus();
    });
    await page.waitForFunction(()=>$('list').classList.contains('is-agenda-revealing'));
    assert(await page.evaluate(()=>$('list').inert && $('list').getAttribute('aria-busy') === 'true'
      && Boolean(document.querySelector('.home-agenda-transition'))),
      'the old skeleton and incoming cards overlap while controls remain protected');
    const incoming = await page.locator('#list [data-pulse="2"]').first().boundingBox();
    await page.mouse.move(incoming.x+incoming.width/2,incoming.y+incoming.height/2);
    await page.mouse.down();
    assert(await page.evaluate(()=>$('list').inert),'press begins during the protected reveal');
    await settle();
    await page.mouse.up();
    assert.equal(await page.evaluate(()=>actualLogs(load()[2].logs).length),0,
      'a press starting during reveal cannot log the new card on release');
    await page.evaluate(()=>$('buffer-closed-editor').remove());
    assert.equal(await page.locator('#list .swipe-row[data-hid="first"]').count(),0,'first completed task leaves when the finished plan appears');
    assert.equal(await page.locator('#list .swipe-row[data-hid="second"]').count(),0,'second completed task leaves in the same single settled transition');
    assert.equal(await page.locator('#list .swipe-row[data-hid="third"]').count(),1,'untapped third task stays on the settled agenda');
    assert(await page.evaluate(()=>!$('list').inert && !$('list').hasAttribute('aria-busy')
      && !$('list').classList.contains('is-agenda-updating')
      && !$('home-agenda-progress').hasAttribute('data-state')),'the finished agenda restores interaction and hides progress bar');
    assert.equal(await page.locator('#home-agenda-update-status').textContent(),'Agenda ready.',
      'completion is announced when the agenda becomes usable');
    assert.equal(await page.locator('.home-agenda-transition,.agenda-skeleton-face').count(),0,
      'the crossfade leaves no stale decorative layer');
    assert(await page.evaluate(()=>window.beforeShell.every(({id,x,y})=>{
      const rect = $(id).getBoundingClientRect();
      return Math.abs(rect.x-x)<1 && Math.abs(rect.y-y)<1;
    })),'revealing Search after the first completion keeps existing navigation targets in place');
    console.log('ok: log buffer, fixed geometry, covered taps and focused drafts');

    const superseded = await page.evaluate(()=>{
      const data = load();
      data[2].name = 'Intermediate title';
      save(data);render();
      const oldResult = window.finishBufferSolve;
      data[2].name = 'Final title';
      save(data);render();
      window.latestBufferSolve = window.finishBufferSolve;
      oldResult();
      return $('list').inert;
    });
    assert(superseded,'rapid edits retain the loading cover');
    await page.waitForTimeout(400);
    assert(await page.evaluate(()=>$('list').inert && !$('list').textContent.includes('Intermediate title')),
      'an obsolete worker result cannot uncover or repaint the old revision');
    await page.evaluate(()=>window.latestBufferSolve());
    await settle();
    assert.equal(await page.locator('#list .ting-name').first().textContent(),'Final title','only the latest edit becomes visible');
    console.log('ok: rapid edits discard obsolete results without uncovering the list');

    await page.evaluate(()=>{
      window.resumeRow = $('list').querySelector('.swipe-row');
      _optimizerHomeReadyKey = '';
      renderHomeIfChanged(true,{__reopenRefresh:true});
    });
    await page.waitForTimeout(300);
    assert(await page.evaluate(()=>!$('list').inert && window.resumeRow.isConnected
      && !$('list').querySelector('.agenda-skeleton-face')
      && $('home-agenda-progress').dataset.state === 'solving'),'slow reopen keeps the mounted agenda usable');
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert(await page.evaluate(()=>window.resumeRow.isConnected && !$('home-agenda-progress').dataset.state),
      'an identical reopen clears progress without replacing cards');

    await page.evaluate(()=>{
      const data = load();
      const week = structuredClone(_homeRenderedWeek);
      week.days[0].timeline.find(row=>row.kind === 'fill').dropAt = Date.now()-1000;
      saveHomeAgendaCache(data,week);
      _optimizerHomeReadyKey = '';
      render();
      window.cachedRow = $('list').querySelector('.swipe-row');
    });
    await page.waitForFunction(()=>_optimizerHomeWorkerInFlight);
    assert(await page.evaluate(()=>window.cachedRow.isConnected && !$('list').inert
      && !$('list').querySelector('.agenda-skeleton-face')),'expired cached slot remains visible during idle replan');
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert(await page.evaluate(()=>!$('list').inert && !$('home-agenda-progress').dataset.state),
      'idle refresh leaves no cover or progress');
    console.log('ok: stale cache and foreground resume keep usable cards');

    // Deliver a changed background plan while a finger is still down. The
    // original node must survive the gesture and its follow-up click window.
    await page.mouse.move(2,300);
    await page.mouse.down();
    await page.evaluate(()=>{
      window.backgroundNode = $('list').querySelector('.swipe-row');
      _optimizerHomeReadyKey = '';
      queueOptimizedHomeRender(load(),{__backgroundRefresh:true,__forceReplan:true});
      const week = window.bufferWeek;
      const row = week.days[0].timeline.find(row=>row.kind === 'fill');
      row.start += 60000;
      row.end += 60000;
      window.finishBufferSolve(week);
    });
    await page.waitForTimeout(750);
    assert(await page.evaluate(()=>window.backgroundNode === $('list').querySelector('.swipe-row')
      && !$('list').inert),'background result waits for the held gesture with the original controls intact');
    await page.mouse.up();
    await page.waitForTimeout(300);
    assert(await page.evaluate(()=>window.backgroundNode === $('list').querySelector('.swipe-row')),'the released gesture gets a quiet interval before replacement');
    await settle();
    assert(await page.evaluate(()=>!$('list').inert && window.backgroundNode !== $('list').querySelector('.swipe-row')),'changed background plan appears after the gesture and loading buffer');
    console.log('ok: background changes wait for gestures and a quiet interval');

    await page.evaluate(({habits})=>{
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      $('list').querySelectorAll('.swipe-row')[7].scrollIntoView({block:'start'});
    },{habits:Array.from({length:18},(_,i)=>baseHabit({hid:`scroll-${i}`,name:`Review item ${i+1}`,
      type:'task',durationMinutes:10,dueDate:now,createdAt:now-86400000}))});
    await page.waitForTimeout(700);
    const refresh = await page.evaluate(()=>{
      const list = $('list');
      const host = homeReadingScrollHost(list) || document.scrollingElement;
      const before = host.scrollTop;
      let during;
      // Force layout after the old rows leave, before the first new row mounts.
      const original = updateQuotaBar;
      updateQuotaBar = kb=>{
        during = host.scrollTop;
        original(kb);
      };
      try{render({__optimizedWeek:_homeRenderedWeek});}
      finally{updateQuotaBar = original;}
      const blocks = document.createElement('div');
      for(const start of [Date.now(),Date.now()+86400000]){
        appendHomeBlockedCard(blocks,{start,end:start+60000,label:'sleep'});
      }
      return {before,during,after:host.scrollTop,min:list.style.minHeight,
        keys:[...blocks.children].map(homeReadingElementKey)};
    });
    assert(refresh.before > 0 && refresh.during === refresh.before && refresh.after === refresh.before,
      'rebuilding an unchanged agenda keeps the scroll offset even during layout');
    assert.equal(refresh.min,'');
    assert(refresh.keys.every(Boolean) && new Set(refresh.keys).size === 2,
      'same-name busy times on different days have distinct reading anchors');
    const anchor = await page.evaluate(()=>{
      const row = [...$('list').querySelectorAll('.swipe-row')].find(row=>{
        const rect = row.getBoundingClientRect();
        return rect.top >= 80 && rect.top < 500;
      });
      const anchor = {hid:row.dataset.hid,top:row.getBoundingClientRect().top};
      logTing(0,{feedback:false});
      refreshOpenViews();
      window.finishBufferSolve();
      return anchor;
    });
    await settle();
    const afterTop = await page.locator(`#list .swipe-row[data-hid="${anchor.hid}"]`).first()
      .evaluate(row=>row.getBoundingClientRect().top);
    assert(Math.abs(afterTop-anchor.top)<2,'removing a row above the viewport preserves the visible reading position');
    console.log('ok: scrolled agenda keeps the visible item in place after logging');

    const survivor = await page.evaluate(()=>{
      const list = $('list');
      const snapshot = captureHomeReadingPosition(list);
      const row = [...list.children].find(el=>homeReadingElementKey(el) === snapshot.key);
      const second = row.nextElementSibling;
      const third = second.nextElementSibling;
      const survivor = {hid:third.dataset.hid,top:third.getBoundingClientRect().top};
      // Tap two consecutive visible items in a burst; the third surviving undone
      // item must anchor the viewport after the single settled replan.
      quickLog(Number(row.dataset.realIdx),row.querySelector('.ting-card'));
      quickLog(Number(second.dataset.realIdx),second.querySelector('.ting-card'));
      return survivor;
    });
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving',null,{timeout:4000});
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    const survivorTop = await page.locator(`#list .swipe-row[data-hid="${survivor.hid}"]`).first()
      .evaluate(row=>row.getBoundingClientRect().top);
    assert(Math.abs(survivorTop-survivor.top)<2,
      'completing multiple visible items in a burst keeps the next undone neighbor in place instead of jumping to the heading');
    await page.evaluate(()=>{beginHomeAgendaUpdate();finishHomeAgendaUpdate();});
    await page.waitForFunction(()=>_homeAgendaReveal?.started);
    await page.evaluate(async()=>{
      const host = homeReadingScrollHost($('list'));
      if(host)host.scrollTop += 30;
      else window.scrollBy({top:30,behavior:'instant'});
      await new Promise(requestAnimationFrame);
    });
    assert(await page.evaluate(()=>_homeAgendaReveal?.cover
      && _homeAgendaReveal.cover.firstElementChild.style.transform === 'translateY(-30px)'),
      'the decorative reveal follows scrolling without locking the page');
    await page.evaluate(()=>cancelHomeAgendaReveal());
    assert(await page.evaluate(()=>!$('list').inert && !$('list').hasAttribute('aria-busy')
      && !$('empty').inert && !$('home-week-plan').inert && !document.querySelector('.home-agenda-transition')),
      'an interrupted reveal releases all controls and removes its layer');
    console.log('ok: completing the visible anchor, scrolling during reveal and interrupted cleanup');

    await page.evaluate(()=>{
      buildWeekAgendaOffMain = ()=>Promise.reject(new Error('test solve failure'));
      _optimizerHomeReadyKey = '';
      render({__skipFreshnessGate:true});
    });
    await page.waitForFunction(()=>_optimizerHomeRequestKey === '' && !_homeAgendaReveal);
    assert(await page.evaluate(()=>!$('list').inert && !$('list').classList.contains('is-agenda-updating')
      && Boolean($('list').querySelector('.ting-card'))),'a failed solve restores usable controls');
    assert.deepEqual(errors,[]);
    console.log('ok: failed solve releases buffer');

    const rich = await page.evaluate(({habits})=>{
      _optimizerHomeRenderError = null;
      save(normalize(habits));
      setDoingNow('reading',Date.now()-300000,dayStart(Date.now()),{
        completionMode:'auto',sessionMinutes:30,targetAt:Date.now()+1500000
      });
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      const list = $('list');
      appendHomeTravelCard(list,'start','end',Date.now());
      appendHomeBlockedCard(list,{label:'Meeting with a long title that overflows the available space',
        start:Date.now(),end:Date.now()+1800000});
      const before = list.getBoundingClientRect().height;
      beginHomeAgendaUpdate();
      const compact = [...list.querySelectorAll('.travel-card,.blocked-card')].map(row=>{
        const lines = [...row.querySelectorAll('.agenda-skeleton-part[data-part="text"]')];
        return [...row.querySelectorAll('.timeline-card-copy b,.timeline-card-copy small')].every(el=>{
          const box = el.getBoundingClientRect();
          return lines.some(line=>{
            const slot = line.getBoundingClientRect();
            return Math.abs(slot.y+slot.height/2-box.y-box.height/2)<2
              && slot.left >= box.left-1 && slot.right <= box.right+1;
          });
        });
      });
      return {compact,session:Boolean($('list').querySelector('.session-progress')),
        crown:Boolean($('list').querySelector('.breakable-crown')),
        tracks:$('list').querySelectorAll('.agenda-skeleton-part[data-part="progress"]').length,
        delta:$('list').getBoundingClientRect().height-before};
    },{habits:[
      baseHabit({hid:'reading',name:'Read a chapter and write a few notes',target:1,
        emoji:'📖',durationMinutes:30,createdAt:now-86400000}),
      baseHabit({hid:'report',name:'Work on the report',target:1,emoji:'📝',
        durationMinutes:90,breakable:true,minChunkMinutes:15,createdAt:now-86400000})
    ]});
    assert.deepEqual(rich.compact,[true,true],'travel and busy rows retain both text positions and clip long labels');
    assert(rich.session && rich.crown && rich.tracks >= 3 && Math.abs(rich.delta)<1,
      'timer labels, progress tracks, crown controls and wrapped titles retain their card geometry');
    await page.waitForTimeout(220);
    await page.screenshot({path:`test-results/home-buffer-rich-${layout}.png`,animations:'disabled'});
    await page.evaluate(()=>finishHomeAgendaUpdate());
    assert(await page.evaluate(()=>Boolean(_homeAgendaReveal) && $('list').inert),
      'a rich card also reveals under a protected crossfade');
    const deferred = await page.evaluate(()=>{
      const row = $('list').querySelector('.swipe-row');
      sortSettings.showCueOnCards = false;
      renderHomePresentationOnly();renderHomePresentationOnly();
      return row === $('list').querySelector('.swipe-row') && $('list').inert;
    });
    assert(deferred,'presentation changes coalesce while the incoming list is still covered');
    await settle();
    assert.equal(await page.locator('#list .ting-cue').count(),0,
      'a presentation change requested during the fade is applied when it completes');
    await page.evaluate(()=>{beginHomeAgendaUpdate();finishHomeAgendaUpdate();});
    await page.evaluate(()=>beginHomeAgendaUpdate());
    assert(await page.evaluate(()=>!_homeAgendaReveal && $('list').inert
      && !document.querySelector('.home-agenda-transition')),
      'an update arriving during a reveal retires the old layer and keeps controls covered');
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.evaluate(()=>{finishHomeAgendaUpdate();clearDoingNow('reading');});
    assert(await page.evaluate(()=>!_homeAgendaReveal && !$('list').inert
      && !document.querySelector('.home-agenda-transition,.agenda-skeleton-face')),
      'reduced motion restores the complete card immediately without a transitional layer');
    console.log('ok: rich cards, superseded crossfades and reduced motion');
    await page.emulateMedia({reducedMotion:'no-preference'});
    await page.evaluate(({habits})=>{
      buildWeekAgendaOffMain = window.bufferPlanner;
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
    },{habits:[baseHabit({hid:'last-task',name:'Last task',type:'task',dueDate:now,createdAt:now-86400000})]});
    const lastButton = page.locator('#list [data-pulse="0"]').first();
    if(layout === 'mobile')await lastButton.tap();
    else await lastButton.click();
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving',null,{timeout:1500});
    await page.evaluate(()=>{
      // Simulate crossing a planner minute during the solve.
      _optimizerHomeRequestKey += '-stale';
      window.staleSolve = window.finishBufferSolve;
      window.staleSolve();
    });
    await page.waitForFunction(()=>window.finishBufferSolve !== window.staleSolve);
    assert(await page.evaluate(()=>!$('list').inert && !$('list').querySelector('.agenda-skeleton-face')),
      'a stale result retries without covering the last card');
    await page.evaluate(()=>window.finishBufferSolve());
    await page.waitForFunction(()=>$('list').classList.contains('is-agenda-revealing'));
    assert(await page.evaluate(()=>$('empty').textContent.includes('all clear') && $('empty').inert
      && getComputedStyle($('empty')).animationName === 'home-agenda-reveal'),
      'completing the final task settles briskly and reveals the empty state within the same protected transition');
    await settle();
    assert(await page.evaluate(()=>!$('empty').inert && !$('home-week-plan').inert && !$('list').inert),
      'all home content becomes usable when the transition finishes');
    assert.deepEqual(errors,[]);
    console.log('ok: actual final-item tap transitions into the empty state');

    // Breakable in-place chunk taps and Undo during an active batch window.
    await page.evaluate(({habits})=>{
      buildWeekAgendaOffMain = window.bufferPlanner;
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      // Simulate a partial 20m agenda chunk so two rapid taps advance 20m -> 40m.
      const brkRow = $('list').querySelector('.swipe-row[data-hid="brk-batch"]');
      if(brkRow)brkRow.dataset.chunkMinutes = '20';
    },{habits:[
      baseHabit({hid:'brk-batch',name:'Study',target:1,durationMinutes:60,breakable:true,minChunkMinutes:15,createdAt:now-86400000}),
      baseHabit({hid:'undo-batch',name:'Quick chore',type:'task',dueDate:now,createdAt:now-86400000})
    ]});
    const brkBtn = page.locator('#list .swipe-row[data-hid="brk-batch"] [data-pulse]').first();
    if(layout === 'mobile'){await brkBtn.tap();await brkBtn.tap();}
    else{await brkBtn.click();await brkBtn.click();}
    const brkState = await page.evaluate(()=>{
      const row = $('list').querySelector('.swipe-row[data-hid="brk-batch"]');
      const card = row.querySelector('.ting-card');
      return {
        label:row.querySelector('.breakable-progress-label').textContent,
        done:breakableProgressMinutes(load()[0]),
        notDoneYet:!card.classList.contains('is-done'),
        stillInteractive:!$('list').inert
      };
    });
    assert.equal(brkState.done,40,'two rapid taps on a breakable item log two chunks immediately');
    assert.equal(brkState.label,'40/60m','breakable progress label updates in place during the batch window');
    assert(brkState.notDoneYet && brkState.stillInteractive,'partial breakable taps stay active and tappable');
    const undoChoreBtn = page.locator('#list .swipe-row[data-hid="undo-batch"] [data-pulse]').first();
    if(layout === 'mobile')await undoChoreBtn.tap();
    else await undoChoreBtn.click();
    assert.equal(await page.evaluate(()=>actualLogs(load()[1].logs).length),1,'chore logged during active batch');
    await page.locator('#action-undo').click();
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving',null,{timeout:2000});
    assert.equal(await page.evaluate(()=>actualLogs(load()[1].logs).length),0,'undo during batch immediately reverts the log');
    assert(await page.evaluate(()=>!$('list').inert && !$('list').querySelector('.is-batch-logged')
      && !$('list').querySelector('.agenda-skeleton-face')),'undo clears the checkmark before the replacement plan arrives');
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert.equal(await page.locator('#list .swipe-row[data-hid="undo-batch"]').count(),1,'undone task stays on the agenda');
    assert.deepEqual(errors,[]);
    console.log('ok: breakable rapid chunk taps and undo during active batch window');

    // Delete while a log is solving, then restore before either result lands.
    await page.evaluate(()=>{
      const row = $('list').querySelector('[data-hid="undo-batch"]');
      quickLog(1,row.querySelector('.ting-card'));
    });
    await page.waitForFunction(()=>_optimizerHomeWorkerInFlight);
    await page.evaluate(()=>{
      window.oldLog = window.finishBufferSolve;
      doNuke(0);
      window.oldDelete = window.finishBufferSolve;
      window.oldLog();
    });
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving');
    assert(await page.evaluate(()=>!$('list').inert && $('list').querySelector('[data-hid="brk-batch"]').inert
      && $('list').querySelector('[data-hid="undo-batch"]').inert && pendingAction.type === 'delete'),
      'deleted rows and index-shifted gesture handlers are disabled while Restore remains available');
    await page.locator('#action-undo').click();
    await page.evaluate(()=>window.oldDelete());
    assert(await page.evaluate(()=>load().map(h=>h.hid).join() === 'brk-batch,undo-batch'
      && actualLogs(load()[1].logs).length === 1 && !$('list').querySelector('.is-pending-removal')
      && !$('list').querySelector('.swipe-row[inert]')),'restore preserves the other log and releases matching rows');
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert(await page.evaluate(()=>load().filter(h=>h.hid === 'brk-batch').length === 1
      && $('list').querySelector('.swipe-row[data-hid="brk-batch"]')),'one restored habit can have multiple agenda chunks');
    assert.equal(await page.locator('#list [data-hid="undo-batch"]').count(),0);
    await page.evaluate(()=>doNuke(0));
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert(await page.evaluate(()=>!$('list').querySelector('.ting-card') && !$('empty').inert),
      'deleting the final active card reaches an interactive empty state');
    await page.locator('#action-undo').click();
    await page.evaluate(()=>window.finishBufferSolve());
    await settle();
    assert(await page.evaluate(()=>$('list').querySelector('[data-hid="brk-batch"]') && !$('list').inert
      && !$('list').querySelector('.agenda-skeleton-face')),'restoring from empty returns to a usable list');
    console.log('ok: delete, stale worker results, restore, and empty-state recovery');

    // A log can still be undone from the toast while the cards are covered.
    await page.evaluate(()=>{
      const item = load()[0];
      window.minutesBeforeUndo = breakableProgressMinutes(item);
      quickLog(0,$('list').querySelector('.ting-card'));
    });
    await page.waitForFunction(()=>_optimizerHomeWorkerInFlight);
    await page.evaluate(()=>window.finishBufferSolve());
    await page.waitForFunction(()=>$('list').classList.contains('is-agenda-updating'));
    await page.evaluate(()=>{
      $('action-undo').click();
      window.finishBufferSolve();
    });
    await settle();
    assert(await page.evaluate(()=>breakableProgressMinutes(load()[0]) === window.minutesBeforeUndo
      && !$('list').inert && !$('home-agenda-progress').dataset.state),
      'undo during the skeleton supersedes the completed solve and releases controls');

    // Reorder after logging. An old index must never undo a different item.
    await page.evaluate(()=>{
      quickLog(0,$('list').querySelector('.ting-card'));
      const data = load();
      data.reverse();
      save(data);
      executeUndo();
      window.failBufferSolve();
    });
    await assert.rejects(settle(),/test solve failure/);
    assert(await page.evaluate(()=>load()[1].hid === 'brk-batch'
      && breakableProgressMinutes(load()[1]) === window.minutesBeforeUndo
      && actualLogs(load()[0].logs).length === 1 && !$('list').inert
      && !$('list').querySelector('.swipe-row[inert]') && !$('home-agenda-progress').dataset.state),
      'undo follows the item ID across reorder and a rejected solve rebuilds usable controls');
    await page.evaluate(()=>{_optimizerHomeRenderError = null;});
    console.log('ok: undo during transition, reorder and failed solve recovery');

    // Logging a secondary breakable chunk updates the primary card's visible
    // progress dial in place during the stationary window.
    await page.evaluate(({habits,settingsWithLunch})=>{
      sortSettings = settingsWithLunch;
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,settingsWithLunch,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
    },{habits:[
      baseHabit({hid:'split-brk',name:'Deep work',target:1,durationMinutes:120,breakable:true,minChunkMinutes:30,createdAt:now-86400000})
    ],settingsWithLunch:plannerSettings([
      {label:'Lunch',days:[],start:660,end:720}
    ],{agendaOptimizer:false,minimalMode:false})});
    const splitSetup = await page.evaluate(()=>{
      const rows = [...$('list').querySelectorAll('.swipe-row[data-hid="split-brk"]')];
      return {
        count:rows.length,
        primaryHasDial:Boolean(rows[0]?.querySelector('.breakable-crown')),
        secondaryHasDial:Boolean(rows[1]?.querySelector('.breakable-crown')),
        secondaryChunk:Number(rows[1]?.dataset.chunkMinutes || 0)
      };
    });
    assert(splitSetup.count >= 2 && splitSetup.primaryHasDial && !splitSetup.secondaryHasDial && splitSetup.secondaryChunk > 0,
      `split breakable fixture should render a primary dial card and secondary chunk card (${JSON.stringify(splitSetup)})`);
    const secondaryPulse = page.locator('#list .swipe-row[data-hid="split-brk"]').nth(1).locator('[data-pulse]');
    if(layout === 'mobile')await secondaryPulse.tap();
    else await secondaryPulse.click();
    const afterSecondaryChunk = await page.evaluate(({expectedChunk})=>{
      const rows = [...$('list').querySelectorAll('.swipe-row[data-hid="split-brk"]')];
      return {
        primaryLabel:rows[0].querySelector('.breakable-progress-label')?.textContent,
        primaryCommitted:Number(rows[0].querySelector('.breakable-crown')?.dataset.committed || 0),
        secondaryDone:rows[1].querySelector('.ting-card').classList.contains('is-done'),
        expectedLabel:`${expectedChunk}/120m`
      };
    },{expectedChunk:splitSetup.secondaryChunk});
    assert.equal(afterSecondaryChunk.primaryLabel,afterSecondaryChunk.expectedLabel,
      'logging a secondary chunk updates the primary card visible progress label in place');
    assert.equal(afterSecondaryChunk.primaryCommitted,splitSetup.secondaryChunk,
      'logging a secondary chunk updates the primary crown dial committed value in place');
    assert.equal(afterSecondaryChunk.secondaryDone,true,'the claimed secondary chunk card marks itself done');
    await page.evaluate(baseSettings=>{
      cancelHomeQuickLogBatch('split test cleanup');
      sortSettings = baseSettings;
    },plannerSettings([],{agendaOptimizer:false,minimalMode:false}));
    console.log('ok: secondary breakable chunk syncs primary progress dial in place');

    // Warm worker preservation: superseding a presolve whose result has already
    // returned (waiting at the batch settle gate) must NOT terminate the worker.
    // Superseding a solve that is genuinely still in flight MUST cancel it.
    await page.evaluate(({habits})=>{
      buildWeekAgendaOffMain = window.bufferPlanner;
      save(normalize(habits));
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      window._origCancelWorker = cancelAgendaPlannerWorkerRequests;
      window._workerCancelCalls = 0;
      cancelAgendaPlannerWorkerRequests = (...args)=>{
        window._workerCancelCalls += 1;
        return window._origCancelWorker(...args);
      };
    },{habits:[
      baseHabit({hid:'warm-a',name:'Warm A',type:'task',dueDate:now,createdAt:now-86400000}),
      baseHabit({hid:'warm-b',name:'Warm B',type:'task',dueDate:now,createdAt:now-86400000}),
      baseHabit({hid:'warm-c',name:'Warm C',type:'task',dueDate:now,createdAt:now-86400000})
    ]});
    await page.evaluate(()=>{
      startHabitTimer(1,{toast:false});
      window.finishBufferSolve();
    });
    await settle();
    assert(await page.evaluate(()=>{
      doNuke(0);
      const shifted = load()[habitTimer.idx]?.hid === 'warm-b';
      executeUndo();
      const restored = load()[habitTimer.idx]?.hid === 'warm-b';
      window.finishBufferSolve();
      return shifted && restored;
    }),'delete and restore before a running timer preserve its item');
    await settle();
    await page.evaluate(()=>{
      clearHabitTimerSilent();
      const data = load();
      render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
      adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      window._workerCancelCalls = 0;
    });
    const warmA = page.locator('#list .swipe-row[data-hid="warm-a"] [data-pulse]').first();
    const warmB = page.locator('#list .swipe-row[data-hid="warm-b"] [data-pulse]').first();
    const warmC = page.locator('#list .swipe-row[data-hid="warm-c"] [data-pulse]').first();
    if(layout === 'mobile')await warmA.tap();
    else await warmA.click();
    // Wait for background presolve to start (~350ms), then let it finish while
    // the stationary batch window is still open.
    await page.waitForFunction(()=>Boolean(_optimizerHomeRequestKey),null,{timeout:1500});
    await page.evaluate(async()=>{
      window.finishBufferSolve();
      await Promise.resolve();
      await Promise.resolve();
    });
    await page.waitForFunction(()=>!_optimizerHomeWorkerInFlight,null,{timeout:1000});
    if(layout === 'mobile')await warmB.tap();
    else await warmB.click();
    assert.equal(await page.evaluate(()=>window._workerCancelCalls),0,
      'a follow-up tap after presolve already returned keeps the warm planner worker alive');
    // Now wait for presolve #2 to start and tap item C WHILE it is still in flight.
    await page.waitForFunction(()=>Boolean(_optimizerHomeRequestKey) && _optimizerHomeWorkerInFlight,null,{timeout:1500});
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving');
    if(layout === 'mobile')await warmC.tap();
    else await warmC.click();
    assert.equal(await page.evaluate(()=>window._workerCancelCalls),1,
      'a follow-up tap while a solve is genuinely in flight cancels the obsolete worker run');
    await page.waitForFunction(()=>$('home-agenda-progress').dataset.state === 'solving',null,{timeout:2000});
    await page.evaluate(()=>{
      cancelAgendaPlannerWorkerRequests = window._origCancelWorker;
      window.finishBufferSolve();
    });
    await settle();
    assert.deepEqual(errors,[]);
    console.log('ok: warm planner worker preserved when presolve already returned');

    for(const minimal of [true,false]){
      await page.evaluate(({habits,minimal})=>{
        sortSettings = {...sortSettings,minimalMode:minimal};
        save(normalize(habits));
        const data = load();
        render({__optimizedWeek:buildWeekAgenda(data,sortSettings,7)});
        adoptHomeAgendaReadyState(_homeRenderedWeek,data,true);
      },{minimal,habits:Array.from({length:16},(_,i)=>baseHabit({hid:`header-${i}`,
        name:`Header check ${i}`,type:'task',durationMinutes:10,dueDate:now,createdAt:now-86400000}))});
      for(const sticky of [false,true]){
        const heading = await page.evaluate(sticky=>{
          const pane = $('list').closest('.pane-list');
          if(document.body.dataset.paneCount === '1')window.scrollTo({top:sticky ? 260 : 0,behavior:'instant'});
          else pane.scrollTop = sticky ? 260 : 0;
          updateStuckSectionHeaders();
          const measure = el=>{
            const range = document.createRange();range.selectNodeContents(el);
            const rect = range.getBoundingClientRect();
            return {x:rect.x,y:rect.y,width:rect.width,height:rect.height};
          };
          const before = measure($('list').querySelector('.section-header-label'));
          beginHomeAgendaUpdate();finishHomeAgendaUpdate();
          const copy = measure(document.querySelector('.home-agenda-transition-heading .section-header-label'));
          return {before,copy};
        },sticky);
        for(const property of ['x','y','width','height']){
          assert(Math.abs(heading.before[property]-heading.copy[property])<0.02,
            `${minimal ? 'minimal' : 'full'} ${sticky ? 'sticky' : 'unscrolled'} day label keeps its actual text ${property} during the fade`);
        }
        await page.evaluate(()=>_homeAgendaRevealPromise);
      }
    }
    assert.deepEqual(errors,[]);
    console.log('ok: day-header text stays aligned in minimal/full and sticky/unscrolled layouts');
    await page.close();
    console.log(`ok: ${layout} update flow`);
    }
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
