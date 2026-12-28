/* بروفايلات الماركات — كل ماركة ملف بيانات في brands/<brand>.json
   إضافة ماركة جديدة = ملف جديد + سطر في brands/index.json، من غير تعديل الكود.
   الأنماط دي احتياطي بس لو الملفات مش متاحة (أول فتح من غير نت). */
(function () {
  const FALLBACK = [
    ['samsung', ['samsung', 'galaxy'], ['^SM-[A-Z]\\d{3}[A-Z0-9]?(?:\\/[A-Z]{1,3})?$', '^SM-[A-Z0-9]{4,}(?:\\/[A-Z0-9]+)?$'], '^galaxy\\b'],
    ['apple', ['iphone', 'ipad', 'apple'], ['^A\\d{4}$'], '^iphone\\b'],
    ['xiaomi', ['xiaomi', 'redmi', 'poco'], ['^\\d{4}[A-Z]{2,6}\\d{0,2}[A-Z]{0,3}$', '^M\\d{4}[A-Z0-9]{2,6}$', '^2\\d{4}[A-Z0-9]{4,8}$'], '^(xiaomi|redmi|poco)\\b'],
    ['infinix', ['infinix'], ['^X\\d{4}[A-Z]?$'], '^(infinix|hot|smart|note|zero|gt)\\b'],
    ['tecno', ['tecno', 'spark', 'camon', 'pova', 'phantom'], ['^[A-Z]{2}\\d{1,2}[A-Za-z]?$', '^[A-Z]{2}\\d{4}[A-Z]?$'], '^(tecno|spark|camon|pova|phantom|pop)\\b'],
    ['itel', ['itel'], ['^[APS]\\d{3}[A-Z]{0,3}$', '^L\\d{4}[A-Z]?$', '^[A-Z]{2}\\d{4}[A-Z]?$'], '^(itel|smart|vision|power)\\b'],
    ['oppo', ['oppo', 'reno', 'find'], ['^CPH\\d{4,5}$', '^P[A-Z]{2}\\d{2}$'], '^(oppo|reno|find|a)\\b'],
    ['realme', ['realme', 'narzo'], ['^RMX\\d{4,5}$'], '^(realme|narzo)\\b'],
    ['vivo', ['vivo', 'iqoo'], ['^V\\d{4}[A-Z]?$', '^I\\d{4}$'], '^(vivo|iqoo)\\b'],
    ['honor', ['honor', 'magic'], ['^[A-Z]{3}-[A-Z]{2}\\d$'], '^(honor|magic)\\b'],
    ['huawei', ['huawei', 'nova', 'mate'], ['^[A-Z]{3}-[A-Z]{1,2}\\d{1,2}$'], '^(huawei|nova|mate|p\\d{2}|y\\d{1,2})\\b'],
    ['motorola', ['motorola', 'moto'], ['^XT\\d{4}-\\d{1,2}$'], '^(motorola|moto)\\b'],
    ['nokia', ['nokia'], ['^TA-\\d{4}$'], '^nokia\\b'],
    ['oneplus', ['oneplus', 'nord'], ['^CPH\\d{4}$', '^[A-Z]{2,4}\\d{4}$'], '^(oneplus|nord)\\b'],
    ['sony', ['sony', 'xperia'], ['^XQ-[A-Z]{2}\\d{2}$'], '^(sony|xperia)\\b'],
    ['lg', ['lg', 'velvet'], ['^LM-[A-Z]\\d{3}$'], '^(lg|velvet)\\b'],
    ['google', ['google', 'pixel'], ['^G[A-Z0-9]{2,4}\\d[A-Z0-9]{0,2}$', '^G\\d[A-Z]{3}$'], '^pixel\\b']
  ];
  function mk(id, ar, en, aliases, codes, nameLine, extra) {
    return {
      id: id, ar: ar || id, en: en || id,
      aliases: aliases || [id],
      code: (codes || []).map(s => new RegExp(s, 'i')),
      name: nameLine ? new RegExp(nameLine, 'i') : null,
      memory: (extra && extra.memory) || null,
      colour: (extra && extra.colour) || null,
      label: (extra && extra.label) || { aspect: [1.4, 1.9], mm: null },
      detect: new RegExp('\\b(' + (aliases || [id]).join('|') + ')\\b', 'i')
    };
  }
  const P = FALLBACK.map(r => mk(r[0], '', '', r[1], r[2], r[3]));
  let loaded = false;

  function applyDoc(d) {
    if (!d || !d.id) return;
    const p = mk(d.id, d.name && d.name.ar, d.name && d.name.en, d.aliases, d.codePatterns, d.nameLine, d);
    const i = P.findIndex(x => x.id === p.id);
    if (i >= 0) P[i] = p; else P.push(p);
  }
  const ready = (async () => {
    try {
      const r = await fetch('brands/index.json', { cache: 'no-cache' });
      if (!r.ok) return;
      const idx = await r.json();
      const files = (idx && idx.brands) || [];
      const docs = await Promise.all(files.map(f => fetch('brands/' + f, { cache: 'no-cache' }).then(x => x.ok ? x.json() : null).catch(() => null)));
      let n = 0;
      docs.forEach(d => { if (d) { applyDoc(d); n++; } });
      loaded = n > 0;
    } catch (e) {}
  })();

  const flat = t => String(t || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  function byText(txt) {
    const t = String(txt || '');
    let bestP = null, bestN = 0;
    for (let i = 0; i < P.length; i++) {
      const m = t.match(new RegExp(P[i].detect.source, 'gi'));
      const n = m ? m.length : 0;
      if (n > bestN) { bestN = n; bestP = P[i]; }
    }
    return bestP;
  }
  function byCode(code) {
    const c = String(code || '').trim();
    if (!c) return null;
    for (let i = 0; i < P.length; i++) for (let k = 0; k < P[i].code.length; k++) if (P[i].code[k].test(c)) return P[i];
    return null;
  }
  function isCode(prof, code) {
    if (!prof || !code) return false;
    for (let k = 0; k < prof.code.length; k++) if (prof.code[k].test(String(code).trim())) return true;
    return false;
  }
  function fromName(code, name) {
    if (!code || !name) return false;
    const c = flat(code), n = flat(name);
    if (!c || !n) return false;
    if (c === n) return true;
    const head = flat(String(name).split(/\s+/)[0]);
    return c === head + n || c === n + head;
  }
  function best(text, prof) {
    if (!prof) return '';
    const toks = String(text || '').toUpperCase().split(/[^A-Z0-9\-\/]+/).filter(Boolean);
    let out = '';
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].length < 4 || toks[i].length > 14) continue;
      if (isCode(prof, toks[i]) && toks[i].length > out.length) out = toks[i];
    }
    return out;
  }
  window.BRAND_PROFILES = {
    list: P, byText: byText, byCode: byCode, isCode: isCode, fromName: fromName, best: best,
    ready: ready, loaded: () => loaded, count: () => P.length, reload: () => ready
  };
})();
