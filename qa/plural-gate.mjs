#!/usr/bin/env node
/* qa/plural-gate.mjs — بوابة الجمع العربي (٢ يناير ٢٠٢٧)
 *
 * القاعدة اللي بتحميها البوابة:
 *  - أي نص فيه {n} وبيعدّ حاجة لازم يكون عنده ٦ صيغ (Zero/One/Two/Few/Many/Other)
 *    في العربي والإنجليزي، والاسم نفسه مسجّل في PLURAL جوه js/i18n.js.
 *  - اللي مش عدد (اسم عضو، رقم نسخة، ترتيب، زوم) بيتسجّل في NOCOUNT بسبب مكتوب.
 *  - الصيغ العربية لازم تختلف فعلًا: «٣ سجلات» ≠ «١١ سجلًا» ≠ «١٠٠ سجل».
 *  - أي نداء T('اسم-عدّ') من غير عدد = غلط توصيل.
 *
 * الاستخدام: node qa/plural-gate.mjs [الجذر]      exit 1 لو فيه فشل
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const root = process.argv[2] || '.';
const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch (e) { return ''; } };

const SUFFIX = ['Zero', 'One', 'Two', 'Few', 'Many', 'Other'];
const fails = [];
const notes = [];
const fail = (m) => fails.push(m);

/* ---------- نحمّل ملف الترجمة الحقيقي في سياق مزيف ---------- */
const sandbox = { window: {}, console: { warn() {}, log() {}, error() {} } };
vm.createContext(sandbox);
try {
  vm.runInContext(read('js/i18n.js'), sandbox, { filename: 'js/i18n.js' });
} catch (e) {
  console.log('✗ I18N-LOAD — js/i18n.js مش بيتحمّل: ' + String(e && e.message).slice(0, 160));
  process.exit(1);
}
const I = sandbox.window.I18N;
if (!I || typeof I.t !== 'function') {
  console.log('✗ I18N-LOAD — window.I18N.t مش موجود');
  process.exit(1);
}
if (typeof I.dict !== 'function' || !I.PLURAL || !I.NOCOUNT) {
  console.log('✗ I18N-EXPORT — I18N.dict / I18N.PLURAL / I18N.NOCOUNT لازم يكونوا مصدّرين للبوابة');
  process.exit(1);
}
const AR = I.dict('ar');
const EN = I.dict('en');
const PLURAL = I.PLURAL;
/* NOCOUNT مصفوفة [مفتاح, سبب] — مش كائن، عشان بوابة المفاتيح المكررة ما تشوفهاش */
const NOCOUNT = {};
if (Array.isArray(I.NOCOUNT)) for (const pair of I.NOCOUNT) if (pair && pair[0]) NOCOUNT[pair[0]] = pair[1];
else Object.assign(NOCOUNT, I.NOCOUNT || {});

/* ---------- ١) كل اسم عدّ عنده الصيغ الستة في اللغتين ---------- */
for (const base of Object.keys(PLURAL)) {
  for (const suf of SUFFIX) {
    if (AR[base + suf] == null) fail('صيغة ناقصة (عربي): ' + base + suf);
    if (EN[base + suf] == null) fail('صيغة ناقصة (إنجليزي): ' + base + suf);
  }
}

/* ---------- ٢) أي نص فيه {n} لازم يكون مسجّل: صيغة عدّ أو «مش عدد» بسبب ---------- */
const suffixOf = (k) => {
  for (const s of SUFFIX) if (k.endsWith(s) && PLURAL[k.slice(0, -s.length)]) return s;
  return null;
};
for (const [k, v] of Object.entries(AR)) {
  if (!String(v).includes('{n}')) continue;
  if (suffixOf(k)) continue;
  if (PLURAL[k]) continue;
  if (NOCOUNT[k] && String(NOCOUNT[k]).trim()) continue;
  if (NOCOUNT[k] != null) { fail('سبب فاضي في NOCOUNT: ' + k); continue; }
  fail('نص فيه {n} مش مسجّل لا كعدّ ولا كـ«مش عدد»: ' + k);
}
for (const [k, v] of Object.entries(EN)) {
  if (!String(v).includes('{n}')) continue;
  if (suffixOf(k) || PLURAL[k]) continue;
  if (NOCOUNT[k] && String(NOCOUNT[k]).trim()) continue;
  fail('EN نص فيه {n} مش مسجّل: ' + k);
}

/* ---------- ٣) الصيغ العربية مختلفة فعلًا (ده اللي كان بيوقع التطبيق) ---------- */
for (const base of Object.keys(PLURAL)) {
  const g = (suf) => AR[base + suf];
  if (g('Few') != null && g('Many') != null && g('Few') === g('Many')) fail('«٣-١٠» و«١١-٩٩» نصوصهم واحدة: ' + base);
  if (g('One') != null && g('Few') != null && g('One') === g('Few')) fail('«واحد» و«٣-١٠» نصوصهم واحدة: ' + base);
  if (g('Two') != null && g('Few') != null && g('Two') === g('Few')) fail('«اتنين» و«٣-١٠» نصوصهم واحدة: ' + base);
  if (g('Zero') != null && g('One') != null && g('Zero') === g('One')) fail('«صفر» و«واحد» نصوصهم واحدة: ' + base);
  const all = SUFFIX.map(g).filter((x) => x != null);
  if (all.length === 6 && new Set(all).size === 1) fail('الست صيغ نفس النص: ' + base);
}

/* ---------- ٤) الأساس الميت: اسم العدّ نفسه مش لازم يفضل نص في القاموس ---------- */
for (const base of Object.keys(PLURAL)) {
  if (AR[base] != null) fail('اسم عدّ لسه معاه نص (مش هيتقرا): ' + base);
  if (EN[base] != null) fail('اسم عدّ لسه معاه نص (إنجليزي): ' + base);
}

/* ---------- ٥) أي نداء T('اسم-عدّ') من غير عدد = غلط توصيل ---------- */
const app = read('js/app.source.js');
if (app) {
  const re = /\bT\('([A-Za-z0-9_]+)'\s*\)/g;
  let m;
  const bad = new Set();
  while ((m = re.exec(app))) if (PLURAL[m[1]]) bad.add(m[1]);
  for (const k of bad) fail("نداء من غير عدد: T('" + k + "') — لازم T('" + k + "', { n: … })");
}

/* ---------- ٦) الدالة نفسها على الحالات الحرجة ---------- */
const cases = [[0, 'zero'], [1, 'one'], [2, 'two'], [3, 'few'], [10, 'few'], [11, 'many'], [99, 'many'], [100, 'other'], [101, 'other'], [103, 'few'], [200, 'other'], [1000, 'other']];
for (const [n, want] of cases) {
  const got = I.pluralForm(n);
  if (got !== want) fail('pluralForm(' + n + ') = ' + got + ' — المتوقع ' + want);
}
/* الأرقام العربية لازم تتقرا زي اللاتينية */
const arNum = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
if (I.t('nRecords', { n: arNum(3) }) !== String(AR.nRecordsFew).split('{n}').join(arNum(3))) fail('العدد بأرقام عربية مش بيتقرا (nRecords عند ٣)');

notes.push('أسماء عدّ: ' + Object.keys(PLURAL).length + ' · نصوص عدّ: ' + Object.keys(PLURAL).length * 6 +
  ' · «مش عدد»: ' + Object.keys(NOCOUNT).length);

if (fails.length) {
  fails.forEach((f) => console.log('✗ ' + f));
  console.log('بوابة الجمع: ' + fails.length + ' فشل');
  process.exit(1);
}
notes.forEach((n) => console.log('· ' + n));
console.log('بوابة الجمع: كل النصوص اللي بتعدّ عندها صيغها الستة ✓');
