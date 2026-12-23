// Regression test for the general-English emoji suggestion redesign.
// 1. Needle 3 calibration through the rankFields hook: lexical confirmation at
//    a modest score, semantic picks need a margin over a rival concept, noise
//    and near-ties are rejected, rejected rankings are not cached, and
//    confident lexical matches never call Needle (so "superhero" can never
//    become scissors, "glitter" never a cat).
// 2. Flicker-free add-sheet flow: the tile sequence while typing never passes
//    through random generics; a slow Needle result for an older name is
//    discarded; a weak alias is refined exactly once; the detail sheet gets
//    the same catalog tier.
// 3. Native Android bridge contract: window.TingsNative.needle.rankFields gets
//    ≤80 {id,text} fields and ≤13 queries, and window.TingsNative.needle.focus
//    gets ≤16 bounded tools (maxNewTokens ≤64) for full-habit disambiguation;
//    load/download are never called. Needle weights are never fetched automatically.
const { chromium } = require('playwright');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

let ok = 0;
let notOk = 0;
function check(label, cond, extra){
  if(cond){ ok++; console.log(`  ok ${label}`); }
  else{ notOk++; console.log(`not ok ${label}${extra !== undefined ? ' — ' + extra : ''}`); }
}

// Install a deterministic rankFields stub that models Needle embeddings with
// a little id-hash jitter, switchable by window.__rankMode, and a 150 ms
// latency so async settling can be observed.
const INSTALL_STUB = () => {
  window.__rankCalls = [];
  window.__rankMode = 'semantic-winner';
  const hash = s => { let h = 0; for(const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
  const jitter = f => 0.05 + (hash(f.id) % 20) / 100;          // 0.05..0.24
  const rank = (fields, scoreOf) => fields.map(f => ({ id: f.id, score: scoreOf(f) })).sort((a, b) => b.score - a.score).slice(0, 3);
  window._needleEmojiRankOverride = async ({ fields, queries }) => {
    window.__rankCalls.push({ count: fields.length, queries: queries.length, ids: fields.map(f => f.id), texts: fields.map(f => f.text),
      shaped: fields.every(f => typeof f.id === 'string' && typeof f.text === 'string' && f.text.length > 0 && f.text.length <= 900) });
    await new Promise(r => setTimeout(r, 150));
    const clusterCall = fields.length > 0 && fields.every(f => /^c\d+$/.test(f.id));
    const mode = window.__rankMode;
    let rows;
    if(clusterCall){
      rows = rank(fields, f => /sparkles|potted plant/.test(f.text) ? 0.8 : jitter(f));
    }else if(mode === 'noise'){
      rows = rank(fields, f => 0.2 + (hash(f.id) % 14) / 100);   // 0.20..0.33
    }else if(mode === 'near-tie'){
      const first = fields[0];
      const toks = t => new Set(String(t).toLowerCase().split(/[^a-z]+/).filter(w => w.length >= 4));
      const firstToks = toks(first.text);
      const rival = fields.find(f => f !== first && ![...toks(f.text)].some(w => firstToks.has(w))) || fields[fields.length - 1];
      rows = [{ id: first.id, score: 0.6 }, { id: rival.id, score: 0.58 }];
    }else if(mode === 'scissors'){
      rows = rank(fields, f => f.id === '✂️' ? 0.95 : 0.3);
    }else if(mode === 'lexical-modest'){
      rows = rank(fields, f => f.id === '✨' ? 0.34 : 0.3 - (hash(f.id) % 10) / 100);
    }else if(mode === 'lexical-low'){
      rows = rank(fields, f => f.id === '✨' ? 0.25 : 0.2);
    }else if(mode === 'plant'){
      rows = rank(fields, f => f.id === '🪴' ? 0.74 : f.id === '💧' ? 0.5 : jitter(f));
    }else{ // semantic-winner
      rows = rank(fields, f => f.id === '✨' ? 0.74 : f.id === '🌟' ? 0.5 : jitter(f));
    }
    return { rankings: [rows] };
  };
};

// Record every distinct tile value while another action runs.
async function recordTile(page, ms, action){
  const seen = [];
  const start = Date.now();
  const actionDone = (async () => { await action(); })();
  while(Date.now() - start < ms){
    const v = await page.evaluate(() => document.getElementById('ting-emoji').value);
    if(seen[seen.length - 1] !== v)seen.push(v);
    await new Promise(r => setTimeout(r, 20));
  }
  await actionDone;
  return seen;
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const pageErrors = [];
  let weightRequests = 0;
  const blockWeights = async route => { weightRequests++; await route.abort(); };

  // ── 1 + 2: PWA hook path ────────────────────────────────────────────────
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  page.on('pageerror', e => pageErrors.push(String(e)));
  await page.route(/huggingface\.co|needle3/, blockWeights);
  await page.addInitScript(() => {
    localStorage.setItem('tings_coach_essentials_v2', 'done');
    localStorage.setItem('tings_coach_install_v2', 'done');
  });
  await page.goto(baseUrl, { waitUntil: 'networkidle' });
  await page.evaluate(INSTALL_STUB);

  const calibration = await page.evaluate(async () => {
    const out = {};
    window.__rankMode = 'semantic-winner';
    out.winner = await suggestEmojiWithNeedle('glimmer', { skipCache: true });
    out.winnerCached = (await suggestEmojiWithNeedle('glimmer'))?.emoji;
    window.__rankMode = 'noise';
    out.noise = await suggestEmojiWithNeedle('glimmer', { skipCache: true });
    window.__rankMode = 'near-tie';
    out.nearTie = await suggestEmojiWithNeedle('glimmer', { skipCache: true });
    // A rejected ranking is not cached: a later clean ranking for the same name is accepted.
    window.__rankMode = 'noise';
    out.noiseFresh = await suggestEmojiWithNeedle('shimmering', { skipCache: true });
    window.__rankMode = 'semantic-winner';
    out.afterRejection = (await suggestEmojiWithNeedle('shimmering'))?.emoji;
    window.__rankMode = 'lexical-modest';
    out.lexModest = await suggestEmojiWithNeedle('sparkles', { skipCache: true });
    window.__rankMode = 'lexical-low';
    out.lexLow = await suggestEmojiWithNeedle('sparkles', { skipCache: true });
    // Same-concept near-ties (✨ sparkles vs 🌟 glowing star share no token, so use a
    // true same-concept pair): bread variants must not count as rivals.
    const sameConcept = _needleEmojiSameConcept({ tokens: new Set(['baguette', 'bread']) }, { tokens: new Set(['bread']) });
    const diffConcept = _needleEmojiSameConcept({ tokens: new Set(['sparkles']) }, { tokens: new Set(['cat']) });
    out.calls = window.__rankCalls;
    return { ...out, sameConcept, diffConcept };
  });
  check('semantic pick with a clear margin is accepted', calibration.winner?.emoji === '✨' && calibration.winner.source === 'needle', JSON.stringify(calibration.winner));
  check('accepted rankings are cached per name', calibration.winnerCached === '✨', calibration.winnerCached);
  check('low-score noise is rejected (no random emoji)', calibration.noise === null, JSON.stringify(calibration.noise));
  check('near-tie between different concepts is rejected as ambiguous', calibration.nearTie === null, JSON.stringify(calibration.nearTie));
  check('rejected rankings are not cached', calibration.noiseFresh === null && calibration.afterRejection === '✨', `${JSON.stringify(calibration.noiseFresh)} then ${calibration.afterRejection}`);
  check('lexically corroborated pick is accepted at a modest score', calibration.lexModest?.emoji === '✨' && calibration.lexModest.lexical === true, JSON.stringify(calibration.lexModest));
  check('lexical pick below the lexical floor is rejected', calibration.lexLow === null, JSON.stringify(calibration.lexLow));
  check('same-concept helper groups bread variants and separates sparkles from cats', calibration.sameConcept === true && calibration.diffConcept === false);
  check('every rankFields payload respects the 80-field / 13-query bound with {id,text} fields',
    calibration.calls.length >= 8 && calibration.calls.every(c => c.count <= 80 && c.queries <= 13 && c.shaped),
    JSON.stringify(calibration.calls.filter(c => !(c.count <= 80 && c.queries <= 13 && c.shaped))));
  check('semantic recall for a vocabulary-free name uses a coarse cluster pass then ≤80 candidates',
    calibration.calls.slice(0, 2).map(c => c.ids.every(id => /^c\d+$/.test(id))).join() === 'true,false',
    JSON.stringify(calibration.calls.slice(0, 2).map(c => c.ids.slice(0, 3))));

  // Add-sheet flow.
  await page.evaluate(() => { clearEmojiSuggestion(); window.__rankCalls = []; window.__rankMode = 'scissors'; });
  await page.locator('#open-add').click();
  await page.locator('#add-sheet.open').waitFor({ timeout: 5000 });
  const nameInput = page.locator('#ting-message');
  const tile = () => page.locator('#ting-emoji').inputValue();

  await nameInput.fill('superhero');
  await page.waitForTimeout(450);
  const superheroCalls = await page.evaluate(() => window.__rankCalls.length);
  check('typing "superhero" fills 🦸 from the catalog', (await tile()) === '🦸', await tile());
  check('a confident lexical match never calls Needle (scissors cannot leak in)', superheroCalls === 0, superheroCalls);

  await page.evaluate(() => { window.__rankCalls = []; });
  await nameInput.fill('glitter');
  await page.waitForTimeout(450);
  check('typing "glitter" fills 🪩 from CLDR without Needle (cats cannot leak in)', (await tile()) === '🪩' && (await page.evaluate(() => window.__rankCalls.length)) === 0, await tile());

  // Unmatched word + clean semantic winner: the stale icon is dropped when the debounce
  // fires, the tile waits blank while Needle ranks, then settles once. No generic in between.
  await page.evaluate(() => { window.__rankMode = 'semantic-winner'; window.__rankCalls = []; });
  const seenWinner = await recordTile(page, 1000, () => nameInput.fill('vuzzle'));
  check('unmatched word with Needle: stale icon dropped, then one settle on the semantic pick', JSON.stringify(seenWinner.slice(-2)) === JSON.stringify(['', '✨']) && seenWinner[0] === '🪩', JSON.stringify(seenWinner));
  check('no generic or unrelated emoji appears while Needle is pending', seenWinner.slice(1, -1).every(v => v === '') && seenWinner[seenWinner.length - 1] === '✨', JSON.stringify(seenWinner));
  const vuzzleCalls = await page.evaluate(() => window.__rankCalls);
  check('semantic pass for an unmatched word stays within the bridge bounds', vuzzleCalls.length === 2 && vuzzleCalls.every(c => c.count <= 80 && c.queries === 1 && c.shaped), JSON.stringify(vuzzleCalls.map(c => c.count)));

  // Unmatched word + Needle noise: a stable generic, held while the word grows; never a random emoji.
  await page.evaluate(() => { window.__rankMode = 'noise'; });
  const seenNoise = await recordTile(page, 800, () => nameInput.fill('qzv'));
  const genericForQzv = await page.evaluate(() => pickGenericEmoji('qzv'));
  check('Needle noise falls back to the stable generic for the name', seenNoise[seenNoise.length - 1] === genericForQzv, JSON.stringify(seenNoise));
  const seenHeld = await recordTile(page, 1100, async () => {
    await nameInput.fill('qzvx'); await page.waitForTimeout(380);
    await nameInput.fill('qzvxk'); await page.waitForTimeout(380);
    await nameInput.fill('qzvxkw');
  });
  check('generic is held while the unmatched word grows (no per-keystroke rehash)', seenHeld.every(v => v === genericForQzv), JSON.stringify(seenHeld));

  // A slow Needle result for an older name must not override a newer lexical match.
  await page.evaluate(() => { window.__rankMode = 'semantic-winner'; });
  await nameInput.fill('glimme');
  await page.waitForTimeout(360);                       // debounce fired, Needle pending (150 ms stub)
  await nameInput.fill('volcano');
  await page.waitForTimeout(600);
  check('stale Needle result for an older name is discarded', (await tile()) === '🌋', await tile());

  // Weak alias refined exactly once: 💧 (water) -> 🪴 (potted plant) via Needle.
  await page.evaluate(() => { window.__rankMode = 'plant'; });
  const seenRefine = await recordTile(page, 900, () => nameInput.fill('water monstera'));
  check('weak alias is refined by Needle exactly once', JSON.stringify(seenRefine.filter(v => v === '💧' || v === '🪴')) === JSON.stringify(['💧', '🪴']) && seenRefine[seenRefine.length - 1] === '🪴', JSON.stringify(seenRefine));
  const savedPreserved = await page.evaluate(() => {
    applyAutoEmoji({ immediate: true });
    return document.getElementById('ting-emoji').value;
  });
  check('immediate save-time applyAutoEmoji preserves an already-settled Needle pick', savedPreserved === '🪴', savedPreserved);
  const hoisted = await page.evaluate(() => {
    openEmojiPicker('ting-emoji');
    return [...document.querySelectorAll('#ting-generic-emoji .generic-emoji-chip')].slice(0, 3).map(el => el.textContent);
  });
  check('picker hoists the Needle pick and its suggestions first', hoisted[0] === '🪴' && hoisted.includes('💧'), JSON.stringify(hoisted));

  // Full-habit-name lexical + Needle 3 `focus` cross-attention + centered rankFields calibration.
  const fullHabitCheck = await page.evaluate(async () => {
    await ensureEmojiCatalog();
    const lexicalPhrases = Object.fromEntries([
      'learn to swim', 'spend time with mom', 'paint my nails', 'feed the fish',
      'clean the car', 'review monthly budget', 'organize tax receipts', 'practice violin scales'
    ].map(t => [t, emojiLexicalMatch(t)?.emoji || null]));
    const syntacticHomonyms = Object.fromEntries([
      'train for martial arts', 'train for marathon', 'train my dog', 'take the train to work',
      'book a haircut', 'read a book', 'watch the baby', 'fix my watch',
      'iron my shirt', 'pick up groceries', 'shoot hoops', 'practice piano', 'drop off dry cleaning'
    ].map(t => {
      const m = emojiLexicalMatch(t);
      return [t, m ? { emoji: m.emoji, weak: m.weak } : null];
    }));
    const noBroadHijacks = Object.fromEntries([
      'Eat fish and chips.', 'potato chips', 'eat chocolate', 'eat candy', 'cook shrimp',
      'french toast', 'wear shorts', 'laundry basket', 'play drums', 'play trumpet',
      'book club', 'go to the beach', 'knit a sweater', 'sew a button', 'recycle bottles',
      'wash the car', 'throw out junk', 'feed sourdough starter',
      'microwave oven', 'clean the stove', 'defrost freezer', 'electric kettle', 'unload dishwasher',
      'vacuum living room', 'fold blankets', 'hang curtains', 'mow the lawn', 'pack stroller',
      'study for midterm', 'review flashcards', 'refill prescription'
    ].map(t => {
      const m = emojiLexicalMatch(t);
      return [t, m ? { emoji: m.emoji, weak: m.weak } : null];
    }));

    // Centered rankFields calibration (matches PWA WASM worker centered cosine).
    const centeredRank = async ({ fields, queries, center }) => ({
      centered: Boolean(center),
      rankings: queries.map(() => fields.map(f => ({
        id: f.id,
        score: /^c\d+$/.test(f.id) ? (/sparkles/.test(f.text) ? 0.45 : 0.05)
          : f.id === '✨' ? 0.38 : 0.12
      })).sort((a, b) => b.score - a.score).slice(0, 6))
    });
    const centeredHit = await suggestEmojiWithNeedle('glimmer', { skipCache: true, rank: centeredRank });

    // Focus cross-attention overrides a weak lexical pick when confidence >= 0.30,
    // rejects low-confidence override (< 0.30), and honors explicit `no_match` abstention.
    const focusCalls = [];
    const pickFocus = (targetSub, confidence) => async ({ tools, request, maxNewTokens }) => {
      focusCalls.push({ tools: tools.length, maxNewTokens, hasNoMatch: tools.some(t => t.name === 'no_match'), request });
      if(targetSub === 'no_match')return { confidence, function_calls: [{ name: 'no_match', arguments: {} }] };
      const hit = tools.find(t => t.name.includes(targetSub) || t.description.includes(targetSub)) || tools[0];
      return { confidence, function_calls: [{ name: hit.name, arguments: {} }] };
    };
    const dummyRank = async ({ fields, queries }) => ({
      centered: true,
      rankings: queries.map(() => fields.slice(0, 6).map((f, i) => ({ id: f.id, score: 0.35 - i * 0.05 })))
    });
    const focusWin = await suggestEmojiWithNeedle('play with my kids', { skipCache: true, rank: dummyRank, focus: pickFocus('child', 0.42) });
    const focusLowConf = await suggestEmojiWithNeedle('learn to swim', { skipCache: true, rank: dummyRank, focus: pickFocus('books', 0.18) });
    const focusAbstain = await suggestEmojiWithNeedle('glimmer', { skipCache: true, rank: centeredRank, focus: pickFocus('no_match', 0.4) });
    return { lexicalPhrases, syntacticHomonyms, noBroadHijacks, centeredHit, focusWin, focusLowConf, focusAbstain, focusCalls };
  });
  check('full-habit lexical scoring prefers concrete activity/object over meta verbs',
    fullHabitCheck.lexicalPhrases['learn to swim'] === '🏊'
    && fullHabitCheck.lexicalPhrases['spend time with mom'] === '👨‍👩‍👧‍👦'
    && fullHabitCheck.lexicalPhrases['paint my nails'] === '💅'
    && fullHabitCheck.lexicalPhrases['feed the fish'] === '🐟'
    && fullHabitCheck.lexicalPhrases['clean the car'] === '🚗'
    && fullHabitCheck.lexicalPhrases['review monthly budget'] === '💵'
    && fullHabitCheck.lexicalPhrases['organize tax receipts'] === '🧾'
    && fullHabitCheck.lexicalPhrases['practice violin scales'] === '🎻',
    JSON.stringify(fullHabitCheck.lexicalPhrases));
  check('syntactic verb/noun disambiguation keeps homonym verbs from hijacking object topics',
    fullHabitCheck.syntacticHomonyms['train for martial arts']?.emoji === '🥋'
    && fullHabitCheck.syntacticHomonyms['train for martial arts']?.weak === false
    && fullHabitCheck.syntacticHomonyms['train for marathon']?.emoji === '🏃'
    && ['🐾', '🐕'].includes(fullHabitCheck.syntacticHomonyms['train my dog']?.emoji)
    && fullHabitCheck.syntacticHomonyms['take the train to work']?.emoji === '🚆'
    && fullHabitCheck.syntacticHomonyms['book a haircut']?.emoji === '💇'
    && fullHabitCheck.syntacticHomonyms['read a book']?.emoji === '📖'
    && fullHabitCheck.syntacticHomonyms['watch the baby']?.emoji === '👶'
    && fullHabitCheck.syntacticHomonyms['fix my watch']?.emoji === '⌚'
    && fullHabitCheck.syntacticHomonyms['iron my shirt']?.emoji === '👕'
    && fullHabitCheck.syntacticHomonyms['pick up groceries']?.emoji === '🛒'
    && fullHabitCheck.syntacticHomonyms['shoot hoops']?.emoji === '🏀'
    && fullHabitCheck.syntacticHomonyms['practice piano']?.emoji === '🎹'
    && fullHabitCheck.syntacticHomonyms['drop off dry cleaning']?.emoji === '🧹',
    JSON.stringify(fullHabitCheck.syntacticHomonyms));
  check('cleaned alias table and morphology avoid overly broad hijacks across general English',
    fullHabitCheck.noBroadHijacks['Eat fish and chips.']?.emoji === '🐟'
    && fullHabitCheck.noBroadHijacks['potato chips']?.emoji === '🥔'
    && fullHabitCheck.noBroadHijacks['eat chocolate']?.emoji === '🍫'
    && fullHabitCheck.noBroadHijacks['eat chocolate']?.weak === false
    && fullHabitCheck.noBroadHijacks['eat candy']?.emoji === '🍬'
    && fullHabitCheck.noBroadHijacks['cook shrimp']?.emoji === '🦐'
    && fullHabitCheck.noBroadHijacks['french toast']?.emoji === '🍞'
    && fullHabitCheck.noBroadHijacks['wear shorts']?.emoji === '🩳'
    && fullHabitCheck.noBroadHijacks['wear shorts']?.weak === false
    && fullHabitCheck.noBroadHijacks['laundry basket']?.emoji === '🧺'
    && fullHabitCheck.noBroadHijacks['play drums']?.emoji === '🥁'
    && fullHabitCheck.noBroadHijacks['play drums']?.weak === false
    && fullHabitCheck.noBroadHijacks['play trumpet']?.emoji === '🎺'
    && fullHabitCheck.noBroadHijacks['play trumpet']?.weak === false
    && fullHabitCheck.noBroadHijacks['book club']?.emoji === '📖'
    && fullHabitCheck.noBroadHijacks['go to the beach']?.emoji === '🏖️'
    && fullHabitCheck.noBroadHijacks['knit a sweater']?.emoji === '🧶'
    && fullHabitCheck.noBroadHijacks['sew a button']?.emoji === '🧵'
    && fullHabitCheck.noBroadHijacks['recycle bottles']?.emoji === '♻️'
    && fullHabitCheck.noBroadHijacks['wash the car']?.emoji === '🚗'
    && fullHabitCheck.noBroadHijacks['wash the car']?.weak === false
    && fullHabitCheck.noBroadHijacks['throw out junk'] === null
    && fullHabitCheck.noBroadHijacks['feed sourdough starter']?.emoji === '🍴'
    && fullHabitCheck.noBroadHijacks['feed sourdough starter']?.weak === true
    && fullHabitCheck.noBroadHijacks['microwave oven']?.emoji === '🍳'
    && fullHabitCheck.noBroadHijacks['clean the stove']?.emoji === '🍳'
    && fullHabitCheck.noBroadHijacks['defrost freezer']?.emoji === '🧊'
    && fullHabitCheck.noBroadHijacks['electric kettle']?.emoji === '🫖'
    && fullHabitCheck.noBroadHijacks['unload dishwasher']?.emoji === '🍽️'
    && fullHabitCheck.noBroadHijacks['vacuum living room']?.emoji === '🛋️'
    && fullHabitCheck.noBroadHijacks['fold blankets']?.emoji === '🛏️'
    && fullHabitCheck.noBroadHijacks['hang curtains']?.emoji === '🪟'
    && fullHabitCheck.noBroadHijacks['mow the lawn']?.emoji === '🌱'
    && fullHabitCheck.noBroadHijacks['pack stroller']?.emoji === '👶'
    && fullHabitCheck.noBroadHijacks['study for midterm']?.emoji === '🎓'
    && fullHabitCheck.noBroadHijacks['review flashcards']?.emoji === '🗂️'
    && fullHabitCheck.noBroadHijacks['refill prescription']?.emoji === '💊',
    JSON.stringify(fullHabitCheck.noBroadHijacks));
  check('centered rankFields calibration accepts genuine semantic hits at centered thresholds',
    fullHabitCheck.centeredHit?.emoji === '✨' && fullHabitCheck.centeredHit.via === 'rankFields',
    JSON.stringify(fullHabitCheck.centeredHit));
  check('Needle focus cross-attention chooses over bounded shortlist with no_match and honors confidence + abstention',
    fullHabitCheck.focusWin?.via === 'focus'
    && fullHabitCheck.focusWin?.emoji === '🧒'
    && fullHabitCheck.focusLowConf?.via !== 'focus'
    && fullHabitCheck.focusAbstain === null
    && fullHabitCheck.focusCalls.every(c => c.tools <= 6 && c.maxNewTokens <= 64 && c.hasNoMatch),
    JSON.stringify({ win: fullHabitCheck.focusWin, low: fullHabitCheck.focusLowConf, abstain: fullHabitCheck.focusAbstain, calls: fullHabitCheck.focusCalls }));

  await page.evaluate(() => { if(typeof closeSheet === 'function')closeSheet('add-sheet'); delete window._needleEmojiRankOverride; });

  // Detail sheet: the catalog tier also applies on rename with an empty emoji.
  await page.evaluate(() => {
    save(normalize([{ hid: 'volcano-habit', name: 'Old name', type: 'keepup', target: 3, periodDays: 7, emoji: '', logs: [] }]));
    openDetail(0);
  });
  await page.locator('#detail-sheet.open').waitFor({ timeout: 5000 });
  await page.locator('.detail-page-tab[aria-label="name & type"]').click();
  await page.evaluate(() => {
    const el = document.getElementById('detail-habit-message');
    el.value = 'volcanoes';
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(500);
  check('detail rename with a general English word auto-suggests from the catalog', (await page.locator('#detail-emoji').inputValue()) === '🌋', await page.locator('#detail-emoji').inputValue());
  await page.evaluate(() => closeDetail());

  // ── 3: Native Android bridge contract ───────────────────────────────────
  const native = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  native.on('pageerror', e => pageErrors.push(String(e)));
  await native.route(/huggingface\.co|needle3/, blockWeights);
  await native.addInitScript(() => {
    window.__nativeCalls = { capabilities: 0, status: 0, rankFields: [], focus: [], load: 0, download: 0 };
    const hash = s => { let h = 0; for(const ch of String(s)) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
    window.TingsNative = {
      needle: {
        capabilities: async () => { window.__nativeCalls.capabilities++; return { available: true }; },
        status: async () => { window.__nativeCalls.status++; return { phase: 'ready', progress: 100, error: '' }; },
        rankFields: async payload => {
          window.__nativeCalls.rankFields.push({ fields: payload.fields.length, queries: payload.queries.length,
            shaped: payload.fields.every(f => typeof f.id === 'string' && typeof f.text === 'string') });
          const clusterCall = payload.fields.every(f => /^c\d+$/.test(f.id));
          const score = f => clusterCall ? (/sparkles/.test(f.text) ? 0.8 : 0.1 + (hash(f.id) % 10) / 100)
            : (f.id === '✨' ? 0.74 : 0.05 + (hash(f.id) % 20) / 100);
          return { rankings: payload.queries.map(() => payload.fields.map(f => ({ id: f.id, score: score(f) })).sort((a, b) => b.score - a.score).slice(0, 3)) };
        },
        focus: async payload => {
          window.__nativeCalls.focus.push({ tools: payload.tools.length, maxNewTokens: payload.maxNewTokens,
            hasNoMatch: payload.tools.some(t => t.name === 'no_match') });
          const hit = payload.tools.find(t => t.name.includes('sparkle') || t.description.includes('sparkle')) || payload.tools[0];
          return { confidence: 0.48, function_calls: [{ name: hit.name, arguments: {} }] };
        },
        load: async () => { window.__nativeCalls.load++; throw new Error('load must not be called'); },
        download: async () => { window.__nativeCalls.download++; throw new Error('download must never be triggered'); }
      }
    };
  });
  await native.goto(baseUrl, { waitUntil: 'networkidle' });
  const nativeResult = await native.evaluate(async () => {
    applyAddDefaults(); openSheet('add-sheet');
    const msg = document.getElementById('ting-message');
    msg.value = 'glimmer';
    msg.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => setTimeout(r, 700));
    const tile = document.getElementById('ting-emoji').value;
    const direct = await suggestEmojiWithNeedle('glimmer party', { skipCache: true });
    return { tile, direct: direct && direct.emoji, calls: window.__nativeCalls };
  });
  check('native bridge: capabilities/status gate the semantic pass', nativeResult.calls.capabilities >= 1 && nativeResult.calls.status >= 1, JSON.stringify(nativeResult.calls));
  check('native bridge: rankFields payloads respect the 80/13 bounds', nativeResult.calls.rankFields.length >= 2 && nativeResult.calls.rankFields.every(c => c.fields <= 80 && c.queries <= 13 && c.shaped), JSON.stringify(nativeResult.calls.rankFields));
  check('native bridge: focus stays within ≤16 tools / ≤64 tokens and load/download are never called',
    nativeResult.calls.focus.length >= 1
    && nativeResult.calls.focus.every(c => c.tools <= 16 && c.maxNewTokens <= 64 && c.hasNoMatch)
    && nativeResult.calls.load === 0 && nativeResult.calls.download === 0,
    JSON.stringify(nativeResult.calls));
  check('native bridge: semantic pick reaches the tile and the direct API', nativeResult.tile === '✨' && nativeResult.direct === '✨', JSON.stringify(nativeResult));

  // ── 4: no automatic model download, no page errors ──────────────────────
  check('Needle weights are never fetched automatically', weightRequests === 0, weightRequests);
  check('no page errors', pageErrors.length === 0, pageErrors.join(' | '));

  console.log(`# ${ok} ok, ${notOk} not ok`);
  await browser.close();
  process.exit(notOk > 0 || pageErrors.length ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
