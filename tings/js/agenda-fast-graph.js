// Fast planner: bounded search in a DAG of partial day schedules. A vertex is
// (committed placements, pending occurrences); an edge inserts one occurrence
// through the shared hard-constraint fitter. Different insertion orders reach
// different clocks/routes. Unlike irreversible greedy packing, a blocked edge
// can reopen earlier decisions and retain several alternative paths.
//
// Occurrence/day eligibility remains with the week orchestrator. Search moves
// occurrences within their assigned day only, so it cannot change cadence or
// spend extra delay. Ordinary insertion freezes linked/active/weather-locked
// work and split sessions; the separate bounded repair below treats a linked
// group atomically. No ILP, time grid, network requests or timed search cutoff.
function cloneFastGraphState(state){
  return {
    ...clonePlacementState(state),
    rows:state.rows.map(row=>({...row})),
    fills:state.fills.map(entry=>({...entry,fill:{...entry.fill},fit:{...entry.fit}})),
    day:{...state.day,agendaItems:(state.day.agendaItems || []).map(item=>({...item}))},
    _committedRoutePlan:null
  };
}

// A fresh location-hint replay shares the seed search budget. Retain each
// occurrence/minute rather than replacing a searched incumbent with a weaker
// greedy replay after those probes have already been spent.
function fastGraphReplayRetainsWork(before,after,candidates){
  const byIndex=new Map(candidates.map(c=>[c.i,c]));
  // Collect first placements during the existing pass over both weeks.
  const counts=(states,firstDay)=>{
    const result=new Map();
    for(const state of states)for(const entry of state.fills){
      if(!firstDay.has(entry.fill.i))firstDay.set(entry.fill.i,state);
      const c=byIndex.get(entry.fill.i);
      const daily=c && (c.pinned || (c.h.type!=='task' && (Number(c.h.target)<=1
        || rhythmFillsEveryEligibleDay(c.h))));
      const key=`${entry.fill.i}:${daily ? state.dayBase : 'week'}`;
      const amount=entry.fill.h.breakable ? fillDurationMinutes(entry.fill) : 1;
      result.set(key,(result.get(key)||0)+amount);
    }
    return result;
  };
  const previousFirst=new Map(),nextFirst=new Map();
  const available=counts(after,nextFirst);
  if(![...counts(before,previousFirst)].every(([key,n])=>(available.get(key)||0)>=n-1e-6))return false;
  // A weekly count alone can conceal pushing today's strict due occurrence
  // to tomorrow. Retain its first claimed day, not just its week's count.
  for(const c of candidates){
    const first=previousFirst.get(c.i);
    if(!first || !mustPlaceOccurrenceByDay(c,first.dayBase))continue;
    const next=nextFirst.get(c.i);
    if(!next || next.dayBase>first.dayBase)return false;
  }
  return true;
}

function fastGraphPlacement(state,fill,opts,candidates,dayStates,budget){
  const direct = tryPlaceOnDay(state,fill,opts);
  // A transfer's whole-week route/weather policy must participate in search.
  // Returning the first keep-all fit and rejecting it afterward hides other
  // feasible orders (for example, preserving a weather-guided walk first).
  if(direct){
    if(!opts.acceptState)return {fit:direct,replacement:null};
    const trial=cloneFastGraphState(state);
    commitPlacement(trial,{...fill},{...direct});
    if(opts.acceptState(trial)){
      syncDayAgendaItemsFromFills(trial);
      return {fit:trial.fills.find(e=>e.fill.i===fill.i).fit,replacement:trial};
    }
  }
  if(!budget || budget.remaining <= 0 || fill.h.breakable || state.placed.has(fill.i))return null;
  // Rearrangement can save travel, but cannot manufacture work minutes.
  const workMinutes = state.fills.reduce((sum,entry)=>sum + fillDurationMinutes(entry.fill),0);
  if(workMinutes + fillDurationMinutes(fill) > state.totalMinutes)return null;
  const byIndex = new Map(candidates.map(c=>[c.i,c]));
  const linked = new Set();
  for(const edge of plannerOrderConstraintsForDay(state.dayBase) || []){
    linked.add(edge.beforeHid);
    linked.add(edge.afterHid);
  }
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  const locked = f=>f.h.breakable || linked.has(f.h.hid)
    || (doing && doing.hid === f.h.hid)
    || (typeof weatherLockedPlacement === 'function'
      && weatherLockedPlacement(byIndex.get(f.i) || f,state,opts.settings));
  if(locked(fill))return null;

  // Bound the neighborhood, keeping all other occurrences at their clocks.
  // Tight/nearby placements are the useful blockers; stable index breaks ties.
  const windows = typeof fillDayWindows === 'function'
    ? fillDayWindows(fill.h,state.dayBase,state.seedLocId) || [] : [];
  const distance = entry=>windows.length ? Math.min(...windows.map(window=>
    Math.max(0,window.start - entry.fit.placeEnd,entry.fit.placeStart - window.end)))
    : Math.abs(entry.fit.placeStart - state.startClock);
  const movable = state.fills.filter(entry=>!locked(entry.fill)).sort((a,b)=>
    // Preserve narrow critical anchors before freezing a flexible late row.
    Number(mustPlaceCriticalOccurrence(byIndex.get(a.fill.i)))
      - Number(mustPlaceCriticalOccurrence(byIndex.get(b.fill.i)))
    || distance(a) - distance(b)
    || (mustPlaceCriticalOccurrence(byIndex.get(a.fill.i))
      ? fillDurationMinutes(b.fill)-fillDurationMinutes(a.fill) : 0)
    || a.fit.placeStart - b.fit.placeStart
    || a.fill.i - b.fill.i).slice(0,7);
  if(!movable.length)return null;
  // A manual plan often needs just one flexible blocker to slide. Try these
  // small neighborhoods before spending the beam on unrelated permutations.
  const probeLimit = Math.min(192,budget.remaining);
  const floor = budget.remaining - probeLimit;
  const groups = fillIsPlannedOnDay(fill.h,state.dayBase,state.settings) && movable.length > 1
    ? [...movable.map(entry=>[entry]),movable] : [movable];
  for(const group of groups){
    if(budget.remaining <= floor)break;
    const result = searchFastGraphNeighborhood(state,fill,opts,candidates,dayStates,budget,
      byIndex,group,budget.remaining - floor);
    if(result)return result;
  }
  return null;
}

function searchFastGraphNeighborhood(state,fill,opts,candidates,dayStates,budget,byIndex,movable,maxProbes){
  const moving = new Set(movable.map(entry=>entry.fill.i));
  const fixed = state.fills.filter(entry=>!moving.has(entry.fill.i));
  const base = cloneFastGraphState(state);
  resetPlacementStateFills(base);
  base.day.agendaItems = [];
  for(const entry of fixed){
    commitPlacement(base,{...entry.fill},{...entry.fit});
  }
  const pending = [fill,...movable.map(entry=>entry.fill)].map(f=>({...f}));
  let frontier = [{state:base,pending,cost:0}];
  let probes = 0;
  budget.searches += 1;
  const accept = trial=>{
    if(opts.acceptState && !opts.acceptState(trial))return null;
    if(fixed.some(entry=>!trial.fills.some(other=>other.fill.i === entry.fill.i
      && other.fill.chunkIndex === entry.fill.chunkIndex
      && other.fit.placeStart === entry.fit.placeStart
      && other.fit.placeEnd === entry.fit.placeEnd
      && other.fit.locId === entry.fit.locId)))return null;
    if(trial.usedMinutes > trial.totalMinutes + 1e-6)return null;
    if(trial.rows.some(row=>row.kind === 'travel'
      && row.end-row.start+1 < (Number(row.seconds)||0)*1000))return null;
    const incoming=trial.fills.find(e=>e.fill.i===fill.i);
    if(!incoming)return null;
    syncDayAgendaItemsFromFills(trial);budget.accepted++;
    return {fit:incoming.fit,replacement:trial};
  };
  // First splice into the incumbent's chronological chain. Independent calls
  // otherwise consume beam states by permuting among themselves, crowding out
  // the useful path: due work, narrow anchor, errand, flexible long block.
  // All insertion orders count toward the SAME 192-probe limit.
  const chronological=movable.slice().sort((a,b)=>a.fit.placeStart-b.fit.placeStart
    || a.fill.i-b.fill.i).map(e=>e.fill);
  // Explicit plan neighborhoods need the full scored beam: accepting the
  // first chronological fit can make a planned long visit choose a later day.
  const hasPlan=Boolean(byIndex.get(fill.i)?.pinned)
    || movable.some(e=>byIndex.get(e.fill.i)?.pinned);
  const orders=[];
  for(let position=0;!hasPlan && position<=Math.min(2,chronological.length);position++){
    const order=chronological.slice();order.splice(position,0,fill);
    orders.push(order);
  }
  // Also let short higher-priority anchors claim space before a longer soft
  // block. Keep the original orders too; weather or narrow hours may need them.
  for(const original of orders.slice()){
    const order=original.slice();
    for(let i=0;i<order.length;i++){
      const item=order[i];
      if(item===fill)continue;
      const anchors=order.slice(i+1).filter(f=>f!==fill
        && fillDurationMinutes(f)<fillDurationMinutes(item)
        && byIndex.get(f.i)?.priority<byIndex.get(item.i)?.priority);
      if(!anchors.length)continue;
      order.splice(i,1,...anchors,item);
      for(let j=i+anchors.length+1;j<order.length;j++){
        if(anchors.includes(order[j]))order.splice(j--,1);
      }
      i+=anchors.length;
    }
    if(order.some((item,i)=>item!==original[i]))orders.push(order);
  }
  for(const order of orders){
    const trial=cloneFastGraphState(base);
    let complete=true;
    for(const item of order){
      if(probes>=maxProbes){complete=false;break;}
      probes++;budget.remaining--;
      const c=byIndex.get(item.i);
      if(c && isMovableWeekCandidate(c,trial.dayBase)
        && fastPathDefersMovable(c,trial,candidates,
          dayStates.map(day=>day===state ? trial : day))){complete=false;break;}
      const fit=tryPlaceOnDay(trial,{...item},{...opts,allowNetwork:false,
        doingNowStart:undefined,urgency:c ? c.urgency : opts.urgency});
      if(!fit){complete=false;break;}
      const prior=trial.fills.map(e=>[e,e.fit.placeStart,e.fit.placeEnd,e.fit.locId]);
      const proposed=[fit.placeStart,fit.placeEnd,fit.locId];
      commitPlacement(trial,{...item},fit);
      if(proposed.some((v,i)=>v!==[fit.placeStart,fit.placeEnd,fit.locId][i])
        || prior.some(([e,start,end,loc])=>e.fit.placeStart!==start
          || e.fit.placeEnd!==end || e.fit.locId!==loc)){complete=false;break;}
    }
    if(complete){const result=accept(trial);if(result)return result;}
  }
  // Beam search retains distinct partial schedules. Merging equivalent states
  // avoids exploring all permutations of independent insertions.
  for(let depth = 0;depth < pending.length;depth += 1){
    const next = [];
    const seen = new Set();
    for(const node of frontier){
      for(let i = 0;i < node.pending.length;i += 1){
        if(probes >= maxProbes)break;
        probes += 1;
        budget.remaining -= 1;
        const trial = cloneFastGraphState(node.state);
        const item = {...node.pending[i]};
        const candidate = byIndex.get(item.i);
        // Re-evaluate reservation capacity after each changed placement.
        if(candidate && isMovableWeekCandidate(candidate,trial.dayBase)
          && fastPathDefersMovable(candidate,trial,candidates,
            dayStates.map(day=>day === state ? trial : day)))continue;
        const fit = tryPlaceOnDay(trial,item,{...opts,allowNetwork:false,
          doingNowStart:undefined,urgency:candidate ? candidate.urgency : opts.urgency});
        if(!fit)continue;
        const prior = trial.fills.map(entry=>[entry,entry.fit.placeStart,entry.fit.placeEnd,entry.fit.locId]);
        const proposedClock = [fit.placeStart,fit.placeEnd,fit.locId];
        commitPlacement(trial,item,fit);
        // A feasible edge must not rely on reconciliation pushing a previously
        // checked occurrence beyond its own slot/window or changing its venue.
        if(fit.placeStart !== proposedClock[0] || fit.placeEnd !== proposedClock[1]
          || fit.locId !== proposedClock[2])continue;
        if(prior.some(([entry,start,end,loc])=>entry.fit.placeStart !== start
          || entry.fit.placeEnd !== end || entry.fit.locId !== loc))continue;
        const rest = node.pending.filter((_,index)=>index !== i);
        const key = trial.fills.map(entry=>
          `${entry.fill.i}:${entry.fit.placeStart}:${entry.fit.placeEnd}:${entry.fit.locId || ''}`
        ).sort().join('|');
        if(seen.has(key))continue;
        seen.add(key);
        // Weather + travel rank rearrangements; uncapped ASAP is only a
        // tie-break so a wet 9am cannot beat a dry afternoon.
        const contextCost = trial.fills.reduce((sum,entry)=>{
          const c = byIndex.get(entry.fill.i);
          const importance = 6 - Math.max(0,Math.min(5,Number(c && c.priority) || 0))
            + Math.max(0,Number(c && c.urgency) || 0) / 100;
          return sum + importance * (entry.fit.placeStart - trial.startClock) / 60000;
        },0);
        const cost = trial.fills.reduce((sum,entry)=>sum
          + (typeof weatherPenaltyForFit === 'function'
            ? weatherPenaltyForFit(entry.fill,entry.fit,trial,opts.settings) : 0),0)
          + dayTravelSecondsFromState(trial) / 60;
        next.push({state:trial,pending:rest,cost,contextCost,key});
      }
    }
    next.sort((a,b)=>a.cost - b.cost || a.contextCost - b.contextCost
      || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    // A keep-all beam needs paths that claim the missing item AND paths that
    // first make room for it. Pure weather/route ranking can discard every
    // path containing it; forcing it first strands tight predecessors.
    const claimed=next.filter(n=>n.state.placed.has(fill.i));
    const waiting=next.filter(n=>!n.state.placed.has(fill.i));
    frontier=claimed.slice(0,waiting.length ? 3 : 6)
      .concat(waiting.slice(0,claimed.length ? 3 : 6));
    if(!frontier.length)break;
  }
  for(const node of frontier){
    if(node.pending.length)continue;
    const result=accept(node.state);if(result)return result;
  }
  return null;
}

// Recover an overdue sparse occurrence together with its must-do subjects.
// Only this coupled group moves; unrelated clocks and later required partners
// remain intact. All probes share the build's bounded graph budget.
function pullFastLinkedOccurrenceForward(c,earlier,later,candidates,states,settings,budget){
  if(!budget || budget.linkRemaining <= 0)return false;
  const byHid = new Map(candidates.map(item=>[item.h.hid,item]));
  const group = new Map([[c.h.hid,c]]);
  for(const member of group.values()){
    for(const {candidate:subject} of sameDaySubjectsForAnchor(member.h.hid,candidates)){
      if(!subject.eligible || !subject.eligible.has(earlier.dayBase))continue;
      group.set(subject.h.hid,subject);
    }
    if(group.size > 4)return false;
  }
  if(group.size < 2)return false;
  const hids = new Set(group.keys());
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  for(const member of group.values()){
    if(member.h.breakable || member.pinned || !candidateMatchesPinnedDay(member,earlier)
      || !member.eligible.has(earlier.dayBase)
      || (doing && doing.hid === member.h.hid)
      || states.some(state=>weatherLockedPlacement(member,state,settings)))return false;
    // Moving only the first occurrence preserves subsequent cadence spacing.
    if(states.some(state=>state.dayBase < earlier.dayBase
      && state.fills.some(entry=>entry.fill.i === member.i)))return false;
  }
  const laterMembers = later.fills.filter(entry=>hids.has(entry.fill.h.hid));
  // Daily obligations belong to their date; do not transfer one to today.
  if(laterMembers.some(entry=>isIndependentDailyOccurrence(byHid.get(entry.fill.h.hid))))return false;
  const laterEdges = plannerOrderConstraintsForDay(later.dayBase);
  const laterPresent = hid=>later.fills.some(entry=>entry.fill.h.hid === hid)
    || scheduleAnchorCommitForDay(hid,later.dayBase);
  // An OR-linked subject may also be needed by a different partner later.
  // Leave that occurrence intact rather than stealing it for today's pair.
  if(laterEdges.some(edge=>edge.requiresPair && hids.has(edge.subjectHid)
    && !hids.has(edge.anchorHid) && laterPresent(edge.anchorHid)))return false;
  const laterTrial = fastLinkedGroupBase(later,hids);
  if(!laterTrial || persistentLinkViolationsForState(laterTrial).size)return false;
  const earlierTrial = fitFastLinkedGroup(earlier,group,settings,budget);
  if(!earlierTrial)return false;
  const proposed = states.map(state=>state === earlier ? earlierTrial : state === later ? laterTrial : state);
  if(![...group.values()].every(member=>candidateWeekOccurrencesFit(member,proposed)))return false;
  applyPlacementState(earlier,earlierTrial);
  earlier.day.linkOmissions=earlierTrial.day.linkOmissions;
  applyPlacementState(later,laterTrial);
  budget.linkAccepted=(budget.linkAccepted || 0)+1;
  return true;
}

function fastLinkedGroupBase(state,hids,{keepLocations=true,frozenIndices=new Set()}={}){
  const trial=cloneFastGraphState(state);
  const keep=trial.fills.filter(entry=>!hids.has(entry.fill.h.hid));
  const keepsLocation=entry=>keepLocations || frozenIndices.has(entry.fill.i);
  const clocks=keep.map(entry=>[entry.fill.i,entry.fill.chunkIndex,
    entry.fit.placeStart,entry.fit.placeEnd,entry.fit.locId,keepsLocation(entry)]);
  resetPlacementStateFills(trial);
  // Protected neighbors are frozen, including venue. Replaying a partial route
  // with unforced fills can pick different locations before all neighbors are
  // present, then fail the retention check despite the old route still fitting.
  for(const entry of keep)commitPlacement(trial,
    keepsLocation(entry) ? {...entry.fill,locationId:entry.fit.locId} : entry.fill,entry.fit);
  if(!clocks.every(([i,chunk,start,end,loc,frozen])=>trial.fills.some(entry=>entry.fill.i===i
    && entry.fill.chunkIndex===chunk && entry.fit.placeStart===start
    && entry.fit.placeEnd===end && (!frozen || entry.fit.locId===loc))))return null;
  syncDayAgendaItemsFromFills(trial);
  return trial;
}

function fitFastLinkedGroup(state,group,settings,budget,leading = [],policy = null){
  const hids=new Set(group.keys());
  // This neighborhood handles one ordinary occurrence per item/date. Keep
  // separate-option repetitions and split/active sessions with their existing
  // occurrence-aware packing, rather than collapsing them to one row.
  if([...group.values()].some(c=>normalizeHabitScheduleOptions(c.h.scheduleOptions)
    .some(option=>habitScheduleOptionSameDayMode(option)==='separate')
    || state.fills.filter(entry=>entry.fill.i===c.i).length>1))return null;
  const base=fastLinkedGroupBase(state,hids);
  if(!base)return null;
  const frozen = base.fills.map(entry=>[entry.fill.i,entry.fill.chunkIndex,
    entry.fit.placeStart,entry.fit.placeEnd,entry.fit.locId]);
  const keepsClocks = trial=>frozen.every(([i,chunk,start,end,loc])=>trial.fills.some(entry=>
    entry.fill.i===i && entry.fill.chunkIndex===chunk && entry.fit.placeStart===start
      && entry.fit.placeEnd===end && entry.fit.locId===loc));
  const ordered = reorderAgendaItemsByOrderConstraints(
    [...group.values()].sort((a,b)=>Number(leading.includes(b.i))-Number(leading.includes(a.i))
      || compareScarcityThenPriority(a,b)),state.dayBase);
  // Keep a direct successor ahead of loose successors released by the same
  // predecessor (A -> B -> optional C, with B sometime before D).
  for(const edge of plannerOrderConstraintsForDay(state.dayBase)){
    if(edge.adjacency!=='direct')continue;
    const before=ordered.findIndex(c=>c.h.hid===edge.beforeHid);
    const after=ordered.findIndex(c=>c.h.hid===edge.afterHid);
    if(before<0 || after<=before+1)continue;
    const proposed=ordered.slice();
    proposed.splice(before+1,0,proposed.splice(after,1)[0]);
    const index=new Map(proposed.map((c,i)=>[c.h.hid,i]));
    if(plannerOrderConstraintsForDay(state.dayBase).every(e=>!index.has(e.beforeHid)
      || !index.has(e.afterHid) || index.get(e.beforeHid)<index.get(e.afterHid))){
      ordered.splice(0,ordered.length,...proposed);
    }
  }
  // These neighbors have no links; claim their narrow windows before the
  // flexible chain so its travel cannot strand a previously accepted row.
  ordered.sort((a,b)=>Number(leading.includes(b.i))-Number(leading.includes(a.i)));
  let frontier=[{state:base,cost:0}];
  for(const member of ordered){
    const next=[];
    for(const node of frontier){
      const seen=new Set();
      // Gap boundaries plus the normal scored choice retain minute precision.
      // Earliest probes keep hard weather checks but can override soft time
      // preferences when those preferences would strand the required partner.
      const probes=[null,...remainingPlacementGaps(node.state).slice(0,4)];
      for(const gap of probes){
        if(budget.linkRemaining <= 0)break;
        budget.linkRemaining--;
        const trial=cloneFastGraphState(node.state);
        const fill={h:member.h,i:member.i,priority:member.priority,scarcity:member.scarcity};
        if(policy && fastPathDefersMovable(member,trial,policy.candidates,
          policy.states.map(s=>s===state ? trial : s)))continue;
        const slots=trial.slots;
        if(gap)trial.slots=slots.map(slot=>({...slot,start:Math.max(slot.start,gap.start),
          end:Math.min(slot.end,gap.end)})).filter(slot=>slot.end>slot.start);
        const fit=tryPlaceOnDay(trial,fill,{settings,allowNetwork:false,earliestFromAnchor:Boolean(gap)});
        trial.slots=slots;
        if(!fit)continue;
        const key=`${fit.placeStart}:${fit.placeEnd}:${fit.locId || ''}`;
        if(seen.has(key))continue;
        seen.add(key);
        const clock=[fit.placeStart,fit.placeEnd,fit.locId];
        commitPlacement(trial,fill,fit);
        if(!keepsClocks(trial) || trial.usedMinutes>trial.totalMinutes+1e-6
          || fit.placeStart!==clock[0] || fit.placeEnd!==clock[1] || fit.locId!==clock[2])continue;
        const weather=weatherPenaltyForFit(fill,fit,trial,settings) || 0;
        const preference=weekPreferencePenalty(member.h,fit,trial,trial.registry);
        next.push({state:trial,cost:node.cost+weather+preference+(fit.placeStart-trial.startClock)/60000});
      }
    }
    next.sort((a,b)=>a.cost-b.cost);
    frontier=next.slice(0,2);
    if(!frontier.length)return null;
  }
  const accepted=frontier.find(node=>!persistentLinkViolationsForState(node.state).size);
  if(!accepted)return null;
  syncDayAgendaItemsFromFills(accepted.state);
  accepted.state.day.linkOmissions=(state.day.linkOmissions || []).filter(item=>!hids.has(item.subjectHid));
  return accepted.state;
}

// Before invariant cleanup removes a broken subject, try its small connected
// group atomically. Existing partners stay selected; absent OR anchors are not
// made mandatory. Fixed/active/planned/weather-locked endpoints stay frozen.
function repairFastLinkedGroups(states,candidates,settings,budget){
  if(!budget || budget.linkRemaining<=0)return;
  const byHid=new Map(candidates.map(c=>[c.h.hid,c]));
  const doing=typeof getDoingNow==='function' ? getDoingNow() : null;
  for(const state of states){
    const violations=persistentLinkViolationsForState(state);
    if(!violations.size)continue;
    const edges=plannerOrderConstraintsForDay(state.dayBase);
    const present=new Set(state.fills.map(entry=>entry.fill.h.hid));
    for(const hid of violations.keys()){
      if(budget.linkRemaining<=0)return;
      const root=byHid.get(hid);
      if(!root || !root.eligible.has(state.dayBase))continue;
      // A missing partner can be in the original eligibility set even
      // after a previous placement has restarted its cadence. Reject an
      // impossible insertion before spending any group probes.
      // A scarce partner's own due date or restricted weekday can still
      // require a keepup extra. A daily partner cannot do that every day.
      const missing = !present.has(hid);
      const scarceExtra = missing && root.h.type==='keepup' && sameDayScheduleLinks(root.h).some(link=>
        present.has(link.anchorHid) && scheduleLinkPartnerScarceOnDay(
          byHid.get(link.anchorHid)?.h,state.dayBase,state.weekday));
      if(missing && !scarceExtra){
        if(root.h.type==='task' && states.some(day=>day.fills.some(e=>e.fill.i===root.i)))continue;
        if(!candidateOccurrenceFitsOnDay(root,state,states))continue;
        // Only the next repetition can become too close. A later linked
        // extra may already be valid under its own partner's rules.
        const next = states.find(day=>day.dayBase>state.dayBase
          && (day.fills.some(e=>e.fill.i===root.i)
            || day.rows.some(row=>row.kind==='scheduled' && row.i===root.i)));
        if(next){
          const prior = candidatePriorOccurrence(root,state.dayBase,states);
          const minDays = rhythmCadenceGapDays(root.h,prior.offset+1)-habitEarlyWindowDays(root.h);
          if(next.dayBase < offsetCalendarDay(state.dayBase,minDays))continue;
        }
      }
      const group=new Map([[hid,root]]);
      for(const member of group.values()){
        for(const edge of edges){
          const other=edge.beforeHid===member.h.hid ? edge.afterHid
            : edge.afterHid===member.h.hid ? edge.beforeHid : null;
          if(other && present.has(other) && byHid.has(other))group.set(other,byHid.get(other));
        }
        if(group.size>4)break;
      }
      if(group.size<2 || group.size>4)continue;
      if([...group.values()].some(c=>c.h.breakable || c.pinned || !c.eligible.has(state.dayBase)
        || (doing && doing.hid===c.h.hid) || weatherLockedPlacement(c,state,settings)))continue;
      let trial=fitFastLinkedGroup(state,group,settings,budget);
      if(!trial && budget.linkRemaining>0){
        // A narrow unlinked meal/work session can occupy the chain's only
        // usable interval. Reopen at most two such neighbors, retaining both.
        const linked=new Set(edges.flatMap(e=>[e.beforeHid,e.afterHid]));
        const blockers=state.fills.filter(entry=>{
          const c=byHid.get(entry.fill.h.hid);
          return c && !linked.has(c.h.hid) && !c.h.breakable && !c.pinned
            && !mustPlaceCriticalOccurrence(c) && !(doing && doing.hid===c.h.hid)
            && !weatherLockedPlacement(c,state,settings);
        }).sort((a,b)=>a.fit.placeStart-b.fit.placeStart).slice(0,2);
        for(const entry of blockers)group.set(entry.fill.h.hid,byHid.get(entry.fill.h.hid));
        if(blockers.length)trial=fitFastLinkedGroup(state,group,settings,budget,blockers.map(entry=>entry.fill.i));
      }
      if(!trial)continue;
      applyPlacementState(state,trial);state.day.linkOmissions=trial.day.linkOmissions;
      budget.linkAccepted=(budget.linkAccepted || 0)+1;
    }
  }
}

// Insert an unplaced day-choice without rebuilding the week from scratch.
// Direct/graph insertion first; if the day is full, eject one movable to
// another eligible day so the new item can claim the gap.
function insertUnplacedFastGraphChoices(unplaced,candidates,states,settings,frozen,budget){
  let accepted = 0;
  const byIndex = new Map(candidates.map(c=>[c.i,c]));
  const canClaim = (c,state,trialStates)=>candidateOccurrenceFitsOnDay(c,state,trialStates)
    && !weatherShouldDeferCandidate(c,state,settings,trialStates)
    && clusterFlexPartnerPlacedForDay(c,state)
    && (requiredOccurrenceCanClaimDay(c,state,candidates)
      || !fastPathDefersMovable(c,state,candidates,trialStates));
  const placed = (idx)=>states.some(state=>state.rows.some(row=>row.breakableStart && row.i===idx)
    || (state.fills || []).some(entry=>entry && entry.fill && entry.fill.i === idx));
  for(const c of unplaced){
    if(budget.remaining <= 0)break;
    if(!c || placed(c.i))continue;
    const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
    for(const state of states){
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      if(budget.remaining <= 0)break;
      budget.remaining--;
      if(!canClaim(c,state,states))continue;
      // Leave room for cross-day ejection if the keep-all day search fails.
      const localBudget={remaining:Math.min(96,budget.remaining),searches:0,accepted:0};
      const before=localBudget.remaining;
      const proposal = fastGraphPlacement(state,fill,{settings,allowNetwork:false},
        candidates,states,localBudget);
      budget.remaining-=before-localBudget.remaining;
      budget.searches+=localBudget.searches;
      budget.accepted+=localBudget.accepted;
      if(!proposal)continue;
      if(proposal.replacement)applyPlacementState(state,proposal.replacement);
      else commitPlacement(state,fill,proposal.fit);
      state.day.agendaItems.push({
        h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity,locationId:proposal.fit.locId
      });
      accepted += 1;
      break;
    }
    if(placed(c.i))continue;
    let parked = false;
    for(const state of states){
      if(parked || budget.remaining <= 0)break;
      if(c.eligible && !c.eligible.has(state.dayBase))continue;
      const windows = fillDayWindows(c.h,state.dayBase,state.seedLocId) || [];
      const overlap = entry=>windows.reduce((sum,w)=>sum
        + Math.max(0,Math.min(w.end,entry.fit.placeEnd)-Math.max(w.start,entry.fit.placeStart)),0);
      const counts = new Map();
      for(const entry of state.fills)counts.set(entry.fill.i,(counts.get(entry.fill.i) || 0)+1);
      const victims = (state.fills || []).filter(entry=>{
        const vc = byIndex.get(entry && entry.fill && entry.fill.i);
        return vc && !frozen(vc) && isMovableWeekCandidate(vc,state.dayBase)
          // Repeated same-day options belong to the occurrence-aware packer.
          && counts.get(vc.i)===1;
      }).map(entry=>({entry,overlap:overlap(entry)}))
        .sort((a,b)=>b.overlap-a.overlap || a.entry.fill.i-b.entry.fill.i)
        .slice(0,4).map(item=>item.entry);
      // Bounded augmenting neighborhoods: four singles, then six pairs.
      // Pairs are needed when neither neutral single move opens a long slot.
      const groups = victims.map(v=>[v]);
      for(let i=0;i<victims.length;i++)for(let j=i+1;j<victims.length;j++){
        groups.push([victims[i],victims[j]]);
      }
      for(const group of groups){
        if(budget.remaining <= 0)break;
        budget.remaining--;
        // Preserve every neighbor's clock, chunk and venue, including active,
        // linked and daily-breakable work. Never mutate the incumbent on failure.
        const rebuilt = fastLinkedGroupBase(state,new Set(group.map(v=>v.fill.h.hid)));
        if(!rebuilt)continue;
        const trialStates=states.map(day=>day===state ? rebuilt : day);
        if(!canClaim(c,rebuilt,trialStates))continue;
        const uFit = tryPlaceOnDay(rebuilt,fill,{settings,allowNetwork:false});
        if(!uFit)continue;
        commitPlacement(rebuilt,fill,uFit);
        // Depth at most two; destination alternatives share the same probe cap.
        const moved=new Set(group.map(v=>v.fill.i));
        const retainsNeighbors=week=>states.every((day,d)=>day.fills.every(entry=>
          (day===state && moved.has(entry.fill.i)) || week[d].fills.some(next=>
            next.fill.i===entry.fill.i && next.fill.chunkIndex===entry.fill.chunkIndex
            && next.fit.placeStart===entry.fit.placeStart && next.fit.placeEnd===entry.fit.placeEnd
            && next.fit.locId===entry.fit.locId)));
        const park = (index,week)=>{
          if(index===group.length)return retainsNeighbors(week) ? week : null;
          const vc=byIndex.get(group[index].fill.i);
          const vFill={...group[index].fill};
          for(let d=0;d<week.length;d++){
            const other=week[d];
            if(other.dayBase===state.dayBase || !vc.eligible.has(other.dayBase)
              || other.placed.has(vc.i))continue;
            if(budget.remaining <= 0)return null;
            budget.remaining--;
            if(!canClaim(vc,other,week))continue;
            // Initial eligibility already includes early-window permission.
            // Subsequent occurrences must retain their raw cadence spacing.
            if(vc.h.type!=='task'){
              let last=null,offset=0,valid=true;
              for(const day of week){
                if(day!==other && !day.fills.some(e=>e.fill.i===vc.i))continue;
                if(offset>0 && !rhythmEligibleOnDay(vc.h,last,day.dayBase,day.weekday,offset)){
                  valid=false;break;
                }
                last=day.dayBase;offset++;
              }
              if(!valid)continue;
            }
            const destination=cloneFastGraphState(other);
            const fit=tryPlaceOnDay(destination,vFill,{settings,allowNetwork:false});
            if(!fit)continue;
            commitPlacement(destination,vFill,fit);
            const next=week.slice();next[d]=destination;
            const result=park(index+1,next);
            if(result)return result;
          }
          return null;
        };
        const result=park(0,trialStates);
        if(!result || !fastGraphReplayRetainsWork(states,result,candidates))continue;
        for(let d=0;d<states.length;d++)if(result[d]!==states[d]){
          syncDayAgendaItemsFromFills(result[d]);
          applyPlacementState(states[d],result[d]);
        }
        accepted++;
        parked=true;
        break;
      }
    }
  }
  return accepted;
}

// Week graph: vertices are complete feasible weeks plus a set of day-choice
// decisions. An edge changes one candidate's first day and rebuilds the WHOLE
// week, including cadence, links, reservations, splits and travel. A small beam
// retains neutral/worse intermediate weeks so two decisions can improve jointly.
function improveFastGraphWeek(candidates,states,seeds,settings,options = {}){
  const diagnostics = {evaluated:0,accepted:0,depth:0,budgetExhausted:false};
  if(states.length < 2)return diagnostics;
  const byIndex = new Map(candidates.map(c=>[c.i,c]));
  const linked = new Set();
  for(const state of states)for(const edge of plannerOrderConstraintsForDay(state.dayBase) || []){
    linked.add(edge.beforeHid); linked.add(edge.afterHid);
  }
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  const frozenIds = new Set(candidates.filter(c=>c.pinned || linked.has(c.h.hid)
    || (doing && doing.hid === c.h.hid)
    || states.some(state=>typeof weatherLockedPlacement === 'function'
      && weatherLockedPlacement(c,state,settings))).map(c=>c.i));
  const frozen = c=>frozenIds.has(c.i);
  const choices = candidates.filter(c=>isDayChoosingWeekCandidate(c)
    && c.eligible.size > 1 && !frozen(c));
  // Whole-week rebuilds are for recovering an unplaced day-choice, not for
  // retiming work that already has a feasible home. On a full backup the 24
  // rebuilds cost ~2s and accept nothing once venues are enumerated.
  const placedIds = new Set();
  for(const state of states){
    for(const row of state.rows || [])if(row.breakableStart)placedIds.add(row.i);
    for(const entry of state.fills || []){
      if(entry && entry.fill && entry.fill.i != null)placedIds.add(entry.fill.i);
    }
  }
  const unplacedPinned = candidates.filter(c=>c && c.pinned && !placedIds.has(c.i));
  // A single eligible day is precisely the occurrence that cannot wait.
  // It cannot choose a different day itself, but repair can move its blocker.
  const unplacedChoices = candidates.filter(c=>isDayChoosingWeekCandidate(c)
    && !frozen(c) && !placedIds.has(c.i));
  if(!unplacedChoices.length && !unplacedPinned.length)return diagnostics;
  // Residual whole-week rebuilds only run when a cheap insert/eject left a
  // day-choice unplaced. Eight evaluations keep a large week under a second.
  const maxEvaluations = Math.max(0,Math.min(8,options.maxEvaluations ?? 8));
  if(maxEvaluations <= 0)return diagnostics;
  const insertBudget = {remaining:192,searches:0,accepted:0};
  diagnostics.accepted += insertUnplacedFastGraphChoices(
    unplacedPinned.concat(unplacedChoices),candidates,states,settings,frozen,insertBudget);
  const stillUnplaced = unplacedChoices.filter(c=>
    !states.some(state=>(state.fills || []).some(entry=>entry && entry.fill && entry.fill.i === c.i)));
  if(!stillUnplaced.length)return diagnostics;
  // Full-week rebuilds recover tight crafted puzzles. On a real-sized week they
  // replay the whole horizon and still miss infeasible leftovers; skip them.
  if(candidates.length > 16)return diagnostics;
  const origin = states[0].dayBase;
  const weights = resolveAgendaScoreWeights(settings);
  const summarize = week=>{
    // Score the same reconciled routes that will be published, including
    // return legs and location-chain optimization.
    for(const state of week)finalizePlacementRows(state);
    const retained = new Map();
    const fixed = [];
    let count = 0, minutes = 0, cost = (weights.travel || 0) * weekTravelSecondsFromStates(week) / 60, context = 0;
    for(const state of week)for(const entry of state.fills){
      const c = byIndex.get(entry.fill.i);
      if(!c)continue;
      const duration = fillDurationMinutes(entry.fill);
      // Daily work is an obligation on that particular date. Sparse work can
      // change date but cannot lose an occurrence/minute already in the plan.
      const daily = c.h.type !== 'task' && (Number(c.h.target) <= 1
        || (typeof rhythmFillsEveryEligibleDay === 'function' && rhythmFillsEveryEligibleDay(c.h)));
      const key = `${c.i}:${daily ? state.dayBase : 'week'}`;
      retained.set(key,(retained.get(key) || 0) + (c.h.breakable ? duration : 1));
      if(frozen(c))fixed.push(`${state.dayBase}:${c.i}:${entry.fit.placeStart}:${entry.fit.placeEnd}:${entry.fit.locId || ''}`);
      if(!c.h.breakable)count += 1;
      minutes += duration;
      // Within-day clock pressure is smaller than a whole-day postponement.
      // Otherwise moving a late-afternoon item to tomorrow morning looks ASAP.
      const delay = (weights.day || 0) * flexAwareDayPenalty(c.h,
        Math.round((state.dayBase-origin)/86400000),c.urgency,c.pinned,c.pinnedDay,state.dayBase)
        + (weights.asap || 0) / 8 * (entry.fit.placeEnd-state.startClock)/3600000;
      // Splitting work must not multiply its completion/day cost.
      const portion = c.h.breakable ? duration / Math.max(1,Number(c.h.durationMinutes) || duration) : 1;
      cost += portion * (delay + (typeof weatherPenaltyForFit === 'function'
        ? weatherPenaltyForFit(entry.fill,entry.fit,state,settings) : 0));
      context += portion * (6 - Math.min(5,Math.max(0,c.priority)) + c.urgency/100) * delay
        + (weights.preference || 0) * weekPreferencePenalty(c.h,entry.fit,state,state.registry);
    }
    return {retained,fixed:fixed.sort().join('|'),rank:[-count,-minutes,cost,context]};
  };
  const compare = (a,b)=>{
    for(let i=0;i<a.rank.length;i++)if(Math.abs(a.rank[i]-b.rank[i])>1e-6)return a.rank[i]-b.rank[i];
    return 0;
  };
  const baseline = summarize(states);
  const preserves = summary=>summary.fixed === baseline.fixed
    && [...baseline.retained].every(([key,value])=>(summary.retained.get(key) || 0) >= value-1e-6);
  let best = {states,summary:baseline,decisions:new Map()};
  let frontier = [best];
  const seen = new Set(['']);
  const maxDepth = Math.max(0,Math.min(3,options.maxDepth ?? 3));
  for(let depth=0;depth<maxDepth && diagnostics.evaluated<maxEvaluations;depth++){
    const next = [];
    const branches = frontier.map(node=>{
      const moves = [];
      for(const c of choices){
        if(node.decisions.has(c.i))continue;
        const source = node.states.find(state=>state.fills.some(entry=>entry.fill.i === c.i));
        for(const target of node.states){
          if(!c.eligible.has(target.dayBase) || source === target)continue;
          // Rank promising edges: moving earlier or freeing a crowded day.
          const pressure = source ? source.usedMinutes/Math.max(1,source.totalMinutes) : 1;
          const room = 1-target.usedMinutes/Math.max(1,target.totalMinutes);
          const earlier = source && target.dayBase < source.dayBase ? 1 : 0;
          moves.push({c,target,score:earlier + pressure + room});
        }
      }
      moves.sort((a,b)=>b.score-a.score || a.c.i-b.c.i || a.target.dayBase-b.target.dayBase);
      return {node,moves};
    });
    let layerEvaluations = 0;
    while(layerEvaluations<8 && diagnostics.evaluated<maxEvaluations && branches.some(branch=>branch.moves.length)){
      for(const branch of branches){
        if(layerEvaluations>=8 || diagnostics.evaluated>=maxEvaluations)break;
        const move = branch.moves.shift();
        if(!move)continue;
        const decisions = new Map(branch.node.decisions);
        decisions.set(move.c.i,move.target.dayBase);
        const key = [...decisions].sort((a,b)=>a[0]-b[0]).map(pair=>pair.join(':')).join('|');
        if(seen.has(key))continue;
        seen.add(key);
        layerEvaluations++; diagnostics.evaluated++;
        const trial = seeds.map(cloneFastGraphState);
        const trialCandidates = candidates.map(c=>({...c,eligible:new Set(c.eligible)}));
        assignWeekCandidatesByPlacement(trialCandidates,trial,settings,collectLocationHints(branch.node.states),
          {remaining:48,searches:0,accepted:0},decisions);
        placeAdditionalSameDayOccurrences(trialCandidates,trial,settings);
        const summary = summarize(trial);
        const node = {states:trial,summary,decisions,candidates:trialCandidates};
        // Keep intermediate vertices even if they lose work. Only a complete,
        // improvement-only replacement may be published to the caller.
        next.push(node);
        if(preserves(summary) && compare(summary,best.summary)<0
          && fastGraphReplayRetainsWork(states,trial,candidates)){
          best = node; diagnostics.accepted++;
        }
      }
    }
    if(!next.length)break;
    diagnostics.depth = depth+1;
    next.sort((a,b)=>compare(a.summary,b.summary));
    frontier = next.slice(0,3);
  }
  diagnostics.budgetExhausted = diagnostics.evaluated >= maxEvaluations;
  if(best.states !== states){
    for(let i=0;i<states.length;i++){
      applyPlacementState(states[i],best.states[i]);
      states[i].day.linkOmissions = (best.states[i].day.linkOmissions || []).map(item=>({...item}));
    }
    for(const c of best.candidates)byIndex.get(c.i).unplacedOccurrenceCount = c.unplacedOccurrenceCount;
  }
  return diagnostics;
}

// Selection repair for a congested day's independent daily occurrences.
// Unlike keep-all insertion, partial paths may choose a different subset. Day
// choices, fractional/sparse cadence, split pools and linked groups stay with
// their existing orchestrators. No full-week rebuild or coarse clock rounding.
function improveFastGraphDaySelections(candidates,states,settings,options = {}){
  const maxProbes = Math.max(0,Math.min(1024,options.maxProbes == null ? 768 : options.maxProbes));
  const diagnostics = {probes:0,accepted:0,budgetExhausted:false};
  if(!maxProbes)return diagnostics;
  const doing = typeof getDoingNow === 'function' ? getDoingNow() : null;
  const byIndex = new Map(candidates.map(c=>[c.i,c]));
  const quality = state=>{
    const priority = Array(6).fill(0);
    let weather = 0;
    for(const entry of state.fills){
      const c = byIndex.get(entry.fill.i);
      priority[c ? c.priority : effectivePriority(entry.fill.h)] += entry.fit.durMin;
      weather += typeof weatherPenaltyForFit === 'function'
        ? weatherPenaltyForFit(entry.fill,entry.fit,state,settings) || 0 : 0;
    }
    for(let i=1;i<6;i++)priority[i] += priority[i-1];
    return {priority,weather,travel:dayRouteCostSeconds(state)};
  };
  const compare = (a,b)=>{
    for(let i=0;i<6;i++)if(a.priority[i] !== b.priority[i])return b.priority[i]-a.priority[i];
    return a.weather-b.weather || a.travel-b.travel;
  };
  for(const state of states){
    if(diagnostics.probes >= maxProbes)break;
    const linked = new Set();
    for(const edge of plannerOrderConstraintsForDay(state.dayBase) || []){
      linked.add(edge.beforeHid);linked.add(edge.afterHid);
    }
    const independent = c=>c && c.h && !c.h.breakable && c.h.type !== 'task'
      && Number(c.h.target) === 1 && !linked.has(c.h.hid)
      && !(doing && doing.hid === c.h.hid) && !c.pinned
      && !fillIsPlannedOnDay(c.h,state.dayBase,settings)
      && !(typeof weatherLockedPlacement === 'function' && weatherLockedPlacement(c,state,settings));
    const present = new Set(state.fills.map(entry=>entry.fill.i));
    const missing = candidates.filter(c=>independent(c) && !present.has(c.i)
      && c.eligible.has(state.dayBase) && candidateMatchesPinnedDay(c,state));
    if(!missing.length)continue;
    const optional = state.fills.filter(entry=>{
      const c = byIndex.get(entry.fill.i);
      return independent(c) && !mustPlaceCriticalOccurrence(c);
    });
    if(!optional.length)continue;
    // Reopen the blockers closest to the missing windows; the rest retain
    // exact clocks. The candidate cap is per neighborhood, not per whole week.
    const missingWindows = missing.flatMap(c=>fillDayWindows(c.h,state.dayBase,state.seedLocId) || []);
    const distance = entry=>missingWindows.length ? Math.min(...missingWindows.map(w=>
      Math.max(0,w.start-entry.fit.placeEnd,entry.fit.placeStart-w.end))) : 0;
    optional.sort((a,b)=>distance(a)-distance(b) || a.fill.i-b.fill.i);
    const moving = optional.slice(0,8);
    const movingIds = new Set(moving.map(entry=>entry.fill.i));
    const fixed = state.fills.filter(entry=>!movingIds.has(entry.fill.i));
    const pool = moving.map(entry=>byIndex.get(entry.fill.i)).concat(missing.slice(0,4));
    const base = cloneFastGraphState(state);
    resetPlacementStateFills(base);base.day.agendaItems = [];
    for(const entry of fixed)commitPlacement(base,{...entry.fill},{...entry.fit});
    const frozenClocksFit = trial=>fixed.every(entry=>trial.fills.some(other=>
      other.fill.i === entry.fill.i && other.fill.chunkIndex === entry.fill.chunkIndex
      && other.fit.placeStart === entry.fit.placeStart && other.fit.placeEnd === entry.fit.placeEnd
      && other.fit.locId === entry.fit.locId));
    if(!frozenClocksFit(base))continue;
    const before = quality(state);
    let best = null;
    let frontier = [{state:base,pending:pool,quality:quality(base),key:''}];
    const dayLimit = Math.min(maxProbes,diagnostics.probes+384);
    for(let depth=0;depth<pool.length && diagnostics.probes<dayLimit;depth++){
      const next = [],seen = new Set();
      for(const node of frontier){
        for(const c of node.pending){
          if(diagnostics.probes >= dayLimit)break;
          diagnostics.probes++;
          const trial = cloneFastGraphState(node.state);
          const fill = {h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
          const fit = tryPlaceOnDay(trial,fill,{settings,allowNetwork:false});
          if(!fit)continue;
          const clocks = trial.fills.map(entry=>[entry,entry.fit.placeStart,entry.fit.placeEnd,entry.fit.locId]);
          const proposed = [fit.placeStart,fit.placeEnd,fit.locId];
          commitPlacement(trial,fill,fit);
          if(fit.placeStart !== proposed[0] || fit.placeEnd !== proposed[1] || fit.locId !== proposed[2])continue;
          if(clocks.some(([entry,start,end,loc])=>entry.fit.placeStart!==start
            || entry.fit.placeEnd!==end || entry.fit.locId!==loc))continue;
          if(!frozenClocksFit(trial) || trial.usedMinutes>trial.totalMinutes+1e-6)continue;
          const key = trial.fills.map(entry=>`${entry.fill.i}:${entry.fit.placeStart}:${entry.fit.locId || ''}`).sort().join('|');
          if(seen.has(key))continue;
          seen.add(key);
          const score = quality(trial);
          // More work wins before soft route/weather preferences. Every
          // priority prefix is still preserved, so extra low-priority minutes
          // cannot purchase a lost urgent occurrence.
          if(score.priority[5]>before.priority[5]+1e-6
            && score.priority.every((minutes,i)=>minutes>=before.priority[i]-1e-6)
            && (!best || compare(score,best.quality)<0))best = {state:trial,quality:score};
          next.push({state:trial,pending:node.pending.filter(other=>other!==c),quality:score,key});
        }
      }
      next.sort((a,b)=>compare(a.quality,b.quality) || (a.key<b.key?-1:a.key>b.key?1:0));
      frontier = next.slice(0,8);
      if(!frontier.length)break;
    }
    if(best){
      syncDayAgendaItemsFromFills(best.state);
      applyPlacementState(state,best.state);
      diagnostics.accepted++;
    }
  }
  diagnostics.budgetExhausted = diagnostics.probes>=maxProbes;
  return diagnostics;
}

// A transfer may need to reopen a direct neighbor already placed today (A ->
// B -> C, with C claimed before A/B). Follow present endpoints in either link
// direction, without inventing absent OR partners. Sparse occurrences move;
// daily occurrences retain their source date and fill today's missing rep.
function fastTodayLinkedChoice(c,today,source,candidates,states,settings,budget){
  const byHid=new Map(candidates.map(item=>[item.h.hid,item]));
  const present=state=>new Set(state.fills.map(e=>e.fill.h.hid));
  const todayHids=present(today),sourceHids=present(source);
  const edges=plannerOrderConstraintsForDay(today.dayBase);
  const group=new Map([[c.h.hid,c]]);
  for(const member of group.values()){
    for(const edge of edges){
      if(edge.adjacency!=='direct' && !edge.requiresPair)continue;
      const other=edge.beforeHid===member.h.hid ? edge.afterHid
        : edge.afterHid===member.h.hid ? edge.beforeHid : null;
      if(other && byHid.has(other) && (todayHids.has(other) || sourceHids.has(other)))
        group.set(other,byHid.get(other));
    }
    if(group.size>4)return null;
  }
  if(group.size<2)return null;
  const doing=typeof getDoingNow==='function' ? getDoingNow() : null;
  const moved=new Set();
  for(const member of group.values()){
    if(member.h.breakable || member.pinned || !member.eligible.has(today.dayBase)
      || !candidateMatchesPinnedDay(member,today)
      || mustPlaceCriticalOccurrence(member)
      || (doing && doing.hid===member.h.hid)
      || states.some(s=>weatherLockedPlacement(member,s,settings)))return null;
    if(todayHids.has(member.h.hid))continue;
    if(!isIndependentDailyOccurrence(member)){
      // Only the first sparse/task occurrence can transfer. A subject whose
      // earlier cycle is elsewhere cannot be borrowed from this source date.
      const first=states.find(s=>s.fills.some(e=>e.fill.i===member.i));
      if(first!==source)return null;
      let last=today.dayBase,offset=1;
      for(const s of states){
        if(s.dayBase<=source.dayBase || !s.fills.some(e=>e.fill.i===member.i))continue;
        // Existing must-do build reps can be closer than the ordinary rhythm
        // (including beside an open reduce partner). Keep those real pairs;
        // eligibility alone must not invent an extra rep on an empty date.
        const linkedRep=member.h.type==='keepup' && rhythmFlexAllowsDay(member.h,last,s.dayBase,offset)
          && sameDayScheduleLinks(member.h).some(link=>
          s.fills.some(e=>e.fill.h.hid===link.anchorHid)
            || scheduleAnchorCommitForDay(link.anchorHid,s.dayBase));
        if(member.h.type!=='task' && !rhythmEligibleOnDay(member.h,last,s.dayBase,s.weekday,offset)
          && !linkedRep)return null;
        last=s.dayBase;offset++;
      }
      moved.add(member.h.hid);
    }
    if(weatherShouldDeferCandidate(member,today,settings,states))return null;
  }
  const later=fastLinkedGroupBase(source,moved);
  if(!later)return null;
  const earlierBase=fastLinkedGroupBase(today,new Set(group.keys()));
  if(!earlierBase)return null;
  // Test reservation policy without the group's existing rows counted twice.
  for(const member of group.values())if(!todayHids.has(member.h.hid)
    && fastPathDefersMovable(member,earlierBase,candidates,states))return null;
  const linkBudget={linkRemaining:budget.remaining};
  const earlier=fitFastLinkedGroup(today,group,settings,linkBudget,[],{candidates,states});
  budget.remaining=linkBudget.linkRemaining;
  return earlier ? {earlier,later,group:new Set(group.keys()),moved} : null;
}

// A packed week can still leave useful time today unused. Recover the first
// day-choice or a missing linked daily rep without rebuilding the week.
// Every existing occurrence stays. More work wins first; equal-work choices
// compare soft weather, travel and saved delay in the shared placement score.
function improveFastGraphTodayChoices(candidates,states,settings,options={}){
  const limit=Math.min(96,Math.max(0,options.maxProbes || 0));
  const budget={remaining:limit,searches:0,accepted:0};
  const diagnostics={probes:0,accepted:0};
  if(!limit || states.length<2)return diagnostics;
  const today=states[0];
  const linked=new Set(states.flatMap(s=>plannerOrderConstraintsForDay(s.dayBase)
    .flatMap(e=>[e.beforeHid,e.afterHid])));
  const doing=typeof getDoingNow==='function' ? getDoingNow() : null;
  const byIndex=new Map(candidates.map(c=>[c.i,c]));
  const protectedPlacement=(state,e,reopened=new Set())=>{
    const c=byIndex.get(e.fill.i);
    return c?.pinned || (linked.has(e.fill.h.hid) && !reopened.has(e.fill.h.hid))
      || (doing && doing.hid===e.fill.h.hid)
      || weatherLockedPlacement(e.fill,state,settings);
  };
  const retainsClocks=(before,after,all=false,reopened=new Set(),allowVenueChanges=false)=>before.fills.every(e=>{
    const protectedEntry=protectedPlacement(before,e,reopened);
    const frozen=all || protectedEntry;
    return !frozen || after.fills.some(n=>n.fill.i===e.fill.i
      && n.fill.chunkIndex===e.fill.chunkIndex && n.fit.placeStart===e.fit.placeStart
      && n.fit.placeEnd===e.fit.placeEnd
      && (allowVenueChanges && !protectedEntry || n.fit.locId===e.fit.locId));
  });
  const addsLinkViolation=(before,after)=>{
    const known=persistentLinkViolationsForState(before);
    return [...persistentLinkViolationsForState(after)].some(([hid,reason])=>known.get(hid)!==reason);
  };
  const weights=resolveAgendaScoreWeights(settings);
  const clockRouteCost=state=>{
    let cost=(weights.travel || 0)*dayRouteCostSeconds(state)/60;
    for(const e of state.fills){
      const c=byIndex.get(e.fill.i);
      if(!c)continue;
      const offset=Math.round((state.dayBase-today.dayBase)/86400000);
      const portion=e.fill.h.breakable
        ? fillDurationMinutes(e.fill)/Math.max(1,Number(e.fill.h.durationMinutes) || 1) : 1;
      cost+=portion*scoreAgendaPlacement({
        dayOffsetPenalty:flexAwareDayPenalty(c.h,offset,c.urgency,c.pinned,c.pinnedDay,state.dayBase),
        // Waiting until a later date is also waiting past today's clock. Use
        // the shared capped ASAP term, rather than making any extra trip a veto.
        asapDelayMin:(e.fit.placeStart-today.startClock)/60000,urgency:c.urgency,
        weatherPenalty:weatherPenaltyForFit(e.fill,e.fit,state,settings) || 0
      },weights);
    }
    return cost;
  };
  const choices=candidates.filter(c=>(isDayChoosingWeekCandidate(c)
      || (isIndependentDailyOccurrence(c) && linked.has(c.h.hid)))
    && c.eligible.has(today.dayBase) && !today.fills.some(e=>e.fill.i===c.i) && !c.pinned
    && !(doing && doing.hid===c.h.hid)
    && !states.some(s=>weatherLockedPlacement(c,s,settings)))
    .sort((a,b)=>a.priority-b.priority || b.urgency-a.urgency || a.i-b.i);
  for(const c of choices){
    if(budget.remaining<=0)break;
    const source=states.find(s=>s.fills.some(e=>e.fill.i===c.i));
    if(!source || source===today)continue;
    if(linked.has(c.h.hid)){
      const proposal=fastTodayLinkedChoice(c,today,source,candidates,states,settings,budget);
      if(!proposal)continue;
      const {earlier,later,group,moved}=proposal;
      reconcileCommittedTravel(earlier);reconcileCommittedTravel(later);
      const keep={...source,fills:source.fills.filter(e=>!moved.has(e.fill.h.hid))};
      if(earlier.usedMinutes>earlier.totalMinutes+1e-6
        || !retainsClocks(today,earlier,false,group) || !retainsClocks(keep,later,true)
        || addsLinkViolation(today,earlier) || addsLinkViolation(source,later))continue;
      const trial=states.map(s=>s===today ? earlier : s===source ? later : s);
      if(!fastGraphReplayRetainsWork(states,trial,candidates))continue;
      const addsOccurrence=earlier.fills.length+later.fills.length>today.fills.length+source.fills.length;
      if(!addsOccurrence && clockRouteCost(earlier)+clockRouteCost(later)
        >=clockRouteCost(today)+clockRouteCost(source)-1e-6)continue;
      applyPlacementState(today,earlier);applyPlacementState(source,later);
      today.day.linkOmissions=earlier.day.linkOmissions;
      diagnostics.accepted++;
      continue;
    }
    const fill={h:c.h,i:c.i,priority:c.priority,scarcity:c.scarcity};
    const work=today.fills.reduce((sum,e)=>sum+fillDurationMinutes(e.fill),0);
    if(work+fillDurationMinutes(fill)>today.totalMinutes)continue;
    if(weatherShouldDeferCandidate(c,today,settings,states)
      || fastPathDefersMovable(c,today,candidates,states)
      || !clusterFlexPartnerPlacedForDay(c,today))continue;
    // Only move the first occurrence; retain all subsequent cadence cycles.
    if(c.h.type!=='task'){
      let last=today.dayBase,offset=1,valid=true;
      for(const s of states){
        if(s.dayBase<=source.dayBase || !s.fills.some(e=>e.fill.i===c.i))continue;
        if(!rhythmEligibleOnDay(c.h,last,s.dayBase,s.weekday,offset)){
          valid=false;break;
        }
        last=s.dayBase;offset++;
      }
      if(!valid)continue;
    }
    // The source keeps every other clock. Its unprotected venues may follow
    // the cheaper route after the errand leaves; freezing those venues can
    // retain the old detour and incorrectly reject an otherwise neutral move.
    const frozenIndices=new Set(source.fills.filter(e=>protectedPlacement(source,e)).map(e=>e.fill.i));
    const later=fastLinkedGroupBase(source,new Set([c.h.hid]),{keepLocations:false,frozenIndices});
    if(!later)continue;
    reconcileCommittedTravel(later);
    const keep={...source,fills:source.fills.filter(e=>e.fill.i!==c.i)};
    if(!retainsClocks(keep,later,true,new Set(),true) || addsLinkViolation(source,later))continue;
    const originalCost=clockRouteCost(today)+clockRouteCost(source);
    const laterCost=clockRouteCost(later);
    const acceptEarlier=earlier=>{
      reconcileCommittedTravel(earlier);
      if(earlier.usedMinutes>earlier.totalMinutes+1e-6
        || !retainsClocks(today,earlier) || addsLinkViolation(today,earlier))return false;
      const trial=states.map(s=>s===today ? earlier : s===source ? later : s);
      if(!fastGraphReplayRetainsWork(states,trial,candidates))return false;
      // This transfer retains the same weekly work. Soft weather may yield
      // to a worthwhile timing/route gain, but an inferior total score waits.
      return clockRouteCost(earlier)+laterCost<originalCost-1e-6;
    };
    // Count the direct probe as well as all graph edges against the same cap.
    budget.remaining--;
    const proposal=fastGraphPlacement(today,fill,{settings,allowNetwork:false,acceptState:acceptEarlier},
      candidates,states,budget);
    if(!proposal)continue;
    const earlier=proposal.replacement || cloneFastGraphState(today);
    if(!proposal.replacement)commitPlacement(earlier,fill,{...proposal.fit});
    if(!acceptEarlier(earlier))continue;
    syncDayAgendaItemsFromFills(earlier);
    applyPlacementState(today,earlier);applyPlacementState(source,later);
    diagnostics.accepted++;
  }
  diagnostics.probes=limit-budget.remaining;
  return diagnostics;
}
