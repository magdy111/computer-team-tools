/* qa/nowrap.mjs — قاعدة مجدي (٢ يناير ١٠:١٥): مفيش أي عنصر بيتعدى حدود الشاشة.
   يقيس documentElement.scrollWidth و body.scrollWidth وكل عنصر right > innerWidth
   على ٣٦٠ · ٣٧٥ · ٤١٢ · ٤٤١. أي فشل = exit 1. */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
const ROOT = (process.argv[2] || '.').replace(/\/$/, '');
const widths = [360, 375, 412, 441];
const tpl = (W) => `<!doctype html><html><body style="margin:0">
<iframe id="f" src="file://${ROOT}/index.html" style="width:${W}px;height:800px;border:0"></iframe>
<pre id="out">pending</pre>
<script>
const f=document.getElementById('f');
f.onload=()=>{setTimeout(()=>{
  const d=f.contentDocument,w=f.contentWindow;
  const bad=[];
  d.querySelectorAll('body *').forEach(el=>{
    const r=el.getBoundingClientRect();
    if(r.width>0 && (r.right>w.innerWidth+0.5 || r.left<-0.5)) bad.push(el.tagName.toLowerCase()+(el.id?'#'+el.id:'')+':'+Math.round(r.right));
  });
  document.getElementById('out').textContent=JSON.stringify({iw:w.innerWidth,rootSW:d.documentElement.scrollWidth,bodySW:d.body.scrollWidth,bad:bad.slice(0,10)});
},1600)};
</script></body></html>`;
let fail = 0;
for (const W of widths) {
  const p = '/tmp/nowrap-' + W + '.html';
  fs.writeFileSync(p, tpl(W));
  let dom = '';
  try {
    dom = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files',
      '--virtual-time-budget=12000','--window-size=' + (W + 20) + ',900','--dump-dom','file://' + p],
      { encoding: 'utf8', timeout: 60000, stdio: ['ignore','pipe','ignore'] });
  } catch (e) { console.log(`W${W}: chrome failed`); fail++; continue; }
  const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
  let r = null;
  try { r = JSON.parse((m ? m[1] : '').replace(/&quot;/g, '"').replace(/&amp;/g, '&')); } catch (e) {}
  if (!r) { console.log(`W${W}: no measurement`); fail++; continue; }
  const ok = r.rootSW === r.iw && r.bodySW === r.iw && r.bad.length === 0;
  console.log(`W${W}: rootSW=${r.rootSW} bodySW=${r.bodySW} innerW=${r.iw} offenders=${r.bad.length}${r.bad.length ? ' ' + r.bad.join(' ') : ''} ${ok ? 'OK' : 'FAIL'}`);
  if (!ok) fail++;
}
process.exit(fail ? 1 : 0);
