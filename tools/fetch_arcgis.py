"""Download every feature of an ArcGIS layer inside the area's box, as GeoJSON, paging politely."""
import json, os, sys, time, urllib.request, urllib.parse
url, out = sys.argv[1], sys.argv[2]
where = sys.argv[3] if len(sys.argv) > 3 else '1=1'
BOX = os.environ.get('AREA_BOX', '-118.12,33.38,-117.41,33.95')
label = url.split('/services/')[1] if '/services/' in url else url
feats, off = [], 0
while True:
    q = {'where': where, 'geometry': BOX, 'geometryType': 'esriGeometryEnvelope', 'inSR': 4326,
         'spatialRel': 'esriSpatialRelIntersects', 'outFields': '*', 'outSR': 4326, 'f': 'geojson',
         'resultOffset': off, 'resultRecordCount': 1000}
    req = urllib.request.Request(url + '/query?' + urllib.parse.urlencode(q), headers={'User-Agent': 'house-grader-research'})
    d = json.load(urllib.request.urlopen(req, timeout=120))
    if 'error' in d: sys.exit(json.dumps(d['error']))
    fs = d.get('features', []); feats += fs
    print(label, 'got', len(feats), file=sys.stderr)
    if len(fs) < 1000 and not d.get('exceededTransferLimit') and not d.get('properties', {}).get('exceededTransferLimit'): break
    off += len(fs); time.sleep(1)
    if not fs: break
json.dump({'type': 'FeatureCollection', 'features': feats}, open(out, 'w'))  # out is a path from the repo root
