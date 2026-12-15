// Embedded assistant inside the Bulk Edit sheet (Step 2 -> Ask AI).
// Reuses the entire Tings assistant apparatus:
//   - Needle: bulk focus session (semantic-field jobs, local LLM fallback,
//     setting guides, pickers, Fix last request, Stop/Continue, per-item
//     applicability preview, Save with guarded undo, bulk log/plan/delete,
//     and one-tap handoff to Manual bulk controls).
//   - Ollama / LM Studio: general tool loop pre-scoped to the selected hids
//     via session.bulkSelectedHids + session.recent, with inline confirm cards.

const bulkAi = {
  session:null,       // Needle focus session (bulk:true)
  general:null,       // Non-Needle general session
  feedback:null,
  busy:false,
  turn:0,
  targetSig:'',
  revising:false,
  elapsedTimer:0
};

function bulkAssistantAvailable(){
  if(typeof sortSettings === 'undefined' || !sortSettings || sortSettings.localAssistant === false)return false;
  if(typeof isMinimalMode === 'function' && isMinimalMode())return false;
  return true;
}

function bulkAssistantIsNeedle(){
  return (typeof sortSettings !== 'undefined' && sortSettings ? sortSettings.localAssistantProvider : 'needle') === 'needle';
}

function bulkAssistantCanSend(){
  if(!bulkAssistantAvailable())return false;
  if(!bulkAssistantIsNeedle())return true;
  return typeof assistantNeedleCanSend !== 'function' || assistantNeedleCanSend();
}

function bulkAssistantHasWork(){
  if(bulkAi.busy)return true;
  const s = bulkAi.session;
  if(s && ((s.changes || []).length || (s.unresolved || []).length || s.continuationError || (s.pendingFamilies || []).length || (s.itemActions || []).length || s.stopped))return true;
  const g = bulkAi.general;
  if(g && ((g.drafts || []).length || g.pendingDelete || g.pendingComplete || g.pendingPlan))return true;
  return false;
}

function bulkAssistantThread(){
  return $('bulk-ai-thread');
}

function bulkAssistantScrollToEnd(){
  if(typeof bulkChangeMode !== 'undefined' && bulkChangeMode !== 'ai')return;
  const scroller = $('bulk-edit-sheet')?.querySelector('.bulk-edit-scroll');
  if(!scroller)return;
  requestAnimationFrame(()=>{
    if(typeof bulkChangeMode !== 'undefined' && bulkChangeMode !== 'ai')return;
    scroller.scrollTop = scroller.scrollHeight;
  });
}

function bulkAssistantTargetSig(){
  return [...bulkSelected].sort().join(',');
}

function bulkAssistantReset(opts = {}){
  if(bulkAi.busy){
    bulkAi.turn += 1;
    if(typeof assistantAbortInference === 'function')assistantAbortInference();
    else if(typeof assistantAbortInFlight === 'function')assistantAbortInFlight();
  }
  bulkAssistantClearElapsed();
  bulkAi.busy = false;
  bulkAi.session = null;
  bulkAi.general = null;
  bulkAi.feedback = null;
  bulkAi.revising = false;
  bulkAi.targetSig = opts.keepSig ? bulkAssistantTargetSig() : '';
  const thread = bulkAssistantThread();
  if(thread)thread.replaceChildren();
  const empty = $('bulk-ai-empty');
  if(empty)empty.hidden = false;
  const head = $('bulk-ai-chat-head');
  if(head)head.hidden = true;
  bulkAssistantSetComposer('');
  bulkAssistantSyncUi();
}

function bulkAssistantSyncSelection(){
  const sig = bulkAssistantTargetSig();
  if(bulkAi.targetSig && bulkAi.targetSig !== sig){
    bulkAssistantReset({keepSig:true});
  }else if(!bulkAi.targetSig){
    bulkAi.targetSig = sig;
  }
  bulkAssistantSyncUi();
}

async function bulkAssistantEnsureLoaded(){
  if(typeof assistantFocusOpen === 'function' && typeof runAssistantTurn === 'function')return true;
  if(typeof window.tingsLoadAssistant === 'function'){
    try{ return Boolean(await window.tingsLoadAssistant()); }
    catch(_){ return false; }
  }
  return false;
}

function bulkAssistantEnsureFocusSession(){
  const sig = bulkAssistantTargetSig();
  if(bulkAi.session && bulkAi.targetSig === sig && typeof assistantFocusAlive === 'function' && assistantFocusAlive(bulkAi.session)){
    return bulkAi.session;
  }
  if(typeof assistantFocusOpen !== 'function')return null;
  const ids = [...bulkSelected];
  if(!ids.length)return null;
  bulkAi.targetSig = sig;
  bulkAi.session = assistantFocusOpen({bulk:true, targetIds:ids, entry:'bulk'});
  return bulkAi.session;
}

function bulkAssistantEnsureGeneralSession(){
  const sig = bulkAssistantTargetSig();
  const ids = [...bulkSelected];
  if(!ids.length)return null;
  if(!bulkAi.general || bulkAi.targetSig !== sig){
    bulkAi.targetSig = sig;
    const base = typeof assistantCreateSession === 'function' ? assistantCreateSession() : {history:[], turns:[]};
    const data = load();
    const selected = data.filter(h => h && bulkSelected.has(h.hid) && !isDeviceCalendarTask(h));
    base.entry = 'bulk';
    base.bulkSelectedHids = selected.map(h => h.hid);
    base.recent = selected.map(h => ({hid:h.hid, name:h.name, index:data.indexOf(h)}));
    bulkAi.general = base;
  }
  return bulkAi.general;
}

// ── Composer tag + resizing (mirrors Detail Summary) ────────────────────────
function bulkAssistantTagName(){
  const tag = $('bulk-ai-tag');
  return tag && !tag.hidden ? ($('bulk-ai-tag-label')?.textContent || '').trim() : '';
}

function bulkAssistantSetTag(label){
  const name = String(label || '').trim();
  const tag = $('bulk-ai-tag');
  const text = $('bulk-ai-tag-label');
  if(!tag || !text)return;
  text.textContent = name;
  tag.hidden = !name;
  tag.setAttribute('aria-label', name ? `Setting: ${name}` : 'Setting');
}

function bulkAssistantDraft(){
  const rest = String($('bulk-ai-input')?.value || '');
  const label = bulkAssistantTagName();
  if(!label)return rest;
  return rest.trim() ? `${label}: ${rest.trim()}` : label;
}

function bulkAssistantResizeComposer(){
  const input = $('bulk-ai-input');
  if(!input || CSS.supports('field-sizing','content'))return;
  input.style.height = 'auto';
  input.style.height = `${Math.min(Math.max(input.scrollHeight, 40), 108)}px`;
}

function bulkAssistantSetComposer(value){
  const input = $('bulk-ai-input');
  if(!input)return;
  const session = value && bulkAssistantIsNeedle() && typeof assistantGuideParse === 'function'
    ? bulkAssistantEnsureFocusSession() : null;
  const parsed = session ? assistantGuideParse(String(value || ''), session) : null;
  bulkAssistantSetTag(parsed ? parsed.label : '');
  input.value = parsed ? parsed.rest : String(value || '');
  bulkAssistantResizeComposer();
  bulkAssistantSyncInputChrome();
  bulkAssistantRenderGuides();
}

let bulkAiPrefixMiss = '';
function bulkAssistantAbsorbTag(){
  const input = $('bulk-ai-input');
  if(!input || !bulkAssistantIsNeedle() || bulkAssistantTagName() || typeof assistantGuideParse !== 'function')return;
  const raw = input.value;
  const cut = raw.search(/[:\-–—]/);
  if(cut < 1 || cut > 48)return;
  const head = raw.slice(0, cut).trim().toLowerCase();
  if(!head || head === bulkAiPrefixMiss)return;
  const session = bulkAssistantEnsureFocusSession();
  const parsed = session && assistantGuideParse(raw, session);
  if(!parsed || !new RegExp(`^\\s*${assistantGuidePattern(parsed.label)}\\s*[:\\-–—]`,'i').test(raw)){
    bulkAiPrefixMiss = head;
    return;
  }
  bulkAiPrefixMiss = '';
  bulkAssistantSetTag(parsed.label);
  input.value = parsed.rest;
  bulkAssistantResizeComposer();
}

function bulkAssistantBusyLabel(){
  const s = bulkAi.session;
  if(s && s._focusLocalLlmStatus)return s._focusLocalLlmStatus;
  if(s && typeof assistantFocusRunProgress === 'function'){
    const progress = assistantFocusRunProgress(s);
    if(progress.what)return `Reading ${progress.what}…`;
  }
  return 'Assistant is reading…';
}

function bulkAssistantClearElapsed(){
  if(bulkAi.elapsedTimer){
    clearInterval(bulkAi.elapsedTimer);
    bulkAi.elapsedTimer = 0;
  }
}

function bulkAssistantStartElapsed(){
  bulkAssistantClearElapsed();
  bulkAi.elapsedTimer = setInterval(()=>{
    if(!bulkAi.busy || !bulkAi.session){
      bulkAssistantClearElapsed();
      return;
    }
    const started = bulkAi.session._turnStartedAt || 0;
    if(!started)return;
    const sec = Math.floor((Date.now() - started) / 1000);
    const el = bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired) [data-focus-elapsed]');
    if(el && sec >= 1){
      el.hidden = false;
      el.textContent = `${sec}s`;
    }
    const input = $('bulk-ai-input');
    if(input && bulkAi.busy)input.placeholder = bulkAssistantBusyLabel();
  }, 1000);
}

function bulkAssistantSetBusy(on){
  bulkAi.busy = Boolean(on);
  if(on)bulkAssistantStartElapsed();
  else bulkAssistantClearElapsed();
  bulkAssistantSyncUi();
}

function bulkAssistantSyncInputChrome(){
  const input = $('bulk-ai-input');
  const send = $('bulk-ai-send');
  const stop = $('bulk-ai-stop');
  if(!input || !send)return;
  const draft = bulkAssistantDraft();
  const hasText = Boolean(draft.trim());
  const canSend = bulkAssistantCanSend();
  input.disabled = bulkAi.busy || !bulkSelected.size || !canSend;
  input.placeholder = bulkAi.busy ? bulkAssistantBusyLabel()
    : !canSend ? 'Download the assistant first'
    : bulkAssistantTagName() ? 'Type the new value'
    : `Ask AI to edit ${bulkSelected.size} item${bulkSelected.size === 1 ? '' : 's'}…`;
  const removeBtn = $('bulk-ai-tag-remove');
  if(removeBtn)removeBtn.disabled = input.disabled;
  send.hidden = bulkAi.busy;
  send.disabled = input.disabled || !canSend || !hasText;
  if(stop)stop.hidden = !bulkAi.busy;
  const revise = $('bulk-ai-revise');
  if(revise && !revise.hidden)revise.disabled = hasText || bulkAi.busy;
}

function bulkAssistantSyncUi(){
  const onAi = typeof bulkStep !== 'undefined' && bulkStep === 'change'
    && typeof bulkChangeMode !== 'undefined' && bulkChangeMode === 'ai';
  const setup = $('bulk-ai-setup');
  const canSend = bulkAssistantCanSend();
  if(setup)setup.hidden = !onAi || !bulkAssistantIsNeedle() || canSend;
  const compose = $('bulk-ai-compose');
  if(compose)compose.classList.toggle('is-busy', bulkAi.busy);
  const head = $('bulk-ai-chat-head');
  const thread = bulkAssistantThread();
  const hasBubbles = Boolean(thread && thread.children.length > 0);
  if(head)head.hidden = !hasBubbles;
  const empty = $('bulk-ai-empty');
  if(empty)empty.hidden = hasBubbles || !canSend;
  const clear = $('bulk-ai-clear');
  if(clear)clear.disabled = bulkAi.busy;
  const feedback = $('bulk-ai-feedback');
  if(feedback){
    feedback.hidden = !bulkAi.feedback || typeof feedbackFormConfigured !== 'function' || !feedbackFormConfigured();
    feedback.disabled = bulkAi.busy;
  }
  bulkAssistantSyncInputChrome();
  bulkAssistantRenderGuides();
}

// ── Setting guides tray (Needle) ────────────────────────────────────────────
let bulkAiGuidesTimer = 0;
function bulkAssistantScheduleGuides(){
  clearTimeout(bulkAiGuidesTimer);
  bulkAiGuidesTimer = setTimeout(()=>{
    bulkAiGuidesTimer = 0;
    bulkAssistantRenderGuides();
  }, 80);
}

function bulkAssistantRenderGuides(){
  if(bulkAiGuidesTimer){
    clearTimeout(bulkAiGuidesTimer);
    bulkAiGuidesTimer = 0;
  }
  const tray = $('bulk-ai-guides');
  const list = $('bulk-ai-guides-row');
  const input = $('bulk-ai-input');
  if(!tray || !list || !input)return;
  const onAi = typeof bulkStep !== 'undefined' && bulkStep === 'change'
    && typeof bulkChangeMode !== 'undefined' && bulkChangeMode === 'ai';
  if(!onAi || !bulkAssistantIsNeedle() || input.disabled || !bulkAssistantCanSend() || typeof assistantGuideSuggestions !== 'function'){
    tray.hidden = true;
    return;
  }
  const draft = bulkAssistantDraft();
  const existing = bulkAi.session && typeof assistantFocusAlive === 'function' && assistantFocusAlive(bulkAi.session) ? bulkAi.session : null;
  const canRevise = Boolean(typeof assistantGuideCanRevise === 'function' && assistantGuideCanRevise(existing));
  const needsPick = Boolean(existing?.unresolved?.some(item => !item.notice));
  const noticeOnly = Boolean(existing?.unresolved?.length && !needsPick && !draft.trim());
  const guiding = !noticeOnly && Boolean(draft.trim() || needsPick || bulkAi.revising);
  const session = guiding || canRevise ? bulkAssistantEnsureFocusSession() : null;
  if(!session){
    tray.hidden = true;
    return;
  }
  const hintSource = draft.trim() || String(session.currentRequest || (session.requests || []).at(-1) || '');
  const active = guiding && typeof assistantGuideRead === 'function' ? assistantGuideRead(draft, session, true) : null;
  const suggestions = guiding ? assistantGuideSuggestions(session, hintSource) : [];
  const choosing = suggestions.some(item => /^(?:action|field):/.test(item.id));
  const helpText = active && typeof assistantGuideHelp === 'function'
    ? (() => { const h = assistantGuideHelp(active.id); return `${h.description}${h.example ? ` Example: ${h.example}.` : ''}`; })()
    : bulkAi.revising ? 'Last request taken back. Edit it and send.'
    : session.continuationError ? 'Draft kept. Continue, or edit the last request.'
    : session.unresolved?.some(item => item.field === 'guidance') ? 'Choose the setting or action you meant.'
    : needsPick ? 'Pick the setting you meant, then add its value.'
    : '';
  const labelEl = $('bulk-ai-guides-label');
  if(labelEl){
    labelEl.hidden = !guiding;
    labelEl.textContent = active ? 'Change this setting' : choosing ? 'Which one?' : needsPick ? 'Which setting?' : 'Settings you can change';
  }
  const hintEl = $('bulk-ai-hint');
  if(hintEl){
    hintEl.hidden = !helpText;
    hintEl.textContent = helpText;
  }
  const revise = $('bulk-ai-revise');
  if(revise){
    revise.hidden = !canRevise;
    revise.disabled = Boolean(draft.trim()) || bulkAi.busy;
  }
  const sig = `${suggestions.map(item => item.id).join(',')}|${active ? active.id : ''}`;
  if(list.dataset.signature !== sig){
    list.dataset.signature = sig;
    const frag = document.createDocumentFragment();
    for(const item of suggestions){
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'assistant-guide';
      button.dataset.bulkGuide = item.id;
      button.dataset.guideLabel = item.label;
      button.textContent = item.label;
      button.title = /^(?:action|field):/.test(item.id) ? item.label : (typeof assistantGuideHelp === 'function' ? assistantGuideHelp(item.id).description : item.label);
      button.setAttribute('aria-pressed', active && active.id === item.id ? 'true' : 'false');
      frag.append(button);
    }
    list.replaceChildren(frag);
  }
  list.hidden = !suggestions.length;
  tray.hidden = !suggestions.length && !helpText && !canRevise;
}

// ── Thread bubbles & proposals ──────────────────────────────────────────────
function bulkAssistantRetireInlineUndos(){
  bulkAssistantThread()?.querySelectorAll('[data-bulk-inline-undo]').forEach(btn => {
    btn.remove();
  });
}

function bulkAssistantBubble(kind, text, opts = {}){
  const thread = bulkAssistantThread();
  if(!thread)return null;
  const bubble = document.createElement('div');
  bubble.className = `assistant-bubble assistant-bubble-${kind}`;
  const line = document.createElement('p');
  line.textContent = text;
  bubble.append(line);
  if(opts.undo && typeof pendingAction !== 'undefined' && pendingAction){
    bulkAssistantRetireInlineUndos();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bulk-ai-inline-undo';
    btn.dataset.bulkInlineUndo = 'true';
    btn._bulkUndoAction = pendingAction;
    btn.innerHTML = '<i class="ti ti-arrow-back-up" aria-hidden="true"></i><span>Undo</span>';
    bubble.append(btn);
  }
  thread.append(bubble);
  bulkAssistantSyncUi();
  bulkAssistantScrollToEnd();
  return bubble;
}

function bulkEditHandleUndo(action, res){
  bulkAssistantRetireInlineUndos();
  const sheetOpen = Boolean($('bulk-edit-sheet')?.classList.contains('open'));
  if(res && res.ok !== false && Array.isArray(res.restoredHids) && res.restoredHids.length && sheetOpen){
    for(const hid of res.restoredHids)bulkSelected.add(hid);
    bulkAi.targetSig = bulkAssistantTargetSig();
  }
  bulkAi.session = null;
  bulkAi.revising = false;
  if(!sheetOpen)return;
  const thread = bulkAssistantThread();
  if(thread && thread.children.length > 0){
    const cards = thread.querySelectorAll('[data-bulk-proposal].is-retired,[data-bulk-general-preview].is-retired');
    const lastCard = cards.length ? cards[cards.length - 1] : null;
    const kicker = lastCard?.querySelector('.focus-kicker');
    if(kicker)kicker.textContent = 'Undone';
    if(res && res.ok !== false){
      bulkAssistantBubble('say', 'Undone — restored the previous state.');
    }
  }
  if(typeof renderBulkChangeSummary === 'function')renderBulkChangeSummary();
  if(typeof renderBulkEditStep === 'function')renderBulkEditStep();
  if(typeof renderBulkPicker === 'function')renderBulkPicker();
  bulkAssistantSyncUi();
}

function bulkAssistantUserBubble(text, session){
  const bubble = bulkAssistantBubble('user', text);
  if(!bubble)return null;
  const parsed = session && typeof assistantGuideParse === 'function' ? assistantGuideParse(text, session) : null;
  if(!parsed)return bubble;
  const tag = `<span class="assistant-mention assistant-mention-static"><span class="assistant-mention-label">${escapeHtml(parsed.label)}</span></span>`;
  bubble.innerHTML = `<p class="assistant-user-line">${tag}${parsed.rest ? ` <span class="assistant-user-detail">${escapeHtml(parsed.rest)}</span>` : ''}</p>`;
  return bubble;
}

function bulkAssistantShowProposal(opts = {}){
  const session = bulkAi.session;
  const thread = bulkAssistantThread();
  if(!session || !thread || typeof assistantFocusReviewHtml !== 'function')return;
  let card = thread.querySelector('[data-bulk-proposal]:not(.is-retired)');
  const thoughtOpen = Boolean(card && card.querySelector('[data-focus-thought]')?.open);
  const itemsOpen = Boolean(card && card.querySelector('.bulk-ai-preview-items')?.open);
  if(!card){
    card = document.createElement('div');
    card.className = 'assistant-bubble assistant-bubble-say assistant-bubble-review';
    card.dataset.bulkProposal = 'true';
  }
  card.innerHTML = assistantFocusReviewHtml(session, {
    embedded:true,
    live:Boolean(opts.live)
  });
  if(thoughtOpen){
    const details = card.querySelector('[data-focus-thought]');
    if(details)details.open = true;
  }
  if(itemsOpen){
    const details = card.querySelector('.bulk-ai-preview-items');
    if(details)details.open = true;
  }
  if(opts.live){
    card.querySelectorAll('button:not([data-focus-stop]),input,select').forEach(control => { control.disabled = true; });
  }
  thread.append(card);
  if(!opts.live)bulkAi.feedback = session;
  bulkAssistantSyncUi();
  bulkAssistantScrollToEnd();
}

function bulkAssistantRetireProposal(label){
  const card = bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired)');
  if(!card)return;
  card.classList.add('is-retired');
  const heading = card.querySelector('.focus-kicker');
  if(heading && label)heading.textContent = label;
  card.querySelectorAll('.btn-row,[data-focus-drop],[data-focus-stop],[data-focus-stopped],[data-focus-dismiss-issue],[data-focus-llm-offer],.focus-head-badge,.focus-uncertain-note').forEach(row => row.remove());
  card.querySelectorAll('button,input,select').forEach(control => { control.disabled = true; });
}

// ── Needle read loop ────────────────────────────────────────────────────────
function bulkAssistantStop(){
  if(!bulkAi.busy)return;
  const session = bulkAi.session;
  const liveNode = bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired) [data-focus-live-text]');
  const partialText = String((liveNode && liveNode.textContent) || (session && session._liveAnswerText) || '').trim();
  bulkAi.turn += 1;
  bulkAssistantClearElapsed();
  if(session && typeof assistantFocusStopTurn === 'function'){
    assistantFocusStopTurn(session, {partialText});
  }
  if(typeof assistantAbortInference === 'function')assistantAbortInference();
  else if(typeof assistantAbortInFlight === 'function')assistantAbortInFlight();
  bulkAssistantSetBusy(false);
  if(session)bulkAssistantShowProposal();
}

async function bulkAssistantRead(session, text, opts = {}){
  const turn = ++bulkAi.turn;
  if(!session._turnStartedAt)session._turnStartedAt = Date.now();
  bulkAssistantSetBusy(true);
  bulkAssistantShowProposal({live:true});
  try{
    const out = await assistantFocusTurn(session, text, {
      ...opts,
      onProgress:info => {
        if(turn === bulkAi.turn && info && (info.phase === 'staged' || info.phase === 'think')){
          bulkAssistantShowProposal({live:true});
        }
      },
      onToken:typeof assistantFocusLiveStream === 'function'
        ? assistantFocusLiveStream(() => turn === bulkAi.turn) : null
    });
    if(turn === bulkAi.turn && !out?.cancelled)bulkAssistantShowProposal();
  }catch(error){
    if(turn !== bulkAi.turn || error?.name === 'AbortError')return;
    bulkAssistantShowProposal();
    bulkAssistantBubble('say', error?.message || 'The assistant could not read that.');
  }finally{
    if(turn === bulkAi.turn)bulkAssistantSetBusy(false);
  }
}

// ── Non-Needle (Ollama / LM Studio) inline flow ─────────────────────────────
function bulkAssistantRenderGeneralOutcome(out){
  const thread = bulkAssistantThread();
  if(!thread || !out)return;
  if(out.type === 'error'){
    bulkAssistantBubble('say', out.text || 'The assistant ran into an error.');
    return;
  }
  if(out.type === 'answer' || out.type === 'chat'){
    bulkAssistantBubble('say', out.text || 'Done.');
    return;
  }
  if(out.type === 'ask'){
    const bubble = bulkAssistantBubble('say', out.text || 'Could you clarify?');
    if(bubble && Array.isArray(out.choices) && out.choices.length){
      const row = document.createElement('div');
      row.className = 'assistant-suggestions';
      for(const choice of out.choices.slice(0, 4)){
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'assistant-suggest';
        btn.dataset.bulkGeneralChoice = choice;
        btn.textContent = choice;
        row.append(btn);
      }
      bubble.append(row);
    }
    return;
  }
  if(out.type === 'preview' || out.type === 'delete' || out.type === 'complete' || out.type === 'plan'){
    const card = document.createElement('div');
    card.className = 'assistant-bubble assistant-bubble-say assistant-bubble-review';
    card.dataset.bulkGeneralPreview = out.type;
    const summary = out.summary || out.text || 'Review proposed change';
    const items = Array.isArray(out.drafts) ? out.drafts : (out.draft ? [out.draft] : []);
    const listHtml = items.length
      ? `<ul class="bulk-ai-general-list">${items.map(d => `<li><strong>${escapeHtml(d.name || 'item')}</strong></li>`).join('')}</ul>`
      : '';
    const confirmLabel = out.type === 'delete' ? 'delete'
      : out.type === 'complete' ? (out.pendingComplete?.action === 'undo_today' ? 'mark not done' : 'log')
      : out.type === 'plan' ? (out.pendingPlan?.action === 'remove' ? 'remove plan' : 'plan')
      : `save ${items.length > 1 ? `to ${items.length} items` : ''}`.trim();
    card.innerHTML = `<div class="focus-review" data-bulk-general-card>
      <div class="focus-review-head"><p class="focus-kicker">Proposed change</p></div>
      <p class="focus-note">${escapeHtml(summary)}</p>
      ${listHtml}
      <p class="focus-status" data-bulk-general-status role="status"></p>
      <div class="btn-row">
        <button type="button" class="btn primary" data-bulk-general-confirm="${escapeHtml(out.type)}">${escapeHtml(confirmLabel)}</button>
        <button type="button" class="btn" data-bulk-general-discard>discard</button>
      </div>
    </div>`;
    card._bulkOut = out;
    thread.append(card);
    bulkAssistantSyncUi();
    bulkAssistantScrollToEnd();
    return;
  }
  bulkAssistantBubble('say', out.text || 'Done.');
}

async function bulkAssistantCommitGeneral(card, kind){
  const out = card && card._bulkOut;
  const status = card?.querySelector('[data-bulk-general-status]');
  if(!out)return;
  let result = {ok:false, error:'Nothing to save.'};
  if(kind === 'preview' && typeof assistantCommitDrafts === 'function'){
    const drafts = Array.isArray(out.drafts) && out.drafts.length ? out.drafts : (out.draft ? [out.draft] : []);
    result = assistantCommitDrafts(drafts);
  }else if(kind === 'delete' && typeof assistantCommitDelete === 'function'){
    result = assistantCommitDelete(out.pendingDelete);
  }else if(kind === 'complete' && typeof assistantCommitComplete === 'function'){
    result = assistantCommitComplete(out.pendingComplete);
  }else if(kind === 'plan' && typeof assistantCommitPlan === 'function'){
    result = assistantCommitPlan(out.pendingPlan);
  }
  if(!result || !result.ok){
    if(status)status.textContent = result?.error || 'Nothing was saved.';
    return;
  }
  card.classList.add('is-retired');
  card.querySelectorAll('.btn-row').forEach(r => r.remove());
  const kicker = card.querySelector('.focus-kicker');
  if(kicker)kicker.textContent = 'Saved';
  if(bulkAi.general){
    bulkAi.general.drafts = [];
    bulkAi.general.draft = null;
    bulkAi.general.pendingDelete = null;
    bulkAi.general.pendingComplete = null;
    bulkAi.general.pendingPlan = null;
  }
  bulkAi.revising = false;
  bulkAssistantBubble('say', 'Saved.', {undo:true});
  if(typeof refreshOpenViews === 'function')refreshOpenViews();
  else if(typeof render === 'function')render();
  if(typeof bulkOpenedFromHomeSelect !== 'undefined' && bulkOpenedFromHomeSelect && typeof homeSelectExit === 'function'){
    homeSelectExit();
  }
}

// ── Send entry point ────────────────────────────────────────────────────────
async function bulkAssistantSend(text){
  const value = String(text || '').trim();
  if(!value || bulkAi.busy || !bulkSelected.size || !bulkAssistantAvailable())return false;
  if(!bulkAssistantCanSend()){
    bulkAssistantSetComposer(value);
    if(typeof showToast === 'function')showToast('Download the assistant first');
    return false;
  }
  const loaded = await bulkAssistantEnsureLoaded();
  if(!loaded){
    bulkAssistantBubble('say', 'The assistant is unavailable right now.');
    return false;
  }
  bulkAssistantRetireInlineUndos();
  if(!bulkAssistantIsNeedle()){
    const general = bulkAssistantEnsureGeneralSession();
    if(!general)return false;
    const turn = ++bulkAi.turn;
    bulkAssistantBubble('user', value);
    bulkAssistantSetComposer('');
    bulkAssistantSetBusy(true);
    try{
      const out = await runAssistantTurn(value, {session:general, entry:'bulk'});
      if(turn !== bulkAi.turn)return false;
      bulkAssistantRenderGeneralOutcome(out);
    }catch(err){
      if(turn !== bulkAi.turn || err?.name === 'AbortError')return false;
      bulkAssistantBubble('say', typeof assistantFriendlyError === 'function' ? assistantFriendlyError(err) : (err?.message || 'Could not reach the assistant.'));
    }finally{
      if(turn === bulkAi.turn)bulkAssistantSetBusy(false);
    }
    return true;
  }
  const session = bulkAssistantEnsureFocusSession();
  if(!session)return false;
  const hasPureAnswer = Boolean(session.answer && session.answer.text);
  const hasNoticeOnly = Boolean((session.unresolved || []).length && session.unresolved.every(row => row && row.notice));
  if((hasPureAnswer || hasNoticeOnly) && !session.changes.length && !(session.itemActions || []).length && !session.stopped && !(!hasNoticeOnly && (session.unresolved || []).length)){
    bulkAssistantRetireProposal();
    session.answer = null;
    if(hasNoticeOnly)session.unresolved = [];
  }
  const outgoing = typeof assistantGuideOutgoing === 'function' ? assistantGuideOutgoing(value, session) : value;
  const bubble = bulkAssistantUserBubble(outgoing, session);
  const requestIndex = session.requests.length;
  bulkAi.revising = false;
  bulkAssistantSetComposer('');
  await bulkAssistantRead(session, outgoing);
  if(bubble && session.requests.length > requestIndex){
    bubble.dataset.bulkEditRequest = `${session.id}:${requestIndex}`;
  }
  return true;
}

// ── Handoff staged AI changes into Manual Bulk Edit controls ────────────────
function bulkAssistantHandOffToManual(session){
  if(!session || !Array.isArray(session.changes) || !session.changes.length){
    return {ok:false, error:'There are no staged changes to adjust.'};
  }
  let firstOpId = '';
  const setOp = (id, op, value) => {
    const desc = typeof bulkOpById === 'function' ? bulkOpById(id) : null;
    if(!desc)return false;
    const pending = bulkEnsurePending(desc);
    pending.op = op;
    pending.value = value;
    if(!firstOpId)firstOpId = id;
    return true;
  };
  let mapped = 0;
  const unmapped = [];
  const changes = session.changes.slice();
  // Fold timesPerPeriod + periodDays into bulk rhythm op when present.
  const timesCh = changes.find(c => c.field === 'timesPerPeriod');
  const daysCh = changes.find(c => c.field === 'periodDays');
  if(timesCh || daysCh){
    const cur = bulkDefaultValue(bulkOpById('rhythm'), 'set', bulkSelectedRecords());
    const ok = setOp('rhythm', 'set', {
      times:timesCh ? timesCh.value : cur.times,
      days:daysCh ? daysCh.value : cur.days
    });
    if(ok)mapped += 1;
  }
  const fmtClock = min => {
    if(!Number.isFinite(min))return '';
    const h = String(Math.floor(min / 60)).padStart(2, '0');
    const m = String(min % 60).padStart(2, '0');
    return `${h}:${m}`;
  };
  for(const c of changes){
    if(c.field === 'timesPerPeriod' || c.field === 'periodDays')continue;
    let ok = false;
    const f = c.field;
    if(f === 'priority')ok = setOp('priority', 'set', c.value);
    else if(f === 'durationMinutes')ok = setOp('duration', 'set', c.value);
    else if(f === 'pinned')ok = setOp('pinned', c.value ? 'on' : 'off', null);
    else if(f === 'emoji')ok = setOp('emoji', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'emojiBgColor')ok = setOp('color', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'breakable')ok = setOp('breakable', c.value ? 'on' : 'off', null);
    else if(f === 'minChunkMinutes')ok = setOp('minChunk', 'set', c.value);
    else if(f === 'minGapMinutes')ok = setOp('minGap', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'repeatMode')ok = setOp('repeatMode', c.value === 'opportunity' ? 'on' : 'off', null);
    else if(f === 'conditionTrigger')ok = setOp('conditionTrigger', c.value === 'location' ? 'location' : 'weather', null);
    else if(f === 'conditionRadiusM')ok = setOp('conditionRadius', 'set', c.value);
    else if(f === 'dueDate')ok = setOp('dueDate', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : (typeof dateKey === 'function' ? dateKey(c.value) : String(c.value)));
    else if(f === 'dueTime')ok = setOp('eventTime', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : fmtClock(c.value));
    else if(f === 'earlyWindowDays')ok = setOp('earlyWindow', 'set', c.value);
    else if(f === 'delayAllowanceDays')ok = setOp('delayAllowance', 'set', c.value);
    else if(f === 'hardDue')ok = setOp('delayAllowance', 'set', c.value ? 0 : 1);
    else if(f === 'planByDate')ok = setOp('planBy', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : (typeof dateKey === 'function' ? dateKey(c.value) : String(c.value)));
    else if(f === 'allowedWeekdays')ok = setOp('allowedWeekdays', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'preferredWeekdays')ok = setOp('preferredWeekdays', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'allowedMonthDays')ok = setOp('allowedMonthDays', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'preferredMonthDays')ok = setOp('preferredMonthDays', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'allowedOrdinalWeekdays')ok = setOp('allowedOrdinals', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'preferredOrdinalWeekdays')ok = setOp('preferredOrdinals', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'allowedWindow' && (c.op === 'clear' || (c.value?.start?.kind === 'clock' && c.value?.end?.kind === 'clock'))){
      ok = setOp('allowedTime', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : {start:fmtClock(c.value.start.minutes), end:fmtClock(c.value.end.minutes)});
    }else if(f === 'preferredWindow' && (c.op === 'clear' || (c.value?.start?.kind === 'clock' && c.value?.end?.kind === 'clock'))){
      ok = setOp('preferredTime', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : {start:fmtClock(c.value.start.minutes), end:fmtClock(c.value.end.minutes)});
    }else if(f === 'topics'){
      if(c.op === 'clear')ok = setOp('topics', 'clear', null);
      else if(Array.isArray(c.collectionEdits) && c.collectionEdits.length === 1){
        ok = setOp('topics', c.collectionEdits[0].op, c.collectionEdits[0].ids);
      }else ok = setOp('topics', 'replace', c.value || []);
    }else if(f === 'places'){
      if(c.op === 'clear')ok = setOp('places', 'clear', null);
      else if(Array.isArray(c.collectionEdits) && c.collectionEdits.length === 1){
        ok = setOp('places', c.collectionEdits[0].op, c.collectionEdits[0].ids);
      }else ok = setOp('places', 'replace', c.value || []);
    }else if(f === 'locationPrefs'){
      const patch = c.preferencePatch || c.value || {};
      const entries = Object.entries(patch);
      if(c.op === 'clear')ok = setOp('placePref', 'clear', null);
      else if(entries.length === 1)ok = setOp('placePref', 'set', {locationId:entries[0][0], level:entries[0][1]});
    }else if(f === 'weatherProfile'){
      const val = c.op === 'clear' ? {mode:'none', id:''} : {mode:c.value?.mode || 'inherit', id:c.value?.profileId || ''};
      ok = setOp('weatherProfile', 'set', val);
    }else if(f === 'weatherLocationId')ok = setOp('weatherLocation', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'showWeather')ok = setOp('showWeather', c.value ? 'on' : 'off', null);
    else if(f === 'showWeatherAtLocation')ok = setOp('showWeatherAtLocation', c.value ? 'on' : 'off', null);
    else if(f === 'autoCompleteOnVisit')ok = setOp('autoCompleteOnVisit', c.value ? 'on' : 'off', null);
    else if(f === 'autoMarkMinutes')ok = setOp('autoMark', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'timerAutoStopMinutes')ok = setOp('sessionTarget', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    else if(f === 'tapStartsSession')ok = setOp('tapSession', c.value ? 'on' : 'off', null);
    else if(f === 'trackValue')ok = setOp('trackValue', c.value ? 'on' : 'off', null);
    else if(f === 'snoozedUntil'){
      if(c.op === 'clear')ok = setOp('snooze', 'clear', null);
      else if(Number.isFinite(c.value)){
        const dt = new Date(c.value);
        ok = setOp('snooze', 'set', {date:dateKey(c.value), time:`${String(dt.getHours()).padStart(2,'0')}:${String(dt.getMinutes()).padStart(2,'0')}`});
      }
    }else if(f === 'sharedDisplay'){
      const ok1 = setOp('sharedDisplay', c.value === 'hidden' ? 'off' : 'on', null);
      const ok2 = setOp('sharedCompletion', c.value === 'complete' ? 'on' : 'off', null);
      ok = ok1 || ok2;
    }else if(f === 'reminderDnd')ok = setOp('reminderDnd', c.value ? 'on' : 'off', null);
    else if(f === 'reminderSound')ok = setOp('reminderSound', c.op === 'clear' ? 'clear' : 'set', c.op === 'clear' ? null : c.value);
    if(ok)mapped += 1;
    else unmapped.push((typeof assistantFocusField === 'function' && assistantFocusField(f)?.label) || f);
  }
  if(!mapped)return {ok:false, error:'These settings can be saved directly here in Ask AI.'};
  if(typeof setBulkChangeMode === 'function')setBulkChangeMode('manual');
  if(typeof renderBulkEditStep === 'function')renderBulkEditStep();
  const scroller = $('bulk-edit-sheet')?.querySelector('.bulk-edit-scroll');
  if(scroller)scroller.scrollTop = 0;
  requestAnimationFrame(()=>{
    const row = firstOpId ? $('bulk-edit-rows')?.querySelector(`[data-bulk-op-row="${firstOpId}"]`) : null;
    if(row)row.scrollIntoView({block:'center', behavior:'auto'});
    else if(scroller)scroller.scrollTop = 0;
  });
  if(typeof showToast === 'function'){
    if(unmapped.length){
      showToast(`Copied to Manual (${unmapped.join(', ')} stays in Ask AI).`, 4500);
    }else{
      showToast(`Copied ${mapped} change${mapped === 1 ? '' : 's'} to Manual — adjust or review below.`, 3600);
    }
  }
  return {ok:true, mapped, unmapped, firstOpId};
}

// ── Proposal click handler ──────────────────────────────────────────────────
async function bulkAssistantHandleClick(target){
  const inlineUndo = target.closest('[data-bulk-inline-undo]');
  if(inlineUndo){
    const stored = inlineUndo._bulkUndoAction;
    if(typeof pendingAction !== 'undefined' && pendingAction && typeof executeUndo === 'function'){
      executeUndo();
    }else if(stored && (stored.type === 'bulk-focus-edit' || stored.type === 'bulk-action-undo')){
      const res = stored.type === 'bulk-focus-edit'
        ? (typeof assistantFocusUndoBulk === 'function' ? assistantFocusUndoBulk(stored.snapshot) : {ok:false})
        : (typeof assistantFocusUndoBulkAction === 'function' ? assistantFocusUndoBulkAction(stored.snapshot) : {ok:false});
      bulkEditHandleUndo(stored, res);
      if(typeof showToast === 'function')showToast(res && res.ok === false && res.error ? res.error : 'undone');
    }else{
      bulkAssistantRetireInlineUndos();
      if(typeof showToast === 'function')showToast('Nothing left to undo.');
    }
    return;
  }
  if(target.closest('[data-focus-stop]')){
    bulkAssistantStop();
    return;
  }
  // General provider choices / confirm / discard
  const genChoice = target.closest('[data-bulk-general-choice]');
  if(genChoice && !bulkAi.busy){
    void bulkAssistantSend(genChoice.dataset.bulkGeneralChoice);
    return;
  }
  const genConfirm = target.closest('[data-bulk-general-confirm]');
  if(genConfirm && !bulkAi.busy){
    const card = genConfirm.closest('[data-bulk-general-preview]');
    await bulkAssistantCommitGeneral(card, genConfirm.dataset.bulkGeneralConfirm);
    return;
  }
  const genDiscard = target.closest('[data-bulk-general-discard]');
  if(genDiscard && !bulkAi.busy){
    const card = genDiscard.closest('[data-bulk-general-preview]');
    if(card)card.remove();
    if(bulkAi.general){
      bulkAi.general.drafts = [];
      bulkAi.general.draft = null;
      bulkAi.general.pendingDelete = null;
      bulkAi.general.pendingComplete = null;
      bulkAi.general.pendingPlan = null;
    }
    bulkAssistantBubble('say', 'Discarded.');
    return;
  }
  // Needle focus proposal actions
  const session = bulkAi.session;
  const button = target.closest('button');
  if(!session || bulkAi.busy || !button || button.disabled)return;
  if(target.closest('[data-focus-llm-offer]')){
    await assistantLocalLlmHandleOffer(session,target,async offer=>{
      if(bulkAi.session !== session || bulkAi.busy)return;
      await bulkAssistantRead(session,offer.request,{localLlmOffer:offer});
    });
    return;
  }
  const status = text => {
    const line = button.closest('[data-focus-review]')?.querySelector('[data-focus-status]');
    if(line)line.textContent = text;
  };
  const dismiss = target.closest('[data-focus-dismiss-issue]');
  if(dismiss){
    if(typeof assistantFocusDismissIssue === 'function' && assistantFocusDismissIssue(session, dismiss.dataset.focusDismissIssue || '')){
      bulkAssistantShowProposal();
    }
    return;
  }
  if(target.closest('[data-focus-discard]')){
    if(typeof assistantFocusDiscardDraft === 'function')assistantFocusDiscardDraft(session);
    bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired)')?.remove();
    bulkAi.session = null;
    bulkAi.revising = false;
    bulkAssistantBubble('say', 'Discarded staged changes.');
    bulkAssistantSyncUi();
    return;
  }
  if(target.closest('[data-focus-retry]')){
    const req = String(session.stopped && session.stopped.request || session.currentRequest || '').trim();
    if(!req)return;
    session.stopped = null;
    await bulkAssistantRead(session, req);
    return;
  }
  if(target.closest('[data-focus-revise-stopped]')){
    const req = String(session.stopped && session.stopped.request || session.currentRequest || '').trim();
    if(!req)return;
    bulkAssistantSetComposer(req);
    $('bulk-ai-input')?.focus({preventScroll:true});
    return;
  }
  const picked = typeof assistantFocusPickerClick === 'function' ? assistantFocusPickerClick(target) : null;
  if(picked){
    if(!picked.values)return;
    const result = assistantFocusPickValues(session, picked.field, picked.values, picked.preferenceLevel);
    if(result.ok)bulkAssistantShowProposal();
    else status(result.error);
    return;
  }
  const drop = target.closest('[data-focus-drop]');
  if(drop){
    const fields = drop.dataset.focusDrop === 'rhythm' ? ['timesPerPeriod','periodDays','repeatMode'] : [drop.dataset.focusDrop];
    session.changes = session.changes.filter(change => !fields.includes(change.field));
    session.unresolved = session.unresolved.filter(issue => !fields.includes(issue.field));
    if(fields.includes('places') && typeof assistantFocusAskAnywhere === 'function')assistantFocusAskAnywhere(session);
    if(fields.includes('topics'))session.dependencies.topics = [];
    if(fields.includes('weatherRules'))session.dependencies.weatherProfile = null;
    session.savedFingerprint = '';
    session.interpretationApproved = null;
    if(session.stopped)session.stopped = {...session.stopped, hasChanges:session.changes.length > 0};
    bulkAssistantShowProposal();
    return;
  }
  if(target.closest('[data-focus-edit]')){
    const res = bulkAssistantHandOffToManual(session);
    if(!res.ok){status(res.error); return;}
    bulkAi.revising = false;
    bulkAssistantRetireProposal('In manual editor');
    bulkAi.session = null;
    bulkAssistantBubble('say', 'Copied into the manual controls. Review and apply when ready.');
    return;
  }
  if(target.closest('[data-focus-save]')){
    button.disabled = true;
    const result = await assistantFocusCommit(session);
    if(result?.ok){
      bulkAi.revising = false;
      bulkAssistantRetireProposal('Saved');
      if(bulkAi.session === session)bulkAi.session = null;
      const n = Number(result.count || 0);
      bulkAssistantBubble('say', `Saved to ${n} item${n === 1 ? '' : 's'}.`, {undo:true});
      if(typeof bulkOpenedFromHomeSelect !== 'undefined' && bulkOpenedFromHomeSelect && typeof homeSelectExit === 'function'){
        homeSelectExit();
      }
      if(typeof renderBulkChangeSummary === 'function')renderBulkChangeSummary();
      return;
    }
    status(result?.error || 'Nothing was saved.');
    if(result?.stale)bulkAssistantShowProposal();
    else button.disabled = typeof assistantFocusCanSave !== 'function' || !assistantFocusCanSave(session);
    return;
  }
  const choice = target.closest('[data-focus-choice]');
  if(!choice)return;
  const which = choice.dataset.focusChoice;
  const value = choice.dataset.focusValue || '';
  const settle = () => {
    if(bulkAssistantHasWork()){bulkAssistantShowProposal(); return;}
    bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired)')?.remove();
    bulkAi.session = null;
    bulkAssistantSyncUi();
  };
  if(which === 'item-action-skip'){
    assistantFocusSkipAction(session, value);
    settle();
    if(!bulkAssistantHasWork())bulkAssistantBubble('say', 'Okay, nothing was changed.');
    return;
  }
  if(which === 'item-action'){
    const result = assistantFocusCommitAction(session, value);
    if(!result.ok){status(result.error || 'Nothing was saved.'); return;}
    bulkAi.revising = false;
    if(result.action === 'delete'){
      // Prune deleted hids from bulkSelected too.
      const remaining = new Set(load().map(h => h && h.hid));
      for(const hid of [...bulkSelected])if(!remaining.has(hid))bulkSelected.delete(hid);
      if(typeof bulkOpenedFromHomeSelect !== 'undefined' && bulkOpenedFromHomeSelect && typeof homeSelectExit === 'function'){
        homeSelectExit();
      }
      if(typeof renderBulkChangeSummary === 'function')renderBulkChangeSummary();
    }else if(typeof bulkOpenedFromHomeSelect !== 'undefined' && bulkOpenedFromHomeSelect && typeof homeSelectExit === 'function'){
      homeSelectExit();
    }
    settle();
    bulkAssistantBubble('say', assistantFocusActionDoneText(result), {undo:true});
    return;
  }
  if(which === 'resume'){
    await bulkAssistantRead(session, '', {resume:true});
    return;
  }
  if(typeof assistantFocusApplyChoice === 'function' && assistantFocusApplyChoice(session, which, value)){
    bulkAssistantShowProposal();
  }
}

// ── Wiring ──────────────────────────────────────────────────────────────────
document.addEventListener('tings-local-llm-state',()=>{
  if(!bulkAi.busy && bulkAi.session?.localLlmOffer)assistantLocalLlmUpdateOffer(bulkAi.session,bulkAssistantThread());
});
bulkAssistantThread()?.addEventListener('input', event => {
  if(typeof assistantFocusPickerFilter === 'function')assistantFocusPickerFilter(event.target);
});
bulkAssistantThread()?.addEventListener('click', event => {
  if(!event.target.closest('[data-bulk-inline-undo],[data-focus-llm-offer] button,[data-focus-stop],[data-focus-save],[data-focus-edit],[data-focus-discard],[data-focus-dismiss-issue],[data-focus-retry],[data-focus-revise-stopped],[data-focus-choice],[data-focus-drop],[data-focus-pick],[data-focus-option],[data-bulk-general-choice],[data-bulk-general-confirm],[data-bulk-general-discard]'))return;
  event.preventDefault();
  void bulkAssistantHandleClick(event.target);
});
$('bulk-ai-empty')?.addEventListener('click', event => {
  const chip = event.target.closest('[data-bulk-ai-example]');
  if(!chip)return;
  bulkAssistantSetComposer(chip.dataset.bulkAiExample || '');
  $('bulk-ai-input')?.focus({preventScroll:true});
});
$('bulk-ai-clear')?.addEventListener('click', () => {
  bulkAssistantReset({keepSig:true});
  $('bulk-ai-input')?.focus({preventScroll:true});
});
$('bulk-ai-feedback')?.addEventListener('click', () => {
  const focus = bulkAi.feedback;
  if(!focus || bulkAi.busy || typeof feedbackFormConfigured !== 'function' || !feedbackFormConfigured())return;
  const snap = assistantFeedbackFromFocus(focus);
  const transcript = assistantFeedbackTranscript(bulkAssistantThread());
  snap.out.text = transcript.filter(t => t.role === 'assistant').at(-1)?.text || snap.out.text;
  const report = assistantFeedbackReport(snap.out, {...snap.context, thread:bulkAssistantThread()});
  document.activeElement?.blur?.();
  openFeedbackForm({note:assistantFeedbackExpectation(snap.out), context:report, assistant:true});
});
$('bulk-ai-setup-btn')?.addEventListener('click', () => {
  if(typeof openSettingsSheet !== 'function')return;
  openSettingsSheet();
  const body = $('settings-assistant-body');
  const head = document.querySelector('[data-collapse-target="settings-assistant-body"]');
  if(typeof ensureSettingsSectionHydrated === 'function')ensureSettingsSectionHydrated('settings-assistant-body');
  if(body)body.hidden = false;
  if(head){
    head.setAttribute('aria-expanded', 'true');
    requestAnimationFrame(() => head.scrollIntoView({block:'start', behavior:'smooth'}));
  }
});
$('bulk-ai-input')?.addEventListener('input', () => {
  bulkAssistantAbsorbTag();
  bulkAssistantResizeComposer();
  bulkAssistantSyncInputChrome();
  bulkAssistantScheduleGuides();
});
$('bulk-ai-input')?.addEventListener('keydown', event => {
  const input = event.currentTarget;
  if(event.key === 'Backspace' && bulkAssistantTagName() && input.selectionStart === 0 && input.selectionEnd === 0
    && !event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey){
    event.preventDefault();
    bulkAssistantSetTag('');
    bulkAssistantSyncUi();
    return;
  }
  if(event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229)return;
  event.preventDefault();
  void bulkAssistantSend(bulkAssistantDraft());
});
$('bulk-ai-input')?.addEventListener('focus', () => {
  if(typeof updateKeyboardLift === 'function')updateKeyboardLift();
});
$('bulk-ai-send')?.addEventListener('pointerdown', event => { if(event.pointerType !== 'touch')event.preventDefault(); });
$('bulk-ai-send')?.addEventListener('click', () => void bulkAssistantSend(bulkAssistantDraft()));
$('bulk-ai-stop')?.addEventListener('pointerdown', event => { if(event.pointerType !== 'touch')event.preventDefault(); });
$('bulk-ai-stop')?.addEventListener('click', () => bulkAssistantStop());
$('bulk-ai-tag-remove')?.addEventListener('pointerdown', event => { if(event.pointerType !== 'touch')event.preventDefault(); });
$('bulk-ai-tag-remove')?.addEventListener('click', () => {
  bulkAssistantSetTag('');
  bulkAssistantSyncUi();
  $('bulk-ai-input')?.focus({preventScroll:true});
});
$('bulk-ai-guides')?.addEventListener('pointerdown', event => {
  if(event.pointerType !== 'touch' && event.target.closest('button'))event.preventDefault();
});
$('bulk-ai-guides')?.addEventListener('click', event => {
  const guide = event.target.closest('[data-bulk-guide]');
  if(guide && !guide.disabled){
    const session = bulkAi.session;
    if(!session || bulkAi.busy)return;
    const id = guide.dataset.bulkGuide || '';
    if(/^(?:action|field):/.test(id)){
      assistantFocusChoose(session, 'guidance', id);
      bulkAssistantShowProposal();
      bulkAssistantSyncUi();
      return;
    }
    bulkAssistantSetComposer(assistantGuideCompose(bulkAssistantDraft(), guide.dataset.guideLabel, session));
    const input = $('bulk-ai-input');
    input?.focus({preventScroll:true});
    try{ input?.setSelectionRange(input.value.length, input.value.length); }catch(_){}
    return;
  }
  if(event.target.closest('#bulk-ai-revise')){
    const session = bulkAi.session;
    if(!session || bulkAi.busy || bulkAssistantDraft().trim())return;
    const req = assistantGuideRevise(session);
    if(req == null)return;
    bulkAi.revising = true;
    bulkAssistantThread()?.querySelector(`[data-bulk-edit-request="${session.id}:${session.requests.length}"]`)?.remove();
    if(bulkAssistantHasWork())bulkAssistantShowProposal();
    else bulkAssistantThread()?.querySelector('[data-bulk-proposal]:not(.is-retired)')?.remove();
    bulkAssistantSetComposer(req);
    $('bulk-ai-input')?.focus({preventScroll:true});
  }
});
document.addEventListener('tings-needle-state', () => bulkAssistantSyncUi());
