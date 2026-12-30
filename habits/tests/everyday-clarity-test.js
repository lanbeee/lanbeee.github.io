// Everyday wording and form behavior: health, open time, places, weather limits,
// event places, unsaved edits, time zones, cleanup undo, and Missed status.
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
const DAY = 86400000;

(async()=>{
  const browser = await chromium.launch({headless:true});
  const errors = [];
  const open = async(options = {},storage = {})=>{
    const context = await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block',timezoneId:'America/New_York',locale:'en-US',...options});
    await context.addInitScript(storage=>{
      if(localStorage.getItem('seeded'))return;
      localStorage.setItem('seeded','1');
      for(const [key,value] of Object.entries(storage))localStorage.setItem(key,typeof value === 'string' ? value : JSON.stringify(value));
    },storage);
    const page = await context.newPage();
    page.on('pageerror',error=>errors.push(String(error)));
    await page.goto(BASE,{waitUntil:'load'});
    await page.waitForFunction(()=>typeof openDetail === 'function' && typeof sortSettings === 'object');
    await page.waitForSelector('#launch-screen',{state:'detached'});
    return page;
  };
  const places = [{id:'gym',name:'Gym',lat:40.70,lng:-74.0},{id:'work',name:'Work',lat:40.75,lng:-73.9}];
  const settings = {preset:'todayFirst',locations:places,homeCityName:'New York',homeCityCountry:'US',homeCityLat:40.7,homeCityLng:-74};
  try{
    const page = await open({},{tings_app_settings_v2:settings,tings_coach_essentials_v2:'done'});

    const afterImport = await page.evaluate(()=>{
      const original = refreshWeatherForecast;
      let calls = 0;
      refreshWeatherForecast = async()=>{calls += 1;return false;};
      pendingImportPayload = buildBackup();
      confirmBackupImport();
      refreshWeatherForecast = original;
      return calls;
    });
    assert.equal(afterImport,1,'a restored backup loads its weather right away');

    const pure = await page.evaluate(DAY=>{
      const now = Date.now();
      const kept = (from,count)=>{const logs = Array.from({length:count},(_,i)=>now - (from + i) * DAY).reverse();
        return habitHealth({type:'keepup',target:1,logs,lastLog:logs.at(-1)});};
      const rule = {min:32,max:27};
      orderWeatherRuleBounds(rule);
      const day = {dayBase:dayStart(now + DAY),timeline:[],remainingMinutes:1440};
      const limited = {...sortSettings,blockedTimes:[],availabilityOverrides:{[dateKey(day.dayBase)]:120}};
      return {
        oneMissed:kept(2,28),stopped:kept(12,18),rule,
        strict:WEATHER_PROFILE_TEMPLATES.filter(t=>['mild','sunny'].includes(t.key))
          .every(t=>t.rules.find(r=>/temperature/.test(r.metric)).hard),
        open:dayOpenMinutes(day,{...sortSettings,blockedTimes:[],availabilityOverrides:{}}),
        limited:dayOpenMinutes({...day,remainingMinutes:120},limited),
        stop:bulkRhythmLabel({type:'zero',target:7}),
        weekly:bulkRhythmLabel({type:'keepup',target:1,durationMinutes:30,appointment:{repeat:'weekly',weekdays:[2],startMinute:600,startDate:'2026-01-01',exceptions:{}}}),
        due:defaultTaskDueDate(newItemDefaults({...DEFAULT_SORT_SETTINGS},'task'))
      };
    },DAY);
    assert(pure.oneMissed >= 80,`one missed day keeps a good score (${pure.oneMissed})`);
    assert(pure.stopped < 45,`a habit that stopped still needs attention (${pure.stopped})`);
    assert.deepEqual(pure.rule,{min:27,max:32},'reversed weather limits are put in order');
    assert(pure.strict,'temperature limits in ready-made weather are strict');
    assert.equal(pure.open,1440);
    assert.equal(pure.limited,120,'a day the user limited shows that limit');
    assert.equal(pure.stop,'avoid');
    assert.match(pure.weekly,/every Tue/);
    assert.equal(pure.due,null,'a new task has no date until one is chosen');

    // First place replaces anywhere; removing it brings anywhere back.
    await page.evaluate(()=>openAddSheetFromChrome());
    await page.locator('#add-more-toggle').click();
    const gym = page.locator('#ting-tag-chips [data-location-id="gym"]');
    const anywhere = ()=>page.evaluate(()=>selectedAnywhere());
    assert.equal(await anywhere(),true);
    await gym.click();
    assert.equal(await anywhere(),false,'picking a place turns anywhere off');
    await page.locator('#ting-tag-chips [data-anywhere]').click();
    assert.equal(await anywhere(),true,'anywhere can be added back beside a place');
    for(let i = 0;i < 4;i += 1)await page.locator('#ting-tag-chips [data-location-id="gym"]').click();
    assert.equal(await anywhere(),true,'removing the last place returns to anywhere');

    // An event can be given its place while it is added.
    await page.locator('#type-seg [data-v="event"]').click();
    await page.fill('#ting-message','Physio');
    await page.selectOption('#add-appt-place','work');
    await page.locator('#do-save').click();
    await page.locator('#detail-sheet.open').waitFor();
    assert.deepEqual(await page.evaluate(()=>{const h = load().find(h=>h.name === 'Physio');return [h.locationIds,h.anywhereAllowed];}),[['work'],false]);
    assert(!/or anywhere/i.test(await page.locator('#detail-sheet').innerText()),'an event with a place does not also say anywhere');

    // Nearby distance is shown in feet and stored in metres.
    const nearby = await page.evaluate(()=>{
      setNearbyInput('ting-condition-radius',500);
      return [$('ting-condition-radius').value,readNearbyInput('ting-condition-radius'),nearbyText(500),nearbyText(1609)];
    });
    assert.deepEqual(nearby,['1640',500,'0.3 mi','1 mi']);

    // Missed rows say what happened and what is still possible.
    const status = await page.evaluate(DAY=>{
      const today = dayStart(Date.now()),h = {hid:'x',type:'task',target:null};
      const week = {days:[{dayBase:today,timeline:[]},{dayBase:offsetCalendarDay(today,1),timeline:[{kind:'fill',h}]}]};
      return [missedStatusText({passed:true},h,null),missedStatusText({passed:false},h,week),
        missedStatusText({passed:true},{...h,type:'keepup',target:1},week)];
    },DAY);
    assert.deepEqual(status,['time has passed','still time today · moved to tomorrow','time has passed']);

    // Automatic cleanup is off by default and can be undone when used.
    const cleanup = await page.evaluate(DAY=>{
      const now = Date.now(),done = now - 40 * DAY;
      save(normalize([{hid:'old',name:'Old task',type:'task',logs:[done],lastLog:done}]));
      applyRetentionCleanup({automatic:true});
      const kept = load().length;
      saveSortSettings({...loadSortSettings(),completedTaskRetentionDays:7});
      sortSettings = loadSortSettings();
      const before = load();
      applyRetentionCleanup({force:true});
      const cleaned = load().length;
      undoRetentionCleanup(before);
      return [kept,cleaned,load().length];
    },DAY);
    assert.deepEqual(cleanup,[1,0,1]);

    // Dates follow the person to a new time zone at the same clock time.
    const due = Date.parse('2027-03-05T00:00:00-05:00'),timed = Date.parse('2027-03-05T15:00:00-05:00');
    const travelled = await open({timezoneId:'America/Los_Angeles'},{
      tings_time_zone_v1:'America/New_York',tings_app_settings_v2:settings,
      tings_v2:[
        {hid:'t1',name:'Renew',type:'task',dueDate:due,eventTime:null,logs:[]},
        {hid:'t2',name:'Call',type:'task',dueDate:due,eventTime:timed,logs:[]},
        {hid:'t3',name:'Synced',type:'task',source:'gcal',dueDate:due,eventTime:timed,logs:[]}
      ]
    });
    assert.deepEqual(await travelled.evaluate(()=>load().map(h=>[dateKey(h.dueDate),h.eventTime && new Date(h.eventTime).getHours()])),
      [['2027-03-05',null],['2027-03-05',15],['2027-03-05',12]],'local tasks keep their clock; account events keep their instant');

    // Wide screens: another card cannot replace unsaved edits, and minimal
    // mode leaves no empty panel under the calendar.
    const desk = await open({viewport:{width:1280,height:860}},{tings_app_settings_v2:settings,
      tings_v2:[{hid:'a',name:'Alpha',type:'keepup',target:3,logs:[]},{hid:'b',name:'Beta',type:'keepup',target:3,logs:[]}]});
    await desk.evaluate(()=>openDetail(0));
    await desk.waitForFunction(()=>_detailHydration === null);
    await desk.evaluate(()=>{const field = $('detail-habit-message');field.value = 'Alpha two';field.dispatchEvent(new Event('input',{bubbles:true}));});
    await desk.evaluate(()=>openDetail(1));
    assert.equal(await desk.locator('#detail-habit-message').inputValue(),'Alpha two','unsaved edit stays open');
    assert.match(await desk.locator('#toast').innerText(),/save or cancel/i);
    await desk.evaluate(()=>{restoreDetailTune();openDetail(1);});
    assert.equal(await desk.locator('#detail-habit-message').inputValue(),'Beta');
    await desk.evaluate(()=>saveSortSettings({...loadSortSettings(),minimalMode:true}));
    await desk.reload({waitUntil:'load'});
    await desk.locator('#overview-calendar > *').first().waitFor();
    assert(!await desk.locator('.overview-detail-block').isVisible(),'no empty panel under the minimal calendar');

    assert.deepEqual(errors,[]);
    console.log('PASS everyday-clarity-test');
  }finally{ await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
