// SavdoPro Service Worker v3.1.2 (Network-First HTML + Safe Immutable Assets) - Dasturchi: MuzaffarZed
const CACHE_NAME = 'savdopro-v3.1.2';
const STATIC_ASSETS = [
  './manifest.json',
  './savdopro_logo.png',
  './favicon.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch(() => {});
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Never intercept API calls, sync endpoints, APK downloads, or update feeds
  if (
    req.method !== 'GET' ||
    url.hostname.includes('supabase.co') ||
    url.hostname.includes('telegram.org') ||
    url.pathname.startsWith('/api/') ||
    url.pathname.endsWith('.apk') ||
    url.pathname.endsWith('ota-manifest.json') ||
    url.pathname.endsWith('version.json') ||
    url.pathname.endsWith('ai-lexicon-update.json')
  ) {
    return;
  }

  // HTML / SPA navigations -> NETWORK-FIRST so muzaffarzed.github.io/savdopro/ always serves latest code!
  const isHtmlNav =
    req.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('.html') ||
    (req.headers.get('accept') || '').includes('text/html');

  if (isHtmlNav) {
    event.respondWith(
      fetch(req, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkResponse;
        })
        .catch(() => caches.match(req).then((r) => r || caches.match('./')))
    );
    return;
  }

  // Versioned static JS/CSS/images -> Cache-with-background-refresh (and cache fallback offline)
  event.respondWith(
    caches.match(req).then((cachedResponse) => {
      const fetchPromise = fetch(req)
        .then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const copy = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      return cachedResponse || fetchPromise;
    })
  );
});
