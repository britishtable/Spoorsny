/**
 * How long a walk takes on this ground, on the cautious side: for a time that a hiker is to be
 * back by, too long is safe and too short is not.
 */
import { scrambleRange, summariseGrade } from '../data/grade';
import { naismithS } from './trip-progress';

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

/** What a route of no known grade counts as beside one that has a grade: middling. */
export const UNGRADED = 3;

/**
 * Times Naismith's rule, by roughness 0 to 5: near the longest the guide's own times come to on
 * routes of that grade (tools/walking-time/truth.json, the routes not held out). Ungraded as 3.
 */
const FACTORS = [1.5, 2, 2.2, 2.2, 2.4, 4];

export function cautiousFactor(rough: number | null): number {
  return FACTORS[rough ?? UNGRADED];
}

/**
 * Seconds for a stretch: Naismith's rule with every metre down counted as half a metre up, times
 * the ground's factor. Naismith gives nothing for a way down, and the guide's ways down take half
 * to two thirds as long as the ways up.
 */
export function cautiousS(distanceM: number, climbM: number, descentM: number, rough: number | null): number {
  return naismithS(distanceM, climbM + descentM / 2) * cautiousFactor(rough);
}
