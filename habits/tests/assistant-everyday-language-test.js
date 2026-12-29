// Everyday wording read without the model: one plain request at a time, across
// every group of settings. Each edit is staged, saved, checked against the
// stored item, and undone. Extraction throws, so a pass proves no model ran.
const {chromium,BASE,waitForAssistant}=require('./helpers/planner-test-helpers');
let passed=0;
function assert(ok,message){if(!ok)throw new Error(message);passed++;console.log(`  ok: ${message}`);}
const NOW='2027-01-13T10:00:00-05:00'; // a Wednesday
// [item, message(s), {stored key: value}]
const EDITS=[
  ['walk','2/3 times a week',{target:3.5}],
  ['walk','1/2 hour',{durationMinutes:30}],
  ['walk','every other day',{target:2}],
  ['walk','i wanna do this 4 days a week',{target:1.75}],
  ['walk','every day but sunday',{allowedWeekdays:[1,2,3,4,5,6]}],
  ['gym','I also want to go on sundays',{allowedWeekdays:[0,1,3,5]}],
  ['walk','stop doing this on mondays',{allowedWeekdays:[0,2,3,4,5,6]}],
  ['walk','can only do this after 6pm',{allowedTimeStart:1080}],
  ['walk','9 to 5',{allowedTimeStart:540,allowedTimeEnd:1020,durationMinutes:30}],
  ['walk','preferably in the evening',{preferredTimeStart:1020,allowedTimeStart:null}],
  ['walk','it takes me about half an hour more',{durationMinutes:60}],
  ['walk','keep it under 20 minutes',{durationMinutes:20}],
  ['meds','at least 4 hours between doses',{minGapMinutes:240,durationMinutes:5}],
  ['walk',['make it 40 minutes','no, 45'],{durationMinutes:45}],
  ['walk','make it less important',{priority:3}],
  ['walk','most important thing',{priority:0}],
  ['walk','rename it to Evening stroll',{name:'Evening stroll'}],
  ['walk','give it a dog emoji',{emoji:'🐕'}],
  ['gym','leave the emoji empty',{emoji:''}],
  ['walk','tag it as health and family',{topics:['Health','Family']}],
  ['walk','pin it',{pinned:true}],
  ['walk','at the park',{locationIds:['park'],anywhereAllowed:false}],
  ['walk','choose Home as its location',{locationIds:['home']}],
  ['walk','restrict it to home and the park',{locationIds:['home','park'],anywhereAllowed:false}],
  ['walk','home works best for this',{locationPrefs:{home:'high'}}],
  ['gym','i can do it anywhere',{anywhereAllowed:true}],
  ['walk','show the weather on this',{showWeather:true}],
  ['walk','only when it’s above 50 degrees',{weatherProfileMode:'profile'}],
  ['walk','fetch this card’s forecast for Home',{weatherLocationId:'home'}],
  ['walk','use my dry and mild weather',{weatherProfileId:'dry'}],
  ['walk','do this after gym',{scheduleLinks:links=>links.length===1&&links[0].direction==='after'&&links[0].anchorHid==='gym'}],
  ['walk','snooz till monday',{snoozedUntil:'2027-01-18'}],
  ['walk','skip tomorrow',{snoozedDates:['2027-01-14'],snoozedUntil:null}],
  ['walk','skip tomorrow and friday',{snoozedDates:['2027-01-14','2027-01-15'],allowedWeekdays:[]}],
  ['walk','skip next week',{snoozedDates:days=>days.length===7&&days[0]==='2027-01-18',snoozedUntil:null}],
  ['walk','half an hour more',{durationMinutes:60}],
  ['walk','split it into two 15 minute walks',{durationMinutes:30,breakable:true,minChunkMinutes:15}],
  ['walk','never on fridays',{snoozedDates:[],allowedWeekdays:[0,1,2,3,4,6]}],
  ['rent','due next friday',{dueDate:date=>[5].includes(new Date(date).getDay())}],
  ['rent','push it back a week',{dueDate:'2027-01-25'}],
  ['groceries','do it by friday',{dueDate:'2027-01-15'}],
  ['walk','hide this from the shared display',{showOnSharedDisplay:false}],
  ['walk','Priority: 5',{priority:5}],
  ['walk','Duration: 25 minutes',{durationMinutes:25}],
  ['sync','move it to 11am every week',{appointment:a=>a.startMinute===660&&!Object.keys(a.exceptions||{}).length}],
  ['sync','just this monday, make it noon',{appointment:a=>a.startMinute===600&&a.exceptions['2027-01-18']?.startMinute===720}],
  ['sync','cancel next monday',{appointment:a=>Object.values(a.exceptions||{}).some(row=>row.cancelled)}],
  ['coffee','moved to the 25th at 11am',{appointment:a=>a.startDate==='2027-01-25'&&a.startMinute===660}]
];
// [item, message, staged action kinds]
const ACTIONS=[
  ['walk','went for a walk this morning',['log']],
  ['walk','i walked 45 minutes yesterday evening',['log']],
  ['walk','did it yesterday',['log']],
  ['walk','i already did it twice today',['log','log']],
  ['walk','undo todays log',['undo']],
  ['groceries','plan it for tomorrow',['plan']]
];
// [item, message, answer]; nothing may be staged.
const ANSWERS=[
  ['walk','how long is this?',/30 min/i],
  ['walk','what’s my streak',/streak is \d/i],
  ['rent','when is this due?',/jan 18/i],
  ['walk','what happens if i miss a day',/nothing is lost/i],
  ['gym','at least 2 days between workouts',/every other day/i],
  ['walk','delete this',/remove/i],
  ['walk','should I do this more often?',/./],
  ['sync','20 minutes this week',/isn’t on this week/i]
];
(async()=>{
  let browser;try{browser=await chromium.launch({headless:true,channel:'chrome'});}catch(_){browser=await chromium.launch({headless:true});}
  try{
    const page=await browser.newPage({serviceWorkers:'block',timezoneId:'America/New_York',locale:'en-US',viewport:{width:390,height:844}});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(now=>{
      const Real=Date,stamp=new Real(now).getTime();
      window.Date=class extends Real{constructor(...args){super(...(args.length?args:[stamp]));}static now(){return stamp;}};
      localStorage.setItem('tings_coach_install_v2','done');localStorage.setItem('tings_coach_essentials_v2','done');
    },NOW);
    await page.goto(BASE);await waitForAssistant(page);
    await page.evaluate(()=>{
      const at=(offset,hour=0)=>{const d=new Date();d.setDate(d.getDate()+offset);d.setHours(hour,0,0,0);return d.getTime();};
      window.showActionToast=(_,options)=>{if(options?.snapshot)window.__undo=options.snapshot;};window.refreshOpenViews=()=>{};
      window.everydayTest={
        seed(){
          saveSortSettings({...loadSortSettings(),localAssistant:true,localAssistantProvider:'needle',topics:['Health','Work','Family'],
            locations:[{id:'home',name:'Home',lat:40.71,lng:-74},{id:'park',name:'Central Park',lat:40.78,lng:-73.96},{id:'gymp',name:'Planet Fitness',lat:40.72,lng:-73.99}],
            weatherProfiles:[{id:'dry',name:'Dry and mild',rules:[{metric:'precipitation_probability',max:30,hard:false,relative:'none',importance:'medium',boundMode:'absolute'}]}]});
          save(normalize([
            {hid:'walk',name:'Walk',type:'keepup',target:1,durationMinutes:30,priority:2,logs:[at(-2,8),at(-1,8),at(0,8)]},
            {hid:'gym',name:'Gym',type:'keepup',emoji:'🏋️',target:7/3,durationMinutes:60,priority:1,allowedWeekdays:[1,3,5],anywhereAllowed:false,locationIds:['gymp'],logs:[]},
            {hid:'meds',name:'Take vitamins',type:'keepup',target:0.5,durationMinutes:5,priority:0,logs:[]},
            {hid:'rent',name:'Pay rent',type:'task',target:null,durationMinutes:15,priority:1,dueDate:at(5),logs:[]},
            {hid:'groceries',name:'Buy groceries',type:'task',target:null,durationMinutes:45,priority:2,logs:[]},
            {hid:'sync',name:'Team sync',type:'keepup',target:null,durationMinutes:30,logs:[],appointment:{repeat:'weekly',startDate:'2027-01-04',weekdays:[1],startMinute:600,until:'',exceptions:{}}},
            {hid:'coffee',name:'Coffee with Sam',type:'keepup',target:null,durationMinutes:60,logs:[],appointment:{repeat:'once',startDate:'2027-01-16',weekdays:[],startMinute:900,until:'',exceptions:{}}}
          ]));
          sortSettings=loadSortSettings();window.__undo=null;
        },
        async ask(hid,messages){
          everydayTest.seed();
          const item=load().find(row=>row.hid===hid),before=JSON.stringify(load());
          const s=assistantFocusOpen({operation:'edit',kind:assistantFocusKindOf(item),targetId:hid,now:Date.now()});
          for(const text of [].concat(messages))await assistantFocusTurn(s,text,{extract:async()=>{throw new Error(`“${text}” reached the model`);}});
          if(before!==JSON.stringify(load()))throw new Error('Saved without confirmation');
          return {s,item};
        }
      };
    });
    const sample=value=>typeof value==='number'&&value>1e11?new Date(value-5*36e5).toISOString().slice(0,10):value;
    for(const [hid,message,want] of EDITS){
      const got=await page.evaluate(async({hid,message})=>{
        const {s,item}=await everydayTest.ask(hid,message);
        if(!s.changes.length||s.unresolved.length)return {none:true,asked:s.unresolved.map(row=>row.question),answer:s.answer?.text};
        const result=await assistantFocusCommit(s),saved=load().find(row=>row.hid===hid);
        const undo=window.__undo&&assistantFocusUndo(window.__undo),after=load().find(row=>row.hid===hid);
        return {ok:result.ok,error:result.error,saved,undone:Boolean(undo?.ok)&&JSON.stringify(after)===JSON.stringify(item)};
      },{hid,message});
      const wrong=got.none?['staged']:Object.entries(want).filter(([key,value])=>typeof value==='function'?!value(got.saved[key]):typeof value==='string'&&/^\d{4}-/.test(value)?sample(got.saved[key])!==value:typeof value==='number'&&got.saved[key]!=null?Math.abs(got.saved[key]-value)>1e-6:JSON.stringify(got.saved[key]??null)!==JSON.stringify(value)).map(([key])=>`${key}=${JSON.stringify(got.saved[key])}`);
      assert(!wrong.length&&got.ok&&got.undone,`${hid}: ${JSON.stringify(message)} saves and undoes${wrong.length||!got.ok||!got.undone?` (${wrong.join(', ')} ${got.error||''} undone=${got.undone} ${got.answer||''} ${(got.asked||[]).join()})`:''}`);
    }
    for(const [hid,message,kinds] of ACTIONS){
      const got=await page.evaluate(async({hid,message})=>{const {s}=await everydayTest.ask(hid,message);return {actions:(s.itemActions||[]).map(row=>row.kind),edits:s.changes.map(row=>row.field)};},{hid,message});
      assert(got.actions.join()===kinds.join()&&!got.edits.length,`${hid}: “${message}” offers ${kinds.join(', ')} (${JSON.stringify(got)})`);
    }
    for(const [hid,message,pattern] of ANSWERS){
      const got=await page.evaluate(async({hid,message})=>{const {s}=await everydayTest.ask(hid,message);return {answer:s.answer?.text||'',staged:s.changes.length+(s.itemActions||[]).length};},{hid,message});
      assert(pattern.test(got.answer)&&!got.staged,`${hid}: “${message}” is answered without an edit (${got.answer.slice(0,120)})`);
    }
    const unskip=await page.evaluate(async()=>{
      everydayTest.seed();const data=load();data[0].snoozedDates=['2027-01-14','2027-01-15'];save(data);
      const run=async text=>{const s=assistantFocusOpen({operation:'edit',kind:'habit',targetId:'walk',now:Date.now()});await assistantFocusTurn(s,text,{extract:async()=>{throw new Error('model');}});return (await assistantFocusCommit(s)).ok&&load()[0].snoozedDates;};
      return [await run('don’t skip friday'),await run('unsnooze it')];
    });
    assert(JSON.stringify(unskip)==='[["2027-01-14"],[]]',`a skipped day can be restored, one or all (${JSON.stringify(unskip)})`);
    const kept=await page.evaluate(async()=>{const {s}=await everydayTest.ask('walk','skip tomorrow');const opened=assistantFocusEditDraft(s);return {ok:opened.ok,error:opened.error,staged:s.changes.length};});
    assert(kept.ok===false&&/save it here/i.test(kept.error)&&kept.staged===1,'the editor refuses a skipped day instead of losing it');
    assert(!errors.length,`no page errors (${errors.join('; ')})`);
    console.log(`assistant-everyday-language-test passed (${passed} assertions)`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
