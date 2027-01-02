/* قصّة الملصق — تتولد وقت الحفظ، تفضل على الجهاز، وتترفع على مسار باينري منفصل عن /push
   v10.667 (قرار مجدي ١:٥٥ص): قصّة واحدة للملصق · صندوق الملصق المكتشف · أقصى عرض ١٤٠٠px
   · جودة ٠٫٩. الرفع مسار منفصل تمامًا: الحفظ يخلص ويعرض «تم» فورًا.
   القواعد الملزمة:
   - مفيش حذف من الجهاز غير بعد رد السيرفر بالتأكيد (2xx). مفيش حذف صامت في أي حالة.
   - الفشل بيسيب القصّة في الطابور وبيظهر في العدّاد.
   - مفيش base64 جوه /push. الجسم هنا Blob خام. */
(function () {
  const NAME = 'imei-photo';
  const STORE = 'queue';
  const VER = 1;
  /* v10.729 (قرار مجدي ٩:٢٥ — سقف الرفع نزل): أطول ضلع ١٢٨٠px · JPEG q0.72 ·
     الهدف ≤١٥٠ كيلو · سقف صارم ٢٠٠ كيلو (السيرفر بيرفض فوقه 413، والريكورد يتسجل
     بدون صورة). السبب: R2 المجاني ١٠ جيجا و٩٠ يوم احتفاظ × ٦٨٠ صورة/يوم ⇒ متوسط
     الصورة لازم يفضل تحت ١٦٣ كيلو. */
  /* v10.1098 (قرار السيرفر ٩:١٨): الصور كانت بتترفع بالحجم الكامل وبتاكل ٢٨.٥٪ من
     ميزانية اليوم. القاعدة: ٦٤٠px · جودة ٠٫٦ — نفس القرار بيحل تخزين localStorage كمان. */
  const MAX_W = 640;
  const QUALITY = 0.6;
  const TARGET_KB = 150;
  const HARD_KB = 200;
  /* مسار الرفع بيتحدد من السيرفر. لحد ما يتقال، الطابور بيجمع على الجهاز
     والعدّاد بيوري العدد — مفيش محاولة على مسار مخمّن. */
  const PATH = '/photo';
  const BACKOFF = [10, 30, 60, 120, 300, 600];
  const TMO = 45000;

  let cfg = { base: '', path: PATH, headers: null, log: null };
  let dbp = null;
  let flushing = false;
  let timer = null;
  let listeners = [];

  function log(ev, data) {
    try { if (typeof cfg.log === 'function') cfg.log(ev, data); } catch (e) {}
  }

  function idbErr(code, extra) {
    const e = new Error(code);
    e.name = 'PhotoDBError';
    e.code = code;
    if (extra) e.detail = String(extra);
    return e;
  }

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(NAME, VER); } catch (e) { dbp = null; reject(idbErr('photo_idb_unavailable', e && e.message)); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const st = db.createObjectStore(STORE, { keyPath: 'id' });
          st.createIndex('createdAt', 'createdAt');
        }
      };
      req.onblocked = () => { dbp = null; reject(idbErr('photo_idb_blocked')); };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; };
        resolve(db);
      };
      req.onerror = () => { dbp = null; reject(idbErr('photo_idb_error', req.error && req.error.name)); };
    });
    return dbp;
  }

  function store(mode) {
    return open().then((db) => db.transaction(STORE, mode).objectStore(STORE));
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function emit(detail) {
    listeners.forEach((fn) => { try { fn(detail || null); } catch (e) {} });
  }

  /* ---------- القصّة ---------- */

  /* الصندوق ممكن ييجي بشكلين: {x,y,w,h} ببكسل الصورة (detectLabel)
     أو {vx,vy,vw,vh} ببكسل الصورة (detectLabelAdaptive). الاتنين بيكتفوا هنا. */
  function normRect(r, iw, ih) {
    if (!r) return null;
    let x = (r.x != null ? r.x : r.vx);
    let y = (r.y != null ? r.y : r.vy);
    let w = (r.w != null ? r.w : r.vw);
    let h = (r.h != null ? r.h : r.vh);
    [x, y, w, h] = [Number(x), Number(y), Number(w), Number(h)];
    if (!isFinite(x) || !isFinite(y) || !isFinite(w) || !isFinite(h)) return null;
    if (w < 8 || h < 8) return null;
    const x0 = Math.max(0, Math.min(iw - 8, x));
    const y0 = Math.max(0, Math.min(ih - 8, y));
    const x1 = Math.max(x0 + 8, Math.min(iw, x + w));
    const y1 = Math.max(y0 + 8, Math.min(ih, y + h));
    return { x: Math.round(x0), y: Math.round(y0), w: Math.round(x1 - x0), h: Math.round(y1 - y0) };
  }

  /* القصّة نفسها: صندوق الملصق المكتشف، أقصى عرض ١٤٠٠px، جودة ٠٫٩ (قرار مجدي ١:٥٧ص) */
  function cropCanvas(still, rect) {
    const iw = Number(still && (still.w || (still.src && still.src.naturalWidth))) || 0;
    const ih = Number(still && (still.h || (still.src && still.src.naturalHeight))) || 0;
    const src = still && still.src;
    if (!src || !iw || !ih) return null;
    const r = normRect(rect, iw, ih);
    if (!r) return null;
    const sc = Math.min(1, MAX_W / r.w);
    const cw = Math.max(1, Math.round(r.w * sc));
    const ch = Math.max(1, Math.round(r.h * sc));
    const c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    try { ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, cw, ch); }
    catch (e) { return null; }
    return { canvas: c, w: cw, h: ch, box: r };
  }

  function encode(canvas) {
    return new Promise((resolve, reject) => {
      const done = (blob) => {
        if (!blob) { reject(idbErr('photo_encode_failed')); return; }
        resolve(blob);
      };
      try {
        if (typeof canvas.toBlob === 'function') {
          canvas.toBlob((b) => done(b), 'image/jpeg', QUALITY);
        } else {
          const url = canvas.toDataURL('image/jpeg', QUALITY);
          const bin = atob(String(url).split(',')[1] || '');
          const arr = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
          done(new Blob([arr], { type: 'image/jpeg' }));
        }
      } catch (e) { reject(idbErr('photo_encode_error', e && e.message)); }
    });
  }

  /* v10.729: نسخة العرض اللي بتترفع — بتتصغّر لحد ما تدخل تحت السقف الصارم.
     كل خطوة بتتسجل upload_size / upload_after_compress، والفشل بيتسجل photo_skipped
     بالسبب والحجم — مفيش رفع صامت ولا صمت على الرفض. */
  async function encodeUnderCap(canvas) {
    let blob = await encode(canvas);
    const first = blob ? blob.size : 0;
    try { log('upload_size', { kb: Math.round(first / 1024), w: canvas.width, h: canvas.height }); } catch (e) {}
    if (!blob) return { blob: null, size: 0, skipped: 'encode_failed' };
    if (first <= HARD_KB * 1024) { try { log('upload_after_compress', { kb: Math.round(first / 1024), pass: 0, w: canvas.width, h: canvas.height }); } catch (e) {} return { blob: blob, size: first, skipped: '' }; }
    let cur = canvas, q = QUALITY, tries = 0;
    while (blob && blob.size > HARD_KB * 1024 && tries < 4) {
      tries++;
      const k = blob.size > HARD_KB * 1024 * 1.6 ? 0.75 : 0.88;
      const nc = document.createElement('canvas');
      nc.width = Math.max(1, Math.round(cur.width * k));
      nc.height = Math.max(1, Math.round(cur.height * k));
      const nx = nc.getContext('2d');
      nx.imageSmoothingEnabled = true; nx.imageSmoothingQuality = 'high';
      nx.drawImage(cur, 0, 0, nc.width, nc.height);
      cur = nc;
      q = Math.max(0.4, q - 0.1);
      blob = await new Promise((res) => { try { cur.toBlob((b) => res(b), 'image/jpeg', q); } catch (e) { res(null); } });
      try { log('upload_after_compress', { kb: blob ? Math.round(blob.size / 1024) : 0, pass: tries, w: cur.width, h: cur.height, q: Math.round(q * 100) / 100 }); } catch (e) {}
    }
    if (!blob || blob.size > HARD_KB * 1024) {
      try { log('photo_skipped', { reason: 'too_big', size: blob ? blob.size : 0, kb: blob ? Math.round(blob.size / 1024) : 0, w: cur.width, h: cur.height }); } catch (e) {}
      return { blob: null, size: blob ? blob.size : 0, skipped: 'too_big' };
    }
    return { blob: blob, size: blob.size, skipped: '' };
  }

  function newId() {
    return 'ph-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  /* ---------- الطابور ---------- */

  async function put(item) {
    const st = await store('readwrite');
    return wrap(st.put(item));
  }

  async function all() {
    const st = await store('readonly');
    const rows = await wrap(st.getAll());
    return (rows || []).sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  }

  async function bytes() {
    try {
      const rows = await all();
      return rows.reduce((a, r) => a + (Number(r && r.bytes) || 0), 0);
    } catch (e) { return 0; }
  }

  async function count() {
    try {
      const st = await store('readonly');
      return await wrap(st.count());
    } catch (e) { return 0; }
  }

  /* بتقرا العنصر من التخزين نفسه بعد الكتابة — مش بنثق في نجاح put لوحده.
     ده اللي بيسمح بمسح الأصل: القصّة لازم تكون مكتوبة **ومقروءة** الأول. */
  async function verify(id) {
    try {
      const st = await store('readonly');
      const it = await wrap(st.get(id));
      if (!it || !it.blob) return false;
      const sz = Number(it.blob.size) || 0;
      if (!sz) return false;
      if (Number(it.bytes) && sz !== Number(it.bytes)) return false;
      if (!it.w || !it.h) return false;
      return true;
    } catch (e) { return false; }
  }

  async function del(id) {
    const st = await store('readwrite');
    return wrap(st.delete(id));
  }

  /* ---------- الرفع ---------- */

  function endpoint() {
    const base = String(cfg.base || '').replace(/\/+$/, '');
    const path = String(cfg.path || PATH);
    if (!base) return '';
    return base + (path.charAt(0) === '/' ? path : '/' + path);
  }

  function retryDelay(tries) {
    const i = Math.max(0, Math.min(BACKOFF.length - 1, (Number(tries) || 1) - 1));
    return BACKOFF[i] * 1000;
  }

  function schedule(delay) {
    if (timer) { clearTimeout(timer); timer = null; }
    count().then((n) => {
      if (!n) return;
      const d = Number(delay);
      timer = setTimeout(() => { timer = null; flush(); }, isFinite(d) && d > 0 ? d : retryDelay(1));
    }).catch(() => {});
  }

  async function uploadOne(item) {
    const url = endpoint();
    if (!url) return { ok: false, why: 'no_endpoint' };
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const to = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, TMO) : null;
    try {
      const h = { 'content-type': 'image/jpeg', 'x-record-id': String(item.recId || '') };
      try {
        const extra = (typeof cfg.headers === 'function') ? (cfg.headers() || {}) : {};
        Object.keys(extra).forEach((k) => { if (extra[k]) h[k] = extra[k]; });
      } catch (e) {}
      h['x-photo-id'] = String(item.id || '');
      h['x-photo-w'] = String(item.w || '');
      h['x-photo-h'] = String(item.h || '');
      if (item.meta && item.meta.model) h['x-photo-model'] = String(item.meta.model).slice(0, 64);
      const res = await fetch(url, { method: 'POST', headers: h, body: item.blob, signal: ctl ? ctl.signal : undefined });
      let key = '', skipped = '';
      try {
        const j = await res.clone().json();
        key = String((j && (j.img_key || j.key || j.id)) || '');
        skipped = String((j && j.skipped) || '');
      } catch (e) { key = ''; skipped = ''; }
      /* v10.970 (CI-16): ٢xx من غير مفتاح مش نجاح — إلا حالة واحدة مقصودة:
         photo_policy='not_needed' بترجع 200 + skipped:'photo_not_needed' + img_key فاضي.
         في الحالتين التانية مفيش مفتاح = فشل، والأصل يفضل على الجهاز ويتعاد. */
      /* v10.972: skipped:'photo_not_needed' مش نجاح — السيرفر بيقول إن السجل مش محتاج
         صورة، والأصل كان بيتمسح في السكوت. القاعدة: مفيش مفتاح = مفيش رفع. */
      const __why = (res.ok && !String(key || '').trim()) ? (skipped === 'photo_not_needed' ? 'not_needed' : 'no_key') : '';
      if (__why) { try { log('photo_upload_no_key', { status: res.status, why: __why, rec: String(item.recId || '').slice(0, 10) }); } catch (e) {} }
      return { ok: !!res.ok && !!key, status: res.status, key: key, skipped: skipped, why: __why };
    } catch (e) {
      return { ok: false, why: String((e && (e.name + ':' + e.message)) || e).slice(0, 80) };
    } finally {
      if (to) clearTimeout(to);
    }
  }

  /* v10.1200: سقف محاولات لعنصر الصورة قبل ما يتعلّم 'failed' ويتخطّى. */
  const MAX_TRIES = 5;
  async function flush(force) {
    if (flushing) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) { schedule(retryDelay(1)); return; }
    flushing = true;
    try {
      const rows = await all();
      for (const it of rows) {
        if (!it || !it.blob) { continue; }   /* مفيش بلوب = مش بنحذفه ولا بنبلعه */
        /* v10.972: اللي السيرفر قال عليه «مش محتاج» بيتحفظ على الجهاز ومش بيتعاد
           كل دورة — بيتعاد بس لما حد يدوس «أعد المحاولة» (force). */
        if (it.hold && !force) { continue; }
        if (it.hold && force) { it.hold = ''; }
        const r = await uploadOne(it);
        if (r.ok) {
          /* الحذف من الجهاز بعد تأكيد السيرفر بس */
          await del(it.id);
          log('photo_uploaded', { id: String(it.id), rec: String(it.recId || '').slice(0, 10), kb: Math.round((it.bytes || 0) / 1024), key: String(r.key || ''), skipped: String(r.skipped || '') });
          emit({ type: 'uploaded', recId: it.recId, key: r.key || '', skipped: r.skipped || '', kb: Math.round((it.bytes || 0) / 1024), kind: (it.meta && it.meta.kind) || '' });
        } else if (r.why === 'not_needed') {
          /* الصورة بتفضل على الجهاز، والسجل بيتعلّم، والناس بتتعرف — مش سكوت */
          it.hold = 'not_needed';
          it.tries = (Number(it.tries) || 0) + 1;
          it.lastErr = 'not_needed';
          it.lastTryAt = new Date().toISOString();
          await put(it);
          log('photo_not_stored', { id: String(it.id), rec: String(it.recId || '').slice(0, 10), kb: Math.round((it.bytes || 0) / 1024) });
          emit({ type: 'not_stored', recId: it.recId, kb: Math.round((it.bytes || 0) / 1024), kind: (it.meta && it.meta.kind) || '', why: 'not_needed' });
          /* v10.1200 (بند ٤١ — طابور الصور بيقف عند أول فشل): عنصر «مش محتاج» مش سبب
             لوقف الطابور. بيتعلّم وبيتخطّى، والباقي بيكمّل. */
          continue;
        } else {
          const tries = (Number(it.tries) || 0) + 1;
          it.tries = tries;
          it.lastErr = String(r.status || r.why || 'fail');
          it.lastTryAt = new Date().toISOString();
          await put(it);
          log('photo_upload_fail', { id: String(it.id), tries: tries, why: it.lastErr.slice(0, 40), status: Number(r.status) || 0 });
          /* v10.1200 (بند ٤١): كان `break` — عنصر واحد مرفوض بيوقف كل اللي بعده للأبد.
             بقى `continue` مع سقف محاولات: بعد MAX_TRIES العنصر يتعلّم 'failed' ويتخطّى
             في الدورات الجاية، والباقي بيرتفع. */
          if (tries >= MAX_TRIES) { it.hold = 'failed'; await put(it); log('photo_hold_failed', { id: String(it.id), tries: tries }); }
          continue;
        }
      }
    } catch (e) {
      log('photo_flush_error', { m: String((e && e.message) || e).slice(0, 60) });
    } finally {
      flushing = false;
      count().then((n) => { if (n) schedule(retryDelay(1)); }).catch(() => {});
      emit();
    }
  }

  /* تنزيل القصّة الكاملة من السيرفر عند الطلب. أوفلاين = رسالة، مش محاولة مستمرة. */
  async function fetchImage(key) {
    if (!key) return { err: 'nokey' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { err: 'offline' };
    const base = String(cfg.base || '').replace(/\/+$/, '');
    const url = base + String(cfg.getPath || '/photo') + '?key=' + encodeURIComponent(String(key));
    const ctl = (typeof AbortController === 'function') ? new AbortController() : null;
    const to = ctl ? setTimeout(() => { try { ctl.abort(); } catch (e) {} }, TMO) : null;
    try {
      /* v10.1005: السيرفر بقى بيطلب هوية على قراية الصورة (403 missing_device_id)،
         والقراية كانت بلا هيدرز خالص — كل صورة في التطبيق كانت بتطلع «مش موجودة»
         وهي على السيرفر. بنبعت نفس هوية التطبيق زي الرفع. */
      const hh = (typeof cfg.headers === 'function') ? (cfg.headers() || {}) : {};
      const res = await fetch(url, { method: 'GET', headers: hh, signal: ctl ? ctl.signal : undefined });
      if (!res.ok) return { err: 'http_' + res.status };
      const blob = await res.blob();
      if (!blob || !blob.size) return { err: 'empty' };
      return { blob: blob, bytes: blob.size };
    } catch (e) {
      return { err: (typeof navigator !== 'undefined' && navigator.onLine === false) ? 'offline' : 'net' };
    } finally { if (to) clearTimeout(to); }
  }

  /* ---------- الواجهة العامة ---------- */

  window.PhotoStore = {
    MAX_W: MAX_W,
    HARD_KB: HARD_KB,
    TARGET_KB: TARGET_KB,
    QUALITY: QUALITY,
    configure(c) {
      if (!c) return;
      cfg = Object.assign({}, cfg, c);
      try {
        window.addEventListener('online', () => { schedule(0); });
      } catch (e) {}
    },
    /* بتتنده وقت الحفظ. بترجّع عنصر الطابور أو null لو مفيش صورة/صندوق. */
    async enqueue(opt) {
      const o = opt || {};
      const still = o.still;
      if (!still || !still.src) { log('photo_skip', { why: 'no_still' }); return null; }
      const crop = cropCanvas(still, o.rect);
      if (!crop) { log('photo_skip', { why: 'no_label_box' }); return null; }
      /* v10.729: الرفع تحت السقف الصارم — لو مش قادر يدخل، الريكورد بيتسجل بدون صورة
         والحدث photo_skipped بيقول السبب والحجم. */
      const enc = await encodeUnderCap(crop.canvas);
      if (!enc.blob) { emit(); return null; }
      const blob = enc.blob;
      const item = {
        id: newId(),
        recId: String(o.recId || ''),
        blob: blob,
        bytes: blob.size,
        w: crop.w,
        h: crop.h,
        box: crop.box,
        meta: o.meta || {},
        createdAt: new Date().toISOString(),
        tries: 0,
        lastErr: ''
      };
      await put(item);
      emit();
      schedule(0);
      return item;
    },
    count: count,
    all: all,
    bytes: bytes,
    fetchImage: fetchImage,
    verify: verify,
    has: async (id) => !!(await verify(id)),
    flush: flush,
    schedule: schedule,
    onChange(fn) { if (typeof fn === 'function') listeners.push(fn); },
    /* للتشخيص والقياس بس */
    debug: { endpoint: endpoint, cropCanvas: cropCanvas, normRect: normRect, retryDelay: retryDelay }
  };
})();
