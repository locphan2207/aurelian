"""Tag every home in data/*.csv with the public map layers in geo/. Output: geo/tags.json keyed by Redfin URL."""
from collections import Counter
import csv
import glob
import json
import math
import os
from shapely.geometry import Point, shape
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
ACTIVE_WELL_STATUSES = {'Active', 'Idle'}


def load_geo(name, required=True):
    path = os.path.join(HERE, 'geo', name)
    if not os.path.exists(path):
        if required:
            raise FileNotFoundError(path)
        return []
    with open(path) as fp:
        return json.load(fp).get('features', [])


def polys(feats):
    gs = [shape(f['geometry']) for f in feats if f.get('geometry')]
    return gs, STRtree(gs) if gs else None


liq, liq_t = polys(load_geo('liq0.json'))
tsu, tsu_t = polys([f for f in load_geo('tsunami.json') if (f.get('properties') or {}).get('Evacuate', '').startswith('Yes')])
fl_feats = [f for f in load_geo('flood.json') if f.get('geometry')]
fl = [shape(f['geometry']) for f in fl_feats]
fl_t = STRtree(fl) if fl else None
wells = [f for f in load_geo('wells.json', required=False) if f.get('geometry')]
wpts = [(f['geometry']['coordinates'][1], f['geometry']['coordinates'][0], f['properties']) for f in wells]

schools = [f for f in load_geo('schools.json', required=False) if f.get('geometry') and f['geometry'].get('type') == 'Point']
spts = [(f['geometry']['coordinates'][1], f['geometry']['coordinates'][0], (f.get('properties') or {}).get('NAME')) for f in schools]

census_path = os.path.join(HERE, 'data', 'census_income.json')
tracts_feats = [f for f in load_geo('tracts.json', required=False) if f.get('geometry')] if os.path.exists(census_path) else []
tracts_g = [shape(f['geometry']) for f in tracts_feats]
tracts_t = STRtree(tracts_g) if tracts_g else None
census_tracts = {}
if tracts_t is not None and os.path.exists(census_path):
    with open(census_path) as fp:
        census_tracts = json.load(fp).get('tracts', {})


def feet(lat1, lon1, lat2, lon2):
    x = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2)) * 364000
    y = (lat2 - lat1) * 364000
    return math.hypot(x, y)


def hit(tree, gs, p):
    return tree is not None and any(gs[i].contains(p) for i in tree.query(p))


RANK = {'A': 3, 'AE': 3, 'AH': 3, 'AO': 3, 'VE': 4, 'V': 4}


def flood(p):
    if fl_t is None:
        return None
    best = None
    for i in fl_t.query(p):
        if not fl[i].contains(p):
            continue
        pr = fl_feats[i]['properties']
        z, sub = pr['FLD_ZONE'], pr['ZONE_SUBTY'] or ''
        if z in RANK:
            lvl, word = RANK[z], f'FEMA zone {z}: flood insurance required with a mortgage'
        elif 'LEVEE' in sub:
            lvl, word = 2, 'FEMA zone X behind a levee: lower risk, insurance not required'
        elif '0.2' in sub:
            lvl, word = 2, 'FEMA zone X (500-year flood area): insurance not required'
        else:
            lvl, word = 1, 'FEMA zone X: minimal flood risk'
        if best is None or lvl > best[0]:
            best = (lvl, word, z)
    return best


def tract_info(p):
    if tracts_t is None:
        return None
    for i in tracts_t.query(p):
        if tracts_g[i].contains(p):
            geoid = (tracts_feats[i].get('properties') or {}).get('GEOID')
            return census_tracts.get(geoid)
    return None


out = {}
csv_files = (
    sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv')))
    + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv')))
)
for f in csv_files:
    with open(f) as fp:
        for r in csv.DictReader(fp):
            try:
                lat, lon = float(r['LATITUDE']), float(r['LONGITUDE'])
            except (ValueError, TypeError):
                continue
            key = r.get(URLCOL) or r['ADDRESS']
            if key in out:
                continue
            p = Point(lon, lat)
            near = sorted(
                ((feet(lat, lon, a, b), pr) for a, b, pr in wpts if abs(a - lat) < .004 and abs(b - lon) < .005),
                key=lambda t: t[0],
            )
            active_near = [t for t in near if t[1].get('WellStatus') in ACTIVE_WELL_STATUSES]
            fz = flood(p)
            rec = {
                'liquefaction': hit(liq_t, liq, p),
                'tsunami': hit(tsu_t, tsu, p),
                'flood_level': fz[0] if fz else None,
                'flood': fz[1] if fz else 'Not on a FEMA map',
                'well_ft': round(near[0][0]) if near else None,
                'well_status': near[0][1]['WellStatus'] if near else None,
                'wells_300ft': sum(1 for d, _ in near if d <= 300),
                'active_well_ft': round(active_near[0][0]) if active_near else None,
                'active_well_status': active_near[0][1]['WellStatus'] if active_near else None,
            }
            if spts:
                sd, sname = min((feet(lat, lon, a, b), name) for a, b, name in spts)
                rec['school_ft'] = round(sd)
                rec['school_name'] = sname
            if tracts_t is not None and census_tracts:
                ti = tract_info(p)
                rec['tract_income'] = ti.get('median_income') if ti else None
                rec['tract_owner_pct'] = ti.get('owner_occupied_pct') if ti else None
            out[key] = rec

with open(os.path.join(HERE, 'geo', 'tags.json'), 'w') as fp:
    json.dump(out, fp)

v = list(out.values())
print(
    len(v),
    'liq', sum(x['liquefaction'] for x in v),
    'tsunami', sum(x['tsunami'] for x in v),
    'flood', Counter(x['flood_level'] for x in v),
    'well<=100ft', sum(1 for x in v if x['well_ft'] is not None and x['well_ft'] <= 100),
    'well<=300ft', sum(1 for x in v if x['wells_300ft']),
    'active_well<=600ft', sum(1 for x in v if x['active_well_ft'] is not None and x['active_well_ft'] <= 600),
)
