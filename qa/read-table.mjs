#!/usr/bin/env node
/* qa/read-table.mjs — الحَكَم الوحيد لقراية العلب (قرار مجدي ٤:٥٧)
 *
 * الاستخدام:
 *   node qa/read-table.mjs --url http://127.0.0.1:8401/index.html img1.jpg img2.jpg ...
 *   node qa/read-table.mjs --url ... --dir /downloads --glob 'box-*'
 *
 * المخرجات: جدول واحد (markdown + JSON) فيه لكل صورة:
 *   image | path | serial | imei1 | imei2 | colour | storage | ram | code | build
 * كل قياس بيتسجل بالبناء اللي اشتغل فعلًا (data-build من الصفحة)، ومعه لوج القراية.
 * المسارات: still (analyzeStill) · cropWhole (ملف → شيت القص → «قراءة الصورة كاملة»)
 * ممنوع أي سكربت تاني يقيس القراية — ده الوحيد. */
import fs from 'fs';
import path from 'path';
import { loadPuppeteer, CHROME } from '/workspace/fathalla-team-tools/tests/camlab/_lib.mjs';

const argv = process.argv.slice(2);
const get = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const URL_ = get('url', 'http://127.0.0.1:8401/index.html');
const WAIT_STILL = Number(get('still-wait', 6000));
const WAIT_WHOLE = Number(get('whole-wait', 32000));
const DIR = get('dir', '');
const GLOB = get('glob', '');
const OUT = get('out', '');
const CPU = Number(get('cpu', 0)) || 0;
const BUDGET = Number(get('budget', 6000)) || 6000;   /* ميزانية القراية (web.dev: performance budget) */   /* خنق المعالج — 6x ≈ آيفون بطيء */
let files = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1].startsWith('--')));
if (DIR) {
  const re = new RegExp('^' + (GLOB || '.*').replace(/\*/g, '.*') + '$');
  files = files.concat(fs.readdirSync(DIR).filter((f) => re.test(f)).map((f) => path.join(DIR, f)));
}
files = files.filter((f) => /\.(jpe?g|png|webp)$/i.test(f));
if (!files.length) { console.error('no images'); process.exit(2); }

const SRC = (() => { try { return new URL(URL_).host + new URL(URL_).pathname; } catch (e) { return URL_; } })();
const FIELDS = (st) => {
  const d = (st && st.draft) || {};
  const g = (k) => String(d[k] == null ? '' : d[k]);
  return { serial: g('serial'), imei1: g('imei1'), imei2: g('imei2'), colour: g('colour'), storage: g('storage'), ram: g('ram'), code: g('code') || g('model'), name: g('name') };
};
const logTail = () => {
  let dl = [];
  try { dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); } catch (e) {}
  return dl.filter((x) => /imei|serial|read\.|whole|slot/.test(String(x.ev))).slice(-12).map((x) => String(x.ev) + ' ' + JSON.stringify(x.d || {}).slice(0, 140));
};

const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const rows = [];
for (const f of files) {
  const name = path.basename(f);
  const b64 = fs.readFileSync(f).toString('base64');
  let p = null;
  try {
    p = await b.newPage();
    await p.setViewport({ width: 375, height: 760 });
    /* v10.685 (تدريب): معايرة الخنق — بنقيس سرعة الجهاز بمهمة مرجعية ثابتة،
       وبعدين نختار معامل الخنق اللي يوصّله لسرعة جهاز مرجعي (آيفون بطيء ≈ 1/6).
       قبل كده كان 6x رقم ثابت مش معاير، فأرقام الجلسات مش قابلة للمقارنة. */
    let cal = 0;
    try {
      const REF_MS = 900;   /* مرجع: نفس المهمة على آيفون بطيء */   /* المرجع: مهمة ٣٠٠ms على جهاز بطيء معروف */
      const probe = () => p.evaluate(() => { const t0 = performance.now(); let x = 0; for (let i = 0; i < 2e7; i++) x += Math.sqrt(i); return performance.now() - t0; });
      const base = await probe();
      cal = Math.max(1, Math.min(8, Math.round((REF_MS / Math.max(1, base)) * 10) / 10));
      if (CPU) cal = CPU;
      try { await p.emulateCPUThrottling(cal); } catch (e) {}
      console.log('# calibrated cpu x' + cal + ' (probe ' + Math.round(base) + 'ms, ref ' + REF_MS + 'ms)');
    } catch (e) {}
    await p.goto(URL_, { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 8000));
    /* ---- المسار ١: analyzeStill (الصورة زي ما هي) ---- */
    let still = { image: name, path: 'still', src: SRC };
    try {
      const r = await p.evaluate(async (b64) => {
        const img = new Image();
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/jpeg;base64,' + b64; });
        const out = await window.__app.analyzeStill({ src: img, w: img.naturalWidth, h: img.naturalHeight }, () => {});
        const F = out.fields || {};
        return { build: document.documentElement.getAttribute('data-build') || '', serial: F.serial || '', imei1: F.imei1 || '', imei2: F.imei2 || '', colour: F.colour || '', storage: F.storage || '', ram: F.ram || '', code: F.model || F.code || '' };
      }, b64);
      still = Object.assign(still, r);
    } catch (e) { still.error = String(e).slice(0, 120); }
    rows.push(still);

    /* ---- المسار ٢: ملف → cropWhole (نفس مسار المستخدم) ---- */
    let whole = { image: name, path: 'cropWhole', src: SRC };
    try {
      const el = await p.$('#fileInMain');
      const dt = await p.evaluateHandle((b64, nm) => {
        const bin = atob(b64); const u = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i);
        const d = new DataTransfer(); d.items.add(new File([u], nm, { type: 'image/jpeg' })); return d;
      }, b64, name);
      await el.evaluate((n, d) => { n.files = d.files; n.dispatchEvent(new Event('change', { bubbles: true })); }, dt);
      await new Promise((r) => setTimeout(r, 2500));
      await p.evaluate(() => { const w = document.getElementById('cropWhole'); if (w && !w.disabled) w.click(); });
      await new Promise((r) => setTimeout(r, WAIT_WHOLE));
      const r = await p.evaluate((FIELDS_SRC, LOG_SRC) => {
        const FIELDS = eval('(' + FIELDS_SRC + ')');
        const logTail = eval('(' + LOG_SRC + ')');
        let stg = [];
      try { const dl = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); stg = dl.filter((x) => /whole_stages|whole_done|read\.fail|read_ok|scan_deadline|budget|serial_pad_choice|imei_band_done/.test(String(x.ev))).slice(-6).map((x) => x.ev + ' ' + JSON.stringify(x.d || {}).slice(0, 90)); } catch (e) {}
      return { build: document.documentElement.getAttribute('data-build') || '', fields: FIELDS(window.__app.state), log: logTail(), stages: stg };
      }, FIELDS.toString(), logTail.toString());
      /* ميزانية صريحة: القراية اللي تعديها بتتعلّم FAIL بدل ما تعدي بصمت */
      let readMs = 0;
      try { const st = (r.stages || []).join(' '); const m = st.match(/"ms":(\d+)/); if (m) readMs = Number(m[1]); } catch (e) {}
      whole = Object.assign(whole, r.build ? { build: r.build } : {}, r.fields, { log: r.log, stages: r.stages, cpu: CPU, ms: readMs, over: readMs > BUDGET });
    } catch (e) { whole.error = String(e).slice(0, 120); }
    rows.push(whole);
    console.log('    budget ' + BUDGET + 'ms → ' + (whole.ms ? whole.ms + 'ms ' + (whole.over ? 'FAIL' : 'OK') : 'n/a'));
    const line = (x) => [x.image, x.path, x.serial || '—', x.imei1 || '—', x.imei2 || '—', x.colour || '—', x.storage || '—', x.ram || '—', x.code || '—', (x.build || '').slice(0, 10)].join(' | ');
    console.log('| ' + line(whole) + ' |');
  } catch (e) { console.error(name, 'FAIL', String(e).slice(0, 160)); }
  finally { try { if (p) await p.close(); } catch (e) {} }
}
await b.close();
const head = '| image | path | src | serial | imei1 | imei2 | colour | storage | ram | code | build |\n|---|---|---|---|---|---|---|---|---|---|---|';
const table = head + '\n' + rows.map((x) => '| ' + [x.image, x.path, x.src || '', x.serial || '—', x.imei1 || '—', x.imei2 || '—', x.colour || '—', x.storage || '—', x.ram || '—', x.code || '—', (x.build || '').slice(0, 10)].join(' | ') + ' |').join('\n');
console.log('\n' + table);
if (OUT) { fs.writeFileSync(OUT + '.json', JSON.stringify(rows, null, 1)); fs.writeFileSync(OUT + '.md', table + '\n'); }
