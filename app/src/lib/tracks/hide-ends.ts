import { haversineM } from '$lib/map/snap';
import type { TrackPt } from './gpx';

/** How much of each end of a track is hidden when a hike hides its ends, in metres walked. */
export const HIDDEN_END_M = 300;

/**
 * Whether a hike should hide where its track starts and ends: true when the first point or the
 * last is more than `radiusM` from every known point (route starts and written places). A walk
 * from a trailhead to a summit gives nothing away; one from a front door does. With nothing
 * known to measure against, the ends are hidden.
 */
export function hideEndsDefault(segments: TrackPt[][], known: [number, number][], radiusM = HIDDEN_END_M): boolean {
  const live = segments.filter((s) => s.length > 0);
  if (live.length === 0) return true;
  const first = live[0][0];
  const last = live[live.length - 1].at(-1)!;
  const near = (p: TrackPt) => known.some((k) => haversineM([p[0], p[1]], k) <= radiusM);
  return !near(first) || !near(last);
}

/**
 * The track without its first and last `m` metres walked, counted across segments (a gap between
 * two segments is not walked). Points are dropped, never moved, so every point kept is at least `m`
 * from either end along the walk. A walk shorter than both ends together keeps nothing: an end
 * hidden by halves would still give away where it was.
 */
export function trimEnds(segments: TrackPt[][], m: number): TrackPt[][] {
  const along: number[][] = [];
  let walked = 0;
  for (const s of segments) {
    along.push(s.map((p, i) => (walked += i === 0 ? 0 : haversineM([s[i - 1][0], s[i - 1][1]], [p[0], p[1]]))));
  }
  if (walked < 2 * m) return [];
  return segments
    .map((s, si) => s.filter((_, i) => along[si][i] >= m && walked - along[si][i] >= m))
    .filter((s) => s.length > 0);
}
