import type { ParsedTrack, TrackPt } from './gpx';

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
export type TileReader = (z: number, x: number, y: number) => Promise<DemTile | null>;

/** The terrain archives' deepest zoom. */
export const DEM_ZOOM = 12;

function metres(t: DemTile, px: number, py: number): number {
  const x = Math.min(t.size - 1, Math.max(0, px));
  const y = Math.min(t.size - 1, Math.max(0, py));
  const i = (y * t.size + x) * 4;
  return -10000 + (t.data[i] * 65536 + t.data[i + 1] * 256 + t.data[i + 2]) * 0.1;
}

/** The height at each [lon, lat], to the metre; null where no terrain could be read. */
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
    if (!tiles.has(key)) tiles.set(key, read(DEM_ZOOM, tx, ty).catch(() => null));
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
    const top = metres(tile, x0, y0) * (1 - ax) + metres(tile, x0 + 1, y0) * ax;
    const bottom = metres(tile, x0, y0 + 1) * (1 - ax) + metres(tile, x0 + 1, y0 + 1) * ax;
    out.push(Math.round(top * (1 - ay) + bottom * ay));
  }
  return out;
}

/**
 * The map's height under every point, segment by segment (null where it has none), or null when
 * the map has none for the track at all. For a phone's recording, whose GPS heights wander by tens
 * of metres: its profile and climb read these, its own heights stay as recorded.
 */
export async function mapHeightsFor(t: ParsedTrack, read: TileReader): Promise<(number | null)[][] | null> {
  const out: (number | null)[][] = [];
  for (const s of t.segments) out.push(await heightsFor(s.map((p): [number, number] => [p[0], p[1]]), read));
  return out.some((s) => s.some((v) => v !== null)) ? out : null;
}

/**
 * The track with the map's heights, or null when it is to be left as it is: it has heights of
 * its own (even some), or the map has none for it.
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
