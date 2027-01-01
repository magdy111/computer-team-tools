/* تخزين محلي على الجهاز — IndexedDB (مفيش سيرفر ومفيش حسابات) */
(function () {
  const NAME = 'imei-log';
  const STORE = 'devices';
  const VER = 2;
  const PROF = 'profiles';
  let dbp = null;
  /* v10.267: التخزين المحلي ممنوع يعلّق الحفظ — أي فتح/كتابة من غير رد في ٣ ثواني = خطأ واضح */
  const TMO = 3000;
  function idbErr(code, extra) {
    const e = new Error(code);
    e.name = 'IDBError';
    e.code = code;
    if (extra) e.detail = extra;
    return e;
  }
  function guard(p, code) {
    return Promise.race([
      p,
      new Promise((_, rej) => setTimeout(() => rej(idbErr(code || 'idb_timeout')), TMO))
    ]);
  }

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      let done = false;
      const fail = (code, extra) => { if (done) return; done = true; dbp = null; reject(idbErr(code, extra)); };
      const timer = setTimeout(() => fail('idb_open_timeout'), TMO);
      let req;
      try { req = indexedDB.open(NAME, VER); }
      catch (e) { clearTimeout(timer); fail('idb_unavailable', String(e && e.message)); return; }
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const st = db.createObjectStore(STORE, { keyPath: 'id' });
          st.createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains(PROF)) {
          db.createObjectStore(PROF, { keyPath: 'key' });
        }
      };
      /* v10.267: تاب/نسخة قديمة ماسكة القاعدة = الفتح بيقف على blocked للأبد (ده كان سبب تعليق الحفظ) */
      req.onblocked = () => fail('idb_blocked');
      req.onsuccess = () => {
        if (done) { try { req.result.close(); } catch (e) {} return; }
        done = true;
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => { try { db.close(); } catch (e) {} dbp = null; };
        resolve(db);
      };
      req.onerror = () => { clearTimeout(timer); fail('idb_open_error', String((req.error && req.error.name) || '')); };
    });
    return dbp;
  }

  function tx(mode) {
    return guard(open(), 'idb_open_timeout').then(db => db.transaction(STORE, mode).objectStore(STORE));
  }

  function ptx(mode) {
    return guard(open(), 'idb_open_timeout').then(db => db.transaction(PROF, mode).objectStore(PROF));
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  window.DB = {
    async all() {
      return guard((async () => {
        const st = await tx('readonly');
        const rows = await wrap(st.getAll());
        /* v10.613 (REG-287): صيغة IMEI واحدة في كل مكان — أي رقم قديم متخزن
           بمسافات أو شرطات بيتقرا أرقام لاتينية متصلة. القراية بس، التخزين مايتغيرش. */
        const clean = (v) => String(v == null ? '' : v).replace(/[^0-9]/g, '');
        (rows || []).forEach((r) => {
          if (!r) return;
          if (r.imei1 != null && r.imei1 !== '') r.imei1 = clean(r.imei1);
          if (r.imei2 != null && r.imei2 !== '') r.imei2 = clean(r.imei2);
        });
        return (rows || []).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
      })(), 'idb_all_timeout');
    },
    async add(rec) {
      return guard((async () => {
        rec.id = rec.id || ('d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
        rec.createdAt = rec.createdAt || new Date().toISOString();
        const st = await tx('readwrite');
        await wrap(st.put(rec));
        return rec;
      })(), 'idb_add_timeout');
    },
    async update(rec) {
      return guard((async () => {
        const st = await tx('readwrite');
        await wrap(st.put(rec));
        return rec;
      })(), 'idb_update_timeout');
    },
    async remove(id) {
      return guard((async () => {
        const st = await tx('readwrite');
        await wrap(st.delete(id));
      })(), 'idb_remove_timeout');
    },
    async clearAll() {
      return guard((async () => {
        const st = await tx('readwrite');
        await wrap(st.clear());
      })(), 'idb_clearAll_timeout');
    },
    async profiles() {
      return guard((async () => {
        const st = await ptx('readonly');
        return (await wrap(st.getAll())) || [];
      })(), 'idb_profiles_timeout');
    },
    async putProfile(rec) {
      return guard((async () => {
        const st = await ptx('readwrite');
        await wrap(st.put(rec));
        return rec;
      })(), 'idb_putProfile_timeout');
    },
    async putProfiles(list) {
      return guard((async () => {
        const st = await ptx('readwrite');
        for (const r of list || []) await wrap(st.put(r));
      })(), 'idb_putProfiles_timeout');
    },
    async delProfile(key) {
      return guard((async () => {
        const st = await ptx('readwrite');
        await wrap(st.delete(key));
      })(), 'idb_delProfile_timeout');
    },
    async clearProfiles() {
      return guard((async () => {
        const st = await ptx('readwrite');
        await wrap(st.clear());
      })(), 'idb_clearProfiles_timeout');
    }
  };
})();
