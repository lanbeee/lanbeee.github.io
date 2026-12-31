// Agenda, plan and history questions on the open item. Read-only and
// model-free: extraction throws, and nothing may be staged or written. Days
// ahead are checked against the planner's own 14-day week, not a fixed string.
const {chromium,BASE,waitForAssistant}=require('./helpers/planner-test-helpers');
let passed=0;
function assert(ok,message){if(!ok)throw new Error(message);passed++;console.log(`  ok: ${message}`);}
const NOW='2027-01-13T10:00:00-05:00'; // a Wednesday
const ANSWERS=[
  // Days ahead.
  ['gym','when is this on my agenda',/^Next on your agenda: today at /],
  ['gym','when next',/^Next on your agenda: today at /],
  ['gym','is it on friday?',/^Yes, Fri, Jan 15 at /],
  ['gym','is it on my agenda tomorrow',/^No, it isn’t on your agenda tomorrow\. Its days are Mon, Wed, Fri\. Next/],
  ['gym','why isn’t it on my agenda tomorrow',/^Its days are Mon, Wed, Fri\./],
  ['gym','next 3 sessions',/^Next 3: today at .+; Fri, Jan 15 at .+; Mon, Jan 18 at /],
  ['gym','how many times is it scheduled next week',/^3 times next week: Mon, Jan 18/],
  ['gym','when is it on my agenda after friday',/^After Fri, Jan 15: Mon, Jan 18/],
  ['gym','is it on my agenda in february',/2 weeks ahead, through Tue, Jan 26, so I can’t see February/],
  ['gym',['when is it next','and after that?'],/^After that: Fri, Jan 15/],
  ['gym',['is it on friday?','what about saturday?'],/^No, it isn’t on your agenda for Sat, Jan 16/],
  ['walk','which days in the next 2 weeks',/^Every day through Tue, Jan 26\./],
  ['rent','what day is this on my agenda',/It’s due Mon, Jan 18\./],
  // Plans a person set, and items the planner leaves out.
  ['call','next plan',/^Next planned: Fri, Jan 22 at 3pm\./],
  ['gym','next plan',/^No upcoming plan that you set yourself\. Next on your agenda/],
  ['yoga','when is it on my agenda',/^It’s snoozed until Thu, Jan 21/],
  ['yoga','when is it back',/^It’s snoozed until Thu, Jan 21/],
  ['smoke','when is it on my agenda',/stop habit/],
  // Events, from their own dates.
  ['sync','what are the next 3',/^Next 3: Mon, Jan 18 at 10am; Mon, Jan 25 at 10am; Mon, Feb 1 at 10am\./],
  ['sync','when was the last one',/^The last one was Mon, Jan 11 at 10am\./],
  ['sync','is it on tomorrow',/^No, /],
  ['club','how many are left',/^3 left: Thu, Jan 21 at 8pm; Thu, Jan 28 at 7pm; Thu, Feb 4 at 7pm\./],
  ['club','is it on tomorrow',/^No, .*That date is cancelled\./],
  ['late','when is this on my agenda',/It was due Sun, Jan 10\./],
  // Days behind.
  ['walk','last activity',/^Last done yesterday at 7:30pm \(40 min\)\./],
  ['walk','what days did i do this last week',/^4 times last week: Sun, Jan 10 at 8am; Thu, Jan 7/],
  ['walk','show my history',/^Recent: yesterday at 7:30pm .+9 completions in total/],
  ['walk','last 3 times',/^Last 3: yesterday/],
  ['walk','when did i do it before that',/^Before that: Mon, Jan 11/],
  ['walk','when was the first time',/^The first entry is from Fri, Dec 4/],
  ['walk','how many times in december',/^3 completions in December 2026\./],
  ['walk','how many times this year',/^6 completions this year\./],
  ['walk','what days did i miss',/^3 days without a log in the last 7 days: Wed, Jan 6; Fri, Jan 8; Sat, Jan 9\./],
  ['gym','what days did i miss last week',/^No missed days last week\. Counted from the first entry, Fri, Jan 8\./],
  ['walk','how much time did i spend this week',/^1h 5m recorded this week, over 2 times\./],
  ['walk','how long did i do it last time',/^40 min, yesterday\./],
  ['walk','did i do it last week',/^Yes, 4 times last week/],
  ['walk',['what days did i do it this week','what about last week?'],/^4 times last week/],
  ['smoke','when were my last 3 slips',/^Last 3: Sat, Jan 9 at 8pm/],
  ['rent','is this done',/^Not done yet\./],
  ['walk','when did i last do this and when is it next',/Next on your agenda: /]
];
// Requests that sound close to a question and must keep their own meaning.
const NOT_OURS=['next week','the next 2 weeks','plan it for friday','do it next friday','skip next week','give me two more days','first thing in the morning','last thing at night','did it yesterday','did it last week','i did it last week','what if i do it friday','my next session is friday','move the next one to friday','show it next week','snooze for the next 2 weeks','how long is it','what time','which days','how often','how am i doing','what happens if i miss a day','how do i log something for yesterday','what’s on my schedule today','what’s my streak','should i do this friday','when is it due','not this week','every day next week','remind me the day before'];
(async()=>{
  let browser;try{browser=await chromium.launch({headless:true,channel:'chrome'});}catch(_){browser=await chromium.launch({headless:true});}
  const open=async real=>{
    const page=await browser.newPage({serviceWorkers:'block',timezoneId:'America/New_York',locale:'en-US',viewport:{width:320,height:700}});
    page.errors=[];page.on('pageerror',e=>page.errors.push(e.message));
    await page.addInitScript(now=>{
      if(now){const Real=Date,stamp=new Real(now).getTime();window.Date=class extends Real{constructor(...args){super(...(args.length?args:[stamp]));}static now(){return stamp;}};
        // The preview planner has a clock of its own; give it the same one.
        const post=Worker.prototype.postMessage;Worker.prototype.postMessage=function(message,...rest){return post.call(this,message&&message.data&&message.settings?{...message,nowTs:stamp}:message,...rest);};}
      localStorage.setItem('tings_coach_install_v2','done');localStorage.setItem('tings_coach_essentials_v2','done');
    },real?null:NOW);
    await page.goto(BASE);await waitForAssistant(page);
    await page.evaluate(()=>{
      const at=(offset,hour=0,minute=0)=>{const d=new Date();d.setDate(d.getDate()+offset);d.setHours(hour,minute,0,0);return d.getTime();};
      saveSortSettings({...loadSortSettings(),localAssistant:true,localAssistantProvider:'needle'});
      save(normalize([
        {hid:'walk',name:'Walk',type:'keepup',target:1,durationMinutes:30,priority:2,logs:[at(-40,8),at(-25,8),at(-20,9),at(-9,8),at(-8,18),at(-6,8),at(-3,8),{ts:at(-2,8,15),minutes:25},{ts:at(-1,19,30),minutes:40}]},
        {hid:'gym',name:'Gym',type:'keepup',target:7/3,durationMinutes:60,priority:1,allowedWeekdays:[1,3,5],logs:[at(-5,18)]},
        {hid:'rent',name:'Pay rent',type:'task',target:null,durationMinutes:15,priority:1,dueDate:at(5),logs:[]},
        {hid:'call',name:'Call mom',type:'task',target:null,durationMinutes:20,priority:2,logs:[{ts:at(9,15),plan:true,timed:true}]},
        {hid:'sync',name:'Team sync',type:'keepup',target:null,durationMinutes:30,logs:[],appointment:{repeat:'weekly',startDate:dateKey(at(-9)),weekdays:[1],startMinute:600,until:'',exceptions:{}}},
        {hid:'late',name:'Renew passport',type:'task',target:null,durationMinutes:60,dueDate:at(-3),logs:[]},
        {hid:'club',name:'Book club',type:'keepup',target:null,durationMinutes:60,logs:[],appointment:{repeat:'weekly',startDate:dateKey(at(-41)),weekdays:[4],startMinute:1140,until:dateKey(at(22)),exceptions:{[dateKey(at(1))]:{cancelled:true},[dateKey(at(8))]:{startMinute:1200}}}},
        {hid:'smoke',name:'Smoking',type:'zero',target:null,logs:[at(-30,8),at(-12,8),at(-4,20)]},
        {hid:'yoga',name:'Yoga',type:'keepup',target:2,durationMinutes:30,snoozedUntil:at(8),logs:[at(-3,7)]}
      ]));
      sortSettings=loadSortSettings();window.refreshOpenViews=()=>{};
      window.timelineAsk=async(hid,messages)=>{
        const before=JSON.stringify(load()),item=load().find(row=>row.hid===hid);
        const s=assistantFocusOpen({operation:'edit',kind:assistantFocusKindOf(item),targetId:hid,now:Date.now()});
        for(const text of [].concat(messages))await assistantFocusTurn(s,text,{extract:async()=>{throw new Error(`“${text}” reached the model`);}});
        return {text:s.answer?.text||'',staged:s.changes.length+s.unresolved.length+(s.itemActions||[]).length,wrote:before!==JSON.stringify(load())};
      };
    });
    return page;
  };
  try{
    const page=await open(false);
    for(const [hid,message,pattern] of ANSWERS){
      const got=await page.evaluate(([hid,message])=>timelineAsk(hid,message),[hid,message]);
      assert(pattern.test(got.text)&&!got.staged&&!got.wrote,`${hid}: ${JSON.stringify(message)} → ${got.text.slice(0,150)}`);
    }
    const claimed=await page.evaluate(list=>['walk','gym','rent','sync'].flatMap(hid=>{
      const item=load().find(row=>row.hid===hid),s=assistantFocusOpen({operation:'edit',kind:assistantFocusKindOf(item),targetId:hid,now:Date.now()}),ctx=assistantEverydayContext(s);
      return list.filter(text=>{const clean=assistantEverydayClean(text);return assistantTimelineAsk(clean.text,ctx,clean);}).map(text=>`${hid}: ${text}`);
    }),NOT_OURS);
    // An event has no log, so "did it last week" there may be answered from its dates.
    assert(!claimed.length,`edits and other questions keep their own path (${claimed.join('; ')})`);
    const draft=await page.evaluate(()=>timelineAsk('gym',['make it 45 minutes','when is it next']));
    assert(/unsaved changes aren’t counted yet/.test(draft.text)&&draft.staged===1&&!draft.wrote,'an unsaved draft is kept and named in the answer');
    // The home week is ignored once it no longer matches the saved items.
    const stale=await page.evaluate(async()=>{
      const week=buildWeekAgenda(load(),sortSettings,7,{skipDropAnnotation:true});
      _homeRenderedWeek=week;_optimizerHomeReadyDirtyKey=homePlannerDirtyKey(load());
      const data=load();data.find(row=>row.hid==='gym').allowedWeekdays=[4];save(data);
      return (await timelineAsk('gym','when is it next')).text;
    });
    assert(/^Next on your agenda: tomorrow at /.test(stale),`a saved change is reflected at once (${stale})`);
    assert(!page.errors.length,`no page errors (${page.errors.join('; ')})`);
    await page.close();

    // On the real clock the later week comes from the off-thread preview.
    const live=await open(true);
    const check=await live.evaluate(async()=>{
      _homeRenderedWeek=null;
      const week=await weekPreviewRequest(load(),sortSettings,14,'fast',homePlannerDirtyKey(load()));
      const days=[];for(const day of week.days)if((day.timeline||[]).some(row=>['fill','scheduled'].includes(row.kind)&&load()[row.i]?.hid==='gym'&&row.end>Date.now()))days.push(assistantTimelineLabel(day.dayBase,Date.now()));
      const {text}=await timelineAsk('gym','what days is it on my agenda in the next 2 weeks');
      return {days,text,left:Boolean(_weekPreviewWorker)};
    });
    const said=[...check.text.replace(/^[^:]*: /,'').matchAll(/(today|tomorrow|\w{3}, \w{3} \d+) at /g)].map(row=>row[1]);
    assert(check.days.length>=4&&said.join()===check.days.join(),`the answer lists exactly the planner’s days (${check.days.join('; ')})`);
    assert(!check.left,'no preview worker is left running');
    assert(!live.errors.length,`no page errors on the real clock (${live.errors.join('; ')})`);
    console.log(`assistant-timeline-questions-test passed (${passed} assertions)`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exit(1);});
