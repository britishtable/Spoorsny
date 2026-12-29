import { elevationAt, formatDistance, profilePoints, totalAscentM, totalDistanceM, type Point3 } from './profile';
import { routeStatus, type RouteStatus } from '$lib/position/route-status';
import type { Fix } from '$lib/position/source';
import { walkS, type Ground } from './walking-time';

/**
 * Naismith's rule: an hour per 5 km, plus an hour per 600 m of climb. Seconds. The yardstick a
 * hike's summary gives its pace by, and as quick as anyone walks here; not how long a walk takes
 * (walkS).
 */
export function naismithS(distanceM: number, ascentM: number): number {
  return (distanceM / 5000 + ascentM / 600) * 3600;
}

export function formatDuration(s: number): string {
  const min = Math.max(0, Math.round(s / 60));
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m ? `${h} h ${String(m).padStart(2, '0')}` : `${h} h`;
}

/**
 * The climb walking the line from `fromM` to `toM` along it, backwards when `toM` is the smaller;
 * Infinity is the end of the line. To the nearest 10 m, counted the way the card's climb is
 * counted, so the two agree at the start of a walk.
 */
export function climbBetweenM(coords: Point3[], fromM: number, toM: number): number {
  const prof = profilePoints(coords);
  const [lo, hi] = [Math.min(fromM, toM), Math.max(fromM, toM)];
  const first = elevationAt(prof, lo);
  const last = elevationAt(prof, hi);
  const heights: Point3[] = [
    ...(first != null ? [[0, 0, first] as Point3] : []),
    ...prof.filter((p) => p.distanceM > lo && p.distanceM < hi).map((p) => [0, 0, p.elevationM] as Point3),
    ...(last != null ? [[0, 0, last] as Point3] : [])
  ];
  if (toM < fromM) heights.reverse();
  return Math.round((totalAscentM(heights) ?? 0) / 10) * 10;
}

/** The ground from one place on the line to another, in that direction. */
export function groundBetween(coords: Point3[], fromM: number, toM: number): Ground {
  return {
    distanceM: Math.abs(Math.min(toM, totalDistanceM(coords)) - fromM),
    climbM: climbBetweenM(coords, fromM, toM),
    descentM: climbBetweenM(coords, toM, fromM)
  };
}

export interface DayProgress {
  status: RouteStatus;
  headline: string;
  detail: string;
  remainingM: number;
  climbLeftM: number;
  etaS: number;
}

/** Where the hiker is on a day's line, and what is left of it. */
export function dayProgress(input: {
  coords: Point3[];
  fix: Fix;
  prev: RouteStatus | null;
  now: number;
  /** The hiker's own (hike/pace.ts), or null until they have shown one. */
  pace: number | null;
}): DayProgress | null {
  const { coords, fix, prev, now, pace } = input;
  const status = routeStatus({ fix, lineCoords: coords, pin: null, prev, now });
  const measured = status.kind === 'rough' ? status.prevGood : status;
  if (!measured || (measured.kind !== 'on' && measured.kind !== 'off')) {
    return { status, headline: 'Waiting for a better GPS fix', detail: '', remainingM: 0, climbLeftM: 0, etaS: 0 };
  }
  // From where the hiker is (part way along a segment) to the end.
  const climbLeftM = climbBetweenM(coords, measured.alongM, Infinity);
  const remainingM = measured.remainingM;
  const etaS = walkS(groundBetween(coords, measured.alongM, Infinity), null, pace ?? 1);
  const arrive = new Date(now + etaS * 1000);
  const hhmm = `${String(arrive.getHours()).padStart(2, '0')}:${String(arrive.getMinutes()).padStart(2, '0')}`;
  // With no pace of the hiker's own yet this is what to allow, not when they will arrive.
  const time = pace === null ? `allow ${formatDuration(etaS)}` : `~${formatDuration(etaS)} left · arrive ${hhmm}`;
  const headline = measured.kind === 'off'
    ? `Off the day's line by ${formatDistance(measured.offM)}`
    : `${formatDistance(remainingM)} · +${climbLeftM} m to go`;
  const detail = measured.kind === 'off'
    ? `${formatDistance(remainingM)} · +${climbLeftM} m left once back on it`
    : time;
  return { status, headline, detail, remainingM, climbLeftM, etaS };
}
