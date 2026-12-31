import type { Hike, LinePart } from '../../data/types';
import type { ParsedTrack, TrackPt } from '../../tracks/gpx';
import { cutTo } from '../../tracks/part';

/** A recording of twelve points, one a minute from T0, 100 m apart going north, at heights from 100 to 210 m. */
export const T0 = Date.UTC(2026, 11, 28, 6);
export const min = (n: number): number => T0 + n * 60_000;
export const iso = (ms: number): string => new Date(ms).toISOString();
export const point = (n: number): TrackPt => [18.4, -33.95 + (n * 100) / 111_195, 100 + n * 10, min(n)];
export const twelve = (): ParsedTrack => ({ name: 'Walk', segments: [Array.from({ length: 12 }, (_, i) => point(i))], marks: [] });

/** The hike with this part of its line, and the times and box of it: as `movePart` leaves them. Its figures are not touched. */
export function trimmed(h: Hike, part: LinePart, segments: TrackPt[][] = twelve().segments): Hike {
  const kept = cutTo({ segments }, part).segments.flat();
  const [lons, lats] = [kept.map((p) => p[0]), kept.map((p) => p[1])];
  return {
    ...h, startedAt: iso(kept[0][3]!), finishedAt: iso(kept.at(-1)![3]!),
    line: {
      ...h.line!, part, startedAt: kept[0][3], endedAt: kept.at(-1)![3],
      bbox: [Math.min(...lons), Math.min(...lats), Math.max(...lons), Math.max(...lats)]
    }
  };
}
