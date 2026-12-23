"""Cloud Run Job entrypoint: sync GIS cache, pull RentCast, tag, grade, and write to Firestore + GCS.

Environment variables:
  GCP_PROJECT        Google Cloud project ID (default: aurelian-house-grader)
  GCS_BUCKET         Cloud Storage bucket name (default: <GCP_PROJECT>-data)
  MARKET_ID          Market key in config/markets.json (default: oc-west)
  RENTCAST_API_KEY   RentCast API key (injected via Secret Manager)
  CENSUS_API_KEY     Optional US Census API key
  REFRESH_MAPS       Set 'true' to force re-downloading public GIS maps (default: refresh if >30d old)
  FETCH_MODE         RentCast mode: all | active | sold (default: all)
  TARGET_CITIES      Optional comma/semicolon-separated subset of market cities to query
  BACKFILL_SOLD      Set 'true' to fetch 365 days of sold comps instead of 14 days
  TARGET_ADDRESS     Optional single address for 1-call ad-hoc refresh
  RUN_ID             Optional Firestore runs/{RUN_ID} document ID for live progress tracking
  MAX_RENTCAST_CALLS Hard cap on RentCast API calls per run (default: 20)
  MONTHLY_RENTCAST_CAP Monthly RentCast API call cap across all runs (default: 50)
  TRIGGER            Label for run log: scheduled | manual | adhoc_address
  LOCAL_ONLY         Set 'true' (or pass --local) to skip Firestore/GCS sync for local testing
"""
import argparse
import csv
import glob
import json
import os
import re
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MARKETS_PATH = os.path.join(HERE, 'config', 'markets.json')
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
CSV_FIELDS = [
    'SALE TYPE', 'SOLD DATE', 'PROPERTY TYPE', 'ADDRESS', 'CITY', 'STATE OR PROVINCE',
    'ZIP OR POSTAL CODE', 'PRICE', 'BEDS', 'BATHS', 'SQUARE FEET', 'LOT SIZE',
    'YEAR BUILT', 'DAYS ON MARKET', 'HOA/MONTH', 'STATUS', URLCOL, 'LATITUDE', 'LONGITUDE',
    'ORIGINAL_PRICE', 'PRICE_CUTS', 'LISTED_DATE', 'LAST_SALE_DATE', 'LAST_SALE_PRICE', 'HAS_POOL',
]
MARKET_FILES = (
    'zhvi_sfr.csv', 'zori.csv', 'hud_safmr.json',
    'pmms_history.csv', 'census_income.json', 'school_ratings.json',
)
OPTIONAL_GEO_FILES = ('buildings.parquet', 'rail.parquet', 'power.parquet')
MAP_MAX_AGE_DAYS = 30
SOLD_HISTORY_KEEP_DAYS = 730
MONTHLY_RENTCAST_CAP = 50


def slugify(addr, city, zip_code=''):
    raw = ' '.join(p for p in (addr, city, str(zip_code or '')[:5]) if p)
    return re.sub(r'[^a-z0-9]+', '-', raw.lower()).strip('-')[:120]


def norm_text(val):
    return re.sub(r'[^a-z0-9]+', ' ', (val or '').lower()).strip()


def find_matched_listing(
    listings_data,
    target_address,
    rc_matched_address=None,
    rc_matched_city=None,
    rc_matched_zip=None,
):
    """Find the graded listing row corresponding to an ad-hoc target_address lookup."""
    if not listings_data:
        return None

    # 1. Exact slug match using RentCast's normalized address/city/zip
    if rc_matched_address and rc_matched_city:
        want_slug = slugify(rc_matched_address, rc_matched_city, rc_matched_zip or '')
        for row in listings_data:
            if slugify(row.get('address'), row.get('city'), row.get('zip')) == want_slug:
                return row
        want_addr = norm_text(rc_matched_address)
        want_city = norm_text(rc_matched_city)
        for row in listings_data:
            if norm_text(row.get('address')) == want_addr and norm_text(row.get('city')) == want_city:
                return row

    # 2. Match against target_address street (before first comma) + optional city
    parts = [p.strip() for p in (target_address or '').split(',') if p.strip()]
    street_q = norm_text(parts[0]) if parts else norm_text(target_address)
    city_q = norm_text(parts[1]) if len(parts) >= 2 else ''

    if street_q:
        # Exact street + city match
        if city_q:
            for row in listings_data:
                if norm_text(row.get('address')) == street_q and norm_text(row.get('city')) == city_q:
                    return row
        # Exact street match
        for row in listings_data:
            if norm_text(row.get('address')) == street_q:
                return row
        # Token match (street number + street name word)
        tokens = street_q.split()
        if len(tokens) >= 2:
            num, word = tokens[0], tokens[1]
            candidates = []
            for row in listings_data:
                r_addr = norm_text(row.get('address'))
                r_tokens = r_addr.split()
                if r_tokens and r_tokens[0] == num and word in r_tokens[1:]:
                    same_city = bool(city_q) and norm_text(row.get('city')) == city_q
                    candidates.append((1 if same_city else 0, row))
            if candidates:
                candidates.sort(key=lambda pair: pair[0], reverse=True)
                return candidates[0][1]

    return None


def update_run_doc(db, run_id, data):
    if db is None or not run_id:
        return
    db.collection('runs').document(run_id).set(data, merge=True)


def load_market(market_id=None):
    cfg = json.load(open(MARKETS_PATH))
    mid = market_id or os.environ.get('MARKET_ID') or cfg['default_market']
    return mid, cfg['markets'][mid]


def run_cmd(cmd, env=None):
    print('+', ' '.join(cmd), file=sys.stderr, flush=True)
    res = subprocess.run(
        cmd,
        cwd=HERE,
        env=env or os.environ.copy(),
        stderr=subprocess.PIPE,
        text=True,
    )
    if res.stderr:
        print(res.stderr, file=sys.stderr, end='' if res.stderr.endswith('\n') else '\n', flush=True)
    if res.returncode != 0:
        lines = [line.strip() for line in (res.stderr or '').splitlines() if line.strip()]
        detail = lines[-1] if lines else f'Command {cmd[0]} failed with exit code {res.returncode}'
        raise RuntimeError(detail)
    return res


def sync_geo_from_gcs(bucket, market_id, force_refresh):
    """Download cached geo/ and market/ files from GCS. Returns True if a fresh fetch is needed."""
    os.makedirs(os.path.join(HERE, 'geo'), exist_ok=True)
    os.makedirs(os.path.join(HERE, 'data'), exist_ok=True)
    if force_refresh:
        return True

    manifest_blob = bucket.blob(f'geo/{market_id}/manifest.json')
    if not manifest_blob.exists():
        print('run_job: no GIS cache manifest in GCS; will fetch public maps.', file=sys.stderr)
        return True

    manifest = json.loads(manifest_blob.download_as_text())
    refreshed_at = datetime.fromisoformat(manifest['refreshed_at'])
    age_days = (datetime.now(timezone.utc) - refreshed_at).days
    if age_days >= MAP_MAX_AGE_DAYS:
        print(f'run_job: GIS cache is {age_days}d old (>= {MAP_MAX_AGE_DAYS}d); will refresh.', file=sys.stderr)
        return True

    print(f'run_job: restoring GIS cache ({age_days}d old) from gs://{bucket.name}/geo/{market_id}/', file=sys.stderr)
    downloaded_geo = set()
    for blob in bucket.list_blobs(prefix=f'geo/{market_id}/'):
        name = os.path.basename(blob.name)
        if not name or name == 'manifest.json':
            continue
        blob.download_to_filename(os.path.join(HERE, 'geo', name))
        downloaded_geo.add(name)

    for name in OPTIONAL_GEO_FILES:
        if name in downloaded_geo:
            continue
        b = bucket.blob(f'geo/{market_id}/{name}')
        if b.exists():
            b.download_to_filename(os.path.join(HERE, 'geo', name))

    for name in MARKET_FILES:
        b = bucket.blob(f'market/{name}')
        if b.exists():
            b.download_to_filename(os.path.join(HERE, 'data', name))

    required = [
        os.path.join(HERE, 'data', 'zhvi_sfr.csv'),
        os.path.join(HERE, 'geo', 'tsunami.json'),
        os.path.join(HERE, 'geo', 'flood.json'),
        os.path.join(HERE, 'geo', 'segments.parquet'),
    ]
    return not all(os.path.exists(p) for p in required)


def upload_geo_to_gcs(bucket, market_id):
    uploaded_geo = set()
    for path in glob.glob(os.path.join(HERE, 'geo', '*')):
        name = os.path.basename(path)
        if name == 'tags.json' or not os.path.isfile(path):
            continue
        bucket.blob(f'geo/{market_id}/{name}').upload_from_filename(path)
        uploaded_geo.add(name)
    for name in OPTIONAL_GEO_FILES:
        if name in uploaded_geo:
            continue
        p = os.path.join(HERE, 'geo', name)
        if os.path.isfile(p):
            bucket.blob(f'geo/{market_id}/{name}').upload_from_filename(p)
    for name in MARKET_FILES:
        p = os.path.join(HERE, 'data', name)
        if os.path.exists(p):
            bucket.blob(f'market/{name}').upload_from_filename(p)
    manifest = {'market_id': market_id, 'refreshed_at': datetime.now(timezone.utc).isoformat()}
    bucket.blob(f'geo/{market_id}/manifest.json').upload_from_string(
        json.dumps(manifest, indent=2), content_type='application/json'
    )
    print(f'run_job: uploaded refreshed GIS cache to gs://{bucket.name}/geo/{market_id}/', file=sys.stderr)


def download_redfin_from_gcs(bucket, market_id):
    redfin_dir = os.path.join(HERE, 'data', 'redfin')
    os.makedirs(redfin_dir, exist_ok=True)
    count = 0
    for blob in bucket.list_blobs(prefix=f'redfin/{market_id}/'):
        if blob.name.endswith('.csv'):
            blob.download_to_filename(os.path.join(redfin_dir, os.path.basename(blob.name)))
            count += 1
    if count:
        print(f'run_job: downloaded {count} Redfin CSV(s) from GCS.', file=sys.stderr)


def hydrate_sold_history_from_firestore(db, market_id, keep_days=SOLD_HISTORY_KEEP_DAYS):
    """Restore rolling sold comps (default 730 days) from Firestore into data/rentcast/sold_history.csv."""
    from google.cloud.firestore_v1.base_query import FieldFilter
    cutoff = (date.today() - timedelta(days=keep_days)).isoformat()
    docs = db.collection('sold_comps').where(filter=FieldFilter('market_id', '==', market_id)).stream()
    rows = []
    existing_ids = set()
    for d in docs:
        existing_ids.add(d.id)
        x = d.to_dict()
        sd_iso = x.get('sold_date') or ''
        if sd_iso < cutoff:
            continue
        try:
            sd_fmt = datetime.strptime(sd_iso, '%Y-%m-%d').strftime('%B-%d-%Y')
        except ValueError:
            continue
        rows.append({
            'SALE TYPE': 'PAST SALE',
            'SOLD DATE': sd_fmt,
            'PROPERTY TYPE': 'Single Family Residential' if x.get('type') == 'House' else 'Townhouse',
            'ADDRESS': x.get('address', ''),
            'CITY': x.get('city', ''),
            'STATE OR PROVINCE': x.get('state', 'CA'),
            'ZIP OR POSTAL CODE': x.get('zip', ''),
            'PRICE': '' if x.get('sold_price') is None else x.get('sold_price'),
            'BEDS': '' if x.get('beds') is None else x.get('beds'),
            'BATHS': '' if x.get('baths') is None else x.get('baths'),
            'SQUARE FEET': '' if x.get('sqft') is None else x.get('sqft'),
            'LOT SIZE': '' if x.get('lot') is None else x.get('lot'),
            'YEAR BUILT': '' if x.get('built') is None else x.get('built'),
            'DAYS ON MARKET': '',
            'HOA/MONTH': '' if x.get('hoa') is None else x.get('hoa'),
            'STATUS': 'Sold',
            URLCOL: x.get('url', ''),
            'LATITUDE': '' if x.get('lat') is None else x.get('lat'),
            'LONGITUDE': '' if x.get('lon') is None else x.get('lon'),
            'ORIGINAL_PRICE': '',
            'PRICE_CUTS': '',
            'LISTED_DATE': '',
            'LAST_SALE_DATE': sd_iso,
            'LAST_SALE_PRICE': '' if x.get('sold_price') is None else x.get('sold_price'),
            'HAS_POOL': '1' if x.get('has_pool') is True else ('0' if x.get('has_pool') is False else ''),
        })
    if rows:
        out_path = os.path.join(HERE, 'data', 'rentcast', 'sold_history.csv')
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, 'w', newline='') as f:
            w = csv.DictWriter(f, fieldnames=CSV_FIELDS, extrasaction='ignore')
            w.writeheader()
            w.writerows(rows)
        print(f'run_job: hydrated {len(rows)} sold comps from Firestore.', file=sys.stderr)
    return len(rows), existing_ids


def monthly_rentcast_calls_used(db, today=None):
    """Sum RentCast API calls logged in Firestore runs for the current UTC calendar month."""
    from google.cloud.firestore_v1.base_query import FieldFilter
    ref = today or datetime.now(timezone.utc).date()
    month_start = ref.replace(day=1).isoformat()
    total = 0
    for d in db.collection('runs').where(filter=FieldFilter('started_at', '>=', month_start)).stream():
        val = (d.to_dict() or {}).get('rentcast_calls_used')
        if val is not None:
            try:
                total += int(val)
            except (ValueError, TypeError):
                pass
    return total


def resolve_effective_max_calls(requested_max_calls, used_this_month, monthly_cap=MONTHLY_RENTCAST_CAP):
    """Clamp per-run --max-calls so total calls stay within the monthly RentCast cap."""
    remaining = max(0, int(monthly_cap) - int(used_this_month))
    if requested_max_calls is None:
        return remaining
    return max(0, min(int(requested_max_calls), remaining))


def derive_price_history_fields(doc):
    """Derive original_price and price_cuts from a Firestore listing document and its price_history."""
    hist = doc.get('price_history') or []
    prices = [
        entry['price'] for entry in hist
        if isinstance(entry, dict) and entry.get('price') is not None
    ]
    asking = doc.get('asking')
    if asking is not None and (not prices or prices[-1] != asking):
        prices.append(asking)

    if doc.get('original_price') is not None:
        original_price = doc['original_price']
    elif prices:
        original_price = prices[0]
    else:
        original_price = asking

    hist_cuts = sum(1 for a, b in zip(prices, prices[1:]) if b < a)
    if doc.get('price_cuts') is not None:
        try:
            price_cuts = max(int(doc['price_cuts']), hist_cuts)
        except (ValueError, TypeError):
            price_cuts = hist_cuts
    else:
        price_cuts = hist_cuts

    return original_price, price_cuts


def update_price_history(prev, row, today_iso):
    """Update price_history for a listing, seeding original_price on first sight when original_price != asking."""
    price_history = list(prev.get('price_history', [])) if prev else []
    asking = row.get('asking')
    original_price = row.get('original_price')
    listed_date = row.get('listed_date') or today_iso
    is_new = prev is None
    is_drop = False

    if is_new:
        if original_price is not None and asking is not None and original_price != asking:
            price_history.append({'date': listed_date, 'price': original_price})
            price_history.append({'date': today_iso, 'price': asking})
        elif asking is not None:
            price_history.append({'date': listed_date, 'price': asking})
    elif not price_history and original_price is not None and asking is not None and original_price != asking:
        price_history.append({'date': listed_date, 'price': original_price})
        price_history.append({'date': today_iso, 'price': asking})
    elif asking is not None and (not price_history or price_history[-1].get('price') != asking):
        if price_history and asking < (price_history[-1].get('price') or 0):
            is_drop = True
        price_history.append({'date': today_iso, 'price': asking})

    return price_history, is_new, is_drop


def hydrate_active_listings_from_firestore(db, market_id):
    """Restore currently active listings from Firestore into data/rentcast/active.csv.

    Used on sold-only backfills or partial-city/single-address runs so grader.py re-grades
    all active listings without spending RentCast calls to re-fetch them.
    """
    from google.cloud.firestore_v1.base_query import FieldFilter
    docs = db.collection('listings').where(filter=FieldFilter('market_id', '==', market_id)).stream()
    rows = []
    for d in docs:
        x = d.to_dict()
        if not x.get('active'):
            continue
        original_price, price_cuts = derive_price_history_fields(x)
        has_pool_val = x.get('has_pool')
        rows.append({
            'SALE TYPE': 'MLS Listing',
            'SOLD DATE': '',
            'PROPERTY TYPE': 'Single Family Residential' if x.get('type') == 'House' else 'Townhouse',
            'ADDRESS': x.get('address', ''),
            'CITY': x.get('city', ''),
            'STATE OR PROVINCE': x.get('state', 'CA'),
            'ZIP OR POSTAL CODE': x.get('zip') or '',
            'PRICE': '' if x.get('asking') is None else x.get('asking'),
            'BEDS': '' if x.get('beds') is None else x.get('beds'),
            'BATHS': '' if x.get('baths') is None else x.get('baths'),
            'SQUARE FEET': '' if x.get('sqft') is None else x.get('sqft'),
            'LOT SIZE': '' if x.get('lot') is None else x.get('lot'),
            'YEAR BUILT': '' if x.get('built') is None else x.get('built'),
            'DAYS ON MARKET': '' if x.get('days_listed') is None else x.get('days_listed'),
            'HOA/MONTH': '' if x.get('hoa') is None else x.get('hoa'),
            'STATUS': 'Active',
            URLCOL: x.get('url') or '',
            'LATITUDE': '' if x.get('lat') is None else x.get('lat'),
            'LONGITUDE': '' if x.get('lon') is None else x.get('lon'),
            'ORIGINAL_PRICE': '' if original_price is None else original_price,
            'PRICE_CUTS': price_cuts,
            'LISTED_DATE': x.get('listed_date') or '',
            'LAST_SALE_DATE': x.get('last_sale_date') or '',
            'LAST_SALE_PRICE': '' if x.get('last_sale_price') is None else x.get('last_sale_price'),
            'HAS_POOL': '1' if has_pool_val is True else ('0' if has_pool_val is False else ''),
        })
    if rows:
        out_path = os.path.join(HERE, 'data', 'rentcast', 'active.csv')
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, 'w', newline='') as f:
            w = csv.DictWriter(f, fieldnames=CSV_FIELDS, extrasaction='ignore')
            w.writeheader()
            w.writerows(rows)
        print(f'run_job: hydrated {len(rows)} active listings from Firestore.', file=sys.stderr)
    return len(rows)


def commit_batches(db, ops):
    """Commit Firestore write operations in chunks of 400 (under 500-op batch limit)."""
    for i in range(0, len(ops), 400):
        batch = db.batch()
        for ref, data, merge in ops[i:i + 400]:
            batch.set(ref, data, merge=merge)
        batch.commit()


def sync_to_firestore(
    db, market_id, market, run_meta,
    mark_missing_inactive=True, fetched_active=True, existing_sold_ids=None,
):
    from google.cloud.firestore_v1.base_query import FieldFilter
    now_iso = datetime.now(timezone.utc).isoformat()
    today_iso = date.today().isoformat()
    listings_data = json.load(open(os.path.join(HERE, 'out', 'listings.json')))['rows']
    methods_data = json.load(open(os.path.join(HERE, 'out', 'methods.json')))['rows']

    # Existing listings for price-drop & new-listing detection
    existing = {}
    for d in db.collection('listings').where(filter=FieldFilter('market_id', '==', market_id)).stream():
        existing[d.id] = d.to_dict()

    ops = []
    seen_ids = set()
    new_count, drop_count = 0, 0

    for row in listings_data:
        lid = slugify(row['address'], row['city'], row.get('zip'))
        seen_ids.add(lid)
        prev = existing.get(lid)
        asking = row.get('asking')
        price_history, is_new, is_drop = update_price_history(prev, row, today_iso)
        if is_new:
            new_count += 1
        if is_drop:
            drop_count += 1

        free_yard = None
        if row.get('type') == 'House' and row.get('lot') and row.get('sqft'):
            free_yard = round(row['lot'] - 0.75 * row['sqft'])

        last_seen_at = now_iso if (fetched_active or not prev) else prev.get('last_seen_at', now_iso)
        orig_price = row.get('original_price')
        if orig_price is None:
            orig_price = price_history[0].get('price') if price_history else asking
        hist_prices = [e['price'] for e in price_history if isinstance(e, dict) and e.get('price') is not None]
        hist_cuts = sum(1 for a, b in zip(hist_prices, hist_prices[1:]) if b < a)
        row_cuts = row.get('price_cuts')
        price_cuts = max(int(row_cuts), hist_cuts) if row_cuts is not None else hist_cuts

        listing_doc = {
            'market_id': market_id,
            'address': row['address'],
            'city': row['city'],
            'state': market['state'],
            'zip': row.get('zip'),
            'lat': row.get('lat'),
            'lon': row.get('lon'),
            'type': row.get('type'),
            'beds': row.get('beds'),
            'baths': row.get('baths'),
            'sqft': row.get('sqft'),
            'lot': row.get('lot'),
            'built': row.get('built'),
            'hoa': row.get('hoa'),
            'asking': asking,
            'original_price': orig_price,
            'price_cuts': price_cuts,
            'listed_date': row.get('listed_date') or (prev.get('listed_date') if prev else None),
            'last_sale_date': row.get('last_sale_date') or (prev.get('last_sale_date') if prev else None),
            'last_sale_price': row.get('last_sale_price') if row.get('last_sale_price') is not None else (prev.get('last_sale_price') if prev else None),
            'has_pool': row.get('has_pool') if row.get('has_pool') is not None else (prev.get('has_pool') if prev else None),
            'days_listed': row.get('days_listed'),
            'url': row.get('url'),
            'source': row.get('source', 'rentcast'),
            'active': True,
            'first_seen_at': prev.get('first_seen_at', now_iso) if prev else now_iso,
            'last_seen_at': last_seen_at,
            'price_history': price_history,
        }
        grade_doc = dict(row)
        grade_doc.update({
            'market_id': market_id,
            'state': market['state'],
            'free_yard': free_yard,
            'active': True,
            'graded_at': now_iso,
            'first_seen_at': listing_doc['first_seen_at'],
            'price_history': price_history,
        })
        ops.append((db.collection('listings').document(lid), listing_doc, True))
        ops.append((db.collection('grades').document(lid), grade_doc, False))

    # Mark disappeared listings inactive only on a full-market active refresh
    if mark_missing_inactive:
        for lid, prev in existing.items():
            if prev.get('active') and lid not in seen_ids:
                ops.append((db.collection('listings').document(lid), {'active': False, 'removed_at': now_iso}, True))
                ops.append((db.collection('grades').document(lid), {'active': False}, True))

    # Upsert only new sold comps from rentcast/sold_history.csv
    sold_csv = os.path.join(HERE, 'data', 'rentcast', 'sold_history.csv')
    known_sold = existing_sold_ids or set()
    sold_added_count = 0
    if os.path.exists(sold_csv):
        with open(sold_csv, newline='') as f:
            for r in csv.DictReader(f):
                try:
                    sd = datetime.strptime(r['SOLD DATE'], '%B-%d-%Y').date().isoformat()
                except (ValueError, KeyError):
                    continue
                try:
                    sold_price = float(r['PRICE']) if r.get('PRICE') else None
                except (ValueError, TypeError):
                    sold_price = None
                if sold_price is None or sold_price <= 0:
                    continue
                cid = f"{slugify(r['ADDRESS'], r['CITY'], r.get('ZIP OR POSTAL CODE'))}_{sd}"
                if cid in known_sold:
                    continue
                known_sold.add(cid)
                sold_added_count += 1
                has_pool_raw = str(r.get('HAS_POOL') or '').strip()
                has_pool_val = True if has_pool_raw == '1' else (False if has_pool_raw == '0' else None)
                ops.append((db.collection('sold_comps').document(cid), {
                    'market_id': market_id,
                    'address': r['ADDRESS'],
                    'city': r['CITY'],
                    'state': r.get('STATE OR PROVINCE') or market['state'],
                    'zip': str(r.get('ZIP OR POSTAL CODE') or '')[:5],
                    'type': 'House' if r['PROPERTY TYPE'] == 'Single Family Residential' else 'Townhouse',
                    'beds': float(r['BEDS']) if r.get('BEDS') else None,
                    'baths': float(r['BATHS']) if r.get('BATHS') else None,
                    'sqft': float(r['SQUARE FEET']) if r.get('SQUARE FEET') else None,
                    'lot': float(r['LOT SIZE']) if r.get('LOT SIZE') else None,
                    'built': float(r['YEAR BUILT']) if r.get('YEAR BUILT') else None,
                    'hoa': float(r['HOA/MONTH']) if r.get('HOA/MONTH') else None,
                    'sold_price': sold_price,
                    'sold_date': sd,
                    'lat': float(r['LATITUDE']) if r.get('LATITUDE') else None,
                    'lon': float(r['LONGITUDE']) if r.get('LONGITUDE') else None,
                    'has_pool': has_pool_val,
                    'url': r.get(URLCOL, ''),
                    'source': 'rentcast',
                }, True))

    commit_batches(db, ops)

    # Record run summary
    by_city = {}
    for row in listings_data:
        c = row.get('city') or 'Unknown'
        s = by_city.setdefault(c, {'total': 0, 'scored': 0})
        s['total'] += 1
        if row.get('score') is not None:
            s['scored'] += 1
    v2 = next(
        (m for m in methods_data if 'grader now' in str(m.get('method', '')).lower()
         or 'road' in str(m.get('method', '')).lower()),
        methods_data[-1] if methods_data else {},
    )
    run_id = run_meta.get('run_id') or (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + f'_{market_id}')
    summary = {
        'market_id': market_id,
        'started_at': run_meta['started_at'],
        'finished_at': now_iso,
        'trigger': run_meta['trigger'],
        'fetch_mode': run_meta.get('fetch_mode'),
        'target_cities': run_meta.get('target_cities'),
        'target_address': run_meta.get('target_address'),
        'status': 'ok',
        'stage': 'done',
        'rentcast_calls_used': run_meta.get('calls_used', 0),
        'active_count': len(listings_data),
        'scored_count': sum(1 for r in listings_data if r.get('score') is not None),
        'new_listings_count': new_count,
        'price_drops_count': drop_count,
        'sold_comps_added': sold_added_count,
        'counts_by_city': by_city,
        'backtest_median_miss_pct': v2.get('median_error_pct', v2.get('median_err_pct')),
        'backtest_within_10_pct': v2.get('within_10_pct', v2.get('within_10pct')),
    }
    if run_meta.get('target_address'):
        matched = find_matched_listing(
            listings_data,
            run_meta['target_address'],
            rc_matched_address=run_meta.get('rc_matched_address'),
            rc_matched_city=run_meta.get('rc_matched_city'),
            rc_matched_zip=run_meta.get('rc_matched_zip'),
        )
        if matched:
            summary.update({
                'matched_listing_id': slugify(matched['address'], matched['city'], matched.get('zip')),
                'matched_address': matched.get('address'),
                'matched_city': matched.get('city'),
                'matched_score': matched.get('score'),
                'matched_label': matched.get('label'),
                'matched_asking': matched.get('asking'),
            })
    db.collection('runs').document(run_id).set(summary, merge=True)
    print('run_job: Firestore sync complete:', json.dumps(summary), file=sys.stderr)
    return summary


def upload_exports_to_gcs(bucket, market_id):
    exports = [
        (os.path.join(HERE, 'out', 'listings.json'), 'listings.json'),
        (os.path.join(HERE, 'out', 'test.json'), 'test.json'),
        (os.path.join(HERE, 'out', 'methods.json'), 'methods.json'),
        (os.path.join(HERE, 'page', 'v2', 'homes.json'), 'homes.json'),
        (os.path.join(HERE, 'page', 'v2', 'roads.json'), 'roads.json'),
    ]
    for src, name in exports:
        if os.path.exists(src):
            bucket.blob(f'exports/{market_id}/latest/{name}').upload_from_filename(
                src, content_type='application/json'
            )


def main():
    default_mode = (os.environ.get('FETCH_MODE') or 'all').strip().lower() or 'all'
    p = argparse.ArgumentParser(description='Aurelian Cloud Run Job entrypoint')
    p.add_argument('--local', action='store_true', help='Skip Firestore/GCS sync (local test run)')
    p.add_argument('--skip-rentcast', action='store_true', help='Skip RentCast pull (grade existing CSVs only)')
    p.add_argument('--mode', choices=('active', 'sold', 'all'), default=default_mode,
                   help='RentCast fetch mode (default: FETCH_MODE env or all)')
    p.add_argument('--cities', default=os.environ.get('TARGET_CITIES', '').strip() or None,
                   help='Optional comma/semicolon-separated subset of market cities to query')
    p.add_argument('--backfill-sold', action='store_true',
                   help='Fetch 365 days of sold comps (including full sale history) within the monthly call cap')
    p.add_argument('--sold-days', type=int, default=None,
                   help='Optional override for sold-comp lookback window in days')
    p.add_argument('--max-calls', type=int, default=None,
                   help='Optional per-run RentCast API call cap (clamped to remaining monthly cap)')
    args = p.parse_args()

    local_only = args.local or os.environ.get('LOCAL_ONLY', '').lower() == 'true'
    market_id, market = load_market()
    project_id = os.environ.get('GCP_PROJECT', 'aurelian-house-grader')
    bucket_name = os.environ.get('GCS_BUCKET', f'{project_id}-data')
    force_maps = os.environ.get('REFRESH_MAPS', '').lower() == 'true'
    backfill_sold = args.backfill_sold or os.environ.get('BACKFILL_SOLD', '').lower() == 'true'
    target_address = os.environ.get('TARGET_ADDRESS', '').strip() or None
    target_cities = (args.cities or '').strip() or None
    fetch_mode = args.mode
    trigger = os.environ.get('TRIGGER') or ('adhoc_address' if target_address else 'manual')
    run_id = (
        os.environ.get('RUN_ID', '').strip()
        or (datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + f'_{market_id}')
    )

    is_full_active_refresh = (
        not args.skip_rentcast
        and not target_address
        and fetch_mode in ('active', 'all')
        and not target_cities
    )
    fetched_active = (
        not args.skip_rentcast
        and (bool(target_address) or fetch_mode in ('active', 'all'))
    )

    run_meta = {
        'run_id': run_id,
        'started_at': datetime.now(timezone.utc).isoformat(),
        'trigger': trigger,
        'fetch_mode': 'skip' if args.skip_rentcast else ('address' if target_address else fetch_mode),
        'target_cities': [c.strip() for c in re.split(r'[,;]+', target_cities) if c.strip()] if target_cities else None,
        'target_address': target_address,
        'calls_used': 0,
    }

    db = bucket = None
    need_maps = force_maps or not os.path.exists(os.path.join(HERE, 'geo', 'segments.parquet'))
    hydrated_sold = 0
    existing_sold_ids = set()

    try:
        if not local_only:
            from google.cloud import firestore, storage
            db = firestore.Client(project=project_id)
            bucket = storage.Client(project=project_id).bucket(bucket_name)
            update_run_doc(db, run_id, {
                'status': 'running',
                'stage': 'fetching',
                'market_id': market_id,
                'trigger': trigger,
                'fetch_mode': run_meta['fetch_mode'],
                'target_address': target_address,
                'started_at': run_meta['started_at'],
            })
            need_maps = sync_geo_from_gcs(bucket, market_id, force_maps)
            download_redfin_from_gcs(bucket, market_id)
            hydrated_sold, existing_sold_ids = hydrate_sold_history_from_firestore(db, market_id)
            if not is_full_active_refresh:
                hydrate_active_listings_from_firestore(db, market_id)

        env = os.environ.copy()
        env['AREA_BOX'] = ','.join(str(x) for x in market['bbox'])
        if need_maps:
            run_cmd(['bash', 'tools/fetch_public_data.sh'], env=env)
            if bucket:
                upload_geo_to_gcs(bucket, market_id)

        hud_safmr_path = os.path.join(HERE, 'data', 'hud_safmr.json')
        if not os.path.exists(hud_safmr_path):
            try:
                run_cmd(['python3', 'tools/fetch_hud_safmr.py'], env=env)
                if bucket and os.path.exists(hud_safmr_path):
                    bucket.blob('market/hud_safmr.json').upload_from_filename(hud_safmr_path)
                    print('run_job: uploaded data/hud_safmr.json to GCS market cache.', file=sys.stderr)
            except RuntimeError as e:
                print(
                    f'run_job: warning: failed to fetch HUD SAFMR ({e}); continuing with ZORI fallback.',
                    file=sys.stderr,
                )

        if not args.skip_rentcast:
            requested_max_calls = (
                args.max_calls
                if args.max_calls is not None
                else int(os.environ.get('MAX_RENTCAST_CALLS', '20'))
            )
            effective_max_calls = requested_max_calls
            if db is not None:
                monthly_cap = int(os.environ.get('MONTHLY_RENTCAST_CAP', str(MONTHLY_RENTCAST_CAP)))
                used_this_month = monthly_rentcast_calls_used(db)
                effective_max_calls = resolve_effective_max_calls(
                    requested_max_calls, used_this_month, monthly_cap=monthly_cap
                )
                print(
                    f'run_job: RentCast monthly budget {used_this_month}/{monthly_cap} used; '
                    f'effective --max-calls={effective_max_calls}',
                    file=sys.stderr, flush=True,
                )
                if effective_max_calls <= 0:
                    raise RuntimeError(
                        f'RentCast monthly call cap reached ({used_this_month}/{monthly_cap} calls used this month). '
                        'Wait for the monthly reset, or run with --skip-rentcast to re-grade existing data.'
                    )

            cmd = ['python3', 'tools/fetch_rentcast.py', '--market', market_id, '--max-calls', str(effective_max_calls)]
            if target_address:
                cmd += ['--address', target_address]
            else:
                if args.sold_days is not None:
                    sold_days = args.sold_days
                elif backfill_sold or hydrated_sold == 0:
                    sold_days = 365
                else:
                    sold_days = int(os.environ.get('SOLD_DAYS', '14'))
                cmd += ['--mode', fetch_mode, '--sold-days', str(sold_days)]
                if target_cities:
                    cmd += ['--cities', target_cities]
            run_cmd(cmd, env=env)
            meta_path = os.path.join(HERE, 'data', 'rentcast', 'meta.json')
            rc_meta = json.load(open(meta_path)) if os.path.exists(meta_path) else {}
            calls_used = rc_meta.get('calls_used', 0)
            run_meta['calls_used'] = calls_used

            if target_address and (rc_meta.get('not_found') or rc_meta.get('matched_count', 1) == 0):
                not_found_msg = (
                    f"No active for-sale listing found for '{target_address}' on RentCast. "
                    "Check the spelling and city, or make sure it's currently listed for sale."
                )
                print(f'run_job: {not_found_msg}', file=sys.stderr)
                update_run_doc(db, run_id, {
                    'status': 'not_found',
                    'stage': 'done',
                    'error_message': not_found_msg,
                    'rentcast_calls_used': calls_used,
                    'finished_at': datetime.now(timezone.utc).isoformat(),
                })
                return

            if target_address:
                run_meta['rc_matched_address'] = rc_meta.get('matched_address')
                run_meta['rc_matched_city'] = rc_meta.get('matched_city')
                run_meta['rc_matched_zip'] = rc_meta.get('matched_zip')

            update_run_doc(db, run_id, {
                'status': 'running',
                'stage': 'grading',
                'rentcast_calls_used': calls_used,
            })
        else:
            update_run_doc(db, run_id, {
                'status': 'running',
                'stage': 'grading',
            })

        run_cmd(['bash', 'tools/run_all.sh'], env=env)
        run_cmd(['python3', 'page/v2/build.py'], env=env)

        if not local_only:
            update_run_doc(db, run_id, {
                'status': 'running',
                'stage': 'saving',
            })
            sync_to_firestore(
                db, market_id, market, run_meta,
                mark_missing_inactive=is_full_active_refresh,
                fetched_active=fetched_active,
                existing_sold_ids=existing_sold_ids,
            )
            upload_exports_to_gcs(bucket, market_id)
    except (Exception, SystemExit) as exc:
        if isinstance(exc, SystemExit) and exc.code in (None, 0):
            raise
        if db is not None:
            try:
                update_run_doc(db, run_id, {
                    'status': 'error',
                    'stage': 'done',
                    'error_message': str(exc)[:300] or 'Job failed unexpectedly.',
                    'finished_at': datetime.now(timezone.utc).isoformat(),
                })
            except Exception as write_err:
                print(f'run_job: failed to record error status: {write_err}', file=sys.stderr)
        raise


if __name__ == '__main__':
    main()
