#!/bin/sh
# Rohdaten (osm_fetch.py, dann osm_outlines.py) → data/osm. Aufruf: tools/build_data.sh <Rohdaten-Ordner>
set -e
cd "$(dirname "$0")/.."
RAW="$1"; N=$(ls "$RAW"/env_*.json | wc -l | tr -d ' ')
rm -rf data/osm && mkdir -p data/osm
cat > "$RAW/args.js" <<X
globalThis.ARGS = ["$RAW", "$PWD/data/osm", "$(date +%F)", "$N"];
X
JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
"$JSC" "$RAW/args.js" -m tools/osm_build.js
