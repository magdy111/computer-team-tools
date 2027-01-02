#!/usr/bin/env node
/* ci/build-dist.mjs — مجلد النشر.
 *
 * الشجرة هي المصدر: index.html و js/ و css/ بتفضل زي ما هي (قابلة للقراءة والمراجعة).
 * البيلد بيعمل نسخة نشر في dist/ ويصغّر فيها:
 *   - كل ملفات js/ اللي الصفحة بتشغّلها فعلًا (من index.html + js/bcworker.js)
 *   - css/app.css
 *
 * المستثنى عن قصد:
 *   js/ocr.js  — ملفات الـOCR ممنوع تتلمس (أمر مجدي ٢/١).
 *   js/kie.js  — شغل الباني التاني (مش موجود في الفرع ده دلوقتي؛ لو ظهر بيتخطى تلقائيًا).
 *   vendor/    — ممنوع تتلمس.
 *   js/app.source.js و *.orig و *.bak — دي مصادر/نسخ قديمة، مش بتتشغّل.
 *
 * خرائط المصدر بتتحفظ في sourcemaps/ بره dist/ — للتصحيح، ومبتتنشرش.
 *
 * الاستخدام: node ci/build-dist.mjs [root]
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import esbuild from 'esbuild';

const ROOT = path.resolve(process.argv[2] || '.');
const DIST = path.join(ROOT, 'dist');
const MAPS = path.join(ROOT, 'sourcemaps');

/* ممنوع تتصغّر — السبب مكتوب في الهيدر */
const NEVER_MINIFY = new Set(['js/ocr.js', 'js/kie.js']);
/* مصادر/نسخ قديمة مش بتتشغّل — مش داخلة التصغير ولا الحساب */
const SOURCE_ONLY = [/^js\/app\.source\.js$/, /\.orig$/, /\.bak/];
/* مجلدات مش بتتنشر */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'sourcemaps']);
/* ملفات مصدر/احتياطي ممنوع تتنشر: المصدر المقروء ونسخ *.orig/*.bak
   (فحص 42 في qa/release-audit بيتأكد إن كل نمط منهم ليه فلتر هنا) */
const SKIP_FILES = [/\.orig$/, /\.bak/, /^js\/app\.source\.js$/, /^\.app\.js\.tmp$/, /^downloads\/.+\.patch$/];
const isPublishSkipped = (r) => SKIP_FILES.some((re) => re.test(r));

const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const isSourceFile = (r) => SOURCE_ONLY.some((re) => re.test(r));

/* ---------- ١) نسخة من الشجرة لـ dist ---------- */
function copyTree(dir) {
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const src = path.join(dir, ent.name);
    if (SKIP_DIRS.has(ent.name)) continue;
    if (ent.isSymbolicLink()) continue;   /* مفيش لينكات في النشر */
    if (ent.isDirectory()) {
      fs.mkdirSync(path.join(DIST, rel(src)), { recursive: true });
      copyTree(src);
    } else {
      if (isPublishSkipped(rel(src))) continue;
      const out = path.join(DIST, rel(src));
      fs.mkdirSync(path.dirname(out), { recursive: true });
      fs.copyFileSync(src, out);
    }
  }
}

/* ---------- ٢) اللي الصفحة بتشغّله فعلًا ---------- */
function runtimeJs() {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const out = new Set();
  for (const m of html.matchAll(/<script[^>]+src=["']([^"']+)["']/g)) {
    const url = m[1].split('?')[0].replace(/^\.?\//, '');
    if (url.startsWith('js/') && fs.existsSync(path.join(ROOT, url))) out.add(url);
  }
  /* العامل (Web Worker) بيتحمّل من scan.js، مش من index.html */
  if (fs.existsSync(path.join(ROOT, 'js/bcworker.js'))) out.add('js/bcworker.js');
  /* أي ملف js موجود في الشجرة ومش مصدر/نسخة قديمة وبيتشغّل = يتصغّر حتى لو مش في index.html
     (زي kie.js لو نزل) — بنستثني بس اللي في NEVER_MINIFY والمصادر */
  for (const f of fs.readdirSync(path.join(ROOT, 'js'))) {
    const r = 'js/' + f;
    if (!f.endsWith('.js') || isSourceFile(r)) continue;
    out.add(r);
  }
  return [...out].filter((r) => !NEVER_MINIFY.has(r)).sort();
}

/* ---------- ٣) التصغير ---------- */
const gz = (buf) => zlib.gzipSync(buf, { level: 9 }).length;
const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/* js/app.js بيتولّد من js/app.source.js (المصدر المقروء) — أمر مجدي ٢/١ */
const GENERATED_FROM = { 'js/app.js': 'js/app.source.js' };

async function minifyJs(relPath) {
  const src = path.join(ROOT, GENERATED_FROM[relPath] || relPath);
  const out = path.join(DIST, relPath);
  const before = fs.readFileSync(src);
  await esbuild.build({
    entryPoints: [src],
    outfile: out,
    bundle: false,
    minify: true,
    keepNames: true,      /* أسماء الدوال بتفضل — اللوجات وستاك التراس بتتقري زي النهاردة */
    charset: 'utf8',      /* من غيرها العربي بيتحوّل \uXXXX والملف بيكبر */
    legalComments: 'none',
    sourcemap: 'external',
    target: 'esnext',     /* مفيش تحويل صيغة: نفس اللي الكاتب كتبه */
    logLevel: 'silent',
  });
  let code = fs.readFileSync(out, 'utf8');
  code = code.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, '\n');
  fs.writeFileSync(out, code);
  const mapFrom = out + '.map';
  if (fs.existsSync(mapFrom)) {
    const mapTo = path.join(MAPS, relPath + '.map');
    fs.mkdirSync(path.dirname(mapTo), { recursive: true });
    fs.renameSync(mapFrom, mapTo);
  }
  const after = fs.readFileSync(out);
  return { file: relPath, kind: 'js', from: GENERATED_FROM[relPath] || relPath,
    before: before.length, after: after.length,
    gzBefore: gz(before), gzAfter: gz(after), sha: sha(after) };
}

async function minifyCss(relPath) {
  const src = path.join(ROOT, relPath);
  const out = path.join(DIST, relPath);
  const before = fs.readFileSync(src);
  await esbuild.build({
    entryPoints: [src],
    outfile: out,
    minify: true,
    charset: 'utf8',
    legalComments: 'none',
    sourcemap: 'external',
    target: 'esnext',
    logLevel: 'silent',
  });
  let code = fs.readFileSync(out, 'utf8');
  code = code.replace(/\n?\/\*# sourceMappingURL=.*?\*\/\s*$/, '\n');
  fs.writeFileSync(out, code);
  const mapFrom = out + '.map';
  if (fs.existsSync(mapFrom)) {
    const mapTo = path.join(MAPS, relPath + '.map');
    fs.mkdirSync(path.dirname(mapTo), { recursive: true });
    fs.renameSync(mapFrom, mapTo);
  }
  const after = fs.readFileSync(out);
  return { file: relPath, kind: 'css', before: before.length, after: after.length,
    gzBefore: gz(before), gzAfter: gz(after), sha: sha(after) };
}

/* ---------- التشغيل ---------- */
fs.rmSync(DIST, { recursive: true, force: true });
fs.rmSync(MAPS, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
fs.mkdirSync(MAPS, { recursive: true });
copyTree(ROOT);

const jsFiles = runtimeJs();
const rows = [];
for (const f of jsFiles) rows.push(await minifyJs(f));
rows.push(await minifyCss('css/app.css'));

const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
const manifest = {
  builtAt: new Date().toISOString(),
  source: { root: ROOT },
  minified: rows,
  skipped: [...NEVER_MINIFY].filter((f) => fs.existsSync(path.join(ROOT, f))).map((f) => ({ file: f, why: 'ممنوع يتلمس' })),
  totals: { before: sum('before'), after: sum('after'), gzBefore: sum('gzBefore'), gzAfter: sum('gzAfter') },
};
fs.writeFileSync(path.join(MAPS, 'build.json'), JSON.stringify(manifest, null, 1));

const pad = (s, n) => String(s).padEnd(n);
console.log(pad('file', 18) + pad('raw قبل', 11) + pad('raw بعد', 11) + pad('نقص%', 7) + pad('gzip قبل', 11) + pad('gzip بعد', 11) + 'نقص%');
for (const r of rows) {
  const p = (a, b) => (100 * (1 - b / a)).toFixed(1);
  console.log(pad(r.file, 18) + pad(r.before, 11) + pad(r.after, 11) + pad(p(r.before, r.after), 7) +
    pad(r.gzBefore, 11) + pad(r.gzAfter, 11) + p(r.gzBefore, r.gzAfter));
}
{
  const t = manifest.totals;
  const p = (a, b) => (100 * (1 - b / a)).toFixed(1);
  console.log(pad('المجموع', 18) + pad(t.before, 11) + pad(t.after, 11) + pad(p(t.before, t.after), 7) +
    pad(t.gzBefore, 11) + pad(t.gzAfter, 11) + p(t.gzBefore, t.gzAfter));
}
if (manifest.skipped.length) console.log('متخطّى: ' + manifest.skipped.map((s) => s.file).join(', '));
const dup = rows.filter((r) => r.after > r.before);
if (dup.length) {
  console.error('فشل: ملف كبر بعد التصغير — ' + dup.map((d) => d.file).join(', '));
  process.exit(1);
}
