import { derived, get, writable, type Readable, type Writable } from 'svelte/store';
import {
  REVIEW_NOTE_MAX, REVIEW_SAFETY_NOTE_MAX,
  type Hike, type JournalPlan, type OwnRoute, type Review, type RouteNotes, type Visibility
} from '../data/types';
import type { MeasuredSummary } from '../hike/summary';
import { withSummary } from '../library/figures';
import type { Points } from '../library/move';
import { followPoints, pointsHere } from '../library/points';
import type { TakenLine } from '../tracks/measure';
import { samePart } from '../tracks/part';
import { beforeWrite, getAllHikes, getAllRouteNotes, putRouteNotes, replaceAllData, writeLibrary, type Replacement, type Stored } from './db';
import { currentRouteId } from '../data/former-ids';
import { deviceWord } from '../native/device-word';
import { saDate } from './sa-date';

export const hikes = writable<Map<string, Hike>>(new Map());
export const routeNotes = writable<Map<string, RouteNotes>>(new Map());
/** True once the hikes have been read from the device: until then, a hike not found may yet be. */
export const journalLoaded = writable(false);
/** They have never been read, and the last try failed: there is nothing to wait for, and nothing is known of what is there. */
export const journalUnreadable = writable(false);
export const HIKES_UNREADABLE = "The hikes here couldn't be read. Close Spoorsny and open it again.";
/** The signed-in user id. Set by the account flow; null when signed out. */
export const viewer = writable<string | null>(null);
/**
 * Who a new hike is shared with: the account's default, FRIENDS when signed out or not yet
 * known. Set by the account flow (see defaultHikeVisibility in session.ts).
 */
export const newHikeVisibility = writable<Visibility>('FRIENDS');

export class ActiveHikeError extends Error {
  constructor() {
    super('A hike is already in progress.');
    this.name = 'ActiveHikeError';
  }
}

/** A review was refused: the hike is in progress or dated in the future. */
export class ReviewNotAllowedError extends Error {
  constructor() {
    super('A hike can be reviewed once it has ended and is not dated in the future.');
    this.name = 'ReviewNotAllowedError';
  }
}

/** A review the server would refuse; carries the reason. */
export class InvalidReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidReviewError';
  }
}

/** Editing or deleting a hike saved to an account other than the viewer's (signed out: any account). */
export class LockedHikeError extends Error {
  constructor() {
    super('Sign in to change hikes saved to your account.');
    this.name = 'LockedHikeError';
  }
}

/** Signed out, a hike or a route saved to an account is read-only: anyone may be holding the phone. */
export function isLocked(h: Pick<Hike, 'owner'>, viewer: string | null): boolean {
  return h.owner !== null && h.owner !== viewer;
}

let clock: () => string = () => new Date().toISOString();
export function now(): string { return clock(); }
export function setClockForTests(fn: (() => string) | null): void {
  clock = fn ?? (() => new Date().toISOString());
}

const listeners = new Set<() => void>();
export function onLocalWrite(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
/** Tells those that send the hikes that one has changed. */
export function notifyLocalWrite(): void {
  for (const fn of [...listeners]) fn();
}

function updateMap<T>(store: Writable<Map<string, T>>, fn: (m: Map<string, T>) => void): void {
  store.update((m) => { const next = new Map(m); fn(next); return next; });
}

/** A day as YYYY-MM-DD in local time; today by default. The one date formatter. */
export function localDate(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Who a hike is shared with, as the forms say it. */
export const SHARE_WITH: Record<Visibility, string> = { PRIVATE: 'Just me', FRIENDS: 'Friends', PUBLIC: 'Everyone' };

/** Logged by hand: no start and no finish time. */
export const byHand = (h: Pick<Hike, 'startedAt' | 'finishedAt'>): boolean => h.startedAt === null && h.finishedAt === null;

/** Who a hike is really shared with: one logged by hand is its owner's alone until they have chosen (`shareConfirmed`). */
export function visibilityOf(h: Pick<Hike, 'startedAt' | 'finishedAt' | 'visibility' | 'shareConfirmed'>): Visibility {
  return byHand(h) && !h.shareConfirmed ? 'PRIVATE' : h.visibility;
}

export const HIKE_TITLE_MAX = 120;
export const HIKE_DESCRIPTION_MAX = 5000;

/** The name a hike with no route goes by: its own title, else "Untitled hike". */
export function ownTitle(h: Hike): string {
  return h.title.trim() || 'Untitled hike';
}

/** What a hike is called where its route's name is not known: its own title, else what there is to say. */
export const hikeName = (h: Hike): string => (h.routeId !== null && !h.title.trim() ? 'Hike' : ownTitle(h));

/** The account may not have the hike yet, so what is said of it waits: it has still to be sent, or was refused. Its line has no say in it. */
export const notOnAccount = (h: Hike | undefined): boolean => h !== undefined && (h.pending || h.syncError !== undefined);

/** Why the hike, or the file of its line, could not sync, in the account's words. */
export const syncProblem = (h: Hike): string | undefined => h.syncError ?? h.line?.refused;

/** On the website "devices", in the Android app "phones" (deviceWord). */
const NOT_TAKEN: Record<NonNullable<Hike['notTaken']>, (devices: string) => string> = {
  deletion: (devices) => `This hike wasn't deleted, because another of your ${devices} has given it a line since: deleting it again deletes both.`,
  sharing: (devices) => `This hike wasn't shared, because another of your ${devices} has given it a line since: sharing it again shows its line too.`,
  line: (devices) => `This hike's line wasn't sent, because the hike has been shared from another of your ${devices} since: sharing it again shows its line too.`
};
/** Its line is held back still, whatever else of the hike is changed: the hiker is told for as long as it is. */
const stillHeld = (h: Hike): boolean => h.notTaken === 'line' && h.line?.held === 'shared';
/** Why something the hiker asked for was not done, until they have read it or change the hike. */
export const notTakenWords = (h: Hike): string | undefined => h.notTaken && NOT_TAKEN[h.notTaken](`${deviceWord()}s`);

/** Made for a recording, which another hike may have by now: nothing put on it here is to go with it before that is known (library/join.ts). */
export const mayBeJoined = (h: Hike | undefined): boolean =>
  h !== undefined && (h.left !== undefined || (!h.deleted && (h.line?.fileId === h.id || h.lineKnown === true)));

/** May this hike be reviewed: live, not in progress, not dated after `today` (YYYY-MM-DD): the day in South Africa (saDate), which is what the account goes by. */
export function canReview(h: Pick<Hike, 'deleted' | 'startedAt' | 'finishedAt' | 'date'>, today: string): boolean {
  if (h.deleted) return false;
  if (h.startedAt !== null && h.finishedAt === null) return false;
  return h.date === null || h.date <= today;
}

/** Why the server would refuse this review, or null. The one definition of a valid review's shape. */
export function reviewProblem(r: Review): string | null {
  const answered = r.difficulty !== undefined || r.enjoyment !== undefined || r.safety !== undefined ||
    r.navigation !== undefined || r.water !== undefined;
  if (!answered && (r.note === undefined || r.note.trim() === '')) return 'Answer at least one question or write a note.';
  if (r.safetyNote !== undefined && r.safety === undefined) return 'A safety note needs a safety answer.';
  if (r.enjoyment !== undefined && (!Number.isInteger(r.enjoyment) || r.enjoyment < 1 || r.enjoyment > 5)) {
    return 'Enjoyment is 1 to 5.';
  }
  if (r.note !== undefined && r.note.length > REVIEW_NOTE_MAX) return `The note is over ${REVIEW_NOTE_MAX} characters.`;
  if (r.safetyNote !== undefined && r.safetyNote.length > REVIEW_SAFETY_NOTE_MAX) {
    return `The safety note is over ${REVIEW_SAFETY_NOTE_MAX} characters.`;
  }
  return null;
}

// ---- derived ----

export const visibleHikes: Readable<Hike[]> = derived([hikes, viewer], ([$h, $v]) =>
  [...$h.values()].filter((h) => !h.deleted && !h.joinedTo && ($v === null || h.owner === null || h.owner === $v))
);

/** A hike started and not yet finished. */
const inProgress = (h: Hike) => h.startedAt !== null && h.finishedAt === null;

/**
 * The hikes walked: not one still in progress, nor one logged for a day still to come in South Africa, whose day
 * a hike is dated by. One with a finish time was walked, whatever its date.
 */
export const walkedHikes: Readable<Hike[]> = derived(visibleHikes, ($v) => {
  const today = saDate(Date.now());
  return $v.filter((h) => h.finishedAt !== null || (!inProgress(h) && (h.date === null || h.date <= today)));
});

// A hike saved on a retired route id counts for the route that took its place (former-ids.ts).
export const doneRouteIds: Readable<Set<string>> = derived(walkedHikes, ($w) =>
  new Set($w.flatMap((h) => (h.routeId === null ? [] : [currentRouteId(h.routeId)])))
);

/** After this long without finishing, the banner asks whether the hike is still going. */
export const FORGOTTEN_AFTER_MS = 14 * 3600_000;

/**
 * Whether an unfinished hike looks forgotten: started over 14 h ago (or the hiker last said
 * "I'm still on it" over 14 h ago). It is only ever asked about, never ended by itself, so a
 * multi-day hike is never cut short.
 */
export function isForgotten(h: Hike, nowIso: string, stillOnAt: string | null): boolean {
  if (!inProgress(h)) return false;
  const since = Math.max(Date.parse(h.startedAt!), stillOnAt ? Date.parse(stillOnAt) : 0);
  return Date.parse(nowIso) - since > FORGOTTEN_AFTER_MS;
}

/** The route notes the viewer may see: this phone's own, and their account's, never another account's. */
export const visibleRouteNotes: Readable<Map<string, RouteNotes>> = derived([routeNotes, viewer], ([$n, $v]) =>
  new Map([...$n].filter(([, n]) => n.owner == null || n.owner === $v))
);

export const activeHike: Readable<Hike | null> = derived(
  visibleHikes, ($v) => $v.find((h) => h.startedAt !== null && h.finishedAt === null) ?? null
);

export function hikesForRoute(routeId: string): Readable<Hike[]> {
  return derived(visibleHikes, ($v) =>
    $v.filter((h) => h.routeId !== null && currentRouteId(h.routeId) === routeId).sort((a, b) => {
      if (a.date !== b.date) {
        if (a.date === null) return 1;
        if (b.date === null) return -1;
        return a.date < b.date ? 1 : -1;
      }
      return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
    })
  );
}

// ---- persistence ----

/**
 * Plans by the route they are for now: one saved on a retired id is the plan of the route that took
 * its place, unless that route has its own.
 */
export function notesByRoute(list: RouteNotes[]): Map<string, RouteNotes> {
  const m = new Map<string, RouteNotes>();
  for (const n of list) {
    // Notes from a build before route-note sync carry no pending flag: they were never sent, so
    // they wait to upload, and the newer of them and the account's copy wins (sync/notes.ts).
    const x = n.pending === undefined ? { ...n, pending: true } : n;
    const id = currentRouteId(x.routeId);
    if (id === x.routeId || !m.has(id)) m.set(id, id === x.routeId ? x : { ...x, routeId: id });
  }
  return m;
}

/**
 * What was read or written, with what memory has changed since it was as in `before`: that is newer, and on its way to
 * the device or there. `onDevice` says that it was there already, and so is in `read`.
 */
function withChanges<T>(read: Map<string, T>, before: Map<string, T>, memory: Map<string, T>, onDevice: (id: string, v: T) => boolean = () => false): Map<string, T> {
  const next = new Map(read);
  for (const [id, v] of memory) if (before.get(id) !== v && !onDevice(id, v)) next.set(id, v);
  return next;
}
/** How often all has been replaced: what was read before that is of no use. */
let replaced = 0;

/**
 * Reads the hikes and the notes into memory. Waits for the hikes to have been given their lines (library/move-stores.ts);
 * where that could not be, there are none to read, and it is no failure. They are then not said to be loaded:
 * nothing is known of them, and the pages say why (MoveFailed.svelte). Nor are they where reading them fails.
 */
export async function hydrate(): Promise<void> {
  let moved = true;
  try {
    for (let read = -1; read !== replaced;) {
      read = replaced;
      const [hikesBefore, notesBefore] = [get(hikes), get(routeNotes)];
      const [, n] = await Promise.all([Promise.resolve(beforeWrite()).catch(() => { moved = false; }), getAllRouteNotes()]);
      const h = moved ? await getAllHikes() : [];
      if (read !== replaced) continue;
      routeNotes.update((now) => withChanges(notesByRoute(n), notesBefore, now));
      if (moved) hikes.update((now) => withChanges(new Map(h.map((x) => [x.id, x])), hikesBefore, now));
    }
  } catch (e) {
    if (moved && !get(journalLoaded)) journalUnreadable.set(true);
    throw e;
  }
  if (!moved) return;
  journalUnreadable.set(false);
  journalLoaded.set(true);
}

/**
 * The hikes and notes are these from now on, or those made of what is on the device (replaceAllData). `routes` and
 * `points` are added (library/routes.ts has its own memory of the routes), and the lines of hikes that are gone or have none now go.
 */
export async function replaceAll(to: Replacement | ((stored: Stored) => Replacement)): Promise<Replacement> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const [hikesBefore, notesBefore] = [get(hikes), get(routeNotes)];
  let was: Stored | undefined;
  const d = await replaceAllData((stored) => {
    was = stored;
    return typeof to === 'function' ? to(stored) : to;
  });
  replaced++;
  for (const id of d.pointsGone) followPoints(id, null);
  for (const p of d.points ?? []) followPoints(p.id, p);
  // A change made meanwhile that was not on the device to be replaced is written after this.
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const [hikesWere, notesWere] = [new Map(was!.hikes.map((x) => [x.id, x])), notesByRoute(was!.routeNotes)];
  hikes.update((now) => withChanges(new Map(d.hikes.map((x) => [x.id, x])), hikesBefore, now, (id, h) => same(h, hikesWere.get(id))));
  routeNotes.update((now) => withChanges(notesByRoute(d.routeNotes), notesBefore, now, (id, n) => same(n, notesWere.get(id))));
  // An import is a local write: imported pending hikes should sync too.
  notifyLocalWrite();
  return d;
}

/** What is written with a hike, in one transaction. Points that go are of a line it no longer has. */
type With = Omit<TakenLine, 'fields'> & {
  pointsGone?: string;
  /** The points of a hike deleted stay: another hike may be about to have its line (sync/sync.ts). */
  keepPoints?: true;
};

/** Optimistic write of one hike; rolls back only if this call's value is still current. A deleted hike's points go with it. */
async function writeHike(hike: Hike, w: With = {}): Promise<void> {
  const previous = get(hikes).get(hike.id);
  // Given a line, it has that one's marks or none: those left by one before are not to come back when this goes.
  if (hike.line && (hike.leftPart || hike.lineKnown || hike.joinedTo)) {
    hike = { ...hike };
    for (const k of ['leftPart', 'lineKnown', 'joinedTo'] as const) delete hike[k];
  } else if (!hike.line && !hike.lineKnown && (previous?.line || previous?.lineKnown)) hike = { ...hike, lineKnown: true };
  const left = w.pointsGone ?? (hike.deleted && !w.keepPoints ? previous?.line?.fileId : undefined);
  // The same walk may be here as two hikes until the account says which has the line.
  const gone = [...get(hikes).values()].some((h) => h.id !== hike.id && !h.deleted && h.line?.fileId === left) ? undefined : left;
  // Update the store first so the UI and a reload in between agree; its points before it, or it would look like one without.
  const before = w.points ? (get(pointsHere).get(w.points.id) ?? null) : null;
  if (w.points) followPoints(w.points.id, w.points);
  updateMap(hikes, (m) => m.set(hike.id, hike));
  try {
    await writeLibrary({
      hikes: [hike], routes: w.routes, routesGone: w.routesGone, points: w.points && [w.points], pointsGone: gone === undefined ? [] : [gone]
    });
  } catch (err) {
    // Only undo our own value: a newer overlapping write must survive.
    updateMap(hikes, (m) => {
      if (m.get(hike.id) !== hike) return;
      if (previous) m.set(hike.id, previous);
      else m.delete(hike.id);
    });
    if (w.points && get(pointsHere).get(w.points.id) === w.points) followPoints(w.points.id, before);
    throw err;
  }
  if (gone !== undefined) followPoints(gone, null);
}

/** A change of the hiker's: stamped, waiting to be sent, and told to those that send it. */
async function localWriteHike(hike: Hike, w?: With): Promise<Hike> {
  // Written while signed in: the hike is the viewer's now, so it can never upload to the next account.
  const owner = hike.owner ?? get(viewer);
  const stamped: Hike = { ...hike, owner, updatedAt: now(), pending: true };
  delete stamped.syncError;
  delete stamped.nextTryAt;
  if (!stillHeld(stamped)) delete stamped.notTaken;
  // As the server has it: hidden ends are shown only when the hiker chose that, never by an old copy.
  const stored = get(hikes).get(hike.id);
  if (stored?.hideEnds && !stamped.showEndsChosen) stamped.hideEnds = true;
  if (stamped.hideEnds) {
    delete stamped.showEndsChosen;
    if (stored && !stored.hideEnds) stamped.hideEndsChosen = true;
  } else delete stamped.hideEndsChosen;
  await writeHike(stamped, w);
  notifyLocalWrite();
  return stamped;
}

function requireHike(id: string): Hike {
  const h = get(hikes).get(id);
  if (!h) throw new Error(`No hike ${id}.`);
  return h;
}

function requireEditable(id: string): Hike {
  const h = requireHike(id);
  if (isLocked(h, get(viewer))) throw new LockedHikeError();
  return h;
}

// ---- actions ----
// Each waits for the move (beforeWrite) before it looks at the hikes: what is written before that would be lost to it.
// Once the move is made there is no wait, and memory is changed before anything else can run.

/** A hike with nothing said of it yet, and no line. */
const blank = (id: string): Hike => ({
  id, routeId: null, title: '', description: '',
  // Off unless the hiker turns it on, where the hike is saved or edited.
  hideEnds: false, date: null, notes: '', visibility: get(newHikeVisibility), notesVisibility: 'PRIVATE',
  line: null, distanceM: null, ascentM: null, movingS: null, visible: false,
  startedAt: null, finishedAt: null, updatedAt: now(), deleted: false, owner: get(viewer), pending: true
});

/** Saves a hike done, with its line in the same write where it has one. `id` is for a caller that must know it first. */
export async function logHike(input: {
  id?: string;
  routeId: string | null; date: string | null; notes: string;
  title?: string; description?: string; hideEnds?: boolean;
  visibility?: Visibility; plan?: JournalPlan;
  /** ISO instants, for a hike made from a recording: when its first and last points were taken. */
  startedAt?: string | null; finishedAt?: string | null;
  routeFirst?: boolean;
}, line?: TakenLine): Promise<Hike> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const { id = crypto.randomUUID(), ...said } = input;
  const hike: Hike = {
    ...blank(id), routeId: said.routeId, title: said.title ?? '', description: said.description ?? '', hideEnds: said.hideEnds ?? false,
    date: said.date, notes: said.notes, startedAt: said.startedAt ?? null, finishedAt: said.finishedAt ?? null, ...line?.fields
  };
  // The form it comes from says who will see it.
  if (said.visibility !== undefined) Object.assign(hike, { visibility: said.visibility, shareConfirmed: true });
  if (said.routeFirst !== undefined) hike.routeFirst = said.routeFirst;
  if (said.plan) hike.plan = said.plan;
  return localWriteHike(hike, line);
}

/** A line that was held back as its hike was shared on another phone (HikeLine.held), held back no more. */
function released(line: Hike['line']): Hike['line'] {
  if (line?.held !== 'shared') return line;
  const { held: _h, nextTryAt: _n, attempts: _a, ...rest } = line;
  return rest;
}

/**
 * "Share its line": the line held back from a hike that is shared goes to those the hike is shared with, as the hiker
 * who has it before them says. Nothing else releases it while the hike is shared. Of a hike that is the hiker's alone
 * there is nobody to share it with: nothing is changed.
 */
export async function shareHeldLine(id: string): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireEditable(id);
  const visibility = visibilityOf(h);
  if (h.line?.held !== 'shared' || visibility === 'PRIVATE') return;
  await localWriteHike({ ...h, visibility, shareConfirmed: true, line: released(h.line) });
}

/**
 * Changes a hike. Giving `visibility` is the hiker choosing who sees it: leave it out when they did not. Hidden ends
 * are shown only with `showEndsChosen`, the hiker's own doing. `line` is one the hike takes in the same write.
 */
export async function updateHike(
  id: string,
  patch: Partial<Pick<Hike, 'date' | 'notes' | 'visibility' | 'plan' | 'title' | 'description' | 'hideEnds' | 'showEndsChosen' | 'startedAt' | 'finishedAt' | 'routeFirst'>>,
  line?: TakenLine
): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const was = requireEditable(id);
  const next: Hike = { ...was, ...patch, ...line?.fields };
  if (patch.visibility !== undefined) next.shareConfirmed = true;
  // The hiker's alone, and shared here by someone who has its line before them: it goes with the hike now. Shared
  // already, and with others now: they were not asked about the line, which waits for "Share its line" (shareHeldLine).
  if (patch.visibility !== undefined && patch.visibility !== 'PRIVATE' && visibilityOf(was) === 'PRIVATE') next.line = released(next.line);
  // Never drop a review silently: refuse the edit that would make the server refuse it.
  if (next.review && !canReview(next, saDate(Date.now()))) throw new ReviewNotAllowedError();
  await localWriteHike(next, line);
}

/**
 * Changes which part of its recording a hike is, with all that goes with that (hike/move-part.ts). It is sent, but the
 * hike is no later for it: the marks have a time of their own (`movedAt`), and a title changed on another phone before
 * them is not to be lost to them.
 */
export async function takePart(
  id: string, fields: Pick<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'startedAt' | 'finishedAt' | 'summary'>
): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireEditable(id);
  const next: Hike = { ...h, ...fields, owner: h.owner ?? get(viewer), pending: true };
  // What the account refused, or was sent to put right, was of the other part.
  for (const k of ['syncError', 'nextTryAt', 'attempts', 'repairSent'] as const) delete next[k];
  if (!stillHeld(next)) delete next.notTaken;
  await writeHike(next);
  notifyLocalWrite();
}

/** A hike deleted for good, scrubbed as on the server: only the route and visibility stay. */
export function scrubbed(h: Hike): Hike {
  const next: Hike = {
    ...h, deleted: true, notes: '', title: '', description: '', date: null, startedAt: null, finishedAt: null,
    line: null, distanceM: null, ascentM: null, movingS: null, visible: false
  };
  for (const k of ['plan', 'review', 'summary', 'routeFirst', 'measuredOn', 'repairSent', 'lineRemoved', 'removedFile', 'leftPart', 'notTaken', 'joinedTo', 'left'] as const) delete next[k];
  if (h.line) next.lineKnown = true;
  return next;
}

/** The hiker has read why something was not done. No change of the hike's: nothing is sent. Not for a line that is held back: that is said for as long as it is. */
export async function readNotTaken(id: string): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const hike = requireHike(id);
  const { notTaken, ...rest } = hike;
  if (notTaken && !stillHeld(hike)) await writeHike(rest);
}

/** Deletes a hike and its line. */
export async function deleteHike(id: string): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  await localWriteHike(scrubbed(requireEditable(id)));
}

/**
 * Takes the line away from a hike and leaves the rest: it keeps the figures and the time it shows, measured on nothing
 * now, and nothing that is drawn of the line.
 */
export async function removeLine(id: string): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireEditable(id);
  if (!h.line) return;
  const next: Hike = { ...h, line: null, lineRemoved: true, removedFile: h.line.fileId, visible: false };
  delete next.measuredOn;
  delete next.repairSent;
  if (h.summary) {
    const { part, ...summary } = h.summary;
    // Of another part than the hike was, a place passed may have been outside it.
    next.summary = { ...summary, shape: [], profile: null, passed: samePart(part, h.line.part) ? summary.passed : [] };
  }
  await localWriteHike(next, { pointsGone: h.line.fileId });
}

/** Puts the hike's line on this device's map or takes it off. No change of the hike's: nothing is sent. */
export async function setHikeVisible(id: string, visible: boolean): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireHike(id);
  if (h.visible !== visible) await writeHike({ ...h, visible });
}

/** Saves (or, with null, removes) the hike's review. */
export async function setReview(hikeId: string, review: Review | null): Promise<Hike> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireEditable(hikeId);
  if (review !== null) {
    if (!canReview(h, saDate(Date.now()))) throw new ReviewNotAllowedError();
    const problem = reviewProblem(review);
    if (problem) throw new InvalidReviewError(problem);
  }
  const next: Hike = { ...h };
  if (review) next.review = review;
  else delete next.review;
  return localWriteHike(next);
}

/**
 * Keeps what the hike came to with it; the figures in it are the hike's where they are measured as well as its own. Like finishing, which it goes with, this works on an
 * account's hike signed out. A deleted hike stays scrubbed.
 */
export async function setSummary(hikeId: string, summary: MeasuredSummary): Promise<Hike> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const h = requireHike(hikeId);
  return h.deleted ? h : localWriteHike(withSummary(h, summary));
}

/**
 * Starts a hike on the route. With one still open this refuses: that one is finished first, and who sees it
 * asked. A hike with no route needs a `title`.
 */
export async function startHike(
  routeId: string | null, plan?: JournalPlan, opts?: { title?: string }
): Promise<Hike> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  if (get(activeHike)) throw new ActiveHikeError();
  // Nobody else is shown a hike under way; finishing it asks who will be.
  const hike: Hike = { ...blank(crypto.randomUUID()), routeId, title: opts?.title ?? '', date: saDate(Date.parse(now())), startedAt: now() };
  if (plan) hike.plan = plan;
  return localWriteHike(hike);
}

/** What the hiker answers when a hike ends. */
export interface Finish {
  /** Who sees it. */
  visibility: Visibility;
  /** When it really ended (an ISO instant), if not now. */
  at?: string;
  /** The hike's map comes before its photos for others. Left out when it was not asked. */
  routeFirst?: boolean;
  /** Others don't see where its line starts and ends. Left out when it was not asked: it stays as it is. */
  hideEnds?: boolean;
  /** They turned hiding them off: without it, hidden ends stay hidden. */
  showEndsChosen?: true;
}

/** Finishes a hike as answered, in one write: it is never finished and shared as anything else. */
export async function finishHike(id: string, { visibility, at, routeFirst, hideEnds, showEndsChosen }: Finish): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  await localWriteHike({
    ...requireHike(id), finishedAt: at ?? now(), visibility, shareConfirmed: true, ...(routeFirst === undefined ? {} : { routeFirst }),
    ...(hideEnds === undefined ? {} : { hideEnds }), ...(showEndsChosen ? { showEndsChosen } : {})
  });
}

export async function setRouteNotes(routeId: string, notes: string, plan?: JournalPlan): Promise<void> {
  const previous = get(routeNotes).get(routeId);
  // Written while signed in, the notes are the viewer's, and go to their account.
  const next: RouteNotes = { routeId, notes, updatedAt: now(), owner: get(viewer), pending: true };
  if (plan) next.plan = plan;
  updateMap(routeNotes, (m) => m.set(routeId, next));
  try {
    await putRouteNotes(next);
  } catch (err) {
    updateMap(routeNotes, (m) => {
      if (m.get(routeId) !== next) return;
      if (previous) m.set(routeId, previous);
      else m.delete(routeId);
    });
    throw err;
  }
  notifyLocalWrite();
}

/** Writes server-sourced (or sync-marked) route notes as given: no listeners. */
export async function applyServerRouteNotes(n: RouteNotes): Promise<void> {
  updateMap(routeNotes, (m) => m.set(n.routeId, n));
  await putRouteNotes(n);
}

/**
 * Writes a hike as given: no updatedAt or pending change, no listeners. For what the server says, and what is this
 * phone's own; `w.points` are its line's, where they came too. Deleted, its points here go, unless `w.keepPoints`.
 */
export async function applyServerHike(h: Hike, w?: With): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  await writeHike(h, w);
}

/**
 * Writes several hikes as given, and what is noted with them (`meta`, by key), in one transaction: all of it or none. As
 * applyServerHike, nothing is stamped or told. No points go: a line that leaves one of them is for another to have.
 */
export async function applyHikes(list: Hike[], meta: Record<string, unknown>): Promise<void> {
  const waiting = beforeWrite();
  if (waiting) await waiting;
  const before = get(hikes);
  updateMap(hikes, (m) => { for (const h of list) m.set(h.id, h); });
  try {
    await writeLibrary({ hikes: list, meta });
  } catch (err) {
    // Only what is still our own is undone, as in writeHike.
    updateMap(hikes, (m) => {
      for (const h of list) {
        if (m.get(h.id) !== h) continue;
        const was = before.get(h.id);
        if (was) m.set(h.id, was);
        else m.delete(h.id);
      }
    });
    throw err;
  }
}
