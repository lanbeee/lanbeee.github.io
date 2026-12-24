const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
  const browser = await chromium.launch();
  try{
    const page = await browser.newPage({viewport:{width:320,height:740},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.clock.setFixedTime(new Date('2026-10-11T12:00:00Z'));
    await page.addInitScript(()=>{
      if(localStorage.tings_v2)return;
      localStorage.tings_coach_install_v2 = localStorage.tings_coach_essentials_v2 = 'done';
      localStorage.tings_app_settings_v2 = JSON.stringify({preset:'todayFirst',agendaOptimizer:false});
      localStorage.tings_v2 = JSON.stringify(Array.from({length:7},(_,i)=>({
        name:'Walk '+i,hid:'walk-'+i,emoji:'🌳',type:'keepup',target:1,logs:[],
        createdAt:Date.now()-86400000,durationMinutes:15
      })));
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/');
    await page.waitForSelector('#list .home-log-hint');
    assert.equal(await page.locator('.home-log-hint').count(),1);
    const outcome = await page.evaluate(()=>{
      const hint = document.querySelector('.home-log-hint');
      const card = hint.closest('.ting-card');
      const button = card.querySelector('[data-pulse]');
      const height = card.offsetHeight;
      const before = getComputedStyle(button,'::after').display;
      button.click();
      button.click();
      return [before,card.classList.contains('is-batch-logged'),card.offsetHeight === height,
        getComputedStyle(card.querySelector('.ting-name')).textDecorationLine,
        getComputedStyle(hint).visibility,homeLogHintProgress().count];
    });
    assert.deepEqual(outcome,['none',true,true,'line-through','hidden',1]);
    await page.reload();
    await page.waitForSelector('#list .home-log-hint');
    const checks = await page.evaluate(()=>{
      const now = Date.now(),week = 7*86400000;
      const expired = (count,age)=>homeLogHintFinished({count,started:now-age},now);
      const row = {kind:'fill',start:now,end:now+900000,dropAt:now+480000};
      const pill = mode=>agendaCardPill(row,load()[0],now,mode);
      return [expired(1,week*2),expired(2,week),expired(4,week-1),expired(5,0),
        pill('time').includes('Drops in 8m'),pill('icon').includes('ti-clock-exclamation'),
        !pill('icon').includes('Drops in'),pill('hide')];
    });
    assert.deepEqual(checks,[false,true,false,true,true,true,true,'']);
    await page.evaluate(()=>{
      localStorage.setItem(HOME_LOG_HINT_KEY,JSON.stringify({count:4,started:Date.now()}));
      document.querySelector('.home-log-hint').closest('.ting-card').querySelector('[data-pulse]').click();
    });
    await page.reload();
    await page.waitForSelector('#list .ting-card');
    assert.equal(await page.locator('.home-log-hint').count(),0);
    await page.evaluate(()=>{
      updateSortSetting({cardDetailLevel:'custom',minimalMode:false,showRepetitionOnCards:true,showStatusOnCards:true,
        showDurationOnCards:true,showFlexibilityOnCards:true});
    });
    const toggle = page.locator('#list .meta-toggle').first();
    await toggle.waitFor({timeout:5000});
    const meta = toggle.locator('..');
    assert.equal(await meta.locator('.meta-extra:visible').count(),0);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.ok(await meta.locator('.meta-extra:visible').count() >= 2);
    assert.ok(await meta.evaluate(el=>el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight));
    assert.equal(await page.locator('#detail-sheet.open').count(),0);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    // Ergonomic forgiving hit-zone: tapping slightly outside the visual chip
    // still expands details instead of opening the detail sheet.
    const box = await toggle.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y - 6);
    assert.equal(await toggle.getAttribute('aria-expanded'),'true');
    assert.equal(await page.locator('#detail-sheet.open').count(),0);
    await toggle.tap();
    assert.equal(await toggle.getAttribute('aria-expanded'),'false');
    await page.evaluate(()=>{
      const now = Date.now();
      localStorage.setItem(HOME_LOG_HINT_KEY,JSON.stringify({count:0,started:now}));
      save([
        {hid:'late',name:'Late task',type:'task',emoji:'💼',logs:[],hardDue:true,
         dueDate:now-51*86400000,createdAt:now-60*86400000,durationMinutes:15},
        {hid:'calm',name:'Calm walk',type:'keepup',target:1,emoji:'🚶',logs:[],
         createdAt:now-86400000,durationMinutes:15}
      ]);
      updateSortSetting({cardDetailLevel:'simple',showCueOnCards:true});
    });
    const late = page.locator('#list .ting-card').filter({hasText:'Late task'}).first();
    await late.waitFor({timeout:5000});
    assert.match(await late.locator('.ting-cue').innerText(),/51d past deadline/);
    assert.equal(await late.locator('.ting-cue .ti-flag').count(),1);
    assert.equal(await late.locator('.ting-meta .due').count(),0);
    // Onboarding hint skips urgent overdue tasks and lands on the calm card.
    assert.equal(await late.locator('.home-log-hint').count(),0);
    const calm = page.locator('#list .ting-card').filter({hasText:'Calm walk'}).first();
    assert.equal(await calm.locator('.home-log-hint').count(),1);
    assert.deepEqual(errors,[]);
    console.log('PASS Home log hint, tap feedback, expiration and drop warnings');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
