import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { sound } from './heights';
import type { SavedTrack } from './store';
import { walkedTrack } from './walked';

/**
 * The tracks as they were kept before each was its hike's line or a route to follow, in a database of their own.
 * Only read: by the move (library/move-stores.ts), and by an export when that has failed.
 */

interface TracksDB extends DBSchema {
  tracks: { key: string; value: SavedTrack };
}

const whole = (n: number | null) => (n === null ? null : Math.round(n));

/**
 * A track saved before accounts, as v2 wants it: every field kept, waiting for a first sync.
 * Also read on load, so a record the upgrade did not reach is still whole in memory.
 */
function upgraded(kept: SavedTrack): SavedTrack {
  const t = sound(kept);
  if (typeof t.updatedAt === 'string') return t;
  let movingS: number | null = null;
  try { movingS = whole(walkedTrack(t.segments ?? []).movingS); } catch { /* a figure, not the track: leave it unknown */ }
  const at = new Date(Number.isFinite(t.addedAt) ? t.addedAt : Date.now());
  return { ...t, updatedAt: at.toISOString(), deleted: false, owner: null, pending: true, uploaded: false, movingS };
}

let dbp: Promise<IDBPDatabase<TracksDB>> | null = null;
const db = () =>
  (dbp ??= openDB<TracksDB>('spoorsny-tracks', 2, {
    async upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) d.createObjectStore('tracks', { keyPath: 'id' });
      if (oldVersion < 2) {
        // Put back, never delete: each record is rewritten whole with the new fields added.
        const store = tx.objectStore('tracks');
        for (const t of await store.getAll()) await store.put(upgraded(t));
      }
    }
  }));

// Newest first; tracks of one file share a time and keep the file's order.
const order = (a: SavedTrack & { seq?: number }, b: SavedTrack & { seq?: number }) =>
  b.addedAt - a.addedAt || (a.seq ?? 0) - (b.seq ?? 0);

/** Every record as it is on the device now, newest first. Changes nothing in memory. */
export async function readTracks(): Promise<SavedTrack[]> {
  const opening = db();
  try {
    return (await (await opening).getAll('tracks')).map(upgraded).sort(order);
  } catch (e) {
    // A failure is not kept: the next to ask opens the database again.
    if (dbp === opening) dbp = null;
    throw e;
  }
}

/** Closes the database, as an app restart would. */
export async function resetOldTracksForTests(): Promise<void> {
  const p = dbp;
  dbp = null;
  if (p) {
    try { (await p).close(); } catch { /* the open had failed */ }
  }
}
