/* qa/swallow.mjs — بند مسارات البيانات: الـcatch الفاضي على مسار حفظ/رفع/شبكة
   ممنوع يبلع السبب. (أ) ستاتيكي: صفر catch فاضي في مسار الحفظ ومواضع json في الشبكة.
   (ب) ديناميكي: __sw بيسجّل التاج والرسالة في window.__swallow. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || '.';
let bad = 0;
const src = fs.readFileSync(path.join(root, 'js/app.source.js'), 'utf8');
const lines = src.split('\n');

/* (أ) مسار الحفظ */
function range(startLine) {
  const s = lines.slice(startLine - 1).join('\n');
  const b = s.indexOf('{');
  let d = 0, j = b;
  for (; j < s.length; j++) { if (s[j] === '{') d++; else if (s[j] === '}') { d--; if (!d) break; } }
  return [startLine, startLine + s.slice(0, j).split('\n').length - 1];
}
const startIdx = lines.findIndex((l) => /function __saveDeviceInnerBody\s*\(/.test(l)) + 1;
if (!startIdx) { console.log('swallow: __saveDeviceInnerBody مش موجود'); bad++; }
else {
  const [a, b] = range(startIdx);
  const seg = lines.slice(a - 1, b).join('\n');
  /* استثناء واحد مسموح: catch بيلفّ نداء dlog لوحده — تسجيل فشل التسجيل مش مسار بيانات. */
  const segLines = seg.split('\n');
  const empties = [...seg.matchAll(/catch\s*(\([^)]*\))?\s*\{([^{}]*)\}/g)]
    .filter((m) => !m[2].trim())
    .filter((m) => {
      const ls = m.index;
      const lineNo = seg.slice(0, ls).split('\n').length - 1;
      const ctx = (segLines[lineNo] || '') + (segLines[lineNo - 1] || '');
      return !/try\s*\{\s*dlog\(/.test(ctx);
    });
  if (empties.length) { console.log(`swallow: ${empties.length} catch فاضي جوه __saveDeviceInnerBody (سطور ${a}-${b})`); bad++; }
  else console.log(`swallow: __saveDeviceInnerBody (${a}-${b}) — صفر catch فاضي ✓`);
}

/* (ب) ديناميكي */
const harness = `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root, 'index.html')}" style="width:375px;height:667px;border:0"></iframe>
<pre id="m">pending</pre>
<script>
const f=document.getElementById('f'); const w=(ms)=>new Promise(r=>setTimeout(r,ms));
f.onload=async()=>{ const out={};
 try{
  await w(2800);
  const win=f.contentWindow;
  out.build=String(f.contentDocument.documentElement.getAttribute('data-build')||'');
  if(!win.__app||typeof win.__app.sw!=='function'){ out.err='no __app.sw'; }
  else { win.__app.sw('gate_test', new Error('boom-42')); await w(50);
    out.rec = (win.__swallow||[]).slice(-1)[0]||null; out.count=(win.__swallow||[]).length; }
 }catch(e){ out.err=String(e&&e.message||e); }
 document.getElementById('m').textContent=JSON.stringify(out); };
</script></body></html>`;
fs.writeFileSync('/tmp/swallow.html', harness);
const raw = execFileSync('google-chrome', ['--headless=new', '--disable-gpu', '--no-sandbox',
  '--allow-file-access-from-files', '--virtual-time-budget=9000', '--user-data-dir=/tmp/ch-sw',
  '--window-size=500,800', '--dump-dom', 'file:///tmp/swallow.html'], { encoding: 'utf8', maxBuffer: 1 << 26 });
const m = /<pre id="m">([\s\S]*?)<\/pre>/.exec(raw);
let out = {};
try { out = JSON.parse(m ? m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&') : '{}'); } catch (e) { out = { err: 'parse' }; }
if (!out.rec || out.rec.t !== 'gate_test' || !/boom-42/.test(out.rec.m || '')) {
  console.log('swallow: السجل مش بيتكتب — ' + JSON.stringify(out)); bad++;
} else {
  console.log(`swallow: السجل بيكتب ✓ tag=${out.rec.t} msg=${out.rec.m} build=${out.build}`);
}
process.exit(bad ? 1 : 0);
