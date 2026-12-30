#!/usr/bin/env bash
# Build terrain-<region>.pmtiles: Mapbox Terrain-RGB PNG tiles, z8-12, for
# MapLibre's 3D terrain. Reuses the dem-<region>.tif build-contours.sh clipped.
# Heights are resampled as heights, for every zoom, and encoded last; check-terrain.py then holds
# the archive to them, and a wrong one is not copied into the app.
# Prerequisites: gdal with Python bindings, numpy, the pmtiles CLI.
set -euo pipefail
cd "$(dirname "$0")"
REPO_TILES_DIR="$(pwd)"
REGION=${1:?usage: build-terrain.sh <region-id>   (see regions.json)}
jq -e --arg id "$REGION" '.regions[] | select(.id == $id)' regions.json >/dev/null \
  || { echo "unknown region: $REGION" >&2; exit 1; }

WORK=${WORK:-$HOME/kaapspoor-tiles}
DEM="$WORK/work/dem-$REGION.tif"
[ -f "$DEM" ] || { echo "missing $DEM — run ./build-contours.sh $REGION first" >&2; exit 1; }
command -v pmtiles >/dev/null || { echo "pmtiles CLI not found" >&2; exit 1; }
T="$WORK/work/terrain-$REGION"
rm -f "$T".*

echo "==> warping"
# The deepest zoom's own cells, in metres. -tap lays the raster on them exactly (the tile grid's
# corner is a whole number of cells from 0,0 at every zoom), so tiling below moves nothing.
cell() { python3 -c "print(repr(156543.03392804097 / 2**$1))"; }
MAXZOOM=12
MINZOOM=8
# XSCALE/YSCALE 1: the height at the middle of the cell, not an average about it.
gdalwarp -q -t_srs EPSG:3857 -tap -tr "$(cell $MAXZOOM)" "$(cell $MAXZOOM)" -r bilinear -et 0 \
  -wo XSCALE=1 -wo YSCALE=1 -dstnodata -9999 -ot Float32 "$DEM" "$T.3857.tif"

# Every zoom is made from real heights and encoded last. Terrain-RGB spreads a height over three
# bytes, so an average of encoded cells is not a height: the MBTiles driver blends them whenever it
# resamples (-r does not reach it, only -co RESAMPLING does), and so does gdaladdo.
for z in $(seq $MAXZOOM -1 $MINZOOM); do
  echo "==> zoom $z"
  if [ "$z" = "$MAXZOOM" ]; then H="$T.3857.tif"; else
    H="$T.z$z.tif"
    gdalwarp -q -tap -tr "$(cell "$z")" "$(cell "$z")" -r average -et 0 "$T.3857.tif" "$H"
  fi
  python3 -I "$REPO_TILES_DIR/terrain-rgb.py" "$H" "$T.z$z.rgb.tif"
  gdal_translate -q -of MBTiles -co TILE_FORMAT=PNG -co ZOOM_LEVEL_STRATEGY=AUTO -co RESAMPLING=NEAREST \
    -co NAME="terrain-$REGION" "$T.z$z.rgb.tif" "$T.z$z.mbtiles"
done
# One file with every zoom: the deepest one's, given the others' tiles.
mv "$T.z$MAXZOOM.mbtiles" "$T.mbtiles"
python3 -I - "$T" $MINZOOM $MAXZOOM <<'PY'
import sqlite3, sys
t, low, top = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
db = sqlite3.connect(f'{t}.mbtiles', isolation_level=None)
for z in range(low, top):
    db.execute('ATTACH ? AS o', (f'{t}.z{z}.mbtiles',))
    db.execute('INSERT INTO tiles (zoom_level, tile_column, tile_row, tile_data) '
               'SELECT zoom_level, tile_column, tile_row, tile_data FROM o.tiles')
    db.execute('DETACH o')
db.execute("UPDATE metadata SET value = ? WHERE name = 'minzoom'", (str(low),))
zooms = [z for (z,) in db.execute('SELECT DISTINCT zoom_level FROM tiles ORDER BY 1')]
if zooms != list(range(low, top + 1)):
    sys.exit(f'the tiles are of zooms {zooms}')
PY
rm -f "$T".z*
pmtiles convert "$T.mbtiles" "$T.pmtiles"
echo "==> checking against the heights"
python3 -I "$REPO_TILES_DIR/check-terrain.py" "$REGION"
cp "$T.pmtiles" "$REPO_TILES_DIR/../../app/static/tiles/terrain-$REGION.pmtiles"
echo "terrain-$REGION.pmtiles built."
pmtiles show "$T.pmtiles" | grep -E "zoom|bounds"
ls -lh "$REPO_TILES_DIR/../../app/static/tiles/terrain-$REGION.pmtiles"
