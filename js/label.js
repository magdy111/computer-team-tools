/* اكتشاف الملصق ومعالجة الصورة (لمعة/إضاءة/تباين) — كله محلي على الجهاز */
(function () {
  function toCanvas(src, maxW) {
    const w0 = src.naturalWidth || src.width;
    const h0 = src.naturalHeight || src.height;
    const sc = Math.min(1, maxW / w0);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w0 * sc));
    c.height = Math.max(1, Math.round(h0 * sc));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(src, 0, 0, c.width, c.height);
    return { canvas: c, scale: sc };
  }

  function gray(canvas) {
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const d = img.data, w = canvas.width, h = canvas.height;
    const g = new Uint8Array(w * h);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) g[p] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    return { g: g, w: w, h: h, img: img, ctx: ctx };
  }

  function otsu(g) {
    const hist = new Uint32Array(256);
    for (let i = 0; i < g.length; i++) hist[g[i]]++;
    const total = g.length;
    let sum = 0;
    for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = 0, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  /* أكبر مستطيل فاتح (الملصق) — عبر تجميع المناطق الفاتحة بمكوّنات متصلة على نسخة صغيرة */
  function detectLabel(img) {
    const t0 = Date.now();
    const { canvas, scale } = toCanvas(img, 1400);   /* v10.316: دقة أعلى — الكارتونة الواسعة كانت بتخلي أكبر بقعة فاتحة هي الملصق الغلط */
    const { g, w, h } = gray(canvas);
    const thr = Math.max(120, otsu(g));
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) mask[i] = g[i] > thr ? 1 : 0;

    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let best = null;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || seen[start]) continue;
      let sp = 0;
      stack[sp++] = start;
      seen[start] = 1;
      let count = 0, minX = w, maxX = 0, minY = h, maxY = 0;
      let m11 = 0, m20 = 0, m02 = 0, sx = 0, sy = 0;
      while (sp) {
        const p = stack[--sp];
        const x = p % w, y = (p - x) / w;
        count++;
        sx += x; sy += y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (count > 400000) break;
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[sp++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[sp++] = p + 1; }
        if (y > 0 && mask[p - w] && !seen[p - w]) { seen[p - w] = 1; stack[sp++] = p - w; }
        if (y < h - 1 && mask[p + w] && !seen[p + w]) { seen[p + w] = 1; stack[sp++] = p + w; }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      if (count < w * h * 0.02) continue;
      const fill = count / (bw * bh);
      const ar = bw / bh;
      const score = count * Math.min(1, fill) * (ar > 0.6 && ar < 6 ? 1 : 0.35);
      if (!best || score > best.score) {
        const cx = sx / count, cy = sy / count;
        best = { score: score, count: count, x: minX, y: minY, w: bw, h: bh, fill: fill, cx: cx, cy: cy };
      }
    }
    if (!best) return { rect: null, ms: Date.now() - t0 };

    // زاوية الميل من العزم المركزي داخل الصندوق
    let mu11 = 0, mu20 = 0, mu02 = 0, n = 0;
    for (let y = best.y; y < best.y + best.h; y++) {
      for (let x = best.x; x < best.x + best.w; x++) {
        const p = y * w + x;
        if (!mask[p]) continue;
        const dx = x - best.cx, dy = y - best.cy;
        mu11 += dx * dy; mu20 += dx * dx; mu02 += dy * dy; n++;
      }
    }
    let angle = 0;
    if (n > 100) angle = 0.5 * Math.atan2(2 * mu11 / n, (mu20 - mu02) / n) * 180 / Math.PI;
    while (angle > 45) angle -= 90;
    while (angle < -45) angle += 90;

    const pad = 6;
    const rect = {
      x: Math.max(0, best.x - pad) / scale,
      y: Math.max(0, best.y - pad) / scale,
      w: Math.min(w - best.x + pad, best.w + pad * 2) / scale,
      h: Math.min(h - best.y + pad, best.h + pad * 2) / scale,
      angle: Math.abs(angle) < 0.8 ? 0 : angle,
      fill: best.fill
    };
    return { rect: rect, ms: Date.now() - t0 };
  }

  /* تدوير بسيط حول المركز */
  function rotate(srcCanvas, deg) {
    if (!deg) return srcCanvas;
    const a = deg * Math.PI / 180;
    const w = srcCanvas.width, h = srcCanvas.height;
    const nw = Math.ceil(Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)));
    const nh = Math.ceil(Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)));
    const c = document.createElement('canvas');
    c.width = nw; c.height = nh;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, nw, nh);
    ctx.translate(nw / 2, nh / 2);
    ctx.rotate(a);
    ctx.drawImage(srcCanvas, -w / 2, -h / 2);
    return c;
  }

  /* معالجة: تقليل اللمعة + تسوية الإضاءة + تباين محلي + حدة خفيفة */
  function enhance(canvas) {
    const { g, w, h, img, ctx } = gray(canvas);
    // 1) اللمعة: بكسلات شديدة السطوع → استبدالها بمتوسط الجوار الأفقي/العمودي
    const bright = new Uint8Array(w * h);
    for (let i = 0; i < g.length; i++) if (g[i] > 240) bright[i] = 1;
    const g2 = new Uint8Array(g);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!bright[p]) continue;
        let sum = 0, cnt = 0;
        for (let k = -4; k <= 4; k++) {
          const xx = x + k;
          if (xx < 0 || xx >= w) continue;
          const q = y * w + xx;
          if (!bright[q]) { sum += g[q]; cnt++; }
        }
        for (let k = -4; k <= 4; k++) {
          const yy = y + k;
          if (yy < 0 || yy >= h) continue;
          const q = yy * w + x;
          if (!bright[q]) { sum += g[q]; cnt++; }
        }
        if (cnt) g2[p] = sum / cnt;
      }
    }
    // 2) تسوية الإضاءة: خلفية = متوسط على بلوكات كبيرة
    const bw = Math.max(8, Math.round(w / 16)), bh = Math.max(8, Math.round(h / 16));
    const cols = Math.ceil(w / bw), rows = Math.ceil(h / bh);
    const back = new Float32Array(cols * rows);
    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        let sum = 0, cnt = 0;
        for (let y = ry * bh; y < Math.min(h, (ry + 1) * bh); y++) {
          for (let x = rx * bw; x < Math.min(w, (rx + 1) * bw); x++) { sum += g2[y * w + x]; cnt++; }
        }
        back[ry * cols + rx] = cnt ? sum / cnt : 255;
      }
    }
    const out = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const ry = Math.min(rows - 1, Math.floor(y / bh));
      for (let x = 0; x < w; x++) {
        const rx = Math.min(cols - 1, Math.floor(x / bw));
        const b = back[ry * cols + rx] || 255;
        let v = g2[y * w + x] * 255 / Math.max(40, b);
        v = v < 0 ? 0 : v > 255 ? 255 : v;
        out[y * w + x] = v;
      }
    }
    // 3) تمديد التباين + حدة خفيفة (unsharp mask بسيط)
    let lo = 255, hi = 0;
    for (let i = 0; i < out.length; i++) { if (out[i] < lo) lo = out[i]; if (out[i] > hi) hi = out[i]; }
    const span = Math.max(1, hi - lo);
    for (let i = 0; i < out.length; i++) out[i] = Math.max(0, Math.min(255, (out[i] - lo) * 255 / span));
    const sharp = new Uint8Array(out);
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const p = y * w + x;
        const avg = (out[p - 1] + out[p + 1] + out[p - w] + out[p + w]) / 4;
        sharp[p] = Math.max(0, Math.min(255, out[p] * 1.6 - avg * 0.6));
      }
    }
    for (let i = 0, p = 0; i < img.data.length; i += 4, p++) {
      img.data[i] = img.data[i + 1] = img.data[i + 2] = sharp[p];
    }
    ctx.putImageData(img, 0, 0);
    return canvas;
  }

  window.LabelScan = { detect: detectLabel, enhance: enhance, rotate: rotate };
})();
