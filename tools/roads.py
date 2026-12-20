"""Add distance to the nearest busy road and freeway to geo/tags.json (Overture Maps road segments, from OpenStreetMap)."""
import csv, glob, json, math, os
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import Point
from shapely.strtree import STRtree
from shapely.ops import transform
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
t = pq.read_table(os.path.join(HERE, 'geo', 'segments.parquet')).to_pylist()
LAT0 = 33.72; KX = math.cos(math.radians(LAT0)) * 364000; KY = 364000   # degrees -> feet, flat at this scale
ft = lambda g: transform(lambda x, y, z=None: ((x + 118) * KX, (y - LAT0) * KY), g)
groups = {'busy': ('primary', 'secondary', 'trunk'), 'collector': ('tertiary',), 'freeway': ('motorway',)}
idx = {}
for k, cls in groups.items():
    segs = [(ft(wkb.loads(r['geometry'])), (r['names'] or {}).get('primary')) for r in t if r['class'] in cls]
    idx[k] = (segs, STRtree([s[0] for s in segs]))
tags = json.load(open(os.path.join(HERE, 'geo', 'tags.json')))
for f in sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv'))) + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv'))):
    for r in csv.DictReader(open(f)):
        key = r.get(URLCOL) or r['ADDRESS']
        if key not in tags or 'busy_ft' in tags[key]: continue
        p = ft(Point(float(r['LONGITUDE']), float(r['LATITUDE'])))
        for k, (segs, tree) in idx.items():
            i = tree.nearest(p); g, name = segs[i]
            tags[key][k + '_ft'] = round(g.distance(p)); tags[key][k + '_name'] = name
json.dump(tags, open(os.path.join(HERE, 'geo', 'tags.json'), 'w'))
v = list(tags.values())
print('busy<=150', sum(x['busy_ft'] <= 150 for x in v), 'busy<=250', sum(x['busy_ft'] <= 250 for x in v),
      'freeway<=500', sum(x['freeway_ft'] <= 500 for x in v), 'freeway<=1000', sum(x['freeway_ft'] <= 1000 for x in v))
