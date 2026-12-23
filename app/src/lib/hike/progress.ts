/**
 * How far a hike has come and how far it has to go, one fix at a time. Pure: all that carries from
 * one fix to the next is in HikeProgress, which is plain JSON so that it survives a reload.
 */
import { nearestOnLine, pointAtDistance, totalDistanceM, type Point3 } from '../map/profile';
import { compassPoint, pointReadout } from '../map/guidance';
import { OFF_ROUTE_M, routeStatus, type RouteStatus } from '../position/route-status';
import type { Fix } from '../position/source';
import type { HikePlan } from './plan';

export type Phase = 'to-start' | 'out' | 'back' | 'free';
export type Side = 'left' | 'right';

export interface HikeProgress {
  phase: Phase;
  /** Walked along the plan, both legs on an out-and-back; on a free walk the breadcrumb length. */
  doneM: number;
  /** Null on a free walk and before the start. */
  leftM: number | null;
  leftLabel: 'to the turnaround' | 'to the start' | 'to the end' | null;
  /** Position on the outbound line, held at the last fix that was on it. */
  alongM: number | null;
  furthestM: number;
  /** Where the hiker first came on to the line. */
  joinedAtM: number | null;
  offM: number | null;
  off: boolean;
  toStart: { metres: number; bearing: string; deg: number } | null;
  /** The nearest point of the line when off it, and the side of the hiker it is on. */
  toRoute: { point: [number, number]; side: Side } | null;
  /** True on the one step the phase became 'back'. */
  turnedNow: boolean;
  status: RouteStatus | null;
  /** On-route fixes in a row, each further short of the furthest point than the one before. */
  fallCount: number;
}

/** The turnaround is reached this close to the far end, */
export const TURN_END_M = 50;
/** or after falling back this far from the furthest point. */
export const TURN_FALL_M = 150;
const TURN_FALL_FIXES = 3;
/** GPS wander: a fix less than this short of the furthest point is not a fall. */
const JITTER_M = 30;

export const otherSide = (side: Side): Side => (side === 'left' ? 'right' : 'left');

/** Which side of the line `p` is on, looking the way the line is drawn at `alongM`. */
export function sideOfLine(coords: Point3[], alongM: number, p: [number, number]): Side {
  const total = totalDistanceM(coords);
  const from = Math.max(0, Math.min(alongM - 10, total - 20));
  const a = pointAtDistance(coords, from);
  const b = pointAtDistance(coords, from + 20);
  const on = pointAtDistance(coords, alongM);
  const k = Math.cos((p[1] * Math.PI) / 180);
  const cross = (b[0] - a[0]) * k * (p[1] - on[1]) - (b[1] - a[1]) * (p[0] - on[0]) * k;
  return cross > 0 ? 'left' : 'right';
}

const START: HikeProgress = {
  phase: 'to-start',
  doneM: 0,
  leftM: null,
  leftLabel: null,
  alongM: null,
  furthestM: 0,
  joinedAtM: null,
  offM: null,
  off: false,
  toStart: null,
  toRoute: null,
  turnedNow: false,
  status: null,
  fallCount: 0
};

export function stepProgress(
  prev: HikeProgress | null,
  fix: Fix,
  plan: HikePlan,
  now: number,
  walkedM = 0
): HikeProgress {
  const { coords } = plan;
  if (plan.source === 'free' || coords.length < 2) {
    return { ...START, phase: 'free', doneM: walkedM };
  }
  const before = prev ?? START;
  const joined = before.joinedAtM !== null;
  // Until the hiker is on the line there is nothing to be continuous with, nor to be off.
  const status = routeStatus({
    fix,
    lineCoords: coords,
    pin: null,
    prev: joined ? before.status : null,
    now
  });
  if (status.kind === 'rough') {
    return { ...before, turnedNow: false, status: joined ? status : before.status };
  }
  if (status.kind === 'noline') return before;

  if (!joined && status.offM > OFF_ROUTE_M) {
    const start = { lon: coords[0][0], lat: coords[0][1] };
    const { metres, deg } = pointReadout(fix, start);
    return { ...START, offM: status.offM, toStart: { metres, bearing: compassPoint(deg), deg }, status };
  }

  const total = totalDistanceM(coords);
  const off = joined && status.kind === 'off';
  const joinedAtM = before.joinedAtM ?? status.alongM;
  const alongM = off ? (before.alongM as number) : status.alongM;
  const furthestM = off ? before.furthestM : Math.max(joined ? before.furthestM : 0, alongM);

  let phase: Phase = before.phase === 'back' ? 'back' : 'out';
  // An off-route fix says nothing either way about falling back.
  let fallCount = off ? before.fallCount : 0;
  if (plan.shape === 'out-and-back' && phase === 'out' && !off) {
    const fall = furthestM - alongM;
    // The fall at the last fix on the line (alongM is held through off-route fixes).
    const lastFall = before.fallCount > 0 && before.alongM !== null ? before.furthestM - before.alongM : 0;
    // A steady fall goes on growing: resting short of the far end, or wandering back toward it,
    // starts the count again.
    fallCount = fall <= JITTER_M ? 0 : fall > lastFall ? before.fallCount + 1 : 1;
    // One wild fix after resting just short is not a fall: the fix before it was well on the way.
    const steady = fallCount >= TURN_FALL_FIXES && fall >= TURN_FALL_M && lastFall >= TURN_FALL_M / 2;
    if (total - alongM <= TURN_END_M || steady) {
      phase = 'back';
    }
  }
  const back = phase === 'back';

  let toRoute: HikeProgress['toRoute'] = null;
  if (off) {
    const p: [number, number] = [fix.lon, fix.lat];
    const nearest = nearestOnLine(coords, p)!;
    // A hiker to the right of the line has it on their left, and the other way round walking back.
    const side = otherSide(sideOfLine(coords, status.alongM, p));
    toRoute = { point: nearest.point, side: back ? otherSide(side) : side };
  }

  return {
    phase,
    doneM: back
      ? furthestM - joinedAtM + (furthestM - alongM)
      : Math.max(0, alongM - joinedAtM),
    leftM: Math.max(0, back ? alongM : total - alongM),
    leftLabel: back ? 'to the start' : plan.shape === 'out-and-back' ? 'to the turnaround' : 'to the end',
    alongM,
    furthestM,
    joinedAtM,
    offM: status.offM,
    off,
    toStart: null,
    toRoute,
    turnedNow: back && before.phase !== 'back',
    status,
    fallCount
  };
}
