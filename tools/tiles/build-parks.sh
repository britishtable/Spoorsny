#!/usr/bin/env bash
# Build the `parks` and `parks_label` layers (named places: national parks, reserves, botanical
# gardens, parks, forests) for a region and join them into the trails archive. Called by
# build-trails.sh after build-pois.sh: which areas count needs their size and a label point,
# which Planetiler's YAML can't express.
#
#   osmium: the candidate areas -> classify_parks.py -> tippecanoe -> tile-join
#
# Meant to be run from build-trails.sh: on its own it neither clips the archive to the
# region's box nor copies it into the app.
#
# Usage: build-parks.sh <region-id>   (adds the layers to $WORK/work/trails-<region>.pmtiles)
set -euo pipefail
cd "$(dirname "$0")"
WORK=${WORK:-$HOME/kaapspoor-tiles}
REGION=${1:?usage: build-parks.sh <region-id>}

REGION_JSON=$(jq -e --arg id "$REGION" '.regions[] | select(.id == $id)' regions.json) \
  || { echo "unknown region: $REGION" >&2; exit 1; }
W=$(jq -r '.bbox.west'  <<<"$REGION_JSON"); S=$(jq -r '.bbox.south' <<<"$REGION_JSON")
E=$(jq -r '.bbox.east'  <<<"$REGION_JSON"); N=$(jq -r '.bbox.north' <<<"$REGION_JSON")

OUT="$WORK/work/parks-$REGION"
mkdir -p "$OUT"

# smart: an area crossing the bbox edge is kept whole, so it still assembles and its size
# is its real size. By default smart completes only multipolygon relations; parks are often
# type=boundary, so both are named. clip-archive.sh cuts the finished tiles at the box.
osmium extract --overwrite -s smart -S types=multipolygon,boundary --bbox "$W,$S,$E,$N" "$WORK/downloads/region.osm.pbf" -o "$OUT/region.osm.pbf"
osmium tags-filter --overwrite "$OUT/region.osm.pbf" \
  nwr/boundary=national_park,protected_area \
  wr/leisure=nature_reserve,garden,park \
  wr/landuse=forest \
  -o "$OUT/candidates.osm.pbf"
osmium export --overwrite -a type,id -f geojsonseq "$OUT/candidates.osm.pbf" -o "$OUT/candidates.geojsonseq"

python3 classify_parks.py "$OUT/candidates.geojsonseq" "$OUT/parks.geojson" "$OUT/parks_label.geojson"

tippecanoe --force -o "$OUT/parks.pmtiles" -l parks -Z8 -z14 --simplification=4 "$OUT/parks.geojson"
# Every name is kept (-r1, no limits): each label's own lz decides where it starts.
tippecanoe --force -o "$OUT/parks_label.pmtiles" -l parks_label -Z8 -z14 -r1 \
  --no-feature-limit --no-tile-size-limit "$OUT/parks_label.geojson"

# tile-join can't write over its input. -L drops layers left by an earlier run of this
# script, which would otherwise be doubled.
ARCHIVE="$WORK/work/trails-$REGION.pmtiles"
tile-join --force --no-tile-size-limit -L parks -L parks_label -o "$OUT/base.pmtiles" "$ARCHIVE"
tile-join --force --no-tile-size-limit -o "$ARCHIVE" \
  "$OUT/base.pmtiles" "$OUT/parks.pmtiles" "$OUT/parks_label.pmtiles"
echo "parks joined into trails-$REGION.pmtiles."
