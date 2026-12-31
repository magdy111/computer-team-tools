/* بوابة «مفيش إصلاح ميت»: node --check + تشغيل هيدلس على صورتين + أي سطر خطأ في اللوج = FAIL
   الاستخدام: node qa/gate.mjs --url http://127.0.0.1:8402/index.html img1.jpg [img2.jpg] */
import { loadPuppeteer, CHROME } from '/workspace/fathalla-team-tools/tests/camlab/_lib.mjs';
import fs from 'fs';
const args = process.argv.slice(2);
const url = args[args.indexOf('--url') + 1];
const files = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--url');
const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
let fail = 0;
for (const f of files) {
  const p = await b.newPage(); await p.setViewport({ width: 375, height: 760 });
  const errs = [];
  p.on('pageerror', (e) => errs.push(String(e).slice(0, 160)));
  await p.goto(url, { waitUntil: 'domcontentloaded' });
  await new Promise((r) => setTimeout(r, 7000));
  const buf = fs.readFileSync(f);
  const el = await p.$('#fileInMain');
  const dt = await p.evaluateHandle((b64, name) => {
    const bin = atob(b64); const u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([u], name, { type: 'image/jpeg' })); return dt;
  }, buf.toString('base64'), f.split('/').pop());
  await el.evaluate((node, dt) => { node.files = dt.files; node.dispatchEvent(new Event('change', { bubbles: true })); }, dt);
  await new Promise((r) => setTimeout(r, 3000));
  await p.evaluate(() => { const w = document.getElementById('cropWhole'); if (w && !w.disabled && !w.hidden) w.click(); });
  await new Promise((r) => setTimeout(r, 26000));
  const o = await p.evaluate(() => {
    let dl = []; try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {}
    const d = (window.__app.state || {}).draft || {};
    return { bad: dl.map((x) => String(x.ev) + ' ' + JSON.stringify(x.d || {}).slice(0, 160)).filter((l) => /^err_|_err\b|err_r\d+|ReferenceError|TypeError/.test(l)).slice(-12), n: dl.length, f: { i1: d.imei1 || '', i2: d.imei2 || '', sn: d.serial || '', code: d.code || '' } };
  });
  const bad = o.bad.length + errs.length;
  if (bad) fail++;
  console.log(`${bad ? 'FAIL' : 'PASS'} ${f.split('/').pop().slice(0, 18)} log=${o.n} fields=${JSON.stringify(o.f)}`);
  o.bad.forEach((l) => console.log('   BAD', l));
  errs.forEach((l) => console.log('   PAGEERROR', l));
  await p.close();
}
await b.close();
process.exit(fail ? 1 : 0);
