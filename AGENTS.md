# Aurelian: OC house grader

Grades houses for sale in Orange County, CA against nearby sales, room for an ADU, age, hazards, the street, and resale.

## Who it's for, and how to work with them

- The owner is new to real estate. Explain in plain words, no jargon without a one-line meaning.
- Their plan: live in the house and invest (either a short flip, or long term: add an ADU, then rent).
- Keep answers short, state assumptions up front, and ask instead of guessing.
- Never invent a budget or any number about them.
- Do the work rather than describe it, and test before claiming.
- A session running as Team Lead (`/team-lead`) follows `.claude/skills/team-lead/SKILL.md` and re-reads it after any context summary.

## Hard rules

- Data never goes in this repo (it is enforced by `.gitignore`). Redfin downloads live in the owner's Google Drive folder "OC house grader data"; public map data is re-downloaded by `tools/fetch_public_data.sh`. The repo stays private.
- No model names in anything published. No personal details of the owner in requests to outside services.
- Commits are authored as `Loc Phan <locphan2207@gmail.com>`, with no `Co-Authored-By` or `Claude-Session` lines in commit messages or PR descriptions.

## Running it

```bash
pip install -r requirements.txt
./tools/fetch_public_data.sh      # Zillow ZIP values, FEMA flood, state quake/tsunami/well maps, CAL FIRE, roads (~2 min)
# put the Redfin CSVs from Drive into data/redfin/  (duplicates across files are removed)
./tools/run_all.sh                # tags every home with the maps, then grades -> out/listings.json, test.json, methods.json
python3 page/preview.py && (cd page && npm i && node run.js)   # render the page locally at 1100 and 400 px
```

- Hosts needed for public map data: `files.zillowstatic.com`, `gis.conservation.ca.gov`, `services.gis.ca.gov`, `hazards.fema.gov` (Overture roads come from `*.amazonaws.com`).
- Map box is hard-coded around FV / HB / GG / Westminster (lat 33.63–33.82, lon −118.09 to −117.88) in `tools/fetch_arcgis.py` and `tools/fetch_roads.py`.

## Environment notes

- `overpass-api.de` doesn't connect through the session proxy; roads come from Overture Maps on S3 (`tools/fetch_roads.py`).
- Automated data pipeline: config-driven markets in `config/markets.json` (`oc-west`), RentCast free API fetcher in `tools/fetch_rentcast.py` (50 calls/mo cap), Cloud Run Job entrypoint `tools/run_job.py` + `Dockerfile`.
- Google Cloud project: `aurelian-house-grader` (region `us-west1`, Firestore Native DB `(default)`, GCS bucket `gs://aurelian-house-grader-data`).
- Firebase config is in `firebase-applet-config.json` (Google Sign-In enabled; `firestore.rules` deployed: `grades`/`listings`/`runs` public read-only, `sold_comps` backend-only, `users/{uid}/saved` & `skipped` owner-only).
- Web app (`aurelian-web`, Cloud Run `us-west1`): Design H React + Vite + TypeScript frontend in `web/`, served by `web/server.mjs` (`Dockerfile.web`, `cloudbuild.web.yaml`). Live URL: https://aurelian.cloud.run. Endpoints: `/api/health`, `/api/map/roads.json`, `/api/map/flood.json`, `/api/places/autocomplete`, `/api/places/:placeId`, and auth-protected `POST /api/refresh`.
- GitHub's integration here can't create repositories; the owner creates them.

## Reference docs

- [docs/grader.md](docs/grader.md) — grading weights, checks, overrides, and offer formula (`grader.py`).
- [docs/backtest.md](docs/backtest.md) — backtest results and why rules were kept or dropped.
- [docs/data.md](docs/data.md) — Redfin CSV download quirks.
- [docs/status.md](docs/status.md) — dated results, open items, and published claude.ai page links.
- [docs/design.md](docs/design.md) — chosen UI design (board H; guard rails in `page/h/`).
- [docs/prompts.md](docs/prompts.md) — reusable prompts for Redfin downloads and regrading.
