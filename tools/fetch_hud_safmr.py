"""Fetch HUD Small Area Fair Market Rents (SAFMR) by ZIP and bedroom count for Orange County, CA.

Uses HUD's official ArcGIS FeatureServer (no API key required, no RentCast quota used) and writes
data/hud_safmr.json keyed by 5-digit ZIP code.
"""
import json
import os
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(HERE, 'data', 'hud_safmr.json')

SERVICE_URL = (
    'https://services.arcgis.com/VTyQ9soqVukalItT/arcgis/rest/services/'
    'HUD_PDR_Small_Area_Fair_Market_Rents/FeatureServer/1'
)
# Santa Ana-Anaheim-Irvine, CA HUD Metro FMR Area (Orange County)
OC_HUD_CODE = 'METRO31080MM5945'
PAGE_SIZE = 1000


def to_int(val):
    try:
        n = int(round(float(val)))
        return n if n > 0 else None
    except (ValueError, TypeError):
        return None


def fetch_service_meta():
    url = f'{SERVICE_URL.rsplit("/", 1)[0]}?f=json'
    req = urllib.request.Request(url, headers={'User-Agent': 'house-grader-research'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.load(resp)
    desc = str(data.get('description') or '')
    fy = 'FY2026'
    for token in ('FY2028', 'FY2027', 'FY2026', 'FY2025'):
        if token in desc:
            fy = token
            break
    return fy


def fetch_safmr():
    zips = {}
    offset = 0
    while True:
        params = urllib.parse.urlencode({
            'where': f"HUD_CODE='{OC_HUD_CODE}'",
            'outFields': 'ID,FMR_NAME,SAFMR_0BR,SAFMR_1BR,SAFMR_2BR,SAFMR_3BR,SAFMR_4BR',
            'returnGeometry': 'false',
            'resultOffset': offset,
            'resultRecordCount': PAGE_SIZE,
            'f': 'json',
        })
        url = f'{SERVICE_URL}/query?{params}'
        req = urllib.request.Request(url, headers={'User-Agent': 'house-grader-research'})
        with urllib.request.urlopen(req, timeout=30) as resp:
            data = json.load(resp)
        features = data.get('features') or []
        for feat in features:
            attrs = feat.get('attributes') or {}
            zcode = str(attrs.get('ID') or '').strip()[:5]
            if not zcode or not zcode.isdigit():
                continue
            row = {
                '0': to_int(attrs.get('SAFMR_0BR')),
                '1': to_int(attrs.get('SAFMR_1BR')),
                '2': to_int(attrs.get('SAFMR_2BR')),
                '3': to_int(attrs.get('SAFMR_3BR')),
                '4': to_int(attrs.get('SAFMR_4BR')),
            }
            if any(row.values()):
                zips[zcode] = row
        if not data.get('exceededTransferLimit') or len(features) < PAGE_SIZE:
            break
        offset += len(features)
    return zips


def main():
    fy = fetch_service_meta()
    zips = fetch_safmr()
    if not zips:
        print('fetch_hud_safmr.py: no ZIP records returned from HUD ArcGIS service', file=sys.stderr)
        sys.exit(1)

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    payload = {
        'fiscal_year': fy,
        'hud_code': OC_HUD_CODE,
        'source': 'HUD Small Area Fair Market Rents (ArcGIS FeatureServer)',
        'includes_utilities': True,
        'zips': dict(sorted(zips.items())),
    }
    tmp = OUT + '.tmp'
    with open(tmp, 'w') as f:
        json.dump(payload, f, indent=2, sort_keys=True)
    os.replace(tmp, OUT)
    print(f'fetch_hud_safmr.py: wrote {len(zips)} OC ZIPs ({fy}) -> {OUT}')


if __name__ == '__main__':
    main()
