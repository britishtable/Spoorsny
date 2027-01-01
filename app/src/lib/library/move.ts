import type { Hike, HikeLine, OwnRoute } from '$lib/data/types';
import type { MeasuredSummary } from '$lib/hike/summary';
import type { AnyLine, SavedTrack } from '$lib/tracks/store';
import { adoptionOf, library, OLD_DEFAULT } from './rule';

/**
 * The move from hikes and tracks kept apart to hikes that own their lines and routes to follow, by the moving
 * rule (rule.ts). It only works out the new records; it reads and writes no store. The server moves its own copy
 * in SQL, by the same rule and to the same ids: moving-cases.test.ts and HikeLinesMigrationTest hold the two together.
 */

/** A hike as it is before the move, and in an export file from before it: its line a track apart, its figures in its summary. */
export interface OldHike extends Omit<Hike, 'line' | 'lineRemoved' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'visible' | 'summary'> {
  /** The track this hike was walked on. */
  trackId: string | null;
  summary?: MeasuredSummary;
}
export interface Points { id: string; segments: SavedTrack['segments']; marks: SavedTrack['marks']; mapHeights?: SavedTrack['mapHeights'] }
export interface Moved {
  /** Every hike, deleted ones too, and one for each recording that had none. */
  hikes: Hike[];
  /** Every line that is no hike's, and the tombstones of tracks. */
  routes: OwnRoute[];
  /** The points of every live track that has them here, whichever it became, under the track's id. */
  points: Points[];
}

/** The server refuses a longer title (HIKE_TITLE_MAX in journal/store.ts, which opens a database). */
const TITLE_MAX = 120;

/** `of`, less what it does not have: an absent field stays absent. */
function present<T extends object>(of: T): T {
  return Object.fromEntries(Object.entries(of).filter(([, v]) => v !== undefined)) as T;
}

/** The mark of a track's figures as the account has it: 0 for those from the map with nothing noted (sync/sync.ts). */
const markOf = (t: AnyLine): number | undefined => t.measuredOn ?? (t.heightsFrom === 'map' ? 0 : undefined);

/** Deleted here, and the account has not taken it yet. */
const waits = (t: Pick<SavedTrack, 'deleted' | 'pending' | 'syncError'>): boolean => t.deleted && (t.pending || t.syncError !== undefined);

/**
 * The tracks, with those whose file the account is about to delete as ones it never had: until it hears that a hike is
 * deleted the line is that hike's there, and its file goes with it. What the line becomes here is news to the
 * account, and takes its file up again. One without its points here is fetched first (withFetch).
 */
function sentAgain(hikes: OldHike[], tracks: SavedTrack[]): SavedTrack[] {
  const losing = new Set(hikes.filter(waits).flatMap((h) => [h.id, h.trackId]));
  const fetched = new Set(hikes.map((h) => h.fetchFirst));
  return tracks.map((t) => (!t.deleted && (fetched.has(t.id) || (losing.has(t.id) && t.segments.length > 0)) ? { ...t, pending: true, uploaded: false } : t));
}

/** The hikes, a waiting deletion with the line it takes from the account where its points are not here: the one it points at or, its link lost, the recording with its id. */
function withFetch(hikes: OldHike[], tracks: SavedTrack[]): OldHike[] {
  const away = new Map(tracks.filter((t) => !t.deleted && t.segments.length === 0).map((t) => [t.id, t]));
  return hikes.map((h) => {
    const t = waits(h) ? away.get(h.trackId ?? h.id) : undefined;
    return t && (h.trackId !== null || t.source === 'recorded') ? { ...h, fetchFirst: t.id } : h;
  });
}

const lineOf = (t: AnyLine): HikeLine => present({
  fileId: t.id, source: t.source, startedAt: t.startedAt, endedAt: t.endedAt, bbox: t.bbox, heightsFrom: t.heightsFrom, terrain: t.terrain,
  uploaded: t.uploaded, needsFile: t.needsFile, nextTryAt: t.nextTryAt, attempts: t.attempts
});

/** The line of a hike still to go up, or refused: the account may not have it as that hike's, though it has the file. */
export const notYetTaken = (line: HikeLine | null): HikeLine | null => (line?.uploaded ? { ...line, untaken: true } : line);

/** What a hike has of this line, as its own. */
export const asLine = (t: AnyLine): Pick<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'visible'> =>
  ({ line: lineOf(t), distanceM: t.distanceM, ascentM: t.ascentM, movingS: t.movingS, measuredOn: markOf(t), visible: t.visible });

type Figures = Pick<Hike, 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn'>;

/** The hike's one set of figures: its summary's, unless its line's were measured better; `summarys` says which. */
function figuresOf(h: OldHike, t: SavedTrack | null): { figures: Figures; summarys: boolean } {
  const actual = h.summary?.actual;
  const own = { distanceM: actual?.distanceM ?? null, ascentM: actual?.ascentM ?? null, movingS: actual?.movingS ?? null };
  // Measured on a line that is gone: anything known of a line it is given is better.
  if (!t) return { figures: own, summarys: false };
  // No mark is less than any, 0 too.
  if (own.distanceM !== null && (actual!.terrain ?? -1) >= (markOf(t) ?? -1)) {
    // A climb or moving time that the summary lacks stays the line's: null is not a better one.
    return { figures: { distanceM: own.distanceM, ascentM: own.ascentM ?? t.ascentM, movingS: own.movingS ?? t.movingS, measuredOn: actual!.terrain }, summarys: true };
  }
  return { figures: { distanceM: t.distanceM, ascentM: t.ascentM, movingS: t.movingS, measuredOn: markOf(t) }, summarys: false };
}

function hikeOf(h: OldHike, t: SavedTrack | null, removed: SavedTrack | undefined): Hike {
  const { trackId: _, summary, ...rest } = h;
  const { figures, summarys } = figuresOf(h, t);
  const pending = h.pending || (t?.pending ?? false) || removed !== undefined;
  // Of one refused, the hike or the record of its line, the account may have the file and nothing that says whose it is.
  const told = !pending && h.syncError === undefined && t?.syncError === undefined;
  return present({
    ...rest,
    // Of a copy with those very figures.
    repairSent: summarys ? h.repairSent : undefined,
    line: told ? t && lineOf(t) : notYetTaken(t && lineOf(t)), lineRemoved: removed && (true as const),
    // It points at one that is gone: this phone had it.
    lineKnown: !t && h.trackId !== null ? true : undefined, ...figures, visible: t?.visible ?? false,
    summary: summary && { ...summary, actual: { elapsedS: summary.actual.elapsedS, stoppedS: summary.actual.stoppedS } },
    // A line on an account makes its hike that account's: it would go up to the next person's otherwise.
    owner: h.owner ?? t?.owner ?? null,
    pending,
    // One refused is tried again at the next start, which finds it by this.
    syncError: h.syncError ?? (pending ? undefined : t?.syncError)
  });
}

/**
 * Whether the hiker has done nothing with a hike that was made for them. One device may have made it, and listed it,
 * before their own hike of the walk came from another. Its title was made with it, and says nothing.
 */
export const untouched = (h: Pick<Hike, 'id' | 'notes' | 'description' | 'review' | 'visibility'>, withPhotos: ReadonlySet<string>): boolean =>
  h.notes === '' && h.description === '' && !h.review && h.visibility === 'PRIVATE' && !withPhotos.has(h.id);

/**
 * A hike made for a recording that another hike has: the same walk twice. The rule never lists it, and after the move
 * nothing would say what it is, so an untouched one goes, scrubbed as deleteHike scrubs. Only one no account has: of
 * the others this phone may not have heard all that is in them, and its tombstone would win. The account moves its own.
 */
function twinOf(h: OldHike): Hike {
  const { plan: _plan, summary: _summary, routeFirst: _routeFirst, syncError: _syncError, ...rest } = h;
  const blank = { title: '', date: null, startedAt: null, finishedAt: null };
  return { ...hikeOf({ ...rest, ...blank, deleted: true }, null, undefined), pending: true };
}

const BLANK = {
  routeId: null, title: '', description: '', hideEnds: false, date: null, notes: '', visibility: 'PRIVATE', notesVisibility: 'PRIVATE',
  startedAt: null, finishedAt: null
} as const;

/** The hike of a recording that has none (adoptionOf in rule.ts). */
function madeFor(t: SavedTrack): Hike {
  const { id, trackId, title, date, startedAt, finishedAt, updatedAt } = adoptionOf(t);
  return hikeOf({
    ...BLANK, id, trackId, title: title.slice(0, TITLE_MAX), date, startedAt, finishedAt, updatedAt, shareConfirmed: true,
    deleted: false, owner: t.owner, pending: t.pending
  }, t, undefined);
}

/** The recording was deleted here, and the account may have made it a hike: that is deleted too. The hiker had its line before them. */
const tombstoneOf = (t: SavedTrack): Hike => present({
  ...BLANK, id: t.id, updatedAt: t.updatedAt, deleted: true, owner: t.owner, pending: t.pending, syncError: t.syncError,
  line: null, lineKnown: true, distanceM: null, ascentM: null, movingS: null, visible: false
});

/** A name the app gave says route, as a hike's says hike. `seq`: addTracks wrote it and never said so. */
export const routeOf = (t: SavedTrack & { seq?: number }): OwnRoute => present({
  id: t.id, name: t.name.replace(OLD_DEFAULT, 'Route '), source: t.source, addedAt: t.addedAt, seq: t.seq, distanceM: t.distanceM, ascentM: t.ascentM, bbox: t.bbox,
  heightsFrom: t.heightsFrom, terrain: t.terrain, measuredOn: markOf(t), visible: t.visible, updatedAt: t.updatedAt, deleted: t.deleted,
  owner: t.owner, pending: t.pending, uploaded: t.uploaded, needsFile: t.needsFile, syncError: t.syncError, nextTryAt: t.nextTryAt, attempts: t.attempts, repairSent: t.repairSent
});

export const pointsOf = ({ id, segments, marks, mapHeights }: SavedTrack): Points => present({ id, segments, marks, mapHeights });

/**
 * `tombstones`: ids of deleted hikes not among `hikes`. `withPhotos`: ids of hikes that have a live photo on this phone.
 * Always give these where there are photos to ask about: left out, no hike is taken to have one, and a hike made
 * twice whose only content is a photo is deleted.
 */
export function moveOf(
  given: OldHike[], had: SavedTrack[], tombstones: ReadonlySet<string> = new Set(), withPhotos: ReadonlySet<string> = new Set()
): Moved {
  const hikes = withFetch(given, had);
  const tracks = sentAgain(hikes, had);
  const lib = library(hikes, tracks, tombstones);
  const lines = new Map(lib.hikes.map(({ hike, line }) => [hike.id, line]));
  const owned = new Set([...lines.values()].map((t) => t?.id));
  // One split from its hike by "ended earlier" is a walk of its own: with the line, the hike would show others the way home.
  const making = new Set([...lib.adopt.map((a) => a.id), ...lib.pair.map((p) => p.trackId)]);

  const waiting = new Map(tracks.filter(waits).map((t) => [t.id, t]));
  /** The waiting tombstone of the line a live hike had: the one it points at or, its link lost, the recording with its id. */
  const removedFrom = (h: OldHike): SavedTrack | undefined => {
    if (h.deleted) return undefined;
    const t = waiting.get(h.trackId ?? h.id);
    return h.trackId !== null || t?.source === 'recorded' ? t : undefined;
  };
  const pointedAt = new Set(hikes.map((h) => removedFrom(h)?.id));
  const taken = new Set(hikes.map((h) => h.id));
  const moved = (h: OldHike): Hike => {
    if (h.deleted || lines.has(h.id)) return hikeOf(h, lines.get(h.id) ?? null, removedFrom(h));
    // A live hike the rule leaves out is a twin. One that stays is a hike with no line; a line deleted was the other's.
    return h.owner === null && untouched(h, withPhotos) ? twinOf(h) : hikeOf(h, null, undefined);
  };

  return {
    hikes: [
      ...hikes.map(moved),
      ...tracks.filter((t) => making.has(t.id)).map(madeFor),
      ...[...waiting.values()].filter((t) => t.source === 'recorded' && !pointedAt.has(t.id) && !taken.has(t.id)).map(tombstoneOf)
    ],
    // The rule's routes, and the recordings that cannot be read as a walk: nothing is dropped.
    routes: tracks.filter((t) => t.deleted || (!owned.has(t.id) && !making.has(t.id))).map(routeOf),
    points: tracks.filter((t) => !t.deleted && (!t.needsFile || t.segments.length > 0)).map(pointsOf)
  };
}
