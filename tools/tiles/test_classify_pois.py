"""Tests for classify_pois: which OSM points become which landmark kind, and the town rule."""
import json

import pytest

from classify_pois import TownIndex, classify, is_wild, old_kind, run


@pytest.mark.parametrize(
    "tags,expected",
    [
        ({"tourism": "alpine_hut"}, ("hut", None)),
        ({"tourism": "wilderness_hut"}, ("hut", None)),
        ({"amenity": "shelter", "shelter_type": "weather_shelter"}, ("hut", "weather_shelter")),
        ({"amenity": "shelter", "shelter_type": "basic_hut"}, ("hut", "basic_hut")),
        ({"amenity": "shelter", "shelter_type": "rock_shelter"}, ("hut", "rock_shelter")),
        ({"amenity": "shelter"}, ("shelter", None)),
        ({"amenity": "shelter", "shelter_type": "picnic_shelter"}, ("shelter", "picnic_shelter")),
        ({"amenity": "shelter", "shelter_type": "gazebo"}, ("shelter", "gazebo")),
        ({"amenity": "shelter", "shelter_type": "public_transport"}, None),
        ({"natural": "spring"}, ("water", None)),
        ({"amenity": "drinking_water"}, ("water", None)),
        ({"man_made": "water_tap"}, ("water", None)),
        ({"natural": "cave_entrance"}, ("cave", None)),
        ({"mountain_pass": "yes"}, ("pass", None)),
        ({"natural": "saddle"}, ("pass", None)),
        ({"waterway": "waterfall"}, ("waterfall", None)),
        ({"natural": "waterfall"}, ("waterfall", None)),
        ({"tourism": "viewpoint"}, ("viewpoint", None)),
        ({"tourism": "camp_site"}, ("camp", None)),
        ({"highway": "trailhead"}, ("trailhead", None)),
        ({"amenity": "parking"}, ("trailhead", None)),
        ({"amenity": "toilets"}, ("toilets", None)),
        ({"man_made": "survey_point"}, ("beacon", None)),
        ({"historic": "ruins"}, ("history", "ruins")),
        ({"historic": "cannon"}, ("history", "cannon")),
        ({"historic": "fort"}, ("history", "fort")),
        ({"historic": "memorial"}, ("history", "memorial")),
        ({"historic": "monument"}, ("history", "monument")),
        ({"historic": "wreck"}, ("history", "wreck")),
        ({"historic": "archaeological_site"}, ("history", "archaeological_site")),
        ({"historic": "castle"}, ("history", "castle")),
        ({"historic": "tomb"}, ("history", "tomb")),
        ({"historic": "boundary_stone"}, None),
        ({"tourism": "picnic_site"}, ("picnic", None)),
        ({"leisure": "firepit"}, ("picnic", None)),
        ({"amenity": "bbq"}, ("picnic", None)),
        ({"amenity": "cafe"}, ("food", None)),
        ({"amenity": "restaurant"}, ("food", None)),
        ({"tourism": "information", "information": "board"}, ("info", "board")),
        ({"tourism": "information", "information": "map"}, ("info", "map")),
        ({"tourism": "information", "information": "office"}, None),
        ({"tourism": "information"}, None),
        ({"barrier": "gate"}, ("gate", None)),
        ({"barrier": "stile"}, ("gate", None)),
        ({"barrier": "gate", "access": "private"}, None),
        ({"amenity": "bench"}, None),
        ({"amenity": "waste_basket"}, None),
        ({"leisure": "picnic_table"}, None),
    ],
)
def test_classify_table(tags, expected):
    assert classify(tags) == expected


def test_old_kind_is_what_the_previous_profile_called_it():
    assert old_kind({"amenity": "shelter", "shelter_type": "public_transport"}) == "hut"
    assert old_kind({"amenity": "drinking_water"}) == "water"
    assert old_kind({"amenity": "bench"}) is None


SQUARE = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0), (0.0, 0.0)]
HOLE = [(0.4, 0.4), (0.6, 0.4), (0.6, 0.6), (0.4, 0.6), (0.4, 0.4)]


def test_town_index():
    town = TownIndex([[SQUARE, HOLE]])
    assert town.contains(0.2, 0.2)
    assert not town.contains(0.5, 0.5)
    assert not town.contains(1.5, 0.5)
    assert not town.contains(-0.1, -0.1)


def point(lon, lat, **tags):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]}, "properties": tags}


def poly(ring, **tags):
    return {"type": "Feature", "geometry": {"type": "Polygon", "coordinates": [ring]}, "properties": tags}


def write(tmp_path, features):
    p = tmp_path / "in.geojson"
    p.write_text(json.dumps({"type": "FeatureCollection", "features": features}), encoding="utf-8")
    return str(p), str(tmp_path / "out.geojson"), str(tmp_path / "drops.txt")


def kept(out):
    return json.loads(open(out, encoding="utf-8").read())["features"]


def test_run_drops_town_kinds_in_town_only(tmp_path):
    feats = [
        poly([list(c) for c in SQUARE], landuse="residential"),
        point(0.2, 0.2, man_made="water_tap"),
        point(0.3, 0.3, amenity="parking"),
        point(0.25, 0.25, tourism="viewpoint"),
        point(0.7, 0.7, barrier="gate"),
        point(2.0, 2.0, man_made="water_tap"),
        point(2.1, 2.1, amenity="parking"),
    ]
    counts = run(*write(tmp_path, feats))
    # The unnamed car park far from town is no trailhead either: nothing says it is for walkers.
    assert counts == {"water": 1, "viewpoint": 1}


def test_area_feature_uses_its_centre(tmp_path):
    ring = [[2.0, 2.0], [2.2, 2.0], [2.2, 2.2], [2.0, 2.2], [2.0, 2.0]]
    _, out, _ = args = write(tmp_path, [poly(ring, amenity="parking", name="Kloof Corner Hiking Trail Parking")])
    run(*args)
    (f,) = kept(out)
    assert f["geometry"]["type"] == "Point"
    lon, lat = f["geometry"]["coordinates"]
    assert lon == pytest.approx(2.1) and lat == pytest.approx(2.1)
    assert f["properties"]["kind"] == "trailhead"
    assert f["properties"]["name"] == "Kloof Corner Hiking Trail Parking"


def test_output_properties_and_minzoom(tmp_path):
    _, out, _ = args = write(
        tmp_path,
        [point(5, 5, man_made="survey_point", ele="1085"), point(6, 6, historic="cannon"), point(7, 7, tourism="alpine_hut")],
    )
    run(*args)
    by = {f["properties"]["kind"]: f for f in kept(out)}
    assert by["beacon"]["properties"]["ele"] == "1085"
    # In the tiles TILE_LEAD (3) levels before the map's own minzoom, for "Show details".
    assert by["beacon"]["tippecanoe"] == {"minzoom": 10}
    assert by["history"]["properties"]["subtype"] == "cannon"
    assert by["history"]["tippecanoe"] == {"minzoom": 10}
    assert by["hut"]["tippecanoe"] == {"minzoom": 7}
    assert "subtype" not in by["hut"]["properties"]


def test_drops_report(tmp_path):
    _, _, report = args = write(
        tmp_path,
        [
            point(5, 5, amenity="shelter", name="Old Hut", **{"@id": "n1"}),
            point(6, 6, amenity="shelter", shelter_type="public_transport", **{"@id": "w2"}),
            point(7, 7, tourism="alpine_hut", name="Real Hut", **{"@id": "n3"}),
        ],
    )
    run(*args)
    text = open(report, encoding="utf-8").read()
    assert "n1 hut -> shelter Old Hut" in text
    assert "w2 hut -> dropped" in text
    assert "Real Hut" not in text


def test_drops_report_lists_town_drops(tmp_path):
    _, _, report = args = write(
        tmp_path,
        [poly([list(c) for c in SQUARE], landuse="retail"), point(0.5, 0.5, amenity="drinking_water", name="Mall fountain", **{"@id": "n9"})],
    )
    run(*args)
    assert "n9 water -> dropped (in town) Mall fountain" in open(report, encoding="utf-8").read()


def test_closed_way_exported_twice_is_kept_once(tmp_path):
    ring = [[2.0, 2.0], [2.2, 2.0], [2.2, 2.2], [2.0, 2.2], [2.0, 2.0]]
    line = {"type": "Feature", "geometry": {"type": "LineString", "coordinates": ring},
            "properties": {"amenity": "shelter", "@type": "way", "@id": 5}}
    area = poly(ring, amenity="shelter", **{"@type": "way", "@id": 5})
    _, out, report = args = write(tmp_path, [line, area])
    assert run(*args) == {"shelter": 1}
    assert open(report, encoding="utf-8").read().splitlines() == ["w5 hut -> shelter"]


# A park beside a town: the park is lon 0.02..0.03, the town lon 0..0.01 (about 1 km apart).
PARK = [[0.02, 0.0], [0.03, 0.0], [0.03, 0.01], [0.02, 0.01], [0.02, 0.0]]
TOWN = [[0.0, 0.0], [0.01, 0.0], [0.01, 0.01], [0.0, 0.01], [0.0, 0.0]]


def scene(*points):
    return [poly(PARK, boundary="national_park", name="Table Mountain National Park"), poly(TOWN, landuse="residential"), *points]


def kinds(tmp_path, feats):
    _, out, _ = args = write(tmp_path, feats)
    run(*args)
    return sorted((f["properties"]["kind"], f["properties"].get("name", "")) for f in kept(out))


def test_parking_by_a_park_is_a_trailhead_even_in_town(tmp_path):
    # 100 m west of the park edge, inside the town polygon's reach.
    assert kinds(tmp_path, scene(point(0.0191, 0.005, amenity="parking"))) == [("trailhead", "")]


def test_parking_far_from_town_and_parks_needs_a_hiking_name(tmp_path):
    feats = scene(
        point(0.1, 0.1, amenity="parking", name="Moniki Chocolatier"),
        point(0.1, 0.11, amenity="parking"),
        point(0.1, 0.12, amenity="parking", name="UCT Zuurberg access parking"),
        point(0.1, 0.13, amenity="parking", name="Christie Prins Hiking Trail Parking"),
    )
    assert kinds(tmp_path, feats) == [("trailhead", "Christie Prins Hiking Trail Parking"), ("trailhead", "UCT Zuurberg access parking")]


def test_a_tagged_trailhead_always_counts(tmp_path):
    assert kinds(tmp_path, scene(point(0.005, 0.005, highway="trailhead", name="Start"))) == [("trailhead", "Start")]


def test_town_kinds_need_a_park_or_a_kilometre_from_town(tmp_path):
    feats = scene(
        point(0.015, 0.005, man_made="water_tap", name="near town"),  # ~550 m from town, ~550 m from park
        point(0.025, 0.005, man_made="water_tap", name="in park"),
        point(0.05, 0.05, amenity="toilets", name="far"),
        point(0.005, 0.005, man_made="survey_point", name="MORMON CHURCH"),
        point(0.05, 0.06, man_made="survey_point", name="HELPMEKAAR"),
    )
    assert kinds(tmp_path, feats) == [("beacon", "HELPMEKAAR"), ("toilets", "far"), ("water", "in park")]


def test_a_spring_counts_even_in_town(tmp_path):
    assert kinds(tmp_path, scene(point(0.005, 0.005, natural="spring", name="Newlands Spring"))) == [("water", "Newlands Spring")]


def test_only_land_parks_and_reserves_count():
    assert is_wild({"boundary": "national_park"})
    assert is_wild({"leisure": "nature_reserve"})
    assert is_wild({"boundary": "protected_area", "protect_class": "2"})
    assert not is_wild({"boundary": "protected_area", "name": "Table Mountain National Park Marine Protected Area"})
    assert not is_wild({"boundary": "protected_area", "name": "Cape Floral Region Protected Areas", "protect_class": "22"})
    assert not is_wild({"leisure": "park"})
    # The marine reserve's no-take zones (St James, Boulders): protected areas with no class, in the sea.
    assert not is_wild({"boundary": "protected_area", "name": "St James Restricted Zone"})
    # Most Hex reserves carry no class, and still count.
    assert is_wild({"boundary": "protected_area", "name": "Fonteintjiesberg Nature Reserve"})


def test_a_block_mapped_many_times_shows_once(tmp_path):
    # Imizamo Yethu's communal toilets: one node per cubicle. 0.0003 deg is about 30 m.
    feats = [point(0.1 + i * 0.0003, 0.1, amenity="toilets") for i in range(5)]
    feats += [point(0.1006, 0.1001, amenity="toilets", name="Block B")]
    feats += [point(0.2, 0.2, amenity="toilets")]  # far away: its own
    assert kinds(tmp_path, feats) == [("toilets", ""), ("toilets", "Block B")]


def test_merging_keeps_kinds_apart_and_leaves_huts_alone(tmp_path):
    feats = [point(0.1, 0.1, amenity="toilets"), point(0.1001, 0.1, man_made="water_tap"),
             point(0.3, 0.3, tourism="alpine_hut", name="A"), point(0.3001, 0.3, tourism="alpine_hut", name="B")]
    assert kinds(tmp_path, feats) == [("hut", "A"), ("hut", "B"), ("toilets", ""), ("water", "")]


def test_a_spring_is_never_merged_into_a_tap(tmp_path):
    feats = [point(0.1, 0.1, man_made="water_tap", name="Tap"), point(0.1003, 0.1, natural="spring")]
    assert kinds(tmp_path, feats) == [("water", ""), ("water", "Tap")]


def test_an_l_shaped_area_gets_a_point_inside_it(tmp_path):
    # An L: its area-weighted centroid (about 2.0383, 2.0383) falls in the notch, outside the shape.
    ring = [[2.0, 2.0], [2.1, 2.0], [2.1, 2.01], [2.01, 2.01], [2.01, 2.1], [2.0, 2.1], [2.0, 2.0]]
    _, out, _ = args = write(tmp_path, [poly(ring, amenity="toilets")])
    run(*args)
    (f,) = kept(out)
    lon, lat = f["geometry"]["coordinates"]
    assert TownIndex([[ring]]).contains(lon, lat)


@pytest.mark.parametrize(
    "tags,expected",
    [
        ({"ruins": "yes"}, ("history", "ruins")),
        ({"building": "ruins"}, ("history", "ruins")),
        ({"military": "bunker"}, ("history", "bunker")),
        ({"building": "bunker"}, ("history", "bunker")),
        ({"historic": "battlefield"}, ("history", "battlefield")),
        ({"historic": "yes", "name": "Old Cableway"}, ("history", "yes")),
        ({"historic": "heritage"}, ("history", "heritage")),
        ({"historic": "building"}, ("history", "building")),
        ({"historic": "manor"}, ("history", "manor")),
        ({"historic": "house"}, ("history", "house")),
        ({"historic": "wetland"}, None),
        ({"military": "naval_base"}, None),
    ],
)
def test_more_history_an_explorer_would_look_for(tags, expected):
    assert classify(tags) == expected


def test_heritage_buildings_and_plaques_need_a_park_or_distance_from_town(tmp_path):
    feats = scene(
        point(0.005, 0.005, historic="heritage", name="Groote Kerk"),
        point(0.006, 0.005, historic="memorial", name="A plaque"),
        point(0.004, 0.005, building="ruins"),
        point(0.003, 0.003, historic="ruins", name="Old Wall"),
        point(0.002, 0.002, historic="cannon", name="Gun"),
        point(0.025, 0.005, historic="yes", name="Old Cableway"),
    )
    assert kinds(tmp_path, feats) == [("history", "Gun"), ("history", "Old Cableway"), ("history", "Old Wall")]


def test_a_cluster_of_ruins_shows_once_but_named_sites_all_stay(tmp_path):
    # Karbonkelberg: an observation post among unnamed ruined buildings, all within ~50 m.
    feats = [point(0.3, 0.3, historic="yes", name="WWII Forward Observation Post")]
    feats += [point(0.3 + i * 0.0001, 0.3002, building="ruins") for i in range(5)]
    # Simon's Town: two named sites 20 m apart both stay.
    feats += [point(0.5, 0.5, historic="building", name="Martello Tower"), point(0.5002, 0.5, historic="building", name="Gun magazine")]
    assert kinds(tmp_path, feats) == [("history", "Gun magazine"), ("history", "Martello Tower"), ("history", "WWII Forward Observation Post")]


def test_toilets_in_a_botanical_garden_in_town_are_kept(tmp_path):
    # 0.00045 deg of latitude is about 50 m in from the garden's edge.
    garden = [[0.002, 0.002], [0.006, 0.002], [0.006, 0.006], [0.002, 0.006], [0.002, 0.002]]
    feats = scene(
        poly(garden, leisure="garden", name="Botanical Garden"),
        point(0.004, 0.00245, amenity="toilets", name="garden loo"),
    )
    assert kinds(tmp_path, feats) == [("toilets", "garden loo")]
