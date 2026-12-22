const assert = require('node:assert/strict');
const { chromium, BASE, baseHabit, waitForAssistant } = require('./helpers/planner-test-helpers');

async function openReadyDetail(page){
  await page.goto(BASE);
  await waitForAssistant(page);
  await page.evaluate(h => {
    save([h]);
    assistantNeedleCanSend = () => true;
    window.sentVoicePrompts = [];
    const origTurn = assistantFocusTurn;
    assistantFocusTurn = (session, text, options) => {
      window.sentVoicePrompts.push(text);
      return origTurn(session, text, {
        ...options,
        rank: async () => ({ rankings:[] }),
        extract: async spec => {
          if(spec.family === 'families')return { confidence:1, function_calls:[{ arguments:{ evidence:'', outside:'' } }] };
          if(spec.family === 'completeness')return { confidence:1, function_calls:[{ arguments:{ missing:'' } }] };
          const [key, property] = Object.entries(spec.tool.parameters.properties)[0];
          return { confidence:1, function_calls:[{ name:spec.tool.name, arguments:{ [key]:property.enum?.[0] || '' } }] };
        }
      });
    };
    openDetail(0);
  }, baseHabit({ hid:'walk', name:'Walk', durationMinutes:20 }));
  await page.locator('#detail-ask-input').waitFor({ state:'visible' });
}

(async () => {
  const browser = await chromium.launch();
  try {
    // 1. Unsupported browser: no Web Speech API and no native speech bridge.
    {
      const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        localStorage.setItem('tings_app_settings_v2', JSON.stringify({ localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
        for(const k of ['tings_coach_install_v2', 'tings_coach_essentials_v2'])localStorage.setItem(k, 'done');
        delete window.SpeechRecognition;
        delete window.webkitSpeechRecognition;
      });
      await openReadyDetail(page);
      assert.equal(await page.locator('#detail-ask-voice').isVisible(), false, 'mic stays hidden when browser has no speech API');
      assert.deepEqual(errors, [], 'no page errors on unsupported browser');
      await page.close();
    }

    // 2. Web Speech API (PWA): live partial/final results, append, send-while-listening, manual edit cancel, errors.
    {
      const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        localStorage.setItem('tings_app_settings_v2', JSON.stringify({ localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
        for(const k of ['tings_coach_install_v2', 'tings_coach_essentials_v2'])localStorage.setItem(k, 'done');
        window.__mockRecognitions = [];
        class MockSpeechRecognition {
          constructor(){
            this.started = false;
            this.stopped = false;
            this.aborted = false;
            window.__mockRecognitions.push(this);
          }
          start(){
            this.started = true;
            if(typeof this.onstart === 'function')this.onstart();
          }
          stop(){
            this.stopped = true;
            if(typeof this.onend === 'function')this.onend();
          }
          abort(){
            this.aborted = true;
            if(typeof this.onend === 'function')this.onend();
          }
          emitResults(items){
            const results = items.map(item => Object.assign([{ transcript:item.text }], { isFinal:Boolean(item.isFinal) }));
            if(typeof this.onresult === 'function')this.onresult({ results });
          }
          emitError(code){
            if(typeof this.onerror === 'function')this.onerror({ error:code });
            if(typeof this.onend === 'function')this.onend();
          }
        }
        window.SpeechRecognition = MockSpeechRecognition;
        window.webkitSpeechRecognition = MockSpeechRecognition;
      });
      await openReadyDetail(page);
      const voiceBtn = page.locator('#detail-ask-voice');
      const input = page.locator('#detail-ask-input');
      const sendBtn = page.locator('#detail-ask-send');

      assert.equal(await voiceBtn.isVisible(), true, 'mic button is visible on the detail assistant text box');
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false');

      // Tap mic from resting state: starts listening, expands composer to full width without forcing keyboard or hiding tabs.
      await voiceBtn.click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'true', 'tapping mic activates listening');
      assert.equal(await input.getAttribute('placeholder'), 'Listening…', 'placeholder signals listening');
      assert.notEqual(await page.evaluate(() => document.activeElement.id), 'detail-ask-input', 'resting mic tap does not force software keyboard');
      const listeningLayout = await page.evaluate(() => ({
        inputWidth: $('detail-ask-input').getBoundingClientRect().width,
        tabsVisible: getComputedStyle(document.querySelector('#detail-sheet .detail-page-nav')).display !== 'none',
        stopLabelVisible: getComputedStyle($('detail-ask-voice').querySelector('.detail-ask-voice-label')).display !== 'none',
      }));
      assert.ok(listeningLayout.inputWidth >= 300, `listening composer gives textarea full width (got ${listeningLayout.inputWidth})`);
      assert.equal(listeningLayout.tabsVisible, true, 'voice listening without keyboard keeps detail tabs visible');
      assert.equal(listeningLayout.stopLabelVisible, true, 'listening button shows Stop label');

      // Stream partial, then final transcript.
      await page.evaluate(() => window.__mockRecognitions.at(-1).emitResults([{ text:'make it 30', isFinal:false }]));
      assert.equal(await input.inputValue(), 'make it 30', 'partial transcript appears live in text box');
      assert.equal(await sendBtn.isDisabled(), false, 'send enables as soon as words arrive');

      await page.evaluate(() => {
        const rec = window.__mockRecognitions.at(-1);
        rec.emitResults([{ text:'make it 30 minutes', isFinal:true }]);
        rec.onend();
      });
      assert.equal(await input.inputValue(), 'make it 30 minutes', 'final transcript stays in text box');
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false', 'mic returns to idle when recognition ends');
      assert.ok(await input.evaluate(el => el.getBoundingClientRect().width) >= 300, 'dictated draft stays full-width for easy review before sending');

      // Tap mic again with existing text -> appends cleanly with a space.
      await voiceBtn.click();
      await page.evaluate(() => {
        const rec = window.__mockRecognitions.at(-1);
        rec.emitResults([{ text:'every weekday', isFinal:true }]);
        rec.onend();
      });
      assert.equal(await input.inputValue(), 'make it 30 minutes every weekday', 'second voice pass appends with a space');

      // Start listening, speak partial, tap Send while still listening -> stops mic and sends text cleanly.
      await input.fill('');
      await voiceBtn.click();
      await page.evaluate(() => window.__mockRecognitions.at(-1).emitResults([{ text:'high priority', isFinal:false }]));
      await sendBtn.click();
      await page.waitForFunction(() => !detailSummary.busy && window.sentVoicePrompts.includes('high priority'));
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false', 'sending stops voice typing');
      // Late result from aborted session must not repopulate the cleared composer.
      await page.evaluate(() => window.__mockRecognitions.at(-1).emitResults([{ text:'late noise', isFinal:true }]));
      assert.equal(await input.inputValue(), '', 'late speech events after send cannot pollute cleared composer');

      // Pressing Escape while listening cancels voice typing without closing the detail sheet.
      await voiceBtn.click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'true');
      await page.keyboard.press('Escape');
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false', 'Escape cancels active voice typing');
      assert.equal(await page.locator('#detail-sheet.open').count(), 1, 'Escape from voice typing keeps detail sheet open');

      // Manual typing while listening cancels voice recognition.
      await voiceBtn.click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'true');
      await input.focus();
      await input.fill('typed instead');
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false', 'manual typing cancels active voice typing');
      assert.equal(await page.evaluate(() => window.__mockRecognitions.at(-1).aborted), true);

      // Typing layout shows "Speak" pill when empty and compacts cleanly when Send is enabled.
      await input.fill('');
      assert.equal(await voiceBtn.locator('span').isVisible(), true, 'empty typing bar highlights Speak label');
      await input.fill('change duration');
      assert.equal(await voiceBtn.locator('span').isVisible(), false, 'mic compacts to icon once Send appears');

      // Tapping a guide chip while listening cancels voice so late speech cannot overwrite the guide.
      await voiceBtn.click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'true');
      await page.waitForSelector('#detail-ask-guides-row button');
      await page.locator('#detail-ask-guides-row button').first().click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false', 'picking a guide cancels active voice typing');

      // Permission denied error shows toast and exits listening state.
      await input.fill('');
      await voiceBtn.click();
      await page.evaluate(() => window.__mockRecognitions.at(-1).emitError('not-allowed'));
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false');
      assert.match(await page.locator('#toast-text').textContent(), /Allow microphone access/i);

      assert.deepEqual(errors, [], 'no page errors on Web Speech API flow');
      await page.close();
    }

    // 3. Native Capacitor bridge (Android & iOS): works without Web Speech API.
    {
      const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        localStorage.setItem('tings_app_settings_v2', JSON.stringify({ localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
        for(const k of ['tings_coach_install_v2', 'tings_coach_essentials_v2'])localStorage.setItem(k, 'done');
        delete window.SpeechRecognition;
        delete window.webkitSpeechRecognition;
        const listeners = { result:[], state:[], error:[] };
        window.__nativeSpeechLog = [];
        window.__nativeSpeechNextStart = { started:true };
        window.__nativeSpeechEmit = (event, payload) => {
          for(const fn of listeners[event] || [])fn(payload);
        };
        window.TingsNative = {
          isNative: true,
          platform: 'ios',
          notifications: {
            permissions: async () => ({ display:'denied' }),
            exactAlarmPermission: async () => ({ exact_alarm:'granted' }),
            pending: async () => ({ notifications:[] }),
            replaceAgenda: async () => {},
            openSettings: async () => {},
          },
          background: {
            status: async () => ({ enabled:false }),
            snapshot: async () => {},
            publish: async () => {},
          },
          alarms: {
            status: async () => ({ available:false }),
            completions: async () => ({ completions:[] }),
            replaceAgenda: async () => {},
          },
          speech: {
            available: async () => { window.__nativeSpeechLog.push('available'); return { available:true, onDevice:true }; },
            start: async opts => { window.__nativeSpeechLog.push(['start', opts]); return window.__nativeSpeechNextStart; },
            stop: async () => { window.__nativeSpeechLog.push('stop'); window.__nativeSpeechEmit('state', { listening:false }); },
            cancel: async () => { window.__nativeSpeechLog.push('cancel'); window.__nativeSpeechEmit('state', { listening:false }); },
            openSettings: async () => { window.__nativeSpeechLog.push('openSettings'); },
            onResult: cb => { listeners.result.push(cb); return { remove(){} }; },
            onState: cb => { listeners.state.push(cb); return { remove(){} }; },
            onError: cb => { listeners.error.push(cb); return { remove(){} }; },
          }
        };
      });
      await openReadyDetail(page);
      const voiceBtn = page.locator('#detail-ask-voice');
      const input = page.locator('#detail-ask-input');

      assert.equal(await voiceBtn.isVisible(), true, 'mic button shows via TingsNative.speech even without Web Speech API');
      await voiceBtn.click();
      await page.waitForFunction(() => $('detail-ask-voice').getAttribute('aria-pressed') === 'true');
      await page.evaluate(() => window.__nativeSpeechEmit('result', { text:'move to evenings', isFinal:false }));
      assert.equal(await input.inputValue(), 'move to evenings', 'native partial transcript streams into composer');

      // Second tap stops native speech and preserves transcript.
      await voiceBtn.click();
      await page.waitForFunction(() => $('detail-ask-voice').getAttribute('aria-pressed') === 'false');
      assert.equal(await input.inputValue(), 'move to evenings', 'stopping native speech preserves spoken text');

      // Permission denied on native shows helpful toast.
      await page.evaluate(() => {
        window.__nativeSpeechNextStart = { started:false, permissionDenied:true, reason:'Allow Speech Recognition in Settings to use voice typing.' };
      });
      await voiceBtn.click();
      assert.equal(await voiceBtn.getAttribute('aria-pressed'), 'false');
      assert.match(await page.locator('#toast-text').textContent(), /Allow Speech Recognition in Settings/i);

      // Closing detail cancels active native listening.
      await page.evaluate(() => { window.__nativeSpeechNextStart = { started:true }; });
      await voiceBtn.click();
      await page.waitForFunction(() => $('detail-ask-voice').getAttribute('aria-pressed') === 'true');
      await page.evaluate(() => closeDetail());
      assert.equal(await page.evaluate(() => window.__nativeSpeechLog.includes('cancel')), true, 'closing detail cancels native speech');

      assert.deepEqual(errors, [], 'no page errors on native speech bridge flow');
      await page.close();
    }

    // 4. Native speech bridge reporting unavailable hides the mic button cleanly.
    {
      const page = await browser.newPage({ viewport:{ width:390, height:844 }, serviceWorkers:'block' });
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.addInitScript(() => {
        localStorage.setItem('tings_app_settings_v2', JSON.stringify({ localAssistant:true, localAssistantProvider:'needle', showWeekOnHome:false }));
        for(const k of ['tings_coach_install_v2', 'tings_coach_essentials_v2'])localStorage.setItem(k, 'done');
        delete window.SpeechRecognition;
        delete window.webkitSpeechRecognition;
        window.TingsNative = {
          isNative: true,
          platform: 'android',
          notifications: {
            permissions: async () => ({ display:'denied' }),
            exactAlarmPermission: async () => ({ exact_alarm:'granted' }),
            pending: async () => ({ notifications:[] }),
            replaceAgenda: async () => {},
            openSettings: async () => {},
          },
          background: { status: async () => ({ enabled:false }), snapshot: async () => {}, publish: async () => {} },
          alarms: { status: async () => ({ available:false }), completions: async () => ({ completions:[] }), replaceAgenda: async () => {} },
          speech: {
            available: async () => ({ available:false, onDevice:false }),
            start: async () => ({ started:false, unavailable:true }),
            stop: async () => {},
            cancel: async () => {},
            openSettings: async () => {},
            onResult: () => ({ remove(){} }),
            onState: () => ({ remove(){} }),
            onError: () => ({ remove(){} }),
          }
        };
      });
      await openReadyDetail(page);
      await page.waitForFunction(() => $('detail-ask-voice').hidden === true);
      assert.equal(await page.locator('#detail-ask-voice').isVisible(), false, 'mic hides when native speech service is unavailable');
      assert.deepEqual(errors, [], 'no page errors when native speech is unavailable');
      await page.close();
    }

    console.log('PASS: detail voice typing across Web Speech API, native bridge, and unsupported fallback.');
  } finally {
    await browser.close();
  }
})();
