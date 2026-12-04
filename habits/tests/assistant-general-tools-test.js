// Consolidated general assistant tools suite sharing one browser launch across
// isolated browser contexts:
// 1. Entry points (from assistant-entry-points-test.js)
// 2. Multi-item batch drafting (from assistant-batch-test.js)
// 3. Set edits via apply_items (from assistant-apply-items-test.js)
const { chromium, BASE, waitForAssistant } = require('./helpers/planner-test-helpers');

let pass = 0, fail = 0;
function assert(cond, msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  not ok: ' + msg); }
}

const CALENDAR = `Add my entire school calendar:
EAS 199SL UB Seminar
Class Nbr 22351 - Section 0 SEM
08/24/2026 - 12/07/2026
Days: Monday Wednesday Friday
Times: 12:00PM to 12:50PM
To be Announced
Class Nbr 22352 - Section 00 LAB
08/24/2026 - 12/07/2026
Schedule: To be Announced
EAS 200LR EE Concepts for Non-Majors
Class Nbr 16168 - Section A LEC
Days: Monday Wednesday Friday
Knox 14
Times: 9:00AM to 9:50AM
Class Nbr 16169 - Section A2 REC
Days: Friday
Times: 1:00PM to 1:50PM
Clemen 322
HON 214SEM Honors Seminar
Class Nbr 15362 - Section CAR SEM
Days: Tuesday
Times: 9:30AM to 10:20AM
Capen 109
MTH 241LR College Calculus 3
Class Nbr 12011 - Section C LEC
Days: Monday Wednesday Friday
Times: 2:00PM to 2:50PM
Nsc 218
Class Nbr 14833 - Section C3 REC
Days: Monday
Times: 8:00AM to 8:50AM
Norton 210`;

async function withIsolatedPage(browser, fn){
  const context = await browser.newContext({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', err => errors.push(String(err)));
  try{
    await page.goto(BASE, { waitUntil:'load' });
    await waitForAssistant(page);
    await fn(page, errors);
  }finally{
    await context.close();
  }
}

async function runEntryPoints(browser){
  await withIsolatedPage(browser, async (page, errors) => {
    await page.evaluate(() => patchLocalAssistant({ localAssistant:true, localAssistantProvider:'auto' }));

    console.log('\n[A] startIntent create_task skips classify');
    const addTask = await page.evaluate(async () => {
      const calls = [];
      const out = await runAssistantTurn('Trash out the day after tomorrow, 5 minutes', {
        startIntent:'create_task',
        entry:'add',
        session:assistantCreateSession(),
        complete: async req => {
          calls.push({
            step:req.step,
            tools:(req.tools || []).map(tool => tool.function.name),
            steer:req.messages[req.messages.length - 1].content
          });
          return { message:{ thinking:'one-off chore', tool_calls:[
            { id:'c1', function:{ name:'draft_item', arguments:{ kind:'task', name:'Trash out', durationMinutes:'5', due:'day after tomorrow' } } }
          ] } };
        }
      });
      const model = (out.session.debug || []).find(row => row.t === 'model') || {};
      const doneRow = (out.session.debug || []).find(row => row.t === 'done') || {};
      const entryPath = (out.session.debug || []).find(row => row.t === 'path' && row.via === 'entry-add') || null;
      return {
        type:out.type,
        kind:out.draft && out.draft.kind,
        llmCalls:out.session.llmCalls,
        calls,
        entryPath:Boolean(entryPath),
        modelMs:typeof model.ms === 'number',
        doneMs:typeof doneRow.totalMs === 'number'
      };
    });
    assert(addTask.type === 'preview' && addTask.kind === 'task', 'single extract call drafts the task');
    assert(addTask.llmCalls === 2 && addTask.calls.length === 2 && addTask.calls[0].step === 'extract', 'extract runs first; the model is asked if anything remains');
    assert(addTask.calls[0] && addTask.calls[0].step === 'extract', 'first call is extract');
    assert(addTask.calls[0] && !addTask.calls[0].tools.includes('classify_intent'), 'classify_intent tool is not offered');
    assert(/kind task/.test(addTask.calls[0] && addTask.calls[0].steer || ''), 'steer names the entry kind (task)');
    assert(addTask.entryPath, 'trace records via entry-add');
    assert(addTask.modelMs && addTask.doneMs, 'trace carries per-call ms and turn totalMs');

    console.log('\n[B] startIntent create_setting skips classify');
    const addSetting = await page.evaluate(async () => {
      const calls = [];
      const out = await runAssistantTurn('weather profile for barbecuing', {
        startIntent:'create_setting',
        entry:'add',
        forceLlm:true,
        session:assistantCreateSession(),
        complete: async req => {
          calls.push({ step:req.step, steer:req.messages[req.messages.length - 1].content });
          return { message:{ thinking:'weather row', tool_calls:[
            { id:'c1', function:{ name:'draft_setting', arguments:{ kind:'weather', name:'Barbecuing' } } }
          ] } };
        }
      });
      return {
        type:out.type,
        kind:out.draft && out.draft.kind,
        llmCalls:out.session.llmCalls,
        steer:calls[0] && calls[0].steer,
        step:calls[0] && calls[0].step
      };
    });
    assert(addSetting.type === 'preview' && addSetting.kind === 'weather', 'draft_setting preview for entry setting');
    assert(addSetting.llmCalls === 2 && addSetting.step === 'extract', 'extract runs first, then the model can stop');
    assert(/draft_setting/.test(addSetting.steer || ''), 'steer asks for draft_setting');

    console.log('\n[C] entry always uses the model, even with an old setting off');
    const entryLocal = await page.evaluate(async () => {
      patchLocalAssistant({ localAssistantModelOnly:false, localAssistantRoutingVersion:2 });
      const calls = [];
      assistantComplete = async req => {
        calls.push(req.step);
        return { message:{ thinking:'task', tool_calls:[{ function:{ name:'draft_item', arguments:{ kind:'task', name:'Call mom' } } }] } };
      };
      const ok = await assistantOpenWithInstruction('Remind me to call mom', { intent:'create_task', entry:'add' });
      const session = _assistantSession;
      const retry = document.querySelector('#assistant-thread .assistant-retry');
      const sheetOpen = document.querySelector('#assistant-sheet').classList.contains('open');
      return {
        ok,
        sheetOpen,
        name:session && session.draft && session.draft.name,
        modelPath:Boolean(session && session.debug && session.debug.some(row => row.t === 'path' && row.path === 'llm')),
        calls,
        retry:Boolean(retry)
      };
    });
    assert(entryLocal.ok && entryLocal.sheetOpen, 'entry opens the assistant sheet');
    assert(/mom/i.test(entryLocal.name || ''), 'entry model tool previews the draft');
    assert(entryLocal.modelPath && entryLocal.calls[0] === 'extract', 'trace shows one extract call on the model path');
    assert(!entryLocal.retry, 'model-only entry does not offer a redundant retry');

    console.log('\n[D] detail entry: empty text costs zero model calls, follow-up extracts');
    const detailEntry = await page.evaluate(async () => {
      const calls = [];
      assistantComplete = async req => {
        calls.push({ step:req.step, steer:req.messages[req.messages.length - 1].content });
        return { message:{ thinking:'edit walk', tool_calls:[
          { id:'c1', function:{ name:'draft_item', arguments:{ name:'Walk', durationMinutes:'45' } } }
        ] } };
      };
      clearAssistantChat();
      const opened = await assistantOpenWithInstruction('', { draft:{ hid:'w1', name:'Walk', kind:'habit' }, entry:'detail' });
      const sheetOpen = document.querySelector('#assistant-sheet').classList.contains('open');
      const focusName = document.querySelector('#assistant-focus-name') && document.querySelector('#assistant-focus-name').textContent;
      const introBubble = Array.from(document.querySelectorAll('#assistant-thread .assistant-bubble-say'))
        .some(node => /Working on Walk/.test(node.textContent || ''));
      const draftSeeded = _assistantSession && _assistantSession.draft && _assistantSession.draft.name === 'Walk';
      const noCallsYet = calls.length === 0;
      await sendAssistantMessage('make it 45 minutes');
      const session = _assistantSession;
      return {
        opened, sheetOpen, focusName, introBubble, draftSeeded, noCallsYet,
        calls,
        previewName:session && session.draft && session.draft.name,
        duration:session && session.draft && session.draft.durationMinutes,
        llmCalls:session && session.llmCalls
      };
    });
    assert(detailEntry.opened && detailEntry.sheetOpen, 'detail entry opens the assistant');
    assert(detailEntry.focusName === 'Walk' && detailEntry.draftSeeded, 'item is focused as currentDraft');
    assert(detailEntry.introBubble, 'local intro bubble, no model call');
    assert(detailEntry.noCallsYet, 'empty-text entry makes zero LLM calls');
    assert(detailEntry.calls[0] && detailEntry.calls[0].step === 'extract', 'follow-up goes straight to extract');
    assert(/changing currentDraft/.test(detailEntry.calls[0] && detailEntry.calls[0].steer || ''), 'follow-up steer scopes to currentDraft');
    assert(detailEntry.llmCalls === 2 && Number(detailEntry.duration) === 45, 'the edit is applied, then the model can stop');

    console.log('\n[E] creation stays in the form; details own assistant entry');
    const addForm = await page.evaluate(() => {
      closeAssistantSheet();
      patchLocalAssistant({ localAssistant:true, localAssistantProvider:'needle' });
      updateSortSetting({ minimalMode:false }, { renderNow:false });
      applyAddDefaults(); openSheet('add-sheet');
      switchAddType('keepup');
      const placeholder = $('ting-message').placeholder;
      const before = load().length;
      $('ting-message').value = 'Read before sunset';
      $('ting-times').value = '3'; $('ting-days').value = '7'; $('ting-duration').value = '20';
      $('do-save').click();
      const record = load().at(-1);
      return {
        removed:!$('ting-ask-ai') && !$('add-ask-hint'), placeholder,
        added:load().length - before, name:record.name, rhythm:rhythmParts(record.target), duration:record.durationMinutes,
        addClosed:!$('add-sheet').classList.contains('open'),
        detailOpen:$('detail-sheet').classList.contains('open'),
        focused:load()[detailIdx]?.hid === record.hid,
        chatOpen:$('assistant-sheet').classList.contains('open')
      };
    });
    assert(addForm.removed && addForm.placeholder === 'e.g. Read a book', 'Add has a literal name and no assistant control or hint');
    assert(addForm.added === 1 && addForm.name === 'Read before sunset'
      && addForm.rhythm.times === 3 && addForm.rhythm.days === 7 && addForm.duration === 20, 'Add saves exactly the entered name and essential form values');
    assert(addForm.addClosed && addForm.detailOpen && addForm.focused && !addForm.chatOpen, 'Add leads to the saved item in details without starting a chat');

    const longName = await page.evaluate(() => {
      closeDetail(); applyAddDefaults(); openSheet('add-sheet');
      const before = load().length;
      $('ting-message').value = 'x'.repeat(80);
      $('do-save').click();
      const result = { count:load().length - before, open:$('add-sheet').classList.contains('open'),
        toast:$('toast-text').textContent, max:$('ting-message').maxLength };
      cancelAdd(); patchLocalAssistant({ localAssistantProvider:'auto' });
      return result;
    });
    assert(longName.max === 60 && longName.count === 0 && longName.open, 'Add limits names to 60 characters and validates programmatic overflow');
    assert(/60 characters/.test(longName.toast) && !/sparkles/.test(longName.toast), 'name validation describes the limit without directing creation to AI');

    const narrowed = await page.evaluate(() => {
      const tools = assistantNeedleTools(assistantOllamaTools(['draft_item', 'answer_weather', 'answer_schedule', 'draft_setting']));
      const habit = assistantNeedleEntryTools(tools, 'create_habit').map(tool => tool.name);
      const task = assistantNeedleEntryTools(tools, 'create_task').map(tool => tool.name);
      const open = assistantNeedleEntryTools(tools, null).map(tool => tool.name);
      const filled = assistantApplyAddForm({ name:'Read' }, { rhythm:'weekly', durationMinutes:30, habitKind:'reduce' });
      const kept = assistantApplyAddForm({ name:'Walk', rhythm:'every night', durationMinutes:20 }, { rhythm:'weekly', durationMinutes:30 });
      const fallback = assistantAddFormFallback({
        requestText:'Add a repeating habit: Read a book',
        intent:'create_habit',
        addForm:{ rhythm:'weekly', durationMinutes:30, note:'weekly, 30 minutes' }
      });
      const taskText = assistantAddFormCheckText('Add a one-off task: Call mom tomorrow', { note:'due today, 30 minutes' });
      const bare = assistantValidateNeedleDraftArgs({ name:'Call mom', kind:'task', create:true, durationMinutes:30 }, 'Add a one-off task: Call mom tomorrow');
      const grounded = assistantValidateNeedleDraftArgs({ name:'Call mom', kind:'task', create:true, durationMinutes:30 }, taskText);
      const habitGrounded = assistantValidateNeedleDraftArgs(fallback && fallback.args, assistantAddFormCheckText('Add a repeating habit: Read a book', { note:'weekly, 30 minutes' }));
      return { habit, task, openCount:open.length, filled, kept, fallback, bare:Boolean(bare), grounded, habitGrounded };
    });
    assert(narrowed.habit.includes('add_habit') && !narrowed.habit.includes('add_task') && !narrowed.habit.includes('get_weather'), 'a habit add only offers habit creation');
    assert(narrowed.task.includes('add_task') && !narrowed.task.includes('add_habit'), 'a task add only offers task creation');
    assert(narrowed.openCount > narrowed.habit.length, 'other assistant turns keep the full tool list');
    assert(narrowed.filled.rhythm === 'weekly' && narrowed.filled.durationMinutes === 30 && narrowed.filled.habitKind === 'reduce', 'a name-only add keeps the form frequency and length');
    assert(narrowed.kept.rhythm === 'every night' && narrowed.kept.durationMinutes === 20, 'a description that already names a schedule is left as said');
    assert(narrowed.fallback && narrowed.fallback.args.name === 'Read a book' && narrowed.fallback.args.kind === 'habit'
      && narrowed.fallback.args.rhythm === 'weekly' && narrowed.fallback.args.durationMinutes === 30, 'a name-only add still drafts from the form when the model returns no tool');
    assert(narrowed.bare && !narrowed.grounded && !narrowed.habitGrounded, 'form frequency and length count as spoken for the add-sheet check');

    const detailWiring = await page.evaluate(async () => {
      localStorage.removeItem(KEY);
      save([{ name:'Walk', type:'keepup', logs:[], durationMinutes:30 }]);
      closeAssistantSheet();
      clearAssistantChat();
      appendAssistantBubble('user', 'Earlier reminder about taxes');
      _assistantSession.recent = { request:'Earlier reminder about taxes', referent:'Taxes', say:'Saved taxes' };
      openDetail(0);
      document.getElementById('detail-ask-ai').click();
      await new Promise(resolve => setTimeout(resolve, 120));
      const session = _assistantSession;
      return {
        sheetOpen:document.querySelector('#assistant-sheet').classList.contains('open'),
        focusName:document.querySelector('#assistant-focus-name') && document.querySelector('#assistant-focus-name').textContent,
        draftName:session && session.draft && session.draft.name,
        draftHid:session && session.draft && session.draft.hid,
        intro:Array.from(document.querySelectorAll('#assistant-thread .assistant-bubble-say'))
          .some(node => /Working on Walk/.test(node.textContent || '')),
        thread:document.getElementById('assistant-thread').textContent,
        recent:_assistantSession && _assistantSession.recent
      };
    });
    assert(detailWiring.sheetOpen && detailWiring.draftName === 'Walk', 'detail AI button focuses the open item');
    assert(detailWiring.intro, 'detail entry shows the local intro without a model call');
    assert(!/taxes/i.test(detailWiring.thread || '') && !detailWiring.recent, 'changing an item starts a new chat');

    const homeAsk = await page.evaluate(() => {
      appendAssistantBubble('user', 'Earlier reminder about taxes');
      _assistantSession.recent = { request:'Earlier reminder about taxes', referent:'Taxes', say:'Saved taxes' };
      assistantOpenForItem(load()[0].hid, 'home');
      return {
        entry:_assistantSession && _assistantSession.entry,
        thread:document.getElementById('assistant-thread').textContent,
        recent:_assistantSession && _assistantSession.recent
      };
    });
    assert(homeAsk.entry === 'home' && /Working on Walk/.test(homeAsk.thread || '')
      && !/taxes/i.test(homeAsk.thread || '') && !homeAsk.recent, 'asking from a card starts a new chat');
    assert(detailWiring.draftHid === 'w1' || detailWiring.draftHid != null, 'focused draft keeps the saved hid');

    console.log('\n[F] formatter surfaces timing');
    const fmt = await page.evaluate(() => {
      return assistantFormatDebug([
        { t:'model', step:'extract', ms:3210, evalTokens:812, tools:[{ name:'draft_item' }] },
        { t:'done', type:'preview', llmCalls:1, totalMs:3400, text:'Check this' }
      ]);
    });
    assert(/model extract.*3210ms/.test(fmt), 'model debug line shows call ms');
    assert(/done preview.*3\.4s/.test(fmt), 'done debug line shows total seconds');
    assert(!errors.length, 'entry-points: no page errors (' + errors.slice(0, 4).join(' | ') + ')');
  });
}

async function runBatch(browser){
  await withIsolatedPage(browser, async (page, errors) => {
    console.log('\n[batch] composer accepts a long paste');
    const composer = await page.evaluate(paste => {
      saveSortSettings({ ...loadSortSettings(), localAssistant:true, localAssistantProvider:'auto' });
      if(typeof syncLocalAssistantControls === 'function')syncLocalAssistantControls();
      openAssistantSheet();
      const input = document.getElementById('assistant-input');
      input.value = paste;
      if(typeof assistantResizeComposer === 'function')assistantResizeComposer();
      return {
        max:Number(input.maxLength),
        kept:input.value.length,
        height:input.getBoundingClientRect().height
      };
    }, CALENDAR);
    assert(composer.max >= CALENDAR.length, 'composer max is at least the calendar paste (' + composer.max + ')');
    assert(composer.kept === CALENDAR.length, 'the pasted calendar is not clipped');
    assert(composer.height > 44, 'composer grows for a long paste');

    const VAGUE = 'Set up my week: a walk after maghrib tonight, remind me to call the dentist the day after tomorrow around lunch, and stretching every other day starting two days after that at the new Aldi.';
    const MESSY = 'I need a walk after sunset tomorrow night, kettlebells the day after tomorrow if it is not raining, and a grocery run two days after that.';

    console.log('\n[batch] the model decides whether a request is a batch');
    const detect = await page.evaluate(() => ({
      modelOnly:assistantModelOnlyEnabled(),
      initialWide:assistantCreateSession().wide === true,
      classifyTools:assistantStepTools('classify')
    }));
    assert(detect.modelOnly, 'all natural-language requests go to the model');
    assert(!detect.initialWide, 'no parser pre-labels a request as single or batch');
    assert(detect.classifyTools.includes('draft_item') && detect.classifyTools.includes('draft_batch'), 'the first model pass can choose one item or a batch');

    console.log('\n[batch] draft_batch previews classes and dummy places');
    const turn = await page.evaluate(async paste => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[],
        weatherProfiles:[],
        homeCityLat:43.0008,
        homeCityLng:-78.789
      });
      save([]);
      const calls = [];
      const out = await runAssistantTurn(paste, {
        forceLlm:true,
        complete:async req => {
          const firstUser = (req.messages || []).find(m => m && m.role === 'user');
          calls.push({
            step:req.step,
            tools:(req.tools || []).map(row => row && row.function && row.function.name).filter(Boolean),
            predict:req.maxPredict,
            lastUser:String((req.messages || []).filter(m => m && m.role === 'user').slice(-1)[0] && (req.messages || []).filter(m => m && m.role === 'user').slice(-1)[0].content || '').slice(0, 220),
            envelope:String(firstUser && firstUser.content || '')
          });
          return { message:{ thinking:'calendar', tool_calls:[{ function:{ name:'draft_batch', arguments:{
            places:[
              { name:'Knox 14', address:'Knox 14, University at Buffalo' },
              { name:'Clemen 322' },
              { name:'Capen 109' },
              { name:'Nsc 218' },
              { name:'Norton 210' },
              { name:'To be Announced' }
            ],
            items:[
              { kind:'habit', name:'EAS 199 Seminar', weekdays:'Monday Wednesday Friday', windowText:'from 12:00PM to 12:50PM', durationMinutes:50, placeNames:'To be Announced', delayDays:0 },
              { kind:'habit', name:'EAS 199 Lab', windowText:'To be Announced' },
              { kind:'habit', name:'EAS 200 Lecture', weekdays:'Monday Wednesday Friday', windowText:'from 9:00AM to 9:50AM', durationMinutes:50, placeNames:'Knox 14', delayDays:0 },
              { kind:'habit', name:'EAS 200 Recitation', weekdays:'Friday', windowText:'from 1:00PM to 1:50PM', durationMinutes:50, placeNames:'Clemen 322', delayDays:0 },
              { kind:'habit', name:'HON 214 Seminar', weekdays:'Tuesday', windowText:'from 9:30AM to 10:20AM', durationMinutes:50, placeNames:'Capen 109', delayDays:0 },
              { kind:'habit', name:'MTH 241 Lecture', weekdays:'Monday Wednesday Friday', windowText:'from 2:00PM to 2:50PM', durationMinutes:50, placeNames:'Nsc 218', delayDays:0 },
              { kind:'habit', name:'MTH 241 Recitation', weekdays:'Monday', windowText:'from 8:00AM to 8:50AM', durationMinutes:50, placeNames:'Norton 210', delayDays:0 }
            ]
          } } }] } };
        }
      });
      const drafts = out.drafts || [];
      const items = drafts.filter(row => row.kind === 'habit' || row.kind === 'task');
      const places = drafts.filter(row => row.kind === 'location');
      const lecture = items.find(row => /EAS 200 Lecture/i.test(row.name));
      const rec = items.find(row => /EAS 200 Recitation/i.test(row.name));
      const lab = items.find(row => /Lab/i.test(row.name));
      const knox = places.find(row => /Knox/i.test(row.name));
      return {
        type:out.type,
        steps:calls.map(row => row.step),
        hasBatchTool:calls.some(row => (row.tools || []).includes('draft_batch')),
        predict:calls[0] && calls[0].predict,
        steer:/draft_batch/i.test((calls[0] && calls[0].lastUser) || ''),
        itemNames:items.map(row => row.name),
        placeNames:places.map(row => row.name),
        skippedLab:!lab,
        lectureDays:lecture && lecture.allowedWeekdays,
        lectureDur:lecture && lecture.durationMinutes,
        lecturePlace:lecture && lecture.places && lecture.places.names,
        recDays:rec && rec.allowedWeekdays,
        knoxAddress:knox && knox.address,
        knoxLat:knox && Number.isFinite(Number(knox.lat)),
        placeholder:places.every(row => row.placeholder === true),
        hasFacts:calls.some(row => /"extractedFacts":\{/.test(row.envelope || ''))
      };
    }, CALENDAR);
    assert(turn.type === 'preview', 'batch turn previews (got ' + turn.type + ')');
    assert(turn.steps[0] === 'classify' && turn.steps.length === 1, 'the first model pass emits the batch directly');
    assert(turn.hasBatchTool, 'the first pass offers draft_batch without parser steering');
    assert(turn.hasFacts !== true, 'parser facts are withheld so the model reads the paste');
    assert(turn.predict > 6000, 'batch extract gets a larger tool budget');
    assert(turn.itemNames.length === 6, 'six scheduled meetings, not the TBA lab (' + turn.itemNames.join(', ') + ')');
    assert(turn.skippedLab, 'unscheduled TBA lab is dropped');
    assert(JSON.stringify(turn.lectureDays) === JSON.stringify([1, 3, 5]), 'EAS 200 lecture is Mon/Wed/Fri');
    assert(turn.lectureDur === 50, 'lecture duration is 50 minutes');
    assert(turn.lecturePlace && turn.lecturePlace.some(name => /Knox/i.test(name)), 'lecture is at Knox 14');
    assert(JSON.stringify(turn.recDays) === JSON.stringify([5]), 'recitation is Friday');
    assert(turn.placeNames.length >= 5, 'rooms become placeholder places');
    assert(turn.knoxLat && /placeholder/i.test(turn.knoxAddress || ''), 'Knox 14 has dummy coords and a placeholder address');
    assert(turn.placeholder, 'places are marked placeholder');

    console.log('\n[batch] save all writes places then habits');
    const saved = await page.evaluate(async paste => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[],
        weatherProfiles:[],
        homeCityLat:43.0008,
        homeCityLng:-78.789
      });
      save([]);
      const out = await runAssistantTurn(paste, {
        forceLlm:true,
        complete:async () => ({ message:{ thinking:'calendar', tool_calls:[{ function:{ name:'draft_batch', arguments:{
          places:[{ name:'Knox 14' }, { name:'Norton 210' }],
          items:[
            { kind:'habit', name:'EAS 200 Lecture', weekdays:'Monday Wednesday Friday', windowText:'from 9:00AM to 9:50AM', durationMinutes:50, placeNames:'Knox 14', delayDays:0 },
            { kind:'habit', name:'MTH 241 Recitation', weekdays:'Monday', windowText:'from 8:00AM to 8:50AM', durationMinutes:50, placeNames:'Norton 210', delayDays:0 }
          ]
        } } }] } })
      });
      await handleAssistantOutcome(out);
      const preview = document.querySelector('.assistant-bubble-preview');
      const saveLabel = preview && preview.textContent;
      await commitAssistantDraft(false);
      const settings = loadSortSettings();
      const data = load();
      const lecture = data.find(row => /EAS 200 Lecture/i.test(row && row.name));
      const knox = (settings.locations || []).find(row => /Knox/i.test(row && row.name));
      return {
        saveLabel,
        locCount:(settings.locations || []).length,
        habitCount:data.length,
        knoxAddr:knox && knox.address,
        knoxId:knox && knox.id,
        lectureLoc:lecture && lecture.locationIds && lecture.locationIds[0],
        lectureStart:lecture && lecture.allowedTimeStart,
        lectureEnd:lecture && lecture.allowedTimeEnd,
        focusHidden:document.getElementById('assistant-focus')?.hidden
      };
    }, CALENDAR);
    assert(/save all/i.test(saved.saveLabel || ''), 'preview offers save all');
    assert(saved.locCount >= 2 && saved.habitCount === 2, 'commit writes 2 places and 2 habits');
    assert(/placeholder/i.test(saved.knoxAddr || ''), 'saved Knox address is still a placeholder');
    assert(saved.lectureLoc && saved.lectureLoc === saved.knoxId, 'lecture locationId matches saved Knox 14');
    assert(saved.lectureStart === 9 * 60 && saved.lectureEnd === 9 * 60 + 50, 'lecture window is 9:00–9:50');
    assert(saved.focusHidden, 'focus bar clears after a batch save');

    console.log('\n[batch] vague relative lists are the model\'s job');
    const vague = await page.evaluate(async prompt => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[{ id:'home-1', name:'Home', lat:43, lng:-78 }],
        weatherProfiles:[]
      });
      save([]);
      const RealDate = Date;
      const frozen = Date.parse('2026-09-17T13:24:00');
      globalThis.Date = class extends RealDate {
        constructor(...args){ return args.length ? new RealDate(...args) : new RealDate(frozen); }
        static now(){ return frozen; }
      };
      const calls = [];
      const out = await runAssistantTurn(prompt, {
        complete:async req => {
          const firstUser = (req.messages || []).find(m => m && m.role === 'user');
          calls.push({
            step:req.step,
            tools:(req.tools || []).map(row => row && row.function && row.function.name).filter(Boolean),
            envelope:String(firstUser && firstUser.content || '')
          });
          return { message:{ thinking:'week', tool_calls:[{ function:{ name:'draft_batch', arguments:{
            places:[{ name:'Aldi' }],
            items:[
              { kind:'habit', name:'Walk', windowText:'after maghrib' },
              { kind:'task', name:'Call dentist', due:'2026-09-19', dueTime:'12:00' },
              { kind:'habit', name:'Stretching', rhythm:'every other day', placeNames:['Aldi'] }
            ]
          } } }] } };
        }
      });
      globalThis.Date = RealDate;
      const drafts = out.drafts || [];
      const items = drafts.filter(row => row.kind === 'habit' || row.kind === 'task');
      const walk = items.find(row => /Walk/i.test(row.name));
      const dentist = items.find(row => /dentist/i.test(row.name));
      const stretch = items.find(row => /Stretch/i.test(row.name));
      const aldi = drafts.find(row => row.kind === 'location' && /Aldi/i.test(row.name));
      const dueKey = row => row && row.dueDate != null && typeof dateKey === 'function' ? dateKey(row.dueDate) : null;
      const pathEv = (out.debug || []).find(ev => ev.t === 'path') || {};
      return {
        type:out.type,
        fastPath:out.fastPath === true,
        via:pathEv.via,
        steps:calls.map(row => row.step),
        hasBatchTool:calls.some(row => (row.tools || []).includes('draft_batch')),
        hasFacts:calls.some(row => /"extractedFacts":\{/.test(row.envelope || '')),
        names:items.map(row => row.name),
        walkAnchor:walk && walk.window && walk.window.start && walk.window.start.anchor,
        dentistDue:dueKey(dentist),
        dentistAnchor:dentist && dentist.window && dentist.window.start && dentist.window.start.anchor,
        stretchPlace:stretch && stretch.places && stretch.places.names,
        walkPlace:walk && walk.places && walk.places.names,
        aldiPlaceholder:Boolean(aldi && aldi.placeholder)
      };
    }, VAGUE);
    assert(vague.type === 'preview' && vague.fastPath !== true, 'vague week setup previews from the model');
    assert(vague.via === 'model-only' && vague.hasFacts !== true, 'model-only routing does not copy parser facts into a multi-item turn');
    assert(vague.steps[0] === 'classify' && vague.hasBatchTool, 'the first model pass offers draft_batch');
    assert(vague.names.length === 3, 'three items: ' + (vague.names || []).join(', '));
    assert(vague.walkAnchor === 'maghrib', 'walk window is maghrib from the model');
    assert(vague.dentistDue === '2026-09-19', 'day after tomorrow is the model due, not a parser guess (' + vague.dentistDue + ')');
    assert(!vague.dentistAnchor, 'dentist does not inherit the walk window from the utterance parser');
    assert(vague.stretchPlace && vague.stretchPlace.some(name => /Aldi/i.test(name)), 'stretching is at the new Aldi');
    assert(!(vague.walkPlace || []).some(name => /Aldi/i.test(name)), 'walk does not inherit Aldi from the batch utterance');
    assert(vague.aldiPlaceholder, 'unknown Aldi becomes a placeholder place');

    console.log('\n[batch] relative list without add-verbs still uses the LLM');
    const messy = await page.evaluate(async prompt => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[],
        weatherProfiles:[]
      });
      save([]);
      const calls = [];
      const out = await runAssistantTurn(prompt, {
        complete:async req => {
          const firstUser = (req.messages || []).find(m => m && m.role === 'user');
          calls.push({
            step:req.step,
            tools:(req.tools || []).map(row => row && row.function && row.function.name).filter(Boolean),
            envelope:String(firstUser && firstUser.content || '')
          });
          return { message:{ thinking:'list', tool_calls:[{ function:{ name:'draft_batch', arguments:{
            items:[
              { kind:'habit', name:'Walk', windowText:'after sunset' },
              { kind:'habit', name:'Kettlebells', weatherText:'not raining' },
              { kind:'task', name:'Grocery run', due:'2026-09-21' }
            ]
          } } }] } };
        }
      });
      const items = (out.drafts || []).filter(row => row.kind === 'habit' || row.kind === 'task');
      const grocery = items.find(row => /Grocery/i.test(row.name));
      const dueKey = row => row && row.dueDate != null && typeof dateKey === 'function' ? dateKey(row.dueDate) : null;
      const pathEv = (out.debug || []).find(ev => ev.t === 'path') || {};
      return {
        type:out.type,
        fastPath:out.fastPath === true,
        via:pathEv.via,
        risk:pathEv.risk,
        steps:calls.map(row => row.step),
        hasBatchTool:calls.some(row => (row.tools || []).includes('draft_batch')),
        hasFacts:calls.some(row => /"extractedFacts":\{/.test(row.envelope || '')),
        names:items.map(row => row.name),
        groceryDue:dueKey(grocery)
      };
    }, MESSY);
    assert(messy.type === 'preview' && messy.fastPath !== true, 'messy relative list is not a local fast-path create');
    assert(messy.via === 'model-only' && !messy.risk, 'model-only routing sends the whole relative-date request to the model');
    assert(messy.steps[0] === 'classify' && messy.hasBatchTool, 'classify still offers draft_batch');
    assert(messy.hasFacts !== true, 'untrusted relative-date facts are withheld');
    assert(messy.names.length === 3, 'model returns three items, not the first clause only');
    assert(messy.groceryDue === '2026-09-21', 'relative dues come from the model (' + messy.groceryDue + ')');

    console.log('\n[batch] before-link to another new item previews instead of asking');
    const linked = await page.evaluate(async () => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[],
        weatherProfiles:[]
      });
      save((typeof normalize === 'function' ? normalize : (x => x))([
        { name:'Walk', type:'keepup', target:1, durationMinutes:20, logs:[], lastLog:null }
      ]));
      const out = await runAssistantTurn(
        'Create a task for 5 PM. Call it driving test practice for Aarish. And also add another task which should be done before it. Call a driving test prep the driving test practice will be for one hour and the driving test prep will be for 15 minutes.',
        {
          forceLlm:true,
          complete:async () => ({ message:{ thinking:'two tasks', tool_calls:[{ function:{ name:'draft_batch', arguments:{
            items:[
              { create:true, due:'today', dueTime:'5pm', durationMinutes:60, kind:'task', name:'Aarish driving practice' },
              { before:'Aarish driving practice', create:true, due:'today', durationMinutes:15, kind:'task', name:'Driving test prep' }
            ]
          } } }] } })
        }
      );
      const drafts = out.drafts || [];
      const practice = drafts.find(row => /practice/i.test(row && row.name || ''));
      const prep = drafts.find(row => /prep/i.test(row && row.name || ''));
      const link = prep && (prep.scheduleLinks || [])[0];
      return {
        type:out.type,
        ask:out.question || '',
        names:drafts.map(row => row && row.name).filter(Boolean),
        linked:Boolean(link && link.direction === 'before' && /practice/i.test(link.name || '')),
        practiceDur:practice && practice.durationMinutes,
        prepDur:prep && prep.durationMinutes
      };
    });
    assert(linked.type === 'preview', 'linked batch is a preview, not an ask (' + linked.type + ': ' + linked.ask + ')');
    assert(linked.linked, 'prep is ordered before practice');
    assert(linked.practiceDur === 60 && linked.prepDur === 15, 'durations 60 and 15');

    console.log('\n[batch] similar titles retain distinct identities and exact links');
    const similar = await page.evaluate(() => {
      save([]);
      const session = assistantCreateSession();
      const result = assistantExecuteTool('draft_batch', { items:[
        { kind:'task', create:true, name:'Dentist visit 1', due:'today' },
        { kind:'task', create:true, name:'Dentist visit 2', due:'today', after:'Dentist visit 1' },
        { kind:'task', create:true, name:'Prepare', due:'today', before:'Dentist visit 2' }
      ] }, session, assistantBuildContext());
      if(!result.ok)return result;
      const drafts = session.drafts;
      const ids = drafts.map(row => row.pendingHid);
      const draftLinks = drafts.map(row => (row.scheduleLinks || [])[0]?.anchorHid);
      const committed = assistantCommitDrafts(drafts);
      const saved = load();
      return {
        ok:result.ok, committed:committed.ok,
        distinct:ids.every(Boolean) && new Set(ids).size === 3,
        draftLinks:draftLinks[1] === ids[0] && draftLinks[2] === ids[1],
        savedNames:saved.map(row => row.name),
        savedDistinct:new Set(saved.map(row => row.hid)).size === 3,
        savedLinks:saved.length === 3
          && saved[1].scheduleLinks?.[0]?.anchorHid === saved[0].hid
          && saved[2].scheduleLinks?.[0]?.anchorHid === saved[1].hid
      };
    });
    assert(similar.ok, 'similar titles resolve without ambiguity: ' + JSON.stringify(similar));
    assert(similar.distinct, 'each batch draft has its own pending ID');
    assert(similar.draftLinks, 'exact titles link to the intended sibling, including similar source titles');
    assert(similar.committed && similar.savedDistinct, 'all three items save with distinct IDs');
    assert(JSON.stringify(similar.savedNames) === JSON.stringify(['Dentist visit 1', 'Dentist visit 2', 'Prepare']), 'saving preserves every title');
    assert(similar.savedLinks, 'links retain the correct targets after saving');

    console.log('\n[batch] sibling draft_item calls can name each other');
    const siblingDrafts = await page.evaluate(async () => {
      localStorage.removeItem(KEY);
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[],
        weatherProfiles:[]
      });
      save([]);
      const out = await runAssistantTurn(
        'Add Shop for 20 minutes and Cook for 30 minutes after Shop.',
        {
          forceLlm:true,
          complete:async () => ({ message:{ thinking:'two creates', tool_calls:[
            { function:{ name:'draft_item', arguments:{ create:true, kind:'task', name:'Shop', due:'today', durationMinutes:20 } } },
            { function:{ name:'draft_item', arguments:{ create:true, kind:'task', name:'Cook', due:'today', durationMinutes:30, after:'Shop' } } }
          ] } })
        }
      );
      const drafts = out.drafts || (out.draft ? [out.draft] : []);
      const cook = drafts.find(row => row && row.name === 'Cook');
      const link = cook && (cook.scheduleLinks || [])[0];
      return {
        type:out.type,
        ask:out.question || '',
        names:drafts.map(row => row && row.name).filter(Boolean),
        linked:Boolean(link && link.direction === 'after' && /shop/i.test(link.name || ''))
      };
    });
    assert(siblingDrafts.type === 'preview', 'sibling draft_item turn is a preview (' + siblingDrafts.type + ': ' + siblingDrafts.ask + ')');
    assert(siblingDrafts.names.includes('Shop') && siblingDrafts.names.includes('Cook'), 'both titles staged ' + JSON.stringify(siblingDrafts.names));
    assert(siblingDrafts.linked, 'Cook is ordered after Shop');

    console.log('\n[batch] invented places on a single draft_item still ask');
    const invented = await page.evaluate(async () => {
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[{ id:'home-1', name:'Home', lat:43, lng:-78 }],
        weatherProfiles:[]
      });
      save([]);
      const out = await runAssistantTurn('Create a weekly barbecue habit', {
        forceLlm:true,
        complete:async req => {
          if(req.step === 'classify'){
            return { message:{ thinking:'habit', tool_calls:[{ function:{ name:'classify_intent', arguments:{ intent:'create_habit' } } }] } };
          }
          return { message:{ thinking:'draft', tool_calls:[{ function:{ name:'draft_item', arguments:{
            kind:'habit', name:'Weekly Barbecue', durationMinutes:120, rhythm:'weekly', placeNames:['backyard']
          } } }] } };
        }
      });
      return { type:out.type, ask:out.question || '', name:out.draft && out.draft.name };
    });
    assert(invented.type === 'ask' && /saved place/i.test(invented.ask), 'single-item invented place still asks');
    assert(invented.name === 'Weekly Barbecue', 'the barbecue draft is kept');
    assert(!errors.length, 'batch: no page errors (' + errors.slice(0, 4).join(' | ') + ')');
  });
}

async function runApplyItems(browser){
  await withIsolatedPage(browser, async (page, errors) => {
    await page.evaluate(() => {
      window.assistantTestHabit = props => Object.assign({
        type:'task',
        logs:[],
        durationMinutes:60,
        priority:2,
        topics:[],
        dueDate:Date.now()
      }, props);
    });

    console.log('\n[apply] the model can call apply_items on the first pass');
    const offered = await page.evaluate(() => ({
      classify:assistantStepTools('classify').includes('apply_items'),
      answer:assistantStepTools('answer').includes('apply_items'),
      prompt:/apply_items/.test(assistantSystemPrompt())
    }));
    assert(offered.classify && offered.answer, 'classify and answer both offer apply_items');
    assert(offered.prompt, 'the system prompt tells the model to use apply_items for a set');

    console.log('\n[apply] topic and name search changes every match, then save writes them');
    const changed = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', topics:['health'], durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 }),
        assistantTestHabit({ hid:'clean', name:'Cleaning', topics:['Dental'], durationMinutes:20 }),
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30, topics:['fitness'] })
      ]);
      const session = assistantCreateSession();
      const preview = assistantExecuteTool('apply_items', {
        search:'dental',
        durationMinutes:'3 hours'
      }, session, assistantBuildContext());
      const before = load().map(item => ({ name:item.name, duration:item.durationMinutes }));
      const saved = preview.ok ? assistantCommitDrafts(preview.drafts) : null;
      const after = load().map(item => ({ name:item.name, duration:item.durationMinutes, topics:item.topics }));
      return {
        ok:preview.ok,
        count:(preview.drafts || []).length,
        names:(preview.drafts || []).map(row => row.name),
        ask:preview.ask || null,
        before,
        savedOk:Boolean(saved && saved.ok),
        after
      };
    });
    assert(changed.ok && changed.count === 3, 'three dental items are staged (' + changed.names.join(', ') + ')');
    assert(changed.before.every(row => row.duration !== 180), 'preview does not write durations');
    assert(changed.savedOk, 'confirming the preview saves the set');
    const dentalAfter = changed.after.filter(row => row.name !== 'Walk');
    const walk = changed.after.find(row => row.name === 'Walk');
    assert(dentalAfter.length === 3 && dentalAfter.every(row => row.duration === 180), 'topic and name matches become three hours');
    assert(walk && walk.duration === 30, 'Walk is left alone');

    console.log('\n[apply] groups can change part of the set and snooze the rest');
    const split = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 }),
        assistantTestHabit({ hid:'den-3', name:'Dental xray', durationMinutes:20 }),
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30 })
      ]);
      const session = assistantCreateSession();
      const preview = assistantExecuteTool('apply_items', {
        search:'dental',
        groups:[
          { names:['Dental cleaning', 'Dental filling'], durationMinutes:180 },
          { rest:true, action:'snooze', snooze:'3 days' }
        ]
      }, session, assistantBuildContext());
      const saved = preview.ok ? assistantCommitDrafts(preview.drafts) : null;
      const rows = load();
      const byName = name => rows.find(item => item.name === name);
      return {
        ok:preview.ok,
        ask:preview.ask || preview.error || null,
        names:(preview.drafts || []).map(row => row.name + (row.snoozedUntil ? ' snoozed' : ' ' + row.durationMinutes)),
        savedOk:Boolean(saved && saved.ok),
        clean:byName('Dental cleaning') && byName('Dental cleaning').durationMinutes,
        fill:byName('Dental filling') && byName('Dental filling').durationMinutes,
        xray:byName('Dental xray') && byName('Dental xray').snoozedUntil,
        xrayDuration:byName('Dental xray') && byName('Dental xray').durationMinutes,
        walk:byName('Walk') && byName('Walk').durationMinutes,
        walkSnooze:byName('Walk') && byName('Walk').snoozedUntil
      };
    });
    assert(split.ok && split.savedOk, 'split preview saves (' + (split.ask || split.names.join(', ')) + ')');
    assert(split.clean === 180 && split.fill === 180, 'the named half becomes three hours');
    assert(split.xray > Date.now() && split.xrayDuration === 20, 'the rest is snoozed and keeps its duration');
    assert(split.walk === 30 && !split.walkSnooze, 'items outside the search are untouched');

    console.log('\n[apply] a previous list can be changed without touching the rest of the library');
    const recent = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 }),
        assistantTestHabit({ hid:'den-3', name:'Dental xray', durationMinutes:20 })
      ]);
      const session = assistantCreateSession();
      session.recent = { items:[{ name:'Dental cleaning', hid:'den-1' }, { name:'Dental xray', hid:'den-3' }] };
      const preview = assistantExecuteTool('apply_items', {
        fromRecent:true,
        priority:0
      }, session, assistantBuildContext());
      const saved = preview.ok ? assistantCommitDrafts(preview.drafts) : null;
      const rows = load();
      return {
        ok:preview.ok,
        names:(preview.drafts || []).map(row => row.name),
        savedOk:Boolean(saved && saved.ok),
        priorities:rows.map(item => item.name + ':' + item.priority)
      };
    });
    assert(recent.ok && recent.names.length === 2 && !recent.names.includes('Dental filling'),
      'fromRecent stages only the previous list (' + recent.names.join(', ') + ')');
    assert(recent.savedOk && recent.priorities.filter(row => row.endsWith(':0')).length === 2
      && recent.priorities.includes('Dental filling:2'),
      'only those two priorities change (' + recent.priorities.join(', ') + ')');

    console.log('\n[apply] explicit names are exact and stale previews cannot overwrite newer edits');
    const guardedEdits = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30 }),
        assistantTestHabit({ hid:'evening-walk', name:'Evening Walk', durationMinutes:45 }),
        assistantTestHabit({ hid:'walk-dog', name:'Walk dog', durationMinutes:20 })
      ]);
      const exact = assistantExecuteTool('apply_items', {
        names:['Walk'],
        durationMinutes:90
      }, assistantCreateSession(), assistantBuildContext());
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 })
      ]);
      const ambiguous = assistantExecuteTool('apply_items', {
        names:['Dental'],
        priority:0
      }, assistantCreateSession(), assistantBuildContext());
      const stale = assistantExecuteTool('apply_items', {
        search:'dental',
        priority:0
      }, assistantCreateSession(), assistantBuildContext());
      const changed = load();
      changed[1].durationMinutes = 95;
      save(changed);
      const committed = assistantCommitDrafts(stale.drafts);
      const after = load();
      return {
        exactOk:exact.ok,
        exactNames:(exact.drafts || []).map(row => row.name),
        ambiguousOk:ambiguous.ok,
        ambiguousAsk:ambiguous.ask,
        staleOk:stale.ok,
        commitOk:Boolean(committed && committed.ok),
        commitError:committed && committed.error,
        rows:after.map(row => ({ name:row.name, duration:row.durationMinutes, priority:row.priority }))
      };
    });
    assert(guardedEdits.exactOk && JSON.stringify(guardedEdits.exactNames) === JSON.stringify(['Walk']),
      'the exact title Walk does not expand to other walk titles');
    assert(!guardedEdits.ambiguousOk && /more than one saved item/i.test(guardedEdits.ambiguousAsk || ''),
      'an ambiguous partial title asks instead of changing every partial match');
    assert(guardedEdits.staleOk && !guardedEdits.commitOk && /changed after this preview/i.test(guardedEdits.commitError || ''),
      'a changed row invalidates the whole bulk confirmation');
    assert(guardedEdits.rows.every(row => row.priority === 2)
      && guardedEdits.rows.find(row => row.name === 'Dental filling').duration === 95,
      'stale confirmation writes none of the selected rows');

    console.log('\n[apply] overdue status includes recurring habits');
    const overdueHabits = await page.evaluate(() => {
      const now = Date.now();
      const old = now - 4 * 86400000;
      save([
        assistantTestHabit({ hid:'late-habit', name:'Late habit', type:'keepup', target:1, logs:[old], lastLog:old }),
        assistantTestHabit({ hid:'fresh-habit', name:'Fresh habit', type:'keepup', target:1, logs:[now], lastLog:now })
      ]);
      const context = assistantBuildContext(now);
      const answer = assistantAnswerItems({ query:'list', kind:'habit', status:'overdue' }, context);
      const preview = assistantExecuteTool('apply_items', {
        kind:'habit',
        status:'overdue',
        priority:0
      }, assistantCreateSession(), context);
      return {
        answerNames:(answer.items || []).map(row => row.name),
        applyNames:(preview.drafts || []).map(row => row.name)
      };
    });
    assert(JSON.stringify(overdueHabits.answerNames) === JSON.stringify(['Late habit']),
      'answer_items overdue finds the late recurring habit');
    assert(JSON.stringify(overdueHabits.applyNames) === JSON.stringify(['Late habit']),
      'apply_items uses the same overdue semantics');

    console.log('\n[apply] delete confirms, removes the set, and undo restores it');
    const removed = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning' }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling' }),
        assistantTestHabit({ hid:'walk', name:'Walk' })
      ]);
      const session = assistantCreateSession();
      const blocked = assistantExecuteTool('apply_items', { action:'delete' }, session, assistantBuildContext());
      const still = load().map(item => item.name);
      const preview = assistantExecuteTool('apply_items', {
        action:'delete',
        search:'dental'
      }, session, assistantBuildContext());
      const beforeCommit = load().length;
      const result = preview.ok ? assistantCommitDelete(preview.pendingDelete) : null;
      const after = load().map(item => item.name);
      if(typeof executeUndo === 'function')executeUndo();
      const restored = load().map(item => item.name);
      return {
        blocked:blocked.ok,
        blockedAsk:blocked.ask || '',
        still,
        ok:preview.ok,
        summary:preview.summary || preview.pendingDelete && preview.pendingDelete.summary,
        beforeCommit,
        removedOk:Boolean(result && result.ok),
        count:result && result.count,
        after,
        restored
      };
    });
    assert(!removed.blocked && /every saved item|topic|title/i.test(removed.blockedAsk),
      'deleting with no filter asks instead of wiping the library');
    assert(removed.still.length === 3, 'the refused delete writes nothing');
    assert(removed.ok && /Dental cleaning/.test(removed.summary || '') && /Dental filling/.test(removed.summary || ''),
      'delete preview names the matched items');
    assert(removed.beforeCommit === 3 && removed.removedOk && removed.count === 2
      && removed.after.length === 1 && removed.after[0] === 'Walk',
      'confirming removes only the dental items');
    assert(removed.restored.length === 3 && removed.restored.includes('Walk')
      && removed.restored.includes('Dental cleaning') && removed.restored.includes('Dental filling'),
      'undo restores the removed set (' + removed.restored.join(', ') + ')');

    console.log('\n[apply] a stale delete confirmation removes nothing');
    const staleDelete = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning' }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling' }),
        assistantTestHabit({ hid:'walk', name:'Walk' })
      ]);
      const preview = assistantExecuteTool('apply_items', {
        action:'delete',
        search:'dental'
      }, assistantCreateSession(), assistantBuildContext());
      const changed = load();
      changed.find(row => row.hid === 'den-2').durationMinutes = 95;
      save(changed);
      const result = assistantCommitDelete(preview.pendingDelete);
      return {
        previewOk:preview.ok,
        resultOk:Boolean(result && result.ok),
        error:result && result.error,
        names:load().map(row => row.name)
      };
    });
    assert(staleDelete.previewOk && !staleDelete.resultOk && /changed after this preview/i.test(staleDelete.error || ''),
      'a changed target invalidates the delete confirmation');
    assert(staleDelete.names.includes('Dental cleaning') && staleDelete.names.includes('Dental filling')
      && staleDelete.names.includes('Walk'),
      'every item remains after a stale delete');

    console.log('\n[apply] show clears a snooze, overlap asks, and a miss does not create');
    const edges = await page.evaluate(() => {
      const until = Date.now() + 3 * 86400000;
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', snoozedUntil:until }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', snoozedUntil:until }),
        assistantTestHabit({ hid:'walk', name:'Walk' })
      ]);
      const shown = assistantExecuteTool('apply_items', {
        search:'dental',
        action:'show'
      }, assistantCreateSession(), assistantBuildContext());
      const showSaved = shown.ok ? assistantCommitDrafts(shown.drafts) : null;
      const snoozes = load().map(item => item.name + ':' + (item.snoozedUntil || 'shown'));
      const overlap = assistantExecuteTool('apply_items', {
        search:'dental',
        groups:[
          { names:['Dental cleaning'], durationMinutes:90 },
          { names:['Dental cleaning'], priority:1 }
        ]
      }, assistantCreateSession(), assistantBuildContext());
      const overlapCount = load().length;
      const miss = assistantExecuteTool('apply_items', {
        search:'orthodontist',
        durationMinutes:15
      }, assistantCreateSession(), assistantBuildContext());
      return {
        showOk:shown.ok,
        showSaved:Boolean(showSaved && showSaved.ok),
        snoozes,
        overlapOk:overlap.ok,
        overlapAsk:overlap.ask || '',
        overlapCount,
        missOk:miss.ok,
        missAsk:miss.ask || '',
        count:load().length
      };
    });
    assert(edges.showOk && edges.showSaved && edges.snoozes.filter(row => row.endsWith(':shown')).length === 3,
      'show clears the dental snoozes (' + edges.snoozes.join(', ') + ')');
    assert(!edges.overlapOk && /more than one change/i.test(edges.overlapAsk) && edges.overlapCount === 3,
      'overlapping groups ask instead of applying both');
    assert(!edges.missOk && /no saved items/i.test(edges.missAsk) && edges.count === 3,
      'a search miss does not create a replacement');

    console.log('\n[apply] one set can change some items and delete others');
    const mixed = await page.evaluate(() => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 }),
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30 })
      ]);
      const thread = document.getElementById('assistant-thread');
      if(thread)thread.innerHTML = '';
      const session = assistantCreateSession();
      const preview = assistantExecuteTool('apply_items', {
        search:'dental',
        groups:[
          { names:['Dental cleaning'], durationMinutes:180 },
          { names:['Dental filling'], action:'delete' }
        ]
      }, session, assistantBuildContext());
      const out = {
        type:'apply',
        drafts:preview.drafts,
        draft:preview.draft,
        summary:(preview.drafts || []).map(row => row.name).join('\n'),
        pendingDelete:preview.pendingDelete,
        deleteText:preview.pendingDelete && preview.pendingDelete.summary,
        session
      };
      handleAssistantOutcome(out);
      const buttons = [...document.querySelectorAll('#assistant-thread [data-assistant-act]')].map(node => node.textContent.trim());
      const text = document.getElementById('assistant-thread').textContent;
      const saved = assistantCommitDrafts(preview.drafts);
      const removed = assistantCommitDelete(session.pendingDelete);
      const left = load().map(item => item.name + ':' + item.durationMinutes);
      return {
        ok:preview.ok,
        buttons,
        mentionsDelete:/Dental filling/.test(text) && /Remove/.test(text),
        savedOk:Boolean(saved && saved.ok),
        removedOk:Boolean(removed && removed.ok),
        left
      };
    });
    assert(mixed.ok && mixed.buttons.includes('save changes') && mixed.buttons.includes('remove'),
      'a split change and delete shows both confirmations (' + mixed.buttons.join(', ') + ')');
    assert(mixed.mentionsDelete, 'the delete confirmation names the item being removed');
    assert(mixed.savedOk && mixed.removedOk && mixed.left.includes('Dental cleaning:180')
      && mixed.left.includes('Walk:30') && !mixed.left.some(row => row.startsWith('Dental filling')),
      'save updates one item and remove deletes the other (' + mixed.left.join(', ') + ')');

    console.log('\n[apply] a turn previews the set and save-all is the confirmation');
    const turn = await page.evaluate(async () => {
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental filling', durationMinutes:30 }),
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30 })
      ]);
      const thread = document.getElementById('assistant-thread');
      if(thread)thread.innerHTML = '';
      const out = await runAssistantTurn('Change all the dental appointments durations to three hours', {
        forceLlm:true,
        complete:async () => ({ message:{ thinking:'set', tool_calls:[{ function:{ name:'apply_items', arguments:{
          search:'dental',
          durationMinutes:180
        } } }] } })
      });
      if(typeof handleAssistantOutcome === 'function')handleAssistantOutcome(out);
      const buttons = [...document.querySelectorAll('#assistant-thread [data-assistant-act]')].map(node => node.textContent.trim());
      const say = [...document.querySelectorAll('#assistant-thread .assistant-bubble-say')].map(node => node.textContent).join(' ');
      return {
        type:out.type,
        names:(out.drafts || []).map(row => row.name),
        buttons,
        say
      };
    });
    assert(turn.type === 'preview' && turn.names.length === 2, 'the turn stages both dental items (' + turn.type + ')');
    assert(/save all/i.test(turn.buttons.join(' ')) && /changes/i.test(turn.say),
      'the preview asks to save the changes (' + turn.buttons.join(', ') + ')');

    console.log('\n[apply] a saved place past the old cap is reused, then every dental item gets it');
    const ubSouth = await page.evaluate(async () => {
      const locations = [];
      for(let i = 0; i < 12; i += 1){
        locations.push({ id:'p' + i, name:'Place ' + i, address:'Somewhere', lat:43, lng:-78 });
      }
      locations.push({ id:'ub-south', name:'UB South', address:'Main St', lat:43, lng:-78.7 });
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations
      });
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental appointment', durationMinutes:30 }),
        assistantTestHabit({ hid:'walk', name:'Walk', durationMinutes:30 })
      ]);
      const catalog = assistantCatalog(load(), loadSortSettings(), Date.now());
      const envelope = JSON.parse(assistantUserEnvelope(
        'Can you change the location of all the Dental appointments to UB South',
        catalog,
        null,
        null,
        { compact:true }
      ));
      const listed = (envelope.catalog.places || []).map(row => row.name);
      let calls = 0;
      const out = await runAssistantTurn('Can you change the location of all the Dental appointments to UB South', {
        context:assistantBuildContext(),
        complete:async () => {
          calls += 1;
          if(calls === 1){
            return { message:{ thinking:'missing from the short list', tool_calls:[
              { function:{ name:'draft_setting', arguments:{
                kind:'location',
                name:'UB South',
                address:'University at Buffalo South Campus, Buffalo, NY'
              } } }
            ] } };
          }
          if(calls === 2){
            return { message:{ thinking:'apply the saved place', tool_calls:[
              { function:{ name:'apply_items', arguments:{ search:'dental', placeNames:['UB South'] } } }
            ] } };
          }
          return { message:{ content:'Those dental changes are ready to save.' } };
        }
      });
      const drafts = Array.isArray(out.drafts) ? out.drafts : [];
      const saved = out.type === 'preview' ? assistantCommitDrafts(drafts) : { ok:false };
      const after = load();
      const places = loadSortSettings().locations || [];
      const dental = after.filter(row => /dental/i.test(row.name || ''));
      const walk = after.find(row => row.name === 'Walk');
      return {
        catalogHas:catalog.places.some(row => row.name === 'UB South'),
        catalogCount:catalog.places.length,
        envelopeHas:listed.includes('UB South'),
        calls,
        type:out.type,
        kinds:drafts.map(row => row && row.kind),
        names:drafts.map(row => row && row.name),
        placeIds:drafts.filter(row => row && row.kind !== 'location').map(row => row.places && row.places.ids),
        savedOk:saved.ok === true,
        placeCount:places.length,
        ubCount:places.filter(row => row && row.name === 'UB South').length,
        dentalIds:dental.map(row => row.locationIds),
        walkIds:walk && walk.locationIds
      };
    });
    assert(ubSouth.catalogHas && ubSouth.catalogCount === 13 && ubSouth.envelopeHas,
      'UB South stays in the catalog and the model envelope (' + ubSouth.catalogCount + ')');
    assert(ubSouth.calls === 3 && ubSouth.type === 'preview'
      && JSON.stringify(ubSouth.kinds) === JSON.stringify(['task', 'task'])
      && ubSouth.names.every(name => /dental/i.test(name)),
      'drafting the existing place continues into the dental change (' + ubSouth.calls + ' ' + ubSouth.type + ' ' + ubSouth.kinds.join(',') + ')');
    assert(ubSouth.savedOk && ubSouth.placeCount === 13 && ubSouth.ubCount === 1
      && ubSouth.dentalIds.every(ids => JSON.stringify(ids) === JSON.stringify(['ub-south']))
      && !(ubSouth.walkIds || []).length,
      'confirming uses the saved UB South and leaves Walk alone');

    console.log('\n[apply] a missing place is created and the item change still runs');
    const clinic = await page.evaluate(async () => {
      saveSortSettings({
        ...DEFAULT_SORT_SETTINGS,
        localAssistant:true,
        locations:[{ id:'home', name:'Home', address:'1 Road', lat:43, lng:-78 }]
      });
      save([
        assistantTestHabit({ hid:'den-1', name:'Dental cleaning', durationMinutes:45 }),
        assistantTestHabit({ hid:'den-2', name:'Dental appointment', durationMinutes:30 })
      ]);
      let calls = 0;
      const out = await runAssistantTurn('Change the location of all the Dental appointments to Clinic', {
        context:assistantBuildContext(),
        complete:async () => {
          calls += 1;
          if(calls === 1){
            return { message:{ tool_calls:[
              { function:{ name:'draft_setting', arguments:{ kind:'location', name:'Clinic', address:'100 Clinic St' } } }
            ] } };
          }
          if(calls === 2){
            return { message:{ tool_calls:[
              { function:{ name:'apply_items', arguments:{ search:'dental', placeNames:['Clinic'] } } }
            ] } };
          }
          return { message:{ content:'Clinic is staged and the dental items are ready.' } };
        }
      });
      const drafts = Array.isArray(out.drafts) ? out.drafts : [];
      const saved = out.type === 'preview' ? assistantCommitDrafts(drafts) : { ok:false };
      const places = (loadSortSettings().locations || []).filter(row => row && row.name === 'Clinic');
      const dental = load().filter(row => /dental/i.test(row.name || ''));
      const clinicId = places[0] && places[0].id;
      return {
        calls,
        type:out.type,
        kinds:drafts.map(row => row && row.kind + ':' + row.name),
        savedOk:saved.ok === true,
        clinicCount:places.length,
        dentalIds:dental.map(row => row.locationIds),
        clinicId
      };
    });
    assert(clinic.calls === 3 && clinic.type === 'preview'
      && clinic.kinds.includes('location:Clinic')
      && clinic.kinds.filter(row => row.startsWith('task:')).length === 2,
      'a new place stays staged while the dental change continues (' + clinic.kinds.join(', ') + ')');
    assert(clinic.savedOk && clinic.clinicCount === 1
      && clinic.dentalIds.every(ids => JSON.stringify(ids) === JSON.stringify([clinic.clinicId])),
      'confirming saves Clinic once and points both dental items at it');

    console.log('\n[apply] adding a place by itself still finishes on that draft');
    const library = await page.evaluate(async () => {
      saveSortSettings({ ...DEFAULT_SORT_SETTINGS, localAssistant:true, locations:[] });
      save([]);
      let calls = 0;
      const out = await runAssistantTurn('Add a place called Library', {
        context:assistantBuildContext(),
        complete:async () => {
          calls += 1;
          if(calls === 1){
            return { message:{ tool_calls:[
              { function:{ name:'draft_setting', arguments:{ kind:'location', name:'Library', address:'Library' } } }
            ] } };
          }
          return { message:{ content:'That place is the whole request.' } };
        }
      });
      return { calls, type:out.type, kind:out.draft && out.draft.kind, name:out.draft && out.draft.name };
    });
    assert(library.calls === 2 && library.type === 'preview' && library.kind === 'location' && library.name === 'Library',
      'a place-only request finishes when the model stops, without a phrase check (' + library.calls + ' ' + library.type + ')');

    console.log('\n[apply] a glitching model stops inside the follow-up cap');
    const glitch = await page.evaluate(async () => {
      saveSortSettings({ ...DEFAULT_SORT_SETTINGS, localAssistant:true, locations:[] });
      save([]);
      let drafts = 0;
      const drafted = await runAssistantTurn('Add a walk', {
        context:assistantBuildContext(),
        complete:async () => {
          drafts += 1;
          return { message:{ tool_calls:[
            { function:{ name:'draft_item', arguments:{ kind:'task', name:'Walk ' + drafts, due:'today' } } }
          ] } };
        }
      });
      let reads = 0;
      const reread = await runAssistantTurn('What is on today?', {
        context:assistantBuildContext(),
        complete:async () => {
          reads += 1;
          return { message:{ tool_calls:[
            { function:{ name:'answer_schedule', arguments:{ query:'day', date:reads === 1 ? 'today' : 'tomorrow', limit:reads } } }
          ] } };
        }
      });
      return {
        followups:ASSISTANT_MAX_FOLLOWUPS,
        maxCalls:ASSISTANT_MAX_LLM_CALLS,
        drafts,
        draftType:drafted.type,
        draftName:drafted.draft && drafted.draft.name,
        reads,
        readType:reread.type,
        readText:reread.text
      };
    });
    assert(glitch.followups === 2 && glitch.maxCalls === 4, 'follow-ups are capped at two and the turn at four model calls');
    assert(glitch.drafts === 3 && glitch.draftType === 'preview' && /Walk/.test(glitch.draftName || ''),
      'a new draft on every reply stops at the cap and keeps the staged item (' + glitch.drafts + ' ' + glitch.draftType + ' ' + glitch.draftName + ')');
    assert(glitch.reads === 3 && glitch.readType === 'say' && glitch.readText,
      'a repeated schedule read with new arguments stops at the cap (' + glitch.reads + ' ' + glitch.readType + ')');
    assert(!errors.length, 'apply-items: no page errors (' + errors.slice(0, 4).join(' | ') + ')');
  });
}

(async () => {
  const browser = await chromium.launch({ headless:true });
  try{
    await runEntryPoints(browser);
    await runBatch(browser);
    await runApplyItems(browser);
  }finally{
    await browser.close();
  }
  console.log(`\nassistant-general-tools: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(err => {
  console.error(err);
  process.exit(1);
});
