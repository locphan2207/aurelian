"""House grader, version 4.1: 7-check grader (price, lot, schools & neighborhood,
bones, hazards, road, shops/malls & resale), Cauchy spatial kernel, Empirical Bayes
pricing, deal-breaker safety caps, and low-vs-high mortgage-rate bargaining.

Run:  python3 -I grader.py
Inputs (data/, geo/):
  - Redfin & RentCast CSVs in data/redfin/ and data/rentcast/
  - data/zhvi_sfr.csv (Zillow ZIP home values)
  - data/zori.csv (optional, Zillow ZIP rents)
  - data/pmms_history.csv (optional, Freddie Mac 30-yr mortgage rates)
  - geo/tags.json (hazard, road, rail, power, building, school, neighborhood, park, and shopping tags)
Outputs (out/):
  - listings.json (every active listing graded)
  - test.json (each arm's-length sold home priced from earlier sales only)
  - methods.json (pricing methods compared)
  - confidence.json (out-of-sample error by confidence tier)
"""
from bisect import bisect_right
from collections import Counter
import csv
from datetime import date, datetime, timedelta
import glob
import json
import math
import os
import re
import statistics as st
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
from tools.address import assign_canonical_keys, dedupe_sales, norm_addr
from tools.repairs import estimate_repairs
from tools.resales import dedupe_latest_sales_before, find_nearby_resales, pair_repeat_sales

OUT = os.path.join(HERE, 'out')
os.makedirs(OUT, exist_ok=True)
TODAY = date.fromisoformat(os.environ['AS_OF_DATE']) if os.environ.get('AS_OF_DATE') else date.today()


def num(v):
    try:
        return float(str(v).replace(',', '').strip()) if v not in ('', None) else None
    except ValueError:
        return None


def parse_bool(v):
    if v in (True, False):
        return v
    s = str(v or '').strip().lower()
    if s in ('1', 'true', 'yes', 'y'):
        return True
    if s in ('0', 'false', 'no', 'n'):
        return False
    return None


def parse_date(s):
    if not s:
        return None
    s = str(s).strip()
    for fmt in ('%B-%d-%Y', '%Y-%m-%d', '%m/%d/%Y'):
        try:
            return datetime.strptime(s, fmt).date()
        except ValueError:
            continue
    return None


def clip(x, lo, hi):
    return lo if x < lo else (hi if x > hi else x)


def interp(x, pts):
    """Piecewise linear interpolation over sorted (x, y) anchor points."""
    if x <= pts[0][0]:
        return pts[0][1]
    if x >= pts[-1][0]:
        return pts[-1][1]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        if x0 <= x <= x1:
            return y0 + (y1 - y0) * (x - x0) / (x1 - x0)
    return pts[-1][1]


def weighted_quantile(vals, weights, q):
    """Weighted quantile in [0, 1] for parallel lists of values and positive weights."""
    pairs = sorted((v, w) for v, w in zip(vals, weights) if w > 0)
    if not pairs:
        return None
    tot = sum(w for _, w in pairs)
    if tot <= 0:
        return st.median(v for v, _ in pairs)
    target = q * tot
    acc = 0.0
    for i, (v, w) in enumerate(pairs):
        acc += w
        if acc >= target:
            return v
    return pairs[-1][0]


URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'


def load():
    sold, active, sources = [], [], set()
    files = (
        sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv')))
        + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv')))
    )
    for f in files:
        src = 'redfin' if os.sep + 'redfin' + os.sep in f else 'rentcast'
        sources.add(src)
        with open(f) as fp:
            for r in csv.DictReader(fp):
                if not r.get('ADDRESS'):
                    continue
                pt = r.get('PROPERTY TYPE', '')
                ptype = (
                    'TH' if pt == 'Townhouse'
                    else 'SFR' if pt == 'Single Family Residential'
                    else 'CONDO' if 'Condo' in pt
                    else 'OTHER'
                )
                last_sd = parse_date(r.get('LAST_SALE_DATE'))
                listed_d = parse_date(r.get('LISTED_DATE'))
                h = {
                    'addr': r['ADDRESS'],
                    'city': r['CITY'],
                    'zip': str(r.get('ZIP OR POSTAL CODE') or '')[:5],
                    'type': ptype,
                    'beds': num(r.get('BEDS')),
                    'baths': num(r.get('BATHS')),
                    'sqft': num(r.get('SQUARE FEET')),
                    'lot': num(r.get('LOT SIZE')),
                    'built': num(r.get('YEAR BUILT')),
                    'price': num(r.get('PRICE')),
                    'dom': num(r.get('DAYS ON MARKET')),
                    'hoa': num(r.get('HOA/MONTH')),
                    'status': r.get('STATUS', ''),
                    'url': r.get(URLCOL, ''),
                    'lat': num(r.get('LATITUDE')),
                    'lon': num(r.get('LONGITUDE')),
                    'kind': r.get('SALE TYPE', ''),
                    'date': parse_date(r.get('SOLD DATE')),
                    'source': src,
                    'original_price': num(r.get('ORIGINAL_PRICE')),
                    'price_cuts': int(num(r.get('PRICE_CUTS')) or 0) if r.get('PRICE_CUTS') not in ('', None) else 0,
                    'listed_date': listed_d.isoformat() if listed_d else None,
                    'last_sale_date': last_sd.isoformat() if last_sd else None,
                    'last_sale_date_obj': last_sd,
                    'last_sale_price': num(r.get('LAST_SALE_PRICE')),
                    'has_pool': parse_bool(r.get('HAS_POOL')),
                    'addr_key': norm_addr(r['ADDRESS'], r['CITY']),
                }
                if h['kind'] == 'PAST SALE':
                    if h['date'] and h['sqft'] and h['price'] and h['lat'] is not None and h['lon'] is not None:
                        sold.append(h)
                elif h['kind'] == 'MLS Listing':
                    active.append(h)

    # Deduplicate cross-source sales using shared address matching (merges recording-lag
    # duplicates while preserving genuine repeat sales and tracking Redfin-only provenance).
    sold = dedupe_sales(sold)

    # Assign unified canonical addr_key across sold and active records together so
    # SOLD_BY_ADDR, comp exclusion, and nearby_resales match across spelling variants.
    assign_canonical_keys(sold + active)

    # Deduplicate active listings, preferring non-Redfin (RentCast) if both exist.
    active.sort(key=lambda h: 0 if h['source'] != 'redfin' else 1)
    seen, uniq = set(), []
    for h in active:
        k = h['addr_key']
        if k in seen or (h['url'] and h['url'] in seen):
            continue
        seen.add(k)
        if h['url']:
            seen.add(h['url'])
        uniq.append(h)

    for i, h in enumerate(sold):
        h['id'] = f's{i}'
    for i, h in enumerate(uniq):
        h['id'] = f'l{i}'
    return sold, uniq, sorted(sources)


raw_sold, active, SOURCES = load()
# Cities covered by a dedicated recent Redfin sold file (>= 50 sales within 180 days of
# TODAY, filtering out small border-bleed counts from neighboring city downloads).
# Cities without a recent Redfin file rely on county records (which lag 2-4 months).
_REDFIN_RECENT_BY_CITY = Counter(
    h['city']
    for h in raw_sold
    if h.get('city') and 'redfin' in (h.get('sources') or []) and (TODAY - h['date']).days <= 180
)
REDFIN_SOLD_CITIES = {city for city, cnt in _REDFIN_RECENT_BY_CITY.items() if cnt >= 50}
tags_path = os.path.join(HERE, 'geo', 'tags.json')
TAGS = json.load(open(tags_path)) if os.path.exists(tags_path) else {}
for h in raw_sold + active:
    h['tags'] = TAGS.get(h['url'] or h['addr'], {})

# ---------- Zillow ZHVI by ZIP (monthly) ----------
zh, months = {}, []
with open(os.path.join(HERE, 'data', 'zhvi_sfr.csv')) as f:
    rd = csv.reader(f)
    head = next(rd)
    mc = [i for i, col in enumerate(head) if col[:2] == '20']
    months = [head[i][:7] for i in mc]
    c_idx, s_idx, r_idx = head.index('CountyName'), head.index('State'), head.index('RegionName')
    for row in rd:
        if row[c_idx] == 'Orange County' and row[s_idx] == 'CA':
            zh[row[r_idx].zfill(5)] = [num(row[i]) for i in mc]
LAST = max(i for i in range(len(months)) if any(v[i] for v in zh.values()))
MONTH_IDX = {m: i for i, m in enumerate(months)}


def index_at(z, d):
    s = zh.get(z) or zh.get('92708') or next(iter(zh.values()))
    ym = d.strftime('%Y-%m')
    i = min(MONTH_IDX.get(ym, LAST), LAST)
    while s[i] is None and i > 0:
        i -= 1
    return s[i]


# ---------- Zillow ZORI rents by ZIP (optional, with city fallback) ----------
zori_latest, zori_yoy = {}, {}
zori_path = os.path.join(HERE, 'data', 'zori.csv')
if os.path.exists(zori_path):
    with open(zori_path) as f:
        rd = csv.reader(f)
        head = next(rd)
        zmc = [i for i, col in enumerate(head) if col[:2] == '20']
        if zmc and 'RegionName' in head and 'State' in head:
            r_idx = head.index('RegionName')
            s_idx = head.index('State')
            c_idx = head.index('CountyName') if 'CountyName' in head else None
            for row in rd:
                if row[s_idx] != 'CA':
                    continue
                if c_idx is not None and row[c_idx] != 'Orange County':
                    continue
                zcode = row[r_idx].zfill(5)
                vals = [num(row[i]) for i in zmc]
                li = len(vals) - 1
                while li >= 0 and vals[li] is None:
                    li -= 1
                if li >= 0:
                    zori_latest[zcode] = vals[li]
                    if li >= 12 and vals[li - 12]:
                        zori_yoy[zcode] = round(100.0 * (vals[li] / vals[li - 12] - 1.0), 1)

# Build city-level ZORI fallback for small ZIPs (e.g. 92844)
city_zips = {}
for h in active + raw_sold:
    if h['city'] and h['zip']:
        city_zips.setdefault(h['city'], set()).add(h['zip'])
city_zori = {}
city_zori_yoy = {}
for city, zset in city_zips.items():
    rvals = [zori_latest[z] for z in zset if z in zori_latest]
    gvals = [zori_yoy[z] for z in zset if z in zori_yoy]
    if rvals:
        city_zori[city] = st.median(rvals)
    if gvals:
        city_zori_yoy[city] = round(st.median(gvals), 1)
OC_ZORI_MED = st.median(zori_latest.values()) if zori_latest else None
OC_ZORI_YOY_MED = round(st.median(zori_yoy.values()), 1) if zori_yoy else None


def zip_rent_base(z, city):
    base = zori_latest.get(z) or city_zori.get(city) or OC_ZORI_MED
    yoy = zori_yoy.get(z)
    if yoy is None:
        yoy = city_zori_yoy.get(city, OC_ZORI_YOY_MED)
    return base, yoy


# ---------- HUD Small Area Fair Market Rents (SAFMR) by ZIP & bedrooms ----------
hud_safmr = {}
hud_safmr_fy = 'FY2026'
hud_safmr_path = os.path.join(HERE, 'data', 'hud_safmr.json')
if os.path.exists(hud_safmr_path):
    with open(hud_safmr_path) as f:
        _hud_doc = json.load(f)
    hud_safmr_fy = str(_hud_doc.get('fiscal_year') or 'FY2026')
    for zcode, br_map in (_hud_doc.get('zips') or {}).items():
        if isinstance(br_map, dict):
            hud_safmr[str(zcode).zfill(5)] = {str(k): float(v) for k, v in br_map.items() if v}

city_safmr = {}
for city, zset in city_zips.items():
    br_meds = {}
    for br in ('0', '1', '2', '3', '4'):
        vals = [hud_safmr[z][br] for z in zset if z in hud_safmr and br in hud_safmr[z]]
        if vals:
            br_meds[br] = st.median(vals)
    if br_meds:
        city_safmr[city] = br_meds

OC_SAFMR_MED = {}
for br in ('0', '1', '2', '3', '4'):
    vals = [m[br] for m in hud_safmr.values() if br in m]
    if vals:
        OC_SAFMR_MED[br] = st.median(vals)


def hud_safmr_lookup(z, city, beds):
    """Return HUD SAFMR monthly rent for (zip, city, beds), or None if HUD data is absent."""
    br_map = hud_safmr.get(z) or city_safmr.get(city) or OC_SAFMR_MED
    if not br_map:
        return None
    b = int(round(beds)) if beds is not None else 3
    if b <= 0:
        return br_map.get('0') or br_map.get('1')
    if b <= 4:
        return br_map.get(str(b))
    # HUD official rule: +15% per extra bedroom above 4BR (capped at 6BR)
    base4 = br_map.get('4')
    if not base4:
        return None
    return base4 * (1.0 + 0.15 * min(b - 4, 2))


# ---------- Freddie Mac PMMS 30-yr mortgage rates (optional) ----------
PMMS_DATES, PMMS_RATES = [], []
pmms_path = os.path.join(HERE, 'data', 'pmms_history.csv')
if os.path.exists(pmms_path):
    pairs = []
    with open(pmms_path) as f:
        for r in csv.DictReader(f):
            dt = parse_date(r.get('date'))
            rt = num(r.get('pmms30'))
            if dt and rt and rt > 0:
                pairs.append((dt, rt))
    pairs.sort(key=lambda t: t[0])
    PMMS_DATES = [p[0] for p in pairs]
    PMMS_RATES = [p[1] for p in pairs]


def pmms_at(d):
    if not PMMS_DATES:
        return 6.50
    i = bisect_right(PMMS_DATES, d) - 1
    if i < 0:
        return PMMS_RATES[0]
    return PMMS_RATES[i]


def pmms_avg(d, weeks=13):
    if not PMMS_DATES:
        return 6.50
    i = bisect_right(PMMS_DATES, d) - 1
    if i < 0:
        return PMMS_RATES[0]
    lo = max(0, i - weeks + 1)
    return sum(PMMS_RATES[lo:i + 1]) / (i - lo + 1)


def pmt_factor(rate_pct):
    r = (rate_pct / 100.0) / 12.0
    n = 360
    return r / (1.0 - (1.0 + r) ** -n) if r > 0 else 1.0 / n


def rate_shock_at(d):
    """Orthogonal unabsorbed mortgage-rate shock: 35-day-prior lock rate vs 13-week ZHVI-absorbed rate."""
    if not PMMS_DATES:
        return 1.0
    r_lock = pmms_at(d - timedelta(days=35))
    r_zhvi = pmms_avg(d, weeks=13)
    return pmt_factor(r_zhvi) / pmt_factor(r_lock)


RATE_NOW = round(pmms_at(TODAY), 2) if PMMS_DATES else 6.50
RATE_LOW = 5.50


# ---------- Arm's-length sold filter ----------
def is_arms_length(h):
    if not h['sqft'] or h['sqft'] < 550 or not h['price'] or h['price'] <= 0:
        return False
    z_ref = index_at(h['zip'], h['date'])
    if not z_ref or z_ref <= 0:
        return False
    rel = (h['price'] / h['sqft']) / (z_ref / 1800.0)
    return 0.42 <= rel <= 3.20


sold = [h for h in raw_sold if is_arms_length(h)]
FILTERED_OUT_SOLD = len(raw_sold) - len(sold)

# Index prior sold prices by addr_key for recent-flip detection
SOLD_BY_ADDR = {}
for h in sold:
    SOLD_BY_ADDR.setdefault(h['addr_key'], []).append(h)
for lst in SOLD_BY_ADDR.values():
    lst.sort(key=lambda x: x['date'], reverse=True)

RESALE_PAIRS = pair_repeat_sales(sold)


# ---------- Spatial geometry helpers ----------
def miles(a, b):
    dl = math.radians(b['lat'] - a['lat'])
    dn = math.radians(b['lon'] - a['lon'])
    x = (
        math.sin(dl / 2) ** 2
        + math.cos(math.radians(a['lat'])) * math.cos(math.radians(b['lat'])) * math.sin(dn / 2) ** 2
    )
    return 3958.8 * 2 * math.asin(math.sqrt(min(1.0, x)))


# OC Pacific shoreline polyline (Seal Beach -> HB -> Newport -> Laguna Beach -> Dana Point -> San Clemente)
COAST_PTS = [
    (33.7420, -118.1080),
    (33.7130, -118.0670),
    (33.6880, -118.0400),
    (33.6550, -118.0050),
    (33.6290, -117.9590),
    (33.6000, -117.9290),
    (33.5910, -117.8730),
    (33.5680, -117.8350),
    (33.5427, -117.7854),
    (33.5090, -117.7520),
    (33.4610, -117.7130),
    (33.4570, -117.6740),
    (33.4195, -117.6215),
    (33.3940, -117.6030),
]
COS_LAT0 = math.cos(math.radians(33.70))


def coast_miles(lat, lon):
    """Perpendicular distance in miles to the OC Pacific shoreline."""
    if lat is None or lon is None:
        return 5.0
    px = lon * COS_LAT0 * 69.0
    py = lat * 69.0
    best = 99.0
    for (a_lat, a_lon), (b_lat, b_lon) in zip(COAST_PTS, COAST_PTS[1:]):
        ax, ay = a_lon * COS_LAT0 * 69.0, a_lat * 69.0
        bx, by = b_lon * COS_LAT0 * 69.0, b_lat * 69.0
        dx, dy = bx - ax, by - ay
        ab2 = dx * dx + dy * dy
        t = clip(((px - ax) * dx + (py - ay) * dy) / ab2, 0.0, 1.0) if ab2 > 0 else 0.0
        d = math.hypot(px - (ax + t * dx), py - (ay + t * dy))
        if d < best:
            best = d
    return best


def coast_log_adj(h):
    """Log price level gradient for perpendicular ocean proximity + tsunami/harbour enclave."""
    cm = h['coast_mi']
    tsunami = 1.0 if h['tags'].get('tsunami') else 0.0
    return 0.60 * math.exp(-cm / 0.75) + 0.22 * tsunami


def road_log_adj(h):
    """Smooth arterial road decay (and minor 2-story offset)."""
    b = h['tags'].get('busy_ft')
    adj = (-0.06 * math.exp(-b / 200.0)) if b is not None else 0.0
    if h['tags'].get('est_stories') == 2:
        adj -= 0.02
    return adj


def age_log_adj(built):
    if not built:
        return 0.0
    return 0.0012 * (built - 1960.0) + 0.0035 * max(0.0, built - 1995.0)


# Precompute static spatial features on all homes
for h in raw_sold + active:
    h['coast_mi'] = coast_miles(h['lat'], h['lon'])
    h['coast_adj'] = coast_log_adj(h)
    h['road_adj'] = road_log_adj(h)
    h['age_adj'] = age_log_adj(h['built'])
    h['is_shared_hoa'] = ('#' in h['addr']) or bool(h['hoa'] and h['lot'] and h['lot'] > 15000)
    h['tsu'] = 1.0 if h['tags'].get('tsunami') else 0.0
    h['hoa_flag'] = bool(h['hoa'] and h['hoa'] >= 100)


# ---------- Valuation engines (spec, v2 baseline, and v4 Cauchy + Tukey) ----------
BUSY_FT_V2, BUSY_ADJ_V2 = 300, 0.98


def busy_v2(h):
    return h['tags'].get('busy_ft', 9e9) <= BUSY_FT_V2


def value_legacy(s, pool, when, method='v2', road=True):
    """Legacy 'spec' and 'v2' methods kept strictly for before/after backtest comparison."""
    cands = []
    for c in pool:
        if c['addr_key'] == s['addr_key'] or c['date'] >= when or c['type'] != s['type']:
            continue
        age = (when - c['date']).days
        if method == 'spec':
            if c['zip'] != s['zip'] or age > 183:
                continue
            if not 0.8 <= c['sqft'] / s['sqft'] <= 1.2:
                continue
            cands.append((0, c['price'] / c['sqft'] * s['sqft'], c))
            continue
        d = miles(s, c)
        if d > 1.0 or age > 365:
            continue
        r = c['sqft'] / s['sqft']
        if not 0.7 <= r <= 1.4:
            continue
        if s['beds'] and c['beds'] and abs(s['beds'] - c['beds']) > 1:
            continue
        lr = (c['lot'] / s['lot']) if (s['lot'] and c['lot']) else 1.0
        if s['type'] == 'SFR' and not 0.6 <= lr <= 1.6:
            continue
        p = c['price'] * index_at(s['zip'], when) / index_at(c['zip'], c['date'])
        p *= (s['sqft'] / c['sqft']) ** 0.7
        if road:
            p *= (BUSY_ADJ_V2 if busy_v2(s) else 1.0) / (BUSY_ADJ_V2 if busy_v2(c) else 1.0)
        score = d / 0.5 + abs(math.log(r)) * 3 + abs(math.log(lr)) + age / 365
        cands.append((score, p, c))
    if len(cands) < 3:
        return None
    cands.sort(key=lambda t: t[0])
    use = cands[:8]
    ps = [t[1] for t in use]
    v = st.median(ps)
    q1, q3 = (st.quantiles(ps, n=4)[0], st.quantiles(ps, n=4)[2]) if len(ps) >= 4 else (min(ps), max(ps))
    spread = (q3 - q1) / v
    near = sum(1 for t in use if miles(s, t[2]) <= 0.5) if method == 'v2' else len(use)
    conf = 'high' if len(use) >= 5 and spread <= 0.10 and near >= 3 else 'low' if len(use) < 4 or spread > 0.2 else 'medium'
    return {'value': v, 'n': len(use), 'spread': spread, 'conf': conf}


def effective_lot(h):
    """Usable lot size for hedonic sizing (ignores shared HOA mega-lots)."""
    if h['type'] != 'SFR' or not h['lot'] or h['lot'] < 1000 or h['is_shared_hoa']:
        return None
    return clip(h['lot'], 1500.0, 25000.0)


# Strictly causal 55-day trailing closed-sale realization log populated during chronological backtest
REALIZATION_DATES = []
REALIZATION_RATIOS = []


def realization_mult_at(when):
    """Strictly causal 55-day trailing closed-sale realization multiplier (^0.45)."""
    if not REALIZATION_DATES:
        return 1.0
    hi = bisect_right(REALIZATION_DATES, when - timedelta(days=1))
    lo = bisect_right(REALIZATION_DATES, when - timedelta(days=56))
    w55 = REALIZATION_RATIOS[lo:hi]
    if len(w55) < 15:
        return 1.0
    return clip(st.median(w55), 0.90, 1.10) ** 0.45


def value(s, pool, when, apply_realization=True):
    """v4 Valuation: Two-tier pool, causal hedonic adjustments, Cauchy (nu=1) kernel over
    top 14 comps, 1-step Tukey-biweight trimming in log-price space, and calibrated sigma."""
    if not s['sqft'] or s['lat'] is None or s['lon'] is None:
        return None

    z_s_when = index_at(s['zip'], when)
    shock_when = rate_shock_at(when)
    s_lot = effective_lot(s)
    deduped_pool = dedupe_latest_sales_before(pool, s['addr_key'], when, max_age_days=365)

    def build_cands(max_d, sqft_lo, sqft_hi, allow_cross):
        out = []
        for c in deduped_pool:
            age = (when - c['date']).days
            same_type = (c['type'] == s['type'])
            if not same_type:
                if not allow_cross:
                    continue
                if not ((s['type'] in ('TH', 'CONDO') and c['type'] == 'SFR')
                        or (s['type'] == 'SFR' and c['type'] == 'TH')):
                    continue
            d = miles(s, c)
            if d > max_d:
                continue
            r_sqft = c['sqft'] / s['sqft']
            if not (sqft_lo <= r_sqft <= sqft_hi):
                continue

            # 1. Time ZHVI adjustment
            z_c_when = index_at(c['zip'], when)
            z_c_sale = index_at(c['zip'], c['date'])
            time_mult = z_c_when / z_c_sale

            # 2. Distance-blended cross-ZIP ZHVI
            if s['zip'] != c['zip']:
                alpha = clip(d / 0.80, 0.25, 0.65)
                zip_mult = (z_s_when / z_c_when) ** alpha
            else:
                zip_mult = 1.0

            # 3. Joint building & lot size (or cross-type townhouse->SFR bridge)
            c_lot = effective_lot(c)
            lr = 1.0
            if same_type and s['type'] == 'SFR' and s_lot and c_lot:
                lr = c_lot / s_lot
                size_mult = ((s['sqft'] / c['sqft']) ** 0.53) * ((s_lot / c_lot) ** 0.22)
            elif not same_type and s['type'] in ('TH', 'CONDO') and c['type'] == 'SFR':
                lot_c = c_lot or 6000.0
                size_mult = 0.86 * ((s['sqft'] / c['sqft']) ** 0.68) * ((2200.0 / lot_c) ** 0.20)
            elif not same_type and s['type'] == 'SFR' and c['type'] == 'TH':
                lot_s = s_lot or 6000.0
                size_mult = (1.0 / 0.86) * ((s['sqft'] / c['sqft']) ** 0.68) * ((lot_s / 2200.0) ** 0.20)
            else:
                size_mult = (s['sqft'] / c['sqft']) ** 0.68

            # 4. Nonlinear age + baths
            age_mult = math.exp(s['age_adj'] - c['age_adj']) if (s['built'] and c['built']) else 1.0
            if s['baths'] is not None and c['baths'] is not None:
                baths_mult = math.exp(0.015 * clip(s['baths'] - c['baths'], -2.0, 2.0))
            else:
                baths_mult = 1.0

            # 5. Coastline + tsunami/harbour enclave + smooth arterial road decay
            loc_mult = math.exp((s['coast_adj'] - c['coast_adj']) + (s['road_adj'] - c['road_adj']))

            # 6. Orthogonal unabsorbed mortgage-rate shock (^0.35)
            rate_mult = (shock_when / rate_shock_at(c['date'])) ** 0.35

            adj_p = c['price'] * time_mult * zip_mult * size_mult * age_mult * baths_mult * loc_mult * rate_mult
            if adj_p <= 0:
                continue

            # Cauchy (Student-t, nu=1) kernel distance u and weight w = 1 / (1 + 0.5 * u^2)
            built_u = (abs(s['built'] - c['built']) / 15.0) if (s['built'] and c['built']) else 0.0
            coast_u = (abs(s['coast_mi'] - c['coast_mi']) / 0.30) if min(s['coast_mi'], c['coast_mi']) < 2.5 else 0.0
            tsu_u = 2.5 if s['tsu'] != c['tsu'] else 0.0
            hoa_u = 1.2 if s['hoa_flag'] != c['hoa_flag'] else 0.0
            u2 = (
                (d / 0.32) ** 2
                + (math.log(r_sqft) / 0.16) ** 2
                + (math.log(lr) / 0.32) ** 2
                + (age / 500.0) ** 2
                + tsu_u ** 2
                + hoa_u ** 2
                + built_u ** 2
                + coast_u ** 2
                + (1.0 if not same_type else 0.0) ** 2
            )
            w = 1.0 / (1.0 + 0.5 * u2)
            out.append((u2, w, math.log(adj_p), adj_p, d, abs(math.log(r_sqft)), same_type, c))
        return out

    # Tier 1: same type, <= 1.25 mi, 0.65-1.55x sqft
    cands = build_cands(1.25, 0.65, 1.55, allow_cross=False)
    tier = 1
    if len(cands) < 6:
        # Tier 2: <= 2.25 mi, wider size, allow TH <-> SFR cross-type bridge
        cands = build_cands(2.25, 0.55, 1.85, allow_cross=True)
        tier = 2
    if len(cands) < 3:
        return None

    cands.sort(key=lambda t: t[0])
    use = cands[:14]

    ws = [t[1] for t in use]
    lps = [t[2] for t in use]

    # 1-step Tukey-biweight trimming in log-price space
    mu0 = weighted_quantile(lps, ws, 0.5)
    abs_res = [abs(lp - mu0) for lp in lps]
    mad = weighted_quantile(abs_res, ws, 0.5)
    scale = max(0.06, 1.4826 * mad)

    final_ws = []
    for w, lp in zip(ws, lps):
        z = (lp - mu0) / (4.685 * scale)
        tb = ((1.0 - z * z) ** 2) if abs(z) < 1.0 else 0.0
        final_ws.append(w * tb)

    w_sum = sum(final_ws)
    if w_sum <= 1e-12:
        final_ws = ws
        w_sum = sum(final_ws)

    log_est = sum(w * lp for w, lp in zip(final_ws, lps)) / w_sum
    raw_est = math.exp(log_est)
    rmult = realization_mult_at(when) if apply_realization else 1.0
    est = raw_est * rmult

    # 75th-percentile ceiling estimate (upper-tier remodeled comp ceiling)
    log_ceil = weighted_quantile(lps, final_ws, 0.75)
    ceil_est = (math.exp(log_ceil) * rmult) if log_ceil is not None else est * 1.08

    # Home-specific calibrated uncertainty sigma
    w_sq_sum = sum(w * w for w in final_ws)
    n_eff = (w_sum * w_sum / w_sq_sum) if w_sq_sum > 0 else 1.0
    var_disp = sum(w * ((lp - log_est) ** 2) for w, lp in zip(final_ws, lps)) / w_sum
    s_disp = math.sqrt(max(0.0, var_disp))
    d_bar = sum(w * t[4] for w, t in zip(final_ws, use)) / w_sum
    size_bar = sum(w * t[5] for w, t in zip(final_ws, use)) / w_sum
    same_share = sum(w * (1.0 if t[6] else 0.0) for w, t in zip(final_ws, use)) / w_sum
    cross_type = (same_share < 0.70)

    # Calibrated home-specific log-error scale sigma
    sigma = math.sqrt(
        0.072 ** 2
        + (0.58 * s_disp) ** 2
        + (0.045 * d_bar) ** 2
        + (0.14 * size_bar) ** 2
        + (0.12 ** 2) / max(n_eff, 1.5)
        + (0.045 ** 2 if cross_type else 0.0)
    )
    sigma = clip(sigma, 0.080, 0.300)

    if cross_type or sigma > 0.155:
        conf = 'low'
    elif sigma <= 0.122:
        conf = 'high'
    else:
        conf = 'medium'

    miss_pct = round(100.0 * 0.6745 * sigma, 1)
    est_low = round(est * math.exp(-sigma), -3)
    est_high = round(est * math.exp(sigma), -3)

    # Weighted average lock rate of comps used
    comp_rate = round(
        sum(w * pmms_at(t[7]['date'] - timedelta(days=35)) for w, t in zip(final_ws, use)) / w_sum,
        2,
    ) if PMMS_DATES else round(RATE_NOW, 2)

    q1 = weighted_quantile(lps, final_ws, 0.25)
    q3 = weighted_quantile(lps, final_ws, 0.75)
    spread = (math.exp(q3) - math.exp(q1)) / raw_est if (q1 is not None and q3 is not None) else 0.0

    # Top 3 highest-weight public-record comps for display (never display Redfin-only
    # sale records on the public website per Redfin Terms of Use §2.3.4).
    public_comps = [(w, t) for w, t in zip(final_ws, use) if not t[7].get('redfin_only')]
    top_comps = sorted(public_comps, key=lambda p: p[0], reverse=True)[:3]
    comps_str = '; '.join(
        f"{t[7]['addr']} ${t[7]['price']/1e6:.2f}M {t[7]['date']:%b %Y}"
        for _, t in top_comps
    ) or None

    return {
        'value': est,
        'raw_value': raw_est,
        'ceiling': ceil_est,
        'sigma': sigma,
        'miss_pct': miss_pct,
        'low': est_low,
        'high': est_high,
        'n': len(use),
        'n_eff': round(n_eff, 1),
        'spread': spread,
        'conf': conf,
        'cross_type': cross_type,
        'tier': tier,
        'comp_rate': comp_rate,
        'comps': comps_str,
    }


# ---------- Out-of-sample backtest: each sold home priced from earlier sales only ----------
def run_backtest(mode, label, pool=None, road=True):
    pool = sold if pool is None else pool
    ordered = sorted(pool, key=lambda h: h['date']) if mode == 'v4' else pool
    if mode == 'v4':
        REALIZATION_DATES.clear()
        REALIZATION_RATIOS.clear()
    errs, rows = [], []
    for s in ordered:
        if s['type'] == 'OTHER':
            continue
        if mode == 'v4':
            v = value(s, pool, s['date'], apply_realization=True)
            if v:
                REALIZATION_DATES.append(s['date'])
                REALIZATION_RATIOS.append(s['price'] / v['raw_value'])
        else:
            v = value_legacy(s, pool, s['date'], method=mode, road=road)
        if not v:
            continue
        e = (v['value'] - s['price']) / s['price'] * 100.0
        errs.append(e)
        if mode == 'v4':
            rows.append({
                'address': s['addr'],
                'city': s['city'],
                'type': 'House' if s['type'] == 'SFR' else 'Townhouse',
                'sqft': s['sqft'],
                'sold_price': s['price'],
                'sale_date': s['date'].isoformat(),
                'estimate': round(v['value'], -3),
                'error_pct': round(e, 1),
                'sigma': round(v['sigma'], 4),
                'miss_pct': v['miss_pct'],
                'confidence': v['conf'],
                'comps_used': v['n'],
                **{'t_' + k: x for k, x in s['tags'].items()},
            })
    a = [abs(x) for x in errs]
    m = {
        'method': label,
        'homes_priced': len(a),
        'of': sum(1 for s in pool if s['type'] != 'OTHER'),
        'median_error_pct': round(st.median(a), 2) if a else None,
        'within_5_pct': round(100 * sum(x <= 5 for x in a) / len(a)) if a else 0,
        'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a)) if a else 0,
        'bias_pct': round(st.median(errs), 2) if errs else None,
    }
    return m, rows


m_spec, _ = run_backtest('spec', 'Spec as first written: same ZIP, price per sq ft')
m_v2, _ = run_backtest('v2', 'v2: Nearest similar sales, adjusted for size and month')
m_v4, test_rows = run_backtest('v4', 'v4: Cauchy spatial kernel + causal hedonics (the grader now)')

by_conf = {}
for c in ('high', 'medium', 'low'):
    a = [abs(t['error_pct']) for t in test_rows if t['confidence'] == c]
    if a:
        by_conf[c] = {
            'confidence': c,
            'homes': len(a),
            'median_error_pct': round(st.median(a), 2),
            'within_10_pct': round(100 * sum(x <= 10 for x in a) / len(a)),
        }


# ---------- Monthly cost & rate helpers ----------
DOWN = 0.20
CA_TAX_RATE = 0.0115
HOME_INS_MO = 150.0


def calc_monthly(price, rate_pct, hoa=0, flood_ins_mo=0):
    if not price or price <= 0:
        return 0.0
    loan = price * (1.0 - DOWN)
    pi = loan * pmt_factor(rate_pct)
    tax = price * CA_TAX_RATE / 12.0
    return pi + tax + HOME_INS_MO + (hoa or 0.0) + (flood_ins_mo or 0.0)


def solve_breakeven_rate(price, total_rent, hoa=0, flood_ins_mo=0, adu_build_cost=0):
    """Annual mortgage rate (%) where monthly ownership cost (plus any ADU loan) equals total monthly rent."""
    if not price or price <= 0 or not total_rent or total_rent <= 0:
        return None
    adu_cost = float(adu_build_cost or 0.0)
    def total_at(rate_pct):
        return calc_monthly(price, rate_pct, hoa, flood_ins_mo) + (adu_cost * pmt_factor(rate_pct) if adu_cost > 0 else 0.0)
    if total_at(1.0) > total_rent:
        return None
    if total_at(12.0) <= total_rent:
        return 12.0
    lo, hi = 1.0, 12.0
    for _ in range(28):
        mid = 0.5 * (lo + hi)
        if total_at(mid) <= total_rent:
            lo = mid
        else:
            hi = mid
    return round(lo, 1)


# ---------- Seven checks (all plain-English explanations) ----------
def part_price(ask, v):
    if not v:
        return None, 'Too few similar nearby sales to estimate value', False, None
    gap = v['value'] - ask
    pct_under = gap / v['value'] * 100.0
    raw_disc = math.log(v['value'] / ask)

    # Empirical Bayes shrinkage for positive discounts against excess estimation variance
    sigma = v['sigma']
    B = (0.11 ** 2) / (0.11 ** 2 + max(0.0, sigma ** 2 - 0.072 ** 2))
    if raw_disc > 0:
        eb_disc = -0.01 + B * (raw_disc - (-0.01))
    else:
        eb_disc = raw_disc

    x = eb_disc * 100.0
    if x >= 0:
        s = 60.0 + 40.0 * math.tanh(x / 10.5)
    else:
        s = 60.0 * (1.0 + math.tanh(x / 12.0))

    if pct_under >= 30.0 and gap >= 400_000:
        price_flag = 'too_cheap'
        too_cheap = True
        if s > 55.0:
            taper = math.exp(-((pct_under - 30.0) / 10.0) ** 2)
            s = 55.0 + (s - 55.0) * taper
    elif pct_under >= 22.0 and gap >= 260_000:
        price_flag = 'low'
        too_cheap = False
    else:
        price_flag = None
        too_cheap = False

    s = clip(s, 0.0, 100.0)
    note = f"asking {abs(pct_under):.0f}% {'under' if pct_under >= 0 else 'over'} similar nearby sales"
    if price_flag == 'too_cheap':
        note += ' — extreme discount, check for major damage, leased land, unpermitted work, or title/tenant issues'
    elif price_flag == 'low':
        note += ' — priced low, ask if it is a bidding-war teaser, needs remodel work, or has a catch'
    return s, note, too_cheap, price_flag


def part_lot(h):
    t = h['tags']
    footprint = t.get('footprint_sqft')
    detached = t.get('detached_struct_sqft')
    corner = bool(t.get('corner_lot'))
    yard_dir = t.get('yard_dir')
    has_pool = h.get('has_pool') is True

    if h['type'] != 'SFR':
        return 15.0, 'Townhouse: no private yard of your own', False, None

    shared_bldg = bool(
        footprint and h['lot'] and h['sqft']
        and footprint >= 4500
        and footprint > 1.35 * h['lot']
        and footprint > 2.1 * h['sqft']
    )
    if shared_bldg:
        return 15.0, 'Shared multi-unit building listed as a house: no private yard for a backyard unit', True, 0

    if h['is_shared_hoa']:
        return 15.0, 'Shared lot in a homeowners association complex: no private yard of your own', False, 0

    if not h['lot']:
        return None, 'Lot size not listed', False, None

    if footprint is not None and 450 <= footprint <= min(0.85 * h['lot'], 1.65 * h['sqft']):
        free = h['lot'] - footprint
    else:
        free = h['lot'] - 0.75 * h['sqft']

    s = interp(free, [(0, 10), (1500, 40), (2500, 65), (3500, 85), (4500, 95), (6000, 100)])
    extras = []
    if corner:
        s += 8.0
        extras.append('corner lot')
    if detached is not None and detached >= 220:
        s += 6.0
        extras.append(f'detached {detached:,} sq ft structure')
    if yard_dir in ('S', 'SW', 'W', 'SE'):
        s += 2.0
        extras.append('sunny backyard')
    if has_pool:
        s -= 8.0
        extras.append('pool takes up yard space')

    s = clip(s, 0.0, 100.0)
    word = (
        'room for a backyard ADU' if free >= 2500
        else 'tight for a detached backyard ADU' if free >= 1500
        else 'little room for a backyard ADU'
    )
    note = f"{h['lot']:,.0f} sq ft lot (~{max(0, round(free)):,} sq ft open yard): {word}"
    if extras:
        note += ' (' + ', '.join(extras) + ')'
    return s, note, False, max(0, round(free))


def clean_school_name(name):
    """Strip parenthetical first names and verbose suffixes for plain-English display."""
    if not name:
        return None
    s = re.sub(r'\s*\([^)]*\)', '', str(name)).strip()
    s = re.sub(r'\s+', ' ', s)
    s = re.sub(r'\bElementary School$', 'Elem', s, flags=re.IGNORECASE)
    s = re.sub(r'\bElementary$', 'Elem', s, flags=re.IGNORECASE)
    s = re.sub(r'\bMiddle School$', 'Middle', s, flags=re.IGNORECASE)
    s = re.sub(r'\bIntermediate School$', 'Intermediate', s, flags=re.IGNORECASE)
    s = re.sub(r'\bHigh School$', 'High', s, flags=re.IGNORECASE)
    return s or None


def part_schools(h):
    """Assigned public school rating (60%), neighborhood stability (25%), parks & industrial buffer (15%)."""
    t = h['tags']
    school_score = t.get('school_score')
    tract_owner_pct = t.get('tract_owner_pct')
    tract_income = t.get('tract_income')
    tract_vacancy_pct = t.get('tract_vacancy_pct')
    park_ft = t.get('park_ft')
    park_name = t.get('park_name')
    industrial_ft = t.get('industrial_ft')

    if (
        school_score is None
        and tract_owner_pct is None
        and (tract_income is None or tract_income <= 0)
        and park_ft is None
    ):
        return None, 'No school or neighborhood data'

    # 1. Assigned public school rating (60% of check)
    s_school = clip(float(school_score), 0.0, 100.0) if school_score is not None else 75.0

    # 2. Neighborhood stability & buyer depth (25% of check)
    owner_c = (
        50.0 + 45.0 * math.tanh((float(tract_owner_pct) - 58.0) / 22.0)
        if tract_owner_pct is not None else None
    )
    inc_c = (
        50.0 + 40.0 * math.tanh(math.log(float(tract_income) / 110000.0) / 0.45)
        if tract_income is not None and tract_income > 0 else None
    )
    if owner_c is not None and inc_c is not None:
        s_nbhd = 0.70 * owner_c + 0.30 * inc_c
    elif owner_c is not None:
        s_nbhd = owner_c
    elif inc_c is not None:
        s_nbhd = inc_c
    else:
        s_nbhd = 70.0
    if tract_vacancy_pct is not None and tract_vacancy_pct >= 8.0:
        s_nbhd -= 5.0
    s_nbhd = clip(s_nbhd, 0.0, 100.0)

    # 3. Parks & industrial buffer (15% of check)
    s_park = 75.0
    if park_ft is not None:
        if park_ft <= 1320:
            s_park += 18.0
        elif park_ft <= 2640:
            s_park += 8.0
    if industrial_ft is not None:
        if industrial_ft <= 250:
            s_park -= 35.0
        elif industrial_ft <= 500:
            s_park -= 15.0
    s_park = clip(s_park, 0.0, 100.0)

    s = clip(0.60 * s_school + 0.25 * s_nbhd + 0.15 * s_park, 0.0, 100.0)

    # Plain-English explanation
    school_names = []
    for key in ('elem_school', 'mid_school', 'high_school'):
        cn = clean_school_name(t.get(key))
        if cn and cn not in school_names:
            school_names.append(cn)

    lead = ''
    if school_names:
        if len(school_names) == 1:
            joined = school_names[0]
        else:
            joined = ', '.join(school_names[:-1]) + ' & ' + school_names[-1]
        lead = f'Zoned to {joined}'
        if school_score is not None:
            lead += f' ({round(school_score)}/100)'
    elif school_score is not None:
        lead = f'Assigned public schools rated {round(school_score)}/100'

    details = []
    if tract_owner_pct is not None:
        details.append(f'{round(tract_owner_pct)}% homeowner neighborhood')
    if tract_vacancy_pct is not None and tract_vacancy_pct >= 8.0:
        details.append(f'{round(tract_vacancy_pct)}% vacant homes')
    if park_ft is not None and park_ft <= 2640:
        mins = max(1, round(park_ft / 264.0))
        pname = park_name or 'a neighborhood park'
        details.append(f'{mins}-min walk to {pname}')
    if industrial_ft is not None and industrial_ft <= 500:
        details.append(f'near an industrial zone ({industrial_ft} ft)')

    if lead and details:
        note = f"{lead}; {', '.join(details)}"
    elif lead:
        note = lead
    elif details:
        note = ', '.join(details)
    else:
        note = 'Typical neighborhood schools and parks'

    return s, note


def detect_recent_flip(h):
    """True if resold within 270 days at >= 1.20x the prior sale price."""
    ref_date = parse_date(h.get('listed_date')) or TODAY
    candidates = []
    if h.get('last_sale_date_obj') and h.get('last_sale_price'):
        candidates.append((h['last_sale_date_obj'], h['last_sale_price']))
    for prev in SOLD_BY_ADDR.get(h['addr_key'], []):
        candidates.append((prev['date'], prev['price']))
    for sd, sp in candidates:
        if not sp or sp < 150000:
            continue
        days_since = (ref_date - sd).days
        if 0 <= days_since <= 270 and h['price'] >= 1.20 * sp:
            return True
    return False


def part_bones(h):
    b = h['built']
    recent_flip = detect_recent_flip(h)
    if not b:
        return None, 'Year built not listed', recent_flip
    s = interp(b, [(1940, 46), (1960, 62), (1980, 75), (2000, 85), (2025, 92)])
    note = f'built {b:.0f}' + (' (test for lead paint and asbestos)' if b < 1978 else '')
    if h['beds'] and h['baths'] and h['baths'] < h['beds'] / 2.0:
        s -= 8.0
        note += f", {h['baths']:g} bath for {h['beds']:.0f} beds"
    if recent_flip:
        s -= 12.0
        note += ', recent quick-flip resale (check permits and workmanship)'
    return clip(s, 0.0, 100.0), note, recent_flip


def part_hazards(h):
    t = h['tags']
    if not t:
        return None, 'Not on the hazard maps', [], []
    s, notes, flags = 100.0, [], []
    lvl = t.get('flood_level')
    if lvl == 4:
        s -= 70.0
        notes.append('coastal flood zone: flood insurance required with a mortgage')
        flags.append('coastal flood zone')
    elif lvl == 3:
        s -= 50.0
        notes.append('mandatory flood-insurance zone')
        flags.append('flood insurance required')
    elif lvl == 2:
        notes.append('lower flood risk (flood insurance not required)')

    if t.get('tsunami'):
        s -= 25.0
        notes.append('in the tsunami evacuation area')
        flags.append('tsunami evacuation area')

    aw = t.get('active_well_ft')
    w = t.get('well_ft')
    if aw is not None and aw <= 300:
        s -= 55.0
        notes.append(f'unplugged oil well {aw} ft away')
        flags.append(f'unplugged oil well {aw} ft away')
    elif aw is not None and aw <= 600:
        s -= 25.0
        notes.append(f'unplugged oil well {aw} ft away')
        flags.append(f'unplugged oil well {aw} ft away')
    elif w is not None and w <= 100:
        s -= 45.0
        notes.append(f'plugged oil well {w} ft away: may sit on the lot')
        flags.append(f'plugged oil well {w} ft away')
    elif w is not None and w <= 200:
        s -= 20.0
        notes.append(f'plugged oil well {w} ft away')
        flags.append(f'plugged oil well {w} ft away')
    elif w is not None and w <= 300:
        s -= 10.0
        notes.append(f'plugged oil well {w} ft away')

    if t.get('liquefaction'):
        notes.append('soft-ground earthquake zone (as are 88% of local homes)')

    short = [n for n in notes if not n.startswith(('lower flood risk', 'soft-ground'))]
    return max(0.0, s), '; '.join(notes) or 'no flood, tsunami, or oil-well flags', flags, short


def part_road(h):
    t = h['tags']
    if t.get('busy_ft') is None:
        return None, 'No street data', [], []
    s, notes, flags = 100.0, [], []
    b = t['busy_ft']
    f = t.get('freeway_ft')
    p = t.get('hv_power_ft')
    r = t.get('rail_ft')
    retail = t.get('retail_adj_ft')
    ind = t.get('industrial_ft')

    bname = t.get('busy_name') or 'a major road'
    if b <= 150:
        s = min(s, 40.0)
        notes.append(f'right on or backing onto {bname} ({b} ft)')
        flags.append('busy road')
    elif b <= 300:
        s = min(s, 40.0 + (b - 150.0) * 35.0 / 150.0)
        notes.append(f'{b} ft from {bname}')
    elif b <= 450:
        s -= 10.0 * (450.0 - b) / 150.0

    fname = t.get('freeway_name') or 'a freeway'
    if f is not None:
        if f <= 150:
            s = min(s, 25.0)
            notes.append(f'{f} ft from {fname} (heavy noise and exhaust)')
            flags.append('next to a freeway')
        elif f <= 500:
            s = min(s, 45.0)
            notes.append(f'{f} ft from {fname}: air-quality guidance says avoid within 500 ft')
            flags.append('next to a freeway')
        elif f <= 800:
            s -= 18.0
            notes.append(f'{f} ft from {fname}')
            flags.append('near a freeway')
        elif f <= 1000:
            s -= 10.0
            notes.append(f'{f} ft from {fname}')

    if p is not None:
        if p <= 100:
            s = min(s, 30.0)
            notes.append(f'{p} ft from high-voltage power towers')
            flags.append('high-voltage power lines')
        elif p <= 150:
            s = min(s, 55.0)
            notes.append(f'{p} ft from high-voltage power towers')
            flags.append('high-voltage power lines')
        elif p <= 250:
            s -= 12.0
            notes.append(f'{p} ft from high-voltage power lines')

    if r is not None:
        if r <= 100:
            s = min(s, 30.0)
            notes.append(f'{r} ft from freight train tracks')
            flags.append('freight train tracks')
        elif r <= 200:
            s = min(s, 55.0)
            notes.append(f'{r} ft from freight train tracks')
            flags.append('freight train tracks')
        elif r <= 350:
            s -= 12.0
            notes.append(f'{r} ft from freight train tracks')

    if retail is not None and retail <= 150:
        s -= 12.0
        notes.append(f'backs onto a commercial shopping lot ({retail} ft)')

    if ind is not None and ind <= 200:
        s -= 15.0
        notes.append(f'next to an industrial warehouse lot ({ind} ft)')
        flags.append('borders an industrial zone')

    if t.get('cul_de_sac') and not flags:
        s = min(100.0, s + 5.0)
        notes.append('quiet dead-end street (cul-de-sac)')

    return clip(s, 0.0, 100.0), '; '.join(notes) or 'quiet street, away from busy roads and freeways', flags, notes


def part_resale(h, shared_building=False, recent_flip=False):
    """Shops, malls & resale: home appeal plus Goldilocks supermarket, mall & dining convenience."""
    t = h['tags']
    if h['type'] != 'SFR':
        s = 54.0
        desc = 'townhouse'
    elif shared_building or h['is_shared_hoa']:
        s = 58.0
        desc = 'shared-lot home'
    else:
        s = 74.0
        desc = 'house'

    b = h['beds']
    if b and 3 <= b <= 4:
        s += 8.0
        home_txt = f'{b:.0f}-bed {desc}'
    elif b and b >= 6:
        s -= 12.0
        home_txt = f'{b:.0f}-bed {desc} (fewer buyers)'
    elif b and b <= 2:
        s -= 8.0
        home_txt = f'{b:.0f}-bed {desc}'
    else:
        home_txt = f'{b:.0f}-bed {desc}' if b else desc

    hoa_txt = None
    if h['type'] == 'SFR':
        if h['hoa'] and h['hoa'] >= 150:
            s -= 10.0
            hoa_txt = f"${h['hoa']:.0f}/mo HOA"
        elif h['hoa'] and h['hoa'] >= 75:
            s -= 5.0
            hoa_txt = f"${h['hoa']:.0f}/mo HOA"
        else:
            hoa_txt = f"${h['hoa']:.0f}/mo HOA" if h['hoa'] else '$0 HOA'
    elif h['hoa']:
        hoa_txt = f"${h['hoa']:.0f}/mo HOA"

    if t.get('cul_de_sac'):
        s += 3.0
    if recent_flip:
        s -= 6.0

    retail = t.get('retail_adj_ft')
    g_mi = t.get('grocery_mi')
    g_name = t.get('grocery_name')
    g_1mi = t.get('groceries_1mi')
    m_mi = t.get('mall_mi')
    m_name = t.get('mall_name')
    dining = t.get('dining_half_mi')

    shop_note = ''
    if retail is not None and retail <= 120:
        s -= 8.0
        shop_note = f'backs onto a shopping lot ({retail} ft — parking and delivery noise)'
    else:
        if g_mi is not None:
            if g_mi <= 0.85:
                s += 9.0
            elif g_mi <= 1.4:
                s += 4.0
            elif g_mi > 1.6:
                s -= 8.0
        if g_1mi is not None and g_1mi >= 3:
            s += 3.0
        if m_mi is not None:
            if m_mi <= 1.5:
                s += 5.0
            elif m_mi <= 2.5:
                s += 2.0
        if dining is not None and dining >= 10:
            s += 3.0

        if g_mi is not None and g_name:
            if m_mi is not None and m_name and m_mi <= 2.5 and m_name.lower() != g_name.lower():
                if abs(m_mi - g_mi) <= 0.35:
                    shop_note = f'{g_mi:.1f} mi to {g_name} & {m_name}'
                else:
                    shop_note = f'{g_mi:.1f} mi to {g_name}, {m_mi:.1f} mi to {m_name}'
            else:
                shop_note = f'{g_mi:.1f} mi to {g_name}'
            if g_1mi is not None and g_1mi >= 2:
                shop_note += f' ({g_1mi} supermarkets within 1 mi)'
            elif g_1mi == 1:
                shop_note += ' (1 supermarket within 1 mi)'
        elif m_mi is not None and m_name:
            shop_note = f'{m_mi:.1f} mi to {m_name}'

    home_parts = [p for p in (hoa_txt, home_txt) if p]
    if shop_note and home_parts:
        note = f"{shop_note}; {', '.join(home_parts)}"
    elif shop_note:
        note = shop_note
    else:
        note = ', '.join(home_parts) or desc

    return clip(s, 0.0, 100.0), note


# ---------- Safety caps (post-sum) ----------
def apply_safety_caps(h, v, raw_score, shared_building):
    """Apply realtor deal-breaker safety caps. Returns (capped_score, cap_reason)."""
    t = h['tags']
    caps = []
    major_flags = 0

    if v and h['price'] > v['value'] * 1.15:
        caps.append((39, 'asking more than 15% over similar nearby sales'))

    lvl = t.get('flood_level')
    if lvl == 4:
        caps.append((54, 'in a coastal flood-insurance zone'))
        major_flags += 1
    elif lvl == 3:
        under_pct = ((v['value'] - h['price']) / v['value']) if v else 0.0
        caps.append((68 if under_pct < 0.10 else 74, 'in a mandatory flood-insurance zone'))
        major_flags += 1

    aw = t.get('active_well_ft')
    w = t.get('well_ft')
    if aw is not None and aw <= 300:
        caps.append((64, f'within {aw} ft of an unplugged oil well'))
        major_flags += 1
    elif aw is not None and aw <= 600:
        caps.append((79, f'within {aw} ft of an unplugged oil well'))
        major_flags += 1
    elif w is not None and w <= 100:
        caps.append((68, f'within {w} ft of a plugged oil well'))
        major_flags += 1
    elif w is not None and w <= 200:
        caps.append((82, f'within {w} ft of a plugged oil well'))

    p = t.get('hv_power_ft')
    if p is not None and p <= 100:
        caps.append((54, f'within {p} ft of high-voltage power towers'))
        major_flags += 1
    elif p is not None and p <= 150:
        caps.append((79, f'within {p} ft of high-voltage power towers'))
        major_flags += 1

    r = t.get('rail_ft')
    if r is not None and r <= 100:
        caps.append((54, f'within {r} ft of freight train tracks'))
        major_flags += 1
    elif r is not None and r <= 200:
        caps.append((76, f'within {r} ft of freight train tracks'))
        major_flags += 1

    f = t.get('freeway_ft')
    if f is not None and f <= 150:
        caps.append((54, f'within {f} ft of a freeway'))
        major_flags += 1
    elif f is not None and f <= 500:
        caps.append((68, f'within {f} ft of a freeway'))
        major_flags += 1
    elif f is not None and f <= 800:
        caps.append((82, f'within {f} ft of a freeway'))

    b = t.get('busy_ft')
    if b is not None and b <= 150:
        caps.append((78, f'right on a busy multi-lane road ({b} ft away)'))
        major_flags += 1

    ind = t.get('industrial_ft')
    if ind is not None and ind <= 150:
        caps.append((76, 'bordering an industrial warehouse lot'))
        major_flags += 1

    if shared_building:
        caps.append((78, 'in a shared multi-unit building listed as a house'))
        major_flags += 1

    if major_flags >= 2:
        caps.append((62, 'with 2 or more major location or safety flags'))

    if not caps:
        return raw_score, None

    best_cap, best_reason = min(caps, key=lambda x: x[0])
    if best_cap < raw_score:
        return best_cap, best_reason
    return raw_score, None


# ---------- Log-logistic DOM survival percentile by (city, price_tier) ----------
city_prices = {}
for h in active:
    if h['price'] and h['city']:
        city_prices.setdefault(h['city'], []).append(h['price'])
city_med_price = {c: st.median(v) for c, v in city_prices.items()}

dom_buckets = {}
city_dom_all = {}
all_doms = []
for h in active:
    if h['dom'] is None or h['dom'] < 0:
        continue
    all_doms.append(h['dom'])
    city_dom_all.setdefault(h['city'], []).append(h['dom'])
    tier = 'high' if (h['price'] or 0) >= city_med_price.get(h['city'], 0) else 'low'
    dom_buckets.setdefault((h['city'], tier), []).append(h['dom'])

GLOBAL_DOM_MED = max(14.0, st.median(all_doms)) if all_doms else 28.0


def dom_stale_pct(h):
    """Log-logistic days-on-market survival percentile in (0, 1) by (city, price_tier)."""
    if h['dom'] is None:
        return 0.35
    tier = 'high' if (h['price'] or 0) >= city_med_price.get(h['city'], 0) else 'low'
    bucket = dom_buckets.get((h['city'], tier), [])
    if len(bucket) < 8:
        bucket = city_dom_all.get(h['city'], [])
    m = max(14.0, st.median(bucket)) if len(bucket) >= 5 else GLOBAL_DOM_MED
    beta = 1.65
    d = max(1.0, float(h['dom']))
    return 1.0 / (1.0 + (m / d) ** beta)


# ---------- Weights, city $/sqft benchmarks, and active grading ----------
W = {
    'price': 0.30,
    'lot': 0.18,
    'schools': 0.15,
    'bones': 0.12,
    'hazards': 0.09,
    'road': 0.08,
    'resale': 0.08,
}
LADDER = [(85, 'Excellent'), (70, 'Good'), (55, 'Fair'), (40, 'Weak'), (0, 'Avoid')]


def own_lot(h):
    return h['type'] == 'SFR' and bool(h['lot']) and not h['is_shared_hoa']


city_pp = {}
for h in active:
    if own_lot(h) and h['sqft'] and h['price']:
        city_pp.setdefault(h['city'], []).append((h['price'] / h['sqft'], h['price'] / h['lot']))
city_pp = {c: (st.median(a for a, _ in v), st.median(b for _, b in v)) for c, v in city_pp.items() if len(v) >= 5}


graded = []
for h in active:
    if h['type'] == 'OTHER' or not h['sqft'] or not h['price']:
        continue
    t = h['tags']
    v = value(h, sold, TODAY)

    p_price_val, why_price, too_cheap, price_flag = part_price(h['price'], v)
    p_lot_val, why_lot, shared_building, free_yard = part_lot(h)
    p_schools_val, why_schools = part_schools(h)
    p_bones_val, why_bones, recent_flip = part_bones(h)
    ph = part_hazards(h)
    pr = part_road(h)
    p_resale_val, why_resale = part_resale(h, shared_building=shared_building, recent_flip=recent_flip)

    parts = {
        'price': (p_price_val, why_price),
        'lot': (p_lot_val, why_lot),
        'schools': (p_schools_val, why_schools),
        'bones': (p_bones_val, why_bones),
        'hazards': ph[:2],
        'road': pr[:2],
        'resale': (p_resale_val, why_resale),
    }
    flags = (ph[2] if len(ph) > 2 else []) + (pr[2] if len(pr) > 2 else [])
    if shared_building:
        flags.append('shared multi-unit building')
    if recent_flip:
        flags.append('recent quick flip')
    extra = (ph[3] if len(ph) > 3 else []) + (pr[3] if len(pr) > 3 else [])

    have = {k: p for k, p in parts.items() if p[0] is not None}
    if v:
        raw_score = round(sum(W[k] * p[0] for k, p in have.items()) / sum(W[k] for k in have))
        score, cap_reason = apply_safety_caps(h, v, raw_score, shared_building)
    else:
        raw_score, score, cap_reason = None, None, None

    # Flood insurance & monthly costs
    lvl = t.get('flood_level')
    flood_ins_mo = 450 if lvl == 4 else (250 if lvl == 3 else 0)
    monthly_now = round(calc_monthly(h['price'], RATE_NOW, h['hoa'], flood_ins_mo), -1)
    monthly_low_rate = round(calc_monthly(h['price'], RATE_LOW, h['hoa'], flood_ins_mo), -1)

    # Bargaining, offer price, 2-point seller loan-rate credit, Prop 13
    stale_pct = dom_stale_pct(h)
    comp_rate = v['comp_rate'] if v else round(pmms_avg(TODAY, 13), 2)
    if v:
        anchor = min(h['price'], v['value'])
        disc_pct = 1.5 + 4.0 * stale_pct
        if h['price_cuts'] >= 1:
            disc_pct += 1.0
        if h['price'] > v['value'] * 1.03:
            disc_pct += 1.0
        if RATE_NOW >= 6.50:
            disc_pct += 1.0
        disc_pct = clip(disc_pct, 1.5, 8.5)
        offer = round(anchor * (1.0 - disc_pct / 100.0), -3)
        offer_discount_pct = round(max(0.0, (h['price'] - offer) / h['price'] * 100.0), 1)
        monthly_offer = round(calc_monthly(offer, RATE_NOW, h['hoa'], flood_ins_mo), -1)
        ceiling_estimate = round(v['ceiling'], -3)
    else:
        offer = offer_discount_pct = monthly_offer = None
        ceiling_estimate = None

    dom = h['dom']
    over_pct = ((h['price'] - v['value']) / v['value']) if v else 0.0
    if stale_pct >= 0.65 or (dom is not None and dom >= 45) or over_pct >= 0.05 or h['price_cuts'] >= 2:
        bargain_leverage = 'strong'
    elif stale_pct >= 0.35 or (dom is not None and dom >= 21) or over_pct >= 0.01 or h['price_cuts'] >= 1:
        bargain_leverage = 'moderate'
    else:
        bargain_leverage = 'tight'

    base_price = offer or h['price']
    buydown_credit = round(base_price * (1.0 - DOWN) * 0.02, -2)
    buydown_rate = round(max(4.25, RATE_NOW - 0.50), 2)
    monthly_buydown = round(calc_monthly(base_price, buydown_rate, h['hoa'], flood_ins_mo), -1)

    if offer is not None:
        buy_now_refi_win_mo = round(max(0.0, monthly_offer - calc_monthly(offer, RATE_LOW, h['hoa'], flood_ins_mo)), -1)
        prop13_annual_save = round(max(0.0, (h['price'] - offer) * CA_TAX_RATE))
    else:
        buy_now_refi_win_mo = round(max(0.0, monthly_now - monthly_low_rate), -1)
        prop13_annual_save = None

    # Plain-English bargain note (no jargon)
    dom_str = f'Listed {int(dom)} days' if dom is not None else 'On the market now'
    if bargain_leverage == 'strong':
        if offer is not None:
            bargain_note = (
                f"{dom_str} — strong room to offer ${offer:,.0f} or ask the seller to put "
                f"${buydown_credit:,.0f} toward lowering your loan rate to {buydown_rate:.2f}%."
            )
        else:
            bargain_note = (
                f"{dom_str} — strong room to negotiate a lower price or ask the seller to put "
                f"${buydown_credit:,.0f} toward lowering your loan rate to {buydown_rate:.2f}%."
            )
    elif bargain_leverage == 'moderate':
        bargain_note = (
            f"{dom_str} — some room to negotiate or ask the seller to put "
            f"${buydown_credit:,.0f} toward lowering your loan rate to {buydown_rate:.2f}%."
        )
    else:
        bargain_note = (
            f"{dom_str} — fresh or sharply priced; less room on price, so consider asking the seller "
            f"to put ${buydown_credit:,.0f} toward lowering your loan rate to {buydown_rate:.2f}%."
        )

    # Rental & ADU economics (HUD SAFMR by ZIP + bedrooms, with ZORI rough-guess fallback)
    base_rent, zip_rent_growth_pct = zip_rent_base(h['zip'], h['city'])
    hud_rent = hud_safmr_lookup(h['zip'], h['city'], h['beds'])
    if hud_rent:
        # Across 18 OC houses, HUD 40th-pct gross rent closely matches asking rent (median ratio 1.001).
        # Townhouses lack the detached-house premium, so scale by 0.92.
        adj_hud = hud_rent * (1.0 if h['type'] == 'SFR' else 0.92)
        rent_house = round(adj_hud / 50.0) * 50
        rent_house_low = round(adj_hud * 0.88 / 50.0) * 50
        rent_house_high = round(adj_hud * 1.12 / 50.0) * 50
        rent_source = f'hud_safmr_{hud_safmr_fy.lower()}'
        rent_is_rough_guess = False
    elif base_rent:
        size_rent_scale = (clip(h['sqft'], 800.0, 3500.0) / 1800.0) ** 0.35
        type_rent_scale = 1.0 if h['type'] == 'SFR' else 0.88
        raw_zori = base_rent * size_rent_scale * type_rent_scale
        rent_house = round(raw_zori / 50.0) * 50
        rent_house_low = round(raw_zori * 0.85 / 50.0) * 50
        rent_house_high = round(raw_zori * 1.15 / 50.0) * 50
        rent_source = 'zori_fallback'
        rent_is_rough_guess = True
    else:
        rent_house = rent_house_low = rent_house_high = None
        rent_source = None
        rent_is_rough_guess = True

    detached_sqft = t.get('detached_struct_sqft')
    adu_eligible = (
        h['type'] == 'SFR'
        and not shared_building
        and not h['is_shared_hoa']
        and free_yard is not None
        and free_yard >= 1500
    )
    if adu_eligible:
        adu_build_cost = 125000 if (detached_sqft is not None and detached_sqft >= 220) else 250000
        adu_1br = hud_safmr_lookup(h['zip'], h['city'], 1)
        if adu_1br:
            rent_adu = round((adu_1br * 0.90) / 50.0) * 50
        else:
            rent_adu = round(((rent_house * 0.62) if rent_house else 2400.0) / 50.0) * 50
        adu_loan_monthly = round(adu_build_cost * pmt_factor(RATE_NOW), -1)
    else:
        adu_build_cost = None
        rent_adu = None
        adu_loan_monthly = None

    ref_monthly = monthly_offer if monthly_offer is not None else monthly_now
    if rent_house is not None and rent_adu is not None:
        net_monthly_with_adu = round(ref_monthly + (adu_loan_monthly or 0.0) - rent_house - rent_adu)
        breakeven_rate = solve_breakeven_rate(
            base_price, rent_house + rent_adu, h['hoa'], flood_ins_mo, adu_build_cost or 0
        )
    elif rent_house is not None:
        net_monthly_with_adu = None
        breakeven_rate = solve_breakeven_rate(base_price, rent_house, h['hoa'], flood_ins_mo)
    else:
        net_monthly_with_adu = None
        breakeven_rate = None

    nearby_resales = find_nearby_resales(h, RESALE_PAIRS, today=TODAY, public_only=True)
    recent_sales_gap = h['city'] not in REDFIN_SOLD_CITIES
    condition = 'unknown'
    condition_quote = None
    repairs = estimate_repairs(h['sqft'], condition=condition)

    row = {
        'id': h['id'],
        'address': h['addr'],
        'city': h['city'],
        'zip': h['zip'],
        'type': 'House' if h['type'] == 'SFR' else 'Townhouse',
        'beds': h['beds'],
        'baths': h['baths'],
        'sqft': h['sqft'],
        'lot': h['lot'],
        'built': h['built'],
        'hoa': h['hoa'],
        'asking': h['price'],
        'original_price': h['original_price'],
        'price_cuts': h['price_cuts'],
        'listed_date': h['listed_date'],
        'last_sale_date': h['last_sale_date'],
        'last_sale_price': h['last_sale_price'],
        'has_pool': h['has_pool'],
        'days_listed': h['dom'],
        'url': h['url'],
        'source': h['source'],
        'lat': h['lat'],
        'lon': h['lon'],
        'estimate': round(v['value'], -3) if v else None,
        'estimate_low': v['low'] if v else None,
        'estimate_high': v['high'] if v else None,
        'ceiling_estimate': ceiling_estimate,
        'miss_pct': v['miss_pct'] if v else None,
        'estimate_confidence': v['conf'] if v else 'none',
        'comps_used': v['n'] if v else 0,
        'comps': v['comps'] if v else None,
        'nearby_resales': nearby_resales,
        'recent_sales_gap': recent_sales_gap,
        'condition': condition,
        'condition_quote': condition_quote,
        'repair_light_low': repairs['light_low'] if repairs else None,
        'repair_light_high': repairs['light_high'] if repairs else None,
        'repair_mid_low': repairs['mid_low'] if repairs else None,
        'repair_mid_high': repairs['mid_high'] if repairs else None,
        'offer': offer,
        'offer_discount_pct': offer_discount_pct,
        'raw_score': raw_score,
        'score': score,
        'cap_reason': cap_reason,
        'label': next(l for th, l in LADDER if score >= th) if score is not None else 'No score yet',
        'too_cheap': too_cheap,
        'price_flag': price_flag,
        'recent_flip': recent_flip,
        'checks_with_data': len(have),
        'checks_total': len(parts),
        'flags': ', '.join(flags) or None,
        'busy_ft': t.get('busy_ft'),
        'freeway_ft': t.get('freeway_ft'),
        'well_ft': t.get('well_ft'),
        'active_well_ft': t.get('active_well_ft'),
        'rail_ft': t.get('rail_ft'),
        'hv_power_ft': t.get('hv_power_ft'),
        'corner_lot': bool(t.get('corner_lot')),
        'cul_de_sac': bool(t.get('cul_de_sac')),
        'detached_struct_sqft': detached_sqft,
        'shared_building': shared_building,
        'free_yard': free_yard,
        'flood': t.get('flood'),
        'flood_ins_mo': flood_ins_mo,
        'tsunami': t.get('tsunami'),
        'school_score': t.get('school_score'),
        'elem_school': t.get('elem_school'),
        'mid_school': t.get('mid_school'),
        'high_school': t.get('high_school'),
        'school_district': t.get('school_district'),
        'tract_owner_pct': t.get('tract_owner_pct'),
        'tract_vacancy_pct': t.get('tract_vacancy_pct'),
        'park_ft': t.get('park_ft'),
        'park_name': t.get('park_name'),
        'grocery_mi': t.get('grocery_mi'),
        'grocery_name': t.get('grocery_name'),
        'groceries_1mi': t.get('groceries_1mi'),
        'mall_mi': t.get('mall_mi'),
        'mall_name': t.get('mall_name'),
        'dining_half_mi': t.get('dining_half_mi'),
        'retail_adj_ft': t.get('retail_adj_ft'),
        'industrial_ft': t.get('industrial_ft'),
        'per_sqft': round(h['price'] / h['sqft']) if h['sqft'] else None,
        'per_lot_sqft': round(h['price'] / h['lot']) if own_lot(h) else None,
        'per_sqft_vs_city': round(100 * (h['price'] / h['sqft'] / city_pp[h['city']][0] - 1)) if h['city'] in city_pp and h['type'] == 'SFR' else None,
        'per_lot_vs_city': round(100 * (h['price'] / h['lot'] / city_pp[h['city']][1] - 1)) if h['city'] in city_pp and own_lot(h) else None,
        'rate_now': RATE_NOW,
        'rate_low': RATE_LOW,
        'comp_rate': comp_rate,
        'monthly': monthly_now,
        'monthly_low_rate': monthly_low_rate,
        'monthly_offer': monthly_offer,
        'buydown_credit': buydown_credit,
        'buydown_rate': buydown_rate,
        'monthly_buydown': monthly_buydown,
        'buy_now_refi_win_mo': buy_now_refi_win_mo,
        'prop13_annual_save': prop13_annual_save,
        'bargain_leverage': bargain_leverage,
        'bargain_note': bargain_note,
        'rent_house': rent_house,
        'rent_house_low': rent_house_low,
        'rent_house_high': rent_house_high,
        'rent_source': rent_source,
        'rent_is_rough_guess': rent_is_rough_guess,
        'rent_adu': rent_adu,
        'adu_build_cost': adu_build_cost,
        'adu_loan_monthly': adu_loan_monthly,
        'net_monthly_with_adu': net_monthly_with_adu,
        'breakeven_rate': breakeven_rate,
        'zip_rent_growth_pct': zip_rent_growth_pct,
    }
    for k, p in parts.items():
        row['p_' + k] = None if p[0] is None else round(p[0])
        row['why_' + k] = p[1]
    row['reasons'] = (
        '; '.join(p[1] for k, p in parts.items() if k in ('price', 'lot', 'schools', 'bones') and p[0] is not None)
        + ''.join('; ' + n for n in extra)
        or 'No estimate, lot or age data'
    )
    graded.append(row)

graded.sort(key=lambda r: (r['score'] is None, -(r['score'] or 0), r['asking']))


def meta(src):
    return [
        {'label': 'grader.py', 'value': open(__file__).read(), 'type': 'code', 'lang': 'python'},
        {'label': 'Input', 'value': src},
    ]


SRC = (
    f"Graded on {TODAY.isoformat()} from {', '.join(SOURCES) or 'local'} listings/sales "
    f"({len(active)} active, {len(sold)} normal sold homes, {FILTERED_OUT_SOLD} non-market deeds filtered) "
    "with local home-value and rent indexes, 30-year mortgage rate history, and public school, neighborhood, "
    "park, shopping, flood, quake, oil-well, street, rail, power-line, and satellite building maps."
)
json.dump({'rows': graded, 'meta': meta(SRC)}, open(os.path.join(OUT, 'listings.json'), 'w'), indent=1)
json.dump({'rows': test_rows, 'meta': meta(SRC)}, open(os.path.join(OUT, 'test.json'), 'w'), indent=1)
json.dump({'rows': [m_spec, m_v2, m_v4], 'meta': meta(SRC)}, open(os.path.join(OUT, 'methods.json'), 'w'), indent=1)
json.dump({'rows': list(by_conf.values()), 'meta': meta(SRC)}, open(os.path.join(OUT, 'confidence.json'), 'w'), indent=1)

print(f'sold usable {len(sold)} (filtered {FILTERED_OUT_SOLD}) active {len(active)} graded {len(graded)}')
print(m_spec)
print(m_v2)
print(m_v4)
for c in by_conf.values():
    print(c)
print(
    'with estimate', sum(1 for g in graded if g['estimate']),
    'by city', {
        c: (
            sum(1 for g in graded if g['city'] == c and g['estimate']),
            sum(1 for g in graded if g['city'] == c),
        )
        for c in sorted(set(g['city'] for g in graded))
    },
)
print(Counter(g['label'] for g in graded))
for g in graded[:10]:
    cap = f" [CAP from {g['raw_score']}: {g['cap_reason']}]" if g['cap_reason'] else ''
    print(
        f"{g['score'] if g['score'] is not None else '-':>3} {g['label']:<9} "
        f"${g['asking']/1e6:.2f}M est {('$%.2fM' % (g['estimate']/1e6)) if g['estimate'] else '   —  '} "
        f"{g['estimate_confidence']:<6} {g['address']}, {g['city']}{cap}"
    )
