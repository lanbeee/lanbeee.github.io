// Shared by Home and native snapshots. Send only changes in the card's
// symbol so a watch can advance without running the planner.
function agendaStatusChanges(row,h){
  const chunkMinutes = h?.breakable && row.chunkIndex != null && Number.isFinite(row.chunkMinutes)
    ? Math.round(row.chunkMinutes) : null;
  const dropAt = Number(row.dropAt);
  const warningMin = typeof AGENDA_DROP_WARNING_MINUTES === 'number' ? AGENDA_DROP_WARNING_MINUTES : 15;
  const warning = dropAt - warningMin * 60000;
  const points = [0];
  if(Number.isFinite(dropAt) && dropAt > 0)points.push(warning,dropAt);
  let win = null;
  if(h && typeof hasTimeWindow === 'function' && hasTimeWindow(h)){
    const dayBase = typeof dayStart === 'function' ? dayStart(row.start) : row.start;
    win = typeof fillTimeWindow === 'function' ? fillTimeWindow(h,dayBase) : null;
    if(typeof hasHabitScheduleOptions === 'function' && hasHabitScheduleOptions(h)
      && typeof fillDayWindows === 'function'){
      const windows = fillDayWindows(h,dayBase) || [];
      win = windows.find(item=>row.start >= item.start && row.start < item.end)
        || windows.find(item=>item.start >= row.start)
        || null;
    }
  }
  const sessionMin = chunkMinutes != null
    ? chunkMinutes
    : (typeof clampDuration === 'function' ? clampDuration(h?.durationMinutes) : Math.max(1,Number(h?.durationMinutes) || 30));
  const sessionMs = Math.max(0,sessionMin) * 60000;
  const closingMs = Math.max(sessionMs,45 * 60000);
  if(win)points.push(win.start,Math.max(win.start,win.end-closingMs));
  const changes = [];
  for(const at of points.sort((a,b)=>a-b)){
    const state = at >= warning && at < dropAt ? 'dropping'
      : !win ? 'anytime' : at < win.start ? 'later'
      : at >= win.end-closingMs ? 'closing' : 'suggested';
    if(changes.at(-1)?.state !== state)changes.push({at,state});
  }
  return {changes,opens:win?.start};
}

// Project the existing home forecast. Keep coordinates, saved places and
// planner IDs out of the widget and Watch payload.
function nativeForecast(settings,days,now){
  const context=settings?._weatherContext;
  if(!context?.weeklyFetchedAt || typeof weatherDaySummary!=='function')return [];
  const fahrenheit=weatherUsesFahrenheit(settings);
  const temp=c=>Math.round(fahrenheit ? c*1.8+32 : c);
  const result=[],date=new Date(now);
  date.setHours(0,0,0,0);
  for(let i=0;i<7;i++){
    const start=date.getTime();
    date.setDate(date.getDate()+1);
    const end=date.getTime(),summary=weatherDaySummary(context,start,settings,now);
    if(!summary || !Number.isFinite(summary.low) || !Number.isFinite(summary.high))continue;
    const day=days.find(d=>d.start===start && d.ready);
    const hours=[];
    if(i<2)for(const s of context.samples || []){
      if(!(s.ts>=start && s.ts<end) || !Number.isFinite(s.temperature_2m))continue;
      if(hours.length && s.ts-hours.at(-1).at<3600000)continue;
      const condition=Number.isFinite(s.weather_code)?weatherCodePresentation(s.weather_code):summary.condition;
      hours.push({at:s.ts,temp:temp(s.temperature_2m),tone:condition.tone,label:condition.label,
        chance:Number.isFinite(s.precipitation_probability)?Math.round(s.precipitation_probability):null});
    }
    result.push({start,end,expires:summary.fetchedAt+WEATHER_FORECAST_MAX_AGE_MS,
      city:summary.cityName.slice(0,40),low:temp(summary.low),high:temp(summary.high),
      tone:summary.condition.tone,label:summary.condition.label,hours,
      chance:Number.isFinite(summary.precipitationChance)?Math.round(summary.precipitationChance):null,
      tasks:day ? day.progress.total-day.progress.done : null,
      trips:day ? day.rows.filter(row=>row.kind==='travel').length : null});
  }
  return result;
}

function agendaItemDoneOnDay(h,start){
  return h.type === 'task' ? isTaskDone(h) : completedOnDay(h,start);
}

// PURE: what one day asks for and what is finished. Home's progress card and
// the native widgets both count from here, so they always agree.
function agendaDayProgress(data,settings,day,start,now = Date.now()){
  const key = dateKey(start),today = key === dateKey(now);
  const byId = new Map(data.filter(h=>!isCalendarIgnored(h,settings)).map(h=>[h.hid,h]));
  const suggested = loadTodaySuggested();
  const subject = row=>{
    const h=byId.get(row.hid || row.h?.hid) || (!row.hid && !row.h?.hid ? data[row.i] : null);
    return h && !isCalendarIgnored(h,settings) ? h : null;
  };
  const groups = new Map();
  for(const row of day?.timeline || []){
    if(!['fill','scheduled'].includes(row.kind))continue;
    const h = subject(row);if(!h)continue;
    if(!groups.has(h.hid))groups.set(h.hid,[]);
    groups.get(h.hid).push(row);
  }
  const active = new Set();
  for(const [hid,rows] of groups){
    const h = byId.get(hid);
    if(h.type === 'task' && isTaskDone(h))continue;
    for(const row of agendaRowsAfterCompletions(h,rows,start))active.add(row);
  }
  // Use the exact displayed IDs and occurrence keys used by Home's missed
  // pill. Saved expectations are evidence, not a fresh overdue sweep.
  const displayed = (day?.homeDisplayedTimeline || (day?.timeline || []).filter(row=>active.has(row)))
    .filter(row=>['fill','scheduled'].includes(row.kind) && subject(row));
  const rendered = {[key]:{occurrences:displayed.filter(row=>habitHasMultipleDailyOccurrences(subject(row)))}};
  const dropped = day && today
    ? collectMissedFromSnapshot(data,displayed.map(row=>subject(row)?.hid).filter(Boolean),suggested,rendered,now) : [];
  const missed = new Set(dropped.map(row=>row.hid));
  const ids = new Set(groups.keys());
  // Expectations only grow during a day. Something hidden, or moved to another
  // day, since it was planned is no longer today's work.
  for(const hid of suggested.expectations?.[key]?.hids || []){
    const h = byId.get(hid);
    if(!h || ids.has(hid))continue;
    if(today && day && !missed.has(hid) && !agendaItemDoneOnDay(h,start)
      && (habitIsSnoozedOnDay(h,start,now) || (!isFixedAppointment(h) && !agendaDayObligation(h,settings,start,now).due)))continue;
    ids.add(hid);
  }
  for(const h of data)if(habitOccurrenceLogsForDay(h,start).length)ids.add(h.hid);
  const subjects = [...ids].map(hid=>byId.get(hid)).filter(h=>h && h.type !== 'zero');
  return {subject,groups,active,dropped,items:subjects.filter(h=>!isEventItem(h)),events:subjects.filter(isEventItem)};
}

// Read-only home-screen projections. The Android shell renders these without
// starting a WebView; both foreground and closed refresh use this same code.
function compileNativeWidgetSnapshot(week,data,settings,now = Date.now()){
  const planned = new Map((week?.days || []).map(day=>[dateKey(day.dayBase),day]));
  const keys = new Set([dateKey(now),...planned.keys()]);
  const clean = value=>String(value || '').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,120);
  const days = [...keys].sort().slice(0,8).map(key=>{
    const start = new Date(`${key}T00:00:00`).getTime(),next = new Date(start);
    next.setDate(next.getDate()+1);
    const end = next.getTime(),day = planned.get(key);
    const progress = agendaDayProgress(data,settings,day,start,now);
    const {subject,groups,active} = progress;
    const timeline = (day?.timeline || []).filter((row,index,all)=>{
      if(row.kind==='travel'){
        const destination=all.slice(index+1).find(next=>next.kind!=='travel' && next.start===row.end && next.locationId===row.to);
        if(destination && ['fill','scheduled'].includes(destination.kind) && !subject(destination))return false;
      }
      return ['travel','blocked'].includes(row.kind) || active.has(row);
    });
    const rows = timeline.filter(row=>Number.isFinite(row.start) && Number.isFinite(row.end) && row.end>row.start)
      .map(row=>{
        const h = subject(row);
        const result = {start:row.start,end:row.end,kind:row.kind,
          hid:['fill','scheduled'].includes(row.kind) ? h?.hid || '' : '',
          title:clean(row.kind === 'travel' ? `Travel${row.toName ? ` to ${row.toName}` : ''}`
            : row.kind === 'blocked' ? row.label || 'Busy' : h?.name || 'Ting')};
        if(row.kind === 'fill')result.statuses = agendaStatusChanges(row,h).changes;
        if(h && h.type !== 'zero' && !isEventItem(h) && ['fill','scheduled'].includes(row.kind)){
          result.actionKey = JSON.stringify([h.hid,key,row.occurrenceKey || '',row.start,row.end]);
          result.completion = {hid:h.hid,dayKey:key,occurrenceKey:row.occurrenceKey || '',scheduleOptionId:row.scheduleOptionId || '',
            minutes:h.breakable ? Math.max(1,Math.round((row.end-row.start)/60000)) : 0};
        }
        return result;
      }).sort((a,b)=>a.start-b.start || a.end-b.end).slice(0,200);
    // The planner's shared gap helper includes busy time, travel and every
    // committed habit/task. Keep the full day so native code can advance time.
    const occupied = timeline.map(row=>row.kind === 'blocked' ? {...row,kind:'scheduled'} : row);
    const gaps = day ? computeDayFreeGaps({...day,timeline:occupied,isToday:false},settings,now).gaps
      .map(g=>({start:Math.max(start,g.start),end:Math.min(end,g.end)})).filter(g=>g.end>g.start) : [];
    // Events have no completion button on Home. Show their clock status
    // separately, rather than silently treating attendance as a logged task.
    const events = progress.events.map(h=>({hid:h.hid,
      end:Math.max(0,...(groups.get(h.hid) || []).map(row=>row.end))}));
    const items = progress.items.map(h=>({hid:h.hid,title:clean(h.name),
      done:agendaItemDoneOnDay(h,start),
      completedMinutes:h.breakable ? breakableProgressMinutes(h,start) : 0,
      totalMinutes:h.breakable ? breakableTotalMinutes(h) : 0,
      completedCount:habitOccurrenceLogsForDay(h,start).length,
      targetCount:habitOccurrenceTargetForDay(h,start),
      detail:h.breakable ? `${Math.min(breakableProgressMinutes(h,start),breakableTotalMinutes(h))}/${breakableTotalMinutes(h)} min`
        : habitHasMultipleDailyOccurrences(h) ? `${Math.min(habitOccurrenceLogsForDay(h,start).length,habitOccurrenceTargetForDay(h,start))}/${habitOccurrenceTargetForDay(h,start)}` : ''}));
    const {visible,hidden} = partitionDroppedItems(progress.dropped,now);
    const missed = visible.map(row=>({hid:row.hid,title:clean(row.name),expectedDay:row.expectedDay,
      occurrenceKey:row.occurrenceKey || '',dayLabel:row.dayLabel,detail:row.dayLabel}));
    return {key,start,end,ready:Boolean(day),rows,gaps,
      progress:{total:items.length,done:items.filter(h=>h.done).length,
        items:items.sort((a,b)=>Number(a.done)-Number(b.done)).slice(0,100),
        events:{total:events.length,upcoming:events.filter(event=>event.end>now).length},
        missed:missed.length,hidden:hidden.length,missedItems:missed.slice(0,100)}};
  });
  const appliedOperations=data.flatMap(h=>normalizeLogs(h.logs)).filter(log=>log?.operationId && logTime(log)>=now-8*86400000).map(log=>log.operationId).slice(-2000);
  return {version:1,updatedAt:now,forecast:nativeForecast(settings,days,now),appliedOperations,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,days};
}

// Completion stays in the canonical app so its normal persistence, value
// prompt, duplicate protection and Undo all apply to widget taps as well.
function completeNativeWidgetItem(action){
  const data=load(),index=data.findIndex(h=>h.hid === action?.hid),h=data[index],now=Date.now();
  if(!h || isCalendarIgnored(h) || h.type === 'zero' || isEventItem(h) || action.dayKey !== dateKey(now)
    || !/^[0-9a-f]{32}$/.test(action.operationId || '')){
    showToast('This widget item changed. Open Agenda to refresh it.');return;
  }
  const logs=normalizeLogs(h.logs);
  if(logs.some(log=>log?.operationId === action.operationId)
    || (h.type === 'task' && isTaskDone(h))
    || (!h.breakable && (action.occurrenceKey
      ? logs.some(log=>!isPlanLog(log) && logOccurrenceKey(log) === action.occurrenceKey)
      : completedOnDay(h,dayStart(now))))){showToast('Already done.');return;}
  if(action.scheduleOptionId && !normalizeHabitScheduleOptions(h.scheduleOptions).some(option=>option.id === action.scheduleOptionId)){
    showToast('This scheduled session changed. Open Agenda to refresh it.');return;
  }
  const remaining=h.breakable ? Math.max(0,breakableTotalMinutes(h)-breakableProgressMinutes(h,dayStart(now))) : 0;
  if(h.breakable && !remaining){showToast('Already done.');return;}
  const opts={occurrenceKey:action.occurrenceKey || undefined,scheduleOptionId:action.scheduleOptionId || undefined,
    scheduledDay:action.dayKey,source:'native_widget',operationId:action.operationId,
    ...(h.breakable ? {minutes:Math.min(remaining,Math.max(1,Number(action.minutes) || 1))} : {})};
  requestLogTing(index,()=>{
    refreshOpenViews();renderHomePresentationOnly();queueNativeBackgroundSnapshot();
  },opts);
}

// Runtime bridge: absent from the PWA and the disposable background WebView.
document.addEventListener('DOMContentLoaded',()=>{
  const bridge = window.TingsNative?.isNative && window.TingsNative.widgets;
  if(!bridge)return;
  let draining = false,again = false;
  async function drain(){
    if(draining){again = true;return;}
    draining = true;
    try{
      // Cold widget launches must wait for Home to become visible and lose
      // its inert state, otherwise the quick-add field cannot take focus.
      await window.tingsWhenLaunched;
      let request;
      while((request = (await bridge.takeLaunchRequest()).request)){
        for(const sheet of document.querySelectorAll('.sheet-wrap.open'))closeSheet(sheet.id);
        const pane = getPane();
        if(pane?.dataset.activeSheet)closeSheet(pane.dataset.activeSheet);
        closeSearch();
        if(request.kind === 'add'){
          document.getElementById('open-add').click();
          const target = ['keepup','task','event'].includes(request.itemType) ? request.itemType : 'task';
          document.querySelector(`#type-seg [data-v="${target}"]`)?.click();
          document.getElementById('ting-message').focus({preventScroll:true});
        }else if(request.kind === 'done'){
          completeNativeWidgetItem(request.completion);
        }else if(request.kind === 'item'){
          const index = load().findIndex(h=>h.hid === request.hid);
          if(index>=0)openDetail(index);
          else showToast('This item is no longer in Tings.');
        }else if(request.kind === 'missed' || request.kind === 'hide'){
          renderHomeIfChanged(true);
          const dropped = collectSlippedDropped();
          if(request.kind === 'hide'){
            const item = dropped.find(row=>row.hid === request.hid && row.expectedDay === request.expectedDay
              && (row.occurrenceKey || '') === (request.occurrenceKey || ''));
            if(item){toggleMissedHide(item,true);queueNativeBackgroundSnapshot();}
            else showToast('This item is no longer missed.');
          }
          openSlippedSheet();
        }else if(request.kind === 'today'){
          renderHomeIfChanged(true);
          window.scrollTo({top:0,behavior:'instant'});
        }
      }
    }catch(error){showToast(error.message || 'Could not open the widget.');}
    finally{draining = false;if(again){again = false;void drain();}}
  }
  void bridge.addListener('launchRequest',()=>void drain());
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)void drain();});
  void bridge.ready().then(drain).catch(()=>{});
});
