// Each pair shares a draft. Assert the entire patch, including the absence
// of unrelated edits, and distinguish confirmations from answers.
const {chromium,BASE,waitForAssistant}=require('./helpers/planner-test-helpers');
const assert=require('node:assert/strict');
const conversations=[
  ['task',
    ["Make this 20 minutes",{patch:{durationMinutes:20}}],
    ["Actually 25 minutes",{patch:{durationMinutes:25}}]
  ],
  ['task',
    ["Give it an hour",{patch:{durationMinutes:60}}],
    ["Make it half an hour instead",{patch:{durationMinutes:30}}]
  ],
  ['task',
    ["I need 40 mins for this",{patch:{durationMinutes:40}}],
    ["Add another 5 minutes",{patch:{durationMinutes:45}}]
  ],
  ['task',
    ["Set duration to 1 hour 15 minutes",{patch:{durationMinutes:75}}],
    ["How long is it now?",{patch:{durationMinutes:75},answer:"Staged.*75 min"}]
  ],
  ['task',
    ["Make it 10 minutes shorter",{patch:{durationMinutes:80}}],
    ["Actually make it 30 minutes",{patch:{durationMinutes:30}}]
  ],
  ['task',
    ["Budget 45 minutes for this",{patch:{durationMinutes:45}}],
    ["Make it 15 minutes longer",{patch:{durationMinutes:60}}]
  ],
  ['task',
    ["Make it 2 hours",{patch:{durationMinutes:120}}],
    ["Cut that in half",{patch:{durationMinutes:60}}]
  ],
  ['task',
    ["Set the length to 35 min",{patch:{durationMinutes:35}}],
    ["No, 50 min",{patch:{durationMinutes:50}}]
  ],
  ['task',
    ["Set a duration",{patch:{},ask:"length|duration"}],
    ["20 minutes please",{patch:{durationMinutes:20}}]
  ],
  ['task',
    ["Make it 30 minutes and priority 3",{patch:{priority:3,durationMinutes:30}}],
    ["Change just the priority to 2",{patch:{priority:2,durationMinutes:30}}]
  ],
  ['task',
    ["Due tomorrow",{patch:{dueDate:"2026-11-09"}}],
    ["Actually Friday",{patch:{dueDate:"2026-11-13"}}]
  ],
  ['task',
    ["Make it due next Monday",{patch:{dueDate:"2026-11-09"}}],
    ["Move it back two days",{patch:{dueDate:"2026-11-11"}}]
  ],
  ['task',
    ["Set a deadline for December 20",{patch:{dueDate:"2026-12-20"}}],
    ["Push it back a week",{patch:{dueDate:"2026-12-27"}}]
  ],
  ['task',
    ["Change the due date",{patch:{},ask:"due date"}],
    ["Next Tuesday",{patch:{dueDate:"2026-11-10"}}]
  ],
  ['task',
    ["When is this due?",{patch:{},answer:"Dec 12"}],
    ["Make it due a day earlier",{patch:{dueDate:"2026-12-11"}}]
  ],
  ['task',
    ["Set the due date for the 15th of December",{patch:{dueDate:"2026-12-15"}}],
    ["Remove the due date",{patch:{dueDate:null}}]
  ],
  ['task',
    ["Due in two weeks",{patch:{dueDate:"2026-11-22"}}],
    ["How about in three weeks?",{patch:{dueDate:"2026-11-29"}}]
  ],
  ['task',
    ["Make it due this Friday and pin it",{patch:{dueDate:"2026-11-13",pinned:true}}],
    ["Unpin it",{patch:{dueDate:"2026-11-13",pinned:false}}]
  ],
  ['task',
    ["Set a deadline for tomorrow and make it 20 minutes",{patch:{dueDate:"2026-11-09",durationMinutes:20}}],
    ["Make that 45 minutes",{patch:{dueDate:"2026-11-09",durationMinutes:45}}]
  ],
  ['task',
    ["Move the due date forward by 3 days",{patch:{},answer:"earlier or later"}],
    ["What is the deadline now?",{patch:{},answer:"Dec 12"}]
  ],
  ['task',
    ["Set priority to 4",{patch:{priority:4}}],
    ["Actually 2",{patch:{priority:2}}]
  ],
  ['task',
    ["What's the priority?",{patch:{},answer:"P1"}],
    ["Set it to 3",{patch:{priority:3}}]
  ],
  ['task',
    ["Pin this please",{patch:{pinned:true}}],
    ["Take it off pinned",{patch:{pinned:false}}]
  ],
  ['task',
    ["Change the name to Finish slides",{patch:{name:"Finish slides"}}],
    ["Call it Team slides instead",{patch:{name:"Team slides"}}]
  ],
  ['task',
    ["Rename this to Read emails and set priority to 3",{patch:{name:"Read emails",priority:3}}],
    ["Make it 10 minutes too",{patch:{name:"Read emails",priority:3,durationMinutes:10}}]
  ],
  ['task',
    ["Remind me 10 minutes before",{patch:{},answer:"Only events"}],
    ["Make that 15 minutes before",{patch:{},answer:"Only events"}]
  ],
  ['task',
    ["Turn on reminders",{patch:{reminderStart:"notification"}}],
    ["Turn them off",{patch:{reminderStart:"off"}}]
  ],
  ['task',
    ["Set an alarm 5 minutes before it starts",{patch:{},answer:"Only events"}],
    ["Remove that alarm",{patch:{reminderStart:"off"}}]
  ],
  ['task',
    ["Give it a reminder and pin it",{patch:{pinned:true,reminderStart:"notification"}}],
    ["Keep it pinned but turn off reminders",{patch:{pinned:true,reminderStart:"off"}}]
  ],
  ['task',
    ["Set priority to 3 and duration to 50 minutes",{patch:{priority:3,durationMinutes:50}}],
    ["What did you change?",{patch:{priority:3,durationMinutes:50},answer:"P3.*50 min.*Save"}]
  ],
  ['habit',
    ["Log this for today",{patch:{},action:"Log Walk as done[?]"}],
    ["Undo that",{patch:{},answer:"Cancelled"}]
  ],
  ['habit',
    ["I did this yesterday",{patch:{},action:"Log Walk.*11-07"}],
    ["Undo yesterday's log",{patch:{},action:"removing.*11-07"}]
  ],
  ['habit',
    ["Mark it done",{patch:{},action:"Log Walk as done[?]"}],
    ["Actually I did it yesterday",{patch:{},action:"Log Walk.*11-07"}]
  ],
  ['habit',
    ["Schedule this for tomorrow",{patch:{},action:"Replace Walk.*11-09"}],
    ["Remove tomorrow's plan",{patch:{},action:"Remove Walk.*11-09"}]
  ],
  ['habit',
    ["Plan this for Friday at 9 am",{patch:{},action:"Plan Walk.*11-13.*9am"}],
    ["What day is it planned for?",{patch:{},answer:"Pending.*11-13.*9am",action:"Plan Walk.*11-13.*9am"}]
  ],
  ['habit',
    ["When did I last do this?",{patch:{},answer:"Nov 7"}],
    ["How many times this week?",{patch:{},answer:"1 completion this week"}]
  ],
  ['habit',
    ["How often should I do this?",{patch:{},answer:"1\u00d7 / week"}],
    ["Make it three times a week",{patch:{timesPerPeriod:3,periodDays:7}}]
  ],
  ['habit',
    ["Every weekday",{patch:{timesPerPeriod:5,periodDays:7,allowedWeekdays:[1,2,3,4,5]}}],
    ["Only weekends instead",{patch:{timesPerPeriod:2,periodDays:7,allowedWeekdays:[0,6]}}]
  ],
  ['habit',
    ["Make this daily",{patch:{timesPerPeriod:1,periodDays:1}}],
    ["Every other day instead",{patch:{timesPerPeriod:1,periodDays:2}}]
  ],
  ['habit',
    ["Twice a week for 20 minutes",{patch:{timesPerPeriod:2,periodDays:7,durationMinutes:20}}],
    ["Make it 30 minutes instead",{patch:{timesPerPeriod:2,periodDays:7,durationMinutes:30}}]
  ],
  ['habit',
    ["Only at Park",{patch:{places:["park"],anywhereAllowed:false}}],
    ["Allow anywhere",{patch:{places:["park"],anywhereAllowed:true}}]
  ],
  ['habit',
    ["What places do I have?",{patch:{},answer:"Park"}],
    ["Set the location to Park",{patch:{places:["park"],anywhereAllowed:false}}]
  ],
  ['habit',
    ["Change the topic to Health",{patch:{topics:["Health"]}}],
    ["Remove the topic",{patch:{topics:null}}]
  ],
  ['habit',
    ["How long does this usually take?",{patch:{},answer:"30 min"}],
    ["Set duration to 25 minutes",{patch:{durationMinutes:25}}]
  ],
  ['habit',
    ["Can I split this up?",{patch:{},answer:"session"}],
    ["Turn on splitting",{patch:{breakable:true}}]
  ],
  ['habit',
    ["Change the emoji to 🏃",{patch:{emoji:"🏃"}}],
    ["Use 🚶 instead",{patch:{emoji:"🚶"}}]
  ],
  ['habit',
    ["What can I change here?",{patch:{},answer:"edit this item"}],
    ["How do I change the name?",{patch:{},answer:"Name.*Summary"}]
  ],
  ['habit',
    ["Don't log it yet",{patch:{},answer:"No action"}],
    ["Show me my last log",{patch:{},answer:"Nov 7"}]
  ],
  ['habit',
    ["How much free time do I have today?",{patch:{},answer:"Today has .* open"}],
    ["What about tomorrow?",{patch:{},answer:"Tomorrow has .* open"}]
  ],
  ['habit',
    ["Do I have any overdue tasks?",{patch:{},answer:"1 task matches"}],
    ["How many tasks do I have?",{patch:{},answer:"2 tasks match"}]
  ],
];
(async()=>{
  const browser=await chromium.launch({channel:'chrome'}).catch(()=>chromium.launch());
  try{
    const page=await browser.newPage({timezoneId:'America/New_York',serviceWorkers:'block'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-11-08T15:00:00-05:00'));
    await page.goto(BASE);
    await waitForAssistant(page);
    await page.evaluate(()=>{
      patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle',localAssistantFallback:'off'});
      window.TingsNative={isNative:true};
      save([
        {hid:'habit',name:'Walk',type:'keepup',target:7,durationMinutes:30,priority:2,
          logs:[{ts:new Date(2026,10,7,18).getTime(),minutes:30},{ts:new Date(2026,10,9,12).getTime(),kind:'plan'}]},
        {hid:'task',name:'Quarterly report',type:'task',dueDate:new Date(2026,11,12).getTime(),durationMinutes:90,priority:1,logs:[]},
        {hid:'book',name:'Return library book',type:'task',dueDate:new Date(2026,10,5).getTime(),durationMinutes:20,priority:3,logs:[]}
      ]);
      saveSortSettings({...loadSortSettings(),locations:[{id:'park',name:'Park',lat:40,lng:-74}],topics:['Health']});
      _homeRenderedWeek=buildWeekAgenda(load(),loadSortSettings(),7);
    });
    let count=0;
    for(const [kind,...turns] of conversations){
      const results=await page.evaluate(async({kind,queries})=>{
        const s=assistantFocusOpen({operation:'edit',kind,targetId:kind,now:Date.now()});
        const before=JSON.stringify(load()),results=[];
        // Select the first offered evidence. No downloads in the default suite.
        const extract=async spec=>{
          const [key,property]=Object.entries(spec.tool.parameters.properties)[0];
          const args=spec.family==='families'?{evidence:'',outside:''}:spec.family==='completeness'?{missing:''}
            :spec.family==='family-routing'?{family:'conversation'}:{[key]:property.enum?.[0]||''};
          return {confidence:0.95,function_calls:[{name:spec.tool.name,arguments:args}]};
        };
        for(const q of queries){
          await assistantFocusTurn(s,q,{extract,rank:async()=>({rankings:[]})});
          const patch=Object.fromEntries(s.changes.map(c=>[c.field,c.field==='dueDate'&&c.value?dateKey(c.value):c.value]));
          results.push({patch,answer:s.answer?.text||'',ask:s.unresolved.map(u=>u.question).join(' '),
            actions:(s.itemActions||[]).map(a=>a.ready?a.summary:'unready'),error:s.continuationError||'',saved:before!==JSON.stringify(load())});
        }
        return results;
      },{kind,queries:turns.map(t=>t[0])});
      for(const [i,[q,expected]] of turns.entries()){
        const r=results[i],message=q+' '+JSON.stringify(r);
        assert.deepEqual(r.patch,expected.patch,message);
        assert.equal(r.saved,false,message);
        assert.equal(r.error,'',message);
        assert.equal(r.actions.length,expected.action?1:0,message);
        if(expected.action)assert.match(r.actions[0],new RegExp(expected.action,'i'),message);
        for(const key of ['answer','ask'])assert.match(r[key],new RegExp(expected[key]||'^$','i'),message);
        count++;
      }
    }
    assert.equal(count,100);
    assert.deepEqual(errors,[]);
    console.log(count+' passed');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
