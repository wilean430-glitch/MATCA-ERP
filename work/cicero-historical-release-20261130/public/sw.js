const CACHE_VERSION = 'matca-erp-v2026-11-30-liquidation-historical-reconciliation-1';
const STATIC_CACHE = `${CACHE_VERSION}-static`;
const BUILD_ASSETS = [];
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
  // Operational responses have their own scoped IndexedDB repositories.
  // Never replay a cached API list over a newly acknowledged write.
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')
    || request.headers.has('Authorization') || request.cache === 'no-store') return;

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
  if (response.ok && !/no-store|private/i.test(response.headers.get('Cache-Control') || '')) {
    await cache.put(request, response.clone());
  }
  return response;
}
