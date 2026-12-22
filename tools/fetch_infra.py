"""Fetch Overture Maps rail, power infrastructure, and satellite LiDAR building footprints into geo/.
Streams filtered batches file-by-file with low memory so it runs cleanly inside a 1-2 GiB Cloud Run container."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import os
import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pf
import pyarrow.parquet as pq

DEFAULT_RELEASE = '2026-11-18.0'
DEFAULT_BOX = '-118.12,33.38,-117.41,33.95'
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def make_s3():
    kw = {'proxy_options': os.environ['HTTPS_PROXY']} if os.environ.get('HTTPS_PROXY') else {}
    if os.path.exists('/root/.ccr/ca-bundle.crt'):
        kw['tls_ca_file_path'] = '/root/.ccr/ca-bundle.crt'
    return pf.S3FileSystem(anonymous=True, region='us-west-2', **kw)


def file_has_match(fs, path, flt):
    """Check if any row group in a single Parquet file matches `flt`, then drop its footer metadata."""
    d = ds.dataset(path, filesystem=fs, format='parquet')
    frags = list(d.get_fragments(flt))
    matched = any(len(fr.split_by_row_group(flt)) > 0 for fr in frags)
    del frags, d
    return path if matched else None


def stream_layer(fs, release, sub_path, columns, out_name, bbox, extra_filter=None, compression='zstd'):
    xmin, ymin, xmax, ymax = bbox
    f = pc.field
    flt = (
        (f('bbox', 'xmin') < xmax)
        & (f('bbox', 'xmax') > xmin)
        & (f('bbox', 'ymin') < ymax)
        & (f('bbox', 'ymax') > ymin)
    )
    if extra_filter is not None:
        flt = flt & extra_filter

    prefix = f'overturemaps-us-west-2/release/{release}/{sub_path}/'
    paths = sorted(
        info.path
        for info in fs.get_file_info(pf.FileSelector(prefix, recursive=False))
        if info.path.endswith('.parquet')
    )
    if not paths:
        raise RuntimeError(f'No parquet files found at s3://{prefix}')

    # Probe file footers with bounded concurrency so PyArrow never pins hundreds of footers in RAM.
    matched_paths = []
    with ThreadPoolExecutor(max_workers=6) as pool:
        for hit in pool.map(lambda p: file_has_match(fs, p, flt), paths):
            if hit is not None:
                matched_paths.append(hit)
    pa.default_memory_pool().release_unused()

    # Derive projected schema from the first file.
    first_ds = ds.dataset(paths[0], filesystem=fs, format='parquet')
    schema = pa.schema([first_ds.schema.field(c) for c in columns])
    del first_ds

    out_path = os.path.join(HERE, 'geo', out_name)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    tmp_path = out_path + '.tmp'
    total = 0
    writer = pq.ParquetWriter(tmp_path, schema, compression=compression)
    try:
        for path in matched_paths:
            d = ds.dataset(path, filesystem=fs, format='parquet')
            scanner = d.scanner(
                columns=columns,
                filter=flt,
                use_threads=False,
                batch_readahead=0,
                fragment_readahead=0,
            )
            for batch in scanner.to_batches():
                if batch.num_rows == 0:
                    continue
                writer.write_batch(batch)
                total += batch.num_rows
            del scanner, d
            pa.default_memory_pool().release_unused()
    finally:
        writer.close()
    os.replace(tmp_path, out_path)
    mb = os.path.getsize(out_path) / (1024 * 1024)
    print(f'{out_name}: {total} rows ({mb:.2f} MB) from {len(matched_paths)}/{len(paths)} files', flush=True)
    return total


def main():
    p = argparse.ArgumentParser(description='Stream Overture rail, power, building, places, and land_use parquets into geo/.')
    p.add_argument('release', nargs='?', default=DEFAULT_RELEASE, help=f'Overture release (default: {DEFAULT_RELEASE})')
    p.add_argument('--bbox', default=os.environ.get('AREA_BOX', DEFAULT_BOX), help='xmin,ymin,xmax,ymax')
    args = p.parse_args()

    bbox = [float(x) for x in args.bbox.split(',')]
    fs = make_s3()
    f = pc.field

    stream_layer(
        fs,
        args.release,
        'theme=transportation/type=segment',
        columns=['id', 'class', 'names', 'geometry', 'bbox'],
        out_name='rail.parquet',
        bbox=bbox,
        extra_filter=(f('subtype') == 'rail'),
    )
    stream_layer(
        fs,
        args.release,
        'theme=base/type=infrastructure',
        columns=['id', 'class', 'names', 'height', 'geometry', 'bbox'],
        out_name='power.parquet',
        bbox=bbox,
        extra_filter=(f('subtype') == 'power'),
    )
    stream_layer(
        fs,
        args.release,
        'theme=buildings/type=building',
        columns=['id', 'subtype', 'class', 'height', 'num_floors', 'geometry'],
        out_name='buildings.parquet',
        bbox=bbox,
    )
    stream_layer(
        fs,
        args.release,
        'theme=places/type=place',
        columns=['id', 'names', 'brand', 'basic_category', 'taxonomy', 'confidence', 'operating_status', 'geometry'],
        out_name='places.parquet',
        bbox=bbox,
    )
    stream_layer(
        fs,
        args.release,
        'theme=base/type=land_use',
        columns=['id', 'subtype', 'class', 'names', 'geometry'],
        out_name='land_use.parquet',
        bbox=bbox,
    )


if __name__ == '__main__':
    main()
