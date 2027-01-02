/* qa/clip.mjs — بند ٥٢: مفيش نص مقطوع رأسيًا. كل عنصر نص ظاهر: scrollHeight ≤ clientHeight. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = process.argv[2] || '.';
const WIDTHS = [320, 375, 441];
const harness = (w) => `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root,'index.html')}" style="width:${w}px;height:${w===320?640:w===375?667:785}px;border:0"></iframe><pre id="m">p</pre>
<script>
const f=document.getElementById('f'); const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
f.onload=async()=>{ const out=[]; try{ await wait(2800); const d=f.contentDocument,w=f.contentWindow;
  const scan=()=>{ const bad=[];
    d.querySelectorAll('*').forEach((e)=>{ if(e.children.length) return; const t=String(e.textContent||'').trim(); if(!t) return;
      const r=e.getBoundingClientRect(); if(r.width<2||r.height<2) return; const cs=w.getComputedStyle(e);
      if(cs.display==='none'||cs.visibility==='hidden') return;
      if(e.scrollHeight > e.clientHeight + 1) bad.push({el:((e.id||String(e.className).split(' ')[0]||e.tagName) + '<' + (e.parentElement?(e.parentElement.id||String(e.parentElement.className).split(' ')[0]):'')).slice(0,34), sh:e.scrollHeight, ch:e.clientHeight, fs:cs.fontSize, lh:cs.lineHeight});
    }); return bad; };
  out.push(...scan());
  const ss=d.querySelector('#screen-send'); if(ss){ss.hidden=false; await wait(200); out.push(...scan()); ss.hidden=true;}
  const ns=d.querySelector('#settings'); if(ns){ns.hidden=false; await wait(200); out.push(...scan()); ns.hidden=true;}
 }catch(e){ out.push({err:String(e&&e.message||e)}); }
 document.getElementById('m').textContent=JSON.stringify(out.slice(0,40)); };
</script></body></html>`;
let bad = 0;
for (const w of WIDTHS) {
  fs.writeFileSync(`/tmp/clip-${w}.html`, harness(w));
  const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=15000','--user-data-dir=/tmp/clp-'+Math.random().toString(36).slice(2),`--window-size=${w+40},900`,'--dump-dom',`file:///tmp/clip-${w}.html`], { encoding:'utf8', maxBuffer: 32*1024*1024 });
  const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
  if (!m) { console.log(`✗ ${w}: no measurement`); bad++; continue; }
  let rows=[]; try { rows=JSON.parse(m[1].replace(/&quot;/g,'"').replace(/&amp;/g,'&')); } catch(e){ console.log(`✗ ${w}: parse`); bad++; continue; }
  if (rows.length) { bad += rows.length; console.log(`✗ ${w}: ${rows.length} clipped — ` + rows.slice(0,5).map(r=>`${r.el} ${r.sh}/${r.ch} (${r.fs}/${r.lh})`).join(' | ')); }
}
console.log(bad ? `clip: ${bad} clipped text element(s)` : 'clip: no vertically clipped text at 320/375/441');
process.exit(bad ? 1 : 0);
