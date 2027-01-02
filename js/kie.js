/* استخراج الحقول من صناديق الكلمات — بدل تحليل نص واحد.
   بريف وكيل المحرك (٢ يناير ٢٠٢٧): بيدي ١١٥/١٣٢ (٨٧٪) على ١٩ صورة حقيقية مقابل ٥٥/١٣٢ (٤٢٪)
   بنفس محرك Tesseract — الفرق إننا بنقرا كل قيمة من مكانها في الصفحة بدل ما نلزق النص كله.
   `parse()` في ocr.js مابتتلمسش: KIE بيكمّل الفراغات بس، وأي فشل بيرجع لـparse. */
(function () {
  const COLOURS = [['midnight black', 'أسود'], ['fizz blue', 'أزرق'], ['rose gold', 'ذهبي'], ['oak green', 'أخضر'],
    ['palm green', 'أخضر'], ['awesome navy', 'كحلي'], ['awesome icyblue', 'أزرق فاتح'], ['black', 'أسود'],
    ['silver', 'فضي'], ['navy', 'كحلي'], ['green', 'أخضر'], ['blue', 'أزرق'], ['white', 'أبيض'], ['gold', 'ذهبي']];

  const norm = (s) => String(s || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase();
  const dig = (s) => String(s || '').replace(/\D/g, '');

  function luhn(d) {
    d = dig(d); if (d.length !== 15) return false;
    let s = 0;
    for (let i = 0; i < 14; i++) { let x = +d[14 - 1 - i] * (i % 2 === 0 ? 2 : 1); if (x > 9) x -= 9; s += x; }
    return (10 - s % 10) % 10 === +d[14];
  }

  /* v10.1232: اتجاه النص — الملصق بيتصوّر مقلوب ٩٠° كتير، وساعتها التجميع بالمركز الرأسي
     بيلزق الصفحة كلها في سطر واحد (b6 طلع ٣٠ كلمة في «سطر»). بنقيس الاتجاه من نسب الصناديق
     نفسها: أغلب الكلمات أعرض من طولها = نص أفقي، أطول من عرضها = نص رأسي. */
  const clean = (i) => i && i.text && /[0-9A-Za-z]/.test(i.text);
  function axisOf(items) {
    const ws = (items || []).filter((i) => clean(i) && i.x1 != null && i.y1 != null);
    if (!ws.length) return 'h';
    const r = ws.map((i) => {
      const w = Math.abs(i.x1 - i.x0), h = Math.abs(i.y1 - i.y0);
      return h ? w / h : 1;
    }).sort((a, b) => a - b);
    return r[Math.floor(r.length / 2)] < 0.7 ? 'v' : 'h';
  }
  function linesOf(items, axis) {
    axis = axis || axisOf(items);
    const vert = axis === 'v';
    const its = (items || []).filter(clean).map((i) => Object.assign({}, i, {
      yc: ((i.y0 || 0) + (i.y1 || 0)) / 2,
      xc: ((i.x0 || 0) + (i.x1 || 0)) / 2,
      h: Math.abs((i.y1 || 0) - (i.y0 || 0)) || 20,
      w: Math.abs((i.x1 || 0) - (i.x0 || 0)) || 20
    }));
    const cross = vert ? 'xc' : 'yc';            // اللي بنجمّع عليه
    const along = vert ? 'yc' : 'xc';            // اللي بنرتّب بيه جوّه السطر
    const size = vert ? 'w' : 'h';
    its.sort((a, b) => a[cross] - b[cross] || a[along] - b[along]);
    const out = []; let cur = [];
    for (const i of its) {
      if (!cur.length) { cur = [i]; continue; }
      const ref = cur.reduce((s, x) => s + x[size], 0) / cur.length;
      if (Math.abs(i[cross] - cur[cur.length - 1][cross]) <= Math.max(12, ref * 0.6)) cur.push(i);
      else { out.push(cur.sort((a, b) => a[along] - b[along])); cur = [i]; }
    }
    if (cur.length) out.push(cur.sort((a, b) => a[along] - b[along]));
    return out;
  }

  /* اللي بعد صندوق اللابل في اتجاه القراءة. في النص الرأسي الاتجاه ممكن يكون فوق أو تحت،
     فبنجرّب الاتجاهين وبنرجّع اللي فيه قيمة شكلها معقول — بدل اتجاه واحد أعمى. */
  function rightOf(line, re, want) {
    for (let i = 0; i < line.length; i++) {
      if (!re.test(line[i].text)) continue;
      const inline = line[i].text.replace(re, '').replace(/^[\s:.\-|]+/, '');
      const fwd = (inline ? [inline] : []).concat(line.slice(i + 1).map((x) => x.text));
      const back = (inline ? [inline] : []).concat(line.slice(0, i).reverse().map((x) => x.text));
      if (!want) return fwd;
      if (want(fwd.join(' '))) return fwd;
      if (want(back.join(' '))) return back;
      return fwd;
    }
    return [];
  }

  function extract(items) {
    const lines = linesOf(items || []);
    const all = lines.map((l) => l.map((x) => x.text).join(' ')).join(' ');
    const up = all.toUpperCase();
    const out = { imei1: '', imei2: '', serial: '', model: '', storage: '', ram: '', colour: '', source: 'kie' };

    // IMEI: كل رقم ١٥ خانة تحقق Luhn، والترتيب الرأسي، واللابل بيكسب
    const cand = [];
    lines.forEach((ln) => ln.forEach((it) => {
      (it.text.match(/\d[\d ]{12,20}\d/g) || []).forEach((m) => {
        const d = dig(m);
        if (d.length === 15 && luhn(d) && cand.indexOf(d) < 0) cand.push(d);
      });
    }));
    const labelled = (num) => {
      for (const ln of lines) {
        const j = ln.map((x) => x.text).join(' ');
        if (new RegExp('IMEI\\s*' + num + '|IMEI' + num, 'i').test(j)) {
          for (const x of ln) { const d = dig(x.text); if (d.length === 15 && luhn(d)) return d; }
        }
      }
      return '';
    };
    /* v10.1233: الترتيب. اللابل بيطبع IMEI1 وIMEI2 في عمود واحد، والعلبة فيها عمودين
       (ملصق مكرر) فالأرقام بتتكرر بترتيب مختلف. القاعدة اللي بتظبط الاتنين: خُد العمود
       اللي فيه أكتر من رقم IMEI، ورتّبهم فيه من فوق لتحت. اللابل المقروء بيكسب الأول. */
    const columnPair = (() => {
      const hits = [];
      lines.forEach((ln) => ln.forEach((it) => {
        if (!/IM[E3!1]|ME[I1:]/i.test(it.text)) return;
        const d = dig(it.text);
        if (d.length === 15 && luhn(d)) hits.push({ d: d, x: it.x0 || 0, y: it.y0 || 0 });
      }));
      if (hits.length < 2) return null;
      const clusters = [];
      hits.forEach((h) => {
        const c = clusters.find((k) => Math.abs(k.x - h.x) < 250);
        if (c) { c.items.push(h); c.x = (c.x + h.x) / 2; } else clusters.push({ x: h.x, items: [h] });
      });
      clusters.sort((a, b) => b.items.length - a.items.length);
      const best = clusters[0];
      if (!best || best.items.length < 2) return null;
      const uniq = [];
      best.items.sort((a, b) => a.y - b.y).forEach((h) => { if (uniq.indexOf(h.d) < 0) uniq.push(h.d); });
      return uniq.length >= 2 ? uniq : null;
    })();
    const pair = columnPair || cand;
    out.imei1 = labelled('1') || pair[0] || '';
    out.imei2 = labelled('2') || pair.filter((d) => d !== out.imei1)[0] || '';

    // السيريال: يمين S/N
    /* v10.1232: السيريال كان بيلقط سطر الـIMEI (رقم ١٥ خانة) لما اللابل يتقرا مشوّه.
       أي مرشّح ١٥ خانة وعدّي Luhn = IMEI، مش سيريال — بيترفض. */
    const isImeiLike = (v) => { const d = dig(v); return d.length === 15 && luhn(d); };
    const serialOk = (v) => {
      const m = String(v || '').toUpperCase().match(/[A-Z0-9][A-Z0-9/.-]{7,20}/);
      if (!m || !/\d/.test(m[0]) || /^IMEI/.test(m[0])) return '';
      if (isImeiLike(m[0])) return '';
      return m[0].replace(/\./g, '');
    };
    for (const ln of lines) {
      const v = rightOf(ln, /S\s*\/?\s*N/i, serialOk).join(' ');
      const got = serialOk(v);
      if (got) { out.serial = got; break; }
    }

    // كود الموديل: يمين MODEL، وإلا أي كود في النص (إنفينكس/ريدمي مش بيطبعوا لابل MODEL)
    for (const ln of lines) {
      const v = rightOf(ln, /MODEL/i).join(' ');
      const m = v.toUpperCase().match(/([A-Z]{2}-[A-Z0-9]{2,6}(?:\/[A-Z]{2,3})?|X\d{3,4}|\d{4,5}[A-Z]{2,3}[A-Z0-9]{0,4})/);
      if (m) { out.model = m[1]; break; }
    }
    if (!out.model) {
      const m = up.match(/\b(X\d{3,4}|\d{4,5}[A-Z]{2,3}[A-Z0-9]{0,4}|[A-Z]{2}-[A-Z0-9]{2,6}(?:\/[A-Z]{2,3})?)\b/);
      if (m) out.model = m[1];
    }

    // السعة والرام — ترتيب الصيغ مهم
    let m = up.match(/(\d{1,2})\s*GB\s*[|/1lI]?\s*(\d{2,4})\s*GB/);          // 12GB | 512GB  و 4GB 64GB
    if (m) { out.ram = m[1]; out.storage = m[2]; }
    else if ((m = up.match(/(\d{2,4})\s*\+\s*(\d{1,2})\s*K/))) { out.storage = m[1]; out.ram = m[2]; }  // 256+8K
    else if ((m = up.match(/(\d{1,2})\s*GB\s*RAM[ ,]*(\d{2,4})\s*GB\s*ROM/))) { out.ram = m[1]; out.storage = m[2]; } // 4GB RAM 256GB ROM

    // اللون
    const low = all.toLowerCase();
    for (const pair of COLOURS) if (low.indexOf(pair[0]) >= 0) { out.colour = pair[1]; break; }

    return out;
  }

  window.KIE = { extract: extract, linesOf: linesOf, luhn: luhn };
})();
