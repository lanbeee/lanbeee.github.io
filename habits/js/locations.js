// Locations — physical-place registry, travel-time provider layer, and geocoding.
//
// This module is the one genuinely new subsystem topics never had: it computes
// the *cost of moving* between two saved locations and caches the result so we
// never pay for the same pair twice. The Today agenda (Phase 6) consults this
// to sequence the day spatially; the registry/hours math lives in data.js.
//
// Provider ladder (most-preferred → floor):
//   1. OSRM (default, no key)  — real road route, driving only on the public demo server
//   2. Google Maps Directions  — enabled by MAPS_API_KEY in config.js (Phase 2 slot)
//   3. Haversine               — pure lat/lng great-circle; always available, never blocks
//
// Every network result is cached in sortSettings.travel (keyed by the lexically-
// ordered id pair) with a 30-day TTL and persisted through the normal settings
// save path. The service worker (sw.js MAPS_CACHE) double-covers the raw HTTP
// responses. The agenda reads synchronously via travelBetween(), which returns
// the best edge it has *right now* (fresh cache → stale cache → haversine) and
// fires a background refresh when the cache is stale — the render path never
// awaits the network.
//
// Annotated for the React Native port, matching list-view/today-view:
//   - PURE    -> plain helper (ports verbatim)
//   - ASYNC   -> I/O function (becomes an async RN module method)
//   - HANDLER -> UI callback (not present in this module; UI lives in settings.js)

// ─────────────────────────────────────────────────────────────────────────
// PURE — distance + travel-time math. No I/O, no deps beyond config constants.
// ─────────────────────────────────────────────────────────────────────────

// Average cruise speed per travel mode, in metres/second. Used only to convert
// a *distance* into an approximate *time* when no routed result is available
// (non-driving modes, or any haversine fallback). Driving uses the routed OSRM
// duration directly when the call succeeds.
const TRAVEL_MODE_SPEED_MS = { driving:11.1111, walking:1.3889, bicycling:4.167, transit:5.556 };

// PURE: great-circle distance between two WGS84 points, in metres.
function haversineMetres(aLat,aLng,bLat,bLng){
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.min(1,Math.sqrt(h))));
}

// PURE: approximate travel seconds from a straight-line distance, using a
// mode-appropriate average speed. The instant floor before any network edge
// exists and the permanent fallback when the network is unavailable.
function haversineTravelSeconds(metres,mode){
  const speed = TRAVEL_MODE_SPEED_MS[mode] || TRAVEL_MODE_SPEED_MS[DEFAULT_TRAVEL_MODE];
  return Math.round(metres / speed);
}

// PURE: objective cost of one location-changing leg. Drive time is the clock
// duration; the overhead is parking / getting in and out of the car, so two
// 5-minute round trips cost more than one combined visit even when the roads
// are short. Same-place or zero-drive legs stay free.
function travelLegCostSeconds(driveSeconds,fromId,toId){
  const drive = Math.max(0,Number(driveSeconds) || 0);
  const overhead = typeof TRAVEL_LEG_OVERHEAD_SECONDS === 'number'
    ? TRAVEL_LEG_OVERHEAD_SECONDS : 5 * 60;
  if(fromId && toId){
    if(fromId === toId)return 0;
    return drive + overhead;
  }
  return drive > 0 ? drive + overhead : 0;
}

// PURE: the cache key for an id pair, lexically ordered so A→B and B→A collide.
function edgeKey(aId,bId){
  const a = cleanLocationId(aId);
  const b = cleanLocationId(bId);
  return a < b ? `${a}|${b}` : `${b}|${a}`;
}

// PURE: a synthetic non-cached edge straight from haversine. Used as the
// instant floor when nothing is cached and as the fallback after a failed
// fetch. fetchedAt:0 signals "never routed" so a real refresh is always due.
function haversineEdge(locA,locB,mode){
  const m = normalizeTravelMode(mode);
  const metres = haversineMetres(locA.lat,locA.lng,locB.lat,locB.lng);
  const [a,b] = locA.id < locB.id ? [locA.id,locB.id] : [locB.id,locA.id];
  return { a, b, seconds:haversineTravelSeconds(metres,m), metres, provider:'haversine', fetchedAt:0 };
}

// PURE: is the given cached edge still fresh enough to use without a refresh?
// Manual overrides stay fresh forever until the user resets them.
function edgeIsFresh(edge,now = Date.now()){
  if(!edge)return false;
  if(edge.provider === 'manual')return true;
  return Number.isFinite(edge.fetchedAt) && (now - edge.fetchedAt) < TRAVEL_TTL_MS;
}

// ─────────────────────────────────────────────────────────────────────────
// ASYNC — provider ladder. Each returns {seconds,metres,provider}. Never throws;
// any failure collapses to a haversine result so callers can treat the network
// as a pure optimization.
// ─────────────────────────────────────────────────────────────────────────

// ASYNC: resolve one edge through the provider ladder. Driving tries OSRM
// (real road route); every other mode and every failure falls back to
// haversine distance + the mode's average speed. Bounded by
// TRAVEL_FETCH_TIMEOUT_MS so a slow server can never stall the agenda.
async function fetchEdge(locA,locB,mode){
  const m = normalizeTravelMode(mode);
  if(m !== 'driving'){
    const metres = haversineMetres(locA.lat,locA.lng,locB.lat,locB.lng);
    return { seconds:haversineTravelSeconds(metres,m), metres, provider:'haversine' };
  }
  try{
    const url = `${OSRM_BASE}/route/v1/driving/${locA.lng},${locA.lat};${locB.lng},${locB.lat}?overview=false`;
    const res = await Promise.race([
      fetch(url),
      new Promise((_,reject) => setTimeout(() => reject(new Error('osrm-timeout')),TRAVEL_FETCH_TIMEOUT_MS))
    ]);
    if(!res.ok)throw new Error('osrm-http-' + res.status);
    const json = await res.json();
    const route = json && json.routes && json.routes[0];
    if(!route || typeof route.duration !== 'number' || typeof route.distance !== 'number')throw new Error('osrm-no-route');
    return { seconds:Math.round(route.duration), metres:Math.round(route.distance), provider:'osrm' };
  }catch{
    const metres = haversineMetres(locA.lat,locA.lng,locB.lat,locB.lng);
    return { seconds:haversineTravelSeconds(metres,'driving'), metres, provider:'haversine' };
  }
}

// In-flight dedupe so parallel agenda probes don't stampede OSRM for the
// same edge (samples + scarcity scoring used to fire hundreds of identical
// route requests when the public demo returned 504s).
const _refreshEdgeInflight = new Map();

// ASYNC: fetch a fresh edge and write it into the in-memory cache + persist.
// Returns the stored TravelEdge (with a/b ids and fetchedAt). Fire-and-forget
// from travelBetween(); may also be awaited to warm the cache explicitly.
async function refreshEdge(locA,locB,mode,{force = false} = {}){
  const m = normalizeTravelMode(mode);
  const [a,b] = locA.id < locB.id ? [locA.id,locB.id] : [locB.id,locA.id];
  const key = edgeKey(a,b);
  const s = sortSettings || (sortSettings = {});
  if(!s.travel)s.travel = {};
  // Never overwrite a user-edited travel time unless force (reset to estimate).
  if(!force && s.travel[key] && s.travel[key].provider === 'manual')return s.travel[key];
  if(!force && _refreshEdgeInflight.has(key))return _refreshEdgeInflight.get(key);
  const pending = (async()=>{
    try{
      const result = await fetchEdge(locA,locB,m);
      const stored = { a, b, seconds:result.seconds, metres:result.metres, provider:result.provider, fetchedAt:Date.now() };
      s.travel[key] = stored;
      persistTravelDebounced();
      if(typeof onTravelRefresh === 'function')onTravelRefresh(stored);
      return stored;
    }finally{
      _refreshEdgeInflight.delete(key);
    }
  })();
  if(!force)_refreshEdgeInflight.set(key,pending);
  return pending;
}

// SYNC (the public read path): best-available edge for a pair, right now.
//   fresh cache  → return cached
//   stale cache  → kick background refreshEdge, return the stale value
//   no cache     → kick background refreshEdge, return a haversine floor
// Never throws, never blocks, never returns null. The agenda reads this on
// every render; refreshed edges land on the next render via onTravelRefresh.
//
// opts.allowNetwork === false  → never kick refreshEdge (scarcity dry-runs /
// feasibility probes). Returns cache or haversine only so scoring cannot
// stampede OSRM when samples load.
function travelBetween(locA,locB,mode,opts = {}){
  const m = normalizeTravelMode(mode);
  const s = sortSettings || {};
  const cached = s.travel && s.travel[edgeKey(locA.id,locB.id)];
  if(edgeIsFresh(cached))return cached;
  // Manual edges are always fresh; do not kick a network refresh over them.
  if(cached && cached.provider === 'manual')return cached;
  const allowNetwork = opts.allowNetwork !== false && _travelNetworkAllowed !== false;
  if(allowNetwork && locA && locB && locA.id && locB.id && locA.id !== locB.id)refreshEdge(locA,locB,m);
  return cached || haversineEdge(locA,locB,m);
}

// Pause OSRM refresh for nested travelBetween calls (scarcity dry-runs).
let _travelNetworkAllowed = true;
function withTravelNetworkPaused(fn){
  const prev = _travelNetworkAllowed;
  _travelNetworkAllowed = false;
  try{ return fn(); }
  finally{ _travelNetworkAllowed = prev; }
}

// PURE: whether a cached edge is a user override.
function isManualTravelEdge(edge){
  return Boolean(edge && edge.provider === 'manual');
}

// IMPURE: save a user-edited travel time (minutes) between two locations.
function setManualTravelMinutes(locA,locB,minutes){
  if(!locA || !locB || locA.id === locB.id)return null;
  const secs = Math.max(60,Math.round(Number(minutes) * 60));
  const [a,b] = locA.id < locB.id ? [locA.id,locB.id] : [locB.id,locA.id];
  const key = edgeKey(a,b);
  const s = sortSettings || (sortSettings = {});
  if(!s.travel)s.travel = {};
  const prev = s.travel[key];
  const metres = (prev && Number.isFinite(prev.metres))
    ? prev.metres
    : haversineMetres(locA.lat,locA.lng,locB.lat,locB.lng);
  const stored = { a, b, seconds:secs, metres, provider:'manual', fetchedAt:Date.now() };
  s.travel[key] = stored;
  if(typeof saveSortSettings === 'function')saveSortSettings(s);
  if(typeof onTravelRefresh === 'function')onTravelRefresh(stored);
  return stored;
}

// IMPURE: clear a manual override and re-fetch an estimate.
async function resetTravelEdge(locA,locB,mode){
  if(!locA || !locB)return null;
  const s = sortSettings || (sortSettings = {});
  if(s.travel)delete s.travel[edgeKey(locA.id,locB.id)];
  return refreshEdge(locA,locB,mode,{force:true});
}

// ─────────────────────────────────────────────────────────────────────────
// CURRENT-COORD TRAVEL — edges from the live GPS coord to a saved location.
//
// The persistent travel cache (sortSettings.travel) is keyed by saved-location
// id pairs. The live GPS coord is ephemeral and constantly moving, so a
// separate *in-memory* cache backs "current → saved" edges. A movement
// threshold (Haversine) avoids re-fetching OSRM on every GPS tick: while the
// user stays within CURRENT_COORD_RECOMPUTE_METRES of the coord that produced
// the last calc, the cached edge is reused. Beyond the threshold the cache
// refreshes — haversine immediately (always available), OSRM in the background
// for driving. This bounds OSRM usage to roughly one call per significant
// movement and falls through to haversine for everything in between.
//
// This layer is what lets the Home list show a Travel card when the user is
// far from the next task and not standing at any saved location — the regular
// seed (currentLocationId → nearest saved) would otherwise mis-anchor the
// first leg to whichever saved place happens to be closest.
// ─────────────────────────────────────────────────────────────────────────

// Synthetic location id representing the user's live GPS coord. Used as the
// "from" id on travel rows anchored to "here" rather than a saved place.
const CURRENT_COORD_ID = '__current__';

// Reuse a cached current-coord edge while the user remains within this radius
// of the coord that produced it. ~2 city blocks — far enough to absorb GPS
// jitter and a short walk, close enough that the estimate stays honest when
// the user genuinely moves.
const CURRENT_COORD_RECOMPUTE_METRES = 500;

// Don't surface a Travel card for trivial distances — the user is effectively
// already at the next task. Below this floor the synthetic row is suppressed.
const CURRENT_COORD_TRAVEL_CARD_MIN_METRES = 250;

// In-memory cache: toId → { originLat, originLng, edge:{seconds,metres,provider}, at }.
// Never persisted — coords are ephemeral and never written to localStorage.
let _currentCoordEdgeCache = new Map();

// PURE: a synthetic location object for the live GPS coord, or null when no
// fix is available. Pairs with travelFromCurrent() to anchor a Travel card to
// "here" instead of the nearest saved location.
function currentCoordLocation(){
  if(!currentCoord)return null;
  return {
    id:CURRENT_COORD_ID,
    name:'here',
    lat:currentCoord.lat,
    lng:currentCoord.lng,
    address:'',
    radiusM:0
  };
}

// IMPURE: install an ephemeral coordinate supplied to the planner Worker by
// the page. The worker has no geolocation permission of its own, but planning
// still needs to begin from "near Walmart" rather than a stale saved place.
// This deliberately never writes coordinates to settings or localStorage.
function setPlannerCurrentCoord(coord){
  // Number(null) is 0. Without this explicit shape guard a Worker request
  // carrying no live fix installs (0, 0), making today's route begin in the
  // Gulf of Guinea and falsely consuming early hard-window gaps with travel.
  if(!coord || typeof coord !== 'object'){
    currentCoord = null;
    clearCurrentCoordEdgeCache();
    return null;
  }
  const lat = Number(coord && coord.lat);
  const lng = Number(coord && coord.lng);
  if(!Number.isFinite(lat) || lat < -90 || lat > 90
    || !Number.isFinite(lng) || lng < -180 || lng > 180){
    currentCoord = null;
    clearCurrentCoordEdgeCache();
    return null;
  }
  currentCoord = {lat,lng};
  clearCurrentCoordEdgeCache();
  return currentCoord;
}

// PURE: true when the user has a live GPS coord that doesn't fall inside any
// saved location's radius. This is the case where the existing travel chain
// (seeded from currentLocationId → nearest saved) would mis-anchor the first
// leg, and a current-coord Travel card should be considered instead.
function isCurrentCoordAwayFromSaved(registry){
  if(!currentCoord)return false;
  const locs = normalizeLocationRegistry(registry != null ? registry : (sortSettings || {}).locations);
  if(!locs.length)return false;
  return matchLocationId(currentCoord.lat,currentCoord.lng,locs) == null;
}

// SYNC (the public read path for current-coord → fixed location): best-
// available edge from the live GPS coord to a saved location. Mirrors
// travelBetween's stale-while-revalidate shape with a movement threshold:
//   user within CURRENT_COORD_RECOMPUTE_METRES of last origin → reuse cached
//   otherwise                                   → haversine now, OSRM in bg
// Never blocks, never throws, never returns null. Driving is the only mode
// that hits OSRM (matches fetchEdge); other modes keep their haversine floor.
function travelFromCurrent(toLoc,mode){
  const m = normalizeTravelMode(mode);
  if(!currentCoord || !toLoc || !toLoc.id || toLoc.id === CURRENT_COORD_ID){
    return { seconds:0, metres:0, provider:'none' };
  }
  const here = currentCoordLocation();
  const cached = _currentCoordEdgeCache.get(toLoc.id);
  if(cached){
    const moved = haversineMetres(cached.originLat,cached.originLng,here.lat,here.lng);
    if(moved <= CURRENT_COORD_RECOMPUTE_METRES)return cached.edge;
  }
  // Beyond the threshold (or first calc): compute haversine immediately,
  // cache it provisionally so the next read is consistent, and kick a routed
  // refresh in the background. The refresh overwrites the cache when it lands
  // and fires onTravelRefresh so the next render picks up the refined value.
  const metres = haversineMetres(here.lat,here.lng,toLoc.lat,toLoc.lng);
  const floor = { seconds:haversineTravelSeconds(metres,m), metres, provider:'haversine' };
  _currentCoordEdgeCache.set(toLoc.id,{ originLat:here.lat, originLng:here.lng, edge:floor, at:Date.now() });
  if(m === 'driving')refreshCurrentCoordEdge(here,toLoc,m);
  return floor;
}

// ASYNC: routed refresh of the current-coord edge. Driving only (matches
// fetchEdge). Updates the in-memory cache only if the user is still near the
// origin we queried with — avoids caching a stale route after the user moves
// on. Signals onTravelRefresh so the refined value lands on the next render.
async function refreshCurrentCoordEdge(here,toLoc,mode){
  try{
    const result = await fetchEdge(here,toLoc,mode);
    if(!currentCoord)return;
    const moved = haversineMetres(here.lat,here.lng,currentCoord.lat,currentCoord.lng);
    if(moved > CURRENT_COORD_RECOMPUTE_METRES)return;
    const edge = { seconds:result.seconds, metres:result.metres, provider:result.provider };
    _currentCoordEdgeCache.set(toLoc.id,{ originLat:here.lat, originLng:here.lng, edge, at:Date.now() });
    if(typeof onTravelRefresh === 'function')onTravelRefresh({ currentCoordEdge:true });
  }catch{ /* best-effort; provisional haversine floor stays cached */ }
}

// PURE: compact signature of the current-coord cache, for the home list
// freshness fingerprint so renders fire when an OSRM result refines a
// haversine floor (or the cache drops on location disable).
function currentCoordEdgeSignature(){
  if(!_currentCoordEdgeCache.size || !currentCoord)return '';
  const parts = [];
  for(const [id,entry] of _currentCoordEdgeCache){
    parts.push(`${id}:${entry.edge.seconds}:${entry.edge.provider}`);
  }
  return parts.join('|');
}

// IMPURE: drop the in-memory current-coord cache. Called when location access
// is disabled — no point keeping edges anchored to a stale fix.
function clearCurrentCoordEdgeCache(){
  _currentCoordEdgeCache.clear();
}

// ─────────────────────────────────────────────────────────────────────────
// ASYNC — geocoding (address → lat/lng). Used by the add-location flow in the
// settings manager. Default Nominatim (no key); Google fallback slot reserved.
// ─────────────────────────────────────────────────────────────────────────

// ASYNC: turn a typed address into a ranked list of {name,address,lat,lng}.
// The list also carries .status ('ok' | 'empty' | 'unavailable'), .focus, and
// .widened. Ranking happens here so a page of weak Photon hits cannot hide a
// better Nominatim address. The caller confirms the right candidate before
// creating the location — a silent wrong pin corrupts every edge.
//
// scope 'near' (default) biases from the saved home city. scope 'map' hard-filters
// to opts.bounds. scope 'anywhere' sends only the text. layers limits Photon
// (city search passes city/locality).
async function geocodeSearch(query, opts = {}){
  const limit = Math.max(1, Number(opts.limit) || 5);
  const q = String(query || '').trim();
  if(!q)return packGeocode([], 'empty', null, limit);
  // Coordinates are a useful escape hatch when an address is new, rural, or
  // simply missing from both providers. The user typed them, so they stay exact.
  const coordinateMatch = q.match(/^\s*(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)\s*$/);
  if(coordinateMatch){
    const direct = normalizeGeocodeHit('Pinned location','Entered coordinates',coordinateMatch[1],coordinateMatch[2]);
    return packGeocode(direct ? [direct] : [], direct ? 'ok' : 'empty', null, limit);
  }
  const scope = opts.scope === 'map' || opts.scope === 'anywhere' ? opts.scope : 'near';
  const ask = Math.min(10, Math.max(limit, 8));
  // Typeahead (as-you-type suggestions) runs Photon alone: it is fast and
  // cheap, and the explicit search button/Enter still runs the full
  // dual-provider pass with dedupe and ranking.
  const first = await geocodeCollect(q, {
    scope, bounds:opts.bounds || null, layers:opts.layers || null, focus:opts.focus || null, ask,
    widen:false,
    photonOnly:opts.photonOnly === true
  });
  if(first.ranked.length)return packGeocode(first.ranked, 'ok', first.rankFocus, limit);
  // A street with no nearby hit gets one worldwide retry. Place names stay on
  // the biased pass. This map and Anywhere do not widen: an empty area stays empty.
  const streetNear = scope === 'near' && geocodeQueryLooksLikeStreet(q) && !geocodeQueryHasLocality(q);
  if(streetNear && first.responded && opts.photonOnly !== true){
    const wider = await geocodeCollect(q, {scope:'anywhere', bounds:null, layers:null, ask, widen:true});
    if(wider.ranked.length){
      const packed = packGeocode(wider.ranked, 'ok', first.rankFocus, limit);
      packed.widened = true;
      return packed;
    }
    return packGeocode([], 'empty', first.rankFocus, limit);
  }
  return packGeocode([], first.responded ? 'empty' : 'unavailable', first.rankFocus, limit);
}

function packGeocode(hits, status, focus, limit){
  const list = hits.slice(0, limit);
  list.status = status;
  list.focus = focus || null;
  list.widened = false;
  return list;
}

// Saved home city is the default focus. A moved map, or GPS when the city is
// still empty, is snapped to the ~1 km grid before it leaves. Saved places
// never leave with a search. The New York opening pin is not a focus.
function geocodeNearBias(override){
  const movedLat = override && Number(override.lat);
  const movedLng = override && Number(override.lng);
  if(Number.isFinite(movedLat) && Number.isFinite(movedLng)){
    return coarsenLatLngForCity(movedLat, movedLng);
  }
  const settings = typeof sortSettings !== 'undefined' ? sortSettings : null;
  const lat = settings && Number(settings.homeCityLat);
  const lng = settings && Number(settings.homeCityLng);
  if(Number.isFinite(lat) && Number.isFinite(lng))return {lat, lng};
  if(typeof currentCoord !== 'undefined' && currentCoord && Number.isFinite(currentCoord.lat) && Number.isFinite(currentCoord.lng)){
    return coarsenLatLngForCity(currentCoord.lat, currentCoord.lng);
  }
  return null;
}

function homeCitySearchParts(){
  const settings = typeof sortSettings !== 'undefined' ? sortSettings : null;
  const label = String(settings && settings.homeCityName || '').trim();
  const bits = label.split(',').map(part => part.trim()).filter(Boolean);
  return {label, city:bits[0] || '', country:bits.slice(1).join(', ')};
}

function geocodeLang(){
  let lang = 'en';
  try{ lang = String(navigator.language || 'en').slice(0,2).toLowerCase(); }catch{ /* keep en */ }
  return /^[a-z]{2}$/.test(lang) ? lang : 'en';
}

function geocodeQueryLooksLikeStreet(query){
  const q = String(query || '').trim();
  if(/^\d+\s+\S+/.test(q))return true;
  return /\b(street|avenue|road|boulevard|lane|drive|court|place|terrace|parkway|highway|crescent|st|ave|rd|blvd|ln|dr|ct|pl|ter|pkwy|hwy|cres)\.?$/i.test(q);
}

function geocodeQueryHasLocality(query){
  return /,/.test(String(query || ''));
}

// Category searches ("gym", "library", "coffee") are a different question from
// name searches: the user wants the nearest venue of a kind, not venues whose
// name happens to contain the word. Photon supports OSM tag filters, which
// upgrade the candidate pool — a name search for "gym" never surfaces
// "Planet Fitness", but an amenity-filtered search does. Plain Photon text
// search stays as the fallback when a filtered request comes back empty.
const PLACE_CATEGORY_LEXICON = [
  {re:/^(gyms?|fitness|workout)$/, tags:['leisure:fitness_centre','leisure:sports_centre']},
  {re:/^(librar(y|ies))$/, tags:['amenity:library']},
  {re:/^(cafes?|coffee|coffeeshop|starbucks|espresso)$/, tags:['amenity:cafe']},
  {re:/^(restaurants?|dinner|lunch|eat|food)$/, tags:['amenity:restaurant','amenity:fast_food']},
  {re:/^(pizza|burgers?|fastfood|takeaway|takeout)$/, tags:['amenity:fast_food','amenity:restaurant']},
  {re:/^(mosques?|masjid(s)?)$/, tags:['amenity:place_of_worship']},
  {re:/^(church(es)?)$/, tags:['amenity:place_of_worship']},
  {re:/^(grocer(y|ies)|groceries|supermarkets?|superstore)$/, tags:['shop:supermarket','shop:grocery']},
  {re:/^(pharmac(y|ies)|drugstore|drugstores|chemist)$/, tags:['amenity:pharmacy']},
  {re:/^(hospitals?|emergency)$/, tags:['amenity:hospital','amenity:clinic','amenity:doctors']},
  {re:/^(clinic(s)?|doctors?|dentists?)$/, tags:['amenity:doctors','amenity:clinic','amenity:dentist']},
  {re:/^(banks?|atms?)$/, tags:['amenity:bank','amenity:atm']},
  {re:/^(gas|gasstation|fuel|petrol)$/, tags:['amenity:fuel']},
  {re:/^(parks?|playground|playgrounds)$/, tags:['leisure:park','leisure:playground']},
  {re:/^(schools?|academy)$/, tags:['amenity:school']},
  {re:/^(universit(y|ies)|colleges?)$/, tags:['amenity:university','amenity:college']},
  {re:/^(malls?|shopping|plaza|market)$/, tags:['shop:mall','shop:supermarket']},
  {re:/^(museums?|galleries?)$/, tags:['tourism:museum','tourism:gallery']},
  {re:/^(cinemas?|movies?|theat(er|re)?)$/, tags:['amenity:cinema','amenity:theatre']},
  {re:/^(bars?|pubs?)$/, tags:['amenity:bar','amenity:pub']},
  {re:/^(hotels?|motels?|inn)$/, tags:['tourism:hotel','tourism:motel']},
  {re:/^(baker(y|ies))$/, tags:['shop:bakery']},
  {re:/^(barbers?|salon|salons|haircut|hairsalon|hairdresser)$/, tags:['shop:hairdresser','shop:beauty']},
  {re:/^(laundr(y|omat)|dryclean(ing|ers)?)$/, tags:['shop:laundry','shop:dry_cleaning']},
  {re:/^(airports?)$/, tags:['aeroway:aerodrome']},
  {re:/^(stations?|trainstation|subway|metro)$/, tags:['railway:station','amenity:bus_station']},
  {re:/^(zoos?)$/, tags:['tourism:zoo']},
  {re:/^(hardware|home ?depot|lowes)$/, tags:['shop:do_it_yourself','shop:hardware']},
  {re:/^(clothes|clothing|shoes)$/, tags:['shop:clothes','shop:shoes']},
  {re:/^(books|bookstore|bookshop)$/, tags:['shop:books']},
  {re:/^(post ?office)$/, tags:['amenity:post_office']},
  {re:/^(police)$/, tags:['amenity:police']},
  {re:/^(fire ?station)$/, tags:['amenity:fire_station']}
];

// PURE: category OSM tag filters for a query, or null. Only short queries can
// be categories — "gym near me" counts, "gym on Main Street" does not.
// Matching ignores separators, so "coffee shop" hits the coffeeshop pattern.
function geocodeOsmTagsForQuery(query){
  const text = geocodeFold(query).replace(/\s+near me$/,'').trim();
  if(!text || text.length > 16)return null;
  const words = text.split(' ');
  if(words.length > 2)return null;
  const compact = text.replace(/[\s_-]+/g,'');
  for(const entry of PLACE_CATEGORY_LEXICON){
    if(entry.re.test(compact))return entry.tags;
  }
  return null;
}

function viewboxAround(lat, lng, km){
  const dLat = km / 111;
  const cos = Math.cos(Number(lat) * Math.PI / 180);
  const dLng = km / (111 * (Math.abs(cos) < 0.2 ? 0.2 : Math.abs(cos)));
  return {
    minLat:Math.max(-90, lat - dLat),
    maxLat:Math.min(90, lat + dLat),
    minLng:Math.max(-180, lng - dLng),
    maxLng:Math.min(180, lng + dLng)
  };
}

function boundsCenter(bounds){
  if(!bounds)return null;
  return {lat:(Number(bounds.minLat) + Number(bounds.maxLat)) / 2, lng:(Number(bounds.minLng) + Number(bounds.maxLng)) / 2};
}

function hitInsideBounds(hit, bounds){
  return hit.lat >= bounds.minLat && hit.lat <= bounds.maxLat
    && hit.lng >= bounds.minLng && hit.lng <= bounds.maxLng;
}

function geocodeFold(value){
  return String(value || '').toLocaleLowerCase().replace(/\s+/g,' ').trim();
}

// PURE: score one candidate for the ranked results page. Text match strength
// is the same everywhere; distance weighting depends on the search scope.
//   near — distance dominates. A perfect name match 100 km out is not the
//          place the user meant (searching "library" used to rank three
//          buildings named exactly "Library" 97-186 km away above the real
//          library 1.6 km away). Google ranks nearest-good first, so do we.
//   map  — bounds already hard-filter; keep the old soft centre penalty.
//   anywhere — focus is null; text alone.
function geocodeHitScore(query, hit, focus, opts = {}){
  const q = geocodeFold(query);
  const name = geocodeFold(hit.name);
  const address = geocodeFold(hit.address);
  const hay = `${name} ${address}`.trim();
  let score = 0;
  if(q && (name === q || address === q))score += 100;
  else if(q && (name.startsWith(q) || address.startsWith(q) || hay.startsWith(q)))score += 80;
  else if(q && hay.includes(q))score += 60;
  else if(q){
    const tokens = q.split(' ').filter(token => token.length > 1 || /^\d+$/.test(token));
    if(tokens.length){
      const matched = tokens.filter(token => hay.includes(token)).length;
      score += (matched / tokens.length) * 50;
    }
  }
  if(/^\d/.test(q) && /house|building|residential|street|road|address/.test(String(hit.layer || '')))score += 12;
  const metres = (focus && Number.isFinite(focus.lat) && Number.isFinite(focus.lng))
    ? haversineMetres(focus.lat, focus.lng, hit.lat, hit.lng)
    : null;
  if(metres != null && opts.scope === 'near'){
    if(metres <= 1500)score += 30;
    else if(metres <= 5000)score += 24;
    else if(metres <= 15000)score += 15;
    else if(metres <= 30000)score += 5;
    else if(metres <= 60000)score -= 15;
    else if(metres <= 150000)score -= 40;
    else score -= 60;
    // OSM buildings that merely carry the query as a name ("Library" the
    // house) drown real venues for category searches. Demote them unless the
    // whole name matched exactly nearby — that is an address the user wants.
    if(!opts.streetQuery && hit.layer === 'house' && name !== q)score -= 25;
  }else if(metres != null){
    if(metres <= 30000)score -= metres / 4000;
    else score -= 8 + Math.min(36, (metres - 30000) / 80000);
  }
  return score;
}

function rankGeocodeHits(query, hits, focus, opts = {}){
  const scored = hits.map((hit, index) => ({hit, index, score:geocodeHitScore(query, hit, focus, opts)}));
  scored.sort((a, b) => b.score - a.score || a.index - b.index);
  const kept = [];
  for(const row of scored){
    const hit = row.hit;
    // Two rows are the same place when they sit within a few hundred metres —
    // same name (a venue's node and its way), or same address text. Address
    // equality alone once merged two different venues that only shared a
    // city-level address, hiding the nearer library behind the farther one.
    const duplicate = kept.some(existing => {
      const metres = haversineMetres(existing.lat, existing.lng, hit.lat, hit.lng);
      if(metres >= 400)return false;
      if(geocodeFold(existing.name) === geocodeFold(hit.name))return true;
      const addressKey = geocodeFold(hit.address);
      return Boolean(addressKey) && addressKey === geocodeFold(existing.address);
    });
    if(!duplicate)kept.push(hit);
  }
  return kept;
}

function formatGeocodeDistance(metres){
  if(!Number.isFinite(metres) || metres < 0)return '';
  if(metres < 120)return 'here';
  if(metres < 950)return `${Math.max(50, Math.round(metres / 50) * 50)} m`;
  const km = metres / 1000;
  if(km < 10){
    const rounded = Math.round(km * 10) / 10;
    return `${Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)} km`;
  }
  return `${Math.round(km).toLocaleString()} km`;
}

async function geocodeCollect(query, opts){
  const scope = opts.scope;
  const hardBounds = scope === 'map' ? normalizeGeocodeBounds(opts.bounds) : null;
  if(scope === 'map' && !hardBounds){
    return {ranked:[], responded:true, rankFocus:null};
  }
  const bias = scope === 'near' ? geocodeNearBias(opts.focus) : null;
  const parts = homeCitySearchParts();
  const appendCity = scope === 'near' && !opts.widen && geocodeQueryLooksLikeStreet(query) && !geocodeQueryHasLocality(query) && !!parts.city;
  const streetLayers = scope !== 'anywhere' && !opts.widen && !opts.layers && geocodeQueryLooksLikeStreet(query);
  const categoryTags = scope !== 'map' && !opts.widen ? geocodeOsmTagsForQuery(query) : null;
  const context = {
    bias:hardBounds ? null : bias,
    bounds:hardBounds || (bias ? viewboxAround(bias.lat, bias.lng, 40) : null),
    hardBounds:!!hardBounds,
    boundedNear:scope === 'near',
    layers:opts.layers || (streetLayers ? ['house','street'] : null),
    osmTags:categoryTags,
    lang:geocodeLang(),
    structured:!!appendCity,
    street:query,
    city:appendCity ? parts.city : '',
    country:appendCity ? parts.country : ''
  };
  const photonQuery = appendCity ? `${query}, ${parts.label}` : query;
  const photon = await geocodeSearchPhoton(photonQuery, opts.ask, context);
  let photonHits = photon.hits;
  // A category filter can be stricter than OSM's naming — if the filtered
  // request found nothing but the provider answered, retry the plain text
  // query so a missing tag never blanks the results.
  if(categoryTags && !photonHits.length && photon.ok){
    const retry = await geocodeSearchPhoton(photonQuery, opts.ask, {...context, osmTags:null});
    if(retry.ok)photonHits = retry.hits;
  }
  const nominatim = opts.photonOnly ? {ok:false, hits:[]} : await geocodeSearchNominatim(query, opts.ask, context);
  let hits = photonHits.concat(nominatim.hits);
  if(hardBounds)hits = hits.filter(hit => hitInsideBounds(hit, hardBounds));
  const rankFocus = hardBounds ? boundsCenter(hardBounds) : bias;
  return {
    ranked:rankGeocodeHits(query, hits, rankFocus, {
      scope,
      streetQuery:geocodeQueryLooksLikeStreet(query)
    }),
    responded:!!(photon.ok || nominatim.ok),
    rankFocus
  };
}

function normalizeGeocodeBounds(bounds){
  if(!bounds)return null;
  const minLat = Number(bounds.minLat);
  const maxLat = Number(bounds.maxLat);
  const minLng = Number(bounds.minLng);
  const maxLng = Number(bounds.maxLng);
  if(![minLat, maxLat, minLng, maxLng].every(Number.isFinite))return null;
  if(minLat >= maxLat || minLng >= maxLng)return null;
  if(minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180)return null;
  return {minLat, maxLat, minLng, maxLng};
}

async function fetchJsonWithTimeout(url,timeoutMs = GEOCODE_FETCH_TIMEOUT_MS){
  const res = await Promise.race([
    fetch(url,{ headers:{ 'Accept':'application/json' } }),
    new Promise((_,reject) => setTimeout(() => reject(new Error('geocode-timeout')),timeoutMs))
  ]);
  if(!res || !res.ok)throw new Error('geocode-http');
  return res.json();
}

function normalizeGeocodeHit(name,address,lat,lng,extra){
  const la = Number(lat);
  const ln = Number(lng);
  if(!Number.isFinite(la) || la < -90 || la > 90 || !Number.isFinite(ln) || ln < -180 || ln > 180)return null;
  const hit = {
    name:String(name || '').trim().slice(0,48) || 'Place',
    address:String(address || '').trim().slice(0,120),
    lat:la, lng:ln
  };
  const code = String(extra && extra.countryCode || '').trim().toUpperCase();
  if(/^[A-Z]{2}$/.test(code))hit.countryCode = code;
  const layer = String(extra && extra.layer || '').trim().toLowerCase();
  if(layer)hit.layer = layer;
  // OSM identity + venue type + opening hours, when the provider carries
  // them. A search pick can then resolve the place's tags in one /lookup call
  // instead of guessing from a reverse geocode that may snap to its car park.
  const osmType = String(extra && extra.osmType || '').trim().toLowerCase();
  const osmId = Number(extra && extra.osmId);
  if(/^[nwr]$/.test(osmType) && Number.isFinite(osmId) && osmId > 0){
    hit.osmType = osmType;
    hit.osmId = osmId;
  }
  const placeType = normalizePlaceType(extra && extra.placeType);
  if(placeType)hit.placeType = placeType;
  const hours = String(extra && extra.openingHours || '').trim();
  if(hours)hit.openingHours = hours.slice(0,160);
  return hit;
}

// PURE: map a Nominatim category/type pair onto the venue slug we store.
// Roads, buildings, and car parks are not venue types — a reverse geocode or
// a street hit that snaps to one must not auto-fill the place type.
const NON_VENUE_OSM_TYPES = /^(\d{4}|aeroway|allotments|amenity|apartments|area|barrier|bicycle|boundary|building|bus_stop|construction|craft|detached|drive_through|driveway|emergency|footway|fuel|healthcare|highway|historic|house|houseboat|landuse|layby|leisure|man_made|military|natural|nearest|office|parking|parking_entrance|parking_space|path|pedestrian|place|plaza|railway|residential|retail|road|roof|service|site|street|surface|terrace|tourism|track|trunk|unclassified|utility|waterway|yes)$/;
function osmVenuePlaceType(category,type){
  const t = normalizePlaceType(type);
  if(!t || NON_VENUE_OSM_TYPES.test(t))return '';
  return t;
}

function geocodeParamCoord(value){
  return String(Math.round(Number(value) * 1e5) / 1e5);
}

function photonSearchUrl(query, limit, context){
  const params = new URLSearchParams();
  params.set('q', query);
  params.set('limit', String(limit));
  params.set('lang', (context && context.lang) || 'en');
  if(context && context.hardBounds && context.bounds){
    const box = context.bounds;
    params.set('bbox', [box.minLng, box.minLat, box.maxLng, box.maxLat].map(geocodeParamCoord).join(','));
  }else if(context && context.bias){
    params.set('lat', geocodeParamCoord(context.bias.lat));
    params.set('lon', geocodeParamCoord(context.bias.lng));
    // Street-level bias for "near" searches (city-scale zoom 11 with a soft
    // 0.25 scale let three far-away "Library" buildings outrank the real
    // library 1.6 km away).
    params.set('zoom', '14');
    params.set('location_bias_scale', '0.5');
  }
  for(const layer of (context && context.layers) || []){
    if(layer)params.append('layer', layer);
  }
  for(const tag of (context && context.osmTags) || []){
    if(tag)params.append('osm_tag', tag);
  }
  return `${PHOTON_BASE}/api/?${params}`;
}

function nominatimSearchUrl(query, limit, context){
  const params = new URLSearchParams();
  params.set('format', 'json');
  params.set('limit', String(limit));
  params.set('addressdetails', '1');
  params.set('extratags', '1');
  params.set('dedupe', '1');
  params.set('accept-language', (context && context.lang) || 'en');
  if(context && context.structured){
    params.set('street', context.street || query);
    if(context.city)params.set('city', context.city);
    if(context.country)params.set('country', context.country);
  }else{
    params.set('q', query);
  }
  if(context && context.bounds){
    const box = context.bounds;
    params.set('viewbox', [box.minLng, box.maxLat, box.maxLng, box.minLat].map(geocodeParamCoord).join(','));
    // Near-home is a hard area now. bounded=0 made "library" near home return
    // worldwide noise (Chicago, Turkmenistan, India) that then competed in
    // ranking; the well-known-far-place escape hatch stays with Photon, which
    // keeps its soft bias.
    params.set('bounded', (context.hardBounds || context.boundedNear) ? '1' : '0');
  }
  return `${NOMINATIM_BASE}/search?${params}`;
}

function uniqueGeocodeParts(parts){
  const out = [];
  for(const part of parts){
    const text = String(part || '').trim();
    if(!text)continue;
    if(out.some(existing => existing.toLocaleLowerCase() === text.toLocaleLowerCase()))continue;
    out.push(text);
  }
  return out;
}

async function geocodeSearchPhoton(query, limit, context){
  try{
    const url = photonSearchUrl(query, limit, context || {});
    const json = await fetchJsonWithTimeout(url);
    const features = json && Array.isArray(json.features) ? json.features : [];
    return {
      ok:true,
      hits:features.map(f=>{
        const props = f && f.properties || {};
        const coords = f && f.geometry && f.geometry.coordinates;
        const lng = coords && coords[0];
        const lat = coords && coords[1];
        const streetLine = [props.housenumber, props.street].filter(Boolean).join(' ');
        const locality = props.city || props.town || props.village || props.locality || '';
        const address = uniqueGeocodeParts([streetLine, locality, props.state, props.postcode, props.country]).join(', ');
        const name = props.name || streetLine || (address.split(',')[0] || 'Place');
        return normalizeGeocodeHit(name, address || name, lat, lng, {
          countryCode:props.countrycode,
          layer:props.type || props.osm_value || '',
          osmType:props.osm_type,
          osmId:props.osm_id,
          placeType:osmVenuePlaceType(props.osm_key || '', props.osm_value || '')
        });
      }).filter(Boolean)
    };
  }catch{
    return {ok:false, hits:[]};
  }
}

async function geocodeSearchNominatim(query, limit, context){
  try{
    const url = nominatimSearchUrl(query, limit, context || {});
    const json = await fetchJsonWithTimeout(url);
    if(!Array.isArray(json))return {ok:true, hits:[]};
    return {
      ok:true,
      hits:json.map(r=>{
        const display = String(r.display_name || '');
        const comma = display.indexOf(',');
        const name = (comma >= 0 ? display.slice(0, comma) : display).trim();
        const addr = r.address || {};
        const extras = r.extratags || {};
        return normalizeGeocodeHit(name, display, r.lat, r.lon, {
          countryCode:addr.country_code,
          layer:r.type || r.addresstype || '',
          osmType:r.osm_type,
          osmId:r.osm_id,
          placeType:osmVenuePlaceType(r.category || '', r.type || r.addresstype || ''),
          openingHours:extras.opening_hours
        });
      }).filter(Boolean)
    };
  }catch{
    return {ok:false, hits:[]};
  }
}

// ASYNC: reverse-geocode a pin into {name,address,lat,lng} (or null).
async function reverseGeocode(lat,lng){
  if(!Number.isFinite(lat) || !Number.isFinite(lng))return null;
  const photon = await reverseGeocodePhoton(lat,lng);
  if(photon)return photon;
  return reverseGeocodeNominatim(lat,lng);
}

async function reverseGeocodePhoton(lat,lng){
  try{
    const url = `${PHOTON_BASE}/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`;
    const json = await fetchJsonWithTimeout(url);
    const f = json && Array.isArray(json.features) && json.features[0];
    if(!f)return null;
    const props = f.properties || {};
    const parts = [props.name, props.street, props.housenumber, props.city || props.town || props.village, props.state, props.country]
      .filter(Boolean);
    const address = parts.join(', ') || '';
    const name = props.name || props.street || (address.split(',')[0] || '');
    return normalizeGeocodeHit(name || 'Place',address,lat,lng);
  }catch{
    return null;
  }
}

async function reverseGeocodeNominatim(lat,lng){
  try{
    const url = `${NOMINATIM_BASE}/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=18&addressdetails=1`;
    const json = await fetchJsonWithTimeout(url);
    const display = String(json && json.display_name || '');
    if(!display)return { name:'', address:'', lat, lng };
    const comma = display.indexOf(',');
    return normalizeGeocodeHit(
      (comma >= 0 ? display.slice(0,comma) : display).trim(),
      display,
      lat, lng
    );
  }catch{
    return null;
  }
}

// ─────────────────────────────────────────────────────────────────────────
// PLACE DETAILS — venue type + opening hours for a picked place.
//
// OSM publishes both (tags like amenity=fitness_centre and
// opening_hours=Mo-Fr 06:00-23:00). The path depends on how the place was
// chosen:
//   • a search hit from Photon/Nominatim carries osm_type/osm_id → Nominatim
//     /lookup returns that exact object's tags in one request;
//   • a dropped pin has no id → a reverse geocode, trusted only when it lands
//     on a venue (it snaps to the car park or the road for most pins).
// Everything is best-effort and user-editable: a missing tag just means no
// auto-fill.
// ─────────────────────────────────────────────────────────────────────────

// ASYNC: look up the selected OSM feature by ID. Reverse geocoding can
// return a neighbouring venue and its hours, so do not use it for details.
async function lookupOsmPlaceDetails(hit){
  if(!/^[nwr]$/i.test(hit.osmType) || !/^\d+$/.test(hit.osmId))return null;
  const url = `${NOMINATIM_BASE}/lookup?osm_ids=${encodeURIComponent(hit.osmType.toUpperCase() + hit.osmId)}&format=json&extratags=1&accept-language=${geocodeLang()}`;
  try{
    const json = await fetchJsonWithTimeout(url);
    const row = Array.isArray(json) && json[0];
    if(!row)return null;
    return {
      placeType:hit.placeType || osmVenuePlaceType(row.category || '', row.type || ''),
      openingHours:String(row.extratags?.opening_hours || '').trim()
    };
  }catch{
    return null;
  }
}

// The planner supports one continuous window per day. Parse weekly rules
// that fit that model, including weekday lists and explicitly closed days.
// Time specs stay strict — split shifts, open-ended and overnight spans are
// not approximated into planner constraints. Holiday/seasonal/comment rules
// ("PH off", "PH \"See Website\"", "SH off", month ranges) carry no weekly
// hours, though — skip them instead of failing the string: real chains tag
// those constantly and the venue's weekly rules are still usable.
function parseOsmOpeningHours(value){
  const raw = String(value || '').trim();
  const invalid = {ok:false};
  if(raw === '24/7')return {ok:true,hoursByDay:null,closedDays:[],defaultStart:0,defaultEnd:1439};
  const weekdays = ['su','mo','tu','we','th','fr','sa'];
  const dayPattern = /^(su|mo|tu|we|th|fr|sa)(?:-(su|mo|tu|we|th|fr|sa))?$/;
  const skipPattern = /(^|\s)(ph|sh|vh)\b|^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b|\bweek\b|sunrise|sunset|dawn|dusk|"/;
  const hoursByDay = {};
  const time = token=>{
    const [hour,minute] = token.split(':').map(Number);
    if(minute > 59 || hour > 24 || (hour === 24 && minute !== 0))return NaN;
    return hour * 60 + minute;
  };
  for(const rule of raw.toLowerCase().split(';')){
    const trimmed = rule.trim();
    if(!trimmed || skipPattern.test(trimmed))continue;
    const space = trimmed.indexOf(' ');
    if(space < 0)return invalid;
    const dayList = trimmed.slice(0,space);
    const timeSpec = trimmed.slice(space + 1).trim();
    let hours = null;
    if(!/^(closed|off)$/.test(timeSpec)){
      const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(timeSpec);
      if(!m)return invalid;
      const start = time(m[1]);
      const end = time(m[2]);
      if(!(start < end))return invalid;
      hours = {start,end:Math.min(end,1439)};
      if(hours.start === hours.end)return invalid;
    }
    for(const part of dayList.split(',')){
      const day = dayPattern.exec(part);
      if(!day)return invalid;
      const from = weekdays.indexOf(day[1]);
      const through = weekdays.indexOf(day[2] || day[1]);
      for(let d = from;;d = (d + 1) % 7){
        if(Object.hasOwn(hoursByDay,d))return invalid;
        hoursByDay[d] = hours;
        if(d === through)break;
      }
    }
  }
  const open = Object.values(hoursByDay).filter(Boolean);
  if(!open.length)return invalid;
  const closedDays = [];
  for(let d = 0; d < 7; d++){
    if(!hoursByDay[d]){
      hoursByDay[d] = null;
      closedDays.push(d);
    }
  }
  return {
    ok:true,hoursByDay,closedDays,
    defaultStart:Math.min(...open.map(hours=>hours.start)),
    defaultEnd:Math.max(...open.map(hours=>hours.end))
  };
}

// PURE: a starter emoji for a venue type. The settings row keeps whatever the
// user picks; this only fills the blank.
const PLACE_TYPE_EMOJI = {
  fitness_centre:'🏋️', sports_centre:'🏋️', gym:'🏋️',
  supermarket:'🛒', grocery:'🛒', convenience:'🛒', greengrocer:'🧺',
  mosque:'🕌', place_of_worship:'🛐', church:'⛪', synagogue:'🕍', temple:'🛕',
  cafe:'☕', coffee:'☕', library:'📚', books:'📖',
  restaurant:'🍽️', fast_food:'🍔', ice_cream:'🍦', deli:'🥪', bakery:'🥐',
  pharmacy:'💊', hospital:'🏥', clinic:'🩺', doctors:'🩺', dentist:'🦷',
  bank:'🏦', atm:'🏧', fuel:'⛽', parking:'🅿️',
  park:'🌳', playground:'🛝', garden:'🌷', nature_reserve:'🌲',
  school:'🏫', kindergarten:'🧸', university:'🎓', college:'🎓',
  museum:'🏛️', gallery:'🖼️', cinema:'🎬', theatre:'🎭',
  bar:'🍺', pub:'🍺', hotel:'🏨', motel:'🏨', guest_house:'🛏️',
  hairdresser:'💇', beauty:'💅', laundry:'🧺', dry_cleaning:'🧺',
  post_office:'📮', police:'🚓', fire_station:'🚒', townhall:'🏛️',
  aerodrome:'✈️', station:'🚉', bus_station:'🚌', bus_stop:'🚌',
  zoo:'🦁', mall:'🛍️', clothes:'👗', shoes:'👟', jewelry:'💎',
  do_it_yourself:'🔨', hardware:'🔨', car_repair:'🔧', car:'🚗',
  veterinary:'🐾', pet:'🐾', stadium:'🏟️', sports_hall:'🏸',
  community_centre:'🏠', events_venue:'🎪', nightclub:'🪩', karaoke:'🎤',
  massage:'💆', tattoo:'🖋️', optician:'👓', florist:'💐', gift:'🎁',
  phone:'📱', electronics:'💻', computer:'💻', mobile_phone:'📱',
  copyshop:'🖨️', travel_agent:'🧳', chalet:'🏔️', attraction:'🎡'
};

function emojiForPlaceType(placeType){
  const key = normalizePlaceType(placeType);
  return Object.hasOwn(PLACE_TYPE_EMOJI,key) ? PLACE_TYPE_EMOJI[key] : '';
}

// PURE: human label for a venue type slug. "fitness_centre" reads badly; the
// chips and summaries say "gym".
const PLACE_TYPE_LABELS = {
  fitness_centre:'gym', sports_centre:'sports centre', place_of_worship:'place of worship',
  fast_food:'fast food', do_it_yourself:'hardware', dry_cleaning:'dry cleaning',
  bus_station:'bus station', bus_stop:'bus stop', aerodrome:'airport',
  ice_cream:'ice cream', mobile_phone:'phone store', events_venue:'event space',
  community_centre:'community hall', veterinary:'vet', car_repair:'car repair',
  townhall:'town hall', fire_station:'fire station', post_office:'post office'
};

function placeTypeLabel(placeType){
  const key = normalizePlaceType(placeType);
  if(!key)return '';
  if(Object.hasOwn(PLACE_TYPE_LABELS,key))return PLACE_TYPE_LABELS[key];
  return key.replace(/_/g,' ');
}

// PURE: build a "City, Country" label from structured geocoder address fields.
function formatCityLabel(locality,country){
  const city = String(locality || '').trim();
  const nation = String(country || '').trim();
  const name = [city, nation].filter(Boolean).join(', ');
  return name ? name.slice(0,80) : '';
}

// PURE: snap coords to a ~1 km grid before city reverse-geocode so a live GPS
// fix is not sent to Photon/Nominatim. Idempotent at CITY_LOOKUP_COORD_DECIMALS.
function coarsenLatLngForCity(lat,lng){
  const decimals = typeof CITY_LOOKUP_COORD_DECIMALS === 'number' ? CITY_LOOKUP_COORD_DECIMALS : 2;
  const q = 10 ** decimals;
  const coarseLat = Math.round(Number(lat) * q) / q;
  const coarseLng = Math.round(Number(lng) * q) / q;
  if(!Number.isFinite(coarseLat) || !Number.isFinite(coarseLng))return null;
  if(Math.abs(coarseLat) > 90 || Math.abs(coarseLng) > 180)return null;
  return {lat:coarseLat, lng:coarseLng};
}

// ASYNC: reverse-geocode coords into a general city label for homeCity*.
// Prefers city/town/village over street-level place names. Returns
// {name,lat,lng,countryCode} or null when neither Photon nor Nominatim yields
// a locality. countryCode (ISO 3166-1 alpha-2) feeds the temperature-unit
// inference; both geocoders provide it without an extra request.
async function reverseGeocodeCity(lat,lng){
  const coarse = coarsenLatLngForCity(lat,lng);
  if(!coarse)return null;
  lat = coarse.lat;
  lng = coarse.lng;
  try{
    const url = `${PHOTON_BASE}/reverse?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&lang=en`;
    const json = await fetchJsonWithTimeout(url);
    const f = json && Array.isArray(json.features) && json.features[0];
    const props = (f && f.properties) || {};
    const locality = props.city || props.town || props.village || props.municipality || props.county || props.state || '';
    const name = formatCityLabel(locality, props.country);
    if(name)return { name, lat, lng, countryCode: String(props.countrycode || '').trim().toUpperCase().slice(0,2) };
  }catch{ /* try Nominatim */ }
  try{
    const url = `${NOMINATIM_BASE}/reverse?format=json&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=10&addressdetails=1`;
    const json = await fetchJsonWithTimeout(url);
    const addr = (json && json.address) || {};
    const locality = addr.city || addr.town || addr.village || addr.municipality || addr.county || addr.state || '';
    const name = formatCityLabel(locality, addr.country);
    if(name)return { name, lat, lng, countryCode: String(addr.country_code || '').trim().toUpperCase().slice(0,2) };
  }catch{ /* fall through */ }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────
// CACHE PERSISTENCE — debounced writes through the normal settings path so a
// burst of edge refreshes coalesces into one localStorage write.
// ─────────────────────────────────────────────────────────────────────────

let persistTravelTimer = null;

// IMPURE: coalesce travel-cache writes. Multiple refreshEdge calls within the
// window produce a single saveSortSettings() call, keeping localStorage churn
// bounded even while warming a full matrix.
function persistTravelDebounced(){
  if(persistTravelTimer)return;
  persistTravelTimer = setTimeout(() => {
    persistTravelTimer = null;
    try{ if(typeof saveSortSettings === 'function')saveSortSettings(sortSettings); }catch{ /* best-effort */ }
  },2000);
}

// Hook the render layer can set to re-render after a background refresh lands.
// today-view/main wire this in Phase 6; harmless until then.
let onTravelRefresh = null;

// IMPURE: flush any pending travel-cache write immediately (used on teardown /
// before a backup export so the cache on disk matches memory).
function flushTravelCache(){
  if(persistTravelTimer){ clearTimeout(persistTravelTimer); persistTravelTimer = null; }
  try{ if(typeof saveSortSettings === 'function')saveSortSettings(sortSettings); }catch{ /* best-effort */ }
}

// ─────────────────────────────────────────────────────────────────────────
// GEOLOCATION — opt-in live position → matched location id. Raw coords are
// ephemeral (never persisted); only the matched id is written as
// lastKnownLocationId.
//
// iOS / PWA notes:
//   • Must run in a secure context (HTTPS or localhost).
//   • The first prompt must be triggered by a direct user gesture (tap).
//     Do not await network/UI work before calling getCurrentPosition.
//   • Once granted, later quiet resumes (watch / page load) are allowed.
//   • navigator.permissions.query({name:'geolocation'}) is unreliable on iOS
//     — we treat it as optional and always fall back to getCurrentPosition.
// ─────────────────────────────────────────────────────────────────────────

let currentCoord = null;
let geoWatchId = null;
let locationPermissionPending = null;
let locationAllowCallback = null;
let locationAccessEpoch = 0;

function isIosDevice(){
  const ua = navigator.userAgent || '';
  return /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalonePwa(){
  return window.matchMedia('(display-mode: standalone)').matches
    || window.navigator.standalone === true;
}

// PURE: human help when the OS blocks location.
function locationDeniedHelpMessage(){
  if(window.TingsNative?.platform === 'ios')return 'Open Settings → Privacy & Security → Location Services → Tings. Choose While Using the App, then try again.';
  if(isIosDevice()){
    if(isStandalonePwa()){
      return 'Location is off for Tings. On iPhone: Settings → Privacy & Security → Location Services → enable for this app (or Safari Websites → your site), then tap Enable location again.';
    }
    return 'Location is off. On iPhone: Settings → Safari → Location (or Settings → Privacy & Security → Location Services → Safari Websites), allow access, then try again.';
  }
  return 'Location permission denied. Enable it for this site in your browser settings, then try again.';
}

function setLocationOptIn(on){
  const s = sortSettings || loadSortSettings();
  const next = Boolean(on);
  if(s.locationOptIn === next)return;
  if(typeof updateSortSetting === 'function')updateSortSetting({locationOptIn:next},{renderNow:false});
  else saveSortSettings({...s,locationOptIn:next});
  if(typeof queueNativeBackgroundSnapshot === 'function')queueNativeBackgroundSnapshot();
}

function syncPresenceChrome(){
  if(typeof renderHomeTagFilter === 'function' && typeof load === 'function' && $('home-tag-filter')){
    renderHomeTagFilter(load());
  }
  if(typeof syncAppBarChrome === 'function')syncAppBarChrome();
  if($('presence-picker-sheet')?.classList.contains('open') && typeof renderPresencePickerBody === 'function'){
    renderPresencePickerBody();
  }
  if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
}

function applyGeoPosition(pos,{updateAnchor = true} = {}){
  if(!pos || !pos.coords)return null;
  const lat = Number(pos.coords.latitude);
  const lng = Number(pos.coords.longitude);
  if(!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180)return null;
  const accuracy = Number(pos.coords.accuracy);
  const ts = Number(pos.timestamp);
  const at = Number.isFinite(ts) && ts > 0 ? ts : Date.now();
  const prevAt = currentCoord && Number.isFinite(currentCoord.at) ? currentCoord.at : 0;
  // Never let an older cached/out-of-order fix move the user backwards or
  // record a stale live visit over a newer observation.
  if(prevAt > 0 && at < prevAt)return null;
  const s = sortSettings || {};
  const locs = s.locations;
  const prevCoord = updateAnchor && currentCoord ? { lat:currentCoord.lat, lng:currentCoord.lng } : null;
  const prevPresence = updateAnchor && typeof locationPresence === 'function' ? locationPresence(locs) : null;
  const prevOppSig = updateAnchor && typeof opportunityProximitySignature === 'function' && typeof load === 'function'
    ? opportunityProximitySignature(load(), s, prevCoord) : '';
  currentCoord = {
    lat,
    lng,
    ...(Number.isFinite(accuracy) && accuracy >= 0 ? { accuracy } : {}),
    at
  };
  if(typeof queueLocationVisit === 'function')queueLocationVisit(pos).catch(()=>{});
  if(updateAnchor){
    // Seed lastKnown with the auto-detected match — but do NOT touch the
    // manual pin (a pinned "I am at" still wins in currentLocationId).
    const id = matchLocationId(currentCoord.lat,currentCoord.lng,locs);
    let notified = false;
    if(id)notified = Boolean(setAutoLocationId(id));
    const pinned = Boolean(cleanLocationId(s.pinnedLocationId));
    const movedMetres = prevCoord ? haversineMetres(prevCoord.lat,prevCoord.lng,currentCoord.lat,currentCoord.lng) : Infinity;
    if(movedMetres > CURRENT_COORD_RECOMPUTE_METRES)clearCurrentCoordEdgeCache();
    const nextPresence = typeof locationPresence === 'function' ? locationPresence(locs) : null;
    const nextOppSig = typeof opportunityProximitySignature === 'function' && typeof load === 'function'
      ? opportunityProximitySignature(load(), s, currentCoord) : '';
    const presenceChanged = Boolean(prevPresence && nextPresence
      && (prevPresence.kind !== nextPresence.kind || prevPresence.id !== nextPresence.id || prevPresence.gps !== nextPresence.gps));
    const oppChanged = nextOppSig !== prevOppSig;
    // Leaving a saved place or moving to/between unsaved places never calls
    // setAutoLocationId (matchLocationId is null). Trigger a location refresh
    // whenever presence, proximity triggers, or coarse (~100m) position moved
    // so Home's Current Place chip, travel from "here", and the agenda update.
    if(!notified && !pinned && (presenceChanged || oppChanged || movedMetres >= 100)){
      if(typeof onTravelRefresh === 'function')onTravelRefresh({manual:false});
      notified = true;
    }
    if(notified || presenceChanged){
      syncPresenceChrome();
      if(typeof queueNativeBackgroundSnapshot === 'function')queueNativeBackgroundSnapshot();
    }
  }
  return currentCoord;
}

function locationProvider(){
  return window.TingsNative?.geolocation || navigator.geolocation;
}

function locationContextAllowed(){
  return window.isSecureContext || Boolean(window.TingsNative?.geolocation);
}

function startLocationWatch(){
  if(!locationProvider() || geoWatchId != null)return;
  if(!(sortSettings || {}).locationOptIn)return;
  const watchEpoch = locationAccessEpoch;
  let thisWatchId = null;
  thisWatchId = locationProvider().watchPosition(
    p=>{
      // Ignore delayed callbacks from an earlier location session or replaced
      // watch without stopping whichever watch is currently active.
      if(watchEpoch !== locationAccessEpoch || (thisWatchId != null && geoWatchId !== thisWatchId))return;
      if(!(sortSettings || {}).locationOptIn){
        stopLocationWatch();
        return;
      }
      applyGeoPosition(p,{updateAnchor:true});
      // applyGeoPosition fires onTravelRefresh only when matched place,
      // presence, proximity trigger, or >=100m position actually changes.
      if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
    },
    error=>{
      if(watchEpoch !== locationAccessEpoch || (thisWatchId != null && geoWatchId !== thisWatchId))return;
      if(error?.code === 1 && window.TingsNative?.geolocation){
        setLocationOptIn(false);
        renderLocationAccessControl();
      }
      // Clear a stalled or failed watch so the next resume/tick can restart it
      // cleanly, without turning off locationOptIn (native fused location or a
      // later foreground fix may still succeed).
      stopLocationWatch();
    },
    {enableHighAccuracy:false, maximumAge:60000, timeout:20000}
  );
  geoWatchId = thisWatchId;
}

function stopLocationWatch(){
  if(geoWatchId != null && locationProvider()){
    try{ locationProvider().clearWatch(geoWatchId); }catch{ /* ignore */ }
  }
  geoWatchId = null;
}

function nativeFusedLocationAvailable(){
  return Boolean(window.TingsNative?.isNative
    && window.TingsNative.platform !== 'ios'
    && typeof window.TingsNative.background?.currentLocation === 'function');
}

function finishLocationAccessSuccess(pos,opts,reqEpoch){
  if(reqEpoch != null && reqEpoch !== locationAccessEpoch)return false;
  if(opts && opts.quiet && !(sortSettings || {}).locationOptIn)return false;
  const quiet = Boolean(opts && opts.quiet);
  applyGeoPosition(pos,{updateAnchor:!opts || opts.updateAnchor !== false});
  setLocationOptIn(true);
  startLocationWatch();
  if(!quiet && typeof showToast === 'function')showToast('location on');
  if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
  // User gesture: sync render for immediate feedback. Quiet reopen path:
  // applyGeoPosition triggers onTravelRefresh when place/position moved.
  if(!quiet && typeof render === 'function')render();
  // First grant only fills an empty city for a new user. Later GPS
  // ticks and re-enables must not move prayer/weather to a new town.
  if(!quiet && typeof maybeInferHomeCityFromPlace === 'function' && currentCoord){
    void maybeInferHomeCityFromPlace(currentCoord.lat, currentCoord.lng);
  }
  return true;
}

function finishLocationAccessError(status,opts,reqEpoch){
  if(reqEpoch != null && reqEpoch !== locationAccessEpoch)return false;
  if(opts && opts.quiet && !(sortSettings || {}).locationOptIn)return false;
  const quiet = Boolean(opts && opts.quiet);
  if(status === 'denied')setLocationOptIn(false);
  else if((sortSettings || {}).locationOptIn)startLocationWatch();
  if(!quiet && typeof showToast === 'function'){
    if(status === 'denied')showToast(locationDeniedHelpMessage(), 5000);
    else if(status === 'timeout'){
      showToast((sortSettings || {}).locationOptIn
        ? 'finding your location… will update when a signal arrives'
        : 'location timed out — try again outdoors or with Wi‑Fi', 5000);
    }
    else showToast('could not read your location', 5000);
  }
  if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
  return true;
}

// IMPURE: request permission + one-shot fix + start a low-power watch.
// MUST be called from a user-gesture handler on the first ask (iOS/PWA).
// Returns: 'granted' | 'denied' | 'unavailable' | 'timeout' | 'insecure' | 'unsupported' | 'cancelled'
function requestLocationAccess(opts = {}){
  const quiet = Boolean(opts.quiet);
  if(!locationContextAllowed()){
    if(!quiet && typeof showToast === 'function')showToast('Location needs a secure (HTTPS) page');
    return Promise.resolve('insecure');
  }
  const hasNativeFused = nativeFusedLocationAvailable();
  if(!locationProvider() && !hasNativeFused){
    if(!quiet && typeof showToast === 'function')showToast('Location not available on this device');
    return Promise.resolve('unsupported');
  }
  if(locationPermissionPending)return locationPermissionPending;

  const reqEpoch = locationAccessEpoch;
  const requestFromBrowser = ()=>new Promise(resolve=>{
    if(reqEpoch !== locationAccessEpoch || (quiet && !(sortSettings || {}).locationOptIn)){
      resolve('cancelled');
      return;
    }
    if(!locationProvider()){
      finishLocationAccessError('unavailable',opts,reqEpoch);
      resolve('unavailable');
      return;
    }
    locationProvider().getCurrentPosition(
      pos=>{
        if(!finishLocationAccessSuccess(pos,opts,reqEpoch)){
          resolve('cancelled');
          return;
        }
        resolve('granted');
      },
      err=>{
        const code = err && err.code;
        let status = 'denied';
        if(code === 2)status = 'unavailable';
        else if(code === 3)status = 'timeout';
        if(!finishLocationAccessError(status,opts,reqEpoch)){
          resolve('cancelled');
          return;
        }
        resolve(status);
      },
      {
        // First fix: allow a bit more time; high accuracy helps outdoor pins.
        enableHighAccuracy:opts.enableHighAccuracy !== false,
        timeout:opts.timeout || 20000,
        maximumAge:opts.maximumAge != null ? opts.maximumAge : 15000
      }
    );
  });

  // On Android native, Google Play Services FusedLocationProviderClient gets
  // reliable Wi-Fi/cell/GPS fixes indoors where WebView's locationProvider()
  // often stalls. On browsers/iOS PWA, call getCurrentPosition immediately with
  // no prior await so iOS keeps the prompt inside the user-gesture chain.
  const pending = hasNativeFused
    ? (async()=>{
        try{
          const fix = await window.TingsNative.background.currentLocation({
            highAccuracy:opts.enableHighAccuracy !== false,
            maxAgeMs:opts.maximumAge != null ? opts.maximumAge : 15000,
            timeoutMs:opts.timeout || 12000
          });
          if(reqEpoch !== locationAccessEpoch || (quiet && !(sortSettings || {}).locationOptIn)){
            return 'cancelled';
          }
          if(fix && fix.denied){
            finishLocationAccessError('denied',opts,reqEpoch);
            return 'denied';
          }
          if(fix && Number.isFinite(Number(fix.lat)) && Number.isFinite(Number(fix.lng))){
            const ok = finishLocationAccessSuccess({
              coords:{
                latitude:Number(fix.lat),
                longitude:Number(fix.lng),
                accuracy:Number.isFinite(Number(fix.accuracy)) ? Number(fix.accuracy) : undefined
              },
              timestamp:Number.isFinite(Number(fix.at)) ? Number(fix.at) : Date.now()
            },opts,reqEpoch);
            return ok ? 'granted' : 'cancelled';
          }
        }catch{ /* fall through to WebView geolocation */ }
        if(reqEpoch !== locationAccessEpoch || (quiet && !(sortSettings || {}).locationOptIn)){
          return 'cancelled';
        }
        return requestFromBrowser();
      })()
    : requestFromBrowser();

  locationPermissionPending = pending;
  pending.finally(()=>{
    if(locationPermissionPending === pending)locationPermissionPending = null;
  });
  return pending;
}

// IMPURE: after a prior grant, quietly resume watching (safe on iOS).
// `fresh` (reopen path): prefer a new GPS fix over a cached coord so travel
// from "here" to the next task reflects the user's current place.
function resumeLocationWatchIfOptedIn(opts = {}){
  const s = sortSettings || loadSortSettings();
  if(!s.locationOptIn)return;
  if(!locationContextAllowed() || (!locationProvider() && !nativeFusedLocationAvailable()))return;
  requestLocationAccess({
    quiet:true,
    enableHighAccuracy:false,
    maximumAge:opts.fresh ? 0 : 60000,
    timeout:15000
  });
}

// IMPURE: first-time enable from a user tap. The Android app shows the in-app
// rationale first; Allow on that sheet is the gesture that opens the OS prompt.
// Presence is computed locally; city inference sends a coarsened pin and
// driving routes send coordinates.
async function enableLocationFromUserGesture(){
  if(window.TingsNative?.isNative && window.TingsNative.platform !== 'ios' && window.TingsNative.background?.requestLocation){
    openLocationPermissionSheet();
    return;
  }
  return requestLocationAccess({quiet:false});
}

function openLocationPermissionSheet(){
  const sheet = $('location-permission-sheet');
  if(!sheet || typeof openSheet !== 'function'){
    // No sheet — fall through to direct prompt (still needs a gesture).
    requestLocationAccess();
    return;
  }
  const copy = $('location-permission-copy');
  if(copy){
    copy.textContent = window.TingsNative?.isNative
      ? 'Tings uses your location to mark where you are and shape today’s plan. GPS is used on this phone for presence. Driving route estimates send GPS coordinates to OSRM, an open routing service, including from here. Filling city the first time sends a coarse location to Photon or Nominatim — not your habit list. Your phone will ask for permission next.'
      : isStandalonePwa()
      ? 'Tings uses your location to mark where you are and shape today’s plan. GPS is used on this phone for presence. Driving route estimates send GPS coordinates to OSRM, an open routing service, including from here. Filling city the first time sends a coarse location to Photon or Nominatim — not your habit list.'
      : 'Tings uses your location to mark where you are and shape today’s plan. Your browser will ask for permission next. GPS is used on this phone for presence. Driving route estimates send GPS coordinates to OSRM, an open routing service, including from here. Filling city the first time sends a coarse location to Photon or Nominatim — not your habit list.';
  }
  openSheet('location-permission-sheet');
}

function closeLocationPermissionSheet(){
  if(typeof closeSheet === 'function')closeSheet('location-permission-sheet');
  locationAllowCallback = null;
}

async function confirmLocationPermissionAllow(){
  // Still inside the Allow tap — call the OS / Geolocation prompt immediately.
  const cb = locationAllowCallback;
  const allowEpoch = locationAccessEpoch;
  if(window.TingsNative?.isNative && window.TingsNative.platform !== 'ios' && window.TingsNative.background?.requestLocation){
    try{
      const state = await window.TingsNative.background.requestLocation();
      if(allowEpoch !== locationAccessEpoch){
        closeLocationPermissionSheet();
        return 'cancelled';
      }
      if(!state.fine){
        closeLocationPermissionSheet();
        if(typeof showToast === 'function'){
          showToast('Allow precise location in the Android prompt to use live GPS on this phone.', 5000);
        }
        if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
        return 'denied';
      }
      // Android confirmed precise permission — persist the explicit opt-in now
      // so an indoor timeout shows "on · finding you…" and arms the watch.
      setLocationOptIn(true);
      if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl(state);
    }catch(error){
      closeLocationPermissionSheet();
      if(typeof showToast === 'function')showToast((error && error.message) || 'location unavailable', 5000);
      if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
      return 'denied';
    }
  }
  const status = await requestLocationAccess({quiet:false});
  closeLocationPermissionSheet();
  if(status === 'granted' && typeof cb === 'function')cb();
  return status;
}

// RENDER: settings row showing location access state + enable/turn-off button.
// The button is a true toggle: when off it requests permission, when on it
// stops the watch and clears the opt-in so the next session doesn't resume.
function renderLocationAccessControl(nativeBgState = null){
  const statusEl = $('location-access-status');
  const btn = $('location-access-enable');
  if(!statusEl && !btn)return;
  const s = sortSettings || loadSortSettings();
  const hasGeo = Boolean(locationProvider() || nativeFusedLocationAvailable());
  const on = s.locationOptIn || !!currentCoord;
  let label = 'off · tap to turn on';
  if(!locationContextAllowed())label = 'needs a secure (HTTPS) page';
  else if(!hasGeo)label = 'location not available here';
  else if(currentCoord)label = 'on · using your location';
  else if(s.locationOptIn)label = 'on · finding you…';
  if(statusEl)statusEl.textContent = label;
  if(btn){
    btn.hidden = !locationContextAllowed() || !hasGeo;
    btn.textContent = on ? 'turn off' : 'enable location';
    btn.dataset.on = on ? '1' : '';
  }
  // Native apps: surface background location right beside Live Location
  // so users don't have to hunt inside Phone Reminders → permissions & tests.
  const hasBackgroundAccessControl = Boolean(window.TingsNative?.isNative
    && window.TingsNative.background?.requestLocation);
  let bgRow = $('native-location-background-row');
  if(!hasBackgroundAccessControl){
    if(bgRow)bgRow.remove();
    return;
  }
  const accessRow = $('location-access-row');
  if(!accessRow)return;
  if(!bgRow){
    bgRow = document.createElement('div');
    bgRow.className = 'location-access-row';
    bgRow.id = 'native-location-background-row';
    bgRow.innerHTML = '<div><span class="settings-sublabel">background location</span><p class="field-hint" id="native-location-background-status"></p></div><button class="btn" type="button" id="native-location-background-btn">allow in background</button>';
    accessRow.after(bgRow);
    $('native-location-background-btn')?.addEventListener('click',()=>{
      if(typeof requestBackgroundLocationFromUser === 'function')void requestBackgroundLocationFromUser();
    });
  }
  const state = nativeBgState || (typeof nativeBackgroundLastState !== 'undefined' ? nativeBackgroundLastState : null);
  const bgStatus = $('native-location-background-status');
  const bgBtn = $('native-location-background-btn');
  const allowed = Boolean(state && state.background);
  if(bgStatus){
    bgStatus.textContent = !on
      ? 'turn on live location first to update in the background'
      : allowed && window.TingsNative.platform==='ios' && !state.enabled ? 'allowing location · turn on refresh agenda while closed under phone reminders'
      : allowed
        ? 'on · updates your place automatically in the background'
        : 'while app is open only · allow all the time for background updates';
  }
  if(bgBtn){
    bgBtn.hidden = !on || allowed;
  }
}

// IMPURE: turn auto detection off — stop the watch and clear opt-in. The
// manual pin (if any) still applies, so the user keeps whatever place they
// last picked from the home presence picker.
function disableLocationAccess(){
  locationAccessEpoch += 1;
  locationPermissionPending = null;
  stopLocationWatch();
  currentCoord = null;
  clearCurrentCoordEdgeCache();
  setLocationOptIn(false);
  if(typeof renderLocationAccessControl === 'function')renderLocationAccessControl();
  if(typeof render === 'function')render();
}

// PURE: nearest registry location within its radiusM, or null.
function matchLocationId(lat,lng,registry){
  const locs = normalizeLocationRegistry(registry);
  let best = null;
  let bestDist = Infinity;
  for(const loc of locs){
    const d = haversineMetres(lat,lng,loc.lat,loc.lng);
    const radius = Number.isFinite(loc.radiusM) ? loc.radiusM : DEFAULT_LOCATION_RADIUS_M;
    if(d <= radius && d < bestDist){
      bestDist = d;
      best = loc.id;
    }
  }
  return best;
}

// PURE: closest registry location by haversine (ignores radius), or null.
function closestLocation(lat,lng,registry){
  const locs = normalizeLocationRegistry(registry);
  let best = null;
  let bestDist = Infinity;
  for(const loc of locs){
    const d = haversineMetres(lat,lng,loc.lat,loc.lng);
    if(d < bestDist){
      bestDist = d;
      best = loc;
    }
  }
  return best ? { loc:best, metres:bestDist } : null;
}

// PURE: presence for UI — at (inside radius or manual lastKnown), near (GPS
// outside all radii), or away. Shared by home status chip + I-am-at picker.
// A manually-pinned place (pinnedLocationId) wins over everything — that's
// the whole point of pinning: a manual pick shouldn't be instantly undone by
// the next GPS fix.
function locationPresence(registry){
  const locs = normalizeLocationRegistry(registry != null ? registry : (sortSettings || {}).locations);
  const pinned = cleanLocationId((sortSettings || {}).pinnedLocationId);
  if(pinned){
    const loc = locs.find(l=>l.id === pinned);
    if(loc)return { kind:'at', id:loc.id, name:loc.name, metres:null, gps:false, pinned:true };
  }
  const lastKnown = cleanLocationId((sortSettings || {}).lastKnownLocationId);
  if(currentCoord){
    const atId = matchLocationId(currentCoord.lat,currentCoord.lng,locs);
    if(atId){
      const loc = locs.find(l=>l.id === atId);
      const metres = loc ? haversineMetres(currentCoord.lat,currentCoord.lng,loc.lat,loc.lng) : 0;
      return { kind:'at', id:atId, name:loc ? loc.name : 'place', metres, gps:true };
    }
    const near = closestLocation(currentCoord.lat,currentCoord.lng,locs);
    if(near){
      return { kind:'near', id:near.loc.id, name:near.loc.name, metres:near.metres, gps:true };
    }
    return { kind:'away', id:null, name:null, metres:null, gps:true };
  }
  if(lastKnown){
    const loc = locs.find(l=>l.id === lastKnown);
    if(loc)return { kind:'at', id:loc.id, name:loc.name, metres:null, gps:false };
  }
  return { kind:'away', id:null, name:null, metres:null, gps:false };
}

// PURE: current matched location id (from pin, live coord, or lastKnown).
// Precedence: pin (manual) → GPS geofence match → lastKnown (previous fix or
// manual pick on older builds) → nearest place (so a first GPS fix can still
// seed the agenda). Pinning is sticky: a manual "I am at" pick from the home
// presence picker overrides auto detection until cleared.
function currentLocationId(){
  const pinned = cleanLocationId((sortSettings || {}).pinnedLocationId);
  if(pinned)return pinned;
  if(currentCoord){
    const id = matchLocationId(currentCoord.lat,currentCoord.lng,(sortSettings || {}).locations);
    if(id)return id;
  }
  const last = cleanLocationId((sortSettings || {}).lastKnownLocationId);
  if(last)return last;
  if(currentCoord){
    const near = closestLocation(currentCoord.lat,currentCoord.lng,(sortSettings || {}).locations);
    if(near)return near.loc.id;
  }
  return null;
}

// The user's location ONLY when it is genuinely live — a manual "I am at" pin or
// a geolocation fix that matches a registered place. Excludes the stale
// last-known default so the planner can tell "I am actually here right now"
// (which supersedes ended blocks like last night's sleep) apart from a static
// fallback (which must yield to scheduled appointments).
function liveLocationId(){
  const pinned = cleanLocationId((sortSettings || {}).pinnedLocationId);
  if(pinned)return pinned;
  if(currentCoord){
    const id = matchLocationId(currentCoord.lat,currentCoord.lng,(sortSettings || {}).locations);
    if(id)return id;
  }
  return null;
}

// IMPURE: pin a manual "I am at" choice. The pin is sticky — it overrides
// auto detection so a manual pick from the home presence picker isn't
// immediately overwritten by the next GPS fix. Clear with clearPinnedLocation.
function setManualLocationId(id){
  const clean = cleanLocationId(id) || null;
  const s = sortSettings || loadSortSettings();
  if(s.pinnedLocationId === clean)return;
  if(typeof updateSortSetting === 'function')updateSortSetting({pinnedLocationId:clean},{renderNow:false});
  else saveSortSettings({...s,pinnedLocationId:clean});
  if(typeof onTravelRefresh === 'function')onTravelRefresh({manual:true});
}

// IMPURE: clear the manual pin so auto detection takes over again (used by
// the home picker's "use GPS" button).
function clearPinnedLocation(){
  const s = sortSettings || loadSortSettings();
  if(s.pinnedLocationId == null)return;
  if(typeof updateSortSetting === 'function')updateSortSetting({pinnedLocationId:null},{renderNow:false});
  else saveSortSettings({...s,pinnedLocationId:null});
  if(typeof onTravelRefresh === 'function')onTravelRefresh({manual:true});
}

// IMPURE: store an auto-detected (GPS) match as the lastKnown id. This does
// NOT touch the manual pin — the pin still wins in currentLocationId(). Used
// by applyGeoPosition so the watch can keep seeding lastKnown without
// trampling a user's explicit "I am at" pick.
function setAutoLocationId(id){
  const clean = cleanLocationId(id) || null;
  const s = sortSettings || loadSortSettings();
  if(s.lastKnownLocationId === clean)return false;
  if(typeof updateSortSetting === 'function')updateSortSetting({lastKnownLocationId:clean},{renderNow:false});
  else saveSortSettings({...s,lastKnownLocationId:clean});
  if(typeof onTravelRefresh === 'function')onTravelRefresh({manual:false});
  return true;
}

// RENDER: compact presence picker used from the home status chip.
function renderPresencePickerBody(){
  const wrap = $('presence-picker-chips');
  if(!wrap)return;
  // The picker can run without a home render in its wake (wide-layout app-bar
  // chip), so keep the bar chrome in step on every body render.
  if(typeof syncAppBarChrome === 'function')syncAppBarChrome();
  const current = currentLocationId();
  const registry = typeof selectableLocationsForDisplay === 'function'
    ? selectableLocationsForDisplay((sortSettings || loadSortSettings()).locations, current ? [current] : [])
    : locationsForDisplay((sortSettings || loadSortSettings()).locations);
  const presence = locationPresence(registry);
  const vm = presenceChipViewModel(presence,registry,current);
  const liveOn = vm.gpsState !== 'off';
  const hasGeo = Boolean(locationProvider() || nativeFusedLocationAvailable()) && locationContextAllowed();
  $('presence-summary').innerHTML = `<span>${escapeHtml(vm.eyebrow)}</span><strong>${escapeHtml(vm.label)}</strong>`;
  const detail = vm.pinMismatch ? `GPS sees ${vm.gpsDetectedLoc.name}`
    : vm.gpsState === 'searching' ? 'Finding your location…'
    : currentCoord && Number.isFinite(currentCoord.accuracy) ? `Accurate to ±${Math.round(currentCoord.accuracy)} m`
    : !hasGeo && !liveOn ? 'Unavailable' : '';
  const toggle = hasGeo || liveOn
    ? `<button type="button" role="switch" aria-checked="${liveOn}" aria-label="Live location" data-presence-live-toggle="${liveOn ? 'off' : 'on'}"></button>` : '';
  $('presence-controls').innerHTML = `<div class="presence-live-card">
    <i class="ti ti-current-location" aria-hidden="true"></i>
    <span class="presence-live-text">Live location${detail ? `<small>${escapeHtml(detail)}</small>` : ''}</span>${toggle}
    </div>
    <div class="presence-rule"><p class="field-hint">${vm.pinned
      ? 'Pinned manually. Your agenda starts here.'
      : 'Choose a place to pin it as your agenda’s starting point.'}</p>
    ${vm.pinned ? '<button type="button" class="mini-text-btn" data-presence-unpin>Unpin</button>' : ''}</div>`;

  // Keep the input mounted through GPS updates so typing and the keyboard survive.
  $('presence-search').hidden = registry.length < 6 && !$('presence-query').value;
  const places = registry.map(loc=>({loc, distance:currentCoord
    ? haversineMetres(currentCoord.lat,currentCoord.lng,loc.lat,loc.lng) : null}));
  if(currentCoord)places.sort((a,b)=>a.distance-b.distance);
  $('presence-list-title').textContent = currentCoord ? 'Nearest first' : 'Saved places';
  $('presence-list').innerHTML = places.map(({loc,distance})=>{
    const selected = presence.kind === 'at' && presence.id === loc.id;
    const address = loc.address && loc.address !== loc.name ? loc.address : '';
    const searchText = `${loc.name || ''} ${address}`.toLocaleLowerCase();
    return `<button type="button" class="presence-row" data-presence-pick="${escapeHtml(loc.id)}" data-presence-search="${escapeHtml(searchText)}" aria-pressed="${Boolean(vm.pinned && selected)}">
      <i class="ti ${presencePlaceIcon(loc)}" aria-hidden="true"></i>
      <span>${escapeHtml(loc.name)} ${address ? `<small>${escapeHtml(address)}</small>` : ''}</span>
      ${selected ? `<em>${vm.pinned ? 'Pinned' : presence.gps ? 'Here' : 'Last known'}</em>`
        : distance != null ? `<em>${presenceFormatDistance(distance)}</em>` : ''}
    </button>`;
  }).join('');
  filterPresencePlaces();
}

function filterPresencePlaces(){
  const query = $('presence-query').value.trim().toLocaleLowerCase();
  const rows = $('presence-list').children;
  let count = 0;
  for(const row of rows){
    const text = row.dataset.presenceSearch ?? (row.querySelector('span')?.textContent.toLocaleLowerCase() || '');
    row.hidden = Boolean(query) && !text.includes(query);
    if(!row.hidden)count++;
  }
  $('presence-empty').textContent = rows.length ? 'No matching places' : 'Add a place in Manage places.';
  $('presence-empty').hidden = count > 0;
}

// ── Travel-time editor sheet ─────────────────────────────────────────────
let travelEditFromId = null;
let travelEditToId = null;

function openTravelEditSheet(fromId,toId,leaveByTs,destination=null,dayKey=null){
  const fromCurrent=fromId===CURRENT_COORD_ID;
  const from = fromCurrent ? currentCoordLocation() : typeof locationById === 'function' ? locationById(fromId) : null;
  const to = typeof locationById === 'function' ? locationById(toId) : null;
  if(!from || !to || from.id === to.id)return;
  travelEditFromId = from.id;
  travelEditToId = to.id;
  const mode = normalizeTravelMode((sortSettings || {}).defaultTravelMode);
  const edge = fromCurrent ? travelFromCurrent(to,mode) : travelBetween(from,to,mode);
  const mins = Math.max(1,Math.round((edge.seconds || 0) / 60));
  const copy = $('travel-edit-copy');
  if(copy)copy.textContent = `${fromCurrent ? 'here' : from.name} → ${to.name}`;
  const modeEl = $('travel-edit-mode');
  if(modeEl){
    const label = edge.provider === 'manual' ? 'custom time' : `${mode} estimate`;
    modeEl.textContent = label;
  }
  const timing = $('travel-edit-timing');
  if(timing){
    const leaveBy = Number(leaveByTs);
    if(Number.isFinite(leaveBy) && leaveBy > 0){
      const arrival = leaveBy + Math.max(0,Number(edge.seconds) || 0) * 1000;
      timing.hidden = false;
      const clock = ts => formatTimeShort(new Date(ts).getHours() * 60 + new Date(ts).getMinutes());
      timing.textContent = `leave by ${clock(leaveBy)} · arrive about ${clock(arrival)}`;
    }else{
      timing.hidden = true;
      timing.textContent = '';
    }
  }
  const dest = $('travel-edit-dest');
  if(dest){
    const addr = to.address ? escapeHtml(to.address) : '';
    const pinned = hasPinCoords(to);
    const coords = pinned ? `${Number(to.lat).toFixed(5)}, ${Number(to.lng).toFixed(5)}` : 'no pin saved';
    dest.innerHTML = `<div class="travel-dest-name">${escapeHtml(to.name)}</div>${addr ? `<div class="travel-dest-addr">${addr}</div>` : ''}<div class="travel-dest-coords">${escapeHtml(coords)}</div>`;
  }
  const mapsBtn = $('travel-edit-maps');
  if(mapsBtn){
    mapsBtn.classList.toggle('primary',fromCurrent);
    mapsBtn.textContent = `open in ${mapsAppLabel().toLowerCase()}`;
    mapsBtn.title = hasPinCoords(to)
      ? 'Directions to this exact saved pin'
      : 'Directions to this address — save a pin for an exact drop-off';
  }
  const input = $('travel-edit-minutes');
  if(input)input.value = String(mins);
  for(const id of ['travel-edit-minus','travel-edit-plus','travel-edit-minutes','travel-edit-save','travel-edit-reset']){
    const control=$(id);if(control)control.disabled=fromCurrent;
  }
  const durationPanel=$('travel-edit-duration');
  if(durationPanel)durationPanel.hidden=fromCurrent;
  const details=$('travel-edit-details');
  if(details)details.open=false;
  for(const id of ['travel-edit-save','travel-edit-reset']){const control=$(id);if(control)control.hidden=fromCurrent;}
  if(typeof renderNativeTravelEditorReminders==='function')renderNativeTravelEditorReminders(destination,dayKey || (Number.isFinite(leaveByTs) ? dateKey(leaveByTs) : null));
  openSheet('travel-edit-sheet',{reopen:()=>openTravelEditSheet(fromId,toId,leaveByTs,destination,dayKey)});
}

const APPLE_DIRFLG = {driving:'d',walking:'w',bicycling:'c',transit:'r'};

/** PURE: true when this place has usable coordinates to aim at. */
function hasPinCoords(loc){
  if(!loc)return false;
  // Number(null) and Number('') are both 0, which would read as a valid pin in
  // the Gulf of Guinea. Reject empty values before the finite check.
  const coord = v => v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v));
  return coord(loc.lat) && coord(loc.lng);
}

/**
 * PURE: build a directions URL for a saved place.
 *
 * Always aims at the saved pin's exact coordinates rather than its street
 * address: a place inside a large complex (an apartment block spanning several
 * streets, a campus, a mall) geocodes to the complex's own search result, which
 * can be a long walk from the door you actually pinned. Coordinates take you to
 * the pin you dropped. Address is only a fallback for places saved without
 * coordinates.
 *
 * Apple Maps on iOS, Google Maps everywhere else — on Android the
 * google.com/maps link is an app link, so it hands off to the Maps app with the
 * route already set instead of opening a web map.
 */
function mapsDirectionsUrl(loc,mode){
  if(!loc)return '';
  const travelMode = normalizeTravelMode(mode);
  const pin = hasPinCoords(loc);
  const coords = pin ? `${Number(loc.lat).toFixed(6)},${Number(loc.lng).toFixed(6)}` : '';
  const dest = pin ? coords : String(loc.address || loc.name || '').trim();
  if(!dest)return '';
  if(isIosDevice()){
    const dirflg = APPLE_DIRFLG[travelMode] || 'd';
    return `https://maps.apple.com/?daddr=${encodeURIComponent(dest)}&dirflg=${dirflg}`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}&travelmode=${travelMode}`;
}

/** PURE: which maps app a directions tap will land in on this device. */
function mapsAppLabel(){
  return isIosDevice() ? 'Apple Maps' : 'Google Maps';
}

/** HANDLER: open a travel leg's destination in system maps. */
function openTravelLegInMaps(toId){
  const to = typeof locationById === 'function' ? locationById(toId) : null;
  if(!to)return false;
  const url = mapsDirectionsUrl(to,(sortSettings || {}).defaultTravelMode);
  if(!url){ showToast('this place has no pin yet'); return false; }
  window.open(url,'_blank','noopener');
  return true;
}

/** HANDLER: open destination in system maps, from the travel edit sheet. */
function openTravelDestinationInMaps(){
  openTravelLegInMaps(travelEditToId);
}

function closeTravelEditSheet(){
  closeSheet('travel-edit-sheet');
  travelEditFromId = null;
  travelEditToId = null;
}

function saveTravelEditFromSheet(){
  const from = typeof locationById === 'function' ? locationById(travelEditFromId) : null;
  const to = typeof locationById === 'function' ? locationById(travelEditToId) : null;
  const mins = Number(($('travel-edit-minutes') && $('travel-edit-minutes').value) || NaN);
  if(!from || !to || !Number.isFinite(mins) || mins < 1){ showToast('enter minutes'); return; }
  setManualTravelMinutes(from,to,Math.min(240,Math.round(mins)));
  if(typeof markHomeTravelEdgeEdited === 'function'){
    markHomeTravelEdgeEdited(from.id,to.id,mins);
  }
  showToast('travel time saved');
  closeTravelEditSheet();
  if(typeof render === 'function')render();
}

async function resetTravelEditFromSheet(){
  const from = typeof locationById === 'function' ? locationById(travelEditFromId) : null;
  const to = typeof locationById === 'function' ? locationById(travelEditToId) : null;
  if(!from || !to)return;
  const mode = normalizeTravelMode((sortSettings || {}).defaultTravelMode);
  showToast('updating estimate…');
  const edge = await resetTravelEdge(from,to,mode);
  const input = $('travel-edit-minutes');
  if(input && edge)input.value = String(Math.max(1,Math.round((edge.seconds || 0) / 60)));
  const modeEl = $('travel-edit-mode');
  if(modeEl)modeEl.textContent = `${mode} estimate`;
  showToast('estimate restored');
  if(typeof render === 'function')render();
}

function openPresencePicker(){
  $('presence-query').value = '';
  renderPresencePickerBody();
  openSheet('presence-picker-sheet',{reopen:openPresencePicker});
  $('presence-picker-chips').parentElement.scrollTop = 0;
}
