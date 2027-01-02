/* qa/save-feedback.mjs — قاعدة مجدي (بند ١٩): أي ضغطة على «حفظ» لازم تطلع نتيجة.
   save → (toast OR record OR الشيت اتفتح). الحالة التالتة «سكوت» = فشل. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const root = process.argv[2] || '.';
const h = `<!doctype html><html><body style="margin:0"><iframe id="f" src="${path.resolve(root,'index.html')}" style="width:375px;height:667px;border:0"></iframe><pre id="m">p</pre>
<script>
const f=document.getElementById('f'); const wait=(ms)=>new Promise(r=>setTimeout(r,ms));
f.onload=async()=>{
  const out={steps:[]};
  try{
    await wait(2800); const d=f.contentDocument,w=f.contentWindow;
    const type=(sel,val)=>{const el=d.querySelector(sel);if(!el)return;const set=Object.getOwnPropertyDescriptor(w.HTMLInputElement.prototype,'value').set;set.call(el,val);el.dispatchEvent(new w.Event('input',{bubbles:true}));};
    type('#fName','REDMI 17'); type('#fCode','2606FRN7ZY');
    await wait(400);
    const before=JSON.parse(w.localStorage.getItem('dl.devices')||'[]').length;
    const t=d.querySelector('#toast'); const sheet=d.querySelector('#reviewSheet');
    const t0=t?String(t.textContent||''):''; const s0=sheet?!!sheet.hidden:true;
    d.querySelector('#btnSave').click();
    await wait(1200);
    const t1=t?String(t.textContent||''):''; const s1=sheet?!!sheet.hidden:true;
    out.steps.push({step:'scan-save', toastChanged: t1!==t0 && t1!=='', sheetOpened: s0===true && s1===false, toast:t1.slice(0,40)});
    /* جوّه المراجعة: دوسة تانية */
    const t2a=t?String(t.textContent||''):'';
    const sv=d.querySelector('#rvSave'); if(sv) sv.click(); else out.steps.push({step:'no-rvSave'});
    await wait(1500);
    const after=JSON.parse(w.localStorage.getItem('dl.devices')||'[]').length;
    const t2=t?String(t.textContent||''):'';
    out.steps.push({step:'review-save', saved: after>before, toast: t2.slice(0,40), toastChanged: t2!==t2a});
  }catch(e){ out.err=String(e&&e.message||e); }
  document.getElementById('m').textContent=JSON.stringify(out);
};
</script></body></html>`;
fs.writeFileSync('/tmp/savefb.html', h);
const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=16000','--user-data-dir=/tmp/sfb-'+Math.random().toString(36).slice(2),'--window-size=420,760','--dump-dom','file:///tmp/savefb.html'], { encoding:'utf8', maxBuffer: 16*1024*1024 });
const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
if (!m) { console.log('✗ save-feedback: no measurement'); process.exit(1); }
let r={}; try { r=JSON.parse(m[1].replace(/&quot;/g,'"').replace(/&amp;/g,'&')); } catch(e){ console.log('✗ parse'); process.exit(1); }
const bad = (r.steps||[]).filter((s)=> !(s.toastChanged || s.sheetOpened || s.saved));
console.log(JSON.stringify(r.steps));
console.log(bad.length ? '✗ silent save step(s): '+JSON.stringify(bad) : 'save-feedback: every save press produced feedback (toast/sheet/record)');
process.exit(bad.length || r.err ? 1 : 0);
