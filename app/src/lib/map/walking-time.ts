/** How long a walk takes on this ground, up and down, and how long to allow for it to be safe. */
import { scrambleRange, summariseGrade } from '../data/grade';

/** A route's own word on how rough it is: the guide's grade, or OpenStreetMap's sac_scale. */
export interface Graded {
  grade?: string | null;
  difficulty?: string | null;
}

/** SAC T1 to T6 on the guide's 0 to 5: T3 is where the guide's own grade 2 paths are tagged. */
const SAC_LEVEL = [1, 1, 2, 3, 4, 5];

/** How rough a route is on the guide's 0 to 5, a range at its harder end; null when nothing says. */
export function roughness(route: Graded): number | null {
  const grade = route.grade ?? null;
  const range = scrambleRange(grade);
  if (range) return range.hi;
  if (summariseGrade(grade).level === '0') return 0;
  const sac = /\bT([1-6])\b/.exec(route.difficulty ?? '');
  return sac ? SAC_LEVEL[Number(sac[1]) - 1] : null;
}

/** A stretch of ground, in the direction walked. */
export interface Ground {
  distanceM: number;
  climbM: number;
  descentM: number;
}

/**
 * Fitted to published walking times for South African routes, stops included, and set to come out
 * long rather than short (docs/superpowers/specs/2026-12-24-walking-time-model.md). Each step of the guide's
 * grade makes the climbing and the way down, not the level walking, this much slower.
 */
const MIN_PER_KM = 21;
const MIN_PER_100_M_UP = 11.5;
const DOWN_SHARE = 0.5;
const PER_GRADE = 1.25;

/** What a route of no known grade is timed as: most of them are paths. */
const UNGRADED_AS = 2;

/**
 * Seconds a stretch takes. `pace` is one hiker's own against this: 1.2 is a fifth slower. With no
 * grade (`rough` null) the time is less sure.
 */
export function walkS(ground: Ground, rough: number | null, pace = 1): number {
  const vertical = (ground.climbM + ground.descentM * DOWN_SHARE) / 100;
  const slower = PER_GRADE ** (rough ?? UNGRADED_AS);
  return ((ground.distanceM / 1000) * MIN_PER_KM + vertical * MIN_PER_100_M_UP * slower) * 60 * pace;
}

/** What a route of no known grade counts as where too short a time would matter: middling. */
export const UNGRADED = 3;
/** Added for safety where a hiker must be down by dark. */
const CAUTION = 1.25;

/**
 * Seconds a stretch takes when it had better not take longer: the time to turn back by. The
 * hiker's own pace can add to it, never take from it.
 */
export function cautiousS(ground: Ground, rough: number | null, pace = 1): number {
  return Math.max(walkS(ground, rough ?? UNGRADED) * CAUTION, walkS(ground, rough, pace));
}
