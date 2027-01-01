// Focused create/edit session: one habit, task, or local event.
// Omission preserves the saved value. Writes go through the same normalizers
// as the manual editors and land on the current record, not a rebuilt draft.

const ASSISTANT_FOCUS_REMINDER_KEY = 'tings_native_reminders_v1';
const ASSISTANT_FOCUS_LEADS = [0, 5, 10, 15, 30, 60];
const ASSISTANT_FOCUS_EVENT_LEADS = NATIVE_EVENT_REMINDER_LEADS.map(([minutes])=>minutes);
const ASSISTANT_FOCUS_REMINDER_EDGES = {reminderStart:'start', reminderSecond:'startSecond', reminderDue:'due', reminderEnd:'end', reminderTravelStart:'travelStart', reminderTravelEnd:'travelEnd', reminderMissed:'missed'};
const ASSISTANT_FOCUS_REMINDER_TIMING = {reminderStartLead:'startLeadMinutes', reminderSecondLead:'secondStartLeadMinutes', reminderDueDays:'dueDaysBefore', reminderDueTime:'dueMinute', reminderTravelLead:'travelLeadMinutes', reminderMissedLead:'missedLeadMinutes'};
const ASSISTANT_FOCUS_MISSED_LEADS = [5, 15];
const ASSISTANT_FOCUS_REMINDER_MODES = ['off', 'notification', 'alarm'];
const ASSISTANT_FOCUS_SOUND_BUILTINS = [
  {id:'inherit',name:'Use the default'},
  {id:'default',name:'Phone default'},
  {id:'calm',name:'Calm'},
  {id:'warm',name:'Warm'},
  {id:'deep',name:'Deep'},
  {id:'gentle',name:'Gentle'},
  {id:'silent',name:'Silent'}
];
var assistantFocusSoundChoices = ASSISTANT_FOCUS_SOUND_BUILTINS.slice();

function assistantFocusSoundCatalog(){
  return assistantFocusSoundChoices && assistantFocusSoundChoices.length ? assistantFocusSoundChoices : ASSISTANT_FOCUS_SOUND_BUILTINS;
}

async function assistantFocusLoadSounds(){
  const api = window.TingsNative && window.TingsNative.sounds;
  if(!api || typeof api.status !== 'function'){
    assistantFocusSoundChoices = ASSISTANT_FOCUS_SOUND_BUILTINS.slice();
    return;
  }
  try{
    const state = await api.status();
    const choices = ASSISTANT_FOCUS_SOUND_BUILTINS.slice();
    for(const choice of state && state.choices || []){
      if(!choice || !choice.id || choice.id === 'inherit')continue;
      if(!nativeReminderItemSoundChoice(choice))continue;
      if(!choices.some(row => row.id === choice.id))choices.push({id:choice.id, name:choice.name || choice.id});
    }
    assistantFocusSoundChoices = choices;
  }catch(_){
    assistantFocusSoundChoices = ASSISTANT_FOCUS_SOUND_BUILTINS.slice();
  }
}

function assistantFocusParseSound(text){
  const lower = String(text || '').replace(/\s+/g, ' ').trim().toLowerCase().replace(/[.!]$/,'');
  if(!lower)return null;
  if(lower === 'inherit')return '';
  const choices = assistantFocusSoundCatalog();
  const exact = choices.find(choice=>choice.id.toLowerCase() === lower);
  if(exact)return exact.id;
  const value = lower.replace(/^(?:set|change|switch) (?:the )?(?:(?:notification|reminder|alert) )?(?:sound|tone) to /,'')
    .replace(/^(?:use|pick|choose) /,'');
  const named = choices.filter(choice=>String(choice.name || '').trim().toLowerCase() === value);
  if(named.length === 1)return named[0].id === 'inherit' ? '' : named[0].id;
  if(/^(?:the )?(?:phone|system|device) default(?: (?:notification )?sound)?$/.test(value))return 'default';
  if(/^(?:the default|(?:the )?default (?:notification )?sound)$/.test(value))return '';
  if(/^no (?:notification )?sound$/.test(value))return 'silent';
  if(/^(?:the )?(?:calm|warm|deep|gentle|silent) (?:sound|tone|chime)$/.test(value))return value.replace(/^the /,'').split(' ')[0];
  return null;
}
let _assistantFocusEpoch = 1;

function assistantFocusClone(value){
  if(value == null)return value;
  if(typeof structuredClone === 'function'){
    try{ return structuredClone(value); }catch(_){}
  }
  return JSON.parse(JSON.stringify(value));
}

function assistantFocusNorm(text){
  return String(text || '').toLowerCase().replace(/\bminutes?\b/g, 'min').replace(/\bhours?\b/g, 'hour').replace(/[^\p{L}\p{N}\p{S}:+#]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function assistantFocusPhraseIn(request, phrase){
  const p = assistantFocusNorm(phrase);
  if(!p)return false;
  if(p.length < 2 && !/\d/.test(p))return false;
  return assistantFocusNorm(request).includes(p);
}

function assistantFocusNameRejected(name, request){
  const left = assistantFocusNorm(name);
  const right = assistantFocusNorm(request);
  if(!left || !right)return false;
  return left.split(' ').length > 6 && (left === right || right.startsWith(left));
}

function assistantFocusInvalidate(){
  _assistantFocusEpoch += 1;
  if(typeof _assistantSession !== 'undefined' && _assistantSession && _assistantSession.focus){
    _assistantSession.focus.epoch = -1;
    _assistantSession.focus.interpretationApproved = null;
  }
  if(typeof document !== 'undefined'){
    document.querySelectorAll('[data-focus-save],[data-focus-edit],[data-focus-choice],[data-focus-field]').forEach(el => {
      el.disabled = true;
    });
  }
}

function assistantFocusAlive(session){
  return Boolean(session && session.epoch === _assistantFocusEpoch);
}

function assistantFocusBlank(session){
  if(session.createBaseline)return assistantFocusClone(session.createBaseline);
  const settings = typeof loadSortSettings === 'function' ? loadSortSettings() : {};
  const kind = session.kind;
  const defaults = newItemDefaults(settings, kind === 'task' ? 'task' : 'keepup');
  const record = {
    hid:session.draftId,
    name:'',
    type:kind === 'task' ? 'task' : 'keepup',
    repeatMode:'routine',
    conditionTrigger:'weather',
    conditionRadiusM:200,
    target:kind === 'habit' ? defaults.target : null,
    dueDate:null,
    hardDue:false,
    autoMarkMinutes:settings.defaultAutoMarkMinutes != null ? settings.defaultAutoMarkMinutes : null,
    eventTime:null,
    appointment:null,
    planByDate:null,
    createdAt:session.now || Date.now(),
    logs:[],
    emoji:'',
    emojiBgColor:'',
    pinned:false,
    showOnSharedDisplay:true,
    allowSharedDisplayCompletion:kind !== 'event',
    sample:false,
    snoozedUntil:null,
    topics:Array.isArray(settings.defaultTopics) ? settings.defaultTopics.slice() : [],
    allowedWeekdays:[],
    allowedMonthDays:[],
    preferredWeekdays:[],
    preferredMonthDays:[],
    allowedTimeStart:null,
    allowedTimeEnd:null,
    allowedTimeFixedStart:false,
    preferredTimeStart:null,
    preferredTimeEnd:null,
    allowedTimeStartAnchor:null,
    allowedTimeStartOffsetMin:0,
    allowedTimeEndAnchor:null,
    allowedTimeEndOffsetMin:0,
    preferredTimeStartAnchor:null,
    preferredTimeStartOffsetMin:0,
    preferredTimeEndAnchor:null,
    preferredTimeEndOffsetMin:0,
    scheduleLinks:[],
    earlyWindowDays:settings.defaultEarlyWindowDays || 0,
    delayAllowanceDays:settings.defaultDelayAllowanceDays || 0,
    durationMinutes:defaults.durationMinutes,
    breakable:Boolean(settings.defaultBreakable),
    minChunkMinutes:settings.defaultMinChunkMinutes || 15,
    minGapMinutes:0,
    timerAutoStopMinutes:null,
    tapStartsSession:false,
    trackValue:false,
    autoCompleteOnVisit:false,
    priority:defaults.priority,
    locationIds:[],
    anywhereAllowed:true,
    locationPrefs:{},
    preferredLocationId:null,
    weatherProfileMode:'inherit',
    weatherProfileId:null,
    weatherLocationId:null,
    showWeather:false,
    showWeatherAtLocation:false,
    scheduleOptions:[],
    links:[],
    source:null,
    externalId:null,
    importedAt:null
  };
  if(kind !== 'event'){
    for(const key of ['earlyWindowDays','delayAllowanceDays','breakable','minChunkMinutes','topics',
      'allowedWeekdays','allowedTimeStart','allowedTimeEnd','locationIds','anywhereAllowed']){
      record[key] = assistantFocusClone(defaults[key]);
    }
    record.autoMarkMinutes = defaults.autoMarkMode === 'duration' ? defaults.durationMinutes
      : defaults.autoMarkMode === 'minutes' ? defaults.autoMarkMinutes : null;
  }
  const form = session.addForm && session.addForm.record;
  session.formKeys = [];
  if(form && typeof form === 'object'){
    const skip = new Set(['name','hid','logs','lastLog','createdAt','source','externalId','importedAt','sample']);
    Object.keys(form).forEach(key => {
      if(skip.has(key) || form[key] === undefined)return;
      record[key] = assistantFocusClone(form[key]);
      session.formKeys.push(key);
    });
    record.hid = session.draftId;
    record.name = '';
    record.logs = [];
    record.createdAt = session.now || Date.now();
  }
  for(const [key, fallback] of [['durationMinutes',defaults.durationMinutes],['target',defaults.target]]){
    if(key === 'target' && kind !== 'habit')continue;
    if(!Number.isFinite(record[key]) || record[key] <= 0){
      record[key] = fallback;
      session.formKeys = session.formKeys.filter(field => field !== key);
    }
  }
  if(kind === 'event'){
    record.allowSharedDisplayCompletion = false;
    record.breakable = false;
    record.autoMarkMinutes = null;
    if(!record.appointment)record.appointment = {repeat:'once', startDate:'', startMinute:null, weekdays:[], until:'', exceptions:{}};
    record.priority = settings.defaultPriority != null ? settings.defaultPriority : 2;
  }
  // Keep the reviewed defaults stable across jobs, follow-ups and Save, even
  // when another tab changes creation settings while this draft is open.
  if(session.operation === 'create')session.createBaseline = assistantFocusClone(record);
  return record;
}

function assistantFocusBulkItems(session, data){
  if(!session || !session.bulk || !Array.isArray(session.targetIds))return [];
  const list = data || (typeof load === 'function' ? load() : []);
  const wanted = new Set(session.targetIds);
  return list.filter(row => row && row.hid && wanted.has(row.hid)
    && !(typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(row)));
}

function assistantFocusBulkBaseline(records){
  const list = Array.isArray(records) ? records : [];
  const first = list[0] || {};
  const kinds = [...new Set(list.map(assistantFocusKindOf))];
  const types = [...new Set(list.map(item => item.type || 'keepup'))];
  const durations = [...new Set(list.filter(item => Number.isFinite(item.durationMinutes)).map(item => item.durationMinutes))];
  const priorities = [...new Set(list.filter(item => Number.isFinite(item.priority)).map(item => item.priority))];
  const topics = [...new Set(list.flatMap(item => Array.isArray(item.topics) ? item.topics : []))];
  const locationIds = [...new Set(list.flatMap(item => Array.isArray(item.locationIds) ? item.locationIds : []))];
  const locationPrefs = {};
  for(const item of list){
    if(item && item.locationPrefs && typeof item.locationPrefs === 'object'){
      Object.assign(locationPrefs, item.locationPrefs);
    }
  }
  const base = assistantFocusBlank({kind:kinds.length === 1 ? kinds[0] : (kinds.includes('habit') ? 'habit' : (kinds[0] || 'habit')), draftId:'__bulk__', now:Date.now(), formKeys:[]});
  return Object.assign({}, base, {
    hid:'__bulk__',
    name:`${list.length} selected item${list.length === 1 ? '' : 's'}`,
    type:types.length === 1 ? types[0] : (types.find(t => t !== 'zero' && t !== 'task') || types[0] || 'keepup'),
    repeatMode:list.every(item => item.repeatMode === 'opportunity') ? 'opportunity' : 'routine',
    durationMinutes:durations.length === 1 ? durations[0] : (first.durationMinutes || base.durationMinutes || 20),
    priority:priorities.length === 1 ? priorities[0] : (first.priority ?? 2),
    topics,
    locationIds,
    locationPrefs,
    anywhereAllowed:list.some(item => item.anywhereAllowed !== false),
    breakable:list.some(item => Boolean(item.breakable)),
    dueDate:(list.find(item => item.type === 'task' && item.dueDate != null) || {}).dueDate ?? null,
    appointment:kinds.length === 1 && kinds[0] === 'event' && first.appointment ? assistantFocusClone(first.appointment) : null
  });
}

function assistantFocusBulkItemState(item, session){
  const kind = assistantFocusKindOf(item);
  const kindChange = session && (session.changes || []).find(row => row.field === 'kind' && row.op === 'set');
  const effectiveKind = kind !== 'event' && kindChange && (kindChange.value === 'habit' || kindChange.value === 'task') ? kindChange.value : kind;
  const habitKindChange = session && (session.changes || []).find(row => row.field === 'habitKind' && row.op === 'set');
  const repeatChange = session && (session.changes || []).find(row => row.field === 'repeatMode' && row.op === 'set');
  const breakableChange = session && (session.changes || []).find(row => row.field === 'breakable' && row.op === 'set');
  const type = effectiveKind === 'task' ? 'task'
    : effectiveKind === 'habit' && habitKindChange ? habitKindChange.value
    : (item.type || (effectiveKind === 'task' ? 'task' : 'keepup'));
  const repeatMode = effectiveKind === 'habit' && repeatChange ? repeatChange.value : (item.repeatMode || 'routine');
  const breakable = breakableChange ? breakableChange.value === true : Boolean(item.breakable);
  return {kind:effectiveKind, effectiveKind, type, repeatMode, breakable, scope:effectiveKind === 'event' ? 'series' : null};
}

function assistantFocusOpen(opts){
  opts = opts || {};
  const bulk = Boolean(opts.bulk);
  const operation = bulk ? 'edit' : (opts.operation === 'create' ? 'create' : 'edit');
  let kind = opts.kind === 'task' || opts.kind === 'event' ? opts.kind : 'habit';
  let source = null;
  let targetIds = null;
  let bulkKinds = null;
  if(bulk){
    const data = typeof load === 'function' ? load() : [];
    const wanted = [...new Set((Array.isArray(opts.targetIds) ? opts.targetIds : []).filter(Boolean))];
    const records = data.filter(row => row && wanted.includes(row.hid)
      && !(typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(row)));
    if(!records.length)return null;
    targetIds = records.map(row => row.hid);
    bulkKinds = [...new Set(records.map(assistantFocusKindOf))];
    kind = bulkKinds.length === 1 ? bulkKinds[0] : (bulkKinds.includes('habit') ? 'habit' : bulkKinds[0]);
    source = assistantFocusBulkBaseline(records);
  }else if(operation === 'edit'){
    const data = typeof load === 'function' ? load() : [];
    const item = data.find(row => row && row.hid === opts.targetId);
    if(!item)return null;
    if(assistantFocusImported(item))return null;
    source = assistantFocusClone(item);
  }
  const once = !bulk && source && source.appointment && source.appointment.repeat === 'once';
  const session = {
    id:`focus-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    epoch:_assistantFocusEpoch,
    operation,
    bulk,
    targetIds,
    bulkKinds,
    kind,
    targetId:bulk ? null : (operation === 'edit' ? opts.targetId : null),
    draftId:bulk ? '__bulk__' : (operation === 'create' ? (typeof generateHabitId === 'function' ? generateHabitId() : `h-${Date.now().toString(36)}`) : (source && source.hid)),
    entry:opts.entry || null,
    occurrenceDate:bulk ? '' : (opts.occurrenceDate || ''),
    eventScope:bulk ? (bulkKinds.includes('event') ? 'series' : null) : (kind === 'event' && (once || operation === 'create') ? 'series' : null),
    scopeSource:bulk ? (bulkKinds.includes('event') ? 'bulk' : null) : (kind === 'event' && (once || operation === 'create') ? 'once' : null),
    source,
    addForm:opts.addForm || null,
    formKeys:[],
    requestText:'',
    originalRequest:'',
    requests:[],
    changes:[],
    unresolved:[],
    dependencies:{topics:[], weatherProfile:null},
    reminders:null,
    watched:null,
    interpretationApproved:null,
    needsInterpretation:false,
    correctionError:'',
    pendingFamilies:[],
    continuationError:'',
    stopped:null,
    thinkingSteps:[],
    thinkingText:'',
    _turnStartedAt:0,
    _turnElapsedMs:0,
    _liveAnswerText:'',
    repairs:{},
    timing:{init:0, families:0, extract:0, repair:0, validate:0, total:0, passes:[]},
    savedFingerprint:'',
    savedResult:null,
    saving:null,
    now:opts.now || Date.now(),
    notes:[]
  };
  if(operation === 'create')assistantFocusBlank(session);
  return session;
}

function assistantFocusEssentialFields(session, record){
  const ids = ['name','durationMinutes'];
  if(session.kind === 'habit' && record.type !== 'zero')ids.push('timesPerPeriod','periodDays');
  if(session.kind === 'event')ids.push('appointmentStartDate','appointmentStartMinute','appointmentRepeat');
  return ids.filter(id => assistantFocusFieldApplies(id, assistantFocusState(session, record)));
}

function assistantFocusCreateIssues(session){
  if(session.operation !== 'create')return [];
  const record = assistantFocusMaterialize(session);
  const issues = [];
  if(!String(record.name || '').trim())issues.push({field:'name',family:'identity',question:'What should the item be called?'});
  if(record.type !== 'zero' && (!Number.isFinite(record.durationMinutes) || record.durationMinutes <= 0)){
    issues.push({field:'durationMinutes',family:'effort',question:'How long should one session last?'});
  }
  if(session.kind === 'habit' && record.type !== 'zero' && (!Number.isFinite(record.target) || record.target <= 0)){
    issues.push({field:'timesPerPeriod',family:'recurrence',question:'How often should it repeat?'});
  }
  // Events cannot safely invent a date or clock when neither the form nor the
  // request supplied one. Duration and recurrence still have ordinary defaults.
  if(session.kind === 'event' && !normalizeAppointment(record.appointment)){
    issues.push({field:'appointmentStartDate',family:'event',question:'The event needs a date, a start time, and repeat weekdays when applicable.'});
  }
  return issues;
}

function assistantFocusDraftIssues(session){
  if(session && session.bulk)return [];
  const issues=assistantFocusCreateIssues(session);
  const record=assistantFocusMaterialize(session);
  // A time without a date cannot be represented by eventTime. Do not show a
  // successful clock proposal and then silently discard it during Save.
  if(record.type==='task' && record.dueDate==null && session.changes.some(change=>change.field==='dueTime'&&change.op==='set')){
    issues.push({field:'dueDate',family:'dates',question:'Which date should this start time apply to?'});
  }
  return issues;
}

function assistantFocusContinueSavedCreate(session){
  if(session?.operation!=='create' || !session.savedResult)return;
  // A follow-up belongs to the item just created. Rebase on its current saved
  // record so later logs and unrelated edits survive, with the same identity.
  const item=load().find(row=>row.hid===session.savedResult.hid);
  const baseline=item || assistantFocusMaterialize(session);
  session.operation='edit';
  session.targetId=session.savedResult.hid;
  session.source=assistantFocusClone(baseline);
  session.changes=[];
  session.dependencies={topics:[],weatherProfile:null};
  session.watched=null;
  session.savedFingerprint='';
}

function assistantFocusEffectiveKind(session){
  if(!session || session.kind === 'event')return session ? session.kind : 'habit';
  const change = session.changes.find(row => row.field === 'kind' && row.op === 'set');
  if(session.operation === 'edit' && change && (change.value === 'habit' || change.value === 'task'))return change.value;
  return session.kind;
}

function assistantFocusState(session, record){
  if(session && session.bulk){
    const records = assistantFocusBulkItems(session);
    const bulkStates = records.map(item => assistantFocusBulkItemState(item, session));
    const kind = assistantFocusEffectiveKind(session);
    const type = record ? record.type : (kind === 'task' ? 'task' : 'keepup');
    return {
      bulk:true,
      bulkStates,
      kind,
      effectiveKind:kind,
      type:record && record.type || type,
      repeatMode:record && record.repeatMode || 'routine',
      breakable:Boolean(record && record.breakable),
      scope:session.eventScope || null
    };
  }
  const kind = assistantFocusEffectiveKind(session);
  const type = record ? record.type : (kind === 'task' ? 'task' : 'keepup');
  return {
    kind,
    effectiveKind:kind,
    type:record && record.type || type,
    repeatMode:record && record.repeatMode || 'routine',
    breakable:Boolean(record && record.breakable),
    scope:session && session.eventScope || null
  };
}

function assistantFocusLive(session){
  if(session && session.bulk){
    const records = assistantFocusBulkItems(session);
    return records.length ? assistantFocusBulkBaseline(records) : null;
  }
  if(!session || session.operation !== 'edit' || !session.targetId)return null;
  const data = typeof load === 'function' ? load() : [];
  return data.find(row => row && row.hid === session.targetId) || null;
}

function assistantFocusBaseline(session){
  if(session.operation === 'edit' && session.source)return assistantFocusClone(session.source);
  return assistantFocusBlank(session);
}

function assistantFocusWriteOrder(field){
  if(field === 'kind')return 0;
  if(field === 'habitKind')return 1;
  if(field === 'repeatMode')return 2;
  if(field === 'timesPerPeriod' || field === 'periodDays')return 3;
  if(field === 'allowedWindow' || field === 'preferredWindow')return 10;
  if(field === 'allowedTimeFixedStart')return 11;
  if(field === 'places' || field === 'weatherProfile')return 12;
  if(field === 'locationPrefs' || field === 'weatherRules')return 13;
  if(field === 'dueDate' || field === 'planByDate' || field === 'appointmentStartDate')return 40;
  if(field === 'dueTime' || field === 'appointmentStartMinute')return 45;
  if(String(field || '').startsWith('appointment'))return 20;
  if(String(field || '').startsWith('exception'))return 30;
  return 50;
}

// "Pay rent on Friday" is one date for a one-off task, not a Fridays-only rule.
function assistantFocusOneOffDay(session, change){
  if(session.operation !== 'create' || session.kind !== 'task' || change.field !== 'allowedWeekdays'
    || (change.op || 'set') !== 'set' || !Array.isArray(change.value) || change.value.length !== 1
    || session.changes.some(row => row.field === 'dueDate'))return change;
  const text = String(session.currentRequest || '');
  if(!/\bon (?:sun|mon|tues|wednes|thurs|fri|satur)day\b/i.test(text)
    || /\b(?:every|each|only|any|either|or|except|not|never|weekly|prefer\w*|allowed?)\b/i.test(text))return change;
  return {...change, field:'dueDate', value:assistantUpcomingWeekday(change.value[0], session.now || Date.now())};
}

function assistantFocusStage(session, change){
  if(!session || !change || !change.field)return null;
  change = assistantFocusOneOffDay(session, change);
  const previousPrefs=change.field==='places'?assistantFocusMaterialize(session).locationPrefs:null;
  const next = {
    op:change.op || 'set',
    field:change.field,
    value:change.value,
    source:change.source || '',
    origin:change.origin || 'extracted',
    uncertain:Boolean(change.uncertain),
    family:(assistantFocusField(change.field) || {}).family || change.family || ''
  };
  if(change.collectionEdits)next.collectionEdits = change.collectionEdits;
  if(change.preferencePatch)next.preferencePatch = change.preferencePatch;
  const index = session.changes.findIndex(row => row.field === next.field);
  if(index >= 0 && (next.field === 'allowedWindow' || next.field === 'preferredWindow') && next.op === 'set' && next.value){
    const prev = session.changes[index];
    const merged = {...next.value};
    if(merged.start && merged.start.kind === 'keep'){
      merged.start = prev.op === 'clear' ? {kind:'unset'}
        : (prev.value && prev.value.start && prev.value.start.kind !== 'keep' ? prev.value.start : merged.start);
    }
    if(merged.end && merged.end.kind === 'keep'){
      merged.end = prev.op === 'clear' ? {kind:'unset'}
        : (prev.value && prev.value.end && prev.value.end.kind !== 'keep' ? prev.value.end : merged.end);
    }
    if(merged.start && merged.start.kind === 'unset' && merged.end && merged.end.kind === 'unset'){
      next.op = 'clear';
      next.value = null;
    }else next.value = merged;
  }
  if(index >= 0)session.changes.splice(index, 1, next);
  else session.changes.push(next);
  session.unresolved = session.unresolved.filter(row => row.field !== next.field);
  session.interpretationApproved = null;
  session.savedFingerprint = '';
  if(previousPrefs && !(session.bulk && next.collectionEdits)){
    const allowed=new Set(next.op==='clear'?[]:next.value||[]);
    const prefs=Object.fromEntries(Object.entries(previousPrefs).filter(([id])=>allowed.has(id)));
    if(Object.keys(prefs).length!==Object.keys(previousPrefs).length)assistantFocusStage(session,
      {...next,field:'locationPrefs',op:Object.keys(prefs).length?'set':'clear',value:Object.keys(prefs).length?prefs:null});
  }
  return next;
}

function assistantFocusUnresolve(session, item){
  if(!session || !item)return;
  session.unresolved = session.unresolved.filter(row => row.field !== item.field);
  session.unresolved.push({
    field:item.field || 'request',
    family:item.family || '',
    question:item.question || 'I need a clearer value for that setting.',
    choices:item.choices || [],
    selection:item.selection || [],
    preferenceLevel:item.preferenceLevel || '',
    placeOnly:Boolean(item.placeOnly),
    placeFollowup:Boolean(item.placeFollowup),
    phrase:item.phrase || '',
    blocking:item.blocking !== false,
    // A notice explains a request this session cannot do; it never blocks Save.
    notice:item.notice || '',
    openItem:item.openItem || null,
    openNav:item.openNav || '',
    genericFallback:Boolean(item.genericFallback),
    parseFailure:Boolean(item.parseFailure)
  });
  session.interpretationApproved = null;
  session.savedFingerprint = '';
}

function assistantFocusDropFamily(session, family){
  if(!session)return;
  session.changes = session.changes.filter(row => row.family !== family && !(family === 'reminders' && String(row.field).startsWith('reminder')));
  session.unresolved = session.unresolved.filter(row => row.family !== family && row.field !== family);
  if(family === 'reminders')session.reminders = null;
  if(family === 'weather')session.dependencies.weatherProfile = null;
  session.interpretationApproved = null;
}

function assistantFocusSetScope(session, scope, date){
  if(!session)return {ok:false};
  if(scope !== 'series' && scope !== 'occurrence')return {ok:false, error:'Choose this date or all dates.'};
  if(scope === 'occurrence'){
    const key = date || session.occurrenceDate;
    if(!key || typeof appointmentDateKey === 'function' && !appointmentDateKey(key)){
      return {ok:false, error:'Choose the date this change applies to.'};
    }
    session.occurrenceDate = key;
  }
  session.eventScope = scope;
  session.scopeSource = 'choice';
  session.unresolved = session.unresolved.filter(row => row.field !== 'eventScope');
  session.interpretationApproved = null;
  return {ok:true};
}

// Resolve a complete catalog operand, never a substring of a longer name.
// Whitespace differences are free; small spelling errors need one closest hit.
function assistantFocusMatchCatalog(list, raw){
  const key = value => String(value || '').normalize('NFKC').toLowerCase().trim()
    .replace(/^["“']|["”'.!?]+$/g, '').replace(/[\s._-]+/g, '');
  const want = key(raw);
  if(!want)return {ok:false, error:'UNKNOWN', matches:[]};
  const rows = list.map(item => ({item, name:key(item.name)}));
  const exact = rows.filter(row => row.item.id === raw || row.name === want);
  if(exact.length)return exact.length === 1 ? {ok:true, item:exact[0].item}
    : {ok:false, error:'AMBIGUOUS', matches:exact.map(row => row.item)};
  const prefix = String(raw || '').trim().toLowerCase();
  const abbreviated = prefix.length >= 3 ? list.filter(item => String(item.name || '').toLowerCase().startsWith(`${prefix} `)) : [];
  if(abbreviated.length)return abbreviated.length === 1 ? {ok:true, item:abbreviated[0]}
    : {ok:false, error:'AMBIGUOUS', matches:abbreviated};
  const limit = want.length >= 8 ? 2 : want.length >= 4 ? 1 : 0;
  const ranked = limit && want.length <= 80 ? rows.map(({item,name}) => {
    if(!name || Math.abs(name.length - want.length) > limit)return {item,distance:Infinity};
    let distance = assistantLevenshtein(want, name);
    // Adjacent transposition is one common typing error, including short names.
    if(distance === 2 && name.length === want.length){
      let i = 0; while(i < want.length && want[i] === name[i])i++;
      if(want[i] === name[i+1] && want[i+1] === name[i] && want.slice(i+2) === name.slice(i+2))distance = 1;
    }
    return {item,distance};
  }).filter(row => row.distance <= limit) : [];
  const best = Math.min(...ranked.map(row => row.distance));
  const matches = ranked.filter(row => row.distance === best).map(row => row.item);
  return matches.length === 1 ? {ok:true, item:matches[0]}
    : {ok:false, error:matches.length ? 'AMBIGUOUS' : 'UNKNOWN', matches};
}

function assistantFocusSkippedDaysText(record){
  const days = habitUpcomingSnoozedDates(record).map(key => new Date(`${key}T12:00:00`).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'}));
  return days.length > 4 ? `${days.slice(0, 3).join(', ')} and ${days.length - 3} more` : days.join(', ') || 'none';
}

function assistantFocusNormalize(fieldId, raw, session){
  const field = assistantFocusField(fieldId);
  if(!field)return {ok:false, error:'That setting is not editable here.'};
  const text = raw == null ? '' : String(raw).trim();
  const cleared = !session?._fieldLiteral && /^(clear|none|any|off|manual)$/i.test(text);
  if(!text || (cleared && field.clear)){
    if(!field.clear)return {ok:false, error:`${field.label} needs a value.`};
    return {ok:true, op:'clear', value:null};
  }
  const fail = (error) => ({ok:false, error});
  if(fieldId === 'name'){
    if(session && session.operation==='edit' && typeof assistantFieldExplicitRename==='function'
      && !assistantFieldExplicitRename(session._fieldSource||session.currentRequest||''))return fail('Rename the item in its detail editor.');
    const name = text.slice(0, typeof ASSISTANT_NAME_MAX === 'number' ? ASSISTANT_NAME_MAX : 60);
    if(assistantFocusNameRejected(name, session && (session.originalRequest || session.requestText))){
      return fail('That looks like the whole description. What should the item be called?');
    }
    return {ok:true, op:'set', value:name};
  }
  if(fieldId === 'kind'){
    const target=text.replace(/\s+instead of\b[\s\S]*$/i,'').replace(/^.*\b(?:to|into|as)\s+(?:a\s+)?(?=(?:habit|task)\b)/i,'');
    const kinds=[...target.toLowerCase().matchAll(/\b(habit|task)\b/g)];
    const kind=new Set(kinds.map(match=>match[1])).size===1?kinds[0][1]:'';
    if(!kind)return fail('Choose habit or task.');
    if(session && session.operation === 'create' && kind !== session.kind){
      return fail(`This add sheet is for a ${session.kind}. I won’t create a ${kind} instead.`);
    }
    if(session && session.kind === 'event')return fail('An event stays an event. Habit and task conversion is for those items.');
    return {ok:true, op:'set', value:kind};
  }
  if(fieldId === 'habitKind'){
    const habitKind = typeof assistantParseHabitKind === 'function' ? assistantParseHabitKind(text) : null;
    if(!habitKind)return fail('Use build, limit, or stop.');
    return {ok:true, op:'set', value:habitKind};
  }
  if(fieldId === 'emoji' || fieldId === 'exceptionEmoji'){
    const symbols = typeof markSegments === 'function' ? markSegments(text).filter(part => /\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3/u.test(part)) : [];
    const mark = symbols.length ? symbols.slice(0,2).join('') : text;
    if(!symbols.length&&!/\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\ufe0f?\u20e3/u.test(text))return fail(!session?.currentRequest || /\b(?:emojis?|icons?|pictures?|symbols?|images?|stickers?|smiley|face)\b/i.test(session.currentRequest) ? 'Choose an emoji, or remove it.' : 'Which setting should change? Please name it and its value.');
    const emoji = typeof assistantParseEmoji === 'function' ? assistantParseEmoji(mark) : mark;
    return {ok:true, op:text.toLowerCase() === 'none' ? 'clear' : 'set', value:emoji || ''};
  }
  if(fieldId === 'emojiBgColor' || fieldId === 'exceptionColor'){
    const color = typeof assistantParseEmojiColor === 'function' ? assistantParseEmojiColor(text) : text;
    if(color == null && text.toLowerCase() !== 'none')return fail('Use one of the item colors, or none.');
    return {ok:true, op:text.toLowerCase() === 'none' ? 'clear' : 'set', value:color || ''};
  }
  if(fieldId === 'priority'){
    const priority = typeof assistantParsePriority === 'function' ? assistantParsePriority(text) : null;
    if(priority == null)return fail('Priority must be 0–5, urgent, or someday.');
    return {ok:true, op:'set', value:priority};
  }
  if(fieldId === 'timesPerPeriod'){
    const times = typeof assistantParseCount === 'function' ? assistantParseCount(text, 1, 30) : parseInt(text, 10);
    if(!times)return fail('How many times should it happen in that period?');
    return {ok:true, op:'set', value:times};
  }
  if(fieldId === 'periodDays'){
    const days = typeof assistantParseCount === 'function' ? assistantParseCount(text, 1, 183) : parseInt(text, 10);
    if(!days)return fail('How many days are in that period?');
    return {ok:true, op:'set', value:days};
  }
  if(fieldId === 'repeatMode'){
    const mode = /opportunit|when conditions|when it fits|when the chance/.test(text.toLowerCase()) ? 'opportunity' : (/routine|regular/.test(text.toLowerCase()) ? 'routine' : '');
    if(!mode)return fail('Choose a regular rhythm or only when conditions fit.');
    return {ok:true, op:'set', value:mode};
  }
  if(fieldId === 'conditionTrigger'){
    const trigger = /location|near|place/.test(text.toLowerCase()) ? 'location' : (/weather/.test(text.toLowerCase()) ? 'weather' : '');
    if(!trigger)return fail('The trigger is the weather, or being near a place.');
    return {ok:true, op:'set', value:trigger};
  }
  if(fieldId === 'conditionRadiusM'){
    const radius = parseInt(text, 10);
    if(!Number.isInteger(radius) || radius < 1 || radius > 100000)return fail('Use a radius from 1 to 100000 meters.');
    return {ok:true, op:'set', value:radius};
  }
  if(fieldId === 'dueDate' || fieldId === 'planByDate' || fieldId === 'appointmentStartDate' || fieldId === 'appointmentUntil'){
    const baseline=session?._fieldBaseline || (session?.source && assistantFocusMaterialize(session));
    const seriesDate=fieldId==='appointmentStartDate'?baseline?.appointment?.startDate
      :fieldId==='appointmentUntil'?baseline?.appointment?.until:null;
    const current=seriesDate?assistantParseDue(seriesDate,session?.now):baseline?.[fieldId];
    const due = typeof assistantParseDue === 'function' ? assistantParseDue(text, session?.now, current) : null;
    if(due == null)return fail('Use today, tomorrow, a weekday, or YYYY-MM-DD.');
    const key = typeof dateKey === 'function' ? dateKey(due) : '';
    return {ok:true, op:'set', value:fieldId === 'dueDate' || fieldId === 'planByDate' ? due : key};
  }
  if(fieldId === 'dueTime' || fieldId === 'appointmentStartMinute' || fieldId === 'exceptionTime'){
    const mins = typeof assistantParseClock === 'function' ? assistantParseClock(text) : null;
    if(mins == null)return fail('Use a clock time such as 6pm or 18:00.');
    return {ok:true, op:'set', value:mins};
  }
  if(fieldId === 'autoCompleteOnVisit' || fieldId === 'tapStartsSession' || fieldId === 'reminderDnd' || fieldId === 'hardDue' || fieldId === 'breakable' || fieldId === 'trackValue' || fieldId === 'pinned' || fieldId === 'anywhereAllowed' || fieldId === 'showWeather' || fieldId === 'showWeatherAtLocation'){
    const flag = typeof assistantParseBool === 'function' ? assistantParseBool(text) : null;
    if(flag == null)return fail('Say yes or no.');
    return {ok:true, op:'set', value:flag === true};
  }
  if(fieldId === 'earlyWindowDays' || fieldId === 'delayAllowanceDays'){
    const days = typeof assistantParseFlexDays === 'function' ? assistantParseFlexDays(text) : parseInt(text, 10);
    if(days == null || days < 0 || days > 60)return fail('Use 0 to 60 days.');
    return {ok:true, op:'set', value:days};
  }
  if(fieldId === 'allowedWeekdays' || fieldId === 'preferredWeekdays' || fieldId === 'appointmentWeekdays'){
    const days = typeof assistantNormalizeWeekdaysArg === 'function' ? assistantNormalizeWeekdaysArg(text) : null;
    if(!days)return fail('Name the weekdays, or say any day.');
    return {ok:true, op:days.length ? 'set' : 'clear', value:days};
  }
  if(fieldId === 'allowedMonthDays' || fieldId === 'preferredMonthDays'){
    const days = typeof assistantParseMonthDays === 'function' ? assistantParseMonthDays(text) : null;
    if(!days)return fail('Name the days of the month, or say any.');
    return {ok:true, op:days.length ? 'set' : 'clear', value:days};
  }
  if(fieldId === 'allowedOrdinalWeekdays' || fieldId === 'preferredOrdinalWeekdays' || fieldId === 'appointmentOrdinalWeekdays'){
    const rules=assistantParseOrdinalWeekdays(text);
    if(!rules || (fieldId === 'appointmentOrdinalWeekdays' && !rules.length))return fail('Which weekday and week of the month? For example, the last Friday of each month.');
    return {ok:true,op:rules.length?'set':'clear',value:rules};
  }
  if(fieldId === 'allowedWindow' || fieldId === 'preferredWindow'){
    const role = fieldId === 'preferredWindow' ? 'preferred' : 'allowed';
    const baseline = session && typeof assistantFocusMaterialize === 'function' ? assistantFocusMaterialize(session) : null;
    const partial = typeof assistantParsePartialWindowEdit === 'function'
      ? assistantParsePartialWindowEdit(text, baseline, role) : null;
    if(partial){
      if(!partial.ok)return fail(partial.error || 'I couldn’t read that time window.');
      return {ok:true, op:'set', value:partial.window};
    }
    const window = typeof assistantParseWindowFromText === 'function' ? (assistantParseWindowFromText(text,true) || (/^\d/.test(text) ? assistantParseWindowFromText(`from ${text}`,true) : null)) : null;
    if(!window)return fail('I couldn’t read that time window.');
    if(window.start && window.start.kind === 'unset' && window.end && window.end.kind === 'unset')return {ok:true, op:'clear', value:null};
    return {ok:true, op:'set', value:window};
  }
  if(fieldId === 'allowedTimeFixedStart'){
    const flag = typeof assistantParseBool === 'function' ? assistantParseBool(text) : null;
    if(flag == null)return fail('Say whether the start time is fixed.');
    return {ok:true, op:'set', value:flag === true};
  }
  if(fieldId === 'durationMinutes' || fieldId === 'minChunkMinutes' || fieldId === 'minGapMinutes' || fieldId === 'exceptionDuration'){
    const mins = typeof assistantParseDuration === 'function' ? assistantParseDuration(text) : parseInt(text, 10);
    if(mins == null || mins < 0)return fail('Use a length such as 30 minutes or 1.5 hours.');
    if(fieldId === 'minGapMinutes')return {ok:true, op:mins === 0 ? 'clear' : 'set', value:typeof clampMinGapMinutes === 'function' ? clampMinGapMinutes(mins) : mins};
    if(fieldId !== 'exceptionDuration' && mins < 1)return fail('Use a length of at least one minute.');
    const clamped = fieldId === 'minChunkMinutes' && typeof clampMinChunk === 'function'
      ? clampMinChunk(mins)
      : (typeof clampDuration === 'function' ? clampDuration(mins) : mins);
    return {ok:true, op:'set', value:clamped};
  }
  if(fieldId === 'timerAutoStopMinutes'){
    const mins = typeof assistantParseDuration === 'function' ? assistantParseDuration(text) : parseInt(text, 10);
    if(mins == null)return fail('Use a timer target in minutes, or off.');
    return {ok:true, op:'set', value:typeof normalizeTimerAutoStop === 'function' ? normalizeTimerAutoStop(mins) : mins};
  }
  if(fieldId === 'autoMarkMinutes'){
    const parsed = typeof assistantParseAutoMark === 'function' ? assistantParseAutoMark(text) : null;
    if(parsed === undefined)return fail('Say when it should complete itself, or manual.');
    return {ok:true, op:parsed == null ? 'clear' : 'set', value:parsed};
  }
  if(fieldId === 'sharedDisplay'){
    const mode = /hidden|off/.test(text.toLowerCase()) ? 'hidden' : (/view/.test(text.toLowerCase()) ? 'view' : (/complete|done|mark/.test(text.toLowerCase()) ? 'complete' : ''));
    if(!mode)return fail('Shared display can be hidden, view only, or mark done.');
    if(mode === 'complete' && session && assistantFocusEffectiveKind(session) === 'event'){
      return fail('Events don’t track attendance, so a shared display can view them but not mark them done.');
    }
    return {ok:true, op:'set', value:mode};
  }
  if(fieldId === 'snoozedUntil'){
    const until = typeof assistantParseSnoozeUntil === 'function' ? assistantParseSnoozeUntil(text, session && session.now) : undefined;
    if(until === undefined)return fail('Say how long to snooze, or off.');
    return {ok:true, op:until == null ? 'clear' : 'set', value:until};
  }
  if(fieldId === 'snoozedDates'){
    const today = dateKey(session && session.now || Date.now());
    const days = normalizeSnoozedDates(Array.isArray(raw) ? raw : text.split(/[\s,]+/)).filter(key => key >= today);
    return days.length ? {ok:true, op:'set', value:days} : fail('Say which day to skip, for example “skip tomorrow”.');
  }
  if(fieldId === 'appointmentRepeat'){
    const lower = text.toLowerCase();
    const repeat = /\b(?:month|monthly|every month)\b/.test(lower) ? 'monthly' : (/week/.test(lower) ? 'weekly' : (/once|\bone\b|single (?:event|occurrence)/.test(lower) ? 'once' : ''));
    if(!repeat)return fail('An event repeats once, every week, or every month.');
    return {ok:true, op:'set', value:repeat};
  }
  if(fieldId === 'exceptionCancelled'){
    const restore = /restore|uncancel|bring back/.test(text.toLowerCase());
    const cancel = /cancel|skip/.test(text.toLowerCase());
    if(!restore && !cancel)return fail('Cancel this date, or restore it.');
    return {ok:true, op:'set', value:cancel && !restore};
  }
  if(fieldId === 'exceptionReset' || fieldId === 'reminderReset'){
    return {ok:true, op:'set', value:true};
  }
  if(fieldId === 'reminderDueDays'){
    const days=Number(text);
    if(![0,1,2,7].includes(days))return fail('Choose on the due date, 1 day, 2 days, or 1 week before.');
    return {ok:true,op:'set',value:days};
  }
  if(fieldId === 'reminderDueTime'){
    const minute=assistantParseClock(text);
    return minute==null ? fail('Use a clock time such as 9am or 09:00.') : {ok:true,op:'set',value:minute};
  }
  if(fieldId === 'reminderSound'){
    const id = assistantFocusParseSound(text);
    if(id == null)return fail('Choose the default, the phone default, Calm, Warm, Deep, Gentle, Silent, or a saved sound.');
    return id ? {ok:true, op:'set', value:id} : {ok:true, op:'clear', value:null};
  }
  if(ASSISTANT_FOCUS_REMINDER_EDGES[fieldId]){
    const offPolarity = (typeof assistantReminderOffPolarity === 'function' && assistantReminderOffPolarity(text))
      || (typeof assistantFieldAllRemindersOff === 'function' && assistantFieldAllRemindersOff(text));
    if(offPolarity)return {ok:true, op:'set', value:'off'};
    if(!/\bno reminders?\b/i.test(text)&&/\b(?:not|never|don.t|without)\b/i.test(text))return fail('Choose off, notification, or ringing alarm.');
    const modeText=text.replace(/^.*\b(?:should be|change[^,;]*? to)\s+/i,'')
      .replace(/^make\s+.+?\s+(?:an?\s+)?(?=ringing alarms?\b)/i,'');
    const modeRe = item => new RegExp(`\\b${item==='notification'?'notif\\w*':item==='alarm'?'alarms?':item}\\b`,'i');
    const choices=ASSISTANT_FOCUS_REMINDER_MODES.filter(item=>modeRe(item).test(modeText));
    if(choices.length>1)return fail('Choose one delivery mode: off, notification, or ringing alarm.');
    const mode = /\bno reminders?\b/i.test(text)?'off':ASSISTANT_FOCUS_REMINDER_MODES.find(item => modeRe(item).test(modeText))
      ||(/\bring(?:ing)?\b/i.test(text)?'alarm':null)
      || (/\b(?:remind|warn|alert|notify|heads[ -]?up|tell)\b/i.test(text)?'notification':null);
    if(!mode)return fail('Choose off, notification, or ringing alarm.');
    return {ok:true, op:'set', value:mode};
  }
  if(fieldId === 'reminderTravelLead' || fieldId === 'reminderStartLead' || fieldId === 'reminderSecondLead' || fieldId === 'reminderMissedLead'){
    const mins = parseInt(text, 10);
    const allowed = fieldId === 'reminderMissedLead' ? ASSISTANT_FOCUS_MISSED_LEADS : ['reminderStartLead','reminderSecondLead'].includes(fieldId) ? ASSISTANT_FOCUS_EVENT_LEADS : ASSISTANT_FOCUS_LEADS;
    if(!allowed.includes(mins))return fail(`Use one of these lead times: ${allowed.join(', ')} minutes.`);
    return {ok:true, op:'set', value:mins};
  }
  const settings = assistantFocusSettings();
  const places = settings.locations || [];
  const matchPlace = name => {
    const exact = places.find(place => place.id === name);
    if(exact)return {ok:true, item:exact};
    return assistantFocusMatchCatalog(places, name);
  };
  const unknown = (found, label, name) => {
    const quoted = String(name || '').trim().replace(/^["“']|["”'.!?]+$/g, '');
    const error = !quoted ? `Choose a saved ${label}.`
      : found.error === 'AMBIGUOUS' ? `More than one saved ${label} matches “${quoted}”. Which one?`
      : `“${quoted}” isn’t a saved ${label}. Which one did you mean?`;
    return {ok:false, error, choices:(found.matches || []).map(item => ({id:item.id, label:item.name}))};
  };
  if(fieldId === 'places' || fieldId === 'weatherLocationId'){
    const whole = matchPlace(text);
    const names = fieldId === 'places' && !whole.ok ? text.split(/[,;]|\band\b/i).map(name => name.trim()).filter(Boolean) : [text];
    const ids = [], missing = [];
    for(const name of names){
      const found = name === text ? whole : matchPlace(name);
      if(!found.ok)missing.push({found, name});
      else ids.push(found.item.id);
    }
    if(missing.length)return {...unknown(missing[0].found, 'place', missing[0].name), selection:ids};
    return {ok:true, op:'set', value:fieldId === 'places' ? ids : ids[0]};
  }
  if(fieldId === 'topics'){
    const topics = assistantParseTopicsArg(session?._fieldLiteral ? text.split(',') : text);
    if(!topics?.length)return fail('Name at least one topic.');
    const catalog = (settings.topics || []).map(name => ({id:name, name}));
    const values = [];
    for(const topic of topics){
      const found = assistantFocusMatchCatalog(catalog, topic);
      if(found.error === 'AMBIGUOUS')return unknown(found, 'topic', topic);
      values.push(found.ok ? found.item.name : topic);
    }
    return {ok:true, op:'set', value:[...new Set(values)]};
  }
  if(fieldId === 'links'){
    if(!/https?:\/\/|www\.|[a-z][a-z0-9+.-]*:|\b(?:call|whatsapp|facetime)\b|^\+?\d[\d\s().-]{3,}$/i.test(text))return fail('Use an explicit web, phone, or app link.');
    const urls = text.match(/(?:https?:\/\/|www\.)[^\s,;]+/gi);
    const links = assistantParseLinksArg(urls || text.split(/[,;]\s*/));
    return links && links.length ? {ok:true, op:'set', value:links} : fail('Use a valid web, phone, or app link.');
  }
  if(fieldId === 'locationPrefs'){
    const whole = matchPlace(text);
    const rows = Array.isArray(raw) ? raw : whole.ok ? [{name:text,level:'high'}]
      : assistantParsePlacePrefsText(text.replace(/\s+as (?:the |a )?(?:place|location)\s*$/i, ''));
    if(!rows)return fail('Use prefer or avoid followed by a saved place.');
    const prefs = {...(session?._fieldBaseline?.locationPrefs || (session && assistantFocusMaterialize(session).locationPrefs))};
    const resolved = [], missing = [], preferencePatch = {};
    for(const row of rows){
      if(!row.name || !['high','little','avoid'].includes(row.level))return fail('Choose a saved place and its preference.');
      const found = matchPlace(row.name);
      if(!found.ok)missing.push({found,name:row.name});
      else {prefs[found.item.id] = row.level;preferencePatch[found.item.id] = row.level;resolved.push(found.item.id);}
    }
    if(missing.length)return {...unknown(missing[0].found,'place',missing[0].name),selection:resolved,
      preferenceLevel:rows.every(row=>row.level===rows[0].level)?rows[0].level:''};
    return {ok:true, op:'set', value:prefs, preferencePatch};
  }
  if(fieldId === 'weatherProfile'){
    if(/^(inherit|use (?:the )?place.?s weather)$/i.test(text))return {ok:true, op:'set', value:{mode:'inherit', profileId:null}};
    const profiles = settings.weatherProfiles || [];
    const exact = profiles.find(profile => profile.id === text);
    const found = exact ? {ok:true, item:exact} : assistantFocusMatchCatalog(profiles, text);
    if(!found.ok)return unknown(found, 'weather profile', text);
    return {ok:true, op:'set', value:{mode:'profile', profileId:found.item.id}};
  }
  if(fieldId === 'weatherRules'){
    const parsed = assistantParseWeatherRulesFromText(text);
    return parsed && parsed.rules && parsed.rules.length ? {ok:true, op:'set', value:parsed.rules} : fail('Describe a weather rule such as temperature above 10 C.');
  }
  if(fieldId === 'scheduleOptions'){
    const options = [];
    for(const part of text.split(';').map(part => part.trim()).filter(Boolean)){
      const parsed = assistantParseScheduleOptionText(part, {places}) || (/^\d/.test(part) ? assistantParseScheduleOptionText(`from ${part}`, {places}) : null);
      if(!parsed || !parsed.option)return fail('Give each alternative a start and end time, with optional weekdays and place.');
      options.push(parsed.option);
    }
    return options.length ? {ok:true, op:'set', value:normalizeHabitScheduleOptions(options)} : fail('Describe a schedule alternative.');
  }
  if(fieldId === 'scheduleLinks'){
    const orderText = (text.match(/\b(?:before|after)\s+.+/i) || [text])[0];
    const parsed = assistantParseOrderText(orderText);
    if(!parsed || !parsed.links)return fail('Use before or after followed by an item name.');
    const modifiers = assistantParseOrderModifiers(text);
    const data = load().filter(item => item.hid !== session.targetId);
    const links = [];
    for(const link of parsed.links){
      const row = {...link, ...modifiers};
      let found = assistantResolveOrderLink(row.name, data, row, [], null);
      if(!found?.ok&&found?.error!=='AMBIGUOUS'){
        const bare=row.name.replace(/\s+(?:workout|habit|task|event)$/i,'');
        if(bare!==row.name)found=assistantResolveOrderLink(bare,data,row,[],null);
      }
      if(!found || !found.ok)return fail(found && found.ask || 'Choose a saved item for the order.');
      links.push(found.link);
    }
    if(session && session.operation === 'edit' && /^(?:also\b|add\b)/i.test(text.trim())){
      const existing = (assistantFocusMaterialize(session).scheduleLinks || []).map(row => ({...row}));
      for(const link of links){
        const idx = existing.findIndex(row => row.anchorHid === link.anchorHid && row.direction === link.direction);
        if(idx >= 0)existing.splice(idx, 1, link);
        else existing.push(link);
      }
      return {ok:true, op:'set', value:existing};
    }
    return {ok:true, op:'set', value:links};
  }
  return fail('I can’t apply that setting yet.');
}

function assistantFocusStageWeatherRules(session, rules, merge){
  const settings = assistantFocusSettings();
  const currentId = session.source && session.source.weatherProfileId;
  const shared = load().some(item => item.hid !== session.targetId && item.weatherProfileId === currentId);
  const staged = session.dependencies.weatherProfile;
  const edit = currentId && !shared;
  const id = staged && staged.id || (edit ? currentId : `wx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,7)}`);
  let nextRules = assistantFocusClone(rules);
  if(merge){
    const existing = staged && Array.isArray(staged.rules) ? staged.rules
      : (currentId ? ((settings.weatherProfiles || []).find(profile => profile.id === currentId) || {}).rules : null);
    if(Array.isArray(existing) && existing.length){
      const merged = assistantFocusClone(existing);
      for(const rule of nextRules){
        const idx = merged.findIndex(row => row && row.metric === rule.metric);
        if(idx >= 0)merged.splice(idx, 1, rule);
        else merged.push(rule);
      }
      nextRules = merged;
    }
  }
  session.dependencies.weatherProfile = {
    mode:edit ? 'edit' : 'create', id,
    name:edit ? ((settings.weatherProfiles || []).find(profile => profile.id === currentId) || {}).name || 'Weather' : 'Weather for this item',
    rules:nextRules
  };
}

// The first place on an item ties it to that place, as in the editor. An
// explicit policy, or places it already had, keep the current choice.
function assistantFocusFirstPlace(session){
  const places = session.changes.find(change => change.field === 'places');
  const pureRemoval = Boolean(places && Array.isArray(places.collectionEdits) && places.collectionEdits.length
    && places.collectionEdits.every(edit => edit && edit.op === 'remove'));
  const relevant = session.kind !== 'event' && !pureRemoval && places?.op === 'set' && places.value?.length;
  if(!relevant){
    session.changes = session.changes.filter(change => !change.placeFollowup);
    return;
  }
  const saved = session.source || session.createBaseline;
  if(saved?.anywhereAllowed === false || (saved?.locationIds || []).length || session.changes.some(change => change.field === 'anywhereAllowed')
    || session.jobs?.some(job => job.id === 'anywhereAllowed' && job.preserved)
    || session.unresolved.some(row => row.field === 'places' || row.field === 'anywhereAllowed'))return;
  assistantFocusStage(session, {field:'anywhereAllowed', value:false, op:'set', source:places.source});
  const staged = session.changes.find(change => change.field === 'anywhereAllowed');
  if(staged)staged.placeFollowup = true;
}

function assistantFocusCorrect(session, fieldId, raw){
  if(!session)return {ok:false, error:'Nothing is open to edit.'};
  assistantFocusContinueSavedCreate(session);
  if(fieldId === 'occurrenceDate'){
    const set = assistantFocusSetScope(session, 'occurrence', raw);
    session.correctionError = set.ok ? '' : set.error;
    return set;
  }
  const parsed = assistantFocusNormalize(fieldId, raw, session);
  if(!parsed.ok){
    session.correctionError = parsed.error;
    assistantFocusUnresolve(session, {field:fieldId, family:(assistantFocusField(fieldId) || {}).family, question:parsed.error, choices:parsed.choices, selection:parsed.selection,preferenceLevel:parsed.preferenceLevel});
    session.interpretationApproved = null;
    return parsed;
  }
  session.correctionError = '';
  if(fieldId === 'topics'){
    const known = new Set((assistantFocusSettings().topics || []).map(topic => topic.toLowerCase()));
    session.dependencies.topics = (parsed.value || []).filter(topic => !known.has(topic.toLowerCase()));
  }
  if(fieldId === 'weatherRules'){
    assistantFocusStageWeatherRules(session, parsed.value);
  }else if(fieldId === 'weatherProfile')session.dependencies.weatherProfile = null;
  assistantFocusStage(session, {
    op:parsed.op,
    field:fieldId,
    value:parsed.value,
    source:'correction',
    origin:'correction',
    uncertain:false
  });
  if(fieldId === 'places')assistantFocusFirstPlace(session);
  return {ok:true, change:session.changes.find(row => row.field === fieldId)};
}

// Only a known unanswered field gets a value picker. These are local controls:
// choosing a value stages it for review through the same confirmation flow.
function assistantFocusQuestionPicker(session, question){
  const field = assistantFocusField(question?.field);
  if(!field || question.notice || !assistantFocusFieldApplies(field.id, assistantFocusState(session, assistantFocusMaterialize(session))))return null;
  if(field.family === 'reminders' && !window.TingsNative?.isNative)return null;
  if((question.choices || []).some(choice => ['series-place','skip-place'].includes(choice.id)))return null;
  const settings = assistantFocusSettings();
  let options, multiple = false;
  if(['places','locationPrefs','weatherLocationId'].includes(field.id)){
    options = (settings.locations || []).map(row => ({id:row.id, label:row.name}));
    multiple = field.id === 'locationPrefs' || field.id === 'places' && !session.placeResolution;
  }else if(field.id === 'topics'){
    options = (settings.topics || []).map(name => ({id:name, label:name})); multiple = true;
  }else if(field.id === 'weatherProfile'){
    options = (settings.weatherProfiles || []).map(row => ({id:row.id, label:row.name}));
  }else if(!question.choices?.length){
    const enums = {
      priority:['0','1','2','3','4','5'], kind:['habit','task'], habitKind:['build','limit','stop'],
      repeatMode:['routine','opportunity'], conditionTrigger:['weather','location'],
      appointmentRepeat:['once','weekly','monthly'],
      reminderDueDays:['0','1','2','7']
    };
    const booleans = ['autoCompleteOnVisit','tapStartsSession','reminderDnd','hardDue','breakable','trackValue','pinned','anywhereAllowed','showWeather','showWeatherAtLocation','allowedTimeFixedStart'];
    let values = enums[field.id];
    if(booleans.includes(field.id))values = ['yes','no'];
    if(/^reminder(?:Start|Second|Due|End|TravelStart|TravelEnd|Missed)$/.test(field.id))values = ASSISTANT_FOCUS_REMINDER_MODES;
    if(field.id === 'reminderSound'){
      options = assistantFocusSoundCatalog().map(choice => ({id:choice.id === '' ? 'inherit' : choice.id, label:choice.name}));
    }
    if(field.id === 'reminderMissedLead')values = ASSISTANT_FOCUS_MISSED_LEADS.map(String);
    else if(['reminderStartLead','reminderSecondLead'].includes(field.id))values = ASSISTANT_FOCUS_EVENT_LEADS.map(String);
    else if(field.id === 'reminderTravelLead')values = ASSISTANT_FOCUS_LEADS.map(String);
    if(values)options = values.map(id => ({id, label:assistantFocusPickerLabel(field.id, id)}));
  }
  if(!options?.length)return null;
  // Reuse the validators, including native-only field availability, when
  // constructing finite menus. Catalog IDs are exact and never model evidence.
  if(!multiple && !['weatherLocationId','weatherProfile','places'].includes(field.id))options = options.filter(option => assistantFocusNormalize(field.id, option.id, session).ok);
  return options.length ? {field:field.id, label:field.label, multiple, options, selection:question.selection || []} : null;
}

function assistantFocusPickerLabel(fieldId, id){
  if(fieldId === 'priority')return `P${id}`;
  if(fieldId === 'reminderDueDays')return id === '0' ? 'On the due date' : `${id} day${id === '1' ? '' : 's'} before`;
  if(fieldId.endsWith('Lead')){
    const minutes = Number(id);
    const label = NATIVE_EVENT_REMINDER_LEADS.find(([value]) => value === minutes)?.[1] || `${minutes} min before`;
    return label.charAt(0).toUpperCase() + label.slice(1);
  }
  const named = {yes:'Yes', no:'No', habit:'Habit', task:'Task', build:'Build', limit:'Limit', stop:'Stop',
    routine:'Regular rhythm', opportunity:'When conditions fit', weather:'Weather', location:'Near a place',
    once:'Once', weekly:'Weekly', off:'Off', notification:'Notification', alarm:'Ringing alarm'};
  return named[id] || id;
}

function assistantFocusPickCountLabel(count){
  return count ? `Use ${count} selected` : 'Select at least one';
}

// Multi-select chips toggle in the DOM only; their values stage on the apply
// tap. A single-select chip stages its value directly.
function assistantFocusPickerClick(target){
  const box = target.closest('[data-focus-picker]');
  if(!box)return null;
  const field = box.dataset.focusPicker;
  const chip = target.closest('[data-focus-option]');
  if(box.dataset.multiple !== 'true')return chip ? {field, values:[chip.dataset.focusOption]} : null;
  const pressed = () => [...box.querySelectorAll('[data-focus-option][aria-pressed="true"]')];
  if(chip){
    chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
    const apply = box.querySelector('[data-focus-pick]');
    const count = pressed().length;
    if(apply){apply.disabled = !count; apply.textContent = assistantFocusPickCountLabel(count);}
    return {field, values:null};
  }
  if(!target.closest('[data-focus-pick]'))return null;
  return {field, values:pressed().map(row => row.dataset.focusOption),preferenceLevel:box.querySelector('[data-focus-preference]')?.value};
}

// Filter catalog controls in place so hidden selected values stay selected.
function assistantFocusPickerFilter(target){
  if(!target.matches('[data-focus-filter]'))return;
  const box=target.closest('[data-focus-picker]');
  const query=assistantFocusNorm(target.value);
  let visible=0;
  box.querySelectorAll('[data-focus-option]').forEach(chip=>{
    chip.hidden=!assistantFocusNorm(chip.textContent).includes(query);
    if(!chip.hidden)visible++;
  });
  const empty=box.querySelector('[data-focus-empty]');
  if(empty)empty.hidden=visible>0;
}

function assistantFocusPickValues(session, fieldId, values, preferenceLevel){
  const question = session?.unresolved.find(row => row.field === fieldId);
  if(!question || session._focusInFlight)return {ok:false, error:'That question is no longer available.'};
  const picker = assistantFocusQuestionPicker(session, question);
  const ids = [...new Set(values)];
  if(!picker || !ids.length || (!picker.multiple && ids.length !== 1)
    || ids.some(id => !picker.options.some(option => option.id === id)))return {ok:false, error:'Choose an available value.'};
  if(!picker.multiple)return assistantFocusChoose(session, fieldId, ids[0], true);
  if(fieldId === 'locationPrefs'){
    const level=preferenceLevel || question.preferenceLevel || 'high';
    if(!['high','little','avoid'].includes(level))return {ok:false,error:'Choose a preference.'};
    const prefs={...assistantFocusMaterialize(session).locationPrefs};
    const patch = {};
    ids.forEach(id=>{prefs[id]=level; patch[id]=level;});
    assistantFocusContinueSavedCreate(session);
    assistantFocusStage(session,{field:fieldId,value:prefs,preferencePatch:session.bulk ? patch : null,origin:'correction',source:'choice'});
    session.correctionError='';
    return {ok:true};
  }
  if(fieldId === 'topics')session.dependencies.topics = [];
  if(fieldId === 'places')session.placeResolution = null;
  assistantFocusContinueSavedCreate(session);
  assistantFocusStage(session, {field:fieldId, value:ids, origin:'correction', source:'choice'});
  if(fieldId === 'places' && question.placeOnly)assistantFocusStage(session, {field:'anywhereAllowed', value:false, origin:'correction', source:'choice'});
  if(fieldId === 'places')assistantFocusFirstPlace(session);
  session.correctionError = '';
  return {ok:true};
}

function assistantFocusChoose(session, fieldId, value, fromPicker = false){
  const question = session.unresolved.find(item => item.field === fieldId);
  const choice = question && question.choices.find(row => (typeof row === 'string' ? row : row.id) === value);
  if(!choice && !fromPicker)return {ok:false, error:'That choice is no longer available.'};
  if(fieldId === 'guidance')return assistantFocusApplyGuidance(session, question, value);
  if(value === 'silent-reminders-off' || value === 'silent-sound'){
    session.unresolved = session.unresolved.filter(item => item !== question);
    if(value === 'silent-sound'){
      assistantFocusStage(session, {field:'reminderSound', op:'set', value:'silent', origin:'correction', source:'choice'});
    }else{
      const state = assistantFocusState(session, assistantFocusMaterialize(session));
      for(const id of Object.keys(ASSISTANT_FOCUS_REMINDER_EDGES)){
        if(assistantFocusFieldApplies(id, state)){
          assistantFocusStage(session, {field:id, op:'set', value:'off', origin:'correction', source:'choice'});
        }
      }
    }
    session.interpretationApproved = null;
    session.savedFingerprint = '';
    session.correctionError = '';
    return {ok:true};
  }
  if(fieldId === 'weatherRules' && ['use-profile','use-rules'].includes(value)
    || fieldId === 'hardDue' && ['hard-deadline','allow-delay'].includes(value)){
    const drop = value === 'use-profile' ? 'weatherRules' : value === 'use-rules' ? 'weatherProfile'
      : value === 'hard-deadline' ? 'delayAllowanceDays' : 'hardDue';
    session.changes = session.changes.filter(change => change.field !== drop);
    if(value === 'use-profile')session.dependencies.weatherProfile = null;
    session.unresolved = session.unresolved.filter(item => item !== question);
    session.interpretationApproved = null;
    session.savedFingerprint = '';
    return {ok:true};
  }
  if(question.family === 'request'){
    session.unresolved = session.unresolved.filter(item => item !== question);
    return {ok:true};
  }
  if(fieldId === 'places' && session.placeResolution){
    const pending = session.placeResolution;
    pending.ids.push(value);
    pending.questions.shift();
    if(pending.questions.length){
      assistantFocusUnresolve(session, pending.questions[0]);
      return {ok:true};
    }
    assistantFocusStage(session, {field:'places', value:[...new Set(pending.ids)], origin:'correction', source:'choice'});
    session.placeResolution = null;
    session.correctionError = '';
    assistantFocusFirstPlace(session);
    return {ok:true};
  }
  const result = assistantFocusCorrect(session, fieldId, value);
  return result;
}

function assistantFocusApplyGuidance(session, question, value){
  const phrase = question.phrase || session.currentRequest || '';
  session.unresolved = session.unresolved.filter(item => item !== question);
  if(String(value).startsWith('action:')){
    const built = typeof assistantFocusBuildAction === 'function'
      ? assistantFocusBuildAction(session, value.slice(7), phrase) : null;
    if(built){
      session.itemActions = session.itemActions || [];
      if(Array.isArray(built))session.itemActions.push(...built);
      else session.itemActions.push(built);
    }
    session.interpretationApproved = null;
    session.savedFingerprint = '';
    return {ok:true};
  }
  if(String(value).startsWith('field:')){
    const fieldId = value.slice(6);
    const dates = typeof assistantActionDatePhrases === 'function' ? assistantActionDatePhrases(phrase) : [];
    const dateField = ['dueDate','planByDate','appointmentStartDate','appointmentUntil'].includes(fieldId);
    if(fieldId === 'exceptionTime'){
      assistantFocusStage(session, {field:'exceptionTime', op:'clear', value:null, origin:'correction', source:'guidance'});
      return {ok:true};
    }
    let raw = dateField && dates.length === 1 ? dates[0] : phrase;
    if(dateField)return assistantFocusCorrect(session, fieldId, raw);
    const def = typeof assistantFieldCatalog === 'function' ? assistantFieldCatalog().find(row => row.id === fieldId) : null;
    if(fieldId === 'places'){
      raw = raw.replace(/\bor\b/gi, 'and');
      const names = (assistantFocusSettings().locations || []).map(place => place && place.name).filter(name => name && assistantFocusPhraseIn(raw, name));
      if(names.length) raw = names.join(' and ');
    }
    if(fieldId === 'durationMinutes' && def && typeof assistantGuidanceDurationText === 'function'){
      const cut = assistantGuidanceDurationText(phrase);
      if(cut && cut !== phrase && !assistantFieldNormalize(def, phrase, session).ok && assistantFieldNormalize(def, cut, session).ok) raw = cut;
    }
    if(def && typeof assistantFieldNormalize === 'function'){
      const parsed = assistantFieldNormalize(def, raw, session);
      if(parsed.ok){
        for(const change of parsed.changes || []){
          assistantFocusStage(session, {field:change.field, op:change.op, value:change.value, origin:'correction', source:'guidance'});
        }
        return {ok:true};
      }
      assistantFocusUnresolve(session, {field:fieldId, family:def.family, question:parsed.error || `What value should I use for ${def.label.toLowerCase()}?`});
      return {ok:false, error:parsed.error || ''};
    }
    return assistantFocusCorrect(session, fieldId, raw);
  }
  return {ok:false, error:'That choice is no longer available.'};
}

function assistantFocusClearEndpoint(record, prefix){
  if(typeof assistantClearEndpointFields === 'function'){
    assistantClearEndpointFields(record, prefix);
    return;
  }
  record[prefix] = null;
  record[prefix + 'Anchor'] = null;
  record[prefix + 'OffsetMin'] = 0;
  record[prefix + 'AnchorHabitId'] = null;
  record[prefix + 'Combine'] = null;
  record[prefix + 'Anchor2'] = null;
  record[prefix + 'OffsetMin2'] = 0;
  record[prefix + 'AnchorHabitId2'] = null;
  record[prefix + 'FixedMin2'] = null;
  record[prefix + 'DayOffset'] = 0;
  record[prefix + 'DayOffset2'] = 0;
}

function assistantFocusApplyWindow(record, window, role, data){
  const startPrefix = role === 'preferred' ? 'preferredTimeStart' : 'allowedTimeStart';
  const endPrefix = role === 'preferred' ? 'preferredTimeEnd' : 'allowedTimeEnd';
  if(!window){
    assistantFocusClearEndpoint(record, startPrefix);
    assistantFocusClearEndpoint(record, endPrefix);
    return;
  }
  if(typeof assistantWriteWindowToRecord === 'function'){
    assistantWriteWindowToRecord(record, window, role, data);
    return;
  }
  if(window.start && window.start.kind === 'clock')record[startPrefix] = window.start.minutes;
  if(window.end && window.end.kind === 'clock')record[endPrefix] = window.end.minutes;
}

function assistantFocusApplyTarget(record, scratch){
  if(record.type === 'task' || record.type === 'zero' || record.appointment){
    if(record.type === 'task' || record.type === 'zero')record.target = record.appointment ? record.target : null;
    return;
  }
  if(scratch.times == null && scratch.days == null && scratch.mode == null)return;
  const parts = typeof rhythmParts === 'function' && record.target != null ? rhythmParts(record.target) : {times:1, days:7};
  const times = scratch.times != null ? scratch.times : parts.times;
  const days = scratch.days != null ? scratch.days : parts.days;
  if(record.repeatMode === 'opportunity')record.target = days;
  else record.target = typeof targetFromRhythmParts === 'function' ? targetFromRhythmParts(times, days) : days / times;
}

function assistantFocusExceptionEntry(record, key){
  if(!record.appointment)return null;
  if(!record.appointment.exceptions || typeof record.appointment.exceptions !== 'object')record.appointment.exceptions = {};
  if(!record.appointment.exceptions[key])record.appointment.exceptions[key] = {};
  return record.appointment.exceptions[key];
}

function assistantFocusScopedField(fieldId, session){
  if(session.kind !== 'event' || session.eventScope !== 'occurrence')return fieldId;
  return {durationMinutes:'exceptionDuration', emoji:'exceptionEmoji', emojiBgColor:'exceptionColor', appointmentStartMinute:'exceptionTime'}[fieldId] || fieldId;
}

function assistantFocusWrite(record, change, session, scratch, data){
  change = Object.assign({}, change, {field:assistantFocusScopedField(change.field, session)});
  const op = change.op;
  const value = change.value;
  if(change.field === 'name')record.name = op === 'clear' ? '' : String(value || '').slice(0, 60);
  else if(change.field === 'kind'){
    if(value === 'task'){
      record.type = 'task';
      record.target = null;
      record.repeatMode = 'routine';
    }else if(record.type === 'task'){
      record.type = 'keepup';
      record.dueDate = null;
      record.eventTime = null;
      record.hardDue = false;
    }
  }else if(change.field === 'habitKind'){
    record.type = value;
    if(value === 'zero' || value === 'task')record.target = null;
    if(value !== 'keepup')record.repeatMode = 'routine';
  }else if(change.field === 'emoji')record.emoji = op === 'clear' ? '' : (typeof cleanMark === 'function' ? cleanMark(value) : value);
  else if(change.field === 'emojiBgColor')record.emojiBgColor = op === 'clear' ? '' : value;
  else if(change.field === 'priority')record.priority = value;
  else if(change.field === 'timesPerPeriod')scratch.times = value;
  else if(change.field === 'periodDays')scratch.days = value;
  else if(change.field === 'repeatMode'){
    record.repeatMode = value;
    scratch.mode = value;
  }else if(change.field === 'conditionTrigger')record.conditionTrigger = value;
  else if(change.field === 'conditionRadiusM')record.conditionRadiusM = value;
  else if(change.field === 'dueDate'){
    record.dueDate = op === 'clear' ? null : value;
    // A date-only edit moves an existing clock time with the task. Otherwise
    // its fixed session would remain on the old day despite the new review.
    if(record.eventTime != null){
      const clock = new Date(record.eventTime);
      const label = assistantClockLabel(clock.getHours()*60+clock.getMinutes());
      const ts = record.dueDate == null ? null : (typeof parseTaskWhen === 'function'
        ? parseTaskWhen(dateKey(record.dueDate), label)
        : new Date(`${dateKey(record.dueDate)}T${label}`).getTime());
      record.eventTime = Number.isFinite(ts) ? ts : null;
    }
  }
  else if(change.field === 'dueTime'){
    if(op === 'clear' || record.dueDate == null)record.eventTime = null;
    else {
      const key = typeof dateKey === 'function' ? dateKey(record.dueDate) : '';
      const label = typeof assistantClockLabel === 'function' ? assistantClockLabel(value) : value;
      const ts = typeof parseTaskWhen === 'function'
        ? parseTaskWhen(key, label)
        : (key && label ? new Date(`${key}T${label}`).getTime() : NaN);
      record.eventTime = Number.isFinite(ts) ? ts : null;
    }
  }else if(change.field === 'hardDue'){
    record.hardDue = value === true;
    if(value === true)record.delayAllowanceDays = 0;
    else if(!record.delayAllowanceDays)record.delayAllowanceDays = 1;
  }else if(change.field === 'planByDate')record.planByDate = op === 'clear' ? null : value;
  else if(change.field === 'earlyWindowDays')record.earlyWindowDays = value;
  else if(change.field === 'delayAllowanceDays'){
    record.delayAllowanceDays = value;
    record.hardDue = record.type === 'task' && record.dueDate != null && value === 0;
  }else if(change.field === 'allowedWeekdays')record.allowedWeekdays = op === 'clear' ? [] : value.slice();
  else if(change.field === 'allowedMonthDays')record.allowedMonthDays = op === 'clear' ? [] : value.slice();
  else if(change.field === 'preferredWeekdays')record.preferredWeekdays = op === 'clear' ? [] : value.slice();
  else if(change.field === 'preferredMonthDays')record.preferredMonthDays = op === 'clear' ? [] : value.slice();
  else if(change.field === 'allowedOrdinalWeekdays' || change.field === 'preferredOrdinalWeekdays')record[change.field] = op === 'clear' ? [] : value.map(rule=>({...rule}));
  else if(change.field === 'allowedWindow'){
    if(op === 'clear')assistantFocusApplyWindow(record, null, 'allowed', data);
    else assistantFocusApplyWindow(record, value, 'allowed', data);
    if(!session.changes.some(row => row.field === 'allowedTimeFixedStart'))record.allowedTimeFixedStart = false;
  }else if(change.field === 'preferredWindow'){
    if(op === 'clear')assistantFocusApplyWindow(record, null, 'preferred', data);
    else assistantFocusApplyWindow(record, value, 'preferred', data);
  }else if(change.field === 'allowedTimeFixedStart'){
    record.allowedTimeFixedStart = value === true;
    if(value === true){
      assistantFocusClearEndpoint(record, 'allowedTimeEnd');
      record.allowedTimeEnd = null;
    }
  }else if(change.field === 'durationMinutes')record.durationMinutes = value;
  else if(change.field === 'breakable')record.breakable = value === true;
  else if(change.field === 'minChunkMinutes')record.minChunkMinutes = value;
  else if(change.field === 'minGapMinutes')record.minGapMinutes = op === 'clear' ? 0 : value;
  else if(change.field === 'timerAutoStopMinutes')record.timerAutoStopMinutes = op === 'clear' ? null : value;
  else if(change.field === 'autoMarkMinutes')record.autoMarkMinutes = op === 'clear' ? null : value;
  else if(change.field === 'tapStartsSession')record.tapStartsSession = value === true;
  else if(change.field === 'trackValue')record.trackValue = value === true;
  else if(change.field === 'places'){
    if(session && session.bulk && Array.isArray(change.collectionEdits) && change.collectionEdits.length){
      let list = Array.isArray(record.locationIds) ? record.locationIds.slice() : [];
      for(const edit of change.collectionEdits){
        const ids = Array.isArray(edit.ids) ? edit.ids : [];
        if(edit.op === 'add'){
          for(const id of ids)if(!list.includes(id))list.push(id);
        }else if(edit.op === 'remove'){
          list = list.filter(id => !ids.includes(id));
          if(record.locationPrefs && typeof record.locationPrefs === 'object'){
            record.locationPrefs = Object.fromEntries(Object.entries(record.locationPrefs).filter(([id]) => !ids.includes(id)));
          }
        }
      }
      record.locationIds = list;
    }else{
      record.locationIds = op === 'clear' ? [] : value.slice();
      if(session && session.bulk && record.locationPrefs && typeof record.locationPrefs === 'object'){
        const allowed = new Set(record.locationIds);
        record.locationPrefs = Object.fromEntries(Object.entries(record.locationPrefs).filter(([id]) => allowed.has(id)));
      }
    }
  }
  else if(change.field === 'autoCompleteOnVisit')record.autoCompleteOnVisit = value === true;
  else if(change.field === 'anywhereAllowed')record.anywhereAllowed = value === true;
  else if(change.field === 'locationPrefs'){
    if(op === 'clear'){
      record.locationPrefs = {};
    }else if(session && session.bulk && change.preferencePatch){
      record.locationPrefs = Object.assign({}, record.locationPrefs || {}, change.preferencePatch);
      record.locationIds = [...new Set((record.locationIds || []).concat(Object.keys(change.preferencePatch)))];
    }else{
      record.locationPrefs = Object.assign({}, value);
      record.locationIds = [...new Set((record.locationIds || []).concat(Object.keys(record.locationPrefs)))];
    }
  }
  else if(change.field === 'weatherProfile'){
    record.weatherProfileMode = op === 'clear' ? 'none' : value.mode;
    record.weatherProfileId = value && value.mode === 'profile' ? value.profileId : null;
  }else if(change.field === 'weatherRules' && session.dependencies.weatherProfile){
    record.weatherProfileMode = 'profile';
    record.weatherProfileId = session.dependencies.weatherProfile.id;
  }else if(change.field === 'showWeather')record.showWeather = value === true;
  else if(change.field === 'showWeatherAtLocation')record.showWeatherAtLocation = value === true;
  else if(change.field === 'weatherLocationId')record.weatherLocationId = op === 'clear' ? null : value;
  else if(change.field === 'scheduleOptions')record.scheduleOptions = op === 'clear' ? [] : value.slice();
  else if(change.field === 'scheduleLinks')record.scheduleLinks = op === 'clear' ? [] : value.filter(link => !link || link.anchorHid !== record.hid).slice();
  else if(change.field === 'topics'){
    if(session && session.bulk && Array.isArray(change.collectionEdits) && change.collectionEdits.length){
      let list = Array.isArray(record.topics) ? record.topics.slice() : [];
      for(const edit of change.collectionEdits){
        const ids = Array.isArray(edit.ids) ? edit.ids : [];
        if(edit.op === 'add'){
          for(const topic of ids){
            if(!list.some(t => String(t).toLowerCase() === String(topic).toLowerCase()))list.push(topic);
          }
        }else if(edit.op === 'remove'){
          const drop = new Set(ids.map(t => String(t).toLowerCase()));
          list = list.filter(t => !drop.has(String(t).toLowerCase()));
        }
      }
      record.topics = list;
    }else{
      record.topics = op === 'clear' ? [] : value.slice();
    }
  }
  else if(change.field === 'pinned')record.pinned = value === true;
  else if(change.field === 'snoozedUntil')record.snoozedUntil = op === 'clear' ? null : value;
  else if(change.field === 'snoozedDates')record.snoozedDates = op === 'clear' ? [] : value.slice();
  else if(change.field === 'sharedDisplay'){
    record.showOnSharedDisplay = value !== 'hidden';
    record.allowSharedDisplayCompletion = value === 'complete';
  }else if(change.field === 'links')record.links = op === 'clear' ? [] : value.slice();
  else if(change.field === 'appointmentRepeat' && record.appointment){
    record.appointment.repeat = value;
    if(value === 'weekly' && (!Array.isArray(record.appointment.weekdays) || !record.appointment.weekdays.length)
      && record.appointment.startDate && !session.changes.some(c => c.field === 'appointmentWeekdays')){
      const d = new Date(`${record.appointment.startDate}T12:00:00`);
      if(!Number.isNaN(d.getTime()))record.appointment.weekdays = [d.getDay()];
    }
  }
  else if(change.field === 'appointmentStartDate' && record.appointment)record.appointment.startDate = value;
  else if(change.field === 'appointmentWeekdays' && record.appointment)record.appointment.weekdays = value.slice();
  else if(change.field === 'appointmentOrdinalWeekdays' && record.appointment)record.appointment.ordinalWeekdays = value.map(rule=>({...rule}));
  else if(change.field === 'appointmentUntil' && record.appointment)record.appointment.until = op === 'clear' ? '' : value;
  else if(change.field === 'appointmentStartMinute' && record.appointment)record.appointment.startMinute = value;
  else if(String(change.field).startsWith('exception') && record.appointment){
    const key = session.occurrenceDate || record.appointment.startDate;
    if(!key)return;
    if(change.field === 'exceptionReset'){
      delete record.appointment.exceptions[key];
      return;
    }
    const entry = assistantFocusExceptionEntry(record, key);
    if(!entry)return;
    if(change.field === 'exceptionTime'){
      if(op === 'clear'){
        delete entry.startMinute;
        if(!Object.keys(entry).length)delete record.appointment.exceptions[key];
      }else entry.startMinute = value;
    }
    else if(change.field === 'exceptionDuration')entry.durationMinutes = value;
    else if(change.field === 'exceptionEmoji'){
      if(op === 'clear')delete entry.emoji;
      else entry.emoji = value;
    }else if(change.field === 'exceptionColor'){
      if(op === 'clear')delete entry.emojiBgColor;
      else entry.emojiBgColor = value;
    }else if(change.field === 'exceptionCancelled'){
      if(value === true)entry.cancelled = true;
      else{
        delete entry.cancelled;
        if(!Object.keys(entry).length)delete record.appointment.exceptions[key];
      }
    }
  }
}

function assistantFocusMaterialize(session, baseline){
  const data = typeof load === 'function' ? load() : [];
  const record = baseline ? assistantFocusClone(baseline) : assistantFocusBaseline(session);
  if(record.appointment){
    record.appointment = assistantFocusClone(record.appointment);
    record.appointment.exceptions = Object.assign({}, record.appointment.exceptions || {});
  }
  const scratch = {times:null, days:null, mode:null};
  const ordered = session.changes.map((change, index) => ({change, index}))
    .sort((a, b) => assistantFocusWriteOrder(a.change.field) - assistantFocusWriteOrder(b.change.field) || a.index - b.index);
  ordered.forEach(row => assistantFocusWrite(record, row.change, session, scratch, data));
  assistantFocusApplyTarget(record, scratch);
  if(record.appointment && typeof normalizeAppointment === 'function'){
    const normalized = normalizeAppointment(record.appointment);
    if(normalized)record.appointment = normalized;
  }
  if(typeof primaryPreferredLocationId === 'function'){
    record.preferredLocationId = primaryPreferredLocationId(record.locationPrefs, record.locationIds);
  }
  // Review and Save share the persistence normalizer: derived deadline flags,
  // flexibility aliases, event projections and order-link defaults must agree.
  // Include saved partners so normalization retains valid order references.
  if(typeof normalize!=='function')return record;
  const normalized=normalize([record,...data.filter(item=>item.hid!==record.hid)]);
  // Switching weekly/one-off recurrence projects the record's type and date.
  // Settle their derived flags too, before persistence normalizes it again.
  return record.appointment?normalize(normalized)[0]:normalized[0];
}

function assistantFocusFormatWeekdays(days){
  if(!days || !days.length)return 'any day';
  return days.map(day => ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'][day] || day).join(', ');
}

function assistantFocusFormatEndpoint(end, data){
  if(!end || end.kind === 'unset')return 'open';
  let label = '';
  if(end.kind === 'clock')label = typeof assistantFriendlyClock === 'function' ? assistantFriendlyClock(end.minutes) : String(end.minutes);
  else if(end.kind === 'anchor')label = prayerDisplayName(end.anchor);
  else if(end.kind === 'habit'){
    const match = (data || []).find(item => item && item.hid === end.habitId);
    label = match && match.name || end.habitName || 'another item';
  }
  if(end.offsetMin)label += end.offsetMin > 0 ? ` + ${end.offsetMin} min` : ` − ${Math.abs(end.offsetMin)} min`;
  if(end.dayOffset === 1)label += ', next day';
  if(end.combine && end.second)label += ` (${end.combine} of ${assistantFocusFormatEndpoint(end.second, data)})`;
  return label;
}

function assistantFocusFormatWindow(record, role, data){
  const prefix = role === 'preferred' ? 'preferredTime' : 'allowedTime';
  if(role !== 'preferred' && record.allowedTimeFixedStart && record.allowedTimeStart != null){
    const clock = typeof assistantFriendlyClock === 'function' ? assistantFriendlyClock(record.allowedTimeStart) : record.allowedTimeStart;
    return `fixed start ${clock}`;
  }
  const start = typeof assistantEndpointFromHabit === 'function' ? assistantEndpointFromHabit(record, prefix + 'Start') : null;
  const end = typeof assistantEndpointFromHabit === 'function' ? assistantEndpointFromHabit(record, prefix + 'End') : null;
  if((!start || start.kind === 'unset') && (!end || end.kind === 'unset'))return 'any time';
  return `${assistantFocusFormatEndpoint(start, data)} to ${assistantFocusFormatEndpoint(end, data)}`;
}

function assistantFocusFormatValue(fieldId, record, session, staged, lookups = {}){
  fieldId = assistantFocusScopedField(fieldId, session);
  // Most labels use only the record. Resolve saved-item names only for windows
  // that can refer to another item, sharing that read within a summary render.
  const data = () => lookups.items ||= (typeof load === 'function' ? load() : []);
  if(!record)return '—';
  if(fieldId === 'name')return record.name || '—';
  if(fieldId === 'kind')return record.appointment ? 'event' : (record.type === 'task' ? 'task' : 'habit');
  if(fieldId === 'habitKind')return record.type === 'reduce' ? 'limit' : (record.type === 'zero' ? 'stop' : 'build');
  if(fieldId === 'emoji')return record.emoji || 'none';
  if(fieldId === 'emojiBgColor')return record.emojiBgColor || 'none';
  if(fieldId === 'priority')return `P${record.priority}`;
  if(fieldId === 'timesPerPeriod' || fieldId === 'periodDays'){
    if(record.target == null)return '—';
    const parts = typeof rhythmParts === 'function' ? rhythmParts(record.target) : null;
    if(!parts)return String(record.target);
    return fieldId === 'timesPerPeriod' ? `${parts.times}` : dayCount(parts.days);
  }
  if(fieldId === 'repeatMode')return record.repeatMode === 'opportunity' ? 'when conditions fit' : 'regular rhythm';
  if(fieldId === 'conditionTrigger')return record.conditionTrigger === 'location' ? 'near a place' : 'weather';
  if(fieldId === 'conditionRadiusM')return `${record.conditionRadiusM || 200} m`;
  if(fieldId === 'dueDate')return record.dueDate ? (typeof dateKey === 'function' ? dateKey(record.dueDate) : String(record.dueDate)) : 'none';
  if(fieldId === 'dueTime')return record.eventTime ? new Date(record.eventTime).toLocaleTimeString(undefined, {hour:'numeric', minute:'2-digit'}) : 'none';
  if(fieldId === 'hardDue')return record.hardDue ? 'firm due date' : 'late days allowed';
  if(fieldId === 'planByDate')return record.planByDate ? (typeof dateKey === 'function' ? dateKey(record.planByDate) : String(record.planByDate)) : 'none';
  if(fieldId === 'earlyWindowDays')return `${dayCount(record.earlyWindowDays || 0)} early`;
  if(fieldId === 'delayAllowanceDays')return `${dayCount(record.delayAllowanceDays || 0)} late`;
  if(fieldId === 'allowedWeekdays')return assistantFocusFormatWeekdays(record.allowedWeekdays);
  if(fieldId === 'preferredWeekdays')return assistantFocusFormatWeekdays(record.preferredWeekdays);
  if(fieldId === 'allowedMonthDays')return record.allowedMonthDays && record.allowedMonthDays.length ? record.allowedMonthDays.join(', ') : 'any';
  if(fieldId === 'preferredMonthDays')return record.preferredMonthDays && record.preferredMonthDays.length ? record.preferredMonthDays.join(', ') : 'any';
  if(fieldId === 'allowedOrdinalWeekdays' || fieldId === 'preferredOrdinalWeekdays')return ordinalWeekdaySummary(record[fieldId]) || 'any';
  if(fieldId === 'allowedWindow' || fieldId === 'allowedTimeFixedStart')return assistantFocusFormatWindow(record, 'allowed', data());
  if(fieldId === 'preferredWindow')return assistantFocusFormatWindow(record, 'preferred', data());
  if(fieldId === 'durationMinutes')return `${record.durationMinutes} min`;
  if(fieldId === 'breakable')return record.breakable ? 'split into sessions' : 'one session';
  if(fieldId === 'minChunkMinutes')return `${record.minChunkMinutes} min`;
  if(fieldId === 'minGapMinutes')return record.minGapMinutes ? `${record.minGapMinutes} min` : 'no gap';
  if(fieldId === 'timerAutoStopMinutes')return record.timerAutoStopMinutes ? `${record.timerAutoStopMinutes} min` : 'off';
  if(fieldId === 'autoMarkMinutes')return record.autoMarkMinutes == null ? 'manual' : `${record.autoMarkMinutes} min after the start`;
  if(fieldId === 'tapStartsSession')return record.tapStartsSession ? 'tap starts a session' : 'tap logs completion';
  if(fieldId === 'trackValue')return record.trackValue ? 'log a value' : 'off';
  if(fieldId === 'places')return assistantFocusSummaryText(fieldId, record, session, lookups);
  if(fieldId === 'autoCompleteOnVisit')return record.autoCompleteOnVisit ? 'mark done on an eligible visit' : 'visit completion off';
  if(fieldId === 'anywhereAllowed')return record.anywhereAllowed === false ? 'only the saved places' : 'anywhere is allowed';
  if(fieldId === 'locationPrefs')return assistantFocusSummaryText(fieldId, record, session, lookups);
  if(fieldId === 'weatherProfile' || fieldId === 'weatherRules'){
    if(record.weatherProfileMode === 'none')return 'ignore weather rules';
    if(record.weatherProfileMode !== 'profile')return 'use the place’s weather';
    return record.weatherProfileId || 'profile';
  }
  if(fieldId === 'showWeather')return record.showWeather ? 'show the forecast' : 'hide the forecast';
  if(fieldId === 'showWeatherAtLocation')return record.showWeatherAtLocation ? 'forecast at the place' : 'forecast at home';
  if(fieldId === 'weatherLocationId')return assistantFocusSummaryText(fieldId, record, session, lookups);
  if(fieldId === 'scheduleOptions')return (record.scheduleOptions || []).map(assistantFocusFormatOption).join('\n') || 'none';
  if(fieldId === 'scheduleLinks')return (record.scheduleLinks || []).map(link => `${link.direction} ${link.anchorHid} (${link.adjacency || 'sometime'}${link.requireSameDay ? ', same day' : ''})`).join('\n') || 'none';
  if(fieldId === 'topics')return (record.topics || []).join(', ') || 'none';
  if(fieldId === 'pinned')return record.pinned ? 'pinned' : 'not pinned';
  if(fieldId === 'snoozedUntil')return record.snoozedUntil ? new Date(record.snoozedUntil).toLocaleString(undefined, {weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'not snoozed';
  if(fieldId === 'snoozedDates')return assistantFocusSkippedDaysText(record);
  if(fieldId === 'sharedDisplay')return record.showOnSharedDisplay === false ? 'hidden' : (record.appointment || record.allowSharedDisplayCompletion === false ? 'view only' : 'mark done');
  if(fieldId === 'links')return (record.links || []).map(link => `${link.kind}: ${link.value}`).join('\n') || 'none';
  if(fieldId === 'appointmentRepeat')return record.appointment ? record.appointment.repeat : '—';
  if(fieldId === 'appointmentStartDate')return record.appointment ? record.appointment.startDate : '—';
  if(fieldId === 'appointmentWeekdays')return record.appointment ? assistantFocusFormatWeekdays(record.appointment.weekdays) : '—';
  if(fieldId === 'appointmentOrdinalWeekdays')return record.appointment && typeof ordinalWeekdaySummary === 'function' ? (ordinalWeekdaySummary(record.appointment.ordinalWeekdays) || 'none') : 'none';
  if(fieldId === 'appointmentUntil')return record.appointment && record.appointment.until ? record.appointment.until : 'none';
  if(fieldId === 'appointmentStartMinute')return record.appointment ? (typeof assistantFriendlyClock === 'function' ? assistantFriendlyClock(record.appointment.startMinute) : String(record.appointment.startMinute)) : '—';
  if(String(fieldId).startsWith('exception')){
    const key = session && (session.occurrenceDate || (record.appointment && record.appointment.startDate));
    const entry = key && record.appointment && record.appointment.exceptions ? record.appointment.exceptions[key] : null;
    if(fieldId === 'exceptionReset')return entry ? 'custom date' : 'series values';
    if(!entry)return 'series values';
    if(fieldId === 'exceptionCancelled')return entry.cancelled ? 'cancelled' : 'kept';
    if(fieldId === 'exceptionTime')return entry.startMinute != null ? (typeof assistantFriendlyClock === 'function' ? assistantFriendlyClock(entry.startMinute) : entry.startMinute) : 'series time';
    if(fieldId === 'exceptionDuration')return entry.durationMinutes != null ? `${entry.durationMinutes} min` : 'series duration';
    if(fieldId === 'exceptionEmoji')return entry.emoji || 'series emoji';
    if(fieldId === 'exceptionColor')return entry.emojiBgColor || 'series color';
  }
  if(String(fieldId).startsWith('reminder')){
    const prefs = typeof nativeReminderPreferences === 'function' ? nativeReminderPreferences() : {items:{}};
    const owner = prefs.items && prefs.items[`item:${session.targetId || session.draftId}`] || {};
    const date = session.eventScope === 'occurrence' ? session.occurrenceDate : '';
    let choice = Object.assign({}, owner, date && owner.dates && owner.dates[date]);
    const patch = assistantFocusReminderPatch(session);
    if(staged)choice = Object.assign({}, patch.reset && date ? owner : choice, patch.patch);
    const edge = ASSISTANT_FOCUS_REMINDER_EDGES;
    const lead = ASSISTANT_FOCUS_REMINDER_TIMING;
    if(fieldId === 'reminderDnd')return choice.dnd ? (session.kind === 'event' ? 'DND during event' : 'DND during session') : 'DND off';
    if(fieldId === 'reminderSound'){
      const id = nativeReminderSoundId(staged && Object.hasOwn(patch.patch,'sound') && !patch.patch.sound && date ? owner : choice);
      if(!id)return 'the default';
      const found = assistantFocusSoundCatalog().find(row => row.id === id);
      return found && found.name || id;
    }
    if(edge[fieldId])return {off:'off', notification:'notification', alarm:'ringing alarm'}[choice[edge[fieldId]] || 'off'];
    if(fieldId==='reminderDueDays')return (choice.dueDaysBefore || 0)===0 ? 'on the due date' : `${choice.dueDaysBefore} day${choice.dueDaysBefore===1?'':'s'} before due`;
    if(fieldId==='reminderDueTime')return assistantClockLabel(choice.dueMinute ?? 540);
    if(fieldId==='reminderSecondLead' || fieldId==='reminderStartLead'){
      const minutes=choice[lead[fieldId]] ?? (fieldId==='reminderSecondLead'?1440:0);
      return NATIVE_EVENT_REMINDER_LEADS.find(([value])=>value===minutes)?.[1] || `${minutes} min before`;
    }
    if(lead[fieldId])return `${choice[lead[fieldId]] ?? (fieldId === 'reminderMissedLead' ? 15 : 0)} min before`;
    if(fieldId === 'reminderReset')return staged ? 'use the series reminders' : (date && owner.dates && owner.dates[date] ? 'custom reminders for this date' : 'use the series reminders');
  }
  return '';
}

function assistantFocusFormatOption(option){
  if(!option)return '';
  const days = assistantFocusFormatWeekdays(option.weekdays || []);
  const window = habitScheduleOptionAllowedTimeFields(option);
  const start = assistantFocusFormatEndpoint(assistantEndpointFromHabit(window, 'start'));
  const end = assistantFocusFormatEndpoint(assistantEndpointFromHabit(window, 'end'));
  return `${option.sameDayMode || 'alternative'}: ${days}, ${start}–${end}${option.locationId ? `, at ${(assistantFocusSettings().locations || []).find(place => place.id === option.locationId)?.name || 'a removed place'}` : ''}`;
}

function assistantFocusFormatRule(rule){
  const metric = typeof WEATHER_METRICS !== 'undefined' && WEATHER_METRICS[rule.metric] ? WEATHER_METRICS[rule.metric] : {label:rule.metric, unit:''};
  const bits = [metric.label || rule.metric];
  if(rule.min != null)bits.push(`minimum ${rule.min}${metric.unit || ''}`);
  if(rule.max != null)bits.push(`maximum ${rule.max}${metric.unit || ''}`);
  if(rule.relative && rule.relative !== 'none')bits.push(`prefer ${rule.relative}`);
  bits.push(rule.hard ? 'hard limit' : 'soft preference');
  bits.push(`${rule.importance || 'medium'} importance`);
  bits.push(rule.boundMode === 'percentile' ? 'percentile bounds' : 'absolute bounds');
  return bits.join(', ');
}

function assistantFocusOrigin(session, fieldId, changed){
  if(changed){
    const change = session.changes.find(row => row.field === fieldId);
    return change && change.origin || 'extracted';
  }
  if(session.operation === 'create' && session.formKeys && session.formKeys.includes((assistantFocusField(fieldId) || {}).persist))return 'form';
  if(session.operation === 'create')return 'default';
  return 'preserved';
}

function assistantFocusReviewModel(session){
  const before = session.operation === 'edit' ? session.source : assistantFocusBlank(session);
  const after = assistantFocusMaterialize(session);
  const state = assistantFocusState(session, after);
  const touched = new Set(session.changes.map(change => change.family));
  const rows = [];
  const seen = new Set();
  const essentials = new Set(assistantFocusEssentialFields(session, after));
  session.changes.forEach(change => {
    if(seen.has(change.field))return;
    seen.add(change.field);
    rows.push({
      id:change.field,
      label:(assistantFocusField(change.field) || {}).label || change.field,
      family:change.family,
      origin:change.origin || 'extracted',
      source:change.source || '',
      before:assistantFocusFormatValue(change.field, before, session),
      after:assistantFocusFormatValue(change.field, after, session, true),
      uncertain:Boolean(change.uncertain)
    });
  });
  if(session.operation === 'edit'){
    ASSISTANT_FOCUS_FIELDS.forEach(field => {
      if(seen.has(field.id) || !touched.has(field.family))return;
      if(!assistantFocusFieldApplies(field, state))return;
      if(field.id === 'snoozedDates' && !habitUpcomingSnoozedDates(after).length)return;
      rows.push({
        id:field.id,
        label:field.label,
        family:field.family,
        origin:'preserved',
        source:'',
        before:assistantFocusFormatValue(field.id, before, session),
        after:assistantFocusFormatValue(field.id, after, session),
        uncertain:false
      });
    });
  }else{
    ASSISTANT_FOCUS_FIELDS.forEach(field => {
      if(seen.has(field.id) || !assistantFocusFieldApplies(field, state))return;
      const origin = assistantFocusOrigin(session, field.id, false);
      const afterText = assistantFocusFormatValue(field.id, after, session);
      if(origin === 'default' && (afterText === '—' || afterText === 'none' || afterText === 'not pinned' || afterText === 'off'))return;
      if(essentials.has(field.id) || origin === 'form' || session.formKeys.includes(field.persist)){
        rows.push({
          id:field.id, label:field.label, family:field.family, origin:session.formKeys.includes(field.persist) ? 'form' : 'default',
          source:'', before:'—', after:afterText, uncertain:false
        });
      }
    });
  }
  session.unresolved.forEach(item => {
    rows.push({
      id:item.field,
      label:(assistantFocusField(item.field) || {}).label || item.field,
      family:item.family,
      origin:'needed',
      source:'',
      before:'',
      after:item.question,
      uncertain:true
    });
  });
  const notes = [];
  if(session.eventScope === 'occurrence'){
    notes.push(session.occurrenceDate ? `This date only · ${session.occurrenceDate}` : 'This date only');
  }else if(session.kind === 'event' && session.eventScope === 'series'){
    const exceptions = after.appointment && Object.keys(after.appointment.exceptions || {}).length;
    notes.push(exceptions ? 'Whole series. Other dates keep their own changes.' : 'Whole series.');
  }
  const profile = session.dependencies && session.dependencies.weatherProfile;
  const weatherRules = profile && Array.isArray(profile.rules) ? profile.rules.map(assistantFocusFormatRule) : [];
  session.needsInterpretation = session.changes.some(change => change.origin === 'extracted' && change.uncertain) || session.scopeSource === 'request' && session.changes.some(change => change.uncertain);
  session.watched = assistantFocusClone(assistantFocusWatch(session.operation === 'edit' ? session.source : after, session));
  return {
    title:after.name || (session.source && session.source.name) || 'New item',
    operation:session.operation,
    kind:session.kind,
    scope:session.eventScope,
    occurrenceDate:session.occurrenceDate || '',
    rows,
    notes,
    topics:session.dependencies.topics.slice(),
    weatherProfile:profile ? {name:profile.name, mode:profile.mode, rules:weatherRules} : null,
    pending:session.pendingFamilies.slice(),
    question:session.unresolved.find(row=>!row.notice) || session.unresolved[0] || null,
    canSave:assistantFocusCanSave(session),
    needsInterpretation:session.needsInterpretation && session.interpretationApproved !== assistantFocusFingerprint(session)
  };
}

function assistantFocusWatch(record, session){
  const watch = {};
  if(!record)return watch;
  const baseline = assistantFocusBaseline(session);
  const draft = assistantFocusMaterialize(session);
  Object.keys(draft).forEach(key => {
    if(JSON.stringify(baseline[key]) !== JSON.stringify(draft[key]))watch[key] = assistantFocusClone(record[key]);
  });
  // Even a no-op proposal watches its field: another editor can change it
  // between this preview and Save. Composite controls watch all their keys.
  session.changes.forEach(change => {
    const id = assistantFocusScopedField(change.field, session);
    const field = assistantFocusField(id);
    if(!field || field.persist === 'reminders')return;
    let keys = [field.persist];
    if(id === 'allowedWindow' || id === 'allowedTimeFixedStart')keys = Object.keys(draft).filter(key => key.startsWith('allowedTime'));
    if(id === 'preferredWindow')keys = Object.keys(draft).filter(key => key.startsWith('preferredTime'));
    if(id === 'sharedDisplay')keys = ['showOnSharedDisplay','allowSharedDisplayCompletion'];
    if(id === 'weatherProfile' || id === 'weatherRules')keys = ['weatherProfileMode','weatherProfileId'];
    keys.forEach(key => {watch[key] = assistantFocusClone(record[key]);});
  });
  return watch;
}

function assistantFocusBulkFieldKeys(fieldId){
  const field = assistantFocusField(fieldId);
  if(!field)return [];
  if(field.persist === 'reminders')return [];
  if(fieldId === 'allowedWindow' || fieldId === 'allowedTimeFixedStart')return ['allowedTimeStart','allowedTimeEnd','allowedTimeFixedStart'];
  if(fieldId === 'preferredWindow')return ['preferredTimeStart','preferredTimeEnd'];
  if(fieldId === 'sharedDisplay')return ['showOnSharedDisplay','allowSharedDisplayCompletion'];
  if(fieldId === 'weatherProfile' || fieldId === 'weatherRules')return ['weatherProfileMode','weatherProfileId'];
  if(fieldId === 'dueTime')return ['eventTime'];
  return [field.persist];
}

function assistantFocusBulkFieldBlocked(record, change, session, itemState){
  if(!record || !change)return 'unavailable';
  if(typeof isDeviceCalendarTask === 'function' && isDeviceCalendarTask(record))return 'managed by your phone calendar';
  const fieldId = change.field;
  const spec = assistantFocusField(fieldId);
  if(!spec)return 'not available for this item';
  if(ASSISTANT_FOCUS_BULK_BLOCKED_FIELDS.has(fieldId) || spec.scope === 'occurrence' || spec.family === 'exception'){
    return 'single-item setting';
  }
  const owned = typeof bulkImportOwnedFields === 'function' ? bulkImportOwnedFields(record) : new Set();
  if(owned.size && assistantFocusBulkFieldKeys(fieldId).some(key => owned.has(key))){
    return 'owned by calendar import';
  }
  if(record.appointment && ['durationMinutes','timesPerPeriod','periodDays','repeatMode','dueDate','dueTime','hardDue','allowedWindow','allowedTimeFixedStart','breakable'].includes(fieldId) && fieldId !== 'durationMinutes'){
    return 'not available for events';
  }
  const state = itemState || assistantFocusBulkItemState(record, session);
  if(!assistantFocusFieldApplies(spec, state)){
    if(spec.kinds.length === 1){
      if(spec.kinds[0] === 'task')return 'not a task';
      if(spec.kinds[0] === 'habit')return 'not a habit';
      if(spec.kinds[0] === 'event')return 'not an event';
    }
    if(spec.when === 'breakable')return 'splitting is off';
    if(spec.when === 'opportunity')return 'not a conditions habit';
    if(spec.unless === 'zero' && state.type === 'zero')return 'stop habit';
    return 'not available for this item';
  }
  if(fieldId === 'dueTime' && change.op === 'set' && record.dueDate == null){
    return 'needs a due date';
  }
  if(fieldId === 'reminderDue' && ['notification','alarm'].includes(change.value) && !Number.isFinite(record.dueDate)){
    return 'needs a due date';
  }
  if(fieldId === 'sharedDisplay' && change.value === 'complete' && state.kind === 'event'){
    return 'events cannot be marked done';
  }
  return '';
}

function assistantFocusBulkWatch(session, data){
  const list = data || (typeof load === 'function' ? load() : []);
  const records = assistantFocusBulkItems(session, list);
  const watch = {};
  for(const record of records){
    const keys = new Set();
    for(const change of session.changes || []){
      assistantFocusBulkFieldKeys(change.field).forEach(k => keys.add(k));
    }
    const snap = {};
    for(const key of keys)snap[key] = assistantFocusClone(record[key]);
    watch[record.hid] = snap;
  }
  return watch;
}

function assistantFocusBulkPreview(session, data){
  const list = data || (typeof load === 'function' ? load() : []);
  const records = assistantFocusBulkItems(session, list);
  const ordered = (session.changes || []).map((change, index) => ({change, index}))
    .sort((a, b) => assistantFocusWriteOrder(a.change.field) - assistantFocusWriteOrder(b.change.field) || a.index - b.index)
    .map(row => row.change);
  const fieldStats = new Map();
  for(const change of ordered){
    const label = (assistantFocusField(change.field) || {}).label || change.field;
    fieldStats.set(change.field, {field:change.field, label, applied:0, unchanged:0, skipped:0, reasons:{}});
  }
  const projected = new Map();
  const perItem = [];
  const errors = [];
  const warnings = [];
  const reminderHids = [];
  const native = Boolean(typeof window !== 'undefined' && window.TingsNative && window.TingsNative.isNative);
  const hasReminderChange = ordered.some(c => String(c.field).startsWith('reminder'));
  if(hasReminderChange && !native){
    errors.push({name:'Phone reminders', message:'Phone reminders are available in the mobile app. Nothing was saved.'});
  }
  const rawRem = hasReminderChange ? localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY) : null;
  const remBase = rawRem ? JSON.parse(rawRem) : {version:4, enabled:false, items:{}};
  const stagedRem = hasReminderChange ? assistantFocusReminderPatch(session) : null;
  for(const record of records){
    const probe = assistantFocusClone(record);
    if(probe.appointment){
      probe.appointment = assistantFocusClone(probe.appointment);
      probe.appointment.exceptions = Object.assign({}, probe.appointment.exceptions || {});
    }
    const scratch = {times:null, days:null, mode:null};
    const itemChanges = [];
    let itemTouched = false;
    let itemReminderTouched = false;
    const itemSession = Object.assign({}, session, {kind:assistantFocusKindOf(record), eventScope:assistantFocusKindOf(record) === 'event' ? 'series' : null});
    for(const change of ordered){
      const stat = fieldStats.get(change.field);
      const liveState = {
        kind:assistantFocusKindOf(probe),
        effectiveKind:assistantFocusKindOf(probe),
        type:probe.type || 'keepup',
        repeatMode:probe.repeatMode || 'routine',
        breakable:Boolean(probe.breakable),
        scope:assistantFocusKindOf(probe) === 'event' ? 'series' : null
      };
      const blocked = assistantFocusBulkFieldBlocked(probe, change, session, liveState);
      if(blocked){
        stat.skipped += 1;
        stat.reasons[blocked] = (stat.reasons[blocked] || 0) + 1;
        continue;
      }
      if(String(change.field).startsWith('reminder')){
        const owner = `item:${record.hid}`;
        const beforeVal = assistantFocusFormatValue(change.field, record, itemSession);
        const afterVal = assistantFocusFormatValue(change.field, probe, itemSession, true);
        if(beforeVal === afterVal && !stagedRem.reset){
          stat.unchanged += 1;
          continue;
        }
        stat.applied += 1;
        itemReminderTouched = true;
        itemChanges.push({field:change.field, label:stat.label, before:beforeVal, after:afterVal, reminder:true});
        continue;
      }
      const beforeText = assistantFocusFormatValue(change.field, record, itemSession);
      const beforeSnap = JSON.stringify(probe);
      assistantFocusWrite(probe, change, session, scratch, list);
      if(change.field === 'timesPerPeriod' || change.field === 'periodDays' || change.field === 'repeatMode'){
        assistantFocusApplyTarget(probe, scratch);
      }
      if(JSON.stringify(probe) === beforeSnap){
        stat.unchanged += 1;
        continue;
      }
      stat.applied += 1;
      itemTouched = true;
      itemChanges.push({field:change.field, label:stat.label, before:beforeText, after:''});
    }
    assistantFocusApplyTarget(probe, scratch);
    if(probe.appointment && typeof normalizeAppointment === 'function'){
      const normalizedAppt = normalizeAppointment(probe.appointment);
      if(normalizedAppt)probe.appointment = normalizedAppt;
    }
    if(itemTouched)projected.set(record.hid, probe);
    if(itemReminderTouched)reminderHids.push(record.hid);
    if(itemChanges.length)perItem.push({hid:record.hid, name:record.name, emoji:record.emoji || '', changes:itemChanges, itemSession});
  }
  const next = projected.size
    ? (typeof normalize === 'function' ? normalize(list.map(h => projected.get(h.hid) || h)) : list.map(h => projected.get(h.hid) || h))
    : list;
  const savedById = new Map(next.map(h => [h.hid, h]));
  const changedItems = [];
  const undoItems = [];
  for(const item of perItem){
    const before = list.find(h => h.hid === item.hid);
    const after = savedById.get(item.hid) || before;
    const recordChanged = projected.has(item.hid) && JSON.stringify(before) !== JSON.stringify(after);
    const hasRem = reminderHids.includes(item.hid);
    if(!recordChanged && !hasRem)continue;
    for(const change of item.changes){
      if(!change.reminder)change.after = assistantFocusFormatValue(change.field, after, item.itemSession);
    }
    changedItems.push({hid:item.hid, name:item.name, emoji:item.emoji || '', changes:item.changes});
    if(recordChanged){
      undoItems.push({hid:item.hid, before:assistantFocusClone(before), after:assistantFocusClone(after)});
    }
  }
  return {
    selected:records.length,
    changing:changedItems.length,
    perItem:changedItems,
    fieldStats:[...fieldStats.values()],
    errors,
    warnings,
    next,
    undoItems,
    reminderHids,
    remBase
  };
}

function assistantFocusFingerprint(session){
  return JSON.stringify({
    id:session.bulk ? (session.targetIds || []) : (session.targetId || session.draftId),
    operation:session.operation,
    bulk:Boolean(session.bulk),
    kind:session.kind,
    scope:session.eventScope,
    date:session.occurrenceDate,
    changes:session.changes.map(change => [change.op, change.field, change.value, change.origin, change.collectionEdits || null, change.preferencePatch || null]),
    topics:session.dependencies.topics,
    weather:session.dependencies.weatherProfile,
    reminders:session.reminders
  });
}

function assistantFocusCanSave(session){
  if(!assistantFocusAlive(session))return false;
  if(session._focusInFlight)return false;
  if(session.unresolved.some(row => !row.notice) || session.pendingFamilies.length || session.correctionError || session.continuationError)return false;
  if(session.operation === 'edit' && !session.changes.length)return false;
  if(session.operation === 'create' && !session.changes.some(change => change.field === 'name' && change.op === 'set' && change.value))return false;
  if(assistantFocusDraftIssues(session).length)return false;
  if(!session.bulk && session.kind === 'event' && session.eventScope == null)return false;
  if(session.bulk){
    const preview = assistantFocusBulkPreview(session);
    if(!preview.selected || preview.errors.length || !preview.changing)return false;
  }
  return true;
}

function assistantFocusApprove(session){
  if(!session)return false;
  session.interpretationApproved = assistantFocusFingerprint(session);
  session.needsInterpretation = session.changes.some(change => change.origin === 'extracted' && change.uncertain);
  return true;
}

function assistantFocusEscape(value){
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}

function assistantFocusRhythmText(record){
  if(!record || record.type === 'zero' || record.type === 'task' || record.appointment)return '';
  if(record.target == null)return '';
  const parts = typeof rhythmParts === 'function' ? rhythmParts(record.target) : null;
  if(!parts)return '';
  if(record.repeatMode === 'opportunity')return `when conditions fit · once / ${parts.days}d`;
  if(parts.days === 1 && parts.times === 1)return 'daily';
  if(parts.days === 7)return `${parts.times}× / week`;
  return `${parts.times}× / ${parts.days}d`;
}

function assistantFocusDiffText(row, session){
  if(!row)return '';
  const after = String(row.after || '').trim();
  const before = String(row.before || '').trim();
  if(session && session.operation === 'edit' && (row.origin === 'extracted' || row.origin === 'correction') && before && before !== '—' && before !== after){
    return `${before} → ${after}`;
  }
  return after;
}

function assistantFocusWeekdayChip(session, key){
  const after = assistantFocusMaterialize(session);
  const days = after && after[key];
  const afterText = typeof assistantWeekdaySummary === 'function' && assistantWeekdaySummary(days) || assistantFocusFormatWeekdays(days);
  if(session.operation !== 'edit' || !session.source)return afterText === 'any day' ? '' : afterText;
  const beforeDays = session.source[key];
  const beforeText = typeof assistantWeekdaySummary === 'function' && assistantWeekdaySummary(beforeDays) || assistantFocusFormatWeekdays(beforeDays) || 'any day';
  if(!afterText || afterText === beforeText)return afterText === 'any day' ? '' : afterText;
  return `${beforeText || 'any day'} → ${afterText}`;
}

function assistantFocusVisibleOrigin(row){
  if(!row)return 'kept';
  if(row.origin === 'extracted' || row.origin === 'correction')return 'changed';
  if(row.origin === 'form')return 'form';
  if(row.origin === 'default')return 'default';
  return 'kept';
}

// Create still saves add-form values and new-item defaults. The summary lists
// only what this request set, matching an edit.
function assistantFocusListedOrigin(session, origin){
  if(session && session.operation === 'create')return origin === 'changed';
  return origin !== 'form' && origin !== 'default';
}

function assistantFocusChangeChipText(row, session){
  const value = assistantFocusDiffText(row, session);
  if(!value || value === '—' || value === 'none' || value === 'not pinned' || value === 'off')return '';
  const label = String(row.label || '').trim();
  const bare = value.split('→').pop().trim().toLowerCase();
  const name = label.toLowerCase();
  if(!label || bare === name || bare.includes(name) || name.includes(bare))return value;
  return `${label} · ${value}`;
}

function assistantFocusReviewBits(session, model){
  const after = assistantFocusMaterialize(session);
  const state = assistantFocusState(session, after);
  const byId = new Map(model.rows.map(row => [row.id, row]));
  const folded = new Set(['name']);
  const essentials = [];
  const pushEssential = (id, text, origin) => {
    const clean = String(text || '').trim();
    if(!clean || clean === '—' || clean === 'none' || clean === 'undefined min' || clean === 'null min')return;
    essentials.push({id, text:clean, origin:origin || 'kept'});
    folded.add(id);
  };
  if(assistantFocusFieldApplies('durationMinutes', state)){
    const row = byId.get('durationMinutes');
    if(row && row.origin === 'needed')folded.add('durationMinutes');
    else{
      const origin = row ? assistantFocusVisibleOrigin(row) : 'kept';
      if(assistantFocusListedOrigin(session, origin))pushEssential('durationMinutes', row ? assistantFocusDiffText(row, session) : assistantFocusFormatValue('durationMinutes', after, session), origin);
      else folded.add('durationMinutes');
    }
  }
  const rhythmIds = ['timesPerPeriod', 'periodDays', 'repeatMode'];
  const rhythmRows = rhythmIds.map(id => byId.get(id)).filter(Boolean);
  if(session.kind === 'habit' && after.type !== 'zero'){
    if(rhythmRows.some(row => row.origin === 'needed'))rhythmIds.forEach(id => folded.add(id));
    else{
      let text = assistantFocusRhythmText(after);
      const changed = rhythmRows.some(row => row.origin === 'extracted' || row.origin === 'correction');
      if(changed && session.operation === 'edit' && session.source){
        const beforeText = assistantFocusRhythmText(session.source);
        if(beforeText && beforeText !== text)text = `${beforeText} → ${text}`;
      }
      const origin = changed ? 'changed'
        : rhythmRows.some(row => row.origin === 'form') ? 'form'
        : session.operation === 'create' ? 'default'
        : 'kept';
      if(text){
        if(assistantFocusListedOrigin(session, origin))essentials.push({id:'rhythm', text, origin});
        rhythmIds.forEach(id => folded.add(id));
      }
    }
  }
  if(session.kind === 'task'){
    const row = byId.get('dueDate');
    if(row && row.origin === 'needed')folded.add('dueDate');
    else if(row || after.dueDate){
      const origin = row ? assistantFocusVisibleOrigin(row) : 'kept';
      if(assistantFocusListedOrigin(session, origin))pushEssential('dueDate', row ? assistantFocusDiffText(row, session) : assistantFocusFormatValue('dueDate', after, session), origin);
      else folded.add('dueDate');
    }
  }
  ['appointmentStartDate', 'appointmentStartMinute', 'appointmentRepeat'].forEach(id => {
    if(!assistantFocusFieldApplies(id, state))return;
    const row = byId.get(id);
    if(row && row.origin === 'needed'){folded.add(id);return;}
    const origin = row ? assistantFocusVisibleOrigin(row) : 'kept';
    if(assistantFocusListedOrigin(session, origin))pushEssential(id, row ? assistantFocusDiffText(row, session) : assistantFocusFormatValue(id, after, session), origin);
    else folded.add(id);
  });
  const changes = [];
  model.rows.forEach(row => {
    if(folded.has(row.id))return;
    if(row.origin !== 'extracted' && row.origin !== 'correction')return;
    // Staged custom rules get one dedicated chip below; a row here would only duplicate it.
    if(model.weatherProfile && (row.id === 'weatherProfile' || row.id === 'weatherRules'))return;
    const text = row.id === 'allowedWeekdays' || row.id === 'preferredWeekdays'
      ? assistantFocusWeekdayChip(session, row.id)
      : row.id === 'weatherProfile' || row.id === 'weatherRules'
        ? assistantFocusWeatherSelectionText(row)
        : assistantFocusChangeChipText(row, session);
    if(!text)return;
    changes.push({id:row.id, text, origin:'changed'});
  });
  if(model.weatherProfile)changes.push(assistantFocusWeatherRulesChip(model.weatherProfile));
  return {essentials, changes};
}

function assistantFocusProfileName(id){
  return ((assistantFocusSettings().weatherProfiles || []).find(profile => profile && profile.id === id) || {}).name || '';
}

// A saved profile picked by id renders as that id; name it, or fall through to the plain chip.
function assistantFocusWeatherSelectionText(row){
  const name = assistantFocusProfileName(String(row.after || '').trim());
  return name ? `weather profile “${name}”` : assistantFocusChangeChipText(row, null);
}

function assistantFocusWeatherRulesChip(profile){
  const count = (profile.rules || []).length;
  const rules = count ? ` · ${count} ${count === 1 ? 'rule' : 'rules'}` : '';
  const text = profile.mode === 'edit'
    ? `updated “${profile.name}” weather rules${rules}`
    : `custom weather rules${rules}`;
  return {id:'weatherRules', text, origin:'changed'};
}

// Reuse the field catalog's detail targets, with explicit destinations for
// grouped rhythm chips, event controls, and native-only reminders.
function assistantFocusDetailSelector(field, session){
  if(field === 'planByDate')return null; // No editable detail control yet.
  if(field === 'name' && session.operation === 'edit')return null;
  if(field.startsWith('reminder')){
    if(!window.TingsNative?.isNative)return null;
    const edges = ASSISTANT_FOCUS_REMINDER_EDGES;
    if(edges[field])return `#detail-native-reminders [data-reminder-edge="${edges[field]}"]`;
    return ({reminderDnd:'#detail-native-reminders .native-dnd-field input', reminderSound:'#detail-native-reminders [data-reminder-sound]', reminderTravelLead:'#detail-native-reminders [data-reminder-lead]', reminderMissedLead:'#detail-native-reminders [data-reminder-missed-lead]', reminderStartLead:'#detail-native-reminders [aria-label="event reminder timing"]', reminderSecondLead:'#detail-native-reminders [aria-label="second event reminder timing"]', reminderDueDays:'#detail-native-reminders [aria-label$="due date reminder day"]', reminderDueTime:'#detail-native-reminders [aria-label$="due date reminder time"]', reminderReset:'#detail-native-reminders'})[field] || null;
  }
  if(session.kind === 'event'){
    const event = {
      durationMinutes:'detail-appt-duration', places:'detail-appt-place',
      appointmentRepeat:'detail-appt-repeat', appointmentStartDate:'detail-appt-date',
      appointmentStartMinute:'detail-appt-time', appointmentWeekdays:'detail-appt-weekly',
      appointmentOrdinalWeekdays:'detail-appt-monthly', appointmentUntil:'detail-appt-until',
      exceptionTime:'detail-appt-time', exceptionDuration:'detail-appt-duration',
      exceptionEmoji:'detail-emoji', exceptionColor:'detail-emoji-bg',
      exceptionCancelled:'detail-appt-skip', exceptionReset:'detail-appt-reset'
    };
    if(event[field])return `#${event[field]}`;
  }
  const id = ({rhythm:'detail-frequency-presets', timesPerPeriod:'detail-times', periodDays:'detail-days',
    conditionTrigger:'detail-condition-trigger', conditionRadiusM:'detail-condition-radius', hardDue:'detail-delay-allowance'})[field]
    || (typeof ASSISTANT_FIELD_SEARCH !== 'undefined' && ASSISTANT_FIELD_SEARCH[field]);
  return id ? `#${id}` : null;
}

function assistantFocusFieldTextHtml(text){
  const raw = String(text ?? '');
  const sep = raw.indexOf(' · ');
  if(sep < 1)return assistantFocusEscape(raw);
  const key = raw.slice(0, sep);
  const rest = raw.slice(sep + 3);
  const arrow = rest.indexOf(' → ');
  const value = arrow > 0
    ? `<span class="focus-field-old">${assistantFocusEscape(rest.slice(0, arrow))}</span><span class="focus-field-arrow"> → </span><span class="focus-field-new">${assistantFocusEscape(rest.slice(arrow + 3))}</span>`
    : `<span class="focus-field-new">${assistantFocusEscape(rest)}</span>`;
  return `<span class="focus-field-key">${assistantFocusEscape(key)}</span><span class="focus-field-sep"> · </span>${value}`;
}

function assistantFocusFieldHtml(field, text, className, session){
  const value = `<span class="focus-field-text">${assistantFocusFieldTextHtml(text)}</span>`;
  if(!assistantFocusDetailSelector(field, session))return `<span class="${className}">${value}</span>`;
  const label = assistantFocusField(field)?.label || (field === 'rhythm' ? 'How often' : field);
  const disabled = session._focusInFlight || (session.operation === 'create' && !String(assistantFocusMaterialize(session).name || '').trim());
  return `<button type="button" class="${className} focus-field" data-focus-field="${assistantFocusEscape(field)}" aria-label="${assistantFocusEscape(`Edit ${label} in details: ${text}`)}" title="${assistantFocusEscape(`Edit ${label} in details`)}" ${disabled ? 'disabled' : ''}>${value}<i class="ti ti-chevron-right" aria-hidden="true"></i></button>`;
}

function assistantFocusChipHtml(chip, session){
  const suffix = chip.origin === 'default' ? '<small>default</small>' : chip.origin === 'form' ? '<small>add form</small>' : '';
  const changed = chip.origin === 'changed' ? ' is-changed' : '';
  const html = assistantFocusFieldHtml(chip.id, chip.text, `assistant-chip${changed}`, session);
  return suffix ? html.replace(/<\/(button|span)>$/, `${suffix}</$1>`) : html;
}

function assistantFocusThinkStart(session){
  if(!session)return;
  session.thinkingSteps = [];
  session.thinkingText = '';
  session._turnStartedAt = Date.now();
  session._turnElapsedMs = 0;
  session._liveAnswerText = '';
  session.stopped = null;
}

function assistantFocusThinkStep(session, id, label, extra){
  if(!session || !label)return;
  extra = extra || {};
  session.thinkingSteps = Array.isArray(session.thinkingSteps) ? session.thinkingSteps : [];
  const now = Date.now();
  const key = String(id || label);
  let row = session.thinkingSteps.find(item => item && item.id === key);
  if(!row){
    row = {
      id:key,
      label:String(label),
      detail:extra.detail ? String(extra.detail) : '',
      status:extra.status || 'active',
      engine:extra.engine || 'needle',
      startedAt:now,
      ms:extra.ms || 0
    };
    session.thinkingSteps.push(row);
    if(session.thinkingSteps.length > 14)session.thinkingSteps.shift();
  }else{
    row.label = String(label);
    if(extra.detail !== undefined)row.detail = String(extra.detail || '');
    if(extra.engine)row.engine = extra.engine;
    const prev = row.status;
    if(extra.status)row.status = extra.status;
    if(prev === 'active' && row.status !== 'active' && !row.ms){
      row.ms = Math.max(0, now - (row.startedAt || now));
    }
  }
  if(extra.ms != null)row.ms = extra.ms;
}

function assistantFocusThinkDrop(session, id){
  if(!session || !Array.isArray(session.thinkingSteps))return;
  session.thinkingSteps = session.thinkingSteps.filter(item => item && item.id !== id);
}

function assistantFocusThinkFinish(session, finalStatus){
  if(!session)return;
  const now = Date.now();
  const status = finalStatus || 'done';
  if(Array.isArray(session.thinkingSteps)){
    for(const row of session.thinkingSteps){
      if(row && row.status === 'active'){
        row.status = status;
        if(!row.ms)row.ms = Math.max(0, now - (row.startedAt || now));
      }
    }
  }
  if(session._turnStartedAt){
    session._turnElapsedMs = Math.max(0, now - session._turnStartedAt);
  }
  session._liveAnswerText = '';
}

function assistantFocusFormatDuration(ms){
  const n = Number(ms) || 0;
  if(n < 1000)return `${Math.max(1, Math.round(n / 100) / 10)}s`;
  if(n < 10000)return `${(n / 1000).toFixed(1)}s`;
  return `${Math.round(n / 1000)}s`;
}

// Non-destructive interrupt: cancels in-flight Needle/LLM work and invalidates
// late results for this turn while keeping the session and any landed staged
// changes alive so the user can review, drop wrong edits, save, or continue.
function assistantFocusStopTurn(session, opts){
  if(!session)return;
  opts = opts || {};
  session.requestRevision = (session.requestRevision || 0) + 1;
  session._focusInFlight = null;
  session._focusLocalLlmStatus = '';
  const partialText = String(opts.partialText || session._liveAnswerText || '').trim();
  session._liveAnswerText = '';
  let hasRetryableJobs = false;
  if(session._fieldState && Array.isArray(session._fieldState.jobs)){
    const jobs = session._fieldState.jobs.map(job => {
      if(!job)return job;
      if(['running', 'queued', 'waiting'].includes(job.status)){
        hasRetryableJobs = true;
        return {...job, status:'retryable_failed'};
      }
      if(job.status === 'retryable_failed')hasRetryableJobs = true;
      return job;
    });
    const nextState = {...session._fieldState, revision:session.requestRevision, jobs};
    Object.defineProperty(nextState, 'session', {value:session});
    session._fieldState = nextState;
    session.jobs = jobs;
  }
  session.pendingFamilies = [];
  session.continuationError = '';
  const skippedLabels = [];
  if(session.changes.length){
    const kept = [];
    for(const row of session.unresolved || []){
      if(row && (row.parseFailure || row.genericFallback || row.field === 'request')){
        const label = row.field && row.field !== 'request'
          ? ((assistantFocusField(row.field) || {}).label || row.field)
          : '';
        if(label && !skippedLabels.includes(label))skippedLabels.push(label);
      }else{
        kept.push(row);
      }
    }
    session.unresolved = kept;
  }
  if(partialText){
    session.answer = {text:partialText, kind:'local-llm', stopped:true};
  }
  let hadActive = false;
  if(Array.isArray(session.thinkingSteps)){
    for(const row of session.thinkingSteps){
      if(row && row.status === 'active'){
        hadActive = true;
        row.status = 'stopped';
        row.detail = row.detail ? `${row.detail} · stopped` : 'stopped';
        if(!row.ms)row.ms = Math.max(0, Date.now() - (row.startedAt || Date.now()));
      }
    }
  }
  assistantFocusThinkFinish(session, 'stopped');
  if(!hadActive)assistantFocusThinkStep(session, 'stopped', 'Stopped', {status:'stopped', ms:0});
  session.stopped = {
    at:Date.now(),
    elapsedMs:session._turnElapsedMs || 0,
    canResume:hasRetryableJobs,
    request:String(session.currentRequest || (session.requests || []).at(-1) || ''),
    hasChanges:session.changes.length > 0,
    skippedLabels
  };
}

function assistantFocusCanDismissIssue(session, issue){
  if(!session || !issue || issue.notice)return false;
  if(!session.changes.length)return false;
  if(issue.field === 'eventScope')return false;
  if(session.operation === 'create' && issue.field === 'name')return false;
  return true;
}

function assistantFocusDismissIssue(session, field){
  if(!session)return false;
  const target = field
    ? (session.unresolved || []).find(row => row && !row.notice && row.field === field)
    : (session.unresolved || []).find(row => row && !row.notice);
  if(!target || !assistantFocusCanDismissIssue(session, target))return false;
  session.unresolved = (session.unresolved || []).filter(row => row !== target && !(field && row && !row.notice && row.field === field));
  session.savedFingerprint = '';
  session.interpretationApproved = null;
  return true;
}

function assistantFocusDiscardDraft(session){
  if(!session)return;
  session.changes = [];
  session.unresolved = [];
  session.itemActions = [];
  session.pendingFamilies = [];
  session.continuationError = '';
  session.correctionError = '';
  session.stopped = null;
  session.dependencies = {topics:[], weatherProfile:null};
  session.savedFingerprint = '';
  session.interpretationApproved = null;
}

function assistantFocusWorkLabel(job){
  if(!job)return '';
  if(job.def && job.def.label)return String(job.def.label);
  const family = String(job.family || '');
  if(family === 'families' || job.id === '$discover')return 'the request';
  if(family === 'retrieval' || job.id === '$retrieve')return 'related settings';
  if(family === 'completeness' || job.id === '$coverage')return 'the rest';
  if(family === 'scope' || job.id === '$scope')return 'which dates';
  return family;
}

function assistantFocusRunProgress(session){
  const open = new Set(['queued', 'running', 'waiting', 'retryable_failed']);
  const jobs = (session.jobs || []).filter(job => job && job.status && job.status !== 'superseded');
  const visible = jobs.filter(job => job.def || !String(job.id || '').startsWith('$'));
  const done = visible.filter(job => !open.has(job.status)).length;
  const running = jobs.filter(job => job.status === 'running').map(assistantFocusWorkLabel).filter(Boolean);
  const pending = (session.pendingFamilies || []).map(name => String(name || '').trim()).filter(Boolean);
  return {
    done,
    total:visible.length,
    what:running.slice(0, 2).join(', ') || pending[0] || ''
  };
}

function assistantFocusActivityHtml(session, model){
  const esc = assistantFocusEscape;
  if(session._focusInFlight){
    const progress = assistantFocusRunProgress(session);
    const llmLabel = String(session._focusLocalLlmStatus || '').trim();
    const what = llmLabel || (progress.what ? `Reading ${progress.what}` : 'Reading…');
    const known = !llmLabel && progress.total > 0;
    const meter = known
      ? `<div class="focus-meter" role="progressbar" aria-valuemin="0" aria-valuemax="${progress.total}" aria-valuenow="${Math.min(progress.done, progress.total)}" aria-label="${esc(what)}"><span style="width:${Math.round(Math.min(progress.done, progress.total) / progress.total * 100)}%"></span></div>`
      : `<div class="focus-meter is-busy" role="progressbar" aria-label="${esc(what)}"><span></span></div>`;
    const liveSteps = assistantFocusLiveStepsHtml(session);
    const hasActiveStep = Array.isArray(session.thinkingSteps) && session.thinkingSteps.some(row => row && row.status === 'active');
    const note = (!llmLabel || !hasActiveStep) ? `<p class="focus-note">${esc(what)}</p>` : '';
    return `<div class="focus-progress">${note}${meter}${liveSteps}</div>`;
  }
  if(model.pending.length || session.continuationError){
    const text = session.continuationError || `Still reading: ${model.pending.join(', ')}.`;
    return `<p class="focus-note">${esc(text)} <button type="button" class="btn focus-inline-btn" data-focus-choice="resume">continue</button></p>`;
  }
  return '';
}

// Quiet, low-contrast step stream while a turn is running (at most the last 3
// steps so thinking never crowds out landed changes or the answer).
function assistantFocusLiveStepsHtml(session){
  const esc = assistantFocusEscape;
  const steps = Array.isArray(session && session.thinkingSteps) ? session.thinkingSteps.filter(Boolean) : [];
  const thoughtText = String(session && session.thinkingText || '').trim();
  if(!steps.length && !thoughtText)return '';
  const visible = steps.slice(-3);
  const rows = visible.map(step => {
    const icon = step.status === 'done'
      ? '<i class="ti ti-check focus-step-icon" aria-hidden="true"></i>'
      : step.status === 'stopped'
        ? '<i class="ti ti-player-stop focus-step-icon" aria-hidden="true"></i>'
        : '<span class="focus-step-dot" aria-hidden="true"></span>';
    const detail = step.detail ? `<span class="focus-step-detail"> · ${esc(step.detail)}</span>` : '';
    const dur = step.status === 'done' && step.ms >= 600 ? `<span class="focus-step-ms">${esc(assistantFocusFormatDuration(step.ms))}</span>` : '';
    return `<div class="focus-step is-${esc(step.status || 'active')}">${icon}<span class="focus-step-label">${esc(step.label)}${detail}</span>${dur}</div>`;
  }).join('');
  const preview = thoughtText
    ? `<p class="focus-thought-peek">${esc(thoughtText.slice(-220))}</p>`
    : '';
  return `<div class="focus-steps-live" aria-label="Assistant activity">${rows}${preview}</div>`;
}

// Collapsed-by-default disclosure shown after a turn finishes (or stops) so the
// user can inspect what the assistant checked without it ever shadowing results.
function assistantFocusThoughtDisclosureHtml(session, opts){
  if(!opts || !opts.embedded)return '';
  const esc = assistantFocusEscape;
  const steps = Array.isArray(session && session.thinkingSteps)
    ? session.thinkingSteps.filter(row => row && row.label)
    : [];
  const thoughtText = String(session && session.thinkingText || '').trim();
  if(!steps.length && !thoughtText)return '';
  const usedLlm = steps.some(row => row.engine === 'local-llm');
  const elapsed = session._turnElapsedMs || 0;
  const dur = elapsed >= 300 ? assistantFocusFormatDuration(elapsed) : '';
  const realSteps = steps.filter(row => row.status !== 'stopped');
  const stepWord = `${realSteps.length} ${realSteps.length === 1 ? 'step' : 'steps'}`;
  const hasError = steps.some(row => row.status === 'error');
  let summary = '';
  if(hasError){
    summary = dur ? `Could not run on device · ${dur}` : 'Could not run on device';
  }else if(session.stopped){
    summary = dur ? `Stopped after ${dur}` : 'Stopped';
    if(realSteps.length)summary += ` · ${stepWord}`;
  }else if(usedLlm){
    summary = dur ? `Thought for ${dur}` : 'Thought on device';
    if(realSteps.length > 1)summary += ` · ${stepWord}`;
  }else{
    summary = dur ? `Checked in ${dur}` : 'How it read this';
    if(realSteps.length > 1)summary += ` · ${stepWord}`;
  }
  const items = steps.map(step => {
    const icon = step.status === 'error'
      ? '<i class="ti ti-alert-circle focus-step-icon" aria-hidden="true"></i>'
      : step.status === 'stopped'
        ? '<i class="ti ti-player-stop focus-step-icon" aria-hidden="true"></i>'
        : '<i class="ti ti-check focus-step-icon" aria-hidden="true"></i>';
    const detail = step.detail ? `<span class="focus-step-detail"> · ${esc(step.detail)}</span>` : '';
    const ms = step.ms >= 400 ? `<span class="focus-step-ms">${esc(assistantFocusFormatDuration(step.ms))}</span>` : '';
    return `<li class="focus-step is-${esc(step.status || 'done')}">${icon}<span class="focus-step-label">${esc(step.label)}${detail}</span>${ms}</li>`;
  }).join('');
  const rawThought = thoughtText
    ? `<pre class="focus-thought-text">${esc(thoughtText)}</pre>`
    : '';
  return `<details class="focus-thought" data-focus-thought><summary><i class="ti ti-chevron-right" aria-hidden="true"></i><span>${esc(summary)}</span></summary><div class="focus-thought-body">${items ? `<ul class="focus-thought-list">${items}</ul>` : ''}${rawThought}</div></details>`;
}

function assistantFocusStoppedHtml(session, opts){
  if(!opts || !opts.embedded || !session || !session.stopped || session._focusInFlight)return '';
  const esc = assistantFocusEscape;
  const info = session.stopped;
  const hasChanges = session.changes.length > 0;
  const hasPartialAnswer = Boolean(session.answer && session.answer.stopped);
  let text = '';
  if(hasChanges){
    const skipped = (info.skippedLabels || []).length
      ? ` before finishing ${info.skippedLabels.join(', ')}`
      : '';
    text = `Stopped${skipped} — drop any with ×, or save what looks right.`;
  }else if(hasPartialAnswer){
    text = 'Stopped early. Retry or edit your request.';
  }else{
    text = 'Stopped before any changes landed.';
  }
  const buttons = [];
  if(info.canResume){
    buttons.push('<button type="button" class="btn focus-inline-btn" data-focus-choice="resume">continue</button>');
  }else if(info.request){
    buttons.push('<button type="button" class="btn focus-inline-btn" data-focus-retry>retry</button>');
  }
  if(info.request){
    buttons.push('<button type="button" class="btn focus-inline-btn" data-focus-revise-stopped>edit request</button>');
  }
  return `<div class="focus-stopped-bar" data-focus-stopped><p class="focus-note">${esc(text)}</p>${buttons.length ? `<div class="focus-stopped-actions">${buttons.join('')}</div>` : ''}</div>`;
}

// Reads "2026-11-12" as "Thu, Nov 12" (with the year only when it differs).
function assistantFocusFriendlyDates(text){
  return String(text ?? '').replace(/\b(\d{4})-(\d{2})-(\d{2})\b/g, (match, y, m, d) => {
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    if(Number.isNaN(date.getTime()))return match;
    const opts = {weekday:'short', month:'short', day:'numeric'};
    if(date.getFullYear() !== new Date().getFullYear())opts.year = 'numeric';
    return date.toLocaleDateString(undefined, opts);
  });
}

function assistantFocusActionHtml(session, opts){
  if(!session || session._focusInFlight)return '';
  const embedded = Boolean(opts && opts.embedded);
  return (session.itemActions || []).map((action, index) => {
    const summary = embedded ? assistantFocusFriendlyDates(action.summary || '') : action.summary || '';
    const note = `<p class="focus-note">${assistantFocusEscape(summary)}</p>`;
    if(!action.ready)return note;
    const label = assistantFocusEscape(action.label || 'do it');
    return `${note}<div class="btn-row"><button type="button" class="btn primary" data-focus-choice="item-action" data-focus-value="${index}">${label}</button><button type="button" class="btn" data-focus-choice="item-action-skip" data-focus-value="${index}">never mind</button></div>`;
  }).join('');
}

function assistantFocusCommitAction(session, index){
  if(!assistantFocusAlive(session)||session.operation!=='edit')return {ok:false,error:'This item editor is no longer open.'};
  if(session._focusInFlight)return {ok:false,error:'Wait until this request has finished.'};
  const actions = session && session.itemActions || [];
  const action = actions[Number(index)];
  if(!action || !action.ready)return {ok:false, error:'Nothing is waiting to confirm.'};
  if(session.bulk && action.bulkAction){
    return assistantFocusCommitBulkAction(session, Number(index));
  }
  const pending=action.pendingComplete||action.pendingPlan;
  const found=assistantFocusFound(session);
  if(!found||!pending||pending.hid!==session.targetId)return {ok:false,error:'The original item is no longer available. Reopen it to try again.'};
  // Generic action helpers may fall back to a name after list changes. Focused
  // actions always resolve the original ID, including after reordering.
  const scoped={...pending,index:found.index,name:found.name};
  const result = action.pendingComplete && typeof assistantCommitComplete === 'function'
    ? assistantCommitComplete(scoped)
    : action.pendingPlan && typeof assistantCommitPlan === 'function'
      ? assistantCommitPlan(scoped)
      : {ok:false, error:'That action is unavailable.'};
  if(!result.ok)return result;
  actions.splice(Number(index), 1);
  return result;
}

function assistantFocusSkipAction(session, index){
  const actions = session && session.itemActions || [];
  if(actions[Number(index)])actions.splice(Number(index), 1);
  return {ok:true};
}

function assistantFocusActionDoneText(result){
  if(result && result.bulk){
    const count = Number(result.count || 0);
    const noun = `${count} item${count === 1 ? '' : 's'}`;
    if(result.action === 'delete')return `Deleted ${noun}. Undo is on the toast.`;
    if(result.action === 'remove')return `Removed plans for ${noun}. Undo is on the toast.`;
    if(result.action === 'undo_today')return `Marked ${noun} not done. Undo is on the toast.`;
    if(result.action === 'log')return `Logged ${noun}. Undo is on the toast.`;
    return `Planned ${noun}. Undo is on the toast.`;
  }
  return result.action === 'remove'
    ? `Removed the plan for ${result.name}. Undo is on the toast.`
    : result.action === 'undo_today'
      ? `Marked ${result.name} not done. Undo is on the toast.`
      : result.action === 'log'
        ? `Logged ${result.name}. Undo is on the toast.`
        : `Planned ${result.name}. Undo is on the toast.`;
}

// A reply to a review question or scope choice. Returns whether it staged anything.
function assistantFocusApplyChoice(session, which, value){
  if((which === 'eventScope' || value === 'series' || value === 'occurrence') && (value === 'series' || value === 'occurrence')){
    assistantFocusSetScope(session, value, session.occurrenceDate);
    return true;
  }
  if(value === 'series-place'){
    assistantFocusSetScope(session, 'series');
    session.unresolved = session.unresolved.filter(item => item.field !== 'places');
    return true;
  }
  if(value === 'skip-place'){
    session.changes = session.changes.filter(change => change.field !== 'places');
    session.unresolved = session.unresolved.filter(item => item.field !== 'places');
    return true;
  }
  if(!value)return false;
  assistantFocusChoose(session, which, value);
  return true;
}

// The detail Summary tab lists a saved item without a model call. These fields
// are the item header, folded into one essential, or only meaningful with
// their parent reminder edge.
const ASSISTANT_FOCUS_SUMMARY_SKIP = new Set([
  'name','kind','emoji','emojiBgColor','timesPerPeriod','periodDays','repeatMode',
  'allowedTimeFixedStart','weatherRules','durationMinutes','dueDate',
  'appointmentRepeat','appointmentStartDate','appointmentStartMinute',
  'reminderReset','reminderSecondLead','reminderStartLead','reminderDueDays',
  'reminderDueTime','reminderTravelLead','reminderMissedLead'
]);

function assistantFocusSummarySession(item){
  const kind = assistantFocusKindOf(item);
  return {
    operation:'edit', kind, targetId:item.hid, draftId:item.hid, source:item,
    changes:[], unresolved:[], pendingFamilies:[], formKeys:[],
    dependencies:{topics:[], weatherProfile:null}, eventScope:null, occurrenceDate:''
  };
}

function assistantFocusSummaryText(fieldId, record, session, lookups = {}){
  const place = id => {
    const places = lookups.places ||= (typeof locationOptions === 'function' ? locationOptions() : []);
    return (places.find(loc => loc.id === id) || {}).name || 'a saved place';
  };
  const day = ms => new Date(ms).toLocaleDateString(undefined, {weekday:'short', month:'short', day:'numeric'});
  const itemName = hid => {
    const items = lookups.items ||= (typeof load === 'function' ? load() : []);
    return (items.find(row => row && row.hid === hid) || {}).name || 'another item';
  };
  const count = (n, one, many) => n ? `${n} ${n === 1 ? one : many}` : 'none';
  if(fieldId === 'places')return (record.locationIds || []).map(place).join(', ') || 'no place';
  if(fieldId === 'locationPrefs'){
    const verb = {high:'prefer', little:'slightly prefer', avoid:'avoid'};
    return Object.entries(record.locationPrefs || {}).map(([id, level]) => `${verb[level] || level} ${place(id)}`).join(', ') || 'none';
  }
  if(fieldId === 'weatherLocationId')return record.weatherLocationId ? place(record.weatherLocationId) : 'home city';
  if(fieldId === 'weatherProfile' && record.weatherProfileMode === 'profile')return assistantFocusProfileName(record.weatherProfileId) || 'a saved profile';
  if(fieldId === 'scheduleLinks')return (record.scheduleLinks || []).map(link => `${link.direction} ${itemName(link.anchorHid)}`).join(', ') || 'none';
  if(fieldId === 'scheduleOptions')return count((record.scheduleOptions || []).length, 'alternative', 'alternatives');
  if(fieldId === 'links')return count((record.links || []).length, 'link', 'links');
  if(fieldId === 'dueDate')return record.dueDate ? day(record.dueDate) : 'not set';
  if(fieldId === 'planByDate')return record.planByDate ? day(record.planByDate) : 'none';
  if(fieldId === 'snoozedDates')return assistantFocusSkippedDaysText(record);
  if(fieldId === 'snoozedUntil')return record.snoozedUntil && record.snoozedUntil > Date.now() ? `until ${day(record.snoozedUntil)}` : 'not snoozed';
  if(fieldId === 'earlyWindowDays' || fieldId === 'delayAllowanceDays'){
    const n = Number(record[fieldId]) || 0;
    return n ? `${n} ${n === 1 ? 'day' : 'days'} ${fieldId === 'earlyWindowDays' ? 'early' : 'late'}` : 'none';
  }
  if(fieldId === 'appointmentStartDate'){
    const iso = record.appointment && record.appointment.startDate;
    return iso ? day(new Date(`${iso}T12:00:00`).getTime()) : 'not set';
  }
  if(fieldId === 'appointmentRepeat')return record.appointment && record.appointment.repeat === 'weekly' ? 'weekly' : (record.appointment && record.appointment.repeat === 'monthly' ? 'monthly' : 'one time');
  if(fieldId === 'allowedWeekdays' || fieldId === 'preferredWeekdays' || fieldId === 'appointmentWeekdays'){
    const days = fieldId === 'appointmentWeekdays' ? record.appointment && record.appointment.weekdays : record[fieldId];
    return (typeof assistantWeekdaySummary === 'function' && assistantWeekdaySummary(days)) || assistantFocusFormatWeekdays(days);
  }
  return assistantFocusFormatValue(fieldId, record, session, false, lookups);
}

// Essentials always, then each setting that differs from this kind's new-item
// defaults. Reminders compare against off; they live outside the item record.
// `seedLookups` optionally carries {items} the caller already loaded.
function assistantFocusItemSummary(item,seedLookups = null){
  if(!item)return null;
  const session = assistantFocusSummarySession(item);
  const kind = session.kind;
  const settings = assistantFocusSettings();
  let defaults = assistantFocusBlank({kind, draftId:item.hid, now:Date.now(), formKeys:[]});
  if(typeof normalize === 'function'){
    try{ defaults = normalize([Object.assign({}, defaults, {name:item.name || 'item'})])[0] || defaults; }catch(_){}
  }
  const state = assistantFocusState(session, item);
  // These lookups live for this synchronous render only, so edits and later
  // openings always see fresh items and places without a persistent cache.
  const lookups = seedLookups ? {...seedLookups} : {};
  const text = id => assistantFocusSummaryText(id, item, session, lookups);
  const essentials = [];
  const custom = [];
  const add = (list, id, label, value) => {
    const clean = String(value || '').trim();
    if(clean && clean !== '—')list.push({id, label, text:clean});
  };
  if(kind === 'habit' && item.type !== 'zero')add(essentials, 'rhythm', 'How often', assistantFocusRhythmText(item));
  if(kind === 'task')add(essentials, 'dueDate', 'Due date', text('dueDate'));
  if(kind === 'event'){
    add(essentials, 'appointmentRepeat', 'Repeats', text('appointmentRepeat'));
    add(essentials, 'appointmentStartDate', 'Start date', text('appointmentStartDate'));
    add(essentials, 'appointmentStartMinute', 'Start time', text('appointmentStartMinute'));
  }
  if(assistantFocusFieldApplies('durationMinutes', state))add(essentials, 'durationMinutes', 'Duration', text('durationMinutes'));
  const autoMarkFollowsDuration = typeof newItemDefaults === 'function'
    && newItemDefaults(settings, item.type === 'task' ? 'task' : 'keepup').autoMarkMode === 'duration'
    && item.autoMarkMinutes === item.durationMinutes;
  const native = Boolean(typeof window !== 'undefined' && window.TingsNative && window.TingsNative.isNative);
  ASSISTANT_FOCUS_FIELDS.forEach(field => {
    if(ASSISTANT_FOCUS_SUMMARY_SKIP.has(field.id) || field.scope === 'occurrence')return;
    if(!assistantFocusFieldApplies(field, state))return;
    if(field.id === 'anywhereAllowed' && !(item.locationIds || []).length)return;
    if(field.id === 'autoMarkMinutes' && autoMarkFollowsDuration)return;
    if(kind === 'event' && field.id === 'appointmentWeekdays' && text('appointmentRepeat') !== 'weekly')return;
    if(kind === 'event' && field.id === 'appointmentOrdinalWeekdays' && text('appointmentRepeat') !== 'monthly')return;
    if(field.family === 'reminders'){
      if(!native)return;
      const value = text(field.id);
      if(field.id === 'reminderSound' && (!value || value === 'the default'))return;
      if(value !== 'off' && value !== 'DND off')add(custom, field.id, field.label, value);
      return;
    }
    const value = text(field.id);
    if(kind === 'event' && field.family === 'event'){
      if(value && value !== 'none' && value !== 'any day')add(custom, field.id, field.label, value);
      return;
    }
    if(value === assistantFocusSummaryText(field.id, defaults, session, lookups))return;
    add(custom, field.id, field.label, value);
  });
  return {session, essentials, custom};
}

// Embedded beside the item's own summary: unchanged essentials would repeat
// it, so keep only what changes, each named, with readable dates.
function assistantFocusEmbedBits(session, bits){
  const named = chip => {
    const text = assistantFocusFriendlyDates(chip.text);
    const label = chip.id === 'rhythm' ? 'How often' : (assistantFocusField(chip.id) || {}).label || '';
    const bare = !label || text.includes(' · ') || text.toLowerCase().startsWith(label.toLowerCase());
    return {...chip, text:bare ? text : `${label} · ${text}`};
  };
  bits.essentials = bits.essentials.filter(chip => chip.origin === 'changed').map(named);
  bits.changes = bits.changes.map(named);
  const rename = session.operation === 'edit' && session.changes.find(change => change.field === 'name' && change.value);
  if(rename){
    const before = String(session.source && session.source.name || '').trim();
    const after = String(rename.value).trim();
    if(after && after !== before)bits.changes.unshift({id:'name', text:`Name · ${before ? `${before} → ` : ''}${after}`, origin:'changed'});
  }
}

function assistantFocusEmbedKicker(session, inFlight){
  if(inFlight || session._focusInFlight){
    if(session._focusLocalLlmStatus)return /loading/i.test(session._focusLocalLlmStatus) ? 'Loading model' : 'Thinking on device';
    return 'Reading…';
  }
  if(session.stopped){
    if(session.changes.length)return 'Stopped · review changes';
    return 'Stopped';
  }
  if(session.changes.length)return 'Proposed change';
  if((session.itemActions || []).some(action => action.ready))return 'Confirm';
  if(session.answer && session.answer.text)return 'Question';
  const first = session.unresolved[0];
  if(first && first.notice)return first.notice === 'other' ? 'Different item' : 'Question';
  if(first)return 'One more detail';
  return 'Nothing to change';
}

function assistantFocusChipUncertain(session, chipId){
  if(!session || !Array.isArray(session.changes))return false;
  const fields = chipId === 'rhythm' ? ['timesPerPeriod', 'periodDays', 'repeatMode'] : [chipId];
  return session.changes.some(change => change && change.uncertain && fields.includes(change.field));
}

function assistantFocusCardState(session, inFlight){
  if(inFlight)return 'busy';
  if(session.stopped)return 'stopped';
  if(session.changes.length)return 'staged';
  if((session.itemActions || []).some(action => action.ready))return 'confirm';
  if(session.unresolved.some(row => !row.notice))return 'ask';
  if(session.answer && session.answer.text)return 'answer';
  return 'idle';
}

function assistantFocusPickerHtml(session, question){
  const picker = assistantFocusQuestionPicker(session, question);
  if(!picker)return '';
  const esc = assistantFocusEscape;
  // Closest catalog matches lead, so an ambiguous name is one tap away.
  const near = new Set((question.choices || []).map(choice => typeof choice === 'string' ? choice : choice.id));
  const ordered = [...picker.options.filter(option => near.has(option.id)), ...picker.options.filter(option => !near.has(option.id))];
  const chips = ordered.map(option => {
    const state = picker.multiple ? ` aria-pressed="${picker.selection.includes(option.id)}"` : '';
    const check = picker.multiple ? '<i class="ti ti-check" aria-hidden="true"></i>' : '';
    return `<button type="button" class="focus-pick-chip${near.has(option.id) ? ' is-near' : ''}" data-focus-option="${esc(option.id)}"${state}>${check}<span>${esc(option.label)}</span></button>`;
  }).join('');
  const count = picker.multiple ? picker.selection.filter(id => picker.options.some(option => option.id === id)).length : 0;
  const apply = picker.multiple ? `<button type="button" class="btn" data-focus-pick ${count ? '' : 'disabled'}>${assistantFocusPickCountLabel(count)}</button>` : '';
  const filter=picker.options.length>8?`<input type="search" data-focus-filter aria-label="Search ${esc(picker.label.toLowerCase())}" placeholder="Search ${esc(picker.label.toLowerCase())}" autocomplete="off"><p class="focus-note" data-focus-empty role="status" hidden>No matches. Try another name.</p>`:'';
  const preference=picker.field==='locationPrefs'?`<label class="focus-preference">Preference<select data-focus-preference>${[['high','Prefer'],['little','Lower preference'],['avoid','Avoid']].map(([value,label])=>`<option value="${value}" ${value===(question.preferenceLevel||'high')?'selected':''}>${label}</option>`).join('')}</select></label>`:'';
  const note = picker.field === 'topics' ? 'Tap saved topics, or type a new one below.'
    : picker.field === 'locationPrefs' ? 'Choose places and how to rank them. Other preferences stay as they are.'
    : picker.multiple ? 'Tap every place that applies, or type below.' : 'Tap one, or type your answer below.';
  return `<div class="focus-picker" data-focus-picker="${esc(picker.field)}" data-multiple="${picker.multiple}">${filter}<div class="focus-pick-chips" role="group" aria-label="${esc(picker.label)}">${chips}</div>${preference}${apply}<p class="focus-note">${note}</p></div>`;
}

function assistantFocusLocalLlmOfferHtml(session, opts){
  const offer = session && session.localLlmOffer;
  if(!offer || (session && session._focusInFlight) || (opts && opts.live))return '';
  if(typeof assistantLocalLlmSupported !== 'function' || !assistantLocalLlmSupported())return '';
  const settings = typeof assistantSettings === 'function' ? assistantSettings() : {};
  if(settings.provider !== 'needle' || settings.fallback === 'off')return '';
  const caps = typeof assistantLocalLlmCapabilities === 'function' ? assistantLocalLlmCapabilities() : null;
  if(caps && caps.available === false)return '';
  const state = typeof assistantLocalLlmState === 'function' ? assistantLocalLlmState() : {phase:'missing', progress:0};
  const model = typeof assistantLocalLlmModel === 'function' ? assistantLocalLlmModel() : null;
  const isOs = typeof assistantLocalLlmIsOsModel === 'function' && assistantLocalLlmIsOsModel();
  const esc = assistantFocusEscape;
  const downloading = state.phase === 'downloading' || state.phase === 'verifying';
  const ready = state.phase === 'ready' || state.phase === 'loaded';
  const gb = model && Number.isFinite(model.sizeBytes) && model.sizeBytes > 0 ? (model.sizeBytes / 1e9).toFixed(1) : '';
  const label = model && model.label ? model.label : (isOs ? 'Android system AI' : 'on-device model');
  if(state.phase === 'checking')return `<div class="focus-llm-offer" data-focus-llm-offer role="status">Checking model…</div>`;
  if(ready){
    return `<div class="focus-llm-offer" data-focus-llm-offer data-model-id="${esc(model?.id || '')}">
      <p class="focus-llm-offer-text">${esc(label)} is ready on this device.</p>
      <div class="focus-llm-offer-actions">
        <button type="button" class="btn primary" data-focus-llm-retry>try again on device</button>
      </div>
    </div>`;
  }
  if(downloading){
    const mbNote = state.bytesDownloaded && state.totalBytes
      ? ` (${(state.bytesDownloaded / 1e6).toFixed(0)} of ${(state.totalBytes / 1e6).toFixed(0)} MB)` : '';
    const progressText = state.phase === 'verifying'
      ? `Verifying ${label}…`
      : isOs
        ? `Preparing ${label}${state.progress > 0 ? `… ${state.progress}%` : '…'}`
        : `Downloading ${label}… ${state.progress}%${mbNote}`;
    return `<div class="focus-llm-offer" data-focus-llm-offer data-model-id="${esc(model?.id || '')}">
      <p class="focus-llm-offer-text" role="status" aria-live="polite">${esc(progressText)}</p>
      <progress max="100" value="${Number.isFinite(state.progress) ? state.progress : 0}" aria-label="on-device model download"></progress>
      <div class="focus-llm-offer-actions">
        <button type="button" class="btn" data-focus-llm-cancel>cancel download</button>
      </div>
    </div>`;
  }
  const intro = state.phase === 'error' && state.error
    ? state.error
    : isOs
      ? `Android can prepare ${label} for this request. It may download model files over your connection.`
      : `Download the on-device model (${gb ? `${gb} GB, ` : ''}one-time) to answer questions and tricky edits right here.`;
  const btnText = state.phase === 'error'
    ? (isOs ? 'retry system AI' : 'retry download')
    : isOs
      ? 'enable system AI'
      : `download local model${gb ? ` (${gb} GB)` : ''}`;
  return `<div class="focus-llm-offer" data-focus-llm-offer data-model-id="${esc(model?.id || '')}">
    <p class="focus-llm-offer-text">${esc(intro)}</p>
    <div class="focus-llm-offer-actions">
      <button type="button" class="btn primary" data-focus-llm-download>${esc(btnText)}</button>
    </div>
  </div>`;
}

function assistantFocusReviewHtml(session, opts){
  opts = opts || {};
  const model = assistantFocusReviewModel(session);
  const bits = assistantFocusReviewBits(session, model);
  if(opts.embedded)assistantFocusEmbedBits(session, bits);
  const inFlight = Boolean(session._focusInFlight || opts.live);
  let hasUncertainChip = false;
  const chipHtml = chip => {
    const html = assistantFocusChipHtml(chip,session);
    if(!(opts.embedded && chip.origin === 'changed'))return html;
    const uncertain = assistantFocusChipUncertain(session, chip.id);
    if(uncertain)hasUncertainChip = true;
    return `<span class="focus-change${uncertain ? ' is-uncertain' : ''}">${html}<button type="button" class="focus-change-remove" data-focus-drop="${assistantFocusEscape(chip.id)}" aria-label="Remove ${assistantFocusEscape(assistantFocusField(chip.id)?.label || 'frequency')} change" ${inFlight ? 'disabled' : ''}><i class="ti ti-x" aria-hidden="true"></i></button></span>`;
  };
  const essentials = bits.essentials.length
    ? `<div class="assistant-chip-row" aria-label="Essentials">${bits.essentials.map(chipHtml).join('')}</div>`
    : '';
  const changes = bits.changes.length
    ? `<div class="assistant-chip-row" aria-label="Changed">${bits.changes.map(chipHtml).join('')}</div>`
    : '';
  const uncertainNote = opts.embedded && !inFlight && hasUncertainChip
    ? '<p class="focus-note focus-uncertain-note">Amber chip estimated from wording — tap to adjust.</p>'
    : '';
  const notes = model.notes.map(note => `<p class="focus-note">${assistantFocusEscape(opts.embedded ? assistantFocusFriendlyDates(note) : note)}</p>`).join('');
  const pending = assistantFocusActivityHtml(session, model);
  const stoppedBar = assistantFocusStoppedHtml(session, opts);
  const itemActions = assistantFocusActionHtml(session, opts);
  const asked = model.question;
  const picker = asked ? assistantFocusPickerHtml(session, asked) : '';
  // The host decides which destinations it can open, so the chat sheet keeps plain text.
  const openItem = opts.embedded && asked && asked.openItem
    ? `<button type="button" class="btn" data-focus-open-item="${assistantFocusEscape(asked.openItem.hid)}">open ${assistantFocusEscape(asked.openItem.name)}</button>` : '';
  const openNav = opts.embedded && asked && asked.openNav && typeof opts.canOpenNav === 'function' && opts.canOpenNav(asked.openNav)
    ? `<button type="button" class="btn" data-focus-open-nav="${assistantFocusEscape(asked.openNav)}">open ${assistantFocusEscape(opts.navLabel ? opts.navLabel(asked.openNav) : asked.openNav)}</button>` : '';
  const skipIssue = opts.embedded && !inFlight && asked && assistantFocusCanDismissIssue(session, asked)
    ? `<button type="button" class="btn focus-skip-btn" data-focus-dismiss-issue="${assistantFocusEscape(asked.field || '')}">skip &amp; keep staged</button>` : '';
  const question = asked ? `<div class="focus-ask"><p>${assistantFocusEscape(asked.question)}</p>${picker || (asked.choices || []).map(choice => {
    const id = typeof choice === 'string' ? choice : choice.id;
    const label = typeof choice === 'string' ? choice : choice.label;
    return `<button type="button" class="btn" data-focus-choice="${assistantFocusEscape(asked.field || 'choice')}" data-focus-value="${assistantFocusEscape(id)}">${assistantFocusEscape(label)}</button>`;
  }).join('')}${openItem}${openNav}${skipIssue}</div>` : '';
  const bulkPreview = session.bulk && session.changes.length && !inFlight ? assistantFocusBulkPreview(session) : null;
  if(session.bulk && !inFlight)session.watched = assistantFocusBulkWatch(session);
  let bulkSummaryHtml = '';
  if(bulkPreview){
    const esc = assistantFocusEscape;
    const statLines = bulkPreview.fieldStats
      .filter(stat => stat.skipped > 0 || stat.unchanged > 0)
      .map(stat => {
        const parts = [`${stat.label}: ${stat.applied} of ${bulkPreview.selected}`];
        if(stat.unchanged)parts.push(`${stat.unchanged} unchanged`);
        for(const [reason, count] of Object.entries(stat.reasons))parts.push(`${count} ${reason}`);
        return `<p class="focus-note bulk-ai-stat">${esc(parts.join(' · '))}</p>`;
      }).join('');
    const errLines = bulkPreview.errors.map(err => `<p class="focus-note bulk-problem-error">${esc(err.message)}</p>`).join('');
    const itemsHtml = bulkPreview.perItem.length
      ? `<details class="bulk-ai-preview-items"><summary>${bulkPreview.changing} of ${bulkPreview.selected} item${bulkPreview.selected === 1 ? '' : 's'} will change</summary><ul>${bulkPreview.perItem.map(item => `<li>${item.emoji ? `${esc(item.emoji)} ` : ''}<strong>${esc(item.name)}</strong> — ${item.changes.map(c => `${esc(c.label)} ${esc(String(c.before))} → ${esc(String(c.after))}`).join('; ')}</li>`).join('')}</ul></details>`
      : `<p class="focus-note">No selected items would change with these values.</p>`;
    bulkSummaryHtml = `${statLines}${errLines}${itemsHtml}`;
  }
  const saveLabel = session.bulk && bulkPreview && bulkPreview.changing > 0
    ? `save to ${bulkPreview.changing} item${bulkPreview.changing === 1 ? '' : 's'}`
    : 'save';
  const save = `<button type="button" class="btn primary" data-focus-save ${model.canSave && !inFlight ? '' : 'disabled'}>${saveLabel}</button>`;
  const editing = !inFlight && (session.operation === 'edit' || String(model.title || '').trim());
  const editLabel = session.bulk ? 'adjust manually' : (opts.embedded ? 'adjust in editor' : 'edit');
  const edit = `<button type="button" class="btn" data-focus-edit ${editing ? '' : 'disabled'}>${editLabel}</button>`;
  const discard = opts.embedded && !inFlight && session.changes.length
    ? '<button type="button" class="btn focus-discard-btn" data-focus-discard aria-label="Discard staged changes">discard</button>' : '';
  // Save writes a staged change. Edit opens those staged changes. Neither
  // applies to the summary shown before the user has asked for anything.
  // Embedded cards offer Save and Edit only once something is staged; a
  // question or notice alone has nothing for either button to act on.
  const readyForActions = !inFlight && (opts.embedded
    ? session.changes.length
    : session.changes.length || session.unresolved.length);
  const actions = readyForActions ? `<div class="btn-row">${save}${edit}${discard}</div>` : '';
  const empty = opts.embedded && !inFlight && !session.stopped && !session.changes.length && !session.unresolved.length
    && !(session.itemActions || []).length && !pending && !(session.answer && session.answer.text)
    ? (session.bulk
      ? '<p class="focus-note">Nothing staged yet. Tell me what to change across these items, like “make them 30 minutes, high priority, add topic health”.</p>'
      : '<p class="focus-note">Nothing to change yet. Name the setting and the new value, like “make it 30 minutes”.</p>')
    : '';
  const elapsedSec = inFlight && session._turnStartedAt ? Math.floor((Date.now() - session._turnStartedAt) / 1000) : 0;
  const headMeta = opts.embedded
    ? (inFlight
      ? `<span class="focus-head-right"><span class="focus-elapsed" data-focus-elapsed${elapsedSec > 0 ? '' : ' hidden'}>${elapsedSec > 0 ? `${elapsedSec}s` : ''}</span><button type="button" class="focus-stop-btn" data-focus-stop aria-label="Stop assistant"><i class="ti ti-player-stop" aria-hidden="true"></i><span>Stop</span></button></span>`
      : session.changes.length
        ? `<span class="focus-head-badge">${session.changes.length === 1 ? 'not saved' : `${session.changes.length} unsaved`}</span>`
        : '')
    : '';
  const head = opts.embedded
    ? `<div class="focus-review-head">${inFlight ? '<span class="focus-live-dot" aria-hidden="true"></span>' : ''}<p class="focus-kicker">${assistantFocusEscape(assistantFocusEmbedKicker(session, inFlight))}</p>${headMeta}</div>`
    : `<div class="focus-review-head">
        <p class="focus-kicker">${assistantFocusEscape(model.operation === 'create' ? 'New' : 'Edit')} ${assistantFocusEscape(model.kind)}</p>
        <p class="assistant-preview-name">${assistantFocusFieldHtml('name', model.title, 'focus-name', session)}</p>
      </div>`;
  // A question's answer. Built from app data, so it reads like the app:
  // saved value first, staged value flagged separately when one is waiting.
  // On-device fallback answers carry a muted source tag so the origin is
  // never disguised as the deterministic local answer table. While the turn
  // streams, preserve any arrived text across live progress repaints.
  const answerSourceLabel = session.answer && session.answer.osManaged ? 'answered by Android AI' : 'answered on device';
  const answerSource = session.answer && session.answer.kind === 'local-llm'
    ? `<p class="focus-answer-source">${session.answer.stopped ? `stopped early · ${answerSourceLabel}` : answerSourceLabel}</p>` : '';
  const localLlmOffer = !inFlight ? assistantFocusLocalLlmOfferHtml(session, opts) : '';
  const liveAnswer = inFlight && session._liveAnswerText
    ? `<div class="focus-answer focus-answer-live" data-focus-live-answer="true"><p data-focus-live-text="true">${assistantFocusEscape(session._liveAnswerText)}</p></div>` : '';
  const answer = liveAnswer || (session.answer && session.answer.text && !inFlight
    ? `<div class="focus-answer"><p>${assistantFocusEscape(session.answer.text)}</p>${answerSource}</div>` : '');
  const thought = !inFlight ? assistantFocusThoughtDisclosureHtml(session, opts) : '';
  const cardState = assistantFocusCardState(session, inFlight);
  return `<div class="focus-review" data-focus-review data-focus-state="${cardState}">
      ${head}
      ${answer}${essentials}${changes}${bulkSummaryHtml}${uncertainNote}${pending}${stoppedBar}${itemActions}${question}${localLlmOffer}${notes}${empty}${thought}
      <p class="focus-status" data-focus-status role="status">${assistantFocusEscape(session.correctionError || '')}</p>
      ${actions}
    </div>`;
}

let _assistantFocusSettingsCache = null;
function assistantFocusSettings(){
  if(typeof loadSortSettings !== 'function')return {};
  let raw;
  let canCache = false;
  try{
    if(typeof SORT_SETTINGS_KEY === 'string' && typeof localStorage !== 'undefined'){
      raw = localStorage.getItem(SORT_SETTINGS_KEY);
      canCache = true;
    }
  }catch(_){}
  if(canCache && _assistantFocusSettingsCache && _assistantFocusSettingsCache.raw === raw){
    return _assistantFocusSettingsCache.value;
  }
  const value = loadSortSettings();
  if(canCache)_assistantFocusSettingsCache = {raw, value};
  return value;
}

function assistantFocusPreflight(session, record){
  const data = typeof load === 'function' ? load() : [];
  const settings = assistantFocusSettings();
  if(session.operation === 'create' && data.some(item=>item.hid===record.hid)){
    return {ok:false,error:'This item was already created. Review it as an edit before saving again.'};
  }
  if(session.operation === 'create' && activeItemCount(data) >= (typeof MAX_TINGS === 'number' ? MAX_TINGS : 300)){
    return {ok:false, error:`${typeof MAX_TINGS === 'number' ? MAX_TINGS : 300} habits max`};
  }
  if(session.operation === 'edit' && !assistantFocusLive(session)){
    return {ok:false, error:`${session.source && session.source.name || 'That item'} is no longer on the list.`};
  }
  if(session.operation === 'edit' && session.watched){
    const live = assistantFocusLive(session);
    if(JSON.stringify(assistantFocusWatch(live, session)) !== JSON.stringify(session.watched)){
      session.source = assistantFocusClone(live);
      session.interpretationApproved = null;
      return {ok:false, stale:true, error:`${live.name} changed after this preview. Review the updated change before saving.`};
    }
  }
  const places = typeof normalizeLocationRegistry === 'function'
    ? normalizeLocationRegistry(settings.locations)
    : (settings.locations || []);
  const placeIds = new Set(places.map(place => place && place.id).filter(Boolean));
  for(const id of record.locationIds || []){
    if(!placeIds.has(id))return {ok:false, error:'A selected place is no longer saved. Nothing was saved.'};
  }
  if(record.weatherLocationId && !placeIds.has(record.weatherLocationId)){
    return {ok:false, error:'The forecast place is no longer saved. Nothing was saved.'};
  }
  for(const link of record.scheduleLinks || []){
    if(!data.some(item => item && item.hid === link.anchorHid && item.hid !== record.hid)){
      return {ok:false, error:'An item used for ordering is no longer saved. Nothing was saved.'};
    }
  }
  if(session.kind === 'event' && session.eventScope === 'occurrence'){
    const allowed = new Set(['durationMinutes','emoji','emojiBgColor','appointmentStartMinute']);
    const invalid = session.changes.find(change => !allowed.has(change.field) && !change.field.startsWith('exception') && !change.field.startsWith('reminder'));
    if(invalid)return {ok:false, error:`${(assistantFocusField(invalid.field) || {}).label || invalid.field} applies to all dates. Choose all dates or remove that change.`};
    if(!session.occurrenceDate || !appointmentOccursOn(record, session.occurrenceDate))return {ok:false, error:'Choose a date when this event occurs.'};
  }
  if(session.kind === 'event'){
    const appointment = typeof normalizeAppointment === 'function' ? normalizeAppointment(record.appointment) : record.appointment;
    if(!appointment)return {ok:false, error:'The event needs a date, a start time, and repeat days when it repeats. Nothing was saved.'};
    record.appointment = appointment;
  }
  const profile = session.dependencies.weatherProfile;
  if(profile && profile.mode === 'create'){
    const existing = typeof normalizeWeatherProfiles === 'function' ? normalizeWeatherProfiles(settings.weatherProfiles) : (settings.weatherProfiles || []);
    if(existing.length >= (typeof MAX_WEATHER_PROFILES === 'number' ? MAX_WEATHER_PROFILES : 8)){
      return {ok:false, error:'The weather profile list is full. Nothing was saved.'};
    }
  }
  if(session.dependencies.topics.length){
    const current = typeof normalizeTopics === 'function' ? normalizeTopics(settings.topics) : (settings.topics || []);
    const merged = current.concat(session.dependencies.topics);
    const unique = [];
    merged.forEach(topic => {
      if(!unique.some(item => item.toLowerCase() === String(topic).toLowerCase()))unique.push(topic);
    });
    if(unique.length > 24)return {ok:false, error:'The topic list is full. Nothing was saved.'};
  }
  if(session.changes.some(change => String(change.field).startsWith('reminder'))){
    if(!(typeof window !== 'undefined' && window.TingsNative && window.TingsNative.isNative)){
      return {ok:false, error:'Phone reminders are available in the mobile app. Nothing was saved, and the draft is still here.'};
    }
    const due=assistantFocusReminderPatch(session).patch.due;
    if(record.type==='task' && ['notification','alarm'].includes(due) && !Number.isFinite(record.dueDate)){
      return {ok:false,error:'Set a due date for this task before enabling its due-date reminder. Nothing was saved.'};
    }
  }
  if(!record.name || !String(record.name).trim())return {ok:false, error:'It still needs a name. Nothing was saved.'};
  if(assistantFocusNameRejected(record.name, session.originalRequest || session.requestText)){
    return {ok:false, error:'The name is still the whole description. Nothing was saved.'};
  }
  return {ok:true, settings, data};
}

function assistantFocusReminderPatch(session){
  const patch = {};
  const lead = ASSISTANT_FOCUS_REMINDER_TIMING;
  const edge = ASSISTANT_FOCUS_REMINDER_EDGES;
  let reset = false;
  session.changes.forEach(change => {
    if(edge[change.field])patch[edge[change.field]] = change.value;
    if(lead[change.field])patch[lead[change.field]] = change.value;
    if(change.field === 'reminderReset')reset = true;
    if(change.field === 'reminderDnd')patch.dnd = change.value === true;
    if(change.field === 'reminderSound')patch.sound = change.op === 'clear' || change.value == null || change.value === '' ? '' : change.value;
  });
  return {patch, reset};
}

async function assistantFocusReminderPermission(patch){
  const api = window.TingsNative && window.TingsNative.notifications;
  if(!api)return {ok:false, error:'Phone reminders are available in the mobile app. Nothing was saved.'};
  if(Object.hasOwn(patch.patch||{},'dnd')){
    const quiet=window.TingsNative?.quiet;
    if(!quiet)return {ok:false,error:'Do Not Disturb is not available on this device. Nothing was saved.'};
    if(patch.patch.dnd&&!(await quiet.status()).granted)return {ok:false,error:'Allow Do Not Disturb access in the phone settings first. Nothing was saved.'};
  }
  const modes = Object.values(patch.patch || {});
  const needsDisplay = modes.some(mode => mode === 'notification' || mode === 'alarm');
  const needsExact = modes.includes('alarm') || patch.patch.missed && patch.patch.missed !== 'off';
  if(needsDisplay && api.permissions){
    let permission = await api.permissions();
    if(permission.display !== 'granted' && api.requestPermissions)permission = await api.requestPermissions();
    if(!permission || permission.display !== 'granted'){
      return {ok:false, denied:true, error:'Notifications were not allowed. The reminder is still unresolved and nothing was saved.'};
    }
  }
  if(needsExact && api.exactAlarmPermission){
    let exact = await api.exactAlarmPermission();
    if(exact.exact_alarm !== 'granted' && api.requestExactAlarmPermission)exact = await api.requestExactAlarmPermission();
    if(!exact || exact.exact_alarm !== 'granted'){
      return {ok:false, denied:true, error:'Exact timing access was not allowed. The reminder is still unresolved and nothing was saved.'};
    }
  }
  return {ok:true};
}

function assistantFocusWriteReminders(session, hid){
  const staged = assistantFocusReminderPatch(session);
  const sound = Object.hasOwn(staged.patch, 'sound') ? staged.patch.sound : undefined;
  if(sound !== undefined)delete staged.patch.sound;
  if(!Object.keys(staged.patch).length && !staged.reset && sound === undefined)return;
  const raw = localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY);
  const prefs = raw ? JSON.parse(raw) : {version:4, enabled:false, items:{}};
  if(!prefs.items || typeof prefs.items !== 'object')prefs.items = {};
  const owner = `item:${hid}`;
  const choice = Object.assign({}, prefs.items[owner]);
  const date = session.eventScope === 'occurrence' ? session.occurrenceDate : '';
  const overrides = [...Object.values(ASSISTANT_FOCUS_REMINDER_EDGES),...Object.values(ASSISTANT_FOCUS_REMINDER_TIMING),'sound','dnd'];
  if(date){
    const dates = Object.assign({}, choice.dates);
    const entry = Object.assign({}, dates[date]);
    if(staged.reset)overrides.forEach(key => delete entry[key]);
    Object.assign(entry, staged.patch);
    if(sound !== undefined){
      if(sound)entry.sound = sound;
      else delete entry.sound;
    }
    if(Object.keys(entry).length)dates[date] = entry;
    else delete dates[date];
    if(Object.keys(dates).length)choice.dates = dates;
    else delete choice.dates;
  }else{
    if(staged.reset)overrides.forEach(key => delete choice[key]);
    Object.assign(choice, staged.patch);
    if(sound !== undefined){
      if(sound)choice.sound = sound;
      else delete choice.sound;
    }
  }
  if(Object.values(staged.patch).some(mode => mode === 'notification' || mode === 'alarm'))prefs.enabled = true;
  prefs.items[owner] = choice;
  prefs.version = 4;
  localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY, JSON.stringify(prefs));
}

function assistantFocusRestore(snapshot){
  if(!snapshot)return;
  if(snapshot.itemKey != null){
    const data = typeof load === 'function' ? load() : [];
    if(snapshot.created){
      const index = data.findIndex(item => item && item.hid === snapshot.createdHid);
      if(index >= 0)data.splice(index, 1);
      if(typeof save === 'function')save(typeof normalize === 'function' ? normalize(data) : data);
    }else if(snapshot.item){
      const index = data.findIndex(item => item && item.hid === snapshot.item.hid);
      if(index >= 0)data[index] = snapshot.item;
      else data.push(snapshot.item);
      if(typeof save === 'function')save(typeof normalize === 'function' ? normalize(data) : data);
    }
  }
  if(snapshot.settings){
    const settings = assistantFocusSettings();
    if(typeof saveSortSettings === 'function')saveSortSettings(Object.assign({}, settings, snapshot.settings));
  }
  if(Object.prototype.hasOwnProperty.call(snapshot, 'reminders')){
    if(snapshot.reminders == null)localStorage.removeItem(ASSISTANT_FOCUS_REMINDER_KEY);
    else localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY, snapshot.reminders);
  }
}

// Reverse only values still equal to what this action wrote. This also works
// for nested appointment exceptions and reminder owners without replacing peers.
function assistantFocusReverse(current, before, after){
  if(JSON.stringify(before) === JSON.stringify(after))return assistantFocusClone(current);
  if(JSON.stringify(current) === JSON.stringify(after))return assistantFocusClone(before);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  if(!object(current) || !object(before) && before != null || !object(after) && after != null)return assistantFocusClone(current);
  const result = assistantFocusClone(current);
  new Set([...Object.keys(before || {}), ...Object.keys(after || {})]).forEach(key => {
    const value = assistantFocusReverse(current[key], before && before[key], after && after[key]);
    if(value === undefined)delete result[key];
    else result[key] = value;
  });
  return result;
}

function assistantFocusUndo(snapshot){
  if(!snapshot)return {ok:false};
  const data = typeof load === 'function' ? load() : [];
  const index = data.findIndex(item => item && item.hid === (snapshot.createdHid || snapshot.item && snapshot.item.hid));
  if(snapshot.created){
    if(index >= 0 && JSON.stringify(data[index]) !== JSON.stringify(snapshot.itemAfter))return {ok:false, error:'This item changed after it was added. Keep those edits or remove it manually.'};
    if(index >= 0)data.splice(index, 1);
  }else if(snapshot.item && index >= 0){
    data[index] = assistantFocusReverse(data[index], snapshot.item, snapshot.itemAfter);
  }
  const next = typeof normalize === 'function' ? normalize(data) : data;
  if(typeof save === 'function' && !save(next))return {ok:false, error:'could not undo'};
  const settings = assistantFocusSettings();
  const usedTopics = new Set(next.flatMap(item => item.topics || []).concat(settings.defaultTopics || [], settings.taskDefaults && settings.taskDefaults.topics || []).map(topic => topic.toLowerCase()));
  const oldTopics = new Set((snapshot.topicsBefore || []).map(topic => topic.toLowerCase()));
  const createdTopics = new Set((snapshot.createdTopics || []).map(topic => topic.toLowerCase()).filter(topic => !oldTopics.has(topic)));
  const topics = (settings.topics || []).filter(topic => !createdTopics.has(topic.toLowerCase()) || usedTopics.has(topic.toLowerCase()));
  const usedProfiles = new Set(next.map(item => item.weatherProfileId).filter(Boolean));
  const beforeProfiles = snapshot.profilesBefore || [];
  const afterProfiles = snapshot.profilesAfter || beforeProfiles;
  const profiles = (settings.weatherProfiles || []).flatMap(profile => {
    const before = beforeProfiles.find(row => row.id === profile.id);
    const after = afterProfiles.find(row => row.id === profile.id);
    const shared = next.some(item => item.hid !== snapshot.createdHid && item.weatherProfileId === profile.id) || (settings.locations || []).some(place => place.weatherProfileId === profile.id);
    if(!after || JSON.stringify(before) === JSON.stringify(after) || (!before && usedProfiles.has(profile.id)) || shared)return [profile];
    const restored = assistantFocusReverse(profile, before, after);
    return restored ? [restored] : [];
  });
  if(typeof saveSortSettings === 'function' && (JSON.stringify(topics) !== JSON.stringify(settings.topics) || JSON.stringify(profiles) !== JSON.stringify(settings.weatherProfiles))){
    saveSortSettings(Object.assign({}, settings, {topics, weatherProfiles:profiles}));
  }
  if(Object.prototype.hasOwnProperty.call(snapshot, 'remindersAfter')){
    const current = JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY) || '{}');
    const before = JSON.parse(snapshot.reminders || '{}');
    const after = JSON.parse(snapshot.remindersAfter || '{}');
    const restored = assistantFocusReverse(current, before, after);
    // Enabling reminders is global: keep it on if a later action still uses it.
    if(current.enabled && JSON.stringify(current.items) !== JSON.stringify(after.items))restored.enabled = true;
    restored.version = 4;
    if(!restored.items)restored.items = {};
    localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY, JSON.stringify(restored));
  }
  if(typeof reconcileNativeReminders === 'function')void reconcileNativeReminders();
  if(typeof reconcileNativeQuiet === 'function')void reconcileNativeQuiet();
  if(typeof refreshOpenViews === 'function')refreshOpenViews();
  else if(typeof render === 'function')render();
  return {ok:true};
}

function assistantFocusPreviewReminders(session, hid){
  const staged = assistantFocusReminderPatch(session);
  if(!Object.keys(staged.patch).length)return;
  if(typeof ensureDetailHydrated === 'function')ensureDetailHydrated('fields');
  const owner = `item:${hid}`;
  Object.entries(staged.patch).forEach(([key, value]) => {
    const edge = document.querySelector(`select[data-reminder-owner="${CSS.escape(owner)}"][data-reminder-edge="${CSS.escape(key)}"]`);
    if(edge){edge.value = value;if(typeof nativeSyncReminderControl==='function')nativeSyncReminderControl(edge);}
    if(key==='dnd'){
      const toggle=document.querySelector('#detail-native-reminders [aria-label="DND during session"]');
      if(toggle)toggle.checked=value===true;
    }
    if(key === 'travelLeadMinutes'){
      const lead = document.querySelector(`select[data-reminder-lead="${CSS.escape(owner)}"]`);
      if(lead)lead.value = String(value);
    }
    const timingSelector={missedLeadMinutes:'[data-reminder-missed-lead]',startLeadMinutes:'[aria-label="event reminder timing"]',secondStartLeadMinutes:'[aria-label="second event reminder timing"]',dueDaysBefore:'[aria-label$="due date reminder day"]',dueMinute:'[aria-label$="due date reminder time"]'}[key];
    if(timingSelector){
      const input=document.querySelector(`#detail-native-reminders ${timingSelector}`);
      if(input)input.value=key==='dueMinute'?minutesToTimeInput(value):String(value);
    }
  });
}

function assistantFocusEditDraft(session){
  if(!session || session._focusInFlight)return {ok:false, error:'Still reading that request.'};
  // The editor has no snooze field, so opening it would lose that change.
  if(session.operation === 'edit' && session.changes.some(change => ['snoozedUntil','snoozedDates'].includes(change.field)))
    return {ok:false, error:'The editor can’t hold a snooze or a skipped day. Save it here first, then open the editor.'};
  assistantFocusContinueSavedCreate(session);
  const record = assistantFocusMaterialize(session);
  const reminders = session.changes.some(change => String(change.field).startsWith('reminder'))
    ? {hid:record.hid, session:{changes:session.changes.slice(), eventScope:session.eventScope, occurrenceDate:session.occurrenceDate}}
    : null;
  if(session.operation === 'edit'){
    const data = typeof load === 'function' ? load() : [];
    const index = data.findIndex(item => item && item.hid === session.targetId);
    if(index < 0 || typeof openDetailUnsaved !== 'function')return {ok:false, error:'That item is no longer on the list.'};
    if(!openDetailUnsaved(index, record))return {ok:false, error:'The detail editor is unavailable.'};
    if(session.kind === 'event' && session.eventScope === 'occurrence' && $('detail-appt-scope')){
      $('detail-appt-scope').value = 'date';
      $('detail-appt-occurrence').value = session.occurrenceDate;
      $('detail-appt-scope').dispatchEvent(new Event('change'));
    }
    detailUnsavedReminders = reminders;
    assistantFocusPreviewReminders(session, record.hid || session.targetId);
    return {ok:true};
  }
  if(typeof openDetailUnsavedCreate !== 'function' || !openDetailUnsavedCreate(record)){
    return {ok:false, error:'The detail editor needs a name first.'};
  }
  detailUnsavedReminders = reminders;
  assistantFocusPreviewReminders(session, record.hid);
  return {ok:true};
}

async function assistantFocusCommit(session){
  if(!assistantFocusCanSave(session))return {ok:false, error:session && session.unresolved[0] && session.unresolved[0].question || 'This change is not ready to save.'};
  const fingerprint = assistantFocusFingerprint(session);
  if(session.savedResult && session.savedFingerprint === fingerprint)return Object.assign({idempotent:true}, session.savedResult);
  if(session.saving)return session.saving;
  const run = session.bulk ? assistantFocusCommitBulk(session, fingerprint) : assistantFocusCommitNow(session, fingerprint);
  session.saving = run.finally(() => { session.saving = null; });
  return session.saving;
}

async function assistantFocusCommitBulk(session, fingerprint){
  const check = ()=>{
    const data = typeof load === 'function' ? load() : [];
    const records = assistantFocusBulkItems(session, data);
    if(!records.length)return {ok:false, error:'None of the selected items are still on the list.'};
    if(session.watched && JSON.stringify(assistantFocusBulkWatch(session, data)) !== JSON.stringify(session.watched)){
      session.source = assistantFocusBulkBaseline(records);
      session.watched = assistantFocusBulkWatch(session, data);
      session.interpretationApproved = null;
      return {ok:false, stale:true, error:'One or more selected items changed after this preview. Review the updated changes before saving.'};
    }
    const preview = assistantFocusBulkPreview(session, data);
    if(preview.errors.length)return {ok:false, error:preview.errors[0].message};
    if(!preview.changing)return {ok:false, error:'None of the selected items would change.'};
    const settings = assistantFocusSettings();
    const profile = session.dependencies.weatherProfile;
    if(profile && profile.mode === 'create'){
      const existing = typeof normalizeWeatherProfiles === 'function' ? normalizeWeatherProfiles(settings.weatherProfiles) : (settings.weatherProfiles || []);
      if(existing.length >= (typeof MAX_WEATHER_PROFILES === 'number' ? MAX_WEATHER_PROFILES : 8)){
        return {ok:false, error:'The weather profile list is full. Nothing was saved.'};
      }
    }
    if(session.dependencies.topics.length){
      const current = typeof normalizeTopics === 'function' ? normalizeTopics(settings.topics) : (settings.topics || []);
      const unique = [];
      current.concat(session.dependencies.topics).forEach(topic => {
        if(!unique.some(item => item.toLowerCase() === String(topic).toLowerCase()))unique.push(topic);
      });
      if(unique.length > 24)return {ok:false, error:'The topic list is full. Nothing was saved.'};
    }
    return {ok:true, data, preview, settings};
  };
  let pre = check();
  if(!pre.ok)return pre;
  const reminderStaged = assistantFocusReminderPatch(session);
  const needsReminders = pre.preview.reminderHids.length > 0 && (Object.keys(reminderStaged.patch).length || reminderStaged.reset);
  if(needsReminders){
    const permission = await assistantFocusReminderPermission(reminderStaged);
    if(!permission.ok)return permission;
    if(!assistantFocusAlive(session))return {ok:false, error:'This editor is no longer open.'};
    if(assistantFocusFingerprint(session) !== fingerprint || !assistantFocusCanSave(session)){
      return {ok:false, error:'The draft changed while checking reminders. Review it before saving.'};
    }
    pre = check();
    if(!pre.ok)return pre;
  }
  const {preview, settings} = pre;
  const snapshot = {
    bulk:true,
    items:preview.undoItems,
    topicsBefore:assistantFocusClone(settings.topics || []),
    profilesBefore:assistantFocusClone(settings.weatherProfiles || []),
    createdTopics:session.dependencies.topics.slice(),
    reminders:localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY)
  };
  try{
    let nextSettings = Object.assign({}, settings);
    if(session.dependencies.topics.length){
      nextSettings.topics = typeof normalizeTopics === 'function'
        ? normalizeTopics((settings.topics || []).concat(session.dependencies.topics))
        : (settings.topics || []).concat(session.dependencies.topics);
    }
    const profile = session.dependencies.weatherProfile;
    if(profile){
      const profiles = typeof normalizeWeatherProfiles === 'function'
        ? normalizeWeatherProfiles(settings.weatherProfiles)
        : (settings.weatherProfiles || []).slice();
      if(profile.mode === 'edit'){
        const idx = profiles.findIndex(item => item && item.id === profile.id);
        if(idx >= 0)profiles[idx] = {id:profile.id, name:profile.name, rules:profile.rules};
      }else profiles.push({id:profile.id, name:profile.name, rules:profile.rules});
      nextSettings.weatherProfiles = typeof normalizeWeatherProfiles === 'function' ? normalizeWeatherProfiles(profiles) : profiles;
    }
    snapshot.profilesAfter = assistantFocusClone(nextSettings.weatherProfiles || []);
    if((session.dependencies.topics.length || profile) && typeof saveSortSettings === 'function'){
      saveSortSettings(nextSettings);
    }
    if(preview.undoItems.length){
      if(typeof save !== 'function' || !save(preview.next))throw new Error('could not save');
      for(const entry of preview.undoItems){
        if(entry.before && entry.before.type === 'task' && typeof cancelPush === 'function' && typeof reminderSignature === 'function'){
          if(entry.before.dueDate !== entry.after.dueDate || entry.before.eventTime !== entry.after.eventTime || entry.before.delayAllowanceDays !== entry.after.delayAllowanceDays){
            cancelPush(reminderSignature(entry.before));
          }
        }
      }
    }
    if(needsReminders){
      for(const hid of preview.reminderHids)assistantFocusWriteReminders(session, hid);
      snapshot.remindersAfter = localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY);
      if(typeof reconcileNativeRemindersNow === 'function')await reconcileNativeRemindersNow();
      else if(typeof reconcileNativeReminders === 'function')await reconcileNativeReminders();
      if(Object.hasOwn(reminderStaged.patch,'dnd') && typeof reconcileNativeQuiet === 'function')await reconcileNativeQuiet();
    }
    const fresh = assistantFocusBulkItems(session);
    session.source = assistantFocusBulkBaseline(fresh);
    session.savedFingerprint = fingerprint;
    session.savedResult = {ok:true, bulk:true, count:preview.changing, hids:preview.perItem.map(item => item.hid)};
    if(typeof showActionToast === 'function'){
      showActionToast(`Updated ${preview.changing} item${preview.changing === 1 ? '' : 's'}`, {
        type:'bulk-focus-edit', undoLabel:'undo', snapshot
      });
    }
    if(typeof refreshOpenViews === 'function')refreshOpenViews();
    else if(typeof render === 'function')render();
    const usesWeather = session.changes.some(c => ['weatherProfile','weatherRules','showWeather','showWeatherAtLocation','weatherLocationId'].includes(c.field));
    if(usesWeather && typeof refreshWeatherForecast === 'function')void refreshWeatherForecast();
    return session.savedResult;
  }catch(error){
    return {ok:false, error:error && error.message || 'could not save'};
  }
}

function assistantFocusUndoBulk(snapshot){
  if(!snapshot || !snapshot.bulk)return {ok:false};
  const data = typeof load === 'function' ? load() : [];
  let touched = false;
  for(const entry of snapshot.items || []){
    const index = data.findIndex(item => item && item.hid === entry.hid);
    if(index < 0)continue;
    const restored = assistantFocusReverse(data[index], entry.before, entry.after);
    if(JSON.stringify(restored) !== JSON.stringify(data[index])){
      data[index] = restored;
      touched = true;
    }
  }
  const next = typeof normalize === 'function' ? normalize(data) : data;
  if(touched && typeof save === 'function' && !save(next))return {ok:false, error:'could not undo'};
  const settings = assistantFocusSettings();
  const usedTopics = new Set(next.flatMap(item => item.topics || []).concat(settings.defaultTopics || [], settings.taskDefaults && settings.taskDefaults.topics || []).map(topic => topic.toLowerCase()));
  const oldTopics = new Set((snapshot.topicsBefore || []).map(topic => topic.toLowerCase()));
  const createdTopics = new Set((snapshot.createdTopics || []).map(topic => topic.toLowerCase()).filter(topic => !oldTopics.has(topic)));
  const topics = (settings.topics || []).filter(topic => !createdTopics.has(topic.toLowerCase()) || usedTopics.has(topic.toLowerCase()));
  const usedProfiles = new Set(next.map(item => item.weatherProfileId).filter(Boolean));
  const beforeProfiles = snapshot.profilesBefore || [];
  const afterProfiles = snapshot.profilesAfter || beforeProfiles;
  const profiles = (settings.weatherProfiles || []).flatMap(profile => {
    const before = beforeProfiles.find(row => row.id === profile.id);
    const after = afterProfiles.find(row => row.id === profile.id);
    const shared = next.some(item => item.weatherProfileId === profile.id) || (settings.locations || []).some(place => place.weatherProfileId === profile.id);
    if(!after || JSON.stringify(before) === JSON.stringify(after) || (!before && usedProfiles.has(profile.id)) || shared)return [profile];
    const restored = assistantFocusReverse(profile, before, after);
    return restored ? [restored] : [];
  });
  if(typeof saveSortSettings === 'function' && (JSON.stringify(topics) !== JSON.stringify(settings.topics) || JSON.stringify(profiles) !== JSON.stringify(settings.weatherProfiles))){
    saveSortSettings(Object.assign({}, settings, {topics, weatherProfiles:profiles}));
  }
  if(Object.prototype.hasOwnProperty.call(snapshot, 'remindersAfter')){
    const current = JSON.parse(localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY) || '{}');
    const before = JSON.parse(snapshot.reminders || '{}');
    const after = JSON.parse(snapshot.remindersAfter || '{}');
    const restored = assistantFocusReverse(current, before, after);
    if(current.enabled && JSON.stringify(current.items) !== JSON.stringify(after.items))restored.enabled = true;
    restored.version = 4;
    if(!restored.items)restored.items = {};
    localStorage.setItem(ASSISTANT_FOCUS_REMINDER_KEY, JSON.stringify(restored));
  }
  if(typeof reconcileNativeReminders === 'function')void reconcileNativeReminders();
  if(typeof reconcileNativeQuiet === 'function')void reconcileNativeQuiet();
  if(typeof refreshOpenViews === 'function')refreshOpenViews();
  else if(typeof render === 'function')render();
  return {ok:true};
}

function assistantFocusCommitBulkAction(session, index){
  const actions = session && session.itemActions || [];
  const action = actions[index];
  if(!action || !action.ready || !action.bulkAction)return {ok:false, error:'Nothing is waiting to confirm.'};
  const data = typeof load === 'function' ? load() : [];
  const beforeData = assistantFocusClone(data);
  const kind = action.kind;
  const targets = Array.isArray(action.targets) ? action.targets : [];
  if(!targets.length)return {ok:false, error:'No selected items can take that action.'};
  const affected = [];
  if(kind === 'delete'){
    const dropIds = new Set(targets.map(t => t.hid));
    const removed = [];
    for(let i = data.length - 1; i >= 0; i--){
      const h = data[i];
      if(!h || !dropIds.has(h.hid))continue;
      if(typeof habitTimer !== 'undefined' && habitTimer && data[habitTimer.idx]?.hid === h.hid){
        if(typeof clearHabitTimerSilent === 'function')clearHabitTimerSilent();
      }
      if(h.type === 'task' && typeof cancelPush === 'function' && typeof reminderSignature === 'function'){
        cancelPush(reminderSignature(h));
      }
      removed.push({index:i, item:assistantFocusClone(h)});
      data.splice(i, 1);
    }
    if(!removed.length)return {ok:false, error:'Those items are already gone.'};
    const next = typeof normalize === 'function' ? normalize(data) : data;
    if(typeof save !== 'function' || !save(next))return {ok:false, error:'could not save'};
    session.targetIds = (session.targetIds || []).filter(hid => !dropIds.has(hid));
    actions.splice(index, 1);
    if(typeof showActionToast === 'function'){
      showActionToast(`Deleted ${removed.length} item${removed.length === 1 ? '' : 's'}`, {
        type:'bulk-action-undo', undoLabel:'undo', snapshot:{kind:'delete', removed}
      });
    }
    if(typeof refreshOpenViews === 'function')refreshOpenViews();
    else if(typeof render === 'function')render();
    return {ok:true, bulk:true, action:'delete', count:removed.length};
  }
  const undoItems = [];
  for(const target of targets){
    const idx = data.findIndex(item => item && item.hid === target.hid);
    if(idx < 0)continue;
    const item = data[idx];
    const before = assistantFocusClone(item);
    let logs = typeof normalizeLogs === 'function' ? normalizeLogs(item.logs) : (Array.isArray(item.logs) ? item.logs.slice() : []);
    if(kind === 'log' && target.pendingComplete){
      const p = target.pendingComplete;
      const entryTs = Number.isFinite(p.at) ? p.at : Date.now();
      const entry = {ts:entryTs};
      if(Number.isFinite(p.minutes) && p.minutes > 0)entry.minutes = p.minutes;
      if(p.value != null && Number.isFinite(Number(p.value)))entry.value = Number(p.value);
      if(p.note)entry.note = String(p.note);
      const entryKey = typeof dateKey === 'function' ? dateKey(entryTs) : '';
      // Consume matching same-day plan if present, just like quickLog/assistantCommitComplete.
      const planPos = logs.findIndex(l => typeof isPlanLog === 'function' && isPlanLog(l) && typeof dateKey === 'function' && dateKey(logTime(l)) === entryKey);
      if(planPos >= 0)logs.splice(planPos, 1);
      logs.push(entry);
      item.logs = typeof normalizeLogs === 'function' ? normalizeLogs(logs) : logs;
      if(typeof latestActualLog === 'function')item.lastLog = latestActualLog(item.logs);
      item.snoozedUntil = null;
      if(typeof clearSnoozedDateForDay === 'function')clearSnoozedDateForDay(item, entryTs);
      affected.push(item.hid);
    }else if(kind === 'undo' && target.pendingComplete){
      const p = target.pendingComplete;
      const dayKey = p.date || (typeof dateKey === 'function' ? dateKey(p.at || Date.now()) : '');
      let pos = -1;
      for(let i = logs.length - 1; i >= 0; i--){
        const l = logs[i];
        if(typeof isPlanLog === 'function' && isPlanLog(l))continue;
        if(typeof dateKey === 'function' && dateKey(logTime(l)) === dayKey){pos = i; break;}
      }
      if(pos < 0)continue;
      logs.splice(pos, 1);
      item.logs = typeof normalizeLogs === 'function' ? normalizeLogs(logs) : logs;
      if(typeof latestActualLog === 'function')item.lastLog = latestActualLog(item.logs);
      affected.push(item.hid);
    }else if((kind === 'plan' || kind === 'unplan') && target.pendingPlan){
      const p = target.pendingPlan;
      const planDayKey = p.key || p.date || '';
      if(!planDayKey)continue;
      if(kind === 'unplan'){
        const beforeLen = logs.length;
        logs = logs.filter(l => !(typeof isPlanLog === 'function' && isPlanLog(l) && typeof dateKey === 'function' && dateKey(logTime(l)) === planDayKey));
        if(logs.length === beforeLen)continue;
      }else{
        const base = new Date(`${planDayKey}T12:00:00`);
        if(Number.isNaN(base.getTime()))continue;
        const minute = p.timeMin == null ? 12 * 60 : Number(p.timeMin);
        const ts = new Date(base.getFullYear(), base.getMonth(), base.getDate(), Math.floor(minute / 60), minute % 60, 0, 0).getTime();
        logs = logs.filter(l => !(typeof isPlanLog === 'function' && isPlanLog(l) && typeof dateKey === 'function' && dateKey(logTime(l)) === planDayKey));
        const planEntry = typeof makePlanLog === 'function'
          ? makePlanLog(ts, {timed:p.timeMin != null, locationId:p.locationId || undefined})
          : {ts, plan:true, ...(p.timeMin != null ? {timed:true} : {}), ...(p.locationId ? {locationId:p.locationId} : {})};
        logs.push(planEntry);
      }
      item.logs = typeof normalizeLogs === 'function' ? normalizeLogs(logs) : logs;
      affected.push(item.hid);
    }
    if(JSON.stringify(before) !== JSON.stringify(item)){
      undoItems.push({hid:item.hid, before, after:null});
    }
  }
  if(!undoItems.length)return {ok:false, error:'Nothing changed on those items.'};
  const next = typeof normalize === 'function' ? normalize(data) : data;
  if(typeof save !== 'function' || !save(next))return {ok:false, error:'could not save'};
  for(const u of undoItems){
    const saved = next.find(item => item && item.hid === u.hid);
    if(saved)u.after = assistantFocusClone(saved);
  }
  actions.splice(index, 1);
  const actName = kind === 'unplan' ? 'remove' : (kind === 'undo' ? 'undo_today' : kind);
  const toastText = actName === 'remove' ? `Removed plans for ${undoItems.length} item${undoItems.length === 1 ? '' : 's'}`
    : actName === 'undo_today' ? `Marked ${undoItems.length} item${undoItems.length === 1 ? '' : 's'} not done`
    : actName === 'log' ? `Logged ${undoItems.length} item${undoItems.length === 1 ? '' : 's'}`
    : `Planned ${undoItems.length} item${undoItems.length === 1 ? '' : 's'}`;
  if(typeof showActionToast === 'function'){
    showActionToast(toastText, {
      type:'bulk-action-undo', undoLabel:'undo', snapshot:{kind:'mutate', items:undoItems}
    });
  }
  if(typeof refreshOpenViews === 'function')refreshOpenViews();
  else if(typeof render === 'function')render();
  return {ok:true, bulk:true, action:actName, count:undoItems.length};
}

function assistantFocusUndoBulkAction(snapshot){
  if(!snapshot)return {ok:false};
  const data = typeof load === 'function' ? load() : [];
  if(snapshot.kind === 'delete'){
    const existingIds = new Set(data.map(h => h && h.hid));
    const ordered = (snapshot.removed || []).slice().sort((a, b) => a.index - b.index);
    const restoredHids = [];
    for(const entry of ordered){
      if(!entry || !entry.item || existingIds.has(entry.item.hid))continue;
      const pos = Math.min(Math.max(0, entry.index), data.length);
      data.splice(pos, 0, assistantFocusClone(entry.item));
      existingIds.add(entry.item.hid);
      restoredHids.push(entry.item.hid);
    }
    if(!restoredHids.length)return {ok:false, error:'Nothing to restore.'};
    const next = typeof normalize === 'function' ? normalize(data) : data;
    if(typeof save !== 'function' || !save(next))return {ok:false, error:'could not undo'};
    if(typeof refreshOpenViews === 'function')refreshOpenViews();
    else if(typeof render === 'function')render();
    return {ok:true, restoredHids};
  }
  let touched = false;
  for(const entry of snapshot.items || []){
    const idx = data.findIndex(item => item && item.hid === entry.hid);
    if(idx < 0)continue;
    const restored = assistantFocusReverse(data[idx], entry.before, entry.after);
    if(JSON.stringify(restored) !== JSON.stringify(data[idx])){
      data[idx] = restored;
      touched = true;
    }
  }
  if(!touched)return {ok:false, error:'Nothing to undo — kept newer edits.'};
  const next = typeof normalize === 'function' ? normalize(data) : data;
  if(typeof save !== 'function' || !save(next))return {ok:false, error:'could not undo'};
  if(typeof refreshOpenViews === 'function')refreshOpenViews();
  else if(typeof render === 'function')render();
  return {ok:true};
}

async function assistantFocusCommitNow(session, fingerprint){
  let record = assistantFocusMaterialize(session, assistantFocusLive(session));
  let preflight = assistantFocusPreflight(session, record);
  if(!preflight.ok)return preflight;
  const reminderStaged = assistantFocusReminderPatch(session);
  if(Object.keys(reminderStaged.patch).length || reminderStaged.reset){
    const permission = await assistantFocusReminderPermission(reminderStaged);
    if(!permission.ok)return permission;
  }
  // Permission dialogs yield to other edits. Re-read and validate before writing.
  if(!assistantFocusAlive(session))return {ok:false, error:'This editor is no longer open.'};
  if(assistantFocusFingerprint(session) !== fingerprint || !assistantFocusCanSave(session))return {ok:false, error:'The draft changed while checking reminders. Review it before saving.'};
  record = assistantFocusMaterialize(session, assistantFocusLive(session));
  preflight = assistantFocusPreflight(session, record);
  if(!preflight.ok)return preflight;
  const settings = assistantFocusSettings();
  const snapshot = {
    created:session.operation === 'create',
    createdHid:record.hid,
    item:session.operation === 'edit' ? assistantFocusClone(assistantFocusLive(session)) : null,
    itemKey:true,
    topicsBefore:assistantFocusClone(settings.topics || []),
    profilesBefore:assistantFocusClone(settings.weatherProfiles || []),
    createdTopics:session.dependencies.topics.slice(),
    settings:{topics:assistantFocusClone(settings.topics || []), weatherProfiles:assistantFocusClone(settings.weatherProfiles || [])},
    reminders:localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY)
  };
  try{
    let nextSettings = Object.assign({}, settings);
    if(session.dependencies.topics.length){
      nextSettings.topics = typeof normalizeTopics === 'function'
        ? normalizeTopics((settings.topics || []).concat(session.dependencies.topics))
        : (settings.topics || []).concat(session.dependencies.topics);
    }
    const profile = session.dependencies.weatherProfile;
    if(profile){
      const profiles = typeof normalizeWeatherProfiles === 'function'
        ? normalizeWeatherProfiles(settings.weatherProfiles)
        : (settings.weatherProfiles || []).slice();
      if(profile.mode === 'edit'){
        const index = profiles.findIndex(item => item && item.id === profile.id);
        if(index >= 0)profiles[index] = {id:profile.id, name:profile.name, rules:profile.rules};
      }else profiles.push({id:profile.id, name:profile.name, rules:profile.rules});
      nextSettings.weatherProfiles = typeof normalizeWeatherProfiles === 'function' ? normalizeWeatherProfiles(profiles) : profiles;
      record.weatherProfileMode = 'profile';
      record.weatherProfileId = profile.id;
    }
    snapshot.profilesAfter = assistantFocusClone(nextSettings.weatherProfiles || []);
    if((session.dependencies.topics.length || profile) && typeof saveSortSettings === 'function'){
      saveSortSettings(nextSettings);
    }
    const data = typeof load === 'function' ? load() : [];
    let index = session.operation === 'edit' ? data.findIndex(item => item && item.hid === session.targetId) : -1;
    if(session.operation === 'edit' && index < 0)throw new Error('that item is gone');
    let merged;
    if(index >= 0){
      const prev = data[index];
      merged = Object.assign({}, prev, record, {
        hid:prev.hid,
        logs:prev.logs,
        lastLog:prev.lastLog,
        createdAt:prev.createdAt,
        sample:prev.sample,
        externalId:prev.externalId,
        source:prev.source,
        importedAt:prev.importedAt
      });
      if(prev.source === 'ics' || prev.source === 'device'){
        merged.calendarSubject = prev.calendarSubject;
        merged.calendarStart = prev.calendarStart;
        merged.calendarEnd = prev.calendarEnd;
        merged.calendarSeriesId = prev.calendarSeriesId;
        merged.calendarId = prev.calendarId;
      }
      data[index] = merged;
    }else{
      merged = record;
      data.push(merged);
      index = data.length - 1;
    }
    const normalized = typeof normalize === 'function' ? normalize(data) : data;
    if(typeof save !== 'function' || !save(normalized))throw new Error('could not save');
    const saved = normalized.find(item => item && item.hid === merged.hid) || normalized[index];
    snapshot.itemAfter = assistantFocusClone(saved);
    if(Object.keys(reminderStaged.patch).length || reminderStaged.reset){
      assistantFocusWriteReminders(session, saved.hid);
      snapshot.remindersAfter = localStorage.getItem(ASSISTANT_FOCUS_REMINDER_KEY);
      if(typeof reconcileNativeRemindersNow === 'function')await reconcileNativeRemindersNow();
      else if(typeof reconcileNativeReminders === 'function')await reconcileNativeReminders();
      if(Object.hasOwn(reminderStaged.patch,'dnd')&&typeof reconcileNativeQuiet==='function')await reconcileNativeQuiet();
    }else if(session.operation === 'create' && typeof nativeApplyNewItemReminders === 'function')void nativeApplyNewItemReminders([saved]);
    if(session.operation === 'edit')session.source = assistantFocusClone(saved);
    session.savedFingerprint = fingerprint;
    session.savedResult = {ok:true, hid:saved.hid, name:saved.name, index:normalized.indexOf(saved)};
    session.targetId = saved.hid;
    if(typeof showActionToast === 'function'){
      showActionToast(`${session.operation === 'create' ? 'Added' : 'Updated'} ${saved.name}`, {
        type:'focus-edit', undoLabel:'undo', snapshot
      });
    }
    if(typeof refreshOpenViews === 'function')refreshOpenViews();
    else if(typeof render === 'function')render();
    return session.savedResult;
  }catch(error){
    if(snapshot.itemAfter)assistantFocusUndo(snapshot);
    else assistantFocusRestore(snapshot);
    return {ok:false, error:error && error.message || 'could not save'};
  }
}
