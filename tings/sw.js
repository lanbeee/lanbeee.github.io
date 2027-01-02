const CACHE = 'tings-v1225';
const MAPS_CACHE = 'tings-maps-v3';
// Map tiles accumulate forever in a cache-first cache; this is the ceiling
// where the oldest tiles get dropped (bounded, insertion-order eviction).
const MAPS_CACHE_TILE_LIMIT = 900;
const MAPS_ORIGINS = [
  'https://router.project-osrm.org',
  'https://nominatim.openstreetmap.org',
  'https://photon.komoot.io',
  'https://maps.googleapis.com',
  'https://tile.openstreetmap.org',
  'https://a.tile.openstreetmap.org',
  'https://b.tile.openstreetmap.org',
  'https://c.tile.openstreetmap.org',
  'https://server.arcgisonline.com'
];
const GEOCODE_ORIGINS = [
  'https://nominatim.openstreetmap.org',
  'https://photon.komoot.io'
];
const SHARE_WORKER_ORIGINS = [
  'https://habits-share.contactnabilkhan.workers.dev',
  'https://habits-share-staging.contactnabilkhan.workers.dev'
];
const WEATHER_ORIGINS = [
  'https://api.open-meteo.com',
  'https://air-quality-api.open-meteo.com'
];

function isShareWorkerRequest(req){
  return SHARE_WORKER_ORIGINS.some(origin => req.url === origin || req.url.startsWith(origin + '/'));
}

function isAgendaDisplayPath(pathname){
  return /\/agenda-display\.html$/.test(pathname || '');
}

function isMapTileRequest(request){
  return /^https:\/\/(?:(?:[abc]\.)?tile\.openstreetmap\.org\/|server\.arcgisonline\.com\/ArcGIS\/rest\/services\/[^/]+\/MapServer\/tile\/)/i.test(request.url);
}

// Trim only tiles, preserving the other map and geocoding entries in this cache.
let mapsCachePuts = 0;
async function cacheMapResponse(cache, request, response){
  await cache.put(request,response);
  if(!isMapTileRequest(request) || mapsCachePuts++ % 64 !== 0)return;
  const tiles = (await cache.keys()).filter(isMapTileRequest);
  if(tiles.length <= MAPS_CACHE_TILE_LIMIT)return;
  const excess = tiles.length - Math.floor(MAPS_CACHE_TILE_LIMIT * 0.75);
  await Promise.all(tiles.slice(0,excess).map(tile=>cache.delete(tile)));
}

const PRECACHE = [
  './',
  './index.html',
  './agenda-display.html',
  './css/vendor/tabler-icons.min.css',
  './css/vendor/fonts/tabler-icons.woff2',
  './css/vendor/fonts/GoogleSansFlex-latin.woff2',
  './css/vendor/fonts/GoogleSansFlex-latin-ext.woff2',
  './css/vendor/leaflet.css',
  './css/vendor/images/layers.png',
  './css/vendor/images/layers-2x.png',
  './css/vendor/images/marker-icon.png',
  './css/vendor/images/marker-icon-2x.png',
  './css/vendor/images/marker-shadow.png',
  './lib/js/leaflet.js',
  './css/fonts.css',
  './css/tokens.css',
  './css/base.css',
  './css/chrome.css',
  './css/home.css',
  './css/sheets.css',
  './css/detail.css',
  './css/stats-calendar.css',
  './css/week-view.css',
  './css/forms.css',
  './css/planning.css',
  './css/locations.css',
  './css/controls.css',
  './css/settings.css',
  './css/filters.css',
  './css/bulk-items.css',
  './css/actions.css',
  './css/overlays.css',
  './css/assistant.css',
  './css/context.css',
  './css/progress.css',
  './css/agenda.css',
  './css/sweeps.css',
  './css/calm.css',
  './css/palettes.css',
  './css/agenda-display.css',
  './css/display-mode.css',
  './css/family.css',
  './css/voice.css',
  './favicon.svg',
  './js/config.js',
  './js/storage.js',
  './js/share-crypto.js',
  './js/share-state.js',
  './js/share-live.js',
  './js/share-client.js',
  './js/share-items.js',
  './js/viewport.js',
  './lib/js/adhan.umd.min.js',
  './lib/js/jsQR.js',
  './lib/js/qrcode-generator.js',
  './js/data-schemas.js',
  './js/data-storage.js',
  './js/data-normalize.js',
  './js/data-backup.js',
  './js/data-planner-state.js',
  './js/data-primitives.js',
  './js/data-locations.js',
  './js/data-retention.js',
  './js/data-logs.js',
  './js/data-schedules.js',
  './js/data-format.js',
  './js/ui-kit.js',
  './js/tap.js',
  './js/calendar-import.js',
  './lib/js/ical.min.js',
  './js/calendar-ics.js',
  './js/calendar-device.js',
  './js/locations.js',
  './js/location-completion.js',
  './js/prayer-times.js',
  './js/weather.js',
  './js/scoring.js',
  './js/list-view-home.js',
  './js/agenda-missed.js',
  './js/list-view-sections.js',
  './js/list-view-planner.js',
  './js/list-view-actions.js',
  './js/agenda-share.js',
  './js/detail-view-sheet.js',
  './js/detail-view-links.js',
  './js/detail-view-tune.js',
  './js/detail-view-stats.js',
  './js/detail-view-pages.js',
  './js/item-field-catalog.js',
  './js/detail-view-search.js',
  './js/detail-view-voice.js',
  './js/detail-view-summary.js',
  './js/overview-view.js',
  './js/overview-week.js',
  './js/today-view-fits.js',
  './js/today-view-reservations.js',
  './js/agenda-fast-graph.js',
  './js/today-view-week.js',
  './js/today-view-today.js',
  './js/agenda-optimizer.js',
  './js/agenda-optimizer-ilp.js',
  './js/agenda-forecast.js',
  './js/agenda-planner-worker.js',
  './js/agenda-order.js',
  './lib/js/highs.mjs',
  './lib/js/highs.wasm',
  './js/push-client.js',
  './js/reminders.js',
  './js/native-reminders.js',
  './js/native-widgets.js',
  './js/today-stats.js',
  './js/shell-ui.js',
  './js/time-picker.js',
  './js/emoji-suggest.js',
  './lib/emoji/catalog.json',
  './js/settings-core.js',
  './js/settings-search.js',
  './js/settings-weather.js',
  './js/settings-backup.js',
  './js/settings-blocked.js',
  './js/settings-locations.js',
  './js/settings-state.js',
  './js/settings-samples.js',
  './js/ui-feedback.js',
  './js/settings-appearance.js',
  './js/settings-share.js',
  './js/assistant-loader.js',
  './js/voice-launch.js',
  './js/voice-worker.js',
  './js/voice/answers.js',
  './js/voice/app.js',
  './js/voice/around.js',
  './js/voice/asks.js',
  './js/voice/chat.js',
  './js/voice/commands.js',
  './js/voice/create.js',
  './js/voice/edits.js',
  './js/voice/engine.js',
  './js/voice/follow.js',
  './js/voice/general.js',
  './js/voice/go.js',
  './js/voice/items.js',
  './js/voice/later.js',
  './js/voice/list.js',
  './js/voice/listen.js',
  './js/voice/mend.js',
  './js/voice/mention.js',
  './js/voice/merge.js',
  './js/voice/near.js',
  './js/voice/panel.js',
  './js/voice/pick.js',
  './js/voice/places.js',
  './js/voice/plain.js',
  './js/voice/reminders.js',
  './js/voice/requests.js',
  './js/voice/rescue.js',
  './js/voice/scope.js',
  './js/voice/settings.js',
  './js/voice/sky.js',
  './js/voice/slots.js',
  './js/voice/speech.js',
  './js/voice/states.js',
  './js/voice/talk.js',
  './js/voice/undone.js',
  './js/voice/typed.js',
  './js/voice/words.js',
  './js/assistant-schema.js',
  './js/assistant-parse.js',
  './js/assistant-tools.js',
  './js/assistant-harness.js',
  './js/assistant-needle.js',
  './js/assistant-local-llm.js',
  './js/assistant-focus-registry.js',
  './js/assistant-focus.js',
  './js/assistant-focus-answers.js',
  './js/assistant-focus-needle.js',
  './js/assistant-focus-fields.js',
  './js/assistant-focus-everyday.js',
  './js/assistant-focus-timeline.js',
  './js/assistant-workflow.js',
  './js/assistant-needle-worker.js',
  './lib/needle/needle.js',
  './js/assistant-client.js',
  './js/assistant-feedback.js',
  './js/assistant-ui.js',
  './js/assistant-external.js',
  './js/agenda-display.js',
  './js/clone-sync.js',
  './js/family-model.js',
  './js/family-sync.js',
  './js/family-bridge.js',
  './js/family-self.js',
  './js/family-ui.js',
  './js/display-mode.js',
  './js/agenda-display-boot.js',
  './js/appointment-editor.js',
  './js/main-boot.js',
  './js/add-availability.js',
  './js/main-input.js',
  './js/feedback-form.js',
  './js/main-runtime.js',
  './js/item-mutations.js',
  './js/bulk-add.js',
  './js/home-select.js',
  './js/bulk-edit.js',
  './js/bulk-assistant.js',
  './js/sw-register.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/tings-app-icon.svg',
  './icons/tings-app-icon-twilight.svg',
  './icons/tings-app-icon-night.svg',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './manifest.json'
];

// Large and rarely used: cache for offline PDF import, but never block install.
const PRECACHE_OPTIONAL = ['./lib/js/pdf.min.js', './lib/js/pdf.worker.min.js'];

function isScriptAsset(url){
  return /\.(m?js)(\?|$)/i.test(url || '');
}

function responseLooksLikeHtml(res){
  if(!res)return false;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  return ct.includes('text/html');
}

async function cachePutOk(cache, url) {
  try {
    const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
    if (res && res.ok && !responseLooksLikeHtml(res)) await cache.put(url, res);
  } catch (_) {}
}

async function cachePutResponse(cache, req, res){
  if(!res || !res.ok)return;
  // SPA servers (serve -s) return index.html with 200 for missing files.
  // Never store that under a .js/.mjs key — it permanently breaks module import.
  const url = typeof req === 'string' ? req : req.url;
  if(isScriptAsset(url) && responseLooksLikeHtml(res))return;
  try{ await cache.put(req, res.clone()); }catch(_){}
}

async function cacheRequiredResponse(cache,url){
  const res = await fetch(url,{ cache:'no-cache' });
  const expectsHtml = url === './' || /\.html(?:\?|$)/i.test(url);
  if(!res || !res.ok || (!expectsHtml && responseLooksLikeHtml(res))){
    throw new Error(`required_asset_unavailable:${url}`);
  }
  await cache.put(url,res);
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // App-shell activation is atomic. If even one required local file is
    // unavailable during a deploy, keep the previous complete worker/cache
    // instead of activating a partial shell that can strand startup.
    await Promise.all(PRECACHE.map(url=>cacheRequiredResponse(cache,url)));
    await Promise.all(PRECACHE_OPTIONAL.map(url => cachePutOk(cache, url)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE && k !== MAPS_CACHE && k !== 'tings-needle-v1' && !/^tings-family-/.test(k)).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

function isLoopbackRequest(req){
  try{
    const url = new URL(req.url);
    const loopback = url.hostname === '127.0.0.1'
      || url.hostname === 'localhost'
      || url.hostname === '[::1]'
      || url.hostname === '::1';
    // A production page must not let its worker proxy calls to the laptop's
    // local model. On a loopback-hosted development build, however, the same
    // origin is the app shell and still needs offline interception.
    return loopback && url.origin !== self.location.origin;
  }catch(_){
    return false;
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (isLoopbackRequest(req)) return;
  if (req.method !== 'GET') return;
  // The assistant owns verified optional downloads. Never duplicate weights in
  // the app-shell cache or let SWR bypass an explicit retry/removal.
  if (new URL(req.url).hostname === 'huggingface.co' || new URL(req.url).hostname.endsWith('.hf.co')) return;
  // Pairing status and encrypted agenda reads must hit the network. Cache Storage
  // ignores Cache-Control: no-store when cache.put() is used, and a cached 200
  // would hide later 401/410 revoke responses.
  if (isShareWorkerRequest(req)) return;
  // Forecast freshness is owned by js/weather.js (6h weekly; 15m near-term only when needed).
  // Never let the app-shell SW serve an older opaque response over that cache.
  if (WEATHER_ORIGINS.some(origin => req.url.startsWith(origin))) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          const cache = await caches.open(CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch {
        const cached = await caches.match(req);
        if (cached) return cached;
        let path = '';
        try { path = new URL(req.url).pathname; } catch (_) {}
        if (isAgendaDisplayPath(path)) {
          return (await caches.match('./agenda-display.html'))
            || new Response('Offline', { status: 503, statusText: 'Offline' });
        }
        return (await caches.match('./index.html'))
          || (await caches.match('./'))
          || new Response('Offline', { status: 503, statusText: 'Offline' });
      }
    })());
    return;
  }

  // Geocode search/reverse: network-first so address queries stay fresh
  // (cache-first can stick a failed/empty response across retries).
  if (GEOCODE_ORIGINS.some(origin => req.url.startsWith(origin))) {
    event.respondWith((async () => {
      const mapsCache = await caches.open(MAPS_CACHE);
      try {
        const res = await fetch(req);
        if (res && res.ok) mapsCache.put(req, res.clone());
        return res;
      } catch {
        return (await mapsCache.match(req)) || new Response('[]', {
          status: 504,
          statusText: 'Gateway Timeout',
          headers: { 'Content-Type': 'application/json' }
        });
      }
    })());
    return;
  }

  // Map/directions API responses: cache-first into a dedicated cache that
  // survives app-shell version bumps (travel data is far more static than app
  // assets — a 30-day TTL is correct here, where SWR is right for the shell).
  if (MAPS_ORIGINS.some(origin => req.url.startsWith(origin))) {
    event.respondWith((async () => {
      const mapsCache = await caches.open(MAPS_CACHE);
      const hit = await mapsCache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res && res.ok) {
          event.waitUntil(cacheMapResponse(mapsCache,req,res.clone()).catch(()=>{}));
        }
        return res;
      } catch {
        return hit || new Response('', { status: 504, statusText: 'Gateway Timeout' });
      }
    })());
    return;
  }

  // The planner's solver is big and only changes with CACHE: the saved copy first.
  // A saved error page never counts.
  if (/\/lib\/js\/highs\.(mjs|wasm)(\?|$)/i.test(req.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(req);
      if (cached && !responseLooksLikeHtml(cached)) return cached;
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res && res.ok && !responseLooksLikeHtml(res)) {
          await cachePutResponse(cache, req, res);
          return res;
        }
      } catch (_) {}
      return new Response('Solver unavailable', { status: 503, statusText: 'Service Unavailable' });
    })());
    return;
  }

  // Keep same-origin app files version-consistent. Navigations are network-first,
  // so their scripts and config must be network-first too; mixing a fresh page
  // with stale cached modules can break startup during a deployment.
  if (new URL(req.url).origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      // Needle workers share this optional, integrity-pinned static index.
      // Keep it out of the required app download.
      if(new URL(req.url).pathname.endsWith('/lib/needle/field-index.json')){
        const cached = await cache.match(req);
        if(cached)return cached;
      }
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        await cachePutResponse(cache, req, res);
        return res;
      } catch (_) {
        return (await cache.match(req)) || new Response('Offline', {
          status: 503,
          statusText: 'Offline'
        });
      }
    })());
    return;
  }

  // Stale-while-revalidate for CDN assets. Must always resolve to a Response —
  // returning a Promise that settles to undefined breaks offline.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req);
    if (cached && !(isScriptAsset(req.url) && responseLooksLikeHtml(cached))) {
      fetch(req).then(res => {
        cachePutResponse(cache, req, res);
      }).catch(() => {});
      return cached;
    }
    try {
      const res = await fetch(req);
      await cachePutResponse(cache, req, res);
      return res;
    } catch {
      return new Response('', { status: 503, statusText: 'Offline' });
    }
  })());
});

// Push notification relay. Must match the values in js/config.js.
const PUSH_VAPID_KEY = 'YOUR_VAPID_PUBLIC_KEY_HERE';

self.addEventListener('push', event => {
  let data = { title: 'Tings', body: '' };
  try {
    if (event.data) data = Object.assign(data, event.data.json());
  } catch (_) {
    if (event.data) data.body = event.data.text();
  }
  event.waitUntil(self.registration.showNotification(data.title, {
    body: data.body,
    tag: data.tag || 'tings-push',
    silent: false
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) return client.focus();
    }
    if (self.clients.openWindow) return self.clients.openWindow('./');
  })());
});

// Re-subscribe when the push service rotates the subscription keys. The new
// subscription is forwarded to client pages so push-client.js can store it.
self.addEventListener('pushsubscriptionchange', event => {
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: PUSH_VAPID_KEY
    }).then(newSub => {
      const data = newSub.toJSON();
      return self.clients.matchAll({ type: 'window' }).then(all => {
        all.forEach(c => c.postMessage({ type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: data }));
      });
    }).catch(() => {})
  );
});
