"""House grader, version 2: Redfin MLS downloads in, one score per home out.

Run:  python3 -I grader2.py
Inputs (data/): Redfin CSVs — homes for sale and homes sold. Zillow ZHVI by ZIP
(data/zhvi_sfr.csv) moves an older sale's price to today's market.
Outputs (out/): listings.json (every listing graded), test.json (each sold home
priced from earlier sales only), methods.json (pricing methods compared).
"""
import csv, glob, json, math, os, re, statistics as st
from datetime import date, datetime

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out'); os.makedirs(OUT, exist_ok=True)
TODAY = date.fromisoformat(os.environ['AS_OF_DATE']) if os.environ.get('AS_OF_DATE') else date.today()

def num(v):
    try: return float(str(v).replace(',', '')) if v not in ('', None) else None
    except ValueError: return None

def parse_date(s):
    try: return datetime.strptime(s, '%B-%d-%Y').date()
    except (ValueError, TypeError): return None

def norm_addr(addr, city):
    return (re.sub(r'[^a-z0-9]+', '', (addr or '').lower()), re.sub(r'[^a-z0-9]+', '', (city or '').lower()))

URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
def load():
    sold, active, sources = [], [], set()
    files = sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv'))) + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv')))
    for f in files:
        src = 'redfin' if os.sep + 'redfin' + os.sep in f else 'rentcast'
        sources.add(src)
        for r in csv.DictReader(open(f)):
            if not r.get('ADDRESS'): continue
            h = {'addr': r['ADDRESS'], 'city': r['CITY'], 'zip': r['ZIP OR POSTAL CODE'][:5],
                 'type': 'TH' if r['PROPERTY TYPE'] == 'Townhouse' else 'SFR' if r['PROPERTY TYPE'] == 'Single Family Residential' else 'OTHER',
                 'beds': num(r['BEDS']), 'baths': num(r['BATHS']), 'sqft': num(r['SQUARE FEET']),
                 'lot': num(r['LOT SIZE']), 'built': num(r['YEAR BUILT']), 'price': num(r['PRICE']),
                 'dom': num(r['DAYS ON MARKET']), 'hoa': num(r['HOA/MONTH']), 'status': r['STATUS'],
                 'url': r.get(URLCOL, ''), 'lat': num(r['LATITUDE']), 'lon': num(r['LONGITUDE']),
                 'kind': r['SALE TYPE'], 'date': parse_date(r['SOLD DATE']), 'source': src}
            if h['kind'] == 'PAST SALE':
                if h['date'] and h['sqft'] and h['price']: sold.append(h)   # undated sales: when is unknown, so unusable
            elif h['kind'] == 'MLS Listing':
                active.append(h)    # new-construction "plans" are not homes yet
    seen, uniq = set(), []
    for h in active:
        k = norm_addr(h['addr'], h['city'])
        if k in seen or (h['url'] and h['url'] in seen): continue
        seen.add(k)
        if h['url']: seen.add(h['url'])
        uniq.append(h)
    seen_s, us = set(), []    # deduplicate overlapping downloads across sources
    for h in sold:
        k = (*norm_addr(h['addr'], h['city']), h['date'])
        if k in seen_s: continue
        seen_s.add(k); us.append(h)
    sold = us
    for i, h in enumerate(sold): h['id'] = f's{i}'
    for i, h in enumerate(uniq): h['id'] = f'l{i}'
    return sold, uniq, sorted(sources)

sold, active, SOURCES = load()
TAGS = json.load(open(os.path.join(HERE, 'geo', 'tags.json')))   # tools/hazards.py, tools/roads.py
for h in sold + active: h['tags'] = TAGS.get(h['url'] or h['addr'], {})

# Zillow ZHVI by ZIP, monthly — to move a sale's price to another month
zh, months = {}, []
with open(os.path.join(HERE, 'data', 'zhvi_sfr.csv')) as f:
    rd = csv.reader(f); head = next(rd)
    mc = [i for i, h in enumerate(head) if h[:2] == '20']; months = [head[i][:7] for i in mc]
    for row in rd:
        if row[head.index('CountyName')] == 'Orange County' and row[head.index('State')] == 'CA':
            zh[row[head.index('RegionName')].zfill(5)] = [num(row[i]) for i in mc]
LAST = max(i for i in range(len(months)) if any(v[i] for v in zh.values()))
def index_at(z, d):
    s = zh.get(z) or zh['92708']
    ym = d.strftime('%Y-%m'); i = min(months.index(ym) if ym in months else LAST, LAST)
    while s[i] is None and i > 0: i -= 1
    return s[i]

def miles(a, b):
    dl = math.radians(b['lat'] - a['lat']); dn = math.radians(b['lon'] - a['lon'])
    x = math.sin(dl / 2) ** 2 + math.cos(math.radians(a['lat'])) * math.cos(math.radians(b['lat'])) * math.sin(dn / 2) ** 2
    return 3958.8 * 2 * math.asin(math.sqrt(x))

# ---------- what is it worth ----------
BUSY_FT, BUSY_ADJ = 300, 0.98   # measured: within 300 ft of a major road, sold ~2% under neighbours (see test)
def busy(h): return h['tags'].get('busy_ft', 9e9) <= BUSY_FT
def value(s, pool, when, method='v2', road=True):
    """method 'spec': same ZIP, last 6 months, median $/sqft x sqft (the spec as first written).
       method 'v2': nearest similar sales (distance, size, lot, beds, type), each moved to the
       subject's size and month, median of up to 8."""
    cands = []
    for c in pool:
        if c['id'] == s.get('id') or c['date'] >= when or c['type'] != s['type']: continue
        age = (when - c['date']).days
        if method == 'spec':
            if c['zip'] != s['zip'] or age > 183: continue
            if not 0.8 <= c['sqft'] / s['sqft'] <= 1.2: continue
            cands.append((0, c['price'] / c['sqft'] * s['sqft'], c)); continue
        d = miles(s, c)
        if d > 1.0 or age > 365: continue
        r = c['sqft'] / s['sqft']
        if not 0.7 <= r <= 1.4: continue
        if s['beds'] and c['beds'] and abs(s['beds'] - c['beds']) > 1: continue
        lr = (c['lot'] / s['lot']) if (s['lot'] and c['lot']) else 1
        if s['type'] == 'SFR' and not 0.6 <= lr <= 1.6: continue
        p = c['price'] * index_at(s['zip'], when) / index_at(c['zip'], c['date'])
        p *= (s['sqft'] / c['sqft']) ** 0.7
        if road: p *= (BUSY_ADJ if busy(s) else 1) / (BUSY_ADJ if busy(c) else 1)
        score = d / 0.5 + abs(math.log(r)) * 3 + abs(math.log(lr)) + age / 365
        cands.append((score, p, c))
    if len(cands) < 3: return None
    cands.sort(key=lambda t: t[0]); use = cands[:8]
    ps = [t[1] for t in use]; v = st.median(ps)
    q1, q3 = (st.quantiles(ps, n=4)[0], st.quantiles(ps, n=4)[2]) if len(ps) >= 4 else (min(ps), max(ps))
    spread = (q3 - q1) / v
    near = sum(1 for t in use if miles(s, t[2]) <= 0.5) if method == 'v2' else len(use)
    conf = 'high' if len(use) >= 5 and spread <= 0.10 and near >= 3 else 'low' if len(use) < 4 or spread > 0.2 else 'medium'
    return {'value': v, 'n': len(use), 'spread': spread, 'conf': conf,
            'comps': '; '.join(f"{t[2]['addr']} ${t[2]['price']/1e6:.2f}M {t[2]['date']:%b %Y}" for t in use[:3])}

# ---------- the test: each sold home priced only from sales before it ----------
def test(method, label, road=True):
    errs = []; rows = []
    for s in sold:
        if s['type'] == 'OTHER': continue
        v = value(s, sold, s['date'], method, road)
        if not v: continue
        e = (v['value'] - s['price']) / s['price'] * 100
        errs.append(e)
        if method == 'v2' and road:
            rows.append({'address': s['addr'], 'city': s['city'], 'type': 'House' if s['type'] == 'SFR' else 'Townhouse',
                         'sqft': s['sqft'], 'sold_price': s['price'], 'sale_date': s['date'].isoformat(),
                         'estimate': round(v['value'], -3), 'error_pct': round(e, 1), 'confidence': v['conf'], 'comps_used': v['n'],
                         **{'t_' + k: x for k, x in s['tags'].items()}})
    a = [abs(x) for x in errs]
    m = {'method': label, 'homes_priced': len(a), 'of': sum(1 for s in sold if s['type'] != 'OTHER'),
         'median_error_pct': round(st.median(a), 1),
         'within_5_pct': round(100 * sum(x <= 5 for x in a) / len(a)),
         'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a)),
         'bias_pct': round(st.median(errs), 1)}
    return m, rows

m_spec, _ = test('spec', 'Spec as first written: same ZIP, price per sq ft')
m_v2a, _ = test('v2', 'Nearest similar sales, adjusted for size and month', road=False)
m_v2, test_rows = test('v2', 'Nearest similar sales, adjusted for size and month (the grader now)')
by_conf = {}
for c in ('high', 'medium', 'low'):
    a = [abs(t['error_pct']) for t in test_rows if t['confidence'] == c]
    if a: by_conf[c] = {'confidence': c, 'homes': len(a), 'median_error_pct': round(st.median(a), 1),
                        'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a))}

# ---------- the score ----------
RATE, DOWN = 0.06, 0.20
def monthly(price, hoa):
    r = RATE / 12; n = 360
    return price * (1 - DOWN) * r / (1 - (1 + r) ** -n) + price * 0.011 / 12 + 200 + (hoa or 0)

def part_price(ask, v):
    if not v: return None, 'Fewer than 3 similar sales within a mile: no estimate'
    x = (v['value'] - ask) / v['value'] * 100
    s = 60 + 3 * x if x >= 0 else 60 + 5 * x      # full marks only past the test's typical miss
    return max(0, min(100, s)), f"asking {abs(x):.0f}% {'under' if x >= 0 else 'over'} similar nearby sales"

def part_lot(h):
    if h['type'] != 'SFR': return 15, 'Townhouse: no yard of your own'
    if '#' in h['addr'] or (h['hoa'] and h['lot'] and h['lot'] > 15000):
        return 15, 'Shared lot in an HOA complex: no yard of your own'
    if not h['lot']: return None, 'Lot size not listed'
    free = h['lot'] - h['sqft'] * 0.75
    s = 100 if free >= 4500 else 85 if free >= 3500 else 65 if free >= 2500 else 40 if free >= 1500 else 10
    word = 'room for a backyard ADU' if free >= 2500 else 'tight for a detached ADU' if free >= 1500 else 'no room for an ADU'
    return s, f"{h['lot']:,.0f} sq ft lot: {word}"

def part_bones(h):
    b = h['built']
    if not b: return None, 'Year built not listed'
    s = 85 if b >= 2000 else 75 if b >= 1980 else 62 if b >= 1960 else 50
    note = f'built {b:.0f}' + (' (test for lead and asbestos)' if b < 1978 else '')
    if h['beds'] and h['baths'] and h['baths'] < h['beds'] / 2:
        s -= 8; note += f", {h['baths']:g} bath for {h['beds']:.0f} beds"
    return s, note

def part_resale(h):
    s = 80 if h['type'] == 'SFR' else 55; n = 'house' if h['type'] == 'SFR' else 'townhouse'
    if h['type'] == 'SFR' and h['hoa'] and h['hoa'] >= 150: s -= 10; n += f" in an HOA (${h['hoa']:.0f}/mo)"
    b = h['beds']
    if b and 3 <= b <= 4: s += 10; n += f', {b:.0f} beds'
    elif b and b >= 6: s -= 15; n += f', {b:.0f} beds (fewer buyers)'
    elif b and b <= 2: s -= 10; n += f', {b:.0f} beds'
    return max(0, min(100, s)), n

def part_hazards(h):
    t = h['tags']
    if not t: return None, 'Not on the hazard maps'
    s, notes, flags = 100, [], []
    lvl = t.get('flood_level')
    if lvl == 4: s -= 70; notes.append(t['flood']); flags.append('coastal flood zone')
    elif lvl == 3: s -= 50; notes.append(t['flood']); flags.append('flood insurance required')
    elif lvl == 2: notes.append(t['flood'])   # no insurance requirement; no price effect measured
    if t.get('tsunami'): s -= 25; notes.append('in the tsunami evacuation area'); flags.append('tsunami evacuation area')
    w = t.get('well_ft')
    if w is not None and w <= 100:
        s -= 50; notes.append(f"{t['well_status'].lower()} oil well {w} ft away: may sit on the lot"); flags.append(f'oil well {w} ft away')
    elif w is not None and w <= 300:
        s -= 15; notes.append(f"{t['well_status'].lower()} oil well {w} ft away")
    if t.get('liquefaction'): notes.append('soft-ground quake zone (as are 88% of homes here)')
    short = [n for n in notes if not n.startswith(('FEMA zone X', 'soft-ground'))]
    return max(0, s), '; '.join(notes) or 'no flood, tsunami or oil-well flags', flags, short

def part_road(h):
    t = h['tags']
    if 'busy_ft' not in t: return None, 'No road data', []
    s, notes, flags = 100, [], []
    b, f = t['busy_ft'], t['freeway_ft']
    if b <= 150: s = 40; notes.append(f"on or backing onto {t['busy_name'] or 'a major road'} ({b} ft)"); flags.append('busy road')
    elif b <= BUSY_FT: s = 70; notes.append(f"{b} ft from {t['busy_name'] or 'a major road'}")
    if f <= 500: s = min(s, 50); notes.append(f"{f} ft from the {t['freeway_name'] or 'freeway'}: air-quality guidance says avoid within 500 ft"); flags.append('next to a freeway')
    elif f <= 1000: s -= 10; notes.append(f"{f} ft from the {t['freeway_name'] or 'freeway'}")
    return max(0, s), '; '.join(notes) or 'quiet street, away from major roads and freeways', flags, notes

W = {'price': .30, 'lot': .20, 'bones': .15, 'hazards': .10, 'road': .10, 'resale': .10}
LADDER = [(85, 'Excellent'), (70, 'Good'), (55, 'Fair'), (40, 'Weak'), (0, 'Avoid')]
city_dom = {}
for h in active:
    if h['dom'] is not None: city_dom.setdefault(h['city'], []).append(h['dom'])
city_dom = {k: st.median(v) for k, v in city_dom.items()}

def own_lot(h): return h['type'] == 'SFR' and h['lot'] and '#' not in h['addr'] and not (h['hoa'] and h['lot'] > 15000)
# typical asking price per sq ft of house and of lot, among houses for sale in the same city (shown, not scored)
city_pp = {}
for h in active:
    if own_lot(h) and h['sqft'] and h['price']:
        city_pp.setdefault(h['city'], []).append((h['price'] / h['sqft'], h['price'] / h['lot']))
city_pp = {c: (st.median(a for a, _ in v), st.median(b for _, b in v)) for c, v in city_pp.items() if len(v) >= 5}

graded = []
for h in active:
    if h['type'] == 'OTHER' or not h['sqft']: continue
    v = value(h, sold, TODAY)
    parts = {'price': part_price(h['price'], v), 'lot': part_lot(h), 'bones': part_bones(h),
             'hazards': part_hazards(h)[:2], 'road': part_road(h)[:2], 'resale': part_resale(h)}
    ph, pr = part_hazards(h), part_road(h)
    flags = (ph[2] if len(ph) > 2 else []) + (pr[2] if len(pr) > 2 else [])
    extra = (ph[3] if len(ph) > 3 else []) + (pr[3] if len(pr) > 3 else [])
    too_cheap = bool(v and h['price'] < v['value'] * 0.80)
    if too_cheap: parts['price'] = (60, parts['price'][1] + ': too cheap to trust, find out why')
    have = {k: p for k, p in parts.items() if p[0] is not None}
    if v:   # found by testing: a score that never checked the price is not a deal score
        score = sum(W[k] * p[0] for k, p in have.items()) / sum(W[k] for k in have)
        if h['price'] > v['value'] * 1.15: score = min(score, 39)
        score = round(score)
    else:
        score = None
    # offer: the guide's rule, 2% under value, 2% more if it has sat twice the area's usual time
    slow = h['dom'] is not None and h['city'] in city_dom and h['dom'] > 2 * city_dom[h['city']]
    offer = round(min(v['value'], h['price']) * (1 - 0.02 - (0.02 if slow else 0)), -3) if v else None
    row = {'id': h['id'], 'address': h['addr'], 'city': h['city'], 'zip': h['zip'],
           'type': 'House' if h['type'] == 'SFR' else 'Townhouse', 'beds': h['beds'], 'baths': h['baths'],
           'sqft': h['sqft'], 'lot': h['lot'], 'built': h['built'], 'hoa': h['hoa'],
           'asking': h['price'], 'days_listed': h['dom'], 'url': h['url'], 'source': h['source'],
           'lat': h['lat'], 'lon': h['lon'],
           'estimate': round(v['value'], -3) if v else None, 'estimate_confidence': v['conf'] if v else 'none',
           'comps_used': v['n'] if v else 0, 'comps': v['comps'] if v else None,
           'offer': offer, 'walk_away': round(v['value'] * 1.02, -3) if v else None,
           'score': score, 'label': next(l for t, l in LADDER if score >= t) if score is not None else 'No score yet', 'too_cheap': too_cheap,
           'checks_with_data': len(have), 'checks_total': len(parts), 'flags': ', '.join(flags) or None,
           'busy_ft': h['tags'].get('busy_ft'), 'freeway_ft': h['tags'].get('freeway_ft'), 'well_ft': h['tags'].get('well_ft'),
           'flood': h['tags'].get('flood'),
           'per_sqft': round(h['price'] / h['sqft']) if h['sqft'] else None,
           'per_lot_sqft': round(h['price'] / h['lot']) if own_lot(h) else None,
           'per_sqft_vs_city': round(100 * (h['price'] / h['sqft'] / city_pp[h['city']][0] - 1)) if h['city'] in city_pp and h['type'] == 'SFR' else None,
           'per_lot_vs_city': round(100 * (h['price'] / h['lot'] / city_pp[h['city']][1] - 1)) if h['city'] in city_pp and own_lot(h) else None, 'tsunami': h['tags'].get('tsunami'), 'monthly': round(monthly(h['price'], h['hoa']), -1)}
    for k, p in parts.items():
        row['p_' + k] = None if p[0] is None else round(p[0]); row['why_' + k] = p[1]
    row['reasons'] = '; '.join(p[1] for k, p in parts.items() if k in ('price', 'lot', 'bones') and p[0] is not None) \
        + ''.join('; ' + n for n in extra) \
        or 'No estimate, lot or age data'
    graded.append(row)
graded.sort(key=lambda r: (r['score'] is None, -(r['score'] or 0), r['asking']))

def meta(src):
    return [{'label': 'grader.py', 'value': open(__file__).read(), 'type': 'code', 'lang': 'python'},
            {'label': 'Input', 'value': src}]
SRC = (f"Graded on {TODAY.isoformat()} from {', '.join(SOURCES) or 'local'} listings/sales "
       f"({len(active)} active, {len(sold)} sold comps) and Zillow ZHVI single-family by ZIP. "
       "Maps: FEMA flood zones (NFHL), California Geological Survey liquefaction and tsunami zones, "
       "CalGEM oil and gas wells, CAL FIRE fire zones, and major roads from Overture Maps (OpenStreetMap, ODbL).")
json.dump({'rows': graded, 'meta': meta(SRC)}, open(os.path.join(OUT, 'listings.json'), 'w'), indent=1)
json.dump({'rows': test_rows, 'meta': meta(SRC)}, open(os.path.join(OUT, 'test.json'), 'w'), indent=1)
json.dump({'rows': [m_spec, m_v2a, m_v2], 'meta': meta(SRC)}, open(os.path.join(OUT, 'methods.json'), 'w'), indent=1)
json.dump({'rows': list(by_conf.values()), 'meta': meta(SRC)}, open(os.path.join(OUT, 'confidence.json'), 'w'), indent=1)

print('sold usable', len(sold), 'active', len(active), 'graded', len(graded))
print(m_spec); print(m_v2a); print(m_v2)
for c in by_conf.values(): print(c)
print('with estimate', sum(1 for g in graded if g['estimate']), 'by city',
      {c: (sum(1 for g in graded if g['city'] == c and g['estimate']), sum(1 for g in graded if g['city'] == c)) for c in set(g['city'] for g in graded)})
from collections import Counter
print(Counter(g['label'] for g in graded))
for g in graded[:25]:
    print(f"{g['score'] if g['score'] is not None else '-':>3} {g['label']:<9} ${g['asking']/1e6:.2f}M est {('$%.2fM' % (g['estimate']/1e6)) if g['estimate'] else '   —  '} {g['estimate_confidence']:<6} {g['checks_with_data']}/{g['checks_total']} {g['flags'] or ''} dom {g['days_listed']} {'CHEAP?' if g['too_cheap'] else ''} {g['address']}, {g['city']} | {g['reasons']}")
