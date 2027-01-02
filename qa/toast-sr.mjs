/* qa/toast-sr.mjs — REG-09: التوست ممنوع يتراكب مع صفوف الحقول (خصوصًا #srField).
   يقيس تقاطع مستطيل التوست مع #srField وكل صف حقل وزرار الحفظ على ٣٢٠/٣٧٥/٤٤١. */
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
const w=(ms)=>new Promise(r=>setTimeout(r,ms));
f.onload=async()=>{
  const out={w:${w}, rows:[]};
  try{
    await w(2800);
    const d=f.contentDocument, win=f.contentWindow;
    const show = win.__showToast;
    if (typeof show !== 'function') { out.err='no __showToast'; }
    else show('تم الحفظ على الجهاز');
    await w(500);
    const t=d.querySelector('#toast');
    const tr=t?t.getBoundingClientRect():null;
    const inter=(a,b)=> (a&&b)? Math.max(0, Math.min(a.right,b.right)-Math.max(a.left,b.left))*Math.max(0, Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top)) : 0;
    const sr=d.querySelector('#srField');
    out.hooks = {app: typeof win.__app, probe: typeof win.__uiProbe, toast: typeof win.__showToast, build: String(d.documentElement.getAttribute('data-build')||'')};
    out.toast = tr? {x:Math.round(tr.left), y:Math.round(tr.top), w:Math.round(tr.width), h:Math.round(tr.height), hidden: !!t.hidden} : null;
    out.srField = sr? (()=>{const r=sr.getBoundingClientRect(); return {y:Math.round(r.top), h:Math.round(r.height)};})() : null;
    out.overlapSr = Math.round(inter(tr, sr?sr.getBoundingClientRect():null));
    let worst=0, worstEl='';
    /* قاعدة مجدي (١:٥٧): التوست بيطلع من مكان شريط الأكشن نفسه — فالتقاطع المسموح
       الوحيد هو الشريط (#reviewActions). أي حقل أو أي عنصر تاني = فشل. */
    /* قاعدة مجدي (١:٥٧): التوست بيطلع من مكان شريط الأكشن — فالشرط: التوست **جوّه
       صندوق الشريط بالكامل**. ساعتها أي حقل تحت التوست هو حقل مغطى بالشريط أصلاً،
       ومفيش حقل بيتغطى بسبب التوست. لو خرج بكسل واحد بره الشريط = فشل. */
    const rowEl = d.querySelector('#reviewActions');
    const rr = rowEl ? rowEl.getBoundingClientRect() : null;
    out.insideRow = !!(tr && rr && tr.top >= rr.top - 0.5 && tr.bottom <= rr.bottom + 0.5);
    d.querySelectorAll('#fieldsCard .field').forEach((el)=>{
      const a=inter(tr, el.getBoundingClientRect());
      if (!out.insideRow && a>worst) { worst=a; worstEl=(el.id||el.className||'').toString().slice(0,30); }
    });
    /* REG-09 (ج): التوست من فوق — مين اللي بيتغطى فعلًا؟ */
    let hit='', hitA=0;
    d.querySelectorAll('button,[role="button"],a,.field,#reviewActions,#fieldsCard').forEach((el)=>{
      const a=inter(tr, el.getBoundingClientRect());
      if (a>hitA) { hitA=a; hit=(el.id||el.className||el.tagName||'').toString().slice(0,34); }
    });
    out.covered = hit; out.coveredArea = Math.round(hitA);
    out.worst = Math.round(worst); out.worstEl = worstEl;
  }catch(e){ out.err=String(e&&e.message||e); }
  document.getElementById('m').textContent=JSON.stringify(out);
};
</script></body></html>`;

let bad = 0;
for (const w of WIDTHS) {
  fs.writeFileSync(`/tmp/ts-${w}.html`, harness(w));
  const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=16000','--user-data-dir=/tmp/ts-prof-' + Math.random().toString(36).slice(2),`--window-size=${w + 60},900`,'--dump-dom','file://' + `/tmp/ts-${w}.html`], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
  if (!m) { console.log(`✗ ${w}: no measurement`); bad++; continue; }
  const r = JSON.parse(m[1].replace(/&quot;/g,'"').replace(/&amp;/g,'&'));
  console.log(`${w}: hooks=${JSON.stringify(r.hooks)} toast=${JSON.stringify(r.toast)} sr=${JSON.stringify(r.srField)} overlapSr=${r.overlapSr} insideRow=${r.insideRow} covered=${r.covered}:${r.coveredArea} worst=${r.worst}@${r.worstEl}${r.err ? ' ERR ' + r.err : ''}`);
  if (r.err || r.overlapSr > 0 || r.worst > 0 || !r.insideRow) bad++;
}
console.log(bad ? `toast-sr: ${bad} width(s) with overlap` : 'toast-sr: no toast overlap with field rows at 320/375/441');
process.exit(bad ? 1 : 0);
