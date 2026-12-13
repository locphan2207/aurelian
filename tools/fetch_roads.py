"""Major roads in the area's box from Overture Maps (OpenStreetMap data, ODbL), into geo/segments.parquet.
overpass-api.de would not connect through the cloud session's proxy; Overture's copy on S3 did."""
import os, sys, pyarrow.fs as pf, pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.parquet as pq
RELEASE = sys.argv[1] if len(sys.argv) > 1 else '2026-11-18.0'
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
kw = {'proxy_options': os.environ['HTTPS_PROXY']} if os.environ.get('HTTPS_PROXY') else {}
if os.path.exists('/root/.ccr/ca-bundle.crt'): kw['tls_ca_file_path'] = '/root/.ccr/ca-bundle.crt'
fs = pf.S3FileSystem(anonymous=True, region='us-west-2', **kw)
d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=fs, format='parquet')
f = pc.field
flt = (f('bbox', 'xmin') < -117.88) & (f('bbox', 'xmax') > -118.09) & (f('bbox', 'ymin') < 33.82) & (f('bbox', 'ymax') > 33.63) & (f('subtype') == 'road')
t = d.to_table(columns=['id', 'class', 'names', 'geometry', 'bbox'], filter=flt)
pq.write_table(t, os.path.join(HERE, 'geo', 'segments.parquet')); print('road segments', t.num_rows)
