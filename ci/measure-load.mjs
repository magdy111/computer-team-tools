#!/usr/bin/env node
/* ci/measure-load.mjs — قياس زمن الفتح والحجم على ٣٧٥: الشجرة مقابل dist/.
 * بيقيس FCP، وجاهزية التطبيق (main[data-device="ready"])، وحدث load، وحجم اللي اتنزّل.
 * مرتين: شبكة محلية، و3G بطيء (1.6Mbps / 150ms) + معالج أبطأ ٤ مرات. مفيش كاش.
 *
 * الاستخدام: node ci/measure-load.mjs [--runs 3] [--json out.json]
 */
import fs from 'node:fs';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startServer } from './serve.mjs';

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const RUNS = Number(arg('--runs', 3));
const OUT = arg('--json', '');
const CHROME = process.env.CHROME || '/usr/bin/google-chrome';

const READY = () => {
  window.__readyAt = null;
  const tick = () => {
    if (window.__readyAt == null && document.querySelector('main[data-device="ready"]')) {
      window.__readyAt = performance.now();
      return true;
    }
    return false;
  };
  new MutationObserver(() => tick()).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  document.addEventListener('DOMContentLoaded', tick);
};

async function one(browser, url, throttle) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  await page.setViewport({ width: 375, height: 667, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  await page.setBypassServiceWorker(true);
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  if (throttle) {
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8, connectionType: 'cellular3g' });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  }
  await page.evaluateOnNewDocument(READY);
  const t0 = Date.now();
  await page.goto(url + '/index.html', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => {});
  let m = null;
  /* الصفحة بتعمل reload بنفسها أول تفعيل للـSW — فبنعيد المحاولة بدل ما نستنى إطار ميت */
  while (!m && Date.now() - t0 < 25000) {
    try {
      m = await page.evaluate(() => {
        const nav = performance.getEntriesByType('navigation')[0] || {};
        if (document.readyState !== 'complete' || window.__readyAt == null) return null;
        const paints = Object.fromEntries(performance.getEntriesByType('paint').map((e) => [e.name, e.startTime]));
        const res = performance.getEntriesByType('resource');
        return {
          fcp: paints['first-contentful-paint'] ?? null,
          dcl: nav.domContentLoadedEventEnd ?? null,
          load: nav.loadEventEnd || null,
          ready: window.__readyAt,
          bytes: res.reduce((a, r) => a + (r.transferSize || 0), 0) + (nav.transferSize || 0),
          requests: res.length + 1,
        };
      });
    } catch { m = null; }
    if (!m) await new Promise((r) => setTimeout(r, 200));
  }
  await ctx.close().catch(() => {});
  return m || { fcp: null, load: null, ready: null, bytes: 0, requests: 0 };
}

const med = (a) => { const s = [...a].filter((x) => x != null).sort((x, y) => x - y); if (!s.length) return null; const m = Math.floor(s.length / 2); return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2); };

const out = {};
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu'] });
for (const v of [{ n: 'source', r: ROOT }, { n: 'dist', r: path.join(ROOT, 'dist') }]) {
  const srv = await startServer({ root: v.r, port: 0, gzip: true });
  const local = [];
  for (let i = 0; i < RUNS; i++) local.push(await one(browser, srv.url, false));
  const slow = [];
  for (let i = 0; i < Math.min(2, RUNS); i++) slow.push(await one(browser, srv.url, true));
  const pick = (rows, k) => med(rows.map((r) => r[k]));
  out[v.n] = {
    local: { fcp: pick(local, 'fcp'), ready: pick(local, 'ready'), load: pick(local, 'load'), bytes: pick(local, 'bytes'), requests: pick(local, 'requests'), runs: local.length },
    slow3g: { fcp: pick(slow, 'fcp'), ready: pick(slow, 'ready'), load: pick(slow, 'load'), bytes: pick(slow, 'bytes'), requests: pick(slow, 'requests'), runs: slow.length },
  };
  await srv.close();
}
await browser.close().catch(() => {});
const p = (a, b) => (a && b ? (100 * (1 - b / a)).toFixed(1) + '%' : '—');
out.delta = {
  localReady: p(out.source.local.ready, out.dist.local.ready),
  slowReady: p(out.source.slow3g.ready, out.dist.slow3g.ready),
  slowLoad: p(out.source.slow3g.load, out.dist.slow3g.load),
  bytes: p(out.source.slow3g.bytes, out.dist.slow3g.bytes),
};
if (OUT) fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
