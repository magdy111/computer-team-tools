/* قراءة النص من ملصق العلبة (Tesseract.js محلي، بيتحمّل عند أول استخدام بس) */
(function () {
  let scriptPromise = null;
  let workerPromise = null;
  let worker = null;

  function loadScript() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/tesseract/tesseract.min.js';
      s.async = true;
      const t = setTimeout(() => reject(new Error('ocr-script-timeout')), 30000);
      s.onload = () => { clearTimeout(t); window.Tesseract ? resolve(window.Tesseract) : reject(new Error('ocr-script-missing')); };
      s.onerror = () => { clearTimeout(t); reject(new Error('ocr-script-failed')); };
      document.head.appendChild(s);
    });
    return scriptPromise;
  }

  function getWorker(onProgress) {
    if (worker) return Promise.resolve(worker);
    if (workerPromise) return workerPromise;
    workerPromise = (async () => {
      const T = await loadScript();
      /* v10.523u: createWorker كان بيعلّق للأبد لو الـworker/core/lang ماجوش (كاش بيتفضّى وقت
         التحديث) — التقرير كان بيقول engine_timeout والمحرك مش موجود. دلوقتي مهلته ٢٠ ثانية
         وبيرجع خطأ واضح، وبنعيد المحاولة مرة واحدة بمهل أطول. */
      const mk = () => T.createWorker('eng', 1, {
        workerPath: 'vendor/tesseract/worker.min.js',
        corePath: 'vendor/tesseract/core.js',
        langPath: 'vendor/tesseract',
        gzip: false,
        logger: (m) => { if (onProgress && m && m.status) onProgress(m); },
        errorHandler: (e) => { console.warn('ocr error', e); }
      });
      const withTimeout = (pr, ms, tag) => Promise.race([
        pr,
        new Promise((_, rej) => setTimeout(() => rej(new Error(tag)), ms))
      ]);
      let w = null;
      /* v10.812 (أمر الرقابة ١:٥٥): مهلة إنشاء الـworker كانت ٢٠ ثانية ومحاولة تانية واحدة.
         على WebKit/جهاز بطيء تحميل ٨ ميجا بيعدي العشرين، فالقراية ترجع صفر وتقول «خلص».
         القاعدة: ٦٠ ثانية للمحاولة، ومحاولة تانية ٦٠، وكل مهلة بتتسجل باسمها. */
      try { w = await withTimeout(mk(), 60000, 'ocr-worker-timeout'); }
      catch (e1) {
        try { console.warn('ocr worker retry', String(e1 && e1.message || e1)); } catch (e) {}
        try { if (window.__ocrLog) window.__ocrLog('ocr_worker_timeout', { attempt: 1 }); } catch (e) {}
        w = await withTimeout(mk(), 60000, 'ocr-worker-timeout-2');
      }
      worker = w;
      await worker.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return worker;
    })().catch((e) => { workerPromise = null; throw e; });
    return workerPromise;
  }

  /* ---------- preprocessing ---------- */
  function toGray(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data;
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 4) {
      const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      d[i] = d[i + 1] = d[i + 2] = g;
      hist[g | 0]++;
    }
    // تمديد التباين بين ٢٪ و٩٨٪
    const total = d.length / 4;
    let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc > total * 0.02) { lo = v; break; } }
    acc = 0;
    for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc > total * 0.02) { hi = v; break; } }
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      let v = ((d[i] - lo) * 255) / span;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      // S-curve خفيف
      v = 255 / (1 + Math.exp(-(v - 128) / 42));
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  function estimateSkew(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const w = canvas.width, h = canvas.height;
    const img = ctx.getImageData(0, 0, w, h).data;
    // نقاط داكنة فقط، على شبكة خفيفة للسرعة
    const pts = [];
    const step = Math.max(1, Math.floor(Math.max(w, h) / 320));
    for (let y = 0; y < h; y += step) {
      for (let x = 0; x < w; x += step) {
        const i = (y * w + x) * 4;
        if (img[i] < 110) pts.push([x, y]);
      }
    }
    if (pts.length < 60) return 0;
    let best = 0, bestVar = -1;
    for (let deg = -10; deg <= 10; deg++) {
      const a = (deg * Math.PI) / 180;
      const sin = Math.sin(a), cos = Math.cos(a);
      const bins = new Int32Array(h + 2);
      for (let k = 0; k < pts.length; k++) {
        const yy = Math.round(-pts[k][0] * sin + pts[k][1] * cos);
        if (yy >= 0 && yy < bins.length) bins[yy]++;
      }
      let mean = 0;
      for (let i = 0; i < bins.length; i++) mean += bins[i];
      mean /= bins.length;
      let varr = 0;
      for (let i = 0; i < bins.length; i++) { const dv = bins[i] - mean; varr += dv * dv; }
      if (varr > bestVar) { bestVar = varr; best = deg; }
    }
    return best;
  }

  function preprocess(canvas, maxTarget) {
    /* v10.731 (مواصفة مجدي ٨:٢٣م): هدف الصورة قبل المحرك — أصغر ضلع ١٥٠٠ بكسل، وممنوع
       تصغير (قرار ٢٥ ديسمبر). قبل كده المقاس كان محسوب من العرض لوحده، فقصّة ٦٠٠×٢٠٠
       كانت بتدخل المحرك على ٤٦٦ بكسل ارتفاع. */
    const cap = maxTarget || 3400;
    const shortSide = Math.min(canvas.width, canvas.height) || 1;
    const longSide = Math.max(canvas.width, canvas.height) || 1;
    const byShort = 1500 / shortSide;
    const byLong = cap / longSide;
    const scale = Math.max(1, Math.min(4, Math.min(byShort, byLong) < 1 ? 1 : Math.min(byShort, byLong)));
    const target = Math.round(canvas.width * scale);
    const work = document.createElement('canvas');
    work.width = Math.round(canvas.width * scale);
    work.height = Math.round(canvas.height * scale);
    const wc = work.getContext('2d', { willReadFrequently: true });
    wc.imageSmoothingEnabled = true;
    wc.imageSmoothingQuality = 'high';
    wc.drawImage(canvas, 0, 0, work.width, work.height);
    toGray(work);
    const skew = estimateSkew(work);
    if (Math.abs(skew) >= 1.5) {
      const rot = document.createElement('canvas');
      rot.width = work.width; rot.height = work.height;
      const rc = rot.getContext('2d');
      rc.fillStyle = '#fff';
      rc.fillRect(0, 0, rot.width, rot.height);
      rc.translate(rot.width / 2, rot.height / 2);
      rc.rotate((-skew * Math.PI) / 180);
      rc.drawImage(work, -work.width / 2, -work.height / 2);
      return { canvas: rot, skew: skew };
    }
    try {
      window.OCR.lastPre = {
        src: [canvas.width, canvas.height], out: [work.width, work.height],
        scale: +scale.toFixed(2), skew: +Number(skew || 0).toFixed(2),
        short: Math.min(work.width, work.height), downscaled: scale < 1
      };
    } catch (e) {}
    return { canvas: work, skew: skew };
  }

  /* ---------- parsing ---------- */
  const BRANDS = /iphone|ipad|galaxy|redmi|infinix|tecno|oppo|vivo|realme|nokia|honor|huawei|pixel|oneplus|poco|motorola|xiaomi|itel|lenovo|samsung|note|pro max|ultra|\bhot\b|\bsmart\b|\bspark\b|\bpop\b|camon|pova|phantom|\bzero\b|\bedge\b|\bneo\b|reno|xperia|moto|nord|magic|blade|axon|lg|velvet/i;
  const COLOURS = [
    ['palm green', 'أخضر'], ['deep blue', 'أزرق'], ['dark blue', 'أزرق'], ['space black', 'أسود'], ['awesome graygreen', 'رمادي'],
    ['titanium', 'تيتانيوم'], ['graphite', 'رمادي'], ['silver', 'فضي'], ['gold', 'ذهبي'],
    ['black', 'أسود'], ['blue', 'أزرق'], ['white', 'أبيض'], ['green', 'أخضر'], ['grey', 'رمادي'],
    ['gray', 'رمادي'], ['purple', 'بنفسجي'], ['red', 'أحمر'], ['pink', 'وردي'], ['orange', 'برتقالي'],
    ['أسود', 'أسود'], ['أزرق', 'أزرق'], ['أبيض', 'أبيض'], ['ذهبي', 'ذهبي'], ['أخضر', 'أخضر'], ['رمادي', 'رمادي'],
    ['yellow', 'أصفر'], ['midnight', 'ميدنايت'], ['marble', 'رخامي'], ['celadon', 'أخضر'],
    ['teal', 'تركواز'], ['mint', 'أخضر نعناعي'], ['navy', 'كحلي'], ['beige', 'بيج'], ['brown', 'بني'],
    ['cream', 'كريمي'], ['violet', 'بنفسجي'], ['lilac', 'بنفسجي'], ['indigo', 'كحلي'], ['olive', 'زيتي'],
    ['rose', 'وردي'], ['sky', 'أزرق فاتح'], ['champagne', 'شمبانيا'], ['platinum', 'بلاتيني'],
    ['bronze', 'برونزي'], ['copper', 'نحاسي'], ['coral', 'مرجاني'], ['peach', 'خوخي'],
    ['turquoise', 'تركواز'], ['aqua', 'تركواز'], ['lavender', 'لافندر'], ['sage', 'سيج'],
    ['burgundy', 'برجندي'], ['starlight', 'ستارلايت'], ['ultramarine', 'أزرق'], ['onyx', 'أسود'],
    ['obsidian', 'أسود'], ['emerald', 'أخضر زمردي'], ['glacier', 'جلاسيير'], ['ocean', 'أزرق'],
    ['forest', 'أخضر'], ['space grey', 'رمادي'], ['space gray', 'رمادي'], ['deep purple', 'بنفسجي'],
    ['awesome graygreen', 'رمادي'], ['awesome blue', 'أزرق'], ['awesome violet', 'بنفسجي'],
    ['awesome white', 'أبيض'], ['awesome navy', 'كحلي'], ['awesome black', 'أسود'],
    ['awesome icyblue', 'أزرق فاتح'], ['icyblue', 'أزرق فاتح'], ['icy blue', 'أزرق فاتح'],
    ['titanium black', 'تيتانيوم'], ['titanium gray', 'تيتانيوم'], ['titanium grey', 'تيتانيوم'],
    ['titanium silver', 'تيتانيوم'], ['titanium blue', 'تيتانيوم']
  ];

  function cleanLine(s) {
    let t = String(s || '');
    t = t.replace(/(\d)\s*\|\s*(?=\d)/g, '$1|');
    return t.replace(/[|•·]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const BAD_WORDS = /\b(usb|lightning|cable|adapter|charger|package|box|card|guide|warranty|recycle|paper|importer|distributor|inc\b|cupertino|contents|included|scan|learn|more|about|support|app|store|visit|www|http|eid|imei|meid|sn\b|serial|model|date|made in|origin|product|designed|california|email|e-mail|website|factory|service|\.com|@)\b/i;
  const NON_LATIN = /[\u0400-\u04FF\u0600-\u06FF\u4E00-\u9FFF\uAC00-\uD7AF]/;

  const BRAND_HEAD = /^(iphone|ipad|apple|galaxy|samsung|redmi|xiaomi|poco|infinix|tecno|itel|oppo|vivo|realme|nokia|honor|huawei|pixel|google|oneplus|motorola|lenovo|hot|smart|spark|pop|camon|pova|phantom|zero|edge|neo|reno|find|magic|nova|xperia|moto|nord|blade|axon|lg|velvet)\b/i;

  const STRICT_BRAND = /iphone|ipad|galaxy|redmi|infinix|tecno|oppo|vivo|realme|nokia|honor|huawei|pixel|oneplus|poco|motorola|xiaomi|itel|lenovo|samsung|\bhot\b|\bsmart\b|\bspark\b|camon|pova|phantom|\bpad\b|\btab\b/i;

  const CODE_TOKEN = /^(?:[A-Z]{2,5}\d{2,5}[A-Z]{0,4}(?:\/[A-Z]{1,3})?|[A-Z]\d{4}|SM-[A-Z0-9]+|RMX\d+|CPH\d+|MF[A-Z0-9]{3,}\/[A-Z])$/i;

  function cleanName(n) {
    let t = String(n || '');
    t = t.replace(/\b(?:mobile|phone|cellphone)\b.*$/i, ' ');
    const words = t.split(/\s+/).filter(Boolean).filter(w => !CODE_TOKEN.test(w) && !/^\d{5,}$/.test(w));
    const brand = words.length ? words[0] : '';
    const rest = words.slice(1).filter(w => {
      if (/^[A-Z]{3,}$/.test(w)) return STRICT_BRAND.test(w);
      if (/^[A-Za-z]{2}$/.test(w)) return true;
      if (/^[A-Za-z]{1,3}\d{1,3}[A-Za-z]?\+?$/.test(w)) return true;
      if (/^\d{1,3}\+$/.test(w)) return true;
      if (/^[A-Z]$/.test(w) && /^\d/.test(words[words.indexOf(w) - 1] || '')) return true;
      return (w.length > 2 && /[A-Za-z]/.test(w)) || /^\d{1,4}$/.test(w) || /^\d{1,2}[A-Za-z]$/.test(w);
    });
    if (!rest.length) return '';
    return (brand + ' ' + rest.join(' ')).replace(/\s{2,}/g, ' ').trim();
  }

  const BOX_FILLER = /\b(comprend|includes|included|earpods|lightning|usb|adapter|adaptateur|cable|câble|batterie|battery|chargeur|charger|contents|contenu|garantie|warranty|notice|manuel|manual)\b/i;
  function nameFromLine(line) {
    if (!line) return '';
    if (NON_LATIN.test(line)) return '';
    if (BAD_WORDS.test(line)) return '';
    if (BOX_FILLER.test(line)) return '';
    if (!BRAND_HEAD.test(line) && !STRICT_BRAND.test(line)) return '';
    const words = line.split(/\s+/).filter(Boolean);
    if (words.length > 7) return '';
    if (!BRANDS.test(line)) return '';
    if (!/\d/.test(line) && !/pro|max|ultra|plus|lite|mini|note|fold|flip|\bse\b|\bair\b|\b5g\b|\b4g\b|\bneo\b|\bprime\b/i.test(line)) return '';
    return cleanName(line.replace(/[^A-Za-z0-9\s\-\+]/g, ' ').replace(/\s+/g, ' ').trim());
  }

  /* رقم التحقق (Luhn) لـ١٤ رقم — بنكمّل بيه IMEI ناقص رقم */
  function luhnCheckDigit(d14) {
    const s = String(d14 || '').replace(/\D/g, '');
    if (s.length !== 14) return null;
    let sum = 0;
    for (let i = 0; i < 14; i++) {
      let n = Number(s[i]);
      if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
    }
    const cd = (10 - (sum % 10)) % 10;
    return cd;
  }

  function luhnOk(d) {
    if (!/^\d{15}$/.test(d)) return false;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let v = d.charCodeAt(14 - i) - 48;
      if (i % 2 === 1) { v *= 2; if (v > 9) v -= 9; }
      sum += v;
    }
    return sum % 10 === 0;
  }

  /* إصلاح أرقام الـOCR: حروف اتقرأت مكان أرقام + مسافات جوه الرقم */
  const DIGIT_FIX = { O: '0', o: '0', Q: '0', D: '0', I: '1', l: '1', i: '1', '|': '1', '!': '1', S: '5', s: '5', B: '8', Z: '2', z: '2', G: '6', b: '6', T: '7', A: '4', E: '3', g: '9', q: '9' };
  function repairDigits(txt) {
    const src = String(txt || '');
    const out = [];
    const lines = src.split(/\n/);
    for (let li = 0; li < lines.length; li++) {
      let L = lines[li];
      L = L.replace(/(\d[\dOoIlSsBbZzGqQAEDT|! ]{6,}\d)/g, (run) => {
        const compact = run.replace(/\s+/g, '');
        if (!/^[\dOoIlSsBbZzGqQAEDT|!]+$/.test(compact)) return run;
        const fixed = compact.replace(/[OoQDIl i|!SsBbZzGbTqA E]/g, (ch) => DIGIT_FIX[ch] !== undefined ? DIGIT_FIX[ch] : ch);
        const digits = fixed.replace(/\D/g, '');
        if (digits.length >= 15) return fixed;
        return run;
      });
      L = L.replace(/[\w|!]{8,}/g, (w) => {
        const digits = (w.match(/\d/g) || []).length;
        if (digits < 5 || digits / w.length < 0.6) return w;
        return w.replace(/[OoQDIl i|!SsBbZzGbTqA E]/g, (ch) => DIGIT_FIX[ch] !== undefined ? DIGIT_FIX[ch] : ch);
      });
      out.push(L);
    }
    return out.join('\n');
  }

  /* أرقام الـIMEI والسيريال من نص الملصق: بنعتمد على الكلمة اللي قبل الرقم (IMEI / IMEI2 / Serial) */
  /* v10.508: تصحيح الحروف اللي الـOCR بيقراها كأرقام — جوه سياق رقمي بس.
     A→4 · O→0 · I/l→1 · S→5 · B→8 · Z→2 · G→6 (والوحدات: AGB→4GB، O4G→4GB). */
  const DIGIT_LIKE = { A: '4', O: '0', o: '0', I: '1', l: '1', S: '5', s: '5', B: '8', Z: '2', z: '2', G: '6', g: '6' };
  function fixNumericToken(tok) {
    const t = String(tok || '');
    if (!t) return t;
    /* v10.523b: توكن فيه وحدة سعة أو كلمة ذاكرة ممنوع يتطبّع — G→6 وB→8 كانوا بيحوّلوا
       «6GB» لـ«668» و«12GB» لـ«1268»، فالرام تطلع ١٢ من العدم والسعة تختفي. */
    if (/^(?:\d{1,4}\s*(?:GB|TB|G|T|G8|T8|GB8|B))$/i.test(t) || /(?:RAM|ROM)/i.test(t)) return t;
    /* v10.523c: السيريال فيه حروف حقيقية — «BOSG1234A5Z» كان بيطلع «80561234A5Z».
       التطبيع بقى للتوكن اللي بيبدأ برقم وحروفه أقل من نصفه (شكل IMEI)، مش لأي توكن فيه رقم. */
    const lettersN = t.replace(/[^A-Za-z]/g, '').length;
    if (!/^\d/.test(t) || lettersN > 4 || lettersN * 2 > t.length) return t;
    const hasDigit = /\d/.test(t);
    const letters = t.replace(/[^A-Za-z]/g, '');
    const allDigitLike = letters.length >= 2 && letters.split('').every((ch) => DIGIT_LIKE[ch]);
    if (!hasDigit && !allDigitLike) return t;              /* كلمة عادية — متلمسهاش */
    return t.replace(/[A-Za-z]/g, (ch) => (DIGIT_LIKE[ch] !== undefined ? DIGIT_LIKE[ch] : ch));
  }
  /* الوحدات اللي بتطلع مشوّهة: AGB / AGBR / O4G / 4G → GB أو 4GB */
  function fixUnits(s) {
    return String(s || '')
      .replace(/\b(?:AGB|A6B|4GB|AGBR)\b/gi, '4GB')
      .replace(/\bO4G\b/gi, '4GB')
      .replace(/\b4G\b/g, '4GB')
      .replace(/(\d{2,4})\s*G8\b/g, '$1GB')
      .replace(/(\d{2,4})\s*GB?\s*R4M\b/g, '$1GB RAM')
      .replace(/\bGB\b/g, 'GB');
  }
  function normNumericText(s) {
    return fixUnits(String(s || '').split(/(\s+)/).map(fixNumericToken).join(''));
  }
  function extractIds(lines) {
    const out = { imei1: '', imei2: '', serial: '', labeled: false };
    /* v10.668: السطور اللي لافتتها SN/Serial — أي رقم فيها سيريال، وممنوع يتحوّل IMEI
       حتى لو طوله ١٥ وشكله زي IMEI. ده اللي كان بيودّي سيريال Note 60 في خانة IMEI. */
    const snLines = new Set();
    try {
      lines.forEach((L) => {
        const t = String(L || '');
        if (/(^|[^A-Z])(S\s*[\/1I|]\s*N|SN|SERIAL)\s*[:：.#\-]?/i.test(t) && !/IMEI/i.test(t)) snLines.add(t);
      });
    } catch (e) {}
    const joined = lines.join('\n');
    let flat = joined;
    // ضوضاء شائعة جوه الأرقام: < بدل 4 و | بدل 1 (بس لما تكون بين رقمين)
    // رقم مقسوم بفواصل (مسافة/نقطة/شرطة): 35.3459350242385 أو 353230610242 386
    flat = flat.replace(/\d(?:[ .\-]\d){14}/g, (m) => m.replace(/[ .\-]/g, ''));
    // علامات غريبة جوه الرقم (زي 88954706884<4): بنحوّلها لرقم بدل ما نشيلها
    flat = flat.replace(/(\d)[<‹«≤](?=\d)/g, '$14').replace(/(\d)[>›»](?=\d)/g, '$17');
    flat = flat.replace(/(\d)[|Il](?=\d)/g, '$11');
    /* v10.508: تطبيع الحروف الشبيهة بالأرقام جوه التوكنات الرقمية قبل فحص Luhn —
       نفس تشويش الـOCR بيضرب الـIMEI والسيريال كمان */
    flat = flat.split(/\s+/).map(fixNumericToken).join(' ');
    // أرقام اتقسمت بمسافة جوه نفس الرقم (35039680455957 6) — بنلزقها لو الناتج ١٥ رقم
    // v10.265: اللزق جوه السطر الواحد بس — الرقم اللي في السطر اللي بعده رقم تاني مش تكملة
    flat = flat.split('\n').map((line) => line.replace(/(\d)[ ]{1,3}(?=\d)/g, (mm, d, off, all) => {
      let i = off;
      while (i > 0 && /\d/.test(all[i - 1])) i--;
      let j = off;
      while (j < all.length && /[\d ]/.test(all[j])) j++;
      const run = all.slice(i, j).replace(/\s+/g, '');
      return run.length === 15 ? d : mm;
    })).join('\n');
    /* v10.280: رقم IMEI اتقرا ١٤ رقم (الـOCR أسقط رقم) — نكمّل رقم التحقق لو طلع صحيح */
    try {
      flat = flat.replace(/(IME[I1!lT]?\s*[12]?\s*[:.\-]?\s*)(\d{14})(?!\d)/gi, (m, pre, d14) => {
        const chk = luhnCheckDigit(d14);
        return chk == null ? m : pre + d14 + String(chk);
      });
    } catch (e) {}
    /* v10.281: تصحيح حروف جوه رقم IMEI مقروء غلط (S→5, O→0, B→8, l→1) — بشرط Luhn */
    try {
      flat = flat.replace(/((?:IMEI|MEID|[I1lWw|]M[E3e][I1l!|T]?)[\s.):\-]*[12]?[\s.):\-]*)([0-9A-Za-z]{15})(?!\d)/gi, (m, pre, body) => {
        if (/^\d+$/.test(body)) return m;
        const dg = body.replace(/[OoQD]/g, '0').replace(/[Il|!]/g, '1').replace(/[Zz]/g, '2').replace(/[Ss]/g, '5').replace(/[Bb]/g, '8').replace(/[Gg]/g, '6').replace(/[Tt]/g, '7').replace(/[Aa]/g, '4');
        return (/^\d{15}$/.test(dg) && luhnOk(dg)) ? pre + dg : m;
      });
      flat = flat.replace(/((?:IMEI|MEID|[I1lWw|]M[E3e][I1l!|T]?)[\s.):\-]*[12]?[\s.):\-]*)([0-9A-Za-z]{14})(?!\d)/gi, (m, pre, body) => {
        const dg = body.replace(/[OoQD]/g, '0').replace(/[Il|!]/g, '1').replace(/[Zz]/g, '2').replace(/[Ss]/g, '5').replace(/[Bb]/g, '8').replace(/[Gg]/g, '6').replace(/[Tt]/g, '7').replace(/[Aa]/g, '4');
        if (!/^\d{14}$/.test(dg)) return m;
        const chk = luhnCheckDigit(dg);
        return chk == null ? m : pre + dg + String(chk);
      });
    } catch (e) {}
    /* v10.281: كلمة IMEI نفسها بتتقرا غلط (WME / lMEI / 1MEI) — نفس الخانات */
    /* v10.288: «IMEI/MEID» من غير رقم = خانة ١ (ملصقات آبل)، و«IMEI2» = خانة ٢ */
    const LAB1 = /(?:IME[I1!lWw]?\s*\/\s*ME[I1!l]?D?)|(?:IMEI|MEID|[I1lWw|]M[E3e][I1l!|T]?)\s*[.):\-]*\s*(?:1|A)\b/;
    const LAB2 = /(?:IMEI|MEID|[I1lWw|]M[E3e][I1l!|T]?)\s*[.):\-]*\s*(?:2|B)\b/;
    const found = [];
    const re = /\d{15,}/g;
    let m;
    while ((m = re.exec(flat))) {
      const run = m[0];
      if (run.length !== 15) continue;
      const v = run;
      const before = flat.slice(Math.max(0, m.index - 60), m.index).toUpperCase();
      const after = flat.slice(m.index + 15, m.index + 40).toUpperCase();
      let slot = '';
      /* v10.288: اللافتة الأقرب للرقم هي الصح — مش أي لافتة في آخر ٦٠ حرف */
      const near = before.slice(-42);
      if (LAB2.test(near)) slot = 'imei2';
      else if (LAB1.test(near)) slot = 'imei1';
      else if (LAB2.test(before)) slot = 'imei2';
      else if (LAB1.test(before)) slot = 'imei1';
      else if (LAB2.test(after)) slot = 'imei1'; // الرقم اللي بعده IMEI2 يبقى الأول
      const pref = /^(35|86|49|01)/.test(v);
      if (!pref && !luhnOk(v)) continue;
      /* v10.668: الرقم اللي على سطر لافتته SN/Serial سيريال — مش IMEI، مهما كان شكله */
      try {
        const lineStart = flat.lastIndexOf('\n', m.index) + 1;
        const lineEnd = flat.indexOf('\n', m.index);
        const lineTxt = flat.slice(lineStart, lineEnd < 0 ? flat.length : lineEnd);
        if (snLines.has(lineTxt) && !/IMEI/i.test(lineTxt)) {
          out.serialFromSnLine = lineTxt.slice(0, 60);
          continue;
        }
      } catch (e) {}
      found.push({ v: v, slot: slot, luhn: luhnOk(v), idx: m.index });
    }
    /* v10.281: التعيين حسب موضع النص على الملصق — اللي جنبه «IMEI 1» ياخد خانة ١،
       واللي جنبه «IMEI 2» ياخد خانة ٢، والباقي بالترتيب (أول رقم → ١، التاني → ٢).
       رقم واحد بس من غير لافتة = ملتبس، مايتحطّش في خانة غلط. */
    const all = found.slice();
    const byPos = all.slice().sort((a, b) => a.idx - b.idx);
    const hinted1 = byPos.filter((x) => x.slot === 'imei1');
    const hinted2 = byPos.filter((x) => x.slot === 'imei2');
    const take = (arr) => { const ok = arr.filter((x) => x.luhn); return (ok.length ? ok : arr)[0]; };
    if (hinted1.length) out.imei1 = take(hinted1).v;
    if (hinted2.length) out.imei2 = take(hinted2).v;
    if (out.imei1 && out.imei1 === out.imei2) out.imei2 = '';
    const free = [];
    byPos.forEach((x) => {
      if (x.slot) return;
      if (x.v === out.imei1 || x.v === out.imei2) return;
      if (free.some((y) => y.v === x.v)) return;
      free.push(x);
    });
    if (free.length >= 2) {
      /* v10.353: التعيين بالترتيب الموضعي — اللي فوق = IMEI 1، واللي تحته = IMEI 2،
         ومن غير Luhn في التعيين (Luhn كان بيقلب الخانتين على ملصقات إنفينكس) */
      if (!out.imei1) out.imei1 = free[0].v;
      const rest2 = free.filter((x) => x.v !== out.imei1);
      if (!out.imei2 && rest2.length) out.imei2 = rest2[0].v;
      /* v10.356: رقمين سليمين من غير لافتة صريحة = الترتيب مش مضمون (ملصقات آبل بتطبع
         IMEI2 قبل IMEI) → الخانتين «مش متأكد» لحد ما المستخدم يأكد، مش تبديل صامت */
      try {
        if (!out.explicit && out.imei1 && out.imei2 && luhnOk(out.imei1) && luhnOk(out.imei2)) out.orderUnsure = true;
      } catch (e) {}
    } else if (free.length === 1) {
      if (!out.imei1 && !out.imei2) out.ambiguous = free[0].v;
      else if (!out.imei1) out.imei1 = free[0].v;
      else if (!out.imei2) out.imei2 = free[0].v;
    }
    if (out.ambiguous) out.pool = [out.ambiguous];
    /* v10.281: وجود لافتة IMEI مقروءة كفاية لإننا نعتبره ملصق — مش لازم الخانتين مليانين */
    out.labeled = !!(out.imei1 || out.imei2 || hinted1.length || hinted2.length) && (hinted1.length > 0 || hinted2.length > 0 || !!out.imei1 || !!out.imei2);
    /* v10.295: لافتة صريحة برقم (IMEI 1 / IMEI 2) — مش مجرد ترتيب */
    out.explicit = !!(hinted1.length && hinted2.length);
    if (out.imei1 && out.imei2 && out.imei1 === out.imei2) { out.imei2 = ''; out.imei2dup = true; }
    const good = all.filter((x) => x.luhn);

    /* احتياطي أخير: أي سطر فيه IMEI → نشيل كل حاجة مش رقم، ولو طلع ١٥ رقم سليم ناخده.
       v10.281: بنجمعهم الأول وبعدين نعيّن بالترتيب — رقم واحد ملتبس مايتحطّش في خانة ١ */
    if (!out.imei1 || !out.imei2) {
      const fb = [];
      for (let i = 0; i < lines.length; i++) {
        const L = lines[i];
        if (!/IME/i.test(L)) continue;
        let after = L.replace(/^.*?IME[I1!l]?\s*[12]?\s*[:.\-]?/i, '');
        after = after.replace(/B/g, '8').replace(/O/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/Z/g, '2').replace(/G/g, '6').replace(/Q/g, '0');
        const digs = after.replace(/\D/g, '');
        if (digs.length !== 15 || !luhnOk(digs)) continue;
        if (digs === out.imei1 || digs === out.imei2) continue;
        if (fb.indexOf(digs) >= 0) continue;
        fb.push(digs);
      }
      if (fb.length >= 2) {
        if (!out.imei1) out.imei1 = fb[0];
        if (!out.imei2) { const o = fb.filter((v) => v !== out.imei1); if (o.length) out.imei2 = o[0]; }
      } else if (fb.length === 1) {
        if (!out.imei1 && !out.imei2) out.ambiguous = fb[0];
        else if (!out.imei1) out.imei1 = fb[0];
        else if (!out.imei2) out.imei2 = fb[0];
      }
      if (out.ambiguous) out.pool = [out.ambiguous];
    }

    /* v10.668 (بلاغ الفرز ٣:٢٥ — ١٠ صور Note 60 سيريال فاضي): المفتاح كان بيدوّر على
       «S/N» بس. بقى يقبل SN · S/N · Serial · Serial No · Serial Number · Serial# ·
       والنقطتين العادية والصينية (：). والسيريال الرقمي بالكامل مسموح — التسمية تغلب
       على شكل الرقم (رقم ١٥–١٦ تحت لافتة SN سيريال، مش IMEI). */
    /* v10.668b (صور Note 60 حقيقية): الـOCR بيقرا النقطتين كـ `’` أو `.` أو `”` —
       والقيمة بتيجي ملزوقة أو بعد مسافات. الفواصل بقت تشمل علامات الاقتباس كلها. */
    const serialLine = /(?:\bSERIAL\s*(?:NO|NUMBER|NUM)?\b|\bSER[I1]AL\b|\bSER\s*NO\b|S\s*[\/1I|]\s*N\b|\bS\s*[N5]\b|\bSN\b)\s*(?:NO|NUMBER|NUM|#)?\s*[:：.,\-–’'"”`]{0,3}\s*([A-Z0-9][A-Z0-9\-\/ ]{6,19})/i;
    const serialWord = /serial|s\s*[\/1I|]\s*n\b|\bsn\b/i;
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (!serialWord.test(L)) continue;
      const Ljoin = L.replace(/(\d)\s+(?=\d)/g, '$1');
      let sm = serialLine.exec(L) || serialLine.exec(Ljoin);
      let val = sm ? sm[1] : '';
      /* v10.638 (تشخيص n3): السطر اللي طلع منه السيريال كان
         «SN.-A5 /6RDRWHE-A £ Awesome Navv …» — قراية ملخبطة لسطر الموديل/SKU،
         والـ«SN» في أولها خلّى الـparse يعتبرها سيريال. القاعدة:
         قيمة فيها مسافة أو جنبها اسم تجاري/لون = مش سيريال. */
      if (val && /\s/.test(String(val).trim())) val = '';
      if (/awesome|navy|black|white|blue|green|silver|gold|grey|gray|purple|titanium|graphite|lavender|mint|\bnavy\b/i.test(String(L))) val = '';
      if (!val && lines[i + 1] && /^[A-Z0-9]{8,16}$/i.test(lines[i + 1].replace(/\s/g, ''))) {
        val = lines[i + 1].replace(/\s/g, '');
      }
      const rawVal = String(val || '').replace(/\s+/g, '').toUpperCase();
      /* v10.288: رقم بارت آبل AA826-07380-B مش سيريال */
      if (/^[A-Z]{1,3}\d{3,4}-[A-Z0-9]{3,}$/i.test(rawVal)) continue;
      val = rawVal.replace(/[^A-Z0-9\/]/gi, '');
      if (val.length < 8 || val.length > 20) continue;
      if (/^SM-|^MF[A-Z0-9]{3}\//.test(val)) continue;
      /* v10.638 (أمر مجدي ١١:٠٧): السيريال مايتاخدش من سطر موديل/SKU.
         n3: السيريال طلع A56RDRWHEA — تحريف لتوكِن الموديل SM-A576BDBWMEA.
         القاعدة: مفيش سطر S/N صريح ⇒ الخانة تفضل فاضية، مفيش تخمين. */
      if (/model|موديل/i.test(String(L)) || /DBWMEA/i.test(val) || /^SM[A-Z]?\d{3}/i.test(val)) continue;
      if (val === out.imei1 || val === out.imei2) continue;
      /* v10.271: Part No بتاع آبل (AA826-07380) مش سيريال، وأي كود بشرطة+أرقام قطع نتجاهله */
      if (/^[A-Z]{1,3}\d{3,4}-[A-Z0-9]{4,}$/i.test(val)) continue;
      if (/^(ML|MK|MN|MP|MQ|MR|MT|MU|MV|MW|MX|MY)[A-Z0-9]{2}\/A$/i.test(val)) continue;
      if (!/[A-Z]/.test(val) && !/\bsn\b|serial|s\/n/i.test(L)) continue;
      /* v10.281: في خط الملصق الرقم 8 بيتقرا B و0 بيتقرا O و1 بيتقرا I. بنصلّح
         السلاسل المتصلة (حرفين أو أكتر) بس — الحرف المفرد بيسيب زي ما هو */
      if (/^[A-Z0-9]{11,12}$/.test(val) && /[BOIQSZG]{2,}/.test(val)) {
        const D = { B: '8', O: '0', I: '1', Q: '0', S: '5', Z: '2', G: '6' };
        const fixed = val.replace(/[BOIQSZG]{2,}/g, (run) => run.replace(/./g, (ch) => D[ch] || ch));
        /* v10.638: البدائل دي بتغيّر القيمة المقروءة بقاعدة — و003 سيريالها الحقيقي
           فيه Q (FH7T674Q51) والتحويل Q→0 كتب قيمة غلط. القاعدة الجديدة:
           القيمة تفضل زي ما اتقرت، وتتعلّم «مش متأكد» بدل ما تتحوّل. */
        if (/^[A-Z0-9]{11,12}$/.test(fixed) && /[0-9]/.test(fixed)) { out.serialUnsure = true; out.serialAmbiguous = val; }
      }
      /* v10.281: سيريال أغلبه أرقام واتزقّت فيه حروف زيادة → ناخد أطول سلسلة أرقام */
      try {
        const runs = String(val).match(/\d{13,}/g);
        if (runs && runs.length && runs[0].length >= 13) {
          const digits = String(val).replace(/[^0-9]/g, '');
          if (digits.length >= 13 && digits.length <= 20) val = digits;
        }
      } catch (e) {}
      /* v10.353: السيريال = أطول سلسلة [A-Z0-9/] في سطر السيريال نفسه (والسطر اللي بعده)،
         بنقف عند أول حرف مش منها — مش بنقصّ عند «/» ولا عند مسافة */
      try {
        const pool = (String(L) + ' ' + String(lines[i + 1] || '')).toUpperCase()
          .replace(/(\d)\s+(?=\d)/g, '$1');   /* رقم اتقسم بمسافة → نلزقه */
        const runs = pool.match(/[A-Z0-9\/]{8,24}/g) || [];
        const cands = runs.filter((r) => {
          if (r === out.imei1 || r === out.imei2) return false;
          if (/^\d{13,14}$/.test(r)) return false;                    /* باركود EAN */
          if (/^\d{15}$/.test(r)) return false;                        /* IMEI */
          if (/^\d+$/.test(r) && r.length < 15) return false;
          if (/^SM-|^MF[A-Z0-9]{3}\//.test(r)) return false;            /* كود موديل */
          if (/SERIAL|SERIA1|SER1AL|NUMBER/.test(r)) return false;
          return true;
        }).sort((a, b) => b.length - a.length);
        if (cands.length && cands[0].length > String(val || '').length) val = cands[0];
      } catch (e) {}
      /* v10.327: القيمة اتقصّت عند «/» أو مسافة؟ بناخد أطول run من [A-Z0-9/] في النص
         بيبدأ بنفس أول ٦ حروف — نفس علة «16244/094» و«…57PA» */
      try {
        const core = String(val).replace(/[^A-Z0-9]/g, '');
        if (core.length >= 6) {
          const head = core.slice(0, 6);
          const re2 = /[A-Z0-9][A-Z0-9\/]{5,23}/g;
          let mm2, best = val;
          while ((mm2 = re2.exec(flat))) {
            const cand = mm2[0].replace(/\/+$/, '');
            const cc = cand.replace(/[^A-Z0-9]/g, '');
            if (cc.indexOf(head) !== 0) continue;
            if (cand.length > best.length) best = cand;
          }
          if (best.length > val.length && best.length <= 22) val = best;
        }
      } catch (e) {}
      /* v10.668b: لو الـregex الرسمي فشل (لافتة مشوّشة زي `5N’`)، بناخد أطول سلسلة
         أرقام/حروف بعد لافتة SN في نفس السطر — القيمة الرقمية ١٤–١٧ رقم مقبولة كسيريال
         لأن اللافتة تغلب على الشكل. */
      if (!val) {
        try {
          const m2 = /(?:^|[^A-Z])(?:S\s*[N5]|S\s*[\/1I|]\s*N|SERIAL)\s*(?:NO|NUMBER)?\s*[^A-Z0-9]{0,4}([A-Z0-9]{8,20})/i.exec(String(L));
          if (m2) {
            const cand = m2[1].toUpperCase();
            if (!/^SM-|^MF[A-Z0-9]{3}/.test(cand) && cand !== out.imei1 && cand !== out.imei2) val = cand;
          }
        } catch (e) {}
      }
      out.serial = val;
      /* v10.638: مصدر القيمة — السطر اللي اتبنت منه، عشان نعرف السيريال جاي من فين */
      out.serialSrc = String(L).slice(0, 70);
      /* v10.638 (أمر مجدي ١١:١٧): كلاس «متأكد» مايتحسبش من إن الـparse لقى سطر.
         السيريال لازم يكون جاي من سطر فيه S/N صريح — مش من سطر SKU أو موديل. */
      out.serialFromSn = serialWord.test(String(L)) && !/model|موديل/i.test(String(L));
      break;
    }
    return out;
  }

  function parse(text) {
    const raw = String(text || '');
    const lines = raw.split(/\n+/).map(cleanLine).filter(Boolean);
    const all = lines.join(' | ');
    const out = { name: '', model: '', storage: '', ram: '', colour: '', line: '', imei1: '', imei2: '', serial: '', labeled: false };
    let ids = extractIds(lines);
    if (!ids.imei1 || !ids.imei2 || !ids.serial) {
      const fixedLines = repairDigits(raw).split(/\n+/).map(cleanLine).filter(Boolean);
      const ids2 = extractIds(fixedLines);
      if (!ids.imei1 && ids2.imei1) ids.imei1 = ids2.imei1;
      if (!ids.imei2 && ids2.imei2) ids.imei2 = ids2.imei2;
      if (!ids.serial && ids2.serial) ids.serial = ids2.serial;
      if (ids2.labeled && ids.imei1 && ids.imei2) ids.labeled = true;
    }
    if (ids.serial && /\dO[A-Z]{2}/.test(ids.serial)) {
      const alt = ids.serial.replace(/(\d)O(?=[A-Z]{2})/, '$1');
      if (alt.length >= 10) ids.serial = alt;
    }
    out.imei1 = ids.imei1; out.imei2 = ids.imei2; out.serial = ids.serial; out.labeled = !!ids.labeled;
    if (ids.serialSrc) out.serialSrc = ids.serialSrc;
    out.serialFromSn = !!ids.serialFromSn;
    /* v10.523c: سيريال اتصلّح حروفه لأرقام = «مش متأكد» — التصليح بيدوس على سيريال حقيقي فيه حروف */
    if (ids.serialUnsure) out.serialUnsure = true;
    if (ids.orderUnsure) out.orderUnsure = true;

    const spaced = lines.join('  ');
    /* v10.510: ستيكر المتجر الأبيض بيتقرا أوضح من الملصق المطبوع، فبياخد مكانه في المطابقة.
       أي سطر فيه سعر بكسور، أو باركود متجر طويل، أو @/% = سطر ستيكر وميتقراش للسعة واللون. */
    const STICKER_LINE = /(\d+[.,]\d{2})|(?:^|\s)\d{12,14}(?:\s|$)|@|%/;
    const cleanLines = lines.filter((L) => !STICKER_LINE.test(String(L || '')));
    const spacedClean = cleanLines.length ? cleanLines.join('  ') : spaced;
    /* v10.508: النص الرقمي بيتطبّع قبل أي مطابقة (AGB → 4GB، O4G → 4GB، S→5 ...) */
    const upRaw = spacedClean.toUpperCase();
    const up = normNumericText(upRaw);
    let ram = '', storage = '';
    const num = (x) => String(x || '').replace(/[^\d]/g, '');
    // RAM مكتوب صريح
    const ramPats = [
      /(\d{1,2})\s*(?:GB|G)\s*(?:OF\s*)?(?:RAM|رام)/,
      /(?:RAM|رام)\s*[:：=]?\s*(\d{1,2})\s*(?:GB|G)?/,
      /(\d{1,2})\s*(?:GB|G)\s*(?:EXTENDED|ممتد)/
    ];
    for (let k = 0; k < ramPats.length; k++) { const r = ramPats[k].exec(up); if (r) { ram = num(r[1]); break; } }
    // التخزين مكتوب صريح
    const romPats = [
      /(?:ROM|STORAGE|MEMORY|ذاكرة|تخزين)\s*[:：=]?\s*(\d{2,4})\s*(GB|TB)?/,
      /(\d{2,4})\s*(GB|TB)\s*(?:ROM|STORAGE|MEMORY|ذاكرة|تخزين)/
    ];
    for (let k = 0; k < romPats.length; k++) {
      const r = romPats[k].exec(up);
      if (r) { storage = num(r[1]) + (/TB/i.test(r[0]) ? 'TB' : ''); break; }
    }
    // ٦+١٢٨ أو ١٢٨+٦ بالجمع
    if (!ram || !storage) {
      const sum = /(\d{1,4})\s*(?:GB|G)?\s*\+\s*(\d{1,4})\s*(?:GB|G)\b/.exec(up);
      if (sum) {
        const a = Number(sum[1]), b = Number(sum[2]);
        const small = Math.min(a, b), big = Math.max(a, b);
        if (small <= 24 && big >= 32) { ram = ram || String(small); storage = storage || String(big); }
      }
    }
    /* v10.667 (REG-408): «4GB | 64GB» — توكنين مفصولين بـ| أو / أو - (علبة 004).
       القاعدة: الأصغر رام والأكبر سعة لما السعة ≥ 32. */
    let __srCombined = '';
    if (!ram || !storage) {
      const comb = /(\d{1,4})\s*(GB|TB)\s*[|/\-–]\s*(\d{1,4})\s*(GB|TB)/i.exec(up);
      if (comb) {
        let a = Number(comb[1]), b = Number(comb[3]);
        if (/TB/i.test(comb[2])) a *= 1024;
        if (/TB/i.test(comb[4])) b *= 1024;
        const small = Math.min(a, b), big = Math.max(a, b);
        if (small <= 24 && big >= 32) {
          ram = ram || String(small);
          storage = storage || String(big);
          __srCombined = String(comb[0]).slice(0, 24);
        }
      }
    }
    // 8GB 256GB (لما خط الـ| يتشال في القراءة)
    if (!ram || !storage) {
      const adj = /(\d{1,2})\s*GB\s+(\d{2,4})\s*GB\b/.exec(up) || /(\d{2,4})\s*GB\s+(\d{1,2})\s*GB\b/.exec(up);
      if (adj) {
        const a = Number(adj[1]), b = Number(adj[2]);
        const small = Math.min(a, b), big = Math.max(a, b);
        if (small <= 24 && big >= 32) { ram = ram || String(small); storage = storage || String(big); }
      }
    }
    // 256+8 K (إنفينكس: التخزين الأول وبعده الرام)
    if (!ram || !storage) {
      const ksum = /(\d{2,4})\s*\+\s*(\d{1,2})\s*K\b/i.exec(up);
      if (ksum) { storage = storage || num(ksum[1]); ram = ram || num(ksum[2]); }
    }
    /* v10.510: الشكل المطبوع الحقيقي على ملصق إنفينكس: «64+4» / «128+4» / «256+8» (+ «8h») */
    if (!ram || !storage) {
      const pl = /(\d{2,4})\s*[+t]\s*(\d{1,2})(?:\s*8h)?/i.exec(up);
      if (pl) {
        const st = Number(pl[1]), rm = Number(pl[2]);
        if (st >= 32 && rm >= 1 && rm <= 24 && rm < st) { storage = storage || String(st); ram = ram || String(rm); }
      }
    }
    /* v10.510: الرام لوحدها «8h» — بنسجّلها حتى لو التخزين مش موجود */
    if (!ram) {
      const rh = /\b(\d{1,2})\s*h\b/i.exec(up);
      if (rh) { const rm = Number(rh[1]); if (rm >= 1 && rm <= 24) ram = String(rm); }
    }
    /* v10.501: شكل إنفينكس المطبوع على العلبة: «64GB 4B» / «128GB 4B» / «256GB 8B»
       التخزين الأول وبعده الرام بحرف B — ده كان بيطلع صفر في كل علب إنفينكس */
    if (!ram || !storage) {
      const ib = /(\d{2,4})\s*GB\s*[+\s]\s*(\d{1,2})\s*B\b(?!\s*GB)/i.exec(up);
      if (ib) {
        const st = Number(ib[1]), rm = Number(ib[2]);
        if (st >= 32 && rm >= 1 && rm <= 24 && rm < st) { storage = storage || String(st); ram = ram || String(rm); }
      }
    }
    // 128|6 أو 128/6 (التخزين الأول وبعده الرام)
    if (!ram || !storage) {
      const bar = /(\d{2,4})\s*GB\s*[|\/]\s*(\d{1,2})\s*GB\b/.exec(up);
      if (bar) { storage = storage || num(bar[1]); ram = ram || num(bar[2]); }
      const bar2 = /(\d{1,2})\s*GB\s*[|\/]\s*(\d{2,4})\s*GB\b/.exec(up);
      if (bar2 && (!ram || !storage)) { ram = ram || num(bar2[1]); storage = storage || num(bar2[2]); }
    }
    /* v10.288: «8GB 25608» — المساحة اتقرت 256GB+H حروف غلط: ناخد 128/256/512/1024 بعد الرام */
    if (!storage) {
      const garb = /(\d{1,2})\s*GB\s*[|\/\s]\s*(64|128|256|512|1024)\d{0,2}\b/i.exec(up);
      if (garb) {
        const a2 = parseInt(garb[1], 10), b2 = parseInt(garb[2], 10);
        if (a2 >= 2 && a2 <= 32 && b2 >= 32) { ram = a2; storage = b2; }
      }
    }
    // أي فاصل بين رقمين GB (| أو I أو / أو شرطة أو مسافة) — أول رقم رام والتاني مساحة
    if (!ram || !storage) {
      const anySep = /(\d{1,4})\s*GB\s*[^A-Za-z0-9]{1,4}\s*(\d{1,4})\s*GB\b/i.exec(up);
      if (anySep) {
        const a = Number(anySep[1]), b = Number(anySep[2]);
        const small = Math.min(a, b), big = Math.max(a, b);
        if (small <= 24 && big >= 32) { ram = ram || String(small); storage = storage || String(big); }
      }
    }
    // RAM مكتوبة لوحدها والتخزين لوحده
    if (!ram || !storage) {
      const ramOnly = /RAM\s*[:=]?\s*(\d{1,2})\s*GB/i.exec(up) || /(\d{1,2})\s*GB\s*RAM/i.exec(up);
      const stoOnly = /(?:STORAGE|ROM|MEMORY)\s*[:=]?\s*(\d{2,4})\s*GB/i.exec(up);
      if (ramOnly) ram = ram || ramOnly[1];
      if (stoOnly) storage = storage || stoOnly[1];
    }
    if (!storage) {
      const sizes = [];
      const re = /(\d{2,4})\s*(GB|TB)\b/gi;
      let m2;
      while ((m2 = re.exec(spaced))) sizes.push([m2[1], m2[2].toUpperCase()]);
      if (sizes.length === 1) storage = sizes[0][0];
      else if (sizes.length >= 2) {
        const nums = sizes.map(x => Number(x[0]) * (x[1] === 'TB' ? 1024 : 1));
        const maxI = nums.indexOf(Math.max.apply(null, nums));
        storage = sizes[maxI][0] + (sizes[maxI][1] === 'TB' ? 'TB' : '');
        for (let k = 0; k < sizes.length; k++) {
          if (k !== maxI && nums[k] <= 24) { ram = ram || sizes[k][0]; break; }
        }
      }
    }
    const SIZES = [8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
    storage = String(storage || '').replace(/TB$/i, '');
    /* v10.512: قايمة مسموحة صريحة — رقم غلط بيتسجل كحقيقة أسوأ من خانة فاضية.
       الرام: 2/3/4/6/8/12/16/24 · التخزين: 32/64/128/256/512/1024. أي حاجة تانية = مراجعة. */
    const RAM_OK = [2, 3, 4, 6, 8, 12, 16, 24];
    const STO_OK = [32, 64, 128, 256, 512, 1024];
    if (storage && STO_OK.indexOf(Number(storage)) < 0) { out.storageReview = String(storage); storage = ''; }
    if (ram && RAM_OK.indexOf(Number(ram)) < 0) { out.ramReview = String(ram); ram = ''; }
    if (ram && storage && Number(ram) >= Number(storage)) { out.ramReview = String(ram); ram = ''; }
    if (!storage && SIZES.indexOf(Number(storage)) < 0) storage = '';
    if (ram && storage && Number(ram) >= Number(storage)) { ram = ''; }
    if (storage) out.storage = storage;
    if (ram) out.ram = ram;
    if (__srCombined) out.srCombined = { raw: __srCombined, ram: String(ram || ''), storage: String(storage || '') };
    /* v10.289: آيفون مالوش رام مطبوع، وأي رقم بارت AA###-##### مش موديل */
    try {
      if (/iphone|ipad|apple/i.test(String(out.name || '') + ' ' + String(raw || ''))) out.ram = '';
      if (out.model && /^[A-Z]{1,3}\d{3,4}-?\d{3,}$/i.test(String(out.model).replace(/\s/g, ''))) out.model = '';

    } catch (e) {}
    /* v10.288: مفيش اسم سوقي؟ «OPPO CPH2831» من الماركة + الكود المقروء */
    try {
      /* اسم = ماركة لوحدها؟ نكمّلها بالكود */
      if (out.name && out.model && /^(OPPO|VIVO|REALME|INFINIX|TECNO|HONOR|HUAWEI|NOKIA|MOTOROLA|ONEPLUS|XIAOMI|POCO|ITEL)$/i.test(out.name.trim())) {
        out.name = out.name.trim() + ' ' + out.model;
      }
      if (!out.name && out.model) {
        const up2 = raw.toUpperCase();
        const BR = [['OPPO', /\bOPPO\b/], ['realme', /\bREALME\b/], ['Infinix', /\bINFINIX\b/], ['TECNO', /\bTECNO\b/],
          ['vivo', /\bVIVO\b/], ['HONOR', /\bHONOR\b/], ['HUAWEI', /\bHUAWEI\b/], ['Nokia', /\bNOKIA\b/],
          ['Motorola', /\bMOTOROLA\b/], ['OnePlus', /\bONEPLUS\b/], ['Xiaomi', /\bXIAOMI\b/], ['POCO', /\bPOCO\b/]];
        for (let i = 0; i < BR.length; i++) {
          if (BR[i][1].test(up2)) { out.name = BR[i][0] + ' ' + out.model; break; }
        }
      }
    } catch (e) {}

    const low = all.toLowerCase().replace(/bluetooth/g, ' ');
    for (let i = 0; i < COLOURS.length; i++) {
      const key = COLOURS[i][0];
      const re2 = new RegExp('(^|[^a-z])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z])', 'i');
      if (re2.test(low)) { out.colour = COLOURS[i][1]; break; }
    }
    // لو مفيش مطابقة بالظبط: ندوّر على أقرب كلمة (حرف زيادة/ناقص أو i بدل l)
    if (!out.colour) {
      const tokens = low.split(/[^a-z\u0600-\u06ff]+/).filter(t => t.length >= 4);
      const near = (a, b) => {
        if (a === b) return true;
        if (Math.abs(a.length - b.length) > 1) return false;
        const norm = (x) => x.replace(/(.)\1+/g, '$1').replace(/i/g, 'l');
        if (norm(a) === norm(b)) return true;
        let i = 0, j = 0, diff = 0;
        while (i < a.length && j < b.length) {
          if (a[i] === b[j]) { i++; j++; continue; }
          if (++diff > 1) return false;
          if (a.length > b.length) i++;
          else if (b.length > a.length) j++;
          else { i++; j++; }
        }
        return diff + (a.length - i) + (b.length - j) <= 1;
      };
      for (let i = 0; i < COLOURS.length && !out.colour; i++) {
        const key = COLOURS[i][0];
        if (!/^[a-z ]+$/.test(key)) continue;
        for (let t = 0; t < tokens.length; t++) {
          if (near(tokens[t], key)) { out.colour = COLOURS[i][1]; break; }
        }
      }
    }

    const modelRe = /(?:MODEL|MODE1|M0DEL|الموديل)\s*(?:CODE|NO\.?|NUMBER)?\s*[:：]?\s*([A-Z0-9][A-Z0-9\-\/\.]{2,24})/i;
    const mm = modelRe.exec(all);
    if (mm) out.model = mm[1].replace(/[^\w\-\/\.]/g, '');
    // لو اللي اتقرأ اسم ماركة بدل الكود، خد الكود اللي بعده
    if (out.model) {
      // 1 بدل حرف أو حرف بدل رقم في كود الموديل
      out.model = out.model.replace(/^([A-Z])1([A-Z])(?=\d)/, '$1$2');
      const hyp = /^([A-Z0-9]{2,5})-([A-Z0-9]{2,5})$/.exec(out.model);
      if (hyp && /[A-Z]/.test(hyp[1]) && !/\d{2,}/.test(hyp[1])) {
        out.model = hyp[1].replace(/1/g, 'I').replace(/0/g, 'O') + '-' + hyp[2];
      }
    }
    // كود بشرطة جوه سطر (XT2347-1 / ALI-NX1) — يغلب المطابقة الجزئية
    {
      const hy = all.match(/\b[A-Z]{1,5}-?\d{2,5}(?:-\d{1,2})?\b/g);
      if (hy && hy.length) {
        const best = hy.slice().sort((a, b) => b.length - a.length)[0];
        if (best.length > (out.model || '').length) out.model = best;
      }
    }
    // سطر فيه كود لوحده (من غير كلمة Model) — يغلب أي مطابقة جزئية
    {
      for (let i = 0; i < lines.length; i++) {
        const L = cleanLine(lines[i]).replace(/\s+/g, '').toUpperCase();
        if (!L || L.length < 3 || L.length > 14) continue;
        if (/^(IMEI|SN|SERIAL|COLOR|COLOUR|RAM|ROM)/i.test(L)) continue;
        if (/^I?C?E\d{3,5}$/.test(L)) continue; /* v10.265: علامة CE مش موديل */
        const looksCode = /^[A-Z]{1,5}-?\d{1,5}[A-Z]{0,2}(-\d{1,2})?$/.test(L) || /^\d{4,5}[A-Z]{2,8}\d{0,2}[A-Z]{0,2}$/.test(L) || /^(SM|RMX|CPH)[A-Z0-9\-\/]+$/.test(L);
        if (looksCode && L.length > (out.model || '').length) { out.model = L; }
        if (looksCode) break;
      }
    }
    if (out.model && /^(TECNO|INFINIX|ITEL|OPPO|VIVO|HONOR|HUAWEI|NOKIA|SAMSUNG|XIAOMI|REDMI|POCO|REALME|ONEPLUS)$/i.test(out.model)) {
      const m2 = /(?:MODEL|MODE1|M0DEL|الموديل)\s*[:：]?\s*(?:TECNO|INFINIX|ITEL|OPPO|VIVO|HONOR|HUAWEI|NOKIA|SAMSUNG|XIAOMI|REDMI|POCO|REALME|ONEPLUS)\s+([A-Z0-9][A-Z0-9\-\/\.]{1,24})/i.exec(all);
      if (m2) out.model = m2[1].replace(/[^\w\-\/\.]/g, '');
    }
    /* v10.502: سطور العناوين ممنوعة تبقى مرشح كود.
       «13-15» اللي طلع في box-005 هو رقم شارع الموزّع: «вул. Бонусувальна, 13-15, Київ 01014». */
    const ADDRESS_RE = /(вул\.|вул\b|ул\.|ул\b|str\.|street|st\.\s|road|rd\.|ave\.|avenue|blvd|po box|p\.o\.|Київ|Киев|Україна|Украина|Ukraine|Ireland|Cork|Industrial Estate|Hollyhill|China|Китай|01014|\b\d{5}\b\s*,)/i;
    const codeLines = lines.filter((L) => !ADDRESS_RE.test(String(L || '')));
    const allNoAddr = codeLines.join('  ');
    if (!out.model) {
      const codes = allNoAddr.match(/\b(?:SM-[A-Z0-9]{3,}(?:\/[A-Z0-9]+)?|RMX\d{4,6}|CPH\d{4,5}|(?:[A-Z]{1,5}\d{0,4}-[A-Z0-9]{2,5}|[A-Z0-9]{2,5}-[A-Z]{1,5}\d{0,4})(?:-\d{1,2})?|\d{4,5}[A-Z]{2,8}\d{0,2}[A-Z]{0,2}|[A-Z]{1,4}\d{1,5}[A-Z]?(?:\/[A-Z]{2,3})?|[A-Z]\d{4})\b/g);
      if (codes && codes.length) out.model = codes.slice().sort((a, b) => b.length - a.length)[0];
    }
    /* سطر فيه كلمة Model أهم من أي مطابقة تانية */
    if (!out.model) {
      const ml = codeLines.find((L) => /\bmodel\b/i.test(String(L || '')));
      if (ml) {
        const mc = String(ml).match(/\b([A-Z0-9]{3,10}\/[A-Z]{1,3}|[A-Z]{1,5}-?\d{2,5}[A-Z0-9\/\-]{0,8})\b/i);
        if (mc) out.model = mc[1].toUpperCase();
      }
    }
    /* v10.265: E1588/CE1588 = علامة CE على الملصق، مش كود موديل */
    if (out.model && /^I?C?E\d{3,5}$/.test(out.model)) out.model = '';
    /* v10.502: أي كود من غير حرف واحد = مش كود موديل (13-15، 01014، 2026) */
    if (out.model && !/[A-Z]/i.test(String(out.model))) out.model = '';

    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (/(GB|TB)\b/i.test(L) && BRANDS.test(L)) {
        const lead = /^([A-Z0-9]{3,12}\/[A-Z]{1,2})\s+/i.exec(L);
        if (lead) out.model = lead[1].toUpperCase();
        let s = L;
        s = s.replace(/^[A-Z0-9]{3,10}\/[A-Z]{1,2}\s+/i, '');
        s = s.replace(/\b(?:SM-[A-Z0-9]{3,}(?:\/[A-Z0-9]+)?|MF[A-Z0-9]{3,}\/[A-Z])\b/gi, ' ');
        s = s.replace(/\b\d{1,4}\s*(GB|TB)\b/gi, ' ');
        s = s.replace(/\b(?:RAM|ROM|STORAGE|MEMORY|Model|MODEL)\b/gi, ' ');
        s = s.replace(/\bA\d{4}\b/g, ' ');
        const parts = s.split(/[,،]/).map(cleanLine).filter(Boolean);
        let namePart = '';
        for (let k = 0; k < parts.length; k++) {
          if (BRANDS.test(parts[k])) { namePart = parts[k]; break; }
        }
        if (!namePart && parts.length) namePart = parts[0];
        for (let k = 0; k < COLOURS.length; k++) {
          namePart = namePart.replace(new RegExp('\\s*' + COLOURS[k][0] + '\\s*$', 'i'), ' ');
        }
        const nm = nameFromLine(cleanLine(namePart).replace(/^[-–—:.,]+|[-–—:.,]+$/g, '').trim());
        if (nm) { out.name = nm; out.line = L; break; }
      }
    }
    if (!out.name) {
      for (let i = 0; i < lines.length; i++) {
        if (!/mobile\s*phone/i.test(lines[i])) continue;
        const segs = lines[i].split(/mobile\s*phone/i);
        for (let k = 0; k < segs.length; k++) {
          const nm = nameFromLine(cleanLine(segs[k]));
          if (nm) { out.name = nm; out.line = lines[i]; break; }
        }
        if (out.name) break;
      }
    }
    if (!out.name) {
      for (let i = 0; i < lines.length; i++) {
        const nm = nameFromLine(lines[i]);
        if (nm) { out.name = nm; out.line = lines[i]; break; }
      }
    }
    // السطر اللي بعد اسم ماركة لوحده (VIVO / LG / OPPO) هو الاسم السوقي
    if (!out.name) {
      const PURE_BRAND = /^(vivo|lg|oppo|samsung|apple|xiaomi|redmi|poco|infinix|tecno|itel|realme|nokia|honor|huawei|motorola|sony|oneplus|lenovo|google|asus|tcl|alcatel)$/i;
      for (let i = 1; i < lines.length; i++) {
        if (!PURE_BRAND.test(cleanLine(lines[i - 1]))) continue;
        const cand = cleanLine(lines[i]);
        if (!cand || cand.length > 32) continue;
        if (/(IMEI|S\/N|SERIAL|MODEL|COLOR|COLOUR|GB|TB)/i.test(cand)) continue;
        const words = cand.split(/\s+/);
        if (words.length > 4) continue;
        if (!/\d/.test(cand) && !/[A-Za-z]{3,}/.test(cand)) continue;
        out.name = cand.replace(/\b([A-Z])O(\d)\b/g, '$10$2');
        out.line = lines[i];
        break;
      }
    }
    /* بروفايل الماركة من النص: لو فيه كود مطابق لنمط الماركة، هو الكود وخلاص
       (يمنع إن اسم زي «Y17s» يتحوّل لكود والاسم يضيع) */
    let lockedModel = '';
    try {
      const BP0 = window.BRAND_PROFILES;
      if (BP0) {
        const own = out.model ? BP0.byCode(out.model) : null;
        if (own && BP0.isCode(own, out.model)) {
          lockedModel = out.model;           /* كود سليم بالفعل — متغيّروش */
        } else {
          const pr0 = BP0.byText(all);
          if (pr0) { const a0 = BP0.best(all, pr0); if (a0) { lockedModel = a0; out.model = a0; } }
        }
      }
    } catch (e) {}
    // كود ملزوق في سطر الاسم: أي توكن شكله كود (حروف+أرقام) ونستخرجه ونشيله
    if (out.name && out.line) {
      const toksAll = cleanLine(out.line).split(/\s+/).filter(Boolean);
      for (let i = toksAll.length - 1; i >= 1; i--) {
        const raw = toksAll[i];
        const up = raw.toUpperCase();
        if (up.length < 4 || up.length > 12) continue;
        if (!/[A-Z]/.test(up) || !/\d/.test(up)) continue;
        if (/^(GB|TB|RAM|ROM|IMEI|SN|MODEL|COLOR|COLOUR|5G|4G)$/.test(up)) continue;
        if (lockedModel && up !== lockedModel) continue;
        const took = (!out.model || up.length > out.model.length);
        if (took) out.model = up;
        if (took) {
          out.name = out.name.replace(new RegExp('\\s+' + raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'), '').trim();
          break;
        }
      }
    }
    // كود ملزوق في سطر الاسم (Itel P40 P662L) — نستخرجه ونشيله من الاسم
    if (out.name && out.line) {
      const toks = cleanLine(out.line).split(/\s+/);
      for (let i = 0; i < toks.length; i++) {
        const up = toks[i].toUpperCase();
        if (/^[A-Z]{1,5}-?\d{2,5}[A-Z]{0,2}(-\d{1,2})?$/.test(up) && up.length >= 4) {
          if (lockedModel && up !== lockedModel) continue;
          if (!out.model || up.length > out.model.length) {
            out.model = up;
            out.name = out.name.replace(new RegExp('\\s+' + toks[i].replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'), '').trim();
            break;
          }
          continue;
        }
      }
    }
    if (out.name) {
      // كود الموديل ملزوق في آخر الاسم؟ شيله
      if (out.model) {
        const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        out.name = out.name.replace(new RegExp('\\s+' + esc(out.model) + '\\s*$', 'i'), '').trim();
        const head = out.model.split('-')[0];
        if (head && head.length >= 4) out.name = out.name.replace(new RegExp('\\s+' + esc(head) + '\\s*$', 'i'), '').trim();
      }
      out.name = out.name.replace(/\b([A-Z])O(\d)\b/g, '$10$2').replace(/\b([A-Z])O(\d)(?=\b)/g, '$10$2').replace(/(\d)O\b/g, '$10');
      for (let k = 0; k < COLOURS.length; k++) {
        out.name = out.name.replace(new RegExp('\\s+' + COLOURS[k][0] + '\\s*$', 'i'), ' ').trim();
      }
      out.name = out.name.replace(/\s{2,}/g, ' ').trim();
      // شيل كلمات مش جزء من الاسم السوقي (Apple / Natural / Titanium / 5G ...)
      const NOISE = /(?:^|\s)(?:apple|natural|titanium|edition|dual|sim|single|global version|ds|nfc)(?=\s|$)/gi;
      for (let k2 = 0; k2 < 3; k2++) {
        const before = out.name;
        out.name = out.name.replace(NOISE, ' ').replace(/\s{2,}/g, ' ').trim();
        for (let ci = 0; ci < COLOURS.length; ci++) {
          const kk = COLOURS[ci][0];
          if (!/^[a-z ]+$/.test(kk)) continue;
          out.name = out.name.replace(new RegExp('\\s+' + kk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'i'), '').trim();
        }
        if (out.name === before) break;
      }
    }
    /* بروفايل الماركة: الكود لازم يطابق نمط الماركة، والكود المتولّد من الاسم نفسه مرفوض */
    try {
      const BP = window.BRAND_PROFILES;
      if (BP) {
        /* كود ناقص بادئة حرفية موجودة في النص (ES54 → XQ-ES54) */
        if (out.model && /^[A-Z]{2}\d{2,4}[A-Z]?$/i.test(out.model)) {
          const mp = new RegExp('\\b([A-Z]{1,4}-)' + out.model + '\\b', 'i').exec(all);
          if (mp) out.model = (mp[1] + out.model).toUpperCase();
        }
        const prof = BP.byCode(out.model) || BP.byText(all) || (out.name ? BP.byText(out.name) : null);
        if (prof) {
          out.brandProfile = prof.id;
          /* كود ملزوق في آخر الاسم (Xperia 5 V XQ-CQ54 / Pixel 9 G3T6C) */
          if (out.name) {
            const toks = out.name.split(/\s+/).filter(Boolean);
            const last = toks[toks.length - 1];
            if (toks.length > 1 && last && BP.isCode(prof, last)) {
              out.name = toks.slice(0, -1).join(' ').trim();
              if (!out.model || !BP.isCode(prof, out.model)) out.model = last.toUpperCase();
            }
          }
          const alt = BP.best(all, prof);
          if (out.model && BP.fromName(out.model, out.name)) out.model = alt || '';
          else if (out.model && !BP.isCode(prof, out.model) && alt) out.model = alt;
          else if (!out.model && alt) out.model = alt;
          /* إصلاح O/0 في أكواد شاومي (23127PNOCG → 23127PN0CG) */
          if (prof.id === 'xiaomi' && out.model) {
            const mx = /^(\d{4,5}[A-Z]{2,3})O([A-Z]{2,4})$/.exec(out.model.toUpperCase());
            if (mx) out.model = mx[1] + '0' + mx[2];
          }
          /* كود سوني ناقص البادئة: ES54 → XQ-ES54 */
          if (prof.id === 'sony' && out.model && /^[A-Z]{2}\d{2}$/.test(out.model)) {
            const full = new RegExp('XQ-' + out.model + '\\b', 'i').exec(all);
            if (full) out.model = full[0].toUpperCase();
          }
        }
      }
    } catch (e) {}
    /* v10.262: نص اللابل نفسه («IMEI1» / «S/N» / «MODEL») ممنوع يتحول لكود موديل
       v10.267: بغطي بدائل الـOCR — I تُقرأ 1/l/L/|/T، والمحارف ممكن تتباعد بمسافة أو نقطة:
       IMET1 · 1MEI1 · IMEII · lMEI1 · IMEl1 · I M E I 1 */
    try {
      const m = String(out.model || '').trim();
      if (m && looksLikeLabelText(m)) out.model = '';
    } catch (e) {}
    return out;
  }

  /* v10.267: نص اللابل مش كود موديل — ببدائل الـOCR المعروفة */
  function looksLikeLabelText(v) {
    const t = String(v || '');
    if (!t) return false;
    const sep = '[\\s._\\-/]*';
    const i = '[I1lL|T]';           /* حرف I بأشكاله في القراءة */
    const pats = [
      i + sep + 'M' + sep + 'E' + sep + i,               /* IMEI */
      i + sep + 'M' + sep + 'E' + sep + i + sep + i,     /* IMEII */
      'M' + sep + 'E' + sep + i + sep + 'D',             /* MEID */
      'S' + sep + 'N',                                    /* SN */
      'S' + sep + 'E' + sep + 'R' + sep + i + sep + 'A' + sep + '[L1]', /* SERIAL */
      'M' + sep + '[O0]' + sep + 'D' + sep + 'E' + sep + '[L1]',        /* MODEL */
      'B' + sep + 'A' + sep + 'R' + sep + 'C' + sep + '[O0]' + sep + 'D' + sep + 'E',
      'Q' + sep + 'R'
    ];
    const tail = sep + '\\d{0,3}';
    const re = new RegExp('^(?:' + pats.join('|') + ')' + tail + '$', 'i');
    return re.test(t);
  }

  function hasFields(f) {
    return !!(f && (f.name || f.model || f.storage || f.colour || f.imei1 || f.imei2 || f.serial));
  }

  function score(t) {
    const s = String(t || '');
    let v = 0;
    v += Math.min(12, (s.match(/\d{5,}/g) || []).length * 3);
    v += Math.min(6, (s.match(/[A-Za-z]{3,}/g) || []).length);
    return v;
  }

  function rotateCanvas(src, deg) {
    const c = document.createElement('canvas');
    const swap = deg === 90 || deg === 270;
    c.width = swap ? src.height : src.width;
    c.height = swap ? src.width : src.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate((deg * Math.PI) / 180);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  /* v10.282: قراءة كلمات مع مواضعها — بندوّر على كلمة IMEI/SN نفسها في الصورة،
     وبعدين نقرا سطرها بتكبير عالي. ده أدق من تخمين منطقة الملصق */
  async function words(canvas, opts) {
    const pre = preprocess(canvas, (opts && opts.target) || 1600);
    const w = await getWorker();
    const r = await w.recognize(pre.canvas);
    const d = (r && r.data) || {};
    const scale = pre.canvas.width / Math.max(1, canvas.width);
    const ws = (d.words || []).map((x) => ({
      t: x.text || '', x0: x.bbox.x0, y0: x.bbox.y0, x1: x.bbox.x1, y1: x.bbox.y1, c: x.confidence || 0
    })).filter((x) => x.t && x.c >= 20);
    return { text: d.text || '', words: ws, scale: scale, skew: pre.skew || 0 };
  }

  /* v10.1231: استخراج بالصناديق — الكلمة ومكانها بدل نص واحد ملزوق.
     KIE بيكمّل الفراغات اللي parse() سابها، ومابيستبدلش قيمة لقاها parse. */
  function boxedWords(r) {
    if (r && r.data && Array.isArray(r.data.words) && r.data.words.length) {
      return r.data.words.map((w) => ({ text: w.text || '', x0: w.bbox.x0, y0: w.bbox.y0, x1: w.bbox.x1, y1: w.bbox.y1 }));
    }
    const out = [];
    ((r && r.lines) || []).forEach((ln) => (ln || []).forEach((it) => {
      const b = it.box || {};
      out.push({ text: it.text || '', x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 });
    }));
    return out;
  }
  function onlyFilled(kie) {
    const o = {};
    ['imei1', 'imei2', 'serial', 'model', 'storage', 'ram', 'colour'].forEach((k) => {
      if (kie && kie[k]) o[k] = kie[k];
    });
    return o;
  }
  /* v10.1233: محرك Paddle (PP-OCRv6 tiny) — بيتحمّل وقت أول مسح، من كاش المحرك.
     لو أي خطوة فشلت (سكريبت/تهيئة/قراية) بنرجع لـTesseract زي دلوقتي: القراية ممنوع تتعلّق. */
  let paddleSvc = null, paddleP = null, paddleDead = false;
  function paddleService(onProgress) {
    if (paddleSvc) return Promise.resolve(paddleSvc);
    if (paddleP) return paddleP;
    paddleP = (async () => {
      if (!window.PPU) {
        await new Promise((res, rej) => {
          const s = document.createElement('script');
          s.src = 'vendor/paddle/ppu.bundle.js';
          s.async = true;
          s.onload = res;
          s.onerror = () => rej(new Error('paddle-script'));
          document.head.appendChild(s);
          setTimeout(() => { if (!window.PPU) rej(new Error('paddle-script-timeout')); }, 30000);
        });
      }
      const P = window.PPU;
      P.ort.env.wasm.wasmPaths = new URL('vendor/paddle/ort/', location.href).href;
      P.ort.env.wasm.numThreads = 1;
      if (onProgress) onProgress({ status: 'engine', progress: 0 });
      const svc = new P.PaddleOcrService({
        model: {
          detection: 'vendor/paddle/models/PP-OCRv6_tiny_det.ort',
          recognition: 'vendor/paddle/models/PP-OCRv6_tiny_rec.ort',
          charactersDictionary: 'vendor/paddle/models/ppocrv6_tiny_dict.txt'
        },
        session: { executionProviders: ['wasm'] }
      });
      /* v10.1234: مهلة إجبارية — التهيئة اللي تقف ممنوع تعلّق القراية.
         من غيرها الـpromise مابيرفضش، والـfallback لـTesseract مابيشتغلش. */
      await Promise.race([
        svc.initialize(),
        new Promise((_, rej) => setTimeout(() => rej(new Error('paddle-init-timeout')), 20000))
      ]);
      paddleSvc = svc;
      return svc;
    })().catch((e) => {
      paddleDead = true; paddleP = null;
      try { if (window.__ocrLog) window.__ocrLog('ocr_engine_fallback', { err: String((e && e.message) || e) }); } catch (er) {}
      throw e;
    });
    return paddleP;
  }
  async function paddleRead(canvas, onProgress) {
    const svc = await paddleService(onProgress);
    const res = await Promise.race([
      svc.recognize(canvas, { noCache: true }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('paddle-read-timeout')), 15000))
    ]);
    const items = [];
    ((res && res.lines) || []).forEach((ln) => (Array.isArray(ln) ? ln : [ln]).forEach((it) => {
      const b = (it && (it.box || it.bbox)) || {};
      items.push({
        text: (it && (it.text || it.content)) || '',
        x0: b.x0 != null ? b.x0 : b.x, y0: b.y0 != null ? b.y0 : b.y,
        x1: b.x1 != null ? b.x1 : (b.x + b.width), y1: b.y1 != null ? b.y1 : (b.y + b.height)
      });
    }));
    return { text: (res && res.text) || items.map((x) => x.text).join(' '), items: items };
  }

  function kieFields(raw, base) {
    try {
      if (!window.KIE || !window.KIE.extract) return base;
      const kie = window.KIE.extract(boxedWords(raw));
      if (!kie) return base;
      const f = Object.assign({}, base, onlyFilled(kie));
      f.source = f.imei1 || f.serial || f.model ? 'kie+parse' : 'parse';
      return f;
    } catch (e) { return base; }
  }

  async function recognize(canvas, onProgress, opts) {
    const pre = preprocess(canvas, opts && opts.target);
    /* Paddle الأول، بمقاس الصورة الأصلي. أي فشل = كمّل على Tesseract تحت. */
    if (!paddleDead && !(opts && opts.engine === 'tesseract')) {
      try {
        const pr = await paddleRead(canvas, onProgress);
        let f = parse(pr.text);
        try {
          if (window.KIE && window.KIE.extract) {
            const k = window.KIE.extract(pr.items);
            if (k) { f = Object.assign({}, f, onlyFilled(k)); f.source = 'paddle+kie'; }
          }
        } catch (e) { /* KIE فشل = parse بس */ }
        return { text: pr.text, fields: f, skew: pre.skew, confidence: 1, rot: 0, engine: 'paddle' };
      } catch (e) {
        try { if (window.__ocrLog) window.__ocrLog('ocr_engine_fallback', { err: String((e && e.message) || e) }); } catch (er) {}
      }
    }
    const w = await getWorker(onProgress);
    const first = await w.recognize(pre.canvas);
    let best = {
      text: (first && first.data && first.data.text) || '',
      conf: (first && first.data && first.data.confidence) || 0,
      rot: 0,
      raw: first,
      fields: parse((first && first.data && first.data.text) || '')
    };
    let bestScore = score(best.text) + (hasFields(best.fields) ? 12 : 0);

    const tryRot = !(opts && opts.rotations === false);
    /* v10.316: مفيش IMEI ولا سيريال = قراءة ضعيفة، حتى لو طلع «موديل» مشوّه —
       ساعتها بنجرّب الدوران (١٨٠ الأول: الملصق المقلوب شائع) */
    const weakRead = !best.fields.imei1 && !best.fields.imei2 && !best.fields.serial && !best.fields.model;
    if ((!hasFields(best.fields) || weakRead) && tryRot) {
      for (const deg of [180, 90, 270]) {
        if (onProgress) onProgress({ status: 'rotating', progress: 0 });
        const r2 = await w.recognize(rotateCanvas(pre.canvas, deg));
        const t2 = (r2 && r2.data && r2.data.text) || '';
        const f2 = parse(t2);
        const sc2 = score(t2) + (hasFields(f2) ? 12 : 0);
        if (sc2 > bestScore) {
          bestScore = sc2;
          best = { text: t2, conf: (r2 && r2.data && r2.data.confidence) || 0, rot: deg, raw: r2, fields: f2 };
        }
        if (hasFields(f2)) break;
      }
    }
    best.fields = kieFields(best.raw, best.fields);
    // قراءة تأكيد تانية بمقاس مختلف: رقم اتقرأ مرة واحدة بس يبقى «مش متأكد»
    if (tryRot && !(opts && opts.confirm === false) && (best.fields.imei1 || best.fields.imei2)) {
      try {
        const up = document.createElement('canvas');
        up.width = Math.round(pre.canvas.width * 1.4);
        up.height = Math.round(pre.canvas.height * 1.4);
        const uc = up.getContext('2d');
        uc.imageSmoothingEnabled = true;
        uc.imageSmoothingQuality = 'high';
        uc.drawImage(pre.canvas, 0, 0, up.width, up.height);
        const r4 = await w.recognize(up);
        const t4 = (r4 && r4.data && r4.data.text) || '';
        const flat4 = t4.replace(/\s+/g, '');
        const f4 = parse(t4);
        const un = { imei1: false, imei2: false };
        ['imei1', 'imei2'].forEach((k) => {
          const v = best.fields[k];
          if (!v) return;
          if (flat4.indexOf(v) >= 0) return;
          if (f4[k] === v) return;
          un[k] = true;
        });
        best.fields.imeiUnsure = un;
      } catch (e) { /* لو القراءة التانية فشلت، بنسيب النتيجة زي ما هي */ }
    }
    return { text: best.text, fields: best.fields, skew: pre.skew, confidence: best.conf, rot: best.rot };
  }

  /* v10.354: قراءة مزدوجة — كل سطر IMEI/سيريال بيتقرا لوحده من شريط الصف بتاعه،
     وبعدين نقارن مع القراءة العامة. الاختلاف = «مش متأكد»، مش تخمين. */
  async function readIdBands(canvas, opts) {
    const out = { rows: [], scale: 1, used: false };
    let wres = null;
    try { wres = await words(canvas, { target: (opts && opts.target) || 1600 }); } catch (e) { return out; }
    const sc = wres.scale || 1;
    const ws = (wres.words || []).slice();
    if (!ws.length) return out;
    /* تجميع الكلمات في سطور حسب المركز الرأسي */
    const lines = [];
    ws.forEach((w) => {
      const cy = (w.y0 + w.y1) / 2;
      const h = Math.max(2, w.y1 - w.y0);
      let L = null;
      for (let i = 0; i < lines.length; i++) {
        if (Math.abs(lines[i].cy - cy) <= Math.max(h, lines[i].h) * 0.65) { L = lines[i]; break; }
      }
      if (!L) { L = { cy: cy, h: h, words: [] }; lines.push(L); }
      L.words.push(w);
      L.cy = (L.cy * (L.words.length - 1) + cy) / L.words.length;
      L.h = Math.max(L.h, h);
    });
    lines.forEach((L) => {
      L.words.sort((a, b) => a.x0 - b.x0);
      L.text = L.words.map((w) => w.t).join(' ');
    });
    lines.sort((a, b) => a.cy - b.cy);
    const pick = [];
    lines.forEach((L, i) => {
      const t = String(L.text || '');
      const isImei = /IME|MEID|WME/i.test(t) || /(\d[\d\s]{12,20}\d)/.test(t);
      /* v10.731g (بلاغ n4 — serial_band anchored:false): نفس مشكلة المرساة في app.js —
         الـOCR بيرجّع «TSN» مدموجة، والـ`\b` قبل S مش بيتحقق. بقت تقبل T قبلها. */
      const isSerial = /SERIAL|SERIA1|SER1AL|t?\s*S\s*[\/1I|]\s*N|\bSN\b/i.test(t);
      if (!isImei && !isSerial) return;
      pick.push({ L: L, kind: isImei ? 'imei' : 'serial', i: i });
    });
    if (!pick.length) return out;
    out.used = true;
    const cw = canvas.width, ch = canvas.height;
    for (let k = 0; k < Math.min(pick.length, 4); k++) {
      const it = pick[k];
      const L = it.L;
      const pad = L.h * 0.55;
      const x0 = Math.max(0, Math.min.apply(null, L.words.map((w) => w.x0)) / sc - pad);
      const x1 = Math.min(cw, Math.max.apply(null, L.words.map((w) => w.x1)) / sc + pad);
      const y0 = Math.max(0, (L.cy - L.h / 2) / sc - pad);
      const y1 = Math.min(ch, (L.cy + L.h / 2) / sc + pad);
      const bw = Math.max(20, x1 - x0), bh = Math.max(10, y1 - y0);
      const zoom = Math.max(1, Math.min(5, 1400 / bw));
      const c2 = document.createElement('canvas');
      c2.width = Math.round(bw * zoom); c2.height = Math.round(bh * zoom);
      const cx2 = c2.getContext('2d');
      cx2.imageSmoothingQuality = 'high';
      try { cx2.drawImage(canvas, x0, y0, bw, bh, 0, 0, c2.width, c2.height); } catch (e) { continue; }
      let f = null;
      try {
        const r = await recognize(c2, null, { rotations: false, confirm: false, target: 1500 });
        f = (r && r.fields) || null;
      } catch (e) { f = null; }
      out.rows.push({ kind: it.kind, text: String(L.text || ''), fields: f || {}, y: Math.round(L.cy) });
    }
    return out;
  }

  /* v10.624 (قاعدة مجدي ١٢:٠٦): اللون من **سطر اللون** بس — مطابقة كلمة كاملة
     على سطر قصير (١–٣ كلمات). مفيش مطابقة تقريبية ومفيش لون من نص طويل.
     بيرجع '' لما مفيش تأكيد — «مش متأكد» أحسن من قيمة مخترعة. */
  function colourFromLine(text) {
    try {
      const lines = String(text || '').split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const hit = (ln) => {
        const low = ' ' + ln.toLowerCase() + ' ';
        for (const [key, ar] of COLOURS) {
          const re = new RegExp('(^|[^a-z\u0600-\u06FF])' + key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z\u0600-\u06FF])', 'i');
          if (re.test(low)) return ar;
        }
        return '';
      };
      /* v10.625 (قرار مجدي ١٢:١٦): سطر اللون لازم يتأكد إنه سطر اللون فعلًا.
         الترتيب: (١) سطر فيه COLOR/COLOUR/اللون — أدق دليل، (٢) السطر اللي بعد
         سطر MODEL/الموديل، (٣) وإلا مفيش لون (مش متأكد) بدل التخمين. */
      for (const ln of lines) {
        if (/colou?r|اللون/i.test(ln)) { const v = hit(ln); if (v) return v; }
      }
      for (let i = 0; i < lines.length; i++) {
        if (/model|موديل|الطراز/i.test(lines[i]) && lines[i + 1]) { const v = hit(lines[i + 1]); if (v) return v; }
      }
      /* (٣) سطر مكوّن من كلمة لون واحدة بس (ملصقات آيفون: «Blue» لوحدها) */
      for (const ln of lines) {
        const words = ln.split(/[^A-Za-z\u0600-\u06FF]+/).filter(Boolean);
        if (words.length === 1) { const v = hit(ln); if (v) return v; }
      }
      return '';
    } catch (e) { return ''; }
  }
  /* v10.626 (قاعدة مجدي ١٢:٢٤): معجم ألوان بعائلات.
     الأولوية: سطر فيه COLOR/اللون ← سطر الموديل ← باقي النص.
     عائلة واحدة في أول نطاق فيه تطابق = الشيب. عائلتين = «مش متأكد». صفر = «مش متأكد».
     الأسماء التسويقية بتتحل بالكلمة اللي جواها (CORAL TIDES → مرجاني · Mocha Brown → بني). */
  const COLOUR_FAMILIES = [
    { ar: 'أزرق فاتح', keys: ['icyblue', 'icy blue', 'light blue', 'أزرق فاتح'] },
    { ar: 'مرجاني', keys: ['coral', 'مرجاني'] },
    { ar: 'تركواز', keys: ['turquoise', 'teal', 'تركواز'] },
    { ar: 'برتقالي', keys: ['orange', 'sunlike', 'برتقالي'] },
    { ar: 'بنفسجي', keys: ['purple', 'violet', 'lilac', 'lavender', 'بنفسجي'] },
    { ar: 'كحلي', keys: ['navy', 'كحلي'] },
    { ar: 'ذهبي', keys: ['gold', 'golden', 'ذهبي'] },
    { ar: 'فضي', keys: ['silver', 'platinum', 'فضي'] },
    { ar: 'رمادي', keys: ['grey', 'gray', 'graphite', 'titanium', 'رمادي'] },
    { ar: 'أسود', keys: ['black', 'obsidian', 'midnight', 'أسود', 'اسود'] },
    { ar: 'أبيض', keys: ['white', 'أبيض', 'ابيض'] },
    { ar: 'أزرق', keys: ['blue', 'أزرق', 'ازرق'] },
    { ar: 'أحمر', keys: ['red', 'أحمر', 'احمر'] },
    { ar: 'أخضر', keys: ['green', 'mint', 'celadon', 'أخضر', 'اخضر'] },
    { ar: 'أصفر', keys: ['yellow', 'أصفر'] },
    { ar: 'وردي', keys: ['pink', 'rose', 'وردي'] },
    { ar: 'بني', keys: ['brown', 'mocha', 'بني'] }
  ];
  function colourFamiliesIn(txt) {
    const low = ' ' + String(txt || '').toLowerCase().replace(/[\u2013\u2014]/g, '-') + ' ';
    const found = [];
    for (const fam of COLOUR_FAMILIES) {
      for (const k of fam.keys) {
        const re = new RegExp('(^|[^a-z\u0600-\u06FF])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z\u0600-\u06FF])', 'i');
        if (re.test(low)) { if (found.indexOf(fam.ar) < 0) found.push(fam.ar); break; }
      }
    }
    return found;
  }
  function colourFromText(text) {
    try {
      const all = String(text || '');
      const lines = all.split(/\n+/).map((x) => x.trim()).filter(Boolean);
      const scopes = [];
      const colLines = lines.filter((l) => /colou?r|اللون/i.test(l));
      if (colLines.length) scopes.push(colLines.join(' \n '));
      const modelLines = lines.filter((l) => /model|موديل|الطراز|iphone|galaxy|redmi|infinix|smart/i.test(l));
      if (modelLines.length) scopes.push(modelLines.join(' \n '));
      scopes.push(all);
      /* v10.626b: جوه النطاق بنقرا السطور بالترتيب، وأول عائلة بتظهر (الأقرب للبداية)
         هي اللون — «MTP43AA/A iPhone 15, Blue, 128GB» → أزرق · «COLOR:CORAL TIDES» → مرجاني.
         لو نفس الموضع فيه عائلتين مختلفتين → «مش متأكد». */
      for (const sc of scopes) {
        const ls = String(sc).split(/\n+/).map((x) => x.trim()).filter(Boolean);
        for (const ln of ls) {
          const low = ' ' + ln.toLowerCase() + ' ';
          let best = null;
          for (const fam of COLOUR_FAMILIES) {
            for (const k of fam.keys) {
              const re = new RegExp('(^|[^a-z\u0600-\u06FF])' + k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '($|[^a-z\u0600-\u06FF])', 'i');
              const m = re.exec(low);
              if (m && (!best || m.index < best.i)) best = { ar: fam.ar, i: m.index };
            }
          }
          if (best) return best.ar;
        }
      }
      return '';
    } catch (e) { return ''; }
  }
  /* v10.689 (REG-562 — القراية الباردة ٤٣ ثانية): تسخين صريح. أول قراية بعد فتح
     الصفحة كانت بتدفع تمن تحميل tesseract + الـworker + بيانات اللغة جوه القراية نفسها. */
  async function warm() {
    try {
      const w = await getWorker(null);
      try {
        const c = document.createElement('canvas'); c.width = 24; c.height = 24;
        const cx = c.getContext('2d');
        cx.fillStyle = '#fff'; cx.fillRect(0, 0, 24, 24);
        cx.fillStyle = '#000'; cx.font = '12px sans-serif'; cx.fillText('A', 4, 16);
        await w.recognize(c);
      } catch (e) {}
      return true;
    } catch (e) { return false; }
  }
  window.OCR = {
    warm: warm,
    colourFromLine: colourFromLine,
    colourFromText: colourFromText,
    colourFamiliesIn: colourFamiliesIn,
    recognize: recognize,
    readIdBands: readIdBands,
    parse: parse,
    extractIds: extractIds,
    preprocess: preprocess,
    words: words,
    warm: () => getWorker(),
    isLoaded: () => !!worker,
    normNumericText: normNumericText
  };
})();
