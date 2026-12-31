/**
 * What a finished hike comes to: the plan beside what was walked, the time moving and stopped,
 * the places passed, and a small line and profile to draw it by. Pure: built once at Finish and
 * kept as it is, so it stays small (whole metres, five decimals, a few hundred points).
 *
 * A hike that hides its ends never shows where its track starts or ends: the line
 * loses every point within HIDDEN_END_M of either end, wherever in the walk, and a place passed
 * there loses its time. A followed track (a GPX file or an earlier recording) may start at home
 * too: its own line is not drawn, and a place near either end of it loses its time. The figures
 * (how far, how long, the profile) are the whole walk's. A summary is for the hiker's own screen: beside the line
 * others are shown, whole figures say how much was cut, so what is shared is made in share-picture.ts.
 */
import type { PartEnds } from '../data/types';
import { cumulativeDistanceM, totalAscentM, totalDistanceM, type Point3 } from '../map/profile';
import { naismithS } from '../map/trip-progress';
import type { TrackPt } from '../tracks/gpx';
import { HIDDEN_END_M, inHiddenEnd, trimEnds } from '../tracks/hide-ends';
import { simplify } from '../tracks/simplify';
import { figuresMark, walkedTrack } from '../tracks/walked';
import type { Pass } from './ahead';
import type { HikePlan } from './plan';

/** A finished hike as it is measured and drawn: its summary with the figures in it. */
export interface MeasuredSummary {
  version: 1;
  /** Null for a free walk. */
  planned: { distanceM: number; ascentM: number; naismithS: number } | null;
  /** distanceM and ascentM are null with no recording; movingS and stoppedS, which add up to elapsedS, with no times. */
  actual: {
    distanceM: number | null; ascentM: number | null; elapsedS: number; movingS: number | null; stoppedS: number | null;
    /**
     * What these, the pace and the profile were measured on and how (figuresMark in tracks/walked.ts); absent on
     * those from before it was said.
     */
    terrain?: number;
  };
  /** Time moving over Naismith's time for the distance and climb walked: 1.2 is 20% slower. */
  pace: number | null;
  /** `at` null when hidden. */
  passed: { name: string; kind: string; at: number | null }[];
  /**
   * The track, simplified (at most 300 points in all), as runs: a gap in the recording or a hidden
   * end splits it, so no line is drawn across either.
   */
  shape: [number, number][][];
  /**
   * The plan line, simplified; the line out of an out-and-back. Null for a free walk, and for a
   * followed track when the ends are hidden.
   */
  routeLine: [number, number][] | null;
  profile: { distanceM: number; elevationM: number }[] | null;
  /**
   * The part of the recording that all this is of; absent for the whole. Where the hike's is another by now, the shape,
   * the profile and the places passed are not the hike's: read a summary through summaryNow (summary-view.ts).
   */
  part?: PartEnds;
}

/** What is kept of it with the hike: how far, how high and how long moving are the hike's own (library/figures.ts puts them back). */
export type HikeSummary = Omit<MeasuredSummary, 'actual'> & { actual: Pick<MeasuredSummary['actual'], 'elapsedS' | 'stoppedS'> };

const MAX_LINE_POINTS = 300;
const MAX_PROFILE_POINTS = 200;

export interface SummaryTrack {
  segments: TrackPt[][];
  /** The map's height under each point, preferred to the points' own. */
  mapHeights?: (number | null)[][];
  heightsFrom?: 'map';
  terrain?: number;
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

/** Runs of a line for drawing: at most MAX_LINE_POINTS in all, five decimals. */
function linesOf(segments: TrackPt[][]): [number, number][][] {
  return simplify(segments, 5, MAX_LINE_POINTS).map((run) =>
    run.map(([lon, lat]): [number, number] => [round5(lon), round5(lat)])
  );
}

/** Height against distance along the stretches, the gaps between them not walked. */
function profileOf(lines: Point3[][]): HikeSummary['profile'] {
  const out: { distanceM: number; elevationM: number }[] = [];
  let before = 0;
  for (const line of lines) {
    const at = cumulativeDistanceM(line);
    line.forEach((p, i) => { if (p.length === 3) out.push({ distanceM: before + at[i], elevationM: p[2] }); });
    before += at.at(-1) ?? 0;
  }
  if (out.length === 0) return null;
  const picked =
    out.length <= MAX_PROFILE_POINTS
      ? out
      : Array.from({ length: MAX_PROFILE_POINTS }, (_, k) => out[Math.round((k * (out.length - 1)) / (MAX_PROFILE_POINTS - 1))]);
  return picked.map((p) => ({ distanceM: Math.round(p.distanceM), elevationM: Math.round(p.elevationM) }));
}

/** Time moving (or, where that is not known, all the time) over Naismith's time for this distance and climb; null where that is none. */
export function paceOf(distanceM: number, ascentM: number | null, seconds: number): number | null {
  const expected = naismithS(distanceM, ascentM ?? 0);
  return expected > 0 ? Math.round((seconds / expected) * 100) / 100 : null;
}

/**
 * What all of a line comes to, for the hiker's own eyes: nothing is left out of it for hidden
 * ends. All the time of the hike not spent moving is stopped, the recorder's pauses with it.
 */
export function walkedFigures(track: SummaryTrack, elapsedS: number): Pick<MeasuredSummary, 'actual' | 'pace' | 'profile'> {
  const walk = walkedTrack(track.segments, track.mapHeights);
  const distanceM = Math.round(walk.distanceM);
  const ascentM = walk.ascentM === null ? null : Math.round(walk.ascentM);
  const movingS = walk.movingS === null ? null : Math.min(elapsedS, Math.round(walk.movingS));
  return {
    actual: { distanceM, ascentM, elapsedS, movingS, stoppedS: movingS === null ? null : elapsedS - movingS,
      terrain: figuresMark(track) },
    pace: paceOf(distanceM, ascentM, movingS ?? elapsedS),
    profile: profileOf(walk.stretches.map((s) => s.line))
  };
}

function plannedOf(plan: HikePlan | null): HikeSummary['planned'] {
  if (!plan || plan.source === 'free' || plan.coords.length < 2) return null;
  const out = plan.shape === 'out-and-back';
  const distanceM = Math.round(totalDistanceM(plan.coords) * (out ? 2 : 1));
  const up = totalAscentM(plan.coords) ?? 0;
  const ascentM = Math.round(out ? up + (totalAscentM([...plan.coords].reverse()) ?? 0) : up);
  return { distanceM, ascentM, naismithS: Math.round(naismithS(distanceM, ascentM)) };
}

export function buildSummary(input: {
  plan: HikePlan | null;
  track: SummaryTrack | null;
  passes: Pass[];
  startedAt: number;
  finishedAt: number;
  hideEnds: boolean;
}): MeasuredSummary {
  const { plan, track, passes, startedAt, finishedAt, hideEnds } = input;
  const elapsedS = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
  const planned = plannedOf(plan);
  // A followed track is the hiker's own line, not a published route: hidden whole, since trimming
  // it would still draw the way to its ends.
  const ownLine = plan?.source === 'track';
  const routeLine =
    planned && !(hideEnds && ownLine) ? linesOf([plan!.coords.map((p): TrackPt => [p[0], p[1], null, null])])[0] : null;

  const points = (track?.segments ?? []).map((s) =>
    s.map((p): TrackPt => [p[0], p[1], null, p[3]])
  );
  const recorded = points.reduce((n, s) => n + s.length, 0) >= 2;
  const inEnd = inHiddenEnd(points, HIDDEN_END_M);
  const kept = recorded && hideEnds ? trimEnds(points, HIDDEN_END_M, inEnd) : points;

  // A place's time is hidden when it was passed in a hidden end: the point recorded nearest it in
  // time was dropped, or it is before the first point kept or after the last. Without a recording,
  // or on a followed track, when it is within HIDDEN_END_M of an end of the plan line.
  const lengthM = planned ? totalDistanceM(plan!.coords) : 0;
  const nearLineEnd = (p: Pass) => !planned || p.alongM < HIDDEN_END_M || p.alongM > lengthM - HIDDEN_END_M;
  let hidden = (_: Pass) => false;
  if (hideEnds && recorded) {
    const times = kept.flat().flatMap((p) => (p[3] === null ? [] : [p[3]]));
    const first = times.reduce((m, t) => Math.min(m, t), Infinity);
    const last = times.reduce((m, t) => Math.max(m, t), -Infinity);
    const timed = points.flat().filter((p) => p[3] !== null);
    const nearestInTime = (at: number) =>
      timed.reduce((best, p) => (Math.abs(p[3]! - at) < Math.abs(best[3]! - at) ? p : best));
    hidden = (p) =>
      times.length === 0 || p.at < first || p.at > last || inEnd(nearestInTime(p.at)) || (ownLine && nearLineEnd(p));
  } else if (hideEnds) {
    hidden = nearLineEnd;
  }
  const passed = passes.map((p) => ({ name: p.name, kind: p.kind, at: hidden(p) ? null : p.at }));

  if (!recorded) {
    return {
      version: 1,
      planned,
      actual: { distanceM: null, ascentM: null, elapsedS, movingS: null, stoppedS: null },
      pace: null,
      passed,
      shape: [],
      routeLine,
      profile: null
    };
  }

  return {
    version: 1,
    planned,
    ...walkedFigures(track!, elapsedS),
    passed,
    shape: linesOf(kept),
    routeLine
  };
}
