// Shared sheet controls, toast/undo UI, and forgiving pointer handling.

// ---------------------------------------------------------------------------
// FILE PURPOSE (React Native port reference):
//  - This file manages sheet modals, toast/undo notifications, and pane layout.
//  - In the RN port, sheets become @gorhom/bottom-sheet and toasts become an
//    animated overlay.
//  - RENDER functions become React components.
//  - HANDLER/WIRE functions become useEffect hooks or gesture callbacks.
// ---------------------------------------------------------------------------

// Tiers that should use the right pane for detail/overview instead of a sheet.
// (paneTierActive is defined in config.js)

// PURE: returns the detail pane element
function getPane() {
  return $('pane-detail');
}

// PURE: returns the overview pane element
function getOverviewPane() {
  return $('pane-overview');
}

// Find the inner .sheet element for a given sheet wrap, regardless of whether
// it's still inside the wrap or has been moved to a pane.
// PURE: locates a sheet inner element in wrap or pane
function getSheetInner(sheetId) {
  const wrap = $(sheetId);
  if (!wrap) return null;
  const inWrap = wrap.querySelector('.sheet');
  if (inWrap) return inWrap;
  const pane = getPane();
  if (pane && pane.dataset.activeSheet === sheetId) {
    return pane.querySelector('.sheet');
  }
  const overviewPane = getOverviewPane();
  if (overviewPane && sheetId === 'overview-sheet') {
    return overviewPane.querySelector('.overview-sheet');
  }
  return null;
}

// The overview sheet is a permanent pane on wide tiers. Move its inner content
// between #overview-sheet (modal wrap, mobile-portrait only) and #pane-overview
// (right-side pane, all wide tiers) based on the current tier.
// RENDER: moves overview sheet between wrap and pane
function ensureOverviewPlacement() {
  const wrap = $('overview-sheet');
  const pane = getOverviewPane();
  if (!wrap || !pane) return;
  const inner = wrap.querySelector('.sheet.overview-sheet')
    || pane.querySelector('.sheet.overview-sheet');
  if (!inner) return;
  if (paneTierActive()) {
    if (inner.parentElement !== pane) {
      wrap.removeChild(inner);
      pane.appendChild(inner);
    }
  } else {
    if (inner.parentElement !== wrap) {
      pane.removeChild(inner);
      wrap.appendChild(inner);
    }
  }
}

// RENDER: mounts a sheet into the detail pane
function mountInPane(sheetId) {
  const pane = getPane();
  if (!pane) return null;
  const sheet = $(sheetId);
  if (!sheet) return null;
  // Find the inner — it might be in the wrap (initial state) or in the pane (after previous mount)
  let inner = sheet.querySelector('.sheet') || pane.querySelector('.sheet');
  pane.innerHTML = '';
  pane.removeAttribute('hidden');
  if (inner) {
    inner.dataset.paneMounted = '1';
    pane.appendChild(inner);
  }
  pane.dataset.activeSheet = sheetId;
  document.body.classList.add('pane-active');
  syncBrowserBack();
  return inner;
}

// RENDER: unmounts the detail pane and restores sheet wrap
function unmountPane() {
  const pane = getPane();
  if (!pane || !pane.dataset.activeSheet) return;
  const sheetId = pane.dataset.activeSheet;
  const inner = pane.querySelector('.sheet');
  if (inner) {
    delete inner.dataset.paneMounted;
    // Move the inner back to its sheet wrap
    const wrap = $(sheetId);
    if (wrap) wrap.appendChild(inner);
  }
  pane.innerHTML = '';
  if (!paneTierActive()) pane.setAttribute('hidden','');
  delete pane.dataset.activeSheet;
  document.body.classList.remove('pane-active');
  syncBrowserBack();
  window.tingsVoice?.pageCloses();
}

// PURE: calendar date without relative words, e.g. "Thu, Dec 31"
function snoozeDayText(ts,now = Date.now()){
  const date = new Date(ts);
  const sameYear = date.getFullYear() === new Date(now).getFullYear();
  // Early next year still reads clearly without the year.
  const near = ts - now < 180 * 86400000;
  return date.toLocaleDateString(undefined,{
    weekday:'short',month:'short',day:'numeric',...(sameYear || near ? {} : {year:'numeric'})
  });
}

// PURE: concise human label for a YYYY-MM-DD snooze date
function snoozeDateLabel(key,now = Date.now()){
  if(!key || !/^\d{4}-\d{2}-\d{2}$/.test(key))return '';
  const todayKey = dateKey(now);
  if(key === todayKey)return 'today';
  const [y,m,d] = key.split('-').map(Number);
  const dt = new Date(y,m - 1,d,12,0,0,0);
  const diff = Math.round((dayStart(dt.getTime()) - dayStart(now)) / 86400000);
  if(diff === 1)return 'tomorrow';
  return snoozeDayText(dt.getTime(),now);
}

// PURE: clock label for an optional snooze return time
function snoozeFormatClock(ts){
  return new Date(ts).toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'});
}

// PURE: month offset >= 0 from today's calendar month to a YYYY-MM-DD key
function snoozeMonthDiffFromToday(key,now = Date.now()){
  if(!key || !/^\d{4}-\d{2}-\d{2}$/.test(key))return 0;
  const [y,m] = key.split('-').map(Number);
  const ref = new Date(now);
  return Math.max(0,(y - ref.getFullYear()) * 12 + ((m - 1) - ref.getMonth()));
}

// PURE: when a snoozed item returns, e.g. "7:30 PM", "tomorrow", "Thu, Dec 31, 2 PM"
function snoozeReturnLabel(ts,now = Date.now()){
  const day = snoozeDateLabel(dateKey(ts),now);
  if(ts === dayStart(ts))return day;
  return day === 'today' ? snoozeFormatClock(ts) : `${day}, ${snoozeFormatClock(ts)}`;
}

// PURE: the turn after the current one for a routine habit, on an allowed day
function snoozeNextTurnTs(h,now = Date.now()){
  if(!h || h.type !== 'keepup' || isOpportunityHabit(h))return null;
  const today = dayStart(now);
  const gap = rhythmFillsEveryEligibleDay(h) ? 1 : Math.max(1,Math.round(effectiveTarget(h)));
  const due = nextEligibleDate(h,Math.max(today,h.lastLog ? offsetCalendarDay(h.lastLog,gap) : today));
  return due === null ? null : nextEligibleDate(h,offsetCalendarDay(due,gap));
}

// PURE: true when returning at ts would miss a task's still-upcoming deadline
function snoozeMissesDue(h,ts,now = Date.now()){
  const when = taskWhen(h);
  if(when === null || when === undefined)return false;
  const deadline = isTimedTask(h) ? when : offsetCalendarDay(when,1);
  return deadline > now && ts >= deadline;
}

// PURE: six one-tap returns. Whole-day choices return at the start of the day;
// two names for the same day keep only the plainer one.
function snoozeChoices(h,now = Date.now()){
  const today = dayStart(now);
  const weekday = new Date(today).getDay();
  const inDays = days=>offsetCalendarDay(today,days);
  const month = new Date(today);
  month.setMonth(month.getMonth() + 1);
  // Jan 31 + 1 month would roll into March; settle on the last day instead.
  if(month.getDate() !== new Date(today).getDate())month.setDate(0);
  const due = taskWhen(h);
  const days = [];
  const add = (key,label,ts)=>{
    if(ts && ts > now && !days.some(choice=>choice.ts === ts))days.push({key,label,ts});
  };
  add('tomorrow','Tomorrow',inDays(1));
  if(due)add('due','Day it’s due',dayStart(due));
  add('turn','Next time due',snoozeNextTurnTs(h,now));
  add('weekend',weekday === 0 || weekday === 6 ? 'Next weekend' : 'This weekend',inDays((6 - weekday) || 7));
  add('week','Next week',inDays((8 - weekday) % 7 || 7));
  add('fortnight','In 2 weeks',inDays(14));
  add('month','In a month',month.getTime());
  return [
    {key:'hour',label:'In 1 hour',ts:now + 3600000,hours:1},
    {key:'hours',label:'In 3 hours',ts:now + 3 * 3600000,hours:3},
    ...days.slice(0,4).sort((a,b)=>a.ts - b.ts)
  ];
}

function snoozeSheetItem(){
  return snoozeIdx === null ? null : load()[snoozeIdx] || null;
}

// RENDER: first step — current state, one-tap returns, and ways into the calendar
function renderSnoozeChoices(h,now){
  const returnTs = habitSnoozeReturnTs(h,now);
  $('snooze-status').hidden = returnTs === null;
  $('snooze-status-text').textContent = returnTs === null ? '' : `Snoozed until ${snoozeReturnLabel(returnTs,now)}`;
  $('snooze-choices-label').textContent = returnTs === null ? 'come back' : 'or come back';
  $('snooze-choices').innerHTML = snoozeChoices(h,now).map(choice=>{
    const late = snoozeMissesDue(h,choice.ts,now);
    const when = choice.hours
      ? `${snoozeFormatClock(choice.ts)}${dateKey(choice.ts) === dateKey(now) ? '' : ' tomorrow'}`
      : snoozeDayText(choice.ts,now);
    return `<button type="button" class="snooze-choice" data-snooze-choice="${choice.key}" data-snooze-ts="${choice.ts}"${choice.hours ? ` data-snooze-hours="${choice.hours}"` : ''}><b>${choice.label}</b><small${late ? ' class="late"' : ''}>${escapeHtml(when)}${late ? ' <span>· after due</span>' : ''}</small></button>`;
  }).join('');
  const skipped = habitUpcomingSnoozedDates(h,now);
  const names = skipped.slice(0,2).map(key=>snoozeDateLabel(key,now)).join(' · ');
  $('snooze-days-sub').textContent = skipped.length
    ? `Skipping ${names}${skipped.length > 2 ? ` +${skipped.length - 2}` : ''}`
    : 'Hide only the days you mark';
}

// RENDER: second step — one return date, or a set of skipped days
function renderSnoozeCalendar(h,now){
  const todayKey = dateKey(now);
  const pickingDays = snoozeStep === 'days';
  const frame = monthFrame(snoozeCalOffset);
  $('snooze-cal-month').textContent = frame.label;
  $('snooze-cal-prev').disabled = snoozeCalOffset <= 0;

  const time = String($('snooze-until-time').value || '').trim();
  $('snooze-cal-time-row').hidden = pickingDays;
  $('snooze-until-time-clear').hidden = !time;
  $('snooze-time-hint').hidden = Boolean(time);

  const heads = ['s','m','t','w','t','f','s'].map(day=>`<div class="cal-head" aria-hidden="true">${day}</div>`);
  const blanks = Array.from({length:frame.first.getDay()},()=>'<div class="cal-day blank" aria-hidden="true"></div>');
  const days = Array.from({length:frame.last.getDate()},(_,idx)=>{
    const key = dateKey(new Date(frame.year,frame.month,idx + 1).getTime());
    const past = key < todayKey;
    const selected = pickingDays ? snoozeCalSelectedDates.has(key) : key === snoozeCalUntilKey;
    const inRange = !pickingDays && key >= todayKey && key < snoozeCalUntilKey;
    const classes = ['cal-day',past ? 'past' : 'pickable'];
    if(key === todayKey)classes.push('today');
    if(inRange)classes.push('in-range');
    if(selected)classes.push('selected');
    return `<button type="button" class="${classes.join(' ')}" data-snooze-cal-day="${key}"${past ? ' disabled' : ''} aria-label="${escapeHtml(snoozeDateLabel(key,now))}" aria-pressed="${selected}">${idx + 1}</button>`;
  });
  $('snooze-cal-grid').innerHTML = [...heads,...blanks,...days].join('');

  let label = 'pick a date';
  let ready = false;
  let note = '';
  let late = false;
  if(pickingDays){
    const picked = [...snoozeCalSelectedDates].sort();
    const saved = habitUpcomingSnoozedDates(h,now);
    ready = picked.join() !== saved.join();
    label = picked.length === 1 ? `skip ${snoozeDateLabel(picked[0],now)}`
      : picked.length ? `skip ${picked.length} days`
      : saved.length ? 'stop skipping days' : 'pick days';
    if(picked.length > 1){
      note = picked.slice(0,4).map(key=>snoozeDateLabel(key,now)).join(' · ') + (picked.length > 4 ? ` +${picked.length - 4}` : '');
    }
  }else if(snoozeCalUntilKey){
    const ts = parseSnoozeDateUntil(snoozeCalUntilKey,time);
    ready = ts !== null && ts > now;
    if(ready){
      label = `snooze until ${snoozeReturnLabel(ts,now)}`;
      late = snoozeMissesDue(h,ts,now);
      if(late)note = `After it’s due, ${snoozeReturnLabel(taskWhen(h),now)}`;
    }else{
      label = 'pick another time';
      note = ts === null ? 'That time doesn’t exist on this day.' : 'That time has already passed.';
    }
  }
  const apply = $('snooze-dates-apply');
  apply.disabled = !ready;
  apply.textContent = label;
  $('snooze-dates-clear').hidden = !pickingDays || !snoozeCalSelectedDates.size;
  const summary = $('snooze-cal-summary');
  summary.hidden = !note;
  summary.textContent = note;
  summary.classList.toggle('late',late);
}

// RENDER: paints the snooze sheet for the current step
function renderSnoozeSheet(){
  const h = snoozeSheetItem();
  if(!h)return;
  const now = Date.now();
  const choosing = snoozeStep === 'choices';
  $('snooze-icon').hidden = !choosing;
  $('snooze-back').hidden = choosing;
  $('snooze-step-choices').hidden = !choosing;
  $('snooze-step-calendar').hidden = choosing;
  $('snooze-eyebrow').textContent = choosing ? 'snooze' : h.name;
  $('snooze-title').textContent = choosing ? h.name : snoozeStep === 'days' ? 'Skip days' : 'Come back on';
  if(choosing)renderSnoozeChoices(h,now);
  else renderSnoozeCalendar(h,now);
}

// HYBRID: moves between the choices and the calendar, starting from saved state
function setSnoozeStep(step){
  const h = snoozeSheetItem();
  if(!h)return;
  const from = snoozeStep;
  const now = Date.now();
  snoozeStep = step;
  snoozeTimeSuggested = false;
  const until = h.snoozedUntil && now < h.snoozedUntil ? h.snoozedUntil : null;
  const upcoming = habitUpcomingSnoozedDates(h,now);
  snoozeCalUntilKey = until ? dateKey(until) : '';
  snoozeCalSelectedDates = new Set(upcoming);
  snoozeCalOffset = snoozeMonthDiffFromToday(step === 'days' ? upcoming[0] : snoozeCalUntilKey,now);
  const at = until && until !== dayStart(until) ? new Date(until) : null;
  $('snooze-until-time').value = at
    ? `${String(at.getHours()).padStart(2,'0')}:${String(at.getMinutes()).padStart(2,'0')}` : '';
  const hadFocus = $('snooze-sheet').contains(document.activeElement);
  renderSnoozeSheet();
  getSheetInner('snooze-sheet').scrollTop = 0;
  // The focused control was just hidden; land on its counterpart.
  if(hadFocus){
    const next = step === 'choices' ? document.querySelector(`[data-snooze-step="${from}"]`) : $('snooze-back');
    next?.focus({preventScroll:true});
  }
}

// HANDLER: picks a return date or toggles a skipped day
function pickSnoozeCalendarDay(key){
  if(snoozeStep === 'days'){
    if(!snoozeCalSelectedDates.delete(key))snoozeCalSelectedDates.add(key);
  }else{
    const input = $('snooze-until-time');
    snoozeCalUntilKey = snoozeCalUntilKey === key ? '' : key;
    // Coming back today only makes sense later today, so offer a time.
    const now = new Date();
    if(snoozeCalUntilKey === dateKey(now.getTime()) && !input.value && now.getHours() < 23){
      input.value = `${String(Math.min(23,now.getHours() + 2)).padStart(2,'0')}:00`;
      snoozeTimeSuggested = true;
    }else if(snoozeTimeSuggested){
      input.value = '';
      snoozeTimeSuggested = false;
    }
  }
  renderSnoozeSheet();
}

// RENDER: syncs the detail snooze row for the current hide state
function syncDetailSnoozeAction(h){
  const btn = $('detail-snooze');
  if(!btn)return;
  const returnTs = habitSnoozeReturnTs(h);
  const upcoming = returnTs === null ? habitUpcomingSnoozedDates(h) : [];
  const text = returnTs !== null ? `Until ${snoozeReturnLabel(returnTs)}`
    : upcoming.length === 1 ? `Skipping ${snoozeDateLabel(upcoming[0])}`
    : upcoming.length ? `Skipping ${upcoming.length} upcoming days` : '';
  const sub = btn.querySelector('small');
  btn.querySelector('b').textContent = returnTs === null ? 'snooze' : 'snoozed';
  sub.hidden = !text;
  sub.textContent = text;
}

// HYBRID: opens snooze sheet and seeds its UI from state
function openSnooze(i){
  const h = load()[i];
  if(!h)return;
  snoozeIdx = i;
  setSnoozeStep('choices');
  const fromDetail = snoozeFromDetail;
  openSheet('snooze-sheet',{reopen:()=>{
    const index = load().findIndex(item=>item.hid === h.hid);
    if(index < 0)return;
    snoozeFromDetail = fromDetail;
    openSnooze(index);
  }});
}

function closeSnoozeSheet(){
  if(snoozeFromDetail && detailIdx !== null){
    const h = load()[detailIdx];
    if(h){
      syncDetailSnoozeAction(h);
      $('detail-head-card').classList.toggle('snoozed',habitIsSnoozed(h));
    }
  }
  snoozeIdx = null;
  snoozeFromDetail = false;
  closeSheet('snooze-sheet');
}

// HANDLER: applies snooze until timestamp and re-renders
function doSnoozeUntil(i,until){
  const data = load();
  if(!data[i])return false;
  const wasSnoozed = habitIsSnoozed(data[i]);
  const previous = data[i].snoozedUntil || null;
  const previousDates = Array.isArray(data[i].snoozedDates) ? data[i].snoozedDates.slice() : [];
  const name = toastItemName(data[i]);
  data[i].snoozedUntil = until;
  // Skipped days next to the return date can push it later; report the real one.
  const returnTs = habitSnoozeReturnTs(data[i]) || until;
  if(!save(data))return false;
  showActionToast(`Snoozed until ${snoozeReturnLabel(returnTs)} · ${name}`,{type:'hide',idx:i,snoozedUntil:previous,snoozedDates:previousDates,openAction:false,undoLabel:wasSnoozed ? 'undo' : 'show'});
  render();
  // A snooze may leave the plan's clocks unchanged; still repaint its saved
  // visibility and Show action from the mounted week immediately.
  if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
  return true;
}

// HANDLER: snoozes until a picked local date (and optional HH:MM return time)
function doSnoozeUntilDate(i,dateKeyStr,timeStr = ''){
  const until = parseSnoozeDateUntil(dateKeyStr,timeStr);
  return until !== null && until > Date.now() && doSnoozeUntil(i,until);
}

// HANDLER: saves specific calendar dates to skip (single or multiple days)
function doSnoozeDates(i,dates){
  const data = load();
  if(!data[i])return false;
  const todayKey = todayIso();
  const clean = normalizeSnoozedDates(dates).filter(k=>k >= todayKey);
  const previous = data[i].snoozedUntil || null;
  const previousDates = Array.isArray(data[i].snoozedDates) ? data[i].snoozedDates.slice() : [];
  const name = toastItemName(data[i]);
  data[i].snoozedDates = clean;
  if(!save(data))return false;
  const msg = clean.length === 0 ? 'No longer skipping days'
    : clean.length === 1 ? `Skipping ${snoozeDateLabel(clean[0])}` : `Skipping ${clean.length} days`;
  showActionToast(`${msg} · ${name}`,{type:'hide',idx:i,snoozedUntil:previous,snoozedDates:previousDates,openAction:false,undoLabel:'undo'});
  refreshOpenViews();
  if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
  return true;
}

// HANDLER: clears an active snooze so the habit is visible again today
function doUnsnooze(i){
  const data = load();
  if(!data[i])return;
  const now = Date.now();
  if(!habitIsSnoozed(data[i],now))return;
  const previous = data[i].snoozedUntil || null;
  const previousDates = Array.isArray(data[i].snoozedDates) ? data[i].snoozedDates.slice() : [];
  const name = toastItemName(data[i]);
  data[i].snoozedUntil = null;
  clearSnoozedDateForDay(data[i],now);
  if(save(data)){
    showActionToast(`Showing · ${name}`,{type:'hide',idx:i,snoozedUntil:previous,snoozedDates:previousDates,openAction:false,undoLabel:'hide'});
    refreshOpenViews();
    if(typeof renderHomePresentationOnly === 'function')renderHomePresentationOnly();
  }
}

// HANDLER: snoozes a habit by a number of hours
function doSnoozeHours(i,hours){
  return doSnoozeUntil(i,Date.now() + hours * 3600000);
}

// HYBRID: opens activity sheet and seeds its UI from state
function openActivity(i){
  const h = load()[i];
  if(!h)return;
  activityIdx = i;
  $('activity-name').textContent = h.name;
  renderActivity(h);
  openSheet('activity-sheet',{reopen:()=>{
    const index = load().findIndex(item=>item.hid === h.hid);
    if(index >= 0)openActivity(index);
  }});
}

// RENDER: renders activity log UI for a habit
function renderActivity(h){
  const logs = normalizeLogs(h.logs);
  const nowKey = dateKey(Date.now());
  const actual = actualLogs(h.logs);
  const past = logs
    .filter(log=>!isPlanLog(log) && dateKey(logTime(log)) <= nowKey)
    .map(log=>{
      const ts = logTime(log);
      const obj = typeof log === 'object' ? log : null;
      return {
        ts,
        kind:'entry',
        detail:activityEntryDetail(actual,ts),
        value:obj ? logValue(obj) : null,
        minutes:obj ? logMinutes(obj) : null,
        note:obj ? logNote(obj) : ''
      };
    })
    .sort((a,b)=>b.ts-a.ts);
  const future = logs
    .filter(log=>isPlanLog(log) && dateKey(logTime(log)) >= nowKey)
    .map(log=>({ts:logTime(log),kind:'plan'}))
    .sort((a,b)=>a.ts-b.ts);
  const topics = normalizeTopics(h.topics);
  $('activity-sub').textContent = [
    cardCue(h),
    h.type === 'zero' ? 'stop' : `${h.target || 7}d rhythm`,
    topics.length ? topics.join(', ') : ''
  ].filter(Boolean).join(' · ');
  $('activity-summary').innerHTML = activitySummary(h,actual,future);
  const futureHtml = future.length ? activitySection('future plans',future.slice(0,6)) : '';
  const pastHtml = past.length ? activitySection('recent activity',past.slice(0,12),past.length - 12) : '';
  const hasActivity = Boolean(futureHtml || pastHtml);
  $('activity-list').innerHTML = hasActivity
    ? `${futureHtml}${pastHtml}`
    : '<p class="activity-empty">No entries or future plans yet.</p>';
}

// PURE: builds activity summary metrics HTML
function activitySummary(h,actual,future){
  const frame = monthFrame(0);
  const thisMonth = actual.filter(ts=>{
    const d = new Date(ts);
    return d.getFullYear() === frame.year && d.getMonth() === frame.month;
  }).length;
  const last = actual.length ? entryWhen(actual[actual.length - 1]) : 'none';
  const next = activityNextMoment(h,future);
  const spacing = averageSpacing(actual);
  return [
    activityMetric('ti-list-check','total',actual.length || '0'),
    activityMetric('ti-calendar-check','month',thisMonth || '0'),
    activityMetric('ti-history','last',last),
    activityMetric(next.icon,'next',next.label),
    spacing ? activityMetric('ti-arrows-left-right','avg gap',spacing) : ''
  ].join('');
}

// PURE: builds a single activity metric HTML span
function activityMetric(icon,label,value){
  return `<span class="activity-metric"><i class="ti ${icon}" aria-hidden="true"></i><b>${escapeHtml(String(value))}</b><small>${escapeHtml(label)}</small></span>`;
}

// PURE: computes next activity moment and icon
function activityNextMoment(h,future){
  if(future.length)return {icon:'ti-calendar-event',label:entryWhen(future[0].ts)};
  if(h.type === 'zero')return {icon:'ti-shield-check',label:h.lastLog ? 'rebuilding' : 'clear'};
  if(!h.lastLog)return {icon:'ti-player-play',label:'ready'};
  const due = offsetCalendarDay(h.lastLog,Math.floor(Math.max(1,effectiveTarget(h)))) + (Math.max(1,effectiveTarget(h)) % 1) * 86400000;
  return {icon:'ti-calendar-time',label:entryWhen(due)};
}

// PURE: computes detail string for an activity entry
function activityEntryDetail(actual,ts){
  const idx = actual.indexOf(ts);
  if(idx > 0){
    const gap = Math.max(1,Math.round((ts - actual[idx - 1]) / 86400000));
    return `${gap}d gap`;
  }
  return 'first entry';
}

// PURE: computes average gap label between recent logs
function averageSpacing(actual){
  if(actual.length < 2)return '';
  const gaps = [];
  for(let i = Math.max(1,actual.length - 6); i < actual.length; i++){
    gaps.push(Math.max(1,Math.round((actual[i] - actual[i - 1]) / 86400000)));
  }
  const avg = Math.round(gaps.reduce((sum,gap)=>sum + gap,0) / gaps.length);
  return `${avg}d`;
}

// PURE: builds an activity list section HTML
function activitySection(title,items,moreCount = 0){
  return `<section class="activity-section">
    <span class="overview-section-title">${title}</span>
    ${items.map(item=>{
      const d = new Date(item.ts);
      const label = d.toLocaleDateString(undefined,{weekday:'short',month:'short',day:'numeric'});
      const detail = item.kind === 'plan' ? entryWhen(item.ts) : item.detail || d.toLocaleDateString(undefined,{year:'numeric'});
      const icon = item.kind === 'plan' ? 'ti-calendar-event' : 'ti-check';
      const extras = item.kind === 'entry' ? activityEntryExtras(item) : '';
      return `<div class="activity-item ${item.kind}">
        <span class="overview-name"><i class="ti ${icon}" aria-hidden="true"></i>${escapeHtml(label)}</span>
        <span class="overview-meta">${escapeHtml(detail)}</span>
        ${extras}
      </div>`;
    }).join('')}
    ${moreCount > 0 ? `<div class="activity-more">${moreCount} older ${moreCount === 1 ? 'entry' : 'entries'}</div>` : ''}
  </section>`;
}

// PURE: optional value/minutes/note line for an activity entry.
function activityEntryExtras(item){
  if(!item)return '';
  const bits = [];
  if(item.minutes != null)bits.push(`${item.minutes}m`);
  if(item.value != null && Number.isFinite(Number(item.value)))bits.push(`${item.value}`);
  const note = String(item.note || '').trim();
  const meta = bits.length ? `<span class="activity-extras-meta">${escapeHtml(bits.join(' · '))}</span>` : '';
  const noteHtml = note ? `<span class="activity-extras-note">${escapeHtml(note)}</span>` : '';
  return (meta || noteHtml) ? `<div class="activity-extras">${meta}${noteHtml}</div>` : '';
}

// HANDLER: deletes a habit and shows undo
function doNuke(i, opts){
  const data = load();
  const removed = data[i];
  if(!removed)return null;
  if(isDeviceCalendarTask(removed)){showToast('Remove this meeting in your calendar, or stop calendar sync in Settings.');return null;}
  // Cancel any scheduled push before removing.
  if(typeof cancelPush === 'function' && typeof reminderSignature === 'function' && removed.type === 'task'){
    cancelPush(reminderSignature(removed));
  }
  // Drop or renumber the global timer so idx cannot retarget another habit.
  if(typeof habitTimer !== 'undefined' && habitTimer){
    if(habitTimer.idx === i){
      if(typeof clearHabitTimerSilent === 'function')clearHabitTimerSilent();
    }else if(habitTimer.idx > i){
      habitTimer.idx -= 1;
    }
  }
  if(typeof valueLogIdx !== 'undefined' && valueLogIdx != null){
    if(valueLogIdx === i){
      valueLogIdx = null;
      valueLogAfter = null;
      valueLogMinutes = null;
      if(typeof closeSheet === 'function')closeSheet('value-log-sheet');
    }else if(valueLogIdx > i){
      valueLogIdx -= 1;
    }
  }
  data.splice(i,1);
  if(removed.externalId && typeof rebuildCalendarCredits === 'function'){
    rebuildCalendarCredits(data,loadSortSettings().calendarCreditHabitId,{preserveBefore:dayStart(Date.now())});
  }
  if(typeof pruneOrderConstraintsForHabit === 'function'){
    pruneOrderConstraintsForHabit(removed,[],Date.now());
  }
  if(save(data)){
    if(!(opts && opts.silent)){
      showActionToast(`Removed ${toastItemName(removed)}`,{type:'delete',idx:i,hid:removed.hid,habit:removed,openAction:false,undoLabel:'restore'});
      if(!queueHomeActionSettle(pendingAction))render();
    }
    return removed;
  }
  return null;
}

// RENDER: adjusts keyboard lift CSS variable for open sheets
let nativeKeyboardRestHeight = 0;
let nativeKeyboardLayoutWidth = 0;
let nativeKeyboardRestSafeBottom = 0;
let nativeIosKeyboardHeight = 0;
let nativeIosKeyboardDuration = 0;
let nativeIosKeyboardDurTimer = 0;
let nativeIosKeyboardHideTimer = 0;
let keyboardViewportAtRest = false;
// Don't show the returning bottom controls halfway up the screen while the
// keyboard is still dismissing. Reopening cancels the exit immediately.
let returningSearchDock = null;
function syncSearchDockExit(dock,opening){
  if(!dock || paneTierActive())return;
  dock.getAnimations().filter(a=>a.id==='search-return').forEach(a=>a.cancel());
  clearTimeout(nativeIosKeyboardHideTimer);
  nativeIosKeyboardHideTimer = 0;
  if(returningSearchDock){
    returningSearchDock.classList.remove('waiting-for-keyboard');
    returningSearchDock = null;
  }
  if(opening)return;
  const layoutHeight = document.documentElement.clientHeight;
  const imeUp = keyboardUsesIosNativeInset()
    ? nativeIosKeyboardHeight > 2
    : keyboardResizesWebView()
      ? nativeKeyboardRestHeight - layoutHeight > 2
      : layoutHeight - (window.visualViewport?.height || layoutHeight) > 2;
  if(imeUp){
    returningSearchDock = dock;
    dock.classList.add('waiting-for-keyboard');
    nativeIosKeyboardHideTimer = setTimeout(()=>{
      nativeIosKeyboardHideTimer = 0;
      if(returningSearchDock){
        revealSearchDock(returningSearchDock);
        returningSearchDock = null;
      }
    },450);
  }else{
    dock.classList.remove('waiting-for-keyboard');
  }
}
function revealSearchDock(dock){
  dock.classList.remove('waiting-for-keyboard');
  if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
    dock.animate([{opacity:0},{opacity:1}],{id:'search-return',duration:160,easing:'ease-out'});
  }
}

// Safari can report the smaller viewport well after the keyboard starts
// covering the page. Keep the footer's flex space, but reveal its buttons
// only once, at their final position. A hardware keyboard sends no resize.
let addActionsFallback = 0;
let addActionsSettle = 0;
function revealAddActions(){
  clearTimeout(addActionsFallback);
  clearTimeout(addActionsSettle);
  addActionsFallback = addActionsSettle = 0;
  $('add-sheet').classList.remove('awaiting-add-keyboard');
}
function prepareAddActions(){
  revealAddActions();
  if(paneTierActive() || !matchMedia('(pointer:coarse)').matches
    || document.body.classList.contains('keyboard-visible') || window.TingsCoach?.state().active)return;
  $('add-sheet').classList.add('awaiting-add-keyboard');
  addActionsFallback = setTimeout(revealAddActions,1000);
}

// Android SystemBars resizes the WebView itself; iOS keeps the WKWebView
// full-screen and reports the exact docked keyboard overlap via
// __tingsIosKeyboard so the window backdrop is never exposed.
function keyboardResizesWebView(){
  const native = window.TingsNative;
  return Boolean(native?.isNative && native.platform === 'android'
    && Math.abs((window.visualViewport?.scale || 1) - 1) < 0.01);
}
function keyboardUsesIosNativeInset(){
  const native = window.TingsNative;
  return Boolean(native?.isNative && native.platform === 'ios'
    && Math.abs((window.visualViewport?.scale || 1) - 1) < 0.01);
}
function setIosKeyboardTransition(durationMs){
  clearTimeout(nativeIosKeyboardDurTimer);
  nativeIosKeyboardDurTimer = 0;
  const style = document.documentElement.style;
  // iOS spring keyboards report ~380ms total settle time while most travel
  // happens in the first ~250ms; capping keeps bottom composers aligned with
  // the top edge of the rising/falling keyboard.
  const dur = durationMs > 0 ? Math.min(220,Math.round(durationMs)) : 0;
  style.setProperty('--ios-kb-dur',`${dur}ms`);
  if(dur > 0){
    nativeIosKeyboardDurTimer = setTimeout(()=>{
      nativeIosKeyboardDurTimer = 0;
      style.setProperty('--ios-kb-dur','0ms');
    },dur + 80);
  }
}
let nativeIosKeyboardHiding = false;
let nativeIosKeyboardHideClearTimer = 0;
let iosKeyboardGlideState = null;
function iosKeyboardGlideDuration(durationMs){
  return durationMs > 0 ? Math.max(240,Math.min(380,Math.round(durationMs))) : 0;
}
function isIosKeyboardHiding(){
  return Boolean(nativeIosKeyboardHiding);
}
function clearIosKeyboardHiding(syncChrome = false){
  clearTimeout(nativeIosKeyboardHideClearTimer);
  nativeIosKeyboardHideClearTimer = 0;
  if(!nativeIosKeyboardHiding)return;
  nativeIosKeyboardHiding = false;
  if(syncChrome && typeof syncDetailEditingChrome === 'function')syncDetailEditingChrome();
}
function cancelIosKeyboardGlide(wrapFilter = null){
  const state = iosKeyboardGlideState;
  if(!state)return;
  if(wrapFilter && state.wrap !== wrapFilter)return;
  iosKeyboardGlideState = null;
  state.panel?.classList.remove('ios-kb-gliding','ios-kb-gliding-hide');
  if(state.target)state.target.style.willChange = '';
  try{ state.anim?.cancel(); }catch(_){}
}
function topOpenIosKeyboardSheet(){
  if(paneTierActive())return null;
  let best = null,bestZ = -Infinity;
  document.querySelectorAll('.sheet-wrap.open').forEach(wrap=>{
    if(wrap.classList.contains('sheet-entering') || wrap.classList.contains('sheet-exiting'))return;
    const z = parseInt(getComputedStyle(wrap).zIndex,10) || 0;
    if(z >= bestZ){ bestZ = z; best = wrap; }
  });
  return best;
}
function iosKeyboardGlideDescriptor(wrap){
  if(!wrap)return null;
  const id = wrap.id;
  const inner = getSheetInner(id);
  if(!inner)return null;
  if(id === 'detail-sheet'){
    if(!inner.classList.contains('detail-ask-on') || inner.classList.contains('detail-search-open') || inner.classList.contains('detail-field-editing'))return null;
    const dock = inner.querySelector(':scope > .sheet-search-dock');
    return dock && dock.getClientRects().length ? {kind:'dock',wrap,panel:inner,target:dock} : null;
  }
  if(id === 'assistant-sheet'){
    const dock = inner.querySelector('.assistant-compose');
    return dock && !dock.hidden ? {kind:'dock',wrap,panel:inner,target:dock} : null;
  }
  if(id === 'add-sheet'){
    const dock = inner.querySelector('.add-actions');
    return dock ? {kind:'dock',wrap,panel:inner,target:dock} : null;
  }
  if(id === 'feedback-sheet'){
    const dock = inner.querySelector('.feedback-actions');
    return dock ? {kind:'dock',wrap,panel:inner,target:dock} : null;
  }
  if(id === 'locations-manager-sheet' || id === 'weather-manager-sheet' || id === 'busy-manager-sheet' || id === 'family-sheet'){
    const dock = [...inner.querySelectorAll(':scope > .manager-footer, :scope > .manager-bulk-bar')]
      .find(el=>!el.hidden && el.getClientRects().length);
    return dock ? {kind:'dock',wrap,panel:inner,target:dock} : null;
  }
  if(['bulk-edit-sheet','value-log-sheet','bulk-batch-sheet','presence-picker-sheet','home-filter-sheet','calendar-filter-sheet','location-picker-sheet','block-edit-sheet','travel-edit-sheet','snooze-sheet'].includes(id)){
    return {kind:'sheet',wrap,panel:inner,target:inner};
  }
  return null;
}
let pendingIosEntryStart = null;
function clearPendingIosEntryStart(wrap){
  if(!pendingIosEntryStart)return;
  if(wrap && pendingIosEntryStart.wrap !== wrap)return;
  clearTimeout(pendingIosEntryStart.timer);
  pendingIosEntryStart = null;
}
window.__tingsIosKeyboard = function(height,durationMs = 0,willShow = false){
  const next = Math.max(0,Math.round(Number(height) || 0));
  const prev = nativeIosKeyboardHeight;
  nativeIosKeyboardDuration = Math.max(0,Math.round(Number(durationMs) || 0));
  const modalEntering = Boolean(document.querySelector('.sheet-wrap.sheet-entering'));
  const modalExiting = Boolean(document.querySelector('.sheet-wrap.sheet-exiting'));
  const glideDur = !modalEntering && !modalExiting && prev !== next
    && !matchMedia('(prefers-reduced-motion: reduce)').matches
    ? iosKeyboardGlideDuration(nativeIosKeyboardDuration) : 0;
  const desc = glideDur > 0 ? iosKeyboardGlideDescriptor(topOpenIosKeyboardSheet()) : null;
  const beforeBottom = desc ? desc.target.getBoundingClientRect().bottom : null;
  if(desc)cancelIosKeyboardGlide();
  if(next === 0 && prev > 0 && glideDur > 0){
    clearTimeout(nativeIosKeyboardHideClearTimer);
    nativeIosKeyboardHiding = true;
    nativeIosKeyboardHideClearTimer = setTimeout(()=>clearIosKeyboardHiding(true),glideDur + 120);
  }else if(next > 0 || glideDur === 0){
    clearIosKeyboardHiding(false);
  }
  if(next !== prev){
    nativeIosKeyboardHeight = next;
    updateKeyboardLift();
    if(next > 0 && !modalEntering && !desc)requestAnimationFrame(keepFocusedInputVisible);
  }else if(willShow && typeof flushPendingIosDetailAskTyping === 'function'){
    flushPendingIosDetailAskTyping();
  }
  if(desc && beforeBottom !== null){
    const targetBottom = desc.target.getBoundingClientRect().bottom;
    if(desc.kind === 'dock'){
      const rising = next > prev;
      const glideClass = rising ? 'ios-kb-gliding' : 'ios-kb-gliding-hide';
      desc.panel.classList.add(glideClass);
      const layoutBottom = rising ? desc.target.getBoundingClientRect().bottom : targetBottom;
      const fromY = Math.round(beforeBottom - layoutBottom);
      const toY = Math.round(targetBottom - layoutBottom);
      if(Math.abs(fromY - toY) >= 2){
        desc.target.style.willChange = 'transform';
        const anim = desc.target.animate([
          {transform:`translate3d(0,${fromY}px,0)`},
          {transform:`translate3d(0,${toY}px,0)`}
        ],{duration:glideDur,easing:SHEET_IOS_EASE,fill:rising ? 'forwards' : 'none'});
        const state = {wrap:desc.wrap,panel:desc.panel,target:desc.target,anim};
        iosKeyboardGlideState = state;
        const finish = ()=>{
          if(iosKeyboardGlideState !== state)return;
          iosKeyboardGlideState = null;
          desc.panel.classList.remove('ios-kb-gliding','ios-kb-gliding-hide');
          desc.target.style.willChange = '';
          try{ anim.cancel(); }catch(_){}
          if(!rising)clearIosKeyboardHiding(true);
          else if(next > 0)requestAnimationFrame(keepFocusedInputVisible);
        };
        anim.addEventListener('finish',finish,{once:true});
        anim.addEventListener('cancel',finish,{once:true});
      }else{
        desc.panel.classList.remove('ios-kb-gliding','ios-kb-gliding-hide');
        if(!rising)clearIosKeyboardHiding(true);
      }
    }else{
      const dy = Math.round(beforeBottom - targetBottom);
      if(Math.abs(dy) >= 2){
        desc.target.style.willChange = 'transform';
        const anim = desc.target.animate([
          {transform:`translate3d(0,${dy}px,0)`},
          {transform:'translate3d(0,0,0)'}
        ],{duration:glideDur,easing:SHEET_IOS_EASE});
        const state = {wrap:desc.wrap,panel:desc.panel,target:desc.target,anim};
        iosKeyboardGlideState = state;
        const finish = ()=>{
          if(iosKeyboardGlideState !== state)return;
          iosKeyboardGlideState = null;
          desc.target.style.willChange = '';
          if(next > 0)requestAnimationFrame(keepFocusedInputVisible);
        };
        anim.addEventListener('finish',finish,{once:true});
        anim.addEventListener('cancel',finish,{once:true});
      }else if(next > 0){
        requestAnimationFrame(keepFocusedInputVisible);
      }
    }
  }
  if((willShow || next > 0) && pendingIosEntryStart){
    pendingIosEntryStart.start();
  }
};
window.__tingsIosKeyboardDidHide = function(){
  clearTimeout(nativeIosKeyboardHideTimer);
  nativeIosKeyboardHideTimer = 0;
  cancelIosKeyboardGlide();
  if(nativeIosKeyboardHeight !== 0){
    nativeIosKeyboardHeight = 0;
    updateKeyboardLift();
  }
  clearIosKeyboardHiding(true);
  if(returningSearchDock){
    revealSearchDock(returningSearchDock);
    returningSearchDock = null;
  }
};
// These are written on <html>. Inherited, each change styles every card and
// every hidden page again, and a page cannot open smoothly on an old phone.
// Chrome only: Safari does not pass a later change on to what inherits them by
// name (tokens.css), which would leave footers behind the keyboard.
const KEYBOARD_VALUES = [
  '--keyboard-viewport-bottom', '--add-viewport-height', '--keyboard-dock-safe-bottom',
  '--detail-footer-safe-bottom', '--add-footer-safe-bottom', '--assistant-viewport-top',
  '--compact-sheet-top', '--picker-viewport-top', '--detail-viewport-top',
  '--settings-viewport-top', '--search-viewport-top', '--keyboard-lift'
];
if(/Chrome\//.test(navigator.userAgent) && window.CSS?.registerProperty){
  KEYBOARD_VALUES.forEach(name=>CSS.registerProperty({name,syntax:'*',inherits:false}));
}
function updateKeyboardLift(){
  const detailMounted = getPane()?.dataset.activeSheet === 'detail-sheet';
  const addOpen = $('add-sheet').classList.contains('open');
  const assistantOpen = $('assistant-sheet')?.classList.contains('open');
  const detailOpen = detailMounted || $('detail-sheet')?.classList.contains('open');
  const settingsOpen = $('settings-sheet')?.classList.contains('open');
  const managerOpen = $('locations-manager-sheet')?.classList.contains('open')
    || $('weather-manager-sheet')?.classList.contains('open')
    || $('busy-manager-sheet')?.classList.contains('open')
    || $('family-sheet')?.classList.contains('open');
  const searchOpen = document.querySelector('.bottom-nav')?.classList.contains('search-open');
  const feedbackOpen = $('feedback-sheet')?.classList.contains('open');
  const compactSheetOpen = ['home-filter-sheet','calendar-filter-sheet','presence-picker-sheet','bulk-edit-sheet','bulk-batch-sheet','value-log-sheet'].some(id=>$(id)?.classList.contains('open'));
  const snoozeOpen = $('snooze-sheet')?.classList.contains('open');
  const picker = $('location-picker-sheet');
  const pickerOpen = picker?.classList.contains('open');
  const voiceTyping = document.body.classList.contains('voice-typing');
  const needsLift = (voiceTyping || pickerOpen || addOpen || settingsOpen || managerOpen || feedbackOpen || compactSheetOpen || snoozeOpen || ((!paneTierActive() || detailMounted)
    && (assistantOpen || detailOpen || searchOpen))) && window.visualViewport;
  // innerHeight, dvh and visualViewport can update on different IME frames.
  // Use the actual CSS layout height and a single visible bottom coordinate;
  // subtracting a stale innerHeight from a newly resized dock lifts it twice.
  const layoutHeight = document.documentElement.clientHeight;
  // Capacitor's Android SystemBars adapter already removes the IME area from
  // the WebView. During that resize, visualViewport can briefly subtract the
  // same IME again (Pixel: layout 540px, visualViewport 190px). At normal zoom
  // the resized layout is the authoritative edge for Android; iOS stays
  // full-screen and supplies nativeIosKeyboardHeight directly from UIKit.
  const nativeResized = keyboardResizesWebView();
  const iosInset = keyboardUsesIosNativeInset();
  if(nativeResized){
    const width = document.documentElement.clientWidth;
    if(width !== nativeKeyboardLayoutWidth){nativeKeyboardRestHeight = 0;nativeKeyboardRestSafeBottom = 0;nativeKeyboardLayoutWidth = width;}
    const prevRest = nativeKeyboardRestHeight;
    nativeKeyboardRestHeight = Math.max(nativeKeyboardRestHeight,layoutHeight);
    if(window.TingsNative.platform === 'android' && layoutHeight === nativeKeyboardRestHeight && (nativeKeyboardRestSafeBottom === 0 || nativeKeyboardRestHeight !== prevRest)){
      nativeKeyboardRestSafeBottom = Math.max(nativeKeyboardRestSafeBottom,
        parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--content-safe-bottom')) || 0);
    }
  }
  const visibleBottom = needsLift && iosInset
    ? Math.max(0,layoutHeight - nativeIosKeyboardHeight)
    : needsLift && !nativeResized
      ? Math.min(layoutHeight,window.visualViewport.height + window.visualViewport.offsetTop) : layoutHeight;
  const keyboard = Math.max(0,layoutHeight - visibleBottom);
  const viewport = window.visualViewport;
  keyboardViewportAtRest = nativeResized
    ? layoutHeight === nativeKeyboardRestHeight
    : iosInset
      ? nativeIosKeyboardHeight <= 2
      : !viewport || (viewport.height >= layoutHeight - 1 && Math.abs(viewport.offsetTop) < 1);
  // Use the full height loss, including the part Safari panned past.
  const imeHeight = nativeResized
    ? nativeKeyboardRestHeight - layoutHeight
    : iosInset
      ? nativeIosKeyboardHeight
      : layoutHeight - (viewport?.height || layoutHeight);
  if(returningSearchDock && !iosInset && imeHeight<=2){
    clearTimeout(nativeIosKeyboardHideTimer);
    nativeIosKeyboardHideTimer = 0;
    revealSearchDock(returningSearchDock);
    returningSearchDock = null;
  }
  document.body.classList.toggle('keyboard-visible',Boolean(needsLift && imeHeight > 80 && Math.abs((viewport?.scale || 1) - 1) < 0.01));
  if(addOpen && addActionsFallback && document.body.classList.contains('keyboard-visible')){
    clearTimeout(addActionsSettle);
    // Native iOS reports the final docked keyboard height immediately on
    // keyboardWillChangeFrame, so reveal actions right away so they ride up
    // with the rising Add sheet instead of popping in after it lands.
    if(iosInset)revealAddActions();
    else addActionsSettle = setTimeout(revealAddActions,70);
  }
  if(pickerOpen){
    picker.classList.toggle('kb-visible',picker.classList.contains('kb-open') && imeHeight > 80);
  }
  const style = document.documentElement.style;
  // Safari can pan the visual viewport as well as shrink it for the IME.
  // Keep the whole assistant in that visible rectangle, including its header.
  // These root-level custom properties inherit into every element, so each
  // set/remove invalidates style document-wide. Rest them at the CSS fallback
  // value (0px) behind guarded writes so repeated sheet opens stay clean.
  const nativeOwnsViewport = nativeResized || iosInset;
  if(assistantOpen && !paneTierActive()){
    const top = needsLift && !nativeOwnsViewport ? Math.max(0,window.visualViewport.offsetTop) : 0;
    if(style.getPropertyValue('--assistant-viewport-top') !== `${top}px`)style.setProperty('--assistant-viewport-top', `${top}px`);
  }else if(style.getPropertyValue('--assistant-viewport-top') !== '0px')style.setProperty('--assistant-viewport-top','0px');
  const sheetTop = compactSheetOpen && needsLift && !nativeOwnsViewport
    ? Math.max(0,Math.min(window.visualViewport.offsetTop,layoutHeight - window.visualViewport.height)) : 0;
  if(style.getPropertyValue('--compact-sheet-top') !== `${sheetTop}px`)style.setProperty('--compact-sheet-top',`${sheetTop}px`);
  const pickerTop = pickerOpen && needsLift && !nativeOwnsViewport
    ? Math.max(0,Math.min(window.visualViewport.offsetTop,layoutHeight - window.visualViewport.height)) : 0;
  if(style.getPropertyValue('--picker-viewport-top') !== `${pickerTop}px`)style.setProperty('--picker-viewport-top',`${pickerTop}px`);
  // Detail's composer uses the same visible rectangle. Safari pans the
  // viewport to reveal a focused dock; anchoring only its bottom loses the
  // item header above the visible screen.
  if(detailOpen && !paneTierActive()){
    // iOS can report a leftover pan while opening/locking the page, before
    // its viewport scroll event catches up. A full-height viewport needs no
    // offset; applying that stale pan pushes the header down for one frame.
    const room = needsLift ? Math.max(0,layoutHeight - window.visualViewport.height) : 0;
    const top = needsLift && !nativeOwnsViewport ? Math.max(0,Math.min(window.visualViewport.offsetTop,room)) : 0;
    if(style.getPropertyValue('--detail-viewport-top') !== `${top}px`)style.setProperty('--detail-viewport-top',`${top}px`);
  }else if(style.getPropertyValue('--detail-viewport-top') !== '0px')style.setProperty('--detail-viewport-top','0px');
  if(settingsOpen && !paneTierActive()){
    const room = needsLift ? Math.max(0,layoutHeight - window.visualViewport.height) : 0;
    const top = needsLift && !nativeOwnsViewport ? Math.max(0,Math.min(window.visualViewport.offsetTop,room)) : 0;
    if(style.getPropertyValue('--settings-viewport-top') !== `${top}px`)style.setProperty('--settings-viewport-top',`${top}px`);
  }else if(style.getPropertyValue('--settings-viewport-top') !== '0px')style.setProperty('--settings-viewport-top','0px');
  if(searchOpen && !paneTierActive()){
    const room = needsLift ? Math.max(0,layoutHeight - window.visualViewport.height) : 0;
    const top = needsLift && !nativeOwnsViewport ? Math.max(0,Math.min(window.visualViewport.offsetTop,room)) : 0;
    if(style.getPropertyValue('--search-viewport-top') !== `${top}px`)style.setProperty('--search-viewport-top',`${top}px`);
  }else if(style.getPropertyValue('--search-viewport-top') !== '0px')style.setProperty('--search-viewport-top','0px');
  // SystemBars clears the bottom safe inset after the WebView resize. The
  // keyboard already covers it in that intervening frame, so omit it now.
  if(nativeResized){
    // Resolve against the dock's containing block so CSS handles even the
    // first resized frame, before the queued viewport callback has run.
    const restInset = `${nativeKeyboardRestSafeBottom}px`;
    const safeBottom = `max(0px,calc(100% - ${nativeKeyboardRestHeight}px + ${restInset}))`;
    if(style.getPropertyValue('--keyboard-dock-safe-bottom') !== safeBottom)style.setProperty('--keyboard-dock-safe-bottom',safeBottom);
    const detailSafeBottom = `max(0px,calc(100dvh - ${nativeKeyboardRestHeight}px + ${restInset}))`;
    if(style.getPropertyValue('--detail-footer-safe-bottom') !== detailSafeBottom)style.setProperty('--detail-footer-safe-bottom',detailSafeBottom);
    if(style.getPropertyValue('--add-footer-safe-bottom') !== detailSafeBottom)style.setProperty('--add-footer-safe-bottom',detailSafeBottom);
  }else if(iosInset){
    // The iOS WebView stays full-screen, so subtract the keyboard height from
    // the home-indicator inset directly; the keyboard already covers it.
    const safeBottom = `max(0px,calc(var(--content-safe-bottom) - ${keyboard}px))`;
    if(style.getPropertyValue('--keyboard-dock-safe-bottom') !== safeBottom)style.setProperty('--keyboard-dock-safe-bottom',safeBottom);
    if(style.getPropertyValue('--detail-footer-safe-bottom'))style.removeProperty('--detail-footer-safe-bottom');
    if(style.getPropertyValue('--add-footer-safe-bottom'))style.removeProperty('--add-footer-safe-bottom');
  }else{
    if(style.getPropertyValue('--keyboard-dock-safe-bottom'))style.removeProperty('--keyboard-dock-safe-bottom');
    if(style.getPropertyValue('--detail-footer-safe-bottom'))style.removeProperty('--detail-footer-safe-bottom');
    if(style.getPropertyValue('--add-footer-safe-bottom'))style.removeProperty('--add-footer-safe-bottom');
  }
  // Native Android layout already follows both keyboard directions. On iOS
  // the WebView stays full-screen and subtracts nativeIosKeyboardHeight via
  // calc(100dvh - Npx) so orientation changes stay exact.
  const bottom = nativeResized ? '100%'
    : iosInset ? `calc(100dvh - ${keyboard}px)` : `${visibleBottom}px`;
  if(style.getPropertyValue('--keyboard-viewport-bottom') !== bottom)style.setProperty('--keyboard-viewport-bottom',bottom);
  // Add is a flex layout, so its height must use viewport units on native;
  // a percentage would resolve inside the wide modal's padded container.
  const addHeight = nativeResized ? '100dvh' : bottom;
  if(style.getPropertyValue('--add-viewport-height') !== addHeight)style.setProperty('--add-viewport-height',addHeight);
  const value = `${keyboard}px`;
  if(style.getPropertyValue('--keyboard-lift') !== value)style.setProperty('--keyboard-lift',value);
  if(typeof syncDetailEditingChrome === 'function'){
    const detailInner = detailOpen ? null : getSheetInner('detail-sheet');
    if(detailOpen || detailInner?.classList.contains('detail-editing') || detailInner?.classList.contains('detail-field-editing') || detailInner?.classList.contains('detail-ask-typing')){
      syncDetailEditingChrome();
    }
  }
}

function syncSheetKeyboardLift(){
  // The viewport listeners handle resizes. A regular sheet open with the
  // keyboard down doesn't need a layout read between rendering and painting.
  if(document.activeElement?.matches('input,textarea,select,[contenteditable="true"]')){
    updateKeyboardLift();
  }else if(!keyboardViewportAtRest){
    scheduleKeyboardLayout();
  }
}

// The IME can emit resize and scroll several times in one frame. Apply the
// latest geometry once, then reveal only an input that is actually covered.
let keyboardLayoutFrame = null;
let keyboardGeometryPending = false;
function scheduleKeyboardLayout(updateGeometry = true){
  keyboardGeometryPending ||= Boolean(updateGeometry);
  if(keyboardLayoutFrame !== null)return;
  keyboardLayoutFrame = requestAnimationFrame(()=>{
    keyboardLayoutFrame = null;
    if(keyboardGeometryPending)updateKeyboardLift();
    keyboardGeometryPending = false;
    keepFocusedInputVisible();
  });
}

// RENDER: reveals covered editing fields without recentering visible ones.
function keepFocusedInputVisible(){
  const active = document.activeElement;
  // These fields live in a dock which already follows the keyboard. Scrolling
  // their ancestors fights the browser's keyboard pan and the Home scroll reset.
  if(!active || active.matches('#habit-search,#detail-search-input,#detail-ask-input,#settings-search-input,#assistant-input,#bulk-search,#bulk-settings-search,#picker-search'))return;
  if(!active.matches('input,textarea,[contenteditable="true"]'))return;
  // Never read mid-transform rects during sheet entry; they would mistake an
  // offscreen rising input for a keyboard-covered one and scroll the form down.
  if(active.closest('.sheet-wrap.sheet-entering'))return;
  let host = active.closest('.detail-sheet .detail-page,.add-content,.assistant-sheet,.settings-stack,.manager-body,.feedback-body,.bulk-edit-scroll,.bulk-batch-scroll,.value-log-stack,.picker-content');
  if(!host)return;
  // Minimal detail sections share the Settings scroll, rather than scrolling
  // independently. Reveal the field in the element that can actually move.
  if(host.matches('.detail-page') && detailIsSingleView())host = host.closest('.detail-minimal-settings') || host;
  if(paneTierActive() && !active.closest('.detail-sheet .detail-page,.add-content,.settings-stack,.manager-body,.feedback-body,.bulk-edit-scroll,.bulk-batch-scroll,.value-log-stack,.picker-content'))return;
  const target = active.closest('.picker-coords-row') || active;
  const rect = target.getBoundingClientRect();
  const bounds = host.getBoundingClientRect();
  const viewport = keyboardResizesWebView()
    ? {offsetTop:0,height:document.documentElement.clientHeight}
    : keyboardUsesIosNativeInset()
      ? {offsetTop:0,height:Math.max(0,document.documentElement.clientHeight - nativeIosKeyboardHeight)}
      : window.visualViewport;
  const top = Math.max(bounds.top,viewport?.offsetTop || 0) + 8;
  const footer = active.closest('.detail-sheet,.add-sheet,.settings-sheet,.manager-sheet,.feedback-sheet,.bulk-edit-sheet,.bulk-batch-sheet')?.querySelector('.sheet-search-dock,.add-actions,.manager-footer,.manager-bulk-bar,.feedback-actions,.bulk-edit-actions,.bulk-ai-dock,.bulk-batch-actions');
  const footerTop = footer?.getClientRects().length ? footer.getBoundingClientRect().top : Infinity;
  const bottom = Math.min(bounds.bottom,footerTop,(viewport?.offsetTop || 0) + (viewport?.height || innerHeight)) - 8;
  if(rect.top >= top && rect.bottom <= bottom)return;
  // Change just this scroll host, not the document or the horizontal detail
  // pager. Instant scrolling avoids restarting a smooth scroll at every step.
  const delta = rect.bottom > bottom ? rect.bottom - bottom : rect.top - top;
  host.scrollTo({top:host.scrollTop + delta,behavior:'instant'});
}

// Move the search input to the top app bar on wide tiers, back to bottom nav on phone-portrait.
// RENDER: reparents search input based on tier
function reparentSearch() {
  const input = $('habit-search');
  const clear = $('clear-search');
  if (!input) return;
  const target = paneTierActive() ? $('app-bar-search') : $('nav-search');
  if (!target) return;
  if (input.parentElement !== target) {
    target.appendChild(input);
    if (clear) target.appendChild(clear);
  }
}

// Keep one existing dismissal control reachable. Reuse its handler and DOM
// node so cleanup, pointer guards and delegated navigation keep working.
function ensureSheetExit(id){
  const inner = getSheetInner(id);
  if(!inner || id === 'detail-sheet' || inner.querySelector('[data-sheet-dismissal]'))return;
  const buttons = [...inner.querySelectorAll('button[id]')];
  const target = buttons.find(b=>/(?:head-close|close)$/.test(b.id))
    || buttons.find(b=>/(?:cancel|not-now)$/.test(b.id));
  if(!target)return;
  target.dataset.sheetDismissal = 'true';
  const prefix = id.replace(/-sheet$/,'');
  buttons.filter(b=>b !== target && ([prefix+'-close',prefix+'-head-close'].includes(b.id)
    || (b.id === prefix+'-done' && /^(done|close|back to chart)$/i.test(b.textContent.trim())))).forEach(button=>{
    button.classList.add('sheet-exit-redundant');
    const row = button.parentElement;
    if(row.classList.contains('btn-row') && [...row.children].every(child=>child.classList.contains('sheet-exit-redundant')))row.hidden = true;
  });
  const head = target.closest('.about-hero,.overview-page-head,.context-sheet-head,.capacity-sheet-head,.day-logs-head,.activity-head,.assistant-head,.home-filter-sheet-head,.utility-sheet-head,.sample-habits-head,.feedback-head,.wv-head,.manager-head');
  if(head){
    head.classList.add('sheet-exit-head');
    return;
  }
  // Settings and the add sheet already keep cancel in a dedicated footer
  // beside the primary action. So do the location picker, doing-now, the
  // travel/block editors and the other confirm sheets: a cancel that sits in
  // a footer row beside a distinct primary action stays there — pinning it to
  // a sticky top row orphans the primary button at the bottom. When the exit
  // control IS the primary (sample-habits "done"), promotion stays available
  // so the exit survives tall scrolling sheets.
  if(target.closest('.settings-actions,.add-actions'))return;
  const footerRow = target.closest('.btn-row');
  if(footerRow && !target.classList.contains('primary') && footerRow.querySelector('.btn.primary'))return;
  const bar = document.createElement('div');bar.className = 'sheet-exit';
  target.classList.add('sheet-exit-button');
  bar.append(target);
  const grab = inner.querySelector(':scope > .sheet-grab');
  if(grab)grab.after(bar);
  else inner.prepend(bar);
}

// System Back reuses the visible screen's dismissal control, including its
// cleanup/return behavior. Android invokes this through MainActivity. The
// browser back button and trackpad swipe pop the history entry below.
//
// A finger from the left edge goes back. On iOS the system slides a whole page
// away; a drawer, and anything that lies on a page, is closed here instead,
// because that slide would show a page that is not the one underneath. Other
// touch browsers use this handler for all of it.
// A finger from the right edge does nothing: what somebody closed stays closed.
let sheetOpenSequence = 0;
function nextBackSequence(){ return String(++sheetOpenSequence); }
const EDGE_BACK_ZONE = 28;
// The system listens to the outermost points only. Cards start right beside them.
const IOS_EDGE_ZONE = 20;
const EDGE_BACK_SLOP = 8;
const EDGE_DRAG_OWNERS = 'input[type="range"], [role="slider"], .leaflet-container, .free-day-track, .free-day-chips';
const EDGE_BACK_IGNORE = 'button, a, input, textarea, select, [contenteditable="true"], ' + EDGE_DRAG_OWNERS;

function edgeBackSurface(id){
  const pane = getPane();
  if(pane?.dataset.activeSheet === id)return pane;
  const wrap = $(id);
  return wrap?.classList.contains('open') ? wrap : null;
}

// What one Back press dismisses. `surface` is the sheet that should track the
// finger; drawers and inner overlays (picker, menu, in-sheet search, a day-log
// step) leave it null so the page underneath stays put. `entry` says whether it
// has a browser history entry of its own.
function appBackPlan(){
  const visible = button=>button && !button.disabled && button.getClientRects().length > 0;
  const click = button=>()=>{if(!visible(button))return false; button.click(); return true;};
  const plan = (signature, run, surface, entry)=>({signature, run, surface:surface || null, entry:Boolean(entry)});
  const page = (signature, run, id)=>plan(signature, run, isBottomSheet(id) && !paneTierActive() ? null : edgeBackSurface(id), true);
  if($('time-step-picker')?.classList.contains('open')){
    return plan('time-picker', click($('time-step-picker-done')));
  }
  for(const id of ['agenda-pair-scanner','agenda-pair-approval']){
    if(visible($(id)))return plan('pair:'+id, click($(id+'-cancel')));
  }
  if(window.TingsCoach?.state().active){
    const back = document.querySelector('[data-coach-back]');
    if(visible(back))return plan('coach', click(back));
    // Reuse the tour's two-tap end control on its first screen too.
    return plan('coach', click(document.querySelector('[data-coach-skip]')));
  }
  // The voice panel stays below the pages it opened: Back undoes the last thing first.
  const panel = window.tingsVoice?.active() && $('voice-panel');
  const newer = id=>Number($(id)?.dataset.backSequence || 0) > Number(panel.dataset.backSequence || 0);
  if(panel && ![...document.querySelectorAll('.sheet-wrap.open')].some(wrap=>newer(wrap.id)) && !newer(getPane()?.dataset.activeSheet)){
    return plan('voice', ()=>{window.tingsVoice.close();return true;}, null, browserLayerEntries());
  }
  const sheets = [...document.querySelectorAll('.sheet-wrap.open')];
  sheets.sort((a,b)=>Number(getComputedStyle(b).zIndex || 0) - Number(getComputedStyle(a).zIndex || 0)
    || Number(b.dataset.backSequence || 0) - Number(a.dataset.backSequence || 0));
  // Picking items is left before an item page that stands beside the list.
  const picking = typeof homeSelectActive === 'function' && homeSelectActive();
  const id = sheets[0]?.id || (picking ? '' : getPane()?.dataset.activeSheet);
  if(id){
    if(id === 'location-picker-sheet' && visible($('picker-search-back'))){
      return plan('picker-search', click($('picker-search-back')));
    }
    if(id === 'week-sheet' && visible($('week-view-options-close'))){
      return plan('week-options', click($('week-view-options-close')));
    }
    if(id === 'detail-sheet'){
      if(visible($('detail-custom-app-cancel')))return plan('detail-app', click($('detail-custom-app-cancel')));
      if(visible($('detail-mark-menu')) && typeof setDetailMarkMenuOpen === 'function'){
        return plan('detail-menu', ()=>{setDetailMarkMenuOpen(false); return true;});
      }
      if($('detail-search-panel') && !$('detail-search-panel').hidden)return plan('detail-search', click($('detail-cool')));
      if(!$('detail-delete-confirm').hidden)return plan('detail-delete', click($('detail-delete-no')));
      if(detailEditActive())return plan('detail-edit', ()=>{restoreDetailTune();return true;});
      if(typeof detailVoiceActive === 'function' && detailVoiceActive())return plan('detail-voice', ()=>{detailVoiceCancel();return true;});
      if(getSheetInner('detail-sheet')?.classList.contains('detail-ask-on') && detailSummaryDraft())return plan('detail-draft', ()=>detailSummaryClearDraft());
      return page('detail:' + $(id)?.dataset.backSequence, ()=>{dismissDetail();return true;}, id);
    }
    if(id === 'snooze-sheet' && visible($('snooze-back')))return plan('snooze-step', click($('snooze-back')));
    if(id === 'day-logs-sheet' && visible($('day-logs-back')))return plan('day-logs-step', click($('day-logs-back')));
    if(id === 'settings-sheet'){
      if($('settings-search-panel') && !$('settings-search-panel').hidden)return plan('settings-search', ()=>{setSettingsSearchOpen(false); return true;});
      if(visible($('backup-import-no')))return plan('settings-import', click($('backup-import-no')));
      if(visible($('calendar-pdf-cancel')))return plan('settings-pdf', click($('calendar-pdf-cancel')));
    }
    return page('sheet:' + id + ':' + $(id)?.dataset.backSequence, ()=>{
      ensureSheetExit(id);
      const exit = getSheetInner(id)?.querySelector('[data-sheet-dismissal]');
      if(visible(exit)){exit.click(); return true;}
      // All standard sheets have a close/cancel control. Keep dynamically
      // contributed sheets dismissible too, without choosing a save action.
      closeSheet(id);
      return true;
    }, id);
  }
  if(picking){
    return plan('home-select', ()=>{homeSelectExit();return true;}, null, browserLayerEntries());
  }
  if(typeof isSearchOpen === 'function' && isSearchOpen()){
    return plan('search', ()=>{closeSearch(); return true;}, null, browserLayerEntries());
  }
  return null;
}

function handleAppBack(){
  const plan = appBackPlan();
  if(!plan)return false;
  return plan.run();
}

// Each browser entry describes a real stack of pages. Keep reopen callbacks and
// scroll positions in memory, rather than putting drafts or personal data in
// history.state. A reload starts a fresh Home entry. Android owns its Back stack.
let appBackHistoryArmed = false;
let appBackHistoryCleaning = false;
let browserNavigationSession = null;
let browserNavigationIndex = 0;
let browserNavigationEntries = [[]];
let browserNavigationApplying = false;
let browserNavigationQueued = false;
let browserNavigationPaint = 0;
const browserSheetPages = new Map();
let edgeBack = null;
let edgeBackSettling = false;
let edgeBackGeneration = 0;
let edgeBackSurfaceEl = null;

// The iPhone WKWebView traverses our page history. Android dispatches Back itself.
function nativeOwnsBackStack(){
  return window.Capacitor?.isNativePlatform?.() && window.Capacitor.getPlatform?.() !== 'ios';
}

// The voice panel, picking items and search lie on Home without being pages. Each
// has an entry, so that the Back button of a phone or a browser closes it instead
// of leaving Tings. They are not opened again by Forward. An iPhone has no such
// button, and its edge swipe closes them without an entry.
function browserLayerEntries(){
  return !nativeOwnsBackStack() && !browserOwnsEdgeNavigation();
}
function browserOpenLayers(){
  if(!browserLayerEntries())return [];
  return [
    typeof isSearchOpen === 'function' && isSearchOpen() && 'search',
    typeof homeSelectActive === 'function' && homeSelectActive() && 'home-select',
    window.tingsVoice?.active() && 'voice'
  ].filter(Boolean).map(id=>({id,key:id,layer:true}));
}

function browserOpenPages(){
  const wraps = [...document.querySelectorAll('.sheet-wrap.open')];
  const paneId = getPane()?.dataset.activeSheet;
  if(paneId && !wraps.some(wrap=>wrap.id === paneId))wraps.push($(paneId));
  return browserOpenLayers().concat(wraps.sort((a,b)=>Number(a.dataset.backSequence || 0) - Number(b.dataset.backSequence || 0))
    .map(wrap=>browserSheetPages.get(wrap.id) || {id:wrap.id,key:wrap.id,reopen:()=>openSheet(wrap.id)}));
}

function browserSamePages(a,b){
  return a.length === b.length && a.every((page,i)=>page.key === b[i].key);
}

const BROWSER_SCROLL_HOST_SELECTOR = '.detail-pager,.detail-page,.detail-minimal-settings,.detail-dots,.settings-stack,.add-content,.manager-body,.wv-scroller,.wv-yscroll,.assistant-messages,.feedback-body,.bulk-edit-scroll,.bulk-batch-scroll,.picker-content,.home-filter-groups,.day-logs-list,.detail-search-results';
function rememberBrowserPageScroll(pages = browserNavigationEntries[browserNavigationIndex]){
  if(nativeOwnsBackStack())return;
  for(const page of pages || []){
    // closeSheet saved the outgoing scroll before hiding/resetting it. The
    // queued history sync must not lay out a closed page or overwrite it.
    if(!edgeBackSurface(page.id))continue;
    const inner = getSheetInner(page.id);
    if(!inner)continue;
    const saved = [];
    const record = (el,selector)=>{
      const top = el.scrollTop, left = el.scrollLeft;
      if(top || left || selector)saved.push({el,selector,top,left});
    };
    record(inner);
    inner.querySelectorAll(BROWSER_SCROLL_HOST_SELECTOR).forEach(el=>{
      // Week View discards its board on close. Its two scroll hosts are
      // unique within the sheet and can be found again on Forward.
      const selector = el.matches('.wv-scroller') ? '.wv-scroller'
        : el.matches('.wv-yscroll') ? '.wv-yscroll' : null;
      record(el,selector);
    });
    page.scroll = saved;
  }
}

function registerBrowserPage(id,reopen,fromAdd = false,detailHid = null){
  if(nativeOwnsBackStack())return;
  let key = id;
  if(id === 'detail-sheet'){
    const hid = detailHid || load()[detailIdx]?.hid;
    key += ':' + hid;
    reopen = ()=>{
      const index = load().findIndex(h=>h.hid === hid);
      if(index >= 0)openDetail(index);
    };
  }else if(id === 'settings-sheet'){
    fromAdd = addSettingsReturn;
    key += fromAdd ? ':add' : '';
    const section = ['defaults','weather','blocked'].find(name=>!$('settings-' + name + '-body')?.hidden) || 'defaults';
    reopen = ()=>{
      if(fromAdd)openAddSettings(section);
      else{
        addSettingsReturn = false;
        $('settings-close').setAttribute('aria-label','close settings');
        syncSettingsControls();
        openSheet(id);
      }
    };
  }else if(id === 'add-sheet'){
    reopen = ()=>{applyAddDefaults();openSheet(id);};
  }else if(id === 'day-logs-sheet'){
    const day = dayLogsKey;
    const scope = typeof dayLogsScopeIndex === 'undefined' ? null : dayLogsScopeIndex;
    const hid = load()[scope]?.hid;
    const editable = dayLogsPlanDateEditable;
    key += ':' + day + ':' + (hid || 'all');
    reopen = ()=>{
      if(!day)return;
      const index = hid ? load().findIndex(h=>h.hid === hid) : null;
      if(hid && index < 0)return;
      resetDayLogsStep();
      dayLogsScopeIndex = index;
      dayLogsPlanDateEditable = editable;
      renderDayLogs(day);
      openSheet(id);
    };
  }
  if(fromAdd && id !== 'settings-sheet')key += ':add';
  browserSheetPages.set(id,{id,key,fromAdd,reopen:reopen || (()=>openSheet(id)),scroll:[]});
}

function syncBrowserBack(immediate = false,nextPages = null){
  if(nativeOwnsBackStack() || browserNavigationApplying)return;
  // Defer dismissals to coalesce close-then-open transitions. Openers record
  // their destination before revealing it so WebKit snapshots the outgoing page.
  if(browserNavigationQueued && !immediate)return;
  browserNavigationQueued = true;
  const apply = ()=>{
    browserNavigationQueued = false;
    if(nativeOwnsBackStack() || browserNavigationApplying || appBackHistoryCleaning)return;
    if(!browserNavigationSession){
      browserNavigationSession = Math.random().toString(36).slice(2);
      history.replaceState({...history.state,tingsSheetBack:false,
        tingsNavigation:{session:browserNavigationSession,index:0}},'');
    }
    const pages = nextPages || browserOpenPages();
    appBackHistoryArmed = pages.length > 0;
    const current = browserNavigationEntries[browserNavigationIndex];
    if(browserSamePages(current,pages))return;
    rememberBrowserPageScroll();
    // An existing dismissal control returns to the matching earlier page. Do
    // not push a duplicate Home or erase the pages now available via Forward.
    const prior = browserNavigationEntries.findLastIndex((entry,index)=>index < browserNavigationIndex && browserSamePages(entry,pages));
    if(prior >= 0){
      appBackHistoryCleaning = true;
      history.go(prior - browserNavigationIndex);
      return;
    }
    // A closed layer is nothing to come back to, so what follows takes its place.
    const replace = current.some(page=>page.layer && !pages.some(open=>open.key === page.key));
    if(!replace)browserNavigationIndex++;
    browserNavigationEntries.length = browserNavigationIndex;
    browserNavigationEntries.push(pages);
    // The list stays where it is when a layer closes. A browser would put it back
    // where it was when the layer opened.
    if(pages.some(page=>page.layer))history.scrollRestoration = 'manual';
    history[replace ? 'replaceState' : 'pushState']({...history.state,tingsSheetBack:pages.length > 0,
      tingsNavigation:{session:browserNavigationSession,index:browserNavigationIndex}},'');
  };
  if(immediate)apply();
  else queueMicrotask(apply);
}

function restoreBrowserPages(target){
  browserNavigationApplying = true;
  const paint = ++browserNavigationPaint;
  document.body.classList.add('browser-history-navigation');
  try{
    document.querySelectorAll('.sheet-wrap.sheet-exiting').forEach(cancelSheetExit);
    // Settings replaces Add visually, but returning and moving Forward must
    // keep the same draft rather than invoking Add's cancellation control.
    if(target.at(-1)?.fromAdd && browserOpenPages().at(-1)?.id === 'add-sheet'){
      target.at(-1).reopen();
    }
    // Reuse the existing controls so cancellation and nested return paths are
    // identical for browser Back, edge swipes and the Android dispatcher.
    for(let steps = 0;steps < 30;steps++){
      const current = browserOpenPages();
      if(current.every((page,i)=>page.key === target[i]?.key))break;
      if(!handleAppBack())break;
    }
    for(const page of target){
      if(page.layer || browserOpenPages().some(open=>open.key === page.key))continue;
      page.reopen();
    }
    // Apply before paint, then again after openDetail's queued initial pager
    // positioning. Do not expose a frame at the top of a previously scrolled page.
    const restoreScroll = ()=>{
      if(paint !== browserNavigationPaint)return;
      const open = browserOpenPages();
      for(const page of target){
        if(!open.some(current=>current.key === page.key))continue;
        for(const pos of page.scroll || []){
          const el = pos.el.isConnected ? pos.el : pos.selector && getSheetInner(page.id)?.querySelector(pos.selector);
          el?.scrollTo({top:pos.top,left:pos.left,behavior:'instant'});
        }
      }
    };
    restoreScroll();
    requestAnimationFrame(()=>{
      restoreScroll();
      requestAnimationFrame(()=>{
        if(paint === browserNavigationPaint)document.body.classList.remove('browser-history-navigation');
      });
    });
  }finally{
    browserNavigationApplying = false;
  }
}

// On iPhone/iPad WebKit owns the full-screen snapshot transition. Running a
// second DOM animation underneath it shows two Home pages during one swipe.
function browserOwnsEdgeNavigation(){
  return typeof isIosDevice === 'function' && isIosDevice();
}

function edgeNavigationPlan(dir){
  return dir > 0 ? appBackPlan() : null;
}

function edgeBackClearSurface(surface){
  if(!surface)return;
  surface.classList.remove('edge-back-dragging','edge-back-settle','edge-back-hold');
  surface.style.transform = '';
  surface.style.opacity = '';
  delete surface.dataset.edgeBackDir;
  if(edgeBackSurfaceEl === surface)edgeBackSurfaceEl = null;
}

function edgeBackHint(){
  let hint = $('edge-back-hint');
  if(hint)return hint;
  hint = document.createElement('div');
  hint.id = 'edge-back-hint';
  hint.setAttribute('aria-hidden','true');
  hint.innerHTML = '<i class="ti ti-chevron-left" aria-hidden="true"></i>';
  document.body.appendChild(hint);
  return hint;
}

function edgeBackHideHint(){
  const hint = $('edge-back-hint');
  if(!hint)return;
  hint.classList.remove('show');
  hint.style.opacity = '';
  hint.style.transform = '';
}

function stopEdgeTracking(){
  document.removeEventListener('touchmove',trackEdgeBack,true);
  edgeBack = null;
}

function edgeBackAbort(){
  const surface = edgeBackSurfaceEl || edgeBack?.surface || null;
  stopEdgeTracking();
  edgeBackGeneration++;
  edgeBackSettling = false;
  edgeBackHideHint();
  if(!surface)return;
  surface.classList.add('edge-back-hold');
  requestAnimationFrame(()=>edgeBackClearSurface(surface));
}

function edgeBackAnimate(surface, transform, done){
  const generation = edgeBackGeneration;
  if(!surface){done(); return;}
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  surface.classList.remove('edge-back-dragging');
  if(reduced){
    surface.style.transform = transform;
    if(generation === edgeBackGeneration)done();
    return;
  }
  surface.classList.add('edge-back-settle');
  surface.getBoundingClientRect();
  surface.style.transform = transform;
  let finished = false;
  const finish = event=>{
    if(finished)return;
    if(generation !== edgeBackGeneration){
      finished = true;
      surface.removeEventListener('transitionend', finish);
      return;
    }
    if(event && event.type === 'transitionend' && (event.target !== surface || event.propertyName !== 'transform'))return;
    finished = true;
    surface.removeEventListener('transitionend', finish);
    done();
  };
  surface.addEventListener('transitionend', finish);
  setTimeout(finish, 420);
}

function edgeBackRender(gesture){
  const inward = gesture.dx;
  if(gesture.surface){
    gesture.surface.style.transform = `translate3d(${gesture.dir * inward}px,0,0)`;
    return;
  }
  const hint = edgeBackHint();
  hint.firstElementChild.className = 'ti ti-chevron-' + (gesture.dir > 0 ? 'left' : 'right');
  const travel = Math.min(inward, 72);
  const x = gesture.dir > 0 ? 8 + travel : window.innerWidth - 42 - travel;
  const y = Math.max(64, Math.min(window.innerHeight - 64, gesture.y)) - 17;
  const progress = Math.min(1, inward / 72);
  hint.style.opacity = String(Math.min(1, progress * 1.15));
  hint.style.transform = `translate3d(${x}px,${y}px,0) scale(${0.86 + progress * 0.14})`;
  hint.classList.add('show');
}

function edgeBackClaim(gesture){
  const plan = edgeNavigationPlan(gesture.dir);
  if(!plan || plan.signature !== gesture.signature){
    gesture.cancelled = true;
    return;
  }
  gesture.claimed = true;
  gesture.surface = plan.surface;
  cancelSheetEntry(plan.surface);
  if(!plan.surface)return;
  plan.surface.classList.add('edge-back-dragging');
  plan.surface.dataset.edgeBackDir = gesture.dir > 0 ? 'right' : 'left';
  edgeBackSurfaceEl = plan.surface;
}

function edgeBackFinish(gesture, commit){
  const surface = gesture.surface;
  const generation = edgeBackGeneration;
  stopEdgeTracking();
  const settleDone = ()=>{
    edgeBackSettling = false;
    if(generation !== edgeBackGeneration)return;
    if(!commit){
      edgeBackClearSurface(surface);
      edgeBackHideHint();
      return;
    }
    const plan = edgeNavigationPlan(gesture.dir);
    if(!plan || plan.signature !== gesture.signature){
      edgeBackHideHint();
      if(surface){
        edgeBackSettling = true;
        edgeBackAnimate(surface, 'translate3d(0,0,0)', ()=>{
          edgeBackSettling = false;
          edgeBackClearSurface(surface);
        });
      }
      return;
    }
    if(surface)surface.classList.add('edge-back-hold');
    plan.run();
    edgeBackHideHint();
    if(!surface)return;
    // Keep the sheet offscreen and invisible for one paint, then drop the
    // inline transform so the next open is not stranded off to the side.
    surface.style.opacity = '0';
    requestAnimationFrame(()=>edgeBackClearSurface(surface));
  };
  if(!commit || !surface){
    if(surface && gesture.claimed){
      edgeBackSettling = true;
      edgeBackAnimate(surface, 'translate3d(0,0,0)', settleDone);
      return;
    }
    settleDone();
    return;
  }
  edgeBackSettling = true;
  const width = Math.max(surface.getBoundingClientRect().width, window.innerWidth);
  edgeBackAnimate(surface, `translate3d(${gesture.dir * (width + 32)}px,0,0)`, settleDone);
}

function edgeBackCommitDistance(gesture){
  const width = gesture.surface?.getBoundingClientRect().width || window.innerWidth;
  return Math.min(120, Math.max(64, width * 0.3));
}

function edgeBackRelease(commit){
  const gesture = edgeBack;
  if(!gesture)return;
  const flung = gesture.claimed && !gesture.cancelled && gesture.dx >= 36 && gesture.velocity > 0.65;
  const dragged = gesture.claimed && !gesture.cancelled && gesture.dx >= edgeBackCommitDistance(gesture);
  edgeBackFinish(gesture, commit && (flung || dragged));
}

function edgeBackZone(x,width = EDGE_BACK_ZONE){
  if(x <= width)return 1;
  if(x >= window.innerWidth - width)return -1;
  return 0;
}

// From the right, iOS slides to the next history entry: a page somebody closed. From
// the left on Home it may slide to what was open before Tings was loaded again. Such
// a slide can only be stopped in the very first movement. Up and down still scrolls,
// cards still swipe, and an item's pages still turn.
let edgeHold = null;
function edgeLeadsNowhere(dir){
  // A reload forgets our entries, but the browser still has them.
  const older = history.length > browserNavigationEntries.length;
  if(dir < 0)return older || browserNavigationIndex < browserNavigationEntries.length - 1;
  // In a browser tab there may be another website to go back to.
  return older && browserNavigationIndex === 0 && Boolean(window.Capacitor?.isNativePlatform?.() || isStandalonePwa());
}
function stopEdgeHold(){
  document.removeEventListener('touchmove',holdEdge,true);
  edgeHold = null;
}
function holdEdge(e){
  const t = e.touches[0];
  const dx = Math.abs(t.clientX - edgeHold.x), dy = Math.abs(t.clientY - edgeHold.y);
  if(e.touches.length > 1 || (!edgeHold.held && dx <= dy)){stopEdgeHold();return;}
  edgeHold.held = true;
  edgeHold.dx = dx;
  if(e.cancelable)e.preventDefault();
}
function finishEdgeHold(){
  const {dx = 0,pager} = edgeHold;
  stopEdgeHold();
  if(dx > 48)pager?.scrollBy({left:pager.clientWidth,behavior:'smooth'});
}

function edgeBackFromTouch(e, id){
  const all = [...e.touches, ...e.changedTouches];
  return all.find(touch=>touch.identifier === id) || null;
}

document.addEventListener('touchstart', e=>{
  if(nativeOwnsBackStack() || appBackHistoryCleaning)return;
  if(edgeBack && e.touches.length > 1){
    edgeBack.cancelled = true;
    edgeBackRelease(false);
    return;
  }
  if(edgeBack || edgeBackSettling || e.touches.length !== 1)return;
  const t = e.touches[0];
  const ios = browserOwnsEdgeNavigation();
  const dir = edgeBackZone(t.clientX,ios ? IOS_EDGE_ZONE : EDGE_BACK_ZONE);
  if(!dir)return;
  if(e.target?.closest?.(ios ? EDGE_DRAG_OWNERS : EDGE_BACK_IGNORE))return;
  const plan = edgeNavigationPlan(dir);
  if(ios && !plan && edgeLeadsNowhere(dir)){
    edgeHold = {x:t.clientX,y:t.clientY,pager:dir < 0 ? e.target?.closest?.('.detail-pager') : null};
    document.addEventListener('touchmove',holdEdge,{capture:true,passive:false});
    return;
  }
  // iOS slides a whole page away itself.
  if(!plan || (ios && plan.surface))return;
  // Observe first: preventing touchstart also consumes taps and vertical
  // scrolling. Claim only a horizontal drag while touchmove is cancelable.
  edgeBack = {
    id:t.identifier,
    dir,
    x:t.clientX,
    y:t.clientY,
    lastX:t.clientX,
    lastT:performance.now(),
    velocity:0,
    dx:0,
    claimed:false,
    cancelled:false,
    signature:plan.signature,
    surface:null,
    ios
  };
  // Only a viable edge gesture needs a cancelable move listener. Ordinary
  // scrolling and system-owned navigation can stay on the compositor.
  document.addEventListener('touchmove',trackEdgeBack,{capture:true,passive:false});
}, {capture:true, passive:true});

function trackEdgeBack(e){
  if(!edgeBack)return;
  const t = edgeBackFromTouch(e, edgeBack.id);
  if(!t)return;
  const now = performance.now();
  const dt = now - edgeBack.lastT;
  if(dt >= 8 && dt < 100){
    edgeBack.velocity = ((t.clientX - edgeBack.lastX) / dt) * edgeBack.dir;
  }
  edgeBack.lastX = t.clientX;
  edgeBack.lastT = now;
  const inward = Math.max(0, (t.clientX - edgeBack.x) * edgeBack.dir);
  const dy = Math.abs(t.clientY - edgeBack.y);
  if(!edgeBack.claimed){
    if(edgeBack.cancelled)return;
    if(dy >= EDGE_BACK_SLOP && dy > inward){
      stopEdgeTracking();
      return;
    }
    // Taken from the first movement on, or iOS starts a slide of its own.
    if(edgeBack.ios && inward > dy && e.cancelable)e.preventDefault();
    if(inward < EDGE_BACK_SLOP || inward <= dy)return;
    if(!e.cancelable){
      stopEdgeTracking();
      return;
    }
    edgeBackClaim(edgeBack);
  }
  if(edgeBack.cancelled)return;
  if(e.cancelable)e.preventDefault();
  edgeBack.dx = inward;
  edgeBackRender(edgeBack);
}

document.addEventListener('touchend', e=>{
  if(edgeHold)finishEdgeHold();
  if(!edgeBack)return;
  if(!edgeBackFromTouch(e, edgeBack.id))return;
  edgeBackRelease(true);
}, {capture:true, passive:true});

document.addEventListener('touchcancel', ()=>{
  if(edgeHold)stopEdgeHold();
  if(!edgeBack)return;
  edgeBack.cancelled = true;
  edgeBackRelease(false);
}, {capture:true, passive:true});

window.addEventListener('popstate',event=>{
  if(nativeOwnsBackStack())return;
  const navigation = event.state?.tingsNavigation;
  if(navigation?.session !== browserNavigationSession)return;
  const target = browserNavigationEntries[navigation.index];
  if(!target)return;
  if(edgeBack || edgeBackSettling)edgeBackAbort();
  if(!target.some(page=>page.layer))history.scrollRestoration = 'auto';
  if(appBackHistoryCleaning){
    appBackHistoryCleaning = false;
    browserNavigationIndex = navigation.index;
    syncBrowserBack();
    return;
  }
  rememberBrowserPageScroll();
  const plan = appBackPlan();
  // Transient pickers/search live inside their page. Back closes that layer
  // first and returns to the same history entry without discarding Forward.
  if(navigation.index < browserNavigationIndex && plan && !plan.entry){
    browserNavigationApplying = true;
    try{plan.run();}finally{browserNavigationApplying = false;}
    appBackHistoryCleaning = true;
    history.go(browserNavigationIndex - navigation.index);
    return;
  }
  appBackHistoryCleaning = false;
  browserNavigationIndex = navigation.index;
  restoreBrowserPages(target);
  appBackHistoryArmed = browserOpenPages().length > 0;
  // A deleted habit cannot be reopened; replace this entry with the pages
  // that actually survived instead of leaving a phantom detail in history.
  const open = browserNavigationEntries[browserNavigationIndex] = browserOpenPages();
  history.replaceState({...history.state,tingsSheetBack:appBackHistoryArmed},'');
  // Nothing is left of this entry, so nobody should have to go back twice.
  const below = browserNavigationEntries[browserNavigationIndex - 1];
  if(below && target.length && browserSamePages(open,below)){
    appBackHistoryCleaning = true;
    history.back();
    return;
  }
  syncBrowserBack();
});

// RENDER: opens a sheet or mounts it in the pane
const SHEET_PUSH_DURATION = 320;
const SHEET_POP_DURATION = 270;
const SHEET_MODAL_RISE_DURATION = 360;
const SHEET_MODAL_DROP_DURATION = 280;
const SHEET_IOS_EASE = 'cubic-bezier(0.32,0.72,0,1)';
// Partial-height drawers. They leave the page visible, so it dims in place
// instead of receding, and on phones they can be dragged down to dismiss.
function isBottomSheet(id){
  return Boolean($(id)?.classList.contains('bottom-sheet'));
}
function isModalRiseSheet(id){
  return id === 'add-sheet' || id === 'assistant-sheet' || id === 'feedback-sheet' || isBottomSheet(id);
}
const sheetEnterMotions = new WeakMap();
const sheetEnterCallbacks = new WeakMap();
const sheetExitMotions = new WeakMap();
const sheetExitCallbacks = new WeakMap();
const sheetBgMotions = new WeakMap();
function isSheetEntering(id){
  const wrap = $(id);
  const anim = wrap ? sheetEnterMotions.get(wrap) : null;
  return Boolean(anim && anim.playState === 'running');
}
function afterSheetEntry(id,fn){
  if(typeof fn !== 'function')return;
  const wrap = $(id);
  const anim = wrap ? sheetEnterMotions.get(wrap) : null;
  if(!anim || anim.playState !== 'running'){ fn(); return; }
  let list = sheetEnterCallbacks.get(anim);
  if(!list){ list = []; sheetEnterCallbacks.set(anim,list); }
  list.push(fn);
}
function isSheetExiting(id){
  const wrap = $(id);
  const anim = wrap ? sheetExitMotions.get(wrap) : null;
  return Boolean(anim && anim.playState === 'running');
}
function afterSheetExit(id,fn){
  if(typeof fn !== 'function')return;
  const wrap = $(id);
  const anim = wrap ? sheetExitMotions.get(wrap) : null;
  if(!anim || anim.playState !== 'running'){ fn(); return; }
  let list = sheetExitCallbacks.get(anim);
  if(!list){ list = []; sheetExitCallbacks.set(anim,list); }
  list.push(fn);
}
function cancelSheetEntry(wrap){
  if(!wrap)return;
  clearPendingIosEntryStart(wrap);
  const anim = sheetEnterMotions.get(wrap);
  wrap.classList.remove('sheet-entering');
  if(wrap.id === 'detail-sheet')document.body.classList.remove('detail-entering');
  if(wrap.id === 'assistant-sheet')document.body.classList.remove('assistant-entering');
  const inner = getSheetInner(wrap.id);
  if(inner)inner.style.willChange = '';
  if(anim)anim.cancel();
}
function cancelSheetExit(wrap){
  if(!wrap)return;
  const anim = sheetExitMotions.get(wrap);
  wrap.classList.remove('sheet-exiting');
  wrap.style.removeProperty('--sheet-exit-pad');
  const inner = getSheetInner(wrap.id);
  if(inner)inner.style.willChange = '';
  if(anim)anim.cancel();
}
function sheetUnderlyingSurface(excludeId){
  let best = null,bestZ = -Infinity;
  document.querySelectorAll('.sheet-wrap.open').forEach(wrap=>{
    if(wrap.id === excludeId || wrap.classList.contains('sheet-exiting'))return;
    if(wrap.id !== 'add-sheet' && !isFullPageSheet(wrap.id))return;
    const z = parseInt(getComputedStyle(wrap).zIndex,10) || 0;
    if(z >= bestZ){ bestZ = z; best = getSheetInner(wrap.id); }
  });
  return best || document.querySelector('.pane-list');
}
function startUnderlyingRecede(el,fromScale,toScale,duration){
  if(!el)return null;
  sheetBgMotions.get(el)?.cancel();
  el.style.willChange = 'transform';
  el.style.transformOrigin = 'center top';
  const anim = el.animate([
    {transform:`scale3d(${fromScale},${fromScale},1)`},{transform:`scale3d(${toScale},${toScale},1)`}
  ],{duration,easing:SHEET_IOS_EASE});
  const clear = ()=>{
    if(sheetBgMotions.get(el) === anim){
      sheetBgMotions.delete(el);
      el.style.willChange = '';
      el.style.transformOrigin = '';
    }
  };
  anim.addEventListener('finish',clear,{once:true});
  anim.addEventListener('cancel',clear,{once:true});
  sheetBgMotions.set(el,anim);
  return anim;
}
function startUnderlyingParallax(el,fromX,toX,duration){
  if(!el)return null;
  sheetBgMotions.get(el)?.cancel();
  el.style.willChange = 'transform';
  const anim = el.animate([
    {transform:`translate3d(${fromX},0,0)`},{transform:`translate3d(${toX},0,0)`}
  ],{duration,easing:SHEET_IOS_EASE});
  const clear = ()=>{
    if(sheetBgMotions.get(el) === anim){
      sheetBgMotions.delete(el);
      el.style.willChange = '';
    }
  };
  anim.addEventListener('finish',clear,{once:true});
  anim.addEventListener('cancel',clear,{once:true});
  sheetBgMotions.set(el,anim);
  return anim;
}
// Keep stale rows out of the first layout. A Back/Forward or a second
// opening can supersede the callback before the animation cancels.
function openSheetWithBody(id,render,options = {}){
  const wrap = $(id);
  if(wrap.classList.contains('open') || paneTierActive()){
    wrap.classList.remove('sheet-body-pending');
    wrap.removeAttribute('aria-busy');
    openSheet(id,options);
    render();
    return;
  }
  wrap.classList.add('sheet-body-pending');
  wrap.setAttribute('aria-busy','true');
  openSheet(id,{reopen:()=>openSheetWithBody(id,render,options),...options});
  const sequence = wrap.dataset.backSequence;
  afterSheetEntry(id,()=>{
    if(sequence !== wrap.dataset.backSequence)return;
    wrap.classList.remove('sheet-body-pending');
    wrap.removeAttribute('aria-busy');
    if(wrap.classList.contains('open'))render();
  });
}

// Managers keep their controls mounted when closed. Only reuse a completed
// render with the same inputs. A partial row replacement or an uncommitted
// input must never be mistaken for a clean saved form.
const managerRenders = new WeakMap();
function openManagerSheet(id,listId,keyForView,render,options,refreshLive){
  const list = $(listId);
  const cached = managerRenders.get(list);
  if(cached && cached.key !== null && !$(id).classList.contains('open') &&
    cached.rows.length === list.childElementCount &&
    cached.rows.every((row,i)=>row === list.children[i]) &&
    cached.key === keyForView()){
    if(refreshLive)refreshLive();
    openSheet(id,options);
    return;
  }
  managerRenders.delete(list);
  openSheetWithBody(id,()=>{
    render();
    const key = keyForView();
    if(key !== null && list.childElementCount){
      managerRenders.set(list,{key,rows:Array.from(list.children)});
    }
  },options);
}
function invalidateManagerEdit(event){
  const list = event.target.closest?.('.location-list,.blocked-time-list,.weather-profile-list');
  if(list)managerRenders.delete(list);
}
document.addEventListener('input',invalidateManagerEdit,true);
document.addEventListener('change',invalidateManagerEdit,true);

let suppressFocusCancelEntry = false;
function focusDuringSheetEntry(el){
  if(!el)return;
  suppressFocusCancelEntry = true;
  try{ el.focus({preventScroll:true}); }
  finally{ suppressFocusCancelEntry = false; }
}
document.addEventListener('focusin',event=>{
  // A focused editor must meet the keyboard immediately, even during entry,
  // unless opening the sheet itself focused its initial top field (e.g. Add).
  if(event.target.matches('input,textarea,select,[contenteditable="true"]')){
    if(!suppressFocusCancelEntry)cancelSheetEntry(event.target.closest('.sheet-wrap'));
    event.target.closest('.sheet-search-dock,.bottom-nav')?.getAnimations().filter(a=>a.id==='search-return').forEach(a=>a.cancel());
  }
});
function openSheet(id,opts = {}){
  const wasOpen = $(id).classList.contains('open');
  if(!wasOpen && !browserNavigationApplying && !(paneTierActive() && id === 'overview-sheet'))window.tingsVoice?.pageOpens();
  if(edgeBack || edgeBackSettling)edgeBackAbort();
  registerBrowserPage(id,opts.reopen,Boolean(opts.fromAdd),opts.detailHid || null);
  $(id).dataset.backSequence = String(++sheetOpenSequence);
  ensureSheetExit(id);
  if(id === 'about-sheet' && typeof syncInstallGuideVisibility === 'function'){
    syncInstallGuideVisibility();
  }
  if(id === 'about-sheet' && typeof syncFeedbackLink === 'function'){
    syncFeedbackLink();
  }
  // The overview is a permanent pane on wide tiers; the modal is never opened.
  if (paneTierActive() && id === 'overview-sheet')return;
  if(!nativeOwnsBackStack()){
    const pages = browserOpenPages().filter(page=>page.id !== id);
    pages.push(browserSheetPages.get(id));
    syncBrowserBack(true,pages);
  }
  if (paneTierActive() && isFullPageSheet(id) && shouldMountInPane(id)) {
    mountInPane(id);
    return;
  }
  // Detail may already live in a desktop pane when a calendar modal opens.
  // Reparent that same surface before showing its modal drill-down.
  if(id === 'detail-sheet' && !shouldMountInPane(id) && getPane()?.dataset.activeSheet === id)unmountPane();
  // Only a fresh phone opening slides in. History traversal already has its
  // own motion, and cancelling an edge gesture must never replay this entry.
  // Guided tours keep their spotlight targets still while measuring them.
  // Move the content inside the cover so Home's scroll lock cannot flash through.
  const wrap = $(id);
  document.querySelectorAll('.sheet-wrap.sheet-entering').forEach(el=>{
    if(el !== wrap)cancelSheetEntry(el);
  });
  document.querySelectorAll('.sheet-wrap.sheet-exiting').forEach(cancelSheetExit);
  const enter = !wasOpen && !opts.skipEntryMotion && !paneTierActive() && !browserNavigationApplying && !window.TingsCoach?.state().active
    && (isModalRiseSheet(id) || isFullPageSheet(id))
    && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const inner = enter && getSheetInner(id);
  const bottom = isBottomSheet(id);
  const underlying = inner && !bottom ? sheetUnderlyingSurface(id) : null;
  if(inner){
    cancelSheetEntry(wrap);
    // Hide inactive detail panels before keyboard/viewport sync can force layout.
    wrap.classList.add('sheet-entering');
    if(id === 'detail-sheet')document.body.classList.add('detail-entering');
    if(id === 'assistant-sheet')document.body.classList.add('assistant-entering');
  }
  wrap.classList.add('open');
  // The desktop bar stays usable while a modal is open. A sheet opened from
  // it has to paint above the one already on screen. Phone keeps the
  // stylesheet order: detail must open behind the day sheet so that sheet
  // can fade away and reveal it.
  if(paneTierActive())raiseOpenSheet(id);
  // Recovered taps and synthesized clicks can land on the wrap that just
  // opened. Arm every sheet so the next card does not need a whitelist entry.
  armSheetBackdropGuard(id);
  updateFullPageState();
  // Focus an initial field (e.g. Add's name box) BEFORE starting the offscreen
  // entry transform so WebKit computes its rect at the true resting position,
  // paints the calm focus border on frame 1, and triggers the keyboard within
  // the user gesture without scrolling an offscreen input into view.
  if(opts.focusEl)focusDuringSheetEntry(opts.focusEl);
  syncSheetKeyboardLift();
  if(inner){
    const modalRise = isModalRiseSheet(id);
    const dur = modalRise ? SHEET_MODAL_RISE_DURATION : SHEET_PUSH_DURATION;
    inner.style.willChange = 'transform';
    const anim = inner.animate([
      {transform:modalRise ? 'translate3d(0,100%,0)' : 'translate3d(100%,0,0)'},{transform:'translate3d(0,0,0)'}
    ],{duration:dur,easing:SHEET_IOS_EASE});
    const scrimAnim = bottom ? sheetScrim(wrap).animate([{opacity:0},{opacity:1}],{duration:dur,easing:SHEET_IOS_EASE}) : wrap.animate([
      {backgroundColor:'rgba(0,0,0,0)'},{backgroundColor:modalRise ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.16)'}
    ],{duration:dur,easing:SHEET_IOS_EASE});
    const bgAnim = modalRise
      ? startUnderlyingRecede(underlying,1,0.96,dur)
      : startUnderlyingParallax(underlying,'0%','-22%',dur);
    // Keep entering sheets off-screen until their first layer commits (and on
    // native iOS Add, until UIKit's keyboardWillShow fires) so WebKit never
    // teleports past the opening frames during keyboard XPC setup.
    anim.playbackRate = 0;
    scrimAnim.playbackRate = 0;
    if(bgAnim)bgAnim.playbackRate = 0;
    const unpauseEntry = ()=>{
      if(sheetEnterMotions.get(wrap) !== anim || anim.playState !== 'running')return;
      for(const motion of [anim,scrimAnim,bgAnim]){
        if(motion?.playState !== 'running')continue;
        // Set the rate, then play again from a pause: the slide counts from its
        // first painted frame, and runs on the compositor. updatePlaybackRate
        // leaves it on the main thread in Chrome, where the page can stop it.
        motion.playbackRate = 1;
        motion.pause();
        motion.currentTime = 0;
        motion.play();
      }
    };
    const awaitIosKeyboard = Boolean(modalRise && opts.focusEl && keyboardUsesIosNativeInset() && nativeIosKeyboardHeight === 0);
    if(awaitIosKeyboard){
      clearPendingIosEntryStart();
      let started = false;
      const start = ()=>{
        if(started)return;
        started = true;
        clearPendingIosEntryStart(wrap);
        // Commit the updated keyboard padding-bottom on the very next vsync
        // and launch the rise in lockstep with UIKit's keyboard spring.
        requestAnimationFrame(unpauseEntry);
      };
      pendingIosEntryStart = {
        wrap,
        start,
        timer:setTimeout(start,180)
      };
    }else{
      requestAnimationFrame(()=>requestAnimationFrame(unpauseEntry));
    }
    const finishEntry = ()=>{
      clearPendingIosEntryStart(wrap);
      if(scrimAnim.playState === 'running')scrimAnim.cancel();
      if(bgAnim && bgAnim.playState === 'running')bgAnim.cancel();
      if(sheetEnterMotions.get(wrap) === anim){
        if(modalRise)setIosKeyboardTransition(0);
        inner.style.willChange = '';
        wrap.classList.remove('sheet-entering');
        if(id === 'detail-sheet')document.body.classList.remove('detail-entering');
        if(id === 'assistant-sheet')document.body.classList.remove('assistant-entering');
      }
      const cbs = sheetEnterCallbacks.get(anim);
      if(cbs){
        sheetEnterCallbacks.delete(anim);
        for(const cb of cbs){ try{ cb(); }catch(_){} }
      }
    };
    anim.addEventListener('finish',finishEntry,{once:true});
    anim.addEventListener('cancel',finishEntry,{once:true});
    sheetEnterMotions.set(wrap,anim);
  }
}

// The stylesheet stacking order is the resting order. A sheet opened while
// another is already up takes the next layer, then gives it back on close.
function raiseOpenSheet(id){
  const el = $(id);
  if(!el)return;
  const own = parseInt(getComputedStyle(el).zIndex,10) || 0;
  let max = own;
  document.querySelectorAll('.sheet-wrap.open').forEach(wrap=>{
    if(wrap === el)return;
    const z = parseInt(getComputedStyle(wrap).zIndex,10);
    if(Number.isFinite(z))max = Math.max(max,z);
  });
  if(max > own)el.style.zIndex = String(max + 1);
}

// HYBRID: ignore sheet-wrap backdrop clicks for a short window after open
function armSheetBackdropGuard(id,ms = 400){
  const wrap = $(id);
  if(!wrap)return;
  wrap.dataset.ignoreBackdropUntil = String(Date.now() + ms);
}
function sheetBackdropArmed(id){
  const wrap = $(id);
  if(!wrap)return false;
  const until = parseInt(wrap.dataset.ignoreBackdropUntil || '0',10);
  return Date.now() < until;
}
// Capture so individual sheets do not each have to remember the guard.
document.addEventListener('click',e=>{
  const wrap = e.target;
  if(!wrap || !wrap.classList || !wrap.classList.contains('sheet-wrap'))return;
  if(!wrap.classList.contains('open'))return;
  if(!sheetBackdropArmed(wrap.id))return;
  e.preventDefault();
  e.stopImmediatePropagation();
},true);

// Waking the hidden pages lays them out. Do it once the phone is idle, not in
// the frame where the closing page is still landing.
function wakeHiddenPages(){
  const wake = ()=>{
    if(!document.querySelector('.sheet-wrap.sheet-exiting'))document.body.classList.remove('sheet-leaving');
  };
  if(window.requestIdleCallback)requestIdleCallback(wake,{timeout:400});
  else setTimeout(wake,120);
}

// RENDER: closes a sheet or unmounts its pane
function closeSheet(id){
  const wrap = $(id);
  const wasOpen = Boolean(wrap?.classList.contains('open'));
  const wasEntering = Boolean(wrap?.classList.contains('sheet-entering'));
  const shouldExit = wasOpen && !wasEntering && !paneTierActive() && !browserNavigationApplying
    && !edgeBackSettling && !wrap.classList.contains('edge-back-hold')
    && !window.TingsCoach?.state().active
    && (isModalRiseSheet(id) || isFullPageSheet(id))
    && !matchMedia('(prefers-reduced-motion: reduce)').matches;
  const bottom = isBottomSheet(id);
  if(sheetDrag?.wrap === wrap)abortSheetDrag();
  const dragged = sheetDragExit?.wrap === wrap ? sheetDragExit : null;
  cancelIosKeyboardGlide(wrap);
  let sheetExitPad = null;
  if(id === 'add-sheet' && addActionsFallback)revealAddActions();
  if(shouldExit){
    const currentInner = getSheetInner(id);
    if(currentInner){
      sheetExitPad = dragged?.motions ? dragged.pad : Math.max(0,Math.round(document.documentElement.clientHeight - currentInner.getBoundingClientRect().bottom + (dragged?.y || 0)));
    }
  }
  if(wrap?.contains(document.activeElement) && typeof document.activeElement.blur === 'function'){
    document.activeElement.blur();
  }
  if(id === 'day-logs-sheet')delete wrap.dataset.hideAgenda;
  cancelSheetEntry(wrap);
  cancelSheetExit(wrap);
  if(id === 'detail-sheet' && typeof invalidateDetailHydration === 'function')invalidateDetailHydration();
  rememberBrowserPageScroll();
  const resetExitScroll = ()=>{
    // Reset after saving history (and after any slide-out) so a closing page
    // does not jump to the top while sliding off screen, and a warm reopen
    // avoids forcing a first layout on tap.
    if(id === 'locations-manager-sheet' || id === 'weather-manager-sheet' || id === 'busy-manager-sheet' || id === 'family-sheet'){
      const body = wrap.querySelector('.manager-body');
      if(body)body.scrollTop = 0;
    }else if(id === 'weather-context-sheet' || id === 'slipped-sheet' || id === 'free-time-sheet'){
      const panel = wrap.querySelector('.context-sheet');
      if(panel)panel.scrollTop = 0;
    }
  };
  if(!shouldExit)resetExitScroll();
  // If this sheet is currently mounted in the pane, unmount it instead.
  const pane = getPane();
  if (pane && pane.dataset.activeSheet === id) {
    unmountPane();
    return;
  }
  // Overview is a permanent pane on wide tiers; there is nothing to close.
  if (paneTierActive() && id === 'overview-sheet') {
    return;
  }
  if(id === 'home-filter-sheet' && typeof setFilterSheetQuery === 'function' && filterSheetQuery('home-filter')){
    setFilterSheetQuery('home-filter', '');
    if(typeof applyFilterSheetQuery === 'function')applyFilterSheetQuery('home-filter', '');
    else if(typeof renderHomeTagFilter === 'function')renderHomeTagFilter(load());
  }
  if(id === 'calendar-filter-sheet' && typeof setFilterSheetQuery === 'function' && filterSheetQuery('calendar-filter')){
    setFilterSheetQuery('calendar-filter', '');
    if(typeof applyFilterSheetQuery === 'function')applyFilterSheetQuery('calendar-filter', '');
    else if(typeof renderOverview === 'function')renderOverview();
  }
  if(returningSearchDock && wrap?.contains(returningSearchDock)){
    clearTimeout(nativeIosKeyboardHideTimer);
    nativeIosKeyboardHideTimer = 0;
    returningSearchDock.classList.remove('waiting-for-keyboard');
    returningSearchDock = null;
  }
  wrap.querySelectorAll('[data-settings-help-target]').forEach(button=>{
    button.setAttribute('aria-expanded','false');
    const body = $(button.dataset.settingsHelpTarget);
    if(body)body.hidden = true;
  });
  const exitInner = shouldExit && getSheetInner(id);
  if(exitInner){
    if(sheetExitPad !== null){
      wrap.style.setProperty('--sheet-exit-pad',`${sheetExitPad}px`);
    }
    wrap.classList.add('sheet-exiting');
    document.body.classList.add('sheet-leaving');
  }
  wrap.classList.remove('open','sheet-entering');
  if(wrap.classList.contains('sheet-body-pending')){
    wrap.classList.remove('sheet-body-pending');
    wrap.removeAttribute('aria-busy');
  }
  wrap.style.zIndex = '';
  updateFullPageState();
  if(wasOpen)window.tingsVoice?.pageCloses();
  if(isFullPageSheet(id))suppressBottomNav(450);
  if(id === 'presence-picker-sheet' || id === 'add-sheet' || id === 'assistant-sheet' || id === 'detail-sheet' || id === 'settings-sheet' || id === 'location-picker-sheet' || id === 'home-filter-sheet' || id === 'calendar-filter-sheet' || id === 'locations-manager-sheet' || id === 'weather-manager-sheet' || id === 'busy-manager-sheet' || id === 'family-sheet' || id === 'snooze-sheet')syncSheetKeyboardLift();
  if(exitInner){
    const modalRise = isModalRiseSheet(id);
    const dur = dragged?.duration || (modalRise ? SHEET_MODAL_DROP_DURATION : SHEET_POP_DURATION);
    const underlying = bottom ? null : sheetUnderlyingSurface(id);
    const dropTo = bottom ? `translate3d(0,calc(100% + ${sheetExitPad || 0}px),0)` : 'translate3d(0,100%,0)';
    exitInner.style.willChange = 'transform';
    // A drag release already started the drop; carry on with that motion.
    const drop = dragged?.motions;
    if(drop)dragged.motions = null;
    const anim = drop?.[0] || exitInner.animate([
      {transform:`translate3d(0,${dragged?.y || 0}px,0)`},{transform:modalRise ? dropTo : 'translate3d(100%,0,0)'}
    ],{duration:dur,easing:SHEET_IOS_EASE});
    const scrimAnim = drop?.[1] || (bottom ? sheetScrim(wrap).animate([{opacity:dragged?.opacity ?? 1},{opacity:0}],{duration:dur,easing:SHEET_IOS_EASE}) : wrap.animate([
      {backgroundColor:modalRise ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.16)'},{backgroundColor:'rgba(0,0,0,0)'}
    ],{duration:dur,easing:SHEET_IOS_EASE}));
    const bgAnim = modalRise
      ? startUnderlyingRecede(underlying,0.96,1,dur)
      : startUnderlyingParallax(underlying,'-22%','0%',dur);
    const finishExit = ()=>{
      if(drop || scrimAnim.playState === 'running')scrimAnim.cancel();
      if(bgAnim && bgAnim.playState === 'running')bgAnim.cancel();
      if(sheetExitMotions.get(wrap) === anim){
        sheetExitMotions.delete(wrap);
        exitInner.style.willChange = '';
        wrap.style.removeProperty('--sheet-exit-pad');
        wrap.classList.remove('sheet-exiting');
        if(!wrap.classList.contains('open'))resetExitScroll();
      }
      wakeHiddenPages();
      const cbs = sheetExitCallbacks.get(anim);
      if(cbs){
        sheetExitCallbacks.delete(anim);
        for(const cb of cbs){ try{ cb(); }catch(_){} }
      }
      // A drag's drop holds its last frame until the sheet is hidden.
      if(drop)anim.cancel();
    };
    anim.addEventListener('finish',finishExit,{once:true});
    anim.addEventListener('cancel',finishExit,{once:true});
    sheetExitMotions.set(wrap,anim);
    if(anim.playState === 'finished')finishExit();
  }
}

// Drag a bottom sheet down by its handle or header. The sheet follows the
// finger through its transform alone; release drops it from there through the
// shared exit, or springs it back.
const SHEET_DRAG_ZONE = '.sheet-grab,.sheet-grab + :not(.value-log-stack,.picker-content,.page-head)';
const SHEET_DRAG_SETTLE_DURATION = 240;
const sheetSettleMotions = new WeakMap();
let sheetDrag = null;
let sheetDragExit = null;
function sheetScrim(wrap){
  return wrap.querySelector(':scope > .sheet-scrim');
}
function clearSheetDragStyles(drag){
  drag.inner.style.transform = '';
  drag.scrim.style.opacity = '';
}
function stopSheetDragTracking(){
  window.removeEventListener('pointermove',trackSheetDrag);
  window.removeEventListener('pointerup',releaseSheetDrag);
  window.removeEventListener('pointercancel',releaseSheetDrag);
  sheetDrag = null;
}
function abortSheetDrag(){
  const drag = sheetDrag;
  stopSheetDragTracking();
  if(drag?.claimed)clearSheetDragStyles(drag);
}
function startSheetDrag(event){
  if(!event.isPrimary || event.button !== 0 || sheetDrag || sheetDragExit || paneTierActive())return;
  const zone = event.target.closest(SHEET_DRAG_ZONE);
  const wrap = zone?.closest('.bottom-sheet.open');
  if(!wrap || event.target.closest(EDGE_BACK_IGNORE))return;
  sheetDrag = {
    id:event.pointerId,wrap,inner:getSheetInner(wrap.id),scrim:sheetScrim(wrap),
    startX:event.clientX,startY:event.clientY,lastY:event.clientY,lastT:event.timeStamp,
    velocity:0,y:0,base:0,height:0,claimed:false
  };
  window.addEventListener('pointermove',trackSheetDrag,{passive:true});
  window.addEventListener('pointerup',releaseSheetDrag,{passive:true});
  window.addEventListener('pointercancel',releaseSheetDrag,{passive:true});
}
function trackSheetDrag(event){
  const drag = sheetDrag;
  if(!drag || event.pointerId !== drag.id)return;
  const dy = event.clientY - drag.startY;
  if(!drag.claimed){
    const dx = Math.abs(event.clientX - drag.startX);
    if(Math.max(dx,Math.abs(dy)) < EDGE_BACK_SLOP)return;
    if(dy <= dx){stopSheetDragTracking();return;}
    // Pick up a sheet that is still rising or springing back where it is.
    const moving = getComputedStyle(drag.inner).transform;
    drag.base = (moving === 'none' ? 0 : new DOMMatrixReadOnly(moving).m42) - dy;
    drag.height = drag.inner.offsetHeight;
    drag.claimed = true;
    cancelSheetEntry(drag.wrap);
    sheetSettleMotions.get(drag.inner)?.forEach(anim=>anim.cancel());
    try{drag.inner.setPointerCapture(drag.id);}catch(_){}
  }
  const dt = event.timeStamp - drag.lastT;
  if(dt >= 8){
    drag.velocity = (event.clientY - drag.lastY) / dt;
    drag.lastY = event.clientY;
    drag.lastT = event.timeStamp;
  }
  drag.y = Math.max(0,drag.base + dy);
  drag.opacity = Math.max(0,1 - drag.y / drag.height);
  drag.inner.style.transform = `translate3d(0,${drag.y}px,0)`;
  drag.scrim.style.opacity = String(drag.opacity);
}
function releaseSheetDrag(event){
  const drag = sheetDrag;
  if(!drag || event.pointerId !== drag.id)return;
  stopSheetDragTracking();
  if(!drag.claimed)return;
  // A finger that paused before lifting is no longer a flick.
  const velocity = event.timeStamp - drag.lastT > 80 ? 0 : drag.velocity;
  const commit = event.type === 'pointerup' && velocity > -0.2
    && (drag.y > Math.min(160,drag.height * 0.35) || (drag.y > 24 && velocity > 0.5));
  if(commit)dropDraggedSheet(drag,velocity);
  else settleDraggedSheet(drag);
}
function dropDraggedSheet(drag,velocity){
  const {wrap,inner,scrim} = drag;
  const pad = Math.max(0,Math.round(document.documentElement.clientHeight - inner.getBoundingClientRect().bottom + drag.y));
  // Leave at the speed of the finger, then ease out. A much shorter or steeper
  // drop covers the screen in a few big steps and reads as dropped frames.
  const left = Math.max(1,drag.height + pad - drag.y);
  const duration = Math.max(220,Math.min(SHEET_MODAL_DROP_DURATION,1.6 * left / Math.max(velocity,0.01)));
  const slope = Math.max(0.8,Math.min(2.2,velocity * duration / left));
  const exit = sheetDragExit = {wrap,pad,duration,y:drag.y,opacity:drag.opacity,motions:null};
  const dismiss = ()=>{
    try{
      // Same path as tapping outside, so each sheet keeps its own cleanup.
      // Sheets that ignore outside taps name their cancel control instead.
      if(wrap.classList.contains('open')){
        delete wrap.dataset.ignoreBackdropUntil;
        ($(wrap.dataset.dragClose) || wrap).click();
      }
    }finally{ sheetDragExit = null; }
    // A sheet with unsaved work may ask first and stay open.
    if(wrap.classList.contains('open')){
      if(exit.motions){
        drag.y = new DOMMatrixReadOnly(getComputedStyle(inner).transform).m42;
        drag.opacity = Number(getComputedStyle(scrim).opacity);
      }
      settleDraggedSheet(drag);
    }else clearSheetDragStyles(drag);
    exit.motions?.forEach(anim=>anim.cancel());
  };
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){dismiss();return;}
  // Start falling now and close two frames later: closing restyles the page,
  // which would otherwise freeze the sheet at the moment the finger lifts.
  const timing = {duration,easing:`cubic-bezier(0.3,${(0.3 * slope).toFixed(3)},0.6,1)`,fill:'forwards'};
  exit.motions = [
    inner.animate([{transform:`translate3d(0,${drag.y}px,0)`},{transform:`translate3d(0,calc(100% + ${pad}px),0)`}],timing),
    scrim.animate([{opacity:drag.opacity},{opacity:0}],timing)
  ];
  requestAnimationFrame(()=>requestAnimationFrame(dismiss));
}
function settleDraggedSheet(drag){
  clearSheetDragStyles(drag);
  if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
  const timing = {duration:SHEET_DRAG_SETTLE_DURATION,easing:SHEET_IOS_EASE};
  sheetSettleMotions.set(drag.inner,[
    drag.inner.animate([{transform:`translate3d(0,${drag.y}px,0)`},{transform:'translate3d(0,0,0)'}],timing),
    drag.scrim.animate([{opacity:drag.opacity},{opacity:1}],timing)
  ]);
}
document.querySelectorAll('.bottom-sheet').forEach(wrap=>{
  const scrim = document.createElement('div');
  const grab = document.createElement('div');
  scrim.className = 'sheet-scrim';
  grab.className = 'sheet-grab';
  scrim.setAttribute('aria-hidden','true');
  grab.setAttribute('aria-hidden','true');
  wrap.prepend(scrim);
  getSheetInner(wrap.id).prepend(grab);
  wrap.addEventListener('pointerdown',startSheetDrag,{passive:true});
});

// HYBRID: opens a day drill-down item in detail without leaving the day sheet
// covering it on phone layouts. Wide layouts keep the day sheet open because
// detail mounts into the side pane.
function openDetailFromDayLogs(idx){
  if(typeof openDetail !== 'function')return;
  if(!paneTierActive() && $('day-logs-sheet')?.classList.contains('open')){
    dayLogsKey = null;
    if(typeof resetDayLogsStep === 'function')resetDayLogsStep();
    // Open detail first (it renders behind day-logs due to z-index 110 < 120),
    // then close day-logs so the detail sheet is revealed as day-logs drops away.
    openDetail(idx);
    closeSheet('day-logs-sheet');
    return;
  }
  openDetail(idx);
}

function isFullPageSheet(id){
  return $(id)?.classList.contains('home-page') || [
    'detail-sheet','privacy-sheet','overview-sheet','week-sheet','settings-sheet',
    'sample-habits-sheet','assistant-sheet','feedback-sheet','locations-manager-sheet',
    'weather-manager-sheet','busy-manager-sheet','family-sheet'
  ].includes(id);
}

// PURE: checks if a sheet id mounts into the pane
function shouldMountInPane(id) {
  // Only the detail sheet is mounted into a pane. The overview lives in its
  // own permanent .pane-overview slot on wide tiers; about/settings stay as
  // centered modals.
  // A calendar drill-down must cover its modal rather than mount behind it.
  return id === 'detail-sheet' && !$('week-sheet')?.classList.contains('open');
}

// iOS ignores overflow locking for the document pan used to reveal an input.
// Freeze covered Home before focus can start, retaining its visual position.
// The detail cover is opaque on its first frame; restore Home synchronously
// on the final close so the browser cannot paint it at scrollY=0 in between.
let detailIOSPageScroll = null;
function syncDetailIOSPageLock(detailOpen,modalOpen){
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if(ios && !paneTierActive() && detailOpen && detailIOSPageScroll === null
    && !document.body.classList.contains('assistant-ios-scroll-lock')){
    detailIOSPageScroll = {x:window.scrollX,y:window.scrollY};
    document.body.style.setProperty('--detail-page-top',`${-detailIOSPageScroll.y}px`);
    document.body.classList.add('detail-ios-scroll-lock');
  }else if(detailIOSPageScroll !== null && (!modalOpen || paneTierActive())){
    const scroll = detailIOSPageScroll;
    detailIOSPageScroll = null;
    document.body.classList.remove('detail-ios-scroll-lock');
    document.body.style.removeProperty('--detail-page-top');
    window.scrollTo({left:scroll.x,top:scroll.y,behavior:'instant'});
  }
}

// RENDER: toggles full-page chrome and locks every modal's background scroll.
function updateFullPageState(){
  syncBrowserBack();
  const openSheets = document.querySelectorAll('.sheet-wrap.open');
  const fullPageOpen = Array.from(openSheets).some(sheet=>sheet.id === 'add-sheet' || isFullPageSheet(sheet.id));
  const modalOpen = openSheets.length > 0;
  document.documentElement.classList.toggle('modal-open',modalOpen);
  document.body.classList.toggle('fullpage-open',fullPageOpen);
  if(!paneTierActive() && $('detail-sheet')?.classList.contains('open')){
    document.addEventListener('touchmove',guardDetailTouchScroll,{capture:true,passive:false});
  }else{
    document.removeEventListener('touchmove',guardDetailTouchScroll,true);
    detailScrollTouch = null;
  }
  if(modalOpen && !document.body.classList.contains('modal-open')){
    document.body.classList.add('modal-open');
  }else if(!modalOpen && document.body.classList.contains('modal-open')){
    // Drop focus inside the sheet (or the home card that opened it) before
    // unlocking. Otherwise Safari scrolls that target into view on close.
    const active = document.activeElement;
    if(active && active !== document.body && typeof active.blur === 'function' && active.closest?.('.sheet-wrap,.blocked-card,.travel-card')){
      active.blur();
    }
    document.body.classList.remove('modal-open');
  }
  // Retain the lock through nested pickers, releasing it after overflow is
  // unlocked so the original Home scroll can actually be restored.
  syncDetailIOSPageLock($('detail-sheet')?.classList.contains('open'),modalOpen);
}

// iOS can still pan the document beneath a keyboard even with overflow:hidden.
// Consume drags on the phone detail backdrop/chrome and at scroll boundaries;
// leave its actual scrollable pages, textareas and horizontal controls usable.
// The iOS page lock also blocks focus-driven panning; this guard handles
// boundary gestures on other browsers without disabling conversation scroll.
let detailScrollTouch = null;
document.addEventListener('touchstart',event=>{
  const touch = event.touches.length === 1 ? event.touches[0] : null;
  detailScrollTouch = touch && !paneTierActive() && $('detail-sheet')?.classList.contains('open')
    ? {id:touch.identifier,startX:touch.clientX,x:touch.clientX,y:touch.clientY} : null;
},{capture:true,passive:true});
function guardDetailTouchScroll(event){
  const previous = detailScrollTouch;
  if(!previous || paneTierActive() || !$('detail-sheet')?.classList.contains('open')
    || event.touches.length !== 1 || !event.cancelable || event.defaultPrevented)return;
  const touch = event.touches[0];
  if(touch.identifier !== previous.id)return;
  const dx = touch.clientX - previous.x,dy = touch.clientY - previous.y;
  if(Math.max(Math.abs(dx),Math.abs(dy)) < 8)return;
  detailScrollTouch = {...previous,x:touch.clientX,y:touch.clientY};
  const target = event.target instanceof Element ? event.target : event.target.parentElement;
  const wrap = target?.closest('.sheet-wrap.open');
  // Nested pickers keep their own gestures; only detail and its background
  // belong to this guard. Edge-back handlers can still claim horizontal drags.
  if(wrap && wrap.id !== 'detail-sheet')return;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  if(horizontal && target?.closest('input[type="range"]'))return;
  // iOS WebKit owns screen-edge navigation: a horizontal drag that starts at
  // the extreme edge drives the owned snapshot transition, so a JS
  // preventDefault here would fight it instead of containing the scroll.
  if(horizontal && browserOwnsEdgeNavigation()
    && (previous.startX <= EDGE_BACK_ZONE || previous.startX >= window.innerWidth - EDGE_BACK_ZONE))return;
  for(let node = wrap && target;node && node !== wrap;node = node.parentElement){
    const style = getComputedStyle(node);
    const overflow = horizontal ? style.overflowX : style.overflowY;
    if(!/^(auto|scroll)$/.test(overflow))continue;
    const position = horizontal ? node.scrollLeft : node.scrollTop;
    const extent = horizontal ? node.scrollWidth - node.clientWidth : node.scrollHeight - node.clientHeight;
    const delta = horizontal ? dx : dy;
    if(extent > 1 && (delta < 0 ? position < extent - 1 : position > 1))return;
    // A contained scroller must not pass its boundary drag to the document
    // (or to the horizontal pager around it).
    if((horizontal ? style.overscrollBehaviorX : style.overscrollBehaviorY) !== 'auto')break;
  }
  event.preventDefault();
}
['touchend','touchcancel'].forEach(type=>document.addEventListener(type,()=>{
  detailScrollTouch = null;
},{capture:true,passive:true}));

// RENDER: shows and auto-hides the toast message. Optional durationMs for
// longer notices (e.g. monthly retention cleanup).
function showToast(text,durationMs){
  hideActionToast();
  const toast = $('toast');
  $('toast-text').textContent = text;
  toast.inert = false;
  toast.setAttribute('aria-hidden','false');
  toast.classList.add('show');
  clearTimeout(toastTimer);
  const fallback = typeof DEFAULT_TOAST_MS === 'number' ? DEFAULT_TOAST_MS : 2800;
  const requested = Number.isFinite(durationMs) ? durationMs : fallback;
  const ms = Math.max(fallback,requested);
  toast.dataset.durationMs = ms;
  toastTimer = toast.querySelector(':focus-visible') ? null : setTimeout(hideToast,ms);
}

function hideToast(){
  clearTimeout(toastTimer);
  toastTimer = null;
  const toast = $('toast');
  toast.classList.remove('show');
  if(toast.contains(document.activeElement))document.activeElement.blur();
  toast.inert = true;
  toast.setAttribute('aria-hidden','true');
}

// How long an app's own scheme gets to take over the page before the store
// fallback fires — short enough to feel instant, long enough for a slow
// handoff on an old phone.
const LINK_DIRECT_WAIT_MS = 1500;

// HANDLER: the fallback after a failed scheme handoff. A window.open this
// late is past the user gesture, so popup blockers would eat it — the page
// itself navigates instead. (Kept named so tests can observe it.)
function launchFallbackUrl(url){
  window.location.href = url;
}

/**
 * HANDLER: hand the page to the app's own scheme first; if the app never
 * takes over (usually: not installed), fall back to the stored page. Any
 * hide or blur cancels the fallback — that is the handoff succeeding.
 */
function openDirectWithFallback(direct,fallback){
  window.location.href = direct;
  let tookOver = false;
  const cancel = () => { tookOver = true; };
  window.addEventListener('pagehide',cancel,{ once:true });
  window.addEventListener('blur',cancel,{ once:true });
  document.addEventListener('visibilitychange',() => {
    if(document.visibilityState !== 'visible')cancel();
  },{ once:true });
  setTimeout(() => {
    if(tookOver || document.visibilityState !== 'visible')return;
    launchFallbackUrl(fallback);
  },LINK_DIRECT_WAIT_MS);
}

/**
 * HANDLER: launch a habit link (a call, a meeting room, any URL).
 * Must be called straight from a tap — both the popup blocker and iOS's
 * scheme handling depend on the user gesture still being active.
 * App shortcuts with a direct-open target (the app's own scheme) try that
 * first and fall back to the stored page when the app isn't installed.
 * Returns true when something was launched.
 */
function openHabitLink(link){
  const url = typeof linkLaunchUrl === 'function' ? linkLaunchUrl(link) : '';
  if(!url)return false;
  const direct = typeof linkDirectLaunchUrl === 'function' ? linkDirectLaunchUrl(link) : '';
  if(direct){
    if(linkHandsOffToOs(direct))openDirectWithFallback(direct,url);
    else window.open(direct,'_blank','noopener');
    return true;
  }
  if(linkHandsOffToOs(url))window.location.href = url;
  else window.open(url,'_blank','noopener');
  return true;
}

// HYBRID: shows action toast and stores pending action state
function canOpenFromAction(action){
  if(!action || !Number.isInteger(action.idx))return false;
  if(action.openAction === false)return false;
  if(action.toastContext === 'calendar')return false;
  if(action.type !== 'entry')return false;
  if(!loadReadonly()[action.idx])return false;
  if($('day-logs-sheet')?.classList.contains('open'))return false;
  const detailOpen = $('detail-sheet')?.classList.contains('open');
  const detailPaneOpen = getPane()?.dataset.activeSheet === 'detail-sheet';
  if(detailIdx === action.idx && (detailOpen || detailPaneOpen))return false;
  return true;
}

function secondaryActionLabel(action){
  if(!action || action.type !== 'entry')return '';
  if(action.toastContext === 'calendar')return '';
  return action.toastActionLabel || '';
}

// Completion offers the item's primary shortcut. Planning, undoing completion,
// and logging a stop-habit lapse must not offer a completion shortcut.
function actionToastLink(action){
  if(!action || !Number.isInteger(action.idx))return null;
  const completed = (action.type === 'entry' && !action.plan)
    || (action.type === 'replace-entry' && !action.toPlan);
  if(!completed)return null;
  const data = loadReadonly();
  const h = action.hid ? data.find(item=>item.hid === action.hid) : data[action.idx];
  if(!h || h.type === 'zero')return null;
  return habitPrimaryLink(h);
}

function actionToastLinkLabel(link){
  if(!link)return '';
  if(link.kind === 'phone')return 'call';
  if(link.kind === 'whatsapp' || link.kind === 'facetime' || link.kind === 'app')return `open ${linkLabel(link)}`;
  return 'open link';
}

function showActionToast(text,action){
  hideToast();
  if(Number.isInteger(action.idx))action.hid ||= loadReadonly()[action.idx]?.hid;
  pendingAction = action;
  $('action-text').textContent = text;
  const actionBtn = $('action-undo');
  if(actionBtn)actionBtn.textContent = action.undoLabel || 'undo';
  const openBtn = $('action-open');
  const linkBtn = $('action-link');
  const planBtn = $('action-plan');
  const onlyUndo = Boolean(action.toastOnlyUndo);
  const link = onlyUndo ? null : actionToastLink(action);
  if(linkBtn){
    linkBtn.textContent = actionToastLinkLabel(link);
    linkBtn.hidden = !link;
    linkBtn.title = link ? `${linkLabel(link)} · ${link.value}` : '';
    linkBtn.setAttribute('aria-hidden',String(!link));
  }
  if(openBtn){
    const showOpen = !onlyUndo && !link && canOpenFromAction(action);
    openBtn.textContent = 'view item';
    openBtn.hidden = !showOpen;
    openBtn.setAttribute('aria-hidden',String(!showOpen));
  }
  if(planBtn){
    const label = onlyUndo ? '' : secondaryActionLabel(action);
    planBtn.textContent = label;
    planBtn.hidden = !label;
    planBtn.setAttribute('aria-hidden',String(!label));
  }
  const snoozeUntilBtn = $('snooze-until-planned');
  if(snoozeUntilBtn){
    // Minimal mode has no snooze anywhere else, so it must not appear here.
    const minimal = typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(sortSettings?.minimalMode);
    const showSnooze = !onlyUndo && !minimal && action.type === 'entry' && action.plan
      && action.ts > Date.now() && loadReadonly()[action.idx]?.type !== 'zero';
    snoozeUntilBtn.hidden = !showSnooze;
    snoozeUntilBtn.setAttribute('aria-hidden',String(!showSnooze));
  }
  const toast = $('action-toast');
  toast.inert = false;
  toast.setAttribute('aria-hidden','false');
  toast.classList.add('show');
  clearTimeout(actionToastTimer);
  actionToastTimer = toast.querySelector(':focus-visible') ? null : setTimeout(hideActionToast,7200);
}

// HYBRID: hides action toast and clears pending action state
function hideActionToast(){
  clearTimeout(actionToastTimer);
  actionToastTimer = null;
  pendingAction = null;
  const toast = $('action-toast');
  toast.classList.remove('show');
  if(toast.contains(document.activeElement))document.activeElement.blur();
  toast.inert = true;
  toast.setAttribute('aria-hidden','true');
  if($('action-link'))$('action-link').hidden = true;
  if($('action-open'))$('action-open').hidden = true;
  if($('action-plan'))$('action-plan').hidden = true;
  if($('snooze-until-planned'))$('snooze-until-planned').hidden = true;
}

// HYBRID: refresh non-Home views (companion desktop panes, open sheets, reminders)
function refreshCompanionOpenViews(){
  const detailOpen = $('detail-sheet').classList.contains('open') || (paneTierActive() && getPane()?.dataset.activeSheet === 'detail-sheet');
  if(detailIdx !== null && (detailOpen || paneTierActive())){
    // Nested settings and immediate actions must not overwrite a detail draft.
    if(!detailEditActive())refreshDetailView();
    else syncDetailSnoozeAction(load()[detailIdx]);
  }
  if($('overview-sheet').classList.contains('open') || paneTierActive())renderOverview();
  // A log counts right away, even while Home holds its rows still.
  renderTodayStats();
  if(dayLogsKey && $('day-logs-sheet').classList.contains('open'))renderDayLogs(dayLogsKey);
  if(typeof weekSheetOpen === 'function' && weekSheetOpen())renderWeekView();
  if(typeof checkReminders === 'function')checkReminders();
}

// HYBRID: re-renders currently open views after data change
function refreshOpenViews(opts){
  render(opts);
  refreshCompanionOpenViews();
}

// RENDER: temporarily suppresses the bottom nav
function suppressBottomNav(ms = 300){
  document.body.classList.add('nav-suppressed');
  clearTimeout(navSuppressTimer);
  navSuppressTimer = setTimeout(()=>document.body.classList.remove('nav-suppressed'),ms);
}

// HYBRID: tracks "at top" state for the home feed. The header itself is
// non-sticky and scrolls away with content, so it only reappears at the scroll
// top — no reveal-on-scroll-up. The body class is kept for other consumers.
function updateHeaderOnScroll(){
  const y = window.scrollY;
  headerHidden = y > 12;
  headerRevealPull = 0;
  document.body.classList.toggle('header-hidden',headerHidden);
  lastScrollY = y;
}

// PURE: resolves forgiving button target from an event target.
// Optional clientX/clientY expand day-header weather/open/missed pills by a small
// hit slop so near-miss taps on sticky header chrome still arm the pill.
function forgivingButtonTarget(target, clientX, clientY){
  if(!target || typeof target.closest !== "function")return null;
  const btn = target.closest('button');
  if(btn){
    if(btn.closest('.ting-card'))return null;
    // Day-map segments sit inside a custom gesture surface (tap / draw / slide /
    // stretch) that classifies each press itself. A forgiving click synthesized
    // after a track drag would select the whole segment under the press and make
    // a stretch read as "both ends jumped". Clean taps still fire native clicks.
    if(btn.closest('.free-day-track'))return null;
    // These live directly in the vertically scrolling home feed and have their
    // own movement-aware activation. Synthesizing a forgiving click here can
    // open an editor or cancel a block before their scroll guards see pointerup.
    if(btn.matches('.travel-card') || btn.closest('.blocked-card'))return null;
    if(btn.closest('#settings-sheet'))return null;
    if(btn.closest('.month-nav'))return null;
    if(btn.classList.contains('cal-day'))return null;
    if(btn.closest('#overview-filter'))return null;
    if(btn.closest('#overview-pane-filter'))return null;
    if(btn.closest('#overview-insight'))return null;
    if(btn.closest('#overview-list'))return null;
    // Controls that open+focus a keyboard input in their click handler need
    // the trusted gesture task for iOS to raise the soft keyboard. A forgiving
    // click is synthesized frames later from an untrusted event, so let the
    // native click through — browser tap slop already covers drift.
    if(btn.matches('#open-search,#bar-open-search,#detail-search-toggle,#detail-name,#detail-summary [data-summary-field],.detail-search-result'))return null;
    return btn;
  }
  if(clientX == null || clientY == null)return null;
  const header = target.closest('.section-header');
  if(!header)return null;
  const HIT_SLOP = 16;
  let best = null;
  let bestDist = Infinity;
  header.querySelectorAll('.weather-day-button,.free-pill,.dropped-pill,.unplaced-pill').forEach(pill=>{
    const r = pill.getBoundingClientRect();
    if(clientX < r.left - HIT_SLOP || clientX > r.right + HIT_SLOP)return;
    if(clientY < r.top - HIT_SLOP || clientY > r.bottom + HIT_SLOP)return;
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    const dist = Math.hypot(clientX - cx, clientY - cy);
    if(dist < bestDist){ best = pill; bestDist = dist; }
  });
  return best;
}

// PURE: true if target or any ancestor was flagged as mid-scroll.
// Click handlers must use this — checking only .overview-sheet._sg misses
// horizontal row guards (#overview-filter, .overview-open-chips, etc.).
function isScrollGuarded(target){
  for(let el = target; el; el = el.parentElement){
    if(el._sg)return true;
  }
  return false;
}

// WIRE: prevents accidental taps during scroll. Sets el._sg on touch/pointer
// displacement or scroll (capture phase catches descendant scrollers too),
// auto-disarms 500ms after the last movement.
// axis: 'y' = only vertical displacement arms, 'x' = only horizontal,
//       omitted = either axis arms.
// Safe to call more than once on the same element (idempotent).
function addScrollGuard(el,axis){
  if(!el || el._sgBound)return;
  el._sgBound = 1;
  var timer;
  function arm(){
    el._sg = 1;
    el.classList.add('scrolling');
    clearTimeout(timer);
    timer = setTimeout(function(){
      el._sg = 0;
      el.classList.remove('scrolling');
    },500);
  }
  (function(){
    var sx = null,sy = null;
    function start(x,y){ sx = x; sy = y; }
    function end(){ sx = null; sy = null; }
    function move(x,y){
      if(sx == null)return;
      var dx = Math.abs(x - sx), dy = Math.abs(y - sy);
      if(axis === 'y'){ if(dy > 8)arm(); }
      else if(axis === 'x'){ if(dx > 8)arm(); }
      else if(dx > 8 || dy > 8)arm();
    }
    el.addEventListener('touchstart',function(e){
      var t = e.changedTouches[0];
      start(t.clientX,t.clientY);
    },{passive:true});
    el.addEventListener('touchmove',function(e){
      var t = e.changedTouches[0];
      move(t.clientX,t.clientY);
    },{passive:true});
    el.addEventListener('touchend',end,{passive:true});
    el.addEventListener('touchcancel',end,{passive:true});
    // Pointer path covers mouse-drag and some WebKit streams where touch*
    // alone is not enough to arm before the synthesized click.
    el.addEventListener('pointerdown',function(e){
      if(e.pointerType === 'mouse' && e.button !== 0)return;
      start(e.clientX,e.clientY);
    },{passive:true});
    el.addEventListener('pointermove',function(e){
      move(e.clientX,e.clientY);
    },{passive:true});
    el.addEventListener('pointerup',end,{passive:true});
    el.addEventListener('pointercancel',end,{passive:true});
  })();
  el.addEventListener('scroll',arm,{passive:true,capture:true});
}

// WIRE: scroll guards for calendar overview + day-logs. Horizontal rows get
// their own guards (sheet axis:'y' alone never arms on a sideways swipe).
// Pane mode scrolls .pane-overview, not .overview-sheet.
function bindOverviewScrollGuards(){
  addScrollGuard(document.querySelector('.overview-sheet'),'y');
  addScrollGuard(document.querySelector('.pane-overview'),'y');
  addScrollGuard(document.querySelector('.day-logs-sheet'),'y');
  addScrollGuard($('overview-filter'),'x');
  addScrollGuard($('overview-pane-filter'),'x');
  // Insight host persists across re-renders; capture catches .overview-open-chips.
  addScrollGuard($('overview-insight'),'x');
  addScrollGuard($('overview-list'),'y');
}

// WIRE: attaches forgiving pointer tap handlers to a calendar
function bindCalendarTap(container,selector,handler){
  if(!container)return; // calendar element not present
  // Any horizontally-scrollable pager this calendar lives inside of (the
  // detail sheet's calendar/insight/schedule pager). Swiping between those pages
  // often starts the gesture on top of a calendar cell, so a tap here has to
  // be sure the pager never actually moved - not just that the finger ended
  // up close to where it started.
  const pager = container.closest('.detail-pager');
  let ignoreClickUntil = 0;
  let handledClickUntil = 0;

  container.addEventListener('pointerdown',e=>{
    const day = e.target.closest(selector);
    if(!day || !container.contains(day))return;
    const scrollHost = container.closest('.sheet');
    calendarPointer = {
      container,
      day,
      id:e.pointerId,
      x:e.clientX,
      y:e.clientY,
      maxMove:0,
      scrollHost,
      scrollTop:scrollHost ? scrollHost.scrollTop : 0,
      pager,
      pagerScrollLeft:pager ? pager.scrollLeft : 0,
      time:Date.now()
    };
  },{passive:true});

  container.addEventListener('pointermove',e=>{
    if(!calendarPointer || calendarPointer.container !== container || calendarPointer.id !== e.pointerId)return;
    // Track the furthest the finger has strayed from the start, not just the
    // net distance at release - a swipe that springs back to its origin
    // still moved, even if pointerup lands right where pointerdown began.
    const dist = Math.hypot(e.clientX - calendarPointer.x,e.clientY - calendarPointer.y);
    if(dist > calendarPointer.maxMove)calendarPointer.maxMove = dist;
  },{passive:true});

  container.addEventListener('pointerup',e=>{
    if(!calendarPointer || calendarPointer.container !== container || calendarPointer.id !== e.pointerId)return;
    const tap = calendarPointer;
    calendarPointer = null;
    const moved = Math.max(tap.maxMove,Math.hypot(e.clientX - tap.x,e.clientY - tap.y));
    const scrolled = tap.scrollHost ? Math.abs(tap.scrollHost.scrollTop - tap.scrollTop) : 0;
    const pagerScrolled = tap.pager ? Math.abs(tap.pager.scrollLeft - tap.pagerScrollLeft) : 0;
    if(moved > 6 || scrolled > 1 || pagerScrolled > 1 || Date.now() - tap.time > 650){
      ignoreClickUntil = Date.now() + 500;
      return;
    }
    if(!tap.pager){
      handledClickUntil = Date.now() + 500;
      handler(tap.day,e);
      return;
    }
    // A fast flick can release with almost no finger movement yet still carry
    // the pager into its momentum/snap animation a moment later. Wait two
    // frames and confirm the pager truly settled before treating this as a tap.
    // Claim the tap immediately so the synthesized click (which fires before
    // those frames) cannot also invoke the handler and double-log an entry.
    handledClickUntil = Date.now() + 500;
    const settleScrollLeft = tap.pager.scrollLeft;
    requestAnimationFrame(()=>{
      requestAnimationFrame(()=>{
        if(Math.abs(tap.pager.scrollLeft - settleScrollLeft) > 1){
          ignoreClickUntil = Date.now() + 500;
          return;
        }
        handledClickUntil = Date.now() + 500;
        handler(tap.day,e);
      });
    });
  },{passive:true});

  container.addEventListener('pointercancel',()=>{
    if(!calendarPointer || calendarPointer.container !== container)return;
    const tap = calendarPointer;
    calendarPointer = null;
    const scrolled = tap.scrollHost ? Math.abs(tap.scrollHost.scrollTop - tap.scrollTop) : 0;
    const pagerScrolled = tap.pager ? Math.abs(tap.pager.scrollLeft - tap.pagerScrollLeft) : 0;
    if(tap.maxMove > 6 || scrolled > 1 || pagerScrolled > 1)ignoreClickUntil = Date.now() + 500;
  },{passive:true});

  // WebKit can emit a clean click after claiming/cancelling the pointer stream.
  // Keep a click/keyboard fallback, while the timestamps above deduplicate a
  // normal pointerup and reject clicks following an actual scroll gesture.
  container.addEventListener('click',e=>{
    const day = e.target.closest(selector);
    if(!day || !container.contains(day))return;
    if(Date.now() < handledClickUntil){
      e.preventDefault();
      return;
    }
    if(Date.now() < ignoreClickUntil){
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    handledClickUntil = Date.now() + 500;
    handler(day,e);
  });
}

document.addEventListener('pointerdown',e=>{
  if(shouldDismissSearchFromTap(e.target)){
    searchDismissPointer = {id:e.pointerId,x:e.clientX,y:e.clientY};
    return;
  }
  searchDismissPointer = null;
  const btn = forgivingButtonTarget(e.target, e.clientX, e.clientY);
  if(!btn)return;
  // Suppression belongs to the previous pan, not a new physical press.
  if(suppressNativeButton === btn)suppressNativeButton = null;
  // Snapshot every scrollable ancestor (vertical and horizontal) so a scroll
  // or swipe that starts anywhere over the button is never mistaken for a tap,
  // no matter which element actually moves — home window, pane list, sheets,
  // detail pages and the detail pager all land here.
  const scrollers = [];
  for(let el = btn.parentElement; el; el = el.parentElement){
    if((el.scrollHeight > el.clientHeight + 1) || (el.scrollWidth > el.clientWidth + 1)){
      scrollers.push([el,el.scrollTop,el.scrollLeft]);
    }
    if(el === document.documentElement)break;
  }
  // Window scroll (home list) can disagree with documentElement/body accounting
  // across engines — track it explicitly as a virtual scroller.
  scrollers.push([
    {get scrollTop(){return window.scrollY;},get scrollLeft(){return window.scrollX;}},
    window.scrollY,
    window.scrollX
  ]);
  // Detail-head buttons are siblings of the scrollable pages, so a page scroll
  // or pager swipe that starts on the head would escape the ancestor walk.
  // Snapshot the detail pager and its live pages explicitly.
  const detailSheet = btn.closest('.detail-sheet');
  if(detailSheet){
    const pager = detailSheet.querySelector('.detail-pager');
    if(pager){
      if(pager.scrollWidth > pager.clientWidth + 1){
        scrollers.push([pager,pager.scrollTop,pager.scrollLeft]);
      }
      for(const page of pager.querySelectorAll('.detail-page,.detail-minimal-settings')){
        if(!page.hidden && page.scrollHeight > page.clientHeight + 1){
          scrollers.push([page,page.scrollTop,page.scrollLeft]);
        }
      }
    }
  }
  buttonPointer = {
    btn,id:e.pointerId,x:e.clientX,y:e.clientY,time:Date.now(),
    maxMove:0,
    maxVerticalMove:0,
    // True when the finger missed the button box but hit-slop still armed it.
    armedBySlop: e.target.closest('button') !== btn,
    scrollers
  };
},true);

// Track the furthest the finger has strayed from the start so a cancelled
// gesture can still be recognised as a tap (see pointercancel below).
document.addEventListener('pointermove',e=>{
  if(!buttonPointer || buttonPointer.id !== e.pointerId)return;
  const dist = Math.hypot(e.clientX - buttonPointer.x,e.clientY - buttonPointer.y);
  if(dist > buttonPointer.maxMove)buttonPointer.maxMove = dist;
  buttonPointer.maxVerticalMove = Math.max(buttonPointer.maxVerticalMove,Math.abs(e.clientY - buttonPointer.y));
},{passive:true});

document.addEventListener('pointerup',e=>{
  if(searchDismissPointer && searchDismissPointer.id === e.pointerId){
    const tap = searchDismissPointer;
    searchDismissPointer = null;
    if(Math.hypot(e.clientX - tap.x,e.clientY - tap.y) <= 12){
      closeSearch();
      e.preventDefault();
      e.stopPropagation();
      return;
    }
  }
  if(!buttonPointer || buttonPointer.id !== e.pointerId)return;
  const {btn,x,y,time,armedBySlop,scrollers,maxMove,maxVerticalMove} = buttonPointer;
  buttonPointer = null;
  if(btn.disabled)return;
  const dx = Math.abs(e.clientX - x);
  const dy = Math.abs(e.clientY - y);
  const moved = Math.max(maxMove,Math.hypot(dx,dy));
  if(btn.disabled)return;
  if(btn.classList.contains('timer-start-btn'))return;
  // Sideways drift can still hit a small button. Vertical travel beyond
  // normal tap slop is a pan even at a scroll boundary. This includes pans
  // the scroll checks below can't observe (e.g. a cancelled flick whose scroller never moved,
  // or a downward drag at scrollTop 0 that never moves the page). Eat the
  // trailing native click so a pan that starts on a button cannot activate it.
  if(moved > 32 || Math.max(maxVerticalMove,dy) > FORGIVING_VERTICAL_MOVE_PX){
    suppressNativeButton = btn;
    setTimeout(()=>{if(suppressNativeButton === btn)suppressNativeButton = null;},400);
    return;
  }
  if(Date.now() - time >= 1200)return;

  const headerPill = btn.matches('.weather-day-button,.free-pill,.dropped-pill,.unplaced-pill');
  // Recover touch taps when sticky repositioning swallows the native click.
  // An exact mouse press already produces a click. Deferring it would let
  // unrelated scrolling after release cancel a completed click.
  const shouldClick = moved > 8 || (headerPill && e.pointerType !== 'mouse') || armedBySlop;
  if(!shouldClick)return;

  suppressNativeButton = btn;
  e.preventDefault();
  e.stopPropagation();
  // Clear suppress if settle-wait bails (scroll/swipe) so later taps still work;
  // also covers a trailing native click after a cancelled-looking gesture.
  setTimeout(()=>{if(suppressNativeButton === btn)suppressNativeButton = null;},400);
  deferForgivingClick(scrollers,btn,{x,y,ended:true});
},true);

// The forgiving click must not land when the gesture actually scrolled or
// swiped a page: in touch browsers a pointercancel (and sometimes a pointerup)
// can arrive before the page starts moving, so the scroll deltas read at
// cancel/up time are still zero. Wait until snapshotted scrollers settle (or
// a short timeout), then bail if any moved — CDP may trickle scroll slowly,
// while real devices usually jump in one frame. Any real pan is "not a tap";
// leftover smooth scrollIntoView animations are a test concern (use instant).
// pointercancel also arrives a few pixels into a pan-y claim, *before* the
// rest of the finger travel (and before a bounded overscroll that never
// changes scrollTop). Wait for that touch to end and count its displacement
// so a downward drag at scrollY 0 is not recovered as a tap.
const FORGIVING_VERTICAL_MOVE_PX = TAP_MOVE_PX;
const FORGIVING_SCROLL_FLOOR = 2;
const FORGIVING_SETTLE_MS = 150;
const FORGIVING_MIN_WAIT_MS = 32;
const FORGIVING_TOUCH_WAIT_MS = 500;

function scrollerDelta(scrollers){
  let moved = 0;
  for(const [el,top,left] of scrollers){
    const dTop = Math.abs(el.scrollTop - top);
    const dLeft = Math.abs(el.scrollLeft - left);
    if(dTop > moved)moved = dTop;
    if(dLeft > moved)moved = dLeft;
  }
  return moved;
}

function deferForgivingClick(scrollers,btn,opts){
  const t0 = performance.now();
  const startOpenSeq = sheetOpenSequence;
  const startX = opts && Number.isFinite(opts.x) ? opts.x : null;
  const startY = opts && Number.isFinite(opts.y) ? opts.y : null;
  let touchEnded = !!(opts && opts.ended);
  let maxFinger = opts && opts.maxMove || 0;
  let maxVertical = opts && opts.maxVerticalMove || 0;
  let lastMoved = scrollerDelta(scrollers);
  let stableFrames = 0;
  let done = false;

  function finger(x,y){
    if(startX == null)return;
    const dist = Math.hypot(x - startX, y - startY);
    if(dist > maxFinger)maxFinger = dist;
    maxVertical = Math.max(maxVertical,Math.abs(y - startY));
    if(maxFinger > 32 || maxVertical > FORGIVING_VERTICAL_MOVE_PX)finish(false);
  }

  const onScroll = ()=>{
    if(done)return;
    if(scrollerDelta(scrollers) > FORGIVING_SCROLL_FLOOR)finish(false);
  };
  const onTouchMove = e=>{
    if(done)return;
    const t = e.changedTouches[0];
    if(t)finger(t.clientX, t.clientY);
  };
  const onTouchEnd = e=>{
    if(done)return;
    const t = e.changedTouches[0];
    if(t)finger(t.clientX, t.clientY);
    touchEnded = true;
  };
  const onTouchCancel = ()=>finish(false);
  const listened = [];
  for(const [el] of scrollers){
    if(!el || typeof el.addEventListener !== 'function')continue;
    el.addEventListener('scroll',onScroll,{passive:true,capture:true});
    listened.push(el);
  }
  window.addEventListener('scroll',onScroll,{passive:true,capture:true});
  window.addEventListener('touchmove',onTouchMove,{passive:true,capture:true});
  window.addEventListener('touchend',onTouchEnd,{passive:true,capture:true});
  window.addEventListener('touchcancel',onTouchCancel,{passive:true,capture:true});

  function cleanup(){
    for(const el of listened)el.removeEventListener('scroll',onScroll,{capture:true});
    window.removeEventListener('scroll',onScroll,{capture:true});
    window.removeEventListener('touchmove',onTouchMove,{capture:true});
    window.removeEventListener('touchend',onTouchEnd,{capture:true});
    window.removeEventListener('touchcancel',onTouchCancel,{capture:true});
  }

  function finish(shouldClick){
    if(done)return;
    done = true;
    cleanup();
    if(!shouldClick || btn.disabled){
      suppressNativeButton = btn;
      setTimeout(()=>{if(suppressNativeButton === btn)suppressNativeButton = null;},80);
      return;
    }
    // Let our own click through, then re-arm so the browser's own trailing
    // click (a cancelled gesture can still synthesize one over the button)
    // is eaten by the suppression listener.
    suppressNativeButton = null;
    replayTap(()=>btn.click());
    suppressNativeButton = btn;
    setTimeout(()=>{if(suppressNativeButton === btn)suppressNativeButton = null;},80);
  }

  function tick(){
    if(done)return;
    if(btn.disabled || sheetOpenSequence !== startOpenSeq){finish(false);return;}
    if(maxFinger > 32 || maxVertical > FORGIVING_VERTICAL_MOVE_PX){finish(false);return;}
    const moved = scrollerDelta(scrollers);
    if(moved > FORGIVING_SCROLL_FLOOR){finish(false);return;}
    if(moved === lastMoved)stableFrames += 1;
    else{lastMoved = moved;stableFrames = 0;}
    const elapsed = performance.now() - t0;
    // pointercancel often precedes the rest of a pan. Do not recover as a
    // tap while that finger is still down.
    if(!touchEnded){
      if(elapsed >= FORGIVING_TOUCH_WAIT_MS){finish(false);return;}
      requestAnimationFrame(tick);
      return;
    }
    if((stableFrames >= 2 && elapsed >= FORGIVING_MIN_WAIT_MS) || elapsed >= FORGIVING_SETTLE_MS){
      finish(scrollerDelta(scrollers) <= FORGIVING_SCROLL_FLOOR && maxFinger <= 32 && maxVertical <= FORGIVING_VERTICAL_MOVE_PX);
      return;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
}

// On a phone, a tap inside a scrollable sheet often drifts a few pixels, which
// makes the browser claim the gesture as the start of a scroll and fire
// pointercancel instead of pointerup. When that happens but the finger barely
// moved and the scroll host never actually scrolled, it was really a tap with
// a little finger drift — recover it by firing the click ourselves. Without
// this, buttons like "open" in the day-logs sheet are unreachable on touch.
document.addEventListener('pointercancel',e=>{
  if(searchDismissPointer && searchDismissPointer.id === e.pointerId)searchDismissPointer = null;
  if(!buttonPointer || buttonPointer.id !== e.pointerId)return;
  const tap = buttonPointer;
  buttonPointer = null;
  if(tap.btn.disabled)return;
  if(tap.btn.classList.contains('timer-start-btn'))return;
  // A cancelled gesture means the browser claimed the pointer for a pan. It
  // may still synthesize a click over the button once the pan settles (the
  // same late click bindCalendarTap defends against), so always suppress the
  // button's trailing click; a real tap-with-drift is re-fired by
  // deferForgivingClick below. The scroll deltas read here are often still
  // zero (the browser cancels into a pan before the page moves), so the real
  // scroll/swipe check runs inside deferForgivingClick after the gesture has
  // settled.
  suppressNativeButton = tap.btn;
  setTimeout(()=>{if(suppressNativeButton === tap.btn)suppressNativeButton = null;},500);
  if(tap.maxMove <= 32 && tap.maxVerticalMove <= FORGIVING_VERTICAL_MOVE_PX && Date.now() - tap.time < 450){
    deferForgivingClick(tap.scrollers,tap.btn,{x:tap.x,y:tap.y,ended:false,
      maxMove:tap.maxMove,maxVerticalMove:tap.maxVerticalMove});
  }
},true);

document.addEventListener('click',e=>{
  if(suppressNativeButton && e.target.closest('button') === suppressNativeButton){
    e.preventDefault();
    e.stopPropagation();
    suppressNativeButton = null;
    return;
  }
  const btn = forgivingButtonTarget(e.target, e.clientX, e.clientY);
  if(btn && btn === suppressNativeButton){
    e.preventDefault();
    e.stopPropagation();
    suppressNativeButton = null;
    return;
  }
},true);

document.addEventListener('tierchange',()=>{
  reparentSearch();
  // Re-sync open-state chrome to the new tier: the field moved wrappers above,
  // so isSearchOpen() now reads the other tier's flag and updateSearchUi clears
  // the stale class (list-view-home.js keeps one tier authoritative).
  if (typeof updateSearchUi === 'function') updateSearchUi();
  updateKeyboardLift();
  ensureOverviewPlacement();
  // Show/hide the app bar based on tier
  const appBar = $('app-bar');
  if (appBar) {
    if (paneTierActive()) appBar.removeAttribute('hidden');
    else appBar.setAttribute('hidden','');
  }
  // Show the pane-detail on wide tiers so the empty hint is visible
  const pane = getPane();
  if (pane) {
    if (paneTierActive() && !pane.dataset.activeSheet) {
      // On wide tiers with no mounted sheet, show the pane (it's empty → CSS :empty handles the hint)
      pane.removeAttribute('hidden');
    } else if (!paneTierActive()) {
      pane.setAttribute('hidden','');
    }
  }
  // On 2-pane tiers, if the detail pane was previously the only visible right
  // pane, also drop body.pane-active so the overview comes back into view.
  if (!isThreePaneTier() && !pane?.dataset?.activeSheet) {
    document.body.classList.remove('pane-active');
  }
  // Close any open full-page sheet or pane so we don't get stuck mid-transition.
  ['detail-sheet','about-sheet','privacy-sheet','overview-sheet','settings-sheet','locations-manager-sheet','weather-manager-sheet','busy-manager-sheet','family-sheet','sample-habits-sheet','home-filter-sheet','calendar-filter-sheet'].forEach(id=>{
    if ($(id).classList.contains('open')){
      $(id).classList.remove('open');
      $(id).style.zIndex = '';
    }
  });
  unmountPane();
  updateFullPageState();
  if (typeof render === 'function') render();
  // The overview pane needs fresh content on every tier change.
  if (paneTierActive() && typeof renderOverview === 'function') renderOverview();
  if (typeof updateSortButton === 'function') updateSortButton();
});

// Click outside the mounted sheet closes it. Use capture phase and defer
// to avoid racing with handlers that mount a sheet as part of their own click
// processing (e.g. saving a new habit mounts the detail pane).
let paneCloseTimer = null;
document.addEventListener('click',e=>{
  const pane = getPane();
  if (!pane || !pane.dataset.activeSheet) return;
  // Chip handlers can rebuild their row before this event reaches document.
  // Its original path still identifies a tap inside the mounted pane.
  if (e.composedPath().includes(pane)) return;
  if (e.target.closest('.pane-detail .sheet')) return;
  if (e.target.closest('.ting-card')) return;
  if (e.target.closest('.app-bar')) return;
  if (e.target.closest('.pane-list')) return;
  if (e.target.closest('.pane-overview')) return; // 3-pane: don't close detail on overview click
  if (e.target.closest('.sheet-wrap')) return; // any modal (incl. just-closed add)
  clearTimeout(paneCloseTimer);
  paneCloseTimer = setTimeout(()=>{
    if (pane.dataset.activeSheet) unmountPane();
  }, 0);
});

// Escape closes only the topmost visible surface. Nested calendar filters/day
// details sit above the overview; dismissing one should reveal the calendar,
// not close the entire stack in a single keypress.
document.addEventListener('keydown',e=>{
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  const plan = appBackPlan();
  if(plan && (plan.signature.startsWith('detail') || plan.signature === 'voice' || plan.signature === 'home-select' || plan.signature === 'picker-search' || plan.signature === 'snooze-step' || /^sheet:(location-picker-sheet|block-edit-sheet|travel-edit-sheet|presence-picker-sheet):/.test(plan.signature))){
    e.preventDefault();
    plan.run();
    return;
  }
  const modalIds = ['add-sheet','privacy-sheet','about-sheet','settings-sheet','locations-manager-sheet','weather-manager-sheet','busy-manager-sheet','family-sheet','sample-habits-sheet','overview-sheet','week-sheet','home-filter-sheet','calendar-filter-sheet','snooze-sheet','activity-sheet','day-capacity-sheet','day-logs-sheet','slipped-sheet','free-time-sheet','weather-context-sheet','assistant-sheet','feedback-sheet','bulk-batch-sheet','bulk-edit-sheet'];
  const openModals = modalIds
    .map((id,index)=>({id,index,el:$(id)}))
    .filter(item=>item.el?.classList.contains('open'))
    .sort((a,b)=>{
      const za = parseInt(getComputedStyle(a.el).zIndex,10) || 0;
      const zb = parseInt(getComputedStyle(b.el).zIndex,10) || 0;
      return zb - za || b.index - a.index;
    });
  const top = openModals[0];
  if(top){
    e.preventDefault();
    const id = top.id;
    if (id === 'add-sheet' && typeof cancelAdd === 'function') cancelAdd();
    else if (id === 'overview-sheet') closeSheet('overview-sheet');
    else if (id === 'week-sheet') closeSheet('week-sheet');
    else if (id === 'settings-sheet') closeSettingsSheet();
    else if (id === 'locations-manager-sheet' && typeof closeLocationsManager === 'function') closeLocationsManager();
    else if (id === 'weather-manager-sheet' && typeof closeWeatherManager === 'function') closeWeatherManager();
    else if (id === 'busy-manager-sheet') closeBusyManager();
    else if (id === 'family-sheet') familyBack();
    else if (id === 'about-sheet') closeSheet('about-sheet');
    else if (id === 'privacy-sheet') closeSheet('privacy-sheet');
    else if (id === 'sample-habits-sheet') closeSheet('sample-habits-sheet');
    else if (id === 'home-filter-sheet') closeSheet('home-filter-sheet');
    else if (id === 'calendar-filter-sheet') closeSheet('calendar-filter-sheet');
    else if (id === 'snooze-sheet') closeSnoozeSheet();
    else if (id === 'activity-sheet') { activityIdx = null; closeSheet('activity-sheet'); }
    else if (id === 'day-capacity-sheet') closeSheet('day-capacity-sheet');
    else if (id === 'day-logs-sheet') { if(typeof closeDayLogsSheet === 'function') closeDayLogsSheet({refreshOverview:!dayLogsScoped()}); else { dayLogsKey = null; if(typeof resetDayLogsStep === 'function')resetDayLogsStep(); closeSheet('day-logs-sheet'); } }
    else if (id === 'slipped-sheet') closeSheet('slipped-sheet');
    else if (id === 'free-time-sheet') closeSheet('free-time-sheet');
    else if (id === 'weather-context-sheet') closeSheet('weather-context-sheet');
    else if (id === 'assistant-sheet' && typeof closeAssistantSheet === 'function') closeAssistantSheet();
    else if (id === 'feedback-sheet') closeSheet('feedback-sheet');
    else if (id === 'bulk-batch-sheet') closeSheet('bulk-batch-sheet');
    else if (id === 'bulk-edit-sheet' && typeof closeBulkEditSheet === 'function') closeBulkEditSheet();
    return;
  }
  const pane = getPane();
  if (pane && pane.dataset.activeSheet) {
    e.preventDefault();
    const id = pane.dataset.activeSheet;
    unmountPane();
    if (id === 'detail-sheet' && typeof closeDetail === 'function') closeDetail();
    return;
  }
});
