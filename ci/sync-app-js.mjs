#!/usr/bin/env node
/* ci/sync-app-js.mjs — يكتب js/app.js من js/app.source.js بنفس إعدادات النشر.
 *
 * js/app.source.js هو المصدر المقروء. js/app.js هو نفس الكود مصغّر بيتحمّل في الصفحة.
 * البيلد بيولّد نسخة dist من app.source.js مباشرة؛ السكربت ده بيخلّي نسخة الشجرة
 * (اللي المعاينة والاختبارات المحلية بتقراها) مطابقة للمصدر برضه، عشان ما يحصلش انحراف
 * بين اللي بنراجعه واللي بيشتغل.
 *
 * الاستخدام: node ci/sync-app-js.mjs [--check]     (--check بيتأكد بس ومش بيكتب)
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import esbuild from 'esbuild';

const ROOT = path.resolve(process.argv[2] && !process.argv[2].startsWith('--') ? process.argv[2] : '.');
const CHECK = process.argv.includes('--check');
const SRC = path.join(ROOT, 'js/app.source.js');
const OUT = path.join(ROOT, 'js/app.js');

export const OPTIONS = {
  bundle: false, minify: true, keepNames: true, charset: 'utf8',
  legalComments: 'none', target: 'esnext', logLevel: 'silent',
};

export async function buildAppJs(outfile) {
  await esbuild.build({ ...OPTIONS, entryPoints: [SRC], outfile });
  return fs.readFileSync(outfile);
}

if (process.argv[1] && process.argv[1].endsWith('sync-app-js.mjs')) {
  const tmp = path.join(ROOT, '.app.js.tmp');
  const buf = await buildAppJs(tmp);
  fs.unlinkSync(tmp);
  const before = fs.existsSync(OUT) ? fs.readFileSync(OUT) : Buffer.alloc(0);
  const same = before.length === buf.length && crypto.createHash('sha256').update(before).digest('hex') === crypto.createHash('sha256').update(buf).digest('hex');
  if (CHECK) {
    console.log(JSON.stringify({ inSync: same, current: before.length, expected: buf.length }));
    process.exit(same ? 0 : 1);
  }
  if (!same) fs.writeFileSync(OUT, buf);
  console.log(JSON.stringify({ wrote: !same, bytes: buf.length, before: before.length }));
}
