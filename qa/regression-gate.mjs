/* qa/regression-gate.mjs — بوابة الانحدار (طلب مجدي ٢ يناير ٣:٠٧)
   القاعدة: أي تغيير جديد ممنوع ينزل تحت الحالة الحالية، وممنوع يكسر حاجة اتصلحت.
   البوابة بتشتغل قبل كل نشر. أي فحص فاشل = مفيش نشر.

   الاستخدام: node qa/regression-gate.mjs .   (ترجع exit 1 لو فيه فشل)

   كل بند في «المجموعة المصلوحة» بيتحوّل لفحص ثابت على الملفات اللي بتتنشر.
   البنود بتتضاف هنا كل ما بند يتصلح — البوابة بتكبر مع التطبيق. */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

const root = process.argv[2] || '.';
const read = (p) => { try { return fs.readFileSync(path.join(root, p), 'utf8'); } catch (e) { return ''; } };
const html = read('index.html');
const css = read('css/app.css');
const app = read('js/app.source.js');
const sw = read('sw.js');
const photos = read('js/photos.js');

const checks = [];
const check = (name, fn) => { try { const r = fn(); checks.push({ name, ok: !!r.ok, why: r.why || '' }); } catch (e) { checks.push({ name, ok: false, why: String(e.message || e).slice(0, 80) }); } };
const has = (hay, needle, why) => ({ ok: hay.indexOf(needle) >= 0, why: why || ('missing: ' + needle.slice(0, 40)) });

/* ١) شريط التنقل السفلي */
check('R1-TABBAR', () => ({
  ok: /\.tabbar\{/.test(css) && /--tabH:\s*62px/.test(css),
  why: 'tabbar rule or --tabH:62px missing'
}));

/* ٢) القايمة بتنتهي عند الشريط — مفيش حزام فاضي تحت آخر صف */
check('R2-LIST-ENDS-AT-BAR', () => ({
  ok: /#screen-list\{padding-bottom:0 !important\}/.test(css) && /#listBody\{padding-bottom:10px !important\}/.test(css),
  why: 'list bottom padding rule missing or changed'
}));

/* ٣) السجل المرفوض مش بيتعرض */
check('R3-NO-PHANTOM-ROW', () => ({
  ok: app.indexOf('list_hidden_rejected') >= 0 && /d\.notWritten/.test(app) && /pushError/.test(app),
  why: 'refused-record filter missing from liveDevices'
}));

/* ٤) السيريال والـIMEI كاملين — الشرائح بتلف مش بتتقص */
check('R4-NO-CLIP', () => ({
  ok: /#listBody \.dev \.dev-pills\{overflow-x:visible !important/.test(css) &&
      /\.dev-pills \.pill\{flex:0 0 auto\}/.test(css) &&
      /#listBody \.dev \.dev-imeis\{display:flex !important\}/.test(css),
  why: 'chip wrap / no-shrink / imei boxes rule missing'
}));

/* ٥) الكارت هو الأرضية: خانتا IMEI موجودين في الصف */
check('R5-CARD-HAS-IMEI-BOXES', () => ({
  ok: /class="dev-imeis"/.test(app) && /IMEI 1/.test(app) && /IMEI 2/.test(app),
  why: 'IMEI boxes missing from the row renderer'
}));

/* ٦) بلوك الهيدر: بيتقاس على محتواه وسطر أمس/الشهر جواه */
check('R6-HEADER-BLOCK', () => ({
  ok: /id="statsBar"/.test(html) && /class="headblock"/.test(html) && /hb-sub/.test(html) &&
      /#statsBar\.headblock\{height:auto !important/.test(css),
  why: 'header block markup or auto-height rule missing'
}));

/* ٧) وضع التعلّم: الشرح ظاهر في شاشته، ومفيش أثر بره الإعدادات */
check('R7-LEARN-ONLY-IN-SETTINGS', () => ({
  ok: /#screen-learn #learnNote\{display:block !important\}/.test(css) &&
      /#learnPill,#learnNoteTop,#learnInline\{display:none !important\}/.test(css),
  why: 'learn note visibility or outside-settings hiding missing'
}));

/* ٨) الإشعارات: الضغط بيفتح السجل، الاشتراك بيتجدد، العداد واحد، الوسم فريد */
check('R8-NOTIFICATIONS', () => ({
  ok: sw.indexOf('pushsubscriptionchange') >= 0 && sw.indexOf('renotify') >= 0 &&
      sw.indexOf('recordId') >= 0 && app.indexOf('openRecordFromNotification') >= 0 &&
      app.indexOf('checkPushSubscription') >= 0 && /setAppBadge/.test(app),
  why: 'a notification handler or the record-id path is missing'
}));

/* ٩) طلب إذن الإشعارات ممنوع من غير لمسة */
check('R9-PERMISSION-NEEDS-TAP', () => ({
  ok: !/loadRequests\(\); askNotifPerm\(\);/.test(app),
  why: 'askNotifPerm still called on load'
}));

/* ١٠) شيب اللون بيلبس لونه — مش رمادي محايد، والنص بيتقلب حسب سطوع اللون */
check('R10-CHIPS-COLOURED', () => ({
  ok: /function colourPill\(name, label\) \{[\s\S]{0,600}?colourChipStyle\(hex\)/.test(app) &&
      /function colourChipStyle\(hex\) \{[\s\S]{0,900}?L > 0\.5 \? '#0B1116' : '#FFFFFF'/.test(app),
  why: 'colour chips are neutral again, or the text is not chosen by contrast'
}));

/* ١١) الدخول برقم سري: الشيت بيسأل عن الرقم، وممنوع يفتح «تغيير الرقم السري» */
check('R11-PIN-SIGNIN-ASKS', () => ({
  ok: /id="brEnterPin"/.test(html) && /enter_pin_asked/.test(app) &&
      !/brClose\('#branchEnter'\);\s*\n\s*openSettings\(\);/.test(app),
  why: 'the sign-in flow opens the change-PIN form instead of asking for the PIN'
}));

/* ١٢) طلب الانضمام بيقرا الرد: 409 already_claimed بيتقال صريح */
check('R12-JOIN-READS-RESPONSE', () => ({
  ok: (app.match(/join_already_claimed/g) || []).length >= 2 &&
      /res\.status === 409 && d && d\.error === 'already_claimed'/.test(app),
  why: 'a join form still treats a 409 as success or as a generic error'
}));

/* ١٣) «سجلاتي» بالهوية مش بالاسم */
check('R13-MINE-BY-ID', () => ({
  ok: /savedByMemberId/.test(app) && /mine_pred/.test(app) && /mine_scope/.test(app),
  why: 'identity from savedByMemberId or the mine_pred diagnostic missing'
}));

/* ١٤) الإشعارات: عضو اختبار ممنوع يبان، والتكرار بنفس الجهاز والنوع بيتلم
   الفحص بيشغّل الدالة نفسها اللي في الكود على صفوف تجريبية — مش بس وجود نص. */
check('R14-NO-TEST-MEMBER-IN-NOTIFS', () => {
  const a = app.indexOf('const NOTIF_TEST_MARKS');
  const b = app.indexOf('function notifRowHtml(');
  if (a < 0 || b < 0 || b < a) return { ok: false, why: 'notif filter block missing from app.source.js' };
  const src = app.slice(a, b);
  const dlog = () => {};
  const fn = new Function('dlog', src + '\nreturn { notifClean: notifClean, notifIsTest: notifIsTest };')(dlog);
  const rows = [
    { id: 'a1', kind: 'device_entered', deviceId: 'dev-1', title: 'جهاز جديد دخل', memberName: 'QA Review' },
    { id: 'a2', kind: 'device_entered', deviceId: 'dev-1', title: 'جهاز جديد دخل', memberName: 'QA Review' },
    { id: 'a3', kind: 'device_entered', deviceId: 'dev-1', title: 'جهاز جديد دخل', memberName: 'QA Review' },
    { id: 'a4', kind: 'device_entered', deviceId: 'dev-1', title: 'جهاز جديد دخل', memberName: 'QA Review' },
    { id: 'b1', kind: 'device_entered', deviceId: 'dev-real-9', title: 'جهاز جديد دخل', memberName: 'Magdy' },
    { id: 'b2', kind: 'device_entered', deviceId: 'dev-real-9', title: 'جهاز جديد دخل', memberName: 'Magdy' },
    { id: 'c1', kind: 'device_entered', deviceId: 'dev-real-8', title: 'جهاز جديد دخل', memberName: 'Ahmed' }
  ];
  const out = fn.notifClean(rows);
  const ids = out.map((x) => x.id).sort().join(',');
  return {
    ok: ids === 'b1,c1' && !out.some((x) => /qa review/i.test(String(x.memberName || ''))),
    why: 'rendered notification list still shows a test member or repeats one device: got ' + ids
  };
});

/* ١٥) شكل اشتراك البوش: المتداخل بالظبط زي ما السيرفر بيقبل، والرد بيتقرا */
check('R15-PUSH-BODY-SHAPE', () => ({
  ok: (app.match(/body: JSON.stringify\(\{ subscription: __sub \}\)/g) || []).length >= 1 &&
      !/subscription: __sub, endpoint:/.test(app) &&
      !/subscription: __sub, keys:/.test(app) &&
      /expirationTime:/.test(app) &&
      /push_subscribe_answer/.test(app) &&
      /pushEnabled !== false/.test(app),
  why: 'subscribe body is not the exact nested shape, or the server answer is not read'
}));

/* ١٦) مفيش زر تحت ٤٤px في سطر البحث، وشيت الإشعارات بيوصل آخر الشاشة */
check('R16-CONTROLS-44', () => ({
  ok: !/#screen-list \.searchopen[^}]*38px/.test(css) && /#screen-list \.searchopen,#screen-list \.groupbtn\{height:44px !important;min-height:44px !important\}/.test(css),
  why: 'the search and group controls are still under 44px'
}));
check('R17-NOTIF-SHEET-BOTTOM', () => ({
  ok: /#notifSheet \.detail-card\{max-height:100dvh !important/.test(css),
  why: 'the notifications sheet still stops short of the bottom'
}));

/* ١٨) شيت الإشعارات: زرار واحد ظاهر اسمه على اللي بيعمله، مش خطر، ومفيش نسخة مخفية */
check('R18-NOTIF-MARK-ALL', () => {
  const hiddenDup = /id="btnNotifAll"[^>]*hidden/.test(html) || /id="btnNotifAll"/.test(html);
  const btn = (html.match(/<button[^>]*id="btnNotifClear"[^>]*>[\s\S]{0,120}?<\/button>/) || [''])[0];
  const label = (btn.match(/<span[^>]*>([^<]*)<\/span>/) || ['', ''])[1].trim();
  const danger = /class="[^"]*danger/.test(btn);
  const pressed = /\.notifrow:active\{/.test(css);
  const motion = /@keyframes sheetout/.test(css) && /#notifSheet\.closing \.notifcard\{animation:sheetout/.test(css);
  const scroll = /#notifSheet \.notifcard \{?\.notiflist\{[^}]*overflow-y:auto/.test(css) || /#notifSheet \.notifcard \.notiflist\{[^}]*overflow-y:auto/.test(css);
  return {
    ok: !hiddenDup && label === 'تحديد الكل كمقروء' && !danger && pressed && motion && scroll,
    why: 'hidden duplicate: ' + hiddenDup + ' · label: ' + label + ' · danger: ' + danger + ' · pressed: ' + pressed + ' · closing motion: ' + motion + ' · list scrolls: ' + scroll
  };
});

/* ١٩) سطر تشخيص العرض: بيتحسب عند كل فتح لشاشة المعلومات */
check('R19-WIDE-LINE', () => ({
  ok: /function wideLineText\(\)/.test(app) && /function paintWideLine\(\)/.test(app) &&
      /function openSettings\(\) \{\s*try \{ setTimeout\(paintWideLine, 0\);/.test(app) &&
      /مفيش عنصر بيعدّي الشاشة/.test(app),
  why: 'the wide-viewport diagnostic line is missing or is not recomputed on every settings open'
}));

/* ٢٠) سجل بسيريال ومن غير IMEI بيتحفظ وعليه علامة؛ ومن غير الاتنين مبيتحفظش.
   الفحص بيشغّل دوال الكود نفسها على سجلات، وبيقرا ترتيب الفروع في مسار الحفظ. */
check('R20-IMEI-MISSING-SAVES', () => {
  const pick = (name) => {
    const i = app.indexOf('function ' + name + '(');
    if (i < 0) return '';
    const j = app.indexOf('\n  }', i);
    return j < 0 ? '' : app.slice(i, j + 4);
  };
  const src = pick('luhn') + '\n' + pick('imeiOk') + '\n' + pick('imeiMissingRec');
  if (!src.trim()) return { ok: false, why: 'luhn/imei helpers missing' };
  const fn = new Function(src + '\nreturn { imeiMissingRec: imeiMissingRec, imeiOk: imeiOk };')();
  const serialOnly = fn.imeiMissingRec({ serial: '87268/Z6VK00053', imei1: '' });
  const both = fn.imeiMissingRec({ serial: '87268/Z6VK00053', imei1: '356938035643809' });
  const neither = fn.imeiMissingRec({});
  const save = app.slice(app.indexOf('async function saveDevice()'), app.indexOf('async function saveDeviceInner()'));
  const allowsSerial = /if \(__sn\) \{[\s\S]{0,400}?save_imei_missing/.test(save);
  const refusesNeither = /toast\(T\('needSerialOrImei'\)(?:, true)?\)/.test(save) && /return;/.test(save);
  const marked = ['dev-acts', 'dgrid', 'sheetRows', 'renderStats'].every((k) => app.indexOf(k) >= 0) &&
    (app.match(/imeiMissingRec\(/g) || []).length >= 4;
  return {
    ok: serialOnly === true && both === false && neither === false && allowsSerial && refusesNeither && marked,
    why: 'serialOnly=' + serialOnly + ' both=' + both + ' neither=' + neither + ' allowsSerial=' + allowsSerial + ' refusesNeither=' + refusesNeither + ' marked=' + marked
  };
});

/* ٢١) قراية الصورة بهوية: ممنوع fetch على /photo بلا هيدرز */
check('R21-PHOTO-READ-HAS-IDENTITY', () => {
  const i = photos.indexOf('async function fetchImage');
  const blk = i < 0 ? '' : photos.slice(i, i + 900);
  return {
    ok: blk.indexOf("cfg.headers") >= 0 && /headers: hh/.test(blk),
    why: 'the photo read still goes out with no identity headers (403 missing_device_id)'
  };
});

/* ٢٢) التطبيق مبيحاربش زووم المستخدم */
check('R22-NO-ZOOM-LOCK', () => ({
  ok: !/maximum-scale/.test(html) && !/user-scalable\s*=\s*no/.test(html) &&
      !/setAttribute\(['"]content['"],\s*['"]width=device-width/.test(app) &&
      /width=device-width, initial-scale=1/.test(html),
  why: 'the viewport meta still locks zoom or is rewritten by script'
}));

/* ٢٣) مفيش zoom على الصفحة، والتصغير في المكوّنات نفسها مع أرضية ٤٤ */
check('R23-SMALL-COMPONENTS-NO-ZOOM', () => ({
  ok: !/zoom:\s*0\.85/.test(css) &&
      /@media \(max-width:440px\)\{[\s\S]{0,120}?body\{font-size:11px !important\}/.test(css) &&
      /\.btn,\.tab,\.iconbtn,\.searchopen,\.groupbtn,\.chips button,\.scopechip,\.datef > span\{min-height:44px !important\}/.test(css),
  why: 'the page zoom came back, or the component scale / the 44px floor is missing'
}));

/* ٢٤) الأربعة اللي ضيّعت شغل: حقول مقفولة، سيريال بلا علامة، سجل مخفي، زرار بلا سبب */
check('R24-READ-FAILURES-HONEST', () => ({
  /* v10.1076: الفحص كان بيطلب صيغة كود قديمة (`__type = editId || imgRead !== true`)
     وده اتلغى بقرار مجدي ١٠٥١: الكتابة مسموحة دايمًا للحقول الفريدة (`__type = true`).
     الفحص بقى على السلوك: القراية الفاشلة متقفلش الحقول، والسيريال غير المؤكد متعلّم. */
  ok: /const __type = true;/.test(app) &&
      /serial_unconfirmed/.test(app) && /pill serialunc/.test(app) &&
      /pill localonly/.test(app) && /if \(!myMember\(\)\) return true;/.test(app),
  why: 'a failed read still locks the fields, or an unconfirmed serial / unsaved record is not marked'
}));

/* ٢٥) زرار الحفظ: ظاهر دايمًا بنفس الحالة، والسبب مكتوب جنبه */
check('R25-SAVE-BUTTON-ONE-BEHAVIOUR', () => ({
  ok: /body:not\(\.has-draft\) #reviewActions #btnSave\{display:inline-flex !important/.test(css) &&
      !/body:not\(\.has-draft\) #reviewActions #btnSave\{display:none/.test(css.replace(/\/\*[\s\S]*?\*\//g, '')),
  why: 'the save button is still hidden on an empty form instead of visible and disabled with a reason'
}));

/* ٢٦) زرار الحفظ مش مخفي بـvisibility — الضغطة كانت بتتبلع */
check('R26-SAVE-VISIBLE', () => ({
  ok: /#reviewActions #btnSave\{visibility:visible !important/.test(css) &&
      /#scanFormHolder > #reviewActions\{visibility:visible !important\}/.test(css),
  why: 'the save button can still be visibility:hidden while it takes clicks'
}));

/* ٢٧) الـ28px: ممنوع أي كود يحط حد على شيت الإشعارات نفسه */
check('R27-NOTIF-SHEET-NO-LIMIT', () => ({
  ok: !/\['settingsCard','notifSheet'\]/.test(app) &&
      /ns\.style\.removeProperty\('max-height'\)/.test(app) &&
      /#notifSheet\{max-height:none !important/.test(css),
  why: 'the inline max-height on the notifications sheet is back'
}));

/* ٢٨) شريط القراية: السيريال مش IMEI بحرف، والباركود مش IMEI، واللون مكتوب */
check('R28-READ-BANDS', () => ({
  /* v10.1076: نفس الحكاية — الفحص كان بيطلب `classList.remove('pickslot')` بعد فك
     القفل، والكود بقى `classList.toggle('typedit', true)` (١٠٥١). الفحص بقى يتأكد إن
     اللي بيتقفل بالـreadOnly هما المساحة والرام بس — مش اللون ولا الحقول الفريدة. */
  ok: /\^\\d\{13,15\}\[A-Z\]\$/.test(app) &&
      /imei_barcode_masked/.test(app) &&
      /\['#fStorage', '#fRam'\]\.forEach/.test(app) &&
      /el\.readOnly = false;/.test(app),
  why: 'a serial can still take the identity band, a barcode can still fill an IMEI, or the colour field is locked'
}));

/* ٢٩) بوابة اللون من فرع read-fixes: بتشتغل جوه البوابة، وأي فشل = مفيش نشر */
check('R29-COLOUR-INVARIANT', () => {
  try {
    const { execFileSync } = require('node:child_process');
    execFileSync(process.execPath, [path.join(root, 'qa/colour-invariant.mjs')], { encoding: 'utf8', stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    return { ok: false, why: 'colour invariant failed: ' + String((e && (e.stdout || e.message)) || '').slice(0, 120) };
  }
});

/* ٣٠) عدّاد الحقول: نص واحد «الحقول ٠ / ٨»، والمجموع من FIELD_IDS مش رقم ثابت */
check('R30-FIELD-COUNTER', () => ({
  ok: /fieldsWord/.test(app) && /__total = Math\.max\(1, (8|9) - __absent\)/.test(app) &&
      /if \(done > __total\) done = __total;/.test(app) && !/'الحقول ' \+ txtHtml/.test(app),
  why: 'the field counter is glued, hardcoded, or back in the header instead of next to save'
}));

/* ===== قواعد مجدي الدائمة (٢ يناير ١٠:١٥) — كل مشكلة اتكررت النهاردة قاعدة هنا ===== */

/* ٣١) مفيش عنصر بيتعدى عرض الشاشة ومفيش سكرول أفقي.
   الفحص الثابت ده + القياس الحقيقي على ٣٦٠/٣٧٥/٤١٢/٤٤١ في qa/nowrap.mjs */
check('R31-NO-H-OVERFLOW', () => ({
  ok: /html, body\{overflow-x:clip !important;overscroll-behavior-x:none !important/.test(css) &&
      /#scanForm\{overflow-x:hidden !important\}/.test(css) &&
      /#fieldsCard #btnFixColour\.fixcol\{position:static !important/.test(css) &&
      fs.existsSync(path.join(root, 'qa/nowrap.mjs')),
  why: 'global horizontal-overflow rule missing, or the colour fix button is absolute again, or qa/nowrap.mjs is gone'
}));

/* ٣٢) مفيش خلفية أو ظل أو بلور ورا الزراير العائمة أو التاب بار */
check('R32-NO-GLOW-BEHIND-BARS', () => ({
  ok: (function () {
      /* v10.1202: بدل «آخر قاعدة .tabbar» (اللي بقت قاعدة display:none) — آخر قاعدة
         .tabbar **بتظبط خلفية**، وهي المقصودة بالعزل. */
      const rule = (sel, needBg) => {
        const re = new RegExp(sel.replace('.', '\\.') + '\\{', 'g');
        let m, last = '', i;
        while ((m = re.exec(css))) { i = m.index; const body = css.slice(i, css.indexOf('}', i)); if (!needBg || /background|backdrop/.test(body)) last = body; }
        return last;
      };
      const tab = rule('.tabbar', true), act = rule('.actrow', false);
      /* v10.1144 (قرار مجدي ١٠:٥٤): التاب بار لازم يعزل المحتوى — خلفية شبه صلبة أو blur.
         ممنوع: توهّج أو gradient ورا الزراير العائمة. */
      const isolated = (t) => /rgba\(\s*\d+,\s*\d+,\s*\d+,\s*\.?[5-9]/.test(t) || /backdrop-filter:\s*blur/.test(t);
      const glow = (t) => /radial-gradient/.test(t);
      return !!tab && isolated(tab) && !glow(tab) && !glow(act) && !/body\.has-session[^{]*\{[^}]*radial-gradient/.test(css);
    })(),
  why: 'a blur/glow/backdrop is back behind the tab bar or floating buttons'
}));

/* ٣٣) [hidden] معناها display:none فعلاً */
check('R33-HIDDEN-IS-NONE', () => ({
  ok: /html body \[hidden\]\{display:none !important\}/.test(css),
  why: 'the [hidden] override is missing — hidden elements can render'
}));

/* ٣٤) مفيش صندوق فاضي في صف حقول (صف المساحة/الرام تحديدًا) */
check('R34-NO-EMPTY-FIELD-BOX', () => ({
  ok: /#srField\{\s*\n?\s*grid-row:auto !important/.test(css) &&
      /\.field\.srfield \.srwrap\{display:none !important\}/.test(css),
  why: 'the storage/ram row is spanning extra grid rows or the hidden inputs are back'
}));

/* ٣٥) مفيش نص مقصوص في لابل أو تحذير: مساحة أسفل السكرول بتتقاس من صف الأكشن */
check('R35-NO-CLIPPED-TEXT', () => ({
  /* v10.1158 (قرار مجدي ١١:٤٩–١١:٥٠): الشريط بره حاوية السكرول، مثبّت فوق التاب بار،
     بلا خلفية ولا خط، والمحتوى بيتقص فوقه (max-height على #scanForm). */
  ok: /function actSyncPad\(\)/.test(app) &&
      /#scanFormHolder > #reviewActions/.test(css) &&
      /position:fixed !important;bottom:calc\(var\(--tabH/.test(css) &&
      /#scanForm\{max-height:calc\(100% - 72px\) !important\}/.test(css) &&
      !/#scanForm #reviewActions/.test(css) &&
      /id="imei2Note"/.test(html),
  why: 'the action row must live outside the scroll area (fixed above the tab bar) and the form must clip above it'
}));

/* ٣٦) مفيش زرار فعل أقل من ٤٤px (الشيبس ٤٢ بارتفاع الحقل — قرار مجدي ٩:٥٩) */
check('R36-MIN-44-BUTTONS', () => ({
  ok: /#cropWhole\{[^}]*height:48px/.test(css) &&
      /\.tabbar .tab\{/.test(css) &&
      /#storageChips \.cbtn/.test(css) && /height:42px !important/.test(css),
  why: 'an action button dropped under 44px, or the chips no longer follow the 42px field height'
}));

/* ٣٧) التاب بار ما يبانش في شاشة القص */
check('R37-TABBAR-HIDDEN-IN-CROP', () => ({
  ok: /body:has\(#crop:not\(\[hidden\]\)\) \.tabbar\{display:none !important\}/.test(css),
  why: 'the tab bar shows again on the crop screen'
}));

/* ٣٨) مقياس المسافات: ٤ · ٨ · ١٢ · ١٦ · ٢٤ · ٣٢ · ٤٨ — مفيش رقم خارج المقياس
   في padding/margin/gap. النطاق المُلزَم: كل اللي اتكتب من v10.1100 ورايح
   (الهيكل + الشاشات الجديدة). الـCSS الأقدم محتاج جولة تحويل منفصلة. */
check('R38-SPACING-SCALE', () => {
  const from = css.indexOf('/* v10.1100');
  const scope = from > 0 ? css.slice(from) : '';
  const scale = new Set([0, 4, 8, 12, 16, 24, 32, 48, 64]);
  const bad = [];
  const re = /\b(padding|padding-top|padding-bottom|padding-inline|margin|margin-top|margin-bottom|gap|row-gap|column-gap)\s*:\s*(-?\d+)px/g;
  let m;
  while ((m = re.exec(scope))) { const v = Math.abs(Number(m[2])); if (!scale.has(v)) bad.push(m[1] + ':' + m[2] + 'px'); }
  return { ok: bad.length === 0, why: 'off-scale spacing: ' + bad.slice(0, 6).join(', ') };
});

/* ٣٩) التوكن بيتعرّف مرة واحدة — --r-lg كان ٢٢px و١٨px */
check('R39-SINGLE-TOKENS', () => {
  const count = (tok) => (css.match(new RegExp('--' + tok + '\\s*:', 'g')) || []).length;
  const dups = ['r-lg', 'r-md', 'r-sm', 's1', 's2', 's3', 's4', 's5'].filter((t) => count(t) > 1);
  return { ok: dups.length === 0, why: 'token defined more than once: ' + dups.join(', ') };
});

/* ٤٠) مفيش نص أقل من ١٢px في نطاقنا (الشارات كانت ١١px) */
check('R40-MIN-FONT-12', () => {
  const from = css.indexOf('/* v10.1100');
  const scope = from > 0 ? css.slice(from) : css;
  const bad = [];
  const re = /font-size\s*:\s*(\d+(?:\.\d+)?)px/g;
  let m;
  while ((m = re.exec(scope))) { if (Number(m[1]) < 12) bad.push(m[1] + 'px'); }
  return { ok: bad.length === 0, why: 'font below 12px: ' + bad.slice(0, 6).join(', ') };
});

/* ٤١) تباين الزرار المعطّل ≥ ٣:١ (كان ٢.٦٥) */
check('R41-DISABLED-CONTRAST', () => {
  const hex = (h) => { const n = parseInt(h.replace('#', ''), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
  const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const ratio = (a, b) => { const L1 = lum(hex(a)), L2 = lum(hex(b)); const hi = Math.max(L1, L2), lo = Math.min(L1, L2); return (hi + 0.05) / (lo + 0.05); };
  const m = css.match(/#btnSave:disabled[^{]*\{[^}]*background:(#[0-9A-Fa-f]{6})[^}]*color:(#[0-9A-Fa-f]{6})/);
  if (!m) return { ok: false, why: 'disabled save button colours not found' };
  const r = ratio(m[1], m[2]);
  return { ok: r >= 3, why: 'disabled save contrast ' + r.toFixed(2) + ':1 (< 3)' };
});

/* ٤٢) أي سامبل بيتعرض على مجدي لازم يعدّي القواعد الأول (أمره ١١:١٠):
   شبكة ٤/٨ للمسافات · تباين ٣:١ للحدود والخطوط · ٤.٥:١ للنص · مفيش خط < ١٢px.
   السامبلات في qa/samples/*.css — لو واحد منها بيخرق قاعدة، البوابة بتفشل. */
check('R42-SAMPLE-RULES', () => {
  const dir = path.join(root, 'qa', 'samples');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.css')); } catch (e) { files = []; }
  if (!files.length) return { ok: false, why: 'no sample files under qa/samples/' };
  const hex = (h) => { let n = h.replace('#', ''); if (n.length === 3) n = n.split('').map((c) => c + c).join(''); const v = parseInt(n, 16); return [(v >> 16) & 255, (v >> 8) & 255, v & 255]; };
  const lum = (c) => { const f = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]; };
  const ratio = (a, b) => { const L1 = lum(hex(a)), L2 = lum(hex(b)); const hi = Math.max(L1, L2), lo = Math.min(L1, L2); return (hi + 0.05) / (lo + 0.05); };
  const scale = new Set([0, 4, 8, 12, 16, 24, 32, 48]);
  const bad = [];
  for (const f of files) {
    const src = fs.readFileSync(path.join(dir, f), 'utf8');
    const rules = src.match(/[^{}]+\{[^}]*\}/g) || [];
    for (const rule of rules) {
      const body = rule.slice(rule.indexOf('{'));
      const bgM = body.match(/background(?:-color)?\s*:\s*(#[0-9A-Fa-f]{3,6})/);
      const bg = bgM ? bgM[1] : '#121820';
      const borders = body.match(/border(?:-[a-z]+)?\s*:[^;]*#[0-9A-Fa-f]{3,6}/g) || [];
      for (const b of borders) {
        const c = b.match(/#[0-9A-Fa-f]{3,6}/)[0];
        const r = ratio(c, bg);
        if (r < 3) bad.push(f + ': border ' + c + ' on ' + bg + ' = ' + r.toFixed(2) + ':1 (<3)');
      }
      const txt = body.match(/(?:^|;)\s*color\s*:\s*(#[0-9A-Fa-f]{3,6})/);
      if (txt) { const r = ratio(txt[1], bg); if (r < 4.5) bad.push(f + ': text ' + txt[1] + ' on ' + bg + ' = ' + r.toFixed(2) + ':1 (<4.5)'); }
      const fsM = body.match(/font-size\s*:\s*(\d+(?:\.\d+)?)px/g) || [];
      for (const x of fsM) { const v = Number(x.match(/(\d+(?:\.\d+)?)px/)[1]); if (v < 12) bad.push(f + ': font ' + v + 'px (<12)'); }
      const sp = body.match(/\b(?:gap|row-gap|column-gap|padding|padding-[a-z]+|margin|margin-[a-z]+)\s*:\s*(-?\d+)px/g) || [];
      for (const x of sp) { const v = Math.abs(Number(x.match(/(-?\d+)px/)[1])); if (!scale.has(v)) bad.push(f + ': off-scale ' + x); }
    }
  }
  return { ok: bad.length === 0, why: bad.slice(0, 5).join(' | ') };
});

/* ٤٣) مصفوفة الحالات: كل بناء يتقاس على المرجع المعتمد (طلب مجدي ١١:٥٥) —
   أي فرق في مكان/حجم أي عنصر ظاهر في أي حالة = النشر مرفوض. */
check('R43-STATE-MATRIX', () => {
  const base = path.join(root, 'qa', 'baseline', 'state.json');
  if (!fs.existsSync(base)) return { ok: false, why: 'no baseline — node qa/visual-state.mjs . save' };
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'visual-state.mjs'), root, 'check'], { encoding: 'utf8', timeout: 120000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    const line = out.split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ');
    return { ok: false, why: 'state matrix changed: ' + (line || out.slice(0, 120)) };
  }
  return { ok: /no differences/.test(out), why: out.trim().slice(0, 160) };
});

/* ٤٤) مفيش مدة حركة حرفية إلا اللي في allowlist.json — وكل استثناء له سبب مكتوب. */
check('R44-MOTION-ALLOWLIST', () => {
  let al = { timeLiterals: [] };
  try { al = JSON.parse(fs.readFileSync(path.join(root, 'qa', 'allowlist.json'), 'utf8')); } catch (e) {}
  const decls = css.match(/(?:transition|animation)(?:-duration)?:[^;}]*/g) || [];
  const literals = [];
  decls.forEach((d) => { const m = d.match(/[0-9.]+m?s\b/g) || []; m.forEach((x) => literals.push(x)); });
  const allowed = al.timeLiterals || [];
  const bad = literals.filter((lit) => !allowed.some((a) => new RegExp(a.pattern).test(lit)));
  if (bad.length) return { ok: false, why: 'literal durations outside allowlist: ' + [...new Set(bad)].join(', ') };
  const unused = allowed.filter((a) => !literals.some((lit) => new RegExp(a.pattern).test(lit)));
  return { ok: true, why: unused.length ? 'allowlist entry no longer used: ' + unused.map((a) => a.pattern).join(',') : '' };
});

/* ٤٥) صفر سكرول أفقي على ٣٢٠/٣٧٥/٤٤١ في كل شاشة (قاعدة مجدي ١:٣٣م — شرط مش نتيجة). */
check('R45-NO-HSCROLL', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'hscroll.mjs'), root], { encoding: 'utf8', timeout: 120000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    const line = out.split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ');
    return { ok: false, why: 'horizontal scroll: ' + (line || out.slice(0, 120)) };
  }
  return { ok: /zero horizontal scroll/.test(out), why: out.trim().slice(0, 160) };
});

/* ٤٦) «مش موجود» ممنوع تتحفظ في الدرافت (باج مجدي ١٢:٠٧/١٢:٢١). */
check('R46-PH-NOT-SAVED', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'draft-ph.mjs'), root], { encoding: 'utf8', timeout: 120000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    return { ok: false, why: out.split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ') || out.slice(0, 120) };
  }
  return { ok: /never saved/.test(out), why: out.trim().slice(0, 140) };
});

/* ٤٧) REG-09: التوست ممنوع يتراكب مع أي صف حقل أو صف الزراير (٣٢٠/٣٧٥/٤٤١). */
check('R47-TOAST-NO-OVERLAP', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'toast-sr.mjs'), root], { encoding: 'utf8', timeout: 120000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    return { ok: false, why: out.split('\n').filter((l) => /overlap|✗/.test(l)).slice(0, 2).join(' | ') || out.slice(0, 120) };
  }
  return { ok: /no toast overlap/.test(out), why: out.trim().split('\n').slice(-1)[0].slice(0, 140) };
});

/* ٤٨) أسماء الألوان: باسم الشركة من الكتالوج حرف بحرف في كل سطح — مفيش نسخة عربية. */
check('R48-COLOURS-VERBATIM', () => {
  const src = fs.readFileSync(path.join(root, 'js', 'app.source.js'), 'utf8');
  const reads = (src.match(/colou?rsAr\s*\|\|/g) || []).length;
  if (reads > 0) return { ok: false, why: 'colorsAr still read in ' + reads + ' place(s)' };
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'chips-lang.mjs'), root], { encoding: 'utf8', timeout: 90000 });
  } catch (e) {
    return { ok: false, why: String((e.stdout || '') + (e.stderr || '')).split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ') || 'chips-lang failed' };
  }
  return { ok: /all latin/.test(out), why: out.trim().split('\n').slice(-1)[0].slice(0, 140) };
});

/* ٤٩) النشر والتسريب (بنود ٤٢–٤٥): قائمة صريحة · فلتر التسريب · الزيب · نسخة الويب · APP_VERSION. */
check('R49-RELEASE-AUDIT', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'release-audit.mjs'), root], { encoding: 'utf8', timeout: 60000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    return { ok: false, why: out.split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ') || out.slice(0, 120) };
  }
  return { ok: /all clean/.test(out), why: out.trim().split('\n').slice(-1)[0].slice(0, 120) };
});

/* ٥٠) طابور الصور: عنصر فاشل مايوقفش اللي بعده (بند ٤١). */
check('R50-PHOTO-QUEUE-NO-BREAK', () => {
  let src = '';
  try { src = fs.readFileSync(path.join(root, 'js', 'photos.js'), 'utf8'); } catch (e) { return { ok: false, why: 'photos.js missing' }; }
  const i = src.indexOf('async function flush');
  if (i < 0) return { ok: false, why: 'flush() not found' };
  const seg = src.slice(i, src.indexOf('async function fetchImage', i));
  const breaks = (seg.match(/\bbreak\s*;/g) || []).length;
  const cap = /MAX_TRIES/.test(src);
  return { ok: breaks === 0 && cap, why: breaks ? breaks + ' break(s) inside flush' : (cap ? 'continue + MAX_TRIES cap' : 'no retry cap') };
});

/* ٥١) مفيش نص مقطوع رأسيًا (بند ٥٢): scrollHeight ≤ clientHeight لكل عنصر نص ظاهر. */
check('R51-NO-CLIPPED-TEXT', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'clip.mjs'), root], { encoding: 'utf8', timeout: 120000 });
  } catch (e) {
    out = String((e.stdout || '') + (e.stderr || ''));
    return { ok: false, why: out.split('\n').filter((l) => l.indexOf('✗') === 0).slice(0, 2).join(' | ') || out.slice(0, 120) };
  }
  return { ok: /no vertically clipped text/.test(out), why: out.trim().split('\n').slice(-1)[0].slice(0, 120) };
});

/* ٥٢) صحة الـCSS: أقواس متوازنة + كل var معرّف (بندان ١ و٣). */
check('R52-CSS-HEALTH', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'css-health.mjs'), root], { encoding: 'utf8', timeout: 30000 });
  } catch (e) { return { ok: false, why: String((e.stdout || '') + (e.stderr || '')).trim().slice(0, 140) }; }
  return { ok: /all vars defined/.test(out), why: out.trim().slice(0, 140) };
});

/* ٥٣) الـcatch الفاضي مايزيدش (بند ٢) — ratchet بسقف مسجّل، والهدف صفر على مسارات البيانات. */
check('R53-CATCH-RATCHET', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'catch-ratchet.mjs'), root], { encoding: 'utf8', timeout: 30000 });
  } catch (e) { return { ok: false, why: String((e.stdout || '') + (e.stderr || '')).trim().slice(0, 140) }; }
  return { ok: /within budget/.test(out), why: out.trim().split('\n').slice(-1)[0].slice(0, 140) };
});

check('R54-DATA-CATCH', () => {
  let out = '';
  try {
    out = require('node:child_process').execFileSync('node', [path.join(root, 'qa', 'swallow.mjs'), root], { encoding: 'utf8', timeout: 60000 });
  } catch (e) { return { ok: false, why: String((e.stdout || '') + (e.stderr || '')).trim().split('\n').slice(-2).join(' ').slice(0, 160) }; }
  return { ok: /صفر catch فاضي/.test(out) && /السجل بيكتب/.test(out), why: out.trim().split('\n').slice(-2).join(' ').slice(0, 160) };
});


/* ٥٥) مفاتيح الترجمة: ممنوع مفتاح واحد بقيمتين مختلفتين في نفس اللغة
   (٢/١: كان فيه ٩ مفاتيح كده، والقيمة اللي بتتنشر مش اللي مكتوبة أول — الأخير بيكسب بصمت). */
check('R55-NO-CONFLICT-I18N', () => {
  const src = read('js/i18n.js');
  const cut = src.indexOf('const EN');
  if (cut < 0) return { ok: false, why: 'EN block not found in i18n.js' };
  const scan = (text, lang) => {
    const seen = new Map();
    const bad = [];
    for (const m of text.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*'((?:[^'\\]|\\.)*)'/g)) {
      const k = m[1], v = m[2];
      if (!seen.has(k)) { seen.set(k, v); continue; }
      if (seen.get(k) !== v) bad.push(lang + '.' + k);
    }
    return bad;
  };
  const bad = [...scan(src.slice(0, cut), 'AR'), ...scan(src.slice(cut), 'EN')];
  return { ok: bad.length === 0, why: 'conflicting duplicate keys: ' + bad.slice(0, 6).join(', ') };
});

/* ٥٦) توصيل إعدادات: أي عنصر مش مضمون وجوده لازم يتوصّل بحارس
   (٢/١: #btnCheck و#btnBackup و#btnRestore و#transferYes/#transferNo بيتبنوا في حالات معيّنة بس،
   فكانوا بيوقعوا TypeError ويقتلوا توصيل كل اللي بعدهم). */
check('R56-SETTINGS-WIRING-GUARDED', () => {
  const ids = ['btnCheck', 'btnCloseSettings', 'btnBackup', 'btnRestore', 'restoreIn', 'transferYes', 'transferNo'];
  const unguarded = ids.filter((id) => app.indexOf("$('#" + id + "').addEventListener") >= 0);
  return { ok: unguarded.length === 0, why: 'unguarded listeners: ' + unguarded.join(', ') };
});

/* ٥٧) بوابة الجمع العربي: كل نص بيعدّ لازم يكون عنده ٦ صيغ (٢/١) */
check('R57-PLURAL-FORMS', () => {
  try {
    const { execFileSync } = require('node:child_process');
    execFileSync(process.execPath, [path.join(root, 'qa/plural-gate.mjs'), root], { encoding: 'utf8', stdio: 'pipe' });
    return { ok: true };
  } catch (e) {
    return { ok: false, why: 'plural gate failed: ' + String((e && (e.stdout || e.message)) || '').slice(0, 160) };
  }
});

const failed = checks.filter((c) => !c.ok);
checks.forEach((c) => console.log((c.ok ? '✓ ' : '✗ ') + c.name + (c.ok ? '' : ' — ' + c.why)));
console.log('بوابة الانحدار: ' + (checks.length - failed.length) + ' ناجح · ' + failed.length + ' فاشل');
process.exit(failed.length ? 1 : 0);
