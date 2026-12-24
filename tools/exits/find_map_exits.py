"""Where OpenStreetMap shows a route of the app's network coming out at a road.

    python tools/exits/find_map_exits.py <region> <region>.geojsonl [--json]

The routes are the region's network and the guide's drawn lines; the file is what
osm-extract-exits.sh writes. It prints candidates only; a person picks from them
into data/exits-<region>.json, where they are marked `"basis": "map"` and say so to the hiker.

Two kinds of place count:
- a car park or trailhead mapped within NEAR_M of a route, from which a car can reach a public
  road without passing anything mapped as private;
- a route that shares a mapped point with a public road that has a name or a number.
What does not count: a path that just ends, a track or service road, a road with no name or number
(often a farm's own), and anything mapped as private, closed or by permit only.
"""
import heapq
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
NEAR_M = 60
CLUSTER_M = 400
PUBLIC = {'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street'}
PUBLIC |= {f'{r}_link' for r in ('trunk', 'primary', 'secondary', 'tertiary')}
DRIVABLE = PUBLIC | {'service', 'track', 'road'}
SHUT = {'private', 'no', 'permit', 'customers', 'agricultural', 'forestry', 'military', 'delivery'}


def key(c):
    return (round(c[0], 6), round(c[1], 6))


def metres(a, b):
    k = math.cos(math.radians((a[1] + b[1]) / 2))
    return math.hypot((a[0] - b[0]) * k, a[1] - b[1]) * 111320


def shut(p, *modes):
    """Closed to these ways of travelling: the most specific tag there is wins."""
    for m in modes:
        if p.get(m) is not None:
            return p[m] in SHUT
    return p.get('access') in SHUT


def points(geometry):
    c = geometry['coordinates']
    t = geometry['type']
    return [c] if t == 'Point' else c if t == 'LineString' else c[0] if t == 'Polygon' else c[0][0] if t == 'MultiPolygon' else []


def lines(geometry):
    return [geometry['coordinates']] if geometry['type'] == 'LineString' else geometry['coordinates']


def named(p):
    return p.get('ref') or p.get('name')


def candidates(network, features):
    route_at = {}
    for f in network:
        for line in lines(f['geometry']):
            for c in line:
                route_at.setdefault(key(c), set()).add(f['properties'].get('name') or f['properties'].get('id') or f['properties']['routeId'].split('--')[-1])

    graph, public_at, walk_shut = {}, {}, {}
    parks = []
    for f in features:
        p, kind = f['properties'], f['properties'].get('highway')
        if p.get('amenity') == 'parking' or kind == 'trailhead':
            if not shut(p, 'motor_vehicle' if kind else 'access'):
                parks.append(f)
        elif f['geometry']['type'] == 'LineString':
            cs = f['geometry']['coordinates']
            closed = shut(p, 'foot')
            for c in cs:
                k = key(c)
                walk_shut[k] = walk_shut.get(k, True) and closed
            if kind in DRIVABLE and not shut(p, 'motorcar', 'motor_vehicle', 'vehicle'):
                for a, b in zip(cs, cs[1:]):
                    a, b = key(a), key(b)
                    d = metres(a, b)
                    graph.setdefault(a, []).append((b, d))
                    graph.setdefault(b, []).append((a, d))
                if kind in PUBLIC and named(p):
                    for c in cs:
                        public_at.setdefault(key(c), p)

    cell = lambda c: (int(c[0] * 500), int(c[1] * 500))
    grid = {}
    for k in route_at:
        grid.setdefault(cell(k), []).append(k)

    def near_route(c):
        x, y = cell(c)
        best = min((metres(c, k), k) for i in (-1, 0, 1) for j in (-1, 0, 1)
                   for k in grid.get((x + i, y + j), [])) if any(
                       grid.get((x + i, y + j)) for i in (-1, 0, 1) for j in (-1, 0, 1)) else (1e9, None)
        return best

    drive = {}
    for k in graph:
        drive.setdefault(cell(k), []).append(k)

    def drive_out(ring):
        """Metres by road from a car park to the first named public road, and that road."""
        x, y = cell(ring[0])
        starts = [k for i in (-1, 0, 1) for j in (-1, 0, 1) for k in drive.get((x + i, y + j), [])
                  if min(metres(k, c) for c in ring) < 40]
        heap = [(0, k) for k in starts]
        done = set()
        while heap:
            d, k = heapq.heappop(heap)
            if k in done:
                continue
            done.add(k)
            if k in public_at:
                return d, public_at[k]
            for n, step in graph[k]:
                if n not in done and d + step < 40000:
                    heapq.heappush(heap, (d + step, n))
        return None

    out = []
    for f in parks:
        ring = points(f['geometry'])
        d, at = min(near_route(c) for c in ring)
        if d > NEAR_M or walk_shut.get(at, False):
            continue
        way = drive_out(ring)
        if not way:
            continue
        lon, lat = (sum(c[i] for c in ring) / len(ring) for i in (0, 1))
        # osmium writes a closed way both as a line and as an area.
        if any(metres((lon, lat), (o['lon'], o['lat'])) < 15 for o in out):
            continue
        out.append({'kind': 'parking', 'osm': f.get('id'), 'name': f['properties'].get('name'), 'lon': round(lon, 5),
                    'lat': round(lat, 5), 'fromRoute': round(d), 'road': named(way[1]), 'toRoad': round(way[0]),
                    'routes': sorted(route_at[at])})
    meets = []
    for k, routes in route_at.items():
        p = public_at.get(k)
        if p and not walk_shut.get(k, False):
            meets.append({'kind': 'road', 'osm': None, 'name': None, 'lon': round(k[0], 5), 'lat': round(k[1], 5), 'fromRoute': 0,
                          'road': ' '.join(x for x in (p.get('ref'), p.get('name')) if x), 'toRoad': 0, 'routes': sorted(routes)})
    # A route along a road shares every point with it: one place per stretch, and none by a car park.
    for m in meets:
        if all(metres((m['lon'], m['lat']), (o['lon'], o['lat'])) > CLUSTER_M for o in out):
            out.append(m)
    return out


def main():
    region, path = sys.argv[1:3]
    network = [f for name in (f'network-{region}', 'route-lines')
               for f in json.loads((ROOT / f'data/{name}.geojson').read_text(encoding='utf-8'))['features']]
    with open(path, encoding='utf-8') as fh:
        features = [json.loads(line) for line in fh]
    found = candidates(network, features)
    if '--json' in sys.argv:
        print(json.dumps(found, ensure_ascii=False))
        return
    for c in found:
        print(f"{c['kind']:8}{c['lon']:.5f} {c['lat']:.5f} {c['osm'] or '':14} {c['name'] or '-'} | {c['road']} {c['toRoad']} m | {c['fromRoute']} m | {'; '.join(c['routes'])[:110]}")


if __name__ == '__main__':
    main()
