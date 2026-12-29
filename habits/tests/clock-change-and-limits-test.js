// Clock-change days, counted-only limits, split-session minimums, and late trips.
const assert = require('node:assert/strict');
const { chromium, BASE, glpkAvailable, baseHabit, plannerSettings } = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const page = await browser.newPage({timezoneId:'America/New_York',serviceWorkers:'block'});
    await page.goto(BASE,{waitUntil:'networkidle'});
    const glpk = await glpkAvailable(page);
    const plan = (iso,habits,settings,days = 2)=>page.evaluate(async({iso,habits,settings,days,glpk})=>{
      const RealDate = globalThis.__RealDate ||= Date;
      const now = new RealDate(iso).getTime();
      globalThis.Date = class extends RealDate {
        constructor(...args){ super(...(args.length ? args : [now])); }
        static now(){ return now; }
      };
      const merged = {...loadSortSettings(),...settings};
      saveSortSettings(merged);
      sortSettings = merged;
      const data = normalize(habits);
      const out = {};
      for(const exact of glpk ? [false,true] : [false]){
        const week = exact ? await buildWeekAgendaAsync(data,merged,days) : buildWeekAgenda(data,merged,days);
        out[exact ? 'glpk' : 'fast'] = week.days.map(day=>({
          key:dateKey(day.dayBase),hours:(dayEndOf(day.dayBase)-day.dayBase)/3600000,
          rows:day.timeline.filter(row=>row.kind === 'fill' || row.kind === 'scheduled')
            .map(row=>({name:data[row.i].name,start:dayMinute(day.dayBase,row.start),mins:(row.end-row.start)/60000})),
          sequence:homeDaySequence(day,merged).filter(row=>row.kind === 'travel')
            .map(row=>({from:row.from,to:row.to,at:dayMinute(day.dayBase,row.start),late:row.lateMinutes || 0}))
        }));
      }
      return out;
    },{iso,habits,settings,days,glpk});
    const each = (result,check)=>{for(const [engine,days] of Object.entries(result))check(days,engine);};

    // A 6–8 PM window and a 9–5 commitment keep their wall-clock times.
    const evening = baseHabit({hid:'eve',name:'Evening',target:1,allowedTimeStart:1080,allowedTimeEnd:1200,createdAt:1});
    for(const [iso,key,hours] of [['2026-03-07T07:00:00-05:00','2026-03-08',23],['2026-10-31T07:00:00-04:00','2026-11-01',25]]){
      each(await plan(iso,[evening],plannerSettings([{label:'work',days:[],start:540,end:1080}])),(days,engine)=>{
        const day = days.find(row=>row.key === key);
        assert.equal(day.hours,hours,`${key} is ${hours} hours long`);
        const row = day.rows.find(row=>row.name === 'Evening');
        assert(row,`${engine}: evening habit is placed on ${key}`);
        assert(row.start >= 1080 && row.start + row.mins <= 1200,`${engine} ${key}: stays between 6 and 8 PM (${row.start})`);
      });
    }

    // A counted-only limit owes no time; a planned one still does.
    const limit = props=>baseHabit({type:'reduce',target:1,createdAt:1,...props});
    each(await plan('2026-04-08T08:00:00-04:00',[
      limit({hid:'soda',name:'Soda',trackOnly:true}),limit({hid:'cut',name:'Haircut'})
    ],plannerSettings([])),(days,engine)=>{
      const names = days.flatMap(day=>day.rows.map(row=>row.name));
      assert(!names.includes('Soda'),`${engine}: a counted limit is not scheduled`);
      assert(names.includes('Haircut'),`${engine}: a planned limit is scheduled`);
    });

    // A 20-minute gap cannot hold a session with a 45-minute minimum.
    each(await plan('2026-04-08T08:00:00-04:00',[
      baseHabit({hid:'deep',name:'Deep work',type:'task',target:null,durationMinutes:120,breakable:true,minChunkMinutes:45,
        dueDate:Date.parse('2026-04-08T04:00:00Z'),createdAt:1})
    ],plannerSettings([{label:'a',days:[],start:0,end:600},{label:'b',days:[],start:620,end:840},{label:'c',days:[],start:960,end:1440}]),1),(days,engine)=>{
      const rows = days[0].rows;
      assert(rows.length > 0,`${engine}: the task is placed`);
      assert(rows.every(row=>row.mins >= 45),`${engine}: no session is under its minimum (${rows.map(row=>row.mins)})`);
    });

    // Back-to-back commitments an hour apart by road say how late you arrive.
    const event = (hid,name,startMinute,place)=>baseHabit({hid,name,type:'task',target:null,durationMinutes:60,locationIds:[place],anywhereAllowed:false,createdAt:1,
      appointment:{repeat:'once',startDate:'2026-04-08',weekdays:[],startMinute,until:'',exceptions:{}}});
    const place = (id,lng)=>({id,name:id,lat:40.7,lng,travelMode:'driving'});
    each(await plan('2026-04-08T08:00:00-04:00',[event('a','Clinic',600,'west'),event('b','Office',665,'east')],
      plannerSettings([],{locations:[place('west',-74.6),place('east',-74.0)],defaultTravelMode:'driving'}),1),(days,engine)=>{
      const trip = days[0].sequence.find(row=>row.from === 'west' && row.to === 'east');
      assert(trip && trip.late >= 2,`${engine}: the trip reports a late arrival (${JSON.stringify(days[0].sequence)})`);
    });
    // An event elsewhere as work starts: go straight there, then on to work.
    for(const startMinute of [540,525]){
      each(await plan('2026-04-08T07:00:00-04:00',[event('a','Site visit',startMinute,'west')],
        plannerSettings([{label:'sleep',days:[],start:1380,end:420,locationId:'home'},{label:'work',days:[],start:540,end:1020,locationId:'east'}],
          {locations:[place('home',-74.62),place('west',-74.6),place('east',-74.0)],defaultTravelMode:'driving'}),1),(days,engine)=>{
        const [first,second] = days[0].sequence;
        assert(first?.from === 'home' && first.to === 'west' && first.at < startMinute && !first.late,
          `${engine}: the first trip goes straight to the event (${JSON.stringify(days[0].sequence)})`);
        assert(second?.from === 'west' && second.to === 'east' && second.at === startMinute+60 && !second.late,
          `${engine}: the trip to work starts when the event ends (${JSON.stringify(days[0].sequence)})`);
      });
    }
    // Checked in elsewhere during work hours: the evening trip still starts at
    // work, after work ends, and reaches the gym within its window.
    const leave = await page.evaluate(()=>{
      const day = dayStart(Date.now()),at = minutes=>dayClock(day,minutes);
      const state = {dayBase:day,isTodayDay:true,startClock:at(720),liveLocId:'home',seedLocId:'home',
        rows:[{kind:'scheduled',start:at(540),end:at(1020),locationId:'work'}]};
      return [locationPresenceAt(state,at(1020),[]),locationPresenceAt(state,at(800),[]),
        locationPresenceAt({...state,startClock:at(1050)},at(1060),[])];
    });
    assert.deepEqual(leave,['work','home','home'],'the next trip leaves from the commitment still running, not from the check-in');
    console.log('PASS clock-change-and-limits-test');
  }finally{ await browser.close(); }
})().catch(error=>{console.error(error);process.exit(1);});
