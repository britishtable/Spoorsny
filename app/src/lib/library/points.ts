import { writable, type Readable } from 'svelte/store';
import { getAllPoints, getPoints, sweepPoints, writeLibrary } from '$lib/journal/db';
import type { Points } from './move';

/**
 * The points of the lines on this device, a hike's or a route's, under the id of the line's file. All are held in
 * memory once read (loadPoints), as the map and the lists draw from them.
 */

const here = writable<ReadonlyMap<string, Points>>(new Map());
/** Those read so far; every one once `pointsLoaded`. */
export const pointsHere: Readable<ReadonlyMap<string, Points>> = { subscribe: here.subscribe };
const loadedFlag = writable(false);
export const pointsLoaded: Readable<boolean> = { subscribe: loadedFlag.subscribe };

/** Changes made while the device is being read: what is read may be from before them. */
let meanwhile: Map<string, Points | null> | null = null;

/** Has memory follow what is being written to the device, or taken back when that failed: null for points that go. */
export function followPoints(id: string, points: Points | null): void {
  meanwhile?.set(id, points);
  here.update((m) => {
    const next = new Map(m);
    if (points) next.set(id, points);
    else next.delete(id);
    return next;
  });
}

let loading: Promise<void> | null = null;
export function loadPoints(): Promise<void> {
  if (loading) return loading;
  const reading = (async () => {
    const changed = (meanwhile = new Map<string, Points | null>());
    const read = new Map((await getAllPoints()).map((p) => [p.id, p]));
    for (const [id, p] of changed) {
      if (p) read.set(id, p);
      else read.delete(id);
    }
    meanwhile = null;
    here.set(read);
    loadedFlag.set(true);
  })();
  loading = reading;
  // A failure is not kept: the next to ask reads the device again.
  reading.catch(() => { if (loading === reading) loading = null; });
  return reading;
}

/** Read from the device. */
export const pointsOf = async (fileId: string): Promise<Points | null> => (await getPoints(fileId)) ?? null;

export async function putPoints(p: Points): Promise<void> {
  await writeLibrary({ points: [p] });
  followPoints(p.id, p);
}

/** Deletes the points that no live hike or route on this device has. */
export async function dropUnusedPoints(): Promise<void> {
  for (const id of await sweepPoints()) followPoints(id, null);
}

export function resetPointsForTests(): void {
  loading = null;
  meanwhile = null;
  here.set(new Map());
  loadedFlag.set(false);
}
