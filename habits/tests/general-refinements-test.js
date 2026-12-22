// Regression coverage for home loading, compact presentation, scroll-safe
// cards, search positioning, location combinations, and modal scroll locking.
const fs = require('fs');
const path = require('path');
const { chromium, webkit } = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  const failures = [];
  const check = (name,condition,detail='')=>{
    if(condition)console.log(`  ok  - ${name}`);
    else{
      failures.push(`${name}${detail ? ` :: ${detail}` : ''}`);
      console.log(`  FAIL- ${name}${detail ? ` :: ${detail}` : ''}`);
    }
  };

  const html = fs.readFileSync(path.join(__dirname,'..','index.html'),'utf8');
  check('cold HTML starts with an agenda loading state',/id="list"[^>]*>\s*<div class="home-loading"/.test(html));
  check('cold HTML keeps the new-user empty state hidden',/id="empty"[^>]*style="display:none"/.test(html));

  const browser = await chromium.launch({headless:true});
  const context = await browser.newContext({
    viewport:{width:390,height:844},
    isMobile:true,
    hasTouch:true,
    serviceWorkers:'block'
  });
  const fixed = new Date(2026,6,22,8,0,0,0).getTime();
  await context.clock.setFixedTime(fixed);
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror',error=>pageErrors.push(String(error)));

  await page.addInitScript(({now})=>{
    const tasks = Array.from({length:10},(_,i)=>({
      hid:`refinement-${i}`,
      name:i === 0 ? 'Needle planning task' : `Planning task ${i}`,
      type:'task',
      dueDate:now,
      durationMinutes:i === 1 ? 150 : 30,
      logs:[],
      lastLog:null,
      priority:2,
      locationIds:[i % 2 ? 'office' : 'home'],
      anywhereAllowed:false
    }));
    tasks.push({
      hid:'compact-work',name:'Focused work',type:'keepup',target:1,
      durationMinutes:122,logs:[now-2*86400000],lastLog:now-2*86400000,
      priority:1,locationIds:['home'],anywhereAllowed:true,preferredLocationId:'home'
    });
    localStorage.clear();
    localStorage.setItem('tings_v2',JSON.stringify(tasks));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify({
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
      cardDetailLevel:'detailed',homeExtraMode:'cards',
      availabilityMinutes:[600,600,600,600,600,600,600],availabilityOverrides:{},
      topics:[],travel:{},defaultTravelMode:'walking',lastKnownLocationId:'home',
      locations:[
        {id:'home',name:'Home',lat:40.700,lng:-74.000},
        {id:'office',name:'Office',lat:40.715,lng:-74.005}
      ],
      blockedTimes:[{label:'Work',days:[0,1,2,3,4,5,6],start:540,end:1020,locationId:'office'}]
    }));
  },{now:fixed});

  await page.goto(BASE,{waitUntil:'load'});
  await page.waitForSelector('#list .ting-card');
  await page.waitForSelector('.blocked-card:not(.blocked-card-merge) span',{timeout:10000});

  const cardFace = await page.evaluate(async()=>{
    const row = document.querySelector('#list .swipe-row[data-hid]');
    if(!row)return {ok:false,reason:'no card'};
    const hid = row.dataset.hid;
    const data = load();
    const idx = data.findIndex(h=>h && h.hid === hid);
    const h = data[idx];
    if(!h)return {ok:false,reason:'missing habit'};
    const original = {
      name:h.name,
      emoji:h.emoji || '',
      emojiBgColor:h.emojiBgColor || '',
      priority:h.priority,
      logs:h.logs,
      lastLog:h.lastLog
    };
    const beforePriority = row.querySelector('.ting-card')?.style.getPropertyValue('--card-priority') || '';
    h.name = 'Renamed right away';
    h.emoji = '🎯';
    h.emojiBgColor = 'teal';
    h.priority = h.priority === 0 ? 3 : 0;
    save(data);
    render();
    const coveredRename = document.getElementById('list').inert;
    await waitForHomeAgendaRender();
    const card = document.querySelector(`#list .swipe-row[data-hid="${hid}"]`);
    const pulse = card?.querySelector('.pulse-btn');
    const afterPriority = card?.querySelector('.ting-card')?.style.getPropertyValue('--card-priority') || '';
    const renamed = {
      name:card?.querySelector('.ting-name')?.textContent || '',
      emoji:card?.querySelector('.emoji-mark')?.textContent || '',
      color:pulse?.getAttribute('style') || '',
      priorityMoved:Boolean(afterPriority) && afterPriority !== beforePriority
    };
    const logged = typeof logTing === 'function' && logTing(idx,{feedback:false});
    if(typeof refreshOpenViews === 'function')refreshOpenViews();
    else render();
    const coveredLog = document.getElementById('list').inert;
    await waitForHomeAgendaRender();
    const afterLog = document.querySelector(`#list .swipe-row[data-hid="${hid}"]`);
    const again = load();
    const item = again.find(entry=>entry && entry.hid === hid);
    if(item){
      item.name = original.name;
      item.emoji = original.emoji;
      item.emojiBgColor = original.emojiBgColor;
      item.priority = original.priority;
      item.logs = original.logs;
      item.lastLog = original.lastLog;
      save(again);
    }
    render();
    await waitForHomeAgendaRender();
    const restored = document.querySelector(`#list .swipe-row[data-hid="${hid}"] .ting-name`)?.textContent || '';
    return {renamed,logged,coveredRename,coveredLog,gone:!afterLog,restored,originalName:original.name};
  });
  check('home cards show saved name, emoji, color, and priority after the loading buffer',
    cardFace.coveredRename && cardFace.renamed
      && cardFace.renamed.name === 'Renamed right away'
      && cardFace.renamed.emoji === '🎯'
      && cardFace.renamed.color.includes('--teal-bg')
      && cardFace.renamed.priorityMoved,
    JSON.stringify(cardFace));
  check('marking a home card done covers the intermediate plan and removes it when ready',
    cardFace.coveredLog && cardFace.logged === true && cardFace.gone === true && cardFace.restored === cardFace.originalName,
    JSON.stringify(cardFace));

  const clockInputs = await page.evaluate(()=>({
    steps:[...document.querySelectorAll('input[type="time"]')].map(input=>input.step),
    exact:timeInputToMinutes('09:03'),
    minChunk:clampMinChunk(5)
  }));
  check('clock pickers use five-minute steps without rounding typed values',
    clockInputs.steps.length > 0 && clockInputs.steps.every(step=>step === '300')
      && clockInputs.exact === 543,
    JSON.stringify(clockInputs));
  check('breakable minimum chunks remain 15 minutes',clockInputs.minChunk === 15,JSON.stringify(clockInputs));

  const compact = await page.evaluate(()=>({
    nine:compactHomeTime(new Date(2026,6,22,9,0).getTime()),
    five:compactHomeTime(new Date(2026,6,22,17,0).getTime()),
    quarter:compactHomeTime(new Date(2026,6,22,9,15).getTime()),
    short:compactHomeDuration(29),
    rounded:compactHomeDuration(122),
    half:compactHomeDuration(150)
  }));
  check('home clocks omit redundant minutes and spaces',compact.nine === '9AM' && compact.five === '5PM',JSON.stringify(compact));
  check('home clocks retain meaningful minutes',compact.quarter === '9:15AM',JSON.stringify(compact));
  check('home durations compact minutes and decimal hours',compact.short === '29m' && compact.rounded === '2h' && compact.half === '2.5h',JSON.stringify(compact));

  const hierarchy = await page.evaluate(()=>{
    const host = document.createElement('div');
    host.className = 'ting-info';
    host.style.width = '220px';
    const start = new Date(2026,6,22,9,0).getTime();
    host.innerHTML = `<div class="ting-main"><span class="ting-name">Prepare a very long quarterly planning document</span>${agendaCardPill({kind:'fill',start,end:start+122*60000,chunkIndex:0,chunkMinutes:122},{breakable:true})}</div><div class="ting-meta">${cardStatusPill(72,'warn','due soon','red')}</div>`;
    document.body.appendChild(host);
    const lead = host.querySelector('.agenda-lead');
    const name = host.querySelector('.ting-name');
    const style = getComputedStyle(lead);
    const result = {
      text:lead.textContent.replace(/\s+/g,' ').trim(),
      inFirstRow:Boolean(lead.closest('.ting-main')),
      statusInMeta:Boolean(host.querySelector('.ting-meta .status-pill')),
      transparent:style.backgroundColor === 'rgba(0, 0, 0, 0)' && parseFloat(style.borderTopWidth) === 0,
      leadSize:parseFloat(style.fontSize),
      titleSize:parseFloat(getComputedStyle(name).fontSize),
      leadFits:lead.scrollWidth <= lead.clientWidth,
      titleEllipses:name.scrollWidth > name.clientWidth,
      titleClamp:getComputedStyle(name).webkitLineClamp,
      titleYields:name.scrollHeight > name.clientHeight || name.scrollWidth > name.clientWidth
    };
    host.remove();
    return result;
  });
  check('agenda suggestion is an inline first-row cue',hierarchy.inFirstRow && hierarchy.transparent,JSON.stringify(hierarchy));
  check('agenda suggestion is no larger than the title',hierarchy.leadSize <= hierarchy.titleSize,JSON.stringify(hierarchy));
  check('long titles wrap and clamp before agenda time is cut',hierarchy.titleClamp === '2' && hierarchy.titleYields && hierarchy.leadFits,JSON.stringify(hierarchy));
  check('agenda cue and status use compact copy in their intended rows',hierarchy.text === '9AM · 2h' && hierarchy.statusInMeta,JSON.stringify(hierarchy));

  const tones = await page.evaluate(()=>{
    const day = new Date(2026,6,22,12,0).getTime(); // noon
    const row = (start,end)=>({kind:'fill',start,end,chunkIndex:0,chunkMinutes:60});
    const parse = html=>{
      const host = document.createElement('div');
      host.innerHTML = html;
      const lead = host.querySelector('.agenda-lead');
      const icon = lead?.querySelector('i');
      return {
        cls:[...lead.classList].filter(c=>c.startsWith('agenda-') || c === 'scheduled').sort().join(' '),
        icon:[...icon.classList].find(c=>c.startsWith('ti-') && c !== 'ti') || '',
        title:lead?.getAttribute('title') || ''
      };
    };
    const anytime = parse(agendaCardPill(row(day,day+3600000),{breakable:true,durationMinutes:60},day));
    const laterHabit = {
      breakable:true,durationMinutes:60,
      allowedTimeStart:18 * 60,allowedTimeEnd:21 * 60
    };
    const later = parse(agendaCardPill(row(day + 6*3600000,day + 7*3600000),laterHabit,day));
    const openHabit = {
      breakable:true,durationMinutes:60,
      allowedTimeStart:9 * 60,allowedTimeEnd:20 * 60
    };
    const openNow = parse(agendaCardPill(row(day,day+3600000),openHabit,day));
    const closingHabit = {
      breakable:true,durationMinutes:60,
      allowedTimeStart:9 * 60,allowedTimeEnd:13 * 60 // ends 1pm; noon + 60m session => closing
    };
    const closing = parse(agendaCardPill(row(day,day+3600000),closingHabit,day));
    const scheduled = parse(agendaCardPill({kind:'scheduled',start:day},{},day));
    return {anytime,later,openNow,closing,scheduled};
  });
  check('agenda lead anytime has muted clock cue',tones.anytime.cls.includes('agenda-anytime') && tones.anytime.icon === 'ti-clock' && tones.anytime.title.includes('anytime'),JSON.stringify(tones.anytime));
  check('agenda lead later waits for the window',tones.later.cls.includes('agenda-later') && tones.later.icon === 'ti-hourglass' && tones.later.title.includes('starts at'),JSON.stringify(tones.later));
  check('agenda lead open window stays teal suggested',tones.openNow.cls.includes('agenda-suggested') && tones.openNow.icon === 'ti-sparkles' && tones.openNow.title.includes('good time now'),JSON.stringify(tones.openNow));
  check('agenda lead closing warns when the window is tight',tones.closing.cls.includes('agenda-closing') && tones.closing.icon === 'ti-alarm' && tones.closing.title.includes('almost out of time'),JSON.stringify(tones.closing));
  check('scheduled agenda lead stays purple calendar cue',tones.scheduled.cls.includes('scheduled') && tones.scheduled.icon === 'ti-calendar-time',JSON.stringify(tones.scheduled));

  const homeCopy = await page.evaluate(()=>({
    block:document.querySelector('.blocked-card:not(.blocked-card-merge) .timeline-card-copy small')?.textContent || '',
    duration:[...document.querySelectorAll('.context-pill[title^="duration "]')].map(el=>el.textContent.trim())
  }));
  check('blocked rows use compact time ranges',homeCopy.block.includes('9AM–5PM') && !homeCopy.block.includes(':00'),JSON.stringify(homeCopy));
  check('card effort metadata uses compact duration copy',homeCopy.duration.includes('2h') && homeCopy.duration.includes('2.5h'),JSON.stringify(homeCopy));

  const scrollSafety = await page.evaluate(()=>{
    document.querySelectorAll('.sheet-wrap.open').forEach(el=>el.classList.remove('open'));
    updateFullPageState();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const day = new Date(2026,6,22).getTime();
    appendHomeBlockedCard(host,{label:'Test block',start:day+9*3600000,end:day+10*3600000,locationId:'home'});
    appendHomeTravelCard(host,'home','office',day+11*3600000);
    const exercise = el=>{
      el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerId:7,clientX:20,clientY:100}));
      el.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:7,clientX:20,clientY:55}));
      el.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:7,clientX:20,clientY:55}));
      el.click();
    };
    exercise(host.querySelector('.blocked-card'));
    exercise(host.querySelector('.travel-card'));
    const result = {
      blockOpen:document.querySelector('#block-edit-sheet.open') !== null,
      travelOpen:document.querySelector('#travel-edit-sheet.open') !== null
    };
    host.remove();
    return result;
  });
  check('scroll gestures do not activate blocked or travel cards',!scrollSafety.blockOpen && !scrollSafety.travelOpen,JSON.stringify(scrollSafety));

  const tapBinder = await page.evaluate(()=>({
    tap:typeof bindTap === 'function',
    alias:typeof bindScrollSafeTap === 'function'
      && Function.prototype.toString.call(bindScrollSafeTap).includes('bindTap'),
    timerUsesSnapshot:typeof bindDetailTimerTap === 'function'
      && Function.prototype.toString.call(bindDetailTimerTap).includes('tapScrollerSnapshot')
  }));
  check('home cards and the timer share the tap primitive',
    tapBinder.tap && tapBinder.alias && tapBinder.timerUsesSnapshot,
    JSON.stringify(tapBinder));

  const searchThreshold = await page.evaluate(()=>{
    const list = document.querySelector('#list');
    const cards = [...list.querySelectorAll('.ting-card')];
    const template = cards[0] && cards[0].cloneNode(true);
    cards.slice(9).forEach(card=>card.remove());
    updateSortButton(true);
    const hiddenAtNine = document.querySelector('#open-search').classList.contains('is-hidden');
    if(template)list.appendChild(template);
    updateSortButton(true);
    return {
      hiddenAtNine,
      count:list.querySelectorAll('.ting-card').length,
      shownAtTen:!document.querySelector('#open-search').classList.contains('is-hidden')
        && !document.querySelector('#open-search').disabled
    };
  });
  check('Search uses the settled rendered-card threshold at 9/10',
    searchThreshold.hiddenAtNine && searchThreshold.count === 10 && searchThreshold.shownAtTen,
    JSON.stringify(searchThreshold));
  await page.evaluate(()=>render({deferAgenda:true,preserveReadingPosition:false}));
  await page.waitForSelector('#list .ting-card');

  await page.evaluate(()=>{ document.querySelector('.pane-list').scrollTop = 600; });
  await page.locator('#open-search').click();
  await page.locator('#habit-search').fill('Needle');
  await page.waitForSelector('.ting-card:has-text("Needle planning task")');
  await page.waitForFunction(()=>document.querySelectorAll('#list .ting-card').length === 1,{ timeout:2500 });
  const search = await page.evaluate(()=>{
    const nav = document.querySelector('.bottom-nav').getBoundingClientRect();
    return {
      scrollTop:document.querySelector('.pane-list').scrollTop,
      cards:document.querySelectorAll('#list .ting-card').length,
      top:nav.top,
      bottom:nav.bottom
    };
  });
  check('search results start at the top even from a scrolled home list',search.scrollTop === 0 && search.cards === 1,JSON.stringify(search));
  check('phone search docks at the top screen edge',search.top >= 0 && search.bottom <= 120,JSON.stringify(search));
  check('narrowed results keep Search available',await page.evaluate(()=>
    !document.querySelector('#open-search').classList.contains('is-hidden')
      && !document.querySelector('#open-search').disabled));

  await page.evaluate(()=>setSearchOpen(false,{clear:true,focus:false}));
  await page.evaluate(()=>openSheet('add-sheet'));
  const modal = await page.evaluate(()=>{
    const pane = document.querySelector('.pane-list');
    return {
      bodyLocked:document.body.classList.contains('modal-open'),
      paneHasScrollRange:pane.scrollHeight > pane.clientHeight + 1,
      htmlOverflow:getComputedStyle(document.documentElement).overflow
    };
  });
  check('open sheets lock the phone document without creating a second Home scroller',
    modal.bodyLocked && modal.htmlOverflow === 'hidden' && !modal.paneHasScrollRange,JSON.stringify(modal));
  await page.evaluate(()=>closeSheet('add-sheet'));
  check('closing the last sheet restores page scrolling',await page.evaluate(()=>!document.body.classList.contains('modal-open')));

  await page.evaluate(()=>openSheet('settings-sheet'));
  const settingsScroll = await page.evaluate(()=>{
    const stack = document.querySelector('#settings-sheet .settings-stack');
    const children = [...stack.children];
    return {
      scrolls:stack.scrollHeight > stack.clientHeight,
      nonShrinking:children.every(el=>getComputedStyle(el).flexShrink === '0'),
      clippedCards:children.filter(el=>el.classList.contains('settings-block') && el.scrollHeight > el.clientHeight + 1).length
    };
  });
  check(
    'settings cards keep natural height inside their scroll region',
    settingsScroll.scrolls && settingsScroll.nonShrinking && settingsScroll.clippedCards === 0,
    JSON.stringify(settingsScroll)
  );
  await page.evaluate(()=>closeSheet('settings-sheet'));

  const travelButtons = await page.evaluate(()=>{
    const buttons = [...document.querySelectorAll('.travel-edit-row .icon-btn')];
    return buttons.map(button=>{
      const style = getComputedStyle(button);
      return {width:style.width,height:style.height,radius:style.borderRadius};
    });
  });
  check('travel adjustment buttons remain circular 44px touch controls',travelButtons.length === 2 && travelButtons.every(x=>x.width === '44px' && x.height === '44px' && x.radius === '50%'),JSON.stringify(travelButtons));
  const simplifiedHome = await page.evaluate(()=>{
    const today = dayStart(Date.now());
    const dayMs = 86400000;
    const settings = {...sortSettings,showWeekOnHome:false,homeExtraMode:'cards12h',
      minimalMode:false,showSnoozed:true,locations:[],travel:{},
      blockedTimes:[{label:'Evening busy',days:[0,1,2,3,4,5,6],start:1020,end:1080}]};
    saveSortSettings(settings);
    const migrated = !('showWeekOnHome' in sortSettings) && !('homeExtraMode' in sortSettings);
    const base = {type:'keepup',target:1,durationMinutes:30,priority:2,
      logs:[],lastLog:null,createdAt:today-30*dayMs,locationIds:[],anywhereAllowed:true};
    save([
      {...base,hid:'daily-home',name:'Daily repeat'},
      {...base,hid:'far-home',name:'Later appointment',type:'task',target:null,
        dueDate:today+3*dayMs,eventTime:today+3*dayMs+600*60000,earlyWindowDays:0,delayAllowanceDays:0},
      {...base,hid:'late-home',name:'Overdue without a slot',type:'task',target:null,
        dueDate:today-dayMs,durationMinutes:180,allowedTimeStart:600,allowedTimeEnd:630},
      {...base,hid:'rest-home',name:'Snoozed item',snoozedUntil:today+14*dayMs}
    ]);
    const data = load();
    const week = buildWeekAgenda(data,sortSettings,7);
    render({__optimizedWeek:week});
    const sections = [...document.querySelectorAll('#list .section-header')].map(el=>el.dataset.label);
    const rows = [...document.querySelectorAll('#list .swipe-row')];
    const sectionFor = hid=>{
      let label = '';
      for(const el of document.querySelector('#list').children){
        if(el.classList.contains('section-header'))label = el.dataset.label;
        if(el.dataset.hid === hid)return label;
      }
      return '';
    };
    const farDay = week.days[3];
    const calendarHtml = overviewDayTimedAgendaHtml(week,dateKey(farDay.dayBase),data);
    const full = {
      sections,
      dailyCards:rows.filter(row=>row.dataset.hid === 'daily-home').length,
      laterCards:rows.filter(row=>row.dataset.hid === 'far-home').length,
      lateSection:sectionFor('late-home'),
      farSection:sectionFor('far-home'),
      restSection:sectionFor('rest-home'),
      blocks:document.querySelectorAll('#list .blocked-card:not(.blocked-card-merge)').length,
      dates:rows.filter(row=>row.dataset.hid === 'far-home').map(row=>row.textContent),
      calendarDaily:calendarHtml.includes('Daily repeat'),
      calendarLater:calendarHtml.includes('Later appointment'),
      plannedDays:_homeRenderedWeek.days.length,
      removedControls:!document.querySelector('[data-setting-toggle="showWeekOnHome"],#home-extra-seg'),
      migrated
    };
    sortSettings.minimalMode = true;
    render({__optimizedWeek:week});
    return {...full,minimalDays:_homeRenderedWeek.days.length,
      minimalSections:[...document.querySelectorAll('#list .section-header')].map(el=>el.dataset.label)};
  });
  check('Home uses Today, Tomorrow, Coming up and The rest',
    JSON.stringify(simplifiedHome.sections) === JSON.stringify(['today','tomorrow','coming up','the rest']),
    JSON.stringify(simplifiedHome));
  check('Home compresses later repeats and merges overdue into Coming up',
    simplifiedHome.dailyCards === 2 && simplifiedHome.laterCards === 1
      && simplifiedHome.lateSection === 'coming up' && simplifiedHome.farSection === 'coming up'
      && simplifiedHome.restSection === 'the rest',JSON.stringify(simplifiedHome));
  check('Calendar keeps later recurring and fixed-time agenda rows',
    simplifiedHome.plannedDays === 7 && simplifiedHome.calendarDaily && simplifiedHome.calendarLater,
    JSON.stringify(simplifiedHome));
  check('Removed display settings migrate and tomorrow busy cards pass the old 12-hour cutoff',
    simplifiedHome.removedControls && simplifiedHome.migrated && simplifiedHome.blocks === 2,
    JSON.stringify(simplifiedHome));
  check('Minimal Home preserves the full plan and the same sections',
    simplifiedHome.minimalDays === 7
      && JSON.stringify(simplifiedHome.minimalSections) === JSON.stringify(simplifiedHome.sections),
    JSON.stringify(simplifiedHome));

  check('no page errors',pageErrors.length === 0,JSON.stringify(pageErrors));

  await browser.close();

  const webkitBrowser = await webkit.launch({headless:true});
  const webkitPage = await webkitBrowser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  await webkitPage.addInitScript(()=>{
    const today = new Date();
    const day = new Date(today.getFullYear(),today.getMonth(),today.getDate()).getTime();
    localStorage.clear();
    localStorage.setItem('tings_v2',JSON.stringify([
      {name:'Blocked tap fixture',type:'task',dueDate:day,durationMinutes:30,
        logs:[],lastLog:null,priority:2,locationIds:[],anywhereAllowed:true},
      {name:'Second tap fixture',type:'task',dueDate:day,durationMinutes:20,
        logs:[],lastLog:null,priority:2,locationIds:[],anywhereAllowed:true}
    ]));
    localStorage.setItem('tings_app_settings_v2',JSON.stringify({
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,homeExtraMode:'cards',
      availabilityMinutes:[600,600,600,600,600,600,600],locations:[],
      blockedTimes:[{label:'Work',days:[0,1,2,3,4,5,6],start:540,end:1020}]
    }));
  });
  await webkitPage.goto(BASE,{waitUntil:'networkidle'});
  const webkitBlock = webkitPage.locator('.blocked-card:not(.blocked-card-merge)').first();
  await webkitBlock.tap();
  const webkitOpened = await webkitPage.locator('#block-edit-sheet.open').waitFor({state:'visible',timeout:3000}).then(()=>true).catch(()=>false);
  check('a clean WebKit tap opens the blocked-time editor',webkitOpened);
  await webkitPage.evaluate(()=>document.getElementById('block-edit-sheet')?.classList.remove('open'));

  const webkitCancel = await webkitPage.evaluate(async()=>{
    const el = document.querySelector('.blocked-card:not(.blocked-card-merge)');
    if(!el)return {missing:true};
    const r = el.getBoundingClientRect();
    const x = r.left + 24;
    const y = r.top + r.height / 2;
    const point = {bubbles:true,cancelable:true,pointerId:11,pointerType:'touch',isPrimary:true,clientX:x,clientY:y};
    el.dispatchEvent(new PointerEvent('pointerdown',point));
    el.dispatchEvent(new PointerEvent('pointercancel',point));
    await new Promise(res=>setTimeout(res,250));
    return {open:Boolean(document.querySelector('#block-edit-sheet.open'))};
  });
  check('a cancelled stationary WebKit press still opens the blocked-time editor',
    webkitCancel.open && !webkitCancel.missing,JSON.stringify(webkitCancel));
  await webkitPage.evaluate(()=>document.getElementById('block-edit-sheet')?.classList.remove('open'));

  const flushed = await webkitPage.evaluate(async()=>{
    const cards = [...document.querySelectorAll('#list .ting-card')];
    if(cards.length < 2)return {missing:true};
    const bName = load()[Number(cards[1].dataset.real)]?.name || '';
    cards[0].click();
    cards[1].click();
    await new Promise(res=>setTimeout(res,50));
    return {
      bName,
      name:(document.querySelector('#detail-name')?.textContent || '').trim(),
      open:Boolean(document.querySelector('#detail-sheet.open') || document.body.classList.contains('pane-active'))
    };
  });
  check('rapid card taps open the most recently tapped card immediately',
    !flushed.missing && flushed.open && flushed.name === flushed.bName,JSON.stringify(flushed));
  await webkitBrowser.close();

  if(failures.length){
    console.log(`\n${failures.length} FAILURES`);
    failures.forEach(failure=>console.log(` - ${failure}`));
    process.exit(1);
  }
  console.log('\nPASS - general home refinements are regression covered');
})().catch(error=>{ console.error(error); process.exit(1); });
