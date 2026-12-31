/* حاجز الواجهة — قياس واحد ثابت يتقارن بخط الأساس بعد كل بناء.
   الاستخدام:
     node tests/ui/baseline.mjs --base http://127.0.0.1:8334 --out tests/ui/ui-baseline.json
     node tests/ui/baseline.mjs --base http://127.0.0.1:8334 --compare tests/ui/ui-baseline.json
   أي فرق في حاجة مش مسموح بيها = exit 1 وتقرير بالفرق. */
import fs from 'fs';
import { loadPuppeteer, CHROME } from '../tests/camlab/_lib.mjs';

const argv = process.argv.slice(2);
const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const BASE = arg('--base', 'http://127.0.0.1:8334');
const OUT = arg('--out', '');
const CMP = arg('--compare', '');
const SIZES = [375, 390, 320, 1586];
const LANGS = ['ar', 'en'];

/* القياس: خصائص ثابتة + عناصر مهمة */
async function measure(page, w, lang) {
  return await page.evaluate((w, lang) => {
    const R = (sel) => {
      const e = typeof sel === 'string' ? document.querySelector(sel) : sel;
      if (!e) return null;
      const r = e.getBoundingClientRect();
      const cs = getComputedStyle(e);
      return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        display: cs.display, vis: cs.visibility, z: cs.zIndex };
    };
    const els = ['.topbar', 'main', '.screen', '#fieldsCard', '#fieldChips', '#photoSpaceTxt', '.actrow', '#btnSave', '#progBadge', '.tabbar'];
    const boxes = {};
    els.forEach((s) => { boxes[s] = R(s); });
    /* تراكب: كل زوج ظاهر من العناصر المهمة */
    const shown = els.map((s) => [s, document.querySelector(s)]).filter(([, e]) => e && e.getBoundingClientRect().width > 0 && getComputedStyle(e).display !== 'none');
    const overlaps = [];
    for (let i = 0; i < shown.length; i++) for (let j = i + 1; j < shown.length; j++) {
      const a = shown[i][1].getBoundingClientRect(), b = shown[j][1].getBoundingClientRect();
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 2 && oy > 2) overlaps.push(shown[i][0] + '×' + shown[j][0]);
    }
    /* عناصر مخفية داخل الشريط */
    let chipsHidden = 0, chipRows = 0;
    const chips = [...document.querySelectorAll('#fieldChips .fchip')];
    if (chips.length) {
      const box = document.getElementById('fieldChips').getBoundingClientRect();
      chipsHidden = chips.filter((c) => { const r = c.getBoundingClientRect(); return r.right > box.right + 1 || r.bottom > box.bottom + 1; }).length;
      chipRows = new Set(chips.map((c) => Math.round(c.getBoundingClientRect().top))).size;
    }
    return {
      size: w, lang,
      doc: { scrollH: document.documentElement.scrollHeight, scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth },
      boxes, overlaps, chips: { n: chips.length, hidden: chipsHidden, rows: chipRows }
    };
  }, w, lang);
}

const b = await loadPuppeteer().launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
const results = [];
for (const w of SIZES) {
  for (const lang of LANGS) {
    const p = await b.newPage();
    await p.setViewport({ width: w, height: 900 });
    await p.evaluateOnNewDocument((l) => { try { localStorage.setItem('imeilog.lang', l); } catch (e) {} }, lang);
    await p.goto(BASE + '/index.html', { waitUntil: 'domcontentloaded' });
    await new Promise((r) => setTimeout(r, 8500));
    /* حالة موحّدة: نفس القيم في كل القياسات */
    await p.evaluate(() => {
      const A = window.__app, S = A.state;
      S.draft = Object.assign({}, S.draft, { name: 'Galaxy A17', code: 'SM-A175F', imei1: '356938035643809', imei2: '353683310552688', serial: 'R9KIB049GMT', sr: '64GB|4GB', colour: 'أسود' });
      try { A.refreshFields(); } catch (e) {}
    });
    await new Promise((r) => setTimeout(r, 700));
    results.push(await measure(p, w, lang));
    await p.close();
  }
}
await b.close();

if (OUT) {
  fs.writeFileSync(OUT, JSON.stringify({ createdAt: new Date().toISOString(), base: BASE, results }, null, 1));
  console.log('baseline written:', OUT, results.length, 'measurements');
}

if (CMP) {
  const base = JSON.parse(fs.readFileSync(CMP, 'utf8'));
  const diffs = [];
  base.results.forEach((bm) => {
    const cm = results.find((r) => r.size === bm.size && r.lang === bm.lang);
    if (!cm) { diffs.push(`${bm.size}/${bm.lang}: قياس ناقص`); return; }
    Object.keys(bm.boxes).forEach((sel) => {
      const a = bm.boxes[sel], c = cm.boxes[sel];
      if (!a && !c) return;
      if (!a || !c) { diffs.push(`${bm.size}/${bm.lang} ${sel}: ${a ? 'اتشال' : 'اتضاف'}`); return; }
      ['x', 'y', 'w', 'h'].forEach((k) => {
        if (Math.abs((a[k] || 0) - (c[k] || 0)) > 2) diffs.push(`${bm.size}/${bm.lang} ${sel}.${k}: ${a[k]} → ${c[k]}`);
      });
      if (a.display !== c.display) diffs.push(`${bm.size}/${bm.lang} ${sel}.display: ${a.display} → ${c.display}`);
    });
    if (bm.doc.scrollW !== cm.doc.scrollW) diffs.push(`${bm.size}/${bm.lang} scrollWidth: ${bm.doc.scrollW} → ${cm.doc.scrollW}`);
    if (bm.overlaps.join(',') !== cm.overlaps.join(',')) diffs.push(`${bm.size}/${bm.lang} تراكب: [${bm.overlaps}] → [${cm.overlaps}]`);
    if (bm.chips.hidden !== cm.chips.hidden) diffs.push(`${bm.size}/${bm.lang} شرائح مخفية: ${bm.chips.hidden} → ${cm.chips.hidden}`);
    if (bm.chips.rows !== cm.chips.rows) diffs.push(`${bm.size}/${bm.lang} سطور الشرائح: ${bm.chips.rows} → ${cm.chips.rows}`);
  });
  if (diffs.length) {
    console.log('UI GATE FAILED —', diffs.length, 'فرق');
    diffs.slice(0, 40).forEach((d) => console.log('  •', d));
    process.exit(1);
  }
  console.log('UI GATE OK — صفر فرق عن خط الأساس (' + base.results.length + ' قياس)');
}
