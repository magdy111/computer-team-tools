/* اللوج الكامل — v10.667 (طلب مجدي ٢:٠٩ص)
   - كل حدث بتفاصيله، من غير سقف ٣٠٠ حدث ومن غير ملخّص.
   - ملف لكل جلسة، مضغوط gzip، بيتحفظ في مجلد التنزيلات على الجهاز.
   - لو الحجم عدّى السقف بيتدور (الأقدم يروح) و**الملف بيقول إنه حصل تدوير**.
   التخزين في IndexedDB (مش localStorage) عشان الحجم مايتقفلش على ٥ ميجا. */
(function () {
  const NAME = 'imei-logs';
  const STORE = 'sessions';
  const VER = 1;
  /* سقف إجمالي لكل الجلسات المحفوظة — window.DL_LOG.capBytes للقياس بس */
  const CAP_BYTES = Number(window.DL_LOG && window.DL_LOG.capBytes) || (8 * 1024 * 1024);
  const FLUSH_MS = 900;

  let dbp = null, cur = null, pending = false, timer = null, log = null;

  function L(ev, d) { try { if (log) log(ev, d); } catch (e) {} }

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      let req;
      try { req = indexedDB.open(NAME, VER); } catch (e) { dbp = null; reject(e); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const st = db.createObjectStore(STORE, { keyPath: 'session' });
          st.createIndex('startedAt', 'startedAt');
        }
      };
      req.onblocked = () => { dbp = null; reject(new Error('logs_blocked')); };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; };
        resolve(db);
      };
      req.onerror = () => { dbp = null; reject(req.error); };
    });
    return dbp;
  }
  function store(mode) { return open().then((db) => db.transaction(STORE, mode).objectStore(STORE)); }
  function wrap(r) { return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }

  function bytesOf(o) { try { return JSON.stringify(o).length; } catch (e) { return 0; } }

  function sessionId() {
    try {
      let s = sessionStorage.getItem('dl.logSession');
      if (!s) {
        s = 'S' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
        sessionStorage.setItem('dl.logSession', s);
      }
      return s;
    } catch (e) { return 'S' + Date.now().toString(36); }
  }

  async function flush() {
    if (!cur) return;
    pending = false;
    try {
      const st = await store('readwrite');
      cur.updatedAt = new Date().toISOString();
      cur.bytes = bytesOf(cur.events);
      await wrap(st.put(cur));
      /* v10.667: التدوير بيتفحص بعد كل كتابة — الفحص كل ١٢٠ حدث كان بيفوّت السقف
         لأن الجلسة الحالية مش بتتحسب قبل ما تتكتب. */
      rotateIfNeeded();
    } catch (e) { L('log_flush_fail', { m: String((e && e.message) || e).slice(0, 50) }); }
  }

  function schedule() {
    if (timer) return;
    timer = setTimeout(() => { timer = null; if (pending) flush(); }, FLUSH_MS);
  }

  /* تدوير: الأقدم يروح، واللوج نفسه بيسجّل إنه اتدوّر */
  async function rotateIfNeeded() {
    try {
      const st = await store('readonly');
      const all = (await wrap(st.getAll())) || [];
      let total = all.reduce((a, s) => a + (Number(s.bytes) || bytesOf(s.events || [])), 0);
      /* الجلسة الحالية بتتحسب لو لسه مش مكتوبة */
      if (cur && !all.some((s) => s.session === cur.session)) total += Number(cur.bytes) || bytesOf(cur.events || []);
      if (total <= CAP_BYTES) return;
      const sorted = all.filter((s) => s.session !== cur.session).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt)));
      let freed = 0, dropped = 0, from = [];
      for (const s of sorted) {
        if (total - freed <= CAP_BYTES) break;
        const b = Number(s.bytes) || bytesOf(s.events || []);
        try { await wrap((await store('readwrite')).delete(s.session)); } catch (e) {}
        freed += b; dropped += (s.events || []).length; from.push(String(s.session).slice(0, 14));
      }
      if (dropped) {
        cur.events.unshift({
          t: new Date().toISOString(),
          ev: 'log_rotated',
          d: { droppedSessions: from, droppedEvents: dropped, freedKB: Math.round(freed / 1024), capMB: Math.round(CAP_BYTES / 1048576) }
        });
        pending = true;
        await flush();
        L('log_rotated', { droppedEvents: dropped, freedKB: Math.round(freed / 1024) });
      }
    } catch (e) { L('log_rotate_fail', { m: String((e && e.message) || e).slice(0, 50) }); }
  }

  async function gzip(text) {
    try {
      if (typeof CompressionStream !== 'function') return null;
      const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return await new Response(stream).blob();
    } catch (e) { return null; }
  }

  function saveBlob(blob, name) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { a.remove(); } catch (e) {} try { URL.revokeObjectURL(url); } catch (e) {} }, 4000);
      return true;
    } catch (e) { return false; }
  }

  window.LogStore = {
    init(opt) {
      const o = opt || {};
      log = o.log || null;
      cur = { session: o.sessionId || sessionId(), startedAt: new Date().toISOString(), updatedAt: '', events: [], bytes: 0, v: String(o.version || '') };
      pending = false;
      try {
        window.addEventListener('pagehide', () => { if (pending) flush(); });
        document.addEventListener('visibilitychange', () => { if (document.hidden && pending) flush(); });
      } catch (e) {}
      /* نقطة بداية واضحة في الملف */
      cur.events.push({ t: new Date().toISOString(), ev: 'log_session_start', d: { session: cur.session, version: cur.v, ua: String(navigator.userAgent || '').slice(0, 120), dpr: Number(window.devicePixelRatio) || 0, screen: [screen.width, screen.height] } });
      pending = true;
      schedule();
      return cur.session;
    },
    add(row) {
      if (!cur) return;
      cur.events.push(row);
      pending = true;
      schedule();
      if (cur.events.length % 120 === 0) rotateIfNeeded();
    },
    /* تنزيل كل الجلسات: ملف gzip لكل جلسة */
    async download() {
      if (pending) await flush();
      let all = [];
      try { all = ((await wrap((await store('readonly')).getAll())) || []).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))); } catch (e) {}
      if (!all.length) return { files: 0, err: 'empty' };
      const out = [];
      for (const s of all) {
        const lines = (s.events || []).map((e) => { try { return JSON.stringify(e); } catch (x) { return ''; } }).filter(Boolean);
        const head = JSON.stringify({ session: s.session, startedAt: s.startedAt, updatedAt: s.updatedAt, events: lines.length, version: s.v });
        const text = head + '\n' + lines.join('\n') + '\n';
        const gz = await gzip(text);
        const name = 'devicelog-log-' + String(s.session) + '-' + String(s.startedAt || '').slice(0, 10) + (gz ? '.jsonl.gz' : '.jsonl');
        const blob = gz || new Blob([text], { type: 'application/x-ndjson' });
        const ok = saveBlob(blob, name);
        out.push({ name: name, bytes: blob.size, events: lines.length, saved: ok, gz: !!gz });
      }
      try { log('log_full_export', { files: out.length, events: out.reduce((a, x) => a + x.events, 0), bytes: out.reduce((a, x) => a + x.bytes, 0) }); } catch (e) {}
      return { files: out.length, list: out };
    },
    async stats() {
      let all = [];
      try { all = ((await wrap((await store('readonly')).getAll())) || []); } catch (e) {}
      return {
        sessions: all.length,
        events: all.reduce((a, s) => a + (s.events || []).length, 0),
        bytes: all.reduce((a, s) => a + (Number(s.bytes) || 0), 0),
        capBytes: CAP_BYTES
      };
    },
    async clear() {
      try { await wrap((await store('readwrite')).clear()); } catch (e) {}
      if (cur) { cur.events = []; pending = true; await flush(); }
    },
    /* كل أحداث الجلسة الحالية (من غير سقف) — للبعت الكامل REG-466 */
    events: () => (cur ? cur.events.slice() : []),
    /* كل الأحداث من كل الجلسات المحفوظة، مرتبة بالوقت */
    async allEvents() {
      if (pending) await flush();
      let all = [];
      try { all = ((await wrap((await store('readonly')).getAll())) || []).sort((a, b) => String(a.startedAt).localeCompare(String(b.startedAt))); } catch (e) {}
      const out = [];
      all.forEach((s) => (s.events || []).forEach((e) => out.push(e)));
      if (cur) {
        const have = new Set(all.map((s) => s.session));
        if (!have.has(cur.session)) cur.events.forEach((e) => out.push(e));
      }
      return out;
    },
    current: () => cur ? { session: cur.session, events: cur.events.length } : null,
    debug: { gzip: gzip, bytesOf: bytesOf, CAP_BYTES: CAP_BYTES }
  };
})();
