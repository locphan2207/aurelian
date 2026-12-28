# Status, results, and published pages

## Live web deploy on 28 Dec 2026 (Monthly cost & bargaining card redesign: #81)

- **Live web app:** https://aurelian.cloud.run (`aurelian-web` in `us-west1`, revision `aurelian-web-00026-9vn` serving `100%` traffic, image `us-west1-docker.pkg.dev/aurelian-house-grader/cloud-run-source-deploy/aurelian-web:pr81-20261228`, Cloud Build `1ff7dfda-25f3-4c82-b0b5-b1631de372c9`, replacing `aurelian-web-00025-r2n` / `v1-logo-20261228`). Publishes PR #81 (redesigned Monthly cost & bargaining card with the Match 5.5% payment target, `web/src/lib/rates.ts`, `web/src/components/RateBargainCard.tsx`, `web/src/components/RateBargainCard.css`) along with latest `main`.
- **Live verification:**
  - `GET /api/health` → `200 OK` (`{"ok":true}`)
  - `GET /` → `200 OK` (references `/assets/index-BSPK64jD.js` and `/assets/index-C6B8ivQx.css`)
  - `GET /assets/index-BSPK64jD.js` → `200 OK` (contains `Realistic ask`, `Seller rate help`, `Match `, and `rate-row-split`)
  - `GET /assets/index-C6B8ivQx.css` → `200 OK` (contains `rate-row-split`)
- **Data / grading:** Web-only deployment (**0** RentCast API calls; graded listings and backtest metrics remain unchanged from the 23 Dec 2026 regrade below).

## Live web deploy on 28 Dec 2026 (V1 vector logo & adaptive SVG favicon: #79)

- **Live web app:** https://aurelian.cloud.run (`aurelian-web` in `us-west1`, revision `aurelian-web-00025-r2n` serving `100%` traffic, image `us-west1-docker.pkg.dev/aurelian-house-grader/cloud-run-source-deploy/aurelian-web:v1-logo-20261228`, replacing `aurelian-web-00024-g5l` / `pr78-20261228`). Publishes PR #79 (`web/public/logo.svg`, `web/public/favicon.svg`, `<link rel="icon" ...>` in `web/index.html`, and `AurelianLogoMark` in the header/sidebar) along with latest `main`.
- **Live verification:**
  - `GET /api/health` → `200 OK` (`{"ok":true}`)
  - `GET /favicon.svg` → `200 OK` (`image/svg+xml`, `#9e71fd` arch with adaptive `#acffbd` dark / `#01d587` light door)
  - `GET /logo.svg` → `200 OK` (`image/svg+xml`, `<title>Aurelian</title>`, `#9e71fd` / `#acffbd`)
  - `GET /` → `200 OK` (includes `<link rel="icon" type="image/svg+xml" href="/favicon.svg" />`, built JS/CSS assets return `200 OK`, and rendered DOM mounts the inline `AurelianLogoMark` SVG)
- **Data / grading:** Web-only deployment (**0** RentCast API calls; graded listings and backtest metrics remain unchanged from the 23 Dec 2026 regrade below).

## Live results on 23 Dec 2026 (Data & rent accuracy release: #63, #64, #65)

- **Live web app:** https://aurelian.cloud.run (`aurelian-web` revision `aurelian-web-00016-4rl`, image `release63-64-65-20261223`, `/api/health` 200 OK). Adds `"Recent sales may be missing"` notice (`recent_sales_gap`) for cities without a recent Redfin sold file, size-adjusted HUD SAFMR FY2026 house rent ranges, and removes the remaining `"Walk away"` wording from the built bundle.
- **Regrade job:** `aurelian-refresh` execution `aurelian-refresh-ltp6z` (image `release63-64-65-20261223`, Firestore run `20261223T202932Z_oc-west`, `--skip-rentcast`, **0 RentCast API calls**). Downloaded the 4 Redfin sold CSVs (Fountain Valley, Garden Grove, Westminster) from `gs://aurelian-house-grader-data/redfin/oc-west/`, merged duplicates via shared address matching (`tools/address.py`), hydrated **8,241** Firestore sold comps → **8,549** usable sold comps after merging, and kept Redfin-only records off public `comps` and `nearby_resales` (**0** Redfin-only leaks).
- **Active listings graded (full Orange County):** **2,601 / 2,620 (99.3%)** across 47 OC cities/communities.
- **Grade breakdown:** **153 Excellent**, **827 Good**, **764 Fair**, **155 Weak**, **702 Avoid** (19 `No score yet`).
- **Nearby repeat-sale pairs (public):** **325** active listings show at least one nearby repeat-sale pair from **16** unique public repeat-sale pairs (down from 504 / 24 after shared address deduplication and excluding Redfin-only pairs from public display).
- **Recent-sales coverage flag:** `recent_sales_gap: false` for all **145** active listings in Fountain Valley (`31`), Garden Grove (`73`), and Westminster (`41`); `recent_sales_gap: true` for the remaining **2,475** active listings (including all `179` in Huntington Beach, e.g. `10042 Edye Dr`).
- **Backtest accuracy (`v4`, strictly causal, full OC):** improved from **9.11% median miss** (`53%` within 10%, `30%` within 5%) to **8.86% median miss** (`55%` within 10%, `31%` within 5%, `+0.38%` bias) across **8,328 / 8,549** priced sales. High confidence (`5,885` homes): **7.8% median miss** (`60%` within 10%); medium (`1,664`): **12.1%** (`43%`); low (`779`): **15.3%** (`36%`).
- **Live verification example — 18337 Basswood St** (Fountain Valley 92708, active): `92 Excellent` (was `89 Excellent`) — ask **$1,199,000**, estimate **$1,444,000** (`$1,311,000–$1,591,000`, was `$1,357,000` / `$1,219,000–$1,512,000`), `comps_used` `14`, `recent_sales_gap: false`, size-adjusted HUD FY2026 house rent (`hud_safmr_fy2026_size`) **$5,200/mo** (`$4,550–$5,800/mo`, was `$5,600/mo` / `$4,900–$6,250/mo`), ADU rent **$2,650/mo**, net monthly cost with ADU **$1,430/mo** (was `$1,030/mo`), breakeven rate **5.3%** (was `5.8%`), **0** nearby resales within 1.5 miles.

## Earlier snapshot on 23 Dec 2026 (Online-data release: #52–#57)

- **Live web app:** https://aurelian.cloud.run (`aurelian-web` revision `aurelian-web-00015-sfn`, image `issue57-20261223`, `/api/health` 200 OK). Adds real ZIP-by-bedroom HUD SAFMR rent ranges, full ADU build + loan cost in monthly cash flow and breakeven rate, honest condition fallback + rough OC repair cost ranges, recent nearby repeat-sale (flip) cards, and removes the old `Walk-away` / `Net flip headroom` rows.
- **Regrade job:** `aurelian-refresh` execution `aurelian-refresh-hkp8q` (image `issue57-20261223`, `--skip-rentcast`, **0 RentCast API calls**). Fetched and cached **147 OC ZIPs** of **HUD SAFMR FY2026** (`gs://aurelian-house-grader-data/market/hud_safmr.json`).
- **Active listings graded (full Orange County):** **2,601 / 2,620 (99.3%)** across 47 OC cities/communities (hydrated from **8,241** sold comps, **8,037** usable). **100%** (`2,620/2,620`) carry `rent_source: hud_safmr_fy2026` and `0` carry legacy `walk_away` or `net_flip_headroom`.
- **Grade breakdown:** **125 Excellent**, **756 Good**, **753 Fair**, **164 Weak**, **803 Avoid** (19 `No score yet`).
- **Nearby repeat-sale pairs:** **504** active listings already show at least one nearby repeat-sale pair (from **24** unique repeat-sale pairs currently in the OC sold-comp history; full-OC history backfill waits for next month's RentCast call quota reset).
- **Backtest accuracy (`v4`, strictly causal, full OC):** **9.11% median miss** (`53%` within 10%, `30%` within 5%, `+0.36%` bias) across **7,816 / 8,037** priced sales. High confidence (`5,437` homes): **7.9% median miss** (`60%` within 10%); medium (`1,640`): **12.2%** (`43%`); low (`739`): **16.5%** (`33%`).
- **Live verification example — 18337 Basswood St** (Fountain Valley 92708, active): `89 Excellent` — ask **$1,199,000**, estimate **$1,357,000** (`$1,219,000–$1,512,000`), schools `92.3/100`, HUD FY2026 house rent **$4,900–$6,250/mo**, ADU rent **$2,650/mo**, ADU build **$250,000** (**$1,690/mo** loan), net monthly with ADU **+$1,030/mo**, breakeven rate **5.8%**, condition `unknown` (no listing remarks in feed), rough OC repair ranges **$100,000–$200,000** (light refresh) and **$290,000–$490,000** (mid remodel), **0** nearby resales within 1.5 miles yet, `walk_away` / `net_flip_headroom` absent.


## Earlier snapshot: 21 Dec 2026 (`v4.1` 7-check grader, West OC)

- **Live web app:** https://aurelian.cloud.run (Design H — swipe, all homes, map, 7 self-explaining check cards, 2-level price-aware low-price warnings (`Priced low — ask why` / `Too cheap to trust`), `Hide too cheap to trust (30%+ & $400K+ under)` and `Top-rated assigned schools only (80+)` filters, plain-English `How scores work` guide, `Today` vs. `5.5%` rate toggle, and 7-check side-by-side compare; Cloud Run `aurelian-web` in `us-west1`).
- **Active listings graded:** **333 / 334 (99.7%)** across West OC (Fountain Valley `32/32`, Huntington Beach `184/184`, Westminster `43/43`, Garden Grove `74/75`; **100%** carry `v4.1` 7-check fields including assigned school triad, homeowner stability, walkable parks, nearest supermarket/shopping center, industrial/retail-dock checks, and `price_flag`).
- **Grade breakdown:** **24 Excellent**, **95 Good**, **129 Fair**, **24 Weak**, **61 Avoid** (1 `No score yet`). **111** listings have a safety cap applied; **0** safety-capped homes score `85+ Excellent`. **205 / 334** active listings have top-rated assigned public schools (`80+`).
- **Low-price warnings (2-level, price-aware):**
  - **4** Level 2 (`Too cheap to trust` — ≥30% & ≥$400K below estimate, red warning, hidden by the filter toggle): `17200 Newhope St` (FV, $800K vs $1.34M), `14382 Cambria Ct` (Westminster, $928K vs $1.37M), `18761 Gregory Ln` (HB, $2.25M vs $3.66M), `16802 Kamalii Dr` (HB, $2.95M vs $4.51M).
  - **6** Level 1 (`Priced low — ask why` — ≥22% & ≥$260K below estimate, calm yellow callout, kept visible when filtering out red warnings): `8402 Sunbeam Cir` (HB, $900K vs $1.18M), `17540 Cameron Ln` (HB, $999K vs $1.29M), `21151 Chubasco Ln` (HB, $1.70M vs $2.25M), `603 Delaware St` (HB, $2.00M vs $2.73M), `19381 Woodlands Dr` (HB, $2.65M vs $3.44M), `16261 Santa Barbara Ln` (HB, $3.40M vs $4.65M).
- **Top 6 live listings:**
  1. **18337 Basswood St** (Fountain Valley) — `91 Excellent` (ask $1.20M, est $1.41M, 4bd/2ba, 1,638 sq ft, schools 92/100)
  2. **19381 Woodlands Dr** (Huntington Beach) — `91 Excellent` (ask $2.65M, est $3.44M, 4bd/4ba, 3,514 sq ft, schools 83/100; Level 1 `Priced low — ask why`)
  3. **9411 Castlegate Dr** (Huntington Beach) — `90 Excellent` (ask $1.30M, est $1.58M, 4bd/2ba, 1,493 sq ft, schools 87/100)
  4. **8322 Varas Cir E** (Huntington Beach) — `90 Excellent` (ask $1.60M, est $2.00M, 5bd/3ba, 2,288 sq ft, schools 84/100)
  5. **6381 Rutgers Cir** (Huntington Beach) — `89 Excellent` (ask $1.04M, est $1.25M, 3bd/2ba, 1,412 sq ft, schools 78/100)
  6. **16351 Birdie Ln** (Huntington Beach) — `89 Excellent` (ask $1.05M, est $1.28M, 4bd/2ba, 1,267 sq ft, schools 80/100)
- **Backtest accuracy (`v4`, strictly causal):** **8.4% median miss** (`57.1%` within 10%, `+0.4%` bias) on the 1,052-home `v2` overlap, and **8.7% median miss** (`55.3%` within 10%, `+0.6%` bias) across all 1,307 normal sales. See [docs/backtest.md](backtest.md).

## Resolved open items

- **Online-data release (#52–#57):** Added HUD SAFMR FY2026 ZIP-by-bedroom rent + ADU build/loan math (#56), honest condition fallback + rough OC repair cost ranges (`config/repair_costs.json`, #53 & #55), nearby repeat-sale / flip history pairing (`tools/resales.py`, #54), and removed `Walk-away` / `Net flip headroom` (#52). Regraded all 2,620 active OC listings via `aurelian-refresh-hkp8q` (`--skip-rentcast`, 0 RentCast calls) and deployed `aurelian-web-00015-sfn` to https://aurelian.cloud.run (#57).
- **2-level price-aware low-price warnings (#44):** Replaced the flat `>20%` `too_cheap` cutoff with dual percentage + dollar-gap tiers (`low`: ≥22% & ≥$260K under; `too_cheap`: ≥30% & ≥$400K under), deployed to `aurelian-refresh` (`issue44-202612211740`, re-graded all 334 active listings via `--skip-rentcast` with 0 RentCast API calls) and `aurelian-web` (`aurelian-web-00009-sm7`), and verified live at https://aurelian.cloud.run.
- **Huntington Beach & recent sold comps:** Automated via the rolling RentCast + Firestore `sold_comps` pipeline (`aurelian-refresh` Cloud Run Job, capped at 50 calls/month; `FETCH_MODE=active` uses 4 calls per run).
- **Assigned school ratings, neighborhood homeownership/parks, and supermarket/mall proximity (`v4.1`):** Cached in `gs://aurelian-house-grader-data` (`market/school_ratings.json`, `geo/oc-west/school_attendance.json`, `market/census_income.json` with `owner_occupied_pct` and `vacancy_pct`, `geo/oc-west/places.parquet`, `geo/oc-west/land_use.parquet`) and wired into the 7-check grader (`Schools & neighborhood` 15%, `Shops, malls & resale` 8%, plus retail-dock and industrial-yard street penalties/caps) and Design H UI.
- **Satellite footprints, rail/power lines, live mortgage rates, and rents:** Cached in `gs://aurelian-house-grader-data` (`schools.json`, `buildings.parquet`, `rail.parquet`, `power.parquet`, `pmms_history.csv`, `zori.csv`) and wired into grading.
- **Neighbourhood income (Census):** Cached (`census_income.json` + `tracts.json`) and tested out-of-sample; intentionally excluded from `value()` because it worsened median price error (`8.38%` → `9.19%`).
- **Design H web app & plain-English grading guide:** Built and live at https://aurelian.cloud.run with 7 self-explaining check cards, safety-cap banners, rate toggle, `Top-rated assigned schools only (80+)` filter, and `How scores work` modal/sheet.

## Remaining open items

1. **Full-OC repeat-sale history backfill:** Dec 2026 RentCast call quota was already reached before this release, so the 23 Dec regrade ran with `--skip-rentcast` (0 calls). Once the monthly quota resets, run a rolling sold-history refresh to broaden nearby repeat-sale coverage beyond the initial 24 pairs / 504 active listings (note: recent flips still lag until county deed records post).
2. **Crime, airport noise, and Mello-Roos:** City-level crime is too coarse; airport noise contours and Mello-Roos tax districts are not yet integrated.
3. **Not gradable from public data:** A death in the house (CA sellers must disclose one within 3 years; ask in writing) and interior condition/renovation quality from photos.

## Earlier snapshots & prototypes (archived / superseded)

- **13 Dec 2026 local run:** 371 listings, 187 scored (17 Excellent, 85 Good). Top: 13631 Sutter Dr (Westminster), 10431 Kamuela (HB), 11922 Jacalene Ln (GG), 15914 Mount Jackson St (FV), 6202 Cornell (HB), 9171 Sherry (HB).
- Earlier private claude.ai artifacts (superseded by https://aurelian.cloud.run):
  - House grader dashboard: https://claude.ai/artifact/MvTCRyEG7SB3Mvhk65EL53 (`page/index.html`)
  - Map-first redesign (17 Dec 2026): https://claude.ai/artifact/KGWzs3DaGgcuzU389ztfGG (`page/v2/index.html`)
  - Design canvas (18 Dec 2026, board **H**): https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh (`docs/design.md`, `page/h/`)
  - Buyer's guide: https://claude.ai/artifact/QRfUx1LDhB8hMnWkCUiDeq
  - Grader spec (v1): https://claude.ai/artifact/STiEtoutDcS3yRKFEKcybP
  - ZIP area backtest (superseded): https://claude.ai/artifact/8PCoSHU3qkBy22MnjdCcHu
