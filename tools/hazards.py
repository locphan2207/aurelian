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


SCHOOL_WEIGHTS = (('Elementary', 0.30), ('Middle', 0.25), ('High', 0.45))
SCHOOL_FALLBACK_FT = 2.5 * 5280.0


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


def feet(lat1, lon1, lat2, lon2):
    x = (lon2 - lon1) * math.cos(math.radians((lat1 + lat2) / 2)) * 364000
    y = (lat2 - lat1) * 364000
    return math.hypot(x, y)


def hit(tree, gs, p):
    return tree is not None and any(gs[i].contains(p) for i in tree.query(p))


def norm_school_level(val):
    if not val:
        return None
    s = str(val).strip().lower()
    if s in ('elementary', 'elementary school', 'elem'):
        return 'Elementary'
    if s in ('middle', 'middle school', 'mid', 'intermediate', 'junior high'):
        return 'Middle'
    if s in ('high', 'high school'):
        return 'High'
    if 'combination' in s:
        return None
    if 'high' in s and 'junior' not in s:
        return 'High'
    if 'mid' in s or 'intermed' in s or 'junior' in s:
        return 'Middle'
    if 'elem' in s or 'primary' in s or 'k-8' in s or 'k-6' in s:
        return 'Elementary'
    return None


def _is_truthy_flag(val):
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return val != 0
    if isinstance(val, str):
        return val.strip().lower() in ('y', 'yes', 'true', '1', 't')
    return False


def _normalize_cds_map(obj):
    out = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            if not isinstance(v, dict):
                continue
            cds = str(v.get('CDSCode') or v.get('cds') or k).strip()
            if cds:
                out[cds] = v
    elif isinstance(obj, list):
        for v in obj:
            if not isinstance(v, dict):
                continue
            cds = str(v.get('CDSCode') or v.get('cds') or '').strip()
            if cds:
                out[cds] = v
    return out


def load_school_index(att_path=None, ratings_path=None):
    att_path = att_path or os.path.join(HERE, 'geo', 'school_attendance.json')
    ratings_path = ratings_path or os.path.join(HERE, 'data', 'school_ratings.json')
    if not (os.path.exists(att_path) and os.path.exists(ratings_path)):
        return None

    with open(ratings_path) as fp:
        rdata = json.load(fp)
    schools_by_cds = _normalize_cds_map(rdata.get('schools'))
    districts_raw = _normalize_cds_map(rdata.get('districts'))
    districts_by_key = {}
    for cds, rec in districts_raw.items():
        districts_by_key[cds] = rec
        if len(cds) >= 7:
            districts_by_key.setdefault(cds[:7], rec)
        dname = (rec.get('DistrictName') or rec.get('district_name') or '').strip().lower()
        if dname:
            districts_by_key.setdefault(dname, rec)

    fallback_pts = {'Elementary': [], 'Middle': [], 'High': []}
    for cds, rec in schools_by_cds.items():
        status = rec.get('Status')
        if status is not None and str(status).strip().lower() != 'active':
            continue
        if _is_truthy_flag(rec.get('Charter')) or _is_truthy_flag(rec.get('DASS')):
            continue
        lvl = norm_school_level(rec.get('SchoolLevel') or rec.get('level'))
        if lvl not in fallback_pts:
            continue
        try:
            slat = float(rec['Latitude'])
            slon = float(rec['Longitude'])
        except (KeyError, ValueError, TypeError):
            continue
        if not (math.isfinite(slat) and math.isfinite(slon)):
            continue
        sname = (rec.get('SchoolName') or rec.get('school_name') or '').strip() or None
        dname = (rec.get('DistrictName') or rec.get('district_name') or '').strip() or None
        fallback_pts[lvl].append((slat, slon, cds, sname, dname))

    with open(att_path) as fp:
        att_feats = json.load(fp).get('features', [])
    att_geoms = {'Elementary': [], 'Middle': [], 'High': []}
    att_meta = {'Elementary': [], 'Middle': [], 'High': []}
    for feat in att_feats:
        geom = feat.get('geometry')
        if not geom:
            continue
        pr = feat.get('properties') or {}
        lvl = norm_school_level(pr.get('SchoolLevel') or pr.get('level'))
        if lvl not in att_geoms:
            continue
        g = shape(geom)
        if g.is_empty:
            continue
        cds = str(pr.get('CDSCode') or pr.get('cds') or '').strip()
        sname = (pr.get('SchoolName') or pr.get('school_name') or '').strip() or None
        dname = (pr.get('DistrictName') or pr.get('district_name') or '').strip() or None
        att_geoms[lvl].append(g)
        att_meta[lvl].append((cds, sname, dname, g.area))

    att_trees = {lvl: STRtree(gs) if gs else None for lvl, gs in att_geoms.items()}
    return {
        'schools_by_cds': schools_by_cds,
        'districts_by_key': districts_by_key,
        'fallback_pts': fallback_pts,
        'att_geoms': att_geoms,
        'att_meta': att_meta,
        'att_trees': att_trees,
    }


def _lookup_school_score(cds, sname, dname, schools_by_cds, districts_by_key):
    srec = schools_by_cds.get(cds) if cds else None
    score = None
    if srec is not None:
        if not sname:
            sname = (srec.get('SchoolName') or srec.get('school_name') or '').strip() or None
        if not dname:
            dname = (srec.get('DistrictName') or srec.get('district_name') or '').strip() or None
        if srec.get('acad_score') is not None:
            score = float(srec['acad_score'])
    if score is None:
        drec = None
        if cds and len(cds) >= 7:
            drec = districts_by_key.get(cds[:7]) or districts_by_key.get(cds[:7] + '0000000')
        if drec is None and dname:
            drec = districts_by_key.get(dname.strip().lower())
        if drec is not None:
            if not dname:
                dname = (drec.get('DistrictName') or drec.get('district_name') or '').strip() or None
            if drec.get('acad_score') is not None:
                score = float(drec['acad_score'])
    return sname, score, dname


def assign_schools(lat, lon, p, school_index):
    schools_by_cds = school_index['schools_by_cds']
    districts_by_key = school_index['districts_by_key']
    res = {}
    for lvl, _ in SCHOOL_WEIGHTS:
        tree = school_index['att_trees'][lvl]
        gs = school_index['att_geoms'][lvl]
        meta = school_index['att_meta'][lvl]
        chosen = None
        if tree is not None:
            hits = []
            for idx in tree.query(p):
                idx = int(idx)
                if gs[idx].covers(p):
                    cds, sname, dname, area = meta[idx]
                    sname, score, dname = _lookup_school_score(cds, sname, dname, schools_by_cds, districts_by_key)
                    hits.append((score is None, area, sname, score, dname))
            if hits:
                hits.sort(key=lambda t: (t[0], t[1]))
                chosen = (hits[0][2], hits[0][3], hits[0][4])

        if chosen is None:
            best_d = SCHOOL_FALLBACK_FT + 1.0
            best_item = None
            for slat, slon, cds, sname, dname in school_index['fallback_pts'][lvl]:
                if abs(slat - lat) > 0.045 or abs(slon - lon) > 0.055:
                    continue
                d = feet(lat, lon, slat, slon)
                if d <= SCHOOL_FALLBACK_FT and d < best_d:
                    best_d = d
                    best_item = (cds, sname, dname)
            if best_item is not None:
                cds, sname, dname = best_item
                chosen = _lookup_school_score(cds, sname, dname, schools_by_cds, districts_by_key)

        res[lvl] = chosen if chosen is not None else (None, None, None)

    num = 0.0
    den = 0.0
    for lvl, w in SCHOOL_WEIGHTS:
        sc = res[lvl][1]
        if sc is not None:
            num += w * sc
            den += w

    return {
        'school_score': round(num / den, 1) if den > 0 else None,
        'elem_school': res['Elementary'][0],
        'elem_score': round(res['Elementary'][1], 1) if res['Elementary'][1] is not None else None,
        'mid_school': res['Middle'][0],
        'mid_score': round(res['Middle'][1], 1) if res['Middle'][1] is not None else None,
        'high_school': res['High'][0],
        'high_score': round(res['High'][1], 1) if res['High'][1] is not None else None,
        'school_district': res['High'][2] or res['Elementary'][2] or res['Middle'][2],
    }


RANK = {'A': 3, 'AE': 3, 'AH': 3, 'AO': 3, 'VE': 4, 'V': 4}


def main():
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

    school_index = load_school_index()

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
                    rec['tract_vacancy_pct'] = ti.get('vacancy_pct') if ti else None
                if school_index is not None:
                    rec.update(assign_schools(lat, lon, p, school_index))
                out[key] = rec

    with open(os.path.join(HERE, 'geo', 'tags.json'), 'w') as fp:
        json.dump(out, fp)

    v = list(out.values())
    parts = [
        str(len(v)),
        'liq', str(sum(x['liquefaction'] for x in v)),
        'tsunami', str(sum(x['tsunami'] for x in v)),
        'flood', str(Counter(x['flood_level'] for x in v)),
        'well<=100ft', str(sum(1 for x in v if x['well_ft'] is not None and x['well_ft'] <= 100)),
        'well<=300ft', str(sum(1 for x in v if x['wells_300ft'])),
        'active_well<=600ft', str(sum(1 for x in v if x['active_well_ft'] is not None and x['active_well_ft'] <= 600)),
    ]
    if school_index is not None:
        parts.extend(['school_score', str(sum(1 for x in v if x.get('school_score') is not None))])
    print(' '.join(parts))


if __name__ == '__main__':
    main()
