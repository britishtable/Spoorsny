"""Named OSM footpaths in a region, as network route-spec entries.

Usage:
  python3 osm_named_paths.py <walk.opl> <rels.opl> W S E N <out.json>

<walk.opl> is `osmium cat -f opl` of the region's walkable ways with their nodes, <rels.opl> its
route relations (build-osm-routes.sh). A hiking route relation is already a route
(osm_relations.py); this makes one of every other named footpath: the ways that share a name
and lie together, chained into lines.

Left out, because none is a walk to list:
  - vehicle tracks and pavements: only highway=path, footway and steps count;
  - bike trails, told by tag (a bike route relation, mtb:scale, bicycle=yes/designated/permit)
    or by name (MTB, 4x4, single track, pump track, a colour-coded "Red Route");
  - paths closed to walkers (access or foot = no/private, unless foot is allowed, a permit
    counting as allowed);
  - a path whose every way is in a hiking route relation: that relation is the route;
  - anything shorter than MIN_M in all, unless OSM grades any of it a scramble (SCRAMBLE and
    harder): a scramble is a route to list however short, as Ledges is at 450 m.
  - a name on the region's drop list, <region>-osm-drop.json beside the output, when there is
    one: {"drop": [{"name": ..., "why": ...}]}. It is for what only a person can tell, such as a
    footway that carries its street's name and no pavement tag. "dropWays": [{"way": ..., "why":
    ...}] beside it leaves out one way by its id, where the name says too little to go by.
A bike trail with neither the tags nor such a name still gets through.
"""
import json
import math
import os
import re
import sys

from osm_relations import SAC, WALKING, _runs_inside, chain, parse_opl

FOOT = {'path', 'footway', 'steps'}
MIN_M = 500
# From this SAC grade up a named path is a scramble, and no length is too short to list.
SCRAMBLE = 'demanding_mountain_hiking'
# Ways of one name this close are one path; further apart, the same name is another place.
TOGETHER_M = 150
BIKE_NAME = re.compile(
    r'\bmtb\b|4x4|single ?track|pump ?track|cycle ?track|wines ?(2|to) ?whales'
    r'|\b(red|black|blue|green|yellow|orange|white|purple|pink)\b.*\b(route|loop)\b'
    r'|\b(external|inner|outer)\s+(red|black|blue|green|yellow|orange|white|purple|pink)\b', re.I)
ALLOWED = {'yes', 'permissive', 'designated', 'permit'}


def _metres(a, b):
    return math.hypot((b[0] - a[0]) * math.cos(math.radians(a[1])), b[1] - a[1]) * 111320


def _length(line):
    return sum(_metres(a, b) for a, b in zip(line, line[1:]))


def _walkable(tags):
    if tags.get('highway') not in FOOT or tags.get('footway') in ('sidewalk', 'crossing'):
        return False
    if 'mtb:scale' in tags or tags.get('bicycle') in ('yes', 'designated', 'permit'):
        return False
    if tags.get('foot') in ('no', 'private'):
        return False
    return tags.get('access') not in ('no', 'private') or tags.get('foot') in ALLOWED


def _groups(items):
    """Items (each with 'pts') gathered into groups whose members lie within TOGETHER_M."""
    left, out = list(items), []
    while left:
        group, grown = [left.pop(0)], True
        while grown:
            grown = False
            for o in list(left):
                ends = (o['pts'][0], o['pts'][-1])
                if any(_metres(e, p) < TOGETHER_M for g in group for e in ends for p in g['pts']) or \
                   any(_metres(e, p) < TOGETHER_M for g in group for e in (g['pts'][0], g['pts'][-1]) for p in o['pts']):
                    group.append(o)
                    left.remove(o)
                    grown = True
        out.append(group)
    return out


def named_paths(nodes, ways, rels, bbox, min_m=MIN_M, drop=frozenset()):
    """`drop` holds names (strings) and way ids (numbers) to leave out."""
    hiking, biking = set(), set()
    for rel in rels.values():
        kind = rel['tags'].get('route')
        into = hiking if kind in WALKING else biking if kind in ('mtb', 'bicycle') else None
        if into is not None:
            into.update(ref for k, ref, _ in rel['members'] if k == 'w')

    by_name = {}
    for wid in sorted(ways):
        tags = ways[wid]['tags']
        name = tags.get('name')
        if not name or name in drop or wid in drop or not _walkable(tags) or wid in biking or BIKE_NAME.search(name):
            continue
        for run in _runs_inside(ways[wid]['nodes'], nodes, bbox):
            by_name.setdefault(name, []).append(
                {'id': wid, 'run': run, 'pts': [nodes[n] for n in run], 'sac': tags.get('sac_scale')})

    out = []
    for name, items in by_name.items():
        for group in _groups(items):
            grades = [g['sac'] for g in group if g['sac'] in SAC]
            scramble = any(SAC.index(g) >= SAC.index(SCRAMBLE) for g in grades)
            if all(g['id'] in hiking for g in group):
                continue
            if sum(_length(g['pts']) for g in group) < min_m and not scramble:
                continue
            first = min(g['id'] for g in group)
            osm = {'way': first}
            if grades:
                osm['sac'] = max(grades, key=SAC.index)
            out.append({
                'id': f'osm-way-{first}', 'name': name, 'from': None, 'to': None,
                'source': f'OpenStreetMap way {first}', 'osm': osm,
                'legs': [{'line': [list(nodes[n]) for n in piece]} for piece in chain([g['run'] for g in group])],
            })
    return sorted(out, key=lambda r: r['osm']['way'])


def main():
    walk, rel_path, W, S, E, N, out = sys.argv[1:8]
    with open(walk, encoding='utf-8') as fh:
        nodes, ways, _ = parse_opl(fh)
    with open(rel_path, encoding='utf-8') as fh:
        _, _, rels = parse_opl(fh)
    drop_path = out.replace('-osm-paths.json', '-osm-drop.json')
    drop = set()
    if drop_path != out and os.path.exists(drop_path):
        with open(drop_path, encoding='utf-8') as fh:
            listed = json.load(fh)
        drop = {d['name'] for d in listed['drop']} | {d['way'] for d in listed.get('dropWays', [])}
    routes = named_paths(nodes, ways, rels, (float(W), float(S), float(E), float(N)), drop=drop)
    for r in routes:
        print(f"{r['id']} {r['name']}: {len(r['legs'])} piece(s)")
    json.dump({'comment': 'Generated by osm_named_paths.py from the OSM extract; do not edit by hand.',
               'routes': routes}, open(out, 'w', encoding='utf-8'), indent=1, ensure_ascii=False)
    print(f'{len(routes)} named paths -> {out}')


if __name__ == '__main__':
    main()
