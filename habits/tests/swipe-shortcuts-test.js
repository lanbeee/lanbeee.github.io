// Swipe shortcuts reuse existing writes; action-strip pans never activate them.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {baseHabit} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch();
  try{
    const context = await browser.newContext({viewport:{width:390,height:844},
      isMobile:true,hasTouch:true,serviceWorkers:'block',timezoneId:'America/New_York',reducedMotion:'reduce'});
    await context.clock.setSystemTime(new Date('2026-10-12T08:00:00-04:00'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    await page.addInitScript(()=>{
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({minimalMode:false,
        showWeekOnHome:false,agendaOptimizer:false,blockedTimes:[],locations:[
          {id:'home',name:'Home',lat:40,lng:-74}]}));
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'load'});
    await page.evaluate(habits=>{save(habits);render();},[
      baseHabit({hid:'swipe-main',name:'Read',target:1,pinned:true,
        locationIds:['home'],links:[{kind:'web',value:'https://example.com/primary'},
          {kind:'web',value:'https://example.com/other'}]}),
      baseHabit({hid:'swipe-sample',name:'Try reading',target:1,sample:true,pinned:true,
        links:[{kind:'phone',value:'+12125550123'}]}),
      baseHabit({hid:'swipe-zero',name:'Avoid',type:'zero',target:1,pinned:true})
    ]);
    await page.waitForSelector('#list .swipe-row[data-hid="swipe-main"] .swipe-actions-left .swipe-action',{state:'attached'});
    await page.evaluate(()=>waitForHomeAgendaRender());
    await page.evaluate(()=>patchLocalAssistant({localAssistant:false}));
    const client = await context.newCDPSession(page);
    const row = hid=>page.locator(`#list .swipe-row[data-hid="${hid}"]`).first();
    async function drag(x,y,dx){
      await client.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y,id:1}]});
      for(let i=1;i<=10;i++){
        await client.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+dx*i/10,y,id:1}]});
        await new Promise(r=>setTimeout(r,10));
      }
      await client.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
      await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    }
    async function swipe(hid,dir){
      await page.evaluate(()=>closeAllSwipes());
      await row(hid).scrollIntoViewIfNeeded();
      const box = await row(hid).boundingBox();
      await drag(box.x+box.width/2,box.y+box.height/2,dir*90);
      await page.waitForFunction(({hid,dir})=>document.querySelector(`#list .swipe-row[data-hid="${hid}"]`)?.getAttribute('data-swipe-open') === String(dir),{hid,dir},{timeout:3000});
      assert.equal(await row(hid).getAttribute('data-swipe-open'),String(dir));
    }
    async function openTrayDirect(hid,dir){
      await page.evaluate(({hid,dir})=>{
        closeAllSwipes();
        const r = document.querySelector(`#list .swipe-row[data-hid="${hid}"]`);
        const card = r.querySelector('.ting-card');
        const active = r.querySelector(dir > 0 ? '.swipe-actions-left' : '.swipe-actions-right');
        const inactive = r.querySelector(dir > 0 ? '.swipe-actions-right' : '.swipe-actions-left');
        const count = [...active.querySelectorAll('.swipe-action')].filter(b=>!b.closest('[hidden]')).length;
        const reveal = Math.min(count * 68, Math.max(0, r.clientWidth - 24));
        card.style.transition = 'none';
        card.style.transform = `translateX(${dir * reveal}px)`;
        active.style.transition = 'none';
        active.style.width = `${reveal + 18}px`;
        active.style.pointerEvents = 'auto';
        active.inert = false;
        if(inactive){ inactive.style.width = '0'; inactive.style.pointerEvents = 'none'; inactive.inert = true; }
        swipeOpenCard = card;
        r.dataset.swipeOpen = String(dir);
      },{hid,dir});
    }
    const actions = (hid,side)=>row(hid).locator(`.swipe-actions-${side} .swipe-action`)
      .evaluateAll(buttons=>buttons.map(b=>b.dataset.action));
    const visibleActions = (hid,side)=>row(hid).locator(`.swipe-actions-${side} .swipe-action`)
      .evaluateAll(buttons=>buttons.filter(b=>!b.closest('[hidden]')).map(b=>b.dataset.action));
    async function activate(hid,dir,action,useGesture=false){
      if(useGesture)await swipe(hid,dir);
      else await openTrayDirect(hid,dir);
      await row(hid).locator(`.swipe-action[data-action="${action}"]`).click();
    }

    assert.deepEqual(await actions('swipe-main','left'),['timer','plan','activity','open-link']);
    assert.equal(await row('swipe-main').locator('[data-action="swipe-more"]').count(),0,'four actions stay in the tray');
    assert.deepEqual(await actions('swipe-main','right'),['snooze','pin','nuke']);
    assert.deepEqual(await actions('swipe-sample','left'),['timer','plan','activity','open-link','keep','swipe-more']);
    assert.deepEqual(await visibleActions('swipe-sample','left'),['timer','plan','activity','swipe-more'],'five actions keep three plus More');
    assert.deepEqual(await actions('swipe-zero','left'),['plan','activity'],'stop habits can log past activity');
    assert.equal(await page.locator('.swipe-action[data-action="log"],.swipe-action[data-action="edit"],.swipe-action[data-action="share"]').count(),0);
    assert.equal(await row('swipe-main').locator('.swipe-actions').evaluateAll(p=>p.every(a=>a.inert)),true);
    assert.equal(await row('swipe-main').locator('.swipe-action-strip').first().evaluate(el=>getComputedStyle(el).contentVisibility),
      'hidden','closed trays skip layout');
    await row('swipe-main').locator('.swipe-action').first().evaluate(button=>button.focus());
    assert.equal(await page.evaluate(()=>document.activeElement?.classList.contains('swipe-action')),false,'hidden buttons cannot receive focus');

    await page.evaluate(()=>{
      window.launchedLinks=[];
      window.savedOpenHabitLink=openHabitLink;
      openHabitLink=link=>{launchedLinks.push(link);return true;};
    });
    // First action uses real CDP drag to verify end-to-end swipe-to-action.
    await activate('swipe-main',1,'open-link',true);
    assert.equal(await page.evaluate(()=>launchedLinks[0].value),'https://example.com/primary');
    assert.equal(await row('swipe-sample').locator('[data-action="open-link"]').evaluate(el=>el.textContent.trim()),'call');
    await page.evaluate(()=>{openHabitLink=savedOpenHabitLink;});

    const logsBefore = await page.evaluate(()=>load()[0].logs);
    await page.evaluate(()=>document.querySelector('[data-hid="swipe-main"]').dataset.dayBase=String(dayStart(Date.now())+86400000));
    await activate('swipe-main',1,'plan');
    assert.equal(await row('swipe-main').locator('[data-action="plan"]').getAttribute('aria-label'),'plan or log');
    assert.equal(await page.locator('#day-entry-date').inputValue(),'2026-10-13','agenda day seeds the chooser');
    await page.locator('#day-logs-plan').click();
    assert.equal(await page.locator('#day-log-date').inputValue(),'2026-10-13','plan form retains the chosen day');
    assert.deepEqual(await page.evaluate(()=>load()[0].logs),logsBefore,'opening writes nothing');
    await page.locator('#day-log-date').fill('2026-10-11');
    assert.equal(await page.locator('#day-log-add').isDisabled(),true,'past dates cannot be planned');
    await page.locator('#day-log-date').fill('2026-10-14');
    await page.locator('#day-log-time').fill('09:30');
    await page.locator('#day-log-location').selectOption('home');
    await page.locator('#day-log-add').click();
    const planned = await page.evaluate(()=>load()[0].logs.find(isPlanLog));
    assert.equal(new Date(planned.ts).toISOString(),'2026-10-14T13:30:00.000Z');
    assert.equal(planned.locationId,'home');
    assert.equal(planned.timed,true);
    await page.locator('#action-undo').click();
    assert.deepEqual(await page.evaluate(()=>load()[0].logs),logsBefore,'plan uses existing undo');
    await page.evaluate(()=>{closeDayLogsSheet();openDetailCalendar(0);});
    await page.locator('#detail-calendar [data-entry-day="2026-10-13"]').click();
    await page.locator('#day-logs-plan').click();
    assert.equal(await page.locator('#day-log-date').count(),0,'calendar entry keeps its original form');
    await page.evaluate(()=>{closeDayLogsSheet();closeSheet('detail-sheet');
      document.querySelector('[data-hid="swipe-main"]').dataset.dayBase=String(dayStart(Date.now())-86400000);});
    await activate('swipe-main',1,'plan');
    assert.equal(await page.locator('#day-entry-date').inputValue(),'2026-10-11','past card retains its day for logging');
    assert.equal(await page.locator('#day-logs-plan').count(),0,'past days offer logs only');
    await page.locator('#day-logs-close').click();
    assert.deepEqual(await page.evaluate(()=>load()[0].logs),logsBefore,'cancelling writes nothing');
    await activate('swipe-main',-1,'pin');
    await page.evaluate(()=>waitForHomeAgendaRender());
    assert.equal(await page.evaluate(()=>load()[0].pinned),false);
    await openTrayDirect('swipe-main',-1);
    assert.equal(await row('swipe-main').locator('.swipe-action[data-action="pin"]').innerText(),'pin','pin label refreshes without a changed agenda');
    await activate('swipe-main',-1,'pin');
    await page.evaluate(()=>waitForHomeAgendaRender());
    assert.equal(await page.evaluate(()=>load()[0].pinned),true);

    await page.evaluate(()=>setMinimalMode(true));
    assert.deepEqual(await actions('swipe-main','left'),['plan','activity']);
    assert.deepEqual(await actions('swipe-main','right'),['snooze','nuke']);
    assert.deepEqual(await actions('swipe-sample','left'),['keep','activity']);
    await activate('swipe-main',1,'activity');
    assert.equal(await page.locator('#activity-sheet').evaluate(el=>el.classList.contains('open')),true);
    await page.evaluate(()=>{closeSheet('activity-sheet');saveSortSettings({...sortSettings,showSnoozed:true});render();});
    await activate('swipe-main',-1,'snooze');
    await page.locator('[data-snooze-hours="1"]').click();
    assert.equal(await page.evaluate(()=>habitIsSnoozed(load()[0])),true,'minimal Snooze uses existing options');
    await row('swipe-main').locator('.swipe-action[data-action="unsnooze"]').waitFor({state:'attached'});
    assert.deepEqual(await actions('swipe-main','right'),['unsnooze','nuke']);
    await activate('swipe-main',-1,'unsnooze');
    assert.equal(await page.evaluate(()=>habitIsSnoozed(load()[0])),false,'Show clears snooze immediately');
    await page.evaluate(()=>{setMinimalMode(false);startHabitTimer(1);setMinimalMode(true);});
    await page.evaluate(()=>waitForHomeAgendaRender());
    assert.deepEqual(await actions('swipe-sample','left'),['timer','activity'],'Stop takes precedence over Keep');
    await openTrayDirect('swipe-sample',1);
    assert.equal(await row('swipe-sample').locator('[data-action="timer"]').innerText(),'stop');
    await activate('swipe-sample',1,'timer');
    assert.equal(await page.evaluate(()=>Boolean(habitTimer)),false,'Stop works after changing mode');
    await page.locator('#value-log-cancel').click();
    await page.evaluate(()=>{setMinimalMode(false);
      window.TingsNative={isNative:true};reconcileNativeReminders=async()=>{};
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify({version:3,enabled:true,
        items:{'item:swipe-main':{start:'notification',end:'alarm',dates:{'2026-10-13':{travelStart:'alarm'}}}}}));render();});
    await page.evaluate(()=>waitForHomeAgendaRender());
    assert.deepEqual(await actions('swipe-main','right'),['snooze','pin','reminders-off','nuke']);
    const remindersBefore = await page.evaluate(()=>localStorage.getItem(NATIVE_REMINDERS_KEY));
    const reminderMark = row('swipe-main').locator('.reminder-pill');
    assert.equal(await reminderMark.evaluate(el=>el.tagName),'SPAN','reminder mark is status, not a button');
    assert.equal(await reminderMark.getAttribute('data-action'),null);
    await reminderMark.tap();
    assert.equal(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open')),true,'reminder mark uses normal card tap');
    assert.equal(await page.evaluate(()=>localStorage.getItem(NATIVE_REMINDERS_KEY)),remindersBefore,'tapping alarm mark preserves all reminder choices');
    await page.evaluate(()=>closeSheet('detail-sheet'));
    await page.evaluate(()=>{const p=nativeReminderPreferences();p.items['item:swipe-main']={start:'notification'};
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(p));render();});
    await row('swipe-main').locator('.reminder-pill').tap();
    assert.equal(await page.evaluate(()=>nativeReminderAnyOn('item:swipe-main')),true,'tapping notification mark preserves reminders');
    await page.evaluate(saved=>{closeSheet('detail-sheet');localStorage.setItem(NATIVE_REMINDERS_KEY,saved);render();},remindersBefore);
    await activate('swipe-main',-1,'reminders-off');
    assert.equal(await page.evaluate(()=>nativeReminderAnyOn('item:swipe-main')),false);
    assert.deepEqual(await page.evaluate(()=>load()[0].logs),logsBefore,'Quiet does not complete item');
    assert.equal(await row('swipe-main').locator('[data-action="reminders-off"]').count(),0);
    assert.deepEqual(await actions('swipe-main','right'),['snooze','pin','reminders-on','nuke']);
    await page.evaluate(()=>{window.TingsNative={isNative:true,
      notifications:{permissions:async()=>({display:'granted'}),requestPermissions:async()=>({display:'granted'}),
        exactAlarmPermission:async()=>({exact_alarm:'granted'}),requestExactAlarmPermission:async()=>({exact_alarm:'granted'})}};
      reconcileNativeReminders=async()=>{};});
    await activate('swipe-main',-1,'reminders-on');
    assert.equal(await page.locator('#reminder-quick-sheet').evaluate(el=>el.classList.contains('open')),true,'Remind opens the quick reminder sheet');
    await page.locator('#reminder-quick-body .native-reminder-list .native-reminder-row').first()
      .locator('.seg-opt[data-value="alarm"]').click();
    await page.waitForFunction(()=>nativeReminderAnyOn('item:swipe-main'));
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().items['item:swipe-main'].start),'alarm','quick sheet stages an alarm');
    assert.equal(await page.evaluate(()=>nativeReminderPreferences().enabled),true,'Remind enables phone reminders');
    await page.waitForFunction(()=>document.querySelectorAll('#list .swipe-row[data-hid="swipe-main"] [data-action="reminders-off"]').length > 0,null,{timeout:3000});
    await page.evaluate(()=>closeSheet('reminder-quick-sheet'));
    await page.evaluate(()=>{window.TingsNative.notifications.permissions=async()=>({display:'denied'});
      window.TingsNative.notifications.requestPermissions=async()=>({display:'denied'});});
    await activate('swipe-main',-1,'reminders-off');
    const afterQuiet = await page.evaluate(()=>localStorage.getItem(NATIVE_REMINDERS_KEY));
    await activate('swipe-main',-1,'reminders-on');
    await page.locator('#reminder-quick-body .native-reminder-list .native-reminder-row').first()
      .locator('.seg-opt[data-value="notification"]').click();
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(()=>localStorage.getItem(NATIVE_REMINDERS_KEY)),afterQuiet,'denied permission leaves choices untouched');
    await page.evaluate(()=>closeSheet('reminder-quick-sheet'));

    // Real CDP gesture for More overflow & narrow strip panning
    await swipe('swipe-sample',1);
    assert.equal(await row('swipe-sample').locator('.swipe-actions-left [data-action="keep"]').isHidden(),true,'overflow actions stay concealed');
    assert.equal(await row('swipe-sample').locator('.swipe-actions-left [data-action="timer"]').isHidden(),false);
    const shiftBefore = await row('swipe-sample').evaluate(r=>r.querySelector('.ting-card').style.transform);
    const moreBefore = await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').boundingBox();
    await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').click();
    assert.equal(await row('swipe-sample').getAttribute('data-swipe-open'),'1','More keeps tray open');
    assert.equal(await row('swipe-sample').evaluate(r=>r.querySelector('.ting-card').style.transform),shiftBefore,'More does not shove card');
    assert.equal(await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').getAttribute('aria-label'),'back');
    assert.deepEqual(await visibleActions('swipe-sample','left'),['open-link','keep','swipe-more']);
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const moreAfter = await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').boundingBox();
    const revealed = await row('swipe-sample').locator('.swipe-actions-left [data-action="open-link"]').boundingBox();
    const kept = await row('swipe-sample').locator('.swipe-actions-left [data-action="keep"]').boundingBox();
    assert(Math.abs(moreBefore.x-moreAfter.x)<2 && Math.abs(moreBefore.y-moreAfter.y)<2,'Back stays in More slot');
    assert.equal(await row('swipe-sample').locator('.swipe-actions-left [data-action="open-link"]').innerText(),'call');
    assert(revealed.width===68 && kept.width===68,'overflow actions keep tap width');
    assert(revealed.x<kept.x && kept.x+kept.width<=moreAfter.x+1,'other two sit in outer slots');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/swipe-more.png'});
    }
    await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').click();
    assert.deepEqual(await visibleActions('swipe-sample','left'),['timer','plan','activity','swipe-more'],'Back returns to first actions');
    assert.equal(await row('swipe-sample').locator('.swipe-actions-left [data-action="swipe-more"]').getAttribute('aria-label'),'more');
    await page.evaluate(()=>closeAllSwipes());

    await page.setViewportSize({width:280,height:844});
    await swipe('swipe-sample',1);
    const strip = row('swipe-sample').locator('.swipe-actions-left .swipe-action-strip');
    const geometry = await row('swipe-sample').evaluate(r=>({width:r.clientWidth,
      translation:parseFloat(r.querySelector('.ting-card').style.transform.match(/[-\d.]+/)[0]),
      buttons:[...r.querySelectorAll('.swipe-actions-left button')].filter(b=>!b.closest('[hidden]')).map(b=>b.getBoundingClientRect().width)}));
    assert(geometry.translation<=geometry.width-24,'card retains visible edge');
    assert.equal(geometry.buttons.length,4,'narrow cards still cap tray at four');
    assert(geometry.buttons.every(width=>width===68),'buttons retain tap width');
    const box = await strip.boundingBox();
    await drag(box.x+box.width-20,box.y+box.height/2,-140);
    assert(await strip.evaluate(el=>el.scrollLeft>0),'native horizontal drag scrolls strip');
    assert.equal(await row('swipe-sample').getAttribute('data-swipe-open'),'1','strip pan keeps panel open');
    assert.equal(await page.evaluate(()=>load()[1].sample),true,'scrolling does not Keep sample');
    await page.waitForFunction(()=>!isScrollGuarded(document.querySelector('#list .swipe-row[data-hid="swipe-sample"] [data-action="swipe-more"]')),null,{timeout:2000});
    await row('swipe-sample').locator('[data-action="swipe-more"]').click();
    assert.deepEqual(await visibleActions('swipe-sample','left'),['open-link','keep','swipe-more']);
    await row('swipe-sample').locator('[data-action="keep"]').click();
    assert.equal(await page.evaluate(()=>load()[1].sample),false,'last action remains reachable');
    await page.evaluate(()=>waitForHomeAgendaRender());
    assert.equal(await row('swipe-sample').locator('.swipe-action[data-action="keep"]').count(),0,'Keep disappears after buffered update');
    await page.evaluate(()=>{const p=nativeReminderPreferences();p.items['item:swipe-main']={start:'notification'};
      localStorage.setItem(NATIVE_REMINDERS_KEY,JSON.stringify(p));render();});
    await swipe('swipe-main',-1);
    const rightStrip = row('swipe-main').locator('.swipe-actions-right .swipe-action-strip');
    const snooze = await row('swipe-main').locator('.swipe-action[data-action="snooze"]').boundingBox();
    const panel = await rightStrip.boundingBox();
    assert(Math.abs(snooze.x+snooze.width-(panel.x+panel.width))<1,'Snooze starts at outer edge');
    await drag(panel.x+20,panel.y+panel.height/2,140);
    assert(await rightStrip.evaluate(el=>el.scrollLeft<0),'right panel scrolls toward Remove');
    assert.equal(await row('swipe-main').getAttribute('data-swipe-open'),'-1');
    const remove = await row('swipe-main').locator('.swipe-action[data-action="nuke"]').boundingBox();
    assert(remove.x>=panel.x-1 && remove.x+remove.width<=panel.x+panel.width+1,'Remove is fully reachable');
    if(process.env.SAVE_UI_SCREENSHOTS === '1'){
      await page.screenshot({path:'test-results/swipe-shortcuts.png'});
    }
    await page.waitForFunction(()=>!isScrollGuarded(document.querySelector('#list .swipe-row[data-hid="swipe-main"] .swipe-action[data-action="nuke"]')),null,{timeout:2000});
    await row('swipe-main').locator('.swipe-action[data-action="nuke"]').click();
    assert.equal(await page.evaluate(()=>load().some(h=>h.hid==='swipe-main')),false,'Remove works after scrolling');
    await page.locator('#action-undo').click();
    assert.equal(await page.evaluate(()=>load().some(h=>h.hid==='swipe-main')),true,'Remove retains undo');
    await page.evaluate(()=>closeAllSwipes());
    await row('swipe-main').locator('.ting-name').tap();
    assert.equal(await page.locator('#detail-sheet').evaluate(el=>el.classList.contains('open')),true,'card tap still opens detail');

    await page.evaluate(()=>{closeSheet('detail-sheet');patchLocalAssistant({localAssistant:true,localAssistantProvider:'needle'});render();});
    assert.equal(await page.locator('#list [data-action="assistant"]').count(),0,'AI editing stays in Summary, outside swipe tray');
    await page.evaluate(()=>{setMinimalMode(true);render();});
    assert.equal(await page.locator('#list [data-action="assistant"]').count(),0,'minimal swipe has no AI shortcut either');
    // openTrayDirect bypasses hit testing. Let the display-mode render finish
    // before opening its tray, just as a real swipe on an inert list must.
    await page.evaluate(()=>waitForHomeAgendaRender());
    const beforeLog = await page.evaluate(()=>load()[0].logs.length);
    await activate('swipe-main',1,'plan');
    await page.locator('#day-entry-date').fill('2026-10-10');
    await page.locator('#day-entry-date').dispatchEvent('change');
    assert.equal(await page.locator('#day-logs-plan').count(),0,'past days cannot create plans');
    await page.locator('#day-logs-log').click();
    await page.locator('#day-logs-back-list').click();
    assert.equal(await page.locator('#day-entry-date').inputValue(),'2026-10-10','Back keeps chooser and selected day');
    await page.locator('#day-logs-log').click();
    await page.locator('#day-log-entry-time').fill('09:15');
    await page.locator('#day-log-entry-save').click();
    assert.equal(await page.evaluate(()=>load()[0].logs.length),beforeLog+1,'past log saved once');
    assert.equal(await page.locator('#day-entry-date').inputValue(),'2026-10-10','saving returns to chooser');
    assert.equal(await page.evaluate(()=>load()[0].logs.map(logTime).some(ts=>new Date(ts).toISOString()==='2026-10-10T13:15:00.000Z')),true,'past log uses selected day and time');
    await page.locator('#action-undo').click();
    assert.equal(await page.evaluate(()=>load()[0].logs.length),beforeLog,'past entry supports undo');
    await page.locator('#day-logs-close').click();
    assert.deepEqual(errors,[]);
    console.log('PASS swipe layouts, More overflow, planning/undo, past logs, primary links, Stop, Quiet and native strip scrolling');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
