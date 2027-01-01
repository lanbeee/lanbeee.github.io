function buildDayAgenda(data,settings,dayBase,opts = {}){
  const dayKey = dateKey(dayBase);
  const weekday = new Date(dayBase).getDay();
  const planningNow = opts.now != null ? Number(opts.now) : Date.now();
  const isToday = dayStart(planningNow) === dayBase;
  const scheduled = collectScheduledAgendaEvents(data,dayKey,settings);
  const totalMinutes = effectiveAvailabilityMinutes(dayKey,settings);
  const firstOpen = dayClock(dayBase,
    dayFirstOpenMinute(normalizeBlockedTimes(settings.blockedTimes),weekday,dayBase));
  // Missed-occurrence reconstruction asks what the planner would have put on
  // this day before any of its usable windows elapsed. Normal planning still
  // clips today to the current clock.
  const clipAfter = isToday && !opts.fullDay ? agendaPlacementClock(data,planningNow) : firstOpen;
  const slots = buildOpenAgendaSlots(dayKey,scheduled,settings,{clipAfter});
  const slotMinutes = slots.reduce((sum,slot)=>sum + Math.max(0,(slot.end - slot.start) / 60000),0);
  const totalCap = Math.min(totalMinutes,slotMinutes + scheduledBreakableMinutes(scheduled));
  const agendaItems = [];
  if(isToday && !opts.weekMode){
    // Classic single-day agenda: every due/early item competes for today.
    const candidates = [];
    let homeRank = 0;
    for(const i of visibleIndices(data,settings)){
      const h = data[i];
      if(h.type === 'task' && isTaskDone(h))continue;
      if(typeof isFixedAppointment === 'function' ? isFixedAppointment(h)
        : (h.type === 'task' && h.eventTime !== null && !h.breakable))continue;
      if(!h.breakable && hasTimedPlanForDay(h,dayBase))continue;
      const dueToday = includeInTodayAgenda(h,settings);
      const earlyOk = !dueToday && typeof earlyReason === 'function' && Boolean(earlyReason(data,i,settings));
      if(!dueToday && !earlyOk)continue;
      candidates.push({h,i,priority:effectivePriority(h),rank:homeRank++});
    }
    const scarcityState = createDayPlacementState(
      {scheduled,agendaItems:[],totalMinutes:totalCap,slots,dayBase,weekday,isToday:true},
      settings,
      {dayBase,now:Date.now()}
    );
    for(const c of candidates)c.scarcity = scarcityScore(c,[scarcityState]);
    candidates.sort(compareScarcityThenPriority);
    agendaItems.push(...candidates.map(({h,i,priority,scarcity})=>({h,i,priority,scarcity})));
  }
  return { scheduled, agendaItems, totalMinutes:totalCap, usedMinutes:0, remainingMinutes:totalCap, slots, dayKey, weekday, dayBase, isToday,plannedAt:planningNow,startClock:clipAfter,...(!opts.weekMode ? {sourceData:data} : {}) };
}

// Shared by Fast, GLPK and the single-day view. Optional work is inserted only
// after the ordinary agenda is known. The selected trigger activates priority;
// manual commitments and equal/higher-priority work remain protected.
function opportunityFitMatches(fill,fit,state,settings,originState = state){
  const chron = state.fills.filter(entry=>!entry.fill._opportunityAutomatic)
    .slice().sort((a,b)=>a.fit.placeStart-b.fit.placeStart);
  const locationTrigger = opportunityTrigger(fill.h) === 'location';
  if(locationTrigger){
    const triggerPlaces = new Set([
      ...(typeof habitResolvedLocationIds === 'function' ? habitResolvedLocationIds(fill.h,settings.locations) : (fill.h.locationIds || [])),
      ...(fill.h.scheduleOptions || []).map(option=>option.locationId).filter(Boolean)
    ]);
    if(!fit.locId || !triggerPlaces.has(fit.locId))return false;
    const target = (settings.locations || []).find(loc=>loc.id === fit.locId);
    const near = id=>{
      const place = (settings.locations || []).find(loc=>loc.id === id);
      if(!target || !place)return false;
      return haversineMetres(place.lat,place.lng,target.lat,target.lng) <= opportunityRadius(fill.h);
    };
    const atVisit = (source,entries)=>{
      const presence = locationPresenceAt(source,fit.placeStart,entries);
      // Use the actual fix for today's initial presence, before later visits.
      const coord = source.isTodayDay && !settings.pinnedLocationId && typeof currentCoordLocation === 'function' ? currentCoordLocation() : null;
      const hasVisit = entries.some(entry=>entry.fit.locId && entry.fit.placeStart < fit.placeStart)
        || (source.rows || []).some(row=>row.kind === 'scheduled' && row.locationId
          && row.start > source.startClock && row.start < fit.placeStart)
        || locationTiedBlockedIntervals(source).some(block=>block.start > source.startClock && block.start < fit.placeStart);
      if(coord && target && !hasVisit && presence === source.liveLocId){
        if(haversineMetres(coord.lat,coord.lng,target.lat,target.lng) <= opportunityRadius(fill.h))return true;
      }else if(near(presence))return true;
      // The next existing destination may be reached earlier on the same
      // trip. The core fitter reserves the journey and its departure clock.
      const next = hardLocationAnchorsAfter({...source,fills:entries},fit.placeStart)[0];
      return Boolean(next && near(next.locationId) && fit.placeEnd<=next.start);
    };
    if(!atVisit(state,chron))return false;
    const originChron = originState.fills.filter(entry=>!entry.fill._opportunityAutomatic)
      .slice().sort((a,b)=>a.fit.placeStart-b.fit.placeStart);
    if(!atVisit(originState,originChron))return false;
  }
  const guidance = weatherGuidanceForFit(fill,fit,settings);
  const usesWeather = guidance?.profile?.rules?.some(weatherRuleActive);
  if(!locationTrigger && !usesWeather)return false;
  if(!locationTrigger){
    const context = weatherContextForGuidance(guidance,settings);
    const samples = weatherSamplesForInterval(context,fit.placeStart,fit.placeEnd);
    const fresh = (ts,age)=>ts == null || (Number(ts)>0 && Date.now()-Number(ts)<=age);
    if(samples.some(sample=>sample.source === 'near'
      ? !fresh(context?.nearFetchedAt,30*60000)
      : !fresh(context?.weeklyFetchedAt,8*3600000)))return false;
    if(guidance.profile.rules.some(rule=>weatherRuleActive(rule)
      && ['us_aqi','european_aqi'].includes(rule.metric))
      && !fresh(context?.airFetchedAt,8*3600000))return false;
    const weather = weatherFitAssessment(fill,fit,state,settings);
    // Unknown/stale forecasts cannot establish an optional opportunity. Every
    // active metric must be known and meet its bounds, including soft bounds.
    if(!weather?.results?.length || !weather.results.every(result=>result.known && result.pass))return false;
  }
  return true;
}

function placeOpportunityItems(data,dayStates,settings,candidates = [],otherDays = []){
  const optional = data.map((h,i)=>({h,i,priority:effectivePriority(h),eligible:new Set(),urgency:0}))
    .filter(c=>isOpportunityHabit(c.h))
    .sort((a,b)=>a.priority-b.priority || a.i-b.i);
  if(!optional.length)return;
  const displacedTasks = new Map();
  const displacedSessions = new Set();
  for(const c of optional){
    const committedDays = [];
    for(const state of dayStates){
      if(state.rows.some(row=>(row.kind === 'fill' || row.kind === 'scheduled') && row.i === c.i)){
        committedDays.push(state.dayBase);
      }
    }
    for(const day of otherDays){
      if((day.timeline || []).some(row=>(row.kind === 'fill' || row.kind === 'scheduled') && row.i === c.i)){
        committedDays.push(day.dayBase);
      }
    }
    for(const log of planLogEntries(c.h.logs || [])){
      const ts = logTime(log);
      if(Number.isFinite(ts) && dayStart(ts)>=dayStart(Date.now()) && !completedOnDay(c.h,ts)){
        committedDays.push(dayStart(ts));
      }
    }
    for(const state of dayStates){
      if(!opportunityReadyOnDay(c.h,state.dayBase,committedDays))continue;
      if(hasPlannedForDay(c.h,state.dayBase))continue;
      const trial = insertOpportunityOnDay(state,c,settings,candidates.concat(optional));
      if(!trial)continue;
      for(const {fill} of state.fills){
        if(!otherDays.length && habitHasMultipleDailyOccurrences(fill.h)
          && trial.fills.filter(e=>e.fill.i===fill.i).length < state.fills.filter(e=>e.fill.i===fill.i).length){
          displacedSessions.add(fill.i);
        }
      }
      for(const item of candidates.filter(item=>item.h.type === 'task' && !item.pinned)){
        const minutes = source=>source.fills.filter(entry=>entry.fill.i === item.i)
          .reduce((sum,entry)=>sum+entry.fit.durMin,0);
        const lost = minutes(state)-minutes(trial);
        if(lost>0)displacedTasks.set(item.i,{item,after:state.dayBase,
          minutes:lost+(displacedTasks.get(item.i)?.minutes || 0)});
      }
      applyPlacementState(state,trial);
      syncDayAgendaItemsFromFills(state);
      const candidate = candidates.find(item=>item.i === c.i);
      if(candidate)candidate.eligible?.add(state.dayBase);
      else{c.eligible.add(state.dayBase);candidates.push(c);}
      committedDays.push(state.dayBase);
    }
  }
  // Day-choosing tasks retain their existing delay permission. Recover time
  // displaced by a newly active opportunity in later eligible gaps.
  for(const {item,after,minutes} of displacedTasks.values()){
    let remaining = minutes;
    for(const state of dayStates){
      if(!remaining || state.dayBase<=after || !item.eligible?.has(state.dayBase))continue;
      if(item.h.breakable){
        const before = placedBreakableMinutes(state,item.i);
        placeBreakableSessions(state,item,{settings,allowNetwork:false,remainingMinutes:remaining});
        remaining -= placedBreakableMinutes(state,item.i)-before;
      }else{
        const fit = tryPlaceOnDay(state,item,{settings,allowNetwork:false});
        if(fit){commitPlacement(state,item,fit);remaining=0;}
      }
      syncDayAgendaItemsFromFills(state);
    }
  }
  // Optional work can displace a session after quota packing. Retry only
  // affected habits using their remaining quota and unused windows.
  if(displacedSessions.size){
    const affected = candidates.filter(c=>displacedSessions.has(c.i));
    if(placeAdditionalSameDayOccurrences(affected,dayStates,settings))annotateAgendaOccurrenceKeys(candidates,dayStates);
  }
}

// Bounded priority activation. Try spare time first, then at most seven
// lower-priority occupants. Refit those occupants after insertion; preserve
// all other clocks, critical occurrences, active work and coupled links.
function insertOpportunityOnDay(state,c,settings,candidates){
  const originalRows = finalizePlacementRows(state);
  const edges = plannerOrderConstraintsForDay(state.dayBase);
  const linked = new Set(edges.flatMap(edge=>[edge.beforeHid,edge.afterHid]));
  const doing = doingNowForDay(state);
  const victims = [...new Set(state.fills.filter(entry=>{
    const f = entry.fill, h = f.h;
    return effectivePriority(h)>c.priority && !linked.has(h.hid)
      && !fillIsPlannedOnDay(h,state.dayBase,settings)
      && doing?.hid !== h.hid && !mustPlaceCriticalOccurrence(f)
      && !weatherLockedPlacement(f,state,settings);
  }).sort((a,b)=>effectivePriority(b.fill.h)-effectivePriority(a.fill.h)
    || a.fill.i-b.fill.i).map(entry=>entry.fill.i))].slice(0,7);
  const removed = new Set();
  const opts = {settings,allowNetwork:false,opportunityOriginState:state};
  for(let attempt=0;attempt<=victims.length;attempt++){
    const trial = cloneFastGraphState(state);
    if(attempt){
      removed.add(victims[attempt-1]);
      resetPlacementStateFills(trial);
      for(const entry of state.fills.filter(entry=>!removed.has(entry.fill.i))){
        commitPlacement(trial,{...entry.fill},{...entry.fit});
      }
    }
    const fill = {...c,_opportunityAutomatic:true};
    const before = trial.fills.length;
    if(c.h.breakable){
      placeBreakableSessions(trial,fill,opts);
      const added = trial.fills.slice(before).reduce((sum,entry)=>sum+entry.fit.durMin,0);
      if(added+0.01<breakableBudgetMinutes(c.h,state.dayBase))continue;
    }else{
      const fit = tryPlaceOnDay(trial,fill,opts);
      if(!fit)continue;
      commitPlacement(trial,fill,fit);
    }
    for(const i of removed){
      const entries = state.fills.filter(entry=>entry.fill.i === i);
      const f = {...entries[0].fill};
      if(f.h.breakable){
        const remainingMinutes = entries.reduce((sum,entry)=>sum+entry.fit.durMin,0);
        placeBreakableSessions(trial,f,{settings,allowNetwork:false,remainingMinutes});
      }else{
        const fit = tryPlaceOnDay(trial,f,{settings,allowNetwork:false});
        if(fit)commitPlacement(trial,f,fit);
      }
    }
    enforcePersistentLinkInvariants([trial],candidates,settings);
    if(!trial.fills.some(entry=>entry.fill.i === c.i))continue;
    const rows = finalizePlacementRows(trial);
    if(!originalRows.filter(row=>(row.kind === 'fill' || row.kind === 'scheduled')
      && !removed.has(row.i)).every(row=>rows.some(other=>other.kind === row.kind
        && other.i === row.i && other.start === row.start && other.end === row.end
        && other.locationId === row.locationId)))continue;
    return trial;
  }
  return null;
}

// PURE: untimed plan logs (not the visual 📌 pin) strongly prefer that
// calendar day. Timed plans are hard scheduled rows. The last on-time day
// stays eligible so a failed Saturday plan cannot drop a Sunday due date.
function fillIsPlannedOnDay(h,dayBase,settings){
  if(!h || dayBase == null)return false;
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))return false;
  if(hasTimedPlanForDay(h,dayBase))return false;
  return typeof hasPlannedForDay === 'function' && hasPlannedForDay(h,dayBase);
}

// Already due/overdue on this calendar day for reasons other than a plan log.
// A never-logged first occurrence is not treated as a today-miss when the
// user already scheduled it later.
function occurrenceDueOrOverdueOnDay(h,dayBase){
  if(isLocalAppointment(h))return false;
  if(isOpportunityHabit(h))return false;
  if(!h || h.type === 'zero')return false;
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))return false;
  const base = dayStart(dayBase);
  if(h.type === 'task'){
    if(typeof isTaskDone === 'function' && isTaskDone(h))return false;
    if((typeof isFixedAppointment === 'function' ? isFixedAppointment(h)
      : (h.eventTime !== null && !h.breakable)) || h.dueDate === null)return false;
    return dayStart(h.dueDate) <= base;
  }
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy != null)return dayStart(planBy) <= base;
  if(isTrackOnlyLimit(h))return false;
  const days = typeof daysSince === 'function' ? daysSince(h.lastLog) : null;
  if(days === null || days < 0)return false;
  const target = typeof effectiveRhythmCadenceGapDays === 'function'
    ? effectiveRhythmCadenceGapDays(h)
    : (typeof effectiveTarget === 'function' ? effectiveTarget(h) : Number(h.target));
  if(!Number.isFinite(target))return false;
  const offsetDays = Math.round((base - dayStart(Date.now())) / 86400000);
  return days + offsetDays >= target;
}

function plannerPinnedDayBase(h,settings,todayBase,opts){
  if(!h)return null;
  const today = todayBase != null ? todayBase : dayStart(Date.now());
  if(isWeekPinnedToday(h,settings || {}))return today;
  // Daily rhythms still need every eligible day. An untimed plan on one of
  // those days is a same-day commitment, not a lock that deletes the rest.
  if(h.type !== 'task' && Number.isFinite(Number(h.target)) && Number(h.target) <= 1)return null;
  if(typeof planLogEntries !== 'function' || typeof logTime !== 'function')return null;
  const todayKey = dateKey(today);
  let best = null;
  for(const log of planLogEntries(h.logs || [])){
    if(typeof planTimed === 'function' && planTimed(log))continue;
    const ts = logTime(log);
    if(!Number.isFinite(ts) || ts <= 0)continue;
    if(dateKey(ts) < todayKey)continue;
    const base = dayStart(ts);
    if(typeof completedOnDay === 'function' && completedOnDay(h,base))continue;
    if(best == null || base < best)best = base;
  }
  // Live planning still locks to the catch-up day. Missed reconstruction
  // (`fullToday`) must keep a due/overdue today opportunity so a later plan
  // does not erase a window that already closed.
  if(opts && opts.keepDueTodayForMissed && best != null && best > today
    && occurrenceDueOrOverdueOnDay(h,today))return null;
  return best;
}

// PURE: a plan lock may also use the last on-time day. mustPlaceOccurrenceByDay
// is true for every later catch-up day, which would reopen the rest of the week.
function plannerPinnedAllowsDay(h,dayBase,pinnedDay){
  if(pinnedDay == null || dayBase == null)return true;
  if(Number(dayBase) === Number(pinnedDay))return true;
  if(typeof candidateOccurrenceLastOnTimeDay !== 'function')return false;
  const lastOnTime = candidateOccurrenceLastOnTimeDay({h});
  return lastOnTime != null && Number(dayBase) === Number(lastOnTime);
}

function weekFillEligibleOnDay(h,settings,dayBase,weekday,pinnedDay){
  if(isLocalAppointment(h))return false;
  if(isOpportunityHabit(h) && !opportunityPlanAllowed(h,dayBase))return false;
  if(pinnedDay != null && !plannerPinnedAllowsDay(h,dayBase,pinnedDay))return false;
  if(hasTimedPlanForDay(h,dayBase))return Boolean(h.breakable) && !completedOnDay(h,dayBase);
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))return false;
  return isWeekCandidate(h,settings,dayBase,weekday)
    || (pinnedDay != null && dayBase === pinnedDay);
}

function candidateMatchesPinnedDay(c,state){
  if(!c || !c.pinned)return true;
  if(!state)return false;
  const pinDay = c.pinnedDay != null ? Number(c.pinnedDay) : null;
  if(Number.isFinite(pinDay)){
    return typeof plannerPinnedAllowsDay === 'function'
      ? plannerPinnedAllowsDay(c.h,state.dayBase,pinDay)
      : Number(state.dayBase) === pinDay;
  }
  return Boolean(state.isTodayDay);
}

// PURE: hard pins for week mode — planned-for-today, and hard-deadline tasks
// already due/overdue. Soft due/overdue work stays in the unified score.
// Visual habit.pinned is display-only and must not reach this path.
function isWeekPinnedToday(h,settings){
  if(isLocalAppointment(h))return false;
  if(opportunityDoingNow(h,dayStart(Date.now())) && !completedOnDay(h,Date.now()))return true;
  if(!h || h.type === 'zero')return false;
  if(h.type === 'task' && isTaskDone(h))return false;
  if(h.type === 'task' && (typeof isFixedAppointment === 'function'
    ? isFixedAppointment(h) : (h.eventTime !== null && !h.breakable)))return false;
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayStart(Date.now())))return false;
  if(typeof hasTimedPlanForDay === 'function' && hasTimedPlanForDay(h,dayStart(Date.now())))return false;
  // Only an explicit plan log is a manual pin. hasPlannedToday also includes
  // computed task-due/plan-by markers; treating those as pins would erase an
  // explicit delay allowance and force every soft due date onto today.
  if(typeof hasPlannedEntryForDay === 'function'
    && hasPlannedEntryForDay(h,dateKey(Date.now())))return true;
  if(h.type === 'task' && h.hardDue && h.dueDate !== null){
    const left = daysUntil(h.dueDate);
    return left !== null && left <= 0;
  }
  return false;
}

// PURE: urgency weight for week day preference (higher → prefer earlier days).
function weekUrgency(h){
  if(!h)return 0;
  if(h.type === 'task'){
    if(h.dueDate === null)return 10;
    const left = daysUntil(h.dueDate);
    if(left === null)return 10;
    if(left < 0)return h.hardDue ? 200 : 140;
    if(left === 0)return h.hardDue ? 180 : 110;
    if(left <= 2)return 70;
    return 30;
  }
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy != null){
    const left = daysUntil(planBy);
    if(left === null)return 30;
    if(left < 0)return 140;
    if(left === 0)return 110;
    if(left <= 2)return 70;
    return 35;
  }
  const days = daysSince(h.lastLog);
  const target = typeof effectiveRhythmCadenceGapDays === 'function'
    ? effectiveRhythmCadenceGapDays(h)
    : effectiveTarget(h);
  if(days === null)return 10;
  if(days > target)return 130;
  if(days >= target)return 100;
  const early = typeof habitEarlyWindowDays === 'function' ? habitEarlyWindowDays(h) : 0;
  if(early > 0 && days >= target - early)return 40;
  return 20;
}

// PURE: day-offset cost. Only explicit delay permission reduces the cost of a
// later day. A large early window must never make postponement cheaper.
function flexAwareDayPenalty(h,offset,urgency,pinned,pinnedDay,dayBase){
  const delay = typeof habitDelayAllowanceDays === 'function'
    ? habitDelayAllowanceDays(h) : 0;
  if(pinned){
    if(pinnedDay != null && dayBase != null){
      const pinOff = Math.abs(Math.round((dayBase - pinnedDay) / 86400000));
      if(pinOff > 0)return 50000 * Math.max(1,pinOff);
    }else if(offset > 0)return 50000;
  }
  if((h.type === 'keepup' || h.type === 'reduce') && delay >= 4)return offset * 5;
  if((h.type === 'keepup' || h.type === 'reduce') && delay > 0)return offset * Math.max(8, 70 - urgency / 2);
  if(urgency >= 180)return offset * 220;
  if(urgency >= 130)return offset * 50;
  return offset * Math.max(15, 140 - urgency);
}

// PURE: is a habit/task a viable candidate for assignment to a day in the
// week window? Soft overdue/due items may land on any feasible day; upcoming
// items may pull forward within flexibility / readiness.
function isWeekCandidate(h,settings,dayBase,weekday){
  if(isLocalAppointment(h))return false;
  if(h.type === 'zero')return false;
  if(typeof habitIsSnoozedOnDay === 'function' ? habitIsSnoozedOnDay(h,dayBase) : (h.snoozedUntil && Date.now() < h.snoozedUntil))return false;
  // Already logged on this day — a leftover plan entry must not re-offer it.
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))return false;
  if(h.type === 'task'){
    if(isTaskDone(h))return false;
    if(typeof isFixedAppointment === 'function' ? isFixedAppointment(h)
      : (h.eventTime !== null && !h.breakable))return false;
    if(typeof isBreakableTimedTask === 'function' ? isBreakableTimedTask(h)
      : (h.breakable && h.eventTime !== null)){
      return dayStart(h.eventTime) === dayBase;
    }
    if(h.dueDate === null)return false;            // someday → not week-planned
    if(hasDaySchedule(h) && !isDateEligibleForHabit(h,dayBase))return false;
    const dueBase = dayStart(h.dueDate);
    const todayBase = dayStart(Date.now());
    // Overdue: catch up any day in the week.
    if(dueBase < todayBase)return true;
    const lastOnTime = offsetCalendarDay(dueBase,habitDelayAllowanceDays(h));
    // Before the due window expires, the explicit delay allowance is the hard
    // latest day. Once already overdue, future rows are catch-up rather than a
    // claim that the original deadline was still on time.
    if(todayBase <= lastOnTime && dayBase > lastOnTime)return false;
    const ready = typeof taskReadyDate === 'function' ? taskReadyDate(h) : dueBase;
    if(ready !== null && dayBase < dayStart(ready))return false;
    return true;
  }
  // Habit: both weekday and month-day gates must allow this calendar date.
  if(hasDaySchedule(h) && !isDateEligibleForHabit(h,dayBase))return false;
  // Timed day plans are hard scheduled rows for that day — not soft week fills.
  if(typeof hasTimedPlanForDay === 'function' && hasTimedPlanForDay(h,dayBase))return false;
  if(hasPlannedForDay(h,dayBase))return !isOpportunityHabit(h) || opportunityPlanAllowed(h,dayBase);
  if(isOpportunityHabit(h))return false;
  if(habitHasMultipleDailyOccurrences(h) && Number(h.target) <= 1)return true;
  if(habitHasMultipleDailyOccurrences(h) && habitOccurrenceLogsForDay(h,dayBase).length
    && !completedOnDay(h,dayBase))return true;
  // One-off soft plan-by: eligible any day from today through the deadline
  // (and any remaining week day once overdue) — week placement picks the day.
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(planBy != null){
    const dueBase = dayStart(planBy);
    const todayBase = dayStart(Date.now());
    if(dueBase < todayBase)return true;
    if(dayBase > dueBase)return false;
    if(dayBase < todayBase)return false;
    return true;
  }
  if(isTrackOnlyLimit(h))return false;
  const days = daysSince(h.lastLog);
  const target = typeof effectiveRhythmCadenceGapDays === 'function'
    ? effectiveRhythmCadenceGapDays(h)
    : effectiveTarget(h);
  // Never-logged habits are due immediately (treated as infinitely overdue) so
  // a freshly created habit enters the week plan. Future-dated logs (days < 0)
  // are not yet due. After the first log, the normal rhythm applies.
  if(days !== null && days < 0)return false;
  if(days === null)return true;
  const offsetDays = Math.round((dayBase - dayStart(Date.now())) / 86400000);
  const ageOnDay = days + offsetDays;
  // Breakable daily rhythm: after a partial log, today's budget is still open
  // even though lastLog reset the rhythm clock (days < target). Keep placing
  // the leftover so one pulse cannot wipe every chunk off the timeline. This
  // must precede the rhythmFillsEveryEligibleDay early-return below, which
  // would otherwise exclude today for a daily breakable that logged a chunk.
  if(typeof isBreakableRhythmHabit === 'function' && isBreakableRhythmHabit(h)
    && typeof breakableBudgetMinutes === 'function'
    && breakableBudgetMinutes(h,dayBase) > 0
    && typeof loggedChunkMinutesOnDay === 'function'
    && loggedChunkMinutesOnDay(h,dayBase) > 0){
    return true;
  }
  // When every allowed calendar date is needed to meet the requested rate, each
  // later eligible day is a candidate regardless of the raw calendar gap.
  // Do not offer another session on the same day it was completed.
  if(typeof rhythmFillsEveryEligibleDay === 'function'
    && rhythmFillsEveryEligibleDay(h))return ageOnDay > 0;
  if(ageOnDay >= target)return true;               // due/overdue by this day
  // Flex never pulls a habit earlier on its own ("on its own it continues with
  // the N days"). Only interaction-aware paths (schedule links / optimizer
  // clustering) may spend flex as a pull-earlier allowance — see
  // scheduleLinkFlexAllowsDay and the GLPK day packer.
  return false;
}

// Schedule links may open days between the cadence due day minus the early
// allowance and its ordinary due boundary. A partner cannot widen that range.
function scheduleLinkFlexAllowsDay(h,dayBase,weekday,settings,opts){
  if(isLocalAppointment(h))return false;
  if(isOpportunityHabit(h))return hasPlannedForDay(h,dayBase);
  if(!h || dayBase == null)return false;
  if(h.type === 'zero')return false;
  // It has its time that day already: a link must not add it a second time.
  if(!h.breakable && hasTimedPlanForDay(h,dayBase))return false;
  if(typeof habitIsSnoozedOnDay === 'function' ? habitIsSnoozedOnDay(h,dayBase) : (h.snoozedUntil && Date.now() < h.snoozedUntil))return false;
  if(hasDaySchedule(h)){
    const schedule = scheduledDays(h);
    if(schedule.weekdays.length && !schedule.weekdays.includes(weekday))return false;
    if(schedule.monthDays.length){
      const dom = new Date(dayBase).getDate();
      if(!schedule.monthDays.includes(dom))return false;
    }
  }
  if(typeof isWeekCandidate === 'function' && isWeekCandidate(h,settings || {},dayBase,weekday)){
    return true;
  }
  if(h.type === 'task'){
    if(isTaskDone(h) || (typeof isFixedTimedTask === 'function'
      ? isFixedTimedTask(h) : (h.eventTime !== null && !h.breakable)) || h.dueDate === null)return false;
    const dueBase = dayStart(h.dueDate);
    const todayBase = dayStart(Date.now());
    if(dayBase > dueBase)return false;
    const ready = typeof taskReadyDate === 'function' ? taskReadyDate(h) : dueBase;
    if(ready !== null && dayBase < dayStart(ready))return false;
    return dayBase >= todayBase || dueBase < todayBase;
  }
  if(isTrackOnlyLimit(h))return false;
  const days = daysSince(h.lastLog);
  if(days !== null && days < 0)return false;
  if(days === null)return true;
  // A partner may use the early window, never bypass the item's cadence.
  const rawTarget = rhythmCadenceGapDays(h,0);
  const flex = typeof habitEarlyWindowDays === 'function' ? habitEarlyWindowDays(h) : 0;
  const offsetDays = Math.round((dayBase - dayStart(Date.now())) / 86400000);
  const ageOnDay = days + offsetDays;
  if(ageOnDay >= rawTarget)return true;
  if(flex > 0 && ageOnDay >= rawTarget - flex)return true;
  return false;
}

/**
 * PURE: whether a partner has scarce occurrences that can justify an early rep.
 * Keepup and day-pinned habits qualify; an open reduce habit does not. Every
 * resulting rep must still fit the subject's own early/delay bounds.
 */
function scheduleLinkPartnerAllowsKeepupExtra(anchorH){
  if(!anchorH)return false;
  if(anchorH.type === 'keepup')return true;
  if(typeof scheduledDays === 'function'){
    const schedule = scheduledDays(anchorH);
    const days = schedule && Array.isArray(schedule.weekdays) ? schedule.weekdays : [];
    if(days.length >= 1 && days.length <= 6)return true;
  }else if(Array.isArray(anchorH.allowedWeekdays)){
    const n = anchorH.allowedWeekdays.length;
    if(n >= 1 && n <= 6)return true;
  }
  return false;
}

/**
 * PURE: scarce partner *occurrence* on dayBase — day-pinned weekday, or the
 * keepup's first due day in the horizon (not every overdue day after).
 */
function scheduleLinkPartnerScarceOnDay(anchorH,dayBase,weekday){
  if(!scheduleLinkPartnerAllowsKeepupExtra(anchorH) || dayBase == null)return false;
  if(typeof scheduledDays === 'function'){
    const schedule = scheduledDays(anchorH);
    const days = schedule && Array.isArray(schedule.weekdays) ? schedule.weekdays : [];
    if(days.length >= 1 && days.length <= 6){
      return weekday == null || days.includes(weekday);
    }
  }else if(Array.isArray(anchorH.allowedWeekdays) && anchorH.allowedWeekdays.length){
    const pinned = anchorH.allowedWeekdays;
    if(pinned.length >= 1 && pinned.length <= 6){
      return weekday == null || pinned.includes(weekday);
    }
  }
  if(anchorH.type !== 'keepup')return false;
  const days = daysSince(anchorH.lastLog);
  if(days !== null && days < 0)return false;
  if(days === null){
    // Never logged: only the first horizon day, not the whole week.
    return Math.round((dayBase - dayStart(Date.now())) / 86400000) === 0;
  }
  const rawTarget = Math.max(MIN_RHYTHM_DAYS,Number(anchorH.target) || 7);
  const today = dayStart(Date.now());
  const offsetDays = Math.round((dayBase - today) / 86400000);
  const firstDueOffset = rawTarget - days;
  return offsetDays === firstDueOffset;
}

// Retain both ends even when the initial eligible set is empty: a partner
// may unlock an early date. Index once instead of scanning all habits per row.
function sameDayLinkedHabitIds(data){
  const ids = new Set();
  for(const h of data){
    if(!h)continue;
    for(const link of sameDayScheduleLinks(h)){
      ids.add(h.hid);
      ids.add(link.anchorHid);
    }
  }
  return ids;
}

/** Subjects that list `anchorHid` in a same-day schedule link. */
function sameDaySubjectsForAnchor(anchorHid,candidates){
  const hid = cleanHabitId(anchorHid);
  if(!hid || !Array.isArray(candidates))return [];
  const out = [];
  for(const candidate of candidates){
    if(!candidate || !candidate.h || candidate.h.hid === hid)continue;
    const links = typeof sameDayScheduleLinks === 'function'
      ? sameDayScheduleLinks(candidate.h)
      : normalizeScheduleLinks(candidate.h.scheduleLinks,candidate.h.hid).filter(l=>l && l.requireSameDay);
    for(const link of links){
      if(link && link.anchorHid === hid)out.push({candidate,link});
    }
  }
  return out;
}

// Cadence OR for keepup extras: a scarce must-do partner *occurrence* on this
// day unlocks an extra build rep. Open reduce and overdue-every-day keepups do
// not keep unlocking extras after their first due day.
function sameDayPartnerEligibleOnDay(h,dayBase,candidates){
  if(!h || !h.hid || dayBase == null || !Array.isArray(candidates))return false;
  const byHid = new Map(candidates.filter(c=>c && c.h && c.h.hid).map(c=>[c.h.hid,c]));
  const weekday = new Date(dayBase).getDay();
  // h as a must-do subject: any scarce-on-day anchor eligible on dayBase.
  const links = typeof sameDayScheduleLinks === 'function'
    ? sameDayScheduleLinks(h)
    : normalizeScheduleLinks(h.scheduleLinks,h.hid).filter(l=>l && l.requireSameDay);
  for(const link of links){
    const anchor = byHid.get(link.anchorHid);
    if(!anchor){
      // Anchor dropped out of the candidate set because it is already done
      // on this day — it is still the partner this extra rep pairs with.
      if(typeof scheduleAnchorCommitForDay === 'function'
        && scheduleAnchorCommitForDay(link.anchorHid,dayBase))return true;
      continue;
    }
    if(!anchor.eligible || !anchor.eligible.has(dayBase))continue;
    if(scheduleLinkPartnerScarceOnDay(anchor.h,dayBase,weekday))return true;
  }
  // Do not grant extras to anchors just because a subject is present — that
  // reverse-fed Exercise onto every Shower day.
  return false;
}

// Interactions may spend only the explicit early allowance for this occurrence.
function rhythmFlexAllowsDay(h,lastLogTs,dayBase,completionOffset = 0){
  if(!h || !isDateEligibleForHabit(h,dayBase) || completedOnDay(h,dayBase))return false;
  if(lastLogTs != null){
    const age = Math.round((dayBase - dayStart(lastLogTs)) / 86400000);
    if(age <= 0 || age < rhythmCadenceGapDays(h,completionOffset) - habitEarlyWindowDays(h))return false;
  }
  return candidateOccurrenceAllowsDay({h},dayBase,lastLogTs,completionOffset);
}

// A scarce linked partner can pull a keepup within its current early window.
function keepupAllowsLinkExtraOnDay(h,dayBase,candidates,lastLogTs = h && h.lastLog,completionOffset = 0){
  if(isOpportunityHabit(h) || !h || h.type !== 'keepup' || dayBase == null)return false;
  return rhythmFlexAllowsDay(h,lastLogTs,dayBase,completionOffset)
    && sameDayPartnerEligibleOnDay(h,dayBase,candidates);
}

// ─── Flexibility pull-earlier for location clustering ──────────────────────
// Flex never pulls a habit earlier on its own. It MAY be spent (up to `flex`
// days before the raw rhythm due day) to join a day where a NATIVE-due partner
// shares a nearby location — saving a separate trip / merging an errand. Only
// keepup (build) habits opt in; reduce is never pulled earlier. Pull never
// cascades: only partners that are due by their own raw rhythm/schedule/plan
// unlock it (not partners that only exist via another flex pull).
const CLUSTER_FLEX_NEAR_SECONDS = 15 * 60;
// Neighborhood vs a real trip. A 2-minute locker run sits in the seed cluster;
// an 8+ minute later appointment is far enough that splitting the cluster
// across it (go, come back for an errand, go again) is the expensive route.
const NEAR_SEED_ERRAND_SECONDS = 8 * 60;

function nearSeedErrandSeconds(){
  return typeof NEAR_SEED_ERRAND_SECONDS === 'number' ? NEAR_SEED_ERRAND_SECONDS : 8 * 60;
}

function candidateLocationIdsForState(c,state){
  const h = c && c.h;
  if(!h || !state)return [];
  if(typeof habitLocationIdsForDay === 'function'){
    return habitLocationIdsForDay(h,state.dayBase,state.registry || []) || [];
  }
  return Array.isArray(h.locationIds) ? h.locationIds.filter(Boolean) : [];
}

function minTravelSecondsBetween(fromId,toIds,state){
  if(!fromId || !Array.isArray(toIds) || !toIds.length)return Infinity;
  if(typeof travelEdgeBetweenIds !== 'function')return Infinity;
  let best = Infinity;
  for(const toId of toIds){
    if(!toId)continue;
    if(fromId === toId)return 0;
    const sec = Math.max(0,Number(travelEdgeBetweenIds(
      fromId,toId,state.registry,state.mode,{allowNetwork:false}
    ).seconds) || 0);
    if(sec < best)best = sec;
  }
  return best;
}

// PURE: next committed location after startClock whose seed commute is a real
// trip. Timed-breakable first sessions and scheduled rows both qualify, so a
// 5:30 far event is visible to ranking and ILP option chaining before the
// remaining duration is gap-filled.
function nextFarLocationPin(state){
  if(!state)return null;
  const seed = (typeof todaySequencingLocationId === 'function'
    ? todaySequencingLocationId(state) : null) || state.seedLocId || null;
  const anchors = typeof optimizerFixedLocationAnchors === 'function'
    ? optimizerFixedLocationAnchors(state)
    : [];
  const farSec = nearSeedErrandSeconds();
  const startClock = Number(state.startClock) || Number(state.dayBase) || 0;
  for(const anchor of anchors){
    if(!anchor || !anchor.locationId)continue;
    if(Number(anchor.start) < startClock)continue;
    if(seed && anchor.locationId === seed)continue;
    if(!seed)return anchor;
    const sec = minTravelSecondsBetween(seed,[anchor.locationId],state);
    if(Number.isFinite(sec) && sec > farSec)return anchor;
  }
  return null;
}

// PURE: a day-choosing errand in the seed neighborhood that can finish before
// a later far pin. Pack these before slack daily P0 so a short at-seed window
// cannot consume the only pre-pin gap the neighborhood cluster needed.
function weekFillIsNearClusterBeforeFarPin(c,dayStates){
  if(typeof isDayChoosingWeekCandidate !== 'function' || !isDayChoosingWeekCandidate(c))return false;
  if(typeof mustPlaceCriticalOccurrence === 'function' && mustPlaceCriticalOccurrence(c))return false;
  const state = Array.isArray(dayStates) ? dayStates[0] : null;
  if(!state)return false;
  const pin = nextFarLocationPin(state);
  if(!pin)return false;
  const seed = (typeof todaySequencingLocationId === 'function'
    ? todaySequencingLocationId(state) : null) || state.seedLocId || null;
  if(!seed)return false;
  const locIds = candidateLocationIdsForState(c,state).filter(Boolean);
  if(!locIds.length || locIds.includes(pin.locationId))return false;
  const nearSec = nearSeedErrandSeconds();
  const fromSeed = minTravelSecondsBetween(seed,locIds,state);
  if(!Number.isFinite(fromSeed) || fromSeed > nearSec)return false;
  const durMin = typeof clampDuration === 'function'
    ? clampDuration(c.h && c.h.durationMinutes)
    : Math.max(0,Number(c.h && c.h.durationMinutes) || 0);
  let toPinSec = Infinity;
  for(const locId of locIds){
    const sec = minTravelSecondsBetween(locId,[pin.locationId],state);
    if(sec < toPinSec)toPinSec = sec;
  }
  if(!Number.isFinite(toPinSec))toPinSec = 0;
  const earliestEnd = (Number(state.startClock) || 0) + fromSeed * 1000 + durMin * 60000;
  return earliestEnd + toPinSec * 1000 <= Number(pin.start);
}

function locationsShareCluster(aIds,bIds,registry,mode){
  if(!Array.isArray(aIds) || !Array.isArray(bIds) || !aIds.length || !bIds.length)return false;
  for(const a of aIds){
    if(!a)continue;
    for(const b of bIds){
      if(!b)continue;
      if(a === b)return true;
      if(typeof travelEdgeBetweenIds === 'function'){
        let sec = 0;
        try{ sec = Number(travelEdgeBetweenIds(a,b,registry,mode,{allowNetwork:false}).seconds) || 0; }catch(_){ sec = 0; }
        if(sec > 0 && sec <= CLUSTER_FLEX_NEAR_SECONDS)return true;
      }
    }
  }
  return false;
}

// PURE: flex-pulling a habit onto a cluster day is useful only when joining
// the partner is cheaper than making a separate trip from the day's known
// origin. An unknown origin is not evidence of a saved trip, so it cannot
// manufacture early eligibility. The normal origin ladder (live/manual,
// last-known, then first location-bearing block) still gives both engines the
// best available evidence without inventing a default place.
function clusterFlexPairSavesTravel(aIds,bIds,seedLocId,registry,mode){
  if(!locationsShareCluster(aIds,bIds,registry,mode))return false;
  if(!seedLocId)return false;
  for(const a of aIds || []){
    if(!a)continue;
    const fromSeed = travelEdgeBetweenIds(seedLocId,a,registry,mode,{allowNetwork:false});
    const standaloneSeconds = Number(fromSeed && fromSeed.seconds) || 0;
    for(const b of bIds || []){
      if(!b)continue;
      const between = travelEdgeBetweenIds(b,a,registry,mode,{allowNetwork:false});
      const joinedSeconds = Number(between && between.seconds) || 0;
      if(joinedSeconds <= CLUSTER_FLEX_NEAR_SECONDS && standaloneSeconds > joinedSeconds){
        return true;
      }
    }
  }
  return false;
}

// PURE: candidate indexes whose native-due occurrence justified this
// candidate's otherwise-early cluster eligibility on `dayBase`.
function clusterFlexPartnerIndicesForDay(c,dayBase){
  const byDay = c && c.clusterFlexPartnersByDay;
  if(!(byDay instanceof Map))return [];
  const ids = byDay.get(dayBase);
  return ids instanceof Set ? [...ids] : (Array.isArray(ids) ? ids.slice() : []);
}

// PURE: an early cluster candidate is valid only beside at least one of the
// native-due partners that unlocked it. Exact packing enforces this as an ILP
// row; Fast/fallback/rescue paths call this after ordering partners first.
function clusterFlexPartnerPlacedForDay(c,state){
  const ids = clusterFlexPartnerIndicesForDay(c,state && state.dayBase);
  if(!ids.length)return true; // natively eligible; no cluster dependency
  return ids.some(i=>state && (
    (state.placed && state.placed.has(i))
    || (state.fills || []).some(entry=>entry && entry.fill && entry.fill.i === i)
  ));
}

function clusterFlexDependsOnCandidate(c,partner){
  if(!c || !partner)return false;
  const byDay = c.clusterFlexPartnersByDay;
  if(!(byDay instanceof Map))return false;
  for(const ids of byDay.values()){
    if(ids instanceof Set && ids.has(partner.i))return true;
    if(Array.isArray(ids) && ids.includes(partner.i))return true;
  }
  return false;
}
// Native (non-flex) eligibility of candidate p on a day — by raw rhythm,
// schedule, plan, or task due-date. Reads the habit directly (not p.eligible)
// so cluster pull-early cannot cascade from another pulled habit.
function clusterNativeDueOnDay(p,dayBase,weekday,cfg){
  const h = p && p.h;
  if(!h || h.type === 'zero')return false;
  // Snooze is a hard eligibility gate. Candidate shells may be retained for
  // schedule-link discovery even when their initial eligible Set is empty;
  // they must not act as a native-due cluster anchor while snoozed.
  if(typeof habitIsSnoozedOnDay === 'function' ? habitIsSnoozedOnDay(h,dayBase) : (h.snoozedUntil && Date.now() < h.snoozedUntil))return false;
  if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))return false;
  if(typeof hasPlannedForDay === 'function' && hasPlannedForDay(h,dayBase))return true;
  if(h.type === 'task'){
    if(typeof isTaskDone === 'function' && isTaskDone(h))return false;
    if((typeof isFixedAppointment === 'function' ? isFixedAppointment(h)
      : (h.eventTime !== null && !h.breakable)) || h.dueDate === null)return false;
    const dueBase = dayStart(h.dueDate);
    const todayBase = dayStart(Date.now());
    if(dayBase < todayBase || dayBase > dueBase)return false;
    const ready = typeof taskReadyDate === 'function' ? taskReadyDate(h) : dueBase;
    if(ready !== null && dayBase < dayStart(ready))return false;
    return true;
  }
  if(typeof hasDaySchedule === 'function' && hasDaySchedule(h)
    && typeof isDateEligibleForHabit === 'function'
    && !isDateEligibleForHabit(h,dayBase))return false;
  if(isTrackOnlyLimit(h))return false;
  const days = daysSince(h.lastLog);
  if(days !== null && days < 0)return false;
  const offsetDays = Math.round((dayBase - dayStart(Date.now())) / 86400000);
  const ageOnDay = days === null ? offsetDays : days + offsetDays;
  const target = typeof effectiveRhythmCadenceGapDays === 'function'
    ? effectiveRhythmCadenceGapDays(h) : (h.target || 7);
  return ageOnDay >= target;
}
// Mutates candidate eligible Sets. A keepup habit inside its flex window may
// add a day where a native-due partner shares a nearby location. The GLPK /
// placement scorer (travel-based clusterBonus + colocateHintBonus) then decides
// whether clustering actually wins — this only opens the door.
function applyClusterFlexEligibility(candidates,dayStates,settings){
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return candidates;
  const cfg = settings || {};
  const registry = typeof normalizeLocationRegistry === 'function'
    ? normalizeLocationRegistry(cfg.locations)
    : (Array.isArray(cfg.locations) ? cfg.locations : []);
  const mode = cfg && cfg.travel && cfg.travel.mode ? cfg.travel.mode : undefined;
  const todayBase = dayStart(Date.now());
  const dayMeta = dayStates.map(item=>{
    const dayBase = item && (item.dayBase != null ? item.dayBase : (item.day && item.day.dayBase));
    const day = item && item.day ? item.day : item;
    const weekday = day && day.weekday != null ? day.weekday
      : (dayBase != null ? new Date(dayBase).getDay() : null);
    const seedLocId = item && item.seedLocId ? item.seedLocId : null;
    return {dayBase,weekday,seedLocId};
  }).filter(d=>d.dayBase != null);
  for(const c of candidates){
    const h = c && c.h;
    if(!h || h.type !== 'keepup' || !c.eligible)continue;
    // Cluster flex can only broaden calendar eligibility. It cannot override
    // an explicit snooze, including for link-retained candidates whose
    // eligible Set started empty.
    if(h.snoozedUntil && Date.now() < h.snoozedUntil)continue;
    const flex = typeof habitEarlyWindowDays === 'function' ? habitEarlyWindowDays(h) : 0;
    if(flex <= 0)continue;
    const days = daysSince(h.lastLog);
    if(days === null || days < 0)continue;
    const rawTarget = typeof rhythmCadenceGapDays === 'function'
      ? rhythmCadenceGapDays(h,0) : (h.target || 7);
    const myLocs = typeof habitResolvedLocationIds === 'function'
      ? habitResolvedLocationIds(h,registry)
      : (typeof normalizeLocationIds === 'function'
        ? normalizeLocationIds(h.locationIds,registry)
        : (Array.isArray(h.locationIds) ? h.locationIds.filter(Boolean) : []));
    if(!myLocs.length)continue; // anywhere-allowed: no fixed cluster anchor
    for(const {dayBase,weekday,seedLocId} of dayMeta){
      if(c.eligible.has(dayBase))continue;
      if(typeof habitIsSnoozedOnDay === 'function' && habitIsSnoozedOnDay(h,dayBase))continue;
      if(!isDateEligibleForHabit(h,dayBase))continue;
      if(c.pinned && !plannerPinnedAllowsDay(h,dayBase,c.pinnedDay))continue;
      // Flex clustering may open an earlier day, but a logged occurrence has
      // already consumed that day. Re-adding it here duplicates completed work
      // and can manufacture an unnecessary trip to its saved place.
      if(typeof completedOnDay === 'function' && completedOnDay(h,dayBase))continue;
      const ageOnDay = days + Math.round((dayBase - todayBase) / 86400000);
      if(ageOnDay >= rawTarget)continue;        // already natively due → already eligible
      if(ageOnDay < rawTarget - flex)continue;  // outside flex pull window
      const partnerIds = new Set();
      for(const p of candidates){
        if(p === c || !p.h)continue;
        if(!clusterNativeDueOnDay(p,dayBase,weekday,cfg))continue;
        const pLocs = typeof habitResolvedLocationIds === 'function'
          ? habitResolvedLocationIds(p.h,registry)
          : (typeof normalizeLocationIds === 'function'
            ? normalizeLocationIds(p.h.locationIds,registry)
            : (Array.isArray(p.h.locationIds) ? p.h.locationIds.filter(Boolean) : []));
        if(pLocs.length && clusterFlexPairSavesTravel(
          myLocs,pLocs,seedLocId,registry,mode
        ))partnerIds.add(p.i);
      }
      if(partnerIds.size){
        c.eligible.add(dayBase);
        if(!(c.clusterFlexPartnersByDay instanceof Map))c.clusterFlexPartnersByDay = new Map();
        c.clusterFlexPartnersByDay.set(dayBase,partnerIds);
      }
    }
  }
  return candidates;
}

// Mutates each candidate's derived eligible Set.
// Must-do links are OR'd; pull is forward-primary:
//  1) Reverse pull: subject days may attract anchors only within the anchor's
//     own flex/rhythm (never unlimited keepup bypass — that made Exercise daily).
//  2) Forward pull: scarce partner *occurrences* attract subjects with keepup
//     reps within their early window; no link can bypass the subject's cadence.
// Subjects may still appear alone on other days (must-do does not gate them off).
function applyPersistentLinkEligibility(candidates,dayStates,settings){
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return candidates;
  const cfg = settings || (typeof sortSettings !== 'undefined' ? sortSettings : {});
  const byHid = new Map(candidates.filter(c=>c && c.h && c.h.hid).map(c=>[c.h.hid,c]));
  const dayHolders = dayStates.map(item=>{
    const dayBase = item && (item.dayBase != null ? item.dayBase : (item.day && item.day.dayBase));
    const day = item && item.day ? item.day : item;
    return {dayBase,day,weekday:day && day.weekday != null ? day.weekday : (dayBase != null ? new Date(dayBase).getDay() : null)};
  }).filter(item=>item.dayBase != null);

  const dayMeta = (dayBase)=>dayHolders.find(d=>d.dayBase === dayBase) || {
    dayBase,
    weekday:new Date(dayBase).getDay(),
    day:null
  };

  const anchorPresent = (anchorHid,dayBase)=>{
    if(scheduleAnchorCommitForDay(anchorHid,dayBase))return true;
    const anchorCandidate = byHid.get(anchorHid);
    return Boolean(anchorCandidate && anchorCandidate.eligible && anchorCandidate.eligible.has(dayBase));
  };

  // Days this habit is already logged/committed on. Such a day is no longer
  // in the habit's eligible set — it needs no planning — but it is still a day
  // the habit occupies, so its links must keep pulling partners onto it.
  const committedDays = (hid)=>{
    if(!hid)return [];
    return dayHolders
      .filter(({dayBase})=>Boolean(scheduleAnchorCommitForDay(hid,dayBase)))
      .map(({dayBase})=>dayBase);
  };

  const subjectDays = (candidate)=>{
    const days = new Set(committedDays(candidate.h && candidate.h.hid));
    if(candidate.eligible && candidate.eligible.size){
      for(const dayBase of candidate.eligible)days.add(dayBase);
      return [...days];
    }
    // Day-pinned subjects may still be week-candidates on sparse days even
    // when an earlier empty eligible set was seeded for reverse pull.
    for(const {dayBase,weekday} of dayHolders){
      if(typeof isWeekCandidate === 'function' && isWeekCandidate(candidate.h,cfg,dayBase,weekday)){
        days.add(dayBase);
      }
    }
    return [...days];
  };

  const pullAnchorsOntoSubjectDays = (subjectH,days)=>{
    if(!subjectH || !days.length)return;
    const links = typeof sameDayScheduleLinks === 'function'
      ? sameDayScheduleLinks(subjectH)
      : normalizeScheduleLinks(subjectH.scheduleLinks,subjectH.hid).filter(l=>l && l.requireSameDay);
    if(!links.length)return;
    for(const dayBase of days){
      const {weekday} = dayMeta(dayBase);
      for(const link of links){
        const anchor = byHid.get(link.anchorHid);
        if(!anchor)continue;
        if(!anchor.eligible)anchor.eligible = new Set();
        if(anchor.eligible.has(dayBase))continue;
        // A completion is a committed endpoint for this day's link, not a
        // fresh occurrence to schedule. The candidate may still be present
        // because it becomes cadence-eligible later in the week.
        if(typeof completedOnDay === 'function' && completedOnDay(anchor.h,dayBase))continue;
        // No partnerPresent bypass: anchors keep their own rhythm/flex.
        if(scheduleLinkFlexAllowsDay(anchor.h,dayBase,weekday,cfg)){
          anchor.eligible.add(dayBase);
        }
      }
    }
  };

  // Pass 1 — reverse pull: subject days attract anchors within anchor cadence.
  for(const subject of candidates){
    if(!subject || !subject.h)continue;
    pullAnchorsOntoSubjectDays(subject.h,subjectDays(subject));
  }
  // A subject with nothing left to plan drops out of `candidates` entirely,
  // but the day it pulled its anchor onto has not changed. Without this the
  // anchor loses that day the moment the subject is logged, so finishing the
  // first half of a chain erased the second half from the plan.
  for(const h of (typeof plannerSolveHabits === 'function' ? plannerSolveHabits() : [])){
    if(!h || !h.hid || byHid.has(h.hid))continue;
    pullAnchorsOntoSubjectDays(h,committedDays(h.hid));
  }

  // Pass 2 — forward pull: scarce anchor occurrences attract flexible subjects.
  for(const candidate of candidates){
    const subjectHid = candidate && candidate.h && candidate.h.hid;
    if(!subjectHid)continue;
    if(!candidate.eligible)candidate.eligible = new Set();
    const sameDayLinks = typeof sameDayScheduleLinks === 'function'
      ? sameDayScheduleLinks(candidate.h)
      : normalizeScheduleLinks(candidate.h.scheduleLinks,subjectHid).filter(l=>l && l.requireSameDay);
    if(!sameDayLinks.length)continue;

    for(const {dayBase,weekday} of dayHolders){
      const present = sameDayLinks.filter(link=>anchorPresent(link.anchorHid,dayBase));
      if(!present.length)continue;
      if(candidate.eligible.has(dayBase))continue;
      // A linked partner being present can pull an otherwise-flexible subject
      // onto this day, but must never resurrect a subject already completed
      // on this day. Its committed completion still satisfies/pulls partners.
      if(typeof completedOnDay === 'function' && completedOnDay(candidate.h,dayBase))continue;
      const scarcePartner = present.some(link=>{
        const anchor = byHid.get(link.anchorHid);
        // No candidate but anchorPresent said yes → the anchor is already
        // logged/committed on this day, which is as scarce as it gets.
        if(!anchor)return true;
        return scheduleLinkPartnerScarceOnDay(anchor.h,dayBase,weekday);
      });
      if(scheduleLinkFlexAllowsDay(candidate.h,dayBase,weekday,cfg,
        scarcePartner ? {partnerPresent:true} : null)){
        candidate.eligible.add(dayBase);
      }
    }
  }

  // Pass 3 — non-build anchors must not burn a later must-do partner day.
  // Example: reduce every 3 days linked before a Friday-only partner — drop
  // Thursday (gap 1 < target) so solvers do not place Thu and leave Fri bare.
  // Keepup/build skips this: extra reps for partners are fine, so an earlier
  // due day (Mon) must not be dropped just because a Wed exercise also needs it.
  for(const anchor of candidates){
    if(!anchor || !anchor.h || !anchor.eligible || !anchor.eligible.size)continue;
    if(anchor.h.type === 'keepup')continue;
    const subjects = sameDaySubjectsForAnchor(anchor.h.hid,candidates);
    if(!subjects.length)continue;
    const partnerDays = new Set();
    for(const {candidate:subject} of subjects){
      for(const dayBase of subjectDays(subject)){
        const {weekday} = dayMeta(dayBase);
        if(scheduleLinkFlexAllowsDay(anchor.h,dayBase,weekday,cfg)){
          partnerDays.add(dayBase);
        }
      }
    }
    if(!partnerDays.size)continue;
    const rawTarget = Math.max(1,Number(anchor.h.target) || 7);
    for(const dayBase of [...anchor.eligible]){
      if(partnerDays.has(dayBase))continue;
      let burnsPartner = false;
      for(const partnerDay of partnerDays){
        if(partnerDay <= dayBase)continue;
        const gap = Math.round((partnerDay - dayBase) / 86400000);
        // Match rhythmEligibleOnDay: a log on dayBase blocks partnerDay when
        // gap < raw target (flex does not reopen a second placement that soon).
        if(gap < rawTarget){
          burnsPartner = true;
          break;
        }
      }
      if(burnsPartner)anchor.eligible.delete(dayBase);
    }
  }
  resolveEitherOrScheduleLinks(candidates,dayStates);
  return candidates;
}

// PURE helper: planned-for-day predicate. hasPlannedToday checks today; this
// generalises to any day. Mirrors the actualLogs/plannedLogs intersection.
function hasPlannedForDay(h,dayBase){
  const key = dateKey(dayBase);
  const planned = plannedLogs(h.logs || []);
  if(!planned.length)return false;
  return planned.some(ts=>dateKey(ts) === key);
}

// PURE: locations already committed on a day before fills — scheduled-task
// locations + location-tied blocks. Used by tests and as a cluster seed view.
function daySeedLocationSet(day,settings,registry){
  const set = new Set();
  for(const ev of day.scheduled || []){
    const ids = typeof habitResolvedLocationIds === 'function'
      ? habitResolvedLocationIds(ev.h,registry)
      : normalizeLocationIds(ev.h.locationIds,registry);
    const locId = primaryPreferredLocationId(ev.h.locationPrefs,ids) || normalizePreferredLocation(ev.h.preferredLocationId,ids) || ids[0];
    if(locId)set.add(locId);
  }
  for(const block of normalizeBlockedTimes(settings.blockedTimes)){
    if(block.days.length && !block.days.includes(day.weekday))continue;
    if(!matchesOrdinalWeekdays(block.ordinalWeekdays,day.dayBase))continue;
    if(block.locationId)set.add(block.locationId);
  }
  return set;
}

// PURE: soft preference miss costs for week scoring (never veto placement).
function weekPreferencePenalty(h,fit,day,registry){
  let penalty = 0;
  const ids = typeof habitResolvedLocationIds === 'function'
    ? habitResolvedLocationIds(h,registry)
    : normalizeLocationIds(h.locationIds,registry);
  const pref = primaryPreferredLocationId(h.locationPrefs,ids) || normalizePreferredLocation(h.preferredLocationId,ids);
  const level = fit && fit.schedulePrefLevel !== undefined
    ? fit.schedulePrefLevel
    : (fit && fit.locId ? locationPrefLevel(h,fit.locId) : null);
  if(level !== 'high' && pref && fit.locId && pref !== fit.locId)penalty += 120;
  // Honor avoid/little/high levels: reward high/little, strongly penalize avoid.
  if(level === 'high')penalty -= 60;
  else if(level === 'little')penalty -= 20;
  else if(level === 'avoid')penalty += 80;
  if(fit.preferredHit)penalty -= 40;
  else{
    const loc = fit.locId ? registry.find(l=>l.id === fit.locId) : null;
    const locPref = loc && Number.isFinite(loc.preferredTimeStart) ? dayClock(day.dayBase,loc.preferredTimeStart) : null;
    // Only score a habit preferred-time miss when the habit actually has one.
    // fillPreferredStart used to return midnight for unset preferences
    // (Number(null)===0), which falsely penalised any later placement.
    const habitPref = (typeof hasPreferredTimeWindow === 'function' && !hasPreferredTimeWindow(h))
      ? null
      : fillPreferredStart(h,day.dayBase);
    const prefTs = locPref || habitPref;
    if(prefTs != null && Math.abs(fit.placeStart - prefTs) > 30 * 60000)penalty += 60;
  }
  // Mild prefer preferred weekdays when set.
  if(typeof hasPreferredDays === 'function' && hasPreferredDays(h) && typeof isPreferredDay === 'function'){
    if(!isPreferredDay(h,day.dayBase))penalty += 35;
  }
  return penalty;
}

// PURE: place-then-commit week assignment. A day wins only if tryPlaceOnDay
// succeeds under hard constraints; score then picks among feasible days.
// Breakable tasks place one chunk per pass — each chunk is scored and
// committed independently so a long task can spread across days/time.
//
// locHints (optional): Map<dayBase, Array<{locId, idx}>> captured from a prior
// greedy pass. When set, a co-location bonus pulls each candidate toward a day
// where that pass already sent a NEARBY place — so two far-from-home but close-
// to-each-other errands share one trip even when one is day-pinned and the
// flexible one is processed before its partner (the case a single greedy pass
// can't see). The bonus is the commute saved (daySeed→loc minus the inter-hop),
// and only fires when the partner is genuinely closer than the day's origin, so
// near-home work is completely unaffected.
//
// Rhythm habits (non-task, non-breakable keepup/reduce) are placed on EACH
// eligible day their rhythm allows. Daily rhythms (target ≤ 1) walk the week
// chronologically so an earlier feasible day is never skipped forever once
// virtualLastLog advances. Sparse rhythms (target > 1) still shop for a
// best-scoring day first so a weekly far habit can defer to cluster with a
// co-located partner. After every commit the virtual lastLog advances, so
// target:1 lands every day, target:3 every third day, etc. Tasks and
// breakable habits keep one-shot best-day scoring.

// Explicit timed habit plans consume a cadence occurrence just like a fill.
// Auto-placement counts stay separate so these fixed rows are counted once.
function candidateScheduledRhythmContext(c,dayStates,dayBase,reference,count){
  const h = c.h;
  if(h.type === 'task' || h.breakable)return {reference,count};
  for(const prior of dayStates){
    if(prior.dayBase >= dayBase)continue;
    if(h.lastLog != null && prior.dayBase <= dayStart(h.lastLog))continue;
    if(!(prior.day.scheduled || []).some(ev=>ev.i === c.i && ev.fromTimedPlan))continue;
    count += 1;
    if(reference == null || prior.dayBase > dayStart(reference))reference = prior.dayBase;
  }
  return {reference,count};
}

// PURE: rhythm check for multi-day week placement. Given a habit and the
// timestamp it was last "completed" (real lastLog, or a virtual one advanced
// after each prior placement this pass), is it due again on dayBase? Mirrors
// the rhythm logic in isWeekCandidate but accepts a lastLog override so the
// placement loop can simulate "if I did this on Tuesday, am I due again on
// Wednesday?". Calendar-date gates and delay bounds still apply. This is the
// ordinary cadence gate; interaction-specific early permission is checked
// separately against the current actual or virtual completion.
function rhythmEligibleOnDay(h,lastLogTs,dayBase,weekday,completionOffset = 0){
  if(!h)return false;
  if(typeof hasDaySchedule === 'function' && hasDaySchedule(h)
    && typeof isDateEligibleForHabit === 'function'
    && !isDateEligibleForHabit(h,dayBase))return false;
  const target = typeof rhythmCadenceGapDays === 'function'
    ? rhythmCadenceGapDays(h,completionOffset)
    : Math.max(1,Number(h && h.target) || 7);
  if(lastLogTs == null)return true; // never completed → due immediately
  const ageDays = Math.round((dayBase - dayStart(lastLogTs)) / 86400000);
  if(typeof rhythmFillsEveryEligibleDay === 'function'
    && rhythmFillsEveryEligibleDay(h))return ageDays > 0;
  return ageDays >= target && candidateOccurrenceAllowsDay({h},dayBase,lastLogTs,completionOffset);
}

// MUTATE: a legacy schedule row is an alternative for the day's ordinary
// occurrence. Each explicitly separate row contributes one additional usable
// opportunity on that day. This bounded fill pass runs after either planner's
// normal packing, so travel, reservations, and order ceilings still flow
// through tryPlaceOnDay/commitPlacement while both engines share semantics.
function placeAdditionalSameDayOccurrences(candidates,dayStates,settings,opts){
  if(!Array.isArray(candidates) || !Array.isArray(dayStates) || !dayStates.length)return 0;
  annotateAgendaOccurrenceKeys(candidates,dayStates,true);
  let added = 0;
  const options = opts && typeof opts === 'object' ? opts : {};
  const horizonDays = Math.max(1,Number(options.horizonDays) || dayStates.length);
  const extraPlannedFor = typeof options.extraPlannedFor === 'function'
    ? options.extraPlannedFor : ()=>0;
  const horizonStart = Number.isFinite(options.horizonStart)
    ? options.horizonStart : dayStates[0].dayBase;
  const horizonEnd = Number.isFinite(options.horizonEnd)
    ? options.horizonEnd : dayEndOf(dayStates[dayStates.length - 1].dayBase);
  for(const c of candidates){
    if(!c || !c.h || c.h.type === 'task' || c.h.breakable)continue;
    const allOptions = normalizeHabitScheduleOptions(c.h.scheduleOptions);
    const dailyTarget = habitDailyOccurrenceTarget(c.h);
    if(dailyTarget <= 1 && !allOptions.some(o=>habitScheduleOptionSameDayMode(o) === 'separate'))continue;
    if(isOpportunityHabit(c.h))continue;
    const parts = rhythmParts(c.h.target);
    const wanted = Math.max(1,Math.ceil(parts.times * horizonDays / parts.days));
    let planned = dayStates.reduce((sum,state)=>sum + state.fills.filter(entry=>
      entry && entry.fill && entry.fill.i === c.i && !entry.fill.chunkMinutes
    ).length,0) + extraPlannedFor(c);
    const logged = normalizeLogs(c.h.logs).filter(log=>{
      if(isPlanLog(log))return false;
      const ts = log.scheduledDay ? new Date(`${log.scheduledDay}T12:00:00`).getTime() : logTime(log);
      return ts >= horizonStart && ts < horizonEnd;
    }).length;
    let remaining = Math.max(0,wanted - logged - planned);
    if(!remaining)continue;

    const rankedDays = dayStates.map(state=>({
      state,
      slack:Number(state.remaining) || 0
    })).sort((a,b)=>b.slack - a.slack || a.state.dayBase - b.state.dayBase);
    for(const {state} of rankedDays){
      if(!remaining)break;
      const dayKey = dateKey(state.dayBase);
      // Supplemental option lanes satisfy an occurrence quota, so the ordinary
      // cadence's eligible set must not erase them after a same-day completion.
      if(hasDaySchedule(c.h) && !isDateEligibleForHabit(c.h,state.dayBase))continue;
      const dayLogs = habitOccurrenceLogsForDay(c.h,state.dayBase);
      const loggedIds = new Set(dayLogs.map(log=>String(log.scheduleOptionId || '')).filter(Boolean));
      const usedIds = new Set(state.fills
        .filter(entry=>entry && entry.fill && entry.fill.i === c.i)
        .map(entry=>entry.fit && entry.fit.scheduleOptionId)
        .filter(Boolean));
      const dayOptions = habitScheduleOptionsForDay(c.h,state.dayBase);
      const alternatives = dayOptions
        .filter(option=>habitScheduleOptionSameDayMode(option) !== 'separate');
      const existingOrdinary = state.fills.some(entry=>entry && entry.fill && entry.fill.i === c.i
        && (!entry.fit || entry.fit.scheduleOptionSameDayMode !== 'separate'));
      const loggedOrdinary = dayLogs.some(log=>{
        const id = String(log.scheduleOptionId || '');
        if(!id)return true;
        const option = dayOptions.find(item=>item.id === id);
        return !option || habitScheduleOptionSameDayMode(option) !== 'separate';
      });
      const opportunities = [];
      if(!existingOrdinary && !loggedOrdinary && alternatives.length){
        opportunities.push(alternatives[0]);
      }
      opportunities.push(...dayOptions
        .filter(option=>habitScheduleOptionSameDayMode(option) === 'separate'
          && !usedIds.has(option.id) && !loggedIds.has(option.id)));
      for(const option of opportunities){
        if(!remaining)break;
        const lane = habitScheduleOptionSameDayMode(option) === 'separate' ? option.id : 'ordinary';
        const occurrenceKey = `${c.h.hid || c.i}:${dateKey(state.dayBase)}:${lane}`;
        const boundHabit = habitBoundToScheduleOption(c.h,option);
        const fill = {
          h:boundHabit,
          i:c.i,
          priority:c.priority,
          scarcity:c.scarcity,
          placeKey:occurrenceKey,
          occurrenceKey,
          _scheduleOptionBound:true,
          _scheduleOptionId:option.id,
          _scheduleOptionSameDayMode:habitScheduleOptionSameDayMode(option),
          locationId:option.locationId
        };
        const fit = tryPlaceOnDay(state,fill,{settings,allowNetwork:true});
        if(!fit)continue;
        // Publish the canonical Ting, not the bound planner clone, so card
        // actions and detail navigation continue to use the stored record.
        fill.h = c.h;
        commitPlacement(state,fill,fit);
        state.day.agendaItems.push({
          h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,
          locationId:fit.locId,occurrenceKey,scheduleOptionId:option.id,
          scheduledDay:dateKey(state.dayBase)
        });
        usedIds.add(option.id);
        planned += 1;
        remaining -= 1;
        added += 1;
      }
      // A multiple-times-per-day rhythm also works in one flexible window.
      // Explicit option rows keep their one-session lanes and the ordinary
      // general window stays one lane when those rows are configured.
      if(dailyTarget > 1 && !allOptions.length){
        let dayCount = dayLogs.length + state.fills.filter(entry=>entry.fill.i === c.i).length;
        while(remaining > 0 && dayCount < dailyTarget){
          const completed = habitCompletedGeneralOccurrenceKeys(c.h,state.dayBase);
          const usedKeys = new Set(state.rows.filter(row=>row.i === c.i).map(row=>row.occurrenceKey));
          const occurrenceKey = habitGeneralOccurrenceKeys(c.h,state.dayBase)
            .find(key=>!completed.has(key) && !usedKeys.has(key));
          if(!occurrenceKey)break;
          const fill = {h:c.h,
            i:c.i,priority:c.priority,scarcity:c.scarcity,placeKey:occurrenceKey,occurrenceKey};
          const fit = tryPlaceOnDay(state,fill,{settings,allowNetwork:true});
          if(!fit)break;
          fill.h = c.h;
          commitPlacement(state,fill,fit);
          state.day.agendaItems.push({h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,
            occurrenceKey,locationId:fit.locId,scheduledDay:dayKey});
          dayCount += 1;remaining -= 1;added += 1;
        }
      }
    }
    c.unplacedOccurrenceCount = remaining;
  }
  return added;
}

// MUTATE: stamp every published non-chunk row with a stable day/option-aware
// key. Existing single-occurrence cards gain metadata without changing their
// visual identity; multiple rows no longer collapse to the habit index.
function annotateAgendaOccurrenceKeys(candidates,dayStates,onlyRepeatedGeneral = false){
  for(const state of dayStates || []){
    const ordinals = new Map();
    const usedKeys = new Set();
    const rows = (state.rows || []).filter(row=>row && row.kind === 'fill' && row.i != null
      && (!onlyRepeatedGeneral || (!hasHabitScheduleOptions(row.h) && habitDailyOccurrenceTarget(row.h) > 1)))
      .sort((a,b)=>(a.start || 0) - (b.start || 0));
    for(const row of rows){
      if(row.chunkIndex != null)continue;
      const option = normalizeHabitScheduleOptions(row.h?.scheduleOptions).find(option=>option.id === row.scheduleOptionId);
      const ordinary = hasHabitScheduleOptions(row.h) && habitHasMultipleDailyOccurrences(row.h)
        && (!option || habitScheduleOptionSameDayMode(option) !== 'separate');
      const optionId = ordinary ? 'ordinary' : row.scheduleOptionId || 'general';
      const base = `${row.h && row.h.hid || row.i}:${dateKey(state.dayBase)}:${optionId}`;
      const ordinal = (ordinals.get(base) || 0) + 1;
      ordinals.set(base,ordinal);
      if(!row.occurrenceKey && !hasHabitScheduleOptions(row.h) && habitDailyOccurrenceTarget(row.h) > 1){
        const completed = habitCompletedGeneralOccurrenceKeys(row.h,state.dayBase);
        row.occurrenceKey = habitGeneralOccurrenceKeys(row.h,state.dayBase)
          .find(key=>!completed.has(key) && !usedKeys.has(key));
      }
      row.occurrenceKey = row.occurrenceKey || (ordinal === 1 ? base : `${base}:${ordinal}`);
      usedKeys.add(row.occurrenceKey);
      row.scheduledDay = dateKey(state.dayBase);
    }
    for(const entry of state.fills || []){
      const matching = rows.find(row=>row.i === entry.fill.i
        && row.start === entry.fit.placeStart && row.end === entry.fit.placeEnd);
      if(!matching)continue;
      entry.fill.occurrenceKey = matching.occurrenceKey;
      entry.fit.occurrenceKey = matching.occurrenceKey;
    }
    const usedRows = new Set();
    for(const item of state.day && state.day.agendaItems || []){
      if(!item || item.i == null || item.chunkIndex != null)continue;
      let matching = item.occurrenceKey
        ? rows.find(row=>row.occurrenceKey === item.occurrenceKey)
        : rows.find(row=>row.i === item.i && !usedRows.has(row));
      if(!matching)continue;
      usedRows.add(matching);
      item.occurrenceKey = matching.occurrenceKey;
      item.scheduleOptionId = matching.scheduleOptionId || null;
      item.scheduledDay = matching.scheduledDay;
    }
  }
}
// A far daily commute can be the only placement that still fits after it is
// committed, so assigning it first empties the week of nearer daily work.
// Skip this day when a not-yet-placed at-location daily fits now and would
// not fit afterward. Short trips that leave those dailies a slot still land.
function awayDailyBlocksPromoter(state,c,fill,fit,candidates,dayOpts){
  if(!state || !c || !fill || !fit)return false;
  if(typeof isIndependentDailyOccurrence !== 'function'
    || !isIndependentDailyOccurrence(c))return false;
  if(typeof weekFillPromotesAtSequencingLocation === 'function'
    && weekFillPromotesAtSequencingLocation(c,[state]))return false;
  if(typeof clonePlacementState !== 'function'
    || typeof commitPlacement !== 'function'
    || typeof tryPlaceOnDay !== 'function')return false;
  const trial = clonePlacementState(state);
  commitPlacement(trial,fill,{...fit});
  const probeOpts = {...(dayOpts || {}),allowNetwork:false};
  for(const other of candidates || []){
    if(!other || other.i === c.i || !other.h)continue;
    if(!isIndependentDailyOccurrence(other))continue;
    if(typeof weekFillPromotesAtSequencingLocation === 'function'
      && !weekFillPromotesAtSequencingLocation(other,[state]))continue;
    if(other.eligible && !other.eligible.has(state.dayBase))continue;
    if(state.placed && state.placed.has(other.i))continue;
    const otherFill = {h:other.h,i:other.i,priority:other.priority,scarcity:other.scarcity};
    if(!tryPlaceOnDay(state,otherFill,probeOpts))continue;
    if(!tryPlaceOnDay(trial,otherFill,probeOpts))return true;
  }
  return false;
}
function assignWeekCandidatesByPlacement(candidates,dayStates,settings,locHints,graphBudget,preferredDays){
  graphBudget = graphBudget || {remaining:768,searches:0,accepted:0};
  const todayBase = dayStates[0] ? dayStates[0].dayBase : dayStart(Date.now());
  const registry = dayStates[0] ? dayStates[0].registry : normalizeLocationRegistry(settings.locations);
  const mode = dayStates[0] ? dayStates[0].mode : normalizeTravelMode(settings.defaultTravelMode);
  const weights = resolveAgendaScoreWeights(settings);
  // Today's sequencing place (pin, geofence, lastKnown seed, or closest
  // saved place for a GPS coordinate). Matches GLPK travel-pair so Fast
  // preview does not send you away-and-back from the same seed.
  const seqLoc = (typeof todaySequencingLocationId === 'function' && dayStates[0])
    ? todaySequencingLocationId(dayStates[0])
    : (typeof liveLocationId === 'function' ? liveLocationId() : null);
  if(typeof prepareAtLocationYield === 'function')prepareAtLocationYield(candidates,dayStates);
  for(const c of candidates){
    if(c.scarcity == null)c.scarcity = scarcityScore(c,dayStates);
    c.atLiveLocation = !!(seqLoc && typeof habitMatchesSequencingLocation === 'function'
      ? habitMatchesSequencingLocation(c.h, seqLoc)
      : (seqLoc && c.h && Array.isArray(c.h.locationIds) && c.h.locationIds.includes(seqLoc)));
  }
  const compareWeekPlacement = (a,b)=>{
    const claim = typeof compareWeekClaimPriority === 'function'
      ? compareWeekClaimPriority(a,b,dayStates) : 0;
    if(claim)return claim;
    const dailyA = typeof isIndependentDailyOccurrence === 'function'
      && isIndependentDailyOccurrence(a);
    const dailyB = typeof isIndependentDailyOccurrence === 'function'
      && isIndependentDailyOccurrence(b);
    if(dailyA !== dailyB)return dailyA ? -1 : 1;
    const sa = a.scarcity != null ? a.scarcity : SCARCITY_UNBOUNDED;
    const sb = b.scarcity != null ? b.scarcity : SCARCITY_UNBOUNDED;
    if(sa !== sb)return sa - sb;
    return compareScarcityThenPriority(a,b);
  };
  candidates.sort(compareWeekPlacement);
  // Soft boost: place "before" sides of same-day order links earlier in the
  // assignment loop so their successors can sit after them.
  const doingRaw = typeof getDoingNow === 'function' ? getDoingNow() : null;
  const doing = doingRaw
    && (typeof isDoingNowActive !== 'function' || isDoingNowActive(doingRaw))
    ? doingRaw : null;
  if(typeof plannerOrderConstraintsForDay === 'function' || doing){
    const beforeBoost = new Map();
    for(const state of dayStates){
      for(const e of plannerOrderConstraintsForDay(state.dayBase)){
        beforeBoost.set(e.beforeHid,(beforeBoost.get(e.beforeHid) || 0) + (e.adjacency === 'direct' ? 2 : 1));
      }
    }
    candidates.sort((a,b)=>{
      const ah = a && a.h && a.h.hid;
      const bh = b && b.h && b.h.hid;
      if(doing && ah === doing.hid && bh !== doing.hid)return -1;
      if(doing && bh === doing.hid && ah !== doing.hid)return 1;
      const claim = typeof compareWeekClaimPriority === 'function'
        ? compareWeekClaimPriority(a,b,dayStates) : 0;
      if(claim)return claim;
      const wa = beforeBoost.get(ah) || 0;
      const wb = beforeBoost.get(bh) || 0;
      if(wa !== wb)return wb - wa;
      return compareWeekPlacement(a,b);
    });
  }
  // Fixed breakable starts are already hard rows in each day state.
  let totalAssigned = 0;
  // Daily recurring breakables (e.g. "Work 6h every weekday") fill LAST so that
  // movable candidates (plan-by errands, one-shot tasks, sparse rhythms) can
  // claim a gap on a quiet day before the breakable greedy-splits the window
  // into pieces too small for them. A capacity guard (fastPathDefersMovable)
  // keeps movables out of a busy day's breakable reservation, so this is the
  // fast-path equivalent of the GLPK reservation, not a free-for-all.
  const isDailyBreakable = c => !!(c && c.h && c.h.breakable && c.h.type !== 'task'
    && Number.isFinite(Number(c.h.target)) && Number(c.h.target) <= 1);
  let ordered = [];
  for(const c of candidates){ if(!isDailyBreakable(c))ordered.push(c); }
  for(const c of candidates){ if(isDailyBreakable(c))ordered.push(c); }
  // The daily-breakable pass normally runs last for capacity protection, but
  // an explicit drag order wins. Reapply each day's precedence graph after
  // building that default order so A → breakable X → B is actually assigned
  // in that sequence instead of merely receiving a soft score.
  for(const state of dayStates){
    ordered = reorderAgendaItemsByOrderConstraints(ordered,state.dayBase);
  }
  // Topological order normally puts predecessors first. A scarce one-day
  // successor such as Friday-only Juma must claim its window first. Planned
  // and last-day tasks then pack before slack daily P0 so earliest-clock Zuhr
  // cannot fragment the only 4h slot a due visit needs.
  ordered.sort((a,b)=>{
    const ah = a && a.h && a.h.hid;
    const bh = b && b.h && b.h.hid;
    if(doing && ah === doing.hid && bh !== doing.hid)return -1;
    if(doing && bh === doing.hid && ah !== doing.hid)return 1;
    const lockState=dayStates[0] || null;
    const lockedA=typeof weatherLockedPlacement==='function' && weatherLockedPlacement(a,lockState,settings);
    const lockedB=typeof weatherLockedPlacement==='function' && weatherLockedPlacement(b,lockState,settings);
    if(Boolean(lockedA)!==Boolean(lockedB))return lockedA?-1:1;
    const claim = typeof compareWeekClaimPriority === 'function'
      ? compareWeekClaimPriority(a,b,dayStates) : 0;
    if(claim)return claim;
    const aNeedsB = clusterFlexDependsOnCandidate(a,b);
    const bNeedsA = clusterFlexDependsOnCandidate(b,a);
    if(aNeedsB !== bNeedsA)return aNeedsB ? 1 : -1;
    return 0;
  });
  for(const c of ordered){
    const pinned = c.pinned === true;
    // Breakable tasks: one-shot continuous-first pool across the week.
    // Breakable keepup/reduce: still rhythm (daily/sparse) with a fresh
    // duration budget each eligible day — continuous-first / adaptive split
    // within that day only (so "work 7h every day" lands today + every day,
    // not once on the emptiest tomorrow).
    if(c.h && c.h.breakable && c.h.type === 'task'){
      totalAssigned += placeBreakableAcrossWeek(c,dayStates,settings,locHints,{
        todayBase,registry,mode,weights,candidates,pinned
      });
      continue;
    }
    const rhythmHabit = !!(c.h && c.h.type !== 'task'
      && Number.isFinite(Number(c.h && c.h.target)));
    const breakableRhythm = !!(c.h && c.h.breakable && rhythmHabit);
    let virtualLastLog = rhythmHabit && c.h ? c.h.lastLog : null;
    let rhythmPlacementCount = 0;
    const dailyRhythm = rhythmHabit && Number(c.h && c.h.target) <= 1;
    if(dailyRhythm){
      for(const state of dayStates){
        if(c.eligible && !c.eligible.has(state.dayBase))continue;
        if(!candidateMatchesPinnedDay(c,state))continue;
        if(!candidateOccurrenceAllowsDay(c,state.dayBase,
          rhythmPlacementCount > 0 ? virtualLastLog : undefined,rhythmPlacementCount))continue;
        if(rhythmPlacementCount > 0 && virtualLastLog != null
          && !rhythmEligibleOnDay(c.h,virtualLastLog,state.dayBase,state.weekday,rhythmPlacementCount)
          && !(state.dayBase > dayStart(virtualLastLog)
            && keepupAllowsLinkExtraOnDay(c.h,state.dayBase,candidates,virtualLastLog,rhythmPlacementCount)))continue;
        const fill = { h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity };
        const offset = Math.round((state.dayBase - todayBase) / 86400000);
        const dayOpts = {
          settings,
          weights,
          urgency:c.urgency,
          dayOffsetPenalty:flexAwareDayPenalty(c.h,offset,c.urgency,pinned,c.pinnedDay,state.dayBase)
        };
        if(doing && c.h && c.h.hid === doing.hid && doing.dayBase === state.dayBase){
          dayOpts.doingNowStart = Math.min(Number(doing.startedAt) || Date.now(), Date.now());
          // The active session owns its snapshotted target, as in GLPK.
          fill.chunkMinutes = Math.max(1,Number(doing.sessionMinutes)
            || doingNowSessionMinutesFor(c.h));
        }
        if(!isScarceScore(c.scarcity)){
          const spare = scarceWindowsToSpare(candidates,state.dayBase,state.seedLocId,state.dayBase);
          if(spare.length)dayOpts.spareWindows = spare;
        }
        if(breakableRhythm){
          const before = state.fills.length;
          if(placeBreakableSessions(state,fill,{...dayOpts, allowNetwork:true})){
            const added = state.fills.slice(before);
            for(const entry of added){
              state.day.agendaItems.push({
                h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity,
                locationId:entry.fit.locId,
                chunkMinutes:entry.fit.durMin,
                chunkIndex:entry.fill.chunkIndex != null ? entry.fill.chunkIndex : null
              });
              totalAssigned += 1;
            }
            virtualLastLog = state.dayBase;
            rhythmPlacementCount += 1;
          }
          continue;
        }
        const proposal = fastGraphPlacement(state,fill,{...dayOpts,allowNetwork:true},
          candidates,dayStates,graphBudget);
        if(!proposal)continue;
        const fit = proposal.fit;
        // A long commute can be the only thing that fits once it is placed,
        // so a far daily would take every day and leave nearer dailies with
        // no week at all. Keep this day for a promoter that still fits now
        // and would not fit after the commute.
        if(!proposal.replacement && awayDailyBlocksPromoter(state,c,fill,fit,candidates,dayOpts))continue;
        if(proposal.replacement){
          applyPlacementState(state,proposal.replacement);
          state.day.agendaItems = state.day.agendaItems.filter(item=>item.i !== fill.i);
        }
        else commitPlacement(state,fill,fit);
        state.day.agendaItems.push({
          h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity, locationId:fit.locId
        });
        totalAssigned += 1;
        virtualLastLog = state.dayBase;
        rhythmPlacementCount += 1;
      }
      continue;
    }
    // Sparse rhythm / one-shot: pick the best-scoring feasible day, then
    // (for rhythm) advance and repeat for later eligible days only.
    // Due days (age ≥ raw target) compete without schedule-link bonuses so a
    // 3-day Shower still lands on Monday before a Friday Juma co-place; early
    // flex days keep the link bonus so partners can pull forward.
    while(true){
      let dueBest = null;
      let earlyBest = null;
      let requiredBest = null;
      let preferredBest = null;
      const rawTarget = rhythmHabit
        ? Math.max(1,Number(c.h && c.h.target) || 7) : null;
      for(const state of dayStates){
        const context = candidateScheduledRhythmContext(c,dayStates,state.dayBase,virtualLastLog,rhythmPlacementCount);
        const occurrenceLast = context.reference, occurrenceCount = context.count;
        if(c.eligible && !c.eligible.has(state.dayBase))continue;
        if(!candidateMatchesPinnedDay(c,state))continue;
        if(!clusterFlexPartnerPlacedForDay(c,state))continue;
        if(!candidateOccurrenceAllowsDay(c,state.dayBase,
          occurrenceCount > 0 ? occurrenceLast : undefined,occurrenceCount))continue;
        if(rhythmHabit && occurrenceCount > 0 && occurrenceLast != null){
          const afterLast = state.dayBase > dayStart(occurrenceLast);
          const spaced = rhythmEligibleOnDay(c.h,occurrenceLast,state.dayBase,state.weekday,occurrenceCount);
          const linkExtra = afterLast && keepupAllowsLinkExtraOnDay(c.h,state.dayBase,candidates,occurrenceLast,occurrenceCount);
          if(!spaced && !linkExtra)continue;
        }
        // Reservation: defer this movable to a quieter eligible day when placing
        // it here would breach a daily breakable's target. No-alternative and
        // higher-priority cases still place here (handled inside the helper).
        const occurrenceReference = rhythmHabit && occurrenceCount > 0
          ? occurrenceLast : undefined;
        const occurrenceRequired = typeof mustPlaceOccurrenceByDay === 'function'
          && mustPlaceOccurrenceByDay(
            c,state.dayBase,occurrenceReference,occurrenceCount
          );
        const weatherDefers = typeof weatherShouldDeferCandidate === 'function'
          && weatherShouldDeferCandidate(c,state,settings,dayStates);
        const requiredCanClaim = occurrenceRequired && !weatherDefers
          && typeof requiredOccurrenceCanClaimDay === 'function'
          && requiredOccurrenceCanClaimDay(
            c,state,candidates,occurrenceReference,occurrenceCount
          );
        if(!requiredCanClaim && typeof fastPathDefersMovable === 'function'
          && fastPathDefersMovable(
            c,state,candidates,dayStates,occurrenceReference,occurrenceCount
          ))continue;
        if(!requiredCanClaim && weatherDefers)continue;
        const fill = { h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity };
        const offset = Math.round((state.dayBase - todayBase) / 86400000);
        const resWindows = (typeof dailyBreakableReservations === 'function'
          && typeof breakableReservationWindows === 'function')
          ? dailyBreakableReservations(state,candidates).flatMap(r=>breakableReservationWindows(r))
          : [];
        const dayOpts = {
          settings,
          weights,
          urgency:c.urgency,
          dayOffsetPenalty:flexAwareDayPenalty(c.h,offset,c.urgency,pinned,c.pinnedDay,state.dayBase),
          reservationWindows:resWindows,
          reservationCandidates:candidates
        };
        if(doing && c.h && c.h.hid === doing.hid && doing.dayBase === state.dayBase){
          dayOpts.doingNowStart = Math.min(Number(doing.startedAt) || Date.now(), Date.now());
          // The active session owns its snapshotted target, as in GLPK.
          fill.chunkMinutes = Math.max(1,Number(doing.sessionMinutes)
            || doingNowSessionMinutesFor(c.h));
        }
        if(!isScarceScore(c.scarcity)){
          const spare = scarceWindowsToSpare(candidates,state.dayBase,state.seedLocId,state.dayBase);
          if(spare.length)dayOpts.spareWindows = spare;
        }
        const consider = (cand,withLink,linkBonus)=>{
          // Week graph edges change the first feasible day choice, never the
          // eligibility set, cadence progression or latest-day guard below.
          if(occurrenceCount === 0 && preferredDays
            && preferredDays.get(c.i) === state.dayBase
            && (!preferredBest || cand.score < preferredBest.score))preferredBest = cand;
          if(occurrenceRequired){
            if(!requiredBest
              || cand.state.dayBase < requiredBest.state.dayBase
              || (cand.state.dayBase === requiredBest.state.dayBase && cand.score < requiredBest.score)){
              requiredBest = cand;
            }
          }
          if(!rhythmHabit){
            // One-shots: shop with link bonus.
            if(!earlyBest || cand.score < earlyBest.score)earlyBest = cand;
            return;
          }
          const refLog = occurrenceLast;
          const isDue = refLog == null
            || Math.round((state.dayBase - dayStart(refLog)) / 86400000) >= rawTarget;
          if(isDue){
            if(!withLink && (!dueBest || cand.score < dueBest.score))dueBest = cand;
            return;
          }
          if(!withLink)return;
          // Early flex: prefer linked partner days; among those, earliest so
          // Wed exercise+shower is not skipped for a later Fri Juma bonus.
          const bonus = Number(linkBonus) || 0;
          const tagged = {...cand, linkBonus:bonus};
          if(!earlyBest){ earlyBest = tagged; return; }
          const bestBonus = Number(earlyBest.linkBonus) || 0;
          if(bonus > 0 && bestBonus <= 0){ earlyBest = tagged; return; }
          if(bonus <= 0 && bestBonus > 0)return;
          if(bonus > 0 && bestBonus > 0){
            if(state.dayBase < earlyBest.state.dayBase)earlyBest = tagged;
            return;
          }
          if(cand.score < earlyBest.score)earlyBest = tagged;
        };
        if(breakableRhythm){
          // Dry-run continuous-first / largest piece for scoring without commit.
          const clone = clonePlacementState(state);
          const probeFill = {...fill};
          const placed = placeBreakableSessions(clone,probeFill,{...dayOpts, allowNetwork:true});
          if(!placed || !clone.fills.length)continue;
          const first = clone.fills[clone.fills.length - 1];
          const fitProbe = first.fit;
          const travel = fitProbe.edge.seconds || 0;
          const clusterBonus = travel <= 0 ? 600 : Math.max(0, 600 - travel * 2);
          const coLocHint = colocateHintBonus(state,fitProbe.locId,c.i,locHints,registry,mode);
          const linkDayBonus = scheduleLinkDayBonus(c.h,state.dayBase,candidates);
          const scoreTerms = {
            travelSeconds:travel,
            coLocHint,
            dayOffsetPenalty:dayOpts.dayOffsetPenalty,
            asapDelayMin:0,
            scarceOverlapMs:fitOverlapWithWindows(fitProbe,dayOpts.spareWindows || []),
            preferencePenalty:weekPreferencePenalty(c.h,fitProbe,state,registry),
            weatherPenalty:typeof weatherPenaltyForFit === 'function' ? weatherPenaltyForFit(fill,fitProbe,state,settings) : 0,
            urgency:c.urgency
          };
          const dueCand = {
            state, fill, dayOpts, breakable:true,
            score:scoreAgendaPlacement({...scoreTerms,clusterBonus},weights)
          };
          const earlyCand = {
            state, fill, dayOpts, breakable:true,
            score:scoreAgendaPlacement({
              ...scoreTerms,clusterBonus:clusterBonus + linkDayBonus
            },weights)
          };
          consider(dueCand,false,0);
          consider(earlyCand,true,linkDayBonus);
          continue;
        }
        const proposal = fastGraphPlacement(state,fill,{...dayOpts,allowNetwork:true},
          candidates,dayStates,graphBudget);
        if(!proposal)continue;
        const fitProbe = proposal.fit;
        const travel = proposal.replacement
          ? Math.max(0,dayTravelSecondsFromState(proposal.replacement) - dayTravelSecondsFromState(state))
          : (fitProbe.edge.seconds || 0);
        const clusterBonus = travel <= 0 ? 600 : Math.max(0, 600 - travel * 2);
        const coLocHint = colocateHintBonus(state,fitProbe.locId,c.i,locHints,registry,mode);
        const linkDayBonus = scheduleLinkDayBonus(c.h,state.dayBase,candidates);
        const scoreTerms = {
          travelSeconds:travel,
          coLocHint,
          dayOffsetPenalty:dayOpts.dayOffsetPenalty,
          asapDelayMin:0,
          scarceOverlapMs:typeof movableEffectiveScarceOverlapMs === 'function'
            ? movableEffectiveScarceOverlapMs(
              fill,fitProbe,state,candidates,dayOpts.spareWindows || [])
            : fitOverlapWithWindows(fitProbe,dayOpts.spareWindows || []),
          preferencePenalty:weekPreferencePenalty(c.h,fitProbe,state,registry),
          weatherPenalty:typeof weatherPenaltyForFit === 'function' ? weatherPenaltyForFit(fill,fitProbe,state,settings) : 0,
          urgency:c.urgency
        };
        const dueCand = {
          state, fill, fit:fitProbe, replacement:proposal.replacement,
          score:scoreAgendaPlacement({...scoreTerms,clusterBonus},weights)
        };
        const earlyCand = {
          state, fill, fit:fitProbe, replacement:proposal.replacement,
          score:scoreAgendaPlacement({
            ...scoreTerms,clusterBonus:clusterBonus + linkDayBonus
          },weights)
        };
        consider(dueCand,false,0);
        consider(earlyCand,true,linkDayBonus);
      }
      // Earliest of due vs early-link wins so a Wed partner is not deferred
      // behind a later due day (Thu) that would then block it.
      let best = null;
      if(dueBest && earlyBest){
        best = earlyBest.state.dayBase < dueBest.state.dayBase ? earlyBest : dueBest;
      }else{
        best = dueBest || earlyBest;
      }
      if(preferredBest)best = preferredBest;
      // Required is a latest-day guard, not a preference to wait until that
      // day. Keep an earlier winning placement; only replace a missing or
      // impermissibly later choice with the first required-day fit.
      if(requiredBest && (!best || best.state.dayBase > requiredBest.state.dayBase)){
        best = requiredBest;
      }
      if(!best)break;
      if(best.breakable){
        const before = best.state.fills.length;
        if(!placeBreakableSessions(best.state,best.fill,{...best.dayOpts, allowNetwork:true}))break;
        const added = best.state.fills.slice(before);
        for(const entry of added){
          best.state.day.agendaItems.push({
            h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity,
            locationId:entry.fit.locId,
            chunkMinutes:entry.fit.durMin,
            chunkIndex:entry.fill.chunkIndex != null ? entry.fill.chunkIndex : null
          });
          totalAssigned += 1;
        }
      }else{
        if(best.replacement){
          applyPlacementState(best.state,best.replacement);
          best.state.day.agendaItems = best.state.day.agendaItems.filter(item=>item.i !== best.fill.i);
        }else commitPlacement(best.state,best.fill,best.fit);
        best.state.day.agendaItems.push({
          h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity, locationId:best.fit.locId
        });
        totalAssigned += 1;
      }
      if(rhythmHabit){
        virtualLastLog = best.state.dayBase;
        rhythmPlacementCount += 1;
      }
      if(!rhythmHabit)break;
    }
  }
  totalAssigned += rebalanceScarcePlacements(candidates,dayStates,settings,locHints);
  totalAssigned += rescueLeftoverWeekFits(candidates,dayStates,settings);
  // Week-holistic: if daily Work is still short, peel can-wait movables to
  // other days and refill — maximize placed hours across the week.
  if(typeof repairWeekPlacedHours === 'function'){
    totalAssigned += repairWeekPlacedHours(candidates,dayStates,settings);
  }
  // A feasible/soft solve may park a strict due rhythm later even though it
  // fits an untouched gap today. Pull it forward only when no committed row
  // needs to move; impossible/busy days remain safely deferrable.
  pullStrictDueMovablesForward(candidates,dayStates,settings,graphBudget);
  compactFastTravelRoutes(dayStates,candidates,settings);
  repairFastLinkedGroups(dayStates,candidates,settings,graphBudget);
  enforcePersistentLinkInvariants(dayStates,candidates,settings);
  // Rebuild/link cleanup can uncover gaps after the normal rescue already ran.
  // Give daily breakables and fixed obligations one final exact-gap chance.
  totalAssigned += rescueDailyBreakableGapFits(candidates,dayStates,settings);
  totalAssigned += rescueDailyGapFits(candidates,dayStates,settings);
  enforcePersistentLinkInvariants(dayStates,candidates,settings);
  pullStrictDueMovablesForward(candidates,dayStates,settings,graphBudget);
  // Greedy packing can leave a due occurrence later in its allowed time when
  // one or two shorter flexible rows occupy the earlier start. Repair that
  // without opening another search.
  reclaimDueWindowFromShortFragment(candidates,dayStates,settings);
  return totalAssigned;
}

/**
 * PURE: week placement for one breakable candidate — try full remaining on the
 * best day, then largest valid pieces. Prefer continuing on the same day.
 */
function placeBreakableAcrossWeek(c,dayStates,settings,locHints,ctx){
  if(!c || !c.h || !c.h.breakable)return 0;
  const {todayBase,registry,mode,weights,candidates,pinned} = ctx;
  const min = typeof clampMinChunk === 'function'
    ? clampMinChunk(c.h.minChunkMinutes)
    : (c.h.minChunkMinutes || 30);
  let left = Math.max(0,breakableMinutesLeft(c.h,c.i,dayStates)
    - Math.max(0,Number(ctx.preplannedMinutes) || 0));
  let chunkIndex = 0;
  while(dayStates.some(state=>state && state.placed
    && state.placed.has(`${c.i}:${chunkIndex}`)))chunkIndex += 1;
  let preferredState = dayStates.find(state=>(state.fills || []).some(entry=>
    entry && entry.fill && entry.fill.i === c.i)) || null;
  let gained = 0;
  while(left > 0){
    // Keep chunks chronological. Once a larger valid session has been placed
    // on a future day, a sub-minimum finish-up must not be backfilled onto an
    // earlier day where it would actually be the first session performed.
    const orderedStates = preferredState
      ? [preferredState,...dayStates.filter(s=>s !== preferredState
        && s.dayBase >= preferredState.dayBase)]
      : dayStates.slice();
    let best = null;
    // Pass 1: continuous full remaining.
    for(const state of orderedStates){
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(!candidateMatchesPinnedDay(c,state))continue;
      if(!candidateOccurrenceAllowsDay(c,state.dayBase))continue;
      const fill = {
        h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity,
        chunkMinutes:left, chunkIndex, placeKey:`${c.i}:${chunkIndex}`
      };
      const offset = Math.round((state.dayBase - todayBase) / 86400000);
      const dayOpts = {
        settings,
        weights,
        urgency:c.urgency,
          dayOffsetPenalty:flexAwareDayPenalty(c.h,offset,c.urgency,pinned,c.pinnedDay,state.dayBase),
        allowNetwork:true
      };
      if(!isScarceScore(c.scarcity)){
        const spare = scarceWindowsToSpare(candidates,state.dayBase,state.seedLocId,state.dayBase);
        if(spare.length)dayOpts.spareWindows = spare;
      }
      const fitProbe = tryPlaceOnDay(state,fill,dayOpts);
      if(!fitProbe)continue;
      if(typeof isValidChunkMinutes === 'function'
        && !isValidChunkMinutes(fitProbe.durMin,left,min))continue;
      const travel = fitProbe.edge.seconds || 0;
      const clusterBonus = travel <= 0 ? 600 : Math.max(0, 600 - travel * 2);
      const coLocHint = colocateHintBonus(state,fitProbe.locId,c.i,locHints,registry,mode);
      const sameDayBonus = preferredState && state === preferredState ? 200 : 0;
      const linkDayBonus = scheduleLinkDayBonus(c.h,state.dayBase,candidates);
      const score = scoreAgendaPlacement({
        travelSeconds:travel,
        clusterBonus:clusterBonus + sameDayBonus + linkDayBonus,
        coLocHint,
        dayOffsetPenalty:dayOpts.dayOffsetPenalty,
        asapDelayMin:0,
        scarceOverlapMs:fitOverlapWithWindows(fitProbe,dayOpts.spareWindows || []),
        preferencePenalty:weekPreferencePenalty(c.h,fitProbe,state,registry),
        weatherPenalty:typeof weatherPenaltyForFit === 'function' ? weatherPenaltyForFit(fill,fitProbe,state,settings) : 0,
        urgency:c.urgency
      },weights);
      const cand = { state, fill, fit:fitProbe, score, durMin:fitProbe.durMin };
      if(!best || score < best.score)best = cand;
    }
    // Pass 2: adaptive largest valid piece when full remaining will not fit.
    if(!best){
      for(const state of orderedStates){
        if(c.eligible && !c.eligible.has(state.dayBase))continue;
        if(!candidateMatchesPinnedDay(c,state))continue;
        if(!candidateOccurrenceAllowsDay(c,state.dayBase))continue;
        const fill = {
          h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity,
          chunkMinutes:left, chunkIndex, placeKey:`${c.i}:${chunkIndex}`
        };
        const offset = Math.round((state.dayBase - todayBase) / 86400000);
        const dayOpts = {
          settings,
          weights,
          urgency:c.urgency,
          dayOffsetPenalty:flexAwareDayPenalty(c.h,offset,c.urgency,pinned,c.pinnedDay,state.dayBase),
          allowNetwork:true
        };
        if(!isScarceScore(c.scarcity)){
          const spare = scarceWindowsToSpare(candidates,state.dayBase,state.seedLocId,state.dayBase);
          if(spare.length)dayOpts.spareWindows = spare;
        }
        const largest = largestFeasibleBreakableFit(state,fill,left,min,dayOpts);
        if(!largest || !largest.fit)continue;
        const fitProbe = largest.fit;
        const travel = fitProbe.edge.seconds || 0;
        const clusterBonus = travel <= 0 ? 600 : Math.max(0, 600 - travel * 2);
        const coLocHint = colocateHintBonus(state,fitProbe.locId,c.i,locHints,registry,mode);
        const sameDayBonus = preferredState && state === preferredState ? 200 : 0;
        const linkDayBonus = scheduleLinkDayBonus(c.h,state.dayBase,candidates);
        const score = scoreAgendaPlacement({
          travelSeconds:travel,
          clusterBonus:clusterBonus + sameDayBonus + linkDayBonus,
          coLocHint,
          dayOffsetPenalty:dayOpts.dayOffsetPenalty,
          asapDelayMin:0,
          scarceOverlapMs:fitOverlapWithWindows(fitProbe,dayOpts.spareWindows || []),
          preferencePenalty:weekPreferencePenalty(c.h,fitProbe,state,registry),
          weatherPenalty:typeof weatherPenaltyForFit === 'function' ? weatherPenaltyForFit(fill,fitProbe,state,settings) : 0,
          urgency:c.urgency
        },weights);
        // Prefer larger pieces, then better soft score.
        const cand = { state, fill, fit:fitProbe, score, durMin:fitProbe.durMin };
        if(!best
          || cand.durMin > best.durMin
          || (cand.durMin === best.durMin && score < best.score)){
          best = cand;
        }
      }
    }
    if(!best)break;
    best.fill.chunkMinutes = best.fit.durMin;
    best.fill.chunkIndex = chunkIndex;
    best.fill.placeKey = `${c.i}:${chunkIndex}`;
    best.fit.placeKey = best.fill.placeKey;
    commitPlacement(best.state,best.fill,best.fit);
    best.state.placed.add(c.i);
    best.state.day.agendaItems.push({
      h:c.h, i:c.i, priority:c.priority, scarcity:c.scarcity, locationId:best.fit.locId,
      chunkMinutes:best.fit.durMin,
      chunkIndex
    });
    left -= best.fit.durMin;
    preferredState = best.state;
    chunkIndex += 1;
    gained += 1;
  }
  return gained;
}

// PURE: after greedy + scarce rebalance, fill any remaining due habits that
// still fit on a day with leftover budget/open gaps. Catches order/budget
// misses where rem > 0 (or a later gap is free) but the habit never got a
// commit — the "blank all week until I plan it" failure mode.
function rescueLeftoverWeekFits(candidates,dayStates,settings,opts = {}){
  let gained = 0;
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return 0;
  // Full week pool for reservation / deferral checks (caller may pass only
  // non-breakables to place — without the daily breakables in-scope, spare
  // looks infinite and packed lower-priority items steal Work chunks).
  const deferPool = Array.isArray(opts.allCandidates) && opts.allCandidates.length
    ? opts.allCandidates
    : candidates;
  for(const c of candidates){
    if(!c || !c.h)continue;
    // Breakable tasks: one-shot leftover pool across days.
    if(c.h.breakable && c.h.type === 'task'){
      gained += placeBreakableAcrossWeek(c,dayStates,settings,null,{
        todayBase:dayStates[0] ? dayStates[0].dayBase : dayStart(Date.now()),
        registry:dayStates[0] ? dayStates[0].registry : normalizeLocationRegistry(settings.locations),
        mode:dayStates[0] ? dayStates[0].mode : normalizeTravelMode(settings.defaultTravelMode),
        weights:resolveAgendaScoreWeights(settings),
        candidates:deferPool,
        pinned:c.pinned === true
      });
      continue;
    }
    const rhythmHabit = !!(c.h.type !== 'task'
      && Number.isFinite(Number(c.h.target)));
    const breakableRhythm = !!(c.h.breakable && rhythmHabit);
    const fillsEveryEligibleDay = rhythmHabit && (
      (typeof rhythmFillsEveryEligibleDay === 'function' && rhythmFillsEveryEligibleDay(c.h))
      || Number(c.h.target) <= 1
    );
    // Some reconstructed/optimized states use a custom placeKey. The fills are
    // the source of truth for whether this occurrence already exists; relying
    // only on state.placed can rescue the same item into the same day twice.
    const hasOccurrence = state=>Boolean(state
      && (state.fills || []).some(entry=>entry && entry.fill && entry.fill.i === c.i));
    let lastPlaced = rhythmHabit ? c.h.lastLog : null;
    let rhythmPlacementCount = 0;
    let alreadyOneShot = false;
    // A daily/every-eligible-day rhythm is a separate obligation on each day.
    // Walk it chronologically below. Preloading a later placement as lastPlaced
    // makes the earlier missed occurrence look ineligible ("assigned tomorrow").
    if(!fillsEveryEligibleDay){
      for(const state of dayStates){
        if(hasOccurrence(state)){
          lastPlaced = state.dayBase;
          if(rhythmHabit)rhythmPlacementCount += 1;
          if(!rhythmHabit)alreadyOneShot = true;
        }
      }
    }
    if(alreadyOneShot)continue;
    for(const state of dayStates){
      const context = candidateScheduledRhythmContext(c,dayStates,state.dayBase,lastPlaced,rhythmPlacementCount);
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(!candidateMatchesPinnedDay(c,state))continue;
      if(!clusterFlexPartnerPlacedForDay(c,state))continue;
      if(!candidateOccurrenceAllowsDay(c,state.dayBase,
        context.count > 0 ? context.reference : undefined,context.count))continue;
      if(hasOccurrence(state)){
        lastPlaced = state.dayBase;
        if(fillsEveryEligibleDay)rhythmPlacementCount += 1;
        continue;
      }
      if(rhythmHabit && context.reference != null
        && !rhythmEligibleOnDay(c.h,context.reference,state.dayBase,state.weekday,context.count))continue;
      // Same week-holistic rule as the ILP reserve: can-wait yields; packed
      // equal/lower priority must not steal a daily breakable chunk.
      if(typeof fastPathDefersMovable === 'function'
        && fastPathDefersMovable(c,state,deferPool,dayStates))continue;
      if(typeof weatherShouldDeferCandidate === 'function'
        && weatherShouldDeferCandidate(c,state,settings,dayStates))continue;
      const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
      if(breakableRhythm){
        const before = state.fills.length;
        if(!placeBreakableSessions(state,fill,{settings,allowNetwork:true}))continue;
        const added = state.fills.slice(before);
        for(const entry of added){
          state.day.agendaItems.push({
            h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,locationId:entry.fit.locId,
            chunkMinutes:entry.fit.durMin,
            chunkIndex:entry.fill.chunkIndex != null ? entry.fill.chunkIndex : null
          });
          gained += 1;
        }
        lastPlaced = state.dayBase;
        continue;
      }
      const resWindows = (typeof dailyBreakableReservations === 'function'
        && typeof breakableReservationWindows === 'function')
        ? dailyBreakableReservations(state,deferPool).flatMap(r=>breakableReservationWindows(r))
        : [];
      const fit = tryPlaceOnDay(state,fill,{
        settings,allowNetwork:true,reservationWindows:resWindows,
        reservationCandidates:deferPool
      });
      if(!fit)continue;
      commitPlacement(state,fill,fit);
      state.day.agendaItems.push({
        h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,locationId:fit.locId
      });
      lastPlaced = state.dayBase;
      if(rhythmHabit)rhythmPlacementCount += 1;
      gained += 1;
      if(!rhythmHabit)break;
    }
  }
  return gained;
}

// A direct neighbor that is on this day, or already logged/active, owns the
// adjacency. A link whose partner is absent does not freeze the clock.
function shortFragmentHasPresentDirectNeighbor(hid,state){
  if(!hid || !state || typeof plannerOrderConstraintsForDay !== 'function')return false;
  const placed = new Set((state.fills || []).map(entry=>entry && entry.fill && entry.fill.h && entry.fill.h.hid).filter(Boolean));
  return plannerOrderConstraintsForDay(state.dayBase).some(edge=>{
    if(!edge || edge.adjacency !== 'direct')return false;
    const partner = edge.beforeHid === hid ? edge.afterHid : edge.afterHid === hid ? edge.beforeHid : null;
    if(!partner)return false;
    if(placed.has(partner))return true;
    return typeof scheduleAnchorCommitForDay === 'function'
      && Boolean(scheduleAnchorCommitForDay(partner,state.dayBase));
  });
}

function keptPlacementClockSignature(state,skip){
  return (state && state.fills || []).filter(entry=>entry && entry.fill && entry.fit && !skip.has(entry.fill.i))
    .map(entry=>`${entry.fill.i}:${entry.fill.chunkIndex == null ? '' : entry.fill.chunkIndex}:${entry.fit.placeStart}:${entry.fit.placeEnd}:${entry.fit.locId || ''}`)
    .sort().join('|');
}

function placementStateKeepingClocks(state,dropIds){
  const clean = clonePlacementState(state);
  clean.day = {...state.day,agendaItems:[]};
  resetPlacementStateFills(clean);
  const kept = (state.fills || []).filter(entry=>entry && entry.fill && entry.fit && !dropIds.has(entry.fill.i))
    .slice().sort((a,b)=>a.fit.placeStart - b.fit.placeStart || (a.fill.i - b.fill.i));
  for(const entry of kept)commitPlacement(clean,{...entry.fill},{...entry.fit});
  return clean;
}

function dueOccurrenceEarlierIntervals(habit,placeStart,state){
  const windows = typeof fillDayWindows === 'function'
    ? fillDayWindows(habit,state.dayBase,state.seedLocId) : null;
  if(!windows)return [];
  return windows.filter(window=>window && window.end > window.start && window.end <= placeStart + 1)
    .map(window=>({start:window.start,end:window.end}));
}

function placementRangesOverlap(aStart,aEnd,bStart,bEnd){
  return aEnd > bStart && aStart < bEnd;
}

function placementStartInIntervals(fit,intervals){
  if(!fit)return false;
  return intervals.some(window=>fit.placeStart >= window.start - 1000
    && fit.placeStart < window.end + 1000);
}

// Upper bound on minutes available inside intervals once ignored fills are
// lifted. Contiguity and blocked time are left to tryPlaceOnDay.
function uncoveredPlacementMinutes(state,intervals,ignore){
  const merged = typeof mergeIntervals === 'function'
    ? mergeIntervals(intervals.map(window=>({start:window.start,end:window.end})))
    : intervals;
  let total = 0;
  for(const window of merged){
    let pieces = [[window.start,window.end]];
    for(const entry of state.fills || []){
      if(!entry || !entry.fit || ignore.has(entry.fill.i))continue;
      const next = [];
      for(const [start,end] of pieces){
        if(entry.fit.placeEnd <= start || entry.fit.placeStart >= end){
          next.push([start,end]);
          continue;
        }
        if(entry.fit.placeStart > start)next.push([start,entry.fit.placeStart]);
        if(entry.fit.placeEnd < end)next.push([entry.fit.placeEnd,end]);
      }
      pieces = next;
    }
    for(const [start,end] of pieces)total += Math.max(0,end - start);
  }
  return total / 60000;
}

function breakableMinuteSignature(state){
  const totals = new Map();
  for(const entry of (state && state.fills) || []){
    if(!entry || !entry.fill || !entry.fill.h || !entry.fill.h.breakable)continue;
    totals.set(entry.fill.i,placedBreakableMinutes(state,entry.fill.i));
  }
  return [...totals.entries()].sort((a,b)=>a[0] - b[0]).map(([i,minutes])=>`${i}:${minutes}`).join('|');
}

function dayWeatherPenaltySum(state,settings){
  if(typeof weatherPenaltyForFit !== 'function')return 0;
  return ((state && state.fills) || []).reduce((sum,entry)=>sum + weatherPenaltyForFit(
    entry.fill,entry.fit,state,settings || state.settings),0);
}

// Use the same capped per-row ASAP and preference terms as the placement
// scorer. A swap is only useful if the earlier due row pays for the delays it
// imposes on every reopened row, including rows already past the ASAP cap.
function shortFragmentClockCost(fill,fit,state,weights,candidate){
  return scoreAgendaPlacement({
    asapDelayMin:(fit.placeStart - state.startClock) / 60000,
    urgency:candidate && Number.isFinite(candidate.urgency)
      ? candidate.urgency : weekUrgency(fill.h),
    preferencePenalty:typeof weekPreferencePenalty === 'function'
      ? weekPreferencePenalty(fill.h,fit,state,state.registry) : 0
  },weights);
}

function activeDoingNowHid(){
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  if(!doing || !doing.hid)return null;
  if(typeof isDoingNowActive === 'function' && !isDoingNowActive(doing))return null;
  return doing.hid;
}

// MUTATE: a must-place occurrence parked in a later allowed segment can use an
// earlier segment when that segment is free, or when one or two shorter
// flexible rows are all that occupy the start it takes. A later minute inside
// the same segment is left alone — pulling every due item to the earliest
// clock reshuffles routines that already fit. The changed rows' shared clock
// score must improve. Weather, route, breakable minutes, other
// clocks, and present direct links cannot get worse. At most 32 placement
// groups per day, and the first legal group wins — not a graph search.
function reclaimDueWindowFromShortFragment(candidates,dayStates,settings){
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return 0;
  let moved = 0;
  const byIndex = new Map(candidates.filter(c=>c && c.i != null).map(c=>[c.i,c]));
  const weights = typeof resolveAgendaScoreWeights === 'function'
    ? resolveAgendaScoreWeights(settings) : null;
  const scoreOpts = {settings,allowNetwork:false,weights};
  const doingHid = activeDoingNowHid();
  const reservationWindowsFor = state=>{
    if(typeof dailyBreakableReservations !== 'function'
      || typeof breakableReservationWindows !== 'function')return [];
    return dailyBreakableReservations(state,candidates)
      .flatMap(reservation=>breakableReservationWindows(reservation));
  };
  const flexibleFragment = (entry,owner,needed)=>{
    if(!entry || !entry.fill || !entry.fit || entry.fill.i === owner.c.i)return false;
    const victim = byIndex.get(entry.fill.i);
    if(!victim || !victim.h || victim.h.breakable || victim.pinned)return false;
    if(typeof isIndependentDailyOccurrence === 'function' && isIndependentDailyOccurrence(victim))return false;
    if(typeof mustPlaceCriticalOccurrence === 'function' && mustPlaceCriticalOccurrence(victim))return false;
    if(Number(victim.priority) < Number(owner.c.priority))return false;
    if(!(fillDurationMinutes(entry.fill) > 0) || fillDurationMinutes(entry.fill) >= needed)return false;
    if(doingHid && victim.h.hid === doingHid)return false;
    if(typeof weatherLockedPlacement === 'function'
      && weatherLockedPlacement(victim,owner.state,settings))return false;
    if(shortFragmentHasPresentDirectNeighbor(victim.h.hid,owner.state))return false;
    return true;
  };
  const acceptGroup = (state,owner,victimEntries,earlier)=>{
    const drop = new Set([owner.c.i,...victimEntries.map(entry=>entry.fill.i)]);
    const region = owner.earlier.concat([{
      start:owner.entry.fit.placeStart,end:owner.entry.fit.placeEnd
    }]);
    if(uncoveredPlacementMinutes(state,region,drop) + 1e-6 < owner.needed)return false;
    const beforeKept = keptPlacementClockSignature(state,drop);
    const beforeBreakables = breakableMinuteSignature(state);
    const beforeRoute = dayRouteCostSeconds(state);
    const beforeLinks = persistentLinkViolationsForState(state);
    const beforeWeather = dayWeatherPenaltySum(state,settings);
    const trial = placementStateKeepingClocks(state,drop);
    const placeOpts = {
      ...scoreOpts,
      reservationWindows:reservationWindowsFor(state),
      reservationCandidates:candidates
    };
    const ownerFill = {h:owner.c.h,i:owner.c.i,priority:owner.c.priority,scarcity:owner.c.scarcity};
    const ownerFit = tryPlaceOnDay(trial,ownerFill,placeOpts);
    if(!ownerFit || ownerFit.placeStart >= owner.entry.fit.placeStart)return false;
    if(!placementStartInIntervals(ownerFit,earlier))return false;
    if(victimEntries.some(entry=>!placementRangesOverlap(
      entry.fit.placeStart,entry.fit.placeEnd,ownerFit.placeStart,ownerFit.placeEnd)))return false;
    commitPlacement(trial,ownerFill,ownerFit);
    const placedVictims = [];
    for(const entry of victimEntries){
      const victim = byIndex.get(entry.fill.i);
      const victimFill = {h:victim.h,i:victim.i,priority:victim.priority,scarcity:victim.scarcity};
      const victimFit = tryPlaceOnDay(trial,victimFill,placeOpts);
      if(!victimFit)return false;
      commitPlacement(trial,victimFill,victimFit);
      placedVictims.push({fill:victimFill,fit:victimFit,before:entry});
    }
    const multiLocation = new Set([state.seedLocId || '',...trial.fills.map(entry=>entry.fit && entry.fit.locId || '')]);
    if(multiLocation.size > 1 && typeof reconcileCommittedTravel === 'function'){
      reconcileCommittedTravel(trial);
    }
    syncDayAgendaItemsFromFills(trial);
    const ownerNow = (trial.fills || []).find(entry=>entry && entry.fill && entry.fill.i === owner.c.i);
    if(!ownerNow || ownerNow.fit.placeStart >= owner.entry.fit.placeStart)return false;
    if(!placementStartInIntervals(ownerNow.fit,earlier))return false;
    if(victimEntries.some(entry=>!placementRangesOverlap(
      entry.fit.placeStart,entry.fit.placeEnd,ownerNow.fit.placeStart,ownerNow.fit.placeEnd)))return false;
    if(placedVictims.some(item=>!(trial.fills || []).some(entry=>entry && entry.fill && entry.fill.i === item.fill.i)))return false;
    if(keptPlacementClockSignature(trial,drop) !== beforeKept)return false;
    if(breakableMinuteSignature(trial) !== beforeBreakables)return false;
    if(dayRouteCostSeconds(trial) > beforeRoute + 1e-6)return false;
    const afterLinks = persistentLinkViolationsForState(trial);
    for(const key of afterLinks.keys()) if(!beforeLinks.has(key))return false;
    if(dayWeatherPenaltySum(trial,settings) > beforeWeather + 1e-6)return false;
    let scoreDelta = shortFragmentClockCost(ownerFill,ownerNow.fit,trial,weights,owner.c)
      - shortFragmentClockCost(ownerFill,owner.entry.fit,state,weights,owner.c);
    for(const item of placedVictims){
      const now = (trial.fills || []).find(entry=>entry && entry.fill && entry.fill.i === item.fill.i);
      const victim = byIndex.get(item.fill.i);
      scoreDelta += shortFragmentClockCost(item.fill,now.fit,trial,weights,victim)
        - shortFragmentClockCost(item.fill,item.before.fit,state,weights,victim);
    }
    if(scoreDelta > 1e-6)return false;
    applyPlacementState(state,trial);
    return true;
  };
  for(const state of dayStates){
    if(!state)continue;
    let probes = 0;
    for(let guard = 0;guard < 4;guard += 1){
      const owners = [];
      for(const c of candidates){
        if(!c || !c.h || c.h.breakable || c.pinned)continue;
        if(doingHid && c.h.hid === doingHid)continue;
        if(typeof weatherLockedPlacement === 'function'
          && weatherLockedPlacement(c,state,settings || state.settings))continue;
        if(typeof mustPlaceOccurrenceByDay !== 'function' || !mustPlaceOccurrenceByDay(c,state.dayBase))continue;
        const entry = (state.fills || []).find(item=>item && item.fill && item.fit && item.fill.i === c.i);
        if(!entry)continue;
        const earlier = dueOccurrenceEarlierIntervals(c.h,entry.fit.placeStart,state);
        if(!earlier.length)continue;
        owners.push({
          c,entry,earlier,state,
          needed:clampDuration(c.h.durationMinutes)
        });
      }
      owners.sort((a,b)=>b.entry.fit.placeStart - a.entry.fit.placeStart || (a.c.i - b.c.i));
      let applied = false;
      for(const owner of owners){
        if(probes >= 32)break;
        // Consider only rows covering a contiguous slot the owner could take.
        // Globally shortest rows can be in unrelated, immovable pockets and
        // hide the one useful blocker. Boundary starts suffice for at most two
        // victims: the set of overlaps only changes at a fill's start/end.
        const groupsByKey = new Map();
        const neededMs = owner.needed * 60000;
        for(const window of owner.earlier){
          if(window.end - window.start < neededMs)continue;
          const starts = [window.start,window.end - neededMs];
          for(const entry of state.fills || []){
            if(!entry || !entry.fit || entry.fill.i === owner.c.i)continue;
            starts.push(entry.fit.placeStart,entry.fit.placeEnd,
              entry.fit.placeStart - neededMs,entry.fit.placeEnd - neededMs);
          }
          starts.sort((a,b)=>a-b);
          for(const start of starts){
            if(start < window.start || start + neededMs > window.end)continue;
            const slot = {start,end:start + neededMs};
            const blockers = (state.fills || []).filter(entry=>entry && entry.fit
              && entry.fill.i !== owner.c.i && placementRangesOverlap(
                entry.fit.placeStart,entry.fit.placeEnd,slot.start,slot.end));
            if(blockers.length > 2 || blockers.some(entry=>!flexibleFragment(entry,owner,owner.needed)))continue;
            const key = blockers.map(entry=>entry.fill.i).sort((a,b)=>a-b).join(',');
            if(!groupsByKey.has(key))groupsByKey.set(key,{entries:blockers,start});
          }
        }
        const groups = [...groupsByKey.values()]
          .sort((a,b)=>a.entries.length-b.entries.length || a.start-b.start
            || a.entries.reduce((sum,entry)=>sum+fillDurationMinutes(entry.fill),0)
              - b.entries.reduce((sum,entry)=>sum+fillDurationMinutes(entry.fill),0))
          .map(group=>group.entries);
        for(const group of groups){
          const drop = new Set([owner.c.i,...group.map(entry=>entry.fill.i)]);
          const region = owner.earlier.concat([{
            start:owner.entry.fit.placeStart,end:owner.entry.fit.placeEnd
          }]);
          if(uncoveredPlacementMinutes(state,region,drop) + 1e-6 < owner.needed)continue;
          if(probes >= 32)break;
          probes += 1;
          if(!acceptGroup(state,owner,group,owner.earlier))continue;
          moved += 1;
          applied = true;
          break;
        }
        if(applied)break;
      }
      if(!applied)break;
    }
  }
  return moved;
}

// MUTATE: repair a one-shot/sparse occurrence assigned after its explicit last
// on-time day even though that earlier finished agenda still has a direct fit.
// This targets dominated feasible incumbents, not normal capacity deferral: it
// never removes/repositions an earlier row or breaks a required later-day pair.
function pullStrictDueMovablesForward(candidates,dayStates,settings,graphBudget){
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return 0;
  let moved = 0;
  const hasOccurrence = (state,idx)=>Boolean(state && (state.fills || [])
    .some(entry=>entry && entry.fill && entry.fill.i === idx));
  for(const c of candidates){
    const h = c && c.h;
    if(!h || h.breakable || c.pinned)continue;
    const target = Number(h.target);
    if(h.type !== 'task' && (!Number.isFinite(target) || target <= 1))continue;
    const days = typeof daysSince === 'function' ? daysSince(h.lastLog) : null;
    if(days !== null && days < 0)continue;
    const todayBase = dayStart(Date.now());
    // Only repair the first planned occurrence after the real last log. Once
    // an occurrence already exists on an earlier day, later rows represent a
    // new cadence cycle and must retain their virtual spacing.
    const placedState = dayStates.find(state=>hasOccurrence(state,c.i));
    if(!placedState)continue;
    const dueState = dayStates.find(state=>{
      if(!state || state.dayBase < todayBase || state.dayBase >= placedState.dayBase)return false;
      if(c.eligible && !c.eligible.has(state.dayBase))return false;
      return typeof mustPlaceOccurrenceByDay === 'function'
        && mustPlaceOccurrenceByDay(c,state.dayBase);
    });
    if(!dueState)continue;
    const laterPair = typeof plannerOrderConstraintsForDay === 'function'
      && plannerOrderConstraintsForDay(placedState.dayBase).some(edge=>edge && edge.persistent
        && edge.requiresPair && (edge.beforeHid === h.hid || edge.afterHid === h.hid));
    if(laterPair){
      if(typeof pullFastLinkedOccurrenceForward === 'function'
        && pullFastLinkedOccurrenceForward(c,dueState,placedState,candidates,dayStates,settings,graphBudget))moved += 1;
      continue;
    }

    const earlier = cloneFastGraphState(dueState);
    const fill = {h,i:c.i,priority:c.priority,scarcity:c.scarcity};
    const fit = tryPlaceOnDay(earlier,fill,{
      settings,allowNetwork:true,
      weights:typeof resolveAgendaScoreWeights === 'function'
        ? resolveAgendaScoreWeights(settings) : null
    });
    if(!fit)continue;
    commitPlacement(earlier,fill,fit);
    syncDayAgendaItemsFromFills(earlier);

    const laterKeep = (placedState.fills || [])
      .filter(entry=>entry && entry.fill && entry.fill.i !== c.i)
      .map(entry=>({...entry.fill}));
    const later = rebuildDayFromFills(placedState,laterKeep,candidates,{
      settings,allowNetwork:true
    });
    if(!later)continue;
    const proposed = dayStates.map(state=>state === dueState ? earlier : state === placedState ? later : state);
    if(!candidateWeekOccurrencesFit(c,proposed))continue;
    applyPlacementState(dueState,earlier);
    applyPlacementState(placedState,later);
    moved += 1;
  }
  return moved;
}

// Restore a missing neighbor by packing it with its anchor (and at most
// one direct partner). Only probe existing gaps. Never split a direct pair.
function auditLinkedBlock(state,fill,gaps,budget){
  const edges = plannerPersistentLinksForDay(state.dayBase);
  const hid = fill.h.hid;
  const needed = fillDurationMinutes(fill);
  if(!budget.left || !hid || !edges.length || needed > state.remaining)return null;
  const present = id=>state.fills.find(e=>e.fill.h.hid === id);
  const locked = f=>f.pinned || f.h.breakable || habitHasMultipleDailyOccurrences(f.h)
    || activeDoingNowHid() === f.h.hid || fillIsPlannedOnDay(f.h,state.dayBase,state.settings)
    || weatherLockedPlacement(f,state,state.settings);
  for(const edge of edges){
    if(edge.beforeHid !== hid && edge.afterHid !== hid)continue;
    const before = edge.beforeHid === hid;
    const anchor = present(before ? edge.afterHid : edge.beforeHid);
    if(!anchor || present(hid) || locked(fill) || locked(anchor.fill))continue;
    const id = anchor.fill.h.hid;
    const partner = edges.find(e=>e.adjacency === 'direct' && (before
      ? e.beforeHid === id && present(e.afterHid) : e.afterHid === id && present(e.beforeHid)));
    const rows = [anchor];
    if(partner)rows.push(present(before ? partner.afterHid : partner.beforeHid));
    const drop = new Set(rows.map(e=>e.fill.i));
    if(rows.some(e=>locked(e.fill) || e.fit.travelMin || e.fit.placeStart < state.startClock
      || state.fills.some(other=>other !== e && other.fill.i === e.fill.i)))continue;
    const block = [{fill},...rows];
    if(!before)block.reverse();
    const ids = new Set(block.map(e=>e.fill.h.hid));
    if(plannerOrderConstraintsForDay(state.dayBase).some(e=>(!e.persistent || e.temporaryUpgrade)
      && (ids.has(e.beforeHid) || ids.has(e.afterHid))))continue;
    const duration = needed + rows.reduce((sum,e)=>sum+e.fit.durMin,0);
    for(const gap of gaps){
      if(gap.end-gap.start < duration*60000)continue;
      if(!budget.left)return null;
      budget.left--;
      const trial = placementStateKeepingClocks(state,drop);
      let start = gap.start;
      const ok = block.every(entry=>{
        const f = {...entry.fill};
        const minutes = entry.fit?.durMin ?? needed;
        const end = start+minutes*60000;
        const fit = auditFillFitInGap(trial,f,{start,end},minutes);
        if(!fit || fit.placeStart !== start || fit.placeEnd !== end || fit.travelMin)return false;
        if(entry.fit && ((fit.locId || null) !== (entry.fit.locId || null)
          || (fit.scheduleOptionId || null) !== (entry.fit.scheduleOptionId || null)
          || weekPreferencePenalty(f.h,fit,state,state.registry)
            > weekPreferencePenalty(f.h,entry.fit,state,state.registry)))return false;
        fit.placeKey = entry.fit?.placeKey ?? f.i;
        commitPlacement(trial,f,fit);
        start = end;
        return true;
      });
      if(!ok || trial.usedMinutes !== state.usedMinutes+needed
        || keptPlacementClockSignature(trial,new Set([...drop,fill.i])) !== keptPlacementClockSignature(state,drop)
        || dayRouteCostSeconds(trial) > dayRouteCostSeconds(state)
        || dayWeatherPenaltySum(trial) > dayWeatherPenaltySum(state)
        || persistentLinkViolationsForState(trial).size)continue;
      syncDayAgendaItemsFromFills(trial);
      return {trial,block:block.map(e=>e.fill.i),start:gap.start};
    }
  }
  return null;
}

function recoverTodayLinkedBlock(candidates,states,settings){
  const state = states[0];
  if(!state)return;
  const edges = plannerPersistentLinksForDay(state.dayBase);
  if(!edges.length)return;
  const budget = {left:3};
  for(const c of candidates){
    if(!budget.left)break;
    if(!c.eligible.has(state.dayBase) || !edges.some(e=>e.beforeHid === c.h.hid || e.afterHid === c.h.hid)
      || state.fills.some(e=>e.fill.i === c.i)
      || !mustPlaceOccurrenceByDay(c,state.dayBase) || !candidateOccurrenceFitsOnDay(c,state,states)
      || states.some(s=>s.rows.some(r=>r.i === c.i && (r.kind === 'scheduled' || r.kind === 'fill')))
      || weatherShouldDeferCandidate(c,state,settings,states))continue;
    const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
    const repair = auditLinkedBlock(state,fill,remainingPlacementGaps(state),budget);
    if(!repair)continue;
    applyPlacementState(state,repair.trial);
    state.day.linkOmissions = (state.day.linkOmissions || []).filter(o=>o.subjectHid !== c.h.hid);
    annotateAgendaOccurrenceKeys(candidates,[state]);
    break;
  }
}

// Moving an overdue occurrence from tomorrow to today also advances its
// next deadline. Repair up to three occurrences together in existing gaps.
// No other row may change, and a failed later insertion rolls back the lot.
function recoverDueGapCycles(candidates,states,settings){
  if(states.length < 2)return;
  const today = states[0];
  const first = new Map();
  for(const state of states){
    for(const {fill} of state.fills)if(!first.has(fill.i))first.set(fill.i,state);
  }
  let probes = 3;
  for(const c of candidates){
    const {h,i} = c;
    const source = first.get(i);
    if(!source || source === today || c.pinned || h.breakable || h.type === 'task'
      || !(h.target > 1) || !c.eligible.has(today.dayBase) || !mustPlaceOccurrenceByDay(c,today.dayBase)
      || hasHabitScheduleOptions(h) || habitHasMultipleDailyOccurrences(h)
      || habitResolvedLocationIds(h,today.registry).length || activeDoingNowHid() === h.hid
      || weatherShouldDeferCandidate(c,today,settings,states))continue;
    const drafts = states.slice();
    const skip = new Set([i]);
    const locked = state=>fillIsPlannedOnDay(h,state.dayBase,settings)
      || weatherLockedPlacement(c,state,settings)
      || plannerOrderConstraintsForDay(state.dayBase).some(e=>e.beforeHid===h.hid || e.afterHid===h.hid);
    let from = source;
    let to = today;
    while(from && to && probes > 0){
      const old = from.fills.filter(e=>e.fill.i===i);
      const needed = clampDuration(h.durationMinutes);
      if(old.length!==1 || old[0].fit.durMin!==needed || old[0].fit.locId || old[0].fit.travelMin
        || to.remaining<needed || locked(from) || locked(to)
        || !candidateOccurrenceFitsOnDay(c,to,drafts))break;
      const fill = {h,i,priority:c.priority,scarcity:c.scarcity,
        occurrenceKey:`${h.hid || i}:${dateKey(to.dayBase)}:general`};
      let fit;
      for(const gap of remainingPlacementGaps(to)){
        if(gap.end-gap.start < needed*60000)continue;
        fit = auditFillFitInGap(to,fill,gap,needed);
        if(fit)break;
      }
      if(!fit || fit.travelMin || fit.locId)break;
      probes--;
      const dest = cloneFastGraphState(to);
      fit.placeKey = i;
      commitPlacement(dest,fill,fit);
      if(dest.usedMinutes !== to.usedMinutes+needed || dayRouteCostSeconds(dest)>dayRouteCostSeconds(to)
        || keptPlacementClockSignature(dest,skip)!==keptPlacementClockSignature(to,skip)
        || dayWeatherPenaltySum(dest,settings)>dayWeatherPenaltySum(to,settings)
        || [...persistentLinkViolationsForState(dest).keys()].some(key=>!persistentLinkViolationsForState(to).has(key)))break;
      // This row has no location or travel. Removing it leaves the route
      // unchanged, so do not rebuild the rest of the day.
      const rest = cloneFastGraphState(from);
      rest.fills = rest.fills.filter(entry=>entry.fill.i!==i);
      rest.rows = rest.rows.filter(row=>row.kind!=='fill' || row.i!==i);
      rest.placed.delete(old[0].fit.placeKey ?? i);
      rest.placed.delete(i);
      rest.usedMinutes -= needed;
      rest.remaining = Math.max(0,rest.totalMinutes-rest.usedMinutes);
      dest.day.agendaItems.push({...fill,locationId:null,scheduledDay:dateKey(to.dayBase)});
      rest.day.agendaItems = rest.day.agendaItems.filter(item=>item.i!==i);
      drafts[states.indexOf(from)] = rest;
      drafts[states.indexOf(to)] = dest;
      if(candidateWeekOccurrencesFit(c,drafts)){
        drafts.forEach((draft,d)=>{if(draft!==states[d])applyPlacementState(states[d],draft);});
        break;
      }
      // Only reopen the next occurrence when it now falls past its deadline.
      from = states.find(day=>day.dayBase>from.dayBase && day.fills.some(e=>e.fill.i===i)
        && !candidateOccurrenceFitsOnDay(c,day,drafts));
      if(!from)break;
      const prior = candidatePriorOccurrence(c,from.dayBase,drafts);
      const due = candidateOccurrenceDueDay(c,prior.reference,prior.offset);
      to = states.find(day=>day.dayBase>=due && day.dayBase<from.dayBase
        && c.eligible.has(day.dayBase) && drafts[states.indexOf(day)]===day
        && !day.fills.some(e=>e.fill.i===i));
    }
    if(!probes)return;
  }
}

// One flexible row can split a usable interval into two undersized gaps.
// The audit and final rescue use the same witness. Only commit a complete
// draft, with the original route, other clocks and all accepted work intact.
function auditSingleShift(state,fill,gaps,budget){
  const needed = fillDurationMinutes(fill);
  if(!budget.left || gaps.length < 2 || state.remaining < needed || fill.h.breakable
    || !isIndependentDailyOccurrence(fill) || fill.pinned
    || state.fills.some(entry=>entry.fill.i === fill.i))return null;
  const edges = plannerOrderConstraintsForDay(state.dayBase);
  const doing = activeDoingNowHid();
  const locked = item=>habitHasMultipleDailyOccurrences(item.h) || item.pinned || fillIsPlannedOnDay(item.h,state.dayBase,state.settings)
    || (item.h.hid && item.h.hid === doing)
    || edges.some(e=>e.beforeHid === item.h.hid || e.afterHid === item.h.hid)
    || (typeof weatherLockedPlacement === 'function' && weatherLockedPlacement(item,state,state.settings));
  if(locked(fill))return null;
  const windows = fillDayWindows(fill.h,state.dayBase,state.seedLocId);
  for(let j=1;j<gaps.length;j++){
    const left = gaps[j-1], right = gaps[j];
    if(left.end-left.start + right.end-right.start < needed*60000)continue;
    const row = state.fills.find(e=>e.fit.placeStart === left.end && e.fit.placeEnd === right.start);
    if(!row || row.fill.h.breakable || row.fit.travelMin || locked(row.fill)
      || state.fills.some(e=>e !== row && e.fill.i === row.fill.i))continue;
    const duration = row.fit.placeEnd-row.fit.placeStart;
    for(const start of [left.start,right.end-duration]){
      const gap = start === left.start ? {start:start+duration,end:right.end}
        : {start:left.start,end:start};
      if(windows && !windows.some(w=>Math.min(w.end,gap.end)-Math.max(w.start,gap.start) >= needed*60000))continue;
      if(!budget.left)return null;
      budget.left--;
      const drop = new Set([row.fill.i]);
      const trial = placementStateKeepingClocks(state,drop);
      const moved = {...row.fill};
      const fit = auditFillFitInGap(trial,moved,{start,end:start+duration},duration/60000);
      if(!fit || fit.placeStart !== start || fit.placeEnd !== start+duration
        || fit.locId !== row.fit.locId || fit.travelMin
        || (fit.scheduleOptionId || null) !== (row.fit.scheduleOptionId || null)
        || weekPreferencePenalty(moved.h,fit,state,state.registry)
          > weekPreferencePenalty(moved.h,row.fit,state,state.registry))continue;
      fit.placeKey = row.fit.placeKey;
      commitPlacement(trial,moved,fit);
      const extra = auditFillFitInGap(trial,fill,gap,needed);
      if(!extra || extra.travelMin)continue;
      extra.placeKey = fill.i;
      commitPlacement(trial,{...fill},extra);
      reconcileCommittedTravel(trial);
      if(trial.usedMinutes !== state.usedMinutes + needed
        || !trial.fills.some(e=>e.fit.placeStart === start && e.fill.i === moved.i)
        || !trial.fills.some(e=>e.fill.i === fill.i && e.fit.placeStart >= gap.start && e.fit.placeEnd <= gap.end)
        || keptPlacementClockSignature(trial,new Set([moved.i,fill.i])) !== keptPlacementClockSignature(state,drop)
        || dayRouteCostSeconds(trial) > dayRouteCostSeconds(state)
        || dayWeatherPenaltySum(trial) > dayWeatherPenaltySum(state)
        || persistentLinkViolationsForState(trial).size)continue;
      syncDayAgendaItemsFromFills(trial);
      return {trial,movedIndex:moved.i,start};
    }
  }
  return null;
}

// MUTATE: final hard-gap rescue for fixed daily/every-eligible-day rhythms.
// Uses the same exact-gap probe as the audit, with a private probe placeKey, so
// a stale/custom placement key cannot hide an otherwise feasible occurrence.
function rescueDailyGapFits(candidates,dayStates,settings){
  let gained = 0;
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return gained;
  const daily = candidates.filter(c=>{
    if(!c || !c.h || c.h.breakable || c.h.type === 'task')return false;
    const target = Number(c.h.target);
    return (Number.isFinite(target) && target <= 1)
      || (typeof rhythmFillsEveryEligibleDay === 'function'
        && rhythmFillsEveryEligibleDay(c.h));
  });
  for(const state of dayStates){
    if(!state)continue;
    const budget = {left:2};
    const missed = [];
    let gaps = null;
    for(const c of daily){
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(!candidateMatchesPinnedDay(c,state))continue;
      if((state.fills || []).some(entry=>entry && entry.fill && entry.fill.i === c.i))continue;
      const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
      const needed = todayCandidateLoadMinutes(c.h,state.dayBase);
      if(state.usedMinutes > 0 && state.remaining < needed)continue;
      if(!gaps)gaps = remainingPlacementGaps(state);
      for(const gap of gaps){
        if(gap.end-gap.start < needed*60000)continue;
        const fit = auditFillFitInGap(state,fill,gap,needed,false);
        if(!fit)continue;
        fit.placeKey = c.i;
        commitPlacement(state,fill,fit);
        state.day.agendaItems.push({
          h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,locationId:fit.locId
        });
        gaps = null;
        gained += 1;
        break;
      }
      if(gaps)missed.push(fill);
    }
    // Give every no-move insertion first claim on the free minutes.
    for(const fill of missed){
      if(!budget.left)break;
      if(!gaps)gaps = remainingPlacementGaps(state);
      const repair = auditSingleShift(state,fill,gaps,budget);
      if(repair){
        applyPlacementState(state,repair.trial);
        gaps = null;
        gained++;
      }
    }
  }
  return gained;
}

// MUTATE: final min-chunk-aware rescue for daily recurring breakables. The
// normal placement pass can be followed by route, hours, and order-link
// rebuilds that expose new usable gaps. It can also inherit a stale `placed`
// marker from an earlier partial attempt. Measure committed minutes directly
// and let the shared adaptive splitter reclaim every compatible chunk.
function rescueDailyBreakableGapFits(candidates,dayStates,settings){
  let gained = 0;
  if(!Array.isArray(candidates) || !Array.isArray(dayStates))return gained;
  const daily = candidates.filter(c=>{
    if(!c || !c.h || !c.h.breakable || c.h.type === 'task')return false;
    const target = Number(c.h.target);
    return (Number.isFinite(target) && target <= 1)
      || (typeof rhythmFillsEveryEligibleDay === 'function'
        && rhythmFillsEveryEligibleDay(c.h));
  });
  for(const state of dayStates){
    if(!state)continue;
    for(const c of daily){
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(!candidateMatchesPinnedDay(c,state))continue;
      const left = typeof breakableMinutesLeft === 'function'
        ? breakableMinutesLeft(c.h,c.i,state)
        : 0;
      if(left <= 0)continue;
      const before = state.fills.length;
      const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
      if(!placeBreakableSessions(state,fill,{
        settings,
        allowNetwork:true,
        weights:typeof resolveAgendaScoreWeights === 'function'
          ? resolveAgendaScoreWeights(settings) : null
      }))continue;
      const added = state.fills.slice(before).filter(entry=>
        entry && entry.fill && entry.fill.i === c.i
      );
      for(const entry of added){
        state.day.agendaItems.push({
          h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,
          locationId:entry.fit.locId,
          chunkMinutes:entry.fit.durMin,
          chunkIndex:entry.fill.chunkIndex != null ? entry.fill.chunkIndex : null
        });
        gained += 1;
      }
    }
  }
  return gained;
}

// PURE: soft tiebreak — lower travel seconds across fills is better.
function weekTravelSecondsFromStates(dayStates){
  if(!Array.isArray(dayStates))return 0;
  let total = 0;
  for(const state of dayStates){
    if(!state || !Array.isArray(state.rows))continue;
    for(const row of state.rows){
      if(row && row.kind === 'travel')total += Number(row.seconds) || 0;
    }
  }
  return total;
}

// PURE: rebuild a day state's fills from a keep-list (scheduled rows preserved).
// Used by week hours repair when peeling a movable to another day.
function rebuildDayFromFills(state,fillsToKeep,candidates,opts = {}){
  const clean = clonePlacementState(state);
  clean.day = {...state.day,agendaItems:[]};
  resetPlacementStateFills(clean);
  const scoreOpts = {
    settings:state.settings || opts.settings,
    weights:typeof resolveAgendaScoreWeights === 'function'
      ? resolveAgendaScoreWeights(state.settings || opts.settings) : null,
    allowNetwork:opts.allowNetwork !== false,
    spareWindows:typeof scarceWindowsToSpare === 'function'
      ? scarceWindowsToSpare(candidates || [],clean.dayBase,clean.seedLocId,clean.dayBase)
      : null
  };
  // A replay may redistribute a task's chunks, but it must not reset the
  // lifetime pool on each day. Rhythm budgets are deliberately per-day.
  const taskMinutes = new Map();
  for(const fill of fillsToKeep){
    if(!fill || !fill.h || !fill.h.breakable || fill.h.type !== 'task')continue;
    const original = placedBreakableMinutes(state,fill.i);
    const requested = fill.chunkMinutes != null ? fillDurationMinutes(fill) : original;
    taskMinutes.set(fill.i,(taskMinutes.get(fill.i) || 0) + requested);
  }
  const replayedBreakables = new Set();
  for(const sourceFill of fillsToKeep){
    const fill = sourceFill && {...sourceFill};
    if(!fill || !fill.h)continue;
    if(fill.h.breakable){
      // The splitter replays the item's entire daily/lifetime allocation,
      // not this one input chunk. A second chunk of the same rhythm would
      // find its budget already filled and falsely fail the whole rebuild.
      if(replayedBreakables.has(fill.i))continue;
      replayedBreakables.add(fill.i);
      let remainingMinutes;
      if(fill.h.type === 'task'){
        remainingMinutes = Math.min(taskMinutes.get(fill.i) || 0,
          placedBreakableMinutes(state,fill.i));
        if(remainingMinutes <= 0)continue;
      }
      if(!placeBreakableSessions(clean,fill,{...scoreOpts,remainingMinutes}))return null;
      continue;
    }
    const fit = tryPlaceOnDay(clean,fill,scoreOpts);
    if(!fit)return null;
    commitPlacement(clean,fill,fit);
  }
  syncDayAgendaItemsFromFills(clean);
  return clean;
}

function syncDayAgendaItemsFromFills(state){
  if(!state || !state.day)return;
  state.day.agendaItems = (state.fills || []).map(f=>({
    h:f.fill.h,i:f.fill.i,priority:f.fill.priority,scarcity:f.fill.scarcity,
    locationId:f.fit.locId,
    chunkMinutes:f.fill.chunkMinutes != null ? f.fill.chunkMinutes : null,
    chunkIndex:f.fill.chunkIndex != null ? f.fill.chunkIndex : null
  }));
}

function applyPlacementState(target,source){
  target.rows = source.rows;
  target.fills = source.fills;
  target.placed = source.placed;
  target.remaining = source.remaining;
  target.usedMinutes = source.usedMinutes;
  target.prevLocId = source.prevLocId;
  if(target.day && source.day)target.day.agendaItems = source.day.agendaItems;
  else syncDayAgendaItemsFromFills(target);
}

// PURE: compare the work retained by two day states. Route compaction is only
// allowed to change the order/times of already-accepted fills, never which
// candidate (or how many of its minutes) survived placement.
function dayFillMinuteSignature(state){
  const totals = new Map();
  for(const entry of (state && state.fills) || []){
    const fill = entry && entry.fill;
    const fit = entry && entry.fit;
    if(!fill || !fit)continue;
    const key = fill.i;
    totals.set(key,(totals.get(key) || 0) + Math.max(0,Number(fit.durMin) || 0));
  }
  return [...totals.entries()]
    .sort((a,b)=>String(a[0]).localeCompare(String(b[0])))
    .map(([key,minutes])=>`${key}:${minutes}`)
    .join('|');
}

function dayTravelSecondsFromState(state){
  return ((state && state.rows) || []).reduce(
    (sum,row)=>sum + (row && row.kind === 'travel' ? Number(row.seconds) || 0 : 0),0);
}

// Objective route cost of the rendered legs, including per-leg overhead.
// Raw drive seconds treat two short returns like one longer hop.
function dayRouteCostSeconds(state){
  return ((state && state.rows) || []).reduce((sum,row)=>{
    if(!row || row.kind !== 'travel')return sum;
    const drive = Math.max(0,Number(row.seconds) || 0);
    return sum + (typeof travelLegCostSeconds === 'function'
      ? travelLegCostSeconds(drive,row.from,row.to) : drive);
  },0);
}

function routeOrderKey(order){
  return (order || []).map(fill=>`${fill && fill.i}:${fill && fill.chunkIndex == null ? '' : fill.chunkIndex}`).join('|');
}

// Travel-cost ranking of replay orders for fills already on the day.
// Up to seven fills are ranked by every order (the route itself, not the
// first nearest neighbor). Larger days keep a beam of partial routes so one
// early hop cannot erase a cheaper continuation. Replay still goes through
// tryPlaceOnDay, so windows, capacity, and order links remain hard gates.
function routeCandidateOrders(state){
  const items = (state && state.fills ? state.fills : [])
    .map(entry=>entry && entry.fill)
    .filter(fill=>fill && fill.h);
  const chron = (state && state.fills ? state.fills : []).slice()
    .sort((a,b)=>(a.fit.placeStart - b.fit.placeStart) || ((a.fill.i || 0) - (b.fill.i || 0)))
    .map(entry=>entry.fill);
  if(items.length < 2)return [chron];
  const locIdFor = (fill,anchor)=>{
    if(fill.locationId)return fill.locationId;
    const ids = fill.h && typeof habitResolvedLocationIds === 'function'
      ? habitResolvedLocationIds(fill.h,state.registry)
      : (fill.h && fill.h.locationIds);
    if(Array.isArray(ids) && ids.length === 1)return ids[0];
    if(typeof pickHabitLocationId === 'function'){
      return pickHabitLocationId(fill.h,anchor,state.registry,state.mode,state.dayBase) || anchor;
    }
    return anchor;
  };
  // Each transition is immutable during this search. Hundreds of beam
  // branches can share it; resolving a venue/travel edge for every branch is
  // particularly expensive on old WebViews.
  const transitions = new Map();
  const step = (anchor,fill)=>{
    let byFill = transitions.get(anchor || '');
    if(!byFill){byFill = new Map();transitions.set(anchor || '',byFill);}
    if(byFill.has(fill))return byFill.get(fill);
    const locId = locIdFor(fill,anchor);
    let drive = 0;
    if(anchor && locId && anchor !== locId && typeof travelEdgeBetweenIds === 'function'){
      drive = Math.max(0,Number(travelEdgeBetweenIds(
        anchor,locId,state.registry,state.mode,{allowNetwork:false}
      ).seconds) || 0);
    }
    const cost = typeof travelLegCostSeconds === 'function'
      ? travelLegCostSeconds(drive,anchor,locId) : drive;
    const result = {anchor:locId || anchor,cost};
    byFill.set(fill,result);
    return result;
  };
  const ranked = [];
  const remember = (order,cost)=>{
    ranked.push({order,cost,key:routeOrderKey(order)});
  };
  if(items.length <= 7){
    const used = new Array(items.length).fill(false);
    const build = [];
    const walk = (anchor,cost)=>{
      if(build.length === items.length){
        remember(build.slice(),cost);
        return;
      }
      for(let i = 0;i < items.length;i += 1){
        if(used[i])continue;
        used[i] = true;
        build.push(items[i]);
        const moved = step(anchor,items[i]);
        walk(moved.anchor,cost + moved.cost);
        build.pop();
        used[i] = false;
      }
    };
    walk(state.seedLocId || null,0);
  }else{
    let frontier = [{idxs:[],key:'',anchor:state.seedLocId || null,path:0}];
    const width = 16;
    for(let depth = 0;depth < items.length;depth += 1){
      const next = [];
      for(const node of frontier){
        const used = new Set(node.idxs);
        for(let i = 0;i < items.length;i += 1){
          if(used.has(i))continue;
          const moved = step(node.anchor,items[i]);
          const path = node.path + moved.cost;
          let look = 0;
          let seenLook = false;
          for(let j = 0;j < items.length;j += 1){
            if(j === i || used.has(j))continue;
            const hop = step(moved.anchor,items[j]).cost;
            if(!seenLook || hop < look){
              look = hop;
              seenLook = true;
            }
          }
          next.push({
            idxs:node.idxs.concat(i),
            key:node.key ? node.key + ',' + i : String(i),
            anchor:moved.anchor,
            path,
            bound:path + look
          });
        }
      }
      next.sort((a,b)=>a.bound - b.bound || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      frontier = next.slice(0,width);
    }
    frontier.sort((a,b)=>a.path - b.path || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for(const node of frontier)remember(node.idxs.map(i=>items[i]),node.path);
  }
  ranked.sort((a,b)=>a.cost - b.cost || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const seen = new Set();
  const out = [];
  const take = order=>{
    if(!order || !order.length)return;
    const linked = typeof reorderAgendaItemsByOrderConstraints === 'function'
      ? reorderAgendaItemsByOrderConstraints(order,state.dayBase) : order;
    const key = routeOrderKey(linked);
    if(seen.has(key))return;
    seen.add(key);
    out.push(linked);
  };
  for(const row of ranked){
    take(row.order);
    if(out.length >= 6)break;
  }
  take(chron);
  take(routeCompactFillOrder(state));
  return out;
}

// PURE: nearest-neighbour replay order. One seed for routeCandidateOrders,
// not the order the day keeps.
function routeCompactFillOrder(state){
  const left = (state && state.fills ? state.fills : []).map(entry=>entry.fill);
  const out = [];
  let anchor = state && state.seedLocId || null;
  while(left.length){
    let bestIdx = 0;
    let bestSeconds = Infinity;
    for(let i = 0;i < left.length;i += 1){
      const fill = left[i];
      const locId = fill.locationId
        || pickHabitLocationId(fill.h,anchor,state.registry,state.mode,state.dayBase);
      const seconds = travelEdgeBetweenIds(
        anchor,locId,state.registry,state.mode,{allowNetwork:false}
      ).seconds || 0;
      if(seconds < bestSeconds){
        bestSeconds = seconds;
        bestIdx = i;
      }
    }
    const picked = left.splice(bestIdx,1)[0];
    out.push(picked);
    const locId = picked.locationId
      || pickHabitLocationId(picked.h,anchor,state.registry,state.mode,state.dayBase);
    if(locId)anchor = locId;
  }
  return reorderAgendaItemsByOrderConstraints(out,state.dayBase);
}

// Every feasible route must connect these mandatory venues and hard anchors.
// A minimum spanning tree using the cheaper directed leg is a lower bound on
// any visiting path, even with asymmetric travel and extra returns. Optional
// venues are omitted rather than mistaking a current choice for a promise.
function mandatoryRouteCostLowerBound(state){
  const ids = new Set();
  if(state.seedLocId)ids.add(state.seedLocId);
  for(const row of state.rows || [])if(row.kind === 'scheduled' && row.end>state.startClock && row.locationId)ids.add(row.locationId);
  for(const block of agendaBlockedIntervals(dateKey(state.dayBase),state.settings,state.dayBase,dayEndOf(state.dayBase))){
    if(block.end>state.startClock && block.locationId)ids.add(block.locationId);
  }
  for(const entry of state.fills || []){
    const fill=entry.fill,h=fill.h;
    if(fill.locationId){ids.add(fill.locationId);continue;}
    const venues=habitLocationIdsForDay(h,state.dayBase,state.registry).filter(id=>{
      const loc=state.registryById ? state.registryById.get(id) : state.registry.find(loc=>loc.id===id);
      return loc && resolveLocationWindow(loc,state.weekday);
    });
    const anywhere=hasHabitScheduleOptions(h)
      ? habitHasAnywhereForDay(h,state.dayBase,state.registry) : h.anywhereAllowed;
    if(!anywhere && venues.length===1)ids.add(venues[0]);
  }
  const places=[...ids];
  if(places.length<2)return 0;
  const reached=new Set([places[0]]);
  let cost=0;
  const leg=(a,b)=>{
    const seconds=Math.max(0,Number(travelEdgeBetweenIds(a,b,state.registry,state.mode,{allowNetwork:false}).seconds) || 0);
    return typeof travelLegCostSeconds==='function' ? travelLegCostSeconds(seconds,a,b) : seconds;
  };
  while(reached.size<places.length){
    let best=Infinity,next=null;
    for(const a of reached)for(const b of places){
      if(reached.has(b))continue;
      const weight=Math.min(leg(a,b),leg(b,a));
      if(weight<best){best=weight;next=b;}
    }
    if(next==null || !Number.isFinite(best))return 0;
    cost+=best;reached.add(next);
  }
  return cost;
}

// MUTATE: after a planner has chosen which work belongs on a day, search replay
// orders by full route cost and keep a strictly cheaper chain. The first
// insertion order and a single nearest-neighbor walk are only seeds. A replay
// is adopted only when it preserves the exact per-candidate minutes, does not
// worsen weather, and lowers the objective route cost.
function compactFastTravelRoutes(dayStates,candidates,settings,opts = {}){
  let improved = 0;
  for(const state of dayStates || []){
    if(!state || !Array.isArray(state.fills) || state.fills.length < 2)continue;
    if(opts.onlySplitTasks){
      const taskCounts = new Map();
      for(const row of state.rows || []){
        if(row.breakableStart && row.h?.type === 'task'){
          taskCounts.set(row.i,(taskCounts.get(row.i) || 0) + 1);
        }
      }
      for(const {fill} of state.fills){
        if(fill.h.breakable && fill.h.type === 'task'){
          taskCounts.set(fill.i,(taskCounts.get(fill.i) || 0) + 1);
        }
      }
      if(![...taskCounts.values()].some(count=>count > 1))continue;
    }
    // Replaying one seed per item cannot preserve separate same-day occurrences.
    const fixedCounts = new Map();
    for(const {fill} of state.fills){
      if(!fill.h.breakable)fixedCounts.set(fill.i,(fixedCounts.get(fill.i) || 0) + 1);
    }
    if([...fixedCounts.values()].some(count=>count > 1))continue;
    const doing = doingNowForDay(state);
    const locked = state.fills.filter(entry=>(doing && doing.hid === entry.fill.h.hid)
      || (typeof weatherLockedPlacement === 'function'
        && weatherLockedPlacement(entry.fill,state,settings || state.settings)));
    const beforeSignature = dayFillMinuteSignature(state);
    const beforeCost = dayRouteCostSeconds(state);
    if(beforeCost <= 0)continue;
    if(beforeCost <= mandatoryRouteCostLowerBound(state)+1e-6)continue;
    const weatherSum = day=>typeof weatherPenaltyForFit !== 'function' ? 0
      : (day.fills || []).reduce((sum,entry)=>sum
        + weatherPenaltyForFit(entry.fill,entry.fit,day,settings || day.settings),0);
    const beforeWeather = weatherSum(state);
    let best = null;
    let bestCost = beforeCost;
    for(const order of routeCandidateOrders(state)){
      const isolated = {
        ...state,
        day:{...state.day,agendaItems:(state.day.agendaItems || []).slice()}
      };
      const rebuilt = rebuildDayFromFills(
        isolated,order,candidates,{settings,allowNetwork:false}
      );
      if(!rebuilt)continue;
      if(dayFillMinuteSignature(rebuilt) !== beforeSignature)continue;
      if(locked.some(entry=>!rebuilt.fills.some(other=>other.fill.i === entry.fill.i
        && other.fit.placeStart === entry.fit.placeStart
        && other.fit.placeEnd === entry.fit.placeEnd
        && other.fit.locId === entry.fit.locId)))continue;
      if(persistentLinkViolationsForState(rebuilt).size)continue;
      const cost = dayRouteCostSeconds(rebuilt);
      if(cost >= bestCost - 1e-6)continue;
      if(weatherSum(rebuilt) > beforeWeather + 1e-6)continue;
      best = rebuilt;
      bestCost = cost;
    }
    if(!best)continue;
    applyPlacementState(state,best);
    improved += 1;
  }
  return improved;
}

function addScheduleLinkOmission(day,subjectHid,reason){
  if(!day || !subjectHid || !reason)return;
  if(!Array.isArray(day.linkOmissions))day.linkOmissions = [];
  if(day.linkOmissions.some(item=>item.subjectHid === subjectHid && item.reason === reason))return;
  day.linkOmissions.push({subjectHid,reason});
}

// Soft preference: prefer days that share a same-day OR partner (either my
// linked anchors, or subjects that same-day-link to me). Scarce partners
// (few eligible days, e.g. Friday-only Juma) get a stronger pull so a flexible
// Shower chooses Friday over an earlier empty flex day.
function scheduleLinkDayBonus(h,dayBase,candidates){
  if(!h || dayBase == null)return 0;
  const byHid = Array.isArray(candidates)
    ? new Map(candidates.filter(c=>c && c.h && c.h.hid).map(c=>[c.h.hid,c]))
    : null;
  let best = 0;
  const bump = (partner,base)=>{
    if(!partner)return;
    const scarce = partner.eligible && partner.eligible.size > 0 && partner.eligible.size <= 2;
    best = Math.max(best, scarce ? base + 220 : base);
  };
  const sameDayLinks = typeof sameDayScheduleLinks === 'function'
    ? sameDayScheduleLinks(h)
    : normalizeScheduleLinks(h.scheduleLinks,h.hid).filter(l=>l && l.requireSameDay);
  for(const link of sameDayLinks){
    if(typeof scheduleAnchorCommitForDay === 'function' && scheduleAnchorCommitForDay(link.anchorHid,dayBase)){
      best = Math.max(best,400);
      continue;
    }
    const anchor = byHid && byHid.get(link.anchorHid);
    if(anchor && anchor.eligible && anchor.eligible.has(dayBase)){
      bump(anchor,180);
    }
  }
  for(const {candidate,link} of sameDaySubjectsForAnchor(h.hid,candidates)){
    if(!candidate.eligible || !candidate.eligible.has(dayBase))continue;
    // Direction from the subject's link: if they are "after" me, I am before them.
    const base = link && link.direction === 'after' ? 280 : 240;
    bump(candidate,base);
  }
  return best;
}

function persistentLinkViolationsForState(state){
  const violations = new Map();
  if(!state)return violations;
  const edges = plannerPersistentLinksForDay(state.dayBase);
  const fixedStarts = (state.rows || []).filter(row=>row.breakableStart).map(row=>({
    fill:{h:row.h,i:row.i},fit:{placeStart:row.start,placeEnd:row.end}
  }));
  const chron = [...(state.fills || []),...fixedStarts].sort((a,b)=>a.fit.placeStart - b.fit.placeStart);
  const bounds = new Map();
  const chunksByHid = new Map();
  for(const entry of chron){
    const hid = entry && entry.fill && entry.fill.h && entry.fill.h.hid;
    if(!hid || !entry.fit)continue;
    const prev = bounds.get(hid);
    bounds.set(hid,{
      start:prev ? Math.min(prev.start,entry.fit.placeStart) : entry.fit.placeStart,
      end:prev ? Math.max(prev.end,entry.fit.placeEnd) : entry.fit.placeEnd
    });
    if(!chunksByHid.has(hid))chunksByHid.set(hid,[]);
    chunksByHid.get(hid).push(entry);
  }
  const resolveAnchor = (anchorHid)=>
    bounds.get(anchorHid) || scheduleAnchorCommitForDay(anchorHid,state.dayBase);

  // An anchor that is already logged for this day settles the link: the
  // same-day requirement is met, and no ordering rule can be repaired by
  // moving work into the past. Treating it as a live constraint dropped the
  // rest of a chain the moment its first step was ticked off. The exception
  // is "right before a finished anchor" — that pairing genuinely expired, so
  // the subject is still reported as omitted.
  const anchorAlreadyDone = (edge)=>{
    if(!edge || !edge.anchorHid)return false;
    if(edge.adjacency === 'direct' && edge.direction === 'before')return false;
    if(bounds.has(edge.anchorHid))return false;
    const commit = scheduleAnchorCommitForDay(edge.anchorHid,state.dayBase);
    return Boolean(commit && commit.kind === 'completed');
  };

  // Direct adjacency: use the latest before-chunk that ends at/before the
  // after start (so a morning keepup shower does not "span" through Work to
  // afternoon Juma). Empty multi-hour gaps also fail — right-after means the
  // next feasible slot, not same calendar day with idle hours between.
  const DIRECT_EMPTY_GAP_MAX_MIN = 90;
  const directAdjacencyOk = (beforeHid,afterHid,afterStart)=>{
    const chunks = (chunksByHid.get(beforeHid) || [])
      .filter(entry=>entry.fit.placeEnd <= afterStart + 60000)
      .sort((a,b)=>b.fit.placeEnd - a.fit.placeEnd);
    if(!chunks.length){
      const committed = scheduleAnchorCommitForDay(beforeHid,state.dayBase);
      if(!committed || committed.end > afterStart + 60000)return false;
      const gapMin = Math.max(0,(afterStart - committed.end) / 60000);
      return gapMin <= DIRECT_EMPTY_GAP_MAX_MIN;
    }
    const predEnd = chunks[0].fit.placeEnd;
    const interloper = chron.some(entry=>{
      const hid = entry && entry.fill && entry.fill.h && entry.fill.h.hid;
      if(!hid || hid === beforeHid || hid === afterHid || !entry.fit)return false;
      return entry.fit.placeStart + 60000 >= predEnd && entry.fit.placeEnd <= afterStart + 60000;
    });
    if(interloper)return false;
    const gapMin = Math.max(0,(afterStart - predEnd) / 60000);
    return gapMin <= DIRECT_EMPTY_GAP_MAX_MIN;
  };

  // Must-do (requiresPair) edges: when a partner is present the subject must
  // also be placed and satisfy order (+ direct when required). OR'd across
  // partners — subject alone on a day with no partner is fine.
  const sameDayBySubject = new Map();
  for(const edge of edges){
    if(!edge.requiresPair || !edge.subjectHid)continue;
    if(!sameDayBySubject.has(edge.subjectHid))sameDayBySubject.set(edge.subjectHid,[]);
    sameDayBySubject.get(edge.subjectHid).push(edge);
  }
  for(const [subjectHid,subjectEdges] of sameDayBySubject){
    const subject = bounds.get(subjectHid);
    const present = subjectEdges.filter(edge=>resolveAnchor(edge.anchorHid));
    if(!present.length)continue;
    if(!subject){
      violations.set(subjectHid,'must do on days with its linked habit');
      continue;
    }
    // OR: satisfied if any present partner meets order (+ direct when required).
    let anyOk = false;
    let bestReason = null;
    for(const edge of present){
      if(anchorAlreadyDone(edge)){ anyOk = true; break; }
      const anchor = resolveAnchor(edge.anchorHid);
      const beforeHid = edge.direction === 'before' ? edge.subjectHid : edge.anchorHid;
      const afterHid = edge.direction === 'before' ? edge.anchorHid : edge.subjectHid;
      const before = edge.direction === 'before' ? subject : anchor;
      const after = edge.direction === 'before' ? anchor : subject;
      if(before.end > after.start + 60000){
        bestReason = bestReason || `cannot be ${edge.direction} its anchor`;
        continue;
      }
      if(edge.adjacency === 'direct'){
        if(directAdjacencyOk(beforeHid,afterHid,after.start)){ anyOk = true; break; }
        bestReason = `no right-${edge.direction} slot is available`;
        continue;
      }
      anyOk = true;
      break;
    }
    if(!anyOk && bestReason)violations.set(subjectHid,bestReason);
  }

  // Order-only edges are OR'd per subject when both sides are placed: satisfied
  // if any present partner meets order (+ direct). AND would make multi-parent
  // right-after (shower after exercise OR haircut) impossible on shared days.
  const orderOnlyBySubject = new Map();
  for(const edge of edges){
    if(edge.requiresPair || !edge.subjectHid)continue;
    if(!orderOnlyBySubject.has(edge.subjectHid))orderOnlyBySubject.set(edge.subjectHid,[]);
    orderOnlyBySubject.get(edge.subjectHid).push(edge);
  }
  for(const [subjectHid,subjectEdges] of orderOnlyBySubject){
    const subject = bounds.get(subjectHid);
    if(!subject)continue;
    const present = subjectEdges.filter(edge=>resolveAnchor(edge.anchorHid));
    if(!present.length)continue;
    let anyOk = false;
    let bestReason = null;
    for(const edge of present){
      if(anchorAlreadyDone(edge)){ anyOk = true; break; }
      const anchor = resolveAnchor(edge.anchorHid);
      const beforeHid = edge.direction === 'before' ? edge.subjectHid : edge.anchorHid;
      const afterHid = edge.direction === 'before' ? edge.anchorHid : edge.subjectHid;
      const before = edge.direction === 'before' ? subject : anchor;
      const after = edge.direction === 'before' ? anchor : subject;
      if(before.end > after.start + 60000){
        bestReason = bestReason || `cannot be ${edge.direction} its anchor`;
        continue;
      }
      if(edge.adjacency === 'direct'){
        if(directAdjacencyOk(beforeHid,afterHid,after.start)){ anyOk = true; break; }
        bestReason = `no right-${edge.direction} slot is available`;
        continue;
      }
      anyOk = true;
      break;
    }
    if(!anyOk && bestReason)violations.set(subjectHid,bestReason);
  }
  return violations;
}

// Try moving a flexible keepup/task predecessor to abut its direct successor
// (Shower just before Juma) before dropping either side.
function tryRelocateDirectBeforeAnchor(state,edge,candidates,settings,dayStates = [state]){
  if(!state || !edge || edge.adjacency !== 'direct')return false;
  const beforeHid = edge.beforeHid;
  const afterHid = edge.afterHid;
  if(!beforeHid || !afterHid)return false;
  if(!(state.fills || []).some(entry=>entry && entry.fill && entry.fill.h && entry.fill.h.hid === afterHid)){
    return false;
  }
  const beforeCand = (candidates || []).find(c=>c && c.h && c.h.hid === beforeHid);
  if(!beforeCand || !beforeCand.h)return false;
  if(!candidateOccurrenceFitsOnDay(beforeCand,state,dayStates))return false;
  if(beforeCand.h.type !== 'keepup' && beforeCand.h.type !== 'task')return false;

  // Reuse committed fits for fixed items — a full re-place often fails when
  // Lunch/Work/prayer order is fragile, which left morning Shower + Juma intact.
  const fixedEntries = (state.fills || [])
    .filter(entry=>{
      const h = entry && entry.fill && entry.fill.h;
      return h && h.hid !== beforeHid && !h.breakable && entry.fit;
    })
    .slice()
    .sort((a,b)=>a.fit.placeStart - b.fit.placeStart);
  const breakableByIndex = new Map();
  for(const entry of state.fills || []){
    const h = entry && entry.fill && entry.fill.h;
    if(!h || !h.breakable || h.hid === beforeHid)continue;
    if(!breakableByIndex.has(entry.fill.i))breakableByIndex.set(entry.fill.i,entry.fill);
  }
  const scoreOpts = {
    settings,
    allowNetwork:false,
    weights:typeof resolveAgendaScoreWeights === 'function'
      ? resolveAgendaScoreWeights(settings) : null
  };
  const trial = clonePlacementState(state);
  resetPlacementStateFills(trial);
  for(const entry of fixedEntries){
    commitPlacement(trial,entry.fill,entry.fit);
  }
  const fill = {
    h:beforeCand.h,i:beforeCand.i,
    priority:beforeCand.priority,scarcity:beforeCand.scarcity
  };
  const fit = tryPlaceOnDay(trial,fill,scoreOpts);
  if(!fit)return false;
  commitPlacement(trial,fill,fit);
  for(const bFill of breakableByIndex.values()){
    if(!bFill || !bFill.h)continue;
    if(typeof placeBreakableSessions === 'function'){
      placeBreakableSessions(trial,bFill,scoreOpts);
    }else{
      const bFit = tryPlaceOnDay(trial,bFill,scoreOpts);
      if(bFit)commitPlacement(trial,bFill,bFit);
    }
  }
  syncDayAgendaItemsFromFills(trial);
  const stillBad = persistentLinkViolationsForState(trial);
  if(edge.subjectHid && stillBad.has(edge.subjectHid))return false;
  if(!candidateWeekOccurrencesFit(beforeCand,dayStates.map(day=>day === state ? trial : day)))return false;
  applyPlacementState(state,trial);
  syncDayAgendaItemsFromFills(state);
  return true;
}

function candidatePriorOccurrence(c,dayBase,dayStates){
  let reference = c.h.lastLog, offset = 0;
  for(const prior of dayStates || []){
    if(prior.dayBase >= dayBase)continue;
    const present = prior.fills.some(entry=>entry.fill.i === c.i)
      || prior.rows.some(row=>row.kind === 'scheduled' && row.i === c.i);
    if(present && (reference == null || prior.dayBase > dayStart(reference))){
      reference = prior.dayBase;offset += 1;
    }
  }
  return {reference,offset};
}

// Repair passes use the latest real or planned occurrence to enforce cadence.
function candidateOccurrenceFitsOnDay(c,state,dayStates){
  if(!c || !state || !isDateEligibleForHabit(c.h,state.dayBase))return false;
  if(c.eligible && !c.eligible.has(state.dayBase))return false;
  const h = c.h;
  if(h.type === 'task')return candidateOccurrenceAllowsDay(c,state.dayBase);
  const {reference,offset} = candidatePriorOccurrence(c,state.dayBase,dayStates);
  if(!candidateOccurrenceAllowsDay(c,state.dayBase,offset ? reference : undefined,offset))return false;
  if(reference == null || habitPlanByDate(h) != null || fillIsPlannedOnDay(h,state.dayBase,state.settings))return true;
  if(rhythmEligibleOnDay(h,reference,state.dayBase,state.weekday,offset))return true;
  if(h.breakable && dayStart(reference) === state.dayBase && !completedOnDay(h,state.dayBase))return true;
  if(!rhythmFlexAllowsDay(h,reference,state.dayBase,offset))return false;
  // Initial eligibility already carries any link/cluster pull permission.
  if(offset === 0 && c.eligible && c.eligible.has(state.dayBase))return true;
  if(h.type !== 'keepup')return false;
  const linked = sameDayScheduleLinks(h).some(link=>
    state.fills.some(entry=>entry.fill.h.hid === link.anchorHid)
      || scheduleAnchorCommitForDay(link.anchorHid,state.dayBase));
  if(linked)return true;
  const myLocs = typeof habitResolvedLocationIds === 'function'
    ? habitResolvedLocationIds(h,state.registry)
    : normalizeLocationIds(h.locationIds,state.registry);
  return state.fills.some(entry=>entry.fill.i !== c.i
    && clusterFlexPairSavesTravel(myLocs,
      typeof habitResolvedLocationIds === 'function' ? habitResolvedLocationIds(entry.fill.h,state.registry) : normalizeLocationIds(entry.fill.h.locationIds,state.registry),
      state.seedLocId,state.registry,state.mode));
}

function candidateWeekOccurrencesFit(c,dayStates){
  return dayStates.every(state=>!state.fills.some(entry=>entry.fill.i === c.i)
    || candidateOccurrenceFitsOnDay(c,state,dayStates));
}

// A later occurrence that already misses its rhythm is no reason to refuse
// one today. Only reject the addition when it breaks a day that was fine.
function addedOccurrenceKeepsWeek(c,state,trial,dayStates){
  const proposed = dayStates.map(day=>day === state ? trial : day);
  return proposed.every((day,index)=>!day.fills.some(entry=>entry.fill.i === c.i)
    || candidateOccurrenceFitsOnDay(c,day,proposed)
    || (day !== trial && !candidateOccurrenceFitsOnDay(c,dayStates[index],dayStates)));
}

// A later OR partner may have claimed the same cadence cycle. Prefer the
// first eligible partner only if completing it closes the later early window.
// Keep distinct cycles, direct pairs, clock locks and all other rows intact.
function recoverEarlierLinkedCycle(c,state,trial,dayStates,settings){
  const h = c.h;
  if(h.type !== 'keepup' || h.breakable || c.pinned || isIndependentDailyOccurrence(c)
    || habitHasMultipleDailyOccurrences(h) || sameDayScheduleLinks(h).length < 2
    || activeDoingNowHid() === h.hid || persistentLinkViolationsForState(trial).has(h.hid))return false;
  const later = dayStates.find(day=>day.dayBase > state.dayBase
    && day.fills.some(entry=>entry.fill.i === c.i));
  if(!later || later.fills.filter(entry=>entry.fill.i === c.i).length !== 1)return false;
  const drop = new Set([c.i]);
  for(const day of [state,later]){
    if(fillIsPlannedOnDay(h,day.dayBase,settings) || weatherLockedPlacement(c,day,settings)
      || plannerOrderConstraintsForDay(day.dayBase).some(edge=>
        (edge.beforeHid === h.hid || edge.afterHid === h.hid)
        && (edge.adjacency === 'direct' || edge.subjectHid !== h.hid)))return false;
  }
  const prior = candidatePriorOccurrence(c,state.dayBase,dayStates);
  if(!rhythmFlexAllowsDay(h,prior.reference,state.dayBase,prior.offset)
    || rhythmFlexAllowsDay(h,state.dayBase,later.dayBase,prior.offset+1))return false;
  const rest = placementStateKeepingClocks(later,drop);
  const proposed = dayStates.map(day=>day === state ? trial : day === later ? rest : day);
  if(!candidateWeekOccurrencesFit(c,proposed)
    || trial.usedMinutes > trial.totalMinutes || rest.usedMinutes > rest.totalMinutes
    || !trial.fills.some(entry=>entry.fill.i === c.i)
    || keptPlacementClockSignature(trial,drop) !== keptPlacementClockSignature(state,drop)
    || keptPlacementClockSignature(rest,drop) !== keptPlacementClockSignature(later,drop)
    || dayRouteCostSeconds(trial)+dayRouteCostSeconds(rest) > dayRouteCostSeconds(state)+dayRouteCostSeconds(later)
    || dayWeatherPenaltySum(trial)+dayWeatherPenaltySum(rest) > dayWeatherPenaltySum(state)+dayWeatherPenaltySum(later))return false;
  syncDayAgendaItemsFromFills(rest);
  applyPlacementState(later,rest);
  return true;
}

// The linked partner may have neighbours packed against it. Put the missing
// item beside that partner, anything that merely follows the item behind it,
// and move later fixed-length work along. Earlier rows and breakable sessions
// keep their clocks, and all accepted work must survive.
function slotBesideLinkedPartner(state,fill,settings){
  const hid = fill.h.hid;
  const edges = plannerOrderConstraintsForDay(state.dayBase);
  const followers = new Set(edges.filter(e=>e.beforeHid === hid && !e.requiresPair).map(e=>e.afterHid));
  const chron = state.fills.slice().sort((a,b)=>a.fit.placeStart - b.fit.placeStart);
  const isLocked = ({fill:f})=>activeDoingNowHid() === f.h.hid
    || habitHasMultipleDailyOccurrences(f.h) || weatherLockedPlacement(f,state,settings);
  const before = persistentLinkViolationsForState(state);
  for(const edge of edges){
    if(edge.subjectHid !== hid || !edge.requiresPair)continue;
    const anchor = chron.find(entry=>entry.fill.h.hid === edge.anchorHid);
    if(!anchor)continue;
    const moving = chron.filter(entry=>!entry.fill.h.breakable && (followers.has(entry.fill.h.hid)
      || entry.fit.placeStart > anchor.fit.placeStart || (entry === anchor && edge.direction === 'before')));
    if(moving.some(isLocked))continue;
    const trailing = moving.filter(entry=>followers.has(entry.fill.h.hid));
    const trial = placementStateKeepingClocks(state,new Set(moving.map(entry=>entry.fill.i)));
    const placed = [fill,...[...trailing,...moving.filter(entry=>!trailing.includes(entry))]
      .map(entry=>({...entry.fill}))].every(next=>{
      const fit = tryPlaceOnDay(trial,next,{settings,allowNetwork:false});
      if(fit)commitPlacement(trial,next,fit);
      return Boolean(fit);
    });
    if(!placed || trial.usedMinutes > trial.totalMinutes
      || dayFillMinuteSignature({fills:trial.fills.filter(entry=>entry.fill.i !== fill.i)})
        !== dayFillMinuteSignature(state)
      || dayWeatherPenaltySum(trial,settings) > dayWeatherPenaltySum(state,settings)
      || [...persistentLinkViolationsForState(trial).keys()].some(key=>key === hid || !before.has(key)))continue;
    syncDayAgendaItemsFromFills(trial);
    return trial;
  }
  return null;
}

// Final invariant pass shared by Fast and GLPK. Repair/rescue stages are free
// to move unrelated work, but may never leave a visibly linked subject in a
// violating position.
function enforcePersistentLinkInvariants(dayStates,candidates,settings){
  if(!Array.isArray(dayStates))return;
  const byHid = new Map((candidates || []).filter(c=>c && c.h && c.h.hid).map(c=>[c.h.hid,c]));
  for(const state of dayStates){
    let guard = 0;
    while(guard++ < 8){
      const violations = persistentLinkViolationsForState(state);
      if(!violations.size)break;
      // Prefer relocating flexible direct predecessors over dropping Juma.
      let relocated = false;
      const edges = plannerPersistentLinksForDay(state.dayBase);
      for(const edge of edges){
        if(!edge || edge.adjacency !== 'direct')continue;
        const subjectHit = edge.subjectHid && violations.has(edge.subjectHid);
        if(!subjectHit)continue;
        if(tryRelocateDirectBeforeAnchor(state,edge,candidates,settings,dayStates)){
          relocated = true;
          break;
        }
      }
      if(relocated)continue;

      // Must-do: partner present but subject missing — try to place the subject
      // once. If it cannot fit, record an omission and stop (do not loop).
      let placedMissing = false;
      for(const [hid,reason] of violations){
        const alreadyPlaced = (state.rows || []).some(row=>row.breakableStart && row.h?.hid===hid)
          || (state.fills || []).some(entry=>
          entry && entry.fill && entry.fill.h && entry.fill.h.hid === hid
        );
        if(alreadyPlaced)continue;
        if(!/must do on days/.test(reason || ''))continue;
        addScheduleLinkOmission(state.day,hid,reason);
        const cand = byHid.get(hid);
        if(!cand || state.placed.has(cand.i))continue;
        if(!candidateOccurrenceFitsOnDay(cand,state,dayStates))continue;
        const fill = {
          h:cand.h,i:cand.i,
          priority:cand.priority,scarcity:cand.scarcity
        };
        const scoreOpts = {settings,allowNetwork:false,candidates};
        const placeMissing = ()=>{
          const fit = tryPlaceOnDay(state,fill,scoreOpts);
          if(!fit)return slotBesideLinkedPartner(state,fill,settings);
          const trial = cloneFastGraphState(state);
          commitPlacement(trial,fill,fit);
          return trial;
        };
        let trial = placeMissing();
        if(!trial && switchEitherOrScheduleLink(hid,state.dayBase)){
          trial = placeMissing();
          if(!trial)switchEitherOrScheduleLink(hid,state.dayBase);
        }
        if(trial){
          if(!addedOccurrenceKeepsWeek(cand,state,trial,dayStates)
            && !recoverEarlierLinkedCycle(cand,state,trial,dayStates,settings))continue;
          applyPlacementState(state,trial);
          syncDayAgendaItemsFromFills(state);
          state.day.linkOmissions = (state.day.linkOmissions || []).filter(item=>item.subjectHid !== hid);
          placedMissing = true;
        }
      }
      if(placedMissing)continue;

      // Drop placed habits that still violate (bad order / adjacency).
      const placedViolations = [...violations].filter(([hid])=>
        (state.fills || []).some(entry=>
          entry && entry.fill && entry.fill.h && entry.fill.h.hid === hid
        )
      );
      if(!placedViolations.length)break;
      for(const [hid,reason] of placedViolations)addScheduleLinkOmission(state.day,hid,reason);
      const drop = new Set(placedViolations.map(([hid])=>hid));
      const keep = (state.fills || [])
        .filter(entry=>!drop.has(entry && entry.fill && entry.fill.h && entry.fill.h.hid))
        .map(entry=>entry.fill);
      const rebuilt = rebuildDayFromFills(state,keep,candidates,{settings,allowNetwork:false});
      if(!rebuilt)break;
      applyPlacementState(state,rebuilt);
    }

    // Must-do subject alone while a same-day partner was attempted today but
    // failed to place (e.g. Haircut no longer fits): drop the subject. Solo is
    // only allowed when no linked partner was on this day's candidate set.
    dropSubjectsWithFailedSameDayPartners(state,candidates,byHid,settings);
  }
}

/** PURE/HYBRID: drop must-do subjects left alone after a failed partner attempt. */
function dropSubjectsWithFailedSameDayPartners(state,candidates,byHid,settings){
  if(!state || !byHid || !byHid.size)return;
  const placedHids = new Set();
  for(const entry of state.fills || []){
    const hid = entry && entry.fill && entry.fill.h && entry.fill.h.hid;
    if(hid)placedHids.add(hid);
  }
  const partnerPlaced = (anchorHid)=>
    placedHids.has(anchorHid)
    || (typeof scheduleAnchorCommitForDay === 'function'
      && Boolean(scheduleAnchorCommitForDay(anchorHid,state.dayBase)));
  const partnerAttemptedToday = (anchorHid)=>{
    if(partnerPlaced(anchorHid))return false;
    const partner = byHid.get(anchorHid);
    if(!partner)return false;
    if(partner.eligible)return partner.eligible.has(state.dayBase);
    // Single-day pass: candidates are today's attempted fills.
    return true;
  };
  const drop = new Set();
  for(const cand of candidates || []){
    const h = cand && cand.h;
    if(!h || !h.hid || !state.placed.has(cand.i))continue;
    const links = typeof sameDayScheduleLinks === 'function'
      ? sameDayScheduleLinks(h)
      : (typeof normalizeScheduleLinks === 'function'
        ? normalizeScheduleLinks(h.scheduleLinks,h.hid).filter(l=>l && l.requireSameDay)
        : []);
    if(!links.length)continue;
    if(links.some(link=>partnerPlaced(link.anchorHid)))continue;
    if(!links.some(link=>partnerAttemptedToday(link.anchorHid)))continue;
    drop.add(h.hid);
    addScheduleLinkOmission(state.day,h.hid,'linked partner could not fit today');
  }
  if(!drop.size)return;
  const keep = (state.fills || [])
    .filter(entry=>!drop.has(entry && entry.fill && entry.fill.h && entry.fill.h.hid))
    .map(entry=>entry.fill);
  const rebuilt = rebuildDayFromFills(state,keep,candidates,{settings,allowNetwork:false});
  if(rebuilt)applyPlacementState(state,rebuilt);
}

const AGENDA_REFINEMENT_IMMINENT_MS = 5 * 60000;

// Protect daily work by reopening one short reservation and a bounded set of
// flexible blockers. Keep the rest of the incumbent at its established clocks
// and venues. Commit only when every displaced occurrence has a legal home.
function repairWeekPlacedHours(candidates,dayStates,settings,{deep = false,protectIncumbent = false} = {}){
  if(!dayStates.length)return 0;
  const byIndex = new Map(candidates.map(c=>[c.i,c]));
  const scoreOpts = {settings,allowNetwork:false,weights:resolveAgendaScoreWeights(settings)};
  const doing = getDoingNow();
  const now = Date.now();
  const lockBefore = now + AGENDA_REFINEMENT_IMMINENT_MS;
  let sourceTrials = deep ? 44 : 16;
  let targetTrials = deep ? 72 : 32;
  let moves = 0;

  const linkedByDay = new Map(dayStates.map(state=>[
    state.dayBase,new Set(plannerOrderConstraintsForDay(state.dayBase)
      .flatMap(edge=>[edge.beforeHid,edge.afterHid]))
  ]));
  const locked = (entry,state)=>(state.isTodayDay
    && ((doing && doing.hid === entry.fill.h.hid) || entry.fit.placeStart < now
      || (protectIncumbent && entry.fit.placeStart <= lockBefore)))
    || weatherLockedPlacement(entry.fill,state,settings);

  const reconcile = (trial,prior,retained)=>{
    reconcileCommittedTravel(trial);
    if(!trial._committedRoutePlan || trial.usedMinutes > trial.totalMinutes + 1e-6)return false;
    // A failed route can push a fit before a later successful reconciliation.
    // Check the incumbent's original clocks even when the final route exists.
    if(!retained.every(entry=>trial.fills.some(other=>
      other.fill.i === entry.fill.i && other.fit.placeStart === entry.fit.placeStart
      && other.fit.placeEnd === entry.fit.placeEnd && other.fit.locId === entry.fit.locId)))return false;
    const violations = persistentLinkViolationsForState(trial);
    if(violations.size){
      const baseline = persistentLinkViolationsForState(prior);
      if([...violations].some(([hid,reason])=>baseline.get(hid) !== reason))return false;
    }
    syncDayAgendaItemsFromFills(trial);
    return true;
  };

  const copyWithVenues = state=>{
    const trial = cloneFastGraphState(state);
    for(const entry of trial.fills)entry.fill.locationId = entry.fit.locId;
    return trial;
  };

  const reopen = (source,work,victims)=>{
    const removed = new Set(victims.map(c=>c.i));
    const reopenWork = !linkedByDay.get(source.dayBase).has(work.h.hid)
      && !source.fills.some(entry=>entry.fill.i === work.i && locked(entry,source));
    if(reopenWork)removed.add(work.i);
    const retained = source.fills.filter(entry=>!removed.has(entry.fill.i));
    const trial = copyWithVenues(source);
    for(const entry of trial.fills){
      if(!removed.has(entry.fill.i))continue;
      trial.placed.delete(entry.fill.i);
      trial.placed.delete(entry.fill.placeKey);
      trial.placed.delete(entry.fit.placeKey);
      trial.placed.delete(entry.fill.occurrenceKey);
    }
    trial.fills = trial.fills.filter(entry=>!removed.has(entry.fill.i));
    trial.rows = trial.rows.filter(row=>row.kind !== 'fill' || !removed.has(row.i));
    // A manually timed start remains a scheduled row with its own chunk key.
    for(const row of trial.rows){
      if(row.breakableStart)trial.placed.add(`${row.i}:0`);
    }
    reconcileCommittedTravel(trial);
    if(!trial._committedRoutePlan)return null;
    placeBreakableSessions(trial,{
      h:work.h,i:work.i,priority:work.priority,scarcity:work.scarcity
    },scoreOpts);
    return reconcile(trial,source,retained) ? trial : null;
  };

  const relocate = (source,trial,victims)=>{
    const replacements = new Map([[source,trial]]);
    const destinations = [source,...dayStates.filter(state=>state.dayBase > source.dayBase),
      ...dayStates.filter(state=>state.dayBase < source.dayBase)];
    const walk = index=>{
      const currentWeek = dayStates.map(state=>replacements.get(state) || state);
      if(index === victims.length){
        if(!victims.every(c=>candidateWeekOccurrencesFit(c,currentWeek)))return false;
        // Moving a due errand must not strand an early occurrence that was
        // allowed onto this day specifically to share that trip.
        const kept = replacements.get(source);
        return kept.fills.every(({fill})=>{
          const candidate = byIndex.get(fill.i);
          return clusterFlexPartnerPlacedForDay(candidate,kept)
            || !clusterFlexPartnerPlacedForDay(candidate,source);
        });
      }
      const c = victims[index];
      for(const original of destinations){
        if(targetTrials <= 0)return false;
        if(linkedByDay.get(original.dayBase).has(c.h.hid))continue;
        const base = replacements.get(original) || original;
        if(base.placed.has(c.i) || base.fills.some(entry=>entry.fill.i === c.i)
          || !candidateMatchesPinnedDay(c,base)
          || !candidateOccurrenceFitsOnDay(c,base,currentWeek)
          || !clusterFlexPartnerPlacedForDay(c,base))continue;
        targetTrials -= 1;
        const next = copyWithVenues(base);
        const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
        const fit = tryPlaceOnDay(next,fill,scoreOpts);
        if(!fit)continue;
        commitPlacement(next,fill,fit);
        if(!reconcile(next,original,base.fills))continue;
        replacements.set(original,next);
        if(walk(index + 1))return true;
        if(base === original)replacements.delete(original);
        else replacements.set(original,base);
      }
      return false;
    };
    return walk(0) ? replacements : null;
  };

  while(sourceTrials > 0 && targetTrials > 0){
    const shortfalls = dayStates.flatMap(state=>dailyBreakableReservations(state,candidates)
      .map(reservation=>({state,reservation})))
      .sort((a,b)=>a.reservation.priority - b.reservation.priority || a.state.dayBase - b.state.dayBase);
    let improvement = null;
    for(const {state,reservation} of shortfalls){
      if(sourceTrials <= 0 || targetTrials <= 0)break;
      const work = byIndex.get(reservation.i);
      const linked = linkedByDay.get(state.dayBase);
      const windows = breakableReservationWindows(reservation);
      const counts = new Map();
      for(const {fill} of state.fills)counts.set(fill.i,(counts.get(fill.i) || 0) + 1);
      const blockers = state.fills.filter(entry=>{
        const c = byIndex.get(entry.fill.i);
        if(!c || c.priority < work.priority || counts.get(c.i) !== 1
          || (protectIncumbent && c.priority === 0)
          || linked.has(c.h.hid) || locked(entry,state) || mustPlaceCriticalOccurrence(c))return false;
        if(c.h.type !== 'task' && rhythmFillsEveryEligibleDay(c.h))return false;
        if(!windows.some(win=>entry.fit.placeEnd > win.start
          && inboundOccupiedStart(entry.fit,state.startClock) < win.end))return false;
        const {reference,offset} = c.h.type === 'task' ? {} : candidatePriorOccurrence(c,state.dayBase,dayStates);
        return isMovableWeekCandidate(c,state.dayBase,offset ? reference : undefined,offset);
      }).sort((a,b)=>b.fit.durMin + b.fit.travelMin - a.fit.durMin - a.fit.travelMin
        || b.fill.priority - a.fill.priority || a.fill.i - b.fill.i).slice(0,8)
        .map(entry=>byIndex.get(entry.fill.i));
      const before = placedBreakableMinutes(state,work.i);
      let recovered = 0;
      const probe = victims=>{
        if(sourceTrials <= 0 || targetTrials <= 0 || recovered >= reservation.deficit)return;
        sourceTrials -= 1;
        const trial = reopen(state,work,victims);
        if(!trial)return;
        const gain = placedBreakableMinutes(trial,work.i) - before;
        if(gain <= recovered)return;
        const replacements = relocate(state,trial,victims);
        if(!replacements)return;
        recovered = gain;
        improvement = {replacements,count:victims.length};
      };
      const search = (size,start,picked)=>{
        if(sourceTrials <= 0 || targetTrials <= 0 || recovered >= reservation.deficit)return;
        if(picked.length === size){ probe(picked);return; }
        for(let i = start;i <= blockers.length - size + picked.length;i += 1){
          search(size,i + 1,[...picked,blockers[i]]);
        }
      };
      const maxVictims = Math.min(blockers.length,deep ? 3 : 2);
      for(let size = 1;size <= maxVictims;size += 1)search(size,0,[]);
      if(improvement)break;
    }
    if(!improvement)break;
    for(const [original,trial] of improvement.replacements)applyPlacementState(original,trial);
    moves += improvement.count;
  }
  return moves;
}

// PURE: after greedy scarcity placement, try to free a scarce unplaced item by
// temporarily removing one flexible fill and re-fitting both. Bounded attempts.
function rebalanceScarcePlacements(candidates,dayStates,_settings,_locHints){
  const MAX_ATTEMPTS = 8;
  let gained = 0;
  let attempts = 0;
  const scarce = candidates.filter(c=>isScarceScore(c.scarcity));
  for(const c of scarce){
    if(attempts >= MAX_ATTEMPTS)break;
    for(const state of dayStates){
      if(attempts >= MAX_ATTEMPTS)break;
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(c.h.breakable)continue; // dedicated chunk/budget passes own split work
      if(!candidateMatchesPinnedDay(c,state))continue;
      if(!clusterFlexPartnerPlacedForDay(c,state))continue;
      const existing = dayStates.filter(day=>day.fills.some(entry=>entry.fill.i === c.i));
      const context = candidateScheduledRhythmContext(c,dayStates,state.dayBase,
        existing.length ? existing[existing.length-1].dayBase : c.h.lastLog,existing.length);
      if(!candidateOccurrenceAllowsDay(c,state.dayBase,
        context.count ? context.reference : undefined,context.count))continue;
      if(context.count > existing.length && c.h.type !== 'task'
        && !rhythmEligibleOnDay(c.h,context.reference,state.dayBase,state.weekday,context.count))continue;
      if(existing.includes(state))continue;
      if(c.h.type === 'task' && existing.length)continue;
      if(c.h.type !== 'task' && Number(c.h.target) > 1 && existing.length){
        const last = existing[existing.length-1];
        if(state.dayBase <= last.dayBase || !rhythmEligibleOnDay(c.h,last.dayBase,
          state.dayBase,state.weekday,existing.length))continue;
      }
      const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
      const earlyFit = tryPlaceOnDay(state,fill);
      if(earlyFit){
        commitPlacement(state,fill,earlyFit);
        state.day.agendaItems.push({h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,locationId:earlyFit.locId});
        gained += 1;
        continue;
      }
      const flexibleFills = state.fills.filter(f=>f.fill && !isScarceScore(f.fill.scarcity)
        && !(typeof hasTimeWindow === 'function' && hasTimeWindow(f.fill.h))
        && !(typeof hasPreferredTimeWindow === 'function' && hasPreferredTimeWindow(f.fill.h)));
      for(const victim of flexibleFills){
        if(attempts >= MAX_ATTEMPTS)break;
        attempts += 1;
        const others = state.fills.filter(f=>f !== victim).map(f=>f.fill);
        const clean = clonePlacementState(state);
        resetPlacementStateFills(clean);
        let ok = true;
        const scoreOpts = {
          settings:state.settings,
          weights:resolveAgendaScoreWeights(state.settings),
          spareWindows:scarceWindowsToSpare(candidates,clean.dayBase,clean.seedLocId,clean.dayBase)
        };
        for(const other of others){
          const refit = tryPlaceOnDay(clean,other,scoreOpts);
          if(!refit){ ok = false; break; }
          commitPlacement(clean,other,refit);
        }
        if(!ok)continue;
        const scarceFit = tryPlaceOnDay(clean,fill,scoreOpts);
        if(!scarceFit)continue;
        commitPlacement(clean,fill,scarceFit);
        const victimFit = tryPlaceOnDay(clean,victim.fill,scoreOpts);
        if(victimFit)commitPlacement(clean,victim.fill,victimFit);
        state.rows = clean.rows;
        state.fills = clean.fills;
        state.placed = clean.placed;
        state.remaining = clean.remaining;
        state.usedMinutes = clean.usedMinutes;
        state.prevLocId = clean.prevLocId;
        state.day.agendaItems = state.fills.map(f=>({
          h:f.fill.h,i:f.fill.i,priority:f.fill.priority,scarcity:f.fill.scarcity,
          locationId:f.fit.locId,
          chunkMinutes:f.fill.chunkMinutes != null ? f.fill.chunkMinutes : null,
          chunkIndex:f.fill.chunkIndex != null ? f.fill.chunkIndex : null
        }));
        gained += 1;
        break;
      }
    }
  }
  return gained;
}

// PURE: co-location hint bonus for placing at locId on this day. Rewards joining
// a day where a prior pass placed a NEARBY place (a different candidate), by the
// commute that would be saved. Ignores the candidate's own prior placement so it
// can move toward a partner rather than just staying put. Returns 0 when there
// is no day origin to measure a commute against.
function colocateHintBonus(state,locId,ownIdx,locHints,registry,mode){
  if(!locId || !locHints)return 0;
  const arr = locHints.get(state.dayBase);
  if(!arr || !arr.length)return 0;
  const origin = state.seedLocId;
  if(!origin)return 0;
  const homeCommute = travelEdgeBetweenIds(origin,locId,registry,mode).seconds;
  if(homeCommute <= 0)return 0;
  let best = 0;
  for(const ent of arr){
    if(ent.idx === ownIdx)continue;               // ignore our own prior placement
    if(ent.locId === locId){ best = Math.max(best, homeCommute); continue; }
    const inter = travelEdgeBetweenIds(ent.locId,locId,registry,mode).seconds;
    // Co-located only when the partner is much closer than the day's origin.
    if(inter < homeCommute * 0.5)best = Math.max(best, homeCommute - inter);
  }
  return best;
}

// PURE: capture, per day, the locations a placement pass committed (with the
// candidate data-index so a candidate can ignore its own prior spot). Feeds the
// co-location hint used by the second pass.
function collectLocationHints(dayStates){
  const map = new Map();
  for(const state of dayStates){
    for(const f of state.fills){
      if(!f.fit.locId)continue;
      let arr = map.get(state.dayBase);
      if(!arr){ arr = []; map.set(state.dayBase, arr); }
      arr.push({ locId:f.fit.locId, idx:f.fill.i });
    }
  }
  return map;
}

// Hints change day scores, not the single-day fitter's venue/time ranking.
// Rebuilding identical days is unnecessary when a hint can only reward the
// day the candidate already selected. Daily occurrences cannot choose a day.
function needsFastColocationReplay(candidates,states,hints){
  for(const c of candidates){
    if(!c || !c.h || c.pinned || !c.eligible || c.eligible.size<2)continue;
    if(c.h.type !== 'task' && Number(c.h.target)<=1)continue;
    const placed=states.filter(state=>state.fills.some(entry=>entry.fill.i===c.i));
    for(const state of states){
      if(!c.eligible.has(state.dayBase) || !candidateMatchesPinnedDay(c,state))continue;
      if(placed.includes(state) && !(c.h.breakable && placed.length>1))continue;
      for(const id of candidateLocationIdsForState(c,state)){
        if(colocateHintBonus(state,id,c.i,hints,state.registry,state.mode)>0)return true;
      }
    }
  }
  return false;
}

// PURE: build a 7-day agenda via placement-backed assignment. Every timed row
// on a day satisfied hard constraints at commit time.
//
// Two passes: (1) graph-backed placement to discover where each location tends to
// land, then (2) a fresh placement biased toward days that sent a co-located
// partner. The second pass is what makes two far-from-home but close-together
// errands share one trip even when one errand is day-pinned and the flexible
// one is processed first — a single greedy pass cannot see a partner that has
// not been placed yet. Pass 2 reuses the same eligibility/priority/feasibility
// gates. Each pass can reopen blocked insertions through fastGraphPlacement;
// both passes share a deterministic search budget.
