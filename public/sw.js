// ネットワーク優先。圏外のときだけ前回の内容を使う(localhost / https で有効)
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || url.pathname.endsWith('config.js')) return;
  e.respondWith(caches.open('wanko-v7').then(async cache => {
    try {
      const res = await fetch(e.request, { cache: 'no-cache' });   // 更新がすぐ反映されるように毎回確認する
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(e.request)) || Promise.reject(err);
    }
  }));
});
