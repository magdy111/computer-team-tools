/* qa/release-audit.mjs — بنود ٤٢ · ٤٣ · ٤٤ · ٤٥: النشر والتسريب.
   ستاتيك على الشجرة (مش محتاج نت): قائمة ملفات النشر · الزيب · نسخة downloads/web · تطابق APP_VERSION. */
import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
const root = process.argv[2] || '.';
const P = (p) => path.join(root, p);
const out = [];
const push = (id, ok, detail) => out.push({ id, ok, detail });

/* ٤٢ — النشر بيرفع الشجرة كلها؟
   v10.1237: النشر رجع `path: .` بقرار مجدي (٦ يناير). يعني الفلتر مش موجود، فالشرط
   بقى: الشجرة نفسها مفيهاش ملفات احتياطي تتسرّب. app.source.js مسموح بقراره
   (الريبو عام أصلًا، وإخفاؤه مش بيخفي حاجة) — الاحتياطي (.orig/.bak) لأ. */
const leaksInTree = (() => {
  const bad = [];
  const walk = (d) => { for (const f of fs.readdirSync(d)) { if (f === '.git' || f === 'node_modules') continue; const fp = path.join(d, f); const st = fs.statSync(fp); if (st.isDirectory()) walk(fp); else if (/\.(orig|bak|bak-.*)$/.test(f)) bad.push(path.relative(root, fp)); } };
  try { walk(root); } catch (e) {}
  return bad;
})();
try {
  const wf = fs.readFileSync(P('.github/workflows/pages.yml'), 'utf8');
  const allTree = /path:\s*\.\s*$/m.test(wf);
  /* مسار النشر بقى dist/ (بناء بـesbuild) — فلتر المصادر بقى في سكربت البناء مش في الوركفلو */
  const distPath = /path:\s*dist\s*$/m.test(wf);
  const build = (() => { try { return fs.readFileSync(P('ci/build-dist.mjs'), 'utf8'); } catch (e) { return ''; } })();
  const filtersLeaks = (/app\.source\.js/.test(wf) && /-name '\*\.orig'|-name "\*\.orig"/.test(wf)) ||
    (distPath && /app\.source\.js/.test(build) && /\\\.orig/.test(build) && /\\\.bak/.test(build));
  const ok = allTree ? leaksInTree.length === 0 : filtersLeaks;
  push('42-publish-path', ok, allTree
    ? (leaksInTree.length ? 'path: . + backup files in tree: ' + leaksInTree.slice(0, 5).join(', ') : 'path: . (whole tree) — tree is clean of backups')
    : (filtersLeaks ? 'explicit list + leak filter' : 'explicit list but no leak filter'));
} catch (e) { push('42-publish-path', false, 'no .github/workflows/pages.yml'); }

/* ٤٢ — ملفات المصدر/الاحتياطي موجودة في الشجرة (لو موجودة ومش مستثناة = هتتنشر) */
try {
  const bad = leaksInTree;
  /* الملفات دي مسموح تبقى في الريبو — الشرط إن فلتر النشر بيشيلها كلها.
     الفحص بيتأكد إن كل نمط موجود في الشجرة مغطّى بالفلتر. */
  const wf2 = (() => { try { return fs.readFileSync(P('.github/workflows/pages.yml'), 'utf8'); } catch (e) { return ''; } })();
  const uncovered = bad.filter((f) => {
    if (/app\.source\.js$/.test(f)) return !/app\.source\.js/.test(wf2);
    if (/\.orig$/.test(f)) return !/\*\.orig/.test(wf2);
    if (/\.bak/.test(f)) return !/\*\.bak/.test(wf2);
    return true;
  });
  push('42-leak-files', uncovered.length === 0, uncovered.length ? 'not filtered: ' + uncovered.slice(0, 5).join(', ') : bad.length + ' file(s) in tree, all filtered at publish');
} catch (e) { push('42-leak-files', false, String(e.message)); }

/* ٤٣ — الزيب */
try {
  const z = fs.statSync(P('downloads/web/latest.zip'));
  push('43-zip-size', true, Math.round(z.size / 1024) + ' KB');
} catch (e) { push('43-zip-size', false, 'no downloads/web/latest.zip'); }

/* ٤٤ — downloads/web/app.js مقابل المانيفست */
try {
  const av = JSON.parse(fs.readFileSync(P('app-version.json'), 'utf8'));
  const sha = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
  const a = sha(fs.readFileSync(P('downloads/web/app.js')));
  const b = sha(fs.readFileSync(P('js/app.js')));
  push('44-web-app-version', a === b, a === b ? 'downloads/web/app.js == js/app.js (' + a.slice(0, 8) + ')' : 'stale: ' + a.slice(0, 8) + ' vs ' + b.slice(0, 8));
} catch (e) { push('44-web-app-version', false, String(e.message).slice(0, 80)); }

/* ٤٥ — APP_VERSION في الكود مقابل المانيفست */
try {
  const av = JSON.parse(fs.readFileSync(P('app-version.json'), 'utf8'));
  const src = fs.readFileSync(P('js/app.source.js'), 'utf8');
  const m = src.match(/APP_VERSION\s*=\s*["']([^"']+)/);
  push('45-app-version', !!m && m[1] === av.version, `app.source.js ${m ? m[1] : '?'} vs manifest ${av.version}`);
} catch (e) { push('45-app-version', false, String(e.message).slice(0, 80)); }

out.forEach((r) => console.log((r.ok ? '✓ ' : '✗ ') + r.id + ' — ' + r.detail));
const bad = out.filter((r) => !r.ok).length;
console.log(bad ? `release-audit: ${bad} open` : 'release-audit: all clean');
process.exit(bad ? 1 : 0);
