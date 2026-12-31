import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { vi } from 'vitest';
import { getOldHikes, resetDbForTests } from '$lib/journal/db';
import { hikes, hydrate, journalLoaded } from '$lib/journal/store';
import { resetPointsForTests } from '$lib/library/points';
import { loadTracks, resetTracksForTests, type SavedTrack } from '$lib/tracks/store';
import * as move from './move';
import type { OldHike } from './move';
import { moveStores, resetMoveForTests } from './move-stores';

let real: { mockRestore(): void } | null = null;

/** The app opened on hikes and lines from before the move, which could not be made: as startLibrary leaves it. */
export async function failMove(old: OldHike[], tracks: SavedTrack[] = []): Promise<void> {
  await resetDbForTests();
  await resetTracksForTests();
  resetPointsForTests();
  resetMoveForTests();
  globalThis.indexedDB = new IDBFactory();
  hikes.set(new Map());
  journalLoaded.set(false);
  await getOldHikes();
  const raw = await openDB('kaapspoor');
  for (const h of old) await raw.put('hikes', h);
  raw.close();
  const lines = await openDB('spoorsny-tracks', 2, { upgrade(d) { d.createObjectStore('tracks', { keyPath: 'id' }); } });
  for (const t of tracks) await lines.put('tracks', t);
  lines.close();
  real = vi.spyOn(move, 'moveOf').mockImplementation(() => { throw new Error('no'); });
  await moveStores();
}

/** The next try can make it; `again` asks for it. What it moved is then read, as startLibrary does. */
export async function movedAgain(again: () => unknown): Promise<void> {
  real?.mockRestore();
  await again();
  await vi.waitFor(async () => { if ((await moveStores()) !== 'done') throw new Error('not yet'); });
  await hydrate();
  await loadTracks();
}
