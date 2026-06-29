const CACHE_NAME = 'auto-blog-studio-v1';
const URLS_TO_CACHE = [
  '/',
  '/login',
  '/index.html',
  '/login.html',
  '/app.js',
  '/login.js',
  '/styles.css',
  '/manifest.json'
];

// インストール時にキャッシュ作成
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(URLS_TO_CACHE).catch(() => {
        // キャッシュに失敗してもサイレント継続
        console.log('Some assets failed to cache');
      });
    })
  );
  self.skipWaiting();
});

// アクティベーション時に古いキャッシュ削除
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) {
            return caches.delete(cacheName);
          }
        })
      );
    })
  );
  self.clients.claim();
});

// フェッチイベント - キャッシュファースト戦略
self.addEventListener('fetch', (event) => {
  // GETリクエストのみ処理
  if (event.request.method !== 'GET') {
    return;
  }

  event.respondWith(
    caches.match(event.request).then((response) => {
      if (response) {
        return response;
      }

      return fetch(event.request).then((response) => {
        // 成功したレスポンスのみキャッシュに追加
        if (!response || response.status !== 200 || response.type !== 'basic') {
          return response;
        }

        const responseToCache = response.clone();
        caches.open(CACHE_NAME).then((cache) => {
          cache.put(event.request, responseToCache);
        });

        return response;
      }).catch(() => {
        // ネットワークが使えない場合、キャッシュを返す
        return caches.match(event.request);
      });
    })
  );
});
