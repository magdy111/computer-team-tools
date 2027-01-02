#!/usr/bin/env node
/* ci/serve.mjs — سيرفر محلي لـ dist/ (أو للشجرة) بضغط gzip زي GitHub Pages.
 * الاستخدام: node ci/serve.mjs [--root dist] [--port 8340] [--maps]
 *   --maps: بيخدم sourcemaps/ كمان وبيضيف سطر sourceMappingURL على الطاير (للتصحيح بس). */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2',
  '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.zip': 'application/zip',
  '.apk': 'application/vnd.android.package-archive', '.map': 'application/json; charset=utf-8',
};
const GZIP = new Set(['.html', '.js', '.css', '.json', '.webmanifest', '.svg', '.txt', '.map']);

export function startServer({ root, port = 0, maps = false, gzip = true }) {
  const ROOT = path.resolve(root);
  const server = http.createServer((req, res) => {
    let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath.endsWith('/')) urlPath += 'index.html';
    let file = path.join(ROOT, urlPath);
    let injectMap = false;
    if (!fs.existsSync(file) && maps && urlPath.startsWith('/sourcemaps/')) {
      file = path.join(path.resolve(process.cwd(), 'sourcemaps'), urlPath.replace('/sourcemaps/', ''));
    }
    if (!fs.existsSync(file) && maps) {
      /* dist/js/app.js?map=1 → نفس الملف + سطر map */
      const m = path.join(path.resolve(process.cwd(), 'sourcemaps'), urlPath + '.map');
      if (fs.existsSync(m) && fs.existsSync(file)) injectMap = true;
    }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    let body = fs.readFileSync(file);
    const ext = path.extname(file).toLowerCase();
    const headers = {
      'content-type': MIME[ext] || 'application/octet-stream',
      'cache-control': 'no-store',
      'service-worker-allowed': '/',
    };
    if (injectMap) body = Buffer.concat([body, Buffer.from('\n//# sourceMappingURL=/sourcemaps' + urlPath + '.map\n')]);
    const ae = String(req.headers['accept-encoding'] || '');
    if (gzip && GZIP.has(ext) && /\bgzip\b/.test(ae) && body.length > 512) {
      body = zlib.gzipSync(body, { level: 9 });
      headers['content-encoding'] = 'gzip';
      headers.vary = 'accept-encoding';
    }
    headers['content-length'] = body.length;
    res.writeHead(200, headers);
    res.end(req.method === 'HEAD' ? undefined : body);
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const p = server.address().port;
      resolve({ server, port: p, url: `http://127.0.0.1:${p}`, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const s = await startServer({
    root: arg('--root', 'dist'),
    port: Number(arg('--port', 8340)),
    maps: argv.includes('--maps'),
  });
  console.log(`serving ${path.resolve(arg('--root', 'dist'))} on ${s.url}`);
}
