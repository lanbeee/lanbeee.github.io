// ─────────────────────────────────────────────────────────────────────────
// STORAGE — IMPURE (touches localStorage). Swappable via js/storage.js.
// In the RN port these functions move into src/data/storage.ts backed by MMKV;
// the rest of the file (pure helpers below) ports verbatim.
// ─────────────────────────────────────────────────────────────────────────

const _defaultStorageRead = typeof Storage !== 'undefined' ? Storage.read : null;
let _loadCache = null;
let _sortSettingsCache = { raw: undefined, forcedFast: undefined, base: null };
let _agendaOptimizerPreloaded = false;

function _cloneJson(value){
  if(value === null || typeof value !== 'object')return value;
  if(Array.isArray(value)){
    const len = value.length;
    const out = new Array(len);
    for(let i = 0; i < len; i++)out[i] = _cloneJson(value[i]);
    return out;
  }
  const out = {};
  const keys = Object.keys(value);
  for(let i = 0; i < keys.length; i++){
    const k = keys[i];
    const cloned = _cloneJson(value[k]);
    if(k === '__proto__'){
      Object.defineProperty(out,k,{value:cloned,enumerable:true,writable:true,configurable:true});
    }else out[k] = cloned;
  }
  return out;
}

function load(){
  const canCache = typeof localStorage !== 'undefined'
    && typeof Storage !== 'undefined' && Storage.read === _defaultStorageRead;
  const now = Date.now();
  let raw;
  if(canCache){
    try{ raw = localStorage.getItem(KEY); }catch(_){}
    if(raw !== undefined && _loadCache?.raw === raw && now >= _loadCache.loadedAt && now < _loadCache.expiresAt){
      return _cloneJson(_loadCache.data);
    }
  }
  const stored = Storage.read(KEY) || [];
  const data = normalize(stored);
  // Legacy records need a saved ID before a retained agenda can follow them
  // across edits. Persist only that migration; leave other raw fields intact.
  if(stored.some(h=>!cleanHabitId(h.hid))){
    try{
      Storage.write(KEY,stored.map((h,i)=>cleanHabitId(h.hid) ? h : {...h,hid:data[i].hid}));
      bumpPlannerDataRevision();
      if(canCache)raw = localStorage.getItem(KEY);
    }catch{ raw = undefined; }
  }
  if(raw === undefined)return data;
  // Bare timestamp logs become actual logs at their time. A legacy event
  // also gains a completion once its time is in the past.
  let expiresAt = Infinity;
  stored.forEach((h,i)=>{
    const eventTime = data[i].eventTime;
    if(h.type === 'event' && eventTime >= now)expiresAt = Math.min(expiresAt,eventTime + 1);
    if(!Array.isArray(h.logs))return;
    for(const log of h.logs){
      if(typeof log === 'number' && log > now)expiresAt = Math.min(expiresAt,log);
    }
  });
  _loadCache = {raw,data,loadedAt:now,expiresAt};
  return _cloneJson(data);
}

// Read-only variant of load() for hot render/open paths that never mutate
// returned records. Avoids deep-cloning the entire library and log history.
function loadReadonly(){
  const canCache = typeof localStorage !== 'undefined'
    && typeof Storage !== 'undefined' && Storage.read === _defaultStorageRead;
  if(canCache){
    const now = Date.now();
    let raw;
    try{ raw = localStorage.getItem(KEY); }catch(_){}
    if(raw !== undefined && _loadCache?.raw === raw && now >= _loadCache.loadedAt && now < _loadCache.expiresAt){
      return _loadCache.data;
    }
    const fresh = load();
    return (_loadCache && _loadCache.raw === raw) ? _loadCache.data : fresh;
  }
  return load();
}

// Test/debug override: `?planner=fast` exercises the whole app without loading
// or calling GLPK. It is intentionally sessionless—the user's saved optimizer
// preference is untouched when the query parameter is removed.
function agendaPlannerForcedFast(){
  try{
    return typeof location !== 'undefined'
      && new URLSearchParams(location.search).get('planner') === 'fast';
  }catch{
    return false;
  }
}

// Workers (and dynamic import of the solver) are blocked on file://. Main-thread
// GLPK preload only pays off in that fallback; otherwise the worker warms its own.
function agendaPlannerWorkerAvailable(){
  try{
    if(typeof Worker !== 'function')return false;
    if(typeof location !== 'undefined' && location.protocol === 'file:')return false;
    return true;
  }catch{
    return false;
  }
}

// Bumped whenever persisted planner inputs change. Combined with a cheap live
// location/travel signature (see homePlannerDirtyKey) so background refreshes
// can skip a full replan when only the wall-clock minute bucket moved.
// Persisted so disk-cache keys survive cold open after the first save of the day.
const PLANNER_REVISION_KEY = 'tings_planner_revision_v1';
let _plannerDataRevision = (()=>{
  try{
    const n = Number(localStorage.getItem(PLANNER_REVISION_KEY));
    return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
  }catch{
    return 0;
  }
})();
function bumpPlannerDataRevision(){
  _plannerDataRevision += 1;
  try{ localStorage.setItem(PLANNER_REVISION_KEY,String(_plannerDataRevision)); }catch(_){}
  if(typeof endPlannerSolveCaches === 'function'){
    try{ endPlannerSolveCaches(); }catch(_){}
  }
  return _plannerDataRevision;
}
function plannerDataRevision(){
  return _plannerDataRevision;
}

// ?perf=1 — console.table phase timings for cold-open / planner work.
function plannerPerfEnabled(){
  try{
    return typeof location !== 'undefined'
      && new URLSearchParams(location.search).get('perf') === '1';
  }catch{
    return false;
  }
}
const _plannerPerfMarks = [];
let _plannerPerfTryPlace = 0;
function plannerPerfMark(name){
  if(!plannerPerfEnabled())return;
  try{
    if(typeof performance !== 'undefined' && performance.mark)performance.mark(name);
  }catch(_){}
  _plannerPerfMarks.push({name,t:typeof performance !== 'undefined' ? performance.now() : Date.now()});
  // Bound growth in long ?perf=1 sessions.
  if(_plannerPerfMarks.length > 200)_plannerPerfMarks.splice(0,_plannerPerfMarks.length - 100);
}
function plannerPerfCountTryPlace(){
  _plannerPerfTryPlace += 1;
}
function plannerPerfResetTryPlace(){
  _plannerPerfTryPlace = 0;
}
function plannerPerfDump(label = 'planner'){
  if(!plannerPerfEnabled())return;
  const rows = [];
  for(let i = 1;i < _plannerPerfMarks.length;i += 1){
    rows.push({
      phase:_plannerPerfMarks[i].name,
      ms:Math.round((_plannerPerfMarks[i].t - _plannerPerfMarks[i - 1].t) * 10) / 10
    });
  }
  if(_plannerPerfTryPlace)rows.push({phase:'tryPlaceOnDay_calls',ms:_plannerPerfTryPlace});
  try{ console.table(rows); }catch(_){ console.log(label,rows); }
}

// PURE: creation profiles share field semantics, but never share mutable state.
function normalizeNewItemDefaults(raw = {}){
  const autoMarkMinutes = normalizeAutoMark(raw.autoMarkMinutes);
  return {
    target:clampRhythmValue(raw.target ?? 7),
    priority:clampPriority(raw.priority ?? DEFAULT_PRIORITY),
    durationMinutes:clampDuration(raw.durationMinutes),
    earlyWindowDays:clampFlexibility(raw.earlyWindowDays),
    delayAllowanceDays:clampDelayAllowance(raw.delayAllowanceDays),
    breakable:Boolean(raw.breakable),
    minChunkMinutes:clampMinChunk(raw.minChunkMinutes),
    topics:normalizeTopics(raw.topics),
    autoMarkMode:['manual','duration','minutes'].includes(raw.autoMarkMode)
      ? raw.autoMarkMode : (autoMarkMinutes !== null ? 'minutes' : 'manual'),
    autoMarkMinutes,
    dueDateMode:['none','today','tomorrow'].includes(raw.dueDateMode) ? raw.dueDateMode : 'none',
    allowedWeekdays:normalizeAllowedWeekdays(raw.allowedWeekdays),
    allowedTimeStart:normalizeTimeMinutes(raw.allowedTimeStart),
    allowedTimeEnd:normalizeTimeMinutes(raw.allowedTimeEnd),
    locationIds:normalizeLocationIds(raw.locationIds),
    locationTypes:typeof normalizeLocationTypes === 'function' ? normalizeLocationTypes(raw.locationTypes) : [],
    anywhereAllowed:raw.anywhereAllowed !== false
  };
}

function newItemDefaults(settings,type){
  const habit = {};
  for(const key of ['target','priority','durationMinutes','earlyWindowDays','delayAllowanceDays',
    'breakable','minChunkMinutes','topics','autoMarkMode','autoMarkMinutes','allowedWeekdays',
    'allowedTimeStart','allowedTimeEnd','locationIds','locationTypes','anywhereAllowed']){
    habit[key] = settings['default' + key[0].toUpperCase() + key.slice(1)];
  }
  const normalized = normalizeNewItemDefaults(habit);
  return type === 'task' ? normalizeNewItemDefaults(settings.taskDefaults || normalized) : normalized;
}

function normalizeCreationSettings(settings){
  // Old backups may specify minutes without the newer mode field.
  if(settings.defaultAutoMarkMode == null){
    settings.defaultAutoMarkMode = settings.defaultAutoMarkMinutes != null ? 'minutes' : 'manual';
  }
  const habit = newItemDefaults(settings,'keepup');
  settings.taskDefaults = normalizeNewItemDefaults(settings.taskDefaults || habit);
  for(const key of Object.keys(habit)){
    if(key === 'dueDateMode')continue;
    settings['default' + key[0].toUpperCase() + key.slice(1)] = habit[key];
  }
  settings.defaultType = ['keepup','reduce','zero','task'].includes(settings.defaultType) ? settings.defaultType : 'keepup';
}

function defaultAutoMarkMinutes(profile,durationMinutes = profile.durationMinutes){
  return profile.autoMarkMode === 'duration' ? durationMinutes
    : profile.autoMarkMode === 'minutes' ? profile.autoMarkMinutes : null;
}

function defaultTaskDueDate(profile,now = Date.now()){
  if(profile.dueDateMode === 'none')return null;
  const day = new Date(now);
  if(profile.dueDateMode === 'tomorrow')day.setDate(day.getDate() + 1);
  return dayStart(day.getTime());
}

// Card presets only change annotations; the planner never reads these fields.
const CARD_DETAIL_KEYS = [
  'showPinnedOnCards','showTaskDateOnCards','showPlansOnCards',
  'showDayScheduleOnCards','showTimeWindowOnCards','showSnoozedUntilOnCards',
  'showDurationOnCards','showRepetitionOnCards','showFlexibilityOnCards',
  'showTopicsOnCards','showLocationOnCards','showRemindersOnCards',
  'showStatusOnCards','showEarlyOnCards','showCueOnCards','showOrderPillsOnCards'
];
function cardDetailPatch(mode,settings = {}){
  if(!['simple','detailed','custom'].includes(mode))return null;
  const custom = settings.customCardDetails || settings;
  const detailedExtras = ['showDayScheduleOnCards','showTimeWindowOnCards',
    'showDurationOnCards','showTopicsOnCards','showLocationOnCards'];
  return Object.fromEntries(CARD_DETAIL_KEYS.map(key=>[
    key,mode === 'custom' && typeof custom[key] === 'boolean' ? custom[key]
      : Boolean(DEFAULT_SORT_SETTINGS[key]) || (mode === 'detailed' && detailedExtras.includes(key))
  ]));
}
function normalizeCardDetails(settings){
  if(!['simple','detailed','custom'].includes(settings.cardDetailLevel))settings.cardDetailLevel = 'simple';
  if(settings.cardDetailLevel === 'custom'){
    // Snapshot edits so switching through a preset does not lose custom choices.
    settings.customCardDetails = cardDetailPatch('custom',{...settings,customCardDetails:null});
  }else if(settings.customCardDetails){
    settings.customCardDetails = cardDetailPatch('custom',settings);
  }
  Object.assign(settings,cardDetailPatch(settings.cardDetailLevel,settings));
  settings.showSampleOnCards = true;
}

function loadSortSettings(){
  try{
    const forcedFast = agendaPlannerForcedFast();
    const canCache = typeof localStorage !== 'undefined'
      && typeof Storage !== 'undefined' && Storage.read === _defaultStorageRead;
    let raw;
    if(canCache){
      try{ raw = localStorage.getItem(SORT_SETTINGS_KEY); }catch(_){ raw = undefined; }
      if(raw !== undefined && raw === _sortSettingsCache.raw
        && forcedFast === _sortSettingsCache.forcedFast && _sortSettingsCache.base){
        const cached = _cloneJson(_sortSettingsCache.base);
        if(typeof weatherPlannerContext === 'function')cached._weatherContext = weatherPlannerContext(cached);
        return cached;
      }
    }
    const saved = Storage.read(SORT_SETTINGS_KEY) || {};
    const migrated = saved && !saved.preset && Object.keys(saved).length ? {...saved,preset:'custom'} : saved;
    const merged = {...DEFAULT_SORT_SETTINGS,...SORT_PRESETS.todayFirst,...migrated,preset:'todayFirst'};
    // v2 makes model-first routing the default for existing installs too. Once
    // the user changes the toggle, updateSortSetting persists this version and
    // Natural-language routing is always model-first. Keep the persisted keys
    // only so older backups continue to import cleanly.
    merged.localAssistantModelOnly = true;
    merged.localAssistantRoutingVersion = 3;
    // Old defaults were saved alongside ordinary planner settings, even when
    // the assistant had never been set up. Give those installs Needle too,
    // while retaining active or explicitly configured local servers.
    if(!saved.localAssistantSetupVersion && saved.localAssistantProvider === 'auto'
      && !saved.localAssistant && !saved.localAssistantUrl && !saved.localAssistantModel){
      merged.localAssistantProvider = 'needle';
    }
    // v2 enables Needle 3 on installs that never configured an assistant.
    // A chosen server (provider, address, or model) or a later explicit
    // toggle — setupVersion 2 persists after the first save — keeps its state.
    if(saved.localAssistantSetupVersion !== 2
      && !saved.localAssistantUrl && !saved.localAssistantModel
      && normalizeLocalAssistantProvider(merged.localAssistantProvider) === 'needle'){
      merged.localAssistant = true;
    }
    merged.localAssistantSetupVersion = 2;
    if(saved && !Object.prototype.hasOwnProperty.call(saved,'stopMode')){
      merged.stopMode = saved.keepStopsQuiet ? 'quiet' : DEFAULT_SORT_SETTINGS.stopMode;
    }
    delete merged.keepStopsQuiet;
    delete merged.requireConfirm;
    delete merged.focusSearchOnOpen;
    delete merged.showWeekOnHome;
    delete merged.homeExtraMode;
    // Agenda inclusion and planned-item promotion are always enabled.
    for(const key of ['plansFirst','showScheduledTasksInAgenda','showDueTasksInAgenda','showPlannedItemsInAgenda','showDueHabitsInAgenda'])delete merged[key];
    merged.reminders = false;
    merged.topics = normalizeTopics(merged.topics);
    merged.locations = normalizeLocationRegistry(merged.locations);
    merged.travel = normalizeTravelCache(merged.travel);
    merged.defaultTravelMode = normalizeTravelMode(merged.defaultTravelMode);
    merged.mapBaseLayer = merged.mapBaseLayer === 'satellite' ? 'satellite' : 'street';
    merged.prayerMethod = normalizePrayerMethod(merged.prayerMethod);
    merged.prayerMadhab = normalizePrayerMadhab(merged.prayerMadhab);
    merged.lastKnownLocationId = cleanLocationId(merged.lastKnownLocationId) || null;
    merged.locationOptIn = Boolean(merged.locationOptIn);
    merged.pinnedLocationId = cleanLocationId(merged.pinnedLocationId) || null;
    merged.availabilityMinutes = normalizeAvailability(merged.availabilityMinutes);
    merged.availabilityOverrides = normalizeAvailabilityOverrides(merged.availabilityOverrides);
    merged.blockedTimes = normalizeBlockedTimes(merged.blockedTimes);
    merged.cancelledBlocks = normalizeCancelledBlocks(merged.cancelledBlocks);
    merged.blockedTimeOverrides = normalizeBlockedTimeOverrides(merged.blockedTimeOverrides);
    merged.calendarCreditHabitId = (typeof cleanHabitId === 'function' ? cleanHabitId(merged.calendarCreditHabitId) : '') || null;
    merged.calendarIgnores = normalizeCalendarIgnores(merged.calendarIgnores);
    merged.calendarAllDayMode = normalizeCalendarAllDayMode(merged.calendarAllDayMode);
    // Cleanup used to be on for everyone. A saved 7 or 30 is that old default,
    // not a choice, and history cannot be brought back once it is trimmed.
    if(Object.keys(saved).length && saved.retentionVersion !== 2){
      if(Number(merged.completedTaskRetentionDays) === 7)merged.completedTaskRetentionDays = 0;
      if(Number(merged.habitLogKeepCount) === 30)merged.habitLogKeepCount = 0;
    }
    merged.retentionVersion = 2;
    merged.completedTaskRetentionDays = normalizeCompletedTaskRetentionDays(merged.completedTaskRetentionDays);
    merged.habitLogKeepCount = normalizeHabitLogKeepCount(merged.habitLogKeepCount);
    merged.lastRetentionCleanupAt = normalizeRetentionCleanupAt(merged.lastRetentionCleanupAt);
    merged.defaultPriority = clampPriority(merged.defaultPriority);
    merged.defaultDurationMinutes = clampDuration(merged.defaultDurationMinutes);
    const savedEarlyDefault = Object.prototype.hasOwnProperty.call(saved,'defaultEarlyWindowDays')
      ? saved.defaultEarlyWindowDays
      : saved.defaultFlexibilityDays;
    merged.defaultEarlyWindowDays = clampFlexibility(
      savedEarlyDefault != null ? savedEarlyDefault : merged.defaultEarlyWindowDays
    );
    merged.defaultDelayAllowanceDays = clampDelayAllowance(merged.defaultDelayAllowanceDays);
    delete merged.defaultFlexibilityDays;
    merged.defaultBreakable = Boolean(merged.defaultBreakable);
    merged.defaultMinChunkMinutes = clampMinChunk(merged.defaultMinChunkMinutes);
    merged.defaultTopics = normalizeTopics(merged.defaultTopics);
    merged.defaultAutoMarkMinutes = Number.isFinite(merged.defaultAutoMarkMinutes) && merged.defaultAutoMarkMinutes >= 0 ? Math.round(merged.defaultAutoMarkMinutes) : null;
    if(!Object.prototype.hasOwnProperty.call(saved,'defaultAutoMarkMode'))merged.defaultAutoMarkMode = null;
    normalizeCreationSettings(merged);
    // Calm-card defaults: fresh installs get the quieter card (no insight
    // decorations, no compact rows). An install saved before the default
    // flipped has settings on disk without these keys — keep the fuller look
    // it already had. Saved explicit values always win.
    const legacyCalmDefault = key => Boolean(saved && Object.keys(saved).length
      && !Object.prototype.hasOwnProperty.call(saved,key));
    merged.showAgendaTimesOnCards = normalizeAgendaTimeMode(merged.showAgendaTimesOnCards);
    merged.showTrailOnCards = legacyCalmDefault('showTrailOnCards') || Boolean(merged.showTrailOnCards);
    // Minimal mode is opt-in: the default is the fuller surface, and a saved
    // explicit value always wins (see config.js minimalMode).
    merged.minimalMode = Boolean(merged.minimalMode);
    merged.showTodayStats = Boolean(merged.showTodayStats);
    merged.colorPalette = ['default','neutral','sage','sky','lavender','sand'].includes(merged.colorPalette) ? merged.colorPalette : 'default';
    merged.soundEffects = merged.soundEffects !== false;
    merged.compactMode = legacyCalmDefault('compactMode') || Boolean(merged.compactMode);
    merged.fontScale = ['small','medium','large'].includes(merged.fontScale) ? merged.fontScale : 'medium';
    merged.themeMode = ['light','dark','system'].includes(merged.themeMode) ? merged.themeMode : 'system';
    merged.homeCityName = typeof merged.homeCityName === 'string' ? merged.homeCityName.trim() : '';
    merged.homeCityLat = Number.isFinite(merged.homeCityLat) ? merged.homeCityLat : null;
    merged.homeCityLng = Number.isFinite(merged.homeCityLng) ? merged.homeCityLng : null;
    merged.homeCityCountry = typeof merged.homeCityCountry === 'string'
      ? merged.homeCityCountry.trim().toUpperCase().slice(0,2) : '';
    merged.weatherTempUnit = typeof normalizeWeatherTempUnit === 'function'
      ? normalizeWeatherTempUnit(merged.weatherTempUnit) : 'auto';
    merged.weatherPrecipUnit = typeof normalizeWeatherPrecipUnit === 'function'
      ? normalizeWeatherPrecipUnit(merged.weatherPrecipUnit) : 'auto';
    merged.weatherWindUnit = typeof normalizeWeatherWindUnit === 'function'
      ? normalizeWeatherWindUnit(merged.weatherWindUnit) : 'auto';
    merged.weatherProfiles = typeof normalizeWeatherProfiles === 'function'
      ? normalizeWeatherProfiles(merged.weatherProfiles) : [];
    merged.showWeatherTemperatureRanges = Boolean(merged.showWeatherTemperatureRanges);
    merged.showWeatherOnBusyTimes = Boolean(merged.showWeatherOnBusyTimes);
    merged.showWeatherOnTravel = merged.showWeatherOnTravel !== false;
    delete merged.showWeatherOnHabits;
    delete merged.showWeatherOnTasks;
    // Migrate legacy prayer-city fields into home city.
    if(!merged.homeCityName && typeof merged.prayerCityName === 'string' && merged.prayerCityName.trim()){
      merged.homeCityName = merged.prayerCityName.trim();
      merged.homeCityLat = Number.isFinite(merged.prayerCityLat) ? merged.prayerCityLat : null;
      merged.homeCityLng = Number.isFinite(merged.prayerCityLng) ? merged.prayerCityLng : null;
    }
    if(!Number.isFinite(merged.homeCityLat) && Number.isFinite(merged.prayerCityLat) && Number.isFinite(merged.prayerCityLng)){
      merged.homeCityLat = merged.prayerCityLat;
      merged.homeCityLng = merged.prayerCityLng;
      if(!merged.homeCityName)merged.homeCityName = typeof merged.prayerCityName === 'string' ? merged.prayerCityName.trim() : '';
    }
    delete merged.prayerCityName;
    delete merged.prayerCityLat;
    delete merged.prayerCityLng;
    merged.prayerIslamicNames = Boolean(merged.prayerIslamicNames);
    merged.localAssistant = Boolean(merged.localAssistant);
    merged.localAssistantProvider = typeof normalizeLocalAssistantProvider === 'function'
      ? normalizeLocalAssistantProvider(merged.localAssistantProvider) : 'needle';
    merged.localAssistantUrl = typeof normalizeLocalAssistantUrl === 'function'
      ? normalizeLocalAssistantUrl(merged.localAssistantUrl) : '';
    merged.localAssistantModel = typeof normalizeLocalAssistantModel === 'function'
      ? normalizeLocalAssistantModel(merged.localAssistantModel) : '';
    merged.localAssistantFallback = typeof normalizeLocalAssistantFallback === 'function'
      ? normalizeLocalAssistantFallback(merged.localAssistantFallback) : 'auto';
    merged.localAssistantFallbackModel = typeof normalizeLocalAssistantFallbackModel === 'function'
      ? normalizeLocalAssistantFallbackModel(merged.localAssistantFallbackModel) : '';
    merged.localAssistantDebug = Boolean(merged.localAssistantDebug);
    merged.agendaOptimizer = agendaPlannerForcedFast()
      ? false
      : Boolean(merged.agendaOptimizer);
    merged.agendaScoreWeights = normalizeAgendaScoreWeights(merged.agendaScoreWeights);
    // Worker-only location hints are request-scoped. Older builds could leave
    // them in saved settings, making a stale GPS coordinate look live forever.
    delete merged._plannerCurrentCoord;
    delete merged._plannerLiveLocationId;
    delete merged._weatherContext;
    normalizeCardDetails(merged);
    if(canCache && raw !== undefined){
      _sortSettingsCache = { raw, forcedFast, base: _cloneJson(merged) };
    }
    if(typeof weatherPlannerContext === 'function')merged._weatherContext = weatherPlannerContext(merged);
    // Prefer worker-side GLPK warm. Main-thread preload only when workers cannot run.
    if(!_agendaOptimizerPreloaded && merged.agendaOptimizer && typeof preloadAgendaOptimizer === 'function'
      && typeof agendaPlannerWorkerAvailable === 'function' && !agendaPlannerWorkerAvailable()){
      _agendaOptimizerPreloaded = true;
      try{ preloadAgendaOptimizer(); }catch(_){}
    }
    return merged;
  }catch{
    return {
      ...DEFAULT_SORT_SETTINGS,
      agendaOptimizer:agendaPlannerForcedFast()
        ? false
        : Boolean(DEFAULT_SORT_SETTINGS.agendaOptimizer)
    };
  }
}

function saveSortSettings(settings){
  const cloneTracked = typeof onCloneSettingsSaved === 'function' && !globalThis.TingsNative?.isHeadless
    && (cloneEdits() || (typeof replicaEnrollmentActive === 'function' && replicaEnrollmentActive()));
  const beforeCloneSave = cloneTracked ? loadSortSettings() : null;
  const next = {...DEFAULT_SORT_SETTINGS,...SORT_PRESETS.todayFirst,...settings,preset:'todayFirst'};
  if(!Object.prototype.hasOwnProperty.call(settings,'defaultAutoMarkMode'))next.defaultAutoMarkMode = null;
  delete next.keepStopsQuiet;
  delete next.showWeekOnHome;
  delete next.homeExtraMode;
  // Agenda inclusion and planned-item promotion are always enabled.
  for(const key of ['plansFirst','showScheduledTasksInAgenda','showDueTasksInAgenda','showPlannedItemsInAgenda','showDueHabitsInAgenda'])delete next[key];
  next.reminders = false;
  next.topics = normalizeTopics(next.topics);
  next.locations = normalizeLocationRegistry(next.locations);
  next.travel = normalizeTravelCache(next.travel);
  next.defaultTravelMode = normalizeTravelMode(next.defaultTravelMode);
  next.mapBaseLayer = next.mapBaseLayer === 'satellite' ? 'satellite' : 'street';
  next.prayerMethod = normalizePrayerMethod(next.prayerMethod);
  next.prayerMadhab = normalizePrayerMadhab(next.prayerMadhab);
  next.lastKnownLocationId = cleanLocationId(next.lastKnownLocationId) || null;
  next.locationOptIn = Boolean(next.locationOptIn);
  next.pinnedLocationId = cleanLocationId(next.pinnedLocationId) || null;
  next.availabilityMinutes = normalizeAvailability(next.availabilityMinutes);
  next.availabilityOverrides = normalizeAvailabilityOverrides(next.availabilityOverrides);
  next.blockedTimes = normalizeBlockedTimes(next.blockedTimes);
  next.cancelledBlocks = normalizeCancelledBlocks(next.cancelledBlocks);
  next.blockedTimeOverrides = normalizeBlockedTimeOverrides(next.blockedTimeOverrides);
  next.calendarCreditHabitId = (typeof cleanHabitId === 'function' ? cleanHabitId(next.calendarCreditHabitId) : '') || null;
  next.calendarIgnores = normalizeCalendarIgnores(next.calendarIgnores);
  next.calendarAllDayMode = normalizeCalendarAllDayMode(next.calendarAllDayMode);
  // Restoring an older backup must not switch cleanup back on.
  if(settings.retentionVersion !== 2 && Number(next.completedTaskRetentionDays) === 7)next.completedTaskRetentionDays = 0;
  if(settings.retentionVersion !== 2 && Number(next.habitLogKeepCount) === 30)next.habitLogKeepCount = 0;
  next.retentionVersion = 2;
  next.completedTaskRetentionDays = normalizeCompletedTaskRetentionDays(next.completedTaskRetentionDays);
  next.habitLogKeepCount = normalizeHabitLogKeepCount(next.habitLogKeepCount);
  next.lastRetentionCleanupAt = normalizeRetentionCleanupAt(next.lastRetentionCleanupAt);
  next.defaultPriority = clampPriority(next.defaultPriority);
  next.defaultDurationMinutes = clampDuration(next.defaultDurationMinutes);
  next.defaultEarlyWindowDays = clampFlexibility(
    next.defaultEarlyWindowDays != null ? next.defaultEarlyWindowDays : next.defaultFlexibilityDays
  );
  next.defaultDelayAllowanceDays = clampDelayAllowance(next.defaultDelayAllowanceDays);
  delete next.defaultFlexibilityDays;
  next.defaultBreakable = Boolean(next.defaultBreakable);
  next.defaultMinChunkMinutes = clampMinChunk(next.defaultMinChunkMinutes);
  next.defaultTopics = normalizeTopics(next.defaultTopics);
  next.defaultAutoMarkMinutes = Number.isFinite(next.defaultAutoMarkMinutes) && next.defaultAutoMarkMinutes >= 0 ? Math.round(next.defaultAutoMarkMinutes) : null;
  normalizeCreationSettings(next);
  next.showAgendaTimesOnCards = normalizeAgendaTimeMode(next.showAgendaTimesOnCards);
  next.showTrailOnCards = next.showTrailOnCards !== false;
  next.minimalShowTrailOnCards = Boolean(next.minimalShowTrailOnCards);
  next.minimalShowAgendaTimeOnCards = Boolean(next.minimalShowAgendaTimeOnCards);
  next.minimalShowCueOnCards = next.minimalShowCueOnCards !== false;
  next.minimalMode = Boolean(next.minimalMode);
  next.showTodayStats = Boolean(next.showTodayStats);
  next.colorPalette = ['default','neutral','sage','sky','lavender','sand'].includes(next.colorPalette) ? next.colorPalette : 'default';
  next.soundEffects = next.soundEffects !== false;
  next.compactMode = Boolean(next.compactMode);
  next.fontScale = ['small','medium','large'].includes(next.fontScale) ? next.fontScale : 'medium';
  next.themeMode = ['light','dark','system'].includes(next.themeMode) ? next.themeMode : 'system';
  next.homeCityName = typeof next.homeCityName === 'string' ? next.homeCityName.trim() : '';
  next.homeCityLat = Number.isFinite(next.homeCityLat) ? next.homeCityLat : null;
  next.homeCityLng = Number.isFinite(next.homeCityLng) ? next.homeCityLng : null;
  next.homeCityCountry = typeof next.homeCityCountry === 'string'
    ? next.homeCityCountry.trim().toUpperCase().slice(0,2) : '';
  next.weatherTempUnit = typeof normalizeWeatherTempUnit === 'function'
    ? normalizeWeatherTempUnit(next.weatherTempUnit) : 'auto';
  next.weatherPrecipUnit = typeof normalizeWeatherPrecipUnit === 'function'
    ? normalizeWeatherPrecipUnit(next.weatherPrecipUnit) : 'auto';
  next.weatherWindUnit = typeof normalizeWeatherWindUnit === 'function'
    ? normalizeWeatherWindUnit(next.weatherWindUnit) : 'auto';
  next.weatherProfiles = typeof normalizeWeatherProfiles === 'function'
    ? normalizeWeatherProfiles(next.weatherProfiles) : [];
  next.showWeatherTemperatureRanges = Boolean(next.showWeatherTemperatureRanges);
  next.showWeatherOnBusyTimes = Boolean(next.showWeatherOnBusyTimes);
  next.showWeatherOnTravel = next.showWeatherOnTravel !== false;
  delete next.showWeatherOnHabits;
  delete next.showWeatherOnTasks;
  if(!next.homeCityName && typeof next.prayerCityName === 'string' && next.prayerCityName.trim()){
    next.homeCityName = next.prayerCityName.trim();
    next.homeCityLat = Number.isFinite(next.prayerCityLat) ? next.prayerCityLat : null;
    next.homeCityLng = Number.isFinite(next.prayerCityLng) ? next.prayerCityLng : null;
  }
  delete next.prayerCityName;
  delete next.prayerCityLat;
  delete next.prayerCityLng;
  next.prayerIslamicNames = Boolean(next.prayerIslamicNames);
  next.localAssistant = Boolean(next.localAssistant);
  next.localAssistantProvider = typeof normalizeLocalAssistantProvider === 'function'
    ? normalizeLocalAssistantProvider(next.localAssistantProvider) : 'needle';
  next.localAssistantSetupVersion = 2;
  next.localAssistantUrl = typeof normalizeLocalAssistantUrl === 'function'
    ? normalizeLocalAssistantUrl(next.localAssistantUrl) : '';
  next.localAssistantModel = typeof normalizeLocalAssistantModel === 'function'
    ? normalizeLocalAssistantModel(next.localAssistantModel) : '';
  next.localAssistantFallback = typeof normalizeLocalAssistantFallback === 'function'
    ? normalizeLocalAssistantFallback(next.localAssistantFallback) : 'auto';
  next.localAssistantFallbackModel = typeof normalizeLocalAssistantFallbackModel === 'function'
    ? normalizeLocalAssistantFallbackModel(next.localAssistantFallbackModel) : '';
  next.localAssistantDebug = Boolean(next.localAssistantDebug);
  next.agendaOptimizer = agendaPlannerForcedFast()
    ? false
    : Boolean(next.agendaOptimizer);
  next.agendaScoreWeights = normalizeAgendaScoreWeights(next.agendaScoreWeights);
  delete next._plannerCurrentCoord;
  delete next._plannerLiveLocationId;
  delete next._weatherContext;
  normalizeCardDetails(next);
  Storage.write(SORT_SETTINGS_KEY, next);
  // Derived, not persisted. Reattach it on the live object so a travel-cache
  // or settings write cannot blank the day-header forecast until the next load.
  try{
    if(typeof weatherPlannerContext === 'function')next._weatherContext = weatherPlannerContext(next);
  }catch(_){}
  sortSettings = next;
  if(cloneTracked){
    try{ onCloneSettingsSaved(beforeCloneSave,next); }catch(_){ }
  }
  if(typeof familySelfSoon === 'function') familySelfSoon();
}

// Repeating plans keep their wall-clock time in a new time zone. Dates and
// timed tasks are saved as instants, so without this a task due Friday would
// become Thursday night after flying west. Move them to the same local time.
const TIME_ZONE_KEY = 'tings_time_zone_v1';

// PURE: the instant that shows here the date and clock that `ts` showed in the
// formatter's zone.
function sameClockHere(ts,formatter){
  const parts = {};
  for(const part of formatter.formatToParts(ts))parts[part.type] = Number(part.value);
  return new Date(parts.year,parts.month - 1,parts.day,parts.hour % 24,parts.minute,parts.second).getTime();
}

function followTimeZone(){
  if(typeof document === 'undefined' || typeof localStorage === 'undefined')return false;
  try{
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const last = localStorage.getItem(TIME_ZONE_KEY);
    if(!zone || zone === last)return false;
    if(!last){localStorage.setItem(TIME_ZONE_KEY,zone);return false;}
    const formatter = new Intl.DateTimeFormat('en-US',{timeZone:last,hourCycle:'h23',year:'numeric',month:'numeric',day:'numeric',hour:'numeric',minute:'numeric',second:'numeric'});
    const move = ts=>Number.isFinite(ts) && ts > 0 ? sameClockHere(ts,formatter) : ts;
    let moved = false;
    const items = (Storage.read(KEY) || []).map(h=>{
      if(!h || typeof h !== 'object')return h;
      const next = {...h};
      // A calendar account's event is a real instant everywhere.
      const instant = ['device','pdf','ics','gcal','msgraph'].includes(h.source) && Number.isFinite(h.eventTime);
      if(instant)next.dueDate = new Date(h.eventTime).setHours(0,0,0,0);
      else{
        next.eventTime = move(h.eventTime);
        next.dueDate = move(h.dueDate);
        if(Array.isArray(h.logs))next.logs = h.logs.map(log=>log && log.plan ? {...log,ts:move(log.ts)} : log);
      }
      next.planByDate = move(h.planByDate);
      for(const key of ['eventTime','dueDate','planByDate'])if(next[key] === undefined)delete next[key];
      if(JSON.stringify(next) === JSON.stringify(h))return h;
      moved = true;
      return next;
    });
    if(moved){
      Storage.write(KEY,items);
      bumpPlannerDataRevision();
    }
    localStorage.setItem(TIME_ZONE_KEY,zone);
    return moved;
  }catch{ return false; }
}
followTimeZone();
