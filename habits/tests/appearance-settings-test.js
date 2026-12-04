// Appearance settings: manual light/dark/system theme pinning native controls,
// color-scheme meta & tokens, reload persistence, and all 6 color palettes.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

async function checkHeaderBrand(browser){
  const page = await browser.newPage({viewport:{width:390,height:844},timezoneId:'America/New_York',colorScheme:'light'});
  const errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-10-06T12:00:00-04:00'));
  await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'networkidle'});
  await page.waitForFunction(()=>typeof syncHeaderBrand === 'function');
  async function expectVariant(variant){
    const src = `./icons/tings-app-icon${variant === 'day' ? '' : '-' + variant}.svg`;
    await page.waitForFunction(src=>[...document.querySelectorAll('[data-header-brand]')].every(img=>img.getAttribute('src') === src && img.complete && img.naturalWidth > 0),src);
    assert.equal(await page.locator('[data-header-brand]').count(),2);
  }
  await page.evaluate(()=>updateSortSetting({themeMode:'light',homeCityLat:null,homeCityLng:null,locations:[]}));
  await expectVariant('day');
  await page.evaluate(()=>updateSortSetting({themeMode:'dark'}));
  await expectVariant('night');
  await page.emulateMedia({colorScheme:'light'});
  await expectVariant('night'); // Explicit theme wins over system.
  await page.evaluate(()=>updateSortSetting({themeMode:'system'}));
  await expectVariant('day');
  await page.emulateMedia({colorScheme:'dark'});
  await expectVariant('night'); // Change event must update without a render.
  for(const themeMode of ['light','dark']){
    await page.evaluate(themeMode=>updateSortSetting({themeMode}),themeMode);
    await page.clock.setFixedTime(new Date('2026-10-06T05:15:00-04:00'));
    await page.evaluate(()=>refreshHomeAgendaWhileOpen());
    await expectVariant('twilight');
    await page.clock.setFixedTime(new Date('2026-10-06T06:45:01-04:00'));
    await page.evaluate(()=>window.dispatchEvent(new PageTransitionEvent('pageshow',{persisted:true})));
    await expectVariant(themeMode === 'dark' ? 'night' : 'day');
    await page.clock.setFixedTime(new Date('2026-10-06T18:00:00-04:00'));
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    await expectVariant('twilight');
  }
  // Real solar calculator: sunrise isn't the fallback 6 AM, and changing
  // the saved home/first place must move the header's twilight window.
  await page.clock.setFixedTime(new Date('2026-10-06T12:00:00-04:00'));
  const rise = await page.evaluate(()=>{
    updateSortSetting({themeMode:'light',homeCityLat:40.7,homeCityLng:-74});
    const times = prayerTimesFor({latitude:40.7,longitude:-74},new Date(),prayerParams(sortSettings));
    return Number.isFinite(times?.sunrise?.getTime()) ? times.sunrise.getTime() : null;
  });
  assert.ok(rise,'Real solar calculation available');
  await page.clock.setFixedTime(new Date(rise));
  await page.evaluate(()=>syncHeaderBrand());
  await expectVariant('twilight');
  await page.clock.setFixedTime(new Date(rise + 46 * 60000));
  await page.evaluate(()=>syncHeaderBrand());
  await expectVariant('day');
  await page.clock.setFixedTime(new Date(rise));
  await page.evaluate(()=>updateSortSetting({homeCityLat:null,homeCityLng:null,locations:[{id:'home',name:'Home',lat:40.7,lng:-74}]}));
  await expectVariant('twilight');
  const fallback = await page.evaluate(()=>{
    const original = prayerTimesFor;
    try{
      prayerTimesFor = ()=>({sunrise:new Date(NaN),maghrib:new Date(NaN)});
      return headerBrandVariant(new Date(2026,9,6,18).getTime(),sortSettings);
    }finally{prayerTimesFor = original;}
  });
  assert.equal(fallback,'twilight');
  for(const width of [390,1440]){
    await page.setViewportSize({width,height:844});
    await page.locator(width === 390 ? '#open-about img' : '#bar-open-about img').waitFor({state:'visible'});
    await expectVariant('twilight');
    const visible = await page.locator(width === 390 ? '#open-about img' : '#bar-open-about img').boundingBox();
    assert.ok(visible && visible.width >= 24 && visible.height >= 24);
  }
  assert.deepEqual(errors,[]);
  await page.close();
}

async function themeSnapshot(page){
  return page.evaluate(()=>{
    const root = document.documentElement;
    const cs = getComputedStyle(root);
    const date = document.createElement('input');
    date.type = 'date';
    date.value = '2026-08-25';
    document.body.appendChild(date);
    const select = document.createElement('select');
    select.appendChild(document.createElement('option'));
    document.body.appendChild(select);
    const dateCs = getComputedStyle(date);
    const selectCs = getComputedStyle(select);
    const meta = document.querySelector('meta[name="color-scheme"]');
    const out = {
      dataTheme:root.getAttribute('data-theme') || '',
      rootColorScheme:(cs.colorScheme || '').trim(),
      inlineColorScheme:(root.style.colorScheme || '').trim(),
      metaColorScheme:(meta && meta.content || '').trim(),
      dateColorScheme:(dateCs.colorScheme || '').trim(),
      selectColorScheme:(selectCs.colorScheme || '').trim(),
      fieldBg:cs.getPropertyValue('--field-bg').trim().toLowerCase(),
      bg:cs.getPropertyValue('--bg').trim().toLowerCase(),
      text:cs.getPropertyValue('--text').trim().toLowerCase()
    };
    date.remove();
    select.remove();
    return out;
  });
}

function isDarkTokens(snap){
  return snap.bg === '#242424' && snap.fieldBg === '#323232' && snap.text === '#ededed';
}
function isLightTokens(snap){
  return snap.bg === '#fdfcf9' && snap.fieldBg === '#e9e8e2' && snap.text === '#292a27';
}
function pinsDark(snap){
  return snap.dataTheme === 'dark' && snap.rootColorScheme === 'dark' && snap.dateColorScheme === 'dark' && snap.selectColorScheme === 'dark' && snap.metaColorScheme === 'dark';
}
function pinsLight(snap){
  return snap.dataTheme === 'light' && snap.rootColorScheme === 'light' && snap.dateColorScheme === 'light' && snap.selectColorScheme === 'light' && snap.metaColorScheme === 'light';
}

async function pickTheme(page, value){
  await page.evaluate(()=>{ if(typeof openSheet === 'function')openSheet('settings-sheet'); });
  await page.waitForSelector('#settings-sheet.open');
  const head = page.locator('#settings-appearance-head');
  await head.scrollIntoViewIfNeeded();
  if(await head.getAttribute('aria-expanded') !== 'true')await head.click();
  await page.waitForSelector('#settings-appearance-body:not([hidden])');
  await page.locator(`#theme-mode-seg [data-seg-value="${value}"]`).click();
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const context = await browser.newContext({
      viewport:{width:390,height:844},
      isMobile:true,
      hasTouch:true,
      colorScheme:'light',
      serviceWorkers:'block',
      reducedMotion:'reduce'
    });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(String(e)));

    await page.addInitScript(()=>{
      if(sessionStorage.getItem('skip-theme-seed') === '1')return;
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_v2',JSON.stringify([]));
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        preset:'todayFirst',agendaOptimizer:false,showWeekOnHome:false,
        topics:[],locations:[],travel:{},defaultTravelMode:'driving',blockedTimes:[],
        colorPalette:'neutral',themeMode:'system'
      }));
    });

    await page.goto(baseUrl,{waitUntil:'load'});
    await page.waitForFunction(()=>document.documentElement.dataset.palette);

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Manual light/dark/system theme pinning native controls & reload
    // ════════════════════════════════════════════════════════════════════════
    await pickTheme(page,'dark');
    const darkOnLight = await themeSnapshot(page);
    assert.ok(pinsDark(darkOnLight),'forced dark sets data-theme, color-scheme, and meta to dark');
    assert.ok(isDarkTokens(darkOnLight),'forced dark uses dark tokens including --field-bg');
    assert.equal(darkOnLight.inlineColorScheme,'dark');

    await pickTheme(page,'light');
    const lightOnLight = await themeSnapshot(page);
    assert.ok(pinsLight(lightOnLight),'forced light sets data-theme, color-scheme, and meta to light');
    assert.ok(isLightTokens(lightOnLight),'forced light keeps light tokens');

    await page.emulateMedia({colorScheme:'dark'});
    const lightOnDark = await themeSnapshot(page);
    assert.ok(pinsLight(lightOnDark) && isLightTokens(lightOnDark),'forced light survives OS dark');

    await pickTheme(page,'dark');
    const darkOnDark = await themeSnapshot(page);
    assert.ok(pinsDark(darkOnDark) && isDarkTokens(darkOnDark),'forced dark on OS dark stays dark');

    await pickTheme(page,'system');
    const systemOnDark = await themeSnapshot(page);
    assert.equal(systemOnDark.dataTheme,'','system mode clears data-theme');
    assert.equal(systemOnDark.metaColorScheme,'light dark');
    assert.ok(isDarkTokens(systemOnDark),'system mode on OS dark uses dark tokens');

    await page.emulateMedia({colorScheme:'light'});
    const systemOnLight = await themeSnapshot(page);
    assert.equal(systemOnLight.dataTheme,'');
    assert.ok(isLightTokens(systemOnLight),'system mode on OS light uses light tokens');

    await page.evaluate(()=>{
      sessionStorage.setItem('skip-theme-seed','1');
      updateSortSetting({themeMode:'dark'});
      applyAppearanceSettings();
    });
    await page.reload({waitUntil:'load'});
    await page.emulateMedia({colorScheme:'light'});
    const persisted = await themeSnapshot(page);
    assert.ok(pinsDark(persisted) && isDarkTokens(persisted),'saved dark theme reapplies after reload on OS light');

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Six color palettes, keyboard selection, persistence, narrow 320px, fallback
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(()=>{
      updateSortSetting({colorPalette:'default',themeMode:'light'});
      applyAppearanceSettings();
    });
    assert.equal(await page.getAttribute('html','data-palette'),'default');
    await page.locator('#open-about').click();
    await page.waitForSelector('#settings-sheet.open');
    await page.locator('#settings-appearance-head').click();
    const colors = new Set();
    for(const palette of ['default','neutral','sage','sky','lavender','sand']){
      const button = page.locator(`[data-palette-value="${palette}"]`);
      await button.click();
      assert.equal(await button.getAttribute('aria-pressed'),'true');
      assert.equal(await page.locator('.palette-option[aria-pressed="true"]').count(),1);
      const themeColors = [];
      for(const theme of ['light','dark']){
        await page.locator(`#theme-mode-seg [data-seg-value="${theme}"]`).click();
        const values = await page.evaluate(()=>{
          const css = getComputedStyle(document.documentElement);
          return {palette:document.documentElement.dataset.palette,bg:css.getPropertyValue('--bg').trim(),text:css.getPropertyValue('--text').trim(),accent:css.getPropertyValue('--teal-bg').trim()};
        });
        assert.equal(values.palette,palette);
        assert.notEqual(values.bg,values.text);
        themeColors.push(values.bg+values.accent);
      }
      assert.notEqual(themeColors[0],themeColors[1],'light and dark both apply');
      colors.add(themeColors.join(','));
    }
    assert.equal(colors.size,6,'all six palettes have distinct surface/accent combinations');

    await page.locator('[data-palette-value="sky"]').focus();
    await page.keyboard.press('Enter');
    await page.reload({waitUntil:'load'});
    await page.waitForFunction(()=>document.documentElement.dataset.palette === 'sky');
    assert.equal(await page.evaluate(()=>loadSortSettings().colorPalette),'sky','keyboard selection persists');

    await page.evaluate(()=>updateSortSetting({themeMode:'system',fontScale:'large'}));
    await page.emulateMedia({colorScheme:'light'});
    const lightBg = await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--bg'));
    await page.emulateMedia({colorScheme:'dark'});
    const darkBg = await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--bg'));
    assert.notEqual(lightBg,darkBg,'palette follows system theme');

    await page.setViewportSize({width:320,height:844});
    await page.evaluate(()=>{openSheet('settings-sheet');document.getElementById('settings-appearance-head').click();});
    await page.locator('#color-palette-picker').scrollIntoViewIfNeeded();
    assert.equal(await page.locator('#color-palette-picker').evaluate(el=>el.scrollWidth>el.clientWidth),false,'swatches fit at 320px with large text');
    await page.evaluate(()=>updateSortSetting({colorPalette:'unknown'}));
    assert.equal(await page.getAttribute('html','data-palette'),'default','invalid palette falls back safely');

    assert.deepEqual(errors,[],`no page errors (${errors.join(' | ')})`);
    await checkHeaderBrand(browser);
    console.log('PASS appearance settings: theme pinning/persistence and six palettes');
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
