// End-to-end regression test for automatic live + background location updates:
//   - Moving from a saved place to an unsaved place via watchPosition or quiet
//     reopen updates Home's Current Place chip, travel from "here", and replans.
//   - Moving to another saved place updates lastKnownLocationId and Home UI.
//   - While-open 60s tick does not swallow dirty location changes.
//   - Reconnecting (online event) refreshes location when opted in.
//   - nativeBackgroundSnapshotKey tracks locationOptIn toggles.
//   - Android native fused location bridge is preferred and updates presence.
//   - iOS native does not block foreground geolocation via Android requestLocation.
//   - Native background location row stays absent in PWA.
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/location-auto-update-test.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));

  const clockDate = new Date();
  clockDate.setHours(10, 0, 0, 0);
  const clockTs = clockDate.getTime();

  await page.addInitScript(clock => {
    const places = [
      { id: 'home', name: 'Home', lat: 40.7128, lng: -74.0060, radiusM: 100 },
      { id: 'gym', name: 'Gym', lat: 40.7500, lng: -73.9800, radiusM: 100 }
    ];
    localStorage.setItem('tings_v2', JSON.stringify([
      {
        hid: 'gym-task', name: 'Gym workout', type: 'keepup', target: 1, durationMinutes: 30,
        logs: [], locationIds: ['gym'], anywhereAllowed: false, priority: 1
      },
      {
        hid: 'home-task', name: 'Water plants', type: 'keepup', target: 1, durationMinutes: 15,
        logs: [], locationIds: ['home'], anywhereAllowed: false, priority: 2
      }
    ]));
    localStorage.setItem('tings_app_settings_v2', JSON.stringify({
      preset: 'todayFirst',
      locations: places,
      lastKnownLocationId: 'home',
      pinnedLocationId: null,
      locationOptIn: true,
      defaultTravelMode: 'driving',
      agendaOptimizer: false,
      showWeekOnHome: true,
      minimalMode: false,
      blockedTimes: [],
      availabilityMinutes: [720, 720, 720, 720, 720, 720, 720]
    }));

    const RealDate = window.Date;
    function FrozenDate(...args) { return args.length ? new RealDate(...args) : new RealDate(clock); }
    FrozenDate.now = () => clock;
    FrozenDate.parse = RealDate.parse;
    FrozenDate.UTC = RealDate.UTC;
    Object.setPrototypeOf(FrozenDate, RealDate);
    FrozenDate.prototype = RealDate.prototype;
    window.Date = FrozenDate;

    // Controllable geolocation mock.
    window.__geo = {
      current: { lat: 40.7128, lng: -74.0060, accuracy: 20 },
      getCalls: 0,
      watchCallbacks: new Map(),
      nextWatchId: 1,
      failNextGet: null,
      deferNextGet: false,
      deferredGet: null,
      emit(lat, lng, accuracy = 20, timestamp = Date.now()) {
        this.current = { lat, lng, accuracy };
        const pos = { coords: { latitude: lat, longitude: lng, accuracy }, timestamp };
        for (const cb of [...this.watchCallbacks.values()]) cb.ok(pos);
      }
    };
    const mockGeo = {
      getCurrentPosition(ok, err, opts) {
        window.__geo.getCalls += 1;
        if (window.__geo.deferNextGet) {
          window.__geo.deferNextGet = false;
          window.__geo.deferredGet = { ok, err, opts };
          return;
        }
        if (window.__geo.failNextGet) {
          const code = window.__geo.failNextGet;
          window.__geo.failNextGet = null;
          setTimeout(() => err && err({ code }), 0);
          return;
        }
        const cur = window.__geo.current;
        setTimeout(() => ok({ coords: { latitude: cur.lat, longitude: cur.lng, accuracy: cur.accuracy }, timestamp: Date.now() }), 0);
      },
      watchPosition(ok, err) {
        const id = window.__geo.nextWatchId++;
        window.__geo.watchCallbacks.set(id, { ok, err });
        return id;
      },
      clearWatch(id) {
        window.__geo.watchCallbacks.delete(id);
      }
    };
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: mockGeo });

    // Mock OSRM so travel edges resolve deterministically.
    const realFetch = window.fetch.bind(window);
    window.fetch = function(input, init) {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('router.project-osrm.org')) {
        return Promise.resolve(new Response(JSON.stringify({
          routes: [{ duration: 600, distance: 3500 }]
        }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
      }
      return realFetch(input, init);
    };
  }, clockTs);

  await page.goto(baseUrl, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(
    typeof _homeRenderedWeek !== 'undefined' && _homeRenderedWeek?.days && document.querySelector('#home-tag-filter [data-home-presence]')
  ), null, { timeout: 15000 });

  // 1. Starts at Home and PWA hides native background location row.
  const initialPresence = await page.locator('#home-tag-filter [data-home-presence] b').textContent();
  assert.equal(initialPresence, 'at Home', 'starts showing at Home');
  assert.equal(await page.locator('#native-location-background-row').count(), 0, 'PWA hides native background location row');

  // 2. Move to an UNSAVED location ~2.5km away via watchPosition (not inside any geofence).
  await page.evaluate(() => {
    window.__geo.emit(40.7300, -73.9950, 25);
  });
  await page.waitForFunction(() => {
    const txt = document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || '';
    return txt.startsWith('near ');
  }, null, { timeout: 10000 });
  const awayPresence = await page.locator('#home-tag-filter [data-home-presence] b').textContent();
  assert.match(awayPresence, /^near (Home|Gym)$/, 'moving to an unsaved location updates Current Place chip automatically');

  // Wait for replan to settle and verify "from current location" travel card appears.
  await page.waitForFunction(() => document.querySelectorAll('#list .travel-card.is-from-current').length >= 1, null, { timeout: 10000 });
  const fromCurrentCount = await page.locator('#list .travel-card.is-from-current').count();
  assert(fromCurrentCount >= 1, 'moving to an unsaved location renders a from-here travel card');

  // 3. Move into Gym via quiet reopen (resumeLocationWatchIfOptedIn({fresh: true})).
  await page.evaluate(() => {
    window.__geo.current = { lat: 40.7500, lng: -73.9800, accuracy: 15 };
    resumeLocationWatchIfOptedIn({ fresh: true });
  });
  await page.waitForFunction(() => (document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || '') === 'at Gym', null, { timeout: 10000 });
  const atGymState = await page.evaluate(() => ({
    lastKnown: loadSortSettings().lastKnownLocationId,
    chip: document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent
  }));
  assert.equal(atGymState.lastKnown, 'gym', 'quiet reopen updates lastKnownLocationId when arriving at Gym');
  assert.equal(atGymState.chip, 'at Gym', 'Current Place chip updates to at Gym');

  // 4. Online event (e.g. connecting to Wi-Fi at a new location) triggers fresh location check.
  const callsBeforeOnline = await page.evaluate(() => window.__geo.getCalls);
  await page.evaluate(() => {
    window.__geo.current = { lat: 40.7128, lng: -74.0060, accuracy: 18 };
    window.dispatchEvent(new Event('online'));
  });
  await page.waitForFunction(prev => window.__geo.getCalls > prev, callsBeforeOnline, { timeout: 5000 });
  await page.waitForFunction(() => (document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || '') === 'at Home', null, { timeout: 10000 });

  // 5. While-open 60s tick does not swallow dirty planner state (e.g., coord changed without render yet).
  await page.waitForFunction(() => (
    _homeAgendaUpdateStarted == null
    && !_optimizerHomeRequestKey
    && !homeAgendaInteractionActive()
    && _optimizerHomeReadyDirtyKey === homePlannerDirtyKey(load())
  ), null, { timeout: 10000 });
  const tickReturnsFalse = await page.evaluate(() => {
    currentCoord = { lat: 40.7350, lng: -73.9900, accuracy: 20, at: Date.now() };
    return tickHomeAgendaWhileOpen();
  });
  assert.equal(tickReturnsFalse, false, 'tickHomeAgendaWhileOpen yields to renderHomeIfChanged when location dirty key changed');

  // 6. Timeout on initial getCurrentPosition still starts watchPosition when opted in.
  const watchRestarted = await page.evaluate(async () => {
    stopLocationWatch();
    window.__geo.failNextGet = 3; // TIMEOUT
    const status = await requestLocationAccess({ quiet: true });
    return { status, hasWatch: geoWatchId != null };
  });
  assert.equal(watchRestarted.status, 'timeout');
  assert.equal(watchRestarted.hasWatch, true, 'timeout on quiet refresh still arms watchPosition');

  // 7. nativeBackgroundSnapshotKey reflects locationOptIn changes.
  const snapshotKeysDiffer = await page.evaluate(() => {
    updateSortSetting({ locationOptIn: false }, { renderNow: false, sync: false });
    const offKey = nativeBackgroundSnapshotKey();
    updateSortSetting({ locationOptIn: true }, { renderNow: false, sync: false });
    const onKey = nativeBackgroundSnapshotKey();
    return offKey !== onKey;
  });
  assert.equal(snapshotKeysDiffer, true, 'nativeBackgroundSnapshotKey changes when locationOptIn toggles');

  // 8. Android native fused location bridge is preferred over navigator.geolocation and renders background row.
  const nativeFused = await page.evaluate(async () => {
    let fusedCalls = 0;
    window.TingsNative = {
      isNative: true,
      platform: 'android',
      background: {
        snapshot: async () => {},
        requestLocation: async () => ({ fine: true, background: false }),
        status: async () => ({ enabled: false, fine: true, background: false }),
        currentLocation: async () => {
          fusedCalls += 1;
          return { lat: 40.7500, lng: -73.9800, accuracy: 12, at: Date.now() };
        }
      }
    };
    renderLocationAccessControl({ fine: true, background: false });
    const bgRowExists = Boolean(document.getElementById('native-location-background-row'));
    const status = await requestLocationAccess({ quiet: true });
    return {
      fusedCalls,
      status,
      bgRowExists,
      lastKnown: loadSortSettings().lastKnownLocationId,
      coord: currentCoord
    };
  });
  assert.equal(nativeFused.bgRowExists, true, 'Android native mounts background location row in Settings -> Locations');
  assert.equal(nativeFused.fusedCalls, 1, 'Android native uses FusedLocationProvider bridge');
  assert.equal(nativeFused.status, 'granted');
  assert.equal(nativeFused.lastKnown, 'gym', 'Android native fused fix updates lastKnownLocationId');

  // 9. iOS native does NOT call Android-only background.requestLocation (which rejects on iOS).
  const iosOk = await page.evaluate(async () => {
    let androidPromptCalled = false;
    window.TingsNative = {
      isNative: true,
      platform: 'ios',
      background: {
        requestLocation: async () => {
          androidPromptCalled = true;
          throw new Error('Background location is not available in this iOS build yet.');
        }
      }
    };
    renderLocationAccessControl();
    const bgRowRemoved = !document.getElementById('native-location-background-row');
    window.__geo.current = { lat: 40.7128, lng: -74.0060, accuracy: 15 };
    const status = await enableLocationFromUserGesture();
    return { androidPromptCalled, bgRowRemoved, status };
  });
  assert.equal(iosOk.androidPromptCalled, false, 'iOS skips Android background.requestLocation stub');
  assert.equal(iosOk.bgRowRemoved, true, 'iOS hides Android-only background location row');
  assert.equal(iosOk.status, 'granted', 'iOS foreground geolocation succeeds');

  // 10. Manual pin shows clear pinned indicator and hint in presence picker.
  await page.evaluate(() => {
    delete window.TingsNative;
    setManualLocationId('home');
    renderHomeTagFilter(load());
    renderPresencePickerBody();
  });
  const pinnedUi = await page.evaluate(() => ({
    small: document.querySelector('#home-tag-filter [data-home-presence] small')?.textContent,
    pickerHint: document.querySelector('#presence-picker-chips .field-hint')?.textContent || ''
  }));
  assert.equal(pinnedUi.small, 'Pinned Place', 'Home chip indicates when place is pinned manually');
  assert.match(pinnedUi.pickerHint, /Pinned manually/i, 'Presence picker explains how to resume auto-location');

  // 11. Older cached fix cannot move user backwards from a newer observation.
  const staleOrdering = await page.evaluate(async () => {
    clearPinnedLocation();
    const nowTs = Date.now();
    // Deliver fresh Gym fix at nowTs.
    applyGeoPosition({
      coords: { latitude: 40.7500, longitude: -73.9800, accuracy: 15 },
      timestamp: nowTs
    }, { updateAnchor: true });
    // Now deliver an older cached Home fix (60s earlier) via both watchPosition and native status.
    const olderResult = applyGeoPosition({
      coords: { latitude: 40.7128, longitude: -74.0060, accuracy: 15 },
      timestamp: nowTs - 60000
    }, { updateAnchor: true });
    window.TingsNative = {
      isNative: true,
      platform: 'android',
      background: {
        snapshot: async () => {},
        requestLocation: async () => ({ fine: true, background: true }),
        status: async () => ({
          enabled: false,
          fine: true,
          background: true,
          plannedAt: 0,
          lastLocationId: 'home',
          location: { lat: 40.7128, lng: -74.0060, accuracy: 15, at: nowTs - 60000 }
        })
      }
    };
    await refreshNativeBackgroundStatus(true);
    return {
      olderResult,
      lastKnown: loadSortSettings().lastKnownLocationId,
      coord: currentCoord,
      chip: document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent
    };
  });
  assert.equal(staleOrdering.olderResult, null, 'older fix is rejected by applyGeoPosition');
  assert.equal(staleOrdering.lastKnown, 'gym', 'saved place stays at Gym after older Home fix');
  assert.equal(staleOrdering.chip, 'at Gym', 'Home chip stays at Gym after older Home fix');
  assert(Math.abs(staleOrdering.coord.lat - 40.7500) < 1e-4, 'currentCoord stays at Gym coordinates');

  // 12. Turning live location off invalidates in-flight foreground requests, stale watch callbacks, and native status fixes.
  const disableRace = await page.evaluate(async () => {
    delete window.TingsNative;
    const nowTs = Date.now();
    // Start a deferred foreground request and grab an active watch callback before disabling.
    window.__geo.deferNextGet = true;
    const pendingReq = requestLocationAccess({ quiet: false });
    const savedWatchCallbacks = [...window.__geo.watchCallbacks.values()];

    // User turns live location off while request is in flight.
    disableLocationAccess();

    // Now resolve the in-flight foreground request with a fresh Home fix.
    if (window.__geo.deferredGet) {
      window.__geo.deferredGet.ok({
        coords: { latitude: 40.7128, longitude: -74.0060, accuracy: 12 },
        timestamp: nowTs + 5000
      });
      window.__geo.deferredGet = null;
    }
    const reqStatus = await pendingReq;

    // Fire a late watch callback captured before disable.
    for (const cb of savedWatchCallbacks) {
      cb.ok({
        coords: { latitude: 40.7500, longitude: -73.9800, accuracy: 12 },
        timestamp: nowTs + 6000
      });
    }

    // Deliver a native status response containing a recent fix and lastLocationId while opted out.
    window.TingsNative = {
      isNative: true,
      platform: 'android',
      background: {
        snapshot: async () => {},
        requestLocation: async () => ({ fine: true, background: true }),
        status: async () => ({
          enabled: false,
          fine: true,
          background: true,
          plannedAt: 0,
          lastLocationId: 'home',
          location: { lat: 40.7128, lng: -74.0060, accuracy: 12, at: nowTs + 7000 }
        })
      }
    };
    await refreshNativeBackgroundStatus(true);
    renderLocationAccessControl();
    return {
      reqStatus,
      optIn: loadSortSettings().locationOptIn,
      lastKnown: loadSortSettings().lastKnownLocationId,
      coord: currentCoord,
      watchId: geoWatchId,
      statusText: document.getElementById('location-access-status')?.textContent || ''
    };
  });
  assert.equal(disableRace.reqStatus, 'cancelled', 'in-flight foreground request resolves as cancelled after disable');
  assert.equal(disableRace.optIn, false, 'locationOptIn stays false after in-flight request + native status resolve');
  assert.equal(disableRace.coord, null, 'currentCoord stays null when live location is off');
  assert.equal(disableRace.watchId, null, 'watch stays stopped when live location is off');
  assert.equal(disableRace.lastKnown, 'gym', 'native status does not overwrite lastKnownLocationId while opted out');
  assert.equal(disableRace.statusText, 'off · tap to turn on', 'Settings stays showing off after disable');

  // 13. First enable from locationOptIn: false persists opt-in after Android permission, shows "finding you…" on timeout, and arms watch.
  const firstEnableTimeout = await page.evaluate(async () => {
    setAutoLocationId('home');
    disableLocationAccess();
    window.TingsNative = {
      isNative: true,
      platform: 'android',
      background: {
        snapshot: async () => {},
        requestLocation: async () => ({ fine: true, background: false }),
        status: async () => ({ enabled: false, fine: true, background: false, plannedAt: 0, location: null }),
        // Simulate indoor fused timeout (empty result) followed by WebView timeout.
        currentLocation: async () => ({})
      }
    };
    window.__geo.failNextGet = 3; // TIMEOUT
    const status = await confirmLocationPermissionAllow();
    const afterTimeout = {
      status,
      optIn: loadSortSettings().locationOptIn,
      hasWatch: geoWatchId != null,
      statusText: document.getElementById('location-access-status')?.textContent || ''
    };
    // Deliver a watch fix at Gym without any second user tap.
    window.__geo.emit(40.7500, -73.9800, 18, Date.now() + 10000);
    return {
      afterTimeout,
      afterWatch: {
        lastKnown: loadSortSettings().lastKnownLocationId,
        chip: document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || '',
        statusText: document.getElementById('location-access-status')?.textContent || ''
      }
    };
  });
  assert.equal(firstEnableTimeout.afterTimeout.status, 'timeout', 'first indoor read reports timeout');
  assert.equal(firstEnableTimeout.afterTimeout.optIn, true, 'Android permission grant persists locationOptIn even on first-read timeout');
  assert.equal(firstEnableTimeout.afterTimeout.hasWatch, true, 'first-read timeout arms watchPosition automatically');
  assert.equal(firstEnableTimeout.afterTimeout.statusText, 'on · finding you…', 'Settings shows finding you… while waiting for watch fix');
  assert.equal(firstEnableTimeout.afterWatch.lastKnown, 'gym', 'watch fix updates lastKnownLocationId without a second tap');
  assert.equal(firstEnableTimeout.afterWatch.chip, 'at Gym', 'Home chip updates to at Gym without a second tap');
  assert.equal(firstEnableTimeout.afterWatch.statusText, 'on · using your location', 'Settings switches to using your location once watch fix arrives');

  // 14. Stale (>30 min) native status fix with newer plannedAt must not overwrite a fresh foreground saved place.
  const stalePlannedStatus = await page.evaluate(async () => {
    const nowTs = Date.now() + 20000;
    applyGeoPosition({
      coords: { latitude: 40.7500, longitude: -73.9800, accuracy: 15 },
      timestamp: nowTs
    }, { updateAnchor: true });
    localStorage.setItem('tings_native_reminders_updated', String(nowTs));
    window.TingsNative = {
      isNative: true,
      platform: 'android',
      background: {
        snapshot: async () => {},
        requestLocation: async () => ({ fine: true, background: true }),
        status: async () => ({
          enabled: true,
          fine: true,
          background: true,
          plannedAt: nowTs + 5000,
          lastLocationId: 'home',
          location: { lat: 40.7128, lng: -74.0060, accuracy: 15, at: nowTs - 31 * 60000 }
        })
      }
    };
    await refreshNativeBackgroundStatus(true);
    return {
      lastKnown: loadSortSettings().lastKnownLocationId,
      coord: currentCoord,
      chip: document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || '',
      plannedSeen: nativeBackgroundLastPlan
    };
  });
  assert.equal(stalePlannedStatus.lastKnown, 'gym', 'stale 31m native status with newer plannedAt keeps lastKnownLocationId at Gym');
  assert(Math.abs(stalePlannedStatus.coord.lat - 40.7500) < 1e-4, 'coordinates stay at Gym after stale native status');
  assert.equal(stalePlannedStatus.chip, 'at Gym', 'Home chip stays at Gym after stale native status');
  assert(stalePlannedStatus.plannedSeen > 0, 'newer plannedAt still records background plan refresh');

  // 15. Delayed callback from an earlier watch session must not stop a newly enabled watch.
  const reenableWatch = await page.evaluate(async () => {
    delete window.TingsNative;
    const nowTs = Date.now() + 30000;
    // Start session 1 at Gym and capture its watch callbacks.
    window.__geo.current = { lat: 40.7500, lng: -73.9800, accuracy: 15 };
    await requestLocationAccess({ quiet: false });
    const firstWatchId = geoWatchId;
    const firstWatchCb = window.__geo.watchCallbacks.get(firstWatchId);

    // Turn location off, then re-enable (session 2).
    disableLocationAccess();
    window.__geo.current = { lat: 40.7500, lng: -73.9800, accuracy: 15 };
    await requestLocationAccess({ quiet: false });
    const secondWatchId = geoWatchId;

    // Deliver a delayed callback (both success and error) from session 1's watch.
    firstWatchCb.ok({
      coords: { latitude: 40.7128, longitude: -74.0060, accuracy: 15 },
      timestamp: nowTs + 1000
    });
    firstWatchCb.err({ code: 3 });

    const watchAfterStaleCb = geoWatchId;
    const activeWatchCount = window.__geo.watchCallbacks.size;

    // Now move to Home via session 2's active watch — it must still be running and process the move.
    window.__geo.emit(40.7128, -74.0060, 15, nowTs + 2000);
    return {
      firstWatchId,
      secondWatchId,
      watchAfterStaleCb,
      activeWatchCount,
      lastKnown: loadSortSettings().lastKnownLocationId,
      chip: document.querySelector('#home-tag-filter [data-home-presence] b')?.textContent || ''
    };
  });
  assert.notEqual(reenableWatch.secondWatchId, reenableWatch.firstWatchId, 're-enabling starts a fresh watch');
  assert.equal(reenableWatch.watchAfterStaleCb, reenableWatch.secondWatchId, 'delayed callback from first watch does not clear the second watch');
  assert.equal(reenableWatch.activeWatchCount, 1, 'second watch remains registered');
  assert.equal(reenableWatch.lastKnown, 'home', 'second watch still processes movement updates');
  assert.equal(reenableWatch.chip, 'at Home', 'Home chip updates from second watch after stale callback');

  assert.deepEqual(errors, [], 'no page errors');
  console.log('PASS: all 15 auto-location update checks passed');
  await browser.close();
})().catch(err => {
  console.error(err);
  process.exit(1);
});
