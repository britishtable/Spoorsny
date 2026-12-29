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
 * What the switch for hiding the ends says, on or off. It is off until the hiker turns it on. "At least": the
 * server's hidden zone is wider than HIDDEN_END_M, and not centred on the end.
 */
export const endsWords = (hidden: boolean, others: OthersHide): string => hidden
  ? "Others don't see the first and last part of your line, at least 300 m at each end."
  : `Others see exactly where your line starts and ends${SHOWN_ANYWAY[others]} Turn this on to leave out at least 300 m at each end.`;

/** Whether the hiker's other hikes hide the place where this one starts or ends (hike/ends-nearby.ts). */
export type OthersHide = 'yes' | 'no' | 'unknown';
const SHOWN_ANYWAY: Record<OthersHide, string> = {
  yes: '. Your other hikes hide this place. This one will show it.',
  no: '.',
  unknown: ', even if your other hikes hide that place.'
};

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
