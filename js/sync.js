/* مزامنة الفريق — مخزن مشترك على Cloudflare (Worker + D1) */
(function () {
  'use strict';

  const API = 'https://devicelog-team.magdy-matbouly.workers.dev';
  const LS = 'imeilog.sync';
  const PAGE = 500;
  const PUSH_BATCH = 100;
  const TIMEOUT = 20000;

  const listeners = [];
  let timer = null;
  let busy = false;
  let hooked = false;
  let status = { state: 'off', at: 0, error: '', pushed: 0, pulled: 0, counts: { mine: 0, others: 0 } };

  /* ---------- الإعدادات ---------- */
  function read() {
    let raw = {};
    try { raw = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { raw = {}; }
    return {
      code: String(raw.code || '').trim().toUpperCase(),
      name: String(raw.name || '').trim(),
      deviceId: String(raw.deviceId || ''),
      since: Number(raw.since) || 0
    };
  }
  function write(cfg) {
    localStorage.setItem(LS, JSON.stringify({
      code: String(cfg.code || '').trim().toUpperCase(),
      name: String(cfg.name || '').trim(),
      deviceId: String(cfg.deviceId || ''),
      since: Number(cfg.since) || 0
    }));
  }
  function cfg() { return read(); }
  function save(patch) { write(Object.assign(read(), patch || {})); }
  function enabled() { const c = read(); return !!(c.code && c.name); }
  function myName() { return read().name; }
  function deviceId() {
    const c = read();
    if (c.deviceId) return c.deviceId;
    const id = 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    write(Object.assign(c, { deviceId: id }));
    return id;
  }

  function emit() { listeners.forEach(fn => { try { fn(getStatus()); } catch (e) {} }); }
  function on(fn) { if (typeof fn === 'function') listeners.push(fn); }
  function getStatus() { return Object.assign({}, status); }
  function setStatus(next) { status = Object.assign({}, status, next); emit(); }

  /* ---------- HTTP ---------- */
  async function api(path, method, body) {
    const c = read();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const t = ctrl ? setTimeout(() => ctrl.abort(), TIMEOUT) : null;
    try {
      const res = await fetch(API + path, {
        method: method || 'GET',
        headers: Object.assign({ 'x-team-code': c.code }, body ? { 'content-type': 'application/json' } : {}),
        body: body ? JSON.stringify(body) : undefined,
        cache: 'no-store',
        signal: ctrl ? ctrl.signal : undefined
      });
      let data = null;
      try { data = await res.json(); } catch (e) {}
      if (res.status === 401) throw new Error('bad_team_code');
      if (res.status === 429) throw new Error('rate_limited');
      if (!res.ok) throw new Error((data && data.error) || ('http_' + res.status));
      return data || {};
    } catch (e) {
      if (e && e.name === 'AbortError') throw new Error('timeout');
      throw e;
    } finally { if (t) clearTimeout(t); }
  }

  /* ---------- تحويل بين شكل السجل المحلي وشكل الـAPI ---------- */
  function srParts(r) {
    const raw = String(r.sr || '');
    if (raw.indexOf('|') >= 0) {
      const p = raw.split('|');
      return { storage: (p[0] || '').trim(), ram: (p[1] || '').trim() };
    }
    return { storage: String(r.storage || raw).trim(), ram: String(r.ram || '').trim() };
  }

  function toWire(r) {
    const sr = srParts(r);
    return {
      id: r.id,
      model: r.name || '',
      code: r.code || '',
      storage: sr.storage,
      ram: sr.ram,
      color: r.colour || '',
      imei1: r.imei1 || '',
      imei2: r.imei2 || '',
      serial: r.serial || '',
      barcode: r.barcode || '',
      date: r.createdAt || '',
      updatedAt: Number(r.updatedAt) || Date.parse(r.createdAt) || Date.now(),
      createdAt: Date.parse(r.createdAt) || Number(r.updatedAt) || Date.now(),
      deleted: !!r.deleted
    };
  }

  function fromWire(w) {
    const sr = [w.storage, w.ram].filter(Boolean).join('|');
    return {
      id: w.id,
      name: w.model || '',
      code: w.code || '',
      imei1: w.imei1 || '',
      imei2: w.imei2 || '',
      serial: w.serial || '',
      barcode: w.barcode || '',
      sr: sr,
      colour: w.color || '',
      createdAt: w.date || new Date(Number(w.createdAt) || Number(w.updatedAt) || Date.now()).toISOString(),
      updatedAt: Number(w.updatedAt) || 0,
      owner: w.savedBy || '',
      deviceId: w.deviceId || '',
      deleted: !!w.deleted,
      dirty: false
    };
  }

  /* ---------- ترحيل السجلات القديمة (من غير updatedAt/owner) ---------- */
  async function migrate() {
    const c = read();
    if (!c.name) return 0;
    const id = deviceId();
    const all = await DB.all();
    let n = 0;
    for (const r of all) {
      let touch = false;
      if (!r.updatedAt) { r.updatedAt = Date.parse(r.createdAt) || Date.now(); touch = true; }
      if (!r.deviceId) { r.deviceId = id; touch = true; }
      if (typeof r.deleted !== 'boolean') { r.deleted = false; }
      if (!r.owner) { r.owner = c.name; touch = true; }
      if (touch) { r.dirty = true; await DB.update(r); n++; }
    }
    return n;
  }

  /* ---------- رفع ---------- */
  async function pushAll() {
    const c = read();
    const id = deviceId();
    const all = await DB.all();
    const dirty = all.filter(r => r.dirty);
    let sent = 0;
    for (let i = 0; i < dirty.length; i += PUSH_BATCH) {
      const chunk = dirty.slice(i, i + PUSH_BATCH);
      await api('/push', 'POST', { deviceId: id, owner: c.name, records: chunk.map(toWire) });
      for (const r of chunk) { r.dirty = false; await DB.update(r); }
      sent += chunk.length;
    }
    return sent;
  }

  /* ---------- سحب ودمج (الأحدث بيكسب) ---------- */
  async function pullAll() {
    let since = read().since || 0;
    const map = new Map((await DB.all()).map(r => [r.id, r]));
    let got = 0;
    let more = true;
    let guard = 0;
    while (more && guard++ < 20) {
      const res = await api('/pull?since=' + since + '&limit=' + PAGE, 'GET');
      const list = Array.isArray(res.records) ? res.records : [];
      for (const w of list) {
        const cur = map.get(w.id);
        if (!cur) {
          const rec = fromWire(w);
          await DB.add(rec);
          map.set(rec.id, rec);
          got++;
        } else if (Number(w.updatedAt) > Number(cur.updatedAt || 0)) {
          const rec = Object.assign({}, cur, fromWire(w), { id: cur.id });
          await DB.update(rec);
          map.set(rec.id, rec);
          got++;
        }
      }
      if (res.nextSince) since = res.nextSince;
      more = !!res.more;
    }
    write(Object.assign(read(), { since: since }));
    return got;
  }

  async function counts() {
    const all = await DB.all();
    const me = deviceId();
    let mine = 0;
    let others = 0;
    all.forEach(r => {
      if (r.deleted) return;
      if (r.deviceId === me) mine++; else others++;
    });
    return { mine: mine, others: others };
  }

  /* ---------- مزامنة واحدة ---------- */
  async function now() {
    if (!enabled()) { setStatus({ state: 'off' }); return { ok: false, error: 'not_configured' }; }
    if (busy) return { ok: false, error: 'busy' };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setStatus({ state: 'offline' });
      return { ok: false, error: 'offline' };
    }
    busy = true;
    setStatus({ state: 'syncing' });
    try {
      await migrate();
      const pushed = await pushAll();
      const pulled = await pullAll();
      const c = await counts();
      setStatus({ state: 'ok', at: Date.now(), pushed: pushed, pulled: pulled, error: '', counts: c });
      return { ok: true, pushed: pushed, pulled: pulled };
    } catch (e) {
      const msg = (e && e.message) || 'error';
      const st = msg === 'bad_team_code' ? 'bad_code' : (msg === 'offline' ? 'offline' : 'error');
      setStatus({ state: st, error: msg });
      return { ok: false, error: msg };
    } finally { busy = false; }
  }

  /* ---------- تشغيل تلقائي ---------- */
  function start() {
    if (!hooked) {
      hooked = true;
      window.addEventListener('online', () => { if (enabled()) now(); });
      document.addEventListener('visibilitychange', () => { if (!document.hidden && enabled()) now(); });
    }
    if (timer) { clearInterval(timer); timer = null; }
    if (!enabled()) { setStatus({ state: 'off' }); return; }
    timer = setInterval(() => { if (!document.hidden) now(); }, 60000);
    setTimeout(() => { if (enabled()) now(); }, 1200);
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    setStatus({ state: 'off' });
  }

  /* ---------- لو الاسم اتغيّر: كل سجلاتي تاخد الاسم الجديد ---------- */
  async function restamp(name) {
    const id = deviceId();
    const all = await DB.all();
    let n = 0;
    for (const r of all) {
      if (r.deviceId === id && r.owner !== name) {
        r.owner = name;
        r.updatedAt = Date.now();
        r.dirty = true;
        await DB.update(r);
        n++;
      }
    }
    return n;
  }

  window.Sync = {
    cfg: cfg,
    save: save,
    enabled: enabled,
    myName: myName,
    deviceId: deviceId,
    now: now,
    start: start,
    stop: stop,
    on: on,
    status: getStatus,
    restamp: restamp,
    counts: counts,
    api: API
  };
})();
