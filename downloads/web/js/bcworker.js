/* v10.177: فك الباركود في Web Worker — عشان فك صورة ١٢ ميجا ما يعلّقش الواجهة */
let ready = null;
function loadReader() {
  if (ready) return ready;
  ready = (async () => {
    if (!self.ZXingWASM) {
      importScripts(new URL('../vendor/zxingwasm/reader.js', self.location.href).href);
    }
    await self.ZXingWASM.prepareZXingModule({
      overrides: { locateFile: (p) => new URL('../vendor/zxingwasm/' + p, self.location.href).href }
    });
    return self.ZXingWASM;
  })();
  return ready;
}

self.onmessage = async function (ev) {
  const d = ev.data || {};
  if (d.warm) { try { await loadReader(); self.postMessage({ id: d.id, ok: true, warm: true }); } catch (e) { self.postMessage({ id: d.id, ok: false, err: 'warm' }); } return; }
  try {
    const W = await loadReader();
    const img = { data: new Uint8ClampedArray(d.buf), width: d.w, height: d.h };
    const res = await W.readBarcodesFromImageData(img, d.opts || { tryHarder: true, tryRotate: true, maxNumberOfSymbols: 16 });
    const out = (res || []).map(function (r) {
      const p = r.position || {};
      const tl = p.topLeft || {}, br = p.bottomRight || {};
      return {
        text: String(r.text || '').trim(),
        cy: ((Number(tl.y) || 0) + (Number(br.y) || 0)) / 2,
        cx: ((Number(tl.x) || 0) + (Number(br.x) || 0)) / 2
      };
    });
    self.postMessage({ id: d.id, ok: true, codes: out });
  } catch (e) {
    self.postMessage({ id: d.id, ok: false, err: String((e && e.message) || e) });
  }
};
