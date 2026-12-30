// Keep small trigger radii responsive without replanning on every GPS jitter.
function opportunityProximitySignature(data,settings,coord){
  if(!coord || settings.pinnedLocationId)return '';
  return data.filter(h=>isOpportunityHabit(h) && opportunityTrigger(h) === 'location').map(h=>{
    const resolved = typeof habitDisplayLocationIds === 'function'
      ? habitDisplayLocationIds(h,settings.locations)
      : [...(h.locationIds || []),...(h.scheduleOptions || []).map(option=>option.locationId)];
    const ids = new Set(resolved);
    return (settings.locations || []).filter(loc=>ids.has(loc.id)).map(loc=>
      haversineMetres(coord.lat,coord.lng,loc.lat,loc.lng) <= opportunityRadius(h) ? '1' : '0').join('');
  }).join(',');
}

function homeListFingerprint(now = Date.now(),dataOverride = null){
  const data = Array.isArray(dataOverride) ? dataOverride : (typeof load === 'function' ? load() : []);
  const s = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const loc = typeof currentLocationId === 'function' ? currentLocationId() : null;
  const travel = s.travel || {};
  const travelSig = Object.keys(travel).sort().map(k=>{
    const e = travel[k] || {};
    return `${k}:${e.seconds || 0}:${e.provider || ''}`;
  }).join('|');
  // Live-coord freshness — only changes when the user has crossed a coarse
  // ~100m bucket or the current-coord travel cache updated (e.g., an OSRM
  // result refined a haversine floor). Skips renders for sub-bucket GPS
  // jitter so the list doesn't thrash on every watch tick.
  const coord = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
  const coordSig = coord
    ? `${Math.round(coord.lat * 1000)},${Math.round(coord.lng * 1000)}`
    : '';
  const currentEdgeSig = typeof currentCoordEdgeSignature === 'function' ? currentCoordEdgeSignature() : '';
  const habitSig = data.map(h=>[
    h.name, h.emoji || '', h.emojiBgColor || '', h.type, h.lastLog, h.dueDate, h.eventTime,
    h.pinned ? 1 : 0, h.snoozedUntil || '', (h.snoozedDates || []).join(','),
    (h.locationIds || []).join(','),
    (h.locationTypes || []).join(','),
    h.durationMinutes, h.priority, habitEarlyWindowDays(h), habitDelayAllowanceDays(h),
    h.breakable ? 1 : 0,
    h.minChunkMinutes || '',
    h.minGapMinutes || '',
    typeof breakableProgressMinutes === 'function' ? breakableProgressMinutes(h) : 0,
    h.allowedTimeStart, h.allowedTimeEnd,
    h.allowedTimeFixedStart,
    JSON.stringify(h.appointment || null),
    h.allowedTimeStartAnchor || '', h.allowedTimeStartOffsetMin || 0,
    h.allowedTimeEndAnchor || '', h.allowedTimeEndOffsetMin || 0,
    (h.allowedWeekdays || []).join(','),
    (h.preferredWeekdays || []).join(',')
  ].join('~')).join(';');
  return [
    Math.floor(now / 60000),
    loc || '',
    s.pinnedLocationId || '',
    s.lastKnownLocationId || '',
    s.preset || '',
    s.agendaOptimizer ? 1 : 0,
    s.showSnoozed ? 1 : 0,
    typeof searchQuery === 'string' ? searchQuery : '',
    typeof filterValueSignature === 'function' ? filterValueSignature(homeTopicFilter) : String(homeTopicFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homeLocationFilter) : String(homeLocationFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homeTypeFilter) : String(homeTypeFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homeWhenFilter) : String(homeWhenFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homePriorityFilter) : String(homePriorityFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homeDurationFilter) : String(homeDurationFilter || ''),
    typeof filterValueSignature === 'function' ? filterValueSignature(homeTraitFilter) : String(homeTraitFilter || ''),
    travelSig,
    coordSig,
    opportunityProximitySignature(data,s,coord),
    currentEdgeSig,
    habitSig,
    (typeof habitTimer !== 'undefined' && habitTimer) ? `timer:${habitTimer.idx}:${habitTimer.startedAt}` : '',
    JSON.stringify(s.cancelledBlocks || {}),
    JSON.stringify(s.blockedTimeOverrides || {}),
    JSON.stringify(s.availabilityOverrides || {}),
    JSON.stringify(s.availabilityMinutes || []),
    JSON.stringify(s.blockedTimes || []),
    s.prayerMethod || '', s.prayerMadhab || '',
    typeof missedHideSignature === 'function' ? missedHideSignature(now) : ''
  ].join('\n');
}

let _homeListFingerprint = '';
let _homeCardFaceSignature = '';
let _homeRenderedWeek = null;
let _optimizerHomeRequestKey = '';
let _optimizerHomeRequestToken = 0;
let _optimizerHomeWorkerInFlight = false;
let _optimizerHomeRenderPromise = null;
let _optimizerHomeRenderError = null;
let _optimizerHomeReadyKey = '';
let _optimizerHomeReadyWeek = null;
let _optimizerHomeReadyDirtyKey = '';
let _optimizerHomeRefinementKey = '';
let _optimizerHomeRefinementDoneKey = '';
let _optimizerHomeRefinementToken = 0;
let _optimizerHomeRefinementPass = 0;
let _optimizerHomeRefinementRetryTimer = null;
let _optimizerHomeRefinementIdleTimer = null;
let _optimizerHomeRefinementIdleCallback = false;
let _optimizerHomeRefinementTrackedDirty = '';
let _optimizerHomeProvenDayKeys = new Set();
let _idlePlannerRefreshTimer = null;
let _homeEarlyMapCache = {key:'',map:null};

// PURE: translate optimizer/runtime provenance into one quiet home-header cue.
// "Optimal" is deliberately reserved for a GLPK proof. A refined feasible
// result is the best plan found in the deeper budget, but is not mislabeled as
// mathematically optimal.
function homePlannerRuntimeState(week = _homeRenderedWeek){
  const settings = (typeof sortSettings !== 'undefined' && sortSettings)
    || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const exact = Boolean(settings && settings.agendaOptimizer)
    && !(typeof agendaPlannerForcedFast === 'function' && agendaPlannerForcedFast());
  if(!exact)return {state:'hidden',label:'',detail:'Fast graph planner selected',running:false};
  if(_optimizerHomeRequestKey){
    return {
      state:'planning',label:'planning',running:true,
      detail:'The planner is building a new agenda; the visible plan may still change.'
    };
  }
  if(_optimizerHomeRefinementKey){
    return {
      state:'refining',label:'refining',running:true,
      detail:'The planner is refining the current feasible agenda in the background.'
    };
  }
  if(!week || !Array.isArray(week.days)){
    return {state:'planning',label:'planning',running:true,detail:'The planner is preparing the agenda.'};
  }
  let refinementFinished = Boolean(week.refined);
  try{
    const liveRefinementKey = `${dateKey(Date.now())}\n${homePlannerDirtyKey(load())}`;
    refinementFinished = refinementFinished || _optimizerHomeRefinementDoneKey === liveRefinementKey;
  }catch(_){ /* provenance remains usable without storage access */ }
  const status = week.plannerSolveStatus || (week.optimized ? 'feasible' : 'fallback');
  if(week.optimized && status === 'optimal'){
    return {
      state:'optimal',label:'optimal',running:false,
      detail:'The planner proved the fixed-item agenda optimal; breakable gap fill and route reconciliation are complete.'
    };
  }
  if(week.optimized && refinementFinished){
    return {
      state:'refined',label:'refined',running:false,
      detail:'Background refinement finished with the best feasible agenda found; optimality was not proved.'
    };
  }
  if(week.optimized && status === 'feasible'){
    return {
      state:'feasible',label:'feasible',running:false,
      detail:'A valid agenda is ready, but optimality was not proved within the foreground time budget.'
    };
  }
  return {
    state:'fallback',label:'fallback',running:false,
    detail:'The planner did not return a usable result for every day, so part or all of this agenda used the fast fallback.'
  };
}

// WRITE: status changes often preserve every placement, so update the tiny cue
// without forcing a list repaint or moving the card currently being read.
function applyHomePlannerStatusIndicator(button,state = homePlannerRuntimeState()){
  if(!button)return;
  button.hidden = !state || state.state === 'hidden';
  if(button.hidden)return;
  button.dataset.plannerState = state.state;
  button.title = state.detail;
  button.setAttribute('aria-label',`agenda ${state.label}: ${state.detail}`);
  if(button.classList.contains('capacity-planner-state')){
    button.textContent = state.label;
  }
}

function syncHomePlannerStatusIndicators(){
  if(typeof document === 'undefined')return;
  const state = homePlannerRuntimeState();
  document.querySelectorAll('.planner-state-indicator').forEach(button=>{
    applyHomePlannerStatusIndicator(button,state);
  });
}

// PURE: the visible scheduling result, without solver bookkeeping. Comparing
// this after a background solve lets the current DOM stay mounted when GLPK
// returns the same days, order, and times as the plan already on screen.
function homeAgendaPlanSignature(week,data = (typeof load === 'function' ? load() : [])){
  if(!week || !Array.isArray(week.days))return '';
  return week.days.map(day=>{
    const rows = Array.isArray(day.timeline) ? day.timeline : [];
    const rowSig = rows.map(row=>{
      const h = row && row.i != null ? data[row.i] : null;
      return [
        row && row.kind || '',
        h && h.hid || '',
        Number.isFinite(Number(row && row.start)) ? Math.round(Number(row.start) / 60000) : '',
        Number.isFinite(Number(row && row.end)) ? Math.round(Number(row.end) / 60000) : '',
        row && row.from || '',
        row && row.to || '',
        row && row.locationId || '',
        row && row.label || '',
        row && row.chunkMinutes != null ? Math.round(Number(row.chunkMinutes) || 0) : ''
      ].join('~');
    }).join(';');
    return `${day.dayKey || dateKey(day.dayBase)}:${rowSig}`;
  }).join('\n');
}

// PURE: quality tuple for accepting a background refinement. Preserve placed
// critical and pinned occurrences, today's commitments, and total week work.
// In-progress or imminent rows may only be extended. Flexible occurrences
// can change days when the new date is eligible and all their work survives.
function homeAgendaRefinementQuality(week,data,settings){
  const days = week && Array.isArray(week.days) ? week.days : [];
  const required = new Map();
  let p0BreakableMinutes = 0;
  let weekP0BreakableMinutes = 0;
  let totalFillMinutes = 0;
  let weekTotalFillMinutes = 0;
  let overdueMinutes = 0;
  let travelSeconds = 0;
  const activeRows = [];
  const todayMinutes = new Map();
  const movableToday = new Set();
  const fixedOccurrences = new Map();
  const now = Date.now();
  const todayBase = days[0]?.dayBase ?? dayStart(now);
  const linkedToday = new Set(plannerOrderConstraintsForDay(todayBase)
    .flatMap(edge=>[edge.beforeHid,edge.afterHid]));
  for(let dayOffset = 0;dayOffset < days.length;dayOffset += 1){
    const rows = Array.isArray(days[dayOffset].timeline) ? days[dayOffset].timeline : [];
    const occurrenceOrdinals = new Map();
    for(const row of rows){
      if(!row)continue;
      if(row.kind === 'travel'){
        travelSeconds += Number(row.seconds)
          || Math.max(0,(Number(row.end) - Number(row.start)) / 1000);
        continue;
      }
      if(row.kind !== 'fill' || row.i == null)continue;
      const h = data[row.i];
      if(!h)continue;
      const minutes = Math.max(0,(Number(row.end) - Number(row.start)) / 60000);
      weekTotalFillMinutes += minutes;
      const priority = typeof effectivePriority === 'function'
        ? effectivePriority(h) : Math.max(0,Math.min(5,Number(h.priority) || 2));
      if(priority === 0 && h.breakable){
        weekP0BreakableMinutes += minutes;
        if(dayOffset === 0)p0BreakableMinutes += minutes;
      }
      const pinned = plannerPinnedDayBase(h,settings || {},todayBase) != null;
      if(!h.breakable){
        if(!fixedOccurrences.has(row.i))fixedOccurrences.set(row.i,[]);
        fixedOccurrences.get(row.i).push({dayBase:days[dayOffset].dayBase ?? dayStart(row.start),minutes,
          optionId:row.scheduleOptionId || null});
      }
      if(dayOffset === 0){
        totalFillMinutes += minutes;
        todayMinutes.set(row.i,(todayMinutes.get(row.i) || 0)+minutes);
        if(priority > 0 && !pinned && !linkedToday.has(h.hid) && !isOpportunityHabit(h)
          && !rhythmFillsEveryEligibleDay(h) && isMovableWeekCandidate({h},todayBase)){
          movableToday.add(row.i);
        }
      }
      if((priority === 0 && !h.breakable) || pinned
        || (dayOffset === 0 && !h.breakable && !movableToday.has(row.i))){
        const ordinal = (occurrenceOrdinals.get(row.i) || 0) + 1;
        occurrenceOrdinals.set(row.i,ordinal);
        const occurrence = row.occurrenceKey || `${row.i}:occurrence-${ordinal}`;
        const key = `${dayOffset}:${occurrence}`;
        required.set(key,(required.get(key) || 0) + minutes);
      }
      const urgency = typeof weekUrgency === 'function' ? weekUrgency(h) : 0;
      if(dayOffset === 0 && urgency >= 100)overdueMinutes += minutes;
      if(dayOffset === 0 && Number(row.start) <= now + AGENDA_REFINEMENT_IMMINENT_MS && Number(row.end) > now){
        activeRows.push({
          i:row.i,
          start:Math.round(Number(row.start) / 60000),
          end:Math.round(Number(row.end) / 60000),
          loc:row.locationId || ''
        });
      }
    }
  }
  return {
    required,p0BreakableMinutes,weekP0BreakableMinutes,totalFillMinutes,weekTotalFillMinutes,
    overdueMinutes,travelSeconds,activeRows,todayMinutes,movableToday,fixedOccurrences,todayBase
  };
}

// PURE: a baseline in-progress row survives into a candidate when the same
// habit keeps running from the same start at the same location. Extending the
// end is allowed (more of the ongoing session); moving, truncating, or
// dropping it is not.
function homeAgendaActiveRowPreserved(before,candidate){
  return candidate.i === before.i
    && candidate.start === before.start
    && candidate.loc === before.loc
    && candidate.end >= before.end;
}

function homeAgendaRefinementIsBetter(baseline,candidate,data,settings){
  if(!baseline || !candidate)return false;
  const before = homeAgendaRefinementQuality(baseline,data,settings);
  const after = homeAgendaRefinementQuality(candidate,data,settings);
  if(before.activeRows.some(row=>
    !after.activeRows.some(candidateRow=>homeAgendaActiveRowPreserved(row,candidateRow))
  ))return false;
  for(const [idx,minutes] of before.required){
    if((after.required.get(idx) || 0) + 0.01 < minutes)return false;
  }
  for(const [idx,minutes] of before.todayMinutes){
    if(!before.movableToday.has(idx) && (after.todayMinutes.get(idx) || 0)+0.01<minutes)return false;
  }
  for(const idx of before.movableToday){
    const prior = before.fixedOccurrences.get(idx);
    const replacements = after.fixedOccurrences.get(idx) || [];
    if(replacements.length < prior.length)return false;
    const h = data[idx];
    for(let ordinal = 0;ordinal < prior.length;ordinal += 1){
      const original = prior[ordinal], next = replacements[ordinal];
      if(next.minutes + 0.01 < original.minutes)return false;
      if(original.optionId && habitScheduleOptionSameDayMode(
        h.scheduleOptions?.find(option=>option.id === original.optionId)
      ) === 'separate' && original.optionId !== next.optionId)return false;
      if(original.dayBase !== before.todayBase || next.dayBase === original.dayBase)continue;
      if(next.dayBase < original.dayBase || !candidateOccurrenceAllowsDay({h},next.dayBase)
        || !weekFillEligibleOnDay(h,settings || {},next.dayBase,new Date(next.dayBase).getDay(),null))return false;
    }
  }
  if(after.weekTotalFillMinutes + 0.01 < before.weekTotalFillMinutes)return false;
  if(Math.abs(after.p0BreakableMinutes - before.p0BreakableMinutes) > 0.01){
    return after.p0BreakableMinutes > before.p0BreakableMinutes;
  }
  if(Math.abs(after.totalFillMinutes - before.totalFillMinutes) > 0.01){
    return after.totalFillMinutes > before.totalFillMinutes;
  }
  if(Math.abs(after.overdueMinutes - before.overdueMinutes) > 0.01){
    return after.overdueMinutes > before.overdueMinutes;
  }
  if(Math.abs(after.weekP0BreakableMinutes - before.weekP0BreakableMinutes) > 0.01){
    return after.weekP0BreakableMinutes > before.weekP0BreakableMinutes;
  }
  if(Math.abs(after.travelSeconds - before.travelSeconds) > 0.5){
    return after.travelSeconds < before.travelSeconds;
  }
  return false;
}

function homeAgendaNeedsBackgroundRefinement(week,data,settings){
  if(!week || !week.optimized)return false;
  // A refined feasible week is not a GLPK proof. Keep searching while the app
  // is open. Missing provenance is treated as feasible, not as a proof.
  // A fixed-item proof can still leave a daily P0 breakable short when reserved
  // minutes were split below min-chunk, so that case keeps searching too.
  const proven = (week.plannerSolveStatus || 'feasible') === 'optimal';
  const day = week.days && week.days[0];
  if(proven){
    if(!day)return false;
  }else if(!day){
    return true;
  }
  const placed = new Map();
  for(const row of day.timeline || []){
    if(row && row.kind === 'fill' && row.i != null){
      placed.set(row.i,(placed.get(row.i) || 0)
        + Math.max(0,(Number(row.end) - Number(row.start)) / 60000));
    }
  }
  for(let i = 0;i < data.length;i += 1){
    const h = data[i];
    if(!h || !h.breakable)continue;
    const priority = typeof effectivePriority === 'function' ? effectivePriority(h) : Number(h.priority);
    if(priority !== 0)continue;
    const eligible = typeof isWeekCandidate === 'function'
      ? isWeekCandidate(h,settings,day.dayBase,day.weekday) : true;
    if(!eligible)continue;
    const need = typeof todayCandidateLoadMinutes === 'function'
      ? todayCandidateLoadMinutes(h,day.dayBase) : Number(h.durationMinutes) || 0;
    if((placed.get(i) || 0) + 0.01 < need)return true;
  }
  return !proven;
}

function homeAgendaProvenDayKeys(week){
  const solves = week && week.plannerDiagnostics && Array.isArray(week.plannerDiagnostics.daySolves)
    ? week.plannerDiagnostics.daySolves : [];
  const keys = [];
  for(const solve of solves){
    if(!solve || solve.phase !== 'fixed-pack' || !solve.dayKey)continue;
    if(solve.status === 'optimal')keys.push(solve.dayKey);
  }
  return keys;
}

// An unchanged packing keeps every proof already established for that exact
// packing. A later time-limited run can add proofs, but merely returning
// feasible/fallback does not invalidate an earlier GLPK proof for the same
// rows and unchanged planner revision.
function mergeHomeAgendaSamePlanProvenance(incumbent,candidate){
  if(!incumbent || !candidate)return candidate;
  const rank = status=>status === 'optimal' ? 2 : (status === 'feasible' ? 1 : 0);
  const incumbentStatus = incumbent.plannerSolveStatus || (incumbent.optimized ? 'feasible' : 'fallback');
  const candidateStatus = candidate.plannerSolveStatus || (candidate.optimized ? 'feasible' : 'fallback');
  const preservedKeys = new Set(homeAgendaProvenDayKeys(incumbent));
  const incumbentSolves = incumbent.plannerDiagnostics
    && Array.isArray(incumbent.plannerDiagnostics.daySolves)
    ? incumbent.plannerDiagnostics.daySolves : [];
  const incumbentDiagnostics = incumbent.plannerDiagnostics || {};
  const candidateDiagnostics = candidate.plannerDiagnostics || {};
  const candidateSolves = Array.isArray(candidateDiagnostics.daySolves)
    ? candidateDiagnostics.daySolves : [];
  const mergedSolves = candidateSolves.filter(solve=>!(
    solve && solve.phase === 'fixed-pack' && preservedKeys.has(solve.dayKey)
      && solve.status !== 'optimal'
  ));
  const representedProofs = new Set(mergedSolves.filter(solve=>
    solve && solve.phase === 'fixed-pack' && solve.status === 'optimal'
  ).map(solve=>solve.dayKey));
  for(const solve of incumbentSolves){
    if(!solve || solve.phase !== 'fixed-pack' || solve.status !== 'optimal'
      || representedProofs.has(solve.dayKey))continue;
    mergedSolves.push({...solve,selectionStatus:'preserved-identical-proof'});
    representedProofs.add(solve.dayKey);
  }
  return {
    ...candidate,
    plannerSolveStatus:rank(incumbentStatus) > rank(candidateStatus)
      ? incumbentStatus : candidateStatus,
    plannerDiagnostics:{...incumbentDiagnostics,...candidateDiagnostics,daySolves:mergedSolves}
  };
}

function homeAgendaRefinementBudgetMs(week,pass = 0){
  const now = Date.now();
  const day = week && week.days && week.days[0];
  const nextHardStart = (day && day.timeline || [])
    .filter(row=>row && row.kind === 'scheduled' && Number(row.start) > now)
    .reduce((best,row)=>Math.min(best,Number(row.start)),Infinity);
  const firstCap = typeof HOME_AGENDA_REFINEMENT_FIRST_BUDGET_MS === 'number'
    ? HOME_AGENDA_REFINEMENT_FIRST_BUDGET_MS : 30000;
  const laterCap = typeof HOME_AGENDA_REFINEMENT_LATER_BUDGET_MS === 'number'
    ? HOME_AGENDA_REFINEMENT_LATER_BUDGET_MS : 55000;
  const cap = pass > 0 ? laterCap : firstCap;
  const untilBoundary = Number.isFinite(nextHardStart)
    ? nextHardStart - now - 5000 : cap;
  if(untilBoundary < 6000)return 0;
  const floor = pass > 0 ? 12000 : 5000;
  return Math.max(floor,Math.min(cap,Math.round(untilBoundary)));
}

function resetHomeAgendaRefinementProgress(dirtyKey,{before,after,data} = {}){
  const revision = `${dateKey(Date.now())}\n${dirtyKey}`;
  // Clock refreshes normally keep their search budget. Losing P0 hours is a
  // new search problem, even when there was no data or location revision.
  if(_optimizerHomeRefinementTrackedDirty === revision){
    if(!before || !after)return;
    const p0Minutes = week=>{
      const byHabit = new Map();
      for(const row of week.days?.[0]?.timeline || []){
        const habit = data[row.i];
        if(row.kind === 'fill' && habit?.breakable && effectivePriority(habit) === 0){
          byHabit.set(row.i,(byHabit.get(row.i) || 0) + (row.end - row.start) / 60000);
        }
      }
      return byHabit;
    };
    const next = p0Minutes(after);
    if(![...p0Minutes(before)].some(([idx,minutes])=>(next.get(idx) || 0) + 0.01 < minutes))return;
  }
  _optimizerHomeRefinementTrackedDirty = revision;
  _optimizerHomeRefinementPass = 0;
  _optimizerHomeRefinementDoneKey = '';
  _optimizerHomeProvenDayKeys = new Set();
}

function absorbHomeAgendaProvenDayKeys(week){
  const solves = week && week.plannerDiagnostics && Array.isArray(week.plannerDiagnostics.daySolves)
    ? week.plannerDiagnostics.daySolves : [];
  for(const solve of solves){
    if(!solve || solve.phase !== 'fixed-pack' || !solve.dayKey)continue;
    if(solve.status === 'optimal')_optimizerHomeProvenDayKeys.add(solve.dayKey);
    else if(solve.status === 'feasible' || solve.status === 'fallback'){
      _optimizerHomeProvenDayKeys.delete(solve.dayKey);
    }
  }
}

function cancelHomeAgendaRefinement(reason){
  if(_optimizerHomeRefinementRetryTimer != null){
    clearTimeout(_optimizerHomeRefinementRetryTimer);
    _optimizerHomeRefinementRetryTimer = null;
  }
  if(_optimizerHomeRefinementIdleTimer != null){
    if(_optimizerHomeRefinementIdleCallback && typeof cancelIdleCallback === 'function'){
      cancelIdleCallback(_optimizerHomeRefinementIdleTimer);
    }else{
      clearTimeout(_optimizerHomeRefinementIdleTimer);
    }
    _optimizerHomeRefinementIdleTimer = null;
    _optimizerHomeRefinementIdleCallback = false;
  }
  if(!_optimizerHomeRefinementKey)return false;
  ++_optimizerHomeRefinementToken;
  _optimizerHomeRefinementKey = '';
  syncHomePlannerStatusIndicators();
  if(reason && typeof cancelAgendaPlannerWorkerRequests === 'function'){
    cancelAgendaPlannerWorkerRequests(reason);
  }
  return true;
}

function queueHomeAgendaRefinementRetry(data,settings,week){
  if(_optimizerHomeRefinementRetryTimer != null){
    clearTimeout(_optimizerHomeRefinementRetryTimer);
  }
  const retryMs = typeof HOME_AGENDA_REFINEMENT_RETRY_MS === 'number'
    ? HOME_AGENDA_REFINEMENT_RETRY_MS : 8000;
  _optimizerHomeRefinementRetryTimer = setTimeout(()=>{
    _optimizerHomeRefinementRetryTimer = null;
    if(typeof document !== 'undefined' && document.visibilityState === 'hidden')return;
    scheduleHomeAgendaRefinement(
      typeof load === 'function' ? load() : data,
      (typeof sortSettings !== 'undefined' && sortSettings) || settings,
      _homeRenderedWeek || week
    );
  },retryMs);
}

function maybeScheduleHomeAgendaRefinement(week = _homeRenderedWeek){
  if(!week || !Array.isArray(week.days))return false;
  if(typeof document !== 'undefined' && document.visibilityState === 'hidden')return false;
  const data = typeof load === 'function' ? load() : [];
  const settings = (typeof sortSettings !== 'undefined' && sortSettings)
    || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  if(!settings || !settings.agendaOptimizer)return false;
  if(typeof agendaPlannerForcedFast === 'function' && agendaPlannerForcedFast())return false;
  return scheduleHomeAgendaRefinement(data,settings,week);
}

function scheduleHomeAgendaRefinement(data,settings,baselineWeek){
  if(!homeAgendaNeedsBackgroundRefinement(baselineWeek,data,settings))return false;
  if(typeof buildWeekAgendaOffMain !== 'function')return false;
  if(_optimizerHomeRequestKey)return false;
  if(typeof document !== 'undefined' && document.visibilityState === 'hidden')return false;
  const dirtyKey = homePlannerDirtyKey(data);
  resetHomeAgendaRefinementProgress(dirtyKey);
  const refinementKey = `${dateKey(Date.now())}\n${dirtyKey}`;
  if(_optimizerHomeRefinementKey)return false;
  if(_optimizerHomeRefinementDoneKey === refinementKey)return false;
  const maxPasses = typeof HOME_AGENDA_REFINEMENT_MAX_PASSES === 'number'
    ? HOME_AGENDA_REFINEMENT_MAX_PASSES : 4;
  if(_optimizerHomeRefinementPass >= maxPasses){
    _optimizerHomeRefinementDoneKey = refinementKey;
    return false;
  }
  const budgetMs = homeAgendaRefinementBudgetMs(baselineWeek,_optimizerHomeRefinementPass);
  if(budgetMs <= 0)return false;
  if(_optimizerHomeRefinementRetryTimer != null){
    clearTimeout(_optimizerHomeRefinementRetryTimer);
    _optimizerHomeRefinementRetryTimer = null;
  }
  absorbHomeAgendaProvenDayKeys(baselineWeek);
  const token = ++_optimizerHomeRefinementToken;
  _optimizerHomeRefinementKey = refinementKey;
  syncHomePlannerStatusIndicators();
  const deadline = Date.now() + budgetMs + 8000;
  const run = ()=>{
    _optimizerHomeRefinementIdleTimer = null;
    _optimizerHomeRefinementIdleCallback = false;
    if(token !== _optimizerHomeRefinementToken)return;
    if(typeof document !== 'undefined' && document.visibilityState === 'hidden'){
      _optimizerHomeRefinementKey = '';
      syncHomePlannerStatusIndicators();
      return;
    }
    if(homePlannerDirtyKey(load()) !== dirtyKey){
      _optimizerHomeRefinementKey = '';
      syncHomePlannerStatusIndicators();
      return;
    }
    const refineSettings = {...settings};
    const livePlannerLocationId = typeof liveLocationId === 'function' ? liveLocationId() : null;
    if(livePlannerLocationId)refineSettings._plannerLiveLocationId = livePlannerLocationId;
    const coord = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
    if(coord)refineSettings._plannerCurrentCoord = {lat:coord.lat,lng:coord.lng};
    const incumbent = _homeRenderedWeek || baselineWeek;
    void buildWeekAgendaOffMain(data,refineSettings,7,'exact',{
      dirtyKey,
      day0Only:false,
      refine:true,
      refinePass:_optimizerHomeRefinementPass,
      refineBudgetMs:budgetMs,
      memoDays:_optimizerHomeRefinementPass === 0 && _optimizerHomeReadyDirtyKey === dirtyKey
        ? memoDaysFromWeek(incumbent) : [],
      provenDayKeys:[..._optimizerHomeProvenDayKeys],
      priorPlacements:typeof agendaPriorPlacementsFromWeek === 'function'
        ? agendaPriorPlacementsFromWeek(incumbent)
        : []
    }).then(async week=>{
      if(token !== _optimizerHomeRefinementToken)return;
      if(Date.now() > deadline || homePlannerDirtyKey(load()) !== dirtyKey){
        _optimizerHomeRefinementKey = '';
        syncHomePlannerStatusIndicators();
        return;
      }
      if(!week || !Array.isArray(week.days)){
        _optimizerHomeRefinementKey = '';
        _optimizerHomeRefinementDoneKey = refinementKey;
        syncHomePlannerStatusIndicators();
        return;
      }
      const liveData = load();
      if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(week,liveData);
      const incumbent = _homeRenderedWeek || baselineWeek;
      const samePlan = homeAgendaPlanSignature(incumbent,liveData) === homeAgendaPlanSignature(week,liveData);
      if(samePlan)week = mergeHomeAgendaSamePlanProvenance(incumbent,week);
      const better = homeAgendaRefinementIsBetter(incumbent,week,liveData,sortSettings || settings);
      if(better && !await bufferHomeAgendaPaint(()=>token === _optimizerHomeRefinementToken
        && homePlannerDirtyKey(load()) === dirtyKey)){
        if(token === _optimizerHomeRefinementToken){
          _optimizerHomeRefinementKey = '';
          finishHomeAgendaUpdate();
          syncHomePlannerStatusIndicators();
        }
        return;
      }
      _optimizerHomeRefinementKey = '';
      _optimizerHomeRefinementPass += 1;
      // Only absorb proofs from a week we actually keep. A rejected pass that
      // proved day 0 while heuristic-packing later days would otherwise freeze
      // the incumbent's day 0 and never apply the better packing.
      if(better && week.plannerDiagnostics?.incumbentHoursRepair)_optimizerHomeProvenDayKeys.clear();
      if(better || samePlan)absorbHomeAgendaProvenDayKeys(week);
      if(!better){
        finishHomeAgendaUpdate();
        // A proof/status improvement with identical placements is still useful
        // audit/cache metadata, but it should not repaint the DOM.
        if(samePlan){
          _homeRenderedWeek = week;
          _optimizerHomeReadyWeek = week;
          _optimizerHomeReadyKey = optimizerHomeStateKey(liveData);
          _optimizerHomeReadyDirtyKey = dirtyKey;
          saveHomeAgendaCache(liveData,week);
        }
      }else{
        render({__fromBackgroundRefresh:true,__fromOptimizer:true,__optimizedWeek:week});
        const stableData = load();
        _optimizerHomeReadyWeek = week;
        _optimizerHomeReadyKey = optimizerHomeStateKey(stableData);
        _optimizerHomeReadyDirtyKey = homePlannerDirtyKey(stableData);
        saveHomeAgendaCache(stableData,week);
        _homeListFingerprint = homeListFingerprint();
      }
      const mounted = _homeRenderedWeek || week;
      const stillNeeds = homeAgendaNeedsBackgroundRefinement(mounted,load(),sortSettings || settings);
      const passesLeft = _optimizerHomeRefinementPass < maxPasses;
      if(stillNeeds && passesLeft
        && !(typeof document !== 'undefined' && document.visibilityState === 'hidden')){
        queueHomeAgendaRefinementRetry(liveData,settings,mounted);
      }else{
        _optimizerHomeRefinementDoneKey = refinementKey;
      }
      syncHomePlannerStatusIndicators();
    }).catch(()=>{
      if(token !== _optimizerHomeRefinementToken)return;
      finishHomeAgendaUpdate();
      _optimizerHomeRefinementKey = '';
      _optimizerHomeRefinementPass += 1;
      const passesLeft = _optimizerHomeRefinementPass < maxPasses;
      if(passesLeft
        && !(typeof document !== 'undefined' && document.visibilityState === 'hidden')){
        queueHomeAgendaRefinementRetry(data,settings,baselineWeek);
      }else{
        _optimizerHomeRefinementDoneKey = refinementKey;
      }
      syncHomePlannerStatusIndicators();
    });
  };
  // Refinement is deliberately opportunistic: the usable incumbent is already
  // mounted, so wait for a quiet main-thread interval before asking the worker
  // to consume CPU. The timeout guarantees eventual progress on browsers that
  // rarely report idle time while animations/timers are active.
  const idleTimeout = typeof HOME_AGENDA_REFINEMENT_IDLE_TIMEOUT_MS === 'number'
    ? HOME_AGENDA_REFINEMENT_IDLE_TIMEOUT_MS : 1500;
  if(typeof requestIdleCallback === 'function'){
    _optimizerHomeRefinementIdleCallback = true;
    _optimizerHomeRefinementIdleTimer = requestIdleCallback(run,{timeout:idleTimeout});
  }else{
    _optimizerHomeRefinementIdleTimer = setTimeout(run,Math.min(250,idleTimeout));
  }
  return true;
}

// Phone browsers may otherwise keep the nested GLPK worker consuming battery
// after the user locks the screen. Only refinement is cancelled here; the
// first usable agenda is already mounted by the time this flag is set.
if(typeof document !== 'undefined' && document.addEventListener){
  document.addEventListener('visibilitychange',()=>{
    if(!document.hidden)return;
    cancelHomeAgendaRefinement('background refinement paused while hidden');
  });
}

function homeReadingScrollHost(list){
  if(!list)return null;
  const pane = list.closest('.pane-list');
  return pane && pane.scrollHeight > pane.clientHeight + 1 ? pane : null;
}

function homeReadingElementKey(el){
  if(!el)return '';
  if(el.classList.contains('swipe-row')){
    return `row:${el.dataset.hid || el.dataset.realIdx || ''}:${el.dataset.dayBase || ''}:${el.dataset.agendaStart || ''}`;
  }
  if(el.classList.contains('section-header')){
    return `section:${el.dataset.capacityDay || el.dataset.label || ''}`;
  }
  if(el.classList.contains('travel-card') || el.classList.contains('travel-text')){
    return `travel:${el.dataset.travelFrom || ''}:${el.dataset.travelTo || ''}:${el.dataset.agendaStart || ''}`;
  }
  if(el.classList.contains('home-samples-link'))return 'samples';
  if(el.dataset.blockedStart)return `busy:${el.dataset.blockedStart}`;
  if(el.dataset && el.dataset.blockedGroup)return `blocked:${el.dataset.blockedGroup}`;
  return '';
}

// READ: remember the item the user is currently reading and its viewport
// offset. The raw scroll position is retained as a fallback if that item is
// legitimately removed by the new plan.
function captureHomeReadingPosition(list){
  if(!list || !list.children.length)return null;
  const host = homeReadingScrollHost(list);
  const scrollTop = host ? host.scrollTop : window.scrollY;
  if(scrollTop <= 1)return null;
  const hostRect = host ? host.getBoundingClientRect() : {top:0,bottom:window.innerHeight};
  const top = Math.max(0,hostRect.top);
  const bottom = Math.min(window.innerHeight,hostRect.bottom);
  const candidates = Array.from(list.children);
  const visible = el=>{
    const rect = el.getBoundingClientRect();
    return rect.bottom > top + 1 && rect.top < bottom;
  };
  // A sticky day heading stays at the same coordinate even when rows above
  // the viewport disappear. Anchor the content being read before the heading,
  // preferring an undone survivor over cards just checked off in a batch.
  const isBatchDone = el=>Boolean(el.querySelector?.('.ting-card.is-batch-logged.is-done'));
  const anchor = candidates.find(el=>!el.classList.contains('section-header') && !isBatchDone(el) && visible(el))
    || candidates.find(el=>!el.classList.contains('section-header') && visible(el))
    || candidates.find(visible);
  if(!anchor)return {host,scrollTop,key:'',offset:0};
  // If the first visible item is the one just completed, retain the next
  // visible survivor at its own offset instead of jumping to a day heading.
  const alternatives = [];
  for(let i = candidates.indexOf(anchor)+1;i < candidates.length && alternatives.length < 6;i++){
    const el = candidates[i];
    const rect = el.getBoundingClientRect();
    if(rect.top >= bottom)break;
    if(el.classList.contains('section-header') || rect.bottom <= top)continue;
    if(isBatchDone(el))continue;
    alternatives.push({key:homeReadingElementKey(el),hid:el.dataset.hid,
      dayBase:el.dataset.dayBase,offset:rect.top-top});
  }
  return {
    host,
    scrollTop,
    alternatives,
    key:homeReadingElementKey(anchor),
    hid:anchor.dataset && anchor.dataset.hid || '',
    dayKey:anchor.dataset && (anchor.dataset.capacityDay || (anchor.dataset.dayBase ? dateKey(Number(anchor.dataset.dayBase)) : '')) || '',
    offset:anchor.getBoundingClientRect().top - top
  };
}

// WRITE: put the same semantic row back under the user's eyes after a genuine
// plan change. This prevents a background refresh from jumping them to the top
// or losing tomorrow while still allowing rows to move when the plan changed.
function restoreHomeReadingPosition(snapshot,list){
  if(!snapshot || !list)return;
  const host = snapshot.host?.isConnected ? snapshot.host : homeReadingScrollHost(list);
  const top = Math.max(0,host ? host.getBoundingClientRect().top : 0);
  const children = Array.from(list.children);
  let anchor = snapshot.key
    ? children.find(el=>homeReadingElementKey(el) === snapshot.key)
    : null;
  if(!anchor && snapshot.hid){
    anchor = children.find(el=>el.dataset && el.dataset.hid === snapshot.hid
      && (!snapshot.dayKey || (el.dataset.dayBase && dateKey(Number(el.dataset.dayBase)) === snapshot.dayKey)));
  }
  let offset = snapshot.offset;
  if(!anchor){
    for(const alternative of snapshot.alternatives || []){
      anchor = children.find(el=>homeReadingElementKey(el) === alternative.key)
        || (alternative.hid && children.find(el=>el.dataset.hid === alternative.hid
          && el.dataset.dayBase === alternative.dayBase));
      if(anchor){offset = alternative.offset;break;}
    }
  }
  if(!anchor && snapshot.dayKey){
    anchor = children.find(el=>el.dataset && (
      el.dataset.capacityDay === snapshot.dayKey
      || (el.dataset.dayBase && dateKey(Number(el.dataset.dayBase)) === snapshot.dayKey)
    ));
  }
  if(anchor){
    const delta = anchor.getBoundingClientRect().top - top - offset;
    if(Math.abs(delta) > 0.5){
      if(host)host.scrollTop += delta;
      else window.scrollBy({top:delta,left:0,behavior:'instant'});
    }
    return;
  }
  if(host)host.scrollTop = Math.min(snapshot.scrollTop,Math.max(0,host.scrollHeight - host.clientHeight));
  else window.scrollTo({
    top:Math.min(snapshot.scrollTop,Math.max(0,document.documentElement.scrollHeight - window.innerHeight)),
    left:0,
    behavior:'instant'
  });
}

const HOME_PLANNER_ALGORITHM_VERSION = 29;

// PURE: planner dirty signature without the wall-clock minute bucket. Background
// refreshes use this so a clock tick alone cannot force a full worker replan.
function homePlannerDirtyKey(data = (typeof load === 'function' ? load() : [])){
  const s = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const loc = typeof currentLocationId === 'function' ? currentLocationId() : null;
  const travel = s.travel || {};
  const travelSig = Object.keys(travel).sort().map(k=>{
    const e = travel[k] || {};
    return `${k}:${e.seconds || 0}:${e.provider || ''}`;
  }).join('|');
  const coord = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
  const coordSig = coord
    ? `${Math.round(coord.lat * 1000)},${Math.round(coord.lng * 1000)}`
    : '';
  const currentEdgeSig = typeof currentCoordEdgeSignature === 'function' ? currentCoordEdgeSignature() : '';
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  // Planner-relevant settings only — presentation (minimalMode,
  // showStatusOnCards, …) omitted.
  const settingsSig = JSON.stringify({
    agendaOptimizer:Boolean(s.agendaOptimizer),
    availabilityMinutes:s.availabilityMinutes || [],
    availabilityOverrides:s.availabilityOverrides || {},
    blockedTimes:s.blockedTimes || [],
    calendarIgnores:s.calendarIgnores || [],
    cancelledBlocks:s.cancelledBlocks || {},
    blockedTimeOverrides:s.blockedTimeOverrides || {},
    agendaScoreWeights:s.agendaScoreWeights || null,
    prayerMethod:s.prayerMethod || '',
    prayerMadhab:s.prayerMadhab || '',
    // Prayer/location windows resolve from home city coords.
    homeCityLat:Number.isFinite(s.homeCityLat) ? s.homeCityLat : null,
    homeCityLng:Number.isFinite(s.homeCityLng) ? s.homeCityLng : null,
    focus:s.focus || '',
    defaultTravelMode:s.defaultTravelMode || '',
    locations:(s.locations || []).map(l=>({
      id:l.id,lat:l.lat,lng:l.lng,
      placeType:l.placeType || '',environment:l.environment || '',temporary:Boolean(l.temporary),
      allowedTimeStart:l.allowedTimeStart,allowedTimeEnd:l.allowedTimeEnd,
      preferredTimeStart:l.preferredTimeStart,preferredTimeEnd:l.preferredTimeEnd,
      closedDays:l.closedDays,hoursByDay:l.hoursByDay,weatherProfileId:l.weatherProfileId || null
    })),
    weatherProfiles:(s.weatherProfiles || []).map(p=>p && p.id).filter(Boolean).join('|'),
    weatherRevision:s._weatherContext && s._weatherContext.revision || '',
    // attentionScore / sort-lab inputs (isSortSettingKey list).
    planWindowDays:s.planWindowDays || 0,
    planWeight:s.planWeight || 0,
    dueWeight:s.dueWeight || 0,
    progressWeight:s.progressWeight || 0,
    trendWeight:s.trendWeight || 0,
    rhythmWeight:s.rhythmWeight || 0,
    buildWeight:s.buildWeight || 0,
    limitWeight:s.limitWeight || 0,
    stopWeight:s.stopWeight || 0,
    newWeight:s.newWeight || 0,
    newBuildMode:s.newBuildMode || '',
    dueMode:s.dueMode || '',
    buildLookAheadDays:s.buildLookAheadDays || 0,
    buildRiseAt:s.buildRiseAt || 0,
    limitMode:s.limitMode || '',
    stopMode:s.stopMode || '',
    rhythmBias:s.rhythmBias || 0
  });
  return [
    `algorithm:${HOME_PLANNER_ALGORITHM_VERSION}`,
    rev,
    loc || '',
    s.pinnedLocationId || '',
    s.lastKnownLocationId || '',
    travelSig,
    coordSig,
    opportunityProximitySignature(data,s,coord),
    currentEdgeSig,
    settingsSig,
    JSON.stringify(data.filter(h=>h.appointment).map(h=>[h.hid,h.appointment])),
    typeof getDoingNow==='function' ? JSON.stringify(getDoingNow()) : '',
    Array.isArray(data) ? data.length : 0
  ].join('\n');
}

// The lightweight home fingerprint deliberately omits some low-frequency
// fields. Optimizer reuse needs an exact key so edits to any habit, window,
// location, score weight, or travel edge can never reuse a stale schedule.
// Prefer the dirty-counter + live sig for request dedupe; keep a compact
// persisted digest for same-day disk cache identity (day-stable via dayStart).
function homePlannerStateKey(data,fingerprintNow = Date.now()){
  const dirty = homePlannerDirtyKey(data);
  // Include a coarse time bucket only for live optimizer keys (not dayStart),
  // so a genuine "now moved" reopen can still refresh day 0 via day0Only.
  const isDayStable = fingerprintNow === dayStart(fingerprintNow);
  const timePart = isDayStable ? 'day' : String(Math.floor(fingerprintNow / 60000));
  return `${dirty}\n${timePart}`;
}

function optimizerHomeStateKey(data){
  return homePlannerStateKey(data);
}

// Rebuild weeks that predate the final due-gap and session repairs.
const HOME_AGENDA_CACHE_VERSION = 10;
const HOME_AGENDA_CACHE_KEY = 'tings_home_agenda_cache_v10';
const HOME_AGENDA_CACHE_FRESH_MS = 10 * 60 * 1000;
// A usable unplanned list is better than making a slow phone look frozen.
// The worker keeps running and replaces this fallback with the planned week.
const HOME_COLD_BOOT_SKELETON_MAX_MS = 4500;
const HOME_AGENDA_QUIET_MS = 600;
const HOME_AGENDA_BUFFER_MS = 320;
const HOME_QUICK_LOG_BUFFER_MS = 240;
const HOME_QUICK_LOG_SETTLE_MS = 1050;
const HOME_QUICK_LOG_SOLVE_DEBOUNCE_MS = 350;
const HOME_QUICK_LOG_LAST_ITEM_SETTLE_MS = 220;
const HOME_QUICK_LOG_SCROLL_EXTEND_MS = 750;
let _homeAgendaLastInteraction = -Infinity;
const _homeAgendaPointers = new Set();
let _homeAgendaUpdateStarted = null;
let _homeAgendaReveal = null;
let _homeAgendaRevealPromise = Promise.resolve();
let _homeQuickLogBatch = null;
let _homeQuickLogBatchPromise = Promise.resolve();

function setHomeAgendaProgress(state,{durationMs,paused = false} = {}){
  const el = $('home-agenda-progress');
  if(!el)return;
  if(!state){
    el.removeAttribute('data-state');
    el.removeAttribute('data-paused');
    el.removeAttribute('data-quick-log');
    return;
  }
  if(state === 'batch'){
    el.dataset.quickLog = 'true';
    if(durationMs > 0)el.style.setProperty('--agenda-batch-ms',`${Math.round(durationMs)}ms`);
    // Freeze the current fill on contact. Resume from here even if a second
    // completion extends the batch or scrolling interrupts the countdown.
    if(paused && !el.dataset.paused){
      const bar = el.querySelector('.home-agenda-progress-bar');
      el.style.setProperty('--agenda-held-fill',getComputedStyle(bar).transform);
    }
  }
  if(paused)el.dataset.paused = 'true';
  else el.removeAttribute('data-paused');
  el.dataset.state = state;
}

function homeQuickLogBatchActive(){
  return Boolean(_homeQuickLogBatch);
}

function homeQuickLogBatchCanDefer(card){
  if(!card || !card.isConnected)return false;
  const list = $('list');
  if(!list || !list.contains(card))return false;
  if(typeof searchQuery === 'string' && searchQuery.trim())return false;
  if(list.classList.contains('is-agenda-updating') || _homeAgendaReveal)return false;
  return true;
}

function homeQuickLogBatchHolding(){
  const focused = document.activeElement;
  const sheet = focused?.closest('.sheet-wrap');
  const editing = focused && (focused.matches('input,textarea,select') || focused.isContentEditable)
    && !focused.closest('[inert]') && (!sheet || sheet.classList.contains('open'));
  return _homeAgendaPointers.size > 0
    || Boolean(typeof swipeOpenCard !== 'undefined' && swipeOpenCard)
    || Boolean(editing);
}

function homeQuickLogRemainingUndoneCards(list){
  if(!list)return 0;
  return list.querySelectorAll('.ting-card:not(.is-done):not(.event-card) [data-pulse]').length;
}

function supersedeHomeOptimizerRequest(reason){
  const wasInFlight = _optimizerHomeWorkerInFlight;
  _optimizerHomeWorkerInFlight = false;
  ++_optimizerHomeRequestToken;
  _optimizerHomeRequestKey = '';
  syncHomePlannerStatusIndicators();
  // Only terminate the worker when it is still actively solving obsolete work.
  // If a result already returned and is waiting at a UI gate (batch settle or
  // paint buffer), keep the warm GLPK worker alive for the next solve.
  if(wasInFlight && typeof cancelAgendaPlannerWorkerRequests === 'function'){
    cancelAgendaPlannerWorkerRequests(reason);
  }
}

function cancelHomeQuickLogBatch(reason){
  if(!_homeQuickLogBatch)return false;
  const batch = _homeQuickLogBatch;
  _homeQuickLogBatch = null;
  clearTimeout(batch.solveTimer);
  clearTimeout(batch.settleTimer);
  clearTimeout(batch.holdTimer);
  clearTimeout(batch.scrollResumeTimer);
  if(batch.gateResolve)batch.gateResolve(false);
  if(batch.presolveStarted && _optimizerHomeRequestKey && reason !== 'commit'){
    supersedeHomeOptimizerRequest(reason || 'quick-log batch cancelled');
  }
  if(_homeAgendaUpdateStarted == null)setHomeAgendaProgress('');
  batch.resolveBatch();
  return true;
}

// Either the settle timer or the worker can finish first. Wake the same
// commit check on success and failure, but only for the matching batch.
function homeQuickLogResultReady(gate){
  const batch = _homeQuickLogBatch;
  if(batch && batch.gatePromise === gate)attemptHomeQuickLogCommit(batch.token);
  return gate;
}

function attemptHomeQuickLogCommit(token){
  const batch = _homeQuickLogBatch;
  if(!batch || batch.token !== token)return;
  const remaining = batch.settleAt - performance.now();
  if(remaining > 20){
    clearTimeout(batch.settleTimer);
    batch.settleTimer = setTimeout(()=>attemptHomeQuickLogCommit(token),remaining);
    return;
  }
  if(homeQuickLogBatchHolding()){
    batch.paused = true;
    setHomeAgendaProgress('batch',{paused:true});
    clearTimeout(batch.holdTimer);
    batch.holdTimer = setTimeout(()=>attemptHomeQuickLogCommit(token),90);
    return;
  }
  // Keep the stationary cards live throughout a slow solve. Another log
  // can still supersede it, and presentation refreshes stay deferred.
  if(batch.presolveStarted && _optimizerHomeRequestKey){
    // A minute rollover can invalidate a result while we wait. Retry before
    // covering the cards so the replacement solve also runs in the background.
    if(!_optimizerHomeWorkerInFlight){
      const data = load();
      if(_optimizerHomeRequestKey !== optimizerHomeStateKey(data)){
        queueOptimizedHomeRender(data,{__quickLogPresolve:true,__quickLogGate:batch.gatePromise});
      }
    }
    if(_optimizerHomeWorkerInFlight){
      setHomeAgendaProgress('solving');
      return;
    }
  }
  _homeQuickLogBatch = null;
  clearTimeout(batch.solveTimer);
  clearTimeout(batch.settleTimer);
  clearTimeout(batch.holdTimer);
  clearTimeout(batch.scrollResumeTimer);
  const searching = Boolean(typeof searchQuery === 'string' && searchQuery.trim());
  const wantsPlanned = !searching
    && sortSettings?.preset === 'todayFirst'
    && typeof buildWeekAgendaOffMain === 'function';
  if(wantsPlanned){
    beginHomeAgendaUpdate({quickLog:true});
    if(batch.presolveStarted && _optimizerHomeRequestKey){
      batch.gateResolve(true);
    }else{
      batch.gateResolve(false);
      queueOptimizedHomeRender(load(),{});
    }
    batch.resolveBatch();
    return;
  }
  batch.gateResolve(false);
  if($('list')?.querySelector('.ting-card')){
    beginHomeAgendaUpdate({quickLog:true});
    const started = _homeAgendaUpdateStarted;
    waitForHomeAgendaQuiet(()=>_homeAgendaUpdateStarted === started).then(current=>{
      if(current){
        render();
        if(typeof refreshCompanionOpenViews === 'function')refreshCompanionOpenViews();
      }
      batch.resolveBatch();
    });
    return;
  }
  render();
  if(typeof refreshCompanionOpenViews === 'function')refreshCompanionOpenViews();
  batch.resolveBatch();
}

// Undo, delete and restore need no rapid-log debounce. Reuse the same
// protected swap and invalidate any older solve before it can publish.
function queueHomeActionSettle(action){
  const list = $('list');
  if(!list || searchQuery.trim() || sortSettings?.preset !== 'todayFirst'
    || typeof buildWeekAgendaOffMain !== 'function' || list.querySelector('.home-loading'))return false;
  // An Undo pressed on the toast during concealment must not uncover stale
  // controls or leave a completed progress bar over a replacement solve.
  if(_homeAgendaUpdateStarted != null){
    if(_optimizerHomeRequestKey)supersedeHomeOptimizerRequest('action during agenda swap');
    setHomeAgendaProgress('solving');
    return false;
  }
  if(swipeOpenCard)closeAllSwipes();
  const data = load();
  const indices = new Map(data.map((h,i)=>[h.hid,i]));
  for(const row of list.querySelectorAll('.swipe-row[data-hid]')){
    const i = indices.get(row.dataset.hid);
    // Detail, swipe and gesture closures retain the index from mount, even
    // when the planner updates data-real-idx. Only those stale rows must wait.
    row.inert = i !== row._homeBoundIndex;
    row.classList.toggle('is-pending-removal',i == null);
    if(i == null || row.dataset.hid !== action.hid || action.type === 'delete')continue;
    const card = row.querySelector('.ting-card.is-batch-logged');
    if(card && !action.plan){
      card.classList.remove('is-done','is-batch-logged','logged');
      card.querySelector('[data-pulse]')?.setAttribute('aria-pressed','false');
    }
    row._syncBreakableProgress?.(data[i]);
  }
  return queueHomeQuickLogSettle(null,{immediate:true});
}

// Hold the home list stationary during rapid tap-tap-tap completions so
// subsequent cards stay under the user's thumb while a thin horizontal bar
// communicates when the replan will take over.
function queueHomeQuickLogSettle(card,{immediate = false} = {}){
  if(!immediate && !homeQuickLogBatchCanDefer(card))return false;
  if(!_homeQuickLogBatch){
    let resolveBatch;
    _homeQuickLogBatchPromise = new Promise(done=>{resolveBatch = done;});
    _homeQuickLogBatch = {
      token:0,resolveBatch,
      solveTimer:null,settleTimer:null,holdTimer:null,scrollResumeTimer:null,
      settleAt:0,gateResolve:null,gatePromise:null,presolveStarted:false,paused:false
    };
  }else{
    clearTimeout(_homeQuickLogBatch.solveTimer);
    clearTimeout(_homeQuickLogBatch.settleTimer);
    clearTimeout(_homeQuickLogBatch.holdTimer);
    clearTimeout(_homeQuickLogBatch.scrollResumeTimer);
    if(_homeQuickLogBatch.gateResolve)_homeQuickLogBatch.gateResolve(false);
  }
  if(_optimizerHomeRefinementKey){
    cancelHomeAgendaRefinement('quick-log batch started');
  }
  if(_optimizerHomeRequestKey){
    supersedeHomeOptimizerRequest('quick-log batch superseded in-flight solve');
  }
  const batch = _homeQuickLogBatch;
  const token = ++batch.token;
  let gateResolve;
  const gatePromise = new Promise(done=>{gateResolve = done;});
  batch.gateResolve = gateResolve;
  batch.gatePromise = gatePromise;
  batch.presolveStarted = false;

  const list = $('list');
  const allowMoreLogs = !immediate && homeQuickLogRemainingUndoneCards(list) > 0;
  const settleMs = allowMoreLogs ? HOME_QUICK_LOG_SETTLE_MS : HOME_QUICK_LOG_LAST_ITEM_SETTLE_MS;
  const solveDelayMs = allowMoreLogs ? HOME_QUICK_LOG_SOLVE_DEBOUNCE_MS : 0;
  batch.settleAt = performance.now() + settleMs;
  batch.paused = homeQuickLogBatchHolding();
  setHomeAgendaProgress('batch',{durationMs:settleMs,paused:batch.paused});

  // The Undo toast already announces each completion. Reserve agenda
  // announcements for the single protected swap at the end of the batch.
  const startPresolve = ()=>{
    if(_homeQuickLogBatch !== batch || batch.token !== token)return;
    const searching = Boolean(typeof searchQuery === 'string' && searchQuery.trim());
    if(searching || sortSettings?.preset !== 'todayFirst' || typeof buildWeekAgendaOffMain !== 'function')return;
    batch.presolveStarted = true;
    queueOptimizedHomeRender(load(),{__quickLogPresolve:true,__quickLogGate:gatePromise});
  };
  if(solveDelayMs <= 0)startPresolve();
  else batch.solveTimer = setTimeout(startPresolve,solveDelayMs);
  batch.settleTimer = setTimeout(()=>attemptHomeQuickLogCommit(token),settleMs);
  return true;
}

// Use measured slots rather than a second card template: wrapped names,
// compact cards, timers, crowns and context pills keep their actual positions.
function buildHomeAgendaSkeletons(list){
  const mounted = [];
  for(const row of list.children){
    if(row.matches('.section-header,.home-loading'))continue;
    const bounds = row.getBoundingClientRect();
    if(!bounds.width || !bounds.height)continue;
    const face = document.createElement('div');
    face.className = 'agenda-skeleton-face';
    face.setAttribute('aria-hidden','true');
    // Only measure text runs near the viewport. Farther rows still receive
    // a neutral placeholder if the user scrolls during the swap.
    const nearby = bounds.bottom >= -innerHeight && bounds.top <= innerHeight * 2;
    const card = nearby && row.querySelector('.ting-card');
    const add = (el,kind)=>{
      const rect = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      if(!rect.width || !rect.height || style.display === 'none' || style.visibility === 'hidden')return;
      // Invisible controls (such as the resting reorder grip) still have a
      // measurable box. They should not become visible in the skeleton.
      for(let node = el; node && node !== row; node = node.parentElement){
        if(Number(getComputedStyle(node).opacity) === 0)return;
      }
      let rects = [rect];
      if(kind === 'text'){
        const range = document.createRange();
        range.selectNodeContents(el);
        rects = [...range.getClientRects()].filter(r=>r.width && r.height
          && r.top < rect.bottom && r.bottom > rect.top);
      }
      for(const slot of rects){
        let width = Math.min(slot.width,rect.right-slot.left);
        let height = Math.min(slot.height,rect.bottom-slot.top);
        if(kind === 'icon')width = height = Math.min(width,height,44);
        else if(kind === 'progress')height = Math.min(height,5);
        else height = Math.min(height,Math.max(4,Math.min(10,Math.round(slot.height * .55))));
        if(width < 2 || height < 2)continue;
        const part = document.createElement('span');
        part.className = 'agenda-skeleton-part';
        part.dataset.part = kind;
        part.style.cssText = `left:${slot.left-bounds.left+(kind === 'icon' ? (slot.width-width)/2 : 0)}px;`
          + `top:${slot.top-bounds.top+(slot.height-height)/2}px;width:${width}px;height:${height}px;`;
        if(kind === 'icon')part.style.borderRadius = '14px';
        face.appendChild(part);
      }
    };
    if(card){
      card.querySelectorAll('.pulse-btn,.agenda-drag-handle,.card-action-btn').forEach(el=>add(el,'icon'));
      card.querySelectorAll('.ting-name,.ting-cue,.context-pill,.breakable-progress-title,.breakable-progress-label,.session-progress-label')
        .forEach(el=>add(el,'text'));
      card.querySelectorAll('.breakable-status-bar,.breakable-crown,.breakable-scrub-hint,.ting-trail')
        .forEach(el=>add(el,'progress'));
    }else if(nearby && row.matches('.home-samples-link,.travel-card,.blocked-card')){
      // Trace the icon tile and both lines, including clipped route names.
      row.querySelectorAll('.home-samples-mark,.timeline-card-icon,:scope > i,.blocked-cancel-mark i')
        .forEach(el=>add(el,'icon'));
      row.querySelectorAll('.home-samples-copy > *,.timeline-card-title-row > b,.timeline-card-copy > small,.weather-period-pill')
        .forEach(el=>add(el,'text'));
    }else if(nearby){
      row.querySelectorAll('i,svg').forEach(el=>add(el,'icon'));
      row.querySelectorAll('span').forEach(el=>{if(!el.children.length)add(el,'text');});
    }
    // Plain travel/free-time text has no nested slots to trace.
    if(!face.children.length){
      const part = document.createElement('span');
      part.className = 'agenda-skeleton-part';
      part.style.cssText = 'left:18%;right:18%;top:calc(50% - 3px);height:6px';
      face.appendChild(part);
    }
    mounted.push([row,face]);
  }
  mounted.forEach(([row,face])=>row.appendChild(face));
}

function cancelHomeAgendaReveal(){
  if(!_homeAgendaReveal)return;
  const reveal = _homeAgendaReveal;
  _homeAgendaReveal = null;
  cancelAnimationFrame(reveal.frame);
  clearTimeout(reveal.timer);
  reveal.cover?.remove();
  reveal.list.classList.remove('is-agenda-revealing','is-mounting','is-quick-log-swap');
  reveal.list.inert = false;
  reveal.list.removeAttribute('aria-busy');
  for(const el of reveal.companions)el.inert = false;
  const status = $('home-agenda-update-status');
  if(status)status.textContent = 'Agenda ready.';
  reveal.resolve();
}

// Carry decorative placeholders and day labels across the synchronous swap.
// The clipped viewport layer cannot intercept gestures or escape its pane.
function captureHomeAgendaSkeletonCover(list){
  const pane = list.closest('.pane-list');
  const paneRect = pane.getBoundingClientRect();
  const top = Math.max(0,paneRect.top);
  const bottom = Math.min(innerHeight,paneRect.bottom);
  if(bottom <= top)return null;
  const cover = document.createElement('div');
  cover.className = 'home-agenda-transition';
  cover.setAttribute('aria-hidden','true');
  cover.inert = true;
  cover.style.cssText = `left:${paneRect.left}px;top:${top}px;width:${paneRect.width}px;height:${bottom-top}px;`;
  const content = document.createElement('div');
  content.className = 'home-agenda-transition-content';
  cover.appendChild(content);
  const faces = list.querySelectorAll('.agenda-skeleton-face,.home-loading,.section-header');
  for(const face of faces){
    const rect = face.getBoundingClientRect();
    if(rect.bottom <= top || rect.top >= bottom)continue;
    const copy = face.cloneNode(true);
    const style = getComputedStyle(face);
    copy.style.cssText = `position:absolute;inset:auto;left:${rect.left-paneRect.left}px;top:${rect.top-top}px;`
      + `width:${rect.width}px;height:${rect.height}px;border-radius:${style.borderRadius};`;
    if(face.classList.contains('section-header')){
      const label = face.querySelector('.section-header-label');
      const labelRect = label?.getBoundingClientRect();
      // Keep the old sticky heading's surface and label together. Avoid the
      // section-header class so sticky-header observers ignore this copy.
      copy.className = 'home-agenda-transition-heading';
      copy.replaceChildren();
      if(labelRect){
        const text = label.cloneNode(true);
        // Absolute positioning turns an inline label into a block, enabling
        // ::first-letter where it did not apply on the original day label.
        // Preserve its rendered casing rather than changing it for one fade.
        if(getComputedStyle(label).display === 'inline')text.classList.add('is-inline-label');
        text.style.cssText = `position:absolute;left:${labelRect.left-rect.left}px;top:${labelRect.top-rect.top}px;`
          + `width:${labelRect.width}px;height:${labelRect.height}px;`;
        copy.appendChild(text);
      }
      copy.style.cssText += `font:${style.font};color:${style.color};letter-spacing:${style.letterSpacing};`
        + `text-transform:${style.textTransform};background:${style.backgroundColor};z-index:5;`;
    }else if(_homeAgendaUpdateStarted != null){
      copy.style.setProperty('--agenda-sheen-delay',`${_homeAgendaUpdateStarted-performance.now()}ms`);
    }
    content.appendChild(copy);
  }
  if(!content.children.length)return null;
  pane.appendChild(cover);
  return cover;
}

function revealHomeAgenda(list,cover){
  cancelHomeAgendaReveal();
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ready = ()=>{
    list.classList.remove('is-quick-log-swap');
    list.inert = false;
    list.removeAttribute('aria-busy');
    const status = $('home-agenda-update-status');
    if(status)status.textContent = 'Agenda ready.';
  };
  if(document.hidden || reduce){cover?.remove();ready();return;}
  let resolve;
  _homeAgendaRevealPromise = new Promise(done=>{resolve = done;});
  const companions = [$('empty'),$('home-week-plan')].filter(Boolean);
  const reveal = {list,cover,companions,resolve,frame:null,timer:null,started:false,
    scrollY:window.scrollY,paneScroll:list.closest('.pane-list')?.scrollTop || 0};
  _homeAgendaReveal = reveal;
  list.inert = true;
  for(const el of companions)el.inert = true;
  list.setAttribute('aria-busy','true');
  list.classList.add('is-agenda-revealing','is-mounting');
  if(cover){
    cover.classList.toggle('is-quick-log-swap',list.classList.contains('is-quick-log-swap'));
    void cover.offsetWidth;
  }
  // render() finishes mounting and restoring the reading position this turn.
  // Let its first frame overlap the old skeleton instead of exposing a gap.
  reveal.frame = requestAnimationFrame(()=>{
    if(_homeAgendaReveal !== reveal)return;
    // Ignore render()'s own reading-position correction; the snapshot already
    // records the right viewport coordinates. Only follow subsequent scrolling.
    reveal.scrollY = window.scrollY;
    reveal.paneScroll = list.closest('.pane-list')?.scrollTop || 0;
    reveal.started = true;
    list.classList.remove('is-mounting');
    if(cover)cover.style.opacity = '0';
    const duration = parseFloat(getComputedStyle(list).getPropertyValue('--agenda-reveal-ms')) || 260;
    reveal.timer = setTimeout(()=>{
      if(_homeAgendaReveal !== reveal)return;
      cancelHomeAgendaReveal();
      ready();
    },duration);
  });
}

// Observe gestures once at the document, leaving card activation to bindTap.
// A worker result must never replace the target of a gesture or a focused field.
document.addEventListener('pointerdown',event=>{
  if(!event.isTrusted)return;
  _homeAgendaPointers.add(event.pointerId);
  _homeAgendaLastInteraction = performance.now();
  if(_homeQuickLogBatch && !_homeQuickLogBatch.paused){
    _homeQuickLogBatch.paused = true;
    setHomeAgendaProgress('batch',{paused:true});
  }
},{capture:true,passive:true});
for(const name of ['pointerup','pointercancel']){
  document.addEventListener(name,event=>{
    if(!event.isTrusted)return;
    _homeAgendaPointers.delete(event.pointerId);
    _homeAgendaLastInteraction = performance.now();
    if(_homeQuickLogBatch && _homeQuickLogBatch.paused && !homeQuickLogBatchHolding()){
      const batch = _homeQuickLogBatch;
      batch.paused = false;
      const rem = Math.max(320,batch.settleAt - performance.now());
      batch.settleAt = performance.now() + rem;
      clearTimeout(batch.settleTimer);
      clearTimeout(batch.holdTimer);
      const tok = batch.token;
      batch.settleTimer = setTimeout(()=>attemptHomeQuickLogCommit(tok),rem);
      setHomeAgendaProgress('batch',{durationMs:rem,paused:false});
    }
  },{capture:true,passive:true});
}
for(const name of ['scroll','input','keydown','focusout']){
  document.addEventListener(name,event=>{
    // Disabling stale controls can blur the tapped button. That is part of
    // this update, rather than a new gesture that needs another quiet period.
    if(name !== 'focusout' || !event.target.closest?.('[inert]')){
      _homeAgendaLastInteraction = performance.now();
    }
    if(name === 'scroll' && _homeQuickLogBatch){
      const t = event.target;
      const onHomeScroll = t === document || t === document.documentElement || t === document.body
        || (t && t.classList && t.classList.contains('pane-list'));
      if(onHomeScroll){
        const batch = _homeQuickLogBatch;
        const tok = batch.token;
        const targetAt = performance.now() + HOME_QUICK_LOG_SCROLL_EXTEND_MS;
        if(targetAt > batch.settleAt)batch.settleAt = targetAt;
        clearTimeout(batch.settleTimer);
        clearTimeout(batch.scrollResumeTimer);
        batch.paused = true;
        setHomeAgendaProgress('batch',{paused:true});
        const rem = Math.max(HOME_QUICK_LOG_SCROLL_EXTEND_MS,batch.settleAt - performance.now());
        batch.settleTimer = setTimeout(()=>attemptHomeQuickLogCommit(tok),rem);
        batch.scrollResumeTimer = setTimeout(()=>{
          if(_homeQuickLogBatch !== batch || batch.token !== tok)return;
          if(homeQuickLogBatchHolding())return;
          batch.paused = false;
          const left = Math.max(240,batch.settleAt - performance.now());
          setHomeAgendaProgress('batch',{durationMs:left,paused:false});
        },90);
      }
    }
    // The reveal never locks scrolling. Move the decorative snapshot with the
    // page using one composited transform, rather than leaving it floating.
    const reveal = _homeAgendaReveal;
    if(name === 'scroll' && reveal?.started && reveal.cover){
      const delta = reveal.scrollY-window.scrollY + reveal.paneScroll
        - (reveal.list.closest('.pane-list')?.scrollTop || 0);
      reveal.cover.firstElementChild.style.transform = `translateY(${delta}px)`;
    }
  },{capture:true,passive:true});
}
window.addEventListener('blur',()=>{_homeAgendaPointers.clear();});
document.addEventListener('visibilitychange',()=>{
  if(document.hidden){
    _homeAgendaPointers.clear();
    if(_homeQuickLogBatch){
      cancelHomeQuickLogBatch('document hidden');
      render();
    }
    cancelHomeAgendaReveal();
    if(!_optimizerHomeRequestKey)finishHomeAgendaUpdate();
  }
});

function homeAgendaInteractionActive(){
  const focused = document.activeElement;
  const sheet = focused?.closest('.sheet-wrap');
  const editing = focused && (focused.matches('input,textarea,select') || focused.isContentEditable)
    && !focused.closest('[inert]') && (!sheet || sheet.classList.contains('open'));
  // Once foreground controls are covered, the minimum skeleton duration
  // already protects the initiating tap. Only newer input extends the wait.
  const recentInput = performance.now() - _homeAgendaLastInteraction < HOME_AGENDA_QUIET_MS
    && (_homeAgendaUpdateStarted == null || _homeAgendaLastInteraction > _homeAgendaUpdateStarted);
  return document.hidden || Boolean(_homeAgendaReveal) || Boolean(_homeQuickLogBatch)
    || _homeAgendaPointers.size > 0
    || recentInput
    || Boolean(editing);
}

async function waitForHomeAgendaQuiet(isCurrent){
  const bufferMs = $('list')?.classList.contains('is-quick-log-swap')
    ? HOME_QUICK_LOG_BUFFER_MS : HOME_AGENDA_BUFFER_MS;
  while(isCurrent()){
    const buffering = _homeAgendaUpdateStarted != null
      && performance.now() - _homeAgendaUpdateStarted < bufferMs;
    if(!buffering && !homeAgendaInteractionActive())return true;
    await new Promise(resolve=>setTimeout(resolve,80));
  }
  return false;
}

async function bufferHomeAgendaPaint(isCurrent){
  if(!await waitForHomeAgendaQuiet(isCurrent))return false;
  // A slow cold boot may have exposed the grouped fallback without a week.
  if($('list')?.querySelector('.ting-card')){
    beginHomeAgendaUpdate();
    return waitForHomeAgendaQuiet(isCurrent);
  }
  return true;
}

function beginHomeAgendaUpdate({quickLog = false} = {}){
  const list = $('list');
  if(!list || list.classList.contains('is-agenda-updating'))return;
  cancelHomeAgendaReveal();
  buildHomeAgendaSkeletons(list);
  let status = $('home-agenda-update-status');
  if(!status){
    status = document.createElement('div');
    status.id = 'home-agenda-update-status';
    status.className = 'sr-only';
    status.setAttribute('role','status');
    status.setAttribute('aria-atomic','true');
    list.before(status);
  }
  // Keep announcements outside the inert list so assistive technology can
  // explain why its old controls are temporarily unavailable.
  status.textContent = 'Updating agenda…';
  _homeAgendaUpdateStarted = performance.now();
  list.classList.toggle('is-quick-log-swap',quickLog);
  setHomeAgendaProgress(quickLog ? 'ready' : 'solving');
  // Establish the transparent overlay before starting its short crossfade.
  void list.offsetWidth;
  list.classList.add('is-agenda-updating');
  list.setAttribute('aria-busy','true');
  list.inert = true;
}

function finishHomeAgendaUpdate(){
  const list = $('list');
  // The launch screen already owns the first fade (including native). Don't
  // measure an invisible snapshot or leave cards inert after it disappears.
  const changing = document.documentElement.dataset.launchState !== 'loading'
    && (_homeAgendaUpdateStarted != null || Boolean(list?.querySelector('.home-loading')));
  const cover = changing && list ? captureHomeAgendaSkeletonCover(list) : null;
  if(list){
    list.classList.remove('is-agenda-updating');
    list.querySelectorAll('.agenda-skeleton-face').forEach(face=>face.remove());
    if(changing)revealHomeAgenda(list,cover);
    else if(!_homeAgendaReveal){list.inert = false;list.removeAttribute('aria-busy');}
  }
  _homeAgendaUpdateStarted = null;
  if(!_homeQuickLogBatch)setHomeAgendaProgress('');
}

// Older keys may contain a week solved by a previous Worker even when the page
// scripts have updated. They are derived data only, so remove them eagerly.
try{
  localStorage.removeItem('tings_home_agenda_cache_v1');
  localStorage.removeItem('tings_home_agenda_cache_v2');
  localStorage.removeItem('tings_home_agenda_cache_v3');
  localStorage.removeItem('tings_home_agenda_cache_v4');
  localStorage.removeItem('tings_home_agenda_cache_v5');
  localStorage.removeItem('tings_home_agenda_cache_v6');
  localStorage.removeItem('tings_home_agenda_cache_v7');
  localStorage.removeItem('tings_home_agenda_cache_v8');
  localStorage.removeItem('tings_home_agenda_cache_v9');
}catch(_){}

function showHomeAgendaLoading(){
  const list = $('list');
  if(!list || list.querySelector('.home-loading'))return;
  list.innerHTML = '<div class="home-loading" role="status" aria-label="loading agenda"><span></span><span></span><span></span></div>';
}

function homeAgendaCacheStateKey(data){
  return homePlannerStateKey(data,dayStart(Date.now()));
}

function readHomeAgendaCacheRecord(data){
  try{
    const cached = Storage.read(HOME_AGENDA_CACHE_KEY);
    if(!cached || cached.version !== HOME_AGENDA_CACHE_VERSION || !Array.isArray(cached.week?.days) || !cached.week.days.length)return null;
    if(cached.key !== homeAgendaCacheStateKey(data))return null;
    if(dateKey(cached.savedAt) !== dateKey(Date.now()))return null;
    return cached;
  }catch(_){
    return null;
  }
}

function cachedHomeAgenda(data){
  try{
    const cached = readHomeAgendaCacheRecord(data);
    if(!cached)return null;
    const week = cached.week;
    for(const day of week.days || []){
      for(const row of day.timeline || []){
        if(row && row.i != null)row.h = data[row.i] || null;
      }
      for(const item of day.agendaItems || []){
        if(item && item.i != null)item.h = data[item.i] || null;
      }
    }
    return week;
  }catch(_){
    return null;
  }
}

function homeAgendaCacheIsFresh(data){
  const cached = readHomeAgendaCacheRecord(data);
  if(!cached)return false;
  return (Date.now() - Number(cached.savedAt || 0)) <= HOME_AGENDA_CACHE_FRESH_MS;
}

function saveHomeAgendaCache(data,week){
  if(!week || !Array.isArray(week.days))return;
  try{
    plannerPerfMark('planner-cache-write-start');
    // Habit records are already persisted once and every planner row carries
    // its stable data index. Omitting repeated `h` objects keeps this cache
    // small even for histories with hundreds of logs.
    const leanWeek = week.__lean ? week : leanAgendaWeek(week);
    if(leanWeek && leanWeek.__lean)delete leanWeek.__lean;
    Storage.write(HOME_AGENDA_CACHE_KEY,{
      version:HOME_AGENDA_CACHE_VERSION,
      savedAt:Date.now(),
      key:homeAgendaCacheStateKey(data),
      week:leanWeek
    });
    plannerPerfMark('planner-cache-write-end');
  }catch(_){}
}

// View-only state such as an expanded blocked group does not change placement.
// Repaint from the already solved week so the interaction responds immediately
// even if travel-cache background writes changed the next optimizer key.
function renderHomePresentationOnly(){
  if(!sortSettings && typeof loadSortSettings === 'function')sortSettings = loadSortSettings();
  if(_homeAgendaUpdateStarted != null || _homeQuickLogBatch)return;
  if(_homeAgendaReveal){
    // Coalesce view changes during the fade; do not lose a setting change
    // merely because its first request arrived while controls were covered.
    if(!_homeAgendaReveal.presentationQueued){
      _homeAgendaReveal.presentationQueued = true;
      _homeAgendaRevealPromise.then(()=>{
        if(!_homeAgendaReveal)renderHomePresentationOnly();
      });
    }
    return;
  }
  if(_homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)){
    if(homeCardFaceChanged()){
      render();
      return;
    }
    render({__fromOptimizer:true,__optimizedWeek:_homeRenderedWeek});
    return;
  }
  render();
}

// ASYNC COORDINATOR: keep week planning outside the UI thread in both modes.
// A same-day cached or currently mounted week provides a stable view while the
// worker solves. A first-ever cold open keeps its skeleton until that result.
function adoptHomeAgendaReadyState(week,data,claimLiveKey){
  if(!week || !Array.isArray(week.days))return;
  _optimizerHomeReadyWeek = week;
  _optimizerHomeReadyDirtyKey = homePlannerDirtyKey(data);
  if(claimLiveKey)_optimizerHomeReadyKey = optimizerHomeStateKey(data);
}

function scheduleIdlePlannerWarmAndBuild(data,opts){
  if(_idlePlannerRefreshTimer != null)return;
  const run = ()=>{
    _idlePlannerRefreshTimer = null;
    if(typeof document !== 'undefined' && document.visibilityState === 'hidden')return;
    // A tap or edit can supersede the cached plan before the first idle frame.
    if(_homeQuickLogBatch || _optimizerHomeRequestKey || !_homeRenderedWeek)return;
    // Warm is fire-and-forget and exact-mode only — never block the replan
    // behind a GLPK compile (especially in fast mode).
    const exact = Boolean(
      (typeof sortSettings !== 'undefined' && sortSettings && sortSettings.agendaOptimizer)
      && !(typeof agendaPlannerForcedFast === 'function' && agendaPlannerForcedFast())
    );
    if(exact && typeof warmAgendaPlannerWorker === 'function'){
      void warmAgendaPlannerWorker();
    }
    const live = typeof load === 'function' ? load() : data;
    // Fresh cache already is a solved week. Keep or slide it on idle so cold
    // open does not immediately spend the 4s GLPK budget. A day-0 re-solve
    // only runs when the clock actually needs a new packing. If that mounted
    // plan is still only feasible, spend idle time on background refinement.
    let reuseFarDays = true;
    if(_optimizerHomeReadyDirtyKey === homePlannerDirtyKey(live)){
      const plan = homeAgendaTickPlan(_homeRenderedWeek,Date.now());
      if(plan.kind === 'keep' || plan.kind === 'clock-shift'){
        tickHomeAgendaWhileOpen();
        adoptHomeAgendaReadyState(_homeRenderedWeek,live,true);
        _homeListFingerprint = homeListFingerprint();
        if(exact)maybeScheduleHomeAgendaRefinement(_homeRenderedWeek);
        return;
      }
      if(plan.reuseFarDays === false)reuseFarDays = false;
    }
    queueOptimizedHomeRender(live,{
      ...(opts || {}),
      __backgroundRefresh:true,
      __fromIdleRefresh:true,
      __skipFreshnessGate:true,
      __forceReplan:true,
      __reuseFarDays:reuseFarDays
    });
  };
  if(typeof requestIdleCallback === 'function'){
    _idlePlannerRefreshTimer = requestIdleCallback(run,{timeout:200});
  }else{
    _idlePlannerRefreshTimer = setTimeout(run,50);
  }
}

// Unfinished morning work, weather, and location changes must reopen later
// days. Clock-driven keep/shift/imminent ticks of the same revision may reuse.
function homeAgendaClockRefreshMayReuseFarDays(opts){
  if(!opts)return true;
  if(opts.__reuseFarDays === false)return false;
  if(opts.__weatherChanged || opts.__locationChanged)return false;
  return true;
}

// Only a clock-driven refresh of the same planner revision may replay the
// mounted packing. Forced weather/location/data refreshes need a real solve so
// their changed costs and deferral signals can affect the agenda. An unfinished
// fill that may need another day also cannot replay tomorrow's clocks.
function homeAgendaShouldReuseIncumbent(day0Only,opts,dirtyKey,priorPlacements){
  if(!homeAgendaClockRefreshMayReuseFarDays(opts))return false;
  if(day0Only)return true;
  if(!Array.isArray(priorPlacements) || !priorPlacements.length)return false;
  if(_optimizerHomeReadyDirtyKey !== dirtyKey)return false;
  return Boolean(opts && (opts.__tickReplan || opts.__fromIdleRefresh));
}

// Card text, emoji, color, priority, and logs can change without moving a
// clock. The plan signature ignores those, so a same-plan solve would leave
// the previous card on screen until the next full paint (often a reopen).
function homeLogFaceToken(log){
  if(log == null)return '';
  if(typeof log !== 'object')return String(log);
  return [
    log.ts || 0,
    log.plan ? 'p' : '',
    log.minutes != null ? `m${log.minutes}` : '',
    log.value != null ? `v${log.value}` : ''
  ].join('');
}

function homeCardFaceSignature(data = (typeof load === 'function' ? load() : [])){
  if(!Array.isArray(data))return '';
  const habits = data.map(h=>{
    if(!h)return '';
    const logs = Array.isArray(h.logs) ? h.logs : [];
    let logSig = '';
    for(let i = 0;i < logs.length;i += 1)logSig += `${homeLogFaceToken(logs[i])},`;
    return [
      h.hid || '',
      h.name || '',
      h.emoji || '',
      h.emojiBgColor || '',
      h.type || '',
      h.priority ?? '',
      h.pinned ? 1 : 0,
      h.snoozedUntil || 0,
      (h.snoozedDates || []).join(','),
      h.lastLog || 0,
      h.dueDate || 0,
      h.eventTime || 0,
      h.planByDate || 0,
      h.hardDue ? 1 : 0,
      h.target || '',
      h.trackOnly ? 1 : 0,
      h.durationMinutes || 0,
      h.breakable ? 1 : 0,
      h.tapStartsSession ? 1 : 0,
      h.minChunkMinutes || 0,
      (h.topics || []).join(','),
      (h.locationIds || []).join(','),
    (h.locationTypes || []).join(','),
      (h.allowedWeekdays || []).join(','),
      JSON.stringify([h.allowedMonthDays,h.allowedOrdinalWeekdays,h.preferredWeekdays,h.preferredMonthDays,h.preferredOrdinalWeekdays]),
      h.allowedTimeStart ?? '',
      h.allowedTimeEnd ?? '',
      JSON.stringify(h.appointment || null),
      logSig
    ].join('~');
  }).join('\n');
  // Session controls change even when the planner keeps every row's clock.
  const timer = typeof habitTimer !== 'undefined' ? habitTimer : null;
  const session = typeof getDoingNow === 'function' ? getDoingNow() : null;
  return [
    timer ? [timer.idx,timer.startedAt,timer.targetMs,timer.completionMode].join(':') : '',
    JSON.stringify(session),habits
  ].join('\n');
}

function rememberHomeCardFace(data){
  _homeCardFaceSignature = homeCardFaceSignature(data);
}

function homeCardFaceChanged(data){
  return homeCardFaceSignature(data) !== _homeCardFaceSignature;
}

// Repaint the mounted week from current habit records. Search keeps its own
// result list; a clock-only background solve must not rebuild identical cards.
function repaintMountedHomeForCardFace(week,opts){
  if(!week || !Array.isArray(week.days) || !homeCardFaceChanged())return false;
  if(typeof searchQuery === 'string' && searchQuery.trim())return false;
  const data = typeof load === 'function' ? load() : [];
  if(typeof rehydrateAgendaWeekHabits === 'function'
    && !rehydrateAgendaWeekHabits(week,data,{preserveHabitIds:true}))return false;
  render({
    ...(opts || {}),
    deferAgenda:false,
    __fromOptimizer:true,
    __optimizedWeek:week
  });
  return true;
}

function queueOptimizedHomeRender(data,opts){
  plannerPerfMark('planner-queue-start');
  // The covered DOM keeps its geometry, but planner/native consumers still
  // need current identities immediately after a deletion, undo, or reorder.
  const facesChanged = _homeRenderedWeek && homeCardFaceChanged(data);
  if(_homeRenderedWeek){
    const changedIdentity = _homeRenderedWeek.days?.some(day=>(day.timeline || []).some(row=>
      row.i != null && row.h?.hid !== data[row.i]?.hid));
    rehydrateAgendaWeekHabits(_homeRenderedWeek,data,{preserveHabitIds:true});
    if((changedIdentity || facesChanged) && typeof syncAutoMarkChunkPlans === 'function'){
      syncAutoMarkChunkPlans(data,_homeRenderedWeek);
    }
    const indices = new Map(data.map((h,i)=>[h.hid,i]));
    document.querySelectorAll('#list .swipe-row[data-hid]').forEach(row=>{
      const i = indices.get(row.dataset.hid);
      if(i == null || row.dataset.realIdx === String(i))return;
      row.dataset.realIdx = String(i);
      const card = row.querySelector('.ting-card');
      if(card)card.dataset.real = String(i);
    });
  }
  const key = optimizerHomeStateKey(data);
  const dirtyKey = homePlannerDirtyKey(data);
  const exactMode = Boolean(sortSettings && sortSettings.agendaOptimizer);
  const quickLogPresolve = Boolean(opts && opts.__quickLogPresolve);
  if(!quickLogPresolve && _optimizerHomeReadyKey === key && _optimizerHomeReadyWeek){
    if(opts && opts.__backgroundRefresh
      && homeAgendaPlanSignature(_homeRenderedWeek,data) === homeAgendaPlanSignature(_optimizerHomeReadyWeek,data)
      && !facesChanged){
      _homeRenderedWeek = _optimizerHomeReadyWeek;
      if(typeof syncAutoMarkChunkPlans === 'function')syncAutoMarkChunkPlans(data,_homeRenderedWeek);
      _homeListFingerprint = homeListFingerprint();
      return false;
    }
    render({...opts,__fromOptimizer:true,__optimizedWeek:_optimizerHomeReadyWeek});
    _homeListFingerprint = homeListFingerprint();
    return true;
  }
  // Background tick: dirty key unchanged → skip the worker entirely.
  // Forced reopen (hidden ≥60s) still replans; may use day0Only when dirty matches.
  if(opts && opts.__backgroundRefresh && !opts.__forceReplan
    && _optimizerHomeReadyDirtyKey
    && _optimizerHomeReadyDirtyKey === dirtyKey
    && _optimizerHomeReadyWeek){
    _homeListFingerprint = homeListFingerprint();
    return false;
  }
  if(_optimizerHomeRequestKey === key){
    if(quickLogPresolve)return false;
    // Request de-dupe must not swallow a foreground presentation change made
    // while that solve is active. Repaint from the stable mounted plan; do not
    // start or publish another scheduling result.
    if(!$('list')?.classList.contains('is-agenda-updating') && !(opts && opts.__backgroundRefresh)
      && _homeRenderedWeek && Array.isArray(_homeRenderedWeek.days)){
      if(facesChanged)return repaintMountedHomeForCardFace(_homeRenderedWeek,opts);
      render({...opts,__fromOptimizer:true,__optimizedWeek:_homeRenderedWeek});
      _homeListFingerprint = homeListFingerprint();
      return true;
    }
    return false;
  }
  // A save/log/add can invalidate an exact solve that is still running. Do not
  // queue the user's new plan behind obsolete work: terminate it and let this
  // foreground request start a fresh solve.
  if(_optimizerHomeRequestKey && _optimizerHomeRequestKey !== key
    && (!(opts && opts.__backgroundRefresh) || (opts && opts.__locationChanged))){
    supersedeHomeOptimizerRequest('planner state changed during solve');
  }

  // Background refreshes and quick-log pre-solves keep the current DOM stationary.
  // Direct/cold renders use the latest compatible plan, avoiding both a blank
  // launch and reordered phases.
  let paintedFromCache = false;
  const refreshMounted = opts?.__skipFreshnessGate && _homeRenderedWeek && !facesChanged;
  if(!opts?.__backgroundRefresh && !quickLogPresolve && !refreshMounted){
    plannerPerfMark('planner-cache-read');
    const cached = cachedHomeAgenda(data);
    if(cached){
      render({...opts,__fromOptimizer:true,__optimizedWeek:cached});
      paintedFromCache = !(opts && opts.__skipFreshnessGate);
      // Seed day0Only without claiming the live minute key, so idle can still
      // refresh today when the clock has moved, while far days reuse this week.
      adoptHomeAgendaReadyState(cached,data,false);
    }else if(_homeRenderedWeek && $('list')?.querySelector('.ting-card')){
      // Keep the old geometry under placeholders. Logging must not expose an
      // intermediate residual agenda that moves again when the solve lands.
      beginHomeAgendaUpdate();
    }else if(!$('list')?.querySelector('.home-loading')){
      // No compatible agenda exists to keep mounted. Stay in the intentional
      // boot animation until planning resolves instead of flashing an unordered
      // due-list between two planned states.
      showHomeAgendaLoading();
    }
    // Cold open with no cache keeps the HTML skeleton until the worker result.
    _homeListFingerprint = homeListFingerprint();
    plannerPerfMark('planner-first-paint');
  }

  // Compatible same-day cache: paint now and let idle keep/shift or day-0
  // reuse own any clock update so cold open does not pay a full-week GLPK.
  if(paintedFromCache && !(opts && opts.__skipFreshnessGate)){
    scheduleIdlePlannerWarmAndBuild(data,opts);
    return true;
  }

  // A foreground or imminent re-solve must not wait behind background
  // refinement, even when the dirty revision is unchanged.
  if(_optimizerHomeRefinementKey){
    cancelHomeAgendaRefinement('planner request superseded refinement');
  }

  const token = ++_optimizerHomeRequestToken;
  _optimizerHomeRequestKey = key;
  syncHomePlannerStatusIndicators();
  const settings = {...(sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {}))};
  // The planner runs in a Worker, where the page's ephemeral GPS coordinate is
  // unavailable. Carry its saved-place id and coordinate for this solve so
  // presence and per-habit proximity radii agree with the main page.
  const livePlannerLocationId = typeof liveLocationId === 'function' ? liveLocationId() : null;
  if(livePlannerLocationId)settings._plannerLiveLocationId = livePlannerLocationId;
  const livePlannerCoord = typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
  if(livePlannerCoord){
    settings._plannerCurrentCoord = {lat:livePlannerCoord.lat,lng:livePlannerCoord.lng};
  }
  const day0Only = Boolean(
    opts && opts.__forceReplan
    && _optimizerHomeReadyDirtyKey === dirtyKey
    && _optimizerHomeReadyWeek
    && homeAgendaClockRefreshMayReuseFarDays(opts)
  );
  const sourceWeek = _homeRenderedWeek || _optimizerHomeReadyWeek;
  const priorPlacements = Array.isArray(opts && opts.__priorPlacements)
    ? opts.__priorPlacements
    : (typeof agendaPriorPlacementsFromWeek === 'function'
      ? agendaPriorPlacementsFromWeek(sourceWeek)
      : (typeof agendaPriorPlacementsFromTimeline === 'function'
        ? agendaPriorPlacementsFromTimeline(
          sourceWeek && sourceWeek.days && sourceWeek.days[0]
            && sourceWeek.days[0].timeline || [],
          sourceWeek && sourceWeek.days && sourceWeek.days[0] && sourceWeek.days[0].dayBase
        )
        : []));
  const buildOpts = {
    dirtyKey,
    day0Only,
    reuseIncumbent:homeAgendaShouldReuseIncumbent(
      day0Only,opts,dirtyKey,priorPlacements
    ),
    tickReplan:Boolean(opts && opts.__tickReplan),
    glpkLimitSeconds:opts && opts.__tickReplan
      ? (typeof HOME_AGENDA_TICK_GLPK_LIMIT_SECONDS === 'number'
        ? HOME_AGENDA_TICK_GLPK_LIMIT_SECONDS : 10)
      : 0,
    incumbentSolveStatus:sourceWeek && sourceWeek.plannerSolveStatus || '',
    priorPlacements,
    memoDays:(day0Only || homeAgendaShouldReuseIncumbent(day0Only,opts,dirtyKey,priorPlacements)) && typeof memoDaysFromWeek === 'function'
      ? memoDaysFromWeek(sourceWeek)
      : []
  };
  if(!exactMode)buildOpts.fastGraph = true;
  _optimizerHomeWorkerInFlight = true;
  const optimizerBuild = typeof buildWeekAgendaOffMain === 'function'
    ? buildWeekAgendaOffMain(data,settings,7,exactMode ? 'exact' : 'fast',buildOpts)
    : buildWeekAgendaAsync(data,settings,7,buildOpts);
  // A compatible plan stays interactive. Avoid flashing the bar for quick
  // cache checks, and leave routine clock ticks silent.
  const refreshTimer = (opts?.__reopenRefresh || opts?.__fromIdleRefresh)
    ? setTimeout(()=>{
        if(token === _optimizerHomeRequestToken && _optimizerHomeWorkerInFlight
          && !_homeQuickLogBatch && _homeAgendaUpdateStarted == null)setHomeAgendaProgress('solving');
      },200)
    : null;
  // Keep the intentional cold-open animation, but never indefinitely. If a
  // phone's Worker/WASM bring-up stalls, reveal the usable grouped list after
  // a bounded wait; the exact result still replaces it when it arrives.
  let showedFallback = false;
  const coldBootTimer = $('list')?.querySelector('.home-loading')
    ? setTimeout(()=>{
        if(token !== _optimizerHomeRequestToken)return;
        if($('list')?.querySelector('.home-loading')){
          render({...opts,deferAgenda:true});
          showedFallback = true;
          setHomeAgendaProgress('solving');
        }
      },HOME_COLD_BOOT_SKELETON_MAX_MS)
    : null;
  _optimizerHomeRenderError = null;
  _optimizerHomeRenderPromise = optimizerBuild.then(async week=>{
    if(coldBootTimer != null)clearTimeout(coldBootTimer);
    if(token !== _optimizerHomeRequestToken)return;
    _optimizerHomeWorkerInFlight = false;
    if(opts && opts.__quickLogGate){
      const proceed = await homeQuickLogResultReady(opts.__quickLogGate);
      if(!proceed || token !== _optimizerHomeRequestToken)return;
    }
    if(!Array.isArray(week?.days) || !week.days.length)throw new Error('Missing home agenda');
    const currentData = load();
    const changed = homeAgendaPlanSignature(_homeRenderedWeek,currentData) !== homeAgendaPlanSignature(week,currentData);
    // A minute rollover during a long solve invalidates the result. Retry
    // before covering a usable list, then recheck after the gesture buffer.
    if((changed || homeCardFaceChanged(currentData) || _homeAgendaUpdateStarted != null)
      && key === optimizerHomeStateKey(currentData)
      && !await bufferHomeAgendaPaint(()=>token === _optimizerHomeRequestToken))return;
    _optimizerHomeRequestKey = '';
    syncHomePlannerStatusIndicators();
    const live = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : null);
    if(!live)return;
    if(key !== optimizerHomeStateKey(load())){
      const retryOpts = opts ? {...opts} : {};
      delete retryOpts.__quickLogPresolve;
      delete retryOpts.__quickLogGate;
      // A clock retry must not send visible fallback cards back to launch.
      if(showedFallback && !homeCardFaceChanged())retryOpts.__backgroundRefresh = true;
      if(retryOpts.__backgroundRefresh)queueOptimizedHomeRender(load(),retryOpts);
      else render(retryOpts);
      return;
    }
    const liveData = load();
    // Worker posts a lean week (no `h`). Re-attach before any consumer reads names.
    if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(week,liveData);
    // In exact mode a timed-out solve returns the heuristic fallback. A cached
    // planned week can stay mounted; on a first-ever load, use that fallback
    // rather than leaving the user on the unplanned basic list.
    if(exactMode && !week.optimized){
      if(!_homeRenderedWeek || _homeAgendaUpdateStarted != null){
        render({...opts,__fromOptimizer:true,__optimizedWeek:week});
        // Rendering may persist automatic chunk plans and bump the planner
        // revision. Cache only after those writes so the record is not stale
        // the instant it is created.
        saveHomeAgendaCache(load(),week);
        _homeListFingerprint = homeListFingerprint();
      }
      return;
    }
    if(exactMode)resetHomeAgendaRefinementProgress(dirtyKey,{
      before:_optimizerHomeReadyWeek || _homeRenderedWeek,after:week,data:liveData
    });
    _optimizerHomeReadyWeek = week;
    if(_homeAgendaUpdateStarted == null
      && !(opts && opts.__locationChanged)
      && homeAgendaPlanSignature(_homeRenderedWeek,liveData) === homeAgendaPlanSignature(week,liveData)){
      _homeRenderedWeek = week;
      if(typeof syncAutoMarkChunkPlans === 'function')syncAutoMarkChunkPlans(liveData,week);
      // Same clocks can still be a new name, emoji, color, or log. Paint those
      // before claiming the ready key; a pure clock match stays on the DOM.
      repaintMountedHomeForCardFace(week,opts);
      const stableData = load();
      _optimizerHomeReadyKey = optimizerHomeStateKey(stableData);
      _optimizerHomeReadyDirtyKey = homePlannerDirtyKey(stableData);
      saveHomeAgendaCache(stableData,week);
      _homeListFingerprint = homeListFingerprint();
      if(exactMode && !(opts && opts.__weatherChanged))scheduleHomeAgendaRefinement(stableData,settings,week);
      syncHomePlannerStatusIndicators();
      if(typeof plannerPerfDump === 'function')plannerPerfDump('home');
      return;
    }
    render({...opts,__fromOptimizer:true,__optimizedWeek:week});
    const stableData = load();
    // Rendering can persist automatic chunk plans. Claim/cache the state after
    // that revision bump so a background tick or location refresh does not
    // immediately launch the same solve again.
    _optimizerHomeReadyKey = optimizerHomeStateKey(stableData);
    _optimizerHomeReadyDirtyKey = homePlannerDirtyKey(stableData);
    saveHomeAgendaCache(stableData,week);
    _homeListFingerprint = homeListFingerprint();
    if(exactMode && !(opts && opts.__weatherChanged))scheduleHomeAgendaRefinement(stableData,settings,week);
    if(typeof plannerPerfDump === 'function')plannerPerfDump('home');
  }).catch(async error=>{
    if(coldBootTimer != null)clearTimeout(coldBootTimer);
    if(token !== _optimizerHomeRequestToken)return;
    _optimizerHomeWorkerInFlight = false;
    if(opts && opts.__quickLogGate){
      const proceed = await homeQuickLogResultReady(opts.__quickLogGate);
      if(!proceed || token !== _optimizerHomeRequestToken)return;
    }
    if(quickLogPresolve && !await waitForHomeAgendaQuiet(()=>token === _optimizerHomeRequestToken))return;
    _optimizerHomeRenderError = error;
    _optimizerHomeRequestKey = '';
    syncHomePlannerStatusIndicators();
    // After a mutation the mounted week can lack a restored item. Rebuild
    // from saved records if no replacement plan is available.
    if(quickLogPresolve || $('list')?.querySelector('.home-loading'))render({...opts,deferAgenda:true});
    else if(_homeAgendaUpdateStarted != null && _homeRenderedWeek){
      render({...opts,__fromOptimizer:true,__optimizedWeek:_homeRenderedWeek});
    }
    finishHomeAgendaUpdate();
  }).finally(()=>{
    clearTimeout(refreshTimer);
    if(token === _optimizerHomeRequestToken && !_homeQuickLogBatch && _homeAgendaUpdateStarted == null){
      setHomeAgendaProgress('');
    }
  });
  return true;
}

// Follow superseding foreground solves too (for example a calendar change
// arriving during a manual refresh), without waiting for idle refinement.
async function waitForHomeAgendaRender(){
  let pending, batch;
  do{
    batch = _homeQuickLogBatchPromise;
    await batch;
    pending = _optimizerHomeRenderPromise;
    await pending;
    await _homeAgendaRevealPromise;
  }while(batch !== _homeQuickLogBatchPromise || pending !== _optimizerHomeRenderPromise);
  if(_optimizerHomeRenderError)throw _optimizerHomeRenderError;
}

// Immediate feedback for a saved travel override. The optimized replan still
// runs, but the tapped edge shows its edited value while GLPK is working.
function markHomeTravelEdgeEdited(fromId,toId,minutes){
  const mins = Math.max(1,Math.round(Number(minutes) || 1));
  document.querySelectorAll('#list .travel-card').forEach(card=>{
    const sameEdge = (card.dataset.travelFrom === fromId && card.dataset.travelTo === toId)
      || (card.dataset.travelFrom === toId && card.dataset.travelTo === fromId);
    if(!sameEdge)return;
    card.classList.add('is-edited');
    const copy = card.querySelector('span');
    if(copy)copy.textContent = copy.textContent.replace(/\b\d+\s+min\b/,`${mins} min`);
    if(!card.querySelector('.travel-edit-mark')){
      const icon = document.createElement('i');
      icon.className = 'ti ti-pencil travel-edit-mark';
      icon.setAttribute('aria-hidden','true');
      card.appendChild(icon);
    }
  });
}

function nextPendingAgendaIndex(rows,now){
  if(!Array.isArray(rows))return -1;
  for(let i = 0;i < rows.length;i += 1){
    const row = rows[i];
    if(row && (row.kind === 'fill' || row.kind === 'scheduled') && Number(row.end) > now){
      return i;
    }
  }
  return -1;
}

function shiftAgendaFillToNow(rows,idx,now){
  const row = rows[idx];
  if(!row || row.kind !== 'fill' || row.hard)return null;
  if(agendaRowHasFixedStart(row))return null;
  const newStart = typeof ceilToMinutes === 'function' ? ceilToMinutes(now,1) : Math.ceil(now / 60000) * 60000;
  // A clock-only slide must not carry an item beyond its published last fit.
  if(Number.isFinite(row.dropAt) && newStart>=row.dropAt)return null;
  const delta = newStart - Number(row.start);
  if(!(delta > 0))return null;
  const maxShift = typeof HOME_AGENDA_SHIFT_MAX_MS === 'number' ? HOME_AGENDA_SHIFT_MAX_MS : 15 * 60 * 1000;
  if(delta > maxShift)return null;
  let prevEnd = null;
  for(let i = idx - 1;i >= 0;i -= 1){
    if(rows[i] && (rows[i].kind === 'fill' || rows[i].kind === 'scheduled')){
      prevEnd = Number(rows[i].end);
      break;
    }
  }
  const inbound = idx > 0 && rows[idx - 1] && rows[idx - 1].kind === 'travel' ? rows[idx - 1] : null;
  if(inbound && prevEnd != null && Number(inbound.start) + delta < prevEnd - 1)return null;
  let nextStart = Infinity;
  for(let i = idx + 1;i < rows.length;i += 1){
    if(rows[i] && (rows[i].kind === 'fill' || rows[i].kind === 'scheduled')){
      nextStart = Number(rows[i].start);
      break;
    }
  }
  const outbound = rows[idx + 1] && rows[idx + 1].kind === 'travel' ? rows[idx + 1] : null;
  const outboundDur = outbound ? Number(outbound.end) - Number(outbound.start) : 0;
  if(Number(row.end) + delta + outboundDur > nextStart + 1)return null;
  const start = inbound ? idx - 1 : idx;
  const end = outbound ? idx + 1 : idx;
  return rows.map((entry,i)=>{
    if(i < start || i > end)return entry;
    return {...entry,start:Number(entry.start) + delta,end:Number(entry.end) + delta};
  });
}

// PURE: decide what the 60-second home loop should do with the last plan.
//   keep            — next item is still well in the future; reuse the week
//   clock-shift     — next fill started in the past; slide it by a few minutes
//   imminent-solve  — next row is a couple of minutes away, or a slide would clash
function homeAgendaTickPlan(week,now = Date.now()){
  const day = week && Array.isArray(week.days) ? week.days[0] : null;
  if(!day || !Array.isArray(day.timeline))return {kind:'keep'};
  const todayBase = typeof dayStart === 'function' ? dayStart(now) : now;
  if(Number(day.dayBase) && Number(day.dayBase) !== todayBase)return {kind:'imminent-solve'};
  const doing=typeof getDoingNow==='function' ? getDoingNow() : null;
  if(day.timeline.some(row=>row && row.kind==='fill' && Number.isFinite(row.dropAt) && row.dropAt<=now
    && !(doing && isDoingNowActive(doing) && row.h?.hid===doing.hid))){
    // A leave-by cutoff can precede the visible start by a long journey. Do
    // not keep that impossible row until its start gets into the imminent
    // band; refresh at the cutoff with the ordinary four-second budget.
    return {kind:'imminent-solve',reuseFarDays:!agendaClockRefreshNeedsFarDays(day,now),extraBudgetAllowed:false};
  }
  // A cached fill that has passed without a matching log is unfinished work,
  // not reusable history. Repack it instead of keeping a stale morning plan
  // merely because the next still-future row is hours away.
  if(day.timeline.some(row=>row && row.kind === 'fill' && Number(row.end) <= now)){
    // Unfinished work may need another day. Do not freeze tomorrow's memo.
    return {kind:'imminent-solve',reuseFarDays:!agendaClockRefreshNeedsFarDays(day,now)};
  }
  const idx = nextPendingAgendaIndex(day.timeline,now);
  if(idx < 0)return {kind:'keep'};
  const row = day.timeline[idx];
  const until = Number(row.start) - now;
  if(agendaRowHasFixedStart(row) && until <= 0 && Number(row.end) > now)return {kind:'keep'};
  const imminentMs = typeof HOME_AGENDA_IMMINENT_MS === 'number' ? HOME_AGENDA_IMMINENT_MS : 3 * 60 * 1000;
  if(typeof getDoingNow === 'function' && typeof isDoingNowActive === 'function'){
    const doing = getDoingNow();
    if(doing && isDoingNowActive(doing) && row.h && row.h.hid === doing.hid)return {kind:'keep'};
  }
  if(row.kind === 'scheduled'){
    return until <= imminentMs ? {kind:'imminent-solve'} : {kind:'keep'};
  }
  if(until > imminentMs)return {kind:'keep'};
  if(until > 0)return {kind:'imminent-solve'};
  const timeline = shiftAgendaFillToNow(day.timeline,idx,now);
  if(!timeline)return {kind:'imminent-solve'};
  return {kind:'clock-shift',timeline};
}

function tickHomeAgendaWhileOpen(){
  if(!_homeRenderedWeek || !Array.isArray(_homeRenderedWeek.days))return false;
  if(homeAgendaInteractionActive() || _homeAgendaUpdateStarted != null || _homeQuickLogBatch)return true;
  const forecastData=typeof load==='function' ? load() : [];
  const currentDirtyKey = homePlannerDirtyKey(forecastData);
  // If planner inputs (location, coordinates, travel, habits, settings) changed
  // while the app was open, let renderHomeIfChanged() run a real refresh
  // instead of short-circuiting on a wall-clock "keep".
  if(_optimizerHomeReadyDirtyKey && currentDirtyKey !== _optimizerHomeReadyDirtyKey)return false;
  const projected=typeof consumeAgendaDropForecast==='function'
    ? consumeAgendaDropForecast(_homeRenderedWeek,forecastData,currentDirtyKey) : null;
  if(projected && !_optimizerHomeRequestKey){
    cancelHomeAgendaRefinement('using five-minute lookahead');
    resetHomeAgendaRefinementProgress(homePlannerDirtyKey(forecastData),{
      before:_homeRenderedWeek,after:projected,data:forecastData
    });
    render({__fromOptimizer:true,__fromBackgroundRefresh:true,__optimizedWeek:projected});
    _homeRenderedWeek=projected;
    adoptHomeAgendaReadyState(projected,load(),true);
    saveHomeAgendaCache(load(),projected);
    _homeListFingerprint=homeListFingerprint();
    if(typeof queueNativeReminders==='function')queueNativeReminders();
    maybeScheduleHomeAgendaRefinement(projected);
    return true;
  }
  const pendingForecast=typeof reusableAgendaDropForecast==='function'
    ? reusableAgendaDropForecast(_homeRenderedWeek,forecastData,homePlannerDirtyKey(forecastData)) : null;
  const plan = pendingForecast?.requiresWeekReplan && Date.now()>=pendingForecast.targetAt
    ? {kind:'imminent-solve',reuseFarDays:false,extraBudgetAllowed:false}
    : homeAgendaTickPlan(_homeRenderedWeek,Date.now());
  // Until the projected clock, keep this usable pack. A packed-day collision
  // must not trigger another solve for the result already waiting in memory.
  if(pendingForecast && Date.now()<pendingForecast.targetAt && plan.kind==='imminent-solve'){
    maybeScheduleHomeAgendaRefinement(_homeRenderedWeek);
    return true;
  }
  if(plan.kind === 'keep'){
    maybeScheduleHomeAgendaRefinement(_homeRenderedWeek);
    return true;
  }
  if(plan.kind === 'clock-shift'){
    const week = {
      ..._homeRenderedWeek,
      days:_homeRenderedWeek.days.map((day,index)=>index === 0
        ? {...day,timeline:plan.timeline,homeDisplayedTimeline:null}
        : day)
    };
    if(week.dropForecast){
      week.dropForecast={...week.dropForecast,planKey:agendaForecastPlanKey(week,(typeof load==='function' ? load() : []))};
    }
    render({__fromOptimizer:true,__fromBackgroundRefresh:true,__optimizedWeek:week});
    _homeRenderedWeek = week;
    _optimizerHomeReadyWeek = week;
    const data = typeof load === 'function' ? load() : [];
    if(typeof saveHomeAgendaCache === 'function')saveHomeAgendaCache(data,week);
    _homeListFingerprint = homeListFingerprint();
    if(typeof queueNativeReminders === 'function')queueNativeReminders();
    maybeScheduleHomeAgendaRefinement(week);
    return true;
  }
  if(plan.kind === 'imminent-solve'){
    if(_optimizerHomeRequestKey)return true;
    const data = typeof load === 'function' ? load() : [];
    queueOptimizedHomeRender(data,{
      __backgroundRefresh:true,
      __forceReplan:true,
      __tickReplan:plan.extraBudgetAllowed !== false,
      __reuseFarDays:plan.reuseFarDays !== false,
      __priorPlacements:typeof agendaPriorPlacementsFromWeek === 'function'
        ? agendaPriorPlacementsFromWeek(_homeRenderedWeek)
        : (typeof agendaPriorPlacementsFromTimeline === 'function'
          ? agendaPriorPlacementsFromTimeline(
            _homeRenderedWeek.days[0] && _homeRenderedWeek.days[0].timeline,
            _homeRenderedWeek.days[0] && _homeRenderedWeek.days[0].dayBase
          )
          : [])
    });
    return true;
  }
  return false;
}

// RENDER: sync home list only when the freshness key moved. Background paths
// (travel refresh, while-open loop, quiet location updates) should call this
// instead of render() so an unchanged agenda never rebuilds the DOM.
function renderHomeIfChanged(force,opts = {}){
  if(_homeQuickLogBatch)return false;
  const fp = homeListFingerprint();
  if(!force && fp === _homeListFingerprint)return false;
  const data = load();
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const canCompareWeek = Boolean(
    _homeRenderedWeek
    && Array.isArray(_homeRenderedWeek.days)
    && settings
    && settings.preset === 'todayFirst'
    && !(typeof searchQuery === 'string' && searchQuery.trim())
  );

  if(canCompareWeek){
    // Claim this state before starting work so a travel burst or visibility
    // event cannot enqueue the same recalculation repeatedly.
    _homeListFingerprint = fp;
    queueOptimizedHomeRender(data,{
      __backgroundRefresh:true,
      __forceReplan:Boolean(force),
      __weatherChanged:Boolean(opts.__weatherChanged),
      __locationChanged:Boolean(opts.locationChanged),
      __reopenRefresh:Boolean(opts.__reopenRefresh)
    });
    return true;
  }
  const didRender = render();
  if(didRender !== false)_homeListFingerprint = homeListFingerprint();
  return true;
}

// Compat alias — progressive two-phase paint was retired because phase-1 order
// differed from agenda order and caused visible flicker. Callers that still
// name renderProgressive get a single sync render.
