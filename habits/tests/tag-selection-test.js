// Tag & place chip selection: compact rows, expandable search, complete selections,
// preferences, creation, save, editor, AND horizontal touch-scroll accidental tap guard.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

async function cdpSwipe(c, x1, y1, x2, y2, steps = 8){
  await c.send('Input.dispatchTouchEvent', {
    type:'touchStart',
    touchPoints:[{x:x1,y:y1,radiusX:10,radiusY:10,force:0.5,id:0}],
    modifiers:0,timestamp:Date.now()
  });
  await new Promise(r => setTimeout(r, 12));
  for(let i = 1; i <= steps; i++){
    const t = i / steps;
    await c.send('Input.dispatchTouchEvent', {
      type:'touchMove',
      touchPoints:[{x:x1 + (x2 - x1) * t,y:y1 + (y2 - y1) * t,radiusX:10,radiusY:10,force:0.5,id:0}],
      modifiers:0,timestamp:Date.now()
    });
    await new Promise(r => setTimeout(r, 12));
  }
  await c.send('Input.dispatchTouchEvent', {
    type:'touchEnd',
    touchPoints:[{x:x2,y:y2,id:0}],
    modifiers:0,timestamp:Date.now()
  });
}

(async()=>{
  const browser = await chromium.launch({headless:true});
  try{
    const context = await browser.newContext({
      viewport:{width:390,height:844},
      isMobile:true,
      hasTouch:true,
      serviceWorkers:'block',
      reducedMotion:'reduce'
    });
    const page = await context.newPage();
    const client = await context.newCDPSession(page);
    await page.route('https://**/*',route=>route.abort());
    const errors = [];
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>{
      localStorage.clear();
      localStorage.setItem('tings_coach_install_v2','done');
      localStorage.setItem('tings_coach_essentials_v2','done');
      localStorage.setItem('tings_v2','[]');
      localStorage.setItem('tings_app_settings_v2',JSON.stringify({
        agendaOptimizer:false,showWeekOnHome:false,minimalMode:false,defaultType:'keepup',
        topics:['Health','Reading','Work','Family','Rest','Learning','Focus','Coding','Writing','Design','Music','Fitness'],
        locations:Array.from({length:12},(_,i)=>({id:`place-${i}`,name:i===9 ? 'Gym & pool' : `Favourite place ${i}`,lat:40+i/100,lng:-74}))
      }));
    });
    await page.goto(process.env.HABITS_URL || 'http://127.0.0.1:4181/',{waitUntil:'load'});

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Compact rows, expandable search, selections, preferences, save & editor
    // ════════════════════════════════════════════════════════════════════════
    await page.locator('#open-add').click();
    await page.locator('#ting-message').fill('Searchable selections');
    await page.locator('#add-more-toggle').click();
    await page.evaluate(()=>renderTagChips('ting-tag-chips',
      ['Health','Reading','Work','Family','Rest','Learning','Saved topic'],
      ['place-0','place-1','place-2','place-3','place-4','place-5'],null,{'place-0':'high'},false));
    const places = page.locator('#ting-tag-chips .tag-row-places');
    const topics = page.locator('#ting-tag-chips .tag-row-topics');
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>[...$('ting-tag-chips').querySelectorAll('.tag-row')].every(row=>
        row.getBoundingClientRect().height <= 52 && row.querySelector('.tag-search').hidden
      )),'each selector stays one row tall with search tucked away');
    }
    await page.setViewportSize({width:390,height:844});
    const compactScroll = await places.evaluate(row=>{row.scrollLeft = 180;return row.scrollLeft;});
    await page.evaluate(()=>{
      const chip = $('ting-tag-chips').querySelector('[data-location-id="place-3"]');
      chip.focus({preventScroll:true});
      chip.click();
    });
    assert.equal(await places.evaluate(row=>row.scrollLeft),compactScroll,'cycling a place keeps compact row scroll position');
    assert.equal(await page.evaluate(()=>document.activeElement.matches('.tag-search')),false,'cycling a chip never opens search keyboard');
    await places.locator('.tag-picker-toggle').click();
    assert.equal(await page.evaluate(()=>document.activeElement.matches('.tag-search')),false,'opening choices leaves room to browse without keyboard');
    await topics.locator('.tag-picker-toggle').click();
    for(const width of [320,390,1280]){
      await page.setViewportSize({width,height:844});
      assert.ok(await page.evaluate(()=>[...$('ting-tag-chips').querySelectorAll('.tag-row')].every(row=>{
        const box = row.getBoundingClientRect();
        return row.scrollWidth <= row.clientWidth + 1 && [...row.querySelectorAll('.on')].every(chip=>{
          const r = chip.getBoundingClientRect();
          return !chip.hidden && r.left >= box.left - 1 && r.right <= box.right + 1;
        });
      })),'expanded selections fit without sideways scrolling');
    }
    await page.setViewportSize({width:390,height:844});
    assert.equal(await places.locator('[data-location-id="place-0"] .place-rank').innerText(),'high preference');
    await places.locator('.tag-search').fill('GYM');
    assert.equal(await places.locator('[data-location-id]:visible').count(),7,'search retains every selected place alongside matches');
    assert.equal(await places.locator('[data-location-id="place-10"]').isVisible(),false);
    await places.locator('[data-location-id="place-9"]').click();
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.locationId),'place-9','changing preference keeps focus on same place');
    assert.equal(await places.locator('.tag-search').inputValue(),'GYM','selection preserves query');
    for(const level of ['little','high','avoid','']){
      await places.locator('[data-location-id="place-9"]').click();
      assert.equal(await places.locator('[data-location-id="place-9"]').getAttribute('data-pref'),level);
    }
    assert.equal(await places.locator('[data-location-id="place-9"]').getAttribute('aria-pressed'),'false','preference cycle removes place');
    await places.locator('.tag-search').fill('nothing matches');
    assert.equal(await places.locator('[data-location-id]:visible').count(),6);
    assert.ok(await places.locator('.tag-search-empty').isVisible());
    await places.locator('[data-location-add]').click();
    assert.equal(await page.locator('#picker-name').inputValue(),'nothing matches','new place carries over search');
    await page.locator('#picker-cancel').click();
    assert.equal(await places.locator('.tag-search').inputValue(),'nothing matches','cancel returns to same search');
    await places.locator('.tag-search').press('Escape');
    assert.equal(await places.locator('[data-location-id]:visible').count(),12);
    assert.ok(await page.locator('#add-sheet').evaluate(el=>el.classList.contains('open')),'Escape clears search before dismissing sheet');
    await places.locator('.tag-search').press('Enter');
    assert.equal(await page.evaluate(()=>load().length),0,'search keyboard action never submits item');

    await topics.locator('.tag-search').fill('focus');
    await topics.locator('[data-topic="Focus"]').click();
    await topics.locator('.tag-search').fill('unmatched');
    assert.equal(await topics.locator('[data-topic]:visible').count(),8,'selected topics include saved topics outside registry');
    await topics.locator('[data-topic="Work"]').click();
    assert.equal(await topics.locator('[data-topic="Work"]').isVisible(),false,'deselected nonmatch leaves visible selection');
    await topics.locator('[data-topic-add]').click();
    assert.equal(await topics.locator('.topic-chip-input').inputValue(),'unmatched','new topics start with searched name');
    await topics.locator('.tag-search').click();
    await topics.locator('[data-topic-add]').waitFor();
    assert.equal(await topics.locator('[data-topic="unmatched"]').count(),0,'leaving untouched suggestion does not create it');
    await topics.locator('[data-topic-add]').click();
    await topics.locator('.topic-chip-input').press('Escape');
    assert.ok(await topics.locator('[data-topic-add]').evaluate(el=>el === document.activeElement),'cancel returns focus to New topic');
    await topics.locator('[data-topic-add]').click();
    await topics.locator('.topic-chip-input').fill('New & selected');
    await topics.getByRole('button',{name:'Add topic',exact:true}).click();
    assert.ok(await topics.locator('[data-topic="New & selected"]').isVisible(),'Add topic creates and selects topic during search');
    await topics.locator('.tag-search').fill('');
    await topics.locator('.tag-search').press('Escape');
    assert.ok(await topics.locator('.tag-picker-toggle').evaluate(el=>el === document.activeElement),'Escape returns focus to picker');
    assert.equal(await topics.locator('.tag-search').isVisible(),false,'Escape restores compact row');
    assert.equal(await topics.locator('.tag-picker-toggle').getAttribute('aria-expanded'),'false');
    assert.equal(await topics.locator('.tag-search').inputValue(),'','collapsing clears query');
    assert.equal(await topics.locator('.tag-selection-count').textContent(),'8','compact row includes complete selection count');
    await page.locator('#do-save').click();
    const saved = await page.evaluate(()=>load()[0]);
    assert.equal(saved.topics.length,8);
    assert.ok(saved.topics.includes('New & selected') && !saved.topics.includes('Work'));
    assert.equal(saved.locationIds.length,6);
    assert.equal(saved.locationPrefs['place-0'],'high','search preserves existing place rankings through save');

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Detail editor search, preference mode, defaults & horizontal scroll guard
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(()=>{
      openDetail(0);
      scrollDetailToNav('identity','instant');
      $('detail-priority-disclosure').open = true;
    });
    const detailTopics = page.locator('#detail-topic-chips');

    // Horizontal touch scroll on compact topic row must NOT toggle chips
    const topicRow = page.locator('#detail-topic-chips .tag-row-topics');
    const topicChips = page.locator('#detail-topic-chips .topic-chip[data-topic]');
    assert.ok(await topicChips.count() >= 10,'enough topic chips to scroll');
    const firstTopic = topicChips.first();
    const wasOn = await firstTopic.evaluate(el=>el.classList.contains('on'));
    await firstTopic.click();
    assert.notEqual(await firstTopic.evaluate(el=>el.classList.contains('on')),wasOn,'normal tap toggles topic chip');
    await firstTopic.click();
    assert.equal(await firstTopic.evaluate(el=>el.classList.contains('on')),wasOn,'chip restored');

    const tDims = await topicRow.evaluate(el=>({sw:el.scrollWidth,cw:el.clientWidth}));
    assert.ok(tDims.sw > tDims.cw,'topic row overflows horizontally');
    const topicBox = await topicRow.boundingBox();
    const initTopicState = await page.evaluate(()=>[...document.querySelectorAll('#detail-topic-chips .topic-chip[data-topic]')].map(el=>el.classList.contains('on')));
    const scrollBefore = await topicRow.evaluate(el=>el.scrollLeft);
    await cdpSwipe(client,topicBox.x + topicBox.width - 5,topicBox.y + topicBox.height / 2,topicBox.x + 5,topicBox.y + topicBox.height / 2);
    await page.waitForFunction(prev=>document.querySelector('#detail-topic-chips .tag-row-topics').scrollLeft !== prev,scrollBefore,{timeout:3000});
    const afterTopicState = await page.evaluate(()=>[...document.querySelectorAll('#detail-topic-chips .topic-chip[data-topic]')].map(el=>el.classList.contains('on')));
    assert.deepEqual(afterTopicState,initTopicState,'horizontal scroll on topic row does not toggle chips');

    // Allow the 500 ms post-drag click guard to expire before a fresh tap.
    await page.waitForTimeout(550);
    await firstTopic.click();
    assert.notEqual(await firstTopic.evaluate(el=>el.classList.contains('on')),wasOn,'tap still works after scroll');
    await firstTopic.click();
    await page.evaluate(()=>restoreDetailTune());

    // Detail topic search + dirty check
    await detailTopics.locator('.tag-row-topics .tag-picker-toggle').click();
    await detailTopics.locator('.tag-row-topics .tag-search').fill('no result');
    assert.equal(await detailTopics.locator('[data-topic]:visible').count(),8,'saved selections remain visible in editor');
    assert.equal(await page.evaluate(()=>getSheetInner('detail-sheet').classList.contains('tune-dirty')),false,'search alone does not edit item');

    // Horizontal touch scroll on compact location row must NOT toggle chips
    await page.evaluate(()=>scrollDetailToNav('availability','instant'));
    const locRow = page.locator('#detail-place-chips .tag-row-places');
    await locRow.scrollIntoViewIfNeeded();
    const lDims = await locRow.evaluate(el=>({sw:el.scrollWidth,cw:el.clientWidth}));
    assert.ok(lDims.sw > lDims.cw,'location row overflows horizontally');
    const locBox = await locRow.boundingBox();
    const initLocState = await page.evaluate(()=>[...document.querySelectorAll('#detail-place-chips .location-chip[data-location-id]')].map(el=>el.classList.contains('on')));
    const locScrollBefore = await locRow.evaluate(el=>el.scrollLeft);
    await cdpSwipe(client,locBox.x + locBox.width - 5,locBox.y + locBox.height / 2,locBox.x + 5,locBox.y + locBox.height / 2);
    await page.waitForFunction(prev=>document.querySelector('#detail-place-chips .tag-row-places').scrollLeft !== prev,locScrollBefore,{timeout:3000});
    const afterLocState = await page.evaluate(()=>[...document.querySelectorAll('#detail-place-chips .location-chip[data-location-id]')].map(el=>el.classList.contains('on')));
    assert.deepEqual(afterLocState,initLocState,'horizontal scroll on location row does not toggle chips');

    // Preference search + defaults shared selector
    await page.evaluate(()=>{
      const wrap = $('detail-place-chips');
      wrap.dataset.locationChoiceMode = 'preference';
      renderTagChips(wrap.id,[],load()[0].locationIds,null,load()[0].locationPrefs,false);
      const input = wrap.querySelector('.tag-row-places .tag-search');
      input.value = 'Gym';
      input.dispatchEvent(new Event('input',{bubbles:true}));
    });
    assert.equal(await page.locator('#detail-place-chips [data-location-id="place-9"]').getAttribute('hidden'),'','preference search never offers disallowed place');
    assert.equal(await page.locator('#detail-place-chips [data-location-id="place-0"]').getAttribute('hidden'),null,'preference search keeps allowed places visible');
    await page.evaluate(()=>{
      closeDetail();
      updateDefaultProfile({topics:['Health','Focus'],locationIds:['place-0']});
    });
    assert.equal(await page.locator('#default-topics-chips .tag-row-topics .tag-search').count(),1,'defaults use shared topic selector');
    await page.evaluate(()=>{
      sortSettings.topics = Array.from({length:24},(_,i)=>`Topic ${i}`);
      renderTagChips('default-topics-chips',['Saved outside registry']);
    });
    assert.equal(await page.locator('#default-topics-chips [data-topic="Saved outside registry"]').getAttribute('aria-pressed'),'true','full registry cannot truncate saved selection');

    assert.deepEqual(errors,[]);
    console.log('PASS tag selection & chip horizontal scroll guard');
  }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
