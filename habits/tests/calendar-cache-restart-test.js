// Run two separate browser processes against the same local profile.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {chromium,webkit} = require('playwright');
const {BASE,baseHabit} = require('./helpers/planner-test-helpers');

async function restart(engine){
  const profile=fs.mkdtempSync(path.join(os.tmpdir(),'tings-tones-'));
  const logs=Array.from({length:96},(_,i)=>Date.now()-(96-i)*86400000);
  const items=['walk','read','short'].map(hid=>baseHabit({hid,name:hid,logs:hid==='short'?logs.slice(-2):logs}));
  let expected;
  try{
    for(const first of [true,false]){
      const context=await engine.launchPersistentContext(profile,{viewport:{width:320,height:740},serviceWorkers:'block'});
      try{
        const page=context.pages()[0];
        const errors=[];
        page.on('pageerror',error=>errors.push(error.message));
        if(first)await page.addInitScript(data=>{
          if(location.protocol==='about:')return;
          localStorage.setItem('tings_v2',JSON.stringify(data));
          localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,agendaOptimizer:false,showWeekOnHome:false}));
          for(const key of ['tings_coach_install_v2','tings_coach_essentials_v2'])localStorage.setItem(key,'done');
        },items);
        await page.goto(BASE);
        await page.locator('#launch-screen').waitFor({state:'hidden'});
        if(first){
          expected=await page.evaluate(()=>{
            const data=load();
            buildDayTally(data,()=>true);
            const colors=[...logToneMap(data.find(h=>h.hid==='read'))];
            data.find(h=>h.hid==='walk').logs.push(Date.now()-100);
            save(data);
            return colors;
          });
          await page.waitForFunction(()=>Storage.read(CALENDAR_TONES_KEY)?.entries.length===2);
        }else{
          await page.waitForFunction(()=>calendarTonePreviews.has('read'));
          const result=await page.evaluate(()=>{
            const day=dayStart(Date.now()),zone=Intl.DateTimeFormat().resolvedOptions().timeZone;
            const read=load().find(h=>h.hid==='read');
            const hit=(h,d=day,z=zone)=>readCalendarTones(h,actualLogs(h.logs),d,z);
            const restored=hit(read);
            const tomorrow=offsetCalendarDay(day,1);
            read.logs.push(makePlanLog(tomorrow));
            const plan=logToneMap(read).get(dateKey(tomorrow));
            return {
              colors:[...restored],plan,short:calendarTonePreviews.has('short'),
              changed:!!hit(load().find(h=>h.hid==='walk')),
              target:!!hit({...read,target:100}),rollover:!!hit(read,tomorrow),timezone:!!hit(read,day,zone+'-changed')
            };
          });
          assert.deepEqual(result,{colors:expected,plan:'plan',short:false,changed:false,target:false,rollover:false,timezone:false});
        }
        if(!first)await page.evaluate(()=>{
          // Simulate a full origin. A preview may fail but a real edit must
          // be retried after disposable entries have been evicted.
          const proto=Object.getPrototypeOf(localStorage),set=proto.setItem;
          try{
            proto.setItem=function(key,value){
              if(localStorage.getItem(CALENDAR_TONES_KEY))throw new DOMException('full','QuotaExceededError');
              return set.call(this,key,value);
            };
            Storage.write('test-edit',{saved:true});
            if(!Storage.read('test-edit')?.saved || Storage.read(CALENDAR_TONES_KEY))throw Error('quota recovery');
          }finally{proto.setItem=set;}
        });
        await page.goto('about:blank');
        assert.deepEqual(errors,[]);
      }finally{await context.close();}
    }
    console.log('PASS calendar history survives a '+engine.name()+' restart');
  }finally{fs.rmSync(profile,{recursive:true,force:true});}
}
restart(chromium).then(()=>restart(webkit)).catch(error=>{console.error(error);process.exitCode=1;});
