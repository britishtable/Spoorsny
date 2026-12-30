/**
 * When the walk will finish, going on as it has so far. A guess at the likely time, and only that: what to
 * allow to be down before dark is turnaround.ts's.
 */
import { totalDistanceM } from '../map/profile';
import { hhmm } from '../map/sun';
import { groundBetween } from '../map/trip-progress';
import { walkS } from '../map/walking-time';
import type { TrackPoint } from '../track/track';
import { AGAIN_MS, paceKeeper, wholePace } from './pace';
import type { HikePlan } from './plan';
import { goneBack, TURN_END_M, turnUnsure, type HikeProgress } from './progress';

const ROUND_MS = 5 * 60_000;
/** The time said stays until the estimate is further from it than this. */
const HOLD_MS = 4 * 60_000;

export interface FinishWalk {
  hikeId: string;
  plan: HikePlan;
  progress: HikeProgress | null;
  crumbs: TrackPoint[];
}

/** The time still to walk at `pace`, the way back of an out and back with it, or null where that is not known, or none to speak of. */
function toGoS({ plan, progress }: FinishWalk, pace: number): number | null {
  if (!progress || plan.source === 'free' || plan.coords.length < 2) return null;
  if (progress.off || progress.phase === 'free' || progress.phase === 'to-start') return null;
  // Gone back along a line that is not walked back, or a little way on one that is: it could be to either end.
  if (progress.alongM === null || progress.leftM === null || goneBack(plan, progress) || turnUnsure(plan, progress)) return null;
  const { coords } = plan;
  const end = totalDistanceM(coords);
  const legs = progress.phase === 'back' ? [[progress.alongM, 0]]
    : plan.shape === 'out-and-back' ? [[progress.alongM, end], [end, 0]]
    : [[progress.alongM, end]];
  if (legs.reduce((m, [a, b]) => m + Math.abs(b - a), 0) <= TURN_END_M) return null;
  return legs.reduce((s, [a, b]) => s + walkS(groundBetween(coords, a, b), plan.rough ?? null, pace), 0);
}

/** Says when the walk will finish, holding steady from one asking to the next: "Finish about 11:40", or null. */
export function finishEstimator() {
  const keep = paceKeeper();
  let last: { hikeId: string; when: number; said: number } | null = null;
  /** The hiker's pace, rests and all, or null until the walk has shown one. */
  const pace = (walk: FinishWalk | null, now: number) => (walk ? wholePace(keep(walk.hikeId, walk, now)) : null);
  return {
    pace,
    at(walk: FinishWalk | null, now: number): { text: string; at: number } | null {
      const p = pace(walk, now);
      const leftS = walk && p !== null ? toGoS(walk, p) : null;
      if (!walk || leftS === null) return null;
      if (last?.hikeId !== walk.hikeId) last = null;
      const when = Math.max(now, walk.crumbs.at(-1)?.at ?? 0);
      if (!last || when - last.when >= AGAIN_MS || when < last.when) {
        const finish = when + leftS * 1000;
        const said = last && Math.abs(finish - last.said) <= HOLD_MS ? last.said : Math.round(finish / ROUND_MS) * ROUND_MS;
        last = { hikeId: walk.hikeId, when, said };
      }
      return { text: `Finish about ${hhmm(new Date(last.said))}`, at: last.said };
    }
  };
}
