#!/usr/bin/env python3
"""Checks a built terrain archive against the heights it was made from, cell by cell.

    python3 -I check-terrain.py <region-id> [archive.pmtiles]

Reads every tile of the archive (default $WORK/work/terrain-<region>.pmtiles) as the app does,
and compares each cell with $WORK/work/dem-<region>.tif read at the middle of that cell, between
its four nearest heights. That reading is done here, not by gdalwarp, so a fault in the build's
own warp shows too. An overview cell is compared with the mean of the deepest zoom's cells in it.

Prints a line per zoom. Shares are of land cells (the sea is 0 m and would hide a fault). Fails
when a cell of the deepest zoom, or of any overview, is absent or more than 1 m off. Cells at the
region's very edge, where the heights to compare with run out, are left out.
"""
import gzip
import math
import os
import struct
import sys

import numpy as np
from osgeo import gdal

gdal.UseExceptions()
LIMIT_M = 1.0


def varints(b: bytes):
    out, value, shift = [], 0, 0
    for byte in b:
        value |= (byte & 127) << shift
        shift += 7
        if byte < 128:
            out.append(value)
            value = shift = 0
    return out


def zxy(tile_id: int) -> tuple[int, int, int]:
    """A PMTiles tile id (zooms in order, each along a Hilbert curve) as zoom, column, row."""
    z = 0
    while tile_id >= 4**z:
        tile_id -= 4**z
        z += 1
    x = y = 0
    s = 1
    while s < 2**z:
        rx = 1 & (tile_id // 2)
        ry = 1 & (tile_id ^ rx)
        if ry == 0:
            if rx:
                x, y = s - 1 - x, s - 1 - y
            x, y = y, x
        x += s * rx
        y += s * ry
        tile_id //= 4
        s *= 2
    return z, x, y


def tiles_of(path: str):
    """Every tile of a PMTiles v3 archive: ((z, x, y), bytes)."""
    with open(path, 'rb') as f:
        data = f.read()
    if data[:8] != b'PMTiles\x03':
        raise SystemExit(f'{path} is not a PMTiles v3 archive')
    root, root_len, _, _, leaves, _, base = struct.unpack('<7Q', data[8:64])
    if data[97] not in (1, 2) or data[98] not in (0, 1):
        raise SystemExit(f'{path}: a compression this does not read')

    def walk(offset: int, length: int):
        raw = data[offset:offset + length]
        v = varints(gzip.decompress(raw) if data[97] == 2 else raw)
        n = v[0]
        ids, runs, sizes, places = (v[1 + k * n:1 + (k + 1) * n] for k in range(4))
        tile_id = at = 0
        for i in range(n):
            tile_id += ids[i]
            at = places[i] - 1 if places[i] else at + sizes[i - 1]
            if runs[i] == 0:
                yield from walk(leaves + at, sizes[i])
            for k in range(runs[i]):
                yield zxy(tile_id + k), data[base + at:base + at + sizes[i]]

    yield from walk(root, root_len)


def heights(png: bytes) -> np.ndarray:
    """A tile's heights, NaN where it is transparent."""
    gdal.FileFromMemBuffer('/vsimem/t.png', png)
    a = gdal.Open('/vsimem/t.png').ReadAsArray().astype(np.int64)
    gdal.Unlink('/vsimem/t.png')
    if a.ndim != 3 or a.shape[0] < 3:
        raise SystemExit('a tile is not RGB')
    h = -10000 + (a[0] * 65536 + a[1] * 256 + a[2]) * 0.1
    return np.where(a[3] == 0, np.nan, h) if a.shape[0] == 4 else h


def main() -> int:
    region = sys.argv[1]
    work = os.environ.get('WORK', os.path.expanduser('~/kaapspoor-tiles')) + '/work'
    archive = sys.argv[2] if len(sys.argv) > 2 else f'{work}/terrain-{region}.pmtiles'
    tiles: dict[int, dict[tuple[int, int], bytes]] = {}
    for (z, x, y), png in tiles_of(archive):
        tiles.setdefault(z, {})[x, y] = png
    top, low = max(tiles), min(tiles)
    size = heights(next(iter(tiles[top].values()))).shape[0]

    src = gdal.Open(f'{work}/dem-{region}.tif')
    dem = src.ReadAsArray().astype(np.float64)
    west, dx, _, north, _, dy = src.GetGeoTransform()
    highest = dem.max()

    # The region's box in cells of the deepest zoom, out to whole cells of the shallowest.
    world = size * 2**top
    nest = 2 ** (top - low)
    row = lambda lat: (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * world
    x0 = math.floor((west + 180) / 360 * world / nest) * nest
    x1 = math.ceil((west + dx * dem.shape[1] + 180) / 360 * world / nest) * nest
    y0 = math.floor(row(north) / nest) * nest
    y1 = math.ceil(row(north + dy * dem.shape[0]) / nest) * nest

    # The heights at the middle of each cell; NaN where the four about it are not all there.
    lon = (np.arange(x0, x1) + 0.5) / world * 360 - 180
    lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * (np.arange(y0, y1) + 0.5) / world))))
    u, v = (lon - west) / dx - 0.5, (lat - north) / dy - 0.5
    i, j = np.floor(u).astype(int), np.floor(v).astype(int)
    inside = ((j >= 0) & (j < dem.shape[0] - 1))[:, None] & ((i >= 0) & (i < dem.shape[1] - 1))[None, :]
    i, j = i.clip(0, dem.shape[1] - 2), j.clip(0, dem.shape[0] - 2)
    a, b = (u - i)[None, :], (v - j)[:, None]
    want = ((dem[np.ix_(j, i)] * (1 - a) + dem[np.ix_(j, i + 1)] * a) * (1 - b)
            + (dem[np.ix_(j + 1, i)] * (1 - a) + dem[np.ix_(j + 1, i + 1)] * a) * b)
    want[~inside] = np.nan

    bad = False
    for z in range(top, low - 1, -1):
        if z < top:
            r, c = want.shape
            want = want.reshape(r // 2, 2, c // 2, 2).mean(axis=(1, 3))
        ox, oy = x0 >> (top - z), y0 >> (top - z)
        got = np.full(want.shape, np.nan)
        for (tx, ty), png in tiles.get(z, {}).items():
            h = heights(png)
            left, up = tx * size - ox, ty * size - oy
            l, t = max(0, left), max(0, up)
            r, d = min(want.shape[1], left + size), min(want.shape[0], up + size)
            if r > l and d > t:
                got[t:d, l:r] = h[t - up:d - up, l - left:r - left]
        known = ~np.isnan(want)
        absent = int((known & np.isnan(got)).sum())
        both = known & ~np.isnan(got)
        off = np.abs(got[both] - want[both])
        land = off[want[both] != 0]
        over = int((got > highest + 0.1).sum())
        wrong = absent > 0 or not off.size or off.max() > LIMIT_M or over > 0
        bad |= wrong
        print(f'{region} z{z}: {land.size} land cells, {100 * (land > 1).mean():.2f}% off by over 1 m, '
              f'{100 * (land > 5).mean():.2f}% over 5 m, worst {off.max():.1f} m, '
              f'{over} above the highest ground ({highest:.0f} m)'
              + (f', {absent} absent' if absent else '') + ('  WRONG' if wrong else ''))
    return 1 if bad else 0


if __name__ == '__main__':
    sys.exit(main())
