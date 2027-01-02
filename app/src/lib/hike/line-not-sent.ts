import type { HikeLine } from '../data/types';
import { deviceWord } from '../native/device-word';
import { lineProblem, NOTHING_IN_BOTH } from '../sync/hike-line';

/** On the website "device", in the Android app "phone" (deviceWord). */
const nothingShared = (device: string): string =>
  `This hike's line wasn't sent, because the part you kept on this ${device} and the part kept on another of your ${device}s don't overlap: move its start or end so that they do.`;

/** The sentence that says a hike's line is not on the account, and why; undefined where there is none to say. */
export function lineNotSent(line: HikeLine | null): string | undefined {
  if (line?.refused === NOTHING_IN_BOTH) return nothingShared(deviceWord());
  const why = lineProblem(line);
  return why && `Its line couldn't be sent: ${why}`;
}
