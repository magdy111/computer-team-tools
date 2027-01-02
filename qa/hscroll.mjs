/* qa/hscroll.mjs — صفر سكرول أفقي على كل شاشة (قاعدة مجدي ١:٣٣م، شرط مش نتيجة).
   node qa/hscroll.mjs <root>  → يفحص 320/375/441 × (المسح، القص مفتوح) ويفشل لو أي عنصر فاض. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || '.';
const WIDTHS = [320, 375, 441];
const harness = (w) => `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root, 'index.html')}" style="width:${w}px;height:${w === 320 ? 640 : w === 375 ? 667 : 785}px;border:0"></iframe>
<pre id="m">pending</pre>
<script>
const f=document.getElementById('f');
f.onload=()=>setTimeout(()=>{
 const d=f.contentDocument;
 const g=(el)=>el?{sw:el.scrollWidth,cw:el.clientWidth,over:el.scrollWidth>el.clientWidth}:null;
 const out=[{tag:'scan',html:g(d.documentElement),body:g(d.body)}];
 const crop=d.querySelector('#crop'); if(crop){ crop.hidden=false; }
 setTimeout(()=>{
   out.push({tag:'crop',html:g(d.documentElement),body:g(d.body),crop:g(d.querySelector('#crop')),wrap:g(d.querySelector('#cropWrap'))});
   document.getElementById('m').textContent=JSON.stringify(out);
 },400);
},2200);
</script></body></html>`;

let bad = 0;
for (const w of WIDTHS) {
  const tmp = `/tmp/hs-${w}.html`;
  fs.writeFileSync(tmp, harness(w));
  const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=15000','--user-data-dir=/tmp/hs-prof-' + Math.random().toString(36).slice(2),`--window-size=${w + 60},900`,'--dump-dom','file://' + tmp], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
  if (!m) { console.log('✗ ' + w + ': no measurement'); bad++; continue; }
  let data = [];
  try { data = JSON.parse(m[1].replace(/&quot;/g, '"')); } catch (e) { console.log('✗ ' + w + ': parse'); bad++; continue; }
  data.forEach((st) => {
    Object.entries(st).forEach(([k, v]) => {
      if (v && v.over) { console.log('✗ ' + w + ' ' + st.tag + ' ' + k + ': scrollWidth ' + v.sw + ' > clientWidth ' + v.cw); bad++; }
    });
  });
}
console.log(bad ? 'hscroll: ' + bad + ' overflow' : 'hscroll: zero horizontal scroll at 320/375/441');
process.exit(bad ? 1 : 0);
