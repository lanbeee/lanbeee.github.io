// Consolidated Summary UI suite sharing one browser launch across isolated pages:
// 1. Detail search -> Summary composer -> confirmation (from assistant-detail-entry-test.js)
// 2. Interactive summary links -> unsaved detail editor (from assistant-summary-navigation-test.js)
//    + minimal-mode visible-input inventory audit (from assistant-minimal-edit-test.js)
// 3. Summary recovery, proposal review, save/undo & layout (from summary-edit-flow-test.js)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium, BASE, baseHabit, waitForAssistant } = require('./helpers/planner-test-helpers');

const live = Boolean(process.env.NEEDLE_MODEL_PATH && process.env.NEEDLE_WASM_PATH);

async function runDetailEntry(browser){
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try{
    await page.addInitScript(() => {
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({ minimalMode:false, localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
    });
    await page.goto(BASE);
    await waitForAssistant(page);
    await page.evaluate(h => {
      save([h, { ...h, hid:'read', name:'Read', durationMinutes:45 }]);
      window.entryReads = [];
      window.entryCanSend = assistantNeedleCanSend;
      assistantNeedleCanSend = () => true;
      window.entryFocusTurn = assistantFocusTurn;
      assistantFocusTurn = (session, text, options) => {
        entryReads.push({ target:session.targetId, text });
        return entryFocusTurn(session, text, {
          ...options, rank:async () => ({ rankings:[] }), extract:async spec => {
            if(spec.family === 'families')return { confidence:.95, function_calls:[{ arguments:{ evidence:'', outside:'' } }] };
            if(spec.family === 'completeness')return { confidence:.95, function_calls:[{ arguments:{ missing:'' } }] };
            const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
            return { confidence:.95, function_calls:[{ name:spec.tool.name, arguments:{ [key]:property.enum?.[0] || '' } }] };
          }
        });
      };
      openDetail(0);
    }, baseHabit({ hid:'walk', name:'Walk', durationMinutes:20 }));

    const search = async text => {
      if(!await page.locator('#detail-search-panel').isVisible())await page.locator('#detail-search-toggle').click();
      await page.locator('#detail-search-input').fill(text);
    };
    const reads = () => page.evaluate(() => entryReads.length);

    assert.equal(await page.locator('#detail-summary-ask').isVisible(), false, 'the composer is the single Needle entry');
    await page.locator('#detail-ask-input').click();
    await page.waitForFunction(() => document.activeElement === $('detail-ask-input'));
    assert.equal(await reads(), 0, 'opening Ask keeps the request under user control');
    await page.locator('#detail-search-toggle').click();
    await page.locator('#detail-search-results button').first().waitFor({state:'visible'});
    assert.match(await page.locator('#detail-search-status').textContent(),/Walk.*Find a setting/);
    await page.locator('#detail-cool').click();
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detail-search-toggle', 'closing browse returns to the Summary action');
    await page.locator('#detail-search-toggle').click();
    await search('duration');
    assert.equal(await reads(), 0, 'typing and search never run inference');
    assert.ok(await page.locator('#detail-search-ask').isVisible(), 'explicit Ask is available even with matching settings');
    assert.ok(await page.evaluate(()=>$('detail-search-ask').getBoundingClientRect().top >= $('detail-search-results').getBoundingClientRect().bottom));
    await page.keyboard.press('Enter');
    assert.ok(await page.locator('#detail-duration').isVisible(), 'Enter on matching search opens the setting');
    assert.equal(await reads(), 0, 'search navigation makes no model call');
    await page.locator('#detail-duration').blur();

    for(const [width, minimal] of [[390, false], [1440, false], [390, true]]){
      await page.setViewportSize({ width, height:844 });
      await page.waitForFunction(w => paneTierActive() === (w > 1000), width);
      await page.evaluate(m => { setMinimalMode(m); openDetail(0); }, minimal);
      const before = await page.evaluate(() => load());
      const beforeReads = await reads();
      await search('Make Walk 30 minutes');
      assert.ok(await page.locator('#detail-search-ask').isVisible());
      if(minimal)await page.keyboard.press('Enter');
      else await page.locator('#detail-search-ask').click();
      await page.waitForFunction(count => entryReads.length > count && detailSummary.session?.currentRequest === 'Make Walk 30 minutes' && !detailSummary.busy && !detailAssistantOpening, beforeReads);
      const staged = await page.evaluate(() => ({
        operation:detailSummary.session.operation, target:detailSummary.session.targetId,
        draft:assistantFocusMaterialize(detailSummary.session), onSummary:detailSummaryOnScreen(),
        thread:$('detail-summary-thread').textContent, query:$('detail-search-input').value
      }));
      assert.equal(staged.operation, 'edit');
      assert.equal(staged.target, 'walk');
      assert.equal(staged.onSummary, true, 'Ask lands on the Summary tab');
      assert.equal(staged.draft.name, 'Walk');
      assert.equal(staged.draft.durationMinutes, 30, 'focused instruction stages duration');
      assert.ok(staged.thread.includes('Make Walk 30 minutes'), 'typed instruction appears in the summary thread');
      assert.equal(staged.query, '', 'sent search text clears');
      assert.deepEqual(await page.evaluate(() => load()), before, 'opening the composer and staging never write');
      await page.locator('#detail-summary-thread [data-focus-save]').click();
      await page.waitForFunction(() => load()[0].durationMinutes === 30);
      assert.deepEqual(await page.evaluate(() => load()[1]), before[1], 'other named item stays untouched');
      await page.evaluate(() => { const items = load(); items[0].durationMinutes = 20; save(items); openDetail(0); });
    }

    await page.evaluate(() => {
      const items = load();
      items.push({ ...items[0], hid:'task', name:'Book a visit', type:'task', target:null });
      items.push({ ...items[0], hid:'event', name:'Class', type:'keepup', durationMinutes:60,
        appointment:{ repeat:'once', startDate:todayIso(), startMinute:600, weekdays:[], exceptions:{} } });
      save(items); setMinimalMode(false);
    });
    for(const [index, kind, hid] of [[2, 'task', 'task'], [3, 'event', 'event']]){
      await page.evaluate(i => openDetail(i), index);
      const count = await reads(), before = await page.evaluate(() => load());
      await search('Make it 35 minutes');
      await page.locator('#detail-search-ask').click();
      await page.waitForFunction(c => entryReads.length > c && !detailSummary.busy, count);
      const focus = await page.evaluate(() => ({
        kind:detailSummary.session.kind, target:detailSummary.session.targetId,
        duration:assistantFocusMaterialize(detailSummary.session).durationMinutes
      }));
      assert.deepEqual(focus, { kind, target:hid, duration:35 }, 'task and local event use the same focused entry');
      assert.deepEqual(await page.evaluate(() => load()), before, 'dismissing task or event previews leaves them untouched');
    }

    // Dirty fields must not silently fall out of the edit when asking Needle.
    await page.evaluate(() => { setMinimalMode(false); openDetail(0); scrollDetailToNav('identity'); });
    await page.locator('#detail-habit-message').fill('Manual draft');
    const count = await reads();
    assert.equal(await page.evaluate(() => openDetailAssistant('Make it 40 minutes')), false);
    assert.equal(await reads(), count);
    assert.equal(await page.locator('#detail-habit-message').inputValue(), 'Manual draft');
    assert.equal(await page.evaluate(() => load()[0].name), 'Walk');
    await page.evaluate(() => restoreDetailTune());

    // Delayed optional loading must not deliver to a newly selected item.
    const stale = await page.evaluate(async () => {
      openDetail(0);
      const original = tingsLoadAssistant;
      let release;
      tingsLoadAssistant = () => new Promise(resolve => { release = resolve; });
      const pending = openDetailAssistant('Make it 40 minutes');
      openDetail(1);
      release(true);
      const result = await pending;
      tingsLoadAssistant = original;
      return result;
    });
    assert.equal(stale, false);
    assert.equal(await reads(), count);
    await page.evaluate(() => openDetail(0));
    await search('Make it 35 minutes');
    await page.locator('#detail-search-input').dispatchEvent('keydown', { key:'Enter', isComposing:true });
    assert.equal(await reads(), count, 'IME composition cannot submit');
    await page.locator('#detail-search-clear').click();
    assert.equal(await page.locator('#detail-search-ask').isVisible(), false, 'empty query has no Ask action');

    await page.locator('#detail-cool').click();
    // Without downloaded assets the instruction waits in the Summary composer.
    await page.evaluate(() => {
      assistantNeedleCanSend = () => false;
      openDetail(0);
    });
    assert.ok(await page.locator('#detail-summary-setup [data-needle-download]').isVisible(), 'setup offers the download directly');
    assert.equal(await page.locator('#detail-ask').isVisible(), false, 'an empty composer waits until the assistant is ready');
    const longInstruction = 'Set duration to 35 minutes. ' + 'Keep the other settings unchanged. '.repeat(8);
    await search(longInstruction);
    await page.locator('#detail-search-ask').click();
    await page.waitForFunction(() => !detailAssistantOpening);
    assert.equal(await page.locator('#detail-ask-input').inputValue(), longInstruction.trim(), 'full instruction survives setup without search truncation');
    assert.equal(await reads(), count);

    await page.evaluate(() => { patchLocalAssistant({ localAssistant:false }); openDetail(0); });
    await search('duration');
    assert.equal(await page.locator('#detail-search-ask').isVisible(), false, 'assistant off preserves ordinary search');
    assert.ok(await page.locator('.detail-search-result').count());
    await page.evaluate(() => {
      patchLocalAssistant({ localAssistant:true, localAssistantProvider:'needle' });
      const items = load(); items[0].source = 'ics'; save(items); openDetail(0); renderDetailSearch();
    });
    assert.equal(await page.locator('#detail-search-ask').isVisible(), false, 'imported items stay outside focused editing');
    assert.deepEqual(errors, []);
    console.log('PASS [1/3] shared search, Summary composer, confirmation, mobile/desktop/minimal, unsaved edits, loading races, setup and off state');
  }finally{
    await page.close();
  }
}

async function runSummaryNavigationAndMinimalInventory(browser){
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try{
    await page.addInitScript(() => {
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({ minimalMode:false, localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
    });
    await page.goto(BASE);
    await waitForAssistant(page);
    await page.locator('#launch-screen').waitFor({ state:'hidden' });
    await page.evaluate(h => save([
      h,
      { ...h, hid:'task', name:'Visit', type:'task', target:null, dueDate:new Date('2026-12-01T12:00:00').getTime() },
      { ...h, hid:'event', name:'Class', appointment:{ repeat:'weekly', startDate:'2026-11-02', startMinute:600, weekdays:[1], until:'', exceptions:{} } }
    ]), baseHabit({ hid:'walk', name:'Walk', durationMinutes:20 }));

    const before = await page.evaluate(() => load());
    const open = async (hid, changes = [], extra = {}) => {
      await page.evaluate(({ hid, changes, extra }) => {
        closeAssistantSheet();
        if(detailIdx !== null)restoreDetailTune();
        assistantOpenForItem(hid, 'home', extra);
        if(hid === 'event')assistantFocusSetScope(_assistantSession.focus, extra.occurrenceDate ? 'occurrence' : 'series', extra.occurrenceDate);
        for(const [field, value] of changes)assistantFocusStage(_assistantSession.focus, { field, value, origin:'correction' });
        assistantShowFocusReview(_assistantSession.focus);
      }, { hid, changes, extra });
    };
    const jump = async (field, selector) => {
      await page.locator(`[data-focus-field="${field}"]`).click();
      await page.waitForFunction(sel => document.querySelector(sel)?.classList.contains('detail-search-hit'), selector);
      assert.ok(await page.locator(selector).isVisible(), `${field} lands on a visible detail control`);
      await page.locator(selector).blur();
      assert.equal(await page.locator('#assistant-sheet').evaluate(el => el.classList.contains('open')), false, 'chat closes');
      assert.deepEqual(await page.evaluate(() => load()), before, 'navigation never saves');
    };

    // Numeric fields clear on focus and restore on an untouched blur
    // (ui-kit.js), and the jump's reveal focuses the landed control — late
    // sheet focus handoff can re-focus and re-clear it after jump()'s blur.
    // Settle the focus-clear cycle before reading the draft value.
    const settleFieldValue = (selector, expected) => page.waitForFunction(({ selector, expected }) => {
      const field = document.querySelector(selector);
      if(!field)return false;
      if(document.activeElement === field)field.blur();
      return field.value === expected;
    }, { selector, expected }, { timeout: 10000 });

    for(const [width, minimal] of [[390, false], [1440, false], [390, true]]){
      await page.setViewportSize({ width, height:844 });
      await page.waitForFunction(w => paneTierActive() === (w > 1000), width);
      await page.evaluate(m => { closeAssistantSheet(); setMinimalMode(m); }, minimal);
      // Drop the previous iteration's detail page: the next edit-draft open
      // must repaint fields, not reuse a stale minimal-effort page.
      await page.evaluate(() => { if(document.querySelector('#detail-sheet.open'))closeDetail(); });
      await open('walk');
      await jump('durationMinutes', '#detail-duration');
      // Field values paint through deferred hydration, which can starve under
      // load; force it the way the app's own scroll path does, then wait it out.
      await page.evaluate(() => { if(typeof ensureDetailHydrated === 'function')ensureDetailHydrated('all'); });
      await page.waitForFunction(() => _detailHydration === null, null, { timeout: 10000 }).catch(() => {});
      await settleFieldValue('#detail-duration', '20');
      assert.equal(await page.locator('#detail-duration').inputValue(), '20', 'opening summary links works before any request');

      await open('walk', [['durationMinutes', 35], ['preferredWeekdays', [2, 4]], ['breakable', true]]);
      await jump('preferredWeekdays', '#detail-preferred-weekday-chips');
      assert.equal(await page.evaluate(() => detailScheduleView), 'preferred', 'preferred chip opens preferred schedule');
      await page.evaluate(() => { if(typeof ensureDetailHydrated === 'function')ensureDetailHydrated('all'); });
      await page.waitForFunction(() => _detailHydration === null, null, { timeout: 10000 }).catch(() => {});
      assert.equal(await page.locator('#detail-duration').inputValue(), '35', 'other staged changes travel with the tapped field');
      assert.equal(await page.locator('#detail-breakable').getAttribute('aria-pressed'), 'true');
      assert.equal(await page.evaluate(() => isMinimalMode()), minimal, 'navigation preserves the mode preference');

      await open('walk', [['breakable', true], ['minChunkMinutes', 15]]);
      await jump('minChunkMinutes', '#detail-min-chunk');
      await page.evaluate(() => { if(typeof ensureDetailHydrated === 'function')ensureDetailHydrated('all'); });
      await page.waitForFunction(() => _detailHydration === null, null, { timeout: 10000 }).catch(() => {});
      await settleFieldValue('#detail-min-chunk', '15');
      assert.equal(await page.locator('#detail-min-chunk').inputValue(), '15', 'advanced fields reveal their planning section');
      await page.evaluate(() => restoreDetailTune());
      if(minimal){
        assert.equal(await page.locator('#detail-breakable').isVisible(), false, 'temporary advanced section resets on cancel');
        assert.equal(await page.locator('[data-detail-nav="effort"]').getAttribute('hidden'), '');
      }

      await open('walk');
      await jump('rhythm', '#detail-frequency-presets');
      await open('walk', [['durationMinutes', 40]]);
      await page.locator('[data-focus-field="durationMinutes"]').focus();
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => $('detail-duration').classList.contains('detail-search-hit'));
      await page.locator('#detail-duration').blur();
      await settleFieldValue('#detail-duration', '40');
      assert.equal(await page.locator('#detail-duration').inputValue(), '40');
      assert.equal(await page.locator('[data-focus-field="name"]').count(), 0, 'renaming is absent from the summary');
      assert.deepEqual(await page.evaluate(() => load()), before);
    }

    await page.evaluate(() => { restoreDetailTune(); setMinimalMode(false); });
    await open('task', [['dueTime', 540]]);
    await jump('dueTime', '#detail-due-time');
    await open('event', [['durationMinutes', 50]]);
    await jump('durationMinutes', '#detail-appt-duration');
    assert.equal(await page.locator('#detail-appt-duration').inputValue(), '50', 'events use their own duration editor');
    await open('event', [['appointmentStartMinute', 660]]);
    await jump('appointmentStartMinute', '#detail-appt-time');
    assert.equal(await page.locator('#detail-appt-time').inputValue(), '11:00');
    await open('event', [['exceptionDuration', 25]], { occurrenceDate:'2026-11-09' });
    await jump('exceptionDuration', '#detail-appt-duration');
    assert.equal(await page.locator('#detail-appt-scope').inputValue(), 'date', 'occurrence edits retain this-date scope');
    assert.equal(await page.locator('#detail-appt-occurrence').inputValue(), '2026-11-09');
    assert.equal(await page.locator('#detail-appt-duration').inputValue(), '25');

    await open('walk', [['durationMinutes', 35]]);
    await page.evaluate(() => { _assistantSession.focus._focusInFlight = true; assistantShowFocusReview(_assistantSession.focus); });
    assert.equal(await page.locator('[data-focus-field="durationMinutes"]').isDisabled(), true, 'partial reads cannot open a competing edit');
    await page.evaluate(() => { _assistantSession.focus._focusInFlight = false; assistantShowFocusReview(_assistantSession.focus); });
    await page.locator('[data-focus-save]').click();
    await page.waitForFunction(() => load()[0].durationMinutes === 35);
    assert.equal(await page.locator('[data-focus-field="durationMinutes"]').isEnabled(), true, 'saved summaries remain navigable');
    await page.locator('[data-focus-field="durationMinutes"]').click();
    await page.waitForFunction(() => $('detail-duration').classList.contains('detail-search-hit'));
    await page.locator('#detail-duration').blur();
    assert.equal(await page.locator('#detail-duration').inputValue(), '35');

    // Audit the actual visible controls across minimal-mode layouts (ported from assistant-minimal-edit-test.js).
    // Any newly exposed minimal-mode input must map to a focused assistant field.
    await page.setViewportSize({ width:390, height:844 });
    const inventory = await page.evaluate(fixture => {
      closeAssistantSheet();
      setMinimalMode(true);
      saveSortSettings({ ...loadSortSettings(), locations:[{ id:'home', name:'Home', lat:40, lng:-74 }], weatherProfiles:[{ id:'dry', name:'Dry', rules:[] }] });
      const rows = [];
      for(const [layout, extra] of [
        ['habit', {}],
        ['task', { type:'task', target:null }],
        ['stop', { type:'zero' }],
        ['weather', { repeatMode:'opportunity', conditionTrigger:'weather' }],
        ['location', { repeatMode:'opportunity', conditionTrigger:'location', locationIds:['home'] }]
      ]){
        save([{ ...fixture, hid:'inventory', ...extra }]);
        openDetail(0);
        showDetailMinimalTab('settings');
        document.querySelectorAll('#detail-sheet details').forEach(el => { el.open = true; });
        const special = { 'detail-times':'timesPerPeriod', 'detail-days':'periodDays', 'detail-place-chips':'places' };
        const inputs = [...document.querySelectorAll('#detail-sheet .detail-pager input:not([type="search"]),#detail-sheet .detail-pager select,#detail-sheet .detail-pager .setting-switch')]
          .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
        for(const el of inputs){
          const field = special[el.id] || Object.entries(ASSISTANT_FIELD_SEARCH).find(([, id]) => el.closest(`#${id}`))?.[0];
          rows.push({ layout, control:el.id, field:field || null });
        }
      }
      return rows;
    }, baseHabit({ name:'Inventory' }));
    assert.deepEqual(inventory.filter(row => !row.field), [], 'all editable inputs exposed in minimal mode have an assistant field');

    assert.deepEqual(errors, []);
    console.log('PASS [2/3] interactive summaries + minimal-mode visible-input inventory');
  }finally{
    await page.close();
  }
}

async function runSummaryEditFlow(browser){
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block', timezoneId:'America/New_York' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try{
    if(live)await page.route('https://huggingface.co/**', r => r.fulfill({ body:fs.readFileSync(r.request().url().endsWith('.wasm') ? process.env.NEEDLE_WASM_PATH : process.env.NEEDLE_MODEL_PATH) }));
    await page.addInitScript(() => {
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({ minimalMode:false, localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
    });
    await page.clock.setFixedTime(new Date('2026-11-16T12:00:00-05:00'));
    await page.goto(BASE);
    await waitForAssistant(page);
    await page.locator('#launch-screen').waitFor({ state:'hidden' });
    await page.evaluate(h => save([
      h,
      { ...h, hid:'read', name:'Read' },
      { ...h, hid:'task', name:'Renew passport', type:'task', target:null, dueDate:new Date('2026-11-27T12:00:00').getTime() },
      { ...h, hid:'event', name:'Piano lesson', appointment:{ repeat:'weekly', startDate:'2026-11-03', startMinute:1050, weekdays:[2], exceptions:{} } }
    ]), baseHabit({ hid:'gym', name:'Gym workout', durationMinutes:60 }));

    const open = async hid => {
      await page.evaluate(id => openDetail(load().findIndex(h => h.hid === id)), hid);
      await page.locator('.detail-page-tab[aria-label="summary"]').click();
      await page.waitForFunction(() => detailSummaryOnScreen());
    };
    await open('gym');
    await page.locator('#detail-summary-setup [data-needle-download]').waitFor({ state:'visible' });
    if(live){
      await page.evaluate(() => assistantNeedleDownload());
      await page.waitForFunction(() => assistantNeedleCanSend());
    }else{
      await page.evaluate(() => {
        assistantNeedleCanSend = () => true;
        const turn = assistantFocusTurn; window.summaryRealTurn = turn;
        assistantFocusTurn = (s, text, opts) => turn(s, text, { ...opts, rank:async () => ({ rankings:[] }), extract:async spec => {
          const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
          const args = spec.family === 'families' ? { evidence:'', outside:'' } : spec.family === 'completeness' ? { missing:'' }
            : spec.family === 'family-routing' ? { family:'' } : spec.family === 'field-routing' ? { field:'' }
            : { [key]:property.enum?.[0] || '' };
          return { confidence:1, function_calls:[{ name:spec.tool.name, arguments:args }] };
        } });
        renderDetailSummaryOverview(); syncDetailSummaryDock();
      });
    }

    const before = await page.evaluate(() => load());
    await page.locator('#detail-summary [data-summary-field="durationMinutes"]').click();
    await page.waitForFunction(() => $('detail-duration').classList.contains('detail-search-hit'));
    assert.equal(await page.evaluate(() => document.activeElement.id), 'detail-duration', 'keyboard summary pill focuses its input directly');
    assert.equal(await page.evaluate(() => getSheetInner('detail-sheet').classList.contains('detail-editing')), true, 'focusing keyboard summary pill activates editing actions');
    assert.equal(await page.evaluate(()=>detailSummaryOnScreen()),false,'ask from the setting tab');
    await page.locator('#detail-duration').blur();
    await page.waitForFunction(() => !getSheetInner('detail-sheet').classList.contains('detail-field-editing'));

    const ask = async text => {
      await page.locator('#detail-ask-input').fill(text);
      await page.locator('#detail-ask-input').press('Enter');
      await page.waitForFunction(() => !detailSummary.busy, null, { timeout:180000 });
    };
    const active = '#detail-summary-thread [data-detail-proposal]:not(.is-retired)';
    await ask('change it');
    assert.equal(await page.evaluate(()=>detailSummaryOnScreen()),true,'the reply opens on Summary');
    assert.equal(await page.locator(`${active} [data-focus-save]`).count(), 0, 'a question cannot save or claim to open staged edits');
    assert.equal(await page.locator('#detail-ask-guides-row button').first().innerText(), 'Frequency', 'common settings lead the suggestions');
    await page.locator('#detail-ask-guides-row [data-detail-guide="durationMinutes"]').click();
    await ask('40 minutes');
    assert.equal(await page.evaluate(() => detailSummary.session.unresolved.length), 0, 'a guided answer clears the original question');
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true);
    assert.match(await page.locator(active).innerText(), /Duration · 60 min → 40 min/);
    assert.deepEqual(await page.evaluate(() => load()), before, 'review never writes data');
    await page.evaluate(() => closeDetail());
    await open('read'); await open('gym');
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true, 'closing and switching items preserves the proposal');
    assert.match(await page.locator(active).innerText(), /40 min/);
    await page.locator(`${active} [data-focus-save]`).click();
    await page.waitForFunction(() => load()[0].durationMinutes === 40);
    await page.waitForFunction(() => {
      const toast = $('action-toast');
      return toast && toast.getBoundingClientRect().height > 0;
    });
    const clear = await page.evaluate(() => {
      const bubble = [...detailSummaryThread().children].at(-1).getBoundingClientRect();
      const toast = $('action-toast').getBoundingClientRect();
      return bubble.bottom <= toast.top || bubble.left >= toast.right || bubble.right <= toast.left;
    });
    assert(clear, 'undo toast leaves the confirmation visible');
    await page.locator('#action-undo').first().click();
    await page.waitForFunction(() => load()[0].durationMinutes === 60);

    const stage = async (changes, issue = null) => page.evaluate(({ changes, issue }) => {
      detailSummaryReset(detailSummary.hid); const s = detailSummaryEnsureSession();
      changes.forEach(([field, value]) => assistantFocusStage(s, { field, value, origin:'correction' }));
      if(issue)assistantFocusUnresolve(s, issue);
      detailSummaryShowProposal();
    }, { changes, issue });

    await stage([['durationMinutes', 40]], { field:'allowedWindow', question:'Which hours?' });
    assert.equal(await page.locator(`${active} [data-focus-save]`).isDisabled(), true);
    assert(Number(await page.locator(`${active} [data-focus-save]`).evaluate(e => getComputedStyle(e).opacity)) < 1, 'blocked Save looks disabled');
    await stage([['name', 'Strength training'], ['durationMinutes', 40]]);
    assert.match(await page.locator(active).innerText(), /Name · Gym workout → Strength training/);
    await page.locator(`${active} [data-focus-drop="durationMinutes"]`).click();
    assert.deepEqual(await page.evaluate(() => detailSummary.session.changes.map(c => c.field)), ['name']);
    await page.locator(`${active} [data-focus-save]`).click();
    await page.waitForFunction(() => load()[0].name === 'Strength training');
    assert.equal(await page.evaluate(() => load()[0].durationMinutes), 60, 'dropping a chip preserves that saved setting');
    await page.evaluate(() => hideActionToast());
    await stage([['durationMinutes', 35]]);
    assert.equal(await page.locator(`${active} [data-focus-edit]`).innerText(), 'adjust in editor');
    await page.locator(`${active} [data-focus-edit]`).click();
    await page.waitForFunction(() => document.activeElement === $('detail-duration'));
    await page.locator('#detail-duration').blur();
    assert.equal(await page.locator('#detail-duration').inputValue(), '35');
    assert.equal(await page.evaluate(() => getSheetInner('detail-sheet').classList.contains('tune-dirty')), true);
    assert.equal(await page.evaluate(() => load()[0].durationMinutes), 60, 'Adjust opens unsaved values');
    await page.evaluate(() => restoreDetailTune());
    await page.evaluate(() => new Promise(requestAnimationFrame));
    await page.evaluate(() => scrollDetailToNav('summary'));
    await page.waitForFunction(() => detailSummaryOnScreen());
    await stage([]);
    await ask('make Read 10 minutes');
    assert.match(await page.locator(active).innerText(), /DIFFERENT ITEM/);
    assert.equal(await page.locator(`${active} [data-focus-edit]`).count(), 0);
    assert.equal(await page.locator('#detail-ask-guides-row button:visible').count(), 0, 'another item does not suggest this item’s settings');
    await page.locator(`${active} [data-focus-open-item="read"]`).click();
    assert.equal(await page.evaluate(() => detailSummary.hid), 'read');
    assert.equal(await page.locator('#detail-ask-input').inputValue(), 'make Read 10 minutes', 'switching items lets the user review the request before sending');
    assert.equal(await page.evaluate(() => load().find(h => h.hid === 'read').durationMinutes), 60);
    await page.evaluate(() => detailSummaryReset(detailSummary.hid));
    await ask('how many times did I go this month?');
    assert.match(await page.locator(`${active} .focus-answer`).innerText(), /No completions this month/);
    assert.equal(await page.locator(`${active} [data-focus-save]`).count(), 0);
    assert.deepEqual(await page.evaluate(() => load().find(h => h.hid === 'read').logs), []);
    await open('task');
    await ask('push it to next Friday');
    assert.deepEqual(await page.evaluate(() => detailSummary.session.changes.map(c => c.field)), ['dueDate'], 'a single due date cannot restrict repeating weekdays');
    assert.match(await page.locator(active).innerText(), /Due date · Fri, Nov 27 →/);
    await open('event');
    assert.doesNotMatch(await page.locator('#detail-summary').innerText(), /Shared display · mark done/);
    await ask('move it to 6pm');
    assert.equal(await page.evaluate(() => detailSummary.session.changes.find(c => c.field === 'appointmentStartMinute')?.value), 1080);
    assert.equal(await page.locator(`${active} [data-focus-save]`).isDisabled(), true, 'recurring events need scope before Save');
    await page.locator(`${active} [data-focus-choice="eventScope"][data-focus-value="series"]`).click();
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true);
    await open('read'); await page.evaluate(() => detailSummaryReset(detailSummary.hid));
    await ask('pause it for two weeks');
    assert.deepEqual(await page.evaluate(() => detailSummary.session.changes.map(c => c.field)), ['snoozedUntil']);
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true);
    await page.evaluate(() => detailSummaryReset(detailSummary.hid));
    await ask('I did it yesterday');
    assert.match(await page.locator(active).innerText(), /CONFIRM/);
    await page.locator(`${active} [data-focus-choice="item-action"]`).click();
    assert.equal(await page.locator(active).count(), 0, 'completed log retires the confirmation without an empty proposal');
    assert.doesNotMatch(await page.locator('#detail-summary-thread').innerText(), /Nothing to change yet/);
    assert.match(await page.locator('#detail-summary-thread').innerText(), /Logged/);
    assert.equal(await page.evaluate(() => load().find(h => h.hid === 'read').logs.length), 1);

    if(!live){
      await open('gym');
      await page.evaluate(() => {
        hideActionToast(); detailSummaryReset(detailSummary.hid);
        const session = detailSummaryEnsureSession();
        const gate = new Promise(resolve => window.summaryRelease = resolve);
        assistantFocusTurn = summaryRealTurn;
        window.summaryPending = detailSummaryRead(session, 'set the duration of each outing to 25 minutes', {
          rank:async () => ({ rankings:[] }), extract:async spec => {
            window.summaryReading = true; await gate;
            const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
            return { confidence:1, function_calls:[{ name:spec.tool.name, arguments:{ [key]:property.enum?.[0] || '' } }] };
          }
        });
      });
      await page.waitForFunction(() => window.summaryReading);
      await page.evaluate(() => closeDetail()); await open('gym');
      await page.evaluate(async () => { summaryRelease(); await summaryPending; });
      assert.equal(await page.evaluate(() => detailSummary.session.changes.length), 0, 'late extraction cannot modify a reopened draft');
      assert.match(await page.locator(active).innerText(), /Request paused/);
      assert.equal(await page.locator(`${active} [data-focus-choice="resume"]`).isEnabled(), true);
      await page.evaluate(() => {
        assistantFocusTurn = (session, text, opts) => summaryRealTurn(session, text, { ...opts, rank:async () => ({ rankings:[] }), extract:async spec => {
          const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
          return { confidence:1, function_calls:[{ name:spec.tool.name, arguments:{ [key]:property.enum?.[0] || '' } }] };
        } });
      });
      await page.locator(`${active} [data-focus-choice="resume"]`).click();
      await page.waitForFunction(() => !detailSummary.busy);
      assert.equal(await page.evaluate(() => detailSummary.session.changes.find(c => c.field === 'durationMinutes')?.value), 25);
      assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true, 'paused reads finish after Continue');
    }

    for(const [width, height, minimal] of [[320, 568, true], [390, 844, false], [1440, 900, false]]){
      await page.setViewportSize({ width, height });
      await page.waitForFunction(w => paneTierActive() === (w > 1000), width);
      await page.evaluate(m => setMinimalMode(m), minimal);
      await open('gym');
      await stage([['durationMinutes', 40], ['name', 'Strength training'], ['allowedWeekdays', [5]]]);
      await page.locator(`${active} [data-focus-save]`).click({ trial:true });
      if(process.env.SAVE_UI_SCREENSHOTS === '1'){
        await page.screenshot({ path:`test-results/summary-review-${width}.png` });
      }
      if(minimal){
        await stage([], { field:'request', notice:'question', openNav:'calendar', question:'Open History to see your logs.' });
        await page.locator(`${active} [data-focus-open-nav="calendar"]`).click();
        assert.equal(await page.locator('#detail-calendar').isVisible(), true, 'History remains reachable from a minimal-mode question');
        assert.equal(await page.evaluate(() => isMinimalMode()), true);
      }
    }

    assert.deepEqual(errors, []);
    console.log(`PASS [3/3] Summary edit flow (${live ? 'real Needle' : 'scripted host'}): clarification, save/undo, retained proposals, chip removal, notices, history, dates, event scope and snooze`);
  }finally{
    await page.close();
  }
}

async function runSummaryInterruptAndThinking(browser){
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block', timezoneId:'America/New_York' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  try{
    await page.addInitScript(() => {
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({ minimalMode:false, localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_coach_essentials_v2', 'done');
    });
    await page.clock.setFixedTime(new Date('2026-11-16T12:00:00-05:00'));
    await page.goto(BASE);
    await waitForAssistant(page);
    await page.locator('#launch-screen').waitFor({ state:'hidden' });
    await page.evaluate(h => {
      save([
        h,
        { ...h, hid:'event', name:'Piano lesson', appointment:{ repeat:'weekly', startDate:'2026-11-03', startMinute:1050, weekdays:[2], exceptions:{} } }
      ]);
      assistantNeedleCanSend = () => true;
      openDetail(0);
    }, baseHabit({ hid:'gym', name:'Gym workout', durationMinutes:60, priority:2 }));
    await page.waitForFunction(() => detailSummaryOnScreen());

    const active = '#detail-summary-thread [data-detail-proposal]:not(.is-retired)';

    // 1. Mid-turn Stop preserves landed partial changes, drops wrong chip, saves kept change
    await page.evaluate(() => {
      let release;
      window.__interruptRelease = () => release && release();
      assistantFocusTurn = (session, text, opts) => {
        session._focusInFlight = true;
        assistantFocusThinkStart(session);
        session.currentRequest = text;
        session.requests.push(text);
        assistantFocusThinkStep(session, 'job:durationMinutes', 'Read Duration', { status:'done', detail:'staged', engine:'needle' });
        assistantFocusStage(session, { field:'durationMinutes', value:30, origin:'extracted' });
        assistantFocusStage(session, { field:'priority', value:1, origin:'extracted' });
        assistantFocusUnresolve(session, { field:'allowedWindow', family:'schedule', parseFailure:true, question:'Could not parse hours.' });
        assistantFocusThinkStep(session, 'llm-round-0', 'Understanding wording on device', { status:'active', engine:'local-llm' });
        session._focusLocalLlmStatus = 'Understanding wording on device…';
        if(opts && opts.onProgress)opts.onProgress({ phase:'think', family:'local-llm', label:'Understanding wording on device…' });
        return new Promise(resolve => {
          release = () => {
            session._focusInFlight = null;
            resolve({ type:'focus', cancelled:true, session });
          };
        });
      };
    });

    await page.locator('#detail-ask-input').fill('make it 30 minutes, high priority, after dinner');
    await page.locator('#detail-ask-send').click();
    await page.locator(`${active} [data-focus-stop]`).waitFor({ state:'visible' });
    assert.equal(await page.locator(`${active} [data-focus-stop]`).isEnabled(), true, 'inline Stop button stays clickable while busy');
    assert.equal(await page.locator('#detail-ask-stop').isVisible(), true, 'composer Stop button is visible while busy');
    assert.equal(await page.locator(`${active} .focus-steps-live`).isVisible(), true, 'live thinking steps strip shows while running');

    // Interrupt mid-flight via the inline card Stop button
    await page.locator(`${active} [data-focus-stop]`).click();
    await page.waitForFunction(() => !detailSummary.busy);
    assert.equal(await page.evaluate(() => assistantFocusAlive(detailSummary.session)), true, 'Stop keeps the Summary session alive');
    assert.equal(await page.evaluate(() => detailSummary.session._focusInFlight), null, 'Stop clears in-flight lock immediately');
    assert.equal(await page.locator(`${active} [data-focus-review]`).getAttribute('data-focus-state'), 'stopped', 'card enters stopped state');
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true, 'Save immediately unlocks for landed changes after Stop');
    assert.equal(await page.locator(`${active} [data-focus-thought]`).evaluate(el => el.open), false, 'thinking disclosure starts collapsed so it never shadows changes');

    // Expand thinking disclosure to verify steps are visible on demand
    await page.locator(`${active} [data-focus-thought] summary`).click();
    assert.equal(await page.locator(`${active} [data-focus-thought]`).evaluate(el => el.open), true);
    assert.match(await page.locator(`${active} .focus-thought-list`).innerText(), /Read Duration/);
    assert.match(await page.locator(`${active} .focus-thought-list`).innerText(), /stopped/i);

    // Drop the unwanted staged change (priority) and save the good one (durationMinutes)
    await page.locator(`${active} [data-focus-drop="priority"]`).click();
    await page.locator(`${active} [data-focus-save]`).click();
    await page.waitForFunction(() => load()[0].durationMinutes === 30);
    assert.equal(await page.evaluate(() => load()[0].priority), 2, 'dropped chip kept original priority');
    await page.evaluate(() => { window.__interruptRelease(); hideActionToast(); });

    // 2. Partial streamed answer survives Stop + edit request puts prompt back in composer
    await page.evaluate(() => {
      let release;
      window.__streamRelease = () => release && release();
      assistantFocusTurn = (session, text, opts) => {
        session._focusInFlight = true;
        assistantFocusThinkStart(session);
        session.currentRequest = text;
        session._focusLocalLlmStatus = 'Writing answer on device…';
        assistantFocusThinkStep(session, 'llm-read-0-0', 'Checked your schedule', { status:'done', detail:'today · 45m', engine:'local-llm' });
        if(opts && opts.onProgress)opts.onProgress({ phase:'think', family:'local-llm', label:'Writing answer on device…' });
        session._liveAnswerText = 'Yes — you have 45 minutes free';
        if(opts && opts.onToken)opts.onToken('Yes — you have 45 minutes free');
        return new Promise(resolve => {
          release = () => { session._focusInFlight = null; resolve({ type:'focus', cancelled:true, session }); };
        });
      };
    });
    await page.locator('#detail-ask-input').fill('Do I have 45 minutes free tonight?');
    await page.locator('#detail-ask-send').click();
    await page.locator(`${active} [data-focus-live-text]`).waitFor({ state:'visible' });
    await page.locator('#detail-ask-stop').click();
    await page.waitForFunction(() => !detailSummary.busy);
    assert.match(await page.locator(`${active} .focus-answer`).innerText(), /Yes — you have 45 minutes free/, 'partial streamed answer survives Stop');
    assert.match(await page.locator(`${active} .focus-answer-source`).innerText(), /stopped early/);
    await page.locator(`${active} [data-focus-revise-stopped]`).click();
    assert.equal(await page.locator('#detail-ask-input').inputValue(), 'Do I have 45 minutes free tonight?', 'edit request restores stopped prompt into composer');
    await page.evaluate(() => { window.__streamRelease(); detailSummaryComposer(''); detailSummaryReset(detailSummary.hid); });

    // 3. Skip & keep staged unlocks Save on non-essential blocking issues, but never on recurring eventScope
    await page.evaluate(() => {
      const s = detailSummaryEnsureSession();
      assistantFocusStage(s, { field:'durationMinutes', value:45, origin:'extracted', uncertain:true });
      assistantFocusUnresolve(s, { field:'allowedWindow', family:'schedule', question:'Which hours?' });
      detailSummaryShowProposal();
    });
    assert.equal(await page.locator(`${active} .focus-change.is-uncertain`).count(), 1, 'uncertain change gets subtle amber cue');
    assert.equal(await page.locator(`${active} .focus-uncertain-note`).isVisible(), true, 'uncertain note explains estimated chip');
    assert.equal(await page.locator(`${active} [data-focus-save]`).isDisabled(), true, 'unresolved issue blocks Save until resolved or skipped');
    await page.locator(`${active} [data-focus-dismiss-issue="allowedWindow"]`).click();
    assert.equal(await page.locator(`${active} [data-focus-save]`).isEnabled(), true, 'skip & keep staged immediately unlocks Save');
    // Discard removes the entire draft cleanly
    await page.locator(`${active} [data-focus-discard]`).click();
    assert.equal(await page.locator(active).count(), 0, 'discard clears active proposal');
    assert.equal(await page.evaluate(() => load()[0].durationMinutes), 30, 'discard never writes data');

    // Recurring event scope cannot be skipped
    await page.evaluate(() => {
      openDetail(1);
    });
    await page.waitForFunction(() => detailSummaryOnScreen());
    await page.evaluate(() => {
      const s = detailSummaryEnsureSession();
      assistantFocusStage(s, { field:'appointmentStartMinute', value:1080, origin:'extracted' });
      assistantFocusUnresolve(s, { field:'eventScope', family:'event', question:'Change just this date or all dates?', choices:[{ id:'series', label:'All dates' }, { id:'occurrence', label:'This date' }] });
      detailSummaryShowProposal();
    });
    assert.equal(await page.locator(`${active} [data-focus-dismiss-issue]`).count(), 0, 'recurring event scope cannot be skipped');

    // 4. Consecutive pure answers stay attached to their own questions instead of being overwritten
    await page.evaluate(() => {
      openDetail(0);
      detailSummaryReset(detailSummary.hid);
      let n = 0;
      assistantFocusTurn = async (session, text) => {
        n += 1;
        session.answer = { text:`Answer #${n} for ${text}`, kind:'local-llm' };
        return { type:'focus', session, html:assistantFocusReviewHtml(session) };
      };
    });
    await page.locator('#detail-ask-input').fill('First question');
    await page.locator('#detail-ask-send').click();
    await page.waitForFunction(() => !detailSummary.busy);
    await page.locator('#detail-ask-input').fill('Second question');
    await page.locator('#detail-ask-send').click();
    await page.waitForFunction(() => !detailSummary.busy);
    const threadText = await page.locator('#detail-summary-thread').innerText();
    assert.match(threadText, /Answer #1 for First question/, 'first answer stays visible in retired card');
    assert.match(threadText, /Answer #2 for Second question/, 'second answer renders under second question');

    assert.deepEqual(errors, []);
    console.log('PASS [4/4] Summary interrupt/Stop with partial changes, streamed Stop recovery, skip-issue, uncertain chip, discard, collapsed thinking, and multi-turn answers');
  }finally{
    await page.close();
  }
}

(async () => {
  const browser = await chromium.launch({ headless:true });
  try{
    await runDetailEntry(browser);
    await runSummaryNavigationAndMinimalInventory(browser);
    await runSummaryEditFlow(browser);
    await runSummaryInterruptAndThinking(browser);
  }finally{
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
