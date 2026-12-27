// Cross-screen reuse must survive unrelated writes without freezing live inputs.
const assert = require('node:assert/strict');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit} = require('./helpers/planner-test-helpers');

(async()=>{
  for(const engine of [chromium,webkit]){
    const browser = await engine.launch();
    try{
      const page = await browser.newPage({viewport:{width:320,height:740},serviceWorkers:'block'});
      const errors = [];
      page.on('pageerror',error=>errors.push(error.message));
      await page.addInitScript(items=>{
        localStorage.setItem('tings_v2',JSON.stringify(items));
        localStorage.setItem('tings_app_settings_v2',JSON.stringify({
          minimalMode:false,agendaOptimizer:false,showWeekOnHome:false,
          locations:[{id:'park',name:'Park',lat:40.7,lng:-74}],
          weatherProfiles:[{id:'dry',name:'Dry',rules:[]}],
          blockedTimes:[{label:'Lunch',start:720,end:750,days:[]}]
        }));
        for(const k of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(k,'done');
      },[baseHabit({hid:'walk',name:'Walk',locationIds:['park'],weatherProfileId:'dry',weatherProfileMode:'profile'}),
         baseHabit({hid:'read',name:'Read'})]);
      await page.goto(BASE);
      await page.locator('#launch-screen').waitFor({state:'hidden'});
      await page.evaluate(async()=>{
        function check(value,label){if(!value)throw Error(label);}
        const now=Date.now(),ts=now+86400000;
        const mixed=[ts,{ts},{ts,plan:true,timed:true},null,0,now-1,now-1,
          {ts:now-2,note:'note'},{ts:now-3,plan:true},{ts:ts+1,value:5}];
        for(const entries of [mixed,[...mixed,...Array.from({length:MAX_LOGS},(_,i)=>now-i-10)]]){
          const normalized=normalizeLogs(entries);
          const actual=normalized.filter(log=>!isPlanLog(log)&&logTime(log)<=now).map(logTime);
          const planned=normalized.filter(isPlanLog).map(logTime);
          check(JSON.stringify(actualLogs(entries))===JSON.stringify(actual),'actual history matches normalized imports');
          check(JSON.stringify(plannedLogs(entries))===JSON.stringify(planned),'plans match normalized imports');
        }
        const logs=[now-1000,ts,{ts,plan:true,timed:true},{ts:now-2000,note:'note'}];
        const history=logTimesReadonly(logs,now,'sample');
        check(history.actual.length===2 && history.plans.length===2,'split history');
        check(logTimesReadonly(structuredClone(logs),now,'sample')===history,'reuse across fresh reads');
        check(logTimesReadonly(logs,ts).actual.length===3,'future number becomes actual');
        check(logTimesReadonly(logs,now).actual.length===2,'clock rollback');
        logs[2].timed=false;
        check(!logTimesReadonly(logs,now).plans[1].timed,'timing edit');
        logs[2].plan=false;
        logs[2].ts=now-4000;
        check(logTimesReadonly(logs,now).actual[0]===now-4000,'in-place edit');
        actualLogs(logs).pop();
        check(actualLogs(logs).length===3,'public arrays stay independent');
        const h={hid:'tone',type:'keepup',target:2,logs:[now-86400000,now-100]};
        const tones=logToneMap(h);
        check(logToneMap(structuredClone(h))===tones,'calendar uses the same colors across clones');
        h.target=5;
        check(logToneMap(h)!==tones,'different rhythm invalidates colors');
        // Day rollover refreshes the first interval color in-place while
        // preserving same-day duplicate logs and future plan markers.
        const day=dayStart(now);
        const rollHabit={hid:'roll',type:'keepup',target:2,logs:[day-86400000,day+3600000,makePlanLog(offsetCalendarDay(day,1))]};
        const dupHabit={...rollHabit,hid:'dup',logs:[rollHabit.logs[0],rollHabit.logs[0],rollHabit.logs[1]]};
        const firstKey=dateKey(rollHabit.logs[0]);
        const beforeRoll=logToneMap(rollHabit);
        check(beforeRoll.get(dateKey(offsetCalendarDay(day,1)))==='plan','plan marker preserved');
        const initialTone=beforeRoll.get(firstKey);
        logToneMap(dupHabit);
        const origNow=Date.now;
        try{
          Date.now=()=>offsetCalendarDay(day,20);
          const afterRoll=logToneMap(rollHabit);
          check(initialTone==='hit' && beforeRoll===afterRoll && afterRoll.get(firstKey)==='miss','day rollover updates cached first tone in place');
          check(logToneMap(dupHabit).get(firstKey)==='hit','duplicate logs on first day keep same-day tone');
        }finally{Date.now=origNow;}

        const sample={ts:Date.UTC(2026,2,8,2),temperature_2m:1};
        const forecast={samples:[sample],timezone:'UTC'};
        check(weatherDayRows(forecast,'2026-03-08').length===1,'UTC sample');
        forecast.timezone='America/New_York';
        check(!weatherDayRows(forecast,'2026-03-08').length,'zone changes date');
        sample.temperature_2m=15;
        check(weatherDayRows(forecast,'2026-03-07')[0].temperature_2m===15,'fresh temperature');

        const home=_homeRenderedWeek,snapshot=_overviewWeekSnapshot,key=_overviewWeekSnapshotKey;
        const getKey=overviewWeekCacheKey;
        try{
          const today={dayBase:dayStart(now)},tomorrow={dayBase:offsetCalendarDay(today.dayBase,1)};
          const keys=[dateKey(today.dayBase),dateKey(tomorrow.dayBase)];
          let validations=0;
          overviewWeekCacheKey=()=>{validations++;return 'current';};
          _homeRenderedWeek={days:[today]};
          _overviewWeekSnapshot={days:[{...today},tomorrow]};
          _overviewWeekSnapshotKey='current';
          overviewDaysForKeys(keys.slice(0,1),[]);
          check(validations===0,'Home covers the requested date');
          const days=overviewDaysForKeys(keys,[]);
          check(days.get(keys[0])===today && days.get(keys[1])===tomorrow && validations===1,
            'one validation fills missing days without replacing Home');
          _overviewWeekSnapshotKey='stale';
          check(!overviewDaysForKeys(keys,[]).has(keys[1]),'reject stale calendar days');
        }finally{
          overviewWeekCacheKey=getKey;
          _homeRenderedWeek=home;
          _overviewWeekSnapshot=snapshot;
          _overviewWeekSnapshotKey=key;
        }

        const managers=[
          ['locations',openLocationsManager,closeLocationsManager,'location-list'],
          ['weather',openWeatherManager,closeWeatherManager,'weather-profile-list'],
          ['busy',openBusyManager,closeBusyManager,'blocked-time-list']
        ];
        for(const [name,open,close,list] of managers){
          const id=name+'-manager-sheet';
          const settle=()=>new Promise(resolve=>afterSheetEntry(id,resolve));
          open();await settle();
          const row=$(list).firstElementChild;
          check(row,name+' first render');
          close();
          const data=load();
          data[1].logs.push(Date.now()-1);
          save(data);
          open();
          check(!$(id).classList.contains('sheet-body-pending'),name+' warm entry after unrelated log');
          await settle();
          check(row===$(list).firstElementChild,name+' retains its editor');
          close();
          if(name==='locations'){
            data[0].name='Long walk';
            save(data);
          }else if(name==='weather'){
            sortSettings.weatherTempUnit=weatherEffectiveTempUnit(sortSettings)==='f'?'c':'f';
          }else{
            sortSettings.blockedTimes[0].label='New lunch';
          }
          open();
          check($(id).classList.contains('sheet-body-pending'),name+' invalidates changed inputs before paint');
          await settle();
          check(row!==$(list).firstElementChild,name+' replaces stale rows');
          if(name==='locations')check($(list).textContent.includes('Long walk'),'linked item name refreshed');
          if(name==='busy'){
            const input=$(list).querySelector('[data-blocked-label]');
            input.value='unsaved';
            input.dispatchEvent(new Event('input',{bubbles:true}));
            close();open();await settle();
            check($(list).querySelector('[data-blocked-label]').value==='New lunch','discard unsaved input');
          }
          close();
        }
      });
      assert.deepEqual(errors,[]);
      console.log(engine.name(),'shared view caches passed');
    }finally{await browser.close();}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
