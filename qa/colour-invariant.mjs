#!/usr/bin/env node
/* qa/colour-invariant.mjs — بوابة اللون (أمر المالك ٣:٥٧)
 * القاعدة: الكود معروف ⇒ اللون المخزّن لازم يكون عضو في قايمة ألوان **الموديل ده**، أو فاضي.
 * ممنوع لون من موديل تاني (Absolute Black بتاع Redmi 17 الـ5G على علبة 4G).
 * بيشتغل على دالة الشجرة نفسها (colourFromCodeResolve) مش على نسخة منها.
 * الاستخدام: node qa/colour-invariant.mjs   →  كود خروج ١ لو الشرط اتكسر.
 */
import fs from 'fs';
const SRC = fs.readFileSync(new URL('../js/app.source.js', import.meta.url), 'utf8');
const CAT = JSON.parse(fs.readFileSync(new URL('../catalog/phones.json', import.meta.url), 'utf8'));
const grab = (sig) => {
  const i = SRC.indexOf(sig); const j = SRC.indexOf('{', i); let d = 0;
  for (let k = j; k < SRC.length; k++) { if (SRC[k] === '{') d++; else if (SRC[k] === '}') { d--; if (!d) return SRC.slice(i, k + 1); } }
  throw new Error('no end for ' + sig);
};
const models = CAT.models || [];
const byCode = (c) => models.find((m) => [].concat(m.code || [], m.model_codes || []).some((x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '') === String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, ''))) || null;
const normColour = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]/g, '');
const codeInCatalog = (c) => byCode(c);
const dlog = () => {};
const markUnsure = () => {};
const setDraftField = (k, v) => { state.draft[k] = v; };
const state = { draft: {}, lastRawText: '', colourUnconfirmed: false };
const BOX = new Function(grab('  const BOX_COLOURS_BY_CODE = {') + '\nreturn BOX_COLOURS_BY_CODE;')();
const boxColourKeyFor = new Function('BOX_COLOURS_BY_CODE', grab('  function boxColourKeyFor(code) {') + '\nreturn boxColourKeyFor;')(BOX);
const FN = new Function('normColour', 'codeInCatalog', 'dlog', 'markUnsure', 'setDraftField', 'state', 'BOX_COLOURS_BY_CODE', 'boxColourKeyFor',
  grab('  function colourFromCodeResolve() {') + '\nreturn colourFromCodeResolve;')(normColour, codeInCatalog, dlog, markUnsure, setDraftField, state, BOX, boxColourKeyFor);

const fixtures = [
  { code: '2606FRN72Y', colour: 'Absolute Black', raw: 'REDMI 17 Black Model: 2606FRN72Y', want: 'Black', why: 'لون الـ5G على علبة 4G' },
  { code: '2606FRN72Y', colour: 'Black', raw: 'REDMI 17 Black', want: 'Black', why: 'مطابق' },
  { code: '26062RN92G', colour: 'Black', raw: 'REDMI 17 Absolute Black', want: 'Absolute Black', why: 'موديل الـ5G بلونه' },
  { code: 'SM-A175F', colour: 'Light Blue', raw: 'SM-A175F Light BIUE', want: null, why: 'من قايمة الموديل أو فاضي' },
  { code: 'SM-A576B/DS', colour: 'Awesome Navy', raw: 'Awesome Navy', want: 'Awesome Navy', why: 'اسم العلبة من مفتاح الإجابات (n3)' },
  { code: 'SM-A576B/DS', colour: 'Teal', raw: 'Teal', want: '', why: 'Teal مش من قايمة الموديل ⇒ فاضي + مش متأكد' },
  { code: '', colour: 'Absolute Black', raw: 'x', want: 'Absolute Black', why: 'مفيش كود ⇒ المطبوع يفضل + مش متأكد' }
];
let bad = 0;
for (const f of fixtures) {
  state.draft = { code: f.code, colour: f.colour }; state.lastRawText = f.raw; state.colourUnconfirmed = false;
  const got = FN();
  const stored = String(state.draft.colour || '');
  const m = f.code ? byCode(f.code) : null;
  const list = m ? (m.colors || []) : [];
  const bk = f.code ? boxColourKeyFor(f.code) : '';
  const boxName = bk && BOX[bk] ? String(BOX[bk].box || '') : '';
  const inList = !f.code || !stored || list.some((x) => normColour(x) === normColour(stored)) || (boxName && normColour(boxName) === normColour(stored));
  const wantOk = f.want === null ? true : stored === f.want;
  const ok = inList && wantOk;
  if (!ok) bad++;
  console.log((ok ? 'PASS' : 'FAIL') + '  ' + f.code + '  ' + JSON.stringify(f.colour) + ' => ' + JSON.stringify(stored) +
    '  قايمة الموديل: ' + JSON.stringify(list) + (ok ? '' : '   // ' + f.why));
}
if (bad) { console.error('بوابة اللون: ' + bad + ' حالة مكسورة'); process.exit(1); }
console.log('بوابة اللون: كل الحالات سليمة (اللون المخزّن عضو في قايمة الموديل أو فاضي)');
