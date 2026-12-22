/** The one line a hike walks, whichever way it was chosen. */
import { haversineM } from '../map/snap';
import { locateOnLine, pointAtDistance, cumulativeDistanceM, type Point3 } from '../map/profile';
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
}

export type StartChoice = 'back-same-way' | 'finish-elsewhere' | { joinRouteId: string };

/** Routes this close can be walked as one. */
export const JOIN_M = 100;

/**
 * The routes that can be walked down after walking `first` up: those with an end within JOIN_M of
 * it, nearest first. `atM` is how far along `first` they meet. Meeting within JOIN_M of its start
 * does not count: routes from one car park all do, and the joined line would be the second alone.
 */
export function joinableRoutes(
  first: Point3[],
  candidates: { id: string; coords: Point3[] }[]
): { id: string; gapM: number; atM: number }[] {
  const out: { id: string; gapM: number; atM: number }[] = [];
  for (const { id, coords } of candidates) {
    if (coords === first || coords.length < 2) continue;
    let best: { id: string; gapM: number; atM: number } | null = null;
    for (const end of [coords[0], coords[coords.length - 1]]) {
      const hit = locateOnLine(first, [end[0], end[1]]);
      if (!hit || hit.offM > JOIN_M || hit.alongM <= JOIN_M) continue;
      if (!best || hit.offM < best.gapM) best = { id, gapM: hit.offM, atM: hit.alongM };
    }
    if (best) out.push(best);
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

/** `first` up to `atM`, then `second` from whichever of its ends is nearer to there. */
export function joinLines(first: Point3[], second: Point3[], atM: number): Point3[] {
  const up = upTo(first, atM);
  if (!up.length || !second.length) return [...up, ...second];
  const from = up[up.length - 1];
  const away = (p: Point3) => haversineM([from[0], from[1]], [p[0], p[1]]);
  const down =
    away(second[second.length - 1]) < away(second[0]) ? [...second].reverse() : [...second];
  // The same point twice would put a zero-length step in the profile.
  return [...up, ...(away(down[0]) === 0 ? down.slice(1) : down)];
}

export function planFor(
  route: { id: string; title: string; shape?: RouteShape },
  coords: Point3[],
  choice: StartChoice,
  regionId: string,
  joined?: { id: string; title: string; coords: Point3[]; atM: number }
): HikePlan {
  if (typeof choice === 'object' && joined) {
    return {
      source: 'joined',
      routeIds: [route.id, joined.id],
      label: `Up ${route.title}, down ${joined.title}`,
      shape: 'loop',
      coords: joinLines(coords, joined.coords, joined.atM),
      regionId
    };
  }
  return {
    source: 'route',
    routeIds: [route.id],
    label: route.title,
    shape: choice === 'finish-elsewhere' ? 'one-way' : inferShape(coords),
    coords,
    regionId
  };
}
