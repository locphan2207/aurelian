"""Shared address parsing, fuzzy matching, and cross-source sale deduplication.

Used by both `grader.py` and `tools/resales.py` so every home shares one canonical
`addr_key` across Redfin and RentCast records without double-counting sales or
merging distinct homes (such as "Oak St" vs "Oak Ave" or "Unit A" vs "Unit B").
"""
from dataclasses import dataclass
import math
import re

# Canonical USPS-style street suffix map (abbreviations and full words -> canonical short form).
STREET_SUFFIXES = {
    'st': 'st', 'str': 'st', 'street': 'st',
    'ave': 'ave', 'av': 'ave', 'avenue': 'ave',
    'cir': 'cir', 'cr': 'cir', 'circle': 'cir',
    'rd': 'rd', 'road': 'rd',
    'dr': 'dr', 'drive': 'dr',
    'ln': 'ln', 'lane': 'ln',
    'pl': 'pl', 'place': 'pl',
    'ct': 'ct', 'court': 'ct',
    'way': 'way', 'wy': 'way',
    'blvd': 'blvd', 'boulevard': 'blvd',
    'ter': 'ter', 'terr': 'ter', 'terrace': 'ter',
    'trl': 'trl', 'trail': 'trl',
    'pkwy': 'pkwy', 'pky': 'pkwy', 'parkway': 'pkwy',
    'hwy': 'hwy', 'highway': 'hwy',
    'loop': 'loop', 'lp': 'loop',
    'run': 'run',
    'pass': 'pass',
    'walk': 'walk', 'wk': 'walk',
    'path': 'path',
    'sq': 'sq', 'square': 'sq',
    'row': 'row',
    'mews': 'mews',
    'xing': 'xing', 'crossing': 'xing',
    'cv': 'cv', 'cove': 'cv',
    'pt': 'pt', 'point': 'pt',
    'mall': 'mall',
    'gln': 'gln', 'glen': 'gln',
    'vw': 'vw', 'view': 'vw',
    'hl': 'hl', 'hill': 'hl',
    'knl': 'knl', 'knoll': 'knl',
    'mdw': 'mdw', 'meadow': 'mdw',
    'rdg': 'rdg', 'ridge': 'rdg',
    'pk': 'pk', 'park': 'pk',
    'bnd': 'bnd', 'bend': 'bnd',
    'cyn': 'cyn', 'canyon': 'cyn',
    'est': 'est', 'estate': 'est',
    'fwy': 'fwy', 'freeway': 'fwy',
    'grn': 'grn', 'green': 'grn',
    'grv': 'grv', 'grove': 'grv',
    'hbr': 'hbr', 'harbor': 'hbr',
    'hts': 'hts', 'heights': 'hts',
    'lndg': 'lndg', 'landing': 'lndg',
    'mnr': 'mnr', 'manor': 'mnr',
    'plz': 'plz', 'plaza': 'plz',
    'vly': 'vly', 'valley': 'vly',
    'vis': 'vis', 'vista': 'vis',
}

DIRECTIONALS = {
    'n': 'n', 'north': 'n',
    's': 's', 'south': 's',
    'e': 'e', 'east': 'e',
    'w': 'w', 'west': 'w',
    'ne': 'ne', 'northeast': 'ne',
    'nw': 'nw', 'northwest': 'nw',
    'se': 'se', 'southeast': 'se',
    'sw': 'sw', 'southwest': 'sw',
}

SUFFIX_FULL_WORDS = {
    'ter': 'terrace',
    'pk': 'park',
    'hl': 'hill',
    'vw': 'view',
    'rdg': 'ridge',
    'cyn': 'canyon',
    'vly': 'valley',
    'grv': 'grove',
    'vis': 'vista',
    'hts': 'heights',
    'grn': 'green',
    'mnr': 'manor',
    'plz': 'plaza',
    'hbr': 'harbor',
    'est': 'estate',
    'mdw': 'meadow',
    'knl': 'knoll',
    'gln': 'glen',
    'cv': 'cove',
    'pt': 'point',
}

STREET_WORD_EXPANSIONS = {
    'mt': 'mount',
    'ft': 'fort',
    'bch': 'beach',
}

UNIT_KEYWORDS = {'unit', 'apt', 'apartment', 'ste', 'suite', 'spc', 'space', 'bldg', 'building', 'lot', 'fl', 'floor', 'rm', 'room'}

# Distance / physical confirmation tolerances
MAX_EXACT_DIST_MI = 0.20      # Exact street+suffix match still rejected if > 0.20 mi apart
MAX_FUZZY_DIST_MI = 0.10      # Missing suffix or truncated street requires <= 0.10 mi (~528 ft)
TIGHT_PARCEL_DIST_MI = 0.03   # <= ~158 ft = same physical parcel (tolerates MLS vs county sqft/beds diff)
MAX_SQFT_DIFF_ABS = 250.0     # Allow minor county vs MLS sqft rounding when coords are missing/loose
MAX_SQFT_DIFF_PCT = 0.15      # Or within 15% of larger sqft
MAX_BEDS_DIFF = 1.0           # Allow ±1 bed discrepancy when coords are missing/loose
MIN_TRUNCATED_PREFIX_LEN = 5  # Minimum alnum length for prefix/cut-off street match (e.g. "redriv" = 6)

# Same-sale deduplication tolerances (recording lag vs close date)
SAME_SALE_MAX_DAYS = 45
SAME_SALE_PRICE_ABS = 5000.0
SAME_SALE_PRICE_PCT = 0.02


@dataclass(frozen=True)
class ParsedAddress:
    city: str
    num: str
    street: str
    suffix: str
    unit: str
    raw_norm: tuple
    direction: str = ''

    @property
    def full_street(self) -> str:
        return self.street + self.suffix

    @property
    def expanded_street(self) -> str:
        if self.suffix and self.suffix in SUFFIX_FULL_WORDS:
            return self.street + SUFFIX_FULL_WORDS[self.suffix]
        return self.street + self.suffix

    @property
    def block_key(self) -> tuple:
        if self.num:
            return (self.city, self.num, self.unit)
        return ('raw', self.raw_norm[0], self.raw_norm[1])

    @property
    def static_key(self) -> tuple:
        if self.num and self.street:
            return (self.city, self.num, self.street, self.suffix, self.unit)
        return self.raw_norm


def _haversine_miles(lat1, lon1, lat2, lon2):
    dl = math.radians(lat2 - lat1)
    dn = math.radians(lon2 - lon1)
    x = (
        math.sin(dl / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dn / 2) ** 2
    )
    return 3958.8 * 2 * math.asin(math.sqrt(min(1.0, x)))


def _norm_token(tok: str) -> str:
    return re.sub(r'[^a-z0-9]+', '', tok.lower())


def parse_address(addr, city='') -> ParsedAddress:
    """Parse a street address and city into normalized components."""
    raw_addr = (addr or '').strip()
    raw_city = (city or '').strip()
    norm_city = _norm_token(raw_city)
    raw_norm = (_norm_token(raw_addr), norm_city)

    if not raw_addr:
        return ParsedAddress(city=norm_city, num='', street='', suffix='', unit='', raw_norm=raw_norm)

    # Lowercase and normalize punctuation while keeping '#' as a unit marker.
    s = raw_addr.lower()
    # Replace apostrophes inside words without splitting (e.g. "O'Brien" -> "obrien")
    s = s.replace("'", '').replace("\u2019", '')
    # Put spaces around '#' so "#2" and "# 2" tokenize identically
    s = s.replace('#', ' # ')
    # Replace other punctuation (periods, commas, slashes, hyphens) with spaces
    s = re.sub(r'[^a-z0-9#]+', ' ', s).strip()
    tokens = s.split()
    if not tokens:
        return ParsedAddress(city=norm_city, num='', street='', suffix='', unit='', raw_norm=raw_norm)

    # 1. Extract house number from the first token (e.g. "9465", "1234a" -> num="1234", unit="a")
    num = ''
    unit = ''
    m_num = re.match(r'^(\d+)([a-z]?)$', tokens[0])
    if m_num:
        num = m_num.group(1)
        if m_num.group(2):
            unit = m_num.group(2)
        tokens = tokens[1:]
    else:
        return ParsedAddress(city=norm_city, num='', street='', suffix='', unit='', raw_norm=raw_norm)

    # 2. Extract explicit unit markers ("unit a", "apt 102", "# 3", "ste b", etc.)
    cleaned = []
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t == '#' or t in UNIT_KEYWORDS:
            if i + 1 < len(tokens):
                unit_val = ''.join(tokens[i + 1:])
                unit = unit_val if not unit else unit
                break
            i += 1
            continue
        cleaned.append(t)
        i += 1
    tokens = cleaned

    # 3. Check for trailing unit designator AFTER a street suffix (e.g. "1234 Main St A" or "1234 Main St 202")
    if not unit and len(tokens) >= 3:
        for idx in range(len(tokens) - 2, 0, -1):
            if tokens[idx] in STREET_SUFFIXES:
                trailing = tokens[idx + 1:]
                if len(trailing) == 1 and trailing[0] in DIRECTIONALS:
                    break
                if any(x in STREET_SUFFIXES for x in trailing):
                    break
                if all(re.match(r'^[a-z0-9]{1,5}$', x) for x in trailing):
                    unit = ''.join(trailing)
                    tokens = tokens[:idx + 1]
                break

    # 4. Strip optional trailing directional after suffix (e.g. "1234 Main St W")
    direction = ''
    if len(tokens) >= 3 and tokens[-1] in DIRECTIONALS and tokens[-2] in STREET_SUFFIXES:
        direction = DIRECTIONALS[tokens[-1]]
        tokens = tokens[:-1]

    # 5. Extract trailing street suffix (only if at least one token remains for street name)
    suffix = ''
    if len(tokens) >= 2 and tokens[-1] in STREET_SUFFIXES:
        suffix = STREET_SUFFIXES[tokens[-1]]
        tokens = tokens[:-1]

    # 6. Extract optional leading directional (e.g. "12571 W Hilton St" -> direction="w", street="hilton")
    if not direction and len(tokens) >= 2 and tokens[0] in DIRECTIONALS:
        direction = DIRECTIONALS[tokens[0]]
        tokens = tokens[1:]

    # 7. Expand common street-name word variants
    norm_tokens = []
    for idx, t in enumerate(tokens):
        if t in STREET_WORD_EXPANSIONS:
            norm_tokens.append(STREET_WORD_EXPANSIONS[t])
        elif t == 'st' and idx == 0 and len(tokens) >= 2:
            norm_tokens.append('saint')
        else:
            norm_tokens.append(t)

    street = ''.join(norm_tokens)
    return ParsedAddress(
        city=norm_city,
        num=num,
        street=street,
        suffix=suffix,
        unit=unit,
        raw_norm=raw_norm,
        direction=direction,
    )


def norm_addr(addr, city=''):
    """Canonical address key for single-address lookup (handles case, punctuation, Mt/Mount, suffixes)."""
    return parse_address(addr, city).static_key


def _get_addr_city(rec):
    if isinstance(rec, ParsedAddress):
        return rec
    return parse_address(rec.get('addr') or rec.get('address') or '', rec.get('city') or '')


def addresses_match(rec_a, rec_b) -> bool:
    """Return True iff two home records refer to the same physical property.

    Uses parsed street components plus city, lat/lon location, and home size (sqft/beds)
    to confirm matches while refusing to merge distinct streets ("Oak St" vs "Oak Ave")
    or distinct units ("Unit A" vs "Unit B", "#1" vs "#2").
    """
    pa = _get_addr_city(rec_a)
    pb = _get_addr_city(rec_b)

    # Fallback when either address has no house number
    if not pa.num or not pb.num:
        return pa.raw_norm == pb.raw_norm and bool(pa.raw_norm[0])

    # City must match when both are present
    if pa.city and pb.city and pa.city != pb.city:
        return False

    # House number and unit must match exactly
    if pa.num != pb.num:
        return False
    if pa.unit != pb.unit:
        return False

    # Never merge two different explicit directionals (e.g. "100 E Main St" vs "100 W Main St")
    if pa.direction and pb.direction and pa.direction != pb.direction:
        return False

    # Street name & suffix check
    exact_street = (pa.street == pb.street) and bool(pa.street)
    is_fuzzy = False
    if exact_street:
        # Never merge two different explicit street suffixes on the same street name
        # (e.g. "1234 Oak St" vs "1234 Oak Ave").
        if pa.suffix and pb.suffix and pa.suffix != pb.suffix:
            return False
        is_fuzzy = (pa.suffix != pb.suffix) or (pa.direction != pb.direction)
    else:
        # Handle cases where one side's suffix is actually part of the other side's
        # street name (e.g. "13282 Beach Ter" vs "13282 Beach Terrace Dr").
        suffix_in_street = (
            (pa.expanded_street == pb.street and bool(pa.suffix))
            or (pb.expanded_street == pa.street and bool(pb.suffix))
        )
        if suffix_in_street:
            is_fuzzy = True
        else:
            # Never merge different explicit suffixes unless suffix_in_street matched above
            if pa.suffix and pb.suffix and pa.suffix != pb.suffix:
                return False
            fa, fb = pa.full_street, pb.full_street
            if not fa or not fb:
                return False
            short, long_ = (fa, fb) if len(fa) <= len(fb) else (fb, fa)
            if len(short) < MIN_TRUNCATED_PREFIX_LEN or not long_.startswith(short):
                return False
            is_fuzzy = True

    # Physical confirmation: lat/lon distance
    lat_a = rec_a.get('lat') if isinstance(rec_a, dict) else None
    lon_a = rec_a.get('lon') if isinstance(rec_a, dict) else None
    lat_b = rec_b.get('lat') if isinstance(rec_b, dict) else None
    lon_b = rec_b.get('lon') if isinstance(rec_b, dict) else None
    has_coords = (
        lat_a is not None and lon_a is not None
        and lat_b is not None and lon_b is not None
    )
    dist = None
    if has_coords:
        dist = _haversine_miles(lat_a, lon_a, lat_b, lon_b)
        max_dist = MAX_FUZZY_DIST_MI if is_fuzzy else MAX_EXACT_DIST_MI
        if dist > max_dist:
            return False

    # Physical confirmation for fuzzy/truncated matches: home size (sqft and beds).
    # When coordinates confirm the exact same parcel (<= 0.03 mi / ~158 ft), tolerate
    # MLS-vs-county sqft/beds discrepancies (e.g. additions, ADUs, converted rooms).
    need_size_check = is_fuzzy and (dist is None or dist > TIGHT_PARCEL_DIST_MI)
    if need_size_check and isinstance(rec_a, dict) and isinstance(rec_b, dict):
        sqft_a, sqft_b = rec_a.get('sqft'), rec_b.get('sqft')
        if sqft_a and sqft_b:
            max_sqft_diff = max(MAX_SQFT_DIFF_ABS, MAX_SQFT_DIFF_PCT * max(sqft_a, sqft_b))
            if abs(sqft_a - sqft_b) > max_sqft_diff:
                return False
        beds_a, beds_b = rec_a.get('beds'), rec_b.get('beds')
        if beds_a is not None and beds_b is not None:
            if abs(beds_a - beds_b) > MAX_BEDS_DIFF:
                return False

    return True


def _address_completeness(pa: ParsedAddress, raw_addr: str) -> tuple:
    """Sort key preferring fuller street names with explicit suffixes."""
    return (
        1 if pa.suffix else 0,
        len(pa.street),
        len(raw_addr or ''),
    )


def assign_canonical_keys(records):
    """Assign a unified `addr_key` in place across all records (sold and/or active).

    Clusters records within each `(city, house_number, unit)` block using pairwise
    `addresses_match` (never transitively merging conflicting suffixes like St vs Ave).
    Every record in a matched cluster receives the same canonical `addr_key`, and
    distinct clusters that happen to share the same truncated string (e.g. two
    distant "7 Via" parcels) receive distinct keys.
    """
    blocks = {}
    parsed = []
    for idx, rec in enumerate(records):
        pa = _get_addr_city(rec)
        parsed.append(pa)
        blocks.setdefault(pa.block_key, []).append(idx)

    for idxs in blocks.values():
        clusters = []  # list of list[int]
        for idx in idxs:
            placed = False
            for cluster in clusters:
                if all(addresses_match(records[idx], records[other]) for other in cluster):
                    cluster.append(idx)
                    placed = True
                    break
            if not placed:
                clusters.append([idx])

        used_keys = set()
        for c_idx, cluster in enumerate(clusters):
            best_idx = max(
                cluster,
                key=lambda i: _address_completeness(
                    parsed[i],
                    records[i].get('addr') or records[i].get('address') or '',
                ),
            )
            canonical_key = parsed[best_idx].static_key
            if canonical_key in used_keys:
                canonical_key = (*canonical_key, f'c{c_idx}')
            used_keys.add(canonical_key)
            for i in cluster:
                records[i]['addr_key'] = canonical_key

    return records


def is_same_sale(a, b, max_days=SAME_SALE_MAX_DAYS, price_abs=SAME_SALE_PRICE_ABS, price_pct=SAME_SALE_PRICE_PCT) -> bool:
    """Return True if two records for the same home represent the SAME sale event.

    Handles cross-source recording lag (e.g. Redfin close date vs county recording date
    a few weeks apart) at identical or nearly identical prices, while preserving genuine
    repeat sales where price or date differs materially.
    """
    da, db = a.get('date'), b.get('date')
    pa, pb = a.get('price'), b.get('price')
    if da is None or db is None or pa is None or pb is None:
        return False
    days_apart = abs((db - da).days)
    if days_apart > max_days:
        return False
    # Exact same date and same source is always a duplicate row (e.g. overlapping CSVs)
    if days_apart == 0 and a.get('source') == b.get('source'):
        return True
    price_tol = max(price_abs, price_pct * max(abs(pa), abs(pb)))
    return abs(pb - pa) <= price_tol


def _merge_sale_records(primary, secondary):
    """Merge two records of the same sale, preserving RentCast provenance & fullest fields."""
    # Prefer RentCast as primary when combining RentCast + Redfin so county-backed
    # sales remain eligible for public display and existing backtest dates stay stable.
    p_src = primary.get('source')
    s_src = secondary.get('source')
    if p_src == 'redfin' and s_src and s_src != 'redfin':
        primary, secondary = secondary, primary

    merged = dict(primary)
    sources = set(primary.get('sources') or ([primary['source']] if primary.get('source') else []))
    sources.update(secondary.get('sources') or ([secondary['source']] if secondary.get('source') else []))
    merged['sources'] = sorted(sources)
    merged['redfin_only'] = (sources == {'redfin'})

    # Keep the more complete street address spelling (e.g. "9465 Ellis Ave" over "9465 Ellis")
    addr_p = primary.get('addr') or primary.get('address') or ''
    addr_s = secondary.get('addr') or secondary.get('address') or ''
    if _address_completeness(parse_address(addr_s, secondary.get('city') or ''), addr_s) > _address_completeness(
        parse_address(addr_p, primary.get('city') or ''), addr_p
    ):
        if 'addr' in merged:
            merged['addr'] = addr_s
        if 'address' in merged:
            merged['address'] = addr_s

    # Fill any missing fields from secondary
    for field in ('zip', 'beds', 'baths', 'sqft', 'lot', 'built', 'hoa', 'has_pool', 'lat', 'lon'):
        if merged.get(field) is None and secondary.get(field) is not None:
            merged[field] = secondary[field]
    if not merged.get('tags') and secondary.get('tags'):
        merged['tags'] = secondary['tags']
    return merged


def dedupe_sales(sold_rows):
    """Assign canonical `addr_key`s and merge duplicate records of the same sale.

    - Same home + same/nearly same price + dates within 45 days -> merged into ONE sale.
    - Same home + genuine resale (different price or > 45 days apart) -> BOTH sales kept.
    - Tracks `sources` and `redfin_only` on every returned record so public display
      can strictly exclude Redfin-only records per Redfin's Terms of Use.
    """
    if not sold_rows:
        return []

    assign_canonical_keys(sold_rows)

    by_addr = {}
    for row in sold_rows:
        by_addr.setdefault(row['addr_key'], []).append(row)

    out = []
    for rows in by_addr.values():
        # Sort by date, with non-redfin first on ties so RentCast takes precedence
        ordered = sorted(rows, key=lambda r: (r['date'], 0 if r.get('source') != 'redfin' else 1))
        merged_for_home = []
        for row in ordered:
            src = row.get('source')
            row_copy = dict(row)
            srcs = set(row.get('sources') or ([src] if src else []))
            row_copy['sources'] = sorted(srcs)
            row_copy['redfin_only'] = (srcs == {'redfin'})

            if merged_for_home and is_same_sale(merged_for_home[-1], row_copy):
                merged_for_home[-1] = _merge_sale_records(merged_for_home[-1], row_copy)
            else:
                merged_for_home.append(row_copy)
        out.extend(merged_for_home)

    return out
