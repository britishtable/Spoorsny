import { writable, type Readable } from 'svelte/store';
import type { Hike, OwnRoute } from '$lib/data/types';
import { reportError } from '$lib/errors/report';
import { getMeta, moveTransaction, waitForMove } from '$lib/journal/db';
import { hikesWithPhotos } from '$lib/photos/store';
import { readTracks } from '$lib/tracks/old-tracks';
import type { SavedTrack } from '$lib/tracks/store';
import { moveOf, type OldHike } from './move';

/**
 * The move on this phone: fills the new stores (walks, ownRoutes and points in journal/db.ts) once from the old
 * ones, by moveOf, and counts what was written before it says so. The old stores are only read.
 */

export type MoveState = 'unknown' | 'done' | 'failed';
/** Meta key holding `{ version: 1, at }` once the check has passed. */
export const MOVED_KEY = 'libraryMoved';

const state = writable<MoveState>('unknown');
export const moveState: Readable<MoveState> = { subscribe: state.subscribe };

/** How many points; null for no record of any. */
const count = (of: Pick<SavedTrack, 'segments'> | undefined): number | null =>
  of ? of.segments.reduce((n, s) => n + s.length, 0) : null;

/**
 * What is wrong with the new records beside the old, or null: every hike is there, live or deleted as it was, and
 * every line is one hike's or one route's. In words with no name or id in them, as they are reported.
 */
function wrongWith(hikes: OldHike[], tracks: SavedTrack[], walks: Hike[], routes: OwnRoute[]): string | null {
  const walk = new Map(walks.map((w) => [w.id, w]));
  const old = new Set(hikes.map((h) => h.id));
  const track = new Map(tracks.map((t) => [t.id, t]));
  // The line an old hike had: the one it points at or, its link lost, the recording with its own id.
  const had = (h: OldHike): string => h.trackId ?? h.id;
  // The only live hike the move deletes: one made for a recording that another live hike points at.
  const twin = (h: OldHike) => h.trackId === h.id && hikes.some((o) => o !== h && !o.deleted && o.trackId === h.id);
  for (const h of hikes) {
    const w = walk.get(h.id);
    if (!w) return 'a hike is missing';
    if (w.deleted !== h.deleted && (h.deleted || !twin(h))) return 'a hike is deleted that was not, or the other way';
    if (w.line && w.line.fileId !== had(h)) return 'a hike has the line of another';
  }
  for (const w of walks) {
    if (old.has(w.id)) continue;
    const t = track.get(w.id);
    if (!t || t.deleted !== w.deleted || (!w.deleted && w.line?.fileId !== w.id)) return 'a hike was made for no recording';
  }

  // Of the live hikes that had a line, one has it still.
  const claims = new Map<string, boolean>();
  for (const h of hikes) {
    const t = h.deleted ? undefined : track.get(had(h));
    if (!t || t.deleted || (h.trackId === null && t.source !== 'recorded')) continue;
    claims.set(t.id, claims.get(t.id) || walk.get(h.id)?.line?.fileId === t.id);
  }
  if ([...claims.values()].includes(false)) return 'a hike has lost its line';

  const lines = [
    ...walks.flatMap((w) => (w.line ? [{ id: w.line.fileId, needsFile: w.line.needsFile }] : [])),
    ...routes.filter((r) => !r.deleted)
  ];
  const line = new Map(lines.map((l) => [l.id, l]));
  if (line.size !== lines.length) return 'a line is there twice';
  const live = tracks.filter((t) => !t.deleted);
  if (line.size !== live.length) return `there are ${line.size} lines for ${live.length}`;
  for (const t of live) {
    const l = line.get(t.id);
    if (!l) return 'a line is missing';
    if (!l.needsFile !== !t.needsFile) return 'a line does not say whether its points are here';
  }
  const gone = new Set(routes.filter((r) => r.deleted).map((r) => r.id));
  if (tracks.some((t) => t.deleted && !gone.has(t.id))) return 'a deleted line is missing';
  return null;
}

/** Makes the move in one transaction, the note that it is done with it; throws, with nothing written, when it cannot or the check fails. */
async function move(): Promise<void> {
  // Before the transaction, which would end while it waited for another database.
  const [tracks, withPhotos] = await Promise.all([readTracks(), hikesWithPhotos()]);
  const tx = await moveTransaction();
  // An abort is told by what is thrown below.
  tx.done.catch(() => {});
  const [walks, ownRoutes, points, meta] = [tx.objectStore('walks'), tx.objectStore('ownRoutes'), tx.objectStore('points'), tx.objectStore('meta')];
  try {
    // Another tab has done it meanwhile.
    if (await meta.get(MOVED_KEY)) return;
    // The deleted ones too: the phone keeps the ids of deleted hikes nowhere else.
    const hikes = await tx.objectStore('hikes').getAll();
    const moved = moveOf(hikes, tracks, new Set(), withPhotos);

    for (const store of [walks, ownRoutes, points]) await store.clear();
    for (const h of moved.hikes) await walks.put(h);
    for (const r of moved.routes) await ownRoutes.put(r);
    for (const p of moved.points) await points.put(p);

    const [writtenWalks, writtenRoutes] = [await walks.getAll(), await ownRoutes.getAll()];
    let wrong = wrongWith(hikes, tracks, writtenWalks, writtenRoutes);
    if (writtenWalks.length !== moved.hikes.length) wrong ??= `${writtenWalks.length} hikes were written of ${moved.hikes.length}`;
    if (writtenRoutes.length !== moved.routes.length) wrong ??= `${writtenRoutes.length} routes were written of ${moved.routes.length}`;
    // One at a time: together they are most of what the phone holds.
    for (const t of tracks) {
      if (wrong) break;
      const kept = count(await points.get(t.id));
      const due = t.deleted || (t.needsFile && !count(t)) ? null : count(t);
      if (kept !== due) wrong = `a line has ${kept ?? 'no'} points of ${due ?? 'none'}`;
    }
    if (wrong) throw new Error(`The move to one record failed its check: ${wrong}`);
    await meta.put({ version: 1, at: new Date().toISOString() }, MOVED_KEY);
  } catch (e) {
    try { tx.abort(); } catch { /* already over */ }
    throw e;
  }
  await tx.done;
}

/** After a move that failed: clears the new stores of whatever was there before. True, and nothing cleared, when another tab has made it meanwhile. */
async function emptyUnlessMoved(): Promise<boolean> {
  const tx = await moveTransaction();
  const moved = (await tx.objectStore('meta').get(MOVED_KEY)) !== undefined;
  if (!moved) for (const name of ['walks', 'ownRoutes', 'points'] as const) await tx.objectStore(name).clear();
  await tx.done;
  return moved;
}

let reported = false;
async function run(): Promise<MoveState> {
  try {
    if (!(await getMeta(MOVED_KEY))) await move();
    return 'done';
  } catch (e) {
    if (await emptyUnlessMoved().catch(() => false)) return 'done';
    // Once for each start of the app, however often it is tried.
    if (!reported) reportError(e);
    reported = true;
    return 'failed';
  }
}

let running: Promise<MoveState> | null = null;
/**
 * Runs the move if it has not been done. Safe to call again; never throws. Not where pages are built: there is no device
 * there, and what was said of the move would be in every page built after it.
 */
export function moveStores(): Promise<MoveState> {
  if (typeof window === 'undefined') return Promise.resolve('unknown');
  return (running ??= run().then((s) => {
    running = null;
    state.set(s);
    return s;
  }));
}

/** The hikes and lines cannot be written, nor read as they are now: the move has not been made. */
export class NotMovedError extends Error {
  constructor() {
    super('The update of the hikes on this device could not be finished.');
    this.name = 'NotMovedError';
  }
}

let now: MoveState = 'unknown';
state.subscribe((s) => { now = s; });
// Whatever asks first starts it: a page may be up before the app's own start (library/start.ts) has begun. One
// that failed is tried again only when the hiker asks.
waitForMove(() => {
  if (now === 'done') return null;
  const made = now === 'failed' ? (running ?? Promise.resolve(now)) : moveStores();
  return made.then((s) => { if (s !== 'done') throw new NotMovedError(); });
});

export function resetMoveForTests(): void {
  running = null;
  reported = false;
  state.set('unknown');
}
