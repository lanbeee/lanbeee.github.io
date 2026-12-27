// Monthly overview, day drill-down (multi-step), and date availability overrides.
//
// This file renders the calendar overview sheet: the month/14-day grid, the
// day drill-down steps (list / item / add plan / availability), and per-date
// availability overrides.
//
// React Native port guide:
//   - RENDER functions  -> React functional components (return JSX).
//   - HANDLER functions -> onPress / onChange callback props.
//   - WIRE functions    -> useEffect setup hooks (attach listeners / gestures).
//   - PURE functions    -> plain helper modules (no change needed).
//   - HYBRID functions  -> split into a component + a callback before porting.

// PURE: maps habit type to entry tone
function entryTone(type){
  if(type === 'zero')return 'miss';
  if(type === 'reduce')return 'warn';
  return 'hit';
}

// PURE: short type label matching add/detail segs
function habitTypeLabel(type){
  if(type === 'keepup')return 'build';
  if(type === 'reduce')return 'limit';
  if(type === 'zero')return 'stop';
  if(type === 'task')return 'task';
  return type || '';
}

function overviewTopicChoices(data){
  return data.some(h=>normalizeTopics(h.topics).length) ? homeTopicChoices(data) : [];
}

function matchesOverviewTopic(h,topic){
  return matchesTopicFilter(h,topic);
}

function overviewLocationChoices(data){
  const choices = locationFilterChoices(data, {treatAnywhere:false});
  return choices.some(choice=>choice.key !== 'all' && choice.key !== '__none__') ? choices : [];
}

function settleCalendarFilterChoices(library){
  const nextTopic = overviewTopicFilter === 'all' ? 'all'
    : pruneFilterValue(overviewTopicFilter, overviewTopicChoices(library), {caseInsensitive:true});
  if(!filterValuesEqual(nextTopic, overviewTopicFilter)){
    setSharedFilter('topic', nextTopic);
  }
  const nextLoc = overviewLocationFilter === 'all' ? 'all'
    : pruneFilterValue(overviewLocationFilter, overviewLocationChoices(library));
  if(!filterValuesEqual(nextLoc, overviewLocationFilter)){
    setSharedFilter('location', nextLoc);
  }
}

function matchesOverviewLocation(h,id){
  return matchesLocationFilter(h,id);
}

// PURE: habit passes the calendar filters. All filter groups share multi-select
// OR-within-group, AND-across-group semantics with Home.
function matchesOverviewFilters(h){
  return !isCalendarIgnored(h) && matchesFilterSelection(h, overviewFilterSelection());
}

// "When" pills for the calendar page. 'recent' is the default on open —
// a 14-day strip: 7 days back, today, and 6 days ahead.
const OVERVIEW_RECENT_PAST = 7;
const OVERVIEW_RECENT_AHEAD = 6;
const OVERVIEW_RECENT_DAYS = OVERVIEW_RECENT_PAST + 1 + OVERVIEW_RECENT_AHEAD;
const OVERVIEW_RANGES = [
  {key:'recent',label:'2 weeks'},
  {key:'month',label:'month'},
  {key:'all',label:'all time'}
];

const _overviewCellDateFmt = typeof Intl !== 'undefined'
  ? new Intl.DateTimeFormat(undefined,{weekday:'long',month:'long',day:'numeric'}) : null;
const _overviewShortDateFmt = typeof Intl !== 'undefined'
  ? new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric'}) : null;
function calendarDayLabel(date){
  return _overviewCellDateFmt ? _overviewCellDateFmt.format(date)
    : date.toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
}
let _overviewFilterCacheKey = '';
let _overviewFilterRaw;
let _overviewFilterSheetBuilt = false;
let _dayLogsOpenedRev = -1;

function ensureOverviewFilterSheetReady(){
  const library = load();
  settleCalendarFilterChoices(library);
  const allData = library.filter(h=>!isCalendarIgnored(h));
  renderOverviewFilters(allData,library,{includeSheet:true});
}

function syncOverviewSelectedDay(key){
  const grid = $('overview-calendar');
  if(!grid || !grid.childElementCount)return false;
  grid.querySelectorAll('.cal-day.selected').forEach(el=>{
    if(el.dataset.logDay !== key)el.classList.remove('selected');
  });
  if(key){
    const next = grid.querySelector(`.cal-day[data-log-day="${CSS.escape(key)}"]`);
    if(next)next.classList.add('selected');
  }
  return true;
}

// HYBRID: compact view switcher + active filter summary. The full filter
// library lives in a dedicated full-page sheet so the calendar header stays clean.
function renderOverviewFilters(data,library,opts = {}){
  const wrap = $('overview-filter');
  if(!wrap)return;
  if(!OVERVIEW_RANGES.some(r=>r.key === overviewRangeFilter))overviewRangeFilter = 'recent';
  const includeSheet = opts.includeSheet ?? Boolean($('calendar-filter-sheet')?.classList.contains('open'));
  const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  const selection = overviewFilterSelection();
  const query = filterSheetQuery('calendar-filter');
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  let raw;
  try{ raw = localStorage.getItem(KEY); }catch(_){}
  const cacheKey = JSON.stringify([
    rev,Math.floor(Date.now() / 60000),library.length,data.length,minimal,selection,
    sortSettings?.calendarIgnores,(sortSettings?.locations || []).map(l=>[l.id,l.name,l.placeType]),sortSettings?.topics
  ]);
  if(raw !== undefined && raw === _overviewFilterRaw && cacheKey === _overviewFilterCacheKey
    && (!includeSheet || _overviewFilterSheetBuilt) && wrap.querySelector('.overview-range-option')){
    wrap.hidden = false;
    wrap.querySelectorAll('.overview-range-option').forEach(btn=>{
      const on = btn.dataset.overviewRange === overviewRangeFilter;
      btn.classList.toggle('on',on);
      btn.setAttribute('aria-pressed',String(on));
    });
    if(includeSheet && typeof applyFilterSheetQuery === 'function')applyFilterSheetQuery('calendar-filter', query);
    return;
  }
  const activeCountFast = typeof countActiveFilters === 'function' ? countActiveFilters(selection) : 0;
  if(!includeSheet && !minimal && activeCountFast === 0 && !query && data.length > 0){
    syncOverviewFilterSelection(selection);
    const rangeHtml = OVERVIEW_RANGES.map(r=>`
      <button type="button" class="overview-range-option ${r.key === overviewRangeFilter ? 'on' : ''}" data-overview-range="${r.key}" aria-pressed="${r.key === overviewRangeFilter}">${escapeHtml(r.label)}</button>
    `).join('');
    wrap.hidden = false;
    wrap.innerHTML = `
      <div class="overview-range-seg" role="group" aria-label="calendar period">${rangeHtml}</div>
      <div class="overview-filter-summary-row">
        <div class="overview-active-filters" aria-label="active calendar filters">
          <span>Showing every item</span>
        </div>
        <button type="button" class="home-filter-trigger" data-open-overview-filters="1" aria-label="open calendar filters" title="Filters">
          ${filterGlyphSvg()}
        </button>
      </div>`;
    _overviewFilterCacheKey = cacheKey;
    _overviewFilterRaw = raw;
    _overviewFilterSheetBuilt = false;
    return;
  }
  // The shared selection can refer to items excluded from the calendar.
  // Keep those choices available while computing counts from calendar items.
  const topicChoices = minimal ? [] : orderFilterChoices(overviewTopicChoices(library));
  const locChoices = minimal ? [] : orderFilterChoices(overviewLocationChoices(library));
  syncOverviewFilterSelection(selection);
  const view = minimal ? {groupsHtml:'', chipsHtml:'', sheetChipsHtml:'', activeCount:0, matchedCount:0, totalCount:0, hasAnyGroup:false} : libraryFilterView({
    prefix:'calendar-filter', attrPrefix:'overview', items:data, selection, topicChoices, locationChoices:locChoices,
    searchQuery:query
  });
  const activeCount = view.activeCount;
  const rangeHtml = OVERVIEW_RANGES.map(r=>`
    <button type="button" class="overview-range-option ${r.key === overviewRangeFilter ? 'on' : ''}" data-overview-range="${r.key}" aria-pressed="${r.key === overviewRangeFilter}">${escapeHtml(r.label)}</button>
  `).join('');
  wrap.hidden = false;
  wrap.innerHTML = `
    <div class="overview-range-seg" role="group" aria-label="calendar period">${rangeHtml}</div>
    ${!minimal && view.hasAnyGroup ? `<div class="overview-filter-summary-row">
      <div class="overview-active-filters" aria-label="active calendar filters">
        ${view.chipsHtml}
        ${!activeCount ? '<span>Showing every item</span>' : ''}
      </div>
      <button type="button" class="home-filter-trigger${activeCount ? ' has-active' : ''}" data-open-overview-filters="1" aria-label="open calendar filters${activeCount ? `, ${activeCount} active` : ''}" title="Filters">
        ${filterGlyphSvg()}${activeCount ? `<b>${activeCount}</b>` : ''}
      </button>
    </div>` : ''}`;

  syncFilterSheetChrome({prefix:'calendar-filter', view, surfaceLabel:'calendar'});
  _overviewFilterCacheKey = cacheKey;
  _overviewFilterRaw = raw;
  _overviewFilterSheetBuilt = true;
}

// PURE: scheduled / due / plan-by markers for a habit (not yet in logs)
function habitPlanMarkers(h){
  const markers = [];
  if(typeof isLocalAppointment === 'function' && isLocalAppointment(h)){
    if(h.appointment?.repeat === 'once' && typeof appointmentOccurrence === 'function'){
      const occ = appointmentOccurrence(h,h.appointment.startDate);
      if(occ)markers.push({ts:occ.start,kind:'scheduled',tone:'plan',planned:true,timed:true});
    }
    return markers;
  }
  if(isTimedTask(h) && h.lastLog === null && h.eventTime != null){
    markers.push({ts:h.eventTime,kind:'scheduled',tone:'plan',planned:true,timed:true});
  }else if(h.type === 'task' && h.eventTime === null && h.dueDate !== null && h.lastLog === null){
    markers.push({ts:h.dueDate,kind:h.hardDue ? 'deadline' : 'due',tone:'plan',planned:true});
  }
  if((h.type === 'keepup' || h.type === 'reduce') && h.planByDate){
    markers.push({ts:h.planByDate,kind:'planBy',tone:'plan',planned:true});
  }
  return markers;
}

// PURE: collect recurring local-appointment occurrences inside [startTs, endTs)
function collectAppointmentMarkersInRange(h,startTs,endTs){
  if(typeof isLocalAppointment !== 'function' || !isLocalAppointment(h))return [];
  if(h.appointment?.repeat === 'once' || typeof appointmentOccurrence !== 'function')return [];
  if(!Number.isFinite(startTs) || !Number.isFinite(endTs) || endTs <= startTs)return [];
  const markers = [];
  const maxDays = Math.min(62,Math.ceil((endTs - startTs) / 86400000));
  for(let i = 0;i < maxDays;i += 1){
    const dayTs = startTs + i * 86400000;
    if(dayTs >= endTs)break;
    const key = dateKey(dayTs);
    const occ = appointmentOccurrence(h,key);
    if(occ)markers.push({ts:occ.start,kind:'scheduled',tone:'plan',planned:true,timed:true});
  }
  return markers;
}

// Calendar, week picker and detail strip share the same history colors.
// Store only long histories. One character per day keeps dense months small.
// Plans are overlaid from current data, never restored from disk.
const CALENDAR_TONES_LIMIT = 64 * 1024;
const calendarTonePreviews = new Map();
const calendarToneLabels = ['','hit','warn','miss'];
let calendarTonesPending = false;

function calendarToneSignature(h,actual){
  return previewFingerprint(JSON.stringify([h.type,h.target,h.repeatMode,actual]));
}

function restoreCalendarTones(){
  try{
    const raw = localStorage.getItem(CALENDAR_TONES_KEY);
    if(!raw)return;
    const saved = raw.length <= CALENDAR_TONES_LIMIT && JSON.parse(raw);
    if(!saved || saved.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone
      || !Array.isArray(saved.entries)){
      localStorage.removeItem(CALENDAR_TONES_KEY);
      return;
    }
    for(const entry of saved.entries.slice(-128)){
      if(typeof entry?.id !== 'string' || typeof entry.signature !== 'string' ||
        !Array.isArray(entry.months) || !entry.months.every(s=>typeof s === 'string' && /^\d{4}-\d\d[0-3.]{31}$/.test(s)))continue;
      // A calendar opened during boot already has a newer result.
      if(calendarTonePreviews.size >= 128)break;
      if(!calendarTonePreviews.has(entry.id))calendarTonePreviews.set(entry.id,{...entry,zone:saved.zone});
    }
  }catch(_){ /* Unavailable or malformed previews are ordinary misses. */ }
}

function readCalendarTones(h,actual,zone){
  const entry = calendarTonePreviews.get(h.hid);
  if(!entry?.months || entry.zone !== zone ||
    entry.signature !== calendarToneSignature(h,actual))return null;
  const map = new Map();
  for(const month of entry.months){
    const prefix = month.slice(0,7)+'-';
    for(let i=1;i<=31;i++){
      const code = month[i+6];
      if(code !== '.')map.set(prefix+String(i).padStart(2,'0'),calendarToneLabels[code]);
    }
  }
  refreshFirstCalendarTone(h,actual,map);
  return map;
}

// Only the first interval depends on today. Multiple logs on the first
// date share one color, with the last log on that date taking precedence.
function refreshFirstCalendarTone(h,actual,map){
  if(!actual.length)return;
  const key = dateKey(actual[0]);
  if(actual.length > 1 && dateKey(actual[1]) === key)return;
  map.set(key,intervalTone(h,Math.max(1,daysSince(actual[0]) || 1)));
}

function queueCalendarTones(h,actual,map,zone){
  // Default monthly cleanup retains 30 logs. Skip short or sparse
  // histories where unpacking a month per few dates costs more than scoring.
  if(!h.hid || actual.length < 24 || actual.at(-1)-actual[0] > actual.length*7*86400000)return;
  calendarTonePreviews.delete(h.hid);
  calendarTonePreviews.set(h.hid,{id:h.hid,type:h.type,target:h.target,repeatMode:h.repeatMode,actual,map,zone});
  if(calendarTonePreviews.size > 128)calendarTonePreviews.delete(calendarTonePreviews.keys().next().value);
  if(calendarTonesPending)return;
  calendarTonesPending=true;
  previewWhenIdle(()=>persistCalendarTones());
}

function packCalendarTones(entry){
  const months = new Map();
  for(const [key,tone] of entry.map){
    if(tone === 'plan')continue;
    const prefix = key.slice(0,7);
    if(!months.has(prefix))months.set(prefix,Array(31).fill('.'));
    months.get(prefix)[Number(key.slice(8))-1] = calendarToneLabels.indexOf(tone);
  }
  entry.months = Array.from(months,([prefix,codes])=>prefix+codes.join(''));
  entry.signature = calendarToneSignature(entry,entry.actual);
  delete entry.map;
  delete entry.actual;
}

function persistCalendarTones(flush = false){
  if(!calendarTonesPending)return;
  const background = flush || document.hidden;
  if(!background && document.querySelector('.sheet-entering')){
    previewWhenIdle(()=>persistCalendarTones());
    return;
  }
  try{
    // Packed entries stay ready between slices. On exit finish pending work
    // immediately because another idle callback may never run.
    const deadline = performance.now()+2;
    for(const entry of calendarTonePreviews.values()){
      if(!entry.map)continue;
      packCalendarTones(entry);
      if(!background && performance.now() >= deadline){
        previewWhenIdle(()=>persistCalendarTones());
        return;
      }
    }
    calendarTonesPending = false;
    if(!localStorage.getItem(KEY))return;
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const entries = [];
    let budget = CALENDAR_TONES_LIMIT-256;
    for(const {id,signature,months,zone:tz} of [...calendarTonePreviews.values()].reverse()){
      if(tz !== zone)continue;
      const row = {id,signature,months};
      const size = JSON.stringify(row).length+1;
      if(size > budget)continue;
      budget -= size;
      entries.unshift(row);
    }
    Storage.write(CALENDAR_TONES_KEY,{zone,entries});
  }catch(_){ calendarTonesPending = false; }
}
window.addEventListener('load',()=>previewWhenIdle(restoreCalendarTones),{once:true});
window.addEventListener('pagehide',()=>persistCalendarTones(true));
document.addEventListener('visibilitychange',()=>{if(document.hidden)persistCalendarTones(true);});

// Reuse the day colors across the month, week picker and item strip. A new
// log projection, time zone or rhythm invalidates just this item.
const logToneCache = new WeakMap();
function logToneMap(h,zone = Intl.DateTimeFormat().resolvedOptions().timeZone){
  const history = logTimesReadonly(h.logs,Date.now(),h.hid);
  const {actual,plans} = history;
  const day = dayStart(Date.now());
  const cached = logToneCache.get(history);
  if(cached && cached.zone === zone && cached.type === h.type
    && cached.target === h.target && cached.repeatMode === h.repeatMode){
    if(cached.day !== day){
      refreshFirstCalendarTone(h,actual,cached.map);
      cached.day = day;
    }
    return cached.map;
  }
  const restored = readCalendarTones(h,actual,zone);
  const map = restored || new Map();
  if(!restored)actual.forEach((ts,i)=>{
    const days = i === 0 ? Math.max(1,daysSince(ts) || 1) : Math.max(1,Math.round((ts - actual[i - 1]) / 86400000));
    map.set(dateKey(ts),intervalTone(h,days));
  });
  if(!restored)queueCalendarTones(h,actual,map,zone);
  plans.forEach(({ts})=>{
    const key = dateKey(ts);
    if(!map.has(key))map.set(key,'plan');
  });
  logToneCache.set(history,{day,zone,type:h.type,target:h.target,repeatMode:h.repeatMode,map});
  return map;
}

// Tallies every log/marker that passes `included(ts)` into a per-day map.
// PURE: tallies per-day log entries and totals
function buildDayTally(data,included,rangeBounds = null){
  const map = new Map();
  let total = 0;
  let actual = 0;
  let planned = 0;
  const toneCounts = {hit:0,warn:0,miss:0,plan:0};
  let zone;
  const addEntry = (ts,entry)=>{
    if(ts == null || !included(ts))return;
    const key = dateKey(ts);
    if(!map.has(key))map.set(key,[]);
    map.get(key).push(entry);
    total += 1;
    if(entry.planned)planned += 1;
    else actual += 1;
    toneCounts[entry.tone] = (toneCounts[entry.tone] || 0) + 1;
  };
  data.forEach(h=>{
    const rawLogs = Array.isArray(h.logs) ? h.logs : [];
    let toneByDay = null;
    for(let i = 0;i < rawLogs.length;i += 1){
      const log = rawLogs[i];
      const ts = logTime(log);
      if(!ts || !included(ts))continue;
      const isPlan = isPlanLog(log) || (typeof log === 'number' && ts > Date.now());
      const key = dateKey(ts);
      if(!isPlan && toneByDay === null)toneByDay = logToneMap(h,zone ||= Intl.DateTimeFormat().resolvedOptions().timeZone);
      const tone = isPlan ? 'plan' : (toneByDay.get(key) || entryTone(h.type));
      const timed = isPlan && typeof planTimed === 'function' ? planTimed(log) : false;
      addEntry(ts,{hid:h.hid,name:h.name,type:h.type,tone,planned:isPlan,kind:isPlan ? 'plan' : 'actual',ts,timed});
    }
    habitPlanMarkers(h).forEach(marker=>{
      if(marker.ts == null || !included(marker.ts))return;
      addEntry(marker.ts,{hid:h.hid,name:h.name,type:h.type,tone:marker.tone,planned:true,kind:marker.kind,scheduled:true,ts:marker.ts,timed:Boolean(marker.timed)});
    });
    if(rangeBounds){
      collectAppointmentMarkersInRange(h,rangeBounds.startTs,rangeBounds.endTs).forEach(marker=>{
        addEntry(marker.ts,{hid:h.hid,name:h.name,type:h.type,tone:marker.tone,planned:true,kind:marker.kind,scheduled:true,ts:marker.ts,timed:true});
      });
    }
  });
  return {map,total,actual,planned,toneCounts};
}

// PURE: unified density class for calendar cells
function calDensityClass(count){
  if(count >= 3)return 'density-3';
  if(count >= 2)return 'density-2';
  if(count)return 'density-1';
  return '';
}

// PURE: builds calendar day cell HTML (overview grid / strip). `opts.entryDay`
// marks per-habit cells (detail sheet) with data-entry-day instead of the
// overview's data-log-day so each surface keeps its own tap binding.
function cellMarkup(key,date,entries,extraSpans = '',opts = {}){
  const tones = ['hit','warn','miss','plan','agenda']
    .filter(tone=>entries.some(item=>item.tone === tone))
    .slice(0,4);
  const dots = tones.map(tone=>`<span class="cal-dot ${tone}"></span>`).join('');
  const more = entries.length > tones.length ? `<span class="cal-more">${entries.length}</span>` : '';
  const density = calDensityClass(entries.length);
  const today = todayIso();
  const future = key > today;
  const past = key < today;
  const cls = [
    entries.length ? 'has-entry' : '',
    density,
    future ? 'future' : '',
    past ? 'past' : '',
    key === today ? 'today' : '',
    key === dayLogsKey ? 'selected' : '',
    'pickable'
  ].filter(Boolean).join(' ');
  const dayAttr = opts.entryDay ? 'data-entry-day' : 'data-log-day';
  const eligible = opts.eligible instanceof Set && !entries.length && opts.eligible.has(key) ? 'eligible' : '';
  const dateLabel = calendarDayLabel(date);
  const itemLabel = entries.length ? `, ${entries.length} ${entries.length === 1 ? 'item' : 'items'}` : ', no items';
  return `<button type="button" class="cal-day ${cls}${eligible ? ` ${eligible}` : ''}" ${dayAttr}="${key}" aria-label="${escapeHtml(dateLabel + itemLabel)}">${extraSpans}<span class="cal-dots">${dots}${more}</span></button>`;
}

// PURE: merge agenda placements into a day tally without duplicating entries
function mergeAgendaIntoTally(tally,agendaByDay,startTs,endTs){
  let added = 0;
  if(!(agendaByDay instanceof Map))return added;
  agendaByDay.forEach((items,key)=>{
    const ts = new Date(`${key}T12:00:00`).getTime();
    if(ts < startTs || ts >= endTs)return;
    if(!tally.map.has(key))tally.map.set(key,[]);
    const entries = tally.map.get(key);
    items.forEach(item=>{
      const existing = entries.find(e=>(e.hid && item.hid ? e.hid === item.hid : e.name === item.name) && (e.kind === 'agenda' || !e.planned || e.kind === 'scheduled'));
      if(existing){
        if(!existing.timed && item.timed && item.ts != null){
          existing.ts = item.ts;
          existing.timed = true;
        }
        return;
      }
      entries.push(item);
      tally.planned += 1;
      tally.total += 1;
      tally.toneCounts.plan = (tally.toneCounts.plan || 0) + 1;
      added += 1;
    });
  });
  return added;
}

// PURE: build an N-day strip's tally + cell HTML starting at startTs.
function dayStripMarkup(data,startTs,days,{agendaByDay = null,entryDay = false,eligible = null} = {}){
  const end = startTs + days * 86400000;
  const tally = buildDayTally(data,ts=>ts >= startTs && ts < end,{startTs,endTs:end});
  mergeAgendaIntoTally(tally,agendaByDay,startTs,end);
  const html = Array.from({length:days},(_,i)=>{
    const ts = startTs + i * 86400000;
    const date = new Date(ts);
    const key = dateKey(ts);
    const entries = tally.map.get(key) || [];
    const labelSpans = `<span class="strip-wd">${weekdayShort(date.getDay())}</span><span class="strip-num">${date.getDate()}</span>`;
    return cellMarkup(key,date,entries,labelSpans,{entryDay,eligible});
  }).join('');
  return {tally,html};
}

// PURE: dirty key for the calendar's own week snapshot.
function overviewWeekCacheKey(data){
  if(typeof homePlannerDirtyKey === 'function')return homePlannerDirtyKey(data);
  return String((data || []).length);
}

function overviewWeekCoversKey(week,key){
  if(!week || !Array.isArray(week.days) || !key)return false;
  return week.days.some(day=>dateKey(day.dayBase) === key);
}

// Validate the shared off-main result only when a caller needs a date
// beyond Home. The revision includes live planner inputs, so never memoize
// its validity across renders.
function currentOverviewSnapshot(data){
  if(!_overviewWeekSnapshot?.days?.length)return null;
  return _overviewWeekSnapshotKey === overviewWeekCacheKey(data) ? _overviewWeekSnapshot : null;
}

function cachedOverviewWeek(data){
  if(typeof _homeRenderedWeek !== 'undefined' && _homeRenderedWeek?.days?.length)return _homeRenderedWeek;
  return currentOverviewSnapshot(data);
}

function weekForOverviewDay(data,dayKey){
  if(typeof _homeRenderedWeek !== 'undefined' && overviewWeekCoversKey(_homeRenderedWeek,dayKey))return _homeRenderedWeek;
  if(!overviewWeekCoversKey(_overviewWeekSnapshot,dayKey))return null;
  return currentOverviewSnapshot(data);
}

// Open Hours and Weather ask for a whole strip. Resolve the same two
// sources once per strip, with the mounted agenda winning overlaps.
function overviewDaysForKeys(keys,data){
  const days = new Map();
  const add = week=>{
    for(const day of week?.days || []){
      const key = dateKey(day.dayBase);
      if(!days.has(key))days.set(key,day);
    }
  };
  if(typeof _homeRenderedWeek !== 'undefined')add(_homeRenderedWeek);
  if(keys.some(key=>!days.has(key)))add(currentOverviewSnapshot(data));
  return days;
}

function storeOverviewWeekSnapshot(week,data){
  if(!week || !Array.isArray(week.days) || !week.days.length)return;
  if(typeof rehydrateAgendaWeekHabits === 'function')rehydrateAgendaWeekHabits(week,data);
  _overviewWeekSnapshot = week;
  _overviewWeekSnapshotKey = overviewWeekCacheKey(data);
}

// ASYNC: pack a week that covers `dayKey` off the UI thread. Used by the day
// sheet Agenda section — never by calendar-open.
function ensureOverviewWeekForDay(dayKey,items){
  if(!dayLogsCanPlan(dayKey))return;
  if(typeof buildWeekAgendaOffMain !== 'function' || !sortSettings)return;
  const data = items || (typeof load === 'function' ? load() : []);
  if(!items && weekForOverviewDay(data,dayKey))return;
  const dirty = overviewWeekCacheKey(data);
  const dayBase = dayStart(new Date(`${dayKey}T12:00:00`).getTime());
  const today = dayStart(Date.now());
  const offset = Number.isFinite(dayBase) ? Math.max(0,Math.round((dayBase - today) / 86400000)) : 0;
  const numDays = Math.max(7,offset + 1);
  if(_overviewWeekFillInflightKey === dirty && _overviewWeekFillCoverDays >= numDays)return;
  const token = ++_overviewWeekFillToken;
  _overviewWeekFillInflightKey = dirty;
  _overviewWeekFillCoverDays = numDays;
  buildWeekAgendaOffMain(data,sortSettings,numDays,'fast',{fastGraph:true}).then(week=>{
    if(token !== _overviewWeekFillToken)return;
    const live = typeof load === 'function' ? load() : data;
    storeOverviewWeekSnapshot(week,live);
    if(typeof refreshOpenFreeTimeSheet === 'function')refreshOpenFreeTimeSheet(dayKey);
    if(dayLogsKey !== dayKey || dayLogsStep !== 'list')return;
    if(typeof dayLogsScoped === 'function' && dayLogsScoped())return;
    renderDayLogsListStep(dayKey);
  }).catch(()=>{}).then(()=>{
    if(_overviewWeekFillInflightKey === dirty){
      _overviewWeekFillInflightKey = '';
      _overviewWeekFillCoverDays = 0;
    }
  });
}

function overviewDayAgendaPending(dayKey){
  if(!dayLogsCanPlan(dayKey))return false;
  const data = typeof load === 'function' ? load() : [];
  if(weekForOverviewDay(data,dayKey))return false;
  const dirty = overviewWeekCacheKey(data);
  return _overviewWeekFillInflightKey === dirty && _overviewWeekFillCoverDays > 0;
}

let _overviewListExpanded = false;
let _overviewMonthCache = null;

// PURE: week-agenda placements keyed by day, read from a packed week. Shared
// by the overview strip, month view, and the detail sheet's per-habit strip.
function weekAgendaByDay(week,data){
  const byDay = new Map();
  if(!week || !Array.isArray(week.days))return byDay;
  const allowed = Array.isArray(data)
    ? new Set(data.map(h=>h && (h.hid || h.name)).filter(Boolean))
    : null;
  week.days.forEach(day=>{
    const key = dateKey(day.dayBase);
    const rows = (day.homeDisplayedTimeline && day.homeDisplayedTimeline.length)
      ? day.homeDisplayedTimeline
      : (day.timeline || []);
    const items = [];
    const seen = new Set();
    const pushHabit = (h,kind,startTs = null)=>{
      if(!h || isCalendarIgnored(h))return;
      const id = h.hid || h.name;
      if(allowed && !allowed.has(id))return;
      if(seen.has(id))return;
      seen.add(id);
      const timed = Number.isFinite(Number(startTs));
      items.push({hid:h.hid,name:h.name,type:h.type,tone:'agenda',planned:true,kind:kind || 'agenda',ts:timed ? Number(startTs) : null,timed});
    };
    rows.forEach(row=>{
      if(row.kind !== 'fill' && row.kind !== 'scheduled')return;
      pushHabit(row.h || data[row.i], row.kind === 'scheduled' ? 'scheduled' : 'agenda', row.start);
    });
    (day.agendaItems || []).forEach(item=>pushHabit(item.h,'agenda',null));
    if(items.length)byDay.set(key,items);
  });
  return byDay;
}

// PURE: week-agenda placements keyed by day (today → +6). Reuses a cached week
// when available so opening calendar stays cheap. Missing cache is filled
// off-main from the day sheet — never with a synchronous 7-day rebuild.
function overviewAgendaByDay(data){
  if(overviewRecentOffset !== 0)return new Map();
  return weekAgendaByDay(cachedOverviewWeek(data),data);
}

// PURE: relative date label for overview list rows
function overviewRowDayLabel(key){
  const today = todayIso();
  if(key === today)return 'Today';
  const base = dayStart(Date.now());
  if(key === dateKey(base + 86400000))return 'Tomorrow';
  if(key === dateKey(base - 86400000))return 'Yesterday';
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
}

// PURE: concise meta string for an overview stretch/month row
function overviewRowMetaText(key,entry,label){
  const dayText = overviewRowDayLabel(key);
  if(entry && entry.timed && Number.isFinite(Number(entry.ts))){
    const clock = overviewDayAgendaClock(entry.ts);
    if(clock)return `${dayText} · ${clock}`;
  }
  return label ? `${dayText} · ${label}` : dayText;
}

// RENDER: most-active habits (month / all-time), plus month upcoming items
function renderOverviewLists(data,countForHabit,scopeNote = '',options = {}){
  hideOverviewStretchChrome(Boolean(options.hasAgenda));
  const list = $('overview-list');
  if(!list)return;
  if(typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode)){
    list.innerHTML = '';
    return;
  }
  const upcoming = Array.isArray(options.upcoming) ? options.upcoming : [];
  _overviewMonthCache = {data,countForHabit,scopeNote,options};
  const allItems = Array.isArray(options.library) ? options.library : load();
  const indices = new Map(allItems.map((h,index)=>[h.hid || h.name,index]));
  const byId = new Map();
  data.forEach(item=>{
    if(item.hid)byId.set(item.hid,item);
    if(item.name && !byId.has(item.name))byId.set(item.name,item);
  });
  const rows = data.map(h=>({h,index:indices.get(h.hid || h.name),count:countForHabit(h),c:habitColors(h)}))
    .filter(item=>item.count > 0).sort((a,b)=>b.count - a.count).slice(0,5);

  const sections = [];
  if(upcoming.length){
    const limit = _overviewListExpanded ? upcoming.length : 4;
    const upHtml = upcoming.slice(0,limit).map(({key,entry,label})=>{
      const h = (entry.hid && byId.get(entry.hid)) || byId.get(entry.name) || null;
      const c = h ? habitColors(h) : colors(null,null,entry.type);
      const idx = h ? indices.get(h.hid || h.name) : undefined;
      const actionAttr = Number.isInteger(idx) ? `data-open-overview-item="${idx}"` : `data-log-day="${escapeHtml(key)}"`;
      return `<button type="button" class="overview-item overview-link-row" ${actionAttr}>
        <span class="overview-name">${h ? iconHtml(h,c) : ''}${escapeHtml(entry.name)}</span>
        <span class="overview-meta">${escapeHtml(overviewRowMetaText(key,entry,label))}</span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>`;
    }).join('');
    const expandHtml = upcoming.length > 4
      ? `<button type="button" class="overview-more-btn" data-overview-expand="1">${_overviewListExpanded ? 'Show fewer' : `Show all ${upcoming.length}`}</button>`
      : '';
    sections.push(`<p class="overview-section-title">coming up${options.monthLabel ? ` · ${escapeHtml(options.monthLabel)}` : ''}</p>${upHtml}${expandHtml}`);
  }
  if(rows.length){
    sections.push(`<p class="overview-section-title">most active${scopeNote}</p>${rows.map(({h,index,count,c})=>`
      <button type="button" class="overview-item overview-link-row" data-open-overview-item="${index}">
        <span class="overview-name">${iconHtml(h,c)} ${escapeHtml(h.name)}</span>
        <span class="overview-meta">${count} ${count === 1 ? 'entry' : 'entries'}</span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>
    `).join('')}`);
  }
  if(!sections.length){
    list.innerHTML = '<div class="overview-item"><span class="overview-name">quiet stretch</span><span class="overview-meta">tap a day above to plan</span></div>';
    return;
  }
  list.innerHTML = sections.join('');
}

// HYBRID: hide around-today insight + pane chrome (month / all-time)
function hideOverviewStretchChrome(hasAgenda = false){
  _overviewStretchCache = null;
  const insight = $('overview-insight');
  const panes = $('overview-pane-filter');
  if(insight){insight.hidden = true;insight.innerHTML = '';}
  if(panes){panes.hidden = true;panes.innerHTML = '';}
  syncOverviewLegend(false,hasAgenda);
}

// PURE: short duration label for insight chips
function overviewMinutesLabel(minutes){
  const m = Math.max(0,Math.round(Number(minutes) || 0));
  if(m < 60)return `${m}m`;
  const hours = m / 60;
  if(hours < 4){
    const rounded = Math.round(hours * 2) / 2;
    return Number.isInteger(rounded) ? `${rounded}h` : `${rounded.toFixed(1)}h`;
  }
  return `${Math.round(hours)}h`;
}

// PURE: weekday short label for a day key (`compact` shortens tomorrow so the
// seven-column chips never truncate the label)
function overviewDayChipLabel(key,compact=false){
  const today = todayIso();
  if(key === today)return 'today';
  const tomorrow = dateKey(dayStart(Date.now()) + 86400000);
  if(key === tomorrow)return compact ? 'tmrw' : 'tomorrow';
  return new Date(`${key}T12:00:00`).toLocaleDateString(undefined,{weekday:'short'});
}

// PURE: week capacity summary for today → +6 (planning cue)
function overviewWeekCapacity(data){
  const week = cachedOverviewWeek(data);
  if(!week || !Array.isArray(week.days) || !week.days.length){
    // Fallback: availability only (no placements)
    const days = [];
    let openTotal = 0;
    for(let i = 0;i < 7;i += 1){
      const base = dayStart(Date.now()) + i * 86400000;
      const key = dateKey(base);
      const open = typeof effectiveAvailabilityMinutes === 'function'
        ? effectiveAvailabilityMinutes(key,sortSettings)
        : 0;
      openTotal += open;
      days.push({key,open,used:0,total:open,load:0});
    }
    return {openTotal,days,lightest:days.slice().sort((a,b)=>b.open - a.open)[0] || null,busiest:null,tomorrow:days[1] || null};
  }
  const days = week.days.map(day=>{
    const key = dateKey(day.dayBase);
    const timeline = (day.homeDisplayedTimeline && day.homeDisplayedTimeline.length)
      ? day.homeDisplayedTimeline
      : (day.timeline || []);
    const seenLoad = new Set();
    timeline.forEach(row=>{
      if(row.kind !== 'fill' && row.kind !== 'scheduled')return;
      const h = row.h || (row.i != null ? data[row.i] : null);
      const id = h?.hid || h?.name || (row.i != null ? `i:${row.i}` : '');
      if(id)seenLoad.add(id);
    });
    (day.agendaItems || []).forEach(item=>{
      const id = item.h?.hid || item.h?.name || '';
      if(id)seenLoad.add(id);
    });
    const load = seenLoad.size;
    const total = Math.max(0,Math.round(Number(day.totalMinutes) || 0));
    const used = Math.max(0,Math.round(Number(day.usedMinutes) || 0));
    const open = day.remainingMinutes != null
      ? Math.max(0,Math.round(Number(day.remainingMinutes) || 0))
      : Math.max(0,total - used);
    return {key,open,used,total,load,isToday:!!day.isToday};
  });
  const openTotal = days.reduce((sum,d)=>sum + d.open,0);
  const lightest = days.slice().sort((a,b)=>b.open - a.open || a.load - b.load)[0] || null;
  const busiest = days.slice().sort((a,b)=>a.open - b.open || b.load - a.load)[0] || null;
  const tomorrowKey = dateKey(dayStart(Date.now()) + 86400000);
  const tomorrow = days.find(d=>d.key === tomorrowKey) || null;
  return {openTotal,days,lightest,busiest,tomorrow};
}

// PURE: build ahead / care / past rows for stretch panes
function buildOverviewStretchLists(data,tally,start,end){
  const today = todayIso();
  const ahead = [];
  const care = [];
  const past = [];
  const seenAhead = new Set();
  const seenCare = new Set();
  const byId = new Map(data.map(h=>[h.hid || h.name,h]));

  // 1. Overdue tasks/deadlines & past-due plan-by markers (highest priority for care)
  data.forEach(h=>{
    const id = h.hid || h.name;
    habitPlanMarkers(h).forEach(marker=>{
      const key = dateKey(marker.ts);
      if(key >= today || key < dateKey(start))return;
      if(seenCare.has(id))return;
      seenCare.add(id);
      const label = marker.kind === 'deadline' ? 'past deadline'
        : marker.kind === 'planBy' ? 'past plan-by'
        : 'overdue';
      care.push({
        key,
        entry:{hid:h.hid,name:h.name,type:h.type,tone:'miss',planned:true,kind:marker.kind},
        label
      });
    });
  });

  // 2. Active habits currently overdue today (not snoozed, not opportunity)
  data.forEach(h=>{
    const id = h.hid || h.name;
    if(seenCare.has(id))return;
    if(h.type !== 'keepup' || h.lastLog === null)return;
    if(typeof habitIsSnoozed === 'function' && habitIsSnoozed(h))return;
    if(typeof isOpportunityHabit === 'function' && isOpportunityHabit(h))return;
    const elapsed = typeof daysSince === 'function' ? daysSince(h.lastLog) : null;
    const target = typeof effectiveTarget === 'function' ? effectiveTarget(h,sortSettings) : Number(h.target || 0);
    if(elapsed != null && target > 0 && elapsed > target){
      const over = Math.max(1,Math.floor(elapsed - target));
      seenCare.add(id);
      care.push({
        key:today,
        entry:{hid:h.hid,name:h.name,type:h.type,tone:'miss',planned:false,kind:'overdue'},
        label:`${over}d overdue`
      });
    }
  });

  // 3. Tally entries: coming up (today+), recent zero slips (care), and recent activity (past)
  tally.map.forEach((entries,key)=>{
    entries.forEach(entry=>{
      const id = entry.hid || entry.name;
      if(key >= today){
        if(entry.planned && !seenAhead.has(id)){
          seenAhead.add(id);
          ahead.push({key,entry,label:dayMarkerKindLabel(entry.kind) || overviewToneLabel(entry.tone) || 'planned'});
        }
      }else{
        const h = byId.get(id);
        if(h && h.type === 'zero' && !entry.planned && !seenCare.has(id)){
          seenCare.add(id);
          care.push({key,entry,label:'slipped'});
        }
        if(!entry.planned){
          past.push({key,entry,label:overviewToneLabel(entry.tone) || 'done'});
        }
      }
    });
  });

  ahead.sort((a,b)=>a.key.localeCompare(b.key) || (Number(a.entry.ts) || 0) - (Number(b.entry.ts) || 0) || a.entry.name.localeCompare(b.entry.name));
  care.sort((a,b)=>b.key.localeCompare(a.key) || a.entry.name.localeCompare(b.entry.name));
  past.sort((a,b)=>b.key.localeCompare(a.key) || a.entry.name.localeCompare(b.entry.name));
  return {ahead,care,past:past.slice(0,12)};
}

function overviewDayContextForKey(data,key){
  const week=weekForOverviewDay(data,key) || cachedOverviewWeek(data);
  return week?.days?.find(day=>dateKey(day.dayBase)===key) || null;
}

// RENDER: compact future insight (open hours + quiet forecast context)
function renderOverviewInsight(capacity,options={}){
  const wrap = $('overview-insight');
  if(!wrap)return;
  if(overviewRecentOffset !== 0 || overviewRangeFilter !== 'recent' || !capacity){
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  const data=typeof load==='function' ? load() : [];
  const weatherOnly=Boolean(options.weatherOnly);
  const chipModels=capacity.days.slice(0,7).map(day=>{
    const dayContext=overviewDayContextForKey(data,day.key);
    const weather=typeof weatherDayCueHtml==='function'
      ? weatherDayCueHtml(day.key,dayContext,sortSettings,{data,className:'overview-weather-cue',compact:true})
      : '';
    return {day,weather};
  });
  if(weatherOnly && !chipModels.some(item=>item.weather)){
    wrap.hidden=true;
    wrap.innerHTML='';
    return;
  }
  wrap.hidden = false;
  const openLabel = overviewMinutesLabel(capacity.openTotal);
  const isTight = d => Boolean(d && (d.open <= 60 || (d.total > 0 && d.open / d.total <= 0.2)));
  const cues = [];
  if(capacity.lightest && capacity.lightest.open > 0){
    cues.push(`${overviewDayChipLabel(capacity.lightest.key)} most open (${overviewMinutesLabel(capacity.lightest.open)})`);
  }
  if(capacity.tomorrow && capacity.tomorrow.key !== capacity.lightest?.key){
    if(isTight(capacity.tomorrow)){
      cues.push(`tomorrow tight (${overviewMinutesLabel(capacity.tomorrow.open)})`);
    }else if(capacity.tomorrow.load > 0){
      cues.push(`tomorrow ${overviewMinutesLabel(capacity.tomorrow.open)} open · ${capacity.tomorrow.load} ${capacity.tomorrow.load === 1 ? 'item' : 'items'}`);
    }else{
      cues.push(`tomorrow ${overviewMinutesLabel(capacity.tomorrow.open)} open`);
    }
  }else if(capacity.busiest && capacity.busiest.key !== capacity.lightest?.key && capacity.busiest.open < capacity.lightest?.open){
    cues.push(`${overviewDayChipLabel(capacity.busiest.key)} busiest (${overviewMinutesLabel(capacity.busiest.open)} open)`);
  }
  const highlightBest = Boolean(
    capacity.lightest && capacity.lightest.open > 0
    && capacity.busiest && capacity.lightest.open > capacity.busiest.open
  );
  const chips = chipModels.filter(item=>!weatherOnly || item.weather).map(({day,weather})=>{
    const tone = day.open >= 120 ? 'open' : day.open <= 30 ? 'tight' : 'mid';
    const best = !weatherOnly && highlightBest && day.key === capacity.lightest.key ? ' is-best' : '';
    const weatherLabel=weather ? weather.match(/title="([^"]*)"/)?.[1] || '' : '';
    const loadLabel = !weatherOnly && day.load ? `${day.load} ${day.load === 1 ? 'item' : 'items'}` : '';
    const title=[weatherOnly?'':`${overviewMinutesLabel(day.open)} open`,loadLabel,weatherLabel].filter(Boolean).join(' · ');
    return `<button type="button" class="overview-open-chip ${tone}${best}${weatherOnly?' weather-only':''}" data-log-day="${escapeHtml(day.key)}" title="${escapeHtml(title)}">
      <span class="overview-open-day">${escapeHtml(overviewDayChipLabel(day.key,true))}</span>
      ${weather}
      ${weatherOnly?'':`<b>${escapeHtml(overviewMinutesLabel(day.open))}</b>`}
    </button>`;
  }).join('');
  wrap.innerHTML = weatherOnly
    ? `<div class="overview-open-chips weather-only" aria-label="weather guidance by day">${chips}</div>`
    : `
    <div class="overview-insight-head">
      <span class="overview-insight-stat"><b>${escapeHtml(openLabel)}</b> open this week</span>
      ${cues.length ? `<span class="overview-insight-cue">${escapeHtml(cues.join(' · '))}</span>` : ''}
    </div>
    <div class="overview-open-chips" aria-label="open time by day">${chips}</div>`;
}

// RENDER: plan | care | past pane pills (plain labels)
function renderOverviewPaneFilter(cache){
  const wrap = $('overview-pane-filter');
  if(!wrap)return;
  if(overviewRecentOffset !== 0 || overviewRangeFilter !== 'recent' || !cache){
    wrap.hidden = true;
    wrap.innerHTML = '';
    return;
  }
  const panes = [
    {key:'plan',label:'coming up',count:cache.ahead.length},
    {key:'care',label:'attention',count:cache.care.length},
    {key:'past',label:'recent',count:cache.past.length}
  ];
  if(!panes.some(p=>p.key === overviewListPane))overviewListPane = 'plan';
  wrap.hidden = false;
  wrap.innerHTML = panes.map(p=>`
    <button type="button" class="topic-filter overview-pane ${p.key === overviewListPane ? 'on' : ''}" data-overview-pane="${p.key}">
      ${escapeHtml(p.label)}${p.count ? `<span class="overview-pane-count">${p.count}</span>` : ''}
    </button>
  `).join('');
}

// RENDER: one stretch pane at a time
function renderOverviewStretchPane(data,cache,capacity,library = null){
  const allItems = Array.isArray(library) ? library : load();
  const indices = new Map(allItems.map((h,index)=>[h.hid || h.name,index]));
  const byId = new Map();
  data.forEach(item=>{
    if(item.hid)byId.set(item.hid,item);
    if(item.name && !byId.has(item.name))byId.set(item.name,item);
  });
  const rowHtml = (rows,emptyName,emptyMeta,limit = 4) => {
    if(!rows.length){
      return `<div class="overview-item"><span class="overview-name">${escapeHtml(emptyName)}</span><span class="overview-meta">${escapeHtml(emptyMeta)}</span></div>`;
    }
    const visible = _overviewListExpanded ? rows : rows.slice(0,limit);
    const itemsHtml = visible.map(({key,entry,label})=>{
      const h = (entry.hid && byId.get(entry.hid)) || byId.get(entry.name) || null;
      const c = h ? habitColors(h) : colors(null,null,entry.type);
      const idx = h ? indices.get(h.hid || h.name) : undefined;
      const actionAttr = Number.isInteger(idx) ? `data-open-overview-item="${idx}"` : `data-log-day="${escapeHtml(key)}"`;
      return `<button type="button" class="overview-item overview-link-row" ${actionAttr}>
        <span class="overview-name">${h ? iconHtml(h,c) : ''}${escapeHtml(entry.name)}</span>
        <span class="overview-meta">${escapeHtml(overviewRowMetaText(key,entry,label))}</span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>`;
    }).join('');
    const expandHtml = rows.length > limit
      ? `<button type="button" class="overview-more-btn" data-overview-expand="1">${_overviewListExpanded ? 'Show fewer' : `Show all ${rows.length}`}</button>`
      : '';
    return `${itemsHtml}${expandHtml}`;
  };

  if(overviewListPane === 'care'){
    $('overview-list').innerHTML = `<p class="overview-section-title">needs attention</p>${rowHtml(cache.care,'all clear','nothing needs attention')}`;
    return;
  }
  if(overviewListPane === 'past'){
    $('overview-list').innerHTML = `<p class="overview-section-title">recent</p>${rowHtml(cache.past,'quiet week','no entries yet')}`;
    return;
  }

  $('overview-list').innerHTML = `<p class="overview-section-title">coming up</p>${rowHtml(cache.ahead,'nothing coming up','tap any day above to plan',4)}`;
}

// PURE: pick default pane — coming up, unless empty and attention has items
function pickOverviewListPane(lists){
  if(overviewListPane === 'past')return 'past';
  if(overviewListPane === 'care' && lists.care.length)return 'care';
  if(!lists.ahead.length && lists.care.length)return 'care';
  return 'plan';
}

// RENDER: around-today insight + one detail pane
function renderOverviewStretchLists(data,tally,start,end,library = null){
  if(typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode)){
    hideOverviewStretchChrome();
    const capacity = overviewRecentOffset === 0 ? overviewWeekCapacity(data) : null;
    renderOverviewInsight(capacity,{weatherOnly:true});
    const list = $('overview-list');
    if(list)list.innerHTML = '';
    syncOverviewLegend(true);
    return;
  }
  const capacity = overviewRecentOffset === 0 ? overviewWeekCapacity(data) : null;
  const lists = buildOverviewStretchLists(data,tally,start,end);
  overviewListPane = pickOverviewListPane(lists);
  _overviewStretchCache = {data,tally,start,end,capacity,lists};
  _overviewMonthCache = null;
  renderOverviewInsight(capacity);
  renderOverviewPaneFilter(lists);
  renderOverviewStretchPane(data,lists,capacity,library);
  syncOverviewLegend(true);
}

// RENDER: compact legend on around-today; fuller key on month browse
function syncOverviewLegend(aroundToday,hasAgenda = false){
  const legend = $('overview-legend');
  if(!legend)return;
  if(aroundToday){
    legend.className = 'calendar-legend overview-legend-compact';
    legend.innerHTML = `
      <span><b class="hit"></b>done</span>
      <span><b class="plan"></b>planned</span>
      <span><b class="agenda"></b>on agenda</span>`;
  }else{
    legend.className = 'calendar-legend';
    legend.innerHTML = `
      <span><b class="hit"></b>done</span>
      <span><b class="warn"></b>almost</span>
      <span><b class="miss"></b>behind</span>
      <span><b class="plan"></b>planned</span>${hasAgenda ? `
      <span><b class="agenda"></b>on agenda</span>` : ''}`;
  }
}

// HYBRID: switch plan/care/past without rebuilding the strip
function setOverviewListPane(pane){
  if(!['plan','care','past'].includes(pane))return;
  overviewListPane = pane;
  _overviewListExpanded = false;
  const cache = _overviewStretchCache;
  if(!cache){
    renderOverview();
    return;
  }
  renderOverviewPaneFilter(cache.lists);
  renderOverviewStretchPane(cache.data,cache.lists,cache.capacity);
}

// HYBRID: expand/collapse the active overview list without rebuilding the grid
function toggleOverviewListExpanded(){
  _overviewListExpanded = !_overviewListExpanded;
  if(_overviewStretchCache){
    renderOverviewStretchPane(_overviewStretchCache.data,_overviewStretchCache.lists,_overviewStretchCache.capacity);
  }else if(_overviewMonthCache){
    renderOverviewLists(_overviewMonthCache.data,_overviewMonthCache.countForHabit,_overviewMonthCache.scopeNote,_overviewMonthCache.options);
  }
}

// HYBRID: reset list expansion on explicit navigation or filter change
function resetOverviewListExpanded(){
  _overviewListExpanded = false;
}

// RENDER: toggles month nav buttons and label
function setOverviewMonthNav(showNav,label){
  $('overview-prev-month').hidden = !showNav;
  $('overview-next-month').hidden = !showNav;
  $('overview-calendar-label').textContent = label;
  const today = $('overview-today');
  if(today)today.hidden = overviewRangeFilter === 'recent' ? overviewRecentOffset === 0 : overviewMonthOffset === 0;
}

let _overviewLastRenderKey = '';
let _overviewLastRenderRaw;
let _overviewLastSortRaw;
let _overviewLastRenderWeek;
// RENDER: orchestrates full overview sheet render
function renderOverview({cachedOnly = false} = {}){
  if($('overview-sheet')?.classList.contains('sheet-body-pending'))return false;
  const grid = $('overview-calendar');
  const filterHost = $('overview-filter');
  let raw,sortRaw;
  try{
    raw = localStorage.getItem(KEY);
    sortRaw = localStorage.getItem(SORT_SETTINGS_KEY);
  }catch(_){}
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : 0;
  const week = (typeof _homeRenderedWeek !== 'undefined' && _homeRenderedWeek) || _overviewWeekSnapshot;
  const renderKey = JSON.stringify([
    rev,Math.floor(Date.now() / 60000),overviewRangeFilter,overviewRecentOffset,overviewMonthOffset,
    overviewListPane,_overviewListExpanded,overviewFilterSelection(),
    typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode),
    sortSettings?._weatherContext?.revision
  ]);
  if(raw !== undefined && raw === _overviewLastRenderRaw && renderKey === _overviewLastRenderKey
    && sortRaw === _overviewLastSortRaw && week === _overviewLastRenderWeek
    && grid && grid.childElementCount > 0 && (!filterHost || filterHost.childElementCount > 0)){
    syncOverviewSelectedDay(dayLogsKey);
    return true;
  }
  if(cachedOnly)return false;
  const library = typeof loadReadonly === 'function' ? loadReadonly() : load();
  settleCalendarFilterChoices(library);
  const allData = library.filter(h=>!isCalendarIgnored(h));
  renderOverviewFilters(allData,library);
  const selection = overviewFilterSelection();
  const data = allData.filter(h=>matchesFilterSelection(h,selection));
  if(overviewRangeFilter === 'recent')renderOverviewRecent(data,library);
  else renderOverviewMonth(data,overviewRangeFilter === 'all',library);
  _overviewLastRenderKey = renderKey;
  _overviewLastRenderRaw = raw;
  _overviewLastSortRaw = sortRaw;
  _overviewLastRenderWeek = week;
  // Rebuild/layout can fire scroll events that falsely arm guards; clear on next tick.
  setTimeout(()=>{
    ['.overview-sheet','.pane-overview','#overview-filter','#overview-pane-filter','#overview-insight','#overview-list']
      .forEach(sel=>{
        const el = document.querySelector(sel);
        if(!el)return;
        el._sg = 0;
        el.classList.remove('scrolling');
      });
  },0);
}

// RENDER: 14-day strip centered on today (past 7 · today · next 6)
function renderOverviewRecent(data,library = null){
  const today = dayStart(Date.now());
  const shift = overviewRecentOffset * 86400000;
  const start = today - OVERVIEW_RECENT_PAST * 86400000 + shift;
  const end = today + (OVERVIEW_RECENT_AHEAD + 1) * 86400000 + shift;
  const agendaByDay = overviewAgendaByDay(data);
  const {tally,html:cells} = dayStripMarkup(data,start,OVERVIEW_RECENT_DAYS,{agendaByDay});
  setOverviewMonthNav(true,recentRangeLabel(start,end));

  const grid = $('overview-calendar');
  grid.className = 'month-grid rich-month-grid strip-grid';
  grid.innerHTML = cells;
  const kicker = $('overview-calendar-kicker');
  const hint = $('overview-calendar-hint');
  if(kicker)kicker.textContent = overviewRecentOffset === 0 ? 'Past 7 · next 6' : '2-week view';
  if(hint)hint.textContent = 'Tap any day to review it or add a plan.';

  renderOverviewStretchLists(data,tally,start,end,library);
}

// PURE: label for the around-today window. `aroundToday` defaults to the
// overview's own offset; the detail strip passes its own flag.
function recentRangeLabel(start,end,aroundToday = overviewRecentOffset === 0){
  if(aroundToday)return 'around today';
  const first = new Date(start);
  const last = new Date(end - 86400000);
  const fmt = d => _overviewShortDateFmt ? _overviewShortDateFmt.format(d) : d.toLocaleDateString(undefined,{month:'short',day:'numeric'});
  return `${fmt(first)} – ${fmt(last)}`;
}

// RENDER: month grid; all-time mode keeps month browsing but lists use full history
function renderOverviewMonth(data,allTime,library = null){
  const frame = monthFrame(overviewMonthOffset);
  const startTs = frame.first.getTime();
  const endTs = new Date(frame.year,frame.month + 1,1).getTime();
  const gridTally = buildDayTally(data,ts=>ts >= startTs && ts < endTs,{startTs,endTs});
  const agendaAdded = mergeAgendaIntoTally(gridTally,weekAgendaByDay(cachedOverviewWeek(data),data),startTs,endTs);
  setOverviewMonthNav(true,frame.label);

  const heads = ['s','m','t','w','t','f','s'].map(day=>`<div class="cal-head">${day}</div>`);
  const blanks = Array.from({length:frame.first.getDay()},()=>'<div class="cal-day blank"></div>');
  const days = Array.from({length:frame.last.getDate()},(_,i)=>{
    const date = new Date(frame.year,frame.month,i + 1);
    const key = dateKey(date.getTime());
    const entries = gridTally.map.get(key) || [];
    return cellMarkup(key,date,entries,`<span>${i + 1}</span>`);
  });
  const grid = $('overview-calendar');
  grid.className = 'month-grid rich-month-grid';
  grid.innerHTML = [...heads,...blanks,...days].join('');
  const kicker = $('overview-calendar-kicker');
  const hint = $('overview-calendar-hint');
  if(kicker)kicker.textContent = allTime ? 'All-time history' : 'Tap any day';
  if(hint)hint.textContent = allTime ? 'Browse any month; the list below ranks all-time activity.' : 'Tap any day to see what happened or what is planned.';

  const countForHabit = allTime
    ? h=>actualLogs(h.logs).length
    : h=>actualLogs(h.logs).filter(ts=>ts >= startTs && ts < endTs).length;
  const monthUpcoming = [];
  if(!allTime){
    const today = todayIso();
    const seen = new Set();
    gridTally.map.forEach((entries,key)=>{
      if(key < today)return;
      entries.forEach(entry=>{
        if(!entry.planned)return;
        const dedupeKey = `${key}|${entry.hid || entry.name}`;
        if(seen.has(dedupeKey))return;
        seen.add(dedupeKey);
        monthUpcoming.push({key,entry,label:dayMarkerKindLabel(entry.kind) || overviewToneLabel(entry.tone) || 'planned'});
      });
    });
    monthUpcoming.sort((a,b)=>a.key.localeCompare(b.key) || (Number(a.entry.ts) || 0) - (Number(b.entry.ts) || 0) || a.entry.name.localeCompare(b.entry.name));
  }
  renderOverviewLists(data,countForHabit,allTime ? ' · all time' : '',{
    upcoming:monthUpcoming,
    monthLabel:frame.label,
    hasAgenda:agendaAdded > 0,
    library
  });
}

// PURE: kind label for day-sheet / list meta (plain language)
function dayMarkerKindLabel(kind){
  if(kind === 'scheduled')return 'scheduled';
  if(kind === 'deadline')return 'deadline';
  if(kind === 'due')return 'due';
  if(kind === 'planBy')return 'plan by';
  if(kind === 'plan')return 'planned';
  if(kind === 'agenda')return 'on agenda';
  return '';
}

// PURE: tone → plain meta label
function overviewToneLabel(tone){
  if(tone === 'miss')return 'behind';
  if(tone === 'warn')return 'almost';
  if(tone === 'hit')return 'done';
  if(tone === 'agenda')return 'on agenda';
  if(tone === 'plan')return 'planned';
  return '';
}

// PURE: collect day rows; when dayLogsScopeIndex is set, only that habit
function collectDayLogRows(key,dataOverride = null,onlyIndex = null){
  const data = Array.isArray(dataOverride) ? dataOverride : loadReadonly();
  const start = dayStart(new Date(`${key}T12:00:00`).getTime());
  const end = offsetCalendarDay(start,1);
  const rows = [];
  const scoped = Number.isInteger(dayLogsScopeIndex);
  data.forEach((h,i)=>{
    if(onlyIndex != null && i !== onlyIndex)return;
    if(isCalendarIgnored(h))return;
    if(scoped){
      if(i !== dayLogsScopeIndex)return;
    }else if(!matchesOverviewFilters(h)){
      return;
    }
    // Keep notes and values live. Only normalize entries for this local
    // day, preserving the global retention cutoff for oversized imports.
    const logs = Array.isArray(h.logs) ? h.logs : [];
    const onDay = log=>{const ts = logTime(log);return ts >= start && ts < end;};
    const entries = logs.length > MAX_LOGS
      ? normalizeLogs(logs).filter(onDay) : normalizeLogs(logs.filter(onDay));
    const scheduled = [];
    let eventStart = null;
    let eventDuration = null;
    if(typeof isLocalAppointment === 'function' && isLocalAppointment(h) && typeof appointmentOccurrence === 'function'){
      const occ = appointmentOccurrence(h,key);
      if(occ){
        scheduled.push('scheduled');
        eventStart = occ.start;
        eventDuration = occ.durationMinutes;
      }
    }else{
      habitPlanMarkers(h).forEach(marker=>{
        if(dateKey(marker.ts) === key){
          scheduled.push(marker.kind);
          if(marker.timed){
            eventStart = marker.ts;
            eventDuration = h.durationMinutes || null;
          }
        }
      });
    }
    if(!entries.length && !scheduled.length && !scoped)return;
    rows.push({
      h,
      index:i,
      entries,
      scheduled,
      eventStart,
      eventDuration,
      c:habitColors(h)
    });
  });
  return rows;
}

// PURE: split journal rows into planned vs done so the day sheet can show
// them as sibling sections (same pattern as the overview panes).
function splitDayLogJournal(rows){
  const planned = [];
  const activity = [];
  (rows || []).forEach(row=>{
    const planLogs = (row.entries || []).filter(isPlanLog);
    const actualLogs = (row.entries || []).filter(log=>!isPlanLog(log));
    const scheduled = row.scheduled || [];
    if(scheduled.length || planLogs.length){
      planned.push({
        h:row.h,index:row.index,c:row.c,entries:planLogs,scheduled,
        eventStart:row.eventStart,eventDuration:row.eventDuration
      });
    }
    if(actualLogs.length){
      activity.push({h:row.h,index:row.index,c:row.c,entries:actualLogs,scheduled:[]});
    }
  });
  return {planned,activity};
}

function overviewIsMinimal(){
  return typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
}

function dayLogItemRowHtml(row){
  const meta = dayRowMeta(row);
  return `<button type="button" class="overview-item plan-item day-log-row" data-day-item="${row.index}">
      <span class="overview-name">${iconHtml(row.h,row.c)} ${escapeHtml(row.h.name)}</span>
      ${meta ? `<span class="overview-meta">${escapeHtml(meta)}</span>` : ''}
      <i class="ti ti-chevron-right day-log-chevron" aria-hidden="true"></i>
    </button>`;
}

function dayLogSectionHtml(title,sectionKey,inner){
  return `<section class="day-logs-section" data-day-section="${escapeHtml(sectionKey)}">
    <p class="overview-section-title">${escapeHtml(title)}</p>
    <div class="overview-list day-logs-list">${inner}</div>
  </section>`;
}

function dayLogEmptyRowHtml(name,meta){
  return `<div class="overview-item">
      <span class="overview-name">${escapeHtml(name)}</span>
      ${meta ? `<span class="overview-meta">${escapeHtml(meta)}</span>` : ''}
    </div>`;
}

function overviewDayAgendaClock(ts){
  if(typeof compactHomeTime === 'function')return compactHomeTime(ts);
  if(!Number.isFinite(Number(ts)))return '';
  return new Date(Number(ts)).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}

function overviewDayAgendaDuration(row){
  const mins = Number.isFinite(Number(row && row.chunkMinutes))
    ? Number(row.chunkMinutes)
    : Math.max(0,Math.round((Number(row && row.end) - Number(row && row.start)) / 60000));
  if(typeof compactHomeDuration === 'function')return compactHomeDuration(mins);
  return mins ? `${Math.round(mins)}m` : '';
}

function overviewDayAgendaTravelHtml(row){
  if(overviewIsMinimal())return '';
  const start = overviewDayAgendaClock(row.start);
  const mins = Math.max(1,Math.round((Number(row.seconds) || Math.max(0,(Number(row.end) - Number(row.start)) / 1000)) / 60));
  const dur = typeof compactHomeDuration === 'function' ? compactHomeDuration(mins) : `${mins}m`;
  const from = row.fromName || 'here';
  const to = row.toName || 'next';
  const label = start ? `${start} · ${dur} · ${from} → ${to}` : `${dur} · ${from} → ${to}`;
  return `<div class="extra-text-line travel-text day-agenda-travel">${escapeHtml(label)}</div>`;
}

function overviewDayAgendaHabitHtml(row,data){
  const h = row.h || (row.i != null ? data[row.i] : null);
  if(!h || isCalendarIgnored(h))return '';
  const idx = row.i != null ? row.i : data.findIndex(item=>item === h || (item && h.hid && item.hid === h.hid));
  const c = habitColors(h);
  const meta = overviewIsMinimal() ? '' : [overviewDayAgendaClock(row.start),overviewDayAgendaDuration(row)].filter(Boolean).join(' · ');
  const openAttr = Number.isInteger(idx) && idx >= 0 ? ` data-day-item="${idx}"` : '';
  const tag = openAttr ? 'button' : 'div';
  const type = openAttr ? ' type="button"' : '';
  const chevron = openAttr ? '<i class="ti ti-chevron-right day-log-chevron" aria-hidden="true"></i>' : '';
  return `<${tag} class="overview-item plan-item day-log-row"${type}${openAttr}>
      <span class="overview-name">${iconHtml(h,c)} ${escapeHtml(h.name)}</span>
      ${meta ? `<span class="overview-meta">${escapeHtml(meta)}</span>` : ''}
      ${chevron}
    </${tag}>`;
}

function overviewDayTimedAgendaHtml(week,key,data){
  const day = (week && week.days || []).find(d=>dateKey(d.dayBase) === key);
  if(!day)return '';
  const rows = (day.homeDisplayedTimeline && day.homeDisplayedTimeline.length)
    ? day.homeDisplayedTimeline
    : (day.timeline || []);
  const html = rows.map(row=>{
    if(row.kind === 'travel')return overviewDayAgendaTravelHtml(row);
    if(row.kind === 'fill' || row.kind === 'scheduled')return overviewDayAgendaHabitHtml(row,data);
    return '';
  }).filter(Boolean).join('');
  return html;
}

function overviewDayAgendaIndexSet(week,key,data){
  const ids = new Set();
  const day = (week && week.days || []).find(d=>dateKey(d.dayBase) === key);
  if(!day)return ids;
  const rows = (day.homeDisplayedTimeline && day.homeDisplayedTimeline.length)
    ? day.homeDisplayedTimeline
    : (day.timeline || []);
  rows.forEach(row=>{
    if(row.kind !== 'fill' && row.kind !== 'scheduled')return;
    if(row.i != null)ids.add(row.i);
    const h = row.h || (row.i != null ? data[row.i] : null);
    if(h && h.hid)ids.add(h.hid);
  });
  return ids;
}

function overviewDayRhythmPreview(key,data){
  const dayBase = dayStart(new Date(`${key}T12:00:00`).getTime());
  const weekday = new Date(dayBase).getDay();
  const settings = sortSettings || (typeof loadSortSettings === 'function' ? loadSortSettings() : {});
  const items = [];
  (data || []).forEach((h,i)=>{
    if(!h)return;
    if(!matchesOverviewFilters(h))return;
    if(typeof isWeekCandidate !== 'function' || !isWeekCandidate(h,settings,dayBase,weekday))return;
    items.push({h,index:i,c:habitColors(h)});
  });
  return items;
}

function overviewDayRhythmHtml(items){
  const minimal = overviewIsMinimal();
  return items.map(row=>`<button type="button" class="overview-item plan-item day-log-row" data-day-item="${row.index}">
      <span class="overview-name">${iconHtml(row.h,row.c)} ${escapeHtml(row.h.name)}</span>
      ${minimal ? '' : '<span class="overview-meta">fits this day</span>'}
      <i class="ti ti-chevron-right day-log-chevron" aria-hidden="true"></i>
    </button>`).join('');
}

function overviewDayAgendaSectionHtml(key,data,week = weekForOverviewDay(data,key)){
  if(!dayLogsCanPlan(key))return '';
  if(week){
    const timed = overviewDayTimedAgendaHtml(week,key,data);
    return dayLogSectionHtml('Agenda','agenda',timed || dayLogEmptyRowHtml('nothing placed',''));
  }
  const preview = overviewDayRhythmPreview(key,data);
  const pending = overviewDayAgendaPending(key);
  let inner = overviewDayRhythmHtml(preview);
  if(!inner){
    inner = pending
      ? dayLogEmptyRowHtml('fitting this day…','')
      : dayLogEmptyRowHtml('nothing placed','');
  }
  return dayLogSectionHtml('Agenda','agenda',inner);
}

// PURE: day-scoped meta line for a row
function dayRowMeta(row){
  const planned = row.entries.filter(isPlanLog);
  const plannedCount = planned.length;
  const actualCount = row.entries.length - plannedCount;
  const parts = [];
  if(row.eventStart != null){
    const clock = overviewDayAgendaClock(row.eventStart);
    const dur = row.eventDuration ? overviewMinutesLabel(row.eventDuration) : '';
    const timedLabel = [clock,dur].filter(Boolean).join(' · ');
    if(timedLabel)parts.push(timedLabel);
  }
  row.scheduled.forEach(kind=>{
    if(kind === 'scheduled' && row.eventStart != null)return;
    const label = dayMarkerKindLabel(kind);
    if(label)parts.push(label);
  });
  if(plannedCount){
    const timed = planned.find(planTimed);
    const locSource = timed || planned.find(log=>planLocationId(log));
    const locId = locSource ? planLocationId(locSource) : null;
    const loc = locId && typeof normalizeLocationRegistry === 'function'
      ? normalizeLocationRegistry(sortSettings?.locations).find(l=>l.id === locId)
      : null;
    if(timed){
      const clock = new Date(logTime(timed)).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
      parts.push(loc ? `planned ${clock} · ${loc.name}` : `planned ${clock}`);
    }else if(plannedCount === 1){
      parts.push(loc ? `planned · ${loc.name}` : 'planned');
    }else{
      parts.push(loc ? `${plannedCount} planned · ${loc.name}` : `${plannedCount} planned`);
    }
  }
  if(actualCount)parts.push(`${actualCount} done`);
  const isEvent = typeof isEventItem === 'function' && isEventItem(row.h);
  const cue = !isEvent && typeof cardCue === 'function' ? cardCue(row.h) : '';
  const type = isEvent ? 'event' : habitTypeLabel(row.h.type);
  const head = [type,cue].filter(Boolean).join(' · ');
  const tail = parts.filter(Boolean).join(' · ');
  return [head,tail].filter(Boolean).join(' · ');
}

// Set for the swipe chooser and retained through its plan/log subforms.
let dayLogsPlanDateEditable = false;

// HYBRID: the swipe entry point offers plans and past logs for one item.
function openSwipePlan(i,dayBase){
  const h = load()[i];
  if(!dayLogsHabitPlannable(h) && !dayLogsHabitLoggable(h))return;
  resetDayLogsStep();
  dayLogsScopeIndex = i;
  dayLogsItemIndex = i;
  dayLogsStep = 'item';
  dayLogsPlanDateEditable = true;
  const key = Number.isFinite(dayBase) && dayBase > 0
    ? dateKey(dayBase) : todayIso();
  renderDayLogs(key);
  openSheet('day-logs-sheet');
}

// PURE: day sheet is locked to one habit (opened from detail calendar or swipe)
function dayLogsScoped(){
  return Number.isInteger(dayLogsScopeIndex);
}

// PURE: can this habit take a new plan?
function dayLogsHabitPlannable(h){
  if(!h || isEventItem(h))return false;
  if(h.type === 'zero')return false;
  if(h.type === 'task' && h.lastLog !== null)return false;
  return true;
}

// PURE: can this habit take an entry on a past day? Completed tasks are done.
function dayLogsHabitLoggable(h){
  if(!h || isEventItem(h))return false;
  if(h.type === 'task' && h.lastLog !== null)return false;
  return true;
}

/** PURE: plans are for today and future days only. */
function dayLogsCanPlan(key){
  return Boolean(key && key >= todayIso());
}

/** PURE: logs are for today and past days only. */
function dayLogsCanLog(key){
  return Boolean(key && key <= todayIso());
}

// PURE: selected-day forecast summary. The detailed values stay in the shared
// context sheet, keeping this planner surface compact.
function overviewDayWeatherBlockHtml(key,dayContext,data){
  const presentation=weatherDayPresentation(key,dayContext,sortSettings,data);
  if(!presentation)return '';
  const summary=presentation.summary;
  const minimal=typeof isMinimalMode==='function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
  const heading=minimal ? 'weather guidance' : summary.condition.label;
  const range=weatherTemperatureRange(summary);
  const detail=minimal
    ? presentation.label
    : [summary.cityName,range ? `feels like ${range}${weatherUsesFahrenheit() ? 'F' : 'C'}` : '',summary.precipitationChance==null?'':`${Math.round(summary.precipitationChance)}% precipitation`,summary.wind==null?'':`${Math.round(weatherWindConverted(summary.wind))} ${weatherWindUnitLabel()} wind`].filter(Boolean).join(' · ');
  return `<button type="button" class="day-weather-block ${escapeHtml(presentation.status)} weather-tone-${escapeHtml(presentation.tone || presentation.status)}" data-open-weather-context="${escapeHtml(key)}" aria-label="${escapeHtml(`${heading}, ${detail}. Open forecast details`)}">
    <span class="day-weather-icon">${typeof weatherGlyphSpanHtml==='function' ? weatherGlyphSpanHtml(presentation.glyph || summary?.condition) : `<span class="weather-condition-emoji" aria-hidden="true">${escapeHtml(presentation.emoji || '☁️')}</span>`}</span>
    <span><b>${escapeHtml(heading)}</b><small>${escapeHtml(detail)}</small></span>
    <i class="ti ti-chevron-right" aria-hidden="true"></i>
  </button>`;
}

// HYBRID: reset day-sheet step state
function resetDayLogsStep(){
  dayLogsPlanDateEditable = false;
  dayLogsStep = 'list';
  dayLogsItemIndex = null;
  dayLogsMoving = false;
  dayLogsScopeIndex = null;
}

// RENDER: orchestrates day drill-down by step
function renderDayLogs(key){
  if(!key)return;
  dayLogsKey = key;
  if(dayLogsScoped()){
    dayLogsItemIndex = dayLogsScopeIndex;
    if(dayLogsStep === 'list' || dayLogsStep === 'avail')dayLogsStep = 'item';
  }else if(dayLogsStep === 'item'){
    const data = typeof load === 'function' ? load() : [];
    const valid = Number.isInteger(dayLogsItemIndex) && data[dayLogsItemIndex];
    if(!valid){
      dayLogsStep = 'list';
      dayLogsItemIndex = null;
      dayLogsMoving = false;
    }
  }
  const back = $('day-logs-back');
  if(back)back.hidden = dayLogsScoped() ? true : dayLogsStep === 'list';
  const dayNav = $('day-logs-day-nav');
  if(dayNav)dayNav.hidden = dayLogsScoped() || dayLogsStep !== 'list';

  if(dayLogsStep === 'add')renderDayLogsAddStep(key);
  else if(dayLogsStep === 'log')renderDayLogsLogStep(key);
  else if(dayLogsStep === 'avail' && !dayLogsScoped())renderDayLogsAvailStep(key);
  else if(dayLogsStep === 'item' || dayLogsScoped())renderDayLogsItemStep(key);
  else renderDayLogsListStep(key);
  // ensureSheetExit can hide the scoped item's done-only row. This footer is
  // reused across steps; its current children (via CSS) decide visibility.
  $('day-logs-footer').hidden = false;
  const dlSheet = document.querySelector('.day-logs-sheet');
  if(dlSheet)setTimeout(()=>{ dlSheet._sg = 0; dlSheet.classList.remove('scrolling'); },0);
}

// RENDER: list step — agenda / planned / activity (overview only)
function renderDayLogsListStep(key){
  const data = loadReadonly();
  const rows = collectDayLogRows(key,data);
  const journal = splitDayLogJournal(rows);
  const ts = new Date(`${key}T12:00:00`).getTime();
  const pastDay = key < todayIso();
  const showAgenda = dayLogsCanPlan(key);
  const week = showAgenda ? weekForOverviewDay(data,key) : null;
  if(showAgenda && !week)ensureOverviewWeekForDay(key,data);
  const agendaHtml = showAgenda && $('day-logs-sheet').dataset.hideAgenda !== '1' ? overviewDayAgendaSectionHtml(key,data,week) : '';
  const weatherDay=showAgenda ? week?.days?.find(day=>dateKey(day.dayBase)===key) || null : null;
  const weatherHtml=showAgenda && typeof weatherDayPresentation==='function'
    ? overviewDayWeatherBlockHtml(key,weatherDay,data)
    : '';
  const onAgenda = week ? overviewDayAgendaIndexSet(week,key,data) : new Set();
  const plannedRows = onAgenda.size
    ? journal.planned.filter(row=>!onAgenda.has(row.index) && !(row.h && row.h.hid && onAgenda.has(row.h.hid)))
    : journal.planned;
  const plannedInner = plannedRows.map(dayLogItemRowHtml).join('');
  const activityInner = journal.activity.map(dayLogItemRowHtml).join('');
  const plannedHtml = plannedInner ? dayLogSectionHtml('Planned','planned',plannedInner) : '';
  const activityHtml = activityInner ? dayLogSectionHtml('Activity','activity',activityInner) : '';
  const hasJournal = Boolean(plannedInner || activityInner);
  const hasAgendaRows = Boolean(agendaHtml && !/nothing placed|fitting this day/.test(agendaHtml));
  // Opened from the week calendar: the agenda is deliberately hidden there
  // because the calendar behind already shows it. Silence instead of claiming
  // "this day is open" — the visible plan disproves it.
  const agendaHidden = $('day-logs-sheet').dataset.hideAgenda === '1';
  $('day-logs-title').textContent = new Date(ts).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'});
  const openMins = showAgenda && !overviewIsMinimal()
    ? (weatherDay && weatherDay.remainingMinutes != null
      ? Math.max(0,Math.round(Number(weatherDay.remainingMinutes) || 0))
      : (typeof effectiveAvailabilityMinutes === 'function' ? effectiveAvailabilityMinutes(key,sortSettings) : null))
    : null;
  const openCue = openMins != null ? `${overviewMinutesLabel(openMins)} open` : '';
  const subHint = (hasJournal || hasAgendaRows)
    ? 'tap an item for actions'
    : (agendaHidden ? '' : (pastDay ? 'Nothing logged yet' : 'Nothing planned yet'));
  $('day-logs-sub').textContent = [openCue,subHint].filter(Boolean).join(' · ');

  const sections = `${weatherHtml}${agendaHtml}${plannedHtml}${activityHtml}`;
  const listHtml = sections || (agendaHidden ? '' : `<div class="day-empty-state">
    <span class="day-empty-icon"><i class="ti ti-calendar-plus" aria-hidden="true"></i></span>
    <b>This day is open</b>
    <small>${dayLogsCanPlan(key)
      ? (dayLogsCanLog(key)
        ? 'Add a plan, create a new item, check open hours, or log something you did.'
        : 'Add a plan, create a new item, or check whether a time can be made open.')
      : 'Log a missed day, check a time, or change how much time this day had.'}</small>
  </div>`);
  $('day-logs-body').innerHTML = `${listHtml}
    <div class="day-quick-actions" aria-label="day actions">
      ${dayLogsCanPlan(key) ? `<button type="button" class="day-quick-action primary" id="day-logs-plan">
        <i class="ti ti-calendar-plus" aria-hidden="true"></i>
        <span><b>Plan something</b><small>Put an existing item on this day</small></span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>
      <button type="button" class="day-quick-action" id="day-logs-new-item">
        <i class="ti ti-plus" aria-hidden="true"></i>
        <span><b>Create new item</b><small>Add a new task or event for this day</small></span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>` : ''}
      <button type="button" class="day-quick-action" id="day-logs-open-hours">
        <i class="ti ti-clock-hour-4" aria-hidden="true"></i>
        <span><b>See open hours</b><small>Check if a time is free, or can be made free</small></span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>
      ${dayLogsCanLog(key) ? `<button type="button" class="day-quick-action${dayLogsCanPlan(key) ? '' : ' primary'}" id="day-logs-log">
        <i class="ti ti-check" aria-hidden="true"></i>
        <span><b>${pastDay ? 'Log a missed day' : 'Log something'}</b><small>${pastDay ? 'Add something you forgot to log' : 'Mark an item done on this day'}</small></span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>` : ''}
      <button type="button" class="day-quick-action" id="day-logs-day">
        <i class="ti ti-clock-edit" aria-hidden="true"></i>
        <span><b>Adjust open time</b><small>Tell the planner how much room this day has</small></span>
        <i class="ti ti-chevron-right" aria-hidden="true"></i>
      </button>
    </div>`;

  $('day-logs-footer').innerHTML = `
    <button class="btn primary" type="button" id="day-logs-overview"><i class="ti ti-arrow-left" aria-hidden="true"></i> back to calendar</button>
    <button class="btn" type="button" id="day-logs-home"><i class="ti ti-home" aria-hidden="true"></i> home</button>`;
}

// RENDER: item step — actions for one habit on that day
function renderDayLogsItemStep(key){
  const data = loadReadonly();
  const idx = dayLogsScoped() ? dayLogsScopeIndex : dayLogsItemIndex;
  const h = data[idx];
  let row = collectDayLogRows(key,data,idx)[0];
  if(!h){
    if(dayLogsScoped()){
      $('day-logs-title').textContent = 'item';
      $('day-logs-sub').textContent = 'missing';
      $('day-logs-body').innerHTML = '<p class="field-hint">This item is no longer available.</p>';
      $('day-logs-footer').innerHTML = `<button class="btn primary" type="button" id="day-logs-done">done</button>`;
      return;
    }
    dayLogsStep = 'list';
    renderDayLogsListStep(key);
    return;
  }
  if(!row){
    row = {h,index:idx,entries:[],scheduled:[],c:habitColors(h)};
  }
  dayLogsItemIndex = idx;
  const c = row.c;
  const plannedCount = row.entries.filter(isPlanLog).length;
  const ts = new Date(`${key}T12:00:00`).getTime();
  const dateLabel = new Date(ts).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  if(dayLogsScoped()){
    $('day-logs-title').textContent = dateLabel;
    $('day-logs-sub').textContent = dayRowMeta(row) || habitTypeLabel(h.type);
  }else{
    $('day-logs-title').textContent = h.name || 'item';
    $('day-logs-sub').textContent = dayRowMeta(row);
  }

  const moveBlock = dayLogsMoving ? `
    <label class="move-inline day-move-inline">
      <input type="date" class="move-date" id="day-move-date" value="${key}" min="${todayIso()}" data-move-from="${key}" />
      <button class="mini-text-btn" type="button" data-move-go="${idx}">save</button>
      <button class="mini-text-btn" type="button" data-move-cancel>cancel</button>
    </label>` : '';

  const actionMarkup = (attrs,icon,title,copy,extraClass = '')=>`<button class="day-item-action ${extraClass}" type="button" ${attrs}>
    <i class="ti ${icon}" aria-hidden="true"></i><span><b>${title}</b><small>${copy}</small></span><i class="ti ti-chevron-right" aria-hidden="true"></i>
  </button>`;
  const actions = [];
  if(!dayLogsScoped()){
    actions.push(actionMarkup(`data-open-day-item="${idx}"`,'ti-external-link','Open item','View details, history, and schedule','primary'));
  }
  if(!dayLogsMoving && dayLogsCanLog(key) && dayLogsHabitLoggable(h)){
    actions.push(dayLogsPlanDateEditable
      ? actionMarkup('id="day-logs-log"','ti-check','Log activity','Record what you did on this day, with an optional time','primary')
      : actionMarkup(`data-log-day-item="${idx}" data-log-day="${key}"`,'ti-check','Log for this day','Mark it done on this day',dayLogsScoped() ? 'primary' : ''));
  }
  if(plannedCount && !dayLogsMoving){
    actions.push(actionMarkup(`data-move-plan="${idx}" data-plan-day="${key}"`,'ti-calendar-forward','Move plan','Choose a different day'));
    actions.push(actionMarkup(`data-remove-plan="${idx}" data-plan-day="${key}"`,'ti-calendar-x','Remove plan','Keep the item, remove it from this day','danger'));
  }
  if(dayLogsScoped() && dayLogsHabitPlannable(h) && !dayLogsMoving && dayLogsCanPlan(key)){
    actions.push(actionMarkup('id="day-logs-plan"','ti-calendar-plus','Plan this item','Add it to this day'));
    // Rhythm habits: pin or clear a soft plan-by deadline on a future day.
    if((h.type === 'keepup' || h.type === 'reduce') && key > todayIso()){
      const isThisPlanBy = h.planByDate && dateKey(h.planByDate) === key;
      if(isThisPlanBy){
        actions.push(actionMarkup(`data-clear-plan-by-day="${idx}"`,'ti-calendar-off','Clear plan-by','Remove the plan-by date for this item'));
      }else{
        actions.push(actionMarkup(`data-plan-by-day="${idx}" data-plan-day="${key}"`,'ti-calendar-due','Plan by this day','Set the plan-by date to this day'));
      }
    }
  }
  if(!dayLogsScoped() && dayLogsHabitPlannable(h) && !dayLogsMoving && dayLogsCanPlan(key) && !plannedCount){
    actions.push(actionMarkup(`data-plan-day-item="${idx}"`,'ti-calendar-plus','Plan for this day','Add it to this day, with an optional time'));
  }

  const emptyNote = !row.entries.length && !row.scheduled.length
    ? '<p class="field-hint">Nothing on this day yet for this item.</p>'
    : '';

  $('day-logs-body').innerHTML = `
    <div class="day-item-card">
      <div class="overview-item day-item-summary">
        <span class="overview-name">${iconHtml(h,c)} ${escapeHtml(h.name)}</span>
        <span class="overview-meta">${escapeHtml(typeof isEventItem === 'function' && isEventItem(h) ? 'event' : habitTypeLabel(h.type))}</span>
      </div>
      <p class="day-item-cue">${escapeHtml(typeof cardCue === 'function' ? cardCue(h) : '')}</p>
      ${dayLogsPlanDateEditable ? `<label class="field-label" for="day-entry-date">Date</label><input type="date" id="day-entry-date" class="plan-date-input" value="${key}" /><p class="field-hint">Past logs it; today or later plans it.</p>` : ''}
      ${emptyNote}
      ${moveBlock}
      ${actions.length ? `<div class="day-item-actions">${actions.join('')}</div>` : ''}
    </div>`;

  if(dayLogsPlanDateEditable){
    $('day-entry-date')?.addEventListener('input',event=>{
      const valid = Boolean(event.target.value && event.target.validity.valid);
      $('day-logs-body').querySelectorAll('.day-item-action').forEach(button=>{button.disabled = !valid;});
    });
    $('day-entry-date')?.addEventListener('change',event=>{
      if(event.target.value && event.target.validity.valid)renderDayLogs(event.target.value);
    });
    $('day-logs-title').textContent = 'Plan or log';
  }
  if(dayLogsScoped()){
    $('day-logs-footer').innerHTML = `
      <button class="btn primary" type="button" id="day-logs-done">done</button>`;
  }else{
    $('day-logs-footer').innerHTML = `
      <button class="btn primary" type="button" id="day-logs-back-list"><i class="ti ti-arrow-left" aria-hidden="true"></i> back to day</button>`;
  }
}

// RENDER: add-plan step
function renderDayLogsAddStep(key){
  if(!dayLogsCanPlan(key)){
    if(dayLogsScoped())setDayLogsStep('item',dayLogsScopeIndex);
    else setDayLogsStep('list');
    return;
  }
  const data = load();
  const ts = new Date(`${key}T12:00:00`).getTime();
  const dateLabel = new Date(ts).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  $('day-logs-title').textContent = 'Add a plan';
  $('day-logs-sub').textContent = dateLabel;

  let addOptions;
  if(dayLogsScoped()){
    const h = data[dayLogsScopeIndex];
    addOptions = h && dayLogsHabitPlannable(h) ? [{h,i:dayLogsScopeIndex}] : [];
  }else{
    addOptions = data
      .map((h,i)=>({h,i}))
      .filter(({h})=>matchesOverviewFilters(h))
      .filter(({h})=>dayLogsHabitPlannable(h))
      .sort((a,b)=>(a.h.name || '').localeCompare(b.h.name || '',undefined,{sensitivity:'base'}));
  }

  const scopedHabit = dayLogsScoped() && addOptions[0] ? addOptions[0].h : null;
  const pickerHtml = dayLogsScoped()
    ? `<p class="day-scoped-habit">${scopedHabit ? `${iconHtml(scopedHabit,colors(daysSince(scopedHabit.lastLog),scopedHabit.target,scopedHabit.type))} ${escapeHtml(scopedHabit.name)}` : 'No active item'}</p>
       <input type="hidden" id="day-log-ting" value="${addOptions[0] ? addOptions[0].i : ''}" />`
    : `<label class="field-label" for="day-log-ting">item</label>
       <select id="day-log-ting" aria-label="habit">${addOptions.length
         ? addOptions.map(({h,i})=>`<option value="${i}">${escapeHtml(h.name)}</option>`).join('')
         : '<option value="">No active items</option>'}</select>`;

  const locationHabit = scopedHabit || (addOptions[0] ? addOptions[0].h : null);
  const locationHtml = dayLogsLocationFieldHtml(locationHabit);

  $('day-logs-body').innerHTML = `
    <div class="day-add-step">
      <div class="day-step-intro"><i class="ti ti-calendar-plus" aria-hidden="true"></i><span><b>Add to this day</b><small>A time locks the slot. Location is optional for this day only.</small></span></div>
      ${pickerHtml}
      ${dayLogsPlanDateEditable ? `<label class="field-label" for="day-log-date">date</label>
      <input type="date" id="day-log-date" class="plan-date-input" value="${key}" min="${todayIso()}" />` : ''}
      <label class="field-label" for="day-log-time">time <span class="field-optional">optional</span></label>
      <input type="time" id="day-log-time" class="time-input" step="300" aria-label="optional plan time" />
      ${locationHtml}
    </div>`;

  $('day-logs-footer').innerHTML = `
    <button class="btn" type="button" id="day-logs-back-list">back</button>
    <button class="btn primary" type="button" id="day-log-add" ${addOptions.length ? '' : 'disabled'}>add plan</button>`;

  $('day-log-date')?.addEventListener('input',()=>{
    const input = $('day-log-date');
    const valid = input.validity.valid && dayLogsCanPlan(input.value);
    $('day-log-add').disabled = !valid || !addOptions.length;
    if(!valid)return;
    dayLogsKey = input.value;
    $('day-logs-sub').textContent = new Date(`${input.value}T12:00:00`)
      .toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  });

  if(!dayLogsScoped()){
    const ting = $('day-log-ting');
    // Entering from an item row should keep that item selected.
    if(ting && dayLogsItemIndex != null && addOptions.some(({i})=>i === dayLogsItemIndex)){
      ting.value = String(dayLogsItemIndex);
      const field = $('day-log-location-field');
      if(field)field.outerHTML = dayLogsLocationFieldHtml(data[dayLogsItemIndex] || null);
    }
    if(ting)ting.addEventListener('change',()=>{
      const idx = parseInt(ting.value,10);
      const field = $('day-log-location-field');
      if(!field)return;
      field.outerHTML = dayLogsLocationFieldHtml(data[idx] || null);
    });
  }
}

// RENDER: log-on-a-past-day step. Mirrors the add-plan step, but writes a real
// entry — this is how a day gets filled in after the fact now that the detail
// calendar is gone in minimal mode.
function renderDayLogsLogStep(key){
  if(!dayLogsCanLog(key)){
    if(dayLogsScoped())setDayLogsStep('item',dayLogsScopeIndex);
    else setDayLogsStep('list');
    return;
  }
  const data = load();
  const ts = new Date(`${key}T12:00:00`).getTime();
  const dateLabel = new Date(ts).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
  $('day-logs-title').textContent = key < todayIso() ? 'Log a missed day' : 'Log something';
  $('day-logs-sub').textContent = dateLabel;

  const options = dayLogsScoped()
    ? (dayLogsHabitLoggable(data[dayLogsScopeIndex]) ? [{h:data[dayLogsScopeIndex],i:dayLogsScopeIndex}] : [])
    : data
      .map((h,i)=>({h,i}))
      .filter(({h})=>matchesOverviewFilters(h))
      .filter(({h})=>dayLogsHabitLoggable(h))
      .sort((a,b)=>(a.h.name || '').localeCompare(b.h.name || '',undefined,{sensitivity:'base'}));

  const scopedHabit = dayLogsScoped() && options[0] ? options[0].h : null;
  const pickerHtml = dayLogsScoped()
    ? `<p class="day-scoped-habit">${scopedHabit ? `${iconHtml(scopedHabit,colors(daysSince(scopedHabit.lastLog),scopedHabit.target,scopedHabit.type))} ${escapeHtml(scopedHabit.name)}` : 'No active item'}</p>
       <input type="hidden" id="day-log-entry-ting" value="${options[0] ? options[0].i : ''}" />`
    : `<label class="field-label" for="day-log-entry-ting">item</label>
       <select id="day-log-entry-ting" aria-label="habit">${options.length
         ? options.map(({h,i})=>`<option value="${i}">${escapeHtml(h.name)}</option>`).join('')
         : '<option value="">No active items</option>'}</select>`;

  $('day-logs-body').innerHTML = `
    <div class="day-add-step">
      <div class="day-step-intro"><i class="ti ti-check" aria-hidden="true"></i><span><b>${key < todayIso() ? 'Add a missed log' : 'Mark it done on this day'}</b><small>${key < todayIso() ? 'This counts as if you had done it that day.' : 'Adds a real entry, just like tapping it that day.'}</small></span></div>
      ${pickerHtml}
      <label class="field-label" for="day-log-entry-time">time <span class="field-optional">optional</span></label>
      <input type="time" id="day-log-entry-time" class="time-input" step="300" aria-label="optional entry time" />
    </div>`;

  $('day-logs-footer').innerHTML = `
    <button class="btn" type="button" id="day-logs-back-list">back</button>
    <button class="btn primary" type="button" id="day-log-entry-save" ${options.length ? '' : 'disabled'}>log it</button>`;
}

// PURE: timestamp for an entry on `key`, honouring an optional HH:MM.
function dayLogsEntryTimestamp(key,timeValue){
  const base = new Date(`${key}T12:00:00`);
  if(Number.isNaN(base.getTime()))return NaN;
  const minutes = typeof timeInputToMinutes === 'function' ? timeInputToMinutes(timeValue) : null;
  if(minutes === null)return base.getTime();
  return new Date(base.getFullYear(),base.getMonth(),base.getDate(),Math.floor(minutes / 60),minutes % 60,0,0).getTime();
}

// PURE: optional location select for the add-plan step (habit places only).
function dayLogsLocationFieldHtml(h){
  const registry = typeof normalizeLocationRegistry === 'function'
    ? normalizeLocationRegistry(sortSettings?.locations) : [];
  const ids = h && typeof normalizeLocationIds === 'function'
    ? normalizeLocationIds(h.locationIds,registry) : [];
  if(!ids.length){
    return `<div id="day-log-location-field" hidden></div>`;
  }
  const options = ids.map(id=>{
    const loc = registry.find(l=>l.id === id);
    const name = loc ? loc.name : id;
    return `<option value="${escapeHtml(id)}">${escapeHtml(name)}</option>`;
  }).join('');
  return `<div id="day-log-location-field">
    <label class="field-label" for="day-log-location">location <span class="field-optional">optional</span></label>
    <select id="day-log-location" aria-label="optional plan location">
      <option value="">planner picks</option>
      ${options}
    </select>
  </div>`;
}

// RENDER: availability step
function renderDayLogsAvailStep(key){
  const ts = new Date(`${key}T12:00:00`).getTime();
  $('day-logs-title').textContent = 'Open time';
  $('day-logs-sub').textContent = new Date(ts).toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});

  const overrides = normalizeAvailabilityOverrides(sortSettings.availabilityOverrides);
  const hasOverride = Object.prototype.hasOwnProperty.call(overrides,key);
  const minutes = effectiveAvailabilityMinutes(key);
  const source = hasOverride
    ? 'custom for this date'
    : 'full day';

  $('day-logs-body').innerHTML = `
    <div class="day-availability-hero">
      <span><i class="ti ti-clock" aria-hidden="true"></i></span>
      <div><b id="day-availability-label">${overviewMinutesLabel(minutes)} open</b><small id="day-availability-source">${escapeHtml(source)}</small></div>
    </div>
    <div class="day-availability-presets" role="group" aria-label="open time presets">
      ${[0,120,240,480].map(value=>`<button type="button" class="day-availability-preset ${minutes === value ? 'on' : ''}" data-day-availability-preset="${value}">${value === 0 ? 'No time' : overviewMinutesLabel(value)}</button>`).join('')}
    </div>
    <label class="field-label" for="day-availability-minutes">custom minutes</label>
    <div class="day-availability-input-row">
      <input type="number" id="day-availability-minutes" min="0" max="1440" inputmode="numeric" value="${minutes}" aria-describedby="day-availability-help" />
      <span>minutes</span>
      <button class="mini-text-btn" id="day-availability-clear" type="button" ${hasOverride ? '' : 'hidden'}>use default</button>
    </div>
    <p class="field-hint" id="day-availability-help">Total room before busy times.</p>`;

  $('day-logs-footer').innerHTML = `
    <button class="btn" type="button" id="day-logs-back-list">back</button>
    <button class="btn primary" id="day-availability-save" type="button">save open time</button>`;
}

// RENDER: writes day availability override UI (compat for settings refresh)
function renderDayAvailability(key){
  if(dayLogsStep === 'avail' && dayLogsKey === key)renderDayLogsAvailStep(key);
}

// HYBRID: persists availability minutes, re-renders
function saveDayAvailabilityOverride(){
  if(!dayLogsKey)return;
  const minutes = Math.max(0,Math.min(1440,parseInt($('day-availability-minutes').value,10) || 0));
  const overrides = normalizeAvailabilityOverrides(sortSettings.availabilityOverrides);
  overrides[dayLogsKey] = minutes;
  updateSortSetting({availabilityOverrides:overrides},{renderNow:false});
  renderDayAvailability(dayLogsKey);
  showToast('availability saved');
}

// HYBRID: removes availability override, re-renders
function clearDayAvailabilityOverride(){
  if(!dayLogsKey)return;
  const overrides = normalizeAvailabilityOverrides(sortSettings.availabilityOverrides);
  delete overrides[dayLogsKey];
  updateSortSetting({availabilityOverrides:overrides},{renderNow:false});
  renderDayAvailability(dayLogsKey);
  showToast('availability cleared');
}

// HYBRID: navigate day-sheet steps
function setDayLogsStep(step,itemIndex = null){
  dayLogsStep = step;
  dayLogsItemIndex = itemIndex;
  if(step !== 'item')dayLogsMoving = false;
  if(dayLogsKey)renderDayLogs(dayLogsKey);
}

// HYBRID: step the open unscoped day sheet to an adjacent day
function stepDayLogsKey(deltaDays){
  if(!dayLogsKey || dayLogsScoped() || dayLogsStep !== 'list')return;
  const ts = new Date(`${dayLogsKey}T12:00:00`).getTime();
  if(!Number.isFinite(ts))return;
  const nextKey = dateKey(ts + deltaDays * 86400000);
  dayLogsKey = nextKey;
  renderDayLogs(nextKey);
  if(($('overview-sheet')?.classList.contains('open') || (typeof paneTierActive === 'function' && paneTierActive())) && typeof renderOverview === 'function'){
    renderOverview();
  }
}

// HYBRID: open the Add sheet cleanly from Calendar Overview (optionally pre-filled with a date)
function openAddForCalendarDay(dayKey = ''){
  if(typeof closeSearch === 'function')closeSearch();
  if(typeof applyAddDefaults === 'function')applyAddDefaults();
  if(dayKey && typeof switchAddType === 'function'){
    switchAddType('task');
    const due = $('ting-due-date');
    if(due)due.value = dayKey;
    if(typeof syncTaskDueUi === 'function')syncTaskDueUi();
    if(typeof refreshAddAvailability === 'function')refreshAddAvailability();
  }
  if(typeof revealAddActions === 'function')revealAddActions();
  if(typeof openSheet === 'function')openSheet('add-sheet',{focusEl:$('ting-message')});
}

// HYBRID: close day sheet and clear scope
function closeDayLogsSheet({refreshOverview = false} = {}){
  dayLogsKey = null;
  resetDayLogsStep();
  closeSheet('day-logs-sheet');
  const rev = typeof plannerDataRevision === 'function' ? plannerDataRevision() : -2;
  if(refreshOverview){
    if(rev === _dayLogsOpenedRev && syncOverviewSelectedDay(null))return;
    if(typeof renderOverview === 'function')renderOverview();
  }else if(rev !== _dayLogsOpenedRev && typeof refreshOpenViews === 'function'){
    refreshOpenViews();
  }
}
