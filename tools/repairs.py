"""Rough OC repair cost ranges and plain-English resale comparison helpers."""

from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Any

CONFIG_PATH = Path(__file__).resolve().parent.parent / 'config' / 'repair_costs.json'


@lru_cache(maxsize=1)
def load_repair_config(path: Path | None = None) -> dict[str, Any]:
    target = path or CONFIG_PATH
    with target.open(encoding='utf-8') as fh:
        return json.load(fh)


def round_to_step(amount: float, step: int = 10_000) -> int:
    """Round half-up to the nearest `step` (matches JS Math.round), min `step`."""
    if step <= 0:
        raise ValueError('step must be positive')
    rounded = int(math.floor(amount / step + 0.5)) * step
    return max(step, rounded)


def estimate_repairs(
    sqft: float | int | None,
    condition: str = 'unknown',
    config: dict[str, Any] | None = None,
) -> dict[str, int] | None:
    """Compute rounded low-high ranges for a light update and a mid-range remodel.

    Returns None when condition is 'remodeled' or sqft is missing/non-positive.
    Guarantees high > low for every range so a single exact repair number is never shown.
    """
    if condition == 'remodeled' or sqft is None or sqft <= 0:
        return None
    cfg = config or load_repair_config()
    step = int(cfg.get('rounding_step', 10_000))
    jobs = cfg['jobs']
    light = jobs['light_update']
    mid = jobs['mid_range']

    light_low = round_to_step(float(sqft) * float(light['per_sqft_low']), step)
    light_high = max(
        light_low + step,
        round_to_step(float(sqft) * float(light['per_sqft_high']), step),
    )
    mid_low = round_to_step(float(sqft) * float(mid['per_sqft_low']), step)
    mid_high = max(
        mid_low + step,
        round_to_step(float(sqft) * float(mid['per_sqft_high']), step),
    )
    return {
        'light_low': light_low,
        'light_high': light_high,
        'mid_low': mid_low,
        'mid_high': mid_high,
    }


def _fmt_dollars(amount: int) -> str:
    return f'${amount:,}'


def _round_thousand(amount: float) -> int:
    sign = -1 if amount < 0 else 1
    return sign * int(math.floor(abs(amount) / 1000.0 + 0.5)) * 1000


def compare_repairs_to_resales(
    repairs: dict[str, int] | None,
    nearby_resales: list[dict[str, Any]] | None,
) -> str | None:
    """Return one plain-English sentence comparing rough repair ranges with nearby resales.

    Returns None when repair ranges are unavailable or there are no nearby resales.
    Never calls the remainder 'profit'.
    """
    if not repairs or not nearby_resales:
        return None
    left_values = sorted(
        float(r['left_after_costs'])
        for r in nearby_resales
        if r and r.get('left_after_costs') is not None
    )
    if not left_values:
        return None

    n = len(left_values)
    mid_idx = n // 2
    if n % 2 == 1:
        median_left = left_values[mid_idx]
    else:
        median_left = (left_values[mid_idx - 1] + left_values[mid_idx]) / 2.0

    med_display = _round_thousand(median_left)
    lead = 'A nearby resale' if n == 1 else 'Nearby resales typically'

    light_low = repairs['light_low']
    light_high = repairs['light_high']
    mid_low = repairs['mid_low']
    mid_high = repairs['mid_high']

    if med_display < 0:
        return (
            f'{lead} came up about {_fmt_dollars(abs(med_display))} short after buying and '
            'selling costs — leaving no room for a light update or mid-range remodel.'
        )
    if med_display == 0:
        return (
            f'{lead} broke even after buying and selling costs — leaving no room for a '
            'light update or mid-range remodel.'
        )
    if median_left < light_low:
        return (
            f'{lead} left about {_fmt_dollars(med_display)} after buying and selling costs — '
            'less than even a light update, before loan payments.'
        )
    if median_left <= light_high:
        return (
            f'{lead} left about {_fmt_dollars(med_display)} after buying and selling costs — '
            'roughly enough for a light update, but short of a mid-range remodel once loan '
            'payments are counted.'
        )
    if median_left < mid_low:
        return (
            f'{lead} left about {_fmt_dollars(med_display)} after buying and selling costs — '
            'enough to cover a light update, though still short of a mid-range remodel once '
            'loan payments are counted.'
        )
    if median_left <= mid_high:
        return (
            f'{lead} left about {_fmt_dollars(med_display)} after buying and selling costs — '
            'enough for a light update and in the ballpark of a mid-range remodel, though '
            'tight once loan payments are counted.'
        )
    return (
        f'{lead} left about {_fmt_dollars(med_display)} after buying and selling costs — '
        'above the rough range for both a light update and a mid-range remodel, before loan '
        'payments.'
    )
