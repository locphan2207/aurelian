# How the grader works (`grader.py`, v4)

## 1. Estimate (what the home is worth)
Before estimating any home, non-market county deeds (quitclaims, partial-interest transfers, and tiny-sqft typos) are filtered out of the sold history: only normal sales with `sqft >= 550` and `0.42 <= (price / sqft) / (ZIP index / 1800) <= 3.20` are kept. Self-matching is prevented by comparing normalized `(address, city)` pairs rather than row IDs.

For each listing (or each past sale during backtesting, using only earlier sales):
- **Two-tier pool (last 365 days):**
  - *Tier 1:* same home type (house or townhouse), within `1.25 mi`, size `0.65–1.55×`.
  - *Tier 2 fallback* (if fewer than 6 Tier-1 sales): within `2.25 mi`, size `0.55–1.85×`, allowing townhouses to borrow nearby detached house sales via `0.86 * (sqft_s / sqft_c)^0.68 * (2200 / lot_c)^0.20` (and the inverse when needed). Fewer than 3 sales → no estimate → **no score**.
- **Causal price adjustments:**
  - *Market timing:* monthly Zillow ZIP home-value index (`zhvi_sfr.csv`) plus a strictly causal 55-day trailing closed-sale realization ratio (`^0.45`) computed only from earlier closed sales.
  - *Cross-ZIP level:* distance-blended ZIP index ratio with exponent `clip(miles / 0.80, 0.25, 0.65)`.
  - *Size & lot:* joint building-and-lot sizing `(sqft_s / sqft_c)^0.53 * (lot_s / lot_c)^0.22` for detached houses (`^0.68` on sqft alone for townhouses or missing lots).
  - *Age & bathrooms:* nonlinear age curve `0.0012*(Y - 1960) + 0.0035*max(0, Y - 1995)` and bathroom offset `0.015 * clip(baths_s - baths_c, -2, 2)`.
  - *Coastline & street:* perpendicular distance to the Orange County Pacific shoreline (`0.60 * exp(-coast_mi / 0.75)`), coastal harbour/tsunami enclave (`+0.22`), smooth arterial road decay (`-0.06 * exp(-busy_ft / 200)`), and a `-0.02` 2-story offset.
  - *Mortgage-rate shock:* orthogonal unabsorbed 30-year mortgage-rate shock (`^0.35`) comparing the buyer's 35-day-prior lock rate to the 13-week trailing rate already absorbed into the ZIP index (gracefully falls back to `1.0` if `data/pmms_history.csv` is absent).
- **Cauchy spatial kernel & outlier trimming:**
  - Up to 14 closest sales weighted by a Student-t (`nu = 1`, Cauchy) kernel `w = 1 / (1 + 0.5 * u^2)` over distance, size, lot, sale age, tract era (`year built`), HOA community, coastal distance, and harbour enclave.
  - 1-step Tukey-biweight trimming in log-price space down-weights extreme fixer or luxury outliers.
- **Uncertainty & ceiling:**
  - Home-specific log-error scale `sigma` combines irreducible condition noise (`0.072`), local sale dispersion, mean distance, size mismatch, effective sample size, and cross-type borrowing.
  - Emits `miss_pct`, `estimate_low`, `estimate_high`, 75th-percentile `ceiling_estimate` (upper-tier remodeled value), and monotonic `estimate_confidence`: **high** (`sigma <= 0.122`), **medium** (`sigma <= 0.155`), or **low** (`sigma > 0.155` or cross-type).

## 2. Six checks (0–100 each, weights sum to 100%)
Missing checks are left out and the remaining checks are re-weighted proportionally.
- **Price deal (35%):** Positive log-discounts are shrunk toward a `-1%` prior against excess estimation variance (`B = 0.11^2 / (0.11^2 + max(0, sigma^2 - 0.072^2))`) so noisy estimates cannot earn fake "Excellent" scores, then mapped through a smooth logistic curve anchored at `60` at fair value. Asking `> 20%` under nearby sales triggers a `too_cheap` warning and smoothly tapers the price score down toward `55` (check for hidden repairs or title issues).
- **Yard & rental space (20%):**
  - Townhouses and shared HOA mega-lots score `15`.
  - Multi-unit buildings masquerading as detached houses (`footprint >= 4,500 sq ft`, `> 1.35× lot`, and `> 2.1× sqft`) are flagged `shared_building = True` and score `15`.
  - Otherwise, open yard uses the isolated satellite building footprint (`lot - footprint_sqft` when `450 <= footprint <= min(0.85 * lot, 1.65 * sqft)`, else `lot - 0.75 * sqft`), smoothly interpolated from `10` (0 sq ft) to `100` (6,000+ sq ft), plus `+8` corner lot, `+6` existing detached structure (`>= 220 sq ft`), `+2` sunny `S/SW/W/SE` backyard, and `-8` pool.
- **Home age & layout (15%):** Smoothly interpolated by year built (`46` in 1940 → `62` in 1960 → `75` in 1980 → `85` in 2000 → `92` in 2025); pre-1978 notes lead paint and asbestos testing; `-8` if `baths < beds / 2`; `-12` if flagged as a `recent_flip` (resold within 270 days at `>= 1.20×` prior sale price).
- **Flood & quake safety (10%):** Coastal flood zone (`-70`), mandatory flood-insurance zone (`-50`), tsunami evacuation area (`-25`), unplugged oil well (`-55` within 300 ft, `-25` within 600 ft), plugged oil well (`-45` within 100 ft, `-20` within 200 ft, `-10` within 300 ft). Liquefaction is noted (88% of local homes sit on it), not penalized.
- **Quiet street (10%):** Smooth penalties for backing onto or living near busy multi-lane roads (`<= 150 ft` → `40`, `<= 300 ft` → `40–75`), freeways (`<= 150 ft` → `25`, `<= 500 ft` → `45`, `<= 800 ft` `-18`, `<= 1,000 ft` `-10`), high-voltage power towers (`<= 100 ft` → `30`, `<= 150 ft` → `55`, `<= 250 ft` `-12`), and freight train tracks (`<= 100 ft` → `30`, `<= 200 ft` → `55`, `<= 350 ft` `-12`). Quiet dead-end cul-de-sacs get `+5` when no street flags apply.
- **Easy to resell (10%):** House `80` / townhouse `55`; `3–4` beds `+10`, `<= 2` beds `-10`, `6+` beds `-15`; house HOA drag (`-10` if `>= $150/mo`, `-5` if `>= $75/mo`); walkable public school (`400–2,640 ft`) `+4`, right next to a school (`< 400 ft`) `-2`.

## 3. Deal-breaker safety caps (`raw_score` + `cap_reason`)
The pre-cap weighted integer score is saved as `raw_score`. Post-sum caps prevent homes with major physical or location defects from scoring `85+ Excellent`:
- Asking `> 15%` over nearby sales → cap `39`
- Coastal flood zone (V/VE) → cap `54`
- Mandatory flood-insurance zone (A/AE) → cap `68` (or `74` if asking `>= 10%` under estimate)
- Unplugged oil well: `<= 300 ft` → `64`, `<= 600 ft` → `79`
- Plugged oil well: `<= 100 ft` → `68`, `<= 200 ft` → `82`
- High-voltage power towers: `<= 100 ft` → `54`, `<= 150 ft` → `79`
- Freight train tracks: `<= 100 ft` → `54`, `<= 200 ft` → `76`
- Freeway: `<= 150 ft` → `54`, `<= 500 ft` → `68`, `<= 800 ft` → `82`
- Busy multi-lane road `<= 150 ft` → `78`
- Shared multi-unit building listed as a house → `78`
- Two or more major flags → `62`

Whenever a cap lowers `score` below `raw_score`, `cap_reason` records the exact plain-English reason so the app displays a safety-cap explanation banner. Labels from final rounded score: `85+` Excellent, `70–84` Good, `55–69` Fair, `40–54` Weak, `< 40` Avoid.

## 4. Bargaining, mortgage rates, Prop 13, ADU & flip math
- **Monthly cost (`monthly`, `monthly_low_rate`, `monthly_offer`):** 20% down, 30-year fixed at live `rate_now` (from `data/pmms_history.csv`) vs. `rate_low = 5.50%`, plus `1.15%` CA property tax, `$150/mo` home insurance, HOA, and mandatory flood insurance (`+$250/mo` Zone A/AE, `+$450/mo` Zone V/VE).
- **Offer & room to bargain:** Log-logistic days-on-market survival percentile `stale_pct` by `(city, price_tier)` drives `offer` (`1.5%–8.5%` under `min(asking, estimate)`), `walk_away` (`1.02 × estimate`), `bargain_leverage` (`strong`, `moderate`, or `tight`), and a 2-point seller loan-rate credit (`buydown_credit`, `buydown_rate`, `monthly_buydown`) with a plain-English `bargain_note`.
- **Prop 13 & refinancing:** `prop13_annual_save` estimates annual CA property-tax savings from buying at `offer` vs. `asking`; `buy_now_refi_win_mo` estimates monthly savings from refinancing later at `5.50%`.
- **Rental, ADU & flip headroom:** `rent_house` and `zip_rent_growth_pct` come from local ZIP rent data (with same-city fallback for small ZIPs); `adu_build_cost` is `$125K` for an existing detached garage/structure conversion vs. `$250K` for a new backyard build, with `rent_adu`, `net_monthly_with_adu`, and `breakeven_rate`. `net_flip_headroom = 0.93 * ceiling_estimate - offer` (after ~7% selling costs).
