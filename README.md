# Computer Team Tools

أدوات الويب الخاصة بفريق الكمبيوتر. الأداة الحالية: **سجل الأجهزة**.

Web tools for the computer team. Currently included: **IMEI Log**.

---

## نسخة الويب — Web version

**سجل الأجهزة** متاح كنسخة ويب تشتغل من المتصفح على الآيفون أو الأندرويد، ومن متصفح الكمبيوتر كمان بنفس الرابط، من غير تثبيت من أي متجر:

**https://magdy111.github.io/computer-team-tools/**

على شاشة الكمبيوتر الواسعة بتظهر نفس الشاشات، ولوحة الإدارة بتبقى جنب الفورم بدل ما تفتح لوحدها، والقوايم والشيتات بتشتغل زي الموبايل.

**Device Log** is available as a web version that runs in the browser on iPhone, on Android, and in a computer browser from the same link, with nothing to install from a store:

**https://magdy111.github.io/computer-team-tools/**

On a wide computer screen the same screens appear, with the admin panel beside the form instead of on its own, and the lists and sheets work the same way as on a phone.

## سجل الأجهزة — Device Log

تطبيق ويب (PWA) يفتح من المتصفح على الآيفون أو الأندرويد وبيتثبّت على الشاشة الرئيسية، ويشتغل أوفلاين بعد أول تحميل.

**وظيفته:** تقرأ باركود علبة الموبايل بالكاميرا، فيتجمّع معاك كود الموديل و IMEI 1 و IMEI 2، وبعدها تكتب الاسم السوقي والمساحة والرام واللون، وتحفظ الجهاز في قايمة على الجهاز نفسه. من شاشة الإرسال تختار فترة وتصدّر شيت إكسل حقيقي وتشاركه من غير أي سيرفر.

### التثبيت على الآيفون

1. افتح الرابط في **Safari**.
2. زر المشاركة (المربع اللي فوقه سهم) → **إضافة إلى الشاشة الرئيسية**.
3. افتح التطبيق من الأيقونة — هيشتغل ملء الشاشة زي أي تطبيق.

### المميزات

- قراءة باركود بـ Code128 / EAN / UPC / QR من كاميرا الموبايل أو من صورة في الألبوم.
- تحقق Luhn لأرقام IMEI قبل الحفظ، ومنع تكرار نفس الـIMEI.
- IMEI 2 اختياري (بعض العلب فيها IMEI واحد بس).
- قايمة فيها عدّادات (اليوم / أمس / هذا الشهر) وبحث، وشرايط للشركات بعدد كل شركة، وزرار يبدّل التقسيمة بين «باليوم» و«بالشركة».
- تصدير **xlsx** حقيقي (مش CSV) بنفس ترتيب الأعمدة: الموديل | المساحة والرام | اللون | IMEI 1 | IMEI 2 | الباركود | التاريخ.
- إرسال بالـshare sheet بتاع النظام (واتساب/بريد/حفظ في الملفات)، ولو مش متاح ينزّل الملف.
- واجهة عربي فصحى RTL + تبديل إنجليزي، ثيم داكن، وأكسنت أخضر.

### الخصوصية

كل البيانات محفوظة محليًا على جهازك في IndexedDB. مفيش حسابات، مفيش سيرفر، ومفيش أي بيانات بتطلع من التليفون.

### الحدود المعروفة (نسخة المتصفح)

- **قراءة الاسم السوقي والمساحة واللون بالـOCR مش موجودة.** الـOCR في المتصفح تقيل ومش دقيق على الآيفون، فالحقول دي بتتكتب يدويًا، والتطبيق بيقترح الاسم السوقي من الأجهزة اللي اتسجلت قبل كده بنفس الكود.
- **الاستعلام الأونلاين عن الاسم السوقي مش موجود.** استعلامات المواقع من المتصفح بتتصادم مع CORS ومحتاجة مفتاح، فمفيش مصدر مجاني يعتمد عليه.
- الباركود بيتقرأ بـ BarcodeDetector لو المتصفح بيدعمه، وإلا بمكتبة ZXing محلية. على الآيفون ممكن تحتاج تستخدم "التقاط صورة" أو "من الصور" بدل القراءة المستمرة لو الملصق صغير.

---

## IMEI Log (English)

A small installable web app (PWA) that runs in the phone browser and installs to the home screen. It works offline after the first load.

Scan the barcode on a phone box to capture the model code, IMEI 1 and IMEI 2, fill in the marketing name, storage/RAM and colour, then save the device locally. The Send screen exports a real `.xlsx` sheet for any date range and shares it through the system share sheet.

### Install on iPhone

1. Open the link in **Safari**.
2. Share → **Add to Home Screen**.
3. Launch it from the icon; it runs full screen like a native app.

### Features

- Barcode scanning (Code128 / EAN / UPC / QR) from the camera or a photo in the library.
- Luhn validation before saving, and duplicate IMEI protection.
- IMEI 2 is optional (some boxes carry only one).
- List with today / yesterday / this-month counters, search, brand chips with per-brand counts, and a toggle between grouping by day and by brand.
- Real `.xlsx` export with the fixed column order: Model | Storage & RAM | Colour | IMEI 1 | IMEI 2 | Barcode | Date.
- Share through the native share sheet (WhatsApp, Mail, Files); falls back to a download.
- Arabic (RTL) and English UI, dark theme, green accent.

### Privacy

All data stays on the device in IndexedDB. No accounts, no server, nothing leaves the phone.

### Known limits

- **No OCR** for the marketing name, storage/RAM or colour: in-browser OCR is heavy and unreliable on iPhone, so these are typed by hand and the app suggests the marketing name from devices saved earlier with the same code.
- **No online model lookup**: browser requests to spec sites hit CORS and need keys, so there is no free source to rely on.
- Barcode decoding uses `BarcodeDetector` where supported and a bundled ZXing build otherwise. On iPhone, "Take photo" / "From photos" is often more reliable than continuous scanning for small labels.

---

## الملفات / Files

```
index.html            الواجهة
css/app.css           التصميم
css/fonts.css         الخطوط (Noto Sans Arabic + Roboto Mono، محلية)
js/app.js             المنطق
js/scan.js            الكاميرا وقراءة الباركود
js/xlsx.js            مُصدِّر xlsx (بدون مكتبات خارجية)
js/db.js              التخزين المحلي (IndexedDB)
js/i18n.js            نصوص عربي/إنجليزي
sw.js                 أوفلاين (service worker)
manifest.webmanifest  بيانات التطبيق
icons/                الأيقونات
vendor/zxing.min.js   قراءة الباركود (Apache-2.0)
```
