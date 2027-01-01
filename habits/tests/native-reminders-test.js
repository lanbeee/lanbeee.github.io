// Native phone reminders: per-item/busy projection, permissions, drop warnings,
// alarm completions, notification sounds, card-level overrides, and task/event alerts.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const BASE = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    // New-item defaults are device-local. Exercise the real Add path so the
    // choices must follow the ID assigned during normalization.
    {
      const page = await browser.newPage({viewport:{width:390,height:844},serviceWorkers:'block'});
      await page.addInitScript(()=>{
        localStorage.setItem('tings_coach_install_v2','done');
        localStorage.setItem('tings_coach_essentials_v2','done');
      });
      // A new event starts at the next half hour. Close to it, the reminder
      // moves to the start, so the clock must not decide this check.
      await page.clock.setFixedTime(new Date().setHours(9,5,0,0));
      await page.goto(BASE,{waitUntil:'load'});
      assert.equal(await page.locator('#native-reminder-defaults').count(),0);
      await page.evaluate(()=>{
        window.prompts = 0;
        window.TingsNative = {isNative:true,notifications:{
          permissions:async()=>({display:'prompt'}),
          requestPermissions:async()=>{window.prompts++;return {display:'granted'};}
        }};
        queueNativeReminders = ()=>{};
        initNativeReminderDefaults();
      });
      assert.deepEqual(await page.locator('#native-reminder-defaults select').evaluateAll(nodes=>nodes.map(n=>n.value)),['15','0','0']);
      await page.locator('#open-add').click();
      await page.locator('#type-seg [data-v="event"]').click();
      await page.locator('#ting-message').fill('Book club');
      assert.equal(await page.evaluate(()=>window.prompts),0);
      await page.locator('#do-save').click();
      const event = await page.evaluate(()=>{
        const h = load().find(h=>h.name==='Book club'),prefs = nativeReminderPreferences();
        return [window.prompts,prefs.enabled,prefs.items['item:'+h.hid]];
      });
      assert.deepEqual(event,[1,true,{start:'notification',startLeadMinutes:15}]);
      assert.equal(await page.locator('#detail-native-reminders [data-reminder-edge="start"]').inputValue({timeout:3000}),'notification');
      assert.equal(await page.locator('#detail-native-reminders [aria-label="event reminder timing"]').inputValue({timeout:3000}),'15');
      const batch = await page.evaluate(async()=>{
        const items = [
          {hid:'deadline',type:'task',priority:1,dueDate:Date.now()+86400000},
          {hid:'late',type:'task',priority:1,dueDate:Date.now()-86400000},
          {hid:'timed',type:'task',priority:0,dueDate:Date.now(),eventTime:Date.now()},
          {hid:'undated',type:'task',priority:1},
          {hid:'routine',type:'keepup',priority:0},
          {hid:'limit',type:'reduce',priority:1},
          {hid:'stop',type:'zero',priority:0},
          {hid:'ordinary',type:'keepup',priority:2},
          // Without a high priority it takes a set time or a due date.
          {hid:'dated',type:'task',priority:2,dueDate:Date.now()+86400000},
          {hid:'clock',type:'keepup',priority:2,durationMinutes:10,allowedTimeStart:480,allowedTimeEnd:540},
          {hid:'mornings',type:'keepup',priority:2,durationMinutes:10,allowedTimeStart:360,allowedTimeEnd:720},
          {hid:'someday',type:'task',priority:2}
        ];
        await nativeApplyNewItemReminders(items);
        const setTiming = (key,value)=>{
          const select = document.getElementById('default-reminder-'+key);
          select.value = value;
          select.dispatchEvent(new Event('change'));
        };
        setTiming('events','off');
        setTiming('habits','10');
        setTiming('tasks','30');
        await nativeApplyNewItemReminders([{hid:'early',type:'keepup',priority:1},{hid:'work',type:'task',priority:0}]);
        await nativeApplyNewItemReminders([{hid:'event',appointment:{},priority:0,type:'task'}]);
        const prefs = nativeReminderPreferences();
        delete prefs.items['item:'+load().find(h=>h.name==='Book club').hid];
        return [window.prompts,prefs.enabled,prefs.items];
      });
      const start = {start:'notification'};
      assert.deepEqual(batch,[1,true,{
        'item:deadline':{due:'notification',dueDaysBefore:0,dueMinute:540},
        'item:dated':{due:'notification',dueDaysBefore:0,dueMinute:540},'item:clock':start,
        'item:early':{start:'notification',startLeadMinutes:10},
        'item:work':{start:'notification',startLeadMinutes:30},
        'item:late':start,'item:timed':start,'item:undated':start,'item:routine':start,'item:limit':start
      }]);
      // An ordinary task with a due date, saved on the add screen, and an event that
      // is closer than its usual 15 minutes.
      await page.evaluate(()=>{document.querySelectorAll('.sheet-wrap.open').forEach(sheet=>closeSheet(sheet.id));});
      await page.locator('#open-add').click();
      await page.locator('#type-seg [data-v="task"]').click();
      await page.locator('#ting-message').fill('Return the drill');
      await page.evaluate(()=>{const input = $('ting-due-date') || $('due-date');input.value = dateKey(Date.now()+86400000);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));});
      await page.locator('#do-save').click();
      assert.deepEqual(await page.evaluate(()=>{
        const h = load().find(h=>h.name==='Return the drill'), soon = new Date(Date.now()+300000);
        return [Boolean(h.dueDate),nativeReminderPreferences().items['item:'+h.hid],
          nativeNewItemReminder({type:'task',priority:2,durationMinutes:30,appointment:{repeat:'once',startDate:dateKey(soon),startMinute:soon.getHours()*60+soon.getMinutes(),exceptions:{}}},{events:'15'})];
      }),[true,{due:'notification',dueDaysBefore:0,dueMinute:540},start]);
      const denied = await page.evaluate(async()=>{
        localStorage.removeItem(NATIVE_REMINDERS_KEY);
        window.TingsNative.notifications.requestPermissions = async()=>{window.prompts++;return {display:'denied'};};
        for(const hid of ['first','second'])await nativeApplyNewItemReminders([{hid,type:'keepup',priority:1}]);
        const prefs = nativeReminderPreferences();
        return [window.prompts,prefs.enabled,prefs.items];
      });
      assert.deepEqual(denied,[2,false,{}]);
      const disabled = await page.evaluate(async()=>{
        localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:4,enabled:false,items:{'item:kept':{start:'off'}}}));
        await nativeApplyNewItemReminders(['kept','new'].map(hid=>({hid,type:'task',priority:1})));
        const prefs = nativeReminderPreferences();
        return [window.prompts,prefs.enabled,prefs.items];
      });
      assert.deepEqual(disabled,[2,false,{'item:kept':{start:'off'}}]);
      await page.close();
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Core reminder projection, permissions, drop warnings, completions,
    //         lock-screen toggle, and background-location disclosure
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:412,height:915},serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.addInitScript(()=>{
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_coach_essentials_v2','done');
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
        });
        await page.goto(BASE,{waitUntil:'load'});
        assert.equal(await page.locator('#native-reminder-controls').count(),0,'PWA hides native controls');

        const permissionFlows = await page.evaluate(async()=>{
          const original = {native:window.TingsNative,reconcile:reconcileNativeReminders,toast:showToast,prefs:localStorage.getItem(NATIVE_REMINDERS_KEY)};
          const results = [];
          try{
            reconcileNativeReminders = async()=>{};showToast = ()=>{};
            for(const scenario of [
              {mode:'notification',display:'prompt',grant:true},
              {mode:'alarm',display:'prompt',grant:true,exact:'denied',alarmGrant:true},
              {mode:'notification',display:'granted',enabled:true},
              {mode:'alarm',display:'granted',exact:'granted'},
              {mode:'notification',display:'denied',grant:false},
              {mode:'alarm',display:'granted',exact:'denied',alarmGrant:false},
              {mode:'off',display:'denied'},
              {mode:'notification',display:'denied',grant:true,enabled:true},
              {mode:'notification',edge:'missed',display:'granted',exact:'denied',alarmGrant:true},
              {mode:'notification',edge:'missed',display:'granted',exact:'denied',alarmGrant:false}
            ]){
              const calls = [];
              const initial = {version:3,enabled:Boolean(scenario.enabled),items:{'item:permission':{start:scenario.mode==='off'?'alarm':'off',end:'notification'}}};
              localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(initial));
              window.TingsNative = {isNative:true,notifications:{
                permissions:async()=>{calls.push('check');return {display:scenario.display};},
                requestPermissions:async()=>{
                  calls.push('notifications');
                  const prefs = nativeReminderPreferences();prefs.items['item:other'] = {end:'notification'};
                  localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
                  return {display:scenario.grant?'granted':'denied'};
                },
                exactAlarmPermission:async()=>{calls.push('exact-check');return {exact_alarm:scenario.exact};},
                requestExactAlarmPermission:async()=>{calls.push('exact-request');return {exact_alarm:scenario.alarmGrant?'granted':'denied'};}
              }};
              const controls = nativeItemReminderControls('item:permission','Permission test');document.body.append(controls);
              const select = controls.querySelector(`[data-reminder-edge="${scenario.edge || 'start'}"]`);
              select.value = scenario.mode;select.dispatchEvent(new Event('change'));
              while(select.disabled)await new Promise(resolve=>setTimeout(resolve,10));
              results.push({calls,prefs:nativeReminderPreferences(),value:select.value});controls.remove();
            }
            return results;
          }finally{
            window.TingsNative = original.native;reconcileNativeReminders = original.reconcile;showToast = original.toast;
            if(original.prefs===null)localStorage.removeItem(NATIVE_REMINDERS_KEY);else localStorage.setItem(NATIVE_REMINDERS_KEY,original.prefs);
          }
        });
        assert.deepEqual(permissionFlows[0].calls,['check','notifications']);
        assert.equal(permissionFlows[0].prefs.enabled,true);
        assert.equal(permissionFlows[0].prefs.items['item:permission'].start,'notification');
        assert.equal(permissionFlows[0].prefs.items['item:permission'].end,'notification');
        assert.equal(permissionFlows[0].prefs.items['item:other'].end,'notification');
        assert.deepEqual(permissionFlows[1].calls,['check','notifications','exact-check','exact-request']);
        assert.equal(permissionFlows[1].prefs.items['item:permission'].start,'alarm');
        assert.deepEqual(permissionFlows[2].calls,['check']);
        assert.deepEqual(permissionFlows[3].calls,['check','exact-check']);
        for(const i of [4,5]){
          assert.equal(permissionFlows[i].prefs.enabled,false);
          assert.equal(permissionFlows[i].prefs.items['item:permission'].start,'off');
          assert.equal(permissionFlows[i].value,'off');
        }
        assert.deepEqual(permissionFlows[6].calls,[]);
        assert.equal(permissionFlows[6].prefs.enabled,false);
        assert.equal(permissionFlows[6].prefs.items['item:permission'].start,'off');
        assert.deepEqual(permissionFlows[7].calls,['check','notifications']);
        assert.deepEqual(permissionFlows[8].calls,['check','exact-check','exact-request']);
        assert.equal(permissionFlows[8].prefs.items['item:permission'].missed,'notification');
        assert.equal(permissionFlows[9].prefs.items['item:permission'].missed || 'off','off');

        const fluid = await page.evaluate(()=>{
          const now = Date.now(), minute = 60000, dayBase = dayStart(now), dayKey = dateKey(now);
          const data = normalize([{hid:'flex',name:'Study',type:'task',breakable:true,durationMinutes:90,minChunkMinutes:15,logs:[]}]);
          const settings = {...loadSortSettings(),blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{}};
          const prefs = {enabled:true,items:{'item:flex':{start:'notification',startLeadMinutes:15}}};
          const pack = (...times)=>({days:[{dayBase,dayKey,timeline:times.map((t,i)=>({
            kind:'fill',i:0,h:data[0],chunkIndex:i,start:now+t*minute,end:now+(t+30)*minute
          }))}]});
          const project = week=>nativeReminderEvents(week,data,settings,prefs,now);
          const week = pack(40,120), first = project(week);
          week.forecastRevision = 'same';
          week.dropForecast = {futureWeek:pack(18,160),targetAt:now+10*minute,checkedAt:now,
            revision:'same',planKey:agendaForecastPlanKey(week,data)};
          const speculative = project(week);
          const moved = project(pack(165,70));
          const close = project(pack(3)), justStarted = project(pack(-0.5)), old = project(pack(-10));
          const removed = project(pack());
          data[0].logs = [{ts:now-1,minutes:30}];
          data[0].lastLog = now-1;
          const next = project(pack(155));
          data[0].logs = [{ts:now-1,minutes:90}];
          return {now,first,speculative,moved,close,justStarted,old,removed,next,done:project(pack(155))};
        });
        assert.equal(fluid.first.length,2);
        assert.notEqual(fluid.first[0].key,fluid.first[1].key);
        assert.deepEqual(fluid.speculative,fluid.first,'an unadopted forecast cannot lose or move a live start');
        assert.deepEqual(fluid.moved.map(e=>e.key),fluid.first.map(e=>e.key),'clock and row ordering do not change receipts');
        assert.deepEqual(fluid.moved.map(e=>e.at-fluid.now),[55*60000,150*60000]);
        assert.equal(fluid.next[0].key,fluid.first[1].key,'logging the first session keeps the next one distinct');
        for(const events of [fluid.close,fluid.justStarted]){
          assert.equal(events[0].at,fluid.now+2000);
          assert.equal(events[0].leadMinutes,15);
          assert.equal(events[0].key,fluid.first[0].key);
        }
        for(const events of [fluid.old,fluid.removed,fluid.done])assert.deepEqual(events,[]);

        const result = await page.evaluate(()=>{
          const now = Date.now(), base = dayStart(now)+86400000, start = base+10*3600000;
          const data = normalize([{hid:'notification-task',name:'Task',type:'task',eventTime:start,durationMinutes:30,logs:[]},{hid:'notification-habit',name:'Habit',type:'keepup',target:1,durationMinutes:30,logs:[]}]);
          const week = {days:[{dayBase:base,dayKey:dateKey(base),isToday:false,timeline:data.map((h,i)=>({kind:'fill',h,i,locationId:i===0?'shop':'home',start:start+i*3600000,end:start+i*3600000+1800000}))}]};
          const settings = {...loadSortSettings(),blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{},locations:[],homeExtraMode:'compact'};
          const prefs = {version:2,enabled:true,items:{'item:notification-task':{start:'alarm',end:'off'},'item:notification-habit':{start:'notification',end:'notification'}}};
          const initial = nativeReminderEvents(week,data,settings,prefs,now);
          const moved = structuredClone(week);moved.days[0].timeline[1].start += 600000;moved.days[0].timeline[1].end += 600000;
          const rescheduled = nativeReminderEvents(moved,data,settings,prefs,now);
          const earlyPrefs = structuredClone(prefs);
          earlyPrefs.items['item:notification-task'].startLeadMinutes = 30;
          earlyPrefs.items['item:notification-habit'].dates = {[dateKey(base)]:{startLeadMinutes:10}};
          const early = nativeReminderEvents(moved,data,settings,earlyPrefs,now);
          const removed = nativeReminderEvents(week,data.slice(0,1),settings,prefs,now);
          const defaults = nativeReminderEvents(week,data,settings,{...NATIVE_REMINDER_DEFAULTS,enabled:true},now);
          const completed = structuredClone(data);completed[0].logs = [{ts:now}];completed[0].lastLog = now;
          const done = nativeReminderEvents(week,completed,settings,prefs,now);
          settings.locations = [{id:'home',name:'Home',lat:40,lng:-74},{id:'shop',name:'Shop',lat:40.02,lng:-74.01}];
          settings.blockedTimes = [{reminderId:'sleep',label:'Sleep',start:0,end:480,days:[],locationId:'home'},{reminderId:'work',label:'Work',start:720,end:780,days:[],locationId:'shop'}];
          prefs.items['busy:sleep'] = {end:'notification'};
          prefs.items['busy:work'] = {start:'alarm',travelStart:'notification',travelEnd:'alarm'};
          prefs.items['item:notification-task'].travelStart = 'alarm';
          const withTravel = nativeReminderEvents(week,data,settings,prefs,now);
          const baselineTravel = withTravel.find(e=>e.owner==='item:notification-task' && e.reminderEdge==='travelStart');
          prefs.items['item:notification-task'].travelLeadMinutes = 10;
          const withLead = nativeReminderEvents(week,data,settings,prefs,now);
          const leadTravel = withLead.find(e=>e.owner==='item:notification-task' && e.reminderEdge==='travelStart');
          const lateLead = nativeReminderEvents(week,data,settings,prefs,baselineTravel.at-60000).find(e=>e.owner==='item:notification-task' && e.reminderEdge==='travelStart');
          const renamed = {...settings,blockedTimes:settings.blockedTimes.map(b=>({...b,label:b.label+' renamed'}))};
          const afterRename = nativeReminderEvents(week,data,renamed,prefs,now);
          return {initial,rescheduled,early,removed,defaults,done,withTravel,afterRename,baselineTravel,leadTravel,lateLead};
        });
        assert.equal(result.initial.length,3);
        assert.deepEqual(result.early.map(e=>e.key),result.rescheduled.map(e=>e.key));
        assert.deepEqual(result.early.map(e=>e.agendaAt-e.at),[30*60000,10*60000,0]);
        assert.deepEqual(result.early.map(e=>e.agendaAt),result.rescheduled.map(e=>e.agendaAt));
        assert.equal(result.initial.find(e=>e.title==='Task').upNext,false);
        assert.equal(result.initial.find(e=>e.title==='Habit' && e.reminderEdge==='start').upNext,true);
        assert.equal(result.initial.find(e=>e.reminderEdge==='end').upNext,false);
        assert.equal(result.withTravel.find(e=>e.owner==='busy:work' && e.reminderEdge==='start').upNext,false);
        assert.equal(result.leadTravel.upNext,false);
        assert.equal(result.rescheduled.find(e=>e.title==='Habit').notificationGroup,result.initial.find(e=>e.title==='Habit').notificationGroup);
        assert(result.initial.every(e=>e.expiresAt>e.at));
        assert.equal(result.initial.find(e=>e.title==='Task').delivery,'alarm');
        assert.equal(result.initial.filter(e=>e.title==='Habit').every(e=>e.delivery==='notification'),true);
        assert.equal(result.rescheduled.find(e=>e.title==='Habit').at-result.initial.find(e=>e.title==='Habit').at,600000);
        assert.equal(result.rescheduled.find(e=>e.title==='Habit').key,result.initial.find(e=>e.title==='Habit').key);
        assert.equal(result.baselineTravel.at-result.leadTravel.at,10*60000);
        assert.equal(result.baselineTravel.key,result.leadTravel.key);
        assert.equal(result.leadTravel.completion,undefined);
        assert.equal(result.initial[0].completion.hid,'notification-task');
        assert.equal(result.lateLead.at,result.baselineTravel.at-60000+2000);
        assert.equal(result.removed.length,1);
        assert.equal(result.defaults.length,0);
        assert.equal(result.done.some(e=>e.title==='Task'),false);
        assert.equal(result.withTravel.filter(e=>e.reminderEdge==='travelStart').length,2);
        assert.equal(result.withTravel.find(e=>e.reminderEdge==='travelStart').owner,'item:notification-task');
        assert.equal(result.withTravel.find(e=>e.owner==='busy:work' && e.reminderEdge==='start').delivery,'alarm');
        assert.equal(result.withTravel.find(e=>e.owner==='busy:work' && e.reminderEdge==='travelStart').delivery,'notification');
        assert.equal(result.withTravel.find(e=>e.owner==='busy:work' && e.reminderEdge==='travelEnd').delivery,'alarm');
        assert.equal(result.withTravel.find(e=>e.owner==='busy:sleep').delivery,'notification');
        assert.equal(result.afterRename.find(e=>e.owner==='busy:work' && e.reminderEdge==='start').delivery,'alarm');

        const warnings = await page.evaluate(()=>{
          const base = dayStart(Date.now()), now = base+10*3600000;
          const settings = {...loadSortSettings(),blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{},locations:[]};
          const data = normalize([
            {hid:'flex',name:'Walk',type:'keepup',target:1,durationMinutes:30,allowedTimeStart:540,allowedTimeEnd:720,logs:[]},
            {hid:'fixed',name:'Appointment',type:'task',eventTime:now,durationMinutes:5,logs:[]},
            {hid:'split',name:'Work',type:'keepup',target:1,breakable:true,durationMinutes:60,minChunkMinutes:15,logs:[]},
            {hid:'options',name:'Separate windows',type:'keepup',target:1,durationMinutes:30,scheduleOptions:[
              {id:'one',start:540,end:720,sameDayMode:'separate'},
              {id:'two',start:600,end:780,sameDayMode:'separate'}],logs:[]},
            {hid:'later',name:'Not allowed yet',type:'keepup',target:1,durationMinutes:30,allowedTimeStart:720,allowedTimeEnd:780,logs:[]}
          ]);
          const day = {dayBase:base,dayKey:dateKey(base),timeline:data.flatMap((h,i)=>{
            const row = {kind:'fill',h,i,start:now,end:now+30*60000,dropAt:base+20*3600000,riskAt:base+9*3600000};
            if(h.hid==='options')return [{...row,scheduleOptionId:'one',occurrenceKey:'one'},{...row,scheduleOptionId:'two',occurrenceKey:'two'}];
            return h.breakable ? [row,{...row,start:now+30*60000,end:now+60*60000}] : [row];
          })};
          const week = {days:[day]}, prefs = {enabled:true,items:Object.fromEntries(data.map(h=>[`item:${h.hid}`,{missed:'notification',missedLeadMinutes:60}]))};
          const withoutForecast = nativeReminderEvents(week,data,settings,prefs,now);
          const forecast = {checkedAt:now,targetAt:now+900000,revision:'fixture',planKey:agendaForecastPlanKey(week,data),
            futureWeek:{days:[{...day,timeline:[]}]},risks:Object.fromEntries(day.timeline.map(row=>[agendaForecastIdentity(row,data),{at:now+900000,reason:'fifteen-minute-loss',validated:true}]))};
          applyAgendaRiskForecast(week,forecast,data);week.forecastRevision = 'fixture';
          plannerPerfResetTryPlace();
          const events = nativeReminderEvents(week,data,settings,prefs,now);
          const background = nativeReminderEvents(week,data,settings,prefs,now-1000,null,now);
          const placementCalls = _plannerPerfTryPlace;
          const late = nativeReminderEvents(week,data,settings,prefs,now+840000).find(e=>e.owner==='item:flex');
          const expired = nativeReminderEvents(week,data,settings,prefs,now+900000).find(e=>e.owner==='item:flex');
          const removed = nativeReminderEvents(week,data.filter(h=>h.hid!=='flex'),settings,prefs,now);
          const completed = structuredClone(data);completed[0].logs = [{ts:now}];completed[0].lastLog = now;
          const realNow = Date.now;Date.now = ()=>now;
          const done = nativeReminderEvents(week,completed,settings,prefs,now);
          Date.now = realNow;
          const venueSettings = {...settings,locations:[{id:'later-place',allowedTimeStart:720,allowedTimeEnd:780}]};
          const venue = structuredClone(week);venue.days[0].timeline[0].locationId = 'later-place';
          venue.dropForecast.planKey = agendaForecastPlanKey(venue,data);
          const venueWarnings = nativeReminderEvents(venue,data,venueSettings,prefs,now);
          const changed = structuredClone(week);changed.days[0].timeline[0].start += 60000;
          const stale = nativeReminderEvents(changed,data,settings,prefs,now);
          return {base,now,events,background,withoutForecast,placementCalls,late,expired,removed,done,stale,venueWarnings};
        });
        const flex = warnings.events.find(e=>e.owner==='item:flex');
        assert(warnings.withoutForecast.length>0 && warnings.withoutForecast.every(e=>e.estimated));
        assert.equal(flex.at,warnings.now+2000);
        assert.equal(flex.agendaAt,warnings.now+900000);
        assert.match(flex.body,/^May drop by /);
        assert.deepEqual(warnings.background,warnings.events);
        assert.equal(flex.upNext,false);
        assert.equal(warnings.placementCalls,0);
        assert.equal(warnings.events.filter(e=>e.owner==='item:split').length,1);
        assert.equal(warnings.events.find(e=>e.owner==='item:split').completion,undefined);
        assert.equal(warnings.events.filter(e=>e.owner==='item:options').length,2);
        assert(!warnings.events.some(e=>e.owner==='item:later' && !e.estimated));
        assert.equal(warnings.late.at,flex.at);
        assert(warnings.expired.estimated);
        assert(!warnings.removed.some(e=>e.owner==='item:flex'));
        assert(!warnings.done.some(e=>e.owner==='item:flex'));
        assert(!warnings.venueWarnings.some(e=>e.owner==='item:flex' && !e.estimated));
        assert(warnings.stale.length>0 && warnings.stale.every(e=>e.estimated));

        const dropOptions = await page.evaluate(()=>{
          const base = dayStart(Date.now()), now = base+10*3600000;
          const data = normalize([{hid:'lead',name:'Lead test',type:'keepup',target:1,durationMinutes:10,logs:[]}]);
          const settings = {...loadSortSettings(),locations:[],blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{}};
          const day = {dayBase:base,dayKey:dateKey(base),timeline:[{kind:'fill',h:data[0],i:0,start:now+30*60000,end:now+40*60000,dropAt:now+60*60000}]};
          const week = {days:[day]}, cases = [];
          for(const delivery of ['notification','alarm'])for(const minutes of [5,15]){
            const prefs = {enabled:true,items:{'item:lead':{missed:delivery,missedLeadMinutes:minutes}}};
            const estimate = nativeReminderEvents(week,data,settings,prefs,now)[0];
            const forecast = {checkedAt:now,targetAt:now+15*60000,revision:'lead',planKey:agendaForecastPlanKey(week,data),
              futureWeek:{days:[{...day,timeline:[]}]},risks:{'lead:main':{at:now+15*60000,validated:true}}};
            const confirmed = {...week,dropForecast:forecast,forecastRevision:'lead'};
            const warning = nativeReminderEvents(confirmed,data,settings,prefs,now)[0];
            const slipped = nativeReminderEvents({days:[{...day,timeline:[]}]},data,settings,prefs,now,week)[0];
            cases.push({delivery,minutes,estimate,warning,slipped});
          }
          const prefs = {enabled:true,items:{'item:lead':{missed:'off',dates:{[day.dayKey]:{missed:'notification',missedLeadMinutes:5}}}}};
          const dateEvent = nativeReminderEvents(week,data,settings,prefs,now)[0];
          const original = localStorage.getItem(NATIVE_REMINDERS_KEY);
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:3,enabled:true,items:{'item:lead':{missed:'alarm',missedLeadMinutes:5}}}));
          const migrated = nativeReminderPreferences();
          nativeSaveReminderPatch(nativeReminderPreferences(),'item:lead',{missed:'notification',missedLeadMinutes:5});
          const reloaded = nativeReminderPreferences();
          if(original===null)localStorage.removeItem(NATIVE_REMINDERS_KEY);else localStorage.setItem(NATIVE_REMINDERS_KEY,original);
          return {now,cases,dateEvent,migrated,reloaded};
        });
        for(const c of dropOptions.cases){
          assert.equal(c.estimate.delivery,c.delivery);assert.equal(c.warning.delivery,c.delivery);assert.equal(c.slipped.delivery,c.delivery);
          assert.equal(c.estimate.agendaAt-c.estimate.at,c.minutes*60000);
          assert.equal(c.warning.at,dropOptions.now+(c.minutes===5 ? 10*60000 : 2000));
          assert.equal(c.slipped.at,dropOptions.now+2000);
          assert.equal(c.estimate.key,dropOptions.cases[0].estimate.key);
        }
        assert.equal(dropOptions.dateEvent.delivery,'notification');
        assert.equal(dropOptions.dateEvent.agendaAt-dropOptions.dateEvent.at,5*60000);
        assert.equal(dropOptions.migrated.items['item:lead'].missed,'alarm');
        assert.equal(dropOptions.migrated.items['item:lead'].missedLeadMinutes,15);
        assert.equal(dropOptions.reloaded.items['item:lead'].missed,'notification');
        assert.equal(dropOptions.reloaded.items['item:lead'].missedLeadMinutes,5);

        const early = await page.evaluate(()=>{
          const base = dayStart(Date.now()), now = base+8*3600000;
          const data = normalize([{hid:'sunset',name:'Sunset habit',type:'keepup',target:1,durationMinutes:10,allowedTimeStart:1080,allowedTimeEnd:1200,logs:[]}]);
          const settings = {...loadSortSettings(),locations:[],blockedTimes:[]};
          const week = {days:[{dayBase:base,dayKey:dateKey(base),timeline:[{kind:'fill',h:data[0],i:0,start:base+18*3600000,end:base+18*3600000+600000,dropAt:base+19*3600000}]}]};
          const prefs = {enabled:true,items:{'item:sunset':{missed:'alarm'}}};
          const estimate = nativeReminderEvents(week,data,settings,prefs,now)[0];
          delete week.days[0].timeline[0].dropAt;
          const fallback = nativeReminderEvents(week,data,settings,prefs,now)[0];
          prefs.items['item:sunset'].missed = 'off';
          return {estimate,fallback,off:nativeReminderEvents(week,data,settings,prefs,now),base};
        });
        assert.equal(early.estimate.at,early.base+(18*60+45)*60000);
        assert(early.estimate.estimated && early.estimate.body.startsWith('May drop around'));
        assert.equal(early.fallback.at,early.base+(19*60+35)*60000+1);
        assert.equal(early.off.length,0);

        const hotPath = await page.evaluate(()=>{
          const base = dayStart(Date.now())+86400000, now = base+8*3600000;
          const settings = {...loadSortSettings(),blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{},locations:[],availabilityMinutes:Array(7).fill(1440)};
          const data = normalize([
            {hid:'flex',name:'Walk',type:'keepup',target:1,durationMinutes:30,allowedTimeStart:540,allowedTimeEnd:720,logs:[]},
            {hid:'fixed',name:'Appointment',type:'task',eventTime:base+10*3600000,durationMinutes:30,logs:[]}
          ]);
          const day = {dayBase:base,dayKey:dateKey(base),timeline:data.map((h,i)=>({kind:'fill',h,i,start:base+10*3600000,end:base+10.5*3600000}))};
          const week = {days:[day]}, prefs = {enabled:true,items:Object.fromEntries(data.map(h=>[`item:${h.hid}`,{missed:'notification',missedLeadMinutes:10}]))};
          const futureMissed = nativeReminderEvents(week,data,settings,prefs,Date.now()).filter(e=>e.reminderEdge==='missed').length;
          annotateAgendaDropTimes(week.days,data,settings,now);
          nativeReminderEvents(week,data,settings,prefs,now);
          plannerPerfResetTryPlace();
          nativeReminderEvents(week,data,settings,prefs,now);
          const cached = _plannerPerfTryPlace;
          plannerPerfResetTryPlace();
          computePlannerExpectationMap(data,settings,1);
          const skipped = _plannerPerfTryPlace;
          plannerPerfResetTryPlace();
          buildWeekAgenda(data,settings,1);
          return {cached,skipped,annotated:_plannerPerfTryPlace,futureMissed};
        });
        assert.equal(hotPath.futureMissed,2);
        assert.equal(hotPath.cached,0);
        assert(hotPath.annotated>hotPath.skipped);

        await page.evaluate(()=>{
          save(normalize([{hid:'ui-one',name:'Morning walk',type:'keepup',target:1,logs:[]},{hid:'ui-two',name:'Read',type:'keepup',target:1,logs:[]}]));
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({enabled:true,habitStart:true,travelStart:true,alarmTypes:{travelStart:true}}));
          window.TingsNative = {isNative:true,alarms:{status:async()=>({pending:0,exact:true,fullScreen:true}),replaceAgenda:async()=>{}},notifications:{permissions:async()=>({display:'granted'}),requestPermissions:async()=>({display:'granted'}),exactAlarmPermission:async()=>({exact_alarm:'granted'}),pending:async()=>({notifications:[]}),replaceAgenda:async()=>{}}};
          initNativeReminders();renderNativeDetailReminders(load()[0]);
        });
        assert.equal(await page.evaluate(()=>document.getElementById('settings-reminders')?.hasAttribute('hidden')),false,'the native wrapper reveals the reminders settings section');
        assert.equal(await page.locator('#native-reminder-controls select').count(),0);
        assert.equal(await page.locator('#detail-native-reminders select[data-reminder-edge]').count(),5);
        const startTiming = page.locator('#detail-native-reminders [aria-label="start reminder timing"]');
        assert.equal(await startTiming.inputValue(),'0');
        await startTiming.selectOption('10',{force:true});
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-one'].startLeadMinutes),10);
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-one'].missed || 'off'),'off');
        await page.locator('#detail-native-reminders select[data-reminder-edge="missed"]').selectOption('alarm',{force:true});
        assert.equal(await page.locator('#detail-native-reminders select[data-reminder-missed-lead]').count(),1);
        await page.locator('#detail-native-reminders select[data-reminder-missed-lead]').selectOption('5',{force:true});
        await page.locator('#detail-native-reminders select[data-reminder-edge="missed"]').selectOption('notification',{force:true});
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-one'].missed),'notification');
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-one'].missedLeadMinutes),5);
        assert.equal(await page.evaluate(()=>nativeReminderMissedLeadMinutes({missedLeadMinutes:60})),15);
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-two'].missed || 'off'),'off');
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-one'].travelStart),'alarm');
        await page.locator('#detail-native-reminders select[data-reminder-edge="start"]').selectOption('off',{force:true});
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:ui-one'].start==='off');
        assert.equal(await startTiming.evaluate(el=>el.closest('.native-reminder-timing').hidden),true);
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:ui-two'].start),'notification');

        const ids = await page.evaluate(()=>{
          updateSortSetting({blockedTimes:[{label:'Busy',start:900,end:960,days:[]},{label:'Busy',start:900,end:960,days:[]}]},{renderNow:false});
          openBusyManager();
          return normalizeBlockedTimes(sortSettings.blockedTimes).map(b=>b.reminderId);
        });
        assert.equal(await page.locator('[data-blocked-row="0"] select[data-reminder-edge="missed"]').count(),0);
        assert.equal(new Set(ids).size,2);
        await page.locator('[data-blocked-row="0"] select[data-reminder-edge="start"]').selectOption('alarm');
        await page.waitForFunction(id=>nativeReminderPreferences().items[`busy:${id}`]?.start==='alarm',ids[0]);
        await page.evaluate(()=>{saveBlockedTimePatch(0,{label:'Renamed'});removeBlockedTime(1);closeBusyManager();});
        assert.equal(await page.evaluate(id=>nativeReminderPreferences().items[`busy:${id}`].start,ids[0]),'alarm');
        await page.locator('#detail-native-reminders select[data-reminder-lead]').selectOption('15',{force:true});
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:ui-one'].travelLeadMinutes===15);

        const completion = await page.evaluate(async()=>{
          save(normalize([{hid:'done-alarm',name:'Read',type:'keepup',target:1,logs:[]},
            {hid:'chunk-alarm',name:'Work',type:'keepup',target:1,breakable:true,durationMinutes:120,logs:[]},
            {hid:'separate-alarm',name:'Practice',type:'keepup',target:1,logs:[makeActualLog(Date.now()-1000,{occurrenceKey:'session-a'})]}]));
          let actions = [{id:'a'.repeat(32),hid:'done-alarm',dayKey:todayIso(),at:Date.now(),minutes:0},
            {id:'b'.repeat(32),hid:'chunk-alarm',dayKey:todayIso(),at:Date.now(),minutes:30},
            {id:'c'.repeat(32),hid:'separate-alarm',dayKey:todayIso(),at:Date.now(),occurrenceKey:'session-b'}];
          let failOnce = true;
          window.TingsNative.alarms.completions = async()=>({actions});
          window.TingsNative.alarms.acknowledge = async id=>{
            if(failOnce){failOnce = false;throw new Error('interrupted ack');}
            actions = actions.filter(a=>a.id!==id);
          };
          try{await consumeNativeAlarmCompletions();}catch(_){}
          await consumeNativeAlarmCompletions();await consumeNativeAlarmCompletions();
          const data = load();
          return {logs:data.map(h=>normalizeLogs(h.logs)),pending:actions.length};
        });
        assert.equal(completion.logs[0].length,1);
        assert.equal(completion.logs[0][0].source,'native_alarm');
        assert.equal(completion.logs[1][0].minutes,30);
        assert.equal(completion.logs[2].length,2);
        assert.equal(completion.pending,0);

        const receivedCompletion = await page.evaluate(async()=>{
          const now = Date.now(), h = normalize([{hid:'remote',name:'Remote',type:'keepup',target:1,logs:[{ts:now+1000,plan:true}]}])[0];
          Storage.writeRaw(KEY,JSON.stringify([h]));
          const log = makeActualLog(now,{operationId:'d'.repeat(32),source:'shared_display'});
          let actions = [{id:'d'.repeat(32),hid:h.hid,dayKey:todayIso(),source:'shared_display',remoteLog:log}];
          let echoes = 0, acks = 0, fail = true;
          const original = onReplicaDeviceDataSaved;
          onReplicaDeviceDataSaved = ()=>{echoes++;};
          window.TingsNative.alarms.completions = async()=>({actions});
          window.TingsNative.alarms.acknowledge = async()=>{if(fail){fail = false;throw new Error('restart');}acks++;actions = [];};
          try{
            try{await consumeNativeAlarmCompletions();}catch(_){}
            await consumeNativeAlarmCompletions();await consumeNativeAlarmCompletions();
            return {echoes,acks,logs:load()[0].logs};
          }finally{onReplicaDeviceDataSaved = original;}
        });
        assert.equal(receivedCompletion.echoes,0);
        assert.equal(receivedCompletion.acks,1);
        assert.equal(receivedCompletion.logs.length,1);
        assert.equal(receivedCompletion.logs[0].operationId,'d'.repeat(32));

        const stalePublishes = await page.evaluate(async()=>{
          const original = {native:window.TingsNative,week:_homeRenderedWeek,ready:_optimizerHomeReadyDirtyKey,
            status:refreshNativeBackgroundStatus,completion:consumeNativeAlarmCompletions,render:renderNativeReminderStatus};
          let publishes = 0;
          try{
            localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:3,enabled:true,items:{'item:done-alarm':{missed:'alarm'}}}));
            _homeRenderedWeek = {days:[]};_optimizerHomeReadyDirtyKey = 'old-inputs';
            refreshNativeBackgroundStatus = consumeNativeAlarmCompletions = renderNativeReminderStatus = async()=>{};
            window.TingsNative = {isNative:true,notifications:{},background:{snapshot:async()=>{},publish:async()=>{publishes++;}}};
            await reconcileNativeRemindersNow();return publishes;
          }finally{
            window.TingsNative = original.native;_homeRenderedWeek = original.week;_optimizerHomeReadyDirtyKey = original.ready;
            refreshNativeBackgroundStatus = original.status;consumeNativeAlarmCompletions = original.completion;renderNativeReminderStatus = original.render;
            clearTimeout(nativeBackgroundSnapshotTimer);
          }
        });
        assert.equal(stalePublishes,0);

        const uiBits = await page.evaluate(()=>{
          const now = Date.now();
          const drop = agendaLeadStatus({kind:'fill',start:now,end:now+30*60000,dropAt:now+8*60000},{type:'keepup',allowedTimeStart:0,allowedTimeEnd:1440},now);
          window.TingsNative = {isNative:true,notifications:{requestPermissions:async()=>({display:'granted'}),exactAlarmPermission:async()=>({exact_alarm:'granted'})},background:{snapshot:async()=>{}},alarms:{}};
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:3,enabled:true,items:{'item:walk':{start:'notification'}}}));
          sortSettings = {...loadSortSettings(),blockedTimes:[{label:'Lunch',start:720,end:780,days:[],reminderId:'lunch'}]};
          renderBlockedTimeControls();
          const busy = document.querySelector('.native-busy-reminders');
          const pill = nativeReminderCardPill({hid:'walk',name:'Walk',type:'keepup'});
          return {dropCls:drop.cls,dropIcon:drop.icon,toastMs:typeof DEFAULT_TOAST_MS === 'number' ? DEFAULT_TOAST_MS : 0,hasBusyHead:Boolean(document.querySelector('.blocked-time-head')),hasBusyReminders:Boolean(busy),pill};
        });
        assert.equal(uiBits.dropCls,'agenda-dropping');
        assert.equal(uiBits.dropIcon,'ti-clock-exclamation');
        assert.equal(uiBits.toastMs,2800);
        assert.equal(uiBits.hasBusyHead,true);
        assert.equal(uiBits.hasBusyReminders,true);
        assert.match(uiBits.pill,/reminder-pill/);

        const locationFlow = await page.evaluate(()=>{
          window.__tingsBackgroundCalls = [];
          window.__lockEnabled = true;window.__lockPermission = 'denied';window.__lockCalls = [];
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:3,enabled:false,items:{}}));
          if(typeof updateSortSetting === 'function')updateSortSetting({locationOptIn:false},{renderNow:false,sync:false});
          window.TingsNative = {isNative:true,notifications:{
            permissions:async()=>({display:'granted'}),
            requestPermissions:async()=>{window.__lockCalls.push('permission');return {display:window.__lockPermission};},
            exactAlarmPermission:async()=>({exact_alarm:'granted'}),
            pending:async()=>({notifications:[]}),replaceAgenda:async()=>{}
          },lockScreen:{
            status:async()=>({enabled:window.__lockEnabled,available:true,exact:false}),
            configure:async enabled=>{window.__lockCalls.push(enabled);window.__lockEnabled = enabled;}
          },background:{
            status:async()=>({fine:false,background:false,enabled:false,notificationChannelEnabled:true,plannedAt:0,dropEstimated:0,dropConfirmed:0,location:null}),
            requestLocation:async()=>{window.__tingsBackgroundCalls.push('request');return {fine:true,background:false};},
            openLocationSettings:async()=>{window.__tingsBackgroundCalls.push('settings');},
            snapshot:async()=>{},publish:async()=>{},configure:async()=>{}
          },alarms:{status:async()=>({pending:0,exact:true,fullScreen:true}),replaceAgenda:async()=>{},test:async()=>{}}};
          document.getElementById('native-reminder-controls')?.remove();
          document.getElementById('settings-reminders-body')?.removeAttribute('hidden');
          initNativeReminders();
          return {hasButton:Boolean(document.getElementById('native-background-location'))};
        });
        assert.equal(locationFlow.hasButton,true);
        await page.waitForFunction(()=>document.getElementById('native-lock-screen-toggle')?.disabled===false);
        assert.equal(await page.locator('#native-lock-screen-toggle').getAttribute('aria-pressed'),'true');
        await page.evaluate(()=>document.getElementById('native-lock-screen-toggle').click());
        await page.waitForFunction(()=>!document.getElementById('native-lock-screen-toggle').disabled);
        assert.deepEqual(await page.evaluate(()=>window.__lockCalls),[false]);
        await page.evaluate(()=>document.getElementById('native-lock-screen-toggle').click());
        await page.waitForFunction(()=>!document.getElementById('native-lock-screen-toggle').disabled);
        assert.equal(await page.locator('#native-lock-screen-toggle').getAttribute('aria-pressed'),'false');
        assert.deepEqual(await page.evaluate(()=>window.__lockCalls),[false,'permission']);
        await page.evaluate(()=>{window.__lockPermission = 'granted';document.getElementById('native-lock-screen-toggle').click();});
        await page.waitForFunction(()=>!document.getElementById('native-lock-screen-toggle').disabled);
        assert.equal(await page.locator('#native-lock-screen-toggle').getAttribute('aria-pressed'),'true');
        assert.match(await page.locator('#native-lock-screen-status').textContent(),/may delay updates/);
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().enabled),false);

        await page.evaluate(async()=>{
          document.getElementById('settings-sheet')?.classList.add('open');
          await requestBackgroundLocationFromUser();
        });
        assert.equal(await page.locator('#background-location-disclosure-sheet.open').count(),0,'live location is off');
        await page.evaluate(()=>{
          updateSortSetting({locationOptIn:true},{renderNow:false,sync:false});
          document.getElementById('native-background-location').click();
        });
        await page.waitForFunction(()=>document.getElementById('background-location-disclosure-sheet')?.classList.contains('open'));
        const disclosure = await page.evaluate(()=>{
          const text = document.getElementById('background-location-disclosure-copy')?.textContent || '';
          return {
            hasLocation:/location data/i.test(text),hasClosed:/even when the app is closed or not in use/i.test(text),
            hasFeature:/place-aware agenda and reminder updates/i.test(text),hasNoSale:/does not sell location/i.test(text),
            hasOsrm:/Driving estimates send coordinates to OSRM, an open routing service/i.test(text)
          };
        });
        assert.ok(disclosure.hasLocation && disclosure.hasClosed && disclosure.hasFeature && disclosure.hasNoSale && disclosure.hasOsrm);
        assert.deepEqual(await page.evaluate(()=>window.__tingsBackgroundCalls),[]);
        assert.equal(await page.evaluate(()=>typeof BACKGROUND_LOCATION_DISCLOSURE === 'string' && BACKGROUND_LOCATION_DISCLOSURE.includes('even when the app is closed or not in use')),true);
        await page.evaluate(()=>document.getElementById('background-location-disclosure-not-now')?.click());
        await page.waitForFunction(()=>!document.getElementById('background-location-disclosure-sheet')?.classList.contains('open'));
        await page.evaluate(()=>document.getElementById('native-background-location')?.click());
        await page.waitForFunction(()=>document.getElementById('background-location-disclosure-sheet')?.classList.contains('open'));
        await page.evaluate(()=>document.getElementById('background-location-disclosure-continue')?.click());
        await page.waitForFunction(()=>!document.getElementById('background-location-disclosure-sheet')?.classList.contains('open'));
        assert.deepEqual(await page.evaluate(()=>window.__tingsBackgroundCalls),['request','settings']);

        await page.evaluate(()=>{
          updateSortSetting({locationOptIn:false},{renderNow:false,sync:false});
          window.TingsNative = {isNative:true,background:{snapshot:async()=>{},requestLocation:async()=>{window.__tingsFineRequests = (window.__tingsFineRequests||0)+1;return {fine:true};}}};
        });
        await page.evaluate(()=>document.getElementById('location-access-enable')?.click());
        await page.waitForFunction(()=>document.getElementById('location-permission-sheet')?.classList.contains('open'));
        assert.match(await page.evaluate(()=>document.getElementById('location-permission-copy')?.textContent || ''),/Your phone will ask for permission next/);
        await page.evaluate(()=>document.getElementById('location-permission-allow')?.click());
        await page.waitForFunction(()=>!document.getElementById('location-permission-sheet')?.classList.contains('open'));
        assert.equal(await page.evaluate(()=>window.__tingsFineRequests || 0),1);
        if(process.env.SAVE_UI_SCREENSHOTS === '1'){
          await page.evaluate(()=>{
            const preview = document.createElement('div');preview.className = 'settings-block';
            preview.append(document.getElementById('native-reminder-controls'),nativeItemReminderControls('item:ui-one','Morning walk'));
            document.body.replaceChildren(preview);
          });
          await page.screenshot({path:'/tmp/tings-reminder-controls.png',fullPage:true});
        }
        assert.deepEqual(errors,[],'Part 1 runtime errors');
      }finally{await page.close();}
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Notification sounds (global, per-item, iOS capabilities, dated overrides)
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.addInitScript(()=>{
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_coach_essentials_v2','done');
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
        });
        await page.goto(BASE,{waitUntil:'load'});
        await page.waitForFunction(()=>typeof nativeNotificationSoundControls === 'function');
        assert.equal(await page.evaluate(()=>nativeNotificationSoundControls()),null,'sound controls stay absent in PWA');
        assert.equal(await page.evaluate(()=>nativeItemReminderControls('item:x','X').querySelector('[data-reminder-sound]')),null);
        assert.deepEqual(await page.evaluate(()=>buildPrayerSamples().map(h=>h.hid)),['fajr','dhuhr','asr','maghrib','isha'].map(id=>`sample-prayer-${id}`));
        const before = await page.evaluate(()=>{
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({...nativeReminderPreferences(),daily:nativeCatchupRule(),weekly:nativeCatchupRule(null,true)}));
          return localStorage.getItem(NATIVE_REMINDERS_KEY);
        });
        await page.evaluate(()=>{
          window.soundTest = {selected:'calm',silent:false,enabled:true,calls:[],reject:false};
          const choices = [['default','Phone default'],['calm','Calm'],['warm','Warm'],['deep','Deep'],['gentle','Gentle'],['silent','Silent']].map(([id,name])=>({id,name}));
          const state = ()=>({selected:soundTest.selected,choices:[...choices,...(soundTest.custom ? [{id:'custom',name:'<b>my tone</b>'}] : [])],
            effectiveName:soundTest.silent ? 'Silent' : soundTest.selected,silent:soundTest.silent,enabled:soundTest.enabled});
          window.TingsNative = {isNative:true,sounds:{
            status:async()=>state(),
            select:async id=>{soundTest.calls.push(['select',id]);if(soundTest.reject)throw new Error('Sound unavailable');soundTest.selected = id;return state();},
            preview:async id=>soundTest.calls.push(['preview',id || '']),stopPreview:async()=>soundTest.calls.push(['stop']),
            pick:async()=>{soundTest.calls.push(['pick']);return state();},
            pickFile:async()=>{soundTest.custom = true;soundTest.selected = 'custom';return state();},
            openSettings:async()=>{soundTest.calls.push(['settings']);soundTest.silent = true;soundTest.enabled = false;}
          }};
          const panel = document.createElement('div');panel.id = 'native-reminder-controls';panel.append(nativeNotificationSoundControls());
          document.getElementById('settings-reminders-body').replaceChildren(panel);
          openSettingsSheet();
          document.getElementById('settings-reminders').removeAttribute('hidden');
          document.getElementById('settings-reminders-body').hidden = false;
        });
        const host = page.locator('#native-notification-sounds'), select = host.locator('select');
        await page.waitForFunction(()=>!document.querySelector('#native-notification-sound').disabled);
        assert.deepEqual(await select.locator('option').allTextContents(),['Phone default','Calm','Warm','Deep','Gentle','Silent']);
        await select.selectOption('warm');
        await page.waitForFunction(()=>soundTest.selected==='warm' && !document.querySelector('#native-notification-sound').disabled);
        await host.getByRole('button',{name:'Preview',exact:true}).click();
        assert(await page.evaluate(()=>soundTest.calls.some(call=>call[0]==='preview')));
        await host.getByRole('button',{name:'Stop preview',exact:true}).click();
        await page.evaluate(()=>soundTest.reject = true);
        await select.selectOption('deep');
        await page.waitForFunction(()=>!document.querySelector('#native-notification-sound').disabled);
        assert.equal(await select.inputValue(),'warm');
        await page.evaluate(()=>soundTest.reject = false);
        await host.getByRole('button',{name:'Choose phone sound',exact:true}).click();
        await page.waitForFunction(()=>!document.querySelector('#native-notification-sound').disabled);
        assert.equal(await select.inputValue(),'warm');
        await host.getByRole('button',{name:'Choose audio file',exact:true}).click();
        await page.waitForFunction(()=>document.querySelector('#native-notification-sound').value==='custom' && !document.querySelector('#native-notification-sound').disabled);
        assert.equal(await select.locator('option[value="custom"]').textContent(),'<b>my tone</b>');
        await host.getByRole('button',{name:'Android sound settings',exact:true}).click();
        await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
        await page.waitForFunction(()=>document.querySelector('#native-notification-sounds [role="status"]').textContent.includes('Notifications are off'));
        assert(await host.getByRole('button',{name:'Preview',exact:true}).isDisabled());
        assert.equal(await page.evaluate(()=>localStorage.getItem(NATIVE_REMINDERS_KEY)),before);

        await page.evaluate(()=>{
          window.reconcileNativeReminders = async()=>{};window.showToast = ()=>{};
          const base = {emoji:'•',durationMinutes:30,priority:2,locationIds:[],anywhereAllowed:true,logs:[],active:true,hid:'read',name:'Read',type:'keepup',target:7};
          save(normalize([base]));
          const listed = ()=>[
            {id:'default',name:'Phone default'},{id:'calm',name:'Calm'},{id:'warm',name:'Warm'},
            {id:'deep',name:'Deep'},{id:'gentle',name:'Gentle'},
            ...(soundTest.library ? [{id:soundTest.library,name:'Kitchen'}] : []),
            {id:'silent',name:'Silent'}
          ];
          const state = ()=>({selected:soundTest.selected,choices:listed(),effectiveName:'Calm',silent:soundTest.silent,enabled:soundTest.enabled});
          TingsNative.sounds.status = async()=>state();
          TingsNative.sounds.preview = async id=>soundTest.calls.push(['preview',id||'']);
          TingsNative.sounds.addPick = async()=>{soundTest.calls.push(['addPick']);return state();};
          TingsNative.sounds.addFile = async()=>{soundTest.calls.push(['addFile']);soundTest.library = 'lib:kitchen01';return {...state(),savedId:'lib:kitchen01'};};
          const box = nativeItemReminderControls('item:read','Read');box.id = 'item-sound-test';document.body.append(box);
        });
        const itemSound = page.locator('#item-sound-test [data-reminder-sound]');
        await page.waitForFunction(()=>!document.querySelector('#item-sound-test [data-reminder-sound]').disabled);
        assert.match(await itemSound.locator('option').first().textContent(),/Use the default \(Calm\)/);
        await itemSound.selectOption('warm');
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:read'].sound==='warm');
        assert.equal(await page.evaluate(()=>soundTest.selected),'custom');
        await page.evaluate(()=>document.querySelector('#item-sound-test .native-sound-actions .btn').click());
        assert.deepEqual(await page.evaluate(()=>soundTest.calls.filter(call=>call[0]==='preview').at(-1)),['preview','warm']);
        await page.evaluate(()=>[...document.querySelectorAll('#item-sound-test .mini-text-btn')].find(b=>b.textContent==='Choose phone sound').click());
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:read'].sound),'warm');
        await page.evaluate(()=>[...document.querySelectorAll('#item-sound-test .mini-text-btn')].find(b=>b.textContent==='Choose audio file').click());
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:read'].sound==='lib:kitchen01' && !document.querySelector('#item-sound-test [data-reminder-sound]').disabled);
        assert.equal(await itemSound.locator('option[value="lib:kitchen01"]').textContent(),'Kitchen');
        await itemSound.selectOption('');
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:read'].sound==null);

        const projection = await page.evaluate(()=>{
          const data = load(), base = dayStart(Date.now())+86400000;
          const week = {days:[{dayBase:base,dayKey:dateKey(base),isToday:false,timeline:[{kind:'fill',h:data[0],i:0,start:base+10*3600000,end:base+10.5*3600000}]}]};
          const prefs = nativeReminderPreferences();prefs.enabled = true;prefs.items['item:read'] = {start:'notification',sound:'warm'};
          const sounded = nativeReminderEvents(week,data,loadSortSettings(),prefs,Date.now()).filter(e=>e.owner==='item:read');
          const plain = nativeReminderEvents(week,data,loadSortSettings(),{...prefs,items:{'item:read':{start:'notification'}}},Date.now()).filter(e=>e.owner==='item:read');
          return {count:sounded.length,sounds:sounded.map(e=>e.sound||''),plain:plain.map(e=>e.sound||'')};
        });
        assert(projection.count>0);
        assert.deepEqual(projection.sounds,Array(projection.count).fill('warm'));
        assert.deepEqual(projection.plain,Array(projection.count).fill(''));

        await page.evaluate(()=>{
          TingsNative.platform = 'ios';
          delete TingsNative.sounds.addPick;delete TingsNative.sounds.addFile;delete TingsNative.sounds.openSettings;
          TingsNative.sounds.status = async()=>({selected:'default',effectiveName:'Phone default',silent:false,choices:[{id:'default',name:'Phone default'},{id:'warm',name:'Warm'}]});
          const box = nativeItemReminderControls('item:read','Read');box.id = 'ios-item-sound-test';document.body.append(box);
        });
        const iosSound = page.locator('#ios-item-sound-test .native-reminder-sound');
        const iosPreview = iosSound.getByRole('button',{name:'Preview',exact:true});
        await iosSound.getByRole('combobox').locator('option[value="warm"]').waitFor({state:'attached'});
        assert.equal(await iosSound.locator('.settings-actions').count(),0);
        assert.equal(await iosPreview.isDisabled(),true);
        await iosSound.getByRole('combobox').selectOption('warm');
        await page.waitForFunction(()=>!document.querySelector('#ios-item-sound-test .native-sound-actions button').disabled);
        await iosPreview.evaluate(button=>button.click());
        assert.deepEqual(await page.evaluate(()=>soundTest.calls.filter(call=>call[0]==='preview').at(-1)),['preview','warm']);

        const day = '2026-11-20';
        await page.evaluate(day=>{
          const box = nativeItemReminderControls('item:read','Read',{dayKey:day});box.id = 'dated-item-sound-test';document.body.append(box);
        },day);
        const datedSound = page.locator('#dated-item-sound-test [data-reminder-sound]');
        await datedSound.locator('option[value="default"]').waitFor({state:'attached'});
        assert.match(await datedSound.locator('option').first().textContent(),/Use the default \(Warm\)/);
        await datedSound.selectOption('default');
        await page.waitForFunction(day=>nativeReminderPreferences().items['item:read'].dates?.[day]?.sound==='default',day);
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:read'].sound),'warm');
        await datedSound.selectOption('');
        await page.waitForFunction(day=>nativeReminderPreferences().items['item:read'].dates?.[day]?.sound==null,day);
        assert.equal(await page.evaluate(day=>nativeReminderChoices(nativeReminderPreferences(),'item:read',day).sound,day),'warm');
        if(process.env.SAVE_UI_SCREENSHOTS === '1'){
          await host.screenshot({path:'test-results/native-notification-sounds.png'});
        }
        assert.deepEqual(errors,[],'Part 2 runtime errors');
      }finally{await page.close();}
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 3: Card-level reminder editors (busy card, travel card, GPS trips, date overrides)
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:412,height:915},serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.addInitScript(()=>{
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_coach_essentials_v2','done');
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
        });
        await page.goto(BASE,{waitUntil:'load'});
        const fixture = await page.evaluate(()=>{
          reconcileNativeReminders = async()=>{};showToast = ()=>{};
          const base = dayStart(Date.now())+86400000, dayKey = dateKey(base);
          const settings = {...loadSortSettings(),blockedTimes:[{label:'Sleep',reminderId:'sleep',start:0,end:480,days:[],locationId:'home'},{label:'Meeting',reminderId:'meeting',start:720,end:780,days:[],locationId:'shop'}],
            blockedTimeOverrides:{},blockedTimeExceptions:{},locations:[{id:'home',name:'Home',lat:40,lng:-74},{id:'shop',name:'Shop',lat:40.02,lng:-74.01}],
            lastKnownLocationId:'home',homeLocationId:'home'};
          saveSortSettings(settings);
          const data = normalize([{hid:'walk',name:'Walk',type:'keepup',target:1,durationMinutes:30,logs:[]}]);save(data);
          const week = {days:[0,1].map(offset=>{const dayBase = base+offset*86400000;return {dayBase,dayKey:dateKey(dayBase),isToday:false,
            timeline:[{kind:'fill',h:data[0],i:0,locationId:'shop',start:dayBase+10*3600000,end:dayBase+10.5*3600000}]};})};
          const prefs = {version:3,enabled:true,items:{'busy:meeting':{start:'notification',end:'notification',travelStart:'notification'},
            'item:walk':{start:'notification',travelStart:'notification',travelEnd:'notification'}}};
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
          window.cardFixture = {base,dayKey,settings:sortSettings,data,week,prefs};
          const block = blockedTimelineRows(dayKey,sortSettings,base,{clipAfter:null}).find(b=>b.label==='Meeting');
          openBlockEditSheet(block);
          const pwaBlocked = document.querySelector('#block-edit-reminders')===null;closeSheet('block-edit-sheet');
          openTravelEditSheet('home','shop',base+9*3600000,week.days[0].timeline[0],dayKey);
          const pwaTravel = document.querySelector('#travel-edit-reminders')===null;closeSheet('travel-edit-sheet');
          window.TingsNative = {isNative:true,notifications:{permissions:async()=>({display:'granted'}),exactAlarmPermission:async()=>({exact_alarm:'granted'})}};
          const host = document.createElement('div');host.id = 'card-test-host';document.body.append(host);
          appendHomeBlockedCard(host,block);host.querySelector('.blocked-card').click();
          return {dayKey,pwaBlocked,pwaTravel};
        });
        assert(fixture.pwaBlocked && fixture.pwaTravel);
        const block = page.locator('#block-edit-reminders');
        assert(!await block.evaluate(el=>el.open));
        await block.locator('> summary').click();
        assert.equal(await block.locator('[data-reminder-edge="start"]').inputValue(),'notification');
        await block.locator('[data-reminder-edge="start"]').selectOption('off');
        await page.waitForFunction(()=>nativeReminderPreferences().items['busy:meeting'].dates?.[cardFixture.dayKey]?.start==='off');
        const afterOff = await page.evaluate(()=>{
          const f = cardFixture, prefs = nativeReminderPreferences();
          return {prefs,events:nativeReminderEvents(f.week,f.data,sortSettings,prefs,Date.now())};
        });
        assert.equal(afterOff.prefs.items['busy:meeting'].start,'notification');
        assert.equal(afterOff.events.filter(e=>e.owner==='busy:meeting' && e.reminderEdge==='start').length,1);
        assert.equal(afterOff.events.filter(e=>e.owner==='busy:meeting' && e.reminderEdge==='end').length,2);
        await block.locator('[data-reminder-scope]').selectOption('series');
        await block.locator('[data-reminder-edge="end"]').selectOption('alarm');
        await page.waitForFunction(()=>nativeReminderPreferences().items['busy:meeting'].end==='alarm');
        assert.equal(await page.evaluate(()=>nativeReminderChoices(nativeReminderPreferences(),'busy:meeting',cardFixture.dayKey).end),'alarm');

        await page.evaluate(()=>{
          closeSheet('block-edit-sheet');const f = cardFixture, host = document.getElementById('card-test-host');host.replaceChildren();
          appendHomeTravelCard(host,'home','shop',f.base+9*3600000,f.week.days[0].timeline[0],f.dayKey);host.querySelector('.travel-card').click();
        });
        const travel = page.locator('#travel-edit-reminders');
        assert(!await travel.evaluate(el=>el.open));
        await travel.locator('> summary').click();
        assert.equal(await travel.locator('[data-reminder-edge]').count(),2);
        assert.equal(await travel.locator('[data-reminder-owner]').first().getAttribute('data-reminder-owner'),'item:walk');
        await travel.locator('[data-reminder-edge="travelStart"]').selectOption('alarm');
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:walk'].dates?.[cardFixture.dayKey]?.travelStart==='alarm');
        await travel.locator('[data-reminder-lead]').selectOption('10');
        const projection = await page.evaluate(()=>{
          const f = cardFixture;
          return {before:nativeReminderEvents(f.week,f.data,sortSettings,f.prefs,Date.now()),
            after:nativeReminderEvents(f.week,f.data,sortSettings,nativeReminderPreferences(),Date.now())};
        });
        const starts = projection.after.filter(e=>e.owner==='item:walk' && e.reminderEdge==='travelStart');
        assert.equal(starts.length,2);
        const changed = starts.find(e=>e.dayKey===fixture.dayKey), original = projection.before.find(e=>e.key===changed.key);
        assert(original);
        assert.equal(changed.delivery,'alarm');assert.equal(original.at-changed.at,600000);
        assert.equal(starts.find(e=>e.dayKey!==fixture.dayKey).delivery,'notification');
        assert.equal(projection.after.filter(e=>e.owner==='item:walk' && e.reminderEdge==='start').length,2);

        await travel.locator('[data-reminder-scope]').selectOption('series');
        await travel.locator('[data-reminder-edge="travelEnd"]').selectOption('alarm');
        await page.waitForFunction(()=>nativeReminderPreferences().items['item:walk'].travelEnd==='alarm');
        await travel.locator('[data-reminder-scope]').selectOption('date');
        await travel.getByRole('button',{name:'use the usual reminders for this date'}).click();
        await page.waitForFunction(()=>!nativeReminderPreferences().items['item:walk'].dates?.[cardFixture.dayKey]);
        assert.equal(await travel.locator('[data-reminder-edge="travelStart"]').inputValue(),'notification');
        assert.equal(await travel.locator('[data-reminder-edge="travelEnd"]').inputValue(),'alarm');

        const busyTravel = await page.evaluate(()=>{
          const f = cardFixture;closeSheet('travel-edit-sheet');
          const destination = blockedTimelineRows(f.dayKey,sortSettings,f.base,{clipAfter:null}).find(b=>b.label==='Meeting');
          openTravelEditSheet('home','shop',f.base+11*3600000,destination,f.dayKey);
          return document.querySelector('#travel-edit-reminders [data-reminder-owner]').dataset.reminderOwner;
        });
        assert.equal(busyTravel,'busy:meeting');
        await page.evaluate(()=>{
          const f = cardFixture;closeSheet('travel-edit-sheet');
          currentCoordLocation = ()=>({id:CURRENT_COORD_ID,name:'here',lat:40,lng:-74});travelFromCurrent = ()=>({seconds:600,provider:'estimate'});
          openTravelEditSheet(CURRENT_COORD_ID,'shop',f.base+11*3600000,f.week.days[0].timeline[0],f.dayKey);
        });
        assert(await page.locator('#travel-edit-save').isDisabled());
        assert.equal(await travel.locator('[data-reminder-edge]').count(),2);
        if(process.env.SAVE_UI_SCREENSHOTS === '1'){
          await page.screenshot({path:'test-results/native-card-reminders.png'});
        }
        await page.evaluate(()=>{closeSheet('travel-edit-sheet');openTravelEditSheet('home','shop',cardFixture.base+11*3600000);});
        assert.equal(await page.locator('#travel-edit-reminders').count(),0);
        assert(!await page.locator('#travel-edit-save').isDisabled());
        assert.deepEqual(errors,[],'Part 3 runtime errors');
      }finally{await page.close();}
    }

    // ════════════════════════════════════════════════════════════════════════
    // PART 4: Task deadline alerts, two event alerts, DST, dedupe & detail controls
    // ════════════════════════════════════════════════════════════════════════
    {
      const page = await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York',serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      try{
        await page.addInitScript(()=>{
          const RealDate = Date, now = new RealDate(2026,9,30,8).getTime();
          window.Date = class extends RealDate{constructor(...args){super(...(args.length?args:[now]));}static now(){return now;}};
          localStorage.setItem('tings_coach_essentials_v2','done');
          localStorage.setItem('tings_coach_install_v2','done');
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false}));
        });
        await page.goto(BASE,{waitUntil:'load'});
        const projected = await page.evaluate(()=>{
          const now = Date.now(), stamp = (day,hour=0)=>new Date(2026,9,day,hour).getTime();
          sortSettings = {...loadSortSettings(),locations:[],blockedTimes:[],blockedTimeOverrides:{},blockedTimeExceptions:{}};
          const data = normalize([
            {hid:'due-today',type:'task',name:'Send report',dueDate:stamp(30),delayAllowanceDays:2},
            {hid:'due-tomorrow',type:'task',name:'Pay bill',dueDate:stamp(31)},
            {hid:'someday',type:'task',name:'Someday'},
            {hid:'past',type:'task',name:'Old task',dueDate:stamp(29)},
            {hid:'done',type:'task',name:'Done task',dueDate:stamp(31),logs:[{ts:now}]},
            {hid:'class',type:'keepup',name:'Class',durationMinutes:60,appointment:{repeat:'weekly',startDate:'2026-10-30',weekdays:[0,5],startMinute:600,exceptions:{}}},
            {hid:'phone',type:'task',source:'device',externalId:'device:1:2',calendarSeriesId:'device:1:3',name:'Phone event',eventTime:stamp(31,14),durationMinutes:30}
          ]);save(data);
          const prefs = {version:4,enabled:true,items:{
            'item:due-today':{due:'notification'},'item:due-tomorrow':{due:'alarm',dueDaysBefore:1,dueMinute:600},
            'item:someday':{due:'notification'},'item:past':{due:'notification'},'item:done':{due:'notification'},
            'item:class':{start:'notification',startLeadMinutes:60,startSecond:'alarm',secondStartLeadMinutes:1440},
            'calendar-series:device:1:3':{start:'notification',startLeadMinutes:60,startSecond:'notification',secondStartLeadMinutes:1440}
          }};
          localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(prefs));
          const days = ['2026-10-30','2026-11-01'].map(key=>{
            const o = appointmentOccurrence(data[5],key);return {dayBase:dayStart(o.start),dayKey:key,timeline:[{kind:'scheduled',h:data[5],i:5,...o}]};
          });
          days.push({dayBase:stamp(31),dayKey:'2026-10-31',timeline:[{kind:'scheduled',h:data[6],i:6,start:stamp(31,14),end:stamp(31,14)+1800000}]});
          const week = {days}, empty = {days:[{dayBase:stamp(30),dayKey:'2026-10-30',timeline:[]}]};
          const events = nativeReminderEvents(week,data,sortSettings,prefs,now);
          const dueOnly = nativeReminderEvents(empty,data,sortSettings,prefs,now);
          const late = nativeReminderEvents(empty,data,sortSettings,prefs,stamp(30,12));
          const same = structuredClone(prefs);same.items['item:class'].secondStartLeadMinutes = 60;
          const duplicate = nativeReminderEvents(week,data,sortSettings,same,now);
          const override = structuredClone(prefs);override.items['item:class'].dates = {'2026-11-01':{startSecond:'off',startLeadMinutes:30}};
          const overridden = nativeReminderEvents(week,data,sortSettings,override,now);
          return {now,events,dueOnly,late,duplicate,overridden,paused:nativeReminderEvents(week,data,sortSettings,{...prefs,enabled:false},now)};
        });
        const today = projected.dueOnly.find(e=>e.owner==='item:due-today');
        assert.equal(projected.dueOnly.length,2);
        assert.equal(new Date(today.at).getTime()-projected.now,3600000);
        assert.equal(projected.dueOnly.find(e=>e.owner==='item:due-tomorrow').at-projected.now,2*3600000);
        assert.equal(projected.dueOnly.find(e=>e.owner==='item:due-tomorrow').delivery,'alarm');
        assert.equal(projected.late.length,1);
        assert.equal(projected.late[0].key,today.key);
        assert.equal(projected.late[0].at,projected.now+4*3600000+2000);
        assert.equal(projected.paused.length,0);
        const classEvents = projected.events.filter(e=>e.owner==='item:class');
        assert.equal(classEvents.length,4);
        const sunday = classEvents.filter(e=>e.dayKey==='2026-11-01');
        const before = sunday.find(e=>e.reminderEdge==='startSecond');
        assert.equal(new Date(before.at).toISOString(),'2026-10-31T14:00:00.000Z');
        assert.equal(new Date(sunday.find(e=>e.reminderEdge==='start').at).toISOString(),'2026-11-01T14:00:00.000Z');
        assert.notEqual(before.notificationGroup,sunday.find(e=>e.reminderEdge==='start').notificationGroup);
        assert.equal(before.completion,undefined);
        assert.match(before.body,/Starts.*Nov 1.*10:00/);
        assert.equal(projected.events.filter(e=>e.owner==='item:phone').length,2);
        assert.equal(projected.duplicate.filter(e=>e.owner==='item:class').length,2);
        assert.equal(projected.overridden.filter(e=>e.owner==='item:class' && e.dayKey==='2026-11-01').length,1);
        assert.equal(projected.overridden.filter(e=>e.owner==='item:class' && e.dayKey==='2026-10-30').length,2);
        assert.deepEqual(await page.evaluate(()=>[...nativeItemReminderControls('item:phone','Phone event',{travelOnly:true}).querySelectorAll('[data-reminder-edge]')].map(el=>el.dataset.reminderEdge)),['travelStart','travelEnd']);

        await page.evaluate(()=>{openDetail(0);});
        assert.equal(await page.locator('#detail-native-reminders').count(),0,'PWA keeps native controls absent');
        await page.evaluate(()=>{
          reconcileNativeReminders = async()=>{};showToast = ()=>{};
          window.__alertPermission = 'granted';window.__exactPermission = 'granted';
          window.TingsNative = {isNative:true,notifications:{permissions:async()=>({display:window.__alertPermission}),requestPermissions:async()=>({display:window.__alertPermission}),exactAlarmPermission:async()=>({exact_alarm:window.__exactPermission}),requestExactAlarmPermission:async()=>({exact_alarm:window.__exactPermission})}};
          openDetail(0);scrollDetailToNav('schedule','auto');
        });
        const task = page.locator('#detail-native-reminders');
        await task.getByLabel('Send report: due date reminder day',{exact:true}).selectOption('1');
        await task.getByLabel('Send report: due date reminder time',{exact:true}).fill('16:30');
        await task.getByLabel('Send report: due date reminder time',{exact:true}).dispatchEvent('change');
        assert.ok(await task.getByLabel('Send report: due date reminder time',{exact:true}).evaluate(el=>el.getBoundingClientRect().width>=100));
        const saved = await page.evaluate(()=>nativeReminderPreferences().items['item:due-today']);
        assert.equal(saved.dueDaysBefore,1);assert.equal(saved.dueMinute,990);
        await page.evaluate(()=>{window.__exactPermission = 'denied';});
        await task.locator('[data-reminder-edge="due"]').selectOption('alarm');
        await page.waitForFunction(()=>!document.querySelector('[data-reminder-edge="due"]').disabled);
        assert.equal(await task.locator('[data-reminder-edge="due"]').inputValue(),'notification');
        await page.evaluate(()=>{openDetail(2);scrollDetailToNav('schedule','auto');});
        await page.locator('#detail-native-reminders > summary').click();
        assert.equal(await page.locator('[data-reminder-edge="due"]').isDisabled(),true);
        await page.evaluate(()=>{openDetail(5);scrollDetailToNav('schedule','auto');});
        const event = page.locator('#detail-native-reminders');
        assert.equal(await event.locator('[data-reminder-edge="due"],[data-reminder-edge="missed"],[data-reminder-missed-lead]').count(),0);
        await event.getByLabel('second event reminder timing',{exact:true}).selectOption('2880');
        assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:class'].secondStartLeadMinutes),2880);
        await page.evaluate(()=>{const prefs = nativeReminderPreferences();nativeSaveReminderPatch(prefs,'item:class',{startSecond:'off',secondStartLeadMinutes:30},'2026-11-01');});
        await page.evaluate(()=>nativeResetReminderDate('item:class','2026-11-01'));
        assert.equal(await page.evaluate(()=>nativeReminderChoices(nativeReminderPreferences(),'item:class','2026-11-01').secondStartLeadMinutes),2880);
        await page.evaluate(()=>nativeClearItemReminders('item:class'));
        assert.equal(await page.evaluate(()=>nativeReminderAnyOn('item:class')),false);
        await page.evaluate(()=>nativeClearItemReminders('item:due-today'));
        assert.equal(await page.evaluate(()=>nativeReminderAnyOn('item:due-today')),false);
        assert.deepEqual(errors,[],'Part 4 runtime errors');
      }finally{await page.close();}
    }

    console.log('PASS native reminders: projection, permissions, drop warnings, sounds, card overrides, and deadline/event alerts');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
