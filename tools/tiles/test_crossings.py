"""python -m pytest tools/tiles/test_crossings.py (needs shapely: the venv's python)"""
import pytest

pytest.importorskip('shapely')
from shapely.geometry import LineString, box  # noqa: E402

from crossings import cut, length  # noqa: E402

# 1 km of path along a parallel at the Wild Coast, west to east.
PATH = [[29.0, -32.0], [29.005, -32.0], [29.0106, -32.0]]
ESTUARY = box(29.002, -32.01, 29.004, -31.99)
RIVER = LineString([[29.003, -32.01], [29.003, -31.99]])


def test_a_path_that_meets_no_water_is_left_exactly_as_it_was():
    assert cut(PATH, {'highway': 'path'}, [], [], []) == [PATH]


def test_an_estuary_is_cut_out_and_the_mapped_points_on_land_stay():
    a, b = cut(PATH, {'highway': 'footway'}, [ESTUARY], [], [])
    assert a[0] == PATH[0] and a[-1][0] == pytest.approx(29.002)
    assert b[0][0] == pytest.approx(29.004) and b[1:] == PATH[1:]


def test_a_river_drawn_as_a_line_leaves_a_gap_of_thirty_metres():
    a, b = cut(PATH, {'highway': 'path'}, [], [RIVER], [])
    assert length(PATH) - length(a) - length(b) == pytest.approx(30, abs=1)


def test_a_bridge_and_a_plain_track_are_not_cut():
    assert cut(PATH, {'highway': 'path', 'bridge': 'yes'}, [ESTUARY], [], []) == [PATH]
    assert cut(PATH, {'highway': 'track'}, [ESTUARY], [], []) == [PATH]


def test_a_stream_is_a_crossing_only_where_the_map_says_ford():
    assert cut(PATH, {'highway': 'path'}, [], [], [RIVER]) == [PATH]
    assert len(cut(PATH, {'highway': 'path', 'ford': 'stream'}, [], [], [RIVER])) == 2
    assert len(cut(PATH, {'highway': 'track', 'ford': 'yes'}, [], [], [RIVER])) == 2


def test_a_short_ford_or_ferry_with_no_water_mapped_is_left_out_and_a_long_one_is_for_a_person():
    ferry = [[29.0, -32.0], [29.002, -32.0]]
    assert cut(ferry, {'highway': 'footway', 'ford': 'boat'}, [], [], []) == []
    assert cut(PATH, {'highway': 'path', 'ford': 'yes'}, [], [], []) is None


def test_a_ferry_wholly_in_the_water_leaves_nothing():
    ferry = [[29.0021, -32.0], [29.0039, -32.0]]
    assert cut(ferry, {'highway': 'footway', 'ford': 'boat'}, [ESTUARY], [], []) == []
