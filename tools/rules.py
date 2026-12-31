#!/usr/bin/env python3
"""CI rule check for DeviceLog builds.
R1 (main, 31 Dec 2026 10:34): native dialogs must be ZERO in the build.
Native confirm/prompt/alert are blocked in the Android webview
(v10.464 comment in the bundle: the button goes dead with no message).
Line-based: comment-only lines are skipped, everything else is counted."""
import json, re, sys

def code_lines(path):
    for n, line in enumerate(open(path, encoding='utf-8', errors='replace'), 1):
        s = line.lstrip()
        if s.startswith('/*') or s.startswith('*') or s.startswith('//'):
            continue
        yield n, line

f = sys.argv[1]
hits = {k: [] for k in ('window_confirm', 'bare_confirm', 'window_prompt', 'bare_prompt',
                        'window_alert', 'bare_alert')}
for n, line in code_lines(f):
    for name in ('confirm', 'prompt', 'alert'):
        w = len(re.findall(r'window\s*\.\s*' + name + r'\s*\(', line))
        b = len(re.findall(r'(?<![.\w$])' + name + r'\s*\(', line))
        if w: hits['window_' + name] += [n] * w
        if b: hits['bare_' + name] += [n] * b
counts = {k: len(v) for k, v in hits.items()}
total = sum(counts.values())
print(json.dumps({"file": f.split('/')[-1], **counts, "total_native_dialogs": total,
                  "R1": "PASS" if total == 0 else "FAIL",
                  "lines": {k: v for k, v in hits.items() if v}}, ensure_ascii=False))
sys.exit(0 if total == 0 else 1)
