// ── Appearance ──────────────────────────────────────────────────────────
function isMinimalMode(){
  return Boolean(sortSettings && sortSettings.minimalMode);
}

const headerBrandDarkMedia = window.matchMedia('(prefers-color-scheme: dark)');

// Theme controls day/night; dawn/dusk overrides it using the existing local
// solar calculator. No location permission or network request is needed.
function headerBrandVariant(now = Date.now(), settings = sortSettings || {}){
  const dark = settings.themeMode === 'dark'
    || ((!settings.themeMode || settings.themeMode === 'system') && headerBrandDarkMedia.matches);
  const base = dark ? 'night' : 'day';
  const date = new Date(now);
  if(!Number.isFinite(date.getTime()))return base;
  let sunrise = new Date(date.getFullYear(),date.getMonth(),date.getDate(),6).getTime();
  let sunset = new Date(date.getFullYear(),date.getMonth(),date.getDate(),18).getTime();
  const validPlace = p => p && Number.isFinite(p.lat) && Math.abs(p.lat) <= 90
    && Number.isFinite(p.lng) && Math.abs(p.lng) <= 180;
  const home = {lat:settings.homeCityLat,lng:settings.homeCityLng};
  const place = validPlace(home) ? home
    : (Array.isArray(settings.locations) ? settings.locations : []).find(validPlace);
  if(place && typeof prayerParams === 'function' && typeof prayerTimesFor === 'function'){
    try{
      const params = prayerParams(settings);
      const times = params && prayerTimesFor({latitude:place.lat,longitude:place.lng},date,params);
      const rise = times?.sunrise?.getTime(), set = times?.maghrib?.getTime();
      if(Number.isFinite(rise) && Number.isFinite(set) && set > rise){
        sunrise = rise;
        sunset = set;
      }
    }catch{ /* Missing/invalid solar times keep the local-clock fallback. */ }
  }
  const twilight = 45 * 60 * 1000;
  return Math.abs(date.getTime() - sunrise) <= twilight
    || Math.abs(date.getTime() - sunset) <= twilight ? 'twilight' : base;
}

function syncHeaderBrand(){
  const variant = headerBrandVariant();
  const src = `./icons/tings-app-icon${variant === 'day' ? '' : '-' + variant}.svg`;
  document.querySelectorAll('[data-header-brand]').forEach(img=>{
    if(img.getAttribute('src') !== src)img.setAttribute('src',src);
  });
}

headerBrandDarkMedia.addEventListener('change',syncHeaderBrand);

let _lastAppearanceSig = '';
let _lastNativeAppearance = '';
function applyAppearanceSettings(){
  const s = sortSettings || {};
  const compact = Boolean(s.compactMode);
  const minimal = Boolean(s.minimalMode);
  const fontScale = s.fontScale || 'medium';
  const mode = s.themeMode || 'system';
  const palette = s.colorPalette || 'default';
  const root = document.documentElement;
  const sig = `${compact ? 1 : 0}|${minimal ? 1 : 0}|${fontScale}|${mode}|${palette}`;
  if(document.body.classList.contains('compact-mode') !== compact)document.body.classList.toggle('compact-mode', compact);
  if(document.body.classList.contains('minimal-mode') !== minimal)document.body.classList.toggle('minimal-mode', minimal);
  if(minimal && typeof setSettingsSearchOpen === 'function')setSettingsSearchOpen(false,false);
  if(root.dataset.fontScale !== fontScale)root.dataset.fontScale = fontScale;
  if(root.dataset.palette !== palette)root.dataset.palette = palette;
  if(mode === 'system'){
    if(root.hasAttribute('data-theme'))root.removeAttribute('data-theme');
    if(root.style.getPropertyValue('color-scheme'))root.style.removeProperty('color-scheme');
  }else{
    if(root.dataset.theme !== mode)root.dataset.theme = mode;
    if(root.style.colorScheme !== mode)root.style.colorScheme = mode;
  }
  const meta = document.querySelector('meta[name="color-scheme"]');
  const metaVal = mode === 'system' ? 'light dark' : mode;
  if(meta && meta.content !== metaVal)meta.content = metaVal;
  if(window.TingsNative?.setAppearance && _lastNativeAppearance !== mode){
    _lastNativeAppearance = mode;
    void Promise.resolve(window.TingsNative.setAppearance(mode)).catch(()=>{});
  }
  syncHeaderBrand();
  if(_lastAppearanceSig !== sig){
    _lastAppearanceSig = sig;
    if(typeof invalidateCrownRidgeCache === 'function')invalidateCrownRidgeCache();
    if(typeof applyDetailMinimalMode === 'function')applyDetailMinimalMode();
    applyAddMinimalMode();
  }
}

// Keep optional add controls out of minimal mode; duration stays in the main flow.
function applyAddMinimalMode(){
  const minimal = isMinimalMode();
  $('add-sheet')?.classList.toggle('minimal-add',minimal);
  if(typeof refreshOpportunityChoiceVisibility === 'function')refreshOpportunityChoiceVisibility();
  if(!minimal)return;
  $('add-more-options').hidden = true;
  $('add-more-toggle').setAttribute('aria-expanded','false');
}

// ── Home city (general area for prayer, weather, etc.) ───────────────────
function syncHomeCityStatus(){
  const el = $('home-city-status');
  if(!el)return;
  if(sortSettings.homeCityName && Number.isFinite(sortSettings.homeCityLat)){
    el.textContent = `${sortSettings.homeCityName} (${sortSettings.homeCityLat.toFixed(2)}, ${sortSettings.homeCityLng.toFixed(2)})`;
  }else{
    el.textContent = 'No city set.';
  }
}

// ASYNC: if home city is unset, set it from coordinates (reverse geocode →
// "City, Country"). Never overwrites an existing city — GPS movement and later
// place adds must not relocate prayer/weather. Used once for a new user: first
// GPS grant, or the first saved place if they never turned location on.
async function maybeInferHomeCityFromPlace(lat,lng){
  if(typeof hasHomeCityCoords === 'function' ? hasHomeCityCoords() : (Number.isFinite(sortSettings.homeCityLat) && Number.isFinite(sortSettings.homeCityLng))){
    return false;
  }
  const coarse = typeof coarsenLatLngForCity === 'function' ? coarsenLatLngForCity(lat,lng) : null;
  if(!coarse)return false;
  lat = coarse.lat;
  lng = coarse.lng;
  let name = 'Home area';
  let countryCode = '';
  try{
    if(typeof reverseGeocodeCity === 'function'){
      const city = await reverseGeocodeCity(lat,lng);
      if(city && city.name)name = city.name;
      countryCode = String(city && city.countryCode || '').trim().toUpperCase().slice(0,2);
    }
  }catch{ /* keep fallback name */ }
  // User may have set a city while the reverse lookup was in flight.
  if(typeof hasHomeCityCoords === 'function' ? hasHomeCityCoords() : (Number.isFinite(sortSettings.homeCityLat) && Number.isFinite(sortSettings.homeCityLng))){
    return false;
  }
  updateSortSetting({homeCityName:name, homeCityLat:lat, homeCityLng:lng, homeCityCountry:countryCode});
  if(typeof clearPrayerTimesCache === 'function')clearPrayerTimesCache();
  if(typeof refreshWeatherForecast === 'function')void refreshWeatherForecast({force:true});
  syncHomeCityStatus();
  if(typeof showToast === 'function')showToast(`city: ${name}`);
  return true;
}

async function setHomeCity(){
  const input = $('home-city-input');
  if(!input)return;
  const query = input.value.trim();
  if(!query)return;
  const status = $('home-city-status');
  if(status)status.textContent = 'Looking up…';
  try{
    const hits = typeof geocodeSearch === 'function'
      ? await geocodeSearch(query, {limit:5, scope:'anywhere', layers:['city','locality']})
      : [];
    const feat = hits && hits[0];
    if(!feat){
      if(status)status.textContent = hits && hits.status === 'unavailable'
        ? 'Lookup failed. Check your connection.'
        : 'City not found. Try a different spelling.';
      return;
    }
    const name = feat.name || query;
    const countryCode = String(feat.countryCode || '').trim().toUpperCase().slice(0,2);
    updateSortSetting({homeCityName:name, homeCityLat:feat.lat, homeCityLng:feat.lng, homeCityCountry:countryCode});
    if(typeof clearPrayerTimesCache === 'function')clearPrayerTimesCache();
    if(typeof refreshWeatherForecast === 'function')void refreshWeatherForecast({force:true});
    input.value = '';
    syncHomeCityStatus();
    if(typeof showToast === 'function')showToast(`city: ${name}`);
  }catch(_){
    if(status)status.textContent = 'Lookup failed. Check your connection.';
  }
}

// PURE: blocked-time blocks whose prayer anchors resolve only via the home
// city (no place on the block) — clearing the city would silently freeze them
// to their fixed fallback clock.
function blocksUsingHomeCity(){
  const blocks = typeof normalizeBlockedTimes === 'function'
    ? normalizeBlockedTimes(sortSettings && sortSettings.blockedTimes)
    : (Array.isArray(sortSettings && sortSettings.blockedTimes) ? sortSettings.blockedTimes : []);
  return blocks.filter(b =>
    !b.locationId && (cleanPrayerAnchor(b.startAnchor) || cleanPrayerAnchor(b.endAnchor))
  );
}

function clearHomeCity(){
  const users = habitsUsingHomeCity();
  if(users.length){
    if(typeof showToast === 'function'){
      showToast(habitsInUseToast("can't clear city — still used by", users));
    }
    return;
  }
  const blocks = blocksUsingHomeCity();
  if(blocks.length){
    if(typeof showToast === 'function'){
      showToast(habitsInUseToast("can't clear city — busy time needs it", blocks));
    }
    return;
  }
  updateSortSetting({homeCityName:'', homeCityLat:null, homeCityLng:null, homeCityCountry:''});
  if(typeof clearPrayerTimesCache === 'function')clearPrayerTimesCache();
  syncHomeCityStatus();
}

// ── Default topics chips ────────────────────────────────────────────────
function renderDefaultTopicsChips(){
  const wrap = $('default-topics-chips');
  if(!wrap)return;
  wrap.dataset.tagContent = 'topics';
  renderTagChips('default-topics-chips',currentDefaultProfile().topics);
  if(!wrap.querySelector('[data-topic]')){
    const hint = document.createElement('p');
    hint.className = 'field-hint tag-search-empty';
    hint.textContent = 'Add topics in the Topics section first.';
    wrap.querySelector('.tag-row-topics').append(hint);
  }
}

function toggleDefaultTopic(topic){
  const current = currentDefaultProfile().topics.slice();
  const idx = current.indexOf(topic);
  if(idx >= 0)current.splice(idx,1);
  else current.push(topic);
  updateDefaultProfile({topics:current});
  renderDefaultTopicsChips();
}
