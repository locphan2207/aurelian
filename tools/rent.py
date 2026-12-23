"""Size-adjusted house rent helpers built on HUD Small Area Fair Market Rents (SAFMR).

HUD SAFMR gives one rent per ZIP code and bedroom count, which assigns the same rent
to a 1,200 sq ft and a 2,600 sq ft 4-bedroom house in the same ZIP. Scaling by
``(sqft / ref_sqft(beds)) ** 0.5`` (clamped to ``[0.80, 1.25]``) adjusts for house size
without overfitting to any single city.

Reference square footages per bedroom count come from Orange County (oc-west) sold and
active detached-house medians rounded to the nearest 50 sq ft:
  0BR: 550, 1BR: 700, 2BR: 1150, 3BR: 1400, 4BR: 1900, 5BR: 2400, 6+BR: 2800.
"""

RENT_REF_SQFT_BY_BEDS = {
    0: 550,
    1: 700,
    2: 1150,
    3: 1400,
    4: 1900,
    5: 2400,
    6: 2800,
}

RENT_SIZE_EXPONENT = 0.5
RENT_SIZE_MIN_MULT = 0.80
RENT_SIZE_MAX_MULT = 1.25
TOWNHOUSE_RENT_SCALE = 0.92
HUD_RENT_RANGE_HALF_WIDTH = 0.12


def ref_sqft_for_beds(beds):
    """Return the reference OC house sq ft for a given bedroom count (defaults to 3BR if missing)."""
    b = int(round(beds)) if beds is not None else 3
    b = max(0, min(6, b))
    return RENT_REF_SQFT_BY_BEDS[b]


def rent_size_multiplier(sqft, beds):
    """Return clamped size multiplier ``clip((sqft / ref_sqft)^0.5, 0.80, 1.25)`` (1.0 if sqft missing)."""
    if sqft is None:
        return 1.0
    try:
        s = float(sqft)
    except (TypeError, ValueError):
        return 1.0
    if s <= 0:
        return 1.0
    ref = ref_sqft_for_beds(beds)
    raw = (s / ref) ** RENT_SIZE_EXPONENT
    return max(RENT_SIZE_MIN_MULT, min(RENT_SIZE_MAX_MULT, raw))


def estimate_hud_house_rent(hud_rent, prop_type, sqft, beds):
    """Compute size-adjusted (midpoint, low, high, size_mult) monthly house rent from HUD SAFMR.

    Applies the 0.92 townhouse factor when ``prop_type != 'SFR'``, multiplies by
    ``rent_size_multiplier(sqft, beds)``, keeps the +/-12% range, and rounds to $50.
    """
    if hud_rent is None or hud_rent <= 0:
        return None, None, None, 1.0
    type_scale = 1.0 if prop_type == 'SFR' else TOWNHOUSE_RENT_SCALE
    size_mult = rent_size_multiplier(sqft, beds)
    adj_hud = float(hud_rent) * type_scale * size_mult
    rent_house = round(adj_hud / 50.0) * 50
    rent_house_low = round(adj_hud * (1.0 - HUD_RENT_RANGE_HALF_WIDTH) / 50.0) * 50
    rent_house_high = round(adj_hud * (1.0 + HUD_RENT_RANGE_HALF_WIDTH) / 50.0) * 50
    return rent_house, rent_house_low, rent_house_high, size_mult
