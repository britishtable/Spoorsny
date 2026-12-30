import type { Hole, Course } from '../content/types';

/** Holes in a weekly course. */
export const WEEKLY_HOLES = 6;

/** The week a day of the daily hole falls in. Day 1 was a Thursday, and weeks turn over on Monday. */
export const weekNumber = (day: number) => Math.floor((day + 2) / 7) + 1;
/** Days until the next weekly course, from a day of the daily hole: 7 on a Monday, 1 on a Sunday. */
export const daysToNextWeek = (day: number) => 7 - ((day + 2) % 7);

function rand(seed: number) {
  let a = (seed * 0x9e3779b1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The week's course: six holes, the same for everyone, drawn by the week's number. It goes to as
 * many regions as it can, takes at most three holes of one kind so the rules vary, and runs from
 * the shortest hole to the longest, as the region courses do.
 */
export function weeklyHoles(week: number, holes: Hole[], skip: ReadonlySet<string> = new Set()): Hole[] {
  const pool = holes.filter((h) => !skip.has(h.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  const r = rand(week);
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const picked: Hole[] = [];
  const count = <K extends 'region' | 'type'>(k: K, v: Hole[K]) => picked.filter((h) => h[k] === v).length;
  // Each pass lets a region be visited once more, so the regions are spread before any repeats.
  for (let perRegion = 1; picked.length < WEEKLY_HOLES && perRegion <= WEEKLY_HOLES; perRegion++) {
    for (const h of pool) {
      if (picked.length >= WEEKLY_HOLES) break;
      if (picked.includes(h) || count('region', h.region) >= perRegion || count('type', h.type) >= 3) continue;
      picked.push(h);
    }
  }
  // Too few kinds of hole to keep to three of a kind: fill up with whatever is left.
  for (const h of pool) { if (picked.length >= WEEKLY_HOLES) break; if (!picked.includes(h)) picked.push(h); }
  return picked.sort((a, b) => a.ref.min - b.ref.min);
}

export const weeklyCourse = (week: number, holes: Hole[], skip?: ReadonlySet<string>): Course =>
  ({ id: 'weekly', title: `Weekly course ${week}`, region: '', holes: weeklyHoles(week, holes, skip).map((h) => h.id) });
