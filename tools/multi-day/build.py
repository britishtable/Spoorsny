"""Build data/multi-day-<region>.geojson from data/multi-day-<region>.json: one line per day.

Usage:
  python tools/multi-day/build.py <region> <dem.npy> [W S E N]

<dem.npy> is the region DEM as a numpy array over the bbox W S E N (the network build's; see
tools/network/build_network.py). Without W S E N, the region's bbox in tools/tiles/regions.json.

A hike's `line` is a list of parts in walking order, each a GPX in data/multi-day/ or a feature of
the region's network, optionally cut at its points nearest `from` and `to`. The parts are joined into
one line, and the days are cut from it in order: each day starts where the last ended and ends at the
line's point nearest its `to` from there on. So a line that passes a place twice (an out-and-back spur)
still cuts where the walk does.

The whole line is given heights once, every ~30 m from the DEM smoothed over five samples
(build_network.densify_3d, as the network and the trip are), then cut into days. Each day's distance,
ascent and descent are summed along its own [lon, lat, height] points, so what the app draws as a
day's profile and what the day says it climbs are the same numbers.
"""
import json
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tools' / 'network'))
import build_network  # noqa: E402
from build_network import Dem, densify_3d, gpx_track, metres  # noqa: E402

# A day's end further than this from the place it names is a mistake in the file, not a cut.
MAX_OFF_M = 200
# What each source of line is, as a day's part.
NETWORK_BASIS = {'osm': 'osm', 'track': 'track', 'approximate': 'approximate'}


def nearest(line, p, start=0):
    """Index of the point of `line` nearest `p`, at or after `start`."""
    return min(range(start, len(line)), key=lambda i: metres(line[i], p))


def cut(pts, frm=None, to=None):
    """`pts` from the point nearest `frm` to the point nearest `to`, reversed when `to` comes first."""
    i = nearest(pts, frm) if frm is not None else 0
    j = nearest(pts, to) if to is not None else len(pts) - 1
    return pts[i:j + 1] if i <= j else pts[j:i + 1][::-1]


def part_points(part, network, root=ROOT):
    """A line part's [lon, lat] points, cut, and what it is: (points, basis, network id or None)."""
    if 'gpx' in part:
        pts, basis, net = gpx_track(str(root / part['gpx'])), 'walked', None
    else:
        f = network[part['network']]
        pts = [c[:2] for c in f['geometry']['coordinates']]
        basis, net = NETWORK_BASIS[f['properties']['basis']], part['network']
    return cut(pts, part.get('from'), part.get('to')), basis, net


def hike_line(hike, network, root=ROOT):
    """The hike's whole line as [(point, (basis, network id)), ...], parts joined in order."""
    out = []
    for part in hike['line']:
        pts, basis, net = part_points(part, network, root)
        if out and pts and pts[0] == out[-1][0]:
            pts = pts[1:]
        out += [(p, (basis, net)) for p in pts]
    return out


def day_ranges(points, days):
    """(start, end) indices into `points` for each day, cut in walking order."""
    first = days[0]['from']
    start = nearest(points, [first['lon'], first['lat']])
    if metres(points[start], [first['lon'], first['lat']]) > MAX_OFF_M:
        raise SystemExit(f"{first['name']}: the line starts {metres(points[start], [first['lon'], first['lat']]):.0f} m away")
    out = []
    for day in days:
        to = [day['to']['lon'], day['to']['lat']]
        end = nearest(points, to, start + 1)
        off = metres(points[end], to)
        if off > MAX_OFF_M:
            raise SystemExit(f"{day['to']['name']}: the line passes no nearer than {off:.0f} m")
        out.append((start, end))
        start = end
    return out


def parts_of(tagged):
    """A day's stretches by what they are drawn from, each with its length."""
    out = []
    for (a, _), (b, tag) in zip(tagged, tagged[1:]):
        if not out or (out[-1]['basis'], out[-1].get('network')) != tag:
            out.append({'basis': tag[0], **({'network': tag[1]} if tag[1] else {}), 'distanceM': 0.0})
        out[-1]['distanceM'] += metres(a, b)
    for p in out:
        p['distanceM'] = round(p['distanceM'])
    return out


def densified_index(line, step=30):
    """Where each point of `line` lands in densify_3d(line, step): the same loop, counted."""
    out, at = [0], 0
    for a, b in zip(line, line[1:]):
        at += max(1, int(metres(a, b) // step))
        out.append(at)
    return out


def stats(coords):
    """Distance, ascent and descent along [lon, lat, height] points, in whole metres."""
    dist = sum(metres(a, b) for a, b in zip(coords, coords[1:]))
    rises = [b[2] - a[2] for a, b in zip(coords, coords[1:])]
    return round(dist), round(sum(r for r in rises if r > 0)), round(-sum(r for r in rises if r < 0))


def build_hike(hike, network, d, root=ROOT):
    """One feature per day. The whole line is given heights once and then cut, so the days meet on the
    same point and height, and the days' numbers add up to the hike's."""
    tagged = hike_line(hike, network, root)
    points = [p for p, _ in tagged]
    whole = densify_3d(d, points)
    at = densified_index(points)
    assert at[-1] == len(whole) - 1
    feats = []
    for n, ((s, e), day) in enumerate(zip(day_ranges(points, hike['days']), hike['days']), 1):
        coords = whole[at[s]:at[e] + 1]
        dist, up, down = stats(coords)
        parts = parts_of(tagged[s:e + 1])
        feats.append({'type': 'Feature', 'properties': {
            'hike': hike['id'], 'day': n, 'from': day['from']['name'], 'to': day['to']['name'],
            'sleep': day.get('sleep'), 'distanceM': dist, 'ascentM': up, 'descentM': down,
            'basis': 'approximate' if any(p['basis'] == 'approximate' for p in parts) else 'mapped',
            'parts': parts},
            'geometry': {'type': 'LineString', 'coordinates': coords}})
        print(f"{hike['id']} day {n}: {day['from']['name']} to {day['to']['name']}, {dist / 1000:.1f} km, +{up} -{down} m")
    return feats


def build(region, d, root=ROOT):
    spec = json.load(open(root / f'data/multi-day-{region}.json', encoding='utf-8'))
    net = json.load(open(root / f'data/network-{region}.geojson', encoding='utf-8'))
    network = {f['properties']['id']: f for f in net['features']}
    landmarks = {l['name'] for l in json.load(open(root / f'data/landmarks-{region}.json', encoding='utf-8'))['landmarks']} \
        if (root / f'data/landmarks-{region}.json').exists() else set()
    feats = []
    for hike in spec['hikes']:
        for day in hike['days']:
            if day.get('sleep') and day['sleep']['name'] not in landmarks:
                print(f"{hike['id']}: {day['sleep']['name']} has no landmark write-up")
        feats += build_hike(hike, network, d, root)
    return {'type': 'FeatureCollection', 'features': feats}


def main():
    region, dem = sys.argv[1], sys.argv[2]
    if len(sys.argv) >= 7:
        W, S, E, N = map(float, sys.argv[3:7])
    else:
        box = next(r['bbox'] for r in json.load(open(ROOT / 'tools/tiles/regions.json', encoding='utf-8'))['regions'] if r['id'] == region)
        W, S, E, N = box['west'], box['south'], box['east'], box['north']
    build_network.set_latitude((S + N) / 2)  # metres() at the region's own latitude
    fc = build(region, Dem(dem, W, S, E, N))
    out = ROOT / f'data/multi-day-{region}.geojson'
    json.dump(fc, open(out, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print(f"{len(fc['features'])} days -> {out.relative_to(ROOT)}")


if __name__ == '__main__':
    main()
