"""Which of a city region's footpaths and tracks are streets, not trails.

Usage (off-street.sh calls it with the venv's python, which has shapely):
  python off_street.py <dir> <drop-ids.txt> <report.txt> [keep-name ...]

<dir> holds osmium's geojsonseq exports of the region's box: walk (highway=path, footway, steps,
track, bridleway), green, buildings and roads. Writes the ids of the ways to leave out, one
`w<id>` a line for `osmium removeid`, and a report of the kilometres kept and dropped.

In Durban's box OpenStreetMap has 980 km of path, footway and steps, and 353 km of it carries a
number from the municipal street register ("86436 Track", "107852 Street"): the lanes between
houses in Umlazi, KwaMashu and Inanda. A hiking map that draws those as trails is wrong. So a
way is a street, and is left out, when any of these holds:

  1. it is tagged as a pavement or a crossing (footway=sidewalk, crossing, traffic_island);
  2. its name is a street-register number, or ends in a street word (Road, Street, Drive ...);
  3. less than half of it lies inside a reserve, park, garden, forest, wood, scrub, grassland,
     wetland or beach outline, AND less than half of it is away from houses and roads (40 m from
     any building, 25 m from any road).

A name on the region's `keepPaths` in regions.json is kept whatever the rule says (Durban's two
beachfront promenades, which the region is meant to cover and rule 3 would drop).

Rule 3 has two halves because the reserves are not all outlined: Giba Gorge and most of the green
valleys between suburbs have paths and no outline, and they pass on the second half.
"""
import json
import math
import re
import sys

PAVEMENT = {'sidewalk', 'crossing', 'traffic_island'}
REGISTER = re.compile(r'^\d{4,6}\s+\w+$')
STREET_WORD = re.compile(
    r'\b(road|street|drive|avenue|place|close|lane|crescent|way|grove|square|terrace|rd|st|ave)$', re.I)
NEAR_BUILDING_M = 40
NEAR_ROAD_M = 25


def street_name(name):
    """True for a name that says the way is a street: a register number or a street word."""
    return bool(name) and bool(REGISTER.match(name) or STREET_WORD.search(name))


def why_street(tags, green_share, wild_share, keep=()):
    """The rule a way falls under ('pavement', 'street name', 'among houses'), or None for a trail."""
    name = tags.get('name') or ''
    if name in keep:
        return None
    if tags.get('footway') in PAVEMENT:
        return 'pavement'
    if street_name(name):
        return 'street name'
    if green_share < 0.5 and wild_share < 0.5:
        return 'among houses'
    return None


def _km(a, b):
    x = math.radians(b[0] - a[0]) * math.cos(math.radians((a[1] + b[1]) / 2))
    return 6371.0088 * math.hypot(x, math.radians(b[1] - a[1]))


def _features(path):
    with open(path, encoding='utf-8') as fh:
        for line in fh:
            if line.strip():
                yield json.loads(line)


def main():
    from shapely.geometry import Point, shape
    from shapely.strtree import STRtree

    folder, ids_out, report_out = sys.argv[1:4]
    keep = set(sys.argv[4:])

    green = []
    for f in _features(f'{folder}/green.geojsonseq'):
        if f['geometry']['type'] in ('Polygon', 'MultiPolygon'):
            g = shape(f['geometry'])
            green.append(g if g.is_valid else g.buffer(0))
    green_tree = STRtree(green)
    buildings = [shape(f['geometry']).centroid for f in _features(f'{folder}/buildings.geojsonseq')]
    building_tree = STRtree(buildings)
    roads = [shape(f['geometry']) for f in _features(f'{folder}/roads.geojsonseq')
             if f['geometry']['type'] == 'LineString']
    road_tree = STRtree(roads)
    d_building, d_road = NEAR_BUILDING_M / 111320, NEAR_ROAD_M / 111320

    drop, km = [], {}
    for f in _features(f'{folder}/walk.geojsonseq'):
        if f['geometry']['type'] != 'LineString':
            continue
        tags, line = f['properties'], f['geometry']['coordinates']
        total = in_green = wild = 0.0
        for a, b in zip(line, line[1:]):
            step, mid = _km(a, b), Point((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
            total += step
            if any(green[i].contains(mid) for i in green_tree.query(mid)):
                in_green += step
            if not len(building_tree.query(mid.buffer(d_building))) and \
               not any(roads[i].distance(mid) < d_road for i in road_tree.query(mid.buffer(d_road))):
                wild += step
        if not total:
            continue
        why = why_street(tags, in_green / total, wild / total, keep)
        kind = 'track' if tags.get('highway') == 'track' else 'path'
        key = (kind, why or ('kept, in green' if in_green / total >= 0.5 else
                             'kept, by name' if (tags.get('name') or '') in keep and wild / total < 0.5 else
                             'kept, away from houses'))
        km[key] = km.get(key, 0.0) + total
        if why:
            drop.append(f"w{tags['@id']}")

    with open(ids_out, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(drop) + '\n')
    lines = [f'{len(drop)} ways left out as streets']
    for kind in ('path', 'track'):
        rows = sorted((k[1], v) for k, v in km.items() if k[0] == kind)
        lines.append(f"{kind}: {sum(v for _, v in rows):.1f} km in all")
        lines += [f'  {v:7.1f} km  {label}' for label, v in rows]
    with open(report_out, 'w', encoding='utf-8') as fh:
        fh.write('\n'.join(lines) + '\n')
    print('\n'.join(lines))


if __name__ == '__main__':
    main()
