// Keeps the small family screen working in a browser without the internet.
// It covers only that page; the main app has its own service worker.
const CACHE = 'tings-family-v13';
const FILES = ['./family-display.html','./css/family-display.css','./js/config.js','./js/share-crypto.js','./js/share-live.js','./js/share-client.js',
  './js/family-model.js','./js/family-sync.js','./js/family-scene.js','./js/family-display.js','./lib/js/qrcode-generator.js','./favicon.svg',
  // The planner, for when phones are away.
  './js/agenda-planner-worker.js','./js/family-planner-worker.js','./js/agenda-share.js','./js/family-coordinate.js','./js/family-bridge.js',
  './lib/js/highs.mjs','./lib/js/highs.wasm','./js/storage.js','./lib/js/adhan.umd.min.js','./js/data-schemas.js','./js/data-storage.js','./js/data-normalize.js',
  './js/data-backup.js','./js/data-planner-state.js','./js/data-primitives.js','./js/data-locations.js','./js/data-retention.js','./js/data-logs.js',
  './js/data-schedules.js','./js/data-format.js','./js/locations.js','./js/prayer-times.js','./js/weather.js','./js/scoring.js',
  './js/agenda-order.js','./js/today-view-fits.js','./js/today-view-reservations.js','./js/agenda-fast-graph.js','./js/today-view-week.js',
  './js/today-view-today.js','./js/agenda-optimizer.js','./js/agenda-optimizer-ilp.js','./js/agenda-forecast.js'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>/^tings-family-/.test(k) && k !== CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  const url = new URL(event.request.url);
  if(event.request.method !== 'GET' || url.origin !== location.origin) return;
  // Newest first; the saved copy only when the network does not answer.
  event.respondWith(fetch(event.request).then(res=>{
    if(res.ok){ const copy = res.clone(); caches.open(CACHE).then(cache=>cache.put(event.request,copy)); }
    return res;
  }).catch(()=>caches.match(event.request,{ignoreSearch:true})));
});
