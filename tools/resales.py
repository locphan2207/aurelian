"""Repeat-sale comp deduplication and nearby 12-month resale pairing helpers."""
import math
from datetime import date

from tools.address import dedupe_sales, norm_addr

MIN_RESALE_DAYS = 15
MAX_RESALE_DAYS = 365
MIN_MARKET_PRICE = 200_000
MIN_BUY_RATIO = 0.55
MIN_SELL_RATIO = 0.65
BUY_COST_RATE = 0.015
SELL_COST_RATE = 0.07
NEARBY_RESALE_MAX_DIST_MI = 1.5
NEARBY_RESALE_MAX_AGE_DAYS = 730
NEARBY_RESALE_MAX_RESULTS = 5


def haversine_miles(lat1, lon1, lat2, lon2):
    dl = math.radians(lat2 - lat1)
    dn = math.radians(lon2 - lon1)
    x = (
        math.sin(dl / 2) ** 2
        + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dn / 2) ** 2
    )
    return 3958.8 * 2 * math.asin(math.sqrt(min(1.0, x)))


def dedupe_latest_sales_before(pool, exclude_addr_key, when, max_age_days=365):
    """Keep at most one comp per address: the most recent sale strictly before `when`.

    Prevents a house that sold twice within the lookback window from being double-counted
    as two separate comps in value().
    """
    latest_by_addr = {}
    for c in pool:
        ak = c['addr_key']
        if ak == exclude_addr_key or c['date'] >= when:
            continue
        age = (when - c['date']).days
        if age <= 0 or age > max_age_days:
            continue
        prev = latest_by_addr.get(ak)
        if prev is None or c['date'] > prev['date']:
            latest_by_addr[ak] = c
    return list(latest_by_addr.values())


def calc_resale_numbers(buy_price, sell_price, buy_cost_rate=BUY_COST_RATE, sell_cost_rate=SELL_COST_RATE):
    """Return (gap, left_after_costs) for a buy -> resell pair.

    `left_after_costs` estimates what remains after typical ~1.5% buying and ~7% selling
    costs — before any remodel, loan payments, holding costs, or profit.
    """
    gap = round(sell_price - buy_price)
    left_after_costs = round(sell_price * (1.0 - sell_cost_rate) - buy_price * (1.0 + buy_cost_rate))
    return gap, left_after_costs


def is_likely_market_resale(
    buy_price,
    sell_price,
    days_between,
    min_days=MIN_RESALE_DAYS,
    max_days=MAX_RESALE_DAYS,
    min_price=MIN_MARKET_PRICE,
    min_buy_ratio=MIN_BUY_RATIO,
    min_sell_ratio=MIN_SELL_RATIO,
):
    """Filter out recording duplicates and likely family or non-market transfers."""
    if not (min_days <= days_between <= max_days):
        return False
    if buy_price is None or sell_price is None:
        return False
    if buy_price < min_price or sell_price < min_price:
        return False
    if round(buy_price) == round(sell_price):
        return False
    if buy_price < min_buy_ratio * sell_price:
        return False
    if sell_price < min_sell_ratio * buy_price:
        return False
    return True


def pair_repeat_sales(
    sold_rows,
    min_days=MIN_RESALE_DAYS,
    max_days=MAX_RESALE_DAYS,
    min_price=MIN_MARKET_PRICE,
    min_buy_ratio=MIN_BUY_RATIO,
    min_sell_ratio=MIN_SELL_RATIO,
):
    """Pair consecutive sales of the same normalized address within 12 months.

    Uses shared address matching + cross-source deduplication first, then leaves out
    recording-lag duplicates (< 15 days) and likely family or non-market transfers.
    """
    valid_rows = [h for h in sold_rows if h.get('date') and h.get('price') is not None]
    deduped = dedupe_sales(valid_rows)

    by_addr = {}
    for h in deduped:
        ak = h.get('addr_key') or norm_addr(h.get('addr') or h.get('address'), h.get('city'))
        by_addr.setdefault(ak, []).append(h)

    pairs = []
    for ak, rows in by_addr.items():
        if len(rows) < 2:
            continue
        ordered = sorted(rows, key=lambda r: r['date'])
        for buy, sell in zip(ordered, ordered[1:]):
            days_between = (sell['date'] - buy['date']).days
            buy_price = buy['price']
            sell_price = sell['price']
            if not is_likely_market_resale(
                buy_price,
                sell_price,
                days_between,
                min_days=min_days,
                max_days=max_days,
                min_price=min_price,
                min_buy_ratio=min_buy_ratio,
                min_sell_ratio=min_sell_ratio,
            ):
                continue
            lat = sell['lat'] if sell.get('lat') is not None else buy.get('lat')
            lon = sell['lon'] if sell.get('lon') is not None else buy.get('lon')
            if lat is None or lon is None:
                continue
            gap, left_after_costs = calc_resale_numbers(buy_price, sell_price)
            redfin_only = bool(buy.get('redfin_only') or sell.get('redfin_only'))
            pairs.append({
                'addr_key': ak,
                'address': sell.get('addr') or sell.get('address') or buy.get('addr') or '',
                'city': sell.get('city') or buy.get('city') or '',
                'type': sell.get('type') or buy.get('type'),
                'lat': lat,
                'lon': lon,
                'buy_date': buy['date'].isoformat(),
                'buy_price': round(buy_price),
                'sell_date': sell['date'].isoformat(),
                'sell_date_obj': sell['date'],
                'sell_price': round(sell_price),
                'days_between': days_between,
                'gap': gap,
                'left_after_costs': left_after_costs,
                'sqft': sell.get('sqft') if sell.get('sqft') is not None else buy.get('sqft'),
                'beds': sell.get('beds') if sell.get('beds') is not None else buy.get('beds'),
                'baths': sell.get('baths') if sell.get('baths') is not None else buy.get('baths'),
                'redfin_only': redfin_only,
            })
    return pairs


def find_nearby_resales(
    home,
    resale_pairs,
    today=None,
    max_dist_mi=NEARBY_RESALE_MAX_DIST_MI,
    max_age_days=NEARBY_RESALE_MAX_AGE_DAYS,
    max_results=NEARBY_RESALE_MAX_RESULTS,
    public_only=False,
):
    """Return up to `max_results` closest nearby resold homes within `max_dist_mi` and `max_age_days`.

    When `public_only=True`, excludes any resale pair where either leg is Redfin-only
    so Redfin-sourced records are never displayed on the public website.
    """
    if home.get('lat') is None or home.get('lon') is None or not resale_pairs:
        return []
    ref_day = today or date.today()
    home_ak = home.get('addr_key') or norm_addr(home.get('addr') or home.get('address'), home.get('city'))

    matches = []
    for p in resale_pairs:
        if public_only and p.get('redfin_only'):
            continue
        if p['addr_key'] == home_ak:
            continue
        sell_d = p['sell_date_obj']
        age_days = (ref_day - sell_d).days
        if age_days < 0 or age_days > max_age_days:
            continue
        dist = haversine_miles(home['lat'], home['lon'], p['lat'], p['lon'])
        if dist > max_dist_mi:
            continue
        matches.append((dist, -sell_d.toordinal(), p))

    matches.sort(key=lambda item: (item[0], item[1]))
    out = []
    for dist, _, p in matches[:max_results]:
        out.append({
            'address': p['address'],
            'city': p['city'],
            'dist_mi': round(dist, 2),
            'buy_date': p['buy_date'],
            'buy_price': p['buy_price'],
            'sell_date': p['sell_date'],
            'sell_price': p['sell_price'],
            'days_between': p['days_between'],
            'gap': p['gap'],
            'left_after_costs': p['left_after_costs'],
            'sqft': p['sqft'],
            'beds': p['beds'],
            'baths': p['baths'],
        })
    return out
