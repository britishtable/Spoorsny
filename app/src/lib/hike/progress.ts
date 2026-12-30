/**
 * How far a hike has come and how far it has to go, one fix at a time. Pure: all that carries from
 * one fix to the next is in HikeProgress, which is plain JSON so that it survives a reload.
 */
import { linePasses, nearestOnLine, pointAtDistance, totalDistanceM, type Located, type Point3 } from '../map/profile';
import { haversineM } from '../map/snap';
import { compassPoint, pointReadout } from '../map/guidance';
import { OFF_ROUTE_M, routeStatus, type RouteStatus } from '../position/route-status';
import type { Fix } from '../position/source';
import type { HikePlan } from './plan';
import { LOOP_CLOSE_M } from './shape';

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
  /** The furthest along it reached: held on the way back, where the hiker turned short of the far end. */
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
  /**
   * On a loop just joined, the metres walked round from joinedAtM, forward as drawn or (negative)
   * against it, until DIR_M settles which way round; null from then on, and on any other walk.
   * Until then alongM stays at joinedAtM, and leftM and toRoute are null.
   */
  netM?: number | null;
  /**
   * True on the one step a loop is found to be walked against its drawing. This progress is then
   * along the line turned round (reversedPlan), and the caller must walk on with that plan.
   */
  reversedNow?: boolean;
  /** On the way back, the nearest to the start reached; null before the turn. */
  backM?: number | null;
}

/** The turnaround is reached this close to the far end, */
export const TURN_END_M = 50;
/** or after falling back this far from the furthest point. */
export const TURN_FALL_M = 150;
const TURN_FALL_FIXES = 3;
/**
 * Whether the hiker is well back from the furthest they have been, on a line that is not walked back: they have
 * turned round, or came on to it at the far end, and which end they make for is not known.
 */
export const goneBack = (plan: HikePlan, p: HikeProgress): boolean =>
  plan.shape !== 'out-and-back' && p.phase === 'out' && p.alongM !== null && p.furthestM - p.alongM >= TURN_FALL_M;

/** This far back from where they turned, or half of what they had walked, a hiker is on the way home. */
const HOME_M = 500;
/**
 * On an out and back, whether a hiker who has come back some of the way may yet go on to the far end: they
 * have not come far back, or are walking out again.
 */
export function turnUnsure(plan: HikePlan, p: HikeProgress): boolean {
  if (plan.shape !== 'out-and-back' || p.alongM === null || (p.phase !== 'out' && p.phase !== 'back')) return false;
  if (totalDistanceM(plan.coords) - p.furthestM <= TURN_END_M) return false;
  if (p.phase === 'out') return p.furthestM - p.alongM >= TURN_FALL_M;
  const backM = p.backM ?? p.alongM;
  const home = Math.min(HOME_M, Math.max(TURN_FALL_M, (p.furthestM - (p.joinedAtM ?? 0)) / 2));
  return p.furthestM - backM < home || p.alongM - backM >= HOLD_M;
}

/** Going back on themselves costs a hiker this many times going on, choosing between passes. */
const BACKWARD_COST = 3;
/** A loop's way round is settled once the hiker is this far round it from where they joined. */
export const DIR_M = 25;
/** GPS wander: a fix less than this short of the furthest point is not a fall. */
const JITTER_M = 30;
/**
 * Done and left hold at the furthest point reached until the hiker is this far back from it, so
 * that GPS wander, or a fix put on the switchback below, never counts back.
 */
export const HOLD_M = TURN_FALL_M / 2;

type OnOrOff = Extract<RouteStatus, { kind: 'on' | 'off' }>;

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
  fallCount: 0,
  netM: null,
  reversedNow: false,
  backM: null
};

/** The length once round a line that ends within LOOP_CLOSE_M of its start, or null for any other. */
function roundM(coords: Point3[], total: number): number | null {
  const [a, b] = [coords[0], coords[coords.length - 1]];
  const gap = haversineM([a[0], a[1]], [b[0], b[1]]);
  return gap <= LOOP_CLOSE_M ? total + gap : null;
}

/** `m` metres round a loop of length `round`, as the shorter way: between -round/2 and round/2. */
function wrap(m: number, round: number): number {
  const r = ((m % round) + round) % round;
  return r > round / 2 ? r - round : r;
}

/**
 * Choosing between passes of the line, a metre off one counts as this many metres along it: a fix
 * on one pass is not put on another nearer along it just for being nearer along.
 */
const OFF_WEIGHT = 5;

/**
 * Where the fix is on a loop whose way round is not yet known: the pass nearest round the loop
 * from `fromM`, either way, a metre off it counting OFF_WEIGHT metres round.
 */
function roundAbout(coords: Point3[], p: [number, number], fromM: number, round: number): Located | null {
  let chosen: Located | null = null;
  let cost = Infinity;
  for (const h of linePasses(coords, p)) {
    const c = Math.abs(wrap(h.alongM - fromM, round)) + OFF_WEIGHT * h.offM;
    if (c < cost) [chosen, cost] = [h, c];
  }
  return chosen;
}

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
  const total = totalDistanceM(coords);
  const round = plan.shape === 'loop' ? roundM(coords, total) : null;
  const settling = joined && round !== null && before.netM != null;
  const fromM = settling ? (before.joinedAtM as number) + (before.netM as number) : (before.alongM ?? 0);
  // Until the hiker is on the line there is nothing to be continuous with, nor to be off.
  const status = routeStatus({
    fix,
    lineCoords: coords,
    pin: null,
    prev: joined ? before.status : null,
    now,
    locate: !joined
      ? undefined
      : settling
        ? (p) => roundAbout(coords, p, fromM, round!)
        : (p) => onward(coords, p, fromM, before.phase === 'back' ? -1 : 1)
  });
  if (status.kind === 'rough') {
    return { ...before, turnedNow: false, reversedNow: false, status: joined ? status : before.status };
  }
  if (status.kind === 'noline') return before;

  if (!joined && status.offM > OFF_ROUTE_M) {
    const start = { lon: coords[0][0], lat: coords[0][1] };
    const { metres, deg } = pointReadout(fix, start);
    return { ...START, offM: status.offM, toStart: { metres, bearing: compassPoint(deg), deg }, status };
  }

  if (settling) return settleWayRound(before, status, fix, plan, total, fromM, round!);
  if (!joined && round !== null) {
    // Just on a loop: which way round is not known yet.
    return {
      ...START,
      phase: 'out',
      // What is left depends on the way round, not yet known.
      leftM: null,
      leftLabel: 'to the end',
      alongM: status.alongM,
      furthestM: status.alongM,
      joinedAtM: status.alongM,
      offM: status.offM,
      status,
      netM: 0
    };
  }
  return onTheWay(before, status, fix, plan, total);
}

/**
 * Where the fix is on the line, going on from `fromM` the way the hiker walks (`dir` 1 as drawn, -1
 * back): the pass cheapest to reach, going on costing its metres, going back BACKWARD_COST times
 * them, and each metre off it OFF_WEIGHT. In a zigzag a fix on the next switchback up is not put
 * on the one below just for being fewer metres on.
 */
function onward(coords: Point3[], p: [number, number], fromM: number, dir: 1 | -1): Located | null {
  let chosen: Located | null = null;
  let cost = Infinity;
  for (const h of linePasses(coords, p)) {
    const on = dir * (h.alongM - fromM);
    const c = (on >= 0 ? on : BACKWARD_COST * -on) + OFF_WEIGHT * h.offM;
    if (c < cost) [chosen, cost] = [h, c];
  }
  return chosen;
}

/** A step on a loop not yet known to be walked as drawn or against it. */
function settleWayRound(
  before: HikeProgress,
  status: OnOrOff,
  fix: Fix,
  plan: HikePlan,
  total: number,
  fromM: number,
  round: number
): HikeProgress {
  const { coords } = plan;
  if (status.kind === 'off') {
    // Which side the line is depends on the way round, not yet known.
    return { ...before, off: true, offM: status.offM, toRoute: null, status, reversedNow: false };
  }
  const netM = (before.netM as number) + wrap(status.alongM - fromM, round);
  // A rough fix's jump is not walking: it settles nothing.
  if (Math.abs(netM) < Math.max(DIR_M, fix.accuracy)) {
    return { ...before, doneM: Math.abs(netM), off: false, offM: status.offM, toRoute: null, status, netM, reversedNow: false };
  }
  // Settled. Against the drawing, the rest of the walk is along the line turned round.
  const back = netM < 0;
  const alongM = back ? total - status.alongM : status.alongM;
  const settled: HikeProgress = {
    ...before,
    alongM,
    furthestM: alongM,
    joinedAtM: Math.max(0, alongM - Math.abs(netM)),
    netM: null,
    status: back ? { ...status, alongM, doneM: alongM, remainingM: total - alongM } : status
  };
  return { ...onTheWay(settled, settled.status as OnOrOff, fix, plan, total), reversedNow: back };
}

/** A step on the line once the hiker is on it and going the way it is drawn. */
function onTheWay(
  before: HikeProgress,
  status: OnOrOff,
  fix: Fix,
  plan: HikePlan,
  total: number
): HikeProgress {
  const { coords } = plan;
  const joined = before.joinedAtM !== null;
  const off = joined && status.kind === 'off';
  const joinedAtM = before.joinedAtM ?? status.alongM;
  const alongM = off ? (before.alongM as number) : status.alongM;
  let phase: Phase = before.phase === 'back' ? 'back' : 'out';
  // Turned short of the far end, and now well past where: that was only a walk back for something. One wild
  // fix is not: the one before it was nearly there.
  const early = phase === 'back' && total - before.furthestM > TURN_END_M;
  const onAgain = early && !off && alongM - before.furthestM >= JITTER_M &&
    before.furthestM - (before.alongM as number) <= HOLD_M;
  if (onAgain) phase = 'out';
  const furthestM = off || (early && !onAgain) ? before.furthestM : Math.max(joined ? before.furthestM : 0, alongM);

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
  // Nearest the start since the turn: on the turn, where the hiker turned.
  const backM = !back ? null : off ? (before.backM ?? alongM) : Math.min(before.backM ?? alongM, alongM);
  // Where done and left are counted from: the furthest reached either way, short of HOLD_M back.
  const countM = back
    ? (alongM - (backM as number) < HOLD_M ? (backM as number) : alongM)
    : furthestM - alongM < HOLD_M ? furthestM : alongM;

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
    // On an out-and-back, walking back short of the turn is walking too: done never drops.
    doneM: back || plan.shape === 'out-and-back'
      ? furthestM - joinedAtM + (furthestM - countM)
      : Math.max(0, countM - joinedAtM),
    leftM: Math.max(0, back ? countM : total - countM),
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
    fallCount,
    netM: null,
    reversedNow: false,
    backM
  };
}
