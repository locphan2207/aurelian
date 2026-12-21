# Status, results, and published pages

## Live results on 21 Dec 2026 (`v4` grader)

- **Live web app:** https://aurelian.cloud.run (Design H — swipe, all homes, map, plain-English `How scores work` guide, `Today` vs. `5.5%` rate toggle, and side-by-side compare; Cloud Run `aurelian-web` in `us-west1`).
- **Active listings graded:** **333 / 334 (99.7%)** across West OC (Fountain Valley `32/32`, Huntington Beach `184/184`, Westminster `43/43`, Garden Grove `74/75`; 100% carry `v4` rate, ADU, flip, and safety-cap fields).
- **Grade breakdown:** **22 Excellent**, **87 Good**, **135 Fair**, **27 Weak**, **62 Avoid**. **100** listings have a safety cap applied; **0** safety-capped homes score `85+ Excellent`.
- **Top 6 live listings:**
  1. **13631 Sutter Dr** (Westminster) — `92 Excellent` (ask $968K, est $1.20M, 4bd/2ba, 1,386 sq ft)
  2. **16351 Birdie Ln** (Huntington Beach) — `91 Excellent` (ask $1.05M, est $1.28M, 4bd/2ba, 1,267 sq ft)
  3. **9411 Castlegate Dr** (Huntington Beach) — `91 Excellent` (ask $1.30M, est $1.58M, 4bd/2ba, 1,493 sq ft)
  4. **18337 Basswood St** (Fountain Valley) — `90 Excellent` (ask $1.20M, est $1.41M, 4bd/2ba, 1,638 sq ft)
  5. **8322 Varas Cir E** (Huntington Beach) — `90 Excellent` (ask $1.60M, est $2.00M, 5bd/3ba, 2,288 sq ft)
  6. **8681 Hazard Ave** (Westminster) — `90 Excellent` (ask $895K, est $1.14M, 4bd/2ba, 1,285 sq ft)
- **Backtest accuracy (`v4`, strictly causal):** **8.4% median miss** (`57.1%` within 10%, `+0.4%` bias) on the 1,052-home `v2` overlap, and **8.7% median miss** (`55.3%` within 10%, `+0.6%` bias) across all 1,307 normal sales. See [docs/backtest.md](backtest.md).

## Resolved open items

- **Huntington Beach & recent sold comps:** Automated via the rolling RentCast + Firestore `sold_comps` pipeline (`aurelian-refresh` Cloud Run Job, capped at 50 calls/month; `FETCH_MODE=active` uses 4 calls per run).
- **Schools, satellite footprints, rail/power lines, live mortgage rates, and rents:** Cached in `gs://aurelian-house-grader-data` (`schools.json`, `buildings.parquet`, `rail.parquet`, `power.parquet`, `pmms_history.csv`, `zori.csv`) and wired into `v4` grading.
- **Neighbourhood income (Census):** Cached (`census_income.json` + `tracts.json`) and tested out-of-sample; intentionally excluded from `value()` because it worsened median price error (`8.38%` → `9.19%`).
- **Design H web app & plain-English grading guide:** Built and live at https://aurelian.cloud.run with self-explaining check cards, safety-cap banners, rate toggle, and `How scores work` modal/sheet.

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
