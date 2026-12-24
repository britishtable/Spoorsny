from find_map_exits import candidates


def way(id, coords, **tags):
    return {'id': id, 'properties': tags, 'geometry': {'type': 'LineString', 'coordinates': coords}}


def park(id, c, **tags):
    return {'id': id, 'properties': {'amenity': 'parking', **tags}, 'geometry': {'type': 'Point', 'coordinates': c}}


ROUTE = [{'properties': {'name': 'The Trail'}, 'geometry': {'type': 'LineString', 'coordinates': [[19.0, -34.0], [19.0, -34.01], [19.0, -34.02]]}}]
PATH = way('w1', [[19.0, -34.0], [19.0, -34.01], [19.0, -34.02]], highway='path')


def test_a_route_meeting_a_numbered_road_is_a_way_out():
    found = candidates(ROUTE, [PATH, way('w2', [[18.99, -34.0], [19.0, -34.0]], highway='tertiary', ref='R99')])
    assert [(c['kind'], c['road'], c['lon'], c['lat']) for c in found] == [('road', 'R99', 19.0, -34.0)]


def test_a_path_that_just_ends_and_a_road_with_no_name_are_not():
    assert candidates(ROUTE, [PATH]) == []
    assert candidates(ROUTE, [PATH, way('w2', [[18.99, -34.0], [19.0, -34.0]], highway='unclassified')]) == []
    assert candidates(ROUTE, [PATH, way('w2', [[18.99, -34.0], [19.0, -34.0]], highway='track', name='Farm')]) == []


def test_a_private_road_is_not():
    assert candidates(ROUTE, [PATH, way('w2', [[18.99, -34.0], [19.0, -34.0]], highway='residential', name='Estate', access='private')]) == []


def test_a_car_park_counts_only_when_a_car_can_get_out_of_it():
    road = way('w2', [[18.99, -34.0], [18.98, -34.0]], highway='tertiary', ref='R99')
    lot = park('n1', [18.9997, -34.0])
    open_drive = way('w3', [[18.9998, -34.0], [18.99, -34.0]], highway='service')
    assert [c['osm'] for c in candidates(ROUTE, [PATH, road, open_drive, lot])] == ['n1']
    gated = way('w3', [[18.9998, -34.0], [18.99, -34.0]], highway='service', access='private')
    assert candidates(ROUTE, [PATH, road, gated, lot]) == []
    assert candidates(ROUTE, [PATH, road, open_drive, park('n1', [18.9997, -34.0], access='private')]) == []


def test_a_closed_way_exported_twice_is_one_car_park():
    road = way('w2', [[18.9998, -34.0], [18.98, -34.0]], highway='tertiary', ref='R99')
    assert len(candidates(ROUTE, [PATH, road, park('w9', [18.9997, -34.0]), park('a18', [18.99971, -34.0])])) == 1
