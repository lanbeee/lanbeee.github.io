// Add-habit defaults, settings controls, topic management, availability defaults, and sort lab samples.
//
// RN PORT NOTES:
//   - This file manages the settings sheet (sort presets, toggles, topics, availability, sort lab).
//   - RENDER functions become React form components.
//   - HANDLER functions become onPress/onChange callbacks that update the Zustand settings store.

let addSessionTempLocationIds = [];

// HANDLER: cancel add sheet and reset form. A batch with queued items asks
// first — Back, Escape, backdrop and cancel all share this guard.
function cancelAdd(){
  if(typeof bulkHandleCancelAdd === 'function' && bulkHandleCancelAdd())return;
  const addWrap = $('add-sheet');
  const seq = addWrap?.dataset.backSequence;
  closeSheet('add-sheet');
  if(addSessionTempLocationIds.length && typeof cleanupUnusedTemporaryLocations === 'function'){
    cleanupUnusedTemporaryLocations(load(), {onlyIds:addSessionTempLocationIds, quiet:true});
  }
  addSessionTempLocationIds = [];
  if(typeof afterSheetExit === 'function' && typeof isSheetExiting === 'function' && isSheetExiting('add-sheet')){
    afterSheetExit('add-sheet',()=>{
      if(addWrap?.dataset.backSequence === seq && !addWrap.classList.contains('open'))applyAddDefaults();
    });
  }else{
    applyAddDefaults();
  }
}

function syncCardDetailControls(){
  const mode = sortSettings.cardDetailLevel;
  document.querySelectorAll('[data-card-detail]').forEach(btn=>{
    const selected = btn.dataset.cardDetail === mode;
    btn.classList.toggle('on',selected);
    btn.setAttribute('aria-pressed',String(selected));
  });
  const custom = $('card-detail-custom');
  if(custom)custom.hidden = mode !== 'custom';
  const hint = $('card-detail-hint');
  if(hint)hint.textContent = mode === 'simple'
    ? 'Key dates, reminders, and status.'
    : mode === 'detailed'
      ? 'Also show the schedule, duration, topics, and place.'
      : 'Choose the details to show below.';
}

let defaultProfileKind = 'habit';
let addActiveDefaults = null;
let addActiveBaseline = null;
let addSharedEdits = {};
let addHabitDraft = null;
let addEventDraft = null;
let addEventBaseline = null;
let addSettingsReturn = false;

const ADD_SHARED_PROFILE_KEYS = [
  'durationMinutes','priority','breakable','minChunkMinutes',
  'autoMarkMode','autoMarkMinutes','topics','locationIds','locationTypes',
  'locationPrefs','anywhereAllowed','weatherProfileValue',
  'weatherLocationId','showWeather','showWeatherAtLocation'
];
const ADD_HABIT_ONLY_KEYS = ['target','repeatMode','conditionTrigger','conditionRadiusM'];

function cloneAddValue(value){
  return value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value;
}

function addDraftKind(){
  return addAppointmentMode ? 'event' : selectedType === 'task' ? 'task' : 'habit';
}

function currentDefaultProfile(){
  return newItemDefaults(sortSettings,defaultProfileKind === 'task' ? 'task' : 'keepup');
}

function updateDefaultProfile(patch){
  if(defaultProfileKind === 'task'){
    updateSortSetting({taskDefaults:{...currentDefaultProfile(),...patch}},{sync:false,renderNow:false});
  }else{
    const mapped = {};
    for(const [key,value] of Object.entries(patch))mapped['default' + key[0].toUpperCase() + key.slice(1)] = value;
    updateSortSetting(mapped,{sync:false,renderNow:false});
  }
  syncDefaultProfileControls();
}

function syncDefaultProfileControls(){
  const profile = currentDefaultProfile();
  document.querySelectorAll('[data-default-profile]').forEach(btn=>btn.classList.toggle('on',btn.dataset.defaultProfile === defaultProfileKind));
  $('default-rhythm-row').hidden = defaultProfileKind === 'task';
  $('default-due-row').hidden = defaultProfileKind !== 'task';
  const rhythm = rhythmParts(profile.target);
  $('setting-default-times').value = rhythm.times;
  $('setting-default-days').value = rhythm.days;
  $('setting-default-due').value = profile.dueDateMode;
  for(const [name,key,suffix] of [['duration','durationMinutes','m'],['early-window','earlyWindowDays','d'],['delay-allowance','delayAllowanceDays','d'],['min-chunk','minChunkMinutes','m']]){
    syncSettingRange('default-' + name,profile[key],suffix);
    $('setting-default-' + name + '-label').textContent = suffix === 'm' ? 'min' : 'days';
  }
  $('setting-default-completion').value = profile.autoMarkMode;
  $('setting-default-auto-mark').value = profile.autoMarkMinutes ?? '';
  $('default-auto-mark-row').hidden = profile.autoMarkMode !== 'minutes';
  $('setting-default-breakable').setAttribute('aria-pressed',String(profile.breakable));
  $('default-chunk-row').hidden = !profile.breakable;
  document.querySelectorAll('#default-priority-seg [data-default-priority]').forEach(btn=>btn.classList.toggle('on',Number(btn.dataset.defaultPriority) === profile.priority));
  $('default-weekdays').innerHTML = WEEKDAY_LABELS.map((label,day)=>`<button type="button" class="schedule-chip${profile.allowedWeekdays.includes(day) ? ' on' : ''}" data-default-day="${day}" aria-pressed="${profile.allowedWeekdays.includes(day)}">${label}</button>`).join('');
  $('setting-default-time-start').value = profile.allowedTimeStart === null ? '' : minutesToTimeInput(profile.allowedTimeStart);
  $('setting-default-time-end').value = profile.allowedTimeEnd === null ? '' : minutesToTimeInput(profile.allowedTimeEnd);
  renderTagChips('default-places-chips',[],profile.locationIds,null,null,profile.anywhereAllowed,profile.locationTypes || []);
  renderDefaultTopicsChips();
}

function initialAddProfile(type,defaults = newItemDefaults(loadSortSettings(),type)){
  const places = normalizeLocationIds(defaults.locationIds,locationOptions());
  const placeTypes = typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(defaults.locationTypes) : [];
  return {
    defaults,
    repeatMode:'routine',
    conditionTrigger:'weather',
    conditionRadiusM:opportunityRadius({}),
    weatherProfileValue:'',
    weatherLocationId:'',
    showWeather:false,
    showWeatherAtLocation:false,
    target:defaults.target,
    dueDate:type === 'task' ? dateInputValue(defaultTaskDueDate(defaults)) : '',
    dueTime:'',
    priority:defaults.priority,
    durationMinutes:defaults.durationMinutes,
    breakable:defaults.breakable,
    minChunkMinutes:defaults.minChunkMinutes,
    autoMarkMode:defaults.autoMarkMode,
    autoMarkMinutes:defaults.autoMarkMinutes,
    topics:defaults.topics.slice(),
    locationIds:places,
    locationTypes:placeTypes,
    locationPrefs:{},
    anywhereAllowed:defaults.anywhereAllowed || (!places.length && !placeTypes.length)
  };
}

function captureAddDraftEdits(){
  const kind = addDraftKind();
  const current = readAddProfile();
  const baseline = addActiveBaseline || initialAddProfile(selectedType);
  if(kind === 'event'){
    if(current.durationMinutes !== baseline.durationMinutes){
      addSharedEdits.durationMinutes = current.durationMinutes;
    }
    const appt = typeof readAddAppointmentDraft === 'function' ? readAddAppointmentDraft() : null;
    if(appt){
      if(!addEventBaseline || appt.startDate !== addEventBaseline.startDate){
        addSharedEdits.date = appt.startDate;
      }
      if(!addEventBaseline || appt.startTime !== addEventBaseline.startTime){
        addSharedEdits.startTime = appt.startTime;
        if(appt.startTime && !Object.prototype.hasOwnProperty.call(addSharedEdits,'date') && appt.startDate){
          addSharedEdits.date = appt.startDate;
        }
      }
      addEventDraft = {
        repeat:appt.repeat,
        weekdays:appt.weekdays,
        weekdaysEdited:appt.weekdaysEdited,
        ordinalWeekdays:appt.ordinalWeekdays,
        until:appt.until,
        placeId:appt.placeId
      };
    }
    return;
  }
  for(const key of ADD_SHARED_PROFILE_KEYS){
    if(JSON.stringify(current[key]) !== JSON.stringify(baseline[key])){
      addSharedEdits[key] = cloneAddValue(current[key]);
    }
  }
  if(kind === 'task'){
    if(current.dueDate !== baseline.dueDate){
      addSharedEdits.date = current.dueDate;
    }
    if(current.dueTime !== baseline.dueTime){
      addSharedEdits.startTime = current.dueTime;
      if(current.dueTime && !Object.prototype.hasOwnProperty.call(addSharedEdits,'date') && current.dueDate){
        addSharedEdits.date = current.dueDate;
      }
    }
  }else if(kind === 'habit'){
    addHabitDraft = addHabitDraft || {};
    for(const key of ADD_HABIT_ONLY_KEYS){
      if(JSON.stringify(current[key]) !== JSON.stringify(baseline[key])){
        addHabitDraft[key] = cloneAddValue(current[key]);
      }
    }
  }
}

function resolveAddProfile(kind,type){
  const profile = initialAddProfile(type);
  if(kind === 'event')profile.durationMinutes = 60;
  for(const key of ADD_SHARED_PROFILE_KEYS){
    if(Object.prototype.hasOwnProperty.call(addSharedEdits,key)){
      profile[key] = cloneAddValue(addSharedEdits[key]);
    }
  }
  if(kind === 'task'){
    if(Object.prototype.hasOwnProperty.call(addSharedEdits,'date')){
      profile.dueDate = addSharedEdits.date;
    }
    if(Object.prototype.hasOwnProperty.call(addSharedEdits,'startTime')){
      profile.dueTime = addSharedEdits.startTime;
      if(profile.dueTime && !profile.dueDate)profile.dueDate = todayIso();
    }
  }else if(kind === 'habit' && addHabitDraft){
    for(const key of ADD_HABIT_ONLY_KEYS){
      if(Object.prototype.hasOwnProperty.call(addHabitDraft,key)){
        profile[key] = cloneAddValue(addHabitDraft[key]);
      }
    }
  }
  return profile;
}

function applyResolvedAddProfile(kind,type){
  const profile = resolveAddProfile(kind,type);
  addActiveBaseline = cloneAddValue(profile);
  if(kind === 'event' && typeof applyAddAppointmentDraft === 'function'){
    const chosenTime = Object.prototype.hasOwnProperty.call(addSharedEdits,'startTime') && addSharedEdits.startTime || '';
    const chosenDate = Object.prototype.hasOwnProperty.call(addSharedEdits,'date') && addSharedEdits.date || '';
    // A typed time without a date still means today, as it does for tasks.
    const fallback = defaultEventStart(chosenDate || (chosenTime ? todayIso() : ''));
    const startDate = fallback.startDate;
    const startTime = chosenTime || fallback.startTime;
    applyAddAppointmentDraft({...(addEventDraft || {}),startDate,startTime});
    addEventBaseline = {startDate,startTime};
  }
  applyAddProfile(profile);
}

let _addDeferredOptions = null;
let _addContentScrolled = false;
(function bindAddScrollTracker(){
  const content = document.querySelector('.add-content');
  if(!content || content.dataset.scrollTracked === '1')return;
  content.dataset.scrollTracked = '1';
  content.addEventListener('scroll',()=>{
    if(content.scrollTop > 0)_addContentScrolled = true;
  },{passive:true});
})();

function ensureAddOptionsHydrated(){
  const profile = _addDeferredOptions;
  if(!profile)return;
  _addDeferredOptions = null;
  if(typeof renderWeatherProfileSelect === 'function')renderWeatherProfileSelect('ting-weather-profile',profile.weatherProfileValue || '');
  if(typeof renderWeatherLocationSelect === 'function')renderWeatherLocationSelect('ting-weather-location',profile.weatherLocationId || '');
  $('ting-show-weather')?.setAttribute('aria-pressed',String(Boolean(profile.showWeather)));
  $('ting-show-weather-location')?.setAttribute('aria-pressed',String(Boolean(profile.showWeatherAtLocation)));
  if(typeof syncWeatherHabitLocationUi === 'function')syncWeatherHabitLocationUi();
  renderTagChips('ting-tag-chips',profile.topics,profile.locationIds,null,profile.locationPrefs,profile.anywhereAllowed,profile.locationTypes || []);
}

function readAddProfile(){
  const deferred = _addDeferredOptions;
  return {
    repeatMode:$('ting-repeat-mode').value,
    conditionTrigger:$('ting-condition-trigger').value,
    conditionRadiusM:readNearbyInput('ting-condition-radius'),
    weatherProfileValue:deferred ? (deferred.weatherProfileValue || '') : $('ting-weather-profile').value,
    weatherLocationId:deferred ? (deferred.weatherLocationId || '') : $('ting-weather-location').value,
    showWeather:deferred ? Boolean(deferred.showWeather) : $('ting-show-weather').getAttribute('aria-pressed') === 'true',
    showWeatherAtLocation:deferred ? Boolean(deferred.showWeatherAtLocation) : $('ting-show-weather-location').getAttribute('aria-pressed') === 'true',
    defaults:addActiveDefaults,
    target:targetFromRhythmParts($('ting-times').value,$('ting-days').value),
    dueDate:$('ting-due-date').value,
    dueTime:$('ting-due-time').value,
    priority:selectedAddPriority(),
    durationMinutes:clampDuration($('ting-duration').value),
    breakable:$('ting-breakable').getAttribute('aria-pressed') === 'true',
    minChunkMinutes:clampMinChunk($('ting-min-chunk').value),
    autoMarkMode:$('ting-completion-mode').value,
    autoMarkMinutes:normalizeAutoMark($('ting-auto-mark').value),
    topics:selectedAddTopics(),
    locationIds:selectedLocationIds(),
    locationTypes:typeof selectedLocationTypes === 'function' ? selectedLocationTypes() : [],
    locationPrefs:selectedLocationPrefs(),
    anywhereAllowed:selectedAnywhere()
  };
}

function syncAddEffortUi(){
  if(selectedType === 'task')syncTaskDueUi();
  $('ting-auto-mark-row').hidden = $('ting-completion-mode').value !== 'minutes';
  $('ting-chunk-row').hidden = $('ting-breakable').getAttribute('aria-pressed') !== 'true';
  const mode = $('ting-completion-mode').value;
  $('add-completion-hint').hidden = mode === 'manual';
  $('add-completion-hint').textContent = mode === 'manual' ? ''
    : mode === 'duration' ? 'Uses the scheduled end time.'
    : 'Minutes after the scheduled start.';
}

function applyAddProfile(profile){
  $('ting-repeat-mode').value = profile.repeatMode || 'routine';
  $('ting-condition-trigger').value = profile.conditionTrigger || 'weather';
  setNearbyInput('ting-condition-radius',opportunityRadius(profile));
  const moreHidden = Boolean($('add-more-options')?.hidden) && (profile.repeatMode || 'routine') !== 'opportunity';
  if(moreHidden){
    _addDeferredOptions = {
      weatherProfileValue:profile.weatherProfileValue || '',
      weatherLocationId:profile.weatherLocationId || '',
      showWeather:Boolean(profile.showWeather),
      showWeatherAtLocation:Boolean(profile.showWeatherAtLocation),
      topics:(profile.topics || []).slice(),
      locationIds:(profile.locationIds || []).slice(),
      locationTypes:(profile.locationTypes || []).slice(),
      locationPrefs:{...(profile.locationPrefs || {})},
      anywhereAllowed:Boolean(profile.anywhereAllowed)
    };
  }else{
    _addDeferredOptions = null;
    renderWeatherProfileSelect('ting-weather-profile',profile.weatherProfileValue || '');
    renderWeatherLocationSelect('ting-weather-location',profile.weatherLocationId || '');
    $('ting-show-weather').setAttribute('aria-pressed',String(Boolean(profile.showWeather)));
    $('ting-show-weather-location').setAttribute('aria-pressed',String(Boolean(profile.showWeatherAtLocation)));
    if(typeof syncWeatherHabitLocationUi === 'function')syncWeatherHabitLocationUi();
  }
  addActiveDefaults = {...profile.defaults};
  syncRhythm('ting',profile.target);
  $('ting-due-date').value = profile.dueDate;
  $('ting-due-time').value = profile.dueTime;
  $('ting-duration').value = profile.durationMinutes;
  if(typeof syncAddDurationPresets === 'function')syncAddDurationPresets();
  $('ting-min-chunk').value = profile.minChunkMinutes;
  $('ting-breakable').setAttribute('aria-pressed',String(profile.breakable));
  $('ting-completion-mode').value = profile.autoMarkMode;
  $('ting-auto-mark').value = profile.autoMarkMinutes ?? '';
  document.querySelectorAll('#ting-priority-seg .seg-opt').forEach(btn=>{
    const selected = Number(btn.dataset.priority) === profile.priority;
    btn.classList.toggle('on',selected);
    btn.setAttribute('aria-pressed',String(selected));
  });
  if(!moreHidden){
    renderTagChips('ting-tag-chips',profile.topics,profile.locationIds,null,profile.locationPrefs,profile.anywhereAllowed,profile.locationTypes || []);
  }
  const days = profile.defaults.allowedWeekdays;
  const dayText = days.length ? days.map(day=>WEEKDAY_LABELS[day]).join(', ') : 'any day';
  const start = profile.defaults.allowedTimeStart;
  const end = profile.defaults.allowedTimeEnd;
  const timeText = start === null && end === null ? 'any time' : `${start === null ? 'start of day' : minutesToTimeInput(start)}–${end === null ? 'end of day' : minutesToTimeInput(end)}`;
  $('add-defaults-summary').textContent = `${dayText} · ${timeText}`;
  syncAddEffortUi();
  syncAddTypeUi(selectedType);
  if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
}

function switchAddType(type){
  const previousKind = addDraftKind();
  const nextKind = type === 'event' ? 'event' : type === 'task' ? 'task' : 'habit';
  if(previousKind === nextKind && (nextKind === 'event' || selectedType === type))return;
  captureAddDraftEdits();
  addAppointmentMode = nextKind === 'event';
  selectedType = addAppointmentMode ? 'keepup' : type;
  applyResolvedAddProfile(nextKind,selectedType);
}

// Reset only for a fresh add/cancel. Type switches carry user edits forward.
function applyAddDefaults(){
  if(typeof familyResetAdd === 'function')familyResetAdd();
  // A fresh open (or completed/discard flow) always leaves batch mode.
  if(typeof exitBulkBatchMode === 'function')exitBulkBatchMode();
  resetAppointmentShortcut();
  if(_addContentScrolled){
    const content = document.querySelector('.add-content');
    if(content)content.scrollTop = 0;
    _addContentScrolled = false;
  }
  const settings = loadSortSettings();
  addSharedEdits = {};
  addHabitDraft = null;
  addEventDraft = null;
  addActiveBaseline = null;
  addEventBaseline = null;
  addSettingsReturn = false;
  $('ting-message').value = '';
  $('ting-emoji').value = '';
  if(typeof renderEmojiBgSwatches === 'function')renderEmojiBgSwatches('ting-emoji-bg','');
  $('add-topics-section').hidden = false;
  $('add-more-options').hidden = true;
  $('add-more-toggle').setAttribute('aria-expanded','false');
  document.querySelector('.add-weather-options').open = false;
  selectedType = settings.defaultType;
  document.querySelectorAll('#type-seg .seg-opt').forEach(btn=>btn.classList.toggle('on',selectedType === 'task' ? btn.dataset.v === 'task' : btn.dataset.v === 'keepup'));
  applyResolvedAddProfile(selectedType === 'task' ? 'task' : 'habit',selectedType);
  if(typeof clearEmojiSuggestion === 'function')clearEmojiSuggestion();
  if(typeof applyAddMinimalMode === 'function')applyAddMinimalMode();
}

let _settingsDeferredSections = null;
let _settingsSheetClean = false;
let _settingsSyncedKey = '';

(function bindSettingsDirtyTracker(){
  const sheet = $('settings-sheet');
  if(!sheet || sheet.dataset.cleanTracked === '1')return;
  sheet.dataset.cleanTracked = '1';
  const markDirty = ()=>{ _settingsSheetClean = false; };
  // A plain dismissal leaves the controls pristine. Retain the dirty flag
  // from any earlier edits, disclosures or search until the next open.
  sheet.addEventListener('click',event=>{
    if(event.target !== sheet && !event.target.closest('#settings-close'))markDirty();
  },{capture:true,passive:true});
  sheet.addEventListener('input',markDirty,{capture:true,passive:true});
  sheet.addEventListener('change',markDirty,{capture:true,passive:true});
  sheet.addEventListener('toggle',markDirty,{capture:true,passive:true});
})();

function settingsSyncStateKey(){
  let sortRaw = '';
  try{ sortRaw = localStorage.getItem(SORT_SETTINGS_KEY) || ''; }catch(_){}
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  const managers = `${Number(Boolean($('busy-manager-sheet')?.classList.contains('open')))}${Number(Boolean($('locations-manager-sheet')?.classList.contains('open')))}${Number(Boolean($('weather-manager-sheet')?.classList.contains('open')))}`;
  return `${rev}|${minimal ? 1 : 0}|${managers}|${sortRaw}`;
}

function ensureSettingsSectionHydrated(bodyId = 'all'){
  if(!_settingsDeferredSections || !_settingsDeferredSections.size)return;
  const targets = bodyId === 'all' ? [..._settingsDeferredSections] : (_settingsDeferredSections.has(bodyId) ? [bodyId] : []);
  if(!targets.length)return;
  let items = null;
  const getItems = ()=>items || (items = typeof loadReadonly === 'function' ? loadReadonly() : load());
  for(const id of targets){
    _settingsDeferredSections.delete(id);
    if(id === 'settings-calendar-body'){
      renderIgnoredCalendarItems(getItems(),sortSettings);
      renderCalendarImportControls(getItems());
    }else if(id === 'settings-topics-body'){
      renderTopicList();
    }else if(id === 'settings-prayer-body'){
      renderPrayerTimesControls();
    }else if(id === 'settings-defaults-body'){
      syncDefaultProfileControls();
      renderDefaultTopicsChips();
    }else if(id === 'settings-assistant-body'){
      if(typeof syncLocalAssistantControls === 'function')syncLocalAssistantControls();
    }else if(id === 'settings-cleanup-body'){
      updateSortSampleCount(getItems());
    }else if(id === 'settings-locations-body'){
      if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
    }
  }
}

function openSettingsSheet(){
  if(!_settingsSheetClean)resetSettingsSheetState();
  const key = settingsSyncStateKey();
  if(!(_settingsSheetClean && _settingsSyncedKey === key && _settingsDeferredSections !== null)){
    syncSettingsControls({lazySections:true});
  }
  openSheet('settings-sheet');
}

function openMinimalModeSettings(){
  openSettingsSheet();
  const toggle = document.querySelector('[data-setting-toggle="minimalMode"]');
  requestAnimationFrame(()=>{
    toggle?.scrollIntoView({block:'center',inline:'nearest'});
    toggle?.classList.add('detail-search-hit');
    setTimeout(()=>toggle?.classList.remove('detail-search-hit'),2400);
    toggle?.focus({preventScroll:true});
  });
}

function openAddSettings(section){
  // Leave the DOM draft intact, including weather, emoji and disclosure state.
  const kind = addDraftKind();
  captureAddDraftEdits();
  if(section === 'busy'){
    closeSheet('add-sheet');
    openBusyManager({fromAdd:true,onClose:()=>openSheet('add-sheet')});
    return;
  }
  if(section === 'weather' && typeof openWeatherManager === 'function'){
    closeSheet('add-sheet');
    openWeatherManager({
      fromAdd:true,
      onClose:()=>{
        applyResolvedAddProfile(addDraftKind(),selectedType);
        openSheet('add-sheet');
      }
    });
    return;
  }
  addSettingsReturn = true;
  _settingsSheetClean = false;
  defaultProfileKind = kind === 'task' ? 'task' : 'habit';
  closeSheet('add-sheet');
  resetSettingsSheetState();
  syncSettingsControls({lazySections:true});
  const body = $(section === 'defaults' ? 'settings-defaults-body' : section === 'weather' ? 'settings-weather-body' : 'settings-blocked-body');
  const head = document.querySelector(`[data-collapse-target="${body.id}"]`);
  ensureSettingsSectionHydrated(body.id);
  body.hidden = false;
  head.setAttribute('aria-expanded','true');
  $('settings-close').setAttribute('aria-label','back to new ' + (kind === 'task' ? 'task' : kind === 'event' ? 'event' : 'habit'));
  openSheet('settings-sheet');
  requestAnimationFrame(()=>head.scrollIntoView({block:'start'}));
}

function closeSettingsSheet(){
  closeSheet('settings-sheet');
  // City setup leaves the item draft mounted. Refresh its clock previews on
  // every return path, including backdrop dismissal, without re-rendering it.
  // On desktop Details lives in a permanent pane, without .sheet-wrap.open.
  if(detailIdx != null && ($('detail-sheet')?.classList.contains('open') || getPane()?.dataset.activeSheet === 'detail-sheet')){
    document.querySelectorAll('#detail-sheet .time-endpoint.is-dynamic').forEach(endpoint=>{
      if(endpoint.closest('.habit-option-row'))refreshHabitScheduleOptionEndpoint(endpoint);
      else if(endpoint.closest('#detail-appointment-editor') && typeof refreshAppointmentTimeEndpoint === 'function')refreshAppointmentTimeEndpoint(endpoint);
      else refreshTimeResolvedFor(endpoint);
    });
    // Editing a place or weather profile can add/remove the last condition
    // while the unsaved item fields themselves stay exactly the same.
    setDetailDirty();
  }
  if(!addSettingsReturn)return;
  addSettingsReturn = false;
  $('settings-close').setAttribute('aria-label','close settings');
  applyResolvedAddProfile(addDraftKind(),selectedType);
  openSheet('add-sheet');
}

// HYBRID: reset the settings sheet to its fresh-open defaults — collapse
// every collapsible section and drop any staged import. Called ONLY when the
// sheet opens (or after a wholesale replace like a reset/import). It must NOT
// run on every settings mutation, otherwise editing a field that lives inside
// an open section (blocked time, topics, defaults, …) would collapse that
// section out from under the user mid-edit.
function resetSettingsSheetState(){
  if(typeof setSettingsSearchOpen === 'function')setSettingsSearchOpen(false,false);
  document.querySelectorAll('#settings-sheet .settings-revealed').forEach(el=>el.classList.remove('settings-revealed'));
  document.querySelectorAll('#settings-sheet [data-settings-help-target]').forEach(button=>{
    const body = $(button.dataset.settingsHelpTarget);
    if(body)body.hidden = true;
    button.setAttribute('aria-expanded','false');
  });
  document.querySelectorAll('#settings-sheet .settings-disclosure').forEach(details=>{details.open = false;});
  pendingImportPayload = null;
  pendingCalendarEvents = null;
  const backupConfirm = $('backup-import-confirm');
  if(backupConfirm)backupConfirm.hidden = true;
  const backupStatus = $('backup-status');
  if(backupStatus)backupStatus.textContent = '';
  const clearConfirm = $('settings-clear-data-confirm');
  if(clearConfirm)clearConfirm.hidden = true;
  clearCalendarPdfPreview({keepStatus:false});
  document.querySelectorAll('.settings-collapse-head').forEach(head=>{
    const body = $(head.dataset.collapseTarget);
    if(body)body.hidden = true;
    head.setAttribute('aria-expanded','false');
  });
  _settingsSheetClean = true;
}

// HYBRID: sync settings UI from stored state
function syncSettingsControls(opts = {}){
  const lazy = Boolean(opts.lazySections);
  sortSettings = loadSortSettings();
  const deferred = lazy ? new Set() : null;
  _settingsDeferredSections = deferred;
  let items = null;
  const getItems = ()=>items || (items = typeof loadReadonly === 'function' ? loadReadonly() : load());
  const deferIfHidden = id=>{
    if(!lazy)return false;
    const el = $(id);
    if(el && el.hidden){ deferred.add(id); return true; }
    return false;
  };
  syncCardDetailControls();
  const resetConfirm = $('settings-reset-confirm');
  if(resetConfirm)resetConfirm.hidden = true;
  if(!deferIfHidden('settings-cleanup-body'))updateSortSampleCount(getItems());
  if(!deferIfHidden('settings-topics-body'))renderTopicList();
  if(!deferIfHidden('settings-calendar-body')){
    renderIgnoredCalendarItems(getItems(),sortSettings);
    renderCalendarImportControls(getItems());
  }
  renderBlockedTimeControls({ includeManager: Boolean($('busy-manager-sheet')?.classList.contains('open')) });
  renderLocationControls({ includeManager: Boolean($('locations-manager-sheet')?.classList.contains('open')) });
  if(typeof renderWeatherControls === 'function')renderWeatherControls({ includeManager: Boolean($('weather-manager-sheet')?.classList.contains('open')) });
  if(!deferIfHidden('settings-locations-body') && typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
  document.querySelectorAll('#default-type-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.defaultType === sortSettings.defaultType);
  });
  const travelMode = normalizeTravelMode(sortSettings.defaultTravelMode);
  document.querySelectorAll('#travel-mode-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.travelMode === travelMode);
  });
  if(!deferIfHidden('settings-prayer-body'))renderPrayerTimesControls();
  const agendaTimeMode = normalizeAgendaTimeMode(sortSettings.showAgendaTimesOnCards);
  document.querySelectorAll('#agenda-time-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.segValue === agendaTimeMode);
  });
  document.querySelectorAll('[data-setting-toggle]').forEach(btn=>{
    btn.setAttribute('aria-pressed',String(Boolean(sortSettings[btn.dataset.settingToggle])));
  });
  if(!deferIfHidden('settings-defaults-body')){
    syncDefaultProfileControls();
    renderDefaultTopicsChips();
  }
  document.querySelectorAll('#font-scale-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.segValue === sortSettings.fontScale);
  });
  document.querySelectorAll('#theme-mode-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',btn.dataset.segValue === sortSettings.themeMode);
  });
  document.querySelectorAll('#color-palette-picker [data-palette-value]').forEach(btn=>{
    btn.setAttribute('aria-pressed',String(btn.dataset.paletteValue === sortSettings.colorPalette));
  });
  const taskRetention = normalizeCompletedTaskRetentionDays(sortSettings.completedTaskRetentionDays);
  document.querySelectorAll('#completed-task-retention-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',parseInt(btn.dataset.segValue,10) === taskRetention);
  });
  const logKeep = normalizeHabitLogKeepCount(sortSettings.habitLogKeepCount);
  document.querySelectorAll('#habit-log-keep-seg .seg-opt').forEach(btn=>{
    btn.classList.toggle('on',parseInt(btn.dataset.segValue,10) === logKeep);
  });
  syncHomeCityStatus();
  if(!lazy)applyAppearanceSettings();
  if(!deferIfHidden('settings-assistant-body') && typeof syncLocalAssistantControls === 'function')syncLocalAssistantControls();
  _settingsSyncedKey = lazy ? settingsSyncStateKey() : '';
}
