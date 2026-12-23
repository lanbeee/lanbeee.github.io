// Missed sheet: hiding missed rows until midnight (with undo + expiry + per-session identity)
// and separating unplaced planner leftovers from today's "N missed" count.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',err=>errors.push(`pageerror: ${err.message}`));

    const clock = new Date();
    clock.setHours(10,0,0,0);
    const now = clock.getTime();
    const dayMs = 86400000;

    await page.addInitScript(clockTs=>{
      window.testClock = clockTs;
      const RealDate = window.Date;
      window.Date = class extends RealDate {
        constructor(...args){ super(...(args.length ? args : [window.testClock])); }
        static now(){ return window.testClock; }
      };
      window.Date.parse = RealDate.parse;
      window.Date.UTC = RealDate.UTC;
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
        topics:[],locations:[],travel:{},defaultTravelMode:'driving',
        blockedTimes:[{label:'sleep',days:[],start:0,end:420}]
      }));
      // Stub agenda-planner-worker so replans use the frozen clock and skip WASM boot.
      try{
        if(typeof globalThis.Worker !== 'function' || globalThis.__tingsPlannerStubInstalled)return;
        globalThis.__tingsPlannerStubInstalled = true;
        const RealWorker = globalThis.Worker;
        globalThis.Worker = class extends RealWorker {
          constructor(url,options){
            if(String(url).includes('agenda-planner-worker')){
              const listeners = {message:[],error:[]};
              return {
                addEventListener(type,cb){ if(listeners[type])listeners[type].push(cb); },
                removeEventListener(type,cb){ if(listeners[type])listeners[type] = listeners[type].filter(fn=>fn !== cb); },
                terminate(){},
                postMessage(message){
                  if(!message || typeof message !== 'object')return;
                  const id = message.id;
                  const fire = (type,data)=>{ for(const cb of [...(listeners[type] || [])]){ try{ cb({data,type}); }catch(_){} } };
                  if(message.warm){ setTimeout(()=>fire('message',{id,ready:true}),0); return; }
                  setTimeout(()=>{
                    let week = null, error = null;
                    try{
                      const settings = {...(message.settings || {}),agendaOptimizer:false};
                      week = message.greedy
                        ? buildWeekAgenda(message.data,settings,message.numDays || 7,{fullToday:true,fastGraph:false,skipDropAnnotation:true})
                        : buildWeekAgenda(message.data,settings,message.numDays || 7,{});
                      if(message.mode === 'exact')week.optimized = true;
                    }catch(err){ error = String(err && err.message ? err.message : err); }
                    fire('message',error ? {id,error} : {id,week});
                  },0);
                }
              };
            }
            super(url,options);
          }
        };
      }catch(_){}
    },now);

    await page.goto(BASE,{waitUntil:'load'});
    await page.waitForFunction(()=>typeof buildWeekAgenda === 'function' && typeof render === 'function');

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Hide missed row until local midnight, undo, expiry, per-session identity
    // ════════════════════════════════════════════════════════════════════════
    const hideSettings = {
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
      topics:[],locations:[],travel:{},defaultTravelMode:'driving',
      blockedTimes:[{label:'sleep',days:[],start:0,end:420}]
    };
    const hideHabits = [
      {hid:'read-1',name:'Read',emoji:'📚',type:'keepup',target:2,durationMinutes:30,
        lastLog:now - 3 * dayMs,logs:[now - 3 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:null,dueDate:null,priority:1},
      {hid:'walk-1',name:'Walk',emoji:'🚶',type:'keepup',target:1,durationMinutes:30,
        allowedTimeStart:360,allowedTimeEnd:540,
        lastLog:now - 2 * dayMs,logs:[now - 2 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:null,dueDate:null,priority:1},
      {hid:'stretch-1',name:'Stretch',emoji:'🧘',type:'keepup',target:1,durationMinutes:15,
        allowedTimeStart:360,allowedTimeEnd:540,
        lastLog:now - 2 * dayMs,logs:[now - 2 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:null,dueDate:null,priority:1}
    ];

    await page.evaluate(({habits,settings})=>{
      localStorage.setItem('tings_v2',JSON.stringify(habits));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify(settings));
      localStorage.removeItem('tings_today_suggested_v1');
      localStorage.removeItem('tings_missed_hidden_v1');
      sortSettings = loadSortSettings();
      render({__optimizedWeek:buildWeekAgenda(load(),sortSettings,7)});
    },{habits:hideHabits,settings:hideSettings});

    await page.waitForSelector('.dropped-pill',{timeout:10000});
    assert.equal(await page.locator('.dropped-pill').textContent(),'2 missed','pill starts at 2 missed');

    await page.locator('.dropped-pill').click();
    await page.locator('#slipped-sheet.open .dropped-item').first().waitFor();
    assert.equal(await page.locator('#slipped-sheet .dropped-item').count(),2,'sheet lists both misses');
    assert.equal(await page.locator('#slipped-sheet .dropped-hide').count(),2,'each row has a hide control');

    await page.locator('#slipped-sheet .dropped-item:has-text("Walk") .dropped-hide').click();
    await page.waitForFunction(()=>document.querySelector('.dropped-pill')?.textContent.trim() === '1 missed',null,{timeout:5000});
    assert.equal(await page.locator('#slipped-sheet .dropped-item:not(.is-hidden) .dropped-name').textContent(),'Stretch','Walk left missed section');
    assert.equal(await page.locator('#slipped-sheet .dropped-item.is-hidden .dropped-name').textContent(),'Walk','Walk moved to hidden until tonight');
    assert.equal(await page.locator('.slipped-section-head').nth(1).textContent(),'hidden until tonight','hidden section labeled');

    const afterHide = await page.evaluate(()=>{
      const walk = load().find(h=>h.name === 'Walk');
      const names = [...document.querySelectorAll('.ting-name')].map(el=>el.textContent.trim());
      return {snoozedUntil:walk && walk.snoozedUntil,homeHasWalk:names.includes('Walk')};
    });
    assert.equal(afterHide.snoozedUntil,null,'hide is not a snooze');
    assert.equal(afterHide.homeHasWalk,true,'Walk remains on Home');

    await page.locator('#slipped-sheet .dropped-item:has-text("Stretch") .dropped-hide').click();
    await page.waitForSelector('.dropped-pill.is-quiet',{timeout:5000});
    const quietHide = await page.evaluate(()=>{
      const pill = document.querySelector('.dropped-pill');
      return {
        quiet:pill && pill.classList.contains('is-quiet'),
        label:pill && pill.getAttribute('aria-label'),
        text:(pill && pill.textContent || '').replace(/\s+/g,' ').trim(),
        sheetOpen:document.getElementById('slipped-sheet').classList.contains('open'),
        hiddenCount:document.querySelectorAll('#slipped-sheet .dropped-item.is-hidden').length
      };
    });
    assert.equal(quietHide.quiet,true,'amber count replaced by quiet chip');
    assert.equal(quietHide.label,'hidden until tonight');
    assert.doesNotMatch(quietHide.text,/missed/i);
    assert.ok(quietHide.sheetOpen && quietHide.hiddenCount === 2);

    await page.locator('#slipped-sheet .dropped-item:has-text("Walk") .dropped-show').click();
    await page.waitForFunction(()=>{
      const pill = document.querySelector('.dropped-pill');
      return pill && !pill.classList.contains('is-quiet') && pill.textContent.trim() === '1 missed';
    },null,{timeout:5000});
    assert.equal(await page.locator('#slipped-sheet .dropped-item:not(.is-hidden) .dropped-name').textContent(),'Walk');

    await page.locator('#slipped-sheet .dropped-item:has-text("Walk") .dropped-hide').click();
    await page.locator('#action-undo').click();
    await page.waitForFunction(()=>document.querySelector('.dropped-pill')?.textContent.trim() === '1 missed',null,{timeout:5000});
    assert.equal(await page.locator('#slipped-sheet .dropped-item:not(.is-hidden):has-text("Walk")').count(),1,'undo restores hidden row');

    const clocks = await page.evaluate(()=>{
      const dropped = collectDroppedItems(load(),sortSettings,[]);
      const walk = dropped.find(row=>row.name === 'Walk');
      hideMissedRow(walk);
      const morning = Date.now();
      const late = dayStart(morning) + 23 * 3600000 + 59 * 60000;
      const next = dayStart(morning) + 86400000 + 60000;
      const morningRow = {hid:'repeat',expectedDay:todayIso(),occurrenceKey:'morning',name:'Practice'};
      const afternoonRow = {hid:'repeat',expectedDay:todayIso(),occurrenceKey:'afternoon',name:'Practice'};
      hideMissedRow(morningRow);
      const split = partitionDroppedItems([morningRow,afternoonRow]);
      const visible = partitionDroppedItems(dropped).visible.map(row=>row.name);
      let assistantText = '';
      if(typeof assistantAnswerMissed === 'function'){
        const ctx = typeof assistantBuildContext === 'function'
          ? assistantBuildContext()
          : {data:load(),settings:sortSettings,now:Date.now()};
        assistantText = (assistantAnswerMissed(ctx) || {}).text || '';
      }
      return {
        activeNow:missedHideIsActive(walk,morning),
        activeLate:missedHideIsActive(walk,late),
        activeNext:!missedHideIsActive(walk,next),
        hiddenIds:split.hidden.map(row=>row.occurrenceKey),
        visibleIds:split.visible.map(row=>row.occurrenceKey),
        visibleNames:visible,
        assistantText
      };
    });
    assert.ok(clocks.activeNow && clocks.activeLate,'hide stays in effect through 23:59');
    assert.ok(clocks.activeNext,'hide expires after local midnight');
    assert.deepEqual(clocks.hiddenIds,['morning'],'hiding morning does not hide afternoon');
    assert.deepEqual(clocks.visibleIds,['afternoon'],'afternoon stays in missed count');
    assert.ok(!clocks.visibleNames.includes('Walk'),'partition omits hidden Walk');
    if(clocks.assistantText)assert.doesNotMatch(clocks.assistantText,/Walk/i,'assistant missed list omits hidden names');

    await page.locator('#slipped-close').click();
    await page.waitForSelector('#slipped-sheet:not(.open)',{timeout:3000});

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Unplaced planner leftovers separated from missed count
    // ════════════════════════════════════════════════════════════════════════
    const unplacedSettings = {
      preset:'todayFirst',showWeekOnHome:true,agendaOptimizer:false,
      topics:[],locations:[],travel:{},defaultTravelMode:'driving',
      blockedTimes:[
        {label:'sleep',days:[],start:0,end:420},
        {label:'afternoon',days:[],start:720,end:1440}
      ]
    };
    const unplacedHabits = [
      {hid:'read-1',name:'Read',emoji:'📚',type:'keepup',target:1,durationMinutes:30,
        lastLog:now - 2 * dayMs,logs:[now - 2 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:null,dueDate:null,priority:1},
      {hid:'walk-1',name:'Walk',emoji:'🚶',type:'keepup',target:1,durationMinutes:30,
        allowedTimeStart:360,allowedTimeEnd:540,
        lastLog:now - 2 * dayMs,logs:[now - 2 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:null,dueDate:null,priority:1},
      {hid:'report-1',name:'Ship report',emoji:'📄',type:'task',target:null,durationMinutes:720,
        logs:[],lastLog:null,createdAt:now - 30 * dayMs,dueDate:now,eventTime:null,
        flexibilityDays:0,delayAllowanceDays:0,pinned:false,snoozedUntil:null,
        markDone:true,priority:1},
      {hid:'someday-1',name:'Someday note',emoji:'📝',type:'task',target:null,durationMinutes:30,
        logs:[],lastLog:null,createdAt:now - 30 * dayMs,dueDate:null,eventTime:null,
        flexibilityDays:0,pinned:false,snoozedUntil:null,markDone:true,priority:2},
      {hid:'snooze-1',name:'Parked',emoji:'🌙',type:'keepup',target:1,durationMinutes:30,
        lastLog:now - 2 * dayMs,logs:[now - 2 * dayMs],createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,snoozedUntil:now + 2 * dayMs,dueDate:null,priority:1},
      {hid:'future-task',name:'Tomorrow report',emoji:'📄',type:'task',target:null,durationMinutes:720,
        logs:[],lastLog:null,createdAt:now - 30 * dayMs,dueDate:now + dayMs,eventTime:null,
        earlyWindowDays:1,delayAllowanceDays:0,pinned:false,markDone:true,priority:1},
      {hid:'future-habit',name:'Tomorrow rhythm',emoji:'📚',type:'keepup',target:7,durationMinutes:720,
        logs:[now - 6 * dayMs],lastLog:now - 6 * dayMs,createdAt:now - 30 * dayMs,
        flexibilityDays:0,pinned:false,dueDate:null,priority:1},
      {hid:'future-deadline',name:'Later deadline',emoji:'📚',type:'keepup',target:7,durationMinutes:720,
        logs:[],lastLog:null,createdAt:now - 30 * dayMs,planByDate:now + 2 * dayMs,
        flexibilityDays:0,pinned:false,dueDate:null,priority:1},
      {hid:'past-only',name:'Yesterday only',emoji:'📚',type:'keepup',target:1,durationMinutes:720,
        logs:[],lastLog:null,createdAt:now - 30 * dayMs,
        allowedWeekdays:[(clock.getDay()+6)%7],flexibilityDays:0,pinned:false,dueDate:null,priority:1}
    ];

    async function paintUnplaced(){
      await page.evaluate(({habits,settings})=>{
        localStorage.setItem('tings_v2',JSON.stringify(habits));
        localStorage.setItem('tings_app_settings_v2',JSON.stringify(settings));
        const yesterday = dateKey(Date.now()-86400000);
        localStorage.setItem('tings_today_suggested_v1',JSON.stringify({
          day:yesterday,hids:{'past-only':{first:Date.now()-86400000}},
          expectations:{[yesterday]:{hids:['past-only'],renderedHids:['past-only']}}
        }));
        localStorage.removeItem('tings_missed_hidden_v1');
        sortSettings = loadSortSettings();
        render({__optimizedWeek:buildWeekAgenda(load(),sortSettings,7)});
      },{habits:unplacedHabits,settings:unplacedSettings});
    }

    await paintUnplaced();
    await page.waitForSelector('.dropped-pill',{timeout:10000});
    const pillText = (await page.locator('.dropped-pill').textContent()).replace(/\s+/g,' ').trim();
    assert.equal(pillText,'1 missed','home count ignores unplaced task');
    assert.equal(await page.locator('.dropped-pill').getAttribute('data-kind'),'missed');

    await page.locator('.dropped-pill').click();
    await page.locator('#slipped-sheet.open .dropped-item').first().waitFor();
    const sheet = await page.evaluate(()=>({
      title:document.getElementById('slipped-title').textContent.trim(),
      sections:[...document.querySelectorAll('#slipped-sheet .slipped-section-head')].map(el=>el.textContent.trim()),
      missed:[...document.querySelectorAll('#slipped-sheet .dropped-item:not([data-unplaced]) .dropped-name')].map(el=>el.textContent.trim()),
      unplaced:[...document.querySelectorAll('#slipped-sheet .dropped-item[data-unplaced="1"] .dropped-name')].map(el=>el.textContent.trim()),
      unplacedCue:[...document.querySelectorAll('#slipped-sheet .dropped-item[data-unplaced="1"] small')].map(el=>el.textContent.trim()),
      unplacedHide:document.querySelectorAll('#slipped-sheet .dropped-item[data-unplaced="1"] .dropped-hide, #slipped-sheet .dropped-item[data-unplaced="1"] .dropped-show').length,
      missedHide:document.querySelectorAll('#slipped-sheet .dropped-item:not([data-unplaced]) .dropped-hide').length
    }));
    assert.equal(sheet.title,'missed · today');
    assert.equal(sheet.sections[0],'missed · today');
    assert.ok(sheet.sections.includes('not placed'));
    assert.deepEqual(sheet.missed,['Walk']);
    assert.deepEqual(sheet.unplaced,['Ship report']);
    assert.equal(sheet.unplacedCue[0],'No room on the agenda');
    assert.equal(sheet.unplacedHide,0);
    assert.equal(sheet.missedHide,1);

    const listed = await page.evaluate(()=>collectUnplacedAgendaItems(load(),sortSettings,collectDroppedItems(load(),sortSettings,[])).map(row=>row.name));
    assert.deepEqual(listed,['Ship report']);

    const futureLink = await page.evaluate(()=>{
      const data = load();
      _homeRenderedWeek.days[1].linkOmissions = [{subjectHid:'future-habit',reason:'Partner does not fit tomorrow'}];
      return collectUnplacedAgendaItems(data,sortSettings,collectDroppedItems(data,sortSettings,[])).some(row=>row.hid==='future-habit');
    });
    assert.equal(futureLink,false,'future link omission does not create notification today');

    await page.locator('#slipped-close').click();
    await page.waitForSelector('#slipped-sheet:not(.open)',{timeout:3000});
    unplacedHabits.splice(1,1);
    await paintUnplaced();
    await page.waitForSelector('.dropped-pill.is-quiet',{timeout:5000});
    const quietUnplaced = await page.evaluate(()=>{
      const pill = document.querySelector('.dropped-pill');
      return {kind:pill?.dataset.kind,label:pill?.getAttribute('aria-label'),text:(pill?.textContent || '').replace(/\s+/g,' ').trim()};
    });
    assert.equal(quietUnplaced.kind,'unplaced');
    assert.equal(quietUnplaced.label,'not placed');
    assert.doesNotMatch(quietUnplaced.text,/missed|\d/);

    await page.locator('.dropped-pill').click();
    await page.locator('#slipped-sheet.open .dropped-item[data-unplaced="1"]').waitFor();
    assert.equal(await page.locator('#slipped-sheet [data-section="unplaced"]').isVisible(),false,
      'The unplaced-only page uses its title instead of repeating the section heading');
    const only = await page.evaluate(()=>({
      title:document.getElementById('slipped-title').textContent.trim(),
      sections:[...document.querySelectorAll('#slipped-sheet .slipped-section-head')].map(el=>el.textContent.trim()),
      names:[...document.querySelectorAll('#slipped-sheet .dropped-name')].map(el=>el.textContent.trim())
    }));
    assert.equal(only.title,'not placed · today');
    assert.deepEqual(only.sections,['not placed']);
    assert.deepEqual(only.names,['Ship report']);

    await page.locator('#slipped-sheet .dropped-item[data-unplaced="1"] .dropped-log').click();
    await page.waitForFunction(()=>{
      const task = load().find(h=>h.name === 'Ship report');
      const pill = document.querySelector('.dropped-pill');
      return task && isTaskDone(task) && !pill && !document.getElementById('slipped-sheet').classList.contains('open');
    },null,{timeout:8000});

    // Tomorrow header shows "not placed" when due/planned work for tomorrow
    // fails to fit, skips one-off tasks already placed today, and opens the
    // unplaced sheet scoped to tomorrow without a today-log button.
    await page.evaluate(()=>{
      const todayBase = dayStart(Date.now());
      const tomorrowBase = offsetCalendarDay(todayBase,1);
      const nextData = [
        {
          hid:'today-ok-task',name:'Today task',type:'task',target:1,durationMinutes:30,
          dueDate:todayBase,priority:2,logs:[],plannedLogs:[]
        },
        {
          hid:'tmrw-blocked-habit',name:'Morning run',type:'keepup',target:1,durationMinutes:45,
          allowedTimeStart:480,allowedTimeEnd:540,priority:1,logs:[],plannedLogs:[]
        },
        {
          hid:'tmrw-due-task',name:'File taxes',type:'task',target:null,durationMinutes:60,
          allowedTimeStart:480,allowedTimeEnd:570,dueDate:tomorrowBase,priority:0,logs:[],plannedLogs:[],markDone:true
        }
      ];
      updateSortSetting({
        blockedTimes:[{id:'b-tmrw',label:'Flight',start:420,end:600,days:[]}]
      },{renderNow:false});
      save(nextData);
      render();
    });
    await page.waitForSelector('.section-header[data-label="tomorrow"] .unplaced-pill',{timeout:10000});
    await page.waitForFunction(()=>!document.getElementById('list')?.classList.contains('is-agenda-updating'),null,{timeout:10000});
    const tomorrowSetup = await page.evaluate(()=>{
      const pill = document.querySelector('.section-header[data-label="tomorrow"] .unplaced-pill');
      return {
        text:(pill?.textContent || '').replace(/\s+/g,' ').trim(),
        aria:pill?.getAttribute('aria-label') || ''
      };
    });
    assert.equal(tomorrowSetup.text,'2 not placed','tomorrow header displays count of unplaced items');
    assert.match(tomorrowSetup.aria,/2 not placed on tomorrow/i);

    await page.locator('.section-header[data-label="tomorrow"] .unplaced-pill').click();
    await page.locator('#slipped-sheet.open .dropped-item[data-unplaced="1"]').first().waitFor();
    const tomorrowSheet = await page.evaluate(()=>({
      title:document.getElementById('slipped-title')?.textContent?.trim(),
      sub:document.querySelector('#slipped-sheet .sheet-sub')?.textContent?.trim(),
      names:[...document.querySelectorAll('#slipped-sheet .dropped-name')].map(el=>el.textContent.trim()),
      cues:[...document.querySelectorAll('#slipped-sheet .dropped-copy small')].map(el=>el.textContent.trim()),
      logButtons:document.querySelectorAll('#slipped-sheet .dropped-log').length
    }));
    assert.equal(tomorrowSheet.title,'not placed · tomorrow');
    assert.match(tomorrowSheet.sub,/tomorrow/i);
    assert.deepEqual(tomorrowSheet.names,['File taxes','Morning run'],'skips task already placed today and lists tomorrow unplaced items');
    assert.ok(tomorrowSheet.cues.some(c=>/Flight/i.test(c)),`reports busy-time block reason (${tomorrowSheet.cues.join(' | ')})`);
    assert.equal(tomorrowSheet.logButtons,0,'future unplaced rows do not offer a today-log checkmark');

    // Tapping a tomorrow unplaced row opens its detail sheet for editing.
    await page.locator('#slipped-sheet .dropped-item').filter({hasText:'Morning run'}).click();
    await page.waitForSelector('#detail-sheet.open',{timeout:5000});

    assert.deepEqual(errors,[],`unexpected page errors: ${errors.join(' | ')}`);
    console.log('PASS missed-sheet: hide until midnight, undo/expiry, and unplaced planner leftovers');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exit(1);});
