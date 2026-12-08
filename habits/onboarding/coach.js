// State-aware onboarding for the real Tings UI. Every step gates taps: locked
// steps require the highlighted control (outside taps warn), guided steps block
// outside taps silently while Next/Back/skip advance the tour.
(function(){
  'use strict';

  const KEYS = {
    essentials:'tings_coach_essentials_v2',
    advanced:'tings_coach_advanced_v3',
    install:'tings_coach_install_v2'
  };
  // The advanced coach is a chapter menu, not one long march: each chapter is a
  // short standalone tour of one surface, taken in any order. Completion is
  // remembered per chapter so the menu can show what is left.
  const ADVANCED_CHAPTERS = [
    {id:'home',icon:'ti ti-home',title:'Home & today',summary:'Read cards, use gestures, act now, catch misses, and fill open time.',stages:['aFullMode','aHome','aActions','aMissed','aMissedList','aOpenTime','aOpenStrip']},
    {id:'schedule',icon:'ti ti-calendar-clock',title:'Schedule a Ting',summary:'General time and place, specific alternatives, preferences, links, and task dates.',stages:['aFullMode','aDetailRead','aSchedule','aSchedulePreferences','aGeneralSchedule','aScheduleOrder','aTimesPlaces','aOptionRow','aTaskRules']},
    {id:'progress',icon:'ti ti-chart-dots-3',title:'Progress & item tools',summary:'History, plans, effort, timers, values, kinds, links, sharing, and snooze.',stages:['aFullMode','aProgressHistory','aHistoryPlans','aEffort','aEffortTools','aIdentity','aLifecycle']},
    {id:'plan',icon:'ti ti-calendar',title:'Calendar & planning',summary:'Search, filters, calendar signals, day plans, catch-up logs, and plan-by.',stages:['aSearch','aSearchTools','aCalendar','aOverview','aOverviewDay','aOverviewTools']},
    {id:'places',icon:'ti ti-map-pin',title:'Places & weather',summary:'Places, presence, travel, busy time, weather profiles, and relative times.',stages:['aLocations','aBusy','aWeather','aWeatherRule','aWeatherAttach','aPrayer']},
    {id:'tuning',icon:'ti ti-adjustments-horizontal',title:'Make Tings yours',summary:'Home layout, card details, defaults, appearance, reminders, and packing.',stages:['aFullMode','aSettingsDisplay','aCards','aDefaults','aAppearance','aReminders','aOptimizer','aOptimizerToggle']},
    {id:'data',icon:'ti ti-database',title:'Data & sharing',summary:'Backups, calendar import, shared displays, privacy, cleanup, and reset.',stages:['aBackup','aCalendarImport','aShare','aCleanup']}
  ];
  const SETTINGS_STAGES = new Set([
    'aFullMode','aLocations','aBusy','aWeather','aWeatherRule','aPrayer','aSettingsDisplay','aCards','aDefaults','aAppearance','aReminders','aOptimizer','aOptimizerToggle',
    'aBackup','aCalendarImport','aShare','aCleanup','eMinimal'
  ]);
  const DETAIL_STAGES = new Set([
    'eDetailSummary','aDetailRead','aSchedule','aSchedulePreferences','aGeneralSchedule','aScheduleOrder','aTimesPlaces','aOptionRow','aTaskRules',
    'aProgressHistory','aHistoryPlans','aEffort','aEffortTools','aIdentity','aLifecycle','aWeatherAttach'
  ]);
  const ADD_STAGES = new Set(['eName','eKind','eRhythm','eConditions','eTask','eEvent','eSave']);
  const OVERVIEW_STAGES = new Set(['eOverview','aOverview','aOverviewDay','aOverviewTools']);
  // Sheets each stage group may keep open. Anything else that appears is closed
  // by reconcile(): the coach decides what page is on screen, wander included.
  const PICKER_SHEETS = ['location-picker-sheet','locations-manager-sheet','weather-manager-sheet','busy-manager-sheet','presence-picker-sheet','travel-edit-sheet','block-edit-sheet','location-permission-sheet','background-location-disclosure-sheet'];
  const SHEET_ALLOWANCES = new Map([
    [new Set(['eConditions']),['add-sheet','settings-sheet',...PICKER_SHEETS]],
    [ADD_STAGES,['add-sheet',...PICKER_SHEETS]],
    // Gate stages wait for the user to open their destination sheet themselves.
    [new Set(['eAdd']),['add-sheet',...PICKER_SHEETS]],
    [new Set(['eLog']),['value-log-sheet']],
    [DETAIL_STAGES,['detail-sheet','order-link-sheet','doing-now-sheet','snooze-sheet','activity-sheet','value-log-sheet','day-logs-sheet',...PICKER_SHEETS]],
    [SETTINGS_STAGES,['settings-sheet',...PICKER_SHEETS]],
    [new Set(['eOverview']),['overview-sheet','week-sheet','day-logs-sheet','activity-sheet','calendar-filter-sheet','value-log-sheet','free-time-sheet','slipped-sheet','day-capacity-sheet']],
    [new Set(['aOverview','aOverviewDay','aOverviewTools']),['overview-sheet','day-logs-sheet','activity-sheet','calendar-filter-sheet','value-log-sheet','free-time-sheet','slipped-sheet','day-capacity-sheet']],
    [new Set(['eCalendar']),['overview-sheet','week-sheet']],
    [new Set(['aCalendar']),['overview-sheet']],
    // Day-header pill steps: tapping the highlighted pill really opens its
    // sheet (missed list / open-time strip), so each stage allows exactly
    // that — both the spotlight stage and the sheet-open stage that follows.
    [new Set(['aMissed','aMissedList']),['slipped-sheet']],
    [new Set(['aOpenTime','aOpenStrip']),['free-time-sheet']],
    [new Set(['eAbout']),['settings-sheet']],
  ]);
  function allowedSheets(){
    for(const [stages,allowed] of SHEET_ALLOWANCES){if(stages.has(stage))return allowed;}
    return [];
  }
  const $ = id=>document.getElementById(id);
  let active = false;
  let mode = 'essentials';
  let stage = '';
  let interactive = false;
  let root = null;
  let bubble = null;
  let spotlight = null;
  let guards = [];
  let observer = null;
  let positionFrame = 0;
  let blockedTimer = 0;
  let initialHids = new Set();
  let trackedHid = '';
  let overviewActivated = false;
  let skipArmTimer = 0;
  let exitPrompt = false;
  let installDismissed = false;
  let chromeOverlay = false;
  let restViewportHeight = 0;
  let restViewportWidth = 0;
  // The chapter currently being taken. Derived-from-stage lookup is ambiguous
  // for the full-mode detour shared by several chapters, so the menu records
  // the choice here.
  let activeChapter = '';
  // Pin state when aLifecycle entered: the tap must change it, so a Ting that
  // was already pinned before the tour does not complete the chapter silently.
  let lifecyclePinStart = false;
  // Demo state: snapshot keys restored after the advanced coach finishes.
  let advancedDemoSnapshot = null;
  // Id of demo habit used for the schedule and progress chapters.
  const DEMO_HID = '__coach_demo__';
  const DEMO_MISSED_HID = '__coach_demo_missed__';
  // Optimizer value before the aOptimizerToggle step, so we can require it to change.
  let optimizerValueAtOptimizerStep = null;
  // Baselines captured on entering locked steps so reconcile() can advance from
  // real state changes even when touch ghost-click guards swallow synthetic clicks.
  let lastLogAtStep = 0;
  let taskDoneAtStep = false;
  let logStepBaselineSet = false;
  let loggingPracticed = false;
  let weatherCountAtStep = 0;
  let optionCountAtStep = 0;
  let breakableAtStep = null;
  let lastAutoRevealed = '';
  let nudgeTimer = 0;
  let spotlightPulseTimer = 0;
  let summaryCountdown = 0;
  let summaryCountdownTimer = 0;
  let summaryCheckToken = 0;
  let summaryChecking = false;
  let summaryAutoDownloadOffered = false;
  let summaryDownloadDeclined = false;
  let summaryAssistantSaved = false;
  let lastNeedlePhase = '';
  let swipedLeft = false;
  let swipedRight = false;
  let swipePreviewNote = '';
  let swipePointerDown = null;
  let mouseSwipeDrag = null;
  let swipeClosedAt = 0;

  function habits(){
    try{return typeof load === 'function' ? load() : [];}
    catch(_){return [];}
  }
  function settings(){
    try{return typeof loadSortSettings === 'function' ? loadSortSettings() : {};}
    catch(_){return {};}
  }
  function isMinimal(){
    try{return typeof isMinimalMode === 'function' ? isMinimalMode() : Boolean(settings().minimalMode);}
    catch(_){return true;}
  }
  function remember(value){
    // The advanced coach records per-chapter completion instead of one marker;
    // skipping the menu must not undo chapters already finished.
    if(mode === 'advanced')return;
    try{localStorage.setItem(KEYS[mode],value);}catch(_){}
  }
  function hasBox(el){
    if(!el || !el.isConnected)return false;
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  }
  function firstTarget(selectors){
    for(const selector of selectors || []){
      const found = [...document.querySelectorAll(selector)].find(hasBox);
      if(found)return found;
    }
    return null;
  }
  function sheetOpen(id){
    return Boolean($(id)?.classList.contains('open') || $('pane-detail')?.dataset.activeSheet === id);
  }
  function overviewShown(){
    if(sheetOpen('overview-sheet'))return true;
    if(mode === 'essentials' && sheetOpen('week-sheet'))return true;
    // Wide tiers keep the overview as a permanent pane — it is on screen
    // whether or not this tour opened it.
    return hasBox(document.querySelector('#pane-overview .overview-sheet'));
  }
  // Wide tiers have no calendar button at all: the overview is a permanent
  // pane there, so a locked "tap Calendar" step would be unsolvable. Narrow
  // tiers keep the step — the button is part of the nav, and the quick start
  // creates its first Ting before reaching the calendar chapter.
  function calendarStepApplies(){
    try{return typeof paneTierActive !== 'function' || !paneTierActive();}
    catch(_){return true;}
  }
  // Reminders are phone-only (native Android wrapper unhides #settings-reminders);
  // keep native-only controls absent from the PWA tour too.
  function remindersStepApplies(){
    if(window.TingsNative?.isNative)return true;
    const section = $('settings-reminders');
    return Boolean(section && !section.hidden);
  }
  function closeGuidedSheet(id){
    if(!sheetOpen(id) || typeof closeSheet !== 'function')return;
    try{closeSheet(id);}catch(_){}
    // The coach owns all guards and taps; clear the post-close bottom-nav
    // suppression so an immediate tap on +, Calendar, or Search is never eaten.
    document.body.classList.remove('nav-suppressed');
  }
  function openSettings(){
    closeGuidedSheet('about-sheet');
    closeGuidedSheet('privacy-sheet');
    closeGuidedSheet('overview-sheet');
    closeGuidedSheet('week-sheet');
    closeGuidedSheet('detail-sheet');
    if(typeof resetSettingsSheetState === 'function')resetSettingsSheetState();
    if(typeof syncSettingsControls === 'function')syncSettingsControls();
    if(typeof openSheet === 'function')openSheet('settings-sheet');
  }
  function trackedIndex(){
    const data = habits();
    const hid = trackedHid;
    return hid ? data.findIndex(h=>h?.hid === hid) : (data.length ? 0 : -1);
  }
  function trackedItem(){
    const idx = trackedIndex();
    return idx >= 0 ? habits()[idx] : null;
  }
  function trackedIsEvent(){
    const item = trackedItem();
    return Boolean(item && typeof isEventItem === 'function' && isEventItem(item));
  }
  function expandTrackedCardDetails(){
    const idx = trackedIndex();
    const el = document.querySelector(`.swipe-row[data-real-idx="${idx}"]`)
      || document.querySelector(`.ting-card[data-real="${idx}"]`)
      || document.querySelector(`.ting-card [data-pulse="${idx}"]`);
    let parent = el?.parentElement;
    while(parent){
      if(parent.tagName === 'DETAILS' && !parent.open)parent.open = true;
      parent = parent.parentElement;
    }
  }
  function isSwipePreviewStage(){
    return !exitPrompt && (stage === 'eSwipes' || stage === 'aActions');
  }
  function swipePreviewTargetRow(){
    const idx = trackedIndex();
    return firstTarget([`.swipe-row[data-real-idx="${idx}"]`,'.swipe-row']);
  }
  function swipePreviewDirections(row){
    const r = row || swipePreviewTargetRow();
    return {
      right:Boolean(r?.querySelector('.swipe-actions-left .swipe-action')),
      left:Boolean(r?.querySelector('.swipe-actions-right .swipe-action'))
    };
  }
  function swipePreviewHint(){
    if(swipePreviewNote)return swipePreviewNote;
    const dirs = swipePreviewDirections();
    if(dirs.right && dirs.left){
      if(swipedRight && swipedLeft)return 'Nice — tap Next when you’re ready';
      if(swipedRight)return 'Nice! Now swipe left to see the other actions';
      if(swipedLeft)return 'Nice! Now swipe right to see the other actions';
      return 'Try swiping left or right on the card';
    }
    if(dirs.left){
      return swipedLeft ? 'Nice — tap Next when you’re ready' : 'Try swiping left on the card';
    }
    if(dirs.right){
      return swipedRight ? 'Nice — tap Next when you’re ready' : 'Try swiping right on the card';
    }
    return '';
  }
  function setCoachHint(text,warning = false){
    const hint = bubble?.querySelector('.tings-coach-hint');
    if(!hint || !text)return false;
    hint.classList.toggle('is-warning',Boolean(warning));
    hint.textContent = text;
    return true;
  }
  function swipeActionPreviewCopy(action){
    const map = {
      timer:'Session starts a live timer — preview only during the tour',
      plan:'Plan or log picks any date — preview only during the tour',
      activity:'History shows past logs and plans — preview only during the tour',
      snooze:'Snooze hides a Ting until later — preview only during the tour',
      unsnooze:'Show brings a snoozed Ting back — preview only during the tour',
      pin:'Pin holds a Ting at the top of Home — preview only during the tour',
      'reminders-on':'Remind configures phone alerts — preview only during the tour',
      'reminders-off':'Quiet turns off phone alerts — preview only during the tour',
      'open-link':'Opens this Ting’s saved link — preview only during the tour',
      keep:'Keep turns a sample into your own Ting — preview only during the tour',
      nuke:'Remove deletes a Ting — disabled during the tour preview'
    };
    return map[action] || 'Quick action preview — tap Next to keep going';
  }
  function addKind(){
    const on = document.querySelector('#type-seg .seg-opt.on');
    if(on?.dataset.v === 'event' || (typeof addAppointmentMode !== 'undefined' && addAppointmentMode))return 'event';
    return on?.dataset.v === 'task' ? 'task' : 'habit';
  }
  function logStepApplies(){
    if(!interactive)return false;
    if(!trackedHid)return addKind() !== 'event';
    return !trackedIsEvent();
  }
  function addUsesConditions(){
    return addKind() === 'habit' && $('ting-repeat-mode')?.value === 'opportunity';
  }
  function newestUntracked(){
    const known = new Set([trackedHid].filter(Boolean));
    return habits().find(h=>h?.hid && !initialHids.has(h.hid) && !known.has(h.hid)) || null;
  }
  function closeGuidedDayLogs(){
    if(typeof closeDayLogsSheet === 'function'){
      try{closeDayLogsSheet({refreshOverview:true});}catch(_){}
      return;
    }
    closeGuidedSheet('day-logs-sheet');
  }
  function calDayFromEvent(event){
    const day = event.target.closest?.('.cal-day.pickable');
    if(!day || !day.closest('#overview-calendar'))return null;
    return day;
  }
  function openGuidedAbout(){
    closeGuidedSheet('sample-habits-sheet');
    closeGuidedSheet('overview-sheet');
    closeGuidedDayLogs();
    closeGuidedSheet('detail-sheet');
    closeGuidedSheet('add-sheet');
    closeGuidedSheet('settings-sheet');
    closeGuidedSheet('privacy-sheet');
    if(typeof resetAboutSheetState === 'function'){
      try{resetAboutSheetState();}catch(_){}
    }
    if(typeof syncInstallGuideVisibility === 'function'){
      try{syncInstallGuideVisibility();}catch(_){}
    }
    if(typeof openSheet === 'function'){
      try{openSheet('about-sheet');}catch(_){}
    }
  }
  // The install guide runs before the quick start for a first-run user in a
  // browser, and on demand from About; it never mixes into the essentials
  // order itself.
  function installPlatform(){
    try{
      if(typeof tingsInstallPlatform === 'function')return tingsInstallPlatform();
    }catch(_){}
    return 'desktop';
  }
  function installPromptReady(){
    try{
      return !installDismissed && typeof tingsInstallPromptAvailable === 'function' && tingsInstallPromptAvailable();
    }catch(_){return false;}
  }
  // iOS Safari's compact toolbar keeps Share behind the address-bar ••• menu,
  // so the install guide always teaches ••• → Share → Add to Home Screen →
  // Add. Older iOS layouts without a ••• button (and any Safari toolbar
  // variant that shows Share directly) are covered by a one-sentence hedge in
  // the card copy rather than by branching the flow.
  // Docking: native UI paints above the web view (z-index cannot float over
  // Safari’s sheet), so the card lives on the uncovered edge — iPhone keeps
  // its address bar, ••• menu, and sheets at the bottom, so the card docks at
  // the top; iPad hangs its toolbar and popovers from the top, so the card
  // docks at the bottom. Device-fixed, so rotation never strands the card.
  function iosInstallDock(){
    if(installPlatform() !== 'ios')return '';
    return /iPhone|iPod/.test(navigator.userAgent || '') ? 'top' : 'bottom';
  }
  function coachSafe(side){
    if(!root)return 0;
    const n = parseFloat(getComputedStyle(root).getPropertyValue(`--coach-safe-${side}`));
    return Number.isFinite(n) ? n : 0;
  }
  function summaryAssistantUsesNeedle(){
    const s = settings();
    return Boolean(s.localAssistant && (s.localAssistantProvider || 'needle') === 'needle');
  }
  function needleStateInfo(){
    if(typeof assistantNeedleState === 'function'){
      const st = assistantNeedleState() || {};
      return {
        phase:String(st.phase || 'missing'),
        progress:Math.max(0,Math.min(100,Number(st.progress) || 0)),
        error:String(st.error || '')
      };
    }
    return {phase:'loading',progress:0,error:''};
  }
  function clearSummaryCountdown(){
    clearInterval(summaryCountdownTimer);
    summaryCountdownTimer = 0;
    summaryCountdown = 0;
  }
  function startSummaryCountdown(){
    clearSummaryCountdown();
    if(!active || exitPrompt || stage !== 'eDetailSummary' || summaryDownloadDeclined)return;
    if(!summaryAssistantUsesNeedle() || needleStateInfo().phase !== 'missing')return;
    summaryCountdown = 3;
    render();
    summaryCountdownTimer = setInterval(()=>{
      if(!active || exitPrompt || stage !== 'eDetailSummary' || summaryDownloadDeclined){
        clearSummaryCountdown();
        return;
      }
      if(needleStateInfo().phase !== 'missing'){
        clearSummaryCountdown();
        render();
        return;
      }
      summaryCountdown -= 1;
      if(summaryCountdown > 0){
        const numEl = bubble?.querySelector('[data-coach-countdown-num]');
        const barEl = bubble?.querySelector('[data-coach-countdown-bar]');
        if(numEl)numEl.textContent = String(summaryCountdown);
        if(barEl)barEl.style.width = `${Math.round((summaryCountdown / 3) * 100)}%`;
        if(!numEl)render();
        return;
      }
      clearSummaryCountdown();
      if(typeof assistantNeedleDownload === 'function'){
        void assistantNeedleDownload();
      }
      render();
    },1000);
  }
  function initSummaryAssistant(){
    const token = ++summaryCheckToken;
    clearSummaryCountdown();
    if(!summaryAssistantUsesNeedle()){
      summaryChecking = false;
      return;
    }
    summaryChecking = true;
    const proceed = async()=>{
      try{
        if(typeof assistantNeedleState !== 'function' && typeof window.tingsLoadAssistant === 'function'){
          await window.tingsLoadAssistant();
        }
        if(!active || stage !== 'eDetailSummary' || token !== summaryCheckToken)return;
        if(typeof assistantNeedleCheckDownload === 'function'){
          await assistantNeedleCheckDownload();
        }
        if(!active || stage !== 'eDetailSummary' || token !== summaryCheckToken)return;
        if(typeof syncDetailSummaryDock === 'function')syncDetailSummaryDock();
        if(typeof syncAssistantNeedleControls === 'function')syncAssistantNeedleControls();
      }catch(_){}
      if(!active || stage !== 'eDetailSummary' || token !== summaryCheckToken)return;
      summaryChecking = false;
      if(exitPrompt)return;
      const info = needleStateInfo();
      lastNeedlePhase = info.phase;
      if(info.phase === 'missing' && !summaryAutoDownloadOffered && !summaryDownloadDeclined){
        summaryAutoDownloadOffered = true;
        startSummaryCountdown();
      }else{
        render();
        revealTarget();
      }
    };
    void proceed();
  }
  function onNeedleState(){
    if(!active || stage !== 'eDetailSummary')return;
    const info = needleStateInfo();
    const prevPhase = lastNeedlePhase;
    lastNeedlePhase = info.phase;
    if(info.phase === 'downloading' || info.phase === 'downloaded'){
      clearSummaryCountdown();
      if(info.phase === 'downloaded')summaryDownloadDeclined = false;
    }else if(prevPhase === 'downloading' && info.phase === 'missing'){
      summaryDownloadDeclined = true;
      clearSummaryCountdown();
    }
    if(exitPrompt)return;
    if(info.phase === 'downloading' && prevPhase === 'downloading'){
      const pctEl = bubble?.querySelector('[data-coach-dl-pct]');
      const barEl = bubble?.querySelector('[data-coach-dl-bar]');
      if(pctEl)pctEl.textContent = `${info.progress}%`;
      if(barEl)barEl.style.width = `${info.progress}%`;
      if(pctEl)return;
    }
    render();
    revealTarget();
  }

  function essentialsOrder(){
    // One real item and the everyday controls; deeper practice lives in chapters.
    const kind = addKind();
    const middle = kind === 'event' ? 'eEvent' : kind === 'task' ? 'eTask' : 'eRhythm';
    const stages = interactive ? [
      'eIntro','eAdd','eName','eKind',middle,'eSave',
      'eDetailSummary','eHomeCard','eSwipes',...(logStepApplies() ? ['eLog'] : []),'eHomeGroups','eCalendar','eOverview',
      'eAbout','eMinimal'
    ] : ['eIntro','eAddInfo','eHomeCard','eSwipes','eAssistant','eHomeGroups','eCalendar','eOverview','eAbout','eMinimal'];
    if(interactive && addUsesConditions())stages.splice(stages.indexOf('eSave'),0,'eConditions');
    return calendarStepApplies() ? stages : stages.filter(item=>item !== 'eCalendar');
  }
  function chapterStages(chapter){
    let stages = !isMinimal() && chapter.stages.includes('aFullMode') ? chapter.stages.filter(item=>item !== 'aFullMode') : chapter.stages;
    if(!calendarStepApplies())stages = stages.filter(item=>item !== 'aCalendar');
    if(!remindersStepApplies())stages = stages.filter(item=>item !== 'aReminders');
    // The missed-list and open-strip stages exist only when their pill does —
    // their unlock is tapping the real thing, so the chapter must not count
    // steps a day without misses or open time can never reach.
    if(chapter.id === 'home'){
      if(!firstTarget(['.dropped-pill']))stages = stages.filter(item=>item !== 'aMissedList');
      if(!firstTarget(['.free-pill']))stages = stages.filter(item=>item !== 'aOpenStrip');
    }
    return stages;
  }
  function advancedChapter(){
    if(activeChapter){
      const taken = ADVANCED_CHAPTERS.find(item=>item.id === activeChapter);
      if(taken && (taken.stages.includes(stage) || stage === 'aFullMode'))return taken;
    }
    return ADVANCED_CHAPTERS.find(chapter=>chapter.stages.includes(stage)) || null;
  }
  // Per-chapter completion. The key historically held 'done'/'skipped' for the
  // whole serial tour; a legacy 'done' counts as every chapter seen.
  function advancedDoneMap(){
    let raw = null;
    try{raw = localStorage.getItem(KEYS.advanced);}catch(_){}
    if(raw === 'done')return Object.fromEntries(ADVANCED_CHAPTERS.map(chapter=>[chapter.id,'done']));
    if(!raw)return {};
    try{
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }catch(_){return {};}
  }
  function markChapterDone(id){
    const done = advancedDoneMap();
    done[id] = 'done';
    try{localStorage.setItem(KEYS.advanced,JSON.stringify(done));}catch(_){}
  }
  function order(){
    if(mode === 'install')return ['iSteps','iNext'];
    if(mode !== 'advanced')return essentialsOrder();
    if(stage === 'aIntro')return ['aIntro'];
    const chapter = advancedChapter();
    return chapter ? chapterStages(chapter) : ['aIntro'];
  }
  // Tours show a bar, never a "3 of 21" count — the number itself is what
  // makes a long tour feel heavy. Position stays available to screen readers
  // through the progressbar aria attributes.
  function progress(label){
    if(mode === 'advanced' && stage === 'aIntro'){
      const done = advancedDoneMap();
      const total = ADVANCED_CHAPTERS.length;
      const now = ADVANCED_CHAPTERS.filter(chapter=>done[chapter.id] === 'done').length;
      return {fraction:total ? now / total : 0,now,total:Math.max(total,1),label};
    }
    const steps = order();
    const index = Math.max(0,steps.indexOf(stage));
    return {fraction:steps.length ? (index + 1) / steps.length : 1,now:index + 1,total:steps.length,label};
  }

  function essentialsModel(){
    const p = progress('quick start');
    const calendarBtn = calendarStepApplies();
    const hasLogStep = logStepApplies();
    const isEvent = trackedIsEvent();
    if(stage === 'eIntro')return {
      progress:p,title:interactive ? 'Welcome to Tings' : 'Quick start',
      copy:interactive
        ? 'Let’s add your first habit, task, or event together. It takes under a minute, and you can adjust anything or stop anytime.'
        : 'A short refresher on adding, card shortcuts, the on-device assistant, Calendar, and Settings. Your saved items stay untouched.',
      action:interactive ? 'Start guide' : 'Start refresher',next:interactive ? 'eAdd' : 'eAddInfo'
    };
    if(stage === 'eAdd')return {
      progress:p,title:'Add your first Ting',copy:'Tap + to add a habit, task, or event.',
      target:['#open-add','#bar-open-add'],hint:'Tap +',locked:true,back:'eIntro'
    };
    if(stage === 'eName')return {
      progress:p,title:'Give it a name',copy:'Short and clear works best, like “Walk” or “Pay the bill.”',
      target:['#ting-message'],hint:String($('ting-message')?.value || '').trim() ? 'Tap Continue when ready' : 'Type a name',locked:true,keyboard:true,
      action:'Continue',command:'nameDone',disabled:!String($('ting-message')?.value || '').trim()
    };
    if(stage === 'eKind'){
      const kindNow = addKind();
      const kindName = kindNow === 'event' ? 'Event' : kindNow === 'task' ? 'Task' : 'Habit';
      return {
        progress:p,title:'Habit, task, or event?',
        copy:'Habits repeat. Tasks finish once. Events hold a set time. Pick whichever fits best.',
        target:['#type-seg'],hint:`${kindName} selected · tap Continue`,locked:true,
        action:'Continue',command:'kindDone',back:'eName'
      };
    }
    if(stage === 'eRhythm')return {
      progress:p,title:'How often?',
      copy:addUsesConditions()
        ? 'Conditional habits only appear when your weather or place matches. Tap Continue to set the rule.'
        : 'Pick a preset or enter your own rhythm — you can always adjust it later.',
      target:['#add-frequency'],
      hint:addUsesConditions() ? 'Tap Continue to pick your weather or place rule' : '',
      action:'Continue',command:'rhythmDone',back:'eKind',locked:true
    };
    if(stage === 'eConditions'){
      if(sheetOpen('location-picker-sheet'))return {
        progress:p,title:'Add a place',copy:'Name the place and choose its pin. Then add it to your habit.',
        target:['#location-picker-sheet .sheet'],action:'Add place',command:'conditionsPlace',
        disabled:Boolean($('picker-save')?.disabled),back:'eConditions',locked:true
      };
      if(sheetOpen('weather-manager-sheet'))return {
        progress:p,title:'Set up your conditions',copy:'Save weather rules here, then return to your habit.',
        target:['#weather-manager-sheet .sheet'],action:'Back to habit',command:'conditionsReturn',back:'eConditions',locked:true
      };
      if(sheetOpen('locations-manager-sheet'))return {
        progress:p,title:'Set up your conditions',copy:'Save places here, then return to your habit.',
        target:['#locations-manager-sheet .sheet'],action:'Back to habit',command:'conditionsReturn',back:'eConditions',locked:true
      };
      if(sheetOpen('settings-sheet'))return {
        progress:p,title:'Set up your conditions',copy:'Save weather rules or set your city here, then return to your habit.',
        target:['#settings-sheet .sheet'],action:'Back to habit',command:'conditionsReturn',back:'eConditions',locked:true
      };
      const condDisabled = Boolean($('do-save')?.disabled);
      return {
        progress:p,title:'Choose when it fits',
        copy:condDisabled
          ? 'Pick a weather rule or a place below to unlock Continue. You can switch back to a regular rhythm with Back.'
          : 'Condition ready — tap Continue, or adjust your rule above.',
        target:['#add-conditions','#add-sheet .add-content'],
        hint:condDisabled ? 'Pick a weather rule or place to unlock Continue' : 'Ready · tap Continue',
        action:'Continue',next:'eSave',back:'eRhythm',
        disabled:condDisabled,locked:true
      };
    }
    if(stage === 'eTask')return {
      progress:p,title:'Add a date only if you need one',
      copy:'Pick a due date if there’s a deadline, and a start time if it’s at a set hour — or leave it open.',
      target:['#task-due-row','#ting-due-date'],action:'Continue',next:'eSave',
      back:'eKind',locked:true
    };
    if(stage === 'eEvent')return {
      progress:p,title:'Set the date and time',
      copy:'Choose when this starts and whether it repeats. Tings fits your other plans around it.',
      target:['#add-appointment-fields'],action:'Continue',command:'eventDone',
      back:'eKind',locked:true
    };
    if(stage === 'eSave'){
      const kindNow = addKind();
      const saveLabel = kindNow === 'event' ? 'add event' : kindNow === 'task' ? 'add task' : 'add habit';
      return {
        progress:p,title:'Ready to add it',copy:`That’s all it needs. Tap ${saveLabel} — Tings saves it and opens its Summary page.`,
        target:['#do-save'],hint:`Tap ${saveLabel}`,locked:true,
        back:kindNow === 'event' ? 'eEvent' : kindNow === 'task' ? 'eTask' : addUsesConditions() ? 'eConditions' : 'eRhythm'
      };
    }
    if(stage === 'eDetailSummary'){
      const nav = typeof detailCurrentNav === 'function' ? detailCurrentNav() : 'summary';
      const detailSurface = '#detail-sheet .detail-sheet';
      if(nav && nav !== 'summary'){
        return {
          progress:p,title:'Adjusting details',
          copy:'Make any tweaks you like here. Tap Back to return to Summary and the assistant, or head to Home whenever you’re ready.',
          target:[detailSurface],interactiveTarget:true,pinTop:true,
          back:'summaryTab',action:'Continue to home',command:'essentialsHome'
        };
      }
      if(!summaryAssistantUsesNeedle()){
        const askBtn = firstTarget(['#detail-summary-ask']);
        return {
          progress:p,title:'Your Ting’s Summary',
          copy:askBtn
            ? 'Everything about this Ting lives here. Tap any value above to edit it, or tap Ask assistant below to make changes by typing.'
            : 'Everything about this Ting lives here. Tap any value to edit it, or use the tabs above to adjust its schedule anytime.',
          target:askBtn ? ['#detail-summary-ask','#detail-summary'] : ['#detail-summary','.detail-summary-page'],
          allowSurface:detailSurface,interactiveTarget:true,action:'Continue to home',command:'essentialsHome'
        };
      }
      const info = needleStateInfo();
      if(summaryChecking || info.phase === 'loading'){
        return {
          progress:p,title:'Meet your private assistant',
          copy:'Instead of hunting through settings, just tell Tings what you want to change. Checking assistant status…',
          target:['#detail-summary-setup','#detail-ask','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
          action:'Continue to home',command:'essentialsHome'
        };
      }
      if(info.phase === 'downloaded'){
        const chatOpen = Boolean($('detail-summary-chat') && !$('detail-summary-chat').hidden);
        const busy = Boolean(typeof detailSummary !== 'undefined' && detailSummary?.busy);
        const askFocused = document.activeElement === $('detail-ask-input')
          || Boolean($('detail-ask')?.contains(document.activeElement))
          || Boolean($('detail-ask-guides')?.contains(document.activeElement));
        const savedNow = summaryAssistantSaved || Boolean($('detail-summary-thread')?.querySelector('[data-detail-proposal].is-retired .focus-kicker')?.textContent?.trim() === 'Saved');
        if(savedNow){
          return {
            progress:p,title:'Saved — nice work!',
            copy:'Every Ting has this assistant on its Summary tab, and it works offline anytime. Ready to see your Ting on Home?',
            target:[detailSurface],interactiveTarget:true,pinTop:true,
            action:'Continue to home',command:'essentialsHome'
          };
        }
        if(chatOpen || askFocused){
          return {
            progress:p,title:busy ? 'Reading your request…' : 'Review before saving',
            copy:busy
              ? 'Tings is preparing a preview of your change. Nothing saves until you confirm.'
              : 'Ask for any tweak below, review the preview, and tap Save — or head to Home anytime.',
            target:[detailSurface],interactiveTarget:true,pinTop:true,
            action:'Continue to home',command:'essentialsHome'
          };
        }
        return {
          progress:p,title:'Try your private assistant',
          copy:isEvent
            ? 'Ask it to tweak this event — like “make it 45 minutes” — or tap any summary pill above. Nothing saves until you confirm.'
            : 'Ask it for a tweak below — like “make it 30 minutes” or “weekday mornings” — or tap any summary pill above. Nothing saves until you confirm.',
          target:['#detail-ask','.detail-bottom-bar','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
          action:'Continue to home',command:'essentialsHome'
        };
      }
      if(info.phase === 'downloading'){
        return {
          progress:p,title:'Setting up your assistant',
          copy:'One-time 36.3 MB download so it works privately offline. Tap any summary pill above to edit now, or head to Home while it finishes.',
          downloadProgress:info.progress,
          target:['#detail-summary-setup','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
          action:'Continue to home',command:'essentialsHome'
        };
      }
      if(info.phase === 'error'){
        return {
          progress:p,title:'Download paused',
          copy:'Couldn’t download right now — no worries. You can retry anytime when you’re online, or tap any summary pill above to edit settings.',
          target:['#detail-summary-setup','#detail-summary','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
          action:'Continue to home',command:'essentialsHome'
        };
      }
      if(summaryCountdown > 0){
        return {
          progress:p,title:'Meet your private assistant',
          copy:'Instead of hunting through settings, just tell Tings what you want — like “30 minutes on weekday mornings.” One-time 36.3 MB download so it stays private and works offline.',
          countdown:summaryCountdown,
          target:['#detail-summary-setup','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
          later:'Not now',laterCommand:'stopAutoDownload',
          action:'Continue to home',command:'essentialsHome'
        };
      }
      return {
        progress:p,title:'Your Ting’s Summary',
        copy:'Skipped for now — no problem. Tap Download assistant anytime to set it up, or tap any summary pill above to edit settings directly.',
        target:['#detail-summary-setup','#detail-summary','.detail-summary-page'],allowSurface:detailSurface,interactiveTarget:true,
        action:'Continue to home',command:'essentialsHome'
      };
    }
    if(stage === 'eAddInfo')return {
      progress:p,title:'Habits, tasks, and events',
      copy:'+ adds all three. Habits run on a rhythm. Tasks finish once, with or without a due date. Events hold a set time.',
      target:['#open-add','#bar-open-add'],action:'Next',next:'eHomeCard',back:'eIntro'
    };
    if(stage === 'eHomeCard')return {
      progress:p,title:interactive ? 'Your Ting is on Home' : 'Your cards on Home',
      copy:isEvent
        ? 'Events hold their scheduled time on your day automatically. After the tour, tap the card anytime to adjust it or use the assistant.'
        : interactive
          ? 'Its colored icon checks it off (you’ll try that in a moment), and tapping the rest of the card opens its Summary and assistant anytime.'
          : 'Its colored icon checks it off, and tapping the rest of the card opens its Summary and assistant anytime.',
      target:[`.ting-card[data-real="${trackedIndex()}"]`,'.ting-card','#list','#empty'],action:'Next',next:'eSwipes',
      back:interactive ? (trackedHid ? 'eDetailSummary' : null) : 'eAddInfo'
    };
    if(stage === 'eSwipes'){
      const minimalNow = isMinimal();
      const swipeCopy = isEvent
        ? (minimalNow
          ? 'Swipe left on an event to remove it, or tap the card anytime to edit a single date or the whole series.'
          : 'Swipe left on an event to pin or remove it, or tap the card anytime to edit a single date or the whole series.')
        : (minimalNow
          ? 'Swipe right for plan/log or history. Swipe left to snooze or remove it. Try swiping this card now!'
          : 'Swipe right for a timer, plan/log, or history. Swipe left to snooze, pin, or remove it. Try swiping this card now!');
      return {
        progress:p,title:'Quick actions on a card',
        copy:swipeCopy,
        target:[`.swipe-row[data-real-idx="${trackedIndex()}"]`,'.swipe-row',`.ting-card[data-real="${trackedIndex()}"]`,'.ting-card','#list'],
        interactiveTarget:true,horizontalPassThrough:true,
        hint:swipePreviewHint(),
        action:'Next',
        next:interactive ? (hasLogStep ? 'eLog' : 'eHomeGroups') : 'eAssistant',back:'eHomeCard'
      };
    }
    if(stage === 'eAssistant'){
      const launch = firstTarget(['#open-assistant','#bar-open-assistant']);
      return {
        progress:p,title:launch ? 'Ask Tings Assistant' : 'Edit any Ting by asking',
        copy:launch
          ? 'Ask Tings lets you chat about your schedule and items using your local server.'
          : 'Tap any card to open its Summary and ask the private on-device assistant to adjust its duration, days, or schedule — you always review before saving.',
        target:launch ? [`#${launch.id}`] : [`.ting-card[data-real="${trackedIndex()}"]`,'.ting-card','#list'],
        action:'Next',next:hasLogStep ? 'eLog' : 'eHomeGroups',back:'eSwipes'
      };
    }
    if(stage === 'eLog'){
      const item = trackedItem();
      const task = item?.type === 'task';
      if(sheetOpen('value-log-sheet'))return {
        progress:p,title:'Log your entry',
        copy:'Add a value or note if you like, then tap Log. Back returns to the card without saving.',
        target:['#value-log-sheet .sheet'],hint:'Tap Log',locked:true,
        later:'Continue without logging',next:'eHomeGroups',back:'eLog'
      };
      const nowLogged = (Number(item?.lastLog) || 0) > lastLogAtStep;
      const nowDone = Boolean(task && typeof isTaskDone === 'function' && isTaskDone(item));
      if(nowLogged || (nowDone && !taskDoneAtStep) || !item)return {
        progress:p,title:task ? 'Task complete' : 'Logged for today',
        copy:task ? 'Completed tasks stay saved in your history.' : 'Use the colored icon on a habit card anytime to record an entry.',
        action:'Continue',next:'eHomeGroups',back:'eSwipes'
      };
      const label = task ? 'complete' : 'log';
      return {
        progress:p,title:task ? 'Try checking it off' : 'Try logging it',
        copy:task
          ? 'Tap the icon to finish this task. If you’re just testing, tap Undo on the banner that appears.'
          : 'Tap the icon to log it for today. If you’re just testing, tap Undo on the banner that appears.',
        target:[`.ting-card [data-pulse="${trackedIndex()}"]`],hint:`Tap to ${label}`,locked:true,
        later:task ? 'I’ll finish it later' : 'I’ll log later',next:'eHomeGroups',back:'eSwipes'
      };
    }
    if(stage === 'eHomeGroups'){
      const item = trackedItem();
      const finishedTask = Boolean(loggingPracticed && item?.type === 'task' && typeof isTaskDone === 'function' && isTaskDone(item));
      const loggedHabit = Boolean(loggingPracticed && item && item.type !== 'task');
      return {
        progress:p,title:finishedTask ? 'Checked off!' : loggedHabit ? 'Logged for today!' : 'Home shows what matters now',
        copy:finishedTask
          ? 'Your first task is done and saved in your history (tap Undo below if you were just testing). Normally Home groups what’s due today, what’s late, and what’s coming up.'
          : loggedHabit
            ? 'Nice — you can tap Undo below if you were just testing. Home groups your list automatically into what’s due today, what’s late, and what’s coming up.'
            : 'Your list is grouped automatically — what’s due today, what’s late, and what’s coming up.',
        target:['.section-header','#list','#empty'],
        action:calendarBtn ? 'Find Calendar' : 'Next',
        next:calendarBtn ? 'eCalendar' : 'eOverview',
        back:hasLogStep ? 'eLog' : (interactive ? 'eSwipes' : 'eAssistant')
      };
    }
    if(stage === 'eCalendar')return {
      progress:p,title:'See other days too',copy:'Tap Calendar to look back at past days, or ahead at what’s coming.',
      target:['#open-overview','#bar-open-overview'],hint:'Tap calendar',locked:true,back:'eHomeGroups'
    };
    if(stage === 'eOverview'){
      if(sheetOpen('day-logs-sheet'))return {
        progress:p,title:'A single day’s plan',
        copy:'Past days let you log; today and future days let you plan. Tap Back to return to Calendar, or Next to continue.',
        target:['#day-logs-sheet .day-logs-sheet','#day-logs-sheet .sheet'],interactiveTarget:true,
        action:'Next',next:'eAbout',back:'overviewSheet'
      };
      return {
        progress:p,title:sheetOpen('week-sheet') ? 'Your schedule for the week' : 'Look back or plan ahead',
        copy:sheetOpen('week-sheet')
          ? 'Week view shows when things are scheduled. Try exploring it, or tap Next when you’re ready.'
          : 'Calendar shows what you’ve done and what’s coming up. Tap any day to peek at its activity and plans, or tap Next.',
        target:['#overview-sheet .overview-sheet','#week-sheet .week-view-sheet','#pane-overview .overview-sheet'],
        interactiveTarget:true,
        action:'Next',next:'eAbout',back:calendarBtn ? 'eCalendar' : 'eHomeGroups'
      };
    }
    if(stage === 'eAbout')return {
      progress:p,title:'Find settings here',
      copy:'Tap the Tings name anytime to open Settings and Help.',
      target:['#open-about','#bar-open-about'],hint:'Tap Tings',locked:true,later:'Finish tour',laterCommand:'finish',
      back:'eOverview'
    };
    if(stage === 'eMinimal'){
      const minimalOn = isMinimal();
      return {
        progress:p,title:'Keep it as simple as you like',
        copy:minimalOn
          ? 'Minimal mode is on — Home stays calm with fewer controls. Change it anytime under Tings → Settings → Display. Find Help from the top right of Settings.'
          : 'Minimal mode shows fewer controls (off right now — try toggling it above if you like). Change it anytime under Tings → Settings → Display. Find Help from the top right of Settings.',
        target:['[data-setting-toggle="minimalMode"]'],interactiveTarget:true,action:interactive ? 'Start using Tings' : 'Done',command:'finish',back:'eAbout'
      };
    }
    return {
      progress:p,title:'You’re ready',
      copy:'Tap the Tings name anytime for settings. The button at the top right has help, samples, and privacy.',
      target:['#open-about','#bar-open-about'],action:'Done',command:'finish',
      back:'eOverview'
    };
  }

  // Install guide tour: the first thing a first-run browser user sees, and a
  // two-step tour from About on demand. The shortest path always wins: a
  // captured beforeinstallprompt gesture renders a one-tap native Install
  // button (swapped in live if the gesture arrives mid-tour), and the
  // per-platform manual steps are only the fallback for browsers without a
  // gesture. The steps never lock to an in-page
  // control — the real action lives in browser chrome (••• menu, share sheet,
  // or the native install sheet) — so the guards keep the app untouchable
  // while the steps play out. Mobile rails quote each control exactly as the
  // browser labels it (••• / Share / Add to Home Screen / Add). Copy stays
  // one short locator sentence so the rail sits in the uncovered strip —
  // Safari’s sheet covers a tall paragraph, which is why a long card looks
  // like the instructions vanished. iNext then shows a large close-this-tab /
  // open-the-app visual so the user leaves the browser; staying in the tab is
  // the escape into the quick start. An already-installed (standalone) user
  // skips this tour and enters onboarding directly.
  function installModel(p){
    if(stage === 'iNext'){
      const phone = installPlatform() !== 'desktop';
      return {
        progress:p,title:'Close this tab',
        copy:phone
          ? 'This browser page is not the app. Close this tab, then tap <strong>Tings</strong> on your Home Screen.'
          : 'This browser tab is not the app. Close it, then open <strong>Tings</strong> from its own window — or pin its icon to the dock or Start menu.',
        handoff:{
          leave:'Close this tab',
          open:'Open Tings',
          openWhere:phone ? 'Home Screen' : 'own window'
        },
        action:'Got it',command:'finish',later:'Stay in this tab',laterCommand:'startEssentials',back:'iSteps'
      };
    }
    if(installPlatform() !== 'ios' && installPromptReady()){
      const phone = installPlatform() === 'android';
      return {
        progress:p,
        title:phone ? 'Put Tings on your home screen' : 'Install Tings as an app',
        copy:phone
          ? 'Your browser can install Tings like a real app: its own icon, full screen, no browser bar. Everything you log stays on this device.'
          : 'Your browser can install Tings as a desktop app with its own window and taskbar icon. Everything you log stays on this device.',
        action:'Install',command:'installNow',later:'Not now',next:'iNext'
      };
    }
    const iosDock = iosInstallDock();
    const manual = {
      ios:{
        title:'Add Tings to your home screen',
        copy:'Tap <strong>•••</strong> at the right of Safari’s address bar. No •••? Tap <strong>Share</strong> in the toolbar instead.',
        compact:true,
        dock:iosDock,
        overlayHint:'<strong>Share</strong> → <strong>Add to Home Screen</strong> → <strong>Add</strong>. Leave <strong>Open as Web App</strong> on.',
        steps:[
          {icon:'ti ti-dots',label:'•••'},
          {icon:'ti ti-share-2',label:'Share'},
          {icon:'ti ti-square-rounded-plus',label:'Add to Home Screen'},
          {icon:'ti ti-check',label:'Add'}
        ]
      },
      android:{
        title:'Add Tings to your home screen',
        copy:'Tap <strong>⋮</strong> at the top right, then <strong>Install app</strong>. Samsung Internet: ≡ at the bottom right.',
        compact:true,
        dock:'bottom',
        overlayHint:'<strong>Install app</strong> → confirm.',
        steps:[
          {icon:'ti ti-dots-vertical',label:'⋮ menu'},
          {icon:'ti ti-device-mobile-down',label:'Install app'},
          {icon:'ti ti-check',label:'Confirm'}
        ]
      },
      desktop:{
        title:'Install Tings as an app',
        copy:'The browser can install Tings like a desktop app with its own window:',
        steps:[
          {icon:'ti ti-device-desktop-down',text:'Click the <strong>install icon</strong> — a little screen with a down arrow — at the right end of the address bar.'},
          {icon:'ti ti-dots-vertical',text:'No icon? Open the <strong>menu</strong> (⋮) → <strong>Cast, save, and share</strong> → <strong>Install page as app…</strong> In Edge: ⋯ → <strong>Apps</strong> → <strong>Install this site as an app</strong>.'},
          {icon:'ti ti-window',text:'Tings then opens in its own window with its own taskbar entry, separate from your tabs.'}
        ]
      }
    };
    const m = manual[installPlatform()] || manual.desktop;
    return {
      progress:p,title:m.title,copy:m.copy,steps:m.steps,action:'Next',next:'iNext',
      compact:Boolean(m.compact),dock:m.dock || '',overlayHint:m.overlayHint || ''
    };
  }

  function advancedModel(){
    const p = progress('advanced coach');
    const calendarBtn = calendarStepApplies();
    // With demo state primed on every advanced coach run, these probes are
    // always satisfied.  We still read them from the DOM so the coach is
    // self-consistent if someone somehow bypasses priming.
    const droppedPill = true;  // demo state always seeds a missed habit
    const freePill = Boolean(firstTarget(['.free-pill'])) || true;   // demo state keeps free time
    const searchBtn = $('open-search');
    const searchReady = Boolean(searchBtn) && !searchBtn.disabled
      && !searchBtn.classList.contains('is-hidden');
    const calReady = Boolean(document.querySelector('#overview-calendar .cal-day.pickable'));
    if(stage === 'aIntro' || !advancedChapter()){
      const hasHabits = habits().length > 0;
      const done = advancedDoneMap();
      const chapters = hasHabits ? ADVANCED_CHAPTERS.map(chapter=>({...chapter,done:done[chapter.id] === 'done'})) : [];
      const doneCount = chapters.filter(chapter=>chapter.done).length;
      const nextChapter = chapters.find(chapter=>!chapter.done)?.id || '';
      return {
        progress:p,
        title:'Pick what you want to learn',
        copy:!hasHabits
          ? 'These chapters tour your real Tings and settings — add your first Ting, then come back.'
          : doneCount === chapters.length
            ? 'You’ve covered every chapter. Replay one anytime, or tap Close.'
            : 'Choose any short chapter. Each returns here when it is done, so you never have to take the whole tour at once.',
        chapters:chapters.map(chapter=>({...chapter,recommended:chapter.id === nextChapter})),
        note:hasHabits ? 'The coach adds temporary demo Tings while it is open. Your Tings and settings come back exactly as they were when you close it.' : '',
        action:hasHabits ? 'Close' : 'Create a Ting first',
        command:hasHabits ? 'finish' : 'startEssentials'
      };
    }
    const hasReminders = remindersStepApplies();
    const models = {
      aFullMode:{title:'Reveal full mode',copy:'Minimal mode hides things to keep Home calm. Turn it off to see every card and control — you can switch back anytime.',target:['[data-setting-toggle="minimalMode"]'],hint:'Turn minimal mode off',locked:true,back:'aIntro'},
      aHome:{title:'Read Home as a plan',copy:'Today is ordered by time and urgency; Overdue and Coming up explain what needs attention next. Cards can show planned time, status, rhythm, place, topics, and recent activity.',target:['.ting-card','#list'],action:'Next',next:'aActions',back:'aIntro'},
      aActions:{title:'Act without leaving Home',copy:'Tap the icon to log, long-press the icon to multi-select for bulk edits, or tap the card to open it. Swipe right for session, plan/log, history, or links; swipe left to snooze, pin, or remove. Drag a planned row to the top for Do it now, drag between rows for today-only order, or scrub a breakable dial. Triple-tap a day heading to audit the plan.',target:['.swipe-row','.ting-card','.section-header'],interactiveTarget:true,horizontalPassThrough:true,hint:swipePreviewHint(),action:'Next',next:'aMissed',back:'aHome'},
      aMissed:{title:'Nothing slips away quietly',copy:'A day header counts what slipped. Tap the count to see every miss.',target:['.dropped-pill'],hint:'Tap the missed count',locked:true,back:'aActions'},
      aMissedList:{title:'Catch up or reschedule',copy:'Log a miss with one tap, open it to change the rhythm, or hide it until tonight.',target:['.slipped-sheet'],action:'Next',next:'aOpenTime',back:'aMissed'},
      aOpenTime:{title:'Use the room a day has left',copy:'The open-time count is your spare minutes. Tap it for the day’s busy and open blocks.',target:['.free-pill'],hint:'Tap the open time',locked:true,back:'aMissed'},
      aOpenStrip:{title:'Plan straight into a gap',copy:'This is the day’s clock. Tap an open stretch to plan something there; tap a busy block to change or cancel just that date. The cloud adds weather graphs you can overlay on the same hours, and the day strip reuses that time on another day.',target:['.free-time-sheet'],action:'Finish chapter',command:'chapterDone',back:'aOpenTime'},

      aDetailRead:{title:'Open When & where',copy:'Each Ting has tabs for its schedule, weather, planning, tracking, and details. When & where tells the planner which days, times, and places work.',target:['.detail-page-tab[aria-label="when & where"]'],hint:'Tap when & where',locked:true,back:'aIntro'},
      aSchedule:{title:'General schedule · Allowed',copy:'This is the rule that applies everywhere by default. Allowed weekdays, month dates, hours, and places are hard limits the planner must obey. Tap a weekday to try one.',target:['#detail-weekday-chips'],hint:'Tap a day',locked:true,back:'aDetailRead'},
      aSchedulePreferences:{title:'General schedule · Preferred',copy:'Preferred days, dates, hours, and places steer the same general schedule when there is room. They express “best,” never “must.”',target:['#detail-schedule-view-seg [data-schedule-view="preferred"]'],hint:'Tap preferred',locked:true,back:'aSchedule'},
      aGeneralSchedule:{title:'General time & place',copy:'The general time window (or fixed start) applies at every general place you select. Clock uses a time of day; Relative can follow daily times such as dawn, sunrise, or sunset. You can also mark eligible items done automatically when visiting an allowed place. If one place needs different hours, add a specific option below.',target:['#detail-simple-allowed-fields','.detail-schedule-places'],action:'Next',next:'aScheduleOrder',back:'aSchedulePreferences'},
      aScheduleOrder:{title:'Link items that belong together',copy:'Item order can place this before, after, or directly beside another Ting. “Must do on days with” couples their days; dragging Home rows creates a today-only version.',target:['#detail-schedule-order'],action:'Next',next:'aTimesPlaces',back:'aGeneralSchedule'},
      aTimesPlaces:{title:'Add a specific time & place option',copy:'Use a specific option only when a place needs its own days or hours — for example, the park in daylight or the gym in the evening. The general schedule remains the fallback.',target:['#detail-habit-option-add'],hint:'Tap add option',locked:true,back:'aScheduleOrder'},
      aOptionRow:{title:'Specific options are alternatives',copy:'Each row is a complete window with its own place, days, preference, and time. Overlapping weekdays can be an alternative time or a separate session; otherwise the planner still chooses one option for an occurrence. Tap Relative to follow a daily event such as sunrise or sunset.',target:['.habit-option-row .time-mode-toggle [data-time-mode="relative"]','.habit-option-row'],hint:'Tap relative',locked:true,back:'aTimesPlaces'},
      aTaskRules:{title:'Tasks and events use the planner differently',copy:'A task date is a deadline; adding a time makes a fixed appointment. Events hold a set time without logging and support weekly or monthly repeats with per-date overrides. Flexibility lets work surface early, and future calendar days let you plan a habit by that date.',target:['[data-detail-nav="schedule"]'],action:'Finish chapter',command:'chapterDone',back:'aOptionRow'},

      aProgressHistory:{title:'See patterns, not just streaks',copy:'History shows a two-week activity and plan strip, full-history totals, pace, and recent gaps. Switch to Gaps to see the spacing between entries.',target:['[data-detail-viz="gaps"]'],hint:'Tap gaps',locked:true,back:'aIntro'},
      aHistoryPlans:{title:'A day can hold activity or intent',copy:'Tap a day here to log the past, plan the future, set or clear Plan by, move a plan, remove it, or change that date’s open time. The Activity button on a card is the compact log-and-plan list.',target:['[data-detail-nav="calendar"]'],action:'Next',next:'aEffort',back:'aProgressHistory'},
      aEffort:{title:'Tell the planner how much room it needs',copy:'Duration reserves one continuous block. Breakable allows several sessions, with min chunk protecting useful sizes and min gap spacing same-day sessions apart.',target:['#detail-breakable','#detail-effort-duration-grid'],hint:'Try breakable',locked:true,back:'aHistoryPlans'},
      aEffortTools:{title:'Log the work your way',copy:'Value tracking adds an optional number and note. Auto mark can credit scheduled time after it ends; Start session runs a manual timer with an optional target. Stop the timer when you want to log it.',target:['[data-detail-nav="tracking"]'],action:'Next',next:'aIdentity',back:'aEffort'},
      aIdentity:{title:'Say what kind of Ting it is',copy:'Change the name, emoji, and color here. Habits can build, limit, or stop; tasks finish once. Topics power search and filters, and apps, links, or calls live just below.',target:['#detail-emoji-preview','#detail-habit-message'],hint:'Tap the emoji',locked:true,back:'aEffortTools'},
      aLifecycle:{title:'Actions are the item’s toolbox',copy:'Open saved calls, apps, or websites from the header link buttons. Here you can choose shared-display access, share one encrypted item, enable start with a tap, duplicate, change with AI, snooze, or remove with Undo. Search at the bottom jumps to any setting. Pin holds the item above automatic order — tap it to finish.',target:['#detail-pinned'],hint:'Tap pin',locked:true,back:'aIdentity'},

      aSearch:{title:'Search and filters',copy:'Search and filters change what you see — never what is due or planned.',target:['#open-search','#bar-open-search'],hint:'Tap search',locked:searchReady,back:'aIntro'},
      aSearchTools:{title:'Find without changing the plan',copy:'Type a name, topic, or place. On a keyboard, / jumps here. Home’s filter button narrows by topic, place, type, timing, priority, or duration; Current Place sets where today’s travel starts.',target:['#habit-search','#nav-search input'],interactiveTarget:true,action:calendarBtn ? 'Open calendar' : 'Next',next:calendarBtn ? 'aCalendar' : 'aOverview',back:'aSearch'},
      aCalendar:{title:'The calendar is the bigger picture',copy:'Calendar shows where the week has room, upcoming work, and anything that needs attention — in both Overview and Week views.',target:['#open-overview','#bar-open-overview'],hint:'Tap calendar',locked:true,back:'aSearch'},
      aOverview:calReady
        ? {title:'Read the week at a glance',copy:'Open time shows where the week has room; planned, on-agenda, and completed marks explain each day. Tap any day to open it, or tap Week above for an agenda or hourly grid.',target:['#overview-calendar'],hint:'Tap any day',locked:true,back:calendarBtn ? 'aCalendar' : 'aSearchTools'}
        : {title:'Read the week at a glance',copy:'Open time shows where the week has room; a slipping habit stands out from a busy week. Tap Week above for an agenda or hourly grid.',target:['#overview-sheet .overview-sheet','#pane-overview .overview-sheet'],action:'Next',next:'aOverviewTools',back:calendarBtn ? 'aCalendar' : 'aSearch'},
      aOverviewDay:{title:'One day is a small planning desk',copy:'Past and today offer logs; today and future offer plans. Open an item to log, plan, move, or remove it. See open hours checks whether a time is free — then switch days to compare the same slot. Edit Open time for a one-day availability override.',target:['#day-logs-sheet .day-logs-sheet'],action:'Next',next:'aOverviewTools',back:'aOverview'},
      aOverviewTools:{title:'Change the view, never the plan',copy:'Switch between Recent, Month, and Week view (Agenda or hourly Grid with color-by and zoom), then filter by topic, place, or type. Tap a row to inspect it, and Today jumps back.',target:['#overview-filter','#overview-pane-filter','#overview-list'],action:'Finish chapter',command:'chapterDone',back:'aOverview'},

      aLocations:{title:'Teach Tings about places',copy:'Open Manage places to add a place by address, map pin, GPS, or coordinates; set its category, indoor/outdoor type, radius, hours, and closed days. Live location or Home’s Current Place sets where today starts. Travel can use estimates or custom minutes for drive, walk, bike, and transit. Topics sit just above for grouping and filters.',target:['#settings-locations-head'],action:'Next',next:'aBusy',back:'aIntro'},
      aBusy:{title:'Busy times create the real gaps',copy:'Block sleep, work, meals, school, and commutes. A block can repeat, change for one date, or follow daily times such as sunrise or sunset. Tings plans and inserts travel around what remains.',target:['#settings-blocked-head'],action:'Next',next:'aWeather',back:'aLocations'},
      aWeather:{title:'Create a reusable weather profile',copy:'A profile groups the weather rules for a kind of outdoor work. Create one now; you can keep up to ten, such as Running, Gardening, or Air quality.',target:['#weather-profile-add'],hint:'Tap add profile',locked:true,back:'aBusy'},
      aWeatherRule:{title:'Preferences steer; hard limits reject',copy:'Choose temperature, rain chance or amount, snow, wind, daylight, UV, or air quality. Prefer lower or higher nudges the best time. Min and max set bounds; Hard rejects flexible times outside them. Missing forecast data never blocks a plan.',target:['.weather-profile-card .weather-rule'],interactiveTarget:true,action:'Attach to a Ting',next:'aWeatherAttach',back:'aWeather'},
      aWeatherAttach:{title:'Attach it on Weather',copy:'Profiles do nothing until a Ting uses one. On the Weather tab, choose Outdoor. Home-city weather is the default; a saved forecast place is only for work far from home.',target:['#detail-weather-profile'],hint:'Choose Outdoor',locked:true,back:'aWeatherRule'},
      aPrayer:{title:'Relative times follow your city',copy:'Set a city under Locations to use dawn, sunrise, noon, afternoon, sunset, and night. These daily events work in general windows, specific options, and dynamic busy times; they are calculated on your device.',target:['#settings-prayer-head'],action:'Finish chapter',command:'chapterDone',back:'aWeatherAttach'},

      aSettingsDisplay:{title:'Make Home comfortable to read',copy:'Home shows Today, Tomorrow, Coming up, and The rest. Fixed appointments, due tasks, plans, and ready habits enter the agenda automatically. The planner schedules the full week; open Calendar and tap a day to see its agenda. Minimal mode changes presentation only.',target:['[data-setting-toggle="minimalMode"]'],action:'Next',next:'aCards',back:'aIntro'},
      aCards:{title:'Choose what each card explains',copy:'Choose simple, detailed, or custom item details, then set scheduled times (time, symbol, or hidden) and activity dots separately. Show hidden habits when you want to see snoozed items on Home.',target:['#settings-cards-head'],action:'Next',next:'aDefaults',back:'aSettingsDisplay'},
      aDefaults:{title:'Make new Tings start close to right',copy:'Choose the starting type and separate defaults for habits and tasks — rhythm or due date, priority, duration, flexibility, splitting, automatic completion, and default allowed days, hours, places, and topics. Each Ting can still override all of it.',target:['#settings-defaults-head'],action:'Next',next:'aAppearance',back:'aCards'},
      aAppearance:{title:'Make it comfortable to read',copy:'Pick a color palette, toggle gentle sounds or compact mode, and choose font size and light, dark, or system theme. These change presentation only — never the plan.',target:['#settings-appearance-head'],action:'Next',next:hasReminders ? 'aReminders' : 'aOptimizer',back:'aDefaults'},
      aReminders:{title:'Reminders are only for commitments',copy:'Turn them on for dated tasks and fixed appointments. Tings does not nag about rhythm habits. Alerts can stay generic, or you can opt in to names, topics, and places in notification text.',target:['#settings-reminders-head'],action:'Next',next:'aOptimizer',back:'aAppearance'},
      aBackup:{title:'Your data lives on this device',copy:'No account, no cloud — backups are the safety net. Export one now; importing replaces everything, and only after you confirm.',target:['#backup-export'],hint:'Tap export',locked:true,back:'aIntro'},
      aCalendarImport:{title:'Import your calendar',copy:'Import .ics files from Google, Apple, or Outlook, a calendar PDF, or sync phone calendars on Android. Everything stays on this device as timed meetings the planner works around; meeting minutes can count toward a habit and all-day events can become tasks.',target:['#settings-calendar-head'],action:'Next',next:'aShare',back:'aBackup'},
      aShare:{title:'Share a screen, or share one Ting',copy:'Pair a second device by QR as a personal clone (two-way sync), shared items only, or a glance display for a fridge or tablet, and revoke anytime. Or invite one person to track a single Ting separately. Both are encrypted before leaving this device.',target:['#settings-agenda-head'],action:'Next',next:'aCleanup',back:'aCalendarImport'},
      aCleanup:{title:'Keep only what stays useful',copy:'Choose how long completed tasks and habit history remain, or clean now. Reset app settings restores defaults without deleting Tings or entries, and Find in settings searches any option. About → Privacy explains every cloud-up mark; Help and samples are always there too.',target:['#settings-cleanup-head'],action:'Finish chapter',command:'chapterDone',back:'aShare'},
      aOptimizer:{title:'Choose speed or tighter packing',copy:'Open the Advanced section and try the optimizer toggle — Smarter packing fits more into tight days; Fast answers instantly.',target:['#settings-advanced-head'],hint:'Open Advanced',locked:true,back:hasReminders ? 'aReminders' : 'aAppearance'},
      aOptimizerToggle:{title:'Flip the switch',copy:'Tap the optimizer toggle. Either setting works well — this is about knowing where to change it.',target:['[data-setting-toggle="agendaOptimizer"]','[data-ui-toggle="agendaOptimizer"]'],hint:'Tap optimizer toggle',locked:true,back:'aOptimizer'}
    };
    return {progress:p,...models[stage]};
  }

  function model(){
    if(mode === 'install')return installModel(progress('install app'));
    return mode === 'advanced' ? advancedModel() : essentialsModel();
  }

  function mount(){
    root = document.createElement('div');
    root.className = 'tings-coach-root';
    root.id = 'tings-coach';
    root.setAttribute('role','presentation');
    root.innerHTML = `
      <div class="tings-coach-shade"></div>
      <div class="tings-coach-guard" data-coach-guard="top"></div>
      <div class="tings-coach-guard" data-coach-guard="right"></div>
      <div class="tings-coach-guard" data-coach-guard="bottom"></div>
      <div class="tings-coach-guard" data-coach-guard="left"></div>
      <div class="tings-coach-guard tings-coach-hole-guard" data-coach-guard="hole"></div>
      <div class="tings-coach-spotlight"></div>
      <section class="tings-coach-bubble" role="dialog" aria-modal="false" aria-labelledby="tings-coach-title" aria-describedby="tings-coach-copy"></section>`;
    document.body.appendChild(root);
    bubble = root.querySelector('.tings-coach-bubble');
    spotlight = root.querySelector('.tings-coach-spotlight');
    guards = [...root.querySelectorAll('.tings-coach-guard')];
    root.addEventListener('click',onCoachClick);
    root.addEventListener('pointerdown',onGuardPointer,true);
    root.addEventListener('wheel',onGuardWheel,{passive:false});
    document.addEventListener('click',onDocumentClick,true);
    document.addEventListener('pointerdown',onDocumentPointerDown,true);
    document.addEventListener('pointermove',onDocumentPointerMove,true);
    document.addEventListener('pointerup',onDocumentPointerUp,true);
    document.addEventListener('pointercancel',onDocumentPointerCancel,true);
    document.addEventListener('change',onDocumentChange,true);
    document.addEventListener('keydown',onKeydown,true);
    document.addEventListener('input',onInput,true);
    document.addEventListener('focusin',onFocusChange,true);
    document.addEventListener('focusout',onFocusChange,true);
    document.addEventListener('tings-needle-state',onNeedleState);
    window.addEventListener('resize',queuePosition);
    window.addEventListener('scroll',queuePosition,true);
    window.visualViewport?.addEventListener('resize',queuePosition);
    window.visualViewport?.addEventListener('scroll',queuePosition);
    window.addEventListener('blur',onChromeConceal);
    window.addEventListener('focus',onChromeReveal);
    document.addEventListener('visibilitychange',onChromeVisibility);
    window.addEventListener('beforeinstallprompt',onInstallGesture);
    window.addEventListener('appinstalled',onAppInstalled);
    observer = new MutationObserver(()=>{reconcile();queuePosition();});
    observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['class','hidden','aria-pressed','aria-expanded','disabled','data-full-nav','data-swipe-open']});
  }

  function unmount(){
    active = false;
    summaryCheckToken += 1;
    summaryChecking = false;
    clearSummaryCountdown();
    swipedLeft = false;
    swipedRight = false;
    swipePreviewNote = '';
    swipePointerDown = null;
    mouseSwipeDrag = null;
    swipeClosedAt = 0;
    if(typeof closeAllSwipes === 'function'){try{closeAllSwipes();}catch(_){}}
    observer?.disconnect();
    observer = null;
    cancelAnimationFrame(positionFrame);
    positionFrame = 0;
    clearTimeout(blockedTimer);
    clearTimeout(nudgeTimer);
    clearTimeout(spotlightPulseTimer);
    clearTimeout(skipArmTimer);
    document.removeEventListener('click',onDocumentClick,true);
    document.removeEventListener('pointerdown',onDocumentPointerDown,true);
    document.removeEventListener('pointermove',onDocumentPointerMove,true);
    document.removeEventListener('pointerup',onDocumentPointerUp,true);
    document.removeEventListener('pointercancel',onDocumentPointerCancel,true);
    document.removeEventListener('change',onDocumentChange,true);
    document.removeEventListener('keydown',onKeydown,true);
    document.removeEventListener('input',onInput,true);
    document.removeEventListener('focusin',onFocusChange,true);
    document.removeEventListener('focusout',onFocusChange,true);
    document.removeEventListener('tings-needle-state',onNeedleState);
    window.removeEventListener('resize',queuePosition);
    window.removeEventListener('scroll',queuePosition,true);
    window.visualViewport?.removeEventListener('resize',queuePosition);
    window.visualViewport?.removeEventListener('scroll',queuePosition);
    window.removeEventListener('blur',onChromeConceal);
    window.removeEventListener('focus',onChromeReveal);
    document.removeEventListener('visibilitychange',onChromeVisibility);
    window.removeEventListener('beforeinstallprompt',onInstallGesture);
    window.removeEventListener('appinstalled',onAppInstalled);
    chromeOverlay = false;
    clearAddSpace();
    root?.remove();
    root = bubble = spotlight = null;
    guards = [];
  }

  function render(){
    if(!active || !bubble)return;
    const m = exitPrompt ? {
      progress:progress('quick start'),title:'Leave Quick Start?',
      copy:ADD_STAGES.has(stage)
        ? 'You can finish your draft on your own and replay Quick Start from Help.'
        : 'You can keep using Tings and replay Quick Start from Help.',
      back:true,action:'End tour'
    } : model();
    root.dataset.mode = mode;
    root.dataset.coachStage = stage;
    root.dataset.gated = String(m.roam !== true);
    root.dataset.locked = String(Boolean(m.locked));
    root.dataset.keyboard = String(Boolean(m.keyboard));
    root.dataset.pinTop = String(Boolean(m.pinTop));
    root.dataset.exitPrompt = String(Boolean(exitPrompt));
    root.dataset.installDock = m.dock || '';
    root.dataset.chromeOverlay = String(Boolean(chromeOverlay && m.dock));
    root.dataset.handoff = String(Boolean(m.handoff));
    bubble.setAttribute('aria-modal',String(exitPrompt));
    const compact = Boolean(m.compact);
    const stepsHtml = m.steps?.length ? `<ol class="tings-coach-steps${compact ? ' is-compact' : ''}">${m.steps.map((step,index)=>`
        <li>
          <span class="tings-step-glyph"><span class="tings-step-num">${index + 1}</span>${step.icon ? `<i class="${step.icon}" aria-hidden="true"></i>` : ''}</span>
          <span class="tings-step-text">${compact && step.label ? step.label : step.text}</span>
          ${compact && index < m.steps.length - 1 ? '<i class="tings-step-arrow ti ti-arrow-narrow-right" aria-hidden="true"></i>' : ''}
        </li>`).join('')}</ol>` : '';
    const copyHtml = `<p class="tings-coach-copy" id="tings-coach-copy">${m.copy}</p>`;
    const countdownHtml = m.countdown > 0 ? `
      <div class="tings-coach-meter" role="status" aria-live="polite" data-coach-countdown>
        <div class="tings-coach-meter-row">
          <span class="tings-coach-meter-label"><i class="ti ti-download" aria-hidden="true"></i>Starting download in <strong data-coach-countdown-num>${m.countdown}</strong>…</span>
        </div>
        <span class="tings-coach-meter-track" aria-hidden="true"><i data-coach-countdown-bar style="width:${Math.round((m.countdown / 3) * 100)}%"></i></span>
      </div>` : '';
    const downloadHtml = Number.isFinite(m.downloadProgress) ? `
      <div class="tings-coach-meter is-downloading" role="status" aria-live="polite" data-coach-download>
        <div class="tings-coach-meter-row">
          <span class="tings-coach-meter-label"><i class="ti ti-sparkles" aria-hidden="true"></i>Downloading on-device assistant…</span>
          <strong class="tings-coach-meter-pct" data-coach-dl-pct>${m.downloadProgress}%</strong>
        </div>
        <span class="tings-coach-meter-track" aria-hidden="true"><i data-coach-dl-bar style="width:${m.downloadProgress}%"></i></span>
      </div>` : '';
    const chaptersHtml = m.chapters?.length ? `<div class="tings-coach-chapters" role="list">${m.chapters.map(chapter=>`
        <button type="button" class="tings-coach-chapter${chapter.done ? ' is-done' : ''}${chapter.recommended ? ' is-next' : ''}" data-coach-chapter="${chapter.id}" role="listitem">
          <span class="tings-coach-chapter-glyph"><i class="${chapter.icon}" aria-hidden="true"></i></span>
          <span class="tings-coach-chapter-text"><strong>${chapter.title}${chapter.recommended ? '<small>start here</small>' : ''}</strong><em>${chapter.summary}</em></span>
          <span class="tings-coach-chapter-check"><i class="ti ${chapter.done ? 'ti-check' : 'ti-chevron-right'}" aria-hidden="true"></i></span>
        </button>`).join('')}</div>` : '';
    const noteHtml = m.note ? `<p class="tings-coach-note">${m.note}</p>` : '';
    const chromeNudge = m.dock
      ? `<span class="tings-coach-chrome-nudge" aria-hidden="true"><i class="ti ${m.dock === 'bottom' ? 'ti-arrow-up-right' : 'ti-arrow-down-right'}"></i></span>`
      : '';
    bubble.innerHTML = `
      <div class="tings-coach-head">
        <span class="tings-coach-progress" role="progressbar" aria-valuemin="0" aria-valuemax="${m.progress.total}" aria-valuenow="${Math.min(m.progress.now,m.progress.total)}" aria-label="${m.progress.label}"><i style="width:${Math.round(m.progress.fraction * 100)}%"></i></span>
        ${exitPrompt ? '' : `<button type="button" class="tings-coach-skip" data-coach-skip>${mode === 'essentials' ? 'End tour' : 'skip'}</button>`}
      </div>
      <h2 class="tings-coach-title" id="tings-coach-title">${m.title}</h2>
      ${m.handoff ? `<div class="tings-coach-handoff" aria-hidden="true">
        <figure class="tings-handoff-pane is-leave">
          <div class="tings-handoff-browser" aria-hidden="true">
            <span class="tings-handoff-chrome"><i></i><i></i><i></i></span>
            <span class="tings-handoff-x"><i class="ti ti-x"></i></span>
          </div>
          <figcaption><strong>${m.handoff.leave}</strong></figcaption>
        </figure>
        <span class="tings-handoff-arrow" aria-hidden="true"><i class="ti ti-arrow-big-right"></i></span>
        <figure class="tings-handoff-pane is-open">
          <div class="tings-handoff-app" aria-hidden="true"><img src="./favicon.svg" alt=""></div>
          <figcaption><strong>${m.handoff.open}</strong><span>${m.handoff.openWhere}</span></figcaption>
        </figure>
      </div>` : ''}
      ${m.overlayHint ? `<p class="tings-coach-overlay-hint" role="status">${m.overlayHint}</p>` : ''}
      ${compact ? `${stepsHtml}${copyHtml}` : `${copyHtml}${countdownHtml}${downloadHtml}${chaptersHtml}${noteHtml}${stepsHtml}`}
      ${m.hint ? `<p class="tings-coach-hint">${m.hint}</p>` : ''}
      ${(m.back || m.action || m.later) ? `<div class="tings-coach-actions">
        ${m.back ? `<button type="button" class="tings-coach-action secondary" data-coach-back>${exitPrompt ? 'Keep going' : 'Back'}</button>` : ''}
        ${m.later ? `<button type="button" class="tings-coach-action secondary" data-coach-later>${m.later}</button>` : ''}
        ${m.action ? `<button type="button" class="tings-coach-action" data-coach-primary${m.disabled ? ' disabled' : ''}>${m.action}</button>` : ''}
      </div>` : ''}
      ${chromeNudge}`;
    position();
  }

  function setStage(next){
    if(!active || !next || next === stage)return;
    const coachHadFocus = bubble?.contains(document.activeElement);
    if(stage === 'eDetailSummary'){
      summaryCheckToken += 1;
      summaryChecking = false;
      clearSummaryCountdown();
    }
    if(stage === 'eLog' && sheetOpen('value-log-sheet'))discardValueLogSheet();
    // A field edited on the previous step must not carry its keyboard into
    // the next control (frequency, deadline, and duration all accept typing).
    if(mode === 'essentials' && document.activeElement?.matches('input,textarea,[contenteditable="true"]'))document.activeElement.blur();
    stage = next;
    lastAutoRevealed = '';
    if(next !== 'iSteps')setChromeOverlay(false);
    prepareStage(next);
    render();
    if(coachHadFocus && next !== 'eName')focusHeading();
    revealTarget();
  }

  function prepareStage(next){
    if(typeof homeSelectActive === 'function' && homeSelectActive() && typeof homeSelectExit === 'function'){
      try{homeSelectExit();}catch(_){}
    }
    if(next === 'aIntro'){
      // The chapter menu is a clean slate: chapters can end with the detail,
      // settings, overview, or a day-header pill sheet open — all of it
      // closes on return.
      closeGuidedSheet('settings-sheet');
      closeGuidedSheet('overview-sheet');
      closeGuidedSheet('week-sheet');
      closeGuidedDayLogs();
      closeGuidedSheet('detail-sheet');
      closeGuidedSheet('add-sheet');
      closeGuidedSheet('about-sheet');
      closeGuidedSheet('sample-habits-sheet');
      closeGuidedSheet('slipped-sheet');
      closeGuidedSheet('free-time-sheet');
      if(typeof closeSearch === 'function'){try{closeSearch({render:false});}catch(_){}}
      return;
    }
    if(next === 'eAdd'){
      closeGuidedSheet('add-sheet');
      return;
    }
    if(next === 'eName'){
      if(typeof bulkBatchActive === 'function' && bulkBatchActive() && typeof exitBulkBatchMode === 'function'){
        try{exitBulkBatchMode();}catch(_){}
      }
      setTimeout(()=>{if(active && stage === 'eName' && !exitPrompt)$('ting-message')?.focus({preventScroll:true});},70);
      return;
    }
    if(next === 'eSave' && !String($('ting-message')?.value || '').trim()){
      setTimeout(()=>{if(active && stage === 'eSave')setStage('eName');},0);
      return;
    }
    if(next === 'eDetailSummary'){
      if(!sheetOpen('detail-sheet') && trackedIndex() >= 0 && typeof openDetail === 'function')openDetail(trackedIndex());
      if(typeof detailCurrentNav !== 'function' || detailCurrentNav() !== 'summary')showDetailPage('summary');
      initSummaryAssistant();
    }
    if(next === 'eLog'){
      if(typeof closeAllSwipes === 'function'){try{closeAllSwipes();}catch(_){}}
      expandTrackedCardDetails();
      if(!logStepBaselineSet){
        const item = trackedItem();
        lastLogAtStep = Number(item?.lastLog) || 0;
        taskDoneAtStep = Boolean(item?.type === 'task' && typeof isTaskDone === 'function' && isTaskDone(item));
        logStepBaselineSet = true;
      }
    }
    if(next === 'eSwipes' || next === 'aActions'){
      swipedLeft = false;
      swipedRight = false;
      swipePreviewNote = '';
      swipePointerDown = null;
      mouseSwipeDrag = null;
      swipeClosedAt = 0;
      swipeOpenRenderKey = '';
    }
    if(next === 'eHomeCard' || next === 'eSwipes' || next === 'eAssistant'){
      expandTrackedCardDetails();
    }
    if(next === 'eHomeCard' || next === 'eSwipes' || next === 'eHomeGroups' || next === 'eAbout'
      || next === 'aHome' || next === 'aActions' || next === 'aMissed' || next === 'aOpenTime' || next === 'aSearch'){
      if(typeof closeAllSwipes === 'function'){try{closeAllSwipes();}catch(_){}}
      closeGuidedSheet('detail-sheet');
      closeGuidedSheet('overview-sheet');
      closeGuidedSheet('week-sheet');
      closeGuidedDayLogs();
      closeGuidedSheet('settings-sheet');
      closeGuidedSheet('add-sheet');
      closeGuidedSheet('about-sheet');
      // Reverting from the sheet-open step must not close a pill sheet that is
      // still mounting; reconcile will advance once the class is present.
      if(next !== 'aMissed')closeGuidedSheet('slipped-sheet');
      if(next !== 'aOpenTime')closeGuidedSheet('free-time-sheet');
      closeGuidedSheet('sample-habits-sheet');
      if(next === 'aSearch' && typeof closeSearch === 'function'){try{closeSearch({render:false});}catch(_){}}
    }
    if(next === 'eCalendar' || next === 'aCalendar'){
      overviewActivated = false;
      closeGuidedSheet('overview-sheet');
      closeGuidedSheet('week-sheet');
      closeGuidedDayLogs();
      // The search step just opened the search bar, and an open search bar
      // replaces the bottom nav — close it so the calendar button exists.
      if(typeof closeSearch === 'function'){try{closeSearch({render:false});}catch(_){}}
    }
    if(next === 'eOverview' && !overviewShown() && typeof openRememberedCalendar === 'function')openRememberedCalendar();
    if(next === 'iSteps'){
      closeGuidedSheet('overview-sheet');
      closeGuidedSheet('week-sheet');
    }
    if(next === 'aDetailRead' || next === 'aProgressHistory'){
      // Self-sufficient entry: the full-mode detour reaches this stage with no
      // sheet open, so the chapter opens its real detail page here too.
      if(!sheetOpen('detail-sheet')){
        const idx = trackedIndex();
        if(idx >= 0 && typeof openDetail === 'function')openDetail(idx);
      }
      showDetailPage('calendar');
    }
    if(next === 'aGeneralSchedule'){
      document.querySelector('#detail-schedule-view-seg [data-schedule-view="allowed"]')?.click();
    }
    if(next === 'aSchedule' || next === 'aSchedulePreferences' || next === 'aGeneralSchedule' || next === 'aTimesPlaces' || next === 'aOptionRow')showDetailPage('availability');
    if(next === 'aTaskRules')showDetailPage('schedule');
    if(next === 'aTimesPlaces'){
      optionCountAtStep = document.querySelectorAll('.habit-option-row').length;
    }
    if(next === 'aTimesPlaces' || next === 'aOptionRow'){
      const optionsDisc = $('detail-options-disclosure');
      if(optionsDisc)optionsDisc.open = true;
    }
    if(next === 'aHistoryPlans')showDetailPage('calendar');
    if(next === 'aEffort'){
      breakableAtStep = $('detail-breakable')?.getAttribute('aria-pressed') ?? null;
    }
    if(next === 'aEffort' || next === 'aScheduleOrder')showDetailPage('effort');
    if(next === 'aEffortTools')showDetailPage('tracking');
    if(next === 'aIdentity')showDetailPage('identity');
    if(next === 'aLifecycle'){
      showDetailPage('actions');
      // Always teach the pin from off: a Ting pinned in an earlier tour would
      // otherwise face a step whose tap un-pins and completes nothing. The
      // flip is staged form state — discarded unless the user saves.
      const pin = $('detail-pinned');
      if(pin)pin.setAttribute('aria-pressed','false');
      lifecyclePinStart = false;
    }
    if(next === 'aWeatherAttach'){
      if(sheetOpen('weather-manager-sheet') && typeof closeWeatherManager === 'function')closeWeatherManager();
      closeGuidedSheet('settings-sheet');
      if(!sheetOpen('detail-sheet')){
        const idx = trackedIndex();
        if(idx >= 0 && typeof openDetail === 'function')openDetail(idx);
      }
      showDetailPage('weather');
      const weatherDisc = $('detail-weather-disclosure');
      if(weatherDisc)weatherDisc.open = true;
      setTimeout(()=>{
        if(active && stage === 'aWeatherAttach'){
          $('detail-weather-profile')?.scrollIntoView({block:'center',behavior:'auto'});
          queuePosition();
        }
      },120);
    }
    if(next === 'aOverviewTools')closeGuidedDayLogs();
    if(SETTINGS_STAGES.has(next)){
      if(!sheetOpen('settings-sheet'))openSettings();
      if(next === 'aWeather'){
        weatherCountAtStep = document.querySelectorAll('.weather-profile-card').length;
      }
      if(next === 'aOptimizerToggle'){
        optimizerValueAtOptimizerStep = Boolean(settings().agendaOptimizer);
      }
      if((next === 'aWeather' || next === 'aWeatherRule') && typeof openWeatherManager === 'function'){
        if(!sheetOpen('weather-manager-sheet'))openWeatherManager();
        if(next === 'aWeather')weatherCountAtStep = document.querySelectorAll('.weather-profile-card').length;
      }else if(sheetOpen('weather-manager-sheet') && typeof closeWeatherManager === 'function'){
        closeWeatherManager();
      }
      const settingsTargets = {
        eMinimal:'[data-setting-toggle="minimalMode"]',aFullMode:'[data-setting-toggle="minimalMode"]',aLocations:'#settings-locations-head',aBusy:'#settings-blocked-head',
        // Scroll the actual required action into view. On a shorter viewport,
        // centering the section header can leave the add button just below the
        // fold, temporarily turning a required step into an unguided one.
        aWeather:'#weather-profile-add',aWeatherRule:'.weather-profile-card .weather-rule',aPrayer:'#settings-prayer-head',aSettingsDisplay:'[data-setting-toggle="minimalMode"]',
        aCards:'#settings-cards-head',aDefaults:'#settings-defaults-head',aAppearance:'#settings-appearance-head',
        aReminders:'#settings-reminders-head',aOptimizer:'#settings-advanced-head',aOptimizerToggle:'[data-setting-toggle="agendaOptimizer"],[data-ui-toggle="agendaOptimizer"]',
        aBackup:'#backup-export',aCalendarImport:'#settings-calendar-head',aShare:'#settings-agenda-head',aCleanup:'#settings-cleanup-head'
      };
      // aOptimizer asks the user to open the Advanced section themselves, so
      // keep it collapsed on entry instead of pre-opening it.
      const keepCollapsed = next === 'aOptimizer';
      setTimeout(()=>{if(active && stage === next)showSettingsTarget(settingsTargets[next],{keepCollapsed});},80);
    }
  }

  // Entering a chapter from the menu. Detail-surface chapters need a sheet the
  // menu does not open: stage first, then prepareStage() opens it —
  // reconcile() keys sheet allowances off the current stage, so the detail
  // sheet must never appear while the menu stage (empty allowlist) is active.
  function startChapter(id){
    const chapter = ADVANCED_CHAPTERS.find(item=>item.id === id);
    if(!chapter || !habits().length)return;
    activeChapter = id;
    let stages = chapterStages(chapter);
    if(!stages.length)return;
    setStage(stages[0]);
  }

  function showDetailPage(key){
    const forStage = stage;
    setTimeout(()=>{
      if(!active || stage !== forStage)return;
      const page = document.querySelector(`.detail-page[data-detail-nav="${key}"]`);
      page?.querySelectorAll('details').forEach(el=>el.open = true);
      if(typeof scrollDetailToNav === 'function')scrollDetailToNav(key,'auto');
      setTimeout(()=>{
        if(!active || stage !== forStage)return;
        revealTarget();
        queuePosition();
      },90);
    },40);
  }

  function showSettingsTarget(selector,opts = {}){
    const target = document.querySelector(selector);
    if(!target)return;
    const head = target.matches('.settings-collapse-head') ? target : target.closest('.settings-collapsible')?.querySelector('.settings-collapse-head');
    document.querySelectorAll('#settings-sheet .settings-collapse-head').forEach(other=>{
      const body = $(other.dataset.collapseTarget);
      const opening = !opts.keepCollapsed && other === head;
      if(body)body.hidden = !opening;
      other.setAttribute('aria-expanded',String(opening));
    });
    target.scrollIntoView({block:'center',behavior:'auto'});
    setTimeout(queuePosition,80);
  }

  // A gated step is only legible when its target is on screen; keyboard steps
  // let the focused input drive the layout instead.
  function revealTarget(){
    const m = model();
    if(m.keyboard || m.roam === true || !m.target)return;
    const el = firstTarget(m.target);
    if(!el)return;
    const rect = el.getBoundingClientRect();
    const view = coachViewport();
    const top = view.top;
    const bottom = top + view.height;
    if(rect.bottom <= top || rect.top >= bottom){
      el.scrollIntoView({block:'center',behavior:'auto'});
      setTimeout(queuePosition,80);
    }
  }

  // ─── Advanced coach demo state ─────────────────────────────────────────────
  // Every advanced coach run gets a clean, predictable demo dataset so that
  // capability probes (dropped pill, free pill, search) are always satisfied.
  // The real data is snapshotted and restored when the coach ends.

  const DEMO_SNAPSHOT_KEYS = ['tings_v2','tings_app_settings_v2','tings_today_suggested_v1','tings_weather_cache_v1','tings_calendar_view_v1'];

  function primeAdvancedDemoState(){
    // Background maintenance must not persist normalized settings while this
    // temporary sandbox is mounted; restoration is intentionally byte-exact.
    globalThis._coachDataIsolationActive = true;
    // 1. Snapshot existing data.
    advancedDemoSnapshot = {};
    DEMO_SNAPSHOT_KEYS.forEach(k=>{
      try{advancedDemoSnapshot[k] = localStorage.getItem(k);}catch(_){advancedDemoSnapshot[k] = null;}
    });

    // 2. Build demo habits that cover every feature the coach teaches.
    const now = Date.now();
    const todayIso = (()=>{
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();
    const yesterdayIso = (()=>{
      const d = new Date(Date.now() - 86400000);
      return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
    })();

    // Demo habit: used for the schedule and progress chapters.
    const demoHabit = {
      hid: DEMO_HID,
      name: 'Morning Run (demo)',
      type: 'keepup',
      target: 1,
      durationMinutes: 30,
      breakable: false,
      priority: 2,
      pinned: false,
      emoji: '🏃',
      topics: ['fitness'],
      anywhereAllowed: false,
      locationIds: ['coach-park'],
      logs: [
        {ts: now - 2 * 86400000, kind: 'actual', value: 1}
      ]
    };

    // Missed demo habit: will be visible as a dropped pill.
    // The pill only counts true misses, so this habit must have been due
    // today (keepup, logged 2 days ago, target 1) with today's window already
    // closed. That keeps it out of todayHids / agendaMap without pretending
    // it was never eligible today. The snap.hids seed then surfaces it.
    const missedHabit = {
      hid: DEMO_MISSED_HID,
      name: 'Hydration check (demo)',
      type: 'keepup',
      target: 1,
      durationMinutes: 5,
      breakable: false,
      priority: 1,
      pinned: false,
      emoji: '💧',
      topics: ['health'],
      allowedTimeStart: 0,
      allowedTimeEnd: 1,
      logs: [
        {ts: now - 2 * 86400000, kind: 'actual', value: 1}
      ]
    };

    // Extra habits so the search control becomes active (needs >=10 items).
    const extras = [];
    const extraNames = [
      ['📚','Reading','learn'],['🧘','Meditation','wellness'],['🚶','Walk','fitness'],
      ['✍️','Journaling','reflect'],['🎸','Guitar','creative'],['🌿','Garden','nature'],
      ['🍳','Cook dinner','food'],['💊','Vitamins','health'],['🤸','Stretch','fitness'],
      ['😴','Sleep by 11','wellness'],['📝','Plan tomorrow','productivity'],['🧹','Tidy up','home']
    ];
    extraNames.forEach(([emoji, label, topic],i)=>{
      extras.push({
        hid:`__coach_extra_${i}__`,
        name:`${label} (demo)`,
        type:'keepup', target:1, durationMinutes:20, breakable:false, priority:1,
        pinned:false, emoji, topics:[topic],
        logs:[{ts: now - (i % 3 + 1) * 86400000, kind:'actual', value:1}]
      });
    });

    // Completed demo task: guarantees Search stays available even on narrow
    // viewports or late at night when fewer than 10 cards fit in Today.
    const doneTask = {
      hid: '__coach_demo_done__',
      name: 'Send invite (demo)',
      type: 'task',
      durationMinutes: 10,
      breakable: false,
      priority: 2,
      pinned: false,
      emoji: '✅',
      topics: ['home'],
      logs: [
        {ts: now - 3600000, kind: 'actual', value: 1}
      ]
    };

    const demoHabits = [demoHabit, missedHabit, doneTask, ...extras];

    // 3. Merge into existing habits (keep real data if present; prepend demo).
    let existingHabits = [];
    try{
      const raw = localStorage.getItem('tings_v2');
      if(raw){const parsed = JSON.parse(raw); existingHabits = Array.isArray(parsed) ? parsed : (parsed?.habits || []);}
    }catch(_){}
    // Remove any stale demo habits from prior runs.
    const cleanedExisting = existingHabits.filter(h=>!String(h?.hid||'').startsWith('__coach_'));
    const merged = [...demoHabits, ...cleanedExisting];
    try{localStorage.setItem('tings_v2', JSON.stringify(merged));}catch(_){}

    // 4. Seed tings_today_suggested_v1 so the dropped pill renders reliably.
    //    attachDroppedIndicator checks three sources:
    //    (a) _droppedDayBaseline.hids (from prevProjection on yesterday's snap)
    //    (b) snap.hids map (hid → {name, first}) for today's suggested set
    //    (c) overdue work that isMissedOccurrence accepts
    //
    //    We use (b): seed snap.hids with the missed demo hid.  The function
    //    adds it to droppedMap if it is not in currentSet (not in today's
    //    rendered list) and isMissedOccurrence is true. The closed window
    //    makes it overdue rather than upcoming, so it stays a true miss.
    const todaySuggested = {
      day: todayIso,
      hids: {
        [DEMO_MISSED_HID]: {name: '\ud83d\udca7 Hydration check (demo)', first: Date.now() - 3600000}
      },
      projection: null,
      prevProjection: {day: yesterdayIso, hids: [DEMO_MISSED_HID]}
    };
    try{localStorage.setItem('tings_today_suggested_v1', JSON.stringify(todaySuggested));}catch(_){}

    // 5. Ensure the demo has places, a city, and a clean weather-profile slate.
    // All of it is restored byte-for-byte when the coach closes.
    let existingSettings = {};
    try{
      const raw = localStorage.getItem('tings_app_settings_v2');
      if(raw)existingSettings = JSON.parse(raw) || {};
    }catch(_){}
    const demoLocations = [
      {id:'coach-home',name:'Home (demo)',address:'',lat:40.7128,lng:-74.0060,radiusM:100},
      {id:'coach-park',name:'Park (demo)',address:'',lat:40.7195,lng:-74.0020,radiusM:100}
    ];
    const existingLocations = Array.isArray(existingSettings.locations) ? existingSettings.locations : [];
    existingSettings = {
      ...existingSettings,
      homeCityName:existingSettings.homeCityName || 'New York',
      homeCityLat:Number.isFinite(existingSettings.homeCityLat) ? existingSettings.homeCityLat : 40.7128,
      homeCityLng:Number.isFinite(existingSettings.homeCityLng) ? existingSettings.homeCityLng : -74.0060,
      locations:[...demoLocations,...existingLocations.filter(loc=>loc && !demoLocations.some(demo=>demo.id === loc.id))],
      lastKnownLocationId:'coach-home',
      weatherProfiles:[]
    };
    try{localStorage.setItem('tings_app_settings_v2', JSON.stringify(existingSettings));}catch(_){}
    // Keep the Calendar chapter anchored on Overview even if the user last used Week view.
    try{localStorage.setItem('tings_calendar_view_v1', 'overview');}catch(_){}

    // 6. Reload app data from the just-written localStorage so the UI reflects
    //    the demo state immediately. Bump plannerDataRevision so cached agenda
    //    keys cannot return the user's pre-demo list, then render and sync nav.
    try{
      if(typeof bumpPlannerDataRevision === 'function')bumpPlannerDataRevision();
      if(typeof loadSortSettings === 'function')sortSettings = loadSortSettings();
      if(typeof render === 'function')render();
      if(typeof updateSortButton === 'function')updateSortButton(false);
    }catch(_){}

    // 7. Set trackedHid so detail-surface chapters open the demo item.
    trackedHid = DEMO_HID;
  }

  function restoreAdvancedDemoState(){
    if(!advancedDemoSnapshot)return;
    DEMO_SNAPSHOT_KEYS.forEach(k=>{
      try{
        if(advancedDemoSnapshot[k] === null){localStorage.removeItem(k);}
        else{localStorage.setItem(k, advancedDemoSnapshot[k]);}
      }catch(_){}
    });
    advancedDemoSnapshot = null;
    globalThis._coachDataIsolationActive = false;
    globalThis._coachDataIsolationUntil = Date.now() + 5000;
    try{
      if(typeof bumpPlannerDataRevision === 'function')bumpPlannerDataRevision();
      if(typeof loadSortSettings === 'function')sortSettings = loadSortSettings();
    }catch(_){}
    // Reload app data from restored snapshot on the next tick so the coach
    // unmount completes first (avoids MutationObserver re-entrancy).
    setTimeout(()=>{try{if(typeof render === 'function')render();}catch(_){}}, 0);
  }

  function finish(value = 'done'){
    remember(value);
    // Leaving Quick Start hands control back to the app in place, including
    // any open editor and unsaved draft.
    if(mode === 'essentials' && value === 'skipped'){unmount();return;}
    if(mode === 'advanced'){
      restoreAdvancedDemoState();
      closeGuidedSheet('settings-sheet');
    }
    closeGuidedSheet('sample-habits-sheet');
    closeGuidedSheet('about-sheet');
    closeGuidedSheet('settings-sheet');
    closeGuidedSheet('slipped-sheet');
    closeGuidedSheet('free-time-sheet');
    closeGuidedSheet('overview-sheet');
    closeGuidedSheet('week-sheet');
    closeGuidedDayLogs();
    unmount();
  }

  function goBack(){
    if(exitPrompt){showExitPrompt(false);return;}
    const back = model().back;
    if(!back)return;
    if(stage === 'eDetailSummary' && back === 'summaryTab'){
      showDetailPage('summary');
      render();
      return;
    }
    if(stage === 'eOverview' && back === 'overviewSheet'){
      closeGuidedDayLogs();
      render();
      return;
    }
    if(stage === 'eLog' && sheetOpen('value-log-sheet')){
      discardValueLogSheet();
      return;
    }
    if(stage === 'eConditions'){
      if(sheetOpen('location-picker-sheet')){
        const searchBack = $('picker-search-back');
        if(hasBox(searchBack))searchBack.click();
        else $('picker-cancel')?.click();
        render();
        return;
      }
      if(sheetOpen('weather-manager-sheet') && typeof closeWeatherManager === 'function'){
        closeWeatherManager();
        render();
        return;
      }
      if(sheetOpen('locations-manager-sheet') && typeof closeLocationsManager === 'function'){
        closeLocationsManager();
        render();
        return;
      }
      if(sheetOpen('settings-sheet')){
        if(typeof closeSettingsSheet === 'function')closeSettingsSheet();
        else closeGuidedSheet('settings-sheet');
        render();
        return;
      }
    }
    if(back === 'eAbout')closeGuidedSheet('settings-sheet');
    if(back === 'aMissed')closeGuidedSheet('slipped-sheet');
    if(back === 'aOpenTime')closeGuidedSheet('free-time-sheet');
    if(back === 'aSearch' && typeof closeSearch === 'function'){
      try{closeSearch({render:false});}catch(_){}
    }
    if((back === 'eCalendar' || back === 'aCalendar' || back === 'eOverview' || back === 'aOverview')
      && (sheetOpen('overview-sheet') || sheetOpen('week-sheet') || overviewActivated || sheetOpen('day-logs-sheet'))){
      closeGuidedDayLogs();
      if(back === 'eCalendar' || back === 'aCalendar'){
        closeGuidedSheet('overview-sheet');
        closeGuidedSheet('week-sheet');
      }
    }
    setStage(back);
  }

  function focusHeading(){
    const heading = $('tings-coach-title');
    if(!heading)return;
    heading.tabIndex = -1;
    heading.focus({preventScroll:true});
  }

  function showExitPrompt(show){
    exitPrompt = show;
    if(show)clearSummaryCountdown();
    document.activeElement?.blur();
    render();
    if(show)bubble?.querySelector('[data-coach-back]')?.focus({preventScroll:true});
    else bubble?.querySelector('[data-coach-skip]')?.focus({preventScroll:true});
  }

  function disarmSkip(){
    clearTimeout(skipArmTimer);
    skipArmTimer = 0;
    const btn = bubble?.querySelector('[data-coach-skip]');
    if(btn){
      btn.classList.remove('is-armed');
      delete btn.dataset.armed;
      btn.textContent = 'skip';
    }
  }

  function onCoachClick(event){
    // Coach-internal taps (bubble buttons, guards, shade) never reach app-level
    // document click handlers. On wide tiers the pane click-away would
    // otherwise unmount the detail the tour just mounted, since the bubble is
    // not a .sheet-wrap — the chapter tap undid itself one tick later. The
    // coach's own document listener is capture-phase, so it still sees real
    // control taps inside the spotlight hole; those never pass through here.
    event.stopPropagation();
    if(event.target.closest('[data-coach-guard]')){blockTap();return;}
    const skip = event.target.closest('[data-coach-skip]');
    if(skip){
      if(mode === 'essentials'){showExitPrompt(true);return;}
      // Ending a tour is a two-tap action so a stray tap cannot discard it.
      if(skip.dataset.armed){disarmSkip();finish('skipped');return;}
      skip.dataset.armed = '1';
      skip.classList.add('is-armed');
      skip.textContent = 'tap again to end';
      clearTimeout(skipArmTimer);
      skipArmTimer = setTimeout(disarmSkip,2500);
      return;
    }
    if(event.target.closest('[data-coach-back]')){goBack();return;}
    const chapterBtn = event.target.closest('[data-coach-chapter]');
    if(chapterBtn){startChapter(chapterBtn.dataset.coachChapter);return;}
    if(event.target.closest('[data-coach-later]')){
      const laterModel = model();
      if(laterModel.laterCommand === 'stopAutoDownload'){
        summaryDownloadDeclined = true;
        clearSummaryCountdown();
        render();
        return;
      }
      if(laterModel.laterCommand === 'finish'){finish();return;}
      if(laterModel.laterCommand === 'startEssentials'){
        if(mode === 'install')remember('done');
        unmount();
        window.TingsCoach.start({kind:'essentials',force:true});
        return;
      }
      const later = laterModel.next;
      if(later)setStage(later);
      else finish('skipped');
      return;
    }
    const primary = event.target.closest('[data-coach-primary]');
    if(!primary || primary.disabled)return;
    if(exitPrompt){finish('skipped');return;}
    const m = model();
    // Commands run before the plain next-hop: a step with both (the install
    // step) uses the command for its primary and next for the later escape.
    if(m.command === 'finish'){finish();return;}
    if(m.command === 'nameDone'){
      const input = $('ting-message');
      if(!String(input?.value || '').trim()){input?.focus();return;}
      input.blur();
      advanceFrom('eName','eKind',60);
      return;
    }
    if(m.command === 'kindDone'){
      const kind = addKind();
      setStage(kind === 'event' ? 'eEvent' : kind === 'task' ? 'eTask' : 'eRhythm');
      return;
    }
    if(m.command === 'rhythmDone'){
      if(document.activeElement?.matches('#ting-times,#ting-days'))document.activeElement.blur();
      setStage(addUsesConditions() ? 'eConditions' : 'eSave');
      return;
    }
    if(m.command === 'eventDone'){
      if(validateAppointmentFields('add-appt'))setStage('eSave');
      else blockTap();
      return;
    }
    if(m.command === 'conditionsPlace'){document.activeElement?.blur();$('picker-save')?.click();return;}
    if(m.command === 'conditionsReturn'){
      document.activeElement?.blur();
      if(sheetOpen('weather-manager-sheet') && typeof closeWeatherManager === 'function')closeWeatherManager();
      else if(sheetOpen('locations-manager-sheet') && typeof closeLocationsManager === 'function')closeLocationsManager();
      else if(typeof closeSettingsSheet === 'function')closeSettingsSheet();
      else closeGuidedSheet('settings-sheet');
      render();
      return;
    }
    if(m.command === 'installNow'){
      // Show the browser's native install sheet; a declined or failed prompt
      // falls back to the manual per-platform steps on the same stage.
      Promise.resolve()
        .then(()=>typeof tingsPromptInstall === 'function' ? tingsPromptInstall() : false)
        .then(accepted=>{
          if(!active)return;
          if(accepted)setStage('iNext');
          else{installDismissed = true;render();}
        })
        .catch(()=>{
          if(active){installDismissed = true;render();}
        });
      return;
    }
    if(m.command === 'essentialsHome'){
      clearSummaryCountdown();
      // Preserve any manual detail adjustment if the user visited another tab.
      const saveBtn = $('detail-save');
      if(saveBtn && !saveBtn.disabled){
        try{saveBtn.click();}catch(_){}
      }
      closeGuidedSheet('detail-sheet');
      setStage('eHomeCard');
      return;
    }
    if(m.command === 'startEssentials'){
      if(mode === 'install')remember('done');
      unmount();
      window.TingsCoach.start({kind:'essentials',force:true});
      return;
    }
    if(m.command === 'chapterDone'){
      const chapter = advancedChapter();
      if(chapter)markChapterDone(chapter.id);
      setStage('aIntro');
      return;
    }
    if(m.next)setStage(m.next);
  }

  function onGuardPointer(event){
    if(!event.target.closest('[data-coach-guard]'))return;
    event.preventDefault();
    event.stopPropagation();
    blockTap();
  }

  function onGuardWheel(event){
    if(!event.target.closest('[data-coach-guard]'))return;
    event.preventDefault();
  }

  function pulsePrimary(){
    const primary = bubble?.querySelector('[data-coach-primary]');
    if(!primary || primary.disabled)return;
    primary.classList.remove('is-nudged');
    void primary.offsetWidth;
    primary.classList.add('is-nudged');
    clearTimeout(nudgeTimer);
    nudgeTimer = setTimeout(()=>primary.classList.remove('is-nudged'),420);
  }

  function pulseSpotlight(){
    if(!spotlight)return;
    spotlight.classList.remove('is-pulsing');
    void spotlight.offsetWidth;
    spotlight.classList.add('is-pulsing');
    clearTimeout(spotlightPulseTimer);
    spotlightPulseTimer = setTimeout(()=>spotlight?.classList.remove('is-pulsing'),460);
  }

  // Locked (required-action) steps warn on outside taps; showcase steps gently
  // pulse the primary button so tapping a shielded card or background never
  // feels frozen or silently broken.
  function blockTap(){
    if(!bubble || exitPrompt)return;
    const m = model();
    if(!m.locked){
      pulsePrimary();
      if(m.interactiveTarget)pulseSpotlight();
      return;
    }
    const hint = bubble.querySelector('.tings-coach-hint');
    if(hint){
      hint.classList.add('is-warning');
      if(m.action && m.disabled){
        hint.textContent = stage === 'eName'
          ? 'Type a name first'
          : stage === 'eConditions'
            ? 'Pick a weather rule or place first'
            : 'Complete the highlighted field first';
      }else if(m.action){
        hint.textContent = `Adjust the highlighted control, or tap ${m.action}`;
      }else{
        hint.textContent = 'Tap the highlighted control to continue';
      }
    }
    pulseSpotlight();
    if(m.action)pulsePrimary();
    bubble.classList.remove('is-blocked');
    void bubble.offsetWidth;
    bubble.classList.add('is-blocked');
    clearTimeout(blockedTimer);
    blockedTimer = setTimeout(()=>bubble?.classList.remove('is-blocked'),260);
  }

  function onFocusChange(){
    if(!active)return;
    if(stage === 'eDetailSummary'){
      requestAnimationFrame(()=>{
        if(active && stage === 'eDetailSummary'){
          reconcile();
          queuePosition();
        }
      });
      return;
    }
    queuePosition();
  }

  function advanceFrom(from,next,delay,check){
    setTimeout(()=>{
      if(!active || exitPrompt || stage !== from)return;
      if(check && !check())return;
      setStage(next);
    },delay);
  }

  function applyMouseSwipeFrame(drag,clamped,activeActions,inactiveActions,reveal){
    const pad = typeof SWIPE_CORNER_PAD === 'number' ? SWIPE_CORNER_PAD : 18;
    drag.card.style.transition = 'none';
    if(activeActions)activeActions.style.transition = 'none';
    if(inactiveActions)inactiveActions.style.transition = 'none';
    drag.card.style.transform = `translateX(${clamped}px)`;
    const pct = reveal ? Math.min(1,Math.abs(clamped) / reveal) : 0;
    if(activeActions){
      activeActions.style.width = `${Math.abs(clamped) + pad}px`;
      activeActions.style.pointerEvents = pct > 0.2 ? 'auto' : 'none';
    }
    if(inactiveActions){
      inactiveActions.style.width = '0';
      inactiveActions.style.pointerEvents = 'none';
      inactiveActions.inert = true;
    }
  }

  function onDocumentPointerDown(event){
    if(!active || !isSwipePreviewStage() || event.target.closest('#tings-coach'))return;
    const row = event.target.closest?.('.swipe-row');
    if(!row)return;
    swipePointerDown = {
      id:event.pointerId,
      x:event.clientX,
      y:event.clientY,
      row,
      wasOpen:Boolean(row.dataset.swipeOpen),
      type:event.pointerType
    };
    if(event.pointerType !== 'mouse' || event.button !== 0)return;
    if(event.target.closest('.swipe-actions'))return;
    const card = row.querySelector('.ting-card');
    if(!card || !event.target.closest('.ting-card'))return;
    mouseSwipeDrag = {
      id:event.pointerId,
      row,
      card,
      leftActions:row.querySelector('.swipe-actions-left'),
      rightActions:row.querySelector('.swipe-actions-right'),
      startX:event.clientX,
      startY:event.clientY,
      dx:0,
      moved:false,
      startedOpen:Boolean(row.dataset.swipeOpen)
    };
  }

  function onDocumentPointerMove(event){
    if(!mouseSwipeDrag || event.pointerId !== mouseSwipeDrag.id)return;
    const drag = mouseSwipeDrag;
    const ddx = event.clientX - drag.startX;
    const ddy = event.clientY - drag.startY;
    if(!drag.moved && (Math.abs(ddx) < 8 || Math.abs(ddy) > Math.abs(ddx)))return;
    event.preventDefault();
    if(drag.startedOpen){
      if(Math.abs(ddx) > 12){
        if(typeof closeAllSwipes === 'function')closeAllSwipes();
        drag.moved = true;
        drag.dx = 0;
      }
      return;
    }
    drag.moved = true;
    drag.dx = ddx;
    const activeActions = ddx > 0 ? drag.leftActions : drag.rightActions;
    const inactiveActions = ddx > 0 ? drag.rightActions : drag.leftActions;
    const reveal = typeof swipeRevealWidth === 'function' ? swipeRevealWidth(drag.row,activeActions) : 0;
    if(!reveal){
      drag.card.style.transition = 'none';
      drag.card.style.transform = '';
      return;
    }
    const clamped = Math.max(-reveal,Math.min(reveal,ddx));
    applyMouseSwipeFrame(drag,clamped,activeActions,inactiveActions,reveal);
  }

  function onDocumentPointerUp(event){
    if(mouseSwipeDrag && event.pointerId === mouseSwipeDrag.id){
      const drag = mouseSwipeDrag;
      mouseSwipeDrag = null;
      if(drag.moved){
        drag.card.dataset.ignoreClickUntil = String(Date.now() + 400);
        if(!drag.startedOpen){
          const dir = drag.dx > 0 ? 1 : -1;
          const activeActions = dir > 0 ? drag.leftActions : drag.rightActions;
          const inactiveActions = dir > 0 ? drag.rightActions : drag.leftActions;
          const reveal = typeof swipeRevealWidth === 'function' ? swipeRevealWidth(drag.row,activeActions) : 0;
          const threshold = typeof SWIPE_THRESHOLD === 'number' ? SWIPE_THRESHOLD : 48;
          const snap = reveal > 0 && Math.abs(drag.dx) > Math.min(threshold,reveal * 0.55);
          const snapTrans = typeof SNAP_TRANSITION === 'string' ? SNAP_TRANSITION : 'transform 200ms ease';
          const widthTrans = typeof WIDTH_TRANSITION === 'string' ? WIDTH_TRANSITION : 'width 200ms ease';
          const pad = typeof SWIPE_CORNER_PAD === 'number' ? SWIPE_CORNER_PAD : 18;
          drag.card.style.transition = snapTrans;
          if(activeActions)activeActions.style.transition = widthTrans;
          if(inactiveActions)inactiveActions.style.transition = widthTrans;
          if(snap){
            drag.card.style.transform = `translateX(${dir * reveal}px)`;
            if(activeActions){
              activeActions.style.width = `${reveal + pad}px`;
              activeActions.style.pointerEvents = 'auto';
              activeActions.inert = false;
            }
            if(inactiveActions){
              inactiveActions.style.width = '0';
              inactiveActions.style.pointerEvents = 'none';
              inactiveActions.inert = true;
            }
            if(typeof swipeOpenCard !== 'undefined')swipeOpenCard = drag.card;
            drag.row.dataset.swipeOpen = String(dir);
          }else if(typeof closeAllSwipes === 'function'){
            closeAllSwipes();
          }
        }
        swipePointerDown = null;
        return;
      }
    }
    if(active && isSwipePreviewStage() && !event.target.closest('#tings-coach')){
      const card = event.target.closest?.('.ting-card');
      const row = card?.closest?.('.swipe-row');
      if(card && row && !event.target.closest('.swipe-actions') && !event.target.closest('.pulse-btn')){
        const wasOpen = Boolean(row.dataset.swipeOpen || (swipePointerDown && swipePointerDown.wasOpen));
        const dist = swipePointerDown && swipePointerDown.id === event.pointerId
          ? Math.hypot(event.clientX - swipePointerDown.x,event.clientY - swipePointerDown.y) : 0;
        if(!wasOpen && dist <= 10){
          event.stopImmediatePropagation();
          card.dataset.ignoreClickUntil = String(Date.now() + 400);
          swipePreviewNote = 'Swipe sideways on the card, or tap Next';
          if(!setCoachHint(swipePreviewNote))render();
          pulsePrimary();
        }else if(wasOpen && dist <= 10){
          swipeClosedAt = Date.now();
        }
      }
    }
    swipePointerDown = null;
  }

  function onDocumentPointerCancel(event){
    if(mouseSwipeDrag && event.pointerId === mouseSwipeDrag.id){
      if(mouseSwipeDrag.moved && typeof closeAllSwipes === 'function')closeAllSwipes();
      mouseSwipeDrag = null;
    }
    swipePointerDown = null;
  }

  function onDocumentClick(event){
    if(!active || event.target.closest('#tings-coach'))return;
    if(isSwipePreviewStage()){
      const swipeBtn = event.target.closest('.swipe-action');
      if(swipeBtn){
        if(swipeBtn.dataset.action !== 'swipe-more'){
          event.preventDefault();
          event.stopImmediatePropagation();
          swipePreviewNote = swipeActionPreviewCopy(swipeBtn.dataset.action);
          if(!setCoachHint(swipePreviewNote))render();
          pulsePrimary();
        }
        return;
      }
      const pulseBtn = event.target.closest('.pulse-btn');
      if(pulseBtn){
        const row = pulseBtn.closest('.swipe-row');
        if(!row?.dataset.swipeOpen){
          event.preventDefault();
          event.stopImmediatePropagation();
          swipePreviewNote = stage === 'eSwipes' && logStepApplies()
            ? 'Swipe sideways on the card — tapping to log comes next'
            : 'Swipe sideways on the card, or tap Next';
          if(!setCoachHint(swipePreviewNote))render();
          pulsePrimary();
        }
        return;
      }
      const card = event.target.closest('.ting-card');
      if(card && !card.closest('.swipe-row')?.dataset.swipeOpen){
        event.preventDefault();
        event.stopImmediatePropagation();
        if(Number(card.dataset.ignoreClickUntil || 0) > Date.now() || Date.now() - swipeClosedAt < 450)return;
        swipePreviewNote = 'Swipe sideways on the card, or tap Next';
        if(!setCoachHint(swipePreviewNote))render();
        pulsePrimary();
        return;
      }
    }
    if(stage === 'eOverview' && !exitPrompt && event.target.closest('#overview-create')){
      event.preventDefault();
      event.stopImmediatePropagation();
      pulsePrimary();
      return;
    }
    if(stage === 'eAdd' && event.target.closest('#open-add,#bar-open-add'))advanceFrom('eAdd','eName',50,()=>sheetOpen('add-sheet'));
    if(stage === 'eSave' && event.target.closest('#do-save')){
      setTimeout(reconcile,90);
      setTimeout(reconcile,350);
    }
    if((stage === 'eCalendar' || stage === 'aCalendar') && event.target.closest('#open-overview,#bar-open-overview')){
      overviewActivated = true;
      advanceFrom(stage,stage === 'eCalendar' ? 'eOverview' : 'aOverview',80,()=>overviewShown());
    }
    if(stage === 'eAbout' && event.target.closest('#open-about,#bar-open-about')){
      advanceFrom('eAbout','eMinimal',50,()=>sheetOpen('settings-sheet'));
    }
    if(stage === 'aFullMode' && event.target.closest('[data-setting-toggle="minimalMode"]'))setTimeout(reconcile,120);
    // Advanced locked steps advance the tour when the real control is used.
    // Delays let the app finish its own reaction (sheet open, page scroll)
    // before the spotlight moves, so the next stage describes what is on
    // screen rather than what is still animating.
    if(stage === 'aDetailRead' && event.target.closest('.detail-page-tab[aria-label="when & where"]')){
      advanceFrom('aDetailRead','aSchedule',360);
    }
    if(stage === 'aSchedule' && event.target.closest('#detail-weekday-chips .schedule-chip')){
      advanceFrom('aSchedule','aSchedulePreferences',120);
    }
    if(stage === 'aSchedulePreferences' && event.target.closest('#detail-schedule-view-seg [data-schedule-view="preferred"]')){
      advanceFrom('aSchedulePreferences','aGeneralSchedule',150);
    }
    if(stage === 'aTimesPlaces' && event.target.closest('#detail-habit-option-add')){
      advanceFrom('aTimesPlaces','aOptionRow',150);
    }
    if(stage === 'aOptionRow' && event.target.closest('.habit-option-row [data-time-mode="relative"]')){
      advanceFrom('aOptionRow','aTaskRules',150);
    }
    if(stage === 'aProgressHistory' && event.target.closest('[data-detail-viz="gaps"]')){
      advanceFrom('aProgressHistory','aHistoryPlans',150);
    }
    if(stage === 'aEffort' && event.target.closest('#detail-breakable')){
      advanceFrom('aEffort','aEffortTools',120);
    }
    if(stage === 'aIdentity' && event.target.closest('#detail-emoji-preview')){
      advanceFrom('aIdentity','aLifecycle',150);
    }
    if(stage === 'aMissed' && event.target.closest('.dropped-pill')){
      advanceFrom('aMissed','aMissedList',150,()=>sheetOpen('slipped-sheet'));
    }
    if(stage === 'aOpenTime' && event.target.closest('.free-pill')){
      advanceFrom('aOpenTime','aOpenStrip',150,()=>sheetOpen('free-time-sheet'));
    }
    // $ takes a bare id — $('#open-search') would look up an element whose id
    // is literally "#open-search" and never find it.
    if(stage === 'aSearch' && !$('open-search')?.disabled && event.target.closest('#open-search,#bar-open-search')){
      advanceFrom('aSearch','aSearchTools',120);
    }
    if(stage === 'aOverview' && calDayFromEvent(event)){
      advanceFrom('aOverview','aOverviewDay',200,()=>sheetOpen('day-logs-sheet'));
    }
    if(stage === 'aBackup' && event.target.closest('#backup-export')){
      advanceFrom('aBackup','aCalendarImport',300);
    }
    if(stage === 'aWeather' && event.target.closest('#weather-profile-add')){
      advanceFrom('aWeather','aWeatherRule',180);
    }
    // Optimizer chapter: opening the Advanced section advances to the toggle step.
    if(stage === 'aOptimizer' && event.target.closest('#settings-advanced-head')){
      advanceFrom('aOptimizer','aOptimizerToggle',180);
    }
    // Tapping the optimizer toggle finishes the tuning chapter.
    if(stage === 'aOptimizerToggle' && event.target.closest('[data-setting-toggle="agendaOptimizer"],[data-ui-toggle="agendaOptimizer"]')){
      setTimeout(()=>{
        if(!active || stage !== 'aOptimizerToggle')return;
        markChapterDone('tuning');
        setStage('aIntro');
      },180);
    }
  }

  function onDocumentChange(event){
    if(!active)return;
    if(stage === 'aWeatherAttach' && event.target === $('detail-weather-profile')
      && String(event.target.value || '') && event.target.value !== '__none__'){
      advanceFrom('aWeatherAttach','aPrayer',180);
    }
  }

  function onInput(event){
    if(!active || stage !== 'eName' || event.target !== $('ting-message'))return;
    const filled = Boolean(String(event.target.value || '').trim());
    const primary = bubble?.querySelector('[data-coach-primary]');
    if(primary){
      primary.disabled = !filled;
      setCoachHint(filled ? 'Tap Continue when ready' : 'Type a name');
    }else render();
  }

  function onKeydown(event){
    if(!active)return;
    const picker = $('time-step-picker');
    const pickerOpen = picker?.classList.contains('open');
    if(mode === 'essentials' && (event.defaultPrevented || event.isComposing))return;
    if(mode === 'essentials' && event.key === 'Tab'){
      const m = model();
      const surfaceSel = m.allowSurface ? (Array.isArray(m.allowSurface) ? m.allowSurface : [m.allowSurface]) : null;
      const target = pickerOpen ? picker
        : !exitPrompt && (m.locked || m.interactiveTarget) ? (firstTarget(surfaceSel) || firstTarget(m.target)) : null;
      const selector = 'button, input, select, textarea, a[href], summary, [tabindex], [contenteditable="true"]';
      const targets = target ? [target,...target.querySelectorAll(selector)] : [];
      const actions = pickerOpen ? [] : bubble.querySelectorAll(selector);
      const focusable = [...targets,...actions]
        .filter(el=>el.tabIndex >= 0 && !el.disabled && hasBox(el));
      if(!focusable.length)return;
      const index = focusable.indexOf(document.activeElement);
      const next = event.shiftKey ? (index <= 0 ? focusable.length - 1 : index - 1) : (index + 1) % focusable.length;
      event.preventDefault();
      focusable[next].focus();
      return;
    }
    if(stage === 'eName' && event.target === $('ting-message') && event.key === 'Enter'){
      event.preventDefault();
      event.stopImmediatePropagation();
      if(String(event.target.value || '').trim()){
        event.target.blur();
        advanceFrom('eName','eKind',60);
      }else{
        blockTap();
        const hint = bubble?.querySelector('.tings-coach-hint');
        if(hint){
          hint.classList.add('is-warning');
          hint.textContent = 'Type a name first';
        }
      }
      return;
    }
    if(stage === 'eRhythm' && event.target?.matches('#ting-times,#ting-days') && event.key === 'Enter'){
      event.preventDefault();
      event.target.blur();
      queuePosition();
      return;
    }
    if(event.key !== 'Escape')return;
    if(mode === 'essentials'){
      if(pickerOpen)return;
      event.preventDefault();
      if(exitPrompt)showExitPrompt(false);
      else if(document.activeElement?.matches('input,textarea,[contenteditable="true"]'))document.activeElement.blur();
      else if(model().back)goBack();
      else showExitPrompt(true);
      return;
    }
    if(document.activeElement === $('ting-message')){
      $('ting-message').blur();
      queuePosition();
      return;
    }
    event.preventDefault();
    finish('skipped');
  }

  let conditionsRenderKey = '';
  let logRenderKey = '';
  let summaryRenderKey = '';
  let kindRenderKey = '';
  let overviewRenderKey = '';
  let minimalRenderKey = '';
  let swipeOpenRenderKey = '';
  function reconcile(){
    if(!active || exitPrompt)return;
    if(typeof homeSelectActive === 'function' && homeSelectActive() && typeof homeSelectExit === 'function'){
      try{homeSelectExit();}catch(_){}
    }
    if(stage === 'eHomeCard' || stage === 'eSwipes' || stage === 'eAssistant' || stage === 'eLog'){
      expandTrackedCardDetails();
    }
    if(stage === 'eAdd' && sheetOpen('add-sheet')){
      setStage('eName');
      return;
    }
    const conditionsEditor = stage === 'eConditions' && (sheetOpen('settings-sheet') || PICKER_SHEETS.some(sheetOpen));
    if(ADD_STAGES.has(stage) && !sheetOpen('add-sheet') && !conditionsEditor){
      const created = newestUntracked();
      if(created && sheetOpen('detail-sheet')){
        trackedHid = created.hid;
        setStage('eDetailSummary');
      }else if(stage === 'eSave' && trackedHid && sheetOpen('detail-sheet')){
        setStage('eDetailSummary');
      }else setStage('eAdd');
      return;
    }
    if(stage === 'eKind' || stage === 'eRhythm'){
      const key = `${stage}:${addKind()}:${addUsesConditions()}`;
      if(key !== kindRenderKey){
        const prev = kindRenderKey;
        kindRenderKey = key;
        const p = progress('quick start');
        const bar = bubble?.querySelector('.tings-coach-progress');
        const fill = bar?.querySelector('i');
        if(bar){
          bar.setAttribute('aria-valuemax',String(p.total));
          bar.setAttribute('aria-valuenow',String(Math.min(p.now,p.total)));
        }
        if(fill)fill.style.width = `${Math.round(p.fraction * 100)}%`;
        if(stage === 'eKind'){
          const kindNow = addKind();
          const kindName = kindNow === 'event' ? 'Event' : kindNow === 'task' ? 'Task' : 'Habit';
          setCoachHint(`${kindName} selected · tap Continue`);
        }else if(stage === 'eRhythm' && prev){
          render();
        }
      }
    }else kindRenderKey = '';
    if(stage === 'eSwipes' || stage === 'aActions'){
      const row = swipePreviewTargetRow();
      const openDir = row?.dataset.swipeOpen || '';
      if(openDir !== swipeOpenRenderKey){
        swipeOpenRenderKey = openDir;
        if(openDir === '1'){swipedRight = true;swipePreviewNote = '';}
        else if(openDir === '-1'){swipedLeft = true;swipePreviewNote = '';}
        else{swipePreviewNote = '';}
        const hintText = swipePreviewHint();
        if(hintText && !setCoachHint(hintText))render();
      }
    }else swipeOpenRenderKey = '';
    if(stage === 'eOverview'){
      const key = `${sheetOpen('day-logs-sheet') ? 1 : 0}|${sheetOpen('week-sheet') ? 1 : 0}`;
      if(key !== overviewRenderKey){overviewRenderKey = key;render();}
    }else overviewRenderKey = '';
    if(stage === 'eMinimal'){
      const key = String(isMinimal());
      if(key !== minimalRenderKey){
        const prev = minimalRenderKey;
        minimalRenderKey = key;
        if(prev)render();
      }
    }else minimalRenderKey = '';
    if(stage === 'eConditions'){
      if(!conditionsEditor && !addUsesConditions()){
        const kind = addKind();
        setStage(kind === 'event' ? 'eEvent' : kind === 'task' ? 'eTask' : 'eRhythm');
        return;
      }
      const m = model();
      const key = JSON.stringify([m.target,m.disabled,m.command]);
      if(key !== conditionsRenderKey){conditionsRenderKey = key;render();}
    }else conditionsRenderKey = '';
    if(stage === 'eSave' && newestUntracked() && sheetOpen('detail-sheet')){
      trackedHid = newestUntracked().hid;
      setStage('eDetailSummary');
      return;
    }
    if(stage === 'eDetailSummary'){
      if(!sheetOpen('detail-sheet')){
        clearSummaryCountdown();
        if(interactive && !trackedItem()){
          if(habits().length){trackedHid = habits()[0].hid;setStage('eHomeCard');}
          else{trackedHid = '';setStage('eAdd');}
        }else setStage('eHomeCard');
        return;
      }
      const nav = typeof detailCurrentNav === 'function' ? detailCurrentNav() : 'summary';
      const info = needleStateInfo();
      const chatOpen = Boolean($('detail-summary-chat') && !$('detail-summary-chat').hidden);
      const busy = Boolean(typeof detailSummary !== 'undefined' && detailSummary?.busy);
      const askFocused = document.activeElement === $('detail-ask-input')
        || Boolean($('detail-ask')?.contains(document.activeElement))
        || Boolean($('detail-ask-guides')?.contains(document.activeElement));
      const savedNow = Boolean($('detail-summary-thread')?.querySelector('[data-detail-proposal].is-retired .focus-kicker')?.textContent?.trim() === 'Saved');
      if(savedNow)summaryAssistantSaved = true;
      const key = `${nav}|${info.phase}|${chatOpen ? 1 : 0}|${busy ? 1 : 0}|${askFocused ? 1 : 0}|${summaryAssistantSaved ? 1 : 0}|${summaryCountdown > 0 ? 1 : 0}|${summaryChecking ? 1 : 0}`;
      if(key !== summaryRenderKey){
        summaryRenderKey = key;
        render();
      }
    }else summaryRenderKey = '';
    if(stage === 'eLog'){
      const item = trackedItem();
      const lastLog = Number(item?.lastLog) || 0;
      const nowDone = Boolean(item?.type === 'task' && typeof isTaskDone === 'function' && isTaskDone(item));
      if(lastLog > lastLogAtStep || (nowDone && !taskDoneAtStep)){
        if(!loggingPracticed){
          loggingPracticed = true;
          setStage('eHomeGroups');
          return;
        }
      }else if(loggingPracticed){
        // The user tapped Undo on the toast and came back — restore live logging.
        loggingPracticed = false;
        render();
      }
      const valueKey = String(sheetOpen('value-log-sheet'));
      if(valueKey !== logRenderKey){logRenderKey = valueKey;render();}
    }else logRenderKey = '';
    if(DETAIL_STAGES.has(stage) && !sheetOpen('detail-sheet')){
      setStage(mode === 'essentials' ? 'eHomeCard' : 'aIntro');
      return;
    }
    if(stage === 'aFullMode' && !isMinimal()){
      closeGuidedSheet('settings-sheet');
      // Home chapter: the toggle reveals the cards. Detail chapter detour:
      // aFullMode is not in that chapter's stage list, so list[0] is aDetailRead.
      const list = order();
      const nxt = list[list.indexOf('aFullMode') + 1] || 'aHome';
      advanceFrom('aFullMode',nxt,70);
      return;
    }
    if(stage === 'aDetailRead' && typeof detailCurrentNav === 'function' && detailCurrentNav() === 'availability'){
      advanceFrom('aDetailRead','aSchedule',180);
      return;
    }
    if(stage === 'aSchedulePreferences' && $('detail-schedule-preferred') && !$('detail-schedule-preferred').hidden){
      advanceFrom('aSchedulePreferences','aGeneralSchedule',120);
      return;
    }
    if(stage === 'aTimesPlaces' && document.querySelectorAll('.habit-option-row').length > optionCountAtStep){
      advanceFrom('aTimesPlaces','aOptionRow',120);
      return;
    }
    if(stage === 'aOptionRow' && document.querySelector('.habit-option-row .time-mode-toggle [data-time-mode="relative"].on')){
      advanceFrom('aOptionRow','aTaskRules',120);
      return;
    }
    if(stage === 'aProgressHistory' && $('detail-viz-gaps') && !$('detail-viz-gaps').hidden){
      advanceFrom('aProgressHistory','aHistoryPlans',120);
      return;
    }
    if(stage === 'aEffort' && breakableAtStep !== null && $('detail-breakable')?.getAttribute('aria-pressed') !== breakableAtStep){
      advanceFrom('aEffort','aEffortTools',120);
      return;
    }
    if(stage === 'aLifecycle' && !lifecyclePinStart && $('detail-pinned')?.getAttribute('aria-pressed') === 'true'){
      // Tapping pin is the chapter's last action — complete it from the real
      // toggle instead of asking for one more Next.
      markChapterDone('progress');
      setStage('aIntro');
      return;
    }
    if(stage === 'aMissed' && sheetOpen('slipped-sheet')){
      setStage('aMissedList');
      return;
    }
    if(stage === 'aMissedList' && !sheetOpen('slipped-sheet')){
      setStage('aMissed');
      return;
    }
    if(stage === 'aOpenTime' && sheetOpen('free-time-sheet')){
      setStage('aOpenStrip');
      return;
    }
    if(stage === 'aOpenStrip' && !sheetOpen('free-time-sheet')){
      setStage('aOpenTime');
      return;
    }
    if(stage === 'aOptionRow' && !document.querySelector('.habit-option-row')){
      setStage('aTimesPlaces');
      return;
    }
    if(stage === 'aSearch' && typeof isSearchOpen === 'function' && isSearchOpen()){
      setStage('aSearchTools');
      return;
    }
    if(stage === 'eCalendar' && (sheetOpen('overview-sheet') || sheetOpen('week-sheet'))){
      overviewActivated = true;
      setStage('eOverview');
      return;
    }
    if(stage === 'aCalendar' && sheetOpen('overview-sheet')){
      overviewActivated = true;
      setStage('aOverview');
      return;
    }
    if(stage === 'aOverview' && sheetOpen('day-logs-sheet')){
      setStage('aOverviewDay');
      return;
    }
    if(stage === 'aWeather' && document.querySelectorAll('.weather-profile-card').length > weatherCountAtStep){
      advanceFrom('aWeather','aWeatherRule',120);
      return;
    }
    if(stage === 'aOptimizer' && $('settings-advanced-head')?.getAttribute('aria-expanded') === 'true'){
      advanceFrom('aOptimizer','aOptimizerToggle',120);
      return;
    }
    if(stage === 'aOptimizerToggle' && optimizerValueAtOptimizerStep !== null && Boolean(settings().agendaOptimizer) !== optimizerValueAtOptimizerStep){
      markChapterDone('tuning');
      setStage('aIntro');
      return;
    }
    if(SETTINGS_STAGES.has(stage) && stage !== 'aFullMode' && !sheetOpen('settings-sheet')){
      setStage(stage === 'eMinimal' ? 'eAbout' : 'aIntro');
      return;
    }
    if(stage === 'eOverview' && !overviewShown()){
      setStage(calendarStepApplies() ? 'eCalendar' : 'eHomeGroups');
      return;
    }
    if((stage === 'aOverview' || stage === 'aOverviewDay' || stage === 'aOverviewTools') && !overviewShown()){
      setStage('aCalendar');
    }
    if(stage === 'eAbout' && sheetOpen('settings-sheet')){
      setStage('eMinimal');
      return;
    }
    closeUnexpectedSheets();
  }

  // The coach decides which page is on screen. Any sheet the current stage did
  // not ask for (stray tap during a guard gap, system navigation, async open)
  // is closed so the tour never explains a surface the user has left.
  function closeUnexpectedSheets(){
    if(typeof closeSheet !== 'function')return;
    const allowed = new Set(allowedSheets());
    document.querySelectorAll('.sheet-wrap.open').forEach(wrap=>{
      if(wrap.id && !allowed.has(wrap.id)){
        try{closeSheet(wrap.id);}catch(_){}
      }
    });
  }

  function queuePosition(){
    if(!active || positionFrame)return;
    positionFrame = requestAnimationFrame(()=>{
      positionFrame = 0;
      position();
    });
  }

  function setChromeOverlay(on){
    const m = active ? model() : {};
    const next = Boolean(on && m.dock && stage === 'iSteps');
    if(chromeOverlay === next)return;
    chromeOverlay = next;
    if(!root)return;
    root.dataset.chromeOverlay = String(next);
    queuePosition();
  }
  function onChromeConceal(){
    if(!active || document.visibilityState === 'hidden')return;
    setChromeOverlay(true);
  }
  function onChromeReveal(){
    setChromeOverlay(false);
  }
  function onChromeVisibility(){
    if(document.visibilityState === 'hidden')setChromeOverlay(false);
    else onChromeReveal();
  }
  // Chrome fires beforeinstallprompt whenever it (re)qualifies the PWA —
  // often a beat after the first-run card rendered with the manual steps
  // (main-input's boot listener captured the gesture first; it registered
  // before this one, so the deferred prompt is already set when this runs).
  // The one-tap native Install always wins over teaching the long way, so
  // the card swaps itself the moment the gesture exists.
  function onInstallGesture(){
    if(!active || mode !== 'install' || stage !== 'iSteps')return;
    installDismissed = false;
    render();
  }
  // The user may also install straight from browser chrome (address-bar
  // icon, ⋮/⋯ menu) while the manual card is up — meet them at the handoff.
  function onAppInstalled(){
    if(!active || mode !== 'install' || stage !== 'iSteps')return;
    setStage('iNext');
  }

  function setRect(el,left,top,width,height){
    el.style.left = `${Math.max(0,left)}px`;
    el.style.top = `${Math.max(0,top)}px`;
    el.style.width = `${Math.max(0,width)}px`;
    el.style.height = `${Math.max(0,height)}px`;
  }

  function clearTargetGeometry(){
    spotlight.style.cssText = '';
    guards.forEach(guard=>{guard.style.cssText = '';});
  }

  function rectsOverlap(a,b,gap = 0){
    return !(a.right + gap <= b.left || a.left >= b.right + gap || a.bottom + gap <= b.top || a.top >= b.bottom + gap);
  }

  function coachViewport(){
    const viewport = window.visualViewport;
    // Use the same edge as the app's keyboard layout. Android resizes its
    // WebView already; transient visualViewport values can subtract IME twice.
    const nativeResized = window.TingsNative?.isNative && window.TingsNative.platform === 'android'
      && (!viewport || Math.abs(viewport.scale - 1) < .01);
    return {
      left:!nativeResized && viewport ? viewport.offsetLeft : 0,
      top:!nativeResized && viewport ? viewport.offsetTop : 0,
      width:nativeResized ? document.documentElement.clientWidth : viewport?.width || innerWidth,
      height:nativeResized ? document.documentElement.clientHeight : viewport?.height || innerHeight
    };
  }

  function clearAddSpace(keepEditor = null){
    const sheet = document.querySelector('#add-sheet .add-sheet');
    sheet?.removeAttribute('data-coach-space');
    sheet?.style.removeProperty('--coach-space');
    document.querySelectorAll('[data-coach-editor-space]').forEach(editor=>{
      if(editor === keepEditor)return;
      editor.removeAttribute('data-coach-editor-space');
      editor.style.removeProperty('--coach-editor-height');
    });
  }

  function position(){
    if(!active || !bubble || !spotlight)return;
    const m = exitPrompt ? {} : model();
    let target = firstTarget(m.target);
    // A tab can have a box while sitting outside its horizontal scrollport or
    // underneath sticky Summary. Sheet entry and the browser's automatic
    // scroll-to-click can move that strip after the stage first reveals it.
    // Keep the actual requested tab exposed before placing the click guards.
    const tabs = target?.closest('.detail-dots');
    if(tabs && !target.hasAttribute('data-detail-pinned')){
      const bar = tabs.getBoundingClientRect();
      const pinned = tabs.querySelector('[data-detail-pinned]');
      const left = bar.left + (pinned ? pinned.offsetWidth + 2 : 0);
      const rect = target.getBoundingClientRect();
      if(rect.left < left)tabs.scrollLeft += rect.left - left;
      else if(rect.right > bar.right)tabs.scrollLeft += rect.right - bar.right;
    }
    const view = coachViewport();
    view.right = view.left + view.width;
    view.bottom = view.top + view.height;
    // The chrome nudge points at the real browser control (••• / ⋮), which
    // lives in the toolbar on the far side of the viewport from the docked
    // card — pin it beside that corner, not to the card itself.
    const nudge = bubble.querySelector('.tings-coach-chrome-nudge');
    if(nudge){
      nudge.style.left = `${view.right - 40}px`;
      nudge.style.top = `${m.dock === 'top' ? view.bottom - 38 : view.top + 12}px`;
    }
    const margin = 10;
    const gap = 14;
    bubble.style.maxHeight = `${Math.max(150,view.height - margin * 2)}px`;
    const editor = stage === 'eConditions'
      ? firstTarget(['#location-picker-sheet.open .sheet','#weather-manager-sheet.open .sheet','#locations-manager-sheet.open .sheet','#settings-sheet.open .sheet'])
      : stage === 'eLog' ? firstTarget(['#value-log-sheet.open .sheet']) : null;
    const addRail = !exitPrompt && mode === 'essentials' && view.width <= 520
      && (editor || (ADD_STAGES.has(stage) && sheetOpen('add-sheet')));
    root.dataset.addRail = String(addRail);
    if(restViewportWidth !== view.width){restViewportWidth = view.width;restViewportHeight = view.height;}
    restViewportHeight = Math.max(restViewportHeight,view.height);
    const editing = document.activeElement?.matches('input,textarea,[contenteditable="true"]');
    const typing = mode === 'essentials' && editing && (view.height <= 500 || restViewportHeight - view.height > 120);
    root.dataset.typing = String(Boolean(typing));
    if(typing && stage === 'eRhythm')target = firstTarget(['#target-slider-row']) || target;
    if(addRail){
      bubble.style.maxHeight = `${Math.max(100,view.height * .42)}px`;
      const br = bubble.getBoundingClientRect();
      const railTop = view.bottom - br.height - margin - coachSafe('bottom');
      if(editor){
        clearAddSpace(editor);
        editor.setAttribute('data-coach-editor-space','');
        editor.style.setProperty('--coach-editor-height',`${Math.max(100,railTop - view.top - gap)}px`);
      }
      const sheet = document.querySelector('#add-sheet .add-sheet');
      const content = sheet?.querySelector('.add-content');
      if(!editor){
        document.querySelectorAll('[data-coach-editor-space]').forEach(el=>{
          el.removeAttribute('data-coach-editor-space');el.style.removeProperty('--coach-editor-height');
        });
        sheet?.setAttribute('data-coach-space','');
        sheet?.style.setProperty('--coach-space',`${br.height + margin * 2 + coachSafe('bottom')}px`);
      }
      // Moving the footer above the rail shrinks the scroller. Keep the whole
      // highlighted field in that remaining area when the keyboard/size changes.
      // The location picker scrolls inside .picker-content; the sheet itself
      // is overflow:hidden, so scroll there, not on the sheet.
      const scroller = editor?.querySelector('.settings-stack,.manager-body,.picker-content,.value-log-stack') || editor || content;
      const fieldTarget = typing && (editor || stage === 'eTask' || stage === 'eEvent') && scroller?.contains(document.activeElement)
        ? document.activeElement : target;
      if(fieldTarget && fieldTarget !== scroller && scroller?.contains(fieldTarget)){
        const bounds = scroller.getBoundingClientRect();
        const field = fieldTarget.getBoundingClientRect();
        const ceiling = Math.max(view.top,bounds.top) + 10;
        const floor = Math.min(railTop - gap,bounds.bottom) - 10;
        if(field.height <= floor - ceiling){
          if(field.bottom > floor)scroller.scrollTop += field.bottom - floor;
          else if(field.top < ceiling)scroller.scrollTop -= ceiling - field.top;
        }else if(field.top < ceiling || field.top > floor){
          scroller.scrollTop += field.top - ceiling;
        }
      }
    }else clearAddSpace();
    let raw = target?.getBoundingClientRect();
    let intersects = raw && raw.right > view.left && raw.left < view.right && raw.bottom > view.top && raw.top < view.bottom;
    // If an async render (e.g. GLPK home refresh or detail tab switch) placed
    // the real target outside the viewport, bring it into view once per stage.
    if(target && !intersects && !m.keyboard && m.roam !== true){
      const revealKey = `${stage}:${target.id || target.className}`;
      if(lastAutoRevealed !== revealKey){
        lastAutoRevealed = revealKey;
        try{target.scrollIntoView({block:'center',behavior:'auto'});}catch(_){}
        raw = target.getBoundingClientRect();
        intersects = raw && raw.right > view.left && raw.left < view.right && raw.bottom > view.top && raw.top < view.bottom;
      }
    }
    const surfaceEl = m.allowSurface
      ? firstTarget(Array.isArray(m.allowSurface) ? m.allowSurface : [m.allowSurface]) : null;
    const holeInteractive = Boolean(m.locked || m.interactiveTarget || surfaceEl);
    root.dataset.hasTarget = String(Boolean(intersects));
    root.dataset.locked = String(Boolean(m.locked && intersects));
    root.dataset.holeShielded = String(Boolean(intersects && !holeInteractive));
    root.dataset.allowSurface = String(Boolean(intersects && surfaceEl));
    if(!intersects){
      clearTargetGeometry();
      // No visible target: a gated step still blocks the whole surface (only
      // the bubble stays usable), so there is no open window between stages.
      if(m.roam !== true){
        const cover = Object.fromEntries(guards.map(guard=>[guard.dataset.coachGuard,guard]));
        setRect(cover.top,view.left,view.top,view.width,view.height);
        setRect(cover.right,view.right,view.top,0,0);
        setRect(cover.bottom,view.left,view.bottom,0,0);
        setRect(cover.left,view.left,view.top,0,0);
        if(cover.hole)setRect(cover.hole,0,0,0,0);
      }
      const br = bubble.getBoundingClientRect();
      const left = Math.max(margin,view.left + (view.width - br.width) / 2);
      let top = Math.max(view.top + margin,view.top + (view.height - br.height) / 2);
      if(m.dock === 'top')top = view.top + margin + coachSafe('top');
      else if(m.dock === 'bottom'){
        top = Math.max(view.top + margin,view.bottom - br.height - margin - coachSafe('bottom'));
      }
      root.dataset.installDock = m.dock || '';
      bubble.style.left = `${left}px`;
      bubble.style.top = `${top}px`;
      return;
    }
    const pad = Math.min(8,Math.max(4,raw.width * .04));
    const hole = {
      left:Math.max(view.left,raw.left - pad),top:Math.max(view.top,raw.top - pad),
      right:Math.min(view.right,raw.right + pad),bottom:Math.min(view.bottom,raw.bottom + pad)
    };
    hole.width = Math.max(0,hole.right - hole.left);
    hole.height = Math.max(0,hole.bottom - hole.top);
    setRect(spotlight,hole.left,hole.top,hole.width,hole.height);
    const sRaw = surfaceEl?.getBoundingClientRect();
    const guardBox = sRaw ? {
      left:Math.max(view.left,sRaw.left),top:Math.max(view.top,sRaw.top),
      right:Math.min(view.right,sRaw.right),bottom:Math.min(view.bottom,sRaw.bottom)
    } : hole;
    guardBox.height = Math.max(0,guardBox.bottom - guardBox.top);
    const byName = Object.fromEntries(guards.map(guard=>[guard.dataset.coachGuard,guard]));
    setRect(byName.top,view.left,view.top,view.width,guardBox.top - view.top);
    setRect(byName.bottom,view.left,guardBox.bottom,view.width,view.bottom - guardBox.bottom);
    if(m.horizontalPassThrough && !sRaw){
      setRect(byName.left,view.left,guardBox.top,0,0);
      setRect(byName.right,view.right,guardBox.top,0,0);
    }else{
      setRect(byName.left,view.left,guardBox.top,guardBox.left - view.left,guardBox.height);
      setRect(byName.right,guardBox.right,guardBox.top,view.right - guardBox.right,guardBox.height);
    }
    if(byName.hole){
      if(holeInteractive)setRect(byName.hole,0,0,0,0);
      else setRect(byName.hole,hole.left,hole.top,hole.width,hole.height);
    }

    const br = bubble.getBoundingClientRect();
    const clampLeft = value=>Math.min(view.right - br.width - margin,Math.max(view.left + margin,value));
    const candidates = [
      {left:clampLeft(hole.left + hole.width / 2 - br.width / 2),top:hole.bottom + gap},
      {left:clampLeft(hole.left + hole.width / 2 - br.width / 2),top:hole.top - br.height - gap},
      {left:clampLeft(view.left + (view.width - br.width) / 2),top:view.bottom - br.height - margin},
      {left:clampLeft(view.left + (view.width - br.width) / 2),top:view.top + margin}
    ];
    if(m.pinTop){
      candidates.unshift({left:clampLeft(view.left + (view.width - br.width) / 2),top:view.top + margin + coachSafe('top')});
    }else if(m.keyboard || m.pinBottom || typing){
      candidates.unshift(candidates.splice(2,1)[0]);
    }
    if(addRail){
      candidates.unshift({left:clampLeft(view.left + (view.width - br.width) / 2),top:view.bottom - br.height - margin - coachSafe('bottom')});
    }
    let chosen = candidates.find(candidate=>{
      const rect = {left:candidate.left,top:candidate.top,right:candidate.left + br.width,bottom:candidate.top + br.height};
      return rect.left >= view.left + margin && rect.right <= view.right - margin
        && rect.top >= view.top + margin && rect.bottom <= view.bottom - margin
        && !rectsOverlap(rect,hole,6);
    });
    if(!chosen){
      chosen = candidates.find(candidate=>candidate.top >= view.top + margin && candidate.top + br.height <= view.bottom - margin)
        || {left:clampLeft(view.left + (view.width - br.width) / 2),top:Math.max(view.top + margin,view.bottom - br.height - margin)};
    }
    bubble.style.left = `${chosen.left}px`;
    bubble.style.top = `${chosen.top}px`;
  }

  function start(options = {}){
    if(active){
      if(mode === 'advanced')finish('skipped');
      else unmount();
    }
    mode = options.kind === 'advanced' ? 'advanced' : options.kind === 'install' ? 'install' : 'essentials';
    if(mode === 'advanced'){
      primeAdvancedDemoState();
    }
    restViewportHeight = 0;
    restViewportWidth = 0;
    exitPrompt = false;
    interactive = mode === 'essentials' && habits().length === 0;
    initialHids = new Set(habits().map(h=>h?.hid).filter(Boolean));
    trackedHid = mode === 'advanced' ? DEMO_HID : (habits()[0]?.hid || '');
    overviewActivated = false;
    installDismissed = false;
    chromeOverlay = false;
    optimizerValueAtOptimizerStep = null;
    lastLogAtStep = 0;
    taskDoneAtStep = false;
    logStepBaselineSet = false;
    loggingPracticed = false;
    weatherCountAtStep = 0;
    optionCountAtStep = 0;
    breakableAtStep = null;
    lastAutoRevealed = '';
    summaryCountdown = 0;
    summaryCheckToken += 1;
    summaryChecking = false;
    summaryAutoDownloadOffered = false;
    summaryDownloadDeclined = false;
    summaryAssistantSaved = false;
    lastNeedlePhase = '';
    summaryRenderKey = '';
    kindRenderKey = '';
    overviewRenderKey = '';
    minimalRenderKey = '';
    swipeOpenRenderKey = '';
    swipedLeft = false;
    swipedRight = false;
    swipePreviewNote = '';
    swipePointerDown = null;
    mouseSwipeDrag = null;
    swipeClosedAt = 0;
    stage = mode === 'advanced' ? 'aIntro' : mode === 'install' ? 'iSteps' : 'eIntro';
    active = true;
    if(typeof closeSearch === 'function'){try{closeSearch({render:false});}catch(_){}}
    if(typeof closeAllSwipes === 'function'){try{closeAllSwipes();}catch(_){}}
    if(typeof homeSelectActive === 'function' && homeSelectActive() && typeof homeSelectExit === 'function'){
      try{homeSelectExit();}catch(_){}
    }
    ['about-sheet','privacy-sheet','settings-sheet','sample-habits-sheet','add-sheet','detail-sheet','overview-sheet','week-sheet','slipped-sheet','free-time-sheet','assistant-sheet','home-filter-sheet'].forEach(closeGuidedSheet);
    closeGuidedDayLogs();
    document.body.classList.remove('nav-suppressed');
    mount();
    render();
    if(mode === 'essentials')focusHeading();
    return true;
  }

  window.TingsCoach = {
    start,
    stop:()=>finish('skipped'),
    state:()=>({active,mode,stage,interactive,locked:!exitPrompt && Boolean(model().locked)})
  };
})();
