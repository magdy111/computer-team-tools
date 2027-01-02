#!/usr/bin/env node
/* ci/release.mjs — الرول الكامل: نسخة جديدة + بناء + مرآة + بوابات.
 *
 * بيعمل بالترتيب:
 *  ١) يزوّد APP_VERSION في js/app.source.js
 *  ٢) يولّد js/app.js من المصدر
 *  ٣) يبني dist ويحسب build (sha256 على حِمل الصفحة المصغّر)
 *  ٤) يكتب data-build و ?v= و cache في index.html و sw.js و app-version.json
 *  ٥) يعيد البناء (عشان dist يبقى فيه الطوابع الجديدة)
 *  ٦) يبني المرآة downloads/web من بايتات dist: نفس قايمة الملفات القديمة،
 *     وبعدها latest.zip + latest.json + web-version.json
 *  ٧) يشغّل بوابات الانحدار والنشر والمرآة
 *
 * الاستخدام: node ci/release.mjs --version v10.1237 [--skip-gates]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const SKIP_GATES = argv.includes('--skip-gates');
const ONLY_MIRROR = argv.includes('--only-mirror');   /* يعيد بناء المرآة بس من dist الحالي */
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const write = (p, s) => fs.writeFileSync(path.join(ROOT, p), s);
const run = (cmd, args, opts) => execFileSync(cmd, args, { cwd: ROOT, stdio: 'inherit', ...(opts || {}) });

const appVersionPath = path.join(ROOT, 'app-version.json');
let version = '';
if (!ONLY_MIRROR) {
/* ---------- ١) النسخة ---------- */
const av = JSON.parse(fs.readFileSync(appVersionPath, 'utf8'));
version = arg('--version', '');
if (!version || !/^v\d+\.\d+$/.test(version)) {
  console.error('لازم --version زي v10.1237');
  process.exit(2);
}
let src = read('js/app.source.js');
const verRe = /const APP_VERSION = 'v\d+\.\d+';/;
if (!verRe.test(src)) { console.error('APP_VERSION مش موجود في js/app.source.js'); process.exit(2); }
src = src.replace(verRe, `const APP_VERSION = '${version}';`);
write('js/app.source.js', src);
console.log('١) APP_VERSION = ' + version);

/* ---------- ٢) app.js من المصدر ---------- */
run(process.execPath, ['ci/sync-app-js.mjs']);

/* ---------- ٣) بناء أول ---------- */
run(process.execPath, ['ci/build-dist.mjs']);

/* ---------- ٤) الطوابع ---------- */
const manifest = JSON.parse(read('sourcemaps/build.json'));
const payload = manifest.minified
  .slice()
  .sort((a, b) => a.file.localeCompare(b.file))
  .map((r) => r.file + '\n' + sha(fs.readFileSync(path.join(ROOT, 'dist', r.file))) + '\n')
  .join('');
const build = sha(payload);
const stamp = build.slice(0, 8);
const builtAt = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

const oldAv = JSON.parse(read('app-version.json'));
const newAv = {
  version,
  cache: 'imei-log-' + stamp,
  min: oldAv.min,
  build,
  builtAt,
  contentStamp: stamp,
  /* البصمتين دول بيتكتبوا بعد آخر بناء — من بايتات الملفين النهائية نفسها */
  bundleSha: '',
  buildKind: 'sha256',
  cssSha: '',
};
write('app-version.json', JSON.stringify(newAv, null, 2) + '\n');

/* index.html: data-build + كل ?v= */
let html = read('index.html');
const oldStamp = String(oldAv.contentStamp || '').slice(0, 8);
html = html.replace(/data-build="[^"]*"/, `data-build="${build}"`);
html = html.split('?v=' + oldStamp).join('?v=' + stamp);
if (html.indexOf(`data-build="${build}"`) < 0) { console.error('data-build ماتكتبش'); process.exit(1); }
write('index.html', html);

/* sw.js: اسم الكاش */
let sw = read('sw.js');
sw = sw.replace(/const CACHE = 'imei-log-[a-f0-9]+';/, `const CACHE = 'imei-log-${stamp}';`);
write('sw.js', sw);

console.log(`٤) build ${stamp} · version ${version} · cache imei-log-${stamp}`);

/* ---------- ٥) إعادة البناء بالطوابع ---------- */
run(process.execPath, ['ci/build-dist.mjs']);

/* البصمات من بايتات الملفات اللي هتتنشر فعلًا، بعد آخر كتابة (تقرير الرقابة ٢/١) */
newAv.bundleSha = sha(fs.readFileSync(path.join(ROOT, 'dist/js/app.js')));
newAv.cssSha = sha(fs.readFileSync(path.join(ROOT, 'dist/css/app.css')));
write('app-version.json', JSON.stringify(newAv, null, 2) + '\n');
fs.copyFileSync(appVersionPath, path.join(ROOT, 'dist/app-version.json'));
console.log(`٥) bundleSha ${newAv.bundleSha.slice(0, 8)} · cssSha ${newAv.cssSha.slice(0, 8)}`);
}

/* ---------- ٦) المرآة من بايتات dist ---------- */
const versionFinal = ONLY_MIRROR ? JSON.parse(read('app-version.json')).version : version;
const buildFinal = ONLY_MIRROR ? JSON.parse(read('app-version.json')).build : build;
const stampFinal = String(buildFinal).slice(0, 8);
const builtAtFinal = ONLY_MIRROR ? JSON.parse(read('app-version.json')).builtAt : builtAt;
const MIRROR = path.join(ROOT, 'downloads/web');
const prev = JSON.parse(fs.readFileSync(path.join(MIRROR, 'latest.json'), 'utf8'));
const list = prev.files.map((f) => f.path);
const files = [];
const dropped = [];
for (const p of list) {
  const fromDist = path.join(ROOT, 'dist', p);
  const fromTree = path.join(ROOT, p);
  const from = fs.existsSync(fromDist) ? fromDist : fromTree;
  if (!fs.existsSync(from)) { dropped.push(p); continue; }
  const out = path.join(MIRROR, p);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.copyFileSync(from, out);
  files.push({ path: p, size: fs.statSync(out).size });
}
/* المرآة بتشيل نسخة app-version كمان، ونسخ جذرية من app.js/app.css (فحص 44 بيقارنهم) */
fs.copyFileSync(appVersionPath, path.join(MIRROR, 'app-version.json'));
for (const [from, to] of [['dist/js/app.js', 'app.js'], ['dist/css/app.css', 'app.css']]) {
  fs.copyFileSync(path.join(ROOT, from), path.join(MIRROR, to));
  const i = files.findIndex((f) => f.path === to);
  const size = fs.statSync(path.join(MIRROR, to)).size;
  if (i >= 0) files[i].size = size; else { files.push({ path: to, size }); list.push(to); }
}

/* الزيب من بايتات المرآة */
fs.rmSync(path.join(MIRROR, 'latest.zip'), { force: true });
run('zip', ['-X', '-q', '-9', 'latest.zip', ...list], { cwd: MIRROR });
const zipBuf = fs.readFileSync(path.join(MIRROR, 'latest.zip'));
const catalogVersion = (() => { try { return JSON.parse(read('catalog/version.json')).version; } catch { return prev.catalogVersion; } })();

const latest = {
  version: versionFinal,
  sha256: sha(zipBuf),
  size: zipBuf.length,
  builtAt: builtAtFinal,
  build: buildFinal,
  count: files.length,
  catalogVersion,
  files,
};
fs.writeFileSync(path.join(MIRROR, 'latest.json'), JSON.stringify(latest, null, 1) + '\n');
const webVersion = {
  version: versionFinal,
  sha256: latest.sha256,
  size: latest.size,
  zip: 'latest.zip',
  build: buildFinal,
  buildKind: 'sha256',
  contentStamp: stampFinal,
  builtAt: builtAtFinal,
};
fs.writeFileSync(path.join(MIRROR, 'web-version.json'), JSON.stringify(webVersion, null, 1) + '\n');
console.log(`٦) المرآة: ${files.length} ملف (متشال ${dropped.length}: ${dropped.slice(0,4).join(', ')}) · زيب ${(latest.size / 1024 / 1024).toFixed(2)} ميجا · sha ${latest.sha256.slice(0, 8)}`);

/* المرآة جوه الشجرة — نعيد البناء عشان dist يبقى فيه نفس قايمة الملفات */
run(process.execPath, ['ci/build-dist.mjs']);

/* ---------- ٧) البوابات ---------- */
if (!SKIP_GATES) {
  run(process.execPath, ['qa/regression-gate.mjs', '.']);
  run(process.execPath, ['ci/gate-dist.mjs']);
  run(process.execPath, ['ci/gate-mirror.mjs', '.']);
}
console.log(JSON.stringify({ version: versionFinal, build: buildFinal, stamp: stampFinal }, null, 1));
