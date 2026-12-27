let _stuckHeadersRaf = false;
let _overviewSyncedWeekRef = null;
function updateStuckSectionHeaders(){
  _stuckHeadersRaf = false;
  const headers=$('list').getElementsByClassName('section-header');
  if(!headers.length)return;
  // Native sticky headers can occupy the same top coordinate while the next
  // day replaces the previous one. Only the later, visibly painted header is
  // the active stuck header; marking both makes hit targeting ambiguous.
  const paneTop=document.body.dataset.paneCount==='1' ? 0 : $('list').closest('.pane-list').getBoundingClientRect().top;
  // All day headings share the same safe-area inset. Read it once, then
  // stop at the last heading pinned to that edge.
  const edge=paneTop+(parseFloat(getComputedStyle(headers[0]).top) || 0)+1;
  let active=null;
  for(let i=headers.length-1;i>=0;i--){
    if(headers[i].getBoundingClientRect().top<=edge){active=headers[i];break;}
  }
  for(const header of headers)header.classList.toggle('stuck',header===active);
}
document.addEventListener('scroll',e=>{
  if(e.target !== document && e.target !== document.scrollingElement && !e.target?.classList?.contains?.('pane-list'))return;
  if(_stuckHeadersRaf)return;
  _stuckHeadersRaf = true;
  requestAnimationFrame(updateStuckSectionHeaders);
},{passive:true,capture:true});

function appendSectionHeader(list,label,dayContext = null,todayHids = null,data = null){
  if(!list || !label)return;
  const header = document.createElement('div');
  header.className = 'section-header';
  header.dataset.label = label;
  const labelEl = document.createElement('span');
  labelEl.className = 'section-header-label';
  labelEl.textContent = label;
  header.appendChild(labelEl);
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  if(dayContext && dayContext.dayBase != null){
    if(!minimal){
      setupDayCapacityHeader(header,dayContext.dayBase,true);
      attachFreeTimeIndicator(header,dayContext);
    }
    attachWeatherIndicator(header,dayContext);
  }else if(!minimal && label === 'today'){
    setupDayCapacityHeader(header,dayStart(Date.now()),false);
  }
  // The missed pill also renders in minimal mode; minimal only trims the
  // capacity/free chrome and per-card pills. Tomorrow shows unplaced work so
  // users checking ahead can see if anything due tomorrow failed to fit.
  if(label === 'today' && todayHids){
    attachDroppedIndicator(header,list,todayHids,data);
  }else if(dayContext && !dayContext.isToday && dayContext.dayBase != null && !minimal){
    attachFutureUnplacedIndicator(header,dayContext,data);
  }
  list.appendChild(header);
  // Fit the live list only after all cards have been inserted. Measuring
  // between sections would force a separate layout for each day.
  if(list !== $('list'))fitDayHeaderChips(header);
}

// RENDER: a five-pixel status dot is the only persistent optimizer chrome.
// It remains tappable/keyboard-accessible so touch users can ask what the dot
// means, while ordinary viewing stays silent.
function attachPlannerStatusIndicator(header){
  if(!header || typeof homePlannerRuntimeState !== 'function')return;
  const state = homePlannerRuntimeState();
  if(!state || state.state === 'hidden')return;
  const host = dayHeaderContextHost(header);
  if(!host || host.querySelector('.planner-state-indicator'))return;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'planner-state-indicator';
  if(typeof applyHomePlannerStatusIndicator === 'function'){
    applyHomePlannerStatusIndicator(button,state);
  }
  button.addEventListener('click',event=>{
    event.preventDefault();
    event.stopPropagation();
    const live = typeof homePlannerRuntimeState === 'function'
      ? homePlannerRuntimeState() : state;
    if(typeof applyHomePlannerStatusIndicator === 'function'){
      applyHomePlannerStatusIndicator(button,live);
    }
    if(typeof showToast === 'function')showToast(live.detail);
  });
  host.appendChild(button);
}

function dayHeaderContextHost(header){
  if(!header)return null;
  let host=header.querySelector('.day-header-context');
  if(host)return host;
  host=document.createElement('div');
  host.className='day-header-context';
  header.classList.add('has-context');
  header.appendChild(host);
  return host;
}

// Day-header chips (free / weather / missed) are unsqueezable single-line
// buttons. When their natural widths don't fit next to the label, degrade the
// weather cue stepwise (drop temp range → emoji only) while keeping the row
// intact. A deliberate second row, and then wrapping that row, are last-resort
// fallbacks. This keeps the day label whole without routinely making headers
// taller.
//
// One measurement at construction time is not enough: icon/text fonts finish
// loading after the first paint (Tabler cue glyphs come from a CDN stylesheet),
// chips can be attached or re-rendered late, and panes resize or become
// visible later. So the label and every context button are observed — any box
// change re-runs the fit. Each refit re-derives the layout from scratch, so
// applying it changes sizes once and the observer settles instead of looping.
const _headerFitTargets = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(entries=>{
    let dirty = false;
    for(const entry of entries){
      if(!entry.target.isConnected){ _headerFitTargets.unobserve(entry.target); continue; }
      dirty = true;
    }
    if(dirty)refitDayHeaderChips();
  })
  : null;

function fitDayHeaderChips(header){
  if(!header || !header.isConnected)return;
  const label = header.querySelector('.section-header-label');
  const button = header.querySelector('.weather-day-button');
  const host = header.querySelector('.day-header-context');
  if(!label || !host)return;
  if(_headerFitTargets){
    _headerFitTargets.observe(label);
    host.querySelectorAll('button:not(.planner-state-indicator)').forEach(chip=>_headerFitTargets.observe(chip));
  }
  header.classList.remove('context-below','context-wrapped');
  if(button)button.classList.remove('cue-slim','cue-emoji');

  const css = getComputedStyle(header);
  const gap = Number.parseFloat(css.columnGap || css.gap) || 0;
  const availableWidth = header.clientWidth
    - (Number.parseFloat(css.paddingLeft) || 0)
    - (Number.parseFloat(css.paddingRight) || 0);
  const chips = [...host.querySelectorAll(':scope > button:not(.planner-state-indicator)')];
  const hostCss = getComputedStyle(host);
  const chipGap = Number.parseFloat(hostCss.columnGap || hostCss.gap) || 0;
  const contextWidth = ()=>chips.reduce((sum,chip)=>sum + chip.getBoundingClientRect().width,0)
    + Math.max(0,chips.length - 1) * chipGap;
  const cue = button?.querySelector('.weather-day-cue');
  const cueIsClipped = ()=>Boolean(cue) && cue.scrollWidth > cue.clientWidth + 1;
  const labelIsClipped = ()=>label.scrollWidth > label.clientWidth + 1;
  const inlineFits = ()=>label.scrollWidth + contextWidth() + gap <= availableWidth + 1
    && !cueIsClipped() && !labelIsClipped();
  if(!button && inlineFits())return;
  let level = 0;
  while(button){
    button.classList.toggle('cue-slim', level >= 1);
    button.classList.toggle('cue-emoji', level >= 2);
    if(inlineFits())return;
    if(level >= 2)break;
    level += 1;
  }

  // The label plus emoji-only context genuinely cannot fit on one line. Give
  // the chips their own row and restore as much forecast detail as it can hold.
  header.classList.add('context-below');
  if(button)button.classList.remove('cue-slim','cue-emoji');
  level = 0;
  while(button){
    const rowClipped = contextWidth() > host.clientWidth + 1 || cueIsClipped();
    if(!rowClipped)break;
    level += 1;
    button.classList.toggle('cue-slim', level >= 1);
    button.classList.toggle('cue-emoji', level >= 2);
    if(level >= 2)break;
  }
  if(contextWidth() > host.clientWidth + 1 || cueIsClipped()){
    header.classList.add('context-wrapped');
  }
}

let _headerFitRaf = false;
function refitDayHeaderChips(){
  if(_headerFitRaf)return;
  _headerFitRaf = true;
  requestAnimationFrame(()=>{
    _headerFitRaf = false;
    document.querySelectorAll('.section-header').forEach(fitDayHeaderChips);
  });
}
// Keyboard animation changes height only. Re-fitting every chip forces
// repeated style and layout passes across the agenda behind the editor.
let headerFitWidth = window.innerWidth;
window.addEventListener('resize',()=>{
  if(headerFitWidth === window.innerWidth)return;
  headerFitWidth = window.innerWidth;
  refitDayHeaderChips();
},{passive:true});
// Web fonts (Tabler icons, system text swaps) often land after the headers
// have already been fitted; refit when the loading set drains or a late swap
// changes glyph widths.
if(typeof document !== 'undefined' && document.fonts){
  document.fonts.ready.then(refitDayHeaderChips);
  if(typeof document.fonts.addEventListener === 'function'){
    document.fonts.addEventListener('loadingdone',refitDayHeaderChips);
  }
}

const _dayHeaderWeatherContexts = new WeakMap();
const _dayHeaderWeatherCues = new WeakMap();

function attachWeatherIndicator(header,day){
  if(!header || !day || day.dayBase == null || typeof weatherDayCueHtml!=='function')return;
  _dayHeaderWeatherContexts.set(header,day);
  const cue=weatherDayCueHtml(day.dayBase,day,sortSettings,{
    homeHeader:true,
    data:sortSettings?.minimalMode ? load() : null
  });
  if(cue===(_dayHeaderWeatherCues.get(header) || ''))return;
  _dayHeaderWeatherCues.set(header,cue);
  let button=header.querySelector('.weather-day-button');
  if(!cue){
    const host=button?.parentElement;
    button?.remove();
    if(host && !host.childElementCount){
      host.remove();
      header.classList.remove('has-context','context-below','context-wrapped');
    }
    return;
  }
  if(!button){
    button=document.createElement('button');
    button.type='button';
    bindDayHeaderPill(button,()=>showWeatherContextPage(day.dayBase,day));
    const host=dayHeaderContextHost(header);
    host.insertBefore(button,host.querySelector('.dropped-pill,.unplaced-pill,.planner-state-indicator'));
  }
  button.className='weather-day-button';
  button.innerHTML=cue;
  const tone=button.querySelector('.weather-day-cue')?.dataset.weatherTone;
  if(tone)button.classList.add(`weather-tone-${tone}`);
  const accessible=button.querySelector('.weather-day-cue')?.getAttribute('title') || 'weather context';
  button.setAttribute('aria-label',accessible);
}

function syncHomeDayHeaderWeather(){
  document.querySelectorAll('#list > .section-header').forEach(header=>{
    const day=_dayHeaderWeatherContexts.get(header);
    if(!day)return;
    const previous=_dayHeaderWeatherCues.get(header);
    attachWeatherIndicator(header,day);
    if(_dayHeaderWeatherCues.get(header)!==previous)fitDayHeaderChips(header);
  });
}

function missedPlannerFingerprint(data,settings){
  const habits = (data || []).map(h=>[
    h.hid,h.type,h.target,h.repeatMode,h.lastLog,h.createdAt,h.snoozedUntil,h.snoozedDates,h.dueDate,h.eventTime,h.planByDate,
    h.durationMinutes,h.breakable,h.minChunkMinutes,h.priority,
    habitEarlyWindowDays(h),habitDelayAllowanceDays(h),
    h.allowedTimeStart,h.allowedTimeEnd,h.allowedTimeStartAnchor,h.allowedTimeEndAnchor,
    h.allowedTimeFixedStart,
    h.allowedTimeStartOffsetMin,h.allowedTimeEndOffsetMin,
    h.allowedWeekdays,h.allowedMonthDays,h.allowedOrdinalWeekdays,h.preferredOrdinalWeekdays,h.locationIds,h.locationTypes,h.anywhereAllowed,h.logs,
    h.scheduleLinks,h.scheduleOptions,h.weatherProfileMode,h.weatherProfileId,h.weatherLocationId
  ]);
  const plannerSettings = {
    blockedTimes:settings?.blockedTimes,
    calendarIgnores:settings?.calendarIgnores,
    blockedTimeOverrides:settings?.blockedTimeOverrides,
    cancelledBlocks:settings?.cancelledBlocks,
    availabilityOverrides:settings?.availabilityOverrides,
    locations:settings?.locations,
    travel:settings?.travel,
    defaultTravelMode:settings?.defaultTravelMode
  };
  const source = JSON.stringify([habits,plannerSettings]);
  let hash = 2166136261;
  for(let i = 0;i < source.length;i += 1){
    hash ^= source.charCodeAt(i);
    hash = Math.imul(hash,16777619);
  }
  return `m3-${(hash >>> 0).toString(36)}`;
}

// Planner-backed fallback for a user who first opens after an allowed window
// has closed. It reconstructs the Fast planner from the day's first open
// minute, then keeps its dated week expectations so skipped app-days remain
// auditable. This deliberately records committed rows, not the whole overdue
// candidate pool.
function plannerDayExpectation(data,day,rendered = false){
  const rows = (day.timeline || []).filter(row=>
    (row.kind === 'fill' || row.kind === 'scheduled') && row.i != null && data[row.i]);
  return {
    hids:[...new Set(rows.map(row=>data[row.i].hid).filter(Boolean))],
    renderedHids:rendered ? [...new Set(rows.map(row=>data[row.i].hid).filter(Boolean))] : [],
    occurrences:normalizeSuggestedOccurrences(rows.filter(row=>habitHasMultipleDailyOccurrences(data[row.i]))
      .map(row=>({hid:data[row.i].hid,occurrenceKey:row.occurrenceKey,
        scheduleOptionId:row.scheduleOptionId,start:row.start,end:row.end,dropAt:row.dropAt,rendered})))
  };
}

// One sync week build per planner fingerprint. Home paints several times
// around sheet open/close and background planner responses; the projection
// only changes when planner-relevant data changes, so repeated calls return
// the recorded map instead of re-running the greedy pack (measured at ~1s of
// main-thread freeze per run on a real week — two runs fired during a single
// calendar open). buildWeekAgenda is deterministic for identical inputs.
let _expectationMapMemo = null;
function cloneExpectationEntry(entry){
  return {
    ...entry,
    hids:[...(entry.hids || [])],
    renderedHids:[...(entry.renderedHids || [])],
    occurrences:[...(entry.occurrences || [])].map(row=>({...row}))
  };
}
function peekPlannerExpectationMap(data,settings,numDays = 7,withOccurrences = false){
  const fingerprint = missedPlannerFingerprint(data,settings);
  if(_expectationMapMemo
    && _expectationMapMemo.fingerprint === fingerprint
    && _expectationMapMemo.settings === settings
    && _expectationMapMemo.numDays === numDays
    && _expectationMapMemo.withOccurrences === withOccurrences
    // The fingerprint covers data + settings but not the clock. A map built
    // yesterday projects yesterday's "today"; across midnight it must rebuild
    // even though nothing else changed.
    && _expectationMapMemo.day === todayIso()){
    const cached = _expectationMapMemo.map;
    // Callers stitch entries into their own objects; hand out copies so the
    // shared cache can never be mutated mid-render.
    const copy = {};
    for(const [key,entry] of Object.entries(cached)){
      copy[key] = withOccurrences ? cloneExpectationEntry(entry) : [...entry];
    }
    return copy;
  }
  return null;
}

function computePlannerExpectationMap(data,settings,numDays = 7,withOccurrences = false){
  if(typeof buildWeekAgenda !== 'function')return {};
  const warm = peekPlannerExpectationMap(data,settings,numDays,withOccurrences);
  if(warm)return warm;
  const fingerprint = missedPlannerFingerprint(data,settings);
  // This runs during home paint when the missed-item fingerprint changes.
  // Skip the Fast week-graph search: it can rebuild the horizon dozens of
  // times and freeze scrolling/taps. Hid-per-day expectations only need the
  // ordinary greedy pack.
  const week = buildWeekAgenda(data,settings,numDays,{fullToday:true,fastGraph:false,skipDropAnnotation:true});
  const out = {};
  for(const day of week.days || []){
    const key = day.dayKey || dateKey(day.dayBase);
    const entry = plannerDayExpectation(data,day);
    out[key] = withOccurrences ? entry : entry.hids;
  }
  _expectationMapMemo = {fingerprint,settings,numDays,withOccurrences,day:todayIso(),map:out};
  return out;
}

// Off-main projection. The greedy week build costs ~1s of main-thread time on
// a real week, which froze whatever the user was doing next (opening the
// calendar being the reported case). The planner worker solves the exact same
// buildWeekAgenda call (same opts, identical inputs → identical plan); when it
// lands the result is recorded into the snapshot, the memo is warmed, and home
// repaints so the missed pill reflects the full union. While it is in flight,
// renders paint from the recorded snapshot and the mounted week — what the
// pill already read before this build existed.
let _projectionAsync = null;
let _projectionDeferFailures = 0;
let _projectionChainDepth = 0;
let _projectionWanted = false;         // a render needs a projection: suppress the pill
let _projectionKickTimer = null;       // idle-scheduled worker kick (never during paint)
function projectionMapFromWeek(data,week){
  const out = {};
  for(const day of week.days || []){
    const key = day.dayKey || dateKey(day.dayBase);
    out[key] = plannerDayExpectation(data,day);
  }
  return out;
}
// The kick is deliberately off the paint: a cached render must not post to the
// worker synchronously (cold-paint budget), so the request waits for idle.
function schedulePlannerProjectionKick(data,settings,fingerprint){
  if(_projectionKickTimer)return;
  const run = ()=>{
    _projectionKickTimer = null;
    if(!_projectionWanted)return;
    const live = typeof load === 'function' ? load() : data;
    const liveSettings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : settings);
    ensurePlannerProjectionAsync(live,liveSettings,missedPlannerFingerprint(live,liveSettings),[])
      .catch(()=>{});
  };
  if(typeof requestIdleCallback === 'function'){
    _projectionKickTimer = requestIdleCallback(run,{timeout:400});
  }else{
    _projectionKickTimer = setTimeout(run,120);
  }
}
function ensurePlannerProjectionAsync(data,settings,fingerprint,todayHids){
  if(_projectionAsync && _projectionAsync.fingerprint === fingerprint)return _projectionAsync.promise;
  const chainDepth = _projectionChainDepth;
  const promise = buildWeekAgendaOffMain(data,settings,7,'fast',{greedy:true,nowTs:Date.now()})
    .then(week=>{
      if(_projectionAsync && _projectionAsync.fingerprint === fingerprint)_projectionAsync = null;
      const live = typeof load === 'function' ? load() : data;
      const liveFp = missedPlannerFingerprint(live,settings);
      if(liveFp !== fingerprint){
        // Inputs moved mid-solve (auto chunk-plan writes during boot, a log,
        // an edit). A stale projection must not be recorded over fresh data —
        // re-solve against the new inputs so the pill still converges.
        if(chainDepth < 5){
          _projectionChainDepth = chainDepth + 1;
          ensurePlannerProjectionAsync(live,settings,liveFp,[]).catch(()=>{});
        }
        return null;
      }
      _projectionChainDepth = 0;
      _projectionWanted = false;
      if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(week,live);
      const map = projectionMapFromWeek(live,week);
      // Same override the synchronous path applies: the mounted week's
      // rendered days win over the greedy projection (today merges).
      const now = Date.now();
      const today = dateKey(now);
      const rendered = typeof renderedPlannerExpectationMap === 'function'
        ? renderedPlannerExpectationMap(live,now,true) : {};
      for(const [day,entry] of Object.entries(rendered)){
        if(day === today && map[day]){
          const prior = map[day];
          map[day] = {hids:[...new Set([...prior.hids,...entry.hids])],
            renderedHids:entry.renderedHids,
            occurrences:normalizeSuggestedOccurrences([...prior.occurrences,...entry.occurrences])};
        }else{
          map[day] = entry;
        }
      }
      _expectationMapMemo = {fingerprint,settings,numDays:7,withOccurrences:true,day:todayIso(),map};
      // Record exactly what the synchronous path recorded, then repaint only
      // the missed pill with the render context that is already mounted. A
      // full render() here would re-plan with different opts and destructively
      // rebuild home behind an identical background solve.
      if(typeof recordTodaySuggested === 'function'){
        const tomorrow = dateKey(now + 86400000);
        recordTodaySuggested(live,todayHids || [],now,map[tomorrow]?.hids || [],fingerprint,map);
      }
      repaintDroppedPillAfterProjection();
      return map;
    })
    .catch(err=>{
      if(_projectionAsync && _projectionAsync.fingerprint === fingerprint)_projectionAsync = null;
      _projectionWanted = false;
      // Persistent worker trouble falls back to the historical sync build.
      _projectionDeferFailures += 1;
      // The render that deferred is currently showing no pill at all. Repaint
      // the mounted pill now: while deferrals remain this re-kicks (bounded by
      // _projectionDeferFailures < 3); once exhausted, attachDroppedIndicator
      // takes the historical synchronous branch and the pill comes back.
      repaintDroppedPillAfterProjection();
      throw err;
    });
  _projectionAsync = {fingerprint,promise};
  return promise;
}

// The header/list pair from the last dropped-indicator paint, so the async
// landing can repaint the pill in the mounted render's own context.
let _droppedPillHost = null;
function repaintDroppedPillAfterProjection(){
  const host = _droppedPillHost;
  if(!host || !host.header.isConnected)return;
  host.header.querySelectorAll('.dropped-pill').forEach(el=>el.remove());
  attachDroppedIndicator(host.header,host.list,host.todayHids);
}

// True while an off-main projection is still converging (kicked or waiting
// for idle). The missed pill stays unpainted for those renders: painting the
// interim (rendered-week) answer would flicker wrong counts until the worker
// lands and repaints.
function plannerProjectionPending(){
  return _projectionWanted || Boolean(_projectionAsync);
}

function renderedPlannerExpectationMap(data,now = Date.now(),withOccurrences = false){
  const week = mountedAgendaWeek(now);
  if(!week)return {};
  const out = {};
  for(const day of week.days){
    const key = day.dayKey || dateKey(day.dayBase);
    const entry = plannerDayExpectation(data,{...day,timeline:day.homeDisplayedTimeline || day.timeline},true);
    out[key] = withOccurrences ? entry : entry.hids;
  }
  return out;
}

function buildHidDayLabelMap(data,settings){
  const map = new Map();
  const week = _homeRenderedWeek;
  if(week && Array.isArray(week.days)){
    for(const day of week.days){
      const label = homeWeekDayLabel(day);
      const rows = day.homeDisplayedTimeline || day.timeline || [];
      for(const row of rows){
        if((row.kind === 'fill' || row.kind === 'scheduled') && row.i != null){
          const hid = data[row.i]?.hid;
          if(hid && !map.has(hid)) map.set(hid, `in ${label}`);
        }
      }
    }
  }
  const catLabels = {0:'on today',1:'behind',2:'coming up',3:'snoozed'};
  for(let i = 0; i < data.length; i++){
    const h = data[i];
    if(!h || !h.hid || map.has(h.hid)) continue;
    map.set(h.hid, catLabels[todayCategory(h, settings)] || 'behind');
  }
  return map;
}

// Hids with a placement on a day after today: tomorrow's projection, a later
// day of the rendered home week, or a persisted plan entry in the future.
// Whether that evidence means the occurrence was rescheduled is decided per
// item in isMissedOccurrence — overdue catch-up on a later day stays a miss;
// for daily rhythms a future row is routine recurrence, not a move.
function laterDayPlannedHids(data,projectionHids){
  const set = new Set();
  for(const hid of projectionHids || [])set.add(hid);
  if(_homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)){
    for(let d = 1; d < _homeRenderedWeek.days.length; d += 1){
      const rows = _homeRenderedWeek.days[d].homeDisplayedTimeline || _homeRenderedWeek.days[d].timeline || [];
      for(const row of rows){
        if((row.kind === 'fill' || row.kind === 'scheduled') && row.i != null){
          const hid = data[row.i] && data[row.i].hid;
          if(hid)set.add(hid);
        }
      }
    }
  }
  const todayKey = todayIso();
  for(const h of data){
    if(!h || !h.hid)continue;
    if(plannedLogs(h.logs || []).some(ts => dateKey(ts) > todayKey))set.add(h.hid);
  }
  return set;
}

// Same list as the today-header "N missed" pill. The assistant reads this
// instead of inventing its own overdue sweep.
// The missed list for today. Data-API callers (assistant, day sheets, tests)
// get the historical synchronous projection; the home paint passes
// {defer:true} so a stale projection solves on the planner worker instead of
// freezing the frame for ~1s on a real week.
function collectDroppedItems(data, settings, todayHids, now = Date.now(), opts = {}){
  data = Array.isArray(data) ? data : (typeof load === 'function' ? load() : []);
  settings = settings || sortSettings;
  todayHids = Array.isArray(todayHids) ? todayHids : [];
  let snap = typeof loadTodaySuggested === 'function' ? loadTodaySuggested() : {hids:{},expectations:{}};
  const today = typeof todayIso === 'function' ? todayIso() : (typeof dateKey === 'function' ? dateKey(now) : '');
  if(_droppedDayBaselineDay !== today){
    _droppedDayBaseline = snap.prevProjection || null;
    _droppedDayBaselineDay = today;
  }
  const fingerprint = missedPlannerFingerprint(data, settings);
  const tomorrow = dateKey(now + 86400000);
  const currentExpectation = snap.expectations && snap.expectations[today];
  const tomorrowExpectation = snap.expectations && snap.expectations[tomorrow];
  const needsProjection = !currentExpectation
    || currentExpectation.fingerprint !== fingerprint
    || !tomorrowExpectation
    || tomorrowExpectation.fingerprint !== fingerprint;
  let projectionByDay = {};
  let projectionStillOffMain = false;
  if(needsProjection){
    // A warm memo (previous build or an async landing) satisfies the
    // projection without a rebuild.
    const warm = peekPlannerExpectationMap(data,settings,7,true);
    if(warm){
      projectionByDay = warm;
      _projectionWanted = false;
    }else if(opts.defer && typeof buildWeekAgendaOffMain === 'function' && _projectionDeferFailures < 3){
      // The greedy build costs ~1s on the main thread — enough to freeze
      // whatever the user taps next. Solve it on the planner worker instead,
      // kicked at idle so the paint itself posts nothing. This pass paints
      // from the recorded snapshot plus the mounted week (the merge below
      // fills projectionByDay with rendered data); the landing records the
      // union and repaints the missed pill in this render's own context.
      _projectionWanted = true;
      schedulePlannerProjectionKick(data,settings,fingerprint);
      projectionStillOffMain = true;
    }else{
      projectionByDay = computePlannerExpectationMap(data,settings,7,true);
      _projectionWanted = false;
    }
  }else{
    _projectionWanted = false;
  }
  const renderedProjection = renderedPlannerExpectationMap(data, now, true);
  for(const [day,entry] of Object.entries(renderedProjection)){
    if(day === today && projectionByDay[day]){
      const prior = projectionByDay[day];
      projectionByDay[day] = {hids:[...new Set([...prior.hids,...entry.hids])],
        renderedHids:entry.renderedHids,
        occurrences:normalizeSuggestedOccurrences([...prior.occurrences,...entry.occurrences])};
    }else{
      projectionByDay[day] = entry;
    }
  }
  const hasProjectionUpdate = Object.keys(projectionByDay).length > 0;
  const projectionHids = hasProjectionUpdate ? projectionByDay[tomorrow]?.hids || [] : null;
  if(typeof recordTodaySuggested === 'function'){
    snap = recordTodaySuggested(
      data, todayHids, now,
      // While the projection is still solving off-main, record nothing
      // projection-shaped: stamping the rendered-only merge with the current
      // fingerprint would mark needsProjection done, block every retry, and a
      // failing worker could then leave the pill hidden until the data moved.
      projectionStillOffMain ? null : projectionHids, fingerprint,
      projectionStillOffMain ? null : (hasProjectionUpdate ? projectionByDay : null)
    );
  }

  return collectMissedFromSnapshot(data,todayHids,snap,renderedProjection,now);
}

let _slippedSheetDayLabel = 'today';
let _slippedSheetDayBase = null;
let _slippedTodayHids = [];


function collectSlippedDropped(now = Date.now()){
  return typeof collectDroppedItems === 'function'
    ? collectDroppedItems(load(), sortSettings, _slippedTodayHids, now)
    : [];
}

function mountedAgendaWeek(now = Date.now()){
  const week = _homeRenderedWeek || (_homeClassicAgendaDay ? {days:[_homeClassicAgendaDay]} : null);
  if(!week || !Array.isArray(week.days) || !week.days.length)return null;
  if(dayStart(week.days[0].dayBase) !== dayStart(now))return null;
  return week;
}

function unplacedLinkReason(week, hid, dayBase){
  for(const day of week && week.days || []){
    if(day.dayBase !== dayBase)continue;
    const hit = (day.linkOmissions || []).find(item=>item && item.subjectHid === hid && item.reason);
    if(hit)return hit.reason;
  }
  return '';
}

// Reconcile today's displayed occurrences and Missed against the saved
// rhythm. Tomorrow's row can never discharge today's obligation.
function collectUnplacedAgendaItems(data, settings, missedRows, now = Date.now()){
  data = Array.isArray(data) ? data : load();
  settings = settings || sortSettings || {};
  const week = mountedAgendaWeek(now);
  if(!week)return [];
  const todayBase = dayStart(now);
  const day = week.days[0];
  const accounted = new Map();
  const currentHids = new Set(data.map(h=>h?.hid));
  const record = (hid,row)=>{
    if(!accounted.has(hid))accounted.set(hid,[]);
    accounted.get(hid).push(row);
  };
  for(const row of day.homeDisplayedTimeline || day.timeline || []){
    if(row.kind !== 'fill' && row.kind !== 'scheduled')continue;
    // Unsaved legacy records may receive fresh IDs on load.
    const hid = row.hid || row.h?.hid;
    record(currentHids.has(hid) ? hid : data[row.i]?.hid,row);
  }
  for(const row of missedRows || [])record(row.hid,row);
  const items = [];
  for(let i = 0;i < data.length;i += 1){
    const h = data[i];
    if(!h || !h.hid)continue;
    const missing = unaccountedAgendaSessions(h,todayBase,accounted.get(h.hid) || []);
    if(!missing.length || !agendaDayObligation(h,settings,todayBase,now).due)continue;
    for(const session of missing){
      const subject = session.subject || h;
      const reason = unplacedLinkReason(week,h.hid,todayBase)
        || agendaUnplacedWindowReason(subject,todayBase,now,settings);
      const window = session.scheduleOptionId ? timeWindowSummary(subject) : '';
      items.push({
        hid:h.hid,name:h.name,emoji:h.emoji,idx:i,first:now,
        expectedDay:dateKey(now),priority:effectivePriority(h),
        occurrenceKey:session.occurrenceKey,scheduleOptionId:session.scheduleOptionId,scheduledDay:dateKey(now),
        reason:reason || window || (session.count>1 ? session.count+' sessions not placed' : 'No room on the agenda'),
        unplaced:true
      });
    }
  }
  items.sort((a,b)=>(a.priority - b.priority) || String(a.name || '').localeCompare(String(b.name || '')));
  return items;
}

// Reconcile a future mounted agenda day (e.g. tomorrow) against items due or
// planned on that day, skipping one-off/sparse work already placed earlier.
function collectUnplacedAgendaItemsForDay(data, settings, dayBase, now = Date.now()){
  data = Array.isArray(data) ? data : load();
  settings = settings || sortSettings || {};
  const todayBase = dayStart(now);
  const targetBase = dayStart(dayBase);
  if(targetBase <= todayBase)return collectUnplacedAgendaItems(data, settings, [], now);
  const week = mountedAgendaWeek(now);
  if(!week)return [];
  const day = week.days.find(d=>dayStart(d.dayBase) === targetBase);
  if(!day)return [];
  const currentHids = new Set(data.map(h=>h?.hid));
  const rowHid = row=>{
    const hid = row.hid || row.h?.hid;
    return currentHids.has(hid) ? hid : data[row.i]?.hid;
  };
  const accounted = new Map();
  for(const row of day.homeDisplayedTimeline || day.timeline || []){
    if(row.kind !== 'fill' && row.kind !== 'scheduled')continue;
    const hid = rowHid(row);
    if(!hid)continue;
    if(!accounted.has(hid))accounted.set(hid,[]);
    accounted.get(hid).push(row);
  }
  const priorPlacedHids = new Set();
  const laterPlacementLabelByHid = new Map();
  for(const other of week.days){
    const otherBase = dayStart(other.dayBase);
    if(otherBase === targetBase)continue;
    for(const row of other.homeDisplayedTimeline || other.timeline || []){
      if(row.kind !== 'fill' && row.kind !== 'scheduled')continue;
      const hid = rowHid(row);
      if(!hid)continue;
      if(otherBase < targetBase){
        priorPlacedHids.add(hid);
      }else if(!laterPlacementLabelByHid.has(hid)){
        const label = new Date(otherBase).toLocaleDateString(undefined,{weekday:'short'});
        laterPlacementLabelByHid.set(hid,label);
      }
    }
  }
  const items = [];
  for(let i = 0;i < data.length;i += 1){
    const h = data[i];
    if(!h || !h.hid)continue;
    const missing = unaccountedAgendaSessions(h,targetBase,accounted.get(h.hid) || []);
    if(!missing.length || !agendaDayObligation(h,settings,targetBase,now).due)continue;
    const plannedTarget = hasPlannedForDay(h,targetBase);
    const daily = h.type !== 'task' && rhythmFillsEveryEligibleDay(h);
    if(!plannedTarget && !daily && priorPlacedHids.has(h.hid))continue;
    if(!plannedTarget && !daily && h.type !== 'task' && h.lastLog == null
      && habitPlanByDate(h) == null && laterPlacementLabelByHid.has(h.hid))continue;
    for(const session of missing){
      const subject = session.subject || h;
      const laterLabel = laterPlacementLabelByHid.get(h.hid) || '';
      const reason = unplacedLinkReason(week,h.hid,targetBase)
        || agendaUnplacedWindowReason(subject,targetBase,targetBase,settings)
        || (laterLabel ? `Placed ${laterLabel}` : '');
      const window = session.scheduleOptionId ? timeWindowSummary(subject) : '';
      items.push({
        hid:h.hid,name:h.name,emoji:h.emoji,idx:i,first:targetBase,
        expectedDay:dateKey(targetBase),priority:effectivePriority(h),
        occurrenceKey:session.occurrenceKey,scheduleOptionId:session.scheduleOptionId,scheduledDay:dateKey(targetBase),
        reason:reason || window || (session.count>1 ? session.count+' sessions not placed' : 'No room on the agenda'),
        unplaced:true,future:true
      });
    }
  }
  items.sort((a,b)=>(a.priority - b.priority) || String(a.name || '').localeCompare(String(b.name || '')));
  return items;
}

function attachFutureUnplacedIndicator(header,dayContext,data){
  if(!header || !dayContext || dayContext.dayBase == null)return;
  data ??= load();
  const unplaced = collectUnplacedAgendaItemsForDay(data,sortSettings,dayContext.dayBase);
  if(!unplaced.length)return;
  header.classList.add('has-dropped');
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'unplaced-pill';
  pill.dataset.kind = 'unplaced';
  pill.innerHTML = `<i class="ti ti-calendar-off" aria-hidden="true"></i>${unplaced.length} not placed`;
  const dayLabel = header.dataset.label || 'tomorrow';
  pill.setAttribute('aria-label',`${unplaced.length} not placed on ${dayLabel}`);
  bindDayHeaderPill(pill,()=>openSlippedSheet(null,dayLabel,dayContext.dayBase));
  dayHeaderContextHost(header)?.appendChild(pill);
}

function attachDroppedIndicator(header,list,todayHids,data){
  _slippedTodayHids = Array.isArray(todayHids) ? todayHids.slice() : [];
  _droppedPillHost = {header,list,todayHids:_slippedTodayHids};
  data ??= load();
  const dropped = typeof collectDroppedItems === 'function'
    ? collectDroppedItems(data, sortSettings, _slippedTodayHids, Date.now(), {defer:true})
    : [];
  // collectDroppedItems kicks the off-main projection when the recorded one
  // is stale. While it is still solving, this pass only has the interim
  // (rendered-week) answer — skip the pill rather than flicker a wrong
  // count; the landing records the union and re-renders the settled one.
  if(typeof plannerProjectionPending === 'function' && plannerProjectionPending())return;
  const {visible, hidden} = partitionDroppedItems(dropped);
  const unplaced = collectUnplacedAgendaItems(data, sortSettings, dropped);
  if(!visible.length && !hidden.length && !unplaced.length)return;
  header.classList.add('has-dropped');
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'dropped-pill';
  if(visible.length){
    pill.dataset.kind = 'missed';
    pill.textContent = `${visible.length} missed`;
  }else if(unplaced.some(item=>item.priority===0 || data[item.idx]?.target>1)){
    // Keep urgent and infrequent work visible even when other misses are hidden.
    pill.dataset.kind = 'unplaced';
    pill.textContent = unplaced.length+' not placed';
  }else if(hidden.length && !unplaced.length){
    pill.dataset.kind = 'hidden';
    pill.classList.add('is-quiet');
    pill.innerHTML = '<i class="ti ti-eye-off" aria-hidden="true"></i>';
    pill.setAttribute('aria-label','hidden until tonight');
  }else{
    pill.dataset.kind = 'unplaced';
    pill.classList.add('is-quiet');
    pill.innerHTML = '<i class="ti ti-calendar-off" aria-hidden="true"></i>';
    pill.setAttribute('aria-label','not placed');
  }
  if(!pill.classList.contains('is-quiet')){
    const icon = visible.length ? 'ti-arrow-back-up' : 'ti-calendar-off';
    pill.insertAdjacentHTML('afterbegin',`<i class="ti ${icon}" aria-hidden="true"></i>`);
  }
  const dayLabel = header.dataset.label || 'today';
  bindDayHeaderPill(pill,()=>openSlippedSheet(dropped, dayLabel));
  dayHeaderContextHost(header)?.appendChild(pill);
}

function renderDroppedPanel(items,opts = {},data = load()){
  const showDayTag = Boolean(opts.showDayTag);
  const hidden = Boolean(opts.hidden);
  const unplaced = Boolean(opts.unplaced);
  const panel = document.createElement('div');
  panel.className = 'dropped-panel';
  items.forEach(item=>{
    const h = data[item.idx];
    // The row is a div (not a button) so the log affordance below can be its
    // own button. Tapping anywhere on the row except the icon still reviews.
    const row = document.createElement('div');
    row.className = hidden ? 'dropped-item is-hidden' : 'dropped-item';
    if(unplaced)row.classList.add('no-hide');
    row.setAttribute('role','button');
    row.setAttribute('tabindex','0');
    row.dataset.hid = item.hid || '';
    if(unplaced)row.dataset.unplaced = '1';
    if(item.occurrenceKey)row.dataset.occurrenceKey = item.occurrenceKey;
    const tagHtml = showDayTag && item.dayLabel ? `<span class="dropped-tag">${escapeHtml(item.dayLabel)}</span>` : '';
    const hideLabel = hidden ? 'show on missed' : 'hide until tonight';
    const hideClass = hidden ? 'dropped-show' : 'dropped-hide';
    const hideIcon = hidden ? 'ti-eye' : 'ti-eye-off';
    const cue = hidden ? 'Hidden until tonight'
      : (unplaced ? (item.reason || 'No room on the agenda') : (h?.durationMinutes ? preciseOpenDuration(h.durationMinutes) : h?.type === 'task' ? 'Task' : 'Habit'));
    const timeCue = item.occurrenceKey && Number.isFinite(item.start)
      ? `${escapeHtml(compactHomeTime(item.start))} · `
      : '';

    // Icon = the same pulse affordance as a card (colored tile + "+" badge), so
    // a missed habit can be cleared with one tap straight from this list.
    const c = (h && typeof colors === 'function')
      ? habitColors(h)
      : { bg:'var(--bg)', icon:'var(--amber-icon)' };
    const hasEmojiBg = h && typeof normalizeEmojiBgColor === 'function' && normalizeEmojiBgColor(h.emojiBgColor);
    const logStyle = (h && typeof emojiBgInlineStyle === 'function' && (h.emoji || hasEmojiBg))
      ? emojiBgInlineStyle(h,c.bg,c.icon)
      : `background:${c.bg};color:${c.icon};`;
    const logInner = h ? iconHtml(h,c) : '<i class="ti ti-circle-dashed" aria-hidden="true"></i>';
    const future = Boolean(opts.future || item.future);
    const hideHtml = unplaced ? '' : `<button type="button" class="${hideClass}" aria-label="${hideLabel}"><i class="ti ${hideIcon}" aria-hidden="true"></i></button>`;
    const markHtml = future
      ? `<span class="dropped-mark${h && h.emoji ? ' emoji-pulse' : ''}" aria-hidden="true" style="${logStyle}">${logInner}</span>`
      : `<button type="button" class="dropped-mark dropped-log${h && h.emoji ? ' emoji-pulse' : ''}" aria-label="${h && h.type === 'task' ? 'complete' : 'log'} ${escapeHtml(item.name)}" style="${logStyle}">${logInner}</button>`;
    row.innerHTML =
      markHtml
      + `<span class="dropped-copy"><span class="dropped-name">${escapeHtml(item.name)}</span><small>${timeCue}${escapeHtml(cue)}</small></span>`
      + `${tagHtml}${hideHtml}`;

    const review = ()=>{ closeSheet('slipped-sheet'); openDetail(item.idx); };
    row.addEventListener('click',e=>{
      if(e.target.closest('.dropped-log,.dropped-hide,.dropped-show'))return;
      review();
    });
    row.addEventListener('keydown',e=>{
      if(e.key === 'Enter' || e.key === ' '){ e.preventDefault(); review(); }
    });

    const finishLog = ()=>{
      // The habit is now completedToday, so it no longer belongs here. Refresh
      // the open sheet so a leftover hidden section can remain; dismiss only
      // when nothing is left. Then refresh home so the missed pill recounts.
      if(typeof refreshSlippedSheet === 'function')refreshSlippedSheet();
      else {
        row.remove();
        if(!document.querySelector('#slipped-content .dropped-item'))closeSheet('slipped-sheet');
      }
      if(typeof refreshOpenViews === 'function')refreshOpenViews();
      if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
    };
    const logBtn = row.querySelector('.dropped-log');
    if(logBtn)logBtn.addEventListener('click',e=>{
      e.stopPropagation();
      if(!load()[item.idx])return;
      const logOpts = item.occurrenceKey ? {occurrenceKey:item.occurrenceKey,
        scheduleOptionId:item.scheduleOptionId,scheduledDay:item.scheduledDay} : {};
      if(typeof requestLogTing === 'function')requestLogTing(item.idx,finishLog,logOpts);
      else if(typeof logTing === 'function' && logTing(item.idx,logOpts))finishLog();
    });
    const hideBtn = row.querySelector('.dropped-hide, .dropped-show');
    if(hideBtn){
      hideBtn.addEventListener('pointerdown',e=>e.stopPropagation());
      hideBtn.addEventListener('click',e=>{
        e.stopPropagation();
        toggleMissedHide(item, !hidden);
      });
    }

    panel.appendChild(row);
  });
  return panel;
}

function slippedItemsWithTags(items,dayLabelMap){
  return (items || []).map(item=>({
    ...item,
    dayLabel:item.dayLabel || dayLabelMap.get(item.hid) || 'behind'
  }));
}

// Bounded in-memory cache of completed Missed / Not Placed renders so repeat
// opens skip the skeleton flash and item-collection work when inputs match.
const SLIPPED_CACHE_LIMIT = 6;
const _slippedSheetCache = new Map();
let _slippedCacheActive = null;

function slippedSheetCacheKey(dayLabel,dayBase){
  const todayBase = dayStart(Date.now());
  const base = dayBase != null ? dayStart(dayBase) : null;
  const isFuture = base != null && base > todayBase;
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  let raw = '', suggestedRaw = '';
  try{
    if(typeof KEY === 'string')raw = localStorage.getItem(KEY) || '';
    if(typeof TODAY_SUGGESTED_KEY === 'string')suggestedRaw = localStorage.getItem(TODAY_SUGGESTED_KEY) || '';
  }catch(_){}
  const hideSig = typeof missedHideSignature === 'function' ? missedHideSignature() : '';
  const todayHids = [...(_slippedTodayHids || [])].sort().join(',');
  const weekRef = typeof _homeRenderedWeek !== 'undefined' ? _homeRenderedWeek : null;
  const weekSig = weekRef ? (weekRef.generatedAt || weekRef.days?.length || 1) : 0;
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  return {
    key:JSON.stringify([
      todayBase,base,dayLabel || 'today',isFuture,rev,hideSig,todayHids,weekSig,
      Boolean(settings?.use24HourTime),Boolean(settings?.minimalMode),settings?.preset || ''
    ]),
    raw,suggestedRaw,isFuture,
    dataRef:typeof loadReadonly === 'function' ? loadReadonly() : null,
    settingsRef:settings,
    weekRef
  };
}

function slippedSheetParkActive(){
  if(!_slippedCacheActive)return;
  const content = document.getElementById('slipped-content');
  if(content && _slippedCacheActive.nodes.length && _slippedCacheActive.nodes[0].parentElement === content){
    for(const node of _slippedCacheActive.nodes)node.remove();
  }
  _slippedCacheActive = null;
}

function slippedSheetSaveCache(dayLabel,dayBase,hasRows){
  const content = document.getElementById('slipped-content');
  if(!content)return;
  const meta = slippedSheetCacheKey(dayLabel,dayBase);
  if(!hasRows){
    _slippedSheetCache.delete(meta.key);
    _slippedCacheActive = null;
    return;
  }
  const head = document.querySelector('#slipped-sheet .context-sheet-head');
  const entry = {
    ...meta,
    dayLabel,dayBase,
    minute:Math.floor(Date.now() / 60000),
    head:{
      eyebrow:head?.querySelector('.sheet-eyebrow')?.textContent || '',
      title:document.getElementById('slipped-title')?.textContent || '',
      subText:head?.querySelector('.sheet-sub')?.textContent || '',
      subHidden:Boolean(head?.querySelector('.sheet-sub')?.hidden),
      iconClass:head?.querySelector('.context-sheet-icon i')?.className || 'ti ti-arrow-back-up'
    },
    nodes:Array.from(content.children)
  };
  _slippedSheetCache.delete(meta.key);
  _slippedSheetCache.set(meta.key,entry);
  while(_slippedSheetCache.size > SLIPPED_CACHE_LIMIT){
    _slippedSheetCache.delete(_slippedSheetCache.keys().next().value);
  }
  _slippedCacheActive = entry;
}

function slippedSheetReadCache(dayLabel,dayBase){
  const meta = slippedSheetCacheKey(dayLabel,dayBase);
  const entry = _slippedSheetCache.get(meta.key);
  if(!entry)return null;
  if(entry.raw !== meta.raw || entry.suggestedRaw !== meta.suggestedRaw
    || entry.dataRef !== meta.dataRef || entry.settingsRef !== meta.settingsRef
    || entry.weekRef !== meta.weekRef){
    _slippedSheetCache.delete(meta.key);
    return null;
  }
  _slippedSheetCache.delete(meta.key);
  _slippedSheetCache.set(meta.key,entry);
  return entry;
}

function fillSlippedSheet(){
  const content = document.getElementById('slipped-content');
  if(!content)return {visible:[], hidden:[], unplaced:[]};
  slippedSheetParkActive();
  const dayLabel = _slippedSheetDayLabel || 'today';
  const todayBase = dayStart(Date.now());
  const isFuture = _slippedSheetDayBase != null && dayStart(_slippedSheetDayBase) > todayBase;
  const data = typeof loadReadonly === 'function' ? loadReadonly() : load();
  const dropped = !isFuture && typeof collectDroppedItems === 'function'
    ? collectDroppedItems(data, sortSettings, _slippedTodayHids)
    : [];
  const {visible, hidden} = isFuture ? {visible:[], hidden:[]} : partitionDroppedItems(dropped);
  const unplaced = isFuture
    ? collectUnplacedAgendaItemsForDay(data, sortSettings, _slippedSheetDayBase)
    : collectUnplacedAgendaItems(data, sortSettings, dropped);
  const title = document.getElementById('slipped-title');
  const sub = document.querySelector('#slipped-sheet .sheet-sub');
  const hasMissed = visible.length || hidden.length;
  const count = document.querySelector('#slipped-sheet .sheet-eyebrow');
  if(count)count.textContent = [
    visible.length && `${visible.length} to review`,
    hidden.length && `${hidden.length} hidden`,
    unplaced.length && `${unplaced.length} ${isFuture ? 'not placed' : 'unplaced'}`
  ].filter(Boolean).join(' · ');
  if(title)title.textContent = hasMissed ? `missed · ${dayLabel}` : `not placed · ${dayLabel}`;
  const headIcon = document.querySelector('#slipped-sheet .context-sheet-icon i');
  if(headIcon)headIcon.className = `ti ${hasMissed ? 'ti-arrow-back-up' : 'ti-calendar-off'}`;
  if(sub){
    sub.hidden = Boolean(hasMissed);
    sub.textContent = hasMissed ? '' : (isFuture ? `Expected ${dayLabel} — didn’t fit on the agenda.` : 'Due today — didn’t fit.');
  }
  content.innerHTML = '';
  const labels = hasMissed && buildHidDayLabelMap(data,sortSettings);
  if(visible.length){
    const head1 = document.createElement('div');
    head1.className = 'slipped-section-head';
    head1.dataset.section = 'missed';
    head1.textContent = `missed · ${dayLabel}`;
    head1.hidden = true;
    content.appendChild(head1);
    content.appendChild(renderDroppedPanel(slippedItemsWithTags(visible,labels),{showDayTag:true},data));
  }
  if(hidden.length){
    const head2 = document.createElement('div');
    head2.className = 'slipped-section-head';
    head2.dataset.section = 'hidden';
    head2.textContent = 'hidden until tonight';
    content.appendChild(head2);
    content.appendChild(renderDroppedPanel(slippedItemsWithTags(hidden,labels),{showDayTag:true,hidden:true},data));
  }
  if(unplaced.length){
    const head3 = document.createElement('div');
    head3.className = 'slipped-section-head';
    head3.dataset.section = 'unplaced';
    head3.textContent = 'not placed';
    head3.hidden = !hasMissed;
    content.appendChild(head3);
    content.appendChild(renderDroppedPanel(unplaced,{unplaced:true,future:isFuture},data));
  }
  slippedSheetSaveCache(dayLabel,_slippedSheetDayBase,Boolean(visible.length || hidden.length || unplaced.length));
  return {visible, hidden, unplaced};
}

function refreshSlippedSheet(){
  const sheet = document.getElementById('slipped-sheet');
  if(!sheet || !sheet.classList.contains('open'))return;
  if($('slipped-content').hasAttribute('aria-busy'))return;
  const {visible, hidden, unplaced} = fillSlippedSheet();
  if(!visible.length && !hidden.length && !unplaced.length)closeSheet('slipped-sheet');
}

function toggleMissedHide(item, hide){
  if(!item)return;
  const data = load();
  const name = typeof toastItemName === 'function'
    ? toastItemName(data[item.idx] || {name:item.name})
    : (item.name || 'item');
  const result = hide
    ? (typeof hideMissedRow === 'function' ? hideMissedRow(item) : null)
    : (typeof showMissedRow === 'function' ? showMissedRow(item) : null);
  if(!result || !result.id)return;
  if(typeof showActionToast === 'function'){
    showActionToast(
      hide ? `Hidden until tonight · ${name}` : `Showing on missed · ${name}`,
      {type:'missed-hide', id:result.id, previousUntil:result.previousUntil, openAction:false, undoLabel:hide ? 'show' : 'hide'}
    );
  }
  refreshSlippedSheet();
  if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
}

function openSlippedSheet(items,dayLabel,dayBase = null){
  _slippedSheetDayLabel = dayLabel || (typeof items === 'string' ? items : 'today');
  _slippedSheetDayBase = dayBase != null ? dayStart(dayBase) : null;
  const wrap = document.getElementById('slipped-sheet');
  const content = document.getElementById('slipped-content');
  if(!wrap?.classList.contains('open') && content){
    const cached = slippedSheetReadCache(_slippedSheetDayLabel,_slippedSheetDayBase);
    if(cached && cached.nodes.length){
      const head = document.querySelector('#slipped-sheet .context-sheet-head');
      if(head){
        const eyebrow = head.querySelector('.sheet-eyebrow');
        if(eyebrow)eyebrow.textContent = cached.head.eyebrow;
        const title = document.getElementById('slipped-title');
        if(title)title.textContent = cached.head.title;
        const sub = head.querySelector('.sheet-sub');
        if(sub){ sub.textContent = cached.head.subText; sub.hidden = cached.head.subHidden; }
        const icon = head.querySelector('.context-sheet-icon i');
        if(icon)icon.className = cached.head.iconClass;
      }
      content.removeAttribute('aria-busy');
      if(content.firstElementChild !== cached.nodes[0]){
        slippedSheetParkActive();
        content.replaceChildren(...cached.nodes);
      }
      _slippedCacheActive = cached;
      openSheet('slipped-sheet',{reopen:()=>openSlippedSheet(items,dayLabel,dayBase)});
      const staleMinute = !cached.isFuture && cached.minute !== Math.floor(Date.now() / 60000);
      const sequence = wrap.dataset.backSequence;
      if(staleMinute && typeof afterSheetEntry === 'function'){
        afterSheetEntry('slipped-sheet',()=>{
          if(!wrap.classList.contains('open') || sequence !== wrap.dataset.backSequence)return;
          refreshSlippedSheet();
        });
      }
      return;
    }
    slippedSheetParkActive();
  }
  openDayContextPage('slipped',()=>{
    const future = _slippedSheetDayBase > dayStart(Date.now());
    const head = document.querySelector('#slipped-sheet .context-sheet-head');
    head.querySelector('.sheet-eyebrow').textContent = future ? 'Agenda' : 'Today’s review';
    head.querySelector('.sheet-name').textContent = (future ? 'not placed' : 'missed') + ' · ' + _slippedSheetDayLabel;
    head.querySelector('.sheet-sub').hidden = true;
    head.querySelector('.context-sheet-icon i').className = future ? 'ti ti-calendar-off' : 'ti ti-arrow-back-up';
  },fillSlippedSheet);
}

function formatFreeDuration(minutes){
  const m = Math.max(0, Math.round(minutes));
  if(m < 60)return `${m}m`;
  const hours = m / 60;
  if(hours < 4){
    const rounded = Math.round(hours * 2) / 2;
    return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
  }
  return `${Math.round(hours)}h`;
}

// Compact pill rounding: nearest 0.5h up through 3h, nearest whole hour beyond
// 3h, never showing minutes. Exact minutes live inside the Open Hours sheet.
function formatOpenHours(minutes){
  const m = Math.max(0, Math.round(Number(minutes) || 0));
  if(!m)return '0h';
  const hours = m / 60;
  if(hours <= 3){
    const rounded = Math.max(0.5, Math.round(hours * 2) / 2);
    return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
  }
  return `${Math.round(hours)}h`;
}

function freeDayClockLabel(ts){
  const d = new Date(ts);
  return formatTimeShort(d.getHours() * 60 + d.getMinutes());
}

// PURE: hour tick marks for the free/busy day strip.
function freeDayTickMarks(windowStart,windowEnd){
  if(!(windowEnd > windowStart))return [];
  const spanMs = windowEnd - windowStart;
  const spanHours = spanMs / 3600000;
  const stepHours = spanHours <= 5 ? 1 : spanHours <= 10 ? 2 : spanHours <= 16 ? 3 : 4;
  const ticks = [{ts:windowStart,edge:'start'}];
  const cursor = new Date(windowStart);
  cursor.setSeconds(0,0);
  cursor.setMinutes(0);
  cursor.setHours(cursor.getHours() + 1);
  while(cursor.getTime() < windowEnd){
    const ts = cursor.getTime();
    const pct = (ts - windowStart) / spanMs;
    if(pct > 0.14 && pct < 0.86 && cursor.getHours() % stepHours === 0){
      ticks.push({ts,edge:null});
    }
    cursor.setHours(cursor.getHours() + 1);
  }
  ticks.push({ts:windowEnd,edge:'end'});
  return ticks;
}

const _freeDayTicksObserver = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(entries=>{
    for(const entry of entries){
      if(!entry.target.isConnected){ _freeDayTicksObserver.unobserve(entry.target); continue; }
      pruneOverlappingFreeDayTicks(entry.target);
    }
  })
  : null;

// Hide any interior tick whose rendered box would crowd an endpoint or an
// earlier kept tick. Endpoints stay visible so the window bounds always read.
function pruneOverlappingFreeDayTicks(ticksEl){
  if(!ticksEl || !ticksEl.isConnected || !(ticksEl.clientWidth > 0))return;
  const marks = [...ticksEl.querySelectorAll('.free-day-tick')];
  if(marks.length <= 2)return;
  const GAP = 8;
  marks.forEach(m=>{ m.hidden = false; });
  const startMark = marks[0];
  const endMark = marks[marks.length - 1];
  let prevRight = startMark.getBoundingClientRect().right;
  const endLeft = endMark.getBoundingClientRect().left;
  for(let i = 1;i < marks.length - 1;i++){
    const rect = marks[i].getBoundingClientRect();
    if(rect.left < prevRight + GAP || rect.right + GAP > endLeft){
      marks[i].hidden = true;
    }else{
      prevRight = rect.right;
    }
  }
}

function renderFreeDayStrip(info,onPick){
  const wrap = document.createElement('div');
  wrap.className = 'free-day-strip';
  const winStart = info.windowStart;
  const winEnd = info.windowEnd;
  if(!(winEnd > winStart))return wrap;

  const span = winEnd - winStart;
  const pieces = [];
  let cursor = winStart;
  const busy = [...(info.busy || [])].sort((a,b)=>a.start - b.start);
  for(const block of busy){
    const start = Math.max(block.start,winStart);
    const end = Math.min(block.end,winEnd);
    if(end <= start)continue;
    if(start > cursor)pieces.push({kind:'free',start:cursor,end:start});
    pieces.push({kind:'busy',start,end});
    cursor = Math.max(cursor,end);
  }
  if(cursor < winEnd)pieces.push({kind:'free',start:cursor,end:winEnd});

  wrap.setAttribute('role',typeof onPick === 'function' ? 'group' : 'img');
  wrap.setAttribute(
    'aria-label',
    `${preciseOpenDuration(info.totalFreeMinutes)} open · ${preciseOpenDuration(info.largestGapMinutes)} biggest stretch`
  );

  const head = document.createElement('div');
  head.className = 'free-day-head';
  head.innerHTML = '<span><i class="ti ti-layout-dashboard" aria-hidden="true"></i>day map</span><span class="free-day-focus"><b>tap a block</b><small>or drag a window</small></span>';
  wrap.appendChild(head);

  const track = document.createElement('div');
  track.className = 'free-day-track';
  if(!pieces.length){
    const seg = document.createElement('span');
    seg.className = 'free-day-seg free';
    seg.style.flex = '1';
    track.appendChild(seg);
  }else{
    pieces.forEach(piece=>{
      const seg = document.createElement(typeof onPick === 'function' ? 'button' : 'span');
      seg.className = `free-day-seg ${piece.kind}`;
      if(seg.tagName === 'BUTTON')seg.type = 'button';
      seg.style.flex = String(Math.max(1, piece.end - piece.start));
      const mins = Math.round((piece.end - piece.start) / 60000);
      seg.title = `${piece.kind === 'busy' ? 'busy' : 'open'} · ${freeDayClockLabel(piece.start)} – ${freeDayClockLabel(piece.end)} · ${preciseOpenDuration(mins)}`;
      if(typeof onPick === 'function'){
        seg.setAttribute('aria-label',`${piece.kind === 'busy' ? 'check busy stretch' : 'select open stretch'}, ${freeDayClockLabel(piece.start)} to ${freeDayClockLabel(piece.end)}`);
        seg.addEventListener('click',()=>onPick(piece.start,piece.end,seg));
      }
      track.appendChild(seg);
    });
  }
  const selection = document.createElement('span');
  selection.className = 'free-day-selection';
  selection.setAttribute('aria-hidden','true');
  selection.innerHTML = '<i></i><i></i>';
  track.appendChild(selection);
  wrap.appendChild(track);

  const ticks = document.createElement('div');
  ticks.className = 'free-day-ticks';
  freeDayTickMarks(winStart,winEnd).forEach(tick=>{
    const mark = document.createElement('span');
    mark.className = 'free-day-tick' + (tick.edge ? ` edge-${tick.edge}` : '');
    mark.style.left = `${((tick.ts - winStart) / span) * 100}%`;
    mark.textContent = freeDayClockLabel(tick.ts);
    ticks.appendChild(mark);
  });
  wrap.appendChild(ticks);
  if(_freeDayTicksObserver)_freeDayTicksObserver.observe(ticks);
  requestAnimationFrame(()=>pruneOverlappingFreeDayTicks(ticks));

  const legend = document.createElement('div');
  legend.className = 'free-day-legend';
  legend.innerHTML = '<span><i class="busy" aria-hidden="true"></i>busy</span><span><i class="open" aria-hidden="true"></i>open</span><span><i class="ti ti-arrows-horizontal" aria-hidden="true"></i>drag edges to stretch</span>';
  wrap.appendChild(legend);

  const focusCopy = head.querySelector('.free-day-focus');
  let sel = null; // live selection mirrored here so gestures can find its edges
  wrap.setSelection = (start,end,tone='active')=>{
    const clippedStart = Math.max(winStart,Number(start));
    const clippedEnd = Math.min(winEnd,Number(end));
    if(!Number.isFinite(clippedStart) || !Number.isFinite(clippedEnd) || clippedEnd <= clippedStart){
      sel = null;
      wrap.classList.remove('has-selection');
      wrap.removeAttribute('data-selection-tone');
      selection.style.left = '';
      selection.style.width = '';
      focusCopy.innerHTML = '<b>tap a block</b><small>or drag a window</small>';
      return;
    }
    const duration = Math.max(1,Math.round((clippedEnd-clippedStart)/60000));
    const openMinutes = freeWindowOverlapMinutes(info.gaps,clippedStart,clippedEnd);
    const busyMinutes = Math.max(0,duration-openMinutes);
    const range = `${freeDayClockLabel(clippedStart)}–${freeDayClockLabel(clippedEnd)}`;
    sel = {start:clippedStart,end:clippedEnd};
    wrap.classList.add('has-selection');
    wrap.dataset.selectionTone = tone || 'active';
    selection.style.left = `${((clippedStart-winStart)/span)*100}%`;
    selection.style.width = `${((clippedEnd-clippedStart)/span)*100}%`;
    focusCopy.innerHTML = `<b>${escapeHtml(range)}</b><small>${escapeHtml(preciseOpenDuration(openMinutes))} open${busyMinutes ? ` · ${escapeHtml(preciseOpenDuration(busyMinutes))} busy` : ''}</small>`;
    wrap.setAttribute('aria-label',`${range} selected · ${preciseOpenDuration(openMinutes)} open${busyMinutes ? ` · ${preciseOpenDuration(busyMinutes)} busy` : ''}`);
  };

  // The day map behaves like a range control. A press is classified once, at
  // pointerdown, so gestures can't be misread mid-drag: within a handle's grab
  // zone it stretches that edge alone, inside the window it slides the whole
  // window, and anywhere else it draws a fresh window. A press that never
  // moves is a tap — except on a handle, where it must never fall through to
  // the segment click (that fall-through read as "both ends jumped").
  if(typeof onPick === 'function'){
    const snapMs = 15*60000;
    const EDGE_GRAB_PX = 14;
    let drag = null;
    let suppressTap = false;
    const rectAt = ()=>{
      const rect = track.getBoundingClientRect();
      return rect.width ? rect : null;
    };
    const rawTimeAt = clientX=>{
      const rect = rectAt();
      const ratio = rect ? Math.max(0,Math.min(1,(clientX-rect.left)/rect.width)) : 0;
      return winStart + ratio*span;
    };
    const timeAt = clientX=>Math.max(winStart,Math.min(winEnd,Math.round(rawTimeAt(clientX)/snapMs)*snapMs));
    const edgeAt = clientX=>{
      if(!sel)return null;
      const rect = rectAt();
      if(!rect)return null;
      const startX = rect.left + ((sel.start-winStart)/span)*rect.width;
      const endX = rect.left + ((sel.end-winStart)/span)*rect.width;
      const dStart = Math.abs(clientX-startX);
      const dEnd = Math.abs(clientX-endX);
      if(dStart <= EDGE_GRAB_PX && dEnd <= EDGE_GRAB_PX)return dStart <= dEnd ? 'start' : 'end';
      if(dStart <= EDGE_GRAB_PX)return 'start';
      if(dEnd <= EDGE_GRAB_PX)return 'end';
      return null;
    };
    const insideSel = clientX=>{
      if(!sel)return false;
      const t = rawTimeAt(clientX);
      return t > sel.start && t < sel.end;
    };
    track.addEventListener('pointermove',event=>{
      if(drag || event.pointerType !== 'mouse')return;
      const edge = edgeAt(event.clientX);
      track.classList.toggle('is-over-edge',!!edge);
      track.classList.toggle('is-over-move',!edge && insideSel(event.clientX));
    });
    track.addEventListener('pointerleave',()=>track.classList.remove('is-over-edge','is-over-move'));
    track.addEventListener('pointerdown',event=>{
      if(event.button !== 0)return;
      const edge = edgeAt(event.clientX);
      drag = {
        id:event.pointerId,x:event.clientX,y:event.clientY,moved:false,
        mode:edge ? 'stretch' : !insideSel(event.clientX) ? 'draw' : 'slide',
        edge,start:timeAt(event.clientX)
      };
      if(drag.mode === 'slide' && sel){
        drag.grabOffset = rawTimeAt(event.clientX) - sel.start;
        drag.duration = sel.end - sel.start;
      }
      if(drag.mode === 'stretch' && sel)drag.fixed = edge === 'start' ? sel.end : sel.start;
    });
    track.addEventListener('pointermove',event=>{
      if(!drag || drag.id !== event.pointerId)return;
      const dx = event.clientX-drag.x;
      const dy = event.clientY-drag.y;
      if(!drag.moved && Math.abs(dx) < 6)return;
      if(!drag.moved && Math.abs(dy) > Math.abs(dx)){
        // Vertical intent: cancel. A press aimed at the window (handle/slide)
        // still swallows the click so the segment beneath never hijacks it.
        if(drag.mode !== 'draw')suppressNextTap();
        drag = null;
        return;
      }
      drag.moved = true;
      track.classList.add('is-dragging');
      try{track.setPointerCapture(event.pointerId);}catch(_){/* synthetic pointers cannot capture */}
      if(drag.mode === 'slide'){
        const start = Math.max(winStart,Math.min(winEnd - drag.duration,rawTimeAt(event.clientX) - drag.grabOffset));
        wrap.setSelection(start,start + drag.duration,'active');
      }else if(drag.mode === 'stretch'){
        const t = timeAt(event.clientX);
        if(drag.edge === 'start')wrap.setSelection(Math.max(winStart,Math.min(t,drag.fixed - snapMs)),drag.fixed,'active');
        else wrap.setSelection(drag.fixed,Math.min(winEnd,Math.max(t,drag.fixed + snapMs)),'active');
      }else{
        let start = Math.min(drag.start,timeAt(event.clientX));
        let end = Math.max(drag.start,timeAt(event.clientX));
        if(end-start < snapMs)end = Math.min(winEnd,start+snapMs);
        wrap.setSelection(start,end,'active');
      }
      event.preventDefault();
    });
    const suppressNextTap = ()=>{
      // The trailing click can arrive a task or two after pointerup (pointer
      // capture retargeting), so a zero timeout would clear the flag too early.
      // Consume it on the first suppressed click; the timer is the fallback for
      // gestures whose click never comes.
      suppressTap = true;
      setTimeout(()=>{ suppressTap = false; },400);
    };
    const finishDrag = event=>{
      if(!drag || drag.id !== event.pointerId)return;
      const moved = drag.moved;
      const mode = drag.mode;
      const edge = drag.edge;
      const anchor = drag.start;
      const fixed = drag.fixed;
      const grabOffset = drag.grabOffset;
      const duration = drag.duration;
      drag = null;
      track.classList.remove('is-dragging');
      if(!moved){
        if(edge)suppressNextTap(); // a press on a handle is never a segment tap
        return;
      }
      let start,end;
      if(mode === 'slide'){
        start = Math.max(winStart,Math.min(winEnd - duration,rawTimeAt(event.clientX) - grabOffset));
        end = start + duration;
      }else if(mode === 'stretch'){
        const t = timeAt(event.clientX);
        if(edge === 'start'){ end = fixed; start = Math.max(winStart,Math.min(t,end - snapMs)); }
        else{ start = fixed; end = Math.min(winEnd,Math.max(t,start + snapMs)); }
      }else{
        start = Math.min(anchor,timeAt(event.clientX));
        end = Math.max(anchor,timeAt(event.clientX));
        if(end-start < snapMs)end = Math.min(winEnd,start+snapMs);
      }
      suppressNextTap();
      onPick(start,end,selection);
      event.preventDefault();
    };
    track.addEventListener('pointerup',finishDrag);
    track.addEventListener('pointercancel',event=>{
      if(!drag || drag.id !== event.pointerId)return;
      drag = null;
      track.classList.remove('is-dragging');
    });
    track.addEventListener('click',event=>{
      if(!suppressTap)return;
      event.preventDefault();
      event.stopImmediatePropagation();
      suppressTap = false;
    },true);
  }
  return wrap;
}

function attachFreeTimeIndicator(header,day){
  if(typeof computeDayFreeGaps !== 'function')return;
  const info = computeDayFreeGaps(day,sortSettings);
  if(info.totalFreeMinutes < 10)return;
  header.classList.add('has-pill');
  const pill = document.createElement('button');
  pill.type = 'button';
  pill.className = 'free-pill';
  pill.textContent = `${formatOpenHours(info.totalFreeMinutes)} open`;
  pill.insertAdjacentHTML('afterbegin','<i class="ti ti-clock" aria-hidden="true"></i>');
  pill.setAttribute('aria-label',`${preciseOpenDuration(info.totalFreeMinutes)} open, view open time`);
  bindDayHeaderPill(pill,()=>openFreeTimeForDay(dateKey(day.dayBase)));
  dayHeaderContextHost(header)?.appendChild(pill);
}

// WIRE: day-header open/missed pills. Activation must be click-based so the
// document forgiving-button path (near-miss drift / pointercancel → btn.click)
// works. pointerup-only missed those taps because capture-phase forgiving
// stopPropagation prevented the pill's pointerup from firing. Stop pointer
// bubbling so sticky-header capacity triple-tap does not count pill presses.
function bindDayHeaderPill(pill,open){
  if(!pill || typeof open !== 'function')return;
  pill.setAttribute('aria-haspopup','dialog');
  pill.addEventListener('pointerdown',e=>e.stopPropagation());
  pill.addEventListener('pointerup',e=>e.stopPropagation());
  pill.addEventListener('click',e=>{
    e.preventDefault();
    e.stopPropagation();
    open();
  });
}

function freeWindowInputValue(ts){
  const d = new Date(ts);
  return `${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}

function freeWindowTimestamp(info,value){
  const match = /^(\d{2}):(\d{2})$/.exec(String(value || ''));
  if(!match)return null;
  const base = new Date(info.windowStart);
  base.setHours(Number(match[1]),Number(match[2]),0,0);
  return base.getTime();
}

function freeWindowDefault(info){
  const base = new Date(info.windowStart);
  const dayBase = dayStart(base.getTime());
  let start = dayBase + 17 * 3600000;
  if(info.windowStart > start){
    start = Math.ceil(info.windowStart / 1800000) * 1800000;
  }
  start = Math.min(start,dayBase + 22.5 * 3600000);
  return {start,end:Math.min(dayBase + 24 * 3600000 - 60000,start + 90 * 60000)};
}

function freeWindowOverlapMinutes(gaps,start,end){
  return (gaps || []).reduce((sum,gap)=>{
    const overlap = Math.max(0,Math.min(end,gap.end) - Math.max(start,gap.start));
    return sum + Math.round(overlap / 60000);
  },0);
}

function weekFillMinutesForDay(week,dayBase){
  const day = week && Array.isArray(week.days) && week.days.find(item=>item.dayBase === dayBase);
  const minutes = new Map();
  for(const row of day && day.timeline || []){
    if(row.kind !== 'fill' || row.i == null)continue;
    minutes.set(row.i,(minutes.get(row.i) || 0) + Math.max(0,Math.round((row.end - row.start) / 60000)));
  }
  return minutes;
}

function weekPlacementDayForIndex(week,index,exceptDay){
  const days = (week && week.days || []).filter(day=>day.dayBase !== exceptDay && (day.timeline || []).some(row=>row.kind === 'fill' && row.i === index));
  return days.length ? days.sort((a,b)=>a.dayBase - b.dayBase)[0].dayBase : null;
}

function fixedConflictForWindow(dayBase,start,end,settings,baselineDay){
  const blocks = typeof agendaBlockedIntervals === 'function'
    ? agendaBlockedIntervals(dateKey(dayBase),settings,dayBase,dayBase + 86400000)
    : [];
  const fixed = blocks.map(block=>({start:block.start,end:block.end,name:block.label || 'busy time'}));
  for(const row of baselineDay && baselineDay.timeline || []){
    if(row.kind === 'scheduled')fixed.push({start:row.start,end:row.end,name:row.h?.name || row.name || 'fixed plan'});
  }
  return fixed.find(item=>item.start < end && item.end > start) || null;
}

// PURE-ish core of the free-window checker: computes what blocking
// [start,end) would do to the current week without mutating anything.
// Shared by the UI checker (analyzeFreeWindow) and the assistant's
// answer_schedule conflict query, so both answer identically.
function weekCoversDayBase(week,dayBase){
  return Boolean(week && Array.isArray(week.days) && week.days.some(day=>day.dayBase === dayBase));
}

function agendaWeekCoveringDay(dayBase,data){
  if(typeof _homeRenderedWeek !== 'undefined' && weekCoversDayBase(_homeRenderedWeek,dayBase)){
    return _homeRenderedWeek;
  }
  const key = dateKey(dayBase);
  if(typeof weekForOverviewDay === 'function'){
    const week = weekForOverviewDay(data,key);
    if(weekCoversDayBase(week,dayBase))return week;
  }
  if(typeof cachedOverviewWeek === 'function'){
    const week = cachedOverviewWeek(data);
    if(weekCoversDayBase(week,dayBase))return week;
  }
  return null;
}

function freeTimeCoverDays(dayBase){
  const today = dayStart(Date.now());
  const offset = Number.isFinite(dayBase) ? Math.round((dayBase - today) / 86400000) : 0;
  return Math.max(7,offset + 1);
}

function freeTimeSolveMode(settings,coverDays){
  return settings && settings.agendaOptimizer && coverDays <= 7 ? 'exact' : 'fast';
}

async function computeFreeWindowVerdict(info,start,end){
  const duration = Math.max(0,Math.round((end - start) / 60000));
  const openMinutes = freeWindowOverlapMinutes(info.gaps,start,end);
  if(openMinutes >= duration){
    return {tone:'open',duration,openMinutes};
  }

  const data = load();
  const settings = sortSettings || loadSortSettings();
  const dayBase = dayStart(info.windowStart);
  let baseline = agendaWeekCoveringDay(dayBase,data);
  const coverDays = Math.max(
    freeTimeCoverDays(dayBase),
    baseline && Array.isArray(baseline.days) ? baseline.days.length : 0
  );
  if(!baseline){
    const mode = freeTimeSolveMode(settings,coverDays);
    baseline = typeof buildWeekAgendaOffMain === 'function'
      ? await buildWeekAgendaOffMain(data,settings,coverDays,mode,mode === 'fast' ? {fastGraph:true} : {})
      : buildWeekAgenda(data,settings,coverDays);
    if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(baseline,data);
  }
  const baselineDay = baseline.days.find(day=>day.dayBase === dayBase);
  const fixed = fixedConflictForWindow(dayBase,start,end,settings,baselineDay);
  if(fixed){
    return {tone:'blocked',duration,openMinutes,fixed};
  }

  const startDate = new Date(start);
  const endDate = new Date(end);
  const whatIfBlock = {
    label:'time check',
    days:[startDate.getDay()],
    start:startDate.getHours() * 60 + startDate.getMinutes(),
    end:endDate.getHours() * 60 + endDate.getMinutes()
  };
  // Put the temporary reservation first so it is retained even when a user
  // already has the maximum number of recurring busy-time rules.
  const hypotheticalSettings = {...settings,blockedTimes:[whatIfBlock,...normalizeBlockedTimes(settings.blockedTimes)]};
  const mode = freeTimeSolveMode(settings,coverDays);
  let hypothetical = typeof buildWeekAgendaOffMain === 'function'
    ? await buildWeekAgendaOffMain(data,hypotheticalSettings,coverDays,mode,mode === 'fast' ? {fastGraph:true} : {})
    : buildWeekAgenda(data,hypotheticalSettings,coverDays);
  if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(hypothetical,data);

  const before = weekFillMinutesForDay(baseline,dayBase);
  const after = weekFillMinutesForDay(hypothetical,dayBase);
  const displaced = [...before.entries()].filter(([index,minutes])=>(after.get(index) || 0) < minutes);
  if(!displaced.length){
    const movedNames = [...before.keys()].filter(index=>{
      const oldRows = (baselineDay?.timeline || []).filter(row=>row.kind === 'fill' && row.i === index);
      const nextDay = hypothetical.days.find(day=>day.dayBase === dayBase);
      const newRows = (nextDay?.timeline || []).filter(row=>row.kind === 'fill' && row.i === index);
      return oldRows.some((row,i)=>!newRows[i] || Math.abs(row.start - newRows[i].start) > 60000);
    }).map(index=>data[index]?.name).filter(Boolean).slice(0,2);
    return {tone:'possible',duration,openMinutes,movedNames};
  }

  const later = [];
  const unscheduled = [];
  for(const [index] of displaced){
    const destination = weekPlacementDayForIndex(hypothetical,index,dayBase);
    const name = data[index]?.name || 'an item';
    if(destination != null && destination > dayBase)later.push({name,destination});
    else unscheduled.push(name);
  }
  for(const row of later){
    row.dayLabel = homeWeekDayLabel({dayBase:row.destination,weekday:new Date(row.destination).getDay(),isToday:false,offset:Math.round((row.destination-dayStart(Date.now()))/86400000)});
  }
  return {tone:'spill',duration,openMinutes,later,unscheduled};
}

async function analyzeFreeWindow(info,start,end){
  const verdict = await computeFreeWindowVerdict(info,start,end);
  if(verdict.tone === 'open'){
    return {tone:'open',icon:'check',title:'Already open',copy:`All ${preciseOpenDuration(verdict.duration)} are available now.`};
  }
  if(verdict.tone === 'blocked'){
    return {tone:'blocked',icon:'lock',title:'Not movable as planned',copy:`This overlaps ${verdict.fixed.name}, which is fixed on the day.`};
  }
  if(verdict.tone === 'possible'){
    const detail = verdict.movedNames.length ? ` It would move ${verdict.movedNames.join(' and ')} within the day.` : '';
    return {tone:'possible',icon:'arrows-shuffle',title:'Can be made open',copy:`The planner can keep everything on this day.${detail}`};
  }
  if(verdict.later.length){
    const first = verdict.later[0];
    const dayLabel = String(first.dayLabel || '').toLowerCase();
    return {tone:'spill',icon:'arrow-forward-up',title:'Would spill into a later day',copy:`Making this space would move ${first.name}${verdict.later.length > 1 ? ` and ${verdict.later.length - 1} more` : ''} to ${dayLabel}.`};
  }
  return {tone:'spill',icon:'calendar-off',title:'Doesn’t fit cleanly',copy:`Making this space would push ${verdict.unscheduled.slice(0,2).join(' and ') || 'planned work'} out of this day.`};
}

function freeTimeClockValue(value){
  return /^\d{2}:\d{2}$/.test(String(value || '')) ? String(value) : '';
}

function renderFreeWindowChecker(info,onRangeChange,view){
  const checker = document.createElement('section');
  checker.className = 'free-fit-checker';
  checker.setAttribute('aria-label','check whether a time can be made open');
  const restoredStart = freeTimeClockValue(view?.startClock);
  const restoredEnd = freeTimeClockValue(view?.endClock);
  const restored = restoredStart && restoredEnd
    ? {start:freeWindowTimestamp(info,restoredStart),end:freeWindowTimestamp(info,restoredEnd)}
    : null;
  const initial = restored && restored.start != null && restored.end != null && restored.end > restored.start
    ? restored
    : freeWindowDefault(info);
  checker.innerHTML = `
    <button type="button" class="free-fit-toggle" aria-expanded="false" aria-controls="free-fit-body">
      <span class="free-fit-toggle-icon"><i class="ti ti-sparkles" aria-hidden="true"></i></span>
      <span class="free-fit-toggle-copy"><b>Could I make room?</b><small>Preview without changing your plan</small></span>
      <i class="ti ti-chevron-down free-fit-chevron" aria-hidden="true"></i>
    </button>
    <div class="free-fit-body" id="free-fit-body" hidden>
      <div class="free-fit-fields">
        <label><span>from</span><input class="free-fit-start" type="time" step="300" value="${freeWindowInputValue(initial.start)}" /></label>
        <i class="ti ti-arrow-right" aria-hidden="true"></i>
        <label><span>to</span><input class="free-fit-end" type="time" step="300" value="${freeWindowInputValue(initial.end)}" /></label>
        <button type="button" class="free-fit-run">check</button>
      </div>
      <div class="free-fit-result" role="status" aria-live="polite"><i class="ti ti-pointer" aria-hidden="true"></i><span><b>Choose a time</b><small>Or tap a section of the timeline above.</small></span></div>
    </div>`;
  const toggle = checker.querySelector('.free-fit-toggle');
  const body = checker.querySelector('.free-fit-body');
  const startInput = checker.querySelector('.free-fit-start');
  const endInput = checker.querySelector('.free-fit-end');
  const run = checker.querySelector('.free-fit-run');
  const result = checker.querySelector('.free-fit-result');
  const setExpanded = (expanded,animate = false)=>{
    checker.classList.toggle('is-expanded',expanded);
    toggle.setAttribute('aria-expanded',String(expanded));
    body.classList.toggle('is-revealing',Boolean(expanded && animate));
    body.hidden = !expanded;
    const chevron = toggle.querySelector('.free-fit-chevron');
    if(chevron)chevron.className = `ti ${expanded ? 'ti-chevron-up' : 'ti-chevron-down'} free-fit-chevron`;
  };
  toggle.addEventListener('click',()=>setExpanded(toggle.getAttribute('aria-expanded') !== 'true',true));
  let request = 0;
  const selectedRange = ()=>{
    const start = freeWindowTimestamp(info,startInput.value);
    let end = freeWindowTimestamp(info,endInput.value);
    if(start != null && end != null && end <= start && endInput.value === '00:00')end += 86400000;
    return {start,end,valid:start != null && end != null && end > start};
  };
  const showRange = tone=>{
    const range = selectedRange();
    if(typeof onRangeChange === 'function')onRangeChange(range.valid ? range.start : null,range.valid ? range.end : null,tone);
    return range;
  };
  const check = async()=>{
    const range = showRange('checking');
    const {start,end} = range;
    if(!range.valid){
      if(typeof onRangeChange === 'function')onRangeChange(null,null,'blocked');
      result.className = 'free-fit-result blocked';
      result.innerHTML = '<i class="ti ti-alert-circle" aria-hidden="true"></i><span><b>Check the times</b><small>The end needs to be after the start.</small></span>';
      return;
    }
    const token = ++request;
    run.disabled = true;
    result.className = 'free-fit-result checking';
    result.innerHTML = '<i class="ti ti-loader-2" aria-hidden="true"></i><span><b>Checking the day…</b><small>Testing a rearranged plan without saving it.</small></span>';
    try{
      const answer = await analyzeFreeWindow(info,start,end);
      if(token !== request)return;
      if(typeof onRangeChange === 'function')onRangeChange(start,end,answer.tone);
      result.className = `free-fit-result ${answer.tone}`;
      result.innerHTML = `<i class="ti ti-${answer.icon}" aria-hidden="true"></i><span><b>${escapeHtml(answer.title)}</b><small>${escapeHtml(answer.copy)}</small></span>`;
    }catch(_){
      if(token !== request)return;
      if(typeof onRangeChange === 'function')onRangeChange(start,end,'blocked');
      result.className = 'free-fit-result blocked';
      result.innerHTML = '<i class="ti ti-alert-circle" aria-hidden="true"></i><span><b>Couldn’t check this window</b><small>Your current open stretches are still shown above.</small></span>';
    }finally{
      if(token === request)run.disabled = false;
    }
  };
  run.addEventListener('click',check);
  [startInput,endInput].forEach(input=>{
    const update=()=>{
      request += 1;
      showRange('active');
      result.className = 'free-fit-result';
      result.innerHTML = '<i class="ti ti-arrow-right" aria-hidden="true"></i><span><b>Ready to check</b><small>The chosen window is highlighted above.</small></span>';
    };
    input.addEventListener('input',update);
    input.addEventListener('change',update);
  });
  checker.pickWindow = (start,end)=>{
    setExpanded(true);
    startInput.value = freeWindowInputValue(start);
    endInput.value = freeWindowInputValue(end);
    if(typeof onRangeChange === 'function')onRangeChange(start,end,'checking');
    void check();
  };
  checker.applyView = restore=>{
    if(!restore)return;
    const startClock = freeTimeClockValue(restore.startClock);
    const endClock = freeTimeClockValue(restore.endClock);
    if(startClock)startInput.value = startClock;
    if(endClock)endInput.value = endClock;
    if(restore.expanded || restore.rerun)setExpanded(true);
    if(restore.rerun)void check();
    else if(startClock && endClock)showRange('active');
  };
  return checker;
}

function renderFreeDaySwitch(dayKey){
  const wrap = document.createElement('div');
  wrap.innerHTML = typeof plannerDaySwitchHtml === 'function'
    ? plannerDaySwitchHtml(dayKey,'data-free-day','check the same time on another day','open')
    : '';
  const node = wrap.firstElementChild || wrap;
  node.className = node.className || 'free-day-switch';
  node.setAttribute('aria-label','check the same time on another day');
  node.addEventListener('click',e=>{
    const btn = e.target.closest('[data-free-day]');
    if(!btn)return;
    e.preventDefault();
    switchFreeTimeDay(btn.dataset.freeDay);
  });
  return node;
}

// Use exact minutes when comparing a gap to an item's duration.
function preciseOpenDuration(minutes){
  const total = Math.max(0,Math.round(minutes) || 0);
  const hours = Math.floor(total / 60);
  if(!hours)return total+'m';
  return hours+'h'+(total%60 ? ' '+total%60+'m' : '');
}

function renderFreePanelBody(info,view){
  const body = document.createElement('div');
  body.className = 'free-day-body';
  const summary = document.createElement('div');
  summary.className = 'free-panel-row free-panel-hero';
  const longest = info.gaps.reduce((best,g)=>!best || g.end-g.start > best.end-best.start ? g : best,null);
  const range = longest ? `${freeDayClockLabel(longest.start)} – ${freeDayClockLabel(longest.end)}` : 'None';
  summary.innerHTML = `<span class="free-panel-metric"><small>Total open time</small><b>${preciseOpenDuration(info.totalFreeMinutes)}</b></span>
    <span class="free-panel-metric"><small>biggest stretch${longest && info.largestGapMinutes !== info.totalFreeMinutes ? ` · ${preciseOpenDuration(info.largestGapMinutes)}` : ''}</small><b>${escapeHtml(range)}</b></span>`;
  body.appendChild(summary);
  let strip = null;
  let weather = null;
  const syncRange = (start,end,tone)=>{
    strip?.setSelection?.(start,end,tone);
    weather?.setSelection?.(start,end,tone);
  };
  const checker = renderFreeWindowChecker(info,syncRange,view);
  strip = renderFreeDayStrip(info,(start,end)=>checker.pickWindow(start,end));
  body.appendChild(strip);
  if(typeof renderFreeTimeWeatherContext === 'function'){
    weather = renderFreeTimeWeatherContext(info,view);
    if(weather)body.appendChild(weather);
  }
  body.appendChild(checker);
  const bigGaps = info.gaps.filter(g=>Math.round((g.end - g.start) / 60000) >= 30);
  const shortMinutes = info.totalFreeMinutes - bigGaps.reduce((s,g)=>s + Math.round((g.end - g.start) / 60000),0);
  if(bigGaps.length){
    const heading = document.createElement('h3');
    heading.className = 'free-gaps-title';
    heading.textContent = 'Open windows · 30 min or more';
    body.appendChild(heading);
  }
  bigGaps.forEach(g=>{
    const mins = Math.round((g.end - g.start) / 60000);
    const sd = new Date(g.start), ed = new Date(g.end);
    const startLabel = formatTimeShort(sd.getHours() * 60 + sd.getMinutes());
    const endLabel = formatTimeShort(ed.getHours() * 60 + ed.getMinutes());
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'free-panel-row free-gap-row';
    const hour = sd.getHours();
    const icon = hour < 6 || hour >= 18 ? 'ti-moon' : hour < 12 ? 'ti-sunrise' : 'ti-sun';
    row.innerHTML = `<span class="free-gap-icon"><i class="ti ${icon}" aria-hidden="true"></i></span><span class="free-gap-copy"><b>${escapeHtml(startLabel)} – ${escapeHtml(endLabel)}</b></span><span class="free-panel-value">${preciseOpenDuration(mins)}</span><i class="ti ti-chevron-right" aria-hidden="true"></i>`;
    row.setAttribute('aria-label',`check ${startLabel} to ${endLabel}, ${preciseOpenDuration(mins)} open`);
    row.addEventListener('click',()=>checker.pickWindow(g.start,g.end));
    body.appendChild(row);
  });
  if(shortMinutes >= 10){
    const note = document.createElement('div');
    note.className = 'free-panel-note';
    note.textContent = `+ ${preciseOpenDuration(shortMinutes)} in shorter stretches`;
    body.appendChild(note);
  }
  if(view)checker.applyView(view);
  return body;
}

function renderFreePanel(info,view){
  const panel = document.createElement('div');
  panel.className = 'free-panel';
  const dayKey = view?.dayKey || (info?.windowStart != null ? dateKey(dayStart(info.windowStart)) : null);
  if(dayKey){
    panel.dataset.dayKey = dayKey;
    panel.appendChild(renderFreeDaySwitch(dayKey));
  }
  panel.appendChild(renderFreePanelBody(info,view));
  return panel;
}

let _freeTimeView = null;

function freeTimeDaySkeleton(key){
  const dayBase = dayStart(new Date(`${key}T12:00:00`).getTime());
  const today = dayStart(Date.now());
  return {
    dayBase,
    isToday:dayBase === today,
    weekday:new Date(dayBase).getDay(),
    offset:Math.round((dayBase - today) / 86400000),
    timeline:[]
  };
}

function freeTimeDayForKey(key){
  if(!key)return null;
  const dayBase = dayStart(new Date(`${key}T12:00:00`).getTime());
  if(!Number.isFinite(dayBase))return null;
  const data = typeof loadReadonly === 'function' ? loadReadonly() : load();
  const week = agendaWeekCoveringDay(dayBase,data);
  return week?.days?.find(day=>dateKey(day.dayBase) === key) || freeTimeDaySkeleton(key);
}

function freeTimeDayLabel(day){
  if(typeof homeWeekDayLabel === 'function')return homeWeekDayLabel(day);
  return day ? dateKey(day.dayBase) : '';
}

function captureFreeTimeView(){
  const root = document.getElementById('free-time-sheet');
  const startClock = freeTimeClockValue(root?.querySelector('.free-fit-start')?.value);
  const endClock = freeTimeClockValue(root?.querySelector('.free-fit-end')?.value);
  const expanded = Boolean(root?.querySelector('.free-fit-checker')?.classList.contains('is-expanded'));
  const result = root?.querySelector('.free-fit-result');
  const rerun = Boolean(result && ['open','possible','spill','blocked','checking'].some(tone=>result.classList.contains(tone)));
  const keepClocks = expanded || rerun;
  const weatherView = root?.querySelector('.free-weather-context')?.getWeatherView?.() || {};
  return {
    startClock:keepClocks ? startClock : '',
    endClock:keepClocks ? endClock : '',
    expanded:expanded || rerun,
    rerun,
    weatherKeys:weatherView.weatherKeys || [],
    weatherOpen:Boolean(weatherView.weatherOpen)
  };
}

function renderFreeTimeContent(info,dayLabel,view){
  const content = document.getElementById('free-time-content');
  const title = document.getElementById('free-time-title');
  if(!content)return;
  if(title)title.textContent = `open time ${dayLabel}`;
  const sheet = content.closest('.context-sheet');
  const prevScroll = sheet ? sheet.scrollTop : 0;
  const dayKey = view?.dayKey || (info?.windowStart != null ? dateKey(dayStart(info.windowStart)) : null);
  const existingPanel = content.querySelector(':scope > .free-panel');
  const existingSwitch = existingPanel?.querySelector(':scope > .free-day-switch');
  const existingBody = existingPanel?.querySelector(':scope > .free-day-body');
  const prevDayKey = existingPanel?.dataset.dayKey || '';
  const freshSwitchHtml = existingSwitch && existingBody && dayKey && typeof plannerDaySwitchHtml === 'function'
    ? plannerDaySwitchHtml(dayKey,'data-free-day','check the same time on another day','open')
    : '';
  if(existingPanel && existingSwitch && existingBody && dayKey
    && typeof plannerDaySwitchSync === 'function'
    && plannerDaySwitchSync(existingSwitch,dayKey,'data-free-day',freshSwitchHtml)){
    existingPanel.dataset.dayKey = dayKey;
    const nextBody = renderFreePanelBody(info,view);
    existingBody.replaceWith(nextBody);
    if(sheet && prevScroll > 0)sheet.scrollTop = prevScroll;
    if(prevDayKey && prevDayKey !== dayKey && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
      nextBody.animate?.([{opacity:.82},{opacity:1}],{duration:160,easing:'ease-out'});
    }
    return;
  }
  content.innerHTML = '';
  content.appendChild(renderFreePanel(info,view));
  if(typeof plannerDaySwitchReveal === 'function')plannerDaySwitchReveal(content);
  if(sheet && prevScroll > 0)sheet.scrollTop = prevScroll;
}

// Bounded in-memory cache of clean default Open Hours panels. Any fit-checker
// interaction invalidates the active entry so fresh reopens stay clean.
const FREE_TIME_CACHE_LIMIT = 6;
const _freeTimeSheetCache = new Map();
let _freeTimeCacheActive = null;

function freeTimeIsDefaultView(view){
  return !view || (!view.startClock && !view.endClock && !view.expanded && !view.rerun
    && !(view.weatherKeys && view.weatherKeys.length) && !view.weatherOpen && !view.pendingWeek);
}

function freeTimeSheetCacheKey(key){
  const todayBase = dayStart(Date.now());
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  let raw = '';
  try{ if(typeof KEY === 'string')raw = localStorage.getItem(KEY) || ''; }catch(_){}
  const weekRef = typeof _homeRenderedWeek !== 'undefined' ? _homeRenderedWeek : null;
  const ovWeekRef = typeof _overviewWeekSnapshot !== 'undefined' ? _overviewWeekSnapshot : null;
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  return {
    cacheKey:JSON.stringify([
      key,todayBase,rev,Boolean(settings?.use24HourTime),
      settings?._weatherContext?.revision || 0,
      weekRef ? (weekRef.generatedAt || weekRef.days?.length || 1) : 0,
      ovWeekRef ? (ovWeekRef.generatedAt || ovWeekRef.days?.length || 1) : 0
    ]),
    raw,
    dataRef:typeof loadReadonly === 'function' ? loadReadonly() : null,
    settingsRef:settings,
    weekRef,
    ovWeekRef
  };
}

function freeTimeParkActive(){
  if(!_freeTimeCacheActive)return;
  const content = document.getElementById('free-time-content');
  if(content && _freeTimeCacheActive.panel && _freeTimeCacheActive.panel.parentElement === content){
    _freeTimeCacheActive.panel.remove();
  }
  _freeTimeCacheActive = null;
}

function invalidateFreeTimeActiveCache(){
  if(!_freeTimeCacheActive)return;
  _freeTimeSheetCache.delete(_freeTimeCacheActive.cacheKey);
  _freeTimeCacheActive = null;
}

if(typeof document !== 'undefined'){
  for(const type of ['input','change']){
    document.addEventListener(type,event=>{
      if(event.target?.closest?.('#free-time-content'))invalidateFreeTimeActiveCache();
    },true);
  }
  document.addEventListener('click',event=>{
    if(event.target?.closest?.('#free-time-weather,#free-time-content .free-gap-row,#free-time-content .free-fit-toggle,#free-time-content .free-fit-check,#free-time-content .free-fit-clear')){
      invalidateFreeTimeActiveCache();
    }
  },true);
}

function openFreeTimeSheet(info,dayLabel,view){
  const key = view?.dayKey || (info?.windowStart != null ? dateKey(dayStart(info.windowStart)) : null);
  _freeTimeView = {...(view || {}),dayKey:key};
  freeTimeParkActive();
  renderFreeTimeContent(info,dayLabel,_freeTimeView);
  const content = document.getElementById('free-time-content');
  const panel = content?.querySelector(':scope > .free-panel');
  if(key && panel && freeTimeIsDefaultView(_freeTimeView)){
    const meta = freeTimeSheetCacheKey(key);
    const weatherBtn = document.getElementById('free-time-weather');
    const entry = {
      ...meta,
      dayKey:key,
      isToday:key === dateKey(Date.now()),
      minute:Math.floor(Date.now() / 60000),
      title:document.getElementById('free-time-title')?.textContent || '',
      weatherHidden:Boolean(weatherBtn?.hidden),
      weatherExpanded:weatherBtn?.getAttribute('aria-expanded') || 'false',
      view:{..._freeTimeView},
      panel
    };
    _freeTimeSheetCache.delete(meta.cacheKey);
    _freeTimeSheetCache.set(meta.cacheKey,entry);
    while(_freeTimeSheetCache.size > FREE_TIME_CACHE_LIMIT){
      _freeTimeSheetCache.delete(_freeTimeSheetCache.keys().next().value);
    }
    _freeTimeCacheActive = entry;
  }
  const sheet = document.getElementById('free-time-sheet');
  if(!sheet?.classList.contains('open'))openSheet('free-time-sheet');
}

function openFreeTimeForDay(key,view){
  if(!key)return;
  const preview = freeTimeDaySkeleton(key);
  if(!Number.isFinite(preview.dayBase))return;
  const wrap = document.getElementById('free-time-sheet');
  const content = document.getElementById('free-time-content');
  if(!wrap?.classList.contains('open') && content && freeTimeIsDefaultView(view)){
    const meta = freeTimeSheetCacheKey(key);
    const cached = _freeTimeSheetCache.get(meta.cacheKey);
    if(cached && cached.raw === meta.raw && cached.dataRef === meta.dataRef
      && cached.settingsRef === meta.settingsRef && cached.weekRef === meta.weekRef
      && cached.ovWeekRef === meta.ovWeekRef && cached.panel){
      _freeTimeSheetCache.delete(meta.cacheKey);
      _freeTimeSheetCache.set(meta.cacheKey,cached);
      const title = document.getElementById('free-time-title');
      if(title)title.textContent = cached.title;
      const weatherBtn = document.getElementById('free-time-weather');
      if(weatherBtn){
        weatherBtn.hidden = cached.weatherHidden;
        weatherBtn.setAttribute('aria-expanded',cached.weatherExpanded);
      }
      content.removeAttribute('aria-busy');
      if(content.firstElementChild !== cached.panel){
        freeTimeParkActive();
        content.replaceChildren(cached.panel);
      }
      _freeTimeCacheActive = cached;
      _freeTimeView = {...cached.view};
      openSheet('free-time-sheet',{reopen:()=>openFreeTimeForDay(key,view)});
      const staleMinute = cached.isToday && cached.minute !== Math.floor(Date.now() / 60000);
      const sequence = wrap.dataset.backSequence;
      if(staleMinute && typeof afterSheetEntry === 'function'){
        afterSheetEntry('free-time-sheet',()=>{
          if(!wrap.classList.contains('open') || sequence !== wrap.dataset.backSequence)return;
          fillFreeTimeForDay(key,view);
        });
      }
      return;
    }
    freeTimeParkActive();
  }
  openDayContextPage('free-time',()=>{
    _freeTimeView = null;
    $('free-time-weather').hidden = true;
    $('free-time-title').textContent = 'open time ' + freeTimeDayLabel(preview);
  },()=>fillFreeTimeForDay(key,view));
}

function fillFreeTimeForDay(key,view){
  const day = freeTimeDayForKey(key);
  if(!day)return;
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const info = typeof computeDayFreeGaps === 'function'
    ? computeDayFreeGaps(day,settings)
    : {gaps:[],busy:[],totalFreeMinutes:0,largestGapMinutes:0,windowStart:day.dayBase,windowEnd:day.dayBase + 86400000};
  const pendingWeek = !(day.timeline && day.timeline.length)
    && (typeof dayLogsCanPlan !== 'function' || dayLogsCanPlan(key));
  openFreeTimeSheet(info,freeTimeDayLabel(day),{...(view || {}),dayKey:key,pendingWeek});
  if(pendingWeek && typeof ensureOverviewWeekForDay === 'function')ensureOverviewWeekForDay(key);
}

function refreshOpenFreeTimeSheet(filledKey){
  const sheet = document.getElementById('free-time-sheet');
  if(!sheet?.classList.contains('open') || !_freeTimeView || _freeTimeView.dayKey !== filledKey)return;
  if(!_freeTimeView.pendingWeek)return;
  const day = freeTimeDayForKey(filledKey);
  if(!(day && day.timeline && day.timeline.length))return;
  const live = captureFreeTimeView();
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const info = computeDayFreeGaps(day,settings);
  const view = {
    ..._freeTimeView,
    ...live,
    expanded:live.expanded || _freeTimeView.expanded,
    rerun:live.rerun,
    pendingWeek:false
  };
  _freeTimeView = view;
  renderFreeTimeContent(info,freeTimeDayLabel(day),view);
}

function switchFreeTimeDay(nextKey){
  if(!nextKey || _freeTimeView?.dayKey === nextKey)return;
  const live = captureFreeTimeView();
  const prev = _freeTimeView || {};
  openFreeTimeForDay(nextKey,{
    startClock:live.startClock || prev.startClock,
    endClock:live.endClock || prev.endClock,
    expanded:live.expanded || prev.expanded,
    rerun:live.rerun,
    weatherKeys:live.weatherKeys?.length ? live.weatherKeys : prev.weatherKeys,
    weatherOpen:live.weatherOpen || prev.weatherOpen
  });
}

// RENDER: render the full habit list.
//
// `opts.deferAgenda` (default false): compatibility path that skips expensive
// agenda work and emits a basic grouped list. Normal home renders reuse a
// same-day plan cache, then refresh either planner in a worker.
// PURE: four swipe actions fit. Five or more keep the first three and fold the
// rest behind More, which reveals them in the same tray.
function packSwipeActions(parts){
  const buttons = (parts || []).filter(Boolean);
  const max = typeof SWIPE_VISIBLE_MAX === 'number' ? SWIPE_VISIBLE_MAX : 4;
  if(buttons.length <= max)return buttons.join('');
  const more = '<button class="swipe-action sa-more" data-action="swipe-more" aria-expanded="false" aria-label="more"><span class="swipe-more-glyph" aria-hidden="true"><i class="ti ti-dots swipe-more-icon"></i><i class="ti ti-chevron-left swipe-back-icon"></i></span><span class="swipe-more-labels"><span class="swipe-more-label">more</span><span class="swipe-back-label">back</span></span></button>';
  return `<div class="swipe-action-set" data-set="main">${buttons.slice(0, max - 1).join('')}</div>`
    + `<div class="swipe-action-set" data-set="more" hidden>${buttons.slice(max - 1).join('')}</div>`
    + more;
}

function setHomeEmptySamplesActive(active){
  const on = Boolean(active);
  document.querySelector('.pane-list')?.classList.toggle('is-empty-samples',on);
  document.body?.classList.toggle('home-empty-samples',on);
}

function openHomeEmptySamples(){
  if(typeof openSampleHabitsSheet === 'function')openSampleHabitsSheet();
  else if(typeof openSheet === 'function')openSheet('about-sheet');
}

document.addEventListener('click',e=>{
  if(e.defaultPrevented)return;
  if(!document.body?.classList.contains('home-empty-samples'))return;
  const empty = $('empty');
  if(!empty || empty.inert || empty.style.display === 'none')return;
  if(document.body.classList.contains('modal-open')
    || document.body.classList.contains('fullpage-open')
    || document.body.classList.contains('home-select-mode')
    || document.querySelector('.sheet-wrap.open, .bottom-nav.search-open, #time-step-picker.open')
    || window.TingsCoach?.state?.().active)return;
  const target = e.target instanceof Element ? e.target : null;
  if(!target)return;
  const panes = Number(document.body.dataset.paneCount || 1);
  if(panes > 1 && !target.closest('.pane-list'))return;
  if(target.closest('button, a, input, select, textarea, label, summary, [role="button"], .topbar, .app-bar, .bottom-nav, .sheet-wrap, #toast, #action-toast, #reminder-banner, #home-tag-filter, #home-select-bar, #home-week-plan, .pane-overview, .pane-detail'))return;
  if(window.getSelection?.()?.toString().trim())return;
  openHomeEmptySamples();
});

// RENDER: samples shortcut under a populated home list. It is not a habit, so
// a tap opens the samples sheet instead of detail. Blank home keeps #empty.
function appendHomeSamplesLink(list){
  if(!list)return;
  appendHomeSearchActions(list,'');
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'home-samples-link';
  btn.setAttribute('aria-label','Samples, add a habit or task');
  btn.innerHTML = `<span class="home-samples-mark" aria-hidden="true"><i class="ti ti-sparkles"></i></span><span class="home-samples-copy"><b>Samples</b><small>Add a habit or task</small></span><i class="ti ti-chevron-right home-samples-chevron" aria-hidden="true"></i>`;
  list.appendChild(btn);
  if(typeof bindTap === 'function'){
    bindTap(btn,()=>{
      if(typeof openSampleHabitsSheet === 'function')openSampleHabitsSheet();
    });
  }
}

// One shortcut per matching collection keeps common names from burying
// Create. The manager shows every match, including duplicate names.
function appendHomeSearchActions(list,query){
  const action = (icon,title,subtitle,run)=>{
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'home-search-action';
    button.innerHTML = `<i class="ti ti-${icon}" aria-hidden="true"></i><span class="home-samples-copy"><b></b><small></small></span><i class="ti ti-chevron-right" aria-hidden="true"></i>`;
    button.querySelector('b').textContent = title;
    button.querySelector('small').textContent = subtitle;
    button.addEventListener('click',run);
    list.append(button);
  };
  const term = query.toLocaleLowerCase();
  if(term.length >= 2){
    const group = (icon,title,aliases,items,label,open)=>{
      const category = aliases.some(alias=>alias.startsWith(term));
      const matches = items.map(label).filter(name=>name?.toLocaleLowerCase().includes(term));
      if(!matches.length && !category)return;
      const preview = matches.slice(0,2).join(', ') + (matches.length>2 ? '…' : '');
      action(icon,title,category ? 'View all' : preview,()=>{
        closeSearch();
        open(category ? '' : query);
      });
    };
    group('map-pin','Places',['places','locations'],sortSettings.locations || [],l=>l.name,
      search=>openLocationsManager({search,resetFilters:true}));
    group('cloud','Weather profiles',['weather profiles','profiles'],sortSettings.weatherProfiles || [],p=>p.name,
      search=>openWeatherManager({search}));
    group('clock','Busy times',['busy times','blocked times'],sortSettings.blockedTimes || [],b=>b.label,
      search=>openBusyManager({search}));
  }
  action('plus','Create new Ting',query || 'Add a habit or task',()=>openAddSheetFromChrome(searchQuery.trim()));
}

let _homeSearchIndexCache = null;
let _homeTagFilterCacheKey = '';
function homeSearchCacheKey(settings){
  const sig = typeof filterValueSignature === 'function' ? filterValueSignature : v => String(v || '');
  let rawLen = -1;
  try{
    if(typeof KEY === 'string' && typeof localStorage !== 'undefined')rawLen = (localStorage.getItem(KEY) || '').length;
  }catch(_){}
  return [
    typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0,
    rawLen,
    Math.floor(Date.now() / 60000),
    settings?.preset || '',
    settings?.showSnoozed ? 1 : 0,
    (typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(settings?.minimalMode)) ? 1 : 0,
    (settings?.locations || []).map(l=>`${l.id}:${l.name}:${l.address || ''}`).join('|'),
    sig(typeof homeTopicFilter !== 'undefined' ? homeTopicFilter : 'all'),
    sig(typeof homeLocationFilter !== 'undefined' ? homeLocationFilter : 'all'),
    sig(typeof homeTypeFilter !== 'undefined' ? homeTypeFilter : 'all'),
    sig(typeof homeWhenFilter !== 'undefined' ? homeWhenFilter : 'all'),
    sig(typeof homePriorityFilter !== 'undefined' ? homePriorityFilter : 'all'),
    sig(typeof homeDurationFilter !== 'undefined' ? homeDurationFilter : 'all'),
    sig(typeof homeTraitFilter !== 'undefined' ? homeTraitFilter : 'all')
  ].join('\n');
}

function getHomeSearchSnapshot(settings){
  const key = homeSearchCacheKey(settings);
  if(_homeSearchIndexCache && _homeSearchIndexCache.key === key)return _homeSearchIndexCache;
  const data = load();
  const visible = visibleIndices(data);
  const base = typeof matchesHomeFilters === 'function'
    ? visible.filter(i=>matchesHomeFilters(data[i]))
    : visible;
  const order = new Map();
  visible.forEach((idx,pos)=>order.set(idx,pos));
  const searchRegistry = typeof locationOptions === 'function' ? locationOptions() : null;
  const haystacks = data.map(h=>searchText(h,searchRegistry));
  const completedTasks = data
    .map((h,i)=>({h,i}))
    .filter(({h})=>h.type === 'task' && isTaskDone(h))
    .filter(({h})=>typeof matchesHomeFilters !== 'function' || matchesHomeFilters(h));
  _homeSearchIndexCache = {key,data,visible,base,order,haystacks,completedTasks};
  return _homeSearchIndexCache;
}

// Compact only secondary labels. Interactive controls, deadlines, links
// and conflict warnings stay in the card even when the details are closed.
function compactHomeCardMeta(row){
  const meta = row.querySelector('.ting-meta');
  if(!meta || meta.childElementCount < 3)return;
  const secondary = [...meta.children].filter(el=>el.matches('span.context-pill') &&
    (el.matches('.quiet,.status-pill,.schedule,.time') ||
     el.querySelector('.ti-repeat,.ti-clock,.ti-arrow-left,.ti-arrow-right')));
  if(secondary.length < 2)return;
  const primaryCount = meta.childElementCount - secondary.length;
  // Keep collapsed cards compact (1 visible anchor + "+N" so Row 2 never wraps
  // onto an extra line). Primary chips (weather, deadlines, links) take that slot.
  if(!primaryCount){
    const first = secondary.find(el=>el.querySelector('.ti-clock'))
      || secondary.find(el=>el.querySelector('.ti-repeat'))
      || secondary[0];
    secondary.splice(secondary.indexOf(first),1);
  }
  if(secondary.length < 2)return;
  for(const el of secondary)el.classList.add('meta-extra');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'meta-toggle';
  toggle.setAttribute('aria-expanded','false');
  toggle.setAttribute('aria-label',`Show ${secondary.length} more details`);
  toggle.textContent = '+' + secondary.length;
  meta.appendChild(toggle);
}

// Keep immediate completion on the button itself. Other click observers
// must see the in-place checkmark by the end of the tap.
function onHomePulse(e){
  const btn = e.currentTarget;
  const row = btn.closest('.swipe-row');
  e.stopPropagation();
  if(Number(btn.dataset.ignorePulseClickUntil || 0) > Date.now()){
    e.preventDefault();
    return;
  }
  if(typeof homeSelectActive === 'function' && homeSelectActive()){
    e.preventDefault();
    if(row.dataset.hid)homeSelectToggle(row.dataset.hid);
    return;
  }
  if(swipeOpenCard){
    e.preventDefault();
    closeAllSwipes();
    return;
  }
  const idx = +btn.dataset.pulse;
  const card = btn.closest('.ting-card');
  quickLog(idx,card);
}

// The list survives agenda swaps. Card taps still belong to bindTap.
$('list').addEventListener('click',e=>{
  const btn = e.target.closest('.swipe-action,.card-action-btn');
  const row = btn?.closest('.swipe-row');
  if(!row)return;
  e.stopPropagation();
  const idx = +row.dataset.realIdx;
  if(isScrollGuarded(btn))return;
  if(btn.dataset.action === 'swipe-more'){
    if(typeof toggleSwipeMore === 'function')toggleSwipeMore(btn);
    return;
  }
  if(btn.classList.contains('swipe-action'))closeAllSwipes();
  if(btn.dataset.action === 'plan')openSwipePlan(idx,Number(row.dataset.dayBase));
  if(btn.dataset.action === 'open-link'){
    const link = habitPrimaryLink(load()[idx]);
    if(link)openHabitLink(link);
  }
  if(btn.dataset.action === 'pin')togglePin(idx);
  if(btn.dataset.action === 'keep'){
    if(typeof keepSampleHabit === 'function' && keepSampleHabit(idx)){
      renderHomePresentationOnly();
    }
  }
  if(btn.dataset.action === 'activity')openActivity(idx);
  if(btn.dataset.action === 'snooze')openSnooze(idx);
  if(btn.dataset.action === 'unsnooze')doUnsnooze(idx);
  if(btn.dataset.action === 'nuke')doNuke(idx);
  if(btn.dataset.action === 'timer'){
    if(typeof habitTimer !== 'undefined' && habitTimer && habitTimer.idx === idx){
      if(typeof stopHabitTimer === 'function')stopHabitTimer(true,true);
    }else if(typeof startHabitTimer === 'function'){
      startHabitTimer(idx);
    }
  }
  if(btn.dataset.action === 'reminders-off'){
    const hid = load()[idx]?.hid;
    if(hid && typeof nativeClearItemReminders === 'function')nativeClearItemReminders(`item:${hid}`);
  }
  if(btn.dataset.action === 'reminders-on'){
    if(typeof openQuickReminders === 'function')openQuickReminders(idx);
  }
});

function render(opts){
  const o = opts || {};
  if(!o.__quickLogPresolve && typeof cancelHomeQuickLogBatch === 'function'){
    cancelHomeQuickLogBatch('direct render');
  }
  const list = $('list');
  const empty = $('empty');
  if(!sortSettings && typeof loadSortSettings === 'function')sortSettings = loadSortSettings();
  const searching = Boolean(searchQuery.trim());
  const searchSnap = searching ? getHomeSearchSnapshot(sortSettings) : null;
  if(!searching)_homeSearchIndexCache = null;
  const data = searchSnap ? searchSnap.data : load();
  if(data.length || searching)setHomeEmptySamplesActive(false);
  // On first use there is nothing to schedule. Mount onboarding immediately.
  const emptyLaunch = !data.length && document.documentElement.dataset.launchState === 'loading';
  const wantsPlannedWeek = !emptyLaunch && !o.deferAgenda
    && !o.__optimizedWeek
    && !o.__optimizerFallback
    && sortSettings.preset === 'todayFirst'
    && !searching
    && typeof buildWeekAgendaOffMain === 'function';
  if(wantsPlannedWeek){
    queueOptimizedHomeRender(data,o);
    return false;
  }
  finishHomeAgendaUpdate();
  const readingPosition = (searching || o.preserveReadingPosition === false)
    ? null
    : captureHomeReadingPosition(list);
  // Layout reads during a rebuild can clamp the scroll offset while the
  // feed is empty. Keep its extent until all replacement rows are mounted.
  const previousMinHeight = list.style.minHeight;
  if(readingPosition)list.style.minHeight = list.offsetHeight + 'px';
  const restoreReadingPosition = ()=>{
    if(readingPosition)list.style.minHeight = previousMinHeight;
    restoreHomeReadingPosition(readingPosition,list);
  };
  _homeRenderedWeek = null;
  _homeClassicAgendaDay = null;
  list.innerHTML = '';
  empty.onclick = null;
  setHomeEmptySamplesActive(false);
  // Search is habit lookup — the quota bar can't move while typing (only a
  // save() changes stored size, and save() refreshes the bar itself), so skip
  // the full-dataset JSON.stringify it costs per keystroke render.
  if(!searching)updateQuotaBar(sizeKb(data));
  updateSortButton(false,data);
  updateSearchUi();

  // One shared sort pass: empty-state logic, the filter sheet counts, and the
  // match list all consume the same visibleIndices(data) order.
  const visible = searchSnap ? searchSnap.visible : visibleIndices(data);
  if(!searching || _homeTagFilterCacheKey !== searchSnap.key){
    renderHomeTagFilter(data,visible);
    _homeTagFilterCacheKey = searching ? searchSnap.key : homeSearchCacheKey(sortSettings);
  }
  const indices = filteredVisibleIndices(data,visible,searchSnap);
  if(typeof syncAppBarChrome === 'function')syncAppBarChrome(data);
  if(!indices.length){
    empty.style.display = 'block';
    if(!searching && typeof renderWeekOnHome === 'function')renderWeekOnHome();
    if(!searching && typeof queueNativeReminders === 'function')queueNativeReminders();
    const hasSearch = searching;
    const filterLabel = typeof describeActiveHomeFilters === 'function' ? describeActiveHomeFilters() : '';
    empty.classList.toggle('is-action',data.length > 0 && !sortSettings.showSnoozed && !hasSearch);
    if(hasSearch){
      appendHomeSearchActions(list,searchQuery.trim());
      empty.style.display = 'none';
    }else if(filterLabel){
      empty.innerHTML = `nothing matches ${escapeHtml(filterLabel)}<br><span class="empty-sub">tap to clear filters</span>`;
      empty.onclick = ()=>{
        if(typeof clearSharedFilters === 'function')clearSharedFilters();
        else if(typeof clearHomeFilters === 'function')clearHomeFilters();
        else{
          homeTopicFilter = 'all';
          homeLocationFilter = 'all';
        }
        render();
        if(typeof syncSharedFilterSurfaces === 'function')syncSharedFilterSurfaces('home');
      };
    }else if(data.length && !sortSettings.showSnoozed && !visible.length && data.some(h=>typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : (h.snoozedUntil && Date.now() < h.snoozedUntil))){
      empty.innerHTML = 'hidden for now<br><span class="empty-sub">tap to show</span>';
      empty.onclick = ()=>{
        saveSortSettings({...sortSettings,showSnoozed:true});
        syncSettingsControls();
        render();
      };
    }else if(data.length && !visible.length){
      const doneTasks = data.filter(h=>h.type === 'task' && isTaskDone(h)).length;
      empty.innerHTML = doneTasks && doneTasks === data.length
        ? 'all clear<br><span class="empty-sub">completed tasks stay searchable; use + to add what is next</span>'
        : 'nothing active<br><span class="empty-sub">use Calendar for scheduled items, or + to add a habit</span>';
    }else{
      empty.innerHTML = 'Tap + to get started<br><span class="empty-sub">Or tap here to try samples.</span>';
      empty.classList.add('is-action');
      setHomeEmptySamplesActive(true);
    }
    _homeListFingerprint = homeListFingerprint(Date.now(),data);
    if(!searching && typeof rememberHomeCardFace === 'function')rememberHomeCardFace(data);
    updateSortButton(true,data);
    restoreReadingPosition();
    if(typeof window.tingsFinishLaunch === 'function')window.tingsFinishLaunch();
    return;
  }
  empty.classList.remove('is-action');
  empty.style.display = 'none';

  const todayFirstActive = sortSettings.preset === 'todayFirst';
  // `searching` was computed above (before the quota bar) — search is habit
  // lookup, so skip week-plan chrome (blocked times, travel, day sections) and
  // render just matching habits, ranked by relevance.
  const deferAgenda = Boolean(o.deferAgenda);
  const weekMode = !deferAgenda && todayFirstActive
    && !searching
    && typeof buildWeekAgenda === 'function'
    && typeof homeDaySequence === 'function';
  // homeEarlyMap calls earlyReason per item, which in turn may invoke the
  // today agenda pipeline. Defer it on progressive renders — it is only used
  // to surface an "early" pill on cards that pulled forward, and that pill is
  // not part of the first paint.
  // Search is pure habit lookup — it never needs the "early" pill or any
  // agenda placement, so skip the planner pipeline entirely while searching
  // (homeEarlyMap calls earlyReason per item, which drives the today agenda).
  const earlyMap = (deferAgenda || searching) ? new Map() : homeEarlyMap(data,sortSettings);
  const visibleSet = new Set(indices);
  // Earliest today-timeline fill/scheduled row per breakable habit. The slider
  // belongs on that row only — not on later chunks, and not on a pinned/
  // leftover card that happens to render earlier in the DOM.
  const breakablePrimaries = new Map();
  const breakableCatchupShown = new Set();

  const noteBreakablePrimary = (realIdx,row)=>{
    if(realIdx == null || !row || !data[realIdx]?.breakable)return;
    const prev = breakablePrimaries.get(realIdx);
    if(!prev){
      breakablePrimaries.set(realIdx,row);
      return;
    }
    if(Number.isFinite(row.start) && Number.isFinite(prev.start) && row.start < prev.start){
      breakablePrimaries.set(realIdx,row);
    }
  };

  const isBreakableSliderRow = (realIdx,agendaRow)=>{
    const h = data[realIdx];
    if(!h || !h.breakable)return false;
    const primary = breakablePrimaries.get(realIdx);
    if(primary){
      if(!agendaRow)return false;
      // Start time uniquely identifies the today timeline instance (chunkIndex
      // alone collides across week days — every day can have chunkIndex 0).
      if(Number.isFinite(primary.start) && Number.isFinite(agendaRow.start)){
        return primary.start === agendaRow.start;
      }
      if(primary.chunkIndex != null && agendaRow.chunkIndex != null){
        return primary.chunkIndex === agendaRow.chunkIndex;
      }
      return primary === agendaRow;
    }
    // No today timeline placement (progressive paint, unplaced leftover, or
    // only later-day chunks because today is already full): allow one catch-up
    // slider on the first card we render for this habit.
    if(breakableCatchupShown.has(realIdx))return false;
    breakableCatchupShown.add(realIdx);
    return true;
  };

  const appendTarget = searching ? document.createDocumentFragment() : list;

  let hintAvailable = !searching && !document.body.classList.contains('replica-display-mode');
  // Today and tomorrow often show the same habit. Its activity strip is
  // identical within one render, and all strips share the same date labels.
  let trailDays;
  const trails = new Map();
  const appendHabitCard = (realIdx,agendaRow,earlyReasonText,dayBase = null,scheduleLinkReason = '')=>{
    let h = data[realIdx];
    const appointment=isLocalAppointment(h) && agendaRow ? appointmentOccurrence(h,agendaRow.scheduledDay || dateKey(agendaRow.start)) : null;
    if(appointment)h={...h,emoji:appointment.emoji,emojiBgColor:appointment.emojiBgColor};
    const event=isEventItem(h);
    const synced=isDeviceCalendarTask(h);
    const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
    const days = daysSince(h.lastLog);
    const c = habitColors(h,days);
    const cardScore = progressScore(h);
    const cardScoreTone = cardTone(h);
    const agendaPill = minimal
      ? (sortSettings.minimalShowAgendaTimeOnCards ? agendaCardPill(agendaRow,h,Date.now(),'time') : '')
      : agendaCardPill(agendaRow,h);
    const hasAgendaClock = Boolean(agendaPill) && !agendaPill.includes('icon-only');
    const cue = event ? eventCue(h,agendaRow,{hasClockPill:hasAgendaClock}) : cardCue(h);
    const showCue = minimal ? sortSettings.minimalShowCueOnCards !== false : sortSettings.showCueOnCards !== false;
    const weatherPill = weatherCardPill(agendaRow,h);
    const earlyPill = earlyCardPill(earlyReasonText || '');
    const showOrderPills = sortSettings.showOrderPillsOnCards !== false;
    const orderPill = (!minimal && showOrderPills && dayBase != null && typeof orderLinkPillHtml === 'function')
      ? orderLinkPillHtml(h.hid,dayBase,data)
      : '';
    const nowPill = (!minimal && showOrderPills && typeof doingNowPillHtml === 'function') ? doingNowPillHtml(h) : '';
    const scheduleLinkPill = (!minimal && showOrderPills && scheduleLinkReason)
      ? `<span class="context-pill schedule-link-blocked-pill" title="${escapeHtml(scheduleLinkReason)}"><i class="ti ti-link-off" aria-hidden="true"></i>linked</span>`
      : '';
    const accent = visualClassColor(cardScoreTone);
    const statusPill = (!event && !minimal && sortSettings.showStatusOnCards) ? cardStatusPill(cardScore,cardScoreTone,cue,accent) : '';
    const gatedEarlyPill = (!minimal && sortSettings.showEarlyOnCards) ? earlyPill : '';
    const agendaTimeHidden = agendaPill === '';
    const reminderPill = (!minimal && typeof nativeReminderCardPill === 'function') ? nativeReminderCardPill(h) : '';
    const appointmentPill = appointmentStatusPill(agendaRow);
    const context = minimal
      ? cardMeta(h,{forceRepetition:true,minimalOnly:true,appointmentOccurrence:appointment,suppressScheduled:!!agendaPill}) + appointmentPill
      : cardMeta(h,{appointmentOccurrence:appointment,extraPills:[appointmentPill,reminderPill,statusPill,gatedEarlyPill,weatherPill,orderPill,nowPill,scheduleLinkPill].filter(Boolean).join(''),suppressScheduled: agendaRow?.kind === 'scheduled' && !agendaTimeHidden});
    // Minimal hides dots unless opted in for minimal specifically
    // (minimalShowTrailOnCards, default off); full keeps its own toggle.
    // Tasks are one-off items and never show multi-day activity dots.
    const showTrail = minimal
      ? sortSettings.minimalShowTrailOnCards === true
      : sortSettings.showTrailOnCards !== false;
    if(!event && h.type !== 'task' && showTrail && !trails.has(realIdx)){
      trails.set(realIdx,cardTrail(h,trailDays ??= homeTrailDays()));
    }
    const trail = trails.get(realIdx) || '';
    const showBreakableSlider = !minimal && isBreakableSliderRow(realIdx,agendaRow);
    const timerRunning = typeof habitTimer !== 'undefined' && habitTimer && habitTimer.idx === realIdx;
    // Timer bar always shows while running — even on breakable crown cards —
    // so the user can see the session without opening detail.
    const sessionHtml = !event && (timerRunning || !showBreakableSlider) ? (minimal ? '' : cardSessionProgress(h,realIdx)) : '';
    // Minimal's visual row is trail-only when opted in — sliders/sessions stay
    // full-mode features (guarded below by !minimal).
    const visualHtml = minimal
      ? trail
      : (showBreakableSlider
        ? `${cardBreakableSlider(h)}${sessionHtml}`
        : (sessionHtml || trail));
    const isDoneTask = !event && h.type === 'task' && isTaskDone(h);
    const canTimer = typeof habitTimerEligible === 'function'
      ? habitTimerEligible(h)
      : (h.type !== 'zero' && !(h.type === 'task' && isTaskDone(h)));
    const timerAction = (timerRunning || (!minimal && canTimer))
      ? (timerRunning
        ? `<button class="swipe-action sa-timer" data-action="timer" aria-label="stop session"><i class="ti ti-player-stop" aria-hidden="true"></i>stop</button>`
        : `<button class="swipe-action sa-timer" data-action="timer" aria-label="start session"><i class="ti ti-player-play" aria-hidden="true"></i>session</button>`)
      : '';
    const snoozed = typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h) : Boolean(h.snoozedUntil && Date.now() < h.snoozedUntil);
    const isOverdueTask = !event && h.type === 'task' && h.eventTime == null && h.dueDate != null && daysUntil(h.dueDate) < 0;
    let cueHtml = escapeHtml(cue);
    if(hintAvailable && !agendaPill.includes('agenda-dropping') && !isOverdueTask && showCue && !event && !snoozed && !isDoneTask && !h.breakable &&
      !timerRunning && !h.tapStartsSession && !h.trackValue && h.type !== 'zero' &&
      (dayBase == null || dayBase === dayStart(Date.now())) && !completedToday(h)){
      hintAvailable = false;
      const progress = homeLogHintProgress(data);
      if(progress && !homeLogHintFinished(progress)){
        const action = h.type === 'task' ? 'complete' : 'log';
        const hint = `Tap the ${h.emoji ? 'emoji' : 'icon'} to ${action}`;
        const generic = ['Ready to start','Ready today','On track','Someday'].includes(cue);
        cueHtml = (generic ? '' : cueHtml) + `<span class="home-log-hint">${hint}</span>`;
      }
    }
    const snoozeAction = event ? '' : (snoozed
      ? `<button class="swipe-action sa-snooze" data-action="unsnooze" aria-label="show"><i class="ti ti-moon-off" aria-hidden="true"></i>show</button>`
      : `<button class="swipe-action sa-snooze" data-action="snooze" aria-label="snooze"><i class="ti ti-moon" aria-hidden="true"></i>snooze</button>`);
    const pinAction = minimal || synced ? '' : `<button class="swipe-action sa-pin" data-action="pin" aria-label="${h.pinned ? 'unpin' : 'pin'}"><i class="ti ${h.pinned ? 'ti-pinned-off' : 'ti-pin'}" aria-hidden="true"></i>${h.pinned ? 'unpin' : 'pin'}</button>`;
    const keepAction = h.sample
      ? `<button class="swipe-action sa-keep" data-action="keep" aria-label="keep sample"><i class="ti ti-check" aria-hidden="true"></i>keep</button>`
      : '';
    const activityAction = event ? '' : `<button class="swipe-action sa-activity" data-action="activity" aria-label="history"><i class="ti ti-history" aria-hidden="true"></i>history</button>`;
    const planAction = dayLogsHabitPlannable(h) || dayLogsHabitLoggable(h)
      ? `<button class="swipe-action sa-plan" data-action="plan" aria-label="plan or log"><i class="ti ti-calendar-plus" aria-hidden="true"></i><span>plan or log</span></button>`
      : '';
    const primaryLink = habitPrimaryLink(h);
    const linkAction = !minimal && primaryLink
      ? `<button class="swipe-action sa-open" data-action="open-link" aria-label="${primaryLink.kind === 'phone' ? 'call' : 'open'} ${escapeHtml(linkLabel(primaryLink))}"><i class="ti ${linkIconClass(primaryLink)}" aria-hidden="true"></i>${primaryLink.kind === 'phone' ? 'call' : 'open'}</button>`
      : '';
    const leftSwipeHtml = packSwipeActions(event
      ? [linkAction]
      : minimal
        ? [timerRunning ? timerAction : (h.sample ? keepAction : planAction), activityAction]
        : [timerAction, planAction, activityAction, linkAction, keepAction]);
    const nativeReminders = !minimal && window.TingsNative?.isNative && h.type !== 'zero' && typeof nativeReminderAnyOn === 'function';
    const reminderOn = nativeReminders && nativeReminderAnyOn(`item:${h.hid}`);
    const reminderAction = !nativeReminders ? ''
      : reminderOn
        ? `<button class="swipe-action sa-reminder" data-action="reminders-off" aria-label="turn off phone reminders"><i class="ti ti-bell-off" aria-hidden="true"></i>quiet</button>`
        : `<button class="swipe-action sa-reminder" data-action="reminders-on" aria-label="turn on phone reminders"><i class="ti ti-bell" aria-hidden="true"></i>remind</button>`;
    const rightSwipeHtml = packSwipeActions([
      snoozeAction,
      pinAction,
      reminderAction,
      synced ? '' : '<button class="swipe-action sa-nuke" data-action="nuke" aria-label="remove"><i class="ti ti-trash" aria-hidden="true"></i>remove</button>'
    ]);
    const canDrag = !minimal && dayBase != null && typeof isAgendaFillDraggable === 'function' && isAgendaFillDraggable(h,agendaRow);
    const dragHandle = canDrag
      ? `<button type="button" class="agenda-drag-handle" aria-label="drag to reorder" title="drag to reorder"><i class="ti ti-grip-vertical" aria-hidden="true"></i></button>`
      : '';

    const row = document.createElement('div');
    row.className = 'swipe-row' + (canDrag ? ' has-agenda-drag' : '');
    row._homeBoundIndex = realIdx;
    row.dataset.realIdx = realIdx;
    if(dayBase != null)row.dataset.dayBase = String(dayBase);
    if(agendaRow && Number.isFinite(agendaRow.start)){
      row.dataset.agendaStart = String(Math.round(agendaRow.start / 60000));
    }
    if(canDrag)row.dataset.agendaDraggable = '1';
    if(h.hid)row.dataset.hid = h.hid;
    if(agendaRow && agendaRow.occurrenceKey)row.dataset.occurrenceKey = agendaRow.occurrenceKey;
    if(agendaRow && agendaRow.scheduleOptionId)row.dataset.scheduleOptionId = agendaRow.scheduleOptionId;
    if(agendaRow && agendaRow.scheduledDay)row.dataset.scheduledDay = agendaRow.scheduledDay;
    if(agendaRow && Number.isFinite(agendaRow.chunkMinutes)){
      row.dataset.chunkMinutes = String(Math.round(agendaRow.chunkMinutes));
    }
    if(showBreakableSlider){
      const done = typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h) : 0;
      row.dataset.progressTarget = String(done);
      row.dataset.progressDirty = '0';
    }
    const isBreakable = showBreakableSlider;
    // Session grid class only when the bar owns the visual row (non-breakable).
    // Breakable stacks the timer bar under the crown inside the same visual.
    const hasSession = Boolean(sessionHtml) && !isBreakable;
    row.innerHTML = `
      <div inert class="swipe-actions swipe-actions-left">
        <div class="swipe-action-strip" role="group" aria-label="${event?'event links':'session, planning and history'}">
          ${leftSwipeHtml}
        </div>
      </div>
      <div inert class="swipe-actions swipe-actions-right">
        <div class="swipe-action-strip" role="group" aria-label="visibility and reminders">
          ${rightSwipeHtml}
        </div>
      </div>
      <div class="ting-card ${cardScoreTone}${event?' event-card':''}${snoozed?' snoozed':''}${isDoneTask?' is-done':''}${isBreakable?' breakable-card':''}${hasSession?' session-card':''}${timerRunning?' timer-running':''}${minimal?' minimal-card':''}" data-real="${realIdx}" style="--card-accent:${accent};">
        ${dragHandle}
        <${event?'span':'button'} class="pulse-btn ${h.emoji ? 'emoji-pulse' : ''}${normalizeEmojiBgColor(h.emojiBgColor) ? ' has-emoji-bg' : ''}" ${event?'aria-hidden="true"':`data-pulse="${realIdx}" aria-label="${h.tapStartsSession ? (timerRunning ? 'stop session for' : 'start session for') : (h.type === 'task' ? 'complete' : 'log')} ${escapeHtml(h.name)}, priority P${effectivePriority(h)}" data-log-label="${h.type === 'task' ? 'done' : 'log'}"`} style="${typeof emojiBgInlineStyle === 'function' ? emojiBgInlineStyle(h,c.bg,c.icon) : `background:${c.bg};color:${c.icon};`}">
          ${h.tapStartsSession && timerRunning ? '<i class="ti ti-player-stop" aria-hidden="true"></i>' : iconHtml(h,c)}
        </${event?'span':'button'}>
        <div class="ting-info${isBreakable ? ' has-breakable-progress' : ''}${hasSession ? ' has-session-progress' : ''}${visualHtml ? '' : ' no-trail'}">
          <div class="ting-main">
            <span class="ting-title">
              <span class="ting-name">${escapeHtml(h.name)}</span>
            </span>
            ${agendaPill}
          </div>
          ${(!minimal && isBreakable) ? ((appointmentPill || reminderPill || orderPill || nowPill || weatherPill) ? `<div class="ting-meta" aria-label="order">${appointmentPill}${reminderPill}${nowPill}${orderPill}${weatherPill}</div>` : '') : `${showCue ? `<div class="ting-cue">${cueHtml}</div>` : ''}
          <div class="ting-meta" aria-label="rhythm and plan">${context}</div>`}
          ${!visualHtml ? '' : `<div class="ting-visual">
            ${visualHtml}
          </div>`}
        </div>
        ${minimal || isBreakable || event ? '' : `<div class="card-actions" aria-label="habit actions">
          <button class="card-action-btn" data-action="activity" aria-label="activity" title="activity"><i class="ti ti-history" aria-hidden="true"></i></button>
          ${reminderOn ? `<button class="card-action-btn" data-action="reminders-off" aria-label="turn off phone reminders" title="turn off phone reminders"><i class="ti ti-bell-off" aria-hidden="true"></i></button>` : ''}
          <button class="card-action-btn" data-action="${snoozed ? 'unsnooze' : 'snooze'}" aria-label="${snoozed ? 'show' : 'snooze'}" title="${snoozed ? 'show' : 'snooze'}"><i class="ti ${snoozed ? 'ti-moon-off' : 'ti-moon'}" aria-hidden="true"></i></button>
          <button class="card-action-btn" data-action="nuke" aria-label="remove" title="remove"><i class="ti ti-trash" aria-hidden="true"></i></button>
        </div>`}
      </div>`;

    // The overdue cue already gives the exact number of days. Keep the flag
    // and its date tooltip, without repeating the number on the right.
    if(showCue && !event && h.type === 'task' && !snoozed && !isDoneTask &&
      h.eventTime == null && h.dueDate != null && daysUntil(h.dueDate) < 0){
      const due = row.querySelector('.ting-meta .due');
      const line = row.querySelector('.ting-cue');
      if(due && line){
        const flag = due.querySelector('.ti-flag');
        if(flag){
          flag.title = due.title;
          line.prepend(flag);
        }
        if(due.classList.contains('hard'))line.classList.add('past-deadline');
        due.remove();
      }
    }
    if(!minimal && !isBreakable)compactHomeCardMeta(row);
    appendTarget.appendChild(row);
    row.querySelector('[data-pulse]')?.addEventListener('click',onHomePulse);
    setupCardTap(row,realIdx);
    if(typeof setupEmojiLongPress === 'function')setupEmojiLongPress(row,realIdx,h);
    if(showBreakableSlider)setupBreakableCrown(row,realIdx);
    if(canDrag && typeof setupAgendaDragHandle === 'function')setupAgendaDragHandle(row,realIdx,dayBase);
  };

  if(deferAgenda){
    // IMMEDIATE FIRST PAINT — no planner work, homeAgendaRows, or homeEarlyMap.
    // A same-day plan cache normally avoids this compatibility list; it exists
    // for the first launch after install or after a placement-changing edit.
    list.classList.remove('is-progressive');
    const labels = {0:'today',1:'coming up',2:'coming up',3:'the rest'};
    // Calculate each category once. Stable sort keeps the existing order
    // within a group without scanning the full list for every comparison.
    const grouped = todayFirstActive && !searching;
    const fastOrder = indices.map(realIdx=>({
      realIdx,
      pinned:Number(Boolean(data[realIdx].pinned)),
      category:grouped ? todayCategory(data[realIdx],sortSettings) : 0
    })).sort((a,b)=>b.pinned-a.pinned || a.category-b.category);
    let fastCat = -1;
    let fastHeaderForPinned = false;
    fastOrder.forEach(({realIdx,category})=>{
      const h = data[realIdx];
      if(h.pinned){
        if(!fastHeaderForPinned){ appendSectionHeader(list,'pinned'); fastHeaderForPinned = true; }
        appendHabitCard(realIdx,null,'');
        return;
      }
      if(grouped){
        const cat = category === 1 ? 2 : category;
        if(cat !== fastCat){
          const label = labels[cat];
          if(label)appendSectionHeader(list,label);
          fastCat = cat;
        }
      }
      appendHabitCard(realIdx,null,'');
    });
  }else{
    list.classList.remove('is-progressive');
    if(weekMode){
    const week = (o.__optimizedWeek && o.__optimizedWeek.days)
      ? o.__optimizedWeek
      : buildWeekAgenda(data,sortSettings,7);
    _homeRenderedWeek = week;
    if(typeof syncAutoMarkChunkPlans === 'function')syncAutoMarkChunkPlans(data,week);
    const agendaMap = new Map();
    const scheduleOmissionByHid = new Map();
    const nowDate = new Date(week.days.find(day=>day.isToday)?.dayBase ?? Date.now());
    const tomorrowBase = new Date(nowDate.getFullYear(),nowDate.getMonth(),nowDate.getDate() + 1).getTime();
    const dayPlans = week.days.map(day=>{
      for(const omission of day.linkOmissions || []){
        if(omission && omission.subjectHid && !scheduleOmissionByHid.has(omission.subjectHid)){
          scheduleOmissionByHid.set(omission.subjectHid,omission.reason || 'linked placement could not be honored');
        }
      }
      // A just-logged habit must leave today's timeline at once, even when we
      // repaint from a stale/cached week still mounted while the planner
      // re-solves asynchronously. Drop any fill/scheduled row whose habit is
      // already done for this day BEFORE sequence building, so travel legs only
      // chain around still-due habits. A partially-logged breakable is NOT
      // completedOnDay (progress < total), so it correctly stays due.
      const rawTimeline = Array.isArray(day.timeline) ? day.timeline : [];
      let displayTimeline = rawTimeline;
      if(typeof agendaRowsAfterCompletions === 'function'){
        const kept = new Set();
        const byIndex = new Map();
        rawTimeline.forEach(row=>{
          if((row.kind !== 'fill' && row.kind !== 'scheduled') || row.i == null)return;
          if(!byIndex.has(row.i))byIndex.set(row.i,[]);
          byIndex.get(row.i).push(row);
        });
        for(const [idx,rows] of byIndex){
          for(const row of agendaRowsAfterCompletions(data[idx],rows,day.dayBase))kept.add(row);
        }
        displayTimeline = rawTimeline.filter(row=>
          (row.kind !== 'fill' && row.kind !== 'scheduled') || row.i == null || kept.has(row));
      }else if(typeof completedOnDay === 'function'){
        displayTimeline = rawTimeline.filter(r=>{
          if(r.kind !== 'fill' && r.kind !== 'scheduled')return true;
          if(r.i == null)return true;
          const h = data[r.i];
          return !(h && completedOnDay(h,day.dayBase));
        });
      }
      const seq = homeDaySequence(
        displayTimeline === rawTimeline ? day : { ...day, timeline: displayTimeline },
        sortSettings, { visibleSet }
      );
      // Preserve complete day sequences for Calendar, audit/export, and reminders.
      // Home shows only the first two timelines, but later occurrences and
      // their travel context stay available to those consumers.
      day.homeDisplayedTimeline = seq.filter(row=>row.kind === 'travel'
        || ((row.kind === 'fill' || row.kind === 'scheduled') && row.i != null));
      for(const row of seq){
        if((row.kind === 'fill' || row.kind === 'scheduled') && row.i != null){
          if(!agendaMap.has(row.i))agendaMap.set(row.i,row);
          if(day.isToday)noteBreakablePrimary(row.i,row);
        }
      }
      return {day,seq};
    });

    const pinnedIndices = indices.filter(i=>data[i].pinned);
    if(pinnedIndices.length)appendSectionHeader(list,'pinned');
    pinnedIndices.forEach(realIdx=>{
      const agendaRow = agendaMap.get(realIdx);
      const cat = todayCategory(data[realIdx],sortSettings);
      const earlyText = (cat === 2 && earlyMap.get(realIdx) && agendaMap.has(realIdx)) ? earlyMap.get(realIdx) : '';
      appendHabitCard(realIdx,agendaRow,earlyText);
    });

    const weekTodayHids = (()=>{
      const todayPlan = dayPlans.find(p=>p.day.isToday);
      if(!todayPlan)return [];
      return todayPlan.seq
        .filter(row=>(row.kind === 'fill' || row.kind === 'scheduled') && row.i != null)
        .map(row=>data[row.i]?.hid)
        .filter(Boolean);
    })();

    dayPlans.forEach(({day,seq})=>{
      // Today still needs its header when the morning window has closed and
      // nothing remains on the timeline — otherwise the missed pill has
      // nowhere to attach.
      // Only the next two days show a timeline on Home. The mounted plan
      // retains all seven days for Calendar, reminders, and refinement.
      if(day.dayBase > tomorrowBase)return;
      if(!seq.length && !day.isToday
        && !collectUnplacedAgendaItemsForDay(data,sortSettings,day.dayBase).length)return;
      appendSectionHeader(list,homeWeekDayLabel(day,nowDate.getTime()),day,day.isToday ? weekTodayHids : null,data);
      for(let i = 0;i < seq.length;){
        const row = seq[i];
        if(row.kind === 'travel'){
          if(homeExtraRowVisible(row.start)){
            const destination=seq.slice(i+1).find(next=>next.kind!=='travel' && next.start===row.end && next.locationId===row.to);
            appendHomeExtraTravel(list,row.from,row.to,row.start,destination,day.dayKey);
          }
          i += 1;
          continue;
        }
        if(row.kind === 'blocked'){
          const {blocks,nextIdx} = consumeBlockedRun(seq,i);
          if(homeExtraRowVisible(blocks[0].start)){
            const groupKey = `${day.dayKey}:${blocks[0].start}:${blocks.length}:${blocks.map(b=>b.label||'').join('|')}`;
            appendHomeBlockedGroup(list,blocks,groupKey);
          }
          i = nextIdx;
          continue;
        }
        i += 1;
        if(row.kind !== 'fill' && row.kind !== 'scheduled')continue;
        // Pinned cards also render here — in their natural time slot — so the
        // travel/blocked cards around them keep their context. They still
        // appear in the separate pinned section above via the pre-pass.
        const cat = todayCategory(data[row.i],sortSettings);
        const earlyText = (day.isToday && cat === 2 && earlyMap.get(row.i)) ? earlyMap.get(row.i) : '';
        appendHabitCard(row.i,row,earlyText,day.dayBase);
      }
    });

    // Coming up combines later assignments and unplaced due/upcoming work.
    // Show each item once here, and omit items already on Today or Tomorrow.
    const nearAssigned = new Set(dayPlans
      .filter(({day})=>day.dayBase <= tomorrowBase)
      .flatMap(({seq})=>seq.filter(row=>row.kind === 'fill' || row.kind === 'scheduled').map(row=>row.i)));
    const leftovers = indices.filter(i=>!data[i].pinned && !nearAssigned.has(i));
    for(const [key,label] of [[2,'coming up'],[3,'the rest']]){
      const group = leftovers.filter(i=>(todayCategory(data[i],sortSettings) === 3 ? 3 : 2) === key);
      if(!group.length)continue;
      appendSectionHeader(list,label);
      group.forEach(realIdx=>{
        // The next later-day placement supplies date/time context, while the
        // full recurring timeline remains available in the calendar.
        const agendaRow = key === 2 ? agendaMap.get(realIdx) : null;
        appendHabitCard(realIdx,agendaRow,'',null,scheduleOmissionByHid.get(data[realIdx]?.hid) || '');
      });
    }
  }else{
    // Search results don't place on the agenda — skip homeAgendaRows (planner)
    // and auto-mark sync so each keystroke is just a cheap filter + rank.
    const agendaRows = searching ? [] : homeAgendaRows(data);
    if(!searching && todayFirstActive){
      _homeClassicAgendaDay = {dayBase:dayStart(Date.now()),timeline:agendaRows};
    }
    if(!searching && typeof syncAutoMarkChunkPlans === 'function'){
      syncAutoMarkChunkPlans(data,{days:[{dayBase:dayStart(Date.now()),timeline:agendaRows}]});
    }
    const agendaMap = new Map();
    const agendaOrder = new Map();
    const chunksByIndex = new Map();
    agendaRows.forEach((row,pos)=>{
      if(!agendaMap.has(row.i))agendaMap.set(row.i,row);
      if(!agendaOrder.has(row.i))agendaOrder.set(row.i,pos);
      if(!chunksByIndex.has(row.i))chunksByIndex.set(row.i,[]);
      chunksByIndex.get(row.i).push(row);
      noteBreakablePrimary(row.i,row);
    });
    // An upcoming item is pulled into "today" only when it BOTH passes the
    // do-early gate (allowed today + flexibility + its target day is over-loaded)
    // AND earns an agenda row today. If it loses its slot to capacity it falls
    // back to its original "upcoming" section, so the list never promises time
    // the day cannot give and the card never shows an "early" pill it can't honour.
    const earlyToday = i => Boolean(earlyMap.get(i)) && agendaMap.has(i);
    const renderIndices = todayFirstActive && !searching ? [...indices].sort((a,b)=>{
      // Pinned cards are NOT sorted to the top here — they render in their
      // natural time/category position so the timeline stays time-ordered.
      // A separate pinned-section pre-pass below mirrors week view.
      const catA = todayCategory(data[a],sortSettings);
      const catB = todayCategory(data[b],sortSettings);
      const dispA = (catA === 0 || (catA === 2 && earlyToday(a))) ? 0 : catA === 1 ? 2 : catA;
      const dispB = (catB === 0 || (catB === 2 && earlyToday(b))) ? 0 : catB === 1 ? 2 : catB;
      if(dispA !== dispB)return dispA - dispB;
      if(dispA === 0){
        const posA = agendaOrder.get(a), posB = agendaOrder.get(b);
        if(posA != null || posB != null){
          if(posA == null)return 1;
          if(posB == null)return -1;
          return posA - posB;
        }
      }
      return indices.indexOf(a) - indices.indexOf(b);
    }) : indices;
    let sectionCat = -1;
    // True once a "today" section header has been appended in this loop. The
    // fallback below (missed/free-time pill on an otherwise empty today) must
    // only fire when NO today section rendered — checking `sectionCat !== 0`
    // instead was wrong: if today items render and overdue items follow,
    // sectionCat ends on the overdue key and the fallback prepended a SECOND
    // "today" header above the pinned section.
    let todaySectionRendered = false;
    let prevTodayLocId = null;

    // Precompute: should today's first location-bearing item be preceded by a
    // synthetic "from current location" leg? Mirrors what homeDaySequence
    // inserts at the top of today for the week branch — when the user has a
    // live GPS fix that isn't inside any saved location, the regular seed
    // (currentLocationId → nearest saved) would mis-anchor the first leg.
    // Returning CURRENT_COORD_ID here lets the existing prevTodayLocId check
    // render the leg via appendHomeExtraTravel (which routes the synthetic id
    // through travelFromCurrent's movement-thresholded cache).
    let currentCoordSeed = null;
    if(todayFirstActive && !searching
      && typeof currentCoordLocation === 'function'
      && typeof isCurrentCoordAwayFromSaved === 'function'
      && typeof CURRENT_COORD_ID !== 'undefined'
      && typeof CURRENT_COORD_TRAVEL_CARD_MIN_METRES !== 'undefined'){
      const here = currentCoordLocation();
      if(here && isCurrentCoordAwayFromSaved()){
        const registry = locationOptions();
        for(const seedIdx of renderIndices){
          const sh = data[seedIdx];
          if(!sh)continue;
          const scat = todayCategory(sh,sortSettings);
          const sEarly = scat === 2 && earlyToday(seedIdx);
          if(scat !== 0 && !sEarly)continue;
          const sRow = agendaMap.get(seedIdx);
          const sLoc = cardLocationId(sh,sRow);
          if(!sLoc)continue;
          const sTo = locationById(sLoc,registry);
          if(!sTo)continue;
          if(haversineMetres(here.lat,here.lng,sTo.lat,sTo.lng) >= CURRENT_COORD_TRAVEL_CARD_MIN_METRES){
            currentCoordSeed = CURRENT_COORD_ID;
          }
          break; // first location-bearing today item decides; stop scanning
        }
      }
    }

    const todayHids = (!searching && todayFirstActive)
      ? [...new Set(agendaRows
        .filter(row=>(row.kind === 'fill' || row.kind === 'scheduled')
          && row.i != null && data[row.i])
        .map(row=>data[row.i].hid)
        .filter(Boolean))]
      : [];

    // Pinned-section pre-pass: pinned cards render up here (separate section,
    // mirrors week view) AND again below in their natural timeline slot so
    // travel/blocked cards around them keep their context.
    const pinnedTodayIndices = renderIndices.filter(i=>data[i].pinned);
    if(pinnedTodayIndices.length){
      appendSectionHeader(appendTarget,'pinned');
      pinnedTodayIndices.forEach(realIdx=>{
        const agendaRow = agendaMap.get(realIdx);
        const cat = todayCategory(data[realIdx],sortSettings);
        const earlyText = (cat === 2 && earlyMap.get(realIdx) && agendaMap.has(realIdx)) ? earlyMap.get(realIdx) : '';
        appendHabitCard(realIdx,agendaRow,earlyText);
      });
    }

    renderIndices.forEach(realIdx=>{
      const h = data[realIdx];
      const cat = todayFirstActive ? todayCategory(h,sortSettings) : -1;
      const isEarlyToday = todayFirstActive && cat === 2 && earlyToday(realIdx);
      const inTodaySection = !searching && todayFirstActive && (cat === 0 || isEarlyToday);

      if(!searching && todayFirstActive){
        const sectionKey = isEarlyToday ? 0 : cat === 1 ? 2 : cat;
        if(sectionKey !== sectionCat){
          const labels = {0:'today',1:'coming up',2:'coming up',3:'the rest'};
          const label = labels[sectionKey];
          const dayCtx = label === 'today'
            ? {dayBase:dayStart(Date.now()),isToday:true,dayKey:todayIso(),timeline:agendaRows}
            : null;
          if(label)appendSectionHeader(list,label,dayCtx,label === 'today' ? todayHids : null,data);
          sectionCat = sectionKey;
          if(label === 'today')todaySectionRendered = true;
          if(sectionKey !== 0)prevTodayLocId = null;
        }
      }

      // Every independently scheduled occurrence (and every breakable chunk)
      // gets its own natural timeline card. The pinned pre-pass remains one.
      if(inTodaySection){
        const chunkRows = chunksByIndex.get(realIdx);
        if(chunkRows && chunkRows.length > 1){
          if(prevTodayLocId === null && currentCoordSeed)prevTodayLocId = currentCoordSeed;
          chunkRows.forEach((chunkRow,ci)=>{
            const cLocId = cardLocationId(h,chunkRow);
            if(prevTodayLocId && cLocId && prevTodayLocId !== cLocId){
              const travelTs = homeTravelLeaveByMs(prevTodayLocId,cLocId,chunkRow.start);
              if(homeExtraRowVisible(travelTs))appendHomeExtraTravel(list,prevTodayLocId,cLocId,travelTs,{...chunkRow,h},todayIso());
            }
            prevTodayLocId = cLocId || prevTodayLocId;
            const earlyText = (cat === 2 && earlyMap.get(realIdx)) ? earlyMap.get(realIdx) : '';
            appendHabitCard(realIdx,chunkRow,ci === 0 ? earlyText : '',dayStart(Date.now()));
          });
          return;
        }
      }

      const agendaRow = agendaMap.get(realIdx);
      const locId = cardLocationId(h,agendaRow);
      if(inTodaySection && prevTodayLocId === null && currentCoordSeed && locId){
        prevTodayLocId = currentCoordSeed;
      }
      if(inTodaySection && prevTodayLocId && locId && prevTodayLocId !== locId){
        const travelTs = homeTravelLeaveByMs(
          prevTodayLocId,
          locId,
          agendaRow && Number.isFinite(agendaRow.start) ? agendaRow.start : NaN
        );
        if(homeExtraRowVisible(travelTs))appendHomeExtraTravel(list,prevTodayLocId,locId,travelTs,{...agendaRow,h},todayIso());
      }
      if(inTodaySection)prevTodayLocId = locId || prevTodayLocId;

      appendHabitCard(
        realIdx,
        agendaRow,
        (!searching && cat === 2 && earlyToday(realIdx)) ? earlyMap.get(realIdx) : '',
        inTodaySection ? dayStart(Date.now()) : null
      );
    });
    if(!searching && todayFirstActive && !todaySectionRendered){
      const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
      // Minimal mode uses this fallback too — the missed pill renders there —
      // but skips the capacity tap wiring and the free-time pill, matching the
      // trimmed day headers above.
      {
        const _snap = loadTodaySuggested();
        if(!_droppedDayBaseline && _snap.prevProjection){
          _droppedDayBaseline = _snap.prevProjection;
          _droppedDayBaselineDay = todayIso();
        }
        const _hasMissedEvidence = Object.entries(_snap.expectations || {})
          .some(([day,entry])=>day === todayIso() && entry && Array.isArray(entry.hids) && entry.hids.length);
        const _hasExpiredDueCandidate = data.some(h=>h && h.hid
          && !completedToday(h) && todayCategory(h,sortSettings) === 1);
        const _hasClosedOpportunityCandidate = data.some(h=>h && h.hid
          && !completedToday(h)
          && (!hasDaySchedule(h) || isDateEligibleForHabit(h,Date.now()))
          && !occurrenceStillDoableToday(h,Date.now()));
        // The header is only a mount point here. attachDroppedIndicator applies
        // the strict planner-backed verdict and may decide no pill is due.
        if(Object.keys(_snap.hids).length > 0 || _droppedDayBaseline
          || _hasMissedEvidence || _hasExpiredDueCandidate || _hasClosedOpportunityCandidate){
          const header = document.createElement('div');
          header.className = 'section-header';
          header.dataset.label = 'today';
          const labelEl=document.createElement('span');
          labelEl.className='section-header-label';
          labelEl.textContent='today';
          header.appendChild(labelEl);
          const dayContext={dayBase:dayStart(Date.now()),isToday:true,dayKey:todayIso(),timeline:agendaRows};
          if(!minimal)setupDayCapacityHeader(header,dayStart(Date.now()),false);
          attachWeatherIndicator(header,dayContext);
          if(!minimal)attachFreeTimeIndicator(header,dayContext);
          attachDroppedIndicator(header,list,todayHids,data);
          if(header.classList.contains('has-dropped') || header.classList.contains('has-pill')
            || (plannerProjectionPending() && collectUnplacedAgendaItems(data,sortSettings,[]).length)){
            list.prepend(header);
          }
        }
      }
    }
  }
  } // end of the `else` (non-deferred) branch

  if(searching){
    list.appendChild(appendTarget);
    appendHomeSearchActions(list,searchQuery.trim());
  }else appendHomeSamplesLink(list);

  // At roughly fifty cards, fully laying out a new feed starts to cost
  // more than one frame. Restoring a reading anchor always needs real heights.
  list.classList.toggle('estimate-row-heights',!readingPosition && list.childElementCount > 50);

  // Fresh headers may already sit stuck at the viewport top (background
  // refresh mid-scroll) — set their tone before the next scroll tick.
  if(!searching){
    list.querySelectorAll('.section-header.has-context').forEach(fitDayHeaderChips);
    updateStuckSectionHeaders();
  }

  if(!searching && typeof renderWeekOnHome === 'function')renderWeekOnHome();
  if(typeof renderOverview === 'function' && _homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)
    && _homeRenderedWeek !== _overviewSyncedWeekRef){
    const paneEl = document.querySelector('.pane-overview');
    const overviewSheetEl = document.getElementById('overview-sheet');
    const filterSheetOpen = Boolean(document.getElementById('calendar-filter-sheet')?.classList.contains('open'));
    const overviewVisible = (paneEl && paneEl.getBoundingClientRect().width > 0)
      || Boolean(overviewSheetEl && overviewSheetEl.classList.contains('open'));
    if(overviewVisible && !filterSheetOpen && !document.querySelector('.overview-sheet.scrolling, .pane-overview.scrolling')){
      _overviewSyncedWeekRef = _homeRenderedWeek;
      const scroller = paneEl && paneEl.getBoundingClientRect().width > 0
        ? paneEl : document.querySelector('#overview-sheet .overview-sheet');
      const prevTop = scroller ? scroller.scrollTop : 0;
      renderOverview();
      if(scroller && prevTop)scroller.scrollTop = prevTop;
    }
  }
  if(!searching && typeof queueNativeReminders === 'function')queueNativeReminders();
  if(typeof scheduleHouseholdAgendaPublish === 'function' && _homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)){
    scheduleHouseholdAgendaPublish(_homeRenderedWeek);
  }
  if(!searching && typeof refreshSlippedSheet === 'function')refreshSlippedSheet();
  _homeListFingerprint = homeListFingerprint(Date.now(),data);
  if(!searching && typeof rememberHomeCardFace === 'function')rememberHomeCardFace(data);
  if(typeof syncHomeSelectDom === 'function')syncHomeSelectDom();
  updateSortButton(true,data);
  restoreReadingPosition();
  if(typeof window.tingsFinishLaunch === 'function')window.tingsFinishLaunch();
  return true;
}

// PURE: lightweight freshness key for the home list. Used to skip background
// re-renders when nothing that affects order/pills/travel has changed — avoids
// wiping #list (and the visual jitter that causes) on GPS ticks, travel-cache
// writes that didn't move numbers, and the while-open refresh loop.
