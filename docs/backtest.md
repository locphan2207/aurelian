# What testing found

Test method: every sold home is priced **only from sales strictly before it** (no future leakage, and self-comping blocked by normalized `(address, city)` tuples). Non-market county deeds (30 quitclaims, partial-interest transfers, and tiny-sqft typos out of 1,369 records) are filtered out before evaluation, leaving **1,339 normal arm's-length sales** across Fountain Valley, Huntington Beach, Garden Grove, and Westminster.

## 1. Before vs. after on the 4-city OC dataset

| Method | Homes priced | Median miss | Within 5% | Within 10% | Median bias |
|---|---:|---:|---:|---:|---:|
| Same-ZIP price per sq ft (original spec) | 1,202 / 1,339 | 13.4% | 21% | 39% | -1.9% |
| `v2` nearest similar sales (baseline on `v2` overlap) | 1,052 | 10.1% | 25% | 49.8% | +1.5% |
| **`v4` Cauchy kernel + causal hedonics (`v2` overlap)** | **1,052** | **8.4%** | **31%** | **57.1%** | **+0.4%** |
| **`v4` Cauchy kernel + causal hedonics (all normal sales)** | **1,307 / 1,339** | **8.7%** | **30%** | **55.3%** | **+0.6%** |

Active listing coverage expanded from **257 / 334 (76.9%)** in `v2` to **333 / 334 (99.7%)** in `v4` (Fountain Valley 31/31, Huntington Beach 184/184, Westminster 43/43, Garden Grove 75/76 — the single unpriced listing is a 7,147 sq ft estate with fewer than 3 similar sales).

## 2. Calibrated confidence tiers (`v4`, strictly monotonic)

In `v2`, confidence labels barely separated (`high / medium / low` all missed by ~7–11% with most homes dumped in `low`). In `v4`, home-specific uncertainty `sigma` separates cleanly and monotonically:

| Confidence tier | Homes | Median miss | Within 10% |
|---|---:|---:|---:|
| **High** (`sigma <= 0.122`) | 950 | **8.1%** | **59%** |
| **Medium** (`0.122 < sigma <= 0.155`) | 231 | **10.9%** | **48%** |
| **Low** (`sigma > 0.155` or cross-type) | 126 | **16.0%** | **40%** |

## 3. What helped and what was rejected

**Kept (verified out-of-sample improvements):**
- **Arm's-length deed filter & `(address, city)` self-comp fix:** Removed 30 non-market county deeds (`$1,830` / `$89K` quitclaims and `150 sq ft` typos) and fixed cross-prefix (`l*` vs `s*`) self-matching.
- **Cauchy (`nu = 1`) spatial kernel + 1-step Tukey-biweight trimming:** Keeps effective sample size healthy (~6–10 sales) instead of collapsing onto a single next-door outlier, while trimming fixer/luxury extremes in log-price space.
- **Perpendicular coastal distance + harbour enclave + tract era/HOA separation:** Prevents beachfront/Huntington Harbour canal sales from bleeding into inland tracts half a mile away, and keeps matching subdivisions together.
- **Strictly causal 55-day closed-sale realization ratio (`^0.45`) + orthogonal 30-year mortgage-rate shock (`^0.35`):** Cuts upward bias from `+1.5%` down to `+0.4%–0.6%` with zero look-ahead.
- **Empirical Bayes price shrinkage + post-sum deal-breaker safety caps:** Eliminates fake "Excellent" deals driven by noisy estimates or physical defects — **0** mandatory-flood, freeway (`<= 500 ft`), unplugged-well (`<= 600 ft`), busy-road-backing (`<= 150 ft`), or shared-building listings score `85+ Excellent` (98 active listings capped with plain-English `cap_reason`).

**Rejected after testing (do NOT add back to `value()`):**
- **Gaussian distance weights:** Collapsed effective sample size onto single next-door sales and degraded median error (`10.48%`).
- **Census tract median-income ratios:** Degraded out-of-sample median error (`8.38% → 9.19%`) by double-counting size and coastline gradients already captured by local sales and cross-ZIP indices.
- **Isotropic Matérn Kriging:** Degraded out-of-sample median error (`8.38% → 9.36%`) because OC prices vary anisotropically perpendicular to the Pacific coastline rather than isotropically.
- **ZIP-level "area score" backtest** (archived in `archive/zip-backtest/`): The owner wants each *listing* graded, not each ZIP.

## 4. Historical notes from earlier tests
- Earlier 3-city Redfin-only tests (`1,053` sales, no Huntington Beach coastal/harbour variance) achieved `6.7%` median miss with `v2` vs. `8.7%` for same-ZIP `$/sqft`; adding Huntington Beach's coastal/harbour spread raised `v2` to `10.1%`, which `v4` cut to `8.4%`.
- 88% of local homes sit in a soft-ground liquefaction zone (noted, not penalized). CAL FIRE has no high-severity fire zones in these four cities.
