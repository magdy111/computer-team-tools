/* تخزين محلي على الجهاز — IndexedDB (مفيش سيرفر ومفيش حسابات) */
(function () {
  const NAME = 'imei-log';
  const STORE = 'devices';
  const VER = 2;
  const PROF = 'profiles';
  let dbp = null;

  function open() {
    if (dbp) return dbp;
    dbp = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VER);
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
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    return dbp;
  }

  function tx(mode) {
    return open().then(db => db.transaction(STORE, mode).objectStore(STORE));
  }

  function ptx(mode) {
    return open().then(db => db.transaction(PROF, mode).objectStore(PROF));
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  window.DB = {
    async all() {
      const st = await tx('readonly');
      const rows = await wrap(st.getAll());
      return (rows || []).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    },
    async add(rec) {
      rec.id = rec.id || ('d' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7));
      rec.createdAt = rec.createdAt || new Date().toISOString();
      const st = await tx('readwrite');
      await wrap(st.put(rec));
      return rec;
    },
    async update(rec) {
      const st = await tx('readwrite');
      await wrap(st.put(rec));
      return rec;
    },
    async remove(id) {
      const st = await tx('readwrite');
      await wrap(st.delete(id));
    },
    async clearAll() {
      const st = await tx('readwrite');
      await wrap(st.clear());
    },
    async profiles() {
      const st = await ptx('readonly');
      return (await wrap(st.getAll())) || [];
    },
    async putProfile(rec) {
      const st = await ptx('readwrite');
      await wrap(st.put(rec));
      return rec;
    },
    async putProfiles(list) {
      const st = await ptx('readwrite');
      for (const r of list || []) await wrap(st.put(r));
    },
    async delProfile(key) {
      const st = await ptx('readwrite');
      await wrap(st.delete(key));
    },
    async clearProfiles() {
      const st = await ptx('readwrite');
      await wrap(st.clear());
    }
  };
})();
