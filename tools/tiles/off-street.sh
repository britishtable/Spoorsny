#!/usr/bin/env bash
# A city region's OSM extract with its street footpaths taken out (off_street.py has the rule).
# Usage (WSL): off-street.sh <region-id>
# For a region whose regions.json entry has "paths": "off-street". Cuts the region's box from the
# country extract, finds the footpaths and tracks that are streets, and writes
#   $WORK/work/off-street-<id>/region.osm.pbf   the cut without them (what the region is built from)
#   $WORK/work/off-street-<id>/report.txt       kilometres kept and dropped, by rule
# osm-extract.sh calls this when that file is missing; delete the folder to make it again.
# Needs osmium, jq and the venv python with shapely (clip-archive.sh says how to make the venv).
set -euo pipefail
cd "$(dirname "$0")"
WORK=${WORK:-${KAAPSPOOR_TILES:-$HOME/kaapspoor-tiles}}
REGION=${1:?usage: off-street.sh <region-id>}
PY="$WORK/venv/bin/python"
[ -x "$PY" ] || { echo "off-street.sh needs $PY with shapely (see clip-archive.sh)" >&2; exit 1; }

R=$(jq -e --arg id "$REGION" '.regions[] | select(.id == $id)' regions.json) \
  || { echo "unknown region: $REGION" >&2; exit 1; }
W=$(jq -r '.bbox.west' <<<"$R"); S=$(jq -r '.bbox.south' <<<"$R")
E=$(jq -r '.bbox.east' <<<"$R"); N=$(jq -r '.bbox.north' <<<"$R")
mapfile -t KEEP < <(jq -r '.keepPaths // [] | .[]' <<<"$R")
# Route relations that are not walks to list (a mall's walkway, a timed-run course): left out too.
mapfile -t SKIP < <(jq -r '.skipRelations // [] | .[] | "r\(.)"' <<<"$R")

SRC=$(PATHS_AS_MAPPED=1 ./osm-extract.sh "$REGION")
OUT="$WORK/work/off-street-$REGION"
mkdir -p "$OUT"
osmium extract --overwrite -s smart -b "$W,$S,$E,$N" "$SRC" -o "$OUT/box.osm.pbf"

cut_export() { # <name> <filter...>
  local name=$1; shift
  osmium tags-filter --overwrite "$OUT/box.osm.pbf" "$@" -o "$OUT/$name.osm.pbf"
  osmium export --overwrite -a type,id -f geojsonseq -x print_record_separator=false \
    "$OUT/$name.osm.pbf" -o "$OUT/$name.geojsonseq" 2>/dev/null
}
cut_export walk w/highway=path,footway,steps,track,bridleway
cut_export green wr/boundary=protected_area,national_park wr/leisure=nature_reserve,park,garden \
  wr/natural=wood,scrub,grassland,heath,wetland,beach,sand wr/landuse=forest
cut_export buildings wr/building
cut_export roads w/highway=motorway,trunk,primary,secondary,tertiary,residential,unclassified,service,living_street

"$PY" off_street.py "$OUT" "$OUT/drop-ids.txt" "$OUT/report.txt" "${KEEP[@]}" >&2
printf '%s\n' "${SKIP[@]}" >> "$OUT/drop-ids.txt"
osmium removeid --overwrite -i "$OUT/drop-ids.txt" "$OUT/box.osm.pbf" -o "$OUT/region.osm.pbf"
echo "$OUT/region.osm.pbf"
