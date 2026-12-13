#!/usr/bin/env bash
# Redfin CSVs in data/redfin/ -> map tags -> grades in out/. Run fetch_public_data.sh first.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 tools/hazards.py && python3 tools/roads.py && python3 grader.py
