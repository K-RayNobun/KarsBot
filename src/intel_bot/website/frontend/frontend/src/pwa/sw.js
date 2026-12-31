/* Service worker of the Kars PWA. Built by build/pwa.js: the build fills
   __VERSION__ and __PRECACHE__ (the shell: pages, icons, hashed bundles).
   - hashed bundles and icons: cache first, never revalidated;
   - the shell (navigation): network first, the cached page offline;
   - the API and the socket: never touched, never cached.
   - a new version waits until the member agrees (message "SKIP_WAITING"). */
const VERSION = '__VERSION__';
const PRECACHE = __PRECACHE__;
const CACHE = `kars-${VERSION}`;
const NETWORK_TIMEOUT = 6000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .then(async () => {
        // First installation: nothing to ask. An upgrade: the open page offers the refresh.
        const clients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        if (!self.registration.active) await self.skipWaiting();
        else clients.forEach((client) => client.postMessage({ type: 'SW_UPDATE' }));
      })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

const isApi = (url) => url.pathname.startsWith('/api/') || url.pathname.startsWith('/socket.io/');
const isBundle = (url) => url.pathname.startsWith('/assets/');

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const live = await Promise.race([
      fetch(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), NETWORK_TIMEOUT)),
    ]);
    if (live && live.ok) cache.put('/index.html', live.clone());
    return live;
  } catch {
    const cached = await cache.match('/index.html');
    if (cached) return cached;
    return Response.error();
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const live = await fetch(request);
  if (live && live.ok) cache.put(request, live.clone());
  return live;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request);
  const refresh = fetch(request).then((live) => { if (live && live.ok) cache.put(request, live.clone()); return live; }).catch(() => null);
  return cached || refresh || Response.error();
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || isApi(url)) return;
  if (request.mode === 'navigate') event.respondWith(networkFirst(request));
  else if (isBundle(url)) event.respondWith(cacheFirst(request));
  else event.respondWith(staleWhileRevalidate(request));
});
