/**
 * When the walk will finish, going on as it has so far. A guess at the likely time, and only that: what to
 * allow to be down before dark is turnaround.ts's, which errs late and never reads this.
 */
import { elevationAt, profilePoints, totalDistanceM } from '../map/profile';
import { hhmm } from '../map/sun';
import { groundBetween } from '../map/trip-progress';
import { walkS, type Ground } from '../map/walking-time';
import { acceptFix, MIN_STEP_M, RECORD_STEP_M, type TrackPoint } from '../track/track';
import type { TrackPt } from '../tracks/gpx';
import { walkedStretch } from '../tracks/walked';
import type { HikePlan } from './plan';
import { TURN_END_M, type HikeProgress } from './progress';

/** Nothing is said before this much of moving, */
export const LEARN_MOVING_S = 15 * 60;
/** and this much of the route covered, on the level or up. */
export const LEARN_M = 1000;
export const LEARN_CLIMB_M = 100;
/** Stops still to come are at most this share of the moving, nine minutes an hour: a long lunch is not taken again. */
const STOPS_MAX = 0.15;
/** A pace outside these is a fault of the figures. */
const RATIO_MIN = 0.2;
const RATIO_MAX = 3;
/** Worked out again this often, */
const AGAIN_MS = 55_000;
/** a change of pace taking about this long to come through. */
const SMOOTH_MS = 5 * 60_000;
const ROUND_MS = 5 * 60_000;
/** The time said stays until the estimate is further from it than this. */
const HOLD_MS = 4 * 60_000;

export interface FinishWalk {
  hikeId: string;
  plan: HikePlan;
  progress: HikeProgress | null;
  crumbs: TrackPoint[];
  /** When the hiker first came on to the line. */
  joinedAt?: number | null;
}

/** How a hiker goes: `ratio` is the time moving over what walkS allows for the ground, `stops` the time stopped over that moving. */
export interface Pace {
  ratio: number;
  stops: number;
}

/**
 * The crumbs with a fix added, where it is one to keep. On the line it takes the line's own height, so that a
 * climb too steep to cover much ground is not read as a stop. A free walk's distance is read from its crumbs,
 * so they are as close as the recorder's.
 */
export function crumbAt(crumbs: TrackPoint[], fix: TrackPoint, progress: HikeProgress, plan: HikePlan): TrackPoint[] {
  if (!acceptFix(crumbs, fix, plan.source === 'free' ? RECORD_STEP_M : MIN_STEP_M)) return crumbs;
  const { lon, lat, at, accuracy } = fix;
  const alt = progress.off || progress.alongM === null || progress.phase === 'free'
    ? null
    : elevationAt(profilePoints(plan.coords), progress.alongM);
  return [...crumbs, alt === null || alt === undefined ? { lon, lat, at, accuracy } : { lon, lat, at, accuracy, alt }];
}

const sum = (...parts: Ground[]): Ground => ({
  distanceM: parts.reduce((m, g) => m + g.distanceM, 0),
  climbM: parts.reduce((m, g) => m + g.climbM, 0),
  descentM: parts.reduce((m, g) => m + g.descentM, 0)
});

/**
 * The hiker's pace on this walk so far, or null until it has shown one. The one place a pace comes from: one
 * remembered from past hikes could stand in for the null.
 */
export function paceSoFar({ plan, progress, crumbs, joinedAt }: FinishWalk, now: number): Pace | null {
  if (!progress || progress.joinedAtM === null || progress.alongM === null || joinedAt == null) return null;
  const { coords } = plan;
  const covered = progress.phase === 'back'
    ? sum(groundBetween(coords, progress.joinedAtM, progress.furthestM), groundBetween(coords, progress.furthestM, progress.alongM))
    : groundBetween(coords, progress.joinedAtM, progress.alongM);
  if (covered.distanceM < LEARN_M && covered.climbM < LEARN_CLIMB_M) return null;
  const points = crumbs.filter((c) => c.at >= joinedAt).map((c): TrackPt => [c.lon, c.lat, c.alt ?? null, c.at]);
  if (points.length < 2) return null;
  // The heights are the line's, not a phone's: as good as the map's.
  const movingS = walkedStretch(points, points.map((p) => p[2])).movingS ?? 0;
  const allowedS = walkS(covered, plan.rough ?? null);
  if (movingS < LEARN_MOVING_S || allowedS <= 0) return null;
  const stoppedS = Math.max(0, (now - joinedAt) / 1000 - movingS);
  return {
    ratio: Math.min(RATIO_MAX, Math.max(RATIO_MIN, movingS / allowedS)),
    stops: Math.min(STOPS_MAX, stoppedS / movingS)
  };
}

/** The ground still to walk, the way back of an out and back with it; null where that is not known, or there is none to speak of. */
function toGo({ plan, progress }: FinishWalk): Ground | null {
  if (!progress || plan.source === 'free' || plan.coords.length < 2) return null;
  if (progress.off || progress.phase === 'free' || progress.phase === 'to-start') return null;
  if (progress.alongM === null || progress.leftM === null) return null;
  const { coords } = plan;
  const end = totalDistanceM(coords);
  const left = progress.phase === 'back'
    ? groundBetween(coords, progress.alongM, 0)
    : plan.shape === 'out-and-back'
      ? sum(groundBetween(coords, progress.alongM, end), groundBetween(coords, end, 0))
      : groundBetween(coords, progress.alongM, end);
  return left.distanceM > TURN_END_M ? left : null;
}

/** Says when the walk will finish, holding steady from one asking to the next: "Finish about 11:40", or null. */
export function finishEstimator(): { at(walk: FinishWalk | null, now: number): string | null } {
  let last: { hikeId: string; when: number; pace: Pace; said: number } | null = null;
  return {
    at(walk, now) {
      const ground = walk && toGo(walk);
      if (!walk || !ground) return null;
      if (last?.hikeId !== walk.hikeId) last = null;
      // The page's clock ticks by the minute: a fix since then is later.
      const when = Math.max(now, walk.crumbs.at(-1)?.at ?? 0);
      if (!last || when - last.when >= AGAIN_MS || when < last.when) {
        const fresh = paceSoFar(walk, when);
        if (!fresh) return (last = null);
        const share = last && when > last.when ? 1 - Math.exp(-(when - last.when) / SMOOTH_MS) : 1;
        const eased = (from: number | undefined, to: number) => (from === undefined ? to : from + (to - from) * share);
        const pace = { ratio: eased(last?.pace.ratio, fresh.ratio), stops: eased(last?.pace.stops, fresh.stops) };
        const finish = when + walkS(ground, walk.plan.rough ?? null, pace.ratio * (1 + pace.stops)) * 1000;
        const said = last && Math.abs(finish - last.said) <= HOLD_MS ? last.said : Math.round(finish / ROUND_MS) * ROUND_MS;
        last = { hikeId: walk.hikeId, when, pace, said };
      }
      return `Finish about ${hhmm(new Date(last.said))}`;
    }
  };
}
