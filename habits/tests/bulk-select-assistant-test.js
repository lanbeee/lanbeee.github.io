// Home emoji long-press multi-select (separate from card-body drag-reorder) +
// embedded Bulk Edit Assistant (Needle semantic-field pipeline, per-item diffs,
// guarded batch undo, setting guides, local questions, manual handoff, bulk
// log/plan/delete actions, non-Needle provider support, and keyboard layout).
const assert = require('node:assert/strict');
const { chromium, BASE, baseHabit, waitForAssistant } = require('./helpers/planner-test-helpers');

const URL = process.env.HABITS_URL || BASE;

(async () => {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport:{ width:390, height:844 },
      serviceWorkers:'block',
      timezoneId:'America/New_York',
      reducedMotion:'reduce'
    });
    await context.clock.setFixedTime(new Date('2026-11-01T12:00:00-05:00'));
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));

    const nextFrame = () => page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));

    await page.addInitScript(() => {
      if(!window.__bulkAiViewport){
        window.__bulkAiViewport = true;
        const viewport = new EventTarget();
        Object.assign(viewport, { width:window.innerWidth || 390, height:window.innerHeight || 844, offsetTop:0, offsetLeft:0, scale:1 });
        Object.defineProperty(window, 'visualViewport', { value:viewport, configurable:true });
      }
      localStorage.clear();
      localStorage.setItem('tings_coach_essentials_v2', 'done');
      localStorage.setItem('tings_coach_install_v2', 'done');
      localStorage.setItem('tings_app_settings_v2', JSON.stringify({
        agendaOptimizer:false,
        minimalMode:false,
        localAssistant:true,
        localAssistantProvider:'needle',
        showWeekOnHome:false,
        topics:['health','admin','work','focus'],
        locations:[
          { id:'home', name:'Home', lat:40.7, lng:-74.0 },
          { id:'work', name:'Work', lat:40.71, lng:-74.01 }
        ]
      }));
    });

    await page.goto(URL, { waitUntil:'load' });
    await page.locator('#launch-screen').waitFor({ state:'hidden' });
    await waitForAssistant(page);

    // Seed mixed items + deterministic Needle extractor mock.
    await page.evaluate(base => {
      const now = Date.now();
      const items = [
        { ...base, hid:'h-read', name:'Read', emoji:'📚', topics:['health'], locationIds:['home'], durationMinutes:20, priority:2, target:1 },
        { ...base, hid:'h-stretch', name:'Stretch', emoji:'🧘', topics:['health'], locationIds:['home'], durationMinutes:15, priority:3, target:1 },
        { ...base, hid:'t-inbox', name:'Inbox zero', emoji:'📥', type:'task', target:null, topics:['admin'], locationIds:['work'], durationMinutes:25, priority:2, dueDate:now + 2 * 86400000, eventTime:null },
        { ...base, hid:'e-class', name:'Class', emoji:'🎓', type:'task', target:null, topics:['work'], locationIds:['work'], durationMinutes:60, priority:2,
          dueDate:now + 3 * 86400000, eventTime:now + 3 * 86400000,
          appointment:{ repeat:'once', startDate:'2026-11-04', until:'', startMinute:600, weekdays:[3], ordinalWeekdays:[], exceptions:{} },
          allowedTimeFixedStart:true, allowedTimeStart:600, breakable:false },
        { ...base, hid:'t-ics', name:'Imported sync', emoji:'📅', type:'task', target:null, source:'ics', externalId:'ics-1', importedAt:now, topics:['work'], locationIds:[], durationMinutes:30, priority:2, dueDate:now + 86400000, eventTime:now + 86400000 },
        { ...base, hid:'t-device', name:'Device meeting', emoji:'🔒', type:'task', target:null, source:'device', calendarDeviceId:'dev1', calendarSeriesId:'dev:1:2', calendarId:'cal', externalId:'ext-1', importedAt:now, durationMinutes:30, priority:2, dueDate:now + 3600000, eventTime:now + 3600000 }
      ];
      save(items);
      render();

      window.__aiCalls = 0;
      assistantNeedleCanSend = () => true;
      window.__realFocusTurn = assistantFocusTurn;
      assistantFocusTurn = (session, text, options) => {
        window.__aiCalls += 1;
        return window.__realFocusTurn(session, text, {
          ...options,
          rank:async () => ({ rankings:[] }),
          extract:async spec => {
            if(spec.family === 'families')return { confidence:.95, function_calls:[{ arguments:{ evidence:'', outside:'' } }] };
            if(spec.family === 'completeness')return { confidence:.95, function_calls:[{ arguments:{ missing:'' } }] };
            const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
            return { confidence:.95, function_calls:[{ name:spec.tool.name, arguments:{ [key]:property.enum?.[0] || '' } }] };
          }
        });
      };
    }, baseHabit({}));

    await page.waitForSelector('.swipe-row[data-hid="h-read"] .pulse-btn');

    // ════════════════════════════════════════════════════════════════════════
    // PART 1: Separate long-press gestures (emoji -> multi-select, body -> reorder)
    // ════════════════════════════════════════════════════════════════════════
    // Short tap on emoji logs Read normally (does not enter multi-select).
    await page.locator('.swipe-row[data-hid="h-read"] .pulse-btn').first().click();
    await nextFrame();
    assert.equal(await page.evaluate(() => homeSelectActive()), false, 'short tap on emoji does not enter multi-select');
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 'h-read').logs || []).length), 1, 'short tap on emoji still logs');
    // Reset Read log for clean test state.
    await page.evaluate(() => {
      const d = load();
      const r = d.find(h => h.hid === 'h-read');
      r.logs = []; r.lastLog = null;
      save(d); render();
    });
    await page.waitForTimeout(300);

    // Long-press on card body of a draggable agenda card arms reorder, NOT multi-select.
    const draggableHid = await page.evaluate(() => {
      const row = document.querySelector('#list .swipe-row[data-agenda-draggable="1"]');
      return row ? row.dataset.hid : null;
    });
    if(draggableHid){
      const reorderState = await page.evaluate(async hid => {
        const row = document.querySelector(`#list .swipe-row[data-hid="${hid}"]`);
        const info = row.querySelector('.ting-info');
        const rect = info.getBoundingClientRect();
        info.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, cancelable:true, pointerId:10, pointerType:'touch', button:0, buttons:1, clientX:rect.left + 20, clientY:rect.top + 10 }));
        await new Promise(r => setTimeout(r, 500));
        const ready = row.classList.contains('agenda-drag-ready');
        const card = row.querySelector('.ting-card');
        card.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, pointerId:10, button:0 }));
        return { ready, connected:row.isConnected, owner:cardGestureOwner(row), selectMode:homeSelectActive() };
      }, draggableHid);
      assert.equal(reorderState.ready, true, `card-body long-press still arms drag-reorder (${JSON.stringify(reorderState)})`);
      assert.equal(reorderState.selectMode, false, 'card-body long-press does not enter multi-select');
      await page.evaluate(() => clearAgendaDragReady());
    }

    // Long-press on Read's emoji area (.pulse-btn) enters multi-select mode!
    await page.evaluate(() => {
      const btn = document.querySelector('#list .swipe-row[data-hid="h-read"] .pulse-btn');
      const rect = btn.getBoundingClientRect();
      btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles:true, pointerId:21, button:0, clientX:rect.left + 12, clientY:rect.top + 12 }));
    });
    await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
    await page.evaluate(() => {
      const btn = document.querySelector('#list .swipe-row[data-hid="h-read"] .pulse-btn');
      btn.dispatchEvent(new PointerEvent('pointerup', { bubbles:true, pointerId:21, button:0 }));
      btn.click(); // Trailing synthetic click must be swallowed!
    });
    await nextFrame();
    assert.equal(await page.evaluate(() => homeSelectActive()), true, 'emoji long-press enters multi-select mode');
    assert.deepEqual(await page.evaluate(() => homeSelectIds()), ['h-read'], 'long-pressed item is selected');
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 'h-read').logs || []).length), 0, 'emoji long-press does not accidentally log');
    assert.equal(await page.locator('#home-select-bar').isVisible(), true, 'home selection bar appears');
    assert.equal(await page.locator('#home-select-count').textContent(), '1 selected');
    const selectedBadgeContent = await page.evaluate(() => {
      const btn = document.querySelector('#list .swipe-row[data-hid="h-read"].is-home-selected .pulse-btn');
      return btn ? getComputedStyle(btn, '::after').content : '';
    });
    assert.ok(selectedBadgeContent.includes('✓'), `selected card shows filled checkmark badge (got ${selectedBadgeContent})`);

    // In multi-select mode, tapping another card's body OR emoji toggles selection without opening details or logging.
    await page.locator('#list .swipe-row[data-hid="t-inbox"] .ting-info').first().click();
    await nextFrame();
    assert.deepEqual(await page.evaluate(() => homeSelectIds().sort()), ['h-read', 't-inbox'], 'tapping card body toggles selection');
    assert.equal(await page.evaluate(() => $('detail-sheet').classList.contains('open')), false, 'tapping card in select mode does not open details');

    await page.locator('#list .swipe-row[data-hid="h-stretch"] .pulse-btn').first().click();
    await nextFrame();
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 'h-stretch').logs || []).length), 0, 'tapping emoji in select mode does not log');
    assert.equal(await page.locator('#home-select-count').textContent(), '3 selected');

    // Device-calendar item stays locked in multi-select.
    const devRow = page.locator('#list .swipe-row[data-hid="t-device"]').first();
    if(await devRow.count()){
      await devRow.locator('.ting-info').click();
      await nextFrame();
      assert.equal(await page.evaluate(() => homeSelectIds().includes('t-device')), false, 'device calendar item cannot be selected');
    }

    // Re-rendering Home preserves selection state.
    await page.evaluate(() => render());
    await nextFrame();
    assert.equal(await page.evaluate(() => homeSelectActive()), true, 're-render keeps select mode active');
    assert.equal(await page.locator('#list .swipe-row[data-hid="h-read"].is-home-selected').count() > 0, true, 'selected class persists after re-render');

    // Escape exits multi-select cleanly.
    await page.keyboard.press('Escape');
    await nextFrame();
    assert.equal(await page.evaluate(() => homeSelectActive()), false, 'Escape exits multi-select');
    assert.equal(await page.locator('#home-select-bar').isVisible(), false, 'selection bar hides on exit');

    // ════════════════════════════════════════════════════════════════════════
    // PART 2: Open Bulk Edit from selection bar (Manual + Ask AI) & Needle edit
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(() => {
      homeSelectEnter('h-read');
      homeSelectToggle('t-inbox');
      homeSelectToggle('t-ics');
      homeSelectToggle('e-class');
    });
    await nextFrame();
    assert.equal(await page.locator('#home-select-count').textContent(), '4 selected');

    // Open Manual via Edit button -> lands directly on Step 2 Manual.
    await page.locator('#home-select-edit').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({ state:'visible' });
    assert.equal(await page.evaluate(() => bulkStep), 'change', 'Edit opens Bulk Edit directly at Step 2');
    assert.equal(await page.evaluate(() => bulkChangeMode), 'manual', 'Edit opens in Manual mode');
    assert.ok((await page.locator('#bulk-change-summary-text').textContent()).includes('4 selected'), 'summary bar shows selected count');

    // Closing with no pending changes closes silently and keeps home selection!
    await page.locator('#bulk-edit-close').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({ state:'hidden' });
    assert.equal(await page.evaluate(() => homeSelectActive()), true, 'closing without changes preserves Home selection');

    // Open Ask AI directly from selection bar!
    await page.locator('#home-select-ai').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({ state:'visible' });
    assert.equal(await page.evaluate(() => bulkChangeMode), 'ai', 'Ask AI opens Step 2 in Ask AI mode');
    assert.equal(await page.locator('#bulk-ai-panel').isVisible(), true);
    assert.equal(await page.locator('#bulk-ai-input').isVisible(), true);

    // Ask a multi-field bulk edit across mixed items (habit, task, ICS import, local event).
    await page.locator('#bulk-ai-input').fill('Make them 30 minutes, high priority, add topic focus, remove place work, due tomorrow');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && bulkAi.session && bulkAi.session.changes.length >= 4);

    const previewText = await page.locator('#bulk-ai-thread').textContent();
    assert.ok(previewText.includes('will change'), 'bulk preview shows how many items will change');
    assert.ok(previewText.includes('owned by calendar import') || previewText.includes('not a task'), 'bulk preview surfaces per-field skip reasons');
    const threadHeight = await page.evaluate(() => $('bulk-ai-thread').getBoundingClientRect().height);
    assert.ok(threadHeight > 80, `Ask AI thread renders full height instead of collapsing (got ${threadHeight}px)`);

    const diag = await page.evaluate(() => ({
      canSave:assistantFocusCanSave(bulkAi.session),
      unresolved:bulkAi.session.unresolved,
      pending:bulkAi.session.pendingFamilies,
      corr:bulkAi.session.correctionError,
      cont:bulkAi.session.continuationError,
      changes:bulkAi.session.changes.map(c => ({field:c.field, op:c.op, value:c.value, edits:c.collectionEdits})),
      preview:assistantFocusBulkPreview(bulkAi.session)
    }));
    assert.equal(diag.canSave, true, `bulk save ready: ${JSON.stringify({unresolved:diag.unresolved, pending:diag.pending, corr:diag.corr, cont:diag.cont, errors:diag.preview.errors, changing:diag.preview.changing, changes:diag.changes})}`);
    // Save to all applicable items!
    await page.locator('#bulk-ai-thread [data-focus-save]').click();
    await page.waitForFunction(() => {
      const read = load().find(h => h.hid === 'h-read');
      return read && read.durationMinutes === 30;
    });

    const afterSave = await page.evaluate(() => {
      const by = hid => load().find(h => h.hid === hid);
      return {
        read:by('h-read'),
        inbox:by('t-inbox'),
        inboxDueKey:dateKey(by('t-inbox').dueDate),
        ics:by('t-ics'),
        ev:by('e-class'),
        selectActive:homeSelectActive()
      };
    });
    assert.equal(afterSave.selectActive, false, 'saving bulk AI edit exits Home multi-select');
    assert.equal(afterSave.read.durationMinutes, 30, 'Read duration updated');
    assert.equal(afterSave.read.priority, 1, 'Read priority updated to high');
    assert.deepEqual(afterSave.read.topics.slice().sort(), ['focus', 'health'], 'Read kept existing topic health and added focus');
    assert.deepEqual(afterSave.read.locationIds, ['home'], 'Read kept unrelated place home');
    assert.equal(afterSave.inbox.durationMinutes, 30, 'Inbox duration updated');
    assert.deepEqual(afterSave.inbox.topics.slice().sort(), ['admin', 'focus'], 'Inbox kept admin and added focus');
    assert.deepEqual(afterSave.inbox.locationIds, [], 'Inbox had place work removed');
    assert.equal(afterSave.inboxDueKey, '2026-11-02', 'Inbox due date updated to tomorrow');
    assert.deepEqual(afterSave.ics.topics.slice().sort(), ['focus', 'work'], 'ICS item still got non-import-owned topic focus');
    assert.equal(afterSave.ev.durationMinutes, 30, 'Event duration updated');

    const toastClear = await page.evaluate(() => {
      const toast = $('action-toast').getBoundingClientRect();
      const dock = $('bulk-ai-dock').getBoundingClientRect();
      return { toastBottom:toast.bottom, dockTop:dock.top, hasInlineUndo:Boolean($('bulk-ai-thread').querySelector('[data-bulk-inline-undo]')) };
    });
    assert.ok(toastClear.toastBottom <= toastClear.dockTop + 2, `action toast clears Ask AI composer dock (${JSON.stringify(toastClear)})`);
    assert.equal(toastClear.hasInlineUndo, true, 'saved confirmation bubble includes inline Undo button');

    // Guarded field-level undo: make a newer manual edit to Read.priority, then click inline Undo!
    await page.evaluate(() => {
      const d = load();
      d.find(h => h.hid === 'h-read').priority = 0;
      save(d);
    });
    await page.locator('#bulk-ai-thread [data-bulk-inline-undo]').click();
    await nextFrame();
    const undoThreadText = await page.locator('#bulk-ai-thread').textContent();
    assert.ok(undoThreadText.includes('Undone'), 'undo updates Ask AI thread state to Undone');
    const afterUndo = await page.evaluate(() => {
      const by = hid => load().find(h => h.hid === hid);
      return { read:by('h-read'), inbox:by('t-inbox'), ics:by('t-ics') };
    });
    assert.equal(afterUndo.read.durationMinutes, 20, 'undo restores Read duration');
    assert.equal(afterUndo.read.priority, 0, 'guarded undo keeps newer manual edit to Read.priority');
    assert.deepEqual(afterUndo.read.topics, ['health'], 'undo restores Read topics');
    assert.deepEqual(afterUndo.inbox.locationIds, ['work'], 'undo restores Inbox places');
    assert.deepEqual(afterUndo.ics.topics, ['work'], 'undo restores ICS topics');

    // ════════════════════════════════════════════════════════════════════════
    // PART 3: Pure local question, drop chip, and handoff to manual editor
    // ════════════════════════════════════════════════════════════════════════
    await page.locator('#bulk-edit-close').click();
    await page.locator('#bulk-edit-sheet.open').waitFor({ state:'hidden' });
    await page.evaluate(() => {
      openBulkEditWithSelection(['h-read', 't-inbox'], { mode:'ai' });
    });
    await page.locator('#bulk-edit-sheet.open').waitFor({ state:'visible' });

    const callsBeforeQ = await page.evaluate(() => window.__aiCalls);
    await page.locator('#bulk-ai-input').fill('What is the duration?');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && $('bulk-ai-thread').textContent.includes('20'));
    const qText = await page.locator('#bulk-ai-thread').textContent();
    assert.ok(qText.includes('Read') && qText.includes('Inbox zero'), 'pure local question answers across selected items');

    // Stage two changes, drop one chip, then hand off remaining change to Manual editor!
    await page.locator('#bulk-ai-input').fill('Make them 45 minutes and pin them');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && bulkAi.session && bulkAi.session.changes.length === 2);
    await page.locator('#bulk-ai-thread [data-focus-drop="pinned"]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => bulkAi.session.changes.length), 1, 'drop chip removes only pinned');

    await page.locator('#bulk-ai-thread [data-focus-edit]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => bulkChangeMode), 'manual', 'Adjust manually switches Step 2 to Manual mode');
    const handoffDuration = await page.evaluate(() => {
      const p = bulkPending.find(x => x.id === 'duration');
      return p ? { op:p.op, value:p.value } : null;
    });
    assert.deepEqual(handoffDuration, { op:'set', value:45 }, 'staged AI duration copied into manual bulkPending');
    assert.equal(await page.locator('#bulk-edit-rows [data-bulk-op-row="duration"].is-changed').count(), 1, 'handed-off manual row is highlighted as changed');
    const handoffInView = await page.evaluate(() => {
      const scroller = $('bulk-edit-sheet').querySelector('.bulk-edit-scroll').getBoundingClientRect();
      const row = $('bulk-edit-rows').querySelector('[data-bulk-op-row="duration"]').getBoundingClientRect();
      return row.top >= scroller.top - 2 && row.bottom <= scroller.bottom + 2;
    });
    assert.equal(handoffInView, true, 'handed-off manual row is scrolled into view');

    // Discard manual pending and switch back to Ask AI.
    await page.evaluate(() => { bulkPending = []; setBulkChangeMode('ai'); });

    // ════════════════════════════════════════════════════════════════════════
    // PART 4: Bulk item actions (Log, Plan, Delete) + atomic batch undo
    // ════════════════════════════════════════════════════════════════════════
    await page.locator('#bulk-ai-input').fill('Mark them done');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && bulkAi.session && (bulkAi.session.itemActions || []).length === 1);
    await page.locator('#bulk-ai-thread [data-focus-choice="item-action"]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 'h-read').logs || []).length), 1, 'bulk log logged Read');
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 't-inbox').logs || []).length), 1, 'bulk log completed Inbox zero');
    await page.locator('#action-undo').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 'h-read').logs || []).length), 0, 'bulk log undo reverted Read');
    assert.equal(await page.evaluate(() => (load().find(h => h.hid === 't-inbox').logs || []).length), 0, 'bulk log undo reverted Inbox zero');

    await page.locator('#bulk-ai-input').fill('Plan them for tomorrow');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && bulkAi.session && (bulkAi.session.itemActions || []).length === 1);
    await page.locator('#bulk-ai-thread [data-focus-choice="item-action"]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => plannedLogs(load().find(h => h.hid === 'h-read').logs).length), 1, 'bulk plan added plan to Read');
    assert.equal(await page.evaluate(() => plannedLogs(load().find(h => h.hid === 't-inbox').logs).length), 1, 'bulk plan added plan to Inbox zero');
    await page.locator('#action-undo').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => plannedLogs(load().find(h => h.hid === 'h-read').logs).length), 0, 'bulk plan undo removed Read plan');

    await page.locator('#bulk-ai-input').fill('Delete all selected items');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && bulkAi.session && (bulkAi.session.itemActions || []).length === 1);
    await page.locator('#bulk-ai-thread [data-focus-choice="item-action"]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => Boolean(load().find(h => h.hid === 'h-read'))), false, 'bulk delete removed Read');
    assert.equal(await page.evaluate(() => Boolean(load().find(h => h.hid === 't-inbox'))), false, 'bulk delete removed Inbox zero');
    await page.locator('#action-undo').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => Boolean(load().find(h => h.hid === 'h-read'))), true, 'bulk delete undo restored Read');
    assert.equal(await page.evaluate(() => Boolean(load().find(h => h.hid === 't-inbox'))), true, 'bulk delete undo restored Inbox zero');
    assert.equal(await page.evaluate(() => bulkSelected.size), 2, 'undoing bulk delete restores selection in open Bulk Edit sheet');
    assert.equal(await page.locator('#bulk-ai-input').isDisabled(), false, 'undoing bulk delete re-enables Ask AI composer');

    // ════════════════════════════════════════════════════════════════════════
    // PART 5: Non-Needle provider (Ollama) + Phone keyboard layout
    // ════════════════════════════════════════════════════════════════════════
    await page.evaluate(() => {
      updateSortSetting({ localAssistantProvider:'ollama' });
      openBulkEditWithSelection(['h-read', 'h-stretch'], { mode:'ai' });
      window.__realRunTurn = runAssistantTurn;
      runAssistantTurn = async (text, opts) => {
        const session = opts.session;
        window.__seenBulkHids = session.bulkSelectedHids ? session.bulkSelectedHids.slice() : [];
        const data = load();
        const settings = loadSortSettings();
        const now = Date.now();
        const catalog = assistantCatalog(data, settings, now);
        const applied = assistantApplyItems({ action:'edit', durationMinutes:35 }, session, { data, settings, catalog, now });
        return { type:'preview', summary:`Set duration to 35 min on ${applied.drafts.length} items.`, drafts:applied.drafts };
      };
    });
    await page.locator('#bulk-ai-input').fill('Set duration to 35 minutes');
    await page.locator('#bulk-ai-send').click();
    await page.waitForFunction(() => !bulkAi.busy && document.querySelector('[data-bulk-general-confirm]'));
    assert.deepEqual(await page.evaluate(() => window.__seenBulkHids.sort()), ['h-read', 'h-stretch'], 'non-Needle session pre-scoped to selected hids');
    await page.locator('[data-bulk-general-confirm]').click();
    await nextFrame();
    assert.equal(await page.evaluate(() => load().find(h => h.hid === 'h-read').durationMinutes), 35, 'non-Needle confirm saved Read');
    assert.equal(await page.evaluate(() => load().find(h => h.hid === 'h-stretch').durationMinutes), 35, 'non-Needle confirm saved Stretch');

    // Phone keyboard shrink keeps Bulk AI composer visible above keyboard.
    await page.locator('#bulk-ai-input').focus();
    await page.evaluate(() => {
      visualViewport.height = 477;
      visualViewport.offsetTop = 24;
      visualViewport.dispatchEvent(new Event('resize'));
    });
    await nextFrame();
    const kbGeom = await page.evaluate(() => ({
      input:$('bulk-ai-input').getBoundingClientRect().toJSON(),
      send:$('bulk-ai-send').getBoundingClientRect().toJSON(),
      head:$('bulk-edit-title').getBoundingClientRect().toJSON()
    }));
    assert.ok(kbGeom.head.top >= 24, 'Bulk AI header stays inside panned viewport');
    assert.ok(kbGeom.input.bottom <= 501 && kbGeom.send.bottom <= 501, 'Bulk AI composer and send stay above keyboard');

    assert.deepEqual(errors, [], `No page errors: ${errors.join('; ')}`);
    console.log('bulk-select-assistant-test: PASS');
  } finally {
    await browser.close();
  }
})();
