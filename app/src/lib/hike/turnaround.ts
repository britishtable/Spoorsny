/**
 * When to turn back, or when the walk ends, set against sunset. Pure, and worked out from the
 * line, the progress and the clock alone, so it needs no signal.
 */
import { hhmm, sunset } from '../map/sun';
import { climbBetweenM, naismithS } from '../map/trip-progress';
import { totalDistanceM, type Point3 } from '../map/profile';
import type { HikePlan } from './plan';
import type { HikeProgress } from './progress';

/** The walk should end this long before sunset. */
export const SUNSET_MARGIN_MIN = 30;
/** "Turn back by" turns to the warn tone this long before its time. */
const WARN_MIN = 30;

/** Ascent of the done stretch walked in reverse, from `alongM` back to `joinedAtM`. */
export function climbBackM(coords: Point3[], joinedAtM: number, alongM: number): number {
  return alongM > joinedAtM ? climbBetweenM(coords, alongM, joinedAtM) : 0;
}

export function turnaroundLine(input: {
  plan: HikePlan;
  progress: HikeProgress;
  now: Date;
  pace: number;
  at: [number, number];
}): { text: string; tone: 'normal' | 'warn' } | null {
  const { plan, progress, now, pace, at } = input;
  const { coords, shape } = plan;
  if (plan.source === 'free' || progress.phase === 'free' || coords.length < 2) return null;
  const set = sunset(now, at[1], at[0]);
  if (!set) return null;

  const downBy = set.getTime() - SUNSET_MARGIN_MIN * 60_000;
  const takes = (distanceM: number, climbM: number) => naismithS(distanceM, climbM) * pace * 1000;
  const back = progress.phase === 'back';

  if (shape === 'out-and-back' && !back) {
    const climb = climbBackM(coords, progress.joinedAtM ?? 0, progress.alongM ?? 0);
    const by = downBy - takes(progress.doneM, climb);
    if (now.getTime() >= by) return { text: 'Turn back now to be down before dark', tone: 'warn' };
    return {
      text: `Turn back by ${hhmm(new Date(by))}`,
      tone: now.getTime() >= by - WARN_MIN * 60_000 ? 'warn' : 'normal'
    };
  }

  // Before the start there is no progress along the line: all of it is left.
  const leftM = progress.leftM ?? totalDistanceM(coords);
  const climbLeftM = back
    ? climbBackM(coords, 0, progress.alongM ?? 0)
    : climbBetweenM(coords, progress.alongM ?? 0, Infinity);
  const finish = now.getTime() + takes(leftM, climbLeftM);
  const about = `${back ? 'Back at the start' : 'Finish'} about ${hhmm(new Date(finish))}`;
  return {
    // A sunset already past is no longer worth reading.
    text: now < set ? `${about} · sunset ${hhmm(set)}` : about,
    tone: finish > downBy ? 'warn' : 'normal'
  };
}
