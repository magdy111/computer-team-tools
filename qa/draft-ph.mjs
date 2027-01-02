/* qa/draft-ph.mjs — «مش موجود» ممنوع تتحفظ في الدرافت (باج مجدي ١٢:٠٧/١٢:٢١).
   يفتح التطبيق، يزرع درافت قديم فيه «مش موجود»، يعمل reload، ويتأكد إن الحقل فاضي
   والقيمة الحقيقية جنبه سليمة — وبعدها يكتب «مش موجود» في خانة ويتأكد إنها بترجع فاضية. */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const root = process.argv[2] || '.';
const harness = `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${path.resolve(root, 'index.html')}" style="width:375px;height:667px;border:0"></iframe>
<pre id="m">pending</pre>
<script>
const f=document.getElementById('f'), log=[];
const w=(ms)=>new Promise(r=>setTimeout(r,ms));
const done=()=>{document.getElementById('m').textContent=JSON.stringify(log);};
let ran=false;
f.onload=async()=>{
  if(ran) return; ran=true;
  try{
    const win=f.contentWindow, d=f.contentDocument;
    await w(2600);
    const ls=win.localStorage;
    ls.setItem('dl.draft', JSON.stringify({name:'مش موجود', code:'SM-A175F', colour:'مش موجود'}));
    log.push({step:'seed', ok:true});
    win.location.reload();
    await w(3200);
    const d2=f.contentDocument, w2=f.contentWindow;
    const name=(d2.querySelector('#fName')||{}).value;
    const code=(d2.querySelector('#fCode')||{}).value;
    const colour=(d2.querySelector('#fColour')||{}).value;
    log.push({step:'legacy', name:name, code:code, colour:colour,
      ok: String(name||'')==='' && String(colour||'')==='' && String(code||'')===''});
    const inp=d2.querySelector('#fName');
    inp.value='مش موجود';
    inp.dispatchEvent(new w2.Event('input',{bubbles:true}));
    inp.dispatchEvent(new w2.Event('change',{bubbles:true}));
    await w(700);
    const after=(d2.querySelector('#fName')||{}).value;
    let raw=''; try{ raw=String(w2.localStorage.getItem('dl.draft')||''); }catch(e){}
    log.push({step:'typed', after:String(after||''), draft:raw.slice(0,80), ok: String(after||'')==='' && raw.indexOf('مش موجود')<0});
  }catch(e){ log.push({step:'error', err:String(e&&e.message||e)}); }
  done();
};
</script></body></html>`;

fs.writeFileSync('/tmp/draftph.html', harness);
const out = execFileSync('google-chrome', ['--headless=new','--disable-gpu','--no-sandbox','--allow-file-access-from-files','--virtual-time-budget=20000','--user-data-dir=/tmp/dp-prof-' + Math.random().toString(36).slice(2),'--window-size=420,760','--dump-dom','file:///tmp/draftph.html'], { encoding: 'utf8', maxBuffer: 32*1024*1024 });
const m = out.match(/<pre id="m">([\s\S]*?)<\/pre>/);
if (!m) { console.log('✗ draft-ph: no measurement'); process.exit(1); }
let rows = [];
try { rows = JSON.parse(m[1].replace(/&quot;/g,'"').replace(/&amp;/g,'&')); } catch (e) { console.log('✗ draft-ph: parse ' + m[1].slice(0,200)); process.exit(1); }
let bad = 0;
rows.forEach((r) => { if (!r.ok) { bad++; console.log('✗ ' + JSON.stringify(r)); } });
console.log(bad ? 'draft-ph: ' + bad + ' failed' : 'draft-ph: «مش موجود» never saved (' + rows.length + ' steps)');
process.exit(bad ? 1 : 0);
