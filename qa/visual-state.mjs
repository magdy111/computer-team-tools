/* qa/visual-state.mjs — مصفوفة حالات + مقارنة مع البناء المعتمد (طلب مجدي ٢ يناير ١١:٥٥)
   node qa/visual-state.mjs save   → يحفظ المرجع في qa/baseline/state.json
   node qa/visual-state.mjs check  → يقارن ويفشل لو أي عنصر اتغيّر مكانه/حجمه */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || '.';
const mode = process.argv[3] || 'check';
const basePath = path.join(root, 'qa', 'baseline', 'state.json');
const WIDTHS = [320, 375, 390];
const STATES = ['empty', 'filled'];
const SEL = '#fieldsCard .field, #fieldsCard .field > input, #fieldsCard .cbtn, #fieldsCard .fchip, #reviewActions > *, #scanHero .btn, #scanHero label, .topbar, .tabbar, #statsBar, #fieldsCard';

const harness = (w, state) => `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root, 'index.html')}" style="width:${w}px;height:${w === 320 ? 640 : w === 375 ? 667 : 844}px;border:0"></iframe>
<pre id="m">pending</pre>
<script>
const f=document.getElementById('f');
f.onload=()=>setTimeout(()=>{
 const d=f.contentDocument,w2=f.contentWindow,A=w2.__app;
 ${state === 'filled' ? `try{Object.assign(A.state.draft,{name:'REDMI 17',code:'2606FRN72Y',imei1:'86911106680720',imei2:'86911106680738',serial:'82150/2EVE20341',storage:'256',ram:'6',colour:'Blue',barcode:'6939093019061'});A.refreshFields();}catch(e){}` : ''}
 /* v10.1235: القياس بعد استقرار الرسم، مش بعد ٩٠٠ مللي ثابتة.
    تحت حمل، الشاشة كانت لسه بترسم والقياس بياخد رقم نصّه (R43 فشل مرة بـ+٧٢px
    على نفس الشجرة اللي عدّت بعدها). القاعدة: نتين نتايج متطابقة ورا بعض = استقر. */
 const snap=()=>{
  const out=[];
  d.querySelectorAll(${JSON.stringify(SEL)}).forEach((e)=>{
    const r=e.getBoundingClientRect(); const k=getComputedStyle(e);
    if (r.width<1||r.height<1||k.display==='none'||k.visibility==='hidden') return;
    out.push([e.tagName+(e.id?'#'+e.id:'')+'.'+String(e.className).split(' ')[0],
      Math.round(r.left),Math.round(r.top),Math.round(r.width),Math.round(r.height),
      Math.round(parseFloat(k.fontSize)||0),k.borderRadius.split(' ')[0],k.position]);
  });
  return JSON.stringify(out);
 };
 let last=null, stable=0, tries=0, started=false;
 const tick=()=>{
  let cur; try{ cur=snap(); }catch(e){ cur='[]'; }
  if (cur===last) stable++; else { stable=0; last=cur; }
  tries++;
  if (stable>=2 || tries>50){ document.getElementById('m').textContent=cur; return; }
  setTimeout(tick,60);
 };
 /* الخط لازم يكون محمّل قبل القياس: من غير كده الشرائح بتتعرض أعرض من مقاسها،
    فتلف لسطر زيادة، والقياس يطلع أكبر ٧٢px (ده اللي كان بيحصل). */
 const start=()=>{ if(started) return; started=true; tick(); };
 try{
  const fp=(d.fonts && d.fonts.ready) ? d.fonts.ready : Promise.resolve();
  fp.then(()=>setTimeout(start,120)).catch(()=>start());
  setTimeout(start,1800);
 }catch(e){ start(); }
},3000);
</script></body></html>`;

function capture(w, state) {
  const tmp = `/tmp/vs-${w}-${state}.html`;
  fs.writeFileSync(tmp, harness(w, state));
  const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=22000', '--user-data-dir=/tmp/vs-profile-' + Math.random().toString(36).slice(2),`--window-size=${w + 60},${900}`,'--dump-dom','file://' + tmp], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
  if (!m) return null;
  const txt = m[1].replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
  try { return JSON.parse(txt); } catch (e) { return null; }
}

const snap = {};
for (const w of WIDTHS) for (const s of STATES) snap[`${w}:${s}`] = capture(w, s);

if (mode === 'save') {
  fs.mkdirSync(path.dirname(basePath), { recursive: true });
  fs.writeFileSync(basePath, JSON.stringify(snap, null, 1));
  console.log('baseline saved: ' + Object.keys(snap).length + ' states');
  process.exit(0);
}

if (!fs.existsSync(basePath)) { console.log('no baseline — run: node qa/visual-state.mjs . save'); process.exit(1); }
const base = JSON.parse(fs.readFileSync(basePath, 'utf8'));
let diffs = 0;
for (const key of Object.keys(base)) {
  const a = base[key] || [], b = snap[key] || [];
  if (a.length !== b.length) { console.log('✗ ' + key + ': element count ' + a.length + ' → ' + b.length); diffs++; continue; }
  for (let i = 0; i < a.length; i++) {
    const A = a[i], B = b[i];
    const changed = A.some((v, j) => String(v) !== String(B[j]));
    if (changed) { diffs++; if (diffs <= 12) console.log('✗ ' + key + ' #' + i + ' ' + A[0] + '  was ' + A.slice(1, 5).join(',') + '  now ' + B.slice(1, 5).join(',')); }
  }
}
console.log('visual-state: ' + (diffs ? diffs + ' differences' : 'no differences across ' + Object.keys(base).length + ' states'));
process.exit(diffs ? 1 : 0);
