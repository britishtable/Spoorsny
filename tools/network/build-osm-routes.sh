#!/bin/sh
# The inputs build_network.py needs for one region, from the OSM extract and the DEM tiles.
# Runs in WSL (osmium-tool, gdalwarp, python3 with numpy):
#   sh tools/network/build-osm-routes.sh <region> <out-dir>
# Writes to <out-dir>: ways.geojson (OSM ways, for osm legs), dem.npy (the DEM warped to the
# region's bbox), bbox.txt ("W S E N"), tools/network/<region>-osm-routes.json (the region's
# named OSM hiking routes, from osm_relations.py) and tools/network/<region>-osm-paths.json
# (its other named footpaths, from osm_named_paths.py).
set -eu
REGION=$1
OUT=$2
HERE=$(cd "$(dirname "$0")" && pwd)
WORK=${KAAPSPOOR_TILES:-$HOME/kaapspoor-tiles}
mkdir -p "$OUT"

BBOX=$(python3 -c "
import json, sys
r = [x for x in json.load(open('$HERE/../tiles/regions.json'))['regions'] if x['id'] == '$REGION'][0]['bbox']
print(r['west'], r['south'], r['east'], r['north'])")
set -- $BBOX
W=$1 S=$2 E=$3 N=$4
echo "$BBOX" > "$OUT/bbox.txt"

osmium extract --overwrite -s smart -b "$W,$S,$E,$N" "$(WORK=$WORK "$HERE/../tiles/osm-extract.sh" "$REGION")" -o "$OUT/region.osm.pbf"
# The route relations with their member ways and nodes (osmium adds referenced objects).
osmium tags-filter --overwrite "$OUT/region.osm.pbf" r/route=hiking,foot,walking -o "$OUT/rels.osm.pbf"
osmium cat --overwrite -f opl "$OUT/rels.osm.pbf" -o "$OUT/rels.opl"
python3 "$HERE/osm_relations.py" "$OUT/rels.opl" "$W" "$S" "$E" "$N" "$HERE/$REGION-osm-routes.json"

# The named footpaths that are not already one of those routes (osm_named_paths.py): the
# walkable ways with their nodes, and every route relation, bike routes included, without members.
osmium tags-filter --overwrite "$OUT/region.osm.pbf" w/highway=path,footway,steps -o "$OUT/walk.osm.pbf"
osmium cat --overwrite -f opl "$OUT/walk.osm.pbf" -o "$OUT/walk.opl"
osmium tags-filter --overwrite -R "$OUT/region.osm.pbf" r/route -o "$OUT/allrels.osm.pbf"
osmium cat --overwrite -f opl "$OUT/allrels.osm.pbf" -o "$OUT/allrels.opl"
python3 "$HERE/osm_named_paths.py" "$OUT/walk.opl" "$OUT/allrels.opl" "$W" "$S" "$E" "$N" "$HERE/$REGION-osm-paths.json" | tail -1

osmium tags-filter --overwrite "$OUT/region.osm.pbf" w/highway -o "$OUT/highways.osm.pbf"
osmium export --overwrite --add-unique-id=type_id -f geojson "$OUT/highways.osm.pbf" -o "$OUT/ways.geojson"

# The DEM at its own 1 arc-second, cut to the bbox.
gdalwarp -q -overwrite -te "$W" "$S" "$E" "$N" -tr 0.000277777777778 0.000277777777778 -r bilinear \
  -ot Float32 -of ENVI "$WORK"/downloads/Copernicus_DSM_COG_10_*_DEM.tif "$OUT/dem.bin"
python3 -c "
import numpy as np, re
h = open('$OUT/dem.hdr').read()
w = int(re.search(r'samples\s*=\s*(\d+)', h).group(1)); n = int(re.search(r'lines\s*=\s*(\d+)', h).group(1))
np.save('$OUT/dem.npy', np.fromfile('$OUT/dem.bin', dtype='<f4').reshape(n, w))
print('dem', n, 'x', w)"
