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
 * The middle of the walking times published for South African routes, stops included: as often too long as too
 * short (scripts/walking-time/calibrate.test.ts holds it to them). Each step of the guide's grade makes the
 * climbing and the way down, not the level walking, this much slower.
 */
const MIN_PER_KM = 17.5;
const MIN_PER_100_M_UP = 9.6;
const DOWN_SHARE = 0.5;
const PER_GRADE = 1.25;

/** What a route of no known grade is timed as: most of them are paths. */
const UNGRADED_AS = 2;

/**
 * The fair time for a stretch, in seconds: what a guide would give. `pace` is one hiker's own against this: 1.2
 * is a fifth slower. With no grade (`rough` null) the time is less sure.
 */
export function typicalS(ground: Ground, rough: number | null, pace = 1): number {
  const vertical = (ground.climbM + ground.descentM * DOWN_SHARE) / 100;
  const slower = PER_GRADE ** (rough ?? UNGRADED_AS);
  return ((ground.distanceM / 1000) * MIN_PER_KM + vertical * MIN_PER_100_M_UP * slower) * 60 * pace;
}

/** The middle half of the published times fall between these times typicalS. */
export const SPREAD: readonly [number, number] = [0.9, 1.3];

/** What a hiker on the way is told to allow, over typicalS. */
const ALLOW = 1.2;
/** What a hiker who must be down by dark is given, over typicalS. */
export const SAFETY = 1.5;

/**
 * Seconds to allow for a stretch, on the long side: the time left while walking, and what a hiker's own `pace`
 * is measured against.
 */
export function walkS(ground: Ground, rough: number | null, pace = 1): number {
  return typicalS(ground, rough, pace) * ALLOW;
}

/** What a route of no known grade counts as where too short a time would matter: middling. */
export const UNGRADED = 3;

/**
 * Seconds a stretch takes when it had better not take longer: the time to turn back by. The
 * hiker's own pace, against walkS, can add to it, never take from it.
 */
export function cautiousS(ground: Ground, rough: number | null, pace = 1): number {
  return Math.max(typicalS(ground, rough ?? UNGRADED) * SAFETY, walkS(ground, rough, pace));
}
