"""Ends a region's footpaths at the water they cross, for a coast whose rivers have no bridge.

Usage (off-street.sh calls it, for a region with "crossings": "cut" in regions.json):
  python crossings.py <dir> <in.osm.pbf> <out.osm.pbf>

<dir> holds osmium's geojsonseq exports of the same file: walk (highway=path, footway, steps,
track, bridleway) and water (natural=water outlines, waterway=river and stream lines).

On the Wild Coast OpenStreetMap draws one footway over a river mouth and on along the beach, and
tags the whole of it `ford=yes`, `ford=boat` or not at all. The map would draw that crossing as a
plain path. So a line is cut out where it is in the water:

  1. a footpath with no bridge or tunnel tag, inside a mapped water outline, or within CLEAR_M of
     where it crosses a mapped river;
  2. a footpath or a track that carries a `ford` tag, the same, and at mapped streams too;
  3. a tagged ford of at most SHORT_M with no mapped water under it is left out whole: the way is
     the crossing.

A tagged ford longer than that with no mapped water under it is kept, and named in the report: a
person has to look at it. What is left of a way keeps its tags without `ford`; the first piece
keeps the way's id and the others get new ones. Needs the venv's python (shapely) and osmium.
"""
import json
import math
import subprocess
import sys

CLEAR_M = 15
SHORT_M = 300
# A scrap this short between two cuts is not worth drawing.
SCRAP_M = 10
FOOT = {'path', 'footway', 'steps', 'bridleway'}


def metres(a, b):
    return math.hypot((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1]) * 111320


def length(line):
    return sum(metres(a, b) for a, b in zip(line, line[1:]))


def forded(tags):
    return tags.get('ford', 'no') != 'no'


def over_water(tags):
    return tags.get('bridge', 'no') != 'no' or tags.get('tunnel', 'no') != 'no'


def cut(line, tags, outlines, rivers, streams):
    """The dry pieces of `line`: [line] when it meets no water, [] when all of it is a crossing.

    None for a long tagged ford with no mapped water under it."""
    from shapely import affinity
    from shapely.geometry import LineString
    from shapely.ops import unary_union

    ford = forded(tags)
    if over_water(tags) or not (tags.get('highway') in FOOT or ford):
        return [line]
    way = LineString(line)
    wet = [o for o in outlines if way.intersects(o)]
    for r in rivers + (streams if ford else []):
        met = way.intersection(r)
        if not met.is_empty:
            blot = met.buffer(CLEAR_M / 111320)
            wet.append(affinity.scale(blot, xfact=1 / math.cos(math.radians(line[0][1]))))
    if not wet:
        if ford:
            return [] if length(line) <= SHORT_M else None
        return [line]
    left = way.difference(unary_union(wet))
    parts = [left] if left.geom_type == 'LineString' else list(getattr(left, 'geoms', []))
    pieces = [[list(c[:2]) for c in p.coords] for p in parts if p.geom_type == 'LineString' and not p.is_empty]
    return [p for p in pieces if length(p) >= SCRAP_M]


def _features(path):
    with open(path, encoding='utf-8') as fh:
        for row in fh:
            if row.strip():
                yield json.loads(row)


def _escape(text):
    return ''.join(c if c.isalnum() and c.isascii() or c in '_:-./' else f'%{ord(c):x}%' for c in str(text))


def main():
    from shapely.geometry import shape
    from shapely.strtree import STRtree

    folder, src, out = sys.argv[1:4]
    outlines, rivers, streams = [], [], []
    for f in _features(f'{folder}/water.geojsonseq'):
        g, kind = shape(f['geometry']), f['properties'].get('waterway')
        if 'Polygon' in g.geom_type:
            outlines.append(g if g.is_valid else g.buffer(0))
        elif kind in ('river', 'stream'):
            (rivers if kind == 'river' else streams).append(g)
    trees = [(items, STRtree(items)) for items in (outlines, rivers, streams)]

    top = json.loads(subprocess.run(['osmium', 'fileinfo', '-e', '-j', src], check=True, capture_output=True).stdout)
    node, way_id = (top['data']['maxid'][k] + 1 for k in ('nodes', 'ways'))
    gone, nodes, ways, report, lost = [], [], [], [], 0.0
    for f in _features(f'{folder}/walk.geojsonseq'):
        if f['geometry']['type'] != 'LineString':
            continue
        tags = {k: v for k, v in f['properties'].items() if not k.startswith('@')}
        line = [c[:2] for c in f['geometry']['coordinates']]
        whole = shape(f['geometry'])
        near = [[items[i] for i in tree.query(whole)] for items, tree in trees]
        pieces = cut(line, tags, *near)
        wid, name = f['properties']['@id'], tags.get('name') or tags.get('highway')
        if pieces is None:
            report.append(f'  KEPT, LOOK: w{wid} {name}, ford={tags["ford"]}, {length(line):.0f} m, no water mapped under it')
            continue
        if pieces == [line]:
            continue
        dry = sum(length(p) for p in pieces)
        lost += length(line) - dry
        report.append(f'  w{wid} {name}, ford={tags.get("ford", "-")}: {length(line):.0f} m, now {len(pieces)} piece(s) of {dry:.0f} m')
        gone.append(f'w{wid}')
        kept = ','.join(f'{_escape(k)}={_escape(v)}' for k, v in tags.items() if k != 'ford')
        for i, piece in enumerate(pieces):
            refs = []
            for lon, lat in piece:
                nodes.append(f'n{node} v1 x{lon:.7f} y{lat:.7f}')
                refs.append(f'n{node}')
                node += 1
            ways.append((wid if i == 0 else way_id, f' v1 T{kept} N{",".join(refs)}'))
            way_id += 0 if i == 0 else 1

    with open(f'{folder}/crossings-gone.txt', 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(gone) + '\n')
    with open(f'{folder}/crossings-new.opl', 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(nodes + [f'w{i}{rest}' for i, rest in sorted(ways)]) + '\n')
    text = '\n'.join([f'{len(gone)} ways cut at the water, {lost / 1000:.1f} km of crossings left out'] + report)
    with open(f'{folder}/crossings.txt', 'w', encoding='utf-8') as fh:
        fh.write(text + '\n')
    print(text)
    dry = f'{folder}/without-crossings.osm.pbf'
    # Each step is waited for: osmium exits 1 from removeid when an id is not in the file, which is a fault here too.
    subprocess.run(['osmium', 'removeid', '--overwrite', '-i', f'{folder}/crossings-gone.txt', src, '-o', dry], check=True)
    subprocess.run(['osmium', 'sort', '--overwrite', dry, f'{folder}/crossings-new.opl', '-o', out], check=True)


if __name__ == '__main__':
    main()
