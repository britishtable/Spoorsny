"""Sorts OSM areas into the named places the map draws: national parks, reserves, botanical
gardens, parks and forests, for the trails archive's `parks` and `parks_label` layers.

Input is `osmium export -a type,id -f geojsonseq`. Output is two GeoJSON files: the outlines, and
one label point per outline with `lz`, the zoom its name first draws at. Both carry name, kind,
ha and osm_id.

    python3 classify_parks.py <in.geojsonseq> <polys.geojson> <labels.geojson>
"""
import json
import math
import sys
from collections import Counter

import numpy as np

from classify_pois import _on_surface, _osm_id, _rings

# Outlines that are not a place on land: the World Heritage serial site, and the marine
# protected areas in the sea off the suburbs.
NOT_A_PLACE = ("World Heritage", "Floral Region", "Marine", "Restricted Zone")
PUBLIC_ACCESS = {"yes", "public", "permissive"}
RESERVE_CLASSES = {"1", "1a", "1b", "2", "3", "4", "5", "6"}
MIN_HA = {"reserve": 5, "park": 10, "forest": 10}
# (hectares at least, the zoom the label starts at), largest first.
LABEL_ZOOMS = ((2000, 9), (200, 11), (20, 12), (0, 13))


def place_kind(tags):
    """national_park / reserve / garden / park / forest for an area's tags, or None."""
    t = tags.get
    name, title, access = t("name") or "", t("protection_title") or "", t("access")
    if not name or any(w in name + title for w in NOT_A_PLACE):
        return None
    if access in ("private", "no") or ("Private" in title and access not in PUBLIC_ACCESS):
        return None
    if t("boundary") == "national_park":
        return "national_park"
    if t("leisure") == "nature_reserve" or (
        t("boundary") == "protected_area" and t("protect_class") in RESERVE_CLASSES
    ):
        return "reserve"
    if t("leisure") == "garden" and (t("garden:type") == "botanical" or "Botanical" in name):
        return "garden"
    if t("leisure") == "park":
        return "park"
    if t("landuse") == "forest":
        return "forest"
    return None


def _ring_m2(ring):
    """A ring's area in square metres, on a plane scaled at the ring's own latitude."""
    r = np.asarray(ring, dtype=float)
    r = r - r[0]
    x = r[:, 0] * 111320 * math.cos(math.radians(ring[0][1]))
    y = r[:, 1] * 111320
    return abs(float((x[:-1] * y[1:] - x[1:] * y[:-1]).sum())) / 2


def _polygon_m2(rings):
    return _ring_m2(rings[0]) - sum(_ring_m2(h) for h in rings[1:])


def hectares(geom):
    """The area of a Polygon or MultiPolygon, holes left out."""
    return sum(_polygon_m2(p) for p in _rings(geom)) / 10_000


def _label_point(geom):
    """A point inside the largest polygon, on the line of latitude through its middle."""
    rings = [np.asarray(r, dtype=float) for r in max(_rings(geom), key=_polygon_m2)]
    y = (rings[0][:, 1].min() + rings[0][:, 1].max()) / 2
    return list(_on_surface(rings, float(y)))


def run(in_geojsonseq, out_polys, out_labels):
    polys, labels, seen = [], [], set()
    with open(in_geojsonseq, encoding="utf-8") as lines:
        for line in lines:
            line = line.strip("\x1e \r\n")
            if not line:
                continue
            f = json.loads(line)
            geom, tags = f["geometry"], f["properties"]
            # osmium exports a closed way both as a line and as an area: only the area counts.
            if not _rings(geom):
                continue
            kind, oid = place_kind(tags), _osm_id(tags)
            if not kind or oid in seen:
                continue
            ha = hectares(geom)
            if ha < MIN_HA.get(kind, 0):
                continue
            seen.add(oid)
            props = {"name": tags["name"], "kind": kind, "ha": round(ha), "osm_id": oid}
            lz = next(zoom for least, zoom in LABEL_ZOOMS if ha >= least)
            polys.append({"type": "Feature", "geometry": geom, "properties": props})
            labels.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": _label_point(geom)},
                "properties": {**props, "lz": lz},
            })
    for path, features in ((out_polys, polys), (out_labels, labels)):
        with open(path, "w", encoding="utf-8") as out:
            json.dump({"type": "FeatureCollection", "features": features}, out)
    return dict(Counter(f["properties"]["kind"] for f in polys))


if __name__ == "__main__":
    counts = run(*sys.argv[1:4])
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"{v:6d} {k}")
