// Guarda la app para que abra rápido aunque haya poca señal en el súper
const CACHE = 'super-v16';
// El lector de precios (OCR) pesa varios MB y tiene versión fija: se guarda aparte y no se vuelve a bajar
const OCR_CACHE = 'super-ocr-5.1.1';
const OCR_URL = /^https:\/\/cdn\.jsdelivr\.net\/npm\/(tesseract\.js@5\.1\.1|tesseract\.js-core@5\.1\.1|@tesseract\.js-data\/eng@1\.0\.0)\//;
const FILES = ['./', 'index.html', 'style.css?v=14', 'app.js?v=14', 'manifest.json', 'icon.svg'];
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== OCR_CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  if (OCR_URL.test(e.request.url)) {   // primero la copia guardada
    e.respondWith(caches.open(OCR_CACHE).then(async (c) => {
      const hit = await c.match(e.request.url); if (hit) return hit;
      const r = await fetch(e.request.url, { mode: 'cors' });
      if (r.ok) await c.put(e.request.url, r.clone()).catch(() => {});
      return r;
    }));
    return;
  }
  const u = new URL(e.request.url);
  if (u.origin !== location.origin) return;
  // primero la red (para recibir actualizaciones), si no hay señal, la copia guardada
  e.respondWith(fetch(e.request).then((r) => { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); return r; }).catch(() => caches.match(e.request)));
});
