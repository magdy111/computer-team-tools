/* الكاميرا وقراءة الباركود: BarcodeDetector لو موجود، وإلا ZXing محلي */
(function () {
  const FORMATS = ['code_128', 'ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_39', 'itf', 'qr_code'];
  let zxingPromise = null;
  let stream = null;
  let videoEl = null;
  let loopTimer = 0;
  let active = false;
  let lastValue = '';
  let lastAt = 0;
  let detector = null;

  function loadZXing() {
    if (window.ZXing) return Promise.resolve(window.ZXing);
    if (zxingPromise) return zxingPromise;
    zxingPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'vendor/zxing.min.js';
      s.async = true;
      s.onload = () => resolve(window.ZXing);
      s.onerror = () => reject(new Error('zxing-load-failed'));
      document.head.appendChild(s);
    });
    return zxingPromise;
  }

  function canvasFrom(source, w, h, maxSide) {
    let sw = w, sh = h;
    if (maxSide && Math.max(sw, sh) > maxSide) {
      const k = maxSide / Math.max(sw, sh);
      sw = Math.round(sw * k); sh = Math.round(sh * k);
    }
    const c = document.createElement('canvas');
    c.width = sw; c.height = sh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(source, 0, 0, sw, sh);
    return c;
  }

  async function nativeDetect(canvas) {
    if (!('BarcodeDetector' in window)) return null;
    try {
      if (!detector) {
        const supported = await window.BarcodeDetector.getSupportedFormats();
        const use = FORMATS.filter(f => supported.indexOf(f) >= 0);
        if (!use.length) return null;
        detector = new window.BarcodeDetector({ formats: use });
      }
      const out = await detector.detect(canvas);
      if (out && out.length) {
        const hit = out.find(o => o.rawValue) || out[0];
        return hit && hit.rawValue ? String(hit.rawValue).trim() : null;
      }
      return '';
    } catch (e) {
      return null;
    }
  }

  async function zxingDecode(canvas) {
    const Z = await loadZXing();
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const hints = new Map();
    const BF = Z.BarcodeFormat;
    hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [
      BF.CODE_128, BF.EAN_13, BF.EAN_8, BF.UPC_A, BF.UPC_E, BF.CODE_39, BF.ITF, BF.QR_CODE, BF.DATA_MATRIX
    ]);
    hints.set(Z.DecodeHintType.TRY_HARDER, true);
    const reader = new Z.MultiFormatReader();
    reader.setHints(hints);
    const source = new Z.RGBLuminanceSource(img.data, canvas.width, canvas.height);
    const bitmap = new Z.BinaryBitmap(new Z.HybridBinarizer(source));
    try {
      const res = reader.decode(bitmap);
      const txt = res && (typeof res.getText === 'function' ? res.getText() : res.text);
      return txt ? String(txt).trim() : '';
    } catch (e) {
      return '';
    }
  }

  async function decodeCanvas(canvas) {
    let v = await nativeDetect(canvas);
    if (v) return v;
    return await zxingDecode(canvas);
  }

  async function decodeStill(source, w, h) {
    const tries = [1600, 2200, 0];
    for (let i = 0; i < tries.length; i++) {
      const c = canvasFrom(source, w, h, tries[i]);
      const v = await decodeCanvas(c);
      if (v) return v;
    }
    return '';
  }

  function stop() {
    active = false;
    if (loopTimer) { clearTimeout(loopTimer); loopTimer = 0; }
    if (stream) {
      stream.getTracks().forEach(t => { try { t.stop(); } catch (e) {} });
      stream = null;
    }
    if (videoEl) { try { videoEl.srcObject = null; } catch (e) {} }
  }

  async function start(el, onCode, onState) {
    videoEl = el;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      onState && onState('unsupported');
      return false;
    }
    onState && onState('starting');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }
      });
    } catch (e) {
      onState && onState(e && (e.name === 'NotAllowedError' || e.name === 'SecurityError') ? 'denied' : 'error');
      return false;
    }
    el.srcObject = stream;
    try { await el.play(); } catch (e) {}
    active = true;
    onState && onState('live');

    const tick = async () => {
      if (!active) return;
      const vw = el.videoWidth, vh = el.videoHeight;
      if (vw && vh) {
        const c = canvasFrom(el, vw, vh, 900);
        const val = await decodeCanvas(c);
        const now = Date.now();
        if (val && (val !== lastValue || now - lastAt > 2500)) {
          lastValue = val; lastAt = now;
          onCode && onCode(val);
        }
      }
      if (active) loopTimer = setTimeout(tick, 320);
    };
    tick();
    return true;
  }

  function capture(el) {
    const w = el.videoWidth, h = el.videoHeight;
    if (!w || !h) return null;
    return canvasFrom(el, w, h, 0);
  }

  async function decodeVideoFrame(el) {
    const c = capture(el);
    if (!c) return '';
    return await decodeCanvas(c);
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

  window.Scanner = { start, stop, decodeFile, decodeVideoFrame, loadZXing, isActive: () => active };
})();
