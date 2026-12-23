#!/usr/bin/env bash
# Downloads every public input: Zillow's ZIP home values & rents, Freddie Mac 30-yr mortgage rates,
# hazard maps, roads, schools, Census tracts, and optional infrastructure overlays. ~2 minutes.
# Needs these hosts allowed: files.zillowstatic.com, www.freddiemac.com, gis.conservation.ca.gov,
# services.gis.ca.gov, services.arcgis.com, services2.arcgis.com, services3.arcgis.com,
# hazards.fema.gov, nces.ed.gov, tigerweb.geo.census.gov, api.census.gov, and *.amazonaws.com.
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p data geo

fetch_optional() {
  local dest="$1" url="$2" label="$3"
  local tmp="${dest}.tmp"
  if curl -sSfL -o "$tmp" "$url"; then
    mv "$tmp" "$dest"
  else
    rm -f "$tmp"
    echo "fetch_public_data.sh: warning: failed to fetch ${label} (${url}); continuing." >&2
  fi
}

curl -sSfL -o data/zhvi_sfr.csv https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfr_tier_0.33_0.67_sm_sa_month.csv
fetch_optional data/zori.csv https://files.zillowstatic.com/research/public_csvs/zori/Zip_zori_uc_sfrcondomfr_sm_month.csv "Zillow ZORI rents"
python3 tools/fetch_hud_safmr.py || echo "fetch_public_data: fetch_hud_safmr.py skipped" >&2
fetch_optional data/pmms_history.csv https://www.freddiemac.com/pmms/docs/PMMS_history.csv "Freddie Mac PMMS mortgage rates"

T=tools/fetch_arcgis.py; CA=https://services.gis.ca.gov/arcgis/rest/services; DOC=https://gis.conservation.ca.gov/server/rest/services
TSU=https://services2.arcgis.com/zr3KAIbsRSUyARHG/arcgis/rest/services/CA_Tsunami_Hazard_Area/FeatureServer/0
python3 $T $CA/GeoscientificInformation/Liquefaction/MapServer/0 geo/liq0.json
python3 $T $CA/Environment/Fire_Severity_Zones/MapServer/0 geo/fire_sra.json
python3 $T $CA/Environment/Fire_Severity_Zones/MapServer/1 geo/fire_lra.json
python3 $T $DOC/WellSTAR/Wells/MapServer/0 geo/wells.json
python3 $T $TSU geo/tsunami.json
python3 $T https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28 geo/flood.json "SFHA_TF='T' OR FLD_ZONE='X'"
python3 $T https://nces.ed.gov/opengis/rest/services/K12_School_Locations/EDGE_GEOCODE_PUBLICSCH_2223/MapServer/0 geo/schools.json
python3 $T https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Tracts_Blocks/MapServer/0 geo/tracts.json "STATE='06' AND COUNTY='059'"
python3 tools/fetch_census.py
python3 tools/fetch_schools_cde.py || echo "fetch_public_data: fetch_schools_cde.py skipped" >&2
python3 tools/fetch_roads.py
if [ -f tools/fetch_infra.py ]; then python3 tools/fetch_infra.py; fi
