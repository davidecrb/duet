// Service worker: rende l'app installabile e conserva i file dell'interfaccia.
// Strategia "prima la rete": gli aggiornamenti arrivano subito, la copia salvata serve solo offline.
// I dati (richieste a Supabase) non vengono mai salvati qui.

const CACHE = 'duetto-v3';
const FILES = [
  './', 'index.html', 'styles.css', 'app.js', 'store.js', 'dates.js', 'config.js', 'theme.js',
  'manifest.webmanifest', 'fonts/DMSans.ttf', 'icons/icon-192.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('duetto-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  const ours = url.origin === self.location.origin || url.hostname === 'cdn.jsdelivr.net';
  if (request.method !== 'GET' || !ours) return;

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response.ok) {
          const copy = response.clone();
          event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
        }
        return response;
      })
      .catch(async () => (await caches.match(request)) ?? Response.error()),
  );
});
