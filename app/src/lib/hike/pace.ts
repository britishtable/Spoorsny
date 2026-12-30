/**
 * How the hiker goes today against the time the app allows (walkS): the one pace every estimate of the likely
 * time reads. What is allowed to be down before dark is turnaround.ts's: a pace can only add to it.
 */
import { elevationAt, profilePoints } from '../map/profile';
import { groundBetween } from '../map/trip-progress';
import { haversineM } from '../map/snap';
import { lastMidnight } from '../map/sun';
import { walkS, type Ground } from '../map/walking-time';
import { acceptFix, MIN_STEP_M, RECORD_STEP_M, trackSegments, type TrackPoint } from '../track/track';
import type { TrackPt } from '../tracks/gpx';
import { climbOf, walkedStretch } from '../tracks/walked';
import type { HikePlan } from './plan';
import type { HikeProgress } from './progress';

/** No pace is known before this much of moving, */
export const LEARN_MOVING_S = 15 * 60;
/** and this much ground covered, on the level or up. */
export const LEARN_M = 1000;
export const LEARN_CLIMB_M = 100;
/** Stops are at most as long as the moving, half an hour of every hour: past that it is no longer a walk with rests. */
const STOPS_MAX = 1;
/** A pace outside these is a fault of the figures. */
const RATIO_MIN = 0.2;
const RATIO_MAX = 3;
/** Going back along the line by less than this is a GPS's wander. */
const TURN_M = 30;
/** Two points this much further apart along the line than on the ground are on two passes of it. */
const JUMP_M = 200;
const JUMP_TIMES = 4;
/** Faster than this between two points is a vehicle, not walking. */
const MAX_WALK_MS = 8000 / 3600;

/** `ratio` is the time moving over what walkS allows for the ground, `stops` the time stopped over that moving. */
export interface Pace {
  ratio: number;
  stops: number;
}
/** The pace as walkS takes it: the rests still to come with the walking. */
export const wholePace = (p: Pace | null): number | null => p && p.ratio * (1 + p.stops);

/** What a pace is learned from: a hike on a line, by its crumbs, or a recording on none. */
export type Walked = { plan: HikePlan; crumbs: TrackPoint[] } | { track: TrackPoint[] };

/**
 * The crumbs with a fix added, where it is one to keep. One on the line has its place along it, and the line's
 * own height, so that a climb too steep to cover much ground is not read as a stop. A free walk's distance is
 * read from its crumbs, so they are as close as the recorder's.
 */
export function crumbAt(crumbs: TrackPoint[], fix: TrackPoint, progress: HikeProgress, plan: HikePlan): TrackPoint[] {
  if (!acceptFix(crumbs, fix, plan.source === 'free' ? RECORD_STEP_M : MIN_STEP_M)) return crumbs;
  const { lon, lat, at, accuracy } = fix;
  const crumb: TrackPoint = { lon, lat, at, accuracy };
  // On a loop just joined its place is not known until the way round is.
  if (progress.alongM !== null && !progress.off && progress.phase !== 'free' && progress.netM == null) {
    crumb.alongM = progress.alongM;
    const alt = elevationAt(profilePoints(plan.coords), progress.alongM);
    if (alt !== null && alt !== undefined) crumb.alt = alt;
  }
  return [...crumbs, crumb];
}

const add = (a: Ground, b: Ground): Ground =>
  ({ distanceM: a.distanceM + b.distanceM, climbM: a.climbM + b.climbM, descentM: a.descentM + b.descentM });
const NONE: Ground = { distanceM: 0, climbM: 0, descentM: 0 };

/** The moving in a run of points at the line's heights, or the map's: as good as each other. */
const movingOf = (points: TrackPoint[]): number =>
  points.length < 2 ? 0 : walkedStretch(points.map((c): TrackPt => [c.lon, c.lat, c.alt ?? null, c.at]), points.map((c) => c.alt ?? null)).movingS ?? 0;

/** The ground covered along the line by a run of points on it, back and forth with it. */
function groundAlong(plan: HikePlan, run: TrackPoint[]): Ground {
  const turns = [run[0].alongM!];
  let far = turns[0];
  let way = 0;
  for (const c of run) {
    const m = c.alongM!;
    if (way === 0 ? Math.abs(m - far) >= TURN_M : (m - far) * way > 0) {
      if (way === 0) way = Math.sign(m - far);
      far = m;
    } else if (way !== 0 && (far - m) * way >= TURN_M) {
      turns.push(far);
      way = -way;
      far = m;
    }
  }
  turns.push(far);
  return turns.slice(1).reduce((g, m, i) => add(g, groundBetween(plan.coords, turns[i], m)), NONE);
}

interface Learned { ground: Ground; movingS: number; stops: number }

/** From the stretches walked on the line: time off it is no part of how fast the line is walked. */
function onLine(plan: HikePlan, crumbs: TrackPoint[], now: number): Learned | null {
  const first = crumbs.findIndex((c) => c.alongM !== undefined);
  if (first < 0) return null;
  const all = crumbs.slice(first);
  const runs: TrackPoint[][] = [];
  let run: TrackPoint[] = [];
  for (const c of all) {
    const last = run[run.length - 1];
    const jumps = last && c.alongM !== undefined &&
      Math.abs(c.alongM - last.alongM!) > JUMP_M + JUMP_TIMES * haversineM([last.lon, last.lat], [c.lon, c.lat]);
    if (run.length && (c.alongM === undefined || jumps)) {
      runs.push(run);
      run = [];
    }
    if (c.alongM !== undefined) run.push(c);
  }
  if (run.length) runs.push(run);
  const movingS = movingOf(all);
  return {
    ground: runs.reduce((g, r) => add(g, groundAlong(plan, r)), NONE),
    movingS: runs.reduce((s, r) => s + movingOf(r), 0),
    // Rests off the line are rests too, and one going on now.
    stops: movingS > 0 ? Math.max(0, (now - all[0].at) / 1000 - movingS) / movingS : 0
  };
}

/** From today's part of a recording, its pauses and any driving left out. */
function onTrack(track: TrackPoint[], now: number): Learned {
  const startOfDay = lastMidnight(now);
  const pieces: TrackPoint[][] = [];
  for (const stretch of trackSegments(track.filter((p) => p.at >= startOfDay && p.at <= now))) {
    let piece: TrackPoint[] = [stretch[0]];
    let from = stretch[0];
    for (const p of stretch.slice(1)) {
      const d = haversineM([from.lon, from.lat], [p.lon, p.lat]);
      // Closer fixes than this may be wander, which is quick enough to pass for driving.
      if (d >= MIN_STEP_M) {
        if (d / ((p.at - from.at) / 1000) > MAX_WALK_MS) {
          pieces.push(piece);
          piece = [];
        }
        from = p;
      }
      piece.push(p);
    }
    pieces.push(piece);
  }
  let [ground, movingS, spanS] = [NONE, 0, 0];
  for (const p of pieces) {
    if (p.length < 2) continue;
    const { line, distanceM, ascentM, movingS: moving } = walkedStretch(p.map((c): TrackPt => [c.lon, c.lat, c.alt ?? null, c.at]));
    const down = line.flatMap((c) => (c.length === 3 ? [c[2]] : [])).reverse();
    ground = add(ground, { distanceM, climbM: ascentM ?? 0, descentM: climbOf(down) });
    movingS += moving ?? 0;
    spanS += (p[p.length - 1].at - p[0].at) / 1000;
  }
  return { ground, movingS, stops: movingS > 0 ? Math.max(0, spanS - movingS) / movingS : 0 };
}

/**
 * The hiker's pace on this walk so far, or null until it has shown one. The one place a pace comes from: one
 * remembered from past hikes could stand in for the null.
 */
export function paceSoFar(walked: Walked, now: number): Pace | null {
  const got = 'plan' in walked ? onLine(walked.plan, walked.crumbs, now) : onTrack(walked.track, now);
  if (!got || got.movingS < LEARN_MOVING_S) return null;
  if (got.ground.distanceM < LEARN_M && got.ground.climbM < LEARN_CLIMB_M) return null;
  const allowedS = walkS(got.ground, 'plan' in walked ? walked.plan.rough ?? null : null);
  return {
    ratio: Math.min(RATIO_MAX, Math.max(RATIO_MIN, got.movingS / allowedS)),
    stops: Math.min(STOPS_MAX, got.stops)
  };
}

/** Worked out again this often, */
export const AGAIN_MS = 55_000;
/** sooner while there is none yet, */
const NONE_AGAIN_MS = 10_000;
/** a change taking about this long to come through. */
const SMOOTH_MS = 5 * 60_000;
/** and one of the rests longer: one lunch is not a habit. */
const SMOOTH_STOPS_MS = 30 * 60_000;

/** Keeps the pace of the walk named by `key` steady from one asking to the next, and works it out at most once a minute. */
export function paceKeeper(): (key: string, walked: Walked, now: number) => Pace | null {
  let last: { key: string; when: number; pace: Pace | null } | null = null;
  return (key, walked, now) => {
    const points = 'plan' in walked ? walked.crumbs : walked.track;
    // A page's clock can tick by the minute: a fix since then is later.
    const when = Math.max(now, points[points.length - 1]?.at ?? 0);
    const before = last?.key === key ? last : null;
    const age = before ? when - before.when : Infinity;
    if (before && age >= 0 && age < (before.pace ? AGAIN_MS : NONE_AGAIN_MS)) return before.pace;
    const fresh = paceSoFar(walked, when);
    const was = before?.pace;
    const eased = (from: number, to: number, over: number) => from + (to - from) * (age > 0 ? 1 - Math.exp(-age / over) : 1);
    last = { key, when, pace: fresh && was ? { ratio: eased(was.ratio, fresh.ratio, SMOOTH_MS), stops: eased(was.stops, fresh.stops, SMOOTH_STOPS_MS) } : fresh };
    return last.pace;
  };
}
