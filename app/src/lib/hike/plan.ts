/** The one line a hike walks, whichever way it was chosen. */
import { haversineM } from '../map/snap';
import {
  cumulativeDistanceM,
  locateOnLine,
  pointAtDistance,
  reverseCoords,
  totalDistanceM,
  type Point3
} from '../map/profile';
import { roughness, UNGRADED, type Graded } from '../map/walking-time';
import { inferShape, type RouteShape } from './shape';

export type HikeSourceKind = 'route' | 'joined' | 'track' | 'day' | 'free';

export interface HikePlan {
  source: HikeSourceKind;
  /** Empty for a track, day or free walk. */
  routeIds: string[];
  label: string;
  /** Null for a free walk. */
  shape: RouteShape | null;
  /** The outbound line; empty for a free walk. */
  coords: Point3[];
  regionId: string;
  /** How rough the ground is, 0 to 5 (roughness()); absent when nothing says. */
  rough?: number;
}

export type StartChoice = 'back-same-way' | 'finish-elsewhere' | { joinRouteId: string };

/** Routes this close can be walked as one. */
export const JOIN_M = 100;
/** Two routes that start within JOIN_M of each other can be walked up one, down the other when
 * their far ends are this close. */
export const TOP_LINK_M = 600;

/** The points of the way from `from` to `to`, both left out. */
type Connect = (from: Point3, to: Point3) => Point3[];

const metres = (a: Point3, b: Point3) => haversineM([a[0], a[1]], [b[0], b[1]]);

/**
 * The routes that can be walked down after walking `first` up, nearest first: `atM` is how far
 * along `first` to turn onto one, `gapM` the ground between. Either an end of it is within JOIN_M
 * of a point on `first`, or it starts where `first` starts and ends within TOP_LINK_M of where
 * `first` ends. A meeting within JOIN_M of the start of `first` is not a place to turn: routes from
 * one car park all have it, and the joined line would be the second alone.
 */
export function joinableRoutes(
  first: Point3[],
  candidates: { id: string; coords: Point3[] }[],
  firstId: string
): { id: string; gapM: number; atM: number }[] {
  if (first.length < 2) return [];
  const top = first[first.length - 1];
  const lengthM = totalDistanceM(first);
  const out: { id: string; gapM: number; atM: number }[] = [];
  for (const { id, coords } of candidates) {
    if (id === firstId || coords.length < 2) continue;
    const [start, end] = [coords[0], coords[coords.length - 1]];
    const meetings: { gapM: number; atM: number }[] = [];
    for (const p of [start, end]) {
      const hit = locateOnLine(first, [p[0], p[1]]);
      if (hit && hit.offM <= JOIN_M && hit.alongM > JOIN_M) {
        meetings.push({ gapM: hit.offM, atM: hit.alongM });
      }
    }
    if (metres(start, first[0]) <= JOIN_M && metres(end, top) <= TOP_LINK_M) {
      meetings.push({ gapM: metres(end, top), atM: lengthM });
    }
    meetings.sort((a, b) => a.gapM - b.gapM);
    if (meetings.length) out.push({ id, ...meetings[0] });
  }
  return out.sort((a, b) => a.gapM - b.gapM);
}

/** `line` from its start to `atM` metres along, ending on an interpolated point. */
function upTo(line: Point3[], atM: number): Point3[] {
  const cumulative = cumulativeDistanceM(line);
  const i = cumulative.findIndex((d) => d >= atM);
  if (i === -1) return [...line];
  if (i === 0) return line.slice(0, 1);
  const a = line[i - 1];
  const b = line[i];
  if (cumulative[i] === atM) return line.slice(0, i + 1);
  const at = pointAtDistance(line, atM);
  const t = (atM - cumulative[i - 1]) / (cumulative[i] - cumulative[i - 1]);
  const cut: Point3 =
    a.length === 3 && b.length === 3 ? [at[0], at[1], a[2] + (b[2] - a[2]) * t] : at;
  return [...line.slice(0, i), cut];
}

/**
 * `first` up to `atM`, then `second` from whichever of its ends is nearer to there, with what
 * `connect` returns between the two (nothing: a straight step). At the top of `first`, a second
 * line starting at the same trailhead is always walked back down to it.
 */
export function joinLines(
  first: Point3[],
  second: Point3[],
  atM: number,
  connect?: Connect
): Point3[] {
  const up = upTo(first, atM);
  if (!up.length || !second.length) return [...up, ...second];
  const from = up[up.length - 1];
  const backToTrailhead = atM >= totalDistanceM(first) && metres(second[0], first[0]) <= JOIN_M;
  const reverse = backToTrailhead || metres(from, second[second.length - 1]) < metres(from, second[0]);
  const down = reverse ? [...second].reverse() : [...second];
  const line = [...up, ...(connect?.(from, down[0]) ?? [])];
  // The same point twice would put a zero-length step in the profile.
  return [...line, ...(metres(line[line.length - 1], down[0]) === 0 ? down.slice(1) : down)];
}

/** The same hike walked the other way round: a loop the hiker is going round against its drawing. */
export function reversedPlan(plan: HikePlan): HikePlan {
  const upDown = plan.source === 'joined' ? /^Up (.+), down (.+)$/.exec(plan.label) : null;
  return {
    ...plan,
    label: upDown ? `Up ${upDown[2]}, down ${upDown[1]}` : plan.label,
    coords: reverseCoords(plan.coords)
  };
}

/** A followed track or trip day as a hike. A day ends where its line ends, even one that comes back. */
export function planForLine(
  source: 'track' | 'day',
  label: string,
  coords: Point3[],
  regionId: string
): HikePlan {
  const shape = source === 'track' && inferShape(coords) === 'loop' ? 'loop' : 'one-way';
  return { source, routeIds: [], label, shape, coords, regionId };
}

/** The rougher of two routes walked as one: one that nothing is said of counts as middling. */
function roughest(a: Graded, b: Graded): number | null {
  const [x, y] = [roughness(a), roughness(b)];
  return x === null && y === null ? null : Math.max(x ?? UNGRADED, y ?? UNGRADED);
}

export function planFor(
  route: { id: string; title: string; shape?: RouteShape } & Graded,
  coords: Point3[],
  choice: StartChoice,
  regionId: string,
  joined?: { id: string; title: string; coords: Point3[]; atM: number; connect?: Connect } & Graded
): HikePlan {
  if (typeof choice === 'object') {
    if (joined?.id !== choice.joinRouteId) {
      throw new Error(`No route given for the join with ${choice.joinRouteId}`);
    }
    const line = joinLines(coords, joined.coords, joined.atM, joined.connect);
    return {
      source: 'joined',
      routeIds: [route.id, joined.id],
      label: `Up ${route.title}, down ${joined.title}`,
      shape: inferShape(line) === 'loop' ? 'loop' : 'one-way',
      coords: line,
      regionId,
      rough: roughest(route, joined) ?? undefined
    };
  }
  return {
    source: 'route',
    routeIds: [route.id],
    label: route.title,
    shape: choice === 'finish-elsewhere' ? 'one-way' : inferShape(coords),
    coords,
    regionId,
    rough: roughness(route) ?? undefined
  };
}
