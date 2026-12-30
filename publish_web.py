#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""publish_web.py — نشر نسخة الويب من DeviceLog على فرع site.

الترتيب هنا هو الإصلاح نفسه: STAMP → كوميت الكود → app-version.json + data-build في index.html → latest.zip → web-version.json → كوميت واحد.
والهاش بيتكتب كمان في `data-build` على `<html>` وقت النشر، عشان يبقى موجود في الملف الساكن مش وقت التشغيل بس.
السبب: الزيب كان بيتبني قبل ما المانيفست يتكتب، فكان جواه هاش النسخة اللي قبلها، وweb-version.json
كان بياخد contentStamp (٧ خانات) بدل الهاش (٤٠) — فكان للنسخة الواحدة هاشين، والموبايل بيلف في
لوب تحديث بينزل ٦ ميجا كل مرة. من هنا ورايح: الهاش في الجذر = الهاش جوه الزيب = الهاش اللي
الصفحة بتقراه، والتحقق في آخر السكربت بيمنع أي نشر مش مطابق.

الاستخدام:
    python3 publish_web.py "رسالة النشرة" [--root مجلد الموقع] [--dry-run]
"""
import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import zipfile

OWNER, REPO, BRANCH = 'magdy111', 'computer-team-tools', 'site'
DEFAULT_ROOT = '/workspace/fathalla-team-tools'
TOKEN_PATH = os.environ.get('GITHUB_TOKEN_FILE',
                            '/home/sandbox/.vault/github-pat-projectarchiver-b1f6cb/password')
LOCK_PATH = os.environ.get('PUBLISH_LOCK', '/tmp/publish_web.lock')

SKIP_DIRS = {'node_modules', '.git', 'downloads', 'tests'}
# version.json ملك الأندرويد — ممنوع يدخل حزمة الويب. والباقي نسخ مكررة بمسافة وأقواس.
# publish_web.py نفسه مش من ملفات الموقع: ممنوع ينزل على اللايف ولا جوه الزيب.
SKIP_FILES = {'README.md', 'version.json', 'app-version (2).json',
              'app-version (3).json', 'sw (2).js', 'publish_web.py'}
BUNDLE = ('downloads/web/latest.zip', 'downloads/web/web-version.json')
MANIFEST = 'app-version.json'


def say(*a):
    print(*a, flush=True)


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1 << 20), b''):
            h.update(chunk)
    return h.hexdigest()


def files_stamp(root):
    """بصمة محتوى الواجهة (٧ خانات) — للعرض في الإعدادات بس، مش هي هاش البناء."""
    h = hashlib.sha256()
    for rel in ('js/app.js', 'js/i18n.js', 'css/app.css', 'index.html', 'sw.js'):
        p = os.path.join(root, rel)
        if os.path.isfile(p):
            with open(p, 'rb') as f:
                h.update(f.read())
    return h.hexdigest()[:7]


def site_files(root):
    out = []
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for f in files:
            rel = os.path.relpath(os.path.join(base, f), root).replace('\\', '/')
            if rel in SKIP_FILES:
                continue
            out.append(rel)
    return sorted(out)


def bump_ui(root):
    """رقم ?v= في index.html و APP_VERSION في js/app.js من app-version.json (مصدر واحد)."""
    ver = str(json.load(open(os.path.join(root, MANIFEST)))['version'])
    digits = ver.split('.')[-1] if '.' in ver else ''.join(c for c in ver if c.isdigit())
    ix = os.path.join(root, 'index.html')
    s = open(ix, encoding='utf-8').read()
    s2, n = re.subn(r'(["\'](?:js|vendor)/[^"\'?]+\.js)\?v=[0-9.]+', lambda m: m.group(1) + '?v=' + digits, s)
    if s2 != s:
        open(ix, 'w', encoding='utf-8').write(s2)
    say('index ?v=', digits, 'count', n)
    ap = os.path.join(root, 'js/app.js')
    a = open(ap, encoding='utf-8').read()
    a2, m = re.subn(r"const APP_VERSION = 'v[0-9.]+';", "const APP_VERSION = '" + ver + "';", a, count=1)
    if m:
        open(ap, 'w', encoding='utf-8').write(a2)
    say('APP_VERSION = ' + ver, 'count', m)


def inject_data_build(root, build_hash):
    """الهاش في الملف الساكن نفسه: <html data-build="...">، بنفس هاش app-version.json.

    في ٦٣١ كان بيتحط وقت التشغيل بس، فقراءة index.html من الشبكة مالهاش هاش، وصفحة أول
    فتح أوفلاين بترجّع فاضي. الكتابة وقت النشر بتخلي الهاش موجود من غير ما الصفحة تشتغل.
    """
    p = os.path.join(root, 'index.html')
    s = open(p, encoding='utf-8').read()
    m = re.search(r'<html\b[^>]*>', s)
    if not m:
        say('ABORT: مفيش <html> في index.html')
        sys.exit(1)
    tag = m.group(0)
    if 'data-build=' in tag:
        new_tag = re.sub(r'data-build="[^"]*"', 'data-build="' + build_hash + '"', tag, count=1)
    else:
        new_tag = tag[:-1].rstrip() + ' data-build="' + build_hash + '">'
    s = s[:m.start()] + new_tag + s[m.end():]
    open(p, 'w', encoding='utf-8').write(s)
    say('index.html data-build ->', build_hash)


def sync_sw_cache(root):
    av = json.load(open(os.path.join(root, MANIFEST)))
    cache = av.get('cache') or ('imei-log-' + str(av.get('version', '')).replace('v', '').replace('.', ''))
    sw = os.path.join(root, 'sw.js')
    if os.path.isfile(sw):
        t = open(sw, encoding='utf-8').read()
        nt = re.sub(r"const CACHE = '[^']*';", "const CACHE = '" + cache + "';", t, count=1)
        if nt != t:
            open(sw, 'w', encoding='utf-8').write(nt)
            say('sw.js cache ->', cache)


def gate(root):
    errs = []
    for base, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for f in files:
            p = os.path.join(base, f)
            rel = os.path.relpath(p, root)
            if f.endswith('.js'):
                r = subprocess.run(['node', '--check', p], capture_output=True, text=True)
                if r.returncode != 0:
                    errs.append(rel + ': JS syntax')
            elif f.endswith('.json'):
                try:
                    json.load(open(p))
                except Exception as e:
                    errs.append(rel + ': JSON ' + str(e)[:60])
    html = open(os.path.join(root, 'index.html'), encoding='utf-8').read()
    for m in re.findall(r'(?:src|href)="([^"#?:]+)"', html):
        if m.startswith(('http', '//', 'data:', 'mailto:', 'javascript:')):
            continue
        if not os.path.exists(os.path.join(root, m.lstrip('./'))):
            errs.append('index.html missing ' + m)
    if errs:
        say('ABORT gate:', errs[:12])
        sys.exit(1)
    say('gate: files ok')


def smoke(root, zpath, ver):
    """بوابة تشغيل اختيارية: لو verify_bundle.mjs موجود، نفك الزيب ونشغّل التطبيق منه."""
    vb = os.environ.get('VERIFY_BUNDLE') or os.path.join(os.path.dirname(os.path.abspath(__file__)),
                                                         'verify_bundle.mjs')
    if not os.path.isfile(vb):
        say('smoke: verify_bundle.mjs مش موجود — اتخطى')
        return
    vz = tempfile.mkdtemp(prefix='vz-')
    with zipfile.ZipFile(zpath) as z:
        z.extractall(vz)
    r = subprocess.run(['node', vb, vz, ver], capture_output=True, text=True,
                       cwd=os.path.dirname(vb))
    say((r.stdout or r.stderr).strip()[-400:])
    shutil.rmtree(vz, ignore_errors=True)
    if r.returncode != 0:
        say('ABORT: الحزمة مش شغالة كويسة — مفيش رفع')
        sys.exit(1)


class GitHub(object):
    def __init__(self, token):
        self.token = token
        self.api = 'https://api.github.com/repos/%s/%s' % (OWNER, REPO)
        self.pending = []

    def curl(self, args):
        return subprocess.run(['curl', '-s', '-m', '300',
                               '-H', 'Authorization: Bearer ' + self.token,
                               '-H', 'Accept: application/vnd.github+json',
                               '-H', 'Content-Type: application/json'] + args,
                              capture_output=True, text=True)

    def _blob(self, full):
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf:
            json.dump({'content': base64.b64encode(open(full, 'rb').read()).decode(),
                       'encoding': 'base64'}, tf)
            tmp = tf.name
        r = self.curl(['-X', 'POST', '--data-binary', '@' + tmp, self.api + '/git/blobs'])
        os.unlink(tmp)
        try:
            return json.loads(r.stdout).get('sha', '')
        except Exception:
            return ''

    def put(self, rel, full):
        self.pending.append((rel, full))

    def flush(self, message):
        """كوميت واحد لكل الملفات المعلّقة. بيرجّع (نجح؟, sha)."""
        if not self.pending:
            return True, ''
        r = self.curl([self.api + '/git/ref/heads/' + BRANCH])
        try:
            head = json.loads(r.stdout)['object']['sha']
        except Exception:
            say('flush: مفيش head')
            return False, ''
        r = self.curl([self.api + '/git/commits/' + head])
        try:
            base = json.loads(r.stdout)['tree']['sha']
        except Exception:
            say('flush: مفيش tree')
            return False, ''
        entries = []
        for rel, full in self.pending:
            sh = self._blob(full)
            if not sh:
                say('flush: blob فشل', rel)
                return False, ''
            entries.append({'path': rel, 'mode': '100644', 'type': 'blob', 'sha': sh})
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf:
            json.dump({'tree': entries, 'base_tree': base}, tf)
            tmp = tf.name
        r = self.curl(['-X', 'POST', '--data-binary', '@' + tmp, self.api + '/git/trees'])
        os.unlink(tmp)
        try:
            tsha = json.loads(r.stdout)['sha']
        except Exception:
            say('flush: tree فشل')
            return False, ''
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf:
            json.dump({'message': message, 'tree': tsha, 'parents': [head]}, tf)
            tmp = tf.name
        r = self.curl(['-X', 'POST', '--data-binary', '@' + tmp, self.api + '/git/commits'])
        os.unlink(tmp)
        try:
            csha = json.loads(r.stdout)['sha']
        except Exception:
            say('flush: commit فشل')
            return False, ''
        with tempfile.NamedTemporaryFile('w', suffix='.json', delete=False) as tf:
            json.dump({'sha': csha, 'force': True}, tf)
            tmp = tf.name
        r = self.curl(['-X', 'PATCH', '--data-binary', '@' + tmp, self.api + '/git/refs/heads/' + BRANCH])
        os.unlink(tmp)
        ok = csha in r.stdout
        say('commit', csha[:10], 'ok' if ok else 'FAIL')
        self.pending = []
        return ok, csha

    def read_branch_file(self, rel):
        r = self.curl(['%s/contents/%s?ref=%s' % (self.api, rel, BRANCH)])
        try:
            d = json.loads(r.stdout)
            return base64.b64decode(d['content']).decode('utf-8'), d['sha']
        except Exception:
            return None, None


def main():
    args = [a for a in sys.argv[1:]]
    dry = '--dry-run' in args
    args = [a for a in args if a != '--dry-run']
    root = DEFAULT_ROOT
    if '--root' in args:
        i = args.index('--root')
        root = args[i + 1]
        del args[i:i + 2]
    msg = args[0] if args else 'publish'
    root = os.path.abspath(root)
    if not os.path.isfile(os.path.join(root, MANIFEST)):
        say('ABORT: مفيش app-version.json في', root)
        sys.exit(1)

    lock = None if dry else LOCK_PATH
    if lock:
        if os.path.exists(lock) and (time.time() - os.path.getmtime(lock)) / 60.0 < 20:
            say('ABORT: فيه نشرة شغالة من', open(lock).read().strip())
            sys.exit(1)
        open(lock, 'w').write('publishing ' + msg)

    try:
        av = json.load(open(os.path.join(root, MANIFEST)))
        ver = av['version']

        # ١) البصمة الأولى، قبل أي حاجة
        stamp = files_stamp(root)
        built = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        say('STAMP', stamp, built)

        sync_sw_cache(root)
        bump_ui(root)
        gate(root)
        names = site_files(root)
        if 'index.html' not in names or MANIFEST not in names:
            say('ABORT: index.html أو app-version.json مش في قايمة الموقع')
            sys.exit(1)

        gh = None if dry else GitHub(open(TOKEN_PATH).read().strip())

        # ٢) كوميت الكود (كل حاجة ما عدا المانيفست والزيب وweb-version) — وهنا بيطلع هاش البناء
        if gh:
            for rel in names:
                if rel == MANIFEST or rel in BUNDLE:
                    continue
                gh.put(rel, os.path.join(root, rel))
            ok, build_hash = gh.flush('%s: %s' % (msg, ver))
            if not ok:
                say('ABORT: كوميت الكود فشل')
                sys.exit(1)
        else:
            build_hash = hashlib.sha256((msg + built).encode()).hexdigest()
            say('dry-run: build hash وهمي', build_hash[:10])

        # ٣) المانيفست بالهاش النهائي، جوه مجلد الحزمة — قبل الزيب
        av['build'] = build_hash
        av['contentStamp'] = stamp
        av['builtAt'] = built
        # manifestCommit: الكوميت اللي المانيفست ده طالع منه. مستحيل يبقى كوميت المانيفست نفسه
        # (الملف جزء من شجرة الكوميت، فبصمة الكوميت بتتحسب من الملف اللي جواه — دائرة)، فبيتسجل
        # كوميت الكود اللي المانيفست بيوصفه. كوميت النشر نفسه بيتسجل في downloads/web/publish-log.json.
        av['manifestCommit'] = build_hash
        with open(os.path.join(root, MANIFEST), 'w', encoding='utf-8') as f:
            json.dump(av, f, ensure_ascii=False, indent=1)
            f.write('\n')
        say('manifest build ->', build_hash)
        inject_data_build(root, build_hash)

        # ٤) الزيب بعد المانيفست
        zpath = os.path.join(tempfile.gettempdir(), 'web-%s.zip' % ver)
        with zipfile.ZipFile(zpath, 'w', zipfile.ZIP_DEFLATED) as z:
            for n in names:
                z.write(os.path.join(root, n), n)
        with zipfile.ZipFile(zpath) as z:
            inzip = set(z.namelist())
            inner = json.loads(z.read(MANIFEST))
        missing = [n for n in names if n not in inzip]
        if missing:
            say('ABORT: ملفات ناقصة في الزيب:', missing[:10])
            sys.exit(1)
        if inner.get('build') != build_hash:
            say('ABORT: المانيفست جوه الزيب مش مطابق:', inner.get('build'))
            sys.exit(1)
        say('bundle files:', len(names), 'zip bytes:', os.path.getsize(zpath))
        smoke(root, zpath, ver)
        zsha = sha256_file(zpath)
        zsize = os.path.getsize(zpath)

        # ٥) web-version.json بالهاش الكامل (٤٠ خانة) — مش contentStamp
        wv = {'version': ver, 'sha256': zsha, 'size': zsize, 'zip': 'latest.zip',
              'build': build_hash, 'builtAt': built}
        os.makedirs(os.path.join(root, 'downloads', 'web'), exist_ok=True)
        wpath = os.path.join(root, 'downloads', 'web', 'web-version.json')
        with open(wpath, 'w', encoding='utf-8') as f:
            json.dump(wv, f, ensure_ascii=False, indent=1)
        open(os.path.join(root, 'downloads', 'web', 'latest.zip'), 'wb').write(open(zpath, 'rb').read())
        say('web-version.json', json.dumps(wv))
        # سجل النشر: خارج الحزمة (downloads مستثنى منها)، فمفيش أي دائرة هنا
        logp = os.path.join(root, 'downloads', 'web', 'publish-log.json')
        log = []
        if os.path.isfile(logp):
            try:
                log = json.load(open(logp))
            except Exception:
                log = []
        log.append({'version': ver, 'build': build_hash, 'manifestCommit': build_hash,
                    'sha256': zsha, 'size': zsize, 'publishedAt': built, 'message': msg})
        with open(logp, 'w', encoding='utf-8') as f:
            json.dump(log[-200:], f, ensure_ascii=False, indent=1)
        gh.put('downloads/web/publish-log.json', logp) if gh else None

        # ٦) كوميت واحد للمانيفست + الزيب + web-version.json
        if gh:
            gh.put(MANIFEST, os.path.join(root, MANIFEST))
            gh.put('index.html', os.path.join(root, 'index.html'))
            gh.put(BUNDLE[0], os.path.join(root, BUNDLE[0]))
            gh.put(BUNDLE[1], wpath)
            ok, head = gh.flush('%s: manifest + bundle %s %s' % (msg, ver, build_hash[:10]))
            if not ok:
                say('ABORT: رفع المانيفست/الزيب فشل')
                sys.exit(1)

            # تحقق من الفرع نفسه (مش من الكاش): التلاتة لازم يكونوا نفس الهاش
            root_av, _ = gh.read_branch_file(MANIFEST)
            root_build = json.loads(root_av)['build']
            r = gh.curl([gh.api + '/contents/%s?ref=%s' % (BUNDLE[0], BRANCH)])
            zurl = json.loads(r.stdout)['download_url']
            tmpz = os.path.join(tempfile.gettempdir(), 'verify-latest.zip')
            subprocess.run(['curl', '-sL', '-m', '300', '-o', tmpz, zurl], check=True)
            zip_build = json.loads(zipfile.ZipFile(tmpz).read(MANIFEST))['build']
            idx_branch, _ = gh.read_branch_file('index.html')
            m_db = re.search(r'<html\b[^>]*data-build="([^"]*)"', idx_branch or '')
            data_build = m_db.group(1) if m_db else ''
            wv_branch, _ = gh.read_branch_file(BUNDLE[1])
            wv_build = json.loads(wv_branch)['build']
            say('proof | root:', root_build)
            say('proof | zip :', zip_build)
            say('proof | web :', wv_build, '(len %d)' % len(wv_build))
            say('proof | html:', data_build)
            if not (root_build == zip_build == wv_build == data_build == build_hash and len(wv_build) == 40):
                say('ABORT: النشر فاشل — القيم مش مطابقة')
                sys.exit(1)
            say('done:', ver, build_hash, 'head', head[:10])
    finally:
        if lock and os.path.exists(lock):
            os.unlink(lock)


if __name__ == '__main__':
    main()
