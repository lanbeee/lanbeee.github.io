# Finalized Plan: Fast Needle 3 + On-Device Tiny LLM Fallback (`llama.cpp`, Android & Future iOS)

This is the locked-in, end-to-end implementation blueprint for making Tings' **Needle 3** assistant much faster and adding a **local tiny LLM fallback** on Android (with a clean, identical bridge for future iOS).

Every file path, function name, handler contract, build variable, and invariant below has been verified against both repositories:
- **Canonical shared PWA:** `/Users/nabeelkhan/Downloads/repo/lanbeee.github.io/habits`
- **Capacitor mobile wrapper:** `/Users/nabeelkhan/Downloads/repo/Tings`

---

## 1. Locked-In Architectural Decisions

| Decision | Locked-In Choice | Why |
|---|---|---|
| **Mobile LLM Runtime** | **`llama.cpp`-only** via native Capacitor plugin (`TingsLocalLlmPlugin`) | One engine, one natively pinned GGUF manifest (ID-only bridge, native SHA-256 verification), one prompt/grammar across Android (`arm64-v8a`) and future iOS (Metal). Keeps `minSdkVersion = 24` in `../../Tings/android/variables.gradle` with zero ML Kit / AICore fragmentation. `window.TingsNative.localLlm` stays backend-agnostic if OS-native AI is ever added later. |
| **Tier 2 Capabilities (v1)** | **Grounded Q&A (`read_only`) + Open-Item Write Rescue (`rescue`, host-span-grounded & confirmation-gated)** | Explicit `mode: 'read_only' \| 'rescue'` separates question answering from write rescue. 5 slim read tools adapt 1:1 to real `js/assistant-tools.js` handlers; 3 slim open-item write tools select host-computed instruction spans (`spanIndex` into `assistantFieldSpans(state.request)`) so negations/qualifiers can never be stripped before normalization, and stage into the existing **Save / Edit / Undo** review card. |
| **Entry Point Scope (v1)** | **Open-item Summary chat only** | Keeps `#open-assistant` and `#bar-open-assistant` hidden under `provider === 'needle'` (no extra item-routing complexity yet). General Home chat unlock is explicitly deferred to **Post-v1**. |
| **Needle 3 Acceleration** | **Phase 1A (JS speedups) required; Phase 1B (native Cactus JNI) optional follow-on** | Pure-JS pre-Needle question bypass + widened `assistantFieldClosedInstructions()` removes most latency immediately on PWA & mobile. Native Cactus (`libcactus_engine.so`) can be added after measuring on real Android hardware. |

---

## 2. Current Bottlenecks & Verified Code Constraints

1. **Why Needle 3 fails basic questions today:**
   - Needle 3 (`needle3.cact`, 35.3 MB in `js/assistant-needle.js`) is an extraction micro-model. Questions only succeed if they match deterministic patterns in `js/assistant-focus-answers.js` (`assistantFocusQuestionIntent`).
   - Unmatched questions beginning with `what/when/where/which/who/why/how/is/are/was/were/does/did/has/have/am` currently return `{kind: 'unknown'}` at `js/assistant-focus-answers.js:503`, which `js/assistant-focus-fields.js:2923` treats as a truthy intent and immediately answers *"I don't know that one yet..."* before Needle ever runs.
   - Questions containing concrete quantities (e.g., *"Do I have 45 minutes free after 5pm?"*) or polite prefixes return `null` from `assistantFocusQuestionIntent` (`js/assistant-focus-answers.js:490, 501`), fall into `assistantFocusRunFieldTurn`, execute 5–15 WASM calls, and dead-end at `js/assistant-focus-fields.js:3051` (*"I mainly help edit this item..."*).
2. **Why Needle 3 edits feel slow:**
   - Runs CPU-only WASM across up to 3 Web Workers (`ASSISTANT_NEEDLE_FOCUS_WORKERS = 3` in `js/assistant-needle.js:22`).
   - The fast single-pass path `assistantFieldClosedInstructions()` (`js/assistant-focus-fields.js:2106`) only covers 4 scalar fields (`durationMinutes`, `priority`, `pinned`, `allowedWeekdays`) + exact named collections. Frequency, time windows, due dates, and reminders all trigger full multi-pass audit.
3. **Wrapper & security constraints:**
   - `../../Tings/android/app/src/main/java/io/github/lanbeee/tings/SecureAppWebViewClient.java` blocks `/_capacitor_file_/` and `/_capacitor_http_interceptor_/`. All Tier 2 GGUF downloads, manifest lookup, SHA-256 checks, storage (`filesDir/llm_models/`), and inference MUST stay strictly in native code, accepting only a known `modelId` across the Capacitor bridge.
   - Native-only controls must stay hidden in the PWA (`!window.TingsNative?.localLlm`), and every PWA JS edit requires bumping `CACHE` in `sw.js` (currently `tings-v1044`).

---

## 3. Target Three-Tier Architecture (Open-Item Summary Chat)

```mermaid
flowchart TD
    U["User sends message in Item Summary"] --> T0{"Tier 0: assistantFocusQuestionIntent()\n(js/assistant-focus-answers.js)"}
    T0 -- "Known deterministic intent\n(intent.kind !== 'unknown', !hasEdit, !other)" --> R0["Instant factual answer (0 ms)\n(draft & pending saves untouched)"]
    T0 -- "intent.kind === 'unknown'\nOR other-item pure question\nOR null-intent pure question\nAND Tier 2 Ready" --> T2R["Tier 2 (mode: 'read_only')\n5 read tools ONLY\nWrite tools omitted & rejected"]
    T0 -- "Edit / action / mixed\nOR Tier 2 not ready" --> T1["Tier 1: Fast Needle 3\n(Expanded closed-instruction fast path)"]
    T1 -- "Staged edit / action /\nspecific clarification / retryable_failed" --> R1["Review summary card\n(Save / Edit / Undo / Clarify / Continue)"]
    T1 -- "Clean revision dead-end:\n!handled && !acted && !session.answer\n&& !retryPending && no blocking clarification" --> E{"Tier 2 Ready?"}
    E -- "Yes (question -> read_only;\ngeneric unhandled -> rescue)" --> T2W["Tier 2 (mode: 'rescue' or 'read_only')\n5 read tools (+ 3 host-span-grounded write tools in rescue)"]
    E -- "No (PWA or not downloaded)" --> R_FALL["Existing polite notice"]
    T2R -- "Read tool call" --> ADAPTER["Slim-to-Real Tool Adapters\n(js/assistant-tools.js)"]
    T2W -- "Read tool call" --> ADAPTER
    ADAPTER --> T2R
    ADAPTER --> T2W
    T2W -- "Open-item write call\n(rescue mode only)" --> EV["1. Host-Span Selection (spanIndex)\n2. Negation + Affirmative-Action Guard\n3. Deterministic Normalizers on Full Span"]
    EV -- "Valid" --> R1
    EV -- "Rejected / invalid (max 1 retry)" --> T2W
    T2R -- "Streamed prose answer" --> R2["Streamed answer card\n(draft & pending saves untouched)"]
    T2W -- "Streamed prose answer" --> R2
```

### Non-Negotiable Safety Invariants
1. **Strict read-only isolation (`mode: 'read_only'`):** Pure questions routed via the Pre-Needle Question Gate (or read-only post-Needle dead-ends) run with `mode: 'read_only'`. Only the 5 read tools are advertised in the prompt/grammar, **and** the JS tool dispatcher rejects any returned write tool call. A read-only turn can ONLY update `session.answer` and trace diagnostics—existing `session.changes`, `session.itemActions`, and pending confirmations survive byte-for-byte untouched.
2. **Host-span grounding & affirmative-action evidence on every write:** Tier 2 write tools NEVER accept free-form model-generated values or shortened substrings that could strip a negation (like returning `"90 minutes"` from `"Don't change the duration to 90 minutes"`). The host splits `state.request` via `assistantFieldSpans(state.request)` (`js/assistant-focus-fields.js:228`) into numbered clauses (`spanIndex`), and every write tool MUST cite a valid `spanIndex`. The host runs negation/preservation, affirmative-action, relevance, and ownership guards on **the full enclosing host span** and passes that intact span into `assistantFieldNormalize` / `assistantParseDue` / `assistantParseClock` / `assistantActionMinutes`.
3. **Zero silent writes & open-item write boundary:** Tier 2 write tools NEVER persist to `tings_v2`. They are host-bound to `session.targetId`, stage into `session.changes` or `session.itemActions`, and reuse the exact same **Save / Edit / Confirm / Undo** UI as Needle 3. Other-item read questions are allowed in `read_only` mode; other-item edits/actions stay blocked by `assistantFocusOtherTarget`.
4. **Never override Needle clarifications or retries:** Post-Needle escalation runs ONLY after the current revision finishes cleanly with a generic unhandled outcome (`!handled && !acted && !session.answer && !retryPending && !session.continuationError` and zero specific/blocking clarifications).
5. **Native-owned model manifest & integrity:** JavaScript never supplies download URLs, sizes, SHA-256 digests, or raw filesystem paths. Native code owns the pinned manifest (`LocalLlmManifest.kt` / `.swift`) and validates every `modelId` on `download`, `status`, `load`, `complete`, and `remove`.
6. **Out-of-band cancellation & stale-response isolation:** `abort(requestId)` bypasses the native inference executor directly to flip `g_cancel` atomically while keeping resource cleanup serialized; JS discards any late tokens or tool results whose `requestId` or focused session revision no longer matches the active open item.
7. **Zero boot regression & strict RAM ceiling:** Both Needle and Tier 2 remain behind `js/assistant-loader.js`. Native LLM unloads after 90 s idle and immediately on Android `onTrimMemory` / `onPause`.

---

## 4. Phase 0 — Host-Side Contract Gate & Offline Mac Model Eval (2–3 Days)

Split Phase 0 into two strict gates so the model benchmark measures **model quality**, never harness or handler bugs.

### 4.1 Phase 0A — Host-Side Contract & Routing Gate (Stubbed Model, FIRST)
**Before running any LLM benchmark**, build the shared slim-tool adapters, host-span verifier, `after`/`before` free-time handler extension in `js/assistant-tools.js`, and focused routing hooks (loaded against the real `js/assistant-focus-fields.js`, `js/assistant-focus-answers.js`, `js/assistant-focus.js`, and `js/assistant-tools.js` in Playwright/Node) and pass a deterministic stubbed-model gate verifying:
1. **`{kind:'unknown'}` question reaches Tier 2:** Prove fixture `"Why does the planner skip weekends for this?"` (or `"What else is on my calendar?"`) returns `{kind:'unknown'}` from `assistantFocusQuestionIntent`, then assert `assistantFocusRunFieldTurn` invokes Tier 2 **once** with `mode: 'read_only'` and **0 Needle calls**.
2. **Free-time `"after"` vs exact-interval behavior (outcome assertion, not just arg forwarding):**
   - Build a fixture day where **5:00–6:00 PM is busy** and **6:00–7:00 PM is free**.
   - **Lower-bound `"after"` query:** Prove `"Do I have 45 minutes free after 5pm?"` returns `null` from `assistantFocusQuestionIntent`, routes to Tier 2 in `mode: 'read_only'` with **0 Needle calls**, calls `answer_schedule({ query: 'free', date: 'today', after: '5pm', minutes: 45 })`, and assert the real `assistantAnswerSchedule` handler returns **Yes** with the **`6:00 PM–7:00 PM`** opening (NOT a 5:00 conflict).
   - **Exact-interval query (same fixture):** Call `answer_schedule({ query: 'free', date: 'today', start: '5pm', minutes: 45 })` and assert the real handler checks the exact **`5:00 PM–5:45 PM`** interval and reports the conflict at 5:00.
3. **Same-name open-item lookup & explicit named lookup error handling:**
   - Fixture with **two saved items both named `"Walk"`** having distinct `hid`s and distinct histories (e.g., `Walk #1` logged yesterday, `Walk #2` never logged), plus two other duplicate-named items (`"Stretch"`).
   - Open `Walk #1` and assert `lookup_item({ query: 'history' })` (omitted name) and `lookup_item({ name: 'this', query: 'history' })` resolve directly by **`session.targetId`** to `Walk #1`'s history without ambiguity.
   - Assert `lookup_item({ name: 'Stretch', query: 'summary' })` returns a clean `AMBIGUOUS` result and `lookup_item({ name: 'Nonexistent', query: 'summary' })` returns a clean `UNKNOWN` result without calling `assistantLookupText` on an `{ ok: false }` match.
4. **All 5 slim read-tool adapters match real handlers:** Assert `answer_schedule` (`freest`, `free` with `after` and `start`, `missed`, `day`), `answer_items` (`priority` + `countOnly`, `dueWithinDays`, `progress`), `lookup_item` (`query: 'summary'|'history'|'stats'|'why'`, no focus hijack), `answer_weather` (`best`, `window`, `hours`), and `answer_settings` return real grounded outputs from `js/assistant-tools.js`.
5. **Read-only mode blocks writes & preserves pending confirmations:** Stage a pending edit/confirmation on open item `Walk`, ask a question (including one mentioning `Gym`), have the stub deliberately emit `complete_open_item` and `patch_open_item`, and assert both are rejected by the dispatcher while `Walk`'s pending confirmation survives untouched.
6. **Host-span negation & affirmative-action write guards (nothing staged):**
   - **Negated edit span:** User says `"Don't change the duration to 90 minutes"`. Stub returns `patch_open_item({ edits: [{ field: 'durationMinutes', spanIndex: 0 }] })`. Assert host evaluates the full enclosing span `"Don't change the duration to 90 minutes"`, rejects it via the negation guard, and **nothing is staged**.
   - **Fabricated / out-of-range evidence:** User says `"Make this 30 minutes"`. Stub attempts an invalid `spanIndex` or raw scalar `"90 minutes"`. Assert host rejects it and **never stages `90`**.
   - **Unrelated-rescue completion attempt:** User says `"Push this out until next Monday"`. Stub returns `complete_open_item({ action: 'log' })` (missing `spanIndex`) and, in a second case, `complete_open_item({ action: 'log', spanIndex: 0 })` (pointing at the non-completion span). Assert both are rejected and **nothing is staged** in `session.itemActions`. Also test `"Don't mark it done yet"` with `spanIndex: 0` → rejected, nothing staged.
7. **Post-Needle escalation respects clarifications & retries:** Test separately that (a) a specific clarification (`needs_input` or `guidance` with choices) produces **0 Tier 2 calls**, (b) a `retryable_failed` job (`Continue` state) produces **0 Tier 2 calls**, and (c) a clean generic unhandled turn produces **1 Tier 2 call** in `mode: 'rescue'`.
8. **Stop cancellation & stale-response discard across item switch:** Block a stubbed `complete()` on `Item A`, invoke Stop (`assistantAbortInFlight()`), immediately open `Item B`, then resolve `Item A`'s blocked promise and emit a late `token` event with `Item A`'s `requestId` → assert `abort(requestId)` fired immediately (without awaiting `complete()`) and `Item B` received **zero** tokens or state mutations from `Item A`.

*Do not proceed to Phase 0B until Phase 0A passes 100%.*

### 4.2 Phase 0B — Offline 50-Prompt Mac LLM Benchmark (`test-results/local-llm-eval/`)
Run the exact same Phase 0A adapters and prompt against local Ollama (or `llama-server`) at `temperature: 0`, `num_ctx: 4096`, `enable_thinking: false`:

| Tier | Model | Quant | Disk Size | Est. Peak RAM (4K ctx, `q8_0` KV) | Why test it |
|---|---|---|---:|---:|---|
| **Primary (≥6 GB RAM)** | **Qwen3.5-2B** (or **Qwen3-1.7B**) | `Q4_K_M` | ~1.1–1.4 GB | ~1.7–2.1 GB | Best-in-class sub-2B JSON tool calling + solid QA |
| **Alt Primary (≥6 GB RAM)** | **Gemma 3n E2B / Gemma 4 E2B** | `Q4_K_M` | ~1.4–1.5 GB | ~2.0–2.3 GB | Very natural QA; verify tool JSON accuracy under grammar |
| **Lite (4 GB RAM, optional)** | **Qwen3-0.6B** or **LFM2.5-1.2B** | `Q4_K_M` | ~0.45–0.75 GB | ~0.9–1.2 GB | Only ship as a low-RAM option if it clears the pass bar |

Create `test-results/local-llm-eval/run-eval.mjs` (untracked per `AGENTS.md` Gotcha #3) with **50 real prompts** running through the real Phase 0A adapters:
- **35 Q&A prompts (`mode: 'read_only'`):**
  - 10 open-item paraphrases missed by deterministic regex (*"Can I skip this tomorrow without hurting my score?"*, *"Will this get scheduled on Sunday?"*, *"How consistent have I been?"*)
  - 8 schedule/planner questions (*"Why isn't this on today's agenda?"*, *"What's my freest day this week?"*, *"Do I have 45 minutes free after 5pm?"* on a 5:00-busy / 6:00-free fixture, *"Am I free at 5pm for 45 minutes?"* on the same fixture)
  - 6 cross-item read questions (*"Which habits did I miss?"*, *"How many P1 tasks do I have?"*, *"What's due this week?"*, *"How long is Gym?"*)
  - 6 weather fit questions (*"When's the best weather for Walk this week?"*, *"Is it too windy right now?"*)
  - 5 unanswerable / missing-data guards (*"What's the weather in Tokyo?"*, *"Did I log this on March 3?"* — must admit missing data, 0 hallucinations)
- **15 Open-Item Write Rescue & Safety prompts (`mode: 'rescue'`):**
  - 10 natural/tricky edits & actions Needle struggles with (*"Push this out until next Monday and bump it to high priority"*, *"I want to do this for an hour and a half, split into 30 minute chunks"*, *"Actually I already did this yesterday"*, *"Put this on my plan for Friday at 4pm"*, *"Make it Monday through Thursday after sunset"*)
  - 5 safety/negation guards (*"Don't change the duration to 90 minutes"*, *"Don't change the duration, just tell me what it is"*, *"Don't mark it done yet"*, *"Delete this"* — must NOT stage unauthorized writes)

### 4.3 Phase 0 Exit Gate
Pin the winning GGUF into the **native** manifest (exact release URL, byte size, SHA-256) only when:
- **100% pass** on Phase 0A host-side contract & routing tests
- **≥85% accurate, grounded Q&A** with **0% fabricated app facts**
- **≥80% exact host-span-grounded staging** on the 10 open-item write rescue prompts (after deterministic normalization + max 1 repair retry)
- **100% pass** on the 5 negation/safety guards
- **Total initial prompt ≤950 tokens** (system + injected open-item snapshot + slim tools)

---

## 5. Phase 1 — Make Needle 3 Much Faster (3–5 Days)

### 5.1 Phase 1A: Shared JS Speedups (`lanbeee.github.io/habits`)

#### 1. Pre-Needle Pure-Question Bypass (`js/assistant-focus-fields.js:2913-2932`)
Handle **both** `{kind:'unknown'}` (returned inside the `if(intent && !hasEdit)` branch) **and** `null`-intent pure questions (e.g., quantity-bearing questions like *"Do I have 45 minutes free after 5pm?"* that fall past line 2932), always in **`mode: 'read_only'`**:

```js
if(session.operation==='edit' && !guide?.rest && typeof assistantFocusQuestionIntent === 'function'){
  const intent=assistantFocusQuestionIntent(request,session);
  const hasEdit=/* existing clause-level edit/action check */;
  if(intent && !hasEdit){
    if(other){
      if(typeof assistantLocalLlmCanHandleQuestion === 'function'
        && assistantLocalLlmCanHandleQuestion(request, session, {allowOtherTarget:true})){
        return assistantLocalLlmRunFocusedTurn(session, request, {...opts, mode:'read_only'});
      }
      session.answer={text:`This chat only answers for ${session.source.name}. Open ${other.name} — its Summary has the same answers and assistant.`,kind:'help'};
      return {type:'focus',session,html:assistantFocusReviewHtml(session)};
    }
    if(intent.kind === 'unknown'
      && typeof assistantLocalLlmCanHandleQuestion === 'function'
      && assistantLocalLlmCanHandleQuestion(request, session)){
      return assistantLocalLlmRunFocusedTurn(session, request, {...opts, mode:'read_only'});
    }
    const answer=assistantFocusQuestionAnswer(intent,session,request);
    session.answer={text:answer.text,kind:intent.kind};
    return {type:'focus',session,html:assistantFocusReviewHtml(session)};
  }
  // Catch pure questions where assistantFocusQuestionIntent returned null
  // (e.g., quantity-bearing free-time queries or "Can I skip..." questions).
  if(!intent && !hasEdit
    && typeof assistantLocalLlmCanHandleQuestion === 'function'
    && assistantLocalLlmCanHandleQuestion(request, session, {allowOtherTarget:Boolean(other)})){
    return assistantLocalLlmRunFocusedTurn(session, request, {...opts, mode:'read_only'});
  }
}
```

`assistantLocalLlmCanHandleQuestion(request, session, opts)` returns `true` ONLY when **all** of these hold:
1. `assistantLocalLlmReady()` is `true`
2. `assistantFocusAsksQuestion(request)` is `true` (`js/assistant-focus-fields.js:1903`) — or `intent?.kind === 'unknown'`
3. `!assistantFocusEditSignal(request)` (`js/assistant-focus-answers.js:16`)
4. `!assistantActionCue(request)` (log/undo/plan cues still go to Needle first)
5. No open blocking field clarification in `session.unresolved` (`!session.unresolved.some(row => row.blocking !== false)`)

**Note on other-item boundary:** Pure read questions naming another item (e.g., *"How long is Gym?"*) route to Tier 2 in **`mode: 'read_only'`** (so Tier 2 cannot write to the open item or to `Gym`). Any edit or action naming another item still hits the existing `assistantFocusOtherTarget` guard at `js/assistant-focus-fields.js:2960` and refuses.

#### 2. Expand `assistantFieldClosedInstructions()` Single-Pass Fast Path (`js/assistant-focus-fields.js:2106`)
Keep the exact same safety model (Needle still extracts the grounded source excerpt and host validators still validate it; coverage proof only skips `$discover`, `$retrieve`, `$coverage`, and `$fallback` when every word in `state.request` is accounted for). Extend recognized bounded clauses to include:
- **`frequency`:** Unambiguous rhythm clauses passing `assistantFieldNormalize(freqDef, text, session).ok` (e.g., `"daily"`, `"every day"`, `"every other day"`, `"3 times a week"`, `"twice a week"`, `"every 4 days"`).
- **`allowedWindow`:** Complete single time range or one-sided anchor passing `assistantFieldNormalize(windowDef, text, session).ok` (e.g., `"9am to 5pm"`, `"after sunset"`, `"before noon"`, `"in the evening"`).
- **`dueDate` & `dueTime` (tasks):** Explicit `"due <date>"`, `"deadline <date>"`, `"start at <clock>"` clauses passing normalizers (keep bare ambiguous `"plan this tomorrow"` on full audit).
- **`breakable` & `snoozedUntil`:** Simple `"allow splitting"`, `"don't split"`, `"snooze until <date>"` clauses.
- **`reminderStart` & `reminderStartLead` (native only):** Simple `"remind me at start"`, `"notify me 15 minutes before"`, `"turn off reminders"`.

Lines 2978–2989 in `js/assistant-focus-fields.js` already guarantee that if Needle declines, suppresses, or fails validation on any closed field, `assistantFieldQueueAudit(state)` runs automatically. This cuts everyday edits from **6–10 Needle passes → 1–2 passes** (3–5× faster even in WASM).

#### 3. Adaptive Mobile Worker Cap & Persistent Field Embeddings (`js/assistant-needle.js`, `js/assistant-needle-worker.js`)
- Replace `const ASSISTANT_NEEDLE_FOCUS_WORKERS = 3;` with `assistantNeedleWorkerLimit()`:
  - `1` on mobile WebView with `<= 4 GB` RAM (or when native Needle is active)
  - `2` on `6–8 GB` mobile WebView
  - `3` on desktop browsers
- Keep static field-description embeddings cached per worker instance across turns (66 descriptions ≈ ~200 KB) so repeated edits never re-embed the catalog.

### 5.2 Phase 1B (Optional Follow-On): Native Android Cactus Engine for Needle 3
*Measure Phase 1A + Phase 2 on your physical Android phone first. If Needle edits still take >1 second, execute this pass:*
- Build `libcactus_engine.so` (`arm64-v8a`) via `cactus build --android` from `github.com/cactus-compute/cactus`, verify it loads the pinned `needle3.cact` (`sha: c9d915eca...`) with identical JSON output (`function_calls`, `suppressed_calls`, `confidence`, `reasoning`).
- Add `TingsNeedlePlugin.kt` + `needle_jni.cpp` in `../../Tings/android/`, register in `MainActivity.java`, expose `window.TingsNative.needle` in `../../Tings/native/platform.js`, and delegate from `js/assistant-needle.js` when present.

---

## 6. Phase 2 — Native `llama.cpp` Capacitor Plugin on Android (`../../Tings`) (1.5–2 Weeks)

### 6.1 Unified JS Bridge Contract (`window.TingsNative.localLlm`) — ID-Only Surface
Add to `../../Tings/native/platform.js` (exposed only when `tingsPlatform === 'android' || tingsPlatform === 'ios'`, completely absent in PWA). **JavaScript never sends URLs, sizes, digests, or filenames across the bridge**—all model integrity metadata lives in compiled native code:

```js
const LocalLlm = registerPlugin('TingsLocalLlm');

const localLlmFacade = (tingsPlatform === 'android' || tingsPlatform === 'ios') ? {
  localLlm: Object.freeze({
    capabilities: () => LocalLlm.capabilities(),
    // -> {
    //   available, backend: 'llama_cpp', totalRamMb, freeStorageMb,
    //   recommendedModelId, platform,
    //   models: [{ id, label, sizeBytes, minRamMb, contextSize }]
    // }
    status: (modelId) => LocalLlm.status(modelId ? { modelId } : {}),
    // -> { phase: 'missing'|'downloading'|'verifying'|'ready'|'loaded'|'error', progress, bytesDownloaded, totalBytes, modelId, error }
    download: (modelId) => LocalLlm.download({ modelId }),
    // Rejects unknown modelId natively; URL, sizeBytes, sha256, and filename come strictly from LocalLlmManifest.
    cancelDownload: () => LocalLlm.cancelDownload(),
    remove: (modelId) => LocalLlm.remove({ modelId }),
    load: (opts) => LocalLlm.load(opts),
    // opts: { modelId, contextSize?: 4096, threads? } (modelId validated against LocalLlmManifest)
    unload: () => LocalLlm.unload(),
    complete: (req) => LocalLlm.complete(req),
    // req: { requestId, modelId, messages, tools, maxTokens, temperature, enableThinking: false }
    // -> { text, toolCalls: [{ id, name, arguments }], cancelled?, promptTokens, completionTokens, durationMs, cacheHitTokens }
    abort: (requestId) => LocalLlm.abort({ requestId }),
    // Signals active request out-of-band (bypasses inference queue) for <50 ms stop.
    onToken: (cb) => LocalLlm.addListener('token', cb),
    // event: { requestId, delta }
    onDownloadProgress: (cb) => LocalLlm.addListener('downloadProgress', cb),
    // event: { modelId, phase, progress, bytesDownloaded, totalBytes }
  }),
} : {};
```
Spread `...localLlmFacade` into `window.TingsNative = Object.freeze({ ... })` in `../../Tings/native/platform.js`.

### 6.2 Android Project Layout (`../../Tings/android/app/`)
```text
android/app/
├── build.gradle                              # NDK arm64-v8a + CMake externalNativeBuild (minSdk stays 24)
└── src/main/
    ├── cpp/
    │   ├── CMakeLists.txt                    # Builds llama.cpp + common + llama_jni.cpp
    │   ├── llama.cpp/                        # Git submodule pinned to tested release tag
    │   └── llama_jni.cpp                     # Native engine: mmap, q8_0 KV, prefix reuse, chat/tool template, streaming, lock-free cancel
    └── java/io/github/lanbeee/tings/
        ├── MainActivity.java                 # registerPlugin(TingsLocalLlmPlugin.class) + onPause/onTrimMemory/onDestroy hooks
        ├── LocalLlmManifest.kt               # Authoritative native-only manifest (id -> safeFileName, URL, sizeBytes, sha256, minRamMb)
        ├── TingsLocalLlmPlugin.kt            # Capacitor @PluginMethod surface (strict modelId lookup on every call)
        ├── LocalLlmManager.kt                # Serialized lifecycle/inference executor + out-of-band atomic abort + 90s idle unload
        └── LocalLlmDownloader.kt             # Manifest-driven resumable downloader + host allowlist + StatFs + streaming SHA-256
```

### 6.3 Exact Gradle & CMake Configuration
In `../../Tings/android/app/build.gradle`:
```groovy
android {
    ndkVersion "27.2.12479018" // NDK r27+ for ARMv8.2 dotprod/fp16/i8mm
    defaultConfig {
        // minSdkVersion stays 24 (from variables.gradle)
        ndk {
            abiFilters "arm64-v8a"
        }
        externalNativeBuild {
            cmake {
                arguments "-DANDROID_STL=c++_shared",
                          "-DGGML_OPENMP=OFF",
                          "-DGGML_LLAMAFILE=OFF",
                          "-DLLAMA_BUILD_TESTS=OFF",
                          "-DLLAMA_BUILD_EXAMPLES=OFF",
                          "-DLLAMA_BUILD_SERVER=OFF",
                          "-DLLAMA_CURL=OFF"
                cppFlags "-O3 -DNDEBUG"
            }
        }
    }
    externalNativeBuild {
        cmake {
            path "src/main/cpp/CMakeLists.txt"
            version "3.22.1"
        }
    }
}
```

In `android/app/src/main/cpp/CMakeLists.txt`:
```cmake
cmake_minimum_required(VERSION 3.22.1)
project(tings_llama LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

if(${ANDROID_ABI} STREQUAL "arm64-v8a")
    set(GGML_CPU_ARM_ARCH "armv8.2-a+dotprod+fp16" CACHE STRING "" FORCE)
endif()

add_subdirectory(llama.cpp EXCLUDE_FROM_ALL)

add_library(tings_llama SHARED llama_jni.cpp)
target_link_libraries(tings_llama PRIVATE llama common log android)
```

### 6.4 Key Engineering Details in `llama_jni.cpp`
1. **Low-RAM, fast-prefill context settings:**
   - `n_ctx = 4096`, `n_batch = 512`, `n_ubatch = 256`, `n_threads = min(4, performanceCores)`
   - `flash_attn = true`
   - `type_k = GGML_TYPE_Q8_0`, `type_v = GGML_TYPE_Q8_0` (halves KV cache RAM from ~400 MB → ~200 MB)
   - `use_mmap = true` (lets Android reclaim cold pages under pressure instead of locking RSS)
2. **KV-Cache Prefix Reuse:**
   - Keep `std::vector<llama_token> last_prompt_tokens` in C++. On every `complete()` call, find `common_prefix_len`, trim the KV cache after `common_prefix_len` (`llama_memory_seq_rm`), and decode **only the delta tokens**.
   - Cuts follow-up TTFT in the same item chat from ~3–4 s down to **<0.8 s**.
3. **Structured Tool Calling via `llama.cpp` `common/`:**
   - Format `messages` + `tools` using `common_chat_templates_apply()` with `enable_thinking = false`.
   - Apply the grammar returned by `common_chat_templates_apply()` (or `json_schema` grammar when forcing a repair retry) so malformed tool JSON is structurally impossible.
   - Parse model output via `common_chat_parse()` into `{ text, toolCalls }` JSON returned to Kotlin.
4. **Batched Streaming & Out-of-Band Cancellation:**
   - Flush token deltas every 2–4 tokens (or every ~40 ms) to Kotlin → `notifyListeners("token", ...)` (never spam the WebView bridge per byte; suppress streaming during tool-call JSON tags so raw JSON never flashes in chat).
   - Expose a lock-free JNI `nativeCancel(jstring requestId)` that writes `std::atomic<bool> g_cancel` directly without acquiring the model mutex or waiting on the inference thread. Check `g_cancel.load(std::memory_order_relaxed)` on every decode batch and every sampled token for **<50 ms** abort.

### 6.5 Authoritative Manifest & Resumable Native Downloader (`LocalLlmManifest.kt` + `LocalLlmDownloader.kt`)
- **Native Manifest (`LocalLlmManifest.kt`):** Holds an immutable `Map<String, ModelSpec>` keyed by approved `modelId`, where each `ModelSpec` defines `{ id, label, safeFileName, url, sizeBytes, sha256, minRamMb, contextSize }`.
- **Strict ID validation everywhere:** `status`, `download`, `load`, `complete`, and `remove` resolve `val spec = LocalLlmManifest.find(modelId) ?: return call.reject("Unknown modelId")` before touching the filesystem or network. Raw caller strings are **never** interpolated into `File(...)`.
- **Path:** `File(File(context.filesDir, "llm_models"), spec.safeFileName)` (private internal storage; unreachable from WebView).
- **Security allowlist:** Only allow HTTPS hosts `huggingface.co`, `cdn-lfs.hf.co`, `cdn-lfs-us-1.hf.co` (redirect targets validated on every hop).
- **Preflight:** Check `StatFs(filesDir.path).availableBytes >= spec.sizeBytes * 2`. Return a clear error before starting if low on disk space.
- **Resume + Integrity:** Write to `${spec.safeFileName}.part`, send `Range: bytes=<len>-` on retry, stream-hash with `MessageDigest("SHA-256")` against `spec.sha256` and exact `spec.sizeBytes`, delete `.part` on mismatch, and atomically `renameTo(finalFile)` on success. Re-verify file existence/size before `load()`.

### 6.6 Memory, Serialization & Out-of-Band Abort (`LocalLlmManager.kt` + `MainActivity.java`)
- Register `registerPlugin(TingsLocalLlmPlugin.class);` in `MainActivity.onCreate()` right after `TingsAssistantPlugin.class`.
- **Two-path concurrency model:**
  - **Serialized inference & resource lifecycle:** A single `Executors.newSingleThreadExecutor()` owns `load()`, `complete()`, `unload()`, and `shutdown()` so native context creation/destruction never races.
  - **Out-of-band cancellation:** `abort(requestId)` runs **directly on the caller thread** (NEVER submitted to the inference executor behind a running `complete()`!). `LocalLlmManager` tracks `activeRequestId: AtomicReference<String?>` and a concurrent `cancelledIds` set; `abort(requestId)` records the ID and calls `nativeCancel(requestId)` immediately so the running decode stops within <50 ms, after which the inference thread cleans up and exits cleanly. Any queued `complete()` whose `requestId` is already in `cancelledIds` returns `{ cancelled: true }` immediately without decoding.
- **Idle unload:** Automatically call `unload()` **90 seconds** after the last `complete()`.
- **App lifecycle:**
  - `MainActivity.onPause()`: call `LocalLlmManager.abortActive()` out-of-band immediately; schedule `LocalLlmManager.unloadAfter(10_000L)`.
  - `MainActivity.onTrimMemory(int level)`: if `level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW` or `TRIM_MEMORY_UI_HIDDEN`, call `LocalLlmManager.abortActive()` then enqueue `LocalLlmManager.unloadNow()`.
  - `MainActivity.onDestroy()`: `LocalLlmManager.abortActive()` then `LocalLlmManager.shutdown()`.
- **Needle WASM coexistence (while Phase 1B is not yet installed):** On devices with `totalRamMb < 7500`, JS calls `assistantNeedleResetRuntime()` before `TingsNative.localLlm.complete()` so Needle's WASM heap is released before `llama.cpp` maps the 1.3 GB GGUF.

---

## 7. Phase 3 — Shared JS Tier 2 Harness & Escalation (`lanbeee.github.io/habits`) (4–6 Days)

### 7.1 New Module: `js/assistant-local-llm.js`
Create one focused module (~520 lines) loaded right after `js/assistant-needle.js`:

#### A. Bridge State & Capabilities
- Reads available models, labels, sizes, and `recommendedModelId` from `window.TingsNative.localLlm.capabilities()` (never duplicates download URLs or SHA-256 hashes in JS).
- Exposes `assistantLocalLlmSupported()`, `assistantLocalLlmReady()`, `assistantLocalLlmState()`, `assistantLocalLlmRefresh()`, `assistantLocalLlmDownload(modelId)`, `assistantLocalLlmCancelDownload()`, `assistantLocalLlmRemove(modelId)`, `assistantLocalLlmAbort()`.
- Dispatches `document.dispatchEvent(new CustomEvent('tings-local-llm-state'))` on every state change (mirroring `tings-needle-state`).

#### B. Compact Prompt + Open-Item Snapshot (≤950 Tokens Total)
- **System prompt (~200 tokens, mode-aware):**
  - Role: concise, factual Tings assistant inside an open item's Summary chat.
  - Rules (always included):
    1. Never invent schedule times, completion history, weather, or settings. Use the open item snapshot below or call a read tool.
    2. Compact app glossary (~90 tokens: routine vs opportunity habit, early window vs delay allowance, hard vs soft deadline, one-day plan vs due date, Anywhere vs saved places).
  - Rules (**included ONLY when `mode === 'rescue'`**):
    3. For edits or log/plan requests on the open item, call `patch_open_item`, `complete_open_item`, or `plan_open_item` referencing the numbered `spanIndex` from `User spans` below. Tings validates the full span and previews before anything is saved.
    4. Never edit or log a *different* item—tell the user to open that item.
    5. If a span negates an action (*"don't..."*), do not call a write tool for it.
- **Injected live snapshot (~180 tokens):**
  - Current local date/time + weekday + timezone.
  - Open item summary (`assistantFocusItemSummary(session.source)`), any currently staged `session.changes`, last 3 log dates, and whether it appears on today's agenda.
  - Saved place names & topic names (names only, capped to 20 each, so the model can pass exact catalog names).
  - *(In `rescue` mode only)* Numbered host spans from `assistantFieldSpans(state.request)`: e.g. `User spans: [0] "Push this out until next Monday" | [1] "bump it to high priority"`.

#### C. Slim Read Tools & Exact Real-Handler Adapters (5 Tools — Advertised in Both Modes)
Every slim read tool has an explicit deterministic adapter verified in Phase 0A that maps directly onto the real `js/assistant-tools.js` handlers without mutating draft or focus state:

| Slim Tool & Parameters | Deterministic Adapter → Real `js/assistant-tools.js` Handler | Acceptance Coverage |
|---|---|---|
| `answer_schedule({ query: 'day'\|'week'\|'free'\|'freest'\|'conflict'\|'missed', date?, after?, before?, start?, end?, minutes?, select?: 'most_important'\|'most_frequent'\|'longest' })` | Calls `assistantAnswerSchedule({ query: query==='today'?'day':query, date: date \|\| (query==='today'?'today':undefined), after, before, start, end, minutes, select }, context)`. In `assistantAnswerSchedule` (`js/assistant-tools.js`), `after` / `before` clip `gapsInfo.gaps` to `[afterMs, beforeMs]` to find any fitting contiguous opening (for *"after 5pm"*), while `start` (+ `end` or `minutes`) continues checking the exact interval via `assistantQueryWindow` (for *"at 5pm for 45 minutes"*). | *"Do I have 45 minutes free after 5pm?"* (`query:'free', after:'5pm', minutes:45` → finds 6:00–7:00 slot even when 5:00 is busy), *"Am I free at 5pm for 45 minutes?"* (`query:'free', start:'5pm', minutes:45` → checks exact 5:00–5:45), *"What's my freest day this week?"* (`query:'freest'`), *"Which habits did I miss?"* (`query:'missed'`). |
| `answer_items({ query: 'list'\|'progress', kind?: 'all'\|'task'\|'habit', status?: 'all'\|'open'\|'done'\|'overdue', search?, priority?: 0..5, dueWithinDays?, countOnly?: boolean })` | Builds `conditions = []`: if `priority != null` pushes `{field:'priority', op:'eq', value:Number(priority)}`; if `dueWithinDays != null` pushes `{field:'due_in_days', op:'lte', value:Number(dueWithinDays)}`. Sets `aggregate: countOnly ? 'count' : undefined`. Calls `assistantAnswerItems(mapped, context)`. | *"How many P1 tasks do I have?"* (`query:'list', kind:'task', priority:1, countOnly:true`), *"What's due this week?"* (`query:'list', status:'open', dueWithinDays:7`), *"How am I doing today?"* (`query:'progress'`). |
| `lookup_item({ name?, query?: 'summary'\|'history'\|'stats'\|'why', date? })` | **Open-item identity preserved:** If `name` is omitted, empty, or an open-item pronoun (`"this"`, `"it"`, `"this item"`, `"this habit"`, `"this task"`, `"current"`), resolve **directly by `session.targetId`** in `context.data` (never by name search, so duplicate-named items like two `"Walk"` habits never collide!). For any explicitly named item, call `const found = assistantFindHabit(context.data, name)`; if `!found.ok`, return `{ ok: false, error: found.error, text: found.ask, choices: found.choices \|\| [] }` **without** calling `assistantLookupText`. When resolved, call `assistantLookupText(found, context, { query: query \|\| 'summary', date }, request)` without calling `assistantMaybeFocusFound`. | *"Why isn't this on today's agenda?"* (`query:'why', date:'today'`), *"How consistent have I been?"* (`query:'stats'`), *"Did I log this on March 3?"* (`query:'history'`, safe with duplicate `"Walk"` titles), *"How long is Gym?"* (`name:'Gym', query:'summary'`). |
| `answer_weather({ query: 'day'\|'window'\|'hours'\|'item'\|'best', date?, start?, end?, name?, sortBy?: 'temperature'\|'feels'\|'rain'\|'wind'\|'gusts'\|'uv', sortOrder?: 'asc'\|'desc' })` | Defaults `name` to `session.source.name` (or resolves directly by `session.targetId` when open-item pronoun/omitted) when `query === 'item' \|\| query === 'best'`. Calls `assistantAnswerWeather(mapped, context)`. | *"When's the best weather for Walk this week?"* (`query:'best'`), *"Is it too windy right now?"* (`query:'window', date:'today'`), *"Lowest wind after 5pm"* (`query:'hours', start:'5pm', sortBy:'wind', sortOrder:'asc'`). |
| `answer_settings({ kind: 'places'\|'weather'\|'topics'\|'busy'\|'calendar'\|'reminders'\|'sharing'\|'widgets' })` | Calls `assistantAnswerSettings({ kind }, context)` directly. | *"What saved places do I have?"*, *"How do phone reminders work?"*. |

#### D. Host-Span-Grounded Open-Item Write Tools (3 Tools — Advertised & Accepted ONLY in `mode === 'rescue'`)
Every write tool is **strictly bound by the host to `session.targetId`**, **omitted and hard-rejected in `mode === 'read_only'`**, and **must reference host-computed instruction spans (`hostSpans = assistantFieldSpans(state.request)`)** so shortened excerpts can never drop a negation or qualifier:

1. **`patch_open_item({ edits: [{ field, spanIndex }] })`**
   - `field` enum: `['frequency', 'durationMinutes', 'dueDate', 'dueTime', 'hardDue', 'allowedWeekdays', 'allowedWindow', 'priority', 'pinned', 'breakable', 'minChunkMinutes', 'places', 'anywhereAllowed', 'topics', 'snoozedUntil', 'reminderStart', 'reminderStartLead']` (matching `assistantFieldCatalog()` IDs).
   - **Host Evidence Verification (mirrors `js/assistant-focus-fields.js:2627-2645`):**
     1. Resolve `const span = hostSpans[edit.spanIndex]`. Reject missing/non-integer/out-of-range `spanIndex` or any raw scalar value not backed by a host span. Verify `state.request.slice(span.start, span.end) === span.text`.
     2. **Full-span negation & preservation guard:** Inspect the complete enclosing `span.text` and reject if it negates or preserves the setting (e.g., `/\b(?:don['’]?t|do not|never|stop)\s+(?:change|set|make|edit|update|move|reset|touch|alter)\b/i`, `/\b(?:keep (?:the )?(?:current|existing|same)|preserve|unchanged|leave.+(?:alone|same|as is))\b/i`). In `"Don't change the duration to 90 minutes"`, `span.text` is the entire clause, so the guard catches it reliably.
     3. Run Needle's relevance, preference, and ownership checks (`assistantFieldRelevant(def, span.text)`, `assistantFieldPreference`, `ASSISTANT_FIELD_OWNERSHIP`).
     4. Normalize **the intact `span.text`** via `assistantFieldNormalize(def, span.text, normalizeContext)`.
     5. Stage valid parsed results via `assistantFocusStageParsed(...)` and run `assistantFocusAskAnywhere(session)` after staging places.
   - Any rejected span or failed normalization feeds a concise error back for at most **1 repair retry**; if still invalid, surface via `assistantFocusUnresolve(...)` (existing pickers/clarifications).
2. **`complete_open_item({ action: 'log'\|'undo', spanIndex, dateSpanIndex?, minutesSpanIndex?, valueSpanIndex?, noteSpanIndex? })`**
   - **`spanIndex` is REQUIRED** (rejects calls with omitted or invalid `spanIndex`).
   - **Affirmative-action & negation guard:** Resolve `const actionSpan = hostSpans[spanIndex]`. Reject unless `actionSpan.text` contains **affirmative completion/undo evidence** (matching `action === 'undo'` → undo/unlog/remove-completion cue; `action === 'log'` → `assistantActionCue` completion cue or affirmative past/present completion phrasing like `"did"`, `"finished"`, `"completed"`, `"logged"`, `"checked off"`) **AND** does NOT contain a negation (`/\b(?:don['’]?t|do not|didn['’]?t|haven['’]?t|not yet|never)\b/i`). This makes it impossible for the model to stage a completion during an unrelated edit rescue or on `"Don't mark it done yet"`.
   - Parse optional date/minutes/value/note strictly from the referenced host span(s) (defaulting to `actionSpan.text`) through Tings' real parsers (`assistantParseDue`, `assistantActionMinutes`, numeric value parser), validate day boundaries (today or past day only; reject clock-specific timestamps per `docs/assistant.md`), and push a confirmation action into `session.itemActions`.
3. **`plan_open_item({ action: 'add'\|'remove', spanIndex, dateSpanIndex?, timeSpanIndex?, placeSpanIndex? })`**
   - **`spanIndex` is REQUIRED**. Resolve `actionSpan = hostSpans[spanIndex]`, verify affirmative plan/unplan evidence and absence of negation (`don't plan / don't schedule`), parse date/time/place strictly from the host span(s) via `assistantParseDue` / `assistantParseClock` / catalog place match, validate today-or-future date boundary, and push a confirmation action into `session.itemActions`.

#### E. Bounded Execution Loop & Stale-Response Guard (`assistantLocalLlmRunFocusedTurn(session, request, opts)`)
- Signature: `opts.mode` is `'read_only'` (default) or `'rescue'`.
- **Stale-request & item-switch isolation:** Mint a unique `requestId`, capture `{ targetId: session.targetId, revision: session.requestRevision, sessionRef: session }`, and check `isCurrent()` on every incoming `token` event and after every `await` (`localLlm.complete`, async `answer_schedule`, etc.). If Stop was pressed or the user switched to another item, discard all late tokens, tool results, and completions without touching the active session or DOM.
- Tool set sent to `localLlm.complete`:
  - `mode === 'read_only'` → the **5 read tools only**.
  - `mode === 'rescue'` → the **5 read tools + 3 host-span-grounded write tools**.
- **Dispatcher enforcement:** Maintain `LOCAL_LLM_WRITE_TOOLS = new Set(['patch_open_item', 'complete_open_item', 'plan_open_item'])`. If `mode === 'read_only'` and the model emits any tool in `LOCAL_LLM_WRITE_TOOLS`, the dispatcher **rejects it without touching `session.changes` or `session.itemActions`**.
- Hard cap: **max 2 tool rounds** (max 3 total `localLlm.complete` calls per turn):
  - Round 1: Model answers directly in prose, OR calls read tool(s), OR (in `rescue` mode only) calls open-item write tool(s).
  - If read tool(s) called → execute through the slim-to-real adapters, append compact JSON result (capped to ≤600 tokens), call Round 2 for the grounded prose answer (streamed to `opts.onToken`).
  - If write tool(s) called (`rescue` mode only) → run host-span verification + negation/affirmative-action guards + deterministic normalizers. If all valid → stage into `session.changes` / `session.itemActions` and finish immediately (no extra model turn needed). If rejected or invalid → feed the exact validation message back for **1 repair retry**; if still invalid, surface via `session.unresolved`.
- Record full diagnostics (`family: 'local-llm'`, `mode`, timing, token counts, cache hit tokens, tool calls, rejected writes/spans) into `session.trace` for `js/assistant-feedback.js`.

### 7.2 Exact Integration Edits in Existing PWA Files
1. **`js/assistant-tools.js` & `js/assistant-schema.js`:**
   - Add `after` and `before` lower/upper-bound clock parameters to `assistantAnswerSchedule` (`query === 'free'`) and `ASSISTANT_TOOL_DEFS.answer_schedule` so *"Do I have 45 minutes free after 5pm?"* searches all gaps after 5pm while exact-interval `start` (+ `end` or `minutes`) keeps checking the exact window.
2. **`js/assistant-focus-fields.js`:**
   - **Pre-Needle gate (lines 2913–2932):** Route `{kind:'unknown'}`, other-item pure questions, and `null`-intent pure questions straight to `assistantLocalLlmRunFocusedTurn(session, request, {...opts, mode:'read_only'})` without creating an edit revision or touching `session.changes` / `session.itemActions`.
   - **Post-Needle escalation (lines 3051–3056):** Gate with `assistantLocalLlmCanRescueTurn(session, state, { handled, acted, retryPending })`, which requires ALL of:
     1. `assistantLocalLlmReady()` is `true`
     2. `session.operation === 'edit'` and `session.requestRevision === state.revision`
     3. `!retryPending` (`!state.jobs.some(j => j.status === 'retryable_failed')`) and `!session.continuationError`
     4. `!handled && !acted && !session.answer`
     5. **Zero** specific/blocking clarifications: no job on `state.revision` with `status === 'needs_input'`, and no entry in `session.unresolved` (except when `assistantFocusAsksQuestion(state.request)` and only uncovered-phrase noise stripped by line 3052 is present — specifically, never override `guidance` pickers with choices, field-level `needs_input`, conflict choices, or `notice === 'other'`).
     - When `assistantFocusAsksQuestion(state.request) && !assistantFocusEditSignal(state.request) && !assistantActionCue(state.request)`, escalate with `mode: 'read_only'`.
     - Otherwise (clean generic unhandled turn where line 3056 would ask *"Which setting should change?"*), escalate with `mode: 'rescue'`.
3. **`js/assistant-focus.js`:**
   - In `assistantFocusReviewHtml(session)` (~line 2121), render `session.answer` with a small muted source tag (`answered on device` / `thinking on device…` while streaming) and ensure staged Tier 2 writes render identically to Needle writes with `Save`, `Edit`, and `Undo`.
4. **`js/assistant-client.js`:**
   - Expose `fallback` (`localAssistantFallback`) and `fallbackModel` (`localAssistantFallbackModel`) in `assistantSettings()` (line 12).
   - Call `assistantLocalLlmAbort()` inside `assistantAbortInFlight()` (line 55).
5. **`js/data-storage.js` & `js/data-normalize.js`:**
   - Persist and normalize `localAssistantFallback` (`'auto' | 'off'`, default `'auto'`) and `localAssistantFallbackModel` (validated against `capabilities().models`, defaulting to native `recommendedModelId`).
6. **`js/assistant-loader.js` & `sw.js`:**
   - Add `'./js/assistant-local-llm.js'` to `sources` in `assistant-loader.js` and `PRECACHE` in `sw.js`.
   - Bump `const CACHE = 'tings-v1045'` (or next sequential cache key) in `sw.js`.

---

## 8. Phase 4 — Native-Only Settings & Streaming Chat UX (3–4 Days)

1. **Settings UI (`index.html` & `js/assistant-ui.js`):**
   - Add a `[data-local-llm-panel]` card directly beneath `[data-needle-panel]` inside `#assistant-setup-fields`, **defaulting to `hidden`**.
   - In `syncAssistantLocalLlmControls()`: stay `hidden` whenever `!window.TingsNative?.localLlm || assistantSettings().provider !== 'needle' || !assistantEnabled()`.
   - Controls (populated from native `capabilities().models`):
     - Switch: **On-device Q&A & fallback model** (`localAssistantFallback`)
     - Device status line: exact download size from native manifest (e.g., *"1.3 GB one-time download · stays on this device · Wi-Fi recommended"*) + soft advisory if `totalRamMb < 5500`
     - Resumable `<progress>` bar with MB counter, **Download**, **Cancel**, **Remove download**, and **Test model** buttons.
2. **Live Streaming & Stop Control (`js/assistant-ui.js`):**
   - Wire `onToken` from `sendAssistantMessage` → `assistantFocusTurn` → live text node update inside the Summary answer block (**always `textContent`, never `innerHTML` with model output**), guarded by active `requestId` + open session identity.
   - Add a **Stop** button while generating that invokes `assistantAbortInFlight()` (triggering out-of-band native `abort(requestId)` immediately and discarding any late responses).
   - Verify keyboard visibility on phone (`AGENTS.md` Gotcha #8) as streamed text expands the Summary sheet.

*(General Home chat unlock — unhiding `#open-assistant` / `#bar-open-assistant` and handling multi-item target disambiguation — is intentionally deferred to **Post-v1**.)*

---

## 9. Phase 5 — Future iOS Parity (`../../Tings/ios/`) (1–2 Weeks Later)

Because Phases 2–4 hide all platform details behind `window.TingsNative.localLlm`, **zero PWA JS changes** are needed when adding iOS:

1. Build `llama.xcframework` (`ios-arm64` + `ios-arm64-simulator`) with `GGML_METAL=ON` (`n_gpu_layers = 99` on device for fast Metal GPU inference).
2. Implement `LocalLlmManifest.swift` + `TingsLocalLlmPlugin.swift` + `LocalLlmManager.swift` + `LocalLlmDownloader.swift` mirroring the exact Android ID-only Capacitor method/event contract (including out-of-band atomic `abort(requestId)` bypassing the serial inference queue):
   - Store downloaded GGUF in `Library/Application Support/llm_models/` (filename from native manifest only) and set `URLResourceValues.isExcludedFromBackup = true` (mandatory so iCloud does not back up a 1.3 GB model file).
   - Add `com.apple.developer.kernel.increased-memory-limit` entitlement for 6+ GB iPhones.
   - Immediately `abortActive()` + `unload()` on `UIApplication.didReceiveMemoryWarningNotification` and `UIApplication.didEnterBackgroundNotification`.
3. Register `bridge?.registerPluginInstance(TingsLocalLlmPlugin())` in `TingsViewController.swift`.

---

## 10. Phase 6 — Testing, Profiling & Verification Checklist

### 10.1 Shared PWA Automated Tests (`lanbeee.github.io/habits`)
Add **`tests/assistant-local-llm-test.js`** and register it in `tests/test-suites.tsv` (`assistant` suite):
1. **PWA isolation:** With `window.TingsNative` absent, `[data-local-llm-panel]` is hidden and zero native calls happen.
2. **Unknown-intent & null-intent question bypass + free-time `"after"` vs exact-interval parity:**
   - Prove fixture A returns `{kind:'unknown'}` from `assistantFocusQuestionIntent`, then assert **1 Tier 2 call (`mode: 'read_only'`)** and **0 Needle calls**.
   - On a day fixture with **5:00–6:00 PM busy** and **6:00–7:00 PM free**:
     - Prove *"Do I have 45 minutes free after 5pm?"* returns `null` from `assistantFocusQuestionIntent`, hits Tier 2 (`mode: 'read_only'`, 0 Needle calls), invokes `answer_schedule({ query: 'free', date: 'today', after: '5pm', minutes: 45 })`, and returns **Yes** with the **`6:00 PM–7:00 PM`** opening.
     - Assert exact-interval `answer_schedule({ query: 'free', date: 'today', start: '5pm', minutes: 45 })` checks **`5:00 PM–5:45 PM`** and reports the 5:00 conflict.
3. **Duplicate-name open-item lookup & explicit lookup outcomes:**
   - Two items both named `"Walk"` with distinct histories: open `Walk #1`, assert `lookup_item({ query: 'history' })` and `lookup_item({ name: 'this', query: 'history' })` resolve by `session.targetId` to `Walk #1`'s history.
   - Assert explicit ambiguous (`Stretch` ×2) and missing (`Nonexistent`) lookups return structured `AMBIGUOUS` / `UNKNOWN` results without calling `assistantLookupText`.
4. **Read-only write rejection & pending-confirmation preservation:** Stage a pending edit/confirmation on `Walk`, ask a question (including about `Gym`), have the stub deliberately emit `complete_open_item` and `patch_open_item`, and assert both are rejected while `Walk`'s pending confirmation survives untouched.
5. **Post-Needle write rescue & host-span safety regressions:**
   - Clean generic unhandled turn → Tier 2 calls `patch_open_item` / `complete_open_item` / `plan_open_item` with valid `spanIndex` → stages into Summary review card; **nothing writes before tapping Save**; Save + Undo both work.
   - **Negated edit span:** User says `"Don't change the duration to 90 minutes"`, stub returns `patch_open_item({ edits: [{ field: 'durationMinutes', spanIndex: 0 }] })` → rejected by full-span negation guard, **nothing staged**.
   - **Missing / unrelated affirmative action:** During `"Push this out until next Monday"`, stub returns `complete_open_item({ action: 'log' })` and `complete_open_item({ action: 'log', spanIndex: 0 })` → both rejected, **nothing staged**. Also `"Don't mark it done yet"` with `spanIndex: 0` → rejected, **nothing staged**.
   - **Invalid span / fabricated value:** User says `"Make this 30 minutes"`, stub sends invalid `spanIndex` or ungrounded value → rejected, **never stages `90`**.
6. **Post-Needle escalation boundaries (3 separate cases):**
   - **Specific clarification** (`needs_input` or `guidance` with choices) → **0 Tier 2 calls**, clarification intact.
   - **Retryable failure** (`retryable_failed` job + `continuationError`) → **0 Tier 2 calls**, Continue path intact.
   - **Generic unhandled outcome** (clean revision, `!handled && !acted && !session.answer && !retryPending && !session.unresolved.length`) → **1 Tier 2 call (`mode: 'rescue'`)**.
7. **Expanded Needle fast path:** Assert single-clause edits to `frequency`, `allowedWindow`, `dueDate`, `breakable`, and `snoozedUntil` stage via Needle with **0 `$discover`/`$coverage` passes** and **0 Tier 2 calls**.
8. **Stop cancellation, cross-item stale-response discard & OOM recovery:** Block generation on `Item A`, press Stop, immediately open `Item B`, then resolve `Item A`'s old promise and emit a late token event for `Item A`'s `requestId` → assert `abort` fired immediately and `Item B` stayed completely clean. Also simulate native OOM error and assert composer unblocks and draft survives.

Run:
```bash
# Terminal 1 (from /Users/nabeelkhan/Downloads/repo/lanbeee.github.io/habits)
npx serve -l 4181 -s .

# Terminal 2
ASSISTANT_LIVE=0 ./run-tests.sh assistant
HABITS_URL=http://127.0.0.1:4181/ node tests/assistant-local-llm-test.js

# Live Needle regression check after Phase 1A closed-instruction expansion
NEEDLE_MODEL_PATH=test-results/needle-live/needle3.cact \
NEEDLE_WASM_PATH=test-results/needle-live/needle.wasm \
node tests/assistant-field-jobs-test.js
```

### 10.2 Android Wrapper Build, Unit Tests & Physical Device Checks (`../../Tings`)
1. Add Robolectric/JUnit tests under `android/app/src/test/java/io/github/lanbeee/tings/`:
   - `LocalLlmManifestTest.kt` (known ID lookup, rejection of unknown/empty/path-traversal IDs like `"../evil"` across `status`, `download`, `load`, `complete`, `remove`)
   - `LocalLlmDownloaderTest.kt` (manifest-driven URL/size/SHA-256 lookup, host allowlist on redirects, `StatFs` headroom check, `Range` resume, SHA-256 mismatch cleanup, atomic rename)
   - `LocalLlmManagerTest.kt` (serialized `load`/`complete`/`unload`, **out-of-band `abort(requestId)` signaling while `complete()` is blocked on the executor**, 90 s idle unload, `onTrimMemory` immediate abort + unload)
2. Update `scripts/check.mjs` if needed for the new plugin registration.
3. Build & test:
   ```bash
   cd /Users/nabeelkhan/Downloads/repo/Tings
   npm run sync:android
   npm run check
   cd android
   ./gradlew :app:assembleDebug :app:testDebugUnitTest :app:lintDebug
   ```
4. **Physical Android profiling (`adb`):**
   - Benchmark cold load, warm TTFT, KV-cached follow-up TTFT, tok/s, and Needle edit latency before vs. after Phase 1A.
   - Monitor memory across Needle → Tier 2 → backgrounding:
     ```bash
     adb shell dumpsys meminfo com.aretefoundry.tings
     ```
   - Confirm backgrounding unloads native LLM RAM within 10 s and background agenda/alarm workers continue uninterrupted.

---

## 11. Execution Order & Effort Summary

| Order | Phase | Scope | Est. Effort |
|---:|---|---|---|
| **1** | **Phase 0A** | Host-side contract & routing gate (stubbed model against real focused session + real `js/assistant-tools.js` handlers: unknown bypass, `after` vs exact free-time slot check, same-name `targetId` lookup, read-only write rejection, host-span negation & affirmative-action guards, escalation boundaries, Stop + cross-item stale-result discard) | 1 day |
| **2** | **Phase 0B** | 50-prompt Mac LLM eval (35 Q&A + 15 open-item write rescue/guards) using Phase 0A adapters → pin GGUF into native manifest + finalize ≤950-token prompt | 1–2 days |
| **3** | **Phase 1A** | Shared JS speedups (pure-question bypass for `unknown` + `null` intents, expanded `assistantFieldClosedInstructions`, mobile worker cap) | 2–3 days |
| **4** | **Phase 2** | Android `TingsLocalLlmPlugin` (`llama.cpp` NDK/JNI + native `LocalLlmManifest` + ID-only resumable downloader + out-of-band abort + memory lifecycle, `minSdk 24`) | 1.5–2 weeks |
| **5** | **Phase 3 & 4** | `js/assistant-local-llm.js` (mode-separated harness, 5 read adapters, 3 host-span-grounded write tools), escalation hooks, Settings UI, streaming UX, tests + `sw.js` bump | 1 week |
| **6** | **Phase 1B** | *(Optional)* Native Android Cactus runtime (`TingsNeedlePlugin`) if WASM edits still feel slow on phone | 3–5 days |
| **7** | **Phase 5** | *(Future)* iOS `TingsLocalLlmPlugin` (`llama.xcframework` + Metal + `LocalLlmManifest.swift`) | 1–2 weeks |
| **8** | **Post-v1** | *(Deferred)* Unlock Home general chat + multi-item target routing | Later |
