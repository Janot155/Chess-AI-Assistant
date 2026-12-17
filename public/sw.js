const CACHE_PREFIX = 'chesslab-shell-';
const CACHE = 'chesslab-shell-v3';
const CORE = [
  '/',
  '/index.html',
  '/engine/stockfish-19-lite-single.js',
  '/engine/stockfish-19-lite-single.wasm'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE)
      .then(cache => cache.addAll(CORE))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE)
          .map(key => caches.delete(key))
      ))
      .then(async () => {
        await self.clients.claim();
        // Bring already-open tabs onto this deployment immediately.
        const openClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        await Promise.all(openClients.map(client => {
          try { return client.navigate(client.url); }
          catch { return Promise.resolve(); }
        }));
      })
  );
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const isEngineAsset = url.pathname.startsWith('/engine/');

    // Stockfish is version-pinned; cache its large WASM files for offline use.
    if (isEngineAsset) {
      const cachedEngine = await cache.match(request);
      if (cachedEngine) return cachedEngine;
      try {
        const response = await fetch(request);
        if (response.ok && response.type === 'basic') {
          await cache.put(request, response.clone());
        }
        return response;
      } catch {
        return (await cache.match(request)) || Response.error();
      }
    }

    // Always check the server first for the app shell, HTML, JS and CSS.
    // This prevents a previous deployment from remaining stuck in the browser.
    try {
      const response = await fetch(request, { cache: 'no-store' });
      if (response.ok && response.type === 'basic') {
        await cache.put(request, response.clone());
      }
      return response;
    } catch {
      const cached = await cache.match(request);
      if (cached) return cached;
      if (request.mode === 'navigate') {
        return (await cache.match('/index.html')) || Response.error();
      }
      return Response.error();
    }
  })());
});
