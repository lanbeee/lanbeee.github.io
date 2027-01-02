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
  // Measured by its parts: the ring around it may stick out.
  for(const part of mic.children){ const own = part.getBoundingClientRect(); if(own.width && (own.left < at.left + 4 || own.right > at.right - 4 || !part.className && part.scrollWidth > part.clientWidth + 1))out.push(`${part.className || 'the label'} of the microphone is cut off`); }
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
    await hear(page, "what's on the gizmo for tomorrow");
    await said(page, 'not sure what you mean by “gizmo”.*Did you mean');
    assert.deepEqual(await choices(page), ['What’s on tomorrow?', 'When am I free tomorrow?', 'None of these']);
    await page.click('.voice-choice');
    await said(page, '^Tomorrow: ');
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
  // Not sure: the closest things to tap. Nothing changes before a tap or a "yes".
  async 'choices when it is not sure'(browser){
    const page = await start(browser, { viewport:{ width:320, height:640 } }), minutes = () => page.evaluate(() => load().find(h => h.hid === 'standup').durationMinutes);
    await page.click('#open-voice');
    await hear(page, 'the stand up is 20 minutes not 15 fix it');
    await said(page, '^I’m not sure what you mean\\. Did you mean this');
    assert.deepEqual(await choices(page), ['Set Team standup to 20 minutes', 'None of these']);
    assert.equal(await minutes(), 15);
    await fits(page, 'the choices at 320 px');
    await page.click('.voice-choice:last-child');
    await said(page, '^Okay, nothing changed');
    assert.equal(await minutes(), 15);
    // By voice: "the first one". It listens again after the tap, because it was
    // spoken to before.
    await hear(page, 'remove the vacume');
    await said(page, '^I couldn’t find “vacume”');
    await hear(page, 'the first one');
    await said(page, '^Delete Vacuum');
    await hear(page, 'no');
    await said(page, 'nothing changed');
    assert.ok(await page.evaluate(() => load().some(h => h.hid === 'vacuum')));
    // Another request simply replaces the question.
    await hear(page, 'cancel the pay rnt');
    await hear(page, 'when is the dentist');
    await said(page, '^Dentist is Friday at 3 PM');
    // A remark to somebody in the room gets no buttons.
    await hear(page, 'honey can you close the window');
    await said(page, '^(?:I didn’t catch|Try asking)');
    assert.ok(!(await choices(page)).includes('None of these'));
    return page;
  },
  // Asked for some items: the list shows them, says so, and one tap shows all again.
  async 'the list follows'(browser){
    const page = await start(browser, { viewport:{ width:320, height:640 } });
    const rows = () => page.evaluate(() => [...new Set([...document.querySelectorAll('#list .swipe-row[data-hid]')].map(row => row.dataset.hid))].sort());
    const overdue = ['expenses', 'gym', 'mom', 'plants'], all = await rows();
    await page.click('#open-voice');
    await hear(page, "show me what's overdue");
    await said(page, '^Showing 4 overdue items');
    await page.waitForFunction(() => !document.querySelector('#list .swipe-row[data-hid=report]'));
    assert.deepEqual(await rows(), overdue, 'only what is overdue is on the list');
    assert.equal(await page.locator('#list .ting-card').first().evaluate(card => card.getBoundingClientRect().top > 0), true, 'from the top');
    await fits(page, 'a filter at 320 px');
    await hear(page, 'apply overdue filter');
    await said(page, '^The list already shows 4 overdue');
    assert.deepEqual(await choices(page), ['Show everything', 'Move them to tomorrow']);
    await page.click('.voice-choice');
    await said(page, '^The filter is off');
    await page.waitForFunction(() => document.querySelector('#list .swipe-row[data-hid=report]'));
    assert.deepEqual(await rows(), all);
    // Half a request gets buttons, and any other request may follow.
    await hear(page, 'filter');
    await said(page, '^What should the list show');
    await fits(page, 'the filters to choose from');
    await page.locator('.voice-choice', { hasText:'Work' }).click();
    await said(page, '^Showing 3 Work items');
    await hear(page, "that's wrong");
    await said(page, '^Sorry. The list is back as it was');
    // A question is answered first. What it named is one tap from the list.
    await hear(page, "what's overdue");
    await said(page, 'are overdue');
    assert.deepEqual(await choices(page), ['Show on the list', 'Move them to tomorrow', 'Mark them done']);
    await page.click('.voice-choice');
    await said(page, '^Showing 4 overdue items');
    // The selection was only what the answer named: a tapped card stands alone.
    await hear(page, 'show everything');
    await hear(page, "what's overdue");
    await said(page, 'are overdue');
    await page.evaluate(() => document.querySelector('#list .swipe-row[data-hid=plants]').scrollIntoView({ block:'start' }));
    await page.locator('#list .swipe-row[data-hid=plants] .ting-card').click({ position:{ x:120, y:20 } });
    await page.waitForFunction(() => document.querySelectorAll('#list .is-voice-picked').length === 1);
    assert.deepEqual(await marked(page), ['plants']);
    return page;
  },
  // Every page says its name and has a way back, in the panel that stays open.
  async 'getting around'(browser){
    const page = await start(browser, { viewport:{ width:320, height:640 } });
    const open = id => page.waitForFunction(id => [...document.querySelectorAll('.sheet-wrap.open')].map(sheet => sheet.id).join() === id, id).catch(async () => assert.fail(`expected ${id || 'the list'}, but ${await page.evaluate(() => [...document.querySelectorAll('.sheet-wrap.open')].map(sheet => sheet.id).join() || 'the list')} is open`));
    await page.click('#open-voice');
    for(const [ask, answer, sheet] of [['open the calendar', '^Here is the calendar', 'overview-sheet'], ['open topics', '^Here are your topics', 'settings-sheet'], ['open the week view', '^Here is your week', 'week-sheet'], ['open settings', '^Here are the settings', 'settings-sheet'], ['show gym history', '^Here is the history of Gym', 'detail-sheet'], ['open filters', '^Here are all the filters', 'home-filter-sheet']]){
      await hear(page, ask);
      await said(page, answer);
      await open(sheet);
      assert.equal((await choices(page))[0], 'Back', ask);
      await fits(page, ask);
    }
    await page.click('.voice-choice');
    await said(page, '^You are back on your list');
    await open('');
    // A day over the calendar: back goes one page at a time.
    await hear(page, 'open the calendar');
    await hear(page, 'next month');
    await said(page, '^Here is April');
    await hear(page, 'friday');
    await said(page, '^Here is Friday');
    await open('overview-sheet,day-logs-sheet');
    await page.locator('.voice-choice', { hasText:'Day after' }).click();
    await said(page, '^Here is Saturday');
    assert.match(await page.locator('#day-logs-sheet').textContent(), /Saturday, March 7/);
    await hear(page, 'go back');
    await said(page, '^Back to the calendar');
    await open('overview-sheet');
    await hear(page, 'go home');
    await open('');
    // The answer about a day opens it.
    await hear(page, "what's on tomorrow");
    await page.locator('.voice-choice', { hasText:'Open tomorrow' }).click();
    await open('day-logs-sheet');
    await hear(page, 'close it');
    await open('');
    // A setting without its value.
    await hear(page, 'change the theme');
    await said(page, 'Which theme');
    await page.locator('.voice-choice', { hasText:'Dark' }).click();
    await said(page, '^Dark mode is on');
    assert.equal(await page.evaluate(() => sortSettings.themeMode), 'dark');
    await page.click('.voice-undo');
    await said(page, '^Undone');
    // The panel is no tap outside the search.
    await hear(page, 'search for passport');
    await said(page, '^Showing what matches “passport”');
    await listening(page);
    await page.click('.voice-mic');
    assert.equal(await page.evaluate(() => searchQuery), 'passport');
    await page.locator('.voice-choice', { hasText:'Close search' }).click();
    await said(page, '^Search is closed');
    return page;
  },
  // One assistant on one page. A page that somebody opens by hand ends the
  // conversation, one that the assistant opens is a part of it.
  async 'one assistant at a time'(browser){
    const page = await start(browser, { hasTouch:true });
    const active = () => page.evaluate(() => tingsVoice.active()), sheets = () => page.evaluate(() => [...document.querySelectorAll('.sheet-wrap.open')].map(sheet => sheet.id).join());
    const ended = async what => { await page.waitForFunction(() => !tingsVoice.active() && !mic.open() && document.querySelector('.voice-panel').hidden).catch(() => assert.fail('the panel stays ' + what)); };
    const talk = async () => { await page.click('#open-voice'); await listening(page); };
    // The item page has an “Ask assistant” of its own once the model is downloaded.
    await page.evaluate(() => { assistantNeedleCanSend = () => true; updateSortSetting({ localAssistant:true, localAssistantProvider:'needle' }); });

    await talk();
    await page.click('#open-about');
    await ended('over the settings');
    assert.equal(await sheets(), 'settings-sheet');
    await page.click('#settings-close');
    await page.waitForFunction(() => !document.querySelector('.sheet-wrap.open'));

    await talk();
    await hear(page, 'open the details of gym');
    await said(page, '^Here is Gym');
    assert.equal(await sheets(), 'detail-sheet');
    assert.equal(await active(), true, 'what the assistant opens is part of the conversation');
    assert.equal(await page.evaluate(() => detailSummaryAskReady() && !document.getElementById('detail-ask').hidden), true);
    assert.equal(await page.locator('#detail-ask').isVisible(), false, 'there is one place to ask');
    await hear(page, 'make it 45 minutes');
    await said(page, '45 minutes');
    assert.equal(await active(), true);
    // Back undoes the last thing: the page goes, and the panel no longer talks about it.
    await hear(page, 'open the details of gym');
    await said(page, '^Here is Gym');
    assert.ok(await page.evaluate(() => handleAppBack()));
    await page.waitForFunction(() => !document.querySelector('.sheet-wrap.open'));
    assert.equal(await active(), true);
    await said(page, '^What should I change\\?$');
    assert.ok(!(await choices(page)).includes('Back'));
    assert.ok(await page.evaluate(() => handleAppBack()));
    await ended('after Back');

    // The page's own assistant is there again, and only one of the two listens.
    await page.locator('#list .swipe-row[data-hid=gym] .ting-card').click();
    await page.locator('#detail-ask-voice').click();
    await page.waitForFunction(() => detailVoiceActive());
    await page.evaluate(() => tingsVoice.open({}));
    await listening(page);
    assert.equal(await page.evaluate(() => detailVoiceActive()), false);
    // Typing on the page ends the conversation.
    await page.locator('#detail-name').click();
    await page.evaluate(() => $('detail-habit-message').focus());
    await ended('while somebody types on the page');
    await page.evaluate(() => { handleAppBack(); handleAppBack(); });
    await page.waitForFunction(() => !document.querySelector('.sheet-wrap.open'));

    // Nobody is listened to behind another app.
    await talk();
    await page.evaluate(() => { Object.defineProperty(document, 'hidden', { value:true, configurable:true }); document.dispatchEvent(new Event('visibilitychange')); });
    await page.waitForFunction(() => !mic.open() && document.querySelector('.voice-panel').dataset.state === 'idle');
    await page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    assert.equal(await active(), true, 'the panel is still there, and waits for a tap');
    await page.evaluate(() => startTingsCoach('advanced', { force:true }));
    await ended('during the tour');
    await page.close();

    // Somebody does not wait for a slow answer and taps another page. The app replays this tap
    // a moment later, and that is no reason to take it for the assistant's own.
    const slow = await start(browser, { hasTouch:true });
    await slow.evaluate(() => { tingsLoadAssistant = () => new Promise(() => {}); });
    await slow.click('#open-voice');
    await hear(slow, 'call mom');
    assert.equal(await slow.evaluate(() => document.querySelector('.voice-panel').dataset.state), 'working');
    await slow.tap('#list .free-pill');
    await slow.waitForSelector('#free-time-sheet.open');
    await slow.waitForFunction(() => !tingsVoice.active()).catch(() => assert.fail('the panel stays over the page'));
    await slow.close();

    // The app bar keeps its microphone. It works like Talk and does not start all over.
    const wide = await start(browser, { viewport:{ width:1180, height:800 } });
    await wide.click('#bar-open-voice');
    await hear(wide, 'call mom');
    await said(wide, '^Call mom, ');
    await listening(wide);
    await wide.click('#bar-open-voice');
    await wide.waitForFunction(() => !mic.open());
    assert.deepEqual(await chips(wide), ['Call mom']);
    await wide.click('#bar-open-voice');
    await listening(wide);
    await wide.click('#bar-open-add');
    await wide.waitForFunction(() => !tingsVoice.active() && document.querySelector('#add-sheet.open'));
    return wide;
  },
  // It did the wrong thing: said, or tapped. One undo takes it all back.
  async 'putting the last thing right'(browser){
    const page = await start(browser, { viewport:{ width:320, height:640 } });
    const at = hid => page.evaluate(hid => { const a = load().find(h => h.hid === hid).appointment; return a.startDate + ' ' + a.startMinute / 60; }, hid);
    await page.click('#open-voice');
    await hear(page, 'move the dentist to monday');
    await said(page, '^Dentist is now Monday at 3 PM');
    // Words nobody understands: what could be wrong, to tap.
    await hear(page, 'no the blah zork');
    await said(page, '^I didn’t catch that\\. What was wrong');
    assert.deepEqual(await choices(page), ['Undo it', 'Wrong item', 'Wrong day', 'Wrong time']);
    assert.equal(await at('dentist'), '2026-03-09 15', 'nothing changes before a tap');
    await fits(page, 'what was wrong at 320 px');
    await page.click('.voice-choice:nth-child(2)');
    await said(page, '^Sorry\\. I undid that\\. Which item did you mean');
    assert.equal(await at('dentist'), '2026-03-06 15');
    await hear(page, 'lunch with omar');
    await said(page, '^Lunch with Omar is now Monday at noon');
    assert.deepEqual([await at('dentist'), await at('omar')], ['2026-03-06 15', '2026-03-09 12']);
    await hear(page, 'no friday');
    await said(page, '^Lunch with Omar is now Friday at noon');
    await hear(page, 'undo');
    await said(page, '^Undone');
    assert.equal(await at('omar'), '2026-03-05 12');
    // The wrong action, and a new item with the wrong name.
    await hear(page, 'mark the gym done');
    await said(page, '^Marked Gym done');
    await hear(page, 'no i said skip it');
    await said(page, '^I undid that\\. Snoozed Gym until tomorrow');
    assert.ok(await page.evaluate(() => { const gym = load().find(h => h.hid === 'gym'); return gym.snoozedUntil && !gym.logs.some(log => dateKey(log) === '2026-03-04'); }));
    await hear(page, 'add a task called buy stamps');
    await said(page, '^Added the task Buy stamps');
    await hear(page, 'that\u2019s the wrong name');
    await said(page, '^What should it be called');
    await hear(page, 'buy stands');
    await said(page, '^Renamed to Buy stands');
    assert.equal(await page.evaluate(() => load().filter(h => /^Buy sta/.test(h.name)).map(h => h.name).join()), 'Buy stands');
    return page;
  },
  // The items of "what did I miss" are selected, and what to do next is one tap away.
  async 'what was missed'(browser){
    const page = await start(browser, { evening:true, viewport:{ width:320, height:640 } });
    await page.click('#open-voice');
    await listening(page);
    await hear(page, 'what did i miss today');
    await said(page, '^You missed 5 things today: Stretch, Return library books');
    assert.deepEqual(await choices(page), ['Mark done', 'Do tomorrow']);
    assert.ok((await chips(page)).includes('Paint the fence'));
    await fits(page, 'a long answer at 320 px');
    await page.click('.voice-choice:last-child');
    await said(page, 'Return library books: set the due date to tomorrow.*every day anyway');
    await page.locator('.voice-choice', { hasText:'Yes' }).click();
    await said(page, '^Changed ');
    assert.equal(await page.evaluate(() => dateKey(load().find(h => h.hid === 'library').dueDate)), '2026-03-05');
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
  // What is heard, felt and seen at each step: one cue at a time, and never for a
  // change somebody typed unless it was saved.
  async 'sounds, vibration and signs'(browser){
    const page = await start(browser), cues = () => page.evaluate(() => window.cues.splice(0).join(' '));
    await page.evaluate(() => {
      window.cues = [];window.buzzes = [];window.tones = 0;
      const give = tingCue, play = playTingTones;
      window.tingCue = tingCue = kind => { const given = give(kind); cues.push(given ? kind : `(${kind})`); return given; };
      window.playTingTones = playTingTones = notes => { tones++; play(notes); };
      navigator.vibrate = pattern => { buzzes.push([].concat(pattern).join('-')); return true; };
    });
    const mark = () => page.evaluate(() => { const node = document.querySelector('.voice-mark'); return node.hidden ? '' : node.className.match(/is-(\w+)/)[1]; });
    await page.click('#open-voice');
    await listening(page);
    assert.equal(await cues(), 'listen', 'once the microphone is on');
    assert.deepEqual(await page.evaluate(() => [tones, buzzes.join()]), [1, '30-60-55']);
    assert.equal(await mark(), '');
    // Ready and listening do not look the same.
    const face = () => page.evaluate(() => { const style = getComputedStyle(document.querySelector('.voice-mic'), '::before'), edge = getComputedStyle(document.querySelector('.voice-back'), '::after'); return [style.opacity, edge.opacity].join(); });
    assert.equal(await face(), '1,1');
    await hear(page, 'when is the dentist');
    await said(page, '^Dentist is Friday');
    await listening(page);
    assert.equal(await cues(), 'heard again');
    await hear(page, 'move it to monday');
    await said(page, 'Monday');
    await listening(page);
    assert.equal(await mark(), 'done');
    assert.equal(await cues(), 'heard done (again)', 'after "saved" there is no second sound');
    await hear(page, 'undo');
    await said(page, '^Undone');
    assert.equal(await mark(), 'undone');
    await hear(page, 'blorp the fizz wug');
    await said(page, 'didn’t catch');
    assert.equal(await mark(), 'unsure');
    await hear(page, 'delete the dentist');
    await said(page, '^Delete Dentist');
    assert.equal(await mark(), 'danger');
    assert.equal(await page.locator('.voice-choice.is-main').evaluate(node => node.matches('.is-danger')), true, 'Delete is red');
    await hear(page, 'no');
    await said(page, 'nothing changed');
    assert.equal(await mark(), '');
    await listening(page);
    await cues();
    await page.evaluate(() => mic.fail('no-speech'));
    assert.equal(await cues(), 'off', 'it stopped listening by itself');
    await page.waitForFunction(() => document.querySelector('.voice-panel').dataset.state === 'idle');
    assert.equal(await face(), '0,0');
    await page.click('.voice-mic');
    await listening(page);
    await page.evaluate(() => mic.fail('not-allowed'));
    await said(page, 'can’t use the microphone');
    assert.deepEqual([await mark(), await cues()], ['blocked', 'listen trouble']);
    // Typing: only what was saved rings.
    await page.fill('.voice-input', 'blorp the fizz wug');
    await page.keyboard.press('Enter');
    await said(page, 'didn’t catch|not sure|don’t understand|Try asking');
    assert.equal(await cues(), '');
    await page.fill('.voice-input', 'move the dentist to monday');
    await page.keyboard.press('Enter');
    await said(page, 'Monday');
    assert.equal(await cues(), 'done');
    // "Gentle sounds" off: the phone still vibrates.
    await page.evaluate(() => { updateSortSetting({ soundEffects:false }, { renderNow:false }); tones = 0; buzzes.length = 0; tingCue('listen'); });
    assert.deepEqual(await page.evaluate(() => [tones, buzzes.join()]), [0, '30-60-55']);
    return page;
  },
  // Android rings by itself when its recognizer starts. The iPhone app plays and
  // vibrates natively, and says how loud it is.
  async 'sounds on phones'(browser){
    const page = await start(browser, { userAgent:'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36' });
    const played = await page.evaluate(() => {
      const out = []; navigator.vibrate = pattern => { out.push('buzz'); return true; }; playTingTones = () => out.push('sound');
      for(const kind of ['listen', 'again', 'off', 'done', 'trouble'])out.push(kind, tingCue(kind));
      return out.filter(row => row !== true).join(' ');
    });
    assert.equal(played, 'buzz listen buzz again buzz off sound buzz done sound buzz trouble');
    await page.evaluate(() => {
      const on = {}, listen = name => run => { on[name] = run; };
      window.phone = { cues:[], on };
      window.TingsNative = { isNative:true, platform:'ios', speech:{ start:async () => ({ started:true }), stop:async () => {}, cancel:async () => {}, cue:async ({ kind, notes }) => { phone.cues.push(kind + ' ' + notes.length); },
        onResult:listen('result'), onState:listen('state'), onError:listen('error'), onLevel:listen('level') } };
      Object.defineProperty(navigator, 'userAgent', { value:'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)' });
    });
    await page.click('#open-voice');
    await page.waitForFunction(() => document.querySelector('.voice-panel')?.dataset.state === 'listening');
    await page.evaluate(() => phone.on.state({ listening:true }));
    assert.deepEqual(await page.evaluate(() => phone.cues), ['listen 4'], 'once, although the app reports it twice');
    const bars = () => page.locator('.voice-wave').evaluate(node => node.style.transform);
    await page.evaluate(() => phone.on.level({ level:.8 }));
    assert.equal(await bars(), 'scaleY(1.15)');
    await page.evaluate(() => phone.on.level({ level:0 }));
    assert.equal(await bars(), '');
    return page;
  },
  // An old phone cannot draw a shadow, a color or a height again for every frame. So
  // while it listens nothing is laid out or painted, and the panel glides by moving.
  async 'smooth on a slow phone'(browser){
    const page = await start(browser, { reducedMotion:'no-preference' });
    await page.click('#open-voice');
    await listening(page);
    const moving = () => page.evaluate(() => document.getAnimations().filter(motion => motion.playState === 'running' && document.querySelector('.voice-panel').contains(motion.effect.target))
      .flatMap(motion => motion.effect.getKeyframes().flatMap(frame => Object.keys(frame))).filter(key => !['offset', 'easing', 'composite', 'computedOffset'].includes(key)));
    await page.waitForTimeout(700);
    const still = new Set(await moving());
    assert.ok(still.has('transform'), 'the bars move');
    assert.deepEqual([...still].filter(key => !['transform', 'opacity', 'translate'].includes(key)), []);
    await page.evaluate(() => {
      window.glides = new Set();
      const root = document.querySelector('.voice-panel'), animate = Element.prototype.animate;
      Element.prototype.animate = function(frames, options){ if(root.contains(this))for(const frame of frames)Object.keys(frame).forEach(key => glides.add(key)); return animate.call(this, frames, options); };
      window.heights = new Set(); window.controls = new Set();
      const look = () => { heights.add(root.offsetHeight); controls.add(Math.round(document.querySelector('.voice-controls').getBoundingClientRect().bottom)); if(!window.looked)requestAnimationFrame(look); };
      look();
    });
    await hear(page, 'when is the dentist');
    await said(page, '^Dentist is Friday');
    await page.waitForTimeout(600);
    const seen = await page.evaluate(() => { looked = true; return { glides:[...glides].filter(key => !['offset', 'easing'].includes(key)).sort(), heights:heights.size, controls:controls.size, left:document.querySelector('.voice-panel').matches('.is-gliding') }; });
    assert.deepEqual(seen.glides, ['opacity', 'transform'], 'nothing else is animated');
    assert.ok(seen.heights <= 4, `the height is set once for each step, not for each frame: ${seen.heights}`);
    assert.equal(seen.controls, 1, 'the controls stay where they are');
    assert.equal(seen.left, false);
    // An item that is picked by the answer is drawn together with it, in one glide.
    await page.evaluate(() => {
      window.stretches = 0;
      const back = document.querySelector('.voice-back'), animate = Element.prototype.animate;
      Element.prototype.animate = function(...all){ if(this === back)stretches++; return animate.apply(this, all); };
    });
    await hear(page, 'when is the rent due');
    await said(page, '^Pay rent');
    assert.deepEqual(await chips(page), ['Pay rent']);
    assert.ok(await page.evaluate(() => stretches) <= 1, 'one answer moves the panel once');
    // What is picked already stays as it is, also when the answer changes it.
    await page.waitForTimeout(400);
    await page.evaluate(() => { window.fades = 0; document.querySelector('.voice-picked').addEventListener('animationstart', () => fades++); });
    await hear(page, 'move it to friday');
    await said(page, '^Pay rent .*Friday');
    await page.waitForTimeout(400);
    assert.equal(await page.evaluate(() => fades), 0, 'the same item does not fade in again');
    // The height is told to what keeps clear of the panel, and not to every card.
    const told = await page.evaluate(() => {
      const of = selector => getComputedStyle(document.querySelector(selector)).getPropertyValue('--voice-height').trim();
      return { panel:document.querySelector('.voice-panel').offsetHeight + 'px', list:of('.pane-list'), page:of('html'), toast:of('#toast'), card:of('#list .ting-card') };
    });
    assert.deepEqual(told, { panel:told.panel, list:told.panel, page:told.panel, toast:told.panel, card:'0px' });
    // A page on top has room for it too.
    await page.waitForFunction(() => !document.querySelector('#list').inert);
    await hear(page, 'open the details of call mom');
    await page.waitForFunction(() => document.querySelector('#detail-sheet').matches('.open'));
    await said(page, '^Here is Call mom');
    told.panel = await page.evaluate(() => document.querySelector('.voice-panel').offsetHeight + 'px');
    assert.equal(await page.evaluate(() => getComputedStyle(document.querySelector('#detail-sheet > .sheet')).getPropertyValue('--voice-height').trim()), told.panel);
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
    // It goes on listening after a tapped button. Tapping the microphone while it
    // listens stops it, and nothing is changed.
    await listening(page);
    await page.click('.voice-mic');
    await page.waitForFunction(() => !mic.open());
    await said(page, '^Undone');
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

  // Questions about the phone's calendars, and a way out to the map.
  async 'calendars and maps'(browser){
    const page = await start(browser, { outside:true });
    await page.evaluate(() => {
      window.synced = 0;
      window.refreshDeviceCalendars = refreshDeviceCalendars = async () => { synced++; return { ok:true }; };
      window.TingsNative = { isNative:true, platform:'ios', calendars:{ list:async () => ({ calendars:[{ id:'a', name:'Family' }, { id:'b', name:'Work' }, { id:'c', name:'Birthdays' }] }) } };
    });
    await page.click('#open-voice');
    await hear(page, 'is my calendar connected');
    await said(page, 'No phone calendar is connected yet');
    await page.evaluate(() => localStorage.setItem(DEVICE_CALENDARS_KEY, JSON.stringify({ enabled:true, calendarIds:['a', 'b'], updatedAt:Date.now() - 7200000 })));
    await hear(page, 'what calendars do i have');
    await said(page, '^Tings shows 2 calendars: Family and Work\\. They were updated .*8 AM');
    await hear(page, 'sync my calendar');
    await said(page, '^Done\\. 2 calendars are up to date');
    assert.equal(await page.evaluate(() => synced), 1);
    await hear(page, 'how far is the library');
    await said(page, '^Library is 4\\.3 miles');
    assert.deepEqual(await page.locator('.voice-choices button').allTextContents(), ['Open in Maps']);
    await hear(page, 'will it rain tomorrow');
    await said(page, '^Yes, probably');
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
    // "Everything" is what is still open on that plan. It is asked first.
    await hear(page, 'i did everything');
    await said(page, '^Mark all \\d+ items done\\?');
    const open = await page.evaluate(() => new Set(_homeRenderedWeek.days.find(day => day.isToday).timeline.filter(row => row.h && !row.h.appointment && !completedToday(row.h, Date.now())).map(row => row.h.hid)).size);
    assert.ok(Number((await answer(page)).match(/\d+/)[0]) >= open && open > 3, `${open} are open on the screen, and Tings says “${await answer(page)}”`);
    await hear(page, 'no');
    await said(page, '^Okay, nothing changed');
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
  },

  // A typed request that is answered by the list or a page puts the keyboard away.
  async 'the keyboard does not cover what was asked for'(browser){
    const page = await start(browser, { hasTouch:true, isMobile:true });
    await page.click('#open-voice');
    await listening(page);
    await page.click('.voice-keyboard');
    for(const [say, answer, stays] of [['what is overdue', 'overdue', true], ['show only overdue', '^Showing', false], ['show everything', 'Showing everything', false], ['open the calendar', '^Here is the calendar', false], ['go back', 'back on your list', false], ['move the gym', '', true]]){
      await page.fill('.voice-input', say);
      await page.keyboard.press('Enter');
      await page.waitForFunction(say => document.querySelector('.voice-heard').textContent === say && !document.querySelector('.voice-panel.is-hearing'), say);
      await said(page, answer);
      assert.equal(await page.evaluate(() => document.activeElement === document.querySelector('.voice-input')), stays, say);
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
