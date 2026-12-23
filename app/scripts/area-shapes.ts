/**
 * Infers data/areas.geojson -- the colour washes of the opening map -- from
 * where each area's routes actually run.
 *
 * `npm run areas:shapes` runs it, once. The output is committed and then
 * corrected by hand, so the tool refuses to overwrite it without --force.
 *
 * The method is a nearest-seed partition of a metric grid, not a hull per
 * area: every land cell goes to the area whose route point is nearest, if one
 * is within `REACH_M`, so neighbouring washes meet along a shared edge and
 * never overlap, and no wash stretches across empty ground to an outlier. A
 * cell is land where the DEM is at least 2 m, which keeps washes off the sea
 * (the repo has no coastline file). Each area keeps its largest connected
 * piece; Table Mountain is the union of its six sides.
 */

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDem } from '../dem-sample';
import { areaIdOf } from '../src/lib/data/area-map';
import { entriesInRegion, regionById, SHIPPED_REGION } from '../src/lib/map/region';
import type { RouteIndexEntry } from '../src/lib/data/types';

const CELL_M = 75;
const REACH_M = 900;
const LAND_M = 2;
const SIMPLIFY_M = 30;
const TABLE_MOUNTAIN = 'table-mountain';

const M_PER_DEG = 111_320;

export interface Grid {
  west: number;
  south: number;
  east: number;
  north: number;
  cellM: number;
}

type LonLat = [number, number];

interface LineLike {
  properties: { routeId: string };
  geometry: { coordinates: number[][] };
}

/** Degrees per cell, and the grid's size. Row 0 is the SOUTH edge. */
function shape(grid: Grid) {
  const midLat = (grid.south + grid.north) / 2;
  const kx = Math.cos((midLat * Math.PI) / 180);
  const dLat = grid.cellM / M_PER_DEG;
  const dLon = grid.cellM / (M_PER_DEG * kx);
  const rows = Math.max(1, Math.round((grid.north - grid.south) / dLat));
  const cols = Math.max(1, Math.round((grid.east - grid.west) / dLon));
  return { kx, dLat, dLon, rows, cols };
}

export function cellCentre(grid: Grid, row: number, col: number): LonLat {
  const { dLat, dLon } = shape(grid);
  return [grid.west + (col + 0.5) * dLon, grid.south + (row + 0.5) * dLat];
}

/**
 * Per side or Peninsula area: its routes' coords (an `area-approx` coord is
 * a guess at the area, not a place on a route) plus every 4th vertex of its
 * drawn lines. Routes whose area has no second level seed nothing.
 */
export function seedPoints(
  entries: RouteIndexEntry[],
  lines: LineLike[]
): Map<string, LonLat[]> {
  const seeds = new Map<string, LonLat[]>();
  const areaOfRoute = new Map<string, string>();
  const add = (id: string, p: LonLat) => {
    const list = seeds.get(id);
    if (list) list.push(p);
    else seeds.set(id, [p]);
  };
  for (const e of entries) {
    if (e.area.length < 2) continue;
    const id = areaIdOf(e);
    areaOfRoute.set(e.id, id);
    if (e.coords && e.coordsSource !== 'area-approx') add(id, [e.coords.lon, e.coords.lat]);
  }
  for (const line of lines) {
    const id = areaOfRoute.get(line.properties.routeId);
    if (!id) continue;
    line.geometry.coordinates.forEach((c, i) => {
      if (i % 4 === 0) add(id, [c[0], c[1]]);
    });
  }
  return seeds;
}

function emptyMask(rows: number, cols: number): boolean[][] {
  return Array.from({ length: rows }, () => new Array<boolean>(cols).fill(false));
}

/**
 * Each land cell goes to the area of its nearest seed within `reachM`, and to
 * none beyond. One owner per cell, so the masks never share a cell.
 */
export function partition(
  seeds: Map<string, LonLat[]>,
  grid: Grid,
  isLand: (lon: number, lat: number) => boolean,
  reachM: number
): Map<string, boolean[][]> {
  const { kx, rows, cols } = shape(grid);
  const masks = new Map<string, boolean[][]>();
  for (const id of seeds.keys()) masks.set(id, emptyMask(rows, cols));

  // Seeds bucketed by `reachM` squares, in metres from the grid's corner, so
  // a cell only measures against the 3 x 3 buckets around it.
  const toXY = (lon: number, lat: number): [number, number] => [
    (lon - grid.west) * M_PER_DEG * kx,
    (lat - grid.south) * M_PER_DEG
  ];
  const buckets = new Map<string, { id: string; x: number; y: number }[]>();
  for (const [id, points] of seeds) {
    for (const [lon, lat] of points) {
      const [x, y] = toXY(lon, lat);
      const key = `${Math.floor(x / reachM)},${Math.floor(y / reachM)}`;
      const list = buckets.get(key);
      const seed = { id, x, y };
      if (list) list.push(seed);
      else buckets.set(key, [seed]);
    }
  }

  const reach2 = reachM * reachM;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const [lon, lat] = cellCentre(grid, r, c);
      const [x, y] = toXY(lon, lat);
      const bx = Math.floor(x / reachM);
      const by = Math.floor(y / reachM);
      let best: string | null = null;
      let bestD = reach2;
      for (let i = bx - 1; i <= bx + 1; i++) {
        for (let j = by - 1; j <= by + 1; j++) {
          for (const s of buckets.get(`${i},${j}`) ?? []) {
            const d = (s.x - x) ** 2 + (s.y - y) ** 2;
            if (d <= bestD) {
              bestD = d;
              best = s.id;
            }
          }
        }
      }
      if (best !== null && isLand(lon, lat)) masks.get(best)![r][c] = true;
    }
  }
  return masks;
}

/** The largest 4-connected piece of the mask; everything else cleared. */
export function largestComponent(mask: boolean[][]): boolean[][] {
  const rows = mask.length;
  const cols = rows ? mask[0].length : 0;
  const label = Array.from({ length: rows }, () => new Array<number>(cols).fill(-1));
  let bestLabel = -1;
  let bestSize = 0;
  let next = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!mask[r][c] || label[r][c] !== -1) continue;
      const id = next++;
      let size = 0;
      const stack: [number, number][] = [[r, c]];
      label[r][c] = id;
      while (stack.length) {
        const [y, x] = stack.pop()!;
        size++;
        for (const [ny, nx] of [
          [y + 1, x],
          [y - 1, x],
          [y, x + 1],
          [y, x - 1]
        ]) {
          if (ny < 0 || nx < 0 || ny >= rows || nx >= cols) continue;
          if (!mask[ny][nx] || label[ny][nx] !== -1) continue;
          label[ny][nx] = id;
          stack.push([ny, nx]);
        }
      }
      if (size > bestSize) {
        bestSize = size;
        bestLabel = id;
      }
    }
  }
  return label.map((row) => row.map((l) => l !== -1 && l === bestLabel));
}

/** Douglas-Peucker on an open polyline, in the same units as `tol`. */
function simplify(points: [number, number][], tol: number): [number, number][] {
  if (points.length < 3) return points;
  const keep = new Array<boolean>(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [ax, ay] = points[a];
    const [bx, by] = points[b];
    const len = Math.hypot(bx - ax, by - ay);
    let far = -1;
    let farD = tol;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = points[i];
      const d =
        len === 0
          ? Math.hypot(px - ax, py - ay)
          : Math.abs((bx - ax) * (ay - py) - (ax - px) * (by - ay)) / len;
      if (d > farD) {
        farD = d;
        far = i;
      }
    }
    if (far !== -1) {
      keep[far] = true;
      stack.push([a, far], [far, b]);
    }
  }
  return points.filter((_, i) => keep[i]);
}

type XY = [number, number];

/** Owner of a cell, or -1 for none / outside the grid. */
function ownerAt(owner: number[][], r: number, c: number): number {
  return r >= 0 && c >= 0 && r < owner.length && c < owner[0].length ? owner[r][c] : -1;
}

/**
 * Is the lattice corner (x, y) a junction of the whole partition? It is where
 * three or more owners (none counts as one) meet, or two meet diagonally.
 * Defined on the owner grid alone, so every area -- and the Table Mountain
 * union -- cuts its boundary at the same corners.
 */
function isJunction(owner: number[][], x: number, y: number): boolean {
  const sw = ownerAt(owner, y - 1, x - 1);
  const se = ownerAt(owner, y - 1, x);
  const ne = ownerAt(owner, y, x);
  const nw = ownerAt(owner, y, x - 1);
  const distinct = new Set([sw, se, ne, nw]).size;
  return distinct >= 3 || (distinct === 2 && sw === ne && se === nw);
}

/**
 * The outer boundary of the cells whose owner is in `set`, as lattice corners
 * (x = column, y = row, row 0 south) in counter-clockwise order, not closed.
 * Edges run with the set on their left; at a diagonal touch the walk turns
 * left, keeping diagonal cells apart (4-connectivity, as largestComponent).
 */
function traceOuter(owner: number[][], set: Set<number>): XY[] {
  const rows = owner.length;
  const cols = rows ? owner[0].length : 0;
  const inS = (r: number, c: number) => set.has(ownerAt(owner, r, c));
  const out = new Map<string, XY[]>();
  const add = (a: XY, b: XY) => {
    const k = `${a[0]},${a[1]}`;
    (out.get(k) ?? out.set(k, []).get(k)!).push(b);
  };
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!inS(r, c)) continue;
      if (!inS(r - 1, c)) add([c, r], [c + 1, r]);
      if (!inS(r, c + 1)) add([c + 1, r], [c + 1, r + 1]);
      if (!inS(r + 1, c)) add([c + 1, r + 1], [c, r + 1]);
      if (!inS(r, c - 1)) add([c, r + 1], [c, r]);
    }
  }
  let best: XY[] = [];
  let bestArea = 0;
  for (const [startKey, ends] of out) {
    while (ends.length) {
      const start = startKey.split(',').map(Number) as XY;
      const ring: XY[] = [start];
      let prev = start;
      let cur = ends.pop()!;
      while (!(cur[0] === start[0] && cur[1] === start[1])) {
        ring.push(cur);
        const nexts = out.get(`${cur[0]},${cur[1]}`)!;
        const dx = cur[0] - prev[0];
        const dy = cur[1] - prev[1];
        // Prefer the left turn (-dy, dx) at a saddle.
        let i = nexts.findIndex((n) => n[0] - cur[0] === -dy && n[1] - cur[1] === dx);
        if (i === -1) i = nexts.length - 1;
        const [next] = nexts.splice(i, 1);
        prev = cur;
        cur = next;
      }
      let area = 0;
      for (let k = 0; k < ring.length; k++) {
        const [x1, y1] = ring[k];
        const [x2, y2] = ring[(k + 1) % ring.length];
        area += x1 * y2 - x2 * y1;
      }
      if (area > bestArea) {
        bestArea = area;
        best = ring;
      }
    }
  }
  return best;
}

/** A piece's corners -> its drawn line: junction ends kept, edges by their midpoints. */
function smooth(corners: XY[], closed: boolean): XY[] {
  const mids: XY[] = [];
  for (let i = 0; i + 1 < corners.length; i++) {
    mids.push([(corners[i][0] + corners[i + 1][0]) / 2, (corners[i][1] + corners[i + 1][1]) / 2]);
  }
  return closed ? [...mids, mids[0]] : [corners[0], ...mids, corners[corners.length - 1]];
}

const keyOf = (pts: XY[]) => pts.map((p) => `${p[0]},${p[1]}`).join(';');

/**
 * Simplifies one piece of boundary the same way whichever area asks: the
 * piece is put in a canonical direction first, so both neighbours (and the
 * union) get identical coordinates and shared edges stay exactly shared.
 */
function simplifyPiece(corners: XY[], cellM: number): XY[] {
  const rev = [...corners].reverse();
  const flipped = keyOf(rev) < keyOf(corners);
  const canon = flipped ? rev : corners;
  const m = smooth(canon, false).map(([x, y]) => [x * cellM, y * cellM] as XY);
  const s = simplify(m, SIMPLIFY_M).map(([x, y]) => [x / cellM, y / cellM] as XY);
  return flipped ? s.reverse() : s;
}

/** A junction-free loop (an island), canonicalised the same way: CCW from its least corner. */
function simplifyLoop(corners: XY[], cellM: number): XY[] {
  let area = 0;
  for (let k = 0; k < corners.length; k++) {
    const [x1, y1] = corners[k];
    const [x2, y2] = corners[(k + 1) % corners.length];
    area += x1 * y2 - x2 * y1;
  }
  const ccw = area > 0 ? corners : [...corners].reverse();
  let lo = 0;
  for (let i = 1; i < ccw.length; i++) {
    if (ccw[i][0] < ccw[lo][0] || (ccw[i][0] === ccw[lo][0] && ccw[i][1] < ccw[lo][1])) lo = i;
  }
  const rot = [...ccw.slice(lo), ...ccw.slice(0, lo), ccw[lo]];
  const m = smooth(rot, true).map(([x, y]) => [x * cellM, y * cellM] as XY);
  const s = simplify(m, SIMPLIFY_M).map(([x, y]) => [x / cellM, y / cellM] as XY);
  return area > 0 ? s : s.reverse();
}

/**
 * Every area's outer ring, as closed counter-clockwise lon/lat rings.
 *
 * `owner` holds one owner index per cell (-1 for none); each area is the set
 * of owners it covers (one for a side, six for Table Mountain). Boundaries are
 * traced on the cell-corner lattice and cut at the partition's junctions;
 * each piece between two junctions is drawn through its edges' midpoints
 * (marching-squares geometry) and simplified once with Douglas-Peucker at
 * 30 m in a canonical direction. Neighbours therefore share their common edge
 * coordinate for coordinate: no overlaps, no slivers.
 */
export function outlines(
  owner: number[][],
  grid: Grid,
  areas: Map<string, Set<number>>
): Map<string, LonLat[]> {
  const { dLat, dLon } = shape(grid);
  const toLonLat = ([x, y]: XY): LonLat => [
    Math.round((grid.west + x * dLon) * 1e6) / 1e6,
    Math.round((grid.south + y * dLat) * 1e6) / 1e6
  ];
  const result = new Map<string, LonLat[]>();
  for (const [id, set] of areas) {
    const ring = traceOuter(owner, set);
    if (ring.length === 0) {
      result.set(id, []);
      continue;
    }
    const cut = ring.findIndex(([x, y]) => isJunction(owner, x, y));
    let pts: XY[];
    if (cut === -1) {
      pts = simplifyLoop(ring, grid.cellM);
    } else {
      const rot = [...ring.slice(cut), ...ring.slice(0, cut), ring[cut]];
      pts = [rot[0]];
      let from = 0;
      for (let i = 1; i < rot.length; i++) {
        if (i === rot.length - 1 || isJunction(owner, rot[i][0], rot[i][1])) {
          pts.push(...simplifyPiece(rot.slice(from, i + 1), grid.cellM).slice(1));
          from = i;
        }
      }
    }
    const out = pts.map(toLonLat);
    out[out.length - 1] = out[0];
    result.set(id, out);
  }
  return result;
}

/** One mask's outer ring; see `outlines`. */
export function outline(mask: boolean[][], grid: Grid): LonLat[] {
  const owner = mask.map((row) => row.map((v) => (v ? 0 : -1)));
  return outlines(owner, grid, new Map([['mask', new Set([0])]])).get('mask')!;
}

// From this file, not the working directory, as transform.ts does: run from
// the repo root, process.cwd() put OUT one level above the repo.
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(HERE, '../../data/areas.geojson');
const INDEX = resolve(HERE, '../static/data/routes-index.json');
const LINES = resolve(HERE, '../../data/route-lines.geojson');
const DEM = process.env.KAAPSPOOR_DEM ?? resolve(HERE, '../../data/dem/dem-cape-town.tif');

/**
 * Another region's areas, added to the file without touching the shapes already in it:
 *   npm run areas:shapes -- --region cape-winelands
 * Away from Cape Town the guide's routes are single points with no drawn line, so the reach is long
 * and the wash keeps to the mountains (ground at or above `floorM`) rather than circling each point.
 * An area already in the file is left alone, hand corrections and all.
 */
const REGION_SHAPES: Record<string, { reachM: number; floorM: number; cellM: number }> = {
  'cape-winelands': { reachM: 4500, floorM: 250, cellM: 100 },
  // Lower ground and a longer reach: these mountains stand in the sea, and the guide's starts are far apart.
  overberg: { reachM: 6500, floorM: 5, cellM: 100 },
  // The guide's four Little Karoo starts are 15-45 km apart in a dry basin: a long reach, the mountains only.
  'little-karoo': { reachM: 15000, floorM: 500, cellM: 150 }
};

async function addRegion(regionId: string) {
  const cfg = REGION_SHAPES[regionId];
  if (!cfg) throw new Error(`no shape settings for region ${regionId}`);
  const region = regionById(regionId);
  const dem = await openDem(process.env.KAAPSPOOR_DEM ?? resolve(HERE, `../../data/dem/dem-${regionId}.tif`));
  if (!dem) throw new Error(`could not open the DEM for ${regionId}`);
  const file = JSON.parse(readFileSync(OUT, 'utf-8')) as { type: string; features: { properties: { areaId: string } }[] };
  const have = new Set(file.features.map((f) => f.properties.areaId));

  const entries = entriesInRegion(JSON.parse(readFileSync(INDEX, 'utf-8')) as RouteIndexEntry[], region);
  const lines = (JSON.parse(readFileSync(LINES, 'utf-8')) as { features: LineLike[] }).features;
  const seeds = new Map([...seedPoints(entries, lines)].filter(([id]) => id.includes('--')));
  const grid: Grid = { ...region.bbox, cellM: cfg.cellM };
  const high = (lon: number, lat: number) => (dem.sample(lon, lat) ?? -Infinity) >= cfg.floorM;
  const masks = partition(seeds, grid, high, cfg.reachM);
  const ids = [...masks.keys()].sort();
  const kept = new Map(ids.map((id) => [id, largestComponent(masks.get(id)!)]));
  const owner = kept.get(ids[0])!.map((row, r) => row.map((_, c) => ids.findIndex((id) => kept.get(id)![r][c])));
  const rings = outlines(owner, grid, new Map(ids.map((id, i) => [id, new Set([i])])));
  const added = ids.filter((id) => !have.has(id) && rings.get(id)!.length > 3);
  for (const areaId of added) {
    file.features.push({
      type: 'Feature', properties: { areaId, parent: null },
      geometry: { type: 'Polygon', coordinates: [rings.get(areaId)!] }
    } as never);
  }
  writeFileSync(OUT, JSON.stringify(file, null, 1) + '\n', 'utf-8');
  console.log(`${regionId}: added ${added.length} area(s): ${added.join(', ') || 'none'}; left alone: ${ids.filter((id) => have.has(id)).join(', ') || 'none'}`);
}

async function main() {
  const at = process.argv.indexOf('--region');
  if (at !== -1) return addRegion(process.argv[at + 1]);
  if (existsSync(OUT) && !process.argv.includes('--force')) {
    console.error('data/areas.geojson exists; pass --force to replace it (this discards hand corrections)');
    process.exitCode = 1;
    return;
  }
  const dem = await openDem(DEM);
  if (!dem) {
    console.error(`Could not open the DEM at ${DEM}.`);
    process.exitCode = 1;
    return;
  }

  const entries = entriesInRegion(JSON.parse(readFileSync(INDEX, 'utf-8')) as RouteIndexEntry[]);
  const lines = (JSON.parse(readFileSync(LINES, 'utf-8')) as { features: LineLike[] }).features;
  const seeds = seedPoints(entries, lines);

  const grid: Grid = { ...SHIPPED_REGION.bbox, cellM: CELL_M };
  const isLand = (lon: number, lat: number) => (dem.sample(lon, lat) ?? -Infinity) >= LAND_M;
  const masks = partition(seeds, grid, isLand, REACH_M);

  const kept = new Map<string, boolean[][]>();
  for (const [id, mask] of [...masks].sort(([a], [b]) => a.localeCompare(b))) {
    kept.set(id, largestComponent(mask));
  }

  // One owner grid for every outline, so shared edges come out identical.
  const ids = [...kept.keys()];
  const owner = kept.get(ids[0])!.map((row, r) =>
    row.map((_, c) => ids.findIndex((id) => kept.get(id)![r][c]))
  );
  const sets = new Map(ids.map((id, i) => [id, new Set([i])]));
  const sideIdx = ids.flatMap((id, i) => (id.startsWith(`${TABLE_MOUNTAIN}--`) ? [i] : []));
  sets.set(TABLE_MOUNTAIN, new Set(sideIdx));
  kept.set(
    TABLE_MOUNTAIN,
    owner.map((row) => row.map((o) => sideIdx.includes(o)))
  );
  const rings = outlines(owner, grid, sets);

  const features = [...kept.keys()].map((areaId) => ({
    type: 'Feature' as const,
    properties: {
      areaId,
      parent: areaId.startsWith(`${TABLE_MOUNTAIN}--`) ? TABLE_MOUNTAIN : null
    },
    geometry: { type: 'Polygon' as const, coordinates: [rings.get(areaId)!] }
  }));

  writeFileSync(OUT, JSON.stringify({ type: 'FeatureCollection', features }, null, 1) + '\n', 'utf-8');

  console.log(`cellM ${CELL_M}, reachM ${REACH_M}; cells per area:\n`);
  for (const [id, mask] of kept) {
    const cells = mask.reduce((n, row) => n + row.filter(Boolean).length, 0);
    console.log(`  ${id}: ${cells}`);
  }
  console.log(`\n${features.length} area(s) written to ${OUT}.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((err: unknown) => {
    console.error(`area-shapes failed: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
