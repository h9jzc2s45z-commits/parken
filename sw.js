// Service Worker: hält die App-Dateien offline bereit. Belegungsdaten kommen immer frisch aus dem Netz.
const CACHE = 'parken-v3';
const SHELL = [
  './', 'index.html', 'style.css', 'app.js', 'data.js', 'estimator.js', 'osm_nagold.json',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.css',
  'https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/4.7.1/maplibre-gl.min.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET') return;
  // Belegung und Kartenkacheln nicht zwischenspeichern.
  if (url.hostname.includes('mobidata-bw.de') || url.hostname.includes('openfreemap.org')) return;
  // App-Dateien: erst Netz (damit Updates ankommen), bei Offline der Cache.
  event.respondWith(
    // Eigene Dateien immer beim Server nachprüfen (no-cache), damit Updates sofort ankommen.
    fetch(event.request, url.origin === location.origin ? { cache: 'no-cache' } : undefined)
      .then((res) => {
        if (res.ok && (url.origin === location.origin || url.hostname === 'cdnjs.cloudflare.com')) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      })
      .catch(() => caches.match(event.request).then((r) => r || caches.match('index.html'))),
  );
});
