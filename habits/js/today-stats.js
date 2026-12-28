// TODAY'S PROGRESS: one optional card, off Home until someone asks for it.
// It lives in Calendar once there is something to show, and pinning moves it to
// the top of Home. It never appears in both places. Open hours, weather and
// missed items stay on the day headers, so the card does not repeat them.

let _todayStatsDay = null;

// The last agenda mounted today. A filter that hides every row leaves Home
// without a week, and the totals should not change because of a filter.
function todayStatsDay(now,week = null){
  const source = week && Array.isArray(week.days) && week.days.length ? week : mountedAgendaWeek(now);
  if(source)_todayStatsDay = source.days[0];
  return _todayStatsDay && dayStart(_todayStatsDay.dayBase) === dayStart(now) ? _todayStatsDay : null;
}

function todayStatsModel(data,settings,now = Date.now(),week = null){
  const day = todayStatsDay(now,week);
  const progress = agendaDayProgress(data,settings,day,dayStart(now),now);
  const open = new Set(progress.items.filter(h=>!agendaItemDoneOnDay(h,dayStart(now))).map(h=>h.hid));
  // Only work still on the agenda has a time. A missed item has no slot left.
  let minutesLeft = 0;
  for(const [hid,rows] of progress.groups){
    if(!open.has(hid))continue;
    for(const row of rows)if(progress.active.has(row) && row.end > row.start)minutesLeft += (row.end - row.start) / 60000;
  }
  const total = progress.items.length;
  return {total,done:total - open.size,minutesLeft:Math.round(minutesLeft)};
}

function todayStatsCopy({total,done,minutesLeft}){
  const title = !total ? 'Nothing planned today'
    : done === total ? 'All done today'
    : done ? `${done} of ${total} done today` : `${total} planned today`;
  return {title,sub:total > done && minutesLeft ? `about ${preciseOpenDuration(minutesLeft)} left` : ''};
}

function todayStatsHtml(model,pinned){
  const {title,sub} = todayStatsCopy(model);
  const share = model.total ? Math.round(model.done / model.total * 100) : 0;
  const pinLabel = pinned ? 'unpin from Home' : 'pin to Home';
  return `<div class="today-stats${model.total && model.done === model.total ? ' is-complete' : ''}" role="group" aria-label="today’s progress">
    <button type="button" class="today-stats-main" data-today-stats-open aria-haspopup="dialog">
      <span class="today-stats-ring" style="--done:${share}%" aria-hidden="true"><i class="ti ti-check"></i></span>
      <span class="today-stats-copy"><b>${title}</b>${sub ? `<small>${sub}</small>` : ''}</span>
    </button>
    <button type="button" class="today-stats-pin" data-today-stats-pin aria-pressed="${pinned}" aria-label="${pinLabel}" title="${pinLabel}"><i class="ti ${pinned ? 'ti-pin-filled' : 'ti-pin'}" aria-hidden="true"></i></button>
  </div>`;
}

function paintTodayStats(host,html){
  if(!host)return;
  host.hidden = !html;
  if(host._todayStatsHtml === html)return;
  host._todayStatsHtml = html;
  // Logging updates the card in place, so keep keyboard focus where it was.
  const focused = host.contains(document.activeElement)
    ? (document.activeElement.matches('[data-today-stats-pin]') ? '[data-today-stats-pin]' : '[data-today-stats-open]') : '';
  host.innerHTML = html;
  if(focused)host.querySelector(focused)?.focus({preventScroll:true});
}

// RENDER: both homes for the card. Does no work while neither is showing.
function renderTodayStats({week = null,overview = false} = {}){
  const home = $('today-stats'),calendar = $('overview-today-stats');
  if(!home || !calendar)return;
  const pinned = Boolean(sortSettings?.showTodayStats);
  const calendarOpen = overview || paneTierActive() || $('overview-sheet').classList.contains('open');
  const onHome = pinned && !searchQuery.trim();
  const inCalendar = !pinned && calendarOpen && !sortSettings?.minimalMode
    && overviewRangeFilter === 'recent' && overviewRecentOffset === 0;
  // Keep the newest agenda even when hidden, so pinning has it at hand.
  todayStatsDay(Date.now(),week);
  let homeHtml = '',calendarHtml = '';
  if(onHome || inCalendar){
    const data = loadReadonly();
    if(data.length){
      const model = todayStatsModel(data,sortSettings,Date.now(),week);
      if(onHome)homeHtml = todayStatsHtml(model,true);
      // Calendar waits for a first completion: an empty score helps nobody.
      else if(model.total && data.some(h=>h.lastLog != null))calendarHtml = todayStatsHtml(model,false);
    }
  }
  paintTodayStats(home,homeHtml);
  paintTodayStats(calendar,calendarHtml);
}

// Presentation only: the mounted plan is reused, never solved again.
function setTodayStatsPinned(pinned){
  updateSortSetting({showTodayStats:pinned},{renderNow:false});
  renderTodayStats();
}

function onTodayStatsClick(event){
  if(isScrollGuarded(event.target))return;
  if(event.target.closest('[data-today-stats-pin]')){
    const pinned = !sortSettings.showTodayStats;
    setTodayStatsPinned(pinned);
    showToast(pinned ? 'pinned to Home' : sortSettings.minimalMode ? 'removed from Home' : 'moved back to Calendar');
  }else if(event.target.closest('[data-today-stats-open]')){
    openDayLogsAfterCalendarGesture(todayIso(),{hideAgenda:true});
  }
}
$('today-stats')?.addEventListener('click',onTodayStatsClick);
$('overview-today-stats')?.addEventListener('click',onTodayStatsClick);
