# Status, results, and published pages

## Live results on 21 Dec 2026 (`v4.1` 7-check grader)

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

- **2-level price-aware low-price warnings (#44):** Replaced the flat `>20%` `too_cheap` cutoff with dual percentage + dollar-gap tiers (`low`: ≥22% & ≥$260K under; `too_cheap`: ≥30% & ≥$400K under), deployed to `aurelian-refresh` (`issue44-202612211740`, re-graded all 334 active listings via `--skip-rentcast` with 0 RentCast API calls) and `aurelian-web` (`aurelian-web-00009-sm7`), and verified live at https://aurelian.cloud.run.
- **Huntington Beach & recent sold comps:** Automated via the rolling RentCast + Firestore `sold_comps` pipeline (`aurelian-refresh` Cloud Run Job, capped at 50 calls/month; `FETCH_MODE=active` uses 4 calls per run).
- **Assigned school ratings, neighborhood homeownership/parks, and supermarket/mall proximity (`v4.1`):** Cached in `gs://aurelian-house-grader-data` (`market/school_ratings.json`, `geo/oc-west/school_attendance.json`, `market/census_income.json` with `owner_occupied_pct` and `vacancy_pct`, `geo/oc-west/places.parquet`, `geo/oc-west/land_use.parquet`) and wired into the 7-check grader (`Schools & neighborhood` 15%, `Shops, malls & resale` 8%, plus retail-dock and industrial-yard street penalties/caps) and Design H UI.
- **Satellite footprints, rail/power lines, live mortgage rates, and rents:** Cached in `gs://aurelian-house-grader-data` (`schools.json`, `buildings.parquet`, `rail.parquet`, `power.parquet`, `pmms_history.csv`, `zori.csv`) and wired into grading.
- **Neighbourhood income (Census):** Cached (`census_income.json` + `tracts.json`) and tested out-of-sample; intentionally excluded from `value()` because it worsened median price error (`8.38%` → `9.19%`).
- **Design H web app & plain-English grading guide:** Built and live at https://aurelian.cloud.run with 7 self-explaining check cards, safety-cap banners, rate toggle, `Top-rated assigned schools only (80+)` filter, and `How scores work` modal/sheet.

## Remaining open items

1. **Crime, airport noise, and Mello-Roos:** City-level crime is too coarse; airport noise contours and Mello-Roos tax districts are not yet integrated.
2. **Not gradable from public data:** A death in the house (CA sellers must disclose one within 3 years; ask in writing) and interior condition/renovation quality from photos.

## Earlier snapshots & prototypes (archived / superseded)

- **13 Dec 2026 local run:** 371 listings, 187 scored (17 Excellent, 85 Good). Top: 13631 Sutter Dr (Westminster), 10431 Kamuela (HB), 11922 Jacalene Ln (GG), 15914 Mount Jackson St (FV), 6202 Cornell (HB), 9171 Sherry (HB).
- Earlier private claude.ai artifacts (superseded by https://aurelian.cloud.run):
  - House grader dashboard: https://claude.ai/artifact/MvTCRyEG7SB3Mvhk65EL53 (`page/index.html`)
  - Map-first redesign (17 Dec 2026): https://claude.ai/artifact/KGWzs3DaGgcuzU389ztfGG (`page/v2/index.html`)
  - Design canvas (18 Dec 2026, board **H**): https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh (`docs/design.md`, `page/h/`)
  - Buyer's guide: https://claude.ai/artifact/QRfUx1LDhB8hMnWkCUiDeq
  - Grader spec (v1): https://claude.ai/artifact/STiEtoutDcS3yRKFEKcybP
  - ZIP area backtest (superseded): https://claude.ai/artifact/8PCoSHU3qkBy22MnjdCcHu
