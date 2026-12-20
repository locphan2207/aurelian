#!/usr/bin/env bash
# Downloads every public input: Zillow's ZIP home values, hazard maps, roads, schools, and Census tracts. ~2 minutes.
# Needs these hosts allowed: files.zillowstatic.com, gis.conservation.ca.gov, services.gis.ca.gov,
# services2.arcgis.com, hazards.fema.gov, nces.ed.gov, tigerweb.geo.census.gov, api.census.gov, and *.amazonaws.com.
set -euo pipefail
cd "$(dirname "$0")/.."; mkdir -p data geo
curl -sSfL -o data/zhvi_sfr.csv https://files.zillowstatic.com/research/public_csvs/zhvi/Zip_zhvi_uc_sfr_tier_0.33_0.67_sm_sa_month.csv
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
python3 tools/fetch_roads.py
