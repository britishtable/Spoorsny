#!/usr/bin/env bash
# Prints the path of the OSM extract a region is built from, making it first if needed.
# Usage: osm-extract.sh <region-id>   (called by build-trails.sh, build-pois.sh, build-parks.sh
#        and tools/network/build-osm-routes.sh)
#
# A region's `extract` in regions.json is "za" (the default) or "za+ls":
# - za: Geofabrik's South Africa, $WORK/downloads/$OSM_ZA (default region.osm.pbf).
# - za+ls: South Africa merged with Lesotho, for the Drakensberg, whose summits and pass tops are
#   in Lesotho. The two must be of the same day: they share their border nodes, and Planetiler
#   refuses extracts of different dates ("Nodes must be sorted"). build-backdrop.sh fetches such a
#   pair (backdrop-za.osm.pbf, backdrop-ls.osm.pbf); this merges them once into za-ls.osm.pbf.
#   Run it once before building two za+ls regions side by side, so they do not both merge.
set -euo pipefail
cd "$(dirname "$0")"
WORK=${WORK:-${KAAPSPOOR_TILES:-$HOME/kaapspoor-tiles}}
REGION=${1:?usage: osm-extract.sh <region-id>}

# OSM_PBF overrides everything for one run: a cut of the region made once, so the four osmium
# and Planetiler passes of a build do not each read the whole country (and side-by-side builds
# do not run out of memory doing so).
if [ -n "${OSM_PBF:-}" ]; then echo "$OSM_PBF"; exit 0; fi

# A city region ("paths": "off-street" in regions.json) is built from a cut of its own box with
# the street footpaths taken out (off-street.sh, made once and kept). PATHS_AS_MAPPED=1 asks for
# the country file instead: off-street.sh itself, and count-osm.sh's step 0.
if [ -z "${PATHS_AS_MAPPED:-}" ] && \
   [ "$(jq -r --arg id "$REGION" '.regions[] | select(.id == $id) | .paths // ""' regions.json)" = "off-street" ]; then
  CUT="$WORK/work/off-street-$REGION/region.osm.pbf"
  [ -s "$CUT" ] || ./off-street.sh "$REGION" >/dev/null
  echo "$CUT"; exit 0
fi

EXTRACT=$(jq -er --arg id "$REGION" '.regions[] | select(.id == $id) | .extract // "za"' regions.json) \
  || { echo "unknown region: $REGION" >&2; exit 1; }

case "$EXTRACT" in
  za)
    echo "$WORK/downloads/${OSM_ZA:-region.osm.pbf}"
    ;;
  za+ls)
    OUT="$WORK/downloads/za-ls.osm.pbf"
    if [ ! -s "$OUT" ]; then
      ZA="$WORK/downloads/backdrop-za.osm.pbf"; LS="$WORK/downloads/backdrop-ls.osm.pbf"
      [ -s "$ZA" ] && [ -s "$LS" ] \
        || { echo "za+ls needs $ZA and $LS of the same day (run build-backdrop.sh)" >&2; exit 1; }
      DZA=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$ZA" | cut -c1-10)
      DLS=$(osmium fileinfo -g header.option.osmosis_replication_timestamp "$LS" | cut -c1-10)
      [ "$DZA" = "$DLS" ] \
        || { echo "South Africa ($DZA) and Lesotho ($DLS) extracts are not of the same day" >&2; exit 1; }
      osmium merge --overwrite -o "$OUT" "$ZA" "$LS" >&2
    fi
    echo "$OUT"
    ;;
  *)
    echo "region $REGION: unknown extract '$EXTRACT' (za or za+ls)" >&2; exit 1
    ;;
esac
