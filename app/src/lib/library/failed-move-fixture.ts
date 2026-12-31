import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { get } from 'svelte/store';
import { vi } from 'vitest';
import * as db from '$lib/journal/db';
import { hikes, journalLoaded } from '$lib/journal/store';
import { resetPointsForTests } from '$lib/library/points';
import { resetTracksForTests, type SavedTrack } from '$lib/tracks/store';
import * as move from './move';
import type { OldHike } from './move';
import { moveState, resetMoveForTests } from './move-stores';
import { startLibrary } from './start';

let real: { mockRestore(): void } | null = null;
let stop: (() => void) | null = null;

/** The app started on hikes and lines from before the move, which could not be made. */
export async function failMove(old: OldHike[], tracks: SavedTrack[] = []): Promise<void> {
  stop?.();
  await db.resetDbForTests();
  await resetTracksForTests();
  resetPointsForTests();
  resetMoveForTests();
  globalThis.indexedDB = new IDBFactory();
  hikes.set(new Map());
  journalLoaded.set(false);
  await db.getOldHikes();
  const raw = await openDB('kaapspoor');
  for (const h of old) await raw.put('hikes', h);
  raw.close();
  const lines = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
  for (const t of tracks) await lines.put('tracks', t);
  lines.close();
  real = vi.spyOn(move, 'moveOf').mockImplementation(() => { throw new Error('no'); });
  stop = startLibrary(Promise.resolve(), () => {});
  await vi.waitFor(() => { if (get(moveState) !== 'failed') throw new Error('not yet'); });
}

/**
 * The next try can make it; `again` asks for it. What it moved is read by the app's own start, and by nothing here:
 * the lines a moment after the hikes, as on a phone with many.
 */
export async function movedAgain(again: () => unknown): Promise<void> {
  real?.mockRestore();
  const late = <T>(read: () => Promise<T>) => async () => { const got = await read(); await new Promise((r) => setTimeout(r, 40)); return got; };
  const { getAllPoints, getAllOwnRoutes } = { ...db };
  const slow = [
    vi.spyOn(db, 'getAllPoints').mockImplementation(late(getAllPoints)), vi.spyOn(db, 'getAllOwnRoutes').mockImplementation(late(getAllOwnRoutes))
  ];
  await again();
  await vi.waitFor(() => { if (get(moveState) !== 'done' || !get(journalLoaded)) throw new Error('not yet'); });
  // Read by now, or on their way: these are no longer called.
  for (const s of slow) s.mockRestore();
  stop?.();
  stop = null;
}
