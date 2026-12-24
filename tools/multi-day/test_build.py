"""Multi-day hikes cut into days: python -m pytest tools/multi-day/test_build.py"""
import json
import pathlib
import re
import sys

import numpy as np
import pytest

HERE = pathlib.Path(__file__).parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT / 'tools' / 'network'))
import build  # noqa: E402
import build_network as bn  # noqa: E402

M_LON = 1 / 92_800
M_LAT = 1 / 110_900


def ramp_dem(tmp_path):
    # Heights rise 10 m per cell eastwards: about 10 m per 150 m of longitude here.
    p = tmp_path / 'dem.npy'
    np.save(p, np.tile(np.arange(100.0) * 10 + 300, (100, 1)))
    return bn.Dem(str(p), 19.0, -33.1, 19.1, -33.0)


def net_feature(fid, coords, basis='osm'):
    return {'type': 'Feature', 'properties': {'id': fid, 'route': fid, 'basis': basis},
            'geometry': {'type': 'LineString', 'coordinates': coords}}


def write_gpx(tmp_path, pts):
    (tmp_path / 'data').mkdir(exist_ok=True)
    body = ''.join(f'<trkpt lat="{la}" lon="{lo}"/>' for lo, la in pts)
    (tmp_path / 'data' / 'walk.gpx').write_text(f'<gpx><trk><name>w</name><trkseg>{body}</trkseg></trk></gpx>', encoding='utf-8')
    return 'data/walk.gpx'


def place(name, p):
    return {'name': name, 'lon': p[0], 'lat': p[1]}


def test_a_part_is_cut_at_its_nearest_points_and_reversed_when_walked_backwards():
    pts = [[19.0 + i * 0.001, -33.05] for i in range(10)]
    assert build.cut(pts, [19.0021, -33.05], [19.0059, -33.05]) == pts[2:7]
    assert build.cut(pts, [19.0059, -33.05], [19.0021, -33.05]) == pts[2:7][::-1]
    assert build.cut(pts) == pts


def test_an_out_and_back_spur_cuts_where_the_walk_does(tmp_path):
    # Walk east to the hut junction J, up a spur north to H and back, then on east to the end.
    J = [19.02, -33.05]
    H = [19.02, -33.05 + 500 * M_LAT]
    walk = [[19.0 + i * 0.002, -33.05] for i in range(21)]
    gpx = write_gpx(tmp_path, walk)
    spur = [[19.02, -33.05 + k * 50 * M_LAT] for k in range(11)]
    network = {'spur': net_feature('spur', [p + [500.0] for p in spur])}
    hike = {'id': 'h', 'line': [{'gpx': gpx, 'to': J}, {'network': 'spur', 'from': J, 'to': H},
                                {'network': 'spur', 'from': H, 'to': J}, {'gpx': gpx, 'from': J}],
            'days': [{'from': place('Start', walk[0]), 'to': place('Hut', H), 'sleep': {'name': 'Hut', 'kind': 'hut', 'lon': H[0], 'lat': H[1]}},
                     {'from': place('Hut', H), 'to': place('End', walk[-1]), 'sleep': None}]}
    feats = build.build_hike(hike, network, ramp_dem(tmp_path), tmp_path)
    d1, d2 = (f['geometry']['coordinates'] for f in feats)
    r = lambda p: [round(p[0], 6), round(p[1], 6)]
    assert d1[0][:2] == r(walk[0]) and d1[-1][:2] == r(H)
    assert d2[0][:2] == r(H) and d2[-1][:2] == r(walk[-1])
    assert [p['basis'] for p in feats[0]['properties']['parts']] == ['walked', 'osm']
    assert [p['basis'] for p in feats[1]['properties']['parts']] == ['osm', 'walked']
    assert feats[0]['properties']['parts'][1]['network'] == 'spur'
    # 500 m up the spur and back is in the days, as well as the 3.7 km of track.
    total = sum(f['properties']['distanceM'] for f in feats)
    assert 4600 < total < 4800


def test_stats_and_heights_come_from_the_dem(tmp_path):
    d = ramp_dem(tmp_path)
    line = [[19.01, -33.05], [19.01 + 1000 * M_LON, -33.05]]
    network = {'r': net_feature('r', line)}
    hike = {'id': 'h', 'line': [{'network': 'r'}],
            'days': [{'from': place('A', line[0]), 'to': place('B', line[1]), 'sleep': None}]}
    [f] = build.build_hike(hike, network, d, ROOT)
    p = f['properties']
    assert abs(p['distanceM'] - 1000) <= 2
    assert p['ascentM'] > 50 and p['descentM'] == 0
    assert all(len(c) == 3 for c in f['geometry']['coordinates'])
    assert p['basis'] == 'mapped'


def test_an_approximate_part_makes_the_day_dashed(tmp_path):
    line = [[19.01, -33.05], [19.02, -33.05]]
    network = {'g': net_feature('g', line, basis='approximate')}
    hike = {'id': 'h', 'line': [{'network': 'g'}], 'days': [{'from': place('A', line[0]), 'to': place('B', line[1]), 'sleep': None}]}
    [f] = build.build_hike(hike, network, ramp_dem(tmp_path), ROOT)
    assert f['properties']['basis'] == 'approximate'


def test_a_gap_in_the_line_is_not_drawn_and_not_counted(tmp_path):
    # Two mapped stretches of 1 km with 2 km between them that nobody has mapped: one day over both.
    a = [[19.01, -33.05], [19.01 + 1000 * M_LON, -33.05]]
    b = [[19.01 + 3000 * M_LON, -33.05], [19.01 + 4000 * M_LON, -33.05]]
    network = {'a': net_feature('a', a), 'b': net_feature('b', b)}
    hike = {'id': 'h', 'line': [{'network': 'a'}, {'gap': 'not mapped'}, {'network': 'b'}],
            'days': [{'from': place('A', a[0]), 'to': place('B', b[1]), 'sleep': None}]}
    [f] = build.build_hike(hike, network, ramp_dem(tmp_path), ROOT)
    p, c = f['properties'], f['geometry']['coordinates']
    # The stretch between is in neither the distance nor the parts.
    assert abs(p['distanceM'] - 2000) <= 4
    assert [(x['network'], abs(x['distanceM'] - 1000) <= 2) for x in p['parts']] == [('a', True), ('b', True)]
    assert p['basis'] == 'mapped'
    # One gap, between the last point of the first stretch and the first of the second, and no
    # point made up in between.
    [g] = p['gaps']
    assert c[g][:2] == [round(v, 6) for v in a[1]] and c[g + 1][:2] == [round(v, 6) for v in b[0]]
    assert all(bn.metres(x, y) < 40 for i, (x, y) in enumerate(zip(c, c[1:])) if i != g)
    # The climb is that of the two stretches, not of the ground between them.
    whole = build.build_hike({**hike, 'line': [{'network': 'a'}, {'network': 'b'}]}, network, ramp_dem(tmp_path), ROOT)[0]['properties']
    assert 'gaps' not in whole and p['ascentM'] < whole['ascentM'] * 0.7


def test_a_day_whose_end_the_line_never_reaches_fails(tmp_path):
    line = [[19.01, -33.05], [19.02, -33.05]]
    network = {'r': net_feature('r', line)}
    hike = {'id': 'h', 'line': [{'network': 'r'}],
            'days': [{'from': place('A', line[0]), 'to': place('Far', [19.05, -33.0]), 'sleep': None}]}
    with pytest.raises(SystemExit):
        build.build_hike(hike, network, ramp_dem(tmp_path), ROOT)


def test_any_region_builds_from_its_own_files(tmp_path):
    # Nothing is Hex-only: a region's hikes, network and landmarks are found by its id.
    line = [[19.01, -33.05], [19.02, -33.05], [19.03, -33.05]]
    (tmp_path / 'data').mkdir()
    (tmp_path / 'data' / 'network-cape-winelands.geojson').write_text(json.dumps(
        {'type': 'FeatureCollection', 'features': [net_feature('r', line)]}), encoding='utf-8')
    (tmp_path / 'data' / 'landmarks-cape-winelands.json').write_text(json.dumps(
        {'landmarks': [{'name': 'Hut', 'kind': 'hut', 'lon': line[1][0], 'lat': line[1][1]}]}), encoding='utf-8')
    hut = {'name': 'Hut', 'kind': 'hut', 'lon': line[1][0], 'lat': line[1][1]}
    (tmp_path / 'data' / 'multi-day-cape-winelands.json').write_text(json.dumps({'region': 'cape-winelands', 'hikes': [
        {'id': 'h', 'line': [{'network': 'r'}],
         'days': [{'from': place('A', line[0]), 'to': place('Hut', line[1]), 'sleep': hut},
                  {'from': place('Hut', line[1]), 'to': place('B', line[2]), 'sleep': None}]}]}), encoding='utf-8')
    fc = build.build('cape-winelands', ramp_dem(tmp_path), tmp_path)
    assert [f['properties']['day'] for f in fc['features']] == [1, 2]
    assert fc['features'][0]['properties']['sleep'] == hut


# The committed data.

SPEC = json.load(open(ROOT / 'data/multi-day-hex-river.json', encoding='utf-8'))
DAYS = json.load(open(ROOT / 'data/multi-day-hex-river.geojson', encoding='utf-8'))['features']
GPX = (ROOT / 'data/multi-day/hex-traverse.gpx').read_text(encoding='utf-8')


def hike(hid):
    return next(h for h in SPEC['hikes'] if h['id'] == hid)


def test_the_hex_waypoints_are_the_walkers_own_as_written():
    wpts = [{'name': n, 'lon': float(lo), 'lat': float(la)}
            for la, lo, n in re.findall(r'<wpt lat="([^"]+)" lon="([^"]+)"><name>([^<]*)</name></wpt>', GPX)]
    ours = [{k: w[k] for k in ('name', 'lon', 'lat')} for w in hike('hex-traverse')['waypoints']]
    assert ours == wpts and len(wpts) == 20
    assert {w['name'] for w in hike('hex-traverse')['waypoints'] if w.get('warning')} == {
        "Don't go here by mistake!", "Stay at correct altitude here or you won't get right traverse line"}


def test_the_committed_gpx_says_nothing_about_who_walked_it():
    assert set(re.findall(r'<([a-zA-Z:]+)', GPX)) == {'gpx', 'metadata', 'name', 'wpt', 'trk', 'trkseg', 'trkpt'}
    assert 'creator="KaapSpoor"' in GPX
    assert len(re.findall(r'<trkpt ', GPX)) == 728
    assert '<time>' not in GPX and '<ele>' not in GPX


def test_the_hex_traverse_is_four_days_that_meet_end_to_end():
    days = [f for f in DAYS if f['properties']['hike'] == 'hex-traverse']
    assert [f['properties']['day'] for f in days] == [1, 2, 3, 4]
    for a, b in zip(days, days[1:]):
        assert a['geometry']['coordinates'][-1] == b['geometry']['coordinates'][0]
    hoare = hike('hex-traverse')['days'][2]['to']
    assert bn.metres(days[2]['geometry']['coordinates'][-1], [hoare['lon'], hoare['lat']]) < 10
    assert all(f['properties']['basis'] == 'mapped' for f in days)
    # Longer than the file's 24.5 km: the spur to Hoare Hut and back is walked too.
    assert sum(f['properties']['distanceM'] for f in days) > 25_000


def test_every_sleeping_place_has_a_write_up():
    names = {l['name'] for l in json.load(open(ROOT / 'data/landmarks-hex-river.json', encoding='utf-8'))['landmarks']}
    for h in SPEC['hikes']:
        for d in h['days'][:-1]:
            assert d['sleep'] and d['sleep']['name'] in names
        assert h['days'][-1]['sleep'] is None


def test_arangieskop_is_its_osm_route_with_sources_for_what_it_says():
    a = hike('arangieskop')
    assert a['route'] == 'osm-14139322' and a['basis'] == 'osm'
    assert len(a['sources']) >= 2 and all(s['url'].startswith('https://') for s in a['sources'])
    assert a['permits'][0]['url'] in {s['url'] for s in a['sources']}
    assert a['variants']['source']['url'] in {s['url'] for s in a['sources']}


WINELANDS = json.load(open(ROOT / 'data/multi-day-cape-winelands.json', encoding='utf-8'))
WINELANDS_DAYS = json.load(open(ROOT / 'data/multi-day-cape-winelands.geojson', encoding='utf-8'))['features']


def test_the_sphinx_route_is_two_mapped_days_out_to_landroskop_and_back():
    days = [f for f in WINELANDS_DAYS if f['properties']['hike'] == 'boland-sphinx']
    assert [f['properties']['day'] for f in days] == [1, 2]
    assert days[0]['geometry']['coordinates'][-1] == days[1]['geometry']['coordinates'][0]
    hut = WINELANDS['hikes'][0]['days'][0]['sleep']
    assert bn.metres(days[0]['geometry']['coordinates'][-1], [hut['lon'], hut['lat']]) < 10
    # Both days follow OpenStreetMap ways, none guessed.
    assert all(p['basis'] == 'osm' for f in days for p in f['properties']['parts'])
    # A round trip: it ends where it starts.
    assert days[0]['geometry']['coordinates'][0][:2] == days[1]['geometry']['coordinates'][-1][:2]


def test_every_winelands_night_has_a_write_up_and_every_figure_a_source():
    names = {l['name'] for l in json.load(open(ROOT / 'data/landmarks-cape-winelands.json', encoding='utf-8'))['landmarks']}
    for h in WINELANDS['hikes']:
        urls = {s['url'] for s in h['sources']}
        for d in h['days'][:-1]:
            assert d['sleep'] and d['sleep']['name'] in names
        assert h['days'][-1]['sleep'] is None
        assert all(d['published']['source']['url'] in urls for d in h['days'] if d.get('published'))
        assert all(p['url'] in urls for p in h['permits'])


CEDERBERG = json.load(open(ROOT / 'data/multi-day-cederberg.json', encoding='utf-8'))
CEDERBERG_DAYS = json.load(open(ROOT / 'data/multi-day-cederberg.geojson', encoding='utf-8'))['features']


def test_the_central_cederberg_circuit_is_five_mapped_days_whose_nights_are_where_they_are_named():
    hike = CEDERBERG['hikes'][0]
    days = [f for f in CEDERBERG_DAYS if f['properties']['hike'] == 'central-cederberg-circuit']
    assert [f['properties']['day'] for f in days] == [1, 2, 3, 4, 5]
    for a, b in zip(days, days[1:]):
        assert a['geometry']['coordinates'][-1] == b['geometry']['coordinates'][0]
    for f, d in zip(days, hike['days']):
        if d['sleep']:
            assert bn.metres(f['geometry']['coordinates'][-1], [d['sleep']['lon'], d['sleep']['lat']]) < 50
    # Every stretch is a mapped OpenStreetMap way, none guessed.
    assert all(p['basis'] == 'osm' for f in days for p in f['properties']['parts'])
    # Huts, a cave and campsites, as the article and the places' write-ups say.
    assert [d['sleep']['kind'] for d in hike['days'][:-1]] == ['camp', 'cave', 'camp', 'hut']


def test_the_circuit_says_its_closure_first_and_never_reads_as_leave_to_camp_where_capenature_forbids_it():
    hike = CEDERBERG['hikes'][0]
    c = hike['closure']
    # CapeNature's own word for the trails: partly open, so the row never reads as closed.
    assert c['status'] == 'Partially open'
    # CapeNature's December 2026 update, which replaced its flood notice of 27 May 2026.
    assert c['date'] == '2026-12' and c['source']['url'].startswith('https://www.capenature.co.za/')
    assert "'Algeria Campsite remains closed to overnight camping.'" in c['text']
    assert "except for the following closed trails: Van der Merwe, Skeurkrans, Die Gat'" in c['text']
    assert 'Checked 22 December 2026' in c['text']
    # No night at the Arch, the Cross or the Cracks, and no word of camping there.
    assert not any(d['sleep'] and ('Wolfberg' in d['sleep']['name'] or 'Maltese' in d['sleep']['name']) for d in hike['days'])
    # The Arch and the Cross are warnings for the no-camping rule; the December update no longer closes them.
    marks = {w['name']: w for w in hike['waypoints'] if w['name'] in ('Wolfberg Arch', 'Maltese Cross')}
    assert len(marks) == 2
    for w in marks.values():
        assert w['warning'] is True
        assert 'flood' not in w['note']
        assert 'No Camping at Wolfberg Arch or Maltese Cross' in w['note']
    # Not a loop: the text says where the line ends, and the closed road there.
    assert 'does not return to Algeria' in hike['text'] and '"Road collapse."' in hike['text']
    assert 'starts at Sanddrif' in hike['days'][3]['note']['text']
    # One booking: CapeNature's call centre first, and the closed road to its Algeria office said.
    assert [p['who'] for p in hike['permits']] == ['CapeNature reservations']
    note = hike['permits'][0]['note']
    assert note.index('call centre') < note.index('Algeria office') and "as 'CLOSED'" in note
    assert "'The access road is managed by the local municipality'" in note
    assert not any('FAQs-for-Algeria' in s['url'] for s in hike['sources'])
    # CapeNature's own rules for its wilderness trails, in its words.
    assert 'A minimum of 3 adult hikers is required' in hike['text']
    assert 'Fires (including gas cookers) are not permitted in the mountains.' in hike['text']
    words = json.dumps(hike, ensure_ascii=False).lower()
    assert 'optional camping' not in words
    # A range is said in the day's note, never as one published figure.
    for d in hike['days']:
        if '–' in d['note']['text'].split(')')[0]:
            assert 'published' not in d


def test_every_cederberg_night_has_a_write_up_and_every_figure_a_source():
    names = {l['name'] for l in json.load(open(ROOT / 'data/landmarks-cederberg.json', encoding='utf-8'))['landmarks']}
    for h in CEDERBERG['hikes']:
        urls = {s['url'] for s in h['sources']}
        for d in h['days'][:-1]:
            assert d['sleep'] and d['sleep']['name'] in names
        assert h['days'][-1]['sleep'] is None
        assert all(d['published']['source']['url'] in urls for d in h['days'] if d.get('published'))
        assert all(d['note']['source']['url'] in urls for d in h['days'] if d.get('note'))
        assert all(p['url'] in urls for p in h['permits'])
        assert h['closure']['source']['url'] in urls


def test_the_cederberg_file_is_dated_by_the_update_it_now_follows():
    data = json.loads((pathlib.Path(__file__).parents[2] / 'data' / 'multi-day-cederberg.json').read_text(encoding='utf-8'))
    # CapeNature's December 2026 update was read in full on this day; the file follows it.
    assert data['checked'] == '2026-12-22'
