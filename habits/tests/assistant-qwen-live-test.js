// Consolidated opt-in live Qwen3.8 reliability test (draft_item settings +
// compound / follow-up / multi-part tool questions).
// Strictly gated on ASSISTANT_LIVE=1; skips cleanly with exit 0 when unset or
// when no reachable Ollama Qwen3.8 model is found.
// Optional: ASSISTANT_LIVE_FULL=1 adds the extended batteries; ASSISTANT_CASE=<id>
// filters to a single case id.
const { chromium, BASE, waitForAssistant } = require('./helpers/planner-test-helpers');

if(process.env.ASSISTANT_LIVE !== '1'){
  console.log('skip: set ASSISTANT_LIVE=1 to run live Qwen tests');
  process.exit(0);
}

const FROZEN_SETTINGS = Date.parse('2026-09-17T13:24:00'); // Thursday
const LIVE_FULL = process.env.ASSISTANT_LIVE_FULL === '1';
const LIVE_CASE = String(process.env.ASSISTANT_CASE || '').trim();

let pass = 0, fail = 0;
function assert(cond, msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  not ok: ' + msg); }
}

async function launchBrowser(){
  const attempts = [
    { headless:true },
    { headless:true, args:['--disable-gpu'] }
  ];
  let lastErr = null;
  for(const opts of attempts){
    try{ return await chromium.launch(opts); }
    catch(err){ lastErr = err; }
  }
  throw lastErr || new Error('chromium.launch failed');
}

// ── Part 1: draft_item settings cases ────────────────────────────────────────
const SETTINGS_CORE = [
  {
    id:'create-identity-rhythm',
    prompt:'Create a 45 minute limit habit called Kettlebells, topics health and fitness, every Tuesday and Friday, priority urgent.',
    expect:{
      outType:'preview',
      name:/kettlebell/i,
      kind:'habit',
      habitKind:'reduce',
      duration:45,
      priority:0,
      weekdaysIncludes:[2, 5],
      topicsIncludes:['health', 'fitness']
    }
  },
  {
    id:'create-later-of-window',
    prompt:'Add a 30 minute Maghrib stroll allowed later of 6pm and sunset until isha.',
    expect:{
      outType:'preview',
      name:/stroll|maghrib|walk/i,
      duration:30,
      windowStartMinutes:18 * 60,
      windowCombine:'later',
      windowSecond:'maghrib',
      windowEnd:'isha'
    }
  },
  {
    id:'create-sunrise-whichever-window',
    prompt:'Create a 5 times a week Study habit (1 hour long) which will be from 15 min before sunrise to 2 hours after sunrise or 9 AM whichever is earlier',
    expect:{
      outType:'preview',
      name:/study/i,
      kind:'habit',
      duration:60,
      times:5,
      windowStartAnchor:'sunrise',
      windowStartOffset:-15,
      windowEndOffset:120,
      windowEndCombine:'earlier',
      windowEndSecondMinutes:9 * 60
    }
  },
  {
    id:'create-hard-due-task',
    prompt:'Remind me to file taxes on 2026-09-20. That due day is firm, no late days. Priority urgent.',
    expect:{
      outType:'preview',
      name:/tax/i,
      kind:'task',
      dueKey:'2026-09-20',
      hardDue:true,
      delayDays:0,
      priority:0
    }
  },
  {
    id:'create-place-weather-order',
    prompt:'Add a 20 minute Stretch at Home, prefer Home high and avoid Gym, using Dry weather, right after Walk the same day.',
    expect:{
      outType:'preview',
      name:/stretch/i,
      duration:20,
      placesIncludes:['Home'],
      prefHome:'high',
      prefGym:'avoid',
      weather:/dry/i,
      orderDir:'after',
      orderName:/walk/i,
      sameDay:true
    },
    nice:{ orderAdj:'direct' }
  },
  {
    id:'edit-split-pin-emoji',
    focus:'Strength',
    prompt:'Pin it, split it into 20 minute chunks, turn auto-mark off, and use a purple 💪.',
    expect:{
      outType:'preview',
      name:/strength/i,
      pinned:true,
      breakable:true,
      minChunk:20,
      autoMarkOff:true
    },
    nice:{ emoji:'💪', color:'purple' }
  },
  {
    id:'edit-month-days-pref',
    focus:'Strength',
    prompt:'Change Strength so it is only on the 1st and 15th, and prefer Tuesday.',
    expect:{
      outType:'preview',
      name:/strength/i,
      monthDaysIncludes:[1, 15],
      preferredWeekdaysIncludes:[2]
    }
  },
  {
    id:'edit-link',
    focus:'Strength',
    prompt:'Add this link to Strength: https://example.com/lift',
    expect:{
      outType:'preview',
      name:/strength/i,
      url:/example\.com\/lift/
    }
  },
  {
    id:'create-weekend',
    prompt:'Add a hike habit every weekend.',
    expect:{
      outType:'preview',
      name:/hike/i,
      kind:'habit',
      weekdaysIncludes:[0, 6]
    }
  }
];

const SETTINGS_EXTRA = [
  {
    id:'edit-preferred-window',
    focus:'Strength',
    prompt:'Give Strength a preferred window between 5pm and 7pm.',
    expect:{
      outType:'preview',
      preferredStartMinutes:17 * 60,
      preferredEndMinutes:19 * 60
    }
  },
  {
    id:'edit-early-delay',
    focus:'Strength',
    prompt:'Allow Strength 2 early days and 1 late day.',
    expect:{
      outType:'preview',
      earlyDays:2,
      delayDays:1
    }
  },
  {
    id:'create-snooze-shared',
    prompt:'Remind me to call the bank today, snooze it for 2 hours, and keep it off the shared display.',
    expect:{
      outType:'preview',
      name:/bank/i,
      kind:'task',
      snoozed:true,
      sharedDisplay:false
    }
  },
  {
    id:'create-option',
    prompt:'Add a 30 minute Gym visit every Tuesday from 9am to 11am at Gym.',
    expect:{
      outType:'preview',
      name:/gym/i,
      duration:30,
      weekdaysIncludes:[2],
      optionLoc:'gym-1',
      optionStart:9 * 60
    }
  },
  {
    id:'edit-weather-card',
    focus:'Strength',
    prompt:'Show the forecast on Strength and use the Home place for that forecast.',
    expect:{
      outType:'preview',
      showWeather:true,
      weatherPlace:'home-1'
    }
  },
  {
    id:'edit-track-value',
    focus:'Strength',
    prompt:'Log a numeric value on Strength.',
    expect:{
      outType:'preview',
      trackValue:true
    }
  },
  {
    id:'edit-rename',
    focus:'Strength',
    prompt:'Rename Strength to Evening strength.',
    expect:{
      outType:'preview',
      name:/evening strength/i
    }
  }
];

function includesAll(hay, needles){
  const list = Array.isArray(hay) ? hay : [];
  return (needles || []).every(n => {
    if(typeof n === 'string'){
      return list.some(v => String(v).toLowerCase() === n.toLowerCase());
    }
    return list.includes(n);
  });
}

function checkSettingsExpect(got, spec){
  const d = got.draft || {};
  const misses = [];
  const note = (key, extra) => misses.push(extra != null ? `${key}=${JSON.stringify(extra)}` : key);
  if(spec.outType && got.type !== spec.outType)note('type', got.type);
  if(spec.name && !spec.name.test(d.name || ''))note('name', d.name);
  if(spec.kind && d.kind !== spec.kind)note('kind', d.kind);
  if(spec.habitKind && d.habitKind !== spec.habitKind)note('habitKind', d.habitKind);
  if(spec.duration != null && d.duration !== spec.duration)note('duration', d.duration);
  if(spec.times != null && d.times !== spec.times)note('times', d.times);
  if(spec.priority != null && d.priority !== spec.priority)note('priority', d.priority);
  if(spec.weekdaysIncludes && !includesAll(d.weekdays, spec.weekdaysIncludes))note('weekdays', d.weekdays);
  if(spec.topicsIncludes && !includesAll(d.topics, spec.topicsIncludes))note('topics', d.topics);
  if(spec.monthDaysIncludes && !includesAll(d.monthDays, spec.monthDaysIncludes))note('monthDays', d.monthDays);
  if(spec.preferredWeekdaysIncludes && !includesAll(d.preferredWeekdays, spec.preferredWeekdaysIncludes)){
    note('preferredWeekdays', d.preferredWeekdays);
  }
  if(spec.windowStartMinutes != null && !(d.windowStart && d.windowStart.minutes === spec.windowStartMinutes)){
    note('windowStart', d.windowStart);
  }
  if(spec.windowCombine && !(d.windowStart && d.windowStart.combine === spec.windowCombine)){
    note('windowCombine', d.windowStart && d.windowStart.combine);
  }
  if(spec.windowSecond && !(d.windowStart && d.windowStart.second === spec.windowSecond)){
    note('windowSecond', d.windowStart && d.windowStart.second);
  }
  if(spec.windowEnd && !(d.windowEnd && (d.windowEnd.anchor === spec.windowEnd || d.windowEnd.clock === spec.windowEnd))){
    note('windowEnd', d.windowEnd);
  }
  if(spec.windowStartAnchor && !(d.windowStart && d.windowStart.anchor === spec.windowStartAnchor)){
    note('windowStartAnchor', d.windowStart);
  }
  if(spec.windowStartOffset != null && !(d.windowStart && d.windowStart.offsetMin === spec.windowStartOffset)){
    note('windowStartOffset', d.windowStart);
  }
  if(spec.windowEndOffset != null && !(d.windowEnd && d.windowEnd.offsetMin === spec.windowEndOffset)){
    note('windowEndOffset', d.windowEnd);
  }
  if(spec.windowEndCombine && !(d.windowEnd && d.windowEnd.combine === spec.windowEndCombine)){
    note('windowEndCombine', d.windowEnd && d.windowEnd.combine);
  }
  if(spec.windowEndSecondMinutes != null && !(d.windowEnd && d.windowEnd.secondMinutes === spec.windowEndSecondMinutes)){
    note('windowEndSecond', d.windowEnd);
  }
  if(spec.preferredStartMinutes != null && !(d.preferredStart && d.preferredStart.minutes === spec.preferredStartMinutes)){
    note('preferredStart', d.preferredStart);
  }
  if(spec.preferredEndMinutes != null && !(d.preferredEnd && d.preferredEnd.minutes === spec.preferredEndMinutes)){
    note('preferredEnd', d.preferredEnd);
  }
  if(spec.placesIncludes && !includesAll(d.places, spec.placesIncludes))note('places', d.places);
  if(spec.prefHome && (!d.prefs || d.prefs['home-1'] !== spec.prefHome))note('prefHome', d.prefs);
  if(spec.prefGym && (!d.prefs || d.prefs['gym-1'] !== spec.prefGym))note('prefGym', d.prefs);
  if(spec.weather && !spec.weather.test(String(d.weather || '')))note('weather', d.weather);
  if(spec.orderDir && d.orderDir !== spec.orderDir)note('orderDir', d.orderDir);
  if(spec.orderName && !spec.orderName.test(String(d.orderName || '')))note('orderName', d.orderName);
  if(spec.orderAdj && d.orderAdj !== spec.orderAdj)note('orderAdj', d.orderAdj);
  if(spec.sameDay != null && d.sameDay !== spec.sameDay)note('sameDay', d.sameDay);
  if(spec.pinned != null && d.pinned !== spec.pinned)note('pinned', d.pinned);
  if(spec.breakable != null && d.breakable !== spec.breakable)note('breakable', d.breakable);
  if(spec.minChunk != null && d.minChunk !== spec.minChunk)note('minChunk', d.minChunk);
  if(spec.autoMarkOff && !(d.autoMark === null || d.autoMark === 0))note('autoMark', d.autoMark);
  if(spec.autoMark !== undefined && !spec.autoMarkOff && d.autoMark !== spec.autoMark)note('autoMark', d.autoMark);
  if(spec.emoji && d.emoji !== spec.emoji)note('emoji', d.emoji);
  if(spec.color && d.color !== spec.color)note('color', d.color);
  if(spec.url && !spec.url.test(String(d.url || '')))note('url', d.url);
  if(spec.dueKey && d.dueKey !== spec.dueKey)note('dueKey', d.dueKey);
  if(spec.hardDue != null && d.hardDue !== spec.hardDue)note('hardDue', d.hardDue);
  if(spec.delayDays != null && d.delayDays !== spec.delayDays)note('delayDays', d.delayDays);
  if(spec.earlyDays != null && d.earlyDays !== spec.earlyDays)note('earlyDays', d.earlyDays);
  if(spec.snoozed != null && d.snoozed !== spec.snoozed)note('snoozed', d.snoozed);
  if(spec.sharedDisplay != null && d.sharedDisplay !== spec.sharedDisplay)note('sharedDisplay', d.sharedDisplay);
  if(spec.showWeather != null && d.showWeather !== spec.showWeather)note('showWeather', d.showWeather);
  if(spec.weatherPlace && d.weatherPlace !== spec.weatherPlace)note('weatherPlace', d.weatherPlace);
  if(spec.trackValue != null && d.trackValue !== spec.trackValue)note('trackValue', d.trackValue);
  if(spec.optionLoc && d.optionLoc !== spec.optionLoc)note('optionLoc', d.optionLoc);
  if(spec.optionStart != null && d.optionStart !== spec.optionStart)note('optionStart', d.optionStart);
  if(got.fastPath)note('fastPath', true);
  if(got.path && got.path !== 'llm')note('path', got.path);
  if(got.envelopeHasFacts)note('extractedFacts leaked');
  if(got.habitOk === false)note('commit', got.habitError);
  return misses;
}

// ── Part 2: compound & follow-up cases ───────────────────────────────────────
const COMPOUND_CORE = [
  {
    id:'missed-today',
    prompt:'What did I miss today?',
    expectType:['say'],
    toolsAny:['answer_schedule'],
    textAll:[/Take meds/i, /Sort laundry/i],
    textNone:[/library book/i]
  },
  {
    id:'most-important-missed',
    prompt:"What's the most important thing that I missed today?",
    expectType:['say'],
    toolsAny:['answer_schedule'],
    textAll:[/Take meds/i],
    textNone:[/library book/i],
    pick:/Take meds/i,
    notPick:/Sort laundry is the most important|the most important.{0,12}Sort laundry/i
  },
  {
    id:'second-most-overdue-missed',
    prompt:"What's the thing that I missed today and is second most overdue?",
    expectType:['say'],
    toolsAny:['answer_schedule'],
    textAll:[/Sort laundry/i, /1 day overdue/i],
    textNone:[/^Missed:/i],
    notPick:/2nd most overdue.{0,30}Take meds/i
  },
  {
    id:'most-frequent-tomorrow',
    prompt:"What's the most frequent habit from tomorrow's agenda?",
    expectType:['say'],
    toolsAny:['answer_schedule'],
    textAll:[/Brush teeth/i],
    notPick:/Deep clean is the most frequent/
  },
  {
    id:'tomorrow-and-amma-last',
    prompt:"What's on tomorrow, and when did I last call Amma?",
    expectType:['say'],
    toolsAll:['answer_schedule','lookup_item'],
    textAll:[/Call Amma/i, /last completed|Last completed|completed|completion|tomorrow|Recent/i],
    textNone:[/library book/i]
  },
  {
    id:'weather-and-agenda',
    prompt:"What's the weather tomorrow and what's on my agenda then?",
    expectType:['say'],
    toolsAll:['answer_weather','answer_schedule'],
    textAll:[/Brush teeth|Deep clean|Call Amma/i, /Test City|rain|forecast|°C|weather/i]
  },
  {
    id:'two-lookups',
    prompt:'When am I supposed to call Amma next, and when is Evening walk?',
    expectType:['say'],
    toolsAny:['lookup_item'],
    textAll:[/(Call Amma|Evening walk)/i]
  },
  {
    id:'habits-and-progress',
    prompt:'What habits do I have, and how am I doing today?',
    expectType:['say'],
    toolsAny:['answer_items'],
    textAll:[/Take meds|Brush teeth|Call Amma|Evening walk|Deep clean|Sort laundry/i]
  },
  {
    id:'complete-and-tomorrow',
    prompt:'Mark Evening walk done, and what is on tomorrow?',
    expectType:['complete','say'],
    toolsAll:['complete_item','answer_schedule'],
    textAll:[/Evening walk/i, /Brush teeth|Deep clean|Call Amma/i]
  }
];

const COMPOUND_FOLLOWUPS = [
  {
    id:'missed-then-most-important',
    turns:[
      {
        prompt:'What did I miss today?',
        expectType:['say'],
        toolsAny:['answer_schedule'],
        textAll:[/Take meds/i]
      },
      {
        prompt:'Which of those is the most important?',
        expectType:['say'],
        textAll:[/Take meds/i],
        needRecent:true,
        notPick:/Sort laundry is the most important|the most important.{0,12}Sort laundry/i
      }
    ]
  },
  {
    id:'amma-next-then-last',
    turns:[
      {
        prompt:'When am I supposed to call Amma next?',
        expectType:['say'],
        toolsAny:['lookup_item'],
        textAll:[/Call Amma/i]
      },
      {
        prompt:'When did I do it last?',
        expectType:['say'],
        toolsAny:['lookup_item'],
        textAll:[/Call Amma|last|completion|completed/i],
        needRecent:true
      }
    ]
  },
  {
    id:'important-missed-then-last',
    turns:[
      {
        prompt:"What's the most important thing that I missed today?",
        expectType:['say'],
        toolsAny:['answer_schedule'],
        textAll:[/Take meds/i]
      },
      {
        prompt:'When did I last do that one?',
        expectType:['say'],
        toolsAny:['lookup_item'],
        textAll:[/Take meds|last|completion|completed/i],
        needRecent:true
      }
    ]
  },
  {
    id:'tomorrow-then-most-frequent',
    turns:[
      {
        prompt:'What do I have tomorrow?',
        expectType:['say'],
        toolsAny:['answer_schedule'],
        textAll:[/Brush teeth|Deep clean|Call Amma/i]
      },
      {
        prompt:'Which of those is the most frequent?',
        expectType:['say'],
        textAll:[/Brush teeth/i],
        needRecent:true,
        notPick:/Deep clean is the most frequent/
      }
    ]
  }
];

const COMPOUND_EXTRA = [
  {
    id:'places-and-tomorrow',
    prompt:'What places do I have saved, and what is on tomorrow?',
    expectType:['say'],
    toolsAll:['answer_settings','answer_schedule'],
    textAll:[/Home/i, /Brush teeth|Deep clean|Call Amma/i]
  },
  {
    id:'longest-tomorrow',
    prompt:"What's the longest thing on tomorrow's agenda?",
    expectType:['say'],
    toolsAny:['answer_schedule'],
    textAll:[/Deep clean/i],
    notPick:/Brush teeth is the longest|longest.{0,40}Brush teeth/i
  },
  {
    id:'missed-and-weather',
    prompt:'What did I miss today, and should I run given the weather?',
    expectType:['say'],
    toolsAll:['answer_schedule','answer_weather'],
    textAll:[/Take meds|Sort laundry/i, /weather|rain|wind|temperature|°C|run/i]
  },
  {
    id:'plan-and-missed',
    prompt:'Plan Call Amma for tomorrow, and what did I miss today?',
    expectType:['plan','say','complete'],
    toolsAll:['plan_item','answer_schedule'],
    textAll:[/Call Amma/i, /Take meds|Sort laundry/i]
  }
];

function toolsOf(got){
  return (got && got.tools) || [];
}

function dumpTurn(got){
  return JSON.stringify({
    type:got && got.type,
    text:got && got.text,
    alsoText:got && got.alsoText,
    tools:got && got.tools,
    toolArgs:got && got.toolArgs,
    steps:got && got.steps,
    llmCalls:got && got.llmCalls,
    path:got && got.path,
    error:got && got.error
  });
}

function checkCompoundTurn(spec, got, label){
  assert(got && !got.error, `${label} ran (${got && got.error || 'ok'})`);
  if(!got || got.error){
    console.error('    ' + dumpTurn(got));
    return;
  }
  if(spec.expectType){
    assert(spec.expectType.includes(got.type),
      `${label} type ${got.type} in [${spec.expectType.join(',')}]  ${dumpTurn(got)}`);
  }
  if(spec.toolsAny && spec.toolsAny.length){
    const hit = spec.toolsAny.some(name => toolsOf(got).includes(name));
    assert(hit, `${label} called ${spec.toolsAny.join('|')}  tools=${toolsOf(got).join(',')}`);
  }
  if(spec.toolsAll && spec.toolsAll.length){
    const missing = spec.toolsAll.filter(name => !toolsOf(got).includes(name));
    assert(!missing.length, `${label} called ${spec.toolsAll.join('+')}  missing=${missing.join(',')} tools=${toolsOf(got).join(',')}`);
  }
  const blob = `${got.text || ''} ${got.alsoText || ''}`;
  for(const re of spec.textAll || []){
    assert(re.test(blob), `${label} text matches ${re}: ${blob.slice(0, 220)}`);
  }
  for(const re of spec.textNone || []){
    assert(!re.test(blob), `${label} text avoids ${re}: ${blob.slice(0, 220)}`);
  }
  if(spec.pick){
    assert(spec.pick.test(blob), `${label} picks the grounded item: ${blob.slice(0, 220)}`);
  }
  if(spec.notPick){
    assert(!spec.notPick.test(blob), `${label} does not pick the wrong item: ${blob.slice(0, 220)}`);
  }
  if(spec.needRecent){
    assert(got.recent && (got.recent.items || got.recent.referent || got.recent.answer),
      `${label} follow-up envelope has recent  ${JSON.stringify(got.recent)}`);
  }
}

(async () => {
  const browser = await launchBrowser();
  const page = await browser.newPage({ viewport:{ width:1280, height:800 } });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE, { waitUntil:'load' });
  await page.evaluate(() => localStorage.clear());
  await page.reload({ waitUntil:'load' });
  await waitForAssistant(page);

  console.log('\n[probe] local Ollama Qwen3.8');
  const probe = await page.evaluate(async () => {
    try{
      delete globalThis.__assistantTestComplete;
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        localAssistantProvider:'ollama',
        localAssistantDebug:true,
        locations:[{id:'home-1', name:'Home', lat:51.5, lng:-0.12},{id:'gym-1', name:'Gym', lat:51.51, lng:-0.13}],
        weatherProfiles:[{id:'dry-1', name:'Dry'}]
      });
      const found = await assistantListModels(true);
      const names = found.models || [];
      if(!names.some(name => /qwen3\.8/i.test(name))){
        return {skipped:true, reason:'no qwen3.8', names};
      }
      return {
        skipped:false,
        provider:found.provider,
        origin:found.origin,
        model:pickAssistantModel(names, (typeof assistantSettings === 'function' && assistantSettings().model) || 'qwen3.8:27b-mlx')
      };
    }catch(err){
      return {skipped:true, reason:String(err && err.message || err)};
    }
  });

  if(probe.skipped){
    console.log('  skip: ' + probe.reason);
    await browser.close();
    process.exit(0);
    return;
  }

  console.log('  model: ' + probe.provider + ' ' + probe.model);
  page.setDefaultTimeout(40 * 60 * 1000);

  // ── Section 1: draft_item settings ─────────────────────────────────────────
  const settingsAll = LIVE_FULL ? SETTINGS_CORE.concat(SETTINGS_EXTRA) : SETTINGS_CORE;
  const settingsWanted = LIVE_CASE ? settingsAll.filter(spec => spec.id === LIVE_CASE) : settingsAll;
  if(settingsWanted.length){
    console.log('\n[live] draft_item settings via Ollama forceLlm (' + settingsWanted.length + ')');
    const live = await page.evaluate(async ({cases, now, model}) => {
      delete globalThis.__assistantTestComplete;

      function endSnap(end){
        if(!end || typeof end !== 'object')return null;
        return {
          kind:end.kind,
          minutes:end.minutes,
          clock:end.clock,
          anchor:end.anchor,
          offsetMin:end.offsetMin || 0,
          combine:end.combine || null,
          second:end.second ? (end.second.anchor || end.second.clock || end.second.minutes) : null,
          secondMinutes:end.second && end.second.kind === 'clock' ? end.second.minutes : null
        };
      }

      function optionSnap(draft){
        const opt = Array.isArray(draft.scheduleOptions) && draft.scheduleOptions[0];
        if(!opt)return {optionLoc:null, optionStart:null};
        return {
          optionLoc:opt.locationId || opt.locId || null,
          optionStart:opt.start != null ? opt.start : (opt.startMinutes != null ? opt.startMinutes : null)
        };
      }

      function draftSnap(draft){
        if(!draft)return null;
        const link = (draft.scheduleLinks || [])[0] || null;
        const url = (draft.links || [])[0] || null;
        const opt = optionSnap(draft);
        return {
          name:draft.name,
          kind:draft.kind,
          habitKind:draft.habitKind,
          duration:draft.durationMinutes,
          priority:draft.priority,
          topics:draft.topics,
          emoji:draft.emoji,
          color:draft.emojiBgColor,
          weekdays:draft.allowedWeekdays,
          monthDays:draft.allowedMonthDays,
          preferredWeekdays:draft.preferredWeekdays,
          preferredMonthDays:draft.preferredMonthDays,
          times:draft.timesPerPeriod,
          period:draft.periodDays,
          windowStart:endSnap(draft.window && draft.window.start),
          windowEnd:endSnap(draft.window && draft.window.end),
          preferredStart:endSnap(draft.preferredWindow && draft.preferredWindow.start),
          preferredEnd:endSnap(draft.preferredWindow && draft.preferredWindow.end),
          places:draft.places && draft.places.names,
          prefs:draft.locationPrefs || null,
          weather:draft.weather && draft.weather.name,
          showWeather:draft.showWeather,
          weatherPlace:draft.weatherLocationId || null,
          breakable:draft.breakable,
          minChunk:draft.minChunkMinutes,
          autoMark:draft.autoMarkMinutes === undefined ? undefined : draft.autoMarkMinutes,
          pinned:draft.pinned,
          trackValue:draft.trackValue,
          hardDue:draft.hardDue,
          delayDays:draft.delayAllowanceDays,
          earlyDays:draft.earlyWindowDays,
          dueKey:draft.dueDate != null && typeof dateKey === 'function' ? dateKey(draft.dueDate) : null,
          snoozed:draft.snoozedUntil != null,
          sharedDisplay:draft.showOnSharedDisplay,
          orderDir:link && link.direction,
          orderName:link && (link.name || ''),
          orderAdj:link && link.adjacency,
          sameDay:link && Boolean(link.requireSameDay),
          url:url && url.value,
          optionLoc:opt.optionLoc,
          optionStart:opt.optionStart
        };
      }

      function seed(){
        saveSortSettings({
          ...DEFAULT_SORT_SETTINGS,
          localAssistant:true,
          localAssistantProvider:'ollama',
          localAssistantModel:model,
          localAssistantDebug:true,
          defaultDurationMinutes:30,
          defaultBreakable:false,
          defaultTopics:['inbox'],
          topics:['health', 'fitness', 'inbox'],
          locations:[
            {id:'home-1', name:'Home', lat:51.5, lng:-0.12},
            {id:'gym-1', name:'Gym', lat:51.51, lng:-0.13}
          ],
          weatherProfiles:[{id:'dry-1', name:'Dry'}]
        });
        const raw = [
          {name:'Walk', type:'keepup', target:1, durationMinutes:20, logs:[], lastLog:null},
          {name:'Strength', type:'keepup', target:1, durationMinutes:30, logs:[], lastLog:null, topics:['inbox']}
        ];
        const data = typeof normalize === 'function' ? normalize(raw) : raw;
        save(data);
        return assistantBuildContext(now);
      }

      const results = [];
      for(const row of cases){
        const context = seed();
        const session = assistantCreateSession();
        if(row.focus){
          const found = assistantFindHabit(context.data, row.focus);
          if(found && found.ok)assistantFocusHabit(session, found, context);
        }
        let out;
        try{
          out = await runAssistantTurn(row.prompt, {forceLlm:true, session, context});
        }catch(err){
          results.push({
            id:row.id,
            type:'threw',
            text:String(err && err.message || err),
            fastPath:false,
            path:'error',
            envelopeHasFacts:false,
            draft:null,
            habitOk:false
          });
          continue;
        }
        const firstUser = (out.session && out.session.messages || []).find(msg => msg && msg.role === 'user');
        const envelopeHasFacts = /"extractedFacts":\{/.test(String(firstUser && firstUser.content || ''));
        const pathEvent = (out.debug || []).find(ev => ev.t === 'path') || {};
        const toolEv = (out.debug || []).find(ev => ev.t === 'tool' && ev.name === 'draft_item') || {};
        let habitOk = null;
        let habitError = null;
        if(out.type === 'preview' && out.draft){
          const commit = assistantCommitDraft(out.draft);
          habitOk = Boolean(commit && commit.ok);
          habitError = commit && commit.error || null;
        }
        results.push({
          id:row.id,
          type:out.type,
          text:out.text || out.question || out.summary || '',
          fastPath:out.fastPath === true,
          path:pathEvent.path || null,
          via:pathEvent.via || null,
          tools:(out.debug || []).filter(ev => ev.t === 'tool').map(ev => ev.name),
          args:toolEv.args || null,
          envelopeHasFacts,
          factsTrusted:((out.debug || []).find(ev => ev.t === 'parse') || {}).factsTrusted === true,
          draft:draftSnap(out.draft),
          habitOk,
          habitError,
          llmCalls:out.session && out.session.llmCalls,
          debugText:out.debugText || ''
        });
      }
      return results;
    }, {cases:settingsWanted, now:FROZEN_SETTINGS, model:probe.model});

    for(const spec of settingsWanted){
      const got = live.find(row => row.id === spec.id) || {type:'missing'};
      const requiredMiss = checkSettingsExpect(got, spec.expect || {});
      const niceMiss = spec.nice ? checkSettingsExpect(got, spec.nice) : [];
      const extra = got.args ? ' args=' + JSON.stringify(got.args).slice(0, 400) : '';
      const why = got.type !== 'preview' ? ` type=${got.type} ${got.text || ''}` : '';
      assert(!requiredMiss.length, spec.id + (requiredMiss.length ? ' missing ' + requiredMiss.join(', ') : '') + why + extra);
      if(niceMiss.length){
        console.log('  note: ' + spec.id + ' optional ' + niceMiss.join(', '));
      }
      if(got.llmCalls != null)console.log('    ' + spec.id + ' llmCalls=' + got.llmCalls + ' via=' + (got.via || '?'));
      if(got.type === 'error' && got.debugText)console.log('    debug: ' + String(got.debugText).split('\n').slice(-8).join(' / '));
    }
  }

  // ── Section 2: compound & follow-up questions ──────────────────────────────
  const compoundAll = LIVE_FULL ? COMPOUND_CORE.concat(COMPOUND_EXTRA) : COMPOUND_CORE;
  const compoundWanted = LIVE_CASE ? compoundAll.filter(spec => spec.id === LIVE_CASE) : compoundAll;
  if(compoundWanted.length){
    console.log('\n[live] compound / multi-part via real Ollama (' + compoundWanted.length + ')');
  }
  for(const spec of compoundWanted){
    console.log('\n[live] ' + spec.id);
    const got = await page.evaluate(async ({model, prompt}) => {
      delete globalThis.__assistantTestComplete;
      if(!globalThis.__assistantCompoundFrozen){
        const RealDate = Date;
        const frozen = (typeof dayStart === 'function' ? dayStart(RealDate.now()) : RealDate.now()) + 10 * 3600000;
        function FrozenDate(...args){
          if(!args.length)return new RealDate(frozen);
          return new RealDate(...args);
        }
        FrozenDate.now = () => frozen;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        globalThis.Date = FrozenDate;
        globalThis.__assistantCompoundFrozen = true;
      }
      function seed(){
        try{ _droppedDayBaseline = null; _droppedDayBaselineDay = null; }catch(_){}
        try{ localStorage.removeItem('tings_today_suggested_v1'); }catch(_){}
        const now = Date.now();
        const base = dayStart(now);
        const dayMs = 86400000;
        const today = todayIso();
        const profile = {id:'dry', name:'Dry', rules:[
          {metric:'precipitation_probability', max:40, min:null, hard:true, relative:'none'}
        ]};
        saveSortSettings({
          ...DEFAULT_SORT_SETTINGS,
          localAssistant:true,
          localAssistantProvider:'ollama',
          localAssistantDebug:true,
          localAssistantModelOnly:true,
          localAssistantModel:model,
          localAssistantReasoning:'low',
          minimalMode:false,
          homeCityName:'Test City',
          homeCityLat:40.7,
          homeCityLng:-74,
          weatherProfiles:[profile],
          locations:[{id:'home', name:'Home', lat:40.7, lng:-74}],
          blockedTimes:[]
        });
        const meds = {
          hid:'miss-p0', name:'Take meds', type:'keepup', target:1, priority:0,
          durationMinutes:10, createdAt:now - 30 * dayMs,
          logs:[typeof makeActualLog === 'function' ? makeActualLog(now - 2 * dayMs) : now - 2 * dayMs],
          lastLog:now - 2 * dayMs
        };
        const laundry = {
          hid:'miss-p5', name:'Sort laundry', type:'keepup', target:7, priority:5,
          durationMinutes:20, createdAt:now - 30 * dayMs,
          logs:[typeof makeActualLog === 'function' ? makeActualLog(now - 8 * dayMs) : now - 8 * dayMs],
          lastLog:now - 8 * dayMs
        };
        const lastAmma = base - 3 * dayMs + 20 * 3600000;
        const amma = {
          hid:'call-amma', name:'Call Amma', type:'keepup', target:7, priority:1,
          durationMinutes:20, logs:[typeof makeActualLog === 'function' ? makeActualLog(lastAmma) : {t:lastAmma, kind:'actual'}],
          lastLog:lastAmma
        };
        const walk = {hid:'walk', name:'Evening walk', type:'habit', target:1, priority:2, durationMinutes:30, logs:[]};
        const brush = {hid:'brush', name:'Brush teeth', type:'keepup', target:1, priority:3, durationMinutes:5, logs:[]};
        const deep = {hid:'deep', name:'Deep clean', type:'keepup', target:7, priority:0, durationMinutes:45, logs:[]};
        const overdue = {hid:'t-overdue', name:'Return library book', type:'task', dueDate:base - 2 * dayMs, logs:[]};
        const run = {hid:'w1', name:'Run', type:'habit', weatherProfileId:'dry', durationMinutes:30, logs:[]};
        save([meds, laundry, amma, walk, brush, deep, overdue, run]);
        const days = [];
        for(let k = 0; k < 7; k += 1){
          const dayBase = base + k * dayMs;
          let timeline = [];
          if(k === 0){
            timeline = [
              {kind:'fill', i:3, h:walk, start:dayBase + 18 * 3600000, end:dayBase + 18 * 3600000 + 30 * 60000}
            ];
          }
          if(k === 1){
            timeline = [
              {kind:'fill', i:4, h:brush, start:dayBase + 8 * 3600000, end:dayBase + 8 * 3600000 + 5 * 60000},
              {kind:'fill', i:5, h:deep, start:dayBase + 10 * 3600000, end:dayBase + 10 * 3600000 + 45 * 60000},
              {kind:'fill', i:2, h:amma, start:dayBase + 18 * 3600000, end:dayBase + 18 * 3600000 + 20 * 60000}
            ];
          }
          days.push({dayBase, isToday:k === 0, timeline});
        }
        _homeRenderedWeek = {days};
        const fingerprint = typeof missedPlannerFingerprint === 'function'
          ? missedPlannerFingerprint(load(), loadSortSettings())
          : 'test-missed';
        const tomorrow = dateKey(now + dayMs);
        saveTodaySuggested({
          day:today,
          hids:{
            'miss-p0':{first:now - 3600000, name:'Take meds'},
            'miss-p5':{first:now - 3600000, name:'Sort laundry'}
          },
          projection:{day:tomorrow, hids:['brush','deep','call-amma'], fingerprint},
          expectations:{
            [today]:{hids:['miss-p0','miss-p5'], fingerprint, recordedAt:now - 3600000},
            [tomorrow]:{hids:['brush','deep','call-amma'], fingerprint, recordedAt:now - 3600000}
          }
        });
        const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
        const mkDay = (offset, code, lo, hi, chance) => ({
          key:new Date(base + 12 * 3600000 + offset * dayMs).toLocaleDateString('sv-SE'),
          ts:base + 12 * 3600000 + offset * dayMs, weather_code:code,
          temperature_2m_min:lo, temperature_2m_max:hi,
          apparent_temperature_min:lo - 1, apparent_temperature_max:hi + 1,
          precipitation_probability_max:chance, precipitation_sum:0.1,
          snowfall_sum:0, wind_speed_10m_max:9, wind_gusts_10m_max:15, uv_index_max:3
        });
        const samples = [];
        for(let h = 0; h < 24; h += 1){
          samples.push({
            ts:base + h * 3600000,
            temperature_2m:20, apparent_temperature:21,
            precipitation_probability:(h >= 17 && h < 19) ? 90 : 10,
            precipitation:0, snowfall:0,
            wind_speed_10m:9, wind_gusts_10m:15,
            uv_index:3, weather_code:2, is_day:1, source:'weekly'
          });
        }
        weatherCacheWrite({ weekly:{
          lat:40.7, lng:-74, fetchedAt:now - 600000, timezone:tz, samples,
          days:[0,1,2,3,4,5,6].map(offset => mkDay(offset, 2, 18, 28, 10))
        } });
        loadSortSettings();
        _homeRenderedWeek = {days};
        return assistantBuildContext();
      }
      function summarize(out){
        const debug = (out && out.debug) || [];
        const tools = debug.filter(row => row.t === 'tool').map(row => row.name);
        const toolArgs = debug.filter(row => row.t === 'tool').map(row => ({name:row.name, args:row.args}));
        const steps = debug.filter(row => row.t === 'step').map(row => row.step);
        const path = debug.find(row => row.t === 'path') || {};
        let recent = null;
        const msgs = (out.session && out.session.messages) || [];
        for(const msg of msgs){
          if(!msg || msg.role !== 'user')continue;
          try{
            const parsed = JSON.parse(msg.content);
            if(parsed && parsed.recent)recent = parsed.recent;
            if(parsed && parsed.request)break;
          }catch(_){}
        }
        if(!recent && out.session && out.session.recent)recent = out.session.recent;
        return {
          type:out.type,
          text:out.text || out.summary || out.question || '',
          alsoText:out.alsoText || '',
          pendingName:(out.pendingComplete && out.pendingComplete.name)
            || (out.pendingPlan && out.pendingPlan.name)
            || (out.pendingDelete && out.pendingDelete.name)
            || null,
          tools,
          toolArgs,
          steps,
          llmCalls:out.session && out.session.llmCalls,
          path:path.path,
          via:path.via,
          recent,
          focus:out.session && out.session.draft && out.session.draft.name
        };
      }
      try{
        const context = seed();
        const session = assistantCreateSession();
        const out = await runAssistantTurn(prompt, {forceLlm:true, session, context});
        return summarize(out);
      }catch(err){
        return {error:String(err && err.message || err)};
      }
    }, {model:probe.model, prompt:spec.prompt});
    checkCompoundTurn(spec, got, spec.id);
    if(got && !got.error){
      console.log('    ' + (got.type || '?') + '  tools=' + toolsOf(got).join(',') + '  ' + String(got.text || '').slice(0, 160));
    }
  }

  const followups = LIVE_CASE ? COMPOUND_FOLLOWUPS.filter(spec => spec.id === LIVE_CASE) : COMPOUND_FOLLOWUPS;
  if(followups.length){
    console.log('\n[live] follow-up turns via real Ollama (' + followups.length + ')');
  }
  for(const spec of followups){
    console.log('\n[live] ' + spec.id);
    const turns = await page.evaluate(async ({model, prompts}) => {
      delete globalThis.__assistantTestComplete;
      if(!globalThis.__assistantCompoundFrozen){
        const RealDate = Date;
        const frozen = (typeof dayStart === 'function' ? dayStart(RealDate.now()) : RealDate.now()) + 10 * 3600000;
        function FrozenDate(...args){
          if(!args.length)return new RealDate(frozen);
          return new RealDate(...args);
        }
        FrozenDate.now = () => frozen;
        FrozenDate.parse = RealDate.parse;
        FrozenDate.UTC = RealDate.UTC;
        globalThis.Date = FrozenDate;
        globalThis.__assistantCompoundFrozen = true;
      }
      function seed(){
        try{ _droppedDayBaseline = null; _droppedDayBaselineDay = null; }catch(_){}
        try{ localStorage.removeItem('tings_today_suggested_v1'); }catch(_){}
        const now = Date.now();
        const base = dayStart(now);
        const dayMs = 86400000;
        const today = todayIso();
        const profile = {id:'dry', name:'Dry', rules:[
          {metric:'precipitation_probability', max:40, min:null, hard:true, relative:'none'}
        ]};
        saveSortSettings({
          ...DEFAULT_SORT_SETTINGS,
          localAssistant:true,
          localAssistantProvider:'ollama',
          localAssistantDebug:true,
          localAssistantModelOnly:true,
          localAssistantModel:model,
          localAssistantReasoning:'low',
          minimalMode:false,
          homeCityName:'Test City',
          homeCityLat:40.7,
          homeCityLng:-74,
          weatherProfiles:[profile],
          locations:[{id:'home', name:'Home', lat:40.7, lng:-74}],
          blockedTimes:[]
        });
        const meds = {
          hid:'miss-p0', name:'Take meds', type:'keepup', target:1, priority:0,
          durationMinutes:10, createdAt:now - 30 * dayMs, logs:[typeof makeActualLog === 'function' ? makeActualLog(now - 2 * dayMs) : {t:now - 2 * dayMs}],
          lastLog:now - 2 * dayMs
        };
        const laundry = {
          hid:'miss-p5', name:'Sort laundry', type:'keepup', target:7, priority:5,
          durationMinutes:20, createdAt:now - 30 * dayMs,
          logs:[typeof makeActualLog === 'function' ? makeActualLog(now - 8 * dayMs) : {t:now - 8 * dayMs}],
          lastLog:now - 8 * dayMs
        };
        const lastAmma = base - 3 * dayMs + 20 * 3600000;
        const amma = {
          hid:'call-amma', name:'Call Amma', type:'keepup', target:7, priority:1,
          durationMinutes:20, logs:[typeof makeActualLog === 'function' ? makeActualLog(lastAmma) : {t:lastAmma, kind:'actual'}],
          lastLog:lastAmma
        };
        const walk = {hid:'walk', name:'Evening walk', type:'habit', target:1, priority:2, durationMinutes:30, logs:[]};
        const brush = {hid:'brush', name:'Brush teeth', type:'keepup', target:1, priority:3, durationMinutes:5, logs:[]};
        const deep = {hid:'deep', name:'Deep clean', type:'keepup', target:7, priority:0, durationMinutes:45, logs:[]};
        save([meds, laundry, amma, walk, brush, deep]);
        const days = [];
        for(let k = 0; k < 7; k += 1){
          const dayBase = base + k * dayMs;
          let timeline = [];
          if(k === 0){
            timeline = [{kind:'fill', i:3, h:walk, start:dayBase + 18 * 3600000, end:dayBase + 18 * 3600000 + 30 * 60000}];
          }
          if(k === 1){
            timeline = [
              {kind:'fill', i:4, h:brush, start:dayBase + 8 * 3600000, end:dayBase + 8 * 3600000 + 5 * 60000},
              {kind:'fill', i:5, h:deep, start:dayBase + 10 * 3600000, end:dayBase + 10 * 3600000 + 45 * 60000},
              {kind:'fill', i:2, h:amma, start:dayBase + 18 * 3600000, end:dayBase + 18 * 3600000 + 20 * 60000}
            ];
          }
          days.push({dayBase, isToday:k === 0, timeline});
        }
        _homeRenderedWeek = {days};
        const fingerprint = typeof missedPlannerFingerprint === 'function'
          ? missedPlannerFingerprint(load(), loadSortSettings())
          : 'test-missed';
        const tomorrow = dateKey(now + dayMs);
        saveTodaySuggested({
          day:today,
          hids:{
            'miss-p0':{first:now - 3600000, name:'Take meds'},
            'miss-p5':{first:now - 3600000, name:'Sort laundry'}
          },
          projection:{day:tomorrow, hids:['brush','deep','call-amma'], fingerprint},
          expectations:{
            [today]:{hids:['miss-p0','miss-p5'], fingerprint, recordedAt:now - 3600000},
            [tomorrow]:{hids:['brush','deep','call-amma'], fingerprint, recordedAt:now - 3600000}
          }
        });
        _homeRenderedWeek = {days};
        return assistantBuildContext();
      }
      function summarize(out){
        const debug = (out && out.debug) || [];
        const tools = debug.filter(row => row.t === 'tool').map(row => row.name);
        const toolArgs = debug.filter(row => row.t === 'tool').map(row => ({name:row.name, args:row.args}));
        const steps = debug.filter(row => row.t === 'step').map(row => row.step);
        let recent = null;
        const msgs = (out.session && out.session.messages) || [];
        for(const msg of msgs){
          if(!msg || msg.role !== 'user')continue;
          try{
            const parsed = JSON.parse(msg.content);
            if(parsed && parsed.recent){ recent = parsed.recent; break; }
          }catch(_){}
        }
        if(!recent && out.session && out.session.recent)recent = {
          request:out.session.recent.request,
          answer:out.session.recent.say,
          items:out.session.recent.items,
          referent:out.session.recent.referent
        };
        return {
          type:out.type,
          text:out.text || out.summary || out.question || '',
          alsoText:out.alsoText || '',
          tools,
          toolArgs,
          steps,
          llmCalls:out.session && out.session.llmCalls,
          recent,
          focus:out.session && out.session.draft && out.session.draft.name
        };
      }
      try{
        seed();
        const session = assistantCreateSession();
        const results = [];
        for(const prompt of prompts){
          const out = await runAssistantTurn(prompt, {forceLlm:true, session, context:assistantBuildContext()});
          results.push(summarize(out));
        }
        return results;
      }catch(err){
        return [{error:String(err && err.message || err)}];
      }
    }, {model:probe.model, prompts:spec.turns.map(row => row.prompt)});
    spec.turns.forEach((turn, i) => {
      const got = turns[i] || {error:'missing turn'};
      checkCompoundTurn(turn, got, spec.id + '#' + (i + 1));
      if(got && !got.error){
        console.log('    #' + (i + 1) + ' ' + (got.type || '?') + '  tools=' + toolsOf(got).join(',') + '  ' + String(got.text || '').slice(0, 160));
      }
    });
  }

  assert(!errors.length, 'no page errors (' + errors.join(' | ') + ')');
  await browser.close();
  console.log(`\nassistant-qwen-live-test: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
