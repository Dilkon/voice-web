// Офлайн-кэш: модели и словари — сначала из кэша; страница и код — сначала из сети.
const CACHE = 'voice-v1';
const HEAVY = /\/(models|lexicon)\/|\.wasm$/;

self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([
    './', 'models/det.onnx', 'models/eslav_rec.onnx', 'models/eslav_dict.txt',
    'lexicon/ru.txt', 'lexicon/uk.txt', 'lexicon/en.txt',
  ]).catch(() => {})));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin) return;
  if (HEAVY.test(url.pathname) || url.pathname.includes('/assets/')) {
    // Имена в assets/ содержат хэш: кэш не устаревает.
    e.respondWith(caches.match(req).then(hit => hit || fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    })));
  } else {
    e.respondWith(fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then(hit => hit || caches.match('./'))));
  }
});
