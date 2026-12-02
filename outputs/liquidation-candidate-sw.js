const CACHE_VERSION = 'matca-erp-v2026-10-20-liquidation-complete-refresh-1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const BUILD_ASSETS = ["/assets/index-Bm3tg7R3.css","/assets/index-DTdAIpi2.js","/assets/RoutePreviewMap-CHDsAs-a.js"];
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  ...BUILD_ASSETS,
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(STATIC_CACHE)
      .then((cache) => cache.addAll(APP_SHELL)),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => {
        const previous = keys.filter(key => key.startsWith('matca-erp-') && key !== STATIC_CACHE);
        // Keep the preceding shell available to tabs that have not accepted the update.
        return Promise.all(previous.slice(0, -1).map(key => caches.delete(key)));
      })
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  event.respondWith(cacheFirstStatic(request));
});

async function networkFirstNavigation(request) {
  const cache = await caches.open(STATIC_CACHE);

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
      if (!response.ok) throw new Error('Navigation unavailable');
      // Only installation replaces the offline shell, together with all its assets.
      return response;
    } finally { clearTimeout(timer); }
  } catch {
    return (await cache.match('/index.html')) || (await cache.match('/')) || Response.error();
  }
}

async function cacheFirstStatic(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    await cache.put(request, response.clone());
  }
  return response;
}
