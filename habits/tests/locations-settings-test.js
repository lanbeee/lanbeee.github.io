// Phase 3 — locations settings UI end-to-end.
//
// Exercises the full registry manager: geocode add, manual hour editing,
// closed-days, per-day overrides, preferred time, 24h toggle, GPS add, and the
// in-use guard on remove (places referenced by habits cannot be deleted).
//
//   HABITS_URL=http://127.0.0.1:4181/ node tests/locations-settings-test.js
//
const { chromium } = require('playwright');
const baseUrl = process.env.HABITS_URL || 'http://127.0.0.1:4181/';

let pass = 0, fail = 0;
function assert(cond, msg){
  if(cond){ pass += 1; console.log('  ok: ' + msg); }
  else { fail += 1; console.error('  FAIL: ' + msg); }
}

async function openSettings(page){
  await page.locator('#open-about').click();
  await page.waitForSelector('#settings-sheet.open');
}

const EMPTY_TILE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

(async () => {
  const browser = await chromium.launch({ headless:true });
  const page = await browser.newPage({ viewport:{ width:390, height:844 }, isMobile:true, hasTouch:true, reducedMotion:'reduce' });

  const pageErrors = [];
  page.on('pageerror', e => pageErrors.push(String(e)));

  await page.route(/^https:\/\/(?:[^/]+\.)?(?:tile\.openstreetmap\.org|arcgisonline\.com|cartocdn\.com)\//, route =>
    route.fulfill({ status:200, contentType:'image/png', body:EMPTY_TILE_PNG })
  );

  await page.addInitScript(() => {
    // Avoid stale SW-cached JS during local test runs.
    try{
      if(navigator.serviceWorker){
        navigator.serviceWorker.register = () => Promise.resolve({
          unregister:() => Promise.resolve(true),
          update:() => Promise.resolve()
        });
        navigator.serviceWorker.getRegistrations?.().then(rs => rs.forEach(r => r.unregister()));
      }
      if(window.caches?.keys){
        caches.keys().then(keys => keys.forEach(k => caches.delete(k)));
      }
    }catch{ /* ignore */ }
    localStorage.setItem('tings_v2', JSON.stringify([]));
    localStorage.setItem('tings_app_settings_v2', JSON.stringify({
      preset:'todayFirst', topics:[], locations:[], travel:{}, defaultTravelMode:'driving'
    }));
    // Mock fetch for Nominatim geocoding.
    window.__mockRoutes = {};
    const realFetch = window.fetch.bind(window);
    window.fetch = function(input, init){
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if(/\/reverse\?/.test(url)){
        window.__reverseUrls = window.__reverseUrls || [];
        window.__reverseUrls.push(url);
      }
      const keys = Object.keys(window.__mockRoutes).sort((a,b)=>b.length - a.length);
      for(const key of keys){
        if(url.indexOf(key) >= 0){
          const spec = window.__mockRoutes[key];
          if(spec === 'REJECT')return Promise.reject(new Error('mock-reject'));
          return Promise.resolve(new Response(JSON.stringify(spec.json), {
            status:spec.status || 200, headers:{ 'Content-Type':'application/json' }
          }));
        }
      }
      return realFetch(input, init);
    };
    // Mock geolocation (returns a fixed NYC coordinate).
    navigator.geolocation.getCurrentPosition = (ok,_err) => ok({
      coords:{ latitude:40.7589, longitude:-73.9851, accuracy:50 }, timestamp:Date.now()
    });
    window.__reverseUrls = [];
    window.__mockRoutes['photon.komoot.io/reverse'] = {json:{
      features:[{properties:{city:'New York',country:'United States',countrycode:'US'}}]
    }};
  });

  await page.goto(baseUrl, { waitUntil:'load' });
  await page.waitForFunction(() => typeof loadSortSettings === 'function');

  // ── A. The locations section exists and opens full-page Places manager ──
  console.log('\n[A] locations section — empty state');
  await openSettings(page);
  await page.locator('#settings-locations-head').click();
  await page.waitForSelector('#settings-locations-body:not([hidden])');
  await page.locator('#open-locations-manager').click();
  await page.waitForSelector('#locations-manager-sheet.open');
  await page.locator('#location-empty-hint').waitFor({state:'visible',timeout:3000});
  const emptyVisible = await page.locator('#location-empty-hint').isVisible();
  assert(emptyVisible, 'empty hint shown when no locations');

  // ── B. Add a location via map picker + geocode ──
  console.log('\n[B] add via map picker (mocked Photon)');
  await page.evaluate(() => { window.__mockRoutes = {
    'photon.komoot.io': { json:{
      type:'FeatureCollection',
      features:[
        { type:'Feature', geometry:{ type:'Point', coordinates:[-0.1276,51.5034] },
          properties:{ name:'10 Downing Street', city:'London', country:'United Kingdom', street:'Downing Street' } },
        { type:'Feature', geometry:{ type:'Point', coordinates:[0.1178,52.1227] },
          properties:{ name:'Downing College', city:'Cambridge', country:'United Kingdom' } }
      ]
    }},
    'nominatim.openstreetmap.org': { json:[
      { display_name:'10 Downing Street, Westminster, London', lat:'51.5034', lon:'-0.1276' }
    ]}
  };});
  await page.locator('#locations-manager-add').click();
  await page.waitForSelector('#location-picker-sheet.open');
  const mapViews = await page.evaluate(()=>({
    street:Boolean(document.querySelector('#picker-layer-street')),
    satellite:Boolean(document.querySelector('#picker-layer-satellite')),
    streetDefault:document.querySelector('#picker-layer-street')?.getAttribute('aria-pressed') === 'true'
  }));
  assert(mapViews.street && mapViews.satellite && mapViews.streetDefault,
    'map exposes Street/Satellite switch with Street default');
  const beforeLayerCoords = await page.evaluate(()=>({
    center:pickerMap.getCenter(),zoom:pickerMap.getZoom(),lat:document.querySelector('#picker-lat').value,lng:document.querySelector('#picker-lng').value
  }));
  await page.locator('#picker-layer-satellite').click();
  await page.evaluate(()=>pickerSatelliteTileLoaded());
  const satelliteView = await page.evaluate(()=>({
    selected:pickerBaseLayer,
    persisted:loadSortSettings().mapBaseLayer,
    center:pickerMap.getCenter(),zoom:pickerMap.getZoom(),
    attribution:document.querySelector('.leaflet-control-attribution')?.textContent || ''
  }));
  assert(satelliteView.selected === 'satellite' && satelliteView.persisted === 'satellite'
    && /Esri/.test(satelliteView.attribution),'satellite layer switches and persists after a successful tile');
  assert(Math.abs(satelliteView.center.lat - beforeLayerCoords.center.lat) < 2e-5
    && Math.abs(satelliteView.center.lng - beforeLayerCoords.center.lng) < 2e-5
    && satelliteView.zoom === beforeLayerCoords.zoom,
    `base-layer switch preserves center and zoom (${JSON.stringify({before:beforeLayerCoords,after:satelliteView})})`);
  await page.evaluate(()=>{ pickerSatelliteLoaded = false; pickerSatelliteTileFailed(); });
  const fallbackView = await page.evaluate(()=>({
    selected:pickerBaseLayer,persisted:loadSortSettings().mapBaseLayer,
    lat:document.querySelector('#picker-lat').value,lng:document.querySelector('#picker-lng').value
  }));
  assert(fallbackView.selected === 'street' && fallbackView.persisted === 'street',
    'satellite tile failure falls back to Street without persisting failure');
  assert(fallbackView.lat === beforeLayerCoords.lat && fallbackView.lng === beforeLayerCoords.lng,
    'layer switching preserves the pin coordinates');
  await page.locator('#picker-name').fill('Office');
  await page.locator('#picker-search').fill('10 Downing Street');
  await page.locator('#picker-search-btn').click();
  await page.waitForSelector('#picker-results .location-result');
  const resultCount = await page.locator('#picker-results .location-result').count();
  assert(resultCount === 2, 'geocode returned 2 candidates');
  // Pick the first (London).
  await page.locator('#picker-results .location-result').first().click();
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#picker-lat')?.value) - 51.5034) < 0.001);
  await page.locator('#picker-save').click();
  await page.waitForFunction(() => !$('location-picker-sheet')?.classList.contains('open'));
  const rows = await page.locator('#location-list .location-row').count();
  assert(rows === 1, 'one location row rendered after pick');
  const name0 = await page.locator('[data-loc-name="0"]').inputValue();
  assert(name0 === 'Office', 'location name = typed name (Office)');
  const persisted = await page.evaluate(() => {
    const s = loadSortSettings();
    const loc = s.locations[0];
    return { count:s.locations.length, id:loc.id, name:loc.name, lat:loc.lat, lng:loc.lng };
  });
  console.log(persisted);
  assert(persisted.count === 1 && persisted.name === 'Office', 'location persisted to settings');
  assert(Math.abs(persisted.lat - 51.5034) < 0.001, 'lat from geocode result');
  assert(persisted.id && persisted.id.length > 8, 'stable id generated');
  // Wait for async home-city inference from the new place.
  await page.waitForFunction(() => /London/i.test(loadSortSettings().homeCityName || ''), null, { timeout:4000 });
  const inferredCity = await page.evaluate(() => {
    const s = loadSortSettings();
    return { name:s.homeCityName, lat:s.homeCityLat, lng:s.homeCityLng };
  });
  console.log(inferredCity);
  assert(inferredCity.name && /London/i.test(inferredCity.name), 'home city inferred from first place (' + inferredCity.name + ')');
  assert(Math.abs(inferredCity.lat - 51.5) < 0.001, 'home city lat is coarsened from the place pin');
  assert(Math.abs(inferredCity.lng - (-0.13)) < 0.001, 'home city lng is coarsened from the place pin');

  // ── C. Uncheck All day → default 09–17, then set 11:00–17:00 ──
  console.log('\n[C] default open window (11:00–17:00)');
  await page.locator('[data-loc-allday="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.allowedTimeStart === 540);
  const afterUncheck = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    const btn = document.querySelector('[data-loc-allday="0"]');
    return {
      start:loc.allowedTimeStart,
      end:loc.allowedTimeEnd,
      on:!!(btn && btn.classList.contains('on')),
      startDisabled:!!document.querySelector('[data-loc-start="0"]')?.disabled
    };
  });
  console.log(afterUncheck);
  assert(afterUncheck.on === false, 'All day turns off and stays off');
  assert(afterUncheck.start === 540 && afterUncheck.end === 1020, 'uncheck applies default 09:00–17:00');
  assert(afterUncheck.startDisabled === false, 'hours inputs enabled after uncheck');
  await page.locator('[data-loc-start="0"]').fill('11:03');
  await page.locator('[data-loc-end="0"]').fill('17:00');
  await page.locator('[data-loc-end="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.allowedTimeStart === 663 && loadSortSettings().locations[0]?.allowedTimeEnd === 1020);
  const hrs = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    return { start:loc.allowedTimeStart, end:loc.allowedTimeEnd };
  });
  console.log(hrs);
  assert(hrs.start === 663 && hrs.end === 1020, 'typed 11:03 persists exactly as 663 minutes');

  // ── C2. Radius is editable ──
  console.log('\n[C2] radius edit');
  const radiusBefore = await page.evaluate(() => loadSortSettings().locations[0].radiusM);
  assert(radiusBefore === 75, 'default radius is 75m (got ' + radiusBefore + ')');
  await page.locator('[data-loc-radius="0"]').fill('120');
  await page.locator('[data-loc-radius="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.radiusM === 120);
  const radiusAfter = await page.evaluate(() => loadSortSettings().locations[0].radiusM);
  assert(radiusAfter === 120, 'radius persisted as 120m');

  // ── D. Toggle a closed day (Sunday) — behind More ──
  console.log('\n[D] closed day (Sunday)');
  await page.locator('[data-loc-more="0"]').click();
  await page.waitForSelector('[data-location-more="0"]:not([hidden])');
  await page.locator('[data-loc-closed-day="0"][data-loc-index="0"]').click();   // Sun = 0
  await page.waitForFunction(() => (loadSortSettings().locations[0]?.closedDays || []).includes(0));
  const cd = await page.evaluate(() => loadSortSettings().locations[0].closedDays);
  console.log(cd);
  assert(JSON.stringify(cd) === JSON.stringify([0]), 'Sunday added to closedDays');
  // Toggle it back off.
  await page.locator('[data-loc-closed-day="0"][data-loc-index="0"]').click();
  await page.waitForFunction(() => !(loadSortSettings().locations[0]?.closedDays || []).includes(0));
  const cdOff = await page.evaluate(() => loadSortSettings().locations[0].closedDays);
  assert(JSON.stringify(cdOff) === JSON.stringify([]), 'Sunday removed from closedDays');

  // ── E. Per-day override + preferred time (More already open) ──
  console.log('\n[E] per-day override + preferred time');
  if(await page.locator('[data-location-more="0"]').isHidden()){
    await page.locator('[data-loc-more="0"]').click();
    await page.waitForSelector('[data-location-more="0"]:not([hidden])');
  }
  // Saturday (6) override: 12:00–15:00
  await page.locator('[data-loc-day-start="6"][data-loc-day-idx="0"]').fill('12:00');
  await page.locator('[data-loc-day-end="6"][data-loc-day-idx="0"]').fill('15:00');
  await page.locator('[data-loc-day-end="6"][data-loc-day-idx="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[6]?.end === 900);
  // Preferred: 14:00–16:00
  await page.locator('[data-loc-pref-start="0"]').fill('14:00');
  await page.locator('[data-loc-pref-end="0"]').fill('16:00');
  await page.locator('[data-loc-pref-end="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.preferredTimeEnd === 960);
  const more = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    return { sat:loc.hoursByDay[6], prefStart:loc.preferredTimeStart, prefEnd:loc.preferredTimeEnd };
  });
  console.log(more);
  assert(JSON.stringify(more.sat) === JSON.stringify({ start:720, end:900 }), 'Saturday per-day override persisted');
  assert(more.prefStart === 840 && more.prefEnd === 960, 'preferred window persisted');

  // ── F. Per-day "closed" checkbox ──
  console.log('\n[F] per-day closed (Wednesday)');
  await page.evaluate(() => {
    const c = document.querySelector('[data-loc-day-closed="3"][data-loc-day-idx="0"]');
    if(!c.checked){ c.click(); saveLocationDayPatch(0,3,{closed:true}); }
  });
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[3] === null);
  const wed = await page.evaluate(() => loadSortSettings().locations[0].hoursByDay[3]);
  assert(wed === null, 'Wednesday override = null (closed)');
  // Uncheck → override dropped (falls back to default).
  await page.evaluate(() => {
    const c = document.querySelector('[data-loc-day-closed="3"][data-loc-day-idx="0"]');
    if(c.checked){ c.click(); saveLocationDayPatch(0,3,{closed:false}); }
  });
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[3] === undefined);
  const wedOff = await page.evaluate(() => loadSortSettings().locations[0].hoursByDay[3]);
  assert(wedOff === undefined, 'Wednesday override dropped after uncheck');

  // ── F2. Per-day quick-fill helpers (Same as prev, Apply to Weekdays, Clear, Reset) ──
  console.log('\n[F2] per-day quick-fill helpers');
  await page.locator('[data-loc-day-start="1"][data-loc-day-idx="0"]').fill('08:00');
  await page.locator('[data-loc-day-end="1"][data-loc-day-idx="0"]').fill('19:00');
  await page.locator('[data-loc-day-end="1"][data-loc-day-idx="0"]').blur();
  await page.waitForSelector('[data-loc-day-apply="weekdays"][data-loc-day-src="1"][data-loc-day-idx="0"]');
  // Mark Wednesday closed so we verify Apply to Weekdays preserves closed days.
  await page.evaluate(() => saveLocationDayPatch(0, 3, { closed:true }));
  await page.locator('[data-loc-day-same-prev="2"][data-loc-day-idx="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[2]?.start === 480);
  assert(await page.evaluate(() => loadSortSettings().locations[0].hoursByDay[2].end === 1140),
    'Same as Mon copies Monday hours to Tuesday');
  await page.locator('[data-loc-day-apply="weekdays"][data-loc-day-src="1"][data-loc-day-idx="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[5]?.end === 1140);
  const weekFill = await page.evaluate(() => {
    const h = loadSortSettings().locations[0].hoursByDay;
    return { mon:h[1], tue:h[2], wed:h[3], thu:h[4], fri:h[5], sat:h[6] };
  });
  assert(weekFill.thu?.start === 480 && weekFill.fri?.end === 1140 && weekFill.wed === null && weekFill.sat?.start === 720,
    'Apply to Weekdays fills open weekdays without overwriting closed days or Saturday');
  await page.locator('[data-loc-day-copy-toggle="5"][data-loc-day-idx="0"]').click();
  await page.locator('[data-loc-day-clear="5"][data-loc-day-idx="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.hoursByDay?.[5] === undefined);
  assert(await page.evaluate(() => loadSortSettings().locations[0].hoursByDay[5] === undefined),
    'Clear drops a single day override');
  await page.locator('[data-loc-perday-reset="0"]').click();
  await page.waitForFunction(() => Object.keys(loadSortSettings().locations[0]?.hoursByDay || {}).length === 0);
  assert(await page.evaluate(() => Object.keys(loadSortSettings().locations[0].hoursByDay || {}).length === 0),
    'Reset clears all per-day overrides');
  // Restore Saturday override so downstream assertions stay consistent.
  await page.evaluate(() => saveLocationDayPatch(0, 6, { start:720, end:900, closed:false }));

  // ── F3. No vertically clipped selects in Manage Places ──
  const selectClipped = await page.evaluate(() => {
    const sels = [...document.querySelectorAll('#locations-manager-sheet select')];
    return sels.filter(el => {
      if(el.offsetParent === null)return false;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return (r.height - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom)) < parseFloat(cs.fontSize) * 1.15;
    }).length;
  });
  assert(selectClipped === 0, 'no selects are vertically clipped in Manage Places');

  // ── G. All day toggle clears / restores a window ──
  console.log('\n[G] All day toggle');
  await page.locator('[data-loc-allday="0"]').click(); // turn on all day
  await page.waitForFunction(() => loadSortSettings().locations[0]?.allowedTimeStart === null);
  const cleared = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    const btn = document.querySelector('[data-loc-allday="0"]');
    return { start:loc.allowedTimeStart, end:loc.allowedTimeEnd, on:!!(btn && btn.classList.contains('on')) };
  });
  console.log(cleared);
  assert(cleared.on === true, 'All day turns on');
  assert(cleared.start === null && cleared.end === null, 'All day clears the window');
  // Turn off → default 09:00–17:00
  await page.locator('[data-loc-allday="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.allowedTimeStart === 540);
  const restored = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    const btn = document.querySelector('[data-loc-allday="0"]');
    return { start:loc.allowedTimeStart, end:loc.allowedTimeEnd, on:!!(btn && btn.classList.contains('on')) };
  });
  assert(restored.on === false, 'All day turns off again');
  assert(restored.start === 540 && restored.end === 1020, 'turning off restores 09:00–17:00');
  await page.locator('[data-loc-start="0"]').fill('09:00');
  await page.locator('[data-loc-end="0"]').fill('21:00');
  await page.locator('[data-loc-end="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.allowedTimeEnd === 1260);

  // ── H. GPS add via picker ──
  console.log('\n[H] add via GPS (mocked geolocation) in picker');
  await page.locator('#locations-manager-add').click();
  await page.waitForSelector('#location-picker-sheet.open');
  await page.locator('#picker-name').fill('Gym');
  await page.locator('#picker-gps').click();
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#picker-lat')?.value) - 40.7589) < 0.001);
  await page.locator('#picker-save').click();
  await page.waitForFunction(() => !$('location-picker-sheet')?.classList.contains('open'));
  const gps = await page.evaluate(() => {
    const s = loadSortSettings();
    const gym = s.locations.find(l => l.name === 'Gym');
    return gym ? { lat:gym.lat, lng:gym.lng, optIn:s.locationOptIn } : null;
  });
  console.log(gps);
  assert(gps && Math.abs(gps.lat - 40.7589) < 0.001, 'GPS location added with mocked coords');
  assert(gps.optIn === true, 'locationOptIn persisted after grant');
  assert(await page.locator('#location-list .location-row').count() === 2, 'two locations now in registry');
  const displayedNames = await page.locator('#location-list .location-name').evaluateAll(inputs=>inputs.map(input=>input.value));
  assert(JSON.stringify(displayedNames) === JSON.stringify(['Gym','Office']), 'settings places are alphabetical');

  // ── H1. Pan map → pin follows center; Pin button snaps ──
  console.log('\n[H1] drop pin at map center after pan');
  await page.locator('#locations-manager-add').click();
  await page.waitForSelector('#location-picker-sheet.open');
  await page.waitForFunction(() => Boolean(pickerMap));
  const beforeDrop = await page.evaluate(() => ({
    lat:Number(document.querySelector('#picker-lat')?.value),
    lng:Number(document.querySelector('#picker-lng')?.value)
  }));
  // Pan only — moveend should auto-sync the pin to the crosshair.
  await page.evaluate(() => {
    if(!pickerMap)throw new Error('no map');
    pickerMap.setView([41.8781,-87.6298],15,{animate:false});
  });
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#picker-lat')?.value) - 41.8781) < 0.002);
  const afterPan = await page.evaluate(() => ({
    lat:Number(document.querySelector('#picker-lat')?.value),
    lng:Number(document.querySelector('#picker-lng')?.value)
  }));
  console.log({ beforeDrop, afterPan });
  assert(Math.abs(afterPan.lat - 41.8781) < 0.002, 'pan moveend snaps pin lat');
  assert(Math.abs(afterPan.lng - (-87.6298)) < 0.002, 'pan moveend snaps pin lng');
  // A second pan also commits automatically; no redundant confirmation
  // button is required between positioning the map and saving the place.
  await page.evaluate(() => {
    pickerMap.setView([34.0522,-118.2437],14,{animate:false});
  });
  await page.waitForFunction(() => Math.abs(Number(document.querySelector('#picker-lat')?.value) - 34.0522) < 0.002);
  const afterDrop = await page.evaluate(() => ({
    lat:Number(document.querySelector('#picker-lat')?.value),
    lng:Number(document.querySelector('#picker-lng')?.value)
  }));
  assert(Math.abs(afterDrop.lat - 34.0522) < 0.002, 'second pan commits map center lat');
  assert(Math.abs(afterDrop.lng - (-118.2437)) < 0.002, 'second pan commits map center lng');
  assert(await page.locator('#picker-drop-pin').count() === 0, 'no redundant use-this-spot confirmation');
  // Cancel stays in the footer beside the primary "add place" action — it must
  // not be promoted into a sticky top exit bar (same policy as the add sheet).
  const pickerCancelLayout = await page.evaluate(() => ({
    inFooterRow:Boolean(document.getElementById('picker-cancel')?.closest('.location-picker-actions')),
    topExitBar:Boolean(document.querySelector('#location-picker-sheet .sheet-exit'))
  }));
  assert(pickerCancelLayout.inFooterRow, 'picker cancel stays in the footer action row');
  assert(!pickerCancelLayout.topExitBar, 'picker sheet has no sticky top exit bar');
  await page.locator('#picker-cancel').click();
  await page.waitForFunction(() => !$('location-picker-sheet')?.classList.contains('open'));

  // Settings enable-location control + rationale sheet (in Settings behind Places manager).
  console.log('\n[H2] settings enable location control');
  await page.locator('#locations-manager-close').click();
  await page.waitForSelector('#locations-manager-sheet.open', {state:'hidden'});
  await page.evaluate(() => {
    // Reset opt-in so the rationale sheet shows again.
    if(typeof stopLocationWatch === 'function')stopLocationWatch();
    currentCoord = null;
    updateSortSetting({
      locationOptIn:false,
      homeCityName:'',
      homeCityLat:null,
      homeCityLng:null,
      homeCityCountry:''
    },{renderNow:false,sync:false});
    renderLocationAccessControl();
  });
  const before = await page.evaluate(() => ({
    optIn:loadSortSettings().locationOptIn,
    hasCoord:!!currentCoord,
    btn:document.querySelector('#location-access-enable')?.textContent
  }));
  console.log(before);
  assert(before.optIn === false && !before.hasCoord, 'opt-in cleared before re-enable');
  await page.evaluate(() => {
    window.__mockRoutes = Object.assign({}, window.__mockRoutes, {
      'photon.komoot.io/reverse': {json:{
        features:[{properties:{city:'New York',country:'United States',countrycode:'US'}}]
      }},
      'nominatim.openstreetmap.org/reverse': {json:{
        address:{city:'New York',country:'United States',country_code:'us'}
      }}
    });
    window.__reverseUrls = [];
  });
  await page.locator('#location-access-enable').click();
  await page.waitForFunction(() => Boolean(loadSortSettings().locationOptIn && currentCoord));
  const accessAfter = await page.evaluate(() => ({
    optIn:loadSortSettings().locationOptIn,
    hasCoord:!!currentCoord,
    gpsLat:currentCoord && currentCoord.lat,
    statusText:document.querySelector('#location-access-status')?.textContent || '',
    sheetOpen:document.querySelector('#location-permission-sheet')?.classList.contains('open'),
    cityLat:loadSortSettings().homeCityLat,
    reverseUrls:window.__reverseUrls || []
  }));
  console.log(accessAfter);
  assert(accessAfter.optIn === true, 'enable location sets locationOptIn without an extra in-app sheet');
  assert(accessAfter.hasCoord === true, 'enable location sets currentCoord from the OS/geolocation prompt');
  assert(Math.abs(accessAfter.gpsLat - 40.7589) < 0.0001, 'live GPS keeps the precise fix on device');
  assert(/on/i.test(accessAfter.statusText), 'access status shows on');
  assert(accessAfter.sheetOpen === false, 'permission sheet stays closed');
  await page.waitForFunction(() => {
    const s = loadSortSettings();
    return Number.isFinite(s.homeCityLat)
      && Math.abs(s.homeCityLat - 40.76) < 0.001
      && /new york/i.test(s.homeCityName || '');
  }, null, {timeout:8000});
  const cityAfter = await page.evaluate(() => ({
    name:loadSortSettings().homeCityName,
    lat:loadSortSettings().homeCityLat,
    lng:loadSortSettings().homeCityLng,
    gpsLat:currentCoord && currentCoord.lat,
    reverseUrls:window.__reverseUrls || [],
    coarse:coarsenLatLngForCity(40.7589,-73.9851)
  }));
  assert(cityAfter.coarse && cityAfter.coarse.lat === 40.76 && cityAfter.coarse.lng === -73.99, 'city lookup grid is two decimals');
  assert(Math.abs(cityAfter.lat - 40.76) < 0.001, 'saved city coordinates are coarsened');
  assert(Math.abs(cityAfter.gpsLat - 40.7589) < 0.0001, 'presence GPS is not coarsened');
  assert(cityAfter.reverseUrls.some(url=>/lat=40\.76/.test(url)), 'city reverse-geocode sends the coarsened latitude');
  assert(!cityAfter.reverseUrls.some(url=>/40\.7589/.test(url)), 'city reverse-geocode does not send the precise GPS fix');
  assert(/new york/i.test(cityAfter.name || ''), 'city name reverse-geocodes from live location');

  // City is a one-time convenience fill. A later GPS fix in another town
  // must not relocate prayer/weather.
  console.log('\n[H2b] saved city does not follow travel');
  await page.evaluate(() => {
    if(typeof stopLocationWatch === 'function')stopLocationWatch();
    currentCoord = null;
    updateSortSetting({locationOptIn:false},{renderNow:false,sync:false});
    renderLocationAccessControl();
    navigator.geolocation.getCurrentPosition = (ok,_err) => ok({
      coords:{ latitude:41.8781, longitude:-87.6298, accuracy:50 }, timestamp:Date.now()
    });
    window.__mockRoutes = Object.assign({}, window.__mockRoutes, {
      'photon.komoot.io/reverse': {json:{
        features:[{properties:{city:'Chicago',country:'United States',countrycode:'US'}}]
      }},
      'nominatim.openstreetmap.org/reverse': {json:{
        address:{city:'Chicago',country:'United States',country_code:'us'}
      }}
    });
  });
  await page.locator('#location-access-enable').click();
  await page.waitForFunction(() => Boolean(loadSortSettings().locationOptIn && currentCoord
    && Math.abs(currentCoord.lat - 41.8781) < 0.01));
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 50)));
  const cityHeld = await page.evaluate(() => ({
    name:loadSortSettings().homeCityName,
    lat:loadSortSettings().homeCityLat,
    gpsLat:currentCoord && currentCoord.lat
  }));
  assert(Math.abs(cityHeld.gpsLat - 41.8781) < 0.01, 'live GPS moved to a new city');
  assert(/new york/i.test(cityHeld.name || ''), 'saved city does not follow travel');
  assert(Math.abs(cityHeld.lat - 40.76) < 0.001, 'saved city coordinates stay at the first fill');

  // ── I. In-use location cannot be removed; unused can ──
  console.log('\n[I] remove location → in-use guard');
  await page.locator('#open-locations-manager').click();
  await page.waitForSelector('#locations-manager-sheet.open');
  // Seed a habit referencing the first location's id.
  const firstId = await page.evaluate(() => loadSortSettings().locations[0].id);
  await page.evaluate(id => {
    const data = load();
    data.push({ name:'sweep-test', type:'keepup', target:7, logs:[], locationIds:[id], preferredLocationId:id });
    save(data);
  }, firstId);
  // Remove should be blocked while the habit still references the place.
  await page.locator('[data-loc-remove="0"]').click();
  const blocked = await page.evaluate(() => {
    const s = loadSortSettings();
    const h = load().find(x => x.name === 'sweep-test');
    return { locCount:s.locations.length, habitLocIds:h.locationIds, habitPref:h.preferredLocationId };
  });
  console.log(blocked);
  assert(blocked.locCount === 2, 'in-use location not removed');
  assert(JSON.stringify(blocked.habitLocIds) === JSON.stringify([firstId]), 'habit locationIds unchanged');
  assert(blocked.habitPref === firstId, 'preferred unchanged while blocked');
  // Clear the habit's place refs, then remove succeeds.
  await page.evaluate(() => {
    const data = load();
    const h = data.find(x => x.name === 'sweep-test');
    if(h){ h.locationIds = []; h.preferredLocationId = null; h.locationPrefs = {}; }
    save(data);
  });
  await page.locator('[data-loc-remove="0"]').click();
  await page.waitForFunction(() => loadSortSettings().locations.length === 1);
  const after = await page.evaluate(() => {
    const s = loadSortSettings();
    const h = load().find(x => x.name === 'sweep-test');
    return { locCount:s.locations.length, habitLocIds:h.locationIds, habitPref:h.preferredLocationId };
  });
  console.log(after);
  assert(after.locCount === 1, 'registry down to 1 after unused remove');
  assert(JSON.stringify(after.habitLocIds) === JSON.stringify([]), 'habit still has empty locationIds');
  assert(after.habitPref == null, 'preferred still null');

  // ── J. Travel edges referencing the removed location are pruned ──
  console.log('\n[J] travel-edge prune on remove');
  const edges = await page.evaluate(() => {
    const s = loadSortSettings();
    return { count:Object.keys(s.travel || {}).length };
  });
  assert(edges.count === 0, 'no travel edges linger referencing the removed location');

  // ── K. Name + address inline edit ──
  console.log('\n[K] inline name/address edit');
  await page.locator('[data-loc-name="0"]').fill('Gym Pro');
  await page.locator('[data-loc-name="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.name === 'Gym Pro');
  await page.locator('[data-loc-address="0"]').fill('123 Fitness Ave');
  await page.locator('[data-loc-address="0"]').blur();
  await page.waitForFunction(() => loadSortSettings().locations[0]?.address === '123 Fitness Ave');
  const edited = await page.evaluate(() => {
    const loc = loadSortSettings().locations[0];
    return { name:loc.name, address:loc.address };
  });
  console.log(edited);
  assert(edited.name === 'Gym Pro', 'name edit persisted');
  assert(edited.address === '123 Fitness Ave', 'address edit persisted');

  // ── K2. Add-from-habit returns with the place selected ──
  console.log('\n[K2] add place from new habit → immediately selected');
  await page.locator('#locations-manager-close').click();
  await page.waitForSelector('#locations-manager-sheet.open', {state:'hidden'});
  await page.locator('#settings-close').click();
  await page.evaluate(() => updateSortSetting({minimalMode:false},{renderNow:true}));
  await page.locator('#open-add').click();
  await page.waitForSelector('#add-sheet.open');
  if(await page.locator('#add-more-options').isHidden())await page.locator('#add-more-toggle').click();
  await page.locator('#ting-tag-chips [data-location-add]').click();
  await page.waitForSelector('#location-picker-sheet.open');
  await page.locator('#picker-name').fill('Alpha Library');
  await page.locator('#picker-save').click();
  await page.waitForFunction(() => !$('location-picker-sheet')?.classList.contains('open'));
  const addFlow = await page.evaluate(() => ({
    pickerOpen:document.querySelector('#location-picker-sheet')?.classList.contains('open'),
    addOpen:document.querySelector('#add-sheet')?.classList.contains('open'),
    selected:[...document.querySelectorAll('#ting-tag-chips .location-chip.on[data-location-id]')]
      .map(el=>el.textContent.trim()),
    order:[...document.querySelectorAll('#ting-tag-chips .location-chip[data-location-id]')]
      .map(el=>el.textContent.trim())
  }));
  console.log(addFlow);
  assert(!addFlow.pickerOpen && addFlow.addOpen, 'returns to the in-progress new habit');
  assert(addFlow.selected.some(name=>name.includes('Alpha Library')), 'new place is selected immediately');
  const cleanChip = name=>name.replace(/[★☆–]\s*$/,'').trim();
  const realOrder = addFlow.order.map(cleanChip);
  const selectedNames = new Set(addFlow.selected.map(cleanChip));
  const expectedOrder = realOrder.slice().sort((a,b)=>{
    const as = selectedNames.has(a) ? 0 : 1;
    const bs = selectedNames.has(b) ? 0 : 1;
    if(as !== bs)return as - bs;
    return a.localeCompare(b,undefined,{sensitivity:'base',numeric:true});
  });
  assert(realOrder.join('|') === expectedOrder.join('|'), 'selected places first, then alphabetical');
  await page.locator('#do-cancel').click();

  // ── L. Boot cleanliness ──
  console.log('\n[L] boot cleanliness');
  assert(pageErrors.length === 0, 'no pageerrors (got: ' + JSON.stringify(pageErrors) + ')');

  await browser.close();
  console.log('\n' + (fail ? `${fail} FAILURES` : `ALL ${pass} CHECKS PASSED`));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
