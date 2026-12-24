"""What the emergency sheet names along a region's routes, against the walk to it.

    python tools/exits/check_nearest.py <region> <region>.geojsonl <answers.json> [lon,lat ...]

answers.json is what the sheet names at each point (app/scripts/ways-out-answers.ts). This walks the
mapped roads and paths of OpenStreetMap, which the sheet does not have, and says where the answer is a
bad one: the named way out is more than twice as far to walk as another, or no mapped way reaches it.
Beside it stands the place nearest in a straight line, which the sheet named until December 2026. With
no points given it picks three (near a way out, the farthest from one, the highest) and sums up the
whole network. <region>.geojsonl is from osm-extract-exits.sh.
"""
import heapq
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from find_map_exits import ROOT, key, lines, metres  # noqa: E402
from join_network import BESIDE_M, open_ways  # noqa: E402

CAP_M = 25_000  # EXIT_CAP_M, app/src/lib/map/ways-out.ts


def walk_graph(features, network):
    graph = {}
    for line in open_ways(features) + [l for f in network for l in lines(f['geometry'])]:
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
    region, path, answers = sys.argv[1:4]
    given = [tuple(map(float, a.split(','))) for a in sys.argv[4:]]
    read = lambda n: json.loads((ROOT / 'data' / n).read_text(encoding='utf-8'))
    network = read(f'network-{region}.geojson')['features']
    answers = json.loads(Path(answers).read_text(encoding='utf-8'))
    with open(path, encoding='utf-8') as fh:
        graph = walk_graph([json.loads(l) for l in fh], network)
    nodes = list(graph)
    (west, south), (east, north) = (tuple(f(n[i] for n in nodes) for i in (0, 1)) for f in (min, max))
    at = lambda p: (p['lon'], p['lat'])

    def placed(kind):
        """Every place of the kind on this map, with the walk to it from everywhere."""
        out = []
        for f in sorted((ROOT / 'data').glob('exits-*.json')):
            for p in json.loads(f.read_text(encoding='utf-8'))[kind]:
                if not (west < p['lon'] < east and south < p['lat'] < north):
                    continue
                d, n = min((metres(n, at(p)), n) for n in nodes)
                if d < 150 or f.stem == f'exits-{region}':
                    if d > 150:
                        print(f'  {p["name"]}: {d:.0f} m from any mapped road or path')
                    # Every way beside it starts there, as in join_network.py.
                    beside = [(k, metres(k, at(p)), 0) for k in nodes if abs(k[1] - p['lat']) < 0.001 and metres(k, at(p)) < BESIDE_M]
                    out.append((p, walk_from(graph, [(n, d, 0), *beside])))
        return out

    exits, shelters = placed('exits'), placed('shelters')
    km = lambda m: 'no mapped way' if m is None else f'{m / 1000:.1f} km'

    def walk_to(places, name, k):
        return next((w[k][0] if k in w else None for p, w in places if p['name'] == name), None)

    def report(c):
        k = key(c)
        crow = min((p for p, _ in exits), key=lambda p: metres(c, at(p)))
        walks = sorted((w[k][0], p['name']) for p, w in exits if k in w)
        return crow['name'], metres(c, at(crow)), walks[0] if walks else None, answers[f'{json.dumps(c[0])},{json.dumps(c[1])}']

    points = [(c, f['properties']['name']) for f in network for l in lines(f['geometry']) for c in l]
    if given:
        chosen = [('asked', *min(((c, n) for c, n in points), key=lambda t: metres(t[0], g))) for g in given]
    else:
        far = lambda t: min(metres(t[0], at(p)) for p, _ in exits)
        chosen = [('near a start', *min(points, key=lambda t: abs(far(t) - 700))), ('deep in', *max(points, key=far)),
                  ('highest', *max(points, key=lambda t: t[0][2] if len(t[0]) > 2 else 0))]
    for what, c, name in chosen:
        crow, d, best, says = report(c)
        k = key(c)
        print(f'  {what}: {name} {c[1]:.5f},{c[0]:.5f} {c[2] if len(c) > 2 else "?"} m')
        print(f'     straight line: {crow} {km(d)}; on foot {km(walk_to(exits, crow, k))}' + (f'; shortest walk {best[1]} {km(best[0])}' if best else ''))
        for kind, places in (('exit', exits), ('shelter', shelters)):
            n = says[kind]
            print(f'     sheet, {kind}: ' + (n if isinstance(n, str) else f'{n["name"]}, {n["how"]} (truly {km(walk_to(places, n["name"], k))})'))

    seen, last = 0, None
    wrong = {'straight line': {}, 'sheet': {}}
    counts = dict.fromkeys(('walked', 'straight', 'none', 'none, though one can be walked to'), 0)
    for c, name in points:
        if last and metres(c, last) < 250:
            continue
        last = c
        seen += 1
        crow, _, best, says = report(c)
        says = says['exit']
        if says == 'none':
            missed = best and best[0] <= CAP_M
            counts['none, though one can be walked to' if missed else 'none'] += 1
        else:
            counts['straight' if 'straight line;' in says['how'] or says['how'].endswith('straight line') else 'walked'] += 1
        for who, named in (('straight line', crow), ('sheet', None if says == 'none' else says['name'])):
            if not named or not best or best[1] == named:
                continue
            walk = walk_to(exits, named, key(c))
            if walk is None or (walk > 2 * best[0] and walk - best[0] > 1000):
                wrong[who].setdefault((name, named, best[1]), []).append((walk or 9e9, best[0], c))
    print(f'  whole network, {seen} points. The sheet: ' + ', '.join(f'{k} {v}' for k, v in counts.items()))
    for who, cases in wrong.items():
        print(f'  {who}: over twice the shortest walk at {sum(map(len, cases.values()))} points')
        for (name, a, b), v in sorted(cases.items(), key=lambda t: -len(t[1]))[:8]:
            walk, best, c = max(v)
            print(f'     {name} ({len(v)}): {a} {km(None if walk > 8e9 else walk)}; {b} {km(best)}  [{c[1]:.4f},{c[0]:.4f}]')


if __name__ == '__main__':
    main()
