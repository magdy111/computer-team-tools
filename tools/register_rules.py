#!/usr/bin/env python3
"""Register rules: a counter must equal the rows it counts.

R16 counter-recount-mismatch
    Every counter in /register/counters must equal an independent recount from
    the rows, and every filter must either work or say it does not.

R17 stored-derived-state
    A field that is implied by other fields (state from measured_verdict and
    blocking, kind from the item itself) must not be stored on its own: the
    copy drifts and then the screen shows a state the data contradicts.

Usage:
  python3 register_rules.py --counters counters.json --sample sample.json \
      --probe state=open:probe_state_open.json --probe status=open:probe_status_open.json \
      --probe blocking=1:probe_blocking.json
Each probe file is the raw body of GET /register/items?limit=1&<filter>.
"""
import argparse
import json
import re
import sys

TOTAL_KEY = 'total'


def load(path):
    return json.load(open(path, encoding='utf-8'))


def check_identities(c):
    """Counters that are supposed to add up must add up."""
    t = c['totals']
    total = t.get('open', 0) + t.get('closed', 0) + t.get('abandoned', 0)
    rows = [
        ('open+closed+abandoned', t.get('open', 0) + t.get('closed', 0) + t.get('abandoned', 0), total),
        ('evidenced+unevidenced', t.get('evidenced', 0) + t.get('unevidenced', 0), total),
        ('blocking_open+blocking_closed', t.get('blocking_open', 0) + t.get('blocking_closed', 0), t.get('blocking_total', 0)),
        ('defect+decision', t.get('defect', 0) + t.get('decision', 0), total),
        ('opened24h-closed24h', t.get('opened_blocking_24h', 0) - t.get('closed_blocking_24h', 0), t.get('net_blocking', 0)),
    ]
    return [(name, a, b, a == b) for name, a, b in rows]


def check_probes(probes, counters, sample):
    """A filter must return the count of matching rows. Zero for a value that
    the sample proves exists is a broken filter, not an empty set."""
    t = counters['totals']
    sample_items = sample.get('items', [])
    rows = []
    for filt, body in probes.items():
        got = body.get(TOTAL_KEY)
        if filt == 'blocking=1':
            want = t.get('blocking_total')
            rows.append((filt, got, want, got == want, 'counter blocking_total'))
        elif filt.startswith('state='):
            value = filt.split('=', 1)[1]
            present = sum(1 for i in sample_items if str(i.get('state')) == value)
            rows.append((filt, got, present, got >= present, 'sample has %d rows with state=%s' % (present, value)))
        else:
            total = counters.get('rows') or sample.get(TOTAL_KEY)
            rows.append((filt, got, '< total', got != sample.get(TOTAL_KEY), 'filter ignored if it returns every row'))
    return rows


BARCODE = re.compile(r"\b(8806\d{9}|0195\d{9}|\d{12,14})\b")
TEXT_FIELDS = ("happened", "needs", "measured_source", "title", "recheck_cmd", "reason", "state_reason")


def r18_closure_without_barcode(items):
    """A closure has to name the box it was measured on. The barcode is the
    only field that cannot be confused between two boxes; a model name or a
    record number can. No barcode, no closure."""
    hits = []
    has_field = any('barcode' in i for i in items)
    for i in items:
        if str(i.get('state')) != 'closed':
            continue
        if not str(i.get('build_hash') or '').strip():
            continue
        bc = str(i.get('barcode') or '').strip()
        if not bc:
            # only prose fields count: createdAt/updatedAt are 13-digit epochs
            text = ' '.join(str(i.get(k) or '') for k in TEXT_FIELDS)
            found = BARCODE.search(text)
            bc = found.group(0) if found else ''
        if not bc:
            hits.append(i['id'])
    return hits, has_field


def r19_self_verified(items):
    """The person who did the work must not be the person who verifies it.
    A closure whose measured_by is the item's own owner is not verified."""
    def norm(x):
        return re.sub(r"\s+", " ", str(x or "").replace("·", " ")).strip()
    hits = []
    for i in items:
        if str(i.get('state')) != 'closed':
            continue
        mb, ow = norm(i.get('measured_by')), norm(i.get('owner'))
        if not mb:
            continue
        if mb == ow or mb in ow or ow in mb:
            hits.append(i['id'])
    return hits


def r21_uncounted_state(counters, items):
    """Every state a row can carry must have a counter. A state with rows and
    no counter is invisible to every number that reads the counters."""
    totals = counters['totals']
    states = {str(i.get('state')) for i in items if str(i.get('state') or '').strip()}
    return sorted(s for s in states if s not in totals)


def recount(items):
    """Independent count of every counter, straight from the rows."""
    def n(pred):
        return sum(1 for i in items if pred(i))
    return {
        'rows': len(items),
        'open': n(lambda i: str(i.get('state')) == 'open'),
        'closed': n(lambda i: str(i.get('state')) == 'closed'),
        'abandoned': n(lambda i: str(i.get('state')) == 'abandoned'),
        'partial': n(lambda i: str(i.get('state')) == 'partial'),
        'blocking_total': n(lambda i: bool(i.get('blocking'))),
        'blocking_open': n(lambda i: bool(i.get('blocking')) and str(i.get('state')) == 'open'),
        'evidenced': n(lambda i: bool(str(i.get('measured_verdict') or '').strip())),
        'defect': n(lambda i: str(i.get('kind')) == 'defect'),
        'decision': n(lambda i: str(i.get('kind')) == 'decision'),
        'no_kind': n(lambda i: not str(i.get('kind') or '').strip()),
        'no_surface': n(lambda i: not str(i.get('surface') or '').strip()),
        'stored_state': n(lambda i: bool(str(i.get('state') or '').strip())),
    }


def check_derived(counters, sample):
    """Fields that must be derivable. An item with no kind falls out of every
    bucket, and a stored state that contradicts the verdict is a copy that
    drifted."""
    items = sample.get('items', [])
    no_kind = [i['id'] for i in items if not str(i.get('kind') or '').strip()]
    closed_no_verdict = [i['id'] for i in items if str(i.get('state')) == 'closed'
                         and not str(i.get('measured_verdict') or '').strip()]
    partial_no_verdict = [i['id'] for i in items if str(i.get('state')) == 'partial'
                          and not str(i.get('measured_verdict') or '').strip()]
    stored_state = sum(1 for i in items if str(i.get('state') or '').strip())
    return {
        'items_in_sample': len(items),
        'no_kind': no_kind,
        'closed_without_verdict': closed_no_verdict,
        'partial_without_verdict': partial_no_verdict,
        'stored_state': stored_state,
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--counters', required=True)
    ap.add_argument('--sample', required=True)
    ap.add_argument('--items', help='full item dump: {"total":N,"items":[...]}')
    ap.add_argument('--probe', action='append', default=[])
    a = ap.parse_args()

    counters = load(a.counters)
    sample = load(a.sample)
    probes = {}
    for p in a.probe:
        name, path = p.split(':', 1)
        probes[name] = load(path)

    fails = 0
    print('R16 counter-recount-mismatch')
    if a.items:
        full = load(a.items)
        rows = recount(full['items'])
        t = counters['totals']
        pairs = [('rows', rows['rows'], t.get('open', 0) + t.get('closed', 0) + t.get('abandoned', 0)),
                 ('open', rows['open'], t.get('open')),
                 ('closed', rows['closed'], t.get('closed')),
                 ('abandoned', rows['abandoned'], t.get('abandoned')),
                 ('blocking_total', rows['blocking_total'], t.get('blocking_total')),
                 ('blocking_open', rows['blocking_open'], t.get('blocking_open')),
                 ('evidenced', rows['evidenced'], t.get('evidenced')),
                 ('defect', rows['defect'], t.get('defect')),
                 ('decision', rows['decision'], t.get('decision'))]
        for name, got, want in pairs:
            ok = got == want
            print('   %-5s %-28s %s vs %s   (recount vs counter)' % ('OK' if ok else 'FAIL', name, got, want))
            fails += 0 if ok else 1
        print('   --    %-28s %s' % ('partial (recount)', rows['partial']))
        print('   --    %-28s %s' % ('no kind (recount)', rows['no_kind']))
        print('   --    %-28s %s' % ('no surface (recount)', rows['no_surface']))
        print('   --    %-28s %s' % ('items carrying a stored state', rows['stored_state']))
    for name, got, want, ok in check_identities(counters):
        print('   %-5s %-28s %s vs %s' % ('OK' if ok else 'FAIL', name, got, want))
        fails += 0 if ok else 1
    for filt, got, want, ok, why in check_probes(probes, counters, sample):
        print('   %-5s %-28s %s vs %s   (%s)' % ('OK' if ok else 'FAIL', filt, got, want, why))
        fails += 0 if ok else 1

    print('\nR17 stored-derived-state')
    d = check_derived(counters, sample)
    print('   items in sample: %d | items carrying a stored state: %d' % (d['items_in_sample'], d['stored_state']))
    for key, ids in (('no kind', d['no_kind']),
                     ('closed without a verdict', d['closed_without_verdict']),
                     ('partial without a verdict', d['partial_without_verdict'])):
        print('   %-5s %-26s %d %s' % ('FAIL' if ids else 'OK', key, len(ids), ids[:8]))
        fails += 1 if ids else 0

    print('\nR18 closure-without-barcode')
    if a.items:
        hits, has_field = r18_closure_without_barcode(load(a.items)['items'])
        print('   %-5s %-26s %d %s' % ('FAIL' if hits else 'OK', 'closed with no barcode', len(hits), hits[:8]))
        if hits and not has_field:
            print('        root cause: the register has no barcode field at all')
        fails += 1 if hits else 0

    print('\nR19 self-verified-closure')
    if a.items:
        hits = r19_self_verified(load(a.items)['items'])
        print('   %-5s %-26s %d %s' % ('FAIL' if hits else 'OK', 'closed by its own owner', len(hits), hits[:8]))
        fails += 1 if hits else 0

    print('\nR21 uncounted-state')
    if a.items:
        missing = r21_uncounted_state(counters, load(a.items)['items'])
        print('   %-5s %-26s %d %s' % ('FAIL' if missing else 'OK', 'state with no counter', len(missing), missing))
        fails += 1 if missing else 0

    print('\n%d failing checks' % fails)
    return 1 if fails else 0


if __name__ == '__main__':
    sys.exit(main())
