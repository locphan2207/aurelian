# Aurelian: OC house grader

A tool that grades houses for sale in Orange County, CA. Give it Redfin listings; it says, for each one,
whether it is a good deal and why: price against nearby sales, room for an ADU, age, hazards, the street,
and how easy it is to resell. Every rule here was tested on real sales before it was kept.

## Who it's for, and how to work with them

- The owner is **new to real estate**. Explain in plain words, no jargon without a one-line meaning.
- Their plan: **live in the house and invest**: either a short flip, or long term (add an ADU, then rent).
- **Keep answers short. State assumptions up front. Ask instead of guessing.** Long or padded answers
  were called a waste of their money; so were confident claims that turned out wrong.
- **Never invent a budget** or any number about them. They gave none. ("$1M" was an example listing.)
- Do the work rather than describe it. Test before claiming.
- A session running as Team Lead (`/team-lead`) follows `.claude/skills/team-lead/SKILL.md` and re-reads it
  after any context summary.

## Hard rules

- **No scraping Zillow, Redfin or Realtor.com**: their terms forbid it. The owner downloads Redfin's
  search results themselves ("Download All" under the results). That is the data source.
- **Data never goes in this repo.** Redfin downloads live in the owner's Google Drive, folder
  **"OC house grader data"**. Public map data is re-downloaded by `tools/fetch_public_data.sh`.
  The repo stays private.
- No model names in anything published. No personal details of the owner in requests to outside services.
- **Commits are the owner's**: author `Loc Phan <locphan2207@gmail.com>`, and no `Co-Authored-By` or
  `Claude-Session` lines in commit messages or PR descriptions. This overrides any default attribution.

## Running it

```bash
pip install -r requirements.txt
./tools/fetch_public_data.sh      # Zillow ZIP values, FEMA flood, state quake/tsunami/well maps, CAL FIRE, roads (~2 min)
# put the Redfin CSVs from Drive into data/redfin/  (any file names; duplicates across files are removed)
./tools/run_all.sh                # tags every home with the maps, then grades -> out/listings.json, test.json, methods.json
python3 page/preview.py && (cd page && npm i && node run.js)   # render the page locally at 1100 and 400 px
```

Hosts the cloud environment must allow: `files.zillowstatic.com`, `gis.conservation.ca.gov`,
`services.gis.ca.gov`, `hazards.fema.gov` (Overture roads come from `*.amazonaws.com`, allowed by default).
The map box is hard-coded around Fountain Valley / Huntington Beach / Garden Grove / Westminster
(lat 33.63–33.82, lon −118.09 to −117.88) in `tools/fetch_arcgis.py` and `tools/fetch_roads.py`. Widen it for new cities.

## How the grader works (`grader.py`)

**Estimate (what it's worth):** up to 8 nearest similar sales: same type (house or townhouse), sold before
the date being priced, within 1 mile and 365 days, size 0.7–1.4×, beds ±1, lot 0.6–1.6× for houses. Each sale
is moved to today with Zillow's ZIP home-value index, sized with (sqft ratio)^0.7, and lowered 2% if the
home is within 300 ft of a major road and the sale isn't (or raised, the other way round). Median of those.
Fewer than 3 sales → no estimate → **no score**.

**Six checks, each 0–100, weighted:** price 30, lot 20, age 15, hazards 10, road 10, resale 10. Missing checks
are left out and the rest re-weighted.
- Price: 60 at the estimate; +3 per % under (100 at ~13% under), −5 per % over.
- Lot: free yard = lot − 0.75 × house sq ft; 4,500+ → 100, 3,500 → 85, 2,500 → 65, 1,500 → 40, else 10.
  Townhouses and shared HOA lots (`#` in the address, or HOA with a lot over 15,000 sq ft) → 15.
- Age: 2000+ → 85, 1980+ → 75, 1960+ → 62, older 50; −8 if baths < beds/2. Pre-1978 notes lead/asbestos.
- Hazards: FEMA zone A/AE −50 (V −70), tsunami evacuation area −25, oil well ≤100 ft −50 (≤300 ft −15).
- Road: within 150 ft of a major road → 40, ≤300 ft → 70; freeway ≤500 ft → at most 50, ≤1,000 ft −10.
- Resale: house 80 / townhouse 55; 3–4 beds +10, ≤2 −10, 6+ −15; house with HOA ≥ $150 −10.

**Overrides:** asking > 15% over estimate → score capped at 39. Asking > 20% under → price check set to 60 and
a "too cheap to trust" warning. Labels: 85 Excellent, 70 Good, 55 Fair, 40 Weak, else Avoid (from the rounded score).
**Offer** = 2% under the lower of asking and estimate, 4% if listed over twice the city's median days.
Shown, not scored: monthly cost (6%, 20% down, 30 yr, 1.1% tax, $200 insurance, HOA), price per sq ft of
house and of lot against the city's typical listing.

## What testing found (keep this; it's why the rules are what they are)

Test method: every sold home priced **only from sales before it**; report the median miss and % within 10%.

| Version | Data | Median miss | Within 10% |
|---|---|---|---|
| Zillow ZIP value | 117 sales from web search | 11.8% | — |
| Same-ZIP price per sq ft (the first spec) | same | 11.2% | — |
| + size adjustment / + nearby ZIPs | same | 8.3% / 9.0% | 55% |
| Same-ZIP price per sq ft | Redfin, 1,053 sales, 3 cities | 8.7% | 56% |
| **Nearest similar sales (now)** | Redfin, 795 priced | **6.7%** | **68%** |

- The **ZIP-level "area score" backtest** (in `archive/zip-backtest/`) was the wrong deliverable. The owner
  wants each *listing* graded, not each ZIP.
- **Confidence labels don't work**: high/medium/low estimates miss by 5.6/7.0/7.1%. Treat every estimate as ±7%.
- **Busy road is real**: homes within 300 ft of a major road sold ~2% under their neighbours (likely 0.6–3.9%).
  Adding it moved within-10% from 67% to 68%.
- **No measurable price effect**: freeway within 500 ft, FEMA flood zone A (if anything slightly higher).
  Oil wells: only 8 sold homes near one, too few. They're scored for living/insurance/ADU reasons, not price.
- 88% of homes are in a liquefaction zone, so it's noted, not scored. CAL FIRE has **no fire zones** in these cities.
- Listings ask a median ~2% over the estimate, so a listing showing "under estimate" isn't a built-in bias of the method.
- Bugs that testing caught: a fixed budget was invented (removed); price check saturated so 11 homes tied
  at 98; cheap listings scored Excellent on fake discounts; homes with no sales nearby scored Excellent on
  lot and age alone; shared HOA land counted as a yard; label and rounded score disagreed.

Results on 13 Dec 2026: 371 listings, 187 scored (17 Excellent, 85 Good). Top: 13631 Sutter Dr (Westminster),
10431 Kamuela (HB), 11922 Jacalene Ln (GG), 15914 Mount Jackson St (FV), 6202 Cornell (HB), 9171 Sherry (HB).

## Redfin download quirks

- One download holds at most ~350 rows, so split searches (by city, by houses vs townhouses).
- Sold files: date like `May-12-2026` (`%B-%d-%Y`); no asking price; some rows undated (skipped).
- The URL column is named `URL (SEE https://www.redfin.com/buy-a-home/comparative-market-analysis FOR INFO ON PRICING)`.
- For-sale files include "New Construction Plan" rows (not homes yet, skipped).
- Data in Drive, 13 Dec 2026: for sale in FV, HB, GG, Westminster; sold in FV (Dec 2025–Dec 2026),
  GG and Westminster (Apr–Sep 2026 only).

## Open items

1. **Huntington Beach sold file**: 160 of 192 HB listings have no score without it.
2. Sold files for **Oct 2026–now** for GG and Westminster (theirs stop at 9 Sep).
3. Schools, crime (only city-level is free), neighbourhood income (Census), airport noise, Mello-Roos.
4. Not gradable from data: a death in the house (CA sellers must disclose one within 3 years; ask in writing).
5. Ideas: test which area checks predict price growth with the 10 years of Zillow ZIP values; condition from photos.

## Environment notes (cloud sessions)

- `overpass-api.de` doesn't connect through the session proxy; roads come from **Overture Maps** on S3
  (`tools/fetch_roads.py`, pyarrow with the proxy's CA). DuckDB can't load its extensions here.
- ArcGIS layers used: CA geoportal `GeoscientificInformation/Liquefaction/0`, `Environment/Fire_Severity_Zones/0,1`;
  Dept. of Conservation `WellSTAR/Wells/0`; CGS ArcGIS Online `CA_Tsunami_Hazard_Area/FeatureServer/0` (keep `Evacuate = Yes…` only; replaced the token-gated `IW_Tsunami_Hazard_Area` on 19 Dec 2026);
  FEMA NFHL layer 28; NCES `EDGE_GEOCODE_PUBLICSCH_2223/MapServer/0` (public schools); Census `TIGERweb/Tracts_Blocks/MapServer/0`.
- Automated data pipeline (updated 20 Dec 2026): config-driven markets in `config/markets.json` (starting with `oc-west`), RentCast free API fetcher in `tools/fetch_rentcast.py` (50 calls/mo cap; queries per city with `propertyType=Single Family|Townhouse`, supports `--mode`/`FETCH_MODE` and `--cities`/`TARGET_CITIES`, Zillow links, Redfin-compatible CSVs), Cloud Run Job entrypoint `tools/run_job.py` + `Dockerfile` (hydrates active listings from Firestore on sold-only/partial runs).
- Google Cloud project: `aurelian-house-grader` (display name `aurelian`, region `us-west1`, Firestore Native DB `(default)` + GCS bucket `gs://aurelian-house-grader-data`).
- Firebase (20 Dec 2026): Web App config in `firebase-applet-config.json` (targeting `(default)` Firestore Native DB), Google Sign-In enabled in Firebase Auth (`localhost`, `aurelian-oc.cloud.run`, `aurelian-web-554618221749.us-west1.run.app`, and `aurelian-web-7k4kqlaiiq-uw.a.run.app` authorized), and `firestore.rules` deployed (`grades`/`listings`/`runs` public read-only, `sold_comps` backend-only, `users/{uid}/saved` & `users/{uid}/skipped` owner-only with schema validation).
- Web app (`aurelian-web`, deployed 20 Dec 2026): Design H React + Vite + TypeScript frontend in `web/`, served by `web/server.mjs` (Node 22 ESM, `Dockerfile.web` + `cloudbuild.web.yaml`, keeping root `Dockerfile` untouched for `aurelian-refresh`) on Cloud Run `us-west1` (`min-instances=0`, `max-instances=2`, service account `aurelian-job@aurelian-house-grader.iam.gserviceaccount.com`). Live URLs: https://aurelian-oc.cloud.run (and https://aurelian-web-554618221749.us-west1.run.app). Endpoints: `/api/health` (and `/healthz`), `/api/map/roads.json` (cached GCS Overture roads), `/api/map/flood.json` (cached simplified FEMA flood + tsunami GeoJSON), and Firebase-Auth-protected `POST /api/refresh` (allowlisted emails only; triggers `aurelian-refresh` on demand or for a single `TARGET_ADDRESS`).
- GitHub's integration here can't create repositories; the owner creates them.

## Published pages (claude.ai, private to the owner)

- Live web app (Design H, Cloud Run): https://aurelian-oc.cloud.run (and https://aurelian-web-554618221749.us-west1.run.app) — built in `web/` from `docs/design.md` and `page/h/tokens.css`, reading live Firestore grades and GCS map layers.
- House grader (the results): https://claude.ai/artifact/MvTCRyEG7SB3Mvhk65EL53 — a dashboard artifact; its
  datasets are JSON files uploaded as assets (`listings`, `sold_test`, `methods`); the page source is `page/index.html`.
- House grader, redesign (17 Dec 2026, map-first, plain page): https://claude.ai/artifact/KGWzs3DaGgcuzU389ztfGG —
  source `page/v2/index.html`; `python3 page/v2/build.py` (after `run_all.sh`) writes its `homes.json` and `roads.json`,
  published beside the page with publish_files. Not yet replacing the dashboard above.
- Design canvas (18 Dec 2026): https://claude.ai/artifact/GGKYQ7jZiYTyjhBa4AZvTh. The chosen look is board **H**
  (swipe, list and map); it's written up in `docs/design.md` (revised 19 Dec 2026: solid violet, neutral greys, line icons; accent colour still open). Implemented in `web/`.
  Guard rails in `page/h/`: `tokens.css` (every colour, font, size, radius, shadow and spacing step, named by role;
  new pages use only these), `mock/ConceptH.html` (the board as a standalone reference, all listing details made up;
  `?screen=list|swipe|map`), and `compare.js` (`node page/h/compare.js <page> [screen]` puts the page and the
  reference side by side at 1440×900 and 390×844 in `out/compare/`).
- Buyer's guide: https://claude.ai/artifact/QRfUx1LDhB8hMnWkCUiDeq
- Grader spec (first version, not updated with test results): https://claude.ai/artifact/STiEtoutDcS3yRKFEKcybP
- ZIP area backtest (superseded): https://claude.ai/artifact/8PCoSHU3qkBy22MnjdCcHu

## Reusable prompts

`docs/prompts.md`: the prompt for Claude in Chrome to download Redfin CSVs into Drive, and the prompt to regrade.
