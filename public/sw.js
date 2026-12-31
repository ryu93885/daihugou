// 一度開けば、電波のない場所でも「この端末で遊ぶ」が使えるようにする。
// 通信できるときは必ず最新のファイルを使い、できないときだけ保存済みのものを出す。
const CACHE = 'daihugou-files';
// 画面に必要な全ファイル。test/files.test.js が、書き漏れがないことを確かめている。
const FILES = [
  './', 'app.css', 'manifest.webmanifest',
  'icons/icon-180.png', 'icons/icon-192.png', 'icons/icon-512.png',
  'js/main.js', 'js/dom.js', 'js/explain.js', 'js/table.js', 'js/rules.js', 'js/local.js', 'js/online.js',
  'js/engine/cards.js', 'js/engine/plays.js', 'js/engine/match.js', 'js/engine/cpu.js', 'js/engine/options.js',
  'js/vendor/qrcode.js',
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES)));
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) await cache.put(e.request, fresh.clone());
      return fresh;
    } catch (err) {
      const saved = await cache.match(e.request, { ignoreSearch: true });
      if (saved) return saved;
      throw err;
    }
  })());
});
