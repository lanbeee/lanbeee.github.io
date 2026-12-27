function renderProgressive(){
  const didRender = render();
  if(didRender !== false)_homeListFingerprint = homeListFingerprint();
}

function redrawBreakableCrowns(){
  document.querySelectorAll('#list .breakable-crown').forEach(crown=>{
    if(Number.isFinite(crown._scroll))drawCrownRidges(crown.querySelector('.crown-canvas'),crown._scroll);
  });
}

// One observer covers the live Home list. IME height changes need no redraw,
// and replaced cards no longer leave behind individual resize listeners.
let breakableCrownListWidth;
new ResizeObserver(([entry])=>{
  const width = entry.contentRect.width;
  if(breakableCrownListWidth !== undefined && width !== breakableCrownListWidth)redrawBreakableCrowns();
  breakableCrownListWidth = width;
}).observe($('list'));
let breakableCrownPixelRatio = window.devicePixelRatio;
window.addEventListener('resize',()=>{
  if(window.devicePixelRatio === breakableCrownPixelRatio)return;
  breakableCrownPixelRatio = window.devicePixelRatio;
  redrawBreakableCrowns();
});

// WIRE: crown-dial gesture for breakable progress. Drag horizontally to adjust
// minutes (3px ≈ 1 min, speed-adaptive). Updates the 3-color status bar and
// pending target. The dial owns horizontal intent in both directions (forward
// only — leftward clamps at the committed floor), so it never hands off to the
// card swipe; swipe instead starts from the dedicated right-edge zone and other
// non-crown surfaces. A clean tap propagates to card (opens detail); vertical
// gestures pass through to page scroll.
function setupBreakableCrown(row,_realIdx){
  const crown = row.querySelector('.breakable-crown');
  if(!crown)return;
  const canvas = crown.querySelector('.crown-canvas');
  const label = row.querySelector('.breakable-progress-label');
  const barManual = row.querySelector('.bar-manual');
  const barCalendar = row.querySelector('.bar-calendar');
  const barAdding = row.querySelector('.bar-adding');
  const total = Math.max(1,Math.round(Number(crown.dataset.total) || 1));
  let committed = Math.max(0,Math.min(total,Math.round(Number(crown.dataset.committed) || 0)));
  let calendarMin = Math.max(0,Math.round(Number(crown.dataset.calendar) || 0));
  let manualMin = Math.max(0,Math.round(Number(crown.dataset.manual) || 0));

  const PX_PER_MIN = 3;
  crown._scroll = committed * 10;
  if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas, crown._scroll);

  let tooltip = null;
  function showTooltip(minutes){
    const adding = Math.max(0,minutes - committed);
    if(!tooltip){
      tooltip = document.createElement('span');
      tooltip.className = 'crown-tooltip';
      crown.appendChild(tooltip);
    }
    tooltip.textContent = adding > 0 ? `+${adding}m` : `${minutes}m`;
    tooltip.classList.add('visible');
  }
  function hideTooltip(){
    if(tooltip)tooltip.classList.remove('visible');
  }

  function syncVisual(minutes){
    const m = Math.max(committed,Math.min(total,Math.round(minutes)));
    if(label)label.textContent = `${m}/${total}m`;
    crown.setAttribute('aria-valuenow',m);
    crown.setAttribute('aria-label',`progress ${m} of ${total} minutes`);
    crown.classList.toggle('complete',m >= total);
    const adding = m - committed;
    const capManual = Math.min(manualMin,total);
    const capCal = Math.min(calendarMin,total - capManual);
    const capAdding = Math.min(adding,total - capManual - capCal);
    const manualPct = total > 0 ? (capManual / total) * 100 : 0;
    const calPct = total > 0 ? (capCal / total) * 100 : 0;
    const addingPct = total > 0 ? (capAdding / total) * 100 : 0;
    if(barManual)barManual.style.width = `${manualPct}%`;
    if(barCalendar)barCalendar.style.width = `${calPct}%`;
    if(barAdding)barAdding.style.width = `${addingPct}%`;
  }

  function setTarget(minutes){
    const m = Math.max(committed,Math.min(total,Math.round(minutes)));
    row.dataset.progressTarget = String(m);
    row.dataset.progressDirty = m === committed ? '0' : '1';
    syncVisual(m);
  }

  let startX,startY,prevX,velX = 0,momentumId = null,smoothAnimId = null,scrubRaf = null;
  let dragging = false,pointerId = null,pendingDx = 0,pendingTarget = null;
  const friction = 0.92;
  let minScroll = committed * 10;
  const progressRoot = row.querySelector('.breakable-progress');

  row._syncBreakableProgress = habit=>{
    if(!habit)return;
    const rawDone = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(habit) : committed;
    const nextDone = Math.max(0,Math.min(total,Math.round(rawDone)));
    const bd = typeof breakableProgressBreakdown === 'function'
      ? breakableProgressBreakdown(habit)
      : {manual:nextDone,calendar:0,total};
    committed = nextDone;
    manualMin = Math.min(Math.max(0,Math.round(bd.manual || 0)),total);
    calendarMin = Math.min(Math.max(0,Math.round(bd.calendar || 0)),total - manualMin);
    minScroll = committed * 10;
    crown.dataset.committed = String(committed);
    crown.dataset.manual = String(manualMin);
    crown.dataset.calendar = String(calendarMin);
    crown._scroll = minScroll;
    if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas,crown._scroll);
    setTarget(committed);
  };

  const cancelMomentum = () => {
    if(momentumId){cancelAnimationFrame(momentumId);momentumId=null;}
    if(smoothAnimId){cancelAnimationFrame(smoothAnimId);smoothAnimId=null;}
  };

  const cancelScrub = () => {
    if(scrubRaf){cancelAnimationFrame(scrubRaf);scrubRaf=null;}
    pendingDx = 0;
  };

  const applyScrubDx = dx => {
    if(!dx && pendingTarget == null)return;
    if(dx){
      crown._scroll = Math.max(minScroll,crown._scroll + dx * (10 / PX_PER_MIN));
      if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas,crown._scroll);
      const speed = Math.abs(velX);
      const gain = 1 + speed * 0.25;
      crown._valScroll += dx * gain;
      pendingTarget = crown._dragBase + Math.round(crown._valScroll / PX_PER_MIN);
    }
    if(pendingTarget != null){
      setTarget(pendingTarget);
      showTooltip(pendingTarget);
      pendingTarget = null;
    }
  };

  const flushScrub = () => {
    scrubRaf = null;
    const dx = pendingDx;
    pendingDx = 0;
    applyScrubDx(dx);
  };

  const startMomentum = initVel => {
    cancelMomentum();
    cancelScrub();
    const baseScroll = crown._scroll;
    const baseVal = Math.round(Number(row.dataset.progressTarget) || committed);
    let vel = initVel;
    let last = performance.now();
    const tick = now => {
      const dt = Math.min(32, Math.max(0, now - last));
      last = now;
      vel *= Math.pow(friction, dt / 16.67);
      if(Math.abs(vel) < 0.5){momentumId = null;hideTooltip();return;}
      crown._scroll = Math.max(minScroll,crown._scroll + vel * (dt / 16.67) * (10 / PX_PER_MIN));
      const derived = Math.max(committed,Math.min(total,baseVal + Math.round((crown._scroll - baseScroll) / 10)));
      setTarget(derived);
      showTooltip(derived);
      if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas,crown._scroll);
      momentumId = requestAnimationFrame(tick);
    };
    momentumId = requestAnimationFrame(tick);
  };

  crown.addEventListener('pointerdown',e=>{
    if(typeof homeSelectActive === 'function' && homeSelectActive())return;
    e.stopPropagation();
    // Exclusive gestures: refuse while reorder/swipe owns the card.
    if(typeof cardGestureBlocks === 'function' && cardGestureBlocks(row,'hold')){
      pointerId = null;
      return;
    }
    cancelMomentum();
    cancelScrub();
    startX = e.clientX;
    startY = e.clientY;
    prevX = e.clientX;
    velX = 0;
    pendingDx = 0;
    pendingTarget = null;
    dragging = false;
    pointerId = e.pointerId;
    crown._valScroll = 0;
    crown._dragBase = Math.round(Number(row.dataset.progressTarget) || committed);
    // Soft-claim so a tiny move can't arm card swipe before horizontal intent is known.
    row.dataset.crownGesture = '1';
    // Breakable crown owns most of the card — also start reorder long-press here.
    // Horizontal scrub cancels it; a still hold reveals the grip.
    if(row.dataset.agendaDraggable === '1' && typeof beginAgendaCardLongPress === 'function'){
      const realIdx = Number(row.dataset.realIdx);
      const dayBase = Number(row.dataset.dayBase);
      if(Number.isFinite(realIdx) && Number.isFinite(dayBase)){
        beginAgendaCardLongPress(row,realIdx,dayBase,e);
      }
    }
  });

  crown.addEventListener('pointermove',e=>{
    if(pointerId === null || e.pointerId !== pointerId)return;
    e.stopPropagation();
    if(typeof cardGestureOwner === 'function' && cardGestureOwner(row) === 'reorder'){
      pointerId = null;
      delete row.dataset.crownGesture;
      return;
    }
    const dxTotal = e.clientX - startX;
    const dyTotal = e.clientY - startY;

    // Reorder already armed: vertical move hands off to agenda drag.
    if(row.classList.contains('agenda-drag-ready') || row.classList.contains('agenda-longpress-armed')){
      if(typeof tryAgendaDragFromArmedPress === 'function' && tryAgendaDragFromArmedPress(row,e)){
        pointerId = null;
        delete row.dataset.crownGesture;
        return;
      }
      // Stay still while holding the armed grip — don't scrub.
      if(Math.abs(dxTotal) < 10)return;
      if(typeof cancelAgendaLongPress === 'function')cancelAgendaLongPress();
    }

    if(!dragging){
      // 10px beats the card-tap tolerance (8px) so a genuine tap or tiny
      // thumb tremor never arms a scrub and dirties the dial behind the
      // user's back. Vertical still wins when it dominates (page scroll).
      if(Math.abs(dxTotal) < 10 && Math.abs(dyTotal) < 10)return;
      if(Math.abs(dyTotal) > Math.abs(dxTotal)){
        // Vertical intent before reorder arms → drop long-press + crown claim.
        if(typeof agendaLongPressOwnsPointer === 'function' && agendaLongPressOwnsPointer(e.pointerId)
          && !row.classList.contains('agenda-drag-ready')
          && !row.classList.contains('agenda-longpress-armed')){
          if(Math.abs(dyTotal) > 8 && typeof cancelAgendaLongPress === 'function')cancelAgendaLongPress();
          else return;
        }else if(typeof agendaLongPressOwnsPointer === 'function' && agendaLongPressOwnsPointer(e.pointerId)){
          // Armed: handoff handled above; keep waiting for clearer vertical.
          return;
        }
        pointerId = null;
        delete row.dataset.crownGesture;
        return;
      }
      // The dial owns horizontal intent in BOTH directions. Scrub is
      // forward-only, so a leftward drag simply holds still (clamped at the
      // committed floor) instead of handing off to the card swipe — that
      // handoff was what made the crown feel like it "slipped" into swipe
      // while dialing. Swiping now starts from the dedicated right-edge zone
      // (and every non-crown surface: title, status bar) via the row handler.
      // Horizontal scrub — cancel reorder long-press so dial wins.
      if(typeof claimCardGesture === 'function'){
        if(!claimCardGesture(row,'scrub',{force:true})){
          pointerId = null;
          delete row.dataset.crownGesture;
          return;
        }
      }else if(typeof cancelAgendaLongPress === 'function'){
        cancelAgendaLongPress();
      }
      row.classList.remove('agenda-drag-ready','agenda-longpress-armed');
      if(typeof closeAllSwipes === 'function')closeAllSwipes();
      dragging = true;
      try{ crown.setPointerCapture(e.pointerId); }catch{ /* synthetic / lost pointer */ }
      crown.classList.add('active');
      if(progressRoot)progressRoot.classList.add('is-scrubbing');
      e.preventDefault();
    }

    const dx = e.clientX - prevX;
    prevX = e.clientX;
    velX = velX * 0.55 + dx * 0.45;
    pendingDx += dx;
    if(!scrubRaf)scrubRaf = requestAnimationFrame(flushScrub);
  });

  const endDrag = e => {
    if(pointerId === null)return;
    e.stopPropagation();
    const wasDragging = dragging;
    if(scrubRaf){cancelAnimationFrame(scrubRaf);scrubRaf=null;flushScrub();}
    if(dragging){
      crown.classList.remove('active');
      if(progressRoot)progressRoot.classList.remove('is-scrubbing');
      if(Math.abs(velX) > 1.5)startMomentum(velX);
      else hideTooltip();
      setTimeout(hideTooltip,1200);
    }
    dragging = false;
    pointerId = null;
    velX = 0;
    delete row.dataset.crownGesture;
    if(wasDragging && typeof releaseCardGesture === 'function')releaseCardGesture(row,'scrub');
    if(!wasDragging && e.type === 'pointerup'){
      // A drag or an armed long-press ending on the crown is not a tap.
      // Capture BEFORE settle: the drag finish clears these classes.
      const wasArmed = row.classList.contains('agenda-drag-ready') || row.classList.contains('agenda-longpress-armed');
      if(typeof settleAgendaPointerFromForeignTarget === 'function'){
        settleAgendaPointerFromForeignTarget(row,e);
      }
      if(wasArmed)return;
      if(typeof cardGestureBlocks === 'function' && cardGestureBlocks(row,'tap'))return;
      const card = row.querySelector('.ting-card');
      if(card){
        card.dataset.approvedClickUntil = String(Date.now()+500);
        card.click();
      }
    }
  };

  crown.addEventListener('pointerup',endDrag);
  crown.addEventListener('pointercancel',e=>{
    e.stopPropagation();
    if(scrubRaf){cancelAnimationFrame(scrubRaf);scrubRaf=null;pendingDx=0;}
    if(dragging){
      crown.classList.remove('active');
      if(progressRoot)progressRoot.classList.remove('is-scrubbing');
      hideTooltip();
      if(typeof releaseCardGesture === 'function')releaseCardGesture(row,'scrub');
    }
    dragging = false;pointerId = null;velX = 0;
    delete row.dataset.crownGesture;
    if(typeof cancelAgendaLongPress === 'function'
      && typeof agendaLongPressOwnsPointer === 'function'
      && agendaLongPressOwnsPointer(e.pointerId)){
      cancelAgendaLongPress();
    }
  });

  crown.addEventListener('wheel',e=>{
    e.preventDefault();
    cancelMomentum();
    cancelScrub();
    const step = e.deltaY < 0 ? 1 : -1;
    const cur = Math.round(Number(row.dataset.progressTarget) || committed);
    const next = Math.max(committed,Math.min(total,cur + step));
    if(next !== cur){
      crown._scroll = Math.max(minScroll,crown._scroll + step * 10);
      if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas,crown._scroll);
      setTarget(next);
    }
  },{passive:false});

  crown.addEventListener('keydown',e=>{
    const inc = e.key === 'ArrowRight' || e.key === 'ArrowUp';
    const dec = e.key === 'ArrowLeft' || e.key === 'ArrowDown';
    if(inc||dec){
      e.preventDefault();
      cancelMomentum();
      cancelScrub();
      const cur = Math.round(Number(row.dataset.progressTarget) || committed);
      const next = Math.max(committed,Math.min(total,cur + (inc ? 1 : -1)));
      if(next !== cur){
        crown._scroll = Math.max(minScroll,crown._scroll + (inc ? 10 : -10));
        if(canvas && typeof drawCrownRidges === 'function')drawCrownRidges(canvas,crown._scroll);
        setTarget(next);
      }
    }
  });

  // Isolate the dial's pointer and mouse gestures from the row's tap
  // tracking. Touch events must bubble: the row swipe takes over leftward
  // drags on the dial, while rightward drags stay with the crown scrub.
  const stop = e=>{ e.stopPropagation(); };
  ['pointerdown','pointermove','pointerup','pointercancel','mousedown','mouseup'].forEach(ev=>{
    crown.addEventListener(ev,stop,{ passive:true });
  });
  crown.addEventListener('click',e=>{ e.stopPropagation(); },{ passive:true });

  syncVisual(committed);
}

// PURE: width of the actions a swipe should reveal. A More tray stays four
// slots wide so opening the rest does not shove the card.
function swipeRevealWidth(row, actions){
  if(!row || !actions)return 0;
  const hasMore = !!actions.querySelector('[data-action="swipe-more"]');
  const count = hasMore
    ? SWIPE_VISIBLE_MAX
    : actions.querySelectorAll('.swipe-action').length;
  return Math.min(count * SWIPE_ACTION_WIDTH, Math.max(0, row.clientWidth - 24));
}

// HYBRID: fold an open More page back to the first actions. Safe while the
// tray is closed; a fresh swipe also calls this before it reveals anything.
function resetSwipeMore(row){
  if(!row)return;
  row._swipeMoreReset = (row._swipeMoreReset || 0) + 1;
  row.querySelectorAll('.swipe-actions').forEach(actions=>{
    const main = actions.querySelector('.swipe-action-set[data-set="main"]');
    const extra = actions.querySelector('.swipe-action-set[data-set="more"]');
    const toggle = actions.querySelector('[data-action="swipe-more"]');
    if(main){
      main.hidden = false;
      main.classList.remove('is-revealing');
    }
    if(extra){
      extra.hidden = true;
      extra.classList.remove('is-revealing');
    }
    if(toggle){
      toggle.setAttribute('aria-expanded','false');
      toggle.setAttribute('aria-label','more');
    }
  });
}

// The close animation still shows whichever page was open. Restore the first
// page only after the tray has finished shutting.
function scheduleSwipeMoreReset(row){
  if(!row)return;
  const token = (row._swipeMoreReset || 0) + 1;
  row._swipeMoreReset = token;
  setTimeout(()=>{
    if(row._swipeMoreReset !== token)return;
    if(row.dataset.swipeOpen)return;
    resetSwipeMore(row);
  }, 220);
}

// WIRE: More reveals the actions that did not fit, in the same tray. Back
// returns to the first three. The inner slot and the card stay put.
function toggleSwipeMore(btn){
  const actions = btn && btn.closest && btn.closest('.swipe-actions');
  const row = btn && btn.closest && btn.closest('.swipe-row');
  if(!actions || !row)return;
  const main = actions.querySelector('.swipe-action-set[data-set="main"]');
  const extra = actions.querySelector('.swipe-action-set[data-set="more"]');
  if(!main || !extra)return;
  const open = btn.getAttribute('aria-expanded') !== 'true';
  main.classList.remove('is-revealing');
  extra.classList.remove('is-revealing');
  main.hidden = open;
  extra.hidden = !open;
  const shown = open ? extra : main;
  void shown.offsetWidth;
  shown.classList.add('is-revealing');
  btn.setAttribute('aria-expanded', open ? 'true' : 'false');
  btn.setAttribute('aria-label', open ? 'back' : 'more');
  const strip = actions.querySelector('.swipe-action-strip');
  if(strip){
    // Resetting the scroll fires the strip's scroll guard. This was not a
    // user pan, so the action that just appeared has to stay tappable.
    strip.scrollLeft = 0;
    const release = ()=>{
      strip._sg = 0;
      strip.classList.remove('scrolling');
    };
    release();
    requestAnimationFrame(release);
  }
}

// WIRE: attach swipe gesture listeners
function setupSwipe(row){
  const card = row.querySelector('.ting-card');
  const leftActions = row.querySelector('.swipe-actions-left');
  const rightActions = row.querySelector('.swipe-actions-right');
  row.style.setProperty('--swipe-corner-pad',`${SWIPE_CORNER_PAD}px`);
  row.querySelectorAll('.swipe-action-strip').forEach(strip=>addScrollGuard(strip,'x'));
  let startX = 0,startY = 0,dx = 0,moved = false,touchId = null;
  let startedOpen = false;
  // Match CSS collapsed default so first paint never shows action chrome.
  if(leftActions){
    leftActions.style.width = '0';
    leftActions.style.pointerEvents = 'none';
    leftActions.inert = true;
  }
  if(rightActions){
    rightActions.style.width = '0';
    rightActions.style.pointerEvents = 'none';
    rightActions.inert = true;
  }

  // PURE: measure total swipe action width
  function revealWidth(actions){
    return swipeRevealWidth(row, actions);
  }

  // HYBRID: reset swipe DOM and clear state
  function resetSwipe(){
    card.style.transition = SNAP_TRANSITION;
    card.style.transform = '';
    if(leftActions){
      leftActions.style.transition = WIDTH_TRANSITION;
      leftActions.style.width = '0';
      leftActions.style.pointerEvents = 'none';
      leftActions.inert = true;
    }
    if(rightActions){
      rightActions.style.transition = WIDTH_TRANSITION;
      rightActions.style.width = '0';
      rightActions.style.pointerEvents = 'none';
      rightActions.inert = true;
    }
    swipeOpenCard = null;
    delete row.dataset.swipeOpen;
    if(typeof releaseCardGesture === 'function')releaseCardGesture(row,'swipe');
    scheduleSwipeMoreReset(row);
    startedOpen = false;
    moved = false;
    dx = 0;
  }

  row.addEventListener('touchstart',e=>{
    const t = e.changedTouches[0];
    // Exposed buttons and their scroller own their touches. Native scrolling
    // may send touchcancel; it must not reset the open card.
    if(t.target.closest?.('.swipe-actions')){
      touchId = null;
      return;
    }
    // Reorder and crown scrub are committed gestures. A long-press `hold` is
    // deliberately trackable here: pointerdown fires before touchstart on
    // phones, and horizontal movement upgrades that soft hold to swipe below.
    if(typeof homeSelectActive === 'function' && homeSelectActive()){
      touchId = null;
      moved = false;
      dx = 0;
      return;
    }
    if(typeof cardGestureBlocks === 'function' && cardGestureBlocks(row,'swipe')){
      touchId = null;
      moved = false;
      dx = 0;
      return;
    }
    if(row.classList.contains('is-agenda-dragging')
      || row.querySelector('.breakable-progress.is-scrubbing')){
      touchId = null;
      moved = false;
      dx = 0;
      return;
    }
    // The breakable-progress block is dial territory — the crown, its status
    // bar, and the progress header all sit in the card's center. Swipes on a
    // breakable card start only from an edge area: the left edge (pulse button
    // / name, handled here as normal) or the right edge (the dedicated
    // .breakable-scrub-hint zone). Touches that begin anywhere inside the
    // progress block — except that right-edge hint — never arm a card swipe.
    const onDial = t.target.closest && t.target.closest('.breakable-progress')
      && !(t.target.closest && t.target.closest('.breakable-scrub-hint'));
    if(onDial){
      touchId = null;
      moved = false;
      dx = 0;
      return;
    }
    touchId = t.identifier;startX = t.clientX;startY = t.clientY;dx = 0;moved = false;
    startedOpen = swipeOpenCard === card;
    if(swipeOpenCard && swipeOpenCard !== card){
      closeAllSwipes();
    }
  },{passive:true});

  row.addEventListener('touchmove',e=>{
    if(touchId === null)return;
    if(typeof cardGestureOwner === 'function'){
      const owner = cardGestureOwner(row);
      if(owner === 'reorder' || owner === 'scrub')return;
    }
    const t = [...e.changedTouches].find(item=>item.identifier === touchId);
    if(!t)return;
    const ddx = t.clientX - startX;
    const ddy = t.clientY - startY;
    // Decide once. A vertical scroll must never turn into a card swipe
    // because the finger drifts sideways later in the same gesture.
    if(!moved){
      const x=Math.abs(ddx),y=Math.abs(ddy);
      if(!e.cancelable || e.touches.length!==1 || (y>=8 && x<1.6*y)){
        touchId=null;
        return;
      }
      if(x<16 || x<1.6*y)return;
    }
    e.preventDefault();
    if(startedOpen){
      if(Math.abs(ddx) > 12){
        closeAllSwipes();
        moved = true;dx = 0;
      }
      return;
    }
    const openDir = swipeOpenCard === card ? parseInt(row.dataset.swipeOpen || '0',10) : 0;
    if(openDir){
      closeAllSwipes();
      moved = true;dx = 0;
      return;
    }
    if(!moved){
      resetSwipeMore(row);
      if(typeof claimCardGesture === 'function' && !claimCardGesture(row,'swipe',{force:true})){
        touchId = null;
        return;
      }
    }
    moved = true;dx = ddx;
    const wantsLeft = dx > 0;
    const activeActions = wantsLeft ? leftActions : rightActions;
    const inactiveActions = wantsLeft ? rightActions : leftActions;
    const reveal = revealWidth(activeActions);
    if(!reveal){
      card.style.transition = 'none';
      card.style.transform = '';
      return;
    }
    const clamped = Math.max(-reveal,Math.min(reveal,dx));
    card.style.transition = 'none';
    if(activeActions)activeActions.style.transition = 'none';
    if(inactiveActions)inactiveActions.style.transition = 'none';
    card.style.transform = `translateX(${clamped}px)`;
    const pct = Math.min(1,Math.abs(clamped) / reveal);
    if(activeActions){
      activeActions.style.width = `${Math.abs(clamped) + SWIPE_CORNER_PAD}px`;
      activeActions.style.pointerEvents = pct > 0.2 ? 'auto' : 'none';
    }
    if(inactiveActions){
      inactiveActions.style.width = '0';
      inactiveActions.style.pointerEvents = 'none';
      inactiveActions.inert = true;
    }
  },{passive:false});

  row.addEventListener('touchend',()=>{
    if(touchId === null || !moved){
      if(touchId !== null && typeof releaseCardGesture === 'function'
        && typeof cardGestureOwner === 'function' && cardGestureOwner(row) === 'swipe'
        && !row.dataset.swipeOpen){
        releaseCardGesture(row,'swipe');
      }
      touchId = null;
      return;
    }
    if(startedOpen){
      startedOpen = false;
      touchId = null;
      return;
    }
    const dir = dx > 0 ? 1 : -1;
    const activeActions = dir > 0 ? leftActions : rightActions;
    const inactiveActions = dir > 0 ? rightActions : leftActions;
    const reveal = revealWidth(activeActions);
    const snap = reveal > 0 && Math.abs(dx) > Math.min(SWIPE_THRESHOLD,reveal * 0.55);
    card.style.transition = SNAP_TRANSITION;
    if(activeActions)activeActions.style.transition = WIDTH_TRANSITION;
    if(inactiveActions)inactiveActions.style.transition = WIDTH_TRANSITION;
    if(snap){
      card.style.transform = `translateX(${dir * reveal}px)`;
      if(activeActions){
        activeActions.style.width = `${reveal + SWIPE_CORNER_PAD}px`;
        activeActions.style.pointerEvents = 'auto';
        activeActions.inert = false;
        const strip = activeActions.querySelector('.swipe-action-strip');
        if(strip)strip.scrollLeft = 0;
      }
      if(inactiveActions){
        inactiveActions.style.width = '0';
        inactiveActions.style.pointerEvents = 'none';
        inactiveActions.inert = true;
      }
      swipeOpenCard = card;
      row.dataset.swipeOpen = String(dir);
      if(typeof claimCardGesture === 'function')claimCardGesture(row,'swipe');
    }else{
      card.style.transform = '';
      if(leftActions){
        leftActions.style.width = '0';
        leftActions.style.pointerEvents = 'none';
        leftActions.inert = true;
      }
      if(rightActions){
        rightActions.style.width = '0';
        rightActions.style.pointerEvents = 'none';
        rightActions.inert = true;
      }
      swipeOpenCard = null;
      delete row.dataset.swipeOpen;
      if(typeof releaseCardGesture === 'function')releaseCardGesture(row,'swipe');
    }
    touchId = null;
  });

  row.addEventListener('touchcancel',()=>{
    if(touchId === null)return;
    resetSwipe();
    touchId = null;
  },{passive:true});
}

// HYBRID: close all open swipe rows
function closeAllSwipes(){
  document.querySelectorAll('.swipe-row').forEach(row=>{
    const card = row.querySelector('.ting-card');
    const actions = row.querySelectorAll('.swipe-actions');
    if(card){
      card.style.transition = SNAP_TRANSITION;
      card.style.transform = '';
    }
    actions.forEach(actions=>{
      actions.style.transition = WIDTH_TRANSITION;
      actions.style.width = '0';
      actions.style.pointerEvents = 'none';
      actions.inert = true;
    });
    delete row.dataset.swipeOpen;
    if(typeof releaseCardGesture === 'function')releaseCardGesture(row,'swipe');
    scheduleSwipeMoreReset(row);
  });
  swipeOpenCard = null;
}

// WIRE: habit-card tap. Gesture recognition lives in bindTap; this only
// decides what the tap means (weather chip, swipe-close, detail).
function setupCardTap(row,realIdx){
  const card = row.querySelector('.ting-card');
  bindTap(card,e=>{
    if(Number(card.dataset && card.dataset.ignoreClickUntil || 0) > Date.now())return;
    if(typeof homeSelectActive === 'function' && homeSelectActive()){
      if(row.dataset.hid)homeSelectToggle(row.dataset.hid);
      return;
    }
    const target = e && e.target;
    const weatherInfo = target && target.closest && target.closest('[data-weather-info]');
    if(weatherInfo){
      const weatherDay = Number(weatherInfo.dataset.weatherDay);
      if(Number.isFinite(weatherDay) && typeof showWeatherContextPage === 'function'){
        showWeatherContextPage(weatherDay,null,weatherInfo.dataset.weatherHid || '');
      }else{
        showToast(weatherInfo.dataset.weatherInfo || 'weather guidance');
      }
      return;
    }
    if(row.classList.contains('is-agenda-dragging') || row.classList.contains('agenda-longpress-armed'))return;
    if(swipeOpenCard){closeAllSwipes();return;}
    if(typeof cardGestureBlocks === 'function' && cardGestureBlocks(row,'tap'))return;
    let toggle = target?.closest?.('.meta-toggle');
    // Ergonomic forgiving hit-zone (~44px) around the compact +N/Less chip so
    // near-misses expand details instead of accidentally opening the item sheet.
    if(!toggle && e && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)){
      const candidate = card.querySelector('.meta-toggle');
      if(candidate){
        const r = candidate.getBoundingClientRect();
        if(r.width > 0 && r.height > 0
          && e.clientX >= r.left - 11 && e.clientX <= r.right + 11
          && e.clientY >= r.top - 11 && e.clientY <= r.bottom + 11){
          toggle = candidate;
        }
      }
    }
    if(toggle){
      const meta = toggle.parentElement;
      const expanded = meta.classList.toggle('meta-expanded');
      const count = meta.querySelectorAll('.meta-extra').length;
      toggle.setAttribute('aria-expanded',String(expanded));
      toggle.setAttribute('aria-label',expanded ? 'Show fewer details' : `Show ${count} more details`);
      toggle.textContent = expanded ? 'Less' : '+' + count;
      return;
    }
    openDetail(realIdx,{fromCard:true});
  },{ignoreSelector:'button.pulse-btn',immediateTouch:true});
}

// PURE: short item name for compact toast messages
function toastItemName(h){
  const name = (h?.name || '').trim();
  if(!name)return 'item';
  return name.length > 28 ? `${name.slice(0,27)}...` : name;
}

// PURE: secondary toast action for entry changes. Stop habits never get a
// plan-related action — they cannot be planned, only logged.
function entryToastAction(action){
  if(!action || action.type !== 'entry' || !Number.isInteger(action.idx))return null;
  // The calendar already exposes logging and planning beside the item.
  if(action.toastContext === 'calendar')return null;
  if(load()[action.idx]?.type === 'zero')return null;
  if(action.consumedPlanTs)return {type:'keep-plan',label:'keep plan'};
  if(action.plan){
    if(dateKey(action.ts) <= todayIso())return {type:'complete-plan',label:'done now'};
    return null;
  }
  if(dateKey(action.ts) === todayIso())return {type:'plan-instead',label:'plan instead'};
  return {type:'plan-today',label:'plan today'};
}

// PURE: annotates action state with the contextual toast action
function withEntryToastAction(action){
  const toastAction = entryToastAction(action);
  if(toastAction){
    action.toastAction = toastAction.type;
    action.toastActionLabel = toastAction.label;
  }
  return action;
}

// HYBRID: replace an actual entry with a plan, or a plan with an actual entry.
function replaceEntryKind(idx,fromTs,fromPlan,toTs,toPlan,label){
  const data = load();
  if(!data[idx])return false;
  if(!toPlan && typeof replicaDeviceBlocksCompletion === 'function' && replicaDeviceBlocksCompletion(data[idx].hid)){
    if(typeof showToast === 'function') showToast('view only on this display');
    return false;
  }
  // Never turn a stop habit's entry into a plan — stop habits aren't plannable.
  if(toPlan && data[idx].type === 'zero')return false;
  const logs = normalizeLogs(data[idx].logs);
  const pos = findEntryByKind(logs,fromTs,fromPlan);
  if(pos < 0)return false;
  const snoozedUntilBefore = data[idx].snoozedUntil || null;
  const snoozedDatesBefore = Array.isArray(data[idx].snoozedDates) ? data[idx].snoozedDates.slice() : [];
  logs.splice(pos,1);
  logs.push(toPlan ? {ts:toTs,plan:true} : toTs);
  data[idx].logs = normalizeLogs(logs);
  data[idx].lastLog = latestActualLog(data[idx].logs);
  if(!toPlan){
    data[idx].snoozedUntil = null;
    if(typeof clearSnoozedDateForDay === 'function')clearSnoozedDateForDay(data[idx],toTs);
  }else if(!fromPlan && pendingAction?.snoozedUntil !== undefined){
    data[idx].snoozedUntil = pendingAction.snoozedUntil;
    if(Array.isArray(pendingAction.snoozedDates))data[idx].snoozedDates = pendingAction.snoozedDates.slice();
  }
  const snoozedUntilAfter = data[idx].snoozedUntil || null;
  if(!save(data))return false;
  showActionToast(label,{
    type:'replace-entry',
    idx,
    fromTs,
    fromPlan:Boolean(fromPlan),
    toTs,
    toPlan:Boolean(toPlan),
    snoozedUntilBefore,
    snoozedDatesBefore,
    snoozedUntilAfter,
    openAction:false
  });
  if(queueHomeActionSettle(pendingAction))refreshCompanionOpenViews();
  else refreshOpenViews();
  return true;
}

// HYBRID: log entry and show undo. opts: {value, minutes, note} for numeric / chunk / note logs.
function logTing(i,opts = {}){
  const data = load();
  const clock=Date.now();
  const now=Number.isFinite(opts.at) && opts.at>0 && opts.at<=clock ? opts.at : clock;
  if(!data[i])return false;
  const h = data[i];
  if(typeof replicaDeviceBlocksCompletion === 'function' && replicaDeviceBlocksCompletion(h.hid)){
    if(typeof showToast === 'function') showToast('view only on this display');
    return false;
  }
  const logs = normalizeLogs(h.logs);
  // A manual confirmation may have opened before GPS completed this item.
  // Keep its visit Undo available when that older confirmation arrives.
  if(h.autoCompleteOnVisit && completedToday(h,now) && logs.some(log=>log.source === 'location_visit'
    && dateKey(logTime(log)) === dateKey(now)))return false;
  if(!h.breakable && opts.occurrenceKey && logs.some(log=>!isPlanLog(log) && logOccurrenceKey(log) === opts.occurrenceKey)){
    // A recovered/repeated tap must not dismiss the undo for that same log.
    if(pendingAction?.type === 'entry' && !pendingAction.plan && pendingAction.hid === h.hid
      && logOccurrenceKey(pendingAction.entry) === opts.occurrenceKey){
      showActionToast(`Already logged ${toastItemName(h)}`,pendingAction);
    }else showToast('already done');
    return false;
  }
  const consumedPlanTs = planToConsumeForEntry(logs,now);
  let minutes = opts.minutes;
  if(minutes == null && h.breakable && !isAutoMark(h)){
    // Suggested chunk only — never the full remaining day on a bare tap.
    const next = typeof suggestedBreakableLogMinutes === 'function'
      ? suggestedBreakableLogMinutes(h,null)
      : null;
    if(next)minutes = next;
  }
  const snoozedUntil=h.snoozedUntil || null;
  const snoozedDates=Array.isArray(h.snoozedDates) ? h.snoozedDates.slice() : [];
  const {entry,entryTs}=recordHabitCompletion(h,{...opts,at:now,minutes});
  const action = withEntryToastAction({
    type:'entry',
    idx:i,
    ts:entryTs,
    plan:false,
    consumedPlanTs,
    snoozedUntil,
    snoozedDates,
    entry
  });
  // Assistant confirms in chat. The toast that follows only offers undo.
  if(opts.undoOnly){
    delete action.toastAction;
    delete action.toastActionLabel;
    action.openAction = false;
    action.undoLabel = 'undo';
    action.toastOnlyUndo = true;
  }
  if(!save(data))return false;
  onHabitCompletionSaved(h,i);
  // Toast shows minutes + one detail (note preferred over value) so it never
  // overflows; the full value+note history lives in the activity sheet.
  const detail = (()=>{
    const parts = [];
    if(minutes)parts.push(`${minutes}m`);
    const noteStr = String(opts.note || '').trim();
    if(noteStr)parts.push(noteStr.slice(0,32));
    else if(opts.value != null && Number.isFinite(Number(opts.value)))parts.push(`${opts.value}`);
    return parts.length ? ` · ${parts.join(' · ')}` : '';
  })();
  if(opts.feedback !== false && typeof playTingFeedback === 'function')playTingFeedback('complete');
  showActionToast(`Logged ${toastItemName(h)}${detail}`,action);
  return true;
}

// Foreground effects are shared by direct taps and journal replay. The
// headless runtime only mutates its mirror and never runs timer/UI effects.
function onHabitCompletionSaved(h,i){
  if(typeof cancelPush==='function' && h.type==='task' && isTaskDone(h))cancelPush(reminderSignature(h));
  // If a session timer was open for this habit, drop it — the entry already
  // covers the session and a later stop must not prompt a second log.
  if(typeof habitTimer !== 'undefined' && habitTimer && habitTimer.idx === i
    && typeof clearHabitTimerSilent === 'function'){
    clearHabitTimerSilent();
  }
}

// HYBRID: log entry at timestamp, show undo
function logTingAt(i,ts,options = {}){
  const data = load();
  if(!data[i])return false;
  if(typeof replicaDeviceBlocksCompletion === 'function' && replicaDeviceBlocksCompletion(data[i].hid)){
    if(typeof showToast === 'function') showToast('view only on this display');
    return false;
  }
  // Calendar day logs are for today and past days only — future days use plans.
  if(dateKey(ts) > todayIso())return false;
  const entryTs = dateKey(ts) <= dateKey(Date.now()) && ts > Date.now() ? Date.now() : ts;
  const log = makeLog(entryTs);
  const isPlan = isPlanLog(log);
  const logs = normalizeLogs(data[i].logs);
  const consumedPlanTs = isPlan ? null : planToConsumeForEntry(logs,entryTs);
  const action = withEntryToastAction({
    type:'entry',
    idx:i,
    ts:entryTs,
    plan:isPlan,
    toastContext:options.toastContext,
    consumedPlanTs,
    snoozedUntil:data[i].snoozedUntil || null,
    snoozedDates:Array.isArray(data[i].snoozedDates) ? data[i].snoozedDates.slice() : []
  });
  if(consumedPlanTs !== null){
    const pos = findEntryByKind(logs,consumedPlanTs,true);
    if(pos >= 0)logs.splice(pos,1);
  }
  data[i].logs = normalizeLogs([...logs,log]);
  data[i].lastLog = latestActualLog(data[i].logs);
  if(!isPlan){
    data[i].snoozedUntil = null;
    if(typeof clearSnoozedDateForDay === 'function')clearSnoozedDateForDay(data[i],entryTs);
    if(typeof clearPlanByDateOnLog === 'function')clearPlanByDateOnLog(data[i]);
    if(typeof pruneOrderConstraintsOnLog === 'function')pruneOrderConstraintsOnLog(data[i]);
  }
  if(!save(data))return false;
  if(typeof playTingFeedback === 'function')playTingFeedback(isPlan ? 'plan' : 'complete');
  showActionToast(`${isPlan ? 'Planned' : 'Logged'} ${toastItemName(data[i])}`,action);
  // Calendar day log counts as completing the session — drop any open timer.
  if(!isPlan && typeof habitTimer !== 'undefined' && habitTimer && habitTimer.idx === i
    && typeof clearHabitTimerSilent === 'function'){
    clearHabitTimerSilent();
  }
  return true;
}

// HYBRID: add a planned entry for a specific date, optionally with a hard
// clock time and/or one-day location. Empty time → day pin only (noon ts,
// no timed flag). Set time → hard agenda appointment at that clock.
function planTingOnDay(i,key,timeValue = '',options = {}){
  const data = load();
  if(!data[i])return false;
  // Stop habits ("quit" type) cannot be planned — there is no future session
  // to schedule, only lapses to log. Bail before creating any plan log.
  if(data[i].type === 'zero')return false;
  // Plans are only for today and future days.
  if(!key || key < todayIso())return false;
  const base = new Date(`${key}T12:00:00`);
  if(Number.isNaN(base.getTime()))return false;
  let hours = 12;
  let minutes = 0;
  const time = timeInputToMinutes(timeValue);
  const timed = time !== null;
  if(timed){
    hours = Math.floor(time / 60);
    minutes = time % 60;
  }
  const ts = new Date(base.getFullYear(),base.getMonth(),base.getDate(),hours,minutes,0,0).getTime();
  const locationId = options.locationId != null ? String(options.locationId).trim() : '';
  const planEntry = makePlanLog(ts,{timed,locationId:locationId || null});
  const action = withEntryToastAction({
    type:'entry',
    idx:i,
    ts,
    plan:true,
    toastContext:options.toastContext,
    snoozedUntil:data[i].snoozedUntil || null,
    openAction:options.openAction
  });
  data[i].logs = normalizeLogs([...(data[i].logs || []),planEntry]);
  data[i].lastLog = latestActualLog(data[i].logs);
  if(!save(data))return false;
  const timeLabel = timed ? ` · ${new Date(ts).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'})}` : '';
  const locName = locationId && typeof normalizeLocationRegistry === 'function'
    ? (normalizeLocationRegistry(sortSettings?.locations).find(l=>l.id === locationId)?.name || '')
    : '';
  const locLabel = locName ? ` · ${locName}` : '';
  if(typeof playTingFeedback === 'function')playTingFeedback('plan');
  showActionToast(`Planned ${toastItemName(data[i])}${timeLabel}${locLabel}`,action);
  return true;
}

// Toast actions can outlive an import, calendar refresh or reorder.
function resolvePendingEntry(){
  if(!pendingAction)return false;
  if(!pendingAction.hid || !['entry','replace-entry','breakable-set'].includes(pendingAction.type))return true;
  const idx = load().findIndex(h=>h.hid === pendingAction.hid);
  if(idx < 0){
    hideActionToast();
    showToast('Item no longer available');
    return false;
  }
  pendingAction.idx = idx;
  return true;
}

// HYBRID: run the contextual secondary action shown in the action toast.
function runPendingAction(){
  if(!resolvePendingEntry() || !Number.isInteger(pendingAction.idx))return;
  const action = pendingAction.toastAction;
  if(action === 'plan-instead'){
    replaceEntryKind(
      pendingAction.idx,
      pendingAction.ts,
      false,
      pendingAction.ts,
      true,
      'Planned instead'
    );
    return;
  }
  if(action === 'plan-today'){
    if(planTingOnDay(pendingAction.idx,todayIso()))refreshOpenViews();
    return;
  }
  if(action === 'complete-plan'){
    replaceEntryKind(
      pendingAction.idx,
      pendingAction.ts,
      true,
      Date.now(),
      false,
      'Marked done'
    );
    return;
  }
  if(action === 'keep-plan'){
    const data = load();
    const idx = pendingAction.idx;
    if(!data[idx] || !pendingAction.consumedPlanTs)return;
    data[idx].logs = normalizeLogs([...(data[idx].logs || []),{ts:pendingAction.consumedPlanTs,plan:true}]);
    data[idx].lastLog = latestActualLog(data[idx].logs);
    if(save(data)){
      showActionToast('Plan kept',{type:'entry',idx,ts:pendingAction.consumedPlanTs,plan:true,snoozedUntil:data[idx].snoozedUntil || null,openAction:false});
      refreshOpenViews();
    }
  }
}

// HYBRID: remove all planned entries for one item/day with a single undo.
function removePlansOnDay(idx,key){
  const data = load();
  const h = data[idx];
  if(!h)return false;
  const logs = normalizeLogs(h.logs);
  const removed = [];
  const remaining = logs.filter(log=>{
    if(isPlanLog(log) && dateKey(logTime(log)) === key){
      removed.push(makePlanLog(logTime(log),{
        timed:planTimed(log),
        locationId:planLocationId(log)
      }));
      return false;
    }
    return true;
  });
  if(!removed.length)return false;
  h.logs = normalizeLogs(remaining);
  h.lastLog = latestActualLog(h.logs);
  if(!save(data))return false;
  const label = removed.length === 1 ? `Removed plan · ${toastItemName(h)}` : `Removed ${removed.length} plans · ${toastItemName(h)}`;
  showActionToast(label,{type:'remove-plans',idx,key,removed,openAction:false,undoLabel:'restore'});
  refreshOpenViews();
  return true;
}

// HYBRID: move all of a habit's planned entries on fromKey to toKey (preserving
// each entry's time of day), single save + single undo. The compound undo
// reverts both halves so the existing toast covers the whole move cleanly.
function movePlanTo(idx,fromKey,toKey){
  const data = load();
  const h = data[idx];
  if(!h || fromKey === toKey)return;
  // Plans can only move onto today or a future day.
  if(!toKey || toKey < todayIso())return;
  const logs = normalizeLogs(h.logs);
  const moved = [];
  const newDay = new Date(`${toKey}T00:00:00`);
  const remaining = logs.filter(log=>{
    if(isPlanLog(log) && dateKey(logTime(log)) === fromKey){
      const old = new Date(logTime(log));
      const nt = new Date(newDay.getFullYear(),newDay.getMonth(),newDay.getDate(),old.getHours(),old.getMinutes(),0,0).getTime();
      moved.push({
        oldTs:logTime(log),
        newTs:nt,
        timed:planTimed(log),
        locationId:planLocationId(log)
      });
      return false;
    }
    return true;
  });
  if(!moved.length)return;
  moved.forEach(m=>remaining.push(makePlanLog(m.newTs,{timed:m.timed,locationId:m.locationId})));
  data[idx].logs = normalizeLogs(remaining);
  data[idx].lastLog = latestActualLog(data[idx].logs);
  if(save(data)){
    showActionToast(`Moved ${toastItemName(h)}`,{type:'move',idx,moved,openAction:false,undoLabel:'move back'});
    refreshOpenViews();
  }
}

// HYBRID: revert last action and refresh
function executeUndo(){
  if(!resolvePendingEntry())return;
  if(pendingAction.type === 'location-visit'){
    if(undoLocationVisit(pendingAction.changes)){hideActionToast();refreshOpenViews();showToast('undone');}
    return;
  }
  if(pendingAction.type === 'calendar-ignore'){const entry=pendingAction.entry;hideActionToast();restoreCalendarIgnored(entry);return;}
  if(pendingAction.type === 'focus-edit'){
    if(typeof assistantFocusUndo === 'function')assistantFocusUndo(pendingAction.snapshot);
    hideActionToast();
    showToast('undone');
    return;
  }
  if(pendingAction.type === 'bulk-focus-edit'){
    const action = pendingAction;
    const res = typeof assistantFocusUndoBulk === 'function' ? assistantFocusUndoBulk(action.snapshot) : {ok:false};
    hideActionToast();
    if(typeof bulkEditHandleUndo === 'function')bulkEditHandleUndo(action, res);
    showToast(res && res.ok === false && res.error ? res.error : 'undone');
    return;
  }
  if(pendingAction.type === 'bulk-action-undo'){
    const action = pendingAction;
    const res = typeof assistantFocusUndoBulkAction === 'function' ? assistantFocusUndoBulkAction(action.snapshot) : {ok:false};
    hideActionToast();
    if(typeof bulkEditHandleUndo === 'function')bulkEditHandleUndo(action, res);
    showToast(res && res.ok === false && res.error ? res.error : 'undone');
    return;
  }
  if(pendingAction.type === 'missed-hide'){
    const {id, previousUntil} = pendingAction;
    if(typeof setMissedHideUntil === 'function')setMissedHideUntil(id, previousUntil);
    hideActionToast();
    showToast('undone');
    if(typeof refreshSlippedSheet === 'function')refreshSlippedSheet();
    if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
    return;
  }
  // Batch undo never restores a whole storage snapshot: bulk-edit restores
  // only the fields that batch changed (skipping ones edited since), and
  // bulk-add removes only untouched new items.
  if(pendingAction.type === 'bulk-edit'){
    const data = load();
    let conflicts = 0;
    let recordTouched = false;
    let reminderTouched = false;
    let snoozeChanged = false;
    const entries = pendingAction.changes || [];
    const enabled = pendingAction.reminderEnabled;
    const prefs = entries.some(entry=>entry.reminders) ? nativeReminderPreferences() : null;
    // A newer reminder may rely on the switch the batch turned on.
    const restoreEnabled = enabled && prefs?.enabled === enabled.after && bulkSameValue(prefs.items,enabled.appliedItems);
    if(restoreEnabled){
      prefs.enabled = enabled.before;
      reminderTouched = true;
    }else if(enabled)conflicts += 1;
    for(const entry of entries){
      const item = data.find(h=>h.hid === entry.hid);
      if(item){
        for(const change of entry.changes || []){
          if(bulkSameValue(item[change.field],change.after)){
            item[change.field] = bulkClone(change.before);
            recordTouched = true;
            if(change.field === 'snoozedUntil' || change.field === 'snoozedDates')snoozeChanged = true;
          }else conflicts += 1;
        }
      }
      if(item && entry.reminders && prefs){
        const owner = `item:${entry.hid}`;
        const {before,after} = entry.reminders;
        const result = bulkUndoReminderFields(prefs.items[owner],before,after);
        conflicts += result.conflicts;
        if(!result.changed)continue;
        if(before == null && !Object.keys(result.value).length)delete prefs.items[owner];
        else prefs.items[owner] = result.value;
        reminderTouched = true;
      }
    }
    if(!recordTouched && !reminderTouched){
      hideActionToast();
      showToast('nothing to undo — kept the newer edits');
      return;
    }
    if(!bulkSaveWithReminders(recordTouched ? data : null,reminderTouched ? prefs : null)){
      showToast('could not undo — try again');
      return;
    }
    hideActionToast();
    showToast(conflicts ? `undone · kept ${conflicts} newer edit${conflicts === 1 ? '' : 's'}` : 'undone');
    refreshOpenViews();
    if(snoozeChanged)renderHomePresentationOnly();
    return;
  }
  if(pendingAction.type === 'bulk-add'){
    const data = load();
    const hids = new Set(pendingAction.hids || []);
    let keptCount = 0;
    // Stop timers aimed at batch items before indexes shift.
    if(typeof habitTimer !== 'undefined' && habitTimer && hids.has(data[habitTimer.idx]?.hid)){
      if(typeof clearHabitTimerSilent === 'function')clearHabitTimerSilent();
    }
    if(typeof valueLogIdx !== 'undefined' && valueLogIdx != null && hids.has(data[valueLogIdx]?.hid))valueLogIdx = null;
    for(let i = data.length - 1;i >= 0;i--){
      const h = data[i];
      if(!h || !hids.has(h.hid))continue;
      // Items that gained activity or references survive with an explanation.
      if((h.logs || []).length > 0 || (typeof bulkHidReferenced === 'function' && bulkHidReferenced(data,h.hid))){
        keptCount += 1;
        continue;
      }
      if(typeof cancelPush === 'function' && typeof reminderSignature === 'function' && h.type === 'task'){
        cancelPush(reminderSignature(h));
      }
      data.splice(i,1);
    }
    if(save(data)){
      hideActionToast();
      showToast(keptCount ? `undone · kept ${keptCount} with new activity` : 'undone');
      if(typeof updateSortSampleCount === 'function')updateSortSampleCount();
      refreshOpenViews();
    }
    return;
  }
  if(pendingAction.type === 'busy-times'){
    const action = pendingAction;
    hideActionToast();
    if(JSON.stringify(normalizeBlockedTimes(sortSettings.blockedTimes)) !== action.after){
      showToast('Busy times changed again; undo is no longer available');
      return;
    }
    updateSortSetting({blockedTimes:action.before});
    renderBlockedTimeControls();
    showToast('undone');
    return;
  }
  const refreshBlockedPresentation = pendingAction.type === 'restore-blocked'
    || pendingAction.type === 'restore-block-adjust';
  const data = load();
  if(pendingAction.type === 'entry'){
    const {idx,ts,snoozedUntil,snoozedDates,consumedPlanTs} = pendingAction;
    if(!data[idx])return;
    const logs = normalizeLogs(data[idx].logs);
    const occurrenceKey = logOccurrenceKey(pendingAction.entry);
    const pos = occurrenceKey
      ? logs.findLastIndex(log=>!isPlanLog(log) && logOccurrenceKey(log) === occurrenceKey && logTime(log) === ts)
      : findEntryByKind(logs,ts,Boolean(pendingAction.plan));
    if(pos < 0){hideActionToast();showToast('Entry already removed');return;}
    logs.splice(pos,1);
    if(consumedPlanTs)logs.push({ts:consumedPlanTs,plan:true});
    data[idx].logs = logs;
    data[idx].lastLog = latestActualLog(logs);
    data[idx].snoozedUntil = snoozedUntil;
    if(Array.isArray(snoozedDates))data[idx].snoozedDates = snoozedDates.slice();
  }
  if(pendingAction.type === 'hide'){
    const {idx,snoozedUntil,snoozedDates} = pendingAction;
    if(!data[idx])return;
    data[idx].snoozedUntil = snoozedUntil;
    if(Array.isArray(snoozedDates))data[idx].snoozedDates = snoozedDates.slice();
  }
  // Restoring a row can shift the indices that doNuke adjusted on removal.
  // Keep live sessions and open value drafts attached to the same records.
  const restoring = pendingAction.type === 'delete' || pendingAction.type === 'delete-many';
  const timerItem = restoring && habitTimer && data[habitTimer.idx];
  const draftItem = restoring && valueLogIdx != null && data[valueLogIdx];
  if(pendingAction.type === 'delete'){
    const {idx,habit} = pendingAction;
    if(habit.hid && data.some(h=>h.hid === habit.hid)){hideActionToast();showToast('Already restored');return;}
    data.splice(Math.min(idx,data.length),0,habit);
    if(habit.externalId && typeof rebuildCalendarCredits === 'function'){
      rebuildCalendarCredits(data,loadSortSettings().calendarCreditHabitId,{preserveBefore:dayStart(Date.now())});
    }
  }
  if(pendingAction.type === 'delete-many'){
    const items = (pendingAction.items || []).slice().sort((a,b) => a.idx - b.idx);
    items.forEach(item => {
      if(item && item.habit)data.splice(Math.min(item.idx, data.length), 0, item.habit);
    });
  }
  if(pendingAction.type === 'move'){
    const {idx,moved} = pendingAction;
    if(data[idx]){
      const logs = normalizeLogs(data[idx].logs);
      const newSet = new Set(moved.map(m=>m.newTs));
      const filtered = logs.filter(log=>!newSet.has(logTime(log)));
      moved.forEach(m=>filtered.push(makePlanLog(m.oldTs,{
        timed:Boolean(m.timed),
        locationId:m.locationId || null
      })));
      data[idx].logs = normalizeLogs(filtered);
      data[idx].lastLog = latestActualLog(data[idx].logs);
    }
  }
  if(pendingAction.type === 'remove-plans'){
    const {idx,removed} = pendingAction;
    if(data[idx]){
      const logs = normalizeLogs(data[idx].logs);
      removed.forEach(entry=>{
        if(entry && typeof entry === 'object' && entry.plan)logs.push(entry);
        else logs.push(makePlanLog(entry));
      });
      data[idx].logs = normalizeLogs(logs);
      data[idx].lastLog = latestActualLog(data[idx].logs);
    }
  }
  if(pendingAction.type === 'replace-entry'){
    const {idx,fromTs,fromPlan,toTs,toPlan,snoozedUntilBefore,snoozedDatesBefore} = pendingAction;
    if(data[idx]){
      const logs = normalizeLogs(data[idx].logs);
      const pos = findEntryByKind(logs,toTs,toPlan);
      if(pos < 0){hideActionToast();showToast('Entry already removed');return;}
      logs.splice(pos,1);
      logs.push(fromPlan ? {ts:fromTs,plan:true} : fromTs);
      data[idx].logs = normalizeLogs(logs);
      data[idx].lastLog = latestActualLog(data[idx].logs);
      data[idx].snoozedUntil = snoozedUntilBefore;
      if(Array.isArray(snoozedDatesBefore))data[idx].snoozedDates = snoozedDatesBefore.slice();
    }
  }
  if(pendingAction.type === 'breakable-set'){
    const {idx,logs,snoozedUntil} = pendingAction;
    if(data[idx]){
      data[idx].logs = normalizeLogs(logs);
      data[idx].lastLog = latestActualLog(data[idx].logs);
      data[idx].snoozedUntil = snoozedUntil;
    }
  }
  if(pendingAction.type === 'restore-blocked'){
    lockBlockedCardActivation();
    const {dayKey,label,startMin,endMin,freedMin} = pendingAction;
    if(typeof restoreBlockedInstance === 'function')restoreBlockedInstance(dayKey,label,startMin,endMin);
    const s = loadSortSettings();
    const overrides = normalizeAvailabilityOverrides(s.availabilityOverrides);
    if(Object.prototype.hasOwnProperty.call(overrides,dayKey)){
      // Reuse the same wraparound math as cancelHomeBlockedRow so overnight
      // blocks restore the exact minutes that were freed (not end−start < 0).
      const back = freedMin != null && Number.isFinite(freedMin)
        ? freedMin
        : (typeof blockDurationMinutes === 'function'
          ? blockDurationMinutes(startMin,endMin)
          : (endMin > startMin ? endMin - startMin : (1440 - startMin) + endMin));
      const restored = overrides[dayKey] - back;
      if(restored > 0)overrides[dayKey] = restored;
      else delete overrides[dayKey];
      saveSortSettings({...s,availabilityOverrides:overrides});
    }
  }
  if(pendingAction.type === 'restore-block-adjust'){
    lockBlockedCardActivation();
    const {dayKey,signature,previousOverride,hadAvailability,previousAvailability} = pendingAction;
    const s = loadSortSettings();
    const blockOverrides = normalizeBlockedTimeOverrides(s.blockedTimeOverrides);
    const day = {...(blockOverrides[dayKey] || {})};
    if(previousOverride)day[signature] = previousOverride;
    else delete day[signature];
    if(Object.keys(day).length)blockOverrides[dayKey] = day;
    else delete blockOverrides[dayKey];
    const availabilityOverrides = normalizeAvailabilityOverrides(s.availabilityOverrides);
    if(hadAvailability)availabilityOverrides[dayKey] = previousAvailability;
    else delete availabilityOverrides[dayKey];
    saveSortSettings({...s,blockedTimeOverrides:blockOverrides,availabilityOverrides});
  }
  if(pendingAction.type === 'add-samples'){
    const hids = new Set((pendingAction.hids || []).filter(Boolean));
    for(let i = data.length - 1; i >= 0; i--){
      if(hids.has(data[i].hid))data.splice(i,1);
    }
    if(typeof pruneUnusedSamplePlaces === 'function'){
      const pruned = pruneUnusedSamplePlaces(data);
      data.length = 0;
      data.push(...pruned);
    }
  }
  if(save(data)){
    if(timerItem)habitTimer.idx = data.indexOf(timerItem);
    if(draftItem)valueLogIdx = data.indexOf(draftItem);
    // Block undo changes only presentation/capacity immediately. Repaint those
    // rows from the mounted exact week before queueing the replacement solve,
    // mirroring cancelHomeBlockedRow and avoiding a stale missing/editable row.
    if(refreshBlockedPresentation && typeof renderHomePresentationOnly === 'function'){
      renderHomePresentationOnly();
    }
    const action = pendingAction;
    hideActionToast();
    showToast('undone');
    if(typeof updateSortSampleCount === 'function')updateSortSampleCount();
    if(typeof refreshSampleHabitsSheet === 'function')refreshSampleHabitsSheet();
    const settle = ['entry','breakable-set','delete','delete-many','replace-entry'].includes(action.type);
    if(settle && queueHomeActionSettle(action))refreshCompanionOpenViews();
    else refreshOpenViews();
  }
}

function occurrenceOptsFromCard(card){
  const row = card && card.closest ? card.closest('.swipe-row') : null;
  if(!row || !row.dataset || !row.dataset.occurrenceKey) return {};
  return {
    occurrenceKey:row.dataset.occurrenceKey,
    scheduleOptionId:row.dataset.scheduleOptionId || undefined,
    scheduledDay:row.dataset.scheduledDay || undefined
  };
}

/**
 * HYBRID: set absolute breakable progress. Forward movement appends a minute
 * log; backward movement consolidates minute logs in the relevant scope while
 * preserving plans and non-minute entries.
 * Returns true when a log was saved.
 */
function commitBreakableProgress(i,targetMinutes,dayBase,opts){
  const data = load();
  if(!data[i] || !data[i].breakable)return false;
  const h = data[i];
  const done = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h,dayBase) : 0;
  const total = typeof breakableTotalMinutes === 'function' ? breakableTotalMinutes(h) : clampDuration(h.durationMinutes);
  let target = Math.round(Number(targetMinutes));
  if(!Number.isFinite(target))target = done;
  target = Math.max(0,Math.min(total,target));
  if(target === done)return false;

  if(target > done){
    const delta = typeof breakableSliderDeltaMinutes === 'function'
      ? breakableSliderDeltaMinutes(h,target,dayBase)
      : (target - done);
    if(delta > 0)return logTing(i,{ minutes:delta,...(opts || {}) });
    return false;
  }

  const logsBefore = normalizeLogs(h.logs);
  const snoozedUntil = h.snoozedUntil || null;
  const result = rewriteBreakableProgress(h,target,dayBase);
  if(result.mode !== 'set' || !save(data))return false;
  showActionToast(`Set ${toastItemName(h)} · ${target}m`,{
    type:'breakable-set',idx:i,logs:logsBefore,snoozedUntil,openAction:false
  });
  return true;
}

// PURE: read the pending target from a card, or compute its untouched quick-log
// advance. The agenda chunk is only used when it is a true partial placement.
function breakableCardIntent(h,card){
  const row = card && card.closest ? card.closest('.swipe-row') : null;
  const dirty = row && row.dataset.progressDirty === '1';
  const done = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h) : 0;
  const total = typeof breakableTotalMinutes === 'function' ? breakableTotalMinutes(h) : clampDuration(h.durationMinutes);
  let target = dirty && row ? Math.round(Number(row.dataset.progressTarget)) : done;
  if(!Number.isFinite(target))target = done;
  target = Math.max(0,Math.min(total,target));
  const chunk = row && row.dataset.chunkMinutes != null && row.dataset.chunkMinutes !== ''
    ? Math.round(Number(row.dataset.chunkMinutes))
    : null;
  const suggested = typeof suggestedBreakableLogMinutes === 'function'
    ? suggestedBreakableLogMinutes(h,chunk)
    : 0;
  return {row,dirty:dirty && target !== done,done,target,suggested};
}

/** HYBRID: commit a card's pending target, or advance by its quick-log amount. */
function commitBreakableFromCard(i,card){
  const h = load()[i];
  if(!h || !h.breakable)return false;
  const intent = breakableCardIntent(h,card);
  if(intent.dirty){
    if(intent.target <= intent.done){
      showToast('already done');
      return false;
    }
    return commitBreakableProgress(i,intent.target,undefined,occurrenceOptsFromCard(card));
  }
  const suggested = typeof suggestedBreakableLogMinutes === 'function'
    ? intent.suggested
    : 0;
  if(!suggested || suggested <= 0){
    showToast('already done');
    return false;
  }
  return commitBreakableProgress(i,intent.done + suggested,undefined,occurrenceOptsFromCard(card));
}

// WRITE: reflect a quick-log completion directly on its mounted card without
// altering card height or shifting neighboring cards during a tap-tap-tap burst.
function applyQuickLogCardVisual(card,i,loggedDelta = null){
  if(!card)return false;
  const h = load()[i];
  if(!h)return false;
  const row = card.closest('.swipe-row');
  card.classList.remove('logged');
  void card.offsetWidth;
  card.classList.add('logged');
  clearTimeout(card._loggedFlashTimer);
  card._loggedFlashTimer = setTimeout(()=>card.classList.remove('logged'),380);
  if(h.breakable){
    const done = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h) : 0;
    const total = typeof breakableTotalMinutes === 'function' ? breakableTotalMinutes(h) : clampDuration(h.durationMinutes);
    const siblingRows = h.hid
      ? [...document.querySelectorAll(`#list .swipe-row[data-hid="${CSS.escape(h.hid)}"]`)]
      : (row ? [row] : []);
    // Only the primary chunk card carries the visible crown/progress dial;
    // sync every mounted row for this habit so logging a secondary chunk
    // updates the visible dial immediately during the stationary window.
    for(const sibling of siblingRows){
      if(typeof sibling._syncBreakableProgress === 'function')sibling._syncBreakableProgress(h);
    }
    const fullyDone = total > 0 && done >= total;
    const sameDaySiblings = row && h.hid && row.dataset.dayBase
      ? siblingRows.filter(s=>s.dataset.dayBase === row.dataset.dayBase)
      : siblingRows;
    const chunkMin = row && row.dataset.chunkMinutes ? Math.round(Number(row.dataset.chunkMinutes)) : 0;
    const chunkDone = sameDaySiblings.length > 1 && chunkMin > 0 && Number.isFinite(loggedDelta) && loggedDelta >= chunkMin;
    if(fullyDone){
      for(const sibling of sameDaySiblings){
        const siblingCard = sibling.querySelector('.ting-card');
        if(!siblingCard)continue;
        siblingCard.classList.add('is-done','is-batch-logged');
        const btn = siblingCard.querySelector('.pulse-btn');
        if(btn)btn.setAttribute('aria-pressed','true');
      }
    }else if(chunkDone){
      card.classList.add('is-done','is-batch-logged');
      const btn = card.querySelector('.pulse-btn');
      if(btn)btn.setAttribute('aria-pressed','true');
    }
    return fullyDone || chunkDone;
  }
  if(h.type === 'zero')return false;
  const occKey = row && row.dataset && row.dataset.occurrenceKey || '';
  const logs = normalizeLogs(h.logs);
  const doneForCard = (h.type === 'task' && isTaskDone(h))
    || (occKey && logs.some(log=>!isPlanLog(log) && logOccurrenceKey(log) === occKey))
    || (!occKey && typeof completedToday === 'function' && completedToday(h));
  if(doneForCard){
    card.classList.add('is-done','is-batch-logged');
    const btn = card.querySelector('.pulse-btn');
    if(btn)btn.setAttribute('aria-pressed','true');
  }
  return Boolean(doneForCard);
}

// Local onboarding progress survives card removal and agenda rebuilds.
const HOME_LOG_HINT_KEY = 'tings_home_log_hint_v1';
function homeLogHintFinished(progress,now = Date.now()){
  return progress.count >= 5 || (progress.count >= 2 && now - progress.started >= 7 * 86400000);
}

function homeLogHintProgress(data){
  try{
    const saved = localStorage.getItem(HOME_LOG_HINT_KEY);
    if(saved)return JSON.parse(saved);
    if(!data)return null;
    // Existing users already have a history. Plans and seeded examples do
    // not demonstrate logging, and must not retire a new user's hint.
    const progress = {started:Date.now(),count:0};
    for(const h of data){
      if(h.sample || isEventItem(h))continue;
      for(const entry of h.logs || []){
        const ts = logTime(entry);
        if(isPlanLog(entry) || !ts || ts > Date.now())continue;
        progress.started = Math.min(progress.started,ts);
        if(++progress.count >= 5)break;
      }
      if(homeLogHintFinished(progress))break;
    }
    localStorage.setItem(HOME_LOG_HINT_KEY,JSON.stringify(progress));
    return progress;
  }catch(_){return null;}
}

function recordHomeQuickLog(){
  const progress = homeLogHintProgress();
  if(!progress || homeLogHintFinished(progress))return;
  progress.count++;
  try{localStorage.setItem(HOME_LOG_HINT_KEY,JSON.stringify(progress));}catch(_){}
  // Keep the row stationary while the normal strike-through settles.
  document.querySelector('#list .home-log-hint')?.classList.add('learned');
}

// HYBRID: log entry and flash card
function quickLog(i,card){
  if(isEventItem(load()[i]))return;
  const item = load()[i];
  if(item?.tapStartsSession && typeof habitTimerEligible === 'function' && habitTimerEligible(item)){
    if(habitTimer && habitTimer.idx === i)stopHabitTimer(true,true);
    else startHabitTimer(i);
    return;
  }
  // Guard accidental double-taps on a card already checked off during the
  // stationary batch window (before the replan removes or settles it).
  // Preserve the active Undo action toast rather than overwriting it.
  if(card && card.classList.contains('is-batch-logged') && card.classList.contains('is-done')){
    if(typeof pendingAction !== 'undefined' && pendingAction?.type === 'entry' && !pendingAction.plan
      && pendingAction.hid && pendingAction.hid === item?.hid && typeof showActionToast === 'function'){
      showActionToast(`Already logged ${toastItemName(item)}`,pendingAction);
    }else if(!$('action-toast')?.classList.contains('show') && typeof showToast === 'function'){
      showToast('already done');
    }
    return;
  }
  const beforeBreakableDone = item?.breakable && typeof breakableProgressMinutes === 'function'
    ? breakableProgressMinutes(item)
    : null;
  const finish = (deferStationary = true)=>{
    const afterH = load()[i];
    const loggedDelta = beforeBreakableDone != null && afterH?.breakable && typeof breakableProgressMinutes === 'function'
      ? Math.max(0,breakableProgressMinutes(afterH) - beforeBreakableDone)
      : null;
    if(card){
      recordHomeQuickLog();
      applyQuickLogCardVisual(card,i,loggedDelta);
    }
    if(deferStationary && typeof queueHomeQuickLogSettle === 'function' && queueHomeQuickLogSettle(card)){
      if(typeof refreshCompanionOpenViews === 'function')refreshCompanionOpenViews();
      return;
    }
    refreshOpenViews();
  };
  const data = load();
  const h = data[i];
  const occurrenceOpts = occurrenceOptsFromCard(card);
  if(h && h.breakable){
    if(h.trackValue && typeof requestLogTing === 'function'){
      const intent = breakableCardIntent(h,card);
      if(intent.dirty && intent.target <= intent.done){
        showToast('already done');
        return;
      }
      const minutes = intent.dirty ? intent.target - intent.done : intent.suggested;
      if(!minutes || minutes <= 0){
        showToast('already done');
        return;
      }
      requestLogTing(i,()=>finish(false),{ minutes,...occurrenceOpts });
      return;
    }
    if(!commitBreakableFromCard(i,card))return;
    finish(true);
    return;
  }
  if(typeof requestLogTing === 'function'){
    requestLogTing(i,()=>finish(!h?.trackValue),occurrenceOpts);
    return;
  }
  if(!logTing(i,occurrenceOpts))return;
  finish(true);
}

// HYBRID: toggle pin and re-render
function togglePin(i){
  const data = load();
  if(!data[i])return;
  data[i].pinned = !data[i].pinned;
  if(save(data)){
    showToast(data[i].pinned ? 'pinned' : 'unpinned');
    render();
    if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
  }
}
