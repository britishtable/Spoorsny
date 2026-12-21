#!/usr/bin/env bash
# Build the `pois` (landmarks) layer for a region and join it into the trails archive.
# Called by build-trails.sh after Planetiler, which no longer emits landmarks: sorting them
# needs the town rule (a point inside built-up land), which Planetiler's YAML can't express.
#
#   osmium: the candidate landmarks + built-up land + parks -> classify_pois.py -> tippecanoe -> tile-join
#
# Usage: build-pois.sh <region-id>   (reads $WORK/work/trails-planetiler-<region>.pmtiles,
#        writes $WORK/work/trails-<region>.pmtiles and $WORK/work/pois-<region>-drops.txt)
set -euo pipefail
cd "$(dirname "$0")"
REPO_TILES_DIR="$(pwd)"
WORK=${WORK:-$HOME/kaapspoor-tiles}
REGION=${1:?usage: build-pois.sh <region-id>}

REGION_JSON=$(jq -e --arg id "$REGION" '.regions[] | select(.id == $id)' regions.json) \
  || { echo "unknown region: $REGION" >&2; exit 1; }
W=$(jq -r '.bbox.west'  <<<"$REGION_JSON"); S=$(jq -r '.bbox.south' <<<"$REGION_JSON")
E=$(jq -r '.bbox.east'  <<<"$REGION_JSON"); N=$(jq -r '.bbox.north' <<<"$REGION_JSON")

OUT="$WORK/work/pois-$REGION"
mkdir -p "$OUT"

# smart: a park's or suburb's boundary crossing the bbox edge is kept whole, so it still
# assembles into an area (a plain bbox cut lost Table Mountain National Park). smart completes
# only multipolygon relations by default, so boundary relations are named too.
osmium extract --overwrite -s smart -S types=multipolygon,boundary --bbox "$W,$S,$E,$N" "$WORK/downloads/region.osm.pbf" -o "$OUT/region.osm.pbf"
osmium tags-filter --overwrite "$OUT/region.osm.pbf" \
  nwr/tourism=alpine_hut,wilderness_hut,viewpoint,camp_site,picnic_site,information \
  nwr/amenity=shelter,drinking_water,toilets,parking,cafe,restaurant,bbq \
  nwr/natural=spring,cave_entrance,saddle,waterfall \
  nwr/man_made=water_tap,survey_point \
  nwr/mountain_pass=yes \
  nwr/highway=trailhead \
  nwr/historic \
  nwr/ruins=yes \
  nwr/building=ruins,bunker \
  nwr/military=bunker \
  nwr/leisure=firepit \
  nwr/waterway=waterfall \
  nwr/barrier=gate,stile,kissing_gate \
  wr/landuse=residential,commercial,retail,industrial \
  wr/boundary=national_park,protected_area \
  wr/leisure=nature_reserve,garden \
  wr/landuse=forest \
  -o "$OUT/candidates.osm.pbf"
# type and id ride along as @type/@id, for the drops report and to drop a closed way's
# duplicate linestring.
osmium export --overwrite -a type,id -f geojson "$OUT/candidates.osm.pbf" -o "$OUT/candidates.geojson"

python3 classify_pois.py "$OUT/candidates.geojson" "$OUT/pois.geojson" "$WORK/work/pois-$REGION-drops.txt"
echo "Old huts and water no longer drawn as such: $WORK/work/pois-$REGION-drops.txt ($(wc -l < "$WORK/work/pois-$REGION-drops.txt") lines)"

# Never --drop-densest-as-needed: it would silently thin out huts. Each feature's own
# minzoom (written by classify_pois.py) decides where it starts.
tippecanoe --force -o "$OUT/pois.pmtiles" -l pois -Z10 -z14 -r1 \
  --no-feature-limit --no-tile-size-limit "$OUT/pois.geojson"
tile-join --force --no-tile-size-limit -o "$WORK/work/trails-$REGION.pmtiles" \
  "$WORK/work/trails-planetiler-$REGION.pmtiles" "$OUT/pois.pmtiles"
echo "pois joined into trails-$REGION.pmtiles."
