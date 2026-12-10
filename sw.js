// Service Worker: macht die App offline-fähig.
// Nach Änderungen die Versionsnummer erhöhen, damit die Handys die neue Version laden.
const VERSION = 'adr-test-v10';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'cloud.js', 'desk.js', 'dots.js', 'ocr.js', 'billing.js', 'config.js', 'demo.js', 'i18n.js', 'qrcode.js',
  'html5-qrcode.min.js', 'supabase.js', 'html2canvas.min.js', 'jspdf.umd.min.js', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => { e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Nur eigene Dateien: zuerst Netz (immer aktuell), ohne Netz aus dem Cache. Datenbank-Anfragen nie cachen.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(fetch(e.request.url, { cache: 'no-cache' }).then(r => { const copy = r.clone(); if (r.ok) caches.open(VERSION).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true })));
});
