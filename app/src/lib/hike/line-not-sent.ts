import type { HikeLine } from '../data/types';
import { lineProblem, NOTHING_IN_BOTH } from '../sync/hike-line';

const NOTHING_SHARED =
  "This hike's line wasn't sent, because where it starts and ends on this phone and on another of your phones have nothing in common: move its start or end to send it.";

/** The sentence that says a hike's line is not on the account, and why; undefined where there is none to say. */
export function lineNotSent(line: HikeLine | null): string | undefined {
  if (line?.refused === NOTHING_IN_BOTH) return NOTHING_SHARED;
  const why = lineProblem(line);
  return why && `Its line couldn't be sent: ${why}`;
}
