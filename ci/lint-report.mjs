#!/usr/bin/env node
/* ci/lint-report.mjs — خط أساس Biome.
 * بيشغّل biome lint على الشجرة (مش التنسيق) ويجمّع الأخطاء حسب القاعدة والفئة،
 * وبيفصل «أخطاء حقيقية» (correctness/suspicious/security) عن «أسلوب» (style/complexity/nursery).
 *
 * الاستخدام: node ci/lint-report.mjs [--json out.json] [--top 10]
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const OUT = arg('--json', '');
const TOP = Number(arg('--top', 10));

let raw = '';
try {
  raw = execFileSync(path.join('node_modules/.bin/biome'), ['lint', '--reporter=json', '--max-diagnostics=20000'], { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
} catch (e) {
  raw = e.stdout || '';
}
const data = JSON.parse(raw);
const diags = data.diagnostics || [];
const summary = data.summary || {};

const cat = (d) => {
  const c = String(d.category || d.rule || '');
  const m = c.match(/^lint\/([a-z]+)/);
  return m ? m[1] : c || 'unknown';
};
const ruleName = (d) => {
  const c = String(d.category || '');
  const m = c.match(/^lint\/[a-z]+\/(.+)$/);
  return m ? m[1] : c;
};
const REAL = new Set(['correctness', 'suspicious', 'security']);

const byCat = {};
const byRule = {};
const realList = [];
for (const d of diags) {
  const c = cat(d);
  byCat[c] = (byCat[c] || 0) + 1;
  const r = ruleName(d);
  byRule[r] = byRule[r] || { n: 0, cat: c, example: null };
  byRule[r].n += 1;
  const loc = d.location && d.location.path ? d.location.path.canonical || d.location.path : '';
  const line = d.location && d.location.start ? d.location.start.line : '';
  if (!byRule[r].example) byRule[r].example = `${loc}:${line}`;
  if (REAL.has(c)) realList.push({ rule: r, cat: c, file: loc, line, msg: String(d.description || d.message || '').slice(0, 160) });
}

const rules = Object.entries(byRule).sort((a, b) => b[1].n - a[1].n).map(([r, v]) => ({ rule: r, category: v.cat, count: v.n, example: v.example, real: REAL.has(v.cat) }));
const report = {
  when: new Date().toISOString(),
  files: summary.changed ?? null,
  total: diags.length,
  byCategory: byCat,
  realTotal: realList.length,
  styleTotal: diags.length - realList.length,
  rules,
  realTop: realList.slice(0, 60),
};
if (OUT) fs.writeFileSync(OUT, JSON.stringify(report, null, 1));

console.log('إجمالي التشخيصات: ' + diags.length + '  (حقيقي: ' + realList.length + ' · أسلوب: ' + report.styleTotal + ')');
console.log('حسب الفئة: ' + Object.entries(byCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => k + '=' + v).join(' · '));
console.log('\nأعلى القواعد:');
for (const r of rules.slice(0, 20)) console.log(`  ${String(r.count).padStart(5)}  ${r.real ? 'REAL ' : '     '}${r.category}/${r.rule}  (${r.example})`);
console.log('\nأول ' + TOP + ' خطر حقيقي:');
for (const d of realList.slice(0, TOP)) console.log(`  ${d.cat}/${d.rule}  ${d.file}:${d.line}  ${d.msg}`);
