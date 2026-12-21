"""Sorts OSM points into the map's landmark kinds, for the trails archive's `pois` layer.

Input is `osmium export` GeoJSON: the candidate points and areas, plus built-up land
(`landuse=residential|commercial|retail|industrial`). Output is one point per kept
landmark with properties kind, name, ele and subtype, and a tippecanoe minzoom.

A bus shelter is not a hut: shelters count as huts only when their type says so, and
public-transport shelters are dropped. Toilets, taps, gates and trig beacons also fill the
suburbs, and Cape Town's suburbs are mostly not mapped as built-up land, so those count
only in or near (200 m) a park, reserve, forest or botanical garden, or a kilometre or more
from built-up land. A car park is a trailhead only by one of those, or far from town with a
name that says so. Springs always count.

    python3 classify_pois.py <features.geojson> <out.geojson> <drops.txt>
"""
import json
import math
import re
import sys
from collections import Counter

import numpy as np

# The kinds the town rule applies to.
TOWN_RULE_KINDS = {"trailhead", "toilets", "water", "gate", "beacon"}
TOWN_LANDUSE = {"residential", "commercial", "retail", "industrial"}
NEAR_PARK_M = 200
# A block of toilets or a car park mapped point by point shows once.
MERGE_KINDS = {"trailhead", "toilets", "water", "gate"}
MERGE_M = 100
# A cluster of ruined buildings shows once; a named historic site is never merged away.
HISTORY_MERGE_M = 75
FAR_FROM_TOWN_M = 1000
# A car park away from parks is a trailhead only when its name is about walking.
HIKING_NAME = re.compile(r"trail|hik|walk|kloof|nek|gorge|peak|berg|kop|mountain|forest|reserve|access|falls|cave", re.I)

# The zoom each kind first draws at (style.ts POI_KINDS uses the same values).
# How many zoom levels before its kind's minzoom a landmark is in the tiles: the app's
# "Show details" slider goes up to as many (MAX_LEAD in app/src/lib/map/detail.ts).
TILE_LEAD = 3

MINZOOM = {
    "hut": 10, "water": 12, "pass": 11, "viewpoint": 12, "cave": 12, "camp": 14, "waterfall": 12,
    "gate": 14, "trailhead": 13, "beacon": 13, "toilets": 14, "history": 13, "picnic": 14,
    "food": 14, "info": 15, "shelter": 14,
}

HUT_SHELTERS = {"weather_shelter", "basic_hut", "rock_shelter"}
HISTORIC = {
    "ruins", "fort", "cannon", "memorial", "monument", "wreck", "archaeological_site", "castle", "tomb",
    "battlefield", "yes", "heritage", "building", "manor", "house",
}
# History an explorer seeks out anywhere. The rest (heritage buildings, plaques, unnamed derelict
# buildings) fills the city centre, so it goes through the town rule.
HISTORY_ANYWHERE = {"ruins", "fort", "cannon", "wreck", "castle", "archaeological_site", "battlefield"}
INFO = {"board", "map"}


def classify(tags):
    """(kind, subtype) for a feature's tags, or None when it is not a landmark."""
    t = tags.get
    if t("tourism") in ("alpine_hut", "wilderness_hut"):
        return ("hut", None)
    if t("amenity") == "shelter":
        st = t("shelter_type")
        if st == "public_transport":
            return None
        return ("hut", st) if st in HUT_SHELTERS else ("shelter", st)
    if t("natural") == "spring" or t("amenity") == "drinking_water" or t("man_made") == "water_tap":
        return ("water", None)
    if t("natural") == "cave_entrance":
        return ("cave", None)
    if t("mountain_pass") == "yes" or t("natural") == "saddle":
        return ("pass", None)
    if t("waterway") == "waterfall" or t("natural") == "waterfall":
        return ("waterfall", None)
    if t("tourism") == "viewpoint":
        return ("viewpoint", None)
    if t("tourism") == "camp_site":
        return ("camp", None)
    if t("highway") == "trailhead" or t("amenity") == "parking":
        return ("trailhead", None)
    if t("amenity") == "toilets":
        return ("toilets", None)
    if t("man_made") == "survey_point":
        return ("beacon", None)
    if t("historic") in HISTORIC:
        return ("history", t("historic"))
    if t("ruins") == "yes" or t("building") == "ruins":
        return ("history", "ruins")
    if t("military") == "bunker" or t("building") == "bunker":
        return ("history", "bunker")
    if t("tourism") == "picnic_site" or t("leisure") == "firepit" or t("amenity") == "bbq":
        return ("picnic", None)
    if t("amenity") in ("cafe", "restaurant"):
        return ("food", None)
    if t("tourism") == "information" and t("information") in INFO:
        return ("info", t("information"))
    if t("barrier") in ("gate", "stile", "kissing_gate") and t("access") != "private":
        return ("gate", None)
    return None


def old_kind(tags):
    """What the previous Planetiler profile called a feature: only hut and water are reported."""
    t = tags.get
    if t("tourism") in ("alpine_hut", "wilderness_hut") or t("amenity") == "shelter":
        return "hut"
    if t("natural") == "spring" or t("amenity") == "drinking_water" or t("man_made") == "water_tap":
        return "water"
    return None


class TownIndex:
    """Built-up polygons, bucketed by a 0.01° grid so each point tests only its cell's polygons."""

    CELL = 0.01

    def __init__(self, polygons):
        self.polys = [[np.asarray(r, dtype=float) for r in p] for p in polygons]
        self.grid = {}
        for i, p in enumerate(self.polys):
            outer = p[0]
            x0, y0 = np.floor(outer.min(axis=0) / self.CELL).astype(int)
            x1, y1 = np.floor(outer.max(axis=0) / self.CELL).astype(int)
            for gx in range(x0, x1 + 1):
                for gy in range(y0, y1 + 1):
                    self.grid.setdefault((gx, gy), []).append(i)

    @staticmethod
    def _in_ring(ring, x, y):
        xs, ys = ring[:, 0], ring[:, 1]
        xj, yj = np.roll(xs, 1), np.roll(ys, 1)
        crosses = (ys > y) != (yj > y)
        with np.errstate(divide="ignore", invalid="ignore"):
            xi = (xj - xs) * (y - ys) / (yj - ys) + xs
        return bool(np.count_nonzero(crosses & (x < xi)) % 2)

    def contains(self, lon, lat):
        key = (int(np.floor(lon / self.CELL)), int(np.floor(lat / self.CELL)))
        for i in self.grid.get(key, ()):
            p = self.polys[i]
            if self._in_ring(p[0], lon, lat) and not any(self._in_ring(h, lon, lat) for h in p[1:]):
                return True
        return False


def is_wild(tags):
    """A land park, reserve, forest or botanical garden: not a marine protected area, a World
    Heritage outline or a city park."""
    # Imported here: classify_parks takes its geometry helpers from this module.
    from classify_parks import place_kind

    label = (tags.get("name") or "") + (tags.get("protection_title") or "")
    # The marine reserve and its no-take "Restricted Zones" lie in the sea off the suburbs; most
    # land reserves carry no protect_class, so the name is what tells them apart.
    if any(w in label for w in ("Marine", "Floral Region", "Restricted Zone")):
        return False
    if tags.get("protect_class") in ("22", "97", "98", "99"):
        return False
    if tags.get("boundary") in ("national_park", "protected_area") or tags.get("leisure") == "nature_reserve":
        return True
    return place_kind(tags) in ("garden", "forest", "reserve")


def _within(index, lon, lat, metres):
    """Inside a polygon of the index, or within `metres` of one (sampled on three rings of 16 points)."""
    if index.contains(lon, lat):
        return True
    dlat = metres / 111320
    dlon = metres / (111320 * math.cos(math.radians(lat)))
    return any(
        index.contains(lon + dlon * r * math.cos(a), lat + dlat * r * math.sin(a))
        for r in (1 / 3, 2 / 3, 1)
        for a in (i * math.pi / 8 for i in range(16))
    )


def _keep_by_place(kind, tags, lon, lat, town, parks):
    """The town rule: whether a town-ambiguous kind is where a walker would want it."""
    if kind == "history":
        if tags.get("historic") in HISTORY_ANYWHERE or "bunker" in (tags.get("military"), tags.get("building")):
            return True
    elif kind not in TOWN_RULE_KINDS or tags.get("natural") == "spring" or tags.get("highway") == "trailhead":
        return True
    if _within(parks, lon, lat, NEAR_PARK_M):
        return True
    if _within(town, lon, lat, FAR_FROM_TOWN_M):
        return False
    return kind != "trailhead" or bool(HIKING_NAME.search(tags.get("name") or ""))


def _rings(geom):
    if geom["type"] == "Polygon":
        return [geom["coordinates"]]
    if geom["type"] == "MultiPolygon":
        return geom["coordinates"]
    return []


def _centre(geom):
    """A point for the feature: the point itself, or the area-weighted centroid of its largest polygon."""
    if geom["type"] == "Point":
        return tuple(geom["coordinates"][:2])
    polys = _rings(geom)
    if not polys:
        c = np.asarray(geom["coordinates"], dtype=float).reshape(-1, 2)
        return tuple(c.mean(axis=0))
    best = None
    for p in polys:
        r = np.asarray(p[0], dtype=float)
        x, y = r[:, 0], r[:, 1]
        cross = x[:-1] * y[1:] - x[1:] * y[:-1]
        a = cross.sum() / 2
        if a == 0:
            c = (x.mean(), y.mean())
        else:
            c = (((x[:-1] + x[1:]) * cross).sum() / (6 * a), ((y[:-1] + y[1:]) * cross).sum() / (6 * a))
        if best is None or abs(a) > best[0]:
            best = (abs(a), c, p)
    _, (cx, cy), p = best
    rings = [np.asarray(r, dtype=float) for r in p]
    if TownIndex._in_ring(rings[0], cx, cy) and not any(TownIndex._in_ring(h, cx, cy) for h in rings[1:]):
        return (float(cx), float(cy))
    return _on_surface(rings, cy)


def _on_surface(rings, y):
    """A point inside a concave polygon whose centroid falls outside it: the middle of the widest
    span where the line of latitude `y` crosses it (holes included)."""
    xs = []
    for r in rings:
        a, b = r[:-1], r[1:]
        cross = (a[:, 1] > y) != (b[:, 1] > y)
        t = (y - a[cross, 1]) / (b[cross, 1] - a[cross, 1])
        xs.extend(a[cross, 0] + t * (b[cross, 0] - a[cross, 0]))
    xs = sorted(xs)
    spans = [(xs[i + 1] - xs[i], (xs[i] + xs[i + 1]) / 2) for i in range(0, len(xs) - 1, 2)]
    if not spans:
        return (float(rings[0][0, 0]), float(rings[0][0, 1]))
    return (float(max(spans)[1]), float(y))


def _osm_id(tags):
    """n123 / w45 / r6 from osmium's @type and @id, or the @id as given."""
    if "@id" not in tags:
        return "?"
    t = tags.get("@type")
    return f"{t[0]}{tags['@id']}" if t else str(tags["@id"])


def _merge_repeats(features):
    """One point per MERGE_M for each merged kind, named points first so the kept one has a name."""
    order = sorted(range(len(features)), key=lambda i: "name" not in features[i]["properties"])
    kept, taken = [], {}
    for i in order:
        f = features[i]
        kind = f["properties"]["kind"]
        own = f.pop("_own", False)
        named = "name" in f["properties"]
        if kind == "history":
            radius, always = HISTORY_MERGE_M, named
        elif kind in MERGE_KINDS and not own:
            radius, always = MERGE_M, False
        else:
            kept.append(i)
            continue
        lon, lat = f["geometry"]["coordinates"]
        cell = (kind, math.floor(lon * 500), math.floor(lat * 500))  # 0.002° cells (>= 185 m): a 100 m neighbour is never two cells away
        near = False
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for olon, olat in taken.get((kind, cell[1] + dx, cell[2] + dy), ()):
                    dx_m = (olon - lon) * 111320 * math.cos(math.radians(lat))
                    if math.hypot(dx_m, (olat - lat) * 111320) <= radius:
                        near = True
        if near and not always:
            continue
        taken.setdefault(cell, []).append((lon, lat))
        kept.append(i)
    return [features[i] for i in sorted(kept)]


def run(features_geojson, out_geojson, report_path):
    feats = json.load(open(features_geojson, encoding="utf-8"))["features"]
    town = TownIndex(
        [p for f in feats if (f.get("properties") or {}).get("landuse") in TOWN_LANDUSE for p in _rings(f["geometry"])]
    )
    parks = TownIndex([p for f in feats if is_wild(f.get("properties") or {}) for p in _rings(f["geometry"])])
    # osmium exports a closed way both as a line and as an area: keep the area.
    feats.sort(key=lambda f: f["geometry"]["type"] not in ("Polygon", "MultiPolygon"))
    out, counts, drops, seen = [], Counter(), [], set()
    for f in feats:
        tags = f.get("properties") or {}
        oid = _osm_id(tags)
        if oid != "?":
            if oid in seen:
                continue
            seen.add(oid)
        got = classify(tags)
        lon, lat = _centre(f["geometry"])
        reason = None
        if got and not _keep_by_place(got[0], tags, lon, lat, town, parks):
            reason, got = "dropped (in town)", None
        old = old_kind(tags)
        if old and (got is None or got[0] != old):
            drops.append(f"{oid} {old} -> {reason or (got[0] if got else 'dropped')} {tags.get('name', '')}".rstrip())
        if not got:
            continue
        kind, subtype = got
        props = {"kind": kind}
        for k in ("name", "ele"):
            if tags.get(k):
                props[k] = tags[k]
        if subtype:
            props["subtype"] = subtype
        out.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": props,
            # TILE_LEAD levels early, for the app's "Show details" slider.
            "tippecanoe": {"minzoom": max(0, MINZOOM[kind] - TILE_LEAD)},
            # A spring is a water source of its own: never merged into a nearby tap.
            "_own": tags.get("natural") == "spring",
        })
    out = _merge_repeats(out)
    for f in out:
        f.pop("_own", None)
    counts = Counter(f["properties"]["kind"] for f in out)
    json.dump({"type": "FeatureCollection", "features": out}, open(out_geojson, "w", encoding="utf-8"))
    open(report_path, "w", encoding="utf-8").write("\n".join(drops) + ("\n" if drops else ""))
    return dict(counts)


if __name__ == "__main__":
    counts = run(*sys.argv[1:4])
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"{v:6d} {k}")
