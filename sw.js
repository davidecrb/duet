// Service worker: rende l'app installabile, conserva i file dell'interfaccia e mostra le notifiche.
// Strategia "prima la rete": gli aggiornamenti arrivano subito, la copia salvata serve solo offline.
// I dati (richieste a Supabase) non vengono mai salvati qui.

const CACHE = 'duetto-v5';
const FILES = [
  './', 'index.html', 'styles.css', 'app.js', 'store.js', 'dates.js', 'config.js', 'theme.js', 'push.js',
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

// Nuova frase dall'altra persona (inviata da supabase/functions/duetto-notifiche).
self.addEventListener('push', (event) => {
  let message = {};
  try {
    message = event.data?.json() ?? {};
  } catch {
    message = { body: event.data?.text() };
  }
  // Va mostrata sempre: iPhone e Android tolgono il permesso alle app che ricevono notifiche "mute".
  event.waitUntil(self.registration.showNotification(message.title || 'Duetto', {
    body: message.body || 'Hai una nuova frase',
    icon: 'icons/icon-192.png',
    tag: 'duetto-frase',
    renotify: true,
  }));
});

// Toccando la notifica si apre (o torna in primo piano) Duetto sulla Home.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const home = new URL('./#home', self.registration.scope).href;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const app = open.find((client) => client.url.startsWith(self.registration.scope));
    if (app) {
      await app.focus();
      return;
    }
    await self.clients.openWindow(home);
  })());
});
