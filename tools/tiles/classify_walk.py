"""Step 0 for a city box: where are the walkable ways? Reserves, green ground, or streets.

Usage (WSL, after count-osm.sh <id> W S E N has left its cut in $WORK/work/count-<id>):
  D=~/kaapspoor-tiles/work/count-<id>; cd $D
  osmium tags-filter --overwrite box.osm.pbf wr/natural=wood,scrub,heath,grassland,beach,sand,dune,wetland,shrubbery \
      wr/landuse=forest,meadow,grass,recreation_ground wr/leisure=park,nature_reserve,garden -o green.osm.pbf
  osmium export --overwrite -f geojsonseq -x print_record_separator=false green.osm.pbf -o green.geojsonseq
  osmium tags-filter --overwrite box.osm.pbf wr/landuse=residential,commercial,retail,industrial,education,military,railway,construction \
      wr/amenity=university,school,college,hospital wr/leisure=golf_course,pitch,sports_centre,stadium -o built.osm.pbf
  osmium export --overwrite -f geojsonseq -x print_record_separator=false built.osm.pbf -o built.geojsonseq
  python3 classify_walk.py $D W S E N

Each segment of highway=path|footway|steps (by its midpoint) goes to the first class that fits:
  1 tagged pavement (footway=sidewalk|crossing|traffic_island|access_aisle, or a footway with crossing=*)
  2 inside a named reserve or protected outline of under 5,000 ha (count-osm.sh's parks cut)
  3 inside other green or open ground (the green cut)
  4 inside built ground (the built cut)
  5 none of those
Prints kilometres per class and kind, per reserve, per named way, and where the unreserved paths
are by 0.05 degree cell. Pure Python: slow (minutes) on a city box, and that is fine for a count.
"""
import json, math, sys
d, W, S, E, N = sys.argv[1], *map(float, sys.argv[2:6])

def feats(name):
    with open(f"{d}/{name}.geojsonseq", encoding="utf-8") as f:
        return [json.loads(l) for l in f if l.strip()]

def rings(g):
    if g["type"] == "Polygon": return [g["coordinates"]]
    if g["type"] == "MultiPolygon": return g["coordinates"]
    return []

def in_ring(x, y, r):
    hit = False
    for (x1, y1), (x2, y2) in zip(r, r[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            hit = not hit
    return hit

class Poly:
    def __init__(self, f):
        self.p = f["properties"]; self.polys = rings(f["geometry"])
        pts = [q for poly in self.polys for q in poly[0]]
        self.bb = (min(q[0] for q in pts), min(q[1] for q in pts), max(q[0] for q in pts), max(q[1] for q in pts))
        lat = math.radians((self.bb[1] + self.bb[3]) / 2)
        self.ha = 0.0
        for poly in self.polys:
            for i, r in enumerate(poly):
                a = sum(p[0] * q[1] - q[0] * p[1] for p, q in zip(r, r[1:]))
                self.ha += (1 if i == 0 else -1) * abs(a) / 2 * 111.32 ** 2 * math.cos(lat) * 100
    def has(self, x, y):
        b = self.bb
        if not (b[0] <= x <= b[2] and b[1] <= y <= b[3]): return False
        for poly in self.polys:
            if in_ring(x, y, poly[0]) and not any(in_ring(x, y, h) for h in poly[1:]):
                return True
        return False

def polys(name, keep=lambda p: True):
    return [Poly(f) for f in feats(name) if f["geometry"]["type"] in ("Polygon", "MultiPolygon") and keep(f["properties"])]

reserves = [p for p in polys("parks", lambda p: p.get("name") and p.get("landuse") != "forest") if p.ha < 5000]
green = polys("green")
built = polys("built")

def seg_km(a, b):
    x = math.radians(b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
    return 6371.0088 * math.hypot(x, math.radians(b[1] - a[1]))

nm = {}; grid = {}
tot = {}      # (class, highway) -> km
byres = {}    # reserve name -> km
named = {}    # class -> km of named
for f in feats("walk"):
    p = f["properties"]; g = f["geometry"]
    ls = [g["coordinates"]] if g["type"] == "LineString" else g["coordinates"][:1] if g["type"] == "Polygon" else [q[0] for q in g["coordinates"]] if g["type"] == "MultiPolygon" else []
    pave = p.get("footway") in ("sidewalk", "crossing", "traffic_island", "access_aisle") or (p.get("highway") == "footway" and p.get("crossing"))
    for l in ls:
        for a, b in zip(l, l[1:]):
            x, y = (a[0] + b[0]) / 2, (a[1] + b[1]) / 2
            if not (W <= x <= E and S <= y <= N): continue
            k = seg_km(a, b)
            if pave: c = "1 pavement (tagged)"
            else:
                r = next((r for r in reserves if r.has(x, y)), None)
                if r:
                    c = "2 named reserve"; byres[r.p["name"]] = byres.get(r.p["name"], 0) + k
                elif any(q.has(x, y) for q in green): c = "3 other green/open ground"
                elif any(q.has(x, y) for q in built): c = "4 built ground"
                else: c = "5 unclassified ground"
            if p.get("name"): nm.setdefault(p["name"], {}); nm[p["name"]][c[0]] = nm[p["name"]].get(c[0], 0) + k
            if c[0] in "35" and p["highway"] == "path":
                key = (round(x * 20) / 20, round(y * 20) / 20); grid[key] = grid.get(key, 0) + k
            tot[(c, p["highway"])] = tot.get((c, p["highway"]), 0) + k
            if p.get("name"): named[c] = named.get(c, 0) + k

classes = sorted({c for c, _ in tot})
print(f"{'class':30s} {'path':>8s} {'footway':>8s} {'steps':>8s} {'all':>8s} {'named':>8s}")
for c in classes:
    v = [tot.get((c, h), 0) for h in ("path", "footway", "steps")]
    print(f"{c:30s} {v[0]:8.1f} {v[1]:8.1f} {v[2]:8.1f} {sum(v):8.1f} {named.get(c, 0):8.1f}")
v = [sum(tot.get((c, h), 0) for c in classes) for h in ("path", "footway", "steps")]
print(f"{'total':30s} {v[0]:8.1f} {v[1]:8.1f} {v[2]:8.1f} {sum(v):8.1f} {sum(named.values()):8.1f}")
print("By reserve:")
for n, k in sorted(byres.items(), key=lambda t: -t[1]):
    print(f"  {k:6.1f} km  {n}")

print("Named ways (km by class digit):")
for n, v in sorted(nm.items(), key=lambda t: -sum(t[1].values())):
    print(f"  {sum(v.values()):5.1f}  {n}  " + " ".join(f"{c}:{k:.1f}" for c, k in sorted(v.items())))
print("Unreserved paths (highway=path, classes 3 and 5) by 0.05 degree cell:")
for (x, y), k in sorted(grid.items(), key=lambda t: -t[1])[:40]:
    print(f"  {k:5.1f} km  {x:.2f}, {y:.2f}")
