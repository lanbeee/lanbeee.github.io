// Shared missed-item policy. Reads saved dated expectations; never builds a
// plan or records expectations. Home and native widgets use the same rows.
// TRUE: this occurrence is still eligible to be done today (calendar day +
// clock window).
function occurrenceStillDoableToday(h,now){
  if(typeof hasDaySchedule === 'function' && hasDaySchedule(h)
    && typeof nextEligibleDistance === 'function' && nextEligibleDistance(h,now) !== 0){
    return false;
  }
  return typeof windowStillDoableToday === 'function' ? windowStillDoableToday(h,now) : true;
}

function missedOccurrenceDayBase(day,now = Date.now()){
  if(typeof day === 'number' && Number.isFinite(day))return dayStart(day);
  if(typeof day === 'string'){
    const parsed = new Date(`${day}T12:00:00`).getTime();
    if(Number.isFinite(parsed))return dayStart(parsed);
  }
  return dayStart(now);
}

function missedOccurrenceResolved(h,expectedDayBase,now,evidence = null){
  const plannedOnDay = typeof hasPlannedEntryForDay === 'function'
    && hasPlannedEntryForDay(h,dateKey(expectedDayBase));
  if(h.type === 'task'){
    if(isTaskDone(h))return true;
    // Editing a task's date to later (or someday) withdraws its old automatic
    // due-today notification. An explicit plan for today is still a commitment.
    const when = taskWhen(h);
    return !plannedOnDay && (when == null || dayStart(when) > expectedDayBase);
  }
  const planBy = typeof habitPlanByDate === 'function' ? habitPlanByDate(h) : h.planByDate;
  if(!plannedOnDay && planBy != null && dayStart(planBy) > expectedDayBase)return true;
  if(typeof completedOnDay === 'function' && completedOnDay(h,expectedDayBase))return true;
  if(typeof actualLogs !== 'function')return completedToday(h,now);
  // This is an actionable catch-up list, not permanent history: a later real
  // completion resolves earlier outstanding expectations for the same item.
  const logs = actualLogs(h.logs || []).filter(ts=>ts <= now);
  if(logs.some(ts=>ts >= expectedDayBase))return true;
  // A calendar correction can move the last completion back to yesterday
  // and make a sparse rhythm no longer due. Its old catch-up row is resolved,
  // rather than a new notification caused by entering the missing history.
  const latest = logs[logs.length - 1];
  const correctedHistory = evidence?.lastLogAtFirst === undefined
    || latest !== evidence.lastLogAtFirst;
  return correctedHistory && latest != null && !isOpportunityHabit(h)
    && !habitHasMultipleDailyOccurrences(h)
    && typeof rhythmEligibleOnDay === 'function'
    && !rhythmEligibleOnDay(h,latest,expectedDayBase,new Date(expectedDayBase).getDay());
}

function missedOpportunityPassedToday(h,dayBase,now){
  let fixedStart = null;
  if(h.type === 'task' && h.eventTime != null && dateKey(h.eventTime) === dateKey(dayBase)){
    fixedStart = Number(h.eventTime);
  }else if(typeof timedPlanLogForDay === 'function'){
    const plan = timedPlanLogForDay(h,dateKey(dayBase));
    if(plan)fixedStart = logTime(plan);
  }
  if(Number.isFinite(fixedStart)){
    return now >= fixedStart + clampDuration(h.durationMinutes) * 60000;
  }
  return !occurrenceStillDoableToday(h,now);
}

// TRUE: the item did not exist early enough to be missed on this day. A habit
// added today owes nothing until tomorrow, unless the user planned a time for it.
function missedBeforeItemExisted(h,dayBase){
  if(h.createdAt == null)return false;
  const created = Number(h.createdAt);
  if(created >= dayEndOf(dayBase))return true;
  if(h.type === 'task' || created < dayBase)return false;
  return !(typeof hasPlannedEntryForDay === 'function' && hasPlannedEntryForDay(h,dateKey(dayBase)));
}

// TRUE only for a dated planner expectation whose usable opportunity passed
// without a completion, including a row actually rendered today and later
// dropped by replanning. This rejects the old broad "everything overdue"
// sweep: an off-day or impossible item has no qualifying planner evidence.
function isMissedOccurrence(h,_laterPlanned,now,expectedDay = null,evidence = null){
  if(!h || !h.hid)return false;
  if(isCalendarIgnored(h))return false;
  if(isLocalAppointment(h))return false;
  // Conditional items have no general overdue obligation. Only a row actually
  // shown on the agenda can turn into a missed notification.
  if(isOpportunityHabit(h) && !evidence?.rendered)return false;
  // A limit that is only counted owes nothing unless a day was picked for it.
  if(isTrackOnlyLimit(h) && habitPlanByDate(h) == null
    && !hasPlannedEntryForDay(h,dateKey(missedOccurrenceDayBase(expectedDay,now))))return false;
  if(typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h,now) : (h.snoozedUntil && now < h.snoozedUntil))return false;
  const expectedDayBase = missedOccurrenceDayBase(expectedDay,now);
  const todayBase = dayStart(now);
  // Missed is today's notification list. Retain older expectations as planner
  // history, but never carry their unresolved notifications into another day.
  if(expectedDayBase !== todayBase)return false;
  if(missedBeforeItemExisted(h,expectedDayBase))return false;
  if(typeof hasDaySchedule === 'function' && hasDaySchedule(h)
    && typeof isDateEligibleForHabit === 'function'
    && !isDateEligibleForHabit(h,expectedDayBase))return false;
  if(missedOccurrenceResolved(h,expectedDayBase,now,evidence))return false;
  // A row the user actually saw in today's agenda is a commitment, not just
  // a broad eligibility guess. If a later/cold optimization drops that row,
  // preserve it as missed even when its raw clock window is still open. This
  // is intentionally narrower than treating every full-day reconstruction
  // candidate as missed: only snap.hids contains previously rendered rows.
  if(!evidence?.renderedToday
    && !missedOpportunityPassedToday(h,expectedDayBase,now))return false;
  return true;
}

function missedOccurrenceDayLabel(day,now = Date.now()){
  const base = missedOccurrenceDayBase(day,now);
  const diff = Math.round((dayStart(now) - base) / 86400000);
  if(diff === 0)return 'today';
  if(diff === 1)return 'yesterday';
  if(diff < 7)return new Date(base).toLocaleDateString(undefined,{weekday:'short'}).toLowerCase();
  return new Date(base).toLocaleDateString(undefined,{month:'short',day:'numeric'}).toLowerCase();
}

function collectMissedFromSnapshot(data,todayHids,snap,renderedProjection = {},now = Date.now()){
  const today = dateKey(now);
  const currentSet = new Set([...(todayHids || []),...(renderedProjection[today]?.hids || [])]);
  const droppedMap = new Map();
  const addMissed = (hid, name, emoji, idx, first, expectedDay) => {
    const h = data[idx];
    if(!h)return;
    const renderedToday = expectedDay === today && Boolean(snap.hids?.[hid]);
    const rendered = renderedToday || Boolean(snap.expectations?.[expectedDay]?.renderedHids?.includes(hid));
    const lastLogAtFirst = expectedDay === today ? snap.hids?.[hid]?.lastLogAtFirst : undefined;
    if(!isMissedOccurrence(h, null, now, expectedDay, {renderedToday,rendered,lastLogAtFirst}))return;
    const prior = droppedMap.get(hid);
    if(prior && prior.expectedDay >= expectedDay)return;
    droppedMap.set(hid, {
      hid, name, emoji:emoji || h.emoji, idx, first, expectedDay,
      passed:missedOpportunityPassedToday(h,missedOccurrenceDayBase(expectedDay,now),now),
      dayLabel:missedOccurrenceDayLabel(expectedDay, now)
    });
  };

  for(const [expectedDay, entry] of Object.entries(snap.expectations || {})){
    if(expectedDay !== today || !entry || !Array.isArray(entry.hids))continue;
    const occurrenceHids = new Set((entry.occurrences || []).map(row=>row.hid));
    for(const hid of occurrenceHids){
      const idx = data.findIndex(h=>h && h.hid === hid);
      const h = data[idx];
      if(!h || !habitHasMultipleDailyOccurrences(h)
        || (typeof habitIsSnoozed === 'function' ? habitIsSnoozed(h,now) : (h.snoozedUntil && now < h.snoozedUntil)))continue;
      const dayBase = missedOccurrenceDayBase(expectedDay,now);
      if(missedBeforeItemExisted(h,dayBase))continue;
      if(hasDaySchedule(h) && !isDateEligibleForHabit(h,dayBase))continue;
      const rows = entry.occurrences.filter(row=>row.hid === hid);
      const unresolved = agendaRowsAfterCompletions(h,rows,dayBase);
      // The mounted agenda may still contain the session just logged while
      // a replan is pending. It cannot also consume an outstanding slot.
      const current = (renderedProjection[today]?.occurrences || [])
        .filter(row=>(row.hid || row.h?.hid || data[row.i]?.hid)===hid);
      const currentKeys = new Set(agendaRowsAfterCompletions(h,current,dayBase)
        .map(row=>row.occurrenceKey).filter(Boolean));
      let remaining = outstandingAgendaOccurrences(h,dayBase)-currentKeys.size;
      for(const row of unresolved){
        if(remaining<=0)break;
        if(currentKeys.has(row.occurrenceKey))continue;
        const option = normalizeHabitScheduleOptions(h.scheduleOptions).find(option=>option.id === row.scheduleOptionId);
        const subject = option ? habitBoundToScheduleOption(h,option) : h;
        const expired = row.dropAt != null
          ? now >= row.dropAt : !occurrenceStillDoableToday(subject,now);
        const dropped = row.rendered;
        if(!expired && !dropped)continue;
        remaining -= 1;
        droppedMap.set(row.occurrenceKey,{hid,name:h.name,emoji:h.emoji,idx,
          first:row.start || entry.recordedAt || now,expectedDay,passed:Boolean(expired),
          dayLabel:missedOccurrenceDayLabel(expectedDay,now),
          occurrenceKey:row.occurrenceKey,scheduleOptionId:row.scheduleOptionId,
          scheduledDay:expectedDay,start:row.start,end:row.end});
      }
    }
    for(const hid of entry.hids){
      if(occurrenceHids.has(hid))continue;
      if(currentSet.has(hid))continue;
      const idx = data.findIndex(h => h && h.hid === hid);
      if(idx < 0)continue;
      const info = expectedDay === today ? snap.hids[hid] : null;
      addMissed(hid, data[idx].name, data[idx].emoji, idx, info?.first || entry.recordedAt || now, expectedDay);
    }
  }

  return [...droppedMap.values()].sort((a, b) =>
    a.expectedDay.localeCompare(b.expectedDay) || a.first - b.first);
}

// PURE: the later day this plan already gave a dropped item. Work due every
// day has its own turn tomorrow, so that is not a move.
function missedMovedToDay(h,week,now = Date.now()){
  if(!h || (h.type !== 'task' && !(h.target > 1)))return null;
  const today = dayStart(now);
  const day = (week?.days || []).find(day=>day.dayBase > today && (day.homeDisplayedTimeline || day.timeline || [])
    .some(row=>(row.kind === 'fill' || row.kind === 'scheduled') && row.h?.hid === h.hid));
  return day ? day.dayBase : null;
}

function missedMovedText(h,week,now = Date.now()){
  const moved = missedMovedToDay(h,week,now);
  if(moved === null)return '';
  return `moved to ${moved === offsetCalendarDay(now,1) ? 'tomorrow' : new Date(moved).toLocaleDateString(undefined,{weekday:'short'})}`;
}

// PURE: why a row is in Missed and what can still happen to it.
function missedStatusText(item,h,week,now = Date.now()){
  return [item.passed ? 'time has passed' : 'still time today',missedMovedText(h,week,now)].filter(Boolean).join(' · ');
}

function partitionDroppedItems(dropped, now = Date.now()){
  const visible = [];
  const hidden = [];
  for(const row of dropped || []){
    if(typeof missedHideIsActive === 'function' && missedHideIsActive(row, now))hidden.push(row);
    else visible.push(row);
  }
  return {visible, hidden};
}

// ------------------------------------------------ what the day's plan accounts for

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

// `week` is a plan the caller already has (the voice engine). Home's is the one
// on the screen. The same goes for the two lists below.
function renderedPlannerExpectationMap(data,now = Date.now(),withOccurrences = false,week = mountedAgendaWeek(now)){
  if(!week)return {};
  const out = {};
  for(const day of week.days){
    const key = day.dayKey || dateKey(day.dayBase);
    const entry = plannerDayExpectation(data,{...day,timeline:day.homeDisplayedTimeline || day.timeline},true);
    out[key] = withOccurrences ? entry : entry.hids;
  }
  return out;
}

function mountedAgendaWeek(now = Date.now()){
  // Only the page has a classic agenda day. The voice engine and Siri plan a week.
  const classic = typeof _homeClassicAgendaDay !== 'undefined' ? _homeClassicAgendaDay : null;
  const week = _homeRenderedWeek || (classic ? {days:[classic]} : null);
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
function collectUnplacedAgendaItems(data, settings, missedRows, now = Date.now(), week = mountedAgendaWeek(now)){
  data = Array.isArray(data) ? data : load();
  settings = settings || sortSettings || {};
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
function collectUnplacedAgendaItemsForDay(data, settings, dayBase, now = Date.now(), week = mountedAgendaWeek(now)){
  data = Array.isArray(data) ? data : load();
  settings = settings || sortSettings || {};
  const todayBase = dayStart(now);
  const targetBase = dayStart(dayBase);
  if(targetBase <= todayBase)return collectUnplacedAgendaItems(data, settings, [], now, week);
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
