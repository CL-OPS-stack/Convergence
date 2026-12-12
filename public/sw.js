// Service worker: caches the whole app (UI + bundled libraries) so Convergence opens with no internet.
// Books/articles themselves live in IndexedDB (see js/library.js), so they are available offline too.
const VERSION = 'convergence-v2';
const SHELL = [
  '/', '/index.html', '/manifest.webmanifest', '/css/style.css',
  '/js/app.js', '/js/library.js', '/js/render.js', '/js/offline-tutor.js',
  '/icons/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png',
  '/vendor/katex/katex.min.js', '/vendor/katex/katex.min.css', '/vendor/marked.umd.js', '/vendor/purify.min.js',
  '/vendor/jszip.min.js', '/vendor/pdfjs/pdf.min.mjs', '/vendor/pdfjs/pdf.worker.min.mjs',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  // Live data: always network (the app handles failures itself), except config which we keep a copy of.
  if (url.pathname.startsWith('/api/')) {
    if (url.pathname === '/api/config') e.respondWith(networkFirst(e.request));
    return;
  }
  // Fonts & libraries: cache-first. App code: network-first so updates show up, cache when offline.
  e.respondWith(url.pathname.startsWith('/vendor/') ? cacheFirst(e.request) : networkFirst(e.request));
});

async function cacheFirst(req) {
  const hit = await caches.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) (await caches.open(VERSION)).put(req, res.clone());
  return res;
}

async function networkFirst(req) {
  try {
    const res = await fetch(req);
    if (res.ok) (await caches.open(VERSION)).put(req, res.clone());
    return res;
  } catch {
    return (await caches.match(req)) || (await caches.match('/index.html'));
  }
}
