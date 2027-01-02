/* أوفلاين: تخزين التطبيق كامل على الجهاز بعد أول فتح */
const CACHE = 'imei-log-527ac2d9';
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
  './js/photos.js',
  './js/logstore.js',
  './js/xlsx.js',
  './js/scan.js',
  './js/label.js',
  './js/kie.js',
  './js/app.js',
  './js/bcworker.js',
  './vendor/uqr.min.js',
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


self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE).then(c => Promise.all(ASSETS.map((u) => c.add(u).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && k !== ENGINE_CACHE).map(k => caches.delete(k))))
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
      }).catch(async () => {
        /* v10.657: لو الكاش مافيهوش الملف، الرد كان undefined → respondWith بيفشل
           والصفحة تفضل بيضا. دلوقتي آخر حل: محاولة شبكة تانية، وإلا ٥٠٤ صريح. */
        try { const hit = await caches.match(req, { ignoreSearch: true }); if (hit) return hit; } catch (e) {}
        try { return await fetch(req, { cache: 'no-store' }); } catch (e) {}
        return new Response('/* offline */', { status: 504, headers: { 'content-type': 'text/javascript' } });
      })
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
  /* v10.988 (تقرير إشعارات): الوسم كان النوع، فإشعارين من نفس النوع بيدوسوا على
     بعض ومحدش بيشوف غير الأخير. الوسم بقى فريد لكل إشعار، وrenotify بيضمن تنبيه
     جديد. ومعاه معرّف السجل عشان الضغط يفتح السجل نفسه مش الشاشة الافتراضية. */
  const rid = String((p.data && p.data.recordId) || p.recordId || '');
  const nid = String(p.notificationId || p.data && p.data.notificationId || '');
  const tag = p.tag || (nid ? ('dl-' + nid) : (p.kind ? ('dl-' + p.kind + '-' + Date.now()) : 'devicelog'));
  const opts = {
    body: p.body || '',
    tag: tag,
    renotify: true,
    data: { url: (p.data && p.data.url) || p.url || '/', kind: p.kind || '', notificationId: nid, recordId: rid },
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
  /* v10.988: الضغط بيفتح السجل نفسه. التطبيق مفتوح ⇒ رسالة فيها معرّف السجل،
     والتطبيق مقفول ⇒ الرابط بيشيل ?rec= عشان الإقلاع يفتحه. */
  const rid = String(data.recordId || '');
  let url = data.url || '/';
  if (rid && url.indexOf('rec=') < 0) url += (url.indexOf('?') >= 0 ? '&' : '?') + 'rec=' + encodeURIComponent(rid);
  event.waitUntil((async () => {
    const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of all) {
      if (c.url.indexOf(self.registration.scope) === 0) {
        try { await c.focus(); } catch (e) {}
        try { c.postMessage({ type: 'devicelog-notification', kind: data.kind, url: url, recordId: rid, notificationId: data.notificationId || '' }); } catch (e) {}
        return;
      }
    }
    await clients.openWindow(url.indexOf('http') === 0 ? url : self.registration.scope + url.replace(/^\//, ''));
  })());
});

/* v10.988 (تقرير الإشعارات، البند ٢): مفيش معالج لتدوير نقطة الاشتراك — المتصفح
   بيبدّلها والسيرفر بيفضل على القديمة، فالإشعارات بتقف للأبد في السكوت.
   بنعمل اشتراك جديد بنفس المفتاح، وبنحفظه في كاش عشان التطبيق يبعته للسيرفر
   بصلاحياته أول ما يفتح (الـSW مش معاه كود التيم). */
self.addEventListener('pushsubscriptionchange', (event) => {
  event.waitUntil((async () => {
    try {
      const old = event.oldSubscription;
      const opts = (old && old.options) || {};
      const key = opts.applicationServerKey || null;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const c = await caches.open('dl-push-sub');
      await c.put('/__sub', new Response(JSON.stringify({ sub: sub.toJSON(), at: Date.now() }), { headers: { 'content-type': 'application/json' } }));
      const all = await clients.matchAll({ type: 'window', includeUncontrolled: true });
      for (const cl of all) { try { cl.postMessage({ type: 'devicelog-subscription-changed' }); } catch (e) {} }
    } catch (e) {
      try { const c = await caches.open('dl-push-sub'); await c.put('/__err', new Response(String((e && e.message) || e))); } catch (e2) {}
    }
  })());
});
