import { get, writable, type Readable } from 'svelte/store';
import type { Hike, OwnRoute, Visibility } from '$lib/data/types';
import { getAllOwnRoutes, writeLibrary, type Replacement, type Stored } from '$lib/journal/db';
import { saDate } from '$lib/journal/sa-date';
import { applyServerHike, HIKE_TITLE_MAX, hikes, isLocked, logHike, now, replaceAll, viewer } from '$lib/journal/store';
import type { ParsedTrack } from '$lib/tracks/gpx';
import { measure } from '$lib/tracks/measure';
import type { Points } from './move';
import { followPoints, loadPoints, pointsHere } from './points';

/**
 * The routes to follow kept on this device: lines the hiker means to walk, imported from GPX files, and recordings
 * that are no hike's. Their points are apart (points.ts), under the route's own id.
 */

const records = writable<OwnRoute[]>([]);
/** Every record on the device, in the order they are listed: other accounts' routes and tombstones too. */
export const ownRouteRecords: Readable<OwnRoute[]> = { subscribe: records.subscribe };
const loadedFlag = writable(false);
export const routesLoaded: Readable<boolean> = { subscribe: loadedFlag.subscribe };

const listeners = new Set<() => void>();
/** Called after every change made on this device that should sync. */
export function onRouteWrite(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
export const notifyRouteWrite = (): void => { for (const fn of [...listeners]) fn(); };

/** Changing or deleting a hike or a route saved to an account other than the viewer's (signed out: any account). */
export class LockedLineError extends Error {
  constructor() {
    super('Sign in to change hikes and routes saved to your account.');
    this.name = 'LockedLineError';
  }
}

/** Newest first; those of one file share a time and keep the file's order. */
export const lineOrder = (a: Pick<OwnRoute, 'addedAt' | 'seq'>, b: Pick<OwnRoute, 'addedAt' | 'seq'>): number =>
  b.addedAt - a.addedAt || (a.seq ?? 0) - (b.seq ?? 0);

let loading: Promise<void> | null = null;
/** Reads the routes from the device. Safe to call from every page that shows them. */
export function loadRoutes(): Promise<void> {
  if (loading) return loading;
  const reading = (async () => {
    records.set((await getAllOwnRoutes()).sort(lineOrder));
    loadedFlag.set(true);
  })();
  loading = reading;
  // A failure is not kept: the next to ask reads the device again.
  reading.catch(() => { if (loading === reading) loading = null; });
  return reading;
}

const route = (id: string): OwnRoute | undefined => get(records).find((r) => r.id === id);

/** Has memory follow what is being written, or taken back when that failed: null for a record that goes. */
function follow(id: string, next: OwnRoute | null): void {
  records.update((all) => {
    const others = all.filter((r) => r.id !== id);
    if (!next) return others;
    return others.length === all.length ? [...all, next].sort(lineOrder) : all.map((r) => (r.id === id ? next : r));
  });
}

/**
 * Writes what `fn` makes of a route as it is now, with its points where they change too: null removes it, undefined
 * leaves it. No stamp and no listeners. A route deleted has its points go, unless a hike has them now; `keepPoints`
 * leaves them whatever becomes of it.
 */
export async function applyRoute(
  id: string, fn: (current: OwnRoute | undefined) => OwnRoute | null | undefined, points?: Points, { keepPoints = false } = {}
): Promise<OwnRoute | null | undefined> {
  await loadRoutes();
  const current = route(id);
  const next = fn(current);
  if (next === undefined) return undefined;
  const gone = !keepPoints && (!next || next.deleted) && ![...get(hikes).values()].some((h) => !h.deleted && h.line?.fileId === id);
  const before = get(pointsHere).get(id) ?? null;
  if (points) followPoints(id, points);
  follow(id, next);
  try {
    await writeLibrary({ routes: next ? [next] : [], routesGone: next ? [] : [id], points: points && [points], pointsGone: gone ? [id] : [] });
  } catch (e) {
    // Only our own value is undone: a newer write must survive.
    if (route(id) === (next ?? undefined)) follow(id, current ?? null);
    if (points && get(pointsHere).get(id) === points) followPoints(id, before);
    throw e;
  }
  if (gone) followPoints(id, null);
  return next;
}

/** A change to sync: stamped, waiting, and the viewer's if it was on no account. */
export async function editRoute(id: string, fn: (r: OwnRoute) => OwnRoute | null | undefined, points?: Points): Promise<void> {
  const out = await applyRoute(id, (r) => {
    if (!r || r.deleted) return undefined;
    if (isLocked(r, get(viewer))) throw new LockedLineError();
    const next = fn(r);
    if (!next) return next;
    const stamped: OwnRoute = { ...next, owner: next.owner ?? get(viewer), updatedAt: now(), pending: true };
    delete stamped.syncError;
    return stamped;
  }, points);
  if (out !== undefined) notifyRouteWrite();
}

/** Saves the routes read from one file. */
export async function addRoutes(parsed: ParsedTrack[], source: OwnRoute['source'] = 'imported'): Promise<OwnRoute[]> {
  await loadRoutes();
  const [addedAt, updatedAt, owner] = [Date.now(), now(), get(viewer)];
  const points: Points[] = [];
  const saved = parsed.map((t, seq): OwnRoute => {
    const id = crypto.randomUUID();
    points.push({ id, segments: t.segments, marks: t.marks });
    const { distanceM, ascentM, bbox } = measure(t);
    return { id, name: t.name, source, addedAt, seq, distanceM, ascentM, bbox, visible: true, updatedAt, deleted: false, owner, pending: true, uploaded: false };
  });
  await writeLibrary({ routes: saved, points });
  for (const p of points) followPoints(p.id, p);
  records.update((all) => [...all, ...saved].sort(lineOrder));
  notifyRouteWrite();
  return saved;
}

export async function renameRoute(id: string, name: string): Promise<void> {
  const clean = name.trim();
  if (clean) await editRoute(id, (r) => ({ ...r, name: clean }));
}

/** Whether it is drawn is this device's own: nothing is sent. */
export async function setRouteVisible(id: string, visible: boolean): Promise<void> {
  await applyRoute(id, (r) => (r && r.visible !== visible ? { ...r, visible } : undefined));
}

/** On an account, or on its way there: that must hear of it going. */
const known = (r: OwnRoute): boolean => r.owner !== null || r.uploaded;

/** One that never reached an account goes at once; one that did becomes a tombstone, until the account confirms. */
export const deleteRoute = (id: string): Promise<void> =>
  editRoute(id, (r) => (known(r) ? { ...r, deleted: true, visible: false, needsFile: false, uploaded: false } : null));

/** When a route was walked, for a hike of that day: the file's own times where it is a recording of the day. Of another day they are of another walk. */
export function timesOn(times: { startedAt: number | null; endedAt: number | null }, day: string): { startedAt: string; finishedAt: string } | null {
  const { startedAt, endedAt } = times;
  if (startedAt === null || endedAt === null || saDate(startedAt) !== day) return null;
  return { startedAt: new Date(startedAt).toISOString(), finishedAt: new Date(endedAt).toISOString() };
}

/**
 * What stays of a route whose line a hike has taken: null, or of one the account has, a tombstone that is not sent
 * while the hike has the line. The hike goes up with the route's file, and by that the account takes the route away
 * itself; a tombstone sent first would take the file with it. Should the hike lose the line first, it is sent
 * (pushRoutes in routes-sync.ts).
 */
export function givenUp(r: OwnRoute): OwnRoute | null {
  if (!known(r)) return null;
  const left: OwnRoute = { ...r, deleted: true, visible: false, pending: false, uploaded: false, needsFile: false };
  delete left.syncError;
  delete left.held;
  return left;
}

/**
 * Makes the route a hike with its line and takes it out of the routes, in one transaction (givenUp).
 */
export async function walkedRoute(
  id: string, day: string, visibility: Visibility,
  more: Pick<Parameters<typeof logHike>[0], 'title' | 'description' | 'hideEnds' | 'routeFirst'> = {}
): Promise<Hike> {
  await Promise.all([loadRoutes(), loadPoints()]);
  const r = route(id);
  if (!r || r.deleted) throw new Error(`No route ${id}.`);
  if (isLocked(r, get(viewer))) throw new LockedLineError();
  const { startedAt, endedAt, movingS } = measure(get(pointsHere).get(id) ?? { segments: [] });
  const left = givenUp(r);
  const saving = logHike({
    routeId: null, date: day, notes: '', title: (more.title ?? r.name).slice(0, HIKE_TITLE_MAX), ...timesOn({ startedAt, endedAt }, day), visibility,
    description: more.description, hideEnds: more.hideEnds, routeFirst: more.routeFirst
  }, {
    fields: {
      line: {
        fileId: id, source: r.source, startedAt, endedAt, bbox: r.bbox, heightsFrom: r.heightsFrom, terrain: r.terrain,
        uploaded: r.uploaded, ...(r.uploaded ? { untaken: true as const } : {}), needsFile: r.needsFile, nextTryAt: r.nextTryAt, attempts: r.attempts
      },
      distanceM: r.distanceM, ascentM: r.ascentM, movingS,
      measuredOn: r.measuredOn, visible: r.visible
    },
    routes: left ? [left] : [], routesGone: left ? [] : [id]
  });
  // In memory at the same moment as the hike: the line is always somebody's, and never two's.
  follow(id, left);
  try {
    return await saving;
  } catch (e) {
    follow(id, r);
    throw e;
  }
}

/**
 * Writes a hike as the account has it (applyServerHike). A route here with its line's file was walked, on this phone
 * or another: the hike has the line, and the route goes in the same transaction. The routes must have been read.
 * No points go, whatever became of the hike's line: those nothing here uses go once the sync has read all the account has to say.
 */
export async function applyAccountHike(h: Hike): Promise<void> {
  const r = h.deleted || !h.line ? undefined : route(h.line.fileId);
  if (!r || r.deleted) return applyServerHike(h, { keepPoints: true });
  const left = givenUp(r);
  const saving = applyServerHike(h, { routes: left ? [left] : [], routesGone: left ? [] : [r.id] });
  follow(r.id, left);
  try {
    await saving;
  } catch (e) {
    follow(r.id, r);
    throw e;
  }
}

/** Puts what `make` makes of all that is on the device in its place (replaceAll), the routes it adds or takes away with it. */
export async function replaceLibrary(make: (stored: Stored) => Replacement): Promise<void> {
  await loadRoutes();
  const { routes = [], routesGone = [] } = await replaceAll(make);
  for (const r of routes) follow(r.id, r);
  for (const id of routesGone) follow(id, null);
  if (routes.length) notifyRouteWrite();
}

export function resetRoutesForTests(): void {
  loading = null;
  records.set([]);
  loadedFlag.set(false);
}
