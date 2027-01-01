import { writable, type Readable } from 'svelte/store';
import { openDB, type DBSchema, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import type { Hike, OwnRoute, RouteNotes } from '../data/types';
import type { OldHike, Points } from '../library/move';
import type { OutboxItem } from '../reports/types';
import { convertJournal } from './convert';

const DB_NAME = 'kaapspoor';

interface KaapSpoorDB extends DBSchema {
  /** Hikes as they were before they had their lines. Only the move reads it, and an export when the move has failed. */
  hikes: { key: string; value: OldHike; indexes: { byRoute: string } };
  routeNotes: { key: string; value: RouteNotes };
  meta: { key: string; value: unknown };
  outbox: { key: string; value: OutboxItem; indexes: { byOwner: string } };
  /** The hikes, the routes to follow, and the points of the lines of both: filled once by the move (library/move-stores.ts), which leaves `hikes` as it is. */
  walks: { key: string; value: Hike; indexes: { byRoute: string } };
  ownRoutes: { key: string; value: OwnRoute };
  points: { key: string; value: Points };
}

let dbPromise: Promise<IDBPDatabase<KaapSpoorDB>> | null = null;

const blockedState = writable(false);
/**
 * True while an upgrade waits on another tab that still holds an older version open (a tab on
 * the v3 build never lets go by itself). The layout shows it, so the wait is never silent.
 */
export const upgradeBlocked: Readable<boolean> = { subscribe: blockedState.subscribe };
let converter: typeof convertJournal = convertJournal;

function db(): Promise<IDBPDatabase<KaapSpoorDB>> {
  if (!dbPromise) {
    const convert = converter;
    const opening = openDB<KaapSpoorDB>(DB_NAME, 6, {
      // Everything runs in the one versionchange transaction, so a throw
      // aborts it and leaves the old database untouched.
      async upgrade(database, oldVersion, _newVersion, tx) {
        try {
          await migrate(database, oldVersion, tx, convert);
        } catch {
          // idb does not await this callback, so a throw would not abort the
          // transaction by itself. Abort explicitly; the open then rejects.
          // tx.done rejects on abort; the open's rejection already reports it.
          tx.done.catch(() => {});
          try { tx.abort(); } catch { /* already finished */ }
        }
      },
      // Another tab holds an older version open. Its blocking handler (from v4 on) closes it,
      // and then this open goes ahead. A v3 tab has no such handler, so this waits until the
      // person closes it: say so.
      blocked() { blockedState.set(true); },
      // A newer version is opening in another tab: let go, or that tab's upgrade hangs.
      // The next call here reopens, and fails cleanly if this tab's build is now too old.
      blocking() {
        if (dbPromise === opening) dbPromise = null;
        void opening.then((d) => d.close(), () => {});
      }
    });
    dbPromise = opening;
    // A failed open must not poison later calls.
    opening.catch(() => {
      if (dbPromise === opening) dbPromise = null;
    });
    // Either way the wait is over.
    opening.then(() => blockedState.set(false), () => blockedState.set(false));
  }
  return dbPromise;
}

type UpgradeTx = IDBPTransaction<KaapSpoorDB, StoreNames<KaapSpoorDB>[], 'versionchange'>;

async function migrate(
  database: IDBPDatabase<KaapSpoorDB>,
  oldVersion: number,
  tx: UpgradeTx,
  convert: typeof convertJournal
): Promise<void> {
  // Each step runs only for databases older than it, so every version upgrades additively.
  if (oldVersion < 3) {
    // `journal` is a legacy store absent from the schema, hence the casts.
    const legacy = database.objectStoreNames.contains('journal' as never);
    const rows = legacy
      ? await (tx as unknown as { objectStore(n: string): { getAll(): Promise<unknown[]> } })
          .objectStore('journal').getAll()
      : [];

    const hikes = database.createObjectStore('hikes', { keyPath: 'id' });
    hikes.createIndex('byRoute', 'routeId');
    const notes = database.createObjectStore('routeNotes', { keyPath: 'routeId' });
    database.createObjectStore('meta');

    if (legacy) {
      const out = convert(rows, new Date().toISOString(), () => crypto.randomUUID());
      for (const h of out.hikes) await hikes.put(h);
      for (const n of out.routeNotes) await notes.put(n);
      (database as unknown as { deleteObjectStore(n: string): void }).deleteObjectStore('journal');
    }
  }
  if (oldVersion < 4) {
    database.createObjectStore('outbox', { keyPath: 'id' }).createIndex('byOwner', 'owner');
  }
  if (oldVersion < 5) {
    // Hikes gain a title, a description, hidden ends and a track. Everything else, the
    // visibility above all, stays as it was: only hikes made from now on take the new default.
    const hikes = tx.objectStore('hikes');
    for (const h of await hikes.getAll()) {
      await hikes.put({
        ...h,
        title: h.title ?? '', description: h.description ?? '',
        hideEnds: h.hideEnds ?? true, trackId: h.trackId ?? null
      });
    }
  }
  if (oldVersion < 6) {
    // Empty: the lines to fill them with are in a database of their own, out of this transaction's reach.
    database.createObjectStore('walks', { keyPath: 'id' }).createIndex('byRoute', 'routeId');
    database.createObjectStore('ownRoutes', { keyPath: 'id' });
    database.createObjectStore('points', { keyPath: 'id' });
  }
}

const MOVE_STORES = ['hikes', 'walks', 'ownRoutes', 'points', 'meta'] as const;
/** One transaction over all the move reads and writes here. `hikes` is only read. */
export async function moveTransaction(): Promise<IDBPTransaction<KaapSpoorDB, typeof MOVE_STORES, 'readwrite'>> {
  return (await db()).transaction(MOVE_STORES, 'readwrite');
}

let mover: (() => Promise<void> | null) | null = null;
/** Has everything that reads or writes hikes, routes and points here wait for the move (library/move-stores.ts). */
export function waitForMove(of: () => Promise<void> | null): void {
  mover = of;
}
/**
 * What a change of a hike, a route or a line's points waits for first: null once the move has been made. It
 * rejects when the move could not be. What is written before it is made would be cleared by it.
 */
export const beforeWrite = (): Promise<void> | null => mover?.() ?? null;

export async function getAllHikes(): Promise<Hike[]> {
  await beforeWrite();
  return (await db()).getAll('walks');
}

/** The hikes as they were before the move, for an export when it has failed. */
export async function getOldHikes(): Promise<OldHike[]> {
  return (await db()).getAll('hikes');
}

export async function getAllOwnRoutes(): Promise<OwnRoute[]> {
  await beforeWrite();
  return (await db()).getAll('ownRoutes');
}

export async function getAllPoints(): Promise<Points[]> {
  await beforeWrite();
  return (await db()).getAll('points');
}

export async function getPoints(id: string): Promise<Points | undefined> {
  await beforeWrite();
  return (await db()).get('points', id);
}

export interface LibraryWrite { hikes?: Hike[]; routes?: OwnRoute[]; routesGone?: string[]; points?: Points[]; pointsGone?: string[];
  /** Noted in the same transaction, by key. */
  meta?: Record<string, unknown>;
}
type Ask = (p: Promise<unknown>) => void;
/** One transaction, all of it or none. One write refused at once leaves those asked for before it to fail with the abort. */
async function allOrNone(tx: { done: Promise<void>; abort(): void }, write: (ask: Ask) => void | Promise<void>): Promise<void> {
  // An abort is told by what is thrown below.
  tx.done.catch(() => {});
  const asked: Promise<unknown>[] = [];
  try {
    await write((p) => { p.catch(() => {}); asked.push(p); });
    await Promise.all(asked);
  } catch (e) {
    try { tx.abort(); } catch { /* already over */ }
    throw e;
  }
  await tx.done;
}

/** A hike, its line's points, and a route that became it are written together, or not at all. */
export async function writeLibrary(w: LibraryWrite): Promise<void> {
  await beforeWrite();
  const tx = (await db()).transaction(['walks', 'ownRoutes', 'points', ...(w.meta ? ['meta' as const] : [])], 'readwrite');
  const [walks, routes, points] = [tx.objectStore('walks'), tx.objectStore('ownRoutes'), tx.objectStore('points')];
  await allOrNone(tx, (ask) => {
    for (const h of w.hikes ?? []) ask(walks.put(h));
    for (const r of w.routes ?? []) ask(routes.put(r));
    for (const id of w.routesGone ?? []) ask(routes.delete(id));
    for (const p of w.points ?? []) ask(points.put(p));
    for (const id of w.pointsGone ?? []) ask(points.delete(id));
    for (const [key, value] of Object.entries(w.meta ?? {})) ask(tx.objectStore('meta').put(value, key));
  });
}

/**
 * Deletes the points that no live hike or route here has, whoever's it is, and gives whose went. All is read in the
 * transaction that deletes them: a line saved meanwhile is written with its points, so before this or after.
 */
export async function sweepPoints(): Promise<string[]> {
  await beforeWrite();
  const tx = (await db()).transaction(['walks', 'ownRoutes', 'points'], 'readwrite');
  let gone: string[] = [];
  await allOrNone(tx, async (ask) => {
    const points = tx.objectStore('points');
    const [hikes, routes, ids] = await Promise.all([tx.objectStore('walks').getAll(), tx.objectStore('ownRoutes').getAll(), points.getAllKeys()]);
    const used = new Set([...hikes.flatMap((h) => (!h.deleted && h.line ? [h.line.fileId] : [])), ...routes.filter((r) => !r.deleted).map((r) => r.id)]);
    gone = ids.filter((id) => !used.has(id));
    for (const id of gone) ask(points.delete(id));
  });
  return gone;
}

export async function putRouteNotes(n: RouteNotes): Promise<void> {
  await (await db()).put('routeNotes', n);
}

export async function getAllRouteNotes(): Promise<RouteNotes[]> {
  return (await db()).getAll('routeNotes');
}

/** All of the hikes, notes, routes and points on this device. */
export interface Stored { hikes: Hike[]; routeNotes: RouteNotes[]; routes: OwnRoute[]; points: Points[] }
/** The hikes and the notes there are to be, and the routes and points to add or take away. */
export interface Replacement { hikes: Hike[]; routeNotes: RouteNotes[]; routes?: OwnRoute[]; routesGone?: string[]; points?: Points[] }

/**
 * The hikes and the notes are these from now on; routes and points are added, and the points of a hike's line that no
 * hike or route given has go. `make` is given what is on the device in the transaction that replaces it, so nothing
 * that memory does not have is lost. Gives what was written, and whose points went.
 */
export async function replaceAllData(make: (stored: Stored) => Replacement): Promise<Replacement & { pointsGone: string[] }> {
  await beforeWrite();
  const tx = (await db()).transaction(['walks', 'routeNotes', 'ownRoutes', 'points'], 'readwrite');
  const [hikes, notes, routes, points] = [tx.objectStore('walks'), tx.objectStore('routeNotes'), tx.objectStore('ownRoutes'), tx.objectStore('points')];
  let made: (Replacement & { pointsGone: string[] }) | undefined;
  await allOrNone(tx, async (ask) => {
    const [ofHikes, ofNotes, ofRoutes, ofPoints] = await Promise.all([hikes.getAll(), notes.getAll(), routes.getAll(), points.getAll()]);
    const d = make({ hikes: ofHikes, routeNotes: ofNotes, routes: ofRoutes, points: ofPoints });
    const kept = new Set([...d.hikes.flatMap((h) => h.line?.fileId ?? []), ...(d.routes ?? []).filter((r) => !r.deleted).map((r) => r.id)]);
    const pointsGone = ofHikes.flatMap((h) => (h.line && !kept.has(h.line.fileId) ? [h.line.fileId] : []));
    made = { ...d, pointsGone };
    ask(hikes.clear());
    ask(notes.clear());
    for (const h of d.hikes) ask(hikes.put(h));
    for (const n of d.routeNotes) ask(notes.put(n));
    for (const r of d.routes ?? []) ask(routes.put(r));
    for (const id of d.routesGone ?? []) ask(routes.delete(id));
    for (const p of d.points ?? []) ask(points.put(p));
    for (const id of pointsGone) ask(points.delete(id));
  });
  return made!;
}

export async function putOutboxItem(item: OutboxItem): Promise<void> {
  await (await db()).put('outbox', item);
}

export async function getOutboxItem(id: string): Promise<OutboxItem | undefined> {
  return (await db()).get('outbox', id);
}

export async function deleteOutboxItem(id: string): Promise<void> {
  await (await db()).delete('outbox', id);
}

/** One account's queued items, in no particular order. */
export async function getOutboxFor(owner: string): Promise<OutboxItem[]> {
  return (await db()).getAllFromIndex('outbox', 'byOwner', owner);
}

export async function getAllOutbox(): Promise<OutboxItem[]> {
  return (await db()).getAll('outbox');
}

export async function getMeta<T>(key: string): Promise<T | undefined> {
  return (await (await db()).get('meta', key)) as T | undefined;
}

export async function setMeta(key: string, value: unknown): Promise<void> {
  await (await db()).put('meta', value, key);
}

/** Closes the connection and forgets it, so tests can reopen at a chosen version. */
export async function resetDbForTests(opts?: { convert?: typeof convertJournal }): Promise<void> {
  const p = dbPromise;
  dbPromise = null;
  converter = opts?.convert ?? convertJournal;
  if (p) {
    try { (await p).close(); } catch { /* the open had failed */ }
  }
}
