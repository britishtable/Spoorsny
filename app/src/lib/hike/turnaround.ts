/**
 * When to turn back, or that the walk may not be down by dark, set against sunset. Pure, and worked out from the
 * line, the progress and the clock alone, so it needs no signal.
 *
 * Every time here is to err early for turning back and late for being down, never the other way:
 * the ground is timed on the cautious side, and the hiker's own pace can only add to that. A quick
 * first half hour, or a pace learned on the way up, says too little about the way back.
 */
import { hhmm, sunrise, sunset } from '../map/sun';
import { groundBetween, naismithS } from '../map/trip-progress';
import { cautiousS, walkS } from '../map/walking-time';
import { totalDistanceM, type Point3 } from '../map/profile';
import type { HikePlan } from './plan';
import { goneBack, turnUnsure, type HikeProgress } from './progress';

/** The walk should end this long before sunset. */
export const SUNSET_MARGIN_MIN = 30;
/** "Turn back by" turns to the warn tone this long before its time. */
const WARN_MIN = 30;

export function turnaroundLine(input: {
  plan: HikePlan;
  progress: HikeProgress;
  now: Date;
  pace: number;
  at: [number, number];
  /** When the walk began: a free walk turns back halfway from then to dark. */
  startedAt?: number;
  /** When it will finish at the hiker's own pace (finish.ts), once that is known. It can only add a warning. */
  finishAt?: number | null;
}): { text: string; tone: 'normal' | 'warn'; short?: string } | null {
  const { plan, progress, now, pace, at, startedAt, finishAt } = input;
  const { coords, shape } = plan;
  const free = plan.source === 'free' || progress.phase === 'free';
  if (free ? startedAt === undefined : coords.length < 2) return null;
  if (free) {
    // No line to measure the way back by: as long back as out, so turn halfway to the start
    // day's dark. A walk begun after that has no turn to time.
    const set = sunset(new Date(startedAt!), at[1], at[0]);
    if (!set) return null;
    const downBy = set.getTime() - SUNSET_MARGIN_MIN * 60_000;
    if (startedAt! >= downBy) return null;
    return turnBackBy(startedAt! + (downBy - startedAt!) / 2, now);
  }
  // Past midnight, a walk begun the day before is still in that day's dark, until the sun is up.
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const up = sunrise(now, at[1], at[0]);
  const night = startedAt !== undefined && startedAt < midnight && up !== null && now < up;
  const set = sunset(night ? new Date(midnight - 1) : now, at[1], at[0]);
  if (!set) return null;

  const downBy = set.getTime() - SUNSET_MARGIN_MIN * 60_000;
  const rough = plan.rough ?? null;
  /** Walking the line from one place on it to another, either way. */
  const takes = (fromM: number, toM: number) =>
    cautiousS(groundBetween(coords, fromM, toM), rough, pace) * 1000;
  // Back for a dropped cap is not yet the way home: when to turn is still said.
  const back = progress.phase === 'back' && !turnUnsure(plan, progress);
  // Before the start there is no progress along the line: all of it is left.
  const alongM = progress.alongM ?? 0;
  const endM = totalDistanceM(coords);

  const dark = `sunset ${hhmm(set)}`;
  /** Said when the hiker's own pace is too slow for the light, however cautious the rest is. */
  const slow = finishAt != null && finishAt > downBy && now < set
    ? `you'd finish ${finishAt > set.getTime() ? 'after' : 'close to'} dark · ${dark}` : null;
  /**
   * When to turn. `short`: the far end may be too far to reach and come back from by then, a warning with the
   * sunset. That is said in fewer words too (`short` of what is returned), for where there is no room.
   */
  const turn = (by: number, short: boolean) => {
    const said = turnBackBy(by, now);
    if (now.getTime() >= by || !(short || slow)) return said;
    const tooFar = `Turn back before the end, by ${hhmm(new Date(by))} · ${dark}`;
    if (!slow) return { text: tooFar, tone: 'warn' as const };
    return { text: `${said.text}. Going on to the end, ${slow}`, short: tooFar, tone: 'warn' as const };
  };

  if (shape === 'out-and-back' && !back) {
    // Back to the start of the line, not just to where the hiker joined it: the safe side.
    const fromEnd = downBy - takes(endM, 0);
    // Few outwalk Naismith here, so this is the furthest they could be by a time: a quick hiker is
    // further out, with further to come back.
    const soonest = (toM: number) => {
      const ground = groundBetween(coords, alongM, toM);
      return now.getTime() + Math.min(naismithS(ground.distanceM, ground.climbM), walkS(ground, rough, pace)) * 1000;
    };
    if (soonest(endM) <= fromEnd) return turn(fromEnd, now.getTime() + takes(alongM, endM) > fromEnd);
    // The far end is out of reach: as far as can be walked back from in time.
    let [near, far] = [alongM, endM];
    for (let i = 0; i < 12; i++) {
      const mid = (near + far) / 2;
      if (soonest(mid) + takes(mid, 0) <= downBy) near = mid;
      else far = mid;
    }
    return turn(downBy - takes(near, 0), true);
  }

  // Every other walk has only to be down by dark, a plan of no known shape (not a free walk) included. The time
  // allowed is not said as one: it is what a slow walk could take, not when this one will finish (finish.ts).
  // On a loop just joined, which way round and so how much is left is not known yet: all of it.
  const leftFromM = progress.leftM === null ? 0 : alongM;
  // Gone back along it, it could be to either end: the longer.
  const finish = now.getTime() + (back ? takes(alongM, 0)
    : Math.max(takes(leftFromM, endM), goneBack(plan, progress) ? takes(alongM, 0) : 0));
  if (slow) return { text: `At your pace ${slow}`, tone: 'warn' };
  if (finish <= downBy) return null;
  return {
    text: now < set ? `At a slow pace this could run into dark · ${dark}` : `Sunset was at ${hhmm(set)}`,
    tone: 'warn'
  };
}

function turnBackBy(by: number, now: Date): { text: string; tone: 'normal' | 'warn' } {
  if (now.getTime() >= by) return { text: 'Turn back now to be down before dark', tone: 'warn' };
  return {
    text: `Turn back by ${hhmm(new Date(by))}`,
    tone: now.getTime() >= by - WARN_MIN * 60_000 ? 'warn' : 'normal'
  };
}
