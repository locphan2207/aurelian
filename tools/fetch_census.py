"""Fetch US Census ACS 5-year tract-level median household income, owner-occupancy, and vacancy rates for Orange County, CA.
Writes data/census_income.json keyed by 11-digit tract GEOID (state+county+tract).
Uses api.census.gov when CENSUS_API_KEY is set, and falls back to the keyless Esri Living Atlas
US Census ACS FeatureServers when CENSUS_API_KEY is unset."""
import json, os, sys, urllib.parse, urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'data', 'census_income.json')
YEAR = os.environ.get('CENSUS_YEAR', '2023')
ESRI_ACS_URL = (
    'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/'
    'ACS_Median_Income_by_Race_and_Age_Selp_Emp_Boundaries/FeatureServer/2/query'
)
ESRI_OCCUPANCY_URL = (
    'https://services.arcgis.com/P3ePLMYs2RVChkJx/arcgis/rest/services/'
    'ACS_Housing_Units_Occupancy_View_Boundaries/FeatureServer/2/query'
)
ESRI_PAGE_SIZE = 500


def to_int(v):
    try:
        n = int(round(float(v)))
        return n if n >= 0 else None
    except (ValueError, TypeError):
        return None


def to_pct(v):
    try:
        f = float(v)
        return round(f, 1) if f >= 0 else None
    except (ValueError, TypeError):
        return None


def fetch_census_api(key):
    params = urllib.parse.urlencode({
        'get': 'NAME,B19013_001E,B25003_001E,B25003_002E,B25002_001E,B25002_003E',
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
        units = to_int(r[idx['B25002_001E']])
        vacant = to_int(r[idx['B25002_003E']])
        tracts[geoid] = {
            'name': r[idx['NAME']],
            'median_income': inc,
            'owner_occupied_pct': round(100.0 * own / tot, 1) if (own is not None and tot) else None,
            'vacancy_pct': round(100.0 * vacant / units, 1) if (vacant is not None and units) else None,
        }
    return tracts


def _query_esri_acs(url, out_fields):
    features = []
    offset = 0
    while True:
        params = urllib.parse.urlencode({
            'where': "State='California' AND County='Orange County'",
            'outFields': out_fields,
            'orderByFields': 'GEOID',
            'returnGeometry': 'false',
            'resultOffset': offset,
            'resultRecordCount': ESRI_PAGE_SIZE,
            'f': 'json',
        })
        req = urllib.request.Request(f'{url}?{params}', headers={'User-Agent': 'house-grader-research'})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.load(resp)
        if 'error' in data:
            raise RuntimeError(f"Esri Living Atlas ACS query error: {data['error']}")
        batch = data.get('features') or []
        if not batch:
            break
        features.extend(batch)
        offset += len(batch)
        if not data.get('exceededTransferLimit'):
            break
    return features


def fetch_esri_living_atlas():
    tracts = {}
    for feat in _query_esri_acs(ESRI_ACS_URL, 'GEOID,NAME,B19049_001E'):
        attrs = feat.get('attributes') or {}
        geoid = str(attrs.get('GEOID') or '').strip()
        if not geoid:
            continue
        tracts[geoid] = {
            'name': attrs.get('NAME') or '',
            'median_income': to_int(attrs.get('B19049_001E')),
            'owner_occupied_pct': None,
            'vacancy_pct': None,
        }
    for feat in _query_esri_acs(ESRI_OCCUPANCY_URL, 'GEOID,B25003_calc_pctOwnE,B25002_calc_pctVacE'):
        attrs = feat.get('attributes') or {}
        geoid = str(attrs.get('GEOID') or '').strip()
        if not geoid:
            continue
        entry = tracts.setdefault(geoid, {
            'name': '',
            'median_income': None,
            'owner_occupied_pct': None,
            'vacancy_pct': None,
        })
        entry['owner_occupied_pct'] = to_pct(attrs.get('B25003_calc_pctOwnE'))
        entry['vacancy_pct'] = to_pct(attrs.get('B25002_calc_pctVacE'))
    return tracts


def main():
    key = os.environ.get('CENSUS_API_KEY', '').strip()
    if key:
        source = 'census_api'
        tracts = fetch_census_api(key)
    else:
        source = 'esri_living_atlas_acs'
        print(
            'fetch_census.py: CENSUS_API_KEY not set; fetching Orange County tracts from Esri Living Atlas ACS.',
            file=sys.stderr,
        )
        tracts = fetch_esri_living_atlas()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w') as f:
        json.dump({'year': YEAR, 'county': '06059', 'source': source, 'tracts': tracts}, f, indent=1)
    print(f'fetch_census.py: saved {len(tracts)} Orange County tracts ({source}) to {OUT}', file=sys.stderr)


if __name__ == '__main__':
    main()
