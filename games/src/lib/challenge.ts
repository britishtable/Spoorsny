import type { Pt } from '../engine/golf';
import type { Hole } from '../content/types';

/**
 * A walked line as a short piece of an address, so a friend can open the same hole and try to
 * beat it. Only the pins travel: the friend's page walks them by the same rules and gets the
 * same time, so a time cannot be made up. Each pin is its cell to a hundredth (about 30 cm), in base 36.
 */
const STEP = 100;
export const roundPin = ([x, y]: Pt): Pt => [Math.round(x * STEP) / STEP, Math.round(y * STEP) / STEP];
export function packPins(pins: Pt[]): string {
  if (!pins.length) return '0';
  return pins.map(([x, y]) => `${Math.round(x * STEP).toString(36)}.${Math.round(y * STEP).toString(36)}`).join('-');
}
/** The pins an address carries, or null when it is not a line this hole allows. */
export function unpackPins(hole: Hole, packed: string): Pt[] | null {
  if (packed === '0') return [];
  const parts = packed.split('-');
  if (parts.length > hole.pins + (hole.beacons?.length ?? 0)) return null;
  const pins: Pt[] = [];
  for (const part of parts) {
    const m = /^([0-9a-z]{1,4})\.([0-9a-z]{1,4})$/.exec(part);
    if (!m) return null;
    const x = parseInt(m[1], 36) / STEP, y = parseInt(m[2], 36) / STEP;
    if (!(x >= 1 && y >= 1 && x <= hole.grid.w - 2 && y <= hole.grid.h - 2)) return null;
    pins.push([x, y]);
  }
  return pins;
}
export const challengeHash = (hole: Hole, pins: Pt[]) => `#/challenge/${hole.id}/${packPins(pins)}`;
