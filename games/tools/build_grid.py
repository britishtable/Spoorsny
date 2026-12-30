"""The ground each region's holes are cut from: heights and what is on them, on one grid.

One cell is one zoom-12 map pixel (about 32 m). Read from the app's own map archives in
app/static/tiles, so the game walks on exactly what the map draws.

  work/<region>.heights.u16   height in decimetres + 1000, little-endian uint16, row by row (as a hole's picture)
  work/<region>.ground.u8     bit 0 path or road; bits 1-3 land cover; bits 4-5 water
  work/<region>.json          width, height, the grid's zoom-12 pixel origin

Land cover: 1 wood, 2 fynbos, 3 rock or scree, 4 grass, 5 sand, 6 vineyard or orchard.
Water: 1 stream, 2 river, 3 dam or lake.

    python games/tools/build_grid.py            # every region in tools/tiles/regions.json
    python games/tools/build_grid.py cederberg

Needs: numpy, pillow, pmtiles, mapbox-vector-tile.
"""
import gzip, io, json, math, os, sys
import numpy as np
from PIL import Image, ImageDraw
from pmtiles.reader import Reader, MmapSource
import mapbox_vector_tile as mvt

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.join(HERE, '..', '..')
TILES = os.path.join(REPO, 'app', 'static', 'tiles')
WORK = os.path.join(HERE, '..', 'work')
T = 256
S = 4  # lines are drawn at 4x and shrunk, so a thin path is not lost between cells
COVER = {'wood': 1, 'forest': 1, 'scrub': 2, 'heath': 2, 'bare_rock': 3, 'scree': 3,
         'grassland': 4, 'beach': 5, 'sand': 5, 'vineyard': 6, 'orchard': 6}

def tile_xy(lon, lat, z):
    n = 2 ** z
    return (lon + 180) / 360 * n, (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n

def build(region):
    rid, b = region['id'], region['bbox']
    x0, y0 = (int(v) for v in tile_xy(b['west'], b['north'], 12))
    x1, y1 = (int(v) for v in tile_xy(b['east'], b['south'], 12))
    W, H = (x1 - x0 + 1) * T, (y1 - y0 + 1) * T

    # Heights, from the Terrain-RGB archive the 3D view uses.
    terrain = Reader(MmapSource(open(os.path.join(TILES, f'terrain-{rid}.pmtiles'), 'rb')))
    h = np.zeros((H, W), dtype=np.float64)
    for ty in range(y0, y1 + 1):
        for tx in range(x0, x1 + 1):
            data = terrain.get(12, tx, ty)
            if not data: continue
            a = np.asarray(Image.open(io.BytesIO(data)).convert('RGBA'), dtype=np.float64)
            v = -10000 + (a[..., 0] * 65536 + a[..., 1] * 256 + a[..., 2]) * 0.1
            v[a[..., 3] == 0] = 0
            h[(ty - y0) * T:(ty - y0 + 1) * T, (tx - x0) * T:(tx - x0 + 1) * T] = v
    heights = np.clip(np.round(h * 10) + 1000, 0, 65535).astype('<u2')

    # What is on the ground, from the trails archive at its closest zoom.
    trails = Reader(MmapSource(open(os.path.join(TILES, f'trails-{rid}.pmtiles'), 'rb')))
    Z = min(14, trails.header()['max_zoom'])
    f = 2 ** (Z - 12)
    imgs = [Image.new('L', (W * S, H * S), 0) for _ in range(3)]
    draw = [ImageDraw.Draw(i) for i in imgs]
    lines = lambda g: [g['coordinates']] if g['type'] == 'LineString' else g['coordinates'] if g['type'] == 'MultiLineString' else []
    polys = lambda g: [g['coordinates']] if g['type'] == 'Polygon' else g['coordinates'] if g['type'] == 'MultiPolygon' else []
    for ty in range(y0 * f, (y1 + 1) * f):
        for tx in range(x0 * f, (x1 + 1) * f):
            d = trails.get(Z, tx, ty)
            if not d: continue
            if d[:2] == b'\x1f\x8b': d = gzip.decompress(d)
            t = mvt.decode(d)
            def to(layer):
                e = layer['extent']
                return lambda p: (((tx + p[0] / e) / f - x0) * T * S, ((ty + (e - p[1]) / e) / f - y0) * T * S)
            if 'landcover' in t:
                at = to(t['landcover'])
                for ft in t['landcover']['features']:
                    p = ft['properties']; c = COVER.get(p.get('natural') or p.get('landuse'))
                    if not c: continue
                    for poly in polys(ft['geometry']):
                        if len(poly[0]) >= 3: draw[1].polygon([at(q) for q in poly[0]], fill=c)
            if 'water' in t:
                at = to(t['water'])
                for ft in t['water']['features']:
                    for poly in polys(ft['geometry']):
                        if len(poly[0]) >= 3: draw[2].polygon([at(q) for q in poly[0]], fill=3)
            if 'waterways' in t:
                at = to(t['waterways'])
                for ft in t['waterways']['features']:
                    v = 2 if ft['properties'].get('waterway') == 'river' else 1
                    for ln in lines(ft['geometry']):
                        if len(ln) >= 2: draw[2].line([at(q) for q in ln], fill=v, width=S)
            for name in ('paths', 'roads'):
                if name not in t: continue
                at = to(t[name])
                for ft in t[name]['features']:
                    for ln in lines(ft['geometry']):
                        if len(ln) >= 2: draw[0].line([at(q) for q in ln], fill=255, width=S)
    # A line that touches a cell marks it.
    shrink = lambda im: np.asarray(im).reshape(H, S, W, S).max(axis=(1, 3))
    path, cover, water = (shrink(i) for i in imgs)
    ground = ((path > 0).astype(np.uint8) | (cover.astype(np.uint8) << 1) | (water.astype(np.uint8) << 4))

    os.makedirs(WORK, exist_ok=True)
    heights.tofile(os.path.join(WORK, f'{rid}.heights.u16'))
    ground.tofile(os.path.join(WORK, f'{rid}.ground.u8'))
    lat = (b['north'] + b['south']) / 2
    meta = {'id': rid, 'label': region['label'], 'width': W, 'height': H, 'originX': x0 * T, 'originY': y0 * T,
            'cell': 156543.03392 * math.cos(math.radians(lat)) / 2 ** 12}
    json.dump(meta, open(os.path.join(WORK, f'{rid}.json'), 'w'))
    land = heights > 1005
    print(f"{rid}: {W}x{H}, cell {meta['cell']:.1f} m, top {(int(heights.max()) - 1000) / 10:.0f} m, "
          f"paths on {(path[land] > 0).mean() * 100:.1f}% of land, cover mapped on {(cover[land] > 0).mean() * 100:.1f}%, "
          f"rivers {(water == 2).sum()} cells")

regions = json.load(open(os.path.join(REPO, 'tools', 'tiles', 'regions.json')))['regions']
want = sys.argv[1:]
for r in regions:
    if not want or r['id'] in want: build(r)
