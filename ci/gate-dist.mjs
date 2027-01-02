#!/usr/bin/env node
/* ci/gate-dist.mjs — بوابة مجلد النشر.
 *
 * بوابة الانحدار (qa/regression-gate.mjs) بتقيس النصوص في الشجرة، فبتشتغل على الشجرة قبل
 * التصغير (الملفات المصغّرة مفيهاش مسافات، وفحوصها مكتوبة على الشكل المقروء).
 * البوابة دي بتغطي النص التاني: إن اللي في dist/ هو نفس الشجرة بالظبط، ناقص التصغير بس.
 *
 * الاستخدام: node ci/gate-dist.mjs [root]        (ترجع exit 1 لو فيه فشل)
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import esbuild from 'esbuild';

const ROOT = path.resolve(process.argv[2] || '.');
const DIST = path.join(ROOT, 'dist');
const MAPS = path.join(ROOT, 'sourcemaps');
const ok = [];
const fails = [];
const warns = [];
const pass = (m) => ok.push(m);
const fail = (m) => fails.push(m);
const warn = (m) => warns.push(m);

const read = (p) => fs.readFileSync(p, 'utf8');
const exists = (p) => fs.existsSync(p);
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).length;

if (!exists(DIST)) {
  console.log(JSON.stringify({ gate: 'FAIL', fails: ['dist/ مش موجود — شغّل node ci/build-dist.mjs'] }, null, 1));
  process.exit(1);
}

/* G1 — index.html زي ما هو بالبايت */
if (sha(fs.readFileSync(path.join(ROOT, 'index.html'))) === sha(fs.readFileSync(path.join(DIST, 'index.html')))) pass('G1 index.html متطابق بالبايت');
else fail('G1 index.html اتغيّر في dist');

/* G2 — كل أصل في index.html موجود في dist */
{
  const html = read(path.join(DIST, 'index.html'));
  const refs = new Set();
  for (const m of html.matchAll(/(?:src|href)=["']([^"'#]+)["']/g)) {
    const u = m[1].split('?')[0];
    if (/^(https?:|data:|mailto:|#)/.test(u)) continue;
    refs.add(u.replace(/^\.?\//, ''));
  }
  const missing = [...refs].filter((r) => !exists(path.join(DIST, r)));
  if (missing.length) fail('G2 أصول في index.html مش موجودة في dist: ' + missing.join(', '));
  else pass(`G2 ${refs.size} أصل من index.html موجود في dist`);
}

/* G3 — كل أصل في sw.js موجود في dist */
{
  const sw = read(path.join(DIST, 'sw.js'));
  const list = [...sw.matchAll(/['"](\.\/[^'"]+)['"]/g)].map((m) => m[1].replace(/^\.\//, '')).filter((u) => u && u !== '');
  const missing = [...new Set(list)].filter((u) => !exists(path.join(DIST, u)));
  if (missing.length) fail('G3 أصول في sw.js مش موجودة في dist: ' + missing.slice(0, 8).join(', '));
  else pass(`G3 ${new Set(list).size} أصل من sw.js موجود في dist`);
}

/* G4 — مفيش sourceMappingURL منشور في الملفات اللي إحنا صغّرناها */
{
  const manifest = JSON.parse(read(path.join(MAPS, 'build.json')));
  const bad = [];
  for (const r of manifest.minified) {
    const p = path.join(DIST, r.file);
    if (exists(p) && /sourceMappingURL/.test(read(p))) bad.push(r.file);
  }
  if (bad.length) fail('G4 خرائط مصدر منشورة: ' + bad.join(', '));
  else pass(`G4 مفيش sourceMappingURL في ${manifest.minified.length} ملف مصغّر`);
}

/* G5 — مفيش بقايا تطوير */
{
  const leaked = ['node_modules', 'sourcemaps', '.git'].filter((d) => exists(path.join(DIST, d)));
  if (leaked.length) fail('G5 مجلدات تطوير في dist: ' + leaked.join(', '));
  else pass('G5 مفيش مجلدات تطوير في dist');
}

/* G6/G7 — كل ملف مصغّر بيتقرا، وأصغر من أصله */
{
  const manifest = JSON.parse(read(path.join(MAPS, 'build.json')));
  const bad = [];
  for (const r of manifest.minified) {
    const distFile = path.join(DIST, r.file);
    if (!exists(distFile)) { bad.push(r.file + ' (مش موجود)'); continue; }
    const buf = fs.readFileSync(distFile);
    if (buf.length > r.before) bad.push(r.file + ' (كبر)');
    try {
      if (r.kind === 'js') await esbuild.transform(buf.toString('utf8'), { loader: 'js', logLevel: 'silent' });
      else await esbuild.transform(buf.toString('utf8'), { loader: 'css', logLevel: 'silent' });
    } catch (e) { bad.push(r.file + ' (مش بيتقرا: ' + String(e.message).slice(0, 60) + ')'); }
  }
  if (bad.length) fail('G6/G7 مشكلة في ملفات مصغّرة: ' + bad.join(' · '));
  else pass(`G6/G7 ${manifest.minified.length} ملف مصغّر بيتقرا وأصغر من أصله`);
}

/* G8 — مفيش CSS selector ضاع في التصغير */
{
  /* esbuild بيكتب ::before كـ:before وبيشيل علامات التنصيص من قيم الخصائص — نفس المعنى */
  const norm = (s) => s
    .replace(/\s*([>+~,])\s*/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/::(before|after|first-line|first-letter|selection|placeholder|marker)\b/g, ':$1')
    .replace(/\[([a-zA-Z-]+)([~^$*|]?=)["']([^"'\]]+)["']\]/g, (m0, a, op, v) => (/^[A-Za-z_][\w-]*$/.test(v) ? `[${a}${op}${v}]` : m0))
    .replace(/:nth-child\(even\)/g, ':nth-child(2n)')
    .replace(/:nth-child\(odd\)/g, ':nth-child(2n+1)')
    .trim();
  /* خطوات @keyframes (from / to / 50%) مش selectors */
  const isKeyStep = (s) => /^(from|to|\d+(\.\d+)?%)$/.test(s);
  const selectors = (css) => {
    const t = css.replace(/\/\*[\s\S]*?\*\//g, '');
    const out = new Set();
    for (const m of t.matchAll(/([^{};]+)\{/g)) {
      const sel = m[1].trim();
      if (!sel || sel.startsWith('@')) continue;
      for (const one of sel.split(',')) { const n = norm(one); if (!isKeyStep(n)) out.add(n); }
    }
    return out;
  };
  const a = selectors(read(path.join(ROOT, 'css/app.css')));
  const b = selectors(read(path.join(DIST, 'css/app.css')));
  const missing = [...a].filter((s) => !b.has(s));
  if (missing.length) fail(`G8 ${missing.length} selector ضاع من css/app.css: ` + missing.slice(0, 6).join(' | '));
  else pass(`G8 ${a.size} selector — كلهم موجودين بعد التصغير`);
}

/* G9 — نفس قايمة الملفات، مفيش حاجة ضاعت في النسخ */
{
  const walk = (root, skip) => {
    const out = [];
    const rec = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        const r = path.relative(root, p).split(path.sep).join('/');
        if (skip.has(e.name)) continue;
        if (e.isSymbolicLink()) continue;
        if (e.isDirectory()) rec(p);
        else out.push(r);
      }
    };
    rec(root);
    return new Set(out);
  };
  const skip = new Set(['.git', 'node_modules', 'dist', 'sourcemaps']);
  const skipFile = (f) => /\.orig$/.test(f) || /\.bak/.test(f) || f === 'js/app.source.js' || /^downloads\/.+\.patch$/.test(f);
  const src = new Set([...walk(ROOT, skip)].filter((f) => !skipFile(f)));
  const dst = walk(DIST, new Set());
  const missing = [...src].filter((f) => !dst.has(f));
  if (missing.length) fail(`G9 ${missing.length} ملف من الشجرة مش موجود في dist: ` + missing.slice(0, 6).join(', '));
  else pass(`G9 ${src.size} ملف — نفس قايمة الشجرة`);
}

/* G12/G13 — بصمة المانيفست = بصمة الملف المنشور نفسه (مش هاش مركّب ولا نسخة قبله) */
{
  const av = JSON.parse(read(path.join(DIST, 'app-version.json')));
  const appSha = sha(fs.readFileSync(path.join(DIST, 'js/app.js')));
  const cssSha = sha(fs.readFileSync(path.join(DIST, 'css/app.css')));
  if (appSha === av.bundleSha) pass('G12 bundleSha = sha256(js/app.js) المنشور');
  else fail(`G12 bundleSha ${String(av.bundleSha).slice(0, 8)} ≠ sha256(app.js) ${appSha.slice(0, 8)}`);
  if (cssSha === av.cssSha) pass('G13 cssSha = sha256(css/app.css) المنشور');
  else fail(`G13 cssSha ${String(av.cssSha).slice(0, 8)} ≠ sha256(app.css) ${cssSha.slice(0, 8)}`);
}

/* G11 — js/app.js المنشور لازم يكون مصغّر js/app.source.js بالظبط (مفيش انحراف بين المراجَع والمنشور) */
{
  const manifest = JSON.parse(read(path.join(MAPS, 'build.json')));
  const row = manifest.minified.find((r) => r.file === 'js/app.js');
  if (!row || row.from !== 'js/app.source.js') fail('G11 js/app.js مش متولّد من js/app.source.js');
  else {
    const tmp = path.join(ROOT, '.gate-app.tmp.js');
    const esbuildMod = esbuild;
    await esbuildMod.build({
      entryPoints: [path.join(ROOT, 'js/app.source.js')], outfile: tmp, bundle: false,
      minify: true, keepNames: true, charset: 'utf8', legalComments: 'none', target: 'esnext', logLevel: 'silent',
    });
    const expected = sha(fs.readFileSync(tmp));
    fs.unlinkSync(tmp);
    const actual = sha(fs.readFileSync(path.join(DIST, 'js/app.js')));
    if (expected === actual) pass('G11 js/app.js المنشور = تصغير js/app.source.js');
    else fail('G11 js/app.js المنشور مش مطابق لتصغير js/app.source.js');
  }
}

/* G10 — المرآة (downloads/web) لازم تتبني من بايتات dist قبل النشر */
{
  const rootApp = JSON.parse(read(path.join(ROOT, 'app-version.json')));
  const mirrorPath = path.join(ROOT, 'downloads/web/latest.json');
  if (!exists(mirrorPath)) warn('G10 مفيش مرآة downloads/web');
  else {
    const lat = JSON.parse(read(mirrorPath));
    if (String(lat.build).slice(0, 8) !== String(rootApp.build).slice(0, 8)) {
      warn(`G10 المرآة على build ${String(lat.build).slice(0, 8)} والجذر ${String(rootApp.build).slice(0, 8)} — لازم تتبني من dist قبل النشر`);
    } else {
      /* نفس البناء: نتأكد إن بايتات app.js جوه الزيب هي بايتات dist */
      try {
        const zipApp = execFileSync('unzip', ['-p', path.join(ROOT, 'downloads/web/latest.zip'), 'js/app.js'], { maxBuffer: 32 * 1024 * 1024 });
        if (sha(zipApp) === sha(fs.readFileSync(path.join(DIST, 'js/app.js')))) pass('G10 المرآة فيها نفس بايتات dist لـjs/app.js');
        else warn('G10 المرآة فيها app.js قديم (مش مصغّر) — لازم تتبني من dist قبل النشر');
      } catch (e) { warn('G10 مش قادر أقرا latest.zip: ' + String(e.message).slice(0, 60)); }
    }
  }
}

/* تقرير الحجم: الحِمل اللي الصفحة بتنزّله فعلًا */
{
  const html = read(path.join(DIST, 'index.html'));
  const payload = ['index.html'];
  for (const m of html.matchAll(/(?:src|href)=["']([^"'#]+)["']/g)) {
    const u = m[1].split('?')[0].replace(/^\.?\//, '');
    if (!/^(https?:|data:|mailto:)/.test(u) && /\.(js|css)$/.test(u)) payload.push(u);
  }
  let raw = 0, g = 0;
  const rows = [];
  for (const p of [...new Set(payload)]) {
    const buf = fs.readFileSync(path.join(DIST, p));
    raw += buf.length; g += gz(buf);
    rows.push({ file: p, raw: buf.length, gzip: gz(buf) });
  }
  console.log(JSON.stringify({ gate: fails.length ? 'FAIL' : 'PASS', ok, warns, fails,
    payload: { files: rows, raw, gzip: g }, distBytes: dirSize(DIST) }, null, 1));
}

function dirSize(d) {
  let n = 0;
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    n += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return n;
}
process.exit(fails.length ? 1 : 0);
