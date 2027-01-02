#!/usr/bin/env node
/* qa/code-invariants.mjs — بنود الكود الدائمة (CI-01 … CI-25)
 *
 * الاستخدام:
 *   node qa/code-invariants.mjs [root]                  # فحص ثابت على الكود
 *   node qa/code-invariants.mjs [root] --log log.json    # + فحص لوج مسجّل (مصفوفة أحداث)
 *
 * root الافتراضي = مجلد المستودع اللي فيه js/app.source.js و index.html.
 *
 * ليه الملف ده موجود: بندين من اللي هنا (CI-02 و CI-09) هما **رجوع** لإصلاحين
 * اتعملوا قبل كده (v10.662 و v10.647). الإصلاح كان موجود والرجوع عدّى من غير ما
 * حد يحس، لأن مفيش حاجة كانت بتتأكد منه. الملف ده هو الحاجة اللي كانت هتمسكهم.
 *
 * القاعدة العامة اللي كل بند تحته: **أي سطر بيقول «تم» لازم يقابله تغيّر حقيقي
 * في الحالة** — مش مجرد رد ناجح من الشبكة.
 *
 * البنود ٥٥–٧٩ في PERMANENT-ITEMS.md هي نفس البنود دي بالترتيب.
 *
 *
 * ⚠️ تحذير قبل أي ✓ في الملف ده:
 * الفحص الثابت بيثبت **شكل الكود**، مش السلوك. إصلاحين الليلة (v10.647 وv10.662)
 * كانوا موجودين في الكود وشغالين على الورق، والرجوع حصل من مكان تاني في نفس الملف.
 * فالـ✓ هنا معناه «السطر بقى صح» — ومش معناه «البند اتصلح».
 * البند بيتقفل بس لما RT بتاعه يتقاس على هاش حي، ومحدش يقفل بند لأن الفحص أخضر.
 * ملاحظة: الفحص الثابت بيمسك الشكل، مش السلوك. البنود اللي محتاجة تشغيل
 * (save · sync · upload · photo) موجودة في آخر الملف في RUNTIME كقايمة تشغيل
 * للمختبر — الشكل هنا، والسلوك هناك.
 */
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const logIdx = argv.indexOf('--log');
const logPath = logIdx >= 0 ? argv[logIdx + 1] : '';
const rootArg = argv.find((a, i) => !a.startsWith('--') && i !== logIdx + 1);
const root = rootArg || process.cwd();

const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const SRC = read('js/app.source.js');
const HTML = read('index.html');
const PHOTOS = (() => { try { return read('js/photos.js'); } catch (e) { return ''; } })();

const fails = [];
const oks = [];
const notes = [];

const ok = (id, t) => oks.push(`${id} ✓ ${t}`);
const bad = (id, t, why) => fails.push(`${id} ✗ ${t}${why ? ' — ' + why : ''}`);

/* جسم دالة بالمطابقة بين الأقواس. بترجّع null لو مش موجودة. */
function fnBody(name) {
  const re = new RegExp('function\\s+' + name.replace(/[$]/g, '\\$') + '\\s*\\(', 'g');
  const m = re.exec(SRC);
  if (!m) return null;
  const open = SRC.indexOf('{', m.index);
  if (open < 0) return null;
  let d = 0;
  for (let i = open; i < SRC.length; i++) {
    const c = SRC[i];
    if (c === '{') d++;
    else if (c === '}') { d--; if (d === 0) return SRC.slice(open + 1, i); }
  }
  return null;
}
const has = (s, re) => re.test(s);
const absent = (s, re) => !re.test(s);
const order = (s, a, b) => { const i = s.search(a), j = s.search(b); return i >= 0 && j >= 0 && i < j; };

/* ───────────── ١) قواعد على مستوى الملف كله ───────────── */

/* CI-00أ: ممنوع أسماء دوال متكررة على المستوى الأعلى — التكرار معناه نسخة ميتة
   ونسخة شغالة، والمكان اللي بينادي مش عارف أنه بياخد التانية. */
(function () {
  const names = SRC.match(/^[ \t]*(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/gm) || [];
  const seen = {}, dup = [];
  names.forEach((l) => {
    const n = l.replace(/^[ \t]*(?:async\s+)?function\s+/, '').replace(/\s*\($/, '');
    if (seen[n]) dup.push(n); else seen[n] = 1;
  });
  if (dup.length) bad('CI-00أ', 'دوال معرّفة مرتين: ' + [...new Set(dup)].join(' · '), 'المتأخرة بتكسب والأولى ميتة');
  else ok('CI-00أ', 'مفيش أسماء دوال متكررة');
})();

/* CI-00ب: استثناء فاضي جوه الدوال اللي بتكتب أو بترفع = فشل مستتر. الأرقام دي
   خط الأساس وقت كتابة الملف — ممنوع تزيد. اللي بيقلّل مرحّب بيه وبيحدّث الرقم. */
const CATCH_BASELINE = {
  saveDevice: 35, saveDeviceInner: 62, pushDirty: 16, postPush: 4, pullPage: 1, pullAll: 1,
  applyPulled: 8, sendLogNow1a: 14, sendDailyLog: 6, learnUploadBatch: 1, learnPull: 2,
  photoPrune: 8, photoMarkUploaded: 6
};
(function () {
  const hit = [];
  Object.keys(CATCH_BASELINE).forEach((fn) => {
    const b = fnBody(fn);
    if (!b) { hit.push(fn + '(مش موجودة)'); return; }
    const n = (b.match(/catch\s*\([^)]*\)\s*\{\s*\}/g) || []).length;
    if (n > CATCH_BASELINE[fn]) hit.push(fn + ' ' + CATCH_BASELINE[fn] + '→' + n);
  });
  if (hit.length) bad('CI-00ب', 'catch فاضي زاد عن خط الأساس: ' + hit.join(' · '), 'فشل جديد بيتبلع');
  else ok('CI-00ب', 'catch الفاضي في مسارات الكتابة/الرفع في حدوده');
})();

/* CI-00ج: ممنوع id متكرر في index.html — العنصر التاني ميت و$() بيرجّع الأول. */
(function () {
  const ids = HTML.match(/\bid="([^"]+)"/g) || [];
  const seen = {}, dup = [];
  ids.forEach((s) => { const v = s.slice(4, -1); if (seen[v]) dup.push(v); else seen[v] = 1; });
  if (dup.length) bad('CI-00ج', 'id متكرر: ' + [...new Set(dup)].join(' · '), '');
  else ok('CI-00ج', 'مفيش id متكرر');
})();

/* ───────────── ٢) البنود ١–١٣ ───────────── */

/* CI-01 · serialLenOk بتحسب الطول وترجّع true دايمًا ⇒ أربع بوابات ميتة. */
(function () {
  const b = fnBody('serialLenOk');
  if (!b) return bad('CI-01', 'serialLenOk مش موجودة', '');
  const returnsLength = /return[^;]*\.length/.test(b);
  const alwaysTrue = /return true;\s*\}\s*$/.test(b.trim());
  if (!returnsLength || alwaysTrue) bad('CI-01', 'serialLenOk مابتستخدمش الطول في القرار', 'ترجّع true لأي قيمة مش فاضية');
  else ok('CI-01', 'serialLenOk بتحكم بالطول');
})();

/* CI-02 · فرع IMEI٢=IMEI١ بيرجع return قبل throw ⇒ الحفظ بيتسجل ok وهو مرفوض.
   ده رجوع v10.662. */
(function () {
  if (has(SRC, /__deferWhy\s*=\s*'imei_dup';\s*return;/)) bad('CI-02', 'فرع imei_dup بيرجع return قبل الـthrow', 'رجوع v10.662 — الحفظ بيقول ok ولا حاجة اتحفظت');
  else ok('CI-02', 'فرع imei_dup بيرمي defer');
})();

/* CI-03 · IMEI ١ إلزامي — قرار مجدي ٢ يناير ٢٠٢٧ ٠١:١٢: «لا طبعا متحفظش».
   سجل بسيريال من غير IMEI ١ ممنوع يتحفظ، والشاشة ممنوع تدعو لحفظة زي دي.
   تاريخ الرجوع: 543c1e2 (v10.922) غيّر `const serialOnly = false` لبُعد محسوب من
   الدرافت وحطّ `!serialOnly &&` على حارسَي no_code وno_imei1 — فالرفض بقى «حفظ».
   الفحص ده أشد من «رجّع السطر لـfalse» بالقصد: لو رجع false بس، شرط التخطي بيفضل
   موجود واللي بعده بيرجّعه تاني. المطلوب يتشال مش يتعطّل. */
(function () {
  const b = fnBody('saveDeviceInner');
  if (!b) return bad('CI-03', 'saveDeviceInner مش موجودة', '');
  if (/(?<![.\w$])serialOnly(?![\w$])/.test(b)) bad('CI-03', 'serialOnly لسه موجودة جوه الحفظ', 'فيه طريق يخلّي سجل من غير IMEI ١ يتحفظ — مجدي قال ترفض');
  else ok('CI-03', 'مفيش مسار «سيريال بس» في الحفظ');
  const lbl = (SRC.match(/[^\n]*actSaveNoImei[^\n]*/) || [''])[0];
  if (/serialOnly/.test(lbl)) bad('CI-03ب', 'نص الزرار بيدعو «حفظ بدون IMEI»', 'الشاشة بتدعو لحفظة الحفظ بيرفضها');
  else ok('CI-03ب', 'نص الزرار مايدعوش لحفظة مرفوضة');
})();

/* CI-04 · كيرسور السحب بيتحفظ وقت الرد قبل ما السجلات تتطبق. */
(function () {
  const b = fnBody('pullPage');
  if (!b) return bad('CI-04', 'pullPage مش موجودة', '');
  if (has(b, /setPullCursor\(/) || has(b, /localStorage\.setItem\('dl\.since'/)) bad('CI-04', 'كيرسور السحب بيتكتب جوه pullPage قبل التطبيق', 'سجلات بتتخطى للأبد لو الكتابة فشلت');
  else ok('CI-04', 'كيرسور السحب بيتكتب بعد التطبيق');
})();

/* CI-05 · فرع ميت بعد حارس سابق (نمط متكرر). */
(function () {
  if (has(SRC, /if\s*\(!code\s*&&\s*!deviceOk\)/)) bad('CI-05', 'شرط !code && !deviceOk بعد حارس !deviceOk', 'فرع ميت ورسالته عمرها ما بتظهر');
  else ok('CI-05', 'مفيش فرع ميت من النوع ده');
})();

/* CI-06 · savedLock مابيتفتحش أبدًا (سطر لا يفعل شيئًا). */
(function () {
  if (has(SRC, /if\s*\(!state\.savedLock\)\s*state\.savedLock\s*=\s*false/)) bad('CI-06', 'سطر savedLock = false معلّق على !savedLock', 'القفل بيفضل شغال طول الجلسة');
  else if (!has(SRC, /state\.savedLock\s*=\s*false/)) bad('CI-06', 'savedLock عمرها ما بتتصفّر', 'القراية التلقائية بتقف بعد أول حفظ');
  else ok('CI-06', 'savedLock بتتصفّر');
})();

/* CI-07 · متغير مش موجود (inQueue) بيرمي بالظبط لما التخزين يعدّي الحد. */
(function () {
  if (has(SRC, /(?<![.\w$])inQueue(?![\w$])/)) bad('CI-07', 'اسم inQueue مش معرّف في مكانه', 'photoPrune بترمي ReferenceError عند امتلاء التخزين');
  else ok('CI-07', 'مفيش متغير مش معرّف في photoPrune');
})();

/* CI-08 · نسخة سحب التعلّم بتتقدم قبل تطبيق العناصر. */
(function () {
  const b = fnBody('learnPull');
  if (!b) return bad('CI-08', 'learnPull مش موجودة', '');
  if (has(b, /if\s*\(\s*ver\s*\)\s*localStorage\.setItem\(LEARN_VER_KEY/)) bad('CI-08', 'learnVer بيتكتب بشرط ver بس', 'تصحيح فشل تطبيقه بيتخطى للأبد');
  else ok('CI-08', 'learnVer بيتكتب بعد نجاح التطبيق');
})();

/* CI-09 · تعديل سجل مع قراية تخزين فاشلة = سجل جديد بصمت. رجوع v10.647. */
(function () {
  const b = fnBody('saveDeviceInner');
  if (!b) return bad('CI-09', 'saveDeviceInner مش موجودة', '');
  const iAll = b.search(/await DB\.all\(\)/);
  const tail = iAll >= 0 ? b.slice(iAll, iAll + 500) : '';
  if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(tail)) bad('CI-09', 'catch فاضي حول DB.all() في مسار التعديل', 'رجوع v10.647 — التعديل بيبقى سجل جديد');
  else ok('CI-09', 'فشل قراءة السجل بيوقف الحفظ');
})();

/* CI-10 · serialShapeOk بتوقيعين ⇒ النداء بمعامل واحد بيرجّع false دايمًا. */
(function () {
  const defs = (SRC.match(/function\s+serialShapeOk\s*\(/g) || []).length;
  if (defs > 1) bad('CI-10', 'serialShapeOk معرّفة ' + defs + ' مرات', 'النداء بمعامل واحد بيقع على نسخة بمعاملين ⇒ false دايمًا');
  else ok('CI-10', 'serialShapeOk تعريف واحد');
})();

/* CI-11 · myBranchId من مصدرين (you · member). */
(function () {
  const defs = (SRC.match(/function\s+myBranchId\s*\(/g) || []).length;
  if (defs > 1) bad('CI-11', 'myBranchId معرّفة ' + defs + ' مرات', 'قيمتين لنفس الفرع من مصدرين');
  else ok('CI-11', 'myBranchId تعريف واحد');
})();

/* CI-12 · عدّاد الحفظ بيزيد قبل الكتابة. */
(function () {
  if (!order(SRC, /await DB\.add\(rec\)/, /logBump\('saves'\)/)) bad('CI-12', 'logBump(saves) قبل await DB.add(rec)', 'حفظ فاشل بيتعدّ في التقرير');
  else ok('CI-12', 'عدّاد الحفظ بيزيد بعد الكتابة');
})();

/* CI-13 · قفل المزامنة بيتقفل بعد الأواهات. */
(function () {
  const b = fnBody('syncNow');
  if (!b) return bad('CI-13', 'syncNow مش موجودة', '');
  const iAwait = b.search(/\bawait\b/);
  const iFlag = b.search(/state\.syncing\s*=\s*true/);
  if (iFlag < 0) bad('CI-13', 'state.syncing مابتتقفلش خالص', '');
  else if (iAwait >= 0 && iFlag > iAwait) bad('CI-13', 'state.syncing بتتقفل بعد أول await', 'مزامنتين ممكن يشتغلوا مع بعض');
  else ok('CI-13', 'القفل بيتقفل قبل أول await');
})();

/* ───────────── ٣) البنود ١٤–٢٥ (مسارات الرفع واللوج والتعلّم) ───────────── */

/* CI-14 · رفع التعلّم بيقول ok على مستوى الطلب مش العنصر. */
(function () {
  const b = fnBody('learnUploadBatch');
  if (!b) return bad('CI-14', 'learnUploadBatch مش موجودة', '');
  /* القاعدة الموسّعة: السيرفر بيرجّع accepted + skipped للدفعة الواحدة، والاتنين معناهم
     «العنصر وصل واتحسب» (skipped = مكرر معروف). الشرط الصحيح: accepted + skipped < اللي اتبعت
     = ضياع. الشكل القديم كان بيدور على accepted لوحده ويرفض الشكل الأصح. */
  if (!has(b, /accepted\s*[<>]=?\s*(items\.length|d\.skipped|Number\(d\.skipped\))/) && !has(b, /\(?__acc\s*\+\s*__skp\)?\s*<\s*items\.length/)) bad('CI-14', 'learnUploadBatch بترجّع ok من غير ما تقارن accepted', 'دفعة مرفوضة بتتشال من الطابور');
  else ok('CI-14', 'نتيجة التعلّم بتتحكم في accepted');
})();

/* CI-15 · طابور التعلّم بيفقد أقدم عناصره بصمت. */
(function () {
  const b = fnBody('learnQueueAdd');
  if (!b) return bad('CI-15', 'learnQueueAdd مش موجودة', '');
  if (has(b, /q\.shift\(\)/) && !has(b, /learn_queue_drop|queue_drop/)) bad('CI-15', 'q.shift() من غير سطر لوج', 'عناصر تعلّم بتتشال بصمت');
  else ok('CI-15', 'الطابور بيسجل اللي بيتشال');
})();

/* CI-16 · رد 2xx من غير مفتاح بيتحسب نجاح، والأصل بيتشال من الموبايل.
   الشكل المؤكد (من وكيل السيرفر، ١ يناير ٢٣:٥٥): فرع 2xx واحد بس بيرجع من غير مفتاح —
   لما records.photo_policy = 'not_needed' الرد بيكون
   {"ok":true,"skipped":"photo_not_needed","img_key":"","bytes":0,...} بحالة 200.
   (١٤ صف حي على السياسة دي وقت القياس.) كل النتايج التانية 4xx/5xx، ومنها 507
   storage_full — وده مقصود عشان العميل يحتفظ بالصورة.
   العميل: js/photos.js بيمسح على `if (r.ok)` لوحده — مابيقراش المفتاح ولا skipped —
   وبيقرا المفتاح بـ j.img_key || j.key || j.id || ''. ونفس المسار الصامت بيفتح لو
   الجسم مش JSON، لأن res.clone().json() بيرمي والمفتاح يبقى ''.
   النتيجة في سطر واحد: على السجلات دي الأصل بيتشال من الموبايل، ومفيش حاجة بتتكتب في R2،
   وrecords.photo_key مابيتحدثش، واللوج بيكتب photo_uploaded بمفتاح فاضي بدل skipped.
   العيب مش إن الصورة ضاعت (الصورة مش مطلوبة أصلًا) — العيب إن التطبيق بيسجّل إن حاجة
   اتحفظت وهي ماحصلتش. نفس ذنب القراية المخترعة.
   الإصلاح (بكرة، مش الليلة): الحارس على المفتاح مش على r.ok — مفيش مفتاح ⇒ الصورة تفضل
   على التليفون واللوج يقول kept/skipped، وphoto_uploaded مايتكتبش غير لما فيه مفتاح. */
(function () {
  if (!PHOTOS) { notes.push('CI-16 — js/photos.js مش موجود، اتخطى'); }
  else if (!has(PHOTOS, /ok:\s*!!res\.ok\s*&&\s*!!key/)) bad('CI-16', 'photos: 2xx من غير مفتاح بيتحسب نجاح', 'الأصل بيتمسح والسيرفر مش عنده الصورة');
  else ok('CI-16', 'الصورة بتتحسب نجاح بمفتاح بس');
  if (has(SRC, /d\.photoKey\s*=\s*String\(detail\.key \|\| id\)/)) bad('CI-16ب', 'photoKey بيتخترع من معرّف السجل', 'السجل بيشاور على مفتاح مش موجود');
  else ok('CI-16ب', 'photoKey مش بيخترع');
})();

/* CI-17 · فرع 413 بيضيّع reasons/dupInfo. */
(function () {
  const b = fnBody('postPush');
  if (!b) return bad('CI-17', 'postPush مش موجودة', '');
  const m = b.match(/res\.status === 413[\s\S]{0,600}/);
  if (m && !/reasons/.test(m[0])) bad('CI-17', 'فرع 413 بيرجّع من غير reasons/dupInfo', 'سجلات بتتوقف hold بدل ما تتعلّم مكررة');
  else ok('CI-17', 'فرع 413 بيحتفظ بالأسباب');
})();

/* CI-18 · «دفع N» من عدّاد السيرفر مش من الـids المقبولة. */
(function () {
  if (has(SRC, /accepted\s*\+=\s*out\.accepted/)) bad('CI-18', 'accepted من عدّاد السيرفر', 'الرقم المعروض مش عدد اللي اترفع');
  else ok('CI-18', 'الرقم المعروض من الـids');
})();

/* CI-19 · سطر لوج بيرمي في نفسه (res.status وres = null). */
(function () {
  if (has(SRC, /dlog\('gzip_refused',\s*\{\s*status:\s*res\.status\s*\}\)/)) bad('CI-19', 'gzip_refused بيقرا res.status وres = null', 'السطر عمره ما اتكتب');
  else ok('CI-19', 'gzip_refused بيسجل صح');
})();

/* CI-20 · «تم إرسال اللوج» والأجزاء الباقية فشلت + مسح المخزن. */
(function () {
  const b = fnBody('sendLogNow1a');
  if (!b) return bad('CI-20', 'sendLogNow1a مش موجودة', '');
  if (!has(b, /partsFailed|partFail\s*\+\+|partFailed/)) bad('CI-20', 'مفيش عدّاد لأجزاء اللوج الفاشلة', 'اللوج بيتمسح ويقول «تم» وأجزاء ضاعت');
  else ok('CI-20', 'الأجزاء الفاشلة بتمنع «تم» والمسح');
})();

/* CI-21 · كتابة اللوج بترجّع العدّادات لورا (كائن قديم بعد await). */
(function () {
  const b = fnBody('sendDailyLog');
  if (!b) return bad('CI-21', 'sendDailyLog مش موجودة', '');
  const iPost = b.search(/await logPost/);
  const iRead = b.search(/logRead\(\)/);
  if (iPost >= 0 && (iRead < 0 || iRead < iPost)) bad('CI-21', 'مفيش قراءة جديدة للّوج قبل الكتابة', 'عدّادات اتحسبت في النص بتتمسح');
  else ok('CI-21', 'اللوج بيتقرا تاني قبل الكتابة');
})();

/* CI-22 · تقرير التحديث بيتكتب مرة واحدة في العمر. */
(function () {
  const b = fnBody('updReportOnce');
  if (!b) return bad('CI-22', 'updReportOnce مش موجودة', '');
  const iF = b.search(/await fetchT\(SYNC_BASE \+ '\/log'/);
  const iV = b.search(/localStorage\.setItem\('dl\.lastVer'/);
  const between = (iF >= 0 && iV > iF) ? b.slice(iF, iV) : '';
  if (!between || /catch\s*\(/.test(between)) bad('CI-22', 'dl.lastVer بيتكتب بعد مسار الفشل كمان', 'تقرير التحديث بيضيع للأبد');
  else ok('CI-22', 'dl.lastVer بيتكتب بعد نجاح الإرسال');
})();

/* CI-23 · عدّاد محاولات اللوج بيتحرق قبل المحاولة. */
(function () {
  const b = fnBody('retryPendingLog');
  if (!b) return bad('CI-23', 'retryPendingLog مش موجودة', '');
  if (!order(b, /sendLogNow\(/, /dl\.logRetryN/)) bad('CI-23', 'dl.logRetryN بيزيد قبل الإرسال', 'ست محاولات بتتحرق ولو مفيش إرسال');
  else ok('CI-23', 'العدّاد بيزيد بعد المحاولة');
})();

/* CI-24 · applied في سحب التعلّم مش عدد اللي اتطبّق. */
(function () {
  const b = fnBody('learnPull');
  if (!b) return bad('CI-24', 'learnPull مش موجودة', '');
  if (!has(b, /failed|failedN/)) bad('CI-24', 'learn_pull مابيسجلش عدد الفاشل', 'applied بيتقري كأنه نجاح كامل');
  else ok('CI-24', 'سحب التعلّم بيسجل الفاشل');
})();

/* CI-25 · فشل كتابة طابور التعلّم مبلوع. */
(function () {
  const b = fnBody('learnQueueWrite');
  if (!b) return bad('CI-25', 'learnQueueWrite مش موجودة', '');
  if (/catch\s*\([^)]*\)\s*\{\s*\}/.test(b)) bad('CI-25', 'catch فاضي في learnQueueWrite', 'العنصر في الذاكرة بس وبيضيع مع reload');
  else ok('CI-25', 'فشل الكتابة مسجّل');
})();

/* ───────────── ٣ب) كنترولات بتقول «مفيش حاجة» — الحارس على الحالة المرئية ─────────────
   القاعدة (اتولدت من بلاغ مجدي على زرار الإلغاء، ٢ يناير ٢٠٢٧):
   أي كنترول بيرفض ويقول «مفيش حاجة» لازم يشتق شرطه من **اللي الشخص شايفه**
   (قيم الدرافت · ظهور العنصر · قيمة خانة)، مش من فلاج في الذاكرة بيتصفّر في مكان تالت.
   الفلاجات بتتمسح من كود تاني، فالشرط يبقى غلط من غير ما حد ياخد باله — والحارس
   بيقول للناس حاجة مش صحيحة عن حالة التطبيق.
   السابقة: corrNone (v10.399) — الزرار قال «مفيش تصحيحات» والعدّاد قال ٢٣. اتصحّحت
   بتوحيد الشرط، ورجعت نفس الفئة في زرار الإلغاء وزرار الزوم بعدها بشهور.
   اللي مش مسموح في الشرط: أي فلاج محفوظ. اللي مسموح: draft · hidden · value ·
   classList · querySelector · getElementById · $(). */

const NOACT_KEYS = ['nothingToCancel', 'fcNoStill', 'zoomNoImg', 'backupEmpty', 'resyncNone', 'corrNone'];
/* استثناءات مكتوبة بالسبب — ممنوع يتضاف استثناء من غير سبب هنا. */
const NOACT_ALLOW = {
  resyncNone: 'الرسالة عن نتيجة السحب (got) مش عن وجود حاجة؛ الشرط الفعلي هو got === 0 بعد applyPulled — يستاهل إعادة صياغة النص، مش حارس.',
  corrNone: 'حاليًا متسق: corrCount (7622) والفلتر في المسح (25697) الاتنين br:/gl: — اتسجل هنا كسابقة تاريخية، مش كعيب مفتوح.'
};
const VISIBLE = /draft|\.hidden|\.value|classList|querySelector|getElementById|\$\(/;

(function () {
  const misses = [];
  NOACT_KEYS.forEach((key) => {
    if (NOACT_ALLOW[key]) { notes.push('CI-26 — ' + key + ': استثناء مكتوب (' + NOACT_ALLOW[key].slice(0, 40) + '…)'); return; }
    const at = SRC.indexOf("T('" + key + "')");
    if (at < 0) { notes.push('CI-26 — ' + key + ': مش مستخدمة في الملف'); return; }
    const before = SRC.slice(Math.max(0, at - 400), at);
    const i = Math.max(before.lastIndexOf('if ('), before.lastIndexOf('if('));
    if (i < 0) { misses.push(key + ' (مفيش if قبلها)'); return; }
    const open = before.indexOf('(', i);
    let d = 0, j = open, cond = '';
    for (; j < before.length; j++) {
      if (before[j] === '(') d++;
      else if (before[j] === ')') { d--; if (d === 0) { cond = before.slice(open + 1, j); break; } }
    }
    const line = SRC.slice(0, at).split('\n').length;
    if (!VISIBLE.test(cond)) misses.push(key + ' @' + line + ' ← if (' + cond.trim().slice(0, 70) + ')');
  });
  if (misses.length) bad('CI-26', 'حارس «مفيش حاجة» مش بيقرا الحالة المرئية: ' + misses.join(' · '), 'بيقول للناس حاجة غير صحيحة عن حالة التطبيق');
  else ok('CI-26', 'كل حارس «مفيش حاجة» بيشتق شرطه من الحالة المرئية');
})();

/* CI-26ب · الشكل التاني لنفس العيب: شرط رفض بيتبني على فلاج محفوظ.
   الفلاجات دي بتتصفّر في مكان تالت، فبتفضل غلط من غير ما حد ياخد باله. */
const FLAG_NAMES = ['sheetIsOpen', 'lastStill', 'editId', 'saveBusy', 'logNowBusy', 'dupBlock', 'wasSheet', 'wasEdit'];
(function () {
  const hits = [];
  const re = /if\s*\(([^)]{0,120})\)\s*\{[^}]{0,160}T\('[^']+'\)/g;
  let m;
  while ((m = re.exec(SRC))) {
    const cond = m[1];
    if (VISIBLE.test(cond)) continue;
    if (!FLAG_NAMES.some((f) => new RegExp('(?<![.\\w$])_*' + f + '(?![\\w$])').test(cond))) continue;
    hits.push('@' + SRC.slice(0, m.index).split('\n').length + ' if (' + cond.trim().slice(0, 60) + ')');
  }
  if (hits.length) bad('CI-26ب', 'رفض برسالة بيتبني على فلاج: ' + hits.join(' · '), 'نفس عيب زرار الإلغاء');
  else ok('CI-26ب', 'مفيش رفض برسالة بيتبني على فلاج');
})();

/* ───────────── ٤) فحص لوج مسجّل (اختياري) ─────────────
   node qa/code-invariants.mjs . --log /downloads/log.json
   الملف: مصفوفة أحداث [{ ev, d, t }] زي dlogBuf بالظبط. */

function checkLog(events) {
  const evs = Array.isArray(events) ? events : [];
  const byEv = (n) => evs.filter((e) => e && e.ev === n);

  /* L1 · ممنوع save.action ناجح من غير سجل جديد. */
  const lyingSave = byEv('save.action').filter((e) => e.d && e.d.result === 'ok' && Number(e.d.rowsAfter) === Number(e.d.rowsBefore));
  if (lyingSave.length) bad('L1', 'save.action result:ok و rowsAfter == rowsBefore ×' + lyingSave.length, 'حفظ بيقول تم ولا حاجة اتكتبت');
  else ok('L1', 'مفيش حفظ ناجح من غير سجل');

  /* L2 · ممنوع log_part_fail بعده log_cleared (اللوج اتمسح وأجزاء ضاعت). */
  let sawPartFail = false, clearedAfter = 0;
  evs.forEach((e) => {
    if (!e) return;
    if (e.ev === 'log_part_fail') sawPartFail = true;
    else if (e.ev === 'log_cleared' && sawPartFail) { clearedAfter++; sawPartFail = false; }
  });
  if (clearedAfter) bad('L2', 'log_cleared بعد log_part_fail ×' + clearedAfter, 'أحداث ضاعت واللوج اتمسح');
  else ok('L2', 'مفيش مسح لوج بعد فشل جزء');

  /* L3 · ممنوع serial_short لسيريال طوله ١٠ أو أكتر. */
  const badShort = byEv('serial_short').filter((e) => e.d && Number(e.d.len) >= 10);
  if (badShort.length) bad('L3', 'serial_short على سيريال طويل ×' + badShort.length, 'فحص الشكل بيقول قصير وهو مش قصير');
  else ok('L3', 'serial_short على السيريالات القصيرة بس');

  /* L4 · ممنوع push_result فيه accepted > 0 وفي نفس الوقت queue_size ما نزلش. */
  const pushes = byEv('push_result');
  if (pushes.length) {
    const qs = byEv('queue_size');
    if (qs.length && pushes.some((p) => Number(p.d && p.d.accepted) > 0)) {
      const last = qs[qs.length - 1];
      if (last && last.d && Number(last.d.dirty) > 0 && Number(pushes[pushes.length - 1].d.accepted) > 0) {
        notes.push('L4 — آخر push قال accepted>0 والطابور لسه فيه dirty (مش خطأ بالضرورة، بس يستاهل نظرة)');
      } else ok('L4', 'الطابور بينزل مع الرفع المقبول');
    } else ok('L4', 'مفيش رفع مقبول');
  }
}

if (logPath) {
  try {
    const raw = JSON.parse(fs.readFileSync(logPath, 'utf8'));
    checkLog(Array.isArray(raw) ? raw : (raw && (raw.events || raw.log)) || []);
  } catch (e) { bad('LOG', 'مش قادر أقرا اللوج: ' + String(e.message || e), ''); }
} else {
  notes.push('فحص اللوج متخطى — مرّر --log <file> لمصفوفة أحداث dlogBuf');
}

/* ───────────── ٥) اللي بيتشغّل مش فحصًا ثابتًا ─────────────
   البنود دي بتحتاج تشغيل التطبيق. القايمة هنا مرجع للمختبر: كل بند بنفس رقمه. */

export const RUNTIME = [
  { id: 'RT-01', how: 'اقرأ سيريال من صورة سيريالها أقل من ١٠ خانات ⇒ state.unsure.serial === true والخانة ميتصدّرش.' },
  { id: 'RT-02', how: 'املأ IMEI٢ = IMEI١ واضغط حفظ ⇒ العدّاد زي ما هو و save.action.result !== "ok".' },
  { id: 'RT-03', how: 'سجل بسيريال ملى وIMEI ١ فاضي: الضغط ⇒ state.devices.length مايزيدش، والسبب ظاهر (toast أو #scanErr)، وsave.action.result !== "ok"، ونص الزرار مايقولش «حفظ بدون IMEI».' },
  { id: 'RT-04', how: 'احقن فشل في DB.add أثناء السحب ⇒ السجل ييجي في السحب اللي بعده.' },
  { id: 'RT-05', how: 'تغطية: كل T() مستخدمة في شرط لازم تظهر مرة في الهارنس.' },
  { id: 'RT-06', how: 'حفظ ناجح ثم صورة جديدة ⇒ savedLock === false؛ وقراءتين فاشلتين ورا بعض ⇒ auto_whole_fallback مرتين.' },
  { id: 'RT-07', how: 'photoPrune بـ used > limit ما ترميش، و local_evict يظهر.' },
  { id: 'RT-08', how: 'عنصر تعلّم بيرمي أثناء التطبيق ⇒ learnVer مايتقدمش عليه.' },
  { id: 'RT-09', how: 'تعديل سجل مع DB.all() بترمي ⇒ العدّاد مايزيدش + رسالة خطأ.' },
  { id: 'RT-10', how: 'serialShapeOk(brand, v) بترجّع true لسيريال سامسونج ١١ خانة؛ ومفيش serial_short في اللوج لسيريال عدّى فحص الطول.' },
  { id: 'RT-11', how: 'myBranchId() === العضو الحالي branchId.' },
  { id: 'RT-12', how: 'بفشل تخزين مقصود: logRead().saves مايزيدش.' },
  { id: 'RT-13', how: 'نداءين مزامنة في نفس اللحظة ⇒ طلب /pull واحد.' },
  { id: 'RT-14', how: 'سيرفر يرجّع accepted:0 ⇒ الدفعة تفضل في طابور التعلّم.' },
  { id: 'RT-15', how: '٢٠١ عنصر تعلّم ⇒ learn_queue_drop في اللوج.' },
  { id: 'RT-16', how: 'رد صورة 2xx من غير img_key ⇒ الأصل ميتشالش من الجهاز، والسجل بيبقى بمفتاح = معرّف السجل، وطلب الصورة بيرجع فاضي.' },
  { id: 'RT-17', how: 'دفعة كبيرة (413) ⇒ السجل المرفوض بياخد سبب "duplicate_imei" مش "rejected".' },
  { id: 'RT-18', how: '"دفع N" == عدد الـids اللي اتشالت من الطابور.' },
  { id: 'RT-19', how: 'gzip مرفوض ⇒ gzip_refused موجود في اللوج.' },
  { id: 'RT-20', how: 'لوج ٣ أجزاء و٢ فشلوا ⇒ مفيش «تم» ومفيش مسح للمخزن.' },
  { id: 'RT-21', how: 'حفظ أثناء إرسال التقرير اليومي ⇒ عدّاد saves ماينزلش بعد الإرسال.' },
  { id: 'RT-22', how: 'تقرير تحديث بيفشل ⇒ بيتعاد في الفتحة اللي بعدها.' },
  { id: 'RT-23', how: 'إغلاق التطبيق قبل الإرسال ⇒ محاولات اللوج مااتحرقتش.' },
  { id: 'RT-24', how: 'learn_pull.applied == عدد العناصر اللي اتغيّر بها حاجة فعلًا.' },
  { id: 'RT-25', how: 'localStorage ممتلئ ⇒ learn_queue_fail في اللوج.' },
];

/* ───────────── ٦) المخرجات ───────────── */

const out = [
  '=== qa/code-invariants.mjs — ' + path.basename(root) + ' ===',
  ...oks,
  ...fails,
  ...notes.map((n) => '· ' + n),
  '',
  `النتيجة: ${oks.length} ناجح · ${fails.length} فاشل · ${notes.length} ملاحظة`,
];
console.log(out.join('\n'));
if (fails.length) {
  console.log('\nالبنود اللي فشلت لازم تتصلح قبل النشر. الشكل الثابت ده مش دليل على السلوك — شغّل RT في المختبر كمان.');
  process.exit(1);
}
process.exit(0);
