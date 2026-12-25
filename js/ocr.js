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
      worker = await T.createWorker('eng', 1, {
        workerPath: 'vendor/tesseract/worker.min.js',
        corePath: 'vendor/tesseract/core.js',
        langPath: 'vendor/tesseract',
        gzip: false,
        logger: (m) => { if (onProgress && m && m.status) onProgress(m); },
        errorHandler: (e) => { console.warn('ocr error', e); }
      });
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

  function preprocess(canvas) {
    const target = Math.min(1800, Math.max(900, canvas.width * 2));
    const scale = Math.min(3, Math.max(1, target / canvas.width));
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
    return { canvas: work, skew: skew };
  }

  /* ---------- parsing ---------- */
  const BRANDS = /iphone|ipad|galaxy|redmi|infinix|tecno|oppo|vivo|realme|nokia|honor|huawei|pixel|oneplus|poco|motorola|xiaomi|itel|lenovo|samsung|note|pro max|ultra/i;
  const COLOURS = [
    ['deep blue', 'أزرق'], ['dark blue', 'أزرق'], ['space black', 'أسود'], ['awesome graygreen', 'رمادي'],
    ['titanium', 'تيتانيوم'], ['graphite', 'رمادي'], ['silver', 'فضي'], ['gold', 'ذهبي'],
    ['black', 'أسود'], ['blue', 'أزرق'], ['white', 'أبيض'], ['green', 'أخضر'], ['grey', 'رمادي'],
    ['gray', 'رمادي'], ['purple', 'بنفسجي'], ['red', 'أحمر'], ['pink', 'وردي'], ['orange', 'برتقالي'],
    ['أسود', 'أسود'], ['أزرق', 'أزرق'], ['أبيض', 'أبيض'], ['ذهبي', 'ذهبي'], ['أخضر', 'أخضر'], ['رمادي', 'رمادي']
  ];

  function cleanLine(s) {
    return String(s || '').replace(/[|•·]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function parse(text) {
    const raw = String(text || '');
    const lines = raw.split(/\n+/).map(cleanLine).filter(Boolean);
    const all = lines.join(' | ');
    const out = { name: '', model: '', storage: '', ram: '', colour: '', line: '' };

    /* ---- المساحة والرام ---- */
    const up = all.toUpperCase();
    let ram = '', storage = '';
    let m;
    const ramRe = /(\d{1,2})\s*(?:GB|G)\s*(?:RAM|رام)/g;
    while ((m = ramRe.exec(up))) ram = ram || m[1];
    const romRe = /(\d{2,4})\s*(?:GB|G)\s*(?:ROM|STORAGE|MEMORY|ذاكرة)/g;
    while ((m = romRe.exec(up))) storage = storage || m[1];
    if (!storage) {
      const pair = /(\d{1,2})\s*(?:GB|G)?\s*[|+]\s*(\d{2,4})\s*(?:GB|G)/i.exec(all);
      if (pair) { ram = ram || pair[1]; storage = storage || pair[2]; }
    }
    if (!storage) {
      const sizes = [];
      const re = /(\d{2,4})\s*(GB|TB)\b/gi;
      while ((m = re.exec(all))) sizes.push([m[1], m[2].toUpperCase()]);
      if (sizes.length === 1) storage = sizes[0][0];
      else if (sizes.length >= 2) {
        // الأكبر هو المساحة، والأصغر (لو ≤ 24) هو الرام
        const nums = sizes.map(s => Number(s[0]) * (s[1] === 'TB' ? 1024 : 1));
        const maxI = nums.indexOf(Math.max.apply(null, nums));
        storage = sizes[maxI][0] + (sizes[maxI][1] === 'TB' ? 'TB' : '');
        for (let i = 0; i < sizes.length; i++) {
          if (i !== maxI && nums[i] <= 24) { ram = ram || sizes[i][0]; break; }
        }
      }
    }
    if (storage) out.storage = storage;
    if (ram) out.ram = ram;

    /* ---- اللون ---- */
    const low = all.toLowerCase();
    for (let i = 0; i < COLOURS.length; i++) {
      if (low.indexOf(COLOURS[i][0]) >= 0) { out.colour = COLOURS[i][1]; break; }
    }

    /* ---- كود الموديل ---- */
    const modelRe = /(?:MODEL|MODE1|M0DEL|الموديل)\s*[:：]?\s*([A-Z0-9][A-Z0-9\-\/\.]{2,24})/i;
    const mm = modelRe.exec(all);
    if (mm) out.model = mm[1].replace(/[^\w\-\/\.]/g, '');
    if (!out.model) {
      const codes = all.match(/\b(?:SM-[A-Z0-9]{3,}(?:\/[A-Z0-9]+)?|[A-Z]{2,4}\d{3,5}[A-Z]?(?:\/[A-Z]{2,3})?)\b/g);
      if (codes && codes.length) out.model = codes[0];
    }

    /* ---- الاسم السوقي ---- */
    // السطر اللي فيه كلمة GB/TB (زي: MFYP4AF/A iPhone 17 Pro Max, Deep Blue, 256GB Model A3526)
    let bestLine = '';
    for (let i = 0; i < lines.length; i++) {
      const L = lines[i];
      if (/(GB|TB)\b/i.test(L) && BRANDS.test(L)) { bestLine = L; break; }
    }
    if (!bestLine) {
      for (let i = 0; i < lines.length; i++) {
        if (BRANDS.test(lines[i]) && !/model|sn\b|imei|eid/i.test(lines[i])) { bestLine = lines[i]; break; }
      }
    }
    if (bestLine) {
      out.line = bestLine;
      let s = bestLine;
      const lead = /^([A-Z0-9]{3,12}\/[A-Z]{1,2})\s+/i.exec(bestLine);
      if (lead) out.model = lead[1].toUpperCase();
      // شيل كود في أول السطر (زي MFYP4AF/A)
      s = s.replace(/^[A-Z0-9]{3,10}\/[A-Z]{1,2}\s+/i, '');
      // شيل أي كود موديل في النص
      s = s.replace(/\b(?:SM-[A-Z0-9]{3,}(?:\/[A-Z0-9]+)?|MF[A-Z0-9]{3,}\/[A-Z])\b/gi, ' ');
      // شيل السعة والرام
      s = s.replace(/\b\d{1,4}\s*(GB|TB)\b/gi, ' ');
      s = s.replace(/\b(?:RAM|ROM|STORAGE|MEMORY|Model|MODEL)\b/gi, ' ');
      s = s.replace(/\bA\d{4}\b/g, ' ');
      // اقسم على الفواصل وخد الجزء اللي فيه براند
      const parts = s.split(/[,،]/).map(cleanLine).filter(Boolean);
      let namePart = '';
      for (let i = 0; i < parts.length; i++) {
        if (BRANDS.test(parts[i])) { namePart = parts[i]; break; }
      }
      if (!namePart && parts.length) namePart = parts[0];
      // شيل اللون من آخر الاسم
      for (let i = 0; i < COLOURS.length; i++) {
        const re = new RegExp('\\s*' + COLOURS[i][0] + '\\s*$', 'i');
        namePart = namePart.replace(re, ' ');
      }
      namePart = cleanLine(namePart).replace(/^[-–—:.,]+|[-–—:.,]+$/g, '').trim();
      if (namePart.length >= 3 && /[A-Za-z\u0600-\u06FF]/.test(namePart)) out.name = namePart;
    }

    return out;
  }

  function rotateCanvas(src, deg) {
    const c = document.createElement('canvas');
    const rad = (deg * Math.PI) / 180;
    const swap = deg === 90 || deg === 270;
    c.width = swap ? src.height : src.width;
    c.height = swap ? src.width : src.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.translate(c.width / 2, c.height / 2);
    ctx.rotate(rad);
    ctx.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  function score(text) {
    const t = String(text || '');
    const words = t.match(/[A-Za-z]{3,}/g) || [];
    let sc = words.length;
    if (/\b(GB|TB)\b/i.test(t)) sc += 4;
    if (/model|imei|ram|rom|color|colour|sn\b/i.test(t)) sc += 4;
    const junk = t.match(/[^A-Za-z0-9\s:.,\/|\-()+#&]/g) || [];
    if (t.length) sc -= Math.round((junk.length / t.length) * 12);
    return sc;
  }

  function hasFields(f) {
    return !!(f && (f.name || f.model || f.storage || f.colour));
  }

  async function recognize(canvas, onProgress) {
    const pre = preprocess(canvas);
    const w = await getWorker(onProgress);
    const first = await w.recognize(pre.canvas);
    let best = {
      text: (first && first.data && first.data.text) || '',
      conf: (first && first.data && first.data.confidence) || 0,
      rot: 0,
      fields: parse((first && first.data && first.data.text) || '')
    };
    let bestScore = score(best.text) + (hasFields(best.fields) ? 10 : 0);

    if (!hasFields(best.fields)) {
      for (const deg of [90, 270, 180]) {
        if (onProgress) onProgress({ status: 'rotating', progress: 0 });
        const r2 = await w.recognize(rotateCanvas(pre.canvas, deg));
        const t2 = (r2 && r2.data && r2.data.text) || '';
        const f2 = parse(t2);
        const sc2 = score(t2) + (hasFields(f2) ? 10 : 0);
        if (sc2 > bestScore) {
          bestScore = sc2;
          best = { text: t2, conf: (r2 && r2.data && r2.data.confidence) || 0, rot: deg, fields: f2 };
        }
        if (hasFields(f2)) break;
      }
    }
    return { text: best.text, fields: best.fields, skew: pre.skew, confidence: best.conf, rot: best.rot };
  }

  window.OCR = {
    recognize: recognize,
    parse: parse,
    preprocess: preprocess,
    warm: () => getWorker(),
    isLoaded: () => !!worker
  };
})();
