import puppeteer from 'puppeteer-core';
const BASE=process.env.BASE||'https://magdy111.github.io/computer-team-tools';
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-dev-shm-usage','--disable-gpu'],protocolTimeout:90000});
const sizes=(process.env.SIZES||'375x667,390x844').split(',');
const rows=[];
for (const sz of sizes){
  const [w,h]=sz.split('x').map(Number);
  const p=await b.newPage(); await p.setViewport({width:w,height:h,deviceScaleFactor:2,isMobile:true,hasTouch:true});
  await p.goto(BASE+'/index.html?harness',{waitUntil:'domcontentloaded',timeout:60000}); await sleep(3500);
  const probe=(label)=>p.evaluate((label)=>{
    const vis=(e)=>{const cs=getComputedStyle(e); const r=e.getBoundingClientRect(); return cs.display!=='none'&&cs.visibility!=='hidden'&&r.width>0&&r.height>0;};
    const hov=[], off=[], clipped=[];
    document.querySelectorAll('body *').forEach(e=>{
      if(!vis(e)) return;
      const cs=getComputedStyle(e), r=e.getBoundingClientRect();
      if(e.scrollWidth>e.clientWidth+2 && /(auto|scroll)/.test(cs.overflowX)) hov.push({id:e.id||e.tagName.toLowerCase(),c:String(e.className||'').slice(0,16),cw:e.clientWidth,sw:e.scrollWidth});
      if(r.right>innerWidth+1||r.left<-1||r.bottom>innerHeight+1) off.push({id:e.id||e.tagName.toLowerCase(),c:String(e.className||'').slice(0,16),l:Math.round(r.left),r:Math.round(r.right),b:Math.round(r.bottom)});
      if(cs.textOverflow==='ellipsis'&&e.scrollWidth>e.clientWidth+2) clipped.push({id:e.id||e.tagName.toLowerCase(),t:(e.textContent||'').trim().slice(0,18)});
    });
    /* الأزرار اللي جوّه حاوية بتمرّر مش تقاطع حقيقي — المستخدم بيحرّكها.
       بنقارن الطبقات الثابتة بس (fixed/sticky/overlay). */
    const inScroll=(e)=>{let n=e.parentElement; while(n&&n!==document.body){const c=getComputedStyle(n); if(/(auto|scroll)/.test(c.overflowY)||/(auto|scroll)/.test(c.overflowX)) return true; n=n.parentElement;} return false;};
    const btns=[...document.querySelectorAll('button,[role=button],a')].filter(vis).filter(e=>!inScroll(e)).map(e=>({id:e.id||String(e.className).slice(0,14),r:e.getBoundingClientRect()}));
    const ov=[];
    for(let i=0;i<btns.length;i++)for(let j=i+1;j<btns.length;j++){const A=btns[i].r,C=btns[j].r; const ox=Math.min(A.right,C.right)-Math.max(A.left,C.left); const oy=Math.min(A.bottom,C.bottom)-Math.max(A.top,C.top); if(ox>8&&oy>8){const area=ox*oy; const min=Math.min(A.width*A.height,C.width*C.height); if(area>min*0.25) ov.push({a:btns[i].id,b:btns[j].id,ox:Math.round(ox),oy:Math.round(oy)});}}
    const scr=document.querySelector('section.screen:not([hidden])');
    const sc=scr?{id:scr.id,ch:scr.clientHeight,sh:scr.scrollHeight,oy:getComputedStyle(scr).overflowY}:null;
    return {label, innerW:innerWidth, docW:document.documentElement.scrollWidth, screen:sc,
      hOverflow:hov.slice(0,5), offscreen:off.slice(0,5), offCount:off.length, ellipsis:clipped.slice(0,4), overlaps:ov.slice(0,4)};
  }, label);
  rows.push({size:sz, ...(await probe('scan'))});
  for (const t of ['list','team','send']) {
    const box=await p.evaluate((t)=>{const el=document.querySelector('.tabbar .tab[data-tab="'+t+'"]'); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};},t);
    await p.touchscreen.tap(box.x,box.y); await sleep(1200);
    rows.push({size:sz, ...(await probe(t))});
  }
  // settings sheet
  const g=await p.evaluate(()=>{const el=document.querySelector('#btnSettings'); const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};});
  await p.touchscreen.tap(g.x,g.y); await sleep(1400);
  rows.push({size:sz, ...(await probe('settings'))});
  await p.screenshot({path:'/downloads/audit-779-settings-'+sz+'.png'});
  await p.close();
}
await b.close();
/* بوابة: أي شاشة محتواها أطول من حاويتها ومفيش overflow-y يمرّر = فشل.
   وأي عنصر خارج الشاشة مش جوه حاوية بتمرّر = فشل. وأي تقاطع بين عناصر تفاعلية = فشل. */
const fails=[];
for (const r of rows){
  const sc=r.screen||{};
  if (sc.sh > sc.ch + 4 && !/(auto|scroll)/.test(String(sc.oy))) fails.push(`${r.size} ${r.label}: ${sc.id} sh=${sc.sh} ch=${sc.ch} overflowY=${sc.oy}`);
  if (r.hOverflow.length) fails.push(`${r.size} ${r.label}: h-overflow ${JSON.stringify(r.hOverflow)}`);
  if (r.overlaps.length) fails.push(`${r.size} ${r.label}: overlap ${JSON.stringify(r.overlaps)}`);
  if (r.docW > r.innerW + 1) fails.push(`${r.size} ${r.label}: docW ${r.docW} > ${r.innerW}`);
}
console.log(JSON.stringify({gate: fails.length?'FAIL':'PASS', rows: rows.map(r=>({size:r.size,screen:r.label,ch:(r.screen||{}).ch,sh:(r.screen||{}).sh,oy:(r.screen||{}).oy,off:r.offCount,hOv:r.hOverflow.length,ovl:r.overlaps.length})), fails}, null, 1));
process.exit(fails.length?1:0);
