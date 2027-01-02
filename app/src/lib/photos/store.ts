import { derived, get, writable, type Readable, type Writable } from 'svelte/store';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { hikes, now, viewer } from '$lib/journal/store';
import type { Pin } from './pin';
import type { PreparedPhoto } from './prepare';

/**
 * Photos on hikes, and on places ticked by hand, kept on this device: the record, and the two files (the full photo and its
 * thumbnail) as the phone made them. Signed in, they go to the account (photos/sync.ts) and the
 * phone keeps its copy until the server has the record.
 */

export const PHOTO_DESCRIPTION_MAX = 500;
/** What an account without Premium may add to one hike. */
export const FREE_PHOTOS_PER_HIKE = 20;
/** The account's own number, from /me (session.ts) and the Premium answer; the free one until it's known. */
export const photoLimit: Writable<number> = writable(FREE_PHOTOS_PER_HIKE);

export type PhotoSize = 'full' | 'thumb';

/** What a photo is on: a hike, or a place ticked by hand (a visit). */
export type PhotoParent = { hikeId: string } | { visitId: string };

export interface Photo {
  id: string;
  /** The hike it is on; null for a photo on a visit. */
  hikeId: string | null;
  /** The by-hand visit it is on; null (or absent, on a record from before visits) for a photo on a hike. */
  visitId?: string | null;
  description: string;
  /** ISO instant, from the original's EXIF. */
  takenAt: string | null;
  pin: Pin | null;
  width: number;
  height: number;
  /** ms, when it was added on this device (or pulled). */
  addedAt: number;
  /** The last local change (or the server's, once synced); last write wins. ISO. */
  updatedAt: string;
  deleted: boolean;
  /** The account it was saved to; null while it has never been on one. */
  owner: string | null;
  /** Waiting to sync. */
  pending: boolean;
  /** Whether the account holds both files. */
  uploaded: boolean;
  /** Whether the files are on this device. */
  hasFull: boolean;
  hasThumb: boolean;
  /** Why the server refused it. */
  syncError?: string;
  /** No upload before this time (ms), after a failed one. */
  nextTryAt?: number;
  /** Failed uploads in a row, for the backoff. */
  attempts?: number;
  /** Still waiting, as the account is at a free limit that Premium raises: of photos on its hike or place, or of space. */
  held?: 'HIKE' | 'PLACE' | 'ACCOUNT';
}

/** A file as kept: bytes, not a Blob, so every IndexedDB (and the tests' stand-in) can hold it. */
interface StoredFile {
  type: string;
  bytes: ArrayBuffer;
}

interface PhotosDB extends DBSchema {
  photos: { key: string; value: Photo };
  files: { key: string; value: StoredFile };
}

const fileKey = (id: string, size: PhotoSize) => `${id}/${size}`;

let dbp: Promise<IDBPDatabase<PhotosDB>> | null = null;
const db = () =>
  (dbp ??= openDB<PhotosDB>('spoorsny-photos', 1, {
    upgrade(d) {
      d.createObjectStore('photos', { keyPath: 'id' });
      d.createObjectStore('files');
    },
  }));

const list = writable<Photo[]>([]);
/** Every record on the device: other accounts' photos and tombstones too. For sync. */
export const photoRecords: Readable<Photo[]> = { subscribe: list.subscribe };
const loadedFlag = writable(false);
export const photosLoaded: Readable<boolean> = { subscribe: loadedFlag.subscribe };

const listeners = new Set<() => void>();
/** Called after every change made on this device that should sync. */
export function onPhotoWrite(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
const notify = () => {
  for (const fn of [...listeners]) fn();
};

/** The ids of the hikes that have a live photo on this device, whoever's, as it is there now. */
export async function hikesWithPhotos(): Promise<Set<string>> {
  const opening = db();
  try {
    const photos = await (await opening).getAll('photos');
    return new Set(photos.flatMap((p) => (p.hikeId && !p.deleted ? p.hikeId : [])));
  } catch (e) {
    // A failure is not kept: the next to ask opens the database again.
    if (dbp === opening) dbp = null;
    throw e;
  }
}

let loading: Promise<void> | null = null;
export function loadPhotos(): Promise<void> {
  return (loading ??= (async () => {
    list.set(await (await db()).getAll('photos'));
    loadedFlag.set(true);
  })());
}

const shown = (p: Photo, v: string | null) => !p.deleted && (p.owner === null || v === null || p.owner === v);

const byTaken = (a: Photo, b: Photo) => {
  if (a.takenAt !== b.takenAt) {
    if (a.takenAt === null) return 1;
    if (b.takenAt === null) return -1;
    return a.takenAt < b.takenAt ? -1 : 1;
  }
  return a.addedAt - b.addedAt;
};

/** Live photos of a hike that the viewer may see, ordered by takenAt (unknown last), then addedAt. Empty when the hike is deleted or absent. */
export function photosOf(hikeId: string): Readable<Photo[]> {
  return derived([list, viewer, hikes], ([$l, $v, $h]) => {
    const h = $h.get(hikeId);
    if (!h || h.deleted) return [];
    return $l.filter((p) => p.hikeId === hikeId && shown(p, $v)).sort(byTaken);
  });
}

/** How many live photos each hike has that the viewer may see, by the hike's id; one with none is left out. */
export const photoCounts: Readable<ReadonlyMap<string, number>> = derived([list, viewer], ([$l, $v]) => {
  const counts = new Map<string, number>();
  for (const p of $l) if (p.hikeId && shown(p, $v)) counts.set(p.hikeId, (counts.get(p.hikeId) ?? 0) + 1);
  return counts;
});

/** Live photos of a by-hand visit that the viewer may see, in the same order. */
export function photosOfVisit(visitId: string): Readable<Photo[]> {
  return derived([list, viewer], ([$l, $v]) => $l.filter((p) => p.visitId === visitId && shown(p, $v)).sort(byTaken));
}

export class LockedPhotoError extends Error {
  constructor() {
    super('Sign in to change photos saved to your account.');
    this.name = 'LockedPhotoError';
  }
}

/** The same rule as trackLocked: a photo saved to an account can be changed only by that account. */
export function photoLocked(p: Photo, viewer: string | null): boolean {
  return p.owner !== null && p.owner !== viewer;
}

export class PhotoLimitError extends Error {
  constructor(limit: number, onVisit = false) {
    super(onVisit ? `A place can have at most ${limit} photos.` : `You've added ${limit} photos, the most for a hike.`);
    this.name = 'PhotoLimitError';
  }
}

const parentOf = (parent: string | PhotoParent): PhotoParent => (typeof parent === 'string' ? { hikeId: parent } : parent);
const onParent = (p: Photo, parent: PhotoParent) =>
  'visitId' in parent ? p.visitId === parent.visitId : p.hikeId === parent.hikeId;

/** Live photos on a hike (given by its id) or on a visit, whoever's: what the limit counts. */
export function photoCount(parent: string | PhotoParent): number {
  const on = parentOf(parent);
  return get(list).filter((p) => onParent(p, on) && !p.deleted).length;
}

const toStored = async (b: Blob): Promise<StoredFile> => ({ type: b.type || 'image/jpeg', bytes: await b.arrayBuffer() });

/** Adds a photo to a hike (given by its id) or to a by-hand visit. A visit's photo has no pin here: the server pins it at the place. */
export async function addPhoto(parent: string | PhotoParent, prepared: PreparedPhoto, pin: Pin | null): Promise<Photo> {
  await loadPhotos();
  const on = parentOf(parent);
  const onVisit = 'visitId' in on;
  const limit = get(photoLimit);
  if (photoCount(on) >= limit) throw new PhotoLimitError(limit, onVisit);
  const [full, thumb] = await Promise.all([toStored(prepared.full), toStored(prepared.thumb)]);
  const photo: Photo = {
    id: crypto.randomUUID(),
    hikeId: onVisit ? null : on.hikeId,
    visitId: onVisit ? on.visitId : null,
    description: '',
    takenAt: prepared.takenAt,
    pin: onVisit ? null : pin,
    width: prepared.width,
    height: prepared.height,
    addedAt: Date.now(),
    updatedAt: now(),
    deleted: false,
    owner: get(viewer),
    pending: true,
    uploaded: false,
    hasFull: true,
    hasThumb: true,
  };
  const tx = (await db()).transaction(['photos', 'files'], 'readwrite');
  await Promise.all([
    tx.objectStore('files').put(full, fileKey(photo.id, 'full')),
    tx.objectStore('files').put(thumb, fileKey(photo.id, 'thumb')),
    tx.objectStore('photos').put(photo),
    tx.done,
  ]);
  list.update((all) => [...all, photo]);
  notify();
  return photo;
}

/**
 * Reads a photo and writes what `fn` makes of it, in one transaction with its files. `fn` returns
 * the new record, null to remove it and its files, or undefined to leave it as it is. A record that
 * says it has no full (or thumbnail) loses that file too.
 */
async function mutate(
  id: string,
  fn: (current: Photo | undefined) => Photo | null | undefined,
): Promise<Photo | null | undefined> {
  await loadPhotos();
  const tx = (await db()).transaction(['photos', 'files'], 'readwrite');
  const photos = tx.objectStore('photos');
  const files = tx.objectStore('files');
  const current = await photos.get(id);
  let next: Photo | null | undefined;
  try {
    next = fn(current);
  } catch (e) {
    tx.abort();
    await tx.done.catch(() => {});
    throw e;
  }
  if (next === null) {
    await Promise.all([photos.delete(id), files.delete(fileKey(id, 'full')), files.delete(fileKey(id, 'thumb'))]);
  } else if (next !== undefined) {
    await photos.put(next);
    if (!next.hasFull) await files.delete(fileKey(id, 'full'));
    if (!next.hasThumb) await files.delete(fileKey(id, 'thumb'));
  }
  await tx.done;
  if (next === null) list.update((all) => all.filter((x) => x.id !== id));
  else if (next !== undefined) {
    const n = next;
    list.update((all) => (all.some((x) => x.id === id) ? all.map((x) => (x.id === id ? n : x)) : [...all, n]));
  }
  return next;
}

/** A change to sync: stamped, waiting, and the viewer's if it was on no account. */
async function edit(id: string, fn: (p: Photo) => Photo | null): Promise<void> {
  const out = await mutate(id, (p) => {
    if (!p || p.deleted) return undefined;
    if (photoLocked(p, get(viewer))) throw new LockedPhotoError();
    const next = fn(p);
    if (!next) return next;
    const stamped: Photo = { ...next, owner: next.owner ?? get(viewer), updatedAt: now(), pending: true };
    delete stamped.syncError;
    return stamped;
  });
  if (out !== undefined) notify();
}

export async function updatePhoto(id: string, patch: Partial<Pick<Photo, 'description' | 'pin'>>): Promise<void> {
  const clean = { ...patch };
  if (clean.description !== undefined) clean.description = clean.description.slice(0, PHOTO_DESCRIPTION_MAX);
  await edit(id, (p) => ({ ...p, ...clean }));
}

/**
 * A photo the account never had goes at once. One it has becomes a tombstone, its files dropped,
 * until the server confirms.
 */
export async function deletePhoto(id: string): Promise<void> {
  await edit(id, (p) =>
    !p.uploaded ? null : { ...p, deleted: true, description: '', hasFull: false, hasThumb: false },
  );
}

/**
 * Removes a visit's photos from this device, records and files, with no tombstones: the account
 * drops them itself when the visit's untick reaches it.
 */
export async function deletePhotosOfVisit(visitId: string): Promise<void> {
  await loadPhotos();
  for (const p of get(list).filter((x) => x.visitId === visitId)) await mutate(p.id, () => null);
}

/**
 * Moves the photos of one by-hand visit to another of the same place, and queues them to sync: for
 * a place ticked on two phones before either had signal, where the account keeps one visit.
 */
export async function movePhotosToVisit(fromVisitId: string, toVisitId: string): Promise<void> {
  await loadPhotos();
  for (const p of get(list).filter((x) => x.visitId === fromVisitId)) {
    await mutate(p.id, (c) => {
      if (!c) return undefined;
      const next: Photo = { ...c, visitId: toVisitId, pending: !c.deleted || c.pending };
      delete next.syncError;
      delete next.nextTryAt;
      delete next.attempts;
      delete next.held;
      return next;
    });
  }
}

export async function photoBlob(id: string, size: PhotoSize): Promise<Blob | undefined> {
  const f = await (await db()).get('files', fileKey(id, size));
  return f ? new Blob([f.bytes], { type: f.type }) : undefined;
}

/** Keeps a downloaded file, and marks the record as having it. Nothing for a record that's gone. */
export async function putPhotoBlob(id: string, size: PhotoSize, blob: Blob): Promise<void> {
  const stored = await toStored(blob);
  await loadPhotos();
  const tx = (await db()).transaction(['photos', 'files'], 'readwrite');
  const current = await tx.objectStore('photos').get(id);
  if (!current || current.deleted) {
    await tx.done;
    return;
  }
  const next: Photo = { ...current, ...(size === 'full' ? { hasFull: true } : { hasThumb: true }) };
  await Promise.all([tx.objectStore('files').put(stored, fileKey(id, size)), tx.objectStore('photos').put(next)]);
  await tx.done;
  list.update((all) => all.map((x) => (x.id === id ? next : x)));
}

/** Writes a sync result as `fn` makes it of the current record: no stamp, no listeners. */
export async function applyServerPhoto(
  id: string,
  fn: (c: Photo | undefined) => Photo | null | undefined,
): Promise<Photo | undefined> {
  return (await mutate(id, fn)) ?? undefined;
}

/** Closes the database and forgets what was read, as an app restart would. */
export async function resetPhotosForTests(): Promise<void> {
  const p = dbp;
  dbp = null;
  loading = null;
  list.set([]);
  loadedFlag.set(false);
  if (p) {
    try {
      (await p).close();
    } catch {
      /* the open had failed */
    }
  }
}
