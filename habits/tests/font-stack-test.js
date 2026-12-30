const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async()=>{
  const browser = await chromium.launch();
  try{
    const page = await browser.newPage({viewport:{width:390,height:780},isMobile:true,hasTouch:true,serviceWorkers:'block'});
    const fontRequests = [], failedFonts = [];
    page.on('request',r=>{ if(r.url().endsWith('.woff2'))fontRequests.push(r.url()); });
    page.on('requestfailed',r=>{ if(r.url().endsWith('.woff2'))failedFonts.push(r.url()); });
    await page.clock.setFixedTime(new Date('2026-10-11T12:00:00Z'));
    await page.addInitScript(()=>{
      if(localStorage.tings_v2)return;
      localStorage.tings_coach_install_v2 = localStorage.tings_coach_essentials_v2 = 'done';
      localStorage.tings_app_settings_v2 = JSON.stringify({preset:'todayFirst',agendaOptimizer:false});
      localStorage.tings_v2 = JSON.stringify([{name:'Stretch',hid:'stretch',emoji:'🧘',type:'keepup',target:1,logs:[],
        createdAt:Date.now()-86400000,durationMinutes:10}]);
    });
    const base = process.env.HABITS_URL || 'http://127.0.0.1:4181/';
    await page.goto(base);
    await page.waitForSelector('#list .ting-card');
    const home = await page.evaluate(async()=>{
      await document.fonts.load('16px "Google Sans Flex"','A');
      await document.fonts.load('16px "Google Sans Flex"','šĐạ');
      const css = [...document.styleSheets].some(s=>(s.href||'').endsWith('/css/fonts.css'));
      return [css,getComputedStyle(document.body).fontFamily,
        document.fonts.check('16px "Google Sans Flex"','A'),
        document.fonts.check('16px "Google Sans Flex"','šĐạ'),
        getComputedStyle(document.querySelector('.ting-name')).fontFamily];
    });
    assert.ok(home[0],'css/fonts.css is linked');
    assert.match(home[1],/^\s*"?Google Sans Flex"?,/,'body stack leads with Google Sans Flex: '+home[1]);
    assert.ok(home[2],'latin face loaded');
    assert.ok(home[3],'latin-ext face loaded');
    assert.match(home[4],/Google Sans Flex/,'card text inherits the stack');
    await page.goto(base+'agenda-display.html');
    await page.waitForSelector('#agenda-enroll');
    const share = await page.evaluate(async()=>{
      await document.fonts.load('16px "Google Sans Flex"','A');
      return [getComputedStyle(document.body).fontFamily,
        document.fonts.check('16px "Google Sans Flex"','A')];
    });
    assert.match(share[0],/^\s*"?Google Sans Flex"?,/,'agenda-display stack leads with Google Sans Flex: '+share[0]);
    assert.ok(share[1],'agenda-display face loaded');
    assert.equal(failedFonts.length,0,'no failed font requests: '+failedFonts.join(', '));
    assert.ok(fontRequests.every(u=>u.startsWith(base)),'all fonts served from app origin');
    assert.ok(fontRequests.every(u=>!u.includes('fonts.gstatic')),'no CDN font requests');
    console.log('FONT STACK TEST PASSED');
  }finally{
    await browser.close();
  }
})().catch(e=>{console.error(e.message);process.exit(1);});
