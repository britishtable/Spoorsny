import { derived, get, writable, type Readable } from 'svelte/store';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Visibility } from '$lib/data/types';
import { hikes, localDate, now, viewer } from '$lib/journal/store';
import { deletePhotosOfVisit } from '$lib/photos/store';

/**
 * "Been here": the landmarks a hiker has been to, kept on this device. A visit is ticked by hand
 * (made here, and it works with no signal) or by a finished hike (made by the server from the
 * hike's track, and only pulled; here it can only be unticked). Signed in, they go to the account
 * (visits/sync.ts).
 */

export const VISIT_DESCRIPTION_MAX = 500;
/** The earliest year a by-hand visit may carry, as on the server. */
const EARLIEST_YEAR = 1900;

export interface Visit {
  id: string;
  /** The landmark's permanent id, '<region>/<slug>'. */
  landmarkId: string;
  /** The hike that ticked it; null for one ticked by hand. */
  hikeId: string | null;
  /** By hand only: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'; null when not remembered. A hike's visit takes its hike's date. */
  visitedOn: string | null;
  /** By hand only. */
  description: string;
  /** By hand only; a hike's visit follows its hike, and carries null. */
  visibility: Visibility | null;
  /** The last local change (or the server's, once synced); last write wins. ISO. */
  updatedAt: string;
  deleted: boolean;
  /** The account it was saved to; null while it has never been on one. */
  owner: string | null;
  /** Waiting to sync. */
  pending: boolean;
  /** Why the server refused it. */
  syncError?: string;
}

interface VisitsDB extends DBSchema {
  visits: { key: string; value: Visit };
}

let dbp: Promise<IDBPDatabase<VisitsDB>> | null = null;
const db = () =>
  (dbp ??= openDB<VisitsDB>('spoorsny-visits', 1, {
    upgrade(d) {
      d.createObjectStore('visits', { keyPath: 'id' });
    },
  }));

const list = writable<Visit[]>([]);
/** Every record on the device: other accounts' visits and tombstones too. For sync. */
export const visitRecords: Readable<Visit[]> = { subscribe: list.subscribe };

const listeners = new Set<() => void>();
/** Called after every change made on this device that should sync. */
export function onVisitWrite(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const notify = () => {
  for (const fn of [...listeners]) fn();
};

let loading: Promise<void> | null = null;
export function loadVisits(): Promise<void> {
  return (loading ??= (async () => {
    list.set(await (await db()).getAll('visits'));
  })());
}

const shown = (v: Visit, me: string | null) => !v.deleted && (v.owner === null || me === null || v.owner === me);

/**
 * Live visits the viewer may see (theirs and unowned): those ticked by hand, and those from hikes
 * whose hike is still on the device. A hike deleted here takes its ticks with it at once; the
 * server's tombstones follow.
 */
export const visibleVisits: Readable<Visit[]> = derived([list, viewer, hikes], ([$l, $v, $h]) =>
  $l.filter((x) => {
    if (!shown(x, $v)) return false;
    if (x.hikeId === null) return true;
    const h = $h.get(x.hikeId);
    return !!h && !h.deleted;
  }),
);

/** The viewer's visits of one landmark. */
export function visitsOf(landmarkId: string): Readable<Visit[]> {
  return derived(visibleVisits, ($v) => $v.filter((x) => x.landmarkId === landmarkId));
}

/** Landmark ids with at least one visible visit. */
export const beenIds: Readable<Set<string>> = derived(visibleVisits, ($v) => new Set($v.map((x) => x.landmarkId)));

/**
 * Whether a by-hand visit's date can be kept: a year, a month and year, or a full date; a real one
 * (no thirtieth of February); from 1900, and not after today.
 */
export function validVisitedOn(s: string, today: string = localDate()): boolean {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(s);
  if (!m) return false;
  const [year, month, day] = [Number(m[1]), m[2] ? Number(m[2]) : null, m[3] ? Number(m[3]) : null];
  if (year < EARLIEST_YEAR) return false;
  if (month !== null && (month < 1 || month > 12)) return false;
  if (day !== null) {
    const d = new Date(Date.UTC(year, month! - 1, day));
    if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month! - 1 || d.getUTCDate() !== day) return false;
  }
  // The same precision of today: '2026', '2026-12' or '2026-12-24'. ISO dates sort as text.
  return s <= today.slice(0, s.length);
}

export class LockedVisitError extends Error {
  constructor() {
    super('Sign in to change places saved to your account.');
    this.name = 'LockedVisitError';
  }
}

export class HikeVisitError extends Error {
  constructor() {
    super('This place was ticked by your hike. Remove the tick, or tick it yourself.');
    this.name = 'HikeVisitError';
  }
}

/** The same rule as for photos and tracks: a visit saved to an account can be changed only by that account. */
export function visitLocked(v: Visit, me: string | null): boolean {
  return v.owner !== null && v.owner !== me;
}

/**
 * Reads a visit and writes what `fn` makes of it, in one transaction. `fn` returns the new record,
 * null to remove it, or undefined to leave it as it is.
 */
async function mutate(
  id: string,
  fn: (current: Visit | undefined) => Visit | null | undefined,
): Promise<Visit | null | undefined> {
  await loadVisits();
  const tx = (await db()).transaction('visits', 'readwrite');
  const current = await tx.store.get(id);
  let next: Visit | null | undefined;
  try {
    next = fn(current);
  } catch (e) {
    tx.abort();
    await tx.done.catch(() => {});
    throw e;
  }
  if (next === null) await tx.store.delete(id);
  else if (next !== undefined) await tx.store.put(next);
  await tx.done;
  if (next === null) list.update((all) => all.filter((x) => x.id !== id));
  else if (next !== undefined) {
    const n = next;
    list.update((all) => (all.some((x) => x.id === id) ? all.map((x) => (x.id === id ? n : x)) : [...all, n]));
  }
  return next;
}

/** A change to sync: stamped, waiting, and the viewer's if it was on no account. */
const stamped = (v: Visit): Visit => {
  const out: Visit = { ...v, owner: v.owner ?? get(viewer), updatedAt: now(), pending: true };
  delete out.syncError;
  return out;
};

const cleanDate = (s: string | null): string | null => {
  if (s !== null && !validVisitedOn(s)) throw new Error('A date is a year, a month and year, or a full date.');
  return s;
};

/**
 * Ticks a landmark by hand. One by-hand visit per landmark: a second tick returns the one already
 * there. Works signed out and with no signal; the visit goes to the account at the next sync.
 */
export async function tickByHand(
  landmarkId: string,
  input: { visitedOn: string | null; description: string; visibility: Visibility },
): Promise<Visit> {
  await loadVisits();
  const existing = get(visibleVisits).find((x) => x.landmarkId === landmarkId && x.hikeId === null);
  if (existing) return existing;
  const visit: Visit = stamped({
    id: crypto.randomUUID(),
    landmarkId,
    hikeId: null,
    visitedOn: cleanDate(input.visitedOn),
    description: input.description.slice(0, VISIT_DESCRIPTION_MAX),
    visibility: input.visibility,
    updatedAt: now(),
    deleted: false,
    owner: get(viewer),
    pending: true,
  });
  await mutate(visit.id, () => visit);
  notify();
  return visit;
}

/** Changes a by-hand visit's date, words or who sees it. A hike's visit can only be unticked. */
export async function updateVisit(
  id: string,
  patch: Partial<Pick<Visit, 'visitedOn' | 'description' | 'visibility'>>,
): Promise<void> {
  const clean = { ...patch };
  if (clean.description !== undefined) clean.description = clean.description.slice(0, VISIT_DESCRIPTION_MAX);
  if (clean.visitedOn !== undefined) cleanDate(clean.visitedOn);
  if (clean.visibility === null) delete clean.visibility;
  const out = await mutate(id, (v) => {
    if (!v || v.deleted) return undefined;
    if (v.hikeId !== null) throw new HikeVisitError();
    if (visitLocked(v, get(viewer))) throw new LockedVisitError();
    return stamped({ ...v, ...clean });
  });
  if (out !== undefined) notify();
}

/**
 * Removes a tick, and the photos on it from this device. A by-hand visit that was never on an
 * account goes at once. Any other becomes a tombstone that waits to sync: for a by-hand visit the
 * account then drops it and its photos; for a hike's visit the account remembers the untick, so
 * the hike doesn't tick the place again.
 */
export async function untick(id: string): Promise<void> {
  const out = await mutate(id, (v) => {
    if (!v || v.deleted) return undefined;
    if (visitLocked(v, get(viewer))) throw new LockedVisitError();
    if (v.hikeId === null && v.owner === null) return null;
    return stamped({ ...v, deleted: true, description: '', visitedOn: null });
  });
  if (out === undefined) return;
  await deletePhotosOfVisit(id);
  notify();
}

/** Writes a sync result as `fn` makes it of the current record: no stamp, no listeners. */
export async function applyServerVisit(
  id: string,
  fn: (c: Visit | undefined) => Visit | null | undefined,
): Promise<Visit | undefined> {
  return (await mutate(id, fn)) ?? undefined;
}

/** Closes the database and forgets what was read, as an app restart would. */
export async function resetVisitsForTests(): Promise<void> {
  const p = dbp;
  dbp = null;
  loading = null;
  list.set([]);
  if (p) {
    try {
      (await p).close();
    } catch {
      /* the open had failed */
    }
  }
}
