import { derived, get, writable, type Readable, type Writable } from 'svelte/store';
import {
  REVIEW_NOTE_MAX, REVIEW_SAFETY_NOTE_MAX,
  type Hike, type JournalPlan, type Review, type RouteNotes, type Visibility
} from '../data/types';
import type { HikeSummary } from '../hike/summary';
import type { Adoption } from '../library/rule';
import { getAllHikes, getAllRouteNotes, putHike, putRouteNotes, replaceAllData } from './db';
import { currentRouteId } from '../data/former-ids';
import { saDate } from './sa-date';

export const hikes = writable<Map<string, Hike>>(new Map());
export const routeNotes = writable<Map<string, RouteNotes>>(new Map());
/** True once the hikes have been read from the device: until then, a hike not found may yet be. */
export const journalLoaded = writable(false);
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

/** Signed out, a hike saved to an account is read-only: anyone may be holding the phone. */
export function isLocked(h: Hike, viewer: string | null): boolean {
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
function notifyLocalWrite(): void {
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

/** May this hike be reviewed: live, not in progress, not dated after `today` (YYYY-MM-DD). */
export function canReview(h: Hike, today: string): boolean {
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
  [...$h.values()].filter((h) => !h.deleted && ($v === null || h.owner === null || h.owner === $v))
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
function notesByRoute(list: RouteNotes[]): Map<string, RouteNotes> {
  const m = new Map<string, RouteNotes>();
  for (const x of list) {
    const id = currentRouteId(x.routeId);
    if (id === x.routeId || !m.has(id)) m.set(id, id === x.routeId ? x : { ...x, routeId: id });
  }
  return m;
}

export async function hydrate(): Promise<void> {
  try {
    const [h, n] = await Promise.all([getAllHikes(), getAllRouteNotes()]);
    hikes.set(new Map(h.map((x) => [x.id, x])));
    // Notes from a build before route-note sync carry no pending flag: they were never sent, so
    // they wait to upload, and the newer of them and the account's copy wins (sync/notes.ts).
    routeNotes.set(notesByRoute(n.map((x) => (x.pending === undefined ? { ...x, pending: true } : x))));
  } finally {
    // Read or not, there is nothing more to wait for.
    journalLoaded.set(true);
  }
}

export async function replaceAll(d: { hikes: Hike[]; routeNotes: RouteNotes[] }): Promise<void> {
  await replaceAllData(d);
  hikes.set(new Map(d.hikes.map((x) => [x.id, x])));
  routeNotes.set(notesByRoute(d.routeNotes));
  // An import is a local write: imported pending hikes should sync too.
  notifyLocalWrite();
}

/** Optimistic write of one hike; rolls back only if this call's value is still current. */
async function writeHike(hike: Hike): Promise<void> {
  const previous = get(hikes).get(hike.id);
  // Update the store first so the UI and a reload in between agree.
  updateMap(hikes, (m) => m.set(hike.id, hike));
  try {
    await putHike(hike);
  } catch (err) {
    // Only undo our own value: a newer overlapping write must survive.
    updateMap(hikes, (m) => {
      if (m.get(hike.id) !== hike) return;
      if (previous) m.set(hike.id, previous);
      else m.delete(hike.id);
    });
    throw err;
  }
}

/** `updatedAt` is now, but for a hike that is no change of the hiker's (adoptHike). */
async function localWriteHike(hike: Hike, updatedAt = now()): Promise<Hike> {
  // Written while signed in: the hike is the viewer's now, so it can never upload to the next account.
  const owner = hike.owner ?? get(viewer);
  const stamped: Hike = { ...hike, owner, updatedAt, pending: true };
  delete stamped.syncError;
  // As the server has it: hidden ends are shown only when the hiker chose that, never by an old copy.
  const stored = get(hikes).get(hike.id);
  if (stored?.hideEnds && !stamped.showEndsChosen) stamped.hideEnds = true;
  if (stamped.hideEnds) {
    delete stamped.showEndsChosen;
    if (stored && !stored.hideEnds) stamped.hideEndsChosen = true;
  } else delete stamped.hideEndsChosen;
  await writeHike(stamped);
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

export async function logHike(input: {
  routeId: string | null; date: string | null; notes: string;
  title?: string; description?: string; hideEnds?: boolean; trackId?: string | null;
  visibility?: Visibility; plan?: JournalPlan;
  /** ISO instants, for a hike made from a recording: when its first and last points were taken. */
  startedAt?: string | null; finishedAt?: string | null;
  routeFirst?: boolean;
}): Promise<Hike> {
  const hike: Hike = {
    id: crypto.randomUUID(), routeId: input.routeId,
    title: input.title ?? '', description: input.description ?? '',
    // Off unless the hiker turns it on, where the hike is saved or edited.
    hideEnds: input.hideEnds ?? false, trackId: input.trackId ?? null,
    date: input.date, notes: input.notes,
    visibility: input.visibility ?? get(newHikeVisibility), notesVisibility: 'PRIVATE',
    startedAt: input.startedAt ?? null, finishedAt: input.finishedAt ?? null, updatedAt: now(),
    deleted: false, owner: get(viewer), pending: true
  };
  // The form it comes from says who will see it.
  if (input.visibility !== undefined) hike.shareConfirmed = true;
  if (input.routeFirst !== undefined) hike.routeFirst = input.routeFirst;
  if (input.plan) hike.plan = input.plan;
  return localWriteHike(hike);
}

/**
 * Makes the hike of a recording that has none, under the recording's own id, for the hiker alone to see.
 * One that has that id already, live or deleted, is given back as it is. Another device may have made it too, and
 * the hiker have written in that one: this one is as old as the recording (Adoption), so that it never takes its place.
 */
export async function adoptHike(a: Adoption): Promise<Hike> {
  const existing = get(hikes).get(a.id);
  if (existing) return existing;
  return localWriteHike({
    // The server refuses a longer title.
    id: a.id, routeId: null, title: a.title.slice(0, HIKE_TITLE_MAX), description: '', hideEnds: false, trackId: a.trackId,
    date: a.date, notes: '', visibility: 'PRIVATE', shareConfirmed: true, notesVisibility: 'PRIVATE',
    startedAt: a.startedAt, finishedAt: a.finishedAt, updatedAt: a.updatedAt, deleted: false, owner: get(viewer), pending: true
  }, a.updatedAt);
}

/**
 * Changes a hike. Giving `visibility` is the hiker choosing who sees it: leave it out when they did not. Hidden ends
 * are shown only with `showEndsChosen`, the hiker's own doing.
 */
export async function updateHike(
  id: string,
  patch: Partial<Pick<Hike, 'date' | 'notes' | 'visibility' | 'plan' | 'title' | 'description' | 'hideEnds' | 'showEndsChosen' | 'trackId' | 'finishedAt' | 'routeFirst'>>
): Promise<void> {
  const next = { ...requireEditable(id), ...patch };
  if (patch.visibility !== undefined) next.shareConfirmed = true;
  // Never drop a review silently: refuse the edit that would make the server refuse it.
  if (next.review && !canReview(next, localDate())) throw new ReviewNotAllowedError();
  await localWriteHike(next);
}

/** Final and scrubbed, as on the server: only the route, track and visibility stay. */
export async function deleteHike(id: string): Promise<void> {
  const next: Hike = {
    ...requireEditable(id), deleted: true, notes: '', title: '', description: '', date: null, startedAt: null, finishedAt: null
  };
  delete next.plan;
  delete next.review;
  delete next.summary;
  delete next.routeFirst;
  await localWriteHike(next);
}

/** Saves (or, with null, removes) the hike's review. */
export async function setReview(hikeId: string, review: Review | null): Promise<Hike> {
  const h = requireEditable(hikeId);
  if (review !== null) {
    if (!canReview(h, localDate())) throw new ReviewNotAllowedError();
    const problem = reviewProblem(review);
    if (problem) throw new InvalidReviewError(problem);
  }
  const next: Hike = { ...h };
  if (review) next.review = review;
  else delete next.review;
  return localWriteHike(next);
}

/**
 * Keeps what the hike came to with it. Like finishing, which it goes with, this works on an
 * account's hike signed out. A deleted hike stays scrubbed.
 */
export async function setSummary(hikeId: string, summary: HikeSummary): Promise<Hike> {
  const h = requireHike(hikeId);
  return h.deleted ? h : localWriteHike({ ...h, summary });
}

/**
 * Starts a hike on the route. With one still open this refuses: that one is finished first, and who sees it
 * asked. A hike with no route needs a `title`.
 */
export async function startHike(
  routeId: string | null, plan?: JournalPlan, opts?: { title?: string }
): Promise<Hike> {
  if (get(activeHike)) throw new ActiveHikeError();
  const hike: Hike = {
    id: crypto.randomUUID(), routeId, title: opts?.title ?? '', description: '', hideEnds: false, trackId: null,
    date: localDate(), notes: '',
    // Nobody else is shown a hike under way; finishing it asks who will be.
    visibility: get(newHikeVisibility), notesVisibility: 'PRIVATE',
    startedAt: now(), finishedAt: null, updatedAt: now(),
    deleted: false, owner: get(viewer), pending: true
  };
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

/** Writes a server-sourced hike as given: no updatedAt or pending change, no listeners. */
export async function applyServerHike(h: Hike): Promise<void> {
  await writeHike(h);
}
