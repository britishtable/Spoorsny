#!/usr/bin/env bash
# Step 0 for a new region: what OpenStreetMap has in a box, before anything is built.
# Usage (WSL): count-osm.sh <id> <W> <S> <E> <N> [extract.osm.pbf]
#   The extract defaults to $WORK/downloads/backdrop-za.osm.pbf (the one the newer regions are
#   built from); pass za-ls.osm.pbf for a box that reaches Lesotho.
# Prints: kilometres and counts of highway=path|footway|steps (and how many are named), every
# route=hiking|foot|walking relation, peaks (named, with ele, the highest), huts and hut-like
# shelters, and every named park, reserve or forest with its hectares, the kilometres of walkable
# ways inside it, and whether the box cuts it.
# Needs osmium and python3. Writes its cut to $WORK/work/count-<id>/ and leaves it there.
set -euo pipefail
WORK=${WORK:-${KAAPSPOOR_TILES:-$HOME/kaapspoor-tiles}}
ID=${1:?usage: count-osm.sh <id> <W> <S> <E> <N> [extract]}
W=${2:?}; S=${3:?}; E=${4:?}; N=${5:?}
PBF=${6:-$WORK/downloads/backdrop-za.osm.pbf}
OUT="$WORK/work/count-$ID"
mkdir -p "$OUT"

echo "== $ID  $W,$S,$E,$N  from $(basename "$PBF") ($(osmium fileinfo -g header.option.osmosis_replication_timestamp "$PBF" | cut -c1-10))"
osmium extract --overwrite -s smart -S types=multipolygon,boundary,route -b "$W,$S,$E,$N" "$PBF" -o "$OUT/box.osm.pbf"

cut_export() { # <name> <filter...>
  local name=$1; shift
  osmium tags-filter --overwrite "$OUT/box.osm.pbf" "$@" -o "$OUT/$name.osm.pbf"
  osmium export --overwrite -a type,id -f geojsonseq -x print_record_separator=false "$OUT/$name.osm.pbf" -o "$OUT/$name.geojsonseq"
}
cut_export walk w/highway=path,footway,steps
cut_export peaks n/natural=peak
cut_export huts nwr/tourism=alpine_hut,wilderness_hut nwr/amenity=shelter
cut_export parks wr/boundary=protected_area,national_park wr/leisure=nature_reserve wr/landuse=forest
osmium tags-filter --overwrite -R "$OUT/box.osm.pbf" r/route=hiking,foot,walking -o "$OUT/rels.osm.pbf"
osmium cat --overwrite -f opl "$OUT/rels.osm.pbf" -o "$OUT/rels.opl"

python3 - "$OUT" "$W" "$S" "$E" "$N" <<'PY'
import json, math, re, sys
out, W, S, E, N = sys.argv[1], *map(float, sys.argv[2:6])

def feats(name):
    with open(f"{out}/{name}.geojsonseq", encoding="utf-8") as f:
        return [json.loads(line) for line in f if line.strip()]

def inside(p):
    return W <= p[0] <= E and S <= p[1] <= N

def km(line):
    """Length of the part of a line whose segment midpoints are in the box."""
    t = 0.0
    for a, b in zip(line, line[1:]):
        if not inside(((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)):
            continue
        x = math.radians(b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
        y = math.radians(b[1] - a[1])
        t += 6371.0088 * math.hypot(x, y)
    return t

def lines(g):
    if g["type"] == "LineString": return [g["coordinates"]]
    if g["type"] == "MultiLineString": return g["coordinates"]
    if g["type"] == "Polygon": return g["coordinates"][:1]
    if g["type"] == "MultiPolygon": return [p[0] for p in g["coordinates"]]
    return []

tot = {}
for f in feats("walk"):
    p = f["properties"]; h = p.get("highway")
    d = sum(km(l) for l in lines(f["geometry"]))
    if d == 0: continue
    t = tot.setdefault(h, [0, 0.0, 0, 0.0])
    t[0] += 1; t[1] += d
    if p.get("name"): t[2] += 1; t[3] += d
print("Walkable ways (inside the box):")
for h in ("path", "footway", "steps"):
    n, d, nn, nd = tot.get(h, [0, 0.0, 0, 0.0])
    print(f"  {h:8s} {n:5d} ways {d:8.1f} km   named {nn:4d} ways {nd:7.1f} km")

print("Hiking relations (route=hiking|foot|walking):")
with open(f"{out}/rels.opl", encoding="utf-8") as f:
    for line in f:
        if not line.startswith("r"): continue
        rid = line.split(" ", 1)[0][1:]
        tags = dict(kv.split("=", 1) for kv in re.search(r" T(\S*)", line).group(1).split(",") if "=" in kv)
        ways = len(re.findall(r"w\d+@", re.search(r" M(\S*)", line).group(1)))
        dec = lambda s: re.sub(r"%([0-9a-f]+)%", lambda m: chr(int(m.group(1), 16)), s)
        print(f"  relation/{rid}  {dec(tags.get('name', '(unnamed)'))}  [{tags.get('route')}, {ways} ways, network={tags.get('network', '-')}, operator={dec(tags.get('operator', '-'))}]")

pk = [f for f in feats("peaks") if inside(f["geometry"]["coordinates"])]
named = [f for f in pk if f["properties"].get("name")]
def ele(f):
    try: return float(str(f["properties"].get("ele", "")).replace("m", "").strip())
    except ValueError: return None
with_ele = [f for f in pk if ele(f) is not None]
print(f"Peaks: {len(pk)}, named {len(named)}, with ele {len(with_ele)}")
for f in sorted(with_ele, key=ele, reverse=True)[:12]:
    c = f["geometry"]["coordinates"]
    print(f"  {ele(f):6.0f} m  {f['properties'].get('name', '(unnamed)')}  ({c[0]:.4f}, {c[1]:.4f})")

def centre(g):
    if g["type"] == "Point": return g["coordinates"]
    pts = [p for l in lines(g) for p in l]
    return [sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)]
print("Huts and hut-like shelters:")
seen = set()
for f in feats("huts"):
    p = f["properties"]; c = centre(f["geometry"])
    key = (p["@type"], p["@id"])
    if not inside(c) or key in seen: continue
    seen.add(key)
    if p.get("amenity") == "shelter" and p.get("tourism") not in ("alpine_hut", "wilderness_hut") \
            and p.get("shelter_type") not in ("basic_hut", "lean_to"):
        continue
    kind = p.get("tourism") or f"shelter/{p.get('shelter_type')}"
    print(f"  {p['@type']}/{p['@id']}  {p.get('name', '(unnamed)')}  [{kind}]  ({c[0]:.4f}, {c[1]:.4f})")

def ring_ha(r):
    lat = math.radians(sum(p[1] for p in r) / len(r))
    a = 0.0
    for p, q in zip(r, r[1:]):
        a += (p[0] * q[1] - q[0] * p[1])
    return abs(a) / 2 * (111.32 ** 2) * math.cos(lat) * 100
def in_ring(pt, r):
    x, y = pt; hit = False
    for (x1, y1), (x2, y2) in zip(r, r[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit
def walk_km_in(rings):
    """Kilometres of path, footway and steps whose segment midpoints are in the outline and the box."""
    t = 0.0
    for f in walk:
        for l in lines(f["geometry"]):
            for a, b in zip(l, l[1:]):
                m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                if inside(m) and any(in_ring(m, r) for r in rings):
                    t += km([a, b])
    return t
walk = feats("walk")
print("Named parks, reserves and forests (hectares of the whole outline; km of walkable ways inside it and the box; CUT = crosses the box edge):")
rows = []
for f in feats("parks"):
    p = f["properties"]; g = f["geometry"]
    if not p.get("name") or g["type"] not in ("Polygon", "MultiPolygon"): continue
    rings = lines(g)
    pts = [q for r in rings for q in r]
    bw, bs, be, bn = min(q[0] for q in pts), min(q[1] for q in pts), max(q[0] for q in pts), max(q[1] for q in pts)
    if be < W or bw > E or bn < S or bs > N: continue
    cut = bw < W or be > E or bs < S or bn > N
    kind = p.get("boundary") or p.get("leisure") or p.get("landuse")
    rows.append((sum(ring_ha(r) for r in rings), f"  {p['@type']}/{p['@id']}  {p['name']}  [{kind}, class {p.get('protect_class', '-')}, access {p.get('access', '-')}]  bbox {bw:.3f},{bs:.3f},{be:.3f},{bn:.3f}{'  CUT' if cut else ''}  walk {walk_km_in(rings):.1f} km"))
for ha, row in sorted(rows, reverse=True):
    print(f"{row}  {ha:,.0f} ha")
PY
