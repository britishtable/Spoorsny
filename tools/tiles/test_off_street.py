"""The rule that tells a city's street footpaths from its trails (off_street.py)."""
from off_street import street_name, why_street


def test_a_register_number_is_a_street_name():
    assert street_name('86436 Track')
    assert street_name('107852 Street')
    assert street_name('Nsimbini Road')
    assert street_name('Inyanga Place')


def test_a_trail_name_is_not_a_street_name():
    for name in ('Molweni Trail', 'Forest Trail', 'Virginia Bush', 'Durban Promenade',
                 'Pipe Track', 'Kloof Falls Trail', 'Streets of Gold Trail', ''):
        assert not street_name(name), name


def test_a_pavement_is_a_street_even_in_a_park():
    assert why_street({'highway': 'footway', 'footway': 'sidewalk'}, 1.0, 1.0) == 'pavement'
    assert why_street({'highway': 'footway', 'footway': 'crossing'}, 0.0, 0.0) == 'pavement'


def test_a_numbered_lane_is_a_street_even_across_open_ground():
    assert why_street({'highway': 'path', 'name': '86436 Track'}, 0.9, 0.9) == 'street name'


def test_an_unnamed_path_is_kept_in_a_reserve_or_away_from_houses():
    assert why_street({'highway': 'path'}, 0.5, 0.0) is None
    assert why_street({'highway': 'path'}, 0.0, 0.5) is None


def test_an_unnamed_path_among_houses_is_a_street():
    assert why_street({'highway': 'path'}, 0.49, 0.49) == 'among houses'
    assert why_street({'highway': 'footway', 'name': 'Curzon Close Square Walking Path'}, 0.0, 0.0) == 'among houses'


def test_a_kept_name_overrides_every_rule():
    tags = {'highway': 'footway', 'name': 'Durban Promenade'}
    assert why_street(tags, 0.0, 0.4) == 'among houses'
    assert why_street(tags, 0.0, 0.4, keep={'Durban Promenade'}) is None
