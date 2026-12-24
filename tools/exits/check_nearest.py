"""What the emergency sheet would name along a region's routes, against the walk to it.

    python tools/exits/check_nearest.py <region> <region>.geojsonl [lon,lat ...]

The sheet measures in a straight line. This walks the mapped roads and paths too, and says where the
straight-line answer is a bad one: the named way out is more than twice as far to walk as another, or
no mapped path reaches it. With no points given it picks three (near a way out, the farthest from
one, the highest) and sums up the whole network. <region>.geojsonl is from osm-extract-exits.sh.
"""
import heapq
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from find_map_exits import ROOT, key, lines, metres  # noqa: E402

NO_WALKING = {'motorway', 'motorway_link', 'construction', 'proposed'}


def walk_graph(features, network):
    graph = {}
    ways = [f['geometry']['coordinates'] for f in features
            if f['geometry']['type'] == 'LineString' and f['properties'].get('highway') not in NO_WALKING | {None}]
    for line in ways + [l for f in network for l in lines(f['geometry'])]:
        for a, b in zip(line, line[1:]):
            a, b = key(a), key(b)
            d = metres(a, b)
            graph.setdefault(a, []).append((b, d))
            graph.setdefault(b, []).append((a, d))
    return graph


def walk_from(graph, starts):
    """Metres on foot from the nearest of `starts` to every point that can be reached, and from which."""
    heap = [(d, k, i) for k, d, i in starts]
    heapq.heapify(heap)
    seen = {}
    while heap:
        d, k, i = heapq.heappop(heap)
        if k in seen:
            continue
        seen[k] = (d, i)
        for n, step in graph[k]:
            if n not in seen:
                heapq.heappush(heap, (d + step, n, i))
    return seen


def main():
    region, path = sys.argv[1:3]
    given = [tuple(map(float, a.split(','))) for a in sys.argv[3:]]
    read = lambda n: json.loads((ROOT / 'data' / n).read_text(encoding='utf-8'))
    network = read(f'network-{region}.geojson')['features']
    places = read(f'exits-{region}.json')
    with open(path, encoding='utf-8') as fh:
        graph = walk_graph([json.loads(l) for l in fh], network)
    nodes = list(graph)
    at = lambda p: (p['lon'], p['lat'])
    snap = [min((metres(n, at(p)), n) for n in nodes) for p in places['exits']]
    for p, (d, _) in zip(places['exits'], snap):
        if d > 150:
            print(f'  {p["name"]}: {d:.0f} m from any mapped road or path')
    each = [walk_from(graph, [(n, d, 0)]) for d, n in snap]
    exits = places['exits']

    def report(c):
        k = key(c)
        crow = min(range(len(exits)), key=lambda i: metres(c, at(exits[i])))
        walks = sorted((w[k][0], i) for i, w in enumerate(each) if k in w)
        return crow, metres(c, at(exits[crow])), each[crow].get(k, (None,))[0], walks[0] if walks else None

    points = [(c, f['properties']['name']) for f in network for l in lines(f['geometry']) for c in l]
    if given:
        chosen = [('asked', *min(((c, n) for c, n in points), key=lambda t: metres(t[0], g))) for g in given]
    else:
        far = lambda t: min(metres(t[0], at(e)) for e in exits)
        chosen = [('near a start', *min(points, key=lambda t: abs(far(t) - 700))), ('deep in', *max(points, key=far)),
                  ('highest', *max(points, key=lambda t: t[0][2] if len(t[0]) > 2 else 0))]
    for what, c, name in chosen:
        crow, d, walk, best = report(c)
        shelter = min(places['shelters'], key=lambda s: metres(c, at(s)), default=None)
        print(f'  {what}: {name} {c[1]:.5f},{c[0]:.5f} {c[2] if len(c) > 2 else "?"} m')
        print(f'     sheet: {exits[crow]["name"]} {d/1000:.1f} km; on foot {"no mapped way" if walk is None else f"{walk/1000:.1f} km"}'
              + (f'; shortest walk {exits[best[1]]["name"]} {best[0]/1000:.1f} km' if best and best[1] != crow else ''))
        if shelter:
            print(f'     shelter: {shelter["name"]} {metres(c, at(shelter))/1000:.1f} km')

    seen, bad, worst = 0, 0, {}
    last = None
    for c, name in points:
        if last and metres(c, last) < 250:
            continue
        last = c
        seen += 1
        crow, d, walk, best = report(c)
        if best and best[1] != crow and (walk is None or walk > 2 * best[0]) and (walk is None or walk - best[0] > 1000):
            bad += 1
            k = (name, exits[crow]['name'], exits[best[1]]['name'])
            worst.setdefault(k, []).append((walk or 9e9, d, best[0], c))
    print(f'  whole network: {bad} of {seen} points where the named way out is over twice the shortest walk')
    for (name, a, b), v in sorted(worst.items(), key=lambda t: -len(t[1]))[:6]:
        walk, d, best, c = max(v)
        print(f'     {name} ({len(v)}): {a} {d/1000:.1f} km off, {"no mapped way" if walk > 8e9 else f"{walk/1000:.1f} km on foot"}; {b} {best/1000:.1f} km on foot  [{c[1]:.4f},{c[0]:.4f}]')


if __name__ == '__main__':
    main()
