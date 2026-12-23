"""Pull active listings and recent sold comps from RentCast API (free Developer tier: 50 calls/mo).

Writes Redfin-compatible CSVs into data/rentcast/ so tools/hazards.py, tools/roads.py, and grader.py
work identically with RentCast data, manual Redfin CSVs, or both combined.

Examples:
  python3 tools/fetch_rentcast.py --dry-run
  python3 tools/fetch_rentcast.py --mode all --sold-days 14
  python3 tools/fetch_rentcast.py --mode sold --sold-days 365 --cities "Fountain Valley,Garden Grove,Westminster"
  python3 tools/fetch_rentcast.py --address "13631 Sutter Dr, Westminster, CA 92683"
"""
import argparse
import csv
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKETS_PATH = os.path.join(HERE, 'config', 'markets.json')
OUT_DIR = os.path.join(HERE, 'data', 'rentcast')
API_BASE = 'https://api.rentcast.io/v1'
PROPERTY_TYPES = 'Single Family|Townhouse'
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
SOLD_HISTORY_KEEP_DAYS = 730

CSV_FIELDS = [
    'SALE TYPE', 'SOLD DATE', 'PROPERTY TYPE', 'ADDRESS', 'CITY', 'STATE OR PROVINCE',
    'ZIP OR POSTAL CODE', 'PRICE', 'BEDS', 'BATHS', 'SQUARE FEET', 'LOT SIZE',
    'YEAR BUILT', 'DAYS ON MARKET', 'HOA/MONTH', 'STATUS', URLCOL, 'LATITUDE', 'LONGITUDE',
    'ORIGINAL_PRICE', 'PRICE_CUTS', 'LISTED_DATE', 'LAST_SALE_DATE', 'LAST_SALE_PRICE', 'HAS_POOL',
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


def resolve_cities(market_id, market, cities_raw=None):
    """Resolve target cities from CLI/env (comma or semicolon separated) against market['cities']."""
    market_cities = list(market['cities'])
    if not cities_raw or not str(cities_raw).strip():
        return market_cities, False
    by_lower = {c.lower(): c for c in market_cities}
    selected = []
    seen = set()
    for part in re.split(r'[,;]+', str(cities_raw)):
        name = part.strip()
        if not name:
            continue
        key = name.lower()
        if key not in by_lower:
            raise SystemExit(
                f'Unknown city {name!r} for market {market_id!r}. Available: {market_cities}'
            )
        if key not in seen:
            seen.add(key)
            selected.append(by_lower[key])
    if not selected:
        return market_cities, False
    is_subset = len(selected) < len(market_cities)
    return selected, is_subset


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


def has_pool(rec):
    feats = rec.get('features')
    if isinstance(feats, dict) and feats.get('pool') is not None:
        val = feats.get('pool')
        if isinstance(val, bool):
            return '1' if val else '0'
        if isinstance(val, (int, float)):
            return '1' if val else '0'
        s = str(val).strip().lower()
        if s in ('true', '1', 'yes', 'y'):
            return '1'
        if s in ('false', '0', 'no', 'n'):
            return '0'
    return ''


def _to_number(val):
    if val is None or isinstance(val, bool):
        return None
    try:
        n = float(val)
        return int(n) if n.is_integer() else n
    except (ValueError, TypeError):
        return None


def extract_listing_history(rec):
    """Extract current-cycle original asking price, price-cut count, and listed date from a RentCast listing."""
    current_price = _to_number(rec.get('price'))
    listed_date = parse_iso_date(rec.get('listedDate'))
    raw_history = rec.get('history')

    entries = []
    if isinstance(raw_history, dict):
        for k, v in raw_history.items():
            if not isinstance(v, dict):
                continue
            d = parse_iso_date(k) or parse_iso_date(v.get('date')) or parse_iso_date(v.get('listedDate'))
            p = _to_number(v.get('price'))
            if d is not None and p is not None:
                entries.append((d, p, v))
    elif isinstance(raw_history, list):
        for v in raw_history:
            if not isinstance(v, dict):
                continue
            d = parse_iso_date(v.get('date') or v.get('listedDate'))
            p = _to_number(v.get('price'))
            if d is not None and p is not None:
                entries.append((d, p, v))

    entries.sort(key=lambda item: item[0])

    # Scope to the current listing cycle.
    if listed_date is not None:
        scoped = []
        for d, p, v in entries:
            entry_listed = parse_iso_date(v.get('listedDate'))
            entry_removed = parse_iso_date(v.get('removedDate'))
            if entry_removed is not None and entry_removed <= listed_date and entry_listed != listed_date:
                continue
            if d >= listed_date or entry_listed == listed_date:
                scoped.append((d, p, v))
        entries = scoped

    # Split into cycles on new "Sale Listing" events or after a prior removedDate.
    cycles = []
    current_cycle = []
    last_removed = None
    for d, p, v in entries:
        event = str(v.get('event') or '').strip().lower()
        is_new_listing = event == 'sale listing' and bool(current_cycle)
        after_removal = last_removed is not None and d > last_removed
        if is_new_listing or after_removal:
            if current_cycle:
                cycles.append(current_cycle)
            current_cycle = []
            last_removed = None
        current_cycle.append((d, p, v))
        rem = parse_iso_date(v.get('removedDate'))
        if rem is not None:
            last_removed = rem
    if current_cycle:
        cycles.append(current_cycle)

    active_cycle = cycles[-1] if cycles else []
    prices = [p for _, p, _ in active_cycle]
    if current_price is not None:
        if not prices or prices[-1] != current_price:
            prices.append(current_price)

    original_price = prices[0] if prices else current_price
    price_cuts = sum(1 for a, b in zip(prices, prices[1:]) if b < a)
    effective_listed = listed_date or (active_cycle[0][0] if active_cycle else None)

    return {
        'original_price': original_price,
        'price_cuts': price_cuts,
        'listed_date': effective_listed.isoformat() if effective_listed else '',
    }


def listing_to_row(rec):
    addr = rec.get('addressLine1') or ''
    city = rec.get('city') or ''
    state = rec.get('state') or 'CA'
    z = str(rec.get('zipCode') or '')[:5]
    hist = extract_listing_history(rec)
    lsd = parse_iso_date(rec.get('lastSaleDate'))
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
        'ORIGINAL_PRICE': hist['original_price'] if hist['original_price'] is not None else '',
        'PRICE_CUTS': hist['price_cuts'],
        'LISTED_DATE': hist['listed_date'],
        'LAST_SALE_DATE': lsd.isoformat() if lsd else '',
        'LAST_SALE_PRICE': rec.get('lastSalePrice') if rec.get('lastSalePrice') is not None else '',
        'HAS_POOL': has_pool(rec),
    }


def _build_sold_row(rec, sd, price):
    addr = rec.get('addressLine1') or ''
    city = rec.get('city') or ''
    state = rec.get('state') or 'CA'
    z = str(rec.get('zipCode') or '')[:5]
    price_val = price if price is not None else ''
    return {
        'SALE TYPE': 'PAST SALE',
        'SOLD DATE': fmt_redfin_date(sd),
        'PROPERTY TYPE': normalize_type(rec.get('propertyType')),
        'ADDRESS': addr,
        'CITY': city,
        'STATE OR PROVINCE': state,
        'ZIP OR POSTAL CODE': z,
        'PRICE': price_val,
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
        'ORIGINAL_PRICE': '',
        'PRICE_CUTS': '',
        'LISTED_DATE': '',
        'LAST_SALE_DATE': sd.isoformat() if sd else '',
        'LAST_SALE_PRICE': price_val,
        'HAS_POOL': has_pool(rec),
    }


def sold_to_rows(rec):
    """Extract all valid sales from a RentCast property record (history + lastSaleDate/lastSalePrice).

    Skips non-Sale events and entries with missing/invalid dates or non-positive prices,
    and deduplicates by (normalized address, city, ISO sale date).
    """
    addr = rec.get('addressLine1') or ''
    city = rec.get('city') or ''
    by_key = {}

    raw_history = rec.get('history')
    history_items = []
    if isinstance(raw_history, dict):
        for k, v in raw_history.items():
            if isinstance(v, dict):
                history_items.append((k, v))
    elif isinstance(raw_history, list):
        for v in raw_history:
            if isinstance(v, dict):
                history_items.append((None, v))

    for k, v in history_items:
        event = str(v.get('event') or '').strip().lower()
        if event and event != 'sale':
            continue
        sd = parse_iso_date(v.get('date')) or parse_iso_date(k)
        price = _to_number(v.get('price'))
        if sd is None or price is None or price <= 0:
            continue
        key = norm_key(addr, city, sd.isoformat())
        by_key[key] = (sd, _build_sold_row(rec, sd, price))

    last_sd = parse_iso_date(rec.get('lastSaleDate'))
    last_price = _to_number(rec.get('lastSalePrice'))
    if last_sd is not None and last_price is not None and last_price > 0:
        key = norm_key(addr, city, last_sd.isoformat())
        by_key[key] = (last_sd, _build_sold_row(rec, last_sd, last_price))

    return [row for _, row in sorted(by_key.values(), key=lambda item: item[0])]


def sold_to_row(rec):
    """Thin single-row wrapper returning the latest sale row for a RentCast property record."""
    return _build_sold_row(rec, parse_iso_date(rec.get('lastSaleDate')), rec.get('lastSalePrice'))


def norm_key(addr, city, sold_date=''):
    a = re.sub(r'[^a-z0-9]+', '', (addr or '').lower())
    c = re.sub(r'[^a-z0-9]+', '', (city or '').lower())
    return (a, c, sold_date or '')


class RentCastNotFoundError(Exception):
    """Raised when RentCast returns HTTP 404 for a single-address lookup."""


def format_http_error(code, path, body):
    if code in (401, 403):
        return f'RentCast API authentication failed (HTTP {code}). Check the RentCast API key.'
    if code == 429:
        return 'RentCast API rate limit or monthly call cap reached (HTTP 429).'
    if code >= 500:
        return f'RentCast API service error (HTTP {code}). Try again later.'
    return f'RentCast API HTTP {code} on {path}: {body}'


class RentCastTransientError(Exception):
    """Raised when a RentCast request still fails after retries on transient timeouts or 5xx errors."""


class RentCastClient:
    def __init__(self, api_key, max_calls=20, dry_run=False, timeout=120, max_retries=2):
        self.api_key = api_key
        self.max_calls = max_calls
        self.dry_run = dry_run
        self.timeout = timeout
        self.max_retries = max_retries
        self.calls_used = 0

    def get(self, path, params, allow_not_found=False, raise_on_transient=False):
        if self.calls_used >= self.max_calls:
            print(f'fetch_rentcast: reached --max-calls cap ({self.max_calls}); stopping.', file=sys.stderr, flush=True)
            return None
        qs = urllib.parse.urlencode(
            {k: v for k, v in params.items() if v is not None},
            quote_via=urllib.parse.quote,
        )
        url = f'{API_BASE}{path}?{qs}'
        if self.dry_run:
            self.calls_used += 1
            print(f'[dry-run call {self.calls_used}/{self.max_calls}] GET {url}', file=sys.stderr, flush=True)
            return []
        req = urllib.request.Request(url, headers={
            'Accept': 'application/json',
            'X-Api-Key': self.api_key,
            'User-Agent': 'aurelian-house-grader',
        })
        last_err = None
        for attempt in range(self.max_retries + 1):
            try:
                with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                    self.calls_used += 1
                    data = json.load(resp)
                    return data if isinstance(data, list) else ([data] if data else [])
            except urllib.error.HTTPError as e:
                body = e.read(300).decode('utf-8', 'replace')
                if e.code == 404 and allow_not_found:
                    raise RentCastNotFoundError(body) from e
                if e.code >= 500 and attempt < self.max_retries:
                    wait_s = 3 * (attempt + 1)
                    print(
                        f'fetch_rentcast: HTTP {e.code} on {path} (attempt {attempt + 1}/{self.max_retries + 1}); '
                        f'retrying in {wait_s}s...',
                        file=sys.stderr, flush=True,
                    )
                    last_err = format_http_error(e.code, path, body)
                    time.sleep(wait_s)
                    continue
                if e.code >= 500 and raise_on_transient:
                    raise RentCastTransientError(format_http_error(e.code, path, body)) from e
                raise SystemExit(format_http_error(e.code, path, body))
            except (TimeoutError, urllib.error.URLError, OSError) as e:
                last_err = str(e)
                if attempt < self.max_retries:
                    wait_s = 3 * (attempt + 1)
                    print(
                        f'fetch_rentcast: transient error ({e}) on {path} (attempt {attempt + 1}/{self.max_retries + 1}); '
                        f'retrying in {wait_s}s...',
                        file=sys.stderr, flush=True,
                    )
                    time.sleep(wait_s)
                    continue
                if raise_on_transient:
                    raise RentCastTransientError(f'RentCast transient error on {path}: {last_err}') from e
                raise SystemExit(f'RentCast request failed on {path}: {last_err}')
        raise RentCastTransientError(f'RentCast request failed on {path}: {last_err}')

    def get_paginated_by_city(self, path, cities, state, extra_params, limit=500):
        """Query per city, taking page 0 of every city before paginating deeper.

        Prevents one high-volume city from exhausting --max-calls and starving other cities.
        """
        rows = []
        calls_by_city = {c: 0 for c in cities}
        raw_by_city = {c: 0 for c in cities}
        pending = [(c, 0) for c in cities]
        while pending and self.calls_used < self.max_calls:
            next_pending = []
            for city, offset in pending:
                if self.calls_used >= self.max_calls:
                    break
                params = dict(extra_params, city=city, state=state, limit=limit, offset=offset)
                batch = self.get(path, params)
                if batch is None:
                    break
                calls_by_city[city] += 1
                raw_by_city[city] += len(batch)
                rows.extend(batch)
                if not self.dry_run and len(batch) >= limit:
                    next_pending.append((city, offset + limit))
            pending = next_pending
        if pending and self.calls_used >= self.max_calls:
            truncated = [c for c, _ in pending]
            print(
                f'fetch_rentcast: --max-calls ({self.max_calls}) reached; '
                f'additional pages remain for {truncated}',
                file=sys.stderr, flush=True,
            )
        return rows, calls_by_city, raw_by_city

    def get_paginated_by_radius(self, path, lat, lon, radius_miles, extra_params, limit=500):
        """Query a circular geographic area, paginating until exhausted or --max-calls is reached."""
        rows = []
        calls = 0
        offset = 0
        truncated = False
        while self.calls_used < self.max_calls:
            params = dict(
                extra_params,
                latitude=lat,
                longitude=lon,
                radius=radius_miles,
                limit=limit,
                offset=offset,
            )
            try:
                batch = self.get(path, params, raise_on_transient=bool(rows))
            except RentCastTransientError as e:
                print(
                    f'fetch_rentcast: warning: {e} at offset={offset}; keeping {len(rows)} rows already fetched.',
                    file=sys.stderr, flush=True,
                )
                break
            if batch is None:
                break
            calls += 1
            rows.extend(batch)
            if self.dry_run or len(batch) < limit:
                break
            offset += limit
            if self.calls_used >= self.max_calls:
                truncated = True
        if truncated:
            print(
                f'fetch_rentcast: --max-calls ({self.max_calls}) reached during radius query on {path} '
                f'at offset={offset}; additional pages may remain.',
                file=sys.stderr, flush=True,
            )
        return rows, calls


def sold_date_chunks(sold_days, chunk_size=90):
    """Split large lookback windows into RentCast saleDateRange strings (e.g. '*:90', '91:180', '181:270', '271:365')."""
    if sold_days <= chunk_size:
        return [str(sold_days)]
    chunks = []
    start = 0
    while start < sold_days:
        end = min(start + chunk_size, sold_days)
        if sold_days - end <= 15:
            end = sold_days
        chunks.append(f'*:{end}' if start == 0 else f'{start + 1}:{end}')
        start = end
    return chunks


def is_in_market_county(rec, market, cities_lower):
    """Return True if a raw RentCast record belongs to the market's state and county."""
    want_state = (market.get('state') or '').strip().upper()
    rec_state = (rec.get('state') or '').strip().upper()
    if want_state and rec_state and rec_state != want_state:
        return False

    want_fips = str(market.get('county_fips') or '').strip()
    rec_fips = str(rec.get('countyFips') or '').strip()
    if want_fips and rec_fips:
        return rec_fips.zfill(3) == want_fips.zfill(3)

    want_county = re.sub(r'\s+county$', '', (market.get('county_name') or '').strip().lower())
    rec_county = re.sub(r'\s+county$', '', (rec.get('county') or '').strip().lower())
    if want_county and rec_county:
        return rec_county == want_county

    if cities_lower:
        return (rec.get('city') or '').strip().lower() in cities_lower
    return True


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


def dedupe_active_rows(rows):
    by_key = {}
    for r in rows:
        by_key[norm_key(r['ADDRESS'], r['CITY'])] = r
    return sorted(by_key.values(), key=lambda r: (r['CITY'], r['ADDRESS']))


def write_csv(path, rows):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', newline='') as f:
        w = csv.DictWriter(f, fieldnames=CSV_FIELDS, extrasaction='ignore')
        w.writeheader()
        w.writerows(rows)


def merge_sold_history(path, new_rows, keep_days=SOLD_HISTORY_KEEP_DAYS, today=None):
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
                price = _to_number(r.get('PRICE'))
                if sd >= cutoff and price is not None and price > 0:
                    by_key[norm_key(r['ADDRESS'], r['CITY'], sd.isoformat())] = (sd, r)
    before = len(by_key)
    for r in new_rows:
        price = _to_number(r.get('PRICE'))
        if not r.get('SOLD DATE') or price is None or price <= 0 or not r.get('SQUARE FEET'):
            continue
        try:
            sd = datetime.strptime(r['SOLD DATE'], '%B-%d-%Y').date()
        except ValueError:
            continue
        if sd >= cutoff:
            by_key[norm_key(r['ADDRESS'], r['CITY'], sd.isoformat())] = (sd, r)
    merged = [
        r for _, r in sorted(
            by_key.values(),
            key=lambda item: (item[0].isoformat(), item[1].get('CITY') or '', item[1].get('ADDRESS') or ''),
        )
    ]
    write_csv(path, merged)
    return len(merged), len(merged) - before


def merge_active_row(path, new_rows):
    existing = []
    if os.path.exists(path):
        with open(path, newline='') as f:
            existing = list(csv.DictReader(f))
    merged = dedupe_active_rows(existing + new_rows)
    write_csv(path, merged)
    return len(merged)


def replace_active_cities(path, new_rows, target_cities_lower):
    kept = []
    if os.path.exists(path):
        with open(path, newline='') as f:
            for r in csv.DictReader(f):
                if (r.get('CITY') or '').strip().lower() not in target_cities_lower:
                    kept.append(r)
    merged = dedupe_active_rows(kept + new_rows)
    write_csv(path, merged)
    return len(merged)


def main():
    default_mode = (os.environ.get('FETCH_MODE') or 'all').strip().lower() or 'all'
    p = argparse.ArgumentParser(description='Fetch active listings and sold comps from RentCast API.')
    p.add_argument('--market', default=None, help='Market ID in config/markets.json (default: oc-west)')
    p.add_argument('--mode', choices=('active', 'sold', 'all'), default=default_mode,
                   help='Which datasets to fetch (default: FETCH_MODE env or all)')
    p.add_argument('--cities', default=os.environ.get('TARGET_CITIES', '').strip() or None,
                   help='Optional comma/semicolon-separated subset of market cities to query')
    p.add_argument('--sold-days', type=int, default=int(os.environ.get('SOLD_DAYS', '14')),
                   help='Lookback window in days for sold comps (use 365 for initial backfill)')
    p.add_argument('--address', default=os.environ.get('TARGET_ADDRESS', '').strip() or None,
                   help='Ad-hoc single-address lookup (1 API call)')
    p.add_argument('--max-calls', type=int, default=int(os.environ.get('MAX_RENTCAST_CALLS', '20')),
                   help='Hard per-run API call cap to protect free tier (default: 20)')
    p.add_argument('--dry-run', action='store_true', help='Print planned API calls without making requests')
    args = p.parse_args()

    api_key = os.environ.get('RENTCAST_API_KEY', '').strip()
    if not api_key and not args.dry_run:
        raise SystemExit('RENTCAST_API_KEY is not set. Pass --dry-run to preview calls, or set RENTCAST_API_KEY.')

    market_id, market = load_market(args.market)
    target_cities, is_city_subset = resolve_cities(market_id, market, args.cities)
    target_cities_lower = {c.lower() for c in target_cities}
    state = market['state']
    center = market.get('center') or {}
    use_radius = (
        not is_city_subset
        and (market.get('fetch_strategy') or '').strip().lower() == 'radius'
        and center.get('lat') is not None
        and center.get('lon') is not None
        and center.get('radius_miles') is not None
    )
    client = RentCastClient(api_key, max_calls=args.max_calls, dry_run=args.dry_run)

    active_path = os.path.join(OUT_DIR, 'active.csv')
    sold_path = os.path.join(OUT_DIR, 'sold_history.csv')
    meta = {
        'market_id': market_id,
        'mode': 'address' if args.address else args.mode,
        'fetch_strategy': 'address' if args.address else ('radius' if use_radius else 'city'),
        'cities': target_cities,
        'fetched_at': datetime.now(timezone.utc).isoformat(),
        'dry_run': args.dry_run,
        'calls_used': 0,
        'active_calls': {},
        'sold_calls': {},
        'active_count': 0,
        'sold_total': 0,
        'sold_added': 0,
    }

    if args.address:
        not_found = False
        try:
            raw = client.get(
                '/listings/sale',
                {'address': args.address, 'status': 'Active', 'limit': 5},
                allow_not_found=True,
            ) or []
        except RentCastNotFoundError:
            raw = []
            not_found = True

        rows = [listing_to_row(r) for r in raw if r.get('addressLine1')]
        meta['matched_count'] = len(rows)
        if not_found or (not args.dry_run and len(rows) == 0):
            meta['not_found'] = True
            meta['error_message'] = f"No active for-sale listing found for '{args.address}' on RentCast."
        else:
            meta['not_found'] = False
            if not args.dry_run and rows:
                meta['active_count'] = merge_active_row(active_path, rows)
                meta['matched_address'] = rows[0].get('ADDRESS') or ''
                meta['matched_city'] = rows[0].get('CITY') or ''
                meta['matched_zip'] = rows[0].get('ZIP OR POSTAL CODE') or ''
        print(
            f'fetch_rentcast: address={args.address!r} matched={len(rows)} '
            f'not_found={meta["not_found"]} calls={client.calls_used}',
            file=sys.stderr,
        )
    else:
        if args.mode in ('active', 'all'):
            if use_radius:
                raw_active, radius_calls = client.get_paginated_by_radius(
                    '/listings/sale',
                    center['lat'],
                    center['lon'],
                    center['radius_miles'],
                    {'status': 'Active', 'propertyType': PROPERTY_TYPES},
                )
                in_county = [r for r in raw_active if is_in_market_county(r, market, target_cities_lower)]
                active_rows = dedupe_active_rows(
                    filter_market_rows([listing_to_row(r) for r in in_county], None)
                )
                active_calls = {'radius': radius_calls}
                active_raw_by_city = {}
                for r in active_rows:
                    c = r.get('CITY') or 'Unknown'
                    active_raw_by_city[c] = active_raw_by_city.get(c, 0) + 1
            else:
                raw_active, active_calls, active_raw_by_city = client.get_paginated_by_city(
                    '/listings/sale',
                    target_cities,
                    state,
                    {'status': 'Active', 'propertyType': PROPERTY_TYPES},
                )
                active_rows = dedupe_active_rows(
                    filter_market_rows([listing_to_row(r) for r in raw_active], target_cities_lower)
                )
            if not args.dry_run:
                if is_city_subset:
                    meta['active_count'] = replace_active_cities(active_path, active_rows, target_cities_lower)
                else:
                    write_csv(active_path, active_rows)
                    meta['active_count'] = len(active_rows)
            else:
                meta['active_count'] = len(active_rows)
            meta['active_calls'] = active_calls
            print(
                f'fetch_rentcast: active={len(active_rows)} (raw={len(raw_active)}, '
                f'cities={len(active_raw_by_city)}, calls={active_calls})',
                file=sys.stderr,
            )

        if args.mode in ('sold', 'all'):
            if use_radius:
                chunks = sold_date_chunks(args.sold_days, chunk_size=90)
                raw_sold = []
                sold_calls = {}
                for rng in chunks:
                    if client.calls_used >= client.max_calls:
                        break
                    chunk_raw, chunk_calls = client.get_paginated_by_radius(
                        '/properties',
                        center['lat'],
                        center['lon'],
                        center['radius_miles'],
                        {'saleDateRange': rng, 'propertyType': PROPERTY_TYPES},
                    )
                    raw_sold.extend(chunk_raw)
                    sold_calls[rng] = chunk_calls
                    print(
                        f'fetch_rentcast: sold chunk {rng}: raw={len(chunk_raw)}, calls={chunk_calls}',
                        file=sys.stderr, flush=True,
                    )
                in_county = [r for r in raw_sold if is_in_market_county(r, market, target_cities_lower)]
                sold_rows = filter_market_rows(
                    [row for r in in_county for row in sold_to_rows(r)],
                    None,
                )
                sold_raw_by_city = {}
                for r in sold_rows:
                    c = r.get('CITY') or 'Unknown'
                    sold_raw_by_city[c] = sold_raw_by_city.get(c, 0) + 1
            else:
                raw_sold, sold_calls, sold_raw_by_city = client.get_paginated_by_city(
                    '/properties',
                    target_cities,
                    state,
                    {'saleDateRange': args.sold_days, 'propertyType': PROPERTY_TYPES},
                )
                sold_rows = filter_market_rows(
                    [row for r in raw_sold for row in sold_to_rows(r)],
                    target_cities_lower,
                )
            if not args.dry_run:
                total, added = merge_sold_history(sold_path, sold_rows)
                meta['sold_total'], meta['sold_added'] = total, added
            meta['sold_calls'] = sold_calls
            print(
                f'fetch_rentcast: sold_fetched={len(sold_rows)} (raw={len(raw_sold)}, '
                f'cities={len(sold_raw_by_city)}, calls={sold_calls}) '
                f'sold_total={meta["sold_total"]} (+{meta["sold_added"]})',
                file=sys.stderr,
            )

    meta['calls_used'] = client.calls_used
    if not args.dry_run:
        os.makedirs(OUT_DIR, exist_ok=True)
        json.dump(meta, open(os.path.join(OUT_DIR, 'meta.json'), 'w'), indent=2)
    print(json.dumps(meta))


if __name__ == '__main__':
    main()
