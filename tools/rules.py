#!/usr/bin/env python3
"""DeviceLog automatic rules. Text scan only, well under a second.

Every rule is one pattern that repeats across screens. A rule has a mode:
  report  -> print the count, never fail (used until the count reaches zero)
  fail    -> add to the gate's error list and abort the publish

Usage:
  python3 tools/rules.py js/app.js            # human report
  python3 tools/rules.py js/app.js --json     # machine
  python3 tools/rules.py js/app.js --fail-on R1,R4   # gate mode
Exit code 1 only when a rule listed in --fail-on has hits.
"""
import json
import re
import sys

# ---------------------------------------------------------------- helpers
def code_lines(path):
    """Yield (lineno, line) skipping whole-line comments."""
    for n, line in enumerate(open(path, encoding='utf-8', errors='replace'), 1):
        s = line.lstrip()
        if s.startswith(('/*', '*', '//')):
            continue
        yield n, line


def lines_of(path):
    return list(code_lines(path))


def popstate_body(lines):
    """Text of the popstate listener body (approximate: up to 400 chars after it)."""
    for i, (n, line) in enumerate(lines):
        if 'addEventListener' in line and 'popstate' in line:
            return ' '.join(l for _, l in lines[i:i + 12])
    return ''


# ---------------------------------------------------------------- rules
def r1_native_dialogs(lines, _):
    """Native confirm/prompt/alert are blocked in the Android webview (v10.464):
    the button goes dead with no dialog and no message."""
    hits = []
    for n, line in lines:
        for name in ('confirm', 'prompt', 'alert'):
            if re.search(r'window\s*\.\s*' + name + r'\s*\(', line):
                hits.append((n, 'window.' + name))
            elif re.search(r'(?<![.\w$])' + name + r'\s*\(', line):
                hits.append((n, name + '()'))
    return hits


def r2_orphan_overlay(lines, _):
    """A layer the user can open must be closable by the hardware back button:
    every overlay that gets shown must have a popstate entry."""
    shown = {}
    hidden = set()
    for n, line in lines:
        for m in re.finditer(r"\$\('#([A-Za-z][\w-]*)'\)\.hidden\s*=\s*(true|false)", line):
            if m.group(2) == 'false':
                shown.setdefault(m.group(1), n)
            else:
                hidden.add(m.group(1))
    body = popstate_body(lines)
    handled = set(re.findall(r"#([A-Za-z][\w-]*)", body))
    # a layer is an element shown AND hidden; buttons are toggled the same way
    # but are not layers, and the codebase names every button btn*
    layers = {i for i in (set(shown) & hidden) if not i.startswith('btn')}
    return [(shown[i], '#' + i) for i in sorted(layers - handled)]


def r3_loading_says_saving(lines, _):
    """A loading container must not render the saving string: the user reads
    "saving" while the screen is actually still waiting."""
    hits = []
    for n, line in lines:
        if 'adm-loading' in line and re.search(r"T\('(\w*[Ss]av\w*)'\)", line):
            hits.append((n, re.search(r"T\('(\w+)'\)", line).group(1)))
    return hits


def r4_bare_confirm_timeout(lines, _):
    """A confirm promise must not be resolved by a bare timer: the sheet stays
    on screen while the action behind it has already given up."""
    hits = []
    for idx, (n, line) in enumerate(lines):
        if 'askYesNo(' not in line:
            continue
        for n2, l2 in lines[idx:idx + 6]:
            if 'setTimeout(' in l2 and re.search(r'\bres\b', l2):
                hits.append((n2, 'confirm promise resolved by a timer'))
                break
    return hits


def r5_duplicate_component(lines, _):
    """A component created at runtime owns one root id. The same root id built
    twice means two functions own the same piece of UI and overwrite each
    other's handlers."""
    seen = {}
    for n, line in lines:
        for m in re.finditer(r"\.id\s*=\s*'([\w-]+)'", line):
            seen.setdefault(m.group(1), []).append(n)
    return [(ns[1], '#' + i + ' built at ' + ','.join(map(str, ns)))
            for i, ns in sorted(seen.items()) if len(ns) > 1]



FIELDS = ['name', 'code', 'imei1', 'imei2', 'serial', 'storage', 'ram', 'colour', 'barcode']
DRAFT_WRITE = re.compile(r'\b(?:state\.draft|d|dd|dd2|draft)\s*\.\s*(' + '|'.join(FIELDS) + r')\s*=(?!=)')
DESTRUCTIVE = re.compile(r"(clearAll|clearProfiles|setItem\([^,]+,\s*'\[\]'\)|/admin/[a-z/]*(delete|clear|reset)|trashClear|corrClear|markTomb)")


def r6_field_provenance(lines, _):
    """Every value written into a draft field must record where it came from.
    A direct write leaves state.src[k] at its old value, and setDraftField then
    stamps an unlabelled value as 'read' (line-level default), so a value from
    earlier state passes as if the current read produced it."""
    hits = []
    for i, (n, line) in enumerate(lines):
        m = DRAFT_WRITE.search(line)
        if not m:
            continue
        rhs = line.split('=', 1)[1] if '=' in line else ''
        if re.match(r"\s*(''|\"\"|null)\s*[;}]", rhs):
            continue                      # clearing a field is not a value
        win = ' '.join(l for _, l in lines[max(0, i - 3):i + 4])
        if 'state.src' in win or re.search(r"setDraftField\(\s*['\"]" + m.group(1), win):
            continue
        hits.append((n, m.group(1) + ' written without a source'))
    return hits


def r7_default_read_stamp(lines, _):
    """A value with no explicit source must never be labelled 'read': that label
    is what makes an old value look like it came from the current pass."""
    return [(n, "unlabelled value stamped 'read'")
            for n, line in lines
            if re.search(r"state\.src\[\s*k\s*\]\s*=\s*'read'", line)
            and '!state.src[k]' in line]


def _handlers(lines):
    """Yield (start_lineno, body) for every addEventListener('click') block."""
    for i, (n, line) in enumerate(lines):
        if "addEventListener('click'" not in line and 'addEventListener("click"' not in line:
            continue
        depth, started, end = 0, False, None
        for j in range(i, min(i + 120, len(lines))):
            for ch in lines[j][1]:
                if ch == '{':
                    depth += 1
                    started = True
                elif ch == '}':
                    depth -= 1
            if started and depth <= 0:
                end = j
                break
        if end is None:
            continue
        yield n, ' '.join(l for _, l in lines[i:end + 1])


def r8_destructive_without_undo(lines, _):
    """A destructive click handler must offer an undo: the user who deletes by
    mistake has to get the thing back without a reload."""
    hits = []
    for n, body in _handlers(lines):
        if not DESTRUCTIVE.search(body):
            continue
        if "T('undo')" in body or 'trashPush' in body:
            continue
        hits.append((n, 'destructive handler with no undo'))
    return hits


ERR_MARK = re.compile(r"(admstat bad|adm-error|teamstate|teamOffline|admErrMsg|error-state|admerr|class=\"soon\")")


def r9_loading_without_error(lines, _):
    """A container that can render a loading placeholder must also be able to
    render a failure. Without that branch a failed load leaves the screen on
    "loading" for ever and the user cannot tell it from a slow network."""
    loading = {}
    for n, line in lines:
        if 'adm-loading' not in line:
            continue
        for cid in re.findall(r'id="([\w-]+)"', line):
            loading.setdefault(cid, []).append(n)
    hits = []
    for cid, ns in sorted(loading.items()):
        covered = any((('id="%s"' % cid) in l or ("#%s'" % cid) in l) and ERR_MARK.search(l)
                      for _, l in lines)
        if not covered:
            hits.append((ns[0], '#' + cid + ' loads but has no failure render'))
    return hits


NET_CALL = re.compile(r"(await\s+fetch\(|await\s+adminCall\(|await\s+syncNow\(|await\s+sendLogNow\(|new\s+XMLHttpRequest)")
EMPTY_CATCH = re.compile(r'catch\s*\(\s*e\s*\)\s*\{\s*\}')


def r10_silent_catch(lines, _):
    """A failed network call must leave a trace: a log line or a message. An
    empty catch makes a rejected request look like a successful one, and the
    screen keeps showing the old data as if it were current."""
    hits = []
    for i, (n, line) in enumerate(lines):
        if not EMPTY_CATCH.search(line):
            continue
        depth, start = 0, None
        for j in range(i, -1, -1):
            for ch in reversed(lines[j][1]):
                if ch == '}':
                    depth += 1
                elif ch == '{':
                    depth -= 1
                    if depth == 0 and 'try' in lines[j][1]:
                        start = j
                        break
            if start is not None:
                break
        if start is None or (i - start) > 25:
            continue
        body = ' '.join(l for _, l in lines[start:i + 1])
        if not NET_CALL.search(body):
            continue
        hits.append((n, 'network call swallowed by an empty catch'))
    return hits


ARRAY_VAR = re.compile(r"const\s+(\w+)\s*=\s*Array\.isArray\(")


def r11_empty_array_truthy(lines, _):
    """An array read from a server response must be checked by length, not by
    truthiness. An empty array is truthy, so a response that says "I accepted
    nothing" passes as success and the record stays queued with no message."""
    hits = []
    for i, (n, line) in enumerate(lines):
        m = ARRAY_VAR.search(line)
        if not m:
            continue
        var = m.group(1)
        for n2, l2 in lines[i + 1:i + 8]:
            if re.search(r'if\s*\(\s*' + var + r'\s*\)', l2):
                hits.append((n2, var + ' used as a bare truthy check'))
                break
    return hits


def r12_missing_i18n(lines, path, i18n_path=None):
    """Every key passed to T() must exist in the dictionary. A missing key is
    not a crash: T() falls back to the key itself, so the user reads
    "revTitle" where a title should be."""
    if not i18n_path:
        return [(-1, 'unmeasured: no --i18n file given')]
    txt = open(i18n_path, encoding='utf-8', errors='replace').read()
    try:
        i = txt.index('const AR = {')
        j = txt.index('const EN = {')
        k = txt.index('window.I18N = {')
    except ValueError:
        return [(-1, 'unmeasured: dictionary blocks not found in ' + i18n_path)]
    kv = re.compile(r"([A-Za-z_][\w]*)\s*:\s*('(?:[^'\\]|\\.)*'|\"(?:[^\"\\]|\\.)*\")")
    ar = {m.group(1) for m in kv.finditer(txt[i:j])}
    en = {m.group(1) for m in kv.finditer(txt[j:k])}
    hits = []
    seen = set()
    for n, line in lines:
        for m in re.finditer(r"\bT\(\s*(['\"])([^'\"\\]*)\1\s*[,)]", line):
            key = m.group(2)
            if key in ar or key in en or key in seen:
                continue
            seen.add(key)
            hits.append((n, 'T(\'' + key + '\') not in the dictionary'))
    return hits


def try_frames(lines):
    """For every line index, the index of the innermost `try {` block that
    contains it, or None. One forward pass over brace depth."""
    frames = []          # stack of (line_index, is_try)
    out = []
    for i, (n, line) in enumerate(lines):
        cur = None
        for k in range(len(frames) - 1, -1, -1):
            if frames[k][1]:
                cur = frames[k][0]
                break
        out.append(cur)
        opens = line.count('{')
        closes = line.count('}')
        for _ in range(opens):
            frames.append((i, 'try' in line))
        for _ in range(closes):
            if frames:
                frames.pop()
    return out


_FRAMES = {}


def _enclosing_try(lines, i, window=30):
    key = id(lines)
    if key not in _FRAMES:
        _FRAMES[key] = try_frames(lines)
    frames = _FRAMES[key]
    start = frames[i] if i < len(frames) else None
    if start is None or (i - start) > window:
        return None
    return start


def r13_i18n_placeholder(lines, path, i18n_path=None):
    """A T() call that passes variables must match the placeholders in the
    string. A mismatch shows the raw {token} to the user."""
    if not i18n_path:
        return [(-1, 'unmeasured: no --i18n file given')]
    txt = open(i18n_path, encoding='utf-8', errors='replace').read()
    try:
        i = txt.index('const AR = {')
        j = txt.index('const EN = {')
        k = txt.index('window.I18N = {')
    except ValueError:
        return [(-1, 'unmeasured: dictionary blocks not found')]
    kv = re.compile(r"([A-Za-z_][\w]*)\s*:\s*('(?:[^'\\]|\\.)*')")
    dic = {}
    for m in kv.finditer(txt[i:j]):
        dic.setdefault(m.group(1), m.group(2))
    for m in kv.finditer(txt[j:k]):
        dic.setdefault(m.group(1), m.group(2))
    src = ' '.join(l for _, l in lines)
    hits = []
    for m in re.finditer(r"\bT\(\s*'([A-Za-z_][\w]*)'\s*,\s*\{([^{}]*)\}", src):
        key, obj = m.group(1), m.group(2)
        val = dic.get(key)
        if not val:
            continue
        want = set(re.findall(r"\{(\w+)\}", val))
        have = set(re.findall(r"(\w+)\s*:", obj))
        if want - have:
            hits.append((-1, key + ' wants ' + ','.join(sorted(want - have))))
    return hits


def r14_json_parse_unguarded(lines, _):
    """JSON.parse throws on bad input. Outside a try it takes down the caller,
    so one corrupt stored value can stop a whole screen from painting."""
    hits = []
    for i, (n, line) in enumerate(lines):
        if 'JSON.parse(' not in line:
            continue
        if re.search(r'\btry\s*\{', line):
            continue
        if _enclosing_try(lines, i, 12) is not None:
            continue
        hits.append((n, 'JSON.parse outside a try'))
    return hits


def r15_db_write_swallowed(lines, _):
    """A database write whose only failure path is an empty catch. The record
    the user just saved is gone and nothing on screen says so. Only the
    unambiguous one-line form is counted: a try block that wraps a single
    write, on the same line as its catch."""
    hits = []
    for n, line in lines:
        if not EMPTY_CATCH.search(line):
            continue
        if 'try' not in line:
            continue
        if not re.search(r'await\s+DB\.(put|add|update|del|clearAll|putProfile)', line):
            continue
        hits.append((n, 'database write swallowed by an empty catch'))
    return hits


# Rules already at zero that block the publish: their fix is live and measured,
# so any new hit is a regression. Everything else stays report-only until its
# fix is published and measured on the live build.
DEFAULT_FAIL = {'R13', 'R14'}

# A gate that takes seconds gets turned off. A rule that cannot finish inside
# this budget fails itself.
RULE_BUDGET_MS = 1000


def r20_duplicate_function(lines, _):
    """Two function declarations with the same name in the same scope: the
    second wins for every call in that scope, so the first is dead code that
    still reads like the real implementation."""
    seen = {}
    for i, (n, line) in enumerate(lines):
        for m in re.finditer(r'\bfunction\s+([A-Za-z_$][\w$]*)\s*\(', line):
            seen.setdefault(m.group(1), []).append(n)
    return [(ns[1], 'function ' + name + ' declared at ' + ','.join(map(str, ns)))
            for name, ns in sorted(seen.items()) if len(ns) > 1]

RULES = [
    ('R1', 'native-dialogs', r1_native_dialogs),
    ('R2', 'orphan-overlay', r2_orphan_overlay),
    ('R3', 'loading-says-saving', r3_loading_says_saving),
    ('R4', 'bare-confirm-timeout', r4_bare_confirm_timeout),
    ('R5', 'duplicate-component', r5_duplicate_component),
    ('R6', 'field-provenance', r6_field_provenance),
    ('R7', 'default-read-stamp', r7_default_read_stamp),
    ('R8', 'destructive-no-undo', r8_destructive_without_undo),
    ('R9', 'loading-without-error', r9_loading_without_error),
    ('R10', 'silent-catch', r10_silent_catch),
    ('R11', 'empty-array-truthy', r11_empty_array_truthy),
    ('R12', 'missing-i18n', r12_missing_i18n),
    ('R13', 'i18n-placeholder', r13_i18n_placeholder),
    ('R14', 'json-parse-unguarded', r14_json_parse_unguarded),
    ('R15', 'db-write-swallowed', r15_db_write_swallowed),
    ('R20', 'duplicate-function', r20_duplicate_function),
]


def main(argv):
    if len(argv) < 2:
        print('usage: rules.py <bundle.js> [--json] [--fail-on R1,R4] [--i18n js/i18n.js]')
        return 2
    path = argv[1]
    as_json = '--json' in argv
    i18n_path = argv[argv.index('--i18n') + 1] if '--i18n' in argv else None
    report_only = set()
    if '--report-on' in argv:
        report_only = {x.strip().upper() for x in argv[argv.index('--report-on') + 1].split(',') if x.strip()}
    fail_on = set()
    if '--fail-on' in argv:
        fail_on = {x.strip().upper() for x in argv[argv.index('--fail-on') + 1].split(',') if x.strip()}
    lines = lines_of(path)
    out = []
    import time
    for rid, name, fn in RULES:
        t0 = time.perf_counter()
        hits = fn(lines, path, i18n_path) if rid in ('R12', 'R13') else fn(lines, path)
        ms = (time.perf_counter() - t0) * 1000
        slow = ms > RULE_BUDGET_MS
        if slow:
            hits = list(hits) + [(-1, 'rule took %d ms (budget %d ms)' % (ms, RULE_BUDGET_MS))]
        out.append({'id': rid, 'rule': name, 'count': len(hits), 'ms': round(ms, 1),
                    'mode': ('report' if rid in report_only
                             else 'fail' if (rid in DEFAULT_FAIL or rid in fail_on or slow)
                             else 'report'),
                    'hits': [{'line': n, 'what': w} for n, w in hits[:40]]})
    if as_json:
        print(json.dumps({'file': path, 'rules': out}, ensure_ascii=False))
    else:
        for r in out:
            print('%-3s %-22s %4d  %5.1fms  %s' % (r['id'], r['rule'], r['count'], r['ms'], r['mode']))
            for h in r['hits'][:6]:
                print('      line %-6d %s' % (h['line'], h['what']))
    bad = [r for r in out if r['mode'] == 'fail' and r['count']]
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main(sys.argv))
