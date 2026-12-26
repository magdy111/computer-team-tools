/* بروفايلات الماركات — لكل ماركة أنماط كود الموديل وسطر الاسم وشكل الملصق.
   الأنماط مأخوذة من أكواد ملصقات حقيقية اتقرت في اختبارات الملصقات،
   ومقاس الملصق بالمليمتر يتسجّل لما تتوفر صورة حقيقية بمقاس معروف. */
(function () {
  const P = [
    { id: 'samsung', ar: 'سامسونج', en: 'Samsung',
      detect: /\b(samsung|galaxy)\b/i,
      code: [/^SM-[A-Z]\d{3}[A-Z0-9]?(?:\/[A-Z]{1,3})?$/i, /^SM-[A-Z0-9]{4,}(?:\/[A-Z0-9]+)?$/i],
      name: /^galaxy\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'apple', ar: 'آبل', en: 'Apple',
      detect: /\b(iphone|ipad|apple)\b/i,
      code: [/^A\d{4}$/],
      name: /^iphone\b/i,
      label: { aspect: [1.3, 1.9], mm: null, fields: ['name', 'code', 'serial', 'imei1', 'imei2', 'memory', 'colour'] } },
    { id: 'xiaomi', ar: 'شاومي', en: 'Xiaomi',
      detect: /\b(xiaomi|redmi|poco)\b/i,
      code: [/^\d{4}[A-Z]{2,6}\d{0,2}[A-Z]{0,3}$/i, /^M\d{4}[A-Z0-9]{2,6}$/i, /^2\d{4}[A-Z0-9]{4,8}$/i],
      name: /^(xiaomi|redmi|poco)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'infinix', ar: 'إنفينكس', en: 'Infinix',
      detect: /\binfinix\b/i,
      code: [/^X\d{4}[A-Z]?$/i],
      name: /^(infinix|hot|smart|note|zero|gt)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'tecno', ar: 'تكنو', en: 'Tecno',
      detect: /\b(tecno|spark|camon|pova|phantom)\b/i,
      code: [/^[A-Z]{2}\d{1,2}[A-Za-z]?$/i, /^[A-Z]{2}\d{4}[A-Z]?$/i],
      name: /^(tecno|spark|camon|pova|phantom|pop)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'itel', ar: 'إيتل', en: 'Itel',
      detect: /\bitel\b/i,
      code: [/^[APS]\d{3}[A-Z]{0,3}$/i, /^L\d{4}[A-Z]?$/i, /^[A-Z]{2}\d{4}[A-Z]?$/i],
      name: /^(itel|smart|vision|power|s|a|p)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'oppo', ar: 'أوبو', en: 'OPPO',
      detect: /\b(oppo|reno|find|a\d{1,2})\b/i,
      code: [/^CPH\d{4,5}$/i, /^P[A-Z]{2}\d{2}$/i],
      name: /^(oppo|reno|find|a)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'realme', ar: 'ريلمي', en: 'realme',
      detect: /\brealme\b/i,
      code: [/^RMX\d{4,5}$/i],
      name: /^(realme|narzo|c)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'vivo', ar: 'فيفو', en: 'vivo',
      detect: /\b(vivo|iqoo)\b/i,
      code: [/^V\d{4}[A-Z]?$/i, /^I\d{4}$/i],
      name: /^(vivo|iqoo|y|v|x|t|s)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'honor', ar: 'هونر', en: 'Honor',
      detect: /\bhonor\b/i,
      code: [/^[A-Z]{3}-[A-Z]{2}\d$/i],
      name: /^(honor|magic|pad)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'huawei', ar: 'هواوي', en: 'Huawei',
      detect: /\b(huawei|nova|mate)\b/i,
      code: [/^[A-Z]{3}-[A-Z]{1,2}\d{1,2}$/i],
      name: /^(huawei|nova|mate|p\d{2}|y\d{1,2})\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'motorola', ar: 'موتورولا', en: 'Motorola',
      detect: /\b(motorola|moto)\b/i,
      code: [/^XT\d{4}-\d{1,2}$/i],
      name: /^(motorola|moto)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'nokia', ar: 'نوكيا', en: 'Nokia',
      detect: /\bnokia\b/i,
      code: [/^TA-\d{4}$/i],
      name: /^nokia\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'oneplus', ar: 'ون بلس', en: 'OnePlus',
      detect: /\b(oneplus|nord)\b/i,
      code: [/^CPH\d{4}$/i, /^[A-Z]{2,4}\d{4}$/i],
      name: /^(oneplus|nord)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'sony', ar: 'سوني', en: 'Sony',
      detect: /\b(sony|xperia)\b/i,
      code: [/^XQ-[A-Z]{2}\d{2}$/i],
      name: /^(sony|xperia)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'lg', ar: 'إل جي', en: 'LG',
      detect: /\b(lg|velvet)\b/i,
      code: [/^LM-[A-Z]\d{3}$/i],
      name: /^(lg|velvet)\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } },
    { id: 'google', ar: 'جوجل', en: 'Google',
      detect: /\b(google|pixel)\b/i,
      code: [/^G[A-Z0-9]{3,6}$/i, /^G\d[A-Z]{3}$/i],
      name: /^pixel\b/i,
      label: { aspect: [1.4, 1.9], mm: null, fields: ['name', 'code', 'imei1', 'imei2', 'serial', 'memory', 'colour'] } }
  ];
  const flat = t => String(t || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  function byText(txt) {
    const t = String(txt || '');
    let best = null, bestN = 0;
    for (let i = 0; i < P.length; i++) {
      const m = t.match(new RegExp(P[i].detect.source, 'gi'));
      const n = m ? m.length : 0;
      if (n > bestN) { bestN = n; best = P[i]; }
    }
    return best;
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
  /* كود متولّد من الاسم (ITELS24 من «Itel S24») — مرفوض */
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
  window.BRAND_PROFILES = { list: P, byText: byText, byCode: byCode, isCode: isCode, fromName: fromName, best: best };
})();
