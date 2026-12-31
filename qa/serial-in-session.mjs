/* بوابة serial-in-session — ٥ علب في جلسة واحدة، السيريال لازم يطلع في الخمسة.
   التشغيل: node qa/serial-in-session.mjs [baseUrl]
*/
import { loadPuppeteer, CHROME } from '../tests/camlab/_lib.mjs';
import fs from 'fs';
import path from 'path';

const base = process.argv[2] || 'http://127.0.0.1:8402';
const ROOT = process.cwd();
const BOXES = [
  path.join(ROOT, 'tests', 'photos', 'box-007.jpg'),
  path.join(ROOT, 'tests', 'photos', 'box-003.jpg'),
  '/downloads/box-004-050ffe46.jpg',
  '/workspace/imeas/fx/fixtures-v1/box-018-caca0f6f.jpg',
  '/workspace/imeas/fx/fixtures-v1/box-151-961ead75.jpg',
].filter((f) => fs.existsSync(f));

const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const p = await b.newPage(); await p.setViewport({ width: 375, height: 760 });
await p.evaluateOnNewDocument(() => { try { Object.defineProperty(navigator, 'serviceWorker', { get: () => undefined }); } catch (e) {} });
const errs = []; p.on('pageerror', (e) => errs.push(String(e).slice(0, 80)));
await p.goto(base + '/index.html', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('#fileInMain', { timeout: 20000 });
await new Promise((r) => setTimeout(r, 2500));

let pass = 0; const rows = [];
for (let i = 0; i < BOXES.length; i++) {
  const buf = fs.readFileSync(BOXES[i]);
  const dt = await p.evaluateHandle((b64, nm) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) u[k] = bin.charCodeAt(k);
    const d = new DataTransfer(); d.items.add(new File([u], nm, { type: 'image/jpeg' })); return d;
  }, buf.toString('base64'), path.basename(BOXES[i]));
  const el = await p.$('#fileInMain');
  await el.evaluate((x, d) => { x.files = d.files; x.dispatchEvent(new Event('change', { bubbles: true })); }, dt);
  for (let w = 0; w < 40; w++) {
    await new Promise((r) => setTimeout(r, 300));
    const s = await p.evaluate(() => { const st = window.__app.state || {}; return String(st.__imgSig || '') && String(st.__imgSig) === String(st.__stillSig || ''); }).catch(() => false);
    if (s) break;
  }
  const before = await p.evaluate(() => { let dl = []; try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {} return dl.filter((x) => x.ev === 'crop_end').length; });
  const t0 = Date.now();
  await p.evaluate(() => { const w = document.getElementById('cropScan'); if (w && !w.disabled) w.click(); });
  let ms = 0;
  for (let w = 0; w < 160; w++) {
    await new Promise((r) => setTimeout(r, 250));
    const n = await p.evaluate(() => { let dl = []; try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {} return dl.filter((x) => x.ev === 'crop_end').length; }).catch(() => 0);
    if (n > before) { ms = Date.now() - t0; break; }
  }
  const o = await p.evaluate(() => { const d = (window.__app.state || {}).draft || {}; return { serial: String(d.serial || ''), code: String(d.code || ''), name: String(d.name || '').slice(0, 18) }; });
  if (o.serial) pass++;
  rows.push(`${path.basename(BOXES[i])}: serial=${o.serial || '(فاضي)'} code=${o.code || '-'} name=${o.name} ms=${ms}`);
  console.log('  ' + rows[rows.length - 1]);
}
console.log(`serial-in-session: ${pass}/${BOXES.length} · pageErrors=${errs.length}`);
if (pass !== BOXES.length) { console.error('RED'); await b.close(); process.exit(1); }
console.error('GREEN'); await b.close(); process.exit(0);
