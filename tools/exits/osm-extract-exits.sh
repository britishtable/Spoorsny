#!/usr/bin/env bash
# The OpenStreetMap features find_map_exits.py needs for one region. Runs in WSL (osmium-tool):
#   bash tools/exits/osm-extract-exits.sh <region> <out-dir>
# Writes <out-dir>/<region>.geojsonl: every road and path, car park, trailhead and hut in the
# region's box, one feature a line. Reads the same extract the region's map is built from.
set -euo pipefail
REGION=$1
OUT=$2
HERE=$(cd "$(dirname "$0")" && pwd)
mkdir -p "$OUT"
BBOX=$(jq -er --arg id "$REGION" '.regions[] | select(.id == $id) | .bbox | "\(.west),\(.south),\(.east),\(.north)"' "$HERE/../tiles/regions.json")
osmium extract --overwrite -s complete_ways -b "$BBOX" "$("$HERE/../tiles/osm-extract.sh" "$REGION")" -o "$OUT/$REGION.osm.pbf"
osmium tags-filter --overwrite "$OUT/$REGION.osm.pbf" w/highway nwr/amenity=parking,shelter n/highway=trailhead nwr/tourism=alpine_hut,wilderness_hut -o "$OUT/$REGION-f.osm.pbf"
osmium export --overwrite --add-unique-id=type_id -f geojsonseq -x print_record_separator=false "$OUT/$REGION-f.osm.pbf" -o "$OUT/$REGION.geojsonl"
