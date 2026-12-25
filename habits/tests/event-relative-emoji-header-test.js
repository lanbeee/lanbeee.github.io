// Regression test covering:
// 1. Relative timings + comparisons for events (detail page only; add sheet stays simple;
//    both fast and GLPK planners place dynamically resolved event occurrences).
// 2. Needle 3 semantic emoji suggestions (2-stage rankFields contract, picker hoisting,
//    manual-edit protection, graceful no-op when Needle isn't downloaded).
// 3. Compact top bar (logo-only settings button, location source, multi-element
//    live location symbol + mismatch badge + presence picker live card).
const { chromium } = require('playwright');
const assert = require('node:assert/strict');

const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 390, height: 844 },
      isMobile: true,
      hasTouch: true,
      timezoneId: 'America/New_York'
    });
    const pageErrors = [];
    page.on('pageerror', e => pageErrors.push(String(e)));

    await page.addInitScript(() => {
      localStorage.setItem('tings_coach_essentials_v2', 'done');
      localStorage.setItem('tings_coach_install_v2', 'done');
      const RealDate = Date;
      const fixedNow = new RealDate(2026, 9, 26, 8, 0, 0).getTime(); // Mon Oct 26, 2026 08:00
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [fixedNow])); }
        static now() { return fixedNow; }
      };
    });

    await page.goto(baseUrl, { waitUntil: 'load' });
    await page.waitForSelector('#open-about');

    // ── 1. Relative timings for events ─────────────────────────────────────
    // Add sheet stays simple (plain clock input, no relative mode toggle).
    await page.evaluate(() => { applyAddDefaults(); openSheet('add-sheet'); });
    await page.locator('#type-seg [data-v="event"]').click();
    const addEventUi = await page.evaluate(() => ({
      hasClock: Boolean(document.getElementById('add-appt-time')),
      hasRelativeToggle: Boolean(document.querySelector('#add-appointment-fields .time-mode-toggle'))
    }));
    assert.equal(addEventUi.hasClock, true, 'add event sheet keeps simple clock start time');
    assert.equal(addEventUi.hasRelativeToggle, false, 'add event sheet stays uncluttered without relative controls');
    await page.evaluate(() => closeSheet('add-sheet'));

    // Seed NYC home city, places, and a weekly event.
    await page.evaluate(() => {
      sortSettings = {
        ...loadSortSettings(),
        minimalMode: false,
        homeCityName: 'New York',
        homeCityLat: 40.7128,
        homeCityLng: -74.0060,
        prayerMethod: 'NorthAmerica',
        prayerMadhab: 'shafi',
        prayerIslamicNames: false,
        locations: [
          { id: 'home', name: 'Home', lat: 40.7128, lng: -74.0060, radiusM: 120, placeType: 'home' },
          { id: 'gym', name: 'Gym', lat: 40.7500, lng: -73.9800, radiusM: 120, placeType: 'gym' },
          { id: 'work', name: 'Work', lat: 40.7300, lng: -73.9900, radiusM: 120, placeType: 'office' }
        ],
        blockedTimes: [],
        availabilityMinutes: [1440, 1440, 1440, 1440, 1440, 1440, 1440],
        lastKnownLocationId: 'home',
        pinnedLocationId: null,
        locationOptIn: false
      };
      saveSortSettings(sortSettings);
      save(normalize([
        {
          hid: 'sunset-walk',
          name: 'Evening walk',
          type: 'keepup',
          durationMinutes: 45,
          locationIds: ['home'],
          appointment: {
            repeat: 'weekly',
            startDate: '2026-10-26',
            weekdays: [1, 3, 5],
            startMinute: 1080,
            exceptions: {}
          }
        },
        {
          hid: 'gym-habit',
          name: 'Lift weights',
          type: 'keepup',
          target: 3,
          periodDays: 7,
          durationMinutes: 40,
          locationIds: ['gym']
        }
      ]));
      render();
    });

    // Open event detail, switch Starts at to Relative -> Sunset + 15 min,
    // compare with later of 18:30 (6:30 pm), and save.
    await page.evaluate(() => openDetail(0));
    await page.waitForSelector('#detail-appointment-editor .time-mode-toggle');
    await page.locator('#detail-appointment-editor [data-time-mode="relative"]').click();
    await page.selectOption('#detail-appointment-editor .time-anchor', 'maghrib');
    await page.fill('#detail-appointment-editor .time-offset', '15');
    await page.locator('#detail-appointment-editor .time-advanced summary').click();
    await page.selectOption('#detail-appointment-editor .time-combine', 'later');
    await page.selectOption('#detail-appointment-editor .time-anchor2', 'fixed');
    await page.fill('#detail-appointment-editor .time-fixed2', '18:30');

    const editor = page.locator('#detail-appointment-editor');
    assert.match(await editor.locator('.time-resolved').innerText(), /6:30/,'preview shows the computed start');
    assert.doesNotMatch(await editor.locator('.time-anchor option:checked').textContent(), /6:30/,'the computed start is not labeled as sunset');
    const previewSummary = await page.evaluate(() =>
      document.querySelector('#detail-appointment-editor .time-rule-summary')?.textContent || ''
    );
    assert.match(previewSummary, /later of/i, 'event relative rule summary explains comparison');
    assert.match(previewSummary, /15 min after Sunset/i, 'event relative rule summary includes anchor + offset');

    await page.locator('#detail-save').click();

    const savedEvent = await page.evaluate(async () => {
      const data = load();
      const ev = data[0];
      const oct26 = appointmentOccurrence(ev, '2026-10-26'); // autumn sunset ~6:00pm -> later of ~6:15pm & 6:30pm = 18:30
      const jun22 = appointmentOccurrence({ ...ev, appointment: { ...ev.appointment, startDate: '2026-06-01' } }, '2026-06-22'); // summer sunset ~8:30pm -> ~8:45pm
      const summary = appointmentSummary(ev);
      const fastWeek = buildWeekAgenda(data, sortSettings, 3);
      const glpkWeek = await buildWeekAgendaAsync(data, sortSettings, 3);
      const fastRow = fastWeek.days[0].timeline.find(r => r.hid === 'sunset-walk' || r.h?.hid === 'sunset-walk');
      const glpkRow = glpkWeek.days[0].timeline.find(r => r.hid === 'sunset-walk' || r.h?.hid === 'sunset-walk');
      return {
        appt: ev.appointment,
        summary,
        oct26Min: oct26 ? new Date(oct26.start).getHours() * 60 + new Date(oct26.start).getMinutes() : null,
        jun22Min: jun22 ? new Date(jun22.start).getHours() * 60 + new Date(jun22.start).getMinutes() : null,
        fastStart: fastRow ? fastRow.start : null,
        glpkStart: glpkRow ? glpkRow.start : null,
        oct26Start: oct26 ? oct26.start : null,
        usesPrayer: habitUsesPrayerAnchors(ev)
      };
    });
    assert.equal(savedEvent.appt.startAnchor, 'maghrib', 'relative anchor persisted on appointment');
    assert.equal(savedEvent.appt.startOffsetMin, 15, 'offset persisted');
    assert.equal(savedEvent.appt.startCombine, 'later', 'combine mode persisted');
    assert.equal(savedEvent.appt.startAnchor2, 'fixed', 'secondary fixed clock persisted');
    assert.equal(savedEvent.appt.startFixedMin2, 1110, 'secondary clock 18:30 persisted');
    assert.equal(savedEvent.usesPrayer, true, 'habitUsesPrayerAnchors recognizes relative event');
    assert.match(savedEvent.summary, /later of sunset \+15m/i, 'appointmentSummary shows dynamic rule');
    assert.equal(savedEvent.oct26Min, 1110, 'autumn sunset+15 (~18:15) compared later-of 18:30 resolves to 18:30');
    assert.ok(savedEvent.jun22Min > 1200, `summer sunset+15 resolves after 8pm (got ${savedEvent.jun22Min})`);
    assert.equal(savedEvent.fastStart, savedEvent.oct26Start, 'fast planner places dynamic event at exact resolved timestamp');
    assert.equal(savedEvent.glpkStart, savedEvent.oct26Start, 'GLPK planner places dynamic event at exact resolved timestamp');

    // Per-date exception overrides relative series with sunrise - 20m, then resets cleanly.
    await page.selectOption('#detail-appt-scope', 'date');
    await page.fill('#detail-appt-occurrence', '2026-10-26');
    await page.locator('#detail-appt-occurrence').dispatchEvent('change');
    await page.selectOption('#detail-appointment-editor .time-anchor', 'sunrise');
    await page.fill('#detail-appointment-editor .time-offset', '20');
    await page.locator('#detail-appointment-editor .time-offset-sign-btn').first().click(); // after -> before
    await page.selectOption('#detail-appointment-editor .time-combine', '');
    await page.locator('#detail-save').click();

    const excResult = await page.evaluate(() => {
      const ev = load()[0];
      const patch = ev.appointment.exceptions['2026-10-26'];
      const occ = appointmentOccurrence(ev, '2026-10-26');
      const wedOcc = appointmentOccurrence(ev, '2026-10-28');
      return {
        patch,
        oct26Hour: occ ? new Date(occ.start).getHours() : null,
        wedHour: wedOcc ? new Date(wedOcc.start).getHours() : null
      };
    });
    assert.equal(excResult.patch?.startAnchor, 'sunrise', 'date exception saves relative anchor');
    assert.equal(excResult.patch?.startOffsetMin, -20, 'date exception saves negative offset');
    assert.ok(excResult.oct26Hour >= 6 && excResult.oct26Hour <= 7, `sunrise-20m lands in early morning (got ${excResult.oct26Hour})`);
    assert.equal(excResult.wedHour, 18, 'other dates keep the series rule');

    // Reset date exception restores series rule.
    await page.locator('#detail-appt-reset').click();
    const afterReset = await page.evaluate(() => load()[0].appointment.exceptions['2026-10-26'] || null);
    assert.equal(afterReset, null, 'resetting date exception clears relative override');
    await page.evaluate(() => closeDetail());

    // ── 2. Needle 3 semantic emoji suggestions ─────────────────────────────
    const needleResult = await page.evaluate(async () => {
      // Without Needle downloaded, suggestEmojiWithNeedle safely returns null.
      const noModel = await suggestEmojiWithNeedle('Feed sourdough starter', { skipCache: true });

      // Deterministic rankFields stub matching the Needle 3 contract. Scores model
      // embedding relatedness through a tiny test-side synonym list, with a
      // little id-hash jitter as realistic noise for unrelated candidates.
      const RELATED = {
        sourdough: ['bread', 'baguette'], starter: ['bread', 'dough'], feed: ['pet'],
        monstera: ['plant', 'potted'], houseplant: ['plant', 'potted'], water: ['water', 'drop'],
        violin: ['violin', 'strings'], scales: ['violin', 'scale', 'music'], practice: ['practice', 'rehearsal']
      };
      const calls = [];
      window._needleEmojiRankOverride = async ({ fields, queries }) => {
        calls.push({ count: fields.length, queries, maxText: Math.max(...fields.map(f => String(f.text || '').length)),
          shaped: fields.every(f => typeof f.id === 'string' && typeof f.text === 'string' && f.text.length > 0) });
        const q = String(queries[0] || '').toLowerCase();
        const tokens = q.split(/[^a-z0-9]+/).filter(t => t.length >= 3);
        let h = 0; for (const ch of q) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
        const scored = fields.map((f, i) => {
          const t = String(f.text || '').toLowerCase();
          let hits = 0;
          for (const tok of tokens) if ([tok, ...(RELATED[tok] || [])].some(w => t.includes(w))) hits++;
          return { id: f.id, score: hits ? 0.38 + hits * 0.16 : 0.04 + ((h + i) % 7) / 100 };
        }).sort((a, b) => b.score - a.score).slice(0, 3);
        return { rankings: [scored] };
      };

      const bread = await suggestEmojiWithNeedle('Feed sourdough starter', { skipCache: true });
      const plant = await suggestEmojiWithNeedle('Water monstera houseplant', { skipCache: true });
      const violin = await suggestEmojiWithNeedle('Practice violin scales', { skipCache: true });

      // Verify Add sheet live flow + picker hoisting.
      applyAddDefaults();
      openSheet('add-sheet');
      const msg = document.getElementById('ting-message');
      msg.value = 'Feed sourdough starter';
      applyAutoEmoji();
      await new Promise(r => setTimeout(r, 40));
      const addEmoji = document.getElementById('ting-emoji').value;
      openEmojiPicker('ting-emoji');
      const firstPickerChips = [...document.querySelectorAll('#ting-generic-emoji .generic-emoji-chip')]
        .slice(0, 3).map(el => el.textContent);

      // Verify manual edit is never overwritten by a later Needle response.
      document.getElementById('ting-emoji').value = '🌟';
      document.getElementById('ting-emoji').dispatchEvent(new Event('input', { bubbles: true }));
      msg.value = 'Practice violin scales';
      applyAutoEmoji();
      await new Promise(r => setTimeout(r, 40));
      const manualKept = document.getElementById('ting-emoji').value;

      delete window._needleEmojiRankOverride;
      closeSheet('add-sheet');
      return { noModel, calls, bread, plant, violin, addEmoji, firstPickerChips, manualKept };
    });

    assert.equal(needleResult.noModel, null, 'suggestEmojiWithNeedle cleanly returns null when Needle 3 is not downloaded');
    assert.ok(needleResult.calls.length >= 2, 'semantic pass uses coarse-to-fine rankFields calls');
    assert.ok(needleResult.calls.every(c => c.count <= 80 && c.queries.length <= 13), 'all Needle rankFields calls stay within the 80-field / 13-query native+WASM bound');
    assert.ok(needleResult.calls.every(c => c.shaped && c.maxText <= 900), 'every field is a {id, text} pair with bounded text for the native bridge');
    assert.ok(['🍞', '🥖'].includes(needleResult.bread?.emoji), `Needle 3 maps sourdough starter to bread emoji instead of pet/generic (got ${needleResult.bread?.emoji})`);
    assert.ok(['🪴', '🌱'].includes(needleResult.plant?.emoji), `Needle 3 maps monstera houseplant to plant emoji (got ${needleResult.plant?.emoji})`);
    assert.equal(needleResult.violin?.emoji, '🎻', 'Needle 3 maps violin practice to violin');
    assert.ok(['🍞', '🥖'].includes(needleResult.addEmoji), `Add sheet updates emoji tile with Needle 3 pick (got ${needleResult.addEmoji})`);
    assert.ok(['🍞', '🥖'].includes(needleResult.firstPickerChips[0]), `Emoji picker hoists Needle 3 top pick first (got ${needleResult.firstPickerChips[0]})`);
    assert.equal(needleResult.manualKept, '🌟', 'Manual emoji selection is never overwritten by async Needle pass');

    // ── 3. Compact top bar + location source + multi-element location symbol ───
    await page.evaluate(() => { renderHomeTagFilter(load()); });
    const headerPhone = await page.evaluate(() => {
      const aboutBtn = document.getElementById('open-about');
      const aboutImg = aboutBtn?.querySelector('img');
      const presence = document.querySelector('#home-tag-filter [data-home-presence]');
      const filterBtn = document.querySelector('#home-tag-filter [data-open-home-filters]');
      return {
        aboutText: (aboutBtn?.textContent || '').trim(),
        imgWidth: aboutImg ? getComputedStyle(aboutImg).width : null,
        filterText: (filterBtn?.textContent || '').trim(),
        filterIcon: Boolean(filterBtn?.querySelector('.filter-glyph')),
        filterWidth: filterBtn ? Math.round(filterBtn.getBoundingClientRect().width) : 0,
        eyebrow: presence?.querySelector('small')?.textContent?.trim(),
        place: presence?.querySelector('b')?.textContent?.trim(),
        gpsState: presence?.dataset.gpsState,
        glyphClass: presence?.querySelector('.presence-glyph')?.className || '',
        hasSignal: Boolean(presence?.querySelector('.presence-signal')),
        hasPinBadge: Boolean(presence?.querySelector('.presence-pin-badge')),
        hasChevron: Boolean(presence?.querySelector('.presence-chevron')),
        presenceGap: presence && aboutBtn ? Math.round(presence.getBoundingClientRect().left - aboutBtn.getBoundingClientRect().right) : 0,
        presenceBg: presence ? getComputedStyle(presence).backgroundColor : '',
        iconBg: presence?.querySelector('.presence-icon') ? getComputedStyle(presence.querySelector('.presence-icon')).backgroundColor : ''
      };
    });
    assert.equal(headerPhone.aboutText, '', 'phone topbar removes the "Tings" wordmark text');
    assert.equal(headerPhone.imgWidth, '44px', 'phone logo button matches 44px neighboring button size');
    assert.equal(headerPhone.filterText, '', 'phone filter button is icon-only without the word "Filters"');
    assert.equal(headerPhone.filterIcon, true, 'phone filter button uses the spreadsheet/dashboard funnel icon');
    assert.equal(headerPhone.filterWidth, 44, 'phone filter button stays a compact 44px square when inactive');
    assert.equal(headerPhone.hasChevron, false, 'phone location button omits the down arrow');
    assert.ok(headerPhone.presenceGap >= 24, `phone location button hugs its label and leaves breathing space (gap=${headerPhone.presenceGap}px)`);
    assert.equal(headerPhone.iconBg, 'rgba(0, 0, 0, 0)', 'place glyph sits directly on the button');
    assert.equal(headerPhone.eyebrow, 'Last known', 'saved fallback is distinct from a live fix');
    assert.equal(headerPhone.place, 'Home', 'presence place label stays clear');
    assert.equal(headerPhone.gpsState, 'off', 'live GPS off state is reflected on the location symbol');
    assert.match(headerPhone.glyphClass, /ti-home/, 'Home place renders home glyph inside location symbol');
    assert.equal(headerPhone.hasSignal, true, 'live GPS beacon element is rendered');
    assert.equal(headerPhone.hasPinBadge, false, 'unpinned place has no pin badge');

    // Tapping logo still opens Settings.
    await page.locator('#open-about').click();
    await page.waitForSelector('#settings-sheet.open');
    await page.evaluate(() => closeSettingsSheet());

    // Live GPS active at Gym -> live state + barbell glyph.
    const liveGym = await page.evaluate(() => {
      sortSettings.locationOptIn = true;
      applyGeoPosition({ coords: { latitude: 40.7500, longitude: -73.9800, accuracy: 18 }, timestamp: Date.now() }, { updateAnchor: true });
      renderHomeTagFilter(load());
      const presence = document.querySelector('#home-tag-filter [data-home-presence]');
      return {
        gpsState: presence?.dataset.gpsState,
        eyebrow: presence?.querySelector('small')?.textContent?.trim(),
        place: presence?.querySelector('b')?.textContent?.trim(),
        glyphClass: presence?.querySelector('.presence-glyph')?.className || '',
        hasLiveClass: presence?.classList.contains('gps-live')
      };
    });
    assert.equal(liveGym.gpsState, 'live', 'live GPS on + fix sets gpsState=live');
    assert.equal(liveGym.eyebrow,'Live','a GPS match is labelled live');
    assert.equal(liveGym.hasLiveClass, true, 'live GPS applies gps-live visual class');
    assert.equal(liveGym.place, 'Gym', 'live GPS updates to at Gym');
    assert.match(liveGym.glyphClass, /ti-barbell/, 'Gym place renders barbell glyph');

    // Pinned at Work while live GPS sees Gym -> shows Work briefcase + Pinned + mismatch badge + live card in picker!
    await page.setViewportSize({width:320,height:700});
    assert.ok(await page.locator('#home-tag-filter .presence-copy').isVisible(),'small phones keep the place name');
    const pinnedMismatch = await page.evaluate(async () => {
      setManualLocationId('work');
      renderHomeTagFilter(load());
      const button = document.querySelector('#home-tag-filter [data-home-presence]');
      const pin = button.querySelector('.presence-pin-badge').getBoundingClientRect();
      const name = button.querySelector('b').getBoundingClientRect();
      if(pin.width < 1 || pin.left < name.right || pin.top >= name.bottom)throw Error('Pin should follow the name on one line');
      openPresencePicker();
      await new Promise(resolve=>afterSheetEntry('presence-picker-sheet',resolve));
      const presence = document.querySelector('#home-tag-filter [data-home-presence]');
      const liveCard = document.querySelector('#presence-picker-chips .presence-live-card');
      return {
        eyebrow: presence?.querySelector('small')?.textContent?.trim(),
        place: presence?.querySelector('b')?.textContent?.trim(),
        glyphClass: presence?.querySelector('.presence-glyph')?.className || '',
        hasPinBadge: Boolean(presence?.querySelector('.presence-copy small .presence-pin-badge')),
        isMismatch: Boolean(presence?.querySelector('.presence-pin-badge.is-mismatch')),
        gpsState: presence?.dataset.gpsState,
        liveCardText: liveCard?.querySelector('.presence-live-text')?.textContent?.trim() || '',
        liveToggleMode: liveCard?.querySelector('[data-presence-live-toggle]')?.dataset.presenceLiveToggle || ''
      };
    });
    assert.equal(pinnedMismatch.eyebrow, 'Pinned', 'pinned state uses crisp "Pinned" eyebrow');
    assert.equal(pinnedMismatch.place, 'Work', 'pinned place displays Work');
    assert.match(pinnedMismatch.glyphClass, /ti-briefcase/, 'Work place renders briefcase glyph');
    assert.equal(pinnedMismatch.hasPinBadge, true, 'manual pin sits beside the source label');
    assert.equal(pinnedMismatch.isMismatch, true, 'mismatch badge flags when pinned place differs from live GPS');
    assert.equal(pinnedMismatch.gpsState, 'live', 'live GPS beacon stays visible even while manually pinned');
    assert.match(pinnedMismatch.liveCardText, /GPS sees Gym/i, 'presence picker live card reports live GPS mismatch');
    assert.equal(pinnedMismatch.liveToggleMode, 'off', 'presence picker offers one-tap live location toggle');

    assert.equal(await page.locator('[data-presence-pick]').first().getAttribute('data-presence-pick'),'gym','show the nearest place first even with a manual pin');
    assert.equal(await page.locator('#presence-search').isVisible(),false,'short lists need no search bar');
    const liveBounds = await page.locator('.presence-live-card').boundingBox();
    const placeBounds = await page.locator('[data-presence-pick]').first().boundingBox();
    assert.ok(Math.abs(liveBounds.width-placeBounds.width)<2,'live status aligns with the full-width place list');

    // Wide desktop layout: app-bar also drops "Tings" text and syncs the multi-element place symbol.
    await page.evaluate(() => closeSheet('presence-picker-sheet'));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.waitForFunction(() => document.body.dataset.paneCount === '3' || document.body.dataset.paneCount === '2');
    const desktopBar = await page.evaluate(() => {
      syncAppBarChrome();
      const logo = document.getElementById('bar-open-about');
      const logoImg = logo?.querySelector('img');
      const place = document.getElementById('app-bar-place');
      const filters = document.getElementById('app-bar-filters');
      return {
        logoText: (logo?.textContent || '').trim(),
        logoImgWidth: logoImg ? getComputedStyle(logoImg).width : null,
        filterText: (filters?.innerText || '').trim(),
        filterIcon: Boolean(filters?.querySelector('.filter-glyph')),
        eyebrow: document.getElementById('app-bar-place-eyebrow')?.textContent?.trim(),
        name: document.getElementById('app-bar-place-name')?.textContent?.trim(),
        glyphClass: place?.querySelector('.presence-glyph')?.className || '',
        hasPinBadge: Boolean(place?.querySelector('.presence-pin-badge.is-mismatch')),
        hasChevron: Boolean(place?.querySelector('.presence-chevron')),
        gpsState: place?.dataset.gpsState
      };
    });
    assert.equal(desktopBar.logoText, '', 'desktop app-bar also removes "Tings" wordmark text');
    assert.equal(desktopBar.logoImgWidth, '44px', 'desktop logo matches 44px neighboring button size');
    assert.equal(desktopBar.filterText, '', 'desktop filter button omits the "Filters" word');
    assert.equal(desktopBar.filterIcon, true, 'desktop filter button uses the funnel icon');
    assert.equal(desktopBar.hasChevron, false, 'desktop location button omits the down arrow');
    assert.equal(desktopBar.eyebrow, 'Pinned', 'desktop app-bar syncs short eyebrow');
    assert.equal(desktopBar.name, 'Work', 'desktop app-bar syncs place label');
    assert.match(desktopBar.glyphClass, /ti-briefcase/, 'desktop app-bar syncs place glyph');
    assert.equal(desktopBar.hasPinBadge, true, 'desktop app-bar syncs pin + mismatch badge');
    assert.equal(desktopBar.gpsState, 'live', 'desktop app-bar syncs live GPS state');

    await page.setViewportSize({width:320,height:568});
    await page.waitForFunction(()=>document.body.dataset.paneCount === '1');
    await page.evaluate(()=>{
      disableLocationAccess();
      const extras = Array.from({length:5},(_,i)=>({
        id:'extra-'+i,name:'Library '+i,lat:40+i/100,lng:-74,address:i+' Oak Avenue'
      }));
      updateSortSetting({locations:[...sortSettings.locations,...extras]},{renderNow:false});
      openPresencePicker();
    });
    const query = page.locator('#presence-query');
    await query.fill('missing');
    assert.ok(await page.locator('#presence-empty').isVisible());
    await query.fill('2 OAK');
    await page.evaluate(()=>renderPresencePickerBody());
    assert.ok(await query.evaluate(el=>document.activeElement===el),'refresh preserves search focus');
    const matches = page.locator('[data-presence-pick]:visible');
    assert.equal(await matches.count(),1,'address search survives a refresh');
    await matches.click();
    assert.equal(await page.locator('#presence-summary strong').textContent(),'Library 2');
    assert.equal(await query.inputValue(),'','selecting a place clears the search');
    await page.locator('[data-presence-unpin]').click();
    assert.deepEqual(await page.evaluate(()=>[sortSettings.pinnedLocationId,sortSettings.locationOptIn]),[null,false],'unpinning does not enable GPS');
    assert.ok(await page.locator('.presence-picker-sheet').evaluate(el=>el.scrollWidth<=el.clientWidth),'place list fits at 320px');
    assert.deepEqual(pageErrors, [], 'no uncaught page errors');
    console.log('PASS event-relative-emoji-header-test');
  } finally {
    await browser.close();
  }
})().catch(err => {
  console.error(err);
  process.exit(1);
});
