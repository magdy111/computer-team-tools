/* بوابة serial-in-session — تقارن بالحقيقة مش بالفراغ.
   الحالات: match · mismatch · unknown (الحقيقة مش مؤكدة) · not_measured (التطبيق فاضي)
   التشغيل: node qa/serial-in-session.mjs [baseUrl]
*/
import { loadPuppeteer, CHROME } from '../tests/camlab/_lib.mjs';
import fs from 'fs';
import path from 'path';

const base = process.argv[2] || 'http://127.0.0.1:8402';
const ROOT = process.cwd();
const GT = JSON.parse(fs.readFileSync(path.join(ROOT, 'qa', 'ground-truth-5.json'), 'utf8'));
const IMAGES = {
  '003': path.join(ROOT, 'tests', 'photos', 'box-003.jpg'),
  '004': '/downloads/box-004-050ffe46.jpg',
  '007': path.join(ROOT, 'tests', 'photos', 'box-007.jpg'),
  '018': '/workspace/imeas/fx/fixtures-v1/box-018-caca0f6f.jpg',
  '151': '/workspace/imeas/fx/fixtures-v1/box-151-961ead75.jpg',
};
const ALT = {
  '003': '/workspace/imeas/fx/fixtures-v1/box-003-f883ab27.jpg',
  '007': '/workspace/imeas/fx/fixtures-v1/box-007-8882d5a6.jpg',
};
const FIELDS = ['serial', 'code', 'name', 'imei1', 'imei2', 'storage', 'ram', 'colour'];
const DOM = { imei1: '#fImei1', imei2: '#fImei2', serial: '#fSerial', code: '#fCode', name: '#fName', storage: '#fStorage', ram: '#fRam', colour: '#fColour' };
const norm = (v) => String(v == null ? '' : v).replace(/\s+/g, ' ').trim().toUpperCase();

const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const ctx = await b.createBrowserContext();
const p = await ctx.newPage();
await p.setViewport({ width: 375, height: 667, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
await p.setUserAgent('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1');
await p.evaluateOnNewDocument(() => {
  try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined }); } catch (e) {}
  try { Object.defineProperty(navigator, 'language', { get: () => 'ar-EG' }); Object.defineProperty(navigator, 'languages', { get: () => ['ar-EG', 'ar'] }); } catch (e) {}
});
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 80)));
await p.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('#fileInMain', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 2500));

const results = [];
for (const id of Object.keys(IMAGES)) {
  const img = fs.existsSync(IMAGES[id]) ? IMAGES[id] : ALT[id];
  if (!img || !fs.existsSync(img)) { console.log(`  ${id}: لا توجد صورة — تخطي`); continue; }
  const buf = fs.readFileSync(img);
  const dt = await p.evaluateHandle((b64, nm) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    const d = new DataTransfer(); d.items.add(new File([u], nm, { type: 'image/jpeg' })); return d;
  }, buf.toString('base64'), path.basename(img));
  const el = await p.$('#fileInMain');
  await el.evaluate((x, d) => { x.files = d.files; x.dispatchEvent(new Event('change', { bubbles: true })); }, dt);
  for (let w = 0; w < 50; w++) {
    await new Promise((r) => setTimeout(r, 300));
    const s = await p.evaluate(() => { const st = window.__app.state || {}; return String(st.__imgSig || '') && String(st.__imgSig) === String(st.__stillSig || ''); }).catch(() => false);
    if (s) break;
  }
  const t0 = Date.now();
  await p.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((x) => /قراءة المنطقة/.test(x.textContent || ''));
    if (btn && !btn.disabled) btn.click(); else { const w = document.getElementById('cropScan'); if (w && !w.disabled) w.click(); }
  });
  await new Promise((r) => setTimeout(r, Number(process.env.WAIT_MS || 15000)));
  const ms = Date.now() - t0;
  const got = await p.evaluate((dom) => { const o = {}; for (const k in dom) { const e = document.querySelector(dom[k]); o[k] = e ? String(e.value || '').trim() : ''; } return o; }, DOM);
  const row = { id, ms, states: {} };
  for (const f of FIELDS) {
    const gt = GT.boxes[id] && GT.boxes[id][f];
    const val = got[f];
    let st;
    if (!val) st = 'not_measured';
    else if (!gt || gt.confidence !== 'certain' || gt.value == null) st = 'unknown';
    else st = norm(val) === norm(gt.value) ? 'match' : 'mismatch';
    row.states[f] = { st, got: val, truth: gt ? gt.value : null };
  }
  results.push(row);
  console.log(`  ${id}: ` + FIELDS.map((f) => `${f}=${row.states[f].st}(${row.states[f].got || 'فاضي'})`).join(' · ') + ` ms=${ms}`);
  // بين القرايات: إلغاء + تفريغ
  await p.evaluate(() => {
    const c = Array.from(document.querySelectorAll('button')).find((x) => /إلغاء/.test(x.textContent || ''));
    if (c) c.click();
    const cl = document.getElementById('btnClear'); if (cl) cl.click();
  }).catch(() => {});
  await new Promise((r) => setTimeout(r, 1200));
}

const REQUIRED = ['003', '004', '007', '151'];
const bad = [];
for (const id of REQUIRED) {
  const r = results.find((x) => x.id === id);
  if (!r) { bad.push(id + ':not_measured'); continue; }
  if (r.states.serial.st !== 'match') bad.push(id + ':serial=' + r.states.serial.st);
}
console.log('serial gate: ' + (bad.length ? 'RED — ' + bad.join(', ') : 'GREEN (003 · 004 · 007 · 151 كلهم match)'));
if (errs.length) console.log('pageErrors=' + errs.length);
await b.close();
process.exit(bad.length ? 1 : 0);
