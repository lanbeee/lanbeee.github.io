// Real taps/keystrokes: clear immediately, retain untouched values and
// keep compact/log fields legible in both themes and narrow/wide layouts.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');
const {baseHabit} = require('./helpers/planner-test-helpers');

(async()=>{
  const browser = await chromium.launch();
  try{
    const context = await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block',reducedMotion:'reduce'});
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({agendaOptimizer:false,showWeekOnHome:false,fontScale:'large'}));
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'load'});
    await page.waitForFunction(()=>typeof openValueLogSheet === 'function');

    let checked = 0;
    const tap = async selector=>page.locator(selector).tap();
    const type = async text=>page.keyboard.type(text);
    const legible = async (selector,width)=>{
      const field = page.locator(selector).last();
      await field.scrollIntoViewIfNeeded();
      const measurements = await field.evaluate(e=>{
        const s = getComputedStyle(e);
        const box = e.getBoundingClientRect();
        const contentHeight = e.clientHeight-parseFloat(s.paddingTop)-parseFloat(s.paddingBottom);
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');ctx.font = `${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
        const textWidth = ctx.measureText(e.value || '100').width;
        return {font:parseFloat(s.fontSize),line:parseFloat(s.lineHeight) || parseFloat(s.fontSize)*1.2,contentHeight,
          contentWidth:e.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight),textWidth,
          left:box.left,right:box.right,foreground:s.color,background:s.backgroundColor};
      });
      assert.ok(measurements.font>=16,`${selector} @${width}: readable font`);
      assert.ok(measurements.contentHeight>=measurements.line,`${selector} @${width}: line fits height ${JSON.stringify(measurements)}`);
      assert.ok(measurements.contentWidth>=measurements.textWidth,`${selector} @${width}: digits fit width ${JSON.stringify(measurements)}`);
      assert.ok(measurements.left>=0 && measurements.right<=width,`${selector} @${width}: inside viewport`);
      assert.notEqual(measurements.foreground,measurements.background);
      checked++;
    };

    // ── PART 1: Full real tap+type+blur edit suite once at 390px ──
    await page.evaluate(()=>{applyAddDefaults();openSheet('add-sheet');});
    await tap('#ting-times');
    assert.equal(await page.locator('#ting-times').inputValue(),'','tap immediately clears the number');
    assert.equal(await page.locator('#ting-times').evaluate(e=>e.selectionStart===e.selectionEnd),true,'no text selection');
    await type('3');
    await tap('#ting-times');
    assert.equal(await page.locator('#ting-times').inputValue(),'','tapping an already focused number clears it too');
    await page.locator('#ting-times').blur();
    assert.equal(await page.locator('#ting-times').inputValue(),'3','leaving a retapped field restores its last number');
    await tap('#ting-times');await type('6');
    assert.equal(await page.locator('#ting-times').inputValue(),'6','refocus replaces edited number');
    await page.keyboard.press('Backspace');
    assert.equal(await page.locator('#ting-times').inputValue(),'','backspace can clear without forcing 1');
    await type('2');
    await tap('#ting-days');await type('14');
    assert.equal(await page.locator('#ting-days').inputValue(),'14','multi-digit typing appends after first replacement');
    await tap('#ting-duration');await type('60');
    assert.equal(await page.locator('#ting-duration').inputValue(),'60','number inputs replace too');
    await page.locator('#ting-duration').blur();await tap('#ting-duration');
    assert.equal(await page.locator('#ting-duration').inputValue(),'','native number input clears immediately too');
    await page.locator('#ting-duration').blur();
    assert.equal(await page.locator('#ting-duration').inputValue(),'60','untouched focus retains number');
    for(const theme of ['light','dark']){
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      for(const id of ['ting-times','ting-days','ting-duration'])await legible('#'+id,390);
    }
    await page.locator('#do-cancel').click();

    await page.evaluate(h=>{save([h]);openDetail(0);scrollDetailToNav('schedule','auto');},baseHabit({hid:'number-exercise',name:'Exercise',trackValue:true,target:7/3,durationMinutes:45,autoMarkMinutes:12,timerAutoStopMinutes:20}));
    await tap('#detail-times');await page.locator('#detail-times').blur();
    assert.equal(await page.locator('#detail-times').inputValue(),'3','viewing existing frequency keeps it');
    await tap('#detail-days');await page.locator('#detail-days').blur();
    assert.equal(await page.locator('#detail-days').inputValue(),'7','viewing period keeps it');
    await page.evaluate(()=>{$('detail-availability-disclosure').open=true;scrollDetailToNav('availability','auto');});
    const endpoint = page.locator('#detail-allowed-time-row .time-endpoint').first();
    await endpoint.locator('[data-time-mode="relative"]').click();
    await endpoint.locator('.time-offset').fill('30');
    await endpoint.locator('.time-offset').blur();
    await endpoint.locator('.time-offset').tap();await type('6');
    assert.equal(await endpoint.locator('.time-offset').inputValue(),'6','dynamic number input replaces offset');
    await legible('#detail-allowed-time-row .time-endpoint:first-child .time-offset',390);
    await page.evaluate(()=>{$('detail-duration').closest('details').open=true;scrollDetailToNav('effort','auto');});
    await tap('#detail-duration');await page.locator('#detail-duration').blur();
    assert.equal(await page.locator('#detail-duration').inputValue(),'45','detail focus does not reset duration');
    await tap('#detail-duration');await type('90');
    assert.equal(await page.locator('#detail-duration').inputValue(),'90');
    await legible('#detail-duration',390);
    await page.evaluate(()=>{$('detail-logging-disclosure').open=true;scrollDetailToNav('tracking','auto');});
    await tap('#detail-auto-mark');
    assert.equal(await page.locator('#detail-auto-mark').inputValue(),'','optional number clears immediately');
    await page.locator('#detail-auto-mark').blur();
    assert.equal(await page.locator('#detail-auto-mark').inputValue(),'12','viewing optional auto-completion does not clear it');
    await tap('#detail-timer-auto-stop');await page.locator('#detail-timer-auto-stop').blur();
    assert.equal(await page.locator('#detail-timer-auto-stop').inputValue(),'20','viewing session target retains it');
    await tap('#detail-timer-auto-stop');await type('120');
    await legible('#detail-timer-auto-stop',390);

    await page.evaluate(()=>{closeDetail();openValueLogSheet(0);});
    await page.waitForFunction(()=>document.activeElement.id==='value-log-input');
    await type('72.5');
    await page.locator('#value-log-input').blur();await tap('#value-log-input');await type('-6.25');
    assert.equal(await page.locator('#value-log-input').inputValue(),'-6.25','signed decimals replace and stay intact');
    await page.keyboard.press('End');await type('0');
    assert.equal(await page.locator('#value-log-input').inputValue(),'-6.250','arrow/End allows editing existing number');
    for(const theme of ['light','dark']){
      await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
      await legible('#value-log-input',390);await legible('#value-log-note',390);
      const fraction = await page.locator('#value-log-input').evaluate(e=>e.clientWidth/e.closest('.value-log-field').clientWidth);
      assert.ok(fraction>.95,'log input uses full field width');
    }
    await page.locator('#value-log-note').fill('Exercise metric');
    const logFits = await page.evaluate(()=>{
      const viewport = window.visualViewport;
      Object.defineProperty(window,'visualViewport',{configurable:true,value:{height:320,offsetTop:34,scale:1}});
      try{
        updateKeyboardLift();
        keepFocusedInputVisible();
        const field = $('value-log-note').getBoundingClientRect();
        const action = $('value-log-save').getBoundingClientRect();
        return field.top>=34 && field.bottom<=action.top && action.bottom<=354;
      }finally{
        Object.defineProperty(window,'visualViewport',{configurable:true,value:viewport});
        updateKeyboardLift();
      }
    });
    assert.ok(logFits,'the note and log button fit above a panned phone keyboard');
    await page.locator('#value-log-save').click();
    const entry = await page.evaluate(()=>load()[0].logs.at(-1));
    assert.equal(entry.value,-6.25);assert.equal(entry.note,'Exercise metric');

    await page.evaluate(()=>{resetSettingsSheetState();syncSettingsControls();openSheet('settings-sheet');});
    await page.locator('#settings-defaults-head').click();
    await tap('#setting-default-times');
    assert.equal(await page.locator('#setting-default-times').inputValue(),'','settings number clears immediately');
    await page.locator('#setting-default-times').blur();
    assert.equal(await page.locator('#setting-default-times').inputValue(),'1','untouched settings value restored');
    await tap('#setting-default-times');await type('6');
    assert.equal(await page.locator('#setting-default-times').inputValue(),'6');
    await tap('#setting-default-days');await type('14');
    await legible('#setting-default-times',390);await legible('#setting-default-days',390);

    await page.locator('#settings-weather-head').click();
    await page.locator('#open-weather-manager').click();
    await page.waitForSelector('#weather-manager-sheet.open');
    await page.locator('#weather-profile-add').click();
    await page.locator('[data-weather-rule-add]').last().click();
    const weather = page.locator('[data-weather-rule-min]').last();
    await weather.fill('12');await weather.blur();await weather.tap();await type('3.5');
    assert.equal(await weather.inputValue(),'3.5','dynamically mounted decimal setting replaces old bound');
    await legible('[data-weather-rule-min]',390);
    await page.locator('#weather-manager-close').click();
    await page.locator('#settings-close').click();

    await page.evaluate(()=>{openSheet('snooze-sheet');$('snooze-hours').value='8';});
    await tap('#snooze-hours');await type('6');
    assert.equal(await page.locator('#snooze-hours').inputValue(),'6');await legible('#snooze-hours',390);
    await page.evaluate(()=>{closeSheet('snooze-sheet');renderDayLogsAvailStep(dateKey(Date.now()));openSheet('day-logs-sheet');});
    await tap('#day-availability-minutes');await type('120');
    assert.equal(await page.locator('#day-availability-minutes').inputValue(),'120');await legible('#day-availability-minutes',390);
    await page.evaluate(()=>closeSheet('day-logs-sheet'));

    // ── PART 2: Resize same page to 320px and 1100px for legibility & geometry checks ──
    for(const width of [320,1100]){
      await page.setViewportSize({width,height:844});
      // The tier/pane relayout is debounced; open sheets only after it settles
      // or wide-tier panes stack the overview over the detail editor.
      await page.waitForFunction(()=>Number(document.body.dataset.paneCount)===computePaneCount() && document.body.dataset.tier===computeTier());
      await page.evaluate(()=>{document.documentElement.dataset.theme='light';applyAddDefaults();openSheet('add-sheet');});
      for(const id of ['ting-times','ting-days','ting-duration'])await legible('#'+id,width);
      await page.evaluate(()=>closeSheet('add-sheet'));

      await page.evaluate(()=>{
        openDetail(0);
        $('detail-availability-disclosure').open=true;scrollDetailToNav('availability','instant');
      });
      await page.locator('#detail-allowed-time-row .time-endpoint').first().locator('[data-time-mode="relative"]').click();
      await legible('#detail-allowed-time-row .time-endpoint:first-child .time-offset',width);
      await page.evaluate(()=>{$('detail-duration').closest('details').open=true;scrollDetailToNav('effort','instant');});
      await legible('#detail-duration',width);
      await page.evaluate(()=>{$('detail-logging-disclosure').open=true;scrollDetailToNav('tracking','instant');});
      await legible('#detail-timer-auto-stop',width);
      await page.evaluate(()=>{closeDetail();openValueLogSheet(0);$('value-log-input').value='-6.250';});
      await legible('#value-log-input',width);await legible('#value-log-note',width);
      await page.evaluate(()=>{closeSheet('value-log-sheet');resetSettingsSheetState();syncSettingsControls();openSheet('settings-sheet');});
      await page.locator('#settings-defaults-head').click();
      await legible('#setting-default-times',width);await legible('#setting-default-days',width);
      await page.evaluate(()=>{closeSettingsSheet();openWeatherManager();});
      await page.waitForSelector('#weather-manager-sheet.open');
      await legible('[data-weather-rule-min]',width);
      await page.evaluate(()=>{closeWeatherManager();openSheet('snooze-sheet');$('snooze-hours').value='6';});
      await legible('#snooze-hours',width);
      await page.evaluate(()=>{closeSheet('snooze-sheet');renderDayLogsAvailStep(dateKey(Date.now()));openSheet('day-logs-sheet');$('day-availability-minutes').value='120';});
      await legible('#day-availability-minutes',width);
      await page.evaluate(()=>closeSheet('day-logs-sheet'));
    }

    assert.deepEqual(errors,[]);
    console.log(`PASS immediate numeric clearing without selection, untouched values, continued editing, decimal logging and ${checked} field layout checks`);
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
