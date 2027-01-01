import type { Hike } from '$lib/data/types';
import { saDate } from '$lib/journal/sa-date';
import type { SavedTrack } from '$lib/tracks/store';
import type { OldHike } from './move';

/**
 * The moving rule: from hikes and tracks kept apart, which walk owns which line, which recordings
 * are walks still without a hike, and which lines are routes to follow. It only says; it changes
 * nothing. The server moves its own copy by the same rule (fixtures.ts holds the cases both are
 * run on), so that devices agree without talking.
 */

export interface HikeAndTrack { hike: OldHike; line: SavedTrack | null }
/** A hike to be made for a recording. Its id is the track's, so every device makes the same one. */
export interface Adoption {
  id: string; title: string; date: string | null; startedAt: string | null; finishedAt: string | null; trackId: string;
  /**
   * When it counts as written: a time of the track's own, so that every device says the same, and before anything
   * the hiker wrote in it. The later write wins on the account, so theirs always does.
   */
  updatedAt: string;
}
export interface Pairing { hikeId: string; trackId: string }
export interface Library {
  /** Live hikes, each with the line it owns, newest first. Not one made for a track another hike points at. */
  hikes: HikeAndTrack[];
  /** Imported tracks no live hike owns, and recordings whose own hike was deleted: kept in reach, and no hike again. */
  routes: SavedTrack[];
  /** Recorded tracks that need a hike made. */
  adopt: Adoption[];
  /** A hike with no line and its recording, split by "ended earlier". */
  pair: Pairing[];
  /** Recorded tracks that are neither: no times, or under two points (or, not expected, an id a hike with another line has). */
  unread: number;
}

/** The least a hike and a recording must share to be one walk. */
const OVERLAP_MS = 60_000;

const instant = (iso: string | null): number | null => {
  const ms = iso === null ? NaN : Date.parse(iso);
  return Number.isFinite(ms) ? ms : null;
};

type Walked = Pick<Hike, 'id' | 'startedAt' | 'date'>;

/** When a hike was walked: its start, else the first moment of its day in South Africa; null when neither is known. */
const walkedAt = (h: Walked): number | null => instant(h.startedAt) ?? instant(h.date === null ? null : `${h.date}T00:00:00+02:00`);

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Newest first, those of no known day last. Ties go by id, the same on every device. */
export function newestFirst(a: Walked, b: Walked): number {
  const x = walkedAt(a);
  const y = walkedAt(b);
  if (x === y) return byId(a.id, b.id);
  if (x === null) return 1;
  if (y === null) return -1;
  return y - x;
}

/** Oldest first, for who takes a line two hikes point at. One of no known day is not taken to be the older. */
function oldestFirst(a: Walked, b: Walked): number {
  const x = walkedAt(a);
  const y = walkedAt(b);
  return x === null || y === null ? newestFirst(a, b) : x - y || byId(a.id, b.id);
}

/** A hike of the shape adoption makes: under its track's own id. One the hiker made has an id of its own. */
const madeForTrack = (h: OldHike): boolean => h.id === h.trackId;

interface Times { start: number; end: number }

/** When a recording was walked; null when it cannot be read as a walk. One still to be downloaded has its points elsewhere. */
function timesOf(t: SavedTrack): Times | null {
  if (!Number.isFinite(t.startedAt) || !Number.isFinite(t.endedAt)) return null;
  if (!t.needsFile && t.segments.reduce((n, s) => n + s.length, 0) < 2) return null;
  return { start: t.startedAt!, end: t.endedAt! };
}

/** A hike, or a recording: when it began and ended (ms), and its day in South Africa. */
export interface Span { id: string; start: number; end: number; day: string | null }

/** When a hike was, by its own times and day; null for one logged by hand, which has no times to go by. */
export function spanOf(h: Pick<Hike, 'id' | 'startedAt' | 'finishedAt' | 'date'>): Span | null {
  const start = instant(h.startedAt);
  const end = instant(h.finishedAt);
  return start === null || end === null ? null : { id: h.id, start, end, day: h.date };
}

/** Hikes without a line and the recordings of the same walk, nearest starts first, each used once. */
export function pairs(hikes: Span[], recordings: Span[]): Pairing[] {
  const found: (Pairing & { apart: number })[] = [];
  for (const h of hikes) {
    for (const t of recordings) {
      const shared = Math.min(h.end, t.end) - Math.max(h.start, t.start);
      if (shared < OVERLAP_MS || h.day === null || t.day !== h.day) continue;
      found.push({ hikeId: h.id, trackId: t.id, apart: Math.abs(h.start - t.start) });
    }
  }
  found.sort((a, b) => a.apart - b.apart || byId(a.hikeId, b.hikeId) || byId(a.trackId, b.trackId));
  const used = new Set<string>();
  const out: Pairing[] = [];
  for (const { hikeId, trackId } of found) {
    if (used.has(`h ${hikeId}`) || used.has(`t ${trackId}`)) continue;
    used.add(`h ${hikeId}`).add(`t ${trackId}`);
    out.push({ hikeId, trackId });
  }
  return out;
}

/** The name the app gave a recording nobody named, before every recording was a hike: "Track 17 Dec 2026", and no other form. */
export const OLD_DEFAULT = /^Track (?=([1-9]|[12]\d|3[01]) (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sept?|Oct|Nov|Dec) \d{4}$)/;

/** As it names one now: "Hike 17 Dec 2026". */
const DEFAULT = new RegExp(OLD_DEFAULT.source.replace(/^\W\w+/, '^Hike'));

/** Whether the app gave this name, then or now. */
export const isDefaultName = (name: string): boolean => [OLD_DEFAULT, DEFAULT].some((d) => d.test(name.trim()));

/** The hike to be made for a recording that has times: its name (one the app gave says hike, as it would now), its day in South Africa, its start and end. */
export function adoptionOf(t: SavedTrack): Adoption {
  const start = t.startedAt!;
  return {
    id: t.id, trackId: t.id, title: t.name.replace(OLD_DEFAULT, 'Hike '), date: saDate(start),
    startedAt: new Date(start).toISOString(), finishedAt: new Date(t.endedAt!).toISOString(),
    updatedAt: new Date(t.endedAt ?? t.addedAt).toISOString()
  };
}

/** `tombstones`: ids of deleted hikes not among `hikes`. A recording under one is never made a hike again: it is a route to follow. */
export function library(hikes: OldHike[], tracks: SavedTrack[], tombstones: ReadonlySet<string> = new Set()): Library {
  const live = hikes.filter((h) => !h.deleted);
  const liveTracks = new Map(tracks.filter((t) => !t.deleted).map((t) => [t.id, t]));

  /** Hike id to its line. */
  const lines = new Map<string, SavedTrack>();
  const owned = new Set<string>();
  const own = (h: OldHike, t: SavedTrack | undefined) => {
    if (!t || owned.has(t.id)) return;
    owned.add(t.id);
    lines.set(h.id, t);
  };
  // One made for the track comes last: where the hiker's own hike turns up after all, the line is that one's.
  const claims = [...live].sort((a, b) => Number(madeForTrack(a)) - Number(madeForTrack(b)) || oldestFirst(a, b));
  for (const h of claims) if (h.trackId !== null) own(h, liveTracks.get(h.trackId));
  // A hike made for a recording has its id: with its link lost, as when deleting the track half
  // failed, the id still says whose it is.
  for (const h of live) {
    const t = liveTracks.get(h.id);
    if (h.trackId === null && t?.source === 'recorded') own(h, t);
  }

  const routes: SavedTrack[] = [];
  const recordings = new Map<string, Times>();
  // An id a hike already has, live or deleted, is never given to a new one.
  const taken = new Set(live.map((h) => h.id));
  const gone = new Set([...tombstones, ...hikes.filter((h) => h.deleted).map((h) => h.id)]);
  let unread = 0;
  for (const t of liveTracks.values()) {
    if (owned.has(t.id)) continue;
    if (t.source === 'imported' || gone.has(t.id)) { routes.push(t); continue; }
    const times = taken.has(t.id) ? null : timesOf(t);
    if (times) recordings.set(t.id, times);
    else unread++;
  }

  // Only a hike that points at no track is paired: one whose track is missing or deleted had a line, and is not given another.
  const pair = pairs(
    live.flatMap((h) => (lines.has(h.id) || h.trackId !== null ? [] : spanOf(h) ?? [])),
    [...recordings].map(([id, t]) => ({ id, ...t, day: saDate(t.start) }))
  );
  const paired = new Set(pair.map((p) => p.trackId));
  const adopt = [...recordings.keys()].filter((id) => !paired.has(id)).map((id) => adoptionOf(liveTracks.get(id)!));

  // Made for a track another hike points at: the same walk twice, with the track or without. It is kept, and not listed.
  const pointedAt = new Set(live.filter((h) => !madeForTrack(h)).map((h) => h.trackId));
  const redundant = (h: OldHike) => madeForTrack(h) && pointedAt.has(h.id);
  return {
    hikes: live.filter((h) => !redundant(h)).sort(newestFirst).map((hike) => ({ hike, line: lines.get(hike.id) ?? null })),
    routes, adopt, pair, unread
  };
}
