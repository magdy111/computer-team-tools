/* qa/chips-lang.mjs — أسماء الألوان في الشرائح لازم لاتيني (اسم الشركة من الكتالوج). */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = process.argv[2] || '.';
const h = `<!doctype html><html><body style="margin:0"><iframe id="f" src="${path.resolve(root,'index.html')}" style="width:375px;height:667px;border:0"></iframe><pre id="m">p</pre>
<script>const f=document.getElementById('f');f.onload=()=>setTimeout(()=>{const d=f.contentDocument;
const lbl=[...d.querySelectorAll('#colourChips button')].map(b=>b.textContent.trim());
document.getElementById('m').textContent=JSON.stringify(lbl);},2600);</script></body></html>`;
fs.writeFileSync('/tmp/chipslang.html', h);
const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=12000','--user-data-dir=/tmp/cl-' + Math.random().toString(36).slice(2),'--window-size=420,760','--dump-dom','file:///tmp/chipslang.html'], { encoding: 'utf8', maxBuffer: 8*1024*1024 });
const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
if (!m) { console.log('✗ chips-lang: no measurement'); process.exit(1); }
let lbl = [];
try { lbl = JSON.parse(m[1].replace(/&quot;/g,'"')); } catch (e) { console.log('✗ chips-lang: parse'); process.exit(1); }
const arabic = lbl.filter((x) => /[\u0600-\u06FF]/.test(x));
if (arabic.length) { console.log('✗ arabic colour labels: ' + arabic.join(' · ')); process.exit(1); }
console.log('chips-lang: all latin (' + lbl.length + ' chips)');
