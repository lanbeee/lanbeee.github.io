// Event binding and application startup.

// ─────────────────────────────────────────────────────────────────
// main.js — application controller (pre-React-Native-port notes)
// ─────────────────────────────────────────────────────────────────
// This file is the main controller: it wires DOM events to app
// state and triggers re-renders in response.
//
// Responsibilities concentrated here:
//   • crown dial gesture (pointer / momentum / wheel / keyboard)
//   • keyboard lift (visualViewport-driven layout adjustment)
//   • pull-to-refresh gesture
//   • pane sync (overview / day-logs / detail sheet coordination)
//
// React Native port mapping:
//   • WIRE functions    → useEffect hooks that register gesture /
//                         event subscriptions + return cleanup.
//   • HANDLER functions → gesture callbacks (react-native-gesture-
//                         handler) or pressable event handlers.
//   • The controller itself dissolves into React component
//     lifecycle + Zustand store actions; no global imperative
//     wiring survives.
//   • Most HYBRID functions split into two pieces:
//       (1) a Zustand store action that mutates state, and
//       (2) a useEffect that reacts to that state change and
//           updates the UI.
// ─────────────────────────────────────────────────────────────────

sortSettings = loadSortSettings();
applyAppearanceSettings();
if(typeof syncAssistantChrome === 'function')syncAssistantChrome();
try{
  const params = new URLSearchParams(String(location.hash || '').replace(/^#/, ''));
  // The launch build has no shared displays: an old display link opens the
  // planner instead of forwarding to agenda-display.html.
  if(params.get('feed') && params.get('key') && params.get('viewer')
    && !(window.TingsNative?.sharingEnabled === false)
    && typeof isAgendaDisplayPage === 'function' && !isAgendaDisplayPage()){
    location.replace(typeof agendaDisplayHref === 'function'
      ? agendaDisplayHref(location.hash)
      : ('agenda-display.html' + location.hash));
  }
}catch(_){}
if(typeof maybeClaimItemShareFromHash === 'function'){
  void maybeClaimItemShareFromHash().catch(()=>{});
}
if(window.TingsNative?.isNative && window.TingsNative.platform === 'ios'){
  document.documentElement.classList.add('native-ios');
  document.body.classList.add('native-ios');
}

// Launch (Play) builds ship without sharing: remove every Share item /
// shared display entry point from the detail pane. Personal native builds
// keep the controls; inbound claim links and publish loops already no-op
// through shareConfigured().
if(window.TingsNative?.sharingEnabled === false){
  const shareWrap = document.querySelector('#detail-share-item')?.closest('.habit-action-with-leave');
  if(shareWrap)shareWrap.style.display = 'none';
  const displayCtl = document.querySelector('.detail-shared-display-control');
  if(displayCtl)displayCtl.style.display = 'none';
}
{
  const reconciled = reconcileLocations(load(),sortSettings);
  if(reconciled.changed)save(reconciled.data);
}
if(typeof scheduleMonthlyRetentionCleanup === 'function')scheduleMonthlyRetentionCleanup();
// A single travel-edge refresh triggers a re-render so the new time lands on
// screen — but warming a matrix fires many refreshes in a burst, and for
// non-driving modes fetchEdge is fully synchronous (pure haversine, no await),
// so one-refresh-per-edge becomes a microtask-only render loop that never
// yields. Debounce: a burst coalesces into one render ~120ms after the last
// edge lands. The agenda's stale-while-revalidate reads are unaffected (they
// already return the best-available edge synchronously and let the next render
// pick up the refined value).
let _travelRefreshTimer = null;
let _travelRefreshPending = false;
let _travelRefreshLocationChanged = false;
onTravelRefresh = reason=>{
  _travelRefreshPending = true;
  // A changed presence is not merely a refreshed travel estimate. The current
  // agenda may have been solved from the place the user just left, so its
  // worker result must not be allowed to linger behind a passive refresh.
  if(reason && Object.prototype.hasOwnProperty.call(reason,'manual')){
    _travelRefreshLocationChanged = true;
  }
  if(_travelRefreshTimer)return;
  _travelRefreshTimer = setTimeout(() => {
    _travelRefreshTimer = null;
    if(!_travelRefreshPending)return;
    _travelRefreshPending = false;
    const locationChanged = _travelRefreshLocationChanged;
    _travelRefreshLocationChanged = false;
    // Background travel refresh — skip the DOM wipe when travel/place/clock
    // fingerprint is unchanged (avoids jitter from no-op rebuilds).
    if(typeof renderHomeIfChanged === 'function')renderHomeIfChanged(false,{locationChanged});
    else if(typeof render === 'function')render();
  },120);
};

$('type-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-v]');
  if(!opt)return;
  if(opt.dataset.v==='event'){switchAddType('event');return;}
  const habitType = loadSortSettings().defaultType;
  switchAddType(opt.dataset.v === 'task' ? 'task'
    : selectedType !== 'task' ? selectedType : habitType === 'task' ? 'keepup' : habitType);
});

// WIRE: keep optional planning, completion, places and weather folded on entry.
$('add-more-toggle')?.addEventListener('click',()=>{
  const body = $('add-more-options');
  const toggle = $('add-more-toggle');
  if(!body || !toggle)return;
  const opening = body.hidden;
  if(opening && typeof ensureAddOptionsHydrated === 'function')ensureAddOptionsHydrated();
  body.hidden = !opening;
  toggle.setAttribute('aria-expanded',String(opening));
});

// PURE: read the selected priority from the add-sheet segmented control
function selectedAddPriority(){
  const on = document.querySelector('#ting-priority-seg .seg-opt.on');
  return clampPriority(on ? on.dataset.priority : DEFAULT_PRIORITY);
}

// WIRE: add-sheet priority segmented control
$('ting-priority-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-priority]');
  if(!opt)return;
  document.querySelectorAll('#ting-priority-seg .seg-opt').forEach(o=>{
    o.classList.toggle('on',o === opt);
    o.setAttribute('aria-pressed',String(o === opt));
  });
});

// RENDER: toggle add-sheet field rows for the active type
function syncAddTypeUi(type){
  const isHabit = type === 'keepup' || type === 'reduce';
  const isTask = type === 'task';
  $('add-title').textContent = isTask ? 'new task' : 'new habit';
  $('do-save').textContent = isTask ? 'add task' : 'add habit';
  syncAddNamePlaceholder();
  document.querySelector('label[for="ting-message"]').textContent='What would you like to do?';
  document.querySelectorAll('#type-seg [data-v]').forEach(button=>{
    const on=button.dataset.v === (isTask ? 'task' : 'keepup');
    button.classList.toggle('on',on);button.setAttribute('aria-pressed',String(on));
  });
  $('add-frequency').hidden = isTask;
  $('add-frequency-label').textContent = type === 'reduce' ? 'How often at most?' : type === 'zero' ? 'What is the goal?' : 'How often?';
  $('target-slider-row').style.display = isHabit ? 'flex' : 'none';
  document.querySelector('.add-frequency .add-presets').hidden = !isHabit;
  syncAddRhythmUi();
  $('task-due-row').hidden = !isTask;
  $('task-due-hint').hidden = !isTask;
  $('add-duration-label').textContent = isTask ? 'Time needed' : 'Time for each session';
  $('add-minimal-effort').hidden = type === 'zero' || type === 'reduce';
  if(isTask)syncTaskDueUi();
  syncAppointmentShortcut();
  if(typeof updateEmojiPreview === 'function')updateEmojiPreview();
}

var _addConditionHomes;
function syncAddConditionsLayout(optional){
  const places = $('add-topics-section');
  const weather = document.querySelector('.add-weather-options');
  if(!_addConditionHomes){
    _addConditionHomes = [places,weather].map(node=>{
      const marker = document.createComment('add condition field home');
      node.parentNode.insertBefore(marker,node);
      return {node,marker};
    });
  }
  const panel = $('add-conditions');
  panel.hidden = !optional;
  for(const {node,marker} of _addConditionHomes){
    const parent = optional ? panel : marker.parentNode;
    if(node.parentNode !== parent){
      if(optional)parent.insertBefore(node,$('add-condition-hint'));
      else parent.insertBefore(node,marker.nextSibling);
    }
  }
  $('add-places-label').textContent = optional ? 'Places' : 'Topics & places';
  places.querySelector('.field-hint').hidden = !optional;
  places.querySelector('.field-hint').textContent = 'Where can this happen?';
  const weatherOptional = weather.querySelector('summary .field-optional');
  if(weatherOptional)weatherOptional.hidden = optional;
  if(optional)weather.open = true;
  $('ting-weather-profile').previousElementSibling.textContent = optional ? 'Weather rules' : 'weather guidance';
  const chips = $('ting-tag-chips');
  if(optional && typeof ensureAddOptionsHydrated === 'function')ensureAddOptionsHydrated();
  if(chips.dataset.conditionMode !== String(optional)){
    chips.dataset.conditionMode = String(optional);
    if(typeof _addDeferredOptions === 'undefined' || !_addDeferredOptions){
      renderTagChips('ting-tag-chips',selectedAddTopics(),selectedLocationIds(),null,selectedLocationPrefs(),selectedAnywhere());
    }
  }
  $('do-save').disabled = false;
  if((typeof _addDeferredOptions === 'undefined' || !_addDeferredOptions) && typeof syncWeatherGuidanceHints === 'function')syncWeatherGuidanceHints();
}

// Describe the entered frequency in words; the stored interval stays internal.
function syncAddRhythmUi(){
  const optional = !addAppointmentMode && selectedType === 'keepup' && $('ting-repeat-mode').value === 'opportunity';
  if(optional)$('ting-times').value = 1;
  $('ting-times').closest('label').hidden = optional;
  $('target-slider-row').querySelector('.rhythm-in').hidden = optional;
  $('ting-opportunity-frequency').hidden = !optional;
  $('add-sheet').classList.toggle('opportunity-mode',optional);
  syncAddConditionsLayout(optional);
  document.querySelector('.add-frequency .add-presets').hidden = !['keepup','reduce'].includes(selectedType);
  const opportunityButton = document.querySelector('[data-add-repeat="opportunity"]');
  opportunityButton.hidden = opportunityChoiceHidden(selectedType === 'keepup');
  opportunityButton.setAttribute('aria-pressed',String(optional));
  const times = Math.max(1,Math.min(30,parseInt($('ting-times').value,10) || 1));
  const days = Math.max(1,Math.min(MAX_RHYTHM_DAYS,parseInt($('ting-days').value,10) || 7));
  $('ting-times').nextElementSibling.textContent = times === 1 ? 'time' : 'times';
  $('ting-days').nextElementSibling.textContent = days === 1 ? 'day' : 'days';
  const count = times === 1 ? 'once' : `${times} times`;
  const period = days === 1 ? 'a day' : days === 7 ? 'a week' : `every ${days} days`;
  $('target-help').textContent = selectedType === 'zero' ? rhythmHelp('zero')
    : optional ? 'Only shows as missed after appearing on your agenda.'
    : selectedType === 'reduce' ? `Keep it to ${count} ${period} or less.`
    : `Aim for ${count} ${period}.`;
  document.querySelectorAll('[data-add-rhythm]').forEach(button=>{
    const [presetTimes,presetDays] = button.dataset.addRhythm.split(',').map(Number);
    button.setAttribute('aria-pressed',String(!optional && times === presetTimes && days === presetDays));
  });
}

// Minimal mode keeps daily, weekly, and custom rhythms. "When conditions fit"
// stays in regular mode. A habit already using it still shows its conditions.
function opportunityChoiceHidden(keepup){
  return !keepup || (typeof isMinimalMode === 'function' && isMinimalMode());
}
function refreshOpportunityChoiceVisibility(){
  const addButton = document.querySelector('[data-add-repeat="opportunity"]');
  if(addButton)addButton.hidden = opportunityChoiceHidden(typeof selectedType === 'undefined' || selectedType === 'keepup');
  const detailButton = document.querySelector('[data-detail-repeat]');
  if(!detailButton)return;
  const typeBtn = document.querySelector('#detail-type-seg .seg-opt.on');
  const modeBtn = document.querySelector('#detail-mode-seg .seg-opt.on');
  const keepup = (!typeBtn || typeBtn.dataset.detailType !== 'task') && (!modeBtn || modeBtn.dataset.mode === 'build');
  detailButton.hidden = opportunityChoiceHidden(keepup);
}

document.querySelector('[data-add-repeat="opportunity"]').addEventListener('click',()=>{
  selectedType = 'keepup';
  $('ting-repeat-mode').value = 'opportunity';
  syncAddTypeUi(selectedType);
  refreshAddAvailability();
});

let detailConditionsHomes = null;
let detailConditionsPanelHome = null;
function syncDetailConditionsLayout(optional){
  const panel = $('detail-conditions');
  const places = document.querySelector('.detail-schedule-places');
  const weather = $('detail-weather-disclosure');
  if(!detailConditionsPanelHome && panel){
    detailConditionsPanelHome = {parent:panel.parentElement,next:panel.nextElementSibling};
  }
  if(!detailConditionsHomes && places && weather){
    detailConditionsHomes = [places,weather].map(node=>{
      const anchor = document.createComment('detail condition home');
      node.before(anchor);
      return {node,anchor,open:node.open};
    });
  }
  // Conditional items keep the trigger with the repeat limit. Days and hours
  // stay on their own tab, so neither tab is a stack of every schedule editor.
  const rhythm = $('detail-rhythm-disclosure');
  if(optional && rhythm && panel)rhythm.after(panel);
  else if(panel && detailConditionsPanelHome?.parent){
    const {parent,next} = detailConditionsPanelHome;
    if(next && next.parentElement === parent)parent.insertBefore(panel,next);
    else parent.appendChild(panel);
  }
  panel.hidden = !optional;
  for(const home of detailConditionsHomes || []){
    if(optional){
      if(home.node.parentElement !== panel){
        home.open = home.node.open;
        panel.insertBefore(home.node,$('detail-condition-hint'));
      }
      if(home.node === weather)weather.open = true;
    }else if(home.node.parentElement === panel){
      home.anchor.after(home.node);
      if(home.node === weather)weather.open = home.open;
    }
  }
  $('detail-weather-profile').previousElementSibling.textContent = optional ? 'Weather rules' : 'weather guidance';
  syncDetailSchedulePlacesUi();
  if(typeof syncWeatherGuidanceHints === 'function')syncWeatherGuidanceHints();
  if(typeof updateDetailPagerDots === 'function')updateDetailPagerDots();
}

function syncDetailRepeatModeUi(type){
  const optional = type === 'keepup' && $('detail-repeat-mode').value === 'opportunity';
  $('detail-repeat-mode-row').hidden = !['keepup','reduce'].includes(type);
  $('detail-limit-planned-row').hidden = type !== 'reduce';
  document.querySelector('[data-detail-repeat]').hidden = opportunityChoiceHidden(type === 'keepup');
  if(optional)$('detail-times').value = 1;
  $('detail-times').closest('label').hidden = optional;
  $('detail-slider-row').querySelector('.rhythm-in').hidden = optional;
  $('detail-opportunity-frequency').hidden = !optional;
  $('detail-sheet').classList.toggle('opportunity-mode',optional);
  // The desktop shell moves the inner sheet out of its modal wrapper.
  getSheetInner('detail-sheet')?.classList.toggle('opportunity-mode',optional);
  $('detail-rhythm-disclosure').querySelector('summary').textContent = optional ? 'repeat limit' : type === 'task' ? 'date & start time' : type === 'zero' ? 'goal' : 'rhythm & deadline';
  $('detail-availability-disclosure').querySelector('summary').textContent = optional ? 'days & hours' : isMinimalMode() ? 'allowed days & hours' : 'days, hours & places';
  $('detail-weather-disclosure').querySelector('summary').textContent = optional ? 'weather' : 'weather & forecast';
  const times = parseInt($('detail-times').value,10) || 1;
  const days = parseInt($('detail-days').value,10) || 7;
  $('detail-times').nextElementSibling.textContent = times === 1 ? 'time' : 'times';
  $('detail-days').nextElementSibling.textContent = days === 1 ? 'day' : 'days';
  document.querySelector('[data-detail-repeat]').setAttribute('aria-pressed',String(optional));
  document.querySelectorAll('[data-detail-rhythm]').forEach(button=>{
    const [presetTimes,presetDays] = button.dataset.detailRhythm.split(',').map(Number);
    button.setAttribute('aria-pressed',String(!optional && times === presetTimes && days === presetDays));
  });
  if(optional)$('detail-target-help').textContent = 'Only shows as missed after appearing on your agenda.';
  syncDetailConditionsLayout(optional);
}
$('detail-repeat-mode').addEventListener('change',()=>{
  const type = currentDetailTune().type;
  $('detail-target-help').textContent = rhythmHelp(type);
  syncDetailRepeatModeUi(type);
  if(detailIdx != null && typeof renderNativeDetailReminders === 'function'){
    renderNativeDetailReminders({...load()[detailIdx],...currentDetailTune()});
  }
  setDetailDirty();
});
document.querySelector('[data-detail-repeat]').addEventListener('click',()=>{
  $('detail-repeat-mode').value = 'opportunity';
  $('detail-repeat-mode').dispatchEvent(new Event('change'));
});
document.querySelectorAll('[data-detail-rhythm]').forEach(button=>button.addEventListener('click',()=>{
  $('detail-repeat-mode').value = 'routine';
  const [times,days] = button.dataset.detailRhythm.split(',').map(Number);
  syncRhythm('detail',{times,days});
  $('detail-repeat-mode').dispatchEvent(new Event('change'));
}));

document.querySelectorAll('[data-add-rhythm]').forEach(button=>button.addEventListener('click',()=>{
  $('ting-repeat-mode').value = 'routine';
  const [times,days] = button.dataset.addRhythm.split(',').map(Number);
  syncRhythm('ting',{times,days});
  if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
}));
document.querySelectorAll('[data-add-due]').forEach(button=>button.addEventListener('click',()=>{
  const day = new Date();
  if(button.dataset.addDue === 'tomorrow')day.setDate(day.getDate() + 1);
  $('ting-due-date').value = button.dataset.addDue === 'none' ? '' : dateInputValue(day.getTime());
  if(button.dataset.addDue === 'none')$('ting-due-time').value = '';
  syncTaskDueUi();
  if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
}));

function syncAddDurationPresets(){
  const val = parseInt($('ting-duration')?.value,10);
  document.querySelectorAll('[data-add-duration]').forEach(button=>{
    const mins = Number(button.dataset.addDuration);
    button.setAttribute('aria-pressed',String(Number.isFinite(val) && val === mins));
  });
}
document.querySelectorAll('[data-add-duration]').forEach(button=>button.addEventListener('click',()=>{
  const input = $('ting-duration');
  if(!input)return;
  input.value = button.dataset.addDuration;
  syncAddDurationPresets();
  input.dispatchEvent(new Event('input',{bubbles:true}));
  if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
}));
$('ting-duration')?.addEventListener('input',syncAddDurationPresets);
$('ting-duration')?.addEventListener('change',syncAddDurationPresets);

function openAddSheetFromChrome(name){
  closeSearch();
  applyAddDefaults();
  if(typeof name === 'string' && name){
    const field = $('ting-message');
    field.value = name.slice(0,field.maxLength).replace(/[\uD800-\uDBFF]$/,'');
    field.dispatchEvent(new Event('input',{bubbles:true}));
  }
  if(typeof revealAddActions === 'function')revealAddActions();
  openSheet('add-sheet',{focusEl:$('ting-message')});
}
// Keep Add on click so Android WebView reliably opens the soft keyboard and
// never blurs the focused name input on a trailing GestureTap.
$('open-add').addEventListener('click',openAddSheetFromChrome);

// updateSortButton already gates both buttons. Don't reload the planner
// on the tap that needs to bring up the keyboard.
function toggleHomeSearch(){
  if(isSearchOpen())closeSearch();
  else setSearchOpen(true);
}
$('open-search').addEventListener('click',toggleHomeSearch);
$('bar-open-search')?.addEventListener('click',toggleHomeSearch);
$('bar-open-add')?.addEventListener('click',openAddSheetFromChrome);
$('bar-open-overview')?.addEventListener('click',()=>openRememberedCalendar());
// Wide-layout chrome: current place and the shared filters live in the app-bar.
$('app-bar-place')?.addEventListener('click',()=>{
  if(typeof openPresencePicker === 'function')openPresencePicker();
});
$('app-bar-filters')?.addEventListener('click',()=>{
  const groups = $('home-filter-groups');
  if(groups)groups.scrollTop = 0;
  openSheet('home-filter-sheet');
});
$('bar-open-about')?.addEventListener('click',()=>{
  if(typeof openSettingsSheet === 'function')openSettingsSheet();
});
let _searchRenderTimer = null;
let _searchClearRaf = null;
let _searchRenderedQuery = null;
// Trailing window for keystroke coalescing. Never invoke render() synchronously
// or inside the keystroke's own rAF before paint, so the typed glyph paints on
// the very next vsync even on large habit lists. Clearing yields past paint
// before restoring the full home agenda.
const SEARCH_RENDER_DEBOUNCE_MS = 120;
const cancelScheduledSearchRender = () => {
  clearTimeout(_searchRenderTimer);
  _searchRenderTimer = null;
  if(_searchClearRaf != null){
    cancelAnimationFrame(_searchClearRaf);
    _searchClearRaf = null;
  }
};
const renderSearchNow = () => {
  _searchRenderedQuery = searchQuery;
  render();
};
const scheduleSearchRender = () => {
  const empty = !searchQuery.trim();
  const navSearchWrap = $('nav-search');
  const barSearchWrap = $('app-bar-search');
  const clearBtn = $('clear-search');
  if(navSearchWrap)navSearchWrap.classList.toggle('is-empty',empty);
  if(barSearchWrap)barSearchWrap.classList.toggle('is-empty',empty);
  if(clearBtn)clearBtn.setAttribute('aria-label',empty ? 'close search' : 'clear search');
  cancelScheduledSearchRender();
  if(empty){
    // Yield past the backspace keystroke's paint frame before restoring the full home view.
    _searchClearRaf = requestAnimationFrame(()=>{
      _searchClearRaf = null;
      _searchRenderTimer = setTimeout(()=>{
        _searchRenderTimer = null;
        if(searchQuery !== _searchRenderedQuery)renderSearchNow();
      },0);
    });
    return;
  }
  _searchRenderTimer = setTimeout(()=>{
    _searchRenderTimer = null;
    if(searchQuery !== _searchRenderedQuery)renderSearchNow();
  },SEARCH_RENDER_DEBOUNCE_MS);
};
$('habit-search').addEventListener('input',e=>{
  if(e.isComposing)return;
  searchQuery = e.target.value;
  scheduleSearchRender();
});
$('habit-search').addEventListener('compositionend',e=>{
  searchQuery = e.target.value;
  scheduleSearchRender();
});
$('habit-search').addEventListener('keydown',e=>{
  if(e.key !== 'Escape')return;
  if(searchQuery){
    cancelScheduledSearchRender();
    searchQuery = '';
    _searchRenderedQuery = '';
    // render() may hand off to the async week-plan path, which returns before
    // updateSearchUi() would sync the field — clear the text explicitly so the
    // box never shows a stale query over unfiltered results.
    $('habit-search').value = '';
    render();
    e.preventDefault();
    return;
  }
  closeSearch();
});
document.addEventListener('keydown',e=>{
  const nav = document.querySelector('.bottom-nav');
  const input = $('habit-search');
  const target = e.target;
  const textTarget = target?.matches?.('input,textarea,select') || target?.isContentEditable;
  if(!nav?.classList.contains('search-open') || document.activeElement === input || textTarget)return;
  if(e.metaKey || e.ctrlKey || e.altKey || e.key.length !== 1)return;
  input.focus({preventScroll:true});
  const start = searchQuery.length;
  const end = searchQuery.length;
  searchQuery = `${searchQuery.slice(0,start)}${e.key}${searchQuery.slice(end)}`;
  scheduleSearchRender();
  requestAnimationFrame(()=>{
    input.focus({preventScroll:true});
    input.setSelectionRange(start + e.key.length,start + e.key.length);
    updateKeyboardLift();
    keepFocusedInputVisible();
  });
  e.preventDefault();
});
$('clear-search').addEventListener('click',()=>{
  if(searchQuery.trim()){
    cancelScheduledSearchRender();
    searchQuery = '';
    _searchRenderedQuery = '';
    $('habit-search').value = '';
    updateSearchUi();
    render();
    $('habit-search').focus({preventScroll:true});
    return;
  }
  closeSearch();
});

$('do-cancel').addEventListener('click',cancelAdd);
$('add-sheet').addEventListener('click',e=>{if(e.target === e.currentTarget)cancelAdd();});

// One draft reader keeps the optional room preview identical to Save.
function readAddRecord(){
  const profile = readAddProfile();
  const defaults = profile.defaults;
  const type = selectedType;
  const isHabit = type === 'keepup' || type === 'reduce';
  const target = isHabit ? targetFromRhythmParts($('ting-times')?.value || 1,$('ting-days').value) : null;
  const locationIds = selectedLocationIds();
  const locationTypes = typeof selectedLocationTypes === 'function' ? selectedLocationTypes() : [];
  const locationPrefs = selectedLocationPrefs();
  const deferredAdd = typeof _addDeferredOptions !== 'undefined' ? _addDeferredOptions : null;
  const weatherProfileVal = deferredAdd ? (deferredAdd.weatherProfileValue || '') : ($('ting-weather-profile')?.value || '');
  const weatherChoice = deferredAdd
    ? (typeof weatherProfileChoiceFromValue === 'function'
      ? weatherProfileChoiceFromValue(weatherProfileVal)
      : {weatherProfileMode:weatherProfileVal ? 'profile' : 'inherit',weatherProfileId:cleanWeatherProfileId(weatherProfileVal)})
    : (typeof readWeatherProfileChoice === 'function'
      ? readWeatherProfileChoice('ting-weather-profile')
      : {weatherProfileMode:weatherProfileVal ? 'profile' : 'inherit',weatherProfileId:cleanWeatherProfileId(weatherProfileVal)});
  const record = {
    name:$('ting-message').value.trim().slice(0,60),
    type,
    target,
    repeatMode:normalizeRepeatMode($('ting-repeat-mode').value,type),
    conditionTrigger:$('ting-condition-trigger').value,
    conditionRadiusM:readNearbyInput('ting-condition-radius'),
    lastLog:null,
    logs:[],
    emoji:cleanMark($('ting-emoji').value),
    emojiBgColor:selectedEmojiBgColor('ting-emoji-bg'),
    pinned:false,
    showOnSharedDisplay:true,
    allowSharedDisplayCompletion:true,
    priority:selectedAddPriority(),
    topics:selectedAddTopics(),
    locationIds,
    locationTypes,
    anywhereAllowed:selectedAnywhere(),
    locationPrefs,
    preferredLocationId:primaryPreferredLocationId(locationPrefs,locationIds),
    ...weatherChoice,
    weatherLocationId:deferredAdd
      ? (weatherChoice.weatherProfileMode === 'profile' ? (cleanLocationId(deferredAdd.weatherLocationId) || null) : null)
      : (typeof readWeatherLocationId === 'function'
        ? readWeatherLocationId('ting-weather-location',weatherProfileVal)
        : null),
    showWeather:deferredAdd ? Boolean(deferredAdd.showWeather) : $('ting-show-weather')?.getAttribute('aria-pressed') === 'true',
    showWeatherAtLocation:deferredAdd ? Boolean(deferredAdd.showWeatherAtLocation) : $('ting-show-weather-location')?.getAttribute('aria-pressed') === 'true',
    durationMinutes:profile.durationMinutes,
    breakable:profile.breakable,
    minChunkMinutes:profile.minChunkMinutes,
    allowedWeekdays:defaults.allowedWeekdays.slice(),
    allowedTimeStart:defaults.allowedTimeStart,
    allowedTimeEnd:defaults.allowedTimeEnd,
    minGapMinutes:0,
    createdAt:Date.now()
  };
  if(type === 'task'){
    record.dueDate = parseDateInput($('ting-due-date').value);
    record.eventTime = parseTaskWhen($('ting-due-date').value,$('ting-due-time')?.value || '');
    if(record.eventTime !== null && record.dueDate === null)record.dueDate = dayStart(record.eventTime);
    record.earlyWindowDays = record.dueDate === null ? 0 : defaults.earlyWindowDays;
  }else{
    record.earlyWindowDays = defaults.earlyWindowDays;
  }
  record.delayAllowanceDays = defaults.delayAllowanceDays;
  record.autoMarkMinutes = defaultAutoMarkMinutes(profile);
  return applyAppointmentToAddRecord(record);
}

$('do-save').addEventListener('click',()=>{
  const name = $('ting-message').value.trim();
  if(!name){
    $('ting-message').scrollIntoView({block:'nearest'});
    $('ting-message').focus({preventScroll:true});
    if(typeof showToast === 'function')showToast('Give it a name first.');
    return;
  }
  if(name.length > 60){
    $('ting-message').focus();
    if(typeof showToast === 'function')showToast('Names stop at 60 characters.');
    return;
  }
  if(typeof applyAutoEmoji === 'function')applyAutoEmoji({immediate:true});
  const data = load();
  if(activeItemCount(data) >= MAX_TINGS){alert(`${MAX_TINGS} habits max`);return;}
  if(addAppointmentMode && !validateAppointmentFields('add-appt'))return;
  const record = readAddRecord();
  if(isOpportunityHabit(record) && !record.locationIds.length && !(record.locationTypes && record.locationTypes.length)
    && !weatherHabitHasActiveGuidance(record,sortSettings)){
    refreshAddAvailability();
    $('ting-weather-profile').focus();
    return;
  }
  data.push(record);
  if(save(data)){
    if(window.TingsNative?.isNative)void nativeApplyNewItemReminders(load().slice(data.length-1));
    if(typeof addSessionTempLocationIds !== 'undefined')addSessionTempLocationIds = [];
    cancelAdd();
    render();
    if(typeof renderOverview === 'function' && ($('overview-sheet')?.classList.contains('open') || (typeof paneTierActive === 'function' && paneTierActive()))){
      renderOverview();
    }
    openDetail(data.length - 1);
    if((record.weatherProfileMode !== 'none' || record.showWeather) && typeof refreshWeatherForecast === 'function')void refreshWeatherForecast();
  }
});

// Add takes a literal name. Schedule and other instructions belong in details.
function syncAddNamePlaceholder(){
  if(typeof addAppointmentMode !== 'undefined' && addAppointmentMode)return;
  $('ting-message').placeholder = selectedType === 'task'
    ? 'e.g. Book a dentist visit' : 'e.g. Read a book';
}

// PURE: "YYYY-MM-DD" -> day-start ms timestamp, or null when blank
function parseDateInput(value){
  if(!value)return null;
  const ts = new Date(`${value}T12:00:00`).getTime();
  return Number.isFinite(ts) ? ts : null;
}
// Leaving the name field should never leave the user waiting for actions.
$('ting-message').addEventListener('blur',revealAddActions);
// Keyboard Done finishes the name field; the explicit Add action saves the item.
$('ting-message').addEventListener('keydown',e=>{
  if(e.key !== 'Enter' || e.isComposing)return;
  e.preventDefault();
  e.currentTarget.blur();
});

// WIRE: task due-date hint
function syncTaskDueUi(){
  const dueInput = $('ting-due-date');
  const timeInput = $('ting-due-time');
  const clearTimeBtn = $('ting-due-time-clear');
  const hasDate = Boolean(dueInput.value);
  if(clearTimeBtn)clearTimeBtn.hidden = !timeInput.value;
  const hint = $('task-due-hint');
  hint.textContent = !hasDate
    ? 'Stays in your list until you choose a date or finish it.'
    : timeInput.value
      ? $('ting-breakable').getAttribute('aria-pressed') === 'true'
        ? 'The first session starts at this time. Split sessions can pause and resume; time needed is the total.'
        : 'Starts at this time on your chosen date. Leave the time blank if Tings can choose it.'
      : 'Tings can choose a start time. For an appointment, choose the time it starts.';
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  document.querySelectorAll('[data-add-due]').forEach(button=>{
    const value = button.dataset.addDue === 'none' ? '' : dateInputValue(button.dataset.addDue === 'today' ? Date.now() : tomorrow.getTime());
    button.setAttribute('aria-pressed',String(dueInput.value === value));
  });
}

$('ting-due-date').addEventListener('input',()=>{
  if(!$('ting-due-date').value)$('ting-due-time').value = '';
  syncTaskDueUi();
});
$('ting-due-time')?.addEventListener('input',()=>{
  // A start time without a date means today.
  if($('ting-due-time').value && !$('ting-due-date').value)$('ting-due-date').value = dateInputValue(Date.now());
  syncTaskDueUi();
});
$('ting-due-time-clear')?.addEventListener('click',()=>{
  $('ting-due-time').value = '';
  syncTaskDueUi();
  if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
});
syncTaskDueUi();

// PURE: clamp rhythm value to valid range
function clampRhythm(value){
  return clampRhythmValue(value);
}

// PURE: return help text for a rhythm type
function rhythmHelp(type){
  if(type === 'reduce')return 'Choose how often this can happen at most.';
  if(type === 'zero')return 'Something to avoid. Log it each time it happens; the aim is longer gaps.';
  if(type === 'task')return 'A one-off to-do. Add a due date, a fixed scheduled time, or leave it dateless.';
  return 'Choose how often you want to repeat this.';
}

// PURE: map stored habit type <-> mode seg value (build/limit/stop)
function typeToMode(type){
  if(type === 'reduce')return 'limit';
  if(type === 'zero')return 'stop';
  return 'build';
}
function modeToType(mode){
  if(mode === 'limit')return 'reduce';
  if(mode === 'stop')return 'zero';
  return 'keepup';
}

// RENDER: update detail type segmented control + help
function setDetailTypeUi(type){
  const isTask = type === 'task';
  const mainType = isTask ? 'task' : 'keepup';
  document.querySelectorAll('#detail-type-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.detailType === mainType);
  });
  const modeField = $('detail-mode-field');
  if(modeField)modeField.hidden = isTask;
  if(!isTask){
    const mode = typeToMode(type);
    document.querySelectorAll('#detail-mode-seg .seg-opt').forEach(btn=>{
      btn.classList.toggle('on',btn.dataset.mode === mode);
    });
  }
  const isHabit = type === 'keepup' || type === 'reduce';
  $('detail-slider-row').hidden = !isHabit;
  $('detail-slider-row').style.display = isHabit ? 'flex' : 'none';
  $('detail-target-help').style.display = isTask ? 'none' : 'block';
  $('detail-target-help').textContent = rhythmHelp(type);
  $('detail-due-row').hidden = type !== 'task';
  $('detail-due-hint').hidden = type !== 'task';
  const earlyHelp = $('detail-early-window-help');
  if(earlyHelp){
    earlyHelp.textContent = type === 'task'
      ? 'How many days before the due date this task may enter the planner. This never permits postponing it.'
      : 'How many days before the rhythm day the planner may bring this forward for a useful link or trip. This never permits postponing it.';
  }
  const exportBtn = $('detail-export');
  if(exportBtn)exportBtn.hidden = type !== 'task';
  const sharedComplete = document.querySelector('[data-shared-display-mode="complete"]');
  if(sharedComplete){
    const unavailable = type === 'zero';
    sharedComplete.disabled = unavailable;
    sharedComplete.setAttribute('aria-disabled',String(unavailable));
    if(unavailable && typeof currentDetailSharedDisplayMode === 'function' && currentDetailSharedDisplayMode() === 'complete'){
      setDetailSharedDisplayMode('view');
    }
  }
  const sharedHelp = $('detail-shared-display-help');
  if(sharedHelp){
    sharedHelp.hidden = type !== 'zero';
    sharedHelp.textContent = type === 'zero'
      ? 'Stop items can’t be marked done here.'
      : '';
  }
  if(typeof syncDetailDueUi === 'function')syncDetailDueUi();
  syncDetailRepeatModeUi(type);
}

// RENDER: update detail priority segmented control
function setDetailPriorityUi(priority){
  const p = clampPriority(priority);
  document.querySelectorAll('#detail-priority-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',parseInt(btn.dataset.priority,10) === p);
  });
}

// HYBRID: sync rhythm fields (times × days), label, and crown dial state
function syncRhythm(prefix,value){
  const field = $(`${prefix}-days`);
  const timesField = $(`${prefix}-times`);
  const parts = typeof value === 'object' && value && value.days != null
    ? {times:Math.max(1,parseInt(value.times,10) || 1),days:Math.max(1,parseInt(value.days,10) || 7)}
    : rhythmParts(clampRhythmValue(value));
  const prev = parseInt(field.dataset.orig || field.value,10) || 7;
  const days = Math.max(1,Math.min(MAX_RHYTHM_DAYS,parts.days));
  const times = Math.max(1,Math.min(30,parts.times));
  field.value = days;
  if(timesField)timesField.value = times;
  if(prefix === 'ting')syncAddRhythmUi();
  // Only the selected kind feeds the repeat-mode UI; the full draft read can
  // stay out of every detail paint.
  if(prefix === 'detail')syncDetailRepeatModeUi(detailTuneType());
  const label = $(`${prefix}-days-label`);
  if(label)label.textContent = formatRhythmLabel(targetFromRhythmParts(times,days));
  const crown = $(`${prefix}-days-slider`);
  if(crown){
    const target = (crown._scroll || 0) + (days - prev) * 10;
    if(crown._animateTo)crown._animateTo(target);
    else{
      crown._scroll = target;
      const canvas = crown.querySelector('.crown-canvas');
      if(canvas)drawCrownRidges(canvas, crown._scroll);
    }
  }
}

function currentRhythmTarget(prefix){
  const days = parseInt($(`${prefix}-days`)?.value,10) || 7;
  const times = parseInt($(`${prefix}-times`)?.value,10) || 1;
  return targetFromRhythmParts(times,days);
}

// Cached ridge ink — avoid getComputedStyle + color-mix on every frame (mobile jank).
var _crownRidgeRgb = null;
function invalidateCrownRidgeCache(){ _crownRidgeRgb = null; }
function crownRidgeRgb(){
  if(_crownRidgeRgb)return _crownRidgeRgb;
  const raw = (getComputedStyle(document.documentElement).getPropertyValue('--text2') || '').trim() || '#6b6a65';
  let r = 107, g = 106, b = 101;
  if(raw[0] === '#'){
    const hex = raw.length === 4
      ? `#${raw[1]}${raw[1]}${raw[2]}${raw[2]}${raw[3]}${raw[3]}`
      : raw;
    const n = parseInt(hex.slice(1), 16);
    if(!Number.isNaN(n)){ r = (n >> 16) & 255; g = (n >> 8) & 255; b = n & 255; }
  }else{
    const m = raw.match(/(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
    if(m){ r = +m[1]; g = +m[2]; b = +m[3]; }
  }
  _crownRidgeRgb = [r, g, b];
  return _crownRidgeRgb;
}
if(typeof matchMedia === 'function'){
  const scheme = matchMedia('(prefers-color-scheme: dark)');
  const bust = ()=>{ _crownRidgeRgb = null; };
  if(scheme.addEventListener)scheme.addEventListener('change', bust);
  else if(scheme.addListener)scheme.addListener(bust);
}

// RENDER: draw crown dial ridges onto canvas.
// Sized once (or on resize); cheap rgba fills — critical for phone scrubbing.
function drawCrownRidges(canvas, scroll){
  if(!canvas || !canvas.isConnected)return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if(w === 0 || h === 0)return;
  const bw = (w * dpr) | 0;
  const bh = (h * dpr) | 0;
  let ctx = canvas._crownCtx;
  if(!ctx || canvas.width !== bw || canvas.height !== bh){
    canvas.width = bw;
    canvas.height = bh;
    ctx = canvas.getContext('2d', { alpha:true, desynchronized:true });
    canvas._crownCtx = ctx;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  const R = w / 2, cx = w / 2;
  const stepDeg = 3.6, baseW = 2.2, radOff = scroll / R;
  const radOffDeg = radOff * 180 / Math.PI;
  const margin = 5;
  const startI = Math.ceil((-90 - margin - radOffDeg) / stepDeg);
  const endI = Math.floor((90 + margin - radOffDeg) / stepDeg);
  const [rr, gg, bb] = crownRidgeRgb();
  for(let i = startI; i <= endI; i++){
    const adjDeg = i * stepDeg + radOffDeg;
    const a = adjDeg * Math.PI / 180;
    const x = cx + R * Math.sin(a);
    const f = Math.max(0, Math.cos(a));
    const rw = baseW * f + 0.2;
    if(rw < 0.2 || x < -rw || x > w + rw)continue;
    const alpha = 0.85 * f + 0.15;
    ctx.fillStyle = `rgba(${rr},${gg},${bb},${alpha})`;
    ctx.fillRect(x - rw / 2, 1, Math.max(0.5, rw), h - 2);
  }
}

// WIRE: attach rhythm field listeners, plus crown dial gestures where a dial
// is mounted (the breakable card is the only remaining one).
function bindRhythm(prefix){
  const field = $(`${prefix}-days`);
  const crown = $(`${prefix}-days-slider`);
  const label = $(`${prefix}-days-label`);
  if(!field)return;

  field.addEventListener('input',e=>{
    const typed = e.target.value.replace(/\D/g,'').slice(0,3);
    e.target.value = typed;
    if(!typed)return;
    const days = clampRhythm(typed);
    if(label)label.textContent = `${days}d`;
    if(prefix === 'detail')setDetailDirty();
  });
  field.addEventListener('focus',e=>{
    e.target.dataset.orig = e.target.value;
  });
  field.addEventListener('blur',e=>{
    const times = parseInt($(`${prefix}-times`)?.value,10) || 1;
    syncRhythm(prefix,{times,days:e.target.value || e.target.dataset.orig || 7});
  });
  if(!crown)return;

  let startVal,prevX,velX = 0,momentumId = null,smoothAnimId = null,scrubRaf = null;
  let pendingDx = 0, scrubbing = false;
  crown._scroll = 0;
  const canvas = crown.querySelector('.crown-canvas');
  const friction = 0.935;

  const cancelMomentum = () => {
    if(momentumId){cancelAnimationFrame(momentumId);momentumId=null;}
    if(smoothAnimId){cancelAnimationFrame(smoothAnimId);smoothAnimId=null;}
  };

  const cancelScrub = () => {
    if(scrubRaf){cancelAnimationFrame(scrubRaf);scrubRaf=null;}
    pendingDx = 0;
  };

  crown._animateTo = target => {
    cancelMomentum();
    cancelScrub();
    const start = crown._scroll;
    const delta = target - start;
    if(Math.abs(delta) < 1){crown._scroll = target;updateVisual(crown._scroll);return;}
    const startTime = performance.now();
    const tick = now => {
      const t = Math.min((now - startTime) / 400, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      crown._scroll = start + delta * ease;
      updateVisual(crown._scroll);
      if(t < 1)smoothAnimId = requestAnimationFrame(tick);
      else smoothAnimId = null;
    };
    smoothAnimId = requestAnimationFrame(tick);
  };

  const setVal = val => {
    const days = Math.max(1,Math.min(MAX_RHYTHM_DAYS,parseInt(val,10) || 7));
    field.value = days;
    const times = parseInt($(`${prefix}-times`)?.value,10) || 1;
    if(label)label.textContent = formatRhythmLabel(targetFromRhythmParts(times,days));
    crown.setAttribute('aria-valuenow',days);
    if(prefix === 'detail')setDetailDirty();
  };

  const updateVisual = scroll => {
    drawCrownRidges(canvas, scroll);
  };

  window.addEventListener('resize',()=>drawCrownRidges(canvas, crown._scroll));

  const applyScrubDx = dx => {
    if(!dx)return;
    crown._scroll += dx;
    updateVisual(crown._scroll);
    const speed = Math.abs(velX);
    const gain = 1 + speed * 0.15;
    crown._valScroll += dx * gain;
    const newVal = clampRhythm(startVal + Math.round(crown._valScroll / 10));
    const oldVal = parseInt(field.value,10) || 7;
    if(newVal !== oldVal)setVal(newVal);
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
    const baseVal = parseInt(field.value,10) || 7;
    let vel = initVel;
    let last = performance.now();
    const tick = now => {
      const dt = Math.min(32, Math.max(0, now - last));
      last = now;
      // Frame-rate independent decay (friction calibrated at ~60fps).
      vel *= Math.pow(friction, dt / 16.67);
      if(Math.abs(vel) < 0.5){momentumId = null;return;}
      crown._scroll += vel * (dt / 16.67);
      const derivedVal = clampRhythm(baseVal + Math.round((crown._scroll - baseScroll) / 10));
      const curVal = parseInt(field.value,10) || 7;
      if(derivedVal !== curVal)setVal(derivedVal);
      drawCrownRidges(canvas,crown._scroll);
      momentumId = requestAnimationFrame(tick);
    };
    momentumId = requestAnimationFrame(tick);
  };

  crown.addEventListener('pointerdown',e=>{
    cancelMomentum();
    cancelScrub();
    prevX = e.clientX;
    startVal = parseInt(field.value,10) || 7;
    velX = 0;
    pendingDx = 0;
    scrubbing = true;
    crown._valScroll = 0;
    crown.setPointerCapture(e.pointerId);
    crown.classList.add('active');
  });

  crown.addEventListener('pointermove',e=>{
    if(!scrubbing || prevX === undefined)return;
    const dx = e.clientX - prevX;
    prevX = e.clientX;
    velX = velX * 0.55 + dx * 0.45;
    pendingDx += dx;
    if(!scrubRaf)scrubRaf = requestAnimationFrame(flushScrub);
  });

  const endDrag = () => {
    if(scrubRaf){cancelAnimationFrame(scrubRaf);scrubRaf=null;flushScrub();}
    scrubbing = false;
    prevX = undefined;
    crown.classList.remove('active');
    if(Math.abs(velX) > 1)startMomentum(velX);
    velX = 0;
  };

  crown.addEventListener('pointerup',endDrag);
  crown.addEventListener('pointercancel',endDrag);

  crown.addEventListener('wheel',e=>{
    e.preventDefault();
    cancelMomentum();
    cancelScrub();
    const step = e.deltaY < 0 ? 1 : -1;
    const newVal = clampRhythm((parseInt(field.value,10) || 7) + step);
    const oldVal = parseInt(field.value,10) || 7;
    if(newVal !== oldVal){
      setVal(newVal);
      crown._scroll += e.deltaY * -0.5;
      updateVisual(crown._scroll);
    }
  },{passive:false});

  crown.addEventListener('keydown',e=>{
    const inc = e.key === 'ArrowRight' || e.key === 'ArrowUp';
    const dec = e.key === 'ArrowLeft' || e.key === 'ArrowDown';
    if(inc||dec){
      e.preventDefault();
      cancelMomentum();
      cancelScrub();
      const newVal = clampRhythm((parseInt(field.value,10) || 7) + (inc ? 1 : -1));
      const oldVal = parseInt(field.value,10) || 7;
      if(newVal !== oldVal){
        setVal(newVal);
        crown._scroll += inc ? 10 : -10;
        updateVisual(crown._scroll);
      }
    }
  });
}

bindRhythm('ting');
bindRhythm('detail');
['ting','detail'].forEach(prefix=>{
  const times = $(`${prefix}-times`);
  if(!times)return;
  times.addEventListener('focus',e=>{
    e.target.dataset.orig = e.target.value;
  });
  times.addEventListener('blur',()=>{
    if(!times.value.trim())times.value = times.dataset.orig || 1;
  });
  times.addEventListener('input',()=>{
    if(!times.value.trim())return;
    const days = parseInt($(`${prefix}-days`)?.value,10) || 7;
    const t = Math.max(1,Math.min(30,parseInt(times.value,10) || 1));
    times.value = t;
    const label = $(`${prefix}-days-label`);
    if(label)label.textContent = formatRhythmLabel(targetFromRhythmParts(t,days));
    if(prefix === 'detail')setDetailDirty();
  });
});

['ting-times','ting-days'].forEach(id=>{
  ['input','blur'].forEach(event=>$(id).addEventListener(event,syncAddRhythmUi));
});
['detail-times','detail-days'].forEach(id=>{
  ['input','blur'].forEach(event=>$(id).addEventListener(event,()=>syncDetailRepeatModeUi(currentDetailTune().type)));
});

// WIRE: attach numeric input focus/blur validators
function bindCompactNumber(id,clamp,options={}){
  const field = $(id);
  if(!field)return;
  const maxLength = options.maxLength || field.maxLength || 3;

  field.addEventListener('input',e=>{
    e.target.value = e.target.value.replace(/\D/g,'').slice(0,maxLength);
  });
  field.addEventListener('blur',e=>{
    e.target.value = clamp(e.target.value);
  });
}

function bindAutoMarkField(id,onDirty){
  const field = $(id);
  if(!field)return;
  field.addEventListener('input',e=>{
    e.target.value = e.target.value.replace(/\D/g,'').slice(0,4);
    if(onDirty)onDirty();
  });
  field.addEventListener('blur',e=>{
    const n = normalizeAutoMark(e.target.value);
    e.target.value = n != null ? String(n) : '';
    if(onDirty)onDirty();
  });
}

bindCompactNumber('detail-duration',clampDuration,{maxLength:3});
bindCompactNumber('detail-early-window',clampFlexibility,{maxLength:2});
bindCompactNumber('detail-delay-allowance',clampDelayAllowance,{maxLength:2});
bindCompactNumber('detail-times',clampTimes,{maxLength:2});
bindAutoMarkField('detail-auto-mark',()=>{ syncBreakableUi(); setDetailDirty(); });
bindAutoMarkField('ting-auto-mark');
function bindTimerAutoStopField(id,onDirty){
  const field = $(id);
  if(!field)return;
  field.addEventListener('input',e=>{
    e.target.value = e.target.value.replace(/\D/g,'').slice(0,3);
    if(onDirty)onDirty();
  });
  field.addEventListener('blur',e=>{
    const n = normalizeTimerAutoStop(e.target.value);
    e.target.value = n != null ? String(n) : '';
    if(onDirty)onDirty();
  });
}
bindTimerAutoStopField('detail-timer-auto-stop',()=>setDetailDirty());
$('ting-tag-chips')?.addEventListener('click',e=>{
  if(e.target.closest('.tag-row')?._sg)return;
  if(e.target.closest('[data-topic-add]')){
    beginNewTopicInput('ting-tag-chips');
    return;
  }
  if(e.target.closest('[data-location-add]')){
    // Return to the in-progress habit with the new place already selected.
    // Preserve every other chip choice made before opening the map picker.
    if(typeof openLocationPicker === 'function'){
      openLocationPicker({
        allowTemporary:true,
        name:e.target.closest('.tag-row').querySelector('.tag-search').value.trim().slice(0,48),
        onCreated:id=>{
          const created = typeof locationById === 'function' ? locationById(id) : null;
          if(created && created.temporary && typeof addSessionTempLocationIds !== 'undefined'){
            addSessionTempLocationIds.push(id);
          }
          const wrap = 'ting-tag-chips';
          const selected = [...new Set([...selectedLocationIdsFrom(wrap),id])];
          const prefs = selectedLocationPrefsFrom(wrap);
          renderTagChips(wrap,selectedTopicsFrom(wrap),selected,null,prefs,false,selectedLocationTypesFrom(wrap));
          if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
        }
      });
    }
    return;
  }
  if(e.target.closest('[data-anywhere]')){
    toggleAnywhereChip('ting-tag-chips');
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    return;
  }
  if(e.target.closest('.location-type-chip-btn[data-location-type]')){
    toggleLocationTypeChip(e);
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    return;
  }
  if(e.target.closest('.location-chip[data-location-id]')){
    toggleLocationChip(e);
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    return;
  }
  toggleTopicChip(e);
});
$('detail-place-chips')?.addEventListener('click',e=>{
  // Bail if the user was just scrolling the tag row (prevents accidental taps)
  if(e.target.closest('.tag-row')?._sg)return;
  if(e.target.closest('[data-location-add]')){
    // Open the place picker; on save, auto-select the new place on this habit.
    if(typeof openLocationPicker === 'function'){
      openLocationPicker({
        allowTemporary:true,
        name:e.target.closest('.tag-row').querySelector('.tag-search').value.trim().slice(0,48),
        onCreated:id=>{
          const wrap = 'detail-place-chips';
          const selected = [...new Set([...selectedLocationIdsFrom(wrap),id])];
          const prefs = selectedLocationPrefsFrom(wrap);
          renderTagChips(wrap,[],selected,null,prefs,
            isLocationConditionControl($(wrap)) ? false : selectedAnywhereFrom(wrap),
            selectedLocationTypesFrom(wrap));
          if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
          setDetailDirty();
        }
      });
    }
    return;
  }
  if(e.target.closest('[data-anywhere]')){
    toggleAnywhereChip('detail-place-chips');
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    setDetailDirty();
    return;
  }
  if(e.target.closest('.location-type-chip-btn[data-location-type]')){
    toggleLocationTypeChip(e);
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    return;
  }
  if(e.target.closest('.location-chip[data-location-id]')){
    toggleLocationChip(e);
    if(typeof syncWeatherGuidanceHints==='function')syncWeatherGuidanceHints();
    return;
  }
});
$('detail-topic-chips')?.addEventListener('click',e=>{
  if(e.target.closest('.tag-row')?._sg)return;
  if(e.target.closest('[data-topic-add]')){
    beginNewTopicInput('detail-topic-chips');
    return;
  }
  toggleTopicChip(e);
});
$('detail-weekday-chips').addEventListener('click',toggleScheduleChip);
$('detail-monthday-chips').addEventListener('click',toggleScheduleChip);
$('detail-preferred-weekday-chips').addEventListener('click',toggleScheduleChip);
$('detail-preferred-monthday-chips').addEventListener('click',toggleScheduleChip);
$('detail-monthday-toggle')?.addEventListener('click',()=>{
  toggleMonthDayDisclosure($('detail-monthday-toggle'));
});
$('detail-preferred-monthday-toggle')?.addEventListener('click',()=>{
  toggleMonthDayDisclosure($('detail-preferred-monthday-toggle'));
});
$('detail-habit-options')?.addEventListener('input',e=>{
  const endpoint = e.target.closest('.time-endpoint');
  if(endpoint && endpoint.classList.contains('is-dynamic'))refreshHabitScheduleOptionEndpoint(endpoint);
  setDetailDirty();
});
$('detail-habit-options')?.addEventListener('change',e=>{
  const row = e.target.closest('.habit-option-row');
  if(e.target.matches('.habit-option-time-kind'))syncFixedStartUi();
  if(row && e.target.closest('.habit-option-location')){
    row.querySelectorAll('.time-endpoint.is-dynamic').forEach(refreshHabitScheduleOptionEndpoint);
  }
  if(row && (e.target.closest('.habit-option-location') || e.target.closest('.habit-option-weather'))){
    syncHabitScheduleOptionWeatherHints();
  }
  const endpoint = e.target.closest('.time-endpoint');
  if(endpoint){
    const combine = endpoint.querySelector('.time-combine');
    const anchor2 = endpoint.querySelector('.time-anchor2');
    const fixed2 = endpoint.querySelector('.time-fixed2');
    if(e.target === combine && cleanTimeCombine(combine.value) && anchor2 && !anchor2.value){
      anchor2.value = 'sunrise';
    }
    if(e.target === anchor2 && anchor2.value === 'fixed' && fixed2 && !fixed2.value){
      fixed2.value = minutesToTimeInput(1200);
    }
    refreshHabitScheduleOptionEndpoint(endpoint);
  }
  setDetailDirty();
});
$('detail-habit-options')?.addEventListener('click',e=>{
  if(e.target.closest('#detail-habit-option-add')){
    addBlankHabitScheduleOption();
    return;
  }
  const row = e.target.closest('.habit-option-row');
  if(!row)return;
  const timeToggle = e.target.closest('.time-mode-toggle');
  if(timeToggle){
    const endpoint = timeToggle.closest('.time-endpoint');
    if(applyEndpointTimeMode(endpoint, e)){
      refreshHabitScheduleOptionEndpoint(endpoint);
      setDetailDirty();
    }
    return;
  }
  const dayNext = e.target.closest('.time-day-next,.time-day-next2');
  if(dayNext){
    dayNext.setAttribute('aria-pressed',dayNext.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    refreshHabitScheduleOptionEndpoint(dayNext.closest('.time-endpoint'));
    setDetailDirty();
    return;
  }
  const prefBtn = e.target.closest('.habit-option-pref');
  if(prefBtn){
    const next = nextHabitScheduleOptionPref(prefBtn.dataset.pref);
    prefBtn.outerHTML = habitScheduleOptionPrefButton(next);
    setDetailDirty();
    return;
  }
  const day = e.target.closest('[data-habit-option-day]');
  if(day){
    day.classList.toggle('on');
    day.setAttribute('aria-pressed',String(day.classList.contains('on')));
    // Never leave a row with no days selected: empty in storage means all.
    if(!row.querySelector('[data-habit-option-day].on')){
      row.querySelectorAll('[data-habit-option-day]').forEach(btn=>{
        btn.classList.add('on');
        btn.setAttribute('aria-pressed','true');
      });
    }
    syncHabitScheduleOptionOverlapUi();
    setDetailDirty();
    return;
  }
  if(e.target.closest('.habit-option-remove')){
    row.remove();
    syncHabitScheduleOptionsUi();
    setDetailDirty();
  }
});
$('detail-schedule-order')?.addEventListener('change',e=>{
  if(!e.target.closest('.schedule-link-habit'))return;
  const editor = e.target.closest('.schedule-link-editor');
  const h = detailIdx != null ? load()[detailIdx] : null;
  if(!editor || !h)return;
  refreshScheduleLinkEditorRow(editor,{...h,scheduleLinks:readScheduleLinksFromDetail(h.hid)});
  setDetailDirty();
});
$('detail-schedule-order')?.addEventListener('input',e=>{
  if(!e.target.closest('.schedule-link-gap'))return;
  e.target.value = String(e.target.value || '').replace(/\D/g,'').slice(0,3);
  setDetailDirty();
});
$('detail-schedule-order')?.addEventListener('click',e=>{
  if(e.target.closest('#detail-schedule-link-add') || e.target.closest('.schedule-link-add')){
    if(typeof addBlankScheduleLinkRow === 'function')addBlankScheduleLinkRow();
    return;
  }
  const editor = e.target.closest('.schedule-link-editor');
  if(!editor)return;
  const dirBtn = e.target.closest('[data-link-direction]');
  if(dirBtn){
    editor.querySelectorAll('[data-link-direction]').forEach(btn=>btn.classList.toggle('on',btn === dirBtn));
    const h = detailIdx != null ? load()[detailIdx] : null;
    if(h)refreshScheduleLinkEditorRow(editor,{...h,scheduleLinks:readScheduleLinksFromDetail(h.hid)});
    setDetailDirty();
    return;
  }
  const adj = e.target.closest('[data-adjacency]');
  if(adj){
    editor.querySelectorAll('[data-adjacency]').forEach(btn=>btn.classList.toggle('on',btn === adj));
    setDetailDirty();
    return;
  }
  const sameDay = e.target.closest('.schedule-link-same-day');
  if(sameDay){
    sameDay.setAttribute('aria-pressed',sameDay.getAttribute('aria-pressed') === 'true' ? 'false' : 'true');
    const h = detailIdx != null ? load()[detailIdx] : null;
    if(h)refreshScheduleLinkEditorRow(editor,{...h,scheduleLinks:readScheduleLinksFromDetail(h.hid)});
    setDetailDirty();
    return;
  }
  if(e.target.closest('.schedule-link-clear')){
    editor.remove();
    // Reindex remaining editors for stable data-link-index values.
    document.querySelectorAll('#detail-schedule-link-list .schedule-link-editor').forEach((row,idx)=>{
      row.dataset.linkIndex = String(idx);
    });
    setDetailDirty();
  }
});
$('detail-time-start').addEventListener('input',()=>{setDetailDirty();syncTimeClearBtn();});
$('detail-time-kind')?.addEventListener('change',()=>{
  syncFixedStartUi();
  syncTimeClearBtn();
  setDetailDirty();
});
$('detail-time-end').addEventListener('input',()=>{setDetailDirty();syncTimeClearBtn();});
$('detail-time-clear').addEventListener('click',()=>{
  $('detail-time-kind').value = 'window';
  clearTimeEndpoint($('detail-time-start').closest('.time-endpoint'));
  clearTimeEndpoint($('detail-time-end').closest('.time-endpoint'));
  syncTimeClearBtn();
  syncFixedStartUi();
  setDetailDirty();
});
$('detail-preferred-time-start').addEventListener('input',()=>{setDetailDirty();syncTimeClearBtn();});
$('detail-preferred-time-end').addEventListener('input',()=>{setDetailDirty();syncTimeClearBtn();});
$('detail-preferred-time-clear').addEventListener('click',()=>{
  clearTimeEndpoint($('detail-preferred-time-start').closest('.time-endpoint'));
  clearTimeEndpoint($('detail-preferred-time-end').closest('.time-endpoint'));
  syncTimeClearBtn();
  setDetailDirty();
});

// Dynamic-time mode toggle, anchor select, habit picker, and offset input.
// Each endpoint (allowed start/end, preferred start/end) carries its own
// clock|relative control that swaps the fixed <input type="time"> for an
// anchor+offset picker.
document.querySelectorAll('#detail-allowed-time-row .time-endpoint, #detail-preferred-time-row .time-endpoint').forEach(endpoint => {
  const toggle = endpoint.querySelector('.time-mode-toggle');
  const anchorSel = endpoint.querySelector('.time-anchor');
  const offsetInput = endpoint.querySelector('.time-offset');
  const habitSel = endpoint.querySelector('.time-habit');
  const combineSel = endpoint.querySelector('.time-combine');
  const anchor2Sel = endpoint.querySelector('.time-anchor2');
  const offset2Input = endpoint.querySelector('.time-offset2');
  const habit2Sel = endpoint.querySelector('.time-habit2');
  const fixed2Input = endpoint.querySelector('.time-fixed2');
  const dayBtn = endpoint.querySelector('.time-day-next');
  const day2Btn = endpoint.querySelector('.time-day-next2');
  if(toggle)toggle.addEventListener('click',e=>{
    if(!applyEndpointTimeMode(endpoint, e))return;
    setDetailDirty();
    syncTimeClearBtn();
  });
  const onDynChange = ()=>{ setDetailDirty(); syncTimeClearBtn(); refreshTimeResolvedFor(endpoint); };
  if(anchorSel)anchorSel.addEventListener('change', onDynChange);
  if(offsetInput)offsetInput.addEventListener('input',()=>{ setDetailDirty(); refreshTimeResolvedFor(endpoint); });
  if(habitSel)habitSel.addEventListener('change', onDynChange);
  if(combineSel)combineSel.addEventListener('change',()=>{
    const expr2 = endpoint.querySelector('.time-expr2');
    if(expr2)expr2.hidden = !cleanTimeCombine(combineSel.value);
    // Default second anchor to sunrise when first enabling combine.
    if(cleanTimeCombine(combineSel.value) && anchor2Sel && !anchor2Sel.value)anchor2Sel.value = 'sunrise';
    onDynChange();
  });
  if(anchor2Sel)anchor2Sel.addEventListener('change',()=>{
    if(anchor2Sel.value === 'fixed' && fixed2Input && !fixed2Input.value){
      fixed2Input.value = minutesToTimeInput(1200);
    }
    onDynChange();
  });
  if(offset2Input)offset2Input.addEventListener('input',()=>{ setDetailDirty(); refreshTimeResolvedFor(endpoint); });
  if(habit2Sel)habit2Sel.addEventListener('change', onDynChange);
  if(fixed2Input)fixed2Input.addEventListener('input',()=>{ setDetailDirty(); refreshTimeResolvedFor(endpoint); });
  if(dayBtn)dayBtn.addEventListener('click',()=>{
    const on = dayBtn.getAttribute('aria-pressed') === 'true';
    dayBtn.setAttribute('aria-pressed', on ? 'false' : 'true');
    onDynChange();
  });
  if(day2Btn)day2Btn.addEventListener('click',()=>{
    const on = day2Btn.getAttribute('aria-pressed') === 'true';
    day2Btn.setAttribute('aria-pressed', on ? 'false' : 'true');
    onDynChange();
  });
});

// HYBRID: apply a clock|relative click to one endpoint. Returns false when
// the click named the mode already in use (so a labeled seg is a no-op).
function applyEndpointTimeMode(endpoint, e){
  if(!endpoint)return false;
  const currently = endpoint.classList.contains('is-dynamic');
  const wantDynamic = typeof timeModeClickWantsDynamic === 'function'
    ? timeModeClickWantsDynamic(e, currently) : !currently;
  if(wantDynamic === currently)return false;
  endpoint.classList.toggle('is-dynamic', wantDynamic);
  if(wantDynamic){
    const anchor = endpoint.querySelector('.time-anchor');
    if(anchor && !anchor.value)anchor.value = 'fajr';
  }
  syncTimeModeVisibility(endpoint);
  return true;
}

// RENDER: show fixed input vs anchor picker to match .is-dynamic class.
function syncTimeModeVisibility(endpoint){
  if(!endpoint)return;
  const dyn = endpoint.classList.contains('is-dynamic');
  const fixed = endpoint.querySelector('.time-fixed');
  const dynWrap = endpoint.querySelector('.time-dynamic');
  if(fixed)fixed.hidden = dyn;
  if(dynWrap)dynWrap.hidden = !dyn;
  if(typeof syncTimeModeWord === 'function')syncTimeModeWord(endpoint);
  refreshTimeResolvedFor(endpoint);
}

// RENDER: clear one endpoint back to empty (fixed mode, no value).
function clearTimeEndpoint(endpoint){
  if(!endpoint)return;
  endpoint.classList.remove('is-dynamic');
  const fixed = endpoint.querySelector('.time-fixed');
  if(fixed)fixed.value = '';
  const sel = endpoint.querySelector('.time-anchor');
  if(sel)sel.value = '';
  const off = endpoint.querySelector('.time-offset');
  if(off){
    off.value = '';
    const btn = off.nextElementSibling;
    if(btn && btn.classList.contains('time-offset-sign-btn')){
      btn.dataset.sign = '+';
      btn.textContent = timeOffsetSignWord('+');
      btn.setAttribute('aria-label','minutes after');
    }
  }
  const habitSel = endpoint.querySelector('.time-habit');
  if(habitSel)habitSel.value = '';
  const habitWrap = endpoint.querySelector('.time-habit-wrap');
  if(habitWrap)habitWrap.hidden = true;
  const combine = endpoint.querySelector('.time-combine');
  if(combine)combine.value = '';
  const expr2 = endpoint.querySelector('.time-expr2');
  if(expr2)expr2.hidden = true;
  const fixed2 = endpoint.querySelector('.time-fixed2');
  if(fixed2){
    fixed2.value = '';
    fixed2.hidden = true;
  }
  const dayBtn = endpoint.querySelector('.time-day-next');
  if(dayBtn)dayBtn.setAttribute('aria-pressed','false');
  const day2Btn = endpoint.querySelector('.time-day-next2');
  if(day2Btn)day2Btn.setAttribute('aria-pressed','false');
  const advanced = endpoint.querySelector('.time-advanced');
  if(advanced)advanced.open = false;
  syncTimeModeVisibility(endpoint);
}

// RENDER: refresh the live preview on one endpoint. Merges lastLog/logs/hid
// from the saved habit so habit-anchor "consumed" previews stay accurate
// while the form is mid-edit. Also syncs habit-picker / +1d / second-expr
// visibility from the live form state.
function refreshTimeResolvedFor(endpoint){
  if(!endpoint || !endpoint.classList.contains('is-dynamic'))return;
  const field = endpoint.dataset.field;
  if(!field)return;
  const h = currentDetailTune();
  if(detailIdx != null){
    const loaded = load()[detailIdx];
    if(loaded){
      h.hid = loaded.hid;
      h.lastLog = loaded.lastLog;
      h.logs = loaded.logs;
    }
  }
  syncExprControls(endpoint, field, h, '');
  const combine = cleanTimeCombine(h[field + 'Combine']);
  const expr2 = endpoint.querySelector('.time-expr2');
  if(expr2)expr2.hidden = !combine;
  if(combine)syncExprControls(endpoint, field, h, '2');
  updateTimeResolved(endpoint, field, h);
}
$('detail-due-date').addEventListener('input',()=>{
  if(!$('detail-due-date').value && $('detail-due-time'))$('detail-due-time').value = '';
  syncDetailDueUi();
  setDetailDirty();
});
$('detail-due-time')?.addEventListener('input',()=>{syncDetailDueUi();setDetailDirty();});
$('detail-schedule-view-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-schedule-view]');
  if(!opt)return;
  setScheduleView(opt.dataset.scheduleView);
});
$('detail-habit-message').addEventListener('input',()=>setDetailDirty());
$('detail-weather-profile')?.addEventListener('change',()=>{setDetailDirty();if(typeof syncWeatherHabitLocationUi==='function')syncWeatherHabitLocationUi();});
$('detail-weather-location')?.addEventListener('change',()=>setDetailDirty());
$('detail-app-add')?.addEventListener('click',()=>{
  toggleDetailAppPicker();
  $('detail-app-add')?.setAttribute('aria-expanded',String(!$('detail-app-picker')?.hidden));
});
$('detail-app-picker')?.addEventListener('click',e=>{
  const preset = e.target.closest('[data-app-preset]');
  if(preset){ addDetailAppPreset(preset.dataset.appPreset); return; }
  if(e.target.closest('[data-app-custom]'))showDetailCustomAppEditor();
});
$('detail-custom-app-confirm')?.addEventListener('click',addCustomDetailApp);
$('detail-custom-app-cancel')?.addEventListener('click',closeDetailAppPicker);
$('detail-custom-app-url')?.addEventListener('input',autoNameCustomApp);
$('detail-custom-app-name')?.addEventListener('input',e=>{
  // A name typed by hand outranks every auto-fill.
  delete e.target.dataset.autoName;
});
$('detail-custom-app-url')?.addEventListener('keydown',e=>{
  if(e.key === 'Enter'){
    e.preventDefault();
    addCustomDetailApp();
  }
});
$('detail-link-add')?.addEventListener('click',addDetailLinkRow);
$('detail-link-list')?.addEventListener('input',()=>{
  setDetailDirty();
  syncDetailLinkUi();
});
$('detail-link-list')?.addEventListener('change',()=>{
  setDetailDirty();
  syncDetailLinkUi();
});
$('detail-link-list')?.addEventListener('click',e=>{
  const remove = e.target.closest('[data-link-remove]');
  if(remove){ removeDetailLinkRow(Number(remove.dataset.linkRemove)); return; }
  const promote = e.target.closest('[data-link-promote]');
  if(promote)promoteDetailLinkRow(Number(promote.dataset.linkPromote));
});
$('detail-link-actions')?.addEventListener('click',e=>{
  const btn = e.target.closest('[data-link-open]');
  if(!btn)return;
  openDetailLink(Number(btn.dataset.linkOpen));
});
$('detail-type-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-detail-type]');
  if(!opt)return;
  if(opt.dataset.detailType === 'task'){
    setDetailTypeUi('task');
  }else{
    const mode = document.querySelector('#detail-mode-seg .seg-opt.on')?.dataset.mode || 'build';
    setDetailTypeUi(modeToType(mode));
  }
  setDetailDirty();
});
$('detail-mode-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-mode]');
  if(!opt)return;
  const type = modeToType(opt.dataset.mode);
  // Turning a habit into a limit usually means having less of it, so it starts
  // off the agenda. The switch under the limit puts it back.
  if(type === 'reduce' && detailTuneType() !== 'reduce')$('detail-limit-planned').setAttribute('aria-pressed','false');
  setDetailTypeUi(type);
  setDetailDirty();
});
$('detail-pinned').addEventListener('click',function(){
  const pressed = this.getAttribute('aria-pressed') === 'true';
  this.setAttribute('aria-pressed',String(!pressed));
  setDetailDirty();
});
$('detail-limit-planned').addEventListener('click',function(){
  this.setAttribute('aria-pressed',String(this.getAttribute('aria-pressed') !== 'true'));
  setDetailDirty();
});
$('detail-tap-session').addEventListener('click',function(){
  this.setAttribute('aria-pressed',String(this.getAttribute('aria-pressed') !== 'true'));
  setDetailDirty();
});
$('detail-duration').addEventListener('input',()=>setDetailDirty());
$('detail-early-window').addEventListener('input',()=>setDetailDirty());
$('detail-delay-allowance').addEventListener('input',()=>setDetailDirty());
$('detail-priority-seg').addEventListener('click',e=>{
  const opt = e.target.closest('[data-priority]');
  if(!opt)return;
  setDetailPriorityUi(opt.dataset.priority);
  setDetailDirty();
});
document.addEventListener('click',e=>{
  document.querySelectorAll('.info-tooltip:not([hidden])').forEach(tip=>{
    if(e.target.closest(`[data-tip="${tip.id}"]`))return;
    tip.hidden = true;
  });
},true);
document.addEventListener('click',e=>{
  const btn = e.target.closest('[data-tip]');
  if(!btn)return;
  e.preventDefault();
  e.stopPropagation();
  const tip = $(btn.dataset.tip);
  if(tip)tip.toggleAttribute('hidden');
});
document.addEventListener('click',e=>{
  if(e.target.closest('.time-set-city')){
    openHomeCitySettings();
    return;
  }
  const btn = e.target.closest('.time-offset-sign-btn');
  if(!btn)return;
  const input = btn.previousElementSibling;
  if(!input || !input.classList.contains('mini-time-input'))return;
  const neg = btn.dataset.sign !== '-';
  btn.dataset.sign = neg ? '-' : '+';
  btn.textContent = timeOffsetSignWord(btn.dataset.sign);
  btn.setAttribute('aria-label', (neg ? 'minutes before' : 'minutes after'));
  // Update preview for detail view endpoints directly (avoids relying on
  // synthetic input events on number inputs which are unreliable on some
  // mobile browsers).
  const endpoint = input.closest('.time-endpoint');
  if(endpoint && typeof refreshTimeResolvedFor === 'function'){
    setDetailDirty();
    if(endpoint.closest('.habit-option-row') && typeof refreshHabitScheduleOptionEndpoint === 'function'){
      refreshHabitScheduleOptionEndpoint(endpoint);
    }else if(endpoint.closest('#detail-appointment-editor') && typeof refreshAppointmentTimeEndpoint === 'function'){
      refreshAppointmentTimeEndpoint(endpoint);
    }else{
      refreshTimeResolvedFor(endpoint);
    }
  }
  // For blocked times, trigger change so the delegated handler saves.
  input.dispatchEvent(new Event('change', {bubbles:true}));
});
$('detail-days').addEventListener('input',()=>setDetailDirty());
$('detail-days').addEventListener('blur',()=>setDetailDirty());

// WIRE: attach emoji/mark character limit handler
function bindMarkLimit(id){
  $(id).addEventListener('input',e=>{
    const limited = cleanMark(e.target.value);
    if(e.target.value !== limited)e.target.value = limited;
  });
}

bindMarkLimit('ting-emoji');
bindMarkLimit('detail-emoji');
$('detail-emoji').addEventListener('input',()=>setDetailDirty());

window.addEventListener('scroll',updateHeaderOnScroll,{passive:true});
let pullRefreshStart = null, pullRefreshReady = false, pullRefreshPromise = null;
let pullRefreshAnimation = null, pullRefreshSpin = null, pullRefreshSpinLead = null;
const pullRefreshMotion = {offset:0,angle:0,targetOffset:0,targetAngle:0,velocity:0,angleVelocity:0,frame:0,time:0};
const PULL_REFRESH_THRESHOLD = 220;
const PULL_REFRESH_SLOP = 36;
// Keep scrolling native. Move only the list beyond an edge, then ease it
// back once. WebViews can omit edge feedback even with overscroll enabled.
(function bindHomeRebound(){
  const list=$('list'),pane=list.closest('.pane-list');
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let host,drag,animation,top,time,speed,impact,offset=0;
  function rebound(kick){
    const frames=[{translate:`0 ${offset}px`}];
    if(!offset && kick){
      frames[0].easing='cubic-bezier(.15,.6,.35,1)';
      frames.push({translate:`0 ${kick}px`,offset:.24});
    }
    frames.at(-1).easing='cubic-bezier(.2,.75,.25,1)';
    frames.push({translate:'0 0'});
    animation?.cancel();
    animation=list.animate(frames,{duration:offset ? 310 : 400});
    list.style.removeProperty('translate');
    offset=0;
  }
  function onScroll(){
    if(!host || document.documentElement.classList.contains('native-ios') || document.body.classList.contains('native-ios'))return;
    const now=performance.now(),dt=now-time,delta=host.scrollTop-top;
    if(!delta)return;
    if(!drag && dt>200){host=null;return;}
    top=host.scrollTop;time=now;
    const edge=delta<0 ? top<=1 : top>=host.scrollHeight-host.clientHeight-1;
    const incoming=dt<80 && delta*speed>0 ? Math.abs(speed) : 0;
    speed=delta/Math.max(12,dt);
    impact=0;
    if(!edge){
      animation?.cancel();
      if(offset){list.style.removeProperty('translate');offset=0;}
      return;
    }
    // The last scroll sample is clipped at the boundary. Use the previous
    // sample too, so a fast flick still has a visible, bounded rebound.
    const velocity=Math.max(incoming,Math.abs(speed));
    if(velocity<.12 || reduced.matches)return;
    impact=-Math.sign(delta)*Math.min(delta<0 ? 23 : 30,7+velocity*12);
    if(!drag){rebound(impact);host=null;}
  }
  function end(){
    if(!drag)return;
    drag=null;
    if(offset || impact && performance.now()-time<120)rebound(impact);
    if(impact)host=null;
    impact=0;
  }
  window.addEventListener('scroll',onScroll,{passive:true});
  pane.addEventListener('scroll',onScroll,{passive:true});
  document.addEventListener('touchstart',e=>{
    end();host=null;
    if(reduced.matches || document.documentElement.classList.contains('native-ios') || document.body.classList.contains('native-ios')
      || e.touches.length!==1 || !pane.contains(e.target)
      || document.querySelector('.sheet-wrap.open'))return;
    host=document.body.dataset.paneCount==='1' ? document.scrollingElement : pane;
    top=host.scrollTop;time=performance.now();speed=impact=0;
    const {clientX:x,clientY:y}=e.touches[0];
    drag={x,y,last:y,distance:0,row:e.target.closest('.swipe-row')};
  },{passive:true});
  document.addEventListener('touchmove',e=>{
    if(!drag)return;
    const {clientX:x,clientY:y}=e.touches[0];
    if(e.touches.length!==1 || Math.abs(x-drag.x)>Math.max(16,Math.abs(y-drag.y))
      || ['swipe','scrub','reorder'].includes(cardGestureOwner(drag.row))
      || document.querySelector('.sheet-wrap.open')){
      end();host=null;return;
    }
    const dy=y-drag.last;
    drag.last=y;
    const distance=drag.distance+dy;
    const atEdge=distance>0 ? host.scrollTop<=1 : host.scrollTop>=host.scrollHeight-host.clientHeight-1;
    drag.distance=atEdge ? distance : 0;
    if(!drag.distance && !offset)return;
    animation?.cancel();
    const limit=distance>0 ? 42 : 58;
    offset=Math.sign(distance)*limit*(1-Math.exp(-Math.abs(drag.distance)/150));
    list.style.translate=`0 ${offset}px`;
  },{passive:true});
  document.addEventListener('touchend',end,{passive:true});
  document.addEventListener('touchcancel',()=>{end();host=null;},{passive:true});
})();

const pullRefreshStatus = document.createElement('div');
pullRefreshStatus.className = 'pull-refresh-status';pullRefreshStatus.hidden = true;
pullRefreshStatus.setAttribute('role','status');
pullRefreshStatus.setAttribute('aria-live','polite');
pullRefreshStatus.innerHTML = '<span class="pull-refresh-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6.1 7a7 7 0 0 1 11.6-1L20 9M4 15l2.3 3A7 7 0 0 0 17.9 17"/></svg></span><span class="sr-only">Pull to refresh</span>';
const pullRefreshLabel = pullRefreshStatus.querySelector('.sr-only');
const pullRefreshIcon = pullRefreshStatus.querySelector('.pull-refresh-icon');
document.body.append(pullRefreshStatus);
function paintPullRefresh(offset, angle){
  pullRefreshStatus.style.transform = `translate3d(-50%,${offset - 52}px,0)`;
  pullRefreshStatus.style.opacity = String(Math.min(1,Math.max(0,offset / 20)));
  pullRefreshIcon.style.transform = `rotate3d(0,0,1,${angle}deg)`;
}
function stopPullRefreshMotion(){
  cancelAnimationFrame(pullRefreshMotion.frame);
  pullRefreshMotion.frame = 0;pullRefreshMotion.time = 0;
  if(pullRefreshAnimation){
    // Only an interrupted return needs a style read. Drag frames never read
    // layout or computed styles after writing to the indicator.
    pullRefreshMotion.offset = new DOMMatrixReadOnly(getComputedStyle(pullRefreshStatus).transform).m42 + 52;
    pullRefreshAnimation.cancel();pullRefreshAnimation=null;
  }
}
function stepPullRefresh(time){
  const motion = pullRefreshMotion;
  // Consecutive frame callbacks can share a timestamp during a viewport
  // change. Keep the spring moving and never integrate backwards.
  const dt = Math.min(.05,Math.max(1,motion.time ? time-motion.time : 8)/1000);
  motion.time = time;
  // Exact critically damped integration keeps velocity continuous even when
  // Android delivers touch samples in bursts. No per-frame easing jumps.
  const frequency=100,decay=Math.exp(-frequency*dt);
  for(const [position,target,velocity] of [['offset','targetOffset','velocity'],['angle','targetAngle','angleVelocity']]){
    const delta=motion[position]-motion[target],c=motion[velocity]+frequency*delta;
    motion[position]=motion[target]+(delta+c*dt)*decay;
    motion[velocity]=(motion[velocity]-frequency*c*dt)*decay;
  }
  paintPullRefresh(motion.offset,motion.angle);
  if(Math.abs(motion.targetOffset-motion.offset)>.05 || Math.abs(motion.targetAngle-motion.angle)>.1){
    motion.frame = requestAnimationFrame(stepPullRefresh);
  }else{motion.frame=0;motion.time=0;motion.velocity=0;motion.angleVelocity=0;}
}
function setPullRefreshVisual(offset, angle){
  if(pullRefreshAnimation)stopPullRefreshMotion();
  pullRefreshStatus.hidden = false;
  pullRefreshMotion.targetOffset = offset;pullRefreshMotion.targetAngle = angle;
  if(!pullRefreshMotion.frame)pullRefreshMotion.frame=requestAnimationFrame(stepPullRefresh);
}
async function settlePullRefresh(hide = false){
  stopPullRefreshMotion();
  const motion = pullRefreshMotion,target = hide ? 0 : 62;
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const duration = reduced ? 0 : 500,frames = [];
  // A damped spring starts at the rendered position and finger velocity.
  // Keyframes run on the compositor, including while refresh rebuilds Home.
  const displacement=motion.offset-target,decay=12,frequency=18;
  const velocity=Math.max(-500,Math.min(500,motion.velocity));
  for(let i=0;i<=40;i++){
    const t=i/40*.5;
    const offset=i===40 ? target : target+Math.exp(-decay*t)*(displacement*Math.cos(frequency*t)
      +(velocity+decay*displacement)/frequency*Math.sin(frequency*t));
    frames.push({transform:`translate3d(-50%,${offset-52}px,0)`,opacity:String(Math.min(1,Math.max(0,offset/20)))});
  }
  motion.offset=target;motion.targetOffset=target;motion.velocity=0;
  paintPullRefresh(target,motion.angle);
  const animation = pullRefreshStatus.animate(frames,{duration,easing:'linear'});
  pullRefreshAnimation = animation;
  try{await animation.finished;}catch{} // A new pull can interrupt the return spring.
  if(pullRefreshAnimation !== animation)return;
  pullRefreshAnimation = null;
  if(hide)pullRefreshStatus.hidden = true;
}
function startPullRefreshSpin(){
  if(pullRefreshSpin)pullRefreshSpin.cancel();
  if(pullRefreshSpinLead)pullRefreshSpinLead.cancel();
  const angle=pullRefreshMotion.angle;
  const duration=window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 1800 : 900;
  const speed=360000/duration,initial=Math.max(0,Math.min(1000,pullRefreshMotion.angleVelocity));
  const leadAngle=t=>angle+speed*t+(initial-speed)*.03*(1-Math.exp(-t/.03));
  const frames=Array.from({length:13},(_,i)=>({transform:`rotate3d(0,0,1,${leadAngle(i/100)}deg)`}));
  // Both animations are scheduled together, so this velocity handoff does
  // not depend on a main-thread callback between the lead-in and the loop.
  pullRefreshSpinLead=pullRefreshIcon.animate(frames,{duration:120,easing:'linear'});
  const start=leadAngle(.12);
  pullRefreshSpin=pullRefreshIcon.animate([
    {transform:`rotate3d(0,0,1,${start}deg)`},
    {transform:`rotate3d(0,0,1,${start+360}deg)`}
  ],{delay:120,duration,iterations:Infinity,easing:'linear'});
}
function cancelPullRefresh(){
  const wasPulling = pullRefreshStart?.pulling;
  pullRefreshStart = null;pullRefreshReady = false;
  pullRefreshStatus.classList.remove('is-armed');
  if(wasPulling && !pullRefreshPromise)void settlePullRefresh(true);
}
async function refreshHomeAgenda(){
  if(pullRefreshPromise)return pullRefreshPromise;
  const scroll={x:window.scrollX,y:window.scrollY};
  const buttons=[...document.querySelectorAll('[data-refresh-agenda]')];
  buttons.forEach(button=>{button.disabled=true;button.setAttribute('aria-busy','true');});
  if(pullRefreshStatus.hidden){
    stopPullRefreshMotion();pullRefreshMotion.offset=0;pullRefreshMotion.angle=0;
    paintPullRefresh(0,0);pullRefreshStatus.hidden=false;
  }
  pullRefreshLabel.textContent = 'Refreshing…';
  pullRefreshStatus.classList.remove('is-armed');
  pullRefreshStatus.classList.add('is-refreshing');
  startPullRefreshSpin();
  const entrance = settlePullRefresh();
  pullRefreshPromise = (async()=>{
    // Commit the compositor animations before calendar/weather preparation
    // can occupy the main thread.
    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
    const work = [];
    if(typeof refreshDeviceCalendars === 'function' && window.TingsNative?.isNative)work.push(Promise.resolve().then(()=>refreshDeviceCalendars()));
    if(typeof refreshWeatherForecast === 'function')work.push(Promise.resolve().then(()=>refreshWeatherForecast({force:true})));
    const results = await Promise.allSettled([...work,entrance]);
    // Manual refresh must bypass compatible cached plans and wait until the
    // newly resolved agenda has actually been published to Home.
    if(typeof bumpPlannerDataRevision === 'function')bumpPlannerDataRevision();
    if(typeof refreshOpenViews === 'function')refreshOpenViews({__forceReplan:true,__skipFreshnessGate:true});
    if(typeof waitForHomeAgendaRender === 'function')await waitForHomeAgendaRender();
    if(window.TingsNative?.isNative && typeof reconcileNativeReminders === 'function')await reconcileNativeReminders();
    if(window.TingsNative?.isNative && typeof reconcileNativeQuiet === 'function')await reconcileNativeQuiet();
    if(typeof queueNativeBackgroundSnapshot === 'function')queueNativeBackgroundSnapshot();
    requestAnimationFrame(()=>window.scrollTo({left:scroll.x,top:scroll.y,behavior:'instant'}));
    const weatherError=typeof weatherCacheRead==='function' && weatherCacheRead().lastError;
    if(results.some(result=>result.status === 'rejected' || result.value?.error) || weatherError)showToast('Couldn’t refresh. Cached content was kept.',5000);
  })();
  try{return await pullRefreshPromise;}catch(error){
    showToast('Couldn’t finish refreshing. Cached content was kept.',5000);
  }finally{
    await settlePullRefresh(true);
    if(pullRefreshSpin){pullRefreshSpin.cancel();pullRefreshSpin=null;}
    if(pullRefreshSpinLead){pullRefreshSpinLead.cancel();pullRefreshSpinLead=null;}
    pullRefreshStatus.classList.remove('is-refreshing');pullRefreshReady=false;pullRefreshPromise = null;
    buttons.forEach(button=>{button.disabled=false;button.removeAttribute('aria-busy');});
  }
}
document.querySelectorAll('[data-refresh-agenda]').forEach(button=>button.addEventListener('click',()=>void refreshHomeAgenda()));
document.addEventListener('touchstart',e=>{
  if(pullRefreshStart)cancelPullRefresh();
  const target = e.target instanceof Element ? e.target : null;
  const pane = target?.closest('.pane-list');
  // Track vertical card drags too; their horizontal swipes, dials and reorder
  // keep ownership. Form controls and open sheets never start a refresh.
  pullRefreshStart = !pullRefreshPromise && e.touches.length === 1 && pane && window.scrollY<=1 && pane.scrollTop<=1 && !document.querySelector('.sheet-wrap.open')
    && !target.closest('button,input,select,textarea,a,[contenteditable],.swipe-actions,.breakable-progress,.agenda-drag-handle,.free-day-track')
    ? {x:e.touches[0].clientX,y:e.touches[0].clientY,id:e.touches[0].identifier,pane,row:target.closest('.swipe-row'),pulling:false} : null;
  pullRefreshReady = false;
},{passive:true});
document.addEventListener('touchmove',e=>{
  const start = pullRefreshStart;
  if(!start)return;
  const owner = typeof cardGestureOwner === 'function' ? cardGestureOwner(start.row) : null;
  if(e.touches.length!==1 || e.touches[0].identifier!==start.id || document.querySelector('.sheet-wrap.open')
    || ['swipe','scrub','reorder'].includes(owner)){cancelPullRefresh();return;}
  const touch=e.touches[0],dy=touch.clientY-start.y,dx=Math.abs(touch.clientX-start.x);
  if(dy < -10 || dx > Math.max(16,Math.abs(dy)*.65)){cancelPullRefresh();return;}
  // Reaching the top during a scroll never converts it into a refresh.
  if(window.scrollY>1 || start.pane.scrollTop>1){cancelPullRefresh();return;}
  // Observe the native overscroll, including non-cancelable moves after
  // the browser takes over scrolling. Small pulls need no extra indicator.
  if(dy<=PULL_REFRESH_SLOP && !start.pulling)return;
  start.pulling = true;
  if(owner === 'hold' && typeof cancelAgendaLongPress === 'function')cancelAgendaLongPress({silent:true});
  const distance = Math.max(0,dy);
  const ready=distance >= PULL_REFRESH_THRESHOLD-(pullRefreshReady ? 20 : 0);
  if(ready!==pullRefreshReady){
    pullRefreshReady=ready;
    pullRefreshStatus.classList.toggle('is-armed',ready);
    if(ready && !start.ticked){
      start.ticked=true;
      navigator.vibrate?.(10);
    }
  }
  // One continuous resistance curve: no speed change at the trigger point.
  const offset=116*(1-Math.exp(-Math.max(0,distance-PULL_REFRESH_SLOP)/145));
  setPullRefreshVisual(offset,offset*3.6);
  const label=pullRefreshReady ? 'Release to refresh' : 'Pull to refresh';
  if(pullRefreshLabel.textContent!==label)pullRefreshLabel.textContent=label;
},{passive:true});
document.addEventListener('touchend',()=>{
  if(pullRefreshStart?.pulling && pullRefreshReady){
    pullRefreshStart=null;pullRefreshReady=false;void refreshHomeAgenda();
  }else cancelPullRefresh();
},{passive:true});
document.addEventListener('touchcancel',cancelPullRefresh,{passive:true});
window.addEventListener('pageshow',closeAllSwipes);

if(window.visualViewport){
  window.visualViewport.addEventListener('resize',scheduleKeyboardLayout);
  window.visualViewport.addEventListener('scroll',scheduleKeyboardLayout);
}
// Native WebViews may resize the layout viewport rather than overlay it.
window.addEventListener('resize',scheduleKeyboardLayout,{passive:true});
// Focus can move while the same keyboard remains open; only viewport events
// change its geometry. Wait for detail chrome to settle before checking cover.
document.addEventListener('focusin',()=>scheduleKeyboardLayout(false));
document.addEventListener('focusout',()=>scheduleKeyboardLayout(false));

// Validate the open detail editor and apply its values onto a record.
// Shared by the save button and the batch draft editor ("save to batch").
// Returns true when the record is ready to persist; false means a problem
// was already surfaced (toast, validity report, or inline hint). The record
// is mutated in place; nothing here touches storage.
function applyDetailTuneToRecord(h,data){
  if(typeof validateHabitScheduleOptionModes === 'function'
    && !validateHabitScheduleOptionModes())return false;
  if(!validateFixedStartTimes())return false;
  const current = currentDetailTune();
  if(!syncDetailConditionHint())return false;
  if(!current.name){$('detail-habit-message').focus();return false;}
  h.scheduleLinks = normalizeScheduleLinks(current.scheduleLinks,h.hid);
  if(typeof validateScheduleLinkGraph === 'function'){
    const linkValidation = validateScheduleLinkGraph(data);
    if(!linkValidation.ok){
      showToast(linkValidation.message);
      return false;
    }
  }
  h.name = current.name.slice(0,60);
  h.type = current.type;
  h.repeatMode = normalizeRepeatMode(current.repeatMode,current.type);
  h.trackOnly = Boolean(current.trackOnly);
  h.conditionTrigger = opportunityTrigger(current);
  h.conditionRadiusM = opportunityRadius(current);
  h.emoji = current.emoji;
  h.emojiBgColor = normalizeEmojiBgColor(current.emojiBgColor);
  h.pinned = current.pinned;
  h.showOnSharedDisplay = current.showOnSharedDisplay !== false;
  h.allowSharedDisplayCompletion = current.allowSharedDisplayCompletion !== false;
  h.links = normalizeLinks(current.links);
  h.topics = normalizeTopics(current.topics);
  h.scheduleOptions = normalizeHabitScheduleOptions(current.scheduleOptions,sortSettings.locations);
  const prevLocIds = Array.isArray(h.locationIds) ? h.locationIds.slice() : [];
  h.locationIds = normalizeLocationIds(current.locationIds,sortSettings.locations);
  h.locationTypes = typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(current.locationTypes) : [];
  h.anywhereAllowed = Boolean(current.anywhereAllowed);
  const prefIds = habitPrefLocationIds(h,sortSettings.locations);
  h.locationPrefs = normalizeLocationPrefs(current.locationPrefs,prefIds,current.preferredLocationId);
  h.preferredLocationId = primaryPreferredLocationId(h.locationPrefs,prefIds);
  const droppedLocIds = prevLocIds.filter(id=>!h.locationIds.includes(id));
  if(droppedLocIds.length && typeof cleanupUnusedTemporaryLocations === 'function'){
    setTimeout(()=>cleanupUnusedTemporaryLocations(load(),{onlyIds:droppedLocIds,quiet:true}),0);
  }
  h.weatherProfileMode = normalizeWeatherProfileMode(current.weatherProfileMode,current.weatherProfileId);
  h.weatherProfileId = h.weatherProfileMode === 'profile' ? cleanWeatherProfileId(current.weatherProfileId) || null : null;
  h.weatherLocationId = h.weatherProfileMode === 'profile'
    ? (typeof cleanLocationId === 'function' ? cleanLocationId(current.weatherLocationId) : '') || null
    : null;
  h.showWeather = Boolean(current.showWeather);
  h.showWeatherAtLocation = Boolean(current.showWeatherAtLocation);
  h.allowedWeekdays = normalizeAllowedWeekdays(current.allowedWeekdays);
  h.allowedMonthDays = normalizeAllowedMonthDays(current.allowedMonthDays);
  h.allowedOrdinalWeekdays = normalizeOrdinalWeekdays(current.allowedOrdinalWeekdays);
  h.preferredWeekdays = normalizeAllowedWeekdays(current.preferredWeekdays);
  h.preferredMonthDays = normalizeAllowedMonthDays(current.preferredMonthDays);
  h.preferredOrdinalWeekdays = normalizeOrdinalWeekdays(current.preferredOrdinalWeekdays);
  // Anchors override fixed minutes per-endpoint. Only wipe an incomplete
  // FIXED pair when neither endpoint is anchored — otherwise a mixed window
  // (e.g. start=sunrise, end=12pm) would lose its fixed end on save.
  const startAnchored = Boolean(cleanAnchor(current.allowedTimeStartAnchor));
  const endAnchored = Boolean(cleanAnchor(current.allowedTimeEndAnchor));
  h.allowedTimeStart = current.allowedTimeStart;
  h.allowedTimeEnd = current.allowedTimeEnd;
  h.allowedTimeFixedStart = current.allowedTimeFixedStart === true;
  if(!h.allowedTimeFixedStart && !startAnchored && !endAnchored && (h.allowedTimeStart === null || h.allowedTimeEnd === null)){
    h.allowedTimeStart = null;
    h.allowedTimeEnd = null;
  }
  const prefStartAnchored = Boolean(cleanAnchor(current.preferredTimeStartAnchor));
  const prefEndAnchored = Boolean(cleanAnchor(current.preferredTimeEndAnchor));
  h.preferredTimeStart = current.preferredTimeStart;
  h.preferredTimeEnd = current.preferredTimeEnd;
  if(!prefStartAnchored && !prefEndAnchored && (h.preferredTimeStart === null || h.preferredTimeEnd === null)){
    h.preferredTimeStart = null;
    h.preferredTimeEnd = null;
  }
  h.allowedTimeStartAnchor = cleanAnchor(current.allowedTimeStartAnchor);
  h.allowedTimeStartOffsetMin = normalizePrayerOffset(current.allowedTimeStartOffsetMin);
  h.allowedTimeEndAnchor = cleanAnchor(current.allowedTimeEndAnchor);
  h.allowedTimeEndOffsetMin = normalizePrayerOffset(current.allowedTimeEndOffsetMin);
  h.preferredTimeStartAnchor = cleanAnchor(current.preferredTimeStartAnchor);
  h.preferredTimeStartOffsetMin = normalizePrayerOffset(current.preferredTimeStartOffsetMin);
  h.preferredTimeEndAnchor = cleanAnchor(current.preferredTimeEndAnchor);
  h.preferredTimeEndOffsetMin = normalizePrayerOffset(current.preferredTimeEndOffsetMin);
  // Habit-id refs only stick when the matching endpoint is in 'habit' mode.
  h.allowedTimeStartAnchorHabitId = h.allowedTimeStartAnchor === 'habit' ? (cleanHabitId(current.allowedTimeStartAnchorHabitId) || null) : null;
  h.allowedTimeEndAnchorHabitId = h.allowedTimeEndAnchor === 'habit' ? (cleanHabitId(current.allowedTimeEndAnchorHabitId) || null) : null;
  h.preferredTimeStartAnchorHabitId = h.preferredTimeStartAnchor === 'habit' ? (cleanHabitId(current.preferredTimeStartAnchorHabitId) || null) : null;
  h.preferredTimeEndAnchorHabitId = h.preferredTimeEndAnchor === 'habit' ? (cleanHabitId(current.preferredTimeEndAnchorHabitId) || null) : null;
  // Later/earlier-of + +1d day shift fields (+ optional fixed secondary clock).
  for(const f of ['allowedTimeStart','allowedTimeEnd','preferredTimeStart','preferredTimeEnd']){
    const combine = cleanTimeCombine(current[f + 'Combine']);
    const anchor2 = combine ? cleanAnchor(current[f + 'Anchor2']) : null;
    h[f + 'Combine'] = combine && anchor2 ? combine : null;
    h[f + 'Anchor2'] = anchor2;
    h[f + 'OffsetMin2'] = anchor2 && anchor2 !== 'fixed'
      ? normalizePrayerOffset(current[f + 'OffsetMin2']) : 0;
    h[f + 'AnchorHabitId2'] = anchor2 === 'habit' ? (cleanHabitId(current[f + 'AnchorHabitId2']) || null) : null;
    h[f + 'FixedMin2'] = anchor2 === 'fixed'
      ? (normalizeTimeMinutes(current[f + 'FixedMin2']) ?? 1200) : null;
    h[f + 'DayOffset'] = normalizeAnchorDayOffset(current[f + 'DayOffset']);
    h[f + 'DayOffset2'] = anchor2 && anchor2 !== 'fixed'
      ? normalizeAnchorDayOffset(current[f + 'DayOffset2']) : 0;
  }
  // Block: a 'habit' endpoint without a picked habit is incomplete.
  const habitAnchorFields = ['allowedTimeStart','allowedTimeEnd','preferredTimeStart','preferredTimeEnd']
    .filter(field=>field !== 'allowedTimeEnd' || !h.allowedTimeFixedStart);
  if(habitAnchorFields.some(f =>
    (h[f + 'Anchor'] === 'habit' && !h[f + 'AnchorHabitId'])
    || (h[f + 'Anchor2'] === 'habit' && !h[f + 'AnchorHabitId2'])
  )){
    showToast('pick a habit for the dynamic time');
    return false;
  }
  // Block: fixed secondary without a clock time.
  if(habitAnchorFields.some(f => h[f + 'Anchor2'] === 'fixed' && h[f + 'FixedMin2'] == null)){
    showToast('pick a clock time to compare with');
    return false;
  }
  // Block: later/earlier-of without a second anchor.
  if(habitAnchorFields.some(f => cleanTimeCombine(current[f + 'Combine']) && !h[f + 'Anchor2'])){
    showToast('pick a time to compare with');
    return false;
  }
  // Block: dynamic prayer anchors need coords to resolve against. Prefer the
  // habit's own places; "anywhere" habits use the home city (or fall back to
  // a saved place / last known). Block only when neither city nor places exist.
  // Habit-anchors don't need a location (they resolve from another habit's log).
  if(habitUsesPrayerAnchors(h) && !(h.locationIds && h.locationIds.length)){
    const s = sortSettings || loadSortSettings();
    const hasCity = Number.isFinite(s.homeCityLat) && Number.isFinite(s.homeCityLng);
    const registry = normalizeLocationRegistry(s.locations);
    if(!hasCity && !registry.length){
      showToast('set your city to use relative times');
      return false;
    }
  }
  // Block: habit-anchor cycles (A starts after B, B starts after A) would
  // deadlock the agenda — refuse with a toast naming the chain.
  if(typeof detectHabitAnchorCycle === 'function' && h.hid){
    const cycle = detectHabitAnchorCycle(h.hid, {[h.hid]:h});
    if(cycle && cycle.length){
      showToast('cycle: ' + cycle.filter(Boolean).join(' → '));
      return false;
    }
  }
  h.durationMinutes = current.durationMinutes;
  h.breakable = Boolean(current.breakable);
  h.minChunkMinutes = clampMinChunk(current.minChunkMinutes);
  h.minGapMinutes = clampMinGapMinutes(current.minGapMinutes);
  h.timerAutoStopMinutes = normalizeTimerAutoStop(current.timerAutoStopMinutes);
  h.tapStartsSession = Boolean(current.tapStartsSession);
  h.autoMarkMinutes = normalizeAutoMark(current.autoMarkMinutes);
  h.trackValue = Boolean(current.trackValue);
  h.autoCompleteOnVisit = Boolean(current.autoCompleteOnVisit);
  h.earlyWindowDays = current.earlyWindowDays;
  h.delayAllowanceDays = current.delayAllowanceDays;
  h.flexibilityDays = current.earlyWindowDays;
  h.priority = clampPriority(current.priority);
  const isHabit = current.type === 'keepup' || current.type === 'reduce';
  h.target = isHabit ? currentRhythmTarget('detail') : null;
  if(current.type === 'task'){
    h.eventTime = current.eventTime;
    h.dueDate = current.dueDate ?? (current.eventTime !== null ? dayStart(current.eventTime) : null);
    h.planByDate = null;
  }else{
    h.dueDate = null;
    h.eventTime = null;
    h.planByDate = isHabit ? (current.planByDate ?? null) : null;
  }
  h.hardDue = h.type === 'task' && h.dueDate !== null && h.delayAllowanceDays === 0;
  if(!h.createdAt)h.createdAt = Date.now();
  h.lastLog = latestActualLog(h.logs);
  return true;
}

$('detail-save').addEventListener('click',()=>{
  // Batch drafts are edited in memory: "save to batch" writes only the
  // queued record, never localStorage.
  if(typeof bulkDraftEditActive === 'function' && bulkDraftEditActive()){
    bulkCommitQueuedDraft();
    return;
  }
  const data = load();
  const creating = detailIdx === null && detailUnsavedCreate;
  if(detailIdx === null && !creating)return;
  const h = creating ? detailUnsavedCreate : data[detailIdx];
  if(!h)return;
  if(isDeviceCalendarTask(h)){saveDeviceCalendarDetail(h);return;}
  if(isLocalAppointment(h)){saveLocalAppointmentDetail(data,h);return;}
  if(!applyDetailTuneToRecord(h,data))return;
  // Cancel scheduled push for the pre-edit state (sig may change after edit).
  if(typeof cancelPush === 'function' && typeof reminderSignature === 'function' && h.type === 'task'){
    cancelPush(reminderSignature(h));
  }
  if(creating){
    if(activeItemCount(data) >= (typeof MAX_TINGS === 'number' ? MAX_TINGS : 300)){
      if(typeof showToast === 'function')showToast(`${typeof MAX_TINGS === 'number' ? MAX_TINGS : 300} habits max`);
      return;
    }
    data.push(h);
    detailIdx = data.length - 1;
  }
  if(!save(data)){
    if(creating)detailIdx = null;
    return;
  }
  detailUnsavedCreate = null;
  if(typeof detailCommitUnsavedReminders === 'function')detailCommitUnsavedReminders(h.hid);
  showToast('saved');
  refreshDetailView();
  render();
  if((h.weatherProfileMode !== 'none' || h.showWeather) && typeof refreshWeatherForecast === 'function')void refreshWeatherForecast();
});
// Detail-header emoji tap is a two-choice menu (log vs edit emoji), wired
// in emoji-suggest.js. Home cards still log on a direct pulse tap.
if($('detail-add'))$('detail-add').addEventListener('click',()=>{
  if(detailIdx === null)return;
  requestLogTing(detailIdx,()=>{
    openDetail(detailIdx);
    render();
  });
});
$('detail-cool').addEventListener('click',dismissDetail);
$('detail-close').addEventListener('click',restoreDetailTune);
$('detail-snooze').addEventListener('click',()=>{
  if(detailIdx === null)return;
  snoozeFromDetail = true;
  openSnooze(detailIdx);
});
// The action row and the shared search box use the same focused edit entry.
$('detail-ask-ai').addEventListener('click',()=>void openDetailAssistant());
$('detail-export').addEventListener('click',()=>{
  if(detailIdx === null)return;
  exportToCalendar(detailIdx);
});
$('detail-duplicate').addEventListener('click',()=>{
  const source = detailIdx === null ? detailUnsavedCreate : load()[detailIdx];
  if(!source)return;
  const copy = JSON.parse(JSON.stringify(source));
  const sourceId = source.hid;
  copy.hid = generateHabitId();
  copy.name = `${String(source.name || 'Item').trim().slice(0,55)} copy`.trim();
  copy.logs = []; copy.lastLog = null; copy.createdAt = null; copy.snoozedUntil = null; copy.snoozedDates = [];
  copy.planByDate = null; copy.sample = false;
  for(const key of ['externalId','source','calendarDeviceId','calendarId','calendarSeriesId','calendarStart','calendarEnd','calendarSubject','importedAt','shareId','shareKey'])delete copy[key];
  if(Array.isArray(copy.scheduleLinks))copy.scheduleLinks=copy.scheduleLinks.filter(link=>link && link.anchorHid!==sourceId);
  for(const field of ['allowedTimeStartAnchorHabitId','allowedTimeEndAnchorHabitId','preferredTimeStartAnchorHabitId','preferredTimeEndAnchorHabitId']){
    if(copy[field]===sourceId)copy[field]=null;
  }
  if(copy.appointment)copy.appointment.exceptions = {};
  else if(isEventItem(source) && Number.isFinite(source.eventTime)){
    const date = new Date(source.eventTime);
    copy.appointment = {repeat:'once',startDate:dateKey(source.eventTime),until:'',weekdays:[],ordinalWeekdays:[],startMinute:date.getHours()*60+date.getMinutes(),exceptions:{}};
  }
  if(copy.appointment || isEventItem(source)){
    copy.eventTime = null; copy.dueDate = null; copy.hardDue = false; copy.autoMarkMinutes = null;
    copy.breakable = false; copy.tapStartsSession = false; copy.trackValue = false; copy.allowSharedDisplayCompletion = false;
  }
  const prefs = window.TingsNative?.isNative && typeof nativeReminderPreferences === 'function' ? nativeReminderPreferences() : null;
  const inherited=source.calendarSeriesId ? prefs?.items?.[`calendar-series:${source.calendarSeriesId}`] : null;
  const choices = prefs ? {...inherited,...prefs.items?.[`item:${source.hid}`]} : null;
  if(choices)for(const key of ['dates','resolvedDays','resolvedOccurrences'])delete choices[key];
  if(openDetailUnsavedCreate(copy) && choices)detailUnsavedReminders = {hid:copy.hid,duplicateChoices:JSON.parse(JSON.stringify(choices))};
});
$('detail-delete').addEventListener('click',()=>{
  $('detail-delete-confirm').hidden = false;
});
$('detail-delete-no').addEventListener('click',()=>{
  $('detail-delete-confirm').hidden = true;
});
$('detail-delete-yes').addEventListener('click',()=>{
  if(detailIdx === null)return;
  const idx = detailIdx;
  const item = load()[idx];
  if(isDeviceCalendarTask(item)){setCalendarIgnored(item,'occurrence');return;}
  closeDetail();
  doNuke(idx);
});
$('detail-sheet').addEventListener('click',e=>{if(e.target === e.currentTarget)dismissDetail();});

$('ting-weather-profiles')?.addEventListener('click',()=>openAddSettings('weather'));
$('detail-weather-profiles')?.addEventListener('click',()=>{
  if(typeof openWeatherManager === 'function'){
    openWeatherManager({
      onClose:()=>{
        if(typeof setDetailDirty === 'function' && detailIdx != null)setDetailDirty();
      }
    });
    return;
  }
  resetSettingsSheetState();
  syncSettingsControls();
  $('settings-weather-body').hidden = false;
  $('settings-weather-head').setAttribute('aria-expanded','true');
  openSheet('settings-sheet');
  requestAnimationFrame(()=>$('settings-weather-head').scrollIntoView({block:'start'}));
});

for(const scope of ['occurrence','series'])$('detail-ignore-'+scope).addEventListener('click',()=>{const h=detailIdx===null ? null : load()[detailIdx];if(h)setCalendarIgnored(h,scope);});
