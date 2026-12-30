#!/usr/bin/env node
/*
verify_bundle.mjs — بوابة تشغيل للحزمة قبل أي نشر.

الاستخدام: node verify_bundle.mjs <مجلد الحزمة المفكوك> <النسخة المتوقعة v10.xxx>

بتفتح الموقع من المجلد ده على سيرفر محلي، وتشغّل التطبيق فعليًا في كروم هيدلس، وتقفل النشرة
لو: التطبيق ما وصلش لحالة app-ready، أو رقم النسخة الظاهر مش مطابق، أو أي ملف من الحزمة رجع
404، أو فيه خطأ JS في الكونسول. البوابة اللي عايشة في ساندبوكس مش موجودة — دي نسخة الريبو.

متغيرات اختيارية:
  CHROME=/usr/bin/google-chrome   مسار كروم (لو مش متحدد بيدوّر لوحده)
  PUPPETEER_DIR=/path/node_modules  مكان puppeteer لو مش متثبت جنب السكربت
*/
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const DIR = process.argv[2];
const WANT = (process.argv[3] || '').trim();
if (!DIR || !WANT) {
  console.error('usage: node verify_bundle.mjs <bundleDir> <version>');
  process.exit(2);
}
const ROOT = path.resolve(DIR);
if (!fs.existsSync(path.join(ROOT, 'index.html')) || !fs.existsSync(path.join(ROOT, 'app-version.json'))) {
  console.error('ABORT: الحزمة ناقصة index.html أو app-version.json في', ROOT);
  process.exit(2);
}

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.png': 'image/png',
  '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.txt': 'text/plain; charset=utf-8',
};

function serve() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let p = decodeURIComponent((req.url || '/').split('?')[0]);
      if (p === '/' || p.endsWith('/')) p += 'index.html';
      const full = path.join(ROOT, p);
      if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'content-type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
      fs.createReadStream(full).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

async function loadPuppeteer() {
  const tries = [];
  for (const name of ['puppeteer', 'puppeteer-core']) {
    try { return (await import(name)).default; } catch (e) { tries.push(name); }
  }
  const dirs = [process.env.PUPPETEER_DIR, path.join(ROOT, 'node_modules'),
    path.join(process.cwd(), 'node_modules'), '/tmp/pw/node_modules',
    '/workspace/fathalla-team-tools/node_modules'].filter(Boolean);
  for (const d of dirs) {
    for (const rel of ['puppeteer-core/lib/esm/puppeteer/puppeteer-core.js',
                       'puppeteer/lib/esm/puppeteer/puppeteer.js']) {
      const f = path.join(d, rel);
      if (fs.existsSync(f)) {
        try { return (await import('file://' + f)).default; } catch (e) { tries.push(f); }
      }
    }
  }
  throw new Error('puppeteer مش موجود. عرّف PUPPETEER_DIR. جرّبت: ' + tries.join(', '));
}

function findChrome() {
  const cands = [process.env.CHROME, '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium', '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
  return cands.find((c) => c && fs.existsSync(c)) || '';
}

const srv = await serve();
const port = srv.address().port;
const base = `http://127.0.0.1:${port}/`;
let browser;
const problems = [];
try {
  const puppeteer = await loadPuppeteer();
  const chrome = findChrome();
  browser = await puppeteer.launch({
    ...(chrome ? { executablePath: chrome } : {}),
    headless: 'new',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 390, height: 844, isMobile: true });
  page.on('console', (m) => {
    if (m.type() === 'error') {
      const t = m.text() || '';
      if (!/sw\.js|ServiceWorker|favicon/i.test(t)) problems.push('console: ' + t.slice(0, 160));
    }
  });
  page.on('response', (r) => {
    const u = r.url();
    if (u.startsWith(base) && r.status() >= 400 && !/sw\.js/.test(u)) {
      problems.push('http ' + r.status() + ' ' + u.replace(base, ''));
    }
  });
  await page.goto(base + 'index.html?verify=' + Date.now(), { waitUntil: 'domcontentloaded', timeout: 45000 });
  try {
    await page.waitForFunction(() => document.documentElement.classList.contains('app-ready'), { timeout: 30000 });
  } catch (e) {
    problems.push('التطبيق ما وصلش لحالة app-ready في ٣٠ ثانية');
  }
  const got = await page.evaluate(async () => {
    let manifest = null;
    try { manifest = await fetch('app-version.json?verify=' + Date.now(), { cache: 'no-store' }).then((r) => r.json()); } catch (e) {}
    return {
      version: (window.__app && window.__app.version) || '',
      build: (window.__app && window.__app.build) || '',
      dataBuild: document.documentElement.getAttribute('data-build') || '',
      manifestVersion: manifest && manifest.version,
      manifestBuild: manifest && manifest.build,
      shown: (document.querySelector('#dnavVer') || {}).textContent || '',
    };
  });
  const norm = (v) => String(v || '').trim().replace(/^v/i, '');
  if (norm(got.version) !== norm(WANT)) problems.push(`نسخة الواجهة ${got.version} ≠ ${WANT}`);
  if (norm(got.manifestVersion) !== norm(WANT)) problems.push(`نسخة المانيفست ${got.manifestVersion} ≠ ${WANT}`);
  if (!got.build) problems.push('window.__app.build فاضي');
  if (got.manifestBuild && got.build && got.build !== got.manifestBuild) {
    problems.push(`هاش الصفحة ${got.build} ≠ هاش المانيفست ${got.manifestBuild}`);
  }
  if (got.dataBuild && got.manifestBuild && got.dataBuild !== got.manifestBuild) {
    problems.push(`data-build ${got.dataBuild} ≠ هاش المانيفست ${got.manifestBuild}`);
  }
  console.log(JSON.stringify({ version: got.version, build: got.build, dataBuild: got.dataBuild,
    manifestVersion: got.manifestVersion, shown: got.shown.trim() }, null, 1));
} catch (e) {
  problems.push('خطأ تشغيل: ' + String(e && e.message || e).slice(0, 200));
} finally {
  if (browser) { try { await browser.close(); } catch (e) {} }
  srv.close();
}
if (problems.length) {
  console.error('ABORT: الحزمة مش سليمة:\n - ' + problems.slice(0, 8).join('\n - '));
  process.exit(1);
}
console.log('bundle ok:', WANT);
