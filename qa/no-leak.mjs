/* اختبار «مفيش خلطة علبتين» — v10.703
   الهدف: قراية علبة ناجحة، بعدها قراية علبة فاشلة ⇒ حقول القراية التانية لازم تفضل فاضية.
   أي حقل من العلبة الأولى بيظهر في التانية = فشل.
   التشغيل: node qa/no-leak.mjs [baseUrl]
*/
import { loadPuppeteer, CHROME } from '../tests/camlab/_lib.mjs';
import fs from 'fs';
import path from 'path';

const base = process.argv[2] || 'http://127.0.0.1:8402';
const dir = path.join(process.cwd(), 'qa');
const A = path.join(process.cwd(), 'tests', 'photos', 'box-007.jpg');
const B = path.join(dir, 'blank-box.jpg');
const FIELDS = ['imei1', 'imei2', 'serial', 'code', 'name', 'storage', 'ram', 'colour', 'barcode'];
const fail = (m) => { console.error('FAIL: ' + m); process.exit(1); };

const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await b.newPage(); await p.setViewport({ width: 375, height: 760 });
await p.evaluateOnNewDocument(() => { try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined }); } catch (e) {} });
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 90)));
await p.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('#fileInMain', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 2500));

async function read(file) {
  const buf = fs.readFileSync(file);
  const dt = await p.evaluateHandle((b64, nm) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    const d = new DataTransfer(); d.items.add(new File([u], nm, { type: 'image/jpeg' })); return d;
  }, buf.toString('base64'), path.basename(file));
  const el = await p.$('#fileInMain');
  await el.evaluate((x, d) => { x.files = d.files; x.dispatchEvent(new Event('change', { bubbles: true })); }, dt);
  for (let w = 0; w < 40; w++) {
    await new Promise((r) => setTimeout(r, 300));
    const s = await p.evaluate(() => { const st = window.__app.state || {}; return String(st.__imgSig || '') && String(st.__imgSig) === String(st.__stillSig || ''); }).catch(() => false);
    if (s) break;
  }
  await p.evaluate(() => { const w = document.getElementById('cropScan'); if (w && !w.disabled) w.click(); });
  for (let w = 0; w < 160; w++) {
    await new Promise((r) => setTimeout(r, 250));
    const done = await p.evaluate(() => { let dl = []; try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {} return dl.some((x) => x.ev === 'crop_end'); }).catch(() => false);
    if (done) break;
  }
  await new Promise((r) => setTimeout(r, 1500));
  const res = await p.evaluate((fs) => { const d = (window.__app.state || {}).draft || {}; const o = {}; fs.forEach((k) => { o[k] = String(d[k] || ''); }); return o; }, FIELDS);
  try {
    const ev = await p.evaluate(() => { let dl = []; try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {}
      return dl.filter((x) => /imei|name|recover|restore|fill_|snap|learn|knowledge/i.test(String(x.ev))).map((x) => x.ev + ' ' + JSON.stringify(x.d || {}).slice(0, 70)).slice(-25); });
    console.log('  أحداث القراية: ' + JSON.stringify(ev, null, 0));
  } catch (e) {}
  return res;
}

const a = await read(A);
const gotA = FIELDS.filter((k) => a[k]);
console.log('قراية A (' + path.basename(A) + '):', JSON.stringify(a));
if (!gotA.length) fail('القراية الأولى ما جابتش أي حقل — الاختبار مش صالح');

const bb = await read(B);
console.log('قراية B (' + path.basename(B) + '):', JSON.stringify(bb));
const leaked = FIELDS.filter((k) => bb[k] && a[k] && bb[k] === a[k]);
if (leaked.length) fail('خلطة علبتين: ' + leaked.join(', ') + ' من A ظهرت في B');
const anyB = FIELDS.filter((k) => bb[k]);
if (anyB.length) fail('حقول ظهرت في قراية فاشلة: ' + anyB.map((k) => k + '=' + bb[k]).join(', '));
if (errs.length) fail('pageErrors: ' + errs.join(' | '));
console.log('PASS: قراية فاشلة بعد ناجحة ما ورّثتش ولا حقل');
await b.close();
process.exit(0);
