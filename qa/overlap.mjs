/* qa/overlap.mjs — قاعدة مجدي: مفيش عنصرين ظاهرين بيتقاطعوا إلا لو واحد منهم أبو التاني في الـDOM.
   يفحص كل العناصر الظاهرة اللي ليها id أو class على ٣٢٠/٣٧٥/٤٤١، في شاشة المسح
   وفي شيت المراجعة. أي تقاطع > 2px² بين عنصرين مش أب وابن = فشل. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || '.';
const WIDTHS = [320, 375, 441];
const harness = (w) => `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root, 'index.html')}" style="width:${w}px;height:${w === 320 ? 640 : w === 375 ? 667 : 785}px;border:0"></iframe>
<pre id="m">pending</pre>
<script>
const f=document.getElementById('f'); const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
function scan(d, w){
  const out=[];
  const els=[...d.querySelectorAll('[id],[class]')].filter((e)=>{
    const r=e.getBoundingClientRect(); if(r.width<4||r.height<4) return false;
    const cs=d.defaultView.getComputedStyle(e);
    if(cs.visibility==='hidden'||cs.display==='none'||Number(cs.opacity)===0) return false;
    if(r.bottom<0||r.top>(d.defaultView.innerHeight)) return false;
    return true;
  }).slice(0,320);
  for(let i=0;i<els.length;i++){
    for(let j=i+1;j<els.length;j++){
      const a=els[i], b=els[j];
      if(a.contains(b)||b.contains(a)) continue;
      const ra=a.getBoundingClientRect(), rb=b.getBoundingClientRect();
      const w2=Math.min(ra.right,rb.right)-Math.max(ra.left,rb.left);
      const h2=Math.min(ra.bottom,rb.bottom)-Math.max(ra.top,rb.top);
      if(w2<=0||h2<=0) continue;
      const area=Math.round(w2*h2);
      if(area<=2) continue;
      out.push({area, a:(a.id||String(a.className).split(' ')[0]).slice(0,26), b:(b.id||String(b.className).split(' ')[0]).slice(0,26)});
    }
  }
  out.sort((x,y)=>y.area-x.area);
  return out.slice(0,12);
}
f.onload=async()=>{
  const res={};
  try{
    await wait(2800);
    const d=f.contentDocument, win=f.contentWindow;
    res.scan = scan(d, ${w});
    const type=(sel,val)=>{const el=d.querySelector(sel);if(!el)return;const set=Object.getOwnPropertyDescriptor(win.HTMLInputElement.prototype,'value').set;set.call(el,val);el.dispatchEvent(new win.Event('input',{bubbles:true}));};
    type('#fName','Galaxy A57 5G'); type('#fCode','SM-A576B/DS'); type('#fImei1','356938035643809');
    await wait(400);
    const b=d.querySelector('#btnSave'); if(b) b.click();
    await wait(1400);
    res.review = scan(d, ${w});
  }catch(e){ res.err=String(e&&e.message||e); }
  document.getElementById('m').textContent=JSON.stringify(res);
};
</script></body></html>`;

let bad = 0;
for (const w of WIDTHS) {
  fs.writeFileSync(`/tmp/ov-${w}.html`, harness(w));
  const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=16000','--user-data-dir=/tmp/ovp-' + Math.random().toString(36).slice(2),`--window-size=${w + 40},900`,'--dump-dom',`file:///tmp/ov-${w}.html`], { encoding: 'utf8', maxBuffer: 32*1024*1024 });
  const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
  if (!m) { console.log(`✗ ${w}: no measurement`); bad++; continue; }
  let r = {}; try { r = JSON.parse(m[1].replace(/&quot;/g,'"').replace(/&amp;/g,'&')); } catch (e) { console.log(`✗ ${w}: parse`); bad++; continue; }
  ['scan','review'].forEach((k) => {
    const list = r[k] || [];
    if (list.length) { bad += list.length; console.log(`✗ ${w} ${k}: ` + list.slice(0,4).map((x)=>`${x.a}×${x.b}=${x.area}`).join(' | ')); }
  });
}
console.log(bad ? `overlap: ${bad} overlapping pair(s)` : 'overlap: no overlapping visible elements at 320/375/441 (scan + review)');
process.exit(bad ? 1 : 0);
