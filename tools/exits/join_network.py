"""How the ways out and shelters are reached from a region's paths over roads and paths the app does not have.

    python tools/exits/join_network.py <region> <region>.geojsonl [--write]

The emergency sheet measures walks over the region's path network. That has the trails but no roads, and
its trails often meet only by a road, so alone it would send a hiker the long way or find no way at all.
This walks OpenStreetMap's roads and paths together with the network from every way out at once (and again
from every shelter), and writes into data/exits-<region>.json, as each place's `joins`, the points where
the shortest walk to it leaves the network: [lon, lat, metres still to walk from there]. With those the
app finds the same walks without the roads. Ways closed on foot are not used. A place with
no mapped way to the network gets none, and the sheet says that no mapped path leads there.
<region>.geojsonl is from osm-extract-exits.sh. Without --write it only prints.
"""
import heapq
import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from find_map_exits import ROOT, key, lines, metres  # noqa: E402

NO_WALKING = {'motorway', 'motorway_link', 'construction', 'proposed'}
# A path by permit or over private land is still a way to walk out for somebody in trouble; one that is shut is not.
CLOSED = {'no', 'military'}
# A place this far from every mapped road and path is not joined to them. Many are the middle of a camp.
ON_WAY_M = 300
# Every way this near a place starts from it, not only the nearest: a car park beside two that OpenStreetMap has not joined.
BESIDE_M = 60
# A trail this much further round than straight across to it is taken to be missing its link to the camp.
MISSING_M = 5000
# On the network's own line: the app finds these for itself (PLACE_LINE_M, app/src/lib/map/ways-out.ts).
PLACE_LINE_M = 100
# A join that would shorten the app's walk by less than this is left out.
WORTH_M = 25
# Well past what the sheet names (SHELTER_CAP_M and EXIT_CAP_M, ways-out.ts), so that it can tell a place too far to
# walk to, across a canyon, from one that no mapped path leads to.
CAP_M = 150_000


def closed(p):
    return (p['foot'] if p.get('foot') else p.get('access')) in CLOSED


def open_ways(features):
    return [f['geometry']['coordinates'] for f in features if f['geometry']['type'] == 'LineString'
            and f['properties'].get('highway') and f['properties']['highway'] not in NO_WALKING and not closed(f['properties'])]


def to_segment(p, a, b):
    """Metres from p to the segment ab, and how far along it the nearest point is."""
    k = metres((0, p[1]), (1, p[1])) / 111320
    ax, ay, bx, by = (a[0] - p[0]) * k, a[1] - p[1], (b[0] - p[0]) * k, b[1] - p[1]
    dx, dy = bx - ax, by - ay
    len2 = dx * dx + dy * dy
    t = max(0, min(1, -(ax * dx + ay * dy) / len2)) if len2 else 0
    return metres(p, (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)), t


class Walks:
    """The network and the open roads and paths, as one graph that knows which pieces are the network's."""

    def __init__(self, network, ways):
        self.graph, self.pieces, self.own = {}, [], set()
        for line in network:
            self.own.update(frozenset((key(a), key(b))) for a, b in zip(line, line[1:]))
        self.on_network = {key(c) for line in network for c in line}
        for line in [*network, *ways]:
            for a, b in zip(line, line[1:]):
                a, b = key(a), key(b)
                if a == b:
                    continue
                d = metres(a, b)
                own = frozenset((a, b)) in self.own
                self.graph.setdefault(a, []).append((b, d, own))
                self.graph.setdefault(b, []).append((a, d, own))
                self.pieces.append((a, b, own))

    def starts(self, p, by_road):
        """
        The points a walk from a place begins at: (metres, point, over the network's own line). A place a car
        can reach is also taken to be joined to the nearest trail within ON_WAY_M when the map has no short way
        to it: a trail is sometimes mapped only up to the edge of the camp it starts from.
        """
        x, y, near = *p, 0.004
        found = sorted(((*to_segment(p, a, b), a, b, own) for a, b, own in self.pieces
                     if min(a[0], b[0]) - near < x < max(a[0], b[0]) + near and min(a[1], b[1]) - near < y < max(a[1], b[1]) + near))
        chosen = [f for i, f in enumerate(found) if f[0] <= (BESIDE_M if i else ON_WAY_M)]
        trail = next((f for f in found if f[4] and f[0] <= ON_WAY_M), None)
        if by_road and trail and trail not in chosen and not self.reaches(self.begin(chosen, trail), {trail[2], trail[3]}):
            chosen.append(trail)
        return self.begin(chosen, trail)

    def reaches(self, starts, ends):
        heap, done = [(d, k) for d, k, _ in starts], set()
        heapq.heapify(heap)
        while heap:
            d, k = heapq.heappop(heap)
            if k in done or d > MISSING_M:
                continue
            if k in ends:
                return True
            done.add(k)
            for n, step, _ in self.graph[k]:
                if n not in done:
                    heapq.heappush(heap, (d + step, n))
        return False

    @staticmethod
    def begin(chosen, trail):
        out = []
        for gap, t, a, b, own in chosen:
            # The app starts a place on the one line of the network nearest to it.
            own = (gap, t, a, b, own) == trail and gap <= PLACE_LINE_M
            whole = metres(a, b)
            out += [(gap + whole * t, a, own), (gap + whole * (1 - t), b, own)]
        return out

    def joins(self, places, cap, by_road=True):
        """Per place, where the shortest walks to it leave the network, nearest first."""
        heap = [(d, not own, k, i) for i, p in enumerate(places) for d, k, own in self.starts((p['lon'], p['lat']), by_road)]
        heapq.heapify(heap)
        done, out = set(), [[] for _ in places]
        # What the app will make of each point with the joins written so far.
        app = {}
        while heap:
            d, off, k, i = heapq.heappop(heap)
            if k in done or d > cap:
                continue
            done.add(k)
            if k in self.on_network:
                along = min((app[n] + step for n, step, own in self.graph[k] if own and n in app), default=9e9)
                if off and along - d > WORTH_M:
                    out[i].append([k[0], k[1], round(d)])
                    along = d
                app[k] = d if not off else along
            for n, step, own in self.graph[k]:
                if n not in done:
                    heapq.heappush(heap, (d + step, not own, n, i))
        return out


def write(file, data):
    """Puts each place's `joins` after its lat and leaves the rest of the hand-kept file as it is."""
    text = re.sub(r', "joins": \[\[.*?\]\]', '', file.read_text(encoding='utf-8'))
    for place in data['exits'] + data['shelters']:
        if 'joins' not in place:
            continue
        at = f'"name": {json.dumps(place["name"], ensure_ascii=False)}, "lon": {place["lon"]}, "lat": {place["lat"]}'
        assert text.count(at) == 1, place['name']
        text = text.replace(at, f'{at}, "joins": {json.dumps(place["joins"], separators=(",", ":"))}')
    assert json.loads(text) == data
    file.write_text(text, encoding='utf-8', newline='\n')


def main():
    region, path = sys.argv[1:3]
    network = [l for f in json.loads((ROOT / f'data/network-{region}.geojson').read_text(encoding='utf-8'))['features'] for l in lines(f['geometry'])]
    with open(path, encoding='utf-8') as fh:
        walks = Walks(network, open_ways(json.loads(line) for line in fh))
    file = ROOT / f'data/exits-{region}.json'
    data = json.loads(file.read_text(encoding='utf-8'))
    for kind in ('exits', 'shelters'):
        for place, found in zip(data[kind], walks.joins(data[kind], CAP_M, kind == 'exits')):
            place.pop('joins', None)
            if found:
                place['joins'] = found
            print(f'  {kind[:-1]} {place["name"]}: {len(found)} joins' + (f', nearest after {found[0][2]} m' if found else ''))
    if '--write' in sys.argv:
        write(file, data)


if __name__ == '__main__':
    main()
