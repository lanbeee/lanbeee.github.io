// Habit detail sheet, per-habit calendar, stats, graph, and schedule editor.
//
// This file renders the habit detail sheet: the per-habit calendar, the
// score ring, stats, the gap graph, and the schedule editor (weekday /
// monthday / time-window). Every item opens on the Summary pane
// (detail-view-summary.js). Functions are tagged
// by role to guide the React Native port:
//   - RENDER  -> become React functional components (return JSX).
//   - HANDLER -> become onPress / onChange callbacks.
//   - WIRE    -> become useEffect setup hooks.
//   - HYBRID  -> split into a component + hooks + handlers.
//   - PURE    -> port verbatim into shared utils.

// A detail preview can show a new item, or staged edits, before anything is saved.
let detailUnsavedCreate = null;
let detailUnsavedReminders = null;
let _detailOpenToken = 0;
let _detailHydration = null;
let _detailWarmTimer = null;
let _detailVerticalScrolled = false;

function invalidateDetailHydration(){
  _detailOpenToken += 1;
  _detailHydration = null;
  if(_detailWarmTimer !== null){
    clearTimeout(_detailWarmTimer);
    _detailWarmTimer = null;
  }
}

function paintDetailHeader(h){
  const days = daysSince(h.lastLog);
  const c = habitColors(h,days);
  const cardScoreTone = cardTone(h);
  const accent = visualClassColor(cardScoreTone);
  $('detail-name').textContent = h.name;
  // The header subtitle is the item's state (the canonical cardCue); the
  // summary tab shows history and settings, so nothing repeats.
  $('detail-sub').textContent = detailHeaderLine(h);
  const detailSnoozed = typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : Boolean(h.snoozedUntil && Date.now() < h.snoozedUntil);
  $('detail-head-card').className = `detail-head ting-card ${cardScoreTone}${isEventItem(h)?' event-card':''}${detailSnoozed?' snoozed':''}`;
  $('detail-head-card').style.setProperty('--card-accent',accent);
  $('detail-about').textContent = aboutText(h);
  $('detail-trend').textContent = trendText(h);
  $('detail-habit-message').value = h.name || '';
  $('detail-emoji').value = h.emoji || '';
  if(typeof syncDetailSnoozeAction === 'function')syncDetailSnoozeAction(h);
  if(typeof syncDetailTimerUi === 'function')syncDetailTimerUi(h);
  $('detail-mark').style.cssText = '';
  const markStyle = typeof emojiBgInlineStyle === 'function'
    ? emojiBgInlineStyle(h,c.bg,c.icon)
    : `background:${c.bg};color:${c.icon}`;
  $('detail-mark').style.cssText = markStyle;
  $('detail-mark').classList.toggle('emoji-pulse',Boolean(h.emoji));
  $('detail-mark').classList.toggle('has-emoji-bg',Boolean(normalizeEmojiBgColor(h.emojiBgColor)));
  $('detail-mark').setAttribute('aria-label',`add entry for ${h.name}`);
  $('detail-mark').setAttribute('aria-description',`Priority P${effectivePriority(h)}`);
  $('detail-mark').innerHTML = iconHtml(h,c);
  $('detail-delete-confirm').hidden = true;
  // Keep nav-kind metadata current so tab labels and detailTuneType() match
  // immediately before inactive editor pages are hydrated.
  const type = h.type || 'keepup';
  const isTask = type === 'task';
  const mainType = isTask ? 'task' : 'keepup';
  document.querySelectorAll('#detail-type-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.detailType === mainType);
  });
  if(!isTask){
    const mode = typeToMode(type);
    document.querySelectorAll('#detail-mode-seg .seg-opt').forEach(btn=>{
      btn.classList.toggle('on',btn.dataset.mode === mode);
    });
  }
  const opp = normalizeRepeatMode(h.repeatMode,type) === 'opportunity';
  $('detail-sheet')?.classList.toggle('opportunity-mode',opp);
  getSheetInner('detail-sheet')?.classList.toggle('opportunity-mode',opp);
}

function paintDetailEditorFields(h,items = null){
  if(typeof renderNativeDetailReminders === 'function')renderNativeDetailReminders(h);
  $('detail-habit-message').value = h.name || '';
  $('detail-emoji').value = h.emoji || '';
  renderEmojiBgSwatches('detail-emoji-bg',h.emojiBgColor || '');
  $('detail-days').value = h.target || '';
  $('detail-repeat-mode').value = normalizeRepeatMode(h.repeatMode,h.type);
  $('detail-limit-planned').setAttribute('aria-pressed',h.trackOnly ? 'false' : 'true');
  $('detail-condition-trigger').value = opportunityTrigger(h);
  setNearbyInput('detail-condition-radius',opportunityRadius(h));
  if($('detail-times'))$('detail-times').value = rhythmParts(h.target || 7).times;
  $('detail-pinned').setAttribute('aria-pressed',h.pinned ? 'true' : 'false');
  $('detail-tap-session').setAttribute('aria-pressed',h.tapStartsSession ? 'true' : 'false');
  $('detail-tap-session').closest('label').hidden = isEventItem(h) || h.type === 'zero';
  setDetailSharedDisplayMode(sharedDisplayModeForHabit(h));
  if(typeof syncFamilyDetail === 'function')syncFamilyDetail(h);
  $('detail-duration').value = h.durationMinutes || DEFAULT_DURATION_MINUTES;
  $('detail-early-window').value = habitEarlyWindowDays(h);
  $('detail-delay-allowance').value = habitDelayAllowanceDays(h);
  $('detail-auto-visit')?.setAttribute('aria-pressed',h.autoCompleteOnVisit ? 'true' : 'false');
  if($('detail-visit-row'))$('detail-visit-row').hidden = !locationVisitSupported(h);
  $('detail-visit-help').hidden = true;
  $('detail-visit-row').querySelector('[data-settings-help-target]').setAttribute('aria-expanded','false');
  if($('detail-visit-help'))$('detail-visit-help').textContent = 'Enable location in Settings. An accurate location at an allowed place counts during allowed days, hours and the early window. ' + (window.TingsNative?.isNative ? 'Background detection needs background location access.' : 'Keep Tings open for detection.') + (window.TingsNative?.platform === 'android' && (sortSettings.locations || []).length > 32 ? ' Android monitors up to 32 places at once, prioritizing places used by enabled items.' : '');
  if($('detail-breakable'))$('detail-breakable').setAttribute('aria-pressed',h.breakable ? 'true' : 'false');
  if($('detail-min-chunk'))$('detail-min-chunk').value = h.minChunkMinutes || DEFAULT_MIN_CHUNK_MINUTES;
  if($('detail-min-gap'))$('detail-min-gap').value = String(clampMinGapMinutes(h.minGapMinutes));
  if($('detail-track-value'))$('detail-track-value').setAttribute('aria-pressed',h.trackValue ? 'true' : 'false');
  if($('detail-timer-auto-stop'))$('detail-timer-auto-stop').value = h.timerAutoStopMinutes != null ? h.timerAutoStopMinutes : '';
  if($('detail-auto-mark'))$('detail-auto-mark').value = h.autoMarkMinutes != null ? h.autoMarkMinutes : '';
  renderDetailLinkRows(normalizeLinks(h.links));
  renderTagChips('detail-place-chips',[],h.locationIds,h.preferredLocationId,h.locationPrefs,h.anywhereAllowed,h.locationTypes || []);
  renderTagChips('detail-topic-chips',h.topics,[]);
  if(typeof renderWeatherProfileSelect === 'function')renderWeatherProfileSelect('detail-weather-profile',
    typeof weatherProfileSelectValue==='function' ? weatherProfileSelectValue(h.weatherProfileMode,h.weatherProfileId) : (h.weatherProfileId || ''));
  if(typeof renderWeatherLocationSelect === 'function')renderWeatherLocationSelect('detail-weather-location',h.weatherLocationId || '');
  if($('detail-show-weather'))$('detail-show-weather').setAttribute('aria-pressed',h.showWeather ? 'true' : 'false');
  if($('detail-show-weather-location'))$('detail-show-weather-location').setAttribute('aria-pressed',h.showWeatherAtLocation ? 'true' : 'false');
  if(typeof syncWeatherHabitLocationUi === 'function')syncWeatherHabitLocationUi();
  $('detail-ignore-occurrence').hidden=!calendarIgnoreIdentity(h);
  $('detail-ignore-series').hidden=!calendarIgnoreIdentity(h,'series');
  renderScheduleChips('detail',h);
  renderScheduleLinkEditors(h,items);
  renderHabitScheduleOptions(h);
  // Expand configured options, but keep unused advanced fields quiet.
  $('detail-options-disclosure').open = Boolean(h.scheduleOptions?.length);
  renderTimeWindowInputs(h);
  // Older/imported timed tasks can carry the appointment clock without a
  // separate due date. Show that clock's date before gating the time field.
  $('detail-due-date').value = dateInputValue(h.dueDate ?? h.eventTime);
  if($('detail-due-time'))$('detail-due-time').value = h.eventTime !== null ? timeInputValue(h.eventTime) : '';
  syncDetailDueUi();
  setScheduleView('allowed');
  $('detail-delete-confirm').hidden = true;
  setDetailTypeUi(h.type);
  setDetailPriorityUi(effectivePriority(h));
  syncRhythm('detail',h.target || 7);
  syncBreakableUi();
  if(typeof updateEmojiPreview === 'function')updateEmojiPreview();
}

function paintDetailFields(h,items = null){
  paintDetailHeader(h);
  paintDetailEditorFields(h,items);
}

function paintDetailChrome(h,items = null){
  const days = daysSince(h.lastLog);
  const c = habitColors(h,days);
  syncRhythm('detail',h.target || 7);
  syncBreakableUi();
  if(typeof syncDetailTimerUi === 'function')syncDetailTimerUi(h);
  $('detail-mark').style.cssText = '';
  const markStyle = typeof emojiBgInlineStyle === 'function'
    ? emojiBgInlineStyle(h,c.bg,c.icon)
    : `background:${c.bg};color:${c.icon}`;
  $('detail-mark').style.cssText = markStyle;
  $('detail-mark').classList.toggle('emoji-pulse',Boolean(h.emoji));
  $('detail-mark').classList.toggle('has-emoji-bg',Boolean(normalizeEmojiBgColor(h.emojiBgColor)));
  $('detail-mark').setAttribute('aria-label',`add entry for ${h.name}`);
  $('detail-mark').setAttribute('aria-description',`Priority P${effectivePriority(h)}`);
  $('detail-mark').innerHTML = iconHtml(h,c);
  renderStats(h);
  renderGraph(h);
  renderCalendar(h,items);
  syncDetailVizMode();
  renderDetailOrderPage(h,items);
  applyDetailMinimalMode();
  renderLocalAppointmentDetail(h);
  syncDeviceCalendarDetail(h);
  renderEventDetailUi(h);
}

function ensureDetailHydrated(scope = 'all'){
  const state = _detailHydration;
  if(!state || state.token !== _detailOpenToken)return;
  if(state.fields && state.calendar && state.order)return;
  const needCalendar = scope === 'all' || scope === 'calendar';
  const needOrder = scope === 'all' || scope === 'order' || scope === 'actions';
  const needFields = scope === 'all' || scope === 'fields'
    || (scope !== 'calendar' && scope !== 'order' && scope !== 'summary');
  if((!needFields || state.fields) && (!needCalendar || state.calendar) && (!needOrder || state.order))return;
  // These are the same read-only renderers used by openDetail. Cloning
  // every item's logs here delays the first swipe on a large library.
  const items = typeof loadReadonly === 'function' ? loadReadonly() : load();
  const h = detailIdx != null ? items[detailIdx] : null;
  if(!h || (state.hid && h.hid !== state.hid)){
    _detailHydration = null;
    return;
  }
  const prevBatch = typeof _detailOpeningBatch !== 'undefined' ? _detailOpeningBatch : false;
  if(typeof _detailOpeningBatch !== 'undefined')_detailOpeningBatch = true;
  try{
    if(needFields && !state.fields){
      state.fields = true;
      paintDetailEditorFields(h,items);
      if(state.changedHabit && !state.disclosuresReset){
        state.disclosuresReset = true;
        resetDetailDisclosures(h);
      }
      renderLocalAppointmentDetail(h);
      syncDeviceCalendarDetail(h);
      renderEventDetailUi(h);
      applyDetailMinimalMode();
    }
    if(needCalendar && !state.calendar){
      state.calendar = true;
      renderStats(h);
      renderGraph(h);
      renderCalendar(h,items);
      syncDetailVizMode();
    }
    if(needOrder && !state.order){
      state.order = true;
      renderDetailOrderPage(h,items);
    }
  }finally{
    if(typeof flushDetailPagerObservers === 'function')flushDetailPagerObservers();
    if(typeof _detailOpeningBatch !== 'undefined')_detailOpeningBatch = prevBatch;
  }
  if(state.fields && state.calendar && state.order)_detailHydration = null;
}

function scheduleDetailWarmHydration(token){
  if(token !== _detailOpenToken || !_detailHydration)return;
  if(!$('detail-sheet')?.classList.contains('open') && getPane()?.dataset.activeSheet !== 'detail-sheet')return;
  const step1 = ()=>{
    _detailWarmTimer = null;
    if(token !== _detailOpenToken || !_detailHydration)return;
    if(!$('detail-sheet')?.classList.contains('open') && getPane()?.dataset.activeSheet !== 'detail-sheet')return;
    ensureDetailHydrated('calendar');
    ensureDetailHydrated('order');
    if(token !== _detailOpenToken || !_detailHydration)return;
    _detailWarmTimer = setTimeout(()=>{
      _detailWarmTimer = null;
      if(token !== _detailOpenToken || !_detailHydration)return;
      if(!$('detail-sheet')?.classList.contains('open') && getPane()?.dataset.activeSheet !== 'detail-sheet')return;
      ensureDetailHydrated('fields');
    },40);
  };
  _detailWarmTimer = setTimeout(step1,32);
}

(function bindDetailLazyGuards(){
  const sheet = $('detail-sheet');
  if(!sheet || sheet.dataset.lazyBound === '1')return;
  sheet.dataset.lazyBound = '1';
  sheet.addEventListener('scroll',e=>{
    if(e.target && e.target.scrollTop > 0)_detailVerticalScrolled = true;
  },{capture:true,passive:true});
  const onInactiveInteract = e=>{
    if(!_detailHydration)return;
    const page = e.target?.closest?.('.detail-page');
    if(page && !page.classList.contains('detail-summary-page')){
      ensureDetailHydrated('all');
    }
  };
  sheet.addEventListener('pointerdown',onInactiveInteract,{capture:true,passive:true});
  sheet.addEventListener('focusin',onInactiveInteract,true);
  sheet.addEventListener('click',onInactiveInteract,true);
})();

function detailTuneSnapshot(h){
  return {
    hid:h.hid,
    name:h.name || '',
    type:h.type || 'keepup',
    repeatMode:normalizeRepeatMode(h.repeatMode,h.type),
    trackOnly:isTrackOnlyLimit(h),
    conditionTrigger:opportunityTrigger(h),
    conditionRadiusM:opportunityRadius(h),
    emoji:h.emoji || '',
    emojiBgColor:normalizeEmojiBgColor(h.emojiBgColor),
    // Tasks/stop items have no saved rhythm, but their hidden editor still
    // carries a default. Compare that same value so reverting an edit is clean.
    target:h.target || 7,
    pinned:Boolean(h.pinned),
    showOnSharedDisplay:h.showOnSharedDisplay !== false,
    allowSharedDisplayCompletion:h.allowSharedDisplayCompletion !== false,
    topics:normalizeTopics(h.topics),
    locationIds:normalizeLocationIds(h.locationIds),
    locationTypes:typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(h.locationTypes) : [],
    anywhereAllowed:Boolean(h.anywhereAllowed),
    locationPrefs:normalizeLocationPrefs(h.locationPrefs,typeof habitPrefLocationIds === 'function' ? habitPrefLocationIds(h) : h.locationIds,h.preferredLocationId),
    preferredLocationId:h.preferredLocationId || null,
    weatherProfileMode:typeof normalizeWeatherProfileMode==='function'
      ? normalizeWeatherProfileMode(h.weatherProfileMode,h.weatherProfileId) : (h.weatherProfileId?'profile':'inherit'),
    weatherProfileId:cleanWeatherProfileId(h.weatherProfileId) || null,
    weatherLocationId:(typeof cleanLocationId === 'function' ? cleanLocationId(h.weatherLocationId) : '') || null,
    showWeather:Boolean(h.showWeather),
    showWeatherAtLocation:Boolean(h.showWeatherAtLocation),
    links:normalizeLinks(h.links),
    allowedWeekdays:normalizeAllowedWeekdays(h.allowedWeekdays),
    allowedMonthDays:normalizeAllowedMonthDays(h.allowedMonthDays),
    allowedOrdinalWeekdays:normalizeOrdinalWeekdays(h.allowedOrdinalWeekdays),
    preferredWeekdays:normalizeAllowedWeekdays(h.preferredWeekdays),
    preferredMonthDays:normalizeAllowedMonthDays(h.preferredMonthDays),
    preferredOrdinalWeekdays:normalizeOrdinalWeekdays(h.preferredOrdinalWeekdays),
    allowedTimeStart:h.allowedTimeStart ?? null,
    allowedTimeEnd:h.allowedTimeEnd ?? null,
    allowedTimeFixedStart:h.allowedTimeFixedStart === true,
    preferredTimeStart:h.preferredTimeStart ?? null,
    preferredTimeEnd:h.preferredTimeEnd ?? null,
    allowedTimeStartAnchor:cleanAnchor(h.allowedTimeStartAnchor),
    allowedTimeStartOffsetMin:normalizePrayerOffset(h.allowedTimeStartOffsetMin),
    allowedTimeEndAnchor:cleanAnchor(h.allowedTimeEndAnchor),
    allowedTimeEndOffsetMin:normalizePrayerOffset(h.allowedTimeEndOffsetMin),
    preferredTimeStartAnchor:cleanAnchor(h.preferredTimeStartAnchor),
    preferredTimeStartOffsetMin:normalizePrayerOffset(h.preferredTimeStartOffsetMin),
    preferredTimeEndAnchor:cleanAnchor(h.preferredTimeEndAnchor),
    preferredTimeEndOffsetMin:normalizePrayerOffset(h.preferredTimeEndOffsetMin),
    allowedTimeStartAnchorHabitId:cleanHabitId(h.allowedTimeStartAnchorHabitId) || null,
    allowedTimeEndAnchorHabitId:cleanHabitId(h.allowedTimeEndAnchorHabitId) || null,
    preferredTimeStartAnchorHabitId:cleanHabitId(h.preferredTimeStartAnchorHabitId) || null,
    preferredTimeEndAnchorHabitId:cleanHabitId(h.preferredTimeEndAnchorHabitId) || null,
    scheduleLinks:normalizeScheduleLinks(h.scheduleLinks,h.hid),
    scheduleOptions:normalizeHabitScheduleOptions(h.scheduleOptions,sortSettings.locations),
    ...snapshotCombineFields(h, 'allowedTimeStart'),
    ...snapshotCombineFields(h, 'allowedTimeEnd'),
    ...snapshotCombineFields(h, 'preferredTimeStart'),
    ...snapshotCombineFields(h, 'preferredTimeEnd'),
    durationMinutes:h.durationMinutes || DEFAULT_DURATION_MINUTES,
    breakable:Boolean(h.breakable),
    minChunkMinutes:h.minChunkMinutes || DEFAULT_MIN_CHUNK_MINUTES,
    minGapMinutes:clampMinGapMinutes(h.minGapMinutes),
    timerAutoStopMinutes:h.timerAutoStopMinutes ?? null,
    tapStartsSession:Boolean(h.tapStartsSession),
    autoMarkMinutes:h.autoMarkMinutes ?? null,
    trackValue:Boolean(h.trackValue),
    autoCompleteOnVisit:Boolean(h.autoCompleteOnVisit),
    earlyWindowDays:habitEarlyWindowDays(h),
    delayAllowanceDays:habitDelayAllowanceDays(h),
    priority:effectivePriority(h),
    dueDate:parseDateInput(dateInputValue(h.dueDate ?? h.eventTime)),
    eventTime:h.eventTime ?? null,
    planByDate:h.planByDate ?? null
  };
}

// HYBRID: opens sheet, syncs DOM and detail state
// On wide screens the list stays clickable beside the editor. Another item must
// not replace changes that were neither saved nor cancelled.
function detailDraftBlocksOpen(i){
  if(detailIdx === null || detailIdx === i)return false;
  if(getPane()?.dataset.activeSheet !== 'detail-sheet')return false;
  if(!getSheetInner('detail-sheet')?.classList.contains('tune-dirty'))return false;
  showToast('save or cancel your changes first');
  return true;
}

function openDetail(i){
  // One saved-list read feeds the whole paint; detail readers below take it
  // instead of each paying another load().
  const items = typeof loadReadonly === 'function' ? loadReadonly() : load();
  const h = items[i];
  if(!h)return;
  if(detailDraftBlocksOpen(i))return;
  invalidateDetailHydration();
  const openToken = _detailOpenToken;
  const inner = getSheetInner('detail-sheet');
  if(inner?.contains(document.activeElement))document.activeElement.blur();
  inner?.classList.remove('detail-editing','detail-field-editing','detail-keyboard-open');
  closeSearch();
  const changedHabit = detailIdx !== i;
  if(changedHabit){
    detailStripOffset = 0;
    detailVizMode = 'calendar';
  }
  detailIdx = i;
  const sheet = $('detail-sheet');
  const wasSpecial = Boolean(sheet?.classList.contains('event-detail') || sheet?.classList.contains('local-appointment') || sheet?.classList.contains('phone-calendar-detail')
    || inner?.classList.contains('event-detail') || inner?.classList.contains('local-appointment') || inner?.classList.contains('phone-calendar-detail'));
  const targetNav = changedHabit ? 'summary' : (detailCurrentNav() || 'summary');
  const searchOpen = !changedHabit && $('detail-search-panel') && !$('detail-search-panel').hidden;
  const deferInactive = targetNav === 'summary' && !isEventItem(h) && !isLocalAppointment(h) && !wasSpecial && !searchOpen;
  if(typeof _detailOpeningBatch !== 'undefined')_detailOpeningBatch = true;
  try{
    syncDetailSearchAssistant(h);
    detailUnsavedCreate = null;
    detailUnsavedReminders = null;
    if(deferInactive){
      paintDetailHeader(h);
      detailTuneOriginal = detailTuneSnapshot(h);
      // An existing minimal strip already has Summary and Settings. Leave
      // place chips and disclosures to the deferred editor paint.
      if(!isMinimalMode() || !inner?.classList.contains('minimal-detail'))applyDetailMinimalMode();
      _detailHydration = {
        token:openToken,
        idx:i,
        hid:h.hid,
        fields:false,
        calendar:false,
        order:false,
        disclosuresReset:false,
        changedHabit
      };
    }else{
      paintDetailFields(h,items);
      detailTuneOriginal = detailTuneSnapshot(h);
      // Reset disclosures before painting chrome: the section renderers force some
      // disclosures open (device personalization reveals the emoji editor), and a
      // later reset would close them again and hide their controls.
      if(changedHabit)resetDetailDisclosures(h);
      paintDetailChrome(h,items);
    }
    setDetailDirty(false,h);
    renderDetailSummary(h,items);
    if(typeof invalidateDetailSearchCache === 'function')invalidateDetailSearchCache();
    if(changedHabit){
      $('detail-search-input').value = '';
      setDetailSearchOpen(false,false);
      if(inner)inner.dataset.fullNav = 'summary';
      setDetailMinimalView('summary');
    }else if(!$('detail-search-panel').hidden){
      renderDetailSearch();
    }
  }finally{
    if(typeof flushDetailPagerObservers === 'function')flushDetailPagerObservers();
    if(typeof _detailOpeningBatch !== 'undefined')_detailOpeningBatch = false;
  }
  // Sync tab bar before revealing the sheet so content-visibility:hidden
  // keeps this work off the open layout pass.
  renderDetailTabs();
  updateDetailPagerDots();
  openSheet('detail-sheet',{detailHid:h.hid});
  if(changedHabit && (_detailVerticalScrolled || _detailPagerScrolled)){
    const pager = inner?.querySelector('.detail-pager');
    if(_detailVerticalScrolled){
      if(inner)inner.scrollTop = 0;
      pager?.querySelectorAll('.detail-page,.detail-minimal-settings').forEach(page=>{ page.scrollTop = 0; });
      _detailVerticalScrolled = false;
    }
    if(pager && _detailPagerScrolled){
      scrollDetailToNav('summary','instant');
    }
  }
  if(deferInactive){
    afterSheetEntry('detail-sheet',()=>{
      if(openToken !== _detailOpenToken)return;
      scheduleDetailWarmHydration(openToken);
    });
  }
}

function detailDisplayRecord(saved, draft){
  const display = Object.assign({}, saved, draft, {
    hid:saved.hid,
    logs:saved.logs,
    lastLog:saved.lastLog,
    createdAt:saved.createdAt,
    sample:saved.sample,
    externalId:saved.externalId,
    source:saved.source,
    importedAt:saved.importedAt
  });
  if(saved.source === 'ics' || saved.source === 'device'){
    display.calendarSubject = saved.calendarSubject;
    display.calendarStart = saved.calendarStart;
    display.calendarEnd = saved.calendarEnd;
    display.calendarSeriesId = saved.calendarSeriesId;
    display.calendarId = saved.calendarId;
  }
  return display;
}

// Show staged edits in the detail editor. The saved item stays unchanged until Detail's own save.
function openDetailUnsaved(index, draft){
  const saved = load()[index];
  if(!saved || !draft)return false;
  openDetail(index);
  const original = typeof currentDetailTune === 'function' ? currentDetailTune() : detailTuneOriginal;
  invalidateDetailHydration();
  const display = detailDisplayRecord(saved, draft);
  paintDetailFields(display);
  paintDetailChrome(display);
  detailTuneOriginal = original;
  setDetailDirty();
  return true;
}

function openDetailUnsavedCreate(draft){
  if(!draft || !String(draft.name || '').trim())return false;
  invalidateDetailHydration();
  const inner = getSheetInner('detail-sheet');
  if(inner?.contains(document.activeElement))document.activeElement.blur();
  inner?.classList.remove('detail-editing','detail-field-editing','detail-keyboard-open','tune-dirty');
  closeSearch();
  detailIdx = null;
  detailUnsavedCreate = draft;
  detailUnsavedReminders = null;
  detailStripOffset = 0;
  detailVizMode = 'calendar';
  paintDetailFields(draft);
  paintDetailChrome(draft);
  detailTuneOriginal = null;
  setDetailDirty(true);
  renderDetailSummary();
  openSheet('detail-sheet');
  if(inner)inner.scrollTop = 0;
  setDetailMinimalView('summary');
  const pager = inner?.querySelector('.detail-pager');
  if(pager){
    pager.querySelectorAll('.detail-page,.detail-minimal-settings').forEach(page => { page.scrollTop = 0; });
    scrollDetailToNav('summary','instant');
  }
  renderDetailTabs();
  updateDetailPagerDots();
  return true;
}

function detailCommitUnsavedReminders(hid){
  const pending = detailUnsavedReminders;
  detailUnsavedReminders = null;
  if(pending?.hid === hid && pending.duplicateChoices && typeof nativeReminderPreferences === 'function'){
    const prefs = nativeReminderPreferences();
    prefs.items[`item:${hid}`] = pending.duplicateChoices;
    localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
    if(typeof reconcileNativeReminders === 'function')void reconcileNativeReminders();
    return;
  }
  if(!pending || pending.hid !== hid || typeof assistantFocusWriteReminders !== 'function')return;
  assistantFocusWriteReminders(pending.session, hid);
}

// HYBRID: opens detail then scrolls to the calendar history pane.
function openDetailCalendar(i){
  openDetail(i);
  requestAnimationFrame(()=>{
    scrollDetailToNav('calendar','auto');
  });
}

// HYBRID: opens detail then scrolls to Schedule for either item type.
function openDetailSchedule(i){
  openDetail(i);
  requestAnimationFrame(()=>{
    scrollDetailToNav('schedule','auto');
  });
}

function selectedEmojiBgColor(containerId){
  const on = document.querySelector(`#${containerId} .emoji-bg-swatch.on`);
  return normalizeEmojiBgColor(on && on.dataset.emojiBg);
}

function renderEmojiBgSwatches(containerId,selected = ''){
  const wrap = $(containerId);
  if(!wrap)return;
  const current = normalizeEmojiBgColor(selected);
  if(wrap.dataset.swatchesBuilt === '1'){
    wrap.querySelectorAll('.emoji-bg-swatch').forEach(el=>{
      const active = (el.dataset.emojiBg || '') === current;
      el.classList.toggle('on',active);
      el.setAttribute('aria-pressed',active ? 'true' : 'false');
    });
    return;
  }
  const tokens = typeof EMOJI_BG_COLOR_TOKENS !== 'undefined'
    ? EMOJI_BG_COLOR_TOKENS
    : ['teal','amber','red','purple','blue','green'];
  const chips = [
    `<button type="button" class="emoji-bg-swatch none${current === '' ? ' on' : ''}" data-emoji-bg="" title="none" aria-label="no emoji background" aria-pressed="${current === '' ? 'true' : 'false'}"><i class="ti ti-slash" aria-hidden="true"></i></button>`,
    ...tokens.map(token=>{
      const on = current === token;
      return `<button type="button" class="emoji-bg-swatch${on ? ' on' : ''}" data-emoji-bg="${token}" title="${token}" aria-label="${token} background" aria-pressed="${on ? 'true' : 'false'}" style="--swatch-bg:var(--${token}-bg);--swatch-fg:var(--${token}-icon)"></button>`;
    })
  ];
  wrap.innerHTML = chips.join('');
  wrap.dataset.swatchesBuilt = '1';
  if(wrap.dataset.bound !== '1'){
    wrap.dataset.bound = '1';
    wrap.addEventListener('click',e=>{
      const btn = e.target.closest('.emoji-bg-swatch');
      if(!btn || !wrap.contains(btn))return;
      wrap.querySelectorAll('.emoji-bg-swatch').forEach(el=>{
        const active = el === btn;
        el.classList.toggle('on',active);
        el.setAttribute('aria-pressed',active ? 'true' : 'false');
      });
      if(containerId === 'detail-emoji-bg' && typeof setDetailDirty === 'function')setDetailDirty();
      if(containerId === 'detail-emoji-bg'){
        const mark = $('detail-mark');
        if(mark){
          const token = normalizeEmojiBgColor(btn.dataset.emojiBg);
          mark.classList.toggle('has-emoji-bg',Boolean(token));
          if(token){
            mark.style.background = `var(--${token}-bg)`;
            mark.style.color = `var(--${token}-icon)`;
            mark.style.setProperty('--emoji-bg',`var(--${token}-bg)`);
          }else if(detailIdx != null){
            const h = load()[detailIdx];
            if(h){
              const days = daysSince(h.lastLog);
              const c = habitColors(h,days);
              mark.style.background = c.bg;
              mark.style.color = c.icon;
              mark.style.removeProperty('--emoji-bg');
            }
          }
        }
      }
      if(containerId === 'ting-emoji-bg' && typeof updateEmojiPreview === 'function')updateEmojiPreview();
      if(containerId === 'detail-emoji-bg' && typeof updateEmojiPreview === 'function')updateEmojiPreview();
    });
  }
}
