"""Pull active listings and recent sold comps from RentCast API (free Developer tier: 50 calls/mo).

Writes Redfin-compatible CSVs into data/rentcast/ so tools/hazards.py, tools/roads.py, and grader.py
work identically with RentCast data, manual Redfin CSVs, or both combined.

Examples:
  python3 tools/fetch_rentcast.py --dry-run
  python3 tools/fetch_rentcast.py --mode all --sold-days 14
  python3 tools/fetch_rentcast.py --mode sold --sold-days 365 --max-calls 8   # initial backfill
  python3 tools/fetch_rentcast.py --address "13631 Sutter Dr, Westminster, CA 92683"
"""
import argparse
import csv
import json
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKETS_PATH = os.path.join(HERE, 'config', 'markets.json')
OUT_DIR = os.path.join(HERE, 'data', 'rentcast')
API_BASE = 'https://api.rentcast.io/v1'
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'

CSV_FIELDS = [
    'SALE TYPE', 'SOLD DATE', 'PROPERTY TYPE', 'ADDRESS', 'CITY', 'STATE OR PROVINCE',
    'ZIP OR POSTAL CODE', 'PRICE', 'BEDS', 'BATHS', 'SQUARE FEET', 'LOT SIZE',
    'YEAR BUILT', 'DAYS ON MARKET', 'HOA/MONTH', 'STATUS', URLCOL, 'LATITUDE', 'LONGITUDE',
]

TYPE_MAP = {
    'Single Family': 'Single Family Residential',
    'Single Family Residential': 'Single Family Residential',
    'Townhouse': 'Townhouse',
    'Townhome': 'Townhouse',
}


def load_market(market_id=None):
    cfg = json.load(open(MARKETS_PATH))
    mid = market_id or os.environ.get('MARKET_ID') or cfg['default_market']
    if mid not in cfg['markets']:
        raise SystemExit(f'Unknown market_id {mid!r}. Available: {list(cfg["markets"])}')
    return mid, cfg['markets'][mid]


def zillow_url(addr, city, state, zip_code):
    parts = [p.strip() for p in (addr, city, state, zip_code) if p and str(p).strip()]
    slug = re.sub(r'[^A-Za-z0-9]+', '-', ' '.join(parts)).strip('-')
    return f'https://www.zillow.com/homes/{slug}_rb/' if slug else ''


def parse_iso_date(val):
    if not val:
        return None
    s = str(val).strip()[:10]
    try:
        return datetime.strptime(s, '%Y-%m-%d').date()
    except ValueError:
        return None


def fmt_redfin_date(d):
    return d.strftime('%B-%d-%Y') if d else ''


def normalize_type(raw):
    if not raw:
        return ''
    return TYPE_MAP.get(str(raw).strip(), str(raw).strip())


def hoa_fee(rec):
    hoa = rec.get('hoa')
    if isinstance(hoa, dict):
        return hoa.get('fee', '')
    return hoa if hoa is not None else ''


def listing_to_row(rec):
    addr = rec.get('addressLine1') or ''
    city = rec.get('city') or ''
    state = rec.get('state') or 'CA'
    z = str(rec.get('zipCode') or '')[:5]
    return {
        'SALE TYPE': 'MLS Listing',
        'SOLD DATE': '',
        'PROPERTY TYPE': normalize_type(rec.get('propertyType')),
        'ADDRESS': addr,
        'CITY': city,
        'STATE OR PROVINCE': state,
        'ZIP OR POSTAL CODE': z,
        'PRICE': rec.get('price') if rec.get('price') is not None else '',
        'BEDS': rec.get('bedrooms') if rec.get('bedrooms') is not None else '',
        'BATHS': rec.get('bathrooms') if rec.get('bathrooms') is not None else '',
        'SQUARE FEET': rec.get('squareFootage') if rec.get('squareFootage') is not None else '',
        'LOT SIZE': rec.get('lotSize') if rec.get('lotSize') is not None else '',
        'YEAR BUILT': rec.get('yearBuilt') if rec.get('yearBuilt') is not None else '',
        'DAYS ON MARKET': rec.get('daysOnMarket') if rec.get('daysOnMarket') is not None else '',
        'HOA/MONTH': hoa_fee(rec),
        'STATUS': rec.get('status') or 'Active',
        URLCOL: zillow_url(addr, city, state, z),
        'LATITUDE': rec.get('latitude') if rec.get('latitude') is not None else '',
        'LONGITUDE': rec.get('longitude') if rec.get('longitude') is not None else '',
    }


def sold_to_row(rec):
    addr = rec.get('addressLine1') or ''
    city = rec.get('city') or ''
    state = rec.get('state') or 'CA'
    z = str(rec.get('zipCode') or '')[:5]
    sd = parse_iso_date(rec.get('lastSaleDate'))
    return {
        'SALE TYPE': 'PAST SALE',
        'SOLD DATE': fmt_redfin_date(sd),
        'PROPERTY TYPE': normalize_type(rec.get('propertyType')),
        'ADDRESS': addr,
        'CITY': city,
        'STATE OR PROVINCE': state,
        'ZIP OR POSTAL CODE': z,
        'PRICE': rec.get('lastSalePrice') if rec.get('lastSalePrice') is not None else '',
        'BEDS': rec.get('bedrooms') if rec.get('bedrooms') is not None else '',
        'BATHS': rec.get('bathrooms') if rec.get('bathrooms') is not None else '',
        'SQUARE FEET': rec.get('squareFootage') if rec.get('squareFootage') is not None else '',
        'LOT SIZE': rec.get('lotSize') if rec.get('lotSize') is not None else '',
        'YEAR BUILT': rec.get('yearBuilt') if rec.get('yearBuilt') is not None else '',
        'DAYS ON MARKET': '',
        'HOA/MONTH': hoa_fee(rec),
        'STATUS': 'Sold',
        URLCOL: zillow_url(addr, city, state, z),
        'LATITUDE': rec.get('latitude') if rec.get('latitude') is not None else '',
        'LONGITUDE': rec.get('longitude') if rec.get('longitude') is not None else '',
    }


def norm_key(addr, city, sold_date=''):
    a = re.sub(r'[^a-z0-9]+', '', (addr or '').lower())
    c = re.sub(r'[^a-z0-9]+', '', (city or '').lower())
    return (a, c, sold_date or '')


class RentCastClient:
    def __init__(self, api_key, max_calls=8, dry_run=False):
        self.api_key = api_key
        self.max_calls = max_calls
        self.dry_run = dry_run
        self.calls_used = 0

    def get(self, path, params):
        if self.calls_used >= self.max_calls:
            print(f'fetch_rentcast: reached --max-calls cap ({self.max_calls}); stopping.', file=sys.stderr)
            return None
        qs = urllib.parse.urlencode({k: v for k, v in params.items() if v is not None})
        url = f'{API_BASE}{path}?{qs}'
        self.calls_used += 1
        if self.dry_run:
            print(f'[dry-run call {self.calls_used}/{self.max_calls}] GET {url}', file=sys.stderr)
            return []
        req = urllib.request.Request(url, headers={
            'Accept': 'application/json',
            'X-Api-Key': self.api_key,
            'User-Agent': 'aurelian-house-grader',
        })
        try:
            with urllib.request.urlopen(req, timeout=60) as resp:
                data = json.load(resp)
                return data if isinstance(data, list) else ([data] if data else [])
        except urllib.error.HTTPError as e:
            body = e.read(300).decode('utf-8', 'replace')
            raise SystemExit(f'RentCast API HTTP {e.code} on {path}: {body}')

    def get_paginated(self, path, base_params, limit=500):
        rows, offset = [], 0
        while self.calls_used < self.max_calls:
            params = dict(base_params, limit=limit, offset=offset)
            batch = self.get(path, params)
            if batch is None:
                break
            rows.extend(batch)
            if self.dry_run or len(batch) < limit:
                break
            offset += limit
        return rows


def filter_market_rows(rows, cities_lower):
    out = []
    for r in rows:
        if not r.get('ADDRESS'):
            continue
        if cities_lower and (r.get('CITY') or '').strip().lower() not in cities_lower:
            continue
        if r.get('PROPERTY TYPE') not in ('Single Family Residential', 'Townhouse'):
            continue
        out.append(r)
    return out


def write_csv(path, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
        w.writeheader()
        w.writerows(rows)


def merge_sold_history(path, new_rows, keep_days=400, today=None):
    today = today or date.today()
    cutoff = today - timedelta(days=keep_days)
    by_key = {}
    if os.path.exists(path):
        with open(path, newline='') as f:
            for r in csv.DictReader(f):
                try:
                    sd = datetime.strptime(r['SOLD DATE'], '%B-%d-%Y').date()
                except (ValueError, KeyError):
                    continue
                if sd >= cutoff:
                    by_key[norm_key(r['ADDRESS'], r['CITY'], r['SOLD DATE'])] = r
    before = len(by_key)
    for r in new_rows:
        if not r.get('SOLD DATE') or not r.get('PRICE') or not r.get('SQUARE FEET'):
            continue
        try:
            sd = datetime.strptime(r['SOLD DATE'], '%B-%d-%Y').date()
        except ValueError:
            continue
        if sd >= cutoff:
            by_key[norm_key(r['ADDRESS'], r['CITY'], r['SOLD DATE'])] = r
    merged = sorted(by_key.values(), key=lambda r: (r['SOLD DATE'], r['CITY'], r['ADDRESS']))
    write_csv(path, merged)
    return len(merged), len(merged) - before


def merge_active_row(path, new_rows):
    by_key = {}
    if os.path.exists(path):
        with open(path, newline='') as f:
            for r in csv.DictReader(f):
                by_key[norm_key(r['ADDRESS'], r['CITY'])] = r
    for r in new_rows:
        by_key[norm_key(r['ADDRESS'], r['CITY'])] = r
    merged = sorted(by_key.values(), key=lambda r: (r['CITY'], r['ADDRESS']))
    write_csv(path, merged)
    return len(merged)


def main():
    p = argparse.ArgumentParser(description='Fetch active listings and sold comps from RentCast API.')
    p.add_argument('--market', default=None, help='Market ID in config/markets.json (default: oc-west)')
    p.add_argument('--mode', choices=('active', 'sold', 'all'), default='all')
    p.add_argument('--sold-days', type=int, default=int(os.environ.get('SOLD_DAYS', '14')),
                   help='Lookback window in days for sold comps (use 365 for initial backfill)')
    p.add_argument('--address', default=os.environ.get('TARGET_ADDRESS', '').strip() or None,
                   help='Ad-hoc single-address lookup (1 API call)')
    p.add_argument('--max-calls', type=int, default=int(os.environ.get('MAX_RENTCAST_CALLS', '8')),
                   help='Hard per-run API call cap to protect free tier (default: 8)')
    p.add_argument('--dry-run', action='store_true', help='Print planned API calls without making requests')
    args = p.parse_args()

    api_key = os.environ.get('RENTCAST_API_KEY', '').strip()
    if not api_key and not args.dry_run:
        raise SystemExit('RENTCAST_API_KEY is not set. Pass --dry-run to preview calls, or set RENTCAST_API_KEY.')

    market_id, market = load_market(args.market)
    cities_lower = {c.lower() for c in market['cities']}
    center = market['center']
    client = RentCastClient(api_key, max_calls=args.max_calls, dry_run=args.dry_run)

    active_path = os.path.join(OUT_DIR, 'active.csv')
    sold_path = os.path.join(OUT_DIR, 'sold_history.csv')
    meta = {
        'market_id': market_id,
        'mode': 'address' if args.address else args.mode,
        'fetched_at': datetime.now(timezone.utc).isoformat(),
        'dry_run': args.dry_run,
        'calls_used': 0,
        'active_count': 0,
        'sold_total': 0,
        'sold_added': 0,
    }

    if args.address:
        raw = client.get('/listings/sale', {'address': args.address, 'status': 'Active', 'limit': 5}) or []
        rows = [listing_to_row(r) for r in raw if r.get('addressLine1')]
        if not args.dry_run and rows:
            meta['active_count'] = merge_active_row(active_path, rows)
        print(f'fetch_rentcast: address={args.address!r} matched={len(rows)} calls={client.calls_used}', file=sys.stderr)
    else:
        if args.mode in ('active', 'all'):
            raw_active = client.get_paginated('/listings/sale', {
                'latitude': center['lat'],
                'longitude': center['lon'],
                'radius': center['radius_miles'],
                'status': 'Active',
            })
            active_rows = filter_market_rows([listing_to_row(r) for r in raw_active], cities_lower)
            if not args.dry_run:
                write_csv(active_path, active_rows)
            meta['active_count'] = len(active_rows)
            print(f'fetch_rentcast: active={len(active_rows)} (raw={len(raw_active)})', file=sys.stderr)

        if args.mode in ('sold', 'all'):
            raw_sold = client.get_paginated('/properties', {
                'latitude': center['lat'],
                'longitude': center['lon'],
                'radius': center['radius_miles'],
                'saleDateRange': args.sold_days,
            })
            sold_rows = filter_market_rows([sold_to_row(r) for r in raw_sold], cities_lower)
            if not args.dry_run:
                total, added = merge_sold_history(sold_path, sold_rows)
                meta['sold_total'], meta['sold_added'] = total, added
            print(f'fetch_rentcast: sold_fetched={len(sold_rows)} (raw={len(raw_sold)}) sold_total={meta["sold_total"]} (+{meta["sold_added"]})', file=sys.stderr)

    meta['calls_used'] = client.calls_used
    if not args.dry_run:
        os.makedirs(OUT_DIR, exist_ok=True)
        json.dump(meta, open(os.path.join(OUT_DIR, 'meta.json'), 'w'), indent=2)
    print(json.dumps(meta))


if __name__ == '__main__':
    main()
