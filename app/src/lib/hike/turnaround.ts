/**
 * When to turn back, or that the walk may not be down by dark, set against sunset. Pure, and worked out from the
 * line, the progress and the clock alone, so it needs no signal.
 *
 * Every time here is to err early for turning back and late for being down, never the other way:
 * the ground is timed on the cautious side, and the hiker's own pace can only add to that. A quick
 * first half hour, or a pace learned on the way up, says too little about the way back.
 */
import { hhmm, sunset } from '../map/sun';
import { groundBetween, naismithS } from '../map/trip-progress';
import { cautiousS, walkS } from '../map/walking-time';
import { totalDistanceM, type Point3 } from '../map/profile';
import type { HikePlan } from './plan';
import type { HikeProgress } from './progress';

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
}): { text: string; tone: 'normal' | 'warn' } | null {
  const { plan, progress, now, pace, at, startedAt } = input;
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
  const set = sunset(now, at[1], at[0]);
  if (!set) return null;

  const downBy = set.getTime() - SUNSET_MARGIN_MIN * 60_000;
  const rough = plan.rough ?? null;
  /** Walking the line from one place on it to another, either way. */
  const takes = (fromM: number, toM: number) =>
    cautiousS(groundBetween(coords, fromM, toM), rough, pace) * 1000;
  const back = progress.phase === 'back';
  // Before the start there is no progress along the line: all of it is left.
  const alongM = progress.alongM ?? 0;
  const endM = totalDistanceM(coords);

  if (shape === 'out-and-back' && !back) {
    // Back to the start of the line, not just to where the hiker joined it: the safe side.
    const fromEnd = downBy - takes(endM, 0);
    // Few outwalk Naismith here, so this is the furthest they could be by a time: a quick hiker is
    // further out, with further to come back.
    const soonest = (toM: number) => {
      const ground = groundBetween(coords, alongM, toM);
      return now.getTime() + Math.min(naismithS(ground.distanceM, ground.climbM), walkS(ground, rough, pace)) * 1000;
    };
    if (soonest(endM) <= fromEnd) return turnBackBy(fromEnd, now, now.getTime() + takes(alongM, endM) > fromEnd);
    // The far end is out of reach: as far as can be walked back from in time.
    let [near, far] = [alongM, endM];
    for (let i = 0; i < 12; i++) {
      const mid = (near + far) / 2;
      if (soonest(mid) + takes(mid, 0) <= downBy) near = mid;
      else far = mid;
    }
    return turnBackBy(downBy - takes(near, 0), now, true);
  }

  // Every other walk has only to be down by dark, a plan of no known shape (not a free walk) included. The time
  // allowed is not said as one: it is what a slow walk could take, not when this one will finish (finish.ts).
  // On a loop just joined, which way round and so how much is left is not known yet: all of it.
  const leftFromM = progress.leftM === null ? 0 : alongM;
  const finish = now.getTime() + (back ? takes(alongM, 0) : takes(leftFromM, endM));
  if (finish <= downBy) return null;
  return {
    text: now < set ? `At a slow pace this could run into dark · sunset ${hhmm(set)}` : `Sunset was at ${hhmm(set)}`,
    tone: 'warn'
  };
}

/** `short`: the far end may be too far to reach and come back from by then. */
function turnBackBy(by: number, now: Date, short = false): { text: string; tone: 'normal' | 'warn' } {
  if (now.getTime() >= by) return { text: 'Turn back now to be down before dark', tone: 'warn' };
  return {
    text: `Turn back by ${hhmm(new Date(by))}${short ? ', even short of the turnaround' : ''}`,
    tone: now.getTime() >= by - WARN_MIN * 60_000 ? 'warn' : 'normal'
  };
}
