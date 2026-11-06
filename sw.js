const C = 'hbh-v3-buffalo-r3';
const F = [
  './',
  './index.html',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './data/buffalo-map.json',
  './data/PROVENANCE.json',
  './js/game.mjs',
  './js/parts.mjs',
  './js/gps.mjs',
  './js/economy.mjs',
  './js/save.mjs',
  './js/offline-stash.mjs',
  './js/graph.mjs',
  './js/spatial.mjs',
  './js/sprites.mjs',
  './js/police-quest.mjs',
  './js/quests-wallclock.mjs',
  './js/offline-piecewise.mjs',
];
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(C).then((c) => c.addAll(F)).then(() => self.skipWaiting())
  );
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== C).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', (e) => {
  // Only same-origin HTTP(S) GETs may enter the runtime cache.
  const safeGet = e.request.method === 'GET' && e.request.cache !== 'no-store'
    && !e.request.headers?.has('authorization') && !e.request.headers?.has('range') && (() => {
    const url = new URL(e.request.url);
    return /^https?:$/.test(url.protocol) && url.origin === self.location.origin;
  })();
  if (!safeGet) return;
  const response = fetch(e.request).then(async (r) => {
    if (r.ok && r.type !== 'opaque' && r.type !== 'opaqueredirect' && r.status !== 206
      && !/no-store/i.test(r.headers?.get('cache-control') || '')
      && (!r.url || new URL(r.url).origin === self.location.origin)) {
      try {
        await caches.open(C).then((c) => c.put(e.request, r.clone()));
      } catch (_) { /* A quota/cache error must not hide a healthy network response. */ }
    }
    return r;
  }).catch(() => caches.match(e.request));
  // Register synchronously; worker stays alive until every cache write settles.
  e.waitUntil(response.then(() => undefined));
  e.respondWith(response);
});
