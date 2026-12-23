# How the grader works (`grader.py`, v4.1)

## 1. Estimate (what the home is worth)
Before estimating any home, non-market county deeds (quitclaims, partial-interest transfers, and tiny-sqft typos) are filtered out of the sold history: only normal sales with `sqft >= 550` and `0.42 <= (price / sqft) / (ZIP index / 1800) <= 3.20` are kept. Self-matching is prevented by comparing normalized `(address, city)` pairs rather than row IDs.

- **Repeat-sale rule:** When the same normalized `(address, city)` has multiple sales within the 365-day window before the target date, `value()` keeps only the **most recent** sale strictly before that date (`dedupe_latest_sales_before` in `tools/resales.py`). This ensures a house bought and resold within a year is never double-counted as two separate comps, and adding older historical sales cannot worsen the estimate.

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
  - School scores are intentionally kept **out** of `value()` because nearby sales within `<= 0.5 mi` already reflect their school zone's price level (see `docs/backtest.md`).
- **Uncertainty & ceiling:**
  - Home-specific log-error scale `sigma` combines irreducible condition noise (`0.072`), local sale dispersion, mean distance, size mismatch, effective sample size, and cross-type borrowing.
  - Emits `miss_pct`, `estimate_low`, `estimate_high`, 75th-percentile `ceiling_estimate` (upper-tier remodeled value), and monotonic `estimate_confidence`: **high** (`sigma <= 0.122`), **medium** (`sigma <= 0.155`), or **low** (`sigma > 0.155` or cross-type).

## 2. Seven checks (0–100 each, weights sum to 100%)
Missing checks are left out and the remaining checks are re-weighted proportionally.
- **Price deal (30%):** Positive log-discounts are shrunk toward a `-1%` prior against excess estimation variance (`B = 0.11^2 / (0.11^2 + max(0, sigma^2 - 0.072^2))`) so noisy estimates cannot earn fake "Excellent" scores, then mapped through a smooth logistic curve anchored at `60` at fair value. Very low asking prices trigger a two-level, dollar-aware warning (requiring both a percentage discount and a minimum dollar gap so smaller or lower-priced homes are not unfairly flagged):
  - *Level 1 (`price_flag = 'low'`, `too_cheap = False`):* asking `>= 22%` **and** `>= $260K` under similar nearby sales (below Level 2). Keeps the normal price score without tapering and adds a calm heads-up to ask if it is a bidding-war teaser, needs remodel work, or has a catch.
  - *Level 2 (`price_flag = 'too_cheap'`, `too_cheap = True`):* asking `>= 30%` **and** `>= $400K` under similar nearby sales. Smoothly tapers the price score down toward `55` (`55 + (s - 55) * exp(-((pct_under - 30) / 10)^2)`) and warns of an extreme discount to check for major damage, leased land, unpermitted work, or title/tenant issues.
- **Yard & rental space (18%):**
  - Townhouses and shared HOA mega-lots score `15`.
  - Multi-unit buildings masquerading as detached houses (`footprint >= 4,500 sq ft`, `> 1.35× lot`, and `> 2.1× sqft`) are flagged `shared_building = True` and score `15`.
  - Otherwise, open yard uses the isolated satellite building footprint (`lot - footprint_sqft` when `450 <= footprint <= min(0.85 * lot, 1.65 * sqft)`, else `lot - 0.75 * sqft`), smoothly interpolated from `10` (0 sq ft) to `100` (6,000+ sq ft), plus `+8` corner lot, `+6` existing detached structure (`>= 220 sq ft`), `+2` sunny `S/SW/W/SE` backyard, and `-8` pool.
- **Schools & neighborhood (15%):**
  - *Assigned public school rating (`60%` of check):* `school_score` (`0–100` from Elementary 30% + Middle 25% + High 45%; neutral `75` if missing).
  - *Neighborhood stability & buyer depth (`25%` of check):* `70%` homeowner-occupancy curve `50 + 45 * tanh((tract_owner_pct - 58) / 22)` + `30%` relative tract income curve `50 + 40 * tanh(ln(tract_income / 110000) / 0.45)`, minus `5` if neighborhood vacancy `>= 8%` (re-normalized if only one metric is available; neutral `70` if neither).
  - *Parks & industrial buffer (`15%` of check):* base `75`, `+18` if a park is within a 5-min walk (`<= 1,320 ft`), `+8` within `2,640 ft`, `-35` if an industrial zone is `<= 250 ft`, `-15` within `500 ft`.
- **Home age & layout (12%):** Smoothly interpolated by year built (`46` in 1940 → `62` in 1960 → `75` in 1980 → `85` in 2000 → `92` in 2025); pre-1978 notes lead paint and asbestos testing; `-8` if `baths < beds / 2`; `-12` if flagged as a `recent_flip` (resold within 270 days at `>= 1.20×` prior sale price).
- **Flood & quake safety (9%):** Coastal flood zone (`-70`), mandatory flood-insurance zone (`-50`), tsunami evacuation area (`-25`), unplugged oil well (`-55` within 300 ft, `-25` within 600 ft), plugged oil well (`-45` within 100 ft, `-20` within 200 ft, `-10` within 300 ft). Liquefaction is noted (88% of local homes sit on it), not penalized.
- **Quiet street (8%):** Smooth penalties for backing onto or living near busy multi-lane roads (`<= 150 ft` → `40`, `<= 300 ft` → `40–75`), freeways (`<= 150 ft` → `25`, `<= 500 ft` → `45`, `<= 800 ft` `-18`, `<= 1,000 ft` `-10`), high-voltage power towers (`<= 100 ft` → `30`, `<= 150 ft` → `55`, `<= 250 ft` `-12`), freight train tracks (`<= 100 ft` → `30`, `<= 200 ft` → `55`, `<= 350 ft` `-12`), backing onto a commercial shopping lot (`<= 150 ft` `-12`), and bordering an industrial warehouse lot (`<= 200 ft` `-15`, flagged). Quiet dead-end cul-de-sacs get `+5` when no street flags apply.
- **Shops, malls & resale (8%):** Base `74` house / `58` shared-lot home / `54` townhouse; `3–4` beds `+8`, `<= 2` beds `-8`, `6+` beds `-12`; house HOA drag (`-10` if `>= $150/mo`, `-5` if `>= $75/mo`); cul-de-sac `+3`; recent flip `-6`. Adds "sweet-spot" grocery, mall, and dining convenience when not backing directly onto a shopping lot (`retail_adj_ft > 120`): supermarket `+9` (`<= 0.85 mi`), `+4` (`<= 1.4 mi`), `-8` (`> 1.6 mi`); `+3` for `3+` supermarkets within 1 mi; shopping center/mall `+5` (`<= 1.5 mi`), `+2` (`<= 2.5 mi`); `+3` for `10+` restaurants/cafes within 0.5 mi. Backing onto a commercial shopping lot (`<= 120 ft`) subtracts `-8` for parking and delivery spillover instead of earning the walkable-shops bonus.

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
- Industrial warehouse lot `<= 150 ft` → `76` (`"bordering an industrial warehouse lot"`)
- Busy multi-lane road `<= 150 ft` → `78`
- Shared multi-unit building listed as a house → `78`
- Two or more major flags → `62`

Whenever a cap lowers `score` below `raw_score`, `cap_reason` records the exact plain-English reason so the app displays a safety-cap explanation banner. Labels from final rounded score: `85+` Excellent, `70–84` Good, `55–69` Fair, `40–54` Weak, `< 40` Avoid.

## 4. Bargaining, mortgage rates, Prop 13, rental & ADU math
- **Monthly cost (`monthly`, `monthly_low_rate`, `monthly_offer`):** 20% down, 30-year fixed at live `rate_now` (from `data/pmms_history.csv`) vs. `rate_low = 5.50%`, plus `1.15%` CA property tax, `$150/mo` home insurance, HOA, and mandatory flood insurance (`+$250/mo` Zone A/AE, `+$450/mo` Zone V/VE).
- **Offer & room to bargain:** Log-logistic days-on-market survival percentile `stale_pct` by `(city, price_tier)` drives `offer` (`1.5%–8.5%` under `min(asking, estimate)`), `bargain_leverage` (`strong`, `moderate`, or `tight`), and a 2-point seller loan-rate credit (`buydown_credit`, `buydown_rate`, `monthly_buydown`) with a plain-English `bargain_note`. Numbers that depend on interior condition (`walk_away`, `net_flip_headroom`, `flip_headroom_pct`) are intentionally omitted; the app shows the range similar homes point to (`estimate_low` to `estimate_high`) with the note: *"Assumes average condition. Online data can't confirm it."*
- **Prop 13 & refinancing:** `prop13_annual_save` estimates annual CA property-tax savings from buying at `offer` vs. `asking`; `buy_now_refi_win_mo` estimates monthly savings from refinancing later at `5.50%`.
- **Rental & ADU economics:** `rent_house_low` to `rent_house_high` (midpoint `rent_house`) comes from HUD FY2026 Small Area Fair Market Rents (`data/hud_safmr.json`, fetched via `tools/fetch_hud_safmr.py` and cached in GCS by `tools/run_job.py`) by ZIP and bedroom count (`0.92×` base for townhouses), scaled for house size via `clip((sqft / ref_sqft(beds))^0.5, 0.80, 1.25)` (`tools/rent.py`; neutral `1.0` when `sqft` is missing/zero) with a `±12%` range rounded to `$50` (`rent_source = hud_safmr_fy2026_size`; falls back to local ZIP rent data `zori.csv` marked `rent_is_rough_guess = True` if HUD data is unavailable). Per-bedroom reference sizes come from OC-West sold/active detached-house medians rounded to the nearest `50 sq ft` (`0BR: 550`, `1BR: 700`, `2BR: 1,150`, `3BR: 1,400`, `4BR: 1,900`, `5BR: 2,400`, `6+BR: 2,800`). On out-of-sample Dec 2026 OC rental listings not used to fit the formula (11 non-FV-4BR homes from Issue #56 with verified sq ft plus 5 additional Huntington Beach 4BR rentals), size adjustment cut median absolute error from `7.7%` to `5.5%` overall (`9.2%` → `6.9%` mean), from `7.0%` to `4.0%` on 3BR homes (`n = 7`), and from `9.3%` to `7.0%` on non-FV 4BR homes (`n = 9`). `zip_rent_growth_pct` comes from `zori.csv`. For ADU-eligible detached houses, `adu_build_cost` is `$125K` for an existing detached garage/structure conversion vs. `$250K` for a new backyard build, `rent_adu` remains unchanged at `0.90 × SAFMR_1BR` for the ZIP, `adu_loan_monthly` is the 30-year loan payment to borrow `adu_build_cost` at `rate_now`, and both `net_monthly_with_adu` and `breakeven_rate` are recalculated from the size-adjusted `rent_house` plus `rent_adu` and the ADU loan payment.

## 5. Nearby homes resold within 12 months (`nearby_resales`)
To show real nearby buy-and-resell examples without guessing remodel costs or calling the gap "profit", `grader.py` pairs repeat sales from arm's-length `sold` records (`tools/resales.py`):
- **Pairing window:** Consecutive sales of the same normalized `(address, city)` between `15` and `365` days apart (`>= 15` days avoids recording-lag duplicate deeds).
- **Non-market & family transfer filters:** Excludes any pair where either price is below `$200,000`, where `buy_price == sell_price` (typical trust/LLC/spouse transfer), where `buy_price < 0.35 × sell_price` (extreme partial-interest or land-only jump), or where `sell_price < 0.65 × buy_price` (extreme distressed/family drop).
- **Nearby lookup:** For each active listing, finds up to `5` closest paired resales within `1.5 mi` (excluding the listing itself) whose resale closed within the last `730` days (24 months), sorted by distance.
- **Cost math:** Emits `gap = sell_price - buy_price` and `left_after_costs = round(sell_price * 0.93 - buy_price * 1.015)` (~1.5% buying and ~7% selling costs — the remainder available to cover any remodel, loan payments, and profit). The UI always labels these homes **"resold"** (never "remodeled" without listing text confirming it) and never calls the gap "profit".

## 6. Interior condition & rough repair cost ranges (`condition`, `repair_*`)
- **Condition fallback (`condition`, `condition_quote`):** RentCast's listing feed has no description text, Compass's terms prohibit automated reading, and we do not scrape Zillow, Redfin, or Realtor.com. Every graded listing therefore emits `condition = 'unknown'` and `condition_quote = None` (without affecting `value()` or the 0–100 score). The UI displays **"Condition unknown"** on the swipe card, detail panel, and compare view, along with plain-English clue words to look for when opening the listing (`"fixer"`, `"as-is"`, `"bring your contractor"`, `"completely remodeled"`).
- **Rough repair cost ranges (`config/repair_costs.json`, `tools/repairs.py`, `web/src/lib/repairs.ts`):**
  - Single source of truth in `config/repair_costs.json` (last checked `2026-12-23` against independent Orange County and Southern California contractor/cost guides: Benitez Contractors OC, Premier Builders Group OC, Alpha Construction SoCal Cost Index, Joelle Uzyel SoCal Report, GreatBuildz/Tixan OC, Sweeten LA / JLC Cost vs. Value, and HomeGuide/Angi):
    - **Light update** (paint, flooring, light fixtures, cosmetic kitchen/bath refresh, no walls moved or major systems replaced): **$60–$120 / sq ft**.
    - **Mid-range remodel** (new kitchen, updated baths, flooring throughout, partial electrical/plumbing updates): **$175–$300 / sq ft**.
  - `grader.py` emits `repair_light_low`, `repair_light_high`, `repair_mid_low`, and `repair_mid_high` rounded half-up to the nearest `$10,000` (with `high > low` enforced so a single exact repair number is never shown). The frontend computes the identical ranges from `config/repair_costs.json` for older Firestore docs that predate these fields, and omits ranges when `condition == 'remodeled'` or `sqft` is missing.
  - Both ranges are always labeled **"Rough guess, not a quote. Hidden problems cost extra."** When `nearby_resales` is non-empty, the detail panel and compare view add one plain-English sentence comparing the median `left_after_costs` of nearby resales against the light update and mid-range remodel ranges (never calling it "profit"). When `nearby_resales` is empty, the comparison sentence is omitted.

