"""Build the data files for page/v2/index.html from out/*.json, the Redfin CSVs and geo/segments.parquet.
Writes page/v2/homes.json (listings with map positions, sold-home test, methods) and page/v2/roads.json
(major roads and freeways as SVG paths in the page's map frame). Both hold data, so both are git-ignored."""
import csv, glob, json, math, os
import pyarrow.parquet as pq
from shapely import wkb
from shapely.geometry import box

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE))
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
load = lambda f: json.load(open(os.path.join(ROOT, 'out', f)))

pos = {}
for f in sorted(glob.glob(os.path.join(ROOT, 'data', 'redfin', '*.csv'))) + sorted(glob.glob(os.path.join(ROOT, 'data', 'rentcast', '*.csv'))):
    for r in csv.DictReader(open(f)):
        try: pos[r.get(URLCOL) or r['ADDRESS']] = (float(r['LONGITUDE']), float(r['LATITUDE']))
        except (ValueError, KeyError, TypeError): pass

rows = load('listings.json')['rows']
for r in rows:
    p = pos.get(r['url'])
    r['lon'], r['lat'] = (round(p[0], 5), round(p[1], 5)) if p else (None, None)

# Map frame: the listings' extent, padded, as a flat projection (fine at this scale).
pts = [(r['lon'], r['lat']) for r in rows if r['lon'] is not None]
x0, x1 = min(p[0] for p in pts) - .006, max(p[0] for p in pts) + .006
y0, y1 = min(p[1] for p in pts) - .006, max(p[1] for p in pts) + .006
K = math.cos(math.radians((y0 + y1) / 2)); W = 1000; S = W / ((x1 - x0) * K); H = round((y1 - y0) * S)
px = lambda lon, lat: (round((lon - x0) * K * S, 1), round((y1 - lat) * S, 1))
for r in rows:
    if r['lon'] is not None: r['x'], r['y'] = px(r['lon'], r['lat'])

frame = box(x0, y0, x1, y1)
groups = {'freeway': ('motorway',), 'major': ('primary', 'trunk', 'secondary'), 'minor': ('tertiary',)}
tol = {'freeway': .0002, 'major': .00025, 'minor': .00045}
roads = {k: [] for k in groups}; names = {}
for r in pq.read_table(os.path.join(ROOT, 'geo', 'segments.parquet')).to_pylist():
    k = next((g for g, c in groups.items() if r['class'] in c), None)
    if not k: continue
    g = wkb.loads(r['geometry']).intersection(frame)
    if g.is_empty: continue
    for line in getattr(g, 'geoms', [g]):
        c = list(line.simplify(tol[k]).coords)
        if len(c) < 2: continue
        roads[k].append('M' + 'L'.join('%g %g' % px(*xy[:2]) for xy in c))
        nm = (r['names'] or {}).get('primary')
        if k == 'freeway' and nm: names.setdefault(nm, []).append(px(*c[len(c) // 2][:2]))
paths = {k: ''.join(v) for k, v in roads.items()}

json.dump({'w': W, 'h': H, 'roads': paths}, open(os.path.join(HERE, 'roads.json'), 'w'), separators=(',', ':'))
test = [{k: t[k] for k in ('address', 'city', 'type', 'sold_price', 'sale_date', 'estimate', 'error_pct')} for t in load('test.json')['rows']]
meth = load('methods.json'); meth = meth['rows'] if isinstance(meth, dict) else meth
json.dump({'listings': rows, 'test': test, 'methods': meth, 'w': W, 'h': H}, open(os.path.join(HERE, 'homes.json'), 'w'), separators=(',', ':'))
print('homes', len(rows), 'placed', len(pts), 'map', W, 'x', H, {k: len(v) for k, v in paths.items()},
      'bytes', os.path.getsize(os.path.join(HERE, 'homes.json')), os.path.getsize(os.path.join(HERE, 'roads.json')))
