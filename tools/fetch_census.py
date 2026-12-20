"""Fetch US Census ACS 5-year tract-level median household income and owner-occupancy for Orange County, CA.
Writes data/census_income.json keyed by 11-digit tract GEOID (state+county+tract).
Optional: skips cleanly if CENSUS_API_KEY is not set (free key at https://api.census.gov/data/key_signup.html)."""
import json, os, sys, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'data', 'census_income.json')
YEAR = os.environ.get('CENSUS_YEAR', '2023')


def to_int(v):
    try:
        n = int(v)
        return n if n >= 0 else None
    except (ValueError, TypeError):
        return None


def main():
    key = os.environ.get('CENSUS_API_KEY', '').strip()
    if not key:
        print('fetch_census.py: CENSUS_API_KEY not set; skipping Census ACS income fetch.', file=sys.stderr)
        return
    params = urllib.parse.urlencode({
        'get': 'NAME,B19013_001E,B25003_001E,B25003_002E',
        'for': 'tract:*',
        'in': 'state:06 county:059',
        'key': key,
    })
    url = f'https://api.census.gov/data/{YEAR}/acs/acs5?{params}'
    req = urllib.request.Request(url, headers={'User-Agent': 'house-grader-research'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        rows = json.load(resp)
    head, body = rows[0], rows[1:]
    idx = {name: i for i, name in enumerate(head)}
    tracts = {}
    for r in body:
        geoid = r[idx['state']] + r[idx['county']] + r[idx['tract']]
        inc = to_int(r[idx['B19013_001E']])
        tot = to_int(r[idx['B25003_001E']])
        own = to_int(r[idx['B25003_002E']])
        tracts[geoid] = {
            'name': r[idx['NAME']],
            'median_income': inc,
            'owner_occupied_pct': round(100.0 * own / tot, 1) if (own is not None and tot) else None,
        }
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump({'year': YEAR, 'county': '06059', 'tracts': tracts}, f, indent=1)
    print(f'fetch_census.py: saved {len(tracts)} Orange County tracts to {OUT}', file=sys.stderr)


if __name__ == '__main__':
    main()
