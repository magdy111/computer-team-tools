/* أوفلاين: تخزين التطبيق كامل على الجهاز بعد أول فتح */
const CACHE = 'imei-log-v553';
const VER = CACHE.replace(/^imei-log-/, '');
const ASSETS_RAW = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './css/fonts.css',
  './fonts/noto-sans-arabic-arabic.woff2',
  './fonts/noto-sans-arabic-latin.woff2',
  './fonts/roboto-mono-latin.woff2',
  './fonts/plex-arabic-400.woff2',
  './fonts/plex-arabic-600.woff2',
  './fonts/plex-latin-400.woff2',
  './fonts/plex-latin-600.woff2',
  './js/i18n.js',
  './js/brands.js',
  './brands/index.json',
  './brands/apple.json',
  './brands/google.json',
  './brands/honor.json',
  './brands/huawei.json',
  './brands/infinix.json',
  './brands/itel.json',
  './brands/lg.json',
  './brands/motorola.json',
  './brands/nokia.json',
  './brands/oneplus.json',
  './brands/oppo.json',
  './brands/realme.json',
  './brands/samsung.json',
  './brands/sony.json',
  './brands/tecno.json',
  './brands/vivo.json',
  './brands/xiaomi.json',
  './js/db.js',
  './js/xlsx.js',
  './js/scan.js',
  './js/label.js',
  './js/app.js',
  './js/bcworker.js',
  './vendor/bwip-qr.min.js',
  './vendor/qr.min.js',
  './vendor/zxing.min.js',
  './vendor/zxingwasm/reader.js',
  './vendor/zxingwasm/zxing_reader.wasm',
  './vendor/tesseract/tesseract.min.js',
  './vendor/tesseract/worker.min.js',
  './vendor/tesseract/core.js',
  './vendor/tesseract/eng.traineddata',
  './tac/tac.json',
  './catalog/phones.json',
  './catalog/version.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];
/* v10.374: الكود بيتخزن برقم نسخة في الرابط — كل نشر = رابط جديد، مفيش كاش قديم */
const ASSETS = ASSETS_RAW.map((u) => /\.(js|css)$/i.test(u) ? u + '?v=' + VER : u);


self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;

  /* ملف النسخة لازم دايمًا من الشبكة — مش من الكاش */
  if (url.pathname.endsWith('/app-version.json')) {
    e.respondWith(fetch(req, { cache: 'no-store' }).catch(() => caches.match(req)));
    return;
  }

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'reload' }).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  /* v10.326: الكود (js/css) من الشبكة الأول — كانت stale-while-revalidate بتخلي
     أول فتحة بعد أي نشر تشتغل بالكود القديم (مجدي شاف نصوص اتشالت من نسختين) */
  if (/\.(js|css)$/i.test(url.pathname)) {
    e.respondWith(
      fetch(req, { cache: 'reload' }).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }))
    );
    return;
  }

  /* باقي الأصول: من الكاش فورًا + تحديث في الخلفية (stale-while-revalidate)
     عشان أي نشر جديد يوصل مع أول تحميل بعد كده من غير ما المستخدم يعمل حاجة */
  e.respondWith(
    caches.match(req).then(hit => {
      /* التحديث في الخلفية بيتخطى كاش المتصفح (GitHub Pages بيعطي max-age=600) */
      const net = fetch(req, { cache: 'no-store' }).then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});

/* ---------- Web Push (عقد v6 §12) ---------- */
self.addEventListener('push', (event) => {
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch (e) { p = {}; }
  const title = p.title || 'DeviceLog';
  const opts = {
    body: p.body || '',
    tag: p.tag || p.kind || 'devicelog',
    data: { url: (p.data && p.data.url) || p.url || '/', kind: p.kind || '', notificationId: p.notificationId || '' },
    icon: 'icons/icon-192.png',
    badge: 'icons/icon-192.png',
    dir: 'rtl',
    lang: 'ar'
  };
  event.waitUntil(self.registration.showNotification(title, opts));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const url = data.url || '/';
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.indexOf(self.registration.scope) === 0) {
        try { await c.focus(); } catch (e) {}
        try { c.postMessage({ type: 'devicelog-notification', kind: data.kind, url: url }); } catch (e) {}
        return;
      }
    }
    await clients.openWindow(url.indexOf('http') === 0 ? url : self.registration.scope + url.replace(/^\//, ''));
  })());
});
