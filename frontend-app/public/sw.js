/*
 * Service Worker KedaiPOS
 * - App shell & aset statis: stale-while-revalidate (cepat + selalu diperbarui di belakang layar)
 * - Navigasi (HTML): network-first, fallback ke shell yang di-cache saat offline
 * - GET /api/*: network-first dengan fallback cache — POS tetap bisa memuat menu/meja saat offline
 * - GET /api/queue* (dan endpoint realtime lain): network-only — data antrian dipoll tiap beberapa
 *   detik dan dibagi ke banyak device, jadi tidak boleh fallback ke cache basi saat network sempat gagal
 * - Request non-GET tidak pernah di-cache (transaksi offline ditangani oleh antrian di aplikasi)
 */

const VERSION = 'kedaipos-v1';
const STATIC_CACHE = `${VERSION}-static`;
const API_CACHE = `${VERSION}-api`;
const APP_SHELL = ['/', '/manifest.json', '/logo.png', '/favicon.ico'];

// Endpoint realtime yang harus selalu ambil data terbaru dari server, tanpa fallback cache
const REALTIME_API_PATTERNS = [/^\/api\/queue/];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STATIC_CACHE).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key)))
      )
      .then(() => self.clients.claim())
  );
});

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) {
      cache.put(request, response.clone());
    }
    return response;
  } catch (err) {
    const cached = await cache.match(request);
    if (cached) return cached;
    throw err;
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const networkPromise = fetch(request)
    .then((response) => {
      if (response.ok) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);

  return cached || networkPromise.then((res) => {
    if (!res) throw new Error('offline dan tidak ada cache');
    return res;
  });
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // API realtime (antrian, dll): network-only, jangan pernah tampilkan snapshot cache yang basi
  if (REALTIME_API_PATTERNS.some((pattern) => pattern.test(url.pathname))) {
    event.respondWith(fetch(request));
    return;
  }

  // API lain: network-first supaya data selalu segar, cache sebagai cadangan offline
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(networkFirst(request, API_CACHE));
    return;
  }

  // Navigasi halaman: network-first, fallback ke app shell
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(STATIC_CACHE).then((cache) => cache.put('/', copy));
          return response;
        })
        .catch(() => caches.match('/'))
    );
    return;
  }

  // Aset statis (JS/CSS/font/gambar hasil build & /storage)
  event.respondWith(staleWhileRevalidate(request, STATIC_CACHE));
});

/* ------------------------------------------------------------------
 * Notifikasi push (chat & lonceng) — bunyi di HP walau aplikasi ditutup.
 * Android: Chrome/Edge/Samsung Internet. iOS 16.4+: aplikasi harus dipasang ke Layar Utama.
 * ------------------------------------------------------------------ */
const IS_IOS = /iPhone|iPad|iPod/i.test(self.navigator.userAgent || '');

self.addEventListener('push', (event) => {
  let p = {};
  try {
    p = event.data ? event.data.json() : {};
  } catch (e) {
    p = { title: 'KedaiPOS', body: event.data ? event.data.text() : '' };
  }

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Beri tahu tab yang terbuka supaya langsung memuat ulang data (chat/lonceng)
    wins.forEach((c) => c.postMessage({ type: 'push', payload: p }));

    // Aplikasi sedang dipakai di layar → cukup bunyi & toast di dalam aplikasi.
    // (iOS wajib selalu menampilkan notifikasi, jadi tetap ditampilkan.)
    const inUse = wins.some((c) => c.visibilityState === 'visible' && c.focused);
    if (inUse && !IS_IOS) return;

    await self.registration.showNotification(p.title || 'KedaiPOS', {
      body: p.body || '',
      icon: '/logo.png',
      tag: p.tag || undefined,
      renotify: !!p.tag,
      vibrate: [200, 100, 200],
      data: { url: p.url || '/', ...(p.data || {}) },
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/';

  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const win = wins.find((c) => new URL(c.url).origin === self.location.origin);
    if (win) {
      await win.focus();
      win.postMessage({ type: 'open', url });
      return;
    }
    await self.clients.openWindow(url);
  })());
});
