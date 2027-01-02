// Home multi-select via long-press on the card's emoji / icon area (.pulse-btn).
// Separate from card-body long-press (which stays dedicated to agenda drag-reorder).
// Selection is keyed by stable item hid, so repeated agenda cards for the same
// item highlight together and count once.

const HOME_SELECT_LONGPRESS_MS = 450;

let homeSelectMode = false;
let homeSelectedHids = new Set();
let _homeSelectLongPress = null;

function homeSelectActive(){
  return Boolean(homeSelectMode);
}

function homeSelectCancelLongPress(opts = {}){
  if(!_homeSelectLongPress)return;
  const lp = _homeSelectLongPress;
  if(lp.timer)clearTimeout(lp.timer);
  if(lp.btn)lp.btn.classList.remove('home-select-pressing');
  _homeSelectLongPress = null;
  if(!opts.silent && lp.row && typeof releaseCardGesture === 'function'){
    releaseCardGesture(lp.row,'hold');
  }
}

function homeSelectIds(){
  const data = typeof load === 'function' ? load() : [];
  const valid = new Set(data.filter(h=>h && h.hid && !(typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(h))).map(h=>h.hid));
  const out = [];
  for(const hid of homeSelectedHids){
    if(valid.has(hid))out.push(hid);
    else homeSelectedHids.delete(hid);
  }
  return out;
}

function homeSelectAssistantAvailable(){
  if(typeof sortSettings === 'undefined' || !sortSettings || sortSettings.localAssistant === false)return false;
  if(typeof isMinimalMode === 'function' && isMinimalMode())return false;
  return true;
}

function homeSelectVisibleHids(){
  const list = typeof $ === 'function' ? $('list') : document.getElementById('list');
  if(!list)return [];
  const data = typeof load === 'function' ? load() : [];
  const byHid = new Map(data.filter(h=>h && h.hid).map(h=>[h.hid,h]));
  const seen = new Set();
  const hids = [];
  list.querySelectorAll('.swipe-row[data-hid]').forEach(row=>{
    const hid = row.dataset.hid;
    if(!hid || seen.has(hid))return;
    const item = byHid.get(hid);
    if(!item || (typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(item)))return;
    seen.add(hid);
    hids.push(hid);
  });
  return hids;
}

function syncHomeSelectBar(){
  const bar = typeof $ === 'function' ? $('home-select-bar') : document.getElementById('home-select-bar');
  if(!bar)return;
  const active = homeSelectActive();
  bar.hidden = !active;
  document.body.classList.toggle('home-select-mode',active);
  if(!active)return;
  const ids = homeSelectIds();
  const count = ids.length;
  const countEl = $('home-select-count');
  if(countEl)countEl.textContent = `${count} selected`;
  const visible = homeSelectVisibleHids();
  const allSelected = visible.length > 0 && visible.every(hid=>homeSelectedHids.has(hid));
  const toggleAllBtn = $('home-select-all');
  if(toggleAllBtn){
    toggleAllBtn.textContent = allSelected ? 'clear' : 'all';
    toggleAllBtn.setAttribute('aria-label',allSelected ? 'clear selected items' : `select all ${visible.length} visible items`);
    toggleAllBtn.disabled = !allSelected && visible.length === 0;
  }
  const aiBtn = $('home-select-ai');
  if(aiBtn){
    aiBtn.hidden = !homeSelectAssistantAvailable();
    aiBtn.disabled = count === 0;
  }
  const voiceBtn = $('home-select-voice');
  if(voiceBtn)voiceBtn.disabled = count === 0;
  const editBtn = $('home-select-edit');
  if(editBtn){
    editBtn.disabled = count === 0;
  }
}

function syncHomeSelectDom(){
  if(homeSelectMode && typeof isMinimalMode === 'function' && isMinimalMode()){
    homeSelectExit();
    return;
  }
  const active = homeSelectActive();
  const list = typeof $ === 'function' ? $('list') : document.getElementById('list');
  // Outside selection mode the rows only need their old state cleared.
  // Avoid reloading every item on each search refinement.
  const data = active && typeof load === 'function' ? load() : [];
  const byHid = new Map(data.filter(h=>h && h.hid).map(h=>[h.hid,h]));
  const ids = active ? new Set(homeSelectIds()) : null;
  if(list){
    list.querySelectorAll('.swipe-row[data-hid]').forEach(row=>{
      const hid = row.dataset.hid;
      const item = byHid.get(hid);
      const locked = Boolean(item && typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(item));
      const selected = Boolean(active && !locked && ids && ids.has(hid));
      row.classList.toggle('is-home-selected',selected);
      row.classList.toggle('is-home-select-locked',Boolean(active && locked));
      const card = row.querySelector('.ting-card');
      if(card){
        if(active && !locked)card.setAttribute('aria-selected',selected ? 'true' : 'false');
        else card.removeAttribute('aria-selected');
      }
    });
  }
  syncHomeSelectBar();
}

function homeSelectEnter(initialHid){
  if(window.tingsVoice?.tap(initialHid))return false;
  if(typeof isMinimalMode === 'function' && isMinimalMode())return false;
  const data = typeof load === 'function' ? load() : [];
  const item = initialHid ? data.find(h=>h && h.hid === initialHid) : null;
  if(item && typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(item)){
    if(typeof showToast === 'function')showToast('Managed by your phone calendar — cannot bulk edit.');
    return false;
  }
  if(typeof closeAllSwipes === 'function')closeAllSwipes();
  if(typeof clearAgendaDragReady === 'function')clearAgendaDragReady();
  if(typeof cancelAgendaLongPress === 'function')cancelAgendaLongPress();
  homeSelectMode = true;
  homeSelectedHids = new Set();
  if(item && item.hid)homeSelectedHids.add(item.hid);
  syncHomeSelectDom();
  syncBrowserBack();
  return true;
}

function homeSelectExit(){
  homeSelectCancelLongPress();
  if(!homeSelectMode && !homeSelectedHids.size)return;
  homeSelectMode = false;
  homeSelectedHids = new Set();
  syncHomeSelectDom();
  syncBrowserBack();
}

function homeSelectToggle(hid){
  if(!homeSelectMode || !hid)return false;
  const data = typeof load === 'function' ? load() : [];
  const item = data.find(h=>h && h.hid === hid);
  if(!item)return false;
  if(typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(item)){
    if(typeof showToast === 'function')showToast('Managed by your phone calendar — cannot bulk edit.');
    return false;
  }
  if(homeSelectedHids.has(hid))homeSelectedHids.delete(hid);
  else homeSelectedHids.add(hid);
  syncHomeSelectDom();
  return true;
}

function homeSelectToggleAllVisible(){
  if(!homeSelectMode)return;
  const visible = homeSelectVisibleHids();
  if(!visible.length)return;
  const allSelected = visible.every(hid=>homeSelectedHids.has(hid));
  if(allSelected){
    homeSelectedHids.clear();
  }else{
    for(const hid of visible)homeSelectedHids.add(hid);
  }
  syncHomeSelectDom();
}

function homeSelectOpenBulk(mode){
  const ids = homeSelectIds();
  if(!ids.length)return;
  if(typeof openBulkEditWithSelection === 'function'){
    openBulkEditWithSelection(ids,{mode:mode === 'ai' ? 'ai' : 'manual',fromHomeSelect:true});
  }else if(typeof openBulkEditPicker === 'function'){
    openBulkEditPicker(false);
  }
}

function setupEmojiLongPress(row,realIdx,h){
  if(!row || !h || !h.hid)return;
  const btn = row.querySelector('.pulse-btn');
  const card = row.querySelector('.ting-card');
  if(!btn || !card)return;

  btn.addEventListener('contextmenu',e=>{
    if(typeof isMinimalMode === 'function' && isMinimalMode())return;
    e.preventDefault();
  });

  btn.addEventListener('pointerdown',e=>{
    if(e.button != null && e.button !== 0)return;
    if(typeof isMinimalMode === 'function' && isMinimalMode())return;
    if(homeSelectMode)return;
    if(typeof swipeOpenCard !== 'undefined' && swipeOpenCard)return;
    if(typeof cardGestureBlocks === 'function' && cardGestureBlocks(row,'hold'))return;
    homeSelectCancelLongPress();
    if(typeof claimCardGesture === 'function' && !claimCardGesture(row,'hold'))return;
    const scrollHost = card.closest('.pane-list,.sheet,.detail-page');
    btn.classList.add('home-select-pressing');
    const hid = h.hid;
    _homeSelectLongPress = {
      row,btn,card,hid,pointerId:e.pointerId,
      x:e.clientX,y:e.clientY,
      scrollHost,scrollTop:scrollHost ? scrollHost.scrollTop : window.scrollY,
      timer:setTimeout(()=>{
        const lp = _homeSelectLongPress;
        if(!lp || lp.pointerId !== e.pointerId)return;
        lp.timer = null;
        btn.classList.remove('home-select-pressing');
        _homeSelectLongPress = null;
        if(typeof releaseCardGesture === 'function')releaseCardGesture(row,'hold');
        const guardUntil = String(Date.now() + 800);
        btn.dataset.ignorePulseClickUntil = guardUntil;
        card.dataset.ignoreClickUntil = guardUntil;
        try{
          if(typeof navigator !== 'undefined' && navigator.vibrate)navigator.vibrate(12);
        }catch{ /* ignore */ }
        homeSelectEnter(hid);
      },HOME_SELECT_LONGPRESS_MS)
    };
  });

  btn.addEventListener('pointermove',e=>{
    const lp = _homeSelectLongPress;
    if(!lp || lp.pointerId !== e.pointerId)return;
    const moved = Math.hypot(e.clientX - lp.x,e.clientY - lp.y);
    const scrollTop = lp.scrollHost ? lp.scrollHost.scrollTop : window.scrollY;
    if(moved > 8 || Math.abs(scrollTop - lp.scrollTop) > 1){
      homeSelectCancelLongPress();
    }
  },{passive:true});

  const end = e=>{
    const lp = _homeSelectLongPress;
    if(!lp || lp.pointerId !== e.pointerId)return;
    homeSelectCancelLongPress();
  };
  btn.addEventListener('pointerup',end);
  btn.addEventListener('pointercancel',end);
}

// Wire the home multi-select action bar.
$('home-select-cancel')?.addEventListener('click',()=>homeSelectExit());
$('home-select-all')?.addEventListener('click',()=>homeSelectToggleAllVisible());
$('home-select-edit')?.addEventListener('click',()=>homeSelectOpenBulk('manual'));
$('home-select-ai')?.addEventListener('click',()=>homeSelectOpenBulk('ai'));
