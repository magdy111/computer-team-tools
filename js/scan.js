/* الكاميرا وقراءة الباركود: BarcodeDetector لو موجود، وإلا ZXing محلي */
(function () {
  const NATIVE_FORMATS = ['code_128', 'itf', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_39', 'code_93', 'codabar', 'qr_code', 'data_matrix'];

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
  let torchSupported = false;
  let frameNo = 0;

  const debug = {
    frames: 0, lastMs: 0, hit: '', videoRes: '', track: '', torch: false,
    native: false, error: '', startedAt: 0, dark: false
  };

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
  function crop(source, sw, sh, sx, sy, cw, ch, maxSide) {
    let tw = cw, th = ch;
    if (maxSide && Math.max(tw, th) > maxSide) {
      const k = maxSide / Math.max(tw, th);
      tw = Math.round(tw * k); th = Math.round(th * k);
    }
    const c = document.createElement('canvas');
    c.width = tw; c.height = th;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, sx, sy, cw, ch, 0, 0, tw, th);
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

  /* ---------- detectors ---------- */
  async function nativeDetect(canvas) {
    if (!('BarcodeDetector' in window)) return null;
    try {
      if (!detector) {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const use = NATIVE_FORMATS.filter(f => supported.indexOf(f) >= 0);
        if (!use.length) return null;
        detector = new window.BarcodeDetector({ formats: use });
        debug.native = true;
      }
      const out = await detector.detect(canvas);
      if (out && out.length) {
        const hit = out.find(o => o.rawValue) || out[0];
        return hit && hit.rawValue ? String(hit.rawValue).trim() : '';
      }
      return '';
    } catch (e) {
      return null;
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
    hints.set(Z.DecodeHintType.ALSO_INVERTED, true);
    reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    return reader;
  }

  function luminanceSource(Z, canvas) {
    try {
      if (Z.HTMLCanvasElementLuminanceSource) return new Z.HTMLCanvasElementLuminanceSource(canvas);
    } catch (e) {}
    // احتياطي: تحويل يدوي RGBA → رمادي
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const luma = new Uint8ClampedArray(canvas.width * canvas.height);
    for (let i = 0, j = 0; i < img.data.length; i += 4, j++) {
      luma[j] = (img.data[i] * 299 + img.data[i + 1] * 587 + img.data[i + 2] * 114) / 1000;
    }
    return new Z.RGBLuminanceSource(luma, canvas.width, canvas.height);
  }

  async function zxingDecode(canvas) {
    const Z = await loadZXing();
    const rd = getReader(Z);
    const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(luminanceSource(Z, canvas)));
    try {
      const res = rd.decode(bitmap);
      const txt = res && (typeof res.getText === 'function' ? res.getText() : res.text);
      if (txt) {
        const fmt = res && res.getBarcodeFormat ? res.getBarcodeFormat() : '';
        debug.hit = 'zxing' + (fmt ? ':' + fmt : '');
      }
      return txt ? String(txt).trim() : '';
    } catch (e) {
      return '';
    }
  }

  async function decodeCanvas(canvas) {
    const v = await nativeDetect(canvas);
    if (v) { debug.hit = 'native'; return v; }
    return await zxingDecode(canvas);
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

  async function openStream() {
    const md = navigator.mediaDevices;
    const base = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };
    const tries = [
      { audio: false, video: Object.assign({ facingMode: { exact: 'environment' } }, base) },
      { audio: false, video: Object.assign({ facingMode: 'environment' }, base) },
      { audio: false, video: base }
    ];
    let s = null, lastErr = null;
    for (let i = 0; i < tries.length; i++) {
      try { s = await md.getUserMedia(tries[i]); break; } catch (e) { lastErr = e; }
    }
    if (!s) throw lastErr || new Error('camera-failed');

    // تأكد إنها الكاميرا الخلفية، وإلا بدّلها
    try {
      const devs = (await md.enumerateDevices()).filter(d => d.kind === 'videoinput');
      const track = s.getVideoTracks()[0];
      const st = track.getSettings ? track.getSettings() : {};
      const cur = devs.find(d => d.deviceId === st.deviceId);
      const curLabel = (cur && cur.label) || track.label || '';
      const isBack = /back|rear|environment|خلفي/i.test(curLabel);
      const back = devs.find(d => /back|rear|environment|خلفي/i.test(d.label || ''));
      debug.track = curLabel || st.deviceId || '';
      if (!isBack && back && back.deviceId !== st.deviceId) {
        const s2 = await md.getUserMedia({ audio: false, video: Object.assign({ deviceId: { exact: back.deviceId } }, base) });
        s.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
        s = s2;
        debug.track = back.label || back.deviceId;
      }
    } catch (e) {}

    const track = s.getVideoTracks()[0];
    tuneTrack(track);
    return s;
  }

  function stop() {
    active = false;
    if (loopTimer) { clearTimeout(loopTimer); loopTimer = 0; }
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
      stream = null;
    }
    imageCapture = null;
    torchOn = false;
    if (videoEl) { try { videoEl.srcObject = null; } catch (e) {} }
  }

  async function start(el, onCode, onState) {
    videoEl = el;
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

    loadZXing().catch(() => { debug.error = 'zxing-load-failed'; });

    const tick = async () => {
      if (!active) return;
      const t0 = (window.performance || Date).now();
      let val = '';
      try {
        val = await decodeFrame();
      } catch (e) {
        debug.error = (e && e.message) || 'decode-error';
      }
      debug.frames++;
      debug.lastMs = Math.round((window.performance || Date).now() - t0);

      if (val && (val !== lastValue || Date.now() - lastAt > 2500)) {
        lastValue = val; lastAt = Date.now();
        onCodeCb && onCodeCb(val);
      }
      if (active) loopTimer = setTimeout(tick, val ? 220 : 160);
    };
    tick();
    return true;
  }

  async function decodeFrame() {
    let src = videoEl, w = videoEl.videoWidth, h = videoEl.videoHeight;

    // صورة كاملة الدقة من ImageCapture لو المتصفح بيدعمها (أدق من فريم الفيديو)
    if (imageCapture) {
      try {
        const bmp = await imageCapture.grabFrame();
        if (bmp && bmp.width) { src = bmp; w = bmp.width; h = bmp.height; }
      } catch (e) { imageCapture = null; }
    }
    if (!w || !h) return '';

    frameNo++;
    const roi = { x: Math.round(w * 0.06), y: Math.round(h * 0.18), w: Math.round(w * 0.88), h: Math.round(h * 0.64) };
    const slow = debug.lastMs > 260;
    const plans = [
      { sx: roi.x, sy: roi.y, sw: roi.w, sh: roi.h, max: slow ? 1100 : 1500 },
      { sx: roi.x, sy: roi.y, sw: roi.w, sh: roi.h, max: 0 },
      { sx: roi.x, sy: roi.y, sw: roi.w, sh: roi.h, max: 900 }
    ];
    if (slow) plans.splice(1, 1);
    if (frameNo % 5 === 0) plans.push({ sx: 0, sy: 0, sw: w, sh: h, max: 1400 });

    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      const c = crop(src, w, h, p.sx, p.sy, p.sw, p.sh, p.max);
      if (i === 0) debug.dark = meanLuma(c) < 42;
      const v = await decodeCanvas(c);
      if (v) { debug.hit += '@' + (p.max || 'native'); return v; }
    }
    return '';
  }

  /* ---------- stills ---------- */
  async function decodeStill(source, w, h) {
    const full = crop(source, w, h, 0, 0, w, h, 0);
    const plans = [
      { sx: 0, sy: 0, sw: w, sh: h, max: 2200 },
      { sx: 0, sy: 0, sw: w, sh: h, max: 0 },
      { sx: Math.round(w * 0.06), sy: Math.round(h * 0.18), sw: Math.round(w * 0.88), sh: Math.round(h * 0.64), max: 0 }
    ];
    for (let i = 0; i < plans.length; i++) {
      const p = plans[i];
      const c = crop(source, w, h, p.sx, p.sy, p.sw, p.sh, p.max);
      const v = await decodeCanvas(c);
      if (v) return v;
    }
    // محاولة أخيرة على الصورة المقلوبة الألوان (ملصقات فاتحة على خلفية داكنة)
    try {
      const Z = await loadZXing();
      const base = new Z.HTMLCanvasElementLuminanceSource(full);
      const inv = new Z.InvertedLuminanceSource(base);
      const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(inv));
      const res = getReader(Z).decode(bitmap);
      const txt = res && (typeof res.getText === 'function' ? res.getText() : res.text);
      if (txt) return String(txt).trim();
    } catch (e) {}
    return '';
  }

  function capture(el) {
    const w = el.videoWidth, h = el.videoHeight;
    if (!w || !h) return null;
    return crop(el, w, h, 0, 0, w, h, 0);
  }

  async function decodeVideoFrame(el) {
    let src = el, w = el.videoWidth, h = el.videoHeight;
    if (imageCapture) {
      try {
        const bmp = await imageCapture.grabFrame();
        if (bmp && bmp.width) { src = bmp; w = bmp.width; h = bmp.height; }
      } catch (e) {}
    }
    if (!w || !h) return '';
    return await decodeStill(src, w, h);
  }

  async function decodeFile(file) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = () => reject(new Error('image-load-failed'));
        im.src = url;
      });
      return await decodeStill(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }
  }

  async function toggleTorch() {
    if (!stream) return false;
    const track = stream.getVideoTracks()[0];
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
      torchOn = !torchOn;
      return torchOn;
    } catch (e) {
      return false;
    }
  }

  window.Scanner = {
    start, stop, decodeFile, decodeVideoFrame, decodeCanvas, decodeStill,
    loadZXing, toggleTorch, capture,
    isActive: () => active,
    torchAvailable: () => torchSupported,
    isTorchOn: () => torchOn,
    debug: () => Object.assign({}, debug, { active, torchOn, zxing: !!window.ZXing })
  };
})();
