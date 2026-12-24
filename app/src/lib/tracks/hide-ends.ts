import { haversineM } from '$lib/map/snap';
import type { TrackPt } from './gpx';

/**
 * The radius hidden around each end of a track when a hike hides its ends: metres in a straight
 * line from the first point and from the last. This is what the phone cuts from the summary on the
 * hiker's own screen, and nothing anyone else is shown. What other people see, and the picture a hiker
 * shares (hike/share-picture.ts), is the server's line, cut wider, at a hidden zone that
 * is not centred on the end (server/.../hike/HiddenEnds.java): a plain circle, seen from enough
 * sides, gives its centre away.
 */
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
 * Whether a point is in a hidden end: within `m` metres, in a straight line, of the track's first
 * point or its last. False for every point when `m` is 0 or the track has no points.
 */
export function inHiddenEnd(segments: TrackPt[][], m: number): (p: TrackPt) => boolean {
  const live = segments.filter((s) => s.length > 0);
  if (live.length === 0 || m <= 0) return () => false;
  const first = live[0][0];
  const last = live[live.length - 1].at(-1)!;
  return (p) => haversineM([p[0], p[1]], [first[0], first[1]]) <= m || haversineM([p[0], p[1]], [last[0], last[1]]) <= m;
}

/**
 * The track without its hidden ends: every point within `m` metres, in a straight line, of the
 * first point or the last, wherever in the walk it falls (a walk that passes its start again
 * halfway loses those points too). What is left comes as runs: a dropped stretch splits a
 * segment, so nothing joins the two sides of a hidden zone. A walk that never gets `m` from both
 * ends keeps nothing. `hidden` is inHiddenEnd(segments, m), passed in by a caller that has it.
 */
export function trimEnds(
  segments: TrackPt[][],
  m: number,
  hidden: (p: TrackPt) => boolean = inHiddenEnd(segments, m)
): TrackPt[][] {
  const runs: TrackPt[][] = [];
  for (const s of segments) {
    let run: TrackPt[] = [];
    for (const p of s) {
      if (hidden(p)) {
        if (run.length) runs.push(run);
        run = [];
      } else {
        run.push(p);
      }
    }
    if (run.length) runs.push(run);
  }
  return runs;
}
