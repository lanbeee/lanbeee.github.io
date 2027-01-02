// Shared UI primitives. Sheets and settings mount from these so markup is not
// copy-pasted in index.html. Keep generated ids/classes byte-stable for tests.

function uiSettingsHelpButtonHtml(id,title){
  return `<button type="button" class="info-btn settings-info-btn" data-settings-help-target="${id}" aria-label="about ${escapeHtml(title)}" aria-expanded="false" aria-controls="${id}"><i class="ti ti-info-circle" aria-hidden="true"></i></button>`;
}

// Help expands in the sheet's flow so it stays readable on small screens.
function uiSettingsHelpHtml({id,title,body,labelClass = 'settings-sublabel',titleId,labelFor}){
  const tag = labelFor ? 'label' : 'span';
  return `<div class="settings-help"><div class="settings-help-head"><${tag} class="${labelClass}"${titleId ? ` id="${titleId}"` : ''}${labelFor ? ` for="${labelFor}"` : ''}>${escapeHtml(title)}</${tag}>${uiSettingsHelpButtonHtml(id,title)}</div><div class="settings-help-body" id="${id}" hidden>${body}</div></div>`;
}

function uiToggleHtml({key, title, hint, help, extraClass = '', pressed = false}){
  const cls = extraClass ? ` ${extraClass}` : '';
  const toggle = `<button class="setting-toggle setting-switch${cls}" type="button" data-setting-toggle="${key}" aria-pressed="${pressed ? 'true' : 'false'}"><span><b>${title}</b>${hint ? `<small>${hint}</small>` : ''}</span><span class="switch-ui" aria-hidden="true"></span></button>`;
  if(!help)return toggle;
  const id = `setting-${key}-help`;
  return `<div class="settings-toggle-row${cls}">${toggle}${uiSettingsHelpButtonHtml(id,title)}<div class="settings-help-body" id="${id}" hidden>${escapeHtml(help)}</div></div>`;
}

function uiPrioritySegHtml(markDefault){
  const def = Number.isFinite(DEFAULT_PRIORITY) ? DEFAULT_PRIORITY : 2;
  const labels = markDefault ? ['critical','high','normal','flexible','low','someday'] : PRIORITY_LABELS;
  return labels.map((label,i)=>`<button type="button" class="seg-opt${markDefault && i === def ? ' on' : ''}" data-priority="${i}"${markDefault ? ` aria-pressed="${i === def}"` : ''}>${label}</button>`).join('');
}

function uiCalendarLegendHtml(items, extraClass, id){
  const cls = extraClass ? ` ${extraClass}` : '';
  const idAttr = id ? ` id="${id}"` : '';
  return `<div class="calendar-legend${cls}"${idAttr} aria-hidden="true">${items.map(([tone,label])=>`<span><b class="${tone}"></b>${label}</span>`).join('')}</div>`;
}

function uiAboutBlockHtml({id, label, summary, body}){
  return `<section class="about-block about-collapsible calm-block"><button type="button" class="about-collapse-head" data-collapse-target="${id}" aria-expanded="false" aria-controls="${id}"><span class="about-head-text"><span class="about-label">${label}</span><span class="about-summary">${summary}</span></span><i class="ti ti-chevron-down" aria-hidden="true"></i></button><div class="about-collapse-body" id="${id}" hidden>${body.map(p=>`<p>${p}</p>`).join('')}</div></section>`;
}

// Google Sheets-style filter states: centered inverted-pyramid bars normally;
// filled 45-degree funnel with flat-cut stem when the trigger carries .has-active.
function filterGlyphSvg(){
  return '<svg class="filter-glyph" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path class="filter-lines" fill="currentColor" d="M3 6h18v2H3V6zm3.75 5h10.5v2H6.75v-2zm3.75 5h3v2h-3v-2z"/><path class="filter-funnel" fill="currentColor" d="M3 4h18l-7.4 7.4V20h-3.2v-8.6L3 4z"/></svg>';
}

function uiLeaveBtnHtml({id, aria, body}){
  return `<button type="button" class="info-btn leave-btn" data-tip="${id}" aria-label="${aria}"><i class="ti ti-cloud-up" aria-hidden="true"></i></button><div class="info-tooltip leave-tooltip" id="${id}" role="tooltip" hidden>${body}</div>`;
}

function uiFilterSheetHtml({wrapId, extraClass, titleId, title, summaryId, closeId, closeAria, groupsId, resetId, doneId, bulkEdit}){
  const sheetCls = extraClass ? ` ${extraClass}` : '';
  const prefix = wrapId === 'calendar-filter-sheet' ? 'calendar-filter' : 'home-filter';
  // The Home filters sheet carries the bulk-edit entry; the calendar twin does not.
  // Both links share one centered row so bulk edit costs no extra vertical space.
  const bulkBtn = bulkEdit ? `<button type="button" class="filter-settings-link bulk-edit-link" data-open-bulk-edit><i class="ti ti-checks" aria-hidden="true"></i><span>bulk edit</span></button>` : '';
  const quick = prefix === 'home-filter' ? '<div class="quick-filters" id="home-filter-quick" role="group" aria-label="quick filters" hidden><div class="quick-filter-list" id="home-filter-quick-list"></div><button type="button" class="quick-filter-save" id="home-filter-quick-save" hidden></button></div>' : '';
  return `<div class="sheet-wrap home-page" id="${wrapId}"><div class="sheet home-filter-sheet${sheetCls}" role="dialog" aria-modal="true" aria-labelledby="${titleId}"><div class="home-filter-sheet-head">${filterGlyphSvg()}<div><p class="sheet-title" id="${titleId}">${title}</p><p class="about-copy" id="${summaryId}" aria-live="polite"></p></div>
    <select class="filter-jump" id="${prefix}-jump" aria-label="Jump to filter group" hidden></select>
    <button type="button" class="icon-btn home-filter-close" id="${closeId}" aria-label="${closeAria}"><i class="ti ti-x" aria-hidden="true"></i></button></div><div class="home-filter-search"><i class="ti ti-search" aria-hidden="true"></i><input type="search" id="${prefix}-search" placeholder="Search filters, topics, places…" autocomplete="off" spellcheck="false" aria-label="search filters" /><button type="button" class="home-filter-search-clear" id="${prefix}-search-clear" aria-label="clear filter search" hidden><i class="ti ti-x" aria-hidden="true"></i></button></div>${quick}<div class="home-filter-sheet-active" id="${prefix}-active" aria-label="active filters" hidden></div><div class="home-filter-groups" id="${groupsId}"></div><div class="btn-row home-filter-sheet-actions"><button class="btn" type="button" id="${resetId}">Reset</button><button class="btn primary" type="button" id="${doneId}">Show results</button></div><div class="filter-links-row">${bulkBtn}<button type="button" class="filter-settings-link" data-filter-settings><i class="ti ti-settings" aria-hidden="true"></i><span>app settings</span></button></div></div></div>`;
}

// PURE: plain-language word for an offset direction. The button keeps
// data-sign='+/-' (storage + readSignedOffset depend on it); only the visible
// word changes, so the adjustment reads "30 min after".
function timeOffsetSignWord(sign){
  return sign === '-' ? 'before' : 'after';
}

// PURE: which mode a clock|relative click asked for. Clicking a labeled
// option selects that mode; clicking the group (tests, padding) toggles.
function timeModeClickWantsDynamic(e, currentlyDynamic){
  const opt = e && e.target && e.target.closest && e.target.closest('[data-time-mode]');
  if(opt)return opt.dataset.timeMode === 'relative';
  return !currentlyDynamic;
}

// RENDER: clock|relative segmented control that owns one start or end.
function uiTimeModeToggleHtml({which, isDynamic = false, extraAttrs = ''}){
  const clockOn = !isDynamic;
  return `<div class="time-mode-toggle time-mode-seg" role="group" aria-label="how this ${which} time is set"${extraAttrs}><button type="button" class="time-mode-opt${clockOn ? ' on' : ''}" data-time-mode="clock" aria-pressed="${clockOn ? 'true' : 'false'}">clock</button><button type="button" class="time-mode-opt${isDynamic ? ' on' : ''}" data-time-mode="relative" aria-pressed="${isDynamic ? 'true' : 'false'}">relative</button></div>`;
}

// RENDER: keep the clock|relative seg in step with an endpoint's mode.
function syncTimeModeWord(endpoint){
  if(!endpoint)return;
  const dyn = endpoint.classList.contains('is-dynamic');
  endpoint.querySelectorAll('.time-mode-toggle [data-time-mode]').forEach(opt=>{
    const on = (opt.dataset.timeMode === 'relative') === dyn;
    opt.classList.toggle('on', on);
    opt.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
}

function uiTimeDayHtml(prefix, second, {on = false, attrs = '', hidden = false} = {}){
  return `<button type="button" class="${second ? 'time-day-next2' : 'time-day-next'} mini-text-btn"${attrs} aria-pressed="${on ? 'true' : 'false'}" title="Use this event on the following day" aria-label="${prefix} use next day's event"${hidden ? ' hidden' : ''}>next day's event</button>`;
}

function uiTimeExprHtml(prefix, second, {options = '', offset = 0, fixedValue = '', isFixed = false, dayOn = false, attr = ()=>''} = {}){
  const anchorCls = second ? 'time-anchor2' : 'time-anchor';
  const habitWrap = second ? 'time-habit-wrap2' : 'time-habit-wrap';
  const habitCls = second ? 'time-habit2' : 'time-habit';
  const offsetCls = second ? 'time-offset2' : 'time-offset';
  const habitAria = second ? `${prefix} second habit` : `${prefix} anchor habit`;
  const offsetAria = second ? `${prefix} second offset minutes` : `${prefix} offset minutes`;
  const anchorAria = second ? `${prefix} second anchor` : `${prefix} anchor`;
  const clock = second ? `<input type="time" class="time-input time-fixed2" step="300"${attr('fixed2')} value="${fixedValue}"${isFixed ? '' : ' hidden'} aria-label="${prefix} clock time" />` : '';
  const hide = isFixed ? ' hidden' : '';
  return `<label class="time-event-label">${second ? 'compare with' : 'based on'}<select class="${anchorCls} mini-select"${attr(second ? 'anchor2' : 'anchor')} aria-label="${anchorAria}">${options}</select></label>${clock}<span class="${habitWrap}" hidden><select class="${habitCls} mini-select" aria-label="${habitAria}"></select></span><span class="time-adjust-label"${hide}>adjust by</span><input type="number" class="${offsetCls} mini-time-input"${attr(second ? 'offset2' : 'offset')} inputmode="numeric" min="0" max="720" placeholder="0" value="${Math.abs(offset) || ''}" aria-label="${offsetAria}"${hide} /><button type="button" class="time-offset-sign-btn" data-sign="${offset < 0 ? '-' : '+'}" aria-label="${offset < 0 ? 'minutes before' : 'minutes after'}" title="Switch between before and after"${hide}>${timeOffsetSignWord(offset < 0 ? '-' : '+')}</button><span class="time-offset-unit"${hide}>min</span>${second ? uiTimeDayHtml(prefix,true,{on:dayOn,attrs:attr('day2'),hidden:isFixed}) : ''}`;
}

function uiTimeCombineOptions(combine = ''){
  return [['','use this time only'],['later','use the later time'],['earlier','use the earlier time']]
    .map(([value,label])=>`<option value="${value}"${value === combine ? ' selected' : ''}>${label}</option>`).join('');
}

function timeResolvedDayLabel(minutes){
  return minutes >= 1440 ? 'tomorrow: ' : minutes < 0 ? 'yesterday: ' : 'today: ';
}

// The same progressive editor serves item hours, preferences, place options,
// and busy times. Disclosure state is UI only; collapsed rules still apply.
// The rule preview leads with the resolved clock; the composed rule text only
// appears when it adds information beyond the visible controls, and the whole
// pill collapses when there is nothing to show.
function uiTimeDynamicHtml(prefix, {expr = uiTimeExprHtml(prefix,false), expr2 = uiTimeExprHtml(prefix,true), day = uiTimeDayHtml(prefix,false), combine = '', combineAttrs = '', resolved = '', resolvedDay = '', needsCity = false, open = false} = {}){
  return `<div class="time-expr">${expr}</div><div class="time-rule-preview" aria-live="polite" hidden><span class="time-resolved" data-day-label="${resolvedDay}">${resolved}</span><span class="time-rule-summary"></span><button type="button" class="mini-text-btn time-set-city"${needsCity ? '' : ' hidden'}>set home city</button></div><details class="time-advanced"${open ? ' open' : ''}><summary>More options</summary><div class="time-advanced-body">${day}<label class="time-compare-label">compare two times<select class="time-combine mini-select"${combineAttrs} aria-label="${prefix} combine">${uiTimeCombineOptions(combine)}</select></label><div class="time-expr time-expr2"${combine ? '' : ' hidden'}>${expr2}</div></div></details>`;
}

// RENDER: collapse the rule-preview pill when nothing in it is showing —
// no resolved clock, no composed rule, no city prompt.
function syncTimeRulePreviewVisibility(endpoint){
  const preview = endpoint?.querySelector('.time-rule-preview');
  if(!preview)return;
  const hasText = sel=>{
    const node = preview.querySelector(sel);
    return Boolean(node && node.textContent.trim());
  };
  const city = preview.querySelector('.time-set-city');
  preview.hidden = !hasText('.time-resolved') && !hasText('.time-rule-summary')
    && !(city && !city.hidden);
}

// RENDER: fold today's resolved clock into the selected anchor option so the
// dropdown itself carries the time ("Afternoon · 2:16 pm") instead of a
// separate preview line. Tagged options are restored to their clean label on
// the next sync, so renames and re-population never stack suffixes.
function syncAnchorOptionTimeLabel(select,minutes,dayLabel = ''){
  if(!select)return;
  select.querySelectorAll('option[data-time-tag]').forEach(opt=>{
    opt.textContent = opt.textContent.replace(/\s·\s.*$/,'');
    opt.removeAttribute('data-time-tag');
  });
  const opt = minutes == null ? null : select.selectedOptions[0];
  if(!opt || !opt.value || opt.value === 'fixed')return;
  const time = formatTimeShort(((minutes % 1440) + 1440) % 1440);
  const day = dayLabel === 'tomorrow: ' ? 'tomorrow ' : dayLabel === 'yesterday: ' ? 'yesterday ' : '';
  opt.textContent = `${opt.textContent} · ${day}${time}`;
  opt.setAttribute('data-time-tag','1');
}

// RENDER: translate the current controls into a readable rule, independent of
// today's clock preview (which may need a city before it can resolve). A plain
// anchor needs no echo — the dropdown names the event and the adjust row
// states any offset — so the summary only fills in when something is hidden
// or composed: a next-day shift, a compare-two-times rule, a habit completion.
function syncTimeRuleSummary(endpoint){
  const node = endpoint?.querySelector('.time-rule-summary');
  if(!node)return;
  const expression = second=>{
    const select = endpoint.querySelector(second ? '.time-anchor2' : '.time-anchor');
    if(!select?.value)return 'choose an event';
    if(select.value === 'fixed'){
      const min = timeInputToMinutes(endpoint.querySelector('.time-fixed2')?.value);
      return min == null ? 'choose a clock time' : formatTimeShort(min);
    }
    let event = (select.selectedOptions[0]?.textContent || '').replace(/\s·\s.*$/,'');
    if(select.value === 'habit'){
      const habit = endpoint.querySelector(second ? '.time-habit2' : '.time-habit');
      event = habit?.value ? `${habit.selectedOptions[0].textContent} completion` : 'habit completion';
    }
    const next = endpoint.querySelector(second ? '.time-day-next2' : '.time-day-next')?.getAttribute('aria-pressed') === 'true';
    if(next && select.value !== 'habit')event = `next day's ${event}`;
    const input = endpoint.querySelector(second ? '.time-offset2' : '.time-offset');
    const offset = normalizePrayerOffset(readSignedOffset(input));
    return offset ? `${Math.abs(offset)} min ${offset < 0 ? 'before' : 'after'} ${event}` : event;
  };
  const combine = endpoint.querySelector('.time-combine')?.value;
  if(combine){
    // A full sentence: a new user should be able to read the whole rule
    // without decoding a formula.
    node.textContent = `uses the ${combine} of: ${expression(false)} and ${expression(true)}`;
  }else{
    const select = endpoint.querySelector('.time-anchor');
    const anchor = select ? select.value : '';
    const nextDay = endpoint.querySelector('.time-day-next')?.getAttribute('aria-pressed') === 'true';
    node.textContent = anchor === 'habit' || nextDay ? expression(false) : '';
  }
  syncTimeRulePreviewVisibility(endpoint);
}

function uiTimeEndpointHtml({field, inputId, prefix, endpointLabel, fixedClass = ''}){
  const which = /start$/i.test(field) ? 'start' : 'end';
  const fixedCls = fixedClass ? ` ${fixedClass}` : '';
  return `<div class="time-endpoint" data-field="${field}" data-endpoint-label="${endpointLabel}"><input type="time" class="time-input time-fixed${fixedCls}" id="${inputId}" step="300" aria-label="${prefix} time" /><div class="time-dynamic" hidden>${uiTimeDynamicHtml(prefix)}</div>${uiTimeModeToggleHtml({which})}</div>`;
}

function uiTimePairHtml(kind){
  const allowed = kind === 'allowed';
  const startField = allowed ? 'allowedTimeStart' : 'preferredTimeStart';
  const endField = allowed ? 'allowedTimeEnd' : 'preferredTimeEnd';
  const startId = allowed ? 'detail-time-start' : 'detail-preferred-time-start';
  const endId = allowed ? 'detail-time-end' : 'detail-preferred-time-end';
  const startPrefix = allowed ? 'allowed start' : 'preferred start';
  const endPrefix = allowed ? 'allowed end' : 'preferred end';
  return uiTimeEndpointHtml({field:startField,inputId:startId,prefix:startPrefix,endpointLabel:'from'})
    + '<span class="time-sep">—</span>'
    + uiTimeEndpointHtml({field:endField,inputId:endId,prefix:endPrefix,endpointLabel:'until'});
}

const UI_SETTING_TOGGLES = {
  display:[
    {key:'minimalMode', title:'minimal mode', hint:'Show just the essentials.', help:'Keep the name, frequency or deadline, duration, allowed days and hours. Turn off for all options. Saved settings still apply; the planner works the same way.'},
    {key:'showTodayStats', title:'today’s progress', hint:'Keep what’s done and left at the top of Home.'}
  ],
  reminders:[
    {key:'reminders', title:'remind me about commitments', hint:'Dated tasks and fixed appointments.'},
    {key:'pushDetailed', title:'include details in notifications', hint:'Item names, topics, and places in system alerts.', extraClass:'settings-full-only'}
  ],
  weather:[
    {key:'showWeatherTemperatureRanges', title:'day temperature ranges', hint:'Feels-like low and high on Home and Calendar.', extraClass:'settings-full-only'},
    {key:'showWeatherOnBusyTimes', title:'weather on busy times', extraClass:'settings-full-only'},
    {key:'showWeatherOnTravel', title:'weather on travel', extraClass:'settings-full-only'}
  ],
  cardDetails:[
    {key:'showPinnedOnCards', title:'show pinned', extraClass:'settings-full-only'},
    {key:'showTaskDateOnCards', title:'show task dates', extraClass:'settings-full-only'},
    {key:'showPlansOnCards', title:'show next planned time', extraClass:'settings-full-only'},
    {key:'showDayScheduleOnCards', title:'show scheduled days', extraClass:'settings-full-only'},
    {key:'showTimeWindowOnCards', title:'show allowed hours', extraClass:'settings-full-only'},
    {key:'showSnoozedUntilOnCards', title:'show snooze label', hint:'Show when hidden items return.', extraClass:'settings-full-only'},
    {key:'showDurationOnCards', title:'show duration', extraClass:'settings-full-only'},
    {key:'showRepetitionOnCards', title:'show how often', extraClass:'settings-full-only'},
    {key:'showFlexibilityOnCards', title:'show scheduling windows', hint:'Show how many days early or late it may be planned.', extraClass:'settings-full-only'},
    {key:'showTopicsOnCards', title:'show topics', extraClass:'settings-full-only'},
    {key:'showLocationOnCards', title:'show place', extraClass:'settings-full-only'},
    {key:'showRemindersOnCards', title:'show reminder mark', hint:'A bell for phone reminders; tap it to turn them off.', extraClass:'settings-full-only', nativeOnly:true},
    {key:'showStatusOnCards', title:'show progress', extraClass:'settings-full-only'},
    {key:'showEarlyOnCards', title:'show early', hint:'Show early when it helps a packed day.', extraClass:'settings-full-only'},
    {key:'showCueOnCards', title:'show status line', hint:'Show the one-line status like due today or on track.', pressed:true},
    {key:'showOrderPillsOnCards', title:'show agenda order marks', hint:'Show before / after, doing-now, and linked marks.', extraClass:'settings-full-only'}
  ],
  cards:[
    {key:'showSnoozed', title:'show hidden habits', hint:'Faded on home.'}
  ],
  cardsAfterTime:[
    {key:'showTrailOnCards', title:'show activity dots', help:'Filled dots are logged days; hollow dots are plans. The rightmost dot is today. The left bar summarizes the previous week.', extraClass:'settings-full-only'}
  ],
  appearanceCards:[
    {key:'minimalShowAgendaTimeOnCards', title:'show the time'},
    {key:'minimalShowCueOnCards', title:'show status line', hint:'Due today, on track, and the like.', pressed:true},
    {key:'minimalShowTrailOnCards', title:'show activity dots', help:'Filled dots are logged days; hollow dots are plans. The rightmost dot is today. The left bar summarizes the previous week.'}
  ],
  defaults:[
    {key:'defaultBreakable', title:'allow splitting', hint:'New habits can be split across sessions.'}
  ],
  appearance:[
    {key:'soundEffects', title:'gentle sounds', hint:'Soft chimes when you log, plan or talk to Tings.', extraClass:'settings-full-only'},
    {key:'compactMode', title:'compact mode', hint:'Tighter list so more items fit.', extraClass:'settings-full-only'}
  ],
  prayer:[
    {key:'prayerIslamicNames', title:'use Islamic prayer names', hint:'Show prayer names and calculation settings.'}
  ]
};

// PURE: where this phone keeps app permissions, for permission messages.
function phoneSettingsName(){
  return window.TingsNative?.platform === 'ios' ? 'the Settings app' : 'Android settings';
}

// The website and the phone app store the list in different places, and the
// privacy page must describe the copy the reader is actually using.
const UI_NATIVE_APP = typeof window !== 'undefined' && Boolean(window.TingsNative?.isNative);
const UI_NATIVE_IOS = UI_NATIVE_APP && window.TingsNative.platform === 'ios';

const UI_PRIVACY_BLOCKS = [
  {id:'privacy-here-body', label:'On this device', summary:UI_NATIVE_APP ? 'Habits, logs, places, and settings live on this phone. There is no Tings account.' : 'Habits, logs, places, and settings live in this browser. There is no Tings account.', body:[
    UI_NATIVE_APP ? 'Your list is saved in the app’s own storage on this phone — not in a Tings inbox.' : 'Tings is a set of files in your browser. Your list is saved in this browser’s own storage (localStorage) on this phone or computer — not in a Tings inbox.',
    UI_NATIVE_APP ? 'The people who make Tings cannot see your habits, notes, addresses, or logs. Deleting the app removes the list unless you exported a backup (Settings → backup). Your phone’s own device backup may include app data.' : 'The person who put this site online cannot see your habits, notes, addresses, or logs. Clearing this site’s data, switching browsers, or getting a new phone wipes the list unless you exported a backup (Settings → backup).',
    'Live GPS is used on this phone to match a saved place. Filling city the first time sends a coarse location to Photon or Nominatim. Driving estimates send coordinates to OSRM, an open routing service — saved-place pins, and the live GPS origin when estimating a drive from here.',
    'In the phone app, optional closed-app refresh can save the latest location fix on this phone so reminders can follow you to a saved place even when the app is closed. That fix is never used after ten minutes. A driving estimate can send that origin to OSRM, same as when the app is open. Closed refresh also works from your last saved place without background location.',
    'The phone app can also read events from the calendars already on this phone — only if you allow calendar access, to plan around busy times. Events leave this phone only if you turn on sharing, and always encrypted. A second device gets them with the rest of your Tings. A shared calendar shows the others only that you are busy, unless you choose to show a calendar or an event by name. Links, notes and places of events stay out of it.',
    ...(UI_NATIVE_IOS ? ['Widgets, the Live Activity and the Apple Watch app show a short agenda sent straight from this iPhone. Item names and times can appear on the Lock Screen. If you ask Siri about Tings, Apple handles your spoken request; Tings answers it on this iPhone.'] : [])
  ]},
  {id:'privacy-why-body', label:UI_NATIVE_APP ? 'Why it can stay private' : 'Why a website can still be private', summary:UI_NATIVE_APP ? 'Tings is open source. Planning runs on this phone.' : 'Tings is open source. The hosted files are the app; planning runs here.', body:[
    `${UI_NATIVE_APP ? 'The app on this phone is the whole program.' : 'The site you open is the program.'} There is no Tings account and no hidden backend for your list. Anyone can read how it works.`,
    'A few features below contact an outside service, each for a stated job. Nothing else is uploaded.'
  ]},
  {id:'privacy-display-body', label:'Two devices and shared calendar', summary:'Off until you link a device. Everything is encrypted on your devices and passed along by Cloudflare.', body:[
    '<b>Use on two devices</b> keeps an encrypted copy of your whole Tings on the relay so your second device can match it. A <b>shared calendar</b> sends only its own items: name, day, time, who it concerns, and what is done. Your own plans go to the others only if you turn that on, and then as names and times. While either is on, the phone app can also use the relay when it is closed, for example to pass on something you ticked.',
    'The keys are made on your devices and handed over when you scan the code. They are never on the relay. Cloudflare can see that encrypted records exist, their size, and when they changed. It cannot read names, notes, places or ticks. If you show weather on a shared display, that screen sends its rough location to Open-Meteo.',
    'Unlink a device or remove a screen any time in Settings. It then gets nothing new, but keeps what it already had until it is cleared. When the last phone leaves a shared calendar, its records are deleted from the relay. A two-device copy is deleted within 30 days of turning it off. Do this before you delete the app: otherwise the encrypted copy stays on the relay for up to a year after a device last used it.'
  ]},
  {id:'privacy-share-body', label:'Share item', summary:'Opt-in. Encrypted on this phone; the key rides in the invitation link.', body:[
    'Share item uses the same Cloudflare relay. The item is encrypted on this phone before it leaves. The key lives in the link itself, not on the server.',
    'Their progress stays separate from yours. Revoke from the item when you are done.'
  ]},
  {id:'privacy-maps-body', label:'Maps and places', summary:'Lookups use open mapping services, and only for that lookup.', body:[
    '<b>Address or city search</b> sends the text you type to Photon (Komoot) and Nominatim (OpenStreetMap). The usual search also sends your saved home city so nearby places rank first. If you move the map, that search sends a coarse point (about 1 km) for the area you moved to instead. Choosing This map sends the area on screen for that search. Choosing Anywhere sends only the text. If no home city is saved yet, a coarse location (about 1 km) may be sent instead. Saved places and your habit list stay on this phone.',
    '<b>First city fill from GPS</b> sends a coarse location (about 1 km), not the live pin, to Photon or Nominatim. Presence matching stays on this phone.',
    '<b>Travel estimates</b> send coordinates to OSRM, an open routing service, for that route: two saved-place pins, or the live GPS origin plus a saved-place pin when estimating a drive from here. You can type minutes yourself instead.',
    '<b>Map picture</b> loads Esri or OpenStreetMap street tiles, or Esri World Imagery satellite tiles for the area on screen.',
    'These are open mapping services. They receive the search or pin needed for that job — not your habit list, and not an ongoing location history. That is a narrower request than embedding Google Maps or Apple Maps.'
  ]},
  {id:'privacy-weather-body', label:'Weather guidance', summary:'Forecast displays or guidance send home-city coordinates to Open-Meteo, plus only far saved-place pins needed on your plan.', body:[
    'In regular mode, travel weather is on by default; the other period displays are optional. When a forecast display is on or you create a weather profile, Tings sends your saved home-city coordinates to Open-Meteo. A planned item, busy time, or travel leg far from home sends that saved-place pin instead. Places near home reuse the home-city forecast. It does not send item names, schedules, logs, or live GPS.',
    'The seven-day forecast is cached for six hours. A shorter 15-minute forecast refreshes only while Tings is visible, a weather-linked planned item is active or starts within 90 minutes, and the cached day is not already decisive (for example 0% rain and snow remaining). Air-quality rules use CAMS ENSEMBLE data through Open-Meteo.',
    'Forecasts are guidance and may be wrong. Missing data never blocks planning.'
  ]},
  {id:'privacy-assistant-body', label:'Assistant', summary:'Runs on this device after a download you start. There is no Tings cloud model.', body:[
    'The assistant is available by default, but it does nothing until you tap download. That fetches a 36.3 MB model from Hugging Face, which sees a normal file download, not your list. After that your requests are read on this device and are not sent anywhere.',
    'In Settings you can choose your own Ollama or LM Studio server instead, on this computer or a laptop on your Wi-Fi or Tailscale. Tings then sends that server what you type and a short catalog: item names and times, place labels, and weather profile names. It does not send notes, logs, addresses, or coordinates.',
    'In Ask Tings, nothing is saved until you confirm. The voice panel saves a clear request right away, and Undo takes it back.',
    `Listening starts only when you tap the microphone. It uses ${UI_NATIVE_APP ? 'your phone’s' : 'this browser’s'} speech recognition, so ${UI_NATIVE_IOS ? 'Apple' : UI_NATIVE_APP ? 'your phone’s speech service' : 'the browser’s maker'} may process the audio. Tings does not keep it.`,
    `A debug switch in Settings (and on the chat) prints parse, tool calls, thinking, and context use in the thread and ${UI_NATIVE_APP ? 'the app’s debug log' : 'this browser’s console'}. That stays on this device.`,
    'Turn it off anytime in Settings. The rest of Tings does not need it.'
  ]},
  {id:'privacy-others-body', label:'Other services', summary:'App Store names for links you paste. Icons, maps and PDF code ship with Tings.', body:[
    'The code that draws icons and maps and reads PDFs is part of Tings and is not loaded from another site. The PDF you pick is read here and is not uploaded.',
    'Naming a pasted App Store link asks Apple’s public listing for that app’s name. It receives only the numeric id already inside the link, and only when you paste one. Offline, you simply type the name yourself.',
    'Relative times such as sunrise and sunset are calculated on this device from your city. Calendar PDF import and backup files stay here unless you share the file yourself.'
  ]},
  {id:'privacy-feedback-body', label:'Send feedback', summary:'Optional. Filled in here, then sent to a Google Form. Answers go to Google, not into Tings.', body:[
    'Send feedback opens a form in Tings. It fills in how long this device has used Tings, which kinds of planning are already in use, and, when you send from Ask Tings, that chat and its trace in full. A note and an email are optional. You can send without typing. Item names, notes, addresses, and logs stay here unless they were part of what you typed to Ask Tings.',
    'Google receives the answers when you send, including the filled-in ones. Tings does not keep a copy and does not receive the form back. You can close the form without sending it.',
    'About keeps the cloud-up mark beside that button.'
  ]}
];

const UI_LEAVE_HINTS = {
  agenda:{
    aria:'this sends an encrypted copy off this device',
    body:'Your Tings is encrypted on this device, then kept on a Cloudflare relay so your other device can match it. Cloudflare cannot read it. Full story: About → privacy.'
  },
  family:{
    aria:'this sends encrypted calendar items off this device',
    body:'Shared calendar items are encrypted on this device, then kept on a Cloudflare relay for the phones and screens on it. Cloudflare cannot read them. Full story: About → privacy.'
  },
  share:{
    aria:'this sends an encrypted item off this device',
    body:'Sharing encrypts this item on this phone, then stores that encrypted copy on a Cloudflare relay. The key is in the invitation link, not on the server. Full story: About → privacy.'
  },
  geocode:{
    aria:'this sends a search off this device',
    body:'Address search uses Photon and OpenStreetMap Nominatim. Search and suggestions send the text you type and normally use your saved home city. Moving the map sends a coarse point for that area instead. This map sends the area on screen. Anywhere sends only the text. Your habit list stays here. Full story: About → privacy.'
  },
  travel:{
    aria:'this sends place coordinates off this device',
    body:'Travel estimates use OSRM, an open routing service. It receives the two pins for this estimate — saved places, or live GPS plus a saved place when driving from here. You can type minutes yourself instead. Full story: About → privacy.'
  },
  map:{
    aria:'this loads map tiles from the web',
    body:'Street tiles come from Esri or OpenStreetMap. Satellite tiles come from Esri World Imagery. The request is the area on screen, not your habits or a location history. Full story: About → privacy.'
  },
  weather:{
    aria:'this sends forecast coordinates off this device',
    body:'Forecast displays and weather guidance send your saved home-city coordinates to Open-Meteo, plus only far-away saved-place pins needed on the plan. Live GPS, item names, and logs stay here. Full story: About → privacy.'
  },
  feedback:{
    aria:'this sends feedback to a Google Form',
    body:'Send feedback opens a form filled in from this device, including the full Ask Tings chat when you send from there. A note is optional. Sending posts it to a Google Form. Item names, notes, addresses, and logs stay here unless you typed them to Ask Tings. Full story: About → privacy.'
  }
};

function mountUiKit(){
  document.querySelectorAll('[data-settings-help-title]').forEach(host=>{
    host.outerHTML = uiSettingsHelpHtml({id:host.dataset.settingsHelpId,title:host.dataset.settingsHelpTitle,body:host.innerHTML,labelClass:host.dataset.settingsHelpLabel || 'settings-sublabel',titleId:host.dataset.settingsHelpLabelId,labelFor:host.dataset.settingsHelpFor});
  });
  document.querySelectorAll('[data-ui-toggles]').forEach(host=>{
    const native = Boolean(globalThis.TingsNative?.isNative);
    const rows = (UI_SETTING_TOGGLES[host.dataset.uiToggles] || []).filter(row=>!row.nativeOnly || native);
    host.innerHTML = rows.map(uiToggleHtml).join('');
  });
  document.querySelectorAll('[data-ui-priority]').forEach(host=>{
    host.innerHTML = uiPrioritySegHtml(host.dataset.uiPriority === 'add');
  });
  const privacy = document.querySelector('[data-ui-privacy-stack]');
  if(privacy){
    // The launch build compiles sharing out, so its privacy stack skips the
    // two blocks that describe the relay; absent or older shims keep all blocks.
    const sharingOff = globalThis.TingsNative?.sharingEnabled === false;
    privacy.innerHTML = UI_PRIVACY_BLOCKS
      .filter(block=>!(block.id === 'privacy-display-body' && sharingOff)
        && !(block.id === 'privacy-share-body' && (sharingOff || globalThis.TingsNative?.itemSharingEnabled === false)))
      .map(uiAboutBlockHtml).join('');
  }
  const policyLink = document.getElementById('privacy-policy-url');
  if(policyLink && typeof PRIVACY_POLICY_URL === 'string'){
    policyLink.href = PRIVACY_POLICY_URL;
    policyLink.hidden = !PRIVACY_POLICY_URL || PRIVACY_POLICY_URL.includes('YOUR_');
  }
  const disclosure = document.getElementById('background-location-disclosure-copy');
  if(disclosure && typeof BACKGROUND_LOCATION_DISCLOSURE === 'string')disclosure.textContent = BACKGROUND_LOCATION_DISCLOSURE;
  document.querySelectorAll('[data-ui-leave]').forEach((host,i)=>{
    const hint = UI_LEAVE_HINTS[host.dataset.uiLeave];
    if(!hint)return;
    host.innerHTML = uiLeaveBtnHtml({id:`leave-${host.dataset.uiLeave}-${i}-help`, aria:hint.aria, body:hint.body});
  });
  const allowed = $('detail-allowed-time-row');
  if(allowed && !allowed.querySelector('.time-endpoint'))allowed.innerHTML = uiTimePairHtml('allowed');
  const preferred = $('detail-preferred-time-row');
  if(preferred && !preferred.querySelector('.time-endpoint'))preferred.innerHTML = uiTimePairHtml('preferred');
  const detailLegend = document.querySelector('[data-ui-legend="detail"]');
  if(detailLegend)detailLegend.outerHTML = uiCalendarLegendHtml([['hit','done'],['warn','almost'],['miss','behind'],['plan','planned'],['agenda','on agenda']]);
  const overviewLegend = document.querySelector('[data-ui-legend="overview"]');
  if(overviewLegend)overviewLegend.outerHTML = uiCalendarLegendHtml([['hit','done'],['plan','planned'],['agenda','on agenda']],'overview-legend-compact','overview-legend');
  const filterHost = document.querySelector('[data-ui-filter-sheets]');
  if(filterHost){
    filterHost.outerHTML = uiFilterSheetHtml({
      wrapId:'home-filter-sheet', titleId:'home-filter-title', title:'Filters',
      summaryId:'home-filter-summary', closeId:'home-filter-close', closeAria:'close filters',
      groupsId:'home-filter-groups', resetId:'home-filter-reset', doneId:'home-filter-done',
      bulkEdit:true
    }) + uiFilterSheetHtml({
      wrapId:'calendar-filter-sheet', extraClass:'calendar-filter-sheet',
      titleId:'calendar-filter-title', title:'Calendar filters',
      summaryId:'calendar-filter-summary', closeId:'calendar-filter-close', closeAria:'close calendar filters',
      groupsId:'calendar-filter-groups', resetId:'calendar-filter-reset', doneId:'calendar-filter-done'
    });
  }
}

mountUiKit();

// Numeric fields clear for editing without selecting text, keeping the prior
// value dimmed in placeholder so the user still sees what they are replacing.
// An untouched edit restores its previous value before blur validation runs.
(()=>{
  const previous = new WeakMap();
  const savedPlaceholder = new WeakMap();
  const numeric = target => target instanceof HTMLInputElement
    && !target.disabled && !target.readOnly
    && target.autocomplete !== 'one-time-code'
    && (target.type === 'number' || ['numeric','decimal'].includes(target.inputMode));
  const restorePlaceholder = field => {
    if(!savedPlaceholder.has(field))return;
    const orig = savedPlaceholder.get(field);
    savedPlaceholder.delete(field);
    if(orig === null)field.removeAttribute('placeholder');
    else field.setAttribute('placeholder',orig);
  };
  const clear = field => {
    if(!numeric(field) || field.value === '')return;
    const current = field.value;
    previous.set(field,current);
    if(!savedPlaceholder.has(field)){
      savedPlaceholder.set(field,field.hasAttribute('placeholder') ? field.getAttribute('placeholder') : null);
    }
    field.setAttribute('placeholder',current);
    field.value = '';
  };
  document.addEventListener('focusin',event=>clear(event.target));
  document.addEventListener('click',event=>clear(event.target));
  document.addEventListener('input',event=>{
    previous.delete(event.target);
    restorePlaceholder(event.target);
  },true);
  document.addEventListener('blur',event=>{
    const field = event.target;
    if(previous.has(field)){
      if(field.value === '')field.value = previous.get(field);
      previous.delete(field);
    }
    restorePlaceholder(field);
  },true);
})();
