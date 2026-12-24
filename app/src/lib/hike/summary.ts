/**
 * What a finished hike comes to: the plan beside what was walked, the time moving and stopped,
 * the places passed, and a small line and profile to draw it by. Pure: built once at Finish and
 * kept as it is, so it stays small (whole metres, five decimals, a few hundred points).
 *
 * A hike that hides its ends never shows where its track starts or ends: the line and profile
 * lose every point within HIDDEN_END_M of either end, wherever in the walk, and a place passed
 * there loses its time. A followed track (a GPX file or an earlier recording) may start at home
 * too: its own line is not drawn, and a place near either end of it loses its time. The figures
 * (how far, how long) are the whole walk's. A summary is for the hiker's own screen: beside the line
 * others are shown, whole figures say how much was cut, so what is shared is made in share-picture.ts.
 */
import { profilePoints, totalAscentM, totalDistanceM, type Point3 } from '../map/profile';
import { haversineM } from '../map/snap';
import { naismithS } from '../map/trip-progress';
import type { TrackPt } from '../tracks/gpx';
import { HIDDEN_END_M, inHiddenEnd, trimEnds } from '../tracks/hide-ends';
import { simplify } from '../tracks/simplify';
import type { Pass } from './ahead';
import type { HikePlan } from './plan';

export interface HikeSummary {
  version: 1;
  /** Null for a free walk. */
  planned: { distanceM: number; ascentM: number; naismithS: number } | null;
  /** distanceM and ascentM are null with no recording; movingS and stoppedS with no times. */
  actual: { distanceM: number | null; ascentM: number | null; elapsedS: number; movingS: number | null; stoppedS: number | null };
  /** Time taken over Naismith's time for the distance and climb walked: 1.2 is 20% slower. */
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
}

/** Slower than this for STOP_MIN_S or more is a stop, not walking. m/s. */
export const STOP_SPEED_MS = 0.3;
export const STOP_MIN_S = 120;

const MAX_LINE_POINTS = 300;
const MAX_PROFILE_POINTS = 200;

export interface SummaryTrack {
  segments: TrackPt[][];
  /** The map's height under each point, preferred to the points' own. */
  mapHeights?: (number | null)[][];
}

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;
const metres = (a: TrackPt, b: TrackPt) => haversineM([a[0], a[1]], [b[0], b[1]]);
const coordsOf = (segment: TrackPt[]): Point3[] =>
  segment.map((p): Point3 => (p[2] === null ? [p[0], p[1]] : [p[0], p[1], p[2]]));

/** Runs of a line for drawing: at most MAX_LINE_POINTS in all, five decimals. */
function linesOf(segments: TrackPt[][]): [number, number][][] {
  return simplify(segments, 5, MAX_LINE_POINTS).map((run) =>
    run.map(([lon, lat]): [number, number] => [round5(lon), round5(lat)])
  );
}

/**
 * Distance and time along the segments. A stop is a run of timed points that stays within
 * STOP_SPEED_MS × STOP_MIN_S of where it began for STOP_MIN_S or more: its time is stopped, and
 * only the ground from its first point to its last counts as distance, not the drift between.
 */
function walked(segments: TrackPt[][]): { distanceM: number; movingS: number | null; stoppedS: number | null } {
  const reach = STOP_SPEED_MS * STOP_MIN_S;
  let distanceM = 0;
  let movingMs = 0;
  let stoppedMs = 0;
  let timed = false;
  for (const s of segments) {
    if (s.some((p) => p[3] !== null)) timed = true;
    let i = 0;
    while (i < s.length - 1) {
      const a = s[i];
      if (a[3] !== null) {
        let j = i;
        while (j + 1 < s.length && s[j + 1][3] !== null && metres(a, s[j + 1]) <= reach) j++;
        const span = s[j][3]! - a[3];
        if (j > i && span >= STOP_MIN_S * 1000) {
          stoppedMs += span;
          distanceM += metres(a, s[j]);
          i = j;
          continue;
        }
      }
      const b = s[i + 1];
      distanceM += metres(a, b);
      if (a[3] !== null && b[3] !== null && b[3] > a[3]) movingMs += b[3] - a[3];
      i++;
    }
  }
  return {
    distanceM,
    movingS: timed ? Math.round(movingMs / 1000) : null,
    stoppedS: timed ? Math.round(stoppedMs / 1000) : null
  };
}

function ascentOf(segments: TrackPt[][]): number | null {
  let up: number | null = null;
  for (const s of segments) {
    const a = totalAscentM(coordsOf(s));
    if (a !== null) up = (up ?? 0) + a;
  }
  return up;
}

/** Height against distance along the segments, the gaps between them not walked. */
function profileOf(segments: TrackPt[][]): HikeSummary['profile'] {
  const out: { distanceM: number; elevationM: number }[] = [];
  let offset = 0;
  for (const s of segments) {
    const coords = coordsOf(s);
    for (const p of profilePoints(coords)) out.push({ distanceM: offset + p.distanceM, elevationM: p.elevationM });
    offset += totalDistanceM(coords);
  }
  if (out.length === 0) return null;
  const picked =
    out.length <= MAX_PROFILE_POINTS
      ? out
      : Array.from({ length: MAX_PROFILE_POINTS }, (_, k) => out[Math.round((k * (out.length - 1)) / (MAX_PROFILE_POINTS - 1))]);
  return picked.map((p) => ({ distanceM: Math.round(p.distanceM), elevationM: Math.round(p.elevationM) }));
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
}): HikeSummary {
  const { plan, track, passes, startedAt, finishedAt, hideEnds } = input;
  const elapsedS = Math.max(0, Math.round((finishedAt - startedAt) / 1000));
  const planned = plannedOf(plan);
  // A followed track is the hiker's own line, not a published route: hidden whole, since trimming
  // it would still draw the way to its ends.
  const ownLine = plan?.source === 'track';
  const routeLine =
    planned && !(hideEnds && ownLine) ? linesOf([plan!.coords.map((p): TrackPt => [p[0], p[1], null, null])])[0] : null;

  const points = (track?.segments ?? []).map((s, si) =>
    s.map((p, i): TrackPt => [p[0], p[1], track!.mapHeights?.[si]?.[i] ?? p[2], p[3]])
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

  const walk = walked(points);
  const up = ascentOf(points);
  const distanceM = Math.round(walk.distanceM);
  const ascentM = up === null ? null : Math.round(up);
  const expected = naismithS(distanceM, ascentM ?? 0);
  const pace = expected > 0 ? Math.round(((walk.movingS ?? elapsedS) / expected) * 100) / 100 : null;

  return {
    version: 1,
    planned,
    actual: { distanceM, ascentM, elapsedS, movingS: walk.movingS, stoppedS: walk.stoppedS },
    pace,
    passed,
    shape: linesOf(kept),
    routeLine,
    profile: profileOf(kept)
  };
}
