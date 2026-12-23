#!/usr/bin/env bash
# Fail the build if an archive does not carry exactly the layers style.ts expects.
# planetiler exits 0 even when it silently falls back to a different profile, so
# size alone cannot tell a good build from a wrong one.
#
# Usage: verify-layers.sh <region-id> [trails|contours|all]
#        verify-layers.sh backdrop
#   trails / contours  — check just that archive. Each build script uses this, so
#                        building one archive does not fail on the other not
#                        existing yet (a fresh checkout has neither).
#   all (default)      — check both; the full-pipeline gate, where both must exist.
set -euo pipefail
cd "$(dirname "$0")"

TILES=../../app/static/tiles
REGION=${1:?usage: verify-layers.sh <region-id> [trails|contours|all]}
target=${2:-all}
fail=0

check() {
  local archive=$1; shift
  local expected=("$@")
  if [ ! -f "$archive" ]; then
    echo "MISSING: $archive" >&2; fail=1; return
  fi
  # tippecanoe-decode prints one JSON object per tile; each feature collection
  # inside a tile carries its layer name as a "layer" property value, e.g.
  # { "layer": "paths", "version": 2, "extent": 4096 } — not as an object key
  # (adapted from the brief's key-based grep, which found nothing against this
  # tippecanoe version's actual output shape; see the report for detail).
  local found
  found=$(tippecanoe-decode "$archive" 2>/dev/null \
    | grep -o '"layer": *"[a-z_]*"' \
    | grep -o '"[a-z_]*"$' | tr -d '"' | sort -u | tr '\n' ' ')
  echo "$(basename "$archive") layers: ${found:-<none>}"
  for want in "${expected[@]}"; do
    case " $found " in
      *" $want "*) ;;
      *) echo "  MISSING LAYER: $want" >&2; fail=1 ;;
    esac
  done
}

# The country backdrop is one archive for the whole country, not a region's:
#   verify-layers.sh backdrop
if [ "$REGION" = backdrop ]; then
  check "$TILES/backdrop-za.pmtiles" ocean countries provinces water rivers roads places parks
  maxzoom=$(pmtiles show "$TILES/backdrop-za.pmtiles" 2>/dev/null | sed -n 's/^max zoom: *//p' || true)
  if [ "$maxzoom" = 9 ]; then
    echo "backdrop stops at zoom 9."
  else
    echo "  WRONG MAX ZOOM: ${maxzoom:-<none>}, want 9" >&2; fail=1
  fi
  [ "$fail" -eq 0 ] || { echo "Layer verification FAILED." >&2; exit 1; }
  echo "Layer verification passed."
  exit 0
fi

if [ "$target" = all ] || [ "$target" = trails ]; then
  check "$TILES/trails-$REGION.pmtiles" paths roads water peaks landcover places pois waterways parks parks_label
  # The landmarks are joined in by build-pois.sh: a join that lost them, or a classifier
  # that kept nothing, would still pass the layer-name check, so look for landmark kinds by
  # value. Not every region has a hut or a trailhead in OSM (Amathole has no trailhead), so
  # what is required is at least two of the landmark kinds; the parks layer's kinds do not count.
  KINDS=$(set +o pipefail; tippecanoe-decode "$TILES/trails-$REGION.pmtiles" 2>/dev/null \
    | grep -o '"kind": *"[a-z_]*"' | sed 's/.*"\([a-z_]*\)"$/\1/' | sort -u \
    | grep -v -x -E 'national_park|reserve|garden|park|forest' | tr '\n' ' ')
  if [ "$(wc -w <<<"$KINDS")" -ge 2 ]; then
    echo "pois carry kinds: $KINDS"
  else
    echo "  MISSING: fewer than two landmark kinds in pois ($KINDS)" >&2; fail=1
  fi
fi

# Nothing may lie outside the region's own box: the app draws each region on the country
# backdrop with no mask to hide an overflow. The lowest-zoom tile is the test, since a tile
# there covers the most ground. 0.001 degrees allows for the tile grid's rounding there...
# at zoom 0 one tile unit is 0.09 degrees, so the allowance is one unit of the tile checked.
within_box() {
  local archive=$1
  local box
  box=$(jq -r --arg id "$REGION" '.regions[] | select(.id == $id) | .bbox | "\(.west) \(.south) \(.east) \(.north)"' regions.json)
  local z
  z=$(pmtiles show "$archive" 2>/dev/null | sed -n 's/^min zoom: *//p' || true)
  if (set +o pipefail; tippecanoe-decode -z "${z:-0}" -Z "${z:-0}" "$archive" 2>/dev/null | python3 -c '
import json, sys
west, south, east, north, zoom = (float(v) for v in sys.argv[1:6])
slack = max(0.001, 360.0 / 2 ** zoom / 4096 * 2)
worst = 0.0
def walk(c):
    global worst
    if isinstance(c[0], (int, float)):
        worst = max(worst, west - c[0], c[0] - east, south - c[1], c[1] - north)
    else:
        for part in c:
            walk(part)
def features(node):
    for f in node.get("features", []):
        if f.get("type") == "FeatureCollection":
            yield from features(f)
        elif f.get("geometry"):
            yield f
for f in features(json.load(sys.stdin)):
    walk(f["geometry"]["coordinates"])
print(f"  furthest outside the box: {max(worst, 0):.4f} degrees (allowed {slack:.4f})")
sys.exit(1 if worst > slack else 0)
' $box "${z:-0}"); then
    echo "$(basename "$archive") ends at the region box."
  else
    echo "  OVERFLOW: $(basename "$archive") carries features past the region box" >&2; fail=1
  fi
}
if [ "$target" = all ] || [ "$target" = trails ]; then within_box "$TILES/trails-$REGION.pmtiles"; fi
if [ "$target" = all ] || [ "$target" = contours ]; then within_box "$TILES/contours-$REGION.pmtiles"; fi

if [ "$target" = all ] || [ "$target" = contours ]; then
  check "$TILES/contours-$REGION.pmtiles" contours
  # style.ts weights the indexed 100 m lines on ele, so it must be present.
  # grep -q exits as soon as it matches, which raises SIGPIPE upstream; under the
  # outer `set -o pipefail` that became a false failure, so drop pipefail for
  # just this check. A genuinely absent "ele" still fails: grep's own exit 1 is
  # then the subshell's status, with nothing left to mask it.
  if (set +o pipefail; tippecanoe-decode "$TILES/contours-$REGION.pmtiles" 2>/dev/null | grep -q '"ele"'); then
    echo "contours carry an ele attribute."
  else
    echo "  MISSING ATTRIBUTE: ele on contours" >&2; fail=1
  fi
fi

[ "$fail" -eq 0 ] || { echo "Layer verification FAILED." >&2; exit 1; }
echo "Layer verification passed."
