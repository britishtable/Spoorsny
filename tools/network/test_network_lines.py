"""OSM-route legs in the network build: python -m pytest tools/network/test_network_lines.py"""
import pathlib
import sys

sys.path.insert(0, str(pathlib.Path(__file__).parent))
import build_network as bn  # noqa: E402

M_LAT = 1 / 110_900

HAND = {'id': 'hand', 'name': 'Hand built', 'from': 'A', 'to': 'B', 'source': 'A guide.',
        'legs': [{'line': [[19.0, -33.0], [19.0, -33.0 + 1000 * M_LAT]]}]}


def osm_route(rid, coords, **osm):
    return {'id': f'osm-{rid}', 'name': f'Route {rid}', 'from': None, 'to': None,
            'source': f'OpenStreetMap relation {rid}', 'osm': {'relation': rid, **osm},
            'legs': [{'line': coords}]}


def props(feats):
    return {f['properties']['id']: f['properties'] for f in feats}


def test_a_line_leg_is_solid_and_keeps_its_coordinates():
    feats = bn.build_features([osm_route(7, [[19.1, -33.0], [19.1, -33.01]])], None, None, None, None)
    assert feats[0]['properties']['basis'] == 'osm'
    assert feats[0]['geometry']['coordinates'] == [[19.1, -33.0], [19.1, -33.01]]


def test_osm_details_are_carried_onto_the_feature():
    p = props(bn.build_features([osm_route(7, [[19.1, -33.0], [19.1, -33.01]], website='https://x.org', sac='hiking')],
                                None, None, None, None))['osm-7']
    assert (p['osmRelation'], p['website'], p['sac']) == (7, 'https://x.org', 'hiking')
    assert 'from' not in p and 'to' not in p


def test_overlap_is_the_share_of_a_line_near_others():
    a = [[19.0, -33.0], [19.0, -33.0 + 1000 * M_LAT]]
    assert bn.overlaps_existing(a, [a]) > 0.99
    assert bn.overlaps_existing(a, [[[19.05, -33.0], [19.05, -32.99]]]) == 0
    half = [[19.0, -33.0], [19.0, -33.0 + 2000 * M_LAT]]
    assert 0.4 < bn.overlaps_existing(half, [a]) < 0.6


def test_a_hand_built_line_wins_over_an_osm_route_that_repeats_it():
    same = osm_route(8, [[19.0, -33.0], [19.0, -33.0 + 1000 * M_LAT]])
    other = osm_route(9, [[19.2, -33.0], [19.2, -33.01]])
    ids = set(props(bn.build_features([HAND, same, other], None, None, None, None)))
    assert ids == {'hand', 'osm-9'}


def test_a_hand_built_line_from_a_recorded_track_also_wins(tmp_path):
    gpx = tmp_path / 't.gpx'
    pts = ''.join(f'<trkpt lat="{-33.0 + i * 100 * M_LAT}" lon="19.0"></trkpt>' for i in range(11))
    gpx.write_text(f'<gpx><trk><name>t</name><trkseg>{pts}</trkseg></trk></gpx>')
    hand = {'id': 'hand', 'name': 'Hand built', 'from': 'A', 'to': 'B', 'source': 'A track.',
            'legs': [{'gpx': str(gpx)}]}
    same = osm_route(8, [[19.0, -33.0], [19.0, -33.0 + 1000 * M_LAT]])
    ids = set(props(bn.build_features([same, hand], None, None, None, None)))
    assert ids == {'hand'}


def test_adding_osm_routes_leaves_the_existing_lines_exactly_as_they_were(tmp_path):
    import numpy as np
    p = tmp_path / 'dem.npy'
    np.save(p, np.full((10, 10), 500.0))
    d = bn.Dem(str(p), 18.9, -33.1, 19.3, -32.9)
    kept = {'type': 'Feature', 'properties': {'id': 'hand', 'route': 'hand', 'basis': 'approximate', 'ascentM': 3},
            'geometry': {'type': 'LineString', 'coordinates': [[19.0, -33.0, 111.0], [19.0, -33.0 + 1000 * M_LAT, 222.0]]}}
    fc = {'type': 'FeatureCollection', 'features': [kept]}
    same = osm_route(8, [[19.0, -33.0], [19.0, -33.0 + 1000 * M_LAT]])
    other = osm_route(9, [[19.2, -33.0], [19.2, -33.01]])
    out = bn.add_routes(json_copy(fc), [same, other], d)
    assert out['features'][0] == kept
    assert [f['properties']['id'] for f in out['features']] == ['hand', 'osm-9']
    assert out['features'][1]['geometry']['coordinates'][0][2] == 500


def json_copy(x):
    import json
    return json.loads(json.dumps(x))


def path_route(way, line):
    return {'id': f'osm-way-{way}', 'name': 'Kloof Path', 'from': None, 'to': None,
            'source': f'OpenStreetMap way {way}', 'osm': {'way': way, 'sac': 'hiking'}, 'legs': [{'line': line}]}


def test_a_named_path_carries_its_way_and_no_relation():
    p = props(bn.build_features([path_route(9, [[19.1, -33.0], [19.1, -33.01]])], None, None, None, None))['osm-way-9']
    assert (p['osmWay'], p['sac'], p['basis']) == (9, 'hiking', 'osm')
    assert 'osmRelation' not in p


def test_a_named_path_gives_way_to_a_route_relation_that_covers_it():
    line = [[19.1, -33.0], [19.1, -33.01]]
    ids = set(props(bn.build_features([path_route(9, line), osm_route(7, line)], None, None, None, None)))
    assert ids == {'osm-7'}


def test_a_leg_with_its_own_name_keeps_it_and_the_others_take_the_route_s():
    route = {'id': 'loop', 'name': 'The loop', 'from': 'A', 'to': 'A', 'source': 'A map.',
             'legs': [{'line': [[19.0, -33.0], [19.0, -33.01]]},
                      {'name': 'The jeep track', 'line': [[19.0, -33.01], [19.0, -33.0]]}]}
    p = props(bn.build_features([route], None, None, None, None))
    assert (p['loop-1']['name'], p['loop-2']['name']) == ('The loop', 'The jeep track')


def test_scale_follows_the_region_latitude():
    """A degree of longitude is shorter at 33.4 S than at 25.8 S: the Magaliesberg's lines are
    measured at their own latitude, not the Cape's."""
    try:
        bn.set_latitude(-25.8)
        assert abs(bn.metres((27.0, -25.8), (27.01, -25.8)) - 1001.9) < 1.0
        bn.set_latitude(-33.4)
        assert abs(bn.metres((19.0, -33.4), (19.01, -33.4)) - 929.3) < 1.0
    finally:
        bn.set_latitude(-33.4)


def test_a_guessed_leg_added_to_a_named_osm_path_keeps_its_ends(tmp_path):
    """The Ribbok: OSM names part of the trail, and the unmapped rest is added under the same way."""
    import numpy as np
    p = tmp_path / 'dem.npy'
    np.save(p, np.full((40, 40), 500.0))
    d = bn.Dem(str(p), 18.9, -33.1, 19.3, -32.9)
    a, b = [19.1, -33.0], [19.1, -33.0 + 600 * M_LAT]
    route = path_route(9, [[19.1, -33.01], a])
    route['legs'].append({'approx': [a, b]})
    feats = bn.build_features([route], None, None, d, None)
    assert [f['properties']['basis'] for f in feats] == ['osm', 'approximate']
    assert {f['properties']['routeBasis'] for f in feats} == {'mixed'}
    line = feats[1]['geometry']['coordinates']
    assert line[0] == a and line[-1] == [round(b[0], 6), round(b[1], 6)]

