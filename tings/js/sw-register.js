if('serviceWorker' in navigator && !window.Capacitor?.isNativePlatform?.()){
  navigator.serviceWorker.register('./sw.js').then(reg=>{
    // Pull the newest worker immediately so hard-refresh isn't required to
    // escape a stale optimizer/toast build.
    // It rejects when the connection drops mid-install; the next visit retries.
    reg.update().catch(()=>{});
  }).catch(()=>{});
}
