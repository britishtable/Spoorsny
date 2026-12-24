import type { Hike } from '$lib/data/types';
import type { Visit } from './store';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MONTH_NAMES: readonly string[] = MONTHS;

/** '2019-07-14' as '14 July 2019', '2019-07' as 'July 2019', '2019' as '2019'. */
export function sayDate(s: string): string {
  const [y, m, d] = s.split('-');
  if (!m) return y;
  const month = MONTHS[Number(m) - 1] ?? m;
  return d ? `${Number(d)} ${month} ${y}` : `${month} ${y}`;
}

/** When a visit was, as its row on the card says it. */
export function visitWhen(v: Visit, hike?: Hike | null): string {
  if (v.hikeId !== null) return hike?.date ? `On your hike of ${sayDate(hike.date)}` : 'On your hike';
  if (!v.visitedOn) return 'Date not recorded';
  return `${v.visitedOn.length === 10 ? 'On' : 'In'} ${sayDate(v.visitedOn)}`;
}

/** The day a visit was, as far as it is known, for putting the newest first: a hike's date, or the by-hand date. */
export function visitDate(v: Visit, hike?: Hike | null): string | null {
  return v.hikeId !== null ? (hike?.date ?? null) : v.visitedOn;
}

/** Newest first; those with no date last. A year alone sorts before the dates within it. */
export function newestFirst(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? 1 : -1;
}
