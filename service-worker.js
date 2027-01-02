/* SANAD PWA service worker. Keep this scope-relative for GitHub Pages. */
const CACHE_NAME = 'sanad-pwa-v40';
const APP_ROOT = new URL('./', self.location.href);
const OFFLINE_URL = new URL('./offline.html', APP_ROOT).href;
const PRECACHE_URLS = [
  OFFLINE_URL,
  new URL('./manifest.webmanifest', APP_ROOT).href,
  new URL('./icons/icon-192.png', APP_ROOT).href,
  new URL('./icons/icon-512.png', APP_ROOT).href,
  new URL('./icons/icon-maskable-512.png', APP_ROOT).href,
  new URL('./assets/sanad-brand.webp', APP_ROOT).href,
  new URL('./assets/sanad-emblem.webp', APP_ROOT).href,
  new URL('./invoice-core.mjs', APP_ROOT).href,
  new URL('./bulk-import-core.mjs', APP_ROOT).href,
  new URL('./bulk-import-reader.mjs', APP_ROOT).href,
  new URL('./bulk-file-import-core.mjs', APP_ROOT).href,
  new URL('./shipping-code-admin-core.mjs', APP_ROOT).href,
  new URL('./remittance-calculator-core.mjs', APP_ROOT).href,
  new URL('./shipping-profit-core.mjs', APP_ROOT).href,
  new URL('./sanad-bot-core.mjs', APP_ROOT).href,
  new URL('./sanad-bot-skills.mjs', APP_ROOT).href,
  new URL('./variant-image-core.mjs', APP_ROOT).href,
  new URL('./assets/sanad-motion.js?v=4', APP_ROOT).href,
  new URL('./ui-sound-core.mjs', APP_ROOT).href,
  new URL('./notification-core.mjs', APP_ROOT).href,
  new URL('./order-shipment-tracking-core.mjs', APP_ROOT).href,
  new URL('./admin-orders-search-core.mjs', APP_ROOT).href,
  new URL('./assets/sounds/click.wav', APP_ROOT).href,
  new URL('./assets/sounds/navigate.wav', APP_ROOT).href,
  new URL('./assets/sounds/cart.mp3', APP_ROOT).href,
  new URL('./assets/sounds/success.mp3', APP_ROOT).href,
  new URL('./assets/sounds/error.mp3', APP_ROOT).href,
  new URL('./assets/sounds/toggle-on.mp3', APP_ROOT).href,
  new URL('./assets/sounds/toggle-off.mp3', APP_ROOT).href,
  new URL('./assets/sounds/notification.mp3', APP_ROOT).href,
  new URL('./assets/sounds/new-order.mp3', APP_ROOT).href,
  new URL('./assets/sounds/shipment-update.mp3', APP_ROOT).href
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.addAll(
    PRECACHE_URLS.map((url) => new Request(url, { cache: 'reload' }))
  )));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key.startsWith('sanad-pwa-') && key !== CACHE_NAME).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

// Only provide a static offline fallback for page navigations. Never cache Firebase,
// authentication responses, user-specific data, or third-party scripts/API responses.
self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(new Request(request, {cache:'no-store'})).catch(async () => {
        const cachedPage = await caches.match(request);
        return cachedPage || (await caches.match(OFFLINE_URL)) || Response.error();
      })
    );
    return;
  }

  if (!PRECACHE_URLS.includes(request.url)) return;
  if (new URL(request.url).pathname.endsWith('.mjs')) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_NAME);
      try {
        const fresh = await fetch(new Request(request, {cache:'no-store'}));
        if (fresh.ok) await cache.put(request, fresh.clone());
        return fresh;
      } catch (_) {
        return (await cache.match(request)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith(caches.match(request).then((cached) => cached || fetch(request)));
});

// Firebase Cloud Messaging delivers push events to the registration passed to getToken().
// Handle notification payloads directly so this worker can also serve as the PWA worker.
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let payload;
  try { payload = event.data.json(); } catch (_) { payload = { notification: { body: event.data.text() } }; }
  const notification = payload.notification || payload.data || {};
  const title = notification.title || 'سند';
  const options = {
    body: notification.body || notification.message || 'لديك تحديث جديد من سند',
    icon: new URL('./icons/icon-192.png', APP_ROOT).href,
    badge: new URL('./icons/icon-192.png', APP_ROOT).href,
    data: { url: notification.click_action || notification.link || payload.fcmOptions?.link || new URL('./', APP_ROOT).href }
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', APP_ROOT);
  if (target.origin !== self.location.origin) return;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => new URL(client.url).origin === target.origin && new URL(client.url).pathname.startsWith(APP_ROOT.pathname));
      if (existing) return existing.navigate(target.href).then(() => existing.focus());
      return self.clients.openWindow(target.href);
    })
  );
});
