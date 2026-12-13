"""House listing grader: one row per home in, one score per home out.

Run:  python3 -I grader.py
Reads sold.csv (closed sales = the comps, and the test set) and listings.csv
(homes for sale), plus Zillow's ZIP home-value index for time and location
adjustment. Writes out/*.json for the results page and prints a summary.
"""
import csv, json, math, statistics as st, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
BT = os.path.join(HERE, '..', 'bt')
OUT = os.path.join(HERE, 'out'); os.makedirs(OUT, exist_ok=True)

# ---------- buyer settings (from the guide) ----------
RATE, DOWN, YEARS = 0.06, 0.20, 30
TAX_RATE, INS_YR = 0.011, 2400  # property tax ~1.1%, insurance $200/mo
def monthly_cost(price, hoa=0):
    r = RATE / 12; n = YEARS * 12
    pi = price * (1 - DOWN) * r / (1 - (1 + r) ** -n)
    return pi + price * TAX_RATE / 12 + INS_YR / 12 + hoa

# ---------- data ----------
def num(v):
    try: return float(v) if v not in ('', None) else None
    except ValueError: return None

def load(path):
    rows = []
    for r in csv.DictReader(open(path)):
        for k in ('beds', 'baths', 'sqft', 'lot', 'built', 'list', 'sold', 'price', 'dom', 'cuts'):
            if k in r: r[k] = num(r[k])
        rows.append(r)
    return rows

sold = load(os.path.join(HERE, 'sold.csv'))
listings = load(os.path.join(HERE, 'listings.csv'))
for i, r in enumerate(sold): r['id'] = f's{i}'
for i, r in enumerate(listings): r['id'] = f'l{i}'

# Zillow ZHVI (single-family, middle tier) by ZIP, monthly
zh = {}; months = []
with open(os.path.join(BT, 'data', 'zhvi_sfr.csv')) as f:
    rd = csv.reader(f); head = next(rd)
    mcols = [i for i, h in enumerate(head) if h[:2] == '20']
    months = [head[i][:7] for i in mcols]
    for row in rd:
        if row[head.index('CountyName')] != 'Orange County' or row[head.index('State')] != 'CA': continue
        zh[row[head.index('RegionName')].zfill(5)] = [num(row[i]) for i in mcols]
LAST = max(i for i in range(len(months)) if any(v[i] for v in zh.values()))

def zval(z, ym):
    s = zh.get(z)
    if not s: return None
    i = months.index(ym) if ym in months else LAST
    i = min(i, LAST)
    while i > 0 and s[i] is None: i -= 1
    return s[i]

area = {r['zip']: r for r in json.load(open(os.path.join(BT, 'out', 'zips_now.json')))['rows']}

def group(t):  # what counts as "the same kind of home"
    return {'SFR': 'house', 'TH': 'attached', 'CONDO': 'attached'}.get(t, t)

def ym(r):
    d = r.get('date') or ''
    return d[:7] if d else '2026-04'   # undated 2026 sales: mid-period

# ---------- 1. what is it worth? (sold comps) ----------
def value(subject, pool, size_adjust=True, cross_zip=True, when=None):
    """Median of comparable sales, each adjusted to the subject's ZIP, month and size."""
    when = when or (ym(subject) if subject.get('sold') else months[LAST][:7])
    g, s_sqft = group(subject['type']), subject['sqft']
    cands = []
    for c in pool:
        if c['id'] == subject['id'] or group(c['type']) != g or not c['sqft'] or not c['sold']: continue
        if g == 'MH': continue
        ratio = c['sqft'] / s_sqft
        if not 0.65 <= ratio <= 1.5: continue
        if subject.get('beds') and c.get('beds') and abs(subject['beds'] - c['beds']) > 1: continue
        same_zip, same_city = c['zip'] == subject['zip'], c['city'] == subject['city']
        if not cross_zip and not same_zip: continue
        zs, zc = zval(subject['zip'], when), zval(c['zip'], ym(c))
        if not (zs and zc):
            continue
        # one factor moves the comp to the subject's ZIP *and* month
        price = c['sold'] * zs / zc
        price *= (s_sqft / c['sqft']) ** (0.7 if size_adjust else 1.0)
        dist = (0 if same_zip else 1 if same_city else 2) + abs(math.log(ratio)) * 4
        if subject.get('beds') and c.get('beds'): dist += abs(subject['beds'] - c['beds']) * 0.3
        cands.append((dist, price, c))
    cands.sort(key=lambda t: t[0])
    near = [t for t in cands if t[0] < 2]
    use = (near if len(near) >= 3 else cands)[:6]
    if not use: return None
    prices = [t[1] for t in use]
    v = st.median(prices)
    q = sorted(prices)
    spread = (q[-1] - q[0]) / v if len(q) > 1 else 1
    conf = 'high' if len(use) >= 4 and spread <= 0.25 and use[0][0] < 1.5 else 'medium' if len(use) >= 3 else 'low'
    return {'value': v, 'n': len(use), 'spread': spread, 'conf': conf,
            'comps': [f"{t[2]['addr']} ({t[2]['city']}) ${t[2]['sold']/1e6:.2f}M" for t in use[:3]]}

# ---------- 2. the six parts of the house score ----------
def part_price(ask, v):
    if not v: return None, 'No sold homes alike enough to price it'
    x = (v - ask) / v * 100
    # tuned by the test: estimates miss by ~9%, so full marks need a gap bigger than that
    s = 60 + 3 * x if x >= 0 else 60 + 5 * x
    s = max(0, min(100, s))
    word = f"asking {abs(x):.0f}% {'under' if x >= 0 else 'over'} what similar homes sold for"
    return s, word

def part_lot(r):
    if r['type'] != 'SFR': return 15, 'No yard of your own (attached or park home)'
    if not r.get('lot'): return None, 'Lot size not listed'
    free = r['lot'] - r['sqft'] * 0.9   # rough footprint: house + garage share
    s = 100 if free >= 4000 else 85 if free >= 3000 else 65 if free >= 2000 else 40 if free >= 1200 else 15
    return s, f"{r['lot']:,.0f} sq ft lot, about {max(0, free):,.0f} sq ft open: " + (
        'room for a backyard ADU' if free >= 2000 else 'tight for an ADU' if free >= 1200 else 'no room for an ADU')

def part_bones(r):
    b = r.get('built')
    if r['type'] == 'MH': return 10, 'Manufactured home: loses value like a car'
    if not b: return None, 'Year built not listed'
    s = 85 if b >= 2000 else 75 if b >= 1980 else 62 if b >= 1960 else 52 if b >= 1945 else 35
    note = f'built {b:.0f}'
    if b < 1978: note += ' (test for lead and asbestos)'
    if r.get('beds') and r.get('baths') and r['baths'] < r['beds'] / 2:
        s -= 8; note += f", only {r['baths']:g} bath for {r['beds']:.0f} beds"
    return s, note

def part_hazards(r):
    return None, 'Fire and flood maps not checked (needs the exact address in FEMA and CAL FIRE maps)'

def part_resale(r):
    t, b = r['type'], r.get('beds')
    s = {'SFR': 80, 'TH': 55, 'CONDO': 45, 'MH': 10}.get(t, 50)
    notes = {'SFR': 'detached house', 'TH': 'townhouse', 'CONDO': 'condo', 'MH': 'manufactured home on leased land'}[t]
    if b:
        if 3 <= b <= 4: s += 10; notes += f', {b:.0f} beds (what most buyers want)'
        elif b >= 6: s -= 25; notes += f', {b:.0f} beds (fewer buyers)'
        elif b <= 2: s -= 10; notes += f', {b:.0f} beds'
    if r.get('baths') == 1: s -= 10; notes += ', 1 bath'
    return max(0, min(100, s)), notes

# no budget given, so monthly cost is shown, not scored
WEIGHTS = {'price': .30, 'lot': .20, 'bones': .15, 'hazards': .10, 'resale': .10}
LADDER = [(85, 'Excellent'), (70, 'Good'), (55, 'Fair'), (40, 'Weak'), (0, 'Avoid')]

def grade(r, ask, pool, when=None):
    v = value(r, pool, when=when)
    parts = {
        'price': part_price(ask, v['value'] if v else None),
        'lot': part_lot(r), 'bones': part_bones(r),
        'hazards': part_hazards(r), 'resale': part_resale(r)}
    too_cheap = bool(v and ask < v['value'] * 0.80)
    if too_cheap:   # found by testing: a 20%+ 'discount' is almost always a hidden reason
        parts['price'] = (60, parts['price'][1] + ', too cheap to trust: check if it is really a detached house, '
                          'on owned land, not 55+, and not badly damaged')
    have = {k: p for k, p in parts.items() if p[0] is not None}
    wsum = sum(WEIGHTS[k] for k in have)
    score = sum(WEIGHTS[k] * p[0] for k, p in have.items()) / wsum
    capped = False
    if v and ask > v['value'] * 1.15:          # far over value: walk-away rule
        score = min(score, 39); capped = True
    if r['type'] == 'MH': score = min(score, 39); capped = True
    score = round(score)
    label = next(l for t, l in LADDER if score >= t)
    out = {
        'id': r['id'], 'address': r['addr'], 'city': r['city'], 'zip': r['zip'],
        'type': {'SFR': 'House', 'TH': 'Townhouse', 'CONDO': 'Condo', 'MH': 'Manufactured'}[r['type']],
        'beds': r.get('beds'), 'baths': r.get('baths'), 'sqft': r.get('sqft'), 'lot': r.get('lot'), 'built': r.get('built'),
        'asking': ask, 'value': round(v['value'], -3) if v else None,
        'value_conf': v['conf'] if v else 'none', 'comps_used': v['n'] if v else 0,
        'offer': round(min(v['value'], ask) * 0.97, -3) if v else None,
        'walk_away': round(v['value'] * 1.02, -3) if v else None,
        'score': round(score), 'label': label, 'capped': capped, 'too_cheap': too_cheap,
        'monthly': round(monthly_cost(ask), -1),
        'data_pct': round(wsum / sum(WEIGHTS.values()) * 100),
        'area_score': area.get(r['zip'], {}).get('score_proposed'),
    }
    for k, p in parts.items():
        out[f'p_{k}'] = None if p[0] is None else round(p[0])
        out[f'why_{k}'] = p[1]
    out['reasons'] = '; '.join(p[1] for k, p in parts.items() if p[0] is not None and k in ('price', 'lot', 'bones'))
    if r.get('note'): out['reasons'] = r['note'] + '; ' + out['reasons']
    return out

# ---------- run: current listings ----------
graded = [grade(r, r['price'], sold) for r in listings]
graded.sort(key=lambda g: -g['score'])

# ---------- the test: value each sold home without its own sale ----------
def test(size_adjust, cross_zip, label):
    errs = []
    for r in sold:
        if not r['sqft'] or r['type'] not in ('SFR', 'TH', 'CONDO'): continue
        v = value(r, sold, size_adjust=size_adjust, cross_zip=cross_zip)
        if not v: continue
        errs.append((v['value'] - r['sold']) / r['sold'] * 100)
    a = [abs(e) for e in errs]
    return {'method': label, 'homes_priced': len(errs), 'of': sum(1 for r in sold if r['sqft']),
            'median_error_pct': round(st.median(a), 1),
            'within_5_pct': round(100 * sum(x <= 5 for x in a) / len(a)),
            'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a)),
            'within_20_pct': round(100 * sum(x <= 20 for x in a) / len(a)),
            'bias_pct': round(st.median(errs), 1)}

def zillow_only():
    errs = []
    for r in sold:
        if r['type'] != 'SFR' or not r['sqft']: continue
        z = zval(r['zip'], ym(r))
        if z: errs.append((z - r['sold']) / r['sold'] * 100)
    a = [abs(e) for e in errs]
    return {'method': "Zillow's typical home value for the ZIP", 'homes_priced': len(errs), 'of': sum(1 for r in sold if r['sqft']),
            'median_error_pct': round(st.median(a), 1),
            'within_5_pct': round(100 * sum(x <= 5 for x in a) / len(a)),
            'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a)),
            'within_20_pct': round(100 * sum(x <= 20 for x in a) / len(a)),
            'bias_pct': round(st.median(errs), 1)}

methods = [
    zillow_only(),
    test(False, False, 'Spec as written: same-ZIP sales, price per sq ft'),
    test(True, False, 'Plus size adjustment (bigger homes cost less per sq ft)'),
    test(True, True, 'Plus nearby ZIPs, adjusted by Zillow index (the grader now)'),
]

# per-home test rows, and the sale-vs-asking check
test_rows = []
for r in sold:
    if not r['sqft'] or r['type'] not in ('SFR', 'TH', 'CONDO'): continue
    v = value(r, sold)
    if not v: continue
    row = {'address': r['addr'], 'city': r['city'], 'zip': r['zip'], 'beds': r.get('beds'), 'sqft': r['sqft'],
           'sold_price': r['sold'], 'estimate': round(v['value'], -3),
           'error_pct': round((v['value'] - r['sold']) / r['sold'] * 100, 1),
           'confidence': v['conf'], 'comps_used': v['n'], 'sale_date': r.get('date') or None,
           'asking': r.get('list'),
           'grader_call': None, 'what_happened': None}
    if r.get('list'):
        gap = (v['value'] - r['list']) / v['value'] * 100
        row['grader_call'] = 'Underpriced' if gap >= 3 else 'Overpriced' if gap <= -3 else 'About right'
        d = (r['sold'] - r['list']) / r['list'] * 100
        row['what_happened'] = f"sold {abs(d):.0f}% {'over' if d > 0 else 'under'} asking" if abs(d) >= 0.5 else 'sold at asking'
        row['sold_vs_ask_pct'] = round(d, 1)
        g = grade(r, r['list'], sold)
        row['score_at_listing'] = g['score']; row['label_at_listing'] = g['label']
    test_rows.append(row)

by_conf = {}
for c in ('high', 'medium', 'low'):
    a = [abs(t['error_pct']) for t in test_rows if t['confidence'] == c]
    if a: by_conf[c] = {'confidence': c, 'homes': len(a), 'median_error_pct': round(st.median(a), 1),
                        'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a))}

def meta(src):
    return [{'label': 'grader.py', 'value': open(__file__).read(), 'type': 'code', 'lang': 'python'},
            {'label': 'Input', 'value': src}]
SRC = ('117 Orange County homes sold Jan–Sep 2026 and 43 listings, collected from public listing pages '
       'via web search on 2026-12-13; Zillow ZHVI single-family by ZIP (to Oct 2026).')
json.dump({'rows': graded, 'meta': meta(SRC)}, open(os.path.join(OUT, 'listings_graded.json'), 'w'), indent=1)
json.dump({'rows': test_rows, 'meta': meta(SRC)}, open(os.path.join(OUT, 'sold_test.json'), 'w'), indent=1)
json.dump({'rows': methods + [], 'meta': meta(SRC)}, open(os.path.join(OUT, 'methods.json'), 'w'), indent=1)
json.dump({'rows': list(by_conf.values()), 'meta': meta(SRC)}, open(os.path.join(OUT, 'by_conf.json'), 'w'), indent=1)

print('ZHVI last month', months[LAST])
for m in methods: print(m)
for c in by_conf.values(): print(c)
print()
for g in graded: print(f"{g['score']:>3} {g['label']:<9} ${g['asking']/1e6:.2f}M est {('$%.2fM' % (g['value']/1e6)) if g['value'] else '  —  '} {g['value_conf']:<6} {g['address']}, {g['city']}")
print()
for t in test_rows:
    if t['asking']: print(t['address'], t['grader_call'], '|', t['what_happened'], '| score', t['score_at_listing'], t['label_at_listing'])
