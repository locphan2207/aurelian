"""Major roads in the area's box from Overture Maps (OpenStreetMap data, ODbL), into geo/segments.parquet.
Streams filtered batches with low memory so it runs cleanly inside a 1-2 GiB Cloud Run container."""
import os, sys, pyarrow.fs as pf, pyarrow.dataset as ds, pyarrow.compute as pc, pyarrow.parquet as pq

RELEASE = sys.argv[1] if len(sys.argv) > 1 else '2026-11-18.0'
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
xmin, ymin, xmax, ymax = [float(x) for x in os.environ.get('AREA_BOX', '-118.12,33.38,-117.41,33.95').split(',')]

kw = {'proxy_options': os.environ['HTTPS_PROXY']} if os.environ.get('HTTPS_PROXY') else {}
if os.path.exists('/root/.ccr/ca-bundle.crt'):
    kw['tls_ca_file_path'] = '/root/.ccr/ca-bundle.crt'
fs = pf.S3FileSystem(anonymous=True, region='us-west-2', **kw)
d = ds.dataset(f'overturemaps-us-west-2/release/{RELEASE}/theme=transportation/type=segment/', filesystem=fs, format='parquet')
f = pc.field
flt = (f('bbox', 'xmin') < xmax) & (f('bbox', 'xmax') > xmin) & (f('bbox', 'ymin') < ymax) & (f('bbox', 'ymax') > ymin) & (f('subtype') == 'road')

scanner = d.scanner(
    columns=['id', 'class', 'names', 'geometry', 'bbox'],
    filter=flt,
    use_threads=False,
    batch_readahead=0,
    fragment_readahead=0,
)
out_path = os.path.join(HERE, 'geo', 'segments.parquet')
os.makedirs(os.path.dirname(out_path), exist_ok=True)
writer, total = None, 0
try:
    for batch in scanner.to_batches():
        if batch.num_rows == 0:
            continue
        if writer is None:
            writer = pq.ParquetWriter(out_path, batch.schema)
        writer.write_batch(batch)
        total += batch.num_rows
finally:
    if writer is not None:
        writer.close()
print('road segments', total)
