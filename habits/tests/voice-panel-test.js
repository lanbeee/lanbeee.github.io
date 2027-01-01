// The voice panel (js/voice/panel.js) with a pretend microphone:
// hearing, answering, locking by tap, typing when a browser will not
// listen, and the layout on small screens. What it understands is covered by
// voice-assistant-test.js.
const assert = require('node:assert/strict');
const { launchVoiceBrowser, openVoicePage } = require('./helpers/voice-test-helpers');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

// `mic.hear('call mom')` speaks into the open microphone, `mic.fail(code)` refuses it.
const pretend = () => {
  let open = null;
  const mic = window.mic = {
    starts:0, open:() => Boolean(open),
    hear(...heard){
      const now = open, row = heard.map(transcript => ({ transcript }));
      row.isFinal = true;
      now.onresult({ results:[row] });
      open = null;
      now.onend?.({});
    },
    partly(transcript){ open.onresult({ results:[[{ transcript }]] }); },
    fail(error){ const now = open; open = null; now.onerror({ error }); }
  };
  window.SpeechRecognition = window.webkitSpeechRecognition = class {
    start(){ mic.starts++; open = this; setTimeout(() => this.onstart?.({}), 5); }
    stop(){ open = null; this.onend?.({}); }
    abort(){ open = null; }
  };
};
const silent = () => { delete window.SpeechRecognition; delete window.webkitSpeechRecognition; };
const keyboard = () => {
  const viewport = new EventTarget();
  Object.assign(viewport, { height:innerHeight, width:innerWidth, offsetTop:0, offsetLeft:0, scale:1 });
  Object.defineProperty(window, 'visualViewport', { value:viewport, configurable:true });
};

const answer = page => page.locator('.voice-answer').textContent();
const said = (page, text) => page.waitForFunction(text => new RegExp(text).test(document.querySelector('.voice-answer')?.textContent || ''), text).catch(async () => assert.fail(`expected “${text}”, but Tings says “${await answer(page)}”`));
const listening = page => page.waitForFunction(() => mic.open() && document.querySelector('.voice-panel')?.dataset.state === 'listening');
async function hear(page, ...words){ await listening(page); await page.evaluate(words => mic.hear(...words), words); }
const chips = page => page.locator('.voice-chip:not(.is-clear)').allTextContents();
const choices = page => page.locator('.voice-choice').allTextContents();
const marked = page => page.evaluate(() => [...document.querySelectorAll('#list .is-voice-picked')].map(row => row.dataset.hid).sort());
const saved = (page, hid) => page.evaluate(hid => { const h = load().find(h => h.hid === hid); return h && { due:h.dueDate && dateKey(h.dueDate), priority:h.priority, name:h.name }; }, hid);
// Everything in the panel is on the screen, inside the panel, and big enough to tap.
const fits = async (page, label) => assert.deepEqual(await page.evaluate(() => {
  const root = document.querySelector('.voice-panel'), box = root.getBoundingClientRect(), out = [];
  const floor = Math.min(innerHeight, visualViewport.height);
  if(document.documentElement.scrollWidth > innerWidth)out.push('the page scrolls sideways');
  if(box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > floor)out.push('panel ' + JSON.stringify(box));
  for(const node of root.querySelectorAll('button, input')){
    const own = node.getBoundingClientRect();
    if(!own.width)continue;
    if(own.height < 43.5)out.push(`${node.className} is ${own.height} high`);
    if(own.top < box.top || own.bottom > box.bottom)out.push(`${node.className} is cut off`);
    // These two rows scroll sideways.
    if(!node.closest('.voice-picked, .is-examples') && (own.left < box.left || own.right > box.right))out.push(`${node.className} sticks out`);
  }
  if(document.querySelector('.voice-answer').textContent && root.querySelector('.voice-talk').offsetHeight < 26)out.push('the answer is hidden');
  const mic = root.querySelector('.voice-mic'), at = mic.getBoundingClientRect();
  if(mic.scrollWidth > mic.clientWidth)out.push('the microphone label is cut off');
  if(!root.matches('.is-typing') && Math.abs(at.left + at.right - box.left - box.right) > 2)out.push('the microphone is off center');
  return out;
}), [], label);
// The card is in the free part of the list, not under the panel or the title.
const inView = (page, hid) => page.waitForFunction(hid => {
  const card = document.querySelector(`#list .swipe-row[data-hid=${hid}]`)?.getBoundingClientRect(), panel = document.querySelector('.voice-panel').getBoundingClientRect();
  return card && card.top > 40 && card.bottom <= (panel.left > card.left + card.width / 3 ? innerHeight : panel.top);
}, hid, { timeout:8000 }).catch(() => assert.fail(`${hid} is not in view`));
const start = async (browser, options) => {
  const page = await openVoicePage(browser, { init:pretend, ...options });
  page.setDefaultTimeout(20000);
  await page.waitForSelector('#list .ting-card');
  return page;
};

const tests = {
  // A question with a word nobody knows gets the closest questions, never an
  // answer about something else. An item that was named stays selected.
  async 'not understood'(browser){
    const page = await start(browser), before = await page.evaluate(() => localStorage.getItem(KEY));
    await page.click('#open-voice');
    await hear(page, "what's on the docket for tomorrow");
    await said(page, 'not sure what you mean by “docket”.*Did you mean');
    assert.deepEqual(await choices(page), ['What’s on tomorrow?', 'When am I free tomorrow?']);
    await page.click('.voice-choice');
    await said(page, '^Tomorrow: ');
    await page.click('.voice-mic');
    await hear(page, 'bump the dentist somehow');
    await said(page, '^Dentist, Friday at 3 PM. I didn’t catch the change');
    assert.deepEqual(await chips(page), ['Dentist']);
    assert.equal(await page.evaluate(() => localStorage.getItem(KEY)), before, 'nothing is changed');
    await hear(page, 'saturday at 2');
    await said(page, 'Saturday at 2 PM');
    await hear(page, "no that's wrong");
    await said(page, 'Sorry. I undid that');
    assert.equal(await page.evaluate(() => load().find(h => h.hid === 'dentist').appointment.startDate), '2026-03-06');
    return page;
  },
  // A sentence that broke off is not carried out, and a closed panel does and
  // remembers nothing.
  async 'broken off and closed'(browser){
    const page = await start(browser), before = await page.evaluate(() => localStorage.getItem(KEY));
    const same = async what => assert.equal(await page.evaluate(() => localStorage.getItem(KEY)), before, what);
    await page.click('#open-voice');
    await listening(page);
    await page.evaluate(() => { mic.partly('mark rent done'); mic.fail('network'); });
    await said(page, 'needs the internet');
    await same('half a sentence changes nothing');
    await page.evaluate(() => tingsVoice.close());
    await page.click('#open-voice');
    await listening(page);
    await page.evaluate(() => { mic.hear('completely unknown gibberish', 'mark pay rent done'); tingsVoice.close(); });
    await page.waitForTimeout(600);
    await same('a closed panel changes nothing');
    await page.click('#open-voice');
    await hear(page, 'call mom');
    await said(page, '^Call mom, ');
    await page.evaluate(() => tingsVoice.close());
    await page.click('#open-voice');
    await hear(page, 'move it to Friday');
    await said(page, '^Which item');
    await same('the item of the last time is forgotten');
    return page;
  },
  async 'hear, answer, change, undo'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await listening(page);
    assert.equal(await page.locator('.voice-mic').getAttribute('aria-label'), 'Listening… Tap to stop');
    assert.equal(await page.locator('.bottom-nav').isVisible(), false, 'the panel replaces the bottom bar');
    await hear(page, 'call mom');
    await said(page, '^Call mom, .*What should I change\\?$');
    assert.equal(await page.locator('.voice-heard').textContent(), 'call mom');
    assert.deepEqual(await chips(page), ['Call mom']);
    assert.deepEqual(await marked(page), ['mom']);
    assert.ok((await choices(page)).includes('Mark it done'), 'a few changes are suggested');
    await inView(page, 'mom');
    // The answer is only text, and the microphone opens again by itself.
    await hear(page, 'move it to friday');
    await said(page, 'Friday');
    assert.equal((await saved(page, 'mom')).due, '2026-03-06');
    await listening(page);
    assert.deepEqual(await choices(page), ['Undo']);
    // Its card moved far down the list, and the list follows it.
    await inView(page, 'mom');
    await page.click('.voice-undo');
    await said(page, 'Undone');
    assert.equal((await saved(page, 'mom')).due, '2026-03-02');
    assert.equal(await page.locator('.voice-undo').count(), 0);
    // Tapping while it listens stops it, and nothing is changed.
    await page.click('.voice-mic');
    await listening(page);
    await page.click('.voice-mic');
    await said(page, 'didn’t hear anything');
    await page.click('.voice-close');
    assert.equal(await page.locator('.voice-panel').isVisible(), false);
    assert.equal(await page.locator('.bottom-nav').isVisible(), true);
    assert.deepEqual(await marked(page), []);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'open-voice');
    return page;
  },

  async 'ask before deleting'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await hear(page, 'delete the dentist');
    await said(page, 'Dentist.*\\?$');
    const [yes, no] = await choices(page);
    assert.ok(yes && no, 'two answers are offered');
    assert.ok(await saved(page, 'dentist'), 'nothing is deleted yet');
    await page.click('.voice-choice:nth-child(2)');
    assert.ok(await saved(page, 'dentist'));
    await page.click('.voice-mic');
    await hear(page, 'delete the dentist');
    await said(page, 'Dentist.*\\?$');
    await page.click('.voice-choice.is-main');
    await said(page, 'Deleted');
    assert.equal(await saved(page, 'dentist'), undefined);
    await page.click('.voice-undo');
    await said(page, 'Undone');
    assert.ok(await saved(page, 'dentist'));
    return page;
  },

  async 'tap cards to choose them'(browser){
    const page = await start(browser);
    const card = hid => page.locator(`#list .swipe-row[data-hid=${hid}] .ting-card`).first();
    await page.click('#open-voice');
    await listening(page);
    await card('mom').click();
    await said(page, '^Call mom');
    await card('expenses').click();
    await said(page, '^2 items');
    assert.deepEqual(await marked(page), ['expenses', 'mom']);
    assert.equal(await page.locator('.sheet-wrap.open').count(), 0, 'a tap does not open the item');
    // Drawing the list again keeps the marks.
    await page.evaluate(() => render());
    assert.deepEqual(await marked(page), ['expenses', 'mom']);
    await hear(page, 'high priority');
    await said(page, '\\?$');
    await page.click('.voice-choice.is-main');
    await said(page, 'priority[^?]*$');
    assert.deepEqual([(await saved(page, 'mom')).priority, (await saved(page, 'expenses')).priority], [1, 1]);
    await page.click('.voice-chip:first-child');
    await said(page, 'What should I change');
    assert.equal((await marked(page)).length, 1);
    await page.click('.voice-close');
    await card('mom').click();
    await page.waitForSelector('.sheet-wrap.open');
    return page;
  },

  async 'start from selected items'(browser){
    const page = await start(browser);
    await page.evaluate(() => { homeSelectEnter('mom'); homeSelectToggle('expenses'); });
    await page.click('#home-select-voice');
    await said(page, 'What should I change');
    await page.waitForFunction(() => document.querySelectorAll('.voice-chip').length === 3);
    await hear(page, 'move them to monday');
    await said(page, '\\?$');
    await page.click('.voice-choice.is-main');
    await page.waitForFunction(() => load().filter(h => h.dueDate && dateKey(h.dueDate) === '2026-03-09').length >= 3);
    return page;
  },

  async 'the second guess of the microphone'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await hear(page, 'coal mam', 'call mom');
    await said(page, '^Call mom');
    assert.equal(await page.locator('.voice-heard').textContent(), 'call mom');
    return page;
  },

  // The panel is gone by then, so the page itself says it.
  async 'the last words of a request that closes the panel'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await hear(page, 'add a new place called the library');
    await page.waitForFunction(() => document.querySelector('.voice-panel').hidden && /Find the address/.test(document.querySelector('#toast, #action-toast')?.textContent + document.getElementById('action-toast')?.textContent));
    return page;
  },

  // VoiceOver or TalkBack reads the answer, so the microphone waits for a tap.
  async 'a phone app with a screen reader'(browser){
    const page = await start(browser);
    await page.evaluate(() => {
      const on = {}, listen = name => run => { on[name] = run; };
      window.phone = { starts:0, say:text => { on.result({ text, isFinal:true }); on.state({ listening:false }); } };
      window.TingsNative = { isNative:true, platform:'ios', speech:{ start:async () => { phone.starts++; return { started:true, screenReader:true }; },
        stop:async () => {}, cancel:async () => {}, onResult:listen('result'), onState:listen('state'), onError:listen('error') } };
    });
    await page.click('#open-voice');
    await page.waitForFunction(() => document.querySelector('.voice-panel')?.dataset.state === 'listening');
    await page.evaluate(() => phone.say('call mom'));
    await said(page, '^Call mom');
    await page.waitForTimeout(250);
    assert.equal(await page.evaluate(() => phone.starts), 1);
    assert.equal(await page.locator('.voice-answer').getAttribute('aria-live'), 'polite');
    return page;
  },

  async 'blocked microphone'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await listening(page);
    await page.evaluate(() => mic.fail('not-allowed'));
    await said(page, 'can’t use the microphone');
    assert.equal(await page.evaluate(() => document.activeElement.className), 'voice-input');
    assert.equal(await page.locator('.voice-send').isVisible(), false);
    await page.keyboard.type('put stamps on my list for tomorrow');
    assert.deepEqual([await page.locator('.voice-send').isVisible(), await page.locator('.voice-mic').isVisible()], [true, false], 'Send takes the place of the microphone');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => !document.querySelector('.voice-input').value && document.querySelector('.voice-heard').textContent);
    await page.fill('.voice-input', 'when is the dentist');
    await page.keyboard.press('Enter');
    await said(page, 'Friday at 3 PM');
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.voice-panel').isVisible(), false);
    return page;
  },

  async 'a browser without speech'(browser){
    const page = await start(browser, { init:silent });
    await page.click('#open-voice');
    await page.waitForSelector('.voice-input:focus');
    await page.keyboard.type('mark call mom done');
    await page.keyboard.press('Enter');
    await said(page, 'Call mom');
    assert.equal(await page.evaluate(() => isTaskDone(load().find(h => h.hid === 'mom'))), true);
    return page;
  },

  // Safari on iPhone listens only after a tap.
  async 'iPhone'(browser){
    const page = await start(browser, { userAgent:IPHONE, hasTouch:true });
    await page.click('#open-voice');
    await hear(page, 'call mom');
    await said(page, '^Call mom');
    await page.waitForTimeout(250);
    assert.deepEqual(await page.evaluate(() => [mic.starts, mic.open()]), [1, false]);
    await page.click('.voice-mic');
    await hear(page, 'mark it done');
    await said(page, 'done');
    return page;
  },

  // Settled plan on screen: the answer must be the plan the person sees.
  async 'the same plan as the home screen'(browser){
    const page = await start(browser);
    await page.waitForFunction(() => _homeRenderedWeek && _optimizerHomeReadyDirtyKey === homePlannerDirtyKey(load()), null, { timeout:20000 });
    await page.click('#open-voice');
    await hear(page, 'what do i have today');
    await said(page, '^Today:');
    const text = await answer(page), plan = await page.evaluate(() => _homeRenderedWeek.days.find(day => day.isToday).timeline.filter(row => row.h && row.end > Date.now())
      .slice(0, 6).map(row => [row.h.name, row.start > Date.now() ? ' at ' + new Date(row.start).toLocaleTimeString('en-US', { hour:'numeric', ...(new Date(row.start).getMinutes() ? { minute:'2-digit' } : {}) }).replace(/\s/g, ' ') : ' now']));
    assert.ok(plan.length > 3);
    for(const [name, when] of plan)assert.ok(text.includes(name + when), `“${name}${when}” is on the screen, and Tings says “${text}”`);
    return page;
  },

  // The model that the Summary tab downloaded helps with words the reader misses.
  async 'Needle helps when it is downloaded'(browser){
    const page = await start(browser);
    await page.evaluate(() => {
      window.asked = [];
      sortSettings.localAssistantProvider = 'needle';
      assistantNeedleState = () => ({ phase:'downloaded' });
      assistantNeedleFocusRequest = async (payload, type) => {
        asked.push({ type, request:payload.request, tools:payload.tools?.length, keys:Object.keys(payload) });
        return type === 'rankFields' ? { rankings:[] } : { success:true, function_calls:[] };
      };
    });
    await page.click('#open-voice');
    await hear(page, 'call mom');
    await said(page, '^Call mom');
    await hear(page, 'mom deserves a lot more of my attention');
    await said(page, 'didn’t catch');
    assert.ok(await page.evaluate(() => asked.length) > 0, 'the page’s own model is asked');
    assert.equal((await saved(page, 'mom')).priority, 2, 'an unclear answer changes nothing');
    return page;
  },

  async '320 px'(browser){
    const page = await start(browser, { viewport:{ width:320, height:568 } });
    await page.click('#open-voice');
    await listening(page);
    await fits(page, 'open');
    await hear(page, 'all my habits');
    await said(page, '7 ');
    await fits(page, 'many items');
    await hear(page, 'delete them');
    await said(page, '\\?$');
    await fits(page, 'a question');
    await page.click('.voice-keyboard');
    await fits(page, 'typing');
    await page.click('.voice-close');
    return page;
  },

  async 'the bars at the bottom'(browser){
    const page = await start(browser);
    for(const width of [320, 360, 393]){
      await page.setViewportSize({ width, height:700 });
      const bar = await page.evaluate(() => {
        const box = selector => document.querySelector(selector).getBoundingClientRect(), nav = box('.bottom-nav');
        return { start:nav.left, end:innerWidth - nav.right, before:box('.add-pair:has(#open-add)').left - nav.left, after:nav.right - box('.add-pair:has(#open-add)').right };
      });
      assert.ok(Math.abs(bar.before - bar.after) <= 1 && Math.abs(bar.start - bar.end) <= 1, `${width}: add and talk sit in the middle ${JSON.stringify(bar)}`);
      await page.evaluate(() => { homeSelectEnter('mom'); document.getElementById('home-select-all').click(); });
      for(const assistant of [true, false]){
        assert.deepEqual(await page.evaluate(shown => {
          document.getElementById('home-select-ai').hidden = !shown;
          const node = document.querySelector('.home-select-bar'), box = node.getBoundingClientRect(), count = document.getElementById('home-select-count');
          return { inside:box.left >= 0 && box.right <= innerWidth, spills:node.scrollWidth > node.clientWidth, cut:count.scrollWidth > count.clientWidth,
            small:[...node.querySelectorAll('button')].filter(button => button.offsetParent && (button.offsetWidth < 40 || button.offsetHeight < 44)).map(button => button.id) };
        }, assistant), { inside:true, spills:false, cut:false, small:[] }, `${width}: the selection bar fits`);
      }
      await page.evaluate(() => homeSelectExit());
    }
    return page;
  },

  async 'a phone on its side'(browser){
    for(const viewport of [{ width:667, height:375 }, { width:844, height:390 }]){
      const page = await start(browser, { viewport, hasTouch:true, init:`(${pretend})();(${keyboard})()` }), size = viewport.width + ' wide, ';
      await page.click('#open-voice:visible, #bar-open-voice:visible');
      await listening(page);
      await fits(page, size + 'open');
      await hear(page, 'delete the dentist');
      await said(page, '\\?$');
      await fits(page, size + 'a question');
      await inView(page, 'dentist');
      assert.ok(await page.evaluate(() => document.querySelector('#list .ting-card').offsetWidth) > 250, 'the cards stay readable');
      // The keyboard leaves about half of the screen.
      await page.click('.voice-keyboard');
      await page.evaluate(() => { visualViewport.height = 190; visualViewport.dispatchEvent(new Event('resize')); });
      await page.waitForFunction(() => document.querySelector('.voice-panel').getBoundingClientRect().bottom <= 190);
      await fits(page, size + 'a question and the keyboard');
      await page.fill('.voice-input', 'no');
      await page.keyboard.press('Enter');
      await said(page, 'nothing changed');
      await page.fill('.voice-input', 'what do i have today');
      await page.keyboard.press('Enter');
      await said(page, '^Today:');
      await fits(page, size + 'a long answer and the keyboard');
      assert.deepEqual(page.problems, []);
      if(viewport.width === 844)return page;
      await page.context().close();
    }
  },

  // The words replace the old answer at once, and the panel does not jump.
  async 'while someone talks'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await hear(page, 'call mom');
    await said(page, '^Call mom');
    await listening(page);
    const look = () => page.evaluate(() => ({ height:document.querySelector('.voice-panel').offsetHeight, answer:document.querySelector('.voice-answer').offsetHeight > 0, mic:document.querySelector('.voice-mic').innerText.trim(), heard:document.querySelector('.voice-heard').textContent }));
    const before = await look();
    assert.equal(before.mic, 'Listening…');
    await page.evaluate(() => mic.partly('move it'));
    assert.deepEqual(await look(), { ...before, answer:false, heard:'move it' });
    // Typing instead drops the half-heard sentence and brings the answer back.
    await page.click('.voice-keyboard');
    assert.deepEqual([(await look()).answer, (await look()).heard], [true, '']);
    assert.deepEqual(await marked(page), ['mom']);
    await page.locator('.voice-mic').click();
    await hear(page, 'mark it done');
    await said(page, 'done');
    assert.equal(await page.locator('.voice-input').isVisible(), false);
    return page;
  },

  async 'silence keeps an open question'(browser){
    const page = await start(browser);
    await page.click('#open-voice');
    await hear(page, 'delete the dentist');
    await said(page, '\\?$');
    const before = await choices(page);
    await listening(page);
    await page.click('.voice-mic');
    await page.click('.voice-mic');
    await listening(page);
    await page.evaluate(() => mic.fail('no-speech'));
    await said(page, '^I didn’t hear anything\\. Delete Dentist\\?$');
    assert.deepEqual(await choices(page), before);
    await page.click('.voice-choice.is-main');
    await said(page, 'Deleted');
    return page;
  },

  async 'the keyboard does not cover the typing box'(browser){
    const page = await start(browser, { hasTouch:true, init:`(${pretend})();(${keyboard})()` });
    await page.click('#open-voice');
    await listening(page);
    await page.click('.voice-keyboard');
    for(const height of [500, 844]){
      await page.evaluate(height => { visualViewport.height = height; visualViewport.dispatchEvent(new Event('resize')); }, height);
      await page.waitForFunction(height => { const box = document.querySelector('.voice-panel').getBoundingClientRect(); return box.bottom <= height && box.bottom > height - 40 && box.top >= 0; }, height)
        .catch(async () => assert.fail(`keyboard at ${height}: ${JSON.stringify(await page.evaluate(() => document.querySelector('.voice-panel').getBoundingClientRect()))}`));
    }
    return page;
  }
};

(async () => {
  const browser = await launchVoiceBrowser(), only = process.argv[2], failed = [];
  try{
    const jobs = Object.entries(tests).filter(([name]) => !only || name.includes(only));
    await Promise.all(Array.from({ length:4 }, async () => {
      for(let job; (job = jobs.shift());){
        const [name, run] = job;
        try{
          const page = await run(browser);
          assert.deepEqual(page.problems, [], 'no errors on the page');
          await page.context().close();
          console.log('PASS ' + name);
        }catch(error){ failed.push(name); console.log(`FAIL ${name}\n     ${error.message.split('\n').slice(0, 12).join('\n     ')}`); }
      }
    }));
  }finally{ await browser.close(); }
  if(failed.length){ console.log(`voice-panel-test: FAIL (${failed.length})`); process.exitCode = 1; }
  else console.log('voice-panel-test: PASS');
})();
