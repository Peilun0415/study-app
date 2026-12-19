/* 單字卡 PWA：網路優先，成功取得的 GET 回應存入快取供離線使用。改了頁面就把 CACHE 版號加一 */
const CACHE = 'study-app-v7';
const PRECACHE = ['./', 'index.html', 'english_vocab.html', 'japanes_lesson.html', 'manifest.json', 'icons/icon-192.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(PRECACHE)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !request.url.startsWith('http')) return;
  event.respondWith((async () => {
    try {
      const res = await fetch(request);
      // 也快取 CDN（Tailwind、Font Awesome、字型），日文頁離線時才有樣式
      if (res.ok || res.type === 'opaque') {
        const copy = res.clone();
        caches.open(CACHE).then((c) => c.put(request, copy));
      }
      return res;
    } catch {
      const hit = await caches.match(request, { ignoreSearch: request.mode === 'navigate' });
      if (hit) return hit;
      return new Response('目前離線，這一頁還沒在連線時開啟過，請連上網路後再試。', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=UTF-8' }
      });
    }
  })());
});
