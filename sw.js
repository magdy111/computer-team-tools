/* أوفلاين: تخزين التطبيق كامل على الجهاز بعد أول فتح */
const CACHE = 'imei-log-v737';
const VER = CACHE.replace(/^imei-log-/, '');
/* v10.523r: كاش محرك الـOCR منفصل وغير مُصدَّر — كان بيتشال مع كل تحديث نسخة،
   فكل تحديث كان بيكلّف المستخدم ٨.٢ ميجا تانية على باقة محدودة. */
const ENGINE_CACHE = 'imei-engine-v1';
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
  /* v10.523u: worker/core/traineddata (٨ ميجا) خارج قايمة التنزيل — ليهم كاش المحرك اللي بيفضل
     بين التحديثات. كانوا بيتنزّلوا مع كل نسخة، وأثناء التنزيل ده طلبات المحرك كانت بتفشل
     فـcreateWorker يعلّق والقراية تطلع engine_timeout. */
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


/* v10.654 (لوج مجدي ٥:٥٩م: «Script .../sw.js load failed» على iOS):
   الـinstall كان ممكن يفشل كله فيسيب الجهاز على كاش نص-مكسور وصفحة فاضية.
   القاعدة الجديدة: الـinstall عمره ما يرمي — كل أصل بيتحمّل لوحده، والـskipWaiting
   بيحصل مهما كانت النتيجة. */
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    try {
      const c = await caches.open(CACHE);
      await Promise.allSettled(ASSETS.map((u) => c.add(u)));
    } catch (err) { /* مفيش كاش؟ الصفحة تشتغل من الشبكة */ }
    try { await self.skipWaiting(); } catch (err) {}
  })());
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    try {
      const keys = await caches.keys();
      await Promise.allSettled(keys.filter((k) => k !== CACHE && k !== ENGINE_CACHE).map((k) => caches.delete(k)));
    } catch (err) {}
    try { await self.clients.claim(); } catch (err) {}
  })());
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

  /* v10.654: الصفحة عمرها ما تفضل فاضية — شبكة، بعدين كاش، وبعدين صفحة إعادة تحميل.
     قبل كده لو الكاش ناقص والشبكة فشلت، الرد كان undefined = شاشة بيضا. */
  if (req.mode === 'navigate') {
    e.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-store' });
        if (res && res.ok) {
          try { const c = await caches.open(CACHE); await c.put('./index.html', res.clone()); } catch (err) {}
        }
        return res;
      } catch (err) {
        try { const hit = await caches.match('./index.html'); if (hit) return hit; } catch (err2) {}
        try { const root = await caches.match('./'); if (root) return root; } catch (err2) {}
        return new Response(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          '<body style="background:#0b1015;color:#e8eef4;font-family:system-ui;padding:24px;text-align:center">' +
          '<p style="font-size:16px;line-height:1.7">التطبيق مش قادر يحمّل دلوقتي.<br>اتأكد من النت وجرّب تاني.</p>' +
          '<button onclick="location.reload()" style="margin-top:12px;padding:12px 20px;border-radius:12px;border:0;background:#3dc864;color:#04120a;font-weight:700;font-size:15px">إعادة المحاولة</button>' +
          '</body>',
          { headers: { 'content-type': 'text/html; charset=utf-8' } }
        );
      }
    })());
    return;
  }

  /* محرك الـOCR: من كاش المحرك أولًا، ويتخزن فيه — يفضل بين التحديثات */
  if (url.pathname.indexOf('/vendor/tesseract/') >= 0 || url.pathname.indexOf('/vendor/heic/') >= 0) {
    e.respondWith(
      caches.open(ENGINE_CACHE).then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && res.status === 200) { try { c.put(req, res.clone()); } catch (er) {} }
        return res;
      }).catch(() => hit || Response.error())))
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
