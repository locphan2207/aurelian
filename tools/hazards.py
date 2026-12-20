"""Tag every home in data/*.csv with the public map layers in geo/. Output: geo/tags.json keyed by Redfin URL."""
import csv, glob, json, math, os, sys
from shapely.geometry import shape, Point
from shapely.strtree import STRtree
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
G = lambda n: json.load(open(os.path.join(HERE, 'geo', n)))['features']
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'

def polys(feats):
    gs = [shape(f['geometry']) for f in feats if f.get('geometry')]
    return gs, STRtree(gs)
liq, liq_t = polys(G('liq0.json'))
tsu, tsu_t = polys([f for f in G('tsunami.json') if f['properties']['Evacuate'].startswith('Yes')])
fl_feats = [f for f in G('flood.json') if f.get('geometry')]
fl = [shape(f['geometry']) for f in fl_feats]; fl_t = STRtree(fl)
wells = [f for f in G('wells.json') if f.get('geometry')]
wpts = [(f['geometry']['coordinates'][1], f['geometry']['coordinates'][0], f['properties']) for f in wells]

def feet(lat1, lon1, lat2, lon2):
    x = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2)) * 364000
    y = (lat2 - lat1) * 364000
    return math.hypot(x, y)

def hit(tree, gs, p): return any(gs[i].contains(p) for i in tree.query(p))

RANK = {'A': 3, 'AE': 3, 'AH': 3, 'AO': 3, 'VE': 4, 'V': 4}
def flood(p):
    best = None
    for i in fl_t.query(p):
        if not fl[i].contains(p): continue
        pr = fl_feats[i]['properties']; z, sub = pr['FLD_ZONE'], pr['ZONE_SUBTY'] or ''
        if z in RANK: lvl, word = RANK[z], f'FEMA zone {z}: flood insurance required with a mortgage'
        elif 'LEVEE' in sub: lvl, word = 2, 'FEMA zone X behind a levee: lower risk, insurance not required'
        elif '0.2' in sub: lvl, word = 2, 'FEMA zone X (500-year flood area): insurance not required'
        else: lvl, word = 1, 'FEMA zone X: minimal flood risk'
        if best is None or lvl > best[0]: best = (lvl, word, z)
    return best

out = {}
for f in sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv'))) + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv'))):
    for r in csv.DictReader(open(f)):
        try: lat, lon = float(r['LATITUDE']), float(r['LONGITUDE'])
        except (ValueError, TypeError): continue
        key = r.get(URLCOL) or r['ADDRESS']
        if key in out: continue
        p = Point(lon, lat)
        near = sorted(((feet(lat, lon, a, b), pr) for a, b, pr in wpts if abs(a - lat) < .004 and abs(b - lon) < .005), key=lambda t: t[0])
        fz = flood(p)
        out[key] = {'liquefaction': hit(liq_t, liq, p), 'tsunami': hit(tsu_t, tsu, p),
                    'flood_level': fz[0] if fz else None, 'flood': fz[1] if fz else 'Not on a FEMA map',
                    'well_ft': round(near[0][0]) if near else None,
                    'well_status': near[0][1]['WellStatus'] if near else None,
                    'wells_300ft': sum(1 for d, _ in near if d <= 300)}
json.dump(out, open(os.path.join(HERE, 'geo', 'tags.json'), 'w'))
from collections import Counter
v = list(out.values())
print(len(v), 'liq', sum(x['liquefaction'] for x in v), 'tsunami', sum(x['tsunami'] for x in v),
      'flood', Counter(x['flood_level'] for x in v), 'well<=100ft', sum(1 for x in v if x['well_ft'] is not None and x['well_ft'] <= 100),
      'well<=300ft', sum(1 for x in v if x['wells_300ft']))
