/**
 * How high the hiker is now, in metres above the sea: the drawn line's own height where they are on it,
 * else what the phone says, else nothing. A wrong height is worse than none.
 */
import { elevationAt, profilePoints, type Point3 } from '../map/profile';
import type { HikePlan } from './plan';

export type LineHeights = { distanceM: number; elevationM: number }[];

/** A height the phone gave, already above the sea (`fromEllipsoid`). */
export interface HeightReading {
  at: number;
  accuracy: number;
  heightM: number;
}

/**
 * Android measures height from the smooth ellipsoid GPS works on, not from the sea. Over South Africa the
 * sea's level is 25 to 32 m above that.
 */
const SEA_ABOVE_ELLIPSOID_M = 28;
export const fromEllipsoid = (altM: number): number => altM - SEA_ABOVE_ELLIPSOID_M;

/** No place in southern Africa is lower or higher. */
const LOWEST_M = -20;
const HIGHEST_M = 3500;
const credible = (m: number) => m >= LOWEST_M && m <= HIGHEST_M;

/** The heights along a plan's line. A followed track's are the phone's own of another day, so they are not used. */
export function lineHeights(plan: Pick<HikePlan, 'source' | 'coords'> | null): LineHeights {
  if (!plan || plan.source === 'track' || plan.source === 'free') return [];
  return profilePoints(plan.coords as Point3[]);
}

/** Further than this from a point with a height, the line says nothing of it. */
const LINE_GAP_M = 150;

export function heightOnLine(line: LineHeights, alongM: number): number | null {
  if (!line.some((p) => Math.abs(p.distanceM - alongM) <= LINE_GAP_M)) return null;
  const m = elevationAt(line, alongM);
  return m !== null && credible(m) ? m : null;
}

const READINGS = 5;
const AGREE = 3;
/** Readings this near the middle one agree with it. */
const AGREE_M = 40;
const POOR_FIX_M = 30;
/** Older than this before the newest, a reading is of somewhere else. */
const WINDOW_MS = 5 * 60_000;

/** The middle of the phone's last few heights, or null until enough of them agree. */
export function phoneHeight(readings: HeightReading[]): number | null {
  const good = readings.filter((r) => r.accuracy <= POOR_FIX_M && credible(r.heightM));
  const newest = good.at(-1);
  if (!newest) return null;
  const last = good.slice(-READINGS).filter((r) => newest.at - r.at <= WINDOW_MS).map((r) => r.heightM).sort((a, b) => a - b);
  const middle = last[Math.floor(last.length / 2)];
  return last.filter((m) => Math.abs(m - middle) <= AGREE_M).length >= AGREE ? middle : null;
}

/** `alongM`: where on the line the hiker is, null when off it. */
export function heightNow(line: LineHeights, alongM: number | null, readings: HeightReading[]): number | null {
  return (alongM === null ? null : heightOnLine(line, alongM)) ?? phoneHeight(readings);
}

/** "Elevation 640 m". */
export const heightWords = (m: number): string => `Elevation ${Math.round(m)} m`;
