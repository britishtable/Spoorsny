import { haversineM } from '$lib/map/snap';
import type { TrackPt } from './gpx';

/**
 * Whether a hike should hide where its track starts and ends: true when the first point or the
 * last is more than `radiusM` from every known point (route starts and written places). A walk
 * from a trailhead to a summit gives nothing away; one from a front door does. With nothing
 * known to measure against, the ends are hidden.
 */
export function hideEndsDefault(segments: TrackPt[][], known: [number, number][], radiusM = 300): boolean {
  const live = segments.filter((s) => s.length > 0);
  if (live.length === 0) return true;
  const first = live[0][0];
  const last = live[live.length - 1].at(-1)!;
  const near = (p: TrackPt) => known.some((k) => haversineM([p[0], p[1]], k) <= radiusM);
  return !near(first) || !near(last);
}
