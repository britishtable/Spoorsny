from osm_relations import parse_opl
from osm_named_paths import named_paths

BBOX = (18.0, -34.5, 19.0, -33.5)

# 0.01 deg of longitude here is about 925 m.
OPL = """n1 v1 x18.40 y-33.90
n2 v1 x18.41 y-33.90
n3 v1 x18.42 y-33.90
n4 v1 x18.60 y-33.95
n5 v1 x18.61 y-33.95
n6 v1 x18.4001 y-33.91
n7 v1 x18.4003 y-33.91
n8 v1 x18.70 y-33.90
n9 v1 x18.71 y-33.90
w10 v1 Thighway=path,name=Kloof%20%Path,sac_scale=hiking Nn1,n2
w11 v1 Thighway=path,name=Kloof%20%Path,sac_scale=mountain_hiking Nn3,n2
w12 v1 Thighway=path,name=Kloof%20%Path Nn4,n5
w13 v1 Thighway=track,name=Jeep%20%Road Nn1,n2
w14 v1 Thighway=path,name=Flow%20%Line,bicycle=designated Nn1,n2
w15 v1 Thighway=path,name=Red%20%Route Nn1,n2
w16 v1 Thighway=path,name=Short%20%Cut Nn6,n7
w17 v1 Thighway=path,name=Private%20%Way,access=private Nn1,n2
w18 v1 Thighway=path,name=Farm%20%Walk,access=private,foot=permissive Nn1,n2
w19 v1 Thighway=footway,footway=sidewalk,name=Main%20%Road Nn1,n2
w20 v1 Thighway=path,name=Waymarked%20%Trail Nn8,n9
w21 v1 Thighway=path,name=Spruit%20%MTB Nn1,n2
w22 v1 Thighway=path Nn1,n2
w23 v1 Thighway=path,name=Permit%20%Peak,access=no,foot=permit Nn1,n2
w24 v1 Thighway=footway,name=Station%20%Road Nn1,n2
w25 v1 Thighway=path,name=Short%20%Scramble,sac_scale=demanding_mountain_hiking Nn6,n7
w26 v1 Thighway=path,name=Short%20%Stroll,sac_scale=mountain_hiking Nn6,n7
r100 v1 Ttype=route,route=hiking,name=Waymarked%20%Trail Mw20@
r101 v1 Ttype=route,route=mtb,name=Bike%20%Loop Mw22@
"""


def found():
    return {r['name']: r for r in named_paths(*parse_opl(OPL.splitlines()), BBOX)}


def test_ways_of_one_name_that_meet_are_one_route_chained():
    r = [x for x in named_paths(*parse_opl(OPL.splitlines()), BBOX) if x['name'] == 'Kloof Path']
    near = [x for x in r if x['id'] == 'osm-way-10'][0]
    assert near['legs'] == [{'line': [[18.40, -33.90], [18.41, -33.90], [18.42, -33.90]]}]
    assert near['osm'] == {'way': 10, 'sac': 'mountain_hiking'}
    assert near['source'] == 'OpenStreetMap way 10'


def test_the_same_name_far_away_is_another_route():
    ids = sorted(x['id'] for x in named_paths(*parse_opl(OPL.splitlines()), BBOX) if x['name'] == 'Kloof Path')
    assert ids == ['osm-way-10', 'osm-way-12']


def test_vehicle_tracks_pavements_and_unnamed_ways_are_not_routes():
    assert 'Jeep Road' not in found() and 'Main Road' not in found()


def test_bike_trails_are_left_out_by_tag_and_by_name():
    f = found()
    assert 'Flow Line' not in f and 'Spruit MTB' not in f and 'Red Route' not in f


def test_a_path_closed_to_walkers_is_left_out_but_a_permitted_one_kept():
    f = found()
    assert 'Private Way' not in f and 'Farm Walk' in f


def test_a_path_shorter_than_the_floor_is_left_out():
    assert 'Short Cut' not in found()


def test_a_short_path_graded_a_scramble_is_a_route_and_an_easier_short_one_is_not():
    assert found()['Short Scramble']['osm']['sac'] == 'demanding_mountain_hiking'
    assert 'Short Stroll' not in found()


def test_a_path_already_a_hiking_route_relation_is_left_out():
    assert 'Waymarked Trail' not in found()


def test_routes_come_in_a_stable_order():
    ids = [x['id'] for x in named_paths(*parse_opl(OPL.splitlines()), BBOX)]
    assert ids == sorted(ids, key=lambda i: int(i.rsplit('-', 1)[1]))


def test_a_path_walked_on_a_permit_is_kept():
    # access=no with foot=permit: a reserve's trail that needs a permit is still a walk.
    assert 'Permit Peak' in found()


def test_a_name_on_the_regions_drop_list_is_left_out():
    # A footway that carries its street's name and no pavement tag: only a person can tell.
    assert 'Station Road' in found()
    kept = {r['name'] for r in named_paths(*parse_opl(OPL.splitlines()), BBOX, drop={'Station Road'})}
    assert 'Station Road' not in kept and 'Kloof Path' in kept


def test_a_way_on_the_regions_drop_list_is_left_out_by_its_id():
    # One way whose name says too little to drop every path that carries it.
    kept = {r['name'] for r in named_paths(*parse_opl(OPL.splitlines()), BBOX, drop={24})}
    assert 'Station Road' not in kept and 'Kloof Path' in kept
