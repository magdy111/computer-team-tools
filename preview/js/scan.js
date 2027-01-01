/* الكاميرا وقراءة الباركود:
   zxing-wasm (ZXing-C++ في WASM) هو القارئ الأساسي، وzxing-js احتياطي، وBarcodeDetector لو المتصفح بيدعمه. */
(function () {
  const NATIVE_FORMATS = ['code_128', 'itf', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_39', 'code_93', 'codabar', 'qr_code', 'data_matrix'];
  const WASM_FORMATS = ['Code128', 'EAN13', 'EAN8', 'UPCA', 'UPCE', 'ITF', 'Code39', 'Code93', 'Codabar', 'DataMatrix', 'QRCode'];
  const MAX_PX = 3000000;

  let wasmPromise = null;
  let zxingPromise = null;
  let stream = null;
  let videoEl = null;
  let imageCapture = null;
  let loopTimer = 0;
  let active = false;
  let onCodeCb = null;
  let lastValue = '';
  let lastAt = 0;
  let detector = null;
  let reader = null;
  let torchOn = false;
  /* v10.261: الفلاش المطلوب من المستخدم — أي applyConstraints بيصفّره على iOS/الأغلفة، فبنرجّعه */
  let torchWanted = false;
  /* v10.287: الفلاش مايتشغّلش إلا بضغطة المستخدم في الجلسة الحالية */
  let torchUser = false;
  let torchSupported = false;
  let frameNo = 0;

  const debug = {
    frames: 0, lastMs: 0, hit: '', videoRes: '', track: '', torch: false,
    native: false, wasm: false, error: '', startedAt: 0, dark: false
  };

  /* ---------- loading ---------- */
  function loadWasm() {
    if (wasmPromise) return wasmPromise;
    wasmPromise = (async () => {
      if (!window.ZXingWASM) {
        await new Promise((resolve, reject) => {
          const s = document.createElement('script');
          s.src = 'vendor/zxingwasm/reader.js';
          s.async = true;
          /* v10.812: نفس سبب مهلة الـOCR — ٢٠ ثانية مش كفاية على جهاز بطيء. */
          const timer = setTimeout(() => reject(new Error('wasm-timeout')), 60000);
          s.onload = () => { clearTimeout(timer); resolve(); };
          s.onerror = () => { clearTimeout(timer); reject(new Error('wasm-load-failed')); };
          document.head.appendChild(s);
        });
      }
      if (!window.ZXingWASM) throw new Error('wasm-missing');
      await window.ZXingWASM.prepareZXingModule({ overrides: { locateFile: (p) => 'vendor/zxingwasm/' + p } });
      debug.wasm = true;
      return window.ZXingWASM;
    })().catch((e) => { debug.error = (e && e.message) || 'wasm-error'; throw e; });
    return wasmPromise;
  }

  function loadZXing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    if (zxingPromise) return zxingPromise;
    zxingPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/zxing.min.js';
      s.async = true;
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('zxing-timeout')); } }, 12000);
      s.onload = () => {
        if (done) return;
        done = true; clearTimeout(timer);
        if (window.ZXing) resolve(window.ZXing);
        else reject(new Error('zxing-missing'));
      };
      s.onerror = () => {
        if (done) return;
        done = true; clearTimeout(timer);
        reject(new Error('zxing-load-failed'));
      };
      document.head.appendChild(s);
    });
    return zxingPromise;
  }

  /* ---------- canvas helpers ---------- */
  function region(source, sx, sy, sw, sh, factor) {
    factor = factor || 1;
    let tw = Math.max(1, Math.round(sw * factor));
    let th = Math.max(1, Math.round(sh * factor));
    const px = tw * th;
    if (px > MAX_PX) {
      const k = Math.sqrt(MAX_PX / px);
      tw = Math.max(1, Math.round(tw * k));
      th = Math.max(1, Math.round(th * k));
    }
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, sx, sy, sw, sh, 0, 0, tw, th);
    return c;
  }

  function meanLuma(canvas) {
    try {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const step = Math.max(1, Math.floor(Math.max(canvas.width, canvas.height) / 60));
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
      let sum = 0, n = 0;
      for (let y = 0; y < canvas.height; y += step) {
        for (let x = 0; x < canvas.width; x += step) {
          const i = (y * canvas.width + x) * 4;
          sum += (img[i] * 299 + img[i + 1] * 587 + img[i + 2] * 114) / 1000;
          n++;
        }
      }
      return n ? sum / n : 128;
    } catch (e) { return 128; }
  }

  function isImeiLike(v) {
    return /^\d{15}$/.test(v) && /^(35|86|49|01)/.test(v);
  }

  /* ---------- decoders ---------- */
  async function wasmReadCanvas(canvas) {
    const W = await loadWasm();
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const res = await W.readBarcodesFromImageData(img, {
      formats: WASM_FORMATS,
      tryHarder: true,
      tryRotate: true,
      maxNumberOfSymbols: 12
    });
    return (res || []).filter(r => r && r.text).map(r => String(r.text).trim());
  }

  async function nativeDetect(canvas) {
    if (!('BarcodeDetector' in window)) return [];
    try {
      if (!detector) {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const use = NATIVE_FORMATS.filter(f => supported.indexOf(f) >= 0);
        if (!use.length) return [];
        detector = new window.BarcodeDetector({ formats: use });
        debug.native = true;
      }
      const out = await detector.detect(canvas);
      return (out || []).filter(o => o && o.rawValue).map(o => String(o.rawValue).trim());
    } catch (e) {
      return [];
    }
  }

  function getReader(Z) {
    if (reader) return reader;
    const hints = new Map();
    const BF = Z.BarcodeFormat;
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
      BF.CODE_128, BF.ITF, BF.EAN_13, BF.EAN_8, BF.UPC_A, BF.UPC_E,
      BF.CODE_39, BF.CODE_93, BF.CODABAR, BF.QR_CODE, BF.DATA_MATRIX
    ]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    return reader;
  }

  async function zxingReadCanvas(canvas) {
    const Z = await loadZXing();
    const rd = getReader(Z);
    const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    try {
      const res = rd.decode(bitmap);
      const txt = res && (typeof res.getText === 'function' ? res.getText() : res.text);
      return txt ? [String(txt).trim()] : [];
    } catch (e) {
      return [];
    }
  }

  /* ---------- v10.177: Web Worker لفك الباركود ---------- */
  let bcWorker = null, bcWorkerFailed = false, bcSeq = 0, bcWait = {};
  let lastPositions = [];
  function getBcWorker() {
    if (bcWorker || bcWorkerFailed) return bcWorker;
    try {
      if (typeof Worker === 'undefined') { bcWorkerFailed = true; return null; }
      bcWorker = new Worker('js/bcworker.js');
      bcWorker.onmessage = (e) => {
        const d = e.data || {};
        const w = bcWait[d.id];
        if (!w) return;
        delete bcWait[d.id];
        if (d.ok) w.res(d.codes || []); else w.rej(new Error(d.err || 'worker-error'));
      };
      bcWorker.onerror = () => { bcWorkerFailed = true; };
    } catch (e) { bcWorkerFailed = true; bcWorker = null; }
    return bcWorker;
  }
  function workerReadCanvas(canvas) {
    return new Promise((resolve, reject) => {
      const w = getBcWorker();
      if (!w) { reject(new Error('no-worker')); return; }
      let img = null;
      try {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } catch (e) { reject(e); return; }
      const id = ++bcSeq;
      bcWait[id] = { res: resolve, rej: reject };
      try {
        w.postMessage({
          id: id, buf: img.data.buffer, w: canvas.width, h: canvas.height,
          opts: { formats: WASM_FORMATS, tryHarder: true, tryRotate: true, maxNumberOfSymbols: 16 }
        }, [img.data.buffer]);
      } catch (e) { delete bcWait[id]; reject(e); return; }
      setTimeout(() => { if (bcWait[id]) { delete bcWait[id]; reject(new Error('worker-timeout')); } }, 5000);
    });
  }

  /* يرجّع كل الباركودات في الصورة (مش واحد بس) */
  async function readCanvas(canvas) {
    let out = [];
    /* v10.177: الـWorker الأول — الفك مابيعلّقش الواجهة */
    try {
      const w = await workerReadCanvas(canvas);
      if (w && w.length) {
        debug.hit = 'worker'; debug.worker = true;
        lastPositions = w;
        out = w.map((x) => x.text);
      }
    } catch (e) { out = []; }
    if (!out.length) {
      try { out = await wasmReadCanvas(canvas); } catch (e) { out = []; }
      if (out.length) debug.hit = 'wasm';
    }
    if (out.length) return out;
    out = await nativeDetect(canvas);
    if (out.length) { debug.hit = 'native'; return out; }
    out = await zxingReadCanvas(canvas);
    if (out.length) { debug.hit = 'zxing-js'; return out; }
    return [];
  }

  /* v10.174: فك كل الباركودات في الملصق — تمريرات مناطق متعددة + ترتيب رأسي.
     بيرجّع [{text, cy, cx}] عشان نعرف أنهي كود فوق وأنهي تحت (IMEI 1 / IMEI 2). */
  async function readCanvasPos(canvas) {
    try {
      const W = await loadWasm();
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const res = await W.readBarcodesFromImageData(img, {
        formats: WASM_FORMATS, tryHarder: true, tryRotate: true, maxNumberOfSymbols: 16
      });
      return (res || []).filter((r) => r && r.text).map((r) => {
        const p = r.position || {};
        const tl = p.topLeft || {}, br = p.bottomRight || {};
        return {
          text: String(r.text).trim(),
          cy: (Number(tl.y) + Number(br.y)) / 2 || 0,
          cx: (Number(tl.x) + Number(br.x)) / 2 || 0
        };
      });
    } catch (e) { return []; }
  }

  async function decodeMulti(still, box) {
    const t0 = Date.now();
    const found = [];
    const seen = {};
    const push = (arr) => {
      (arr || []).forEach((c) => {
        const k = c.text + '@' + Math.round(c.cy / 8) + ':' + Math.round(c.cx / 8);
        if (seen[k]) return;
        seen[k] = 1;
        found.push(c);
      });
    };
    const crop = (sx, sy, sw, sh, f) => {
      let tw = Math.max(1, Math.round(sw * f)), th = Math.max(1, Math.round(sh * f));
      const px = tw * th;
      if (px > MAX_PX) { const k = Math.sqrt(MAX_PX / px); tw = Math.round(tw * k); th = Math.round(th * k); }
      const c = document.createElement('canvas');
      c.width = tw; c.height = th;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(still.src, sx, sy, sw, sh, 0, 0, tw, th);
      return c;
    };
    const imeiN = () => found.filter((c) => /^\d{15}$/.test(c.text)).length;
    /* مفيش ملصق متعرّف؟ نشتغل على الإطار كله بشرايح أفقية */
    if (!box || !(box.vw > 40 && box.vh > 40)) {
      box = { vx: 0, vy: 0, vw: still.w, vh: still.h };
      push(await readCanvasPos(crop(box.vx, box.vy, box.vw, box.vh, 1.2)));
      if (imeiN() < 2) {
        for (let i = 0; i < 4; i++) {
          push(await readCanvasPos(crop(0, (still.h * i) / 4, still.w, still.h / 4, 2)));
          if (imeiN() >= 2) break;
        }
      }
      try { debug.multi = { n: found.length, imei: imeiN(), ms: Date.now() - t0, box: false }; } catch (e) {}
      return found;
    }
    if (box && box.vw > 40 && box.vh > 40) {
      /* ١) الملصق نفسه مكبّر ١.٥× */
      push(await readCanvasPos(crop(box.vx, box.vy, box.vw, box.vh, 1.5)));
      /* ٢) أربع شرايح أفقية ٢× — الباركودات الرفيعة بتتفك أحسن لما تبقى لوحدها */
      if (imeiN() < 2) {
        for (let i = 0; i < 4; i++) {
          const by = box.vy + (box.vh * i) / 4, bh = box.vh / 4;
          push(await readCanvasPos(crop(box.vx, by, box.vw, bh, 2)));
          if (imeiN() >= 2) break;
        }
      }
      /* ٣) لسه ناقص؟ ٣× على شرايح أضيق (٦ شرايح) */
      if (imeiN() < 2) {
        for (let i = 0; i < 6; i++) {
          const by = box.vy + (box.vh * i) / 6, bh = box.vh / 6;
          push(await readCanvasPos(crop(box.vx, by, box.vw, bh, 3)));
          if (imeiN() >= 2) break;
        }
      }
    }
    try { debug.multi = { n: found.length, imei: imeiN(), ms: Date.now() - t0, box: !!box }; } catch (e) {}
    return found;
  }

  /* ---------- camera ---------- */
  function tuneTrack(track) {
    try {
      const caps = track.getCapabilities ? track.getCapabilities() : {};
      const adv = [];
      if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) adv.push({ focusMode: 'continuous' });
      if (caps.exposureMode && caps.exposureMode.indexOf('continuous') >= 0) adv.push({ exposureMode: 'continuous' });
      if (adv.length) Promise.resolve(track.applyConstraints({ advanced: adv })).catch(() => {});
      torchSupported = !!caps.torch;
      debug.torch = torchSupported;
    } catch (e) {}
  }

  /* v10.200: فوكس على منطقة الملصق — نقطة الفوكس على الصندوق المتلقط مش مركز الكادر */
  let focusLock = { x: -1, y: -1, at: 0 };
  async function focusAt(nx, ny, force) {
    try {
      if (!stream) return false;
      const track = stream.getVideoTracks()[0];
      if (!track || !track.getCapabilities) return false;
      const caps = track.getCapabilities();
      const t = Date.now();
      const moved = Math.abs(nx - focusLock.x) > 0.06 || Math.abs(ny - focusLock.y) > 0.06;
      if (!force && !moved && t - focusLock.at < 2500) return false;
      const adv = [];
      if (caps.pointsOfInterest) adv.push({ pointsOfInterest: [{ x: Math.max(0, Math.min(1, nx)), y: Math.max(0, Math.min(1, ny)) }] });
      if (caps.focusMode && caps.focusMode.indexOf('single-shot') >= 0) adv.push({ focusMode: 'single-shot' });
      else if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) adv.push({ focusMode: 'continuous' });
      if (!adv.length) return false;
      await track.applyConstraints({ advanced: adv });
      focusLock = { x: nx, y: ny, at: Date.now() };
      debug.focusAt = { x: +nx.toFixed(2), y: +ny.toFixed(2) };
      return true;
    } catch (e) { return false; }
  }
  function focusReset() { focusLock = { x: -1, y: -1, at: 0 }; }

  /* v10.207: تنوّع الأجهزة — دقة تدريجية (١٠٨٠p ← ٧٢٠p ← ٤٨٠p) واختيار الكاميرا الخلفية الرئيسية */
  let mirrored = false;            /* الكاميرا الأمامية = صورة معكوسة */
  let perfMs = 0;                  /* متوسط زمن فك الفريم — بيحدد عدد لقطات البيرست */
  /* المعاينة بتبدأ ٧٢٠p (أثبت حاجة على كل الأجهزة)، وأعلى دقة بتتاخد في اللقطة من ImageCapture.
     لو ٧٢٠p فشل ننزل، ولو كله فشل نجرّب ١٠٨٠p كآخر محاولة. */
  /* v10.209: أندرويد (وWebView) أبطأ في الفريمات — مهلة أطول وسلم دقة أخف */
  const IS_ANDROID = (function () { try { return /Android/i.test(navigator.userAgent || ''); } catch (e) { return false; } })();
  const IS_WEBVIEW = (function () { try { return /;\s*wv\)/i.test(navigator.userAgent || ''); } catch (e) { return false; } })();
  const RES_LADDER = IS_ANDROID
    ? [{ width: { ideal: 1280 }, height: { ideal: 720 } },
       { width: { ideal: 1920 }, height: { ideal: 1080 } },
       { width: { ideal: 640 }, height: { ideal: 480 } }]
    : [{ width: { ideal: 1920 }, height: { ideal: 1080 } },
       { width: { ideal: 1280 }, height: { ideal: 720 } },
       { width: { ideal: 640 }, height: { ideal: 480 } }];
  const WIDE_RE = /ultra.?wide|ultrawide|macro|tele|telephoto|depth|aux|0\.5x|ماكرو|وايد/i;

  /* v10.387: تبديل بين كاميرات الخلف — بس لما يبقى فيه اتنين خلف شغالين فعلًا (طلب مجدي) */
  let rearUsable = [];
  let rearProbeStarted = false;

  function isFrontLabel(l) { return /front|user|أمامي|facetime/i.test(l || ''); }
  function isRearLabel(l) { return /back|rear|environment|خلفي/i.test(l || ''); }

  /* بيفتح الكاميرا فعليًا ويشوف بتبعت فريمات، وبعدين يقفلها على طول */
  async function probeOne(deviceId, ms) {
    const md = navigator.mediaDevices;
    if (!md || !deviceId) return false;
    let timer = 0;
    let done = false;
    const guard = new Promise((res) => { timer = setTimeout(() => { if (!done) { done = true; res(null); } }, ms || 2200); });
    const open = (async () => {
      try {
        const s = await md.getUserMedia({ audio: false, video: { deviceId: { exact: deviceId }, width: { ideal: 1280 } } });
        return s;
      } catch (e) { return null; }
    })();
    const s = await Promise.race([open, guard]);
    if (timer) clearTimeout(timer);
    if (!s) {
      open.then((x) => { if (x) x.getTracks().forEach((tr) => { try { tr.stop(); } catch (e) {} }); }).catch(() => {});
      return false;
    }
    let ok = false;
    try {
      const tr = s.getVideoTracks()[0];
      const st = (tr && tr.getSettings) ? tr.getSettings() : {};
      ok = !!(tr && tr.readyState === 'live' && (st.width || 0) >= 320 && (st.height || 0) >= 240);
    } catch (e) { ok = false; }
    s.getTracks().forEach((tr) => { try { tr.stop(); } catch (e) {} });
    return ok;
  }

  async function probeRearCameras() {
    if (rearProbeStarted) return rearUsable.length;
    rearProbeStarted = true;
    try {
      const md = navigator.mediaDevices;
      if (!md || !md.enumerateDevices) return 0;
      const devs = (await md.enumerateDevices()).filter((d) => d.kind === 'videoinput');
      const tr0 = stream && stream.getVideoTracks()[0];
      const st0 = (tr0 && tr0.getSettings) ? tr0.getSettings() : {};
      const curId = st0.deviceId || '';
      let cands = devs.filter((d) => !isFrontLabel(d.label || ''));
      const named = cands.filter((d) => isRearLabel(d.label || ''));
      if (named.length) cands = named;
      if (curId && !cands.some((d) => d.deviceId === curId)) {
        const c = devs.find((d) => d.deviceId === curId);
        if (c) cands.unshift(c);
      }
      cands = cands.slice(0, 6);
      const ok = [];
      for (let i = 0; i < cands.length; i++) {
        if (!active) break;
        const live = await probeOne(cands[i].deviceId);
        if (live) ok.push(cands[i].deviceId);
      }
      rearUsable = ok;
      debug.rear = ok.length;
      try { document.dispatchEvent(new CustomEvent('dl:rearlenses', { detail: { count: ok.length } })); } catch (e) {}
    } catch (e) { debug.rear = -1; }
    return rearUsable.length;
  }

  async function switchRearCamera() {
    if (!active || !videoEl || rearUsable.length < 2) return false;
    const tr0 = stream && stream.getVideoTracks()[0];
    const st0 = (tr0 && tr0.getSettings) ? tr0.getSettings() : {};
    let idx = rearUsable.indexOf(st0.deviceId);
    if (idx < 0) idx = 0;
    for (let n = 1; n < rearUsable.length; n++) {
      const nextId = rearUsable[(idx + n) % rearUsable.length];
      let s2 = null;
      try { s2 = await openWith({ deviceId: { exact: nextId } }); } catch (e) { s2 = null; }
      if (!s2) continue;
      const old = stream;
      stream = s2;
      try { videoEl.srcObject = s2; await videoEl.play(); } catch (e) {}
      try { imageCapture = window.ImageCapture ? new window.ImageCapture(s2.getVideoTracks()[0]) : null; } catch (e) { imageCapture = null; }
      if (old) old.getTracks().forEach((x) => { try { x.stop(); } catch (e) {} });
      try { tuneTrack(s2.getVideoTracks()[0]); } catch (e) {}
      try {
        const st2 = (s2.getVideoTracks()[0].getSettings) ? s2.getVideoTracks()[0].getSettings() : {};
        debug.res = { w: st2.width || 0, h: st2.height || 0 };
        debug.rearIdx = (idx + n) % rearUsable.length;
        debug.track = s2.getVideoTracks()[0].label || '';
      } catch (e) {}
      try { await reapplyTorch('lens'); } catch (e) {}
      return true;
    }
    return false;
  }

  /* v10.207: نتأكد إن الستريم بيبعت فريمات فعلًا (بعض الأجهزة بترفض الدقة العالية وتفضل سودة) */
  function streamAlive(s, ms) {
    return new Promise((resolve) => {
      let done = false;
      const v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.setAttribute('playsinline', '');
      const fin = (val) => { if (done) return; done = true; try { v.pause(); v.srcObject = null; } catch (e) {} resolve(val); };
      try { v.srcObject = s; } catch (e) { return fin(null); }
      const to = setTimeout(() => fin(null), ms || 1100);
      const check = () => {
        if (done) return;
        if (v.videoWidth > 0 && v.videoHeight > 0) { clearTimeout(to); fin({ w: v.videoWidth, h: v.videoHeight }); return; }
        setTimeout(check, 80);
      };
      try { v.play().catch(() => {}); } catch (e) {}
      check();
    });
  }

  async function openWith(extra) {
    const md = navigator.mediaDevices;
    let lastErr = null;
    for (let i = 0; i < RES_LADDER.length; i++) {
      const v = Object.assign({ frameRate: { ideal: 15, max: 20 } }, RES_LADDER[i], extra || {});
      try {
        const s = await md.getUserMedia({ audio: false, video: v });
        const tr = s.getVideoTracks()[0];
        const st = (tr && tr.getSettings) ? tr.getSettings() : {};
        /* v10.207: مش كفاية إن الجهاز «يقبل» الدقة — لازم فعلاً يبعت فريمات */
        /* الدقة العالية بس هي اللي محتاجة تحقق (بتقبل وترجع سودة) — ٧٢٠p و٤٨٠p بناخدهم على طول */
        const high = (st.width || 0) >= 1600;
        /* v10.210: على أندرويد منعملش تحقق إضافي (بيأخّر البدء) — بناخد الدقة اللي رجعت فعلًا */
        const check = high && !IS_ANDROID;
        const live = (st.width && st.height && st.width >= 320) ? (check ? await streamAlive(s, 700) : { w: st.width, h: st.height }) : null;
        if (live) { debug.res = { w: live.w, h: live.h, step: i, req: st.width + 'x' + st.height, checked: high }; return s; }
        s.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
      } catch (e) { lastErr = e; }
    }
    if (lastErr) throw lastErr;
    return null;
  }

  async function openStream() {
    const md = navigator.mediaDevices;
    let s = null;
    try { s = await openWith({ facingMode: { exact: 'environment' } }); } catch (e) { s = null; }
    if (!s) { try { s = await openWith({ facingMode: 'environment' }); } catch (e) { s = null; } }
    if (!s) s = await openWith({});   /* آخر حل: أي كاميرا — والانعكاس بيتعالج لو طلعت أمامية */
    if (!s) throw new Error('camera-failed');

    /* الكاميرا الخلفية الرئيسية: نستثني الوايد/الماكرو، ولو فيه أكتر من واحدة نجربهم ونختار الأعلى دقة */
    try {
      const devs = (await md.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const track0 = s.getVideoTracks()[0];
      const st0 = track0.getSettings ? track0.getSettings() : {};
      const cur = devs.find(d => d.deviceId === st0.deviceId);
      const curLabel = (cur && cur.label) || track0.label || '';
      debug.track = curLabel || st0.deviceId || '';
      const backs = devs.filter(d => /back|rear|environment|خلفي/i.test(d.label || '') && !WIDE_RE.test(d.label || ''));
      const isBack = /back|rear|environment|خلفي/i.test(curLabel);
      const cands = (backs.length ? backs : devs.filter(d => /back|rear|environment|خلفي/i.test(d.label || ''))).slice(0, 3);
      if (!isBack || (cands.length && !cands.some(d => d.deviceId === st0.deviceId))) {
        let best = null, bestPx = 0, bestLabel = '';
        for (let i = 0; i < cands.length; i++) {
          let s2 = null;
          try { s2 = await openWith({ deviceId: { exact: cands[i].deviceId } }); } catch (e) { s2 = null; }
          if (!s2) continue;
          const st2 = s2.getVideoTracks()[0].getSettings ? s2.getVideoTracks()[0].getSettings() : {};
          const px = (st2.width || 0) * (st2.height || 0);
          if (px > bestPx) {
            if (best) best.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
            best = s2; bestPx = px; bestLabel = cands[i].label || cands[i].deviceId;
          } else { s2.getTracks().forEach(t => { try { t.stop(); } catch (e) {} }); }
        }
        if (best) {
          s.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
          s = best;
          debug.track = bestLabel;
        }
      }
      const tr = s.getVideoTracks()[0];
      const st = tr.getSettings ? tr.getSettings() : {};
      mirrored = (st.facingMode === 'user') || /front|user|أمامي/i.test((tr.label || '') + ' ' + debug.track);
      debug.mirrored = mirrored;
      debug.res = { w: st.width || 0, h: st.height || 0 };
    } catch (e) {}

    tuneTrack(s.getVideoTracks()[0]);
    return s;
  }

  /* v10.207: لو الكاميرا الأمامية — نقلب اللقطة قبل القراءة */
  function flipCanvas(c) {
    try {
      const cv = document.createElement('canvas');
      cv.width = c.width; cv.height = c.height;
      const cx = cv.getContext('2d');
      cx.translate(cv.width, 0); cx.scale(-1, 1);
      cx.drawImage(c, 0, 0);
      return cv;
    } catch (e) { return c; }
  }

  function stop() {
    active = false;
    if (loopTimer) { clearTimeout(loopTimer); loopTimer = 0; }
    /* v10.263: الفلاش يطفي فعليًا لما نسيب الكاميرا (المختبر لقاها شغالة بعد الخروج) */
    try {
      const t0 = stream && stream.getVideoTracks()[0];
      if (t0 && t0.applyConstraints) t0.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      torchOn = false;
      torchWanted = false;   /* v10.287: الخروج من الكاميرا يمسح رغبة الفلاش خالص */
      torchUser = false;
    } catch (e) {}
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
      stream = null;
    }
    imageCapture = null;
    torchOn = false;   /* v10.287: الجهاز بيطفي النور، والرغبة كمان بتتمسح في stop() */
    if (videoEl) { try { videoEl.srcObject = null; } catch (e) {} }
  }

  async function start(el, onCode, onState) {
    /* v10.287: جلسة كاميرا جديدة = فلاش مقفول دايماً */
    torchWanted = false;
    torchUser = false;
    torchOn = false;
    rearProbeStarted = false;
    rearUsable = [];
    videoEl = el;
    /* v10.177: تسخين الـWorker بدري — أول فك بعد التصوير يبقى سريع */
    try { const w = getBcWorker(); if (w) w.postMessage({ id: 0, warm: true }); } catch (e) {}
    onCodeCb = onCode;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onState && onState('unsupported');
      return false;
    }
    onState && onState('starting');
    try {
      stream = await openStream();
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      debug.error = (e && e.name) || 'error';
      onState && onState(denied ? 'denied' : 'error');
      return false;
    }
    el.srcObject = stream;
    try { await el.play(); } catch (e) {}
    try {
      if (window.ImageCapture) imageCapture = new window.ImageCapture(stream.getVideoTracks()[0]);
    } catch (e) { imageCapture = null; }

    const s = stream.getVideoTracks()[0].getSettings ? stream.getVideoTracks()[0].getSettings() : {};
    debug.videoRes = (s.width || 0) + 'x' + (s.height || 0);
    debug.startedAt = Date.now();
    debug.frames = 0;
    active = true;
    lastValue = ''; lastAt = 0;
    onState && onState('live');
    /* v10.263: لو المستخدم كان مشغّل الفلاش يترجع لما الكاميرا تعيد الفتح */
    await reapplyTorch('start');

    loadWasm().catch(() => { loadZXing().catch(() => { debug.error = 'no-decoder'; }); });

    const tick = async () => {
      if (!active) return;
      const t0 = (window.performance || Date).now();
      let vals = [];
      try {
        vals = await decodeFrame();
      } catch (e) {
        debug.error = (e && e.message) || 'decode-error';
      }
      debug.frames++;
      debug.lastMs = Math.round((window.performance || Date).now() - t0);
      /* v10.207: قياس زمن الفريم — الجهاز البطيء يقلل لقطات البيرست */
      try { perfMs = perfMs ? Math.round(perfMs * 0.7 + debug.lastMs * 0.3) : debug.lastMs; } catch (e) {}

      if (vals && vals.length) {
        const fresh = vals.filter(v => v && (v !== lastValue || Date.now() - lastAt > 2500));
        if (fresh.length) {
          lastValue = fresh[0]; lastAt = Date.now();
          onCodeCb && onCodeCb(fresh);
        }
      }
      if (active) loopTimer = setTimeout(tick, vals && vals.length ? 240 : 150);
    };
    tick();
    return true;
  }

  async function decodeFrame() {
    let src = videoEl, w = videoEl.videoWidth, h = videoEl.videoHeight;
    if (imageCapture) {
      try {
        const bmp = await imageCapture.grabFrame();
        if (bmp && bmp.width) { src = bmp; w = bmp.width; h = bmp.height; }
      } catch (e) { imageCapture = null; }
    }
    if (!w || !h) return [];

    frameNo++;
    const roi = { x: Math.round(w * 0.06), y: Math.round(h * 0.16), w: Math.round(w * 0.88), h: Math.round(h * 0.68) };
    const c1 = region(src, roi.x, roi.y, roi.w, roi.h, 1.4);
    debug.dark = meanLuma(c1) < 42;
    let vals = await readCanvas(c1);
    if (vals.length) return vals;

    const c2 = region(src, roi.x, roi.y, roi.w, roi.h, 2.2);
    vals = await readCanvas(c2);
    if (vals.length) return vals;

    if (frameNo % 10 === 0) {
      const sh = h * 0.16;
      for (let i = 0; i < 5; i++) {
        const sy = Math.round((h - sh) * (i / 4));
        const c = region(src, 0, sy, w, Math.round(sh), 2.2);
        vals = await readCanvas(c);
        if (vals.length) { debug.hit += '@strip'; return vals; }
      }
    }
    return [];
  }

  /* ---------- stills ---------- */
  function stillPlan(w, h) {
    const plan = [];
    plan.push({ sx: 0, sy: 0, sw: w, sh: h, f: 1 });
    plan.push({ sx: 0, sy: 0, sw: w, sh: h, f: 2 });
    const strips = 10;
    const sh = h * 0.15;
    for (let i = 0; i < strips; i++) {
      const sy = Math.round((h - sh) * (i / (strips - 1)));
      plan.push({ sx: 0, sy: sy, sw: w, sh: Math.round(sh), f: 3 });
    }
    const vstrips = 6;
    const sw = w * 0.26;
    for (let i = 0; i < vstrips; i++) {
      const sx = Math.round((w - sw) * (i / (vstrips - 1)));
      plan.push({ sx: sx, sy: 0, sw: Math.round(sw), sh: h, f: 3 });
    }
    const fine = 16;
    const fsh = h * 0.075;
    for (let i = 0; i < fine; i++) {
      const sy = Math.round((h - fsh) * (i / (fine - 1)));
      plan.push({ sx: 0, sy: sy, sw: w, sh: Math.round(fsh), f: 5 });
    }
    return plan;
  }

  async function decodeStillMulti(source, w, h, onProgress) {
    const out = [];
    const add = (list) => {
      (list || []).forEach(v => {
        const t = String(v || '').trim();
        if (t && out.indexOf(t) < 0) out.push(t);
      });
      return out;
    };
    const plan = stillPlan(w, h);
    for (let i = 0; i < plan.length; i++) {
      const p = plan[i];
      const c = region(source, p.sx, p.sy, p.sw, p.sh, p.f);
      add(await readCanvas(c));
      if (onProgress) onProgress(i + 1, plan.length, out.slice());
      if (out.filter(isImeiLike).length >= 2) break;
    }
    return out;
  }

  async function decodeStill(source, w, h) {
    const list = await decodeStillMulti(source, w, h);
    return list.length ? list[0] : '';
  }

  /* صورة ثابتة بأقصى دقة: takePhoto الأول (دقة السينسور)، وبعده grabFrame، وبعده إطار الفيديو */
  /* صورة ثابتة بدقة السينسور بس. مفيش بديل من فريم الفيديو — القراءة من صورة حقيقية */
  /* v10.154: وقت اللقطة بس بنرفع دقة التراك لأقصى دقة يدعمها، وبعدها بنرجع للخفيف */
  function withTimeout(pr, ms, label) {
    return Promise.race([pr, new Promise((res, rej) => setTimeout(() => rej(new Error(label || 'timeout')), ms))]);
  }
  async function bumpTrackForPhoto() {
    try {
      const t = stream && stream.getVideoTracks()[0];
      if (!t || !t.applyConstraints) return null;
      const caps = (t.getCapabilities && t.getCapabilities()) || {};
      const maxW = caps.width && caps.width.max ? caps.width.max : 1920;
      const maxH = caps.height && caps.height.max ? caps.height.max : 1080;
      const wantW = Math.min(maxW, 2560);
      const wantH = Math.min(maxH, 1440);
      const before = (t.getSettings && t.getSettings()) || {};
      const t0 = Date.now();
      await withTimeout(t.applyConstraints({ width: { ideal: wantW }, height: { ideal: wantH } }), 700, 'bump-timeout');
      /* نستنى لحد ما الفيديو نفسه يعلن المقاس الجديد (بحد أقصى 350 مللي) */
      const v = videoEl;
      const w0 = v ? v.videoWidth : 0;
      const t1 = Date.now();
      while (v && v.videoWidth <= w0 && Date.now() - t1 < 350) await new Promise((r) => setTimeout(r, 30));
      const after = (t.getSettings && t.getSettings()) || {};
      debug.photoBump = { from: (before.width || 0) + 'x' + (before.height || 0), to: (after.width || 0) + 'x' + (after.height || 0), video: v ? v.videoWidth + 'x' + v.videoHeight : '', ms: Date.now() - t0 };
      return before;
    } catch (e) { debug.photoBumpErr = (e && e.message) || (e && e.name) || 'bump-failed'; return null; }
  }
  async function restoreTrack(prev) {
    try {
      const t = stream && stream.getVideoTracks()[0];
      if (!t || !prev || !t.applyConstraints) return;
      await withTimeout(t.applyConstraints({ width: { ideal: prev.width || 1280 }, height: { ideal: prev.height || 720 }, frameRate: { ideal: 15, max: 20 } }), 600, 'restore-timeout');
    } catch (e) {}
    torchLog('after-restore');
    await reapplyTorch('restore');
    torchLog('after-reapply');
  }

  async function captureStill(el) {
    /* v10.153/154: لقطة واحدة بدقة عالية — ImageCapture الأول، ولو اتأخر أو فشل canvas من الفيديو */
    const tAll = Date.now();
    const prevC = await bumpTrackForPhoto();
    const video = el || videoEl;
    if (imageCapture && imageCapture.takePhoto) {
      try {
        const t0 = Date.now();
        const blob = await withTimeout(imageCapture.takePhoto(), 1500, 'photo-timeout');
        const bmp = await createImageBitmap(blob);
        if (bmp && bmp.width) {
          debug.still = { kind: 'photo', w: bmp.width, h: bmp.height, bytes: blob.size || 0, ms: Date.now() - t0, totalMs: Date.now() - tAll, preview: video ? video.videoWidth + 'x' + video.videoHeight : '' };
          await restoreTrack(prevC);
          return { src: bmp, w: bmp.width, h: bmp.height, kind: 'photo' };
        }
      } catch (e) { debug.stillErr = (e && e.message) || (e && e.name) || 'photo-failed'; }
    }
    if (video && video.videoWidth) {
      const t1 = Date.now();
      const w = video.videoWidth, h = video.videoHeight;
      let c = document.createElement('canvas');
      c.width = w; c.height = h;
      c.getContext('2d').drawImage(video, 0, 0, w, h);
      if (mirrored) c = flipCanvas(c);
      debug.still = { kind: 'canvas', w: w, h: h, bytes: 0, ms: Date.now() - t1, totalMs: Date.now() - tAll, mirrored: mirrored };
      await restoreTrack(prevC);
      return { src: c, w: w, h: h, kind: 'canvas' };
    }
    await restoreTrack(prevC);
    return null;
  }

  /* v10.169: مسار سريع — تمريرة واحدة على نسخة ١٢٨٠ رمادي (بدون خطة مناطق متعددة) */
  async function decodeFast(source, w, h, budgetMs) {
    /* v10.261: التمريرة المبكرة ليها ميزانية صارمة (٢.٥ ثانية) وبمحرّك الـworker بس.
       قبل كده كانت بتجرّب worker → wasm → native → zxing-js، ولما الفريم يطلع مش واضح
       كانت بتاخد ١٣–١٥ ثانية وترجع صفر وتأخّر التحليل الأساسي. التحليل الأساسي
       (decodeFastStill/decodeSource) لسه بيجرّب كل المحرّكات — التغطية الكاملة هناك. */
    try {
      const maxW = 1280;
      const k = Math.min(1, maxW / (w || 1));
      const W = Math.max(1, Math.round((w || 1) * k)), H = Math.max(1, Math.round((h || 1) * k));
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      if (!ctx) return [];
      ctx.drawImage(source, 0, 0, w, h, 0, 0, W, H);
      /* budget 0 = السلسلة الكاملة (worker → wasm → native → zxing) زي الأول */
      if (Number(budgetMs) === 0) return await readCanvas(c);
      const budget = Math.max(600, Math.min(4000, Number(budgetMs) || 2500));
      const t0 = Date.now();
      let out = [];
      try { out = await withTimeout(workerReadCanvas(c), budget, 'fast-budget'); } catch (e) { out = []; }
      debug.fast = { ms: Date.now() - t0, n: (out || []).length, budget: budget };
      return out || [];
    } catch (e) { return []; }
  }

  /* فك الباركود من صورة ثابتة: بنصغّرها الأول (الباركود بيتقرا عادي بمقاس أصغر) عشان السرعة */
  async function decodeSource(source, w, h, onProgress) {
    if (!w || !h) return [];
    const maxW = 1100;
    if (w <= maxW) return await decodeStillMulti(source, w, h, onProgress);
    const sc = maxW / w;
    const c = document.createElement('canvas');
    c.width = maxW; c.height = Math.max(1, Math.round(h * sc));
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try { ctx.drawImage(source, 0, 0, w, h, 0, 0, c.width, c.height); } catch (e) { return await decodeStillMulti(source, w, h, onProgress); }
    return await decodeStillMulti(c, c.width, c.height, onProgress);
  }

  function capture(el) {
    const w = el.videoWidth, h = el.videoHeight;
    if (!w || !h) return null;
    return region(el, 0, 0, w, h, 1);
  }

  async function decodeVideoFrame(el) {
    let src = el, w = el.videoWidth, h = el.videoHeight;
    if (imageCapture) {
      try {
        const bmp = await imageCapture.grabFrame();
        if (bmp && bmp.width) { src = bmp; w = bmp.width; h = bmp.height; }
      } catch (e) {}
    }
    if (!w || !h) return [];
    return await decodeStillMulti(src, w, h);
  }

  async function decodeFile(file, onProgress) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('image-load-failed'));
        im.src = url;
      });
      return await decodeStillMulti(img, img.naturalWidth || img.width, img.naturalHeight || img.height, onProgress);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  }

  /* ---------------- v10.173: الحدّة وقفل الفوكس ----------------
     درجة الحدّة = تباين لابلاسيان على نسخة ٤٨٠ بكسل من منتصف الإطار.
     معايَرة على ١٨ صورة حقيقية: الواضحة ٢٤٣٨–٦٤٣٨، البلورية/المهزوزة أقل من ١٢٠٠. */
  const SHARP_SIDE = 480;
  const BLUR_MIN = 1200;
  const STABLE_MIN = 1700;

  function sharpStats(src, w, h, side) {
    try {
      const W0 = w || (src && src.videoWidth) || 0, H0 = h || (src && src.videoHeight) || 0;
      if (!W0 || !H0) return null;
      const k = Math.min(1, (side || SHARP_SIDE) / Math.max(W0, H0));
      const W = Math.max(16, Math.round(W0 * k)), H = Math.max(16, Math.round(H0 * k));
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      /* منتصف ٧٢٪ من الإطار: الملصق في النص، والحواف برّه بتزوّد الدرجة كذب */
      const mx = W0 * 0.14, my = H0 * 0.14;
      ctx.drawImage(src, mx, my, W0 - 2 * mx, H0 - 2 * my, 0, 0, W, H);
      const d = ctx.getImageData(0, 0, W, H).data;
      const g = new Float32Array(W * H);
      let sum = 0;
      for (let i = 0, j = 0; i < d.length; i += 4, j++) {
        const v = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        g[j] = v; sum += v;
      }
      const mean = sum / (W * H);
      let lap = 0, lap2 = 0, n = 0;
      for (let y = 1; y < H - 1; y++) {
        const row = y * W;
        for (let x = 1; x < W - 1; x++) {
          const i = row + x;
          const v = 4 * g[i] - g[i - W] - g[i + W] - g[i - 1] - g[i + 1];
          lap += v; lap2 += v * v; n++;
        }
      }
      const lmean = lap / (n || 1);
      const score = Math.max(0, lap2 / (n || 1) - lmean * lmean);
      return { score: Math.round(score), mean: Math.round(mean) };
    } catch (e) { return null; }
  }

  function sharpLive(video) {
    if (!video || !video.videoWidth) return null;
    return sharpStats(video, video.videoWidth, video.videoHeight);
  }

  function waitFocus(track, ms) {
    return new Promise((res) => {
      let done = false;
      const fin = () => {
        if (done) return; done = true;
        try { track.removeEventListener('focus', fin); } catch (e) {}
        res();
      };
      try { track.addEventListener('focus', fin); } catch (e) { fin(); return; }
      setTimeout(fin, ms || 450);
    });
  }

  /* قبل اللقطة: فوكس أحادي ثم قفل عليه، وبعده قفل إكسبوجر لو المتصفح بيسمح */
  async function prepareShot() {
    const out = { locked: false };
    try {
      const t = stream && stream.getVideoTracks()[0];
      if (!t || !t.getCapabilities) return out;
      const caps = t.getCapabilities() || {};
      const st = (t.getSettings && t.getSettings()) || {};
      const fm = caps.focusMode || [];
      if (fm.indexOf('single-shot') >= 0) {
        try { await withTimeout(t.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] }), 500, 'focus-ss'); } catch (e) {}
        await waitFocus(t, 450);
        out.mode = 'single-shot';
        const st2 = (t.getSettings && t.getSettings()) || {};
        if (fm.indexOf('manual') >= 0 && st2.focusDistance != null) {
          try {
            await withTimeout(t.applyConstraints({ advanced: [{ focusMode: 'manual', focusDistance: st2.focusDistance }] }), 400, 'focus-lock');
            out.mode = 'manual'; out.dist = st2.focusDistance;
          } catch (e) {}
        }
      } else if (fm.indexOf('manual') >= 0 && st.focusDistance != null) {
        try {
          await withTimeout(t.applyConstraints({ advanced: [{ focusMode: 'manual', focusDistance: st.focusDistance }] }), 400, 'focus-lock');
          out.mode = 'manual'; out.dist = st.focusDistance;
        } catch (e) {}
      } else {
        await waitFocus(t, 320);
        out.mode = 'continuous';
      }
      const em = caps.exposureMode || [];
      if (em.indexOf('manual') >= 0) {
        const s3 = (t.getSettings && t.getSettings()) || {};
        const adv = { exposureMode: 'manual' };
        if (s3.exposureTime != null) adv.exposureTime = s3.exposureTime;
        if (s3.iso != null) adv.iso = s3.iso;
        try { await withTimeout(t.applyConstraints({ advanced: [adv] }), 400, 'exp-lock'); out.exposure = 'manual'; } catch (e) {}
      }
      /* v10.261: الفلاش بيترجع بعد آخر constraints في prepareShot — مش جوه فرع الإكسبوجر بس */
      await reapplyTorch('prepare');
      out.locked = true;
    } catch (e) { out.err = (e && e.name) || 'focus-failed'; }
    try { debug.focus = out; } catch (e) {}
    return out;
  }

  /* بعد اللقطة: نرجّع الفوكس والإكسبوجر تلقائي عشان المعاينة تفضل حيّة */
  async function unlockShot() {
    try {
      const t = stream && stream.getVideoTracks()[0];
      if (!t || !t.getCapabilities) return;
      const caps = t.getCapabilities() || {};
      const fm = caps.focusMode || [], em = caps.exposureMode || [], wm = caps.whiteBalanceMode || [];
      const adv = [];
      if (fm.indexOf('continuous') >= 0) adv.push({ focusMode: 'continuous' });
      if (em.indexOf('continuous') >= 0) adv.push({ exposureMode: 'continuous' });
      if (wm.indexOf('continuous') >= 0) adv.push({ whiteBalanceMode: 'continuous' });
      if (adv.length) await withTimeout(t.applyConstraints({ advanced: adv }), 500, 'unlock');
    } catch (e) {}
    await reapplyTorch('unlock');
  }

  /* v10.261: تسجيل حالة الفلاش الحقيقية من getSettings بعد كل تغيير constraints */
  function torchLog(ev, extra) {
    try {
      const t = stream && stream.getVideoTracks()[0];
      const st = (t && t.getSettings) ? (t.getSettings() || {}) : {};
      const d = { ev: ev, want: torchWanted, flag: torchOn, real: st.torch === true ? true : (st.torch === false ? false : 'n/a') };
      if (extra) Object.assign(d, extra);
      if (window.dlog) window.dlog('torch_state', d);
      debug.torchState = d;
    } catch (e) {}
  }

  async function setTorch(v, byUser) {
    /* v10.287: الرغبة في الفلاش = ضغطة المستخدم بس. أي تشغيل تلقائي مايترجّعش تاني */
    torchWanted = !!v && !!byUser;
    torchUser = !!v && !!byUser;
    if (!stream) return torchOn;
    const track = stream.getVideoTracks()[0];
    try {
      await track.applyConstraints({ advanced: [{ torch: !!v }] });
      torchOn = !!v;
      torchLog('set');
      return torchOn;
    } catch (e) { return torchOn; }
  }

  /* v10.261: أي applyConstraints (فوكس/مقاس/تعريض) بيطفي الفلاش على iOS وأغلفة أندرويد.
     بنرجّعه بعد كل تغيير constraints لو المستخدم طالبه. */
  async function reapplyTorch(reason) {
    try {
      if (!torchWanted || !torchUser) {
        /* v10.287: مفيش طلب مستخدم → نأكد إن الفلاش مقفول بعد أي تغيير constraints */
        try {
          const tk = stream.getVideoTracks()[0];
          if (tk && tk.applyConstraints) await tk.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
          torchOn = false;
        } catch (e) {}
        return false;
      }
      if (!stream) return false;
      const track = stream.getVideoTracks()[0];
      if (!track || !track.applyConstraints) return false;
      const st = (track.getSettings && track.getSettings()) || {};
      if (st.torch === true) { torchOn = true; return true; }
      await withTimeout(track.applyConstraints({ advanced: [{ torch: true }] }), 400, 'torch-reapply');
      torchOn = true;
      debug.torchReapply = String(reason || '');
      try { torchLog('reapply', { why: String(reason || '') }); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  /* لقطة أوضح واحدة من ٣–٥ لقطات متتالية */
  async function captureSharpest(el, n, onFirst) {
    n = Math.max(1, Math.min(5, n || 4));
    const video = el || videoEl;
    const tAll = Date.now();
    const prev = await bumpTrackForPhoto();
    const cands = [];
    try {
      if (imageCapture && imageCapture.grabFrame) {
        for (let i = 0; i < n; i++) {
          let fr = null;
          try { fr = await withTimeout(imageCapture.grabFrame(), 700, 'grab'); } catch (e) { break; }
          if (!fr || !fr.width) { try { fr && fr.close && fr.close(); } catch (e) {} break; }
          const c = document.createElement('canvas');
          c.width = fr.width; c.height = fr.height;
          c.getContext('2d').drawImage(fr, 0, 0);
          try { fr.close && fr.close(); } catch (e) {}
          const s = sharpStats(c, c.width, c.height);
          cands.push({ c, w: c.width, h: c.height, s: s ? s.score : 0, mean: s ? s.mean : 0, kind: 'grab' });
          /* v10.176: أول إطار بيبدأ عليه فك الباركود على طول — بالتوازي مع باقي اللقطات */
          if (i === 0 && typeof onFirst === 'function') { try { onFirst(cands[0]); } catch (e) {} }
          if (i < n - 1) await new Promise((r) => setTimeout(r, 55));
        }
      }
      if (!cands.length && imageCapture && imageCapture.takePhoto) {
        try {
          const blob = await withTimeout(imageCapture.takePhoto(), 1500, 'photo-timeout');
          const bmp = await createImageBitmap(blob);
          if (bmp && bmp.width) {
            const c = document.createElement('canvas');
            c.width = bmp.width; c.height = bmp.height;
            c.getContext('2d').drawImage(bmp, 0, 0);
            const s = sharpStats(c, c.width, c.height);
            cands.push({ c, w: c.width, h: c.height, s: s ? s.score : 0, mean: s ? s.mean : 0, kind: 'photo' });
          }
        } catch (e) { debug.stillErr = (e && e.message) || 'photo-failed'; }
      }
      if (!cands.length && video && video.videoWidth) {
        const w = video.videoWidth, h = video.videoHeight;
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        c.getContext('2d').drawImage(video, 0, 0, w, h);
        const s = sharpStats(c, w, h);
        cands.push({ c, w, h, s: s ? s.score : 0, mean: s ? s.mean : 0, kind: 'canvas' });
      }
    } finally {
      await restoreTrack(prev);
    }
    if (!cands.length) return null;
    let best = cands[0];
    for (let i = 1; i < cands.length; i++) if (cands[i].s > best.s) best = cands[i];
    const scores = cands.map((c) => c.s);
    debug.sharp = { scores: scores, best: best.s, n: cands.length, ms: Date.now() - tAll, kind: best.kind };
    return { src: best.c, w: best.w, h: best.h, kind: best.kind, sharp: best.s, mean: best.mean, scores: scores };
  }

  /* v10.287: طفي الفلاش فورًا وامسح أي رغبة (تبديل كاميرا/إخفاء التاب/الخروج) */
  async function torchOff(reason) {
    try {
      torchWanted = false;
      torchUser = false;
      const track = stream && stream.getVideoTracks()[0];
      if (track && track.applyConstraints) {
        await track.applyConstraints({ advanced: [{ torch: false }] }).catch(() => {});
      }
      torchOn = false;
      try { torchLog('hardoff', { why: String(reason || '') }); } catch (e) {}
    } catch (e) {}
    return false;
  }

  async function toggleTorch() {
    if (!stream) return false;
    const track = stream.getVideoTracks()[0];
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
      torchOn = !torchOn;
      torchWanted = torchOn;
      torchUser = torchOn;
      torchLog('toggle');
      return torchOn;
    } catch (e) {
      return false;
    }
  }

  window.Scanner = {
    start, stop, decodeFile, decodeVideoFrame, decodeCanvas: readCanvas, decodeStill,
    settings: () => {
      try {
        const t = stream && stream.getVideoTracks()[0];
        const st = (t && t.getSettings) ? t.getSettings() : {};
        return { w: st.width || 0, h: st.height || 0, aspect: st.width && st.height ? st.width / st.height : 0, facing: st.facingMode || '' };
      } catch (e) { return { w: 0, h: 0, aspect: 0, facing: '' }; }
    },
    captureStill, captureSharpest, warmWorker: () => { try { const w = getBcWorker(); if (w) w.postMessage({ id: 0, warm: true }); } catch (e) {} }, prepareShot, unlockShot, sharpStats, sharpLive, setTorch, torchOff, decodeMulti, BLUR_MIN, STABLE_MIN, focusAt, focusReset, isAndroid: () => IS_ANDROID, isWebView: () => IS_WEBVIEW, perf: () => perfMs, setPerf: (v) => { perfMs = v || 0; }, mirrored: () => mirrored,
    decodeSource, decodeFast, lastPositions: () => lastPositions.slice(),
    loadZXing, loadWasm, toggleTorch, capture,
    isActive: () => active,
    probeRear: probeRearCameras,
    rearCount: () => rearUsable.length,
    switchRear: switchRearCamera,
    torchAvailable: () => torchSupported,
    isTorchOn: () => torchOn,
    isTorchWanted: () => torchWanted,
    reapplyTorch,
    debug: () => Object.assign({}, debug, { active, torchOn, js: !!window.ZXing })
  };
})();
