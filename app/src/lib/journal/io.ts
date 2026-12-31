import {
  DIFFICULTY_GRADED, DIFFICULTY_UNGRADED, NAVIGATION_ANSWERS,
  SAFETY_ANSWERS, WATER_ANSWERS,
  type Hike, type JournalPlan, type OwnRoute, type Review, type RouteNotes, type Visibility
} from '../data/types';
import { asOldHike, moveOf, type OldHike, type Points } from '../library/move';
import { givenUp, replaceLibrary } from '../library/routes';
import { hikesWithPhotos } from '../photos/store';
import { get } from 'svelte/store';
import { asSummary, cleanPlan, cleanReview, convertJournal, isPlan } from './convert';
import { linesOf, loadTracks, measure, trackGpx, type SavedTrack } from '../tracks/store';
import { parseGpx } from '../tracks/gpx';
import { getAllHikes, getAllRouteNotes, type Replacement, type Stored } from './db';
import { canReview, isLocked, localDate, notesByRoute, now, reviewProblem, scrubbed, viewer as viewerNow } from './store';
import type { Visit } from '../visits/store';
import type { components } from '../api/schema';

export interface Data { hikes: Hike[]; routeNotes: RouteNotes[] }
/** What an export file of version 3 or before holds: its lines are apart (tracksOf). */
export interface OldData { hikes: OldHike[]; routeNotes: RouteNotes[] }

/** A line in an export file, a hike's or a route's. */
export interface ExportedTrack { id: string; name: string; source: SavedTrack['source']; addedAt: number; gpx: string }

/**
 * The viewer's and unowned lines as GPX (the same lock as exportableHikes). A track whose
 * points are not on the phone is fetched with `ensure`, which resolves to the filled track,
 * or undefined or throws when it cannot; those are counted in `leftOut`. No `ensure` (signed
 * out): all of them are.
 */
export async function collectTracks(
  all: SavedTrack[], viewer: string | null,
  ensure: ((id: string) => Promise<SavedTrack | undefined>) | null
): Promise<{ tracks: ExportedTrack[]; leftOut: number }> {
  const tracks: ExportedTrack[] = [];
  let leftOut = 0;
  for (const t of all.filter((x) => !x.deleted && (x.owner === null || x.owner === viewer))) {
    let full: SavedTrack | undefined = t;
    if (t.needsFile || t.segments.length === 0) {
      try {
        full = ensure ? await ensure(t.id) : undefined;
      } catch {
        full = undefined;
      }
      if (!full || full.needsFile || full.segments.length === 0) { leftOut++; continue; }
    }
    tracks.push({ id: full.id, name: full.name, source: full.source, addedAt: full.addedAt, gpx: trackGpx(full) });
  }
  return { tracks, leftOut };
}

/** The entries for tracks in an export file, as they stand; none in one that has none or cannot be read. */
function tracksIn(json: string): unknown[] {
  try {
    const list = (JSON.parse(json) as { tracks?: unknown } | null)?.tracks;
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * The lines in a version 3 export, as the tracks they were: on no account and waiting to be sent.
 * An entry that is malformed or whose GPX doesn't read is skipped and counted.
 */
export function tracksOf(json: string): { tracks: SavedTrack[]; skipped: number } {
  const tracks = new Map<string, SavedTrack>();
  let skipped = 0;
  for (const x of tracksIn(json)) {
    const t = x as Partial<ExportedTrack> | null;
    if (
      !t || typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || typeof t.gpx !== 'string' ||
      (t.source !== 'imported' && t.source !== 'recorded') || typeof t.addedAt !== 'number' || !Number.isFinite(t.addedAt)
    ) { skipped++; continue; }
    let parsed;
    try {
      parsed = parseGpx(t.gpx, t.name);
    } catch {
      skipped++;
      continue;
    }
    if (tracks.has(t.id)) continue;
    // An export holds one line per entry; its segments and marks stay together.
    const line = { name: t.name.trim() || parsed[0].name, segments: parsed.flatMap((p) => p.segments), marks: parsed.flatMap((p) => p.marks) };
    tracks.set(t.id, {
      ...line, id: t.id, source: t.source, addedAt: t.addedAt, ...measure(line), visible: true, updatedAt: now(), deleted: false,
      owner: null, pending: true, uploaded: false
    });
  }
  return { tracks: [...tracks.values()], skipped };
}

/**
 * Reads an export file into what is on this device: the hikes and the notes by `merge`, and the lines by the moving
 * rule, as a phone's own were (library/move.ts). A line is only ever added: one that is here stays as it is and with
 * the hike that has it, and one whose hike was deleted here is not brought back. What is here is read from the device
 * and all of it written in one go: what is in memory may be behind, or not have been read. Refused where the hikes
 * could not be given their lines (NotMovedError).
 */
export async function importFile(json: string, mode: 'merge' | 'replace'): Promise<{ skipped: number }> {
  const file = parse(json);
  const { tracks: inFile, skipped } = tracksOf(json);
  // Memory follows what is written once it has been read.
  await loadTracks();
  const withPhotos = await hikesWithPhotos().catch(() => new Set<string>());
  const me = get(viewerNow);
  await replaceLibrary((stored) => withFile(stored, file, inFile, mode, me, withPhotos));
  return { skipped };
}

/** What is on the device once a file is read into it. Pure. */
function withFile(
  stored: Stored, file: OldData, inFile: SavedTrack[], mode: 'merge' | 'replace', me: string | null, withPhotos: ReadonlySet<string>
): Replacement {
  const current: Data = { hikes: stored.hikes, routeNotes: [...notesByRoute(stored.routeNotes).values()] };
  const here = new Map(stored.points.map((p) => [p.id, p]));
  const local = new Map(current.hikes.map((h) => [h.id, h]));
  const lines = new Map(linesOf(stored.hikes, stored.routes, here).map((t) => [t.id, t]));
  const routes = new Map(stored.routes.map((r) => [r.id, r]));

  // Deleted here, or another account's: neither the file's hike nor its line takes the place of what is here.
  const closed = (h: OldHike) => { const l = local.get(h.id); return !!l && (l.deleted || isLocked(l, me)); };
  const coming = file.hikes.filter((h) => !closed(h));
  const wanted = new Set(coming.map((h) => h.trackId));
  const refused = new Set(file.hikes.filter(closed).map((h) => h.trackId).filter((id) => !wanted.has(id)));
  const usable = (id: string) => { const l = lines.get(id); return l ? !isLocked(l, me) : !routes.get(id)?.deleted; };
  const given = inFile.filter((t) => !refused.has(t.id) && usable(t.id)).map((t): SavedTrack => {
    const l = lines.get(t.id);
    // Here without its points, it takes the file's.
    return !l ? t : l.segments.length ? l : { ...l, segments: t.segments, marks: t.marks, needsFile: false };
  });
  // A hike in the file may have a line that is only here.
  const has = new Set(given.map((t) => t.id));
  for (const id of wanted) if (id !== null && !has.has(id) && lines.has(id) && usable(id)) given.push(lines.get(id)!);

  const deleted = new Set([...current.hikes, ...file.hikes].filter((h) => h.deleted).map((h) => h.id));
  const moved = moveOf(coming, given, deleted, withPhotos);
  // One of two hikes of the same recording in the file is left out, never deleted here.
  const hikes = moved.hikes.filter((h) => !h.deleted || deleted.has(h.id));
  const merged = merge(current, { hikes, routeNotes: file.routeNotes }, mode, me);

  // A line is one hike's: that of the one that has it here, else the first in the file's order.
  const holders = new Set<string>();
  const out: Hike[] = [];
  const has1 = (h: Hike) => h.line !== null && local.get(h.id)?.line?.fileId === h.line.fileId;
  for (const h of [...merged.hikes.filter(has1), ...merged.hikes.filter((x) => !has1(x))]) {
    const id = h.line?.fileId;
    if (id === undefined || h.deleted) { out.push(h); continue; }
    if (!holders.has(id)) { holders.add(id); out.push(h); continue; }
    // Made for a recording that is another's here: the same walk twice.
    if (!local.has(h.id) && !file.hikes.some((f) => f.id === h.id)) continue;
    const without: Hike = { ...h, line: null, visible: false };
    delete without.measuredOn;
    out.push(without);
  }

  const taken = [...holders].flatMap((id) => { const r = routes.get(id); return r && !r.deleted ? [r] : []; });
  const added = moved.routes.filter((r) => !r.deleted && !holders.has(r.id) && !routes.has(r.id))
    .map((r): OwnRoute => ({ ...r, owner: r.owner ?? me, pending: true }));
  const live = new Set([...holders, ...added.map((r) => r.id)]);
  return {
    hikes: out, routeNotes: merged.routeNotes,
    routes: [...added, ...taken.flatMap((r) => givenUp(r) ?? [])], routesGone: taken.filter((r) => !givenUp(r)).map((r) => r.id),
    points: moved.points.filter((p): p is Points => live.has(p.id) && !here.has(p.id))
  };
}

/** What Replace with this file would remove of what is on the device (replaceEffect). Refused as an import is. */
export async function importEffect(json: string): Promise<ReturnType<typeof replaceEffect>> {
  const incoming = parse(json);
  const [hikes, notes] = [await getAllHikes(), await getAllRouteNotes()];
  return replaceEffect({ hikes, routeNotes: [...notesByRoute(notes).values()] }, incoming, get(viewerNow));
}

/**
 * The hikes an export may contain: the viewer's and unowned ones. Signed out, that is
 * only unowned hikes: the same lock an import applies (see merge).
 */
export function exportableHikes<H extends Pick<Hike, 'deleted' | 'owner'>>(all: H[], viewer: string | null): H[] {
  return all.filter((h) => !h.deleted && (h.owner === null || h.owner === viewer));
}

/** The route notes an export may hold: this phone's own and the viewer's, never another account's. */
export function exportableNotes(all: RouteNotes[], viewer: string | null): RouteNotes[] {
  return all.filter((n) => n.owner == null || n.owner === viewer);
}

/** A ticked place in an export file. For reading only: import leaves visits alone (the account is the copy). */
export interface ExportedVisit {
  landmarkId: string;
  /** The place's name, where the list of places is on the phone; else its id. */
  name: string;
  /** The hike that ticked it (its title, or its route); null for one ticked by hand. */
  hike: string | null;
  /** The hike's date, or the by-hand date as far as it was given; null when not recorded. */
  date: string | null;
  description: string;
  /** Who it is shared with: its own choice by hand, its hike's for a hike's visit. */
  visibility: Visibility | null;
}

/**
 * The viewer's and unowned live visits, as an export lists them (the same lock as exportableHikes).
 * A hike's visit whose hike is no longer on the phone is left out, as the card leaves it out.
 */
export function exportableVisits(
  all: Visit[], hikes: Map<string, Pick<Hike, 'title' | 'routeId' | 'date' | 'visibility' | 'deleted' | 'owner'>>, viewer: string | null, names: Map<string, string> = new Map()
): ExportedVisit[] {
  const out: ExportedVisit[] = [];
  for (const v of all) {
    if (v.deleted || !(v.owner === null || v.owner === viewer)) continue;
    const base = { landmarkId: v.landmarkId, name: names.get(v.landmarkId) ?? v.landmarkId };
    if (v.hikeId === null) {
      out.push({ ...base, hike: null, date: v.visitedOn, description: v.description, visibility: v.visibility });
      continue;
    }
    const h = hikes.get(v.hikeId);
    if (!h || h.deleted || !(h.owner === null || h.owner === viewer)) continue;
    out.push({ ...base, hike: h.title.trim() || h.routeId || 'Untitled hike', date: h.date, description: '', visibility: h.visibility });
  }
  return out;
}

/** The comments the viewer wrote and the hikes they said well done on, as the account gives them. Import leaves them alone. */
export type ExportedWords = components['schemas']['MyWords'];

/** `premium` is what the account keeps about the viewer's Premium; left out of the file when there is none. Import leaves it alone. */
export function serialize(
  d: { hikes: (Hike | OldHike)[]; routeNotes: RouteNotes[]; tracks?: ExportedTrack[]; visits?: ExportedVisit[]; words?: ExportedWords; premium?: components['schemas']['PremiumRecord'] }
): string {
  const hikes = d.hikes.filter((h) => !h.deleted).map((h) => ('trackId' in h ? h : asOldHike(h))).map((h) => {
    const { owner: _o, pending: _p, syncError: _s, mapPictureCurrent: _m, routeFirstWaiting: _w, repairSent: _r, showEndsChosen: _e, hideEndsChosen: _h, ...rest } = h;
    return rest;
  });
  const routeNotes = d.routeNotes.map((n) => {
    const { owner: _o, pending: _p, syncError: _s, ...rest } = n;
    return rest;
  });
  return JSON.stringify(
    { version: 3, exportedAt: new Date().toISOString(), hikes, routeNotes, tracks: d.tracks ?? [], visits: d.visits ?? [],
      comments: d.words?.comments ?? [], reactions: d.words?.reactions ?? [], premium: d.premium }, null, 2
  );
}

const VIS: Visibility[] = ['PRIVATE', 'FRIENDS', 'PUBLIC'];
const isVis = (x: unknown): x is Visibility => VIS.includes(x as Visibility);
const isStrOrNull = (x: unknown) => x === null || typeof x === 'string';
/** A calendar date as the app writes it ("2026-07-21"); a hand-edited "21/07/2026" is malformed. */
const isDateOrNull = (x: unknown) => x === null || (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x));

const oneOf = (list: readonly string[]) => (v: unknown) => v === undefined || v === null || list.includes(v as string);
const isStr = (v: unknown) => v === undefined || v === null || typeof v === 'string';
const isNum = (v: unknown) => v === undefined || v === null || typeof v === 'number';
/** Types and enum membership only; ranges, lengths and combinations are reviewProblem's. */
const REVIEW_CHECKS: Record<string, (v: unknown) => boolean> = {
  difficulty: oneOf([...DIFFICULTY_GRADED, ...DIFFICULTY_UNGRADED]),
  enjoyment: isNum, safety: oneOf(SAFETY_ANSWERS), navigation: oneOf(NAVIGATION_ANSWERS),
  water: oneOf(WATER_ANSWERS), note: isStr, safetyNote: isStr
};
function isReview(x: unknown): boolean {
  if (typeof x !== 'object' || x === null || Array.isArray(x)) return false;
  const r = x as Record<string, unknown>;
  return Object.entries(REVIEW_CHECKS).every(([k, ok]) => ok(r[k]));
}

/** Version 2 hikes always had a route and none of the fields after it. */
function v3Fields(h: Record<string, unknown>, version: 2 | 3): Pick<OldHike, 'routeId' | 'title' | 'description' | 'hideEnds' | 'trackId'> | null {
  if (version === 2) {
    if (typeof h.routeId !== 'string') return null;
    return { routeId: h.routeId, title: '', description: '', hideEnds: true, trackId: null };
  }
  if (
    !isStrOrNull(h.routeId) || typeof h.title !== 'string' || typeof h.description !== 'string' ||
    typeof h.hideEnds !== 'boolean' || !isStrOrNull(h.trackId)
  ) return null;
  // What the server asks of a hike: a route, a title or a track.
  if (h.routeId === null && h.title.trim() === '' && h.trackId === null) return null;
  return {
    routeId: h.routeId as string | null, title: h.title, description: h.description,
    hideEnds: h.hideEnds, trackId: h.trackId as string | null
  };
}

function toHike(x: unknown, version: 2 | 3): OldHike | null {
  if (typeof x !== 'object' || x === null) return null;
  const h = x as Record<string, unknown>;
  const fields = v3Fields(h, version);
  if (
    fields === null || typeof h.id !== 'string' ||
    !isDateOrNull(h.date) || typeof h.notes !== 'string' ||
    !isVis(h.visibility) || !isVis(h.notesVisibility) ||
    !isStrOrNull(h.startedAt) || !isStrOrNull(h.finishedAt) ||
    typeof h.updatedAt !== 'string' || typeof h.deleted !== 'boolean' ||
    (h.plan !== undefined && !isPlan(h.plan)) ||
    (h.review !== undefined && h.review !== null && !isReview(h.review))
  ) return null;
  const hike: OldHike = {
    id: h.id, ...fields, date: h.date as string | null, notes: h.notes,
    // Notes are never shared now, whatever the file says.
    visibility: h.visibility, notesVisibility: 'PRIVATE',
    startedAt: h.startedAt as string | null, finishedAt: h.finishedAt as string | null,
    updatedAt: h.updatedAt, deleted: h.deleted, owner: null, pending: true
  };
  if (h.shareConfirmed === true) hike.shareConfirmed = true;
  if (typeof h.routeFirst === 'boolean') hike.routeFirst = h.routeFirst;
  if (h.plan) hike.plan = cleanPlan(h.plan as JournalPlan);
  const summary = asSummary(h.summary);
  if (summary) hike.summary = summary;
  if (h.review) {
    const review = cleanReview(h.review as Review);
    // Unknown keys are dropped like any junk field.
    const known: Record<string, unknown> = {};
    for (const k of Object.keys(REVIEW_CHECKS)) if (k in review) known[k] = (review as Record<string, unknown>)[k];
    hike.review = known as Review;
    // The same validity the store enforces; a review the server would 400 must not be imported.
    if (reviewProblem(hike.review) || !canReview(hike, localDate())) return null;
  }
  return hike;
}

function toNotes(x: unknown): RouteNotes | null {
  if (typeof x !== 'object' || x === null) return null;
  const n = x as Record<string, unknown>;
  if (typeof n.routeId !== 'string' || typeof n.notes !== 'string' || typeof n.updatedAt !== 'string') return null;
  if (n.plan !== undefined && !isPlan(n.plan)) return null;
  const out: RouteNotes = { routeId: n.routeId, notes: n.notes, updatedAt: n.updatedAt };
  if (n.plan) out.plan = cleanPlan(n.plan as JournalPlan);
  return out;
}

export function parse(json: string): OldData {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Not valid JSON.');
  }
  if (typeof data !== 'object' || data === null) throw new Error('Not a Spoorsny export.');
  const obj = data as { version?: unknown; entries?: unknown; hikes?: unknown; routeNotes?: unknown };

  if (obj.version === 1 && Array.isArray(obj.entries)) {
    return convertJournal(obj.entries, now(), () => crypto.randomUUID());
  }
  if ((obj.version === 2 || obj.version === 3) && Array.isArray(obj.hikes) && Array.isArray(obj.routeNotes)) {
    const version = obj.version;
    const hikes = obj.hikes.map((x) => toHike(x, version));
    const notes = obj.routeNotes.map(toNotes);
    if (hikes.some((h) => h === null) || notes.some((n) => n === null)) {
      throw new Error('The file contains a malformed hike.');
    }
    return { hikes: hikes as OldHike[], routeNotes: notes as RouteNotes[] };
  }
  throw new Error('Not a Spoorsny export.');
}

function newer<T extends { updatedAt: string }>(a: T | undefined, b: T): T {
  // Compare as instants: "…:05Z" and "…:05.500Z" sort wrongly as strings.
  return a && Date.parse(a.updatedAt) > Date.parse(b.updatedAt) ? a : b;
}

/** The hike that wins, with the line the other copy of it has where it has none itself and the hiker did not remove it: a file may be without its line. */
function withLineOf(win: Hike, other: Hike | undefined): Hike {
  if (win.line || win.lineRemoved || win.deleted || !other?.line) return win;
  const { line, distanceM, ascentM, movingS, measuredOn, visible } = other;
  return { ...win, line, distanceM, ascentM, movingS, measuredOn, visible, pending: true };
}

/**
 * `current` is everything on the device, tombstones and other owners included.
 * A local hike is never overwritten by an import when it is a tombstone
 * (deletion is final) or belongs to an account other than the viewer's (which,
 * signed out, is every account) on a shared phone.
 *
 * Replace, signed in, removes the viewer's synced hikes and route notes from the account too
 * (a hike as a deletion, notes written empty), so the phone and the account never disagree:
 * dropped silently, the account would keep them and the pull, already past them, never bring
 * them back. `now` stamps those changes.
 */
export function merge(
  current: Data, incoming: Data, mode: 'merge' | 'replace', viewer: string | null = null,
  now: string = new Date().toISOString()
): Data {
  const locked = (h: Hike) =>
    h.deleted || (h.owner !== null && h.owner !== viewer);
  const incomingIds = new Set(incoming.hikes.map((h) => h.id));
  const hikes = new Map<string, Hike>();
  for (const h of current.hikes) {
    if (mode === 'merge' || locked(h)) hikes.set(h.id, h);
    else if (viewer !== null && h.owner === viewer && !incomingIds.has(h.id)) hikes.set(h.id, tombstone(h, now));
  }
  for (const incomingHike of incoming.hikes) {
    const local = current.hikes.find((x) => x.id === incomingHike.id);
    if (local && locked(local)) continue;
    // Imported while signed in: the hike is the viewer's now. Left unowned, signing out
    // before it uploads would let the next account to sign in upload it as its own.
    const h = { ...incomingHike, owner: incomingHike.owner ?? viewer };
    const win = mode === 'merge' ? newer(local, h) : h;
    hikes.set(h.id, withLineOf(win, win === h ? local : h));
  }
  // Imported notes are the viewer's (this phone's, signed out) and wait to upload, so the
  // account takes the file's text rather than keeping the old one.
  const imported = incoming.routeNotes.map((n): RouteNotes => ({ ...n, owner: viewer, pending: true }));
  if (mode === 'replace') {
    const incomingRoutes = new Set(incoming.routeNotes.map((n) => n.routeId));
    const cleared: RouteNotes[] = viewer === null ? [] : current.routeNotes
      .filter((n) => n.owner === viewer && !incomingRoutes.has(n.routeId))
      .map((n) => ({ routeId: n.routeId, notes: '', updatedAt: now, owner: viewer, pending: true }));
    return { hikes: [...hikes.values()], routeNotes: [...imported, ...cleared] };
  }
  const notes = new Map(current.routeNotes.map((n) => [n.routeId, n]));
  for (const n of imported) notes.set(n.routeId, newer(notes.get(n.routeId), n));
  return { hikes: [...hikes.values()], routeNotes: [...notes.values()] };
}

/** A hike removed for good, to be sent as a deletion. */
function tombstone(h: Hike, now: string): Hike {
  const t: Hike = { ...scrubbed(h), updatedAt: now, pending: true };
  delete t.syncError;
  return t;
}

/**
 * What Replace would remove, for its confirm step: the hikes and route notes on this phone it
 * takes away, and how many of those are saved to the viewer's account and leave it too.
 */
export function replaceEffect(current: Data, incoming: Data | OldData, viewer: string | null): { hikes: number; notes: number; fromAccount: number } {
  const incomingIds = new Set(incoming.hikes.map((h) => h.id));
  const gone = current.hikes.filter((h) => !h.deleted && (h.owner === null || h.owner === viewer) && !incomingIds.has(h.id));
  const incomingRoutes = new Set(incoming.routeNotes.map((n) => n.routeId));
  const notesFromAccount = viewer === null ? 0
    : current.routeNotes.filter((n) => n.owner === viewer && !incomingRoutes.has(n.routeId)).length;
  return {
    hikes: gone.length,
    notes: current.routeNotes.length,
    fromAccount: viewer === null ? 0 : gone.filter((h) => h.owner === viewer).length + notesFromAccount
  };
}
