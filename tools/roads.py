"""Add road, rail, power, lot-geometry, and satellite LiDAR building tags to geo/tags.json."""
from collections import Counter
import csv
import gc
import glob
import json
import math
import os
import numpy as np
import pyarrow.parquet as pq
import shapely
from shapely.geometry import Point
from shapely.strtree import STRtree

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URLCOL = 'URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)'
LAT0 = 33.72
KX = math.cos(math.radians(LAT0)) * 364000.0
KY = 364000.0

GROUPS = {
    'busy': ('primary', 'secondary', 'trunk'),
    'collector': ('tertiary',),
    'freeway': ('motorway',),
}
RESIDENTIAL_CLASSES = {'residential', 'living_street'}
LOCAL_STREET_CLASSES = {'residential', 'living_street', 'unclassified', 'tertiary', 'secondary', 'primary'}
DRIVABLE_CLASSES = LOCAL_STREET_CLASSES | {'trunk', 'motorway'}
RAIL_CLASSES = {'standard_gauge', 'unknown'}
HV_POWER_CLASSES = {'power_line', 'power_tower', 'substation', 'plant'}
DIRS = ('N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW')


def to_ft_coords(c):
    out = np.empty_like(c)
    out[:, 0] = (c[:, 0] + 118.0) * KX
    out[:, 1] = (c[:, 1] - LAT0) * KY
    return out


def load_wkb_ft(col):
    geoms = shapely.from_wkb(col.to_numpy(zero_copy_only=False))
    return shapely.transform(geoms, to_ft_coords)


def local_bearing_rad(line, px, py):
    """Angle in [0, pi) of the subsegment of `line` closest to (px, py)."""
    coords = shapely.get_coordinates(line)
    if len(coords) < 2:
        return None
    if len(coords) == 2:
        dx, dy = coords[1, 0] - coords[0, 0], coords[1, 1] - coords[0, 1]
    else:
        a = coords[:-1]
        b = coords[1:]
        ab = b - a
        ab2 = np.sum(ab * ab, axis=1)
        valid = ab2 > 1e-12
        if not np.any(valid):
            return None
        ap_x = px - a[:, 0]
        ap_y = py - a[:, 1]
        t = np.where(valid, (ap_x * ab[:, 0] + ap_y * ab[:, 1]) / np.where(valid, ab2, 1.0), 0.0)
        t = np.clip(t, 0.0, 1.0)
        cx = a[:, 0] + t * ab[:, 0] - px
        cy = a[:, 1] + t * ab[:, 1] - py
        j = int(np.argmin(cx * cx + cy * cy))
        dx, dy = ab[j, 0], ab[j, 1]
    if dx == 0.0 and dy == 0.0:
        return None
    return math.atan2(dy, dx) % math.pi


def load_homes(tags):
    homes = []
    seen = set()
    csv_files = (
        sorted(glob.glob(os.path.join(HERE, 'data', 'redfin', '*.csv')))
        + sorted(glob.glob(os.path.join(HERE, 'data', 'rentcast', '*.csv')))
    )
    for f in csv_files:
        with open(f) as fp:
            for r in csv.DictReader(fp):
                key = r.get(URLCOL) or r['ADDRESS']
                if key not in tags or key in seen:
                    continue
                try:
                    lat, lon = float(r['LATITUDE']), float(r['LONGITUDE'])
                except (ValueError, TypeError):
                    continue
                seen.add(key)
                px = (lon + 118.0) * KX
                py = (lat - LAT0) * KY
                homes.append((key, Point(px, py), px, py))
    return homes


def tag_roads(tags, homes):
    seg_path = os.path.join(HERE, 'geo', 'segments.parquet')
    if not os.path.exists(seg_path):
        return False
    t = pq.read_table(seg_path, columns=['class', 'names', 'geometry'])
    if t.num_rows == 0:
        return False
    cls_list = t['class'].to_pylist()
    names_list = [(n or {}).get('primary') for n in t['names'].to_pylist()]
    geoms = load_wkb_ft(t['geometry'])
    del t

    # Road proximity groups (busy, collector, freeway)
    idx = {}
    for k, cls_set in GROUPS.items():
        mask = [i for i, c in enumerate(cls_list) if c in cls_set]
        g_sub = geoms[mask]
        n_sub = [names_list[i] for i in mask]
        idx[k] = (g_sub, n_sub, STRtree(g_sub) if len(g_sub) else None)

    # Named local streets for corner_lot
    local_mask = [i for i, (c, n) in enumerate(zip(cls_list, names_list)) if c in LOCAL_STREET_CLASSES and n]
    local_geoms = geoms[local_mask]
    local_names = [names_list[i].strip().lower() for i in local_mask]
    local_is_res = [cls_list[i] in RESIDENTIAL_CLASSES for i in local_mask]
    local_tree = STRtree(local_geoms) if len(local_geoms) else None

    # Residential streets for yard_dir
    res_mask = [i for i, c in enumerate(cls_list) if c in RESIDENTIAL_CLASSES]
    res_geoms = geoms[res_mask]
    res_tree = STRtree(res_geoms) if len(res_geoms) else None

    # Degree-1 residential dead-end vertices for cul_de_sac
    deg = Counter()
    res_ends = []
    for g, c in zip(geoms, cls_list):
        if c not in DRIVABLE_CLASSES or g.geom_type != 'LineString':
            continue
        coords = shapely.get_coordinates(g)
        if len(coords) < 2:
            continue
        p0 = (round(float(coords[0, 0])), round(float(coords[0, 1])))
        p1 = (round(float(coords[-1, 0])), round(float(coords[-1, 1])))
        deg[p0] += 1
        deg[p1] += 1
        if c in RESIDENTIAL_CLASSES:
            res_ends.append((p0, float(coords[0, 0]), float(coords[0, 1])))
            res_ends.append((p1, float(coords[-1, 0]), float(coords[-1, 1])))
    dead_pts = np.array([Point(x, y) for key, x, y in res_ends if deg[key] == 1], dtype=object)
    dead_tree = STRtree(dead_pts) if len(dead_pts) else None

    for key, p, px, py in homes:
        rec = tags[key]
        for k, (g_sub, n_sub, tree) in idx.items():
            if tree is None:
                rec[k + '_ft'] = None
                rec[k + '_name'] = None
                continue
            i = int(tree.nearest(p))
            rec[k + '_ft'] = round(float(g_sub[i].distance(p)))
            rec[k + '_name'] = n_sub[i]

        # corner_lot: 2+ named local streets within 95 ft intersecting at 45-135 deg, >=1 residential
        is_corner = False
        if local_tree is not None:
            cand = local_tree.query(p, predicate='dwithin', distance=95.0)
            by_name = {}
            for ci in cand:
                ci = int(ci)
                d = float(local_geoms[ci].distance(p))
                nm = local_names[ci]
                prev = by_name.get(nm)
                if prev is None or d < prev[0]:
                    by_name[nm] = (d, local_is_res[ci], local_geoms[ci])
                elif local_is_res[ci] and not prev[1]:
                    by_name[nm] = (prev[0], True, prev[2])
            if len(by_name) >= 2 and any(v[1] for v in by_name.values()):
                streets = []
                for _, is_r, g in by_name.values():
                    ang = local_bearing_rad(g, px, py)
                    if ang is not None:
                        streets.append((is_r, ang))
                for i in range(len(streets)):
                    for j in range(i + 1, len(streets)):
                        if not (streets[i][0] or streets[j][0]):
                            continue
                        diff = abs(streets[i][1] - streets[j][1])
                        deg_ang = math.degrees(min(diff, math.pi - diff))
                        if 45.0 <= deg_ang <= 135.0:
                            is_corner = True
                            break
                    if is_corner:
                        break
        rec['corner_lot'] = is_corner

        # cul_de_sac: within 135 ft of a degree-1 residential dead-end vertex and >250 ft from busy roads
        busy_ft = rec.get('busy_ft')
        rec['cul_de_sac'] = bool(
            dead_tree is not None
            and (busy_ft is None or busy_ft > 250)
            and len(dead_tree.query(p, predicate='dwithin', distance=135.0)) > 0
        )

        # yard_dir: 8-point compass bearing from nearest residential street through parcel centroid
        yard_dir = None
        ref_geom = None
        if res_tree is not None:
            ri = int(res_tree.nearest(p))
            rg = res_geoms[ri]
            if float(rg.distance(p)) <= 250.0 or local_tree is None:
                ref_geom = rg
        if ref_geom is None and local_tree is not None:
            ref_geom = local_geoms[int(local_tree.nearest(p))]
        if ref_geom is not None:
            sline = shapely.shortest_line(ref_geom, p)
            sc = shapely.get_coordinates(sline)
            if len(sc) >= 2:
                dx = float(sc[-1, 0] - sc[0, 0])
                dy = float(sc[-1, 1] - sc[0, 1])
                if math.hypot(dx, dy) > 1e-3:
                    bearing = (math.degrees(math.atan2(dx, dy)) + 360.0) % 360.0
                    yard_dir = DIRS[int(((bearing + 22.5) % 360.0) // 45.0)]
        rec['yard_dir'] = yard_dir
    return True


def tag_nearest_layer(tags, homes, filename, keep_classes, field_name):
    path = os.path.join(HERE, 'geo', filename)
    if not os.path.exists(path):
        return False
    t = pq.read_table(path, columns=['class', 'geometry'])
    if t.num_rows == 0:
        return False
    cls_list = t['class'].to_pylist()
    mask = [i for i, c in enumerate(cls_list) if c in keep_classes]
    if not mask:
        return False
    geoms = load_wkb_ft(t['geometry'])[mask]
    del t
    tree = STRtree(geoms)
    for key, p, _, _ in homes:
        i = int(tree.nearest(p))
        tags[key][field_name] = round(float(geoms[i].distance(p)))
    return True


def estimate_stories(height_m, num_floors):
    if num_floors is not None and num_floors >= 1:
        return int(num_floors)
    if height_m is None or height_m <= 0:
        return None
    if height_m < 5.8:
        return 1
    if height_m < 9.5:
        return 2
    return 3


def tag_buildings(tags, homes):
    path = os.path.join(HERE, 'geo', 'buildings.parquet')
    if not os.path.exists(path):
        return False
    t = pq.read_table(path, columns=['height', 'num_floors', 'geometry'])
    if t.num_rows == 0:
        return False
    heights = t['height'].to_pylist()
    floors = t['num_floors'].to_pylist()
    geoms = load_wkb_ft(t['geometry'])
    del t
    areas = shapely.area(geoms)
    tree = STRtree(geoms)

    for key, p, _, _ in homes:
        rec = tags[key]
        # 1. Primary building: containing parcel point, else nearest within 65 ft
        primary_idx = None
        containing = [int(i) for i in tree.query(p, predicate='contains')]
        if containing:
            primary_idx = max(containing, key=lambda i: float(areas[i]))
        else:
            near_ids = [int(i) for i in tree.query(p, predicate='dwithin', distance=65.0)]
            if near_ids:
                main_ids = [i for i in near_ids if float(areas[i]) >= 400.0]
                pool = main_ids if main_ids else near_ids
                primary_idx = min(pool, key=lambda i: float(geoms[i].distance(p)))

        if primary_idx is None:
            rec['footprint_sqft'] = None
            rec['lidar_height_m'] = None
            rec['est_stories'] = None
            rec['detached_struct_sqft'] = None
            continue

        h = heights[primary_idx]
        nf = floors[primary_idx]
        rec['footprint_sqft'] = round(float(areas[primary_idx]))
        rec['lidar_height_m'] = round(float(h), 1) if h is not None else None
        rec['est_stories'] = estimate_stories(h, nf)

        # 2. Detached backyard structure (220-950 sq ft) within parcel range (<= 55 ft of point)
        prim_g = geoms[primary_idx]
        cand_ids = [int(i) for i in tree.query(p, predicate='dwithin', distance=55.0)]
        detached = []
        for j in cand_ids:
            if j == primary_idx:
                continue
            a = float(areas[j])
            if 220.0 <= a <= 950.0 and float(geoms[j].distance(prim_g)) >= 1.0:
                detached.append((float(geoms[j].distance(p)), round(a)))
        rec['detached_struct_sqft'] = min(detached, key=lambda x: x[0])[1] if detached else None
    return True


GROCERY_BRANDS = (
    "trader joe's", 'trader joes', 'whole foods', 'sprouts', 'ralphs', 'albertsons', 'vons',
    'stater bros', 'costco', 'aldi', 'target', '99 ranch', 'h mart', 'hmart', 'shun fat',
    'seiwa', 'northgate', "mother's market", 'mothers market', 'smart & final',
    'amazon fresh', 'grocery outlet', 'mitsuwa', 'tokyo central', 'tokyo mart',
    'walmart supercenter', 'walmart neighborhood', 'pavilions', "gelson's", 'gelsons',
    'bristol farms', 'food 4 less', 'el super', 'superior grocers', 'dalat supermarket',
    'abc supermarket', 'saigon city marketplace', 'marukai', 'zion market', 'super king',
    'vallarta', 'cardenas', 'winco', "sam's club", 'sams club',
)
GROCERY_EXCL_WORDS = (
    'liquor', 'mini mart', 'minimart', 'food court', 'gas', 'fuel', 'optical', 'pharmacy',
    'tire', 'hearing', 'photo', 'cafe', 'bistro', 'starbucks', 'coffee', 'bakery', 'deli',
    'floral', 'flower', 'bank', 'atm', 'wireless', 'mobile', 't-mobile', 'verizon',
    'convenience', 'smoke', 'vape', 'tobacco', 'car wash', 'auto', 'clinic', 'dental',
    'travel', 'business center', 'corporate', 'office', 'distribution', 'distributor',
    'supply', 'supplies', 'wholesale', ' at ', ' in ', 'restaurant', 'sushi', 'chocolate',
    'chocolatier', 'daiso', 'pavilions place', 'wellness', 'nutrition',
)
GROCERY_VALID_BC = {
    'food_and_beverage_store', 'supermarket', 'grocery_store',
    'department_store', 'discount_store', 'wholesaler', 'shopping',
}
GROCERY_VALID_TAX = {
    'grocery_store', 'specialty_foods_store', 'health_food_store',
    'wholesale_grocer', 'warehouse_club_store', 'department_store',
    'discount_store', 'shopping',
}
GROCERY_EXCL_TAX = {'beer_wine_spirits_store', 'liquor_store', 'convenience_store', 'gas_station', 'pharmacy'}
GROCERY_HIGH_TAX = {'supermarket', 'asian_grocery_store', 'korean_grocery_store', 'mexican_grocery_store'}
MALL_TAX = {'shopping_mall', 'shopping_center', 'outlet_mall'}
MALL_EXCL_WORDS = (' in ', 'repair', 'studio', 'salon', 'clinic', 'dental')
DINING_BC = {
    'restaurant', 'cafe', 'coffee_shop', 'fast_food_restaurant', 'casual_eatery',
    'bakery', 'bar', 'smoothie_juice_bar', 'dessert_shop', 'ice_cream_shop',
}
PARK_MIN_DEG2 = 1.8e-7  # ~0.5 acre at OC latitude


def tag_places(tags, homes):
    path = os.path.join(HERE, 'geo', 'places.parquet')
    if not os.path.exists(path):
        return False
    t = pq.read_table(
        path,
        columns=['names', 'brand', 'basic_category', 'taxonomy', 'confidence', 'operating_status', 'geometry'],
    )
    if t.num_rows == 0:
        return False

    names = [(n or {}).get('primary') or '' for n in t['names'].to_pylist()]
    brands = [((b or {}).get('names') or {}).get('primary') or '' for b in t['brand'].to_pylist()]
    bcs = t['basic_category'].to_pylist()
    tax_p = [(tx or {}).get('primary') or '' for tx in t['taxonomy'].to_pylist()]
    confs = [float(c) if c is not None else 0.0 for c in t['confidence'].to_pylist()]
    stats = t['operating_status'].to_pylist()
    geoms = load_wkb_ft(t['geometry'])
    del t

    super_cand = []
    mall_idx = []
    dining_idx = []
    for i, (n, b, bc, tp, c, st) in enumerate(zip(names, brands, bcs, tax_p, confs, stats)):
        if st != 'open':
            continue
        nl = n.lower()
        bl = b.lower()

        # 1. Verified supermarkets
        if c >= 0.78 and n and tp not in GROCERY_EXCL_TAX:
            comb = f'{nl} {bl}'
            if not any(w in comb for w in GROCERY_EXCL_WORDS):
                brand_hit = any(br in bl for br in GROCERY_BRANDS) if bl else False
                name_hit = any(br in nl for br in GROCERY_BRANDS)
                is_known = brand_hit or (name_hit and not bl)
                if is_known and (bc in GROCERY_VALID_BC or tp in GROCERY_VALID_TAX):
                    if 'costco' in comb and tp not in ('wholesale_grocer', 'warehouse_club_store', 'grocery_store'):
                        pass
                    elif 'target' in comb and tp not in ('department_store', 'discount_store', 'grocery_store'):
                        pass
                    else:
                        super_cand.append(i)
                elif tp in GROCERY_HIGH_TAX and c >= 0.90:
                    super_cand.append(i)

        # 2. Verified shopping malls / centers
        if c >= 0.75 and n and tp in MALL_TAX and not any(w in nl for w in MALL_EXCL_WORDS):
            mall_idx.append(i)

        # 3. Walkable open dining (restaurants, cafes, bakeries)
        if c >= 0.70 and (bc in DINING_BC or 'bakery' in tp or 'restaurant' in tp or 'cafe' in tp):
            dining_idx.append(i)

    # Spatial dedup for duplicate supermarket POIs within ~450 ft with matching name prefix
    super_idx = []
    for i in sorted(super_cand, key=lambda j: -confs[j]):
        g = geoms[i]
        nm = (brands[i] or names[i]).lower()[:10]
        if any(
            abs(g.x - geoms[k].x) < 450.0
            and abs(g.y - geoms[k].y) < 450.0
            and (brands[k] or names[k]).lower()[:10] == nm
            for k in super_idx
        ):
            continue
        super_idx.append(i)

    super_geoms = geoms[super_idx] if super_idx else None
    super_names = [names[i] for i in super_idx]
    super_tree = STRtree(super_geoms) if super_idx else None

    mall_geoms = geoms[mall_idx] if mall_idx else None
    mall_names = [names[i] for i in mall_idx]
    mall_tree = STRtree(mall_geoms) if mall_idx else None

    dining_geoms = geoms[dining_idx] if dining_idx else None
    dining_tree = STRtree(dining_geoms) if dining_idx else None

    for key, p, _, _ in homes:
        rec = tags[key]
        if super_tree is not None:
            si = int(super_tree.nearest(p))
            rec['grocery_mi'] = round(float(super_geoms[si].distance(p)) / 5280.0, 2)
            rec['grocery_name'] = super_names[si]
            rec['groceries_1mi'] = int(len(super_tree.query(p, predicate='dwithin', distance=5280.0)))
        else:
            rec['grocery_mi'] = None
            rec['grocery_name'] = None
            rec['groceries_1mi'] = 0

        if mall_tree is not None:
            mi = int(mall_tree.nearest(p))
            rec['mall_mi'] = round(float(mall_geoms[mi].distance(p)) / 5280.0, 2)
            rec['mall_name'] = mall_names[mi]
        else:
            rec['mall_mi'] = None
            rec['mall_name'] = None

        rec['dining_half_mi'] = (
            int(len(dining_tree.query(p, predicate='dwithin', distance=2640.0)))
            if dining_tree is not None
            else 0
        )

    return True


def tag_land_use(tags, homes):
    path = os.path.join(HERE, 'geo', 'land_use.parquet')
    if not os.path.exists(path):
        return False
    t = pq.read_table(path, columns=['subtype', 'class', 'names', 'geometry'])
    if t.num_rows == 0:
        return False

    subs = t['subtype'].to_pylist()
    clss = t['class'].to_pylist()
    names = [(n or {}).get('primary') for n in t['names'].to_pylist()]
    raw_geoms = shapely.from_wkb(t['geometry'].to_numpy(zero_copy_only=False))
    del t
    raw_areas = shapely.area(raw_geoms)
    geoms = shapely.transform(raw_geoms, to_ft_coords)
    del raw_geoms

    park_idx = [
        i for i, (s, c, a) in enumerate(zip(subs, clss, raw_areas))
        if (c in ('park', 'recreation_ground') or s == 'park') and float(a) >= PARK_MIN_DEG2
    ]
    retail_idx = [
        i for i, (s, c) in enumerate(zip(subs, clss))
        if (s, c) in (('developed', 'retail'), ('developed', 'commercial'))
    ]
    ind_idx = [
        i for i, (s, c) in enumerate(zip(subs, clss))
        if (s, c) == ('developed', 'industrial')
    ]

    park_geoms = geoms[park_idx] if park_idx else None
    park_names = [names[i] for i in park_idx]
    park_tree = STRtree(park_geoms) if park_idx else None

    retail_geoms = geoms[retail_idx] if retail_idx else None
    retail_tree = STRtree(retail_geoms) if retail_idx else None

    ind_geoms = geoms[ind_idx] if ind_idx else None
    ind_tree = STRtree(ind_geoms) if ind_idx else None

    for key, p, _, _ in homes:
        rec = tags[key]
        if park_tree is not None:
            pi = int(park_tree.nearest(p))
            rec['park_ft'] = round(float(park_geoms[pi].distance(p)))
            rec['park_name'] = park_names[pi]
        else:
            rec['park_ft'] = None
            rec['park_name'] = None

        rec['retail_adj_ft'] = (
            round(float(retail_geoms[int(retail_tree.nearest(p))].distance(p)))
            if retail_tree is not None
            else None
        )
        rec['industrial_ft'] = (
            round(float(ind_geoms[int(ind_tree.nearest(p))].distance(p)))
            if ind_tree is not None
            else None
        )

    return True


def main():
    tags_path = os.path.join(HERE, 'geo', 'tags.json')
    with open(tags_path) as fp:
        tags = json.load(fp)
    homes = load_homes(tags)

    has_roads = tag_roads(tags, homes)
    gc.collect()
    has_rail = tag_nearest_layer(tags, homes, 'rail.parquet', RAIL_CLASSES, 'rail_ft')
    has_power = tag_nearest_layer(tags, homes, 'power.parquet', HV_POWER_CLASSES, 'hv_power_ft')
    gc.collect()
    has_bldgs = tag_buildings(tags, homes)
    gc.collect()
    has_places = tag_places(tags, homes)
    gc.collect()
    has_lu = tag_land_use(tags, homes)

    with open(tags_path, 'w') as fp:
        json.dump(tags, fp)

    v = list(tags.values())
    parts = []
    if has_roads:
        parts.extend([
            f"busy<=150 {sum(1 for x in v if x.get('busy_ft') is not None and x['busy_ft'] <= 150)}",
            f"busy<=250 {sum(1 for x in v if x.get('busy_ft') is not None and x['busy_ft'] <= 250)}",
            f"freeway<=500 {sum(1 for x in v if x.get('freeway_ft') is not None and x['freeway_ft'] <= 500)}",
            f"freeway<=1000 {sum(1 for x in v if x.get('freeway_ft') is not None and x['freeway_ft'] <= 1000)}",
            f"corner {sum(1 for x in v if x.get('corner_lot'))}",
            f"cul_de_sac {sum(1 for x in v if x.get('cul_de_sac'))}",
            f"yard_dir {sum(1 for x in v if x.get('yard_dir'))}",
        ])
    if has_rail:
        parts.append(f"rail<=300 {sum(1 for x in v if x.get('rail_ft') is not None and x['rail_ft'] <= 300)}")
    if has_power:
        parts.append(f"hv_power<=200 {sum(1 for x in v if x.get('hv_power_ft') is not None and x['hv_power_ft'] <= 200)}")
    if has_bldgs:
        parts.append(f"footprint {sum(1 for x in v if x.get('footprint_sqft') is not None)}")
        parts.append(f"lidar_h {sum(1 for x in v if x.get('lidar_height_m') is not None)}")
        parts.append(f"2+story {sum(1 for x in v if (x.get('est_stories') or 0) >= 2)}")
        parts.append(f"detached {sum(1 for x in v if x.get('detached_struct_sqft') is not None)}")
    if has_places:
        parts.append(f"grocery<=1mi {sum(1 for x in v if x.get('grocery_mi') is not None and x['grocery_mi'] <= 1.0)}")
        parts.append(f"mall<=1.5mi {sum(1 for x in v if x.get('mall_mi') is not None and x['mall_mi'] <= 1.5)}")
    if has_lu:
        parts.append(f"park<=1320ft {sum(1 for x in v if x.get('park_ft') is not None and x['park_ft'] <= 1320)}")
        parts.append(f"retail<=150ft {sum(1 for x in v if x.get('retail_adj_ft') is not None and x['retail_adj_ft'] <= 150)}")
        parts.append(f"ind<=250ft {sum(1 for x in v if x.get('industrial_ft') is not None and x['industrial_ft'] <= 250)}")
    print(' '.join(parts))


if __name__ == '__main__':
    main()
