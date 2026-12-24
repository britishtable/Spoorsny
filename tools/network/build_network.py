"""Build data/network-<region>.geojson from a route spec, OSM and the DEM.

Usage:
  python tools/network/build_network.py <spec.json>[,<spec2.json>] <osm.geojson> <dem.npy> W S E N <out.geojson>
  python tools/network/build_network.py --add <network.geojson> <osm-routes.json> <dem.npy> W S E N
    (osm_relations.py's routes appended; the existing lines kept exactly as they are)
  python tools/network/build_network.py --heights-only <network.geojson> <dem.npy> W S E N
    (heights onto the existing lines in place, and the unjoined ends listed; no OSM)
  python tools/network/build_network.py --replace-legs <network.geojson> <spec.json> <dem.npy> W S E N <id>[,<id>]
    (only the named features made again from their gpx legs in the spec; every other line kept exactly)

<osm.geojson> is `osmium export --add-unique-id=type_id` of the region; <dem.npy> is the
region DEM warped to the bbox W S E N (see the export step in the README).

Each spec route is a list of legs, and each leg becomes ONE feature with one basis:
  {"osm": [[lon, lat], ...]}     shortest walk over OSM ways through the points, in order.
                                 A point more than SNAP_M from any way node fails the build:
                                 a leg that has to jump to reach the map is not an osm leg.
  {"approx": [[lon, lat], ...]}  least-time line over the DEM through the points (Tobler's
                                 hiking function, cliffs penalised). It is a guess at the line
                                 the description implies, and is labelled so on the map.
"""
import copy
import heapq
import json
import math
import sys

import networkx as nx
import numpy as np

SNAP_M = 120
WALKABLE = {'path', 'footway', 'steps', 'bridleway', 'track', 'unclassified', 'service', 'residential', 'tertiary'}
LAT0 = math.radians(-33.4)
MX = 111320 * math.cos(LAT0)  # metres per degree of longitude here
MY = 110540


def set_latitude(lat):
    """Measure at this latitude: main() calls it with the region's bbox centre, so a region far
    from the Cape (the Magaliesberg at 25.8 S) is not measured with the Cape's degree of longitude."""
    global LAT0, MX
    LAT0 = math.radians(lat)
    MX = 111320 * math.cos(LAT0)


def metres(a, b):
    return math.hypot((a[0] - b[0]) * MX, (a[1] - b[1]) * MY)


def load_graph(path):
    g = nx.Graph()
    fc = json.load(open(path, encoding='utf-8'))
    for f in fc['features']:
        p, geom = f['properties'], f['geometry']
        if geom['type'] != 'LineString' or p.get('highway') not in WALKABLE:
            continue
        # Closed to everyone means closed; private reserve tracks stay, as booked access exists.
        if p.get('access') == 'no' and p.get('foot') not in ('yes', 'permissive', 'designated'):
            continue
        c = [tuple(round(v, 7) for v in xy[:2]) for xy in geom['coordinates']]
        for a, b in zip(c, c[1:]):
            g.add_edge(a, b, w=metres(a, b), way=f['id'])
    return g


def snap(g, nodes, pt):
    d = np.hypot((nodes[:, 0] - pt[0]) * MX, (nodes[:, 1] - pt[1]) * MY)
    i = int(np.argmin(d))
    return tuple(nodes[i]), float(d[i])


def osm_leg(g, nodes, pts):
    line, ways, snaps = [], [], []
    for a, b in zip(pts, pts[1:]):
        na, da = snap(g, nodes, a)
        nb, db = snap(g, nodes, b)
        snaps += [round(da), round(db)]
        if max(da, db) > SNAP_M:
            raise SystemExit(f'osm leg point {a if da > db else b} is {max(da, db):.0f} m from any way')
        seg = nx.shortest_path(g, na, nb, weight='w')
        for u, v in zip(seg, seg[1:]):
            w = g[u][v]['way']
            if not ways or ways[-1] != w:
                ways.append(w)
        line += seg if not line else seg[1:]
    return [list(p) for p in line], ways, snaps


def river_leg(osm_path, way_id, between):
    """The mapped river between the points nearest `between`, joined to them by a straight bit."""
    fc = json.load(open(osm_path, encoding='utf-8'))
    c = next(f['geometry']['coordinates'] for f in fc['features'] if f['id'] == way_id)
    a, b = between
    ia = min(range(len(c)), key=lambda i: metres(c[i], a))
    ib = min(range(len(c)), key=lambda i: metres(c[i], b))
    seg = c[ia:ib + 1] if ia <= ib else c[ib:ia + 1][::-1]
    return [list(a)] + [list(p[:2]) for p in seg] + [list(b)]


class Dem:
    def __init__(self, path, W, S, E, N):
        self.a = np.load(path).astype(float)
        self.W, self.S, self.E, self.N = W, S, E, N
        self.h, self.w = self.a.shape
        self.dx = (E - W) / self.w
        self.dy = (N - S) / self.h

    def rc(self, lon, lat):
        return int((self.N - lat) / self.dy), int((lon - self.W) / self.dx)

    def xy(self, r, c):
        return [self.W + (c + 0.5) * self.dx, self.N - (r + 0.5) * self.dy]

    def least_time(self, a, b, margin=0.012, min_ele=None):
        """Dijkstra on an 8-connected window around a and b. Tobler time, cliffs x10.

        min_ele keeps the line above a height (x50 cost below it): for a traverse the
        description says stays high, where the cheapest line would drop into a valley."""
        r0, c0 = self.rc(min(a[0], b[0]) - margin, max(a[1], b[1]) + margin)
        r1, c1 = self.rc(max(a[0], b[0]) + margin, min(a[1], b[1]) - margin)
        r0, c0 = max(r0, 0), max(c0, 0)
        r1, c1 = min(r1, self.h - 1), min(c1, self.w - 1)
        sub = self.a[r0:r1 + 1, c0:c1 + 1]
        H, Wd = sub.shape
        sr, sc = self.rc(*a)
        tr, tc = self.rc(*b)
        sr, sc, tr, tc = sr - r0, sc - c0, tr - r0, tc - c0
        px, py = self.dx * MX, self.dy * MY
        dist = np.full(sub.shape, np.inf)
        prev = {}
        dist[sr, sc] = 0
        q = [(0.0, sr, sc)]
        steps = [(-1, -1), (-1, 0), (-1, 1), (0, -1), (0, 1), (1, -1), (1, 0), (1, 1)]
        while q:
            t, r, c = heapq.heappop(q)
            if (r, c) == (tr, tc):
                break
            if t > dist[r, c]:
                continue
            for dr, dc in steps:
                nr, nc = r + dr, c + dc
                if not (0 <= nr < H and 0 <= nc < Wd):
                    continue
                run = math.hypot(dr * py, dc * px)
                s = (sub[nr, nc] - sub[r, c]) / run
                speed = 6 * math.exp(-3.5 * abs(s + 0.05))  # km/h, Tobler
                cost = run / (speed * 1000 / 3600)
                if abs(s) > 1.0:  # steeper than 45 degrees: cliff or near it
                    cost *= 10
                if min_ele is not None and sub[nr, nc] < min_ele:
                    cost *= 50
                nt = t + cost
                if nt < dist[nr, nc]:
                    dist[nr, nc] = nt
                    prev[(nr, nc)] = (r, c)
                    heapq.heappush(q, (nt, nr, nc))
        path, cur = [], (tr, tc)
        while cur != (sr, sc):
            path.append(cur)
            cur = prev[cur]
        path.append((sr, sc))
        path.reverse()
        return [self.xy(r + r0, c + c0) for r, c in path]


def simplify(pts, tol_m=12):
    """Douglas-Peucker in metres."""
    if len(pts) < 3:
        return pts
    a, b = pts[0], pts[-1]
    ab = ((b[0] - a[0]) * MX, (b[1] - a[1]) * MY)
    L = math.hypot(*ab) or 1e-9
    best, idx = 0, 0
    for i, p in enumerate(pts[1:-1], 1):
        ap = ((p[0] - a[0]) * MX, (p[1] - a[1]) * MY)
        d = abs(ab[0] * ap[1] - ab[1] * ap[0]) / L
        if d > best:
            best, idx = d, i
    if best <= tol_m:
        return [a, b]
    return simplify(pts[:idx + 1], tol_m)[:-1] + simplify(pts[idx:], tol_m)


def chaikin(pts, rounds=3):
    """Rounds off the grid's 45-degree steps; endpoints stay put."""
    for _ in range(rounds):
        out = [pts[0]]
        for a, b in zip(pts, pts[1:]):
            out.append([0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]])
            out.append([0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1]])
        out.append(pts[-1])
        pts = out
    return pts


def seg_dist(p, a, b):
    """Metres from p to segment ab, and the nearest point on it."""
    ax, ay, bx, by = a[0] * MX, a[1] * MY, b[0] * MX, b[1] * MY
    px, py = p[0] * MX, p[1] * MY
    dx, dy = bx - ax, by - ay
    t = 0 if dx == dy == 0 else max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)))
    qx, qy = ax + t * dx, ay + t * dy
    return math.hypot(px - qx, py - qy), [qx / MX, qy / MY]


def nearest_on(p, lines):
    best = (float('inf'), None)
    for line in lines:
        for a, b in zip(line, line[1:]):
            d, q = seg_dist(p, a, b)
            if d < best[0]:
                best = (d, q)
    return best


def trim_overlap(line, others, near_m=50, min_run_m=150, hub_m=150):
    """Drops a run at either end that lies along another route, and joins the line to it there.
    Routes that start or end at the same place as this end (a hut, a peak) are not overlaps:
    lines naturally converge on a shared place."""
    for _ in range(2):
        along = [o for o in others if min(metres(o[0], line[0]), metres(o[-1], line[0])) > hub_m]
        run, i = 0.0, 0
        while along and i < len(line) - 2 and nearest_on(line[i], along)[0] < near_m:
            run += metres(line[i], line[i + 1])
            i += 1
        if run >= min_run_m:
            line = [nearest_on(line[i], along)[1]] + line[i:]
        line = line[::-1]
    return line


def approx_line(d, leg):
    """Least-time pieces between consecutive landmarks, each smoothed on its own so the line
    passes exactly through every landmark the description names."""
    pts = leg['approx']
    line = []
    for a, b in zip(pts, pts[1:]):
        seg = d.least_time(a, b, min_ele=leg.get('min_ele'))
        seg[0], seg[-1] = list(a), list(b)
        seg = simplify(chaikin(simplify(seg, 20)), 4)
        line += seg if not line else seg[1:]
    return line


def densify_3d(d, line, step=30):
    """The line every ~step m, each point with a smoothed DEM height as its third value: what the
    app's trip progress reads climb-left from, consistent with profile()'s ascent."""
    pts = [line[0]]
    for a, b in zip(line, line[1:]):
        n = max(1, int(metres(a, b) // step))
        pts += [[a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n] for k in range(1, n + 1)]
    e = np.array([d.a[d.rc(*p)] for p in pts], float)
    if len(e) >= 5:
        e = np.convolve(np.pad(e, 2, mode='edge'), np.ones(5) / 5, mode='valid')
    return [[round(p[0], 6), round(p[1], 6), round(float(z), 1)] for p, z in zip(pts, e)]


def add_heights(fc, d):
    """Every line densified to ~30 m with a DEM height on each point, as the trip layer has:
    the app's routing reads the climb along a route from these."""
    for f in fc['features']:
        f['geometry']['coordinates'] = densify_3d(d, [c[:2] for c in f['geometry']['coordinates']])
    return fc


def unjoined_ends(fc, within_m):
    """(id, 'start'|'end', coordinate) for each line end with no other line within `within_m`.
    The app joins ends that close; the rest are trailheads or breaks, listed to be read."""
    out = []
    feats = fc['features']
    for f in feats:
        coords = f['geometry']['coordinates']
        others = [o['geometry']['coordinates'] for o in feats if o is not f]
        for which, c in (('start', coords[0]), ('end', coords[-1])):
            if nearest_on(c, others)[0] > within_m:
                out.append((f['properties'].get('id'), which, c[:2]))
    return out


def profile(d, line, step=30):
    """Distance, ascent and descent along a line from the DEM, sampled every `step` m and smoothed."""
    pts = [line[0]]
    for a, b in zip(line, line[1:]):
        n = max(1, int(metres(a, b) // step))
        pts += [[a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n] for k in range(1, n + 1)]
    e = np.array([d.a[d.rc(*p)] for p in pts], float)
    if len(e) >= 5:
        e = np.convolve(np.pad(e, 2, mode='edge'), np.ones(5) / 5, mode='valid')
    dist = sum(metres(a, b) for a, b in zip(line, line[1:]))
    diff = np.diff(e)
    return round(dist), round(float(diff[diff > 0].sum())), round(float(-diff[diff < 0].sum()))


def slice_route(feats, route, a, b):
    """The part of a route's line between the vertices nearest a and b, in the a-to-b direction."""
    line = []
    for f in feats:
        if f['properties']['route'] == route:
            c = f['geometry']['coordinates']
            line += c if not line else c[1:]
    if not line:
        raise SystemExit(f'trip: no route {route}')
    ia = min(range(len(line)), key=lambda i: metres(line[i], a))
    ib = min(range(len(line)), key=lambda i: metres(line[i], b))
    for pt, i in ((a, ia), (b, ib)):
        if metres(line[i], pt) > 200:
            raise SystemExit(f'trip: {pt} is {metres(line[i], pt):.0f} m from route {route}')
    return line[ia:ib + 1] if ia <= ib else line[ib:ia + 1][::-1]


def gpx_points(text):
    """Every <trkpt> in some GPX text as (lon, lat, time or None), attributes in either order."""
    import re
    from datetime import datetime
    out = []
    for m in re.finditer(r'<trkpt\b([^>]*?)(/>|>(.*?)</trkpt>)', text, re.S):
        attrs = dict(re.findall(r'(lat|lon)\s*=\s*"([^"]+)"', m.group(1)))
        t = re.search(r'<time>([^<]+)</time>', m.group(3) or '')
        when = datetime.fromisoformat(t.group(1).strip().replace('Z', '+00:00')) if t else None
        out.append((float(attrs['lon']), float(attrs['lat']), when))
    return out



def local_day(when):
    """The South African calendar day of a fix time."""
    from datetime import timedelta, timezone
    return when.astimezone(timezone(timedelta(hours=2))).date().isoformat()


def gpx_track(path, name=None, day=None):
    """One <trk> from a GPX file (by name, or the first), as [lon, lat] points; with `day`,
    only that local day's points."""
    import re
    text = open(path, encoding='utf-8').read()
    for trk in re.findall(r'<trk>(.*?)</trk>', text, re.S):
        m = re.search(r'<name>(.*?)</name>', trk)
        if name is None or (m and m.group(1).strip() == name):
            pts = gpx_points(trk)
            if day is not None:
                pts = [p for p in pts if p[2] is not None and local_day(p[2]) == day]
            return [[lo, la] for lo, la, _ in pts]
    raise SystemExit(f'trip: no track "{name}" in {path}')


def segments_cross(p1, p2, q1, q2):
    def orient(a, b, c):
        return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    d1, d2 = orient(q1, q2, p1), orient(q1, q2, p2)
    d3, d4 = orient(p1, p2, q1), orient(p1, p2, q2)
    return d1 * d2 < 0 and d3 * d4 < 0


def streams_crossed(line, waterways):
    """Mapped rivers and streams a day's line crosses: (count, seasonal count, names)."""
    lo = [min(c[0] for c in line), min(c[1] for c in line), max(c[0] for c in line), max(c[1] for c in line)]
    hits = {}
    for w in waterways:
        c = w['geometry']['coordinates']
        if max(x for x, _ in c) < lo[0] or min(x for x, _ in c) > lo[2] or max(y for _, y in c) < lo[1] or min(y for _, y in c) > lo[3]:
            continue
        for a, b in zip(line, line[1:]):
            if any(segments_cross(a, b, q1, q2) for q1, q2 in zip(c, c[1:])):
                hits[w['id']] = w['properties']
                break
    names = sorted({p['name'] for p in hits.values() if p.get('name')})
    seasonal = sum(1 for p in hits.values() if p.get('intermittent') == 'yes')
    return len(hits), seasonal, names


def build_trip(trip_path, feats, d, out, osm_path=None):
    trip = json.load(open(trip_path, encoding='utf-8'))
    base = trip_path.rsplit('/', 1)[0] if '/' in trip_path else '.'
    waterways = []
    if osm_path:
        waterways = [f for f in json.load(open(osm_path, encoding='utf-8'))['features']
                     if f['geometry']['type'] == 'LineString' and f['properties'].get('waterway') in ('river', 'stream')]
    days = []
    for n, day in enumerate(trip['days']):
        line = []
        for part in day['parts']:
            if 'gpx' in part:
                seg = gpx_track(part['gpx'], part['track'])
            else:
                seg = slice_route(feats, part['route'], part['from'], part['to'])
            line += seg if not line else seg[1:]
        dist, up, down = profile(d, line)
        props = {k: day[k] for k in ('id', 'label', 'date', 'note', 'water', 'source') if k in day}
        props.update(order=n, distanceM=dist, ascentM=up, descentM=down,
                     routes=[p.get('route') or p.get('track') for p in day['parts']])
        if waterways:
            count, seasonal, names = streams_crossed(line, waterways)
            props.update(streamsCrossed=count, streamsSeasonal=seasonal, streamNames=names)
        days.append({'type': 'Feature', 'properties': props,
                     'geometry': {'type': 'LineString', 'coordinates': densify_3d(d, [p[:2] for p in line])}})
        print(f"trip {day['id']}: {dist / 1000:.1f} km, +{up} -{down} m")
    json.dump({'type': 'FeatureCollection', 'name': trip.get('name'), 'features': days},
              open(out, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)


def write_network(fc, d, out):
    """Heights on every line, the unjoined ends printed, then the file."""
    add_heights(fc, d)
    for fid, which, c in unjoined_ends(fc, 25):
        print(f'unjoined: {fid} {which} {c[0]:.6f},{c[1]:.6f}')
    json.dump(fc, open(out, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print(f"{len(fc['features'])} features -> {out}")


def add_routes(fc, routes, d):
    """`fc` with `routes` (osm_relations.py's) appended. The existing features are left exactly
    as they are, heights and all, and a route that repeats one of them is dropped."""
    existing = [[c[:2] for c in f['geometry']['coordinates']] for f in fc['features']]
    keep = [r for r in routes
            if not (existing and all(overlaps_existing(leg['line'], existing) >= 0.8 for leg in r['legs']))]
    for r in routes:
        if r not in keep:
            print(f"{r['id']} {r['name']}: dropped, an existing line already covers it")
    new = {'type': 'FeatureCollection', 'features': build_features(keep, None, None, d, None)}
    add_heights(new, d)
    fc['features'] += new['features']
    return fc


def main():
    if sys.argv[1] == '--add':
        # OSM routes appended to a network as it is, without rebuilding its hand-built lines
        # (a rebuild redraws the approximate ones over whatever DEM grid it is given).
        path, spec, dem, W, S, E, N = sys.argv[2:9]
        set_latitude((float(S) + float(N)) / 2)
        fc = json.load(open(path, encoding='utf-8'))
        fc = add_routes(fc, json.load(open(spec, encoding='utf-8'))['routes'], Dem(dem, float(W), float(S), float(E), float(N)))
        for fid, which, c in unjoined_ends(fc, 25):
            print(f'unjoined: {fid} {which} {c[0]:.6f},{c[1]:.6f}')
        json.dump(fc, open(path, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
        print(f"{len(fc['features'])} features -> {path}")
        return
    if sys.argv[1] == '--replace-legs':
        # Named legs made again from the spec (a walked line replacing a guess), the rest untouched.
        path, spec, dem, W, S, E, N, ids = sys.argv[2:10]
        set_latitude((float(S) + float(N)) / 2)
        fc = json.load(open(path, encoding='utf-8'))
        routes = json.load(open(spec, encoding='utf-8'))['routes']
        fc = replace_legs(fc, routes, ids.split(','), Dem(dem, float(W), float(S), float(E), float(N)))
        for fid, which, c in unjoined_ends(fc, 25):
            print(f'unjoined: {fid} {which} {c[0]:.6f},{c[1]:.6f}')
        json.dump(fc, open(path, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
        print(f"{len(fc['features'])} features -> {path}")
        return
    if sys.argv[1] == '--heights-only':
        # The existing lines as they are, given heights: no OSM, no re-routing.
        path, dem, W, S, E, N = sys.argv[2:8]
        set_latitude((float(S) + float(N)) / 2)
        fc = json.load(open(path, encoding='utf-8'))
        write_network(fc, Dem(dem, float(W), float(S), float(E), float(N)), path)
        return
    spec, osm, dem, W, S, E, N, out = sys.argv[1:9]
    set_latitude((float(S) + float(N)) / 2)
    trip_spec, trip_out = (sys.argv[9], sys.argv[10]) if len(sys.argv) > 10 else (None, None)
    # Several specs may be given, comma-separated: the hand-written one, then osm_relations.py's.
    routes = [r for path in spec.split(',') for r in json.load(open(path, encoding='utf-8'))['routes']]
    g = load_graph(osm)
    nodes = np.array(list(g.nodes))
    d = Dem(dem, float(W), float(S), float(E), float(N))
    feats = build_features(routes, g, nodes, d, osm)
    write_network(copy.deepcopy({'type': 'FeatureCollection', 'features': feats}), d, out)
    if trip_spec:
        build_trip(trip_spec, feats, d, trip_out, osm)


def overlaps_existing(line, others, within_m=30, step_m=10):
    """The share of `line`'s length that lies within `within_m` of any of the `others` lines."""
    samples = []
    for a, b in zip(line, line[1:]):
        n = max(1, int(metres(a, b) // step_m))
        samples += [[a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n] for i in range(n)]
    samples.append(line[-1])
    segs = [(a, b) for o in others for a, b in zip(o, o[1:])]
    if not segs:
        return 0.0

    def near(p):
        for a, b in segs:
            k = math.cos(math.radians(p[1])) * 111_320
            ax, ay, bx, by = (a[0] - p[0]) * k, (a[1] - p[1]) * 110_900, (b[0] - p[0]) * k, (b[1] - p[1]) * 110_900
            dx, dy = bx - ax, by - ay
            t = 0 if dx == dy == 0 else max(0, min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy)))
            if math.hypot(ax + t * dx, ay + t * dy) <= within_m:
                return True
        return False
    return sum(near(p) for p in samples) / len(samples)


def from_osm(props):
    """Is this feature one of OSM's own routes (a relation or a named path), not a hand-built line?"""
    return 'osmRelation' in props or 'osmWay' in props


def gpx_leg(leg):
    """A gpx leg's line and how many track points it was made from. With `between`, the stretch of the
    track between the points nearest the two, which then end exactly on them: they are the leg's own
    ends, where other lines meet it."""
    pts = gpx_track(leg['gpx'], leg.get('track'), leg.get('day'))
    if 'until' in leg:  # an out-and-back track, kept to its turning point
        pts = pts[:min(range(len(pts)), key=lambda i: metres(pts[i], leg['until'])) + 1]
    if 'between' in leg:  # the stretch of a recorded day between two points
        a, b = leg['between']
        ia = min(range(len(pts)), key=lambda i: metres(pts[i], a))
        ib = min(range(len(pts)), key=lambda i: metres(pts[i], b))
        pts = pts[ia:ib + 1] if ia <= ib else pts[ib:ia + 1][::-1]
        pts = [list(a)] + pts[1:-1] + [list(b)] if len(pts) >= 2 else [list(a), list(b)]
    return simplify(pts, 4), len(pts)


def replace_legs(fc, routes, ids, d):
    """`fc` with only the features `ids` made again from their spec legs (gpx legs), heights and all.
    Every other feature is left exactly as it is: no OSM, no DEM routing, nothing else redrawn."""
    by_id = {f['properties']['id']: f for f in fc['features']}
    touched = set()
    for fid in ids:
        f = by_id[fid]
        p = f['properties']
        r = next(r for r in routes if r['id'] == p['route'])
        i = next(i for i in range(len(r['legs'])) if (r['id'] if len(r['legs']) == 1 else f"{r['id']}-{i + 1}") == fid)
        leg = r['legs'][i]
        if 'gpx' not in leg:
            raise SystemExit(f'{fid}: its spec leg is not a gpx leg')
        line, n = gpx_leg(leg)
        line = [[round(x, 6), round(y, 6)] for x, y in line]
        f['geometry']['coordinates'] = densify_3d(d, line)
        p['basis'] = 'track'
        p['source'] = r.get('source', '') + f" Recorded GPX: {leg['gpx'].rsplit('/', 1)[-1]}"
        note = leg.get('note', r.get('note'))
        if note is None:
            p.pop('note', None)
        else:
            p['note'] = note
        touched.add(p['route'])
        print(f'{fid}: track, {n} points -> {len(line)}')
    for route in touched:
        group = [f for f in fc['features'] if f['properties']['route'] == route]
        bases = {f['properties']['basis'] for f in group}
        for f in group:
            f['properties']['routeBasis'] = next(iter(bases)) if len(bases) == 1 else 'mixed'
    return fc


def build_features(routes, g, nodes, d, osm):
    """Each spec route's legs as features, settled against each other and rounded."""
    # Hand-built routes first: a route from OSM (osm_relations.py) that repeats one gives way to it.
    feats = []
    # Then OSM's route relations, then its named paths (osm_named_paths.py): a named path that
    # repeats either kind gives way too.
    rank = lambda r: 0 if 'osm' not in r else 2 if 'way' in r['osm'] else 1
    for r in sorted(routes, key=rank):
        bases = set()
        is_path = rank(r) == 2
        hand = [f['geometry']['coordinates'] for f in feats if is_path or not from_osm(f['properties'])]
        if 'osm' in r and hand and all(overlaps_existing(leg['line'], hand) >= 0.8 for leg in r['legs']):
            print(f"{r['id']} {r['name']}: dropped, {'an earlier' if is_path else 'a hand-built'} line already covers it")
            continue
        for i, leg in enumerate(r['legs']):
            props = {'id': r['id'] if len(r['legs']) == 1 else f"{r['id']}-{i + 1}", 'route': r['id'],
                     'name': leg.get('name', r['name']), 'from': leg.get('from', r['from'] if i == 0 else None),
                     'to': leg.get('to', r['to'] if i == len(r['legs']) - 1 else None),
                     'source': r.get('source', '')}
            props = {k: v for k, v in props.items() if v is not None}
            if 'note' in leg or 'note' in r:
                props['note'] = leg.get('note', r.get('note'))
            if 'osm' in r:
                if 'way' in r['osm']:
                    props['osmWay'] = r['osm']['way']
                else:
                    props['osmRelation'] = r['osm']['relation']
                for k in ('website', 'sac'):
                    if k in r['osm']:
                        props[k] = r['osm'][k]
            if 'line' in leg:  # a line already made from mapped ways (osm_relations.py)
                line = [list(c[:2]) for c in leg['line']]
                props['basis'] = 'osm'
            elif 'gpx' in leg:
                line, n = gpx_leg(leg)
                props['basis'] = 'track'
                props['source'] += f" Recorded GPX: {leg['gpx'].rsplit('/', 1)[-1]}"
                print(f"{props['id']}: track, {n} points -> {len(line)}")
            elif 'river' in leg:
                line = river_leg(osm, leg['river'], leg['between'])
                props['basis'] = 'approximate'
            elif 'osm' in leg:
                line, ways, snaps = osm_leg(g, nodes, leg['osm'])
                props['basis'] = 'osm'
                props['source'] += f" OSM ways {', '.join(ways)}"
                print(f"{props['id']}: osm, {len(ways)} ways, snaps {snaps} m")
            else:
                line = approx_line(d, leg)
                props['basis'] = 'approximate'
            bases.add(props['basis'])
            feats.append({'type': 'Feature', 'properties': props,
                          'geometry': {'type': 'LineString', 'coordinates': line}})
        route_basis = next(iter(bases)) if len(bases) == 1 else 'mixed'
        for f in feats:
            if f['properties']['route'] == r['id']:
                f['properties']['routeBasis'] = route_basis
    # Settle routes once against each other: a dashed end near a mapped end meets it exactly,
    # and a dashed end that runs along another route starts where it leaves it.
    # Only the hand-built lines settle against each other: the OSM routes leave them as they were.
    osm_ends = [c for f in feats if f['properties']['basis'] == 'osm' and not from_osm(f['properties'])
                for c in (f['geometry']['coordinates'][0], f['geometry']['coordinates'][-1])]
    for f in feats:
        if f['properties']['basis'] != 'approximate':
            continue
        others = [o['geometry']['coordinates'] for o in feats
                  if o['properties']['route'] != f['properties']['route'] and not from_osm(o['properties'])]
        line = trim_overlap(f['geometry']['coordinates'], others)
        # No hand-built mapped end to meet (a guessed leg added to one of OSM's own paths): the
        # leg keeps the ends its spec gives it.
        for end in (0, -1) if osm_ends else ():
            near = min(osm_ends, key=lambda c: metres(c, line[end]))
            if 0 < metres(near, line[end]) <= 150:
                line[end] = list(near)
        f['geometry']['coordinates'] = line
        print(f"{f['properties']['id']}: approximate, {len(line)} points")
    for f in feats:
        f['geometry']['coordinates'] = [[round(x, 6), round(y, 6)] for x, y in f['geometry']['coordinates']]
    return feats


if __name__ == '__main__':
    main()
