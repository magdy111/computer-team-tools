/* qa/css-health.mjs — بندان: (١) أقواس CSS متوازنة · (٣) كل var(--x) معرّف. */
import fs from 'node:fs';
import path from 'node:path';
const root = process.argv[2] || '.';
const css = fs.readFileSync(path.join(root, 'css', 'app.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
let depth = 0, i = 0, inC = false, stray = 0, line = 1, strayLine = 0;
while (i < css.length) {
  if (!inC && css[i] === '\n') line++;
  if (!inC && css[i] === '/' && css[i + 1] === '*') { inC = true; i += 2; continue; }
  if (inC) { if (css[i] === '*' && css[i + 1] === '/') { inC = false; i += 2; continue; } if (css[i] === '\n') line++; i++; continue; }
  if (css[i] === '{') depth++;
  else if (css[i] === '}') { depth--; if (depth < 0) { stray++; if (!strayLine) strayLine = line; depth = 0; } }
  i++;
}
const defined = new Set([...css.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)].map((m) => m[1]).concat([...html.matchAll(/(--[A-Za-z0-9_-]+)\s*:/g)].map((m) => m[1])));
const used = new Set([...css.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)].map((m) => m[1]).concat([...html.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)].map((m) => m[1])));
const missing = [...used].filter((u) => !defined.has(u));
const ok = depth === 0 && stray === 0 && missing.length === 0;
console.log(ok ? 'css-health: braces balanced, all vars defined' : `css-health: depth ${depth}, stray ${stray}${strayLine ? ' at line ' + strayLine : ''}, missing ${missing.slice(0, 8).join(' ')}`);
process.exit(ok ? 0 : 1);
