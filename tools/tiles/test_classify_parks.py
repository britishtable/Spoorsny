"""Tests for classify_parks: which OSM areas the map names as places, and their labels."""
import json
import math

import pytest

from classify_parks import hectares, place_kind, run


@pytest.mark.parametrize(
    "tags,expected",
    [
        ({"leisure": "garden", "name": "Kirstenbosch Botanical Gardens"}, "garden"),
        ({"leisure": "garden", "garden:type": "botanical", "name": "Harold Porter"}, "garden"),
        ({"leisure": "garden", "name": "Rose Garden"}, None),
        ({"landuse": "forest", "name": "Tokai Forest"}, "forest"),
        ({"landuse": "forest"}, None),
        ({"leisure": "park", "name": "Batts Road Park"}, "park"),
        ({"boundary": "national_park", "name": "Table Mountain National Park"}, "national_park"),
        ({"leisure": "nature_reserve", "name": "X"}, "reserve"),
        ({"boundary": "protected_area", "protect_class": "2", "name": "X"}, "reserve"),
        ({"boundary": "protected_area", "name": "Soralia Conservation Area"}, None),
        ({"boundary": "protected_area", "protect_class": "97", "name": "X"}, None),
        ({"leisure": "nature_reserve", "name": "X", "access": "private"}, None),
        ({"leisure": "park", "name": "X", "access": "no"}, None),
        ({"leisure": "nature_reserve", "name": "X", "protection_title": "Private Nature Reserve"}, None),
        ({"leisure": "nature_reserve", "name": "X", "protection_title": "Private Nature Reserve", "access": "yes"}, "reserve"),
        # The World Heritage outline, however it is tagged.
        ({"boundary": "national_park", "name": "Cape Floral Region Protected Areas"}, None),
        ({"leisure": "nature_reserve", "name": "X", "protection_title": "World Heritage Site"}, None),
        ({"leisure": "nature_reserve", "name": "Boland World Heritage Site"}, None),
        # Sea, not land.
        ({"boundary": "protected_area", "protect_class": "2", "name": "Table Mountain National Park Marine Protected Area"}, None),
    ],
)
def test_place_kind(tags, expected):
    assert place_kind(tags) == expected


def square(lon, lat, side):
    return [[lon, lat], [lon + side, lat], [lon + side, lat + side], [lon, lat + side], [lon, lat]]


def side_for(ha, lat=-34.0):
    """The side in degrees of a square of about `ha` hectares."""
    return math.sqrt(ha * 10_000 / (111320**2 * math.cos(math.radians(lat))))


def test_hectares():
    assert hectares({"type": "Polygon", "coordinates": [square(18.4, -34.0, 0.01)]}) == pytest.approx(102, rel=0.02)


def test_hectares_leaves_holes_out_and_adds_parts():
    outer, hole = square(18.4, -34.0, 0.01), square(18.402, -33.998, 0.005)
    whole = hectares({"type": "Polygon", "coordinates": [outer]})
    assert hectares({"type": "Polygon", "coordinates": [outer, hole]}) == pytest.approx(whole * 0.75, rel=0.001)
    two = {"type": "MultiPolygon", "coordinates": [[outer], [square(18.5, -34.0, 0.01)]]}
    assert hectares(two) == pytest.approx(whole * 2, rel=0.001)


def area(rings, oid, type="way", **tags):
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": rings},
            "properties": {**tags, "@type": type, "@id": oid}}


def go(tmp_path, features):
    """run() on the features as osmium writes them: one per line, after a record separator."""
    src = tmp_path / "in.geojsonseq"
    src.write_text("".join("\x1e" + json.dumps(f) + "\n" for f in features), encoding="utf-8")
    polys, labels = tmp_path / "polys.geojson", tmp_path / "labels.geojson"
    counts = run(str(src), str(polys), str(labels))
    read = lambda p: json.loads(p.read_text(encoding="utf-8"))["features"]
    return counts, read(polys), read(labels)


def test_run_writes_a_polygon_and_a_label_for_each_kept_place(tmp_path):
    ring = square(18.4, -34.0, side_for(500))
    line = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": ring},
            "properties": {"landuse": "forest", "name": "Tokai Forest", "@type": "way", "@id": 1}}
    counts, polys, labels = go(tmp_path, [
        line,  # osmium's second export of a closed way
        area([ring], 1, landuse="forest", name="Tokai Forest"),
        area([square(18.45, -34.0, side_for(0.5))], 2, leisure="park", name="Batts Road Park"),
    ])
    assert counts == {"forest": 1}
    (poly,), (label,) = polys, labels
    assert poly["geometry"] == {"type": "Polygon", "coordinates": [ring]}
    assert poly["properties"] == {"name": "Tokai Forest", "kind": "forest", "ha": 500, "osm_id": "w1"}
    assert label["properties"] == {**poly["properties"], "lz": 11}
    assert label["geometry"]["type"] == "Point"
    lon, lat = label["geometry"]["coordinates"]
    assert ring[0][0] < lon < ring[1][0] and ring[0][1] < lat < ring[2][1]


@pytest.mark.parametrize(
    "tags,ha,kept",
    [
        ({"leisure": "nature_reserve"}, 4, False),
        ({"leisure": "nature_reserve"}, 6, True),
        ({"leisure": "park"}, 9, False),
        ({"leisure": "park"}, 11, True),
        ({"landuse": "forest"}, 9, False),
        ({"landuse": "forest"}, 11, True),
        ({"leisure": "garden", "garden:type": "botanical"}, 0.5, True),
        ({"boundary": "national_park"}, 0.5, True),
    ],
)
def test_minimum_sizes(tmp_path, tags, ha, kept):
    _, polys, _ = go(tmp_path, [area([square(18.4, -34.0, side_for(ha))], 1, name="X", **tags)])
    assert len(polys) == int(kept)


@pytest.mark.parametrize("ha,lz", [(2500, 9), (1900, 11), (250, 11), (150, 12), (25, 12), (15, 13)])
def test_label_zoom_by_size(tmp_path, ha, lz):
    _, _, (label,) = go(tmp_path, [area([square(18.4, -34.0, side_for(ha))], 1, leisure="park", name="X")])
    assert label["properties"]["lz"] == lz


def test_the_label_sits_inside_the_largest_part_and_outside_its_holes(tmp_path):
    big = [square(18.4, -34.0, 0.02), square(18.405, -33.995, 0.01)]
    small = [square(18.5, -34.0, 0.005)]
    f = {"type": "Feature", "geometry": {"type": "MultiPolygon", "coordinates": [small, big]},
         "properties": {"boundary": "national_park", "name": "P", "@type": "relation", "@id": 7}}
    _, _, (label,) = go(tmp_path, [f])
    lon, lat = label["geometry"]["coordinates"]
    assert label["properties"]["osm_id"] == "r7"
    assert 18.4 < lon < 18.42 and -34.0 < lat < -33.98
    assert not (18.405 < lon < 18.415 and -33.995 < lat < -33.985)
