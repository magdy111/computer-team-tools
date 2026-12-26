/* أوفلاين: تخزين التطبيق كامل على الجهاز بعد أول فتح */
const CACHE = 'imei-log-v163';
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './css/fonts.css',
  './fonts/noto-sans-arabic-arabic.woff2',
  './fonts/noto-sans-arabic-latin.woff2',
  './fonts/roboto-mono-latin.woff2',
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
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put('./index.html', copy)).catch(() => {});
        return res;
      }).catch(() => caches.match('./index.html').then(r => r || caches.match('./')))
    );
    return;
  }

  /* الأصول: من الكاش فورًا + تحديث في الخلفية (stale-while-revalidate)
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
