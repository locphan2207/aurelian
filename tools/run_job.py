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
  MAX_RENTCAST_CALLS Hard cap on RentCast API calls per run (default: 8)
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
]
MAP_MAX_AGE_DAYS = 30


def slugify(addr, city, zip_code=''):
    raw = ' '.join(p for p in (addr, city, str(zip_code or '')[:5]) if p)
    return re.sub(r'[^a-z0-9]+', '-', raw.lower()).strip('-')[:120]


def load_market(market_id=None):
    cfg = json.load(open(MARKETS_PATH))
    mid = market_id or os.environ.get('MARKET_ID') or cfg['default_market']
    return mid, cfg['markets'][mid]


def run_cmd(cmd, env=None):
    print('+', ' '.join(cmd), file=sys.stderr, flush=True)
    res = subprocess.run(cmd, cwd=HERE, env=env or os.environ.copy(), check=True)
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
    for blob in bucket.list_blobs(prefix=f'geo/{market_id}/'):
        name = os.path.basename(blob.name)
        if not name or name == 'manifest.json':
            continue
        blob.download_to_filename(os.path.join(HERE, 'geo', name))

    for name in ('zhvi_sfr.csv', 'census_income.json'):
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
    for path in glob.glob(os.path.join(HERE, 'geo', '*')):
        if os.path.basename(path) == 'tags.json' or not os.path.isfile(path):
            continue
        bucket.blob(f'geo/{market_id}/{os.path.basename(path)}').upload_from_filename(path)
    for name in ('zhvi_sfr.csv', 'census_income.json'):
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


def hydrate_sold_history_from_firestore(db, market_id):
    """Restore rolling 400-day sold comps from Firestore into data/rentcast/sold_history.csv."""
    from google.cloud.firestore_v1.base_query import FieldFilter
    cutoff = (date.today() - timedelta(days=400)).isoformat()
    docs = db.collection('sold_comps').where(filter=FieldFilter('market_id', '==', market_id)).stream()
    rows = []
    for d in docs:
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
        })
    if rows:
        out_path = os.path.join(HERE, 'data', 'rentcast', 'sold_history.csv')
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, 'w', newline='') as f:
            w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
            w.writeheader()
            w.writerows(rows)
        print(f'run_job: hydrated {len(rows)} sold comps from Firestore.', file=sys.stderr)
    return len(rows)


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
        })
    if rows:
        out_path = os.path.join(HERE, 'data', 'rentcast', 'active.csv')
        os.makedirs(os.path.dirname(out_path), exist_ok=True)
        with open(out_path, 'w', newline='') as f:
            w = csv.DictWriter(f, fieldnames=CSV_FIELDS)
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


def sync_to_firestore(db, market_id, market, run_meta, mark_missing_inactive=True, fetched_active=True):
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
        price_history = list(prev.get('price_history', [])) if prev else []
        asking = row.get('asking')
        if not prev:
            new_count += 1
            if asking is not None:
                price_history.append({'date': today_iso, 'price': asking})
        elif asking is not None and (not price_history or price_history[-1].get('price') != asking):
            if price_history and asking < (price_history[-1].get('price') or 0):
                drop_count += 1
            price_history.append({'date': today_iso, 'price': asking})

        free_yard = None
        if row.get('type') == 'House' and row.get('lot') and row.get('sqft'):
            free_yard = round(row['lot'] - 0.75 * row['sqft'])

        last_seen_at = now_iso if (fetched_active or not prev) else prev.get('last_seen_at', now_iso)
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

    # Upsert sold comps from rentcast/sold_history.csv
    sold_csv = os.path.join(HERE, 'data', 'rentcast', 'sold_history.csv')
    if os.path.exists(sold_csv):
        with open(sold_csv, newline='') as f:
            for r in csv.DictReader(f):
                try:
                    sd = datetime.strptime(r['SOLD DATE'], '%B-%d-%Y').date().isoformat()
                except (ValueError, KeyError):
                    continue
                cid = f"{slugify(r['ADDRESS'], r['CITY'], r.get('ZIP OR POSTAL CODE'))}_{sd}"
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
                    'sold_price': float(r['PRICE']) if r.get('PRICE') else None,
                    'sold_date': sd,
                    'lat': float(r['LATITUDE']) if r.get('LATITUDE') else None,
                    'lon': float(r['LONGITUDE']) if r.get('LONGITUDE') else None,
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
    run_id = datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ') + f'_{market_id}'
    summary = {
        'market_id': market_id,
        'started_at': run_meta['started_at'],
        'finished_at': now_iso,
        'trigger': run_meta['trigger'],
        'fetch_mode': run_meta.get('fetch_mode'),
        'target_cities': run_meta.get('target_cities'),
        'status': 'ok',
        'rentcast_calls_used': run_meta.get('calls_used', 0),
        'active_count': len(listings_data),
        'scored_count': sum(1 for r in listings_data if r.get('score') is not None),
        'new_listings_count': new_count,
        'price_drops_count': drop_count,
        'counts_by_city': by_city,
        'backtest_median_miss_pct': v2.get('median_error_pct', v2.get('median_err_pct')),
        'backtest_within_10_pct': v2.get('within_10_pct', v2.get('within_10pct')),
    }
    db.collection('runs').document(run_id).set(summary)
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
    args = p.parse_args()

    local_only = args.local or os.environ.get('LOCAL_ONLY', '').lower() == 'true'
    market_id, market = load_market()
    project_id = os.environ.get('GCP_PROJECT', 'aurelian-house-grader')
    bucket_name = os.environ.get('GCS_BUCKET', f'{project_id}-data')
    force_maps = os.environ.get('REFRESH_MAPS', '').lower() == 'true'
    backfill_sold = os.environ.get('BACKFILL_SOLD', '').lower() == 'true'
    target_address = os.environ.get('TARGET_ADDRESS', '').strip() or None
    target_cities = (args.cities or '').strip() or None
    fetch_mode = args.mode
    trigger = os.environ.get('TRIGGER') or ('adhoc_address' if target_address else 'manual')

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
        'started_at': datetime.now(timezone.utc).isoformat(),
        'trigger': trigger,
        'fetch_mode': 'skip' if args.skip_rentcast else ('address' if target_address else fetch_mode),
        'target_cities': [c.strip() for c in re.split(r'[,;]+', target_cities) if c.strip()] if target_cities else None,
        'calls_used': 0,
    }

    db = bucket = None
    need_maps = force_maps or not os.path.exists(os.path.join(HERE, 'geo', 'segments.parquet'))
    hydrated_sold = 0

    if not local_only:
        from google.cloud import firestore, storage
        db = firestore.Client(project=project_id)
        bucket = storage.Client(project=project_id).bucket(bucket_name)
        need_maps = sync_geo_from_gcs(bucket, market_id, force_maps)
        download_redfin_from_gcs(bucket, market_id)
        hydrated_sold = hydrate_sold_history_from_firestore(db, market_id)
        if not is_full_active_refresh:
            hydrate_active_listings_from_firestore(db, market_id)

    env = os.environ.copy()
    env['AREA_BOX'] = ','.join(str(x) for x in market['bbox'])
    if need_maps:
        run_cmd(['bash', 'tools/fetch_public_data.sh'], env=env)
        if bucket:
            upload_geo_to_gcs(bucket, market_id)

    if not args.skip_rentcast:
        cmd = ['python3', 'tools/fetch_rentcast.py', '--market', market_id]
        if target_address:
            cmd += ['--address', target_address]
        else:
            sold_days = 365 if (backfill_sold or hydrated_sold == 0) else int(os.environ.get('SOLD_DAYS', '14'))
            cmd += ['--mode', fetch_mode, '--sold-days', str(sold_days)]
            if target_cities:
                cmd += ['--cities', target_cities]
        run_cmd(cmd, env=env)
        meta_path = os.path.join(HERE, 'data', 'rentcast', 'meta.json')
        if os.path.exists(meta_path):
            run_meta['calls_used'] = json.load(open(meta_path)).get('calls_used', 0)

    run_cmd(['bash', 'tools/run_all.sh'], env=env)
    run_cmd(['python3', 'page/v2/build.py'], env=env)

    if not local_only:
        sync_to_firestore(
            db, market_id, market, run_meta,
            mark_missing_inactive=is_full_active_refresh,
            fetched_active=fetched_active,
        )
        upload_exports_to_gcs(bucket, market_id)


if __name__ == '__main__':
    main()
