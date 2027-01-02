#!/usr/bin/env node
/* ci/test-browser.mjs — فحص المتصفح وتكافؤ الشجرة مع dist.
 *
 * بيشتغل على نسخة واحدة في المرة (source أو dist) عشان كروم ما يقعش مع التحميلات المتكررة:
 *   node ci/test-browser.mjs --variant source --out /tmp/v-source.json
 *   node ci/test-browser.mjs --variant dist   --out /tmp/v-dist.json
 *   node ci/test-browser.mjs --compare /tmp/v-source.json /tmp/v-dist.json
 *
 * كل نسخة: بتفتح على ٣٧٥، تستنى التطبيق يستقر، تتأكد إن مفيش أخطاء، تجرّب التبويبات والإعدادات،
 * وتاخد قياس إحداثيات كل عناصر selectors.json + سكرين شوت.
 * المقارنة: الإحداثيات لازم تتطابق، والصورة تتقارن بكسل ببكسل.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import puppeteer from 'puppeteer-core';
import { startServer } from './serve.mjs';

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const selectors = Object.entries(JSON.parse(fs.readFileSync(path.join(ROOT, 'selectors.json'), 'utf8')).selectors || {})
  .map(([k, v]) => [k, v.selector]);

/* الصفحة بتعمل reload بنفسها أول تفعيل للـSW — أي إطار بيموت بنعيد المحاولة */
async function ev(page, fn, arg2) {
  for (let i = 0; i < 8; i++) {
    try { return await page.evaluate(fn, arg2); }
    catch (e) {
      if (/detached Frame|Execution context was destroyed|navigat|Target closed|Session closed/i.test(String(e && e.message || e))) { await sleep(500); continue; }
      throw e;
    }
  }
  return null;
}

async function settle(page, maxMs = 30000) {
  const t0 = Date.now();
  let stable = 0;
  while (Date.now() - t0 < maxMs) {
    const st = await ev(page, () => ({
      ready: !!document.querySelector('main[data-device="ready"]'),
      rs: document.readyState,
    }));
    if (st && st.ready && st.rs === 'complete') { stable += 1; if (stable >= 3) return true; }
    else stable = 0;
    await sleep(250);
  }
  return false;
}

/* ---------- وضع المقارنة ---------- */
if (argv.includes('--compare')) {
  const [a, b] = argv.slice(argv.indexOf('--compare') + 1, argv.indexOf('--compare') + 3).map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
  const out = { geometry: [], pixels: {}, verdict: 'PASS' };
  for (const size of Object.keys(a.geo)) {
    for (const k of Object.keys(a.geo[size])) {
      if (JSON.stringify(a.geo[size][k]) !== JSON.stringify(b.geo[size][k])) {
        out.geometry.push(`${size} ${k}: ${JSON.stringify(a.geo[size][k])} ≠ ${JSON.stringify(b.geo[size][k])}`);
      }
    }
  }
  let pngjs = null, pixelmatch = null;
  try { pngjs = await import('pngjs'); pixelmatch = (await import('pixelmatch')).default; } catch {}
  for (const size of Object.keys(a.shots)) {
    const fa = a.shots[size], fb = b.shots[size];
    const ha = crypto.createHash('sha256').update(fs.readFileSync(fa)).digest('hex');
    const hb = crypto.createHash('sha256').update(fs.readFileSync(fb)).digest('hex');
    if (ha === hb) { out.pixels[size] = { identical: true, hash: ha.slice(0, 16) }; continue; }
    if (pngjs && pixelmatch) {
      const ia = pngjs.PNG.sync.read(fs.readFileSync(fa));
      const ib = pngjs.PNG.sync.read(fs.readFileSync(fb));
      if (ia.width !== ib.width || ia.height !== ib.height) {
        out.pixels[size] = { identical: false, why: `مقاسات مختلفة ${ia.width}x${ia.height} ≠ ${ib.width}x${ib.height}` };
      } else {
        const diff = new pngjs.PNG({ width: ia.width, height: ia.height });
        const n = pixelmatch(ia.data, ib.data, diff.data, ia.width, ia.height, { threshold: 0 });
        out.pixels[size] = { identical: n === 0, diffPixels: n, totalPixels: ia.width * ia.height, pct: +(100 * n / (ia.width * ia.height)).toFixed(3), hashA: ha.slice(0, 12), hashB: hb.slice(0, 12) };
        if (n) fs.writeFileSync(fa.replace(/\.png$/, '') + '-diff.png', pngjs.PNG.sync.write(diff));
      }
    } else {
      out.pixels[size] = { identical: false, hashA: ha.slice(0, 16), hashB: hb.slice(0, 16), note: 'pngjs مش متثبت' };
    }
  }
  /* الرسايل فيها مسار ورقم سطر مختلف بعد التصغير — بنقارن النص من غير الموقع */
  const key = (f) => String(f).replace(/\s+at .*/g, '').replace(/127\.0\.0\.1:\d+/g, 'HOST').trim();
  const sa = new Set((a.fails || []).map(key)), sb = new Set((b.fails || []).map(key));
  out.sharedFails = [...sa].filter((f) => sb.has(f));
  out.onlySource = [...sa].filter((f) => !sb.has(f));
  out.onlyDist = [...sb].filter((f) => !sa.has(f));
  if (out.onlySource.length || out.onlyDist.length) out.verdict = 'FAIL';
  if (out.geometry.length) out.verdict = 'FAIL';
  for (const p of Object.values(out.pixels)) if (!p.identical) out.verdict = 'FAIL';
  console.log(JSON.stringify(out, null, 1));
  process.exit(out.verdict === 'PASS' ? 0 : 1);
}

/* ---------- وضع النسخة الواحدة ---------- */
const variant = arg('--variant', '');
const OUT = arg('--out', '');
if (!['source', 'dist'].includes(variant)) { console.error('لازم --variant source|dist'); process.exit(2); }
const root = variant === 'source' ? ROOT : path.join(ROOT, 'dist');
const srv = await startServer({ root, port: 0, gzip: true });

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--disable-extensions'],
});
const page = await browser.newPage();
await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setBypassServiceWorker(true);
const cdp = await page.createCDPSession();
await cdp.send('Network.enable');
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });

const errors = { console: [], page: [], http: [] };
page.on('console', (m) => { if (m.type() === 'error') errors.console.push(m.text().slice(0, 200)); });
page.on('pageerror', (e) => errors.page.push(String((e && e.stack) || (e && e.message) || e).slice(0, 400)));
page.on('response', (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) errors.http.push(r.status() + ' ' + r.url().slice(-60)); });

const ok = [];
const fails = [];
await page.goto(srv.url + '/index.html', { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
const ready = await settle(page);
if (ready) ok.push('التطبيق قام (ready)'); else fails.push('التطبيق ما وصلش لحالة ready');

let missing = await ev(page, (list) => list.filter(([k, s]) => { try { return !document.querySelector(s); } catch { return true; } }).map(([k]) => k), selectors);
if (missing && missing.includes('device_ready')) { await sleep(1500); missing = await ev(page, (list) => list.filter(([k, s]) => { try { return !document.querySelector(s); } catch { return true; } }).map(([k]) => k), selectors); }
if (missing && missing.length) fails.push('selectors ناقصة: ' + missing.join(', ')); else ok.push(`selectors ${selectors.length}/${selectors.length}`);

const tabs = (await ev(page, () => [...document.querySelectorAll('.tabbar .tab')].map((t) => t.dataset.tab))) || [];
for (const t of tabs) {
  const r = await ev(page, (t) => {
    const el = document.querySelector('.tabbar .tab[data-tab="' + t + '"]');
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  }, t);
  if (!r) { fails.push('التبويب ' + t + ' مش موجود'); continue; }
  await page.touchscreen.tap(r.x, r.y).catch(() => {});
  await sleep(600);
  const shown = await ev(page, () => { const s = document.querySelector('section.screen:not([hidden])'); return s ? s.id : null; });
  if (!shown) fails.push('التبويب ' + t + ' ما فتحش شاشة');
}
if (tabs.length) ok.push(`تبويبات ${tabs.length} بتفتح`);

const settings = await ev(page, () => {
  const b = document.getElementById('btnSettings');
  if (!b) return null;
  const r = b.getBoundingClientRect();
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
});
if (settings) {
  await page.touchscreen.tap(settings.x, settings.y).catch(() => {});
  await sleep(800);
  const sheet = await ev(page, () => [...document.querySelectorAll('[id*="settings"],[class*="sheet"],[class*="sh"]')]
    .some((e) => { const c = getComputedStyle(e); const r = e.getBoundingClientRect(); return c.display !== 'none' && c.visibility !== 'hidden' && r.height > 80; }));
  if (sheet) ok.push('الإعدادات بتفتح'); else fails.push('الإعدادات ما فتحتش');
  await page.keyboard.press('Escape').catch(() => {});
  await sleep(400);
}

/* رجّع لشاشة المسح + وقّف الحركة + استنى الخطوط، وبعدين قيس وصوّر */
await ev(page, () => {
  const t = document.querySelector('.tabbar .tab[data-tab="scan"]');
  if (t) t.click();
  const s = document.createElement('style');
  s.textContent = '*{transition:none!important;animation:none!important;caret-color:transparent!important}';
  document.head.appendChild(s);
});
await sleep(900);
await ev(page, () => (document.fonts && document.fonts.ready ? document.fonts.ready.then(() => true) : true));
await sleep(300);

const geo = await ev(page, (list) => {
  const out = { __doc: { w: document.documentElement.scrollWidth, h: document.documentElement.scrollHeight } };
  for (const [k, s] of list) {
    const e = document.querySelector(s);
    if (!e) { out[k] = null; continue; }
    const r = e.getBoundingClientRect();
    out[k] = [Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)];
  }
  return out;
}, selectors);

const shotPath = `/tmp/shot-${variant}-375.png`;
let shot = false;
for (let i = 0; i < 5 && !shot; i++) {
  try { await page.screenshot({ path: shotPath }); shot = fs.existsSync(shotPath); } catch { await sleep(600); }
}
if (!shot) fails.push('السكرين شوت فشل');

for (const [kind, list] of Object.entries(errors)) if (list.length) fails.push(`أخطاء ${kind}: ` + list.slice(0, 3).join(' | '));
if (!errors.console.length && !errors.page.length && !errors.http.length) ok.push('مفيش أخطاء كونسول/صفحة/404');

const report = { variant, when: new Date().toISOString(), ok, fails, geo: { 375: geo }, shots: { 375: shotPath }, errors };
if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
await browser.close().catch(() => {});
await srv.close();
process.exit(fails.length ? 1 : 0);
