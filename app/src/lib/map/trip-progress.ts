import { elevationAt, formatDistance, profilePoints, totalAscentM, totalDistanceM, type Point3 } from './profile';
import { routeStatus, type RouteStatus } from '$lib/position/route-status';
import type { Fix } from '$lib/position/source';
import { MIN_STEP_M, trackSegments, type TrackPoint } from '$lib/track/track';
import { climbOf, walkedStretch } from '$lib/tracks/walked';
import { haversineM } from './snap';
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

/** The pace of a hiker who has not shown one yet: as the times come. */
export const NO_PACE = 1;
const MIN_SAMPLE_MS = 30 * 60_000;
/** Faster than this between two points is a vehicle, not walking: left out of the pace. */
const MAX_WALK_MS = 8000 / 3600;

/**
 * How the hiker is going today: the time taken over today's breadcrumb, stops and all, divided by
 * what walkS allows for its ground, as rough as the route walked. 1 until there is half an hour of
 * today to go on; kept within 0.6-2.5 so one slow scramble or a long lunch cannot run away with it.
 */
export function paceFactor(track: TrackPoint[], now: number, rough: number | null = null): number {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const today = track.filter((p) => p.at >= startOfDay.getTime() && p.at <= now);
  let dist = 0;
  let takenMs = 0;
  // A list for each stretch between pauses: the climb across one was not timed.
  const heights: number[][] = [];
  for (const stretch of trackSegments(today)) {
    // GPS heights wander by tens of metres from fix to fix: cleaned before any climb is read from them.
    const high = walkedStretch(stretch.map((p) => [p.lon, p.lat, p.alt ?? null, p.at])).heights;
    const walked: number[] = [];
    heights.push(walked);
    let last = 0;
    for (let i = 1; i < stretch.length; i++) {
      const d = haversineM([stretch[last].lon, stretch[last].lat], [stretch[i].lon, stretch[i].lat]);
      // Closer fixes than this may be wander, which is quick enough to pass for driving.
      if (d < MIN_STEP_M && i < stretch.length - 1) continue;
      const dt = stretch[i].at - stretch[last].at;
      last = i;
      if (dt <= 0 || d / (dt / 1000) > MAX_WALK_MS) continue; // a drive to the trailhead
      dist += d;
      takenMs += dt;
      const b = high[i];
      if (b !== null) walked.push(b);
    }
  }
  if (takenMs < MIN_SAMPLE_MS) return NO_PACE;
  const climbM = heights.reduce((m, h) => m + climbOf(h), 0);
  const descentM = heights.reduce((m, h) => m + climbOf([...h].reverse()), 0);
  const expected = walkS({ distanceM: dist, climbM, descentM }, rough);
  if (expected <= 0) return 2.5;
  const taken = takenMs / 1000;
  return Math.min(2.5, Math.max(0.6, taken / expected));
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
  pace: number;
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
  const etaS = walkS(groundBetween(coords, measured.alongM, Infinity), null, pace);
  const arrive = new Date(now + etaS * 1000);
  const hhmm = `${String(arrive.getHours()).padStart(2, '0')}:${String(arrive.getMinutes()).padStart(2, '0')}`;
  // With no pace of the hiker's own yet this is what to allow, not when they will arrive.
  const time = pace === NO_PACE ? `allow ${formatDuration(etaS)}` : `~${formatDuration(etaS)} left · arrive ${hhmm}`;
  const headline = measured.kind === 'off'
    ? `Off the day's line by ${formatDistance(measured.offM)}`
    : `${formatDistance(remainingM)} · +${climbLeftM} m to go`;
  const detail = measured.kind === 'off'
    ? `${formatDistance(remainingM)} · +${climbLeftM} m left once back on it`
    : time;
  return { status, headline, detail, remainingM, climbLeftM, etaS };
}
