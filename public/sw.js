// ネットワーク優先。圏外のときだけ前回の内容を使う(localhost / https で有効)
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || url.pathname.endsWith('config.js')) return;
  e.respondWith(caches.open('wanko-v6').then(async cache => {
    try {
      const res = await fetch(e.request);
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      return (await cache.match(e.request)) || Promise.reject(err);
    }
  }));
});
