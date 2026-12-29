/* سجل الأجهزة — منطق التطبيق */
(function () {
  const bootAt = Date.now();
  /* v10.248: إرسال الطلب مربوط مرة واحدة على مستوى الصفحة — ما بيضيعش لو الكارت اترسم تاني */
  try {
    document.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest('#btnReqSend') : null;
      if (!b || b.disabled) return;
      ev.preventDefault();
      try { sendReq(); } catch (e) {}
    }, true);
    /* v10.395: زرار «إلغاء» في فورم الطلب — يقفل الفورم من غير ما يبعت */
    try {
      document.addEventListener('click', (ev) => {
        const c = ev.target && ev.target.closest ? ev.target.closest('#btnReqCancel') : null;
        if (!c) return;
        ev.preventDefault();
        const f = document.getElementById('reqForm');
        if (f) { f.hidden = true; f.innerHTML = ''; }
        const nb = document.getElementById('btnReqNew');
        if (nb) { try { nb.hidden = false; } catch (e) {} }
      }, true);
    } catch (e) {}
  } catch (e) {}
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const T = (k, v) => window.I18N.t(k, v);

  const APP_VERSION = 'v10.524';
  /* v10.450: تحسّس مؤقت — أي قراءة لـimei كمتغير حر بتتسجل مع الستاك بدل ما ترمي.
     بيتشال بعد ما نلاقي مكان النداء الحقيقي. */
  try {
    if (!window.__imeiProbe) {
      window.__imeiProbe = 1;
      Object.defineProperty(window, 'imei', {
        configurable: true,
        get() {
          try {
            const st = String(new Error().stack || '').split('\n').slice(0, 4).join(' | ').slice(0, 400);
            if (typeof cover === 'function') cover('imei_read', { stack: st });
            else { try { const b = JSON.parse(localStorage.getItem('dl.dlog') || '[]'); b.push({ ev: 'imei_read', d: { stack: st } }); localStorage.setItem('dl.dlog', JSON.stringify(b.slice(-400))); } catch (e) {} }
          } catch (e) {}
          return undefined;
        }
      });
    }
  } catch (e) {}

  const state = {
    devices: [],
    tab: 'scan',
    search: '',
    brand: '*',
    groupBy: 'day',
    range: { from: '', to: '' },
    detailId: null,
    draft: { code: '', name: '', imei1: '', imei2: '', serial: '', storage: '', ram: '', sr: '', colour: '', barcode: '', shopBarcode: '' },
    suggestName: '',
    brandSel: '',
    forceDup: false,
    dupId: '',
    dupDraft: null,
    brInvite: '',
    branches: [],
    brToken: '',
    editId: ''
  };

  /* ---------------- helpers ---------------- */
  function luhn(digits) {
    if (!/^\d{15}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < 15; i++) {
      let n = +digits[i];
      if (i % 2 === 1) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
    }
    return sum % 10 === 0;
  }

  /* v10.295: تصحيح رقم واحد — 14 رقم ناقص رقم التحقق، أو 16 رقم فيه رقم زيادة */
  /* v10.523c: التصليح بيقول إزاي صلّح. «رقم التحقق محسوب» = الرقم **مقروش**،
     فالـLuhn بيمشي لأنه اتحسب مش لأن الرقم اتقرا — ده كان بيخلّي رقم غلط يعدّي الفحص. */
  function imeiRepairInfo(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (!d) return { v: '', how: '' };
    if (luhn(d)) return { v: d, how: '' };
    if (d.length === 14) {
      for (let c = 0; c <= 9; c++) { const t = d + String(c); if (luhn(t)) return { v: t, how: 'checkdigit' }; }
      return { v: '', how: '' };
    }
    if (d.length === 16) {
      for (let i = 0; i < 16; i++) { const t = d.slice(0, i) + d.slice(i + 1); if (luhn(t)) return { v: t, how: 'drop' }; }
    }
    return { v: '', how: '' };
  }
  function imeiRepair(v) { return imeiRepairInfo(v).v; }

  /* v10.523c: «؟» من غير سبب مش مفيدة — كل خانة مش متأكد بقت بتحمل سببها */
  const UNSURE_WHY = {};
  function markUnsure(k, why) {
    try {
      state.unsure = state.unsure || {};
      state.unsure[k] = true;
      if (why) UNSURE_WHY[k] = why;
      try { dlog('unsure_why', { field: k, why: why || '' }); } catch (e) {}
    } catch (e) {}
  }
  function unsureReason(k) {
    const w = UNSURE_WHY[k];
    if (!w) return T('unsure');
    const key = 'why_' + w;
    const txt = T(key);
    return txt && txt !== key ? txt : T('unsure');
  }

  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtDMY(iso) {
    const d = new Date(iso);
    /* v10.467 (تصميم-٩): صيغة واحدة في اللغتين — يوم/شهر/سنة */
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + '/' + d.getFullYear();
  }
  function dayKey(d) {
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function todayKey() { return dayKey(new Date()); }
  function yesterdayKey() { const d = new Date(); d.setDate(d.getDate() - 1); return dayKey(d); }
  function monthKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }

  function longDay(d) {
    /* v10.467 (تصميم-٩): صيغة واحدة — يوم/شهر/سنة بدل «الثلاثاء، ١ ديسمبر» */
    try { return uiDate((d instanceof Date ? d : new Date(d)).toISOString()); } catch (e) { return ''; }
  }

  /* v10.80: كل الأرقام بشكل واحد — عربي هندي في الواجهة العربية، وفواصل عربية */
  /* v10.312: كل الأرقام لاتينية في الواجهتين (طلب مجدي) — النص العربي يفضل عربي */
  function num(n) {
    const v = Number(n || 0);
    try { return v.toLocaleString('en-US', { useGrouping: true }); }
    catch (e) { return String(v); }
  }

  /* v10.83: تواريخ وأحجام الواجهة كلها بنفس أرقام num() */
  /* v10.467 (تصميم-٩): كل الأرقام لاتينية — حتى في الواجهة العربية */
  function uiNumStr(v) { return String(v); }
  function uiDate(iso) { return uiNumStr(fmtDMY(iso)); }
  function uiClock(d) { return uiNumStr(pad(d.getHours()) + ':' + pad(d.getMinutes())); }

  function fmtSize(bytes) {
    if (bytes < 1024) return num(bytes) + ' B';
    if (bytes < 1024 * 1024) return num(Number((bytes / 1024).toFixed(0))) + ' KB';
    return num(Number((bytes / 1024 / 1024).toFixed(1))) + ' MB';
  }

  /* ---------------- haptics ---------------- */
  // Web Vibration API. Works on Android (Chrome / WebView).
  // iOS Safari has no navigator.vibrate, so there it silently does nothing.
  function haptic(kind) {
    try {
      if (!('vibrate' in navigator) || typeof navigator.vibrate !== 'function') return false;
      const map = {
        tap: 8,
        shot: 12,
        save: [14, 40, 22],
        export: [10, 30, 10],
        nav: 6,
        snap: 5,
        error: [28, 50, 28]
      };
      const p = map[kind];
      if (!p) return false;
      return navigator.vibrate(p);
    } catch (e) { return false; }
  }

  let toastTimer = 0;
  function toast(msg, bad, actionLabel, actionFn) {
    if (bad) haptic('error');
    const el = $('#toast');
    el.textContent = msg;
    /* v10.198: توست فيه زرار (زي «تراجع») */
    if (actionLabel && typeof actionFn === 'function') {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'toast-act';
      b.textContent = actionLabel;
      b.addEventListener('click', (ev) => { ev.stopPropagation(); try { el.hidden = true; } catch (e) {} try { actionFn(); } catch (e) {} });
      el.appendChild(document.createTextNode(' '));
      el.appendChild(b);
    }
    el.className = 'toast' + (bad ? ' bad' : '') + (actionLabel ? ' toast-top' : '');
    el.hidden = false;
    /* v10.407: التوست اللي فيه زرار (زي «التالي») بيقعد فوق الشاشة — ممنوع يغطي أزرار
       الشاشة ولا آخر خانة، وده كان بيحصل في شاشة المسح */
    if (actionLabel) {
      /* v10.411: التوست بيفضل ثابت (عشان يبان دايمًا) وبندفع المحتوى بمساحة فاضية
         بنفس ارتفاعه تحت شريط الحالة — فمفيش تغطية لأي عنصر والمحتوى بيتزق فعلًا */
      try {
        const bar0 = document.getElementById('previewBar');
        const hdr0 = document.querySelector('.topbar, #topbar, header');
        const anchor = (bar0 && bar0.getClientRects().length) ? bar0 : (hdr0 && hdr0.getClientRects().length ? hdr0 : null);
        /* v10.412: المساحة بتتحجز بعد الهيدر (أو بعد الشريط لو مفيش هيدر)، والتوست بيتثبت
           تحت الاتنين — فمفيش أي حاجة بتتغطى، لا الهيدر ولا الأزرار */
        const lower = (hdr0 && hdr0.getClientRects().length) ? hdr0 : anchor;
        const host = (lower && lower.parentElement) ? lower.parentElement : document.body;
        let sp = document.getElementById('toastSpacer');
        if (!sp) { sp = document.createElement('div'); sp.id = 'toastSpacer'; sp.className = 'toast-spacer'; }
        if (lower) host.insertBefore(sp, lower.nextSibling);
        else host.insertBefore(sp, host.firstChild);
        const topEdge = Math.max(
          bar0 && bar0.getClientRects().length ? bar0.getBoundingClientRect().bottom : 0,
          hdr0 && hdr0.getClientRects().length ? hdr0.getBoundingClientRect().bottom : 0
        );
        el.style.top = Math.max(0, Math.round(topEdge)) + 'px';
        el.style.bottom = 'auto';
        el.style.width = 'calc(100% - 24px)';
        el.style.maxWidth = 'none';
        el.style.margin = '6px auto 0';
        const h = (el.offsetHeight || 44) + 12;
        sp.style.height = h + 'px';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
          el.hidden = true;
          const s2 = document.getElementById('toastSpacer');
          if (s2) s2.remove();
        }, 9000);
        return;
      } catch (e) {}
      let topPx = 0;
      el.style.top = topPx + 'px';
      el.style.bottom = 'auto';
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.hidden = true; }, 9000);
      return;
    }
    /* v10.174: التوست يفضل تحت فوق الشاتر — ممنوع يطلع فوق القوايم ويغطي «كود الموديل» */
    el.style.top = 'auto';
    const shutterEl = $('#btnShot');
    const scanScr = $('#screen-scan');
    if (shutterEl && scanScr && !scanScr.hidden && shutterEl.getClientRects().length) {
      const sr = shutterEl.getBoundingClientRect();
      if (sr.top > 0 && sr.top < window.innerHeight) {
        el.style.bottom = Math.max(12, Math.round(window.innerHeight - sr.top + 10)) + 'px';
      }
    }
    /* v10.174: شيت المراجعة مفتوح؟ التوست فوق الكارت بالظبط — ميغطيش أي خانة */
    try {
      const sheet = $('#reviewSheet');
      const card = $('#rvCard');
      if (sheet && !sheet.hidden && card) {
        const cr = card.getBoundingClientRect();
        /* بره الكارت خالص: فوقه لو فيه مساحة، وإلا في أعلى الشاشة فوق الخلفية المعتّمة */
        const h = el.offsetHeight || 42;
        const top = Math.max(6, Math.min(cr.top - h - 8, cr.top - h - 8));
        el.style.top = (cr.top - h - 8 >= 6 ? cr.top - h - 8 : 6) + 'px';
        el.style.bottom = 'auto';
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
        return;
      }
    } catch (e) {}
    /* v10.406: التوست ممنوع يغطي أزرار الشاشة ولا آخر خانة — بنحطه فوق أعلى شريط أزرار ظاهر،
       ولو لسه بيلامس آخر صف حقول بنطلّعه فوق خالص */
    const scanOn = !$('#screen-scan').hidden;
    let barTop = 0;
    ['#reviewActions', '#rvFoot', '.camctl', '#btnShot'].forEach((sel) => {
      const e = document.querySelector(sel);
      if (!e || !e.getClientRects || !e.getClientRects().length) return;
      const r = e.getBoundingClientRect();
      if (r.height > 0 && r.top > 0 && r.top < window.innerHeight) barTop = barTop ? Math.min(barTop, r.top) : r.top;
    });
    if (scanOn && barTop) {
      el.style.bottom = Math.max(12, Math.round(window.innerHeight - barTop + 10)) + 'px';
    } else if (scanOn) {
      el.style.bottom = '';
    }
    try {
      const h = el.offsetHeight || 42;
      const tr = { top: window.innerHeight - (parseInt(el.style.bottom, 10) || 0) - h, bottom: window.innerHeight - (parseInt(el.style.bottom, 10) || 0) };
      const fields = Array.from(document.querySelectorAll('#screen-scan .field')).filter((f) => f.getClientRects().length);
      const last = fields[fields.length - 1];
      if (last) {
        const lr = last.getBoundingClientRect();
        if (tr.top < lr.bottom + 4 && tr.bottom > lr.top - 4) {
          el.style.top = '8px';
          el.style.bottom = 'auto';
        }
      }
    } catch (e) {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, actionLabel ? 9000 : 2600);
  }

  function srText(d) {
    if (d.sr) return d.sr;
    const parts = [];
    if (d.storage) parts.push(d.storage);
    if (d.ram) parts.push(d.ram);
    return parts.join('|');
  }

  const COLOURS = [
    { ar: 'أزرق سماوي', en: 'Sky Blue', dot: '#4FA8E8' },
    { ar: 'بنفسجي كوبالت', en: 'Cobalt Violet', dot: '#7A5BD6' },
    { ar: 'فضي', en: 'Silver Shadow', dot: '#C9D2DA' },
    { ar: 'ذهبي وردي', en: 'Pink Gold', dot: '#E0B49B' },
    { ar: 'أسود', en: 'Black', dot: '#151A1F' },
    { ar: 'أزرق', en: 'Blue', dot: '#2D6CDF' },
    { ar: 'أبيض', en: 'White', dot: '#EEF3F7' },
    { ar: 'ذهبي', en: 'Gold', dot: '#D9B45B' },
    { ar: 'أخضر', en: 'Green', dot: '#3DDC84' },
    { ar: 'رمادي', en: 'Grey', dot: '#8B9CAC' },
    { ar: 'بنفسجي', en: 'Purple', dot: '#9B6BE8' },
    { ar: 'أحمر', en: 'Red', dot: '#E45757' }
  ];
  const COLOUR_AR = [
    /* الأسماء المركّبة الأول (الأطول قبل الأعم): الترتيب مهم لأن المطابقة أول تطابق */
    ['jungle green', 'أخضر غابة'], ['forest green', 'أخضر غامق'], ['emerald green', 'أخضر زمردي'],
    ['mint green', 'أخضر نعناعي'], ['olive green', 'أخضر زيتي'], ['sea green', 'أخضر بحري'],
    ['light blue', 'أزرق فاتح'], ['sky blue', 'أزرق سماوي'], ['baby blue', 'أزرق فاتح'],
    ['dark blue', 'أزرق غامق'], ['deep blue', 'أزرق غامق'], ['navy blue', 'كحلي'],
    /* v10.388: Icyblue (Galaxy A57) — أزرق فاتح، مش كحلي (ملصق مجدي) */
    ['awesome icyblue', 'أزرق فاتح'], ['icyblue', 'أزرق فاتح'], ['icy blue', 'أزرق فاتح'], ['iceblue', 'أزرق فاتح'],
    ['royal blue', 'أزرق ملكي'], ['ice blue', 'أزرق ثلجي'], ['ocean blue', 'أزرق بحري'],
    ['light green', 'أخضر فاتح'], ['dark green', 'أخضر غامق'],
    ['light grey', 'رمادي فاتح'], ['light gray', 'رمادي فاتح'],
    ['dark grey', 'رمادي غامق'], ['dark gray', 'رمادي غامق'],
    ['space grey', 'رمادي فضاء'], ['space gray', 'رمادي فضاء'],
    ['pearl white', 'أبيض لؤلؤي'], ['pure white', 'أبيض ناصع'], ['snow white', 'أبيض ثلجي'],
    ['off white', 'أبيض مكسور'], ['ivory white', 'عاجي'],
    ['dark red', 'أحمر غامق'], ['deep red', 'أحمر غامق'], ['wine red', 'أحمر نبيذي'],
    ['light pink', 'وردي فاتح'], ['rose gold', 'ذهبي وردي'], ['pink gold', 'ذهبي وردي'],
    ['light gold', 'ذهبي فاتح'], ['champagne gold', 'ذهبي شمبانيا'],
    ['dark purple', 'بنفسجي غامق'], ['light purple', 'بنفسجي فاتح'],
    ['sand stone', 'رملي'], ['sandy gold', 'ذهبي رملي'],
    ['jet black', 'أسود حالك'], ['matte black', 'أسود مطفي'], ['piano black', 'أسود لامع'],
    ['carbon black', 'أسود كربوني'], ['midnight black', 'أسود ميدنايت'],
    ['titanium grey', 'تيتانيوم رمادي'], ['titanium gray', 'تيتانيوم رمادي'],
    ['titanium blue', 'تيتانيوم أزرق'], ['titanium green', 'تيتانيوم أخضر'],
    ['titanium violet', 'تيتانيوم بنفسجي'], ['titanium grey', 'تيتانيوم رمادي'],
    ['natural titanium', 'تيتانيوم طبيعي'], ['desert titanium', 'تيتانيوم صحراوي'],
    ['black titanium', 'تيتانيوم أسود'], ['white titanium', 'تيتانيوم أبيض'],
    ['blue titanium', 'تيتانيوم أزرق'], ['silver shadow', 'فضي'],
    ['pink gold', 'ذهبي وردي'], ['cobalt violet', 'بنفسجي كوبالت'],
    ['sky blue', 'أزرق سماوي'], ['deep blue', 'أزرق غامق'], ['light gold', 'ذهبي فاتح'],
    ['space black', 'أسود فضاء'], ['cloud white', 'أبيض سحابي'], ['star white', 'أبيض نجمي'],
    ['night sky', 'سماء ليل'], ['burgundy', 'برجندي'], ['glacier', 'جلاسيير'],
    ['midnight', 'ميدنايت'], ['starlight', 'ستارلايت'], ['ultramarine', 'أزرق أولترامارين'],
    ['teal', 'تركواز'], ['yellow', 'أصفر'], ['pink', 'وردي'], ['gray', 'رمادي'], ['grey', 'رمادي'],
    ['black', 'أسود'], ['white', 'أبيض'], ['blue', 'أزرق'], ['green', 'أخضر'], ['red', 'أحمر'],
    ['purple', 'بنفسجي'], ['orange', 'برتقالي'], ['gold', 'ذهبي'], ['silver', 'فضي'],
    ['graphite', 'رمادي'], ['titanium', 'تيتانيوم'], ['navy', 'كحلي'], ['mint', 'أخضر نعناعي'],
    ['lavender', 'لافندر'], ['sage', 'سيج'], ['brown', 'بني'], ['beige', 'بيج'], ['cream', 'كريمي'],
    ['graygreen', 'رمادي'], ['greygreen', 'رمادي'], ['greenish', 'أخضر'], ['lilac', 'بنفسجي'],
    ['violet', 'بنفسجي'], ['indigo', 'كحلي'], ['coral', 'مرجاني'], ['peach', 'خوخي'],
    ['bronze', 'برونزي'], ['copper', 'نحاسي'], ['platinum', 'بلاتيني'], ['marble', 'رخامي'],
    ['onyx', 'أسود'], ['obsidian', 'أسود'], ['sierra', 'أزرق'], ['sky', 'أزرق فاتح'],
    ['turquoise', 'تركواز'], ['aqua', 'تركواز'], ['olive', 'زيتي'], ['rose', 'وردي'],
    ['champagne', 'شمبانيا'], ['starry', 'ستارلايت'], ['blueblack', 'أسود'], ['deepsea', 'أزرق'],
    ['maroon', 'عنابي'], ['magenta', 'أرجواني'], ['mauve', 'موف'], ['emerald', 'زمردي'],
    ['sand', 'رملي'], ['sandstone', 'رملي'], ['stone', 'حجري'], ['steel', 'فولاذي'],
    ['charcoal', 'فحمي'], ['slate', 'رمادي داكن'], ['ice', 'ثلجي'], ['snow', 'ثلجي'],
    ['pearl', 'لؤلؤي'], ['ivory', 'عاجي'], ['wine', 'نبيذي'], ['ruby', 'ياقوتي'],
    ['sapphire', 'أزرق ياقوتي'], ['amber', 'عنبري'], ['mustard', 'خردلي'], ['khaki', 'كاكي'],
    ['mocha', 'بني موكا'], ['caramel', 'كراميل'], ['tan', 'بني فاتح'], ['taupe', 'بني رمادي'],
    ['aquamarine', 'أزرق مائي'], ['cyan', 'سماوي'], ['lime', 'أخضر ليموني'], ['tealgreen', 'أخضر مزرق'],
    /* أسماء شائعة في الكتالوج (أسماء منتجات تسويقية بتفضل زي ما هي) */
    ['frost', 'صقيعي'], ['jade', 'يشمي'], ['porcelain', 'بورسليني'], ['fog', 'ضبابي'],
    ['berry', 'توتي'], ['pistachio', 'فستقي'], ['hibiscus', 'كركديه'], ['iris', 'سوسني'],
    ['peony', 'فاوانيا'], ['latte', 'لاتيه'], ['cherry', 'كريزي'], ['coal', 'فحمي'],
    ['cashmere', 'كشميري'], ['lemongrass', 'ليموني عشبي'], ['canyon', 'صحراوي'], ['satin', 'ساتان'],
    ['guava', 'جوافة'], ['ash', 'رمادي'], ['lily', 'زنبق'], ['cloud', 'سحابي'],
    ['tea', 'شاي'], ['coffee', 'قهوي'], ['orchid', 'أوركيد'], ['laurel', 'غاري'],
    ['oak', 'بلوط'], ['zinfandel', 'نبيذي'], ['mocha', 'بني موكا'], ['haze', 'ضبابي'],
    ['glacier', 'جلاسيير'], ['steel', 'فولاذي'], ['bronze', 'برونزي'], ['coral', 'مرجاني'],
    ['bordeaux', 'بوردو'], ['nile', 'نيلي'], ['meteorite', 'نيزكي'], ['cilantro', 'أخضر كزبرة'],
    ['spruce', 'أخضر تنوبي'], ['capri', 'أزرق كابري'], ['regatta', 'أزرق بحري']
  ];

  function colourAr(name) {
    const t = String(name || '').trim();
    if (!t) return '';
    if (/[\u0600-\u06FF]/.test(t)) return t;
    const low = t.toLowerCase();
    for (let i = 0; i < COLOUR_AR.length; i++) {
      if (low.indexOf(COLOUR_AR[i][0]) >= 0) return COLOUR_AR[i][1];
    }
    return t;
  }

  function colourLabel(name) {
    if (!name) return '';
    const n = String(name).trim().toLowerCase();
    const hit = COLOURS.find(c => n === c.ar || n === c.en.toLowerCase() || n.indexOf(c.ar) >= 0 || n.indexOf(c.en.toLowerCase()) >= 0);
    if (!hit) return name;
    /* v10.523g: الواجهة العربية بتعرض اللون عربي — الإنجليزي للشيت المصدَّر بس (`colourEn`) */
    if (isArUI()) return hit.ar || colourAr(hit.en) || hit.en;
    return hit.en;
  }

  /* v10.431: خريطة ألوان حقيقية للشرائح — اسم العلبة (إنجليزي/عربي) → لون فعلي */
  const COLOUR_HEX = {
    'awesome navy': '#1B2A4A', 'navy': '#1B2A4A', 'navy blue': '#1B2A4A', 'كحلي': '#1B2A4A', 'كحلي أزرق': '#1B2A4A', 'أزرق غامق': '#1B2A4A',
    'awesome gray': '#8A8F98', 'gray': '#8A8F98', 'grey': '#8A8F98', 'رمادي': '#8A8F98', 'رمادي فاتح': '#B7BEC7',
    'awesome icyblue': '#A8D4E8', 'icyblue': '#A8D4E8', 'icy blue': '#A8D4E8', 'ice blue': '#A8D4E8',
    'أزرق جليدي': '#A8D4E8', 'أزرق فاتح': '#A8D4E8', 'أزرق ثلجي': '#A8D4E8', 'أزرق سماوي': '#7FC4E8',
    'awesome lilac': '#C9B6E4', 'lilac': '#C9B6E4', 'ليلكي': '#C9B6E4', 'بنفسجي': '#9B6BE8', 'بنفسجي فاتح': '#C9B6E4',
    'silver': '#C9D2DA', 'فضي': '#C9D2DA', 'silver shadow': '#C9D2DA',
    'green': '#3DDC84', 'أخضر': '#3DDC84', 'أخضر فاتح': '#7BE0A8',
    'black': '#1B222A', 'أسود': '#1B222A', 'أسود أونيكس': '#1B222A',
    'white': '#EEF3F7', 'أبيض': '#EEF3F7', 'أبيض لؤلؤي': '#F2F5F8',
    'blue': '#2D6CDF', 'أزرق': '#2D6CDF', 'أزرق ملكي': '#2D6CDF',
    'gold': '#D9B45B', 'ذهبي': '#D9B45B', 'ذهبي فاتح': '#E6CE93',
    'pink gold': '#E0B49B', 'ذهبي وردي': '#E0B49B', 'rose gold': '#E0B49B',
    'red': '#E45757', 'أحمر': '#E45757', 'purple': '#9B6BE8', 'وردي': '#E7A6C8', 'وردي فاتح': '#F0C4DA',
    /* v10.437: كل لون في القايمة له بقعة لون — مفيش لون بيطلع فاضي */
    'burgundy': '#6E1F3B', 'برجندي': '#6E1F3B', 'bordeaux': '#5E1B2E', 'بوردو': '#5E1B2E',
    'maroon': '#6E1F3B', 'coral': '#F07A6A', 'مرجاني': '#F07A6A', 'مرجاني أحمر': '#E45757',
    'olive': '#6B7B3A', 'زيتي': '#6B7B3A', 'أخضر زيتي': '#6B7B3A',
    'mint': '#9FE3C2', 'أخضر نعناعي': '#9FE3C2', 'نعناعي': '#9FE3C2',
    'teal': '#1F7A6B', 'cyan': '#3FB8C4', 'تركواز': '#2FB3A8', 'orange': '#E8893A', 'برتقالي': '#E8893A',
    'yellow': '#E7C24A', 'أصفر': '#E7C24A', 'أصفر عنبري': '#E0A93B',
    'brown': '#7A5230', 'بني': '#7A5230', 'بني موكا': '#6B4A33', 'beige': '#D8C7A8', 'بيج': '#D8C7A8',
    'cream': '#EFE6D2', 'كريمي': '#EFE6D2', 'titanium': '#9A9C9E', 'تيتانيوم': '#9A9C9E',
    'graphite': '#3A4048', 'جرافيت': '#3A4048', 'midnight': '#1E2430', 'ميدنايت': '#1E2430',
    'starlight': '#EDE6DA', 'ستارلايت': '#EDE6DA', 'sage': '#A9BFA0', 'سيج': '#A9BFA0',
    'lavender': '#C9B6E4', 'لافندر': '#C9B6E4', 'ضبابي': '#A7B4C0', 'أزرق ضبابي': '#A7B4C0'
  };
  /* v10.434: القيمة المتخزنة تبقى قانونية (بدون «Awesome») والاسم المعروض يتولد منها */
  function colourCanon(v) {
    const t = String(v || '').trim();
    if (!t) return '';
    return t.replace(/^awesome\s+/i, '');
  }
  function colourBoxLabel(v, model) {
    const c = colourCanon(v);
    const list = model ? (BOX_COLOURS[model] || null) : null;
    if (list) {
      const hit = list.find((x) => colourCanon(x).toLowerCase() === c.toLowerCase());
      if (hit) return hit;
    }
    return colourLabel(v) || v;
  }
  /* v10.455: كلمات الألوان — الأخص الأول (icyblue قبل blue، burgundy قبل red) */
  const COLOUR_KEYWORDS = [
    [/mist blue|sky blue|powder blue|baby blue|light blue|pale blue/, '#AECFE8'],
    [/icy ?blue|icyblue/, '#A8D4E8'],
    [/glacier|frost|ice melt|subzero|glacial/, '#C4DEF0'],
    [/burgundy|bordeaux|wine|maroon|zinfandel|malaga|dark ruby|deep cherry/, '#6E1F3B'],
    [/navy|midnight blue|deep blue|ocean blue/, '#1B2A4A'],
    [/titanium/, '#9A9C9E', -30],
    [/graphite|charcoal|charkoal|obsidian|onyx|basalt|hematite|knight/, '#3A4048'],
    [/silver|platinum|chrome|steel|quick silver/, '#C9D2DA'],
    [/white|pearl|porcelain|snow|ivory|alabaster|opal/, '#E9F0F6'],
    [/black|noir|jetblack|jet black|pitch/, '#1B222A'],
    [/gold|champagne|amber|brass/, '#D9B45B'],
    [/bronze|copper/, '#A9713C'],
    [/rose gold|rose/, '#E0B49B'],
    [/pink|blush|fuchsia|magenta/, '#E7A6C8'],
    [/lavender|lilac|violet|iris|orchid|purple|plum|mulberry/, '#9B6BE8'],
    [/green|mint|sage|olive|moss|emerald|jade|forest|cypress|lime|pistachio|spruce/, '#3DDC84'],
    [/teal|cyan|turquoise|aqua|sky|azure|cerulean|atoll/, '#3FB8C4'],
    [/blue|ultramarine|indigo|cobalt|sapphire|marine|ocean|surf|wave|ripple|hush|dive/, '#2D6CDF'],
    [/orange|tangerine|sunset|sunrise|comet|solar|blaze orange/, '#E8893A'],
    [/red|crimson|ruby|scarlet|vermilion|cherry|passion|flame/, '#E45757'],
    [/yellow|lemon|canary/, '#E7C24A'],
    [/brown|coffee|mocha|cocoa|caramel|latte|wood|oak|walnut|umber|chestnut/, '#7A5230'],
    [/beige|cream|cashmere|sand|sands|linen|oat|peach|fuzz|chicory/, '#D8C7A8'],
    [/gray|grey|ash|slate|fog|mist|storm|shadow|cloud/, '#8A8F98'],
    /* v10.459: نفس المطابقة للأسماء العربية — الواجهة العربية بتستخدمها */
    [/ثلجي|جلاسيير|جليدي|فروست/, '#C4DEF0'],
    [/سما ليل|سماء ليل|ليل/, '#243043'],
    [/ضبابي/, '#AECFE8'],
    [/تيتانيوم/, '#9A9C9E', -30],
    [/كحلي|نيلي/, '#1B2A4A'],
    [/فضي/, '#C9D2DA'],
    [/أبيض|عاجي|لؤلؤي/, '#E9F0F6'],
    [/أسود|فحمي/, '#1B222A'],
    [/ذهبي|شمبانيا|عنبري/, '#D9B45B'],
    [/برونزي|نحاسي/, '#A9713C'],
    [/وردي|زهري|فوشيا/, '#E7A6C8'],
    [/بنفسجي|ليلكي|لافندر|أرجواني/, '#9B6BE8'],
    [/أخضر|نعناعي|زيتي|زمردي/, '#3DDC84'],
    [/تركواز|سماوي|فيروزي|سما/, '#3FB8C4'],
    [/أزرق|كوبالت|سافير|بحري/, '#2D6CDF'],
    [/برتقالي|يوسفي/, '#E8893A'],
    [/أحمر|قرمزي|نبيذي|بوردو/, '#E45757'],
    [/أصفر|ليموني/, '#E7C24A'],
    [/بني|قهوي|موكا|كراميل/, '#7A5230'],
    [/بيج|كريمي|رملي|خوخي/, '#D8C7A8'],
    [/رمادي|رصاصي|دخاني/, '#8A8F98']
  ];
  /* v10.500: القيمة الصريحة للون بتغلب أي كلمة في الاسم.
     قبل كده «Sky Blue» كان بيطلع #AECFE8 بدل قيمته #4FA8E8، و«Cobalt Violet» كان بيطلع
     نفس لون «Purple» بالظبط. القاموس بقى احتياطي للألوان اللي مالهاش قيمة صريحة. */
  const COLOUR_EXPLICIT = (function () {
    const m = {};
    try {
      COLOURS.forEach((c) => {
        const hex = String(c.dot || '');
        if (!hex) return;
        if (c.en) m[String(c.en).toLowerCase()] = hex;
        if (c.ar) m[String(c.ar)] = hex;
      });
    } catch (e) {}
    return m;
  })();
  function colourHex(name) {
    const raw = String(name || '').trim().toLowerCase();
    if (!raw) return '';
    if (COLOUR_HEX[raw]) return COLOUR_HEX[raw];
    const noAwesome = raw.replace(/^awesome\s+/, '');
    if (COLOUR_HEX[noAwesome]) return COLOUR_HEX[noAwesome];
    if (COLOUR_EXPLICIT[raw]) return COLOUR_EXPLICIT[raw];
    if (COLOUR_EXPLICIT[noAwesome]) return COLOUR_EXPLICIT[noAwesome];
    /* v10.500: في الإنجليزي الكلمة الأخيرة هي اللون الحقيقي: «Iris Blue» أزرق مش بنفسجي،
       و«Aqua Gray» رمادي مش تركواز. الأول العبارات المركّبة (mist blue)، وبعدها الكلمة الأخيرة. */
    try {
      let phrase = null, phraseLen = 0;
      for (let i = 0; i < COLOUR_KEYWORDS.length; i++) {
        const m = noAwesome.match(COLOUR_KEYWORDS[i][0]);
        if (m && /\s/.test(String(m[0] || '')) && m[0].length > phraseLen) { phraseLen = m[0].length; phrase = COLOUR_KEYWORDS[i][1]; }
      }
      if (phrase) return phrase;
      const BASE_HEAD = {
        black: '#1B222A', white: '#E9F0F6', blue: '#2D6CDF', green: '#3DDC84', gray: '#8A8F98', grey: '#8A8F98',
        gold: '#D9B45B', silver: '#C9D2DA', red: '#E45757', pink: '#E7A6C8', purple: '#9B6BE8', orange: '#E8893A',
        yellow: '#E7C24A', brown: '#7A5230', violet: '#9B6BE8', cyan: '#3FB8C4', teal: '#1F7A6B'
      };
      const words = noAwesome.split(/[^a-z]+/).filter(Boolean);
      const head = words.length ? words[words.length - 1] : '';
      if (BASE_HEAD[head]) return BASE_HEAD[head];
    } catch (e) {}
    /* v10.458: الكلمات الأول (الأدق بيكسب)، وبعدها مطابقة الجدول الجزئية —
       الجدول الجزئي كان بيلقط «blue» جوه «mist blue» و«titanium» جوه «black titanium» */
    const KW = COLOUR_KEYWORDS;
    let best = null, bestLen = 0;
    for (let i = 0; i < KW.length; i++) {
      const m1 = noAwesome.match(KW[i][0]) || raw.match(KW[i][0]);
      if (!m1) continue;
      const len = String(m1[0] || '').length + (KW[i][2] || 0);
      if (len > bestLen) { bestLen = len; best = KW[i][1]; }
    }
    if (best) return best;
    const keys = Object.keys(COLOUR_HEX).sort((a, b) => b.length - a.length);
    for (let i = 0; i < keys.length; i++) {
      if (keys[i].length >= 3 && (raw.indexOf(keys[i]) >= 0 || noAwesome.indexOf(keys[i]) >= 0)) return COLOUR_HEX[keys[i]];
    }
    /* آخر حل: لون هادي مشتق من الاسم — مفيش شريحة فاضية */
    return colourFromName(noAwesome || raw);
  }
  function colourFromName(name) {
    const t = String(name || '').trim();
    if (!t) return '';
    let h = 0;
    for (let i = 0; i < t.length; i++) { h = (h * 31 + t.charCodeAt(i)) % 360; }
    /* v10.454: ألوان مشتقة هادية (تشبع منخفض) — مش عايزين شيب أخضر مشبع لاسم مش معروف */
    const s = 26, l = 46;
    const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const f = (n) => {
      const k = (n + h / 30) % 12;
      const c = l / 100 - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * c).toString(16).padStart(2, '0');
    };
    return '#' + f(0) + f(8) + f(4);
  }
  /* تلوين الشريحة بلونها الحقيقي + اختيار لون النص حسب سطوع الخلفية الفعلية */
  function colourChipStyle(hex) {
    if (!hex) return '';
    const h = hex.replace('#', '');
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    const lin = (c) => { const v = c / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    const L = 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
    /* v10.432: اللون نفسه هو خلفية الشريحة (مش نقطة صغيرة) والنص بيتقلب حسب سطوعه */
    const bg = 'rgba(' + r + ',' + g + ',' + b + ',.92)';
    const text = L > 0.5 ? '#0B1116' : '#FFFFFF';
    /* v10.452: التعبئة بلون الموبايل بالظبط. النص والحد من هوية اللون نفسه:
       غامق → درجة أفتح منه، فاتح → درجة أغمق منه. مفيش أبيض/أسود ثابت. */
    const mix = (c, k2) => Math.round(c + (255 - c) * k2);
    const darkc = (c, k2) => Math.round(c * (1 - k2));
    const lum = (R, G, B2) => 0.2126 * lin(R) + 0.7152 * lin(G) + 0.0722 * lin(B2);
    const ratio = (a, b2) => { const hi = Math.max(a, b2), lo = Math.min(a, b2); return (hi + 0.05) / (lo + 0.05); };
    /* v10.460: اتجاه النص يتحدد بالتباين الفعلي مش بسطوع اللون، وبعدها تغميق/تفتيح
       تدريجي لحد ما يعدّي ٤.٥:١ — على كل الألوان */
    const tryInk = (dir) => {
      let k2 = 0.55, ir, ig, ib;
      for (let i = 0; i < 14; i++) {
        ir = dir === 'dark' ? darkc(r, k2) : mix(r, k2);
        ig = dir === 'dark' ? darkc(g, k2) : mix(g, k2);
        ib = dir === 'dark' ? darkc(b, k2) : mix(b, k2);
        if (ratio(L, lum(ir, ig, ib)) >= 4.5) break;
        k2 = Math.min(0.97, k2 + 0.05);
      }
      return { ink: 'rgb(' + ir + ',' + ig + ',' + ib + ')', score: ratio(L, lum(ir, ig, ib)) };
    };
    const dk = tryInk('dark'), lt = tryInk('light');
    const ink = (dk.score >= lt.score) ? dk.ink : lt.ink;
    const fill = bg;
    /* v10.500: الشيب الغامق على كارت غامق بيبان كأنه مش موجود — نقارن سطوع التعبئة
       بسطوع خلفية الكارت ونضيف حد فاتح واضح لو الفرق صغير (مقارنة بكسلات، مش تخمين) */
    const CARD = [26, 33, 41]; /* #1A2129 خلفية الكارت */
    const cardL = 0.2126 * lin(CARD[0]) + 0.7152 * lin(CARD[1]) + 0.0722 * lin(CARD[2]);
    const hi0 = Math.max(L, cardL), lo0 = Math.min(L, cardL);
    const fillVsCard = (hi0 + 0.05) / (lo0 + 0.05);
    const edge = fillVsCard < 1.35 ? 'rgba(255,255,255,.38)' : ink;
    return 'background:' + fill + ';border:1px solid ' + edge + ';color:' + ink;
  }
  function colourPill(name, label) {
    const hex = colourHex(name);
    const txt = label || colourLabel(name) || name;
    if (!hex) return '<span class="pill cpill">' + esc(txt) + '</span>';
    return '<span class="pill cpill" style="' + colourChipStyle(hex) + '">' + esc(txt) + '</span>';
  }
  function colourDot(name) {
    if (!name) return '';
    const n = String(name).toLowerCase();
    const hit = COLOURS.find(c => n.indexOf(c.ar) >= 0 || n.indexOf(c.en.toLowerCase()) >= 0);
    return hit ? hit.dot : '';
  }

  /* ---------------- language ---------------- */
  function applyStatic() {
    const lang = I18N.lang;
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'en' ? 'ltr' : 'rtl';

    $('#appTitle').textContent = T('appTitle');
    if ($('#updateNow')) $('#updateNow').textContent = T('updateNow');
    if ($('#btnCamFallback span')) $('#btnCamFallback span').textContent = T('camFallback');
    try { paintBell(); } catch (e) {}
    if (!$('#updateBar').hidden) $('#updateTxt').textContent = T('updateReady');
    $('#btnLang').textContent = T('langBtn');
    $('#tabScan').textContent = T('tabScan');
    $('#tabList').textContent = T('tabList');
    $('#tabSend').textContent = T('tabSend');
    if ($('#tabTeam')) $('#tabTeam').textContent = T('tabTeam');
    const searchIn = $('#search');
    if (searchIn) searchIn.placeholder = T('searchPh');
    const nsIn = $('#nsSearch');
    if (nsIn) nsIn.placeholder = T('searchBrandPh');
    $('#camIdleTxt').textContent = T('camIdle');
    try { const _it = $('#camIdleTip'); if (_it) _it.textContent = T('camIdleTip'); } catch (e) {}
    $('#camHeadTxt').textContent = T('camHead');
    const backLbl = $('#camBackLbl');
    if (backLbl) backLbl.textContent = T('rvBack'); else $('#camToggle').textContent = T('rvBack');
    const startSpan = $('#btnStart span');
    startSpan.textContent = Scanner.isActive() ? T('camStop') : T('camStart');
    const shotLbl = $('#shotLbl');
    if (shotLbl) shotLbl.textContent = T('shotLbl');
    $('#btnShot').setAttribute('aria-label', T('camShot'));
    const tb = $('#btnTorch');
    if (tb) tb.querySelector('span').textContent = Scanner.isTorchOn() ? T('torchOn') : T('torch');
    const lb = $('#btnLens');
    if (lb) lb.querySelector('span').textContent = T('camLens');
    $('#btnPick span').textContent = T('camPick');

    const heroLbl = $('#btnOpenCam span');
    if (heroLbl) heroLbl.textContent = T('scanHero');
    const pickLbl = $('#btnPickMain span');
    if (pickLbl) pickLbl.textContent = T('camPick');
    const cfT = $('#fieldsCardT');
    if (cfT) cfT.textContent = T('cardFields');
    const rvT = $('#rvTitle');
    if (rvT) rvT.textContent = T('rvTitle');
    const dtL = $('#btnDetails span');
    if (dtL) dtL.textContent = T('dtDetails');
    /* كل عنصر هنا اختياري: لو عنصر اتشال من الـDOM، النصوص التانية تكمل عادي
       (كان #lStorage بيوقف الدالة كلها لأن الحقل بقى #lSR) */
    const setTxt = (sel, val) => { const el = $(sel); if (el) el.textContent = val; };
    const setHtml = (sel, val) => { const el = $(sel); if (el) el.innerHTML = val; };
    setTxt('#lCode', T('lCode'));
    setTxt('#lName', T('lName'));
    setTxt('#lImei1', T('lImei1'));
    setHtml('#lImei2', T('lImei2') + ' <small>' + T('lImei2Opt') + '</small>');
    setTxt('#lSerial', T('lSerial'));
    setTxt('#lSR', isIphone() ? T('lStorage') : T('lSR'));
    setTxt('#lColour', T('lColour'));
    setTxt('#lBarcode', T('lBarcode'));

    setTxt('#btnClear span', T('actCancel'));
    setTxt('#btnSave span', state.learnMode === true ? T('learnSave') : (state.editId ? T('saveEdit') : T('actSave')));
    setTxt('#suggestUse', T('suggestUse'));
    setTxt('#cropFailT', T('cropFailTitle'));
    setTxt('#cropFailB', T('cropFailBody'));

    /* كل نص ثابت بيتبع اللغة: الـplaceholder وعناوين الأزرار المخفية */
    const setPh = (sel, val) => { const el = $(sel); if (el) el.setAttribute('placeholder', val); };
    const setAria = (sel, val) => { const el = $(sel); if (el) el.setAttribute('aria-label', val); };
    /* v10.311: الخانة الفاضية بتعرض سامبل بخط خفيف يوضح شكل القيمة — مفيش جُمل */
    const enUI = (I18N.lang === 'en');
    setPh('#fName', 'Galaxy A57');
    /* v10.314: سامبل مقنّع — أول ٣ خانات بس والباقي X عشان محدش يستخدمه كرقم حقيقي */
    setPh('#fImei1', '351XXXXXXXXXXXX');
    setPh('#fImei2', '352XXXXXXXXXXXX');
    setPh('#fSerial', 'R58XXXXXXXX');
    setPh('#fColour', enUI ? 'Blue' : 'أزرق');
    setPh('#fCode', 'SM-A576B');
    setPh('#fBarcode', '880XXXXXXXXXX');
    setPh('#fSR', '256|12');
    setPh('#fStorage', '256');
    setPh('#fRam', '12');
    setAria('#fStorage', T('phStorage'));
    setAria('#fRam', T('phRam'));
    setPh('#search', T('phSearchList'));
    setPh('#nsSearch', T('phSearchName'));
    setPh('#searchIn', T('phSearchTeam'));
    setPh('#invEmp', T('phEmpCode'));
    setAria('#namePick', T('ariaPick'));
    setAria('#btnShot', T('ariaShot'));
    setAria('#btnPick', T('ariaPhotos'));
    setAria('#btnPickMain', T('ariaPhotos'));
    setTxt('#btnAutoLbl', T('tkAuto'));
    try { state.learnMode = learnStoredOn(); } catch (e) {}
    try { learnPaint(); } catch (e) {}
    try { learnRefreshCount(); } catch (e) {}
    setTxt('#tkLbl', T('tkFrameLbl'));
    setAria('#btnAuto', T('tkAuto'));
    $('#cropFailWhole').textContent = T('cropFailWhole');
    $('#cropFailManual').textContent = T('cropFailManual');

    $('#stTodayL').textContent = T('stToday');
    $('#stYestL').textContent = T('stYest');
    $('#stMonthL').textContent = T('stMonth');
    { const se = $('#search'); if (se) se.placeholder = T('searchPh'); }

    $('#lPeriod').textContent = T('lPeriod');
    $('#lFrom').textContent = T('lFrom');
    $('#lTo').textContent = T('lTo');
    $('#qToday').textContent = T('qToday');
    $('#q7').textContent = T('q7');
    $('#qMonth').textContent = T('qMonth');
    $('#qAll').textContent = T('qAll');
    $('#sumLabel').textContent = T('sumLabel');
    $('#lCols').textContent = T('lCols');
    $('#btnPreview span').textContent = T('btnPreview');
    $('#btnExport span').textContent = T('btnExport');
    $('#sheetTitle').textContent = T('sheetTitle');
    $('#sheetNote').textContent = T('sheetNote');

    renderChips();
  }

  const STORAGE_OPTS = ['32', '64', '128', '256', '512', '1024'];
  const RAM_OPTS = ['2', '3', '4', '6', '8', '12', '16'];
  const NAME_CATALOG = {
    'Apple': ['iPhone 17 Pro Max', 'iPhone 17 Pro', 'iPhone 17', 'iPhone 17 Air', 'iPhone 16 Pro Max', 'iPhone 16 Pro', 'iPhone 16', 'iPhone 16e', 'iPhone 15 Pro Max', 'iPhone 15', 'iPhone 14', 'iPhone 13', 'iPhone 12', 'iPhone 11', 'iPhone SE', 'iPad 11', 'iPad Air'],
    'Samsung': ['Galaxy S25 Ultra', 'Galaxy S25', 'Galaxy S24', 'Galaxy A57', 'Galaxy A37', 'Galaxy A27', 'Galaxy A17', 'Galaxy A16', 'Galaxy A07', 'Galaxy A06', 'Galaxy M16', 'Galaxy M36', 'Galaxy Tab A9', 'Galaxy Tab S10'],
    'Infinix': ['Hot 70', 'Hot 70i', 'Hot 60i', 'Hot 50', 'Hot 40i', 'Smart 20', 'Smart 10', 'Smart 9', 'Note 60', 'Note 50', 'Note 40', 'Zero 40'],
    'Tecno': ['Spark 40', 'Spark 30', 'Spark 20', 'Camon 40', 'Camon 30', 'Pop 10', 'Pova 7', 'Pova 6', 'Phantom X2'],
    'Xiaomi': ['Redmi Note 17', 'Redmi Note 17 5G', 'Redmi Note 16', 'Redmi 15C', 'Redmi A5', 'Redmi 14C', 'POCO X7', 'POCO M7', 'Xiaomi 15'],
    'realme': ['realme C85', 'realme C75', 'realme C65', 'realme C61', 'realme Note 60', 'realme Note 50', 'realme 14 Pro', 'realme 13'],
    'OPPO': ['OPPO A5', 'OPPO A5 Pro', 'OPPO A6', 'OPPO A16', 'OPPO A78', 'OPPO Reno 14', 'OPPO Reno 13', 'OPPO F29'],
    'vivo': ['vivo Y29', 'vivo Y19s', 'vivo Y18', 'vivo V50', 'vivo V40', 'vivo X200'],
    'Honor': ['Honor X7c', 'Honor X6c', 'Honor X9c', 'Honor Magic 7'],
    'Huawei': ['Huawei Nova 13', 'Huawei Nova 12', 'Huawei Y9'],
    'Nokia': ['Nokia 110', 'Nokia 105', 'Nokia C32'],
    'Itel': ['Itel A70', 'Itel A60', 'Itel P55'],
    'OnePlus': ['OnePlus 13', 'OnePlus Nord 5', 'OnePlus Nord CE5'],
    'Motorola': ['Moto G85', 'Moto G55', 'Moto E15'],
    'Lenovo': ['Lenovo Tab M11', 'Lenovo Tab Plus', 'Lenovo Tab P12'],
    'Google': ['Pixel 9', 'Pixel 9 Pro', 'Pixel 8a'],
    'Nothing': ['Nothing Phone 3a', 'CMF Phone 2'],
    'Lava': ['Lava Blaze 3', 'Lava Yuva 4'],
    'ZTE': ['ZTE Blade A75']
  };
  const ALL_NAMES = [];
  Object.keys(NAME_CATALOG).forEach(b => NAME_CATALOG[b].forEach(n => ALL_NAMES.push({ brand: b, name: n })));


  // مواصفات كل موديل: المساحات والرامات اللي نزلت فعلًا
  const SPECS = {
    'iPhone 17 Pro Max': { storage: ['256', '512', '1024', '2048'], ram: [] },
    'iPhone 17 Pro': { storage: ['256', '512', '1024'], ram: [] },
    'iPhone 17': { storage: ['256', '512'], ram: [] },
    'iPhone 17 Air': { storage: ['256', '512', '1024'], ram: [] },
    'iPhone 16 Pro Max': { storage: ['256', '512', '1024'], ram: [] },
    'iPhone 16 Pro': { storage: ['128', '256', '512', '1024'], ram: [] },
    'iPhone 16': { storage: ['128', '256', '512'], ram: [] },
    'iPhone 16e': { storage: ['128', '256', '512'], ram: [] },
    'iPhone 15 Pro Max': { storage: ['256', '512', '1024'], ram: [] },
    'iPhone 15': { storage: ['128', '256', '512'], ram: [] },
    'iPhone 14': { storage: ['128', '256', '512'], ram: [] },
    'iPhone 13': { storage: ['128', '256', '512'], ram: [] },
    'iPhone 12': { storage: ['64', '128', '256'], ram: [] },
    'iPhone 11': { storage: ['64', '128', '256'], ram: [] },
    'iPhone SE': { storage: ['64', '128', '256'], ram: [] },
    'iPad 11': { storage: ['128', '256', '512'], ram: [] },
    'iPad Air': { storage: ['128', '256', '512', '1024'], ram: [] },
    'Galaxy S25 Ultra': { storage: ['256', '512', '1024'], ram: ['12', '16'] },
    'Galaxy S25': { storage: ['128', '256', '512'], ram: ['8', '12'] },
    'Galaxy S24': { storage: ['128', '256', '512'], ram: ['8'] },
    'Galaxy A57': { storage: ['128', '256'], ram: ['6', '8', '12'] },
    'Galaxy A37': { storage: ['128', '256'], ram: ['6', '8'] },
    'Galaxy A27': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'Galaxy A17': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'Galaxy A16': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'Galaxy A07': { storage: ['64', '128'], ram: ['4', '6'] },
    'Galaxy A06': { storage: ['64', '128'], ram: ['4', '6'] },
    'Galaxy M16': { storage: ['128'], ram: ['6', '8'] },
    'Galaxy M36': { storage: ['128', '256'], ram: ['6', '8'] },
    'Galaxy Tab A9': { storage: ['64', '128'], ram: ['4', '8'] },
    'Galaxy Tab S10': { storage: ['256', '512'], ram: ['12'] },
    'Hot 70': { storage: ['128', '256'], ram: ['6', '8'] },
    'Hot 70i': { storage: ['128', '256'], ram: ['6', '8'] },
    'Hot 60i': { storage: ['128', '256'], ram: ['6', '8'] },
    'Hot 50': { storage: ['128', '256'], ram: ['6', '8'] },
    'Hot 40i': { storage: ['128', '256'], ram: ['6', '8'] },
    'Smart 20': { storage: ['64', '128'], ram: ['4'] },
    'Smart 10': { storage: ['64', '128'], ram: ['4'] },
    'Smart 9': { storage: ['64', '128'], ram: ['3', '4'] },
    'Note 60': { storage: ['128', '256'], ram: ['8'] },
    'Note 50': { storage: ['128', '256'], ram: ['8'] },
    'Note 40': { storage: ['256'], ram: ['8', '12'] },
    'Zero 40': { storage: ['256', '512'], ram: ['8', '12'] },
    'Spark 40': { storage: ['128', '256'], ram: ['8'] },
    'Spark 30': { storage: ['128', '256'], ram: ['6', '8'] },
    'Spark 20': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'Camon 40': { storage: ['256'], ram: ['8'] },
    'Camon 30': { storage: ['256'], ram: ['8'] },
    'Pop 10': { storage: ['64', '128'], ram: ['4'] },
    'Pova 7': { storage: ['256'], ram: ['8', '12'] },
    'Pova 6': { storage: ['256'], ram: ['8'] },
    'Phantom X2': { storage: ['256'], ram: ['8', '12'] },
    'Redmi Note 17': { storage: ['128', '256'], ram: ['6', '8'] },
    'Redmi Note 17 5G': { storage: ['128', '256'], ram: ['6', '8'] },
    'Redmi Note 16': { storage: ['128', '256'], ram: ['6', '8'] },
    'Redmi 15C': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'Redmi A5': { storage: ['64', '128'], ram: ['3', '4'] },
    'Redmi 14C': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'POCO X7': { storage: ['256', '512'], ram: ['8', '12'] },
    'POCO M7': { storage: ['128', '256'], ram: ['6', '8'] },
    'Xiaomi 15': { storage: ['256', '512'], ram: ['12'] },
    'realme C85': { storage: ['128', '256'], ram: ['6', '8'] },
    'realme C75': { storage: ['128', '256'], ram: ['8'] },
    'realme C65': { storage: ['128', '256'], ram: ['6', '8'] },
    'realme C61': { storage: ['128', '256'], ram: ['6'] },
    'realme Note 60': { storage: ['128', '256'], ram: ['4', '6', '8'] },
    'realme Note 50': { storage: ['64', '128'], ram: ['4'] },
    'realme 14 Pro': { storage: ['256', '512'], ram: ['8', '12'] },
    'realme 13': { storage: ['256', '512'], ram: ['8', '12'] },
    'OPPO A5': { storage: ['64', '128', '256'], ram: ['4', '6', '8'] },
    'OPPO A5 Pro': { storage: ['128', '256'], ram: ['6', '8'] },
    'OPPO A6': { storage: ['128', '256'], ram: ['6', '8'] },
    'OPPO A16': { storage: ['64', '128'], ram: ['4'] },
    'OPPO A78': { storage: ['128', '256'], ram: ['6', '8'] },
    'OPPO Reno 14': { storage: ['256', '512'], ram: ['8', '12'] },
    'OPPO Reno 13': { storage: ['256', '512'], ram: ['8', '12'] },
    'OPPO F29': { storage: ['128', '256'], ram: ['8'] },
    'vivo Y29': { storage: ['128', '256'], ram: ['6', '8'] },
    'vivo Y19s': { storage: ['128', '256'], ram: ['6'] },
    'vivo Y18': { storage: ['128'], ram: ['4', '6'] },
    'vivo V50': { storage: ['256', '512'], ram: ['8', '12'] },
    'vivo V40': { storage: ['256', '512'], ram: ['8', '12'] },
    'vivo X200': { storage: ['256', '512'], ram: ['12', '16'] },
    'Honor X7c': { storage: ['128', '256'], ram: ['6', '8'] },
    'Honor X6c': { storage: ['128', '256'], ram: ['4', '6'] },
    'Honor X9c': { storage: ['256', '512'], ram: ['8', '12'] },
    'Honor Magic 7': { storage: ['256', '512'], ram: ['12'] },
    'Huawei Nova 13': { storage: ['256', '512'], ram: ['8', '12'] },
    'Huawei Nova 12': { storage: ['256', '512'], ram: ['8'] },
    'Huawei Y9': { storage: ['64', '128'], ram: ['4'] },
    'Nokia 110': { storage: [], ram: [] },
    'Nokia 105': { storage: [], ram: [] },
    'Nokia C32': { storage: ['64', '128'], ram: ['4'] },
    'Itel A70': { storage: ['128', '256'], ram: ['4', '6'] },
    'Itel A60': { storage: ['64', '128'], ram: ['3', '4'] },
    'Itel P55': { storage: ['128', '256'], ram: ['6', '8'] },
    'OnePlus 13': { storage: ['256', '512'], ram: ['12', '16'] },
    'OnePlus Nord 5': { storage: ['256', '512'], ram: ['8', '12'] },
    'OnePlus Nord CE5': { storage: ['128', '256'], ram: ['8'] },
    'Moto G85': { storage: ['128', '256'], ram: ['8', '12'] },
    'Moto G55': { storage: ['128', '256'], ram: ['4', '8'] },
    'Moto E15': { storage: ['64', '128'], ram: ['3', '4'] },
    'Lenovo Tab M11': { storage: ['64', '128'], ram: ['4', '8'] },
    'Lenovo Tab Plus': { storage: ['128', '256'], ram: ['8'] },
    'Lenovo Tab P12': { storage: ['128', '256'], ram: ['8'] },
    'Pixel 9': { storage: ['128', '256'], ram: ['12'] },
    'Pixel 9 Pro': { storage: ['128', '256', '512'], ram: ['16'] },
    'Pixel 8a': { storage: ['128', '256'], ram: ['8'] },
    'Nothing Phone 3a': { storage: ['128', '256'], ram: ['8', '12'] },
    'CMF Phone 2': { storage: ['128', '256'], ram: ['8'] },
    'Lava Blaze 3': { storage: ['128'], ram: ['6'] },
    'Lava Yuva 4': { storage: ['64', '128'], ram: ['4'] },
    'ZTE Blade A75': { storage: ['128', '256'], ram: ['4', '6'] },
    /* موديلات 2026 اللي في الكاتالوج */
    'iPhone 17e': { storage: ['256', '512'], ram: [] },
    'iPhone Air': { storage: ['256', '512', '1024'], ram: [] },
    'iPhone 18 Pro': { storage: ['256', '512', '1024', '2048'], ram: [] },
    'iPhone 18 Pro Max': { storage: ['256', '512', '1024', '2048'], ram: [] },
    'iPhone Duo': { storage: ['256', '512', '1024', '2048'], ram: [] },
    'Galaxy S26 Ultra': { storage: ['256', '512', '1024'], ram: ['12', '16'] },
    'Galaxy S26+': { storage: ['256', '512'], ram: ['12'] },
    'Galaxy S26': { storage: ['256', '512'], ram: ['12'] },
    'Galaxy S26 FE': { storage: ['128', '256', '512'], ram: ['8'] },
    'Galaxy S25 Edge': { storage: ['256', '512'], ram: ['12'] },
    'Galaxy S25 FE': { storage: ['128', '256', '512'], ram: ['8'] }
  };

  /* ألوان كل موديل زي ما الشركة المصنّعة نزّلتها (مش قايمة عامة) */
  const MODEL_COLOURS = {
    'iPhone 18 Pro': ['أسود', 'فضي', 'جلاسيير', 'برجندي'],
    'iPhone 18 Pro Max': ['أسود', 'فضي', 'جلاسيير', 'برجندي'],
    'iPhone Duo': ['سماء ليل', 'أبيض نجمي'],
    'iPhone 17 Pro Max': ['فضي', 'برتقالي كوني', 'أزرق غامق'],
    'iPhone 17 Pro': ['فضي', 'برتقالي كوني', 'أزرق غامق'],
    'iPhone 17': ['أسود', 'أبيض', 'أزرق ضبابي', 'سيج', 'لافندر'],
    'iPhone 17 Air': ['أسود فضاء', 'أبيض سحابي', 'ذهبي فاتح', 'أزرق سماوي'],
    'iPhone Air': ['أسود فضاء', 'أبيض سحابي', 'ذهبي فاتح', 'أزرق سماوي'],
    'iPhone 17e': ['أسود', 'أبيض', 'وردي فاتح'],
    'iPhone 16 Pro Max': ['تيتانيوم أسود', 'تيتانيوم أبيض', 'تيتانيوم طبيعي', 'تيتانيوم صحراوي'],
    'iPhone 16 Pro': ['تيتانيوم أسود', 'تيتانيوم أبيض', 'تيتانيوم طبيعي', 'تيتانيوم صحراوي'],
    'iPhone 16': ['أسود', 'أبيض', 'وردي', 'تركواز', 'أزرق أولترامارين'],
    'iPhone 16e': ['أسود', 'أبيض'],
    'iPhone 15 Pro Max': ['تيتانيوم أسود', 'تيتانيوم أبيض', 'تيتانيوم طبيعي', 'تيتانيوم أزرق'],
    'iPhone 15': ['أسود', 'أزرق', 'أخضر', 'أصفر', 'وردي'],
    'iPhone 14': ['ميدنايت', 'ستارلايت', 'أزرق', 'بنفسجي', 'أصفر', 'أحمر'],
    'iPhone 13': ['ميدنايت', 'ستارلايت', 'أزرق', 'وردي', 'أخضر', 'أحمر'],
    'iPhone 12': ['أسود', 'أبيض', 'أزرق', 'أخضر', 'أحمر'],
    'iPhone 11': ['أسود', 'أبيض', 'أخضر', 'أصفر', 'بنفسجي', 'أحمر'],
    'iPhone SE': ['ميدنايت', 'ستارلايت', 'أحمر'],
    'iPad 11': ['أزرق', 'وردي', 'أصفر', 'فضي'],
    'iPad Air': ['رمادي فضاء', 'أزرق', 'بنفسجي', 'ستارلايت'],
    'Galaxy S26 Ultra': ['أسود', 'أبيض', 'فضي', 'أزرق سماوي', 'بنفسجي كوبالت'],
    'Galaxy S26+': ['أسود', 'أبيض', 'فضي', 'أزرق سماوي', 'بنفسجي كوبالت'],
    'Galaxy S26': ['أسود', 'أبيض', 'فضي', 'أزرق سماوي', 'بنفسجي كوبالت'],
    'Galaxy S25 Ultra': ['تيتانيوم أزرق فضي', 'تيتانيوم أسود', 'تيتانيوم أبيض فضي', 'تيتانيوم رمادي', 'تيتانيوم أخضر', 'تيتانيوم ذهبي وردي'],
    'Galaxy S25': ['كحلي', 'أزرق جليدي', 'أخضر نعناعي', 'فضي', 'أسود أزرق', 'مرجاني أحمر'],
    'Galaxy S24': ['أسود أونيكس', 'رمادي رخامي', 'بنفسجي كوبالت', 'أصفر عنبري', 'أخضر'],
    'Galaxy A57': ['أسود', 'أزرق', 'رمادي', 'بنفسجي'],
    'Galaxy A37': ['أسود', 'أزرق', 'رمادي', 'أخضر'],
    'Galaxy A27': ['أسود', 'أزرق', 'رمادي'],
    'Galaxy A17': ['أسود', 'أزرق', 'رمادي'],
    'Galaxy A16': ['أسود', 'أزرق', 'رمادي', 'أخضر'],
    'Galaxy A07': ['أسود', 'أخضر', 'رمادي'],
    'Galaxy A06': ['أسود', 'فضي', 'أزرق فاتح']
  };

  let codeIndex = null;
  function buildCodeIndex() {
    const idx = {};
    if (catalog) {
      catalog.models.forEach((m) => {
        const codes = [].concat(m.model_codes || [], m.code ? [m.code] : []);
        codes.forEach((c) => {
          const k = String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
          if (k.length >= 4) idx[k] = m.name;
        });
      });
    }
    codeIndex = idx;
  }

  /* تصحيح كود الموديل: الـOCR بيخلط 9/S و0/O و1/I — بنجرّب البدائل ونقبل اللي الكتالوج يعرفه */
  function repairCode(code) {
    const c = String(code || '').toUpperCase().replace(/\s+/g, '');
    if (!c) return '';
    if (modelFromCode(c)) return c;
    const base = c.replace(/\/.*$/, '');
    if (modelFromCode(base)) return base;
    const map = { S: ['3', '9', '5'], '3': ['S', '8'], O: ['0'], I: ['1'], B: ['8'], Z: ['2'], G: ['6'], Q: ['0'], T: ['7'], L: ['1'],
      '9': ['S'], '5': ['S'], '0': ['O'], '1': ['I', 'L'], '8': ['B'], '2': ['Z'], '6': ['G'], '7': ['T'] };
    /* v10.317: كود بنمط ماركة صريح (CPH2831/RMX5566/SM-A376B) بيترجّح بالحرف حتى لو
       مش في الكتالوج — وإلا كان هياخد أقرب كود غلط من الكتالوج */
    const FAM = /^(CPH\d{4}|RMX\d{4,5}|SM-[A-Z]\d{3}[A-Z0-9\/]{0,5})$/;
    const hit = (v) => !!(modelFromCode(v) || modelFromCode(v.replace(/\/.*$/, '')) || FAM.test(v));
    const spots = [];
    for (let i = 0; i < c.length; i++) {
      const opts = map[c[i]];
      if (opts) spots.push([i, opts]);
    }
    // تبديل واحد
    for (let a = 0; a < spots.length; a++) {
      const [i, opts] = spots[a];
      for (let k = 0; k < opts.length; k++) {
        const v = c.slice(0, i) + opts[k] + c.slice(i + 1);
        if (hit(v)) return v;
      }
    }
    // تبديلين (زي 26081RA1SG → 26081RAI8G)
    for (let a = 0; a < spots.length; a++) {
      for (let bIdx = a + 1; bIdx < spots.length; bIdx++) {
        const [i, oi] = spots[a], [j, oj] = spots[bIdx];
        for (let k = 0; k < oi.length; k++) {
          for (let m = 0; m < oj.length; m++) {
            let v = c.slice(0, i) + oi[k] + c.slice(i + 1);
            v = v.slice(0, j) + oj[m] + v.slice(j + 1);
            if (hit(v)) return v;
          }
        }
      }
    }
    return c;
  }

  /* v10.150: تصحيح شكل الكود بالقالب — من غير كتالوج.
     سامسونج: SM-A556E (حرف + ٣ أرقام + حرف). الـOCR بيخلط S↔5 وO↔0 وI↔1 وB↔8 وZ↔2. */
  const DIGIT_FIX = { S: '5', O: '0', I: '1', B: '8', Z: '2', G: '6', T: '7', L: '1', Q: '0', D: '0', A: '4' };
  const LETTER_FIX = { '5': 'S', '0': 'O', '1': 'I', '8': 'B', '2': 'Z', '6': 'G', '7': 'T', '4': 'A' };
  function shapeRepair(code) {
    const raw = String(code || '').toUpperCase().replace(/\s+/g, '');
    if (!raw) return raw;
    /* SM-A556E / SM-A155F / SM-S921B */
    let m = raw.match(/^SM-?([A-Z0-9])([A-Z0-9]{3})([A-Z0-9])$/);
    if (m) {
      const a = LETTER_FIX[m[1]] || m[1];   /* أول حرف بعد SM- حرف سلسلة (A/S/M)، مش رقم */
      const mid = m[2].split('').map((c) => DIGIT_FIX[c] || c).join('');
      const last = LETTER_FIX[m[3]] || m[3];
      return 'SM-' + a + mid + last;
    }
    /* Axxxx (آيفون) */
    m = raw.match(/^A(\d{4})$/);
    if (m) return raw;
    return raw;
  }
  /* v10.295: كود مش موجود في الكتالوج → أقرب كود صحيح بنفس الطول وفرق حرف واحد
     (SM-A576B/DS → SM-A376B/DS، CPH28S1 → CPH2831) */
  function nearestCode(code) {
    try {
      const raw = String(code || '').toUpperCase().replace(/\s+/g, '');
      const suffix = (raw.match(/\/.*$/) || [''])[0];
      const k = raw.replace(/\/.*$/, '').replace(/[^A-Z0-9]/g, '');
      if (!k || k.length < 5) return '';
      if (!codeIndex) buildCodeIndex();
      const keys = Object.keys(codeIndex || {});
      if (!keys.length) return '';
      const score = [];
      for (let i = 0; i < keys.length; i++) {
        const c = keys[i];
        if (Math.abs(c.length - k.length) > 1) continue;
        /* اختلاف حرف واحد (استبدال) */
        if (c.length === k.length) {
          let diff = 0, bad = false;
          for (let j = 0; j < c.length; j++) { if (c[j] !== k[j]) { diff++; if (diff > 1) { bad = true; break; } } }
          if (!bad && diff === 1) score.push(c);
        }
      }
      if (!score.length) return '';
      /* v10.523c: الاقتراح ممنوع يعدّي عيلة — A37 وA57 موديلين مختلفين وفرق حرف واحد مش دليل.
         العيلة = البادئة لحد تاني رقم (SM-A37 / CPH26)، والفرق لازم يكون بعدها. */
      const fam = (c) => {
        const m = /^(.*?\d{2})/.exec(c);
        return m ? m[1] : c;
      };
      const famK = fam(k);
      const sameFam = score.filter((c) => fam(c) === famK);
      const crossed = score.filter((c) => fam(c) !== famK);
      if (crossed.length) { try { dlog('code_family_block', { read: k, blocked: crossed.slice(0, 3) }); } catch (e) {} }
      const pick = sameFam.length === 1 ? sameFam[0] : '';
      if (!pick) return '';
      /* نرجّع الكود بشكل مطبوع: SM-A376B + /DS */
      const name = (codeIndex || {})[pick] || '';
      const printed = name ? primaryCodeFor(name) : '';
      const base = printed || pick;
      if (suffix && /^SM-/.test(base) && !/\/DS$/i.test(base)) return base + suffix.toUpperCase();
      return base;
    } catch (e) { return ''; }
  }

  /* v10.507: ماركة الكود من الكتالوج — عشان ممنوع كود ماركة يتحط على صف ماركة تانية */
  function brandOfCode(code) {
    try {
      const hit = modelFromCode(String(code || '').replace(/\/.*$/, ''));
      if (!hit) return '';
      if (typeof hit === 'string') return brandOfName(hit);
      return hit.brand || brandOfName(hit.name || hit.model || '');
    } catch (e) { return ''; }
  }
  function codeKnown(code) {
    const c = String(code || '').toUpperCase();
    if (!c) return false;
    if (modelFromCode(c)) return true;
    const b = c.replace(/\/.*$/, '');
    return !!modelFromCode(b);
  }

  /* الكود المطبوع على العلبة: آبل بتطبع Axxxx، والكتالوج فيه كمان المعرّف الداخلي iPhone18,3.
     الأساسي هو Axxxx، والداخلي مرادف بس. */
  function primaryCodeFor(name) {
    const hit = catalogFind ? catalogFind(name) : null;
    if (!hit) return '';
    const codes = [].concat(hit.model_codes || [], hit.code ? [hit.code] : []).map((c) => String(c || '').trim());
    const printed = codes.find((c) => /^A\d{4}[A-Z]?$/i.test(c));
    return printed || String(hit.code || codes[0] || '');
  }

  /* لو الكود المقروء معرّف داخلي (iPhone18,3) نعرض الكود المطبوع بدله */
  function normalizeModelCode(code, name) {
    const c = String(code || '').trim();
    if (!c) return '';
    if (/^iPhone\d+,\d+$/i.test(c) || /^iPad\d+,\d+$/i.test(c)) {
      const nm = name || modelFromCode(c);
      const p = nm ? primaryCodeFor(nm) : '';
      return p || c;
    }
    return c;
  }

  function modelFromCode(code) {
    if (!codeIndex) buildCodeIndex();
    const k = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (k && codeIndex && codeIndex[k]) || '';
  }

  /* v10.174: تطبيع كود سامسونج الكامل — SM-A576BZAVMEA = SM-A576B + ZAV + MEA
     كود اللون ممكن ٢ أو ٣ حروف (SM-A276B + LV + MEA)، فبنجرّب الاتنين */
  function samsungCandidates(code) {
    const c = String(code || '').toUpperCase().replace(/\s+/g, '').replace(/\/.*$/, '');
    if (!/^SM-/.test(c)) return [];
    const out = [];
    [3, 2].forEach((cl) => {
      const re = new RegExp('^(SM-[A-Z]\\d{3,4}[A-Z]{0,2})([A-Z0-9]{' + cl + '})([A-Z]{3})$');
      const m = c.match(re);
      if (m) out.push({ base: m[1], colour: m[2], market: m[3] });
    });
    return out;
  }
  function samsungSplit(code) {
    const cands = samsungCandidates(code);
    if (!cands.length) return null;
    for (let i = 0; i < cands.length; i++) if (modelFromCode(cands[i].base)) return cands[i];
    return cands[0];
  }
  /* الكود اللي بيتطابق مع الكتالوج — الكود الكامل الأول، وبعده الجزء الأساسي */
  function baseModelCode(code) {
    const c = String(code || '').toUpperCase().replace(/\s+/g, '');
    if (!c) return '';
    if (modelFromCode(c)) return c;
    const cands = samsungCandidates(c);
    for (let i = 0; i < cands.length; i++) if (modelFromCode(cands[i].base)) return cands[i].base;
    const nod = c.replace(/\/.*$/, '');
    if (modelFromCode(nod)) return nod;
    return '';
  }
  /* أكواد ألوان سامسونج المؤكدة بس — أي كود مش هنا يفضل فاضي (مفيش تخمين) */
  const SAMSUNG_COLOUR_CODES = { ZAV: 'رمادي', LV: 'وردي فاتح', DB: 'كحلي', LB: 'أزرق فاتح' };
  /* v10.470: جدول «كود ↔ لون» — المفتاح كود الموديل الكامل، والقيمة حرفا اللون في الـSKU.
     المصدر: صفحات samsung.com الرسمية (كل صف متأكد من صفحة فيها اللون والـSKU مع بعض).
     أي كود مش موجود هنا → اللون يفضل «مش متأكد». ممنوع التخمين. */
  const SKU_COLOURS = {
    /* Galaxy A57 5G — samsung.com/levant .../galaxy-a57-5g/buy (DB/LB/ZA/ZV) */
    'SM-A576B': { DB: 'Navy', LB: 'Icyblue', ZA: 'Gray', ZV: 'Lilac' },
    /* Galaxy A56 5G — samsung.com slugs: lightgray/ZA (de), pink/LI (uk), olive/ZG (ae, WMEA) */
    'SM-A566B': { ZA: 'Light Gray', LI: 'Pink', ZG: 'Olive' },
    /* Galaxy A36 5G — black/ZK (uk), white/ZA (africa_en) */
    'SM-A366B': { ZK: 'Black', ZA: 'White' },
    /* Galaxy A26 5G — black/ZK (it), white/ZW (pt) */
    'SM-A266B': { ZK: 'Black', ZW: 'White' },
    /* Galaxy A16 5G — blue-black/ZK (uk), light-gray/ZA (it) */
    'SM-A166B': { ZK: 'Blue Black', ZA: 'Light Gray' }
  };
  /* v10.473: جدول EAN ↔ النسخة (موديل + لون). كل EAN بيدل على نسخة واحدة.
     المصدر لازم يكون صفحة/متجر بيعرض الـEAN مع الـSKU مع بعض. أي EAN مش هنا → فاضي. */
  const EAN_VARIANTS = {};
  function eanNorm(v) { return ean13(v); }
  function eanRow(ean) {
    const e = eanNorm(ean);
    if (e.length < 8) return null;
    return EAN_VARIANTS[e] || EAN_VARIANTS[e.slice(0, 13)] || EAN_VARIANTS[e.slice(0, 12)] || null;
  }
  function colourFromEan(ean) {
    const row = eanRow(ean);
    if (row && row.c) return row.c;
    /* v10.474: الجدول المتعلّم من السجلات — التعارض بيرجّع فاضي */
    try {
      const k = bcKey(ean);
      const learned = k ? bcMap()[k] : null;
      if (learned) return learned.conflict ? '' : (learned.colour || '');
    } catch (e) {}
    return '';
  }
  function eanLearnedCount() {
    try { const m = bcMap(); const ks = Object.keys(m); return { n: ks.length, c: ks.filter((k) => m[k].conflict).length }; } catch (e) { return { n: 0, c: 0 }; }
  }
  /* التعارض: الاتنين موجودين وبيقولوا لونين مختلفين → فاضي («مش متأكد»)، ممنوع الترجيح */
  function colourConflict(ean, code) {
    const a = colourFromEan(ean), b = colourFromSku(code);
    if (!a || !b) return false;
    return String(a).trim().toLowerCase() !== String(b).trim().toLowerCase();
  }
  function colourResolve(ean, code) {
    if (colourConflict(ean, code)) return '';
    return colourFromEan(ean) || colourFromSku(code) || '';
  }
  function colourFromSku(code) {
    const c = String(code || '').toUpperCase().replace(/\s+/g, '');
    const m = c.match(/^SM-([A-Z]\d{3}[A-Z])([A-Z]{2})/);
    if (!m) return '';
    const row = SKU_COLOURS['SM-' + m[1]];
    if (!row) return '';
    return row[m[2]] || '';
  }
  const SAMSUNG_MARKETS = { MEA: 'الشرق الأوسط وأفريقيا' };
  function colourFromCode(code) {
    /* v10.470: الـSKU الكامل أولًا (أدق)، وبعده الجدول القديم */
    const fromSku = colourFromSku(code);
    if (fromSku) return fromSku;
    const sp = samsungSplit(code);
    if (!sp) return '';
    return SAMSUNG_COLOUR_CODES[sp.colour] || '';
  }
  /* السيريال: نشيل المسافات والشرط قبل أي تحقق — «R KGL 8003WDH» مش سيريال */
  function normSerial(v) { return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); }
  function serialFromCodes(list, brand) {
    const cands = (list || []).map((c) => normSerial(c)).filter((v) => {
      if (!v || v.length < 8 || v.length > 16) return false;
      if (/^\d+$/.test(v)) return false;               /* أرقام بحتة = IMEI/EAN/EID */
      if (!/[A-Z]/.test(v) || !/\d/.test(v)) return false;
      if (brand === 'samsung') return /^[A-Z0-9]{11,12}$/.test(v);
      if (brand === 'apple') return /^[A-Z0-9]{10,12}$/.test(v);
      return true;
    });
    return cands.length ? cands[0] : '';
  }

  /* v10.437: ترحيل ألوان السجلات القديمة — بس القيم المطابقة بالحرف،
     وبيتخطى أي لون كتبه المستخدم بإيده (colourManual) أو أحدث من بداية الترحيل. */
  const LEGACY_COLOURS = {
    'برا بلو': 'icyblue', 'brave blue': 'icyblue', 'ايس بلو': 'icyblue', 'آيس بلو': 'icyblue',
    'كحلي': 'navy', 'كحلي أزرق': 'navy', 'navy': 'navy', 'navy blue': 'navy',
    'رمادي': 'gray', 'grey': 'gray', 'gray': 'gray',
    'أزرق جليدي': 'icyblue', 'أزرق فاتح': 'icyblue', 'ايسي بلو': 'icyblue',
    'ليلكي': 'lilac', 'lilac': 'lilac', 'فضي': 'silver', 'silver': 'silver',
    'أخضر': 'green', 'green': 'green', 'أسود': 'black', 'black': 'black'
  };
  async function migrateLegacyColours() {
    /* v10.453: النسخة ٢ من الترحيل — بتشغّل التحويل لـ«برا بلو» لأجهزة اترحّلت قبل إضافة القاعدة */
    try { if (localStorage.getItem('dl.colourMigrated') === '2') return; } catch (e) { return; }
    const startedAt = Date.now();
    let changed = 0, skipped = 0;
    try {
      for (const d of (state.devices || [])) {
        const cur = String(d.colour || '').trim();
        if (!cur) continue;
        if (d.colourManual === true || (Number(d.colourAt) || 0) > startedAt) { skipped += 1; try { cover('colour_migrate', { from: cur, to: cur, model: d.name || '', skipped: 'manual' }); } catch (e) {} continue; }
        const canon = colourCanon(cur).toLowerCase();
        const box = coloursFor(d.name);
        const already = box && box.some((x) => colourCanon(x).toLowerCase() === canon);
        if (already) continue;
        const to = LEGACY_COLOURS[cur] || LEGACY_COLOURS[canon] || '';
        if (!to) { try { cover('colour_migrate', { from: cur, to: '', model: d.name || '', skipped: 'unknown' }); } catch (e) {} continue; }
        const boxHit = box && box.find((x) => colourCanon(x).toLowerCase() === to);
        const next = boxHit ? colourCanon(boxHit) : to;
        try {
          const upd = Object.assign({}, d, { colour: next, updatedAt: Date.now(), dirty: true });
          await DB.update(upd);
          const ix = state.devices.findIndex((x) => x.id === upd.id);
          if (ix >= 0) state.devices[ix] = upd;
          changed += 1;
          try { cover('colour_migrate', { from: cur, to: next, model: d.name || '', skipped: '' }); } catch (e) {}
        } catch (e) {
          try { cover('colour_migrate', { from: cur, to: next, model: d.name || '', skipped: 'write_fail' }); } catch (e2) {}
        }
      }
    } catch (e) {}
    try { localStorage.setItem('dl.colourMigrated', '2'); } catch (e) {}
    try { dlog('colour_migrate_done', { changed: changed, skipped: skipped }); } catch (e) {}
    try { if (changed) { renderList(); renderSend(); } } catch (e) {}
  }
  /* v10.425: أسماء الألوان زي المطبوع على العلبة بالظبط (مقروءة من ملصق الجهاز)
     — الكتالوج بيدي أسماء GSMArena، والعلبة بتطبع اسم تاني للماركة. */
  const BOX_COLOURS = {
    'Galaxy A57': ['Awesome Navy', 'Awesome Gray', 'Awesome Icyblue', 'Awesome Lilac']
  };
  function coloursFor(name) {
    const t = String(name || '').trim();
    if (!t) return null;
    if (BOX_COLOURS[t]) return BOX_COLOURS[t].slice();
    const cat = catalogSpec(t);
    if (cat && cat.colours && cat.colours.length) {
      /* v10.334: أسماء الألوان إنجليزي زي المطبوع على العلبة — في العربي والإنجليزي
         (طلب مجدي: يلاقي الاسم اللي على العلبة ويختاره) */
      return cat.colours.slice();
    }
    if (MODEL_COLOURS[t]) return MODEL_COLOURS[t];
    const low = t.toLowerCase();
    const k = Object.keys(MODEL_COLOURS).find(x => x.toLowerCase() === low);
    if (k) return MODEL_COLOURS[k];
    const brand = brandOfName(t);
    if (brand && low.indexOf(brand.toLowerCase()) === 0) {
      const rest = t.slice(brand.length).trim();
      const k2 = Object.keys(MODEL_COLOURS).find(x => x.toLowerCase() === rest.toLowerCase());
      if (k2) return MODEL_COLOURS[k2];
    }
    return null;
  }

  function fmtStorage(v) {
    const s = String(v || '');
    if (s === '1024') return '1TB';
    if (s === '2048') return '2TB';
    if (s === '4096') return '4TB';
    return s;
  }

  /* fetch بمهلة قصيرة: أي مسار بطيء بيرجع fallback بدل ما يعلّق الواجهة */
  function fetchT(url, opts, ms) {
    const ctl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    const to = setTimeout(() => { if (ctl) { try { ctl.abort(); } catch (e) {} } }, ms || 5000);
    const o = Object.assign({}, opts || {}, ctl ? { signal: ctl.signal } : {});
    return fetch(url, o).finally(() => clearTimeout(to));
  }

  /* ---------- قاعدة TAC: أول ٨ أرقام من الـIMEI → الموديل ---------- */
  const TAC_URL = 'tac/tac.json';
  const TAC_KEY = 'dl.tac';
  let tacMap = null, tacPromise = null, tacBusy = false;

  function buildTacMap(d) {
    const out = {};
    const models = (d && d.models) || {};
    Object.keys(models).forEach((m) => {
      const list = models[m] || [];
      for (let i = 0; i < list.length; i++) out[String(list[i])] = m;
    });
    tacMap = out;
  }

  function tacCanon(m) {
    return canonicalName(m) || m;
  }

  function tacFromStorage() {
    try {
      const raw = localStorage.getItem(TAC_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      return d && d.models ? d : null;
    } catch (e) { return null; }
  }

  async function loadTac() {
    if (tacMap) return tacMap;
    const cached = tacFromStorage();
    if (cached) buildTacMap(cached);
    if (tacPromise) return tacPromise;
    tacPromise = (async () => {
      try {
        const r = await fetchT(TAC_URL + '?t=' + Date.now(), {}, 4000);   /* v10.332: مفيش كاش أبدي */
        if (!r.ok) throw new Error('tac ' + r.status);
        const d = await r.json();
        if (d && d.models) {
          buildTacMap(d);
          try { localStorage.setItem(TAC_KEY, JSON.stringify(d)); } catch (e) {}
        }
      } catch (e) { /* أوفلاين: بنكمل بالكاش */ }
      return tacMap;
    })();
    return tacPromise;
  }

  const TAC_STAGE_KEY = 'dl.tac.stage.';

  function mergeTac(d) {
    const models = (d && d.models) || {};
    if (!tacMap) tacMap = {};
    Object.keys(models).forEach((k) => {
      const bar = k.indexOf('|');
      const brand = bar >= 0 ? k.slice(0, bar) : '';
      let name = bar >= 0 ? k.slice(bar + 1) : k;
      if (brand && name.toUpperCase().indexOf(brand.toUpperCase()) === 0) name = name.slice(brand.length).trim();
      let canon = canonicalName(name);
      if (!canon) {
        const hasBrand = brand && name.toUpperCase().indexOf(brand.toUpperCase()) >= 0;
        const niceBrand = brand ? brand.charAt(0) + brand.slice(1).toLowerCase() : '';
        canon = (brand && !hasBrand) ? (niceBrand + ' ' + name) : name;
      }
      const list = models[k] || [];
      for (let i = 0; i < list.length; i++) if (!tacMap[String(list[i])]) tacMap[String(list[i])] = canon;
    });
  }

  /* مراحل إضافية بتتحمل في الخلفية مرة واحدة، وبتتخزن على الجهاز — اتنين بالكتير في نفس الوقت */
  function tacNetOk() {
    try {
      if (navigator.onLine === false) return false;
      const c = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
      if (!c) return true;
      if (c.saveData) return false;
      if (/^(slow-2g|2g|3g)$/.test(String(c.effectiveType || ''))) return false;
      return true;
    } catch (e) { return true; }
  }

  /* v10.332: ملفات الـTAC كانت بتتكاش للأبد (force-cache + مفتاح localStorage ثابت)،
     فأي TAC جديد ماكانش بيوصل. بقى في رقم إصدار في tac/index.json:
     ?v=<version> على الطلب + مفتاح التخزين مربوط بنفس الرقم. */
  function tacStageOnce(f, ver) {
    const g = String(f).replace(/\.json$/, '');
    const v = String(ver || 1);
    const key = TAC_STAGE_KEY + g + ':v' + v;
    try {
      const raw = localStorage.getItem(key);
      if (raw) { mergeTac(JSON.parse(raw)); return Promise.resolve(); }
    } catch (e) {}
    return fetchT('tac/' + f + '?v=' + encodeURIComponent(v), {}, 6000)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        mergeTac(d);
        try { localStorage.setItem(key, JSON.stringify(d)); } catch (e) {}
      })
      .catch(() => {});
  }

  let tacStagesRunning = false;
  async function loadTacStages() {
    if (tacStagesRunning) return;
    if (!tacNetOk()) {
      window.addEventListener('online', () => setTimeout(loadTacStages, 4000), { once: true });
      return;
    }
    tacStagesRunning = true;
    try {
      let list = [];
      let tacVer = 1;
      try {
        const r = await fetchT('tac/index.json?t=' + Date.now(), {}, 4000);
        if (r.ok) {
          const man = await r.json();
          list = ((man && man.stages) || []).map((x) => x.file).filter(Boolean);
          tacVer = Number(man && man.version) || 1;
        }
      } catch (e) { list = []; }
      for (let i = 0; i < list.length; i += 2) {
        if (!tacNetOk()) {
          tacStagesRunning = false;
          window.addEventListener('online', () => setTimeout(loadTacStages, 4000), { once: true });
          return;
        }
        await Promise.all(list.slice(i, i + 2).map((f) => tacStageOnce(f, tacVer)));
        await new Promise((res) => setTimeout(res, 250));
      }
      maybeTacFill();
    } catch (e) { /* المراحل الإضافية اختيارية */ }
    tacStagesRunning = false;
  }

  function tacModel(imei) {
    const d = String(imei || '').replace(/\D/g, '');
    if (!tacMap || d.length < 8) return '';
    return tacMap[d.slice(0, 8)] || '';
  }

  function maybeTacFill() {
    if (tacBusy || !tacMap) return;
    const d = state.draft;
    const nameKnown = !!(d.name && catalogFind(d.name));
    /* v10.328: اسم مش في الكتالوج (زي «realme Mob») مايمنعش الـTAC —
       الـTAC بيدي الموديل الحقيقي، ومنه الكود واللون من الكتالوج */
    if (d.name && nameKnown) return;
    const raw = tacModel(d.imei1) || tacModel(d.imei2);
    if (!raw) return;
    const m = tacCanon(raw);
    if (d.name && !nameKnown && m && normName(m) !== normName(d.name)) {
      tacBusy = true;
      setDraftField('name', m);
      tacBusy = false;
      refreshFields();
      return;
    }
    /* v10.179: اسم الكتالوج من كود الملصق يكسب دايمًا.
       كود موجود ومش في الكتالوج؟ مفيش اسم تلقائي من الـTAC — اقتراح بس. */
    if (d.code) {
      const fromCode = baseModelCode(d.code);
      const codeName = fromCode ? modelFromCode(fromCode) : '';
      if (codeName) {
        if (normName(codeName) !== normName(m)) {
          tacBusy = true; setDraftField('name', codeName); tacBusy = false;
          refreshFields();
        }
        return;
      }
      state.suggestName = m;
      try { $('#suggestBox').hidden = !m; updateSuggestion(); } catch (e) {}
      return;
    }
    tacBusy = true;
    setDraftField('name', m);
    tacBusy = false;
    refreshFields();
    toast(T('tacFound', { x: m }));
  }

  function maybeCodeFill() {
    if (tacBusy) return;
    const d = state.draft;
    if (d.name || !d.code) return;
    const m = modelFromCode(d.code);
    if (!m) return;
    tacBusy = true;
    setDraftField('name', m);
    tacBusy = false;
    refreshFields();
    toast(T('codeFound', { x: m }));
  }

  /* اسم الموديل الرسمي من الكاتالوج (أطول تطابق) */
  function canonicalName(raw) {
    const n = normName(raw);
    if (!n || n.length < 4) return '';
    const all = [];
    if (catalog) catalog.models.forEach(m => all.push(m.name));
    ALL_NAMES.forEach(x => all.push(x.name));
    let best = '';
    for (let i = 0; i < all.length; i++) {
      const cn = normName(all[i]);
      if (!cn) continue;
      if (n === cn) return all[i];
      if (n.indexOf(cn) >= 0 && cn.length > best.length) best = all[i];
    }
    return best;
  }

  function specFor(name) {
    const t = String(name || '').trim();
    if (!t) return null;
    if (SPECS[t]) return SPECS[t];
    const low = t.toLowerCase();
    const k = Object.keys(SPECS).find(x => x.toLowerCase() === low);
    if (k) return SPECS[k];
    const brand = brandOfName(t);
    if (brand && low.indexOf(brand.toLowerCase()) === 0) {
      const rest = t.slice(brand.length).trim();
      const k2 = Object.keys(SPECS).find(x => x.toLowerCase() === rest.toLowerCase());
      if (k2) return SPECS[k2];
    }
    const k3 = Object.keys(SPECS).find(x => low.endsWith(x.toLowerCase()));
    return k3 ? SPECS[k3] : null;
  }

  /* فئات المساحة/الرام من نسخ الموديل كلها (الكتالوج) */
  /* كل نسخ الموديل من الكتالوج: مساحات ورامات مجمّعة من كل النسخ */
  function srVariants(name) {
    const key = normName(name);
    if (!key) return null;
    const ms = (typeof catalog !== 'undefined' && catalog && Array.isArray(catalog.models)) ? catalog.models : [];
    /* نفس مطابقة الكتالوج: بالاسم أو بالماركة + الاسم أو بالاسم من غير الماركة */
    const hit = catalogFind(name);
    const hits = hit ? [hit] : ms.filter((m) => normName(m.name) === key);
    if (!hits.length) return null;
    const st = [], rm = [];
    const push = (arr, out) => arr.forEach((x) => { const v = String(sizeNum(x)); if (v && out.indexOf(v) < 0) out.push(v); });
    hits.forEach((m) => {
      /* storages/rams هي القايمة الكاملة، storage/ram ممكن تكون قيمة واحدة */
      push((m.storages && m.storages.length) ? m.storages : (m.storage || []), st);
      push((m.rams && m.rams.length) ? m.rams : (m.ram || []), rm);
    });
    if (!st.length && !rm.length) return null;
    return { storage: st, ram: rm };
  }

  function srCheck(d) {
    const name = (d.name || '').trim() || (d.code ? (modelFromCode(d.code) || '') : '');
    const sp = srVariants(name) || specFor(name);
    if (!sp) return null;
    const st = String(d.storage || '').trim();
    const rm = String(d.ram || '').trim();
    /* الفئات بتتكتب بأشكال مختلفة (256 / 256GB / 1TB) — بنقارن بالأرقام مش بالنص */
    const norm = (v) => String(sizeNum(v));
    const stL = (sp.storage || []).map(norm);
    const rmL = (sp.ram || []).map(norm);
    const stN = st ? norm(st) : '';
    const rmN = rm ? norm(rm) : '';
    const stOk = !st || !stL.length || stL.indexOf(stN) >= 0;
    const rmOk = !rm || !rmL.length || rmL.indexOf(rmN) >= 0;
    if (stOk && rmOk) return { ok: true };
    const near = (v, list) => {
      if (!list.length) return '';
      const n = Number(norm(v)) || 0;
      return list.slice().sort((a, b) => Math.abs(Number(a) - n) - Math.abs(Number(b) - n))[0];
    };
    return { ok: false, fixSt: stOk ? st : near(st, stL), fixRm: rmOk ? rm : near(rm, rmL), stL: stL, rmL: rmL };
  }

  function brandOfName(name) {
    const t = String(name || '').toLowerCase();
    if (!t) return '';
    const keys = Object.keys(NAME_CATALOG);
    for (let i = 0; i < keys.length; i++) {
      if (t.indexOf(keys[i].toLowerCase()) >= 0) return keys[i];
    }
    if (/iphone|ipad|apple/.test(t)) return 'Apple';
    if (/galaxy|samsung/.test(t)) return 'Samsung';
    if (/redmi|poco|xiaomi/.test(t)) return 'Xiaomi';
    return '';
  }

  function sizeOptions() {
    /* الفئات من كتالوج الموديل الحقيقي بس — مفيش أي قايمة عامة مخترعة.
       لو الموديل مش معروف: مفيش شرائح خالص، بنعرض اللي اتقرأ + إدخال يدوي. */
    const cat = catalogSpec(state.draft.name);
    const own = specFor(state.draft.name);
    const spec = (cat && cat.storage && cat.storage.length > 1) ? cat : (own || cat);
    let st = spec && spec.storage && spec.storage.length ? spec.storage.slice() : [];
    let rm = spec ? (spec.ram || []).slice() : [];
    if (state.draft.storage && st.indexOf(state.draft.storage) < 0) st.push(state.draft.storage);
    if (state.draft.ram && rm.indexOf(state.draft.ram) < 0) rm.push(state.draft.ram);
    return { st: st, rm: rm, spec: spec, known: !!spec };
  }

  /* ---------- كاتالوج الموبايلات (من الريبو) ---------- */
  const CATALOG_URL = 'catalog/phones.json';
  const CATALOG_VER_URL = 'catalog/version.json';
  const CATALOG_KEY = 'dl.catalog';
  const CATALOG_VER_KEY = 'dl.catalogVer';
  let catalog = null;

  const CATALOG_IDX_KEY = 'catalog:index';

  function buildCatalogIndex(d, ver) {
    const models = (d.models || []).map((m) => ({
      b: m.brand || '', n: m.name || '', c: m.code || '', s: m.storage || '', r: m.ram || '',
      col: m.colors || m.colours || [], colAr: m.colorsAr || m.coloursAr || [],
      sts: m.storages || [], rms: m.rams || [], mc: m.model_codes || []
    }));
    return { v: Number(ver && ver.version) || 0, built: Date.now(), models: models };
  }

  function expandCatalogIndex(idx) {
    if (!idx || !Array.isArray(idx.models) || !idx.models.length) return null;
    return {
      models: idx.models.map((m) => ({
        brand: m.b, name: m.n, code: m.c, storage: m.s, ram: m.r,
        colors: m.col || [], colorsAr: m.colAr || [], storages: m.sts || [], rams: m.rms || [], model_codes: m.mc || []
      }))
    };
  }

  async function catalogIndexGet() {
    try {
      const rows = await DB.profiles();
      const hit = (rows || []).find(r => r.key === CATALOG_IDX_KEY);
      return hit && hit.value ? hit.value : null;
    } catch (e) { return null; }
  }

  async function catalogIndexPut(idx) {
    try { await DB.putProfile({ key: CATALOG_IDX_KEY, value: idx }); return true; } catch (e) { return false; }
  }

  async function loadCatalog() {
    const idx = await catalogIndexGet();
    const fromIdx = expandCatalogIndex(idx);
    if (fromIdx) { catalog = fromIdx; try { buildCodeIndex(); } catch (e) {} return; }
    const ls = catalogFromStorage();
    if (ls) { catalog = ls; }
    try { buildCodeIndex(); } catch (e) {}
  }

  function catalogFromStorage() {
    try {
      const raw = localStorage.getItem(CATALOG_KEY);
      if (!raw) return null;
      const d = JSON.parse(raw);
      if (!d || !Array.isArray(d.models) || !d.models.length) return null;
      return d;
    } catch (e) { return null; }
  }

  function catalogVersion() {
    try { return JSON.parse(localStorage.getItem(CATALOG_VER_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  async function catalogHaveVersion() {
    const v = catalogVersion();
    if (Number(v.version || 0)) return v;
    const idx = await catalogIndexGet();
    return idx && Number(idx.v) ? { version: Number(idx.v) } : v;
  }

  /* v10.177: تحديث الكتالوج بالفروق من السيرفر (GET /catalog/models?since=) */
  async function syncCatalogDelta() {
    try {
      const since = Number(localStorage.getItem('dl.catWV') || 0) || 0;
      const r = await fetchT(SYNC_BASE + '/catalog/models?since=' + since, { cache: 'no-store' }, 6000);
      if (!r.ok) return false;
      const d = await r.json();
      if (!d || !d.ok) return false;
      const ver = Number(d.catalogVersion || 0);
      const rows = Array.isArray(d.models) ? d.models : [];
      const del = Array.isArray(d.deleted) ? d.deleted : [];
      if (!rows.length && !del.length) { localStorage.setItem('dl.catWV', String(ver)); return false; }
      const idx = await catalogIndexGet();
      const base = idx && Array.isArray(idx.models) ? idx : null;
      if (!base) return false;   /* مفيش كتالوج مخزّن ندمج عليه */
      const key = (m) => String((m.n || '') + '|' + (m.c || '')).toLowerCase();
      const map = {};
      base.models.forEach((m) => { map[key(m)] = m; });
      rows.forEach((m) => {
        const one = buildCatalogIndex({ models: [m] }, null).models[0];
        if (!one || !one.n) return;
        map[key(one)] = one;
      });
      del.forEach((code) => {
        Object.keys(map).forEach((k) => { if (map[k].c === code || (map[k].mc || []).indexOf(code) >= 0) delete map[k]; });
      });
      base.models = Object.keys(map).map((k) => map[k]);
      base.v = ver;
      const stored = await catalogIndexPut(base);
      if (!stored) return false;
      localStorage.setItem('dl.catWV', String(ver));
      catalog = expandCatalogIndex(base);
      try { buildCodeIndex(); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  async function syncCatalog() {
    try { await syncCatalogDelta(); } catch (e) {}
    try {
      const vr = await fetchT(CATALOG_VER_URL + '?t=' + Date.now(), { cache: 'no-store' }, 5000);
      if (!vr.ok) return;
      const v = await vr.json();
      const have = await catalogHaveVersion();
      if (Number(v.version || 0) <= Number(have.version || 0)) return;
      const cr = await fetchT(CATALOG_URL + '?t=' + Date.now(), { cache: 'no-store' }, 7000);
      if (!cr.ok) return;
      const d = await cr.json();
      if (!d || !Array.isArray(d.models) || !d.models.length) return;
      const idx = buildCatalogIndex(d, v);
      const stored = await catalogIndexPut(idx);
      if (!stored) localStorage.setItem(CATALOG_KEY, JSON.stringify(d));
      else localStorage.removeItem(CATALOG_KEY);
      localStorage.setItem(CATALOG_VER_KEY, JSON.stringify(v));
      catalog = expandCatalogIndex(idx) || d;
      /* الكتالوج اتغيّر: فهرس الأكواد لازم يتبني تاني عشان كل الأكواد الإقليمية تتطابق */
      try { buildCodeIndex(); } catch (e) {}
      if (state.tab === 'team') renderTeamScreen();
      renderFieldChips();
      /* v10.303: الكتالوج وصل بعد القراءة → نعيد تطبيق الحقول (كود الموديل من الكتالوج) */
      try { refreshFields(); } catch (e) {}
    } catch (e) { /* offline or bad file: keep the stored copy */ }
  }

  function catalogBrands() {
    if (!catalog) return [];
    const out = {};
    catalog.models.forEach(m => {
      const key = m.brand || '';
      if (!key) return;
      out[key] = (out[key] || 0) + 1;
    });
    return Object.keys(out).map(b => ({ brand: b, n: out[b] })).sort((a, b) => b.n - a.n);
  }

  function catalogModels(brand) {
    if (!catalog) return [];
    return catalog.models
      .filter(m => !brand || m.brand === brand)
      .map(m => ({ brand: m.brand, name: m.name, network: m.network || '', storage: m.storage || [], ram: m.ram || [] }));
  }

  function sizeNum(v) {
    const t = String(v == null ? '' : v).toUpperCase().replace(/\s+/g, '');
    const m = /^(\d+(?:\.\d+)?)(GB|TB|G|T)?$/.exec(t);
    if (!m) return String(v == null ? '' : v).trim();
    let n = Number(m[1]);
    if (m[2] === 'TB' || m[2] === 'T') n = n * 1024;
    return String(Math.round(n));
  }

  /* البحث في الكتالوج بثلاث طرق: الاسم زي ما هو، الاسم مع الماركة، والاسم من غير الماركة.
     الكتالوج بيكتب اسم الماركة في خانة لوحدها، فبعض الموديلات اسمها من غير الماركة. */
  function catalogFind(name) {
    if (!catalog) return null;
    const n = normName(name);
    if (!n) return null;
    const ms = catalog.models;
    let hit = ms.find(m => normName(m.name) === n);
    if (hit) return hit;
    hit = ms.find(m => normName((m.brand || '') + ' ' + (m.name || '')) === n);
    if (hit) return hit;
    const b = brandOfName(name);
    if (b) {
      const rest = normName(String(name).slice(String(name).toLowerCase().indexOf(b.toLowerCase()) + b.length));
      if (rest) { hit = ms.find(m => normName(m.name) === rest); if (hit) return hit; }
    }
    return null;
  }

  function catalogSpec(name) {
    if (!catalog) return null;
    const hit = catalogFind(name);
    if (!hit) return null;
    const st = (hit.storages && hit.storages.length ? hit.storages : (hit.storage || [])).map(sizeNum);
    const rm = (hit.rams && hit.rams.length ? hit.rams : (hit.ram || [])).map(sizeNum);
    const col = (hit.colors || hit.colours || []).slice();
    const colAr = (hit.colorsAr || hit.coloursAr || []).slice();
    return { storage: st, ram: rm, network: hit.network || '', colours: col, coloursAr: colAr };
  }

  /* ---------- شيت اختيار الاسم ---------- */
  let nsBrand = '';
  let nsQuery = '';
  let nsBrandOpen = false;

  function nsBrands() {
    if (catalog) return catalogBrands();
    const counts = {};
    ALL_NAMES.forEach(x => { counts[x.brand] = (counts[x.brand] || 0) + 1; });
    return Object.keys(NAME_CATALOG).map(b => ({ brand: b, n: counts[b] || 0 }));
  }

  function nsList() {
    if (catalog) {
      let list = catalogModels(nsBrand);
      const q = nsQuery.trim().toLowerCase();
      if (q) list = list.filter(x => (x.name + ' ' + x.brand).toLowerCase().indexOf(q) >= 0);
      return list;
    }
    const used = [];
    (state.devices || []).forEach(x => { if (x.name && used.indexOf(x.name) < 0) used.push(x.name); });
    let list = used.map(n => ({ brand: brandOfName(n) || '', name: n })).concat(ALL_NAMES);
    const seen = {};
    list = list.filter(x => { if (seen[x.name]) return false; seen[x.name] = 1; return true; });
    const q = nsQuery.trim().toLowerCase();
    if (nsBrand) list = list.filter(x => x.brand === nsBrand);
    if (q) list = list.filter(x => (x.name + ' ' + x.brand).toLowerCase().indexOf(q) >= 0);
    return list;
  }

  function renderBrandList() {
    const box = $('#nsBrandList');
    if (!box) return;
    const rows = [{ brand: '', n: catalog ? catalog.models.length : ALL_NAMES.length }].concat(nsBrands());
    box.innerHTML = rows.map(r => {
      const label = r.brand ? r.brand : T('nsAllBrands');
      const on = (r.brand || '') === (nsBrand || '') ? ' class="on"' : '';
      return '<button type="button"' + on + ' data-brand="' + esc(r.brand) + '">' +
        '<span>' + esc(label) + '</span><span class="cnt">' + num(r.n) + '</span></button>';
    }).join('');
    box.querySelectorAll('button[data-brand]').forEach(btn => {
      btn.addEventListener('click', () => {
        nsBrand = btn.dataset.brand || '';
        nsBrandOpen = false;
        renderNameSheet();
      });
    });
  }

  function renderNameSheet() {
    const box = $('#nsList');
    if (!box) return;
    const field = $('#nsBrandField');
    const brandTxt = $('#nsBrandTxt');
    const brandList = $('#nsBrandList');
    const search = $('#nsSearch');
    const lab = $('#nsBrandLabel');
    if (lab) lab.textContent = T('nsBrand');
    if (brandTxt) brandTxt.textContent = nsBrand || T('nsAllBrands');
    if (field) field.setAttribute('aria-expanded', nsBrandOpen ? 'true' : 'false');
    if (brandList) {
      brandList.hidden = !nsBrandOpen;
      if (nsBrandOpen) renderBrandList();
    }
    if (search) search.hidden = nsBrandOpen;
    box.hidden = nsBrandOpen;
    if (nsBrandOpen) return;

    const list = nsList().slice(0, 80);
    const cur = String(state.draft.name || '').trim().toLowerCase();
    box.innerHTML = list.length
      ? list.map(x => '<button type="button" class="' + (x.name.toLowerCase() === cur ? 'on' : '') + '" data-name="' + esc(x.name) + '">' + esc(x.name) + '</button>').join('')
      : '<div class="empty">' + esc(T('nsNoMatch')) + '</div>';
    box.querySelectorAll('button[data-name]').forEach(b => {
      b.addEventListener('click', () => {
        state.manualName = false;
        setDraftField('name', b.dataset.name);
        if (!state.draft.code) {
          const pc = primaryCodeFor(b.dataset.name);
          if (pc) setDraftField('code', pc);
        }
        fixAppleSerial();
        refreshFields();
        try { syncPickOnly(); } catch (e) {}
        closeNameSheet();
      });
    });
  }

  function toggleBrandList(force) {
    nsBrandOpen = typeof force === 'boolean' ? force : !nsBrandOpen;
    renderNameSheet();
    const bl = $('#nsBrandList');
    if (bl && nsBrandOpen) bl.scrollTop = 0;
  }

  function lockBody(on) {
    if (on) {
      state.scrollY = window.scrollY || 0;
      document.body.classList.add('modal-open');
      document.body.style.top = '-' + state.scrollY + 'px';
    } else {
      document.body.classList.remove('modal-open');
      document.body.style.top = '';
      const y = state.scrollY || 0;
      state.scrollY = 0;
      window.scrollTo(0, y);
    }
  }

  function openNameSheet() {
    const b = brandOfName(state.draft.name);
    nsBrand = b || '';
    nsQuery = '';
    /* بنفتح على قايمة الموديلات على طول (بحث بالاسم أو الماركة) — البراند بيبقى حقل يتفتح لو حبيت */
    nsBrandOpen = false;
    const sEl = $('#nsSearch');
    if (sEl) sEl.value = '';
    renderNameSheet();
    $('#nameSheet').hidden = false;
    lockBody(true);
    fitSheets();
  }

  function closeNameSheet() { $('#nameSheet').hidden = true; lockBody(false); }

  /* ---------- تقاطع إشارات الاسم: TAC + باركود + كود موديل + OCR ---------- */
  function mapGet(key) {
    try { return JSON.parse(localStorage.getItem(key) || '{}') || {}; } catch (e) { return {}; }
  }
  function mapPut(key, k, v) {
    const m = mapGet(key);
    m[k] = v;
    localStorage.setItem(key, JSON.stringify(m));
  }
  function normName(x) {
    return String(x || '').toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]/g, '');
  }
  function nameForCode(code) {
    const c = String(code || '').trim();
    if (!c) return '';
    const seed = seedFor(c);
    if (seed && seed.name) return seed.name;
    const hit = learnedFor(c, '');
    return hit && hit.name ? hit.name : '';
  }
  function nameSignals() {
    const d = state.draft;
    const sig = [];
    const tac = String(d.imei1 || '').slice(0, 8);
    const tacMap = mapGet('dl.tacmap');
    if (tac.length === 8 && tacMap[tac]) sig.push({ src: 'tac', name: tacMap[tac] });
    if (d.code) { const n = nameForCode(d.code); if (n) sig.push({ src: 'code', name: n }); }
    if (d.barcode) {
      const learnedB = learnedFor('', d.barcode);
      const b = (learnedB && learnedB.name) || mapGet('dl.bcmap')[d.barcode];
      if (b) sig.push({ src: 'barcode', name: b });
    }
    if (d.name) sig.push({ src: 'name', name: d.name });
    return sig;
  }
  function nameConfidence() {
    const sig = nameSignals();
    if (!sig.length) return { level: 'none', signals: sig };
    const counts = {};
    sig.forEach(s => { const k = normName(s.name); counts[k] = (counts[k] || 0) + 1; });
    const ranked = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
    const top = ranked[0];
    if (sig.length >= 2 && counts[top] >= 2) return { level: 'confident', name: sig.find(s => normName(s.name) === top).name, signals: sig };
    if (sig.length === 1) return { level: 'single', name: sig[0].name, signals: sig };
    return { level: 'conflict', signals: sig };
  }
  function learnSignals(rec) {
    const name = rec.name || nameForCode(rec.code) || '';
    if (!name) return;
    const tac = String(rec.imei1 || '').slice(0, 8);
    if (tac.length === 8) mapPut('dl.tacmap', tac, name);
    if (rec.barcode) mapPut('dl.bcmap', rec.barcode, name);
  }

  /* الحقول اللي بقت اختيارات مش كتابة: الموديل + المساحة/الرام + اللون.
     الكتابة بالإيد مسموحة بس لما الموديل مش في الكتالوج (استثناء واضح). */
  function syncPickOnly() {
    const d = state.draft;
    const known = !!(d.name && (catalogFind(d.name) || specFor(d.name) || (coloursFor(d.name) || []).length));
    const manual = state.manualName === true;
    const lock = known && !manual;
    const nameEl = $('#fName');
    if (nameEl) { nameEl.readOnly = lock; nameEl.classList.toggle('pickslot', lock); }
    ['#fStorage', '#fRam', '#fColour'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.readOnly = lock;
      el.classList.toggle('pickslot', lock);
    });
    const hint = $('#pickHint');
    if (hint) {
      hint.hidden = !known;
      if (known) hint.textContent = T('pickHint');
    }
  }

  function renderFieldChips() {
    const el = $('#fieldChips');
    if (!el) return;
    const d = state.draft;
    const lab = (id, fallback) => { const e = $(id); return e ? e.textContent.replace(/\s*\(.*$/, '').trim() : fallback; };
    const rows = [
      { k: 'name', label: lab('#lName', T('lName')) },
      { k: 'imei1', label: 'IMEI 1' },
      { k: 'imei2', label: 'IMEI 2' },
      { k: 'serial', label: lab('#lSerial', T('lSerial')) },
      { k: 'storage', label: T('lSR') },
      { k: 'colour', label: lab('#lColour', T('lColour')) },
      { k: 'code', label: T('lCode') }        /* v10.150: الكود ليه مؤشر ثقة زي الباقي */
    ];
    el.innerHTML = rows.map(r => {
      const conf = r.k === 'name' ? nameConfidence() : null;
      let unsure = (state.unsure && state.unsure[r.k]) || (conf && conf.level === 'conflict');
      let val = r.k === 'storage' ? (d.storage || d.ram) : d[r.k];
      /* نفس قواعد الكارت بالظبط: IMEI لازم Luhn، والسيريل الملتبس «مش متأكد»، وفئة غلط تبقى برتقالي */
      /* v10.295: رقم مش سليم مايتخبّاش — بيتعرض بعلامة «مش متأكد» عشان المستخدم يراجعه */
      if (r.k === 'imei1' || r.k === 'imei2') {
        if (val && !luhn(val)) {
          const info = imeiRepairInfo(val);
          if (info.v) { val = info.v; markUnsure(r.k, info.how === 'checkdigit' ? 'imei_checkdigit' : 'imei_dropped'); unsure = true; }
          else { markUnsure(r.k, 'imei_checksum'); unsure = true; }
        }
      }
      if (r.k === 'serial' && val && serialAmbiguous(val)) unsure = true;
      if (r.k === 'storage' && val) { const chk = srCheck(d); if (chk && !chk.ok) unsure = true; }
      if (r.k === 'code' && val) { unsure = !codeKnown(val); }   /* كود مش في الكتالوج = مش متأكد */
      const soft = conf && conf.level === 'single';
      const cls = !val ? 'empty' : (unsure ? 'unsure' : (soft ? 'soft' : 'ok'));
      /* v10.416: الشريط يوري «اسم الحقل · القيمة» — الأرقام الطويلة بآخر ٤ خانات */
      const shortVal = (k, v) => {
        const s = String(v == null ? '' : v).trim();
        if (!s) return '';
        if (k === 'imei1' || k === 'imei2') { const dg = s.replace(/\D/g, ''); return dg.length >= 4 ? '…' + dg.slice(-4) : s; }
        if (k === 'serial') return s.length > 4 ? '…' + s.slice(-4) : s;
        if (k === 'storage') return s.replace(/\s*\|\s*/g, '/');
        return s;   /* v10.523: ممنوع قص اسم الموديل — الشيبس بيلف سطر تاني */
      };
      const sv = shortVal(r.k, val);
      const txt = r.label + ' · ' + (sv || '—') + (unsure ? ' · ' + T('unsure') : '');
      return '<button type="button" class="fchip ' + cls + '" data-goto="' + r.k + '">' + esc(txt) + '</button>';
    }).join('');
  }

  /* البحث عن الباركود على السيرفر (خريطة الفئات) مع كاش محلي */
  const BC_CACHE_KEY = 'dl.bcServer';
  function bcCacheGet(code) {
    try { const m = JSON.parse(localStorage.getItem(BC_CACHE_KEY) || '{}'); return m[code] || null; } catch (e) { return null; }
  }
  function bcCachePut(code, variant) {
    try {
      const m = JSON.parse(localStorage.getItem(BC_CACHE_KEY) || '{}');
      m[code] = variant;
      const keys = Object.keys(m);
      if (keys.length > 400) keys.slice(0, keys.length - 400).forEach((k) => delete m[k]);
      localStorage.setItem(BC_CACHE_KEY, JSON.stringify(m));
    } catch (e) {}
  }

  async function bcLookupServer(code) {
    const k = bcKey(String(code || '').replace(/\D/g, ''));
    if (!k) return null;
    const cached = bcCacheGet(k);
    if (cached) return cached;
    const cfg = syncCfg && syncCfg();
    if (!cfg || !cfg.code) return null;
    try {
      const r = await fetch(SYNC_BASE + '/catalog/barcode/' + encodeURIComponent(k), {
        headers: { 'x-team-code': cfg.code, 'x-device-id': cfg.deviceId }
      });
      if (!r.ok) return null;
      const d = await r.json();
      if (d && d.found && d.variant) { bcCachePut(k, d.variant); return d.variant; }
    } catch (e) {}
    return null;
  }

  /* ---------- وضع «تعلّم»: عينات بس، مفيش سجل ولا /push ---------- */
  /* ---------- v10.133: وضع التعلّم — وضع عام، عينات، سجل ---------- */
  const LEARN_ON_KEY = 'dl.learnOn';
  /* v10.422: ترحيل مفاتيح الإعدادات القديمة — أجهزة عاشت باج الريسِت عندها مفاتيح
     قديمة جنب الجديدة، وسويتش بيقرا القديم وسويتش بيكتب الجديد = سويتشات بتلخبط بعضها */
  const LEGACY_SETTINGS = [
    ['dl.learnMode', 'dl.learnOn'], ['dl.learn', 'dl.learnOn'],
    ['dl.repeat', 'dl.repeatLast'], ['dl.repeatChoice', 'dl.repeatLast'],
    ['dl.torch', 'dl.torchAssist'], ['dl.torchOn', 'dl.torchAssist']
  ];
  function migrateLegacySettings() {
    const found = [], mapped = {};
    LEGACY_SETTINGS.forEach((pair) => {
      let v = null;
      try { v = localStorage.getItem(pair[0]); } catch (e) { return; }
      if (v === null) return;
      found.push(pair[0]);
      try {
        const raw = String(v).trim().toLowerCase();
        const norm = (raw === '1' || raw === 'true' || raw === 'on' || raw === 'yes') ? '1'
          : (raw === '0' || raw === 'false' || raw === 'off' || raw === 'no') ? '0' : '';
        if (norm && localStorage.getItem(pair[1]) === null) {
          localStorage.setItem(pair[1], norm);
          mapped[pair[0]] = pair[1] + '=' + norm;
        } else {
          mapped[pair[0]] = 'dropped';
        }
        localStorage.removeItem(pair[0]);
      } catch (e) {}
    });
    if (found.length) {
      try { cover('settings_migrate', { found: found.join(','), mapped: JSON.stringify(mapped) }); } catch (e) {}
      try { dlog('settings_migrate', { n: found.length, keys: found.join(',') }); } catch (e) {}
    }
    return found;
  }
  const LS_PREFIX = 'ls:';
  let learnCount = 0;
  let learnPending = null;

  function learnStoredOn() { try { return localStorage.getItem(LEARN_ON_KEY) === '1'; } catch (e) { return false; } }

  async function learnAll() {
    try {
      const all = await DB.profiles();
      return all.filter(x => String(x.key || '').indexOf(LS_PREFIX) === 0).sort((a, b) => (b.at || 0) - (a.at || 0));
    } catch (e) { return []; }
  }
  async function learnPut(rec) { try { await DB.putProfile(rec); return true; } catch (e) { return false; } }
  async function learnDelRec(id) { try { await DB.delProfile(LS_PREFIX + id); return true; } catch (e) { return false; } }

  function learnPaint() {
    const on = state.learnMode === true;
    document.body.classList.toggle('learn-mode', on);
    /* v10.139: نفس الصفحة، الأوبشنز بتتبدّل: زرار الكاميرا + الكارت + التابات */
    try {
      const heroLbl = $('#btnOpenCam span');
      if (heroLbl) heroLbl.textContent = on ? T('learnCam') : T('scanHero');
      const nav = document.querySelector('.tabbar');
      if (nav) nav.hidden = on;
      const card = $('#scanFormHolder');
      if (card) card.classList.toggle('learn-card', on);
      const stamp = $('#learnStamp');
      if (stamp) stamp.hidden = !on;
      const note = $('#learnNoteTop');
      if (note) { note.hidden = !on; note.textContent = T('learnSampleNote'); }
      const clearLbl = $('#btnClear span');
      if (clearLbl) clearLbl.textContent = on ? T('learnBackEdit') : T('actCancel');
    } catch (e) {}
    const pill = $('#learnPill');
    if (pill) { pill.hidden = !on; pill.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    const pt = $('#learnPillTxt'); if (pt) pt.textContent = T('learnOn');
    const pc = $('#learnPillCnt'); if (pc) { pc.hidden = learnCount === 0; pc.textContent = num(learnCount); }
    const hb = $('#btnLearnOpen');
    if (hb) { hb.classList.toggle('on', on); hb.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    const cnt = $('#learnCnt'); if (cnt) { cnt.hidden = learnCount === 0; cnt.textContent = num(learnCount); }
    const hint = $('#learnHint'); if (hint) hint.hidden = !on;
    const hintTxt = $('#learnHintTxt'); if (hintTxt) hintTxt.textContent = T('learnHintTxt');
    const inlineBox = $('#learnInline'); if (inlineBox) inlineBox.hidden = !on;
    /* v10.144: شاشة الكاميرا وشاشة القص بيتحوّلوا لوضع التعلّم */
    try {
      const camChips = $('#camChips'); if (camChips) camChips.hidden = !!on;
      const cropChips = $('#cropChips'); if (cropChips) cropChips.hidden = !!on;
      const cropScan = $('#cropScan'); if (cropScan) cropScan.textContent = on ? T('learnCropBtn') : T('cropScanBtn');
      const camHead = $('#camHeadTxt'); if (camHead) camHead.textContent = on ? T('learnTitle') : T('camHead');
    } catch (e) {}
    const sIT = $('#learnSumInlineT'); if (sIT) sIT.textContent = T('learnSumT');
    const lIT = $('#learnLogInlineT'); if (lIT) lIT.textContent = T('learnLogT');
    const sw = $('#learnToggle'); if (sw) sw.checked = on;
    const swt = $('#learnSwitchTxt'); if (swt) swt.textContent = on ? T('learnSwitchOn') : T('learnSwitchOff');
    const sBtn = $('#btnSave');
    if (sBtn) { const sp = sBtn.querySelector('span'); if (sp) sp.textContent = on ? T('learnSave') : (state.editId ? T('saveEdit') : T('actSave')); }
  }

  async function learnRefreshCount() { const list = await learnAll(); learnCount = list.length; learnPaint(); return list; }

  function learnSetOn(on, quiet) {
    state.learnMode = !!on;
    try { localStorage.setItem(LEARN_ON_KEY, on ? '1' : '0'); } catch (e) {}
    learnPaint();
    try { learnRender(); } catch (e) {}
    /* نصوص الوضع بتتكتب كذا مرة من مسارات مختلفة (refreshFields/applyStatic) — نأكدها بعدهم */
    try { setTimeout(learnPaint, 0); setTimeout(learnPaint, 400); } catch (e) {}
    if (!quiet) { haptic('tap'); toast(on ? T('learnOnToast') : T('learnOffToast')); }
  }
  function toggleLearn() { learnSetOn(state.learnMode !== true); }

  /* القيم زي ما اتقرت — قبل أي تصحيح من المستخدم */
  function learnReadSnapshot() {
    const r = state.readFields || {};
    const o = {
      name: r.name || '', code: r.code || '', storage: r.storage || '', ram: r.ram || '',
      colour: r.colour || '', barcode: r.barcode || '', serial: r.serial || '',
      imei1: r.imei1 || '', imei2: r.imei2 || ''
    };
    o.any = !!(o.name || o.code || o.colour || o.storage || o.ram || o.serial || o.imei1 || o.imei2);
    return o;
  }
  function learnFinalSnapshot() {
    const d = state.draft || {};
    return {
      name: d.name || '', code: d.code || '', storage: d.storage || '', ram: d.ram || '',
      colour: d.colour || '', barcode: d.barcode || '', serial: d.serial || '',
      imei1: d.imei1 || '', imei2: d.imei2 || ''
    };
  }
  const LEARN_FIELDS = ['name', 'code', 'storage', 'ram', 'colour', 'barcode', 'serial', 'imei1', 'imei2'];
  const LEARN_LBL = {
    ar: { name: 'الموديل', code: 'كود الموديل', storage: 'المساحة', ram: 'الرام', colour: 'اللون', barcode: 'الباركود', serial: 'السيريل', imei1: 'IMEI 1', imei2: 'IMEI 2' },
    en: { name: 'Model', code: 'Model code', storage: 'Storage', ram: 'RAM', colour: 'Colour', barcode: 'Barcode', serial: 'Serial', imei1: 'IMEI 1', imei2: 'IMEI 2' }
  };
  function lf(k) { const l = (document.documentElement.lang === 'en') ? 'en' : 'ar'; return (LEARN_LBL[l] || LEARN_LBL.ar)[k] || k; }

  function learnDiff(read, fin) {
    const out = [];
    for (const k of LEARN_FIELDS) {
      const a = String(read[k] || '').trim(), b = String(fin[k] || '').trim();
      if (b && a !== b) out.push({ k: k, from: a, to: b });
    }
    return out;
  }
  /* v10.142: هوية الجهاز اللي عمل العينة — عشان العينات ما تختلطش بين موبايلين */
  function learnDeviceInfo() {
    let name = '';
    try { name = (localStorage.getItem('dl.savedBy') || '').trim(); } catch (e) {}
    if (!name) { try { name = (navigator.userAgent || '').indexOf('Android') >= 0 ? 'أندرويد' : 'متصفح'; } catch (e) { name = 'متصفح'; } }
    return { id: deviceId(), name: name };
  }
  function learnDeviceKey(s) { return (s && s.device && s.device.id) || 'unknown'; }
  function learnDeviceName(s) {
    const d = (s && s.device) || {};
    if (d.name) return d.name;
    return String(learnDeviceKey(s)) === deviceId() ? learnDeviceInfo().name : 'جهاز تاني';
  }
  function learnMyId() { try { return deviceId(); } catch (e) { return ''; } }

  function learnFrameNow() {
    const f = tkState || tkLoad();
    return { x: +f.x.toFixed(4), y: +f.y.toFixed(4), w: +f.w.toFixed(4), h: +f.h.toFixed(4), auto: !!f.auto };
  }
  function learnThumb() {
    try {
      const img = $('#shotPreview');
      if (!img || !img.src || img.hidden) return '';
      const nw = img.naturalWidth || 1, nh = img.naturalHeight || 1;
      const w = 220, h = Math.max(80, Math.min(300, Math.round(w * nh / Math.max(1, nw))));
      const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      cv.getContext('2d').drawImage(img, 0, 0, w, h);
      return cv.toDataURL('image/jpeg', 0.6);
    } catch (e) { return ''; }
  }
  function learnFrameText(fr) {
    if (!fr) return '';
    const pct = (v) => num(Math.round(v * 100)) + ((document.documentElement.lang === 'en') ? '%' : '٪');
    return pct(fr.w) + ' × ' + pct(fr.h);
  }

  /* ---------- v10.146: نظامان للتعلّم بالتوازي ----------
     تلقائي: نفس الجهاز + نفس الموديل، وقيمة اتكررت في عينتين أو أكثر بنفس الشكل → تتعلم لوحدها.
     يدوي: أي قيمة انت صحّحتها بنفسك → مرجع، وبتغلب التلقائي دايمًا.
     IMEI والسيريل مستثنيين: دول لكل جهاز لوحده، ومينفعش يتعلموا لموديل كامل. */
  const LEARN_REF_KEY = 'dl.learnRef';
  const LEARN_REF_FIELDS = ['name', 'code', 'storage', 'ram', 'colour', 'barcode'];

  const LEARN_SRV_KEY = 'dl.learnSrv';
  function learnSrvAll() { try { return JSON.parse(localStorage.getItem(LEARN_SRV_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function learnSrvWrite(o) { try { localStorage.setItem(LEARN_SRV_KEY, JSON.stringify(o)); } catch (e) {} }
  /* v10.191: مرجع التعلّم = اللي نزل من السيرفر + اللي محلي (المحلي بيكسب لأنه عينات المستخدم) */
  function learnRefAll() {
    let local = {}, srv = {};
    try { local = JSON.parse(localStorage.getItem(LEARN_REF_KEY) || '{}') || {}; } catch (e) { local = {}; }
    try { srv = JSON.parse(localStorage.getItem(LEARN_SRV_KEY) || '{}') || {}; } catch (e) { srv = {}; }
    const out = {};
    Object.keys(srv).forEach((k) => { out[k] = Object.assign({}, srv[k]); });
    Object.keys(local).forEach((k) => {
      const a = out[k] || {};
      const b = local[k] || {};
      const merged = Object.assign({}, a);
      Object.keys(b).forEach((f) => {
        if (b[f] === undefined || b[f] === '' || b[f] === null) return;
        if (a.manual && !b.manual) return;      /* اليدوي بيكسب */
        merged[f] = b[f];
      });
      out[k] = merged;
    });
    return out;
  }
  function learnRefWrite(o) { try { localStorage.setItem(LEARN_REF_KEY, JSON.stringify(o)); } catch (e) {} }

  /* تجميع العينات: لكل موديل على كل جهاز، ولكل حقل: مين اللي كسب ولية */
  function learnAggregate(list) {
    const map = new Map();
    const sorted = (list || []).slice().sort((a, b) => (a.at || 0) - (b.at || 0));
    for (const s of sorted) {
      const k = learnDeviceKey(s) + '|' + (String(s.code || s.model || '').trim() || '—');
      let e = map.get(k);
      if (!e) { e = { key: k, model: s.model || s.code || '—', code: s.code || '', barcode: s.barcode || '', dev: learnDeviceName(s), mine: learnDeviceKey(s) === learnMyId(), n: 0, at: 0, fields: {} }; map.set(k, e); }
      e.n++;
      if ((s.at || 0) > e.at) e.at = s.at || 0;
      if (!e.barcode && s.barcode) e.barcode = s.barcode;
      if (!e.code && s.code) e.code = s.code;
      const fin = s.final || {};
      const fixed = {};
      (s.diffs || []).forEach((d) => { fixed[d.k] = 1; });
      for (const f of LEARN_REF_FIELDS) {
        const v = String(fin[f] == null ? '' : fin[f]).trim();
        if (!v) continue;
        const cell = e.fields[f] || (e.fields[f] = { manual: {}, read: {} });
        const bucket = fixed[f] ? cell.manual : cell.read;
        bucket[v] = (bucket[v] || 0) + 1;
      }
    }
    map.forEach((e) => {
      for (const f of LEARN_REF_FIELDS) {
        const cell = e.fields[f];
        if (!cell) continue;
        const pick = (o) => {
          let best = '', n = 0;
          Object.keys(o).forEach((v) => { if (o[v] > n) { n = o[v]; best = v; } });
          return { v: best, n: n, uniq: Object.keys(o).length };
        };
        const man = pick(cell.manual);
        const rd = pick(cell.read);
        if (man.v) e.fields[f] = { v: man.v, src: 'manual', n: man.n + rd.n };
        else if (rd.v && rd.n >= 2 && rd.uniq === 1) e.fields[f] = { v: rd.v, src: 'auto', n: rd.n };
        else if (rd.v) e.fields[f] = { v: rd.v, src: rd.uniq > 1 ? 'conflict' : 'single', n: rd.n };
        else delete e.fields[f];
      }
    });
    return Array.from(map.values()).sort((a, b) => (b.at || 0) - (a.at || 0));
  }

  /* المرجع المحفوظ: نفس الموديل/الباركود على نفس الجهاز — اليدوي والتلقائي بس */
  function learnRefRebuild(list) {
    const out = {};
    for (const e of learnAggregate(list)) {
      const devId = String(e.key).split('|')[0];
      const fields = {};
      Object.keys(e.fields).forEach((f) => {
        const c = e.fields[f];
        if (c.src === 'manual' || c.src === 'auto') fields[f] = { v: c.v, src: c.src, n: c.n };
      });
      if (!Object.keys(fields).length) continue;
      const ck = codeKey(e.code || e.model), bk = codeKey(e.barcode);
      const keys = [];
      if (ck) keys.push('d:' + devId + ':c:' + ck);
      if (bk) keys.push('d:' + devId + ':b:' + bk);
      keys.forEach((k) => { out[k] = { model: e.model, fields: fields, at: e.at || Date.now() }; });
    }
    learnRefWrite(out);
    return out;
  }

  function learnRefMerge(a, b) {
    if (!a) return b; if (!b) return a;
    const fields = {};
    LEARN_REF_FIELDS.forEach((f) => {
      const x = a.fields && a.fields[f], y = b.fields && b.fields[f];
      if (!x) { if (y) fields[f] = y; return; }
      if (!y) { fields[f] = x; return; }
      if (x.src === 'manual' && y.src !== 'manual') fields[f] = x;
      else if (y.src === 'manual' && x.src !== 'manual') fields[f] = y;
      else fields[f] = (x.n || 0) >= (y.n || 0) ? x : y;
    });
    return { model: a.model || b.model, fields: fields, at: Math.max(a.at || 0, b.at || 0) };
  }

  /* المرجع اللي بيتطبق على القراءة: نفس الجهاز الأول، وبعدين أي جهاز تاني */
  function learnRefFor(code, barcode) {
    const ref = learnRefAll();
    const dev = learnMyId();
    const ck = codeKey(code), bk = codeKey(barcode);
    const want = [];
    if (ck) want.push('c:' + ck);
    if (bk) want.push('b:' + bk);
    if (!want.length) return null;
    let hit = null;
    for (const w of want) { if (ref['d:' + dev + ':' + w]) hit = learnRefMerge(hit, ref['d:' + dev + ':' + w]); }
    if (!hit) {
      for (const w of want) {
        Object.keys(ref).forEach((k) => { if (k.slice(-w.length - 1) === ':' + w) hit = learnRefMerge(hit, ref[k]); });
      }
    }
    return hit;
  }

  function learnSrcLbl(src) {
    if (src === 'manual') return T('learnSrcManual');
    if (src === 'auto') return T('learnSrcAuto');
    if (src === 'conflict') return T('learnSrcConflict');
    if (src === 'single') return T('learnSrcSingle');
    return T('learnSrcRead');
  }

  /* --- شاشة التعلّم --- */
  function learnOpenScreen() {
    try { Scanner.stop(); } catch (e) {}
    try { setCamCollapsed(true); } catch (e) {}      /* شاشة الكاميرا لو مفتوحة تتقفل */
    try { if (sheetIsOpen) closeReviewSheet(); } catch (e) {}
    setTab('learn');
    learnRender();
  }

  function learnSummary(list) {
    const map = new Map();
    /* مفتاح الملخص = الجهاز + الموديل، فكل جهاز ليه ملخصه */
    const dkey = (s) => learnDeviceKey(s) + '|' + (String(s.code || s.model || '').trim() || '—');
    for (const s of list) {
      const k = dkey(s);
      let e = map.get(k);
      if (!e) { e = { key: k, model: s.model || s.code || '—', code: s.code || '', dev: learnDeviceName(s), mine: learnDeviceKey(s) === learnMyId(), n: 0, frame: null, at: 0, fields: {} }; map.set(k, e); }
      e.n++;
      if (s.frame && (s.at || 0) >= e.at) { e.frame = s.frame; e.at = s.at || 0; }
    }
    /* القيم ومصدرها من التجميع: يدوي / متعلم تلقائيًا / قراءة واحدة */
    for (const a of learnAggregate(list)) {
      const e = map.get(a.key);
      if (e) e.fields = a.fields;
    }
    return Array.from(map.values()).sort((a, b) => b.n - a.n);
  }

  function learnEsc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  let learnFilter = 'mine';   /* عينات الموبايل ده بس — أو كل الأجهزة */

  let learnRendering = false;
  /* v10.147: رسمة واحدة في المرة — مفيش تسابق بين رسمتين على نفس العناصر */
  async function learnRender() {
    if (learnRendering) return;
    learnRendering = true;
    try { await learnRenderInner(); } catch (e) { try { console.error('learnRender', e && e.message, e && e.stack); } catch (e2) {} } finally { learnRendering = false; }
  }
  async function learnRenderInner() {
    try {
      const nEl = $('#learnNote'); if (nEl) nEl.textContent = T('learnNote');
      const tEl = $('#learnTitle'); if (tEl) tEl.textContent = T('learnTitle');
      const sT = $('#learnSumT'); if (sT) sT.textContent = T('learnSumT');
      const lT = $('#learnLogT'); if (lT) lT.textContent = T('learnLogT');
      const cL = $('#learnCamLbl'); if (cL) cL.textContent = T('learnCam');
      const pL = $('#learnPickLbl'); if (pL) pL.textContent = T('learnPick');
      const cf = $('#learnConfirmT'); if (cf) cf.textContent = T('learnConfirmT');
      const ok = $('#lcOkLbl'); if (ok) ok.textContent = T('learnOk');
      const bk = $('#lcBackLbl'); if (bk) bk.textContent = T('learnBackEdit');
      const swt = $('#learnSwitchTxt'); if (swt) swt.textContent = (state.learnMode === true) ? T('learnSwitchOn') : T('learnSwitchOff');
    } catch (e) {}
    const all = await learnAll();
    learnCount = all.length;
    learnPaint();
    const myId = learnMyId();
    const list = (learnFilter === 'all') ? all : all.filter((s) => learnDeviceKey(s) === myId);
    try {
      const bM = $('#learnDevMine'), bA = $('#learnDevAll');
      if (bM) bM.classList.toggle('on', learnFilter !== 'all');
      if (bA) bA.classList.toggle('on', learnFilter === 'all');
    } catch (e) {}
    const sumEls = [$('#learnSum'), $('#learnSumInline')].filter(Boolean);
    const logEls = [$('#learnLog'), $('#learnLogInline')].filter(Boolean);
    /* الملخص لكل موديل */
    {
      const sum = learnSummary(list);
      if (!sum.length) sumEls.forEach((el) => { el.innerHTML = '<div class="lempty">' + learnEsc(T('learnNoSamples')) + '</div>'; });
      else {
        const srcBadge = (c) => {
          const cls = c.src === 'manual' ? 'lsrc-manual' : (c.src === 'auto' ? 'lsrc-auto' : 'lsrc-single');
          return '<i class="lsrc ' + cls + '">' + learnEsc(learnSrcLbl(c.src)) + '</i>';
        };
        const sumHtml = sum.map((e) => {
          const parts = [];
          const val = (f) => (e.fields && e.fields[f] && e.fields[f].v) || '';
          const rowFor = (f) => {
            const c = e.fields && e.fields[f];
            if (!c || !c.v) return;
            let v = c.v;
            if (f === 'storage') v = c.v + (val('ram') ? '|' + val('ram') : '');
            parts.push('<div class="lsumrow"><span class="lk">' + learnEsc(lf(f)) + '</span><em>' + learnEsc(v) + '</em>' + srcBadge(c) + '</div>');
          };
          rowFor('name'); rowFor('code'); rowFor('storage'); rowFor('colour'); rowFor('barcode');
          if (!parts.length) parts.push('<div class="lsumrow"><span class="lk">' + learnEsc(T('learnSrcNone')) + '</span></div>');
          if (e.frame) parts.push('<div class="lsumrow"><span class="lk">' + learnEsc(T('learnSize')) + '</span><em>' + learnEsc(learnFrameText(e.frame)) + '</em></div>');
          const devTag = '<div class="lsumrow"><span class="lk">' + learnEsc(T('learnDevice')) + '</span><em>' + learnEsc(e.dev) + (e.mine ? ' (' + learnEsc(T('learnThisPhone')) + ')' : '') + '</em></div>';
          return '<div class="lsumcard"><div class="lsumtop"><b>' + learnEsc(e.model) + '</b><span>' + learnEsc(T('learnCountN', { n: num(e.n) })) + '</span></div>' + devTag + parts.join('') + '</div>';
        }).join('');
        sumEls.forEach((el) => { el.innerHTML = sumHtml; });
        const sc = $('#learnSumCnt'); if (sc) sc.textContent = num(sum.length);
      }
    }
    /* سجل العينات + الأحدث بيكسب */
    {
      if (!list.length) logEls.forEach((el) => { el.innerHTML = '<div class="lempty">' + learnEsc(T('learnNoSamples')) + '</div>'; });
      else {
        const latest = new Map();
        for (const s of list) { /* الأحدث الأول */
          const k = String(s.code || s.model || '').trim() || '—';
          if (!latest.has(k)) latest.set(k, {});
          const bucket = latest.get(k);
          for (const f of LEARN_FIELDS) {
            const v = String((s.final && s.final[f]) || '').trim();
            if (v && !bucket[f]) bucket[f] = v;
          }
        }
        const logHtml = list.map((s) => {
          const k = String(s.code || s.model || '').trim() || '—';
          const bucket = latest.get(k) || {};
          const diffs = (s.diffs || []).map((d) => {
            const now = bucket[d.k];
            const old = now && now !== d.to ? ' <i>' + learnEsc(now) + '</i>' : '';
            return learnEsc(lf(d.k)) + ': ' + (d.from ? learnEsc(d.from) + ' → ' : '') + learnEsc(d.to) + old;
          });
          const when = (() => { try { const dt = new Date(s.at || Date.now()); return uiNumStr(fmtDMY(dt.toISOString())) + ' · ' + uiClock(dt); } catch (e) { return ''; } })();
          const meta = [];
          if (when) meta.push(learnEsc(when));
          meta.push(learnEsc(T('learnDevice')) + ': ' + learnEsc(learnDeviceName(s)));
          if (s.frame) meta.push(learnEsc(T('learnSize')) + ': ' + learnEsc(learnFrameText(s.frame)));
          if (s.barcode) meta.push(learnEsc(lf('barcode')) + ': ' + learnEsc(s.barcode));
          const thumb = s.thumb ? '<img src="' + s.thumb + '" alt="">' : '<span class="lnoimg"><svg width="16" height="16"><use href="#i-image"/></svg></span>';
          const srcTag = diffs.length ? 'lsrc-manual' : 'lsrc-single';
          const srcLbl = diffs.length ? T('learnSrcManual') : T('learnSrcRead');
          return '<div class="litem" data-id="' + learnEsc(s.id) + '">' + thumb +
            '<div class="lbody"><div class="ltop"><b>' + learnEsc(s.model || s.code || '—') + '</b><i class="lsrc ' + srcTag + '">' + learnEsc(srcLbl) + '</i></div>' +
            ((s.read && s.read.any === false) ? '<div class="lmeta"><i>' + learnEsc(T('learnAllMine')) + '</i></div>'
              : (diffs.length ? '<div class="lmeta">' + diffs.join(' · ') + '</div>' : '<div class="lmeta">' + learnEsc(T('learnSame')) + '</div>')) +
            (meta.length ? '<div class="lmeta">' + meta.join(' · ') + '</div>' : '') +
            '</div><button class="ldel" data-del="' + learnEsc(s.id) + '" type="button" aria-label="delete"><svg width="14" height="14"><use href="#i-trash"/></svg></button></div>';
        }).join('');
        logEls.forEach((el) => { el.innerHTML = logHtml; });
        const lc = $('#learnLogCnt'); if (lc) lc.textContent = num(list.length);
      }
    }
  }

  /* --- شيت تأكيد العينة قبل الحفظ --- */
  function learnConfirmOpen() {
    const read = learnReadSnapshot();
    const fin = learnFinalSnapshot();
    const diffs = learnDiff(read, fin);
    const fr = learnFrameNow();
    const thumb = learnThumb();
    learnPending = { read: read, final: fin, diffs: diffs, frame: fr, thumb: thumb };
    const body = $('#lcBody');
    if (!body) return;
    const rows = [];
    rows.push('<div class="lcprev">' + (thumb ? '<img src="' + thumb + '" alt="">' : '') +
      '<div>' + learnEsc(T('learnSize')) + ': <b>' + learnEsc(learnFrameText(fr)) + '</b><br>' +
      (fr.auto ? learnEsc(T('tkAuto')) + ' · ' : '') + learnEsc(T('learnWinNote')) + '</div></div>');
    if (!read.any) rows.push('<div class="lcrow chg"><span class="lk">' + learnEsc(T('learnRead')) + '</span><span class="lv">' + learnEsc(T('learnNoRead')) + '</span></div>');
    /* v10.146: لو القراءة الحالية بتخالف اللي اتعلمناه للموديل ده، نقولها بصراحة */
    let ref = null;
    try { ref = learnRefFor(fin.code || read.code, fin.barcode || read.barcode); } catch (e) { ref = null; }
    for (const k of LEARN_FIELDS) {
      const a = String(read[k] || '').trim(), b = String(fin[k] || '').trim();
      if (!a && !b) continue;
      const rv = (ref && ref.fields && ref.fields[k]) ? ref.fields[k] : null;
      const refNote = (rv && rv.v && b && rv.v !== b && LEARN_REF_FIELDS.indexOf(k) >= 0)
        ? '<i class="lref">' + learnEsc(T('learnRefIs', { v: rv.v, s: learnSrcLbl(rv.src) })) + '</i>' : '';
      if (a && b && a !== b) {
        rows.push('<div class="lcrow chg"><span class="lk">' + learnEsc(lf(k)) + '</span><span><span class="lold">' + learnEsc(a) + '</span> <span class="lnew">' + learnEsc(b) + '</span>' + refNote + '</span></div>');
      } else {
        rows.push('<div class="lcrow"><span class="lk">' + learnEsc(lf(k)) + '</span><span class="lv">' + learnEsc(b || a) + '</span>' + refNote + '</div>');
      }
    }
    body.innerHTML = rows.join('');
    const m = $('#learnConfirm'); if (m) m.hidden = false;
  }
  function learnConfirmClose() { const m = $('#learnConfirm'); if (m) m.hidden = true; }

  /* v10.186: رفع عينات التعلّم للسيرفر — بيانات بس، بدون صور (POST /learning/batch) */
  async function learnUploadBatch(recs) {
    try {
      const list = Array.isArray(recs) ? recs : await learnAll();
      if (!list.length) return { ok: false, reason: 'empty' };
      const items = [];
      list.slice(0, 60).forEach((r) => {
        const spec = String(r.model || (r.final && r.final.name) || '').slice(0, 120);
        if (!spec) return;
        const f = r.final || {};
        const val = {};
        ['code', 'colour', 'storage', 'ram', 'serial', 'imei1', 'imei2'].forEach((k) => {
          if (f[k]) val[k] = String(f[k]).slice(0, 40);
        });
        if (!Object.keys(val).length) return;
        let value = JSON.stringify(val);
        if (value.length > 512) value = value.slice(0, 512);
        items.push({
          kind: 'device', spec: spec, value: value, manual: true,
          cond: String((r.cond || (r.device && r.device.cls) || 'manual')).slice(0, 40)
        });
      });
      if (!items.length) return { ok: false, reason: 'no_items' };
      const body = JSON.stringify({ items: items.slice(0, 200) });
      if (body.length > 64000) return { ok: false, reason: 'too_large' };
      /* v10.266: سقف زمني — رفع التعلّم ممنوع يعلّق الحفظ */
      const r = await fetchT(SYNC_BASE + '/learning/batch', {
        method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: body
      }, 8000);
      let d = null;
      try { d = await r.json(); } catch (e) {}
      dlog('learn_batch', { status: r.status, n: items.length, res: d && (d.accepted + '/' + d.skipped) });
      if (!r.ok) return { ok: false, status: r.status, res: d };
      return { ok: true, res: d, sent: items.length };
    } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  }

  /* v10.195: طابور رفع التعلّم — دفعة كل ٣٠ ثانية أو ٦٠ عنصر */
  const LEARN_Q_KEY = 'dl.learnQ';
  let learnFlushBusy = false;
  function learnQueueAll() {
    try { return JSON.parse(localStorage.getItem(LEARN_Q_KEY) || '[]') || []; } catch (e) { return []; }
  }
  function learnQueueWrite(q) { try { localStorage.setItem(LEARN_Q_KEY, JSON.stringify(q || [])); } catch (e) {} }
  function learnQueueAdd(rec) {
    try {
      const q = learnQueueAll();
      q.push({ model: rec.model || '', final: rec.final || {}, cond: rec.cond || '', at: Date.now() });
      while (q.length > 200) q.shift();
      learnQueueWrite(q);
      if (q.length >= 60) learnFlush().catch(() => {});
    } catch (e) {}
  }
  async function learnFlush() {
    if (learnFlushBusy) return { ok: false, reason: 'busy' };
    const q = learnQueueAll();
    if (!q.length) return { ok: false, reason: 'empty' };
    learnFlushBusy = true;
    try {
      const chunk = q.slice(0, 60);
      const r = await learnUploadBatch(chunk);
      if (r && r.ok) {
        const rest = learnQueueAll().slice(chunk.length);
        learnQueueWrite(rest);
        dlog('learn_flush', { sent: chunk.length, left: rest.length, res: r.res && r.res.learningVersion });
        return { ok: true, sent: chunk.length, left: rest.length, res: r.res };
      }
      return { ok: false, res: r };
    } finally { learnFlushBusy = false; }
  }
  function learnQueueStart() {
    try {
      setInterval(() => { learnFlush().catch(() => {}); }, 30000);
      window.addEventListener('online', () => { learnFlush().catch(() => {}); });
      setTimeout(() => { learnFlush().catch(() => {}); }, 8000);
    } catch (e) {}
  }

  /* v10.191: تنزيل التعلّم من السيرفر (GET /learning?since=) وتطبيقه محليًا */
  const LEARN_VER_KEY = 'dl.learnVer';
  async function learnPull(force) {
    try {
      if (!navigator.onLine) return { ok: false, reason: 'offline' };
      const since = Number(localStorage.getItem(LEARN_VER_KEY) || 0) || 0;
      const r = await fetch(SYNC_BASE + '/learning?since=' + since + '&limit=300', { headers: authHeaders(), cache: 'no-store' });
      if (!r.ok) return { ok: false, status: r.status };
      const d = await r.json();
      if (!d || !d.ok) return { ok: false };
      const ver = Number(d.learningVersion || 0);
      const items = Array.isArray(d.items) ? d.items : [];
      let applied = 0;
      items.forEach((it) => {
        try {
          const kind = String(it.kind || '');
          const spec = String(it.spec || '');
          if (!spec) return;
          let val = null;
          try { val = typeof it.value === 'string' ? JSON.parse(it.value) : it.value; } catch (e) { val = null; }
          if (kind === 'model' || kind === 'device') {
            const model = String((val && (val.name || val.model)) || spec);
            const rec = { model: model };
            if (val) {
              if (val.code) rec.code = String(val.code);
              if (val.storage) rec.storage = String(val.storage);
              if (val.ram) rec.ram = String(val.ram);
              /* اللون بيتعلم بس لو العينة يدوية (المستخدم أكّدها) */
              if (val.colour && it.manual === true) rec.colour = String(val.colour);
            }
            learnRefAddFromServer(rec, it.manual === true);
            applied++;
          } else if (kind === 'barcode') {
            if (val && val.model) { try { bcCachePut(spec, val); } catch (e) {} applied++; }
          }
        } catch (e) {}
      });
      if (ver) localStorage.setItem(LEARN_VER_KEY, String(ver));
      dlog('learn_pull', { since: since, ver: ver, n: items.length, applied: applied });
      return { ok: true, ver: ver, n: items.length, applied: applied, hasMore: !!d.hasMore };
    } catch (e) { return { ok: false, reason: String((e && e.message) || e) }; }
  }

  /* مرجع التعلّم من السيرفر: يدوي يكسب دايمًا */
  function learnRefAddFromServer(rec, manual) {
    try {
      const map = learnSrvAll();
      const k = normName(rec.model || '');
      if (!k) return;
      const cur = map[k] || {};
      const next = Object.assign({}, cur);
      ['code', 'storage', 'ram', 'colour'].forEach((f) => {
        if (!rec[f]) return;
        if (manual || !cur[f]) next[f] = rec[f];
      });
      next.manual = !!(manual || cur.manual);
      next.fromServer = true;
      map[k] = next;
      learnSrvWrite(map);
    } catch (e) {}
  }

  function learnPullStart() {
    try {
      if (state.learnPullTimer) return;
      const tick = () => { learnPull().catch(() => {}); };
      setTimeout(tick, 4000);
      state.learnPullTimer = setInterval(tick, 10 * 60 * 1000);
      window.addEventListener('online', tick);
    } catch (e) {}
  }

  async function learnSaveNow() {
    const p = learnPending || { read: learnReadSnapshot(), final: learnFinalSnapshot(), diffs: [], frame: learnFrameNow(), thumb: learnThumb() };
    const id = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const rec = Object.assign({
      key: LS_PREFIX + id, id: id, at: Date.now(), ver: APP_VERSION,
      model: p.final.name || p.final.code, read: p.read, final: p.final, diffs: p.diffs,
      frame: p.frame, thumb: p.thumb, device: learnDeviceInfo()
    }, p.final);
    await learnPut(rec);
    /* آخر تصحيح بيكسب: نعلّم الربط (النص الخام → الصح) محليًا وعلى السيرفر */
    try {
      const raw = state.ocrRaw || {};
      for (const d of p.diffs) {
        const r = raw[d.k] || p.read[d.k] || d.from;
        if (r && d.to) corrPush(d.k, r, d.to);
      }
      try { corrFlush(); } catch (e) {}
    } catch (e) {}
    /* خريطة الباركود على السيرفر */
    if (p.final.barcode && p.final.name) {
      try {
        const cfg = syncCfg && syncCfg();
        if (cfg && cfg.code) {
          fetch(SYNC_BASE + '/catalog/barcode', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-team-code': cfg.code, 'x-device-id': cfg.deviceId },
            body: JSON.stringify({ barcode: p.final.barcode, model: p.final.name, storage: p.final.storage || '', ram: p.final.ram || '', color: p.final.colour || '', modelCode: p.final.code || '' })
          }).catch(() => {});
        }
      } catch (e) {}
    }
    learnPending = null;
    learnConfirmClose();
    haptic('snap');
    toast(T('learnSaved'));
    try { closeReviewSheet(); } catch (e) {}
    try { retakePhoto(); } catch (e) {}
    /* v10.152: العينة كمان بتفضّي الحالة — الجهاز اللي بعده يبدأ نضيف */
    try { clearDraft(); resetTransientState(); } catch (e) {}
    /* v10.146: بعد كل عينة نعيد بناء المرجع (يدوي > تلقائي) */
    try { learnRefRebuild(await learnAll()); } catch (e) {}
    /* v10.186: نرفع العينات للسيرفر في الخلفية — لو فشل تفضل محفوظة محليًا */
    try { learnQueueAdd(rec); } catch (e) {}
    await learnRefreshCount();
    learnRender();
  }

  /* حفظ في وضع التعلّم = عينة (بعد تأكيد) */
  async function learnCapture() {
    const d = state.draft;
    if (!d.code && !d.name && !d.serial && !d.imei1) { toast(T('errModel'), true); return; }
    learnConfirmOpen();
  }

  /* ---------- قراية الباركود لايف أثناء المعاينة ---------- */
  let bcTimer = null;
  let bcSeen = '';
  let bcBusy = false;

  function bcStopLive() {
    if (bcTimer) { clearInterval(bcTimer); bcTimer = null; }
    bcBusy = false;
  }

  function bcStartLive() {
    bcStopLive();
    bcSeen = '';
    /* v10.169: إطار صغير كل ٢.٥ ثانية — الباركود مش محتاج أكتر، والحمل على الـmain thread بيقل */
    /* v10.170: فحص باركود واحد بس بعد فتح الكاميرا، وبعدها بنقفل المؤقت —
       كل فك باركود على الـmain thread بيوقف المعاينة ~١ ثانية، والقراءة الحقيقية
       بتحصل على اللقطة الثابتة بعد الشاتر */
    let bcOnce = 0;
    bcTimer = setInterval(async () => {
      if (bcBusy) return;
      if (!Scanner.isActive || !Scanner.isActive()) return;
      const v = $('#cam');
      if (!v || !v.videoWidth) return;
      if (document.hidden) return;
      bcBusy = true;
      try {
        const c = document.createElement('canvas');
        const scale = Math.min(1, 560 / Math.max(v.videoWidth, v.videoHeight));
        c.width = Math.round(v.videoWidth * scale);
        c.height = Math.round(v.videoHeight * scale);
        c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
        const codes = await Scanner.decodeSource(c, c.width, c.height);
        const list = (codes || []).map((x) => (typeof x === 'string' ? x : (x && x.text) || '')).filter(Boolean);
        for (const raw of list) {
          const k = bcKey(String(raw).replace(/\D/g, ''));
          if (!k || k === bcSeen) continue;
          const map = bcMap();
          let variant = map[k] || null;
          if (!variant) variant = await bcLookupServer(k);
          if (variant) {
            bcSeen = k;
            setDraftField('barcode', k);
            bcApplyVariant(k, variant);
            haptic('snap');
            bcStopLive();
            break;
          }
        }
      } catch (e) { /* قراءة فاشلة: نحاول تاني في الدورة الجاية */ }
      bcBusy = false;
      if (++bcOnce >= 1) { try { clearInterval(bcTimer); bcTimer = null; } catch (e) {} }
    }, 1600);
  }

  /* ---------- الباركود = معرّف الفئة ----------
     نفس المواصفات = نفس الباركود. الخريطة بتتبني من السجلات (المحلية + الفريق) كلها،
     فأي حفظ فيه باركود + موديل/فئة/لون بيعلّم الباركود ده تلقائيًا. */
  function bcKey(v) {
    const t = String(v || '').trim();
    return t.length >= 8 ? t : '';
  }

  /* v10.478: تحقق رقم التحقق (EAN-8 / UPC-A / EAN-13) — باركود غلط ميتقبلش وميبعتش للسيرفر */
  /* v10.483: الماسح بيطلع UPC-12 كتير (أبل/موتورولا) — بنحوّله لـEAN-13 بصفر في الأول */
  function ean13(v) {
    const s = String(v || '').replace(/\D/g, '');
    if (s.length === 12) return '0' + s;
    return s;
  }
  function eanOk(v) {
    const s = ean13(v);
    if (s.length !== 8 && s.length !== 13) return false;
    const dg = s.split('').map(Number);
    const check = dg.pop();
    let sum = 0, w = 3;
    for (let i = dg.length - 1; i >= 0; i--) { sum += dg[i] * w; w = w === 3 ? 1 : 3; }
    return ((10 - (sum % 10)) % 10) === check;
  }
  /* نداءات جدول الباركود على السيرفر — بتشتغل لما المسارات تتأكد */
  const BC_API_ON = false;
  /* v10.479: الثقة من التكرار — بنبعت كل قراءة صحيحة، والاستثناء الوحيد تكرار حرفي في نفس الجلسة */
  const bcSentSession = {};
  function bcSentHas(ean) { return !!bcSentSession[ean]; }
  function bcSentAdd(ean) { bcSentSession[ean] = Date.now(); }
  /* v10.481: تعبئة أولية من السجلات المحفوظة على الجهاز — مرة واحدة، لما المسارات تتفتح.
     بتبعت بس السجل اللي باركوده سليم وبياناته مؤكدة، ومحدش اتبعت قبل كده. */
  const BC_BACKFILL_KEY = 'dl.eanBackfillAt';
  function bcConfirmedRec(d) {
    if (!d || d.deleted) return false;
    if (!eanOk(d.barcode)) return false;
    if (!String(d.colour || '').trim()) return false;
    if (!String(d.code || d.name || '').trim()) return false;
    if (d.colourUnsure === true) return false;
    return true;
  }
  async function bcBackfillOnce() {
    if (!BC_API_ON) return 0;
    try { if (localStorage.getItem(BC_BACKFILL_KEY)) return 0; } catch (e) {}
    let sent = 0;
    try {
      const list = (state.devices || []).filter(bcConfirmedRec);
      for (let i = 0; i < list.length; i++) {
        try { if (await bcServerLearn(list[i], true)) sent += 1; } catch (e) {}
      }
      try { localStorage.setItem(BC_BACKFILL_KEY, String(Date.now())); } catch (e) {}
      try { cover('ean_backfill', { n: list.length, sent: sent }); } catch (e) {}
    } catch (e) {}
    return sent;
  }
  /* بعت مدخل جديد للسيرفر — من سجل مؤكد بس، وبباركود سليم، ومرة واحدة */
  async function bcServerLearn(rec, confirmed) {
    if (!BC_API_ON || !rec) return false;
    const ean = ean13(rec.barcode);
    if (!eanOk(ean) || !confirmed) return false;
    if (bcSentHas(ean)) return false;
    try {
      const cfg = syncCfg && syncCfg();
      const res = await fetchT(SYNC_BASE + '/catalog/barcode', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ ean: ean, model: rec.code || '', name: rec.name || '', colour: rec.colour || '', sr: rec.sr || '', teamCode: (cfg && cfg.code) || '', deviceId: deviceId() })
      }, 8000);
      if (res && res.ok) { bcSentAdd(ean); return true; }
    } catch (e) {}
    return false;
  }

  function bcMap() {
    const map = {};
    /* v10.474: نفس الباركود بلون مختلف = تعارض — بنخزّن الحالتين ومنرجّحش (مفيش تحديث صامت) */
    const FIELDS = ['name', 'storage', 'ram', 'colour'];
    const add = (r) => {
      if (!r) return;
      const k = bcKey(r.barcode);
      if (!k) return;
      if (!r.name && !r.storage) return;
      const row = { name: r.name || '', storage: r.storage || '', ram: r.ram || '', colour: r.colour || '' };
      const cur = map[k];
      if (!cur) { map[k] = row; map[k].alt = []; return; }
      const diff = FIELDS.some((f) => String(cur[f] || '').trim().toLowerCase() !== String(row[f] || '').trim().toLowerCase() && String(row[f] || '').trim());
      if (!diff) return;
      cur.conflict = true;
      cur.alt = cur.alt || [];
      if (cur.alt.length < 4) cur.alt.push(row);
    };
    (state.devices || []).forEach(add);
    try { (state.teamRecords || []).forEach(add); } catch (e) {}
    return map;
  }

  /* تعبئة الحقول من فئة جاية من السيرفر أو من الخريطة المحلية */
  function bcApplyVariant(code, v) {
    if (!v) return false;
    const d = state.draft;
    /* v10.474: باركود عليه لونين مختلفين — منملأش اللون ونعلّمه «مش متأكد» */
    if (v.conflict) {
      state.unsure = state.unsure || {};
      state.unsure.colour = true;
      try { cover('ean_conflict', { n: (v.alt || []).length }); } catch (e) {}
    }
    const model = v.model || v.name || '';
    if (model) d.name = model;
    if (v.storage) d.storage = String(v.storage);
    if (v.ram) d.ram = String(v.ram);
    if ((v.color || v.colour) && !v.conflict) d.colour = v.color || v.colour;
    /* v10.523: كود من فئة الباركود ممنوع يدخل لو الكتالوج بيقول إنه بتاع موديل تاني.
       (بج A37 اتاخد كود A57 — الكود الغلط بيدخل السجل ويبان صح.) */
    if (v.modelCode && !d.code) {
      let owner = '';
      try { owner = modelFromCode(v.modelCode) || ''; } catch (e) {}
      const want = String(model || '').trim();
      if (owner && want && normName(owner) !== normName(want)) {
        try { dlog('code_owner_mismatch', { code: v.modelCode, owner: owner, want: want }); } catch (e) {}
        state.unsure = state.unsure || {};
        state.unsure.code = true;
      } else {
        d.code = v.modelCode;
      }
    }
    if (v.brand && !d.name) d.name = v.brand + ' ' + model;
    d.barcode = code;
    state.fromBarcode = true;
    refreshFields();
    try { syncPickOnly(); } catch (e) {}
    try { toast(T('bcFilled')); } catch (e) {}
    return true;
  }

  /* لو الباركود معروف: نعبّي الموديل والمساحة/الرام واللون ونعلّمهم «من الباركود» */
  function bcFill(barcode) {
    const k = bcKey(barcode);
    if (!k) return false;
    const hit = bcMap()[k];
    if (!hit) return false;
    const d = state.draft;
    if (hit.name) d.name = hit.name;
    if (hit.storage) d.storage = hit.storage;
    if (hit.ram) d.ram = hit.ram;
    if (hit.colour) d.colour = hit.colour;
    state.fromBarcode = true;
    ['name', 'storage', 'ram', 'colour'].forEach((f) => {
      const el = FIELD_IDS[f] ? $(FIELD_IDS[f]) : null;
      if (el && !el.value) el.value = d[f] || '';
    });
    refreshFields();
    try { toast(T('bcFilled')); } catch (e) {}
    return true;
  }

  /* الضغط على شيب الحقل يوديك للحقل على طول */
  function wireFieldChips() {
    const el = $('#fieldChips');
    if (!el || el.dataset.wired === '1') return;
    try { el.dataset.wired = '1'; el.addEventListener('error', () => {}); } catch (e) {}
    el.dataset.wired = '1';
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-goto]');
      if (!b) return;
      const k = b.dataset.goto;
      const target = k === 'storage' ? $('#srField') : (FIELD_IDS[k] ? $(FIELD_IDS[k]).closest('.field') : null);
      if (!target) return;
      haptic('tap');
      try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (err) {}
      const inp = target.querySelector('input');
      if (inp) setTimeout(() => { try { inp.focus({ preventScroll: true }); } catch (err) {} }, 260);
      target.classList.add('rvfocus');
      setTimeout(() => target.classList.remove('rvfocus'), 1500);
    });
  }

  /* شريط شاشة الكاميرا: إيه اللي اتقطع خلاص، وإيه اللي ناقص، وإيه المشكوك فيه */
  /* v10.162: بروفايل الجهاز — بنعرف الموبايل من مقاسه وبنظبط التخطيط على مقاسه،
     من غير أي إعداد من المستخدم. أي مقاس مش في الجدول بياخد أقرب مقاس. */
  const DEV_TABLE = [
    { w: 320, h: 568, name: 'iPhone SE (1)', cls: 'xs' },
    { w: 360, h: 640, name: 'أندرويد صغير', cls: 'xs' },
    { w: 375, h: 667, name: 'iPhone SE 2/3', cls: 'se' },
    { w: 375, h: 812, name: 'iPhone X / XS / 11 Pro', cls: 'mid' },
    { w: 360, h: 780, name: 'Galaxy A / Redmi', cls: 'and' },
    { w: 360, h: 800, name: 'Galaxy A / Redmi', cls: 'and' },
    { w: 384, h: 854, name: 'Xiaomi / Redmi', cls: 'and' },
    { w: 390, h: 844, name: 'iPhone 12 / 13 / 14', cls: 'mid' },
    { w: 393, h: 852, name: 'iPhone 15 / 16 Pro', cls: 'mid' },
    { w: 393, h: 873, name: 'Pixel 8', cls: 'and' },
    { w: 402, h: 874, name: 'iPhone 16 Pro', cls: 'mid' },
    { w: 412, h: 915, name: 'Pixel 6 / 7', cls: 'and' },
    { w: 414, h: 736, name: 'أندرويد كبير', cls: 'and' },
    { w: 414, h: 896, name: 'iPhone 11 / XR', cls: 'large' },
    { w: 428, h: 926, name: 'iPhone 13/14 Plus · 12 Pro Max', cls: 'large' },
    { w: 430, h: 932, name: 'iPhone 15/16 Pro Max', cls: 'large' },
    { w: 440, h: 956, name: 'iPhone 16 Pro Max', cls: 'large' },
    { w: 768, h: 1024, name: 'iPad', cls: 'tab' },
    { w: 810, h: 1080, name: 'iPad 10', cls: 'tab' },
    { w: 820, h: 1180, name: 'iPad Air', cls: 'tab' },
    { w: 1024, h: 1366, name: 'iPad Pro 12.9', cls: 'tab' }
  ];
  const DEV_CLASS = {
    xs:    { pad: 10, font: 13,   shutter: 58, camRatio: 1.30, cols: 2 },
    se:    { pad: 12, font: 13.5, shutter: 68, camRatio: 1.08, cols: 3 },
    and:   { pad: 12, font: 14,   shutter: 70, camRatio: 1.15, cols: 3 },
    mid:   { pad: 12, font: 14,   shutter: 72, camRatio: 1.15, cols: 3 },
    large: { pad: 14, font: 14.5, shutter: 78, camRatio: 1.20, cols: 3 },
    tab:   { pad: 16, font: 15,   shutter: 86, camRatio: 1.00, cols: 4 }
  };
  let devCache = null;
  /* v10.207: كشف المنصة والموديل من الـUA — أندرويد الأول، بعدها iOS، بعدها كمبيوتر */
  function uaInfo() {
    let ua = '', plat = '', mtp = 0;
    try {
      ua = String(navigator.userAgent || '');
      plat = String(navigator.platform || '');
      mtp = navigator.maxTouchPoints || 0;
    } catch (e) {}
    const android = /Android/i.test(ua);
    const iOS = !android && (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh|MacIntel/i.test(plat) && mtp > 1));
    let os = '';
    const am = ua.match(/Android\s+([\d.]+)/i);
    if (am) os = 'Android ' + am[1];
    /* v10.392: نسخة iOS من نص المتصفح زي ما هي — بندعم كل صيغ الـUA (بـ«like Mac OS X»
       ومن غيرها، وكمان iPadOS اللي بيقول Macintosh) ومش بنخمّن رقم */
    const im = ua.match(/(?:CPU\s+)?(?:iPhone\s+|iPad\s+)?OS[\s_]([\d_]+)/i);
    if (im && im[1]) os = 'iOS ' + im[1].replace(/_/g, '.');
    else if (iOS) {
      const vm = ua.match(/Version\/([\d.]+)/i);
      if (vm && vm[1]) os = 'iOS ' + vm[1];
    }
    /* v10.433: نظام للديسكتوب كمان عشان سطر الجهاز يبقى «الجهاز · النظام» مرة واحدة */
    if (!os) {
      const wm = ua.match(/Windows NT ([\d.]+)/i);
      if (wm) os = wm[1] === '10.0' ? 'Windows 10' : ('Windows ' + wm[1]);
      else if (/Mac OS X/i.test(ua)) os = 'macOS';
      else if (/CrOS/i.test(ua)) os = 'ChromeOS';
      else if (/Linux/i.test(ua)) os = 'Linux';
    }
    let model = '';
    if (android) {
      const m = ua.match(/Android[^;)]*;\s*([^;)]+)/i);
      if (m) {
        model = m[1]
          .replace(/\bwv\b/gi, ' ')
          .replace(/Build\/[^;)]*/i, ' ')
          .replace(/\bMobile\b/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        /* «ar-eg» أو «en-us» مش موديل */
        if (/^[a-z]{2}[-_][a-z]{2}$/i.test(model) || model.length < 2) model = '';
      }
      if (!model && /SamsungBrowser/i.test(ua)) model = 'Samsung';
    } else if (iOS) {
      model = /iPad/i.test(ua) ? 'iPad' : 'iPhone';
    }
    return { ua: ua, platform: android ? 'android' : (iOS ? 'ios' : 'desktop'), model: model, os: os };
  }

  function devDetect() {
    let sw = 0, sh = 0, dpr = 1, src = 'screen';
    try {
      sw = Math.round(screen.width || 0); sh = Math.round(screen.height || 0);
      dpr = +(window.devicePixelRatio || 1);
    } catch (e) {}
    if (!sw || !sh) {
      sw = Math.round(window.innerWidth || 0); sh = Math.round(window.innerHeight || 0); src = 'inner';
    }
    const w = Math.min(sw, sh), h = Math.max(sw, sh);
    let best = null, bd = Infinity;
    DEV_TABLE.forEach((d) => {
      const dist = Math.abs(d.w - w) * 1.6 + Math.abs(d.h - h) * 1.0;
      if (dist < bd) { bd = dist; best = d; }
    });
    /* فرق كبير عن أي جهاز معروف = «جهاز غير معروف» لكن بياخد أقرب بروفايل */
    const exact = bd <= 2;
    const cls = (best && DEV_CLASS[best.cls]) ? best.cls : 'mid';
    /* v10.207: المنصة من الـUA الأول — أندرويد مش آيفون، وموديل حقيقي مش تخمين من المقاس */
    const ui = uaInfo();
    let nm = '';
    if (ui.platform === 'android') nm = ui.model || T('devAndroid');
    else if (ui.platform === 'ios') nm = ui.model || 'iPhone';
    else nm = T('devDesktop');   /* الكمبيوتر مالوش موديل موبايل */
    return {
      name: nm,
      known: ui.platform === 'desktop' ? exact : !!ui.model,
      w: w, h: h, dpr: dpr, src: src, cls: cls, os: ui.os, platform: ui.platform,
      profile: DEV_CLASS[cls] || DEV_CLASS.mid
    };
  }
  const DEV_NAME_AR = {
    'iPhone': 'آيفون',
    'iPhone SE 2/3': 'آيفون SE 2/3',
    'iPhone 12/13 mini': 'آيفون 12/13 mini',
    'iPhone 12/13': 'آيفون 12/13',
    'iPhone 14/15': 'آيفون 14/15',
    'iPhone 14 Pro': 'آيفون 14 Pro',
    'iPhone 14 Pro Max': 'آيفون 14 Pro Max',
    'iPhone 15 Pro': 'آيفون 15 Pro',
    'iPhone 15 Pro Max': 'آيفون 15 Pro Max',
    'iPhone 16': 'آيفون 16',
    'iPhone 16 Pro': 'آيفون 16 Pro',
    'iPhone 16 Pro Max': 'آيفون 16 Pro Max'
  };
  function platformLabel() {
    /* دايًا من الـUA الحالي — مش من كاش الجهاز */
    const p = (uaInfo() || {}).platform || 'desktop';
    return p === 'android' ? T('devAndroid') : (p === 'ios' ? T('devIphone') : T('devDesktop'));
  }
  /* v10.426: الجهاز الشغال الأول، واسم السيرفر آخر حل — كان العكس فالعضو بيشوف
     اسم موبايله القديم مهما كان الجهاز اللي في إيده */
  function platLabel(p) {
    const s = String(p || '').trim();
    if (!s) return '';
    if (/^ios$/i.test(s)) return 'iOS';
    if (/^ipados$/i.test(s)) return 'iPadOS';
    if (/^android$/i.test(s)) return 'Android';
    if (/^windows$/i.test(s)) return 'Windows';
    if (/^macos$/i.test(s)) return 'macOS';
    if (/^linux$/i.test(s)) return 'Linux';
    return s;
  }
  function devLabel() {
    const di = deviceInfo();
    if (di.model && di.model !== 'web') {
      const plat = platLabel(di.platform);
      try { if (window.__devLabelLast !== di.model + '|' + plat) { window.__devLabelLast = di.model + '|' + plat; cover('dev_label', { src: 'device', model: di.model, plat: plat }); } } catch (e) {}
      return [di.brand, di.model].filter(Boolean).join(' ') + (plat ? ' · ' + plat : '');
    }
    const srv = deviceLabelFromServer();
    if (srv) { try { cover('dev_label', { src: 'server' }); } catch (e) {} return srv; }
    try { cover('dev_label', { src: 'ua', model: String(di.model || '') }); } catch (e) {}
    const d = devCache || devDetect();
    /* v10.185: كل السطر بلغة الواجهة — أسماء أجهزة عربية وأرقام عربي-هندي */
    const ar = (I18N && I18N.lang === 'ar');
    let name = ar ? (DEV_NAME_AR[d.name] || d.name) : d.name;
    if (!ar) {
      /* v10.256: لو اسم البروفايل عربي (زي «كمبيوتر») نرجّعه للإنجليزي في وضع EN */
      const back = Object.keys(DEV_NAME_AR).find((k) => DEV_NAME_AR[k] === name);
      if (back) name = back;
      /* v10.257: أسماء المنصات متخزنة عربي في كاش الجهاز — نرجّعها إنجليزي */
      if (/[\u0600-\u06FF]/.test(name)) {
        const pm = { 'كمبيوتر': T('devDesktop'), 'أندرويد': T('devAndroid'), 'آيفون': T('devIphone') };
        name = pm[name] || name;
      }
    }
    const w = ar ? num(d.w) : String(d.w), h = ar ? num(d.h) : String(d.h), dpr = ar ? num(d.dpr) : String(d.dpr);
    return name + ' · ' + w + '×' + h + (d.dpr && d.dpr !== 1 ? ' · ' + dpr + '×' : '');
  }
  /* v10.173: كاشف ستيكر عام — باركود-مرتكز (مش معتمد على اللون ولا اتجاه الطباعة).
     كل ملصق فيه باركودات (خطوط رأسية كثيفة). بنلاقي صفوف الباركودات بإسقاط التبديلات
     لكل صف، وبناخد اتحاد النطاقات + النص اللي فوقها/تحتها كحدود للملصق. */
  function detectSticker(still) {
    /* محاولتين بمقاسين: ٦٤٠ (سريع) وبعدين ١١٠٠ (للباركودات الصغيرة زي علب آيفون) */
    const r1 = detectStickerAt(still, 640);
    if (r1) return r1;
    const r2 = detectStickerAt(still, 1100);
    if (r2) return r2;
    /* v10.177: مفيش شرايط باركود؟ نجرب كثافة الحواف (علب آيفون البيضاء) */
    return detectStickerEdges(still, 560);
  }
  function detectStickerAt(still, maxW) {
    try {
      if (!still || !still.src) return null;
      const k = Math.min(1, maxW / still.w);
      const w = Math.max(80, Math.round(still.w * k));
      const h = Math.max(80, Math.round(still.h * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
      let d;
      try { d = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }
      const gray = new Float32Array(w * h);
      for (let i = 0, j = 0; i < d.length; i += 4, j++) gray[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      /* تبديلات قوية لكل صف */
      const TR = 24;
      const rowScore = new Float32Array(h);
      let maxRow = 0;
      for (let y = 0; y < h; y++) {
        let n = 0;
        const off = y * w;
        for (let x = 1; x < w; x++) if (Math.abs(gray[off + x] - gray[off + x - 1]) > TR) n++;
        rowScore[y] = n;
        if (n > maxRow) maxRow = n;
      }
      if (maxRow < 12) return null;
      const rth = maxRow * 0.30;
      /* نطاقات الصفوف */
      const bands = [];
      let st = -1;
      for (let y = 0; y <= h; y++) {
        const on = y < h && rowScore[y] >= rth;
        if (on && st < 0) st = y;
        if ((!on || y === h) && st >= 0) { bands.push({ a: st, b: y - 1 }); st = -1; }
      }
      if (!bands.length) return null;
      /* ندمج النطاقات القريبة (باركود + سطر نص تحته) */
      const merged = [];
      bands.forEach((b) => {
        const last = merged[merged.length - 1];
        if (last && b.a - last.b <= Math.max(6, Math.round(h * 0.015))) last.b = b.b;
        else merged.push({ a: b.a, b: b.b });
      });
      /* نطاقات الباركود = اللي ارتفاعها معقول */
      let tall = merged.filter((b) => (b.b - b.a) >= 3);
      if (!tall.length) return null;
      /* v10.200: صندوق لكل نطاق — بيتحسب لكل مجموعة (ملصق) على حدة */
      const boxFromBands = (rows) => {
        const top0 = rows[0].a, bot0 = rows[rows.length - 1].b;
        const spanH = bot0 - top0 + 1;
        if (spanH < h * 0.05) return null;
        const padY = Math.round(spanH * 0.55);
        let y0 = Math.max(0, top0 - padY), y1 = Math.min(h - 1, bot0 + padY);
        const colScore = new Float32Array(w);
        for (let y = y0; y <= y1; y++) {
          const off = y * w;
          for (let x = 1; x < w; x++) if (Math.abs(gray[off + x] - gray[off + x - 1]) > TR) colScore[x]++;
        }
        let maxCol = 0;
        for (let x = 0; x < w; x++) if (colScore[x] > maxCol) maxCol = colScore[x];
        if (maxCol < 4) return null;
        const cth = maxCol * 0.10;
        let x0 = -1, x1 = -1;
        for (let x = 0; x < w; x++) if (colScore[x] >= cth) { if (x0 < 0) x0 = x; x1 = x; }
        if (x0 < 0) return null;
        const padX = Math.round((x1 - x0 + 1) * 0.03);
        x0 = Math.max(0, x0 - padX); x1 = Math.min(w - 1, x1 + padX);
        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        const frac = (bw * bh) / (w * h);
        if (frac < 0.03 || frac > 0.98) return null;
        /* كثافة الأعمدة اللي فيها شرايط = مؤشر الباركود */
        let dense = 0;
        for (let x = 0; x < w; x++) if (colScore[x] >= cth) dense++;
        const sx = still.w / w, sy = still.h / h;
        return {
          vx: x0 * sx, vy: y0 * sy, vw: bw * sx, vh: bh * sy,
          frac: +frac.toFixed(3), aspect: +(bw / bh).toFixed(2),
          bands: rows.length, center: false, src: 'sticker',
          density: +(dense / w).toFixed(3), multi: 0
        };
      };
      /* v10.197: ملصقين منفصلين؟ نقسم لمجموعات */
      let groups = [tall];
      if (tall.length > 1) {
        const heights = tall.map((b) => b.b - b.a).sort((x, y) => x - y);
        const medH = heights[Math.floor(heights.length / 2)] || 4;
        const gapMin = Math.max(Math.round(h * 0.05), medH * 3);
        groups = [[tall[0]]];
        for (let i = 1; i < tall.length; i++) {
          const prev = groups[groups.length - 1][groups[groups.length - 1].length - 1];
          if (tall[i].a - prev.b > gapMin) groups.push([tall[i]]);
          else groups[groups.length - 1].push(tall[i]);
        }
      }
      const raw = groups.map((g) => ({ g: g, b: boxFromBands(g) }));
      const valid = raw.filter((x) => x.b);
      if (!valid.length) return null;
      /* الملصق اللي فيه باركود = أكتر نطاقات شرايط، وبعدها أعلى كثافة */
      valid.sort((a, b) => (b.b.bands - a.b.bands) || (b.b.density - a.b.density));
      const best = valid[0].b;
      if (groups.length > 1) {
        const sx = still.w / w, sy = still.h / h;
        const rough = (g) => {
          const top0 = g[0].a, bot0 = g[g.length - 1].b;
          const padY = Math.round((bot0 - top0 + 1) * 0.55);
          const y0 = Math.max(0, top0 - padY), y1 = Math.min(h - 1, bot0 + padY);
          const b2 = valid[0].b;
          return { vx: b2.vx, vy: y0 * sy, vw: b2.vw, vh: (y1 - y0) * sy };
        };
        best.multi = groups.length;
        /* الأكتر كثافة (اللي فيه باركود) الأول — يبقى «ملصق ١» والمتحدد افتراضيًا */
        const mbs = raw.map((x) => (x.b
          ? { vx: x.b.vx, vy: x.b.vy, vw: x.b.vw, vh: x.b.vh, d: x.b.density || 0 }
          : Object.assign(rough(x.g), { d: 0 })));
        mbs.sort((a, b) => b.d - a.d);
        /* المتحدد افتراضيًا لازم يبقى «ملصق ١» */
        const bi = mbs.findIndex((m) => Math.abs(m.vx - best.vx) < 2 && Math.abs(m.vy - best.vy) < 2);
        if (bi > 0) { const one = mbs.splice(bi, 1)[0]; mbs.unshift(one); }
        best.multiBoxes = mbs;
      }
      return best;
    } catch (e) { return null; }
  }

  /* v10.177: ملصق أبيض على علبة بيضاء (آيفون) — بنعتمد على كثافة الحواف مش اللون */
  function detectStickerEdges(still, maxW) {
    try {
      if (!still || !still.src) return null;
      const k = Math.min(1, (maxW || 480) / still.w);
      const w = Math.max(80, Math.round(still.w * k)), h = Math.max(80, Math.round(still.h * k));
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
      let d;
      try { d = ctx.getImageData(0, 0, w, h).data; } catch (e) { return null; }
      const g = new Float32Array(w * h);
      for (let i = 0, j = 0; i < d.length; i += 4, j++) g[j] = d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
      const rowE = new Float32Array(h), colE = new Float32Array(w);
      for (let y = 1; y < h - 1; y++) {
        const off = y * w;
        for (let x = 1; x < w - 1; x++) {
          const i = off + x;
          const gx = Math.abs(g[i + 1] - g[i - 1]);
          const gy = Math.abs(g[i + w] - g[i - w]);
          const e = gx + gy;
          if (e > 40) { rowE[y] += 1; colE[x] += 1; }
        }
      }
      const pick = (arr, frac) => {
        let mx = 0;
        for (let i = 0; i < arr.length; i++) if (arr[i] > mx) mx = arr[i];
        if (mx < 4) return null;
        const th = mx * frac;
        let a = -1, b = -1;
        for (let i = 0; i < arr.length; i++) if (arr[i] >= th) { if (a < 0) a = i; b = i; }
        return a < 0 ? null : { a, b };
      };
      const ry = pick(rowE, 0.18), rx = pick(colE, 0.18);
      if (!ry || !rx) return null;
      const bw = rx.b - rx.a + 1, bh = ry.b - ry.a + 1;
      const frac = (bw * bh) / (w * h);
      if (frac < 0.10 || frac > 0.97) return null;
      const asp = bw / bh;
      if (asp < 0.6 || asp > 3.2) return null;
      const padX = Math.round(bw * 0.02), padY = Math.round(bh * 0.04);
      const x0 = Math.max(0, rx.a - padX), x1 = Math.min(w - 1, rx.b + padX);
      const y0 = Math.max(0, ry.a - padY), y1 = Math.min(h - 1, ry.b + padY);
      const sx = still.w / w, sy = still.h / h;
      return {
        vx: x0 * sx, vy: y0 * sy, vw: (x1 - x0 + 1) * sx, vh: (y1 - y0 + 1) * sy,
        frac: +((x1 - x0 + 1) * (y1 - y0 + 1) / (w * h)).toFixed(3),
        aspect: +((x1 - x0 + 1) / (y1 - y0 + 1)).toFixed(2),
        bands: 0, center: false, src: 'edges'
      };
    } catch (e) { return null; }
  }

  /* v10.167: الفيو فايندر مربع 1:1 على كل المقاسات — بنقيس المساحة الفاضية الفعلية
     بعد الهيدر والقوايم والشاتر، والمربع بياخد أصغر (عرض متاح، ارتفاع متاح) */
  function layoutCamSquare() {
    try {
      const scr = $('#camScreen');
      if (!scr) return;
      const head = scr.querySelector('.camhead');
      const chips = $('#camChips');
      const ctl = scr.querySelector('.camctl');
      const cs = getComputedStyle(scr);
      const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
      const gap = (parseFloat(cs.rowGap) || 0) * 3;
      const h = (head ? head.getBoundingClientRect().height : 0) +
                (chips ? chips.getBoundingClientRect().height : 0) +
                (ctl ? ctl.getBoundingClientRect().height : 0);
      const avail = Math.max(120, Math.round(window.innerHeight - h - padY - gap - 6));
      document.documentElement.style.setProperty('--cam-max', avail + 'px');
    } catch (e) {}
  }

  function devApply() {
    let d = null;
    try { d = JSON.parse(localStorage.getItem('dl.dev') || 'null'); } catch (e) {}
    const now = devDetect();
    /* الكاش للسرعة بس — لو المقاس اتغير (دوران/نافذة) بنعيد الحساب */
    if (!d || d.w !== now.w || d.h !== now.h) {
      d = now;
      try { localStorage.setItem('dl.dev', JSON.stringify(d)); } catch (e) {}
    }
    devCache = d;
    const pr = d.profile || DEV_CLASS.mid;
    const root = document.documentElement;
    try {
      root.style.setProperty('--dev-pad', pr.pad + 'px');
      root.style.setProperty('--dev-font', pr.font + 'px');
      root.style.setProperty('--dev-shutter', pr.shutter + 'px');
      root.style.setProperty('--dev-camratio', String(pr.camRatio));
      root.style.setProperty('--dev-cols', String(pr.cols));
      root.setAttribute('data-dev', d.cls);
      root.setAttribute('data-dev-name', d.name);
    } catch (e) {}
    const lbl = $('#camDevLbl');
    if (lbl) lbl.textContent = devLabel();
    return d;
  }

  function renderCamChips() {
    const els = [$('#camChips'), $('#cropChips')].filter(Boolean);
    if (!els.length) return;
    const pv = livePreview;
    /* v10.523: الشريط بيقرا من نفس قيمة الحقل (state.draft) — مش من نسخة تانية.
       قبل كده livePreview كان بيغطي الدرافت، فالشريط يقول …2407 والحقل …2207.
       لو الحقل فاضي والقراءة الحية عندها قيمة، بتتعرض بعلامة «قراءة» وكلاس مختلف. */
    const d = state.draft;
    const pvOnly = (k) => (pv && String(pv[k] || '').trim() && !String(d[k] || '').trim()) ? String(pv[k]).trim() : '';
    const tail = (v) => { const t = String(v || '').trim(); return t.length > 6 ? '…' + t.slice(-4) : t; };
    const rows = [
      { k: 'imei1', label: 'IMEI 1', val: tail(d.imei1) || tail(pvOnly('imei1')), pvo: !d.imei1 && !!pvOnly('imei1') },
      { k: 'imei2', label: 'IMEI 2', val: tail(d.imei2) || tail(pvOnly('imei2')), pvo: !d.imei2 && !!pvOnly('imei2') },
      { k: 'name', label: T('lName'), val: String(d.name || pvOnly('name') || '').trim().slice(0, 16), pvo: !d.name && !!pvOnly('name') },
      { k: 'storage', label: T('lStorage'), val: d.storage || pvOnly('storage'), pvo: !d.storage && !!pvOnly('storage') },
      { k: 'ram', label: T('lRam'), val: d.ram || pvOnly('ram'), pvo: !d.ram && !!pvOnly('ram') },
      { k: 'colour', label: T('lColour'), val: d.colour || pvOnly('colour'), pvo: !d.colour && !!pvOnly('colour') },
      { k: 'serial', label: T('lSerial'), val: tail(d.serial) || tail(pvOnly('serial')), pvo: !d.serial && !!pvOnly('serial') },
      { k: 'barcode', label: T('lBarcode'), val: tail(d.barcode), pvo: false },
      { k: 'code', label: T('lCode'), val: d.code || pvOnly('code'), pvo: !d.code && !!pvOnly('code') }
    ].filter(r => ['imei1', 'imei2', 'name', 'storage', 'colour', 'serial', 'code'].indexOf(r.k) >= 0);
    const conf = nameConfidence();
    const html = rows.map(r => {
      const val = r.val || '';
      let cls = val ? 'ok' : 'empty';
      const unsure = pv ? !!liveUnsafe[r.k] : ((state.unsure && state.unsure[r.k]) || (r.k === 'name' && conf.level === 'conflict'));
      if (val && unsure) cls = 'unsure';
      if (val && (r.k === 'imei1' || r.k === 'imei2') && !luhn(d[r.k])) cls = 'unsure';
      if (val && r.k === 'serial' && (serialAmbiguous(d.serial || val) || (state.unsure && state.unsure.serial))) { cls = 'unsure'; if (serialAmbiguous(d.serial || val) && !UNSURE_WHY.serial) markUnsure('serial', 'serial_ambiguous'); }
      const mark = cls === 'ok' ? '<i class="mk">✓</i>' : (cls === 'unsure' ? '<i class="mk">؟</i>' : '');
      if (r.pvo) cls += ' pvo';   /* قيمة من القراءة الحية والحقل لسه فاضي — معلّمة */
      /* v10.523: «؟» لوحدها مش كفاية — الكلمة اللي في الماركب تتعرض: «مش متأكد»،
         وللخانة الفاضية سبب قصير + إجراء بدل السكوت. */
      const unsureTxt = (cls === 'unsure') ? '<span class="u">' + esc(T('unsure')) + '</span>' : '';
      const why = !val ? '<span class="why">' + esc(emptyReason(r.k)) + '</span>' : '';
      return '<span class="cc ' + cls + '">' + mark + '<span class="l">' + esc(r.label) + '</span>' +
        (val ? '<span class="v">' + esc(val) + '</span>' + unsureTxt : (why || '<span class="v na">' + esc(T('notCaught')) + '</span>')) + '</span>';
    }).join('');
    /* v10.523c: السبب مش جوه الشريحة (الشريحة سطر أفقي بيتزحلق) — سطر تحتها بيلف عادي */
    /* v10.523: سطر الأسباب محجوز لحد ما يتشاف على الشاشة الحقيقية (قرار مجدي ٢٩/١٢) */
    const WHYLINE_ON = true;
    let whyHtml = '';
    try {
      if (!WHYLINE_ON) throw 0;
      const whyRows = [];
      ['imei1', 'imei2', 'code', 'serial', 'storage', 'ram', 'name'].forEach((k) => {
        if (!state.unsure || !state.unsure[k]) return;
        const lbl = T('l' + k.charAt(0).toUpperCase() + k.slice(1));
        whyRows.push('<span class="wl"><b>' + esc(lbl) + ':</b> ' + esc(unsureReason(k)) + '</span>');
      });
      if (whyRows.length) whyHtml = '<div class="whyline">' + whyRows.join('') + '</div>';
    } catch (e) {}
    const note = pv ? '<span class="pvnote">' + esc(T('livePreview')) + '</span>' : '';
    els.forEach(el => {
      el.innerHTML = html + (el.id === 'camChips' ? note : '');
      /* v10.523c: سطر الأسباب شقيق للشرائح مش جواها — الشريحة ارتفاعها ثابت وسطر واحد،
         فأي نص طويل جواها بيكسر التخطيط (اتشاف بعيني في الفحص البصري). */
      try {
        const par = el.parentNode;
        if (par) {
          let wl = par.querySelector(':scope > .whyline');
          if (!whyHtml) { if (wl) wl.remove(); }
          else {
            if (!wl) { wl = document.createElement('div'); wl.className = 'whyline'; par.insertBefore(wl, el.nextSibling); }
            wl.innerHTML = whyHtml.replace(/^<div class="whyline">/, '').replace(/<\/div>$/, '');
          }
        }
      } catch (e) {}
      if (el.id === 'camChips') el.classList.toggle('preview', !!pv);
    });
  }

  /* v10.523: سبب فراغ الخانة — «مش مقروء» لوحدها مش سبب. الترتيب: ستيكر → دقة → مش في المنطقة. */
  function emptyReason(k) {
    try {
      const st = lastStill || (cropState && cropState.previewStill) || null;
      const w = st ? (st.w || (st.src && st.src.width) || 0) : 0;
      const h = st ? (st.h || (st.src && st.src.height) || 0) : 0;
      if (w && h && Math.max(w, h) < 1200) return T('whyLowRes');
      if (st) {
        try { const sk = detectSticker(st); if (sk && (sk.found || sk.ok || sk.frac > 0.12)) return T('whySticker'); } catch (e) {}
      }
      return T('whyNotRead');
    } catch (e) { return T('whyNotRead'); }
  }

  function renderSizeChips() {
    const o = sizeOptions();
    const d = state.draft;
    const stEl = $('#storageChips'), rmEl = $('#ramChips');
    /* v10.296: موديل مش في الكتالوج؟ بنعرض الاختيارات القياسية عشان يقدر يختار بنفسه
       (مجدي: «مش قادر أختار المساحة والرام على أجهزة زي Azero 8») */
    const DEF_ST = ['64', '128', '256', '512', '1024'];
    const DEF_RAM = ['4', '6', '8', '12', '16'];
    const stList = (o.known && o.st && o.st.length) ? o.st : DEF_ST;
    const rmList = (o.known && o.rm && o.rm.length) ? o.rm : DEF_RAM;
    const showSt = !isIphone() ? stList.length > 0 : false;
    if (stEl) {
      stEl.innerHTML = showSt ? stList.map(v => '<button type="button" dir="ltr" class="' + (v === d.storage ? 'on' : '') + '" data-st="' + esc(v) + '">' + esc(uiNumStr(fmtStorage(v))) + '</button>').join('') : '';
      stEl.hidden = !showSt;
    }
    const noRam = isIphone();
    if (rmEl) {
      rmEl.innerHTML = noRam ? '' : rmList.map(v => '<button type="button" dir="ltr" class="' + (v === d.ram ? 'on' : '') + '" data-ram="' + esc(v) + '">' + esc(uiNumStr(v)) + '</button>').join('');
      rmEl.hidden = noRam;
    }
    const ramF = $('#ramField');
    if (ramF) ramF.hidden = noRam;
    if (noRam && d.ram) { d.ram = ''; const f = $('#fRam'); if (f) f.value = ''; }
  }

  /* v10.163: موديل مش معروف → أقرب لون من الكتالوج، ومكتوب صريح إنه تخمين */
  let catColourVocab = null;
  function normColour(s) {
    return String(s || '').toLowerCase()
      .replace(/[\u064B-\u0652\u0640]/g, '')
      .replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي')
      .replace(/[^a-z0-9\u0600-\u06FF]/g, '');
  }
  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = new Array(n + 1), cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      const t = prev; prev = cur; cur = t;
    }
    return prev[n];
  }
  function colourVocab() {
    if (catColourVocab) return catColourVocab;
    const seen = {}, out = [];
    try {
      ((catalog && catalog.models) || []).forEach((m) => {
        const en = m.colors || [], ar = m.colorsAr || [];
        en.forEach((c, i) => {
          const e = String(c || '').trim();
          if (!e) return;
          const a = String(ar[i] || '').trim();
          const key = e.toLowerCase();
          if (seen[key]) { if (a && !seen[key].ar) seen[key].ar = a; return; }
          const item = { en: e, ar: a, norm: normColour(e), normAr: normColour(a) };
          seen[key] = item; out.push(item);
        });
      });
    } catch (e) {}
    catColourVocab = out;
    return out;
  }
  /* أقرب لون من الكتالوج لنص مقروء/مكتوب. بيرجّع null لو مفيش تطابق معقول */
  function colourSuggest(text) {
    const q = normColour(text);
    if (!q || q.length < 3) return null;
    let best = null, bs = 0;
    colourVocab().forEach((c) => {
      [c.norm, c.normAr].forEach((cd) => {
        if (!cd) return;
        let sc;
        if (cd === q) sc = 1;
        else if (cd.indexOf(q) === 0 || q.indexOf(cd) === 0) sc = 0.85;
        else if (cd.indexOf(q) >= 0 || q.indexOf(cd) >= 0) sc = 0.72;
        else sc = 1 - (lev(q, cd) / Math.max(q.length, cd.length));
        if (sc > bs) { bs = sc; best = c; }
      });
    });
    if (!best || bs < 0.62) return null;
    const ar = best.ar || colourAr(best.en) || best.en;
    return { en: best.en, ar: ar, label: (I18N.lang === 'en' ? best.en : ar), score: +bs.toFixed(2) };
  }

  /* ألوان الموديل المختار بس؛ لو الموديل مش عندنا ألوانه، بنعرض قايمة عامة ومكتوب عليها */
  function renderColourChips() {
    const el = $('#colourChips');
    if (!el) return;
    /* ألوان الموديل الحقيقي بس. مفيش قايمة عامة بتتعرض لكل الأجهزة:
       الموديل اللي مالوش ألوان موثّقة = مفيش شرائح، والكتابة بإيد. */
    const own = coloursFor(state.draft.name);
    const exact = !!(own && own.length);
    const list = exact ? own.slice() : [];
    const cur = String(state.draft.colour || '').trim();
    /* v10.457: الموديل اللي له ألوان موثقة ميتحطش فيها لون محفوظ من موديل تاني */
    if (cur && !exact && list.indexOf(cur) < 0) list.push(cur);
    /* v10.164: مفيش تخمين لون خالص — اللون إما من الكتالوج أو من كود الموديل الكامل،
       وإلا يفضل فاضي ومكتوب إنه غير معروف وبيتكتب من الجهاز */
    /* v10.432: شرائح الاختيار نفسها بلونها الحقيقي */
    el.innerHTML = list.map(c => {
      const hx = colourHex(c);
      const st = hx ? colourChipStyle(hx) : '';
      return '<button type="button" class="' + (c === cur ? 'on' : '') + (hx ? ' cbtn' : '') + '"' + (st ? ' style="' + st + '"' : '') + ' data-col="' + esc(c) + '">' + esc(c) + '</button>';
    }).join('');
    el.hidden = !list.length;
    const note = $('#colourNote');
    if (note) {
      /* v10.262: الموديل اللي له ألوان موثّقة = الشيبس بتغني عن الملاحظة (مش رسالة «مفيش قايمة») */
      note.hidden = exact;
      note.textContent = exact ? '' : T('colourUnknown');
    }
    const mu = $('#modelUnknown');
    if (mu) {
      const t = String(state.draft.name || '').trim();
      const known = !!t && !!(catalogSpec(t) || specFor(t) || exact);
      const code = String(state.draft.code || '').trim();
      /* v10.523c: الكود موجود في الكتالوج مش معناه إنه الصح — علبة A37 اتقرا كودها حرف غلط
         فطلع كود A57 الحقيقي، و«موجود في الكتالوج» خلّاه يعدّي. القاعدة: لو الاسم معروف
         والكود مش من أكواد الموديل ده = «مش متأكد» مع سبب، والكود اللي اتقرا يفضل ظاهر. */
      let codeFamilyBad = false;
      try {
        if (code && t && codeKnown(code)) {
          const row = catalogFind(t) || catalogSpec(t) || specFor(t);
          const rowCodes = row ? [].concat(row.model_codes || [], row.code ? [row.code] : []).map((x) => String(x || '').toUpperCase().replace(/[^A-Z0-9]/g, '')) : [];
          if (rowCodes.length) {
            const base = String(code).toUpperCase().replace(/\/.*$/, '').replace(/[^A-Z0-9]/g, '');
            if (rowCodes.indexOf(base) < 0) {
              codeFamilyBad = true;
              try { dlog('code_name_mismatch', { read: String(code), name: t, rowCodes: rowCodes.slice(0, 4) }); } catch (e) {}
            }
          }
        }
      } catch (e) {}
      if (codeFamilyBad) { try { markUnsure('code', 'code_name'); } catch (e) {} }
      const codeBad = !!code && (!codeKnown(code) || codeFamilyBad);
      /* v10.150: كود مش في الكتالوج = تحذير واضح، مش حفظ صامت */
      if (codeBad) {
        mu.hidden = false;
        /* v10.342: بدل التحذير بس — اقتراح أقرب كود من الكتالوج بزرار «استخدمه» */
        const sug = (function () { try { return nearestCode(code) || ''; } catch (e) { return ''; } })();
        let sugName = '';
        if (sug) { try { const hit = modelFromCode(sug); sugName = (typeof hit === 'string' ? hit : ((hit && (hit.name || hit.model)) || '')) || ''; } catch (e) {} }
        mu.innerHTML = esc(T('codeUnknownNote', { c: code })) + (sug && sug.toUpperCase() !== code.toUpperCase()
          ? ' <button type="button" class="sugbtn" data-sug="' + esc(sug) + '">' + esc(T('useSug')) + ' <b dir="ltr">' + esc(sug) + '</b>' + (sugName ? ' — ' + esc(sugName) : '') + '</button>'
          : '');
        if (!mu.dataset.wired) {
          mu.dataset.wired = '1';
          mu.addEventListener('click', (ev) => {
            const b = ev.target.closest('.sugbtn');
            if (!b) return;
            const c = b.dataset.sug || '';
            const f = $('#fCode');
            if (f) { f.value = c; f.dispatchEvent(new Event('input', { bubbles: true })); }
            state.draft.code = c;
            try { haptic('snap'); } catch (e) {}
            try { refreshFields(); } catch (e) {}
            try { renderChips(); } catch (e) {}
          });
        }
        try { markUnsure('code', 'code_unknown'); } catch (e) {}
        try { const uh = $('#unsureHint'); if (uh) { uh.hidden = false; uh.textContent = T('unsureNote'); } } catch (e) {}
      }
      else { mu.hidden = !t || known; mu.textContent = T('modelUnknown'); }
    }
  }

  /* v10.480: تصحيح اللون بإيد المستخدم — زرار «صحّح» بيفتح اختيار اللون الموجود،
     والاختيار المختلف بيتحفظ بعلامة «مصحّح يدويًا» مع الاحتفاظ بالقراءة الأصلية. */
  function wireFixColour() {
    const b = $('#btnFixColour');
    if (!b || b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', () => {
      const el = $('#colourChips');
      if (el && !el.hidden && el.children.length) {
        try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
        el.classList.add('pickon');
        setTimeout(() => { try { el.classList.remove('pickon'); } catch (e) {} }, 2000);
      } else {
        const f = $('#fColour');
        if (f) { try { f.scrollIntoView({ block: 'center' }); f.focus(); } catch (e) {} }
      }
    });
  }
  function markColourFixed(was, now) {
    if (!was || !now) return;
    if (String(was).trim().toLowerCase() === String(now).trim().toLowerCase()) return;
    state.colourFixed = { read: was, fixed: now, at: Date.now() };
    try { cover('colour_fix', { read: was, fixed: now }); } catch (e) {}
  }
  function renderChips() {
    wireFixColour();
    renderSizeChips();
    renderColourChips();
    try { syncPickOnly(); } catch (e) {}
    const cc = $('#colourChips');
    if (cc && !cc.dataset.wired) {
      cc.dataset.wired = '1';
      cc.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-col]');
        if (!b) return;
        haptic('snap');
        /* v10.434: نخزّن القيمة القانونية، والاسم اللي على العلبة للعرض بس */
        const canon = colourCanon(b.dataset.col);
        try { cover('edit_colour', { picked: canon, label: b.dataset.col, was: state.draft.colour || '', edit: !!state.editId }); } catch (er) {}
        const wasRead = (state.colourFixed && state.colourFixed.read) || state.colourFromCodeVal || '';
        $('#fColour').value = canon;
        state.draft.colour = canon;
        markColourFixed(wasRead, canon);
        refreshFields();
      });
    }
    /* v10.296: كان كل refreshFields بيضيف listener جديد على نفس الزرار — عشرات الليسنرات
       بتتضارب فالشريحة تتشال بدل ما تتحدد. التسليك مرة واحدة بس. */
    const stBox = $('#storageChips');
    if (stBox && !stBox.dataset.wired) {
      stBox.dataset.wired = '1';
      stBox.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-st]');
        if (!b) return;
        haptic('snap');
        setDraftField('storage', state.draft.storage === b.dataset.st ? '' : b.dataset.st);
        refreshFields();
      });
    }
    const srInput = $('#fSR');
    if (srInput && !srInput.dataset.wired) {
      srInput.dataset.wired = '1';
      srInput.addEventListener('input', (e) => {
        const parts = String(e.target.value || '').split(/[|/,\s]+/).filter(Boolean);
        let st = '', rm = '';
        if (parts.length >= 2) { st = parts[0]; rm = parts[1]; }
        else if (parts.length === 1) { if (Number(parts[0]) < 32) rm = parts[0]; else st = parts[0]; }
        const ds = st.replace(/[^0-9]/g, ''), dr = rm.replace(/[^0-9]/g, '');
        if ((state.draft.storage || '') !== ds) setDraftField('storage', ds);
        if ((state.draft.ram || '') !== dr) setDraftField('ram', dr);
        refreshFields();
      });
      srInput.addEventListener('blur', () => refreshFields());
    }
    const rmBox = $('#ramChips');
    if (rmBox && !rmBox.dataset.wired) {
      rmBox.dataset.wired = '1';
      rmBox.addEventListener('click', (e) => {
        const b = e.target.closest('button[data-ram]');
        if (!b) return;
        haptic('snap');
        setDraftField('ram', state.draft.ram === b.dataset.ram ? '' : b.dataset.ram);
        refreshFields();
      });
    }
    const cols = sheetHeaders();
    /* v10.262: دي أسماء أعمدة الشيت — ليبلز مش أزرار، عشان مايبانش إن ليها ضغط */
    /* v10.489 (تصميم-٢٨/١٠): نص وصفي بفواصل — مش شيبس ولا أزرار */
    $('#sheetCols').innerHTML = '<span class="colplain">' + cols.map((c) => esc(c)).join(' · ') + '</span>';
    try { wireSearchOpen(); } catch (e) {}
  }

  /* ---------------- tabs ---------------- */
  /* v10.262: تنقّل سطح المكتب — كل عنصر بيوصل لشاشة موجودة، مفيش منطق جديد */
  function wireDesktopNav() {
    const nav = document.getElementById('dnav');
    if (!nav) return;
    const desk = () => { try { return window.matchMedia('(min-width:1024px)').matches; } catch (e) { return false; } };
    const host = () => document.getElementById('deskAdmin');
    const leaveDesk = () => {
      try { document.body.classList.remove('desk-mode'); } catch (e) {}
      const h = host(); if (h) { h.hidden = true; }
    };
    const go = (d) => {
      const mark = () => { nav.querySelectorAll('.dnav-i').forEach((b) => b.classList.toggle('on', b.dataset.d === d)); };
      try {
        if (d === 'send') { leaveDesk(); setTab('send'); mark(); return; }
        if (d === 'upload') { leaveDesk(); setTab('scan'); mark(); try { const fp = document.getElementById('btnPickMain'); if (fp) fp.focus(); } catch (e) {} return; }
        const v = (d === 'activity' || d === 'members' || d === 'reqs' || d === 'reports') ? d : 'reports';
        state.admin = state.admin || {};
        state.admin.view = v;
        if (!desk()) { setTab('team'); try { renderAdmin(); } catch (e) {} mark(); return; }
        /* سطح المكتب: نبني اللوحة وننقل #adminBody جوه المحتوى (نفس الـid فكل الروابط شغالة) */
        try { openAdminPage(); } catch (e) {}
        const ab = document.getElementById('adminBody');
        const h = host();
        if (ab && h) {
          h.hidden = false;
          h.appendChild(ab);
          document.body.classList.add('desk-mode');
          try { closeSettings(); } catch (e) {}
          state.admin.view = v;
          try { renderAdmin(); } catch (e) {}
        } else {
          setTab('team');
        }
        mark();
      } catch (e) {}
    };
    nav.querySelectorAll('.dnav-i').forEach((b) => b.addEventListener('click', () => go(b.dataset.d)));
    try {
      const vEl = document.getElementById('dnavVer'); if (vEl) vEl.textContent = APP_VERSION;
      /* v10.488: رقم النسخة ظاهر دايماً في القايمة (كان في شريط الديسكتوب بس) */
      try {
        let vm = document.getElementById('verMini');
        const host = document.getElementById('screen-list');
        if (!vm && host) {
          vm = document.createElement('div');
          vm.id = 'verMini'; vm.className = 'vermini';
          host.appendChild(vm);
        }
        if (vm) { try { renderSub(); } catch (e) { vm.textContent = ''; } }
      } catch (e) {}
      /* v10.483: تقرير التحديث — بعد ما التطبيق يقوم، مرة واحدة لكل نسخة */
      setTimeout(() => { try { updReportOnce(); } catch (e) {} }, 5000);
    } catch (e) {}
  }

  function setTab(name) {
    if (state.tab !== name) haptic('nav');
    state.tab = name;
    /* v10.358: شريط المعاينة جزء من الهيكل الثابت — يترسم مع كل تنقل، مش على «الفريق» بس */
    try { paintPreviewBar(); } catch (e) {}
    $$('.tab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    try { scheduleReqPoll(); } catch (e) {}
    $('#screen-scan').hidden = name !== 'scan';
    $('#screen-list').hidden = name !== 'list';
    $('#screen-send').hidden = name !== 'send';
    if ($('#screen-team')) $('#screen-team').hidden = name !== 'team';
    if ($('#screen-learn')) $('#screen-learn').hidden = name !== 'learn';
    if (name !== 'scan') { Scanner.stop(); stopWatchdogs(); stopGuide(); setTimeout(maybeApplyPending, 300); }
    if (name === 'list') renderList();
    if (name === 'send') renderSend();
    if (name === 'team') renderTeamScreen();
    window.scrollTo({ top: 0, behavior: 'instant' in window ? 'instant' : 'auto' });
  }

  /* ---------- v10.61: تنقل زي الآيفون — سحب للرجوع + سحب بين التابات (٣٧٥ بس) ---------- */
  (function dlGestures() {
    if (window.__dlGestures) return;
    window.__dlGestures = 1;
    const TABS = ['scan', 'list', 'team', 'send'];
    const narrow = () => window.innerWidth < 800;
    const rtl = () => (document.documentElement.getAttribute('dir') || 'rtl') === 'rtl';
    const host = () => document.querySelector('#main') || document.body;
    const openSheet = () => {
      const list = Array.from(document.querySelectorAll('.detail-modal, .sheet-modal')).filter(m => !m.hidden);
      return list.length ? list[list.length - 1] : null;
    };
    const horizBlock = (t) => {
      for (let n = t; n && n !== document.body; n = n.parentElement) {
        if (n.matches && n.matches('input,textarea,select,[data-nodrag]')) return true;
        const cs = n.nodeType === 1 ? getComputedStyle(n) : null;
        if (cs && /(auto|scroll)/.test(cs.overflowX) && n.scrollWidth > n.clientWidth + 4) return true;
      }
      return false;
    };
    let sx = 0, sy = 0, dx = 0, dy = 0, mode = '', el = null, live = false, backDir = 1;
    const reset = () => { if (el) { el.style.transition = 'transform 180ms cubic-bezier(.22,.61,.36,1)'; el.style.transform = ''; el.style.opacity = ''; setTimeout(() => { if (el) { el.style.transition = ''; } }, 200); } el = null; mode = ''; live = false; };

    document.addEventListener('touchstart', (e) => {
      if (!narrow() || e.touches.length !== 1) { mode = ''; return; }
      const t = e.touches[0];
      sx = t.clientX; sy = t.clientY; dx = 0; dy = 0; live = false; el = null; mode = '';
      if (horizBlock(e.target)) return;
      const sheet = openSheet();
      const edge = rtl() ? (window.innerWidth - sx) : sx;
      if (sheet) { mode = 'sheet'; el = sheet; return; }
      /* v10.91: في العربي الرجوع من الحافة اليمين لليسار (backDir=-1) */
      if (edge < 26) { mode = 'back'; backDir = rtl() ? -1 : 1; el = host(); return; }
      mode = 'tab'; el = host();
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!mode || e.touches.length !== 1) return;
      const t = e.touches[0];
      dx = t.clientX - sx; dy = t.clientY - sy;
      if (!live) {
        if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
        /* v10.92: الإيماءة الأفقية بس هي اللي تتحسب — لازم |dx| > |dy| * 1.5 */
        if (Math.abs(dx) < Math.abs(dy) * 1.5) { mode = ''; return; }
        live = true;
        if (el) el.style.transition = 'none';
      }
      if (!el) return;
      const shift = mode === 'sheet' ? Math.max(0, dy) : dx;
      if (mode === 'sheet') { el.style.transform = 'translate3d(0,' + shift + 'px,0)'; return; }
      const w = window.innerWidth || 375;
      const damp = 1 - Math.min(Math.abs(shift) / (w * 2.4), 0.35);
      el.style.transform = 'translate3d(' + (shift * damp) + 'px,0,0)';
      if (mode === 'back') el.style.opacity = String(1 - Math.min(Math.abs(shift) / (w * 2), 0.25));
    }, { passive: true });

    document.addEventListener('touchend', () => {
      if (!mode) return;
      const w = window.innerWidth || 375;
      const done = Math.abs(mode === 'sheet' ? dy : dx) > Math.min(90, w * 0.28);
      const m = mode, d = dx;
      if (m === 'sheet') {
        if (done && el) {
          el.style.transition = 'transform 200ms ease-out';
          el.style.transform = 'translate3d(0,' + (el.getBoundingClientRect().height + 40) + 'px,0)';
          setTimeout(() => { const s = el; s.style.transition = ''; s.style.transform = ''; s.hidden = true; try { lockBody(false); } catch (e) {} }, 200);
          mode = ''; el = null; return;
        }
        reset(); return;
      }
      if (!live) { reset(); return; }
      if (!done) { reset(); return; }
      if (m === 'back') {
        if (dx * backDir <= 0) { reset(); return; }   /* سحب في الاتجاه الغلط = مش رجوع */
        if (el) { el.style.transition = 'transform 180ms ease-out'; el.style.transform = 'translate3d(' + (backDir < 0 ? -w : w) + 'px,0,0)'; el.style.opacity = '0.6'; }
        setTimeout(() => {
          if (el) { el.style.transition = ''; el.style.transform = ''; el.style.opacity = ''; }
          el = null;
          let blocked = false;
          try { blocked = (typeof hasUnsaved === 'function') && hasUnsaved(); } catch (e) {}
          if (blocked && !window.confirm(T('pvUnsaved'))) return;
          if (history.state && history.length > 1) history.back();
          else setTab('scan');
        }, 180);
        mode = ''; live = false;
        return;
      }
      /* تبديل تاب */
      const i = TABS.indexOf(state.tab);
      /* v10.91: في العربي التاب اللي على اليمين هو اللي بييجي بالسحب لليسار */
      const nextIdx = rtl() ? (d < 0 ? i - 1 : i + 1) : (d < 0 ? i + 1 : i - 1);
      reset();
      if (nextIdx < 0 || nextIdx >= TABS.length) return;
      const target = TABS[nextIdx];
      setTab(target);
      const scr = document.getElementById('screen-' + target);
      if (scr) {
        const cls = d < 0 ? 'dl-in-next' : 'dl-in-prev';
        scr.classList.add(cls);
        setTimeout(() => scr.classList.remove(cls), 260);
      }
      mode = ''; live = false;
    }, { passive: true });
  })();

  /* ---------------- scan / draft ---------------- */
  let hintTimer = 0, darkTimer = 0, chipTaps = 0, chipTapTimer = 0, debugOpen = false;

  function showHint(text, kind) {
    const el = $('#camHint');
    el.textContent = text;
    el.className = 'camhint' + (kind === 'info' ? ' info' : '');
    el.hidden = false;
  }
  function clearHint() {
    const el = $('#camHint');
    el.hidden = true;
    el.textContent = '';
  }
  function stopWatchdogs() {
    if (hintTimer) { clearTimeout(hintTimer); hintTimer = 0; }
    if (darkTimer) { clearInterval(darkTimer); darkTimer = 0; }
  }
  function refreshDebug() {
    if (!debugOpen) return;
    const d = Scanner.debug();
    $('#camDebug').textContent = [
      'active=' + d.active + '  frames=' + d.frames + '  ms/frame=' + d.lastMs,
      'video=' + (d.videoRes || '-') + '  track=' + (d.track || '-'),
      'zxing=' + d.zxing + '  native=' + d.native + '  torch=' + d.torch + '/' + d.torchOn,
      'hit=' + (d.hit || '-') + '  dark=' + d.dark + '  err=' + (d.error || '-')
    ].join('\n');
    $('#camDebug').hidden = false;
  }
  function startWatchdogs() {
    stopWatchdogs();
    hintTimer = setTimeout(() => {
      if (Scanner.isActive() && !state.draft.imei1) showHint(T('hintNoRead'));
    }, 10000);
    darkTimer = setInterval(() => {
      if (!Scanner.isActive()) return;
      refreshDebug();
      if (Scanner.debug().dark) showHint(T('hintDark'));
    }, 1600);
  }

  /* v10.193: أرقام الواجهة عربي-هندي — والقيمة المخزنة تفضل لاتينية دايمًا */
  const AR_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];
  function toLatinDigits(v) {
    return String(v == null ? '' : v).replace(/[٠-٩]/g, (c) => String(AR_DIGITS.indexOf(c)))
      .replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x06F0));
  }
  function toArabicDigits(v) {
    /* v10.312: الأرقام لاتينية — التحويل بقى بلا أثر */
    return String(v == null ? '' : v);
  }
  function isArUI() { try { return I18N && I18N.lang === 'ar'; } catch (e) { return true; } }
  const NUMERIC_FIELDS = { imei1: 1, imei2: 1, storage: 1, ram: 1, barcode: 1 };
  /* v10.230: الأرقام التعريفية (IMEI/سيريال/باركود/كود) تفضل لاتينية LTR دايمًا،
     والحسابات (مساحة/رام) هي الوحيدة اللي تتعرض عربي-هندي في الواجهة العربية. */
  const LATIN_FIELDS = { imei1: 1, imei2: 1, barcode: 1, serial: 1, code: 1 };

  const FIELD_IDS = { code: '#fCode', name: '#fName', imei1: '#fImei1', imei2: '#fImei2', serial: '#fSerial', storage: '#fStorage', ram: '#fRam', colour: '#fColour', barcode: '#fBarcode' };

  /* v10.201: مسودة تلقائية — البيانات متضيعش لو التاب اتقفل أو الصفحة اتعملت reload */
  const DRAFT_KEY = 'dl.draft';
  let draftT = 0;
  function draftEmpty(d) {
    return !d || !Object.keys(FIELD_IDS).some((k) => String((d || {})[k] || '').trim());
  }
  function draftAutosave() {
    clearTimeout(draftT);
    draftT = setTimeout(() => {
      try {
        if (state.editId || draftEmpty(state.draft)) localStorage.removeItem(DRAFT_KEY);
        else localStorage.setItem(DRAFT_KEY, JSON.stringify(state.draft));
      } catch (e) {}
    }, 300);
  }
  function draftClear() { try { clearTimeout(draftT); localStorage.removeItem(DRAFT_KEY); } catch (e) {} }
  function draftRestore() {
    try {
      const raw = localStorage.getItem(DRAFT_KEY);
      if (!raw) return false;
      const d = JSON.parse(raw) || {};
      if (draftEmpty(d)) { localStorage.removeItem(DRAFT_KEY); return false; }
      Object.keys(FIELD_IDS).forEach((k) => {
        if (d[k] === undefined) return;
        state.draft[k] = d[k];
        const el = $(FIELD_IDS[k]);
        if (el) el.value = d[k];
      });
      refreshFields();
      /* v10.245: التنبيه مرة واحدة وبس، وفي أول ثواني الفتح — مش وقت الحفظ أو الإرسال */
      try {
        const firstMs = Number(sessionStorage.getItem('dl.draftToastAt') || 0);
        const fresh = !firstMs || (Date.now() - firstMs) > 6 * 60 * 60 * 1000;
        if (fresh && !saveBusy && !state.editId && (Date.now() - bootAt) < 12000) {
          sessionStorage.setItem('dl.draftToastAt', String(Date.now()));
          toast(T('draftBack'));
        }
      } catch (e) {}
      return true;
    } catch (e) { return false; }
  }
  function bindInputs() {
    Object.keys(FIELD_IDS).forEach(k => {
      const el = $(FIELD_IDS[k]);
      el.addEventListener('input', () => {
        let v = toLatinDigits(el.value);
        /* v10.201: منقصّش رقم الإيمي أبدًا — بنقبل اللي بيكتبه وبنرفضه بالرسالة لو طوله غلط */
        if (k === 'imei1' || k === 'imei2') v = v.replace(/[^\d]/g, '').slice(0, 20);
        if (k === 'storage' || k === 'ram') v = v.replace(/[^\d]/g, '').slice(0, 4);
        if (el.value !== v) el.value = v;
        state.draft[k] = v;
        draftAutosave();
        if (k === 'code' || k === 'name') updateSuggestion();
        if (k === 'code' || k === 'barcode') { clearTimeout(state.knowT); state.knowT = setTimeout(() => { applyKnowledge(); }, 350); }
        /* v10.267: تحذير «متسجل قبل كده» يتشال فورًا لما الرقم يتغير */
        if (k === 'imei1' || k === 'imei2') { try { hideDupWarn(); } catch (e) {} }
        refreshFields();
      });
      el.addEventListener('blur', () => { if (k === 'storage' || k === 'ram') state.draft[k] = el.value; });
    });
  }

  // سيريال فيه حروف/أرقام محتمل تتبادل (I/1، O/0، J/I) → «مش متأكد»
  function serialAmbiguous(v) {
    const t = String(v || '').toUpperCase();
    if (!t) return false;
    return /[IOJ]/.test(t) || /[A-Z][0-9]{2,}|[0-9]{2,}[A-Z]/.test(t);
  }

  function setDraftField(k, v) {
    state.forceDup = false;
    state.draft[k] = v;
    const el = $(FIELD_IDS[k]);
    /* v10.193: العرض عربي-هندي في الواجهة العربية، والقيمة المخزنة لاتينية */
    const show = (isArUI() && NUMERIC_FIELDS[k] && !LATIN_FIELDS[k]) ? toArabicDigits(v) : v;
    if (el && el.value !== show && document.activeElement !== el) el.value = show;
  }

  function isIphone() {
    const d = state.draft;
    return /iphone|ipad|apple/i.test((d.name || '') + ' ' + (d.code || ''));
  }

  function buildSectionCards() {
    const holder = $('.card.fields');
    if (!holder || holder.dataset.split === '1') return;
    const pick = (f) => holder.querySelector('.field[data-f="' + f + '"]');
    const groups = [
      { title: T('secDevice'), items: ['code', 'name', 'colour'], chips: ['colourChips'] },
      { title: T('secNumbers'), items: ['imei1', 'imei2', 'serial', 'barcode'], chips: [] },
      { title: T('secSpecs'), items: ['storage', 'ram'], chips: ['storageChips', 'ramChips'] }
    ];
    const parent = holder.parentNode;
    holder.dataset.split = '1';
    groups.forEach(g => {
      const card = document.createElement('div');
      card.className = 'card fields sectioncard';
      const t = document.createElement('div');
      t.className = 'card-title';
      t.textContent = g.title;
      card.appendChild(t);
      g.items.forEach(f => { const el = pick(f); if (el) card.appendChild(el); });
      g.chips.forEach(id => { const el = document.getElementById(id); if (el) card.appendChild(el); });
      parent.insertBefore(card, holder);
    });
    const first = parent.querySelector('.sectioncard');
    while (holder.firstChild) first.appendChild(holder.firstChild);
    holder.remove();
  }

  /* الكاميرا بقت شاشة لوحدها: on = مقفولة (الرئيسية)، off = شاشة الكاميرا مفتوحة */
  function setCamCollapsed(on) {
    state.camCollapsed = !!on;
    const sc = $('#camScreen');
    if (sc) sc.hidden = !!on;
    document.body.classList.toggle('camfull-open', !on && !!sc);
  }

  function openCamScreen() {
    setCamCollapsed(false);
    /* v10.254: تسخين محرك الـOCR عند فتح الشاشة — مش مع أول قراءة */
    try {
      if (window.OCR && typeof OCR.warm === 'function' && !window.__ocrWarm) {
        window.__ocrWarm = true;
        const t0 = Date.now();
        Promise.resolve(OCR.warm()).then(() => { try { logEvent('ocr_warm', { ms: Date.now() - t0 }); } catch (e) {} })
          .catch(() => { try { logEvent('ocr_warm_fail', { ms: Date.now() - t0 }); } catch (e) {} });
      }
    } catch (e) {}
    try { tkLoad(); tkWire(); tkShow(true); } catch (e) {}
    if (!Scanner.isActive() && state.camAllowed === true) { const b = $('#btnStart'); if (b) b.click(); }
    /* v10.184: الشاشة تفضل مفتوحة حتى لو الإذن مرفوض — رسالة واضحة مش ضغطة ضايعة */
    setTimeout(() => {
      if (Scanner.isActive()) return;
      try {
        setCamCollapsed(false);
        const st = $('#btnStart');
        if (st) { st.hidden = false; const sp = st.querySelector('span'); if (sp) sp.textContent = T('camRetry'); }
        if (camReallyUnavailable()) showCamFallback();
        if (!state.camFailShown) {
          state.camFailShown = true;
          const el = $('#camState');
          if (el && !Scanner.isActive()) { el.className = 'chip'; el.textContent = T('camDeniedShort'); }
          showHint(T('camDenied'), 'warn');
          /* v10.337: رسالة واضحة بالخطوات بدل هينت صغير — الإذن لازم يتفتح من إعدادات المتصفح */
          try { toast(T('camDeniedSteps'), true); } catch (e) {}
        }
      } catch (e) {}
    }, 900);
  }

  function closeCamScreen() {
    if (Scanner.isActive()) { const b = $('#btnStart'); if (b) b.click(); return; }
    setCamCollapsed(true);
  }

  /* ===== v10.99: شيت المراجعة جوه شاشة الكاميرا ===== */
  let sheetIsOpen = false;
  function moveFormTo(sel) {
    const f = $('#scanForm'), a = $('#reviewActions'), t = $(sel);
    if (!f || !a || !t) return false;
    t.appendChild(f);
    if (sel === '#sheetBody' && $('#rvFoot')) $('#rvFoot').appendChild(a);
    else t.appendChild(a);
    return true;
  }
  function updateCounts() {
    /* العدّاد بيحسب الحقول اللي حالتها خضراء (متأكد) بس.
       الحقل البرتقالي «مش متأكد» مش محسوب — لسه محتاج تأكيد. */
    const d = state.draft;
    /* v10.523q: العدّاد كان بيقرا كلاسات الـDOM، فلو الكلاس اتأخر أو الاسم اتكتب قبل الرسم
       يبان «0 من 5» وفيه اسم وسعة. بقى بيقرا القيم نفسها من الدرافت. */
    let done = 0;
    const has = (k) => String((d && d[k]) || '').trim().length > 0 && !(state.unsure && state.unsure[k]);
    ['name', 'imei1', 'imei2', 'serial'].forEach((k) => { if (has(k)) done++; });
    if ((String(d.storage || '').trim() || String(d.ram || '').trim()) && !(state.unsure && (state.unsure.storage || state.unsure.ram))) done++;
    /* v10.350: LRM عشان الترتيب ميتقلبش في RTL («5 من 0») */
    const txt = '\u200e' + num(done) + ' ' + T('rvOf') + ' ' + num(5);
    const b = $('#progBadge');
    if (b) { b.textContent = txt; b.classList.toggle('full', done === 5); }
    const rc = $('#rvCount');
    if (rc) {
      /* v10.349: البادج بقى مكتوب جنبه إنه عدّاد حقول — «٠ من ٥» لوحدها مبهمة */
      rc.textContent = T('fieldsDone') + ' ' + txt;
      rc.title = T('rvCountTip');
      rc.setAttribute('aria-label', T('rvCountTip'));
      rc.classList.toggle('full', done === 5);
    }
    const anyInput = !!(d.code || d.name || d.serial || d.imei1 || d.imei2 || d.barcode);
    document.body.classList.toggle('has-draft', anyInput || !!state.editId);
  }
  function focusFirstMissing() {
    const body = $('#sheetBody');
    if (!body) return;
    const fields = [].slice.call(body.querySelectorAll('.field')).filter((f) => !f.closest('.dbody'));
    const target = fields.find((f) => !f.classList.contains('filled') || f.classList.contains('unsure') || f.classList.contains('bad'));
    const el = target || $('#btnSave');
    if (!el) return;
    try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
    el.classList.add('rvfocus');
    setTimeout(() => el.classList.remove('rvfocus'), 1500);
  }
  /* ارتفاع الفوتر الحقيقي → بادينج سفلي لمنطقة السكرول، عشان «تفاصيل» وآخر عنصر يوصلوا كاملين */
  function rvSyncFootPad() {
    const card = $('#rvCard');
    const foot = $('#rvFoot');
    if (!card || !foot) return;
    const h = Math.max(0, Math.round(foot.getBoundingClientRect().height));
    if (h) card.style.setProperty('--rvfoot-h', h + 'px');
  }


  /* v10.343: طبقة المراجعة — كل حقل «مش متأكد» جنبه صورة الجزء المقروء، والضغط عليها بيكبّرها */
  let _zOv = null;
  function _cropSrc() { const im = $('#cropImg'); return (im && im.getAttribute('src')) || ''; }
  function _regionCss(el, src, r, W, H, zoom) {
    if (!el) return;
    el.style.backgroundImage = 'url("' + src + '")';
    el.style.backgroundRepeat = 'no-repeat';
    const w = Math.max(1, r.w), h = Math.max(1, r.h);
    el.style.backgroundSize = ((W / w) * 100 * zoom).toFixed(3) + '% ' + ((H / h) * 100 * zoom).toFixed(3) + '%';
    const px = W > w ? (r.x / (W - w)) * 100 : 50;
    const py = H > h ? (r.y / (H - h)) * 100 : 50;
    el.style.backgroundPosition = px.toFixed(3) + '% ' + py.toFixed(3) + '%';
  }
  function openZoomFor(key) {
    const src = _cropSrc();
    const im = $('#cropImg');
    if (!src || !im || !im.naturalWidth) { try { toast(T('zoomNoImg'), true); } catch (e) {} return; }
    const W = im.naturalWidth, H = im.naturalHeight;
    const sel = (typeof cropState !== 'undefined' && cropState && cropState.sel) ? cropState.sel : { x: W * 0.05, y: H * 0.3, w: W * 0.9, h: H * 0.4 };
    if (!_zOv) {
      const ov = document.createElement('div');
      ov.className = 'zov';
      ov.hidden = true;
      ov.innerHTML = '<div class="zovhead"><b id="zovTitle"></b><button class="zclose" type="button" id="zovX">✕</button></div>'
        + '<div class="zimgwrap" id="zovWrap"><div class="zimg" id="zovImg"></div></div>'
        + '<div class="zbar"><button type="button" id="zovOk"></button><button type="button" class="zclose" id="zovEdit"></button></div>';
      document.body.appendChild(ov);
      _zOv = ov;
      ov.addEventListener('click', (e) => { if (e.target === ov) ov.hidden = true; });
      ov.querySelector('#zovX').addEventListener('click', () => { ov.hidden = true; });
      let z = 1;
      const wrap = ov.querySelector('#zovWrap');
      wrap.addEventListener('click', () => {
        z = z > 1 ? 1 : 2.4;
        /* v10.376: التكبير بيكبّر الصندوق نفسه عشان السحب يتحرك جواه (مش transform) */
        try {
          const im = ov.querySelector('#zovImg');
          im.style.width = (z * 100) + '%';
          im.style.height = (z * 100) + '%';
          _regionCss(im, ov.dataset.src, JSON.parse(ov.dataset.r), Number(ov.dataset.W), Number(ov.dataset.H), 1);
          wrap.scrollLeft = z > 1 ? (im.offsetWidth - wrap.clientWidth) / 2 : 0;
          wrap.scrollTop = z > 1 ? (im.offsetHeight - wrap.clientHeight) / 2 : 0;
        } catch (e) {}
      });
      ov.querySelector('#zovOk').addEventListener('click', () => {
        const k = ov.dataset.key || '';
        if (k) { state.unsure = state.unsure || {}; state.unsure[k] = false; }
        ov.hidden = true;
        try { refreshFields(); } catch (e) {}
        try { renderChips(); } catch (e) {}
        try { haptic('ok'); } catch (e) {}
      });
      ov.querySelector('#zovEdit').addEventListener('click', () => {
        ov.hidden = true;
        const f = $(FIELD_IDS[ov.dataset.key] || '');
        if (f) { try { f.focus(); f.select && f.select(); } catch (e) {} }
      });
    }
    _zOv.dataset.src = src; _zOv.dataset.r = JSON.stringify(sel);
    _zOv.dataset.W = W; _zOv.dataset.H = H; _zOv.dataset.key = key || '';
    _zOv.querySelector('#zovTitle').textContent = T('zoomTitle');
    _zOv.querySelector('#zovOk').textContent = T('zoomOk');
    _zOv.querySelector('#zovEdit').textContent = T('zoomEdit');
    const _zi = _zOv.querySelector('#zovImg');
    try { _zi.style.width = '100%'; _zi.style.height = '100%'; } catch (e) {}
    _regionCss(_zi, src, sel, W, H, 1);
    _zOv.hidden = false;
  }
  function wireZoomThumbs() {
    const src = _cropSrc();
    const im = $('#cropImg');
    if (!src || !im || !im.naturalWidth) return;
    const W = im.naturalWidth, H = im.naturalHeight;
    const sel = (typeof cropState !== 'undefined' && cropState && cropState.sel) ? cropState.sel : null;
    Object.keys(FIELD_IDS).forEach((k) => {
      const f = $(FIELD_IDS[k]);
      if (!f) return;
      const wrap = f.closest('.field');
      if (!wrap) return;
      const unsure = wrap.classList.contains('unsure') || wrap.classList.contains('bad');
      let b = wrap.querySelector('.zthumb');
      if (!unsure) { if (b) b.remove(); return; }
      if (!b) {
        b = document.createElement('button');
        b.type = 'button'; b.className = 'zthumb';
        b.innerHTML = '<i></i>';
        b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); openZoomFor(k); });
        wrap.appendChild(b);
      }
      try { _regionCss(b.querySelector('i'), src, sel || { x: W * 0.05, y: H * 0.3, w: W * 0.9, h: H * 0.4 }, W, H, 1); } catch (e) {}
    });
  }
  function openReviewSheet() {
    const sheet = $('#reviewSheet');
    if (!sheet) return;
    /* الشيت جوه شاشة الكاميرا — لازم الشاشة تبان مهما كانت الحالة */
    const scEl = $('#camScreen');
    if (state.camCollapsed || (scEl && scEl.hidden)) {
      state.camCollapsed = false;
      if (scEl) scEl.hidden = false;
      document.body.classList.add('camfull-open');
    }
    if (!moveFormTo('#sheetBody')) return;
    sheet.hidden = false;
    sheetIsOpen = true;
    try { batchPaint(); } catch (e) {}
    document.body.classList.add('rv-open');
    try { wireZoomThumbs(); } catch (e) {}
    rvSyncFootPad();
    updateCounts();
    setTimeout(focusFirstMissing, 280);
  }
  function closeReviewSheet() {
    const sheet = $('#reviewSheet');
    if (!sheet || sheet.hidden) { sheetIsOpen = false; return; }
    sheet.hidden = true;
    sheetIsOpen = false;
    document.body.classList.remove('rv-open');
    moveFormTo('#scanFormHolder');
  }
  function afterSaveFlow() {
    closeReviewSheet();
    setCamCollapsed(!repeatOn());
    if (!state.camCollapsed) retakePhoto();
  }

  /* IMEI بيتعرض مجموعات ٦/٦/٣ بخط أحادي وهو مش في وضع الكتابة */
  function imeiGrouped(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (d.length !== 15) return '';
    return d.slice(0, 6) + ' ' + d.slice(6, 12) + ' ' + d.slice(12);
  }
  function paintImei() {
    ['imei1', 'imei2'].forEach((k) => {
      const el = $(FIELD_IDS[k]);
      if (!el || document.activeElement === el) return;
      const raw = state.draft[k] || '';
      const want = imeiGrouped(raw) || raw;
      if (el.value !== want) el.value = want;
    });
    /* v10.193: عرض الأرقام عربي-هندي في الواجهة العربية — من غير ما نلمس القيمة المخزنة */
    try {
      if (isArUI()) {
        Object.keys(NUMERIC_FIELDS).forEach((k) => {
          if (LATIN_FIELDS[k]) return;
          const el = FIELD_IDS[k] ? $(FIELD_IDS[k]) : null;
          if (!el || document.activeElement === el) return;
          const ar = toArabicDigits(state.draft[k] || '');
          if (el.value !== ar) el.value = ar;
        });
      }
    } catch (e) {}
  }

  function refreshFields() {
    /* v10.301: الكود من الكتالوج لو القراءة ما جابتش كود — الكتالوج ممكن يوصل بعد القراءة،
       فالملء بيحصل هنا كمان (بس لو الخانة فاضية، عشان ما نغطّاش على كود كتبه المستخدم) */
    try {
      const dd = state.draft || {};
      if ((!dd.code || !codeKnown(dd.code)) && dd.name && document.activeElement !== $('#fCode')) {
        const cm = catalogFind(dd.name);
        const codes = (cm && (cm.model_codes || (cm.code ? [cm.code] : []))) || [];
        const uniq = codes.map((x) => String(x).toUpperCase()).filter((x, i, a) => a.indexOf(x) === i);
        if (uniq.length === 1) {
          dd.code = uniq[0];
          const elC = $('#fCode'); if (elC) elC.value = uniq[0];
          state.unsure = state.unsure || {};
          state.unsure.code = false;
        }
      }
    } catch (e) {}
    /* v10.523c: الكود معروف والاسم فاضي → الاسم من الكتالوج. الكود هو المعرّف، والاسم مش تخمين
       لكنه مش مقروء من العلبة — فبيتعلّم كمصدر «الكتالوج» وبيتسجل. */
    try {
      const dd2 = state.draft || {};
      if (dd2.code && !dd2.name && codeKnown(dd2.code)) {
        const hit = modelFromCode(dd2.code);
        const nm = hit ? (typeof hit === 'string' ? hit : (hit.name || hit.model || '')) : '';
        if (nm) {
          state.draft.name = nm;
          const elN = $('#fName'); if (elN && document.activeElement !== elN) elN.value = nm;
          state.learnSrc = state.learnSrc || {};
          state.learnSrc.name = 'catalogue';
          try { dlog('name_from_code', { code: String(dd2.code), name: nm }); } catch (e) {}
        }
      }
    } catch (e) {}
    fixAppleSerial();
    /* v10.193: مزامنة عرض الأرقام مع الحالة */
    try {
      if (isArUI()) {
        Object.keys(NUMERIC_FIELDS).forEach((k) => {
          if (LATIN_FIELDS[k]) return;
          const el = FIELD_IDS[k] ? $(FIELD_IDS[k]) : null;
          if (!el || document.activeElement === el) return;
          const ar = toArabicDigits(state.draft[k] || '');
          if (el.value !== ar) el.value = ar;
        });
      }
    } catch (e) {}
    const d = state.draft;
    if (d.serial) {
      state.unsure = state.unsure || {};
      state.unsure.serial = serialAmbiguous(d.serial);
    }
    /* v10.478: الباركود برقم تحقق غلط = «مش مظبوط» — ومش بيتبعت للسيرفر */
    if (d.barcode) {
      state.unsure = state.unsure || {};
      state.unsure.barcode = !eanOk(d.barcode);
    }
    if (isIphone()) { if (d.ram) { d.ram = ''; const rf = $('#fRam'); if (rf) rf.value = ''; } }
    d.sr = [d.storage, d.ram].filter(Boolean).join('|');
    /* v10.296: خانة واحدة «المساحة|الرام» زي شيت الإكسل */
    const srEl = $('#fSR');
    if (srEl && document.activeElement !== srEl) {
      const want = d.sr || '';
      if (srEl.value !== want) srEl.value = want;
    }
    const ramF = $('#ramField'), ramC = $('#ramChips');
    if (ramF) ramF.hidden = isIphone();
    if (ramC) ramC.hidden = isIphone();
    const iph = isIphone();
    const ramIn = $('#fRam');
    /* v10.307: الخانة القديمة للرام ما ترجعش تظهر — الخانة الواحدة #fSR هي اللي بتعرض */
    if (ramIn) ramIn.hidden = true;
    const srSlash = document.querySelector('.srslash');
    if (srSlash) srSlash.hidden = true;
    const lSR = $('#lSR');
    if (lSR) lSR.textContent = iph ? T('lStorage') : T('lSR');
    renderSizeChips();
    renderColourChips();
    const nb = brandOfName(d.name);
    if (nb) state.brandSel = nb;
    renderCamChips();
    if (!$('#nameSheet').hidden) renderNameSheet();
    let _anyUnsure = false;   /* v10.342: فيه حقل «مش متأكد»؟ → سطر صغير يشرح معناها */
    Object.keys(FIELD_IDS).forEach(k => {
      const wrap = $(FIELD_IDS[k]).closest('.field');
      const ok = wrap.querySelector('[data-ok]');
      let filled = !!d[k];
      if (k === 'imei1' && d[k] && !luhn(d[k])) filled = false;
      if (k === 'imei2' && d[k] && !luhn(d[k])) filled = false;
      const serialUnsure = k === 'serial' && !!d[k] && serialAmbiguous(d[k]);
      if (k === 'storage' || k === 'ram') return;   /* صف واحد للاتنين — بيتحسب تحت */
      wrap.classList.toggle('filled', !!d[k]);
      wrap.classList.toggle('bad', k.indexOf('imei') === 0 && !!d[k] && !luhn(d[k]));
      wrap.classList.toggle('unsure', serialUnsure);
      if (serialUnsure || (k.indexOf('imei') === 0 && !!d[k] && !luhn(d[k]))) _anyUnsure = true;
      if (ok) ok.hidden = !filled || serialUnsure;
    });
    try { const uh = $('#unsureHint'); if (uh) { uh.hidden = !_anyUnsure; uh.textContent = _anyUnsure ? T('unsureNote') : ''; } } catch (e) {}
    /* صف المساحة والرام: حالة واحدة، والتحقق على نسخ الموديل */
    const srF = $('#srField');
    if (srF) {
      const hasSR = !!(d.storage || d.ram);
      const chk = srCheck(d);
      const badSR = !!(hasSR && chk && !chk.ok);
      if (badSR) _anyUnsure = true;
      srF.classList.toggle('filled', hasSR);
      srF.classList.toggle('unsure', badSR);
      const srOk = srF.querySelector('[data-ok]');
      if (srOk) srOk.hidden = !hasSR || badSR;
      const hint = $('#srHint');
      if (hint) {
        hint.hidden = !badSR;
        if (badSR) {
          const want = [chk.fixSt, chk.fixRm].filter(Boolean).map((x) => num(x)).join(' / ');
          hint.innerHTML = esc(T('srWrong')) + ' <b id="srFix" role="button" tabindex="0">' + esc(want) + '</b>';
          const fx = $('#srFix');
          if (fx) fx.addEventListener('click', () => {
            if (chk.fixSt) setDraftField('storage', chk.fixSt);
            if (chk.fixRm) setDraftField('ram', chk.fixRm);
            refreshFields();
          });
        }
      }
    }
    const done = [d.code || d.name, d.imei1 && luhn(d.imei1) ? d.imei1 : '', d.imei2 && luhn(d.imei2) ? d.imei2 : ''].filter(Boolean).length;
    $('#progTxt').textContent = T('progress', { n: num(done) });
    $('#progBar').style.width = Math.round((done / 3) * 100) + '%';
    $$('#progDots i').forEach((el, i) => el.classList.toggle('on', i < done));
    updateCounts();

    /* v10.50: رسالة واضحة تحت الحقل نفسه */
    const fieldHint = (id, msg) => { const el = $(id); if (!el) return; el.hidden = !msg; el.textContent = msg || ''; };
    const clean1 = String(d.imei1 || '').replace(/\D/g, '');
    const clean2 = String(d.imei2 || '').replace(/\D/g, '');
    if (!clean1) fieldHint('#hImei1', '');
    else if (clean1.length !== 15) fieldHint('#hImei1', T('hintImeiLen', { n: num(clean1.length) }));
    else if (!luhn(clean1)) fieldHint('#hImei1', T('hintImeiBad'));
    else fieldHint('#hImei1', '');
    if (!clean2) fieldHint('#hImei2', '');
    else if (clean1 && clean2 === clean1) fieldHint('#hImei2', T('hintSameImei'));
    else if (clean2.length !== 15) fieldHint('#hImei2', T('hintImeiLen', { n: num(clean2.length) }));
    else if (!luhn(clean2)) fieldHint('#hImei2', T('hintImeiBad'));
    else fieldHint('#hImei2', '');
    fieldHint('#hName', modelHint(d.name));

    const hasImei = !!d.imei1 && luhn(d.imei1);
    const serialOnly = !d.imei1 && !d.imei2 && !!d.serial;
    const canSave = !!(d.code || d.name || d.serial) && (hasImei || serialOnly) && (!d.imei2 || luhn(d.imei2));
    const anyInput = !!(d.code || d.name || d.serial || d.imei1 || d.imei2 || d.barcode);
    /* v10.341: زرار الحفظ ميقفش مفعّل وIMEI ناقص/غلط — الحالة المرئية تقول الحقيقة */
    const _dl = (v) => String(v || '').replace(/\D/g, '').length;
    const _imeiBad1 = !!d.imei1 && (_dl(d.imei1) !== 15 || !luhn(d.imei1));
    const _imeiBad2 = !!d.imei2 && (_dl(d.imei2) !== 15 || !luhn(d.imei2));
    $('#btnSave').disabled = !anyInput || _imeiBad1 || _imeiBad2 || !!state.dupBlock;
    /* v10.245: سطر بيقول الناقص قبل ما يدوس حفظ — الزرار المقفول مش بيقول حاجة لوحده */
    try {
      const sh = $('#saveHint');
      if (sh) {
        let msg = '';
        if (!anyInput) msg = T('needEmpty');
        else if (_imeiBad1) msg = _dl(d.imei1) !== 15 ? T('hintImeiLen', { n: num(_dl(d.imei1)) }) : T('hintImeiBad');
        else if (_imeiBad2) msg = _dl(d.imei2) !== 15 ? T('hintImeiLen', { n: num(_dl(d.imei2)) }) : T('hintImeiBad');
        else {
          const miss = [];
          if (!d.code && !d.name && !d.serial) miss.push(T('needName'));
          if (!serialOnly && !hasImei) miss.push(T('needImei'));
          if (miss.length) msg = T('needPrefix') + ' ' + miss.join(' · ');
          else if (!String(d.colour || '').trim()) msg = T('needColour');
        }
        sh.hidden = !msg;
        sh.textContent = msg;
        sh.className = 'savehint' + (msg && anyInput && !canSave ? ' bad' : '');
      }
    } catch (e) {}
    paintImei();
    maybeTacFill();
    maybeCodeFill();
    const note = $('#imei2Note');
    if (note) {
      const showNote = hasImei && !d.imei2;
      note.hidden = !showNote;
      if (showNote) note.textContent = T('imei2Missing');
    }
    const saveLabel = $('#btnSave span');
    if (saveLabel) saveLabel.textContent = (state.learnMode === true) ? T('learnSave')
      : ((hasImei || !serialOnly) ? T('actSave') : T('actSaveNoImei'));
    $('#scanErr').hidden = true;
    renderFieldChips();
    renderSub();
    // الكاميرا بتقفل لما كل الحقول المهمة تتقرا، أو بعد شوية محاولات لو حقل عنيد (سيريال/لون)
    const dd = state.draft;
    const tries = liveOcrTries;
    const core = (dd.code || dd.name) && dd.storage && dd.imei1 && dd.imei2;
    const extra = (dd.serial || tries >= 9) && (dd.colour || tries >= 9);
    if (core && extra && !state.camCollapsed && !state.camAutoDone && !$('#camWrap').classList.contains('idle')) {
      state.camAutoDone = true;
    }
    setSaveLabel();
  }

  function lastChoices() {
    try { return JSON.parse(localStorage.getItem('dl.lastChoices') || 'null'); } catch (e) { return null; }
  }
  function repeatOn() { return localStorage.getItem('dl.repeatLast') === '1'; }
  /* v10.173: فلاش مساعد وقت التصوير — افتراضيًا مقفول */
  function torchAssistOn() { return localStorage.getItem('dl.torchAssist') === '1'; }
  function applyLastChoices() {
    const t = lastChoices();
    if (!t) return;
    const d = state.draft;
    const sr = String(t.sr || '').split('|');
    d.code = t.code || '';
    d.name = t.name || '';
    d.colour = t.colour || '';
    d.storage = sr[0] || '';
    d.ram = sr[1] || '';
    d.sr = t.sr || '';
    ['code', 'name', 'colour', 'storage', 'ram'].forEach(k => {
      const el = $(FIELD_IDS[k]);
      if (el) el.value = d[k] || '';
    });
    refreshFields();
  }

  function clearDraft() {
    draftClear();
    state.camAutoDone = false;
    state.forceDup = false;
    hideDupWarn();
    setTimeout(maybeApplyPending, 400);
    Object.keys(FIELD_IDS).forEach(k => { state.draft[k] = ''; const el = $(FIELD_IDS[k]); if (el) el.value = ''; });
    state.suggestName = '';
    $('#suggestBox').hidden = true;
    refreshFields();
  }

  /* v10.152: بعد أي حفظ ناجح نفضّل الحالة كلها — مفيش داتا قديمة بتفضل للجهاز اللي بعده.
     الحفظ الفاشل ما بينداش هنا خالص، فالحالة بتفضل زي ما هي. */
  function resetTransientState() {
    try { state.dupBlock = false; } catch (e) {}
    try { state.readFields = {}; } catch (e) {}
    try { state.unsure = {}; } catch (e) {}
    try { state.ocrRaw = {}; } catch (e) {}
    state.codeFixedFrom = '';
    state.learnSrc = {};
    state.fromBarcode = false;
    state.suggestName = '';
    state.editId = null;
    try { cropState.sel = null; if (cropState.url) { URL.revokeObjectURL(cropState.url); cropState.url = null; } } catch (e) {}
    try { const sel = $('#cropSel'); if (sel) sel.hidden = true; } catch (e) {}
    try { const cr = $('#cropResults'); if (cr) cr.innerHTML = ''; } catch (e) {}
    try { const sg = $('#suggestBox'); if (sg) sg.hidden = true; } catch (e) {}
    try { tkState = null; } catch (e) {}
    try { const pi = $('#shotPreview'); if (pi) { pi.hidden = true; pi.src = ''; } } catch (e) {}
    try { liveImeiVotes = { imei1: {}, imei2: {} }; liveLabelPair = null; } catch (e) {}
    try { const err = $('#scanErr'); if (err) { err.textContent = ''; err.hidden = true; } } catch (e) {}
    try { const n = $('#imei2Note'); if (n) { n.textContent = ''; n.hidden = true; } } catch (e) {}
    try { const mu = $('#modelUnknown'); if (mu) { mu.textContent = ''; mu.hidden = true; } } catch (e) {}
    try { refreshFields(); } catch (e) {}
    try { renderFieldChips(); } catch (e) {}
    try { renderChips(); } catch (e) {}
  }

  function fixAppleSerial() {
    const d = state.draft;
    if (!d.serial || !/^S[A-Z0-9]{10}$/i.test(d.serial)) return;
    if (!/iphone|ipad|apple/i.test(d.name || '')) return;
    setDraftField('serial', d.serial.slice(1));
  }

  function looksLikeSerial(v) {
    const s = String(v || '');
    return s.length >= 10 && /\d/.test(s) && /[A-Za-z]/.test(s);
  }

  function looksLikeModel(v) {
    const s = String(v || '');
    return /^SM-[A-Z0-9]{3,}/i.test(s) ||
      /^[A-Z]{2,4}-?\d{3,5}[A-Z]?(\/[A-Z]{2,3})?$/i.test(s) ||
      /^(CPH|RMX|XT|M\d{4}|A\d{4}|X\d{4})/i.test(s) ||
      /^\d{5}[A-Z]{2,}\d[A-Z]?$/i.test(s);
  }

  function classify(raw) {
    const v = String(raw || '').replace(/\s+/g, '');
    if (!v) return { kind: 'none', v: v };
    if (/^\d{15}$/.test(v)) return { kind: /^(35|86|49|01)/.test(v) ? 'imei' : 'digits15', v: v };
    if (/^\d{16,}$/.test(v)) return { kind: 'eid', v: v };
    if (/^\d{12,14}$/.test(v)) return { kind: 'ean', v: v };
    if (/^[A-Za-z0-9][A-Za-z0-9\-_.\/]{2,29}$/.test(v)) return { kind: 'code', v: v };
    return { kind: 'other', v: v };
  }

  /* v10.501: الباركود الصح هو باركود المنتج — مش ستيكر السعر.
     باركود المتجر بيبدأ بـ2 (نطاق GS1 المقيّد) والستيكر الأبيض ملزوق فوق العلبة. */
  function eanCheckDigitOk(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (!(d.length === 8 || d.length === 12 || d.length === 13)) return false;
    const body = d.slice(0, -1), chk = Number(d.slice(-1));
    let sum = 0;
    for (let i = body.length - 1, k = 0; i >= 0; i--, k++) {
      sum += Number(body[i]) * (k % 2 === 0 ? 3 : 1);
    }
    return ((10 - (sum % 10)) % 10) === chk;
  }
  function isInStoreEan(v) {
    const d = String(v || '').replace(/\D/g, '');
    /* 2xxxxx = استخدام داخلي/متجر حسب GS1 — مش باركود منتج */
    return /^2/.test(d) && (d.length === 12 || d.length === 13);
  }
  function barcodeScore(v) {
    let sc = 0;
    try { if (bcKey(v) && bcMap()[bcKey(v)]) sc += 100; } catch (e) {}
    if (eanCheckDigitOk(v)) sc += 40; else sc -= 60;
    if (isInStoreEan(v)) sc -= 80;
    return sc;
  }
  /* كل باركود بيتقرا في القراءة بيتجمع، وبعدها نختار الأفضل ونعلّم الباقي */
  function addBarcodeCandidate(v) {
    const d = state.draft;
    const val = String(v || '').replace(/\D/g, '');
    if (!val) return;
    const list = state.bcCands || (state.bcCands = []);
    if (list.indexOf(val) < 0) list.push(val);
    const best = list.slice().sort((a, b) => barcodeScore(b) - barcodeScore(a))[0];
    const score = best ? barcodeScore(best) : 0;
    if (best && score > 0) {
      if (d.barcode !== best) { setDraftField('barcode', best); flash('#fBarcode'); }
      if (list.length > 1) {
        state.unsure = state.unsure || {};
        state.unsure.barcode = true;   /* أكتر من باركود ظاهر → راجع الخانة */
      }
      try { dlog('barcode_pick', { best: best, score: score, all: list.slice(0, 6) }); } catch (e) {}
    } else {
      /* مفيش باركود منتج صالح — منسيبش ستيكر سعر في الخانة */
      state.unsure = state.unsure || {};
      state.unsure.barcode = true;
      /* v10.523: باركود ستيكر المحل ممنوع يضيع — بيتحفظ في خانته الخاصة (مش خانة المنتج)
         ويتعلم منه الموديل، عشان نفس الستيكر يتعرف عليه المرة الجاية. */
      try {
        const sb = captureShopBarcode(list);
        if (sb) {
          const hit = shopSuggest(sb);
          /* اقتراح موديل من ستيكر متعلم — بيملا الاسم/الكود لو فاضيين بس، ومكتوب إنه اقتراح */
          if (hit) {
            const dd = state.draft;
            if (hit.name && !dd.name) setDraftField('name', hit.name);
            if (hit.code && !dd.code) setDraftField('code', hit.code);
          }
        }
      } catch (e) {}
      try { dlog('barcode_reject', { all: list.slice(0, 6), scores: list.slice(0, 6).map(barcodeScore), shop: (state.draft || {}).shopBarcode || '' }); } catch (e) {}
    }
  }
  /* v10.523: باركود ستيكر المحل — خانة مستقلة، وممنوع يأثر على السعة أو الرام أو اللون */
  const SHOPMAP_KEY = 'dl.shopMap';
  function shopMap() { try { return JSON.parse(localStorage.getItem(SHOPMAP_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function shopMapPut(code, info) {
    try {
      const m = shopMap();
      const k = String(code || '').replace(/\D/g, '');
      if (!k || !info || !(info.name || info.code)) return;
      m[k] = { name: info.name || '', code: info.code || '', at: Date.now() };
      localStorage.setItem(SHOPMAP_KEY, JSON.stringify(m));
    } catch (e) {}
  }
  function captureShopBarcode(list) {
    const d = state.draft || {};
    const cand = (list || []).filter((v) => {
      const t = String(v || '').replace(/\D/g, '');
      if (t.length < 8 || t.length > 14) return false;
      return isInStoreEan(t) || eanCheckDigitOk(t);
    });
    if (!cand.length) return '';
    const pick = cand.sort((a, b) => (isInStoreEan(b) ? 1 : 0) - (isInStoreEan(a) ? 1 : 0))[0];
    if (String(d.barcode || '') === String(pick)) return '';   /* مش هنحط نفس الرقم في الخانتين */
    if (!d.shopBarcode) { setDraftField('shopBarcode', String(pick)); flash('#fBarcode'); }
    dlog('shop_barcode', { v: pick, inStore: isInStoreEan(pick) });
    return String(pick);
  }
  /* اقتراح موديل من باركود ستيكر متعلم — بيقول مصدره ومحتاج تأكيد */
  function shopSuggest(code) {
    const m = shopMap();
    const hit = m[String(code || '').replace(/\D/g, '')];
    if (!hit || !(hit.name || hit.code)) return null;
    try { toast(T('shopSuggest', { n: hit.name || hit.code }), false); } catch (e) {}
    return hit;
  }

  function handleCode(raw) {
    const c = classify(raw);
    if (c.kind === 'none') return;
    clearHint();
    const d = state.draft;

    if (c.kind === 'imei') {
      if (!d.imei1) { setDraftField('imei1', c.v); flash('#fImei1'); }
      else if (c.v !== d.imei1 && !d.imei2) { setDraftField('imei2', c.v); flash('#fImei2'); }
      else if (c.v !== d.imei1 && c.v !== d.imei2) { return; }
    } else if (c.kind === 'code') {
      if (/^\d+$/.test(c.v)) return;
      const isSerial = looksLikeSerial(c.v) && !looksLikeModel(c.v);
      const isModel = looksLikeModel(c.v);
      if (isSerial) {
        if (!d.serial) { setDraftField('serial', c.v); flash('#fSerial'); }
      } else if (isModel || !d.code) {
        if (!d.code) { setDraftField('code', normalizeModelCode(c.v, d.name)); flash('#fCode'); }
        else if (!d.serial) { setDraftField('serial', c.v); flash('#fSerial'); }
      } else if (!d.serial) {
        setDraftField('serial', c.v); flash('#fSerial');
      }
      updateSuggestion();
    } else {
      if (c.kind === 'ean') { addBarcodeCandidate(c.v); }
      return;
    }
    refreshFields();
  }

  function handleCodes(list) {
    (list || []).forEach(handleCode);
    // v10.174: ترتيب رأسي — الأقرب لأعلى الملصق هو IMEI 1، واللي بعده IMEI 2
    try {
      if (lastCodesPos && lastCodesPos.length) {
        const pos = lastCodesPos
          .map((m) => ({ v: String(m.text || '').replace(/\D/g, ''), cy: m.cy || 0 }))
          .filter((x) => x.v.length === 15 && luhn(x.v))
          .sort((a, b) => a.cy - b.cy);
        const uniq = [];
        pos.forEach((x) => { if (!uniq.some((u) => u.v === x.v)) uniq.push(x); });
        if (uniq.length >= 2) {
          const d0 = state.draft;
          if (!d0.imei1) setDraftField('imei1', uniq[0].v);
          if (!d0.imei2 && uniq[1].v !== d0.imei1) setDraftField('imei2', uniq[1].v);
          state.barcodeImei = state.barcodeImei || {};
          state.barcodeImei.imei1 = true;
          if (state.draft.imei2) state.barcodeImei.imei2 = true;
        }
      }
    } catch (e) {}
    /* v10.174: السيريال من الباركود الأول — الباركود أدق من نص الـOCR */
    try {
      const brand = String(brandOfName(state.draft.name || '') || '').toLowerCase();
      const sFromBc = serialFromCodes(list, brand);
      /* v10.299: سيريل مطبوع واتقرا من الملصق (SN:) أدق من أي استنتاج من الباركود —
         الباركود على علب شاومي بيرجّع أرقام مش سيريال، وكان بيغطي على الصح */
      const curSer = normSerial(state.draft.serial);
      const labelSer = normSerial((state.readFields || {}).serial || '');
      const keepLabel = !!(labelSer && curSer && labelSer === curSer);
      if (sFromBc && !keepLabel) {
        const cur = curSer;
        if (!cur || cur !== sFromBc) {
          setDraftField('serial', sFromBc);
          state.serialFromBarcode = true;
          state.unsure = state.unsure || {};
          state.unsure.serial = false;
        }
      }
    } catch (e) {}
    // لو اتقرأ IMEI واحد بس، ناخد أي كود تاني ١٥ رقم سليم (Luhn) كـIMEI 2
    const d = state.draft;
    if ((list || []).length > 1 && (!d.imei1 || !d.imei2)) {
      const pool = [];
      (list || []).forEach((raw) => {
        const v = String(raw || '').replace(/\D/g, '');
        if (v.length === 15 && luhn(v) && pool.indexOf(v) < 0) pool.push(v);
      });
      if (!d.imei1 && pool.length) { setDraftField('imei1', pool.shift()); }
      if (!d.imei2) {
        const other = pool.find((v) => v !== d.imei1);
        if (other) {
          setDraftField('imei2', other);
          // من الباركود لوحده: بنكتبه بس بنعلّمه «مش متأكد» لحد ما يتقرأ مطبوع
          state.unsure = state.unsure || {};
          state.unsure.imei2 = true;
          renderCamChips();
        }
      }
    }
    refreshFields();
    return (list || []).length;
  }

  function flash(sel) {
    const el = $(sel);
    if (!el) return;
    el.animate(
      [{ background: 'rgba(61,220,132,.22)' }, { background: 'transparent' }],
      { duration: 620, easing: 'ease-out' }
    );
    if (navigator.vibrate) { try { navigator.vibrate(18); } catch (e) {} }
  }

  const BUILTIN = { 'X6895B': 'Infinix Hot 70', 'SM-A175F': 'Samsung Galaxy A17' };

  function updateSuggestion() {
    const d = state.draft;
    const code = (d.code || '').trim().toUpperCase();
    if (!code || d.name) { state.suggestName = ''; $('#suggestBox').hidden = true; return; }
    let name = '';
    const prev = state.devices.find(x => (x.code || '').toUpperCase() === code && x.name);
    if (prev) name = prev.name;
    else if (BUILTIN[code]) name = BUILTIN[code];
    state.suggestName = name;
    if (name) {
      $('#suggestTxt').innerHTML = T('suggest', { name: name.replace(/[<>&]/g, '') });
      $('#suggestBox').hidden = false;
    } else {
      $('#suggestBox').hidden = true;
    }
  }


  function normNum(v) { return String(v || '').replace(/[^0-9A-Za-z]/g, '').toUpperCase(); }

  function findDuplicate() {
    const d = state.draft;
    const keys = [normNum(d.imei1), normNum(d.imei2), normNum(d.serial)].filter(Boolean);
    if (!keys.length) return null;
    return (state.devices || []).find(x => {
      if (state.editId && x.id === state.editId) return false;
      const other = [normNum(x.imei1), normNum(x.imei2), normNum(x.serial)].filter(Boolean);
      return other.some(k => keys.indexOf(k) >= 0);
    }) || null;
  }

  let modelsCache = null;
  async function loadModels() {
    if (modelsCache) return modelsCache;
    try {
      const res = await fetch(SYNC_BASE + '/models', { headers: authHeaders() });
      if (!res.ok) return (modelsCache = { list: [], names: [] });
      const d = await res.json();
      const list = (d && (d.models || d.items)) || [];
      const names = [];
      list.forEach((m) => {
        if (typeof m === 'string') { names.push(m); return; }
        if (m && (m.name || m.model)) names.push(String(m.name || m.model));
        ((m && (m.aliases || m.synonyms)) || []).forEach((a) => names.push(String(a)));
      });
      modelsCache = { list: list, names: names.filter(Boolean) };
    } catch (e) { modelsCache = { list: [], names: [] }; }
    return modelsCache;
  }

  /* «غير معتمد»: الموديل مش في قايمة السيرفر المعتمدة (النص الحر مقبول بس متعلّم) */
  function modelHint(name) {
    const n = String(name || '').trim();
    if (!n || !modelsCache) return '';
    if (!modelsCache.names.length) return '';
    const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const hit = modelsCache.names.some((m) => norm(m) === norm(n));
    return hit ? '' : T('modelUnverified');
  }

  async function serverImeiLookup(imei) {
    if (navigator.onLine === false || !notifReady()) return null;
    const clean = String(imei || '').replace(/\D/g, '');
    if (clean.length !== 15) return null;
    try {
      /* v10.262: سقف ٥ ثواني — الحفظ ممنوع يتعلّق على نداء سيرفر. لو ما ردّش، بنحفظ محليًا
         والتزامن بيحدّث السجل بعدين. */
      /* v10.493 (بند ٢٢): المسار الجديد متاح لكل الأعضاء — /admin/imei كان بيرجع 403
         للعضو العادي فالتحذير كان مخفي والحفظ بيمرّ صامت. */
      const res = await fetchT(SYNC_BASE + '/records/imei-exists/' + encodeURIComponent(clean), { headers: notifHeaders() }, 5000);
      if (!res.ok) return null;
      const d = await res.json();
      if (!d || !d.exists) return null;
      /* الشكل الجديد {exists, scope, recordId} — بنحوّله لنفس شكل التحذير القديم */
      return { found: true, recordId: d.recordId || '', scope: d.scope || '', savedBy: d.savedBy || '', branchName: d.branchName || '', savedAt: d.savedAt || 0, date: d.date || '' };
    } catch (e) { return null; }
  }

  function showServerDupWarn(found) {
    const box = $('#dupWarn');
    if (!box) return;
    const who = [found.savedBy || '', found.branchName || ''].filter(Boolean).join(' · ');
    const when = found.savedAt ? uiDate(new Date(Number(found.savedAt)).toISOString()) : (found.date || '');
    $('#dupTxt').textContent = T('dupServer', { who: who || '—', when: when || '—' });
    box.hidden = false;
    state.dupBlock = true;
    try { refreshFields(); } catch (e) {}
    try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { try { box.scrollIntoView(); } catch (e2) {} }
    state.dupId = '';
    try { state.dupDraft = JSON.parse(JSON.stringify(state.draft)); } catch (e) { state.dupDraft = null; }
  }

  function showDupWarn(rec) {
    const box = $('#dupWarn');
    if (!box) return;
    const when = rec.createdAt ? uiDate(rec.createdAt) : '';
    $('#dupTxt').textContent = T('dupWarn') + ' — ' + (rec.name || rec.code || '') + ' · ' + T('dupSavedOn') + ' ' + when;
    box.hidden = false;
    state.dupBlock = true;
    try { refreshFields(); } catch (e) {}
    try { box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { try { box.scrollIntoView(); } catch (e2) {} }
    state.dupId = rec.id || '';
    try { state.dupDraft = JSON.parse(JSON.stringify(state.draft)); } catch (e) { state.dupDraft = null; }
  }

  function hideDupWarn() {
    const box = $('#dupWarn');
    if (box) box.hidden = true;
    state.dupId = '';
    state.dupBlock = false;
    try { refreshFields(); } catch (e) {}
  }


  /* ---------- قاعدة معرفة محلية: كود/باركود → اسم ومواصفات ---------- */
  // بذرة مأخوذة من علب اتأكدنا منها فعليًا (كود الموديل → الاسم السوقي)
  const SEED_CODES = {
    'MXD2AA/A': { name: 'iPhone SE (2020)', storage: ['64', '128', '256'], ram: [] },
    'MXD22AA/A': { name: 'iPhone SE (2020)', storage: ['64', '128', '256'], ram: [] },
    'MFYP4AF/A': { name: 'iPhone 17 Pro Max', storage: ['256', '512', '1024'], ram: [] },
    'SM-A376B/DS': { name: 'Samsung Galaxy A37', storage: ['128', '256'], ram: ['6', '8'] },
    'SM-A175F': { name: 'Samsung Galaxy A17', storage: ['128', '256'], ram: ['4', '6', '8'] },
    'RMX5566': { name: 'realme C85', storage: ['128', '256'], ram: ['6', '8'] },
    '26081RAI8G': { name: 'REDMI Note 17 5G', storage: ['128', '256'], ram: ['6', '8'] },
    '26081RA18G': { name: 'REDMI Note 17 5G', storage: ['128', '256'], ram: ['6', '8'] },
    'X6895B': { name: 'Infinix Hot 70', storage: ['128', '256'], ram: ['6', '8'] }
  };
  let learnedCache = null;

  function codeKey(v) { return String(v || '').replace(/\s/g, '').toUpperCase(); }

  /* تصحيحات البروفايل: كل تصحيح المستخدم بيتحفظ كمثال للماركة (br:<brand>:<field>:<raw>) */
  function corrKey(brand, field, raw) { return 'br:' + brand + ':' + field + ':' + codeKey(raw); }
  function corrKeyGlobal(field, raw) { return 'gl:' + field + ':' + codeKey(raw); }

  /* v10.97: تعلّم من كل حفظ — raw → القيمة اللي اتحفظت، وإرسال batches لـ/corrections */
  const CORR_FIELDS = { name: 'market', code: 'model', colour: 'color', storage: 'storage', ram: 'ram', serial: 'serial' };
  const CORR_Q_KEY = 'dl.corrQ', CORR_SINCE_KEY = 'dl.corrSince';
  let corrQ = [];
  try { corrQ = JSON.parse(localStorage.getItem(CORR_Q_KEY) || '[]') || []; } catch (e) { corrQ = []; }
  let corrTimer = 0;

  function corrQueueSave() { try { localStorage.setItem(CORR_Q_KEY, JSON.stringify(corrQ.slice(-300))); } catch (e) {} }

  function corrBadValue(v) {
    const t = String(v || '').trim();
    if (!t) return true;
    if (/^(غير معروف|مش معروف|غير محدد|unknown|n\/a|—|-|\?)$/i.test(t)) return true;
    if (t.length < 2) return true;
    return false;
  }

  function corrPush(field, raw, value) {
    const f = CORR_FIELDS[field];
    if (!f) return;
    const r = String(raw || '').trim();
    if (!r || corrBadValue(r) || corrBadValue(value)) return;
    corrQ.push({ raw: r, field: f, value: String(value).trim() });
    corrQueueSave();
    if (corrQ.length >= 20) corrFlush();
  }

  /* كل حفظ: زوج تعلّم لكل حقل كان ليه نص خام من القراءة */
  function learnPairs(rec) {
    try {
      const raw = state.ocrRaw || {};
      const map = [['name', rec.name], ['code', rec.code], ['colour', rec.colour], ['storage', String((rec.sr || '').split('|')[0] || ''), ], ['ram', String((rec.sr || '').split('|')[1] || '')], ['serial', rec.serial]];
      for (const [fld, val] of map) {
        const r = raw[fld] || (fld === 'serial' ? raw.serial : '');
        if (r && val) corrPush(fld, r, val);
      }
    } catch (e) {}
  }

  async function corrFlush() {
    if (previewOn() || !corrQ.length) return;
    const items = corrQ.slice(0, 100);
    corrQ = corrQ.slice(items.length);
    corrQueueSave();
    try {
      const res = await fetch(SYNC_BASE + '/corrections', {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json' }, authHeaders()),
        body: JSON.stringify({ items: items })
      });
      if (!res.ok) throw new Error('bad');
    } catch (e) {
      corrQ = items.concat(corrQ);
      corrQueueSave();
    }
  }

  /* v10.98: تعلّم مناطق التيكيت من القصّ اليدوي — إحداثيات نسبية + نسبة الأبعاد */
  const REGIONS_KEY = 'dl.regions';
  function regionsAll() { try { return JSON.parse(localStorage.getItem(REGIONS_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function regionsSave(o) { try { localStorage.setItem(REGIONS_KEY, JSON.stringify(o)); } catch (e) {} }
  function regionBucket(nw, nh) { const r = (nw || 1) / (nh || 1); return String(Math.round(r * 10) / 10); }
  function regionCount() {
    const all = regionsAll();
    let n = 0;
    for (const k in all) n += (all[k] || []).length;
    return n;
  }
  function learnRegion(sel, nw, nh, ok) {
    try {
      if (!sel || !nw || !nh || sel.w < 20 || sel.h < 20) return;
      const b = regionBucket(nw, nh);
      const all = regionsAll();
      const list = all[b] || (all[b] = []);
      const x = Math.max(0, Math.min(1, sel.x / nw)), y = Math.max(0, Math.min(1, sel.y / nh));
      const w = Math.max(0.02, Math.min(1 - x, sel.w / nw)), h = Math.max(0.02, Math.min(1 - y, sel.h / nh));
      const near = list.find(r => Math.abs(r.x - x) < 0.06 && Math.abs(r.y - y) < 0.06 && Math.abs(r.w - w) < 0.08 && Math.abs(r.h - h) < 0.08);
      if (near) { if (ok) near.ok = (near.ok || 0) + 1; else near.fail = (near.fail || 0) + 1; near.at = Date.now(); }
      else list.push({ x: x, y: y, w: w, h: h, ok: ok ? 1 : 0, fail: ok ? 0 : 1, at: Date.now() });
      list.sort((a, b2) => (b2.ok || 0) - (a.ok || 0) || (a.fail || 0) - (b2.fail || 0));
      all[b] = list.slice(0, 5);
      regionsSave(all);
    } catch (e) {}
  }
  /* أحسن منطقة متعلَّمة لصورة بنفس نسبة الأبعاد */
  function regionBest(nw, nh) {
    try {
      const list = regionsAll()[regionBucket(nw, nh)] || [];
      const hit = list.find(r => (r.ok || 0) > (r.fail || 0));
      return hit || null;
    } catch (e) { return null; }
  }

  function corrSinceGet() { try { return Number(localStorage.getItem(CORR_SINCE_KEY) || 0) || 0; } catch (e) { return 0; } }
  function corrSinceSet(v) { try { localStorage.setItem(CORR_SINCE_KEY, String(v || 0)); } catch (e) {} }

  async function syncCorrections() {
    if (previewOn() || !deviceLinked()) return 0;
    try {
      const res = await fetchT(SYNC_BASE + '/corrections?since=' + corrSinceGet(), { headers: authHeaders() }, 7000);
      if (!res.ok) return 0;
      const d = await res.json();
      const list = (d && d.corrections) || [];
      let last = corrSinceGet(), n = 0;
      for (const c of list) {
        if (!c || !c.raw || !c.field || !c.value) continue;
        if (Number(c.lastAt) > last) last = Number(c.lastAt);
        if (c.conflict) continue;
        const key = corrKeyGlobal(c.field, c.raw);
        await DB.putProfile({ key: key, field: c.field, raw: c.raw, value: c.value, count: Number(c.count) || 1, updatedAt: new Date().toISOString() });
        n++;
      }
      if (last) corrSinceSet(last);
      if (n) learnedCache = null;
      return n;
    } catch (e) { return 0; }
  }
  function brandOfOcr(f) {
    try {
      const BP = window.BRAND_PROFILES;
      if (!BP) return '';
      if (f && f.brandProfile) return f.brandProfile;
      const p = BP.byText(((f && f.name) || '') + ' ' + ((f && f.model) || ''));
      return p ? p.id : '';
    } catch (e) { return ''; }
  }
  function applyBrandFixes(f) {
    if (learnedCache == null) { loadLearned(); return f; }
    const list = learnedCache || [];
    if (!f || !list.length) return f;
    const b = brandOfOcr(f);
    if (!b) return f;
    const get = (field, raw) => {
      if (!raw) return '';
      const hit = list.find(x => x.key === corrKey(b, field, raw)) || list.find(x => x.key === corrKeyGlobal(field, raw));
      return hit && hit.value ? hit.value : '';
    };
    const out = Object.assign({}, f);
    const n2 = get('name', f.name); if (n2) out.name = n2;
    const c2 = get('code', f.model); if (c2) out.model = c2;
    const k2 = get('colour', f.colour); if (k2) out.colour = k2;
    const s2 = get('storage', f.storage); if (s2) out.storage = s2;
    const r2 = get('ram', f.ram); if (r2) out.ram = r2;
    const sr2 = get('serial', f.serial); if (sr2) out.serial = sr2;
    out.correctedBy = b;
    return out;
  }
  function corrCount() {
    return (learnedCache || []).filter(x => /^(br|gl):/.test(String(x.key || ''))).length;
  }
  async function clearBrandFixes() {
    await loadLearned();
    /* v10.398: العدّاد بيعدّ br: و gl: — المسح لازم يمسح الاتنين */
    const keys = (learnedCache || []).filter(x => { const k = String(x.key || ''); return k.indexOf('br:') === 0 || k.indexOf('gl:') === 0; }).map(x => x.key);
    for (const k of keys) { try { await DB.delProfile(k); } catch (e) {} }
    learnedCache = null;
    await loadLearned();
    return keys.length;
  }

  async function loadLearned() {
    if (learnedCache) return learnedCache;
    try { learnedCache = await DB.profiles(); } catch (e) { learnedCache = []; }
    return learnedCache;
  }

  function learnedFor(code, barcode) {
    const list = learnedCache || [];
    const ck = codeKey(code), bk = codeKey(barcode);
    let hit = null;
    if (ck) hit = list.find(x => x.key === 'c:' + ck);
    if (!hit && bk) hit = list.find(x => x.key === 'b:' + bk);
    return hit || null;
  }

  function seedFor(code) {
    const ck = codeKey(code);
    if (!ck) return null;
    if (SEED_CODES[ck]) return SEED_CODES[ck];
    const k = Object.keys(SEED_CODES).find(x => codeKey(x) === ck);
    return k ? SEED_CODES[k] : null;
  }

  async function applyKnowledge() {
    const d = state.draft;
    if (!d.code && !d.barcode) return 0;
    await loadLearned();
    const learned = learnedFor(d.code, d.barcode);
    const seed = seedFor(d.code);
    const src = learned || seed;
    let n = 0;
    if (src) {
      if (src.name && !d.name) { setDraftField('name', src.name); n++; }
      if (src.storage && src.storage.length === 1 && !d.storage) { setDraftField('storage', String(src.storage[0])); n++; dlog('cap_src', { field: 'storage', v: String(src.storage[0]), from: learned ? 'learned' : 'seed' }); }
      if (src.ram && src.ram.length === 1 && !d.ram && !isIphone()) { setDraftField('ram', String(src.ram[0])); n++; dlog('cap_src', { field: 'ram', v: String(src.ram[0]), from: learned ? 'learned' : 'seed' }); }
      if (src.colours && src.colours.length === 1 && !d.colour) { setDraftField('colour', src.colours[0]); n++; }
    }
    /* v10.146: المرجع المتعلَّم (يدوي بيغلب التلقائي) يكمّل اللي فاضي */
    try {
      const ref = learnRefFor(d.code, d.barcode);
      if (ref && ref.fields) {
        state.learnSrc = {};
        LEARN_REF_FIELDS.forEach((f) => {
          const c = ref.fields[f];
          if (!c || !c.v) return;
          if (f === 'name' && !d.name) { setDraftField('name', c.v); state.learnSrc.name = c.src; n++; }
          if (f === 'code' && !d.code) { setDraftField('code', c.v); state.learnSrc.code = c.src; n++; }
          if (f === 'storage' && !d.storage) { setDraftField('storage', c.v); state.learnSrc.storage = c.src; n++; }
          if (f === 'ram' && !d.ram && !isIphone()) { setDraftField('ram', c.v); state.learnSrc.ram = c.src; n++; }
          if (f === 'colour' && !d.colour) { setDraftField('colour', c.v); state.learnSrc.colour = c.src; n++; }
        });
      }
    } catch (e) {}
    if (n) refreshFields();
    return n;
  }

  async function learnFromRecord(rec) {
    const entries = [];
    /* تصحيح المستخدم للاسم/الكود/اللون = مثال للماركة */
    try {
      const raw = state.ocrRaw || {};
      const brand = raw.brand || brandOfOcr({ name: rec.name, model: rec.code });
      if (brand) {
        const now = new Date().toISOString();
        const pairs = [['name', raw.name, rec.name], ['code', raw.code, rec.code], ['colour', raw.colour, rec.colour]];
        for (const pr of pairs) {
          const fld = pr[0], r = pr[1], v = pr[2];
          if (!r || !v) continue;
          if (codeKey(r) === codeKey(v)) continue;
          entries.push({ key: corrKey(brand, fld, r), brand: brand, field: fld, raw: r, value: v, updatedAt: now });
        }
      }
    } catch (e) {}
    const payload = {
      name: rec.name || '', brand: brandOfName(rec.name) || '',
      storage: rec.sr && rec.sr.indexOf('|') >= 0 ? [rec.sr.split('|')[0]] : (rec.sr ? [rec.sr] : []),
      ram: rec.sr && rec.sr.indexOf('|') >= 0 ? [rec.sr.split('|')[1]] : [],
      colours: rec.colour ? [rec.colour] : [],
      updatedAt: new Date().toISOString()
    };
    const ck = codeKey(rec.code);
    const bk = codeKey(rec.barcode);
    if (ck) entries.push(Object.assign({ key: 'c:' + ck, code: rec.code }, payload));
    if (bk) entries.push(Object.assign({ key: 'b:' + bk, barcode: rec.barcode }, payload));
    if (!entries.length) return;
    try {
      for (const e of entries) await DB.putProfile(e);
      learnedCache = null;
    } catch (err) {}
  }

  async function doBackup() {
    await loadLearned();
    /* v10.523: الباك أب من القاعدة مش من الذاكرة — قبل كده كان بيسجّل state.devices
       فلو القايمة لسه ما اتحمّلتش (أو إحنا في المعاينة) الملف بيطلع فاضي والرسالة بتقول نجح. */
    let devices = [];
    try { devices = await DB.all(); } catch (e) { devices = state.devices || []; }
    devices = (devices || []).filter((d) => d && !d.deleted);
    if (!devices.length) { toast(T('backupEmpty'), true); return; }
    const name = 'imei-backup-' + todayKey() + '.json';
    const payload = { app: 'imei-log', version: APP_VERSION, exportedAt: new Date().toISOString(), devices: devices, profiles: learnedCache || [] };
    const blob = new Blob([JSON.stringify(payload, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
    toast(T('backupDoneNamed', { n: num(devices.length), f: name }));
  }

  /* v10.361: خطأ صامت = مستخدم تايه. أي مسار بيقع بيقول سطر قصير + يتسجل */
  function softFail(where, err, msgKey, arg) {
    try { dlog('soft_fail', { at: where, m: String((err && err.message) || err || '').slice(0, 80) }); } catch (e) {}
    try { toast(T(msgKey || 'softFail', arg || {}), true); } catch (e) {}
  }
  async function doRestore(file) {
    try {
      const text = await file.text();
      const data = JSON.parse(text);
      /* v10.262: ملف مش نسخة احتياطية = رسالة خطأ، مش «تم الاسترجاع» */
      if (!data || typeof data !== 'object' || (data.app !== 'imei-log' && !Array.isArray(data.devices))) {
        toast(T('restoreFail'), true);
        return;
      }
      const devices = Array.isArray(data.devices) ? data.devices : [];
      const profiles = Array.isArray(data.profiles) ? data.profiles : [];
      await DB.putProfiles(profiles);
      /* v10.204: نقول بالظبط اتضاف كام وبقى عندك كام */
      let added = 0, skipped = 0;
      for (const d of devices) { try { await DB.add(d); added++; } catch (e) { skipped++; } }
      state.devices = await DB.all();
      learnedCache = null;
      renderList(); renderSend();
      /* v10.361: نقول الحقيقة — اتضاف كام واتخطى كام (مكرر/تالف) */
      if (skipped) toast(T('restorePartial', { add: num(added), skip: num(skipped), total: num(state.devices.length) }));
      else toast(T('restoreMerged', { add: num(added), total: num(state.devices.length) }));
    } catch (e) { toast(T('restoreFail'), true); }
  }

  let saveBusy = false;
  /* v10.207: عدد لقطات البيرست حسب سرعة الجهاز (فريم > ٦٠ مللي = جهاز بطيء) */
  /* v10.210: قفل مسار التصوير بعد قراءة ناجحة من الفريم كامل */
  function finishShotFromFields() {
    try { applyKnowledge(); } catch (e) {}
    try { showAppliedChips(); } catch (e) {}
    try { refreshFields(); } catch (e) {}
    try { setCropBusy(false); } catch (e) {}
    try { openReviewSheet && openReviewSheet(); } catch (e) {}
  }

  function androidDevice() {
    try { return !!(window.Scanner && Scanner.isAndroid && Scanner.isAndroid()); } catch (e) { return false; }
  }
  function burstN(base) {
    let ms = 0, android = false;
    try { ms = (window.Scanner && Scanner.perf) ? Scanner.perf() : 0; } catch (e) { ms = 0; }
    try { android = !!(window.Scanner && Scanner.isAndroid && Scanner.isAndroid()); } catch (e) { android = false; }
    /* v10.209: أندرويد ٣ لقطات دايمًا — أبطأ في الفريمات ومفيش داعي للتهنيج */
    const slow = ms > 60;
    const want = android ? Math.min(base, 3) : (slow ? Math.min(base, 3) : base);
    try { if (slow) dlog('burst_slow', { ms: ms, n: want }); } catch (e) {}
    return want;
  }

  async function saveDevice() {
    /* v10.488: تحت الحد الأدنى = مفيش حفظ — رسالة عربية واضحة */
    try {
      const fu = $('#forceUpd');
      if (fu && !fu.hidden) { toast(T('forceUpdTitle'), true); return; }
    } catch (e) {}
    if (state.learnMode === true) {   /* وضع التعلّم: عينة بس */
      await learnCapture();
      /* v10.485: شيت تأكيد العيّنة ممكن يفتح بعد لحظة — بنستناه لحد ١.٥ ثانية قبل الحكم */
      try {
        let sh = actProbe().anySheet;
        for (let i = 0; i < 6 && !sh; i++) { await new Promise((r) => setTimeout(r, 250)); sh = actProbe().anySheet; }
        actOp('btnSave', sh ? true : null, sh ? 'شيت تأكيد العيّنة فتح' : 'مفيش شيت');
      } catch (e) {}
      return;
    }
    if (saveBusy) return;                 /* v10.71: قفل على مستوى الدالة — دوسة واحدة بس */
    saveBusy = true;
    const saveBtn0 = $('#btnSave');
    if (saveBtn0) { saveBtn0.disabled = true; saveBtn0.classList.add('busy'); }
    /* v10.344: أي خطأ غير متوقع في الحفظ يبان للمستخدم — ممنوع الحفظ الصامت */
    try { await saveDeviceInner(); }
    catch (e) {
      try { dlog('save_throw', { m: String((e && e.message) || e).slice(0, 80) }); } catch (er) {}
      try { actOp('btnSave', false, 'خطأ: ' + String((e && e.message) || e).slice(0, 50)); } catch (er) {}
      try { toast(T('saveFailed'), true); } catch (er) {}
      try { const rb = $('#btnRetrySave'); if (rb) rb.hidden = false; } catch (er) {}
    }
    finally {
      saveBusy = false;
      if (saveBtn0) saveBtn0.classList.remove('busy');
      try { refreshFields(); } catch (e) {}
    }
  }

  /* v10.201: صورة مصغّرة للملصق مع السجل — عشان تمييز الأجهزة المتشابهة */
  function shotThumb() {
    try {
      const src = $('#shotPreview');
      const img = (src && src.src && !src.hidden) ? src : $('#cropImg');
      if (!img || !img.src) return '';
      const nw = img.naturalWidth || 0, nh = img.naturalHeight || 0;
      if (!nw || !nh) return '';
      const w = 160, h = Math.max(40, Math.round(w * nh / nw));
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = Math.min(320, h);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', 0.6);
    } catch (e) { return ''; }
  }
  async function saveDeviceInner() {
    /* v10.523b: الحفظ كان بيقرا state.draft بس. أي انحراف بين الخانة الظاهرة والدرافت
       (قراية فاشلة رجّعت درافت قديم، أو درافت محفوظ من جهاز تاني) معناه حفظ IMEI جهاز على جهاز.
       القاعدة: اللي على الشاشة هو اللي بيتحفظ. */
    try {
      Object.keys(FIELD_IDS).forEach((k) => {
        const el = $(FIELD_IDS[k]);
        if (!el) return;
        const v = toLatinDigits(String(el.value || '')).trim();
        if (String(state.draft[k] || '') !== v) {
          try { dlog('save_sync', { field: k, draft: String(state.draft[k] || '').slice(-4), screen: v.slice(-4) }); } catch (e) {}
          state.draft[k] = v;
        }
      });
    } catch (e) {}
    const d = state.draft;
    const errEl = $('#scanErr');
    /* v10.261: IMEI 2 = IMEI 1 مش بيتسجل صامت — تحذير واضح ووقف الحفظ */
    try {
      const a1 = String(d.imei1 || '').replace(/\D/g, ''), a2 = String(d.imei2 || '').replace(/\D/g, '');
      if (a1 && a2 && a1 === a2) {
        d.imei2 = '';
        state.unsure = state.unsure || {};
        state.unsure.imei2 = true;
        try { dlog('imei_dup_block', { v: a1.slice(-4) }); } catch (e) {}
        try { refreshFields(); } catch (e) {}
        try { toast(T('imeiDupWarn'), true); } catch (e) {}
        try { showHint(T('imeiDupWarn'), 'warn'); } catch (e) {}
        try { actOp('btnSave', false, 'IMEI ٢ = IMEI ١'); } catch (e) {}
        return;
      }
    } catch (e) {}
    const fail = (msg, sel) => {
      try { actOp('btnSave', false, 'مرفوض: ' + msg); } catch (e) {}
      errEl.textContent = msg; errEl.hidden = false;
      if (sel) { const f = $(sel); if (f) { try { f.scrollIntoView({ block: 'center' }); f.focus(); } catch (e) {} } }
      try { toast(msg, true); } catch (e) {}
    };

    const serialOnly = !d.imei1 && !d.imei2 && !!d.serial;
    if (!d.code && !d.name && !d.serial) return fail(T('errModel'), '#fName');
    if (!serialOnly) {
      /* v10.201: طول غير ١٥ = رفض برسالة فيها الطول اللي كتبه، مش قص */
      const imeiLen = (v) => String(v || '').replace(/\D/g, '').length;
      if (d.imei1 && imeiLen(d.imei1) !== 15) return fail(T('errImeiLen', { n: num(imeiLen(d.imei1)) }), '#fImei1');
      if (d.imei2 && imeiLen(d.imei2) !== 15) return fail(T('errImeiLen2', { n: num(imeiLen(d.imei2)) }), '#fImei2');
      if (!d.imei1 || !luhn(d.imei1)) return fail(T('errImei1'), '#fImei1');
      if (d.imei2 && !luhn(d.imei2)) return fail(T('errImei2'), '#fImei2');
      if (d.imei2 && d.imei2 === d.imei1) return fail(T('errSame'), '#fImei2');
    }
    const conf = nameConfidence();
    /* v10.271: تعارض الاسم ملاحظة جانبية — مش يمنع الحفظ */
    if (conf.level === 'conflict' && !state.forceName) {
      state.forceName = true;
      toast(T('nameUnsureWarn'));
    }
    state.forceName = false;
    const dup = findDuplicate();
    if (dup && !state.forceDup) {
      showDupWarn(dup);
      try { actOp('btnSave', true, 'شيت التكرار فتح'); } catch (e) {}
      return;
    }
    /* v10.50: السيرفر عنده نفس الجهاز؟ بنسأله قبل الحفظ وبنوريه التفاصيل */
    if (!state.forceDup && !state.editId && d.imei1) {
      /* v10.344: لو السؤال للسيرفر وقع، الحفظ ميقفش صامت — تنبيه واضح ونكمّل */
      let srv = null;
      try { srv = await serverImeiLookup(d.imei1); }
      catch (e) { try { dlog('srv_dup_fail', { m: String((e && e.message) || e).slice(0, 60) }); } catch (er) {} }
      if (srv && srv.found) { showServerDupWarn(srv); try { actOp('btnSave', true, 'شيت تكرار السيرفر فتح'); } catch (e) {} return; }
      if (!srv) { try { toast(T('dupCheckOffline'), true); } catch (e) {} }
    }
    hideDupWarn();

    if (state.editId) {
      const cur = state.devices.find(x => x.id === state.editId);
      if (cur) {
        /* v10.421: التعديل لازم ياخد المساحة والرام كمان — كان بياخد sr بس،
           فالتغيير كان بيفضل في الدرافت والكتابة بتحتفظ بالقديم */
        const srParts = String(d.sr || '').split('|');
        const stNew = String(d.storage || srParts[0] || '').trim();
        const rmNew = String(d.ram || srParts[1] || '').trim();
        const srNew = (stNew || rmNew) ? (stNew + '|' + rmNew) : String(d.sr || '').trim();
        const upd = Object.assign({}, cur, {
          code: (d.code || '').trim(),
          name: (d.name || '').trim(),
          imei1: d.imei1 || '',
          imei2: d.imei2 || '',
          serial: (d.serial || '').trim(),
          sr: srNew,
          storage: stNew,
          ram: rmNew,
          colour: colourCanon((d.colour || '').trim()),
          /* v10.430: لون كتبه بإيده — الترحيل التلقائي ممنوع يلمسه */
          colourManual: true,
          colourAt: Date.now(),
          barcode: (d.barcode || '').trim(),
          updatedAt: Date.now(),
          deleted: false,
          dirty: true
        });
        try { await DB.update(upd); } catch (e) {
          dlog('save_fail_edit', { reason: String((e && e.message) || e).slice(0, 80) });
          try { actOp('btnSave', false, 'فشل تعديل التخزين'); } catch (er) {}
          try { toast(T('saveFailed'), true); } catch (er) {}
          const rb = $('#btnRetrySave'); if (rb) rb.hidden = false;
          return;
        }
        try { cover('edit_save', { id: upd.id, sr: upd.sr, colour: upd.colour, wasSr: cur.sr }); } catch (er) {}
        try { actOp('btnSave', true, 'اتعدّل'); } catch (er) {}
        const ix = state.devices.findIndex(x => x.id === upd.id);
        if (ix >= 0) state.devices[ix] = upd;
        snapshot();
        learnPairs(upd);
        endEdit(false);
        state.forceDup = false;
        clearDraft();
        resetTransientState();
        /* v10.435: الشيت المفتوح يتعاد رسمه من السجل بعد الحفظ — كان بيفضل بقيم وقت الفتح */
        try {
          if (!$('#detail').hidden && state.detailId === upd.id) { openDetail(upd.id); }
        } catch (e) {}
        state.camAutoDone = false;
        afterSaveFlow();
        haptic('save');
        toast(T('editSaved'));
        renderList();
        renderSend();
        return;
      }
      endEdit(false);
    }

    logBump('saves');

    const cfgSave = syncCfg();
    /* v10.523: باركود ستيكر المحل بيتعلم الموديل عشان يتعرف عليه المرة الجاية */
    try { if ((d.shopBarcode || '').trim()) shopMapPut(d.shopBarcode, { name: (d.name || '').trim(), code: (d.code || '').trim() }); } catch (e) {}
    const rec = {
      code: (d.code || '').trim(),
      name: (d.name || '').trim(),
      imei1: d.imei1,
      imei2: d.imei2 || '',
      serial: (d.serial || '').trim(),
      sr: (d.sr || '').trim(),
      colour: colourCanon((d.colour || '').trim()),
      colourManual: !!state.colourFixed,
      colourRead: (state.colourFixed && state.colourFixed.read) || '',
      colourUnsure: !!((state.unsure || {}).colour),
      barcode: (d.barcode || '').trim(),
      shopBarcode: (d.shopBarcode || '').trim(),
      createdAt: new Date().toISOString(),
      updatedAt: Date.now(),
      deleted: false,
      dirty: true,
      savedBy: cfgSave.name || '',
      byCode: myCode(),
      deviceId: cfgSave.deviceId,
      thumb: shotThumb()
    };
    /* v10.190: فشل التخزين ممنوع يعدّي في صمت */
    let addOk = false;
    try {
      await DB.add(rec);
      addOk = true;
      try { mlCaptureSample(rec); } catch (e) {}
    } catch (e) {
      const reason = String((e && (e.name + ' ' + e.message)) || e);
      dlog('save_fail', { reason: reason.slice(0, 80) });
      state.saveFailed = true;
      /* v10.267: التخزين اللي مش بيرد له رسالة مختلفة عن «المساحة ممتلئة» */
      const code = String((e && e.code) || '');
      const stuck = code === 'idb_blocked' || code === 'idb_open_timeout' || code === 'idb_unavailable' || /_timeout$/.test(code);
      const msg = T(stuck ? 'saveStuck' : 'saveFailed');
      try { actOp('btnSave', false, msg); } catch (er) {}
      try { errEl.textContent = msg; errEl.hidden = false; } catch (er) {}
      try { toast(msg, true); } catch (er) {}
      const rb = $('#btnRetrySave');
      if (rb) rb.hidden = false;
      try { const o = logRead(); logCount(o.errors, 'save_storage'); logWrite(o); } catch (er) {}
      return;
    }
    if (addOk) { try { const rb = $('#btnRetrySave'); if (rb) rb.hidden = true; } catch (e) {} }
    try { actOp('btnSave', true, 'اتحفظ: ' + (rec.name || rec.code || '')); } catch (e) {}
    /* v10.478: تعلّم الباركود على السيرفر من سجل مؤكد بس (مفيش إرسال مكرر) */
    try { const conf = !(state.unsure || {}).colour && !(state.unsure || {}).barcode; bcServerLearn(rec, conf).catch(() => {}); } catch (e) {}
    learnSignals(rec);
    learnPairs(rec);
    /* v10.266: التعلّم في الخلفية — الحفظ ما يستناش السيرفر */
    try { learnFromRecord(rec).catch(() => {}); } catch (e) {}
    state.forceDup = false;
    hideDupWarn();
    state.devices.unshift(rec);
    snapshot();
    localStorage.setItem('dl.lastChoices', JSON.stringify({ code: rec.code, name: rec.name, sr: rec.sr, colour: rec.colour }));
    clearDraft();
    resetTransientState();
    if (repeatOn()) applyLastChoices();
    state.camAutoDone = false;
    /* v10.267: الشيت يتقفل فورًا، وإعادة تشغيل الكاميرا ورفع اللوج بعد الحفظ والتوست */
    try { closeReviewSheet(); setCamCollapsed(!repeatOn()); } catch (e) {}
    haptic('save');
    /* v10.348: رسالة نجاح فيها اسم الجهاز + زرار «التالي» يفتح الكاميرا */
    try { toast(T('savedNamed', { x: rec.name || rec.code || rec.imei1 || '' }), false, T('nextDevice'), () => { try { retakePhoto(); } catch (e) {} }); }
    catch (e) { try { toast(T('btnSaved')); } catch (e2) {} }
    renderList();
    renderSend();
    setTimeout(() => {
      /* v10.361: لو الكاميرا مارجعتش، نقول إن الحفظ تم — مش نسيب المستخدم فاكر إنه فشل */
      try { if (!state.camCollapsed) retakePhoto(); }
      catch (e) { try { toast(T('savedCamStuck')); } catch (e2) {} }
      try { sendDailyLog(); }
      catch (e) { softFail('sendDailyLog', e, 'logNotSent'); }
    }, 150);
    if (state.batch) setTimeout(() => { try { batchNext(); } catch (e) {} }, 300);
  }

  /* ---------------- list ---------------- */
  function brandOf(d) {
    const name = (d.name || '').trim();
    if (name) return name.split(/\s+/)[0];
    return T('brandOther');
  }

  /* v10.329: العقد v42 — نطاق السجلات حسب الصلاحيات
     مفيش viewTeam → سجلاتي · viewTeam بس → سجلات فرعي · viewTeamRecords → كل الفروع */
  function recScopeAllowed() {
    try {
      const u = youInfo() || {};
      const p = u.permissions || {};
      const owner = !!(u.ownerMember || p.admin);
      /* v10.384: «يشوف أجهزة التيم» = كل أجهزة التيم (مش الفرع) — زي ما مجدي حددها */
      if (owner) return 'all';
      /* v10.429: سجلات التيم بصلاحية «يشوف سجلات وأجهزة التيم» بس —
         viewTeam لوحدها بقت مش كفاية (أحمد كان شايف سجلات المالك بسببها) */
      if (p.viewTeamRecords) return 'all';
    } catch (e) {}
    return 'mine';
  }
  /* v10.397: بكتين بس — «سجلاتي» و«سجلات التيم» (طلب مجدي). مفيش عرض بسجلات الفرع خالص */
  function recScopeNow() {
    const allowed = recScopeAllowed();
    if (allowed !== 'all') return 'mine';
    return state.recScope === 'mine' ? 'mine' : 'all';
  }
  function myBranchId() {
    try { const u = youInfo() || {}; return String(u.branchId || ''); } catch (e) { return ''; }
  }
  /* v10.382: «سجلاتي» بتتعرف بأكتر من علامة — بعد تسجيل الخروج/إعادة التثبيت
     الـdeviceId بيتغير، فالسجلات القديمة كانت بتختفي من صاحبها */
  function isMyRecord(d) {
    if (!d) return false;
    const dev = deviceId();
    if (!d.deviceId || (dev && d.deviceId === dev)) return true;
    try {
      const m = myMember() || {};
      const ids = [m.memberId, m.name, m.owner, m.nameEn].filter(Boolean).map(String);
      const rec = [d.memberId, d.savedBy, d.savedById, d.owner].filter(Boolean).map(String);
      for (let i = 0; i < rec.length; i++) if (ids.indexOf(rec[i]) >= 0) return true;
    } catch (e) {}
    return false;
  }
  function inScope(d) {
    if (recScopeNow() === 'all') return true;
    return isMyRecord(d);
  }
  function filtered() {
    const q = state.search.trim().toLowerCase();
    return state.devices.filter(d => {
      if (!inScope(d)) return false;
      if (state.brand !== '*' && brandOf(d) !== state.brand) return false;
      if (state.newOnly && d.modelStatus !== 'new') return false;
      if (state.needsSet && d.modelStatus !== 'unset') return false;
      if (state.reviewFilter === true && d.reviewed !== false) return false;
      if (!q) return true;
      return [d.name, d.code, d.imei1, d.imei2, d.barcode, d.colour].some(v => v && String(v).toLowerCase().indexOf(q) >= 0);
    });
  }

  function updateGroupLabel() {
    const el = $('#groupLbl');
    if (el) el.textContent = state.groupBy === 'day' ? T('groupDay') : T('groupBrand');
  }

  function renderBrandChips() {
    const counts = new Map();
    state.devices.forEach(d => { const b = brandOf(d); counts.set(b, (counts.get(b) || 0) + 1); });
    const items = Array.from(counts.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
    const newN = state.devices.filter(d => !d.deleted && d.modelStatus === 'new').length;
    const unsetN = state.devices.filter(d => !d.deleted && d.modelStatus === 'unset').length;
    let html = '<button type="button" data-brand="*"' + ((state.brand === '*' && !state.newOnly && !state.needsSet) ? ' class="on"' : '') + '>' +
      esc(T('brandAll')) + '<b>' + num(state.devices.length) + '</b></button>' +
      (newN ? '<button type="button" class="newchip' + (state.newOnly ? ' on' : '') + '" data-newonly="1">' + esc(T('mdlNew')) + '<b>' + num(newN) + '</b></button>' : '') +
      (unsetN ? '<button type="button" class="unsetchip' + (state.needsSet ? ' on' : '') + '" data-needsset="1">' + esc(T('mdlUnset')) + '<b>' + num(unsetN) + '</b></button>' : '');
    items.forEach(([b, n]) => {
      html += '<button type="button" data-brand="' + esc(b) + '"' + (state.brand === b ? ' class="on"' : '') + '>' +
        esc(b) + '<b>' + num(n) + '</b></button>';
    });
    const el = $('#brandChips');
    el.innerHTML = html;
    el.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
      /* v10.396: الفلاتر متبادلة — «جديد» و«محتاج ضبط» و«الكل» مش بيتفعّلوا مع بعض،
         و«الكل» بترجّع القايمة كاملة دايمًا */
      if (btn.dataset.newonly) {
        const on = !state.newOnly;
        state.newOnly = on; state.needsSet = false; if (on) state.brand = '*';
        renderList(); return;
      }
      if (btn.dataset.needsset) {
        const on = !state.needsSet;
        state.needsSet = on; state.newOnly = false; if (on) state.brand = '*';
        renderList(); return;
      }
      state.brand = btn.dataset.brand || '*';
      state.newOnly = false;
      state.needsSet = false;
      renderList();
    }));
  }

  /* v10.523o: عدّاد السجلات اللي لسه موصلتش السيرفر — بيظهر لما يكون فيه واحد على الأقل بس.
     نفس رقم d.dirty اللي تحذير تغيير كود الفريق بيستخدمه، فمفيش مصدرين للحقيقة. */
  function paintUnsynced() {
    try {
      const el = $('#unsyncedNote');
      if (!el) return;
      const n = (state.devices || []).filter(d => d && d.dirty).length;
      if (!n) { el.hidden = true; el.textContent = ''; return; }
      el.hidden = false;
      el.textContent = T('unsyncedNote', { n: num(n) });
      el.className = 'unsynced' + (n > 0 ? ' warn' : '');
    } catch (e) {}
  }

  function renderSub() {
    /* v10.503: لو رقم النسخة الظاهر مختلف عن ملف النسخة على السيرفر، ده معناه إن الصفحة
       شغالة على سكريبت قديم من الكاش — بنسجّله بدل ما يبان كأنه «بيقرا من السيرفر» */
    try {
      if (state.remoteVersion && state.remoteVersion !== APP_VERSION) {
        dlog('ver_mismatch', { running: APP_VERSION, remote: state.remoteVersion });
      }
    } catch (e) {}
    const n = state.devices.length;
    const key = n === 0 ? 'appSubZero' : n === 1 ? 'appSubOne' : n === 2 ? 'appSubTwo' : (n <= 10 ? 'appSubFew' : 'appSubMany');
    /* v10.489 (تصميم-٤٠): رقم النسخة تحت اسم التطبيق، وعدد الأجهزة انتقل لسطر تحت في القايمة */
    const sub = $('#appSub');
    if (sub) sub.textContent = APP_VERSION;
    const vm = document.getElementById('verMini');
    if (vm) {
      /* v10.523o: «لا توجد أجهزة محفوظة» كانت بتتكرر تحت رسالة الحالة الفاضية */
      vm.textContent = n === 0 ? '' : T(key, { n: num(n) });
      vm.hidden = n === 0;
    }
  }

  function renderStats() {
    const tk = todayKey(), yk = yesterdayKey(), mk = monthKey(new Date());
    let today = 0, yest = 0, month = 0;
    state.devices.forEach(d => {
      const k = dayKey(new Date(d.createdAt));
      if (k === tk) today++;
      if (k === yk) yest++;
      if (k.slice(0, 7) === mk) month++;
    });
    $('#stToday').textContent = num(today);
    $('#stYest').textContent = num(yest);
    $('#stMonth').textContent = num(month);
    const bar = $('#statsBar');
    if (bar) bar.hidden = !state.devices.length;
    const sb = $('#sumBrands');
    if (sb) {
      if (!state.devices.length) { sb.hidden = true; sb.innerHTML = ''; }
      else {
        const counts = new Map();
        state.devices.forEach(d => {
          const b = brandOf(d);
          counts.set(b, (counts.get(b) || 0) + 1);
        });
        const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 3);
        /* v10.396: صف الملخص نص عادي — مش زرار شكله بيتداس ومبيعملش حاجة */
        /* v10.491 (تصميم-٢٦): الصف النصي مكرر مع الشيبس — الشيبس بس */
        sb.innerHTML = '';
        sb.hidden = true;
      }
    }
  }

  function deviceRow(d, withDate) {
    const sr = srText(d);
    /* v10.308: الرقم التسلسلي (#) اتشال من الواجهة بطلب مجدي */
    const dot = colourDot(d.colour);
    const time = new Date(d.createdAt);
    const timeTxt = (withDate ? uiNumStr(fmtDMY(d.createdAt).slice(0, 5)) + ' · ' : '') + uiClock(time);
    return '' +
      '<div class="dev" data-id="' + d.id + '">' +
      '<div class="dev-top">' +
      (d.thumb ? '<img class="devthumb" src="' + d.thumb + '" alt="">' : '') +
      '<div class="dev-name">' + esc(d.name || d.code || '—') + '</div>' +
      '<div class="dev-time" dir="ltr">' + timeTxt + '</div>' +
      '</div>' +
      /* v10.427: شارة «سجّله» أول الشارات دايمًا — مكانها ثابت مهما اختلف باقي الشارات */
      '<div class="dev-pills">' +
      '<span class="pill by' + (d.savedBy ? '' : ' unknown') + '">' + esc(d.savedBy ? T('savedBy', { n: d.savedBy }) : T('savedByUnknown')) + '</span>' +
      (sr ? '<span class="pill mono" dir="ltr">' + esc(sr) + '</span>' : '') +
      (d.colour ? colourPill(d.colour, colourBoxLabel(d.colour, d.name)) : '') +
      (d.serial ? '<span class="pill mono" dir="ltr"><i class="lbl">SN</i>' + esc(d.serial) + '</span>' : '') +
      (d.code ? '<span class="pill mono" dir="ltr">' + esc(d.code) + '</span>' : '') +
      (d.modelStatus === 'new' ? '<span class="pill newm">' + esc(T('mdlNew')) + '</span>' : '') +
      (d.modelStatus === 'unset' ? '<span class="pill unsetm">' + esc(T('mdlUnset')) + '</span>' : '') +
      (d.modelStatus === 'new' && isOwnerNow() ? '<button type="button" class="pill appr" data-approve-model="' + esc(d.name || '') + '">' + esc(T('mdlApprove')) + '</button>' : '') +
      '</div>' +
      '<div class="dev-imeis">' +
      '<div class="ik' + (d.imei1 ? '' : ' empty') + '"><span>IMEI 1</span><b dir="ltr">' + esc(d.imei1 || T('noImei')) + '</b></div>' +
      '<div class="ik' + (d.imei2 ? '' : ' empty') + '"><span>IMEI 2</span><b dir="ltr">' + esc(d.imei2 || T('imeiEmpty')) + '</b></div>' +
      '</div>' +
      '</div>';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  /* v10.523g: «1 devices» — العدّاد بياخد صيغة المفرد/الجمع الصح في اللغتين */
  function devCountText(n) {
    const k = Number(n) || 0;
    if (k === 1) return T('devCountOne');
    if (k === 2 && isArUI()) return T('devCountTwo');
    if (isArUI() && k >= 3 && k <= 10) return T('devCountFew', { n: num(k) });
    return T('devCount', { n: num(k) });
  }

  function groupHead(label, count) {
    return '<div class="daygroup"><div class="dayhead">' +
      '<div class="d1">' + esc(label) + '</div>' +
      '<div class="cnt">' + esc(devCountText(count)) + '</div>' +
      '</div>';
  }

  function renderList() {
    /* v10.378: عنوان الصفحة — «سجلات التيم» للمالك، «سجلاتك» للعضو */
    try {
      const u0 = youInfo() || {};
      const isOwner0 = !!(u0.ownerMember || (u0.permissions && u0.permissions.admin));
      const rt0 = $('#recTitle');
      if (rt0) rt0.textContent = isOwner0 ? T('recTitleTeam') : T('recTitleMine');
    } catch (e) {}
    renderReviewChip();
    try { paintUnsynced(); } catch (e) {}
    try {
      /* v10.523o: مفيش سجلات خالص؟ شرائح الفلتر كلها أصفار = ضجيج فوق رسالة فاضية */
      const total0 = (state.devices || []).filter(d => !d.deleted).length;
      const bar = $('#filterChips') || document.querySelector('.chips.filters') || document.querySelector('#brandChips');
      if (bar) bar.style.display = total0 ? '' : 'none';
    } catch (e) {}
    renderStats();
    renderSub();
    renderBrandChips();
    updateGroupLabel();

    const rows = filtered();
    /* v10.76: القايمة بتترسم على دفعات — ٤٠ صف وبعدها «شوف المزيد» */
    const limit = Number(state.listLimit) || 40;
    const shown = rows.slice(0, limit);
    let html = '';   /* v10.383: السطر ده اتشال بالغلط في v10.378 وطلع «Can't find variable: html» */
    const body = $('#listBody');
    if (!rows.length) {
      /* v10.148: رسالة الفراغ حسب الفلتر الشغّال — مش «مفيش نتائج بحث» على طول */
      let msg = T('noResults');
      if (!state.devices.length) msg = T('emptyList');
      else if (state.reviewFilter === true) msg = T('emptyReview');
      else if (state.newOnly) msg = T('emptyNew');
      else if (state.needsSet) msg = T('emptyNeeds');
      else if (!state.search.trim() && state.brand !== '*') msg = T('emptyBrand');
      /* v10.523g: حالة فاضية من غير مخرج = طريق مسدود. «للمراجعة» بياخد زر «اعرض الكل» —
         بيمسح الفلتر وبيسيب المستخدم مكانه، مش بيوديه شاشة تانية. */
      const act = (state.reviewFilter === true && state.devices.length)
        ? '<button type="button" class="btn ghost" id="emptyShowAll" style="margin-top:10px">' + esc(T('showAll')) + '</button>'
        : '';
      body.innerHTML = '<div class="empty-state"><svg width="40" height="40"><use href="#i-list"/></svg>' + msg + act + '</div>';
      const sa = $('#emptyShowAll');
      if (sa) sa.addEventListener('click', () => {
        state.reviewFilter = false;
        try { renderReviewChip(); } catch (e) {}
        try { dlog('review_filter_cleared', { from: 'empty' }); } catch (e) {}
        renderList();
      });
      return;
    }

    /* v10.397: بكتين بس — «سجلاتي» دايماً، و«سجلات التيم» بس لو صلاحية يشوف سجلات التيم */
    try {
      const cur0 = recScopeNow();
      const teamOk = recScopeAllowed() === 'all';
      html += '<div class="chips tight" id="recScopeBar" style="margin:4px 0 10px">' +
        '<button type="button" class="' + (cur0 === 'mine' ? 'on' : '') + '" data-scope="mine">' + esc(T('scopeMine')) + '</button>' +
        (teamOk ? '<button type="button" class="' + (cur0 === 'all' ? 'on' : '') + '" data-scope="all">' + esc(T('scopeTeam')) + '</button>' : '') +
        /* v10.428: الصلاحية مقفولة؟ رسالة واضحة بدل قايمة ناقصة أو فاضية */
        (!teamOk ? '<div class="note" id="scopeOffNote" style="margin:8px 0 2px">' + esc(T('scopeTeamOff')) + '</div>' : '') +
        '</div>';
    } catch (e) {}
    if (state.groupBy === 'brand') {
      const groups = new Map();
      shown.forEach(d => {
        const b = brandOf(d);
        if (!groups.has(b)) groups.set(b, []);
        groups.get(b).push(d);
      });
      Array.from(groups.entries())
        .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
        .forEach(([brand, items]) => {
          items.sort((x, y) => (x.createdAt < y.createdAt ? 1 : -1));
          html += groupHead(brand, items.length);
          items.forEach(d => { html += deviceRow(d, true); });
          html += '</div>';
        });
    } else {
      const groups = new Map();
      shown.forEach(d => {
        const k = dayKey(new Date(d.createdAt));
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(d);
      });
      groups.forEach((items, k) => {
        const dt = new Date(items[0].createdAt);
        let label = longDay(dt);
        if (k === todayKey()) label = T('dayToday') + ' · ' + label;
        else if (k === yesterdayKey()) label = T('dayYest') + ' · ' + label;
        html += groupHead(label, items.length);
        items.forEach(d => { html += deviceRow(d, false); });
        html += '</div>';
      });
    }

    if (rows.length > shown.length) {
      html += '<button class="btn ghost" id="listMore" type="button" style="width:100%;margin:10px 0 4px"><span>' +
        esc(T('listMore', { n: num(rows.length - shown.length) })) + '</span></button>';
    }
    body.innerHTML = html;
    try {
      $$('#recScopeBar button').forEach((b) => b.addEventListener('click', () => {
        state.recScope = b.dataset.scope === 'all' ? 'all' : 'mine';
        renderList();
      }));
    } catch (e) {}
    body.querySelectorAll('.dev').forEach(el => {
      el.addEventListener('click', (ev) => {
        const ab = ev.target.closest('[data-approve-model]');
        if (ab) { ev.stopPropagation(); approveModel(ab.dataset.approveModel); return; }
        openDetail(el.dataset.id);
      });
    });
    const more = $('#listMore');
    if (more) more.addEventListener('click', () => { state.listLimit = limit + 40; renderList(); });
  }

  /* ---------------- detail ---------------- */
  function setSaveLabel() {
    const btn = $('#btnSave');
    if (!btn) return;
    const sp = btn.querySelector('span');
    if (sp) sp.textContent = state.editId ? T('saveEdit') : T('actSave');
  }

  function startEdit(rec) {
    if (!rec) return;
    state.editId = rec.id;
    const d = state.draft;
    const sr = String(rec.sr || '').split('|');
    d.code = rec.code || '';
    d.name = rec.name || '';
    d.imei1 = rec.imei1 || '';
    d.imei2 = rec.imei2 || '';
    d.serial = rec.serial || '';
    d.storage = sr[0] || '';
    d.ram = sr[1] || '';
    d.colour = rec.colour || '';
    d.barcode = rec.barcode || '';
    d.sr = [d.storage, d.ram].filter(Boolean).join('|');
    /* v10.397: الحقول كانت بتتفضّى لما setTab('scan') يعيد رسم الشاشة بعد ما نكتب القيم،
       فالفورم كان بيفتح فاضي والتعديل بيمسح باقي الحقول. بنكتب القيم بعد الرسم وبعد أول فريم. */
    const paintDraftValues = () => {
      const dd = state.draft || {};
      Object.keys(FIELD_IDS).forEach(k => { const el = $(FIELD_IDS[k]); if (el) el.value = dd[k] || ''; });
      /* v10.421: الخانة الموحّدة «مساحة|رام» كانت بتفضل بقيمة جهاز قديم */
      const srBox = $('#fSR');
      if (srBox) srBox.value = dd.sr || [dd.storage, dd.ram].filter(Boolean).join('|');
      try { paintImei(); } catch (e) {}
    };
    state.forceDup = false;
    state.forceName = false;
    state.suggestName = '';
    $('#suggestBox').hidden = true;
    const errEl = $('#scanErr'); if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
    hideDupWarn();
    const bar = $('#editBar');
    if (bar) { bar.hidden = false; const t = $('#editBarTxt'); if (t) t.textContent = T('editBanner'); }
    try { closeReviewSheet(); } catch (e) {}
    setTab('scan');
    setCamCollapsed(true);
    paintDraftValues();
    refreshFields();
    paintDraftValues();
    requestAnimationFrame(() => { try { paintDraftValues(); } catch (e) {} });
    setTimeout(() => { try { paintDraftValues(); } catch (e) {} }, 250);
    setSaveLabel();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  function endEdit(clear) {
    state.editId = '';
    state.dupDraft = null;
    const bar = $('#editBar');
    if (bar) bar.hidden = true;
    setSaveLabel();
    if (clear !== false) clearDraft();
  }

  /* «اتراجع» على السيرفر: الحالة مش محلية، فمش بترجع بعد تحديث أو تثبيت */
  async function postReview(ids, reviewed) {
    const list = (ids || []).filter(Boolean).slice(0, 200);
    if (!list.length) return false;
    /* v10.267: التغيير محلي الأول — «رجّع للمراجعة» يشتغل على السجل المحلي حتى لو السيرفر مش متاح */
    const flag0 = reviewed !== false;
    list.forEach((id) => {
      const d = (state.devices || []).find((x) => x.id === id);
      if (!d) return;
      d.reviewed = flag0; d.reviewedAt = flag0 ? Date.now() : 0; d.dirty = true; d.updatedAt = Date.now();
      try { DB.update(d).catch(() => {}); } catch (e) {}
    });
    try { renderList(); } catch (e) {}
    const cfg = syncCfg && syncCfg();
    if (!cfg || !cfg.code) return true;
    try {
      let hdrs = { 'content-type': 'application/json', 'x-team-code': cfg.code, 'x-device-id': cfg.deviceId };
      try { if (typeof authHeaders === 'function') hdrs = Object.assign(hdrs, authHeaders()); } catch (e) {}
      const r = await fetch(SYNC_BASE + '/records/review', {
        method: 'POST',
        headers: hdrs,
        body: JSON.stringify({ ids: list, reviewed: reviewed !== false })
      });
      if (!r.ok) return false;
      /* نحدّث النسخة المحلية كمان عشان القايمة تتفلتر صح على طول */
      const flag = reviewed !== false;
      list.forEach((id) => {
        const d = (state.devices || []).find((x) => x.id === id);
        if (d) { d.reviewed = flag; d.reviewedAt = flag ? Date.now() : 0; }
      });
      try { renderList(); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }

  /* فلتر «للمراجعة» في القايمة: بيعرض السجلات اللي reviewed = false بس */
  function renderReviewChip() {
    const host = $('#brandChips');
    if (!host || !host.parentNode) return;
    let btn = $('#reviewFilter');
    if (!btn) {
      btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'reviewFilter';
      btn.className = 'chip';
      host.parentNode.insertBefore(btn, host);
      btn.addEventListener('click', () => {
        state.reviewFilter = !state.reviewFilter;
        haptic('tap');
        renderList();
      });
    }
    const n = (state.devices || []).filter((d) => d.reviewed === false).length;
    btn.textContent = T('reviewOnly') + ' · ' + num(n);
    btn.classList.toggle('on', state.reviewFilter === true);
  }

  /* ---------- سحب بين تاب «التيم» و«الإدارة» (أفقي بس) ---------- */
  let tSwipeDone = false;

  function teamTabSet(tab) {
    if (tab === state.teamTab) return;
    state.teamTab = tab;
    try { localStorage.setItem('dl.teamTab', tab); } catch (e) {}
    renderTeamScreen();
  }

  function wireTeamSwipe() {
    if (document.documentElement.dataset.tSwipe === '1') return;
    document.documentElement.dataset.tSwipe = '1';
    let x0 = 0, y0 = 0, dx = 0, dy = 0, intent = '', body = null, w = 0, t0 = 0, zone = '';

    const teamVisible = () => {
      const sc = $('#screen-team');
      return !!(sc && !sc.hidden && sc.querySelector('.teamtabs') && sc.querySelectorAll('.ttab-body').length > 1);
    };

    document.addEventListener('pointerdown', (e) => {
      body = null; intent = ''; zone = ''; dx = 0; dy = 0;
      if (!teamVisible()) return;
      const t = e.target;
      /* مناطق النية: حافة الشاشة = تنقّل صفحات · شريط التابات = تابات · المحتوى = لا شيء أفقي */
      const edge = e.clientX < 20 || e.clientX > (window.innerWidth - 20);
      const inTabs = !!(t.closest && t.closest('.teamtabs,[data-ttab]'));
      zone = edge ? 'edge' : (inTabs ? 'tabs' : 'content');
      if (zone !== 'tabs') return;
      body = $('#screen-team').querySelector('.ttab-body:not([hidden])');
      if (!body) return;
      x0 = e.clientX; y0 = e.clientY; t0 = performance.now();
      w = Math.max(1, $('#screen-team').getBoundingClientRect().width);
    }, true);

    document.addEventListener('pointermove', (e) => {
      if (zone !== 'tabs') return;
      /* الصفحة ممكن تتعاد رسمها أثناء السحب (مزامنة) — بنجيب العنصر الحالي كل مرة */
      if (!body || !body.isConnected) body = $('#screen-team') ? $('#screen-team').querySelector('.ttab-body:not([hidden])') : null;
      if (!body) return;
      dx = e.clientX - x0; dy = e.clientY - y0;
      if (!intent) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        intent = (Math.abs(dx) > Math.abs(dy) * 1.3) ? 'h' : 'v';
        if (intent === 'h') body.style.willChange = 'transform';
      }
      if (intent !== 'h') return;
      /* الحركة بقت للتابات: نمنع أي handler تاني (تنقّل صفحات) من أخدها */
      e.stopPropagation();
      if (e.cancelable) e.preventDefault();
      body.style.transition = 'none';
      body.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,0,0)';
    }, { capture: true, passive: false });

    const end = () => {
      let el = body;
      if (!el || !el.isConnected) el = $('#screen-team') ? $('#screen-team').querySelector('.ttab-body:not([hidden])') : null;
      body = null; zone = '';
      if (!el) { intent = ''; return; }
      if (intent === 'h') {
        const far = Math.abs(dx) > Math.max(60, w * 0.25);
        const fast = Math.abs(dx) / Math.max(1, performance.now() - t0) > 0.5;
        el.style.transition = 'transform 180ms cubic-bezier(.22,.61,.36,1)';
        if (far || fast) {
          const dir = dx < 0 ? -1 : 1;
          el.style.transform = 'translate3d(' + (dir * w) + 'px,0,0)';
          const next = state.teamTab === 'team' ? 'admin' : 'team';
          const has = !!document.querySelector('[data-ttab="' + next + '"]');
          setTimeout(() => {
            el.style.transition = ''; el.style.transform = ''; el.style.willChange = '';
            if (has) teamTabSet(next);
          }, 180);
        } else {
          el.style.transform = 'translate3d(0,0,0)';
          setTimeout(() => { el.style.transition = ''; el.style.transform = ''; el.style.willChange = ''; }, 190);
        }
      } else {
        el.style.transform = ''; el.style.transition = ''; el.style.willChange = '';
      }
      intent = '';
    };
    document.addEventListener('pointerup', end, true);
    document.addEventListener('pointercancel', end, true);
  }

  function openDetail(id) {
    const d = state.devices.find(x => x.id === id);
    if (!d) return;
    state.detailId = id;
    /* أول ما السجل يتفتح: «اتراجع» على السيرفر (الحالة على السيرفر مش محلية) */
    if (d.reviewed !== true) { try { postReview([id], true); } catch (e) {} }
    const rows = [
      ['IMEI 1', d.imei1, true],
      ['IMEI 2', d.imei2 || T('dNone'), true],
      [T('colSR'), srText(d) || T('dNone'), true],
      [T('colColour'), colourBoxLabel(d.colour, d.name) || T('dNone'), false],
      [T('colSerial'), d.serial || T('dNone'), true],
      [T('dCode'), d.code || T('dNone'), true],
      [T('colBarcode'), d.barcode || T('dNone'), true],
      /* v10.523: باركود ستيكر المحل في سطر لوحده — ممنوع يختلط بباركود المنتج */
      [T('colShopBarcode'), d.shopBarcode || T('dNone'), true],
      [T('dAdded'), uiDate(d.createdAt) + ' · ' + uiClock(new Date(d.createdAt)), false]
    ];
    $('#detailCard').innerHTML =
      '<h3>' + esc(d.name || d.code || T('dTitle')) + '</h3>' +
      '<div class="dgrid">' + rows.map(r =>
        '<div class="dfield"><span>' + esc(r[0]) + '</span><b class="' + (r[2] ? '' : 'ar') + '">' + esc(r[1]) + '</b></div>'
      ).join('') + '</div>' +
      '<div class="drow">' +
      '<button class="btn ghost" id="dEdit" type="button"><svg width="16" height="16"><use href="#i-pen"/></svg><span>' + esc(T('dEdit')) + '</span></button>' +
      '<button class="btn ghost" id="dCopy" type="button"><svg width="16" height="16"><use href="#i-copy"/></svg><span>' + esc(T('dCopy')) + '</span></button>' +
      '<button class="btn ghost" id="dReview" type="button"><span>' + esc(T('backToReview')) + '</span></button>' +
      '<button class="btn ghost" id="dDel" type="button" style="color:#FF8A8A"><svg width="16" height="16"><use href="#i-trash"/></svg><span>' + esc(T('dDelete')) + '</span></button>' +
      '</div>' +
      '<button class="btn primary" id="dClose" type="button"><span>' + esc(T('dClose')) + '</span></button>';
    $('#detail').hidden = false;

    const ed = $('#dEdit');
    if (ed) ed.addEventListener('click', () => { $('#detail').hidden = true; startEdit(d); });
    $('#dCopy').addEventListener('click', async () => {
      const txt = [d.imei1, d.imei2].filter(Boolean).join('\n');
      try { await navigator.clipboard.writeText(txt); toast(T('dCopied')); } catch (e) { toast(T('dCopied')); }
    });
    $('#dDel').addEventListener('click', async () => {
      /* v10.464 (35z): تأكيد جوه التطبيق بدل confirm() — الـwebview بيمنع الحوار
         فيبقى الزرار ميت من غير أي رسالة. لو المتصفح رفض الحوار بنكمّل بشيت التطبيق. */
      let ok = false;
      try { cover('del_confirm_open', {}); } catch (e) {}
      try { actOp('dDel', true, 'شيت التأكيد فتح'); } catch (e) {}
      await new Promise((res) => {
        try { askYesNo(T('delAsk'), T('delYes'), () => { ok = true; res(); }); } catch (e) { res(); }
        setTimeout(res, 20000);
      });
      if (!ok) return;
      const rec = state.devices.find(x => x.id === id) || d;
      const ix = state.devices.findIndex(x => x.id === id);
      await markTomb(id);
      trashPush(rec);
      state.devices = state.devices.filter(x => x.id !== id);
      $('#detail').hidden = true;
      renderList(); renderSend(); refreshFields();
      toast(T('dDeleting'), false, T('undo'), async () => {
        try {
          const list = tombs().filter(t => t.id !== id);
          setTombs(list);
          const back = Object.assign({}, rec, { deleted: false, dirty: true, updatedAt: Date.now() });
          await DB.add(back);
          state.devices.splice(ix >= 0 ? ix : 0, 0, back);
          renderList(); renderSend(); refreshFields();
          toast(T('undoDone'));
          dlog('delete_undo', { id: id });
        } catch (e) { toast(T('undoFail'), true); }
      });
      /* v10.315: «اتمسح» بتتقال بس لما السيرفر يقبل المعرّف — وإلا بنقول إنه مستني */
      dlog('delete_confirmed', { id: id });
      try {
        if (typeof syncNow === 'function') {
          await syncNow(null, null, true);
          const still = tombs().some((t) => t && t.id === id);
          if (!still) toast(T('dDeleted'), false);
          else toast(T('dDeletePending'), true);
        }
      } catch (e) {}
    });
    const rv = $('#dReview');
    if (rv) rv.addEventListener('click', async () => {
      /* v10.267: الإرجاع محلي فورًا والرفع مع المزامنة — مفيش «خطأ على السيرفر» من غير نداء سيرفر */
      const ok = await postReview([id], false);
      toast(ok ? T('reviewBackDone') : T('admErrGeneric'), !ok);
      $('#detail').hidden = true;
      renderList();
    });
    $('#dClose').addEventListener('click', () => { $('#detail').hidden = true; });
  }

  /* ---------------- send ---------------- */
  function rangeRows() {
    /* v10.201: شريحة «آخر ٥» — آخر ٥ سجلات مهما كان التاريخ */
    if (state.range.last5) {
      return state.devices.slice().sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1)).slice(0, 5);
    }
    const from = state.range.from ? new Date(state.range.from + 'T00:00:00') : null;
    const to = state.range.to ? new Date(state.range.to + 'T23:59:59') : null;
    return state.devices.filter(d => {
      if (d && d.deleted) return false;   /* v10.523: المحذوف مش في الشيت ولا في المعاينة */
      const t = new Date(d.createdAt);
      if (from && t < from) return false;
      if (to && t > to) return false;
      return true;
    });
  }

  function fileName() {
    const to = (state.range.last5 || !state.range.to) ? todayKey() : state.range.to;
    const [y, m, d] = to.split('-');
    return 'DeviceLog-IMEI-' + y + '-' + m + '-' + d + '.xlsx';
  }

  function modelCell(d) {
    return d.name || d.code || '';
  }

  /* v10.333: تصدير الشيت إنجليزي دايمًا مهما كانت لغة الواجهة (طلب مجدي) */
  function sheetHeaders() {
    /* v10.472: عمودان للعضو اللي سجّل الجهاز بعد التاريخ (قرار مجدي) */
    /* v10.523: الشيت زي ما مجدي عرّفه بالظبط — ١٠ أعمدة. باركود ستيكر المحل مش هنا،
       مكانه سجل الجهاز وتفاصيله؛ لو طلبه في الشيت بعدين يبقى سطر شغل واحد. */
    return ['Model', 'Storage/RAM', 'Color', 'IMEI 1', 'IMEI 2', 'Serial', 'Barcode', 'Date', 'Member', 'Member Code'];
  }
  /* كود العضو اللي سجّل السجل — لو مش معروف يفضل فاضي (ممنوع تخمين) */
  function memberCodeOf(d) {
    const c = (d && (d.byCode || d.byEmpCode)) || '';
    return String(c || '').trim();
  }
  function myCode() {
    const m = myMember() || {};
    return String(m.empCode || m.code || m.employeeCode || '').trim();
  }
  /* v10.523: قرار مجدي — عمود اللون في الشيت إنجليزي دايمًا، مهما كانت لغة الواجهة.
     لون مش في القايمة: لو اللاتيني بتاعه موجود نستخدمه، ولو عربي بس يفضل فاضي —
     ممنوع عربي في عمود إنجليزي. */
  function colourEn(name) {
    if (!name) return '';
    const raw = String(name).trim();
    const n = raw.toLowerCase();
    const hit = COLOURS.find(c => n === String(c.ar || '').toLowerCase() || n === String(c.en || '').toLowerCase() || (c.ar && n.indexOf(String(c.ar).toLowerCase()) >= 0) || (c.en && n.indexOf(String(c.en).toLowerCase()) >= 0));
    if (hit && hit.en) return hit.en;
    if (/[\u0600-\u06FF]/.test(raw)) return '';
    return raw;
  }

  /* v10.523: «64|4» لما الاتنين معروفين، والقيمة الوحيدة لوحدها لما واحدة بس معروفة —
     كان بيطلع «64|» أو «|4» في الشيت (وآبل «256|» دايمًا). */
  function srCell(d) {
    const raw = String((d && d.sr) || '').trim();
    let st = String((d && d.storage) || '').trim();
    let rm = String((d && d.ram) || '').trim();
    if (raw.indexOf('|') >= 0) {
      const parts = raw.split('|');
      st = st || String(parts[0] || '').trim();
      rm = rm || String(parts[1] || '').trim();
    } else if (raw && !st && !rm) {
      st = raw;
    }
    if (st && rm) return st + '|' + rm;
    return st || rm || '';
  }

  function sheetRows(rows) {
    return rows.map(d => [
      modelCell(d),
      srCell(d),
      colourEn(d.colour) || '',
      d.imei1 || '',
      d.imei2 || '',
      d.serial || '',
      d.barcode || '',
      fmtDMY(d.createdAt),
      d.savedBy || '',
      memberCodeOf(d)
    ]);
  }

  function renderSend() {
    /* v10.418: «آخر ٥» بتتجاهل التاريخ — بنفضّي خانات التاريخ ونقفلها عشان مايبانش إن فيه فلتر شغال */
    const l5 = !!state.range.last5;
    ['#dFrom', '#dTo'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.disabled = l5;
      if (l5) el.value = '';
    });
    if (!l5 && !$('#dFrom').value && !state.range.from) {
      const now = new Date();
      state.range.from = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-01';
      state.range.to = todayKey();
      $('#dFrom').value = state.range.from;
      $('#dTo').value = state.range.to;
    }
    const rows = rangeRows();
    $('#sumCount').textContent = num(rows.length);
    const counts = new Map();
    rows.forEach(d => {
      const k = d.name || d.code || '—';
      counts.set(k, (counts.get(k) || 0) + 1);
    });
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]).slice(0, 6);
    /* v10.418: الشيبس دي للعرض بس — مش أزرار من غير وظيفة */
    $('#breakdown').innerHTML = top.map(([k, v]) => '<span class="bchip">' + esc(k) + ' ×' + num(v) + '</span>').join('');
    $('#fileName').textContent = fileName();
    const size = rows.length ? buildBlob(rows).size : 0;
    const rn = rows.length;
    const rkey = rn === 1 ? 'rowsMetaOne' : rn === 2 ? 'rowsMetaTwo' : (rn >= 3 && rn <= 10) ? 'rowsMetaFew' : 'rowsMeta';
    $('#fileMeta').textContent = T(rkey, { n: num(rn), size: fmtSize(size) });
    const cap = $('#rangeCap');
    if (cap) cap.textContent = rangeCaption();
    /* v10.262: فترة مقلوبة = رسالة واضحة، مش صفر بصمت */
    const se = $('#sendErr');
    if (se) {
      const inverted = !!(state.range.from && state.range.to && state.range.from > state.range.to);
      if (inverted) { se.hidden = false; se.textContent = T('rangeBad'); se.dataset.range = '1'; }
      else if (se.dataset.range === '1') { se.hidden = true; se.textContent = ''; delete se.dataset.range; }
    }
  }

  function rangeCaption() {
    /* v10.468 (تصميم-٢٧): «آخر ٥» بتفضّي خانات التاريخ — النص القديم مايفضلش معلّق فوقها */
    if (state.range.last5) return '';
    const f = state.range.from ? new Date(state.range.from + 'T00:00:00') : null;
    const t = state.range.to ? new Date(state.range.to + 'T00:00:00') : null;
    const fmt = (d) => longDay(d);
    if (f && t) return fmt(f) + '  —  ' + fmt(t);
    return '';
  }

  function buildBlob(rows) {
    return IMEIXlsx.build({
      headers: sheetHeaders(),
      rows: sheetRows(rows),
      widths: [30, 18, 13, 22, 22, 22, 20, 13, 18, 14],
      monoCols: [3, 4, 5, 6, 7],
      sheetName: 'IMEI'
    });
  }

  /* v10.83: مشاركة الأول، ولو فشلت (ديسكتوب/متصفح مش بيدعم) ننزّل عادي — ومفيش catch فاضي */
  async function shareOrDownload(blob, name, okKey) {
    const file = new File([blob], name, { type: blob.type });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      try {
        await navigator.share({ files: [file], title: name });
        if (okKey) toast(T(okKey, { name: name }));
        return true;
      } catch (e) {
        if (e && e.name === 'AbortError') return true;
        /* فشل المشاركة: بنكمل للتحميل العادي */
      }
    }
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(url); } catch (e) {} }, 8000);
    } catch (e) { toast(T('expFail'), true); return false; }
    if (okKey) toast(T(okKey, { name: name }));
    return true;
  }

  async function doExport() {
    const rows = rangeRows();
    if (!rows.length) { toast(T('emptyRange'), true); return; }
    haptic('export');
    const blob = buildBlob(rows);
    const name = fileName();
    await shareOrDownload(blob, name, 'exported');
  }

  function openPreview() {
    const rows = rangeRows();
    const headers = sheetHeaders();
    const letters = headers.map((_, i) => IMEIXlsx.colName(i));
    let html = '<table class="sheet"><thead><tr class="letters"><th></th>' +
      letters.map(l => '<th>' + l + '</th>').join('') + '</tr>' +
      '<tr><th class="rn">#</th>' + headers.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>';
    /* v10.523: المعاينة كانت بترسم ٨ خانات بس من ١٠ أعمدة — عمودَي Member و Member Code
       ما كانوش بيظهروا خالص، فالمعاينة ما كانتش مطابقة للملف المصدَّر ولا للسجل.
       دلوقتي بترسم كل عمود من نفس مصفوفة التصدير، وعدد الأعمدة بيتحسب من الهيدر. */
    const MONO = { 1: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1, 9: 1 };
    if (!rows.length) {
      html += '<tr><td colspan="' + (headers.length + 1) + '" style="text-align:center;color:#8B9CAC;padding:22px">' + esc(T('emptyRange')) + '</td></tr>';
    } else {
      const __cap = 200;
      if (rows.length > __cap) {
        html += '<tr><td colspan="' + (headers.length + 1) + '" style="text-align:center;color:#8B9CAC;padding:10px">' + esc(T('prevCapNote', { n: num(rows.length), c: num(__cap) })) + '</td></tr>';
      }
      rows.slice(0, __cap).forEach((d, i) => {
        const r = sheetRows([d])[0];
        html += '<tr><td class="rn">' + num(i + 1) + '</td>' +
          r.map((v, j) => '<td class="' + (j === 0 ? 'model' : (MONO[j] ? 'mono' : '')) + '">' + esc(v) + '</td>').join('') +
          '</tr>';
      });
    }
    html += '</tbody></table>';
    $('#sheetScroll').innerHTML = html;
    $('#modal').hidden = false;
    const sc = $('#sheetScroll');
    const hint = $('#scrollHint');
    if (hint) {
      hint.textContent = T('scrollHint');
      hint.hidden = sc.scrollWidth <= sc.clientWidth + 4;
    }
  }

  /* ---------------- crop & zoom ---------------- */
  const cropState = { url: null, base: 1, scale: 1, sel: null };

  function cropCanvas(img, x, y, w, h, factor) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * factor));
    c.height = Math.max(1, Math.round(h * factor));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, x, y, w, h, 0, 0, c.width, c.height);
    return c;
  }

  function dispScale() {
    const img = $('#cropImg');
    return img.clientWidth / (img.naturalWidth || 1);
  }

  function renderSel() {
    const sel = $('#cropSel');
    if (!cropState.sel) { sel.hidden = true; try { applyCropZoom(); } catch (e) {} return; }
    const s = dispScale();
    const r = cropState.sel;
    sel.hidden = false;
    sel.style.left = (r.x * s) + 'px';
    sel.style.top = (r.y * s) + 'px';
    sel.style.width = (r.w * s) + 'px';
    sel.style.height = (r.h * s) + 'px';
    try { applyCropZoom(); } catch (e) {}
  }

  function setZoom(z) {
    if (cropState.noZoom) z = 1;   /* v10.377: المعرض من غير زووم */
    cropState.scale = z;
    const img = $('#cropImg');
    if (img.naturalWidth) img.style.width = Math.round(img.naturalWidth * (cropState.base || 1) * z) + 'px';
    $$('#cropZoom button').forEach(b => b.classList.toggle('on', Number(b.dataset.z) === z));
    renderSel();
  }

  /* v10.297: زرار «المقصوص/الأصل» — يقفل الزووم ويرجّع الصورة كاملة */
  function wireCropZoomBtn() {
    const b = $('#cropZoomBtn');
    if (!b || b.dataset.wired) return;
    b.dataset.wired = '1';
    const paint = () => {
      b.textContent = cropZoomOn ? 'المقصوص' : 'الأصل';
      b.classList.toggle('on', !!cropZoomOn);
      b.setAttribute('aria-pressed', cropZoomOn ? 'true' : 'false');
    };
    b.addEventListener('click', () => { cropZoomOn = !cropZoomOn; paint(); applyCropZoom(); });
    paint();
  }
  /* v10.297: بعد اللقطة نعرض المنطقة اللي التطبيق بيقرا منها، مش الفريم كامل */
  let cropZoomOn = true;
  function applyCropZoom() {
    try {
      if (cropState.noZoom) { const w0 = $('#cropWrap'); if (w0) w0.style.transform = ''; return; }
      const wrap = $('#cropWrap'), img = $('#cropImg'), sel = cropState.sel;
      if (!wrap) return;
      if (!cropZoomOn || !sel || !img || !img.naturalWidth) {
        wrap.style.transform = ''; wrap.style.transformOrigin = '';
        return;
      }
      const W = img.naturalWidth, H = img.naturalHeight;
      /* v10.325: ما نزوّمش على تحديد صغير أو غلط — كان بيطلّع جزء ضبابي مكبّر
         على الآيفون والمستخدم مش شايف الملصق. الزووم بس لما التحديد يبقى معقول */
      if ((sel.w * sel.h) < W * H * 0.15) { wrap.style.transform = ''; wrap.style.transformOrigin = ''; return; }
      const k = Math.min(2.5, Math.max(1, Math.min(W / Math.max(1, sel.w), H / Math.max(1, sel.h)) * 0.9));
      const cx = ((sel.x + sel.w / 2) / W) * 100, cy = ((sel.y + sel.h / 2) / H) * 100;
      wrap.style.transformOrigin = cx + '% ' + cy + '%';
      wrap.style.transform = 'scale(' + k.toFixed(3) + ')';
    } catch (e) {}
  }
  function fitCrop() {
    const stage = $('#cropStage');
    const img = $('#cropImg');
    if (!img.naturalWidth) return;
    const sw = Math.max(60, stage.clientWidth - 16);
    const sh = Math.max(60, stage.clientHeight - 16);
    cropState.base = cropState.noZoom
      ? Math.min(sw / img.naturalWidth, sh / img.naturalHeight)   /* الصورة كاملة جوه الشاشة */
      : Math.max(sw / img.naturalWidth, sh / img.naturalHeight);
    setZoom(1);
    requestAnimationFrame(() => {
      const dx = (stage.scrollWidth - stage.clientWidth) / 2;
      const dy = (stage.scrollHeight - stage.clientHeight) / 2;
      const rtl = (document.documentElement.dir || 'rtl') === 'rtl';
      stage.scrollLeft = rtl ? -dx : dx;
      stage.scrollTop = dy;
    });
  }

  function setCropBusy(on) {
    const btn = $('#cropScan');
    if (!btn) return;
    btn.disabled = !!on;
    btn.classList.toggle('busy', !!on);
    $$('#cropZoom button').forEach(b => { b.disabled = !!on; });
  }

  function showCropFail(on, mode) {
    const el = $('#cropFail');
    if (!el) return;
    el.hidden = !on;
    if (!on) return;
    /* v10.181: مسار الصورة الكاملة مالوش علاقة بـ«المنطقة المحددة» */
    const t = $('#cropFailT'), b = $('#cropFailB');
    if (mode === 'decode') {
      if (t) t.textContent = T('imgUnsupportedT');
      if (b) b.textContent = T('imgUnsupported');
      const pk = $('#cropFailPick'); if (pk) pk.hidden = false;
      const wb = $('#cropFailWhole'); if (wb) { wb.hidden = true; wb.disabled = true; }
      const sb = $('#cropWhole'); if (sb) { sb.hidden = true; sb.disabled = true; }
    } else if (mode === 'whole') {
      if (t) t.textContent = T('cropFailWholeT');
      if (b) b.textContent = T('cropFailWholeB');
    } else {
      if (t) t.textContent = T('cropFailTitle');
      if (b) b.textContent = T('cropFailBody');
    }
  }

  function pointerToNatural(e) {
    const img = $('#cropImg');
    const rect = img.getBoundingClientRect();
    const s = dispScale() || 1;
    return {
      x: Math.max(0, Math.min(img.naturalWidth, (e.clientX - rect.left) / s)),
      y: Math.max(0, Math.min(img.naturalHeight, (e.clientY - rect.top) / s))
    };
  }

  function normRect(a, b) {
    return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
  }

  function clampRect(r, img) {
    const W = img.naturalWidth, H = img.naturalHeight;
    const w = Math.min(r.w, W), h = Math.min(r.h, H);
    return { x: Math.max(0, Math.min(W - w, r.x)), y: Math.max(0, Math.min(H - h, r.y)), w: w, h: h };
  }

  /* v10.151: تحديد التيكت أوتوماتيك في صور المعرض — نفس مسار كشف الكاميرا */
  let cropAutoOn = true;
  async function autoDetectCrop() {
    const img = $('#cropImg');
    if (!img || !img.naturalWidth) return false;
    if (cropAutoOn !== true) return false;
    try {
      const W = img.naturalWidth, H = img.naturalHeight;
      const sc = Math.min(1, 1000 / Math.max(W, H));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(W * sc)); c.height = Math.max(1, Math.round(H * sc));
      const cx = c.getContext('2d');
      cx.drawImage(img, 0, 0, c.width, c.height);
      const still = { src: c, w: c.width, h: c.height };
      let box = null;
      /* v10.324: الباركود أولًا — مكان الباركود هو أوضح دليل على الملصق،
         والطرق القديمة كانت بتختار أكبر بقعة فاتحة (خلفية الصورة) فالإطار يقع برّه */
      try {
        if (window.Scanner && Scanner.decodeMulti) {
          const codes = (await Scanner.decodeMulti(still)) || [];
          const pts = codes.filter((c) => c && isFinite(c.cx) && isFinite(c.cy));
          if (pts.length) {
            let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
            pts.forEach((c) => { if (c.cx < minX) minX = c.cx; if (c.cx > maxX) maxX = c.cx; if (c.cy < minY) minY = c.cy; if (c.cy > maxY) maxY = c.cy; });
            const spanX = Math.max(maxX - minX, c.width * 0.30);
            const spanY = Math.max(maxY - minY, c.height * 0.10);
            const padX = spanX * 0.30, padY = spanY * 1.7;
            const x0 = Math.max(0, minX - padX), x1 = Math.min(c.width, maxX + padX);
            const y0 = Math.max(0, minY - padY), y1 = Math.min(c.height, maxY + padY);
            if (x1 - x0 > 40 && y1 - y0 > 30) box = { vx: x0, vy: y0, vw: x1 - x0, vh: y1 - y0 };
          }
        }
      } catch (e) { box = null; }
      /* v10.295: وبعده كثافة النص، وبعده كاشف الباركود والطرق القديمة */
      if (!box || !box.vw || !box.vh) { try { box = textBandBox(still); } catch (e) { box = null; } }
      if (!box || !box.vw || !box.vh) { try { box = detectSticker(still); } catch (e) { box = null; } }
      if (!box || !box.vw || !box.vh) { try { box = detectLabelAdaptive(still); } catch (e) { box = null; } }
      if (!box || !box.vw || !box.vh) { try { box = labelBoxStill(still); } catch (e) { box = null; } }
      if (!box || !box.vw || !box.vh) {
        /* v10.196: مفيش ملصق؟ نقول السبب بدل ما نسكت */
        try {
          const h = $('#cropHint');
          if (h) h.textContent = T('noLabelHint');
        } catch (e) {}
        return false;
      }
      const nw = box.vw / c.width, nh = box.vh / c.height;
      if (nw * nh < 0.03 || nw * nh > 0.98 || nw < 0.15 || nh < 0.05) return false;
      cropState.sel = clampRect({ x: (box.vx / c.width) * W, y: (box.vy / c.height) * H, w: nw * W, h: nh * H }, img);
      renderSel();
      /* v10.200: أكتر من ملصق → أزرار اختيار، وبعدين الباركود يدقّق الاختيار */
      try {
        if (box.multiBoxes && box.multiBoxes.length > 1) {
          paintLabelChoices(box.multiBoxes.map((b) => clampRect({
            x: (b.vx / c.width) * W, y: (b.vy / c.height) * H,
            w: (b.vw / c.width) * W, h: (b.vh / c.height) * H
          }, img)));
        }
      } catch (e) {}
      try { refineLabelChoice(img, still, box, c, W, H); } catch (e) {}
      try {
        const h = $('#cropHint');
        if (h) h.textContent = box.multi > 1 ? T('multiLabelPick') : (cropState.noZoom ? T('cropHintNoZoom') : T('cropHint'));
        if (box.multi > 1) dlog('multi_label_box', { n: box.multi });
      } catch (e) {}
      try { toast(T('cropAutoFound')); } catch (e) {}
      return true;
    } catch (e) { return false; }
  }
  /* v10.200: كل باركود في الصورة = ملصق. نفضّل اللي فيه باركود، ولو فيه أكتر من
     باركود صالح نعرض «ملصق ١/٢» والمستخدم يختار. */
  async function refineLabelChoice(img, still, box, c, W, H) {
    try {
      if (!window.Scanner || !Scanner.decodeMulti) return;
      const list = (box && box.multiBoxes) || [];
      if (list.length < 2) return;
      /* نجرّب نفك باركود كل ملصق لوحده — اللي فيه باركود هو اللي بيتقدّم */
      const info = [];
      for (let i = 0; i < list.length && i < 4; i++) {
        const b = list[i];
        let codes = [];
        try { codes = await Scanner.decodeMulti(still, { vx: b.vx, vy: b.vy, vw: b.vw, vh: b.vh }); } catch (e) { codes = []; }
        const imei = (codes || []).filter((x) => /^\d{15}$/.test(String(x.text)) && luhn(String(x.text))).length;
        info.push({ b: b, bar: (codes || []).length, imei: imei, i: i });
      }
      const withBar = info.filter((x) => x.imei > 0);
      const order = (withBar.length ? withBar.concat(info.filter((x) => x.imei === 0)) : info);
      const rects = order.map((x) => clampRect({
        x: (x.b.vx / c.width) * W, y: (x.b.vy / c.height) * H,
        w: (x.b.vw / c.width) * W, h: (x.b.vh / c.height) * H
      }, img));
      paintLabelChoices(rects);
      /* ملصق واحد بس فيه باركود؟ نختاره من غير ما نزنّ على المستخدم */
      if (withBar.length === 1) {
        cropState.sel = rects[0];
        renderSel();
        dlog('multi_label_auto', { n: list.length, imei: withBar.length });
      } else {
        const h = $('#cropHint');
        if (h) h.textContent = T('multiLabelPick');
        dlog('multi_label_choose', { n: list.length, imei: withBar.length });
      }
      try { renderChoiceChips(cropState.multiSel || rects); } catch (e) {}
    } catch (e) {}
  }

  /* v10.200: اختيار الملصق لما يكون فيه أكتر من ملصق في الصورة */
  function paintLabelChoices(rects) {
    const wrap = $('#cropLabels') || $('#cropResults');
    if (!wrap) return;
    wrap.innerHTML = '';
    cropState.multiSel = null;
    if (!rects || rects.length < 2) return;
    cropState.multiSel = rects;
    renderChoiceChips(rects);
  }
  /* v10.200: أزرار الملصقات تفضل ظاهرة بعد القراءة كمان */
  function renderChoiceChips(rects) {
    const wrap = $('#cropLabels') || $('#cropResults');
    if (!wrap) return;
    if (wrap.id === 'cropLabels') wrap.hidden = false;
    wrap.innerHTML = '';
    const same = (a, b) => a && b && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.w - b.w) < 2;
    rects.forEach((r, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip lab';
      b.textContent = T('labelN', { n: num(i + 1) });
      if (same(cropState.sel, r)) b.classList.add('on');
      b.addEventListener('click', () => {
        cropState.sel = r;
        renderSel();
        $$('#cropLabels .chip.lab').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        const h = $('#cropHint');
        if (h) h.textContent = cropState.noZoom ? T('cropHintNoZoom') : T('cropHint');
        dlog('multi_label_pick', { i: i + 1 });
      });
      wrap.appendChild(b);
    });
  }
  function cropAutoSet(on) {
    cropAutoOn = !!on;
    const b = $('#cropAuto');
    if (b) { b.classList.toggle('on', cropAutoOn); b.setAttribute('aria-pressed', cropAutoOn ? 'true' : 'false'); b.textContent = cropAutoOn ? T('cropAutoOn') : T('cropAutoOff'); }
    if (cropAutoOn) autoDetectCrop();
  }

  /* v10.181: تصفير كامل لحالة القراءة — ممنوع أي نتيجة قديمة تفضل على الشاشة */
  function resetReadState() {
    try {
      state.draft = state.draft || {};
      Object.keys(FIELD_IDS).forEach((k) => {
        state.draft[k] = '';
        const el = $(FIELD_IDS[k]);
        if (el) el.value = '';
      });
      state.suggestName = '';
      state.unsure = {};
      state.paths = {};
      state.barcodeImei = {};
      state.serialFromBarcode = false;
      state.imei2FromOcr = false;
      state.colourFromCode = false;
      state.serialVotesTop = 0;
      state.forceDup = false;
      state.dupId = null;
      lastCodesPos = [];
      readPasses = [];
      lastStill = null;
    } catch (e) {}
    try { const sb = $('#suggestBox'); if (sb) sb.hidden = true; } catch (e) {}
    try { const cr = $('#cropResults'); if (cr) cr.innerHTML = ''; } catch (e) {}
    try { const cc = $('#cropChips'); if (cc) cc.innerHTML = ''; } catch (e) {}
    try { refreshFields(); } catch (e) {}
    try { showAppliedChips(); } catch (e) {}
  }

  /* v10.210: صورة جاهزة من الغلاف الأندرويد (كاميرا النظام) تدخل مسار الصور مباشرة */
  function receiveNativePhoto(dataUrl) {
    try {
      const s = String(dataUrl || '');
      const m = s.match(/^data:([^;,]+)?(;base64)?,(.*)$/);
      let blob = null, type = 'image/jpeg';
      if (m) {
        type = m[1] || 'image/jpeg';
        blob = m[2] ? (function () { const bin = atob(m[3]); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new Blob([u8], { type: type }); })() : new Blob([decodeURIComponent(m[3])], { type: type });
      } else if (s) {
        blob = (function () { const bin = atob(s); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new Blob([u8], { type: type }); })();
      }
      if (!blob || !blob.size) { toast(T('nativePhotoFail'), true); return false; }
      const ext = type.indexOf('png') >= 0 ? 'png' : (type.indexOf('webp') >= 0 ? 'webp' : 'jpg');
      const f = new File([blob], 'native-' + Date.now() + '.' + ext, { type: type });
      dlog('native_photo', { bytes: blob.size, type: type });
      openCrop(f);
      return true;
    } catch (e) { try { toast(T('nativePhotoFail'), true); } catch (e2) {} return false; }
  }
  try { window.__receiveNativePhoto = receiveNativePhoto; } catch (e) {}
  try { window.addEventListener('devicelog:native-photo', (ev) => { receiveNativePhoto(ev && ev.detail && (ev.detail.dataUrl || ev.detail)); }); } catch (e) {}

  /* v10.423: HEIC من الآيفون — بنحوّله JPEG على الجهاز قبل أي فك.
     لو المتصفح مش قادر، رسالة واضحة وزرار يفتح صورة تانية، ومن غير أي حلقة إعادة. */
  /* v10.523m: مفكّك HEIC بيتحمّل **وقت الحاجة بس** — الشل يفضل ١.٤١ ميجا لكل الناس،
     واللي بيختار صورة المتصفح رفضها هو الوحيد اللي بيدفع الميجا. */
  let heicDecoderP = null;
  function loadHeicDecoder() {
    if (heicDecoderP) return heicDecoderP;
    heicDecoderP = new Promise((res) => {
      try {
        /* libheif-js 1.23.7 (LGPL-3.0) — build مقسوم: لودر 91KB + wasm 1.46MB (≈481KB مضغوط).
           ممنوع يدخل في app.js ولا يتحمّل غير لما المتصفح يرفض صيغة اختارها المستخدم. */
        const s = document.createElement('script');
        s.src = 'vendor/heic/libheif.js';
        s.onload = () => res(!!(window.libheif && window.libheif.HeifDecoder));
        s.onerror = () => res(false);
        document.head.appendChild(s);
        setTimeout(() => { if (!(window.libheif && window.libheif.HeifDecoder)) res(false); }, 8000);
      } catch (e) { res(false); }
    });
    return heicDecoderP;
  }
  /* فك HEIC عن طريق libheif وترجيعه JPEG blob.
     البيلد المقسوم بيحاول يجيب الـwasm بشكل متزامن (مرفوض في المتصفح)، فبنحقنه بنفسنا
     عبر wasmBinary — وإلا بيرمي «sync fetching of the wasm failed». */
  let heifModP = null;
  async function heifModule() {
    if (heifModP) return heifModP;
    heifModP = (async () => {
      const ready = await loadHeicDecoder();
      if (!ready) return null;
      const wr = await fetch('vendor/heic/libheif.wasm');
      if (!wr.ok) return null;
      const wasm = new Uint8Array(await wr.arrayBuffer());
      return await window.libheif({ wasmBinary: wasm, locateFile: (f) => 'vendor/heic/' + f });
    })();
    return heifModP;
  }
  async function heicDecodeToJpeg(file) {
    const mod = await heifModule();
    if (!mod || !mod.HeifDecoder) return null;
    const buf = new Uint8Array(await file.arrayBuffer());
    const dec = new mod.HeifDecoder();
    const imgs = dec.decode(buf);
    if (!imgs || !imgs.length) return null;
    const img = imgs[0];
    const w = img.get_width(), h = img.get_height();
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const id = ctx.createImageData(w, h);
    await new Promise((res, rej) => { try { img.display(id, (d) => d ? res(d) : rej(new Error('display'))); } catch (e) { rej(e); } });
    ctx.putImageData(id, 0, 0);
    return await new Promise((r) => { try { cv.toBlob((b) => r(b || null), 'image/jpeg', 0.92); } catch (e) { r(null); } });
  }
  async function toJpegIfHeic(file) {
    try {
      if (!window.createImageBitmap) return null;
      const bmp = await Promise.race([
        createImageBitmap(file),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))
      ]);
      const c = document.createElement('canvas');
      c.width = bmp.width || 1; c.height = bmp.height || 1;
      c.getContext('2d').drawImage(bmp, 0, 0);
      const blob = await new Promise((res) => { try { c.toBlob(res, 'image/jpeg', 0.92); } catch (e) { res(null); } });
      try { cover('img_heic_convert', { ok: !!blob, w: c.width, h: c.height }); } catch (e) {}
      return blob || null;
    } catch (e) {
      /* v10.523h: لو createImageBitmap رفض (كروم على أندرويد مابيفكش HEIC)، بنجرّب فك عن طريق <img>
         — سفاري بيفكّها أصلاً، والمسار ده بينقذ الحالات اللي المتصفح فيها دعم جزئي */
      try {
        const url = URL.createObjectURL(file);
        const blob2 = await new Promise((res) => {
          const im = new Image();
          const done = (v) => { try { URL.revokeObjectURL(url); } catch (er) {} res(v); };
          const t = setTimeout(() => done(null), 4000);
          im.onload = () => {
            clearTimeout(t);
            try {
              const c2 = document.createElement('canvas');
              c2.width = im.naturalWidth || 1; c2.height = im.naturalHeight || 1;
              c2.getContext('2d').drawImage(im, 0, 0);
              c2.toBlob((b) => done(b || null), 'image/jpeg', 0.92);
            } catch (er) { done(null); }
          };
          im.onerror = () => { clearTimeout(t); done(null); };
          im.src = url;
        });
        try { cover('img_heic_convert', { ok: !!blob2, via: 'img', plat: platName(), err: String((e && e.message) || e).slice(0, 40) }); } catch (er) {}
        return blob2;
      } catch (e2) {
        /* المتصفح رفض — نحمّل المفكّك وقت الحاجة بس */
        try {
          const blob3 = await heicDecodeToJpeg(file);
          if (blob3) {
            try { cover('img_heic_convert', { ok: !!blob3, via: 'lazy', plat: platName() }); } catch (er) {}
            return blob3 || null;
          }
        } catch (e3) {}
        try { cover('img_heic_convert', { ok: false, err: String((e && e.message) || e).slice(0, 40), plat: platName(), lazy: 'missing' }); } catch (er) {}
        return null;
      }
    }
  }
  function openCrop(file) {
    if (!file) return;
    /* v10.523u: مسار الصور مالوش أي علاقة بالكاميرا — لا إذن ولا تشغيل */
    try { state.camAllowed = false; } catch (e) {}
    /* v10.523t: أي دخول لشاشة القص يوقف بث الكاميرا — مفيش كاميرا شغالة ورى صورة من المعرض */
    try { if (Scanner.isActive && Scanner.isActive()) { Scanner.stop(); stopWatchdogs(); stopGuide(); } } catch (er) {}
    /* v10.523i: مصدر الصورة — كاميرا التطبيق (JPEG دايمًا) ولا معرض/كاميرا النظام (ممكن HEIC) */
    try { cropState.src = String(window.__pickSrc || 'unknown'); } catch (e) {}
    const t0 = String(file.type || '').toLowerCase();
    const nm = String(file.name || '');
    cropState.fileType = t0;
    const heic = /heic|heif/.test(t0) || /\.hei[cf]$/i.test(nm) || (!t0 && /\.hei/i.test(nm));
    if (heic && !file.__converted) {
      try { cover('img_heic_seen', { type: t0 || '', size: Number(file.size) || 0 }); } catch (e) {}
      toJpegIfHeic(file).then((blob) => {
        if (blob) {
          let f2 = null;
          try { f2 = new File([blob], (nm || 'photo') + '.jpg', { type: 'image/jpeg' }); } catch (e) { f2 = blob; }
          try { f2.__converted = true; } catch (e) {}
          openCrop(f2);
        } else {
          cropImgFail();
        }
      }).catch(() => { try { cropImgFail(); } catch (e) {} });
      return;
    }
    const url = URL.createObjectURL(file);
    /* v10.377: صور المعرض — مفيش زووم خالص: قص وبس */
    cropState.noZoom = true;
    try {
      const zb = $('#cropZoom'); if (zb) zb.hidden = true;
      const zbtn = $('#cropZoomBtn'); if (zbtn) zbtn.hidden = true;
      cropZoomOn = false;
      /* التلميح مايتكلمش عن تكبير مش موجود */
      const hint = $('#cropHint');
      if (hint) hint.textContent = T('cropHintNoZoom');
    } catch (e) {}
    cropState.url = url;
    cropState.sel = null;
    cropState.angle = 0;
    cropState.multiSel = null;
    try { const cl = $('#cropLabels'); if (cl) { cl.hidden = true; cl.innerHTML = ''; } } catch (e) {}
    resetReadState();
    $('#cropResults').innerHTML = '';
    $('#cropSel').hidden = true;
    const img = $('#cropImg');
    cropState.loadFailed = false;
    cropState.failCount = 0;
    cropState.failedOnce = false;
    try { setCropBusy(true); } catch (e) {}
    /* v10.423: سقف ٣ ثواني لأي فتح صورة — الواجهة ما تتجمّدش أبدًا */
    clearTimeout(cropState.openTimer);
    cropState.openTimer = setTimeout(() => {
      try {
        if (img && img.complete && img.naturalWidth) return;
        try { cover('img_open_timeout', { type: cropState.fileType || '', size: Number(file.size) || 0 }); } catch (e) {}
        cropImgFail();
      } catch (e) {}
    }, 3000);
    img.onload = () => {
      clearTimeout(cropState.openTimer);
      try { setCropBusy(false); } catch (e) {}
      if (!img.naturalWidth) { cropImgFail(); return; }
      if (!cropState.srcImg || cropState.srcIsRotated) {
        /* نحتفظ بالصورة الأصلية عشان التدوير يشتغل من غير فقدان جودة */
        try {
          const c0 = document.createElement('canvas');
          c0.width = img.naturalWidth; c0.height = img.naturalHeight;
          c0.getContext('2d').drawImage(img, 0, 0);
          cropState.srcImg = c0;
          cropState.srcIsRotated = false;
        } catch (e) { cropState.srcImg = null; }
      }
      fitCrop();
      try { setTimeout(autoDetectCrop, 60); } catch (e) {}
    };
    img.onerror = () => { clearTimeout(cropState.openTimer); cropImgFail(); };
    img.src = url;
    try { wireCropZoomBtn(); } catch (e) {}
    $('#crop').hidden = false;
    showCropFail(false);
    try {
      const cw = $('#cropWhole'); if (cw) { cw.disabled = false; cw.hidden = false; }
      const cs = $('#cropScan'); if (cs) cs.disabled = false;
      const wb = $('#cropFailWhole'); if (wb) { wb.hidden = false; wb.disabled = false; }
      const pk = $('#cropFailPick'); if (pk) pk.hidden = true;
    } catch (e) {}
    $('#cropHint').textContent = cropState.noZoom ? T('cropHintNoZoom') : T('cropHint');
    try { const cs2 = $('#cropScan'); if (cs2) cs2.disabled = false; } catch (e) {}
    $('#cropCancel').textContent = T('cropCancel');
    try { const cd = $('#cropDone'); if (cd) cd.textContent = T('btnSave'); } catch (e) {}
    $('#cropScan').textContent = T('cropScan');
    $('#cropWhole').textContent = T('cropWhole');
    const ca = $('#cropAuto');
    if (ca) { ca.classList.toggle('on', cropAutoOn); ca.textContent = cropAutoOn ? T('cropAutoOn') : T('cropAutoOff'); }
  }

  /* v10.194: اختيار متعدد للصور — صورة ورا صورة مع «٢ من ٥» */
  function batchPaint() {
    const el = $('#cropBatch'), st = $('#cropBatchStop'), rv = $('#rvBatch'), nx = $('#cropNext');
    const txt = state.batch ? T('batchOf', { i: num(state.batch.i + 1), n: num(state.batch.files.length) }) : '';
    if (rv) { rv.hidden = !state.batch; rv.textContent = txt; }
    if (!el) return;
    if (!state.batch) { el.hidden = true; if (st) st.hidden = true; if (nx) nx.hidden = true; return; }
    el.hidden = false;
    el.textContent = txt;
    if (st) st.hidden = false;
    /* v10.276: زرار «حفظ والتالي» — يحفظ الصورة دي ويمشي على اللي بعدها */
    if (nx) nx.hidden = false;
  }
  function batchStart(files) {
    const list = Array.prototype.slice.call(files || []);
    if (list.length < 2) { state.batch = null; batchPaint(); return false; }
    state.batch = { files: list, i: 0 };
    batchPaint();
    return true;
  }
  function batchNext() {
    if (!state.batch) return false;
    state.batch.i++;
    if (state.batch.i >= state.batch.files.length) {
      state.batch = null; batchPaint();
      try { toast(T('batchDone')); } catch (e) {}
      return false;
    }
    const f = state.batch.files[state.batch.i];
    batchPaint();
    try { openCrop(f); } catch (e) {}
    return true;
  }
  function batchStop() {
    state.batch = null; batchPaint();
  }

  /* v10.194: تدوير الصورة في شاشة القص — ٩٠° كل ضغطة */
  function cropRotate(deg) {
    try {
      const img = $('#cropImg');
      const src = cropState.srcImg;
      if (!img || !src) return;
      const a = (((cropState.angle || 0) + (deg || 90)) % 360 + 360) % 360;
      cropState.angle = a;
      const w = src.width, h = src.height;
      const swap = (a === 90 || a === 270);
      /* v10.338: صور الموبايل الكبيرة كانت بتعمل canvas ضخم وtoDataURL يفشل،
         فالصورة ماكانتش بتدور والتحديد يتصفّر. بنحدّد أقصى ضلع ٢٦٠٠px. */
      const outW = swap ? h : w, outH = swap ? w : h;
      const k = Math.min(1, 2600 / Math.max(outW, outH));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(outW * k));
      c.height = Math.max(1, Math.round(outH * k));
      const x = c.getContext('2d');
      x.translate(c.width / 2, c.height / 2);
      x.rotate((a * Math.PI) / 180);
      x.drawImage(src, -w / 2, -h / 2, w, h);
      let url = '';
      try { url = c.toDataURL('image/jpeg', 0.92); } catch (e) { url = ''; }
      if (!url) { try { toast(T('rotFailed'), true); } catch (e) {} return; }
      img.onload = () => { try { fitCrop(); } catch (e) {} };
      img.src = url;
      /* التحديد يتصفّر بعد ما الصورة الجديدة تتحط، وبعدها نحاول تحديد تلقائي */
      cropState.sel = null;
      const selEl = $('#cropSel'); if (selEl) selEl.hidden = true;
      cropState.srcImg = c;
      cropState.srcIsRotated = true;
      try { setTimeout(() => { try { autoDetectCrop(); } catch (e) {} }, 120); } catch (e) {}
      dlog('crop_rotate', { deg: a, w: c.width, h: c.height });
    } catch (e) {}
  }

  /* v10.193: صورة مش قابلة للفك (HEIC) — رسالة حقيقية مش «مفيش نص» */
  function cropImgFail() {
    /* v10.423: كان بيتنفّذ ٢٨٨ مرة في ٢١٩ مللي وبيجمّد الواجهة — سقف ٣ محاولات وبعدها رسالة وبس */
    cropState.failCount = (Number(cropState.failCount) || 0) + 1;
    try { cover('img_decode_fail', { type: (cropState.fileType || ''), n: cropState.failCount }); } catch (e) {}
    if (cropState.failCount > 3) return;
    if (cropState.failedOnce) return;
    cropState.failedOnce = true;
    cropState.loadFailed = true;
    try { dlog('img_decode_fail', { type: (cropState.fileType || ''), n: cropState.failCount }); } catch (e) {}
    /* v10.351: صورة تالفة = الشاشة تتقفل، رسالة واضحة، وزرار يفتح اختيار صورة تانية */
    try {
      const cw = $('#cropWhole'); if (cw) cw.disabled = true;
      const cs = $('#cropScan'); if (cs) cs.disabled = true;
      const hadBatch = !!(state.batch && state.batch.files && state.batch.files.length > 1);
      try { closeCrop(); } catch (e) {}
      try {
        toast(T('imgUnsupported'), true, T('cropFailPick'), () => {
          try { const i = $('#fileInMain'); if (i) i.click(); } catch (e) {}
        });
      } catch (e) {}
      if (hadBatch) setTimeout(() => { try { batchNext(); } catch (e) {} }, 600);
    } catch (e) {}
  }

  function closeCrop() {
    $('#crop').hidden = true;
    if (cropState.url) { URL.revokeObjectURL(cropState.url); cropState.url = null; }
    $('#cropImg').src = '';
    cropState.sel = null;
  }

  function validModelCode(code, conf) {
    if (!code || conf < 40) return false;
    if (/^\d+$/.test(code)) return false;
    const digits = (code.match(/\d/g) || []).length;
    if (code.length >= 5 && digits >= 2 && /^[A-Z0-9][A-Z0-9\-\/\.]+$/.test(code)) return true;
    // أكواد قصيرة معروفة عند بعض الماركات (TECNO KJ6، إلخ)
    if (code.length >= 3 && /^[A-Z]{2,4}\d{1,3}$/.test(code)) return true;
    // أكواد بشرطة: HONOR ALI-NX1، HUAWEI MIS-LX9، SONY XQ-DC54
    if (code.length >= 6 && /^[A-Z0-9]{2,5}-[A-Z0-9]{2,5}$/.test(code) && /\d/.test(code)) return true;
    return false;
  }

  /* ---------- v10.157: قراءات متعددة على نفس اللقطة + دمج بالأغلبية ---------- */
  let lastStill = null, readPasses = [];
  /* v10.162: قراءة مبدئية من الكاميرا الحية — مش بتتكتب على المسودة */
  let livePreview = null, livePasses = [], liveBusy = false;
  function normVal(v) { return String(v == null ? '' : v).replace(/[\s\u200f\u200e\-]/g, '').toUpperCase(); }
  function stillVariant(still, k) {
    const filters = ['', 'contrast(1.35)', 'brightness(1.12) contrast(1.12)', 'grayscale(1) contrast(1.5)', 'brightness(0.92) contrast(1.25)'];
    const scale = k === 4 ? 1.35 : 1;
    const w = Math.round(still.w * scale), h = Math.round(still.h * scale);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    if (!ctx) return still;
    try { ctx.filter = filters[k] || ''; } catch (e) {}
    ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
    return { src: c, w: w, h: h, kind: 'canvas', variant: k };
  }
  /* دمج: الأغلبية لكل حقل، الحقل اللي فشل في قراءة يتكمّل من قراءة تانية، والتعادل = مش متأكد */
  function mergePasses(passes) {
    const keys = ['name', 'model', 'storage', 'ram', 'colour', 'serial', 'imei1', 'imei2'];
    const fields = {}, conf = {}, stat = {};
    keys.forEach((k) => {
      const votes = {};
      let seen = 0;
      (passes || []).forEach((p) => {
        const v = p && p.fields && p.fields[k];
        if (!v) return;
        seen++;
        const nv = normVal(v);
        if (!nv) return;
        if (!votes[nv]) votes[nv] = { c: 0, raw: v };
        votes[nv].c++;
      });
      const list = Object.keys(votes).map((x) => ({ v: x, c: votes[x].c, raw: votes[x].raw })).sort((a, b) => b.c - a.c);
      if (!list.length) { fields[k] = ''; conf[k] = 0; stat[k] = { seen: seen, agree: 0, tie: false }; return; }
      const tie = list.length > 1 && list[0].c === list[1].c;
      fields[k] = list[0].raw;
      conf[k] = tie ? -1 : list[0].c;
      stat[k] = { seen: seen, agree: list[0].c, tie: tie, variants: list.length };
    });
    return { fields: fields, conf: conf, stat: stat, passes: (passes || []).length };
  }
  /* v10.234: «إعادة القراءة» بقت في شاشة المراجعة بس.
     بتقفل المراجعة وترجع للكاميرا، والقيم اللي عدّلها المستخدم بتفضل زي ما هي
     حتى لو رجع من غير تصوير، ولو صوّر تاني القراءة مش بتلمس اللي عدّله بإيده. */
  function rereadManualSnapshot() {
    const d = state.draft || {};
    const rf = state.readFields || {};
    const keep = {};
    ['imei1', 'imei2', 'serial', 'name', 'code', 'storage', 'ram', 'colour'].forEach((k) => {
      const cur = String(d[k] || '').trim();
      if (!cur) return;
      const read = String(rf[k] || '').trim();
      if (cur !== read) keep[k] = cur;
    });
    state.rereadManual = keep;
    return keep;
  }
  function rereadFromReview() {
    try { rereadManualSnapshot(); } catch (e) { state.rereadManual = null; }
    try { dlog('reread_open', { keep: Object.keys(state.rereadManual || {}).length }); } catch (e) {}
    closeReviewSheet();
    try { retakePhoto(); } catch (e) {}
  }
  async function reReadStill(where) {
    if (!lastStill) return null;
    const t0 = Date.now();
    const before = Object.assign({}, state.draft);
    const pass = (readPasses || []).length;
    /* v10.295: أول قراءة على الصورة الأصلية بدقتها الكاملة — الفلاتر للتمريرات اللي بعدها */
    const variant = pass === 0 ? lastStill : stillVariant(lastStill, pass % 5);
    let fields = {};
    try {
      const r = await analyzeStill(variant);
      fields = (r && r.fields) || {};
    } catch (e) { fields = {}; }
    readPasses.push({ fields: fields, variant: pass % 5, ms: Date.now() - t0 });
    const merged = mergePasses(readPasses);
    /* اليدوي يغلب: أي حقل عدّله المستخدم بإيده مش بيتغيّر */
    const rf0 = state.readFields || {};
    const manual = {};
    ['name', 'model', 'storage', 'ram', 'colour', 'serial', 'imei1', 'imei2'].forEach((k) => {
      const key = k === 'model' ? 'code' : k;
      if (rf0[key] && before[k] && String(before[k]) !== String(rf0[key])) manual[k] = true;  /* عدّله بإيده */
    });
    Object.keys(merged.fields).forEach((k) => {
      if (manual[k]) { merged.fields[k] = before[k]; return; }
      /* v10.295: قيمة قديمة من قراءة سابقة مايفضلش عالقة لو القراءة الجديدة بتقول غيرها.
         القراءة الجديدة هي الأساس، والخلاف بس بيعلّم الحقل «مش متأكد». */
      const fresh = fields[k] || '';
      if (!fresh) return;
      const cur = String(state.draft[k] || '');
      if (cur && cur !== String(fresh)) {
        merged.fields[k] = fresh;
        if (['colour', 'storage', 'ram', 'serial', 'imei1', 'imei2'].indexOf(k) >= 0) {
          state.unsure = state.unsure || {};
          state.unsure[k] = true;
        }
        try { state.draft[k] = ''; } catch (e) {}
      }
    });
    try { applyOcrFields(merged.fields, 90, true); } catch (e) {}
    /* v10.295: تأكيد حقول المواصفات بعد الدمج (الرام كانت بتضيع في المسار ده) */
    try {
      const iph2 = /iphone|ipad|apple/i.test(String(merged.fields.model || '') + ' ' + String(state.draft.code || ''));
      if (merged.fields.ram && !state.draft.ram && !iph2) setDraftField('ram', String(merged.fields.ram));
      if (merged.fields.storage && !state.draft.storage) setDraftField('storage', String(merged.fields.storage));
    } catch (e) {}
    /* الثقة: قراءة واحدة أو تعادل = «مش متأكد» */
    state.unsure = state.unsure || {};
    ['imei1', 'imei2', 'serial'].forEach((k) => {
      if (!merged.fields[k]) return;
      const st = merged.stat[k] || {};
      if (st.tie || st.agree < 2) state.unsure[k] = true;
    });
    /* لوج العينة */
    const changed = [];
    ['name', 'model', 'storage', 'ram', 'colour', 'serial', 'imei1', 'imei2'].forEach((k) => {
      const a = before[k] || '', b = state.draft[k] || '';
      if (a !== b) changed.push({ field: k, before: a, after: b });
    });
    const unread = Object.keys(merged.fields).filter((k) => !merged.fields[k]);
    const rec = {
      passes: readPasses.length,
      changed: changed,
      unread: unread,
      tie: Object.keys(merged.stat).filter((k) => merged.stat[k].tie),
      model: state.draft.name || state.draft.model || '',
      deviceId: (state.deviceId || ''),
      where: where || 'review',
      at: Date.now()
    };
    state.sampleLog = rec;
    try { dlog('reread', rec); } catch (e) {}
    return { merged: merged, rec: rec };
  }
  function reReadReset() { lastStill = null; readPasses = []; }

  /* v10.162: قراءة مبدئية من الكاميرا الحية — كل ضغطة تمريرة بمعالجة مختلفة،
     والنتيجة تتعرض في شرائح الكاميرا بس (مش بتتكتب على المسودة ولا بتتحفظ) */
  let liveUnsafe = {};
  async function liveReadPass() {
    if (liveBusy) return null;
    if (!Scanner.isActive()) return null;
    liveBusy = true;
    const btn = $('#btnLiveRead'), lbl = $('#btnLiveReadLbl');
    if (btn) btn.classList.add('busy');
    if (lbl) lbl.textContent = T('liveReading');
    try {
      const shot0 = await Scanner.captureStill($('#cam'));
      if (!shot0) return null;
      /* v10.162: القراءة من الصورة الكاملة (دقة أعلى) — analyzeStill بيدوّر الملصق بنفسه جوه الإطار.
         بنحدّ العرض على ١٢٨٠ عشان القراءة اللايف تخلص بسرعة */
      let still = shot0;
      try {
        const cap = 1280;
        if (still && still.w > cap) {
          const k = cap / still.w;
          const c = document.createElement('canvas');
          c.width = cap; c.height = Math.round(still.h * k);
          c.getContext('2d').drawImage(still.src, 0, 0, still.w, still.h, 0, 0, c.width, c.height);
          still = { src: c, w: c.width, h: c.height, kind: 'canvas' };
        }
      } catch (e) {}
      const pass = livePasses.length;
      const variant = stillVariant(still, pass % 5);
      let fields = {};
      const t0 = Date.now();
      try { const r = await analyzeStill(variant); fields = (r && r.fields) || {}; } catch (e) { fields = {}; }
      livePasses.push({ fields: fields, variant: pass % 5, ms: Date.now() - t0 });
      const merged = mergePasses(livePasses);
      livePreview = {
        name: merged.fields.name || '',
        imei1: merged.fields.imei1 || '',
        imei2: merged.fields.imei2 || '',
        serial: merged.fields.serial || '',
        storage: merged.fields.storage || '',
        ram: merged.fields.ram || '',
        colour: merged.fields.colour || '',
        code: merged.fields.model || ''
      };
      liveUnsafe = {};
      ['imei1', 'imei2', 'serial'].forEach((k) => {
        const st = merged.stat[k] || {};
        if (merged.fields[k] && (st.tie || st.agree < 2)) liveUnsafe[k] = true;
      });
      if (livePreview.imei1 && !luhn(livePreview.imei1)) liveUnsafe.imei1 = true;
      if (livePreview.imei2 && !luhn(livePreview.imei2)) liveUnsafe.imei2 = true;
      if (livePreview.serial && serialAmbiguous(livePreview.serial)) liveUnsafe.serial = true;
      if (livePreview.code && !codeKnown(livePreview.code)) liveUnsafe.code = true;
      renderCamChips();
      if (lbl) lbl.textContent = T('liveRead') + ' · ' + livePasses.length;
      liveHint(T('livePassN', { n: livePasses.length }), true);
      try { dlog('live_read', { passes: livePasses.length, variant: pass % 5, fields: merged.fields, ms: Date.now() - t0 }); } catch (e) {}
      return merged;
    } catch (e) { return null; }
    finally {
      liveBusy = false;
      if (btn) btn.classList.remove('busy');
      if (lbl) lbl.textContent = T('liveRead');
    }
  }
  function liveReadReset(repaint) {
    livePreview = null; livePasses = []; liveUnsafe = {}; lockN = 0;
    const rb = $('#btnLiveRead'); if (rb) rb.hidden = true;
    if (repaint !== false) { try { renderCamChips(); } catch (e) {} }
  }

  /* v10.366: أي استثناء جوه تطبيق الحقول يبان للمستخدم — مش حقول ناقصة بصمت */
  function applyOcrFields(f, conf, silent) {
    try { return applyOcrFieldsInner(f, conf, silent); }
    catch (e) { softFail('applyOcrFields', e, 'fieldsPartial'); }
  }
  function applyOcrFieldsInner(f, conf, silent) {
    const filled = [];
    const d = state.draft;
    /* v10.372: لون لوحده من غير أي حقل تاني = قراءة من رسمة العلبة، مش من ملصق */
    try {
      if (f && f.colour && !f.code && !f.name && !f.serial && !f.imei1 && !f.imei2 && !f.storage && !f.ram
          && !d.code && !d.name && !d.serial && !d.imei1 && !d.imei2) { delete f.colour; }
    } catch (e) {}
    /* v10.234: بعد «إعادة القراءة» أي حقل عدّله المستخدم بإيده ما يتغيّرش بالقراءة الجديدة */
    try {
      const keep = state.rereadManual;
      if (keep && f) {
        const unsure = [];
        Object.keys(keep).forEach((k) => {
          const nv = String((f[k === 'code' ? 'model' : k]) || '');
          if (nv && nv !== keep[k]) unsure.push(k);
          delete f[k];
          if (k === 'code') delete f.model;
        });
        state.rereadManual = null;
        if (unsure.length) {
          state.unsure = state.unsure || {};
          unsure.forEach((k) => { if (k === 'imei1' || k === 'imei2' || k === 'serial') state.unsure[k] = true; });
        }
      }
    } catch (e) {}
    /* v10.133: نحفظ القيم زي ما اتقرت بالظبط (قبل أي تصحيح) عشان شاشة التعلّم تفرّق بين القراءة والتصحيح */
    try {
      if (f && (f.name || f.model || f.colour || f.storage || f.ram || f.serial || f.imei1 || f.imei2)) {
        const rf = state.readFields || (state.readFields = {});
        if (f.name) rf.name = f.name;
        if (f.model) rf.code = f.model;
        if (f.colour) rf.colour = f.colour;
        if (f.storage) rf.storage = String(f.storage);
        if (f.ram) rf.ram = String(f.ram);
        if (f.serial) rf.serial = String(f.serial);
        if (f.imei1) rf.imei1 = String(f.imei1);
        if (f.imei2) rf.imei2 = String(f.imei2);
      }
    } catch (e) {}
    try {
      const raw = state.ocrRaw || (state.ocrRaw = {});
      if (f && (f.name || f.model || f.colour)) {
        raw.brand = brandOfOcr(f) || raw.brand || '';
        if (f.name) raw.name = f.name;
        if (f.model) raw.code = f.model;
        if (f.colour) raw.colour = f.colour;
        if (f.storage) raw.storage = String(f.storage);
        if (f.ram) raw.ram = String(f.ram);
        if (f.serial) raw.serial = String(f.serial);
      }
      f = applyBrandFixes(f);
    } catch (e) {}
    /* v10.295: تصحيح رقم IMEI قبل الحفظ + تعليم غير السليم «مش متأكد» بدل رميه */
    try {
      if (f) {
        ['imei1', 'imei2'].forEach((k) => {
          const raw = String(f[k] || '').replace(/\D/g, '');
          if (!raw) { f[k] = ''; return; }
          const fx = imeiRepair(raw);
          if (fx) { f[k] = fx; return; }
          f[k] = raw;
          state.unsure = state.unsure || {};
          state.unsure[k] = true;
        });
      }
    } catch (e) {}
    // IMEI 1 و2 من النص المطبوع: النص بيقول انهي واحد IMEI 1 وانهي واحد IMEI 2
    if (f.imei1 && f.imei2 && f.labeled) {
      const set = [f.imei1, f.imei2];
      const okCur = (v) => !v || set.indexOf(v) >= 0;
      if (okCur(d.imei1) && okCur(d.imei2)) {
        if (d.imei1 !== f.imei1) setDraftField('imei1', f.imei1);
        if (d.imei2 !== f.imei2) setDraftField('imei2', f.imei2);
      } else {
        if (f.imei1 && !d.imei1) setDraftField('imei1', f.imei1);
        if (f.imei2 && !d.imei2) setDraftField('imei2', f.imei2);
      }
    } else {
      if (f.imei1 && !d.imei1 && f.imei1 !== d.imei2) { setDraftField('imei1', f.imei1); filled.push('IMEI 1'); }
      if (f.imei2 && !d.imei2 && f.imei2 !== (d.imei1 || f.imei1)) { setDraftField('imei2', f.imei2); filled.push('IMEI 2'); }
    }
    if (f.serialUnsure) { markUnsure('serial', 'serial_repaired'); }
    if (f.imeiUnsure) {
      state.unsure = state.unsure || {};
      state.unsure.imei1 = !!f.imeiUnsure.imei1;
      state.unsure.imei2 = !!f.imeiUnsure.imei2;
    }
    if (f.serial) {
      const cur = String(d.serial || '').toUpperCase();
      const want = String(f.serial).toUpperCase();
      if (!cur) { setDraftField('serial', f.serial); filled.push(T('lSerial')); }
      else if (cur !== want && cur.replace(/^S(?=[A-Z0-9]{10}$)/, '') === want) { setDraftField('serial', f.serial); }
    }
    if (f.name && !d.name && f.name.length >= 4) { setDraftField('name', f.name); filled.push(T('lName')); }
    if (f.model && !d.code && validModelCode(f.model, conf || 0)) {
      /* v10.150: الكود اللي بيتقرا غلط (S↔5) بيتصلح الأول، وأي كود مش مؤكد بيتعلّم «مش متأكد» */
      const repaired = repairCode(f.model);
      const shaped = shapeRepair(repaired || f.model);
      let pickCode = codeKnown(shaped) ? shaped : (codeKnown(repaired) ? repaired : shaped);
      /* v10.295: الكود الكامل المطبوع (SM-A376BDGWMEA) أدق من المختصر — لو اتقرا، نشتق منه الأساس */
      try {
        const alt = String((state.ocrRaw && state.ocrRaw.code) || '') + ' ' + String((state.readFields && state.readFields.code) || '') + ' ' + String(f.model || '');
        const m2 = alt.match(/SM-[A-Z]\d{3,4}[A-Z]{0,2}[A-Z0-9]{2,3}[A-Z]{3}/);
        if (m2) {
          const sp = samsungSplit(m2[0]);
          if (sp && sp.base && modelFromCode(sp.base)) {
            const suffix = (/\/DS/i.test(pickCode) || /\/DS/i.test(String(f.model || ''))) ? '/DS' : '';
            pickCode = sp.base + suffix;
          }
        }
      } catch (e) {}
      /* v10.295: مش في الكتالوج؟ أقرب كود صحيح */
      /* v10.507: «أقرب كود» كان بيحط كود ماركة تانية على الصف (POCO أخد RMX5253،
         وCPH2617 أخد CPH2719). دلوقتي: لو ماركة الكود مش ماركة الصف، الخانة تفضل فاضية. */
      const __rowBrand = brandOfName(d.name || '') || brandOfName(f.name || '');
      if (!codeKnown(pickCode)) {
        const near = nearestCode(pickCode) || nearestCode(String(pickCode).replace(/\/.*$/, ''));
        /* v10.508: ممنوع نبدّل الكود بصمت — لو فيه كود قريب بنفس الماركة بنعرضه كاقتراح
           («هل تقصد؟») والخانة تتعلّم مش متأكد، بدل ما نكتب كود مش هو اللي اتقرا */
        if (near && codeKnown(near)) {
          const nb = brandOfCode(near);
          if (!__rowBrand || !nb || String(nb).toLowerCase() === String(__rowBrand).toLowerCase()) {
            state.suggestCode = near;
            state.unsure = state.unsure || {};
            state.unsure.code = true;
            dlog('code_suggest', { read: pickCode, suggest: near, rowBrand: __rowBrand || '' });
          } else {
            dlog('code_brand_mismatch', { read: pickCode, near: near, rowBrand: __rowBrand, nearBrand: nb });
          }
        }
      }
      if (pickCode && __rowBrand) {
        const cb = brandOfCode(pickCode);
        if (cb && String(cb).toLowerCase() !== String(__rowBrand).toLowerCase()) {
          dlog('code_brand_mismatch', { read: pickCode, rowBrand: __rowBrand, codeBrand: cb });
          pickCode = '';
        }
      }
      if (pickCode) setDraftField('code', pickCode);
      else { state.unsure = state.unsure || {}; state.unsure.code = true; }
      filled.push(T('lCode'));
      state.unsure = state.unsure || {};
      state.unsure.code = !codeKnown(pickCode);
      if (pickCode !== String(f.model).toUpperCase()) state.codeFixedFrom = String(f.model).toUpperCase();
    }
    if (f.storage && !d.storage) { setDraftField('storage', String(f.storage)); filled.push(T('lStorage')); }
    /* v10.295: الرام مش لآيفون — الحكم من كود/اسم القراءة نفسها مش من الاسم اللي اتكتب قبل كده */
    const iphRead = /iphone|ipad|apple/i.test(String(f.model || '') + ' ' + String(f.name || '') + ' ' + String(d.code || ''));
    if (f.ram && !d.ram && !iphRead) { setDraftField('ram', String(f.ram)); filled.push(T('lRam')); }
    if (f.colour && !d.colour) { setDraftField('colour', f.colour); filled.push(T('lColour')); }
    // الرام/اللون مش مطبوعين على الملصق؟ ناخدهم من الكاتالوج لما تكون القيمة واحدة بس
    if (!d.ram && !isIphone() && d.name) {
      const cs = catalogSpec(d.name);
      if (cs && cs.ram && cs.ram.length === 1) { setDraftField('ram', String(cs.ram[0])); filled.push(T('lRam')); }
    }
    /* v10.299: الاسم اتطابق مع الكاتالوج والكود مش مقروء → الكود من الكتالوج (كود واحد بس) */
    if ((!d.code || !codeKnown(d.code)) && d.name) {
      try {
        const cm = catalogFind(d.name);
        const codes = (cm && (cm.model_codes || (cm.code ? [cm.code] : []))) || [];
        const uniq = codes.map((c) => String(c).toUpperCase()).filter((c, i, a) => a.indexOf(c) === i);
        if (uniq.length === 1) {
          setDraftField('code', uniq[0]);
          state.unsure = state.unsure || {};
          state.unsure.code = false;
        }
      } catch (e) {}
    }
    /* v10.297: الكاتالوج عنده رام واحدة بس للموديل؟ القراءة الغلط (12 بدل 4) بتتردّ لصحها */
    if (!isIphone() && d.name) {
      try {
        const cs2 = catalogSpec(d.name);
        if (cs2 && cs2.ram && cs2.ram.length === 1 && String(d.ram || '') !== String(cs2.ram[0])) {
          setDraftField('ram', String(cs2.ram[0]));
        }
      } catch (e) {}
    }
    if (!d.colour && d.name) {
      const cs2 = catalogSpec(d.name);
      if (cs2 && cs2.colours && cs2.colours.length === 1) { setDraftField('colour', colourAr(cs2.colours[0]) || cs2.colours[0]); filled.push(T('lColour')); }
    }
    refreshFields();
    // الكلام في الرسالة لازم يعكس اللي اتكتب فعلًا (مش اللي اتجرّب واترفض)
    const real = filled.filter((lbl) => {
      if (lbl === T('lImei1') || lbl === 'IMEI 1') return !!d.imei1;
      if (lbl === T('lImei2') || lbl === 'IMEI 2') return !!d.imei2;
      if (lbl === T('lSerial')) return !!d.serial;
      if (lbl === T('lName')) return !!d.name;
      if (lbl === T('lCode')) return !!d.code;
      if (lbl === T('lStorage')) return !!d.storage;
      if (lbl === T('lRam')) return !!d.ram;
      if (lbl === T('lColour')) return !!d.colour;
      return true;
    });
    if (!silent) {
      // الرسالة تتبني بعد ما التحقق النهائي يخلص (مش قبلها)
      setTimeout(() => {
        const now = [];
        if (d.imei1 && (filled.indexOf('IMEI 1') >= 0 || filled.indexOf(T('lImei1')) >= 0)) now.push(T('lImei1'));
        if (d.imei2 && (filled.indexOf('IMEI 2') >= 0 || filled.indexOf(T('lImei2')) >= 0)) now.push(T('lImei2'));
        if (d.serial && filled.indexOf(T('lSerial')) >= 0) now.push(T('lSerial'));
        if (d.name && filled.indexOf(T('lName')) >= 0) now.push(T('lName'));
        if (d.code && filled.indexOf(T('lCode')) >= 0) now.push(T('lCode'));
        if (d.storage && filled.indexOf(T('lStorage')) >= 0) now.push(T('lStorage'));
        if (d.ram && filled.indexOf(T('lRam')) >= 0) now.push(T('lRam'));
        if (d.colour && filled.indexOf(T('lColour')) >= 0) now.push(T('lColour'));
        if (now.length) toast(T('ocrFound', { x: now.join(' · ') }));
      }, 0);
    }
    return real.length;
  }

  /* قراءة الاسم السوقي/المساحة/اللون من فريم الكاميرا اللايف */
  let guideT = null, guideBusy = false, guideTries = 0;
  let liveOcrTries = 0;
  let liveImeiVotes = { imei1: {}, imei2: {} }, liveLabelPair = null;
  function voteImei(k, v) {
    if (!v) return;
    liveImeiVotes[k][v] = (liveImeiVotes[k][v] || 0) + 1;
  }
  /* الرقم اللي اتقرأ مرتين (أو جه مع IMEI1/IMEI2 مطبوع) بس هو اللي بيتكتب.
     قراءة واحدة بس → بيتكتب لكن الشيب يبان «مش متأكد»، ومبيتكتبش فوق رقم موجود. */
  function applyLiveImeis() {
    const d = state.draft;
    state.unsure = state.unsure || {};
    ['imei1', 'imei2'].forEach((k) => {
      const votes = liveImeiVotes[k] || {};
      const list = Object.keys(votes);
      if (!list.length) return;
      // لو جدول الـTAC محمّل: TAC مش معروف = «مش متأكد». لو لسه بيحمّل: نعتمد على الأصوات
      const tacLoaded = !!(tacMap && Object.keys(tacMap).length > 0);
      // الترتيب: اللي الـTAC بتاعه معروف الأول، وبعده الأكتر أصوات
      const top = list.slice().sort((a, b) => {
        const ka = tacLoaded && tacModel(a) ? 1 : 0;
        const kb = tacLoaded && tacModel(b) ? 1 : 0;
        if (ka !== kb) return kb - ka;
        return (votes[b] || 0) - (votes[a] || 0);
      })[0];
      const tacOk = tacLoaded && !!tacModel(top);
      const sure = (liveLabelPair && liveLabelPair[k] === top) || tacOk || (!tacLoaded && votes[top] >= 2);
      if (top === d[k]) { state.unsure[k] = !sure; return; }
      if (k === 'imei2' && (top === d.imei1 || top === liveImeiVotes.imei1[top])) return;
      if (!d[k]) {
        setDraftField(k, top);
        state.unsure[k] = !sure;
        return;
      }
      // فيه رقم موجود ومختلف: منكتبش فوقه صامت — نعلّمه مش متأكد
      if (!sure) state.unsure[k] = true;
    });
    if (typeof renderCamChips === 'function') renderCamChips();
  }
  function liveOcrNeeded() { return false; }
  /* تكبير الكاميرا: زرار +/− و pinch. والـOCR بيقرا المنطقة المكبّرة زي ما هي على الشاشة */
  let camZoom = 1;
  function setCamZoom(z) {
    // مفيش digital zoom على الستريم: الصورة تفضل بالدقة الأصلية
    camZoom = 1;
    const v = $('#cam');
    if (v) v.style.transform = '';
    const lbl = $('#zoomLbl');
    if (lbl) lbl.textContent = (camZoom % 1 === 0 ? camZoom : camZoom.toFixed(1)) + '×';
  }
  function wireCamZoom() {
    const zin = $('#btnZoomIn'), zout = $('#btnZoomOut'), wrap = $('#camWrap');
    if (zin) zin.addEventListener('click', () => { haptic('tap'); setCamZoom(camZoom + 0.5); });
    if (zout) zout.addEventListener('click', () => { haptic('tap'); setCamZoom(camZoom - 0.5); });
    if (wrap && !wrap.dataset.zoomWired) {
      wrap.dataset.zoomWired = '1';
      let d0 = 0, z0 = 1;
      const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
      wrap.addEventListener('touchstart', (e) => { if (e.touches.length === 2) { d0 = dist(e.touches); z0 = camZoom; } }, { passive: true });
      wrap.addEventListener('touchmove', (e) => {
        if (e.touches.length === 2 && d0 > 0) setCamZoom(z0 * (dist(e.touches) / d0));
      }, { passive: true });
      wrap.addEventListener('touchend', () => { d0 = 0; }, { passive: true });
    }
    setCamZoom(camZoom);
  }

  /* ---------- كشف الملصق + جودة الصورة ---------- */
  /* ---------- تحليل الصورة الثابتة ---------- */
  function stillCanvas(still, maxW) {
    const scale = Math.min(1, maxW / still.w);
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(still.w * scale));
    c.height = Math.max(1, Math.round(still.h * scale));
    const ctx = c.getContext('2d');
    ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, c.width, c.height);
    return c;
  }

  /* كشف الملصق جوه الصورة الثابتة (إحداثيات الصورة الكاملة) */
  function labelBoxStill(still) {
    const maxW = 320;
    const scale = Math.min(1, maxW / still.w);
    const w = Math.max(40, Math.round(still.w * scale));
    const h = Math.max(40, Math.round(still.h * scale));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
    let img;
    try { img = ctx.getImageData(0, 0, w, h); } catch (e) { return null; }
    const d = img.data, gray = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < d.length; i += 4, k++) gray[k] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    // cw/ch بإحداثيات الصورة الكاملة، وw/h بإحداثيات النسخة الصغيرة → detectLabel بيرجّع إحداثيات الصورة
    const vis = { cx: 0, cy: 0, cw: still.w, ch: still.h, vw: still.w, vh: still.h };
    const inv = new Uint8Array(gray.length);
    for (let i = 0; i < gray.length; i++) inv[i] = 255 - gray[i];
    const a = detectLabel({ gray: gray, w: w, h: h, vis: vis });
    const b2 = detectLabel({ gray: inv, w: w, h: h, vis: vis });
    // الملصق ممكن يبقى فاتح على خلفية غامقة أو العكس: نختار الصندوق الأنسب لشكل الملصق
    const score = (r) => {
      if (!r) return -1;
      const asp = r.vw / Math.max(1, r.vh);
      const frac = (r.vw * r.vh) / (still.w * still.h);
      /* v10.523p: كان فيه بونص +0.35 لأي صندوق نسبة أضلاعه 1.2–6، فشريط الباركود العريض
         القصير بيغلب الملصق الكامل على علب آيفون الطويلة — التحديد بقى على المساحة،
         والشرايط الرفيعة جدًا بتتعاقب بدل ما تتكافأ. */
      let sc = frac;
      if (asp > 6) sc -= 0.25;
      if (frac > 0.92) sc -= 0.5;
      if (r.touch) sc -= 0.2;
      return sc;
    };
    return score(a) >= score(b2) ? a : b2;
  }

  /* قص منطقة من الصورة الثابتة بتكبير عالي (من غير تكبير أعمى فوق ٣×) */
  function stillZone(still, x0, y0, x1, y1, targetW) {
    x0 = Math.max(0, Math.min(1, x0)); y0 = Math.max(0, Math.min(1, y0));
    x1 = Math.max(0, Math.min(1, x1)); y1 = Math.max(0, Math.min(1, y1));
    if (x1 <= x0 + 0.02 || y1 <= y0 + 0.02) return null;
    const sx = Math.round(still.w * x0), sy = Math.round(still.h * y0);
    const sw = Math.max(8, Math.round(still.w * (x1 - x0))), sh = Math.max(8, Math.round(still.h * (y1 - y0)));
    const scale = Math.min(3, Math.max(1, (targetW || 2200) / sw));
    const c = document.createElement('canvas');
    c.width = Math.round(sw * scale);
    c.height = Math.round(sh * scale);
    const ctx = c.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(still.src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return c;
  }

  /* ماركة الملصق من الاسم/الكود اللي اتقرا (وبعدها TAC) */
  function labelBrand(f) {
    const t = ((f && (f.name + ' ' + f.model + ' ' + (f.line || ''))) || '').toUpperCase();
    if (/IPHONE|APPLE|IPAD/.test(t)) return 'apple';
    if (/\bSM-|SAMSUNG|GALAXY/.test(t)) return 'samsung';
    if (/REDMI|XIAOMI|POCO|MI \d|\bM2\d{3}/.test(t)) return 'xiaomi';
    if (/HONOR|HUAWEI|NOVA|MATE/.test(t)) return 'honor';
    if (/INFINIX|TECNO|ITEL|SPARK|HOT \d|CAMON|POVA/.test(t)) return 'transsion';
    if (/OPPO|VIVO|REALME|\bCPH\d|\bRMX\d|FIND X|RENO/.test(t)) return 'oppo';
    return 'generic';
  }

  /* شكل السيريال المتوقع لكل ماركة (طول + حروف/أرقام) */
  function serialShapeOk(brand, v) {
    const t = String(v || '').toUpperCase();
    if (!t) return false;
    if (brand === 'samsung') return /^[A-Z0-9]{11,12}$/.test(t);
    if (brand === 'xiaomi') return /^[A-Z0-9]{5}\/[A-Z0-9]{8,10}$/.test(t) || /^[A-Z0-9]{10,16}$/.test(t);
    if (brand === 'apple') return /^[A-Z0-9]{10,12}$/.test(t);
    return /^[A-Z0-9\/]{8,16}$/.test(t);
  }

  /* مناطق الملصق لكل ماركة (نسب من صندوق الملصق) */
  const LABEL_ZONES = {
    samsung: [
      { keys: ['imei1', 'imei2'], x0: 0.50, y0: 0.42, x1: 0.90, y1: 0.54, tw: 1200 },
      { keys: ['serial'], x0: 0, y0: 0.44, x1: 0.32, y1: 0.58, tw: 1100 },
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.52, x1: 1, y1: 1, tw: 1600 }
    ],
    xiaomi: [
      { keys: ['model'], x0: 0.02, y0: 0.44, x1: 0.45, y1: 0.52, tw: 1500 },
      { keys: ['serial'], x0: 0.55, y0: 0.19, x1: 0.95, y1: 0.28, tw: 1400 },
      { keys: ['imei1'], x0: 0.55, y0: 0.355, x1: 0.88, y1: 0.415, tw: 1400 },
      { keys: ['imei2'], x0: 0.55, y0: 0.462, x1: 0.90, y1: 0.525, tw: 1600 }
    ],
    honor: [
      { keys: ['serial'], x0: 0, y0: 0.35, x1: 0.6, y1: 0.55, tw: 1300 },
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.40, x1: 1, y1: 0.65, tw: 1500 }
    ],
    transsion: [
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.35, x1: 1, y1: 0.65, tw: 1500 },
      { keys: ['serial'], x0: 0, y0: 0.30, x1: 0.6, y1: 0.55, tw: 1300 }
    ],
    oppo: [
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.35, x1: 1, y1: 0.65, tw: 1500 },
      { keys: ['serial'], x0: 0, y0: 0.30, x1: 0.6, y1: 0.55, tw: 1300 }
    ],
    apple: [
      { keys: ['serial'], x0: 0.2, y0: 0.55, x1: 0.9, y1: 0.80, tw: 1500 },
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.40, x1: 1, y1: 0.75, tw: 1600 }
    ],
    generic: [
      { keys: ['imei1', 'imei2'], x0: 0, y0: 0.35, x1: 1, y1: 0.65, tw: 1500 },
      { keys: ['serial'], x0: 0, y0: 0.30, x1: 0.6, y1: 0.55, tw: 1300 }
    ]
  };

  /* كشف الملصق بعتبة محلية (adaptive): أفتح/أغمق منطقة كبيرة بنسبة أبعاد معقولة */
  function detectLabelAdaptive(still) {
    const maxW = 360;
    const sc = Math.min(1, maxW / still.w);
    const w = Math.max(40, Math.round(still.w * sc)), h = Math.max(40, Math.round(still.h * sc));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    try { ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h); } catch (e) { return null; }
    let img;
    try { img = ctx.getImageData(0, 0, w, h); } catch (e) { return null; }
    const d = img.data, gray = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < d.length; i += 4, k++) gray[k] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    // عتبة محلية: متوسط النافذة 15×15
    const R = 7, mask = new Uint8Array(w * h);
    const mean = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let sum = 0, n = 0;
        for (let dy = -R; dy <= R; dy += 2) {
          const yy = y + dy; if (yy < 0 || yy >= h) continue;
          for (let dx = -R; dx <= R; dx += 2) {
            const xx = x + dx; if (xx < 0 || xx >= w) continue;
            sum += gray[yy * w + xx]; n++;
          }
        }
        mean[y * w + x] = sum / Math.max(1, n);
      }
    }
    for (let i = 0; i < gray.length; i++) mask[i] = gray[i] > mean[i] + 12 ? 1 : 0;
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
    let best = null, bestScore = 0;
    const cands = [];
    for (let st = 0; st < mask.length; st++) {
      if (!mask[st] || seen[st]) continue;
      let sp = 0; stack[sp++] = st; seen[st] = 1;
      let minX = w, maxX = 0, minY = h, maxY = 0, area = 0, sum = 0;
      while (sp) {
        const idx = stack[--sp], x = idx % w, y = (idx - x) / w;
        area++; sum += gray[idx];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
        if (x < w - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
        if (y > 0 && mask[idx - w] && !seen[idx - w]) { seen[idx - w] = 1; stack[sp++] = idx - w; }
        if (y < h - 1 && mask[idx + w] && !seen[idx + w]) { seen[idx + w] = 1; stack[sp++] = idx + w; }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const fill = area / (bw * bh);
      if (fill < 0.5) continue;
      const asp = bw / bh;
      if (asp < 0.8 || asp > 7) continue;
      const frac = (bw * bh) / (w * h);
      if (frac < 0.12 || frac > 0.95) continue;
      const score = frac * (asp > 1.2 && asp < 5 ? 1.25 : 1);
      if (score > bestScore) { bestScore = score; best = { x: minX, y: minY, w: bw, h: bh, frac: frac }; }
      cands.push({ x: minX, y: minY, w: bw, h: bh, frac: frac, score: score });
    }
    if (!best) return null;
    best.count = cands.filter((c) => c.score > bestScore * 0.35).length;
    const k = 1 / sc;
    return { vx: best.x * k, vy: best.y * k, vw: best.w * k, vh: best.h * k, frac: best.frac, adaptive: true };
  }

  /* v10.295: توسيع التباين (1%–99%) — الملصق اللي نوره مش متساوي بيتقرا غلط
     من غير التوسيع، والتوسيع ظبّط قراءة الـIMEI على صورة سامسونج الحقيقية */
  function boostContrast(cv) {
    try {
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      const id = ctx.getImageData(0, 0, cv.width, cv.height), d = id.data;
      let lo = 255, hi = 0;
      for (let i = 0; i < d.length; i += 4) {
        const g = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
        if (g < lo) lo = g;
        if (g > hi) hi = g;
      }
      if (hi - lo < 30) return cv;
      const k = 255 / (hi - lo);
      const lut = new Uint8Array(256);
      for (let v = 0; v < 256; v++) lut[v] = Math.min(255, Math.max(0, Math.round((v - lo) * k)));
      for (let i = 0; i < d.length; i += 4) {
        const g = lut[(d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0];
        d[i] = d[i + 1] = d[i + 2] = g;
      }
      ctx.putImageData(id, 0, 0);
    } catch (e) {}
    return cv;
  }

  /* v10.295: كثافة الحروف/التباين جوه صندوق — المعيار الصح لاختيار منطقة الملصق */
  function inkScore(still, box) {
    try {
      if (!box || !box.vw || !box.vh) return 0;
      const maxW = 240;
      const sc = Math.min(1, maxW / Math.max(1, box.vw));
      const w = Math.max(8, Math.round(box.vw * sc)), h = Math.max(8, Math.round(box.vh * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const x = c.getContext('2d', { willReadFrequently: true });
      x.drawImage(still.src, box.vx, box.vy, box.vw, box.vh, 0, 0, w, h);
      const d = x.getImageData(0, 0, w, h).data;
      const g = new Uint8Array(w * h);
      for (let i = 0, k = 0; i < d.length; i += 4, k++) g[k] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      let e = 0, n = 0;
      for (let y = 1; y < h; y++) {
        for (let xx = 1; xx < w; xx++) {
          const i = y * w + xx;
          e += Math.abs(g[i] - g[i - 1]) + Math.abs(g[i] - g[i - w]); n++;
        }
      }
      return n ? e / n : 0;
    } catch (err) { return 0; }
  }

  /* v10.295: صندوق الملصق من كثافة النص — الشريط اللي فيه أعلى تباين/نص صغير
     (الملصق نصه أسود على أبيض ومزحوم). بيرجّع إحداثيات الصورة الكاملة. */
  function textBandBox(still) {
    try {
      const maxW = 300;
      const sc = Math.min(1, maxW / still.w);
      const w = Math.max(40, Math.round(still.w * sc)), h = Math.max(40, Math.round(still.h * sc));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
      const d = ctx.getImageData(0, 0, w, h).data;
      const g = new Uint8Array(w * h);
      for (let i = 0, k = 0; i < d.length; i += 4, k++) g[k] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
      /* عدد الحدود القوية في الصف (مش مجموع الفرق) — الحروف بتدي حدود كتير،
         والحرف/الحد الواحد الكبير بيدي حدود قليلة، فالمقياس بيفرّق النص عن أي حرف صورة */
      const rowE = new Float32Array(h);
      for (let y = 1; y < h - 1; y++) {
        let c = 0;
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          if (Math.abs(g[i] - g[i - 1]) > 22) c++;
          if (Math.abs(g[i] - g[i - w]) > 22) c++;
        }
        rowE[y] = c / w;
      }
      const R = 3, sm = new Float32Array(h);
      for (let y = 0; y < h; y++) {
        let s = 0, n = 0;
        for (let k = -R; k <= R; k++) { const yy = y + k; if (yy < 0 || yy >= h) continue; s += rowE[yy]; n++; }
        sm[y] = s / Math.max(1, n);
      }
      const minH = Math.max(5, Math.round(h * 0.04)), maxH = Math.max(minH + 4, Math.round(h * 0.32));
      let best = null;
      for (let y0 = 0; y0 < h - minH; y0++) {
        let s = 0;
        const lim = Math.min(h, y0 + maxH);
        for (let y1 = y0; y1 < lim; y1++) {
          s += sm[y1];
          const hh = y1 - y0 + 1;
          if (hh < minH) continue;
          const mean = s / hh;
          if (!best || mean > best.mean) best = { y0: y0, y1: y1, mean: mean };
        }
      }
      if (!best || !(best.mean > 0)) return null;
      /* v10.295: نمدّد الشريط فوق وتحت طول ما لسه فيه نص — الملصق كله (موديل/لون/سيريال/IMEI)
         مش الشريط الأكثف بس */
      const ext = best.mean * 0.28;
      let y0 = best.y0, y1 = best.y1;
      while (y0 > 0 && sm[y0 - 1] > ext) y0--;
      while (y1 < h - 1 && sm[y1 + 1] > ext) y1++;
      if (y1 - y0 > h * 0.45) { y0 = best.y0; y1 = best.y1; }
      const cut = best.mean * 0.18;
      while (y0 < y1 && sm[y0] < cut) y0++;
      while (y1 > y0 && sm[y1] < cut) y1--;
      if (y1 - y0 < minH) { y0 = best.y0; y1 = best.y1; }
      /* حدود أفقية: أول وآخر عمود فيه نص */
      const colE = new Float32Array(w);
      for (let x = 1; x < w - 1; x++) {
        let c = 0;
        for (let y = y0; y <= y1; y++) { const i = y * w + x; if (Math.abs(g[i] - g[i - 1]) > 22) c++; }
        colE[x] = c / Math.max(1, y1 - y0 + 1);
      }
      let cmax = 0;
      for (let x = 0; x < w; x++) if (colE[x] > cmax) cmax = colE[x];
      if (!(cmax > 0)) return null;
      let x0 = 0, x1 = w - 1;
      const ccut = cmax * 0.22;
      while (x0 < x1 && colE[x0] < ccut) x0++;
      while (x1 > x0 && colE[x1] < ccut) x1--;
      /* هامش صغير */
      const padY = Math.max(2, Math.round((y1 - y0) * 0.10));
      const padX = Math.max(2, Math.round((x1 - x0) * 0.03));
      y0 = Math.max(0, y0 - padY); y1 = Math.min(h - 1, y1 + padY);
      x0 = Math.max(0, x0 - padX); x1 = Math.min(w - 1, x1 + padX);
      const k2 = 1 / sc;
      const vx = x0 * k2, vy = y0 * k2;
      const vw = Math.max(20, (x1 - x0 + 1) * k2), vh = Math.max(16, (y1 - y0 + 1) * k2);
      if (vw / still.w < 0.35 || vh / still.h < 0.035) return null;
      /* v10.295: سطور النص جوّه الشريط من بروفايل الطاقة — كل سطر يتقرا لوحده بتكبير عالي */
      const lines = [];
      const lth = best.mean * 0.25;
      let ly0 = -1;
      for (let y = y0; y <= y1; y++) {
        const on = sm[y] > lth;
        if (on && ly0 < 0) ly0 = y;
        if ((!on || y === y1) && ly0 >= 0) {
          const e = (on && y === y1) ? y : y - 1;
          if (e - ly0 >= Math.max(2, (y1 - y0) * 0.02)) {
            lines.push({ y0: Math.max(0, ly0 * k2), y1: Math.min(still.h, (e + 1) * k2) });
          }
          ly0 = -1;
        }
      }
      return { vx: vx, vy: vy, vw: vw, vh: vh, frac: (vw * vh) / (still.w * still.h), textDensity: true, mean: best.mean, lines: lines };
    } catch (e) { return null; }
  }

  /* كشف سطور النص جوه الملصق (projection أفقية) — كل سطر على حدة */
  function labelRows(still, box) {
    const maxW = 900;
    const sw = box.vw, sh = box.vh;
    const sc = Math.min(1, maxW / sw);
    const w = Math.max(20, Math.round(sw * sc)), h = Math.max(20, Math.round(sh * sc));
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    try { ctx.drawImage(still.src, box.vx, box.vy, sw, sh, 0, 0, w, h); } catch (e) { return []; }
    let img;
    try { img = ctx.getImageData(0, 0, w, h); } catch (e) { return []; }
    const d = img.data, gray = new Uint8Array(w * h);
    for (let i = 0, k = 0; i < d.length; i += 4, k++) gray[k] = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000;
    // عتبة أوتسو
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    let total = gray.length, sumAll = 0;
    for (let v = 0; v < 256; v++) sumAll += v * hist[v];
    let wB = 0, sumB = 0, bestVar = -1, T = 128;
    for (let v = 0; v < 256; v++) {
      wB += hist[v]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const bt = wB * wF * (mB - mF) * (mB - mF);
      if (bt > bestVar) { bestVar = bt; T = v; }
    }
    // الحروف غامقة على فاتح أو العكس: نشوف مين الأقل
    const dark = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) dark[i] = gray[i] < T ? 1 : 0;
    const rowCount = new Int32Array(h);
    for (let y = 0; y < h; y++) {
      let n = 0;
      for (let x = 0; x < w; x++) n += dark[y * w + x];
      rowCount[y] = n;
    }
    const avgRow = rowCount.reduce((a, b) => a + b, 0) / h;
    const thr = Math.max(2, avgRow * 0.35);
    const rows = [];
    let y0 = -1;
    for (let y = 0; y < h; y++) {
      const on = rowCount[y] > thr;
      if (on && y0 < 0) y0 = y;
      else if (!on && y0 >= 0) { if (y - y0 >= 3) rows.push([y0, y]); y0 = -1; }
    }
    if (y0 >= 0) rows.push([y0, h]);
    // نرجّع الإحداثيات بإحداثيات الصورة، ونضم السطور القريبة
    const out = [];
    const k = sh / h;
    for (let i = 0; i < rows.length; i++) {
      const a = rows[i][0] * k, b2 = rows[i][1] * k;
      const last = out[out.length - 1];
      if (last && a - last.y1 < sh * 0.012) last.y1 = b2;
      else out.push({ y0: a, y1: b2 });
    }
    return out.map((r) => ({ x0: box.vx, x1: box.vx + box.vw, y0: box.vy + r.y0, y1: box.vy + r.y1 }));
  }

  /* التحليل الكامل على الصورة الثابتة: قراءة عامة + مناطق الملصق */
  /* حالة المعالجة: بتفضل ظاهرة على الرئيسية حتى لو خرج من شاشة الكاميرا */
  function jobSet(st, pct, text) {
    state.job = state.job || { state: 'idle' };
    state.job.state = st;
    state.job.pct = pct || 0;
    state.job.text = text || '';
    const card = $('#jobCard'), txt = $('#jobTxt'), bar = $('#jobBar'), btn = $('#jobBtn');
    if (!card) return;
    if (st === 'idle') { card.hidden = true; return; }
    card.hidden = false;
    card.classList.toggle('done', st === 'done');
    card.classList.toggle('fail', st === 'failed');
    if (txt) txt.textContent = text || (st === 'done' ? T('jobDone') : st === 'failed' ? T('jobFail') : T('jobRunning'));
    if (bar) {
      bar.style.width = Math.max(6, Math.min(100, st === 'done' ? 100 : pct || 8)) + '%';
      bar.parentElement.style.display = st === 'running' ? '' : 'none';
    }
    if (btn) {
      btn.hidden = st === 'running';
      btn.textContent = st === 'failed' ? T('jobRetry') : T('jobOpen');
    }
  }

  /* v10.345: فحص وصول الفريمات — لو البث اتقطع الشاشة متفضلش «الكاميرا جاهزة» وصورة سودا */
  function startCamStallWatch() {
    try { clearInterval(window.__camStall); } catch (e) {}
    let last = -1, stuck = 0;
    window.__camStall = setInterval(() => {
      try {
        const v = $('#cam');
        let live = false;
        try { live = !!(window.Scanner && Scanner.isActive && Scanner.isActive()); } catch (e) { live = false; }
        if (!v || !live) { clearInterval(window.__camStall); return; }
        if (v.paused) return;
        const t = v.currentTime;
        if (t === last) stuck++; else { stuck = 0; last = t; }
        if (stuck >= 4 && v.readyState < 3) {
          stuck = 0;
          const el = $('#camState');
          if (el) { el.className = 'chip'; el.textContent = T('camStalledShort'); }
          try { showHint(T('camStalled'), 'warn'); } catch (e) {}
          try { const b = $('#btnStart'); if (b) { b.hidden = false; b.querySelector('span').textContent = T('camStart'); } } catch (e) {}
        }
      } catch (e) {}
    }, 1200);
  }
  /* v10.345: شريط حالة الكاميرا لازم يرجع لحالته بعد أي قراءة — كان بيفضل «جارٍ قراءة الصورة…» للأبد */
  function camChipReset() {
    const el = $('#camState');
    if (!el) return;
    let live = false;
    try { live = !!(window.Scanner && Scanner.isActive && Scanner.isActive()); } catch (e) { live = false; }
    el.className = live ? 'chip live' : 'chip';
    el.textContent = live ? T('camLive') : T('camIdle');
  }
  let shotWatchdog = 0;
  function showShotProgress(on, pct, text) {
    const box = $('#shotProg'), bar = $('#shotProgBar'), lab = $('#shotProgL');
    if (!box) return;
    box.hidden = !on;
    /* v10.336: ما تفضلش «جارٍ قراءة الصورة…» عالقة للأبد — بعد ٢٥ ثانية نرجّع
       الواجهة لحالتها ونقول للمستخدم إنها خدت وقت أطول */
    try {
      clearTimeout(shotWatchdog);
      if (on) {
        shotWatchdog = setTimeout(() => {
          try {
            const b = $('#shotProg'); if (!b || b.hidden) return;
            showShotProgress(false);
            try { jobSet('idle', 0, ''); } catch (e) {}
            try { Scanner.stop(); } catch (e) {}
            try { toast(T('readSlow'), true, T('retakeNow'), () => { try { retakePhoto(); } catch (e) {} }); } catch (e) {}
            dlog('shot_watchdog');
          } catch (e) {}
        }, 25000);
      }
    } catch (e) {}
    if (!on) return;
    if (bar) bar.style.width = Math.max(4, Math.min(100, pct || 8)) + '%';
    if (lab && text) lab.textContent = text;
  }

  /* إعادة التصوير: نرجع الكاميرا */
  /* v10.523u: الكاميرا مش بتشتغل غير لما المستخدم يطلبها بنفسه.
     camAllowed = true بس من زرار/مسار بيقول «كاميرا». أي مسار معرض بيقفلها. */
  function camAllowedSet(on) { try { state.camAllowed = !!on; } catch (e) {} }
  function camReallyUnavailable() {
    try { return !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia); } catch (e) { return true; }
  }
  function retakePhoto() {
    showShotProgress(false);
    const sb = $('#camStable'); if (sb) sb.hidden = true;
    camFocusLocked = false;
    try { if (window.Scanner && Scanner.focusReset) Scanner.focusReset(); } catch (e) {}
    const img = $('#shotPreview');
    if (img) { img.hidden = true; img.src = ''; }
    if ($('#btnRetake')) $('#btnRetake').hidden = true;
    if ($('#btnReread')) $('#btnReread').hidden = true;
    try { reReadReset(); } catch (e) {}
    if ($('#btnStart')) $('#btnStart').hidden = false;
    const b = $('#btnStart');
    /* v10.523u: مفيش تشغيل تلقائي للكاميرا لو الجلسة دي جاية من المعرض */
    if (b && !Scanner.isActive() && state.camAllowed === true) b.click();
  }

  /* إطار القراءة: الملصق لازم يكون جواه — أي ملصق برّه بيتجاهل */
  function guideFrame(still) {
    return { vx: still.w * 0.13, vy: still.h * 0.20, vw: still.w * 0.74, vh: still.h * 0.58 };
  }
  function insideFrame(box, fr) {
    const cx = box.vx + box.vw / 2, cy = box.vy + box.vh / 2;
    return cx > fr.vx && cx < fr.vx + fr.vw && cy > fr.vy && cy < fr.vy + fr.vh;
  }

  /* ---------------- إطار التيكت (يتسحب/يتكبّر) ---------------- */
  const TK_KEY = 'dl.ticketFrame';
  const TK_DEFAULT = { x: 0.06, y: 0.26, w: 0.88, h: 0.46, auto: false };
  let tkState = null;

  function tkLoad() {
    let v = null;
    try { v = JSON.parse(localStorage.getItem(TK_KEY) || 'null'); } catch (e) { v = null; }
    if (!v || typeof v !== 'object') v = Object.assign({}, TK_DEFAULT);
    const num = (x, d) => (typeof x === 'number' && isFinite(x) ? x : d);
    const o = {
      x: Math.min(0.95, Math.max(0, num(v.x, TK_DEFAULT.x))),
      y: Math.min(0.95, Math.max(0, num(v.y, TK_DEFAULT.y))),
      w: Math.min(1, Math.max(0.12, num(v.w, TK_DEFAULT.w))),
      h: Math.min(1, Math.max(0.1, num(v.h, TK_DEFAULT.h))),
      auto: v.auto === true,
      manual: v.manual === true
    };
    if (o.x + o.w > 1) o.w = 1 - o.x;
    if (o.y + o.h > 1) o.h = 1 - o.y;
    tkState = o;
    return o;
  }

  function tkSave(push) {
    if (!tkState) return;
    try { localStorage.setItem(TK_KEY, JSON.stringify(tkState)); } catch (e) {}
    if (push !== false) { try { pushSettings(); } catch (e) {} }
  }

  /* v10.156: الفيديو بيتعرض بـobject-fit:cover — الإحداثيات النسبية للفيديو لازم تتحوّل لصندوق العرض
     قبل الرسم، وإلا الإطار بيبان مزحلق لما نسبة الكادر تختلف عن نسبة الفيديو */
  function tkPaneRect(f) {
    try {
      const cam = $('#cam');
      if (!cam || !cam.videoWidth || !cam.videoHeight) return f;
      const pane = cam.getBoundingClientRect();
      if (!pane.width || !pane.height) return f;
      const vw = cam.videoWidth, vh = cam.videoHeight;
      const s = Math.max(pane.width / vw, pane.height / vh);
      const ox = (pane.width - vw * s) / 2, oy = (pane.height - vh * s) / 2;
      let x = (ox + f.x * vw * s) / pane.width;
      let y = (oy + f.y * vh * s) / pane.height;
      let w = (f.w * vw * s) / pane.width;
      let h = (f.h * vh * s) / pane.height;
      /* v10.158: الإطار ميطلعش بره الفيو فايندر */
      w = Math.min(w, 1); h = Math.min(h, 1);
      x = Math.max(0, Math.min(x, 1 - w));
      y = Math.max(0, Math.min(y, 1 - h));
      return { x: x, y: y, w: w, h: h };
    } catch (e) { return f; }
  }
  /* v10.211: المربع البصري — مربع ١:١ في فضاء الفيديو الحقيقي، متوسط على الفيديو */
  function tkSquare() {
    try {
      const cam = $('#cam');
      const vw = cam && cam.videoWidth ? cam.videoWidth : 0;
      const vh = cam && cam.videoHeight ? cam.videoHeight : 0;
      if (!vw || !vh) return null;
      const side = Math.min(vw, vh);
      const w = side / vw, h = side / vh;
      return { x: (1 - w) / 2, y: (1 - h) / 2, w: w, h: h, auto: true, square: true };
    } catch (e) { return null; }
  }
  function tkApply() {
    const el = $('#tkFrame');
    if (!el) return;
    let raw = tkState || tkLoad();
    /* المربع الافتراضي بيتحسب من مقاس الفيديو الفعلي (مش من CSS) */
    if (raw && !raw.manual) {   /* v10.211: المربع هو الافتراضي إلا لو المستخدم سحب بإيده */
      const sq = tkSquare();
      if (sq) raw = sq;
    }
    /* v10.158: في فيو فايندر مربّع والفيديو 16:9، الإطار الافتراضي بيتحسب على المنطقة الظاهرة فعلاً */
    try {
      const cam0 = $('#cam');
      if (cam0 && cam0.videoWidth && raw && raw.auto !== true && raw.w > 0.8) {
        const pane = cam0.getBoundingClientRect();
        const vw = cam0.videoWidth, vh = cam0.videoHeight;
        if (pane.width && pane.height) {
          const s0 = Math.max(pane.width / vw, pane.height / vh);
          const ox = (pane.width - vw * s0) / 2, oy = (pane.height - vh * s0) / 2;
          const wx0 = Math.max(0, -ox / s0) / vw, wx1 = Math.min(vw, (pane.width - ox) / s0) / vw;
          const wy0 = Math.max(0, -oy / s0) / vh, wy1 = Math.min(vh, (pane.height - oy) / s0) / vh;
          const ins = 0.05;
          const ww = (wx1 - wx0) * (1 - ins * 2), wh = (wy1 - wy0) * (1 - ins * 2);
          raw = { x: wx0 + (wx1 - wx0) * ins, y: wy0 + (wy1 - wy0) * ins, w: ww, h: wh, auto: raw.auto, manual: raw.manual };
        }
      }
    } catch (e) {}
    const f = tkPaneRect(raw);
    /* v10.131: x/y إحداثيات فيزيائية من الشمال — نفس فضاء القص (كان insetInlineStart وده معكوس في RTL) */
    el.style.left = (f.x * 100) + '%';
    el.style.right = 'auto';
    el.style.insetInlineStart = 'auto';
    el.style.top = (f.y * 100) + '%';
    el.style.width = (f.w * 100) + '%';
    el.style.height = (f.h * 100) + '%';
    el.classList.toggle('auto', !!raw.auto);
    const ab = $('#btnAuto');
    if (ab) { ab.classList.toggle('on', !!raw.auto); ab.setAttribute('aria-pressed', raw.auto ? 'true' : 'false'); }
  }

  /* v10.211: المربع بيتحسب بعد ما نعرف مقاس الفيديو الفعلي */
  try {
    document.addEventListener('loadedmetadata', (ev) => {
      try { if (ev && ev.target && ev.target.id === 'cam') tkApply(); } catch (e) {}
    }, true);
  } catch (e) {}
  function tkShow(on) {
    const el = $('#tkFrame');
    if (!el) return;
    el.hidden = !on;
    /* v10.211: المربع للعرض وصندوق الكشف بيترسم معاه — مش بنخفي التاني */
    if (on) tkApply();
  }

  /* الإطار بإحداثيات نسبية (0..1) على الفيديو/الصورة */
  function tkWire() {
    const wrap = $('#camWrap');
    const frame = $('#tkFrame');
    const body = $('#tkBody');
    if (!wrap || !frame || !body || frame.dataset.wired === '1') return;
    frame.dataset.wired = '1';
    let mode = '', start = null, orig = null;
    const rel = (e) => {
      const r = wrap.getBoundingClientRect();
      return { x: (e.clientX - r.left) / Math.max(1, r.width), y: (e.clientY - r.top) / Math.max(1, r.height) };
    };
    const clamp = () => {
      const f = tkState;
      f.w = Math.min(1, Math.max(0.12, f.w));
      f.h = Math.min(1, Math.max(0.1, f.h));
      f.x = Math.min(1 - f.w, Math.max(0, f.x));
      f.y = Math.min(1 - f.h, Math.max(0, f.y));
    };
    const down = (m) => (e) => {
      e.preventDefault();
      mode = m; start = rel(e); orig = Object.assign({}, tkState);
      /* المستخدم لمس الإطار: التلقائي ميعيدش يظبطه عليه تاني */
      tkState.manual = true;
      try { frame.setPointerCapture(e.pointerId); } catch (err) {}
      haptic('tap');
    };
    const move = (e) => {
      if (!mode) return;
      e.preventDefault();
      const p = rel(e);
      const dx = p.x - start.x, dy = p.y - start.y;
      const f = tkState;
      if (mode === 'move') { f.x = orig.x + dx; f.y = orig.y + dy; }
      else if (mode === 'se') { f.w = orig.w + dx; f.h = orig.h + dy; }
      else if (mode === 'sw') { f.w = orig.w - dx; f.h = orig.h + dy; f.x = orig.x + dx; }
      else if (mode === 'ne') { f.w = orig.w + dx; f.h = orig.h - dy; f.y = orig.y + dy; }
      else if (mode === 'nw') { f.w = orig.w - dx; f.h = orig.h - dy; f.x = orig.x + dx; f.y = orig.y + dy; }
      else if (mode === 'n') { f.h = orig.h - dy; f.y = orig.y + dy; }
      else if (mode === 's') { f.h = orig.h + dy; }
      else if (mode === 'e') { f.w = orig.w + dx; }
      else if (mode === 'w') { f.w = orig.w - dx; f.x = orig.x + dx; }
      clamp();
      tkApply();
    };
    const up = () => {
      if (!mode) return;
      mode = '';
      tkSave();
    };
    body.addEventListener('pointerdown', down('move'));
    frame.querySelectorAll('.tkh').forEach((h) => h.addEventListener('pointerdown', down(h.dataset.h)));
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  /* قص الصورة الملتقطة على الإطار بس */
  /* البريفيو بيتعرض بـcover: الجزء اللي باين فعلاً هو جزء من الصورة.
     بنحوّل إحداثيات الإطار (نسبة من الصندوق الظاهر) لإحداثيات الصورة الأصلية. */
  function coverSourceRect(still) {
    const wrap = $('#camWrap');
    const vw = still.w, vh = still.h;
    if (!wrap) return { sx: 0, sy: 0, sw: vw, sh: vh };
    const r = wrap.getBoundingClientRect();
    const bw = Math.max(1, r.width), bh = Math.max(1, r.height);
    const scale = Math.max(bw / vw, bh / vh);
    const sw = bw / scale, sh = bh / scale;
    return { sx: Math.max(0, (vw - sw) / 2), sy: Math.max(0, (vh - sh) / 2), sw: Math.min(vw, sw), sh: Math.min(vh, sh) };
  }

  function tkCropStill(still) {
    const f = tkState || tkLoad();
    if (!still || !still.src) return still;
    /* v10.188: مفيش إطار يدوي ومفيش كشف تلقائي؟ الفريم كامل هو اللي بيتحلل.
       الإطار الافتراضي (شريط ٤٦٪) كان بيقص منطقة فاضية والنتیجه كل الحقول فاضية. */
    if (!f.manual && !f.autoFound) return capStill(still);
    const vis = coverSourceRect(still);
    const sx = Math.max(0, Math.round(vis.sx + f.x * vis.sw));
    const sy = Math.max(0, Math.round(vis.sy + f.y * vis.sh));
    const sw = Math.max(16, Math.min(still.w - sx, Math.round(f.w * vis.sw)));
    const sh = Math.max(16, Math.min(still.h - sy, Math.round(f.h * vis.sh)));
    if (sw >= still.w - 2 && sh >= still.h - 2) return capStill(still);
    /* قص صغير أوي بالنسبة للفريم = غالبًا منطقة فاضية → الفريم كامل */
    if (sw * sh < still.w * still.h * 0.15) return capStill(still);
    try {
      const cv = document.createElement('canvas');
      cv.width = sw; cv.height = sh;
      cv.getContext('2d').drawImage(still.src, sx, sy, sw, sh, 0, 0, sw, sh);
      return capStill({ src: cv, w: sw, h: sh, kind: still.kind || 'still', cropped: true });
    } catch (e) { return capStill(still); }
  }

  /* v10.180: سقف ٢٦٠٠ بكسل للتحليل — صورة ١٢ ميجا بتخلّي كل عملية canvas تقيلة على المين ثريد */
  function capStill(still) {
    try {
      if (!still || !still.src) return still;
      const maxSide = Math.max(still.w || 0, still.h || 0);
      if (maxSide <= 2600) return still;
      const k = 2600 / maxSide;
      const w = Math.round(still.w * k), h = Math.round(still.h * k);
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const ctx = cv.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, w, h);
      return { src: cv, w: w, h: h, kind: still.kind || 'still', scaled: true };
    } catch (e) { return still; }
  }

  /* الوضع التلقائي: يكشف التيكت في الصورة ويظبط الإطار عليه */
  function tkAutoFit(still) {
    if (!still || !tkState || !tkState.auto) return false;
    /* الإطار اتظبط بالإيد؟ التلقائي ميمسحش شغله — التلقائي بيحدد أول مرة بس */
    if (tkState.manual) return false;
    try {
      const r = labelBoxStill(still);
      if (!r || !r.vw || !r.vh) return false;
      const pad = 0.02;
      const x = Math.max(0, (r.cx || 0) / still.w - pad);
      const y = Math.max(0, (r.cy || 0) / still.h - pad);
      const w = Math.min(1 - x, (r.vw / still.w) + pad * 2);
      const h = Math.min(1 - y, (r.vh / still.h) + pad * 2);
      if (w < 0.12 || h < 0.1) return false;
      tkState.x = x; tkState.y = y; tkState.w = w; tkState.h = h;
      tkState.autoFound = true;
      tkApply(); tkSave(false);
      return true;
    } catch (e) { return false; }
  }

  let lastCodesPos = [];   /* v10.174: مواضع الباركودات في الصورة (لترتيب IMEI 1 / IMEI 2) */
  /* v10.169: فك الباركود على نسخة مصغّرة رمادي الأول (أسرع بكتير)، والدقة الكاملة fallback */
  async function decodeFastStill(still) {
    const isImei = (v) => /^\d{15}$/.test(String(v || ''));
    const gray = (src, w, h, maxW) => {
      const k = Math.min(1, maxW / w);
      const W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(src, 0, 0, w, h, 0, 0, W, H);
      try {
        const d = ctx.getImageData(0, 0, W, H);
        const a = d.data;
        for (let i = 0; i < a.length; i += 4) {
          const g = a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
          a[i] = a[i + 1] = a[i + 2] = g;
        }
        ctx.putImageData(d, 0, 0);
      } catch (e) { return null; }
      return c;
    };
    let codes = [];
    try {
      /* تمريرة واحدة سريعة الأول — لو جابت إيمي بنكتفي، وإلا بنكمّل بالخطة الكاملة */
      if (Scanner.decodeFast) codes = await Scanner.decodeFast(still.src, still.w, still.h);
      if (!codes || !codes.length) {
        const small = gray(still.src, still.w, still.h, 1280);
        if (small) codes = await Scanner.decodeSource(small, small.width, small.height);
      }
    } catch (e) { codes = []; }
    const imeiCount = (list) => (list || []).filter(isImei).length;
    if (imeiCount(codes) < 1) {
      try {
        const full = await Scanner.decodeSource(still.src, still.w, still.h);
        if ((full || []).length > codes.length) codes = full;
      } catch (e) {}
    }
    /* v10.174: لسه IMEI 2 ناقص؟ تمريرات مناطق متعددة على الملصق (تكبير + شرايح) */
    lastCodesPos = [];
    if (imeiCount(codes) < 2 && Scanner.decodeMulti) {
      try {
        let box = null;
        try { box = detectSticker(still); } catch (e) {}
        const more = await Scanner.decodeMulti(still, box);
        if (more && more.length) {
          lastCodesPos = more;
          const texts = more.map((m) => m.text);
          const merged = (codes || []).slice();
          texts.forEach((t) => { if (merged.indexOf(t) < 0) merged.push(t); });
          if (imeiCount(merged) >= imeiCount(codes)) codes = merged;
          dlog('codes_multi', { got: more.length, imei: imeiCount(codes) });
        }
      } catch (e) {}
    }
    return codes || [];
  }

  /* v10.176: تمريرة مخصصة لسطر «IMEI 2 :» — تكبير + عتبات + تصويت.
     على ملصقات سامسونج الاتنين على نفس السطر، فالشرايح بعرض الملصق كله. */
  async function readImei2Targeted(still, box, imei1) {
    const out = { tried: 0, ms: 0, votes: {}, best: '', threshold: '' };
    const t0 = Date.now();
    try {
      if (!window.OCR || !window.OCR.recognize) return out;
      const src = still.src, W = still.w, H = still.h;
      const b = (box && box.vw > 40) ? box : { vx: 0, vy: 0, vw: W, vh: H };
      const imei1C = String(imei1 || '').replace(/\D/g, '');
      const vote = {};
      const scan = async (y0, hh, binar) => {
        const cv = cropCanvas(src, b.vx, y0, b.vw, hh, 2.5);
        if (binar) {
          try {
            const ctx = cv.getContext('2d', { willReadFrequently: true });
            const im = ctx.getImageData(0, 0, cv.width, cv.height);
            const a = im.data;
            let sum = 0;
            for (let i = 0; i < a.length; i += 4) sum += (a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114);
            const mean = sum / (a.length / 4);
            for (let i = 0; i < a.length; i += 4) {
              const g = a[i] * 0.299 + a[i + 1] * 0.587 + a[i + 2] * 0.114;
              const v = g > mean ? 255 : 0;
              a[i] = a[i + 1] = a[i + 2] = v;
            }
            ctx.putImageData(im, 0, 0);
          } catch (e) {}
        }
        out.tried++;
        let o = null;
        try { o = await window.OCR.recognize(cv, null, { rotations: false, confirm: false, target: Math.min(1600, Math.max(1100, cv.width)) }); } catch (e) { return; }
        const txt = String((o && o.text) || '');
        const groups = txt.match(/\d[\d\s]{12,22}\d/g) || [];
        groups.forEach((g) => {
          const v = g.replace(/\s+/g, '');
          if (v.length === 15 && luhn(v) && v !== imei1C) vote[v] = (vote[v] || 0) + 1;
        });
      };
      /* ١) من مكان IMEI 1 لو معروف (الباركود)، وإلا فرقعة على أنصاف الملصق */
      let rows = [0.38, 0.44, 0.5, 0.56];
      try {
        if (lastCodesPos && lastCodesPos.length) {
          const p1 = lastCodesPos
            .map((m) => ({ v: String(m.text || '').replace(/\D/g, ''), cy: m.cy || 0 }))
            .filter((x) => x.v.length === 15 && (!imei1C || x.v === imei1C))
            .sort((a, c) => a.cy - c.cy)[0];
          if (p1) {
            const f = (p1.cy / 1.5) / (b.vh || 1);
            rows = [Math.max(0.05, f - 0.06), Math.max(0.05, f - 0.03), Math.max(0.05, f), Math.max(0.05, f + 0.03)];
          }
        }
      } catch (e) {}
      let hitRow = -1;
      for (let r = 0; r < rows.length; r++) {
        await scan(b.vy + b.vh * rows[r], Math.max(26, b.vh * 0.075), false);
        if (Object.keys(vote).length) { hitRow = r; await scan(b.vy + b.vh * rows[r], Math.max(26, b.vh * 0.075), true); }
        if (Object.keys(vote).length && r >= 1) break;
      }
      /* تأكيد: تمريرتين إضافيتين على نفس السطر عشان الرقم ياخد تصويت مش قراءة واحدة */
      const topCount = () => Object.keys(vote).reduce((m, k) => Math.max(m, vote[k]), 0);
      if (hitRow >= 0 && topCount() < 2) {
        await scan(b.vy + b.vh * (rows[hitRow] + 0.012), Math.max(26, b.vh * 0.07), false);
        if (topCount() < 2) await scan(b.vy + b.vh * (rows[hitRow] - 0.012), Math.max(26, b.vh * 0.08), true);
      }
      out.votes = vote;
      let best = '', bn = 0;
      Object.keys(vote).forEach((k) => { if (vote[k] > bn) { bn = vote[k]; best = k; } });
      out.best = best;
      out.threshold = bn >= 2 ? 'voted' : (bn === 1 ? 'single' : '');
    } catch (e) {}
    out.ms = Date.now() - t0;
    try {
      const got = Object.keys(out.fields || {}).filter((k) => out.fields[k] && k !== 'imeiUnsure' && k !== 'labeled');
      const missing = ['imei1', 'imei2', 'model', 'serial', 'storage', 'colour'].filter((k) => !out.fields[k]);
      logEvent('read_done', { ms: out.ms, got: got.length, missing: missing.join(',') || '-', label: out.noLabelInside ? 'none' : 'ok' });
    } catch (e) {}
    try { dlog('imei2_ocr', { tried: out.tried, ms: out.ms, best: out.best, votes: out.votes }); } catch (e) {}
    return out;
  }

  /* v10.295: سطور الملصق من مواضع الكلمات نفسها (IMEI/SN/MODEL/COLOR/GB) —
     الإحداثيات بإحداثيات الصورة الكاملة. ده بيحل مشكلة الإطار اللي كان يقع تحت الملصق */
  async function anchorRows(still) {
    try {
      const r = await window.OCR.words(still.src, { target: 1600 });
      let ws = r.words || [];
      if (!ws.length) return null;
      /* ملصق نصه عمودي (زي علب التابلت): لو مفيش لافتة، نجرّب الصورة مدوّرة ٩٠° */
      try {
        const pat0 = /(IME[I1!lWw]|S\s*\/?\s*N\b|SERIAL|MODEL|C[O0]L[O0]U?R|EID|BARCODE|\d+\s*GB|RAM|ROM)/i;
        if (!ws.some((w) => pat0.test(String(w.t || '').trim()))) {
          const rc = document.createElement('canvas');
          rc.width = still.src.height; rc.height = still.src.width;
          const rx = rc.getContext('2d');
          rx.translate(rc.width / 2, rc.height / 2); rx.rotate(Math.PI / 2);
          rx.drawImage(still.src, -still.src.width / 2, -still.src.height / 2);
          const r2 = await window.OCR.words(rc, { target: 1600 });
          const w2 = r2.words || [];
          if (w2.some((w) => pat0.test(String(w.t || '').trim()))) {
            /* نرجّع الإحداثيات لأصل الصورة */
            const k = 1 / (r2.scale || 1);
            const sw = still.src.width, sh = still.src.height;
            ws = w2.map((w) => {
              const x0 = w.x0 * k, x1 = w.x1 * k, y0 = w.y0 * k, y1 = w.y1 * k;
              /* دوران ٩٠°: (x,y) في المدوّرة → (y, H-x) في الأصل */
              return { t: w.t, x0: y0, x1: y1, y0: sw - x1, y1: sw - x0, c: w.c };
            });
          }
        }
      } catch (e) {}
      const rScale = (r.scale || 1);
      const sc = 1 / (rScale || 1);
      const pat = /(IME[I1!lWw]|S\s*\/?\s*N\b|SERIAL|MODEL|C[O0]L[O0]U?R|EID|BARCODE|\d+\s*GB|RAM|ROM)/i;
      const anchors = ws.filter((w) => pat.test(String(w.t || '').trim()));
      if (!anchors.length) return null;
      const lines = [];
      ws.slice().sort((a, b) => a.y0 - b.y0).forEach((w) => {
        const h = Math.max(4, w.y1 - w.y0);
        const cy = (w.y0 + w.y1) / 2;
        let ln = null;
        for (let i = 0; i < lines.length; i++) if (Math.abs(lines[i].cy - cy) < h * 0.65) { ln = lines[i]; break; }
        if (!ln) { ln = { cy: cy, ws: [] }; lines.push(ln); }
        ln.ws.push(w);
      });
      /* v10.295: ناخد كل السطور بين أول وآخر سطر فيه لافتة (الملصق كتلة واحدة) */
      const sortedL = lines.slice().sort((a, b) => a.cy - b.cy);
      let firstA = -1, lastA = -1;
      sortedL.forEach((L, i) => {
        if (L.ws.some((w) => pat.test(String(w.t || '').trim()))) { if (firstA < 0) firstA = i; lastA = i; }
      });
      if (firstA < 0) return null;
      const rows = [];
      sortedL.forEach((L, i) => {
        if (i < firstA || i > lastA) return;
        rows.push({
          x0: Math.min.apply(null, L.ws.map((w) => w.x0)) * sc,
          x1: Math.max.apply(null, L.ws.map((w) => w.x1)) * sc,
          y0: Math.min.apply(null, L.ws.map((w) => w.y0)) * sc,
          y1: Math.max.apply(null, L.ws.map((w) => w.y1)) * sc
        });
      });
      if (!rows.length) return null;
      rows.sort((a, b) => a.y0 - b.y0);
      const rx0 = Math.min.apply(null, rows.map((q) => q.x0)), rx1 = Math.max.apply(null, rows.map((q) => q.x1));
      const ry0 = Math.min.apply(null, rows.map((q) => q.y0)), ry1 = Math.max.apply(null, rows.map((q) => q.y1));
      const padX = Math.max(12, (rx1 - rx0) * 0.16), padY = Math.max(6, (ry1 - ry0) * 0.08);
      const bx = Math.max(0, rx0 - padX), by = Math.max(0, ry0 - padY);
      const box = {
        vx: bx, vy: by,
        vw: Math.min(still.w - bx, (rx1 - rx0) + padX * 2),
        vh: Math.min(still.h - by, (ry1 - ry0) + padY * 2),
        anchors: true, frac: 0
      };
      box.frac = (box.vw * box.vh) / (still.w * still.h);
      /* كل سطر: نمدّ اليمين شوية عشان الأرقام اللي ممكن تكون جنب اللافتة */
      const ext = Math.max(80, (rx1 - rx0) * 0.45);
      const rws = rows.map((q) => ({
        x0: Math.max(0, q.x0 - 10), x1: Math.min(still.w, q.x1 + ext),
        y0: Math.max(0, q.y0 - 4), y1: Math.min(still.h, q.y1 + 4)
      }));
      const aw = anchors.map((w) => ({ t: w.t, x0: w.x0 * sc, x1: w.x1 * sc, y0: w.y0 * sc, y1: w.y1 * sc }));
      return { box: box, rows: rws, words: aw };
    } catch (e) { return null; }
  }

  async function analyzeStill(still, onStep, onFields) {
    const out = { fields: {}, label: null, rows: [], ms: 0, stages: {}, got: {} };
    const t0 = Date.now();
    const step = (k, p) => { try { if (onStep) onStep(k, p); } catch (e) {} };
    step('prepare', 12);
    /* v10.214: تفاصيل القراءة — الأبعاد وتوقيت كل مرحلة */
    logEvent('read_start', { w: still && still.w, h: still && still.h, kind: still && still.kind });
    /* v10.211: المربع البصري للعرض بس — التحليل بيمشي على صندوق الكشف فين ما كان.
       لو مفيش صندوق، نقرا الفريم كامل (مش منطقة المربع). */
    const fr = guideFrame(still);
    /* v10.295: المسار الأساسي = شريط النص (اتأكد على صور سامسونج). مسار الكلمات
       (anchorRows) للصور اللي مفيش فيها شريط نص واضح بس — عشان مايغلطش اللي شغال */
    let bandProbe = null;
    try { bandProbe = textBandBox(still); } catch (e) { bandProbe = null; }
    let anchor = null;
    if (!bandProbe) { try { anchor = await anchorRows(still); } catch (e) { anchor = null; } }
    if (anchor && anchor.box) dlog('label_anchor', { n: (anchor.rows || []).length, x: Math.round(anchor.box.vx), y: Math.round(anchor.box.vy), w: Math.round(anchor.box.vw), h: Math.round(anchor.box.vh) });
    /* v10.503: كشف الصندوق على نسخة صغيرة (٦٠٠px) وبسقف زمن — كان بياخد ٣.٣ ثانية على الدقة الكاملة */
    let box = null;
    if (anchor && anchor.box) box = anchor.box;
    else {
      try {
        const __tB = Date.now();
        const __s = Math.min(1, 600 / Math.max(still.w, still.h));
        let __probe = still;
        if (__s < 1) {
          const __c = document.createElement('canvas');
          __c.width = Math.max(1, Math.round(still.w * __s));
          __c.height = Math.max(1, Math.round(still.h * __s));
          __c.getContext('2d').drawImage(still.src || still, 0, 0, __c.width, __c.height);
          __probe = { src: __c, w: __c.width, h: __c.height, kind: 'canvas' };
        }
        const __b = detectLabelAdaptive(__probe);
        if (__b) {
          box = { vx: __b.vx / __s, vy: __b.vy / __s, vw: __b.vw / __s, vh: __b.vh / __s, count: __b.count, anchors: __b.anchors, lines: __b.lines };
        }
        out.stages.box = Date.now() - __tB;
        dlog('box_probe', { ms: out.stages.box, scale: +__s.toFixed(3), got: !!box });
      } catch (e) { box = null; }
    }
    if (!box) {
      const b2 = labelBoxStill(still);
      if (b2 && b2.frac < 0.95) box = b2;
    }
    /* v10.213: صندوق بيغطي أغلب الفريم = كشف فاشل — ده اللي كان بيخلي OCR ياخد ٢٢ ثانية
       (لوج أحمد: box = 1440×2301 من 1440×2560). بنستبدله بمنطقة مركزية معقولة. */
    const boxArea = (b) => (b && b.vw && b.vh) ? (b.vw * b.vh) / (still.w * still.h) : 0;
    if (box && boxArea(box) > 0.55) {
      const big0 = boxArea(box);
      let smaller = null;
      try { const b3 = labelBoxStill(still); if (b3 && boxArea(b3) < big0 * 0.85) smaller = b3; } catch (e) {}
      box = smaller || { vx: still.w * 0.07, vy: still.h * 0.14, vw: still.w * 0.86, vh: still.h * 0.62, center: true };
      dlog('label_cap', { was: +big0.toFixed(2), now: +boxArea(box).toFixed(2) });
    }
    if (!box) {
      box = { vx: still.w * 0.07, vy: still.h * 0.14, vw: still.w * 0.86, vh: still.h * 0.62, center: true };
      out.noLabelInside = true;
    }
    /* v10.295: الإطار التلقائي بالكثافة النصية — الملصق نفسه مش نص الصورة */
    try {
      const band = (box && box.anchors) ? null : bandProbe;
      if (band) {
        const sB = inkScore(still, box), sN = inkScore(still, band);
        const bandFrac = (band.vw * band.vh) / (still.w * still.h);
        if (sN > sB * 1.25 && bandFrac < 0.55) {
          dlog('label_text_band', { was: [Math.round(box.vx), Math.round(box.vy), Math.round(box.vw), Math.round(box.vh)], now: [Math.round(band.vx), Math.round(band.vy), Math.round(band.vw), Math.round(band.vh)], ink: [+sB.toFixed(1), +sN.toFixed(1)] });
          box = band; box.center = false; out.noLabelInside = false;
        }
      }
    } catch (e) {}
    out.label = box;
    out.altCount = box && box.count ? box.count : 1;
    dlog('label_pick', { x: Math.round(box.vx), y: Math.round(box.vy), w: Math.round(box.vw), h: Math.round(box.vh), inside: insideFrame(box, fr), alts: out.altCount, center: !!box.center });
    step('label', 30);
    out.stages.label = Date.now() - t0;
    logEvent('read_stage', { stage: 'label', box: [Math.round(box.vx), Math.round(box.vy), Math.round(box.vw), Math.round(box.vh)], area: +(((box.vw * box.vh) / Math.max(1, still.w * still.h))).toFixed(2), ms: Date.now() - t0 });
    // ٢) سطور النص جوه الملصق
    let rows = null;
    if (anchor && anchor.rows && anchor.rows.length) rows = anchor.rows;
    else if (box && box.lines && box.lines.length >= 2) {
      rows = box.lines.map((L) => ({ x0: box.vx, x1: box.vx + box.vw, y0: L.y0, y1: L.y1 }));
    } else rows = labelRows(still, box);
    if (!rows.length) rows = [{ x0: box.vx, x1: box.vx + box.vw, y0: box.vy, y1: box.vy + box.vh }];
    const pick = rows.slice(0, 10);
    out.rows = pick;
    dlog('rows', { n: rows.length, read: pick.length });
    step('rows', 45);
    out.stages.rows = Date.now() - t0; out.rowsN = rows.length;
    logEvent('read_stage', { stage: 'rows', n: rows.length, read: pick.length, ms: Date.now() - t0 });
    out.serialVotes = {};
    const voteSerial = (v) => {
      const k = String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (k.length >= 8) out.serialVotes[k] = (out.serialVotes[k] || 0) + 1;
    };
    /* v10.295: تصويت على الـIMEI — القراءة بتمر على أكتر من قصّة، والقصة الغلط ممكن
       تجيب رقم سليم الـLuhn بس غلط. الرقم اللي بيتكرر في نفس الخانة هو الصح. */
    const iv = { imei1: {}, imei2: {} };
    const modelVals = [];   /* v10.295: كل أكواد الموديل اللي اتقرت — الكامل أدق من المختصر */
    const pv = {};   /* v10.295: أصوات الأرقام الملتبسة (رقم واحد من غير لافتة) */
    const ivote = (k, v) => { if (!v) return; iv[k][v] = (iv[k][v] || 0) + 1; };
    /* v10.505: النص الخام بيتجمع — عشان السعة والرام يتقروا منه مباشرة
       مهما سقطت مرحلة tiles أو الصندوق */
    const addRaw = (t) => { try { if (t) out.rawText = String(out.rawText || '') + '\n' + String(t); } catch (e) {} };
    const merge = (f) => {
      if (!f) return;
      if (f.serial) voteSerial(f.serial);
      Object.keys(f).forEach((k) => {
        if (k === 'imeiUnsure') { out.fields.imeiUnsure = f.imeiUnsure; return; }
        if (k === 'labeled') { out.fields.labeled = out.fields.labeled || f.labeled; return; }
        if (k === 'explicit') { out.fields.explicit = out.fields.explicit || f.explicit; return; }
        if (k === 'imei1' || k === 'imei2') { ivote(k, f[k]); if (f[k] && !out.fields[k]) out.fields[k] = f[k]; return; }
        if (k === 'pool') { (f.pool || []).forEach((v) => { if (v) pv[v] = (pv[v] || 0) + 1; }); return; }
        if (k === 'model' && f.model) { modelVals.push(String(f.model)); if (!out.fields.model) out.fields.model = f.model; return; }
        if (f[k] && !out.fields[k]) out.fields[k] = f[k];
      });
      /* v10.502: بنبلّغ الحقول أول بأول — القراءة اللي بتتقطع تسلّم اللي وصلت له */
      try { if (onFields) onFields(out.fields); } catch (e) {}
    };
    const ivBest = (k) => { let b = '', bw = 0; Object.keys(iv[k]).forEach((v) => { if (iv[k][v] > bw) { bw = iv[k][v]; b = v; } }); return b; };
    const breathe = () => new Promise((r) => setTimeout(r, 0));
    /* v10.210: مهلة ٣ ثواني لأي OCR — الجهاز البطيء مايعلّقش التحليل */
    const ocrT = (cv, opt) => Promise.race([
      window.OCR.recognize(cv, null, opt).catch(() => null),
      new Promise((r) => setTimeout(() => r(null), 3000))
    ]);
    /* v10.265: قراءة أولى للملصق كامل مكبّر — لما رقمين IMEI تحت بعض في ملصق مزحوم،
       تقطيع السطور بيدمجهم مع الباركود والقراءة بتضيع. القراءة الكاملة بتشوفهم. */
    if (out.fields.imei1 && !out.fields.imei2 && !out.fields.imei2dup) out.fields.imei2dup = true;
    try {
      /* v10.265: لو الصندوق مركز احتياطي (الكشف ملقاش الملصق) نقرا الفريم كامل —
         قصّ مركز بياخد خلفية سودا حوالين الملصق والقراءة بتطلع كلام مقلوب. */
      const useFrame = !!box.center;
      const sx0 = useFrame ? 0 : box.vx, sy0 = useFrame ? 0 : box.vy;
      const sw0 = useFrame ? still.w : box.vw, sh0 = useFrame ? still.h : box.vh;
      const bs = Math.min(3, Math.max(1, 1600 / Math.max(1, sw0)));
      const bw = Math.round(sw0 * bs), bh = Math.round(sh0 * bs);
      if (bw >= 120 && bh >= 60) {
        const bcv = document.createElement('canvas');
        bcv.width = bw; bcv.height = bh;
        const bx = bcv.getContext('2d');
        bx.imageSmoothingQuality = 'high';
        bx.drawImage(still.src, sx0, sy0, sw0, sh0, 0, 0, bw, bh);
        /* v10.295: الملصق اللي اتحدد بالكثافة النصية بنوسّع تباينه قبل القراءة */
        if (box.textDensity) boostContrast(bcv);
        /* v10.295: الملصق المعدول مش محتاج تدوير — التدوير بيختار قراءة أوحش بنتيجة أعلى */
        const oBox = await ocrT(bcv, { rotations: !box.textDensity, confirm: false, target: 1600 });
        merge(oBox && oBox.fields); addRaw(oBox && oBox.text);
        logEvent('read_stage', { stage: useFrame ? 'frame' : 'box', w: bw, h: bh, ms: Date.now() - t0, got: !!(oBox && oBox.fields && oBox.fields.imei1) });
      }
    } catch (e) { /* القراءة الكاملة فشلت — السطور هتكمّل */ }
    /* v10.295: الملصق اتحدد صغير/غلط (أقل من ٢٠٪ من الصورة) والفريم فيه الملصق كامل —
       لو لسه مفيش IMEI، نقرا الفريم كامل مرة قبل ما نستسلم */
    if (!out.fields.imei1 && !out.fields.imei2) {
      try {
        const areaFrac = (box.vw * box.vh) / Math.max(1, still.w * still.h);
        if (areaFrac < 0.2) {
          const fs2 = Math.min(2.2, Math.max(1, 1600 / Math.max(1, still.w)));
          const fc = document.createElement('canvas');
          fc.width = Math.round(still.w * fs2); fc.height = Math.round(still.h * fs2);
          const fx = fc.getContext('2d');
          fx.imageSmoothingQuality = 'high';
          fx.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, fc.width, fc.height);
          const oFull = await ocrT(fc, { confirm: false, target: 1600 });
          merge(oFull && oFull.fields); addRaw(oFull && oFull.text);
          logEvent('read_stage', { stage: 'frame_small_box', frac: +areaFrac.toFixed(2), got: !!(oFull && oFull.fields && (oFull.fields.imei1 || oFull.fields.imei2)), ms: Date.now() - t0 });
        }
      } catch (e) {}
    }
    /* v10.295: تمرير البلاطات — منطقة الملصق واسعة ونصها صغير، فتقطيعها وقراءة كل
       بلاطة بتكبير ٢–٣× بيدي دقة أعلى بكتير من قراءة المنطقة كلها مرة واحدة */
    if (!out.fields.imei1 || !out.fields.imei2 || !out.fields.serial) {
      try {
        const nx = 2, ny = 3;
        for (let ry = 0; ry < ny; ry++) {
          for (let rx = 0; rx < nx; rx++) {
            await breathe();
            const tw = box.vw / nx, th = box.vh / ny;
            if (tw < 24 || th < 16) continue;
            const tx0 = box.vx + rx * tw, ty0 = box.vy + ry * th;
            const tsc = Math.min(3, Math.max(1.5, 1500 / tw));
            const tc = document.createElement('canvas');
            tc.width = Math.round(tw * tsc); tc.height = Math.round(th * tsc);
            const tx = tc.getContext('2d');
            tx.imageSmoothingQuality = 'high';
            try { tx.drawImage(still.src, tx0, ty0, tw, th, 0, 0, tc.width, tc.height); } catch (e) { continue; }
            if (box.textDensity) boostContrast(tc);
            const o = await ocrT(tc, { rotations: false, confirm: false, target: 1600 });
            merge(o && o.fields); addRaw(o && o.text); addRaw(o && o.text);
          }
        }
        logEvent('read_stage', { stage: 'tiles', ms: Date.now() - t0, got: !!(out.fields.imei1 || out.fields.imei2) });
      } catch (e) {}
    }
    /* v10.295: لسه مفيش IMEI/سيريال؟ نجرّب صندوق الكلمات (IMEI/S-N/MODEL) — بيلقط
       الملصق اللي الشريط النصي العام بيغلط فيه (زي علبة آيفون نصها كتير) */
    /* v10.295: بندوّر على صندوق الكلمات كمان لو القراءة الحالية مش مقنعة:
       مفيش سيريال، أو الكود شكله رقم بارت، أو الأرقام مش متعلّمة بلافتة */
    /* v10.295: كمان لما الأرقام تطلع من غير لافتة واضحة، أو الموديل/السيريال شكلهم رقم بارت */
    if (!out.fields.imei1 && !out.fields.imei2 && !out.fields.serial) {
      try {
        const an2 = await anchorRows(still);
        if (an2 && an2.box && an2.rows && an2.rows.length) {
          dlog('anchor_retry', { n: an2.rows.length });
          for (let i = 0; i < Math.min(10, an2.rows.length); i++) {
            await breathe();
            const rr = an2.rows[i];
            const w2 = rr.x1 - rr.x0, h2 = rr.y1 - rr.y0;
            if (w2 < 24 || h2 < 6) continue;
            const sc5 = Math.min(5, Math.max(2, 1700 / Math.max(1, w2)));
            const c5 = document.createElement('canvas');
            c5.width = Math.round(w2 * sc5); c5.height = Math.round(h2 * sc5);
            const x5 = c5.getContext('2d');
            x5.imageSmoothingQuality = 'high';
            try { x5.drawImage(still.src, rr.x0, rr.y0, w2, h2, 0, 0, c5.width, c5.height); } catch (e) { continue; }
            boostContrast(c5);
            const o5 = await ocrT(c5, { rotations: false, confirm: false, target: 1600 });
            merge(o5 && o5.fields); addRaw(o5 && o5.text);
          }
          logEvent('read_stage', { stage: 'anchor_retry', got: !!(out.fields.imei1 || out.fields.serial), ms: Date.now() - t0 });
        }
      } catch (e) {}
    }
    /* v10.210: عندنا سطور مقروءة؟ نقراها بس ونلغي تمريرات الأعمدة (كانت أغلى جزء) */
    const cols = pick.length >= 3 ? [] : [[0, 0, 0.55, 1], [0.5, 0, 1, 1]];
    for (let ci = 0; ci < cols.length; ci++) {
      await breathe();
      const cc = cols[ci];
      const cw = box.vw * (cc[2] - cc[0]), ch = box.vh * (cc[3] - cc[1]);
      if (cw < 40 || ch < 20) continue;
      const sc2 = Math.min(3, Math.max(1, Math.min(1600, Math.max(1300, cw * 2)) / cw));
      const c2 = document.createElement('canvas');
      c2.width = Math.round(cw * sc2); c2.height = Math.round(ch * sc2);
      const cx2 = c2.getContext('2d');
      cx2.imageSmoothingQuality = 'high';
      try { cx2.drawImage(still.src, box.vx + cc[0] * box.vw, box.vy + cc[1] * box.vh, cw, ch, 0, 0, c2.width, c2.height); } catch (e) { continue; }
      try {
        const o = await ocrT(c2, { rotations: false, confirm: false, target: 1200 });
        merge(o && o.fields); addRaw(o && o.text);
      } catch (e) {}
    }
    // ٤) لو لسه فيه حقول أساسية ناقصة: نقرا السطور واحدة واحدة
    const need = () => !out.fields.imei1 || !out.fields.imei2 || !out.fields.model || !out.fields.serial;
    const allRows = !!(box && box.anchors);
    for (let i = 0; (allRows || need()) && i < pick.length; i++) {
      await breathe();
      const r = pick[i];
      const w = r.x1 - r.x0, h = r.y1 - r.y0;
      if (w < 24 || h < 6) continue;
      const target = allRows ? Math.min(2000, Math.max(1400, w * 2.2)) : Math.min(1200, Math.max(900, w * 1.6));
      const sc = Math.min(4, Math.max(1, target / w));
      const c = document.createElement('canvas');
      c.width = Math.round(w * sc); c.height = Math.round(h * sc);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      try { ctx.drawImage(still.src, r.x0, r.y0, w, h, 0, 0, c.width, c.height); } catch (e) { continue; }
      if (box.textDensity || allRows) boostContrast(c);
      try {
        const o = await ocrT(c, { rotations: false, confirm: false, target: 1200 });
        merge(o && o.fields); addRaw(o && o.text);
      } catch (e) { /* سطر واحد فشل مش يوقف الباقي */ }
    }
    /* v10.295: الحسم من التصويت + منع نفس الرقم في الخانتين */
    try {
      /* v10.295: كل رقم بياخد أصوات لكل خانة على حدة. الرقم اللي بيتكرر في الخانة
         التانية أكتر منه في الأولى = رقم IMEI 2. الباقي = IMEI 1. */
      const vals = {};
      Object.keys(iv.imei1).forEach((v) => { vals[v] = vals[v] || { s1: 0, s2: 0 }; vals[v].s1 += iv.imei1[v]; });
      Object.keys(iv.imei2).forEach((v) => { vals[v] = vals[v] || { s1: 0, s2: 0 }; vals[v].s2 += iv.imei2[v]; });
      /* v10.355: في حالة تعادل الأصوات، الرقم اللي بيعدّي Luhn هو الصح —
         القراءة الغلط في رقم واحد بتفشل في الـLuhn وبتكسب بالتعادل قبل كده */
      const okL2 = (v) => { try { return luhn(v); } catch (e) { return false; } };
      let v2 = '', b2 = 0, v2l = false;
      Object.keys(vals).forEach((v) => {
        const sc = vals[v].s2;
        const ok = okL2(v);
        if (sc > b2 || (sc === b2 && ok && !v2l)) { b2 = sc; v2 = v; v2l = ok; }
      });
      let v1 = '', b1 = 0, v1l = false;
      Object.keys(vals).forEach((v) => {
        if (v === v2) return;
        const sc = vals[v].s1;
        const ok = okL2(v);
        if (sc > b1 || (sc === b1 && ok && !v1l)) { b1 = sc; v1 = v; v1l = ok; }
      });
      if (v1) out.fields.imei1 = v1; else if (out.fields.imei1 === v2) out.fields.imei1 = '';
      /* رقم ملتبس واحد (الملصق فيه IMEI واحد مطبوع) → يملا الخانة الفاضية */
      if (!out.fields.imei1 || !out.fields.imei2) {
        let pBest = '', pW = 0;
        Object.keys(pv).forEach((v) => { if (v !== out.fields.imei1 && v !== out.fields.imei2 && pv[v] > pW) { pW = pv[v]; pBest = v; } });
        if (pBest && pW >= 2) { if (!out.fields.imei1) out.fields.imei1 = pBest; else if (!out.fields.imei2) out.fields.imei2 = pBest; }
      }
      if (v2 && v2 !== v1) out.fields.imei2 = v2; else out.fields.imei2 = '';
      dlog('imei_votes', { vals: vals, imei1: out.fields.imei1, imei2: out.fields.imei2 });
    } catch (e) {}
    /* v10.295: كود سامسونج الكامل (SM-A376BDGWMEA) أدق من المختصر (SM-A576B/DS) —
       نشتق الأساس منه لو الكتالوج يعرفه */
    try {
      const hasDs = /\/DS/i.test(String(out.fields.model || '')) || modelVals.some((v) => /\/DS/i.test(v));
      let bestBase = '';
      for (let i = 0; i < modelVals.length; i++) {
        const m3 = String(modelVals[i]).match(/SM-[A-Z]\d{3,4}[A-Z]{0,2}[A-Z0-9]{2,3}[A-Z]{3}/);
        if (!m3) continue;
        const sp = samsungSplit(m3[0]);
        if (sp && sp.base && modelFromCode(sp.base)) { bestBase = sp.base; break; }
      }
      if (bestBase) {
        const want = bestBase + (hasDs ? '/DS' : '');
        if (String(out.fields.model || '').toUpperCase() !== want.toUpperCase()) {
          dlog('model_full_code', { was: out.fields.model, now: want });
          out.fields.model = want;
        }
      }
    } catch (e) {}
    /* v10.354: قراءة مزدوجة — كل سطر IMEI/سيريال يتقرا لوحده من شريط صفه،
       وأي اختلاف مع القراءة العامة = «مش متأكد» مش تخمين */
    try {
      const bw2 = Math.min(1800, Math.max(600, Math.round((box.vw || still.w) * 2)));
      const bh2 = Math.round(bw2 * ((box.vh || still.h) / Math.max(1, (box.vw || still.w))));
      const bcv2 = document.createElement('canvas');
      bcv2.width = bw2; bcv2.height = Math.max(80, bh2);
      const bx2 = bcv2.getContext('2d');
      bx2.imageSmoothingQuality = 'high';
      bx2.drawImage(still.src, box.vx || 0, box.vy || 0, box.vw || still.w, box.vh || still.h, 0, 0, bcv2.width, bcv2.height);
      const bands = await window.OCR.readIdBands(bcv2, { target: 1600 });
      if (bands && bands.used && (bands.rows || []).length) {
        const un = out.fields.imeiUnsure || {};
        const imeiVals = [];
        let serialVal = '';
        bands.rows.forEach((r) => {
          if (r.kind === 'imei') {
            const f = r.fields || {};
            const v = f.imei1 || f.imei2 || '';
            const runs = (String(r.text || '').match(/\d[\d\s]{12,20}\d/g) || []).map((x) => x.replace(/\s+/g, '')).filter((x) => x.length === 15);
            const pick2 = v || runs[0] || '';
            if (pick2 && imeiVals.indexOf(pick2) < 0) imeiVals.push(pick2);
          } else if (r.kind === 'serial') {
            const f = r.fields || {};
            if (f.serial && !serialVal) serialVal = f.serial;
          }
        });
        const okL = (v) => { try { return luhn(v); } catch (e) { return false; } };
        ['imei1', 'imei2'].forEach((k, ix) => {
          const bandV = imeiVals[ix] || '';
          const curV = out.fields[k] || '';
          if (!bandV) return;
          if (!curV) { out.fields[k] = bandV; if (!okL(bandV)) un[k] = true; return; }
          if (bandV === curV) return;
          if (okL(bandV) && !okL(curV)) { out.fields[k] = bandV; un[k] = true; }
          else un[k] = true;
        });
        if (serialVal && out.fields.serial && serialVal !== out.fields.serial) {
          const a = String(out.fields.serial).toUpperCase(), b2s = String(serialVal).toUpperCase();
          if (b2s.length > a.length && b2s.indexOf(a.slice(0, 6)) === 0) out.fields.serial = b2s;
          out.fields.serialUnsure = true;
        } else if (serialVal && !out.fields.serial) {
          out.fields.serial = serialVal;
        }
        if (Object.keys(un).length) out.fields.imeiUnsure = un;
        dlog('id_bands', { rows: bands.rows.length, vals: imeiVals, serial: serialVal ? 'yes' : '', un: un });
      }
    } catch (e) { /* القراءة المزدوجة اختيارية — لو فشلت مابنكسرش القراءة */ }
    /* v10.372: كود الموديل بيتطبع فوق في الملصق — لو لسه مش مقروء، نقرا الشريط العلوي لوحده */
    try {
      if (!out.fields.model && !out.fields.name && (box.vw > 80) && (box.vh > 40)) {
        const topH = Math.max(24, Math.round(box.vh * 0.38));
        const tf = Math.max(1, Math.min(4, 1500 / Math.max(1, box.vw)));
        const tc = document.createElement('canvas');
        tc.width = Math.round(box.vw * tf); tc.height = Math.round(topH * tf);
        const tx2 = tc.getContext('2d');
        tx2.imageSmoothingQuality = 'high';
        try { tx2.drawImage(still.src, box.vx, box.vy, box.vw, topH, 0, 0, tc.width, tc.height); } catch (e) {}
        const oTop = await ocrT(tc, { rotations: false, confirm: false, target: 1600 });
        if (oTop && oTop.fields) {
          if (oTop.fields.model && !out.fields.model) out.fields.model = oTop.fields.model;
          if (oTop.fields.name && !out.fields.name) out.fields.name = oTop.fields.name;
          if (oTop.fields.storage && !out.fields.storage) out.fields.storage = oTop.fields.storage;
          if (oTop.fields.ram && !out.fields.ram) out.fields.ram = oTop.fields.ram;
          if (oTop.fields.colour && !out.fields.colour) out.fields.colour = oTop.fields.colour;
          dlog('top_strip', { model: out.fields.model || '', got: !!(oTop.fields.model || oTop.fields.name) });
        }
      }
      /* v10.373: لسه مفيش موديل؟ نقرا الفريم كامل مرة — الكود مطبوع برّه صندوق الملصق */
      if (!out.fields.model && !out.fields.name) {
        const fsc = Math.min(1.6, Math.max(0.6, 1600 / Math.max(1, still.w)));
        const fc2 = document.createElement('canvas');
        fc2.width = Math.round(still.w * fsc); fc2.height = Math.round(still.h * fsc);
        const fx2 = fc2.getContext('2d');
        fx2.imageSmoothingQuality = 'high';
        try { fx2.drawImage(still.src, 0, 0, still.w, still.h, 0, 0, fc2.width, fc2.height); } catch (e) {}
        const oFull2 = await ocrT(fc2, { rotations: false, confirm: false, target: 1600 });
        if (oFull2 && oFull2.fields) {
          const f2 = oFull2.fields;
          if (f2.model && !out.fields.model) out.fields.model = f2.model;
          if (f2.name && !out.fields.name) out.fields.name = f2.name;
          if (f2.storage && !out.fields.storage) out.fields.storage = f2.storage;
          if (f2.ram && !out.fields.ram) out.fields.ram = f2.ram;
          if (f2.colour && !out.fields.colour) out.fields.colour = f2.colour;
          dlog('frame_model', { model: out.fields.model || '' });
        }
      }
    } catch (e) {}
    /* v10.356: رقمين سليمين من غير لافتة صريحة = الترتيب مش مؤكد → الخانتين «مش متأكد» */
    try {
      if (out.fields.orderUnsure) {
        out.fields.imeiUnsure = Object.assign({ imei1: true, imei2: true }, out.fields.imeiUnsure || {});
        delete out.fields.orderUnsure;
        dlog('imei_order_unsure', { i1: out.fields.imei1, i2: out.fields.imei2 });
      }
    } catch (e) {}
    dlog('fields', { imei1: out.fields.imei1, imei2: out.fields.imei2, model: out.fields.model, serial: out.fields.serial ? 'yes' : '', ms: Date.now() - t0 });
    step('match', 85);
    /* v10.505: السعة والرام من النص الخام مباشرة — مش مربوطين بأي مرحلة ممكن تسقط.
       «64GB 4B» على علب إنفينكس كان بيضيع لأن مرحلة tiles بترجع got:false. */
    try {
      /* v10.506: تشخيص كامل — بنسجّل هل الكود اشتغل، وحجم النص، ومقتطف حوالين أي GB/TB */
      const __rt = String(out.rawText || '');
      const __snips = [];
      try {
        const re = /(\d{2,4}\s*[+tGgBb%]|GB|TB|\d{2,4}\s*\+\s*\d{1,2})/g; let m2;
        while ((m2 = re.exec(__rt)) && __snips.length < 6) {
          __snips.push(__rt.slice(Math.max(0, m2.index - 24), Math.min(__rt.length, m2.index + 26)).replace(/\s+/g, ' '));
        }
      } catch (e) {}
      let __snipsNorm = [];
      try {
        const __n = (window.OCR && window.OCR.normNumericText) ? window.OCR.normNumericText(__rt) : __rt;
        /* v10.523b: شكل إنفينكس «128+4 Bi» مفيهوش GB خالص — المقتطفات كانت بترميه قبل الجرامر */
        const re2 = /(GB|TB|\d{2,4}\s*\+\s*\d{1,2})/gi; let m3;
        while ((m3 = re2.exec(__n)) && __snipsNorm.length < 4) {
          __snipsNorm.push(__n.slice(Math.max(0, m3.index - 24), Math.min(__n.length, m3.index + 26)).replace(/\s+/g, ' '));
        }
      } catch (e) {}
      dlog('capacity_raw', { fired: true, needStorage: !out.fields.storage, needRam: !out.fields.ram,
        textLen: __rt.length, gbSnips: __snips, gbSnipsNorm: __snipsNorm, hasGb: /GB|TB/i.test(__rt) });
      /* v10.509: قراءة تانية مستهدفة للسطر اللي فيه السعة — قص المنطقة وتكبيرها ٢–٣×
         وقراءتها لوحدها. أرخص بكتير من إعادة قراءة الصورة كلها، وبتستعيد الرقم اللي ضاع. */
      try {
        if ((!out.fields.storage || !out.fields.ram) && out.label) {
          const L = out.label;
          const f2 = Math.min(3, Math.max(2, 900 / Math.max(1, L.vw || 1)));
          const cv2 = cropCanvas(still.src || still, Math.max(0, L.vx), Math.max(0, L.vy), Math.max(8, L.vw), Math.max(8, L.vh), f2);
          const oR = await ocrT(cv2, { rotations: false, confirm: false, target: Math.min(1600, Math.max(1000, cv2.width)) });
          const tR = (oR && oR.text) || '';
          let stR = '', rmR = '';
          if (tR && window.OCR && window.OCR.parse) { const pR = window.OCR.parse(tR); stR = pR.storage || ''; rmR = pR.ram || ''; }
          if (stR && !out.fields.storage) out.fields.storage = stR;
          if (rmR && !out.fields.ram) out.fields.ram = rmR;
          dlog('capacity_retry', { crop: [cv2.width, cv2.height], factor: +f2.toFixed(2), textLen: tR.length, got: { storage: stR, ram: rmR }, ok: !!(stR || rmR) });
        }
      } catch (e) { try { dlog('capacity_retry', { err: String(e).slice(0, 80) }); } catch (e2) {} }
      /* v10.509: نفس الفكرة للـIMEI — لو رقم اتقرا وفشل في Luhn بعد التطبيع،
         نقرا نفس المنطقة مكبّرة ونعيد الفحص. الرقم اللي بيعدّي Luhn بعد التطبيع دليل قوي. */
      try {
        const __bad = (v) => { const d = String(v || '').replace(/\D/g, ''); return d.length === 15 && !luhn(d); };
        if ((__bad(out.fields.imei1) || __bad(out.fields.imei2)) && out.label) {
          const L2 = out.label;
          const f3 = Math.min(3, Math.max(2, 900 / Math.max(1, L2.vw || 1)));
          const cv3 = cropCanvas(still.src || still, Math.max(0, L2.vx), Math.max(0, L2.vy), Math.max(8, L2.vw), Math.max(8, L2.vh), f3);
          const oI = await ocrT(cv3, { rotations: false, confirm: false, target: Math.min(1600, Math.max(1000, cv3.width)) });
          const ids2 = (oI && oI.text && window.OCR.extractIds) ? window.OCR.extractIds(String(oI.text).split(/\n+/)) : null;
          let fixed = '';
          if (ids2) {
            [ids2.imei1, ids2.imei2].forEach((v) => {
              const d = String(v || '').replace(/\D/g, '');
              if (d.length === 15 && luhn(d) && !fixed) fixed = d;
            });
          }
          if (fixed) {
            if (__bad(out.fields.imei1) && fixed !== out.fields.imei2) out.fields.imei1 = fixed;
            else if (__bad(out.fields.imei2) && fixed !== out.fields.imei1) out.fields.imei2 = fixed;
          }
          dlog('imei_retry', { crop: [cv3.width, cv3.height], factor: +f3.toFixed(2), got: fixed ? 'valid' : 'none', ok: !!fixed });
        }
      } catch (e) { try { dlog('imei_retry', { err: String(e).slice(0, 80) }); } catch (e2) {} }
      if ((!out.fields.storage || !out.fields.ram) && __rt) {
        const pr = window.OCR && window.OCR.parse ? window.OCR.parse(__rt) : null;
        if (pr) {
          if (!out.fields.storage && pr.storage) out.fields.storage = pr.storage;
          if (!out.fields.ram && pr.ram) out.fields.ram = pr.ram;
          dlog('capacity_parsed', { storage: pr.storage || '', ram: pr.ram || '', from: 'rawText', len: __rt.length });
        }
      }
    } catch (e) {}
    out.brand = labelBrand(out.fields);
    step('done', 100);
    out.ms = Date.now() - t0;
    /* v10.500: مسار الصورة كاملة كمان بيسجّل سبب لكل مخرج — مفيش خروج صامت */
    try {
      const anyField = !!(out.fields && (out.fields.imei1 || out.fields.imei2 || out.fields.serial || out.fields.model || out.fields.colour));
      if (!anyField) {
        const why = !box ? 'box_not_got'
          : !rows || !rows.length ? 'rows_empty'
          : out.stages && out.stages.frame_small_box !== undefined && !out.fields.imei1 ? 'frame_small'
          : 'no_text';
        readFailLog(why, { img: [still.naturalWidth || still.width || 0, still.naturalHeight || still.height || 0], box: box ? [Math.round(box.vw || 0), Math.round(box.vh || 0)] : [0, 0], ms: out.ms, path: 'still', silent: true });
        dlog('still_reason', { why: why, rows: out.rowsN || 0, stages: out.stages || {} });
      }
    } catch (e) {}
    return out;
  }

  function liveVisible(cam) {
    const vw = cam.videoWidth || 0, vh = cam.videoHeight || 0;
    const z = Math.min(3, Math.max(1, camZoom));
    const cw = vw / z, ch = vh / z;
    return { vw, vh, cw, ch, cx: (vw - cw) / 2, cy: (vh - ch) / 2 };
  }

  function grabGray(cam, maxW) {
    const v = liveVisible(cam);
    if (!v.vw) return null;
    const scale = Math.min(1, maxW / v.cw);
    const c = document.createElement('canvas');
    c.width = Math.max(40, Math.round(v.cw * scale));
    c.height = Math.max(40, Math.round(v.ch * scale));
    const ctx = c.getContext('2d', { willReadFrequently: true });
    try { ctx.drawImage(cam, v.cx, v.cy, v.cw, v.ch, 0, 0, c.width, c.height); } catch (e) { return null; }
    let img;
    try { img = ctx.getImageData(0, 0, c.width, c.height); } catch (e) { return null; }
    const d = img.data, n = c.width * c.height, gray = new Uint8Array(n), sat = new Uint8Array(n);
    let sum = 0, glare = 0;
    for (let i = 0, k = 0; i < d.length; i += 4, k++) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const g = (r * 299 + gg * 587 + b * 114) / 1000;
      gray[k] = g; sum += g;
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      sat[k] = mx ? Math.round(((mx - mn) * 255) / mx) : 0;   /* v10.158: تشبّع منخفض = أبيض */
      if (g > 245) glare++;
    }
    let edge = 0;
    for (let y = 1; y < c.height; y++) {
      const row = y * c.width;
      for (let x = 1; x < c.width; x++) {
        const v0 = gray[row + x];
        edge += Math.abs(v0 - gray[row + x - 1]) + Math.abs(v0 - gray[row + x - c.width]);
      }
    }
    return { canvas: c, gray, sat: sat, w: c.width, h: c.height, vis: v, mean: sum / n, glare: glare / n, edge: edge / n };
  }

  /* v10.155: كشف الملصق كمستطيل واضح — رمادي + عتبة (أوتسو، ولو فشلت عتبة تكيفية) + إغلاق/توسيع
     + أكبر مكوّن + شروط شكل (مساحة / نسبة أبعاد 0.3–3 / رفض الشرايط الرفيعة). مفيش مستطيل = null */
  function quadMorph(src, w, h) {
    const N = w * h;
    const dil = (a) => { const o = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let dy = -1; dy <= 1 && !v; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; if (a[yy * w + xx]) { v = 1; break; } } } o[y * w + x] = v; } return o; };
    const ero = (a) => { const o = new Uint8Array(N); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 1; for (let dy = -1; dy <= 1 && v; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) { v = 0; break; } for (let dx = -1; dx <= 1; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) { v = 0; break; } if (!a[yy * w + xx]) { v = 0; break; } } } o[y * w + x] = v; } return o; };
    let m = dil(src); m = ero(m); m = ero(m); m = dil(m);
    return m;
  }
  let grayRef = null, satRef = null, frameMean = 0;
  function quadBestBox(mask, w, h) {
    const N = w * h;
    const seen = new Uint8Array(N), stack = new Int32Array(N);
    let best = null;
    for (let st = 0; st < N; st++) {
      if (!mask[st] || seen[st]) continue;
      let sp = 0; stack[sp++] = st; seen[st] = 1;
      let minX = w, maxX = 0, minY = h, maxY = 0, area = 0;
      while (sp) {
        const idx = stack[--sp], x = idx % w, y = (idx - x) / w;
        area++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
        if (x < w - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
        if (y > 0 && mask[idx - w] && !seen[idx - w]) { seen[idx - w] = 1; stack[sp++] = idx - w; }
        if (y < h - 1 && mask[idx + w] && !seen[idx + w]) { seen[idx + w] = 1; stack[sp++] = idx + w; }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const fill = area / (bw * bh), asp = bw / bh, frac = (bw * bh) / N;
      if (fill < 0.55) continue;                       /* مستطيل مصمت، مش حلقة ولا شريط */
      if (asp < 0.3 || asp > 3) continue;              /* نسبة أبعاد معقولة */
      if (bw < w * 0.18 || bh < h * 0.12) continue;    /* الشرايط الرفيعة مرفوضة */
      if (frac < 0.02 || frac > 0.9) continue;   /* v10.156: ملصق صغير في الفريم مسموح */
      /* v10.156: الاختيار بالأفتح والأكثف — مش الأكبر. منطقة فاتحة حوالين التيكت مالهاش أفضلية */
      let sumIn = 0, sumSat = 0;
      for (let yy = minY; yy <= maxY; yy++) for (let xx = minX; xx <= maxX; xx++) { sumIn += grayRef[yy * w + xx]; if (satRef) sumSat += satRef[yy * w + xx]; }
      const cnt = Math.max(1, (bw * bh));
      const meanIn = sumIn / cnt;
      const meanSat = satRef ? sumSat / cnt : 0;
      const contrast = meanIn - frameMean;
      if (contrast < 18) continue;                       /* لازم يكون أفتح من الفريم بفارق واضح */
      /* v10.158: الملصق أبيض منخفض التشبّع — مش أي حاجة فاتحة (علبة/إيد/رف) */
      if (satRef) {
        if (meanIn < 120) continue;
        if (meanSat > 95) continue;
      }
      let score = contrast * (0.4 + 0.6 * fill);
      if (satRef) score *= (1.25 - Math.min(1, meanSat / 110));   /* الأبيض الأصفى يكسب */
      if (frac > 0.55) score *= Math.max(0.25, 1 - (frac - 0.55) * 1.6);  /* مش الفريم كله */
      if (!best || score > best.score) best = { x: minX, y: minY, w: bw, h: bh, frac: frac, fill: fill, score: score, mean: meanIn };
    }
    return best;
  }
  function detectLabelQuad(g) {
    if (!g || !g.gray || !g.w || !g.h) return null;
    const w = g.w, h = g.h, gray = g.gray, N = w * h;
    /* ١) عتبة أوتسو على الفريم كله: المستطيل الفاتح على خلفية غامقة */
    const hist = new Uint32Array(256);
    for (let i = 0; i < N; i++) hist[gray[i]]++;
    let total = N, sumAll = 0;
    for (let v = 0; v < 256; v++) sumAll += v * hist[v];
    let wB = 0, sumB = 0, bestVar = -1, thr = 128;
    for (let v = 0; v < 256; v++) {
      wB += hist[v]; if (!wB) continue;
      const wF = total - wB; if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const bt = wB * wF * (mB - mF) * (mB - mF);
      if (bt > bestVar) { bestVar = bt; thr = v; }
    }
    let mask = new Uint8Array(N);
    for (let i = 0; i < N; i++) mask[i] = gray[i] > thr ? 1 : 0;
    grayRef = gray; satRef = g.sat || null;
    let sumFrame = 0; for (let i = 0; i < N; i++) sumFrame += gray[i];
    frameMean = sumFrame / N;
    let best = quadBestBox(quadMorph(mask, w, h), w, h);
    /* v10.156: عتبات أعلى من أوتسو — بتفصل التيكت الأبيض لو حواليه منطقة فاتحة (علبة/ورقة) */
    for (const k of [0.3, 0.55]) {
      const t2 = thr + (255 - thr) * k;
      const m3 = new Uint8Array(N);
      for (let i = 0; i < N; i++) m3[i] = gray[i] > t2 ? 1 : 0;
      const alt2 = quadBestBox(quadMorph(m3, w, h), w, h);
      if (alt2 && (!best || alt2.score > best.score)) best = alt2;
    }
    /* ٢) لو الإضاءة متفاوتة: عتبة تكيفية بمتوسط محلي (integral image) */
    if (!best) {
      const integ = new Float64Array((w + 1) * (h + 1));
      for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += gray[y * w + x]; integ[(y + 1) * (w + 1) + (x + 1)] = integ[y * (w + 1) + (x + 1)] + row; } }
      const R = Math.max(6, Math.round(Math.min(w, h) / 10));
      const m2 = new Uint8Array(N);
      for (let y = 0; y < h; y++) {
        const y0 = Math.max(0, y - R), y1 = Math.min(h - 1, y + R);
        for (let x = 0; x < w; x++) {
          const x0 = Math.max(0, x - R), x1 = Math.min(w - 1, x + R);
          const area = (x1 - x0 + 1) * (y1 - y0 + 1);
          const sum = integ[(y1 + 1) * (w + 1) + (x1 + 1)] - integ[y0 * (w + 1) + (x1 + 1)] - integ[(y1 + 1) * (w + 1) + x0] + integ[y0 * (w + 1) + x0];
          m2[y * w + x] = gray[y * w + x] > (sum / area) + 10 ? 1 : 0;
        }
      }
      const alt = quadBestBox(quadMorph(m2, w, h), w, h);
      if (alt && (!best || alt.score > best.score)) best = alt;
    }
    if (!best) return null;
    const touch = best.x <= 1 || best.y <= 1 || best.x + best.w >= w - 1 || best.y + best.h >= h - 1;
    const mx = best.w * 0.04, my = best.h * 0.04;
    const x0 = Math.max(0, best.x - mx), y0 = Math.max(0, best.y - my);
    const x1 = Math.min(w, best.x + best.w + mx), y1 = Math.min(h, best.y + best.h + my);
    const v = g.vis, kx = v.cw / w, ky = v.ch / h;
    return { vx: v.cx + x0 * kx, vy: v.cy + y0 * ky, vw: (x1 - x0) * kx, vh: (y1 - y0) * ky, frac: best.frac, fill: best.fill, touch: touch, quad: true };
  }

  function detectLabel(g) {
    if (!g) return null;
    const gray = g.gray, w = g.w, h = g.h;
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
    let total = gray.length, sumAll = 0;
    for (let v = 0; v < 256; v++) sumAll += v * hist[v];
    let wB = 0, sumB = 0, best = -1, thr = 128;
    for (let v = 0; v < 256; v++) {
      wB += hist[v];
      if (!wB) continue;
      const wF = total - wB;
      if (!wF) break;
      sumB += v * hist[v];
      const mB = sumB / wB, mF = (sumAll - sumB) / wF;
      const between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = v; }
    }
    const T = Math.max(110, Math.min(215, thr));
    const mask = new Uint8Array(w * h);
    for (let i = 0; i < gray.length; i++) mask[i] = gray[i] >= T ? 1 : 0;
    const seen = new Uint8Array(w * h);
    const stack = new Int32Array(w * h);
    let bestBox = null, bestArea = 0;
    for (let start = 0; start < mask.length; start++) {
      if (!mask[start] || seen[start]) continue;
      let sp = 0; stack[sp++] = start; seen[start] = 1;
      let minX = w, maxX = 0, minY = h, maxY = 0, area = 0;
      while (sp) {
        const idx = stack[--sp];
        const x = idx % w, y = (idx - x) / w;
        area++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (x > 0 && mask[idx - 1] && !seen[idx - 1]) { seen[idx - 1] = 1; stack[sp++] = idx - 1; }
        if (x < w - 1 && mask[idx + 1] && !seen[idx + 1]) { seen[idx + 1] = 1; stack[sp++] = idx + 1; }
        if (y > 0 && mask[idx - w] && !seen[idx - w]) { seen[idx - w] = 1; stack[sp++] = idx - w; }
        if (y < h - 1 && mask[idx + w] && !seen[idx + w]) { seen[idx + w] = 1; stack[sp++] = idx + w; }
      }
      const bw = maxX - minX + 1, bh = maxY - minY + 1;
      const fill = area / (bw * bh);
      if (fill < 0.45) continue;
      const asp = bw / bh;
      if (asp < 0.4 || asp > 4.5) continue;
      const frac = (bw * bh) / (w * h);
      if (frac < 0.05) continue;
      if (bw * bh > bestArea) { bestArea = bw * bh; bestBox = { x: minX, y: minY, w: bw, h: bh, frac: frac }; }
    }
    if (!bestBox) return null;
    const touch = bestBox.x <= 1 || bestBox.y <= 1 || bestBox.x + bestBox.w >= w - 1 || bestBox.y + bestBox.h >= h - 1;
    // هامش ٥% حوالين الملصق كله (بس جوّه الفريم)
    const mx = bestBox.w * 0.05, my = bestBox.h * 0.05;
    const x0 = Math.max(0, bestBox.x - mx), y0 = Math.max(0, bestBox.y - my);
    const x1 = Math.min(w, bestBox.x + bestBox.w + mx), y1 = Math.min(h, bestBox.y + bestBox.h + my);
    const v = g.vis, kx = v.cw / w, ky = v.ch / h;
    return {
      vx: v.cx + x0 * kx, vy: v.cy + y0 * ky,
      vw: (x1 - x0) * kx, vh: (y1 - y0) * ky,
      frac: bestBox.frac, touch: touch
    };
  }

  function cropVideo(cam, r, targetW) {
    const scale = Math.min(6, Math.max(1, targetW / r.vw));
    const c = document.createElement('canvas');
    c.width = Math.round(r.vw * scale);
    c.height = Math.round(r.vh * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    try { ctx.drawImage(cam, r.vx, r.vy, r.vw, r.vh, 0, 0, c.width, c.height); } catch (e) { return null; }
    return c;
  }

  let liveBand = 0;
  function liveFrameCanvas(cam, boost) {
    const v = liveVisible(cam);
    if (!v.vw) return null;
    const gx = v.cx + v.cw * 0.10, gw = v.cw * 0.80;
    const gy = v.cy + v.ch * 0.18, gh = v.ch * 0.64;
    const bh = gh * 0.5;
    const sy = gy + (liveBand % 2) * (gh - bh);
    liveBand = (liveBand + 1) % 2;
    return cropVideo(cam, { vx: gx, vy: sy, vw: gw, vh: bh }, 1300 * (boost || 1));
  }

  let labelBoxT = 0;
  /* تحويل مستطيل في فضاء الفيديو لفضاء العرض مع object-fit: cover */
  function videoToPane(cam, rect) {
    const pane = cam.getBoundingClientRect();
    const vw = cam.videoWidth, vh = cam.videoHeight;
    if (!pane.width || !pane.height || !vw || !vh) return null;
    const s = Math.max(pane.width / vw, pane.height / vh);
    const ox = (pane.width - vw * s) / 2, oy = (pane.height - vh * s) / 2;
    return {
      x: (ox + rect.vx * s) / pane.width * 100,
      y: (oy + rect.vy * s) / pane.height * 100,
      w: rect.vw * s / pane.width * 100,
      h: rect.vh * s / pane.height * 100
    };
  }

  /* v10.154: الإطار اللايف يتبع التيكت — نفس صندوق الكشف اللي بيتعرض، مع ثبات (hysteresis)
     عشان ما يرفرفش. لو الكشف اختفى ٣ دورات متتالية، الإطار يرجع لمكانه المحفوظ. */
  /* v10.200: مؤشر «مثبّت على الملصق ✓» بدل «ثابت ✓» العامة */
  let camFocusLocked = false;
  function camFocusOn() {
    camFocusLocked = true;
    try {
      const sb = $('#camStable');
      if (sb && !sb.hidden) { sb.textContent = T('focusOnLabel'); sb.dataset.t = T('focusOnLabel'); }
    } catch (e) {}
  }
  let tkFollowLast = null, tkFollowMiss = 0, tkFollowStable = 0;
  function tkFollowReset() { tkFollowLast = null; tkFollowMiss = 0; tkFollowStable = 0; }
  let tkFollowJump = 0;
  function tkLiveFollow(label, g) {
    if (!tkState || tkState.auto !== true || tkState.manual === true) return false;
    const cam = $('#cam');
    if (!cam || !g || !g.vis) return false;
    if (!label || !label.vw || !label.vh) {
      if (++tkFollowMiss >= 3 && tkFollowLast) {
        tkFollowReset();
        tkState = tkLoad();
        try { tkApply(); } catch (e) {}
      }
      return false;
    }
    tkFollowMiss = 0;
    /* إحداثيات detectLabel بترجع ببكسل الفيديو نفسه (زي videoToPane) */
    const VW = cam.videoWidth || 1, VH = cam.videoHeight || 1;
    const nx = label.vx / VW, ny = label.vy / VH;
    const nw = label.vw / VW, nh = label.vh / VH;
    /* v10.155: تيكت بيغطي الطول كله مسموح — الرفض بس لو الصندوق الفريم كله */
    if (!(nw > 0.1 && nh > 0.06 && nw <= 0.995 && nh <= 0.995 && nw * nh <= 0.97)) return false;
    /* v10.200: الفوكس يثبت على الملصق طول ما هو في الكادر */
    try {
      if (window.Scanner && Scanner.focusAt) {
        Scanner.focusAt(nx + nw / 2, ny + nh / 2).then((ok) => {
          if (ok) { try { camFocusOn(); } catch (e) {} }
        });
      }
    } catch (e) {}
    const pad = 0.015;
    const next = {
      x: Math.max(0, nx - pad), y: Math.max(0, ny - pad),
      w: Math.min(1, nw + pad * 2), h: Math.min(1, nh + pad * 2)
    };
    const prev = tkFollowLast;
    if (prev) {
      const d = Math.max(Math.abs(prev.x - next.x), Math.abs(prev.y - next.y), Math.abs(prev.w - next.w), Math.abs(prev.h - next.h));
      /* v10.155: الإطار ميتغيّرش غير لو الفرق أكبر من ٨٪ وثابت ٣ إطارات ورا بعض */
      if (d <= 0.08) { tkFollowStable++; tkFollowJump = 0; return false; }
      tkFollowStable = 0;
      tkFollowJump = (tkFollowJump || 0) + 1;
      if (tkFollowJump < 3) return false;
      tkFollowJump = 0;
    }
    tkFollowLast = Object.assign({}, next);
    tkState.x = Math.min(0.95, Math.max(0, next.x));
    tkState.y = Math.min(0.95, Math.max(0, next.y));
    tkState.w = Math.min(1 - tkState.x, Math.max(0.12, next.w));
    tkState.h = Math.min(1 - tkState.y, Math.max(0.1, next.h));
    try { tkApply(); } catch (e) {}
    return true;
  }

  function showLabelBox(rect, ready, hold) {
    /* v10.211: المربع البصري للعرض بس، وصندوق الكشف بيترسم معاه كإطار رفيع —
       المستخدم لازم يشوف التطبيق شايف إيه فعلًا */
    const el = $('#camLabelBox');
    if (!el) return;
    const cam = $('#cam');
    if (!cam || !rect) { el.hidden = true; return; }
    const p = videoToPane(cam, rect);
    if (!p) { el.hidden = true; return; }
    const left = Math.max(0, Math.min(100, p.x));
    const top = Math.max(0, Math.min(100, p.y));
    el.style.insetInlineStart = left + '%';
    el.style.top = top + '%';
    el.style.width = Math.max(2, Math.min(100 - left, p.w)) + '%';
    el.style.height = Math.max(2, Math.min(100 - top, p.h)) + '%';
    el.hidden = false;
    el.classList.toggle('ready', ready === true);
    el.classList.toggle('warn', ready === false);
    clearTimeout(labelBoxT);
    labelBoxT = setTimeout(() => { el.hidden = true; }, hold || 1200);
  }

  function liveHint(text, ok) {
    const el = $('#camState');
    if (!el) return;
    if (ok) { el.className = 'chip live'; el.textContent = T('camLive'); return; }
    el.className = 'chip warn';
    el.textContent = text;
  }

  /* حواف الكادر غامقة؟ يبقى الملصق مكمّل برّه الفريم */
  function borderDark(g) {
    if (!g || !g.gray || !g.w || !g.h) return false;
    const { gray, w, h } = g;
    const xs = [], ys = [];
    for (let x = 0; x < w; x += 2) { xs.push(gray[x]); xs.push(gray[(h - 1) * w + x]); }
    for (let y = 0; y < h; y += 2) { ys.push(gray[y * w]); ys.push(gray[y * w + (w - 1)]); }
    const med = (a) => { a.sort((p, q) => p - q); return a[Math.floor(a.length / 2)] || 0; };
    return (med(xs) + med(ys)) / 2 < 70;
  }

  /* نسبة البكسلات المحروقة جوه الملصق بس (مش الفريم كله) */
  function labelGlare(g, box) {
    if (!g || !box || !g.gray) return 0;
    const kx = g.w / (g.vis.cw || 1), ky = g.h / (g.vis.ch || 1);
    const x0 = Math.max(0, Math.round((box.vx - g.vis.cx) * kx)), x1 = Math.min(g.w, Math.round((box.vx + box.vw - g.vis.cx) * kx));
    const y0 = Math.max(0, Math.round((box.vy - g.vis.cy) * ky)), y1 = Math.min(g.h, Math.round((box.vy + box.vh - g.vis.cy) * ky));
    if (x1 - x0 < 4 || y1 - y0 < 4) return 0;
    // الانعكاس الحقيقي = أبيض محروق في منطقة ملساء (مفيش تفاصيل)، مش أشرطة الباركود
    let hot = 0, n = 0, sum = 0;
    for (let y = y0 + 2; y < y1 - 2; y += 3) {
      for (let x = x0 + 2; x < x1 - 2; x += 3) {
        const v = g.gray[y * g.w + x];
        n++; sum += v;
        if (v < 250) continue;
        let mn = 255, mx = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const t = g.gray[(y + dy) * g.w + (x + dx)];
            if (t < mn) mn = t;
            if (t > mx) mx = t;
          }
        }
        if (mx - mn < 6) hot++; // ملساء = انعكاس
      }
    }
    if (!n) return 0;
    const mean = sum / n;
    if (mean < 110) return 0;
    return hot / n;
  }

  /* سطور النص من الصورة الرمادية جوه صندوق الملصق (projection) — للتظليل الحقيقي */
  function grayRows(g, box) {
    if (!g || !g.gray || !box) return [];
    const kx = g.w / (g.vis.cw || 1), ky = g.h / (g.vis.ch || 1);
    const x0 = Math.max(0, Math.round((box.vx - g.vis.cx) * kx));
    const x1 = Math.min(g.w, Math.round((box.vx + box.vw - g.vis.cx) * kx));
    const y0 = Math.max(0, Math.round((box.vy - g.vis.cy) * ky));
    const y1 = Math.min(g.h, Math.round((box.vy + box.vh - g.vis.cy) * ky));
    if (x1 - x0 < 20 || y1 - y0 < 12) return [];
    const bw = x1 - x0, bh = y1 - y0;
    const rows = [];
    let start = -1, run = 0;
    // كشف السطور بالحواف (يشتغل مع النص الغامق على فاتح والعكس)
    const counts = new Int32Array(bh);
    for (let y = 0; y < bh; y++) {
      let n = 0;
      const row = (y0 + y) * g.w + x0;
      for (let x = 1; x < bw; x++) {
        if (Math.abs(g.gray[row + x] - g.gray[row + x - 1]) > 18) n++;
      }
      counts[y] = n;
    }
    const thr = Math.max(3, bw * 0.06);
    for (let y = 0; y < bh; y++) {
      const on = counts[y] > thr;
      if (on && start < 0) { start = y; run = 0; }
      else if (on) run = 0;
      else if (start >= 0) { if (y - start >= 3) rows.push([start, y]); start = -1; }
    }
    if (start >= 0 && bh - start >= 3) rows.push([start, bh]);
    return rows.map((r) => ({
      x: (x0 / kx) + g.vis.cx, y: (y0 + r[0]) / ky + g.vis.cy,
      w: bw / kx, h: (r[1] - r[0]) / ky
    })).filter((r) => r.h >= 3 && r.w >= 20);
  }

  /* رسم مناطق القراءة على المعاينة: سطور النص المكتشفة فعلًا + تعتيم برّه */
  function camBrandNow() {
    const d = state.draft;
    return labelBrand({ name: d.name, model: d.code, line: '' });
  }

  function drawZones() { /* التظليل اتشال بقرار مجدي: الشاشة نضيفة */ }

  /* الحاوية تاخد نفس نسبة الفيديو بالظبط — مفيش حواف سوداء */
  function syncCamAspect() {
    const wrap = $('#camWrap'), cam = $('#cam');
    if (!wrap || !cam) return;
    let w = cam.videoWidth, h = cam.videoHeight;
    if (!w || !h) {
      const st = Scanner.settings ? Scanner.settings() : null;
      if (st && st.w && st.h) { w = st.w; h = st.h; }
    }
    if (!w || !h) return;
    let asp = w / h;
    asp = Math.min(1.9, Math.max(0.56, asp));
    wrap.style.setProperty('--cam-ar', String(asp.toFixed(4)));
    wrap.style.aspectRatio = String(asp.toFixed(4));
    cam.style.objectFit = 'cover';
    if (state.camAutoDone) state.camAutoDone = false;
  }

  /* حلقة الإرشاد: معاينة + كشف الملصق + تلميح الجودة. مفيش قراءة OCR هنا خالص */
  let lockN = 0, guideSig = 0, guideSigCv = null, guideSawReady = null;
  async function guideTick() {
    if (guideBusy) return;
    if (!Scanner.isActive()) { stopGuide(); return; }
    if (document.hidden) return;
    const scr = $('#camScreen');
    if (scr && scr.hidden) return;
    const cam = $('#cam');
    if (!cam || !cam.videoWidth) return;
    if (++guideTries > 400) { stopGuide(); return; }
    /* نفس المشهد؟ منعملش الشغل تاني (بصمة صغيرة من ٣٢ بكسل) */
    try {
      if (!guideSigCv) { guideSigCv = document.createElement('canvas'); guideSigCv.width = 8; guideSigCv.height = 8; }
      const sg = guideSigCv.getContext('2d');
      if (sg) {
        sg.drawImage(cam, 0, 0, 8, 8);
        const px = sg.getImageData(0, 0, 8, 8).data;
        let sig = 0;
        for (let i = 0; i < px.length; i += 16) sig = (sig * 31 + px[i]) | 0;
        if (sig === guideSig && guideSawReady !== null) return;
        guideSig = sig;
      }
    } catch (e) {}
    guideBusy = true;
    /* v10.173: مؤشر «ثابت ✓» — قياس حدّة خفيف على الفيديو، تنبيه بس */
    try {
      const sb = $('#camStable');
      if (sb) {
        const st = Scanner.sharpLive(cam);
        const ok = !!(st && st.score >= (Scanner.STABLE_MIN || 1700));
        if (ok) {
          const want = camFocusLocked ? T('focusOnLabel') : T('stableOk');
          if (!sb.textContent || sb.dataset.t !== want) { sb.textContent = want; sb.dataset.t = want; }
        }
        if (sb.hidden === ok) sb.hidden = !ok;
      }
    } catch (e) {}
    try {
      const g = grabGray(cam, 220);
      /* v10.155: المستطيل الأكبر الواضح بس — مفيش رجوع للكشف الرخو (الشرايط الرفيعة مرفوضة) */
      let label = g ? detectLabelQuad(g) : null;
      // «مقطوع» = الملصق فعلاً كمل برّه الفريم (حواف الصورة غامقة)، مش مجرد إنه قريب من الحافة
      const cut = !!(g && label && label.touch && borderDark(g));
      // «ملصق» بيغطي الفريم كله = مفيش ملصق متعرف عليه فعلاً
      if (label && (label.frac >= 0.95 || (label.vw >= g.vis.cw * 0.97 && label.vh >= g.vis.ch * 0.97))) label = null;
      /* v10.211: الملصق المقطوع بنعرضه كإطار أحمر بدل ما نخفيه — المستخدم يشوف التطبيق شايف إيه */
      const labelCut = !!(label && cut);
      /* v10.154: الإطار يتحدد حوالين التيكت لايف، وكل اللي برّه معتّم */
      try { tkLiveFollow(label, g); } catch (e) {}
      if (label) showLabelBox(label, !labelCut);
      else if ($('#camLabelBox')) $('#camLabelBox').hidden = true;
      let rows = (g && label) ? grayRows(g, label) : [];
      // الملصق المتعرف عليه مفيهوش سطور؟ يبقى الكشف غلط — نجرّب مركز الفريم
      if (g && rows.length < 2) {
        const vv = liveVisible(cam);
        const centerBox = { vx: vv.cx + vv.cw * 0.10, vy: vv.cy + vv.ch * 0.18, vw: vv.cw * 0.80, vh: vv.ch * 0.64 };
        const cr = grayRows(g, centerBox);
        if (cr.length > rows.length) { rows = cr; label = centerBox; showLabelBox(null); }
      }
      // مربع واحد: أخضر «جاهز» لما الجودة تسمح، وأصفر بتلميح لما لأ
      // الجاهزية: ملصق جوه الإطار + سطور مقروءة + حدة معقولة. مفيش تحذير انعكاس كاذب
      const sharp = !!(g && g.edge >= 4.5);
      const ready = !!(label && !labelCut && rows.length >= 2 && sharp);
      if (label) showLabelBox(label, ready);
      /* v10.162: الصندوق «اتقفل» = جاهز ٣ تكات ورا بعض → يظهر زرار إعادة القراءة */
      guideSawReady = ready;
      lockN = ready ? (lockN + 1) : 0;
      const rb = $('#btnLiveRead');
      if (rb && !liveBusy) {
        const want = lockN >= 3;
        if (rb.hidden === want) {
          rb.hidden = !want;
          const lb = $('#btnLiveReadLbl');
          if (lb) lb.textContent = T('liveRead');
        }
      }
      if (ready) {
        /* v10.158: مؤشر حجم التيكت جنب «جاهز» */
        let pct = 0;
        try { pct = Math.round((label.vw / g.vis.cw) * 100); } catch (e) {}
        const el2 = $('#camState');
        if (el2 && pct) { el2.className = 'chip live'; el2.textContent = T('camReady') + ' · ' + pct + '٪'; }
        else liveHint(T('camReady'), true);
      }
      else if (labelCut) liveHint(T('qCut'));
      else if (!label) liveHint(T('camAim'));
      else if (!sharp) liveHint(T('qBlur'));
      else liveHint(T('qCloser'));
    } catch (e) { /* الإرشاد مش بيوقف الكاميرا */ }
    guideBusy = false;
  }

  function stopGuide() {
    if (guideT) { clearInterval(guideT); guideT = null; }
    guideBusy = false;
    lockN = 0;
    const rb = $('#btnLiveRead'); if (rb) rb.hidden = true;
  }

  function startGuide() {
    stopGuide();
    try { layoutCamSquare(); } catch (e) {}
    try { setTimeout(layoutCamSquare, 350); } catch (e) {}
    try { liveReadReset(true); } catch (e) {}
    guideTries = 0;
    try { tkFollowReset(); } catch (e) {}
    try {
      const v = $('#cam');
      if (v) { v.style.transform = ''; v.style.width = '100%'; v.style.height = '100%'; v.style.objectFit = 'cover'; }
      showShotProgress(false);
    } catch (e) {}
    /* v10.170: معالجة الإطارات بـrequestVideoFrameCallback (مفيش تكدّس)، وبحد أقصى كل ٧٠٠ms */
    try {
      const v = $('#cam');
      if (v && typeof v.requestVideoFrameCallback === 'function') {
        let lastT = 0;
        const onFrame = (now) => {
          if (!Scanner.isActive()) return;
          if (now - lastT >= 700) { lastT = now; guideTick(); }
          try { v.requestVideoFrameCallback(onFrame); } catch (e) {}
        };
        try { v.requestVideoFrameCallback(onFrame); } catch (e) {}
      } else {
        guideT = setInterval(guideTick, 700);
      }
    } catch (e) { guideT = setInterval(guideTick, 700); }
    setTimeout(guideTick, 300);
  }

  function showAppliedChips() {
    const box = $('#cropResults');
    if (!box) return;
    box.innerHTML = '';
    try { if (cropState.multiSel) renderChoiceChips(cropState.multiSel); } catch (e) {}
    /* v10.523 (بند ٤٣): الصفوف الخام كانت أزرار بأرقام مكررة للحقول — بقت تحت «تفاصيل» مقفولة */
    const d = state.draft;
    const items = [d.imei1, d.imei2, d.serial, d.barcode, d.code].filter(Boolean);
    if (!items.length) return;
    const det = document.createElement('details');
    det.className = 'rawdet';
    const sum = document.createElement('summary');
    sum.textContent = T('rawDetails') + ' (' + num(items.length) + ')';
    det.appendChild(sum);
    items.forEach(v => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = v;
      det.appendChild(b);
    });
    box.appendChild(det);
  }

  async function scanCrop() {
    state.bcCands = [];   /* v10.501: كل قراءة بتبدأ بقايمة باركود فاضية */
    const sel = cropState.sel;
    if (!sel || sel.w < 10 || sel.h < 10) {
      readFailLog('region_small', { box: sel ? [Math.round(sel.w), Math.round(sel.h)] : [0, 0], path: 'region', ms: 0, attempt: 1 });
      toast(T('cropPick'), true);
      return;
    }
    const img = $('#cropImg');
    const btn = $('#cropScan');
    const __cropT0 = Date.now();
    const before = JSON.stringify(state.draft);
    /* v10.346: نسخة من اللي مكتوب — عشان نرجّعها لو المنطقة مش فيها ملصق */
    const _prevDraft = JSON.stringify(state.draft || {});
    const _prevFields = {};
    try { Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); _prevFields[k] = el ? el.value : ''; }); } catch (e) {}
    showCropFail(false);
    setCropBusy(true);
    btn.textContent = T('cropBusy');
    let noLabel = false;
    try {
      try {
      let codes = [];
      state.cropAbort = false;
      for (const f of [3, 5, 7]) {
        if (state.cropAbort) { readFailLog('aborted', { box: [Math.round(sel.w), Math.round(sel.h)], path: 'region', ms: Date.now() - __cropT0 }, { silent: true }); setCropBusy(false); return; }
        codes = await Scanner.decodeCanvas(cropCanvas(img, sel.x, sel.y, sel.w, sel.h, f));
        if (codes && codes.length) break;
      }
      if ((!codes || !codes.length) && sel.w > 240) {
        const halfW = sel.w / 2;
        const out = [];
        for (const sx of [sel.x, sel.x + halfW]) {
          const c2 = await Scanner.decodeCanvas(cropCanvas(img, sx, sel.y, halfW, sel.h, 5));
          (c2 || []).forEach(v => { if (out.indexOf(v) < 0) out.push(v); });
        }
        codes = out;
      }
      const hadBc = !!(codes && codes.length);
      if (hadBc) {
        handleCodes(codes);
        toast(T('codesFound', { n: codes.length }));
      }

      let ocr = null;
      let ocrErr = '';
      try {
        btn.textContent = T('cropBusy');
        /* v10.199: قصاصة صغيرة؟ نكبّرها لمقاس يقدر الـOCR يقراه (١٤٠٠–١٦٠٠ بكسل) */
        const fAdapt = Math.max(1, Math.min(8, 1450 / Math.max(1, sel.w)));
        const ocrCanvas = cropCanvas(img, sel.x, sel.y, sel.w, sel.h, fAdapt);
        dlog('crop_ocr_scale', { sel: [Math.round(sel.w), Math.round(sel.h)], f: +fAdapt.toFixed(2), out: [ocrCanvas.width, ocrCanvas.height] });
        ocr = await withReadTimeout(window.OCR.recognize(ocrCanvas, (m) => {
          if (m.status === 'recognizing text') btn.textContent = T('cropBusy');
        }, { target: Math.min(1700, Math.max(1200, ocrCanvas.width)) }), 'region');
      } catch (e) {
        ocr = null; ocrErr = String((e && (e.message || e)) || 'ocr').slice(0, 90);
        try { cover('ocr_engine_fail', { err: ocrErr, timeout: !!(e && e.timeout) }); } catch (er) {}
        if (e && e.timeout) {
          try { readFailLog('engine_timeout', { img: [img.naturalWidth || 0, img.naturalHeight || 0], box: [Math.round(sel.w), Math.round(sel.h)], ms: Date.now() - __cropT0, path: 'region', err: ocrErr }); } catch (er) {}
        }
      }
      if (ocr && ocr.fields) applyOcrFields(ocr.fields, ocr.confidence, true);
      /* v10.199: تكبير كبير (قصاصة صغيرة) = قراءة أقل ثقة — الإيمي يبقى «؟» إلا لو الباركود أكده */
      try {
        const bigF = Math.max(1, Math.min(8, 1450 / Math.max(1, sel.w)));
        if (bigF > 3 && (state.draft.imei1 || state.draft.imei2)) {
          const bc = (codes || []).map((c) => String(c).replace(/\D/g, ''));
          state.unsure = state.unsure || {};
          ['imei1', 'imei2'].forEach((k) => {
            const v = state.draft[k];
            if (!v) return;
            if (bc.indexOf(v) < 0) state.unsure[k] = true;
          });
          dlog('small_crop_unsure', { f: +bigF.toFixed(2), imei1: state.draft.imei1 });
        }
      } catch (e) {}
      // حقول ناقصة على المنطقة؟ محاولة تانية بتكبير أكبر
      const missF = () => !state.draft.storage || !state.draft.ram || !state.draft.name || !state.draft.serial || !state.draft.code;
      /* v10.210: الإيمي جه من الباركود؟ بلاش تمريرات OCR زيادة — السرعة أهم */
      const imeiOk = !!(state.draft.imei1 && luhn(state.draft.imei1));
      if (imeiOk) dlog('skip_extra_ocr', { imei1: true });
      if (!imeiOk && missF() && sel.w > 60) {
        try {
          const f2 = Math.max(2, Math.min(9, 1700 / Math.max(1, sel.w)));
          const big = cropCanvas(img, sel.x, sel.y, sel.w, sel.h, f2);
          const ocr2 = await window.OCR.recognize(big, null, { rotations: false, confirm: false, target: Math.min(1800, Math.max(1200, big.width)) });
          if (ocr2 && ocr2.fields) applyOcrFields(ocr2.fields, ocr2.confidence, true);
        } catch (e) {}
      }

      if (!imeiOk && (!state.draft.code || !state.draft.name)) {
        try {
          const ocr3 = await window.OCR.recognize(cropCanvas(img, sel.x, sel.y, sel.w, sel.h, 1.4), () => {});
          if (ocr3 && ocr3.fields) applyOcrFields(ocr3.fields, ocr3.confidence, true);
        } catch (e) {}
      }

      const d = state.draft;
      if (!d.name || !d.code) {
        btn.textContent = T('cropBusy');
        try {
          const nw = img.naturalWidth || 1;
          const scale = Math.min(1, 1600 / nw);
          const full = cropCanvas(img, 0, 0, nw, img.naturalHeight || 1, scale);
          const ocr2 = await window.OCR.recognize(full, () => {}, { rotations: false });
          if (ocr2 && ocr2.fields) applyOcrFields(ocr2.fields, ocr2.confidence, true);
        } catch (e) {}
      }

      /* v10.200: قصّ سطر IMEI 2 (ملصقات سامسونج العريضة)؟ نوسّع المنطقة وبعدها الفريم كامل */
      try {
        if (state.draft.imei1 && !state.draft.imei2) {
          const gx = Math.max(0, sel.x - sel.w * 0.06), gy = Math.max(0, sel.y - sel.h * 0.35);
          const gw = Math.min((img.naturalWidth || 1) - gx, sel.w * 1.12);
          const gh = Math.min((img.naturalHeight || 1) - gy, sel.h * 1.7);
          const gf = Math.max(1, Math.min(6, 1500 / Math.max(1, gw)));
          const big = cropCanvas(img, gx, gy, gw, gh, gf);
          const o2 = await window.OCR.recognize(big, () => {}, { rotations: false, target: Math.min(1800, Math.max(1200, big.width)) });
          if (o2 && o2.fields) applyOcrFields(o2.fields, o2.confidence, true);
          dlog('imei2_expand', { f: +gf.toFixed(2), got: !!state.draft.imei2 });
        }
        if (state.draft.imei1 && !state.draft.imei2) {
          const nw2 = img.naturalWidth || 1;
          const full2 = cropCanvas(img, 0, 0, nw2, img.naturalHeight || 1, Math.min(1, 1600 / nw2));
          const o3 = await window.OCR.recognize(full2, () => {}, { rotations: false });
          if (o3 && o3.fields) applyOcrFields(o3.fields, o3.confidence, true);
          dlog('imei2_fullframe', { got: !!state.draft.imei2 });
        }
      } catch (e) {}
      /* v10.346: منطقة مفيش فيها باركود ولا IMEI صالح = مش ملصق.
         قبل كده كانت بتملّي سيريال/كود/لون غلط وواثقة — دلوقتي نرجّع اللي كان ونقولها */
      const _imeiNow = !!(state.draft.imei1 && luhn(state.draft.imei1));
      if (!hadBc && !_imeiNow) {
        /* مفيش باركود ومفيش IMEI صالح: القيم ممكن تكون من حتة مش ملصق — نعلّمها كلها مش مؤكدة */
        noLabel = true;
        try {
          state.unsure = state.unsure || {};
          ['serial', 'code', 'name', 'colour', 'storage', 'ram'].forEach((k) => { if (state.draft[k]) state.unsure[k] = true; });
          try { refreshFields(); } catch (e2) {}
          try { showAppliedChips(); } catch (e2) {}
          dlog('crop_nolabel', { sel: [Math.round(sel.w), Math.round(sel.h)] });
          try { readFailLog('crop_nolabel', { img: [img.naturalWidth || 0, img.naturalHeight || 0], box: [Math.round(sel.w), Math.round(sel.h)], ms: Date.now() - __cropT0, path: 'region' }, { silent: true }); } catch (er) {}
        } catch (e) {}
      } else if (!hadBc) {
        /* باركود مش موجود بس فيه IMEI صالح — نكمّل بس السيريال/الكود يبقوا «مش متأكد» */
        try {
          state.unsure = state.unsure || {};
          if (state.draft.serial) state.unsure.serial = true;
          if (state.draft.code) state.unsure.code = true;
        } catch (e) {}
      }
      try { await applyKnowledge(); } catch (e) {}
      showAppliedChips();
      const filledAny = JSON.stringify(state.draft) !== before;
      showCropFail(!filledAny);
      // رسالة واحدة تعكس اللي اتكتب فعلًا بعد كل المحاولات والتحقق
      try {
        const was = JSON.parse(before || '{}');
        const now = {};
        Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); now[k] = el ? String(el.value || '').trim() : ''; });
        /* v10.494: ممنوع نسيب الحقول فاضية بصمت — رسالة صريحة + سبب واضح */
        if (!got.length) {
          const why = ocrErr ? 'engine_not_started'
            : (sel.w < 60 || sel.h < 40) ? 'region_small'
            : 'no_text';
          try { showCropFail(true); } catch (e) {}
          readFailLog(why, { img: [img.naturalWidth || 0, img.naturalHeight || 0], box: [Math.round(sel.w), Math.round(sel.h)], ms: Date.now() - __cropT0, err: ocrErr, path: 'region' });
          return;
        }
        if (noLabel) { toast(T('cropNoLabel'), true); return; }
        const got = [];
        if (now.imei1 && now.imei1 !== was.imei1) got.push(T('lImei1'));
        if (now.imei2 && now.imei2 !== was.imei2) got.push(T('lImei2'));
        if (now.serial && now.serial !== was.serial) got.push(T('lSerial'));
        if (now.name && now.name !== was.name) got.push(T('lName'));
        if (now.code && now.code !== was.code) got.push(T('lCode'));
        if (now.storage && now.storage !== was.storage) got.push(T('lStorage'));
        if (now.ram && now.ram !== was.ram) got.push(T('lRam'));
        if (now.colour && now.colour !== was.colour) got.push(T('lColour'));
        if (got.length) toast(T('ocrFound', { x: got.join(' · ') }));
        else toast(T('cropNoRead'), true);
      } catch (e) {}
      /* v10.98: القصّ اليدوي = بيانات تدريب — نحفظ المنطقة نسبيًا لو القراءة طلعت كاملة */
      try {
        const im2 = $('#cropImg');
        const okRead = !!(state.draft.imei1 && state.draft.name);
        learnRegion(sel, im2.naturalWidth || 0, im2.naturalHeight || 0, okRead);
      } catch (e) {}
      } catch (e) {
        showCropFail(true);
      }
    } finally {
      /* v10.347: مهما حصل — إلغاء، خروج مبكر، استثناء — الحالة تتقفل والحقول تتحدّث */
      try { setCropBusy(false); } catch (e) {}
      try { btn.textContent = T('cropScan'); } catch (e) {}
      try { refreshFields(); } catch (e) {}
      try { showAppliedChips(); } catch (e) {}
      /* القراءة اللي طلعت في الشرايط بس (معاينة) لازم تتحوّل لحقول قبل ما نقفل */
      try {
        const pv = livePreview;
        if (pv) {
          if (!state.draft.imei1 && pv.imei1) setDraftField('imei1', pv.imei1);
          if (!state.draft.imei2 && pv.imei2 && pv.imei2 !== state.draft.imei1) setDraftField('imei2', pv.imei2);
          if (!state.draft.serial && pv.serial) setDraftField('serial', pv.serial);
          if (!state.draft.code && pv.code) setDraftField('code', pv.code);
          if (!state.draft.name && pv.name) setDraftField('name', pv.name);
          refreshFields();
        }
      } catch (e) {}
      try { dlog('crop_end'); } catch (e) {}
    }
  }

  /* v10.186: استخراج الإيمي من نص الـOCR الخام — معيار النجاح إيمي واحد صالح وبس */
  function applyRawTextIds(text) {
    const out = { imei: [], serial: '' };
    try {
      const raw = String(text || '');
      if (!raw) return out;
      /* نجمع الأرقام مع المسافات اللي بينها (الـOCR بيقطع الرقم) */
      const groups = raw.match(/\d[\d\s]{12,22}\d/g) || [];
      groups.forEach((g) => {
        const v = g.replace(/\s+/g, '');
        if (v.length === 15 && luhn(v) && out.imei.indexOf(v) < 0) out.imei.push(v);
      });
      const lines = raw.split(/\n+/).map((l) => l.trim()).filter(Boolean);
      lines.forEach((l) => {
        const m = l.match(/S\/?N[^A-Z0-9]{0,3}([A-Z0-9][A-Z0-9\-\/]{7,15})/i);
        if (m && !out.serial) {
          const v = normSerial(m[1]);
          if (v.length >= 8 && /[A-Z]/.test(v) && /\d/.test(v)) out.serial = v;
        }
      });
      /* v10.187: النص جنب الرقم هو الحكم — «IMEI 1:» و«IMEI 2:» */
      const labelled = { imei1: '', imei2: '' };
      lines.forEach((l) => {
        const m1 = l.match(/IMEI\s*1\D{0,4}(\d[\d\s]{12,20}\d)/i);
        const m2 = l.match(/IMEI\s*2\D{0,4}(\d[\d\s]{12,20}\d)/i);
        if (m1) { const v = m1[1].replace(/\s+/g, ''); if (v.length === 15 && luhn(v)) labelled.imei1 = v; }
        if (m2) { const v = m2[1].replace(/\s+/g, ''); if (v.length === 15 && luhn(v)) labelled.imei2 = v; }
      });
      if (labelled.imei1 && labelled.imei2) {
        setDraftField('imei1', labelled.imei1);
        setDraftField('imei2', labelled.imei2);
      } else if (labelled.imei1 || labelled.imei2) {
        /* نص واحد بس واضح؟ نكتبه ونعلّم إن الترتيب مش متأكد */
        if (labelled.imei1) setDraftField('imei1', labelled.imei1);
        if (labelled.imei2) setDraftField('imei2', labelled.imei2);
        state.unsure = state.unsure || {};
        state.unsure.imei1 = true;
        state.unsure.imei2 = true;
        state.imeiOrderUnsure = true;
      } else if (out.imei.length) {
        if (!state.draft.imei1) setDraftField('imei1', out.imei[0]);
        if (!state.draft.imei2 && out.imei[1] && out.imei[1] !== state.draft.imei1) setDraftField('imei2', out.imei[1]);
        if (out.imei.length > 1) {
          state.unsure = state.unsure || {};
          state.unsure.imei1 = true; state.unsure.imei2 = true;
          state.imeiOrderUnsure = true;
        }
      }
      if (out.serial && !state.draft.serial) setDraftField('serial', out.serial);
    } catch (e) {}
    return out;
  }

  /* v10.497: سبب واحد واضح لكل قراءة رجعت صفر حقول — وتسجيل المدخلات معاه */
  function ocrReady() {
    /* v10.500: OCR.ready مش موجودة أصلًا — الطريقة الحقيقية OCR.isLoaded() */
    try {
      const o = window.OCR;
      if (!o) return false;
      if (typeof o.isLoaded === 'function') return !!o.isLoaded();
      if (typeof o.ready === 'function') return !!o.ready();
      return false;
    } catch (e) { return false; }
  }
  /* v10.500: حارس زمن على أي قراءة — مفيش انتظار مفتوح على «جارٍ القراءة…» */
  const READ_TIMEOUT_MS = 25000;
  function withReadTimeout(p, label, ms) {
    return new Promise((resolve, reject) => {
      let done = false;
      const t = setTimeout(() => { if (!done) { done = true; const e = new Error('timeout:' + label); e.timeout = true; reject(e); } }, ms || READ_TIMEOUT_MS);
      Promise.resolve(p).then((v) => { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        (e) => { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  /* v10.523d: المرحلة اللي فشلت فيها القراية — التقرير يقول مكان الفشل مش «فشل» بس */
  function readStageOf(reason) {
    const r = String(reason || '');
    if (r === 'no_still' || r === 'decode' || r === 'img_unsupported') return 'open';
    if (r === 'region_small' || r === 'region') return 'region';
    if (r === 'crop_nolabel' || r === 'band') return 'band';
    if (r.indexOf('badge') === 0) return 'badge';
    if (r === 'engine_timeout' || r === 'engine_not_started' || r === 'no_text') return 'parse';
    return 'parse';
  }
  /* قراية نجحت: نفس الحقول ونفس مفردات «مش متأكد» — عشان اللوج والشاشة يقولوا نفس الكلام */
  function readOkReport(ctx) {
    try {
      const c = ctx || {};
      const whys = Object.keys(UNSURE_WHY).map((k) => k + ':' + UNSURE_WHY[k]);
      const payload = {
        reason: 'ok',
        stage: 'done',
        ver: APP_VERSION,
        plat: (function () { try { return platName(); } catch (e) { return ''; } })(),
        model: (function () { try { return myDevName(); } catch (e) { return ''; } })(),
        ms: Number(c.ms) || 0,
        path: c.path || '',
        fields: c.fields || 0,
        why: whys.join(',')
      };
      try { dlog('read_ok', payload); } catch (e) {}
      return payload;
    } catch (e) { return null; }
  }

  function readFailLog(reason, ctx) {
    const c = ctx || {};
    /* v10.523d: التقرير كان ناقص اللي بيتاخد عليه قرار — النسخة والمنصة والموديل والمرحلة.
       الزمن بيتحسب لو مش موجود، وصفر بقى معناه «التايمر ماشتغلش» مش «مش عارفين». */
    const payload = {
      reason: reason,
      stage: c.stage || readStageOf(reason),
      ver: APP_VERSION,
      plat: (function () { try { return platName(); } catch (e) { return ''; } })(),
      model: (function () { try { return myDevName(); } catch (e) { return ''; } })(),
      img: c.img ? (c.img[0] + 'x' + c.img[1]) : '',   /* أبعاد الصورة */
      box: c.box ? (c.box[0] + 'x' + c.box[1]) : '',   /* أبعاد المنطقة */
      attempt: c.attempt || 1,
      ms: (c.ms === undefined || c.ms === null) ? 0 : c.ms,
      engine: ocrReady(),
      err: c.err || '',
      path: c.path || '',
      src: (function () { try { return cropState.src || ''; } catch (e) { return ''; } })()
    };
    try { cover('read_fail', payload); } catch (e) {}
    try { dlog('read_fail', payload); } catch (e) {}
    try {
      if (c.silent) return;
      const msg = reason === 'engine_not_started' ? T('ocrEngineFail')
        : reason === 'engine_timeout' ? T('readSlow')
        : reason === 'region_small' ? T('regionSmall')
        : reason === 'no_still' ? T('readNoStill')
        : reason === 'crop_nolabel' ? T('cropNoLabel')
        : reason === 'aborted' ? T('cropPick')
        : T('cropNoText');
      toast(msg, true, T('cropWhole'), () => { try { const w = $('#cropWhole'); if (w) w.click(); } catch (e) {} });
    } catch (e) {}
    return payload;
  }
  async function scanWholePhoto() {
    /* v10.182: «قراءة الصورة كاملة» بقت: قص الملصق الأول → تصغير → OCR على القصاصة بس، بسقف زمني */
    const btn = $('#cropScan');
    /* v10.262: بناخد نسخة من اللي مكتوب قبل أي مسح — القراية القديمة ما تروحش لو الجديدة فشلت */
    const prevDraft = JSON.stringify(state.draft || {});
    const prevFields = {};
    try { Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); prevFields[k] = el ? el.value : ''; }); } catch (e) {}
    resetReadState();
    const before = JSON.stringify(state.draft);
    showCropFail(false);
    setCropBusy(true);
    const __t0 = Date.now();
    const __tick = setInterval(() => {
      const sec = Math.round((Date.now() - __t0) / 1000);
      if (sec >= 3) { const b2 = $('#cropScan'); if (b2) b2.textContent = T('cropBusyBig', { s: num(sec) }); }
    }, 1000);
    btn.textContent = T('cropBusy');
    let timedOut = false;
    try {
      const im = $('#cropImg');
      const nw = im.naturalWidth || 1, nh = im.naturalHeight || 1;
      /* v10.295: القراءة على الصورة الأصلية بدقتها الكاملة — نفس مسار الكاميرا بالظبط
         (قص مصغّر كان بيضيّع الـIMEI والسيريال) */
      /* v10.503: تجهيز الصورة مرة واحدة وبمقاس اللي الـOCR محتاجه فعلاً.
         قبل كده كنا بنبني كانفس بالدقة الكاملة (1536×2048) في كل قراءة = ٤–٥ ثواني. */
      const __key = String(im.currentSrc || im.src || '') + '|' + nw + 'x' + nh;
      let base = null;
      if (cropState.prepared && cropState.prepared.key === __key && cropState.prepared.canvas) {
        base = cropState.prepared.canvas;
        dlog('prep_reuse', { w: base.width, h: base.height });
      } else {
        /* v10.521: الصور الكبيرة (أكبر من ١٦٠٠px) بتقرأ على ١١٥٠px — ٣٠٪ بكسل أقل في مرحلة الـOCR،
           والتفاصيل (البادج وشريط النص والباركود) بتتقرا من الصورة الأصلية بالدقة الكاملة بعدها. */
        const __long = Math.max(nw, nh);
        const __cap = __long > 1600 ? 1150 : 1400;
        const __scale = Math.min(1, __cap / __long);
        dlog('prep_cap', { long: __long, cap: __cap, scale: +__scale.toFixed(3) });
        base = cropCanvas(im, 0, 0, nw, nh, __scale);
        cropState.prepared = { key: __key, canvas: base };
        dlog('prep_build', { from: [nw, nh], to: [base.width, base.height], scale: +__scale.toFixed(3) });
      }
      const still = { src: base, w: base.width, h: base.height, kind: 'canvas' };
      dlog('whole_read', { img: [nw, nh], base: [still.w, still.h] });
      /* ٣) قراءة الحقول بنفس مسار الكاميرا */
      btn.textContent = T('cropBusy');
      let res = null;
      /* v10.502: الباركود بيمشي بالتوازي مع الـOCR بدل ما يستنى بعده —
         الباركود أسرع إشارة عندنا، وممنوع يضيع وقت القراءة الكبيرة */
      /* v10.507: الباركود بيتفك من الصورة بالدقة الكاملة مش من نسخة مصغّرة —
         الباركود أول إشارة عندنا وكان أضعف حقل (4/16) لأننا كنا بنغذّيه 1400px مصغّرة */
      /* v10.516: الباركود الكامل بقى بعد مرحلة الـOCR مش بالتوازي معاها.
         decodeFast على الدقة الكاملة بيقعد على نفس الـthread وبيزاحم الـOCR،
         وده اللي كان بيخلّي المسار كله يعدّي الـ١٢ ثانية. */
      let __bcP = null;
      const __bcRun = () => (__bcP || (__bcP = (async () => { try { return await Scanner.decodeFast(im, nw, nh, 0); } catch (e) { return []; } })()));
      /* v10.523u: المحرك لازم يكون جاهز قبل ما نبدأ العدّ — التايمر ١٢ ثانية كان بيعدّ وهو لسه
         بينزّل ٨ ميجا، فأول قراية بعد أي تحديث كانت بتفشل بـengine_timeout والمحرك مش موجود.
         دلوقتي بنستنى المحرك بمهلته لوحده (٢٥ ثانية) وبنسجّل الزمن. */
      let __engineMs = 0;
      try {
        if (window.OCR && typeof OCR.warm === 'function') {
          const __e0 = Date.now();
          await Promise.race([
            Promise.resolve().then(() => OCR.warm()).catch(() => null),
            new Promise((r2) => setTimeout(r2, 25000))
          ]);
          __engineMs = Date.now() - __e0;
          try { dlog('engine_ready', { ms: __engineMs, ready: ocrReady() }); } catch (e) {}
        }
      } catch (e) {}
      /* v10.523: البادج بيمشي قبل فك الباركود — الباركود والخريطة اختياريين، السعة لأ. */
      /* v10.516/517: بادج السعة عنصر مستقل — مش مربوط بنجاح الباركود.
         قواعد صارمة: توكن سعة صريح بس (أرقام + G/GB/T/TB/B)، مفيش وراثة من الكتالوج،
         ومفيش قيمة جزئية: لو أي توكن في النص مش اتقرا نضيف، الاتنين (سعة ورام) بيفضلوا فاضيين.
         ونص فيه IMEI أو كود الموديل = القص وقع على الشريط كله → رفض.
         v10.517: الموضع مش ثابت — نافذة يمين ثابتة الأول، ولو فاضية نلاقي الملصق نفسه
         ونفتّش شريطه العلوي. */
      try {
        /* v10.523u: البادج كان في ٥٢٣ بيشتغل على كل صورة حتى لو الخانتين مليانين — يعني قراية OCR
           زيادة (٨ ثواني) على كل صورة، وده اللي خلّى القراية تبطأ وتفشل. رجعنا للحرس: البادج بس
           لما فيه خانة سعة فاضية. مقارنة القيمة الجاهزة محتاجة مصدر القيمة — بند في السجل. */
        if (window.OCR && (!state.draft.storage || !state.draft.ram)) {
          /* v10.520: للبادج ميزانية محجوزة من أول الطابور — هو المصدر الوحيد للسعة */
          const __bT0 = Date.now();
          const budgetLeft = () => (Date.now() - __bT0) < 8000;
          const RAM_OK = [2, 3, 4, 6, 8, 12, 16, 24];
          const STO_OK = [32, 64, 128, 256, 512, 1024];
          const subs = { '0': ['6', '8', '9'], '6': ['0', '8', '5'], '8': ['0', '6', '3'], '1': ['7', '4'], '7': ['1'], '3': ['8'], '5': ['6'], '9': ['0'], '2': ['7'], '4': ['1'] };
          const fixOne = (str, ok) => {
            if (ok(str)) return str;
            for (let i = 0; i < str.length; i++) {
              for (const r of (subs[str[i]] || [])) { const c = str.slice(0, i) + r + str.slice(i + 1); if (ok(c)) return c; }
            }
            return '';
          };
          /* v10.523b: clean() كان بيمسح حروف RAM/ROM نفسها (A/R/M مش في القايمة) وO→0 كان بيحوّل ROM
             لـR0M — يعني جرامر الكلمات كان ميت على أي نص حقيقي، وده سبب «12GB RAM 512GB ROM» ترجع فاضية.
             دلوقتي النص الخام بيفضل للكلمات، والنص المنظّف للأرقام بس. */
          const words = (raw) => String(raw || '').toUpperCase().replace(/\s+/g, ' ')
            .replace(/(\d{1,4})\s*G8\b/g, '$1GB').replace(/(\d{1,4})\s*GB?\s*R4M/g, '$1GB RAM');
          const clean = (raw) => {
            let t = String(raw || '').toUpperCase();
            t = t.replace(/[OQD]/g, '0').replace(/[IL|]/g, '1').replace(/S/g, '5').replace(/Z/g, '2');
            return t.replace(/[^0-9GBTH+\s]/g, ' ');
          };
          /* v10.518: أربع جرامرات من ٢٨ علبة — القراءة بالكلمات مش بالترتيب:
             إنفينكس «64+4 Bh» (سعة ثم رام) · شاومي «6GB RAM 128GB ROM» (بالكلمة)
             أوبو/ريلمي «4GB | 128GB» (رام ثم سعة) · ڤيفو «RAM: 8GB / ROM: 256GB» (بالكلمة).
             أي شكل مش واحد من دول = الخانتين فاضيين، وممنوع ناخد أول رقم كسعة. */
          const parseBadge = (t, w) => {
            let m;
            const W = w || t;
            /* ١) بالكلمة: RAM / ROM — الرقم اللي جنب الكلمة هو بتاعها */
            const mRam = /(\d{1,4})\s*(?:GB|G)?\s*RAM\b/.exec(W) || /RAM\s*[:：]?\s*(\d{1,4})\s*(?:GB|G)?/.exec(W);
            const mRom = /(\d{1,4})\s*(?:GB|G)?\s*ROM\b/.exec(W) || /ROM\s*[:：]?\s*(\d{1,4})\s*(?:GB|G)?/.exec(W);
            if (mRam || mRom) return { sto: mRom ? mRom[1] : '', ram: mRam ? mRam[1] : '', shape: 'words' };
            /* ٢) بار: 4GB | 128GB — الأول رام والتاني سعة */
            m = /(\d{1,4})\s*(?:GB|G)\s*[|/]\s*(\d{1,4})\s*(?:GB|G)/.exec(t);
            if (m) return { sto: m[2], ram: m[1], shape: 'bar' };
            /* ٣) إنفينكس: 64+4 B — الأول سعة والتاني رام */
            m = /(\d{1,4})\s*\+\s*(\d{1,2})\s*[A-Z]?[a-z]?/.exec(t);
            if (m) return { sto: m[1], ram: m[2], shape: 'plus' };
            /* ٤) سعة صريحة لوحدها — رام مش من رقم سايب */
            const gbs = t.match(/\d{1,4}\s*(?:GB|TB)\b/g) || [];
            if (gbs.length === 1) return { sto: (gbs[0].match(/\d{1,4}/) || [''])[0], ram: '', shape: 'gb' };
            if (gbs.length >= 2) return { sto: '', ram: '', shape: 'ambiguous' };
            return { sto: '', ram: '', shape: '' };
          };
          const myCode = String(state.draft.code || '').toUpperCase();
          let rawShown = '', tokenSeen = '', reject = '';
          /* قصّ منطقة واحدة واقرأها — بيرجّع {sto, ram} أو {reject} */
          const rot180 = (cv) => {
            try {
              const rc = document.createElement('canvas');
              rc.width = cv.width; rc.height = cv.height;
              const cx2 = rc.getContext('2d');
              cx2.translate(rc.width / 2, rc.height / 2);
              cx2.rotate(Math.PI);
              cx2.drawImage(cv, -cv.width / 2, -cv.height / 2);
              return rc;
            } catch (e) { return cv; }
          };
          const readRegion = async (rg) => {
            if (!budgetLeft()) {
              try { dlog('badge_skip', { tag: rg.tag, elapsed: Date.now() - __t0, badgeMs: Date.now() - __bT0, left: Math.max(0, 8000 - (Date.now() - __bT0)) }); } catch (e) {}
              return { reject: 'budget' };
            }
            const cvD = cropCanvas(im, rg.x, rg.y, rg.w, rg.h, 3);
            let oD = null;
            try { oD = await window.OCR.recognize(cvD, null, { rotations: false, confirm: false, target: Math.min(900, Math.max(600, cvD.width)) }); } catch (e) { oD = null; }
            let flat = String((oD && oD.text) || '').replace(/\s+/g, ' ').trim();
            /* v10.517: بادج مقلوب ١٨٠° (علبة 017) — نجرب المقصوص المقلوب لو الأول مفيهوش توكن */
            if (!parseBadge(clean(flat), words(flat)).shape && budgetLeft()) {
              let oD2 = null;
              try { oD2 = await window.OCR.recognize(rot180(cvD), null, { rotations: false, confirm: false, target: Math.min(900, Math.max(600, cvD.width)) }); } catch (e) { oD2 = null; }
              const f2 = String((oD2 && oD2.text) || '').replace(/\s+/g, ' ').trim();
              if (f2 && parseBadge(clean(f2), words(f2)).shape) flat = f2;
            }
            if (!flat) return { reject: 'empty' };
            if (!rawShown) rawShown = flat.slice(0, 120);
            if (/\d{15}/.test(flat.replace(/\s/g, ''))) return { reject: 'imei' };
            /* v10.523: كود الموديل جنب البادج على علب إنفينكس — ممنوع يبقى سبب رفض.
               الرفض بس لو النص فيه IMEI كامل (يعني القص وقع على الشريط كله). */
            if (myCode && flat.toUpperCase().indexOf(myCode) >= 0) { try { dlog('badge_code_seen', { raw: flat.slice(0, 60) }); } catch (e) {} }
            /* v10.518: ستيكر المحل فيه اسم الموديل («Smart10 64G 3GB») — مش بيانات المنتج */
            try {
              const myName = String(state.draft.name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
              const flatName = flat.toUpperCase().replace(/[^A-Z0-9]/g, '');
              if (myName && myName.length >= 4 && flatName.indexOf(myName) >= 0) return { reject: 'sticker' };
            } catch (e) {}
            const pg = parseBadge(clean(flat), words(flat));
            if (!pg.shape) return { reject: 'notoken' };
            if (pg.shape === 'ambiguous') return { reject: 'ambiguous' };
            tokenSeen = pg.shape + ':' + (pg.sto || '-') + '/' + (pg.ram || '-');
            let sto = '', ram = '';
            if (pg.sto) { sto = STO_OK.indexOf(Number(pg.sto)) >= 0 ? String(pg.sto) : fixOne(String(pg.sto), (v) => STO_OK.indexOf(Number(v)) >= 0); }
            if (pg.ram) { ram = RAM_OK.indexOf(Number(pg.ram)) >= 0 ? String(pg.ram) : fixOne(String(pg.ram), (v) => RAM_OK.indexOf(Number(v)) >= 0); }
            if (pg.sto && !sto) return { reject: 'unresolved' };
            if (pg.ram && !ram) return { reject: 'unresolved' };
            if (sto && ram && Number(sto) <= Number(ram)) return { reject: 'order' };
            if (!sto && !ram) return { reject: 'unresolved' };
            return { sto: sto, ram: ram, shape: pg.shape };
          };
          const pos0 = (Scanner.lastPositions && Scanner.lastPositions()) || [];
          const cyB = pos0.length ? Number(pos0[0].cy || 0) : Math.round(nh * 0.62);
          const bhB = Math.round(nh * 0.28);
          const byB = Math.max(0, Math.round(cyB - bhB * 0.65));
          let applied = null;
          /* v10.522: الملصق المكتشف الأول — البادج قاعد جواه، والنافذة الثابتة بقت احتياطي.
             قبل كده محاولتين النافذة الثابتة كانوا بياكلوا الميزانية والمحاولة الصح بتتخطى. */
          const regs = [];
          try {
            const lb = textBandBox({ src: im, w: nw, h: nh, kind: 'canvas' });
            if (lb && lb.vw > 20 && lb.vh > 10) {
              regs.push({ tag: 'label_tr', x: Math.round(lb.vx + lb.vw * 0.55), y: Math.round(lb.vy), w: Math.max(8, Math.round(lb.vw * 0.45)), h: Math.max(8, Math.round(Math.min(lb.vh * 0.45, nh * 0.16))) });
              regs.push({ tag: 'label_tr2', x: Math.round(lb.vx + lb.vw * 0.40), y: Math.round(lb.vy), w: Math.max(8, Math.round(lb.vw * 0.60)), h: Math.max(8, Math.round(Math.min(lb.vh * 0.35, nh * 0.12))) });
            }
          } catch (e) { try { dlog('badge_label', { err: String(e).slice(0, 60) }); } catch (e2) {} }
          regs.push({ tag: 'badge_tr', x: Math.round(nw * 0.60), y: Math.max(0, Math.round(byB - bhB * 0.95)), w: Math.max(8, Math.round(nw * 0.40)), h: Math.max(8, Math.round(bhB * 0.55)) });
          regs.push({ tag: 'badge_tr2', x: Math.round(nw * 0.50), y: Math.max(0, Math.round(byB - bhB * 1.15)), w: Math.max(8, Math.round(nw * 0.50)), h: Math.max(8, Math.round(bhB * 0.80)) });
          for (const rg of regs) {
            const got = await readRegion(rg);
            if (got.sto || got.ram) { applied = { sto: got.sto, ram: got.ram, tag: rg.tag, shape: got.shape }; break; }
            reject = got.reject || reject;
          }
          if (applied) {
            if (applied.sto && !state.draft.storage) setDraftField('storage', String(applied.sto));
            if (applied.ram && !state.draft.ram) setDraftField('ram', String(applied.ram));
            /* v10.523b: البادج شاف رقم مختلف عن اللي في الخانة → «مش متأكد» ونسجّل مين كتب إيه */
            try {
              state.unsure = state.unsure || {};
              const dis = {};
              if (applied.sto && state.draft.storage && String(applied.sto) !== String(state.draft.storage)) { markUnsure('storage', 'capacity'); dis.storage = [applied.sto, state.draft.storage]; }
              if (applied.ram && state.draft.ram && String(applied.ram) !== String(state.draft.ram)) { markUnsure('ram', 'capacity'); dis.ram = [applied.ram, state.draft.ram]; }
              if (Object.keys(dis).length) dlog('badge_disagree', dis);
            } catch (e) {}
          }
          dlog('badge_ocr', { region: applied ? applied.tag : 'none', raw: rawShown, token: tokenSeen,
            got: applied ? { sto: applied.sto, ram: applied.ram } : null, shape: applied ? applied.shape : '', reject: applied ? '' : reject,
            applied: { storage: state.draft.storage || '', ram: state.draft.ram || '' } });
          if (!applied && tokenSeen) dlog('badge_review', { raw: rawShown, token: tokenSeen, why: reject || 'unresolved' });
        }
      } catch (e) { try { dlog('badge_ocr', { err: String(e).slice(0, 80) }); } catch (e2) {} }

      const __partial = {};
      let __lastStep = '';
      try {
        res = await Promise.race([
          analyzeStill(still, (k) => { __lastStep = k; }, (f) => { try { Object.assign(__partial, f || {}); } catch (e) {} }),
          new Promise((r2) => setTimeout(() => r2('TIMEOUT'), 12000))
        ]);
      } catch (e) { res = null; }
      if (res === 'TIMEOUT') { timedOut = true; res = null; }
      try { await applyKnowledge(); } catch (e) {}
      if (res && res.fields) applyOcrFields(res.fields, 90, true);
      else if (timedOut) {
        /* v10.502: القطع ممنوع يرمي اللي اتقرا — الحقول الجزئية بتتسلّم والسبب بيتسجل */
        try {
          const pf = __partial || {};
          const has = Object.keys(pf).filter((k) => pf[k]);
          if (has.length) applyOcrFields(pf, 55, true);
          readFailLog('engine_timeout', { img: [nw, nh], box: [nw, nh], ms: Date.now() - __t0, path: 'whole', err: 'partial:' + has.join(',') + ' engine_ms=' + __engineMs });
        } catch (e) {}
      }
      /* v10.295: تقرير بعد كل محاولة قراءة من «من الصور» */
      try {
        const ff0 = (res && res.fields) || {};
        capReport({ id: 'u' + Date.now().toString(36), platform: platName(), w: still.w, h: still.h,
          stages: (res && res.stages) || {}, rowsN: (res && res.rowsN) || 0,
          got: { imei1: ff0.imei1, imei2: ff0.imei2, serial: ff0.serial, model: ff0.model },
          end: res ? 'ok' : 'error', ms: (res && res.ms) || 0 });
      } catch (e) {}
      /* ٣) الباركود بعد القراءة (اختياري) — فك الباركود بيشغل نفس الـworker
         فلو اشتغل الأول بيخلي قراءة الـOCR تتأخر وتفشل */
      let codes = [];
      try { codes = await __bcRun(); } catch (e) { codes = []; }
      /* v10.513: فك باركود عنيد — تكبير ٢× و٣×، ونص الملصق الأيسر/الأيمن، ودوران ٩٠/١٨٠.
         الصور الصغيرة محتاجة بكسل أكتر، والستيكر نادرًا بيغطي الباركود كله. */
      try {
        if (!(codes && codes.length) && window.Scanner) {
          const __pos2 = (Scanner.lastPositions && Scanner.lastPositions()) || [];
          const cy2 = __pos2.length ? Number(__pos2[0].cy || 0) : Math.round(nh * 0.62);
          const bh2 = Math.round(nh * 0.22);
          const by0 = Math.max(0, Math.round(cy2 - bh2 * 0.6));
          const bhh = Math.min(nh - by0, bh2);
          const tries = [];
          for (const up2 of [2, 3]) {
            tries.push({ tag: 'band' + up2, x: 0, y: by0, w: nw, h: bhh, f: up2, rot: 0 });
          }
          tries.push({ tag: 'left', x: 0, y: by0, w: Math.round(nw * 0.62), h: bhh, f: 2, rot: 0 });
          tries.push({ tag: 'right', x: Math.round(nw * 0.38), y: by0, w: Math.round(nw * 0.62), h: bhh, f: 2, rot: 0 });
          tries.push({ tag: 'rot90', x: 0, y: by0, w: nw, h: bhh, f: 2, rot: 90 });
          tries.push({ tag: 'rot180', x: 0, y: by0, w: nw, h: bhh, f: 2, rot: 180 });
          for (const t2 of tries) {
            if ((Date.now() - __t0) > 9500) { try { dlog('bc_hard', { tag: 'budget', tries: tries.length }); } catch (e) {} break; }
            const f2c = Math.min(t2.f, 2000 / Math.max(1, t2.w));
            let cvB = cropCanvas(im, t2.x, t2.y, t2.w, t2.h, f2c);
            if (t2.rot) {
              const rc = document.createElement('canvas');
              const rot = t2.rot;
              rc.width = rot === 180 ? cvB.width : cvB.height;
              rc.height = rot === 180 ? cvB.height : cvB.width;
              const cx2 = rc.getContext('2d');
              cx2.translate(rc.width / 2, rc.height / 2);
              cx2.rotate((rot * Math.PI) / 180);
              cx2.drawImage(cvB, -cvB.width / 2, -cvB.height / 2);
              cvB = rc;
            }
            let got2 = [];
            try { got2 = await Scanner.decodeFast(cvB, cvB.width, cvB.height, 0); } catch (e) { got2 = []; }
            if (got2 && got2.length) {
              codes = got2;
              dlog('bc_hard', { tag: t2.tag, factor: t2.f, rot: t2.rot, n: got2.length });
              break;
            }
          }
          if (!(codes && codes.length)) dlog('bc_hard', { tag: 'none', tries: tries.length });
        }
      } catch (e) { try { dlog('bc_hard', { err: String(e).slice(0, 80) }); } catch (e2) {} }
      if (codes && codes.length) { handleCodes(codes); }
      /* v10.511: الباركود مرساة الملصق المطبوع — بنقص شريط واسع حواليه من الصورة الأصلية،
         نكبّره، ونقراه لوحده قبل أي نص من الصورة الكاملة. السعة واللون والكود من هنا.
         v10.516: أكتر من شريط مرشّح، والشريط اللي نصه طويل (٧٨٥ حرف رموز = ملمس مش سطر)
         بيترفض ونروح لللي بعده؛ والاختيار للنص القصير اللي فيه حقول. */
      try {
        const __pos = (Scanner.lastPositions && Scanner.lastPositions()) || [];
        if (window.OCR) {
          /* v10.520: الشريط مش نافذة ثابتة — من الباركود لو موجود، وإلا من الملصق المكتشف نفسه.
             ولو الملصق بيغطي معظم الصورة بناخد شريطه العلوي مش الملصق كله. */
          let src = 'barcode', bands = [];
          const cy = __pos.length ? Number(__pos[0].cy || 0) : 0;
          const bandH = Math.round(nh * 0.28);
          /* v10.522: شرائط الملصق المكتشف بتيجي الأول — الشريط اللي فوق الملصق مش بيقرا حاجة */
          try {
            const lb0 = textBandBox({ src: im, w: nw, h: nh, kind: 'canvas' });
            if (lb0 && lb0.vw > 20 && lb0.vh > 10) {
              const topH0 = Math.max(10, Math.round(Math.min(lb0.vh * 0.40, nh * 0.20)));
              bands.push({ tag: 'label_top', y0: Math.max(0, Math.round(lb0.vy)), h: topH0, bonus: 5 });
              bands.push({ tag: 'label_top2', y0: Math.max(0, Math.round(lb0.vy + lb0.vh * 0.15)), h: topH0, bonus: 2 });
              dlog('label_text_band', { src: 'label', box: [Math.round(lb0.vx), Math.round(lb0.vy), Math.round(lb0.vw), Math.round(lb0.vh)], frac: +((lb0.vw * lb0.vh) / (nw * nh)).toFixed(2) });
            }
          } catch (e) {}
          if (__pos.length) {
            bands = bands.concat([
              { tag: 'mid', y0: Math.max(0, Math.round(cy - bandH * 0.65)), h: bandH },
              { tag: 'up', y0: Math.max(0, Math.round(cy - bandH * 1.15)), h: Math.round(bandH * 0.75) }
            ]);
          } else {
            src = 'label';
            if (!bands.length) {
              bands = [
                { tag: 'center_top', y0: Math.round(nh * 0.14), h: Math.round(nh * 0.14) },
                { tag: 'center_mid', y0: Math.round(nh * 0.34), h: Math.round(nh * 0.16) }
              ];
            }
          }
          const fA = Math.min(2.5, Math.max(1.2, 1400 / Math.max(1, nw)));
          let best = null, attempts = [];
          for (const bd of bands) {
            if ((Date.now() - __t0) > 14000) { attempts.push({ tag: bd.tag, skip: 'budget', elapsed: Date.now() - __t0 }); break; }
            const hh = Math.min(nh - bd.y0, bd.h);
            if (hh < 12) continue;
            const cvA = cropCanvas(im, 0, bd.y0, nw, hh, fA);
            let oA = null;
            try { oA = await window.OCR.recognize(cvA, null, { rotations: false, confirm: false, target: Math.min(1400, Math.max(900, cvA.width)) }); } catch (e) { oA = null; }
            const tA = String((oA && oA.text) || '');
            const lines = tA.split(/\n+/).filter((x) => x.trim()).length;
            const long = tA.length > 240;
            const pA = (!long && window.OCR.parse) ? window.OCR.parse(tA) : null;
            const nf = pA ? ['storage', 'ram', 'colour', 'model', 'imei1', 'imei2', 'serial', 'name'].filter((k) => pA[k]).length : 0;
            attempts.push({ tag: bd.tag, len: tA.length, lines: lines, fields: nf, long: long });
            if (long || !tA) continue;
            const score = nf * 10 + (lines <= 2 ? 3 : 0) - tA.length / 120 + (bd.bonus || 0);
            if (!best || score > best.score) best = { score: score, tag: bd.tag, y0: bd.y0, hh: hh, tA: tA, pA: pA, nf: nf };
          }
          if (best && best.pA) {
            const pA = best.pA;
            const setIf = (k, v) => { if (v && !state.draft[k]) setDraftField(k, String(v)); };
            setIf('storage', pA.storage);
            setIf('ram', pA.ram);
            if (pA.colour && !state.draft.colour) setDraftField('colour', pA.colour);
            if (pA.model && !state.draft.code && codeKnown(pA.model)) setDraftField('code', pA.model);
            if (pA.imei1 && !state.draft.imei1) setDraftField('imei1', pA.imei1);
            if (pA.imei2 && !state.draft.imei2) setDraftField('imei2', pA.imei2);
            if (pA.serial && !state.draft.serial) setDraftField('serial', pA.serial);
            if (pA.name && !state.draft.name) setDraftField('name', pA.name);
          }
          const bd = best || null;
          /* v10.520: الأحداث اللي المختبر بيقيس بيها الشريط — راجعة بالاسم القديم */
          try {
            if (bd) dlog('label_pick', { src: src, x: 0, y: Math.round(bd.y0), w: Math.round(nw), h: Math.round(bd.hh), yFrac: +(bd.y0 / nh).toFixed(3), hFrac: +(bd.hh / nh).toFixed(3), tag: bd.tag });
            else dlog('label_pick', { src: src, none: true, attempts: attempts });
          } catch (e) {}
          dlog('label_anchor_ocr', { crop: bd ? [Math.round(nw * fA), Math.round(bd.hh * fA)] : null, band_tag: bd ? bd.tag : 'none',
            y: bd ? bd.y0 : null, factor: +fA.toFixed(2), textLen: bd ? bd.tA.length : 0,
            label_text: bd ? String(bd.tA).slice(0, 300) : '',
            band: bd ? { yFrac: +(bd.y0 / nh).toFixed(3), hFrac: +(bd.hh / nh).toFixed(3) } : null,
            attempts: attempts,
            got: { storage: (bd && bd.pA && bd.pA.storage) || '', ram: (bd && bd.pA && bd.pA.ram) || '', colour: (bd && bd.pA && bd.pA.colour) || '', model: (bd && bd.pA && bd.pA.model) || '' } });
        }
      } catch (e) { try { dlog('label_anchor_ocr', { err: String(e).slice(0, 80) }); } catch (e2) {} }
      /* v10.295: تأكيد المواصفات (الرام بتضيع في مسار «من الصور») */
      try {
        const ff = (res && res.fields) || {};
        const iph3 = /iphone|ipad|apple/i.test(String(ff.model || '') + ' ' + String(state.draft.code || ''));
        if (ff.storage && !state.draft.storage) setDraftField('storage', String(ff.storage));
        if (ff.ram && !state.draft.ram && !iph3) setDraftField('ram', String(ff.ram));
        dlog('whole_fields', { ram: ff.ram || '', storage: ff.storage || '', imei1: !!ff.imei1, imei2: !!ff.imei2, serial: !!ff.serial });
      /* v10.502: تفكيك زمن القراءة بالمراحل */
      try { dlog('whole_stages', { total: Date.now() - __t0, timedOut: timedOut, lastStep: __lastStep, stages: (res && res.stages) || null, partialFields: Object.keys(__partial || {}).filter((k) => __partial[k]), codes: (codes || []).length }); } catch (e) {}
      } catch (e) {}
      /* v10.187: نفس الرقم في الخانتين؟ IMEI 2 يفضل فاضي (مفيش تخمين) */
      try {
        const a = String(state.draft.imei1 || '').replace(/\D/g, '');
        const b2 = String(state.draft.imei2 || '').replace(/\D/g, '');
        if (a && b2 && a === b2) { setDraftField('imei2', ''); state.dupImei = true; }
      } catch (e) {}
      /* ٥) النتيجة */
      const got = JSON.stringify(state.draft) !== before;
      const noResult = !got && !(codes && codes.length);
      if (noResult) {
        if (cropState.loadFailed) { showCropFail(true, 'decode'); }
        const why = cropState.loadFailed ? 'no_still'
          : timedOut ? 'engine_timeout'
          : !ocrReady() ? 'engine_not_started'
          : 'no_text';
        readFailLog(why, { img: [nw, nh], box: [nw, nh], ms: Date.now() - __t0, path: 'whole' });
        /* v10.523b: فشل صامت = أسوأ من فشل صريح. صفر حقول وصفر باركود معناها لازم تظهر رسالة
           بسببها، وزر إعادة، مهما كان السبب (وقت/محرك مش جاهز/مفيش نص). */
        try {
          if (!cropState.loadFailed) showCropFail(true, 'whole');
          toast(why === 'engine_timeout' ? T('readFailedWhole') : T('cropNoReadWhole'), true);
          const rb = $('#cropFailB');
          if (rb) rb.hidden = false;
        } catch (e) {}
      }
      showAppliedChips();
      if (!noResult) try {
        const nf2 = ['imei1', 'imei2', 'name', 'serial'].filter((k) => !!state.draft[k]).length;
        readOkReport({ ms: Date.now() - __t0, path: 'whole', fields: nf2 });
      } catch (e) {}
      if (!noResult) try {
        const was = JSON.parse(before || '{}');
        const now = {};
        Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); now[k] = el ? String(el.value || '').trim() : ''; });
        const gotList = [];
        if (now.imei1 && now.imei1 !== was.imei1) gotList.push(T('lImei1'));
        if (now.imei2 && now.imei2 !== was.imei2) gotList.push(T('lImei2'));
        if (now.serial && now.serial !== was.serial) gotList.push(T('lSerial'));
        if (now.name && now.name !== was.name) gotList.push(T('lName'));
        if (now.code && now.code !== was.code) gotList.push(T('lCode'));
        if (now.storage && now.storage !== was.storage) gotList.push(T('lStorage'));
        if (now.ram && now.ram !== was.ram) gotList.push(T('lRam'));
        if (now.colour && now.colour !== was.colour) gotList.push(T('lColour'));
        if (gotList.length) toast(T('ocrFound', { x: gotList.join(' · ') }));
        else if (!(codes && codes.length) && !timedOut) toast(T('cropNoReadWhole'), true);
        dlog('whole_done', { ms: Date.now() - __t0, timedOut: timedOut, fields: gotList.length, codes: (codes || []).length });
      } catch (e) {}
      if (noResult) {
        /* v10.262: مفيش نتيجة جديدة؟ نرجّع اللي كان مكتوب بدل ما نسيبه فاضي */
        try {
          const pd = JSON.parse(prevDraft || '{}');
          if (pd && Object.keys(pd).length) {
            /* v10.523b: حقول الهوية (IMEI/سيريال/كود/باركود) ممنوع ترجع من درافت قديم —
               ده كان ممكن يحفظ أرقام جهاز على جهاز تاني */
            ['imei1', 'imei2', 'serial', 'code', 'barcode'].forEach((k) => { delete pd[k]; });
            if (!Object.keys(pd).length) throw new Error('identity-only');
            state.draft = pd;
            Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); if (el) el.value = prevFields[k] || ''; });
            try { refreshFields(); } catch (e2) {}
            try { showAppliedChips(); } catch (e2) {}
          }
        } catch (e2) {}
      }
    } catch (e) {
      showCropFail(true, 'whole');
      try { toast(T('readFailedWhole'), true); } catch (e2) {}
      /* v10.262: استثناء وسط القراية ما يمسحش اللي كان مكتوب */
      try {
        const pd = JSON.parse(prevDraft || '{}');
        ['imei1', 'imei2', 'serial', 'code', 'barcode'].forEach((k) => { delete pd[k]; });
        if (pd && Object.keys(pd).length) {
          state.draft = pd;
          Object.keys(FIELD_IDS).forEach((k) => { const el = $(FIELD_IDS[k]); if (el) el.value = prevFields[k] || ''; });
          try { refreshFields(); } catch (e2) {}
        }
      } catch (e2) {}
    }
    setCropBusy(false);
    clearInterval(__tick);
    btn.textContent = T('cropScan');
  }

  /* v10.348: سؤال «إلغاء» في وضع الدفعة — صورة واحدة ولا الدفعة كلها */
  /* v10.389: تأكيد بسيط بنعم/إلغاء — لأي إجراء بيمسح داتا */
  function askYesNo(text, yesLabel, onYes) {
    let ov = document.getElementById('askOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'askOv';
      ov.className = 'askov';
      ov.hidden = true;
      ov.innerHTML = '<div class="askcard" role="dialog" aria-modal="true" aria-labelledby="askTxt"><div class="asktxt" id="askTxt"></div>'
        + '<button type="button" class="askb" id="askA"></button>'
        + '<button type="button" class="askb askdanger" id="askB"></button>'
        + '<button type="button" class="askb askkeep" id="askC"></button></div>';
      document.body.appendChild(ov);
    }
    const a = ov.querySelector('#askA'), b2 = ov.querySelector('#askB'), c = ov.querySelector('#askC');
    try { ov.querySelector('.askcard').setAttribute('role', 'dialog'); ov.querySelector('.askcard').setAttribute('aria-modal', 'true'); ov.querySelector('.askcard').setAttribute('aria-labelledby', 'askTxt'); } catch (e) {}
    ov.querySelector('#askTxt').textContent = text;
    a.hidden = true;
    b2.hidden = false;
    b2.textContent = yesLabel || T('admOk');
    c.hidden = false;
    c.textContent = T('actCancel');
    b2.onclick = () => { ov.hidden = true; try { onYes(); } catch (e) {} };
    c.onclick = () => { ov.hidden = true; };
    ov.hidden = false;
  }

  function askCropCancel(onThis, onAll) {
    let ov = document.getElementById('askOv');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'askOv';
      ov.className = 'askov';
      ov.hidden = true;
      ov.innerHTML = '<div class="askcard"><div class="asktxt" id="askTxt"></div>'
        + '<button type="button" class="askb" id="askA"></button>'
        + '<button type="button" class="askb askdanger" id="askB"></button>'
        + '<button type="button" class="askb askkeep" id="askC"></button></div>';
      document.body.appendChild(ov);
    }
    ov.querySelector('#askTxt').textContent = T('cancelAsk');
    const a = ov.querySelector('#askA'), b2 = ov.querySelector('#askB'), c = ov.querySelector('#askC');
    a.textContent = T('cancelThisOnly');
    b2.textContent = T('cancelWholeBatch');
    c.textContent = T('cancelKeepGoing');
    a.onclick = () => { ov.hidden = true; try { onThis(); } catch (e) {} };
    b2.onclick = () => { ov.hidden = true; try { onAll(); } catch (e) {} };
    c.onclick = () => { ov.hidden = true; };
    ov.hidden = false;
  }
  function wireCrop() {
    const wrap = $('#cropWrap');
    let mode = '', startPt = null, orig = null;
    /* v10.376: السحب بيتحرك بالصورة لما تكون مكبّرة — مش بيرسم تحديد فوق بعضه */
    let panStart = null, panScroll = null, panScreen = null;
    const livePointers = new Set();
    const stage = $('#cropStage');

    wrap.addEventListener('pointerdown', (e) => {
      if ($('#crop').hidden) return;
      try { livePointers.add(e.pointerId); } catch (err) {}
      const p = pointerToNatural(e);
      const onHandle = !!e.target.closest('.h');
      const inside = cropState.sel && p.x >= cropState.sel.x && p.x <= cropState.sel.x + cropState.sel.w &&
        p.y >= cropState.sel.y && p.y <= cropState.sel.y + cropState.sel.h;
      try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
      const zoomed = Number(cropState.scale || 1) > 1.01;
      /* إصبعين = تحريك دايماً · إصبع واحد بره التحديد والصورة مكبّرة = تحريك */
      if (livePointers.size >= 2 || (zoomed && !inside && !onHandle)) {
        mode = 'pan';
        panScreen = { x: e.clientX, y: e.clientY };
        panScroll = { l: stage ? stage.scrollLeft : 0, t: stage ? stage.scrollTop : 0 };
        try { wrap.style.cursor = 'grabbing'; } catch (err) {}
        e.preventDefault();
        return;
      }
      if (onHandle && cropState.sel) { mode = 'resize'; startPt = p; orig = Object.assign({}, cropState.sel); }
      else if (inside) { mode = 'move'; startPt = p; orig = Object.assign({}, cropState.sel); }
      else {
        mode = 'new'; startPt = p;
        cropState.sel = { x: p.x, y: p.y, w: 1, h: 1 };
        renderSel();
      }
      e.preventDefault();
    });

    wrap.addEventListener('pointermove', (e) => {
      if (!mode) return;
      if (mode === 'pan') {
        /* تحريك الصورة تحت الإصبع/الماوس — سحب حر في المحورين */
        if (!stage || !panScreen || !panScroll) return;
        stage.scrollLeft = panScroll.l - (e.clientX - panScreen.x);
        stage.scrollTop = panScroll.t - (e.clientY - panScreen.y);
        e.preventDefault();
        return;
      }
      const p = pointerToNatural(e);
      const img = $('#cropImg');
      if (mode === 'new') cropState.sel = normRect(startPt, p);
      else if (mode === 'move') cropState.sel = clampRect({ x: orig.x + (p.x - startPt.x), y: orig.y + (p.y - startPt.y), w: orig.w, h: orig.h }, img);
      else cropState.sel = clampRect({ x: orig.x, y: orig.y, w: Math.max(10, orig.w + (p.x - startPt.x)), h: Math.max(10, orig.h + (p.y - startPt.y)) }, img);
      renderSel();
      e.preventDefault();
    });

    const end = (e) => {
      try { if (e && e.pointerId != null) livePointers.delete(e.pointerId); } catch (err) {}
      if (mode === 'pan') { try { wrap.style.cursor = ''; } catch (err) {} }
      mode = ''; startPt = null; panScreen = null; panScroll = null;
    };
    wrap.addEventListener('pointerup', end);
    wrap.addEventListener('pointercancel', end);
    wrap.addEventListener('pointerleave', end);

    $$('#cropZoom button').forEach(b => b.addEventListener('click', () => setZoom(Number(b.dataset.z))));
    $('#cropFailWhole').addEventListener('click', () => { showCropFail(false); scanWholePhoto(); });
    $('#cropFailManual').addEventListener('click', () => { showCropFail(false); closeCrop(); setTimeout(() => $('#fCode').focus(), 120); });
    $('#cropCancel').addEventListener('click', () => {
      /* v10.267: «إلغاء» يشتغل من أول دوسة حتى لو فيه قراءة شغالة */
      state.cropAbort = true;
      setCropBusy(false);
      const inBatch = !!(state.batch && state.batch.files && state.batch.files.length > 1);
      if (inBatch) {
        /* v10.348: في وضع الدفعة «إلغاء» بيسأل: الصورة دي بس ولا الدفعة كلها */
        askCropCancel(
          () => { closeCrop(); setTimeout(() => { try { batchNext(); } catch (e) {} }, 120); },
          () => { try { batchStop(); } catch (e) {} closeCrop(); try { toast(T('batchStopped')); } catch (e) {} }
        );
        return;
      }
      /* v10.523f: «إلغاء» كان بيرجّع للكاميرا والقيم لسه متطبّقة — يعني بيحفظ وهو اسمه إلغاء.
         دلوقتي بيمسح اللي اتقرا فعلًا (وفي وضع التعديل بيرجّع السجل زي ما كان). */
      try {
        if (state.editId) { clearDraft(); } else { clearDraft(); resetTransientState(); }
        try { dlog('crop_cancelled', { had: Object.keys(state.draft || {}).filter((k) => state.draft[k]).length }); } catch (e) {}
      } catch (e) {}
      closeCrop();
    });
    const dn = $('#cropDone');
    if (dn) dn.addEventListener('click', () => {
      /* تأكيد حقيقي على شاشة القص — قبل كده مفيش غير «إلغاء» */
      try { state.cropAbort = false; setCropBusy(false); } catch (e) {}
      try { saveDevice(); } catch (e) {}
      setTimeout(() => { try { if (!$('#crop').hidden) closeCrop(); } catch (e) {} }, 300);
    });
    const bs = $('#cropBatchStop');
    if (bs) bs.addEventListener('click', () => { batchStop(); try { toast(T('batchStopped')); } catch (e) {} });
    const nx2 = $('#cropNext');
    if (nx2) nx2.addEventListener('click', () => {
      /* الحفظ نفسه بيكمّل للصورة اللي بعدها في وضع الدفعة */
      try { saveDevice(); } catch (e) {}
      /* v10.352: لو الفورم محتاج بيانات، الشاشة اللي ورا لازم تبان — بنقفل القص ونفتح المراجعة */
      setTimeout(() => {
        try {
          const d = state.draft || {};
          const missing = !(d.code || d.name || d.serial) || (!d.imei1 && !d.serial);
          const stillCrop = !$('#crop').hidden;
          if (stillCrop && missing) { closeCrop(); try { openReviewSheet(); } catch (e) {} }
        } catch (e) {}
      }, 900);
    });
    const cropAutoBtn = $('#cropAuto');
    if (cropAutoBtn) cropAutoBtn.addEventListener('click', () => { cropAutoSet(cropAutoOn !== true); });
    $('#cropScan').addEventListener('click', scanCrop);
    $('#cropWhole').addEventListener('click', scanWholePhoto);
    const rotB = $('#cropRot');
    if (rotB) rotB.addEventListener('click', () => { haptic('tap'); cropRotate(90); });
    window.addEventListener('resize', () => { if (!$('#crop').hidden) fitCrop(); });
  }

  /* ---------------- التحديث التلقائي ---------------- */
  let swReg = null, updatePending = false, reloading = false;

  function hasUnsaved() {
    const d = state.draft;
    return !!(d.code || d.name || d.imei1 || d.imei2 || d.serial || d.sr || d.colour || d.barcode);
  }

  function showUpdateBar(on) {
    const el = $('#updateBar');
    if (!el) return;
    el.hidden = !on;
    if (on) $('#updateTxt').textContent = T('updateReady');
  }

  /* v10.204: مفيش reload في نص الشغل — فورم فيه بيانات، كاميرا/قص مفتوح، أو دفعة صور شغالة */
  function busyWorking() {
    try {
      if (hasUnsaved()) return 'form';
      if (!$('#crop').hidden) return 'crop';
      if (window.Scanner && Scanner.isActive && Scanner.isActive()) return 'cam';
      if (state.batch && state.batch.files && state.batch.files.length) return 'batch';
      const scan = $('#screen-scan');
      if (scan && !scan.hidden) return 'cam';
    } catch (e) {}
    return '';
  }
  function tryApplyUpdate(force) {
    if (reloading) return;
    const why = busyWorking();
    if (!force && why) {
      updatePending = true;
      showUpdateBar(true);
      try {
        const t = $('#updateTxt');
        if (t) t.textContent = (why === 'batch') ? T('updateAfterBatch') : T('updateAfterWork');
      } catch (e) {}
      return;
    }
    /* v10.440: إعادة تحميل واحدة لكل نسخة — أي تكرار بعد كده بيوقف اللوب */
    let lastReload = '';
    try { lastReload = localStorage.getItem('dl.reloadedFor') || ''; } catch (e) {}
    const target = String(state.remoteVersion || APP_VERSION);
    if (lastReload === target) { try { cover('update_reload_blocked', { v: target }); } catch (e) {} return; }
    const n = Number(sessionStorage.getItem('imei.reloads') || '0');
    if (n >= 2) return;
    try { localStorage.setItem('dl.reloadedFor', target); } catch (e) {}
    try { cover('update_reload', { v: target, n: n + 1 }); } catch (e) {}
    sessionStorage.setItem('imei.reloads', String(n + 1));
    reloading = true;
    location.reload();
  }

  function maybeApplyPending() {
    if (!updatePending || reloading) return;
    if (busyWorking()) return;
    tryApplyUpdate(false);
  }

  /* v10.504: التطبيق اللي فاضل مفتوح على تاب طول اليوم كان بيفضل شغال على سكريبت قديم
     لحد ما حد يعمل ريفريش. دلوقتي: فحص نسخة لما التاب يرجع يبان، وكل ٥ دقايق وهو ظاهر.
     الريفريش بيحصل لوحده وبهدوء، وممنوع يقطع قراءة أو فورم فيه كتابة — بيتأجل لحد ما يخلص. */
  let __verPoll = null, __verChecking = false;
  async function quietVersionCheck() {
    if (__verChecking || reloading) return;
    if (document.hidden) return;
    __verChecking = true;
    try {
      const r = await Promise.race([
        fetch('app-version.json?t=' + Date.now() + '&r=' + Math.random(), { cache: 'no-store' }),
        new Promise((res) => setTimeout(() => res(null), 6000))
      ]);
      if (!r || !r.ok) return;
      const d = await Promise.race([r.json(), new Promise((res) => setTimeout(() => res(null), 3000))]);
      const remote = d && d.version ? String(d.version) : '';
      if (!remote) return;
      state.remoteVersion = remote;
      const newer = remote !== APP_VERSION;
      try { dlog('ver_poll', { running: APP_VERSION, remote: remote, newer: newer, busy: busyWorking() || '' }); } catch (e) {}
      if (newer) { updatePending = true; tryApplyUpdate(false); }
    } catch (e) {
    } finally { __verChecking = false; }
  }
  function startVersionWatch() {
    try {
      document.addEventListener('visibilitychange', () => { if (!document.hidden) quietVersionCheck(); });
      if (!__verPoll) __verPoll = setInterval(() => { if (!document.hidden) quietVersionCheck(); }, 5 * 60 * 1000);
    } catch (e) {}
  }

  /* v10.401: الفحص اليدوي بقى يقارن نسخة السيرفر الحقيقية (بكسر الكاش) بالنسخة الشغالة،
     ويرجّع النتيجة — قبل كده كان بيسأل الـSW بس وبيقول «آخر نسخة» دايمًا */
  async function checkForUpdate() {
    /* v10.404: الفحص كله بسقف زمني — كان بيعلّق على swReg.update() ويقعد ساكت دقيقة،
       وفشل الشبكة كان بيتقال عليه «أنت على آخر نسخة». دلوقتي: نجاح/جديد/فشل، وكلهم في اللوج. */
    const withTimeout = (pr, ms, fallback) => Promise.race([
      pr.catch(() => fallback),
      new Promise((res) => setTimeout(() => res(fallback), ms))
    ]);
    let remote = '';
    let fetchErr = '';
    try {
      const r = await withTimeout(fetch('app-version.json?t=' + Date.now() + '&r=' + Math.random(), { cache: 'no-store' }), 8000, null);
      if (r && r.ok) {
        const d = await withTimeout(r.json(), 4000, null);
        remote = String((d && d.version) || '');
      } else if (r && !r.ok) {
        fetchErr = 'http_' + r.status;
      } else {
        fetchErr = 'timeout';
      }
    } catch (e) { fetchErr = String((e && e.message) || e || 'fetch').slice(0, 60); }
    try {
      if (!swReg) swReg = await withTimeout(navigator.serviceWorker.getRegistration(), 3000, null);
      if (swReg) await withTimeout(swReg.update(), 5000, null);
    } catch (e) {}
    if (!remote) {
      try { cover('update_check', { cur: APP_VERSION, remote: '', branch: 'failed', err: fetchErr || 'no_data' }); } catch (e) {}
      try { updReportFail(fetchErr || 'no_data'); } catch (e) {}
      return { newer: false, remote: '', error: true };
    }
    state.remoteVersion = remote;
    const cmp = (a, b) => {
      const pa = String(a || '').replace(/[^0-9.]/g, '').split('.').map(Number);
      const pb = String(b || '').replace(/[^0-9.]/g, '').split('.').map(Number);
      for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        const x = pa[i] || 0, y = pb[i] || 0;
        if (x !== y) return x > y ? 1 : -1;
      }
      return 0;
    };
    const newer = cmp(remote, APP_VERSION) > 0;
    if (newer) {
      /* v10.447: إعلان واحد لكل نسخة في الجلسة — بانر + توست مرة واحدة بس */
      let seen = '';
      try { seen = sessionStorage.getItem('dl.announced') || ''; } catch (e) {}
      if (seen !== remote) {
        try { sessionStorage.setItem('dl.announced', remote); } catch (e) {}
        try { showUpdateBar(true); } catch (e) {}
        try { toast(T('updFound', { v: remote })); } catch (e) {}
        try { cover('update_announce', { v: remote }); } catch (e) {}
      }
      try { cover('update_check', { cur: APP_VERSION, remote: remote, branch: 'newer' }); } catch (e) {}
      return { newer: true, remote: remote };
    }
    try { cover('update_check', { cur: APP_VERSION, remote: remote, branch: 'same' }); } catch (e) {}
    return { newer: false, remote: remote };
  }

  let verChecked = false;

  /* الملفات الجديدة بقت على السيرفر فعلًا؟ بنقرا js/app.js نفسه ونتأكد إن رقم النسخة
     اللي جواه = النسخة اللي المنافيست بيقولها. مفيش تأكيد = مفيش إعادة تحميل. */
  async function remoteVersionLive(remote) {
    try {
      const r = await fetch('js/app.js?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return false;
      const t = await r.text();
      return t.indexOf("APP_VERSION = '" + remote + "'") >= 0;
    } catch (e) { return false; }
  }

  /* v10.211: التحديث الإجباري — minVersion من version.json مقابل نسخة الغلاف */
  function nativeCode() {
    try {
      const v = window.__nativeVersionCode || (window.DeviceLogNative && window.DeviceLogNative.versionCode) || 0;
      return Number(v) || 0;
    } catch (e) { return 0; }
  }
  async function checkMinVersion() {
    try {
      const r = await fetch('version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!r.ok) return;
      const d = await r.json();
      const min = Number(d && d.minVersion) || 0;
      const mine = nativeCode();
      const remoteCode = Number(d && d.versionCode) || 0;
      /* v10.217: تحديث جاي — نبلّغ الأعضاء قبل التنزيل (مرة واحدة لكل نسخة) */
      try {
        if (mine && remoteCode > mine && min <= mine) {
          const key = 'dl.updSeen.' + remoteCode;
          const el = $('#updNotice');
          if (el && !localStorage.getItem(key)) {
            const t = $('#updNoticeT'); if (t) t.textContent = T('updComing');
            const b = $('#updNoticeB'); if (b) b.textContent = String((d && (d.notes || d.notes_en)) || '').slice(0, 200);
            const go = $('#updNoticeGo');
            if (go) { go.textContent = T('updDownload'); go.onclick = () => { try { location.href = d.apk || d.url || d.downloadUrl || ''; } catch (e) {} }; }
            const x = $('#updNoticeX');
            if (x) x.onclick = () => { try { el.hidden = true; } catch (e) {} };
            el.hidden = false;
            try { localStorage.setItem(key, '1'); } catch (e) {}
            logEvent('upd_notice_seen', { remote: remoteCode, mine: mine, notes: String((d && d.notes) || '').slice(0, 80) });
          }
        }
      } catch (e) {}
      if (!min || !mine || mine >= min) return;
      const apk = d.apk || d.url || d.downloadUrl || '';
      const el = $('#forceUpd');
      if (el) {
        const t = $('#forceUpdT'); if (t) t.textContent = T('forceUpdTitle');
        const b = $('#forceUpdB'); if (b) b.textContent = T('forceUpdBtn');
        const s2 = $('#forceUpdS'); if (s2) s2.textContent = T('forceUpdNote', { n: String(min) });
        if (apk && b) { b.onclick = () => { try { location.href = apk; } catch (e) {} }; }
        el.hidden = false;
        dlog('force_update', { mine: mine, min: min });
      }
    } catch (e) { softFail('checkMinVersion', e, 'updCheckFail'); }
  }

  /* v10.419: التحديث الإجباري على الويب — نسخة أقدم من الحد الأدنى بتتقفل بشاشة
     مالهاش مخرج غير التحديث (وفيه تخطي محلي لجهاز مجدي بالضغط ٥ مرات على العنوان). */
  const WEB_MIN_DEFAULT = 'v10.340';
  function cmpVer(a, b) {
    const pa = String(a || '').replace(/[^0-9.]/g, '').split('.').map(Number);
    const pb = String(b || '').replace(/[^0-9.]/g, '').split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const x = pa[i] || 0, y = pb[i] || 0;
      if (x !== y) return x > y ? 1 : -1;
    }
    return 0;
  }
  function skipVal() { try { return String(localStorage.getItem('dl.forceSkip') || ''); } catch (e) { return ''; } }
  function webMinGate(minRaw) {
    let min = String(minRaw || '').trim();
    try {
      const q = new URLSearchParams(location.search).get('vmin');
      if (q) min = q;                       /* مفتاح اختبار: ?vmin=v10.500 */
      if (new URLSearchParams(location.search).get('nou') === '1') {
        localStorage.setItem('dl.forceSkip', 'v999999');
      }
    } catch (e) {}
    if (!min) min = WEB_MIN_DEFAULT;
    if (!/^v?\d/.test(min)) return;
    const skip = skipVal();
    if (skip && cmpVer(min, skip) <= 0) return;
    if (cmpVer(APP_VERSION, min) >= 0) return;
    showWebForce(min);
  }
  function showWebForce(min) {
    const el = $('#forceUpd');
    if (!el) return;
    const t = $('#forceUpdT'); if (t) t.textContent = T('forceUpdTitle');
    const s2 = $('#forceUpdS'); if (s2) s2.textContent = T('forceUpdWebNote', { n: min });
    const b = $('#forceUpdB'); if (b) b.textContent = T('forceUpdWebBtn');
    const err = $('#forceUpdErr');
    const tries = Number(sessionStorage.getItem('dl.fuTry') || '0');
    if (err && tries > 0) { err.hidden = false; err.textContent = T('forceUpdSame'); }
    if (b) {
      b.disabled = false;
      b.onclick = async () => {
        b.disabled = true;
        if (s2) s2.textContent = T('forceUpdWorking');
        if (err) { err.hidden = true; err.textContent = ''; }
        try {
          sessionStorage.setItem('dl.fuTry', String(Number(sessionStorage.getItem('dl.fuTry') || '0') + 1));
          if ('serviceWorker' in navigator) {
            const regs = await navigator.serviceWorker.getRegistrations();
            await Promise.all(regs.map((r) => r.unregister().catch(() => {})));
          }
          if (window.caches) {
            const ks = await caches.keys();
            await Promise.all(ks.map((k) => caches.delete(k).catch(() => {})));
          }
          try { localStorage.removeItem('dl.forceSkip'); } catch (e) {}
          location.replace(location.pathname + '?u=' + Date.now());
        } catch (e) {
          b.disabled = false;
          if (b) b.textContent = T('forceUpdRetry');
          if (s2) s2.textContent = T('forceUpdWebNote', { n: min });
          if (err) { err.hidden = false; err.textContent = T('forceUpdFail') + ' ' + String((e && e.message) || e || '').slice(0, 80); }
          try { cover('force_update_web_fail', { cur: APP_VERSION, min: min, err: String((e && e.name) || 'x') }); } catch (e2) {}
        }
      };
    }
    /* مخرج محلي لجهاز مجدي: ٥ ضغطات على العنوان = تخطي */
    if (t) {
      let taps = 0, tm = 0;
      t.onclick = () => {
        taps += 1;
        clearTimeout(tm);
        tm = setTimeout(() => { taps = 0; }, 2200);
        if (taps >= 5) {
          try { localStorage.setItem('dl.forceSkip', min); } catch (e) {}
          el.hidden = true;
          try { toast(T('forceUpdSkipped')); } catch (e) {}
        }
      };
    }
    el.hidden = false;
    try { cover('force_update_web', { cur: APP_VERSION, min: min, tries: tries }); } catch (e) {}
  }

  async function checkAppVersion() {
    try {
      const res = await fetch('app-version.json?t=' + Date.now(), { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const remote = String(data && data.version || '');
      state.remoteVersion = remote;
      /* v10.419: الحد الأدنى المدعوم — قبل أي حاجة تانية */
      try { webMinGate(String((data && data.min) || '')); } catch (e) { softFail('webMinGate', e, 'updCheckFail'); }
      if (!remote || remote === APP_VERSION) { verChecked = false; return; }
      if (verChecked) return;
      verChecked = true;
      /* المسار الآمن: مفيش مسح كاش قبل التأكد. الـSW الجديد بينزّل النسخة كاملة،
         ولو أي ملف ناقص الـinstall بيفشل والنسخة القديمة تفضل شغالة زي ما هي.
         إعادة التحميل بتحصل لوحدها لما الـSW الجديد ياخد السيطرة (controllerchange). */
      try {
        if (!swReg) swReg = await navigator.serviceWorker.getRegistration();
        if (swReg) await swReg.update();
      } catch (e) {}
      /* لو لسه على النسخة القديمة بعد ١٢ ثانية: نعرض شريط «تحديث» بدل ما نمسح حاجة.
         الضغط عليه بيتأكد الأول إن الملفات الجديدة موجودة، وبعدها بس ينضّف ويعيد التحميل. */
      /* v10.320: شريط «تحديث» ما يظهرش غير لما النسخة الجديدة تكون نازلة فعلاً على
         السيرفر — كان بيظهر بمجرد ما app-version.json يتغيّر، والضغط عليه بيرجّع
         «النسخة الجديدة لسه بتوصل للسيرفر» (باج من لفة الفحص) */
      const armUpdateBar = (delay) => setTimeout(async () => {
        if (reloading) return;
        let v2 = '';
        try {
          const r2 = await fetch('app-version.json?t=' + Date.now(), { cache: 'no-store' });
          const d2 = await r2.json();
          v2 = String(d2 && d2.version || '');
        } catch (e) { return; }
        if (!v2 || v2 === APP_VERSION) return;
        state.remoteVersion = v2;
        let live = false;
        try { live = await remoteVersionLive(v2); } catch (e) { live = false; }
        if (!live) { armUpdateBar(60000); return; }
        showUpdateBar(true);
      }, delay);
      armUpdateBar(12000);
    } catch (e) {}
  }

  /* تحديث يدوي (زرار «تحديث» أو شريط التحديث): بنتأكد إن النسخة الجديدة كاملة على
     السيرفر قبل أي مسح كاش. لو مش كاملة، مفيش أي تغيير — التطبيق يفضل شغال. */
  async function forceUpdateChecked() {
    const remote = String(state.remoteVersion || '');
    if (remote) {
      const live = await remoteVersionLive(remote);
      if (!live) { toast(T('updNotReady')); return; }
    }
    try { const keys = await caches.keys(); await Promise.all(keys.map(k => caches.delete(k))); } catch (e) {}
    try { location.replace(location.pathname + '?u=' + Date.now()); } catch (e) { location.reload(); }
  }

  async function setupSW() {
    if (!('serviceWorker' in navigator)) return;
    /* v10.523s: فشل تحميل sw.js كان بيسيب التطبيق من غير أوفلاين للأبد (حصلة مرتين في اللوج).
       بقى بيعيد المحاولة ٣ مرات بمهل متزايدة، ويسجل المحاولة الأخيرة. */
    let swTry = 0;
    while (swTry < 3) {
      try { swReg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }); break; }
      catch (e) {
        swTry++;
        try { dlog('sw_register_fail', { try: swTry, msg: String((e && e.message) || e).slice(0, 60) }); } catch (er) {}
        if (swTry >= 3) return;
        await new Promise((r) => setTimeout(r, 1500 * swTry));
      }
    }
    if (!swReg) return;
    try { swReg.update(); } catch (e) {}
    swReg.addEventListener('updatefound', () => {
      const nw = swReg.installing;
      if (!nw) return;
      nw.addEventListener('statechange', () => {
        if (nw.state === 'installed' && navigator.serviceWorker.controller) {
          try { nw.postMessage({ type: 'SKIP_WAITING' }); } catch (e) {}
        }
      });
    });
    navigator.serviceWorker.addEventListener('controllerchange', () => { tryApplyUpdate(false); });
    /* v10.489: فحص نسخة عند الإقلاع — لو السيرفر أحدث من اللي شغال، إعادة تحميل واحدة بس لكل نسخة.
       ده بيمنع إن أول فتح بعد النشرة يبان فيه نسخة قديمة. */
    setTimeout(async () => {
      try {
        const r = await fetchT('app-version.json?t=' + Date.now(), { cache: 'no-store' }, 6000);
        if (!r || !r.ok) return;
        const d = await r.json();
        const remote = String((d && d.version) || '');
        if (!remote || cmpVer(remote, APP_VERSION) <= 0) return;
        let done = '';
        try { done = localStorage.getItem('dl.reloadedFor') || ''; } catch (e) {}
        if (done === remote) return;
        try { localStorage.setItem('dl.reloadedFor', remote); } catch (e) {}
        try { cover('boot_reload', { from: APP_VERSION, to: remote }); } catch (e) {}
        location.reload();
      } catch (e) {}
    }, 1200);
    checkForUpdate();
    checkAppVersion();
    checkMinVersion();
    try { mlLoadConfig().then(() => mlFlushSoon()); } catch (e) {}
    setInterval(() => { mlLoadConfig().then(() => mlFlushSoon()).catch(() => {}); }, 6 * 60 * 60 * 1000);
    window.addEventListener('online', mlRefresh);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) mlRefresh(); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { checkForUpdate(); checkAppVersion(); } });
    /* v10.504: فحص نسخة دوري + عند رجوع التاب — ريفريش هادي ومؤجّل لو فيه شغل مفتوح */
    try { startVersionWatch(); } catch (e) {}
    setInterval(checkForUpdate, 5 * 60 * 1000);
    setInterval(checkAppVersion, 10 * 60 * 1000);
  }

  /* ---------- أخطاء JS تروح السيرفر (صف واحد لكل خطأ متكرر) ---------- */
  let jsErrSent = {};
  function reportJsError(message, stack, path) {
    try {
      const msg = String(message || '').slice(0, 300);
      if (!msg) return;
      const cfg = syncCfg && syncCfg();
      if (!cfg || !cfg.code) return;
      const key = msg + '|' + APP_VERSION;
      const now = Date.now();
      if (jsErrSent[key] && now - jsErrSent[key] < 60000) return;   /* مرة كل دقيقة لنفس الخطأ */
      jsErrSent[key] = now;
      fetch(SYNC_BASE + '/log', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-team-code': cfg.code, 'x-device-id': cfg.deviceId },
        body: JSON.stringify({
          kind: 'js_error', message: msg, stack: String(stack || '').slice(0, 600),
          path: path || location.pathname, ver: APP_VERSION, platform: 'web'
        }),
        keepalive: true
      }).catch(() => {});
    } catch (e) {}
  }

  /* ---------------- الإعدادات ---------------- */

  /* ---------------- مزامنة الفريق ---------------- */
  const SYNC_BASE = 'https://devicelog-team.magdy-matbouly.workers.dev';
  const SYNC_LIMIT = 500;
  const PUSH_MAX = 100;
  const PUSH_MAX_BYTES = 460 * 1024;   // 512 KB limit applies to the decompressed body

  function deviceToken() {
    let t = localStorage.getItem('dl.deviceToken');
    if (!t) {
      t = 'tk' + Date.now().toString(36) + Math.random().toString(36).slice(2, 14) + Math.random().toString(36).slice(2, 8);
      localStorage.setItem('dl.deviceToken', t);
    }
    return t;
  }

  function deviceId() {
    let id = localStorage.getItem('dl.deviceId');
    if (!id) {
      id = 'web' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      localStorage.setItem('dl.deviceId', id);
    }
    return id;
  }

  /* v10.204: سلة محذوفات محلية — طريق رجوع دائم بعد ما توست «تراجع» يختفي */
  const TRASH_KEY = 'dl.trash';
  function trashList() { try { return JSON.parse(localStorage.getItem(TRASH_KEY) || '[]') || []; } catch (e) { return []; } }
  function trashPush(rec) {
    try {
      if (!rec) return;
      const l = trashList().filter((x) => x && x.rec && x.rec.id !== rec.id);
      l.push({ rec: rec, at: Date.now() });
      localStorage.setItem(TRASH_KEY, JSON.stringify(l.slice(-20)));
    } catch (e) {}
  }
  async function trashRestore(id) {
    try {
      const l = trashList();
      const item = l.find((x) => x && x.rec && x.rec.id === id);
      if (!item) return false;
      const back = Object.assign({}, item.rec, { deleted: false, dirty: true, updatedAt: Date.now() });
      await DB.add(back);
      setTombs(tombs().filter((t) => t.id !== id));
      localStorage.setItem(TRASH_KEY, JSON.stringify(l.filter((x) => x && x.rec && x.rec.id !== id)));
      state.devices = await DB.all();
      renderList(); renderSend(); refreshFields();
      return true;
    } catch (e) { return false; }
  }
  function tombs() {
    try { return JSON.parse(localStorage.getItem('dl.tombs') || '[]') || []; } catch (e) { return []; }
  }
  function setTombs(list) { localStorage.setItem('dl.tombs', JSON.stringify((list || []).slice(-2000))); }
  async function markTomb(id) {
    const list = tombs().filter(t => t.id !== id);
    list.push({ id: id, updatedAt: Date.now(), dirty: true });
    setTombs(list);
    await DB.remove(id);
  }

  async function persistTeamCode(code) {
    try { localStorage.setItem('dl.teamCode', code || ''); } catch (e) {}
    try { await DB.putProfile({ key: 'cfg:teamCode', value: code || '' }); } catch (e) {}
  }

  async function restoreTeamCode() {
    let code = '';
    try { code = localStorage.getItem('dl.teamCode') || ''; } catch (e) {}
    if (code) return code;
    try {
      const rows = await DB.profiles();
      const hit = (rows || []).find(r => r.key === 'cfg:teamCode');
      if (hit && hit.value) { localStorage.setItem('dl.teamCode', hit.value); return hit.value; }
    } catch (e) {}
    return '';
  }

  function maskCode(code) {
    const c = String(code || '');
    if (c.length <= 6) return '\u2022\u2022\u2022\u2022';
    return c.slice(0, Math.min(6, c.length - 4)) + '\u2022\u2022\u2022\u2022';
  }

  /* v7: هوية الجهاز بتحل محل كود الفريق — توكن الجهاز + معرّفه */
  /* v10.235+: هوية الجهاز بتتقرا من جسر الغلاف (DeviceLogShell.deviceInfo) والـUA احتياطي بس */
  let devInfoCache = null;
  function deviceLabelFromServer() {
    try {
      const m = myMember() || {};
      const y = (typeof youInfo === 'function' ? youInfo() : null) || {};
      return String(m.deviceLabel || y.deviceLabel || m.label || y.label || '').trim();
    } catch (e) { return ''; }
  }

  function authHeaders(extra) {
    /* v10.393: معرّف الجهاز بيفضل على الجهاز لحد ما الشخص يدخل بكود الموظف —
       قبل كده مفيش أي معرّف بيتبعت للسيرفر، فمفيش صفوف أجهزة مجهولة بتتخلق */
    const linked = (() => { try { return deviceLinked(); } catch (e) { return false; } })();
    const h = linked ? { 'x-device-id': deviceId() } : {};
    const t = deviceToken();
    if (t) h['x-member-token'] = t;
    try {
      const di = deviceInfo();
      if (di.brand) h['x-device-brand'] = di.brand;
      if (di.model) h['x-device-model'] = di.model;
      if (di.platform) h['x-device-platform'] = di.platform;
    } catch (e) {}
    if (extra) { for (const k in extra) h[k] = extra[k]; }
    return h;
  }

  function syncCfg() {
    return {
      code: (localStorage.getItem('dl.teamCode') || '').trim(),
      name: (localStorage.getItem('dl.savedBy') || '').trim(),
      since: Number(localStorage.getItem('dl.since') || 0),
      last: localStorage.getItem('dl.lastSync') || '',
      deviceId: deviceId()
    };
  }

  function toPushRec(d) {
    const sr = String(d.sr || '').split('|');
    return {
      id: d.id,
      model: d.name || '',
      code: d.code || '',
      storage: sr[0] || '',
      ram: sr[1] || '',
      color: d.colour || '',
      imei1: d.imei1 || '',
      imei2: d.imei2 || '',
      serial: d.serial || '',
      barcode: d.barcode || '',
      date: d.createdAt || '',
      createdAt: Date.parse(d.createdAt) || d.updatedAt || Date.now(),
      updatedAt: d.updatedAt || Date.parse(d.createdAt) || Date.now(),
      deleted: false
    };
  }

  function fromServerRec(r) {
    const sr = [r.storage || '', r.ram || ''].filter(Boolean).join('|');
    return {
      id: r.id,
      name: r.model || '',
      code: r.code || '',
      sr: sr,
      colour: r.color || '',
      imei1: r.imei1 || '',
      imei2: r.imei2 || '',
      serial: r.serial || '',
      barcode: r.barcode || '',
      createdAt: r.createdAt ? new Date(Number(r.createdAt)).toISOString() : new Date(Number(r.updatedAt) || Date.now()).toISOString(),
      updatedAt: Number(r.updatedAt) || 0,
      savedBy: r.savedBy || '',
      deviceId: r.deviceId || '',
      modelStatus: r.modelStatus || '',
      deleted: false,
      dirty: false
    };
  }

  async function httpErr(res, where) {
    let code = '';
    try { const d = await res.json(); code = (d && (d.error || d.code)) || ''; } catch (e) {}
    const err = new Error(String(res.status) + (code ? ':' + code : ''));
    err.status = res.status; err.code = code; err.where = where || 'http';
    return err;
  }

  function syncStateGet() { return localStorage.getItem('dl.lastSyncState') || ''; }
  function syncErrNote(v) { try { if (v == null) return localStorage.getItem('dl.lastSyncErr') || ''; if (v) localStorage.setItem('dl.lastSyncErr', String(v)); else localStorage.removeItem('dl.lastSyncErr'); } catch (e) {} return ''; }
  function syncStateSet(v) { localStorage.setItem('dl.lastSyncState', v || ''); }

  function syncErr(e) {
    const m = (e && e.message) || 'error';
    const code = (e && e.code) || (m.split(':')[1] || '');
    if (navigator.onLine === false) return T('syncOffline');
    if (/^5\d\d/.test(m) || code === 'server_error') return T('syncServerDown');
    if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return T('syncOffline');
    if (m === '401' || code === 'bad_team_code') return T('codeChangedTeam');
    if (m === '429' || code === 'rate_limited') return T('syncBusy');
    if (code === 'not_approved') return T('syncNotApproved');
    if (code === 'device_blocked') return T('syncBlocked');
    if (m === '426' || /version_unsupported|update_required|min_version|app_too_old|unsupported_version/i.test(code + ' ' + m)) {
      try { showUpdateBar(true); } catch (e2) {}
      return T('updateNeeded');
    }
    if (code === 'missing_permission') return T('syncNoPerm');
    /* v10.246: ممنوع نص تقني للمستخدم — التفاصيل تروح اللوج بس */
    try { dlog('sync_fail_raw', { msg: String(m).slice(0, 80), code: String(code).slice(0, 30) }); } catch (e2) {}
    return T('syncFailFriendly');
  }

  function syncErrState(e) {
    const m = (e && e.message) || '';
    const code = (e && e.code) || (m.split(':')[1] || '');
    if (code === 'not_approved') return 'not_approved';
    if (code === 'device_blocked') return 'blocked';
    if (m === '426' || /version_unsupported|update_required|min_version|app_too_old|unsupported_version/i.test(code + ' ' + m)) return 'update';
    if (m === '401' || code === 'bad_team_code') return 'bad_code';
    if (m === '401' || code === 'bad_team_code') return 'bad_code';
    return 'fail';
  }

  let deltaOk = true;

  let pullMode = 'cursor';   // 'cursor' | 'since' (older worker)

  function pullCursor() { try { return localStorage.getItem('dl.pullCursor') || ''; } catch (e) { return ''; } }
  function setPullCursor(v) { try { if (v) localStorage.setItem('dl.pullCursor', String(v)); else localStorage.removeItem('dl.pullCursor'); } catch (e) {} }
  function pullSince() { try { return Number(localStorage.getItem('dl.since') || 0) || 0; } catch (e) { return 0; } }

  async function pullPage(code, st) {
    /* مفيش كود فريق مخزّن = الجهاز مش منضم لسه: مفيش /pull خالص */
    const stored = '';
    /* v10.382: العضو اللي دخل بعد logout/إعادة تثبيت مالوش teamCode قديم — كانت السجلات
       بتفضل فاضية تمامًا. أي هوية (كود فريق/توكن جهاز/عضو) كفاية للسحب */
    const hasIdentity = !!String(code || '').trim() || !!localStorage.getItem('dl.teamCode') ||
      !!localStorage.getItem('dl.deviceToken') || !!localStorage.getItem('dl.member') || !!localStorage.getItem('dl.you');
    if (!hasIdentity) return { recs: [], more: false };
    const base = SYNC_BASE + '/pull?deviceId=' + encodeURIComponent(deviceId()) + '&limit=' + SYNC_LIMIT;
    if (st.mode === 'cursor') {
      const res = await fetch(base + '&cursor=' + encodeURIComponent(st.cursor || ''), { headers: authHeaders() });
      if (res.status === 400) {
        const e = await res.json().catch(() => null);
        if (e && e.error === 'bad_cursor' && !st.cursorReset) {
          st.cursorReset = true;
          st.cursor = '';
          setPullCursor('');
          return pullPage(code, st);
        }
        throw await httpErr(res);
      }
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        st.mode = 'since';
        return pullPage(code, st);
      }
      if (!res.ok) throw await httpErr(res);
      const d = await res.json();
      if (!d || !('cursor' in d)) {          // older worker answered in timestamp mode
        st.mode = 'since';
        st.since = Number((d && (d.nextSince || d.since)) || 0) || 0;
        return d;
      }
      st.cursor = String(d.cursor || '');
      setPullCursor(st.cursor);
      return d;
    }
    const res = await fetch(base + '&since=' + (Number(st.since) || 0), { headers: authHeaders() });
    if (!res.ok) throw await httpErr(res);
    const d = await res.json();
    st.since = Number((d && (d.nextSince || d.since)) || st.since || 0) || 0;
    try { localStorage.setItem('dl.since', String(st.since)); } catch (e) {}
    return d;
  }

  async function pullAll(code, opts) {
    const full = !!(opts && opts.full);
    if (full) { setPullCursor(''); try { localStorage.setItem('dl.since', '0'); } catch (e) {} }
    const st = { mode: pullMode, cursor: full ? '' : pullCursor(), since: full ? 0 : pullSince(), cursorReset: false };
    let recs = [], devices = [], youOut = null, guard = 0;
    for (;;) {
      const d = await pullPage(code, st);
      recs = recs.concat((d && d.records) || []);
      if (d && Array.isArray(d.devices) && d.devices.length) devices = d.devices;
      if (d && 'you' in d) { setYou(d.you); youOut = d.you; }
      if (!d || !d.more || ++guard > 60) break;
      if (st.mode === 'since' && !Number(d.nextSince || 0)) break;
    }
    pullMode = st.mode;
    return { records: recs, devices: devices, you: youOut, mode: st.mode, cursor: st.cursor, since: st.since };
  }

  function trashPut(rec) {
    try {
      const list = JSON.parse(localStorage.getItem('dl.trash') || '[]') || [];
      list.push({ at: Date.now(), rec: rec });
      localStorage.setItem('dl.trash', JSON.stringify(list.slice(-50)));
    } catch (e) {}
  }

  function snapshot() {
    try {
      const slim = (state.devices || []).filter(d => !d.deleted).slice(0, 2000);
      localStorage.setItem('dl.snapshot', JSON.stringify({ at: Date.now(), count: slim.length, devices: slim }));
    } catch (e) {}
  }

  function recKey(r) {
    const imei = String((r && (r.imei1 || r.imei)) || '').replace(/\s+/g, '');
    if (!imei) return '';
    const at = r && (r.createdAt || r.date);
    const dt = at ? new Date(at) : null;
    const day = dt && !isNaN(dt.getTime()) ? dayKey(dt) : '';
    return day ? imei + '|' + day : '';
  }
  /* نفس الجهاز مسجّل خلاص في القايمة (نفس IMEI ١ ونفس اليوم) — منضيفهوش تاني */
  function sameRecordExists(r) {
    const k = recKey(r);
    if (!k) return false;
    return (state.devices || []).some(d => !d.deleted && recKey(d) === k);
  }

  async function applyPulled(recs, allowDelete) {
    let changed = 0;
    let list = tombs();
    const tombMap = new Map(list.map(t => [t.id, Number(t.updatedAt) || 0]));
    for (const r of recs || []) {
      if (!r || !r.id) continue;
      const up = Number(r.updatedAt) || 0;
      const cur = state.devices.find(x => x.id === r.id);
      if (!cur && !r.deleted && sameRecordExists(r)) continue;
      const tombAt = tombMap.get(r.id) || 0;
      if (r.deleted) {
        if (cur && up >= (Number(cur.updatedAt) || 0)) {
          if (allowDelete && !cur.dirty) {
            trashPut(cur);
            await DB.remove(r.id);
            state.devices = state.devices.filter(x => x.id !== r.id);
            changed++;
          }
        }
        if (up > tombAt) {
          list = list.filter(t => t.id !== r.id);
          list.push({ id: r.id, updatedAt: up, dirty: false });
          tombMap.set(r.id, up);
        }
        continue;
      }
      if (tombAt && tombAt >= up) continue;
      if (!cur) {
        const rec = fromServerRec(r);
        try { await DB.add(rec); } catch (e) { try { softFail('pullAdd', e, 'syncFail'); } catch (e2) {} }
        state.devices.push(rec);
        changed++;
      } else if (up > (Number(cur.updatedAt) || 0)) {
        /* v10.396: نسخة السيرفر الأحدث هي اللي بتفوز — والعلامة dirty بتتشال
           عشان النسخة القديمة ماتترفعش تاني فوق التصحيح */
        const rec = Object.assign({}, cur, fromServerRec(r), { dirty: false });
        try { await DB.update(rec); } catch (e) { try { softFail('pullMerge', e, 'syncFail'); } catch (e2) {} }
        try { cover('sync_merge', { id: rec.id, server: up, local: Number(cur.updatedAt) || 0, win: 'server' }); } catch (e2) {}
        const i = state.devices.findIndex(x => x.id === rec.id);
        if (i >= 0) state.devices[i] = rec;
        changed++;
      }
    }
    setTombs(list);
    state.devices.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
    return changed;
  }

  let gzipOk = true;

  async function gzipBody(text) {
    if (!gzipOk) return null;
    if (typeof CompressionStream !== 'function') { gzipOk = false; return null; }
    try {
      const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
      return await new Response(stream).arrayBuffer();
    } catch (e) { gzipOk = false; return null; }
  }

  async function postPush(code, cfg, batch) {
    const payload = JSON.stringify({ deviceId: cfg.deviceId, owner: cfg.name || '', records: batch });
    const packed = await gzipBody(payload);
    let res = null;
    if (packed) {
      try {
        res = await fetch(SYNC_BASE + '/push', {
          method: 'POST',
          headers: authHeaders({ 'content-type': 'application/json', 'content-encoding': 'gzip' }),
          body: packed
        });
      } catch (e) {
        gzipOk = false;          // CORS or a proxy refused it: stop trying gzip this session
        res = null;
      }
    }
    if (!res || res.status === 400 || res.status === 415 || res.status === 501) {
      res = await fetch(SYNC_BASE + '/push', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: payload
      });
    }
    if (res.status === 413 && batch.length > 1) {           // too large / too many: split and retry
      const half = Math.ceil(batch.length / 2);
      const a = await postPush(code, cfg, batch.slice(0, half));
      const b = await postPush(code, cfg, batch.slice(half));
      const ok = new Set([...(a.okIds || []), ...(b.okIds || [])]);
      const bad = new Set([...(a.badIds || []), ...(b.badIds || [])]);
      return { accepted: a.accepted + b.accepted, okIds: ok, badIds: bad, ids: a.ids.concat(b.ids) };
    }
    if (!res.ok) throw await httpErr(res, 'push');
    const out = await res.json();
    /* v10.315: الكونتراكت v41 — السيرفر بيرجّع نتيجة لكل معرّف. بنمسح محليًا
       المقبول/المكرر بس. rejected/forbidden/skipped تفضل في الطابور. */
    const okIds = new Set();
    const badIds = new Set();
    let dupImei = false;
    const results = Array.isArray(out && out.results) ? out.results : null;
    if (results) {
      results.forEach((r) => {
        const rid = r && (r.id || r.recordId);
        if (!rid) return;
        const st = String((r && r.status) || '').toLowerCase();
        const why = String((r && (r.error || r.reason || r.code)) || '').toLowerCase();
        if (why.indexOf('duplicate_imei') >= 0) dupImei = true;
        if (st === 'accepted' || st === 'duplicate') okIds.add(rid);
        else badIds.add(rid);
      });
      /* v10.493: رفض السيرفر بسبب IMEI مكرر — رسالة واضحة للمستخدم مش صمت */
      if (dupImei) { try { toast(T('imeiDupWarn'), true); } catch (e) {} try { cover('push_dup_imei', {}); } catch (e) {} }
    } else {
      /* سيرفر قديم من غير results: نصدّق العدّاد بس لو غطّى الدفعة كلها */
      const acc = Number(out && out.accepted) || 0;
      if (acc >= batch.length) batch.forEach((r) => okIds.add(r.id));
      else batch.forEach((r) => badIds.add(r.id));
    }
    return { accepted: Number(out.accepted) || 0, okIds: okIds, badIds: badIds, ids: batch.map(r => r.id), dups: pushDups(out, batch) };
  }

  /* السيرفر ممكن يقول «مكرر» بأكتر من شكل — بنلمّهم كلهم في مكان واحد */
  function pushDups(out, batch) {
    const ids = new Set();
    const add = (v) => {
      if (!v) return;
      if (typeof v === 'string') { ids.add(v); return; }
      const id = v.id || v.recordId || v.deviceId;
      const st = String(v.status || v.error || v.reason || '').toLowerCase();
      if (id && (!st || st.indexOf('dup') >= 0 || st === 'exists' || st === 'already_exists')) ids.add(id);
    };
    ['duplicates', 'dups', 'dup', 'rejected', 'results', 'items'].forEach((k) => {
      const arr = out && out[k];
      if (Array.isArray(arr)) arr.forEach(add);
    });
    const known = new Set(batch.map(r => r.id));
    return new Set([...ids].filter(id => known.has(id)));
  }

  async function pushDirty(code, cfg, opts) {
    const suppressDupNote = !!(opts && opts.silentDup);
    const recs = state.devices.filter(d => d.dirty).map(toPushRec)
      .concat(tombs().filter(t => t.dirty).map(t => ({ id: t.id, updatedAt: Number(t.updatedAt) || Date.now(), deleted: true })));
    let accepted = 0, i = 0, dupTotal = 0;
    while (i < recs.length) {
      const batch = [];
      let bytes = 0;
      while (i < recs.length && batch.length < PUSH_MAX) {
        const size = JSON.stringify(recs[i]).length + 1;
        if (batch.length && bytes + size > PUSH_MAX_BYTES) break;
        batch.push(recs[i]);
        bytes += size;
        i++;
      }
      const out = await postPush(code, cfg, batch);
      accepted += out.accepted;
      const ids = new Set(out.okIds || []);
      const badIds = out.badIds || new Set();
      const dups = out.dups || new Set();
      for (const d of state.devices) {
        if (ids.has(d.id) && d.dirty) { d.dirty = false; await DB.update(d); }
      }
      /* v10.315: الـtombstone يتشال بس لما معرّفه يرجع accepted/duplicate */
      setTombs(tombs().filter(t => !ids.has(t.id)));
      if (badIds.size) {
        state.pushPending = true;
        try { dlog('push_not_accepted', { n: badIds.size }); } catch (e) {}
      }
      dupTotal += dups.size;
    }
    if (dupTotal && !suppressDupNote) { try { toast(T('dupAlready')); } catch (e) {} }
    return accepted;
  }

  async function restampMine(name) {
    const me = deviceId();
    let n = 0;
    for (const d of state.devices) {
      if (d.deviceId !== me) continue;
      d.savedBy = name;
      d.updatedAt = Date.now() + (n++);
      d.dirty = true;
      await DB.update(d);
    }
  }

  async function shareTeamCode() {
    const el0 = $('#teamCode');
    const code = ((el0 && el0.value) || localStorage.getItem('dl.teamCode') || '').trim();
    if (!code) { toast(T('syncNeedCode'), true); if (el0) el0.focus(); return; }
    const text = T('shareMsg', { c: code });
    if (navigator.share) {
      try { await navigator.share({ title: T('shareTitle'), text: text }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(text); toast(T('shareCopied')); }
    catch (e) { window.prompt(T('shareTitle'), text); }
  }

  /* ---------- الانضمام: طلب موافقة + قايمة أسماء جاهزة ---------- */
  /* ---------- v10.54: وضع «شوف كـ» — معاينة للقراءة بس (وهمية أو فرع حقيقي) ---------- */
  const PREVIEW_KEY = 'dl.preview';

  function previewCfg() { try { return JSON.parse(localStorage.getItem(PREVIEW_KEY) || 'null'); } catch (e) { return null; } }
  function previewOn() { const p = previewCfg(); return !!(p && p.mode); }

  function demoMembers() {
    const names = ['عضو تجريبي ١', 'عضو تجريبي ٢', 'عضو تجريبي ٣', 'عضو تجريبي ٤', 'عضو تجريبي ٥'];
    return names.map((n, i) => ({
      memberId: 'demo-' + (i + 1), name: n, owner: n, branchId: 'demo-branch', branchName: 'فرع تجريبي',
      deviceId: i < 4 ? 'demo-dev-' + (i + 1) : '', isHead: i === 0, pinSet: i !== 3, suspended: false,
      permissions: i === 0 ? { view: true, edit: true, export: true, addMembers: true, viewTeamRecords: true } : { view: true, edit: true, export: true },
      records: 4 + i * 3, lastSeen: Date.now() - (i + 1) * 3600000
    }));
  }

  function demoCall(path) {
    const p = String(path || '');
    if (p.indexOf('/admin/members') === 0) return { members: demoMembers() };
    if (p.indexOf('/admin/branches') === 0) return { branches: [{ branchId: 'demo-branch', name: 'فرع تجريبي', members: 5, devices: 4 }] };
    /* v10.515: الاتنين endpoints بشكلهم الحقيقي — join مصفوفة بلا نص، وmember أوبجكت فيه text وحالة */
    if (p.indexOf('/admin/join-requests') === 0) return [
      { requestId: 'demo-j1', requestedName: 'متقدم تجريبي ١', branchId: 'demo-branch', employeeCode: 'EMP-9001', deviceInfo: {}, createdAt: Date.now() - 1800000, inviteId: 'demo-inv-1', inviteToken: 'demo-tok-1', invitedMemberId: '' },
      { requestId: 'demo-j2', requestedName: 'متقدم تجريبي ٢', branchId: 'demo-branch', employeeCode: '#EMP-9002', deviceInfo: {}, createdAt: Date.now() - 7200000, inviteId: 'demo-inv-2', inviteToken: 'demo-tok-2', invitedMemberId: '' }
    ];
    if (p.indexOf('/admin/requests') === 0) return { ok: true, count: 1, counts: { new: 1, seen: 0, done: 0 }, requests: [
      { id: 'demo-r1', type: 'edit', text: 'مطلوب تعديل اسم الجهاز المسجل في المخزن', ref: 'demo-dev-1', status: 'new', reply: '', replyAt: 0, repliedAt: 0, createdAt: Date.now() - 3600000, updatedAt: Date.now() - 3600000, memberId: 'demo-2', memberName: 'عضو تجريبي ٢', branchId: 'demo-branch', branchName: 'فرع تجريبي', branchNameAr: 'فرع تجريبي' }
    ] };
    if (p.indexOf('/admin/needs-action') === 0) return { count: 2, items: [
      { kind: 'join_request', severity: 'high', title: 'طلبات انضمام مستنية', detail: 'طلبان مستنيان · من ٣٠ دقيقة', action: { type: 'join_request', label: 'افتح الطلبات' } },
      { kind: 'no_pin', severity: 'low', title: 'أعضاء من غير رقم سري', detail: 'عضو واحد لسه ما عملش رقم سري', action: { type: 'members', label: 'افتح الأعضاء' } }
    ] };
    if (p.indexOf('/admin/activity') === 0) return { events: [
      { action: 'member_added', actorName: 'اختبار آلي', targetName: 'عضو تجريبي ٢', ts: Date.now() - 900000 },
      { action: 'branch_created', actorName: 'اختبار آلي', targetName: 'فرع تجريبي', ts: Date.now() - 86400000 }
    ] };
    if (p.indexOf('/reports') === 0) return { reports: [{ shots: 14, readOk: 12, readPartial: 1, readFail: 1, saves: 11, avgMs: 1400 }] };
    if (p.indexOf('/admin/branch/invite') === 0) return { url: 'https://example.invalid/join?t=DEMO', uses: 3, maxUses: 30, expiresAt: Date.now() + 604800000 };
    if (p.indexOf('/admin/error-reports') === 0) return { items: [] };
    return {};
  }

  function pvBlock() {
    if (!previewOn()) return false;
    toast(T('pvReadOnly'), true);
    return true;
  }

  function previewMember() {
    const p = previewCfg() || {};
    if (p.role === 'member') {
      return { memberId: 'demo-member', name: 'عضو تجريبي ١', role: 'عضو', branchId: 'demo-branch', branchName: p.branchName || 'فرع تجريبي',
        permissions: { view: true, edit: true, export: true }, preview: true };
    }
    return { memberId: 'demo-head', name: 'رئيس قسم تجريبي', role: 'رئيس قسم', isHead: true, branchId: p.branchId || 'demo-branch',
      branchName: p.branchName || 'فرع تجريبي', permissions: { view: true, edit: true, export: true, addMembers: true, viewTeamRecords: true, admin: true }, preview: true };
  }

  let _pvTick = 0;
  function previewBarKeep() {
    try {
      clearInterval(_pvTick);
      _pvTick = setInterval(() => {
        try {
          const p = previewCfg();
          const bar = document.getElementById('previewBar');
          if (p && p.mode && !bar) paintPreviewBar();
        } catch (e) {}
      }, 2500);
    } catch (e) {}
  }
  function paintPreviewBar() {
    const p = previewCfg();
    let bar = document.getElementById('previewBar');
    if (!p || !p.mode) { if (bar) bar.remove(); document.body.classList.remove('pv-on'); return; }
    document.body.classList.add('pv-on');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'previewBar';
      document.body.appendChild(bar);
    }
    try { previewBarKeep(); } catch (e) {}
    const who = p.role === 'member' ? T('pvRoleMember') : T('pvRoleHead');
    /* v10.94: سطر واحد للنص + زرار ثابت على جنب */
    const txt = T('pvViewingShort', { r: who });
    bar.innerHTML = '<span class="pvtxt" title="' + esc(txt) + '">' + esc(txt) + '</span>' +
      '<button type="button" id="pvExit">' + esc(T('pvExit')) + '</button>';
    const ex = document.getElementById('pvExit');
    if (ex) ex.addEventListener('click', () => {
      try { localStorage.removeItem(PREVIEW_KEY); } catch (e) {}
      paintPreviewBar();
      try { renderTeamScreen(); } catch (e) {}
      try { if (state.teamTab === 'admin') renderAdmin(); } catch (e) {}
      try { renderList(); renderSend(); } catch (e) {}
      toast(T('pvExited'));
    });
  }

  function startPreview(mode, role, branchId, branchName) {
    if (!isOwnerNow() && !previewOn()) { toast(T('pvOwnerOnly'), true); return; }
    try { localStorage.setItem(PREVIEW_KEY, JSON.stringify({ mode: mode, role: role || 'head', branchId: branchId || '', branchName: branchName || '', at: Date.now() })); } catch (e) {}
    state.teamTab = role === 'member' ? 'team' : 'admin';
    paintPreviewBar();
    setTab('team');
    renderTeamScreen();
    toast(T('pvStarted'));
  }

  /* v10.74: هوية الجهاز بقت الأساس — كود الفريق اتشال من المسارات */
  /* v10.393: «الجهاز متوصل» يعني الشخص دخل بكود الموظف فعلًا — مش مجرد توكن محلي مولّد */
  function deviceLinked() {
    try { if (myMember() && myMember().memberId) return true; } catch (e) {}
    try { if (localStorage.getItem('dl.deviceLinked') === '1') return true; } catch (e) {}
    try { if (adminCode()) return true; } catch (e) {}
    return false;
  }
  function setDeviceLinked(on) {
    try { if (on) localStorage.setItem('dl.deviceLinked', '1'); else localStorage.removeItem('dl.deviceLinked'); } catch (e) {}
  }

  function myMember() {
    if (previewOn()) return previewMember();
    try { return JSON.parse(localStorage.getItem('dl.member') || 'null'); } catch (e) { return null; }
  }
  function setMember(m) {
    try { setTimeout(() => { try { paintBell(); notifUnread().catch(() => {}); } catch (e) {} }, 60); } catch (e) {} localStorage.setItem('dl.member', JSON.stringify(m || null));
    try { syncSessionClass(); } catch (e) {}
  }
  /* v10.267: السايدبار ومساحة الـ٢٥٠ بكسل على الديسكتوب يظهروا بس بعد الدخول بحساب موظف */
  /* v10.383: دوسة على «فشلت المزامنة» تعيد المحاولة */
  try {
    document.addEventListener('click', (ev) => {
      const t2 = ev.target && ev.target.closest && ev.target.closest('[data-sync-retry]');
      if (!t2) return;
      ev.preventDefault();
      try { syncNow(); } catch (e) { try { softFail('syncRetry', e, 'syncFail'); } catch (e2) {} }
    });
  } catch (e) {}
  function syncSessionClass() {
    try {
      const m = myMember();
      const on = !!(m && (m.memberId || m.name));
      document.body.classList.toggle('has-session', on);
    } catch (e) { softFail('syncSessionClass', e, 'uiPartial'); }
  }
  let joinPoll = null;
  let joinState = localStorage.getItem('dl.joinState') || 'none';

  function setJoinPending(on) {
    localStorage.setItem('dl.joinState', on ? 'pending' : '');
    if (on) localStorage.setItem('dl.joinAt', String(Date.now()));
    paintConnChip();
  }



  function stopJoinPoll() { if (joinPoll) { clearInterval(joinPoll); joinPoll = null; } }

  function joinStatus(msg, bad) {
    const el = $('#joinStat');
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
    el.className = 'admstat' + (bad ? ' bad' : ' ok');
  }

  /* v10.276: حساب قديم مخزّن من غير ownerMember — بنحدّثه من /team/status مرة واحدة من غير خروج ودخول.
     مفيش fallback على permissions.admin (ده هيدي صلاحية مالك لأي أدمن). */
  async function refreshOwnerFlag() {
    const m = myMember();
    if (!m || !m.memberId) return;
    if (m.ownerMember === true || m.isOwner === true) return;
    if (m.ownerChecked === true) return;      /* اتأكدنا قبل كده — مفيش لازمة نكرر كل تشغيل */
    try {
      const st = await teamStatus();
      const own = st && (st.ownerMember === true || st.isOwner === true);
      const nb = st && (st.branchId || m.branchId || '');
      setMember(Object.assign({}, m, { ownerMember: own, branchId: nb, ownerChecked: true, at: Date.now() }));
      try { if (own) renderTeamScreen(); } catch (e) {}
    } catch (e) {
      /* السيرفر مش متاح — نحاول تاني بعد شوية، ومش بنقفل الخاصية */
      setTimeout(() => { try { refreshOwnerFlag(); } catch (er) {} }, 20000);
    }
  }

  async function teamStatus() {
    const cfg = syncCfg();
    const res = await fetch(SYNC_BASE + '/team/status?deviceId=' + encodeURIComponent(cfg.deviceId), { headers: authHeaders() });
    if (!res.ok) { const e = new Error(String(res.status)); e.status = res.status; throw e; }
    return res.json();
  }

  async function teamMembers() {
    const cfg = syncCfg();
    const res = await fetch(SYNC_BASE + '/team/members', { headers: authHeaders() });
    if (!res.ok) { const e = new Error(String(res.status)); e.status = res.status; throw e; }
    const data = await res.json();
    return Array.isArray(data) ? data : (data.members || []);
  }

  function deviceInfo() {
    if (devInfoCache) return devInfoCache;
    let brand = '', model = '', platform = '';
    try {
      const sh = window.DeviceLogShell || window.DeviceLogNative;
      if (sh && typeof sh.deviceInfo === 'function') {
        let d = sh.deviceInfo();
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
        if (d && typeof d === 'object') {
          brand = String(d.brand || d.manufacturer || '').slice(0, 40);
          model = String(d.model || d.deviceModel || '').slice(0, 60);
          platform = String(d.platform || '').slice(0, 20);
        }
      }
    } catch (e) {}
    const ua = navigator.userAgent || '';
    if (!platform) {
      platform = /iPhone|iPad|iPod/i.test(ua) ? 'ios' : (/Android/i.test(ua) ? 'android' : 'web');
    }
    if (!model) {
      const mm = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build|[;)])/i);
      if (mm) model = String(mm[1]).trim();
      else if (platform === 'ios') model = 'iPhone';
    }
    devInfoCache = {
      brand: brand,
      model: model || 'web',
      platform: platform,
      os: ua.slice(0, 80),
      app: APP_VERSION
    };
    return devInfoCache;
  }

  async function openJoinSheet(force) {
    if (BRANCHES_ON) return;          /* v7: الانضمام بلينك الفرع بس */
    if (myMember() && !force) return;
    if (!deviceLinked()) return;
    const sheet = $('#joinSheet');
    if (!sheet) return;
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    await refreshJoin();
  }

  function closeJoinSheet() {
    const sheet = $('#joinSheet');
    if (sheet) sheet.hidden = true;
    stopJoinPoll();
    lockBody(false);
  }

  function renderJoin() {
    const list = $('#joinList');
    const note = $('#joinNote');
    const t = $('#joinTitle');
    if (!list) return;
    if (t) t.textContent = T('joinTitle');
    if (joinState === 'pending') {
      if (note) note.textContent = T('joinPendingHint');
      list.innerHTML = '<div class="empty">' + esc(T('joinPending')) + '</div>';
      return;
    }
    if (joinState === 'rejected') {
      if (note) note.textContent = state.joinReason ? (T('joinRejectedReason') + ': ' + state.joinReason) : T('joinRejected');
      list.innerHTML = '<button type="button" id="joinAsk">' + esc(T('joinAskAgain')) + '</button>';
      const b = $('#joinAsk');
      if (b) b.addEventListener('click', askToJoin);
      return;
    }
    if (note) note.textContent = T('joinNote');
    list.innerHTML =
      '<input id="joinEmp" type="text" autocomplete="off" inputmode="text" placeholder="' + esc(T('joinEmpPh')) + '">' +
      '<input id="joinName" type="text" autocomplete="off" placeholder="' + esc(T('joinNamePhOpt')) + '">' +
      '<button type="button" id="joinAsk">' + esc(T('joinAsk')) + '</button>' +
      '<div class="joinsep">' + esc(T('joinOrPick')) + '</div>' +
      '<div id="joinNames"><div class="empty">' + esc(T('joinLoading')) + '</div></div>';
    const b = $('#joinAsk');
    if (b) b.addEventListener('click', askToJoin);
    loadNameList();
  }

  async function loadNameList() {
    const box = $('#joinNames');
    if (!box) return;
    try {
      const members = await teamMembers();
      if (!members.length) { box.innerHTML = '<div class="empty">' + esc(T('joinNoNames')) + '</div>'; return; }
      box.innerHTML = members.map(m =>
        '<button type="button" data-mid="' + esc(m.memberId) + '"' + (m.claimed ? ' disabled class="taken"' : '') + '>' +
        esc(m.name) + (m.claimed ? ' · ' + esc(T('joinTaken')) : '') + '</button>').join('');
      box.querySelectorAll('button[data-mid]').forEach(btn => btn.addEventListener('click', () => claimMember(btn.dataset.mid)));
    } catch (e) {
      box.innerHTML = '<div class="empty">' + esc(e.status === 401 ? T('syncBadCode') : T('syncFail')) + '</div>';
    }
  }

  async function refreshJoin() {
    const cfg = syncCfg();
    if (!deviceLinked()) return;
    try {
      const st = await teamStatus();
      joinState = st.status || 'none';
      if (joinState === 'approved') {
        const hadLocal = (state.devices || []).length > 0;
        setMember({ memberId: st.memberId, name: st.name || '', role: st.role || '', ownerMember: st.ownerMember === true || st.isOwner === true, branchId: st.branchId || '', permissions: st.permissions || null, at: Date.now() });
        await adoptLocalRecords(myMember());
        stopJoinPoll();
        closeJoinSheet();
        renderTeamScreen();
        toast((hadLocal || (window.__lastAdopted || 0) > 0) ? T('relinkedKeep') : T('joinDone'));
        syncNow(null, null, true);
        return;
      }
      state.joinReason = st.reason || '';
      renderJoin();
      if (joinState === 'pending') startJoinPoll();
    } catch (e) {
      joinState = 'none';
      renderJoin();
      joinStatus(e.status === 401 ? T('syncBadCode') : T('syncFailFriendly'), true);
    }
  }

  function startJoinPoll() {
    stopJoinPoll();
    joinPoll = setInterval(async () => {
      if (document.hidden) return;
      try {
        const st = await teamStatus();
        if (pinGateRequired(st)) { enforcePinGate(st); return; }
        if (st.status === 'approved') {
          const hadLocal = (state.devices || []).length > 0;
          setMember({ memberId: st.memberId, name: st.name || '', role: st.role || '', ownerMember: st.ownerMember === true || st.isOwner === true, branchId: st.branchId || '', permissions: st.permissions || null, at: Date.now() });
          await adoptLocalRecords(myMember());
          stopJoinPoll();
          closeJoinSheet();
          toast((hadLocal || (window.__lastAdopted || 0) > 0) ? T('relinkedKeep') : T('joinDone'));
          renderTeamScreen();
          syncNow(null, null, true);
        } else if (st.status === 'rejected') {
          joinState = 'rejected';
          state.joinReason = st.reason || '';
          stopJoinPoll();
          renderJoin();
        }
      } catch (e) {}
    }, 15000);
  }

  async function askToJoin() {
    const cfg = syncCfg();
    const inp = $('#joinName');
    const empInp = $('#joinEmp');
    const name = ((inp && inp.value) || '').trim();
    const employeeCode = ((empInp && empInp.value) || '').trim().toUpperCase();
    if (!employeeCode) { joinStatus(T('joinEmpRequired'), true); if (empInp) empInp.focus(); return; }
    if (!/^[A-Z0-9_-]{2,20}$/.test(employeeCode)) { joinStatus(T('joinEmpBad'), true); if (empInp) empInp.focus(); return; }
    joinStatus(T('joinSending'));
    try {
      const res = await fetch(SYNC_BASE + '/team/request', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ teamCode: cfg.code, deviceId: cfg.deviceId, employeeCode: employeeCode, requestedName: name, deviceInfo: deviceInfo(), deviceToken: deviceToken() })
      });
      let data = null;
      try { data = await res.json(); } catch (e) {}
      if (res.status === 409 && data && data.error === 'employee_code_taken') { joinStatus(T('joinEmpTaken'), true); return; }
      if (res.status === 400 && data && data.error === 'bad_employee_code') { joinStatus(T('joinEmpBad'), true); return; }
      if (res.status === 409 && data && data.error === 'already_claimed') {
        joinState = 'approved';
        await refreshJoin();
        return;
      }
      if (!res.ok) { try { dlog('join_fail', { status: res.status, code: String((data && data.error) || '').slice(0, 30) }); } catch (e2) {} joinStatus(T('syncFailFriendly'), true); return; }
      setDeviceLinked(true);
      joinState = 'pending';
      setJoinPending(true);
      joinStatus('');
      renderJoin();
      startJoinPoll();
    } catch (e) {
      joinStatus(T('syncFailFriendly'), true);
    }
  }

  async function adoptLocalRecords(member) {
    if (!member || !member.memberId) return 0;
    const cfg = syncCfg();
    let n = 0;
    let renamed = 0;
    for (const d of state.devices || []) {
      if (d.memberId) continue;
      if (d.savedBy && member.name && d.savedBy !== member.name) renamed++;
      trashPut(d);
      d.memberId = member.memberId;
      d.savedBy = member.name || d.savedBy || '';
      d.deviceId = cfg.deviceId;
      d.updatedAt = Date.now() + (n++);
      d.dirty = true;
      await DB.update(d);
    }
    window.__lastAdopted = n;
    if (n) { setJoinPending(false); snapshot(); renderList(); renderSend(); }
    if (n && renamed) toast(T('adoptRenamed', { n: num(n) }), false);
    return n;
  }

  async function claimMember(memberId) {
    const cfg = syncCfg();
    joinStatus(T('joinSending'));
    try {
      const res = { ok: false, status: 410, json: async () => ({ error: 'gone' }) };   /* v7: /team/claim اتشال */
      let data = null;
      try { data = await res.json(); } catch (e) {}
      if (!res.ok) {
        const code = (data && data.error) || String(res.status);
        if (code === 'already_claimed') {
        joinStatus(T('joinDeviceLinked'), true);
        joinState = 'approved';
        await refreshJoin();
        return;
      }
        if (code === 'device_claimed') return joinStatus(T('joinDeviceTaken'), true);
        if (code === 'unknown_member') { loadNameList(); return joinStatus(T('joinRefreshNeeded'), true); }
        return joinStatus(T('syncFailFriendly'), true);
      }
      setMember({ memberId: data.memberId || memberId, name: data.name || '', ownerMember: data.ownerMember === true || data.isOwner === true, branchId: data.branchId || '', permissions: data.permissions || null, at: Date.now() });
      await adoptLocalRecords(myMember());
      stopJoinPoll();
      closeJoinSheet();
      toast(T('joinDone'));
      renderTeamScreen();
      syncNow(null, null, true);
    } catch (e) {
      joinStatus(T('syncFail') + ' (' + (e.message || 'error') + ')', true);
    }
  }

  async function syncNow(btn, statusEl, silent, attempt) {
    if (previewOn()) { if (!silent) toast(T('pvReadOnly'), true); try { actOp('btnSync', null, 'وضع القراءة بس'); } catch (e) {} return; }
    /* ممنوع أي /pull أو /push قبل ما الجهاز يبقى معتمد */
    if (joinState === 'pending') { if (!silent) toast(T('joinPendingMsg'), true); return; }
    if (joinState === 'rejected') { if (!silent) toast(T('joinRejectedMsg'), true); return; }
    attempt = attempt || 0;
    const codeEl = $('#teamCode');
    const nameEl = $('#teamName');
    const code = ((codeEl && codeEl.value) || localStorage.getItem('dl.teamCode') || '').trim();
    const deviceOk = deviceLinked();
    /* v10.393: ممنوع أي تسجيل جهاز على السيرفر قبل ما الشخص يدخل بكود الموظف.
       كود التيم لوحده مش هوية — المعرّف المحلي بيفضل على الجهاز بس. */
    if (!deviceOk) {
      try { actOp('btnSync', null, 'الجهاز مش متسجل'); } catch (e) {}
      if (!silent) { toast(T('syncNeedJoin'), true); try { if (codeEl) codeEl.blur(); } catch (e) {} }
      try { renderJoin(); } catch (e) {}
      return;
    }
    if (!code && !deviceOk) {
      if (!silent) { toast(T('syncNeedCode'), true); if (codeEl) codeEl.focus(); }
      return;
    }
    const prevCode = localStorage.getItem('dl.teamCode') || '';
    if (prevCode && prevCode !== code) {
      const unsynced = (state.devices || []).filter(d => d.dirty).length;
      if (unsynced && !window.confirm(T('switchWarn', { n: num(unsynced) }))) return;
    }
    if (code) await persistTeamCode(code);
    try { paintBell(); } catch (e) {}
    if (nameEl) {
      const nm = (nameEl.value || '').trim();
      const old = localStorage.getItem('dl.savedBy') || '';
      localStorage.setItem('dl.savedBy', nm);
      if (nm !== old) await restampMine(nm);
    }
    if (navigator.onLine === false) {
      try { actOp('btnSync', null, 'مفيش نت'); } catch (e) {}
      if (statusEl) statusEl.textContent = T('syncOffline');
      if (!silent) toast(T('syncOffline'), true);
      return;
    }
    if (state.syncing) return;
    if (!myMember()) {
      try {
        const st = await teamStatus();
        if (st.status === 'approved') {
          const prevM = myMember() || {};
          setMember({ memberId: st.memberId, name: st.name || '', nameEn: st.nameEn || '', role: st.role || prevM.role || '', branchName: st.branchName || prevM.branchName || '', ownerMember: st.ownerMember === true || st.isOwner === true, branchId: st.branchId || prevM.branchId || '', canEnterAdminCode: st.canEnterAdminCode === true, permissions: st.permissions || prevM.permissions || null, at: Date.now() });
          setJoinPending(false);
          await adoptLocalRecords(myMember());
        } else if (adminCode()) {
          await adminSelfProvision();
          return;
        } else {
          joinState = st.status || 'none';
          setJoinPending(st.status === 'pending');
          if (st.status !== 'pending') {
            syncStateSet('not_approved');
            paintConnChip();
            const box = document.querySelector('.syncbox');
            if (box && !document.querySelector('.syncnote')) { box.insertAdjacentHTML('afterbegin', syncNoteHtml()); wireSyncNote(); }
          }
          if (statusEl) statusEl.textContent = st.status === 'pending' ? T('joinPendingShort') : T('syncNotApproved');
          return;
        }
      } catch (e) {
        if (e && e.data && pinGateRequired(e.data)) { enforcePinGate(e.data); return; }
        if (statusEl) statusEl.textContent = syncErr(e);
        return;
      }
    }
    state.syncing = true;
    const cfg = syncCfg();
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = T('syncWorking');
    try {
      const hadState = !!pullCursor() || Number(cfg.since) > 0;
      /* v10.396: السحب الأول وبعده الدفع — التصحيح اللي اتعمل على السيرفر لازم يوصل قبل
         أي دفع، وإلا النسخة المحلية القديمة بتغطّيه */
      const out = await pullAll(code);
      const pulled = await applyPulled(out.records, hadState);
      const pushed = await pushDirty(code, cfg);
      if (Array.isArray(out.devices)) setMembersCache(out.devices);
      if (out.mode === 'since') localStorage.setItem('dl.since', String(out.since || cfg.since || 0));
      if (out.you && out.you.memberId) {
        const me = myMember();
        if (me && out.you.permissions) setMember(Object.assign({}, me, { permissions: out.you.permissions }));
      }
      if (out.you && !out.you.memberId && !myMember()) setJoinPending(true);
      const stamp = new Date().toISOString();
      localStorage.setItem('dl.lastSync', stamp);
      /* v10.385: المزامنة نجحت — أي خطأ في رسم الواجهة بعد كده ميفشّلش المزامنة */
      try { if (statusEl) statusEl.textContent = T('syncDone', { p: num(pulled), u: num(pushed), t: stamp.slice(11, 16) }); } catch (e) {}
      try { syncStateSet('ok'); } catch (e) {}
      try { paintConnChip(); } catch (e) {}
      try { loadTeamName(); } catch (e) {}
      try { const noteEl = document.querySelector('.syncnote'); if (noteEl) noteEl.remove(); } catch (e) {}
      try { renderList(); } catch (e) { try { dlog('post_sync_render_list', { m: String((e && e.message) || e).slice(0, 80) }); } catch (er) {} }
      try { renderSend(); } catch (e) { try { dlog('post_sync_render_send', { m: String((e && e.message) || e).slice(0, 80) }); } catch (er) {} }
      try { if (!$('#screen-team').hidden) renderTeamScreen(); } catch (e) { try { dlog('post_sync_render_team', { m: String((e && e.message) || e).slice(0, 80) }); } catch (er) {} }
      if (state.teamTab === 'admin' && $('#adminBody')) { try { renderAdmin(); } catch (e) {} }
      try { refreshTeamMembers(true); } catch (e) {}
      try { actOp('btnSync', true, 'سحب ' + num(pulled) + ' · دفع ' + num(pushed)); } catch (e) {}
      try { bcBackfillOnce(); } catch (e) {}
      if (!silent) toast(T('syncDoneShort'));
    } catch (e) {
      if (e && e.data && pinGateRequired(e.data)) { enforcePinGate(e.data); state.syncing = false; return; }
      const code403 = syncErrState(e);
      if ((code403 === 'not_approved' || code403 === 'blocked') && adminCode()) {
        state.syncing = false;
        if (btn) btn.disabled = false;
        await adminSelfProvision();
        return;
      }
      const st = syncErrState(e);
      if (st === 'not_approved' && myMember()) {
        setMember(null); setJoinPending(false);
        try { syncErrNote('not_approved (membership stale)'); } catch (er) {}
        if (!silent) toast(T('syncNotApproved'), true);
      }
      if (st === 'bad_code') {
        localStorage.removeItem('dl.teamCode');
        localStorage.removeItem('dl.teamName');
        try { await DB.putProfile({ key: 'cfg:teamCode', value: '' }); } catch (err) {}
        toast(T('codeChangedTeam'), true);
      }
      if (st === 'fail' && attempt < 1) {
        try { syncErrNote(((e && e.message) || 'error') + ' @ ' + ((e && e.where) || 'sync') + ' (retry)'); } catch (er) {}
        state.syncing = false;                 /* v10.48: من غير كده قفل المزامنة كان بيفضل مقفول بعد أول فشل */
        if (btn) btn.disabled = false;
        setTimeout(() => { try { syncNow(btn, statusEl, true, attempt + 1); } catch (er) {} }, 1500);
        return;
      }
      syncStateSet(st);
      try { syncErrNote(((e && e.message) || 'error') + ' @ ' + ((e && e.where) || 'sync')); } catch (er) {}
      paintConnChip();
      const msg = syncErr(e);
      if (statusEl) statusEl.textContent = msg;
      if (!silent || !statusEl) toast(msg, true);
      const box = document.querySelector('.syncbox');
      if (box && !document.querySelector('.syncnote')) {
        box.insertAdjacentHTML('afterbegin', syncNoteHtml());
        wireSyncNote();
      }
      try { actOp('btnSync', false, syncErr(e)); } catch (er) {}
    }
    if (btn) btn.disabled = false;
    state.syncing = false;
  }

  async function fullResync(silent) {
    try { paintBell(); } catch (e) {}
    const cfg = syncCfg();
    if (!deviceLinked()) {
      if (!silent) {
        toast(T('resyncNoCode'), true);
        try { localStorage.setItem('dl.teamOpen', '1'); } catch (e) {}
        setTab('team');
        const el = $('#teamCode');
        if (el) setTimeout(() => { try { el.focus(); } catch (e) {} }, 250);
      }
      return 0;
    }
    try {
      const out = await pullAll(cfg.code, { full: true });
      const got = await applyPulled(out.records, false);
      if (out.mode === 'since') localStorage.setItem('dl.since', String(out.since || 0));
      if (got) { renderList(); renderSend(); renderFieldChips(); }
      if (!silent) toast(got ? T('resyncDone', { n: num(got) }) : T('resyncNone'));
      return got;
    } catch (e) {
      if (!silent) toast(syncErr(e), true);
      return 0;
    }
  }

  function autoSync() {
    if (previewOn()) return;
    /* v10.393: المزامنة التلقائية بتبدأ بعد الدخول بكود الموظف بس — مش بمجرد كود التيم */
    if (!deviceLinked()) return;
    if (!navigator.onLine || document.hidden) return;
    syncNow(null, null, true);
  }

  function membersCache() {
    try { return JSON.parse(localStorage.getItem('dl.members') || '[]') || []; } catch (e) { return []; }
  }
  function setMembersCache(list) { localStorage.setItem('dl.members', JSON.stringify((list || []).slice(0, 20))); }

  /* v10.491 (تصميم-٣١): صياغة عربية سليمة — «قبل يوم» مش «قبل 1 يوم» */
  function agoAr(n, one, two, few, many) {
    if (n === 1) return one;
    if (n === 2) return two;
    if (n >= 3 && n <= 10) return few.replace('{n}', num(n));
    return many.replace('{n}', num(n));
  }
  function ago(ms) {
    const t = Number(ms) || 0;
    if (!t) return '—';
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    const en = (I18N && I18N.lang === 'en');
    if (m < 1) return T('agoNow');
    if (m < 60) return en ? T('agoMin', { n: num(m) }) : agoAr(m, 'قبل دقيقة', 'قبل دقيقتين', 'قبل {n} دقايق', 'قبل {n} دقيقة');
    const h = Math.round(m / 60);
    if (h < 24) return en ? T('agoHour', { n: num(h) }) : agoAr(h, 'قبل ساعة', 'قبل ساعتين', 'قبل {n} ساعات', 'قبل {n} ساعة');
    const d = Math.round(h / 24);
    return en ? T('agoDay', { n: num(d) }) : agoAr(d, 'قبل يوم', 'قبل يومين', 'قبل {n} أيام', 'قبل {n} يوم');
  }

  /* v10.329: العقد v42 — الصلاحية التامنة «يشوف سجلات التيم» (افتراضيًا مقفولة) */
  /* v10.436: الصلاحيات بقت ٧ والـAPI مش بيرجّع viewTeam — أي قراءة ليها بقت false */
  const ADMIN_PERMS = ['view', 'edit', 'export', 'addMembers', 'changeCode', 'viewTeamRecords'];
  const SERVER_PERMS = ['view', 'edit', 'export', 'addMembers', 'changeCode', 'viewTeamRecords'];
  const ADMIN_PERMS_OWNER = SERVER_PERMS.concat(['admin']);   /* صلاحية «رئيس قسم» تظهر للمالك بس */
  state.admin = state.admin || { members: [], view: 'list', current: null };
  const PERM_LABEL = {
    view: 'permView', edit: 'permEdit', export: 'permExport', addMembers: 'permAdd', changeCode: 'permCode',
    viewTeam: 'permTeam', admin: 'permAdmin',
    viewTeamRecords: 'permTeamRecords', viewAllRecords: 'permView', viewLogs: 'permTeam', manageMembers: 'permAdd'
  };
  function permLabel(k) {
    const key = PERM_LABEL[k];
    const txt = key ? T(key) : '';
    return (txt && txt !== key) ? txt : String(k);
  }
  const ROLE_LABELS = ['roleMember', 'roleLeader', 'roleAdmin'];
  /* الأدوار القديمة اللي اتسجلت على السيرفر باسم «مدير» بتتعرض «رئيس قسم» */
  function roleLabel(v) {
    const s = String(v || '');
    if (s === 'مدير' || s === 'المدير') return T('roleAdmin');
    return s;
  }

  function youInfo() {
    try { return JSON.parse(localStorage.getItem('dl.you') || 'null'); } catch (e) { return null; }
  }
  function setYou(u) { try { localStorage.setItem('dl.you', JSON.stringify(u || null)); } catch (e) {} }
  /* v10.270: مفيش «كود إدارة» — الدخول بكود الموظف والصلاحيات على الحساب */
  function adminCode() { return ''; }
  /* توافق مؤقت: لو جهاز عنده كود قديم مخزّن، بنبعته للسيرفر لحد ما يتحول للصلاحيات */
  function adminCodeLegacy() { try { return localStorage.getItem('dl.adminCode') || ''; } catch (e) { return ''; } }
  function needCodeNow() { return false; }   /* v10.270: مفيش كود إدارة */
  function amOwner() {
    if (previewOn()) return false;
    const m = myMember();
    if (m && m.ownerMember) return true;
    const y = youInfo();
    return !!(y && y.ownerMember);
  }
  function permsList() { return amOwner() ? ADMIN_PERMS_OWNER : SERVER_PERMS; }
  /* المالك بس: عضو المالك، أو كود إدارة اتأكد منه السيرفر فعلاً.
     كود قديم/مرفوض مايفتحش شاشات المالك — عشان مفيش شاشة «كل الفروع» تظهر وتفضل فاضية */
  function adminOk() { try { return localStorage.getItem('dl.adminOk') === '1'; } catch (e) { return false; } }
  function setAdminOk(on) { try { if (on) localStorage.setItem('dl.adminOk', '1'); else localStorage.removeItem('dl.adminOk'); } catch (e) {} }
  function isOwnerNow() { if (previewOn()) return false; return !!(amOwner() || (adminCode() && adminOk())); }
  /* زرار «دخول بكود الإدارة» لمالك الجهاز بس — الفلاج جاي من السيرفر */
  function canEnterAdmin() {
    if (previewOn()) return false;
    if (amOwner() || isOwnerNow()) return true;
    const m = myMember();
    return !!(m && m.canEnterAdminCode === true);
  }

  /* v10.93: الوضع الوهمي بياخد صلاحيات الدور المعروض بالحرف — مش كود المالك الحقيقي */
  function previewPerms() {
    if (!previewOn()) return null;
    const m = previewMember() || {};
    const p = m.permissions || {};
    const adm = !!p.admin;
    return {
      owner: false, admin: adm,
      export: !!(p.export || adm), addMembers: !!(p.addMembers || adm),
      changeCode: !!(p.changeCode || adm), viewTeamRecords: !!(p.viewTeamRecords || adm), edit: !!(p.edit || adm)
    };
  }

  function canAdmin() {
    const pp = previewPerms(); if (pp) return pp.admin;
    if (adminCode()) return true;
    const m = myMember();
    if (m && m.permissions && (m.permissions.admin || m.ownerMember)) return true;
    const y = youInfo();
    return !!(y && !y.disabled && (y.ownerMember || (y.permissions && y.permissions.admin)));
  }
  /* «يضيف أعضاء» = إضافة عضو + دعوات + الموافقة على الطلبات، من غير أي تحكم في عضو موجود */
  function canExport() {
    const pp = previewPerms(); if (pp) return pp.export;
    if (canAdmin()) return true;
    const m = myMember();
    if (m && m.permissions && m.permissions.export) return true;
    const y = youInfo();
    return !!(y && !y.disabled && y.permissions && y.permissions.export);
  }

  function canAddMembers() {
    const pp = previewPerms(); if (pp) return pp.addMembers;
    if (canAdmin()) return true;
    const m = myMember();
    if (m && m.permissions && m.permissions.addMembers) return true;
    const y = youInfo();
    return !!(y && !y.disabled && y.permissions && y.permissions.addMembers);
  }

  function canManage() {
    const pp = previewPerms(); if (pp) return pp.addMembers || pp.changeCode;
    if (adminCode()) return true;
    const m = myMember();
    if (m && m.permissions && (m.permissions.addMembers || m.permissions.changeCode)) return true;
    const y = youInfo();
    return !!(y && !y.disabled && y.permissions && (y.permissions.addMembers || y.permissions.changeCode));
  }

  function canRotate() {
    const pp = previewPerms(); if (pp) return pp.changeCode;
    if (adminCode()) return true;
    const m = myMember();
    if (m && m.permissions && m.permissions.changeCode) return true;
    const y = youInfo();
    return !!(y && !y.disabled && y.permissions && y.permissions.changeCode);
  }

  /* أسماء الصلاحيات الداخلية عند السيرفر → عربي مفهوم */
  const SERVER_PERM_NAMES = {
    admin: 'permAdmin', manage_members: 'permAdd', rotate_code: 'permCode',
    view_team: 'permTeam', view: 'permView', edit: 'permEdit', export: 'permExport',
    change_code: 'permCode', add_members: 'permAdd'
  };
  function permNameAr(p) {
    const k = String(p || '');
    const key = SERVER_PERM_NAMES[k];
    if (key) return T(key);
    return permLabel(k);
  }
  function adminErrMsg(e) {
    const code = (e && e.message) || '';
    const data = (e && e.data) || {};
    if (code === 'missing_permission') return T('admNoPerm', { p: permNameAr(data.permission) });
    if (code === 'rate_limited') return T('admBusyRetry', { s: (data && data.retryAfter) || 5 });
    if (code === 'admin_permission_owner_only') return T('admAdminOwnerOnly');
    if (code === 'owner_only') return T('admOwnerOnly');
    if (code === 'branch_not_empty') {
      const n = Number(data.members || 0);
      return n > 0 ? T('brNotEmpty', { n: num(n) }) : T('brNotEmptyShort');
    }
    if (code === 'cannot_modify_owner') return T('admCantModifyOwner');
    const map = {
      bad_admin_code: 'admBadCode', bad_team_code: 'syncBadCode', device_blocked: 'admBlocked',
      last_admin: 'admLastAdmin', unknown_device: 'admUnknown', nothing_to_change: 'admNothing',
      bad_code_format: 'admBadFormat', bad_permission: 'admBadPerm', rate_limited: 'syncBusy',
      cannot_modify_owner: 'admOwnerLocked', admin_code_changed: 'admCodeChanged',
      claimed: 'admClaimed', already_claimed: 'admClaimed', device_claimed: 'admClaimed', not_allowed: 'noAddPerm', preview_only: 'pvReadOnly',
      branch_not_empty: 'brNotEmptyShort',
      duplicate_name: 'admDupName', employee_code_taken: 'joinEmpTaken',
      invite_used: 'admInvUsed', invite_revoked: 'admInvRevoked', invite_expired: 'admInvExpired',
      invite_invalid: 'admInvInvalid', employee_code_mismatch: 'admEmpMismatch',
      unknown_member: 'admUnknownMember', unknown_request: 'admUnknown', unknown_invite: 'admUnknownInvite',
      not_approved: 'syncNotApproved', already_approved: 'admAlreadyApproved'
    };
    return map[code] ? T(map[code]) : T('admErrGeneric');
  }

  async function adminRaw(path) {
    const headers = {};
    if (adminCodeLegacy()) headers['x-admin-code'] = adminCodeLegacy();
    const t = deviceToken(); if (t) headers['x-member-token'] = t;
    headers['x-device-id'] = deviceId();
    const res = await fetch(SYNC_BASE + path, { headers: headers });
    if (!res.ok) {
      let d = null;
      try { d = await res.json(); } catch (e) {}
      const err = new Error((d && d.error) || String(res.status));
      err.status = res.status; err.data = d;
      throw err;
    }
    return res.text();
  }

  /* v10.83: مفتاح «مع البيانات الشخصية» — مقفول افتراضيًا، والتصدير الشخصي فعل صريح */
  function exportPersonalHtml() {
    return '<label class="sw xpchk"><input type="checkbox" id="expPersonal"><i></i><span>' + esc(T('admExportPersonal')) + '</span></label>';
  }

  async function serverExport() {
    /* الافتراضي الآمن: بدون بيانات شخصية إلا لو المفتاح مفتوح */
    let personal = false;
    try { const cb = $('#expPersonal'); personal = !!(cb && cb.checked); } catch (e) { personal = false; }
    adminStatus(T('admSaving'));
    try {
      const csv = await adminRaw('/admin/export?format=csv' + (personal ? '&personal=1' : ''));
      /* v10.81: الرد بيقول personal — بنعرضه زي ما رجع من السيرفر */
      let usedPersonal = personal;
      try { const head = String(csv || '').slice(0, 400); const m = /"personal"\s*:\s*(true|false)/.exec(head); if (m) usedPersonal = m[1] === 'true'; } catch (e) {}
      const d = new Date();
      const name = 'DeviceLog-team-' + d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + '.csv';
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 1500);
      adminStatusOrToast(T(usedPersonal ? 'admExportDonePersonal' : 'admExportDonePlain'));
    } catch (e) { adminStatusOrToast(adminErrMsg(e), true); }
  }

  function genericListHtml(kind) {
    const meta = {
      errors: { t: 'admErrors', path: '/admin/error-reports', key: ['items', 'reports', 'errors', 'rows'] },
      logs: { t: 'admLogs', path: '/admin/logs', key: ['items', 'logs', 'refusals', 'rows'] },
      notifs: { t: 'admNotifs', path: '/admin/notifications', key: ['items', 'notifications', 'rows'] }
    }[kind];
    return '<button class="admback" id="glBack" type="button">' + esc(T('admBack')) + '</button>' +
      '<div class="admlabel">' + esc(T(meta.t)) + '</div>' +
      '<button class="btn ghost" id="glGo" type="button"><span>' + esc(T(kind === 'errors' ? 'admRefreshErrors' : (kind === 'logs' ? 'admRefreshLogs' : 'admRefreshNotifs'))) + '</span></button>' +
      (kind === 'errors' ? '<button class="btn ghost" id="glLogNow" type="button"><span>' + esc(T('logNow')) + '</span></button>' : '') +
      (kind === 'notifs' ? '<button class="btn ghost danger" id="glClear" type="button"><span>' + esc(T('admClear')) + '</span></button>' : '') +
      '<div class="admstat" id="glStat" hidden></div>' +
      '<div id="glList"><div class="soon">' + esc(T('admSaving')) + '</div></div>';
  }

  /* أنواع التنبيهات/التقارير بنص مفهوم — ممنوع مفتاح خام في الواجهة */
  const KIND_LABELS = {
    manual_report: 'kindManual', daily_report: 'kindDaily', error_report: 'kindError',
    join_request: 'kindJoin', member_approved: 'kindApproved', permission_changed: 'kindPerm',
    sync_failed: 'kindSyncFail', app_update: 'kindUpdate', member_added: 'kindMemberAdded',
    member_removed: 'kindMemberRemoved', branch_created: 'kindBranchNew', invite_created: 'kindInvite'
  };
  function kindLabel(kind) {
    const k = String(kind || '');
    if (!k) return '';
    if (KIND_LABELS[k]) return T(KIND_LABELS[k]);
    return k.replace(/[_-]+/g, ' ').trim();
  }

  function genericRowHtml(r) {
    if (r === null || typeof r !== 'object') return '<div class="brow"><span class="btxt"><b>' + esc(String(r).slice(0, 120)) + '</b></span></div>';
    const pick = (k) => (r[k] === undefined || r[k] === null ? '' : String(r[k]));
    /* صفوف سجل الرفض: level/tag/text */
    if (r.text && (r.level || r.tag)) {
      const txt = String(r.text);
      const rm = /reason=([^\s]+)/.exec(txt);
      const pm = /path=([^\s]+)/.exec(txt);
      const reason = reasonLabel(rm ? rm[1] : '');
      const bits = [];
      if (reason) bits.push(T('admLogReason', { r: reason }));
      if (pm) bits.push(T('admLogPath', { p: pm[1] }));
      if (r.deviceId) bits.push(T('admLogDevice', { d: String(r.deviceId).slice(0, 22) }));
      return '<div class="brow"><span class="btxt"><b>' + esc(T('admLogReject', { c: String(r.level || '') })) + '</b><span>' +
        esc(bits.join(' · ')) + '</span></span><span class="rtime">' + esc(r.ts ? ago(r.ts) : '') + '</span></div>';
    }
    if (r.action) {
      return '<div class="brow"><span class="btxt"><b>' + esc(actLabel(r.action)) + '</b><span>' +
        esc([r.actorName || r.memberName || '', brLabel(brName(r)), r.ts ? ago(r.ts) : ''].filter(Boolean).join(' · ')) +
        '</span></span></div>';
    }
    const title = pick('name') || pick('message') || pick('msg') || pick('error') || pick('action') || kindLabel(pick('kind')) || pick('title') || pick('device') || pick('deviceId') || pick('memberId') || '—';
    const sub = [pick('device') && pick('deviceId') ? pick('device') : '', pick('owner'), pick('branchName') || pick('branchId'), pick('memberName') || pick('savedBy') || pick('actorName'), pick('path') || pick('route'), pick('appVersion') || pick('version'), pick('status'), pick('reportId') ? '#' + pick('reportId') : '']
      .filter(Boolean).join(' · ');
    const when = r.ts || r.at || r.createdAt || r.time || 0;
    return '<div class="brow"><span class="btxt"><b>' + esc(title.slice(0, 80)) + '</b><span>' +
      esc((when ? ago(when) + ' · ' : '') + sub) + '</span></span></div>';
  }

  async function loadGeneric(kind) {
    const meta = {
      errors: { path: '/admin/error-reports', key: ['items', 'reports', 'errors', 'rows'] },
      logs: { path: '/admin/logs', key: ['items', 'logs', 'refusals', 'rows'] },
      notifs: { path: '/admin/notifications', key: ['items', 'notifications', 'rows'] }
    }[kind];
    const st = $('#glStat'), box = $('#glList');
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    try {
      const txt = await adminRaw(meta.path);
      let d = null;
      try { d = JSON.parse(txt); } catch (e) { d = null; }
      let list = Array.isArray(d) ? d : [];
      if (!Array.isArray(d) && d) { for (const k of meta.key) { if (Array.isArray(d[k])) { list = d[k]; break; } } }
      const enabled = d && typeof d.enabled === 'boolean' ? d.enabled : null;
      if (st) {
        st.hidden = false; st.className = 'admstat';
        st.textContent = (enabled === null ? '' : (enabled ? T('admNotifOn') : T('admNotifOff'))) + (list.length ? '' : (enabled === null ? T('admListEmpty') : ''));
      }
      if (box) box.innerHTML = list.length ? list.slice(0, 200).map(genericRowHtml).join('') : '<div class="soon">' + esc(T('admListEmpty')) + '</div>';
    } catch (e) {
      if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = adminErrMsg(e); }
      if (box) box.innerHTML = '';
    }
  }

  function wireGeneric(kind) {
    const bk = $('#glBack');
    if (bk) bk.addEventListener('click', () => { state.admin.view = 'list'; renderAdmin(); });
    const go = $('#glGo');
    if (go) go.addEventListener('click', () => loadGeneric(kind));
    const ln = $('#glLogNow');
    if (ln) ln.addEventListener('click', () => { sendLogNow(ln); });
    const cl = $('#glClear');
    if (cl) cl.addEventListener('click', async () => {
      if (!window.confirm(T('admClearAsk'))) return;
      try { await adminCall('/admin/notifications/clear', {}); toast(T('admCleared')); await loadGeneric(kind); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    loadGeneric(kind);
  }

  async function serverBackup() {
    adminStatus(T('admSaving'));
    try {
      const txt = await adminRaw('/admin/backup');
      const d = new Date();
      const p2 = (n) => String(n).padStart(2, '0');
      const name = 'DeviceLog-backup-' + d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()) + '-' + p2(d.getHours()) + p2(d.getMinutes()) + '.json';
      const blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); a.remove(); } catch (e) {} }, 1500);
      adminStatus(T('admBackupDone'));
    } catch (e) { adminStatus(adminErrMsg(e), true); }
  }

  function repMonthValue() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
  }

  /* أسماء الشهور بالعربي الفصحى + أرقام عربية */
  const AR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  function arDigits(v) {
    /* v10.312: مفيش تحويل لأرقام عربية-هندية — الأرقام لاتينية في كل الواجهة */
    return String(v == null ? '' : v);
  }
  function monthLabel(ym) {
    const p = String(ym || '').split('-');
    const y = Number(p[0]), m = Number(p[1]);
    if (!y || !m) return ym || '';
    return (I18N.lang === 'en' ? new Date(y, m - 1, 1).toLocaleString('en', { month: 'long' }) : AR_MONTHS[m - 1]) + ' ' + (I18N.lang === 'en' ? String(y) : arDigits(y));
  }
  function monthOptionsHtml(sel) {
    const now = new Date();
    const out = [];
    for (let i = 0; i < 3; i++) {   /* v10.363: آخر ٣ شهور بدل ١٤ */
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const v = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      out.push('<option value="' + v + '"' + (v === sel ? ' selected' : '') + '>' + esc(monthLabel(v)) + '</option>');
    }
    return out.join('');
  }

  /* فرع رئيس القسم نفسه — التقارير مقفولة عليه */
  function myBranchId() {
    const m = myMember() || {};
    return String(m.branchId || '');
  }

  function myBranchName() {
    const id = myBranchId();
    const b = (state.branches || []).find(x => String(x.branchId) === id);
    return (b && ((I18N && I18N.lang === 'en' && b.nameEn) || b.name)) || brName(myMember()) || (previewOn() ? T('pvDemoBranch') : id);
  }

  function reportsHtml() {
    const m = state.repMonth || repMonthValue();
    const owner = isOwnerNow();
    const branchSel = owner
      ? '<div class="mfield"><label>' + esc(T('brFilter')) + '</label><select id="repBranch">' +
        '<option value="">' + esc(T('brAll')) + '</option>' +
        (state.branches || []).map(b => '<option value="' + esc(b.branchId) + '"' + (state.repBranch === b.branchId ? ' selected' : '') + '>' + esc(brLabel(brName(b))) + '</option>').join('') +
        '</select></div>'
      : '<div class="mfield"><label>' + esc(T('brFilter')) + '</label><div class="admstat" id="repBranchLock" style="padding:10px 2px">' + esc(myBranchName() || T('memberNoName')) + '</div></div>';
    return '<button class="admback" id="repBack" type="button">' + esc(T('admBack')) + '</button>' +
      '<div class="admlabel">' + esc(T('admReports')) + '</div>' +
      '<div class="mfield"><label>' + esc(T('repMonth')) + '</label><select id="repMonthIn">' + monthOptionsHtml(m) + '</select></div>' +
      branchSel +
      '<div class="drow" style="gap:8px"><button class="btn ghost" id="repGo" type="button" style="flex:1"><span>' + esc(T('admReportGet')) + '</span></button>' +
      (owner ? '<button class="btn ghost" id="repCompare" type="button" style="flex:1"><span>' + esc(T('repCompare')) + '</span></button>' : '') + '</div>' +
      '<button class="btn ghost" id="repXlsx" type="button" style="width:100%;margin-top:8px"><span>' + esc(T('repXlsx')) + '</span></button>' +
      '<div class="admstat" id="repStat" hidden></div>' +
      '<div id="repSum"></div>' +
      '<div id="repList"><div class="soon">' + esc(T('admReportsHint')) + '</div></div>';
  }

  function repSumHtml(s) {
    if (!s) return '';
    const cell = (v, l) => '<div class="ostat"><b>' + num(v || 0) + '</b><span>' + esc(l) + '</span></div>';
    return '<div class="ogrid" style="margin:10px 0">' +
      cell(s.reports, T('repReports')) + cell(s.days, T('repDays')) +
      cell(s.shots, T('repShots')) + cell(s.saves, T('repSaves')) +
      cell(s.readFail, T('repFail')) + cell(s.avgMs, T('repAvgMs')) + '</div>';
  }

  function repRowHtml(r) {
    if (r && (r.readOk !== undefined || r.shots !== undefined || r.saves !== undefined)) {
      const when = r.updatedAt || r.ts || 0;
      const bits = [
        T('admRepLine', { s: num(r.shots || 0), a: num(r.readOk || 0), b: num(r.readPartial || 0), c: num(r.readFail || 0), d: num(r.saves || 0), m: num(Math.round(Number(r.avgMs) || 0)) }),
        (function () {
          const b = brName(r) || ((state.branches || []).find(x => x.branchId === r.branchId) || {}).name || (previewOn() ? T('pvDemoBranch') : T('branchNoName'));
          return b ? esc(String(b)) : '';
        })(),
        r.platform ? esc(String(r.platform)) : ''
      ].filter(Boolean);
      return '<div class="brow"><span class="btxt"><b>' + esc(uiNumStr(String(r.day || '—'))) + ' · ' + esc(String(r.ver || '')) + '</b><span>' +
        bits.join(' · ') + '</span></span><span class="rtime">' + esc(when ? ago(when) : '') + '</span></div>';
    }
    const name = r.memberName || r.name || r.savedBy || r.owner || r.requestedName || T('memberNoName');
    const br = brLabel(brName(r));
    const when = r.ts || r.at || r.createdAt || 0;
    const bits = [];
    if (typeof r.records === 'number') bits.push(num(r.records) + ' ' + T('admRecs'));
    if (typeof r.count === 'number') bits.push(num(r.count) + ' ' + T('admRecs'));
    if (typeof r.devices === 'number') bits.push(num(r.devices) + ' ' + T('admDevices'));
    const text = r.note || r.text || r.summary || r.message || '';
    return '<div class="brow"><span class="btxt"><b>' + esc(name) + (br ? ' <i class="reinst">' + esc(br) + '</i>' : '') + '</b><span>' +
      esc(bits.join(' · ') || (when ? ago(when) : '—')) + (text ? ' · ' + esc(String(text).slice(0, 90)) : '') + '</span></span></div>';
  }

  /* يقبل 27/12/2026 أو 2026-12-27 */
  function parseDayInput(v) {
    const t = String(v || '').trim();
    let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
    if (m) return m[3] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[1]).padStart(2, '0');
    m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
    if (m) return m[1] + '-' + String(m[2]).padStart(2, '0') + '-' + String(m[3]).padStart(2, '0');
    return '';
  }

  /* v10.83: قايمة الفروع في التقارير تتعبّى أول ما توصل، مش بعد خروج ودخول */
  function fillRepBranch() {
    const sel = $('#repBranch');
    if (!sel || !isOwnerNow()) return;
    const cur = state.repBranch || sel.value || '';
    const opts = ['<option value="">' + esc(T('brAll')) + '</option>'].concat(
      (state.branches || []).map(b => '<option value="' + esc(b.branchId) + '"' + (cur === b.branchId ? ' selected' : '') + '>' + esc(brLabel(brName(b))) + '</option>'));
    if (sel.options.length >= (state.branches || []).length + 1 && !cur) return;
    sel.innerHTML = opts.join('');
    sel.value = cur;
  }

  async function loadReports(arg) {
    const st = $('#repStat'), box = $('#repList'), sum = $('#repSum');
    const month = ($('#repMonthIn') || {}).value || state.repMonth || repMonthValue();
    const branch = isOwnerNow() ? (($('#repBranch') || {}).value || '') : myBranchId();
    state.repMonth = month; state.repBranch = branch;
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    if (box) box.innerHTML = '';
    if (sum) sum.innerHTML = '';
    try {
      if (!(state.branches || []).length) {
        try { const bs = await adminCall('/admin/branches'); state.branches = (bs && bs.branches) || []; } catch (e) {}
      }
      fillRepBranch();
      let url = '/reports?month=' + encodeURIComponent(month);
      if (branch) url += '&branch=' + encodeURIComponent(branch);
      const txt = await adminRaw(url);
      let d = null;
      try { d = JSON.parse(txt); } catch (e) { d = null; }
      const list = Array.isArray(d) ? d : ((d && (d.reports || d.rows || d.items)) || []);
      state.repRows = list;
      state.repSummary = (d && d.summary) || null;
      if (sum) sum.innerHTML = repSumHtml(state.repSummary);
      if (st) { st.hidden = !!list.length; st.className = 'admstat'; st.textContent = list.length ? '' : T('admReportsEmpty'); }
      if (box) box.innerHTML = list.length ? list.map(repRowHtml).join('') : '<div class="soon">' + esc(T('admReportsEmpty')) + '</div>';
    } catch (e) {
      if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = adminErrMsg(e); }
      if (box) box.innerHTML = '';
    }
  }

  /* v10.89: اعتماد موديل جديد — للمالك بس (السيرفر بيرفض غيره) */
  async function approveModel(model) {
    const m = String(model || '').trim();
    if (!m) return;
    if (!isOwnerNow()) { toast(T('mdlApproveOwner'), true); return; }
    try {
      await adminCall('/admin/models/approve', { model: m });
      let n = 0;
      for (const d of state.devices) {
        if (String(d.name || '') === m && d.modelStatus !== 'approved') { d.modelStatus = 'approved'; n++; try { await DB.update(d); } catch (e) {} }
      }
      state.modelsNew = Math.max(0, Number(state.modelsNew || 0) - 1);
      toast(T('mdlApproved', { n: num(n) }));
      renderList();
      try { renderAdmin(); } catch (e) {}
    } catch (e) { toast(adminErrMsg(e), true); }
  }

  async function loadCompare() {
    if (!isOwnerNow()) return;
    const st = $('#repStat'), box = $('#repList'), sum = $('#repSum');
    const month = ($('#repMonthIn') || {}).value || state.repMonth || repMonthValue();
    state.repMonth = month;
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    if (box) box.innerHTML = ''; if (sum) sum.innerHTML = '';
    try {
      const txt = await adminRaw('/admin/reports/compare?month=' + encodeURIComponent(month));
      let d = null; try { d = JSON.parse(txt); } catch (e) { d = null; }
      const rows = (d && (d.branches || d.rows)) || [];
      state.repCompare = rows;
      if (sum && d && d.total) sum.innerHTML = repSumHtml(d.total);
      if (st) { st.hidden = !!rows.length; st.className = 'admstat'; st.textContent = rows.length ? '' : T('admReportsEmpty'); }
      if (box) box.innerHTML = rows.length ? '<div class="admlabel">' + esc(T('repCompareTitle', { m: monthLabel(month) })) + '</div>' + rows.map(r =>
        '<div class="brow"><span class="btxt"><b>' + esc(brLabel(brName(r))) + '</b><span>' +
        esc(T('repCmpLine', { d: num(r.days || 0), p: num(r.reports || 0), s: num(r.shots || 0), a: num(r.readOk || 0), f: num(r.readFail || 0), v: num(r.saves || 0) })) +
        '</span></span></div>').join('') : '<div class="soon">' + esc(T('admReportsEmpty')) + '</div>';
    } catch (e) {
      if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = adminErrMsg(e); }
    }
  }

  function repXlsx() {
    const brName = (id) => {
      if (!id) return '';
      const b = (state.branches || []).find(x => x.branchId === id);
      return (b && b.name) || id;
    };
    const rows = (state.repRows || []).map(r => [String(r.day || ''), brName(r.branchId), String(r.ver || ''), String(r.platform || ''),
      Number(r.shots) || 0, Number(r.readOk) || 0, Number(r.readPartial) || 0, Number(r.readFail) || 0, Number(r.saves) || 0, Number(r.avgMs) || 0]);
    if (!rows.length) { toast(T('admReportsEmpty'), true); return; }
    const blob = IMEIXlsx.build({
      headers: [T('repThDay'), T('brFilter'), T('repThVer'), T('repThPlat'), T('repShots'), T('repOk'), T('repPartial'), T('repFail'), T('repSaves'), T('repAvgMs')],
      rows: rows, widths: [12, 18, 10, 10, 9, 9, 10, 9, 9, 9], monoCols: [0, 2], sheetName: 'Reports'
    });
    const name = 'DeviceLog-reports-' + (state.repMonth || repMonthValue()) + '.xlsx';
    shareOrDownload(blob, name, 'exported');
  }

  function wireReports() {
    const bk = $('#repBack');
    if (bk) bk.addEventListener('click', () => { state.admin.view = 'list'; renderAdmin(); });
    const go = $('#repGo');
    if (go) go.addEventListener('click', () => loadReports());
    const cmp = $('#repCompare');
    if (cmp) cmp.addEventListener('click', loadCompare);
    const xl = $('#repXlsx');
    if (xl) xl.addEventListener('click', repXlsx);
  }

  async function adminCall(path, body) {
    if (previewOn()) {
      const pv = previewCfg() || {};
      if (body) { const e = new Error('preview_only'); e.code = 'preview_only'; throw e; }
      if (pv.mode === 'demo') return demoCall(path);
      /* فرع حقيقي: قراءة بس، ومحصورة على الفرع */
    }
    const cfg = syncCfg();
    const headers = {};
    if (adminCodeLegacy()) headers['x-admin-code'] = adminCodeLegacy();
    if (localStorage.getItem('dl.deviceToken')) headers['x-member-token'] = deviceToken();
    headers['x-device-id'] = cfg.deviceId;
    if (body) headers['content-type'] = 'application/json';
    const res = await fetch(SYNC_BASE + path, {
      method: body ? 'POST' : 'GET',
      headers: headers,
      body: body ? JSON.stringify(body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      const err = new Error((data && data.error) || String(res.status));
      err.status = res.status;
      err.code = (data && data.error) || String(res.status);
      err.data = data;
      if (res.ok && adminCode()) {
        setAdminOk(true);
        /* كود شغال = بلاش نفضل طالبين كود */
        if (state.admin.needCode) { state.admin.needCode = false; try { localStorage.removeItem('dl.needCode'); } catch (e) {} }
      }
      if (res.status === 401 && (data && data.error) === 'bad_admin_code') {
        setAdminOk(false);
        localStorage.removeItem('dl.adminCode');
        state.admin.needCode = true;
        try { localStorage.setItem('dl.needCode', '1'); } catch (e) {}
        state.admin.members = [];
        state.admin.requests = [];
        state.admin.view = 'list';
        state.admin.current = null;
        state.admin.approving = null;
        renderAdmin();
        toast(T('codeChangedAdmin'), true);
        const el = $('#admStat');
        if (el) { el.hidden = false; el.className = 'admstat bad'; el.textContent = T('codeChangedAdmin'); }
      }
      throw err;
    }
    return data || {};
  }

  /* لو شاشة الإدارة مش ظاهرة (كارت المالك) الرسالة تطلع توست */
  function adminStatusOrToast(msg, bad) {
    const el = $('#admStat');
    if (el && el.offsetParent !== null) { adminStatus(msg, bad); return; }
    toast(msg, bad);
  }

  function adminStatus(msg, bad) {
    const el = $('#admStat');
    if (!el) return;
    el.textContent = msg || '';
    el.className = 'admstat' + (bad ? ' bad' : ' ok');
    el.hidden = !msg;
  }

  function adminBodyHtml(force) {
    if (force || !canAdmin()) {
      return '<div class="adm-login">' +
        '<input id="admCodeIn" type="password" autocomplete="off" spellcheck="false" placeholder="' + esc(T('admCodePh')) + '">' +
        '<button class="btn primary" id="admLoginBtn" type="button"><span>' + esc(T('admLogin')) + '</span></button>' +
        (force ? '<button class="btn ghost" id="admAltEnter" type="button"><span>' + esc(T('brEnterTitle')) + '</span></button>' : '') +
        '<div class="soon">' + esc(T(force ? 'admNeedCode' : 'admNote')) + '</div>' +
        '<div class="admstat bad" id="admStat" hidden></div>' +
        '</div>';
    }
    return '<div class="adm-loading">' + esc(T('admSaving')) + '</div><div class="admstat" id="admStat" hidden></div>';
  }

  /* v10.363: نسخ كود الموظف من الكارت/البروفايل */
  function wireCopyButtons() {
    if (document.__copyWired) return;
    document.__copyWired = true;
    document.addEventListener('click', (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-copy]');
      if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      const v = b.getAttribute('data-copy') || '';
      const done = () => { try { toast(T('copied')); } catch (e) {} };
      const fallback = () => {
        try {
          const ta = document.createElement('textarea');
          ta.value = v; ta.style.position = 'fixed'; ta.style.opacity = '0';
          document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); done();
        } catch (e2) { try { toast(T('copyFail'), true); } catch (e3) {} }
      };
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, fallback);
        else fallback();
      } catch (e) { fallback(); }
    });
  }
  function memberRowHtml(m) {
    const me = deviceId();
    const badges = [];
    const isHeadNow = !!(m.isHead || (m.permissions && m.permissions.admin));
    /* v10.58: المالك بيظهر «مسؤول قسم» زي باقي المسؤولين + بادج «مطور» بلون مختلف */
    const roleText = m.ownerMember ? T('roleManager') : (isHeadNow ? T('roleAdmin') : (m.role ? roleLabel(m.role) : ''));
    /* الـbadge مايتكررش لو هو نفسه الدور أو فاضي */
    const norm = (v) => String(v || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const ROLE_ALIASES = ['رئيس قسم', 'مسؤول قسم', 'head of department', 'team leader', 'admin', 'manager'];
    const bTxt = String(m.badge || '').trim();
    const bKey = norm(bTxt);
    const dupBadge = !bTxt || bKey === norm(roleText) || bKey === norm(m.role) || (roleText && ROLE_ALIASES.indexOf(bKey) >= 0) ||
      (m.ownerMember && bKey === norm(T('badgeDev')));   /* «مطور» مرة واحدة بس */
    if (bTxt && !dupBadge) badges.push('<i class="mbadge">' + esc(bTxt) + '</i>');
    if (roleText) badges.push('<i class="mrole">' + esc(roleText) + '</i>');
    if (m.ownerMember) badges.push('<i class="mdev">' + esc(T('badgeDev')) + '</i>');
    if (m.disabled) badges.push('<i class="moff">' + esc(T('admDisabled')) + '</i>');
    if (!m.deviceId) badges.push('<i class="mready">' + esc(T('admReady')) + '</i>');
    if (m.deviceId === me) badges.push('<i class="myou">' + esc(T('admYou')) + '</i>');
    const permList = (m.ownerMember || (m.permissions && m.permissions.admin)) ? ADMIN_PERMS_OWNER : SERVER_PERMS;
    const permCount = permList.filter(k => m.permissions && m.permissions[k]).length;
    const initial = String(m.owner || m.name || '\u061f').trim().charAt(0);
    const state = m.disabled ? T('admDisabled') : (m.deviceId ? T('admStateLinked') : T('admReadyHint'));
    const metaBits = [
      m.deviceId ? T('memberSeen', { t: ago(m.lastSeen) }) : '\u2014',
      num(m.records || 0) + ' ' + T('admRecs'),
      T('admPermsShort') + ' \u2066' + num(permCount) + '/' + num(permList.length) + '\u2069',
      state
    ];
    return '<div class="mrow" role="button" tabindex="0" data-dev="' + esc(m.deviceId || '') + '" data-mid="' + esc(m.memberId || '') + '">' +
      '<span class="mavatar">' + esc(initial) + '</span>' +
      '<span class="mgrow">' +
      '<b class="mname">' + esc(m.owner || m.name || T('memberNoName')) + '</b>' +
      (badges.length ? '<span class="mbadges">' + badges.join('') + '</span>' : '') +
      '<span class="mmeta">' + esc(metaBits.join(' \u00b7 ')) + '</span>' +
      (m.employeeCode ? '<span class="mmeta memp"><span>' + esc(T('empCodeLbl')) + ': <b dir="ltr">' + esc(m.employeeCode) + '</b></span>' +
        '<button class="copybtn" type="button" data-copy="' + esc(m.employeeCode) + '">' + esc(T('copyLbl')) + '</button></span>' : '') + '</span>' +
      '<button class="mdots" type="button" data-menu="' + esc(m.memberId || '') + '" aria-label="' + esc(T('admMenu')) + '">\u22ef</button>' +
      '</div>';
  }

  /* v10.319: لو تحميل الفروع علّق، «برفع…» ما تفضلش عالقة للأبد — بعد ١٢ ثانية
     بتتحول لرسالة فشل مع زرار إعادة محاولة */
  function brStuckGuard() {
    try {
      setTimeout(() => {
        const box = $('#brOwnerList');
        if (!box) return;
        const soon = box.querySelector('.soon');
        if (!soon || soon.dataset.guard) return;
        if (soon.textContent.trim() !== T('admSaving')) return;
        soon.dataset.guard = '1';
        soon.className = 'soon bad';
        soon.textContent = T('loadFailRetry');
        soon.style.cursor = 'pointer';
        soon.addEventListener('click', () => { soon.textContent = T('admSaving'); delete soon.dataset.guard; brStuckGuard(); brLoadBranches(); });
      }, 12000);
    } catch (e) {}
  }
  function brOwnerCardHtml() {
    if (!adminCode() && !amOwner()) return '';
    return '<div class="card" id="brOwnerCard"><div class="card-title">' + esc(T('brOwnerTitle')) + ' <span id="brOwnerCount"></span></div>' +
      '<div id="brOwnerList"><div class="soon">' + esc(T('admSaving')) + '</div></div>' +
      '<div class="mfield" style="margin-top:10px"><label>' + esc(T('brOwnerNewName')) + '</label><input id="brNewName" type="text" placeholder="' + esc(T('brOwnerNewPh')) + '"></div>' +
      '<button class="btn ghost" id="brNewGo" type="button"><span>' + esc(T('brOwnerCreate')) + '</span></button>' +
      '<div class="admlabel" style="margin-top:12px">' + esc(T('brHeadTitle')) + '</div>' +
      '<div class="mfield"><label>' + esc(T('brHeadBranch')) + '</label><select id="brHeadBranch"></select></div>' +
      '<div class="mfield"><label>' + esc(T('admName')) + '</label><input id="brHeadName" type="text"></div>' +
      '<div class="mfield"><label>' + esc(T('joinEmpShort')) + '</label><input id="brHeadCode" type="text" dir="ltr"></div>' +
      '<button class="btn ghost" id="brHeadGo" type="button"><span>' + esc(T('brHeadAdd')) + '</span></button></div>';
  }

  /* جمع عربي مبسّط للأعداد: 1 / 2 / 3-10 / 11+ */
  function arCount(n, forms, enOne, enMany, zeroKey) {
    const v = Number(n) || 0;
    if (I18N.lang === 'en') {
      if (v === 0 && zeroKey) return T(zeroKey);
      return v === 1 ? ('1 ' + (enOne || '')) : (v + ' ' + (enMany || enOne || ''));
    }
    if (v === 0 && zeroKey) return T(zeroKey);
    if (v === 1) return forms[0];
    if (v === 2) return forms[1];
    if (v >= 3 && v <= 10) return forms[2].replace('{n}', num(v));
    return forms[3].replace('{n}', num(v));
  }
  function brStatsText(b) {
    /* v10.84: العدد من نفس مصدر قايمة الأعضاء (والسيرفر احتياطي) */
    const mc = branchMembersCount(b.branchId);
    const m = arCount(mc, ['عضو واحد', 'عضوان', '{n} أعضاء', '{n} عضوًا'], 'member', 'members', 'zeroMembers');
    const d = arCount(b.devices, ['جهاز واحد', 'جهازان', '{n} أجهزة', '{n} جهازًا'], 'device', 'devices', 'zeroDevices');
    const r = arCount(b.records, ['سجل واحد', 'سجلان', '{n} سجلات', '{n} سجلًا'], 'record', 'records', 'zeroRecords');
    return m + ' · ' + d + ' · ' + r;
  }

  async function loadBranchesOnly() {
    try {
      const out = await adminCall('/admin/branches');
      state.branches = (out && out.branches) || [];
      state.brAuthErr = '';
    } catch (e) {
      state.branches = [];
      state.brAuthErr = (e && (e.status === 401 || e.status === 403)) ? T('admNeedCode') : '';
    }
    paintOwnerStats();
  }

  async function brLoadBranches() {
    if (!$('#brOwnerList')) return loadBranchesOnly();
    try {
      const out = await adminCall('/admin/branches');
      state.branches = (out && out.branches) || [];
      state.brAuthErr = '';
    } catch (e) {
      state.branches = [];
      state.brAuthErr = (e && (e.status === 401 || e.status === 403)) ? T('admNeedCode') : '';
    }
    /* الشاشة بتترسم تاني بعد تحميل الأعضاء، فبناخد العناصر بعد الانتظار */
    const box = $('#brOwnerList');
    if (!box) return;
    const cnt = $('#brOwnerCount');
    if (cnt) cnt.textContent = state.branches.length ? '· ' + num(state.branches.length) : '';
    box.innerHTML = state.branches.length
      ? state.branches.map(b => '<div class="brrow">' +
          '<div class="brhead"><span class="bico"><svg width="17" height="17"><use href="#i-users"/></svg></span>' +
          '<b>' + esc(brLabel(brName(b))) + '</b>' + (b.active === false ? '<i class="reinst">' + esc(T('brOff')) + '</i>' : '') + '</div>' +
          '<div class="brstats">' + esc(brStatsText(b)) + '</div>' +
          '<div class="bractions">' +
          '<button class="brmini" type="button" data-br-rename="' + esc(b.branchId) + '">' + esc(T('brRename')) + '</button>' +
          '<button class="brmini' + (b.active === false ? '' : ' off') + '" type="button" data-br-toggle="' + esc(b.branchId) + '" data-br-active="' + (b.active === false ? '0' : '1') + '">' + esc(b.active === false ? T('brEnable') : T('brDisable')) + '</button>' +
          '<button class="brmini danger" type="button" data-br-del="' + esc(b.branchId) + '">' + esc(T('brDelete')) + '</button>' +
          '</div></div>').join('')
      : '<div class="soon">' + esc(state.brAuthErr || T('brOwnerEmpty')) + '</div>';
    wireBrRows();
    const sel = $('#brHeadBranch');
    if (sel) sel.innerHTML = state.branches.map(x => '<option value="' + esc(x.branchId) + '">' + esc(x.name || x.branchId) + '</option>').join('');
    const flt = $('#admBranchFilter');
    if (flt) flt.innerHTML = '<option value="">' + esc(T('brAll')) + '</option>' +
      state.branches.map(x => '<option value="' + esc(x.branchId) + '"' + (state.admBranch === x.branchId ? ' selected' : '') + '>' + esc(x.name || x.branchId) + '</option>').join('');
  }

  function openBrRename(branchId, name) {
    const sheet = $('#brRenameSheet');
    if (!sheet) return;
    state.brRenameId = branchId;
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    const t = $('#brRenameTitle'); if (t) t.textContent = T('brRenameTitle');
    const l = $('#brRenameLbl'); if (l) l.textContent = T('brRenameField');
    const ok = $('#brRenameOk span'); if (ok) ok.textContent = T('brRenameSave');
    const st = $('#brRenameStat'); if (st) { st.hidden = true; st.textContent = ''; }
    const inp = $('#brRenameIn');
    if (inp) { inp.value = name || ''; setTimeout(() => { try { inp.focus(); const n = inp.value.length; inp.setSelectionRange(n, n); } catch (e) {} }, 200); }
  }

  async function saveBrRename() {
    const id = state.brRenameId;
    const inp = $('#brRenameIn');
    const st = $('#brRenameStat');
    const name = ((inp && inp.value) || '').trim();
    if (!name) { if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = T('brRenameEmpty'); } return; }
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    try {
      await adminCall('/admin/branches/update', { branchId: id, name: name });
      /* v10.322: العنصر ممكن يكون اتعاد رسمه خلال النداء — بنجيبه تاني قبل الكتابة،
         وإلا سطر الحالة يفضل «برفع…» للأبد (باج من لفة الفحص) */
      const st2 = $('#brRenameStat') || st;
      if (st2) { st2.hidden = false; st2.className = 'admstat ok'; st2.textContent = T('admSaved'); }
      brClose('#brRenameSheet');
      toast(T('brRenamed'));
      await brLoadBranches();
    } catch (e) {
      const st3 = $('#brRenameStat') || st;
      if (st3) { st3.hidden = false; st3.className = 'admstat bad'; st3.textContent = adminErrMsg(e); }
    }
  }

  function wireBrRows() {
    try { wireBrDelete(); } catch (e) {}
    $$('#brOwnerList [data-br-rename]').forEach(b => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      const id = b.dataset.brRename;
      const cur = (state.branches || []).find(x => x.branchId === id) || {};
      openBrRename(id, cur.name || '');
    }));
    $$('#brOwnerList [data-br-toggle]').forEach(b => b.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const id = b.dataset.brToggle;
      const on = b.dataset.brActive === '1';
      const br = (state.branches || []).find(x => x.branchId === id) || {};
      /* v10.66: فرع فيه أعضاء مايتقفلش — انقلهم الأول */
      const cnt = branchMembersCount(id);
      if (on && cnt > 0) { brNotEmptyGo(id, cnt); return; }
      if (!window.confirm(on ? T('brDisableAsk') : T('brEnableAsk'))) return;
      try { await adminCall('/admin/branches/update', { branchId: id, active: !on }); toast(on ? T('brDisabled') : T('brEnabled')); await brLoadBranches(); }
      catch (e) {
        /* v10.81: السيرفر بيرفض القفل ويقول عدد الأعضاء — بنستخدم رقمه وبنوديهم على النقل */
        const code = (e && e.code) || '';
        if (code === 'branch_not_empty') { brNotEmptyGo(id, (e && e.data && e.data.members) || branchMembersCount(id)); return; }
        toast(adminErrMsg(e), true);
      }
    }));
  }

  /* v10.277: حذف فرع للمالك — ممنوع لو فيه أعضاء (نفس قاعدة الإيقاف) */
  function wireBrDelete() {
    $$('#brOwnerList [data-br-del]').forEach(b => b.addEventListener('click', async (ev) => {
      ev.stopPropagation();
      const id = b.dataset.brDel;
      const br = (state.branches || []).find(x => x.branchId === id) || {};
      const cnt = branchMembersCount(id);
      if (cnt > 0) { brNotEmptyGo(id, cnt); return; }
      if (!window.confirm(T('brDeleteAsk', { n: br.name || '' }))) return;
      try {
        await adminCall('/admin/branches/delete', { branchId: id });
        toast(T('brDeleted'));
        await brLoadBranches();
      } catch (e) {
        const code = (e && e.code) || '';
        if (code === 'branch_not_empty') {
          const d = (e && e.data) || {};
          const nm = Number(d.members || cnt) || 0, nd = Number(d.devices || 0) || 0;
          try { toast(T('brDeleteNotEmpty', { m: num(nm), d: num(nd) }), true); } catch (er) {}
          brNotEmptyGo(id, nm);
          return;
        }
        toast(adminErrMsg(e), true);
      }
    }));
  }

  /* عدد أعضاء الفرع من نفس مصدر القايمة اللي المستخدم شايفها (والسيرفر احتياطي) */
  function branchMembersCount(branchId) {
    const list = state.admin.members || [];
    const scope = String(state.admin.membersScope || '');
    const id = String(branchId || '');
    if (list.length && (!scope || scope === id)) return list.filter(m => String(m.branchId || '') === id).length;
    const b = (state.branches || []).find(x => String(x.branchId || '') === id);
    return Number((b && b.members) || 0);
  }

  /* فرع فيه أعضاء: رسالة برقم السيرفر + طريق النقل على طول */
  function brNotEmptyGo(branchId, members) {
    const n = Number(members || 0);
    toast(n > 0 ? T('brNotEmpty', { n: num(n) }) : T('brNotEmptyShort'), true);
    state.ownerTab = 'members';
    state.ownerInner = 'list';
    state.admBranch = branchId;
    try { localStorage.setItem('dl.ownerTab', 'members'); localStorage.setItem('dl.ownerInner', 'list'); } catch (e) {}
    renderAdmin();
    setTimeout(() => { try { loadMembers(true); } catch (e) {} }, 120);
  }

  async function brAddHead() {
    const br = ($('#brHeadBranch') || {}).value || '';
    const name = (($('#brHeadName') || {}).value || '').trim();
    const code = (($('#brHeadCode') || {}).value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!br) { toast(T('brOwnerNeedName'), true); return; }
    if (!name) { toast(T('approveNameRequired'), true); return; }
    if (!code) { toast(T('joinEmpRequired'), true); return; }
    try {
      await adminCall('/admin/members/precreate', { branchId: br, name: name, employeeCode: code, isHead: true });
      toast(T('brHeadAdded'));
      const n = $('#brHeadName'); if (n) n.value = '';
      const c = $('#brHeadCode'); if (c) c.value = '';
      await brLoadBranches();
    } catch (e) { toast(adminErrMsg(e), true); }
  }

  async function brCreateBranch() {
    const inp = $('#brNewName');
    const name = ((inp && inp.value) || '').trim();
    if (!name) { toast(T('brOwnerNeedName'), true); if (inp) inp.focus(); return; }
    try {
      await adminCall('/admin/branches', { name: name });
      if (inp) inp.value = '';
      toast(T('brOwnerCreated'));
      await brLoadBranches();
    } catch (e) { toast(adminErrMsg(e), true); }
  }

  function wireBrOwner() {
    const go = $('#brNewGo');
    if (go) go.addEventListener('click', brCreateBranch);
    const hg = $('#brHeadGo');
    if (hg) hg.addEventListener('click', brAddHead);
    if ($('#brOwnerCard')) { brLoadBranches(); try { brStuckGuard(); } catch (e) {} }
  }

  function headProfileHtml() {
    const m = myMember();
    if (!m || isOwnerNow() || !isHeadMember(m)) return '';
    return '<div class="card" id="headProfile"><div class="card-title">' + esc(m.name || '') + '</div>' +
      '<div class="brow"><span class="btxt"><b>' + esc(brName(m) || T('myBranch')) + '</b><span>' + esc(T('roleAdmin')) + '</span></span></div>' +
      '</div>';
  }

  /* v10.62: قايمة الأعضاء مقسّمة بالفروع */
  function memberGroupCount(n) {
    return arCount(n, ['عضو واحد', 'عضوان', '{n} أعضاء', '{n} عضوًا'], 'member', 'members');
  }

  function membersGroupedHtml(list) {
    const q = String(state.memQuery || '').trim().toLowerCase();
    const hit = (m) => !q || [m.name, m.owner, m.employeeCode, m.branchName].some(x => String(x || '').toLowerCase().indexOf(q) >= 0);
    const brNameMap = {};
    (state.branches || []).forEach(b => { brNameMap[b.branchId] = brNameOf(b); });
    const groups = new Map();
    (list || []).filter(hit).forEach(m => {
      const k = m.branchId || '';
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(m);
    });
    if (!groups.size) return '<div class="soon">' + esc(q ? T('memNoMatch') : T('membersEmpty')) + '</div>';
    const order = (state.branches || []).map(b => b.branchId).concat(['']);
    const keys = [...groups.keys()].sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib);
    });
    return keys.map(k => {
      const arr = groups.get(k).slice().sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
      const title = k ? (brNameMap[k] || brLabel(brFind(k))) : T('brNoBranch');
      return '<div class="memgroup"><div class="grph' + (k ? '' : ' none') + '"><b>' + esc(title) + '</b><span class="cnt2">' + esc(memberGroupCount(arr.length)) + '</span></div>' +
        '<div class="memlist">' + arr.map(memberRowHtml).join('') + '</div></div>';
    }).join('');
  }

  function membersListHtml() {
    const list = (state.admin.members || []).slice().sort((a, b) => (b.lastSeen || 0) - (a.lastSeen || 0));
    const grouped = membersGroupedHtml(list);
    return headProfileHtml() + (isOwnerNow()
        ? '<div class="admrow brfilter"><span class="admcount">' + esc(T('brFilter')) + '</span><select id="admBranchFilter">' +
          '<option value="">' + esc(T('brAll')) + '</option>' +
          (state.branches || []).map(b => '<option value="' + esc(b.branchId) + '"' + (state.admBranch === b.branchId ? ' selected' : '') + '>' + esc(brLabel(brName(b))) + '</option>').join('') +
          '</select></div>'
        : '') +
      '<div class="admrow"><span class="admcount">' + esc(T('admMembers')) + ' \u00b7 ' + num(list.length) + '</span>' +
      '<button class="admrefresh" id="admRefresh" type="button">' + esc(T('admRefresh')) + '</button></div>' +
      '<div class="msearch"><input id="memSearch" type="search" autocomplete="off" placeholder="' + esc(T('memSearchPh')) + '" value="' + esc(state.memQuery || '') + '"></div>' +
      '<div id="memListWrap">' + grouped + '</div>' +
      '<div class="recentbox"><div class="admrow"><span class="admcount">' + esc(T('recentTitle')) + '</span></div>' +
      ((state.devices || []).filter(d => !d.deleted).slice(0, 5).map(d =>
        '<div class="recentrow"><div><b>' + esc(d.name || d.code || '\u2014') + '</b><span>' + esc(d.savedBy || T('memberNoName')) + '</span></div>' +
        '<span class="rtime">' + esc(uiNumStr(fmtDMY(d.createdAt).slice(0, 5))) + '</span></div>').join('') || '<div class="soon">' + esc(T('recentEmpty')) + '</div>') +
      '</div>' +
      brOwnerCardHtml() +

      /* v10.368: فورم الإضافة بقى ورا زرار — مش حقل ظاهر دايمًا تحت القايمة */
      '<button class="btn ghost addmemopen" id="btnAddMemberOpen" type="button"><span>' + esc(T('addMemberBtn')) + '</span></button>' +
      '<div class="addmember" id="addMemberBox" hidden><input id="newMemberName" type="text" autocomplete="off" placeholder="' + esc(T('addMemberPh')) + '"><button class="btn ghost" id="btnAddMember" type="button"><span>' + esc(T('addMember')) + '</span></button></div>' +
      '<div class="admreqbox"><div class="admrow"><span class="admcount">' + esc(T('admRequests')) + ' \u00b7 ' + num((state.admin.requests || []).length) + '</span></div>' +
      ((state.admin.requests || []).length
        ? (state.admin.requests || []).map(r =>
          '<div class="reqrow"><div><b>' + esc(r.requestedName || r.employeeCode || T('memberNoName')) + (isReinstall(r) ? ' <i class="reinst">' + esc(T('reinstallBadge')) + '</i>' : '') + '</b><span>' + (r.employeeCode ? esc(T('joinEmpShort')) + ': ' + esc(r.employeeCode) + ' \u00b7 ' : '') + esc(deviceLabel(r)) + ' \u00b7 ' + esc(ago(r.createdAt)) + (empMatch(r) ? ' \u00b7 <i class="reinst">' + esc(T('joinEmpExists')) + '</i>' : '') + '</span></div>' +
          '<div class="reqbtns"><button type="button" class="okbtn" data-approve="' + esc(r.requestId) + '">' + esc(T('approve')) + '</button>' +
          '<button type="button" class="nobtn" data-reject="' + esc(r.requestId) + '">' + esc(T('reject')) + '</button></div></div>').join('')
        : '<div class="soon">' + esc(T('noRequests')) + '</div>') +
      '</div>' +
      (isOwnerNow() ? '<div class="admnamebox"><input id="teamNameIn" type="text" autocomplete="off" maxlength="60" value="' + esc(teamName()) + '" placeholder="' + esc(T('teamNamePh')) + '"><button class="btn ghost" id="btnTeamName" type="button"><span>' + esc(T('teamNameSave')) + '</span></button></div>' : '') +

      '<button class="btn ghost" id="btnActivity" type="button"><span>' + esc(T('admActivity')) + '</span></button>' +
      '<button class="btn ghost" id="btnAdminReqs" type="button"><span>' + esc(T('reqAdminTitle')) + '</span><span class="reqbadge" id="reqAdminBadge" hidden></span></button>' +
      (canExport() ? '<button class="btn ghost" id="btnAdmReports" type="button"><span>' + esc(T('admReports')) + '</span></button>' : '') +
      (canExport() && isOwnerNow() ? exportPersonalHtml() : '') +
      (canExport() ? '<button class="btn ghost" id="btnAdmExport" type="button"><span>' + esc(T('admExport')) + '</span></button>' : '') +
      (isOwnerNow() ? '<button class="btn ghost" id="btnAdmBackup" type="button"><span>' + esc(T('admBackup')) + '</span></button>' : '') +
      (isOwnerNow() ? '<button class="btn ghost" id="btnAdmErrors" type="button"><span>' + esc(T('admErrors')) + '</span></button>' : '') +
      (isOwnerNow() ? '<button class="btn ghost" id="btnAdmLogs" type="button"><span>' + esc(T('admLogs')) + '</span></button>' : '') +
      (isOwnerNow() ? '<button class="btn ghost" id="btnAdmNotifs" type="button"><span>' + esc(T('admNotifs')) + '</span></button>' : '') +
      '' +
      '<div class="admstat" id="admStat" hidden></div>' +
      '<div class="admcodebox" id="admCodeBox" hidden></div>';
  }

  const ACTIVITY_LABELS = {
    member_add: 'admActAdd', member_update: 'admActUpdate', member_delete: 'admActDelete',
    member_unclaim: 'admActUnclaim', device_delete: 'admActDeviceDelete',
    branch_delete: 'admActBranchDelete', branch_add: 'admActBranchAdd', branch_rename: 'admActBranchRename', branch_toggle: 'admActBranchToggle',
    request_approve: 'admActApprove', request_reject: 'admActReject',
    invite_create: 'admActInviteCreate', invite_revoke: 'admActInviteRevoke',
    team_code_change: 'admActCode', team_name_change: 'admActName',
    owner_modify_denied: 'admActOwnerDenied',
    head_claim: 'admActHeadClaim', head_claim_denied: 'admActHeadDenied',
    head_claim_reset: 'admActHeadReset', code_entry_failed: 'admActCodeFailed',
    member_move: 'admActMove', branch_create: 'admActBranchCreate', branch_update: 'admActBranchUpdate',
    /* v10.274: أنواع كانت بتطلع إنجليزي جوه الواجهة العربية */
    code_entry: 'admActCodeEntry', code_entry_ok: 'admActCodeEntry', code_entry_success: 'admActCodeEntry',
    device_unlink: 'admActUnclaim', pin_reset: 'admActPinReset', invite_created: 'admActInviteCreate',
    branch_created: 'admActBranchCreate', member_created: 'admActAdd', member_removed: 'admActDelete',
    /* v10.199: أنواع فعلية جاية من /admin/activity ومكانتش متغطية */
    member_suspend: 'admActSuspend', pin_set: 'admActPinSet', entry_state_pin_required: 'admActPinReq',
    login_ok: 'admActLoginOk', login_failed: 'admActLoginFail', device_auto_registered: 'admActAutoReg',
    device_rebind: 'admActRebind', record_edit: 'admActRecordEdit', model_approve: 'admActModelApprove',
    model_delete: 'admActModelDelete', catalog_models_put: 'admActCatalogPut', catalog_models_delete: 'admActCatalogDel',
    learning_delete: 'admActLearnDel', notification: 'admActNotif', data_quality_clear: 'admActDataClear',
    barcode_map_delete: 'admActMapDel', error_log_delete: 'admActErrDel', corrections_delete: 'admActCorrDel',
    /* v10.226: أحداث الطلبات والأجهزة والإشعارات */
    member_request_create: 'admActReqCreate', member_request_update: 'admActReqUpdate',
    member_request_seen: 'admActReqSeen', device_bind: 'admActDeviceBind', notifications_delete: 'admActNotifDel'
  };
  /* أي مفتاح جديد مالوش ترجمة يتعرض بنص مفهوم، مش خام */
  function actLabel(k) {
    /* v10.369: تطبيع المفتاح (حالة أحرف/شرطات) عشان مفيش إنجليزي خام وسط العربي */
    const raw = String(k || '').trim();
    const norm = raw.toLowerCase().replace(/[\s-]+/g, '_');
    const key = ACTIVITY_LABELS[raw] || ACTIVITY_LABELS[norm] || ACTIVITY_LABELS[norm.replace(/_ok$|_success$|_failed$/, '')];
    if (key) return T(key);
    try { if (window.__logEvent) window.__logEvent('act_label_missing', { k: norm.slice(0, 40) }); } catch (e) {}
    return T('admActOther');
  }
  /* v10.369: أكواد خام (br-… / dev-…) مش تنفع تتعرض للمستخدم */
  function cleanRawId(v) {
    const t = String(v || '').trim();
    if (!t) return '';
    if (/^(br|dev|demo)[-_]/i.test(t) || /^[0-9a-f]{8,}$/i.test(t)) return '';
    return t;
  }

  /* سجل الرفض: نحوّل سبب الرفض الإنجليزي لعربي مفهوم */
  const REASON_LABELS = {
    not_approved: 'admRNotApproved', not_approved_pull: 'admRNotApproved',
    not_approved_push: 'admRNotApproved', device_blocked: 'admRBlocked',
    rate_limited: 'admRRate', bad_team_code: 'admRBadCode', bad_admin_code: 'admRBadAdmin',
    missing_permission: 'admRNoPerm', unknown_device: 'admRUnknownDevice',
    owner_only: 'admROwnerOnly', code_claimed: 'admRCodeClaimed', bad_invite: 'admRBadInvite'
  };
  function reasonLabel(r) {
    const k = String(r || '').trim();
    if (!k) return '';
    const key = REASON_LABELS[k];
    if (key) return T(key);
    if (/^not_approved/.test(k)) return T('admRNotApproved');
    return T('admROther');
  }
  /* فلتر «أضاف عضوًا» بيجمع الإضافة المباشرة والموافقة على طلب انضمام */
  const ACTIVITY_FILTERS = { member_add: ['member_add', 'request_approve'] };
  /* الفلاتر الظاهرة = المهم للناس والأجهزة؛ أي نوع تاني بيظهر تحت «الكل» */
  const ACTIVITY_CHIPS = ['member_add', 'member_update', 'member_delete', 'member_unclaim', 'member_suspend',
    'device_delete', 'pin_set', 'login_failed', 'invite_create', 'branch_create', 'model_approve'];
  function actChanges(c) {
    if (!c) return '';
    const parts = [];
    const nameOf = (k) => {
      if (k === 'permissions.admin') return permLabel('admin');
      if (k.indexOf('permissions.') === 0) return permLabel(k.slice(12));
      if (k === 'role') return T('admRole');
      if (k === 'department') return T('approveDept');
      if (k === 'employeeCode') return T('joinEmpShort');
      if (k === 'badge') return T('admBadge');
      if (k === 'name') return T('admName');
      if (k === 'disabled') return T('admDisable');
      return k;
    };
    Object.keys(c).forEach((k) => {
      const ch = c[k] || {};
      let from = ch.from;
      let to = ch.to;
      /* الصلاحيات بترجع كأوبجكت كامل — نعرض اللي اتغيّر بس */
      if (k === 'permissions' && from && typeof from === 'object' && to && typeof to === 'object') {
        Object.keys(Object.assign({}, from, to)).forEach((pk) => {
          if (!!from[pk] !== !!to[pk]) parts.push(permLabel(pk) + ': ' + (from[pk] ? '✓' : '✗') + ' ← ' + (to[pk] ? '✓' : '✗'));
        });
        return;
      }
      if (typeof from === 'boolean' || typeof to === 'boolean') { from = from ? '✓' : '✗'; to = to ? '✓' : '✗'; }
      if (from === '' || from === null || from === undefined) from = '—';
      if (to === '' || to === null || to === undefined) to = '—';
      parts.push(nameOf(k) + ': ' + from + ' ← ' + to);
    });
    return parts.join(' · ');
  }
  let activityCache = [];
  let activityTotal = 0;
  let actCounts = null;
  let actScope = '';
  let actFilter = '';
  function actScopeDefault() { return isOwnerNow() ? 'owner' : 'team'; }
  /* v10.226: تابين — «نشاطي» للمالك بس (وبيتقدم من غير ما يتبني أصلاً لو مش مالك)
     و«نشاط الفريق». الفلترة على السيرفر بـ scope، والأرقام من counts. */
  function actScopeLabel(sc) {
    return T(sc === 'owner' ? 'actScopeMine' : 'actScopeTeam') +
      (actCounts && typeof actCounts[sc] === 'number' ? ' · ' + num(actCounts[sc]) : '');
  }
  function actPaintScopeTabs() {
    const o = document.querySelector('[data-scope="owner"]');
    if (o) o.textContent = actScopeLabel('owner');
    const t = document.querySelector('[data-scope="team"]');
    if (t) t.textContent = actScopeLabel('team');
  }
  /* v10.199: السيرفر بيرجّع آخر N حدث بس؛ لو طلبنا ١٠٠ بس الأحداث الأقدم
     (زي إضافة/حذف عضو) كانت بتختفي والفلتر يقول «مفيش نشاط» وهو موجود. */
  async function loadActivity(filter, scope) {
    const sc = scope || actScope || actScopeDefault();
    actScope = sc;
    actFilter = filter || '';
    try {
      const out = await adminCall('/admin/activity?scope=' + encodeURIComponent(sc) + '&limit=500');
      activityCache = (out && out.events) || [];
      activityTotal = (out && typeof out.count === 'number') ? out.count : activityCache.length;
      actCounts = (out && out.counts) || null;
      if (out && out.scope && out.scope !== sc) actScope = out.scope;
    } catch (e) { activityCache = []; activityTotal = 0; actCounts = null; adminStatus(adminErrMsg(e), true); }
    actPaintScopeTabs();
    const want = filter ? (ACTIVITY_FILTERS[filter] || [filter]) : null;
    const list = want ? activityCache.filter(ev => want.indexOf(ev.action) >= 0) : activityCache;
    const box = $('#activityList');
    if (!box) return;
    const teamView = actScope !== 'owner';
    box.innerHTML = list.length
      ? list.map(ev => '<div class="actev"><div class="actevmain">' +
          (ev.ownerActor || ev.actorRole === 'owner' ? '<span class="actown">' + esc(T('admActOwnerBadge')) + '</span>' : '') +
          '<b>' + esc(personName({ name: ev.actor || ev.actorName, nameEn: ev.actorNameEn }) || cleanRawId(ev.actorMemberId) || '—') + '</b> ' + esc(actLabel(ev.action)) +
          ((ev.targetName || cleanRawId(ev.targetMemberId)) ? ' · ' + esc(ev.targetName || cleanRawId(ev.targetMemberId)) : '') +
          '<span class="actevmeta">' + esc(ago(ev.ts)) +
          (teamView && (ev.actorCode || ev.actorRole) ? ' · ' + esc([ev.actorRole, ev.actorCode].filter(Boolean).join(' ')) : '') +
          (ev.changes ? ' — ' + esc(actChanges(ev.changes)) : '') + '</span></div></div>').join('')
        + (activityTotal > activityCache.length ? '<div class="soon">' + esc(T('admActOld').replace('{n}', activityCache.length)) + '</div>' : '')
      : '<div class="soon">' + esc(activityCache.length ? T('admActEmptyType') : T('admActEmpty')) + '</div>';
  }
  function activityHtml() {
    const actions = ACTIVITY_CHIPS;
    const sc = actScope || actScopeDefault();
    const tabs = isOwnerNow()
      ? '<div class="rolechips" id="actScopeTabs">' +
          '<button type="button" class="rolechip' + (sc === 'owner' ? ' on' : '') + '" data-scope="owner">' + esc(actScopeLabel('owner')) + '</button>' +
          '<button type="button" class="rolechip' + (sc === 'team' ? ' on' : '') + '" data-scope="team">' + esc(actScopeLabel('team')) + '</button>' +
        '</div>'
      : '<div class="admlabel">' + esc(T('actScopeTeam')) + '</div>';
    return '<button class="admback" id="admBack" type="button">' + esc(T('admBack')) + '</button>' +
      '<div class="admlabel">' + esc(T('admActivity')) + '</div>' +
      tabs +
      '<div class="actfil"><button type="button" class="rolechip on" data-act="">' + esc(T('admActAll')) + '</button>' +
      actions.map(k => '<button type="button" class="rolechip" data-act="' + k + '">' + esc(actLabel(k)) + '</button>').join('') + '</div>' +
      (isOwnerNow() ? '<button class="btn ghost danger" id="actClear" type="button"><span>' + esc(T('admActClear')) + '</span></button>' : '') +
      '<div id="activityList"><div class="adm-loading">' + esc(T('admSaving')) + '</div></div>' +
      '<div class="admstat" id="admStat" hidden></div>';
  }
  function wireActivity() {
    const back = $('#admBack');
    if (back) back.addEventListener('click', () => { state.admin.view = 'list'; renderAdmin(); });
    $$('#actScopeTabs [data-scope]').forEach(b => b.addEventListener('click', () => {
      $$('#actScopeTabs [data-scope]').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      loadActivity(actFilter, b.dataset.scope);
    }));
    $$('.actfil [data-act]').forEach(b => b.addEventListener('click', () => {
      $$('.actfil [data-act]').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
      loadActivity(b.dataset.act || '', actScope);
    }));
    const cl = $('#actClear');
    if (cl) cl.addEventListener('click', async () => {
      if (!window.confirm(T('admActClearAsk'))) return;
      try { await adminCall('/admin/activity/clear', { before: Date.now() }); toast(T('admActCleared')); loadActivity('', actScope); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    loadActivity('', actScope || actScopeDefault());
  }

  function memberEditorHtml(m) {
    const perms = m.permissions || {};
    const isSelf = !!(m.deviceId && m.deviceId === deviceId());
    const iAmOwner = amOwner();
    const sw = (key) => '<label class="sw' + (isSelf ? ' locked' : '') + '"><input type="checkbox" data-perm="' + key + '"' +
      (isSelf || perms[key] ? ' checked' : '') + (isSelf ? ' disabled' : '') + '>' +
      '<i></i><span>' + esc(permLabel(key)) + '</span></label>';
    const roleBtns = ['<button type="button" class="rolechip' + (!m.role ? ' on' : '') + '" data-role="">' + esc(T('admRoleNone')) + '</button>']
      .concat(ROLE_LABELS.map(k => {
        const label = T(k);
        return '<button type="button" class="rolechip' + (roleLabel(m.role) === label ? ' on' : '') + '" data-role="' + esc(label) + '">' + esc(label) + '</button>';
      })).join('');
    return '<button class="admback" id="admBack" type="button">' + esc(T('admBack')) + '</button>' +
      '<div class="admlabel">' + esc(T('admName')) + '</div>' +
      '<input id="admNameIn" type="text" autocomplete="off" value="' + esc(m.owner || m.name || '') + '" placeholder="' + esc(T('memberNoName')) + '">' +
      '<div class="admlabel">' + esc(T('admNameEn')) + '</div>' +
      '<input id="admNameEnIn" type="text" dir="ltr" autocomplete="off" value="' + esc(m.nameEn || translitName(m.owner || m.name || '')) + '" placeholder="' + esc(T('admNameEnPh')) + '">' +
      (BRANCHES_ON ? '' : '<button class="setbtn" id="btnInvite" type="button"><span>' + esc(T('inviteLink')) + '</span></button>') +
      '<div class="admstat" id="invBox" hidden></div>' +
      '<div class="admlabel">' + esc(T('admBadge')) + '</div>' +
      '<div class="soon">' + esc(T('admBadgeHint')) + '</div>' +
      '<input id="admBadgeIn" type="text" autocomplete="off" maxlength="30" value="' + esc(m.badge || '') + '" placeholder="' + esc(T('admBadgePh')) + '">' +
      '<div class="admlabel">' + esc(T('admRole')) + '</div>' +
      '<div class="rolechips">' + roleBtns + '</div>' +
      '<div class="admlabel">' + esc(T('admMembers')) + '</div>' +
      (!iAmOwner && (m.ownerMember || (m.permissions && m.permissions.admin))
        ? '<div class="soon">' + esc(T('admOwnerOnlyNote')) + '</div>'
        : '<div class="switches">' + permsList().concat(Object.keys(perms).filter(k => permsList().indexOf(k) < 0)).map(sw).join('') + '</div>') +
      (isSelf
        ? '<div class="soon">' + esc(T('selfPermsLocked')) + '</div>'
        : '<label class="sw danger"><input type="checkbox" id="admDisableSw"' + (m.disabled ? ' checked' : '') + '><i></i><span>' + esc(T('admDisable')) + '</span></label>') +
      (!isSelf && !(m.ownerMember && !iAmOwner) && !isLastManager(m) && canAdmin()
        ? '<div class="admdivider"></div><div class="admdel">' +
          (m.deviceId
            ? '<button class="btn ghost" id="admUnclaim" type="button"><span>' + esc(T('admUnlinkDevice')) + '</span></button>' +
              '<div class="soon">' + esc(T('admDeleteUnlinkFirst')) + '</div>'
            : '<button class="btn ghost danger" id="admDeleteMember" type="button"><span>' + esc(T('admDeleteMember')) + '</span></button>') +
          '</div>'
        : '') +
      '<div class="admstat" id="admStat" hidden></div>';
  }

  function renderAdminInto() {
    if (!canManage()) {
      const box = $('#adminBody');
      if (box) box.innerHTML = '';
      return;
    }
    if ($('#adminBody')) renderAdmin();
  }

  /* ================= لوحة المالك (تنظيم بالأقسام) ================= */
  const OWNER_TABS = ['overview', 'branches', 'members', 'reports', 'log', 'tools'];

  function ownerTab() {
    const t = state.ownerTab || localStorage.getItem('dl.ownerTab') || 'overview';
    return OWNER_TABS.indexOf(t) >= 0 ? t : 'overview';
  }

  function ownerInnerGet() {
    return state.ownerInner || localStorage.getItem('dl.ownerInner') || '';
  }

  function todayKey(d) {
    const x = d ? new Date(d) : new Date();
    return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  }

  function ownerStats() {
    const br = (state.branches || []).length;
    const mem = (state.admin.members || []).length;
    const dev = (state.admin.members || []).filter(m => m.deviceId).length;
    const tk = todayKey();
    const rec = (state.devices || []).filter(d => !d.deleted && todayKey(d.date || d.createdAt) === tk).length;
    return { br: br, mem: mem, dev: dev, rec: rec };
  }

  function ownerSegHtml() {
    const reqN = (state.admin.requests || []).length;
    const labels = { overview: 'ownOverview', branches: 'ownBranches', members: 'ownMembers', reports: 'ownReports', log: 'ownLog', tools: 'ownTools' };
    setTimeout(() => {
      try {
        const on = document.querySelector('#adminBody .oseg .on');
        if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest', inline: 'center' });
      } catch (e) {}
    }, 60);
    return '<div class="oseg">' + OWNER_TABS.map(t =>
      '<button type="button" class="' + (ownerTab() === t ? 'on' : '') + '" data-otab="' + t + '">' +
      esc(T(labels[t])) + (t === 'members' && reqN ? ' <b class="obadge">' + num(reqN) + '</b>' : '') + '</button>').join('') + '</div>';
  }

  function ownerOverviewHtml() {
    const st = ownerStats();
    const reqs = (state.admin.requests || []).slice(0, 3);
    const rep = state.todayReport;
    const repBad = rep && ((rep.readFail || 0) + (rep.readPartial || 0)) > 0;
    const needs = reqs.map(r => '<div class="row"><span class="pill warn">' + esc(T('ownReqPill')) + '</span><div class="txt"><b>' +
        esc(personName(r) || r.employeeCode || T('memberNoName')) + '</b><span>' + esc([brLabel(brName(r)), ago(r.createdAt)].filter(Boolean).join(' · ')) + '</span></div></div>').join('') +
      (Number(state.modelsNew || 0) > 0 ? '<div class="row"><span class="pill newm">' + esc(T('mdlNew')) + '</span><div class="txt"><b>' + esc(T('mdlNewCount', { n: num(state.modelsNew) })) + '</b><span>' + esc(T('mdlNewHint')) + '</span></div></div>' : '') +
      (repBad ? '<div class="row"><span class="pill">' + esc(T('ownRepPill')) + '</span><div class="txt"><b>' + esc(T('ownRepToday')) + '</b><span>' +
        esc(T('admRepLine', { s: num(rep.shots || 0), a: num(rep.readOk || 0), b: num(rep.readPartial || 0), c: num(rep.readFail || 0), d: num(rep.saves || 0), m: num(Math.round(Number(rep.avgMs) || 0)) })) + '</span></div></div>' : '');
    return '<div class="ocard" id="ownNeedsCard"><h3>' + esc(T('ownNeeds')) + '</h3><div id="ownNeeds">' + ownerNeedsHtml() + '</div></div>' +
      '<div class="ogrid">' +
        '<div class="ostat"><b>' + num(st.br) + '</b><span>' + esc(T('ownBranches')) + '</span></div>' +
        '<div class="ostat"><b>' + num(st.mem) + '</b><span>' + esc(T('ownMembers')) + '</span></div>' +
        '<div class="ostat"><b>' + num(st.dev) + '</b><span>' + esc(T('ownDevices')) + '</span></div>' +
        '<div class="ostat"><b>' + num(st.rec) + '</b><span>' + esc(T('ownRecordsToday')) + '</span></div>' +
      '</div>' +
      '<h4 class="osec">' + esc(T('ownActivity')) + '</h4><div class="ocard" id="ownAct"><div class="soon">' + esc(T('admSaving')) + '</div></div>' +
      '<h4 class="osec">' + esc(T('ownQuick')) + '</h4>' +
      '<div class="oacts"><button class="btn primary" id="ownAddBranch" type="button"><span>' + esc(T('brNewGo')) + '</span></button>' +
      '<button class="btn ghost" id="ownExport" type="button"><span>' + esc(T('admExport')) + '</span></button>' +
      '<button class="btn ghost" id="ownBackup" type="button"><span>' + esc(T('admBackup')) + '</span></button></div>' +
      exportPersonalHtml();
  }

  function ownerMembersHtml() {
    const inner = ownerInnerGet() === 'req' ? 'req' : 'list';
    const reqN = (state.admin.requests || []).length;
    const tabs = '<div class="oseg2">' +
      '<button type="button" data-oin="list" class="' + (inner === 'list' ? 'on' : '') + '">' + esc(T('ownMembersTab')) + '</button>' +
      '<button type="button" data-oin="req" class="' + (inner === 'req' ? 'on' : '') + '">' + esc(T('joinRequests')) + (reqN ? ' <b class="obadge">' + num(reqN) + '</b>' : '') + '</button></div>';
    if (inner === 'req') {
      const rows = (state.admin.requests || []).length
        ? (state.admin.requests || []).map(r => '<div class="reqrow"><div><b>' + esc(r.requestedName || r.employeeCode || T('memberNoName')) + '</b><span>' +
            esc([brLabel(brName(r)), r.employeeCode ? T('joinEmpShort') + ': ' + r.employeeCode : '', ago(r.createdAt)].filter(Boolean).join(' · ')) + '</span></div>' +
            '<div class="reqbtns"><button type="button" class="okbtn" data-approve="' + esc(r.requestId) + '">' + esc(T('approve')) + '</button>' +
            '<button type="button" class="nobtn" data-reject="' + esc(r.requestId) + '">' + esc(T('reject')) + '</button></div></div>').join('')
        : '<div class="soon">' + esc(T('noRequests')) + '</div>';
      return tabs + '<div class="admreqbox" style="margin-top:10px">' + rows + '</div>';
    }
    return tabs + membersListHtml() ;
  }

  function ownerPanelHtml() {
    const t = ownerTab();
    if (t === 'overview') return ownerOverviewHtml();
    if (t === 'branches') return brOwnerCardHtml();
    if (t === 'members') return ownerMembersHtml();
    if (t === 'reports') return reportsHtml();
    if (t === 'log') {
      const inner = ownerInnerGet() || 'activity';
      const tabs = '<div class="oseg2">' +
        [['activity', 'admActivity'], ['errors', 'admErrors'], ['logs', 'admLogs'], ['notifs', 'admNotifs']].map(([k, lbl]) =>
          '<button type="button" data-oin="' + k + '" class="' + (inner === k ? 'on' : '') + '">' + esc(T(lbl)) + '</button>').join('') + '</div>';
      if (inner === 'activity') return tabs + activityHtml();
      return tabs + genericListHtml(inner === 'errors' ? 'errors' : (inner === 'logs' ? 'logs' : 'notifs'));
    }
    // tools
    return '<div class="ocard"><h3>' + esc(T('ownTools')) + '</h3>' +
      '<button class="btn ghost" id="ownBackup2" type="button" style="width:100%;margin-bottom:8px"><span>' + esc(T('admBackup')) + '</span></button>' +
      '' +
      '<div class="mfield" style="margin-top:10px"><label>' + esc(T('admName')) + '</label><input id="ownTeamName" type="text" maxlength="60" value="' + esc(teamName()) + '"></div>' +
      '<button class="btn ghost" id="ownTeamNameSave" type="button" style="width:100%;margin-bottom:8px"><span>' + esc(T('teamNameSave')) + '</span></button>' +

      '<button class="btn ghost" id="ownLogNow" type="button" style="width:100%;margin-bottom:12px"><span>' + esc(T('logNow')) + '</span></button>' +
      '<div class="admlabel" style="margin-top:6px">' + esc(T('pvTitle')) + '</div>' +
      '<div class="soon" style="margin:0 0 8px">' + esc(T('pvNote')) + '</div>' +
      '<button class="btn ghost" id="pvDemoHead" type="button" style="width:100%;margin-bottom:8px"><span>' + esc(T('pvDemoHead')) + '</span></button>' +
      '<button class="btn ghost" id="pvDemoMember" type="button" style="width:100%;margin-bottom:8px"><span>' + esc(T('pvDemoMember')) + '</span></button>' +
      '<div class="mfield"><label>' + esc(T('pvRealLabel')) + '</label><select id="pvBranchSel">' + (state.branches || []).map(b => '<option value="' + esc(b.branchId || '') + '">' + esc(brLabel(brName(b))) + '</option>').join('') + '</select></div>' +
      '<button class="btn ghost" id="pvRealGo" type="button" style="width:100%"><span>' + esc(T('pvRealGo')) + '</span></button></div>';
  }

  async function loadOwnerActivity() {
    const box = $('#ownAct');
    if (!box) return;
    try {
      const out = await adminCall('/admin/activity?limit=3');
      const ev = (out && out.events) || [];
      box.innerHTML = ev.length ? ev.map(e => '<div class="row"><div class="txt"><b>' + esc(actLabel(e.action)) + '</b><span>' +
        esc([e.actorName || '', e.targetName || '', ago(e.ts)].filter(Boolean).join(' · ')) + '</span></div></div>').join('')
        : '<div class="soon">' + esc(T('admActEmpty')) + '</div>';
    } catch (e) { box.innerHTML = '<div class="soon">' + esc(adminErrMsg(e)) + '</div>'; }
  }

  async function loadTodayReport() {
    if (!isOwnerNow()) return;
    try {
      const txt = await adminRaw('/reports?day=' + todayKey());
      const d = JSON.parse(txt);
      const list = (d && d.reports) || [];
      state.todayReport = list[0] || null;
    } catch (e) { state.todayReport = null; }
  }

  function paintOwnerStats() {
    const st = ownerStats();
    const vals = [st.br, st.mem, st.dev, st.rec];
    $$('#adminBody .ostat b').forEach((el, i) => { if (i < vals.length) el.textContent = num(vals[i]); });
  }

  const NEED_ICONS = { errors: 'i-x', error: 'i-x', requests: 'i-users', join_request: 'i-users', reports: 'i-list', report_failed: 'i-list',
    branch: 'i-gear', branch_no_head: 'i-gear', suspended: 'i-x', suspended_member: 'i-x', nopin: 'i-check', no_pin: 'i-check', stale_backup: 'i-sheet' };

  /* v10.51: «محتاج تصرف» — شاشة واحدة، سطر لكل حاجة، بالأهمية، من غير تكرار */
  function ownerNeedsRows() {
    const rows = [];
    const members = state.admin.members || [];
    const branches = state.branches || [];
    const reqs = state.admin.requests || [];
    const rep = state.todayReport;
    const errs = state.errReports || [];
    const seen = Number(localStorage.getItem('dl.errSeenAt') || 0);
    const newErrs = errs.filter(r => (Number(r.ts || r.at || 0) || 0) > seen);

    if (newErrs.length) {
      const last = newErrs.reduce((a, b) => Math.max(a, Number(b.ts || b.at || 0) || 0), 0);
      rows.push({ key: 'errors', title: T('needErrors'), detail: arCount(newErrs.length, ['خطأ واحد جديد', 'خطأان جديدان', '{n} أخطاء جديدة', '{n} خطأ جديد'], 'new error', 'new errors') + (last ? ' · ' + ago(last) : '') });
    }
    if (reqs.length) {
      const oldest = reqs.reduce((a, b) => Math.min(a, Number(b.createdAt || 0) || Date.now()), Date.now());
      rows.push({ key: 'requests', title: T('needRequests'), detail: arCount(reqs.length, ['طلب واحد مستني', 'طلبان مستنيان', '{n} طلبات مستنية', '{n} طلبًا مستنيًا'], 'request', 'requests') + ' · ' + ago(oldest) });
    }
    if (rep && ((Number(rep.readFail) || 0) + (Number(rep.readPartial) || 0)) > 0) {
      rows.push({ key: 'reports', title: T('needReport'), detail: T('admRepLine', { s: num(rep.shots || 0), a: num(rep.readOk || 0), b: num(rep.readPartial || 0), c: num(rep.readFail || 0), d: num(rep.saves || 0), m: num(Math.round(Number(rep.avgMs) || 0)) }) });
    }
    const heads = {};
    members.forEach(m => { if (!m.ownerMember && isHeadMember(m)) heads[m.branchId || ''] = 1; });
    const noHead = branches.filter(b => !heads[b.branchId || '']).length;
    if (noHead) rows.push({ key: 'branches', title: T('needNoHead'), detail: arCount(noHead, ['فرع واحد من غير رئيس قسم', 'فرعان من غير رئيس قسم', '{n} فروع من غير رئيس قسم', '{n} فرعًا من غير رئيس قسم'], 'branch without a head', 'branches without a head') });
    const susp = members.filter(m => m.suspended === true || String(m.status || '') === 'suspended').length;
    if (susp) rows.push({ key: 'suspended', title: T('needSuspended'), detail: arCount(susp, ['عضو واحد موقوف', 'عضوان موقوفان', '{n} أعضاء موقوفين', '{n} عضوًا موقوفًا'], 'suspended member', 'suspended members') });
    const noPin = members.filter(m => m.pinSet === false && m.deviceId).length;
    if (noPin) rows.push({ key: 'members', title: T('needNoPin'), detail: arCount(noPin, ['عضو واحد لسه من غير رقم سري', 'عضوان من غير رقم سري', '{n} أعضاء من غير رقم سري', '{n} عضوًا من غير رقم سري'], 'member without a PIN', 'members without a PIN') });
    state.needsRows = rows;
    state.needsCount = rows.length;
    return rows;
  }

  function ownerNeedsHtml() {
    if (state.needsLoading && !(state.needsItems || []).length) return '<div class="soon">' + esc(T('admSaving')) + '</div>';
    if (state.needsItems) return ownerNeedsHtmlServer();
    const rows = ownerNeedsRows();
    if (!rows.length) return '<div class="soon" id="ownNeedsEmpty">' + esc(T('ownNeedsNone')) + '</div>';
    return rows.map(r => '<button type="button" class="needrow" data-need="' + esc(r.key) + '">' +
      '<span class="nicon"><svg width="16" height="16"><use href="#' + (NEED_ICONS[r.key] || 'i-bell') + '"/></svg></span>' +
      '<span class="ntext"><b>' + esc(r.title) + '</b><span class="nbody">' + esc(r.detail) + '</span></span>' +
      '<svg class="chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>').join('');
  }

  function ownerNeedsHtmlServer() {
    const items = state.needsItems || [];
    const seen = {};
    const rows = items.filter(it => {
      if (!it) return false;
      const k = String(it.kind || it.action && it.action.type || '');
      if (!k || seen[k]) return false;
      seen[k] = 1;
      return true;
    });
    state.needsRows = rows;
    state.needsCount = rows.length;
    if (!rows.length) return '<div class="soon" id="ownNeedsEmpty">' + esc(T('ownNeedsNone')) + '</div>';
    return rows.map(it => {
      const k = String(it.kind || (it.action && it.action.type) || '');
      const act = (it.action && it.action.type) || '';
      const sev = String(it.severity || '');
      return '<button type="button" class="needrow' + (sev === 'high' ? ' high' : '') + '" data-need="' + esc(k) + '" data-act="' + esc(act) + '" data-target="' + esc((it.action && it.action.targetId) || '') + '">' +
        '<span class="nicon"><svg width="16" height="16"><use href="#' + (NEED_ICONS[k] || 'i-bell') + '"/></svg></span>' +
        '<span class="ntext"><b>' + esc(it.title || kindLabel(k)) + '</b>' + (it.detail ? '<span class="nbody">' + esc(it.detail) + '</span>' : '') + '</span>' +
        '<svg class="chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>';
    }).join('');
  }

  function needOpenAct(act, target, kind) {
    const a = String(act || '');
    if (a === 'errors') { state.ownerTab = 'log'; state.ownerInner = 'errors'; try { localStorage.setItem('dl.errSeenAt', String(Date.now())); } catch (e) {} }
    else if (a === 'join_request') { state.ownerTab = 'members'; state.ownerInner = 'req'; }
    else if (a === 'report') { state.ownerTab = 'reports'; }
    else if (a === 'branch') { state.ownerTab = 'branches'; }
    else if (a === 'member' || a === 'members') { state.ownerTab = 'members'; state.ownerInner = 'list'; if (target) state.openMemberId = target; }
    else if (a === 'tools') { state.ownerTab = 'tools'; }
    else { needOpen(kind); return; }
    try { localStorage.setItem('dl.ownerTab', state.ownerTab); localStorage.setItem('dl.ownerInner', state.ownerInner || ''); } catch (e) {}
    renderAdmin();
    if (a === 'member' && target) { try { openMemberMenu(target); } catch (e) {} }
  }

  function needOpen(key) {
    if (key === 'errors') { state.ownerTab = 'log'; state.ownerInner = 'errors'; }
    else if (key === 'requests') { state.ownerTab = 'members'; state.ownerInner = 'req'; }
    else if (key === 'reports') { state.ownerTab = 'reports'; }
    else if (key === 'branches') { state.ownerTab = 'branches'; }
    else if (key === 'suspended' || key === 'members') { state.ownerTab = 'members'; state.ownerInner = 'list'; }
    try { localStorage.setItem('dl.ownerTab', state.ownerTab); localStorage.setItem('dl.ownerInner', state.ownerInner || ''); } catch (e) {}
    if (key === 'errors') { try { localStorage.setItem('dl.errSeenAt', String(Date.now())); } catch (e) {} }
    renderAdmin();
  }

  async function loadOverviewNeeds() {
    /* v10.53: السيرفر بيقول «محتاج تصرف» — والأرقام والعناوين منه */
    state.needsLoading = true;
    try {
      const out = await adminCall('/admin/needs-action');
      const items = (out && (out.items || out.needs)) || [];
      state.needsItems = Array.isArray(items) ? items : [];
      state.needsCount = state.needsItems.length;
    } catch (e) {
      state.needsItems = null;   /* فشل؟ نرجع للحساب المحلي */
    }
    state.needsLoading = false;
    paintOwnerNeeds();
    paintOwnerStats();
    if (state.needsItems) return;
    try {
      const jobs = [];
      if (!(state.admin.members || []).length) jobs.push(adminCall('/admin/members').then(o => { state.admin.members = (o && (o.members || o.items)) || []; }).catch(() => {}));
      if (!(state.branches || []).length) jobs.push(adminCall('/admin/branches').then(o => { state.branches = (o && o.branches) || []; }).catch(() => {}));
      jobs.push(adminCall('/admin/error-reports').then(o => {
        const l = (o && (o.items || o.reports || o.errors || o.rows)) || [];
        state.errReports = Array.isArray(l) ? l : [];
      }).catch(() => {}));
      await Promise.all(jobs);
    } catch (e) {}
    paintOwnerNeeds();
    paintOwnerStats();
  }

  function paintOwnerNeeds() {
    const box = $('#ownNeeds');
    if (!box) return;
    box.innerHTML = ownerNeedsHtml();
    $$('#ownNeeds [data-need]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.act) needOpenAct(b.dataset.act, b.dataset.target, b.dataset.need);
      else needOpen(b.dataset.need);
    }));
    const seg = document.querySelector('#adminBody [data-otab="overview"]');
    if (seg) {
      const old = seg.querySelector('.obadge');
      if (old) old.remove();
      if (state.needsCount) seg.insertAdjacentHTML('beforeend', ' <b class="obadge">' + num(state.needsCount) + '</b>');
    }
  }

  function wireOwnerPanel() {
    $$('#adminBody [data-otab]').forEach(b => b.addEventListener('click', () => {
      state.ownerTab = b.dataset.otab;
      try { localStorage.setItem('dl.ownerTab', state.ownerTab); } catch (e) {}
      renderAdmin();
    }));
    $$('#adminBody [data-oin]').forEach(b => b.addEventListener('click', () => {
      state.ownerInner = b.dataset.oin;
      try { localStorage.setItem('dl.ownerInner', state.ownerInner); } catch (e) {}
      renderAdmin();
    }));
    const t = ownerTab();
    if (t === 'overview') {
      loadOwnerActivity();
      /* الأرقام تتحدث في مكانها — ممنوع إعادة رسم كاملة (كانت بتعمل لوب) */
      if (!(state.branches || []).length) { loadBranchesOnly().catch(() => {}); }
      loadTodayReport().then(paintOwnerNeeds).catch(() => {});
      loadOverviewNeeds().catch(() => {});
      $$('#ownNeeds [data-need]').forEach(b => b.addEventListener('click', () => {
      if (b.dataset.act) needOpenAct(b.dataset.act, b.dataset.target, b.dataset.need);
      else needOpen(b.dataset.need);
    }));
      const ab = $('#ownAddBranch'); if (ab) ab.addEventListener('click', () => {
        state.ownerTab = 'branches';
        try { localStorage.setItem('dl.ownerTab', 'branches'); } catch (e) {}
        renderAdmin();
        setTimeout(() => {
          const inp = $('#brNewName');
          if (inp) { try { inp.scrollIntoView({ block: 'center' }); inp.focus(); } catch (e) {} }
        }, 220);
      });
      const ex = $('#ownExport'); if (ex) ex.addEventListener('click', serverExport);
      const bk = $('#ownBackup'); if (bk) bk.addEventListener('click', serverBackup);
    }
    if (t === 'branches') { try { wireBrOwner(); } catch (e) {} }
    if (t === 'members') {
      try { wireMembersList(); } catch (e) {}
      $$('#adminBody [data-approve]').forEach(b => b.addEventListener('click', () => approveRequest(b.dataset.approve)));
      $$('#adminBody [data-reject]').forEach(b => b.addEventListener('click', () => rejectRequest(b.dataset.reject)));
    }
    if (t === 'reports') wireReports();
    if (t === 'log') {
      const inner = ownerInnerGet() || 'activity';
      if (inner === 'activity') wireActivity(); else wireGeneric(inner === 'errors' ? 'errors' : (inner === 'logs' ? 'logs' : 'notifs'));
    }
    if (t === 'tools') {
      const b1 = $('#ownBackup2'); if (b1) b1.addEventListener('click', serverBackup);
      const b2 = $('#ownAdminCode'); if (b2) b2.addEventListener('click', focusAdminCode);
      const b3 = $('#ownTeamNameSave'); if (b3) b3.addEventListener('click', () => saveTeamName((($('#ownTeamName') || {}).value || '')));

      const b5 = $('#ownLogNow'); if (b5) b5.addEventListener('click', () => { sendLogNow(b5); });
      const pd = $('#pvDemoHead'); if (pd) pd.addEventListener('click', () => startPreview('demo', 'head', 'demo-branch', T('pvDemoBranch')));
      const pm = $('#pvDemoMember'); if (pm) pm.addEventListener('click', () => startPreview('demo', 'member', 'demo-branch', T('pvDemoBranch')));
      const pr = $('#pvRealGo'); if (pr) pr.addEventListener('click', () => {
        const sel = $('#pvBranchSel');
        const id = sel ? sel.value : '';
        const br = (state.branches || []).find(b => (b.branchId || '') === id);
        if (!id) { toast(T('pvPickBranch'), true); return; }
        startPreview('branch', 'head', id, (br && (br.name || br.branchId)) || id);
      });
    }
  }

  function renderAdmin() {
    const box = $('#adminBody');
    if (!box) return;
    if (!canAdmin() || needCodeNow()) {
      state.admin.needCode = needCodeNow();
      box.innerHTML = adminBodyHtml(state.admin.needCode);
      wireAdminLogin();
      if (state.admin.needCode) adminStatus(T('codeChangedAdmin'), true);
      return;
    }
    if (state.admin.approving) { box.innerHTML = approveProfileHtml(); wireApproveProfile(); return; }
    if (state.admin.view === 'member' && state.admin.current) {
      box.innerHTML = memberEditorHtml(state.admin.current);
      wireMemberEditor();
      return;
    }
    if (state.admin.view === 'reqs') { renderAdminReqs(); return; }
    if (state.admin.view === 'activity') {
      box.innerHTML = activityHtml();
      wireActivity();
      return;
    }
    if (state.admin.view === 'reports') {
      box.innerHTML = reportsHtml();
      wireReports();
      return;
    }
    if (state.admin.view === 'errors' || state.admin.view === 'logs' || state.admin.view === 'notifs') {
      box.innerHTML = genericListHtml(state.admin.view);
      wireGeneric(state.admin.view);
      return;
    }
    if (isOwnerNow()) {
      box.innerHTML = ownerSegHtml() + '<div class="opanel">' + ownerPanelHtml() + '</div>';
      wireOwnerPanel();
      return;
    }
    box.innerHTML = membersListHtml();
    wireMembersList();
  }

  function wireAdminLogin() {
    const alt = $('#admAltEnter');
    if (alt) alt.addEventListener('click', () => { try { openBrEnter(); } catch (e) {} });
    const btn = $('#admLoginBtn');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const v = (($('#admCodeIn') || {}).value || '').trim();
      if (!v) { adminStatus(T('admBadCode'), true); return; }
      localStorage.setItem('dl.adminCode', v);
      setAdminOk(true);
      adminStatus(T('admSaving'));
      try {
        const out = await adminCall('/admin/members');
        state.admin.needCode = false;
        try { localStorage.removeItem('dl.needCode'); } catch (e) {}
        state.admin.members = out.members || [];
        renderAdmin();
        try { await brLoadBranches(); } catch (e) {}
        await adminSelfProvision();
      } catch (e) {
        localStorage.removeItem('dl.adminCode');
        const el = $('#admStat');
        if (el) { el.hidden = false; el.className = 'admstat bad'; el.textContent = adminErrMsg(e); }
      }
    });
  }

  async function adminSelfProvision() {
    const me = deviceId();
    const name = (localStorage.getItem('dl.savedBy') || '').trim() || T('admOwnerDefault');
    const perms = { view: true, edit: true, export: true, addMembers: true, changeCode: true };
    try {
      /* v7: /admin/self-approve اتشال — المالك بيتعرف من كود الأدمن، والعضو من توكن جهازه */
      setMember({
        memberId: myMember() ? myMember().memberId : memberId,
        name: name,
        role: T('roleAdmin'),
        permissions: perms,
        at: Date.now()
      });
      setJoinPending(false);
      await adoptLocalRecords(myMember());
      await loadMembers(true);
      renderTeamScreen();
      toast(T('admLinked'));
      syncNow(null, null, true);
    } catch (e) {
      const el = $('#admStat');
      if (el) { el.hidden = false; el.className = 'admstat bad'; el.textContent = adminErrMsg(e); }
    }
  }

  async function loadMembers(silent) {
    if (!canAdmin() && !canAddMembers()) return;
    try {
      const scope = isOwnerNow() && state.admBranch ? String(state.admBranch) : '';
      const out = await adminCall('/admin/members' + (scope ? '?branch=' + encodeURIComponent(scope) : ''));
      state.admin.members = out.members || [];
      state.admin.membersScope = scope;
      /* v10.320: لو الفرع المحدد رجّع صفر أعضاء، ما نعرضش لوحة فاضية —
         بنجيب الكل ونقول للمستخدم إن الفلتر اتشال */
      if (scope && !state.admin.members.length) {
        try {
          const all = await adminCall('/admin/members');
          if (all && Array.isArray(all.members) && all.members.length) {
            state.admin.members = all.members;
            state.admin.membersScope = '';
            state.admBranch = '';
            try { adminStatus(T('admScopeCleared')); } catch (e2) {}
          }
        } catch (e2) {}
      }
      if (state.admin.view === 'member' && state.admin.current) {
        const fresh = state.admin.members.find(m => (state.admin.current.memberId && m.memberId === state.admin.current.memberId) || (state.admin.current.deviceId && m.deviceId === state.admin.current.deviceId));
        if (fresh) state.admin.current = fresh;
      }
      renderAdmin();
    } catch (e) {
      adminStatus(adminErrMsg(e), true);
      if (!silent) toast(adminErrMsg(e), true);
    }
  }

  function isLastManager(m) {
    if (adminCode()) return false;
    const has = (x) => !!(x.permissions && x.permissions.addMembers);
    if (!has(m)) return false;
    return (state.admin.members || []).filter(has).length <= 1;
  }

  async function deleteMember(memberId, name) {
    if (!memberId) return;
    const m = (state.admin.members || []).find(x => x.memberId === memberId) || {};
    if (m.deviceId && m.deviceId === deviceId()) { adminStatus(T('admDeleteSelf'), true); return; }
    if (isLastManager(m)) { adminStatus(T('admLastAdmin'), true); return; }
    const recs = Number(m.records || 0);
    const ask = recs ? T('admDeleteAskN', { n: name || T('memberNoName'), r: num(recs) }) : T('admDeleteAsk', { n: name || T('memberNoName') });
    if (!window.confirm(m.deviceId ? (ask + '\n' + T('admDeleteUnlinkFirst')) : ask)) return;
    adminStatus(T('admSaving'));
    try {
      if (m.deviceId) {
        try { await adminCall('/admin/member/unclaim', { memberId: memberId }); }
        catch (e2) { if (!/unknown_member|404/.test((e2 && e2.message) || '')) throw e2; }
      }
      await adminCall('/admin/members/delete', { memberId: memberId });
    } catch (e) {
      const c = (e && (e.message || '')) || '';
      if (/claimed|already_claimed/.test(c)) {
        /* v10.246: الجهاز لسه مربوط — الرسالة فيها زرار فصل الجهاز */
        const el = $('#admStat');
        if (el) {
          el.hidden = false;
          el.className = 'admstat bad';
          el.innerHTML = '<div>' + esc(T('admDeleteClaimed')) + '</div>' +
            '<button class="btn ghost" type="button" id="admUnlinkNow" style="margin-top:8px"><span>' + esc(T('admUnlinkDevice')) + '</span></button>';
          const ub = $('#admUnlinkNow');
          if (ub) ub.addEventListener('click', async () => {
            ub.disabled = true;
            try {
              await adminCall('/admin/member/unclaim', { memberId: memberId });
              toast(T('admUnlinked'));
              await adminCall('/admin/members/delete', { memberId: memberId });
              await loadMembers(true);
            } catch (e2) { adminStatus(adminErrMsg(e2), true); }
            finally { if (ub) ub.disabled = false; }
          });
        }
        return;
      }
      if (!/unknown_member|404/.test(c)) { adminStatus(adminErrMsg(e), true); return; }
    }
    state.admin.members = (state.admin.members || []).filter(x => x.memberId !== memberId);
    setMembersCache(state.admin.members.map(x => ({ deviceId: x.deviceId, memberId: x.memberId, owner: x.owner, name: x.owner, claimed: !!x.deviceId })));
    try { await loadMembers(true); } catch (e2) {}
    renderAdmin();
    adminStatusOrToast(T('memberDeleted', { n: name || T('memberNoName') }));
  }

  function openMemberMenu(memberId) {
    const m = (state.admin.members || []).find(x => x.memberId === memberId);
    const sheet = $('#memberMenu');
    if (!m || !sheet) return;
    state.admin.menuId = memberId;
    $('#mmTitle').textContent = m.owner || m.name || T('memberNoName');
    const acts = [];
    acts.push('<button class="btn ghost" id="mmOpen" type="button"><span>' + esc(T('admOpenProfile')) + '</span></button>');
    if (m.claimed && m.deviceId && !(m.ownerMember && !adminCode())) acts.push('<button class="btn ghost" id="mmUnclaim" type="button"><span>' + esc(T('unclaim')) + '</span></button>');
    if (isOwnerNow() && (state.branches || []).length && !m.ownerMember) acts.push('<button class="btn ghost" id="mmMove" type="button"><span>' + esc(T('brMove')) + '</span></button>');
    if (isOwnerNow() && m.isHead && m.deviceId) acts.push('<button class="btn ghost" id="mmResetClaim" type="button"><span>' + esc(T('brResetClaim')) + '</span></button>');
    if (canAdmin() && m.memberId && !(myMember() && m.memberId === myMember().memberId)) acts.push('<button class="btn ghost" id="mmResetPin" type="button"><span>' + esc(T('pinReset')) + '</span></button>');
    if (isOwnerNow() && m.deviceId) acts.push('<button class="btn ghost danger" id="mmDevDel" type="button"><span>' + esc(T('admDevDelete')) + '</span></button>');
    /* v10.323: عضو مربوط بجهاز مايتحذفش من هنا (السيرفر بيرد 409) — بنقولها صريح
       ونوجّه لفصل الجهاز بدل ما نبعته لخطأ خام */
    const canDelete = !(m.ownerMember && !adminCode()) && m.deviceId !== deviceId() && !isLastManager(m);
    if (canDelete && !m.deviceId) acts.push('<button class="btn ghost danger" id="mmDelete" type="button"><span>' + esc(T('admDelete')) + '</span></button>');
    if (canDelete && m.deviceId) acts.push('<div class="soon">' + esc(T('admDeleteUnlinkFirst')) + '</div>');
    $('#mmActions').innerHTML = acts.join('');
    sheet.hidden = false;
    ensureSheetClose();
    lockBody(true);
    $('#mmOpen').addEventListener('click', () => { closeMemberMenu(); openProfile(memberId); });
    const un = $('#mmUnclaim');
    if (un) un.addEventListener('click', () => { closeMemberMenu(); unclaimMember(m.memberId); });
    const rp = $('#mmResetPin');
    if (rp) rp.addEventListener('click', async () => {
      closeMemberMenu();
      try { await adminCall('/admin/members/reset-pin', { memberId: m.memberId }); toast(T('pinResetDone', { n: m.name || m.owner || '' })); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    const mv = $('#mmMove');
    if (mv) mv.addEventListener('click', async () => {
      closeMemberMenu();
      const list = (state.branches || []).map((b, i) => (i + 1) + ') ' + brLabel(brName(b))).join('\n');
      const pick = window.prompt(T('brMoveAsk') + '\n' + list, '');
      if (pick === null) return;
      const br = (state.branches || [])[Number(String(pick).trim()) - 1];
      if (!br) { toast(T('brMoveBad'), true); return; }
      try { await adminCall('/admin/members/move', { memberId: m.memberId, branchId: br.branchId }); toast(T('brMoved')); await loadMembers(true); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    const dd = $('#mmDevDel');
    if (dd) dd.addEventListener('click', async () => {
      closeMemberMenu();
      if (!window.confirm(T('admDevDeleteAsk'))) return;
      try { await adminCall('/admin/device/delete', { deviceId: m.deviceId, keepRecords: true }); toast(T('admDevDeleted')); await loadMembers(true); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    const rc = $('#mmResetClaim');
    if (rc) rc.addEventListener('click', async () => {
      closeMemberMenu();
      if (!window.confirm(T('brResetClaimAsk'))) return;
      try { await adminCall('/admin/members/head/reset-claim', { memberId: m.memberId }); toast(T('brClaimReset')); await loadMembers(true); }
      catch (e) { toast(adminErrMsg(e), true); }
    });
    const de = $('#mmDelete');
    if (de) de.addEventListener('click', async () => { closeMemberMenu(); await deleteMember(m.memberId, m.owner || m.name || ''); if (!(state.admin.members || []).some(x => x.memberId === m.memberId)) { state.admin.view = 'list'; state.admin.current = null; renderAdmin(); } });
  }

  function closeMemberMenu() {
    const sheet = $('#memberMenu');
    if (sheet) sheet.hidden = true;
    lockBody(false);
  }

  function openProfile(memberId) {
    const m = (state.admin.members || []).find(x => x.memberId === memberId);
    if (!m) return;
    state.admin.current = m;
    state.admin.view = 'member';
    renderAdmin();
  }

  /* ربط سطور الأعضاء — بيتنادى بعد كل رسم (بما فيه البحث) */
  function wireMemberRows() {
    $$('#adminBody .mrow').forEach(row => {
      if (row.dataset.wired === '1') return;
      row.dataset.wired = '1';
      row.addEventListener('click', () => {
        const mid = row.dataset.mid || '';
        const dev = row.dataset.dev || '';
        state.admin.current = (state.admin.members || []).find(m => (mid && m.memberId === mid) || (dev && m.deviceId === dev)) || null;
        state.admin.view = 'member';
        renderAdmin();
      });
    });
    $$('#adminBody .mdots').forEach(b => {
      if (b.dataset.wired === '1') return;
      b.dataset.wired = '1';
      b.addEventListener('click', (ev) => {
        ev.stopPropagation();
        openMemberMenu(b.dataset.menu || '');
      });
    });
  }

  function wireMembersList() {
    try { wireBrOwner(); } catch (e) {}
    const flt = $('#admBranchFilter');
    if (flt) flt.addEventListener('change', () => { state.admBranch = flt.value || ''; loadMembers(true); });
    const ms = $('#memSearch');
    if (ms) {
      let tmr = 0;
      ms.addEventListener('input', () => {
        state.memQuery = ms.value || '';
        clearTimeout(tmr);
        tmr = setTimeout(() => {
          const wrap = $('#memListWrap');
          if (wrap) { wrap.innerHTML = membersGroupedHtml((state.admin.members || []).slice()); wireMemberRows(); }
        }, 120);
      });
    }
    const tn = $('#btnTeamName');
    if (tn) tn.addEventListener('click', () => saveTeamName((($('#teamNameIn') || {}).value || '')));
    const relog = $('#admRelogin');
    if (relog) relog.addEventListener('click', () => {
      localStorage.removeItem('dl.adminCode');
      setAdminOk(false);
      state.admin.members = [];
      state.admin.requests = [];
      state.admin.view = 'list';
      state.admin.current = null;
      renderAdmin();
      setTimeout(() => { const i = $('#admCodeIn'); if (i) i.focus(); }, 150);
    });

    wireMemberRows();
    const rf = $('#admRefresh');
    if (rf) rf.addEventListener('click', () => loadMembers());
    $$('#adminBody .mdel').forEach(b => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      ev.preventDefault();
      deleteMember(b.dataset.del, b.dataset.delname);
    }));
    const addBtn = $('#btnAddMember');
    if (addBtn) addBtn.addEventListener('click', addMember);
    const addOpen = $('#btnAddMemberOpen');
    if (addOpen) addOpen.addEventListener('click', () => {
      const box = $('#addMemberBox');
      if (!box) return;
      box.hidden = !box.hidden;
      if (!box.hidden) { const i = $('#newMemberName'); if (i) setTimeout(() => { try { i.focus(); } catch (e) {} }, 60); }
    });
    const btnReqs = $('#btnAdminReqs');
    if (btnReqs) btnReqs.addEventListener('click', () => { state.admin.view = 'reqs'; renderAdmin(); });
    const btnAct = $('#btnActivity');
    if (btnAct) btnAct.addEventListener('click', () => { state.admin.view = 'activity'; renderAdmin(); });
    const btnRep = $('#btnAdmReports');
    if (btnRep) btnRep.addEventListener('click', () => { state.admin.view = 'reports'; renderAdmin(); });
    const btnExp = $('#btnAdmExport');
    if (btnExp) btnExp.addEventListener('click', serverExport);
    const bk = $('#btnAdmBackup'); if (bk) bk.addEventListener('click', serverBackup);
    const eB = $('#btnAdmErrors'); if (eB) eB.addEventListener('click', () => { state.admin.view = 'errors'; renderAdmin(); });
    const lB = $('#btnAdmLogs'); if (lB) lB.addEventListener('click', () => { state.admin.view = 'logs'; renderAdmin(); });
    const nB = $('#btnAdmNotifs'); if (nB) nB.addEventListener('click', () => { state.admin.view = 'notifs'; renderAdmin(); });
    $$('#adminBody [data-approve]').forEach(b => b.addEventListener('click', () => approveRequest(b.dataset.approve)));
    $$('#adminBody [data-reject]').forEach(b => b.addEventListener('click', () => rejectRequest(b.dataset.reject)));
    $$('#adminBody .mdots').forEach(b => b.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openMemberMenu(b.dataset.menu);
    }));
  }

  function isReinstall(r) {
    if (r && r.reinstall === true) return true;
    if (r && r.nameExists && r.linkedTo && r.linkedTo !== r.deviceId) return true;
    const n = String((r && r.requestedName) || '').trim().toLowerCase();
    if (!n) return false;
    return (state.admin.members || []).some(m => String(m.name || '').trim().toLowerCase() === n && m.claimed);
  }

  function deviceLabel(r) {
    const info = r.deviceInfo;
    if (!info) return r.deviceId || '';
    if (typeof info === 'string') return info;
    const bits = [info.model, info.os, info.app].filter(Boolean);
    return bits.join(' · ') || r.deviceId || '';
  }

  /* قسم «الطلبات» جوه تبويب الفريق نفسه */
  function teamReqHtml() {
    const list = state.admin.requests || [];
    const rows = list.length
      ? list.map(r =>
        '<div class="reqrow"><div><b>' + esc(r.requestedName || T('memberNoName')) + (isReinstall(r) ? ' <i class="reinst">' + esc(T('reinstallBadge')) + '</i>' : '') + '</b>' +
        '<span>' + esc(deviceLabel(r)) + ' \u00b7 ' + esc(ago(r.createdAt)) + '</span></div>' +
        '<div class="reqbtns"><button type="button" class="okbtn" data-approve="' + esc(r.requestId) + '">' + esc(T('approve')) + '</button>' +
        '<button type="button" class="nobtn" data-reject="' + esc(r.requestId) + '">' + esc(T('reject')) + '</button></div></div>').join('')
      : '<div class="soon">' + esc(T('noRequests')) + '</div>';
    return '<div class="card admreqbox" id="teamReqBox"><div class="card-title">' + esc(T('admRequests')) + ' \u00b7 ' + num(list.length) + '</div>' + rows + '</div>';
  }

  function renderTeamRequests() {
    const host = $('#teamScreenBody');
    try { wireTeamSwipe(); } catch (e) {}
    if (!host || !canAdmin()) return;
    const old = $('#teamReqBox');
    if (old) old.outerHTML = teamReqHtml();
    else host.insertAdjacentHTML('beforeend', teamReqHtml());
    const box = $('#teamReqBox');
    if (!box) return;
    box.querySelectorAll('[data-approve]').forEach(b => b.addEventListener('click', () => approveRequest(b.dataset.approve)));
    box.querySelectorAll('[data-reject]').forEach(b => b.addEventListener('click', () => rejectRequest(b.dataset.reject)));
  }

  async function loadRequests(quiet) {
    if (!canAdmin() && !canAddMembers()) { updateReqBadge(0); return; }
    try {
      /* v10.241: طلبات الانضمام ليها مسارها (/admin/join-requests)، و/admin/requests لطلبات الأعضاء */
      let data = null;
      try { data = await adminCall('/admin/join-requests'); }
      catch (e1) {
        try { data = await adminCall('/admin/requests?view=join'); }
        catch (e2) { data = await adminCall('/admin/requests'); }
      }
      state.admin.requests = Array.isArray(data) ? data : ((data && (data.requests || data.items)) || []);
    } catch (e) { state.admin.requests = []; }
    const n = (state.admin.requests || []).length;
    try { refreshReqCounts(); } catch (e) { updateReqBadge(n); }
    if (n && !quiet) notifyNewRequests(n);
    if (canAdmin() && !state.admin.approving && !state.admin.current) renderAdmin();
    else if (!canAdmin() && canAddMembers()) {
      const box = $('#amReqList');
      if (box) {
        const rows = (state.admin.requests || []).length
          ? state.admin.requests.map(r => '<div class="reqrow"><div><b>' + esc(r.requestedName || r.employeeCode || T('memberNoName')) + '</b><span>' +
              (r.employeeCode ? esc(T('joinEmpShort')) + ': ' + esc(r.employeeCode) + ' \u00b7 ' : '') + esc(ago(r.createdAt)) + '</span></div>' +
              '<div class="reqbtns"><button type="button" class="okbtn" data-amapprove="' + esc(r.requestId) + '">' + esc(T('approve')) + '</button>' +
              '<button type="button" class="nobtn" data-amreject="' + esc(r.requestId) + '">' + esc(T('reject')) + '</button></div></div>').join('')
          : '<div class="soon">' + esc(T('noRequests')) + '</div>';
        box.innerHTML = rows;
        wireAddMembersBlock();
      }
    }
  }

  /* v10.516: رقم واحد للطلبات المفتوحة من الاتنين endpoints — الشارة والعنوان بيقروا منه.
     قبل كده الشارة كانت بتعدّ طلبات الانضمام بس والعنوان بيعدّ الاتنين، فكانوا بيتناقضوا. */
  async function refreshReqCounts() {
    const joinN = (state.admin.requests || []).length;
    let mOpen = 0;
    try {
      const d = await reqCallAny(['/admin/requests?limit=1', '/requests']);
      if (d && d.counts) {
        mOpen = Number(d.counts.new || 0) + Number(d.counts.seen || 0);
        state.reqCounts = d.counts;
      } else if (Array.isArray(d)) {
        mOpen = d.filter((r) => !r.status || r.status === 'new' || r.status === 'seen').length;
      } else if (d && Array.isArray(d.requests)) {
        mOpen = d.requests.filter((r) => !r.status || r.status === 'new' || r.status === 'seen').length;
      }
    } catch (e) { mOpen = Number(state.reqOpenMember || 0); }
    state.reqOpenMember = mOpen;
    state.reqOpen = joinN + mOpen;
    updateReqBadge(state.reqOpen);
    return state.reqOpen;
  }

  /* شارة عدد الطلبات على تاب الفريق + شارة أيقونة التطبيق */
  function updateReqBadge(n) {
    if (!canAdmin()) n = 0;
    const tab = document.querySelector('.tab[data-tab="team"]');
    if (tab) {
      let b = tab.querySelector('.reqbadge');
      if (!n) { if (b) b.remove(); }
      else {
        if (!b) { b = document.createElement('i'); b.className = 'reqbadge'; tab.appendChild(b); }
        b.textContent = n > 9 ? '9+' : String(n);
      }
    }
    try { if (navigator.setAppBadge) { if (n) navigator.setAppBadge(n); else navigator.clearAppBadge(); } } catch (e) {}
  }

  /* إشعار نظام لما يوصل طلب جديد والتطبيق مفتوح */
  let lastReqCount = 0, lastReqNotify = 0;
  function notifyNewRequests(n) {
    const first = lastReqCount === 0;
    lastReqCount = n;
    if (first) return;
    if (n <= lastReqCount && n === lastReqCount) return;
    if (Date.now() - lastReqNotify < 60000) return;
    lastReqNotify = Date.now();
    try {
      if (window.Notification && Notification.permission === 'granted') {
        const top = (state.admin.requests || [])[0] || {};
        const nm = top.requestedName || '';
        new Notification(T('reqNotifTitle'), { body: nm ? T('reqNotifBody', { n: n, name: nm }) : T('reqNotifBodyNoName', { n: n }), tag: 'dl-req' });
      }
    } catch (e) {}
  }

  /* على آيفون: الإشعارات مش بتشتغل غير بعد التثبيت على الشاشة الرئيسية — نوضّح البديل */
  function isIosWeb() {
    const ua = navigator.userAgent || '';
    const ios = /iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    return ios && !(navigator.standalone === true);
  }
  let notifNoteShown = false;
  function askNotifPerm() {
    try {
      if (isIosWeb() && !window.matchMedia('(display-mode: standalone)').matches) {
        if (!notifNoteShown) { notifNoteShown = true; showHint(T('reqNotifIos'), 'info'); }
        return;
      }
      if (window.Notification && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    } catch (e) {}
  }

  /* تحديث تلقائي: ٣٠ ثانية على شاشة الفريق، ٥ دقايق في أي مكان تاني */
  let reqTimer = null;
  /* ===== دعوة برابط: /#/join?t=... ===== */
  function inviteToken() {
    let tok = '';
    try {
      const q = new URLSearchParams(location.search || '');
      tok = (q.get('invite') || '').trim();
    } catch (e) {}
    if (!tok) {
      const m = /#\/join\?t=([A-Za-z0-9._-]+)/.exec(location.hash || '');
      tok = m ? m[1] : '';
    }
    return /^[A-Za-z0-9._-]{6,200}$/.test(tok) ? tok : '';
  }
  /* ننضّف العنوان بعد قراءة التوكن — الريفريش مايعملش طلب تاني */
  function cleanInviteUrl() {
    try {
      const url = new URL(location.href);
      let changed = false;
      if (url.searchParams.has('invite')) { url.searchParams.delete('invite'); changed = true; }
      if (/^#\/join/.test(url.hash)) { url.hash = ''; changed = true; }
      if (changed) history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
    } catch (e) {}
  }
  function openInviteJoin() {
    const tok = inviteToken();
    if (!tok) return false;
    const box = $('#inviteJoin');
    if (!box) return false;
    box.hidden = false;
    state.inviteToken = tok;
    cleanInviteUrl();
    const go = $('#invGo');
    if (go) go.addEventListener('click', async () => {
      const inp = $('#invEmp');
      const code = ((inp && inp.value) || '').trim().toUpperCase();
      const st = $('#invStat');
      const say = (msg, bad) => { if (st) { st.hidden = false; st.textContent = msg; st.className = 'admstat' + (bad ? ' bad' : ''); } };
      if (!/^[A-Z0-9_-]{2,20}$/.test(code)) { say(T('joinEmpBad'), true); return; }
      say(T('joinSending'));
      try {
        const cfg = syncCfg();
        const ctrl = ('AbortController' in window) ? new AbortController() : null;
        const tmo = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch (e) {} }, 15000) : null;
        const res = await fetch(SYNC_BASE + '/team/request', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal: ctrl ? ctrl.signal : undefined,
          body: JSON.stringify({ inviteToken: tok, teamCode: cfg.code || '', employeeCode: code, deviceId: cfg.deviceId, deviceInfo: deviceInfo(), deviceToken: deviceToken() })
        });
        if (tmo) clearTimeout(tmo);
        let data = null; try { data = await res.json(); } catch (e) {}
        if (res.ok) { say(T('inviteSent')); setJoinPending(true); return; }
        const err = (data && data.error) || '';
        if (err === 'invite_expired') say(T('inviteExpired'), true);
        else if (err === 'invite_used') say(T('inviteUsed'), true);
        else if (err === 'invite_revoked') say(T('inviteRevokedErr'), true);
        else if (err === 'invite_invalid' || err === 'bad_invite') say(T('inviteInvalid'), true);
        else if (err === 'employee_code_mismatch') say(T('inviteCodeMismatch'), true);
        else if (err === 'bad_employee_code') say(T('joinEmpBad'), true);
        else say(T('syncFailFriendly'), true);
      } catch (e) { try { dlog('inv_fail', { msg: String((e && e.message) || e).slice(0, 60) }); } catch (e2) {} say(T('syncFailFriendly'), true); }
    });
    return true;
  }

  function scheduleReqPoll() {
    if (reqTimer) clearInterval(reqTimer);
    if (!canAdmin()) return;
    const onTeam = !$('#screen-team').hidden;
    reqTimer = setInterval(() => { if (!document.hidden) loadRequests(true); }, onTeam ? 30000 : 300000);
  }

  function empMatch(req) {
    if (!req) return null;
    if (req.matchedMemberId) {
      return (state.admin.members || []).find(m => m.memberId === req.matchedMemberId) || { memberId: req.matchedMemberId };
    }
    const code = String(req.employeeCode || '').trim().toUpperCase();
    if (!code) return null;
    return (state.admin.members || []).find(m => String(m.employeeCode || '').trim().toUpperCase() === code) || null;
  }

  function approveRequest(requestId) {
    const req = (state.admin.requests || []).find(r => r.requestId === requestId) || {};
    state.admin.approving = req;
    state.admin.approvePerms = { view: true, edit: true, export: false, addMembers: false, changeCode: false };
    renderAdmin();
  }

  function approveProfileHtml() {
    const req = state.admin.approving || {};
    const perms = state.admin.approvePerms || {};
    const free = (state.admin.members || []).filter(m => !m.claimed).map(m => m.name).filter(Boolean);
    const sw = (k) => '<label class="sw"><input type="checkbox" data-approveperm="' + k + '"' + (perms[k] ? ' checked' : '') + '><i></i><span>' + esc(T(PERM_LABEL[k])) + '</span></label>';
    const roles = ['', T('roleMember'), T('roleLeader'), T('roleAdmin')];
    const dr = state.admin.approveDraft || {};
    const val = (k, fallback) => (dr[k] !== undefined ? dr[k] : fallback);
    return '<button class="admback" id="approveBack" type="button">' + esc(T('admBack')) + '</button>' +
      '<div class="admlabel">' + esc(T('approveProfile')) + '</div>' +
      '<input id="approveName" type="text" list="preNames" value="' + esc(val('name', req.requestedName || '')) + '" placeholder="' + esc(T('approveName')) + '">' +
      '<input id="approveEmp" type="text" autocomplete="off" value="' + esc(val('employeeCode', req.employeeCode || '')) + '" placeholder="' + esc(T('joinEmpPh')) + '">' +
      '<input id="approveDept" type="text" autocomplete="off" value="' + esc(val('department', req.department || '')) + '" placeholder="' + esc(T('approveDept')) + '">' +
      '<datalist id="preNames">' + free.map(n => '<option value="' + esc(n) + '"></option>').join('') + '</datalist>' +
      (isReinstall(req) ? '<div class="soon">' + esc(T('reinstallNote')) + (req.linkedTo ? ' (' + esc(String(req.linkedTo)) + ')' : '') + '</div>' : '') +
      '<div class="admlabel">' + esc(T('admRole')) + '</div>' +
      '<div class="rolechips">' + roles.map(r => '<button type="button" class="rolechip' + ((state.admin.approveRole || '') === r ? ' on' : '') + '" data-approverole="' + esc(r) + '">' + esc(r || T('admRoleNone')) + '</button>').join('') + '</div>' +
      '<div class="admlabel">' + esc(T('admMembers')) + '</div>' +
      '<div class="switches">' + permsList().map(sw).join('') + '</div>' +
      '<div class="admstat" id="admStat" hidden></div>' +
      '<button class="btn primary" id="approveConfirm" type="button"><span>' + esc(T('approveConfirm')) + '</span></button>';
  }

  function wireInviteButton() {
    const btn = $('#btnInvite');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      const m = state.admin.current || {};
      const box = $('#invBox');
      const say = (msg, bad) => { if (box) { box.hidden = false; box.textContent = msg; box.className = 'admstat' + (bad ? ' bad' : ''); } };
      say(T('admSaving'));
      try {
        const res = await adminCall('/admin/invites', { memberId: m.memberId });
        const tok = (res && (res.token || (res.invite && res.invite.token))) || '';
        state.inviteId = (res && (res.inviteId || (res.invite && res.invite.inviteId))) || '';
        const full = inviteLinkFrom(res);
        if (!full) { say(T('brInviteNotReady'), true); return; }
        if (box) {
          box.hidden = false;
          box.className = 'admstat';
          box.innerHTML = '<div class="invqrwrap"><canvas id="invQR" width="180" height="180"></canvas></div>' +
            '<div class="invurl">' + esc(full) + '</div>' +
            '<button class="setbtn" id="invCopy" type="button"><span>' + esc(T('inviteCopy')) + '</span></button> ' +
            '<button class="setbtn" id="invRevoke" type="button"><span>' + esc(T('inviteRevoke')) + '</span></button>';
          try { const cv = $('#invQR'); if (cv && window.QR) window.QR.toCanvas(cv, full, { scale: 4, ecc: 'M', quiet: 3, light: '#ffffff', dark: '#0A0E12' }); } catch (e) {}
          const c = $('#invCopy');
          if (c) c.addEventListener('click', async () => {
            try { await navigator.clipboard.writeText(full); say(T('inviteCopied')); } catch (e) { say(full); }
          });
          const rv = $('#invRevoke');
          if (rv) rv.addEventListener('click', async () => {
            try {
              const body = state.inviteId ? { inviteId: state.inviteId } : { token: tok };
              await adminCall('/admin/invites/revoke', body);
              say(T('inviteRevoked'));
            }
            catch (e) { say(adminErrMsg(e), true); }
          });
        }
      } catch (e) { say(adminErrMsg(e), true); }
    });
  }

  function wireApproveProfile() {
    const back = $('#approveBack');
    if (back) back.addEventListener('click', () => { state.admin.approving = null; state.admin.approveDraft = null; renderAdmin(); });
    $$('#adminBody [data-approverole]').forEach(b => b.addEventListener('click', () => {
      const nm = $('#approveName'), em = $('#approveEmp'), dp = $('#approveDept');
      state.admin.approveDraft = {
        name: nm ? nm.value : undefined,
        employeeCode: em ? em.value : undefined,
        department: dp ? dp.value : undefined
      };
      state.admin.approveRole = b.dataset.approverole || '';
      renderAdmin();
    }));
    $$('#adminBody input[data-approveperm]').forEach(inp => inp.addEventListener('change', () => {
      const next = {};
      permsList().forEach(k => { const el = document.querySelector('#adminBody input[data-approveperm="' + k + '"]'); next[k] = !!(el && el.checked); });
      state.admin.approvePerms = next;
    }));
    const ok = $('#approveConfirm');
    if (ok) ok.addEventListener('click', confirmApprove);
    wireInviteButton();
  }

  async function confirmApprove() {
    const req = state.admin.approving || {};
    const name = (($('#approveName') || {}).value || '').trim();
    const employeeCode = (($('#approveEmp') || {}).value || '').trim().toUpperCase();
    const department = (($('#approveDept') || {}).value || '').trim();
    if (!name) { adminStatus(T('approveNameRequired'), true); return; }
    if (!employeeCode) { adminStatus(T('joinEmpRequired'), true); return; }
    state.admin.approveDraft = { name: name, employeeCode: employeeCode, department: department };
    adminStatus(T('admSaving'));
    try {
      const res = await adminCall('/admin/request/approve', {
        requestId: req.requestId,
        name: name,
        employeeCode: employeeCode,
        department: department,
        role: state.admin.approveRole || '',
        permissions: state.admin.approvePerms || { view: true, edit: true }
      });
      state.admin.approving = null;
      await loadRequests();
      await loadMembers(true);
      renderAdmin();
      adminStatus(res && res.rebound ? T('relinkedKeep') : T('admSaved'));
    } catch (e) { adminStatus(adminErrMsg(e), true); }
  }

  async function rejectRequest(requestId) {
    const reason = window.prompt(T('rejectReason'), '') || '';
    adminStatus(T('admSaving'));
    try {
      await adminCall('/admin/request/reject', { requestId: requestId, reason: reason });
      adminStatus(T('admSaved'));
      await loadRequests();
      renderAdmin();
    } catch (e) { adminStatus(adminErrMsg(e), true); }
  }

  async function addMember() {
    const inp = $('#newMemberName');
    const name = ((inp && inp.value) || '').trim();
    if (!name) { adminStatus(T('addNameRequired'), true); if (inp) inp.focus(); return; }
    adminStatus(T('admSaving'));
    try {
      await adminCall('/admin/members/precreate', { name: name });
      if (inp) inp.value = '';
      /* v10.368: رسالة نجاح فيها الاسم — مش «تم الحفظ» في مكان ممكن ما يبانش */
      adminStatusOrToast(T('memberAdded', { n: name }));
      const box = $('#addMemberBox'); if (box) box.hidden = true;
      loadMembers(true);
    } catch (e) {
      adminStatus(e.message === 'duplicate_name' ? T('dupMemberName') : adminErrMsg(e), true);
    }
  }

  async function unclaimMember(memberId) {
    if (!window.confirm(T('unclaimConfirm'))) return;
    adminStatus(T('admSaving'));
    try {
      await adminCall('/admin/member/unclaim', { memberId: memberId });
      adminStatus(T('admSaved'));
      loadMembers(true);
    } catch (e) {
      adminStatus(adminErrMsg(e), true);
    }
  }

  async function patchMember(patch) {
    const cur = state.admin.current;
    if (!cur) return;
    adminStatus(T('admSaving'));
    try {
      const body = Object.assign({ memberId: cur.memberId }, patch);
      const out = await adminCall('/admin/members/update', body);
      let m = out.member || null;
      if (!m) {
        try { const one = await adminCall('/admin/member?memberId=' + encodeURIComponent(cur.memberId)); m = one.member || null; } catch (e) {}
      }
      /* مفيش رد من السيرفر؟ نجيب القيمة الحقيقية قبل ما نقول «تم الحفظ» */
      if (!out || !out.member) {
        try { const one = await adminCall('/admin/member?memberId=' + encodeURIComponent(cur.memberId)); m = (one && one.member) || null; } catch (e) {}
      }
      if (!m) { adminStatus(T('syncFail'), true); return; }
      /* لو الطلب كان تغيير صلاحيات: لازم اللي رجع يطابق اللي اتطلب */
      if (patch && patch.permissions) {
        const want = patch.permissions;
        const got = m.permissions || {};
        const diff = Object.keys(want).filter(k => !!want[k] !== !!got[k]);
        if (diff.length) {
          state.admin.current = m;
          const i2 = (state.admin.members || []).findIndex(x => (m.memberId && x.memberId === m.memberId) || (m.deviceId && x.deviceId === m.deviceId));
          if (i2 >= 0) state.admin.members[i2] = m; else state.admin.members.push(m);
          const box2 = $('#adminBody');
          if (box2 && state.admin.view === 'member') { box2.innerHTML = memberEditorHtml(m); wireMemberEditor(); }
          const msg = diff.indexOf('admin') >= 0 ? T('admPermAdminRefused') : T('admPermNotApplied', { p: diff.join(', ') });
          adminStatus(msg, true);
          try { toast(msg, true); } catch (e) {}
          return;
        }
      }
      state.admin.current = m;
      const i = (state.admin.members || []).findIndex(x => (m.memberId && x.memberId === m.memberId) || (m.deviceId && x.deviceId === m.deviceId));
      if (i >= 0) state.admin.members[i] = m; else state.admin.members.push(m);
      const me = myMember();
      if (me && cur.deviceId === deviceId()) {
        /* صلاحياتي أنا: نستخدم اللي رجع من السيرفر */
        setMember({ memberId: m.memberId || me.memberId, name: m.name || m.owner || me.name, role: m.role || '', ownerMember: !!m.ownerMember, permissions: m.permissions || me.permissions, at: Date.now() });
        localStorage.setItem('dl.savedBy', m.name || m.owner || me.name || '');
        paintConnChip();
      }
      const box = $('#adminBody');
      if (box && state.admin.view === 'member') { box.innerHTML = memberEditorHtml(m); wireMemberEditor(); }
      adminStatus(T('admSaved'));
    } catch (e) {
      adminStatus(adminErrMsg(e), true);
    }
  }

  function wireMemberEditor() {
    const unc = $('#admUnclaim');
    if (unc) unc.addEventListener('click', async () => {
      const cur = state.admin.current;
      if (!cur) return;
      if (!window.confirm(T('admUnlinkAsk', { n: cur.owner || cur.name || T('memberNoName') }))) return;
      adminStatus(T('admSaving'));
      try {
        await adminCall('/admin/member/unclaim', { memberId: cur.memberId });
      } catch (e) {
        const c = (e && (e.message || '')) || '';
        if (!/unknown_member|404/.test(c)) { adminStatus(adminErrMsg(e), true); return; }
      }
      await loadMembers(true);
      state.admin.view = 'list';
      state.admin.current = null;
      renderAdmin();
      adminStatus(T('admUnlinked'));
    });
    const del = $('#admDeleteMember');
    if (del) del.addEventListener('click', async () => {
      const cur = state.admin.current;
      if (!cur) return;
      await deleteMember(cur.memberId, cur.owner || cur.name || '');
      if (!(state.admin.members || []).some(x => x.memberId === cur.memberId)) {
        state.admin.view = 'list';
        state.admin.current = null;
        renderAdmin();
      }
    });
    const back = $('#admBack');
    if (back) back.addEventListener('click', () => { state.admin.view = 'list'; renderAdmin(); loadMembers(true); });
    const nameIn = $('#admNameIn');
    if (nameIn) {
      const commit = () => {
        const v = (nameIn.value || '').trim();
        if (v === (state.admin.current.owner || '')) return;
        patchMember({ name: v });
      };
      nameIn.addEventListener('blur', commit);
    }
    const nameEnIn = $('#admNameEnIn');
    if (nameEnIn) {
      const commitEn = () => {
        const v = (nameEnIn.value || '').trim();
        if (v === String(state.admin.current.nameEn || '')) return;
        patchMember({ nameEn: v });
      };
      nameEnIn.addEventListener('blur', commitEn);
      nameEnIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameEnIn.blur(); } });
    }
    const badgeIn = $('#admBadgeIn');
    if (badgeIn) {
      const commitBadge = () => {
        const v = (badgeIn.value || '').trim();
        if (v === (state.admin.current.badge || '')) return;
        patchMember({ badge: v });
      };
      badgeIn.addEventListener('blur', commitBadge);
      badgeIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); badgeIn.blur(); } });
    }
    if (nameIn) {
      nameIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameIn.blur(); } });
    }
    $$('#adminBody .rolechip').forEach(b => {
      b.addEventListener('click', () => {
        const v = b.dataset.role || '';
        if (v === roleLabel(state.admin.current.role || '')) return;
        patchMember({ role: v });
      });
    });
    $$('#adminBody input[data-perm]').forEach(inp => {
      inp.addEventListener('change', () => {
        /* v10.321: بنقرأ كل السويتشات المعروضة مش قايمة ADMIN_PERMS بس —
           سويتش «رئيس قسم» (صلاحية admin) كان بيتشال من الطلب فيرجع off لوحده */
        const next = {};
        document.querySelectorAll('#adminBody input[data-perm]').forEach((el) => {
          const k = el.getAttribute('data-perm');
          if (k) next[k] = !!el.checked;
        });
        patchMember({ permissions: next });
      });
    });
    const dis = $('#admDisableSw');
    if (dis) dis.addEventListener('change', () => patchMember({ disabled: !!dis.checked }));
    wireInviteButton();
  }

  async function rotateTeamCode() {
    if (!canAdmin()) return;
    const typed = window.prompt(T('admAskAdminCode'), '');
    if (typed === null || !typed.trim()) return;
    const a = window.prompt(T('admTypeNewCode'), '');
    if (a === null) return;
    const b = window.prompt(T('admTypeNewCode2'), '');
    if (b === null) return;
    if (!a || a.trim() !== b.trim()) { adminStatus(T('admCodeMismatch'), true); return; }
    if (!window.confirm(T('admRotateConfirm'))) return;
    localStorage.setItem('dl.adminCode', typed.trim());
    adminStatus(T('admSaving'));
    try {
      const out = await adminCall('/admin/team-code', { code: a.trim() });
      const code = out.teamCode || '';
      await persistTeamCode(code);
      const box = $('#admCodeBox');
      if (box) {
        box.hidden = false;
        box.innerHTML = '<div class="admlabel">' + esc(T('admNewCode')) + '</div>' +
          '<div class="admcode" dir="ltr">' + esc(code) + '</div>' +
          '<button class="btn ghost" id="admCopyCode" type="button"><span>' + esc(T('admCopyCode')) + '</span></button>';
        const cp = $('#admCopyCode');
        if (cp) cp.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(code); toast(T('shareCopied')); } catch (e) { window.prompt(T('admNewCode'), code); }
        });
      }
      adminStatus(T('admSaved'));
    } catch (e) {
      adminStatus(adminErrMsg(e), true);
    }
  }

  /* v10.86: البوت في الخلفية — الشبكة أو قاعدة البيانات مالهاش حق تعطّل زرار */
  function withTimeout(p, ms, tag) {
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('timeout:' + (tag || ''))), ms || 6000);
      Promise.resolve(p).then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
    });
  }

  let netRetryTimer = 0;
  let netOkAt = 0;                     /* آخر رد شبكة ناجح */
  const NET_QUIET_MS = 30000;          /* لو فيه رد في آخر ٣٠ ثانية → مفيش بانر */

  function netMark() {
    netOkAt = Date.now();
    state.netDown = false;
    try { paintOfflineBanner(); } catch (e) {}   /* أي رد = البانر يختفي، من غير حدث online */
  }

  /* v10.96: الوضع الوهمي معزول تمامًا — مفيش أي طلب بيخرج بره (GET و POST) */
  function previewMockResponse(url, init) {
    const method = String((init && init.method) || 'GET').toUpperCase();
    let path = String(url || '').replace(SYNC_BASE, '').replace(/^https?:\/\/[^/]+/, '');
    path = path.split('?')[0];
    let body = {};
    if (method !== 'GET') {
      if (/export/.test(path)) body = null;
      else body = { ok: true, preview: true };
    } else {
      try { body = demoCall(path) || {}; } catch (e) { body = {}; }
    }
    const text = body === null ? '{"personal":false}\nاسم,كود\nعضو تجريبي ١,EMP-9001\n' : JSON.stringify(body);
    return new Response(text, { status: 200, headers: { 'content-type': 'application/json' } });
  }

  /* v10.87: أي fetch بيرجع رد (حتى 404) = الشبكة شغالة — مش محتاجين بروب */
  (function hookFetch() {
    if (typeof window === 'undefined' || !window.fetch || window.fetch.__dlHooked) return;
    const of = window.fetch;
    const w = function (input, init) {
      try {
        const url = String(typeof input === 'string' ? input : ((input && input.url) || ''));
        if (previewOn() && /^https?:/i.test(url)) return Promise.resolve(previewMockResponse(url, init));
      } catch (e) {}
      return of.apply(this, arguments).then((res) => { try { netMark(); } catch (e) {} return res; });
    };
    w.__dlHooked = true;
    try { window.fetch = w; } catch (e) {}
  })();

  async function netProbe() {
    try { const r = await fetchT('app-version.json?t=' + Date.now(), { cache: 'no-store' }, 12000); return !!r; }
    catch (e) { return false; }
  }

  function netDown(on) {
    /* مش بنعلّم «مفيش نت» وفيه دليل إن النت شغال */
    if (on && Date.now() - netOkAt < NET_QUIET_MS) return;
    state.netDown = !!on;
    try { paintOfflineBanner(); } catch (e) {}
  }

  /* تشخيص سريع من الكونسول */
  try { window.__netDbg = () => ({ down: !!state.netDown, okAt: netOkAt, online: navigator.onLine, retry: !!netRetryTimer }); } catch (e) {}
  try { window.__corr = { q: () => corrQ.slice(), flush: () => corrFlush(), setRaw: (o) => { state.ocrRaw = Object.assign({}, o || {}); }, count: () => corrCount(),
    region: (sel, nw, nh, ok) => learnRegion(sel, nw, nh, ok), regions: () => regionsAll(), regionsCount: () => regionCount(), regionBest: (nw, nh) => regionBest(nw, nh) }; } catch (e) {}

  /* خطاف تشخيص (زي __corr): يقدر يحدد القيم "زي ما اتقرت" عشان الاختبارات الآلية */
  try { window.__learn = { read: (o) => { state.readFields = Object.assign({}, o || {}); },
    on: (v) => learnSetOn(!!v, true), samples: () => learnAll(), open: () => learnOpenScreen(),
    render: () => learnRender(), pending: () => learnPending }; } catch (e) {}

  async function probeAndMaybeBanner() {
    if (navigator.onLine === false) { netDown(true); startNetRetry(); return; }
    const ok = await netProbe();
    if (ok) { netDown(false); return; }
    netDown(true);
    startNetRetry();
  }

  function startNetRetry() {
    if (netRetryTimer) return;
    netRetryTimer = setInterval(async () => {
      const ok = await netProbe();
      if (!ok) return;
      clearInterval(netRetryTimer); netRetryTimer = 0;
      netOkAt = Date.now();
      netDown(false);
      try { await withTimeout(loadCatalog(), 6000, 'catalog'); } catch (e) {}
      try { await withTimeout(restoreTeamCode(), 6000, 'team'); } catch (e) {}
      try { applyStatic(); renderFieldChips(); renderList(); renderSend(); refreshFields(); } catch (e) {}
      try { syncCatalog(); } catch (e) {}
      try { notifUnread(); } catch (e) {}
      try { renderTeamScreen(); } catch (e) {}
    }, 8000);
  }

  async function bgBoot() {
    /* البانر أول حاجة — مش مستني قاعدة بيانات ولا كاتالوج */
    probeAndMaybeBanner();
    let bad = false;
    try { await withTimeout(restoreTeamCode(), 6000, 'team'); } catch (e) { bad = true; }
    try {
      await withTimeout(loadCatalog(), 6000, 'catalog');
      if (!catalog) { try { localStorage.removeItem('dl.catalogVer'); } catch (e) {} }
    } catch (e) { bad = true; }
    try {
      const rows = await withTimeout(DB.all(), 8000, 'db');
      state.devices = (rows || []).filter(d => !d.deleted);
      for (const d of state.devices) {
        if (!d.updatedAt) {
          d.updatedAt = Date.parse(d.createdAt) || Date.now();
          d.dirty = true;
          try { await DB.update(d); } catch (e) {}
        }
      }
      try { applyStatic(); renderFieldChips(); renderList(); renderSend(); refreshFields(); } catch (e) {}
      if (repeatOn()) { try { applyLastChoices(); } catch (e) {} }
    } catch (e) { bad = true; }
    try { paintConnChip(); } catch (e) {}
    try { await syncCorrections(); } catch (e) {}
    if (isOwnerNow()) {
      try { const mo = await withTimeout(adminCall('/models'), 8000, 'models'); state.modelsNew = Number((mo && mo.newCount) || 0); } catch (e) {}
      try { renderAdmin(); } catch (e) {}
    }
  }

  function paintOfflineBanner() {
    let el = document.getElementById('offlineBar');
    const off = !!state.netDown;      /* v10.95: مصدر واحد للحالة */
    if (off && !el) {
      el = document.createElement('div');
      el.id = 'offlineBar';
      el.className = 'offbar';
      document.body.appendChild(el);
    }
    if (el) {
      el.textContent = T('offlineRetry');
      el.hidden = !off;
    }
    document.body.classList.toggle('offline', off);
    if (off) syncStateSet('fail');
  }

  function wireOffline() {
    window.addEventListener('online', async () => {
      const ok = await netProbe();
      if (!ok) return;                 /* الحدث لوحده مش دليل — لازم الاتصال يرد فعلًا */
      netDown(false);
      paintOfflineBanner();
      try { paintConnChip(); } catch (e) {}
      try { syncCatalog(); } catch (e) {}
      try { renderTeamScreen(); } catch (e) {}
    });
    window.addEventListener('offline', () => { paintOfflineBanner(); try { paintConnChip(); } catch (e) {} });
    paintOfflineBanner();
  }

  function paintConnChip() {
    const el = document.querySelector('#teamHead .conn');
    if (!el) return;
    const fresh = teamChipHtml();
    el.outerHTML = fresh;
  }

  function startRelink() {
    /* جهاز جديد = هوية جديدة، وبعدها الدخول بكود الموظف + الرقم السري */
    try {
      localStorage.removeItem('dl.member');
      localStorage.removeItem('dl.deviceToken');
      try { setDeviceLinked(false); } catch (e) {}
      localStorage.removeItem('dl.deviceId');
      localStorage.removeItem('dl.needCode');
      localStorage.setItem('dl.joinState', '');
    } catch (e) {}
    state.admin.current = null; state.admin.members = [];
    syncStateSet('');
    try { syncErrNote(''); } catch (e) {}
    deviceToken(); deviceId();          /* يولّد هوية جديدة */
    state.teamTab = 'team';
    renderTeamScreen();
    toast(T('relinkStarted'));
  }

  function wireSyncNote() {
    const b = $('#btnGoJoin');
    if (b) b.addEventListener('click', () => openJoinSheet(true));
    const a = $('#btnAdminFix');
    if (a) a.addEventListener('click', focusAdminCode);
    const rl = $('#btnRelink');
    if (rl) rl.addEventListener('click', startRelink);
    const c2 = $('#btnChangeCode2');
    if (c2) c2.addEventListener('click', openCodeSheet);
  }

  function teamName() {
    if (!deviceLinked()) return T('teamNameDefault');
    return localStorage.getItem('dl.teamName') || T('teamNameDefault');
  }

  function applyTeamName(name) {
    const n = String(name || '').trim() || T('teamNameDefault');
    localStorage.setItem('dl.teamName', n);
    $$('.teamname').forEach(el => { el.textContent = n; });
  }

  async function loadTeamName() {
    const cfg = syncCfg();
    if (!deviceLinked()) return;
    try {
      const res = await fetch(SYNC_BASE + '/team', { headers: authHeaders() });
      if (!res.ok) return;
      const d = await res.json();
      if (d && typeof d.name === 'string') applyTeamName(d.name);
    } catch (e) {}
  }

  async function saveTeamName(v) {
    adminStatus(T('admSaving'));
    try {
      const out = await adminCall('/admin/team-name', { name: String(v || '').trim() });
      applyTeamName(out.name || '');
      adminStatus(T('admSaved'));
      renderTeamScreen();
    } catch (e) { adminStatus(adminErrMsg(e), true); }
  }

  function teamChipHtml(cfg) {
    cfg = cfg || syncCfg();
    if (!deviceLinked()) return '<i class="conn off">' + esc(T('teamOffline')) + '</i>';
    const st = syncStateGet();
    const t = cfg.last ? cfg.last.slice(11, 16) : '';
    if (!myMember() && localStorage.getItem('dl.joinState') === 'pending') return '<i class="conn warn">' + esc(T('syncPendingChip')) + '</i>';
    if (st === 'not_approved') return '<i class="conn warn">' + esc(T('connNotApproved')) + '</i>';
    if (st === 'blocked') return '<i class="conn bad">' + esc(T('connBlocked')) + '</i>';
    if (st === 'bad_code') return '<i class="conn bad">' + esc(T('connBadCode')) + '</i>';
    if (st === 'fail') {
      /* v10.383: ممنوع نص خطأ تقني في الواجهة — العربي يبان، والتفاصيل تروح اللوج */
      try { const why = syncErrNote(); if (why) dlog('sync_fail_ui', { m: String(why).slice(0, 120) }); } catch (e) {}
      return '<i class="conn bad" role="button" tabindex="0" data-sync-retry="1" title="' + esc(T('syncRetry')) + '">' + esc(T('connFail')) + '</i>';
    }
    /* v10.365: «آخر مزامنة» مرة واحدة بس في الشاشة — الشيب يقول متصل/غير متصل */
    if (st === 'ok') return '<i class="conn on">' + esc(T('teamOnline')) + '</i>';
    return '<i class="conn off">' + esc(T('teamOffline')) + '</i>';
  }

  function syncNoteHtml() {
    const st = syncStateGet();
    if (st !== 'not_approved' && st !== 'blocked' && st !== 'bad_code') return '';
    const msg = st === 'blocked' ? T('syncBlocked') : (st === 'bad_code' ? T('codeChangedTeam') : T('syncNotApproved'));
    if (st === 'blocked') {
      /* v10.79: الجهاز مش مربوط — مسار إعادة الربط بكود + رقم سري */
      return '<div class="syncnote bad"><span>' + esc(T('relinkNote')) + '</span>' +
        '<button type="button" class="syncjoin" id="btnRelink">' + esc(T('relinkGo')) + '</button></div>';
    }
    return '<div class="syncnote' + (st === 'blocked' || st === 'bad_code' ? ' bad' : '') + '">' +
      '<span>' + esc(msg) + '</span>' +
      '<button type="button" class="syncjoin" id="btnChangeCode2">' + esc(T('changeCode')) + '</button>' +
      '<button type="button" class="syncjoin" id="btnAdminFix">' + esc(T('useAdminCode')) + '</button>' +
      '<button type="button" class="syncjoin ghost" id="btnGoJoin">' + esc(T('joinAsk')) + '</button></div>';
  }

  function focusAdminCode() {
    const box = $('#adminBody');
    if (box && box.getClientRects().length) {
      box.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => { const i = $('#admCodeIn'); if (i) i.focus(); }, 250);
      return;
    }
    const sheet = $('#admCodeSheet');
    if (!sheet) return;
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    setTimeout(() => { const i = $('#admSheetIn'); if (i) i.focus(); }, 200);
  }

  function closeAdminCodeSheet() {
    const sheet = $('#admCodeSheet');
    if (sheet) sheet.hidden = true;
    lockBody(false);
  }

  async function submitAdminCode(v) {
    const code = String(v || '').trim();
    const st = $('#admSheetStat');
    if (!code) { if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = T('admBadCode'); } return; }
    localStorage.setItem('dl.adminCode', code);
    setAdminOk(true);
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    try {
      const out = await adminCall('/admin/members');
      state.admin.needCode = false;
      try { localStorage.removeItem('dl.needCode'); } catch (e) {}
      state.admin.members = out.members || [];
      closeAdminCodeSheet();
      await adminSelfProvision();
      renderTeamScreen();
      if ($('#settings') && !$('#settings').hidden) openSettings();
    } catch (e) {
      localStorage.removeItem('dl.adminCode');
      if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = adminErrMsg(e); }
    }
  }

  function teamMembersCache() { try { return JSON.parse(localStorage.getItem('dl.teamMembers') || '[]') || []; } catch (e) { return []; } }
  let teamMembersAt = 0;
  async function refreshTeamMembers(force) {
    if (!deviceLinked()) return 0;
    if (!force && Date.now() - teamMembersAt < 20000) return teamMembersCache().length;
    try {
      const list = await teamMembers();
      teamMembersAt = Date.now();
      if (Array.isArray(list) && list.length) {
        try { localStorage.setItem('dl.teamMembers', JSON.stringify(list.slice(0, 60))); } catch (e) {}
        return list.length;
      }
      try { dlog('team_members_empty', { got: Array.isArray(list) ? list.length : -1 }); } catch (e) {}
    } catch (e) {
      /* v10.385: فشل جلب أعضاء التيم كان بيتاكل بصمت — الشاشة تفضل بعضو واحد ومحدش يعرف ليه */
      try { dlog('team_members_fail', { m: String((e && e.message) || e).slice(0, 90), st: (e && e.status) || 0 }); } catch (er) {}
      try { syncErrNote('members: ' + String((e && e.message) || e).slice(0, 60)); } catch (er) {}
    }
    return teamMembersCache().length;
  }

  /* v10.249: اسم الشخص بلغة الواجهة — nameEn في الإنجليزي، وتحويل محلي لو مش موجود */
  const AR2LAT = { 'ء': "'", 'آ': 'a', 'أ': 'a', 'إ': 'i', 'ا': 'a', 'ب': 'b', 'ت': 't', 'ث': 'th', 'ج': 'j', 'ح': 'h', 'خ': 'kh', 'د': 'd', 'ذ': 'dh', 'ر': 'r', 'ز': 'z', 'س': 's', 'ش': 'sh', 'ص': 's', 'ض': 'd', 'ط': 't', 'ظ': 'z', 'ع': "'", 'غ': 'gh', 'ف': 'f', 'ق': 'q', 'ك': 'k', 'ل': 'l', 'م': 'm', 'ن': 'n', 'ه': 'h', 'و': 'w', 'ي': 'y', 'ى': 'a', 'ة': 'a', 'ئ': 'e', 'ؤ': 'o', 'ﻻ': 'la' };
  function translitName(v) {
    const src = String(v || '');
    if (!/[\u0600-\u06FF]/.test(src)) return src;
    let out = '';
    for (let i = 0; i < src.length; i++) {
      const ch = src[i];
      out += (AR2LAT[ch] !== undefined ? AR2LAT[ch] : ch);
    }
    return out.replace(/\s+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();
  }
  function personName(o) {
    if (!o) return '';
    const ar = String(o.name || o.owner || o.memberName || o.actorName || o.requestedName || '').trim();
    const en = String(o.nameEn || o.ownerEn || o.memberNameEn || o.actorNameEn || '').trim();
    if (I18N && I18N.lang === 'en') return en || translitName(ar) || '';
    return ar || en || '';
  }

  /* v10.244: اسم الفرع بلغة الواجهة — branchNameEn في الإنجليزي لو موجود */
  /* v10.388: اسم الفرع — بنجرّب كل أسماء الحقول اللي السيرفر ممكن يبعتها، وبعدين ندوّر على
     الاسم في قايمة الفروع أو في الأعضاء، وعمرنا ما بنرجع الـid الخام */
  const BR_ID_RE = /^br[-_]/i;
  function brName(o) {
    const en = !!(I18N && I18N.lang === 'en');
    if (o == null || o === '') return '';
    const pick = (x) => {
      if (!x || typeof x !== 'object') return '';
      const arr = en
        ? [x.branchNameEn, x.nameEn, x.branchName, x.branch_name, x.branchTitle, x.branchLabel, x.name, x.title, x.label, (typeof x.branch === 'string' ? x.branch : '')]
        : [x.branchName, x.name, x.branch_name, x.branchTitle, x.branchLabel, x.title, x.label, x.branchNameEn, x.nameEn, (typeof x.branch === 'string' ? x.branch : '')];
      for (let k = 0; k < arr.length; k++) {
        const s = String(arr[k] == null ? '' : arr[k]).trim();
        if (s && !BR_ID_RE.test(s)) return s;
      }
      return '';
    };
    if (typeof o === 'string') {
      const s0 = o.trim();
      if (s0 && !BR_ID_RE.test(s0)) return s0;
      return s0 ? brFind(s0) : '';
    }
    let s = pick(o);
    if (s) return s;
    const nested = (o.branch && typeof o.branch === 'object') ? o.branch : null;
    if (nested) { s = pick(nested); if (s) return s; }
    const id = String(o.branchId || o.branch_id || o.branchID || (nested && (nested.branchId || nested.id)) || '').trim();
    if (id) return brFind(id);
    return '';
  }

  /* v10.388: دوّر على اسم الفرع بالـid في أي مكان عندنا (قايمة الفروع ثم الأعضاء) */
  function brFind(id) {
    const key = String(id || '').trim();
    if (!key) return '';
    const en = !!(I18N && I18N.lang === 'en');
    const pickOne = (x) => {
      if (!x || typeof x !== 'object') return '';
      const arr = en ? [x.branchNameEn, x.nameEn, x.branchName, x.name] : [x.branchName, x.name, x.branch_name, x.branchNameEn, x.nameEn];
      for (let k = 0; k < arr.length; k++) {
        const s = String(arr[k] == null ? '' : arr[k]).trim();
        if (s && !BR_ID_RE.test(s)) return s;
      }
      return '';
    };
    const hit = (state.branches || []).find((b) => b && String(b.branchId || b.id || '') === key);
    let s = pickOne(hit);
    if (s) return s;
    const mem = (state.admin && state.admin.members ? state.admin.members : []).find((m) => m && String(m.branchId || '') === key);
    s = pickOne(mem);
    if (s) return s;
    const rec = (state.records || []).find((r) => r && String(r.branchId || '') === key);
    return pickOne(rec);
  }

  /* v10.386: أي فرع من غير اسم يتكتب «فرع بدون اسم» بدل ما الـbranchId الخام يظهر للمستخدم */
  function brNameOf(o) { return brName(o); }

  function brLabel(name) {
    let s = String(name == null ? '' : name).trim();
    /* v10.388: لو اللي وصلنا id خام (br-…) بندوّر على الاسم الأول قبل العرض */
    if (s && BR_ID_RE.test(s)) s = brFind(s) || '';
    return s || T('branchNoName');
  }

  function memberBranchText(m) {
    /* v10.365: فرع العضو بس — brName(m) كانت بترجع اسم الشخص كـfallback فيتطبع مرتين */
    const id = m && (m.branchId || (m.branch && m.branch.branchId));
    /* v10.370: السيرفر لسه مابيرجّعش فرع لكل عضو — طالما الشاشة متفلترة على فرع واحد،
       السطر بيتشال خالص بدل «بدون فرع» تحت كل اسم */
    /* v10.378: على شاشة الفريق مفيش «بدون فرع» خالص — السطر بيتشال لما مفيش فرع */
    if (!id) return '';
    const en = (function () { try { return (I18N && I18N.lang) === 'en'; } catch (e) { return false; } })();
    /* v10.371: السيرفر بقى يرجّع branchName/branchNameEn مع كل عضو */
    if (m && m.branchName) return (en && m.branchNameEn) ? m.branchNameEn : m.branchName;
    const hit = (state.branches || []).find((b) => b && b.branchId === id);
    if (hit && (hit.name || hit.branchId)) return (en && hit.nameEn) ? hit.nameEn : (hit.name || hit.branchId);
    if (previewOn()) return T('pvDemoBranch');
    return T('brNoBranch');
  }

  function memberStateText(m) {
    if (m && (m.disabled || m.status === 'suspended')) return T('teamMemberDisabled');
    if (m && (m.claimed || m.deviceId)) return T('teamMemberLinked');
    return T('teamMemberNotJoined');
  }

  function addMembersBlockHtml() {
    if (canAdmin() || !canAddMembers()) return '';
    const reqs = state.admin.requests || [];
    const rows = reqs.length
      ? reqs.map(r => '<div class="reqrow"><div><b>' + esc(r.requestedName || r.employeeCode || T('memberNoName')) + '</b><span>' +
          (r.employeeCode ? esc(T('joinEmpShort')) + ': ' + esc(r.employeeCode) + ' \u00b7 ' : '') + esc(ago(r.createdAt)) + '</span></div>' +
          '<div class="reqbtns"><button type="button" class="okbtn" data-amapprove="' + esc(r.requestId) + '">' + esc(T('approve')) + '</button>' +
          '<button type="button" class="nobtn" data-amreject="' + esc(r.requestId) + '">' + esc(T('reject')) + '</button></div></div>').join('')
      : '<div class="soon">' + esc(T('noRequests')) + '</div>';
    return '<div class="admrow"><span class="admcount">' + esc(T('joinRequests')) + ' \u00b7 ' + num(reqs.length) + '</span></div>' +
      '<div class="reqlist" id="amReqList">' + rows + '</div>' +
      '<button class="btn ghost" id="btnAmInvite" type="button"><span>' + esc(T('inviteLink')) + '</span></button>';
  }

  function wireAddMembersBlock() {
    const box = $('#amReqList');
    if (!box) return;
    $$('#amReqList [data-amapprove]').forEach(b => b.addEventListener('click', () => approveRequest(b.dataset.amapprove)));
    $$('#amReqList [data-amreject]').forEach(b => b.addEventListener('click', () => rejectRequest(b.dataset.amreject)));
  }

  function membersReadonlyHtml() {
    const srv = teamMembersCache();
    const list = srv.length ? srv : membersCache();
    if (!list.length) return '';
    const rows = list.map(m => {
      const nm = personName(m) || T('memberNoName');
      const emp = m.employeeCode || '';
      const st = memberStateText(m);
      return '<div class="member ro"><div class="mmain"><b>' + esc(nm) + '</b>' +
        (emp ? ' <i class="mbadge">' + esc(emp) + '</i>' : '') +
        ' <i class="mrole">' + esc(st) + '</i>' +
        '<div class="msub">' + esc([memberBranchText(m), m.department || ''].filter(Boolean).join(' · ')) + '</div>' +
        '</div></div>';
    }).join('');
    return '<div class="admrow"><span class="admcount">' + esc(T('admMembers')) + ' \u00b7 ' + num(list.length) + '</span></div>' +
      '<div class="memlist">' + rows + '</div>';
  }

  function isHeadMember(m) {
    if (!m) return false;
    return !!(m.isHead || (m.permissions && m.permissions.admin) || /رئيس قسم|head/i.test(String(m.role || '')));
  }

  /* تاب الفريق مقفول ورا كود الموظف لحد ما الجهاز يدخل */
  function teamGateNeeded() { return !myMember(); }

  function teamGateHtml() {
    return '<div class="card" id="teamGate"><div class="card-title">' + esc(T('gateTitle')) + '</div>' +
      '<div class="soon">' + esc(T('gateNote')) + '</div>' +
      '<div class="mfield" style="margin-top:10px"><label>' + esc(T('joinEmpShort')) + '</label><input id="gateCode" type="text" autocomplete="off" dir="ltr" placeholder="EMP-0000"></div>' +
      '<div class="admstat" id="gateStat" hidden></div>' +
      '<button class="btn primary" id="gateGo" type="button"><span>' + esc(T('gateGo')) + '</span></button>' +
      '</div>';
  }

  /* v10.49: الدخول بكود الموظف + رقم سري (عقد السيرفر v7) */
  let gateCtx = null;

  function gateStatSay(msg, bad) {
    const st = $('#gateStat');
    if (!st) return;
    st.hidden = false; st.className = 'admstat' + (bad ? ' bad' : ''); st.textContent = msg;
  }

  function gatePinHtml(setting, info) {
    const who = info && (info.name || info.branchName)
      ? '<div class="lockedname" style="margin-bottom:8px"><b>' + esc(info.name || '') + '</b><span>' + esc(info.branchName || '') + '</span></div>'
      : '';
    return '<div class="card" id="teamGate"><div class="card-title">' + esc(setting ? T('pinCreateTitle') : T('pinEnterTitle')) + '</div>' +
      '<div class="soon">' + esc(setting ? T('pinCreateNote') : T('pinEnterNote')) + '</div>' + who +
      '<div class="mfield" style="margin-top:10px"><label>' + esc(setting ? T('pinNew') : T('pinLabel')) + '</label>' +
      '<input id="gatePin" type="tel" inputmode="numeric" autocomplete="off" dir="ltr" maxlength="6" placeholder="••••"></div>' +
      (setting ? '<div class="mfield"><label>' + esc(T('pinConfirm')) + '</label>' +
        '<input id="gatePin2" type="tel" inputmode="numeric" autocomplete="off" dir="ltr" maxlength="6" placeholder="••••"></div>' : '') +
      '<div class="admstat" id="gateStat" hidden></div>' +
      '<button class="btn primary" id="gatePinGo" type="button"><span>' + esc(setting ? T('pinSave') : T('pinEnterGo')) + '</span></button>' +
      '<button class="btn ghost" id="gateBack" type="button"><span>' + esc(T('pinBack')) + '</span></button>' +
      (setting ? '' : '<div class="soon" style="margin-top:8px">' + esc(T('pinForgot')) + '</div>') +
      '</div>';
  }

  function renderGatePin(setting, info) {
    const box = $('#teamScreenBody');
    if (!box) return;
    gateCtx = Object.assign({}, gateCtx, { setting: !!setting, info: info || null });
    box.innerHTML = gatePinHtml(!!setting, info);
    const go = $('#gatePinGo');
    if (go) go.addEventListener('click', gatePinSubmit);
    const bk = $('#gateBack');
    if (bk) bk.addEventListener('click', () => { gateCtx = null; renderTeamScreen(); });
    const pin = $('#gatePin');
    if (pin) {
      pin.focus();
      [pin, $('#gatePin2')].forEach((el) => { if (el) el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') gatePinSubmit(); }); });
    }
  }

  /* v10.205: أي حالة من السيرفر ليها رسالة واضحة — ممنوع «حصل خطأ على السيرفر» */
  function entryStatusMsg(d) {
    const st = String((d && (d.status || d.error)) || '').trim();
    const left = d && Number(d.attemptsLeft);
    if (st === 'pin_required') return (d && d.pinSet === false) ? T('pinNeedSet') : T('pinNeedEnter');
    if (st === 'code_claimed') return T('codeClaimedMsg');
    if (st === 'bad_pin') return T('pinLen');
    if (st === 'weak_pin') {
      const r = String((d && d.reason) || '');
      if (r === 'repeated') return T('pinWeakRepeated');
      if (r === 'sequence') return T('pinWeakSequence');
      if (r === 'year_like') return T('pinWeakYear');
      return T('pinWeak');
    }
    if (st === 'pin_exists') return T('pinExists');
    if (st === 'blocked' || st === 'device_blocked') return T('pinDeviceBlocked');
    if (st === 'already_claimed' || st === 'claimed' || st === 'device_claimed') return T('errAlreadyClaimed');
    if (st === 'not_approved') return T('syncNotApproved');
    if (st === 'upload_quota') return T('errUploadQuota');
    if (st === 'bad_invite' || st === 'invite_invalid' || st === 'unknown_invite') return T('brInviteBad');
    if (st === 'member_suspended') return T('pinSuspended');
    if (st === 'branch_disabled') return T('brUnavailable');
    if (st === 'not_approved') return T('notApprovedMsg');
    if (st === 'pin_invalid' || st === 'invalid_credentials' || st === 'unknown_code' || st === 'bad_team_code') {
      return T('pinWrong') + (left > 0 ? ' · ' + T('pinLeft', { n: num(left) }) : '');
    }
    return '';
  }

  /* v10.206: هل السيرفر مفعّل إلزام الـPIN؟ */
  let pinEnforced = false;
  async function loadPinPolicy() {
    try {
      const r = await fetch(SYNC_BASE + '/version?refresh=1', { cache: 'no-store' });
      const d = await r.json();
      pinEnforced = !!(d && d.pinEnforced);
    } catch (e) {}
    return pinEnforced;
  }

  function pinErrorMsg(status, d) {
    const code = (d && d.error) || '';
    const left = d && Number(d.attemptsLeft);
    const byStatus = entryStatusMsg(d);
    if (byStatus) return byStatus;
    if (code === 'pin_invalid' || code === 'unknown_code' || code === 'invalid_credentials' || status === 401) {
      /* عمرنا ما بنقول الكود غلط ولا الرقم السري غلط — رسالة واحدة */
      return T('pinWrong') + (left > 0 ? ' · ' + T('pinLeft', { n: num(left) }) : '');
    }
    if (code === 'too_many_attempts' || status === 429) {
      const mins = d && Number(d.retryAfter) ? Math.max(1, Math.round(Number(d.retryAfter) / 60)) : 0;
      return T('pinTooMany') + (mins ? ' · ' + T('pinTryAfter', { n: num(mins) }) : '');
    }
    if (code === 'bad_pin') return T('pinLen');
    if (code === 'member_suspended') return T('pinSuspended');
    if (code === 'device_blocked') return T('pinDeviceBlocked');
    if (code === 'invite_expired') return T('brInviteExpired');
    if (code === 'invite_exhausted') return T('brInviteExhausted');
    if (code === 'invite_revoked') return T('brInviteRevokedMsg');
    return T('admErrGeneric');
  }

  async function gatePinSubmit() {
    const pinEl = $('#gatePin');
    const pin2El = $('#gatePin2');
    const pin = ((pinEl && pinEl.value) || '').replace(/\D/g, '');
    const pin2 = ((pin2El && pin2El.value) || '').replace(/\D/g, '');
    if (!/^\d{4,6}$/.test(pin)) { gateStatSay(T('pinLen'), true); if (pinEl) pinEl.focus(); return; }
    if (gateCtx && gateCtx.setting && pin !== pin2) { gateStatSay(T('pinMismatch'), true); if (pin2El) pin2El.focus(); return; }
    gateStatSay(T('admSaving'));
    const btn = $('#gatePinGo'); if (btn) btn.disabled = true;
    try {
      /* v10.206: عضو من غير PIN → POST /team/pin {employeeCode, pin} الأول، وبعدها ندخل عادي */
      if (gateCtx && gateCtx.setting) {
        const r2 = await fetch(SYNC_BASE + '/team/pin', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ employeeCode: (gateCtx && gateCtx.code) || '', pin: pin })
        });
        let d2 = null; try { d2 = await r2.json(); } catch (e) {}
        if (d2 && d2.ok === false) { gateStatSay(entryStatusMsg(d2), true); if (btn) btn.disabled = false; return; }
        if (!r2.ok) { gateStatSay(pinErrorMsg(r2.status, d2), true); if (btn) btn.disabled = false; return; }
        gateCtx.setting = false;
        try { dlog('pin_created'); } catch (e) {}
      }
      const res = await fetch(SYNC_BASE + '/team/enter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ employeeCode: (gateCtx && gateCtx.code) || '', pin: pin, deviceId: deviceId(), deviceToken: deviceToken(), deviceInfo: deviceInfo() })
      });
      let d = null; try { d = await res.json(); } catch (e) {}
      if (d && (d.pinRequired || d.status === 'pin_required' || d.error === 'pin_required')) {
        const setting = d.pinSet === false;
        if (setting !== !!(gateCtx && gateCtx.setting)) { renderGatePin(setting, gateCtx && gateCtx.info); return; }
        gateStatSay(T('pinWrong'), true);
        if (btn) btn.disabled = false;
        return;
      }
      if (d && d.ok === false) { gateStatSay(entryStatusMsg(d), true); if (btn) btn.disabled = false; return; }
      if (!res.ok) { gateStatSay(pinErrorMsg(res.status, d), true); if (btn) btn.disabled = false; return; }
      finishEnter(d);
    } catch (e) { gateStatSay(navigator.onLine === false ? T('syncOffline') : T('admErrGeneric'), true); if (btn) btn.disabled = false; }
  }

  /* v10.206: إتمام الدخول بعد ما الـPIN يبقى جاهز */
  function finishEnter(d) {
    try {
      applyServerSettings(d.settings);
      /* v10.258: لو السيرفر قال pending:true → شاشة انتظار. pending:false → دخول على طول */
      if (d && d.pending === true) {
        joinState = 'pending';
        setJoinPending(true);
        gateCtx = null;
        brClose('#branchEnter');
        brClose('#gatePin');
        startJoinPoll();
        renderTeamScreen();
        return;
      }
      setMember({ memberId: d.memberId, name: d.name || '', nameEn: d.nameEn || '', role: d.role || '', branchName: d.branchName || '', ownerMember: d.ownerMember === true || d.isOwner === true, branchId: d.branchId || '', canEnterAdminCode: d.canEnterAdminCode === true, permissions: d.permissions || null, at: Date.now() });
      setJoinPending(false);
      gateCtx = null;
      state.teamTab = isHeadMember(myMember()) ? 'admin' : 'team';
      try { localStorage.setItem('dl.teamTab', state.teamTab); } catch (e) {}
      toast(T('brWelcome', { n: d.name || '' }));
      renderTeamScreen();
      syncNow(null, null, true);
    } catch (e) {}
  }

  async function gateEnter() {
    const inp = $('#gateCode');
    const code = ((inp && inp.value) || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) { gateStatSay(T('brCodeRequired'), true); if (inp) inp.focus(); return; }
    gateStatSay(T('admSaving'));
    try {
      const res = await fetch(SYNC_BASE + '/team/enter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ employeeCode: code, deviceId: deviceId(), deviceToken: deviceToken(), deviceInfo: deviceInfo() })
      });
      let d = null;
      try { d = await res.json(); } catch (e) {}
      /* v10.205: pin_required = شاشة PIN مهما كان كود الرد أو مكان الحقل */
      if (d && (d.pinRequired || d.status === 'pin_required' || d.error === 'pin_required')) {
        gateCtx = { code: code, setting: d.pinSet === false, info: { name: d.name || '', branchName: d.branchName || '', memberId: d.memberId || '' } };
        renderGatePin(d.pinSet === false, gateCtx.info);
        return;
      }
      if (d && d.ok === false) { gateStatSay(entryStatusMsg(d), true); return; }
      if (!res.ok) { gateStatSay(pinErrorMsg(res.status, d), true); return; }
      /* v10.206: دخل صح بس لسه ماعملش PIN → نعمله الأول */
      if (d && d.pinSet === false) {
        gateCtx = { code: code, setting: true, info: { name: d.name || '', branchName: d.branchName || '', memberId: d.memberId || '' } };
        renderGatePin(true, gateCtx.info);
        return;
      }
      setMember({ memberId: d.memberId, name: d.name || '', nameEn: d.nameEn || '', role: d.role || '', branchName: d.branchName || '', ownerMember: d.ownerMember === true || d.isOwner === true, branchId: d.branchId || '', canEnterAdminCode: d.canEnterAdminCode === true, permissions: d.permissions || null, at: Date.now() });
      setJoinPending(false);
      state.teamTab = isHeadMember(myMember()) ? 'admin' : 'team';
      try { localStorage.setItem('dl.teamTab', state.teamTab); } catch (e) {}
      toast(T('brWelcome', { n: d.name || '' }));
      renderTeamScreen();
      syncNow(null, null, true);
    } catch (e) { gateStatSay(T('admErrGeneric'), true); }
  }

  /* v10.215: إلزام الـPIN — أي رد من السيرفر فيه pinRequired يفتح شاشة PIN مقفولة (مفيش تخطي) */
  function pinGateRequired(d) {
    try {
      if (!d) return false;
      if (d.pinRequired || d.pin_required) return true;
      if (d.status === 'pin_required' || d.error === 'pin_required') return true;
      if (d.pinEnforced === true && d.pinSet === false) return true;
      return false;
    } catch (e) { return false; }
  }
  function enforcePinGate(d) {
    try {
      const setting = !!(d && d.pinSet === false);
      const info = { name: (d && d.name) || (myMember() && myMember().name) || '', branchName: (d && d.branchName) || (myMember() && myMember().branchName) || '', memberId: (d && d.memberId) || (myMember() && myMember().memberId) || '' };
      const code = (d && (d.employeeCode || d.code)) || (myMember() && myMember().employeeCode) || '';
      gateCtx = { code: code, setting: setting, info: info };
      state.teamTab = 'team';
      try { localStorage.setItem('dl.teamTab', 'team'); } catch (e) {}
      const t = document.querySelector('.tab[data-tab="team"]');
      if (t) t.click();
      renderGatePin(setting, info);
      dlog('pin_gate_forced', { setting: setting });
      return true;
    } catch (e) { return false; }
  }

  function teamSectionHtml() {
    const cfg = syncCfg();
    const linked = !!myMember();
    const teamOpen = localStorage.getItem('dl.teamOpen') !== '0';
    const adminOpen = localStorage.getItem('dl.adminOpen') === '1';
    const chip = teamChipHtml(cfg);
    const isAdm = canAdmin();
    if (state.teamTab === 'admin' && !isAdm) state.teamTab = 'team';
    const tab = state.teamTab === 'admin' ? 'admin' : 'team';
    const tabsHtml = '<div class="teamtabs">' +
      '<button type="button" data-ttab="team" class="' + (tab === 'team' ? 'on' : '') + '">' + esc(T('tabTeam')) + '</button>' +
      (isAdm ? '<button type="button" data-ttab="admin" class="' + (tab === 'admin' ? 'on' : '') + '">' + esc(T(isOwnerNow() ? 'tabAdmins' : 'tabBranchAdmin')) + '</button>' : '') +
      '</div>';
    const adminTabHtml = isAdm
      ? '<div class="ttab-body"' + (tab === 'admin' ? '' : ' hidden') + '><div id="adminBody"><div class="adm-loading">' + esc(T('admSaving')) + '</div><div class="admstat" id="admStat" hidden></div></div></div>'
      : '';
    return tabsHtml + '<div class="ttab-body"' + (tab === 'team' ? '' : ' hidden') + '>' + '<div class="acc">' +
      '<button class="acchead" id="teamHead" type="button" aria-expanded="' + (teamOpen ? 'true' : 'false') + '">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>' +
      '<span class="teamname">' + esc(teamName()) + '</span>' + chip +
      '<svg class="chev" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>' +
      '</button>' +
      '<div class="accbody" id="teamBody"' + (teamOpen ? '' : ' hidden') + '>' +
      '<div class="syncbox">' +
      syncNoteHtml() +
      (myMember()
        ? '<div class="lockedname"><b>' + esc(personName(myMember()) || cfg.name || '') + '</b><span>' + esc(T('nameLocked')) + '</span></div>'
        : '<input id="teamName" type="text" autocomplete="off" placeholder="' + esc(T('teamNamePh')) + '" value="' + esc(cfg.name) + '">') +
      '<button class="btn primary" id="btnSync" type="button"><span>' + esc(T('syncNow')) + '</span></button>' +
      (linked ? '' : '<button class="btn primary" id="btnBrEnter" type="button"><svg width="16" height="16"><use href="#i-check"/></svg><span>' + esc(T('brEnterTitle')) + '</span></button>' +
        (BRANCHES_ON ? '' : '<button class="btn ghost" id="btnJoinTeam" type="button"><svg width="16" height="16"><use href="#i-users"/></svg><span>' + esc(T('joinTeamBtn')) + '</span></button>')) +
      '<button class="btn ghost" id="btnResync" type="button"><span>' + esc(T('resync')) + '</span></button>' +
      '<div class="syncstat" id="syncStat">' + esc(cfg.last ? T('syncLast', { t: cfg.last.slice(11, 16) }) : T('syncNever')) + '</div>' +
      '</div>' +
      (!linked && joinState === 'pending' ? brPendingHtml() : '') +
      reqCardHtml() +
      membersReadonlyHtml() +
      brInviteCardHtml() +
      addMembersBlockHtml() +
      '</div>' +
      '</div>' + '</div>' + adminTabHtml;
  }

  /* ---------------- v10.209: طلبات الأعضاء (تعديل / استفسار) ---------------- */
  const REQ_TYPES = [['edit', 'reqTypeEdit'], ['question', 'reqTypeAsk'], ['complaint', 'reqTypeComplaint'], ['other', 'reqTypeOther']];
  const REQ_SEEN_KEY = 'dl.reqSeen';

  /* v10.252: أي نداء شبكة في مسار الطلبات ليه سقف زمن — ممنوع زرار يعلّق للأبد */
  function withTimeout(p, ms, tag) {
    return new Promise((resolve, reject) => {
      let done = false;
      const t = setTimeout(() => { if (done) return; done = true; reject(new Error('timeout:' + (tag || ''))); }, ms);
      Promise.resolve(p).then((v) => { if (done) return; done = true; clearTimeout(t); resolve(v); },
        (e) => { if (done) return; done = true; clearTimeout(t); reject(e); });
    });
  }

  async function reqCall(path, body) {
    const headers = authHeaders(body ? { 'content-type': 'application/json' } : {});
    const res = await withTimeout(fetch(SYNC_BASE + path, { method: body ? 'POST' : 'GET', headers: headers, body: body ? JSON.stringify(body) : undefined }), 15000, 'req');
    let d = null;
    try { d = await withTimeout(res.json(), 5000, 'reqjson'); } catch (e) { d = null; }
    if (res.status === 404 && d && d.error === 'not_found') { const e = new Error('not_enabled'); e.code = 'not_enabled'; throw e; }
    if (!res.ok) { const e = new Error((d && (d.error || d.status)) || String(res.status)); e.status = res.status; e.data = d; throw e; }
    return d || {};
  }

  /* v10.224: مسارات الإدارة الرسمية على السيرفر، مع رجوع للمسار القديم لو مش موجود */
  async function reqCallAny(paths, body) {
    let lastErr = null;
    for (let i = 0; i < paths.length; i++) {
      try { return await reqCall(paths[i], body); }
      catch (e) {
        lastErr = e;
        if (e && (e.code === 'not_enabled' || e.status === 404)) continue;
        throw e;
      }
    }
    throw lastErr || new Error('not_enabled');
  }

  function reqStatusLabel(st) {
    const k = String(st || 'new');
    if (k === 'done' || k === 'answered') return T('reqStAnswered');
    if (k === 'seen') return T('reqStSeen');
    if (k === 'closed') return T('reqStClosed');
    if (k === 'rejected') return T('reqStRejected');
    if (k === 'new' || k === 'open') return T('reqStOpen');
    return T('reqStOpen');
  }

  function reqCardHtml() {
    const member = !!myMember();
    return '<div class="card" id="reqCard" style="margin-top:10px">' +
      '<div class="card-title">' + esc(T('reqMine')) + '<span class="reqbadge" id="reqBadge" hidden></span></div>' +
      '<div class="soon">' + esc(member ? T('reqNote') : T('reqNeedMember')) + '</div>' +
      (member ? '<button class="btn ghost" id="btnReqNew" type="button"><span>' + esc(T('reqNewBtn')) + '</span></button>' +
      '<div id="reqForm" hidden></div>' : '') +
      '<div id="reqList">' + (member ? '<div class="adm-loading">' + esc(T('reqLoading')) + '</div>' : '') + '</div>' +
      (member ? '<button class="btn ghost" id="btnReqRefresh" type="button"><span>' + esc(T('reqRefresh')) + '</span></button>' : '') +
      '</div>';
  }

  function reqFormHtml() {
    const opts = REQ_TYPES.map(([k, l]) => '<option value="' + k + '">' + esc(T(l)) + '</option>').join('');
    const devs = (state.devices || []).slice(0, 20).map((d) => '<option value="' + esc(d.id) + '">' + esc((d.name || d.code || '—') + ' · ' + (d.imei1 || '')) + '</option>').join('');
    return '<div class="mfield" style="margin-top:8px"><label>' + esc(T('reqType')) + '</label><select id="reqType">' + opts + '</select></div>' +
      '<div class="mfield"><label>' + esc(T('reqText')) + '</label><textarea id="reqText" maxlength="1000" rows="4" placeholder="' + esc(T('reqTextPh')) + '"></textarea>' +
      '<div class="soon" id="reqCount">' + num(0) + ' / ' + num(1000) + '</div></div>' +
      (devs ? '<div class="mfield"><label>' + esc(T('reqLink')) + '</label><select id="reqDev"><option value="">' + esc(T('reqLinkNone')) + '</option>' + devs + '</select></div>' : '') +
      '<div class="reqform-foot"><button class="btn primary" id="btnReqSend" type="button"><span>' + esc(T('reqSend')) + '</span></button>' +
      '<button class="btn ghost" id="btnReqCancel" type="button"><span>' + esc(T('actCancel')) + '</span></button></div>';
  }

  function wireReqCard() {
    const card = $('#reqCard');
    if (!card) return;
    const nb = $('#btnReqNew');
    if (nb) nb.addEventListener('click', () => {
      const f = $('#reqForm');
      if (!f) return;
      if (f.hidden) {
        f.innerHTML = reqFormHtml();
        f.hidden = false;
        /* v10.267: الشيت يظهر في الشاشة فعلاً مش تحت */
        try { f.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
        const tx = $('#reqText');
        if (tx) {
          tx.addEventListener('input', () => { const c = $('#reqCount'); if (c) c.textContent = num(String(tx.value || '').length) + ' / ' + num(1000); });
          tx.focus();
        }

      } else { f.hidden = true; f.innerHTML = ''; }
    });
    const rb = $('#btnReqRefresh');
    if (rb) rb.addEventListener('click', async () => {
      await loadMyReqs();
      try { actOp('btnReqRefresh', true, 'الطلبات: ' + num((state.myReqs || []).length)); } catch (e) {}
      /* v10.267: تأكيد واضح بدل التحديث الصامت */
      try { toast(T('reqRefreshed', { n: num((state.myReqs || []).length) })); } catch (e) {}
    });
    loadMyReqs();
  }

  async function sendReq() {
    const type = (($('#reqType') || {}).value) || 'question';
    const text = String((($('#reqText') || {}).value) || '').trim();
    const rid = (($('#reqDev') || {}).value) || '';
    if (!text) { toast(T('reqTextEmpty'), true); return; }
    if (text.length > 1000) { toast(T('reqTextLong'), true); return; }
    const btn = $('#btnReqSend');
    if (btn) { btn.disabled = true; btn.classList.add('busy'); const sp = btn.querySelector('span'); if (sp) sp.textContent = T('reqSending'); }
    try {
      const body = { type: type, text: text };
      if (rid) { body.recordId = rid; body.ref = rid; }
      await withTimeout(reqCall('/requests', body), 15000, 'reqsend');
      toast(T('reqSent'));
      const f = $('#reqForm'); if (f) { f.hidden = true; f.innerHTML = ''; }
      /* التحديث مش بنستناه — لو الشبكة بطيئة الزرار ما يعلّقش */
      try { loadMyReqs().catch(() => {}); } catch (e2) {}
    } catch (e) {
      const st = (e && e.status) || 0;
      try { dlog('req_send_fail', { status: st, code: String((e && e.code) || '').slice(0, 30) }); } catch (e2) {}
      let msg = T('admErrGeneric');
      if (e && e.code === 'not_enabled') msg = T('reqNotEnabled');
      else if (navigator.onLine === false) msg = T('syncOffline');
      else if (st === 401 || st === 403) msg = T('reqNeedMember');
      else if (st === 400) msg = T('reqTextLong');
      toast(msg, true);
    } finally {
      if (btn) { btn.disabled = false; btn.classList.remove('busy'); const sp = btn.querySelector('span'); if (sp) sp.textContent = T('reqSend'); }
    }
  }

  async function loadMyReqs() {
    const box = $('#reqList');
    if (!box) return;
    try {
      const d = await reqCall('/requests/mine');
      const list = (d && (d.requests || d.items)) || [];
      state.myReqs = list;
      const seenTs = Number(localStorage.getItem(REQ_SEEN_KEY) || 0);
      const unseen = list.filter((r) => String(r.status || '') === 'done' && Number(r.repliedAt || r.replyAt || 0) > seenTs).length;
      const badge = $('#reqBadge');
      if (badge) { badge.hidden = !unseen; badge.textContent = num(unseen); }
      if (!list.length) { box.innerHTML = '<div class="soon">' + esc(T('reqNone')) + '</div>'; return; }
      box.innerHTML = list.map((r) => '<div class="reqrow"><div class="reqtop"><b>' + esc(T((REQ_TYPES.find(([k]) => k === r.type) || [0, 'reqTypeOther'])[1])) + '</b>' +
        '<span class="reqst ' + esc(String(r.status || 'open')) + '">' + esc(reqStatusLabel(r.status)) + '</span></div>' +
        '<div class="reqtxt">' + esc(String(r.text || '').slice(0, 300)) + '</div>' +
        (r.reply ? '<div class="reqreply"><b>' + esc(T('reqOwnerReply')) + '</b> ' + esc(String(r.reply).slice(0, 400)) + '</div>' : '') +
        '</div>').join('');
      try { localStorage.setItem(REQ_SEEN_KEY, String(Date.now())); } catch (e) {}
    } catch (e) {
      box.innerHTML = '<div class="soon">' + esc(e && e.code === 'not_enabled' ? T('reqNotEnabled') : T('reqLoadFail')) + '</div>';
    }
  }

  /* لوحة المالك: طلبات الأعضاء + طلبات الانضمام.
     v10.515: الاتنين endpoints مختلفين تمامًا — /admin/requests بيرجّع أوبجكت فيه requests[]
     (memberName, text, status, reply, branchNameAr) و/admin/join-requests بيرجّع مصفوفة
     (requestedName, employeeCode, branchId, createdAt) ومفيش فيها نص ولا حالة.
     كل الأوقات مللي ثانية (مش ISO)، والحقول الفاضية بتيجي "" أو 0 — مش null. */
  function reqIsAr() { return document.documentElement.lang !== 'en'; }
  function reqNameOf(r) {
    const n = String(r.requestedName || r.memberName || r.name || '').trim();
    return n || T('memberNoName');
  }
  function reqWhen(ms) {
    const n = Number(ms || 0);
    return n > 0 ? fmtDMY(n) : '';
  }
  function reqMetaLine(r, kind) {
    const bits = [];
    if (kind === 'join') {
      const ec = String(r.employeeCode == null ? '' : r.employeeCode).trim().replace(/^#+/, '');
      if (ec && ec !== '0') bits.push('#' + ec);
    } else {
      const br = reqIsAr() ? (r.branchNameAr || r.branchName) : (r.branchName || r.branchNameAr);
      if (br) bits.push(String(br));
    }
    const d = reqWhen(r.createdAt);
    if (d) bits.push(d);
    return bits.join(' · ');
  }
  function reqTypeLabel(r) {
    const t = REQ_TYPES.find((x) => x[0] === String(r.type || '').toLowerCase());
    return t ? T(t[1]) : '';
  }

  async function renderAdminReqs() {
    const box = $('#adminBody');
    if (!box) return;
    /* v10.386: زرار رجوع زي باقي شاشات الإدارة — الشاشة دي كانت من غير مخرج */
    const backHtml = '<button class="admback" id="admBack" type="button">' + esc(T('admBack')) + '</button>';
    const wireBack = () => {
      const b = box.querySelector('#admBack');
      if (b) b.addEventListener('click', () => { state.admin.view = 'members'; renderAdmin(); });
    };
    box.innerHTML = '<div class="adm-loading">' + esc(T('admSaving')) + '</div>';
    let member = [], join = [];
    try {
      const d = await reqCallAny(['/admin/requests?limit=100', '/requests']);
      member = Array.isArray(d) ? d : ((d && (d.requests || d.items)) || []);
      if (d && d.counts) state.reqCounts = d.counts;
    } catch (e) {
      if (e && e.code === 'not_enabled') { /* مسار مش متاح — بنعرض اللي في التاني */ }
    }
    try {
      const j = await reqCallAny(['/admin/join-requests']);
      join = Array.isArray(j) ? j : ((j && (j.requests || j.items)) || []);
    } catch (e) { join = []; }
    const openMember = member.filter((r) => !r.status || r.status === 'new' || r.status === 'seen').length;
    const open = openMember + join.length;
    state.reqOpenMember = openMember;
    state.reqOpen = open;
    try { updateReqBadge(open); } catch (e) {}
    const rows = join.map((r) => ({ r: r, kind: 'join' })).concat(member.map((r) => ({ r: r, kind: 'member' })));
    box.innerHTML = backHtml + '<div class="card-title">' + esc(T('reqAdminTitle')) + (open ? '<span class="reqbadge">' + num(open) + '</span>' : '') + '</div>' +
      (rows.length ? rows.map((it) => {
        const r = it.r;
        if (it.kind === 'join') {
          /* طلب انضمام: مفيش نص ولا حالة — الاسم والفرع/الكود والتاريخ بس */
          return '<div class="reqrow" data-kind="join">' +
            '<div class="reqtop"><b>' + esc(reqNameOf(r)) + '</b><span class="reqst new">' + esc(T('reqJoinTag')) + '</span></div>' +
            (reqMetaLine(r, 'join') ? '<div class="reqmeta">' + esc(reqMetaLine(r, 'join')) + '</div>' : '') +
            '</div>';
        }
        const typeLbl = reqTypeLabel(r);
        return '<div class="reqrow" data-kind="member" data-rid="' + esc(r.id || r.requestId || '') + '">' +
          '<div class="reqtop"><b>' + esc(reqNameOf(r)) + '</b><span class="reqst ' + esc(String(r.status || 'new')) + '">' + esc(reqStatusLabel(r.status)) + '</span></div>' +
          ((typeLbl || reqMetaLine(r, 'member')) ? '<div class="reqmeta">' + esc([typeLbl, reqMetaLine(r, 'member')].filter(Boolean).join(' · ')) + '</div>' : '') +
          (r.text ? '<div class="reqtxt">' + esc(String(r.text).slice(0, 300)) + '</div>' : '') +
          (r.reply ? '<div class="reqreply"><b>' + esc(T('reqOwnerReply')) + '</b> ' + esc(String(r.reply).slice(0, 300)) + '</div>' : '') +
          '<div class="reqform2"><textarea class="reqReplyIn" rows="2" placeholder="' + esc(T('reqReplyPh')) + '"></textarea>' +
          '<button class="btn primary reqSendReply" type="button"><span>' + esc(T('reqReplySend')) + '</span></button></div>' +
          '</div>';
      }).join('') : '<div class="soon">' + esc(T('reqNone')) + '</div>');
    wireBack();
    box.querySelectorAll('.reqrow[data-kind="member"]').forEach((row) => {
      const b = row.querySelector('.reqSendReply');
      if (!b) return;
      b.addEventListener('click', async () => {
        const ta = row.querySelector('.reqReplyIn');
        const reply = String((ta && ta.value) || '').trim();
        if (!reply) { toast(T('reqReplyEmpty'), true); return; }
        b.disabled = true;
        try {
          const rid = row.dataset.rid;
          await reqCallAny(['/admin/requests/update', '/requests/reply'], { id: rid, requestId: rid, reply: reply, status: 'done' });
          toast(T('reqReplySent'));
          renderAdminReqs();
        } catch (e) {
          toast(e && e.code === 'not_enabled' ? T('reqNotEnabled') : T('admErrGeneric'), true);
          b.disabled = false;
        }
      });
    });
  }

  function renderTeamScreen() {
    const box = $('#teamScreenBody');
    if (!box) return;
    if (teamGateNeeded()) {
      box.innerHTML = teamGateHtml();
      const g = $('#gateGo');
      if (g) g.addEventListener('click', gateEnter);
      const gi = $('#gateCode');
      if (gi) gi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); gateEnter(); } });
      return;
    }
    box.innerHTML = teamSectionHtml();
    try { wireReqCard(); } catch (e) {}
    try { if (needCodeNow() && canAdmin()) { const ab = $('#adminBody'); if (ab && state.teamTab === 'admin') renderAdmin(); } } catch (e) {}
    $('#btnSync').addEventListener('click', () => syncNow($('#btnSync'), $('#syncStat')));
    const cp = $('#btnCopyCode');
    if (cp) cp.addEventListener('click', async () => {
      const v = (($('#teamCode') || {}).value || '').trim();
      if (!v) return;
      try { await navigator.clipboard.writeText(v); toast(T('shareCopied')); } catch (e) { window.prompt(T('copyCode'), v); }
    });
    const rs = $('#btnResync');
    if (rs) rs.addEventListener('click', () => fullResync(false));
    const pc = $('#brPendingCancel');
    if (pc) pc.addEventListener('click', () => { joinState = 'none'; setJoinPending(false); stopJoinPoll(); renderTeamScreen(); toast(T('brPendingCanceled')); });
    const be = $('#btnBrEnter');
    if (be) be.addEventListener('click', openBrEnter);
    const jb = $('#btnJoinTeam');
    if (jb) jb.addEventListener('click', async () => {
      const el = $('#teamCode');
      const code = ((el && el.value) || '').trim().toUpperCase();
      if (!code) { toast(T('syncNeedCode'), true); if (el) el.focus(); return; }
      await persistTeamCode(code);
      renderTeamScreen();
      openJoinSheet(true);
    });
    $$('.jsShare').forEach(b => b.addEventListener('click', shareTeamCode));
    const accToggle = (headId, bodyId, key) => {
      const head = $(headId), bodyEl = $(bodyId);
      if (!head || !bodyEl) return;
      head.addEventListener('click', () => {
        const open = head.getAttribute('aria-expanded') === 'true';
        head.setAttribute('aria-expanded', open ? 'false' : 'true');
        bodyEl.hidden = open;
        localStorage.setItem(key, open ? '0' : '1');
      });
    };
    wireSyncNote();
    accToggle('#teamHead', '#teamBody', 'dl.teamOpen');
    $$('#teamScreenBody [data-ttab]').forEach(b => b.addEventListener('click', () => {
      state.teamTab = b.dataset.ttab === 'admin' ? 'admin' : 'team';
      try { localStorage.setItem('dl.teamTab', state.teamTab); } catch (e) {}
      renderTeamScreen();
    }));
    wireAddMembersBlock();
    try { wireBrInvite(); } catch (e) {}
    try { paintBell(); } catch (e) {}
    if (!canAdmin() && canAddMembers()) { loadRequests(); }
    if (canAdmin() && state.teamTab === 'admin') {
      state.admin.view = 'list';
      state.admin.current = null;
      renderAdmin();
      loadMembers(true); loadRequests(); askNotifPerm(); scheduleReqPoll();
    }
    refreshTeamMembers().then(n => {
      const box = document.querySelector('.memlist');
      const shown = box ? box.querySelectorAll('.member').length : 0;
      if (n && n !== shown) renderTeamScreen();
    }).catch(() => {});
  }

  async function autoResetLocal() {
    try { sessionStorage.setItem('dl.notice', 'codeChanged'); } catch (e) {}
    try {
      await DB.clearAll();
      await DB.clearProfiles();
    } catch (e) {}
    try { localStorage.clear(); } catch (e) {}
    try {
      if (window.caches) {
        const keys = await caches.keys();
        await Promise.all(keys.map(k => caches.delete(k)));
      }
    } catch (e) {}
    try {
      if (navigator.serviceWorker) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(r => r.unregister()));
      }
    } catch (e) {}
    location.reload();
  }

  /* ارتفاع الهيدر والتاب بار الحقيقي (فيهم الـ safe-area) — الشاشة بتتحسب عليه بدل أرقام ثابتة */
  function syncShellVars() {
    const root = document.documentElement;
    const h = document.querySelector('.topbar'), t = document.querySelector('.tabbar');
    try {
      if (h) {
        const hh = Math.round(h.getBoundingClientRect().height);
        if (hh > 0 && root.style.getPropertyValue('--topH') !== hh + 'px') root.style.setProperty('--topH', hh + 'px');
      }
      /* v10.523 (بند التصميم ٤٨): --tabH ثابت ٦٢px وممنوع يتقاس من الشريط —
         الشريط نفسه ارتفاعه calc(--tabH + --safe-b)، فالقياس كان بيرجّع ٦٢ + الآمن
         وبيغذّي نفسه (حلقة ResizeObserver) وبيختلف من شاشة لشاشة. */
      if (t) {
        const th = Math.round(t.getBoundingClientRect().height);
        const sb = Math.round(parseFloat(getComputedStyle(root).getPropertyValue('--safe-b')) || 0);
        const content = Math.max(0, th - sb);
        if (content > 0 && Math.abs(content - 62) > 6) {
          try { dlog('tabbar_h', { measured: th, safe: sb, content: content }); } catch (e) {}
        }
      }
    } catch (e) {}
  }

  function watchShell() {
    syncShellVars();
    let raf = 0;
    const kick = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(syncShellVars); };
    window.addEventListener('resize', kick, { passive: true });
    window.addEventListener('orientationchange', kick, { passive: true });
    if (window.visualViewport) window.visualViewport.addEventListener('resize', kick, { passive: true });
    if (window.ResizeObserver) {
      const ro = new ResizeObserver(kick);
      const h = document.querySelector('.topbar'), t = document.querySelector('.tabbar');
      if (h) ro.observe(h);
      if (t) ro.observe(t);
    }
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(syncShellVars).catch(() => {});
    setTimeout(syncShellVars, 400);
  }

  /* v10.523e: أي شيت مفتوح وقت تغيير اللغة بيتعاد رسمه فورًا (كان بيفضل بلغة قديمة لحد ما يتقفل ويتفتح) */
  function rerenderOpenSheets() {
    const vis = (sel) => { const el = document.querySelector(sel); return !!(el && !el.hidden); };
    try { if (vis('#notifSheet')) { const t = $('#notifTitle'); if (t) t.textContent = T('notifTitle'); const a = $('#btnNotifAll span'); if (a) a.textContent = T('notifAll'); const p = $('#btnPushOn span'); if (p) p.textContent = T('pushOn'); notifLoad(); } } catch (e) {}
    try { if (vis('#nameSheet')) renderNameSheet(); } catch (e) {}
    try { if (vis('#reviewSheet')) { const rt = $('#revTitle'); if (rt) rt.textContent = T('revTitle'); renderReviewChip(); } } catch (e) {}
    try { if (vis('#codeSheet')) { const ct = $('#codeSheetT'); if (ct) ct.textContent = T('codePick'); } } catch (e) {}
    try { if (vis('#joinSheet')) { const jt = $('#joinTitle'); if (jt) jt.textContent = T('joinTeam'); } } catch (e) {}
    try { if (vis('#searchSheet')) { const st = $('#searchTitle'); if (st) st.textContent = T('search'); } } catch (e) {}
    try { if (state.admin && state.admin.view) renderAdmin(); } catch (e) {}
    try { const cards = document.querySelectorAll('.sheet:not([hidden])'); cards.forEach((c) => { const h = c.querySelector('[data-i18n]'); if (h) { const k = h.getAttribute('data-i18n'); if (k) h.textContent = T(k); } }); } catch (e) {}
  }

  function setLang(lang) {
    /* v10.400: الضغطة اللي بعد إعادة الرسم ممنوع توصل لشريط التنقل */
    try { window.__langSwitchAt = Date.now(); } catch (e) {}
    try { cover('lang_switch', { to: lang, from: (window.I18N && window.I18N.lang) || '' }); } catch (e) {}
    /* v10.389: تغيير اللغة ما يرجّعش المستخدم لأول الصفحة */
    const keepY = (window.pageYOffset || document.documentElement.scrollTop || 0);
    const keepCard = (() => { try { const c = $('#settingsCard'); return c ? c.scrollTop : 0; } catch (e) { return 0; } })();
    I18N.set(lang);
    localStorage.setItem('imeilog.lang', lang);
    applyStatic();
    applyStaticLabels();
    try { applyDataI18n(); } catch (e) {}
    syncShellVars();
    renderList(); renderSend(); refreshFields();
    try { learnPaint(); learnRender(); } catch (e) {}
    if (!$('#settings').hidden) openSettings();
    /* v10.523e: الشيت المفتوح مايفضلش بلغة قديمة — إعادة رسم لكل شيت ظاهر، مش للإعدادات بس */
    try { rerenderOpenSheets(); } catch (e) {}
    try {
      window.scrollTo(0, keepY);
      const c2 = $('#settingsCard'); if (c2) c2.scrollTop = keepCard;
      requestAnimationFrame(() => { try { window.scrollTo(0, keepY); const c3 = $('#settingsCard'); if (c3) c3.scrollTop = keepCard; } catch (e) {} });
    } catch (e) {}
  }

  /* v10.268: أي عنصر عليه data-i18n بياخد نصه من الملف — سايدبار الإدارة وغيره */
  function applyDataI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      const k = el.getAttribute('data-i18n');
      if (!k) return;
      const v = T(k);
      if (v && v !== k) el.textContent = v;
    });
  }

  /* نصوص ثابتة في index.html لازم تتغير مع اللغة */
  function applyStaticLabels() {
    const setTxt = (sel, key) => { const el = document.querySelector(sel); if (el) el.textContent = T(key); };
    /* v10.148: كل نصوص وضع التعلّم الثابتة بقت مربوطة بمفاتيح ترجمة */
    ['#learnSumInlineT:learnSumT', '#learnLogInlineT:learnLogT', '#learnSumT:learnSumT', '#learnLogT:learnLogT',
     '#learnSumSub:learnSumSub', '#learnLogSub:learnLogSub', '#learnSetT:learnSetT', '#learnSetSub:learnSetSub',
     '#learnDevMineT:learnDevMine', '#learnDevAllT:learnDevAll', '#learnStampTxt:learnStampTxt',
     '#learnConfirmT:learnConfirmT', '#lcOkLbl:learnOk', '#lcBackLbl:learnBackEdit',
     '#learnHintTxt:learnHintTxt', '#learnNote:learnNote', '#learnTitle:learnTitle',
     '#learnCamLbl:learnCam', '#learnPickLbl:learnPick', '#camHeadTxt:camHead',
     '#cropScan:learnCropBtn', '#learnSwitchTxt:learnSwitchOn'
    ].forEach((p) => { const i = p.indexOf(':'); setTxt(p.slice(0, i), p.slice(i + 1)); });
    /* v10.204: نصوص شاشة القص والمعاينة بتتغير مع اللغة */
    setTxt('#cropCancel', 'cropCancel');
    setTxt('#cropWhole', 'cropWhole');
    setTxt('#cropBatchStop', 'cropStop');
    setTxt('#cropAuto', cropAutoOn ? 'cropAutoOn' : 'cropAutoOff');
    try {
      const rot = $('#cropRot');
      if (rot) { rot.title = T('cropRot'); rot.textContent = '\u21bb ' + T('cropRot90'); }
      $$('#cropZoom button').forEach((b, i) => { b.textContent = T('zoomN', { n: num(i + 1) }); });
      const hint = $('#cropHint');
      if (hint) hint.textContent = (typeof cropState !== 'undefined' && cropState.noZoom) ? T('cropHintNoZoom') : T('cropHint');
    } catch (e) {}
    setTxt('#btnOpenCam span', 'camStart');
    setTxt('#btnPickMain span', 'camPick');
    setTxt('#btnStart span', 'camStart');
    setTxt('#btnPick span', 'camPick');
    const ph = T('notDetected');
    ['#fCode', '#fName', '#fImei1', '#fImei2', '#fSerial', '#fStorage'].forEach(sel => {
      const el = document.querySelector(sel);
      if (el) el.placeholder = ph;
    });
  }

  function closeSettings() {
    const el = $('#settings');
    if (!el || el.hidden) return;
    el.hidden = true;
    lockBody(false);
    if (history.state && history.state.dlSettings) { try { history.back(); } catch (e) {} }
  }

  function settingsGroup(title, rows, helpKey, cls) {
    return '<div class="setgroup' + (cls ? ' ' + cls : '') + '"><h3>' + esc(title) + (helpKey ? helpIcon(helpKey) : '') + '</h3><div class="setcard">' + rows + '</div></div>';
  }

  /* جسر غلاف الأندرويد: بيظهر صف «إعداد الجهاز / التوجيه» بس لو الجسر موجود.
     على الويب في المتصفح مفيش جسر، فالصف مش بيظهر خالص. */
  function shellDiagReady() {
    try { return !!(window.DeviceLogShell && typeof window.DeviceLogShell.openDiagnostics === 'function'); } catch (e) { return false; }
  }

  function shellReady() {
    try {
      return !!(window.DeviceLogShell && typeof window.DeviceLogShell.openSetup === 'function');
    } catch (e) { return false; }
  }

  function setRow(label, value, helpKey) {
    return '<div class="setrow"><span>' + esc(label) + (helpKey ? helpIcon(helpKey) : '') + '</span><b class="setval" dir="auto">' + esc(value) + '</b></div>';
  }
  /* v10.237: سطر شرح قصير تحت الأوبشن */
  function setDesc(txt) { return '<div class="setdesc">' + esc(txt) + '</div>'; }
  /* v10.523: فعل في مكانه — زرار مش صف تنقّل، فمفيش سهم «‹» */
  /* v10.523: سطر الجهاز بيتحسب وقت الرسم — ومينفعش يفضل مقاس قديم بعد تدوير الشاشة */
  function deviceLine() {
    let lab = devLabel() || '—';
    try {
      const ui2 = uaInfo();
      const plat = platLabel(ui2.platform);
      if (plat && lab.slice(-(plat.length + 3)) === ' · ' + plat) lab = lab.slice(0, -(plat.length + 3));
      const osTxt = ui2.os || plat || '—';
      return lab + ' · ' + osTxt;
    } catch (e) { return lab; }
  }

  function setAct(label, id, cls, helpKey) {
    return '<button class="setact' + (cls ? ' ' + cls : '') + '" id="' + id + '" type="button"><span>' + esc(label) + (helpKey ? helpIcon(helpKey) : '') + '</span></button>';
  }
  /* فعلان على نفس الحاجة (اللوج: يبعت أو ينزّل) في صف واحد */
  function setActPair(a, b) {
    return '<div class="setrow setpair"><span>' + esc(a.label) + '</span><span class="setacts">' +
      '<button class="setact mini" id="' + a.id + '" type="button"><span>' + esc(a.txt) + '</span></button>' +
      '<button class="setact mini" id="' + b.id + '" type="button"><span>' + esc(b.txt) + '</span></button>' +
      '</span></div>';
  }

  function openPinForm(btn) {
    const old = document.getElementById('pinFormBox');
    if (old) { old.remove(); return; }
    const box = document.createElement('div');
    box.id = 'pinFormBox'; box.className = 'card'; box.style.marginTop = '10px';
    /* v10.360: الرقم السري يتكتب مخفي (password) + زرار «إظهار» لو المستخدم عايز يتأكد */
    box.innerHTML = '<div class="card-title pintitle"><span>' + esc(T('pinRow')) + '</span>' +
      '<button type="button" class="pineye" id="pinEye" aria-pressed="false">' + esc(T('pinShow')) + '</button></div>' +
      '<div class="mfield"><label>' + esc(T('pinCurrent')) + '</label><input id="pinCur" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="current-password" placeholder="••••"></div>' +
      '<div class="mfield"><label>' + esc(T('pinNew')) + '</label><input id="pinNew" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password" placeholder="••••"></div>' +
      '<div class="mfield"><label>' + esc(T('pinConfirm')) + '</label><input id="pinNew2" type="password" inputmode="numeric" maxlength="6" dir="ltr" autocomplete="new-password" placeholder="••••"></div>' +
      '<div class="admstat" id="pinStat" hidden></div>' +
      '<button class="btn primary" id="pinSaveBtn" type="button"><span>' + esc(T('pinSave')) + '</span></button>';
    btn.parentElement.insertBefore(box, btn.nextSibling);
    const say = (m, bad) => { const st = $('#pinStat'); if (st) { st.hidden = false; st.className = 'admstat' + (bad ? ' bad' : ''); st.textContent = m; } };
    /* v10.235: تحقق أثناء الكتابة — الطول والتطابق باينين قبل الحفظ */
    const pinLive = () => {
      const pin = (($('#pinNew') || {}).value || '').replace(/\D/g, '');
      const pin2 = (($('#pinNew2') || {}).value || '').replace(/\D/g, '');
      const saveBtn = $('#pinSaveBtn');
      if (!pin && !pin2) { const st = $('#pinStat'); if (st) { st.hidden = true; st.textContent = ''; } if (saveBtn) saveBtn.disabled = false; return; }
      if (pin.length < 4) { say(T('pinLiveShort'), true); if (saveBtn) saveBtn.disabled = true; return; }
      if (pin2 && pin !== pin2) { say(T('pinLiveMismatch'), true); if (saveBtn) saveBtn.disabled = true; return; }
      if (pin2 && pin === pin2) { say(T('pinLiveOk')); if (saveBtn) saveBtn.disabled = false; return; }
      say(T('pinLiveOk')); if (saveBtn) saveBtn.disabled = false;
    };
    ['pinNew', 'pinNew2'].forEach((id) => { const el = $('#' + id); if (el) el.addEventListener('input', pinLive); });
    const eye = $('#pinEye');
    if (eye) eye.addEventListener('click', () => {
      const on = eye.getAttribute('aria-pressed') !== 'true';
      eye.setAttribute('aria-pressed', on ? 'true' : 'false');
      eye.textContent = on ? T('pinHide') : T('pinShow');
      ['pinCur', 'pinNew', 'pinNew2'].forEach((id) => { const el = $('#' + id); if (el) el.type = on ? 'text' : 'password'; });
    });
    const save = $('#pinSaveBtn');
    if (save) save.addEventListener('click', async () => {
      const cur = ($('#pinCur') && $('#pinCur').value || '').replace(/\D/g, '');
      const pin = ($('#pinNew') && $('#pinNew').value || '').replace(/\D/g, '');
      const pin2 = ($('#pinNew2') && $('#pinNew2').value || '').replace(/\D/g, '');
      if (!/^\d{4,6}$/.test(pin)) { say(T('pinLen'), true); return; }
      if (pin !== pin2) { say(T('pinMismatch'), true); return; }
      say(T('admSaving'));
      try {
        const body = cur ? { pin: pin, currentPin: cur } : { pin: pin };
        /* v10.398: نداء الرقم السري بسقف زمني — ممنوع يعلّق الفورم */
        const ctlP = ('AbortController' in window) ? new AbortController() : null;
        const tmoP = ctlP ? setTimeout(() => { try { ctlP.abort(); } catch (e) {} }, 12000) : null;
        let res = null;
        try {
          res = await fetch(SYNC_BASE + '/team/pin', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body), signal: ctlP ? ctlP.signal : undefined });
        } finally { if (tmoP) clearTimeout(tmoP); }
        let d = null; try { d = await res.json(); } catch (e) {}
        if (d && (d.status === 'pin_required' || d.error === 'pin_required')) { say(T('pinCurNeeded'), true); return; }
        if (!res.ok) { say(pinErrorMsg(res.status, d), true); return; }
        say(T('pinSaved'));
        toast(T('pinSaved'));
        $('#pinCur') && ($('#pinCur').value = ''); $('#pinNew') && ($('#pinNew').value = ''); $('#pinNew2') && ($('#pinNew2').value = '');
        try { cover('settings_pin', { branch: 'saved' }); } catch (e2) {}
        try { const box = document.getElementById('pinFormBox'); if (box) box.remove(); } catch (e) {}
        try { if (!$('#settings').hidden) openSettings(); } catch (e) {}
      } catch (e) { say(navigator.onLine === false ? T('syncOffline') : T('admErrGeneric'), true); }
    });
  }

  function setBtn(label, id, cls, helpKey) {
    return '<button class="setbtn' + (cls ? ' ' + cls : '') + '" id="' + id + '" type="button"><span>' + esc(label) + (helpKey ? helpIcon(helpKey) : '') + '</span>' +
      '<svg class="chev" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg></button>';
  }

  function sheetCloseButton(modal) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'setx sheetx';
    btn.setAttribute('data-sheet-close', '');
    btn.setAttribute('aria-label', T('close'));
    btn.textContent = '\u00d7';
    btn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      modal.hidden = true;
      lockBody(false);
      if (modal.id === 'joinSheet') stopJoinPoll();
    });
    return btn;
  }

  function closeSheetByDrag(modal) {
    if (!modal) return;
    haptic('snap');
    if (modal.id === 'settings') { closeSettings(); return; }
    const b = modal.querySelector('[data-sheet-close]');
    if (b) { b.click(); return; }
    modal.hidden = true;
    lockBody(false);
  }

  /* سحب واحد لكل الشيتات: ينزل الشيت من أي مكان فيه، ويقفل بس لو السحب
     عدّى ٢٥% من ارتفاع الشيت أو كان سريع. السلايدرز والجدول الأفقي مستثنيين. */
  function wireSheetDrag(modal) {
    if (!modal || modal.dataset.dragWired === '1') return;
    const card = modal.querySelector('.detail-card, .sheet-card');
    if (!card) return;
    modal.dataset.dragWired = '1';
    const scroller = card.querySelector('.sheet-scroll') || card;
    const scrollable = (el) => {
      if (!el || el === card || el === document.body || !el.getBoundingClientRect) return false;
      const cs = getComputedStyle(el);
      const y = /(auto|scroll)/.test(cs.overflowY) && el.scrollHeight > el.clientHeight + 2;
      const x = /(auto|scroll)/.test(cs.overflowX) && el.scrollWidth > el.clientWidth + 2;
      return y || x;
    };
    const blocked = (el) => {
      if (!el || !el.closest) return false;
      if (el.closest('input[type=range], .setseg, [data-nodrag]')) return true;
      for (let n = el; n && n !== card; n = n.parentElement) if (scrollable(n)) return true;
      return false;
    };
    let y0 = null, x0 = 0, dy = 0, dir = '', active = false, lastY = 0, lastT = 0, vel = 0;
    card.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || blocked(e.target)) { y0 = null; return; }
      const t = e.touches[0];
      y0 = t.clientY; x0 = t.clientX; dy = 0; dir = ''; active = false;
      lastY = t.clientY; lastT = Date.now(); vel = 0;
    }, { passive: true });
    card.addEventListener('touchmove', (e) => {
      if (y0 === null) return;
      const t = e.touches[0];
      const dyy = t.clientY - y0, dxx = t.clientX - x0;
      if (!dir) {
        if (Math.abs(dxx) > 6 && Math.abs(dxx) > Math.abs(dyy)) { dir = 'h'; y0 = null; return; }
        if (Math.abs(dyy) > 6) dir = 'v'; else return;
      }
      if (dir !== 'v') return;
      if (dyy < 0) { y0 = null; return; }
      if ((scroller.scrollTop || 0) > 0) { y0 = null; return; }
      const now = Date.now();
      vel = (t.clientY - lastY) / Math.max(1, now - lastT);
      lastY = t.clientY; lastT = now;
      dy = dyy; active = true;
      if (e.cancelable) e.preventDefault();
      card.style.transition = 'none';
      card.style.transform = 'translateY(' + Math.min(dy, card.offsetHeight) + 'px)';
    }, { passive: false });
    const finish = () => {
      if (y0 === null && !active) return;
      const h = card.offsetHeight || 1;
      const far = dy >= h * 0.25;
      const fast = vel > 0.55 && dy > 24;
      y0 = null; dir = ''; active = false;
      card.style.transition = 'transform .2s cubic-bezier(.22,.61,.36,1)';
      if (far || fast) {
        card.style.transform = 'translateY(' + (h + 60) + 'px)';
        setTimeout(() => { closeSheetByDrag(modal); card.style.transition = ''; card.style.transform = ''; }, 130);
      } else {
        card.style.transform = '';
        setTimeout(() => { card.style.transition = ''; }, 220);
      }
      dy = 0; vel = 0;
    };
    card.addEventListener('touchend', finish);
    card.addEventListener('touchcancel', finish);
  }

  function ensureSheetClose() {
    $$('.detail-modal, .sheet-modal').forEach(modal => {
      if (!modal || modal.id === 'settings') return;
      const card = modal.querySelector('.detail-card, .sheet-card');
      if (!card || card.querySelector('[data-sheet-close], [data-close], .xbtn, .setx')) return;
      const btn = sheetCloseButton(modal);
      const h3 = card.querySelector('h3');
      if (h3) {
        const row = document.createElement('div');
        row.className = 'sheethead';
        h3.parentNode.insertBefore(row, h3);
        row.appendChild(h3);
        row.appendChild(btn);
      } else {
        const row = document.createElement('div');
        row.className = 'sheethead';
        card.insertBefore(row, card.firstChild);
        row.appendChild(btn);
      }
    });
  }

  function openSettings() {
    const n = state.devices.length;
    const cfg = syncCfg();
    const lang = I18N.lang;
    /* v10.523 (مقترح الترتيب المعتمد): ٦ مجموعات بترتيب اللمس — قراءة وتعلّم ← حساب وأمان ←
       بيانات ← دعم ← معلومات ← استرجاع ومسح (منفصلة بحد أحمر). نفس الـ٢٣ عنصر، مفيش إضافة ولا حذف. */
    const pinState = (function () {
      const m = myMember();
      if (!m) return { txt: T('pinNoMember'), act: false };
      const set = m.pinSet !== false;
      const demo = String(m.memberId || m.id || '').indexOf('demo-') === 0;
      return { txt: (set ? T('pinSetOk') : T('pinNotSet')) + (demo ? ' · ' + T('previewTag') : ''), act: true };
    })();
    const learnN = (learnedCache || []).filter((x) => x && /^[cb]:/.test(String(x.key || ''))).length;
    const eanInfo = (function () {
      const m = myMember() || {};
      const isOwner = m.ownerMember === true || m.isOwner === true;
      if (!isOwner) return '';
      const e = eanLearnedCount();
      return num(e.n) + (e.c ? ' · ' + T('eanConflict', { n: num(e.c) }) : '');
    })();
    $('#settingsCard').innerHTML =
      '<div class="sethead plain"><h2>' + esc(T('settings')) + '</h2><button class="setx" id="btnCloseSettings" type="button" aria-label="' + esc(T('close')) + '">\u00d7</button></div>' +
      /* ١) القراءة والتعلّم */
      settingsGroup(T('setGroupRead'),
        '<label class="setrow"><span>' + esc(T('torchAssist')) + '</span><span class="sw' + (torchAssistOn() ? ' on' : '') + '"><input type="checkbox" id="swTorch"' + (torchAssistOn() ? ' checked' : '') + '><i></i></span></label>' +
        '<label class="setrow"><span>' + esc(T('learnMode')) + '</span><span class="sw' + (state.learnMode ? ' on' : '') + '"><input type="checkbox" id="swLearn"' + (state.learnMode ? ' checked' : '') + '><i></i></span></label>' +
        setDesc(T('learnModeShort')) +
        '<label class="setrow"><span>' + esc(T('repeatLast')) + '</span><span class="sw' + (repeatOn() ? ' on' : '') + '"><input type="checkbox" id="swRepeat"' + (repeatOn() ? ' checked' : '') + '><i></i></span></label>' +
        setDesc(T('repeatLastDesc')), 'learned') +
      /* ٢) الحساب والأمان — الرقم السري صف واحد (حالة + تغيير) */
      settingsGroup(T('setGroupAccount'),
        '<div class="setrow"><span>' + esc(T('language')) + '</span><span class="setseg"><button type="button" class="' + (lang === 'ar' ? 'on' : '') + '" data-lang="ar">AR</button><button type="button" class="' + (lang === 'en' ? 'on' : '') + '" data-lang="en">EN</button></span></div>' +
        (pinState.act ? setBtn(T('pinRow') + ' — ' + pinState.txt, 'btnPinSet') : setRow(T('pinRow'), pinState.txt)), 'pin') +
      /* ٣) البيانات — التلات عدّادات في صف واحد، واللوج مش هنا */
      settingsGroup(T('setGroupData'),
        setRow(T('learnRow'), T('learnVal', { m: num(learnN), c: num(corrCount()), r: num(regionCount()) }) + (eanInfo ? ' · ' + T('eanKnown') + ' ' + eanInfo : ''), 'learned') +
        setDesc(T('dscLearned')) +
        '<div class="setrow"><span>' + esc(T('learnDataUp')) + '</span><b class="setval" id="mlUseVal" dir="auto">' + esc(mlUsageLabel()) + '</b></div>' +
        setAct(T('statsRow'), 'btnReadStats') +
        setAct(T('backup'), 'btnBackup') + setDesc(T('dscBackup')), 'backup') +
      /* ٤) الدعم — اللوج صف واحد بفعلين، «فيه مشكلة» زرار هادي مش أساسي */
      settingsGroup(T('setGroupSupport'),
        setActPair({ label: T('logRow'), id: 'btnLogNow', txt: T('logSendShort') }, { label: '', id: 'btnDlog', txt: T('logDownloadShort') }) +
        setDesc(T('logSendDesc')) +
        '<div class="setrow"><span>' + esc(T('recRow')) + '</span><button type="button" class="btn ghost" id="btnRec" style="min-width:auto;padding:0 14px"><span>' + esc(T('recStart')) + '</span></button></div>' +
        '<div class="note">' + esc(T('recHint')) + '</div>' +
        '<button type="button" class="setact ghost" id="btnProblem"><span>' + esc(T('problemBtn')) + '</span></button>' +
        '<div class="note" id="problemNote">' + esc(T('problemNote')) + '</div>') +
      /* ٥) معلومات — حقائق للقراءة + فعل واحد */
      settingsGroup(T('setGroupInfo'),
        setRow(T('version'), APP_VERSION) +
        '<div class="setrow" id="devRow"><span>' + esc(T('deviceOne')) + '</span><b class="setval" dir="auto">' + esc(deviceLine()) + '</b></div>' +
        (function () {
          let st = 'notifOff';
          try {
            if (!('Notification' in window)) st = 'pushUnsupported';
            else if (Notification.permission === 'granted') st = (pushState === 'pushOk' ? 'pushOk' : (pushState && pushState !== 'pushDenied' ? pushState : 'notifOn'));
            else if (Notification.permission === 'denied') st = 'pushDenied';
            else st = 'notifAsk';
          } catch (e) { st = 'notifOff'; }
          return setRow(T('notifRow'), T(st));
        })() +
        (shellDiagReady() ? setAct(T('diagApp'), 'btnDiagApp') : '') +
        setAct(T('checkUpdate'), 'btnCheck'), 'diag') +
      /* ٦) استرجاع ومسح — منفصلة بحد أحمر */
      settingsGroup(T('setGroupReset'),
        setAct(T('restore'), 'btnRestore', 'danger') +
        '<input type="file" id="restoreIn" accept="application/json,.json" hidden>' +
        setAct(T('trashRow', { n: num(trashList().length) }), 'btnTrash', 'danger') +
        '<div class="setdesc" id="trashBox" hidden></div>' +
        setAct(T('corrClear'), 'btnClearCorr', 'danger') +
        setAct(T('resetDefaults'), 'btnResetDefaults', 'danger'), 'backup', 'danger-group') +
      (shellReady() ? settingsGroup(T('setGroupDevice'), setBtn(T('setupRow'), 'btnSetup')) : '') +
      '';

    const el = $('#settings');
    el.hidden = false;
    lockBody(true);
    try { history.pushState({ dlSettings: 1 }, ''); } catch (e) {}

    $$('#settingsCard [data-lang]').forEach(b => b.addEventListener('click', () => setLang(b.dataset.lang)));
    /* v10.204: سطر «آخر المحذوفات» — قايمة قابلة للاسترجاع */
    try {
      const tb = $('#btnTrash');
      if (tb) tb.addEventListener('click', () => {
        const box = $('#trashBox');
        if (!box) return;
        const list = trashList().slice().reverse();
        if (!list.length) { box.hidden = false; box.textContent = T('trashEmpty'); return; }
        box.hidden = false;
        box.innerHTML = list.map((x) => {
          const r = (x && x.rec) || {};
          const last4 = String(r.imei1 || r.serial || '').replace(/\D/g, '').slice(-4);
          const when = x && x.at ? ago(x.at) : '';
          return '<div class="trashrow"><span>' + esc((r.name || r.code || '—') + (last4 ? ' · …' + last4 : '') + (when ? ' · ' + when : '')) + '</span>' +
            '<button type="button" class="trashundo" data-tid="' + esc(r.id || '') + '">' + esc(T('undo')) + '</button></div>';
        }).join('');
        box.innerHTML += '<button type="button" class="trashclear" id="trashClear">' + esc(T('trashClear')) + '</button>';
        const tc = box.querySelector('#trashClear');
        if (tc) tc.addEventListener('click', () => {
          askYesNo(T('trashClearAsk'), T('trashClearYes'), () => {
            const keep = trashList();
            try { localStorage.setItem(TRASH_KEY, '[]'); } catch (e) {}
            toast(T('trashCleared'), false, T('undo'), () => {
              try { localStorage.setItem(TRASH_KEY, JSON.stringify(keep)); } catch (e) {}
              toast(T('undoDone')); openSettings();
            });
            openSettings();
          });
        });
        box.querySelectorAll('[data-tid]').forEach((b2) => b2.addEventListener('click', async () => {
          const ok = await trashRestore(b2.dataset.tid);
          toast(ok ? T('undoDone') : T('undoFail'), !ok);
          openSettings();
        }));
      });
    } catch (e) {}
    const bcc = $('#btnClearCorr');
    if (bcc) bcc.addEventListener('click', async () => {
      /* v10.389: مسح التصحيحات بيسأل الأول، وبعد المسح فيه «تراجع» بيرجّعهم */
      await loadLearned();
      /* v10.399: نفس فلتر المسح بالظبط — br: و gl: — وإلا الزرار بيقول «مفيش» والعدّاد بيقول ٢٣ */
      const isFixKey = (x) => { const k = String(x && x.key || ''); return k.indexOf('br:') === 0 || k.indexOf('gl:') === 0; };
      const snap = (learnedCache || []).filter(isFixKey).map(x => Object.assign({}, x));
      if (!snap.length) { toast(T('corrNone')); return; }
      askYesNo(T('corrClearAsk', { n: num(snap.length) }), T('corrClearYes'), async () => {
        const n = await clearBrandFixes();
        openSettings();
        toast(T('corrCleared', { n: num(n) }), false, T('undo'), async () => {
          try {
            await DB.putProfiles(snap);
            learnedCache = null;
            await loadLearned();
            openSettings();
            toast(T('undoDone'));
          } catch (e) { toast(T('undoFail'), true); }
        });
      });
    });
    const rdb = $('#btnResetDefaults');
    if (rdb) rdb.addEventListener('click', () => {
      askYesNo(T('resetAsk'), T('resetYes'), () => {
        try {
          /* v10.398: المفاتيح اللي المفاتيح بتقراها فعلاً — learnOn و repeatLast */
          state.learnMode = false;
          localStorage.setItem('dl.learnOn', '0');
          localStorage.setItem('dl.learnMode', '0');
          localStorage.setItem('dl.repeatLast', '0');
          localStorage.setItem('dl.repeat', '0');
          localStorage.setItem('dl.torchAssist', '0');
        } catch (e) {}
        try { learnPaint(); } catch (e) {}
        openSettings();
        toast(T('resetDone'));
      });
    });
    $('#btnCloseSettings').addEventListener('click', closeSettings);
    const pinBtn = $('#btnPinSet');
    if (pinBtn) pinBtn.addEventListener('click', () => openPinForm(pinBtn));
    const lnBtn = $('#btnLogNow');
    if (lnBtn) lnBtn.addEventListener('click', () => { sendLogNow(lnBtn); });
    const diagBtn = $('#btnDiagApp');
    if (diagBtn) diagBtn.addEventListener('click', () => {
      try { window.DeviceLogShell.openDiagnostics(); } catch (e) {}
    });
    const dlBtn = $('#btnDlog');
    if (dlBtn) dlBtn.addEventListener('click', dlogExport);
    /* صفحة مزامنة الفريق اتشالت من الإعدادات — المزامنة مكانها شاشة الفريق */
    const setupBtn = $('#btnSetup');
    if (setupBtn) setupBtn.addEventListener('click', () => {
      try {
        if (!shellReady()) return;
        window.DeviceLogShell.openSetup();
        toast(T('setupOpened'));
      } catch (e) {}
    });
    $('#btnCheck').addEventListener('click', async () => {
      const b = $('#btnCheck span');
      b.textContent = T('checking');
      let out = null;
      try { out = await checkForUpdate(); } catch (e) { out = null; }
      b.textContent = T('checkUpdate');
      /* v10.401: الرسالة على حسب النتيجة الحقيقية — مفيش «آخر نسخة» من غير مقارنة */
      if (!out || out.error || !out.remote) toast(T('updCheckFailed'), true);
      else if (!out.newer) toast(T('upToDate'));
    });
    const swL = $('#swLearn');
    if (swL) swL.addEventListener('change', (e) => {
      /* v10.165: نفس سويتش وضع التعلّم اللي في الشاشة — حالة واحدة مشتركة ومحفوظة */
      learnSetOn(e.target.checked, true);
      try { actOp('swLearn', true, 'learn: ' + e.target.checked); } catch (er) {}
      try { cover('settings_switch', { key: 'dl.learnOn', on: !!e.target.checked }); } catch (er) {}
      const sw = e.target.closest('.sw');
      if (sw) sw.classList.toggle('on', e.target.checked);
      try { toast(e.target.checked ? T('learnOnToast') : T('learnOffToast')); } catch (err) {}
    });
    const stBtn = $('#btnReadStats');
    if (stBtn) stBtn.addEventListener('click', () => { closeSettings(); openReadStats(); });
    const swT = $('#swTorch');
    if (swT) swT.addEventListener('change', (e) => {
      localStorage.setItem('dl.torchAssist', e.target.checked ? '1' : '0');
      try { actOp('swTorch', true, 'torch: ' + e.target.checked); } catch (er) {}
      try { cover('settings_switch', { key: 'dl.torchAssist', on: !!e.target.checked }); } catch (er) {}
      const w = e.target.closest('.sw'); if (w) w.classList.toggle('on', e.target.checked);
      /* v10.398: كل مفتاح بيقول إنه اتغير */
      try { toast(e.target.checked ? T('swOn') : T('swOff')); } catch (err) {}
    });
    /* v10.420: ليسنر واحد بس لسويتش «كرر آخر اختيار» — كان متسجل مرتين */
    const swR = $('#swRepeat');
    if (swR) swR.addEventListener('change', (e) => {
      localStorage.setItem('dl.repeatLast', e.target.checked ? '1' : '0');
      try { actOp('swRepeat', true, 'repeat: ' + e.target.checked); } catch (er) {}
      try { cover('settings_switch', { key: 'dl.repeatLast', on: !!e.target.checked }); } catch (er) {}
      const sw = e.target.closest('.sw');
      if (sw) sw.classList.toggle('on', e.target.checked);
      if (e.target.checked) { try { applyLastChoices(); } catch (err) {} }
      try { toast(e.target.checked ? T('swOn') : T('swOff')); } catch (err) {}
    });
    $('#btnBackup').addEventListener('click', doBackup);
    $('#btnRestore').addEventListener('click', () => $('#restoreIn').click());
    $('#restoreIn').addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
        try { window.__pickSrc = 'fileCam'; } catch (er) {}
        try { window.__pickSrc = 'fileIn'; } catch (er) {}
        try { window.__pickSrc = 'fileInMain'; } catch (er) {}
      if (f) doRestore(f);
      e.target.value = '';
    });
    const cc = $('#btnChangeCode');
    if (cc) cc.addEventListener('click', openCodeSheet);
    const ap = $('#btnAdminPage');
    /* مدخل صفحة رؤساء الأقسام اتشال — كل حاجة بقت في تاب «رؤساء الأقسام» جوه صفحة الفريق */

  }

  function openCodeSheet() { return;   /* v10.270: اتشال */
  }
  function openCodeSheetOld() {
    /* v7: مفيش شاشة كود فريق — الشيب بيودّي لتاب الفريق */
    if (BRANCHES_ON) {
      const t = Array.prototype.slice.call(document.querySelectorAll('.tab')).filter(function (b) { return b.dataset.tab === 'team'; })[0];
      if (t) t.click();
      return;
    }
    const sheet = $('#codeSheet');
    if (!sheet) return;
    const inp = $('#codeSheetIn');
    if (inp) inp.value = '';
    const st = $('#codeSheetStat');
    if (st) { st.hidden = true; st.textContent = ''; }
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    setTimeout(() => { const i = $('#codeSheetIn'); if (i) i.focus(); }, 200);
  }

  function showTransferStep(n, code) {
    const card = $('#codeSheet').querySelector('.detail-card');
    if (!card) return;
    card.innerHTML =
      '<h3>' + esc(T('transferTitle')) + '</h3>' +
      '<div class="soon">' + esc(T('transferAsk', { n: num(n) })) + '</div>' +
      '<button class="btn primary" id="transferYes" type="button"><span>' + esc(T('transferYes')) + '</span></button>' +
      '<button class="btn ghost" id="transferNo" type="button"><span>' + esc(T('transferNo')) + '</span></button>';
    $('#transferYes').addEventListener('click', async () => {
      let rows = [];
      try { rows = await DB.all(); } catch (e) { rows = state.devices || []; }
      for (const d of rows) {
        if (d.deleted) continue;
        d.memberId = null;
        d.dirty = true;
        d.updatedAt = Date.now();
        try { await DB.update(d); } catch (e) {}
      }
      state.devices = rows;
      localStorage.removeItem('dl.member');
      closeCodeSheet();
      toast(T('transferDone'));
      renderTeamScreen();
      syncNow(null, null, false);
    });
    $('#transferNo').addEventListener('click', () => {
      closeCodeSheet();
      toast(T('codeSaved'));
      renderTeamScreen();
      syncNow(null, null, false);
    });
  }

  function closeCodeSheet() {
    const sheet = $('#codeSheet');
    if (sheet) sheet.hidden = true;
    lockBody(false);
  }

  async function submitTeamCode(v) {
    const code = String(v || '').trim();
    const st = $('#codeSheetStat');
    const bad = (msg) => { if (st) { st.hidden = false; st.className = 'admstat bad'; st.textContent = msg; } };
    if (!code) { bad(T('syncNeedCode')); return; }
    if (st) { st.hidden = false; st.className = 'admstat'; st.textContent = T('admSaving'); }
    try {
      const res = await fetch(SYNC_BASE + '/team/status?deviceId=' + encodeURIComponent(deviceId()), { headers: { 'x-team-code': code } });
      if (res.status === 401) { bad(T('syncBadCode')); return; }
      if (!res.ok) { bad(T('syncFailFriendly')); return; }
      const localCount = (state.devices || []).filter(d => !d.deleted).length;
      await persistTeamCode(code);
      syncStateSet('');
      if (localCount) { showTransferStep(localCount, code); return; }
      closeCodeSheet();
      toast(T('codeSaved'));
      renderTeamScreen();
      syncNow(null, null, false);
    } catch (e) {
      bad(T('syncFail'));
    }
  }

  function openAdminPage() {
    $('#settingsCard').innerHTML =
      '<div class="sethead"><button class="setx" id="admPageBack" type="button" aria-label="' + esc(T('admBack')) + '">\u2039</button><h2>' + esc(T('admin')) + '</h2></div>' +
      '<div id="adminBody"><div class="adm-loading">' + esc(T('admSaving')) + '</div><div class="admstat" id="admStat" hidden></div></div>';
    $('#admPageBack').addEventListener('click', openSettings);
    renderAdmin();
    if (canAdmin()) { loadMembers(true); loadRequests(); askNotifPerm(); scheduleReqPoll(); }
  }

  /* v10.262: بصمة محتوى للصورة — SHA-256 لو متاح، وإلا بديل ثابت (مقاس + أول/آخر بايت) */
  async function fileFingerprint(file) {
    try {
      const buf = await file.arrayBuffer();
      if (window.crypto && window.crypto.subtle && window.crypto.subtle.digest) {
        const d = await window.crypto.subtle.digest('SHA-256', buf);
        const a = Array.from(new Uint8Array(d)).slice(0, 16);
        return a.map((x) => x.toString(16).padStart(2, '0')).join('');
      }
      const head = Array.from(new Uint8Array(buf.slice(0, 512)));
      const tail = Array.from(new Uint8Array(buf.slice(Math.max(0, buf.byteLength - 512))));
      return 'fb:' + buf.byteLength + ':' + head.join(',') + ':' + tail.join(',');
    } catch (e) { return ''; }
  }
  /* بيرجّع الملفات غير المكررة: لا تكرار جوه نفس الاختيار، ولا مع اللي في الطابور الحالي */
  async function dedupeFiles(list) {
    /* البصمات بتتحفظ مع وقتها: بنمنع التكرار جوه نفس الاختيار، ومع اللي في الطابور،
       ومع أي صورة اتختارت في آخر ١٠ دقايق (بعد كده مسموح لو المستخدم عايز يعيدها بنفسه) */
    const now = Date.now();
    const TTL = 10 * 60 * 1000;
    const seen = {};
    (state.seenHashes || []).forEach((x) => {
      const h = (typeof x === 'string') ? x : (x && x.h);
      const at = (typeof x === 'string') ? now : (x && x.at) || 0;
      if (h && now - at < TTL) seen[h] = at;
    });
    const inQueue = {};
    try { ((state.batch && state.batch.files) || []).forEach((f) => { if (f && f.__fp) inQueue[f.__fp] = 1; }); } catch (e) {}
    const out = [];
    for (const f of list) {
      const h = await fileFingerprint(f);
      if (h) { try { Object.defineProperty(f, '__fp', { value: h, configurable: true }); } catch (e) { f.__fp = h; } }
      if (h && (seen[h] || inQueue[h])) { try { dlog('dup_image_skip', { name: String(f.name || '').slice(0, 40), size: f.size || 0 }); } catch (e) {} continue; }
      if (h) seen[h] = now;
      out.push(f);
    }
    state.seenHashes = Object.keys(seen).slice(-200).map((h) => ({ h: h, at: seen[h] }));
    return out;
  }

  /* ---------------- wiring ---------------- */
  function wire() {
    $$('.tab').forEach(b => b.addEventListener('click', () => {
      /* v10.400: بعد تبديل اللغة الشيت بيتعاد رسمه، والضغطة اللي بعدها كانت بتوصل لشريط التنقل
         وتغيّر التبويب — بنتجاهلها لثانية */
      if (Date.now() - (window.__langSwitchAt || 0) < 600) return;
      setTab(b.dataset.tab);
    }));

    $('#btnSettings').addEventListener('click', openSettings);
    /* خانة الاسم بقت منتقي: الضغط عليها يفتح قايمة الموديلات (إلا في وضع الكتابة اليدوية) */
    const nameEl2 = $('#fName');
    if (nameEl2) nameEl2.addEventListener('click', () => { if (state.manualName !== true) { haptic('tap'); openNameSheet(); } });
    $('#camToggle').addEventListener('click', () => { camAllowedSet(true); if (sheetIsOpen) { closeReviewSheet(); retakePhoto(); return; } if (state.camCollapsed) openCamScreen(); else closeCamScreen(); });
    /* شيت المراجعة: خلفية أو سحب لتحت = رجوع للكاميرا */
    if ($('#rvBd')) $('#rvBd').addEventListener('click', () => { closeReviewSheet(); retakePhoto(); });
    if ($('#rvGrip')) {
      /* سحب الهاندل: pointer events (بتشتغل للمس والماوس) — فوق ٧٠ بكسل يقفل الشيت */
      let y0 = 0, dy = 0, dragging = false;
      const card = $('#rvCard');
      const grip = $('#rvGrip');
      grip.addEventListener('pointerdown', (e) => {
        dragging = true; y0 = e.clientY; dy = 0;
        try { grip.setPointerCapture(e.pointerId); } catch (err) {}
        if (card) card.style.transition = 'none';
      });
      grip.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        dy = Math.max(0, e.clientY - y0);
        if (card) card.style.transform = 'translateY(' + dy + 'px)';
      });
      const endDrag = () => {
        if (!dragging) return;
        dragging = false;
        if (card) { card.style.transition = ''; card.style.transform = ''; }
        if (dy > 70) { closeReviewSheet(); retakePhoto(); }
      };
      grip.addEventListener('pointerup', endDrag);
      grip.addEventListener('pointercancel', endDrag);
    }
    /* تفاصيل: الباقي مستخبي تحت زرار واحد */
    if ($('#btnDetails')) $('#btnDetails').addEventListener('click', () => {
      const b = $('#detailsBody'), t = $('#btnDetails');
      if (!b) return;
      const open = b.hidden;
      b.hidden = !open;
      if (t) t.setAttribute('aria-expanded', open ? 'true' : 'false');
      rvSyncFootPad();
      if (open) setTimeout(() => { try { b.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {} }, 120);
    });

    const openBtn = $('#btnOpenCam');
    if (openBtn) openBtn.addEventListener('click', () => { camAllowedSet(true); openCamScreen(); });

    $('#namePick').addEventListener('click', openNameSheet);
    $('#nsSearch').addEventListener('input', (e) => { nsQuery = e.target.value; renderNameSheet(); });
    $('#nsBrandField').addEventListener('click', () => toggleBrandList());
    $('#nsOwn').addEventListener('click', () => { state.manualName = true; closeNameSheet(); refreshFields(); $('#fName').focus(); });
    $('#nameSheet').querySelector('[data-close]').addEventListener('click', closeNameSheet);
    $('#updateNow').addEventListener('click', () => {
      if (hasUnsaved() && !window.confirm(T('updateConfirm'))) return;
      forceUpdateChecked();
    });

    $('#btnLang').addEventListener('click', () => {
      try { I18N.set(I18N.lang === 'ar' ? 'en' : 'ar'); }
      catch (e) { softFail('langToggle', e, 'langFail'); return; }
    try { localizeStatic(); } catch (e) {}
      applyStatic();
      applyStaticLabels();
      refreshFields();
      renderList();
      renderSend();
      try { learnPaint(); learnRender(); } catch (e) {}
    });

    const legacyLearn = $('#btnLearn');
    if (legacyLearn) legacyLearn.addEventListener('click', toggleLearn);

    $('#btnAuto').addEventListener('click', () => {
      tkLoad();
      tkState.auto = !tkState.auto;
      tkState.manual = false;
      tkSave();
      tkApply();
      haptic('tap');
      toast(tkState.auto ? T('tkAutoOn') : T('tkAutoOff'));
    });

    $('#btnTorch').addEventListener('click', async () => {
      const on = await Scanner.toggleTorch();
      const b = $('#btnTorch');
      b.classList.toggle('on', on);
      b.querySelector('span').textContent = on ? T('torchOn') : T('torch');
      b.style.background = on ? 'rgba(61,220,132,.92)' : '';
      b.style.color = on ? '#052A15' : '';
    });

    $('#camState').addEventListener('click', () => {
      chipTaps++;
      clearTimeout(chipTapTimer);
      chipTapTimer = setTimeout(() => { chipTaps = 0; }, 1800);
      if (chipTaps >= 4) {
        chipTaps = 0;
        debugOpen = !debugOpen;
        $('#camDebug').hidden = !debugOpen;
        refreshDebug();
      }
    });

    $('#btnStart').addEventListener('click', async () => {
      camAllowedSet(true);
      if (Scanner.isActive()) {
        dlog('cam_stop');
        Scanner.stop();
        stopWatchdogs();
        try { clearInterval(window.__camStall); } catch (e) {}
        clearHint();
        $('#camWrap').classList.add('idle');
        $('#camState').className = 'chip';
        $('#camState').textContent = T('camIdle');
        $('#btnStart span').textContent = T('camStart');
        $('#btnShot').disabled = true;
        $('#btnTorch').hidden = true;
        try { const lb3 = $('#btnLens'); if (lb3) lb3.hidden = true; } catch (e) {}
        stopGuide();
        setCamZoom(1);
        setCamCollapsed(true);
        return;
      }
      const ok = await Scanner.start($('#cam'), handleCode, (st) => {
        const el = $('#camState');
        if (st === 'live') { try { clearTimeout(window.__camStartWd); } catch (e) {} $('#btnShot').disabled = false; el.className = 'chip live'; el.textContent = T('camLive'); showHint(T('camHintLive'), 'info'); const fb = $('#btnCamFallback'); if (fb) fb.hidden = true; }
        else if (st === 'starting') { el.className = 'chip'; el.textContent = T('camStarting'); }
        else if (st === 'denied') {
          $('#btnShot').disabled = true; el.className = 'chip'; el.textContent = T('camDeniedShort');
          /* v10.209: WebView على أندرويد بيرفض الكاميرا لو الغلاف مش ضابط onPermissionRequest */
          let wv = false; try { wv = !!(window.Scanner && Scanner.isWebView && Scanner.isWebView()); } catch (e) {}
          showHint(wv ? T('camWebView') : T('camDenied'), 'warn');
          showCamFallback();
        }
        else if (st === 'unsupported') { $('#btnShot').disabled = true; el.className = 'chip'; el.textContent = T('camUnsupportedShort'); showHint(T('camUnsupported'), 'warn'); if (camReallyUnavailable()) showCamFallback(); }
        else if (st === 'error') { $('#btnShot').disabled = true; el.className = 'chip'; el.textContent = T('camErrorShort'); showHint(T('camError'), 'warn'); if (camReallyUnavailable()) showCamFallback(); }
        else { el.className = 'chip'; el.textContent = T('camIdle'); }
      });
      dlog('cam_start', ok ? 'ok' : 'fail');
      /* v10.345: لو الكاميرا عدّت ٦ ثواني ومفيش «live»، الشريط ميفضلش «جارٍ تشغيل الكاميرا…» */
      try {
        clearTimeout(window.__camStartWd);
        window.__camStartWd = setTimeout(() => {
          const el = $('#camState');
          if (!el) return;
          if (el.textContent === T('camStarting')) {
            el.className = 'chip';
            el.textContent = T('camErrorShort');
            try { showHint(T('camError'), 'warn'); } catch (e) {}
            try { if (camReallyUnavailable()) showCamFallback(); } catch (e) {}
            try { const b = $('#btnStart'); if (b) b.hidden = false; } catch (e) {}
          }
        }, 6000);
      } catch (e) {}
      if (ok) {
        try { const st = Scanner.settings ? Scanner.settings() : null; dlog('cam_stream', { w: st && st.w, h: st && st.h, aspect: st && +((st.aspect || 0).toFixed(3)) }); } catch (e) {}
        setCamCollapsed(false);
        $('#camWrap').classList.remove('idle');
        try { startCamStallWatch(); } catch (e) {}
        $('#btnStart span').textContent = T('camStop');
        $('#btnShot').disabled = false;
        $('#btnTorch').hidden = !Scanner.torchAvailable();
        /* v10.387: زرار تبديل عدسة الخلف — بيظهر بس لو فيه اتنين خلف شغالين فعلًا */
        try { const lb2 = $('#btnLens'); if (lb2) lb2.hidden = true; } catch (e) {}
        setTimeout(() => { try { Scanner.probeRear(); } catch (e) {} }, 1400);
        startWatchdogs();
        Scanner.loadWasm().catch(() => showHint(T('decoderFail')));
        syncCamAspect();
        $('#cam').addEventListener('loadedmetadata', syncCamAspect);
        setTimeout(syncCamAspect, 600);
        startGuide();
        try { bcStartLive(); } catch (e) {}
      }
    });

    $('#btnRetake').addEventListener('click', () => { camAllowedSet(true); retakePhoto(); });
    /* v10.387: مفيش تبديل أمامي/خلف خالص (طلب مجدي) — بس بين كاميرات الخلف */
    try {
      document.addEventListener('dl:rearlenses', (ev) => {
        const b = $('#btnLens'); if (!b) return;
        const n = (ev && ev.detail && ev.detail.count) || 0;
        b.hidden = !(n >= 2);
      });
      const lensBtn = $('#btnLens');
      if (lensBtn) lensBtn.addEventListener('click', async () => {
        lensBtn.disabled = true;
        let ok = false;
        try { ok = await Scanner.switchRear(); } catch (e) { ok = false; }
        lensBtn.disabled = false;
        if (!ok) { lensBtn.hidden = true; toast(T('camLensNone'), true); }
        else { try { syncCamAspect(); } catch (e) {} }
      });
    } catch (e) {}
    try { wireDesktopNav(); } catch (e) {}
    if ($('#btnLiveRead')) $('#btnLiveRead').addEventListener('click', async (ev) => {
      try { ev.preventDefault(); ev.stopPropagation(); } catch (e) {}
      try { haptic('tap'); } catch (e) {}
      try { await liveReadPass(); } catch (e) {}
    });
    if ($('#btnReread')) $('#btnReread').addEventListener('click', () => { rereadFromReview(); });
    $('#jobBtn').addEventListener('click', () => {
      if (state.job && state.job.state === 'failed') { retakePhoto(); return; }
      openReviewSheet();
      const el = $('#fImei1');
      if (el) { el.scrollIntoView({ block: 'center' }); }
    });
    try {
      window.addEventListener('error', (e) => {
        try { reportJsError(e.message || (e.error && e.error.message), (e.error && e.error.stack) || (e.filename + ':' + e.lineno), e.filename); } catch (err) {}
      });
      window.addEventListener('unhandledrejection', (e) => {
        const r = e && e.reason;
        try { reportJsError((r && r.message) || String(r), r && r.stack, ''); } catch (err) {}
      });
    } catch (e) {}
    try { tkLoad(); tkWire(); tkApply(); } catch (e) {}
    try { wireFieldChips(); } catch (e) {}
    try { wireTeamSwipe(); } catch (e) {}

    /* v10.133: مدخل التعلّم الوحيد + شاشة التعلّم + شيت التأكيد */
    try {
      const openLearn = () => learnOpenScreen();
      const b1 = $('#btnLearnOpen');
      if (b1) {
        /* ضغطة واحدة = تشغيل/إطفاء على طول. ضغطة مطوّلة = شاشة العينات والملخص */
        let holdT = null, held = false;
        const startHold = () => {
          held = false;
          clearTimeout(holdT);
          holdT = setTimeout(() => { held = true; try { haptic('tap'); } catch (e) {} learnOpenScreen(); }, 550);
        };
        const endHold = () => { clearTimeout(holdT); };
        b1.addEventListener('pointerdown', startHold);
        b1.addEventListener('pointerup', endHold);
        b1.addEventListener('pointerleave', endHold);
        b1.addEventListener('pointercancel', endHold);
        b1.addEventListener('click', () => { if (held) { held = false; return; } toggleLearn(); });
      }
      const b2 = $('#learnPill'); if (b2) b2.addEventListener('click', openLearn);
      const bk = $('#learnBack'); if (bk) bk.addEventListener('click', () => setTab('scan'));
      const sumT = $('#learnSumToggle');
      if (sumT) sumT.addEventListener('click', () => {
        const box = $('#learnSumInline'); if (!box) return;
        const open = box.hidden;
        box.hidden = !open;
        sumT.setAttribute('aria-expanded', open ? 'true' : 'false');
        sumT.classList.toggle('closed', !open);
      });
      const setT = $('#learnSetToggle');
      if (setT) setT.addEventListener('click', () => {
        const box = $('#learnDevRow'); if (!box) return;
        const open = box.hidden;
        box.hidden = !open;
        setT.setAttribute('aria-expanded', open ? 'true' : 'false');
        setT.classList.toggle('closed', !open);
      });
      const dm = $('#learnDevMine'); if (dm) dm.addEventListener('click', () => { learnFilter = 'mine'; learnRender(); });
      const da = $('#learnDevAll'); if (da) da.addEventListener('click', () => { learnFilter = 'all'; learnRender(); });
      const logT = $('#learnLogToggle');
      if (logT) logT.addEventListener('click', () => {
        const box = $('#learnLogInline'); if (!box) return;
        const open = box.hidden;
        box.hidden = !open;
        logT.setAttribute('aria-expanded', open ? 'true' : 'false');
        logT.classList.toggle('closed', !open);
      });
      const tg = $('#learnToggle'); if (tg) tg.addEventListener('change', (e) => {
        learnSetOn(e.target.checked);
        const st = $('#learnSwitchTxt');
        if (st) st.textContent = e.target.checked ? T('learnSwitchOn') : T('learnSwitchOff');
      });
      const lc = $('#learnCam'); if (lc) lc.addEventListener('click', () => { camAllowedSet(true); setTab('scan'); openCamScreen(); });
      const lfile = $('#learnFile');
      if (lfile) lfile.addEventListener('change', (e) => {
        const f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        setTab('scan');
        openCrop(f);
      });
      const lcClose = $('#lcClose'); if (lcClose) lcClose.addEventListener('click', () => { learnPending = null; learnConfirmClose(); });
      const lcBack = $('#lcBack'); if (lcBack) lcBack.addEventListener('click', () => { learnPending = null; learnConfirmClose(); });
      const lcOk = $('#lcOk'); if (lcOk) lcOk.addEventListener('click', () => { learnSaveNow(); });
      const logEl = $('#learnLog');
      if (logEl) logEl.addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-del]');
        if (!btn) return;
        const id = btn.getAttribute('data-del');
        if (!id) return;
        if (!confirm(T('learnDelQ'))) return;
        await learnDelRec(id);
        toast(T('learnDeleted'));
        try { learnRefRebuild(await learnAll()); } catch (e) {}
        learnRender();
      });
    } catch (e) {}
    $('#btnShot').addEventListener('click', async () => {
      camAllowedSet(true);
      if (!Scanner.isActive()) { const st = $('#btnStart'); if (st) st.click(); return; }
      /* قارئ الباركود اللايف بيقف لحظة التصوير عشان مايزاحمش التحليل */
      try { bcStopLive(); } catch (e) {}
      haptic('shot');
      const el = $('#camState');
      const shot = $('#btnShot');
      el.textContent = T('stepCapture');
      clearHint();
      if (shot) shot.disabled = true;
      // الحالة تظهر فورًا قبل أي شغل
      try { window.__tShot = Date.now(); window.__firstImeiMs = null; } catch (e) {}
      dlog('shot_click');
      showShotProgress(true, 6, T('stepCapture'));
      jobSet('running', 6, T('stepCapture'));
      /* v10.345: زرار الرجوع يبان مشغول أثناء القراءة بدل ما يبان مش مستجيب */
      try { const tg = $('#camToggle'); if (tg) { tg.classList.add('busy'); tg.setAttribute('aria-busy', 'true'); } } catch (e) {}
      showLabelBox(null);
      clearHint();
      const setStep = (k) => { try { el.textContent = T(k); } catch (e) {} };
      try {
        // ١) صورة ثابتة بأقصى دقة متاحة — v10.173: قفل فوكس + ٤ لقطات وناخد الأوضح
        let shot0 = null;
        try { await Scanner.prepareShot(); } catch (e) {}
        let earlyCodes = null, earlyStarted = false;
        try {
          shot0 = await Scanner.captureSharpest($('#cam'), burstN(4), null);   /* v10.210: شيلنا codes_early — كانت بتضيع ~١.٢ ثانية وترجع صفر */
          if (false) {
            /* v10.176: فك الباركود يبدأ من أول لقطة، مش بعد ما البيرست كله يخلص */
            if (earlyStarted || !cand) return;
            earlyStarted = true;
            const tEarly = Date.now();
            Scanner.decodeFast(cand.c, cand.w, cand.h).then((cs) => {
              earlyCodes = cs || [];
              dlog('codes_early', { ms: Date.now() - tEarly, n: earlyCodes.length });
              if (earlyCodes.length) {
                try { handleCodes(earlyCodes); el.textContent = T('codesFound', { n: earlyCodes.length }); renderCamChips(); } catch (e) {}
                try { if (state.draft.imei1 && !window.__firstImeiMs) window.__firstImeiMs = Date.now() - window.__tShot; } catch (e) {}
              }
            }).catch(() => {});
          }
          /* إضاءة ضعيفة؟ فلاش مساعد (لو الاختيار متفعّل) ولقطة تانية */
          try {
            /* v10.295: ممنوع تشغيل الفلاش تلقائيًا — كان بيولّع لوحده على موبايل مجدي.
               المساعد بقى يكتفي بلقطة تانية أطول بدون فلاش. */
            if (false && shot0 && shot0.mean != null && shot0.mean < 70 && torchAssistOn() && Scanner.torchAvailable() && !Scanner.isTorchOn()) {
              const s2 = await Scanner.setTorch(true, true);
              if (s2) {
                await new Promise((r) => setTimeout(r, 260));
                const again = await Scanner.captureSharpest($('#cam'), 3);
                if (again && again.sharp > shot0.sharp) shot0 = again;
                await Scanner.setTorch(false);
              }
            }
          } catch (e) {}
        } catch (e) {}
        try { await Scanner.unlockShot(); } catch (e) {}
        /* صورة مش واضحة؟ محاولة تلقائية واحدة، وبعدها نطلب منه يثبّت إيده */
        const SHARP_MIN = androidDevice() ? 600 : (Scanner.BLUR_MIN || 1200);
        /* v10.297: اللقطة خلصت → الكاميرا تتقفل فورًا، والمعالجة تكمل من غير فيديو حي */
        if (shot0 && shot0.sharp != null && shot0.sharp >= SHARP_MIN) {
          try { Scanner.stop(); } catch (e) {}
        }
        if (shot0 && shot0.sharp != null && shot0.sharp < SHARP_MIN) {
          dlog('shot_blur_try', { sharp: shot0.sharp, th: SHARP_MIN, scores: shot0.scores || null });
          el.textContent = T('blurRetakeShort');
          try { showHint(T('blurRetake'), 'warn'); } catch (e) {}
          try {
            await Scanner.prepareShot();
            await new Promise((r) => setTimeout(r, 160));
            const again = await Scanner.captureSharpest($('#cam'), burstN(5));
            await Scanner.unlockShot();
            if (again && again.sharp > shot0.sharp) shot0 = again;
            try { Scanner.stop(); } catch (e) {}   /* v10.297: بعد إعادة اللقطة كمان */
          } catch (e) {}
        }
        if (shot0 && shot0.sharp != null && shot0.sharp < SHARP_MIN) {
          haptic('error');
          el.className = 'chip';
          el.textContent = T('blurShort');
          showHint(T('blurWarn'), 'warn');
          try { toast(T('blurWarn'), true); } catch (e) {}
          dlog('shot_blur_reject', { sharp: shot0.sharp, th: SHARP_MIN, scores: shot0.scores || null });
          try { const o = logRead(); logCount(o.errors, 'blur'); logWrite(o); } catch (e) {}
          showShotProgress(false);
          jobSet('idle', 0, '');
          try { retakePhoto(); } catch (e) {}
          return;
        }
        if (shot0 && shot0.sharp != null) dlog('shot_sharp', { sharp: shot0.sharp, th: SHARP_MIN, scores: shot0.scores || null, kind: shot0.kind });
        if (!shot0) {
          haptic('error');
          el.className = 'chip';
          el.textContent = T('camNoPhotoShort');
          showHint(T('camNoPhoto'), 'warn');
          return;
        }
        /* الوضع التلقائي: نظبط الإطار على التيكت المكتشف، وبعدها نقص على الإطار بس */
        /* v10.200: القص من صندوق الكاشف على الفريم كامل — الكادر للعرض بس.
           قبل كده كنا بنقص على الكادر، فسطر IMEI 2 اللي تحت الكادر كان بيتوه. */
        let still = null;
        let labelBoxFound = false;
        try {
          const full0 = { src: shot0.c, w: shot0.w, h: shot0.h };
          let lb = null;
          try { lb = detectSticker(full0); } catch (e) { lb = null; }
          if (!lb || !lb.vw || !lb.vh) { try { lb = detectLabelAdaptive(full0); } catch (e) { lb = null; } }
          if (lb && lb.vw > 40 && lb.vh > 30) {
            const px = Math.round(lb.vw * 0.04), py = Math.round(lb.vh * 0.08);
            const x0 = Math.max(0, Math.round(lb.vx - px)), y0 = Math.max(0, Math.round(lb.vy - py));
            const x1 = Math.min(shot0.w, Math.round(lb.vx + lb.vw + px)), y1 = Math.min(shot0.h, Math.round(lb.vy + lb.vh + py));
            const cw = x1 - x0, ch = y1 - y0;
            if (cw > 60 && ch > 40 && cw * ch > shot0.w * shot0.h * 0.05) {
              const cv = document.createElement('canvas');
              cv.width = cw; cv.height = ch;
              cv.getContext('2d').drawImage(shot0.c, x0, y0, cw, ch, 0, 0, cw, ch);
              still = capStill({ src: cv, w: cw, h: ch, kind: 'label', cropped: true });
              labelBoxFound = true;
              dlog('shot_label_box', { box: [cw, ch], frame: [shot0.w, shot0.h], multi: lb.multi || 0 });
              /* الملصق لامس حدود الصورة؟ يبقى مش كامل في الكادر */
              try {
                if (lb.vy < shot0.h * 0.02 || lb.vy + lb.vh > shot0.h * 0.98) showHint(T('labelCut'), 'warn');
              } catch (e) {}
            }
          }
        } catch (e) {}
        /* الكاشف فشل؟ نوسّع الكادر رأسيًا بدل ما نقص عليه — سطر IMEI 2 تحت الكادر */
        if (!still) {
          try {
            try { tkAutoFit(shot0); } catch (e) {}
            const f0 = tkState || tkLoad();
            if (f0 && (f0.manual || f0.autoFound)) {
              const vis = coverSourceRect(shot0);
              const gw = Math.round(vis.sw * 0.10);
              const bx = Math.max(0, Math.round(vis.sx + f0.x * vis.sw) - gw);
              const bw = Math.max(40, Math.min(shot0.w - bx, Math.round(f0.w * vis.sw) + gw * 2));
              const by0 = Math.round(vis.sy + f0.y * vis.sh);
              const bh0 = Math.max(40, Math.round(f0.h * vis.sh));
              const grow = Math.round(bh0 * 0.75);
              const y0 = Math.max(0, by0 - grow);
              const y1 = Math.min(shot0.h, by0 + bh0 + grow);
              const ch = y1 - y0;
              if (ch > bh0 * 1.1 && ch < shot0.h * 0.98) {
                const cv = document.createElement('canvas');
                cv.width = Math.min(shot0.w - bx, bw); cv.height = ch;
                cv.getContext('2d').drawImage(shot0.src, bx, y0, cv.width, ch, 0, 0, cv.width, ch);
                still = capStill({ src: cv, w: cv.width, h: ch, kind: 'frameGrow', cropped: true });
                dlog('shot_frame_grow', { crop: [cv.width, ch], frame: [shot0.w, shot0.h] });
              }
            }
          } catch (e) {}
        }
        if (!still) { try { tkAutoFit(shot0); } catch (e) {} still = tkCropStill(shot0); }
        /* v10.188: القص فاضي (مفيش حواف)؟ نرجع للفريم كامل قبل أي قراءة */
        try {
          const st0 = Scanner.sharpStats(still.src, still.w, still.h, 320);
          if (st0 && st0.score < 60 && still.w < shot0.w) {
            still = capStill(shot0);
            dlog('crop_empty_fallback', { crop: [still.w, still.h], score: st0.score });
          }
        } catch (e) {}
        try { liveReadReset(false); } catch (e) {}
        try { lastStill = still; readPasses = []; } catch (e) {}
        dlog('shot_captured', { kind: still.kind, w: still.w, h: still.h, frame: tkState ? { w: +tkState.w.toFixed(3), h: +tkState.h.toFixed(3), auto: !!tkState.auto } : null });
        // نقفل الكاميرا فورًا ونعرض الصورة الملتقطة — كل التحليل من الصورة دي
        try {
          Scanner.stop();
          stopGuide();
          const img = $('#shotPreview');
          if (img) {
            const cv = document.createElement('canvas');
            cv.width = still.w; cv.height = still.h;
            cv.getContext('2d').drawImage(still.src, 0, 0, still.w, still.h);
            img.src = cv.toDataURL('image/jpeg', 0.9);
            img.hidden = false;
          }
          bcStopLive();
          tkShow(false);
      if ($('#btnRetake')) $('#btnRetake').hidden = false;
          if ($('#btnStart')) $('#btnStart').hidden = true;
        } catch (e) {}
        showShotProgress(true, 14, T('stepAnalyze'));
        jobSet('running', 14, T('stepAnalyze'));
        /* v10.279: حارس — الحالة لازم تتقفل مهما حصل (٢٥ ثانية) */
        const shotWd = setTimeout(() => {
          try { jobSet('failed', 0, T('jobFail')); } catch (e) {}
          try { showShotProgress(false); } catch (e) {}
          try { const b = $('#btnShot'); if (b) b.disabled = false; } catch (e) {}
        }, 25000);
        try { window.__shotWd && clearTimeout(window.__shotWd); } catch (e) {}
        window.__shotWd = shotWd;
        // بعد التصوير: نضمن إن المعاينة رجعت بنفس النسبة (بعض المتصفحات بتوقف الفيديو لحظة takePhoto)
        try {
          const camEl = $('#cam');
          if (camEl && camEl.paused && camEl.play) camEl.play().catch(() => {});
          syncCamAspect();
        } catch (e) {}
        const STEP_TXT = { prepare: T('stepPrepare'), label: T('stepLabel'), rows: T('stepRows'), match: T('stepMatch'), done: T('stepDone') };
        showShotProgress(true, 10, STEP_TXT.prepare);
        // ٢) تحليل الصورة (بمراحل حقيقية)
        /* v10.169: الباركود بيبدأ فورًا بالتوازي مع الـOCR — أول إيمي بيظهر في أقل من ثانية */
        const tCodes0 = Date.now();
        let codesApplied = false;
        const codesPromise = decodeFastStill(still).then((cs) => {
          if (earlyCodes && earlyCodes.length) {
            const merged = (cs || []).slice();
            earlyCodes.forEach((c) => { if (merged.indexOf(c) < 0) merged.push(c); });
            cs = merged;
          }
          const dt = Date.now() - tCodes0;
          try { dlog('codes_fast', { ms: dt, n: (cs || []).length, imei: (cs || []).filter(v => /^\d{15}$/.test(String(v))).length }); } catch (e) {}
          if (cs && cs.length && !codesApplied) {
            codesApplied = true;
            try {
              handleCodes(cs);
              el.className = 'chip live';
              el.textContent = T('codesFound', { n: cs.length });
              try { renderCamChips(); } catch (e2) {}
            } catch (e) {}
          }
          return cs || [];
        }).catch(() => []);
        dlog('analyzed_size', { w: still.w, h: still.h, frame: shot0 ? [shot0.w, shot0.h] : null, cropped: still !== shot0 });
        /* v10.201: صورة غلط (سقف/إيد/وجه)؟ مفيش ملصق ومفيش باركود بعد ٩٠٠ مللي → رجوع للكاميرا فورًا */
        try {
          if (!labelBoxFound) {
            const quick = await Promise.race([
              codesPromise,
              new Promise((r) => setTimeout(() => r(null), 900))
            ]);
            if (!(quick && quick.length)) {
              /* v10.210: قبل الخروج، محاولة واحدة على الفريم كامل — ممكن الملصق مش متكشف بس مقروء */
              let fullOk = false;
              try {
                const fr0 = await analyzeStill(capStill(shot0), () => {});
                const ff0 = (fr0 && fr0.fields) || {};
                /* v10.295: أي حقل مقروء = مفيش «ملصق مش موجود» — ممنوع نمسح شغل صح */
                const anyField = !!(ff0.imei1 || ff0.imei2 || ff0.name || ff0.serial || ff0.code);
                if (ff0.imei1 && luhn(ff0.imei1)) {
                  fullOk = true;
                  dlog('no_label_full_read', { imei: true });
                  try { applyOcrFields(ff0, fr0.confidence, true); } catch (e) {}
                }
                if (!fullOk && anyField) {
                  fullOk = true;
                  dlog('no_label_partial_keep', { imei1: !!ff0.imei1, imei2: !!ff0.imei2, name: !!ff0.name });
                  try { applyOcrFields(ff0, fr0.confidence, true); } catch (e) {}
                }
              } catch (e) {}
              if (!fullOk) {
                dlog('no_label_bail');
                try { capReport({ id: 'c' + Date.now().toString(36), platform: navigator.platform || '', w: (shot0 && shot0.w) || 0, h: (shot0 && shot0.h) || 0, stages: { bail: Date.now() }, rowsN: 0, got: {}, miss: ['imei1', 'imei2', 'name', 'serial'], end: 'no_label_bail', ms: 0 }); } catch (e) {}
                try { showShotProgress(false); } catch (e) {}
                try { jobSet('idle', 0, ''); } catch (e) {}
                try { Scanner.stop(); } catch (e) {}
                try { retakePhoto(); } catch (e) {}
                try { toast(T('noLabelBail'), true, T('retakeNow'), () => { try { retakePhoto(); } catch (e) {} }); } catch (e) {}
                return;
              }
              try { showShotProgress(false); } catch (e) {}
              try { jobSet('idle', 0, ''); } catch (e) {}
              try { finishShotFromFields(); } catch (e) {}
              return;
            }
          }
        } catch (e) {}
        let res = await analyzeStill(still, (k, p) => {
          showShotProgress(true, p, STEP_TXT[k] || '');
          jobSet('running', p, STEP_TXT[k] || T('jobRunning'));
        });
        /* v10.189: صفر حقول من القصاصة؟ نعيد على الفريم كامل مرة واحدة */
        try {
          const f0 = res && res.fields || {};
          const none = !f0.imei1 && !f0.imei2 && !f0.serial && !f0.name && !f0.code;
          if (none && shot0 && still !== shot0) {
            dlog('analyze_full_fallback', { crop: [still.w, still.h], full: [shot0.w, shot0.h] });
            still = capStill(shot0);
            res = await analyzeStill(still, (k, p) => {
              showShotProgress(true, p, STEP_TXT[k] || '');
              jobSet('running', p, STEP_TXT[k] || T('jobRunning'));
            });
          }
        } catch (e) {}
        // ٣) الباركودات (لو لسه مجابتش نتيجة، بنستناها هنا)
        let codes = [];
        /* v10.279: الباركود ممنوع يعلّق حالة «جارٍ القراءة» — سقف ٤ ثواني */
        try {
          codes = await Promise.race([codesPromise, new Promise((r) => setTimeout(() => r([]), 4000))]);
        } catch (e) { codes = []; }
        if (codes && codes.length) {
          if (!codesApplied) { handleCodes(codes); }
          el.className = 'chip live';
          el.textContent = T('codesFound', { n: codes.length });
        }
        /* v10.200: الإيمي ١ اتقرأ والإيمي ٢ ناقص (قص أو زحمة)؟ نقرا الفريم كامل مرة */
        try {
          const got = (res && res.fields) || {};
          const draftImei1 = got.imei1 || (state.draft && state.draft.imei1);
          const draftImei2 = got.imei2 || (state.draft && state.draft.imei2);
          if (draftImei1 && !draftImei2 && shot0) {
            const fullRes = await analyzeStill(capStill(shot0), () => {});
            const ff = (fullRes && fullRes.fields) || {};
            if (ff.imei2 && !got.imei2) got.imei2 = ff.imei2;
            if (!got.imei1 && ff.imei1) got.imei1 = ff.imei1;
            if (!got.serial && ff.serial) got.serial = ff.serial;
            if (!got.name && ff.name) got.name = ff.name;
            if (!got.storage && ff.storage) got.storage = ff.storage;
            if (!got.ram && ff.ram) got.ram = ff.ram;
            if (!got.colour && ff.colour) got.colour = ff.colour;
            if (ff.imeiUnsure) got.imeiUnsure = ff.imeiUnsure;
            res = fullRes && fullRes.fields ? Object.assign({}, res, { fields: got }) : res;
            dlog('imei2_recover', { got: !!got.imei2 });
          }
        } catch (e) {}
        const f = res.fields || {};
        if (f.imeiUnsure) { state.unsure = state.unsure || {}; state.unsure.imei1 = !!f.imeiUnsure.imei1; state.unsure.imei2 = !!f.imeiUnsure.imei2; }
        applyOcrFields({
          name: f.name ? canonicalName(f.name) : '', model: f.model || '', storage: f.storage || '',
          ram: f.ram || '', colour: f.colour ? colourLabel(f.colour) : '', serial: f.serial || '',
          imei1: f.imei1 || '', imei2: f.imei2 || '', labeled: !!f.labeled
        }, 90, true);
        // الباركود أدق من النص: لو الباركود فيه رقم IMEI والنص قرا حاجة تانية، ناخد الباركود
        if (codes && codes.length) {
          const bcImeis = codes.map((c) => String(c || '').replace(/\D/g, '')).filter((v) => v.length === 15 && luhn(v));
          if (bcImeis.length) {
            ['imei1', 'imei2'].forEach((k) => {
              const cur = state.draft[k];
              if (cur && bcImeis.indexOf(cur) >= 0) return;
              const alt = bcImeis.find((v) => v !== state.draft[k === 'imei1' ? 'imei2' : 'imei1']);
              if (alt && (!cur || bcImeis.indexOf(cur) < 0)) {
                setDraftField(k, alt);
                state.barcodeImei = state.barcodeImei || {};
                state.barcodeImei[k] = true;
              }
            });
          }
        }
        // مسارات التأكيد لكل IMEI: النص + TAC + الباركود + الكتالوج. مسارين متفقين = ✓
        state.paths = state.paths || {};
        ['imei1', 'imei2'].forEach((k) => {
          const v = state.draft[k];
          if (!v || !luhn(v)) return;
          const paths = [];
          if (f[k] === v && !(state.barcodeImei && state.barcodeImei[k])) paths.push('text');
          if (codes && codes.indexOf(v) >= 0) paths.push('barcode');
          if (tacMap && tacModel(v)) paths.push('tac');
          const modelName = state.draft.name || '';
          if (tacMap && tacModel(v) && modelName && normName(tacModel(v)) === normName(modelName)) paths.push('model');
          state.paths[k] = paths;
          state.unsure = state.unsure || {};
          state.unsure[k] = paths.length < 2;
        });
        /* v10.176: اختيار السيريال بتصويت الأغلبية من كل تمريرات القراءة (لما مفيش باركود) */
        try {
          const votesMap = res.serialVotes || {};
          const keys = Object.keys(votesMap);
          if (keys.length && !state.serialFromBarcode) {
            keys.sort((a, b) => votesMap[b] - votesMap[a] || b.length - a.length);
            const top = keys[0];
            const cur = normSerial(state.draft.serial);
            if (top && (!cur || votesMap[top] > (votesMap[cur] || 0))) setDraftField('serial', top);
            state.serialVotesTop = votesMap[top] || 0;
          }
        } catch (e) {}
        // السيريال: مطابقة مرتين في نفس الصورة = مؤكد. مرة واحدة بس ومعاه O/I = مش متأكد
        if (state.draft.serial) {
          const ser = String(state.draft.serial).toUpperCase().replace(/[^A-Z0-9]/g, '');
          const votes = (res.serialVotes && res.serialVotes[ser]) || 1;
          const ambiguous = /[OI]/.test(ser);
          state.unsure = state.unsure || {};
          state.unsure.serial = !(votes >= 2 || (!ambiguous && res.serialShapeOk));
        }
        if (state.draft.code) {
        /* v10.176: IMEI 2 ناقص؟ تمريرة OCR مخصصة على سطره */
        if (!state.draft.imei2 && state.draft.imei1) {
          try {
            el.textContent = T('stepImei2');
            const r2 = await readImei2Targeted(still, res.label, state.draft.imei1);
            if (r2 && r2.best) {
              setDraftField('imei2', r2.best);
              state.unsure = state.unsure || {};
              state.unsure.imei2 = r2.threshold !== 'voted';
              state.imei2FromOcr = true;
              refreshFields();
              renderCamChips();
            }
          } catch (e) {}
        }
          /* v10.174: التطبيع قبل البحث — SM-A576BZAVMEA = SM-A576B + ZAV + MEA */
          const fixed = repairCode(state.draft.code);
          if (fixed && fixed !== state.draft.code) setDraftField('code', fixed);
          const base = baseModelCode(state.draft.code);
          if (!base && /[1IlO]/.test(String(state.draft.code).slice(-4))) {
            state.unsure = state.unsure || {};
            state.unsure.code = true;
          }
          if (base && !state.draft.name) {
            const nm = modelFromCode(base);
            if (nm) setDraftField('name', nm);
          }
          /* اللون من كود سامسونج — المؤكد بس، وإلا الخانة تفضل زي ما هي */
          if (!state.draft.colour) {
            /* v10.473: الباركود (EAN) أولًا، وبعده كود الموديل — والتعارض = «مش متأكد» */
            const cl = colourResolve(state.draft.barcode, state.draft.code) || colourFromCode(state.draft.code);
            if (cl) { setDraftField('colour', cl); state.colourFromCode = true; state.colourFromCodeVal = cl; }
            else if (colourConflict(state.draft.barcode, state.draft.code)) {
              state.unsure = state.unsure || {}; state.unsure.colour = true;
              try { cover('colour_conflict', { ean: eanNorm(state.draft.barcode).slice(-6), code: String(state.draft.code || '').slice(0, 14) }); } catch (e) {}
            }
          }
          if (!state.draft.name) updateSuggestion();
          /* v10.279: تصحيح الاسم من الكتالوج في مسار الكاميرا كمان (Galaxy AQ7 → A07) */
          try { applyKnowledge(); } catch (e) {}
        }
        refreshFields();
        renderCamChips();
        const d2 = state.draft;
        if (!d2.imei1 && !d2.name && !d2.serial) {
          haptic('error');
          el.className = 'chip';
          const noIn = !!(res && res.noLabelInside);
          el.textContent = noIn ? T('camNoInsideShort') : T('camNoCodeShort');
          showHint(noIn ? T('camNoInside') : T('camNoCode'));
        } else if (!d2.imei1) {
          showHint(T('hintNoRead'), 'warn');
        }
        // الصورة المعروضة = قصاصة الملصق نفسه (مش الفريم كله)
        try {
          const img = $('#shotPreview');
          const lb = res.label;
          if (img && lb && lb.vw > 20 && lb.vh > 20) {
            const m = 0.04;
            const sx = Math.max(0, lb.vx - lb.vw * m), sy = Math.max(0, lb.vy - lb.vh * m);
            const sw = Math.min(still.w - sx, lb.vw * (1 + 2 * m)), sh = Math.min(still.h - sy, lb.vh * (1 + 2 * m));
            const c2 = document.createElement('canvas');
            c2.width = Math.round(sw); c2.height = Math.round(sh);
            c2.getContext('2d').drawImage(still.src, sx, sy, sw, sh, 0, 0, c2.width, c2.height);
            img.src = c2.toDataURL('image/jpeg', 0.9);
          }
          showLabelBox(null);
        } catch (e) {}
        if (res.altCount > 1) { dlog('multi_label', { alts: res.altCount }); showHint(T('multiLabel'), 'warn'); }
        state.lastShotMs = res.ms;
        logBump('shots');
        const readState = (state.draft.imei1 && state.draft.imei2 && state.draft.name) ? 'readOk'
          : ((state.draft.imei1 || state.draft.serial || state.draft.name) ? 'readPartial' : 'readFail');
        logBump(readState);
        try {
          if (readState !== 'readFail') {
            const nf = ['imei1', 'imei2', 'name', 'serial'].filter((k) => !!state.draft[k]).length;
            readOkReport({ ms: res.ms || state.lastShotMs || 0, path: 'camera', fields: nf });
          }
        } catch (e) {}
        /* v10.178: إحصاء لكل موديل — إجمالي الأول وبعدين تفصيل لكل موديل */
        try {
          const o2 = logRead();
          o2.models = o2.models || {};
          const mk = String(state.draft.name || state.draft.code || T('statsUnknown')).slice(0, 40);
          const mm = o2.models[mk] || { n: 0, ok: 0, part: 0, fail: 0, reasons: {} };
          mm.n++;
          if (readState === 'readOk') mm.ok++;
          else if (readState === 'readPartial') mm.part++;
          else mm.fail++;
          const miss = [];
          if (!state.draft.imei1) miss.push('no_imei1');
          if (!state.draft.imei2) miss.push('no_imei2');
          if (!state.draft.name) miss.push('no_name');
          if (!state.draft.serial) miss.push('no_serial');
          if (miss.length) mm.reasons[miss.join('+')] = (mm.reasons[miss.join('+')] || 0) + 1;
          o2.models[mk] = mm;
          logWrite(o2);
        } catch (e) {}
        try {
          const o = logRead();
          if (res && res.ms) { o.msSum += res.ms; o.msN++; }
          const d = state.draft;
          const missing = [];
          if (!d.imei1) missing.push('no_imei1');
          if (!d.imei2) missing.push('no_imei2');
          if (!d.name) missing.push('no_name');
          if (!d.serial) missing.push('no_serial');
          if (readState !== 'readOk') logCount(o.reasons, missing.join('+') || 'unknown');
          if (res && res.brand) logCount(o.brands, res.brand);
          logWrite(o);
        } catch (e) {}
        sendDailyLog();
        if (state.draft.imei1 || state.draft.name || state.draft.serial) {
          el.className = 'chip live';
          el.textContent = T('stepDone');
        } else { camChipReset(); }
        setTimeout(() => showShotProgress(false), 350);
        jobSet('done', 100, T('jobDone'));
        try {
          capReport({ id: 'c' + Date.now().toString(36), platform: (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || '', w: still.w, h: still.h,
            stages: (res && res.stages) || {}, rowsN: (res && res.rowsN) || 0,
            got: { i1: !!(res && res.fields && res.fields.imei1), i2: !!(res && res.fields && res.fields.imei2), nm: !!(res && res.fields && res.fields.name), sn: !!(res && res.fields && res.fields.serial) },
            miss: [].concat(!(res && res.fields && res.fields.imei1) ? ['imei1'] : [], !(res && res.fields && res.fields.imei2) ? ['imei2'] : [], !(res && res.fields && res.fields.name) ? ['name'] : [], !(res && res.fields && res.fields.serial) ? ['serial'] : []),
            end: 'ok', ms: (res && res.ms) || 0 });
        } catch (e) {}
        openReviewSheet();
        dlog('shot_done', { ms: res.ms, paths: state.paths || null });
      } catch (err) {
        haptic('error');
        el.className = 'chip';
        el.textContent = T('camFailShort');
        jobSet('failed', 0, T('jobFail'));
        try { capReport({ id: 'c' + Date.now().toString(36), platform: navigator.platform || '', w: (still && still.w) || 0, h: (still && still.h) || 0, stages: {}, rowsN: 0, got: {}, miss: [], end: 'error:' + String((err && err.message) || err).slice(0, 20), ms: 0 }); } catch (e) {}
        dlog('shot_error', { msg: String((err && err.message) || err) });
        try { const o = logRead(); logCount(o.errors, String((err && err.message) || err).slice(0, 40)); logWrite(o); } catch (e) {}
      } finally {
        try { if (window.__shotWd) { clearTimeout(window.__shotWd); window.__shotWd = null; } } catch (e) {}
        if (shot) shot.disabled = false;
        /* v10.345: مهما حصل، الشريط يرجع — ومفيش «جارٍ…» عالقة */
        try { showShotProgress(false); } catch (e) {}
        try { camChipReset(); } catch (e) {}
        try { const tg = $('#camToggle'); if (tg) { tg.classList.remove('busy'); tg.removeAttribute('aria-busy'); } } catch (e) {}
        try { if (state.job && state.job.state === 'running') jobSet('done', 100, T('jobDone')); } catch (e) {}
      }
    });

    $('#fileIn').addEventListener('change', (e) => {
      const list = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      if (!list.length) return;
      /* v10.523t: الكاميرا ممنوع تفضل شغالة ورى شاشة المعرض */
      try { if (Scanner.isActive && Scanner.isActive()) Scanner.stop(); } catch (er) {}
      if (list.length > 1) { batchStart(list); openCrop(list[0]); }
      else { state.batch = null; batchPaint(); openCrop(list[0]); }
      e.target.value = '';
    });
    /* بديل الكاميرا على سفاري/آيفون: input capture يفتح كاميرا الجهاز نفسها */
    function showCamFallback() {
      const b = $('#btnCamFallback');
      if (b) b.hidden = false;
    }
    const fileCam = $('#fileCam');
    if (fileCam) fileCam.addEventListener('change', (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      try { if (Scanner.isActive && Scanner.isActive()) Scanner.stop(); } catch (er) {}
      haptic('tap');
      openCrop(f);
      e.target.value = '';
    });
    const btnCamFb = $('#btnCamFallback');
    if (btnCamFb) btnCamFb.addEventListener('click', () => { const i = $('#fileCam'); if (i) i.click(); });
    try { if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) showCamFallback(); } catch (e) {}
    const fileInMain = $('#fileInMain');
    if (fileInMain) fileInMain.addEventListener('change', async (e) => {
      const list = e.target.files ? Array.prototype.slice.call(e.target.files) : [];
      e.target.value = '';
      if (!list.length) return;
      try { if (Scanner.isActive && Scanner.isActive()) Scanner.stop(); } catch (er) {}
      haptic('tap');
      /* v10.262: منع تكرار الصور ببصمة المحتوى (مش بالاسم) — مع رسالة صغيرة مش اختفاء صامت */
      let uniq = list;
      try { uniq = await dedupeFiles(list); } catch (err) { uniq = list; }
      if (!uniq.length) { try { toast(T('dupImage'), true); } catch (err) {} return; }
      if (uniq.length < list.length) { try { toast(T('dupImage'), true); } catch (err) {} }
      /* v10.199: الاختيار المتعدد من الشاشة الرئيسية زي الكاميرا */
      if (uniq.length > 1) { batchStart(uniq); openCrop(uniq[0]); }
      else { state.batch = null; batchPaint(); openCrop(uniq[0]); }
    });

    $('#suggestUse').addEventListener('click', () => {
      if (!state.suggestName) return;
      setDraftField('name', state.suggestName);
      $('#suggestBox').hidden = true;
      refreshFields();
    });

    $('#btnClear').addEventListener('click', () => { if (state.editId) { endEdit(false); clearDraft(); } else { clearDraft(); } if (sheetIsOpen) { closeReviewSheet(); retakePhoto(); } });
    const ce = $('#btnCancelEdit');
    if (ce) ce.addEventListener('click', () => { endEdit(false); clearDraft(); toast(T('editCanceled')); });
    $('#dupSave').addEventListener('click', () => {
      const snap = state.dupDraft;
      if (snap) {
        Object.keys(FIELD_IDS).forEach(k => {
          if (snap[k] === undefined) return;
          state.draft[k] = snap[k];
          const el = $(FIELD_IDS[k]);
          if (el) el.value = snap[k] || '';
        });
        refreshFields();
      }
      state.forceDup = true; saveDevice();
    });
    $('#dupOpen').addEventListener('click', () => {
      const id = state.dupId;
      if (!id) return;
      setTab('list');
      openDetail(id);
    });

    $('#btnSave').addEventListener('click', saveDevice);
    try { wireCopyButtons(); } catch (e) {}
    /* v10.201: تحذير قبل ما الصفحة تتقفل وفيه بيانات مش محفوظة */
    window.addEventListener('beforeunload', (ev) => {
      try {
        if (draftEmpty(state.draft)) return;
        ev.preventDefault();
        ev.returnValue = T('draftWarn');
        return T('draftWarn');
      } catch (e) {}
    });
    try { draftRestore(); } catch (e) {}
    /* v10.295: ابعت أي تقارير تصوير كانت في الطابور */
    try { setTimeout(() => { try { capFlush(); } catch (e) {} }, 2500); } catch (e) {}
    /* v10.295: التاب/الشاشة اختفت → الفلاش يطفي فورًا */
    try {
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) { try { Scanner.torchOff('hidden'); } catch (e) {} }
      });
    } catch (e) {}
    window.addEventListener('orientationchange', () => setTimeout(syncCamAspect, 400));
    window.addEventListener('resize', () => setTimeout(syncCamAspect, 300));

    $('#btnGroup').addEventListener('click', () => {
      state.groupBy = state.groupBy === 'day' ? 'brand' : 'day';
      renderList();
    });

    /* v10.201: بحث محلي بترجيع 150 مللي بدل رندر مع كل حرف */
    let searchT = 0;
    if ($('#search')) $('#search').addEventListener('input', (e) => {
      const v = e.target.value;
      state.search = v;
      clearTimeout(searchT);
      searchT = setTimeout(renderList, 150);
    });

    $('#dFrom').addEventListener('change', (e) => { state.range.last5 = false; state.range.from = e.target.value; renderSend(); });
    $('#dTo').addEventListener('change', (e) => { state.range.last5 = false; state.range.to = e.target.value; renderSend(); });

    $('#quickChips').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-q]');
      if (!b) return;
      const q = b.dataset.q;
      const now = new Date();
      let from = state.range.from, to = todayKey();
      if (q === 'today') from = todayKey();
      else if (q === '7d') { const d = new Date(); d.setDate(d.getDate() - 6); from = dayKey(d); }
      else if (q === 'month') from = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-01';
      else if (q === 'all') {
        /* v10.418: أقدم سجل بالتاريخ الفعلي مش بترتيب المصفوفة */
        const oldest = state.devices.length
          ? state.devices.reduce((m, d) => (d.createdAt && (!m || d.createdAt < m) ? d.createdAt : m), '')
          : '';
        from = dayKey(new Date(oldest || new Date().toISOString()));
      }
      /* v10.201: «آخر ٥» بتتجاهل التاريخ وتاخد آخر ٥ سجلات */
      state.range.last5 = (q === 'last5');
      if (q !== 'last5' && !state.range.from) state.range.from = from;
      if (q === 'last5') { renderSend(); $$('#quickChips button').forEach(x => x.classList.toggle('on', x === b)); return; }
      state.range.from = from; state.range.to = to;
      $('#dFrom').disabled = false; $('#dTo').disabled = false;
      $('#dFrom').value = from; $('#dTo').value = to;
      $$('#quickChips button').forEach(x => x.classList.toggle('on', x === b));
      renderSend();
    });

    wireCrop();
    $('#btnExport').addEventListener('click', () => {
      if (myMember() && !canExport()) { toast(T('noExportPerm'), true); return; }
      doExport();
    });
    $('#btnPreview').addEventListener('click', openPreview);

    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-close]')) {
        $('#modal').hidden = true;
        $('#detail').hidden = true;
        $('#settings').hidden = true;
        const ns = $('#notifSheet');
        if (ns && !ns.hidden) { ns.hidden = true; lockBody(false); }
        maybeApplyPending();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden) Scanner.stop();
    });
  }

  /* ---------------- boot ---------------- */
  /* ------- شريط الحفظ الثابت: يفضل فوق شريط التنقل وفوق الكيبورد ------- */
  function fitSaveBar() {
    const bar = document.getElementById('reviewActions');
    if (!bar) return;
    const vv = window.visualViewport;
    if (!vv) { bar.style.transform = ''; return; }
    const tab = document.querySelector('.tabbar');
    const tabH = tab ? Math.round(tab.getBoundingClientRect().height) : 0;
    if (tabH && getComputedStyle(bar).position === 'fixed') bar.style.bottom = (tabH + 8) + 'px';
    const kb = Math.max(0, window.innerHeight - (vv.height + vv.offsetTop));
    const shift = Math.max(0, Math.round(kb - tabH));
    bar.style.transform = shift > 0 ? 'translateY(' + (-shift) + 'px)' : '';
  }

  function fitSheets() {
    const vv = window.visualViewport;
    const kb = vv ? Math.max(0, window.innerHeight - (vv.height + vv.offsetTop)) : 0;
    document.querySelectorAll('.detail-modal').forEach(modal => {
      const card = modal.querySelector('.detail-card');
      if (!card) return;
      if (!modal.hidden && kb > 60) {
        const h = Math.max(240, Math.round(vv.height - 18));
        card.style.height = h + 'px';
        card.style.maxHeight = h + 'px';
        modal.style.paddingBottom = Math.round(kb) + 'px';
      } else {
        card.style.height = '';
        card.style.maxHeight = '';
        modal.style.paddingBottom = '';
      }
    });
  }

  async function boot() {
    /* v10.422: ترحيل مفاتيح الإعدادات القديمة قبل أي قراءة للإعدادات */
    try { migrateLegacySettings(); } catch (e) {}
    try { recWire(); } catch (e) {}
    try { actWire(); } catch (e) {}
    try { setTimeout(() => { migrateLegacyColours(); }, 2500); } catch (e) {}
    /* v10.267: السايدبار على الديسكتوب يظهر بس لما يبقى فيه حساب موظف */
    try { syncSessionClass(); } catch (e) {}
    try { applyDataI18n(); } catch (e) {}
    try { learnPullStart(); } catch (e) {}
    try { learnQueueStart(); } catch (e) {}
    /* v10.192: تحذير مسبق مرة واحدة لو مساحة التخزين قربت تخلص */
    try {
      setTimeout(async () => {
        if (!navigator.storage || !navigator.storage.estimate) return;
        if (localStorage.getItem('dl.storageWarned') === '1') return;
        const est = await navigator.storage.estimate();
        const used = Number(est && est.usage) || 0, quota = Number(est && est.quota) || 0;
        if (quota && used / quota > 0.85) {
          localStorage.setItem('dl.storageWarned', '1');
          toast(T('storageLow'), true);
          dlog('storage_low', { used: used, quota: quota });
        }
      }, 6000);
    } catch (e) {}
    try { setTimeout(() => { refreshOwnerFlag(); }, 1500); } catch (e) {}
    I18N.set(localStorage.getItem('imeilog.lang') || 'ar');
    try { localizeStatic(); } catch (e) {}
    try { applyDataI18n(); } catch (e) {}   /* v10.268: نصوص السايدبار تتبع اللغة */
    const saved = localStorage.getItem('imeilog.lang');
    document.documentElement.lang = I18N.lang;
    document.documentElement.dir = I18N.lang === 'en' ? 'ltr' : 'rtl';

    if (/[?&]grid=1/.test(location.search)) document.documentElement.classList.add('grid-form');
    document.documentElement.classList.add('sections-form');
    buildSectionCards();
    /* v10.86: مفيش await على شبكة أو قاعدة بيانات قبل توصيل الأزرار */
    loadTac().then(() => { setTimeout(loadTacStages, 1200); });
    loadLearned();   /* تصحيحات البروفايل جاهزة قبل أول قراءة */
    if (!BRANCHES_ON) {
      setTimeout(openInviteJoin, 1200);
      setTimeout(() => { if (state.inviteToken) { const bx = $('#inviteJoin'); if (bx) bx.hidden = false; } }, 2600);
    }
    for (const d of state.devices) {
      if (!d.updatedAt) {
        d.updatedAt = Date.parse(d.createdAt) || Date.now();
        d.dirty = true;
        await DB.update(d);
      }
    }
    applyStatic();
    bindInputs();
    wire();
    wireNotifs();
    try { wireSearch(); } catch (e) {}
    wireBranchSheets();
  wireBrRenameSheet();
  wireOffline();
    notifUnread().catch(() => {});
    notifPollStart();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) notifUnread().catch(() => {}); });
    watchShell();
    wireCamZoom();
    refreshFields();
    renderList();
    renderSend();
    setTab('scan');
    /* الشاشة الرئيسية من غير كاميرا — الكاميرا شاشة لوحدها */
    setCamCollapsed(true);
    if (!Scanner.isActive()) {
      $('#camWrap').classList.add('idle');
      $('#camState').className = 'chip';
      $('#camState').textContent = T('camIdle');
    }
    if (repeatOn()) applyLastChoices();

    $('#btnLang').addEventListener('click', () => {
      localStorage.setItem('imeilog.lang', I18N.lang);
    });

    setupSW();

    fitSaveBar();
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', fitSaveBar);
      window.visualViewport.addEventListener('scroll', fitSaveBar);
    }
    window.addEventListener('resize', fitSaveBar);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', fitSheets);
    window.addEventListener('resize', fitSheets);
    window.addEventListener('orientationchange', () => setTimeout(fitSaveBar, 250));

    snapshot();
    let notice = '';
    try { notice = sessionStorage.getItem('dl.notice') || ''; sessionStorage.removeItem('dl.notice'); } catch (e) {}
    if (notice === 'codeChanged') setTimeout(() => toast(T('codeChangedReset'), true), 400);
    setTimeout(checkStaleCodes, 1500);
    applyTeamName(localStorage.getItem('dl.teamName') || '');
    if (deviceLinked()) setTimeout(loadTeamName, 900);
    if (myMember()) adoptLocalRecords(myMember());
    if (!state.devices.length && deviceLinked()) setTimeout(() => fullResync(true), 1200);
    setInterval(snapshot, 5 * 60 * 1000);
    bgBoot();
    setInterval(() => { try { corrFlush(); } catch (e) {} }, 60000);
    document.addEventListener('visibilitychange', () => { if (document.hidden) { try { corrFlush(); } catch (e) {} } });
    syncCatalog();
    setInterval(syncCatalog, 24 * 60 * 60 * 1000);
    setInterval(() => { autoSync(); sendDailyLog().catch(() => {}); retryPendingLog(); }, 60000);
    setTimeout(() => { loadModels().then(() => { try { refreshFields(); } catch (e) {} }).catch(() => {}); }, 2500);
    window.addEventListener('online', () => { autoSync(); sendDailyLog(); retryPendingLog(); });
    setTimeout(() => sendDailyLog(), 8000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) autoSync(); });
    window.addEventListener('popstate', () => {
      const el = $('#settings');
      if (el && !el.hidden) { el.hidden = true; lockBody(false); }
    });
  }

  /* ---------- لوج تشخيصي: من غير أي بيانات حساسة (IMEI مقصوص لآخر ٤ أرقام) ---------- */
  const DLOG_KEY = 'dl.dlog';
  let dlogBuf = null;
  function dlogMask(v) {
    const d = String(v || '').replace(/\D/g, '');
    if (!d) return '';
    return d.length > 4 ? '…' + d.slice(-4) : d;
  }
  /* v10.402: قاعدة دائمة (طلب مجدي) — كل مشكلة بيبلّغ عنها بتاخد تغطية لوج خاصة بيها:
     القيم اللي بتتقارن، الفرع اللي اتاخد، والنتيجة. عشان لو المشكلة رجعت تبان في اللوج
     لوحدها من غير ما حد يبلّغ تاني. أي إصلاح جديد لازم ينادي cover('اسم_المنطقة', {...}). */
  const COVER = {
    update_check: 'مقارنة نسخة التشغيل بالنسخة المنشورة',
    sync_merge: 'فوز نسخة السيرفر على النسخة المحلية',
    edit_save: 'حفظ تعديل سجل موجود',
    records_scope: 'بكتين السجلات (سجلاتي / سجلات التيم)',
    settings_reset: 'رجوع الإعدادات الافتراضية',
    settings_clear_fixes: 'مسح التصحيحات المتعلّمة',
    samples_upload: 'رفع عينة التعلّم',
    lang_switch: 'تبديل اللغة',
    notif_nav: 'فتح إشعار'
  };
  function cover(area, d) {
    try { dlog('cover_' + String(area || 'x'), Object.assign({ v: APP_VERSION, area: String(area || '') }, d || {})); } catch (e) {}
  }
  function dlog(ev, data) {
    if (typeof ev === 'string' && ev.indexOf('report_') !== 0 && ev.indexOf('error_report') !== 0 && (ev.indexOf('error') >= 0 || ev.indexOf('fail') >= 0)) sendDailyLogSoon();
    try {
      if (!dlogBuf) {
        dlogBuf = [];
        try { const raw = localStorage.getItem(DLOG_KEY); if (raw) dlogBuf = JSON.parse(raw) || []; } catch (e) { dlogBuf = []; }
      }
      const row = { t: new Date().toISOString(), ev: ev };
      if (data) {
        row.d = {};
        Object.keys(data).forEach((k) => {
          const v = data[k];
          if (k === 'imei' || k === 'imei1' || k === 'imei2') row.d[k] = dlogMask(v);
          else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' || v === null) row.d[k] = v;
          /* v10.507: المصفوفات والكائنات كانت بتتشال من اللوج بصمت —
             كل تشخيص جواه قيمة مركّبة كان بيختفي. دلوقتي بتتحوّل لنص JSON. */
          else if (typeof v === 'object') {
            try { row.d[k] = JSON.stringify(v).slice(0, 800); } catch (e) { row.d[k] = '[obj]'; }
          }
        });
      }
      dlogBuf.push(row);
      /* v10.507: سقف على الحجم الكلي مش بس عدد السطور — بنحتفظ بالأحدث ونرمي الأقدم
         عشان كائن كبير مايملاش اللوج ويبطّأ التطبيق */
      if (dlogBuf.length > 600) dlogBuf = dlogBuf.slice(-600);
      let __ser = '';
      try { __ser = JSON.stringify(dlogBuf); } catch (e) { __ser = ''; }
      const __MAX = 200000;
      let __guard = 0;
      while (__ser.length > __MAX && dlogBuf.length > 40 && __guard < 50) {
        dlogBuf = dlogBuf.slice(-Math.max(40, Math.floor(dlogBuf.length * 0.75)));
        try { __ser = JSON.stringify(dlogBuf); } catch (e) { break; }
        __guard++;
      }
      try { localStorage.setItem(DLOG_KEY, __ser); } catch (e) {
        try { dlogBuf = dlogBuf.slice(-120); localStorage.setItem(DLOG_KEY, JSON.stringify(dlogBuf)); } catch (e2) {}
      }
    } catch (e) {}
  }
  /* ---------------- v10.218: عينات التعلّم المركزي ----------------
     كل قراءة بتتحفظ كعينة: صورة مضغوطة + صندوق + المقروء + النهائي + التصحيحات،
     وبتترفع على الواي فاي بس، بطابور وبصمة تمنع التكرار، وبمفتاح إيقاف من السيرفر. */
  const MLCFG_KEY = 'dl.mlcfg';
  const MLQ_KEY = 'dl.mlq';
  function mlCfg() {
    let c = null;
    try { c = JSON.parse(localStorage.getItem(MLCFG_KEY) || 'null'); } catch (e) { c = null; }
    return Object.assign({ enabled: true, uploadUrl: '/samples', wifiOnly: false, monthlyCapMB: 200, maxSide: 1280, quality: 0.7, reportFallbackUrl: 'https://devicelog-fallback.magdy-matbouly.workers.dev/fallback/report' }, c || {});
  }
  /* v10.219: الإعداد بيتسحب من السيرفر الأول وبعده نسخة الموقع،
     واللي بيوصل بيتخزن على الجهاز ويفضل هو المستخدم. لو النت قطع أو فشل السحب،
     الشغل بيكمل على آخر نسخة محلية من غير أي رسالة أو توقف. */
  function mlConfigUrls() {
    const out = [];
    const add = (u) => { u = String(u || '').trim(); if (u && out.indexOf(u) < 0) out.push(u); };
    /* v10.260: المسار الصح للموقع الأول. الغلاف بيفتح الصفحة من جذر الدومين،
       فـ«ml-config.json» النسبي كان بيروح على /ml-config.json وياخد 404. */
    const SITE = 'https://magdy111.github.io/computer-team-tools/ml-config.json';
    add(SITE);
    try {
      const rel = new URL('ml-config.json', document.baseURI).href;
      /* نتجاهل مسار جذر الدومين (404 دايمًا) ونسيب المسار الصح اللي فوق */
      if (!/^https?:\/\/[^/]+\/ml-config\.json$/.test(rel)) add(rel);
    } catch (e) {}
    try { if (typeof SYNC_BASE === 'string' && SYNC_BASE) add(String(SYNC_BASE).replace(/\/+$/, '') + '/ml-config.json'); } catch (e) {}
    return out;
  }
  async function mlLoadConfig() {
    const urls = mlConfigUrls();
    for (let i = 0; i < urls.length; i++) {
      try {
        const u = urls[i] + (urls[i].indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
        const r = await fetch(u, { cache: 'no-store' });
        if (!r.ok) continue;
        const d = await r.json();
        /* لازم يكون إعداد حقيقي — أي رد تاني (زي {"ok":true} من مسار مش موجود) بيتجاهل */
        const okCfg = d && typeof d === 'object' && !Array.isArray(d) &&
          ('enabled' in d || 'monthlyCapMB' in d || 'uploadUrl' in d || 'wifiOnly' in d || 'modelVersion' in d || 'reportFallbackUrl' in d);
        if (okCfg) {
          try { localStorage.setItem(MLCFG_KEY, JSON.stringify(d)); } catch (e) {}
          dlog('ml_config', { enabled: d.enabled !== false, model: String(d.modelVersion || '').slice(0, 20), src: String(urls[i] || '').replace(/\?.*$/, '').slice(0, 90) });
          mlPaintRow();
          return mlCfg();
        }
      } catch (e) {}
    }
    return mlCfg();
  }
  /* تحديث الإعداد في الخلفية: كل ٦ ساعات، ولما النت يرجع، ولما الشاشة تفتح */
  let mlRefreshT = 0;
  function mlRefresh() {
    clearTimeout(mlRefreshT);
    mlRefreshT = setTimeout(() => { mlLoadConfig().then(() => mlFlushSoon()).catch(() => {}); }, 2000);
  }
  function mlQueue() { try { return JSON.parse(localStorage.getItem(MLQ_KEY) || '[]') || []; } catch (e) { return []; } }
  function mlSaveQueue(q) { try { localStorage.setItem(MLQ_KEY, JSON.stringify((q || []).slice(-40))); } catch (e) {} }
  function mlHash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return 's' + h.toString(36) + str.length.toString(36);
  }
  function mlThumb() {
    try {
      const src = $('#shotPreview');
      const img = (src && src.src && !src.hidden) ? src : $('#cropImg');
      if (!img || !img.naturalWidth) return '';
      const cfg = mlCfg();
      const max = Math.max(320, Math.min(1600, Number(cfg.maxSide) || 1280));
      const nw = img.naturalWidth, nh = img.naturalHeight;
      const k = Math.min(1, max / Math.max(nw, nh));
      const cv = document.createElement('canvas');
      cv.width = Math.round(nw * k); cv.height = Math.round(nh * k);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      return cv.toDataURL('image/jpeg', Math.max(0.3, Math.min(0.9, Number(cfg.quality) || 0.7)));
    } catch (e) { return ''; }
  }
  function mlCorrections(read, fin) {
    const out = [];
    ['name', 'code', 'storage', 'ram', 'colour', 'serial', 'imei1', 'imei2', 'barcode'].forEach((k) => {
      const a = String((read && read[k]) || '').trim();
      const b = String((fin && fin[k]) || '').trim();
      if (a !== b && (a || b)) out.push({ field: k, wrong: a, right: b });
    });
    return out;
  }
  function mlCaptureSample(rec) {
    try {
      const cfg = mlCfg();
      if (cfg.enabled === false) return;
      if (localStorage.getItem('dl.mlSamples') === '0') return;
      const img = mlThumb();
      if (!img) return;
      const hash = mlHash(img.slice(-2048) + '|' + (rec.imei1 || '') + '|' + (rec.serial || ''));
      const q = mlQueue();
      if (q.some((x) => x && x.id === hash)) { dlog('ml_dup', { id: hash }); return; }
      const read = {};
      try {
        const rf = state.readFields || {};
        Object.keys(rf).forEach((k) => { const v = rf[k]; read[k] = (v && typeof v === 'object') ? (v.value || v.v || '') : v; });
      } catch (e) {}
      const sr = String(rec.sr || '').split('|');
      const fin = { name: rec.name || '', code: rec.code || '', storage: sr[0] || '', ram: sr[1] || '', colour: rec.colour || '', serial: rec.serial || '', imei1: rec.imei1 || '', imei2: rec.imei2 || '', barcode: rec.barcode || '' };
      /* v10.405: السيرفر بيرفض كل عينة بـ400 — أقرب سبب إن img كان بيتشال كـdata URL
         كامل («data:image/jpeg;base64,…») والسيرفر بيفك base64 صافي. بنبعت الصافي + نوعه،
         والحقول الفاضية بتتشال بدل ما تتبعت null. */
      const imgB64 = String(img || '').replace(/^data:[^,]*,/, '');
      const imgMime = (String(img || '').match(/^data:([^;,]+)/) || [])[1] || 'image/jpeg';
      const sample = {
        id: hash, ts: Date.now(), app: APP_VERSION, device: deviceId(),
        img: imgB64, imgMime: imgMime, imgDataUrl: img,
        read: read, final: fin, corrections: mlCorrections(read, fin),
        modelVersion: String(cfg.modelVersion || '')
      };
      try {
        if (cropState && cropState.sel) sample.box = { x: Math.round(cropState.sel.x), y: Math.round(cropState.sel.y), w: Math.round(cropState.sel.w), h: Math.round(cropState.sel.h) };
      } catch (e) {}
      try {
        const b = JSON.parse(localStorage.getItem('dl.dlog') || '[]');
        const last = b.filter((x) => x && x.ev === 'read_done').slice(-1)[0];
        if (last && last.d && last.d.ms) sample.ms = last.d.ms;
      } catch (e) {}
      q.push(sample);
      mlSaveQueue(q);
      dlog('ml_sample', { id: hash, bytes: img.length, corr: sample.corrections.length });
      mlFlushSoon();
    } catch (e) {}
  }
  /* v10.220: الرفع على أي شبكة، والواي فاي أولوية.
     سقف شهري لكل جهاز (monthlyCapMB في ml-config) — لما يخلص على الداتا،
     الرفع بيقف لحد الشهر الجاي أو لحد ما واي فاي يبقى متاح، وبيتعلّم في اللوج.
     الإعداد والحساب محليين، فمفيش أي احتمال إن الرفع يعطّل القراءة. */
  const MLUSE_KEY = 'dl.mluse';
  function mlNet() {
    try {
      if (navigator.onLine === false) return 'off';
      const c = navigator.connection || {};
      const t = String(c.type || '');
      if (t === 'wifi' || t === 'ethernet') return 'wifi';
      if (t === 'cellular' || t === 'bluetooth' || t === 'wimax') return 'cell';
      const eff = String(c.effectiveType || '');
      if (/^(slow-)?2g$|^3g$|^4g$|^5g$/.test(eff)) return 'cell';
      return t ? 'cell' : 'unknown';
    } catch (e) { return 'unknown'; }
  }
  function mlCapMB() {
    const n = Number(mlCfg().monthlyCapMB);
    return isFinite(n) && n > 0 ? n : 200;
  }
  function mlMonthKey() {
    const d = new Date();
    return d.getFullYear() + '-' + (d.getMonth() + 1 < 10 ? '0' : '') + (d.getMonth() + 1);
  }
  function mlUsage() {
    let u = null;
    try { u = JSON.parse(localStorage.getItem(MLUSE_KEY) || 'null'); } catch (e) { u = null; }
    const m = mlMonthKey();
    if (!u || u.m !== m) {
      u = { m: m, b: 0 };
      try { localStorage.setItem(MLUSE_KEY, JSON.stringify(u)); } catch (e) {}
    }
    return u;
  }
  function mlAddUsage(bytes) {
    const u = mlUsage();
    u.b = (Number(u.b) || 0) + Math.max(0, Number(bytes) || 0);
    try { localStorage.setItem(MLUSE_KEY, JSON.stringify(u)); } catch (e) {}
    mlPaintRow();
  }
  function mlCapLeft() {
    if (mlNet() === 'wifi') return Infinity;
    return Math.max(0, Math.round(mlCapMB() * 1048576) - (Number(mlUsage().b) || 0));
  }
  function mlCapHit() {
    if (mlCfg().enabled === false) return false;
    return mlCapLeft() <= 0;
  }
  function mlSampleBytes(x) {
    try { return JSON.stringify(x || {}).length + 2; } catch (e) { return 0; }
  }
  function mlNetLabel() {
    const n = mlNet();
    if (n === 'wifi') return T('mlNetWifi');
    if (n === 'off') return T('mlNetOff');
    return T('mlNetCell');
  }
  function mlUsageLabel() {
    const used = Math.round((Number(mlUsage().b) || 0) / 104857.6) / 10;
    return num(used) + ' / ' + num(mlCapMB()) + ' ' + T('mlMB') + ' · ' + mlNetLabel() + (mlCapHit() ? ' · ' + T('mlCapReached') : '');
  }
  function mlPaintRow() {
    try { const el = document.getElementById('mlUseVal'); if (el) el.textContent = mlUsageLabel(); } catch (e) {}
  }
  let mlCapLogged = '';
  function mlCapLog() {
    try {
      const k = mlMonthKey() + '|' + mlNet();
      if (mlCapLogged === k) return;
      mlCapLogged = k;
      dlog('ml_cap', { mb: Math.round((Number(mlUsage().b) || 0) / 1048576), cap: mlCapMB(), net: mlNet(), q: mlQueue().length });
    } catch (e) {}
  }
  function mlCanSend() {
    const cfg = mlCfg();
    if (cfg.enabled === false) return false;
    if (localStorage.getItem('dl.mlSamples') === '0') return false;
    if (navigator.onLine === false) return false;
    try { const c = navigator.connection || {}; if (c.saveData === true) return false; } catch (e) {}
    const net = mlNet();
    if (cfg.wifiOnly === true && net !== 'wifi') return false;
    if (net !== 'wifi' && mlCapLeft() <= 0) return false;
    return true;
  }
  let mlFlushT = 0;
  function mlFlushSoon() { clearTimeout(mlFlushT); mlFlushT = setTimeout(mlFlush, 4000); }
  /* v10.227: مسار احتياطي للتقارير — نسخة، مش بديل.
     بعد ٣ فشل متتالي على المسار الأساسي (تقرير أو عينات) نفس التقرير يتبعت
     على reportFallbackUrl، والحاجة تفضل في الطابور وتتحاول على الأساسي بعد كده. */
  const FB_KEY = 'dl.fbfails';
  function fbMap() { try { return JSON.parse(localStorage.getItem(FB_KEY) || '{}') || {}; } catch (e) { return {}; } }
  function fbBump(kind) {
    const m = fbMap();
    m[kind] = (Number(m[kind]) || 0) + 1;
    try { localStorage.setItem(FB_KEY, JSON.stringify(m)); } catch (e) {}
    return m[kind];
  }
  function fbReset(kind) {
    const m = fbMap();
    if (m[kind]) { delete m[kind]; try { localStorage.setItem(FB_KEY, JSON.stringify(m)); } catch (e) {} }
  }
  async function reportFallback(kind, report, log) {
    const url = String(mlCfg().reportFallbackUrl || '');
    if (!url) return false;
    const body = {
      deviceId: deviceId(),
      reportId: kind + '-' + Date.now().toString(36) + '-' + Math.floor(Math.random() * 1000).toString(36),
      kind: kind,
      appVersion: APP_VERSION,
      platform: platName(),
      report: report || null,
      log: log || null
    };
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-device-id': deviceId() }, body: JSON.stringify(body) });
      if (res.ok) { dlog('report_fallback_sent', { kind: kind }); fbReset(kind); return true; }
      dlog('report_fallback_failed', { kind: kind, status: res.status });
      return false;
    } catch (e) {
      try { dlog('report_fallback_failed', { kind: kind, msg: String((e && e.message) || e).slice(0, 60) }); } catch (e2) {}
      return false;
    }
  }
  function fbAfterFail(kind, report, log) {
    const n = fbBump(kind);
    if (n >= 3) reportFallback(kind, report, log).catch(() => {});
  }

  /* v10.220: اللي ما اترفعش يفضل في الطابور، وأول ما الشبكة تسمح (واي فاي أو
     تحت السقف) بيتصرف الطابور كله ورا بعضه في نفس النداء، مش عينة عينة. */
  const ML_REQ_MAX = 6 * 1048576;
  let mlFlushing = false;
  let mlOneOnly = false;
  /* v10.297: نص الـOCR ممكن يطلع فيه حرف يونيكود مكسور (surrogate وحده) — وقتها
     JSON بيطلع مش صالح والسيرفر بيرد 400 bad_json. بنشيله قبل الإرسال. */
  function mlSafeJson(obj) {
    let t = JSON.stringify(obj);
    return t.replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      (m, pre) => (pre === undefined ? '' : pre));
  }
  async function mlFlush() {
    if (mlFlushing) return;
    mlFlushing = true;
    try {
      if (!mlCanSend()) { if (mlCapHit()) mlCapLog(); return; }
      const cfg = mlCfg();
      const url = SYNC_BASE + (cfg.uploadUrl || '/samples');
      let guard = 0;
      while (guard++ < 20) {
        const q = mlQueue();
        if (!q.length) break;
        if (!mlCanSend()) { if (mlCapHit()) mlCapLog(); break; }
        const budget = Math.min(mlCapLeft(), ML_REQ_MAX);
        const batch = [];
        let bytes = 0;
        const lim = mlOneOnly ? 1 : q.length;
        for (let i = 0; i < lim; i++) {
          const sz = mlSampleBytes(q[i]);
          if (batch.length && bytes + sz > budget) break;
          if (!batch.length && sz > budget) break;
          batch.push(q[i]);
          bytes += sz;
        }
        if (!batch.length) { mlCapLog(); break; }
        const body = mlSafeJson({ samples: batch });
        const res = await fetch(url, { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: body });
        let d = null; try { d = await res.json(); } catch (e) {}
        if (!res.ok) {
          dlog('report_primary_failed', { path: 'samples', status: res.status });
          /* v10.405: بنسجّل رد السيرفر نفسه وشكل الدفعة — الـ400 كان أعمى في اللوج */
          let raw = '';
          try { raw = (typeof d === 'object' && d) ? JSON.stringify(d).slice(0, 200) : String(d || '').slice(0, 200); } catch (e) {}
          dlog('ml_send_fail', {
            status: res.status,
            err: String((d && (d.error || d.status)) || '').slice(0, 60),
            body: raw,
            n: batch.length,
            bytes: bytes,
            keys: Object.keys((batch[0] || {})).join(','),
            imgLen: String((batch[0] && batch[0].img) || '').length,
            imgHead: String((batch[0] && batch[0].img) || '').slice(0, 24)
          });
          try { cover('samples_upload', { status: res.status, n: batch.length, bytes: bytes, err: String((d && (d.error || d.status)) || '').slice(0, 40) }); } catch (e) {}
          /* v10.297: دفعة مرفوضة (400/413) متوقفش الطابور كله — جرّب عينة واحدة،
             ولو العينة نفسها مرفوضة شيها عشان ما تبقاش زرار سام بيمنع الباقي */
          if (res.status === 400 || res.status === 413 || res.status === 422) {
            if (batch.length > 1) { mlOneOnly = true; continue; }
            try {
              const badId = batch[0] && batch[0].id;
              if (badId) mlSaveQueue(mlQueue().filter((x) => x && x.id !== badId));
              dlog('ml_poison_drop', { status: res.status, left: mlQueue().length });
            } catch (e3) {}
            mlOneOnly = false;
            continue;
          }
          fbAfterFail('samples', { samples: batch }, null);
          break;
        }
        fbReset('samples');
        mlOneOnly = false;
        const ids = batch.map((x) => x && x.id);
        mlSaveQueue(mlQueue().filter((x) => ids.indexOf(x && x.id) < 0));
        mlAddUsage(new Blob([body]).size);
        dlog('ml_sent', { n: ids.length, left: mlQueue().length, mb: Math.round((Number(mlUsage().b) || 0) / 104857.6) / 10, net: mlNet() });
        if (mlCapLeft() <= 0) { mlCapLog(); break; }
      }
    } catch (e) { try { dlog('ml_send_fail', { msg: String((e && e.message) || e).slice(0, 60) }); } catch (e2) {} }
    finally { mlFlushing = false; }
  }

  /* ---------------- v10.214: سجل موحّد لكل تصرف + توقيتاته ----------------
     logEvent(type, data) بيضيف زمن نسبي (performance.now) ومدة من آخر مرحلة،
     وبيبعت للغلاف لو موجود، وبيخزّن في نفس مخزن dlog اللي التقرير بيقرا منه. */
  let logT0 = (window.performance && performance.now) ? performance.now() : Date.now();
  let stageMark = logT0;
  let logSent = {};
  const SLOW_MS = 1500;
  function nowMs() { try { return (window.performance && performance.now) ? performance.now() : Date.now(); } catch (e) { return Date.now(); } }
  function logEvent(type, data) {
    try {
      const t = nowMs();
      const d = Object.assign({ p: Math.round(t - logT0), dt: Math.round(t - stageMark) }, data || {});
      stageMark = t;
      if (d.dt > SLOW_MS) d.slow = true;
      dlog(type, d);
      try {
        if (window.DeviceLogNative && typeof window.DeviceLogNative.log === 'function') window.DeviceLogNative.log(type, JSON.stringify(d));
      } catch (e) {}
      /* v10.214: أي استثناء/فشل/خطوة بطيئة يتبعت فورًا — بمنع تكرار ٦٠ ثانية لنفس النوع */
      try {
        const urgent = (type === 'exception' || type === 'slow' || type === 'stall' || /fail|error/.test(String(type)));
        if (urgent) {
          const key = String(type) + '|' + String(d.stage || d.msg || '');
          const now = Date.now();
          logSent = logSent || {};
          if (!logSent[key] || now - logSent[key] > 60000) {
            logSent[key] = now;
            try { sendDailyLogSoon(); } catch (e) {}
          }
        }
      } catch (e) {}
      return d;
    } catch (e) { return {}; }
  }
  /* مرحلة موقّتة: const end = stage('ocr'); ... ; end({fields: 3}) */
  function stage(name) {
    const t0 = nowMs();
    return function (extra) {
      const ms = Math.round(nowMs() - t0);
      const d = Object.assign({ stage: name, ms: ms }, extra || {});
      logEvent(ms > SLOW_MS ? 'slow' : 'stage', d);
      return ms;
    };
  }
  /* v10.216: الغلاف بينادي الدالة دي عند أي خطأ — بتبعت التقرير فورًا */
  try {
    window.__dlSendLog = function (reason) {
      try { logEvent('native_log', { reason: String(reason || '').slice(0, 120) }); } catch (e) {}
      try { sendDailyLogSoon(); } catch (e) {}
      return true;
    };
  } catch (e) {}
  /* v10.221: البدء البارد للسيرفر (تمرين قاعدة البيانات) — أول طلب بعد سكون
     بيستنى 35 ثانية ويعيد المحاولة، وبعدها 10 ثواني، بدل ما يطلع «خطأ سيرفر»
     على مجرد برد. المحاولات دي للسيرفر بس، ومش بتوقف أي حاجة في الواجهة. */
  const COLD_WAITS = [35000, 10000];
  const coldTries = {};
  function netTransient(status) {
    if (!status) return true;
    return status === 408 || status === 425 || status === 429 || status === 522 || status === 523 || status === 524 || (status >= 500 && status <= 599);
  }
  function sleepMs(ms) { return new Promise((r) => setTimeout(r, ms)); }
  /* v10.216: توقيت كل طلب شبكة في dl.dlog */
  try {
    const _fetch = window.fetch;
    if (_fetch && !window.__fetchTimed) {
      window.__fetchTimed = true;
      window.fetch = function (input, init) {
        const url = String((typeof input === 'string') ? input : (input && input.url) || '');
        const mine = url.indexOf(SYNC_BASE) === 0;
        const self = this;
        const args = arguments;
        const t0 = nowMs();
        const path = mine ? url.replace(SYNC_BASE, '').split('?')[0] : '';
        const baseInit = (args.length > 1 && args[1]) ? args[1] : null;
        const key = String((baseInit && baseInit.method) || 'GET').toUpperCase() + ' ' + path;
        let used = Number(coldTries[key] || 0);
        /* v10.364: كل محاولة ليها مهلة (٢٠ث للمزامنة، ١٢ث لغيرها)، والريتري بيحتفظ
           بالـsignal بتاع صاحبه — قبل كده كان بيشيله فتضيع المهلة */
        const attempt = () => {
          const init = baseInit ? Object.assign({}, baseInit) : {};
          let timer = 0;
          if (!init.signal) {
            const ms = mine ? 20000 : 12000;
            try {
              const ctl = new AbortController();
              init.signal = ctl.signal;
              timer = setTimeout(() => { try { ctl.abort(); } catch (e) {} }, ms);
            } catch (e) {}
          }
          const pr = _fetch.call(self, args[0], init);
          const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
          return pr.then((r) => { clear(); return r; }, (e) => { clear(); throw e; });
        };
        const run = (first) => {
          const pr = attempt();
          return pr.then((res) => {
            if (!mine) return res;
            if (netTransient(res.status) && used < COLD_WAITS.length) {
              const w = COLD_WAITS[used++];
              coldTries[key] = used;
              try { logEvent('net_cold', { path: path, status: res.status, wait: w, ms: Math.round(nowMs() - t0) }); } catch (e) {}
              return sleepMs(w).then(() => run(false));
            }
            try { logEvent('net', { path: path, ms: Math.round(nowMs() - t0), status: res.status }); } catch (e) {}
            return res;
          }).catch((err) => {
            if (mine && used < COLD_WAITS.length) {
              const w = COLD_WAITS[used++];
              coldTries[key] = used;
              try { logEvent('net_cold', { path: path, msg: String((err && err.message) || err).slice(0, 60), wait: w, ms: Math.round(nowMs() - t0) }); } catch (e) {}
              return sleepMs(w).then(() => run(false));
            }
            try { if (mine) logEvent('net_fail', { path: path, ms: Math.round(nowMs() - t0), msg: String((err && err.message) || err).slice(0, 80) }); } catch (e) {}
            throw err;
          });
        };
        return run(true);
      };
    }
  } catch (e) {}
  try {
    window.__logEvent = logEvent;
    window.addEventListener('error', (ev) => {
      try {
        logEvent('exception', {
          msg: String((ev && ev.message) || 'error').slice(0, 200),
          src: String((ev && ev.filename) || '').slice(0, 120) + ':' + ((ev && ev.lineno) || 0),
          stack: String((ev && ev.error && ev.error.stack) || '').slice(0, 600)
        });
      } catch (e) {}
    });
    window.addEventListener('unhandledrejection', (ev) => {
      try {
        const r = ev && ev.reason;
        /* v10.442: الرفض كان بيسجل الرسالة بس — بنسجل الملف والسطر والعمود كمان
           عشان الخطأ يبان مكانه من غير تخمين */
        logEvent('exception', {
          msg: String((r && r.message) || r || 'rejection').slice(0, 200),
          stack: String((r && r.stack) || '').slice(0, 800),
          file: String((r && (r.fileName || r.sourceURL)) || '').slice(0, 160),
          line: Number((r && (r.lineNumber || r.line)) || 0),
          col: Number((r && (r.columnNumber || r.column)) || 0),
          kind: 'promise'
        });
        try { cover('js_error', { kind: 'promise', msg: String((r && r.message) || r || '').slice(0, 80), line: Number((r && (r.lineNumber || r.line)) || 0) }); } catch (e2) {}
      } catch (e) {}
    });
  } catch (e) {}

  /* إرسال تقرير بالأخطاء فورًا: اللوج الكامل + ملخص الأخطاء + النسخة + الجهاز */
  async function sendErrorReport() {
    const team = (localStorage.getItem('dl.teamCode') || '').trim();
    const btn = $('#btnErrReport');
    const say = (t, bad) => { if (btn) { btn.textContent = t; btn.classList.toggle('bad', !!bad); } };
    if (!team) { say(T('errNoTeam'), true); return; }
    say(T('errSending'));
    const errs = {};
    (dlogBuf || []).forEach((r) => {
      if (!r || !r.ev) return;
      if (r.ev.indexOf('error') >= 0 || r.ev.indexOf('fail') >= 0) {
        const k = String((r.d && (r.d.msg || r.d.status)) || r.ev).slice(0, 40);
        errs[k] = (errs[k] || 0) + 1;
      }
    });
    const body = {
      kind: 'error_report',
      day: logToday(),
      ver: APP_VERSION,
      platform: (navigator.userAgent || '').indexOf('iPhone') >= 0 ? 'ios' : (/(Android)/.test(navigator.userAgent || '') ? 'android' : 'web'),
      ua: navigator.userAgent,
      errors: Object.keys(errs).sort((a, b) => errs[b] - errs[a]).slice(0, 10).map((k) => ({ k: k, n: errs[k] })),
      events: (dlogBuf || []).slice(-300),
      session: (function () { const r = recOn(); return r ? { mode: r.mode, startedAt: r.startedAt, stoppedAt: r.stoppedAt || 0, steps: (r.steps || []).slice(-160) } : null; })(),
      actions: (function () { const a = actRead(); const f = a.filter((x) => x.verdict === 'fail'); return { total: a.length, fails: f.length, last: a.slice(-60) }; })()
    };
    try {
      const res = await fetch(SYNC_BASE + '/log', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(body)
      });
      if (res.ok) { say(T('errSent')); dlog('error_report_sent', { ok: 1 }); }
      else { say(T('errFailed'), true); dlog('error_report_fail', { status: res.status }); }
    } catch (e) {
      say(navigator.onLine === false ? T('errOffline') : T('errFailed'), true);
      dlog('error_report_fail', { msg: String((e && e.message) || e), offline: navigator.onLine === false });
    }
  }

  /* v10.178: إحصاءات القراءة — الإجمالي الأول، وتحته تفصيل لكل موديل */
  function openReadStats() {
    const o = logRead();
    const pct = (a, b) => num(b ? Math.round((a / b) * 100) : 0) + '٪';
    const total = o.shots || 0;
    const avg = o.msN ? Math.round(o.msSum / o.msN) : 0;
    let html = '<div class="stats-wrap">';
    html += '<div class="stats-grid">' +
      '<div class="stat"><b>' + num(total) + '</b><span>' + esc(T('statsShots')) + '</span></div>' +
      '<div class="stat ok"><b>' + pct(o.readOk || 0, total) + '</b><span>' + esc(T('statsOk')) + '</span></div>' +
      '<div class="stat mid"><b>' + pct(o.readPartial || 0, total) + '</b><span>' + esc(T('statsPartial')) + '</span></div>' +
      '<div class="stat bad"><b>' + pct(o.readFail || 0, total) + '</b><span>' + esc(T('statsFail')) + '</span></div>' +
      '</div>';
    if (avg) html += '<div class="stats-line">' + esc(T('statsAvg')) + ': <b>' + num(avg) + ' ' + esc(T('statsMs')) + '</b></div>';
    const reasons = logTop(o.reasons);
    if (reasons.length) {
      html += '<div class="stats-sub">' + esc(T('statsReasons')) + '</div><ul class="stats-list">';
      reasons.forEach((r) => { html += '<li><span>' + esc(T('reason_' + r.k) || r.k) + '</span><b>' + num(r.n) + '</b></li>'; });
      html += '</ul>';
    }
    const models = Object.keys(o.models || {});
    if (models.length) {
      models.sort((a, b) => (o.models[b].n || 0) - (o.models[a].n || 0));
      html += '<div class="stats-sub">' + esc(T('statsModels')) + '</div>';
      models.slice(0, 30).forEach((k) => {
        const m = o.models[k] || {};
        html += '<details class="stats-model"><summary><span>' + esc(k) + '</span><b>' +
          num(m.n || 0) + ' · ' + pct(m.ok || 0, m.n || 0) + '</b></summary><div class="stats-mbody">' +
          esc(T('statsOk')) + ': ' + num(m.ok || 0) + ' · ' + esc(T('statsPartial')) + ': ' + num(m.part || 0) +
          ' · ' + esc(T('statsFail')) + ': ' + num(m.fail || 0);
        const rs = Object.keys(m.reasons || {});
        if (rs.length) {
          html += '<ul class="stats-list">';
          rs.sort((a, b) => m.reasons[b] - m.reasons[a]).slice(0, 5).forEach((r) => {
            html += '<li><span>' + esc(T('reason_' + r) || r) + '</span><b>' + num(m.reasons[r]) + '</b></li>';
          });
          html += '</ul>';
        }
        html += '</div></details>';
      });
    } else {
      html += '<div class="stats-line">' + esc(T('statsNone')) + '</div>';
    }
    html += '</div>';
    const st = $('#sheetTitle');
    if (st) st.textContent = T('statsTitle');
    $('#sheetScroll').innerHTML = html;
    $('#modal').hidden = false;
    try { history.pushState({ dlStats: 1 }, ''); } catch (e) {}
  }

  function dlogExport() {
    const head = {
      app: 'DeviceLog', version: APP_VERSION,
      ua: navigator.userAgent,
      lang: I18N.lang, tz: (Intl.DateTimeFormat().resolvedOptions() || {}).timeZone || '',
      screen: window.screen ? window.screen.width + 'x' + window.screen.height : '',
      dpr: window.devicePixelRatio || 1,
      exportedAt: new Date().toISOString()
    };
    const txt = JSON.stringify({ head: head, events: dlogBuf || [] }, null, 1);
    try {
      const blob = new Blob([txt], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const lname = 'DeviceLog-log-' + new Date().toISOString().slice(0, 10) + '.json';
      a.download = lname;
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 2000);
      dlog('log_export', { bytes: txt.length, file: lname });
      /* v10.523: الرسالة بتقول الملف اللي اتنزل، مش «تم» بس */
      toast(T('logSavedNamed', { f: lname }));
    } catch (e) {
      toast(T('logFail'), true);
    }
  }

  /* ---------- السجل اليومي: عدّادات بس، من غير أي IMEI أو سيريال أو أسماء ---------- */
  const LOG_PENDING = 'dl.logNowPending';
  let logNowBusy = false;
  /* v10.441: تسجيل الجلسة — على iOS (Safari مش بيسجل الشاشة) بنسجل خطوات مقروءة
     (دوسات/شاشات/تغيير حقول) وبتتبعت مع اللوج. مش بيسجل أي حاجة غير لما يدوس. */
  const REC_KEY = 'dl.sessionRec';
  function recOn() { try { return JSON.parse(localStorage.getItem(REC_KEY) || 'null'); } catch (e) { return null; } }
  function recSave(rec) { try { localStorage.setItem(REC_KEY, JSON.stringify(rec)); } catch (e) {} }
  function recPush(step) {
    const rec = recOn();
    if (!rec || !rec.on) return;
    try {
      rec.steps = (rec.steps || []).slice(-160);
      rec.steps.push(Object.assign({ t: Date.now() - (rec.startedAt || Date.now()) }, step));
      recSave(rec);
    } catch (e) {}
  }
  function recStart() {
    recSave({ on: true, mode: 'session', startedAt: Date.now(), ver: APP_VERSION, steps: [] });
    try { cover('session_rec_start', { mode: 'session' }); } catch (e) {}
    recPaint();
    try { toast(T('recStart')); } catch (e) {}
  }
  function recStop() {
    const rec = recOn() || {};
    rec.on = false; rec.stoppedAt = Date.now();
    recSave(rec);
    try { cover('session_rec_stop', { n: (rec.steps || []).length }); } catch (e) {}
    recPaint();
    try { toast(T('recStopped')); } catch (e) {}
  }
  function recPaint() {
    const rec = recOn();
    const on = !!(rec && rec.on);
    const b = $('#btnRec');
    if (b) {
      b.classList.toggle('rec', on);
      const sp = b.querySelector('span');
      if (sp) sp.textContent = on ? T('recStop') : T('recStart');
    }
    const dot = $('#recDot');
    if (dot) dot.hidden = !on;
  }
  function recWire() {
    if (window.__recWired) return;
    window.__recWired = 1;
    document.addEventListener('click', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('button,[data-id],.tab,.dnav-i,.setrow,.sw') : null;
      if (!el) return;
      recPush({ k: 'tap', id: el.id || '', txt: String(el.textContent || '').trim().slice(0, 28) });
    }, true);
    document.addEventListener('change', (e) => {
      const el = e.target || {};
      if (!el.id) return;
      const v = String(el.value == null ? '' : el.value);
      recPush({ k: 'field', id: el.id, len: v.length, v: /imei|serial|barcode/i.test(el.id) ? '' : v.slice(0, 24) });
    }, true);
    const b = $('#btnRec');
    if (b) b.addEventListener('click', () => { if ((recOn() || {}).on) recStop(); else recStart(); });
    recPaint();
    const pb = $('#btnProblem');
    if (pb) pb.addEventListener('click', async () => {
      const a = actRead();
      const f = a.filter((x) => x.verdict === 'fail');
      try { cover('problem_report', { n: a.length, fails: f.length }); } catch (e) {}
      const ok = await sendLogNow(pb);
      try { toast(ok ? T('problemSent', { n: num(a.length), f: num(f.length) }) : T('logNowFail'), !ok); } catch (e) {}
    });
  }
  /* v10.443: سجل أفعال بانتظار — كل عنصر بيعرّف النتيجة المتوقعة، وبعد كل دوسة
     بنقارن اللي حصل بالمتوقع ونكتب سطر واحد: عنصر / متوقع / حصل / نجح أو فشل.
     آخر ٦٠ فعل في بافر، وزرار «فيه مشكلة» بيبعتهم مع اللوج. */
  const ACT_KEY = 'dl.actLog';
  function actRead() { try { return JSON.parse(localStorage.getItem(ACT_KEY) || '[]') || []; } catch (e) { return []; } }
  function actWrite(a) { try { localStorage.setItem(ACT_KEY, JSON.stringify((a || []).slice(-60))); } catch (e) {} }
  function actProbe() {
    const vis = (sel) => { try { const e = $(sel); return !!(e && !e.hidden && e.getClientRects().length); } catch (e) { return false; } };
    const scr = ['#screen-scan', '#screen-list', '#screen-team', '#screen-send'].find((s) => vis(s)) || '';
    return {
      scr: scr,
      devices: (state.devices || []).filter((d) => !d.deleted).length,
      draft: Object.keys(state.draft || {}).filter((k) => state.draft[k]).length,
      settings: vis('#settings'),
      detail: vis('#detail'),
      rec: !!((recOn() || {}).on),
      colour: String((state.draft || {}).colour || ''),
      sr: String((state.draft || {}).sr || ''),
      learn: (function () { try { return localStorage.getItem('dl.learnOn') === '1'; } catch (e) { return false; } })(),
      repeat: (function () { try { return localStorage.getItem('dl.repeatLast') === '1'; } catch (e) { return false; } })(),
      torch: (function () { try { return localStorage.getItem('dl.torchAssist') === '1'; } catch (e) { return false; } })(),
      syncAt: (function () { try { return String(localStorage.getItem('dl.since') || ''); } catch (e) { return ''; } })(),
      reqs: (function () { try { return String((state.myReqs || []).length); } catch (e) { return ''; } })(),
      notifOpen: vis('#notifSheet'),
      reqForm: vis('#reqForm'),
      anySheet: vis('#settings') || vis('#detail') || vis('#notifSheet') || vis('#rvSheet') || vis('#learnConfirm') || vis('#askOv'),
      ask: (function () { try { const o = $('#askOv'); return !!(o && !o.hidden); } catch (e) { return false; } })(),
      nav: scr + '|' + ((vis('#settings') || vis('#detail') || vis('#notifSheet') || vis('#rvSheet') || vis('#learnConfirm') || vis('#askOv') || vis('#searchSheet')) ? 's' : '')
    };
  }
  /* المتوقع لكل عنصر: اسم الحقل اللي لازم يتغير + شرح بالعربي */
  function actExpect(id) {
    if (id && id.indexOf('tab:') === 0) return { f: 'scr', say: 'الشاشة تتغير' };
    if (id && id.indexOf('dnav:') === 0) return { f: 'nav', say: 'تفتح الشاشة أو الشيت الصح' };
    const map = {
      btnSync: { f: 'syncAt', say: 'آخر مزامنة يتغير' },
      btnReqRefresh: { f: 'reqs', say: 'الطلبات تتحدث' },
      btnBell: { f: 'notifOpen', say: 'شيت الإشعارات يفتح' },
      btnReqNew: { f: 'reqForm', say: 'فورم الطلب يفتح' },
      btnSave: { f: 'devices', say: 'عدد السجلات يزيد أو السجل يتحدث' },
      btnClear: { f: 'draft', say: 'المسودة تتفضى' },
      btnRec: { f: 'rec', say: 'التسجيل يبدأ أو يقف' },
      swLearn: { f: 'learn', say: 'وضع التعلّم يتقلب' },
      swRepeat: { f: 'repeat', say: 'كرر آخر اختيار يتقلب' },
      swTorch: { f: 'torch', say: 'مساعد الإضاءة يتقلب' },
      btnSettings: { f: 'settings', say: 'شاشة الإعدادات تفتح' },
      btnCloseSettings: { f: 'settings', say: 'شاشة الإعدادات تقفل' },
      rec: { f: 'detail', say: 'تفاصيل السجل تفتح' },
      dDel: { f: 'ask', say: 'شيت التأكيد يفتح' },
      askB: { f: 'ask', say: 'شيت التأكيد يقفل' },
      btnReqSend: { f: 'reqForm', say: 'الطلب يتبعت' }
    };
    if (map[id]) return map[id];
    if (/^tab/.test(id)) return { f: 'scr', say: 'الشاشة تتغير' };
    return null;
  }
  function actDiff(b, a) {
    const out = [];
    Object.keys(a).forEach((k) => { if (String(a[k]) !== String(b[k])) out.push(k + ': ' + b[k] + '→' + a[k]); });
    return out;
  }
  /* v10.465 (35a + الفراغ المنطقي): الحكم من نتيجة العملية نفسها.
     العملية بتنادي actOp(id, ok, detail) وبتكتب السطر بنفسها — مفيش تخمين من تغيّر الحالة. */
  let actClaim = null;
  const ACT_OPS = { btnSave: 1, btnSync: 1, btnReqRefresh: 1, btnReqSend: 1 };
  function actOp(id, ok, detail) {
    try {
      if (!actClaim || actClaim.id !== id || actClaim.done) return false;
      actClaim.done = true;
      const exp = actExpect(id) || {};
      const rec = {
        t: new Date().toISOString().slice(11, 19),
        ctl: id,
        exp: exp.say || '',
        act: String(detail || '').slice(0, 80) || 'مفيش تفاصيل',
        ms: Date.now() - actClaim.at,
        verdict: ok === null ? 'unchecked' : (ok ? 'pass' : 'fail'),
        why: (ok === true ? '' : String(detail || '')).slice(0, 90),
        src: 'op'
      };
      const all = actRead(); all.push(rec); actWrite(all);
      if (rec.verdict === 'fail') { try { cover('action_fail', { ctl: rec.ctl, exp: rec.exp, act: rec.act, why: rec.why }); } catch (e) {} }
      return true;
    } catch (e) { return false; }
  }
  function actKey(el) {
    if (!el) return '';
    if (el.dataset && el.dataset.tab) return 'tab:' + el.dataset.tab;
    if (el.dataset && el.dataset.id && el.classList && el.classList.contains('dev')) return 'rec';
    if (el.dataset && el.dataset.d) return 'dnav:' + el.dataset.d;
    const inner = el.querySelector ? el.querySelector('input[id]') : null;
    return el.id || (inner ? inner.id : '');
  }
  let actLast = { k: '', t: 0 };
  function actWire() {
    if (window.__actWired) return;
    window.__actWired = 1;
    document.addEventListener('click', (e) => {
      const hasPoint = (e.clientX || e.clientY) ? true : false;
      const hit0 = hasPoint ? document.elementFromPoint(e.clientX, e.clientY) : null;
      /* v10.485: النص جوه الزرار مش عنصر مستقل — بنحسب الزرار نفسه */
      const hit = (hit0 && hit0.closest) ? (hit0.closest('button,[role=button],a,.tab,.dnav-i,.sw,.setrow') || hit0) : hit0;
      const SEL = 'button,[data-id],.tab,.dnav-i,.setrow,.sw,[data-col],[data-scope],.pill';
      /* v10.464 (35d): لو الدوسة وقعت على عنصر مغطّى، بنكتب سطر برضه — مفيش صمت */
      let el = (e.target && e.target.closest ? e.target.closest(SEL) : null) || (hit && hit.closest ? hit.closest(SEL) : null) || hit || e.target;
      if (!el) return;
      /* v10.473 (35د): لو اللي فوق مش عنصر معروف، نشوف اللي تحته في نفس النقطة —
         عنصر مغطّى لازم يتكتب fail صريح «العنصر مغطّى بـ…» مش unchecked */
      let underEl = null;
      if (hasPoint && document.elementsFromPoint) {
        try {
          const stack = document.elementsFromPoint(e.clientX, e.clientY) || [];
          for (let i = 1; i < stack.length; i++) {
            const c = stack[i] && stack[i].closest ? stack[i].closest(SEL) : null;
            if (c && c !== el) { underEl = c; break; }
          }
        } catch (er) {}
      }
      const topIsCtl = !!(e.target && e.target.closest && e.target.closest(SEL));
      if (!topIsCtl && underEl) el = underEl;
      const id = actKey(el);
      const hitId = hit ? actKey(hit) : '';
      /* 35w: دوسة واحدة على السويتش بتوصل من الـlabel والـinput — بنكتبها مرة */
      const now = Date.now();
      if (id && actLast.k === id && now - actLast.t < 320) return;
      actLast = { k: id, t: now };
      const before = actProbe();
      const exp = actExpect(id);
      actClaim = { id: id, at: now, done: false };
      const wait = (id === 'btnSave' || id === 'btnReqSend' || id === 'btnSync' || id === 'btnReqRefresh') ? 1500 : 420;
      setTimeout(() => {
        /* 35a: العملية حكمت على نفسها — مفيش تخمين تاني */
        if (actClaim && actClaim.id === id && actClaim.done) return;
        if (ACT_OPS[id]) {
          /* العملية لسه مكتبتش نتيجتها — بنستناها، وبعدها بنقول إنها مكتبتش */
          setTimeout(() => {
            if (actClaim && actClaim.id === id && !actClaim.done) {
              const all = actRead();
              all.push({ t: new Date().toISOString().slice(11, 19), ctl: id, exp: (exp || {}).say || '', act: 'العملية مكتبتش نتيجتها', ms: Date.now() - now, verdict: 'unchecked', why: 'مفيش نتيجة من العملية', src: 'timer' });
              actWrite(all);
            }
          }, 8000);
          return;
        }
        const after = actProbe();
        const diff = actDiff(before, after);
        let verdict = 'unchecked', reason = '';
        if (!id) { reason = 'مفيش عنصر مستهدف'; }
        else if (!exp) { reason = ''; }
        else if (String(after[exp.f]) !== String(before[exp.f])) { verdict = 'pass'; }
        else { verdict = 'fail'; reason = 'مفيش تغيير في ' + exp.f; }
        /* v10.473 (35د): الدوسة على عنصر مغطّى = fail صريح، مش unchecked */
        const covered = !!(hasPoint && id && ((hit && el && !el.contains(hit) && !hit.contains(el)) || (!topIsCtl && underEl)));
        if (covered) {
          verdict = 'fail';
          const cov = hitId || String((hit && (hit.id || hit.className || hit.tagName)) || '').slice(0, 18);
          reason = 'العنصر مغطّى بـ' + cov;
        } else if (hasPoint && hitId && id && hitId !== id && hitId !== 'previewBar') {
          if (verdict === 'fail') reason = (reason ? reason + ' · ' : '') + 'وقعت على ' + hitId;
          else reason = 'وقعت على ' + hitId;
        }
        const rec = {
          t: new Date().toISOString().slice(11, 19),
          ctl: id || String(el.className || el.tagName || '').slice(0, 20),
          exp: exp ? exp.say : '',
          act: diff.slice(0, 4).join(' · ') || 'مفيش تغيير',
          ms: Date.now() - now,
          verdict: verdict,
          why: reason.slice(0, 90)
        };
        const all = actRead(); all.push(rec); actWrite(all);
        if (verdict === 'fail') { try { cover('action_fail', { ctl: rec.ctl, exp: rec.exp, act: rec.act, why: rec.why }); } catch (er) {} }
      }, wait);
    }, true);
  }
  async function sendLogNow(btn) {
    if (logNowBusy) return false;
    logNowBusy = true;
    try { return await sendLogNow1(btn); } finally { logNowBusy = false; }
  }
  async function sendLogNow1(btn) {
    const say = (t, bad) => { if (btn) { const sp = btn.querySelector ? (btn.querySelector('span') || btn) : btn; sp.textContent = t; if (btn.classList) btn.classList.toggle('bad', !!bad); } };
    if (navigator.onLine === false) { try { localStorage.setItem(LOG_PENDING, '1'); } catch (e) {} say(T('logNowOffline'), true); toast(T('logNowOffline'), true); return false; }
    say(T('logNowSending'));
    const o = logRead();
    const rid = 'LG-' + Date.now().toString(36).toUpperCase() + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
    const m = myMember() || {};
    const body = {
      kind: 'manual_report',
      reportId: rid,
      day: o.day,
      shots: o.shots, readOk: o.readOk, readPartial: o.readPartial, readFail: o.readFail, saves: o.saves,
      avgMs: o.msN ? Math.round(o.msSum / o.msN) : 0,
      reasons: logTop(o.reasons), brands: logTop(o.brands), errors: logTop(o.errors),
      ver: APP_VERSION,
      platform: platName(),
      device: myDevName(),
      deviceId: deviceId(),
      owner: m.name || localStorage.getItem('dl.savedBy') || '',
      memberId: m.memberId || '',
      branch: m.branchName || m.branch || '',
      events: (dlogBuf || []).slice(-300)
    };
    try {
      /* v10.262: سقف ١٠ ثواني — الزرار لازم يرد بنجاح أو فشل، مش يفضل معلّق */
      const res = await fetchT(SYNC_BASE + '/log', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) }, 10000);
      if (!res.ok) throw new Error('http ' + res.status);
      let d = null; try { d = await res.json(); } catch (e) { d = null; }
      const id = (d && (d.reportId || d.id || d.logId)) || rid;
      o.sentAt = Date.now(); o.errSent = errTotal(o); logWrite(o);
      try { localStorage.removeItem(LOG_PENDING); } catch (e) {}
      const msg = T('logNowSent', { id: '#' + id });
      say(msg);
      toast(msg);
      return true;
    } catch (e) {
      try { localStorage.setItem(LOG_PENDING, '1'); } catch (er) {}
      say(T('logNowFail'), true);
      toast(T('logNowFail'), true);
      return false;
    }
  }
  function retryPendingLog() {
    if (localStorage.getItem(LOG_PENDING) !== '1') return;
    if (navigator.onLine === false) return;
    sendLogNow($('#btnLogNow') || $('#glLogNow') || $('#ownLogNow') || null).catch(() => {});
  }
  let logErrTimer = null, logErrAt = 0;
  /* v10.483: تقرير تحديث — مرة واحدة لكل نسخة لكل جهاز، وبيوضح القديم → الجديد */
  async function updReportOnce() {
    try {
      const prev = localStorage.getItem('dl.lastVer') || '';
      const cur = APP_VERSION;
      const key = 'dl.updRep_' + cur;
      const done = localStorage.getItem(key) === '1';
      if (prev && prev !== cur && !done) {
        const body = {
          kind: 'update_report',
          from: prev, to: cur, at: new Date().toISOString(),
          how: (localStorage.getItem('dl.reloadedFor') === cur) ? 'auto' : 'button',
          device: myDevName(), platform: platName(), deviceId: deviceId(),
          ua: String(navigator.userAgent || '').slice(0, 180), ver: cur,
          /* v10.486: بيانات العضو عشان جدول «نسخة كل مستخدم» */
          member: (myMember() || {}).name || localStorage.getItem('dl.savedBy') || '',
          memberId: (myMember() || {}).memberId || '',
          role: (myMember() || {}).role || '',
          branch: (myMember() || {}).branchName || '',
          result: 'ok'
        };
        try { cover('update_done', { from: prev, to: cur, how: body.how }); } catch (e) {}
        try {
          await fetchT(SYNC_BASE + '/log', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(body) }, 8000);
          localStorage.setItem(key, '1');
        } catch (e) { /* لو السيرفر رفض، بنحاول في الفتحة الجاية */ }
      }
      try { localStorage.setItem('dl.lastVer', cur); } catch (e) {}
    } catch (e) {}
  }
  function updReportFail(reason) {
    try {
      const key = 'dl.updFail_' + APP_VERSION;
      if (localStorage.getItem(key) === '1') return;
      localStorage.setItem(key, '1');
      cover('update_fail', { reason: String(reason || '').slice(0, 120), ver: APP_VERSION });
      fetchT(SYNC_BASE + '/log', { method: 'POST', headers: authHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ kind: 'update_fail', reason: String(reason || '').slice(0, 160), ver: APP_VERSION, device: myDevName(), platform: platName(), deviceId: deviceId(), at: new Date().toISOString() }) }, 8000).catch(() => {});
    } catch (e) {}
  }
  function sendDailyLogSoon() {
    if (logErrTimer || (Date.now() - logErrAt) < 600000) return;
    logErrTimer = setTimeout(() => { logErrTimer = null; logErrAt = Date.now(); sendDailyLog(false, 'error').catch(() => {}); }, 15000);
  }
  const LOG_KEY = 'dl.dailyLog';
  function logToday() { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function logRead() {
    try {
      const raw = JSON.parse(localStorage.getItem(LOG_KEY) || 'null');
      if (raw && raw.day === logToday()) {
        raw.reasons = raw.reasons || {};
        raw.brands = raw.brands || {};
        raw.errors = raw.errors || {};
        raw.models = raw.models || {};
        return raw;
      }
    } catch (e) {}
    return { day: logToday(), shots: 0, readOk: 0, readPartial: 0, readFail: 0, saves: 0, sentAt: 0, msSum: 0, msN: 0, reasons: {}, brands: {}, errors: {}, models: {} };
  }
  function logCount(map, k) {
    if (!k) return;
    const key = String(k).slice(0, 40);
    map[key] = (map[key] || 0) + 1;
  }
  /* v10.295: تقرير محاولة قراءة صغير (≤٢ كيلو، من غير صور) — بيتبعت مع اللوج اليومي */
  function capReport(rep) {
    try {
      const o = logRead();
      const rec = {
        id: String(rep.id || '').slice(0, 24),
        v: APP_VERSION,
        pf: String(rep.platform || '').slice(0, 16),
        w: rep.w || 0, h: rep.h || 0,
        st: rep.stages || {},
        rows: rep.rowsN || 0,
        got: rep.got || {},
        miss: rep.miss || [],
        end: String(rep.end || '').slice(0, 24),
        ms: rep.ms || 0,
        at: Date.now()
      };
      o.caps = (o.caps || []).slice(-19).concat([rec]);
      logWrite(o);
      /* v10.295: كل محاولة بتتبعت للسيرفر (kind:"capture") — async ومش بتعطّل الواجهة */
      try { capSend(rec); } catch (e) {}
      return rec;
    } catch (e) { return null; }
  }

  /* v10.295: تقرير التصوير — ≤٢ك.ب بدون صور، وطابور لو الإرسال فشل */
  const CAP_Q_KEY = 'dl.capQ';
  function capQueueRead() { try { return JSON.parse(localStorage.getItem(CAP_Q_KEY) || '[]'); } catch (e) { return []; } }
  function capQueueWrite(a) { try { localStorage.setItem(CAP_Q_KEY, JSON.stringify((a || []).slice(-20))); } catch (e) {} }
  function capHeaders() {
    const h = { 'content-type': 'application/json' };
    try {
      const cfg = (typeof syncCfg === 'function' && syncCfg()) || null;
      if (cfg && cfg.code) h['x-team-code'] = cfg.code;
      if (cfg && cfg.deviceId) h['x-device-id'] = cfg.deviceId;
    } catch (e) {}
    return h;
  }
  function capCompact(rec) {
    const f = rec.got || {};
    const okEnd = rec.end === 'ok';
    const out = {
      ok: okEnd, stage: String(rec.end || ''), reason: String(rec.end || ''), ms: rec.ms || 0,
      shots: 1, readOk: okEnd ? 1 : 0, readPartial: (!okEnd && (f.imei1 || f.imei2 || f.serial)) ? 1 : 0,
      readFail: (!okEnd && !(f.imei1 || f.imei2 || f.serial)) ? 1 : 0, saves: 0,
      boxGot: !!(f.imei1 || f.imei2), labelArea: 0,
      hasImei1: !!f.imei1, hasImei2: !!f.imei2, hasSerial: !!f.serial,
      model: String(f.model || '').slice(0, 24),
      rows: rec.rows || 0, ver: rec.v || '', pf: rec.pf || '', w: rec.w || 0, h: rec.h || 0,
      stages: rec.st || {}, errors: [], events: []
    };
    try { if (JSON.stringify(out).length > 1900) { out.stages = {}; } } catch (e) {}
    return out;
  }
  async function capSend(rec) {
    const body = { kind: 'capture', report: capCompact(rec) };
    try {
      const res = await fetch(SYNC_BASE + '/log', { method: 'POST', headers: capHeaders(), body: JSON.stringify(body), keepalive: true });
      if (!res || !res.ok) throw new Error('status');
      capFlush();
    } catch (e) { const q = capQueueRead(); q.push(body); capQueueWrite(q); }
  }
  async function capFlush() {
    const q = capQueueRead();
    if (!q.length) return;
    const rest = [];
    for (let i = 0; i < q.length; i++) {
      try {
        const r = await fetch(SYNC_BASE + '/log', { method: 'POST', headers: capHeaders(), body: JSON.stringify(q[i]), keepalive: true });
        if (!r || !r.ok) rest.push(q[i]);
      } catch (e) { rest.push(q[i]); }
    }
    capQueueWrite(rest);
  }

  function logWrite(o) { try { localStorage.setItem(LOG_KEY, JSON.stringify(o)); } catch (e) {} }
  function logBump(k) {
    const o = logRead();
    if (typeof o[k] === 'number') o[k]++;
    logWrite(o);
  }
  function logTop(map) { return Object.keys(map || {}).sort((a, b) => map[b] - map[a]).slice(0, 5).map((k) => ({ k: k, n: map[k] })); }
  function platName() {
    try {
      const sh = window.DeviceLogShell || window.DeviceLogNative;
      if (sh && typeof sh.deviceInfo === 'function') {
        let d = sh.deviceInfo();
        if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
        if (d && typeof d === 'object' && d.platform) return String(d.platform).slice(0, 20);
      }
    } catch (e) {}
    const ua = navigator.userAgent || '';
    return ua.indexOf('iPhone') >= 0 || ua.indexOf('iPad') >= 0 ? 'ios' : (/Android/.test(ua) ? 'android' : 'web');
  }
  function myDevName() {
    const m = myMember() || {};
    const bits = [m.name || '', (m.branchName || m.branch || '')].filter(Boolean);
    return bits.join(' · ') || (localStorage.getItem('dl.savedBy') || '') || deviceId();
  }

  function errTotal(o) { let n = 0; const m = (o && o.errors) || {}; Object.keys(m).forEach((k) => { n += Number(m[k]) || 0; }); return n; }

  async function sendDailyLog(force, why) {
    if (!notifReady()) return;
    const o0 = logRead();
    // الإرسال تلقائي دايماً — مفيش خيار للمستخدم. لو النت قطع، بنستنى ونبعت أول ما يرجع
    if (navigator.onLine === false) return;
    // تقرير واحد كل ٢٤ ساعة؛ لو فشل الإرسال بنحاول تاني أول ما النت يرجع
    if (!force && o0.sentAt && Date.now() - o0.sentAt < 86400000) return;
    // فشل قبل كده؟ محاولة كل ساعة بالكتير (مفيش spam)
    if (!force && o0.lastTry && Date.now() - o0.lastTry < 3600000) return;
    dlog('report_try', { why: why || 'timer', errors: errTotal(o0) });
    const o = o0;
    if (!o.shots && !o.saves) return;
    const top = logTop;
    const body = {
      kind: 'daily_report',
      day: o.day,
      shots: o.shots, readOk: o.readOk, readPartial: o.readPartial, readFail: o.readFail, saves: o.saves,
      avgMs: o.msN ? Math.round(o.msSum / o.msN) : 0,
      reasons: top(o.reasons), brands: top(o.brands), errors: top(o.errors),
      ver: APP_VERSION,
      platform: platName(),
      deviceBrand: deviceInfo().brand,
      deviceModel: deviceInfo().model
    };
    try {
      const res = await fetch(SYNC_BASE + '/log', {
        method: 'POST',
        headers: authHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(body)
      });
      if (res.ok) { o.sentAt = Date.now(); o.errSent = errTotal(o); logWrite(o); fbReset('report'); dlog('report_sent', { ok: 1 }); }
      else {
        o.lastTry = Date.now(); logWrite(o);
        dlog('report_primary_failed', { path: 'log', status: res.status });
        dlog('report_fail', { status: res.status });
        fbAfterFail('report', body, (dlogBuf || []).slice(-100));
      }
    } catch (e) {
      o.lastTry = Date.now(); logWrite(o);
      dlog('report_primary_failed', { path: 'log', msg: String((e && e.message) || e) });
      dlog('report_fail', { msg: String((e && e.message) || e) });
      fbAfterFail('report', body, (dlogBuf || []).slice(-100));
    }
  }

  async function checkStaleCodes() {
    const adm = adminCode();
    const team = (localStorage.getItem('dl.teamCode') || '').trim();
    try {
      if (adm) {
        const res = await fetch(SYNC_BASE + '/admin/members', { headers: { 'x-admin-code': adm } });
        if (res.status === 401) {
          let d = null;
          try { d = await res.json(); } catch (e) {}
          if (d && d.error === 'bad_admin_code') {
            localStorage.removeItem('dl.adminCode');
            toast(T('codeChangedAdmin'), true);
            setTimeout(focusAdminCode, 400);
            return;
          }
        }
        return;
      }
      if (team) {
        const res = await fetch(SYNC_BASE + '/team/status?deviceId=' + encodeURIComponent(deviceId()), { headers: { 'x-team-code': team } });
        if (res.status === 401) {
          let d = null;
          try { d = await res.json(); } catch (e) {}
          if (d && d.error === 'bad_team_code') {
            localStorage.removeItem('dl.teamCode');
            localStorage.removeItem('dl.teamName');
            try { await DB.putProfile({ key: 'cfg:teamCode', value: '' }); } catch (e) {}
            syncStateSet('bad_code');
            paintConnChip();
            toast(T('codeChangedTeam'), true);
          }
        }
      }
    } catch (e) {}
  }



  /* ---------------- الفروع (BRANCHES-DESIGN §3) ---------------- */
  /* الفروع شغالة: مسار الدعوة القديم (دعوة لشخص + كود فريق) بيتقفل من الشاشات */
  const BRANCHES_ON = true;
  function brStat(sel, msg, bad) {
    const el = $(sel);
    if (!el) return;
    el.hidden = !msg;
    el.textContent = msg || '';
    el.className = 'admstat' + (bad ? ' bad' : ' ok');
  }
  function brClose(id) {
    const el = $(id);
    if (el) el.hidden = true;
    lockBody(false);
  }
  function brInviteToken() {
    let t = '';
    try {
      const q = new URLSearchParams(location.search || '');
      t = (q.get('invite') || '').trim();
    } catch (e) {}
    if (!t) {
      const m = /#\/join\?t=([A-Za-z0-9._-]+)/.exec(location.hash || '');
      t = m ? m[1] : '';
    }
    return /^[A-Za-z0-9._-]{6,200}$/.test(t) ? t : '';
  }
  function brErrMsg(status, d) {
    const code = (d && d.error) || '';
    if (status === 401 || code === 'unknown_code') return T('brUnknownCode');
    if (code === 'code_claimed') return T('brCodeClaimed');
    if (code === 'branch_disabled') return T('brUnavailable');
    if (status === 429 || code === 'too_many_attempts') return T('brTooMany');
    if (code === 'invite_expired') return T('brInviteExpired');
    if (code === 'invite_revoked') return T('brInviteRevokedMsg');
    if (code === 'bad_invite') return T('brInviteBad');
    if (code === 'employee_code_taken') return T('joinEmpTaken');
    if (code === 'already_claimed') return T('brAlready');
    if (code === 'upload_quota') return T('errUploadQuota');
    if (code === 'not_approved') return T('syncNotApproved');
    if (code === 'device_blocked' || code === 'blocked') return T('pinDeviceBlocked');
    if (code === 'pin_required') return T('pinNeedEnter');
    if (code === 'missing_permission') return T('admNoPerm', { p: permNameAr((d && d.permission) || '') });
    if (code === 'rate_limited' || status === 429) return T('admBusyRetry', { s: (d && d.retryAfter) || 5 });
    return T('admErrGeneric');
  }

  /* ---------- إعدادات الجهاز على السيرفر (بترجع مع /team/enter) ----------
     المفاتيح اللي بنرفعها ونطبّقها: اللغة، فلاتر القايمة، مدى الإرسال، وإعدادات المسح.
     أي مفتاح مش معروف أو قيمته غلط بيتجاهل — مفيش أي إعداد بيقدر يكسر التطبيق. */
  const SYNC_SETTINGS = {
    'ui.lang': { local: 'imeilog.lang', valid: (v) => v === 'ar' || v === 'en' },
    'list.brand': { local: 'dl.brandFilter', valid: (v) => typeof v === 'string' && v.length <= 60 },
    'list.group': { local: 'dl.groupBy', valid: (v) => typeof v === 'string' && v.length <= 40 },
    'send.range': { local: 'dl.range', valid: (v) => { try { const o = JSON.parse(v); return !!o && typeof o === 'object'; } catch (e) { return false; } } },
    'scan.frame': { local: 'dl.ticketFrame', valid: (v) => { try { const o = JSON.parse(v); return !!o && typeof o === 'object' && typeof o.w === 'number' && typeof o.h === 'number'; } catch (e) { return false; } } }
  };

  function applyServerSettings(settings) {
    if (!settings || typeof settings !== 'object') return 0;
    let n = 0;
    Object.keys(SYNC_SETTINGS).forEach((k) => {
      const v = settings[k];
      if (typeof v !== 'string') return;
      const rule = SYNC_SETTINGS[k];
      if (!rule.valid(v)) return;
      try { localStorage.setItem(rule.local, v); n++; } catch (e) {}
    });
    if (n) {
      try {
        I18N.set(localStorage.getItem('imeilog.lang') || I18N.lang);
        applyStatic(); refreshFields(); renderList(); renderSend();
        tkLoad(); tkApply();
      } catch (e) {}
    }
    return n;
  }

  /* رفع الإعدادات للسيرفر — بيتبعت بعد أي تغيير، والفشل بيعدي بصمت (النسخة المحلية تكفي) */
  let settingsPushTimer = null;
  function pushSettings() {
    clearTimeout(settingsPushTimer);
    settingsPushTimer = setTimeout(async () => {
      const payload = {};
      Object.keys(SYNC_SETTINGS).forEach((k) => {
        try { const v = localStorage.getItem(SYNC_SETTINGS[k].local); if (v !== null) payload[k] = String(v).slice(0, 4000); } catch (e) {}
      });
      if (!Object.keys(payload).length) return;
      const cfg = syncCfg && syncCfg();
      if (!cfg || !cfg.code || !cfg.deviceId) return;
      try {
        await fetch(SYNC_BASE + '/me/settings', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-team-code': cfg.code, 'x-device-id': cfg.deviceId },
          body: JSON.stringify({ settings: payload })
        });
      } catch (e) {}
    }, 1200);
  }

  async function brEnter() {
    const inp = $('#brEnterCode');
    const code = ((inp && inp.value) || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!code) { brStat('#brEnterStat', T('brCodeRequired'), true); if (inp) inp.focus(); return; }
    brStat('#brEnterStat', T('admSaving'));
    try {
      const res = await fetch(SYNC_BASE + '/team/enter', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ employeeCode: code, deviceId: deviceId(), deviceToken: deviceToken(), deviceInfo: deviceInfo() })
      });
      let d = null;
      try { d = await res.json(); } catch (e) {}
      if (!res.ok) { brStat('#brEnterStat', brErrMsg(res.status, d), true); return; }
      setMember({ memberId: d.memberId, name: d.name || '', nameEn: d.nameEn || '', role: d.role || '', branchName: d.branchName || '', ownerMember: d.ownerMember === true || d.isOwner === true, branchId: d.branchId || '', canEnterAdminCode: d.canEnterAdminCode === true, permissions: d.permissions || null, at: Date.now() });
      setJoinPending(false);
      brClose('#branchEnter');
      toast(T('brWelcome', { n: d.name || '' }));
      /* رئيس القسم بيروح على بروفايله على طول */
      if (isHeadMember(myMember())) { state.teamTab = 'admin'; localStorage.setItem('dl.teamTab', 'admin'); }
      renderTeamScreen();
      syncNow(null, null, true);
    } catch (e) {
      brStat('#brEnterStat', T('admErrGeneric'), true);
    }
  }

  async function brJoinSend() {
    const tok = brInviteToken() || state.brToken || '';
    const name = (($('#brJoinName') || {}).value || '').trim();
    const code = (($('#brJoinCode') || {}).value || '').trim().toUpperCase().replace(/\s+/g, '');
    if (!name) { brStat('#brJoinStat', T('approveNameRequired'), true); return; }
    if (!tok) { brStat('#brJoinStat', T('brInviteBad'), true); return; }
    brStat('#brJoinStat', T('admSaving'));
    try {
      const res = await fetch(SYNC_BASE + '/team/request', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ inviteToken: tok, name: name, employeeCode: code, deviceId: deviceId(), deviceToken: deviceToken(), deviceInfo: deviceInfo() })
      });
      let d = null;
      try { d = await res.json(); } catch (e) {}
      if (!res.ok) { brStat('#brJoinStat', brErrMsg(res.status, d), true); return; }
      /* v10.258: لو السيرفر رجّع pending:false يبقى اتقبل على طول — من غير شاشة انتظار */
      if (d && d.pending === false && (d.memberId || d.member)) {
        const mm = d.member || d;
        setMember({ memberId: mm.memberId || '', name: mm.name || name, nameEn: mm.nameEn || '', role: mm.role || '', branchName: mm.branchName || '', canEnterAdminCode: mm.canEnterAdminCode === true, permissions: mm.permissions || null, at: Date.now() });
        setJoinPending(false);
        brClose('#branchJoin');
        toast(T('brWelcome', { n: mm.name || name }));
        if (isHeadMember(myMember())) { state.teamTab = 'admin'; try { localStorage.setItem('dl.teamTab', 'admin'); } catch (e) {} }
        renderTeamScreen();
        syncNow(null, null, true);
        return;
      }
      joinState = 'pending';
      setJoinPending(true);
      brClose('#branchJoin');
      toast(T('brRequestSent'));
      startJoinPoll();
      renderTeamScreen();
    } catch (e) {
      brStat('#brJoinStat', T('admErrGeneric'), true);
    }
  }

  /* v10.235: لينك الدعوة — لو السيرفر رجّع الكود لوحده نبنيه، وممنوع نعرض لينك فاضي */
  function inviteLinkFrom(res) {
    if (res && (res.hasInvite === false || res.active === false)) return '';
    let u = String((res && (res.url || res.link)) || '').trim();
    if (u && /[?&#]invite=$/.test(u)) u = '';
    if (u) return u;
    const tok = String((res && (res.code || res.token || res.inviteCode || (res.invite && (res.invite.code || res.invite.token)))) || '').trim();
    if (!tok) return '';
    return location.origin + location.pathname + '?invite=' + encodeURIComponent(tok);
  }

  function inviteMetaText(info) {
    if (!info || !info.url) return '';
    const bits = [];
    if (info.maxUses === undefined || info.maxUses === null || Number(info.maxUses) <= 0) bits.push(T('invUsesFree'));
    else bits.push(T('invUses', { u: num(info.uses || 0), m: num(info.maxUses) }));
    if (info.expiresAt) bits.push(T('invExpires', { d: uiDate(info.expiresAt) }));
    return bits.join(' · ');
  }

  async function brLoadInvite() {
    try {
      const res = await adminCall('/admin/branch/invite');
      state.brInvite = inviteLinkFrom(res);
      state.brInviteInfo = res || null;
      state.brInviteNone = !!(res && (res.hasInvite === false || res.active === false));
    } catch (e) { state.brInvite = ''; state.brInviteInfo = null; }
    const el = $('#brInviteUrl');
    if (el) el.textContent = state.brInvite || (state.brInviteNone ? T('brInviteNoActive') : T('brInviteNotReady'));
    const meta = $('#brInviteMeta');
    if (meta) meta.textContent = inviteMetaText(state.brInviteInfo);
    return state.brInvite;
  }

  async function brRotateInvite() {
    if (!window.confirm(T('brInviteRotateAsk'))) return;
    try {
      const res = await adminCall('/admin/branch/invite', {});
      state.brInvite = inviteLinkFrom(res);
      state.brInviteInfo = res || null;
      const el = $('#brInviteUrl');
      if (el) el.textContent = state.brInvite || T('brInviteNotReady');
      const meta = $('#brInviteMeta');
      if (meta) meta.textContent = inviteMetaText(state.brInviteInfo);
      toast(T('brInviteRotated'));
    } catch (e) { toast(adminErrMsg(e), true); }
  }

  async function brRevokeInvite() {
    if (!window.confirm(T('brInviteRevokeAsk'))) return;
    try {
      const brId = String((state.brInviteInfo && (state.brInviteInfo.branchId || state.brInviteInfo.branch)) || myBranchId() || '').trim();
      await adminCall('/admin/branch/invite/revoke' + (brId ? '?branch=' + encodeURIComponent(brId) : ''), {});
      state.brInvite = '';
      state.brInviteInfo = null;
      const el = $('#brInviteUrl');
      if (el) el.textContent = T('brInviteNone');
      const meta = $('#brInviteMeta');
      if (meta) meta.textContent = '';
      toast(T('brInviteRevoked'));
    } catch (e) { toast(adminErrMsg(e), true); }
  }

  function brPendingHtml() {
    return '<div class="waitbox" id="brPending"><span style="flex:0 0 auto;width:34px;height:34px;border-radius:11px;display:flex;align-items:center;justify-content:center;background:rgba(255,196,0,.14);color:#FFD79A"><svg width="17" height="17"><use href="#i-users"/></svg></span>' +
      '<div><div class="wt">' + esc(T('brPendingTitle')) + '</div><div class="ws">' + esc(T('brPendingNote')) + '</div></div></div>' +
      '<button class="btn ghost" id="brPendingCancel" type="button"><span>' + esc(T('brPendingCancel')) + '</span></button>';
  }

  function brInviteCardHtml() {
    if (!canAddMembers()) return '';
    return '<div class="card" id="brInviteCard"><div class="card-title">' + esc(T('brInviteTitle')) + '</div>' +
      '<div class="invlink" id="brInviteUrl">—</div>' +
      '<div class="invmeta" id="brInviteMeta"></div>' +
      '<div class="drow" style="margin-top:10px">' +
      '<button class="btn ghost" id="brInvCopy" type="button" style="flex:1"><span>' + esc(T('copyCode')) + '</span></button>' +
      '<button class="btn primary" id="brInvShare" type="button" style="flex:1.4"><svg width="16" height="16"><use href="#i-send"/></svg><span>' + esc(T('brInviteShare')) + '</span></button>' +
      '</div>' +
      '<div class="drow" style="margin-top:8px">' +
      '<button class="btn ghost" id="brInvRotate" type="button" style="flex:1"><span>' + esc(T('brInviteRotate')) + '</span></button>' +
      '<button class="btn ghost" id="brInvRevoke" type="button" style="flex:1;color:#FF8A8A"><span>' + esc(T('brInviteRevoke')) + '</span></button>' +
      '</div></div>';
  }

  function wireBrInvite() {
    const cp = $('#brInvCopy');
    if (cp) cp.addEventListener('click', async () => {
      if (!state.brInvite) return;
      try { await navigator.clipboard.writeText(state.brInvite); toast(T('shareCopied')); } catch (e) { window.prompt(T('copyCode'), state.brInvite); }
    });
    const sh = $('#brInvShare');
    if (sh) sh.addEventListener('click', async () => {
      if (!state.brInvite) return;
      if (navigator.share) { try { await navigator.share({ text: state.brInvite }); } catch (e) {} }
      else { try { await navigator.clipboard.writeText(state.brInvite); toast(T('shareCopied')); } catch (e) {} }
    });
    const ro = $('#brInvRotate');
    if (ro) ro.addEventListener('click', brRotateInvite);
    const rv = $('#brInvRevoke');
    if (rv) rv.addEventListener('click', brRevokeInvite);
    if ($('#brInviteCard')) brLoadInvite();
  }

  function wireBrRenameSheet() {
    const ok = $('#brRenameOk');
    if (ok) ok.addEventListener('click', saveBrRename);
    const inp = $('#brRenameIn');
    if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveBrRename(); } });
  }

  function wireBranchSheets() {
    const go = $('#brEnterGo');
    if (go) go.addEventListener('click', brEnter);
    const ec = $('#brEnterCode');
    if (ec) ec.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); brEnter(); } });
    const jg = $('#brJoinGo');
    if (jg) jg.addEventListener('click', brJoinSend);
    const tok = brInviteToken();
    if (tok) {
      state.brToken = tok;
      const sheet = $('#branchJoin');
      if (sheet) {
        sheet.hidden = false;
        lockBody(true);
        ensureSheetClose();
        const t = $('#brJoinTitle'); if (t) t.textContent = T('brJoinTitle');
        const n = $('#brJoinNote'); if (n) n.textContent = T('brJoinNote');
        const l1 = $('#brJoinNameLbl'); if (l1) l1.textContent = T('admName');
        const l2 = $('#brJoinCodeLbl'); if (l2) l2.textContent = T('joinEmpShort');
        const b = $('#brJoinGo span'); if (b) b.textContent = T('brJoinSend');
      }
    }
  }

  function openBrEnter() {
    const sheet = $('#branchEnter');
    if (!sheet) return;
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    const t = $('#brEnterTitle'); if (t) t.textContent = T('brEnterTitle');
    const n = $('#brEnterNote'); if (n) n.textContent = T('brEnterNote');
    const l = $('#brEnterLbl'); if (l) l.textContent = T('joinEmpShort');
    const b = $('#brEnterGo span'); if (b) b.textContent = T('brEnterGo');
    const el = $('#brEnterCode');
    if (el) { el.value = ''; setTimeout(() => { try { el.focus(); } catch (e) {} }, 200); }
  }

  /* ---------------- التنبيهات + Web Push (عقد v6 §12) ---------------- */
  let notifTimer = 0, notifItems = [], notifUnreadN = 0, notifServerUnread = 0, pushState = '';

  function notifHeaders(extra) {
    /* v7 §1.1: هوية الجهاز بس */
    return authHeaders(extra);
  }

  function notifSupported() { return !!(myMember() || localStorage.getItem('dl.deviceToken')); }

  function paintBell() {
    const btn = $('#btnBell'), badge = $('#bellBadge');
    if (!btn) return;
    /* الجرس ظاهر دايمًا: مفعّل لما فيه كود فريق، ومعطّل بسبب واضح لما مفيش */
    btn.hidden = false;
    const on = notifReady();
    btn.classList.toggle('off', !on);
    btn.setAttribute('aria-disabled', on ? 'false' : 'true');
    btn.title = on ? T('notifTitle') : T('notifNoTeam');
    if (badge) {
      /* v10.523e: العدّاد المحلي (من قائمة الإشعارات) هو الأساس — رقم السيرفر احتياطي لو أكبر */
      let n = on ? (notifUnreadN || 0) : 0;
      if (on && notifServerUnread > n) n = notifServerUnread;
      badge.hidden = !n;
      badge.textContent = n > 9 ? '9+' : String(n);
    }
  }

  function notifReady() { return !!(myMember() || deviceToken() || adminCode()); }

  async function notifUnread() {
    if (!notifReady()) { notifUnreadN = 0; notifServerUnread = 0; paintBell(); return 0; }
    if (navigator.onLine === false) { return notifUnreadN; }
    try {
      const res = await fetch(SYNC_BASE + '/notifications/unread-count', { headers: notifHeaders() });
      if (!res.ok) { notifServerUnread = 0; paintBell(); return 0; }
      const d = await res.json();
      notifServerUnread = Number(d && d.count) || 0;
      if (notifServerUnread > notifUnreadN) notifUnreadN = notifServerUnread;
    } catch (e) { notifServerUnread = 0; }
    paintBell();
    return notifUnreadN;
  }

  const NOTIF_ICONS = { join_request: 'i-users', member_approved: 'i-check', permission_changed: 'i-gear', sync_failed: 'i-x', app_update: 'i-sheet', daily_report: 'i-list' };

  /* v10.523e: السيرفر مابيرجّعش حالة مقروء لكل إشعار، فالكود كان بيعتبرهم كلهم مقروءين:
     الشارة صفر ومخفية، و«تحديد الكل» مقفول على طول. الحالة بقت محلية ومحفوظة. */
  const NREAD_KEY = 'dl.notifRead';
  function nreadState() {
    try { return JSON.parse(localStorage.getItem(NREAD_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function nreadSave(st) { try { localStorage.setItem(NREAD_KEY, JSON.stringify(st)); } catch (e) {} }
  function nreadIs(it) {
    if (!it) return true;
    const st = nreadState();
    if (it.read === true) return true;
    if (st.allTs && Number(new Date(it.ts || 0)) <= Number(st.allTs)) return true;
    return !!(st.ids && st.ids[it.id]);
  }
  function nreadMark(ids) {
    const st = nreadState(); st.ids = st.ids || {};
    (ids || []).forEach((id) => { if (id) st.ids[id] = 1; });
    nreadSave(st);
  }
  function nreadMarkAll(ts) {
    const st = nreadState(); st.allTs = Number(ts) || Date.now(); st.ids = {};
    nreadSave(st);
  }
  function nreadDrop(id) {
    const st = nreadState();
    if (st.ids) delete st.ids[id];
    nreadSave(st);
  }
  function notifRecount() {
    notifUnreadN = (notifItems || []).filter((x) => !nreadIs(x)).length;
    try { const ab = $('#btnNotifAll'); if (ab) { ab.disabled = notifUnreadN === 0; ab.classList.toggle('off', notifUnreadN === 0); } } catch (e) {}
    paintBell();
  }

  /* v10.489 (تصميم-١): أي تاريخ جوه نص التنبيه يتعرض dd/mm/yyyy — صيغة واحدة في كل مكان */
  const AR_MONTHS_NUM = { 'يناير':1,'فبراير':2,'مارس':3,'أبريل':4,'ابريل':4,'مايو':5,'يونيو':6,'يوليو':7,'أغسطس':8,'اغسطس':8,'سبتمبر':9,'أكتوبر':10,'اكتوبر':10,'نوفمبر':11,'ديسمبر':12,
    'jan':1,'feb':2,'mar':3,'apr':4,'may':5,'jun':6,'jul':7,'aug':8,'sep':9,'oct':10,'nov':11,'dec':12 };
  function fmtDatesInText(v) {
    let t = String(v || '');
    /* 2026-12-28 → 28/12/2026 */
    t = t.replace(/(\d{4})[-\u2013\u2014](\d{2})[-\u2013\u2014](\d{2})/g, (m, y, mo, d) => d + '/' + mo + '/' + y);
    /* 29 ديسمبر 2026 → 29/12/2026 */
    t = t.replace(/(\d{1,2})\s+([\u0600-\u06FFa-zA-Z]+)\s+(\d{4})/g, (m, d, mo, y) => {
      const n = AR_MONTHS_NUM[String(mo).toLowerCase()] || AR_MONTHS_NUM[mo];
      return n ? (String(d).padStart(2, '0') + '/' + String(n).padStart(2, '0') + '/' + y) : m;
    });
    return t;
  }
  /* v10.523e: نص الإشعار جاي من السيرفر بالعربي — في الواجهة الإنجليزية بيتبدّل بعنوان النوع
     المترجم، وأي جسم فيه عربي بيتشال بدل ما يخلط لغتين في نفس الصف */
  function notifText(it) {
    const ar = /[\u0600-\u06FF]/;
    const en = !isArUI();
    if (!en) return { title: it.title || '', body: it.body || '' };
    const lbl = (function () { try { return kindLabel(it.kind) || ''; } catch (e) { return ''; } })();
    const title = (lbl && (!it.title || ar.test(it.title))) ? lbl : (it.title || lbl || '');
    const body = ar.test(it.body || '') ? '' : (it.body || '');
    return { title: title, body: body };
  }
  function notifRowHtml(it) {
    const icon = NOTIF_ICONS[it.kind] || 'i-bell';
    const rd = nreadIs(it);
    const nt = notifText(it);
    return '<div class="notifrow' + (rd ? '' : ' unread') + '" data-nid="' + esc(it.id) + '" role="button" tabindex="0">' +
      '<span class="nicon"><svg width="16" height="16"><use href="#' + icon + '"/></svg></span>' +
      '<span class="ntext"><b>' + esc(fmtDatesInText(nt.title)) + '</b>' +
      (nt.body ? '<span class="nbody">' + esc(fmtDatesInText(nt.body)) + '</span>' : '') +
      '<span class="ntime">' + esc(ago(it.ts)) + '</span></span>' +
      (rd ? '' : '<i class="ndot"></i>') +
      /* v10.523e: حذف إشعار واحد — القائمة كانت بتكبر للأبد والفراغ مايتوصلش */
      '<button type="button" class="ndel" data-ndel="' + esc(it.id) + '" aria-label="' + esc(T('notifDelete')) + '">×</button></div>';
  }
  /* حذف إشعار: محلي فورًا، والسيرفر لو عنده المسار */
  async function notifDelete(id) {
    if (!id) return;
    try {
      await fetch(SYNC_BASE + '/notifications/delete', { method: 'POST', headers: notifHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ ids: [id] }) });
    } catch (e) {}
    notifItems = (notifItems || []).filter((x) => x.id !== id);
    nreadDrop(id);
    const list = $('#notifList');
    if (list) list.innerHTML = notifItems.length ? notifItems.map(notifRowHtml).join('') : '<div class="empty">' + esc(T('notifEmpty')) + '</div>';
    notifRecount();
  }

  async function notifLoad() {
    const box = $('#notifList');
    if (!box) return;
    /* v10.491 (تصميم-٣٣): هيكل تحميل بدل شرطة ساكتة */
    if (!box.dataset.loaded) box.innerHTML = '<div class="nskel"><i></i><i></i><i></i></div>';
    if (!notifReady()) {
      box.innerHTML = '<div class="empty">' + esc(T('notifNoTeam')) + '</div>';
      return;
    }
    if (navigator.onLine === false) {
      box.innerHTML = '<div class="empty">' + esc(T('offlineBanner')) + '</div>';
      return;
    }
    try {
      const res = await fetch(SYNC_BASE + '/notifications?since=0&limit=50', { headers: notifHeaders() });
      if (!res.ok) {
        box.innerHTML = '<div class="empty">' + esc(res.status === 403 ? T('syncNotApproved') : T('notifFail')) + '</div>';
        return;
      }
      const d = await res.json();
      const seen = {};
      notifItems = ((d && d.items) || []).filter(x => { if (!x || !x.id || seen[x.id]) return false; seen[x.id] = 1; return true; });
    } catch (e) {
      box.innerHTML = '<div class="empty">' + esc(T('notifFail')) + '</div>';
      return;
    }
    box.innerHTML = notifItems.length
      ? notifItems.map(notifRowHtml).join('')
      : '<div class="empty">' + esc(T('notifEmpty')) + '</div>';
    box.classList.toggle('noscroll', notifItems.length <= 3);
    try { box.dataset.loaded = '1'; } catch (e) {}
    notifRecount();
  }

  async function notifRead(payload) {
    try {
      const res = await fetch(SYNC_BASE + '/notifications/read', {
        method: 'POST', headers: notifHeaders({ 'content-type': 'application/json' }), body: JSON.stringify(payload)
      });
      return !!res.ok;
    } catch (e) { return false; }
  }

  async function openNotifSheet() {
    const sheet = $('#notifSheet');
    if (!sheet) return;
    const ttl = $('#notifTitle'); if (ttl) ttl.textContent = T('notifTitle');
    const pb0 = $('#btnPushOn span'); if (pb0) pb0.textContent = T('pushOn');
    const ab0 = $('#btnNotifAll span'); if (ab0) ab0.textContent = T('notifAll');
    if (!notifReady()) {
      sheet.hidden = false;
      lockBody(true);
      ensureSheetClose();
      const box0 = $('#notifList');
      if (box0) box0.innerHTML = '<div class="empty">' + esc(T('notifNoTeam')) + '</div>';
      return;
    }
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    const t = $('#notifTitle'); if (t) t.textContent = T('notifTitle');
    const pb = $('#btnPushOn span'); if (pb) pb.textContent = T('pushOn');
    const card = document.querySelector('#notifSheet .notifcard');
    if (card) card.classList.remove('namesheet');
    const ab = $('#btnNotifAll span'); if (ab) ab.textContent = T('notifAll');
    const cb0 = $('#btnNotifClear span'); if (cb0) cb0.textContent = T('notifClear');
    paintPushState();
    await notifLoad();
    /* v10.394: فتح الشيت مش بيعلم كل حاجة مقروءة — التعليم بيحصل لما المستخدم يدوس على الإشعار،
       وإلا «تحديد الكل كمقروء» بيبقى بلا معنى */
  }


  function closeNotifSheet() {
    const sheet = $('#notifSheet');
    if (sheet) sheet.hidden = true;
    lockBody(false);
  }

  function notifGo(it) {
    const kind = it && it.kind;
    closeNotifSheet();
    if (kind === 'app_update') { try { showUpdateBar(true); } catch (e) {} return; }
    /* v10.461: member_joined وmember_added كانوا بيقعوا على «/» فيفتحوا السجلات بدل الفريق */
    if (kind === 'join_request' || kind === 'member_approved' || kind === 'permission_changed' || kind === 'sync_failed' || kind === 'member_joined' || kind === 'member_added') {
      setTab('team');
      if (canAdmin() && (localStorage.getItem('dl.teamTab') === 'admin' || isHeadMember(myMember()))) { state.teamTab = 'admin'; }
      renderTeamScreen();
      return;
    }
    /* v10.394: التنقّل بس لمسار جوه التطبيق — أي رابط تاني (أو فاضي) بيتجاهل والشيت بيتقفل.
       قبل كده location.pathname = url كان بيطلّع المستخدم على 404 بره المشروع. */
    const url = it && it.data && it.data.url;
    if (typeof url !== 'string' || !url) return;
    const base = '/computer-team-tools/';
    let p = '';
    try { p = String(new URL(url, location.origin).pathname || ''); } catch (e) { p = String(url).split('?')[0]; }
    /* v10.398: «/» يعني الشاشة الرئيسية — نروح للقايمة بدل ما نتجاهل الإشعار */
    const rel = p === '/' ? '' : p.slice(base.length);
    if (p !== '/' && p.indexOf(base) !== 0) { try { dlog('notif_go_ignored', { p: p.slice(0, 40) }); } catch (e) {} return; }
    if (!rel || rel === 'index.html' || rel === '') { try { setTab('list'); renderList(); } catch (e) {} return; }
    if (rel.indexOf('index.html') === 0) { try { setTab('list'); renderList(); } catch (e) {} return; }
    try { location.hash = ''; location.pathname = p; } catch (e) {}
  }

  /* ---------- v10.67: البحث السريع (فروع / أعضاء / سجلات) ---------- */
  let searchTimer = 0;

  function wireSearchOpen() {
    const b = $('#btnSearchOpen');
    if (!b || b.dataset.wired) return;
    b.dataset.wired = '1';
    b.addEventListener('click', () => { try { openSearch(); } catch (e) {} });
  }
  function openSearch() {
    const sheet = $('#searchSheet');
    if (!sheet) return;
    sheet.hidden = false;
    lockBody(true);
    ensureSheetClose();
    try { wireSearchChrome(); } catch (e) {}
    const inp = $('#searchIn');
    if (inp) { inp.value = ''; setTimeout(() => { try { inp.focus(); } catch (e) {} }, 120); }
    renderSearch('');
    if (notifReady()) {
      if (!(state.admin.members || []).length) adminCall('/admin/members').then(o => { state.admin.members = (o && (o.members || o.items)) || []; }).catch(() => {});
      if (!(state.branches || []).length) adminCall('/admin/branches').then(o => { state.branches = (o && o.branches) || []; }).catch(() => {});
    }
  }

  /* v10.395: البحث بالعربي بيلاقي الإنجليزي والعكس (جالكسي ↔ Galaxy) */
  const SEARCH_ALIAS = [
    ['جالكسي', 'galaxy'], ['جلاكسى', 'galaxy'], ['سامسونج', 'samsung'], ['سامسونغ', 'samsung'],
    ['ايفون', 'iphone'], ['آيفون', 'iphone'], ['ابل', 'apple'], ['أبل', 'apple'],
    ['ريد مي', 'redmi'], ['ريدمي', 'redmi'], ['شاومي', 'xiaomi'], ['شياومي', 'xiaomi'],
    ['انفينكس', 'infinix'], ['إنفينكس', 'infinix'], ['تكنو', 'tecno'], ['اوبو', 'oppo'], ['أوبو', 'oppo'],
    ['فيفو', 'vivo'], ['ريلمي', 'realme'], ['ريالمي', 'realme'], ['هونر', 'honor'], ['نوكيا', 'nokia'],
    ['بوكو', 'poco'], ['موتورولا', 'motorola'], ['ون بلس', 'oneplus'], ['ونبلس', 'oneplus'],
    ['ايتل', 'itel'], ['لينوفو', 'lenovo'], ['هواوي', 'huawei'], ['بيكسل', 'pixel'],
    ['ايباد', 'ipad'], ['تابلت', 'tab'], ['نوت', 'note'], ['الترا', 'ultra'], ['برو', 'pro']
  ];
  function searchVariants(term) {
    const t0 = String(term || '').trim().toLowerCase();
    if (!t0) return [];
    const out = [t0];
    SEARCH_ALIAS.forEach(([ar, en]) => {
      const a = ar.toLowerCase(), e = en.toLowerCase();
      if (t0.indexOf(a) >= 0) out.push(t0.split(a).join(e));
      else if (t0.indexOf(e) >= 0) out.push(t0.split(e).join(a));
      else if (a.indexOf(t0) === 0 || e.indexOf(t0) === 0) { out.push(a); out.push(e); }
    });
    return out.filter((v, i, arr) => v && arr.indexOf(v) === i);
  }

  function searchResults(q) {
    const term = String(q || '').trim().toLowerCase();
    const out = { branches: [], members: [], records: [] };
    if (!term) return out;
    const variants = searchVariants(term);
    const hit = (v) => {
      const s = String(v || '').toLowerCase();
      if (!s) return false;
      for (let i = 0; i < variants.length; i++) if (s.indexOf(variants[i]) >= 0) return true;
      return false;
    };
    /* v10.523k: كل نتيجة بتقول على إيه اتطابقت — البحث بيدّعي ٤ أنواع، فلازم يوري السبب */
    const why = (pairs) => { for (let i = 0; i < pairs.length; i++) { if (hit(pairs[i][1])) return pairs[i][0]; } return ''; };
    out.branches = (state.branches || []).map(b => ({ b: b, on: why([['branch', b.name], ['branchId', b.branchId]]) }))
      .filter(x => x.on).map(x => Object.assign({}, x.b, { on: x.on }));
    out.members = (state.admin.members || []).map(m => ({ m: m, on: why([['name', m.name], ['name', m.owner], ['employeeCode', m.employeeCode], ['branch', m.branchName]]) }))
      .filter(x => x.on).map(x => Object.assign({}, x.m, { on: x.on }));
    out.records = (state.devices || []).filter(d => !d.deleted).map(d => ({ d: d, on: why([['imei1', d.imei1], ['imei2', d.imei2], ['serial', d.serial], ['barcode', d.barcode], ['model', d.name], ['code', d.code]]) }))
      .filter(x => x.on).map(x => Object.assign({}, x.d, { on: x.on }));
    return out;
  }

  function wireSearchChrome() {
    /* v10.523k: زر مسح من صنعنا (زر المتصفح ١٤px مش كنترول)، وعنوان للشيت، وإغلاق زي باقي الشيتات */
    const st = $('#searchTitle'); if (st) st.textContent = T('searchTitle');
    const x = $('#searchX');
    if (x && !x.dataset.wired) { x.dataset.wired = '1'; x.addEventListener('click', () => { try { closeSearch(); } catch (e) {} }); }
    const cl = $('#searchClear');
    if (cl && !cl.dataset.wired) {
      cl.dataset.wired = '1';
      cl.addEventListener('click', () => { const i2 = $('#searchIn'); if (i2) { i2.value = ''; i2.focus(); } renderSearch(''); });
    }
    const inp = $('#searchIn');
    if (inp && !inp.dataset.wiredClear) {
      inp.dataset.wiredClear = '1';
      inp.addEventListener('input', () => { if (cl) cl.hidden = !inp.value; });
    }
    if (cl) cl.hidden = !(inp && inp.value);
  }

  function grpCountText(kind, n) {
    const k = Number(n) || 0;
    if (kind === 'branches') return k === 1 ? T('oneBranch') : T('nBranches', { n: num(k) });
    if (kind === 'members') return k === 1 ? T('oneMember') : T('nMembers', { n: num(k) });
    return devCountText(k);
  }

  function renderSearch(q) {
    const box = $('#searchOut');
    if (!box) return;
    const r = searchResults(q);
    const term = String(q || '').trim();
    if (!term) { box.innerHTML = '<div class="empty">' + esc(T('searchHint')) + '</div>'; return; }
    const total = r.branches.length + r.members.length + r.records.length;
    if (!total) {
      /* v10.523j: «مفيش حاجة بالاسم ده» بتوصف بحث أضيق من اللي اتعمل، ومن غير مخرج */
      box.innerHTML = '<div class="empty-state">' + esc(T('searchNoneWide')) +
        '<button type="button" class="btn ghost" id="searchClear2" style="margin-top:10px">' + esc(T('searchClear')) + '</button></div>';
      const sc2 = $('#searchClear2');
      if (sc2) sc2.addEventListener('click', () => { const i2 = $('#searchIn'); if (i2) { i2.value = ''; i2.focus(); } renderSearch(''); });
      return;
    }
    const grp = (title, items, kind, more) => {
      if (!items.length) return '';
      /* v10.523n: عدّاد المجموعة بصيغة صح («فرع واحد» مش «1 فروع») */
      /* العنوان نفسه هو العدّاد بصيغته الصح — مفيش «فروع · فرع واحد» */
      return '<div class="sgrp"><div class="sgrph">' + esc(grpCountText(kind, items.length)) + '</div>' +
        items.slice(0, 5).map(it => it.html).join('') +
        (items.length > 5 ? '<button type="button" class="smore" data-more="' + kind + '">' + esc(T('searchAll')) + ' · ' + num(items.length) + '</button>' : '') +
        '</div>';
    };
    const bHtml = r.branches.map(b => ({ html: '<button type="button" class="srow" data-sb="' + esc(b.branchId) + '"><span class="stxt"><b>' + esc(brLabel(brName(b))) + '</b><span>' + esc(memberGroupCount(Number(b.members) || 0)) + '</span></span></button>' }));
    const mHtml = r.members.map(m => ({ html: '<button type="button" class="srow" data-sm="' + esc(m.memberId || '') + '"><span class="stxt"><b>' + esc(m.name || m.owner || '') + '</b><span>' + esc([m.branchName || '', m.employeeCode || ''].filter(Boolean).join(' · ')) + '</span></span></button>' }));
    const dHtml = r.records.map(d => ({ html: '<button type="button" class="srow" data-sd="' + esc(d.id) + '"><span class="stxt"><b>' + esc(d.name || d.code || '') + '</b><span dir="ltr">' + esc(d.imei1 || d.serial || '') + '</span></span></button>' }));
    box.innerHTML = grp(T('searchBranches'), bHtml, 'branches') + grp(T('searchMembers'), mHtml, 'members') + grp(T('searchRecords'), dHtml, 'records');
    $$('#searchOut [data-sb]').forEach(b => b.addEventListener('click', () => {
      closeSearch();
      if (!canAdmin()) { toast(T('searchNoAccess'), true); return; }
      state.ownerTab = 'branches'; state.ownerInner = '';
      try { localStorage.setItem('dl.ownerTab', 'branches'); } catch (e) {}
      setTab('team'); renderTeamScreen();
    }));
    $$('#searchOut [data-sm]').forEach(b => b.addEventListener('click', () => {
      closeSearch();
      if (!canAdmin()) { toast(T('searchNoAccess'), true); return; }
      const mid = b.dataset.sm;
      state.teamTab = 'admin';
      setTab('team'); renderTeamScreen();
      const openIt = () => {
        const m = (state.admin.members || []).find(x => x.memberId === mid);
        if (!m) return false;
        state.admin.current = m;
        try { openMemberMenu(mid); } catch (e) {}
        return true;
      };
      if (!openIt()) setTimeout(openIt, 600);   /* لو القايمة لسه بتتحمل */
    }));
    /* v10.395: نتيجة الجهاز بتفتح القايمة مركّزة على السجل نفسه (تمييز + سكرول) */
    $$('#searchOut [data-sd]').forEach(b => b.addEventListener('click', () => {
      const id = b.dataset.sd;
      closeSearch();
      setTab('list');
      try { state.search = ''; } catch (e) {}
      try { renderList(); } catch (e) {}
      setTimeout(() => {
        try {
          const row = document.querySelector('#listBody [data-id="' + id + '"]');
          if (!row) return;
          row.classList.add('focusrec');
          row.scrollIntoView({ block: 'center' });
          setTimeout(() => { try { row.classList.remove('focusrec'); } catch (e) {} }, 2800);
        } catch (e) {}
      }, 320);
    }));
    $$('#searchOut [data-more]').forEach(b => b.addEventListener('click', () => {
      const kind = b.dataset.more;
      closeSearch();
      if (kind === 'members' && canAdmin()) { state.ownerTab = 'members'; state.ownerInner = 'list'; setTab('team'); renderTeamScreen(); }
      else if (kind === 'branches' && canAdmin()) { state.ownerTab = 'branches'; setTab('team'); renderTeamScreen(); }
      else setTab('list');
    }));
  }

  function closeSearch() {
    const sheet = $('#searchSheet');
    if (sheet) sheet.hidden = true;
    lockBody(false);
  }

  function wireSearch() {
    const btn = $('#btnSearch');
    if (btn) btn.addEventListener('click', openSearch);
    const inp = $('#searchIn');
    if (inp) inp.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => renderSearch(inp.value), 300);   /* debounce ٣٠٠ms */
    });
    const sheet = $('#searchSheet');
    if (sheet) {
      const bd = sheet.querySelector('[data-close]');
      if (bd) bd.addEventListener('click', closeSearch);
    }
  }

  function paintPushState() {
    const el = $('#notifState');
    if (!el) return;
    const msg = pushState ? T(pushState) : '';
    el.hidden = !msg;
    el.textContent = msg;
  }

  function urlB64ToU8(base64) {
    const pad = '='.repeat((4 - base64.length % 4) % 4);
    const s = (base64 + pad).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(s);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }

  async function enablePush() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      pushState = 'pushUnsupported'; paintPushState(); return;
    }
    if (isIosWeb()) { pushState = 'pushIos'; }
    let perm = Notification.permission;
    if (perm === 'default') { try { perm = await Notification.requestPermission(); } catch (e) { perm = 'denied'; } }
    if (perm !== 'granted') { pushState = 'pushDenied'; paintPushState(); return; }
    pushState = 'pushWorking'; paintPushState();
    try {
      const reg = await navigator.serviceWorker.ready;
      const kr = await fetch(SYNC_BASE + '/notifications/vapid-public-key', { headers: notifHeaders() });
      const kd = await kr.json();
      if (!kd || !kd.key) throw new Error('no_key');
      let sub = await reg.pushManager.getSubscription();
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToU8(kd.key) });
      const res = await fetch(SYNC_BASE + '/notifications/subscribe', {
        method: 'POST', headers: notifHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ subscription: sub.toJSON() })
      });
      if (!res.ok) throw new Error(String(res.status));
      pushState = 'pushOk';
    } catch (e) {
      pushState = 'pushFail';
    }
    paintPushState();
  }

  function wireNotifs() {
    const bell = $('#btnBell');
    if (bell) bell.addEventListener('click', openNotifSheet);
    const list = $('#notifList');
    if (list) list.addEventListener('click', async (ev) => {
      const del = ev.target.closest ? ev.target.closest('[data-ndel]') : null;
      if (del) { ev.preventDefault(); ev.stopPropagation(); await notifDelete(del.getAttribute('data-ndel')); return; }
      const row = ev.target.closest ? ev.target.closest('[data-nid]') : null;
      if (!row) return;
      const it = notifItems.find(x => x.id === row.dataset.nid);
      if (it && !nreadIs(it)) {
        /* v10.523e: التعليم محلي فورًا — السيرفر ممكن مايكونش عنده المسار */
        nreadMark([it.id]);
        notifRead({ ids: [it.id] }).catch(() => {});
        row.classList.remove('unread');
        const d0 = row.querySelector('.ndot'); if (d0) d0.remove();
        notifRecount();
      }
      notifGo(it);
    });
    const all = $('#btnNotifAll');
    /* v10.492 (تصميم-٣٠): الزرار مقفول والعدّاد صفر */
    try { if (all) { all.disabled = (notifUnreadN || 0) === 0; all.classList.toggle('off', (notifUnreadN || 0) === 0); } } catch (e) {}
    if (all) all.addEventListener('click', async () => {
      if (!notifReady()) { toast(T('notifNoTeam'), true); return; }
      notifRead({ all: true }).catch(() => {});
      nreadMarkAll(Date.now());
      notifItems = notifItems.map(x => Object.assign({}, x, { read: true }));
      notifUnreadN = 0; notifServerUnread = 0; paintBell();
      const list = $('#notifList');
      if (list) list.querySelectorAll('.notifrow.unread').forEach(r => { r.classList.remove('unread'); const d = r.querySelector('.ndot'); if (d) d.remove(); });
      toast(T('notifAllDone'));
    });
    const pb = $('#btnPushOn');
    if (pb) pb.addEventListener('click', enablePush);
    /* v10.523e: مسح الكل — القائمة كانت بتكبر للأبد */
    const clr = $('#btnNotifClear');
    if (clr) clr.addEventListener('click', async () => {
      if (!notifReady()) { toast(T('notifNoTeam'), true); return; }
      if (!(notifItems || []).length) { toast(T('notifEmpty'), true); return; }
      if (!confirm(T('notifClearAsk'))) return;
      try { await fetch(SYNC_BASE + '/notifications/clear', { method: 'POST', headers: notifHeaders({ 'content-type': 'application/json' }), body: '{}' }); } catch (e) {}
      notifItems = [];
      nreadMarkAll(Date.now());
      const l0 = $('#notifList'); if (l0) l0.innerHTML = '<div class="empty">' + esc(T('notifEmpty')) + '</div>';
      notifRecount();
      toast(T('notifClearDone'));
    });
    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('message', (ev) => {
        const d = (ev && ev.data) || {};
        if (d && d.type === 'devicelog-notification') {
          notifUnread().catch(() => {});
          if (d.kind) notifGo({ kind: d.kind, data: { url: d.url } });
        }
      });
    }
    paintBell();
  }

  function notifPollStart() {
    if (notifTimer) return;
    notifTimer = setInterval(() => { if (!document.hidden && navigator.onLine !== false) notifUnread().catch(() => {}); }, 60000);
  }

  function ensureSheetCloseHook() {
    ensureSheetClose();
    $$('.detail-modal, .sheet-modal').forEach(wireSheetDrag);
    const obs = new MutationObserver(() => { ensureSheetClose(); $$('.detail-modal, .sheet-modal').forEach(wireSheetDrag); });
    $$('.detail-modal, .sheet-modal').forEach(m => obs.observe(m, { attributes: true, attributeFilter: ['hidden'], childList: false }));
  }

  document.addEventListener('DOMContentLoaded', () => {
    try { paintPreviewBar(); } catch (e) {}
    const ok = document.getElementById('admSheetOk');
    const cancel = document.getElementById('admSheetCancel');
    const inp = document.getElementById('admSheetIn');
    if (ok) ok.addEventListener('click', () => submitAdminCode(inp && inp.value));
    if (cancel) cancel.addEventListener('click', closeAdminCodeSheet);
    if (inp) inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitAdminCode(inp.value); } });
    const cOk = document.getElementById('codeSheetOk');
    const cCancel = document.getElementById('codeSheetCancel');
    const cIn = document.getElementById('codeSheetIn');
    if (cOk) cOk.addEventListener('click', () => submitTeamCode(cIn && cIn.value));
    if (cCancel) cCancel.addEventListener('click', closeCodeSheet);
    if (cIn) cIn.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submitTeamCode(cIn.value); } });
  });

  document.addEventListener('DOMContentLoaded', () => setTimeout(ensureSheetCloseHook, 500));
  /* v10.267: شيبس الحقول تنقل التركيز للخانة حتى لو الحاوية اتعملت من جديد (تفويض على مستوى الصفحة) */
  document.addEventListener('click', (e) => {
    try {
      const b = e.target && e.target.closest ? e.target.closest('[data-goto]') : null;
      if (!b) return;
      const k = b.dataset.goto;
      const target = k === 'storage' ? document.getElementById('srField') : (FIELD_IDS[k] ? (document.querySelector(FIELD_IDS[k]) || {}).closest && document.querySelector(FIELD_IDS[k]).closest('.field') : null);
      if (!target) return;
      try { target.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (err) {}
      const inp = target.querySelector('input');
      if (inp) setTimeout(() => { try { inp.focus({ preventScroll: true }); } catch (err) {} }, 200);
      target.classList.add('rvfocus');
      setTimeout(() => target.classList.remove('rvfocus'), 1400);
    } catch (err) {}
  }, true);
  /* v10.272: أول ما نسخة جديدة تاخد التحكم، الصفحة تتحدث لوحدها — مفيش مستخدم عالق على نسخة قديمة */
  try {
    if ('serviceWorker' in navigator) {
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (reloaded) return;
        reloaded = true;
        try { location.reload(); } catch (e) {}
      });
    }
  } catch (e) {}
  document.addEventListener('DOMContentLoaded', boot);
  window.__live = { grabGray, detectLabel, cropVideo, liveFrameCanvas, liveVisible, liveHint };
  try { devApply(); } catch (e) {}
  window.addEventListener('resize', () => { try { devApply(); } catch (e) {} try { layoutCamSquare(); } catch (e) {} });
  /* ---------------- v10.229: شاشة إرشاد التثبيت ----------------
     بتظهر لما التثبيت يتوقف بسبب حماية الجهاز، ومحتواها مختلف لكل ماركة.
     الشاشة كلها في الأصول، فأي تعديل للنصوص أو الرسم بيتنشر من غير APK. */
  const GI_BRANDS = {
    samsung: { name: 'سامسونج', why: 'حماية سامسونج «Auto Blocker» بتمنع تثبيت التطبيق.', note: 'الحماية دي بترجع لوحدها بعد نص ساعة تقريبًا على سامسونج — إحنا مش بنقفلها نهائي.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «الأمان والخصوصية».', art: { mode: 'list', label: 'الأمان والخصوصية' } },
      { t: 'ادخل على «الحماية التلقائية» (Auto Blocker).', art: { mode: 'list', label: 'الحماية التلقائية' } },
      { t: 'اقفل المفتاح. لو ظهرت رسالة تأكيد اضغط «إيقاف».', art: { mode: 'toggle', label: 'الحماية التلقائية' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] },
    xiaomi: { name: 'شاومي', why: 'شاومي بتمنع التثبيت من برّه المتجر لحد ما تسمح بيه.', note: 'الحماية هتفضل مقفولة لحد ما ترجّعها بنفسك.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «الخصوصية».', art: { mode: 'list', label: 'الخصوصية' } },
      { t: 'ادخل على «التثبيت عبر USB» وفعّل «السماح».', art: { mode: 'toggle', label: 'التثبيت عبر USB' } },
      { t: 'ارجع للإعدادات وافتح «فحص تطبيقات MIUI» واقفله.', art: { mode: 'toggle', label: 'فحص تطبيقات MIUI' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] },
    oppo: { name: 'أوبو / ريلمي', why: 'فحص التثبيت بيمنع التطبيقات اللي مش من المتجر.', note: 'الحماية هتفضل مقفولة لحد ما ترجّعها بنفسك.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «الأمان».', art: { mode: 'list', label: 'الأمان' } },
      { t: 'ادخل على «فحص التثبيت» واقفله.', art: { mode: 'toggle', label: 'فحص التثبيت' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] },
    vivo: { name: 'فيفو', why: 'فيفو بتسأل إذن لكل مصدر تثبيت.', note: 'الحماية هتفضل مقفولة لحد ما ترجّعها بنفسك.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «الأمان».', art: { mode: 'list', label: 'الأمان' } },
      { t: 'ادخل على «تثبيت التطبيقات» واختار المتصفح أو «الملفات» واسمح.', art: { mode: 'allow', label: 'السماح' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] },
    huawei: { name: 'هواوي', why: '«الوضع النقي» بيمنع تثبيت أي تطبيق مش من متجر هواوي.', note: 'الحماية هتفضل مقفولة لحد ما ترجّعها بنفسك.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «الأمان».', art: { mode: 'list', label: 'الأمان' } },
      { t: 'ادخل على «الوضع النقي» واقفله.', art: { mode: 'toggle', label: 'الوضع النقي' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] },
    stock: { name: 'أندرويد', why: 'التطبيق محتاج إذن «تثبيت تطبيقات غير معروفة».', note: 'الحماية هتفضل مقفولة لحد ما ترجّعها بنفسك.', steps: [
      { t: 'افتح «الإعدادات»، وبعدها «التطبيقات».', art: { mode: 'list', label: 'التطبيقات' } },
      { t: 'ادخل على «الوصول الخاص» ثم «تثبيت تطبيقات غير معروفة».', art: { mode: 'list', label: 'تثبيت تطبيقات غير معروفة' } },
      { t: 'اختار المتصفح أو «الملفات» وفعّل «السماح من هذا المصدر».', art: { mode: 'toggle', label: 'السماح من هذا المصدر' } },
      { t: 'ارجع للتطبيق وجرّب التثبيت تاني.', art: { mode: 'done' } }
    ] }
  };
  const GI_EN = {
    samsung: ['Samsung', 'Samsung Auto Blocker is blocking the install.', 'This protection comes back on its own after about 30 minutes on Samsung - we are not turning it off for good.', [
      'Open Settings, then Security and privacy.',
      'Open Auto Blocker.',
      'Turn the switch off. If a confirmation appears, tap Turn off.',
      'Go back to the app and try installing again.'
    ]],
    xiaomi: ['Xiaomi', 'Xiaomi blocks installs from outside the store until you allow it.', 'The protection stays off until you turn it back on yourself.', [
      'Open Settings, then Privacy.',
      'Open Install via USB and allow it.',
      'Go back to Settings, open MIUI app scanner and turn it off.',
      'Go back to the app and try installing again.'
    ]],
    oppo: ['Oppo / Realme', 'Install verification blocks apps that do not come from the store.', 'The protection stays off until you turn it back on yourself.', [
      'Open Settings, then Security.',
      'Open Install verification and turn it off.',
      'Go back to the app and try installing again.'
    ]],
    vivo: ['Vivo', 'Vivo asks for permission per install source.', 'The protection stays off until you turn it back on yourself.', [
      'Open Settings, then Security.',
      'Open App install, pick the browser or Files and allow it.',
      'Go back to the app and try installing again.'
    ]],
    huawei: ['Huawei', 'Pure Mode blocks any app that is not from Huawei AppGallery.', 'The protection stays off until you turn it back on yourself.', [
      'Open Settings, then Security.',
      'Open Pure Mode and turn it off.',
      'Go back to the app and try installing again.'
    ]],
    stock: ['Android', 'The app needs the "install unknown apps" permission.', 'The protection stays off until you turn it back on yourself.', [
      'Open Settings, then Apps.',
      'Open Special access, then Install unknown apps.',
      'Pick the browser or Files and allow from this source.',
      'Go back to the app and try installing again.'
    ]]
  };
  const GI_LABEL_EN = {
    'الأمان والخصوصية': 'Security and privacy', 'الحماية التلقائية': 'Auto Blocker', 'الخصوصية': 'Privacy',
    'التثبيت عبر USB': 'Install via USB', 'فحص تطبيقات MIUI': 'MIUI app scanner', 'الأمان': 'Security',
    'فحص التثبيت': 'Install verification', 'السماح': 'Allow', 'الوضع النقي': 'Pure Mode',
    'التطبيقات': 'Apps', 'تثبيت تطبيقات غير معروفة': 'Install unknown apps', 'السماح من هذا المصدر': 'Allow from this source'
  };
  function giText(key, g) {
    if (!(I18N && I18N.lang === 'en')) return g;
    const e = GI_EN[key] || GI_EN.stock;
    return {
      name: e[0], why: e[1], note: e[2],
      steps: g.steps.map((st, i) => ({
        t: (e[3] && e[3][i]) || st.t,
        art: Object.assign({}, st.art, { label: GI_LABEL_EN[st.art && st.art.label] || (st.art && st.art.label) || '' })
      }))
    };
  }
  function giBrand(b) {
    const s = String(b || '').toLowerCase();
    if (/samsung|sm-/.test(s)) return 'samsung';
    if (/xiaomi|redmi|poco|mi\b/.test(s)) return 'xiaomi';
    if (/oppo|realme|oneplus/.test(s)) return 'oppo';
    if (/vivo|iqoo/.test(s)) return 'vivo';
    if (/huawei|honor/.test(s)) return 'huawei';
    return 'stock';
  }
  /* رسم توضيحي بسيط: شاشة إعدادات مع صف مضوّي وسهم عليه، والتسمية تحت الإطار */
  function giArt(a) {
    const W = 300, H = 156;
    const label = String((a && a.label) || '');
    const rowLabel = label.length > 26 ? label.slice(0, 25) + '…' : label;
    const mode = String((a && a.mode) || 'list');
    const top = 8, bot = H - 34;
    const rows = [22, 46, 70, 94];
    const hit = 1;
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="auto" role="img" aria-label="' + label + '">' +
      '<rect x="0" y="0" width="' + W + '" height="' + H + '" fill="#0B1116"/>' +
      '<rect x="26" y="' + top + '" width="' + (W - 52) + '" height="' + (bot - top) + '" rx="14" fill="#111A21" stroke="#22303B"/>';
    if (mode !== 'done') rows.forEach((y, i) => {
      const on = i === hit;
      s += '<rect x="38" y="' + y + '" width="' + (W - 76) + '" height="20" rx="7" fill="' + (on ? 'rgba(61,200,100,.16)' : '#182430') + '"' + (on ? ' stroke="#3DC864"' : '') + '/>';
      if (on && rowLabel) {
        const lw = Math.min(150, Math.max(40, rowLabel.length * 4.9));
        s += '<text x="' + (W - 46) + '" y="' + (y + 13.5) + '" text-anchor="start" font-size="8.8" fill="#E9F5EE" direction="rtl" textLength="' + lw.toFixed(1) + '" lengthAdjust="spacingAndGlyphs">' + rowLabel + '</text>';
      } else {
        s += '<rect x="46" y="' + (y + 8) + '" width="' + (on ? 104 : 66) + '" height="4" rx="2" fill="' + (on ? '#3DC864' : '#3C4E5C') + '"/>';
      }
      if (on && mode === 'toggle') {
        const off = !!(a && a.off);
        s += '<rect x="' + (W - 92) + '" y="' + (y + 4) + '" width="30" height="12" rx="6" fill="' + (off ? '#3C4E5C' : '#3DC864') + '"/>' +
             '<circle cx="' + (W - 92 + (off ? 6 : 24)) + '" cy="' + (y + 10) + '" r="4.5" fill="#0B1116"/>';
      }
    });
    if (mode === 'allow') {
      s += '<rect x="' + (W - 104) + '" y="' + (rows[hit] - 3) + '" width="46" height="18" rx="9" fill="rgba(61,200,100,.25)" stroke="#3DC864"/>';
    }
    /* سهم بسيط فوق الصف المضوّي */
    if (mode !== 'done') s += '<path d="M' + (W - 68) + ' ' + (rows[hit] - 20) + ' L' + (W - 68) + ' ' + (rows[hit] - 6) + '" stroke="#3DC864" stroke-width="2.6" stroke-linecap="round"/>' +
         '<path d="M' + (W - 74) + ' ' + (rows[hit] - 12) + ' L' + (W - 68) + ' ' + (rows[hit] - 5) + ' L' + (W - 62) + ' ' + (rows[hit] - 12) + '" stroke="#3DC864" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    if (mode === 'done') {
      s += '<circle cx="' + (W / 2) + '" cy="' + ((top + bot) / 2) + '" r="26" fill="rgba(61,200,100,.16)" stroke="#3DC864"/>' +
           '<path d="M' + (W / 2 - 11) + ' ' + ((top + bot) / 2) + ' l8 8 l15 -16" stroke="#3DC864" stroke-width="3.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
    }
    return s + '</svg>';
  }
  function giClose() {
    const el = document.getElementById('giModal');
    if (el) el.remove();
    lockBody(false);
  }
  function giOpenSettings(key) {
    const tries = [window.DeviceLogShell, window.DeviceLogNative];
    for (let i = 0; i < tries.length; i++) {
      const b = tries[i];
      if (b && typeof b.openInstallSettings === 'function') {
        try { b.openInstallSettings(key); return true; } catch (e) {}
      }
    }
    try { toast(T('giManual')); } catch (e) {}
    return false;
  }
  function giDoneCard() {
    const box = document.getElementById('giDone');
    if (!box) return;
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest' });
  }
  function openInstallGuide(brand, reason) {
    giClose();
    const key = giBrand(brand);
    const g = giText(key, GI_BRANDS[key] || GI_BRANDS.stock);
    const wrap = document.createElement('div');
    wrap.id = 'giModal';
    wrap.className = 'gi-modal';
    wrap.innerHTML = '<div class="gi-card" role="dialog" aria-modal="true">' +
      '<div class="gi-head"><div class="gi-headt"><div class="gi-brand"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="7" y="2.5" width="10" height="19" rx="2.5"/><path d="M11 19.5h2"/></svg><span>' + esc(g.name) + '</span></div>' +
      '<b>' + esc(T('giTitle')) + '</b></div>' +
      '<button type="button" class="gi-x" id="giX" aria-label="' + esc(T('close')) + '">\u00d7</button></div>' +
      '<div class="gi-body">' +
      '<div class="gi-why">' + esc(reason || g.why) + '</div>' +
      '<div class="gi-note">' + esc(g.note || '') + '</div>' +
      g.steps.map((st, i) => '<div class="gi-step"><div class="gi-num">' + num(i + 1) + '</div>' +
        '<div class="gi-step-main"><div class="gi-step-t">' + esc(st.t) + '</div>' +
        '<div class="gi-artwrap"><div class="gi-art">' + giArt(st.art) + '</div></div></div></div>').join('') +
      '<div class="gi-done" id="giDone" hidden>' + esc(T('giRemind')) +
      '<button class="btn ghost" type="button" id="giRemindBtn"><span>' + esc(T('giRemindBtn')) + '</span></button></div>' +
      '</div>' +
      '<div class="gi-foot">' +
      '<button class="btn primary" type="button" id="giOpen"><span>' + esc(T('giOpen')) + '</span></button>' +
      '<button class="btn ghost" type="button" id="giBack"><span>' + esc(T('giBack')) + '</span></button>' +
      '</div></div>';
    document.body.appendChild(wrap);
    lockBody(true);
    const x = document.getElementById('giX');
    if (x) x.addEventListener('click', giClose);
    const op = document.getElementById('giOpen');
    if (op) op.addEventListener('click', () => { giOpenSettings(key); });
    const bk = document.getElementById('giBack');
    if (bk) bk.addEventListener('click', giDoneCard);
    const rb = document.getElementById('giRemindBtn');
    if (rb) rb.addEventListener('click', giClose);
    wrap.addEventListener('click', (ev) => { if (ev.target === wrap) giClose(); });
    dlog('install_guide', { brand: key });
    return wrap;
  }
  try {
    window.__dlInstallBlocked = function (payload) {
      const p = payload || {};
      try { dlog('install_blocked', { brand: String(p.brand || '').slice(0, 20), reason: String(p.reason || '').slice(0, 40) }); } catch (e) {}
      return !!openInstallGuide(p.brand, p.reason);
    };
  } catch (e) {}

  /* v10.232: ملخص اليوم للغلاف — الغلاف هو اللي بيبعته، إحنا بس بنجهّزه */
  try {
    window.__dlDailyReport = function () {
      try {
        const o = logRead();
        const d = (dlogBuf || []);
        const cnt = (ev) => d.filter((x) => x && x.ev === ev).length;
        return {
          kind: 'daily_report',
          day: o.day,
          ver: APP_VERSION,
          appVersion: APP_VERSION,
          assetsVersion: (function () { try { return String(window.__assetsVersion || localStorage.getItem('dl.assets') || ''); } catch (e) { return ''; } })(),
          deviceId: (function () { try { return deviceId(); } catch (e) { return ''; } })(),
          platform: platName(),
          shots: o.shots || 0,
          readOk: o.readOk || 0,
          readPartial: o.readPartial || 0,
          readFail: o.readFail || 0,
          saves: o.saves || 0,
          avgMs: o.msN ? Math.round(o.msSum / o.msN) : 0,
          errors: logTop(o.errors),
          device: (function () { try { return myDevName(); } catch (e) { return ''; } })(),
          reasons: logTop(o.reasons),
          reads: d.filter((x) => x && (x.ev === 'read_fail' || x.ev === 'read_ok')).slice(-20).map((x) => {
            const q = x.d || {};
            return { ev: x.ev, reason: q.reason || '', stage: q.stage || '', ms: Number(q.ms) || 0, model: q.model || '', ver: q.ver || '', plat: q.plat || '' };
          }),
          slow: cnt('slow'),
          stall: cnt('stall'),
          netFail: cnt('net_fail'),
          mlSent: cnt('ml_sent'),
          log: d.slice(-500)
        };
      } catch (e) { return null; }
    };
  } catch (e) {}

  /* ---------------- v10.237: شرح كل أوبشن ----------------
     سطر رمادي صغير تحت كل أوبشن + «؟» تفتح شرح من سطرين في شيت صغير. */
  const HELP = {
    version: { t: 'نسخة التطبيق', b: 'رقم النسخة اللي شغالة عندك دلوقتي. لو فيه تحديث، التطبيق بيقولك لوحده.' },
    devices: { t: 'الأجهزة المحفوظة', b: 'عدد الأجهزة اللي اتسجلت على الموبايل ده. بتتزامن مع الفريق لما النت يكون موجود.' },
    learned: { t: 'اللي اتعلّم', b: 'أسماء وموديلات التطبيق اتعلمها من تصحيحاتك، فبيقراها أسرع بعد كده.' },
    pin: { t: 'الرقم السري', b: 'رقم من ٤ لـ٦ أرقام بيقفل حسابك لو حد فتح الموبايل. بيتحفظ عند السيرفر.' },
    backup: { t: 'نسخة احتياطية', b: 'بينزّل ملف فيه كل أجهزتك. احتفظ بيه لو غيّرت الموبايل.' },
    restore: { t: 'استرجاع', b: 'بيرجّع الأجهزة من ملف النسخة الاحتياطية. بيضيف اللي مش موجود ومش بيمسح حاجة.' },
    learnMode: { t: 'وضع التعلّم', b: 'لما تشغّله، التطبيق يسألك تأكيد الأرقام اللي مش متأكد منها ويتعلم من إجابتك.' },
    samples: { t: 'رفع العينات', b: 'بيبعت صورة وصغيرة مع القراءة والتصحيح عشان القراءة تتحسن. بيشتغل على أي شبكة بسقف شهري، والواي فاي أولوية.' },
    diag: { t: 'التشخيص', b: 'بيانات تقنية عن الموبايل والنسخة، وبتتبعت للسيرفر لما تحصل مشكلة عشان نتتبعها.' },
    update: { t: 'تحديث التطبيق', b: 'بيدور على نسخة جديدة. لو لقى، بيوريك تنزّلها.' },
    reread: { t: 'إعادة القراءة', b: 'يرجعك للكاميرا تصوّر التيكيت تاني. الأرقام اللي عدّلتها بإيدك بتفضل زي ما هي.' },
    requests: { t: 'طلباتي', b: 'ابعت طلب أو شكوى أو استفسار، والرد بيوصلك هنا.' },
    activity: { t: 'سجل النشاط', b: 'كل فعل في الفريق ومين عمله وإمتى. «نشاطي» لصاحب الحساب بس، و«نشاط الفريق» لكل الأعضاء.' },
    invite: { t: 'لينك دعوة الفرع', b: 'اللينك ده بيدخل الأعضاء الجدد على فرعك. لو جدّدته، القديم بيقف.' },
    team: { t: 'الفريق', b: 'الأعضاء والأجهزة اللي اتسجلت في الفرع، والطلبات اللي محتاجة موافقة.' }
  };
  const HELP_EN = {
    version: ['App version', 'The version running on your phone right now. The app tells you when an update is out.'],
    devices: ['Saved devices', 'Devices saved on this phone. They sync with the team when there is a network.'],
    learned: ['What the app learned', 'Names and models it learned from your corrections, so it reads faster next time.'],
    pin: ['PIN', 'A 4 to 6 digit PIN that locks your account if someone opens the phone. It is stored on the server.'],
    backup: ['Backup', 'Downloads a file with all your devices. Keep it if you change phones.'],
    restore: ['Restore', 'Brings devices back from a backup file. It adds what is missing and never deletes anything.'],
    learnMode: ['Learning mode', 'When on, the app asks you to confirm numbers it is unsure about and learns from your answer.'],
    samples: ['Sample upload', 'Sends a small photo with the reading and the correction so reading improves. Works on any network with a monthly cap, Wi-Fi first.'],
    diag: ['Diagnostics', 'Technical details about the phone and version, sent to the server when something goes wrong.'],
    update: ['App update', 'Checks for a new version and offers it when found.'],
    reread: ['Read again', 'Takes you back to the camera to shoot the label again. Numbers you edited by hand stay as they are.'],
    requests: ['My requests', 'Send a request, complaint or question, and the reply arrives here.'],
    activity: ['Activity log', 'Every action in the team, who did it and when. My activity is for the account owner only; team activity is for everyone.'],
    invite: ['Branch invite link', 'This link lets new members join your branch. If you renew it, the old one stops working.'],
    team: ['Team', 'Members and devices registered in the branch, and requests waiting for approval.']
  };
  function helpText(k) {
    const h = HELP[k];
    if (!h) return null;
    const en = I18N && I18N.lang === 'en';
    if (en && HELP_EN[k]) return { t: HELP_EN[k][0], b: HELP_EN[k][1] };
    return { t: h.t, b: h.b };
  }
  function helpIcon(k) {
    return '<button class="hlp" type="button" data-help="' + esc(k) + '" aria-label="' + esc(T('help')) + '">' + ((I18N && I18N.lang === 'en') ? '?' : '؟') + '</button>';
  }
  function openHelp(k) {
    const h = helpText(k);
    if (!h) return;
    const old = document.getElementById('hlpModal');
    if (old) old.remove();
    const wrap = document.createElement('div');
    wrap.id = 'hlpModal'; wrap.className = 'hlp-modal';
    wrap.innerHTML = '<div class="hlp-card" role="dialog" aria-modal="true"><div class="hlp-t">' + esc(h.t) + '</div>' +
      '<div class="hlp-b">' + esc(h.b) + '</div>' +
      '<button class="btn primary" type="button" id="hlpOk"><span>' + esc(T('helpOk')) + '</span></button></div>';
    document.body.appendChild(wrap);
    const close = () => wrap.remove();
    /* v10.523: «فهمت» كان مش بيقفل — الضغطة على النص جوه الزرار مش على الزرار نفسه */
    wrap.addEventListener('click', (ev) => { const t = ev.target; if (t === wrap || (t && t.closest && t.closest('#hlpOk'))) close(); });
    dlog('help_open', { k: k });
  }
  try {
    document.addEventListener('click', (ev) => {
      const b = ev.target && ev.target.closest ? ev.target.closest('[data-help]') : null;
      if (!b) return;
      ev.preventDefault(); ev.stopPropagation();
      openHelp(b.dataset.help);
    }, true);
  } catch (e) {}

  /* v10.255: ترجمة النصوص الثابتة في index.html حسب اللغة (كانت عربي بس) */
  const STATIC_I18N = {"learnPillTxt": "learnOn", "updateNow": "updateNow", "learnStampTxt": "learnStampTxt", "editBarTxt": "editBanner", "fieldsCardT": "cardFields", "lName": "lName", "suggestUse": "suggestUse", "lSerial": "lSerial", "lSR": "lSR", "lColour": "lColour", "lCode": "lCode", "lBarcode": "lBarcode", "dupOpen": "dupOpen", "dupSave": "dupSave", "learnSumInlineT": "learnSumT", "learnSumSub": "learnSumSub", "learnLogInlineT": "learnLogT", "learnLogSub": "learnLogSub", "learnSetT": "learnSetT", "learnSetSub": "learnSetSub", "learnDevMineT": "learnDevMine", "learnDevAllT": "learnDevAll", "stTodayL": "repThDay", "stYestL": "stYest", "stMonthL": "stMonth", "groupLbl": "groupDay", "lPeriod": "lPeriod", "lFrom": "lFrom", "lTo": "lTo", "qToday": "repThDay", "q7": "q7", "qMonth": "stMonth", "qAll": "admActAll", "sumLabel": "sumLabel", "lCols": "lCols", "learnBack": "rvBack", "learnTitle": "setGroupLearn", "learnCamLbl": "learnCam", "learnPickLbl": "camPick", "learnConfirmT": "learnSave", "lcOkLbl": "learnOk", "lcBackLbl": "learnBackEdit", "tabScan": "tabScan", "tabList": "tabList", "tabTeam": "tabTeam", "tabSend": "tabSend", "sheetTitle": "btnPreview", "scrollHint": "scrollHint", "updNoticeT": "updComing", "forceUpdT": "forceUpdTitle", "cropCancel": "actCancel", "cropBatchStop": "brDisable", "cropAuto": "tkAuto", "cropScan": "cropScan", "cropWhole": "cropWhole", "cropFailT": "cropFailTitle", "cropFailB": "cropFailBody", "cropFailWhole": "cropFailWhole", "nsBrandLabel": "nsBrand", "nsBrandTxt": "nsAllBrands", "joinTitle": "joinTitle", "notifTitle": "admNotifs", "brEnterTitle": "brEnterTitle", "brEnterNote": "brEnterNote", "brEnterLbl": "phEmpCode", "brJoinTitle": "brJoinTitle", "brJoinNameLbl": "admName", "brJoinCodeLbl": "phEmpCode", "brRenameTitle": "brRenameTitle", "brRenameLbl": "brOwnerNewPh", "admSheetTitle": "admRelogin", "camBackLbl": "rvBack", "camHeadTxt": "camHead", "btnAutoLbl": "tkAuto", "shotProgL": "stepCapture", "camIdleTxt": "camIdle", "camStable": "stableOk", "btnLiveReadLbl": "liveRead", "jobTxt": "jobRunning", "jobBtn": "jobOpen", "shotLbl": "shotLbl", "rvTitle": "rvTitle", "updateTxt": "updReady", "learnHintTxt": "learnHintOn", "btnCancelEdit": "actCancelEdit", "learnSumT": "learnSumTitle", "learnLogT": "learnLogTitle", "qLast5": "qLast5", "updNoticeGo": "updDownload", "forceUpdB": "forceUpdBtn", "mmTitle": "memberWord", "nsTitle": "nsTitleWord", "cropFailManual": "cropFailManual", "cropFailPick": "cropFailPick", "nsOwnLbl": "nsOwn", "joinRefreshLbl": "joinRefresh", "invTitle": "invTitle", "invEmpLbl": "phEmpCode", "invGoLbl": "invGo", "btnPushOnLbl": "pushOn", "btnNotifAllLbl": "notifAll", "brJoinGoLbl": "brJoinSend", "codeSheetTitle": "codeSheetTitle", "codeSheetOkLbl": "codeSave", "btnRetakeLbl": "retake", "rvRereadLbl": "rereadBtn", "cropHint": "cropHint", "cropRot": "cropRot", "btnSaveLbl": "btnSave", "brEnterGoLbl": "brEnter", "brRenameOkLbl": "btnSave", "admSheetOkLbl": "admOk"};
  function localizeStatic() {
    try {
      Object.keys(STATIC_I18N).forEach((id) => {
        const el = document.getElementById(id);
        if (!el) return;
        const v = T(STATIC_I18N[id]);
        if (v && v !== STATIC_I18N[id]) el.textContent = v;
      });
      /* v10.257: زرار التقريب وحروف علامة الاستفهام حسب اللغة */
      const en = (I18N && I18N.lang) === 'en';
      try { document.querySelectorAll('#cropZoom button').forEach((b, i) => { b.textContent = T('zoomN', { n: en ? String(i + 1) : num(i + 1) }); }); } catch (e) {}
      try { document.querySelectorAll('.hlp').forEach((b) => { b.textContent = en ? '?' : '؟'; }); } catch (e) {}
      try { const dl = document.getElementById('camDevLbl'); if (dl) dl.textContent = devLabel(); } catch (e) {}
      try { const bl = document.getElementById('btnLang'); if (bl) bl.textContent = en ? 'EN' : 'ع'; } catch (e) {}
      document.documentElement.setAttribute('lang', (I18N && I18N.lang) === 'en' ? 'en' : 'ar');
      document.documentElement.setAttribute('dir', (I18N && I18N.lang) === 'en' ? 'ltr' : 'rtl');
    } catch (e) {}
  }

  window.__app = { ago, fmtDatesInText, readFailLog, ocrReady, textBandBox, boostContrast, inkScore, devDetect, devApply, devLabel, liveReadPass, renderColourChips, colourSuggest, detectSticker, getLive: () => ({ pv: livePreview, passes: livePasses, unsafe: liveUnsafe }), state, luhn, bcFill, bcMap, syncPickOnly, catalogFind, postReview, openReviewSheet, closeReviewSheet, updateCounts, openDetail, startEdit, fullResync, syncNow, analyzeStill, labelBoxStill, detectLabelQuad, reReadStill, reReadReset, mergePasses, stillVariant, setLastStill: (x) => { lastStill = x; readPasses = []; }, getPasses: () => readPasses, toast, learnUploadBatch, learnFlush, learnQueueAdd, learnPull, batchStart, batchNext, refreshFields, toArabicDigits, toLatinDigits, readImei2Targeted, repairCode, modelFromCode, baseModelCode, samsungSplit, colourFromCode, normSerial, serialFromCodes, grayRows, labelGlare, grabGray, detectLabel, liveVisible, renderFieldChips, nameConfidence, nameSignals, renderNameSheet, openNameSheet, ALL_NAMES, brandOfName, specFor, fmtDMY, handleCode, handleCodes, classify, saveDevice, rangeRows, buildBlob, renderSend, applyOcrFields, cropCanvas, checkForUpdate, version: APP_VERSION, hasUnsaved, installGuide: openInstallGuide, localizeStatic, help: openHelp, inviteLink: inviteLinkFrom, pinForm: openPinForm, reqFormHtml, reqSend: sendReq, reqMine: loadMyReqs, reqAdminList: renderAdminReqs, actLoad: loadActivity, actHtml: activityHtml, actScope: () => actScope, adminView: (v) => { state.admin.view = v; renderAdmin(); }, mlFlush: () => mlFlush(), mlQueue: () => mlQueue(), fbReport: reportFallback, reqTypes: () => REQ_TYPES };
})();
