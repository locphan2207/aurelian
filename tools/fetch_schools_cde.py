"""Fetch official 2025 California Dept. of Education (CDE) school attendance boundaries
and academic performance ratings for Orange County, CA from CDE's keyless ArcGIS FeatureServers.

Outputs:
  geo/school_attendance.json
    GeoJSON FeatureCollection of Orange County Elementary, Middle, and High school attendance
    polygons (EPSG:4326) with properties: CDSCode, DistrictName, SchoolName, SchoolLevel.

  data/school_ratings.json
    JSON object with schema:
    {
      "year": 2025,
      "county": "Orange",
      "county_code": "30",
      "source": "cde_arcgis_2025",
      "tier_scores": {"1": 20.0, "2": 42.0, "3": 64.0, "4": 82.0, "5": 96.0},
      "weights": {
        "ELAcolorALL": 0.35,
        "MathcolorALL": 0.35,
        "ScicolorALL": 0.15,
        "CCIcolorALL": 0.10,
        "GradcolorALL": 0.05
      },
      "schools": {
        "<14-digit CDSCode>": {
          "CDSCode": str,
          "CDCode": str,
          "DistrictName": str,
          "SchoolName": str,
          "SchoolLevel": str,
          "Charter": str,
          "DASS": str,
          "Latitude": float | None,
          "Longitude": float | None,
          "ELAcolorALL": int | None,
          "MathcolorALL": int | None,
          "ScicolorALL": int | None,
          "CCIcolorALL": int | None,
          "GradcolorALL": int | None,
          "acad_score": float | None
        }
      },
      "districts": {
        "<14-digit CDSCode>": {
          "CDSCode": str,
          "CDCode": str,
          "DistrictName": str,
          "ELAcolorALL": int | None,
          "MathcolorALL": int | None,
          "ScicolorALL": int | None,
          "CCIcolorALL": int | None,
          "GradcolorALL": int | None,
          "acad_score": float | None
        }
      }
    }
"""
import json
import os
import sys
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
GEO_OUT = os.path.join(HERE, 'geo', 'school_attendance.json')
DATA_OUT = os.path.join(HERE, 'data', 'school_ratings.json')

CDE_BASE = 'https://services3.arcgis.com/fdvHcZVgB2QSRNkL/arcgis/rest/services'
ATTENDANCE_URL = f'{CDE_BASE}/School_Attendance_Areas/FeatureServer/0/query'
SCHOOLS_URL = f'{CDE_BASE}/SchoolSitesNavigatorTable2025/FeatureServer/0/query'
DISTRICTS_URL = f'{CDE_BASE}/DistrictAreasNavigatorTable2025/FeatureServer/0/query'

PAGE_SIZE = 1000
TIER_SCORES = {1: 20.0, 2: 42.0, 3: 64.0, 4: 82.0, 5: 96.0}
ACADEMIC_WEIGHTS = (
    ('ELAcolorALL', 0.35),
    ('MathcolorALL', 0.35),
    ('ScicolorALL', 0.15),
    ('CCIcolorALL', 0.10),
    ('GradcolorALL', 0.05),
)
COLOR_FIELDS = [field for field, _ in ACADEMIC_WEIGHTS]


def _to_tier(val):
    try:
        n = int(val)
        return n if n in TIER_SCORES else None
    except (ValueError, TypeError):
        return None


def _to_float(val):
    try:
        return float(val) if val is not None else None
    except (ValueError, TypeError):
        return None


def compute_acad_score(attrs):
    """Weighted 0-100 academic score across available official 1-5 CA Dashboard tiers."""
    weighted_sum = 0.0
    total_weight = 0.0
    for field, weight in ACADEMIC_WEIGHTS:
        tier = _to_tier(attrs.get(field))
        if tier is not None:
            weighted_sum += TIER_SCORES[tier] * weight
            total_weight += weight
    if total_weight <= 0:
        return None
    return round(weighted_sum / total_weight, 1)


def query_arcgis_paginated(url, base_params, fmt='json'):
    """Paginate an ArcGIS FeatureServer query using resultOffset and exceededTransferLimit."""
    features = []
    offset = 0
    while True:
        params = dict(base_params)
        params.update({
            'resultOffset': offset,
            'resultRecordCount': PAGE_SIZE,
            'f': fmt,
        })
        req = urllib.request.Request(
            f'{url}?{urllib.parse.urlencode(params)}',
            headers={'User-Agent': 'house-grader-research'},
        )
        with urllib.request.urlopen(req, timeout=60) as resp:
            data = json.load(resp)
        if 'error' in data:
            raise RuntimeError(f"CDE ArcGIS query error ({url}): {data['error']}")
        batch = data.get('features') or []
        if not batch:
            break
        features.extend(batch)
        offset += len(batch)
        exceeded = bool(
            data.get('exceededTransferLimit')
            or (data.get('properties') or {}).get('exceededTransferLimit')
        )
        if not exceeded and len(batch) < PAGE_SIZE:
            break
    return features


def fetch_attendance_areas():
    return query_arcgis_paginated(
        ATTENDANCE_URL,
        {
            'where': "CountyName='Orange'",
            'outFields': 'CDSCode,DistrictName,SchoolName,SchoolLevel',
            'orderByFields': 'OBJECTID',
            'outSR': 4326,
        },
        fmt='geojson',
    )


def fetch_districts():
    district_color_fields = ['ELAcolorALL', 'MathcolorALL', 'CCIcolorALL', 'GradcolorALL']
    out_fields = ','.join(['CDSCode', 'CDCode', 'DistrictName'] + district_color_fields)
    raw = query_arcgis_paginated(
        DISTRICTS_URL,
        {
            'where': "CDSCode LIKE '30%'",
            'outFields': out_fields,
            'orderByFields': 'CDSCode',
            'returnGeometry': 'false',
        },
        fmt='json',
    )
    districts = {}
    cd_to_name = {}
    for feat in raw:
        attrs = feat.get('attributes') or {}
        cds = str(attrs.get('CDSCode') or '').strip()
        if not cds:
            continue
        cd_code = cds[:7]
        name = str(attrs.get('DistrictName') or '').strip()
        if cd_code and name:
            cd_to_name[cd_code] = name
        entry = {
            'CDSCode': cds,
            'CDCode': cd_code,
            'DistrictName': name,
            'acad_score': compute_acad_score(attrs),
        }
        for field in COLOR_FIELDS:
            entry[field] = _to_tier(attrs.get(field))
        districts[cds] = entry
    return districts, cd_to_name


def fetch_schools(cd_to_name):
    out_fields = ','.join(
        ['CDSCode', 'SchoolName', 'SchoolLevel', 'Charter', 'DASS', 'Latitude', 'Longitude']
        + COLOR_FIELDS
    )
    raw = query_arcgis_paginated(
        SCHOOLS_URL,
        {
            'where': "CDSCode LIKE '30%' AND Status='Active'",
            'outFields': out_fields,
            'orderByFields': 'CDSCode',
            'returnGeometry': 'false',
        },
        fmt='json',
    )
    schools = {}
    for feat in raw:
        attrs = feat.get('attributes') or {}
        cds = str(attrs.get('CDSCode') or '').strip()
        if not cds:
            continue
        cd_code = cds[:7]
        entry = {
            'CDSCode': cds,
            'CDCode': cd_code,
            'DistrictName': cd_to_name.get(cd_code, ''),
            'SchoolName': str(attrs.get('SchoolName') or '').strip(),
            'SchoolLevel': str(attrs.get('SchoolLevel') or '').strip(),
            'Charter': str(attrs.get('Charter') or '').strip(),
            'DASS': str(attrs.get('DASS') or '').strip(),
            'Latitude': _to_float(attrs.get('Latitude')),
            'Longitude': _to_float(attrs.get('Longitude')),
            'acad_score': compute_acad_score(attrs),
        }
        for field in COLOR_FIELDS:
            entry[field] = _to_tier(attrs.get(field))
        schools[cds] = entry
    return schools


def main():
    attendance = fetch_attendance_areas()
    districts, cd_to_name = fetch_districts()
    schools = fetch_schools(cd_to_name)

    os.makedirs(os.path.dirname(GEO_OUT), exist_ok=True)
    with open(GEO_OUT, 'w') as f:
        json.dump({'type': 'FeatureCollection', 'features': attendance}, f)

    os.makedirs(os.path.dirname(DATA_OUT), exist_ok=True)
    payload = {
        'year': 2025,
        'county': 'Orange',
        'county_code': '30',
        'source': 'cde_arcgis_2025',
        'tier_scores': {str(k): v for k, v in TIER_SCORES.items()},
        'weights': dict(ACADEMIC_WEIGHTS),
        'schools': schools,
        'districts': districts,
    }
    with open(DATA_OUT, 'w') as f:
        json.dump(payload, f, indent=1)

    print(
        f'fetch_schools_cde.py: saved {len(attendance)} attendance polygons to {GEO_OUT} '
        f'and {len(schools)} schools + {len(districts)} districts to {DATA_OUT}',
        file=sys.stderr,
    )


if __name__ == '__main__':
    main()
