import { haversineM } from '../map/snap';
import type { ParsedTrack, TrackPt } from './gpx';
import type { SavedTrack } from './store';

/**
 * Heights for a track that came without any (a planner's route, a drawn line): read from the
 * map's own terrain at each point. The ground under a walked line is the height that was
 * walked. About 38 m between terrain samples, so it is the shape of the climb, not a survey.
 */

/** One terrain tile, decoded: `size` pixels a side, RGBA, heights in Mapbox's encoding. */
export interface DemTile {
  size: number;
  data: Uint8ClampedArray;
}
/** Reads a terrain tile, or null where the map has none. */
export type TileReader = ((z: number, x: number, y: number) => Promise<DemTile | null>) & {
  /** Which edition of the terrain it reads (map/terrain-editions.ts); absent for a phone's copy it cannot tell. */
  readonly edition?: number;
  /** Whether that is the one this build lists for the region: only then may what is read put the account's right. */
  readonly published?: boolean;
};

/** The terrain archives' deepest zoom. */
export const DEM_ZOOM = 12;

/**
 * What ground here can be. The highest is Thabana Ntlenyana, 3,482 m, just over the border in Lesotho and on
 * the Southern Drakensberg map (South Africa's own is Mafadi, 3,450 m); the lowest the maps hold is a
 * quarry near Durban, 41 m below the sea.
 *
 * The maps made before 2027 have heights far outside it (6,358 m, -195 m) where the ground crosses
 * 3,107.2 m, and a phone keeps the region it downloaded.
 */
const LOWEST_M = -50;
const HIGHEST_M = 3500;
/** Metres up for each along: steeper than all but one in a million neighbouring heights of the ground the maps are made from. */
const STEEPEST = 4;
/** Two heights this close are never a jump, however close the points. */
const JUMP_MIN_M = 5;
/** Of the runs of heights that agree, the longest so many are tried as the ones to believe. */
const RUNS_TRIED = 8;

const possible = (h: number) => h >= LOWEST_M && h <= HIGHEST_M;

/** The height of a cell, held at the tile's edge; null where the tile is empty, past the region's own edge. */
function metres(t: DemTile, px: number, py: number): number | null {
  const x = Math.min(t.size - 1, Math.max(0, px));
  const y = Math.min(t.size - 1, Math.max(0, py));
  const i = (y * t.size + x) * 4;
  const v = t.data[i] * 65536 + t.data[i + 1] * 256 + t.data[i + 2];
  return v === 0 || t.data[i + 3] === 0 ? null : -10000 + v * 0.1;
}

/** Where the first of a height's three bytes changes: an old map's cells on this contour are a blend of the two. */
const SPOILT_M = 3107.2;
/** Further than this from the middle height of the nine cells about it, one on that contour is such a blend. */
const SPOILT_OFF_M = 20;

/** The height of a cell when it can be the ground's, 'wrong' when it cannot, null where the tile is empty. */
function cell(t: DemTile, px: number, py: number): number | 'wrong' | null {
  const h = metres(t, px, py);
  if (h === null) return null;
  if (!possible(h)) return 'wrong';
  const about: number[] = [];
  for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
    const z = metres(t, px + x, py + y);
    if (z !== null) about.push(z);
  }
  about.sort((a, b) => a - b);
  const crosses = about[0] < SPOILT_M && about[about.length - 1] >= SPOILT_M;
  return crosses && Math.abs(h - about[about.length >> 1]) > SPOILT_OFF_M ? 'wrong' : h;
}

/**
 * The heights along a line with those no ground has taken out: outside the country's range, or a jump from
 * their neighbours steeper than any slope. Of heights that disagree the most that agree along the line are
 * believed. Where two such sets are as many, only what is in both is; with nothing in both (two points, say)
 * nothing tells which is wrong, and all stay. One taken out is read between the believed ones either side, or
 * is as the nearest at an end. Null stays null.
 */
export function soundHeights(points: readonly (readonly [number, number, ...unknown[]])[], heights: (number | null)[]): (number | null)[] {
  const apart = (i: number, j: number) => haversineM([points[i][0], points[i][1]], [points[j][0], points[j][1]]);
  const agree = (i: number, j: number) => {
    const rise = Math.abs(heights[i]! - heights[j]!);
    return rise <= JUMP_MIN_M || rise <= JUMP_MIN_M + STEEPEST * apart(i, j);
  };
  const could = heights.flatMap((h, i) => (h !== null && possible(h) ? [i] : []));
  // Runs in which each agrees with the next, and from each run every further one, either way, that agrees with the last.
  const runs: [number, number][] = [];
  for (let k = 0; k < could.length; ) {
    const start = k++;
    while (k < could.length && agree(could[k - 1], could[k])) k++;
    runs.push([start, k]);
  }
  let sets: number[][] = [];
  for (const [from, to] of runs.sort((a, b) => b[1] - b[0] - (a[1] - a[0])).slice(0, RUNS_TRIED)) {
    const set = could.slice(from, to);
    for (let k = to; k < could.length; k++) if (agree(set[set.length - 1], could[k])) set.push(could[k]);
    const before: number[] = [];
    for (let k = from - 1; k >= 0; k--) if (agree(before[before.length - 1] ?? set[0], could[k])) before.push(could[k]);
    set.unshift(...before.reverse());
    if (!sets.length || set.length > sets[0].length) sets = [set];
    else if (set.length === sets[0].length) sets.push(set);
  }
  let good = sets[0] ?? [];
  for (const s of sets.slice(1)) {
    const other = new Set(s);
    good = good.filter((i) => other.has(i));
  }
  if (!good.length) good = could;
  if (good.length === heights.length) return heights;

  const out = [...heights];
  for (let i = 0, g = 0; i < out.length; i++) {
    while (g < good.length && good[g] < i) g++;
    if (heights[i] === null || good[g] === i) continue;
    const [a, b] = [good[g - 1], good[g]];
    if (a === undefined || b === undefined) {
      out[i] = heights[a ?? b] ?? null;
      continue;
    }
    let [done, all] = [0, 0];
    for (let k = a; k < b; k++) {
      if (k === i) done = all;
      all += apart(k, k + 1);
    }
    out[i] = Math.round(heights[a]! + (all > 0 ? done / all : 0) * (heights[b]! - heights[a]!));
  }
  return out;
}

/** The height at each [lon, lat] along a line, to the metre and sound; null where the map has none. Fails when any of it cannot be read. */
export async function heightsFor(points: [number, number][], read: TileReader): Promise<(number | null)[]> {
  const n = 2 ** DEM_ZOOM;
  const tiles = new Map<string, Promise<DemTile | null>>();
  const out: (number | null)[] = [];
  for (const [lon, lat] of points) {
    const fx = ((lon + 180) / 360) * n;
    const rad = (lat * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n;
    const tx = Math.floor(fx);
    const ty = Math.floor(fy);
    const key = `${tx}/${ty}`;
    if (!tiles.has(key)) tiles.set(key, read(DEM_ZOOM, tx, ty));
    const tile = await tiles.get(key)!;
    if (!tile) {
      out.push(null);
      continue;
    }
    // Between the four pixel centres round the point (held at the tile's edge).
    const px = (fx - tx) * tile.size - 0.5;
    const py = (fy - ty) * tile.size - 0.5;
    const x0 = Math.floor(px);
    const y0 = Math.floor(py);
    const ax = px - x0;
    const ay = py - y0;
    // Only the possible ones of the four: one that is not says nothing of the ground beside it.
    let [sum, weight] = [0, 0];
    let wrong = false;
    for (const [dx, dy, w] of [[0, 0, (1 - ax) * (1 - ay)], [1, 0, ax * (1 - ay)], [0, 1, (1 - ax) * ay], [1, 1, ax * ay]]) {
      const h = cell(tile, x0 + dx, y0 + dy);
      if (h === null) continue;
      if (h === 'wrong') wrong = true;
      else [sum, weight] = [sum + w * h, weight + w];
    }
    // With none, a height that cannot be: read from the points either side, below.
    out.push(weight > 0 ? Math.round(sum / weight) : wrong ? -10000 : null);
  }
  return soundHeights(points, out);
}

/**
 * The map's height under every point, segment by segment (null where it has none), or null when
 * the map has none for the track at all. Fails when some of it cannot be read: part of a climb is none. For a phone's recording, whose GPS heights wander by tens
 * of metres: its profile and climb read these, its own heights stay as recorded.
 */
export async function mapHeightsFor(t: ParsedTrack, read: TileReader): Promise<(number | null)[][] | null> {
  const out: (number | null)[][] = [];
  for (const s of t.segments) out.push(await heightsFor(s.map((p): [number, number] => [p[0], p[1]]), read));
  return out.some((s) => s.some((v) => v !== null)) ? out : null;
}

/**
 * The track with the map's heights, or null when it is to be left as it is: it has heights of
 * its own (even some), or the map has none for it. Fails when some of it cannot be read.
 */
export async function withMapHeights(t: ParsedTrack, read: TileReader): Promise<ParsedTrack | null> {
  if (t.segments.some((s) => s.some((p) => p[2] !== null))) return null;
  let any = false;
  const segments: TrackPt[][] = [];
  for (const s of t.segments) {
    const h = await heightsFor(s.map((p): [number, number] => [p[0], p[1]]), read);
    if (h.some((v) => v !== null)) any = true;
    segments.push(s.map((p, i): TrackPt => [p[0], p[1], h[i], p[3]]));
  }
  return any ? { ...t, segments } : null;
}

/**
 * The track with the heights no ground has taken out of those read from the map. One whose terrain
 * is known was read soundly. Its own heights are never touched: a file may be of a walk anywhere.
 */
export function sound<T extends SavedTrack>(t: T): T {
  if (t.heightsFrom !== 'map' || t.terrain !== undefined || !t.segments?.length) return t;
  const mend = (s: TrackPt[], z: (number | null)[] | undefined) => (z?.length === s.length ? soundHeights(s, z) : z);
  if (t.mapHeights) {
    const mapHeights = t.mapHeights.map((z, i) => mend(t.segments[i] ?? [], z)!);
    return mapHeights.every((z, i) => z === t.mapHeights![i]) ? t : { ...t, mapHeights };
  }
  let mended = false;
  const segments = t.segments.map((s) => {
    const own = s.map((p) => p[2]);
    const z = mend(s, own)!;
    if (z === own) return s;
    mended = true;
    return s.map((p, i): TrackPt => [p[0], p[1], z[i], p[3]]);
  });
  return mended ? { ...t, segments } : t;
}
