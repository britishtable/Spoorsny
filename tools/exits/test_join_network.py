import json

from join_network import Walks, closed, open_ways, write

# Two trails that meet only by a road, and a camp up the road.
TRAIL = [[19.0, -34.0], [19.0, -34.01], [19.0, -34.02]]
OTHER = [[19.02, -34.01], [19.02, -34.02]]
ROAD = [[19.0, -34.01], [19.01, -34.01], [19.02, -34.01]]
CAMP = {'name': 'Camp', 'lon': 19.01, 'lat': -34.01}


def test_a_camp_up_a_road_is_joined_to_each_trail_the_road_reaches():
    found, = Walks([TRAIL, OTHER], [ROAD]).joins([CAMP], 25_000)
    assert sorted(j[:2] for j in found) == [[19.0, -34.01], [19.02, -34.01]]
    assert all(900 < j[2] < 940 for j in found)


def test_beyond_the_cap_and_with_no_way_there_is_nothing():
    assert Walks([TRAIL], [ROAD]).joins([CAMP], 500) == [[]]
    assert Walks([TRAIL], []).joins([CAMP], 25_000) == [[]]


def test_a_place_on_a_trail_is_joined_only_where_a_road_is_the_shorter_way():
    gate = {'name': 'Gate', 'lon': 19.0, 'lat': -34.0}
    found, = Walks([TRAIL, OTHER], [ROAD]).joins([gate], 25_000)
    assert [j[:2] for j in found] == [[19.02, -34.01]]


def test_each_trail_goes_to_the_place_nearest_on_foot():
    near = {'name': 'Near', 'lon': 19.019, 'lat': -34.01}
    camp, other = Walks([TRAIL, OTHER], [ROAD]).joins([CAMP, near], 25_000)
    assert [j[:2] for j in camp] == [[19.0, -34.01]] and [j[:2] for j in other] == [[19.02, -34.01]]


def test_a_car_park_beside_two_ways_that_are_not_joined_starts_on_both():
    street, path = [[19.0101, -34.01], [19.02, -34.01]], [[19.0, -34.01], [19.0098, -34.01]]
    found, = Walks([TRAIL, OTHER], [street, path]).joins([CAMP], 25_000)
    assert sorted(j[:2] for j in found) == [[19.0, -34.01], [19.02, -34.01]]


def test_between_two_trails_only_the_nearest_is_left_to_the_app():
    between = {'name': 'Car park', 'lon': 19.0002, 'lat': -34.005}
    near_by = [[19.0005, -34.0], [19.0005, -34.01]]
    found, = Walks([TRAIL, near_by], []).joins([between], 25_000)
    assert {j[0] for j in found} == {19.0005}


def test_a_trail_that_stops_at_the_edge_of_a_camp_starts_there_but_not_at_a_cave():
    camp = {'name': 'Camp', 'lon': 19.002, 'lat': -34.01}
    drive = [[19.002, -34.01], [19.004, -34.01]]
    found, = Walks([TRAIL], [drive]).joins([camp], 25_000)
    assert found == [[19.0, -34.01, 185]]
    assert Walks([TRAIL], [drive]).joins([camp], 25_000, by_road=False) == [[]]


def test_a_way_that_is_shut_is_closed_and_one_by_permit_or_over_private_land_is_not():
    assert closed({'access': 'no'}) and closed({'access': 'yes', 'foot': 'no'}) and closed({'access': 'military'})
    assert not closed({'access': 'no', 'foot': 'yes'}) and not closed({'access': 'permit'}) and not closed({'access': 'private'}) and not closed({})
    way = lambda **p: {'geometry': {'type': 'LineString', 'coordinates': ROAD}, 'properties': p}
    assert open_ways([way(highway='track', access='no'), way(highway='motorway'), way(waterway='river')]) == []


def test_writing_leaves_the_rest_of_the_file_alone_and_can_be_done_again(tmp_path):
    f = tmp_path / 'exits-x.json'
    before = '{\n  "exits": [\n    {"name": "Camp", "lon": 19.01, "lat": -34.01, "note": "A camp"}\n  ],\n  "shelters": []\n}\n'
    f.write_text(before, encoding='utf-8')
    data = {'exits': [{**CAMP, 'note': 'A camp', 'joins': [[19.0, -34.01, 922], [19.02, -34.01, 923]]}], 'shelters': []}
    write(f, data)
    once = f.read_text(encoding='utf-8')
    assert once == before.replace('-34.01, "note"', '-34.01, "joins": [[19.0,-34.01,922],[19.02,-34.01,923]], "note"')
    write(f, data)
    assert f.read_text(encoding='utf-8') == once
    del data['exits'][0]['joins']
    write(f, data)
    assert f.read_text(encoding='utf-8') == before
