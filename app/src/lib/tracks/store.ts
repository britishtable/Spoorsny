import { derived, get, writable, type Readable } from 'svelte/store';
import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { formatDistance, type Point3 } from '$lib/map/profile';
import { haversineM } from '$lib/map/snap';
import { now, viewer } from '$lib/journal/store';
import { trackSegments, type TrackPoint } from '$lib/track/track';
import type { ParsedTrack, TrackPt } from './gpx';
import { copyOf, figuresMark, walkedTrack, type RepairSent, type Walked } from './walked';

export { figuresMark };
import { mapHeightsFor, soundHeights, withMapHeights, type TileReader } from './heights';

/**
 * The lines kept on this device, of hikes and of routes to follow: imported from GPX files or saved from a
 * recording. One kind of thing whichever way it came: shown on the map, followed, exported,
 * deleted. Signed in, they back up to the account (tracks/sync.ts): the record with its figures
 * and a simplified line, and the full points as a file.
 */
export interface SavedTrack extends ParsedTrack {
  id: string;
  source: 'imported' | 'recorded';
  addedAt: number;
  /** Along the segments; a gap between two segments is not walked. */
  distanceM: number;
  /** Null when the track has no heights. */
  ascentM: number | null;
  /** Null when the track has no times. */
  startedAt: number | null;
  endedAt: number | null;
  /** [west, south, east, north] */
  bbox: [number, number, number, number];
  /** Whether it is drawn on the map. */
  visible: boolean;
  /**
   * Set when the heights were read from the map's terrain: written into the points of a track that
   * had none, or kept beside a phone's recording in `mapHeights`.
   */
  heightsFrom?: 'map';
  /**
   * Which edition of the map's terrain they were read from (map/terrain-editions.ts); of the heights on this
   * device. Absent where that is not known: terrain from before it was put right (rereadHeights).
   */
  terrain?: number;
  /**
   * What the figures (distanceM, ascentM, movingS) were measured on and how (figuresMark); travels with them to
   * the account and back, so better ones are never replaced by worse. Not always that of the heights here: the
   * account's figures may be put right before those are. Absent for figures from no map, or from a build that
   * did not say.
   */
  measuredOn?: number;
  /** The last putting right that was sent; kept on this device. While the account still has that copy, it refused it: not sent again. */
  repairSent?: RepairSent;
  /**
   * A phone's recording only: the map's height under each point, segment by segment (null where it
   * has none). Its profile and climb read these; the points keep the GPS heights as recorded.
   * Kept on this device, read again on another.
   */
  mapHeights?: (number | null)[][];
  /** Seconds spent walking (walked.ts). Null when the track has no times. */
  movingS: number | null;
  /** The last local change (or the server's, once synced); last write wins. ISO. */
  updatedAt: string;
  /** A tombstone: its points are gone, and it waits for the server to confirm. */
  deleted: boolean;
  /** The account it was saved to; null while it has never been on one. */
  owner: string | null;
  /** Waiting to sync. */
  pending: boolean;
  /** Whether the account holds the file with its points. */
  uploaded: boolean;
  /** Came from the account without its points; they download on the next sync. */
  needsFile?: boolean;
  /** Why the server refused it. */
  syncError?: string;
  /** No upload before this time (ms), after a failed one. */
  nextTryAt?: number;
  /** Failed uploads in a row, for the backoff. */
  attempts?: number;
}

interface TracksDB extends DBSchema {
  tracks: { key: string; value: SavedTrack };
}

/**
 * A track saved before accounts, as v2 wants it: every field kept, waiting for a first sync.
 * Also read on load, so a record the upgrade did not reach is still whole in memory.
 */
function upgraded(kept: SavedTrack): SavedTrack {
  const t = sound(kept);
  if (typeof t.updatedAt === 'string') return t;
  let movingS: number | null = null;
  try { movingS = whole(walkedTrack(t.segments ?? []).movingS); } catch { /* a figure, not the track: leave it unknown */ }
  const at = new Date(Number.isFinite(t.addedAt) ? t.addedAt : Date.now());
  return { ...t, updatedAt: at.toISOString(), deleted: false, owner: null, pending: true, uploaded: false, movingS };
}

/**
 * The track with the heights no ground has taken out of those read from the map (heights.ts). One whose terrain
 * is known was read soundly. Its own heights are never touched: a file may be of a walk anywhere.
 */
function sound(t: SavedTrack): SavedTrack {
  if (t.heightsFrom !== 'map' || t.terrain !== undefined || !t.segments?.length) return t;
  const mend = (s: TrackPt[], z: (number | null)[] | undefined) => (z?.length === s.length ? soundHeights(s, z) : z);
  if (t.mapHeights) {
    const mapHeights = t.mapHeights.map((z, i) => mend(t.segments[i] ?? [], z)!);
    return mapHeights.every((z, i) => z === t.mapHeights![i]) ? t : { ...t, mapHeights };
  }
  let mended = false;
  const segments = t.segments.map((s) => {
    const own = s.map((p) => p[2]);
    const z = mend(s, own)!;
    if (z === own) return s;
    mended = true;
    return s.map((p, i): TrackPt => [p[0], p[1], z[i], p[3]]);
  });
  return mended ? { ...t, segments } : t;
}

let dbp: Promise<IDBPDatabase<TracksDB>> | null = null;
const db = () =>
  (dbp ??= openDB<TracksDB>('spoorsny-tracks', 2, {
    async upgrade(d, oldVersion, _newVersion, tx) {
      if (oldVersion < 1) d.createObjectStore('tracks', { keyPath: 'id' });
      if (oldVersion < 2) {
        // Put back, never delete: each record is rewritten whole with the new fields added.
        const store = tx.objectStore('tracks');
        for (const t of await store.getAll()) await store.put(upgraded(t));
      }
    }
  }));

/** Every record on the device: other accounts' tracks and tombstones too. For sync. */
const list = writable<SavedTrack[]>([]);
export const trackRecords: Readable<SavedTrack[]> = { subscribe: list.subscribe };
/**
 * The tracks to show: live, and on no account, the viewer's, or (signed out) any account's.
 * Signed out, an account's tracks stay in use but read-only (trackLocked); only while another
 * account is signed in are they hidden.
 */
export const savedTracks: Readable<SavedTrack[]> = derived([list, viewer], ([$l, $v]) =>
  $l.filter((t) => !t.deleted && (t.owner === null || $v === null || t.owner === $v))
);

/** Changing or deleting a track saved to an account other than the viewer's (signed out: any account). */
export class LockedTrackError extends Error {
  constructor() {
    super('Sign in to change hikes and routes saved to your account.');
    this.name = 'LockedTrackError';
  }
}

/** A track saved to an account can be changed only by that account: anyone may hold the phone. */
export function trackLocked(t: SavedTrack, viewer: string | null): boolean {
  return t.owner !== null && t.owner !== viewer;
}

const listeners = new Set<() => void>();
/** Called after every change made on this device that should sync. */
export function onTrackWrite(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}
const notify = () => { for (const fn of [...listeners]) fn(); };
const loadedFlag = writable(false);
/** Whether the device has been read: until then an absent track is not known to be gone. */
export const tracksLoaded: Readable<boolean> = { subscribe: loadedFlag.subscribe };

/** A segment as the map's line maths wants it: [lon, lat] or [lon, lat, height]. */
export const segmentCoords = (segment: TrackPt[], heights?: (number | null)[]): Point3[] =>
  segment.map((p, i): Point3 => {
    const z = heights?.[i] ?? p[2];
    return z === null ? [p[0], p[1]] : [p[0], p[1], z];
  });

type Points = Pick<SavedTrack, 'segments' | 'mapHeights'>;
const measured = new WeakMap<object, Walked & { of: Points['mapHeights'] }>();
/** The track measured (walked.ts), once for the points it has. */
export function walkedOf(t: Points): Walked {
  let m = measured.get(t.segments);
  if (!m || m.of !== t.mapHeights) measured.set(t.segments, (m = { ...walkedTrack(t.segments, t.mapHeights), of: t.mapHeights }));
  return m;
}

/** Every point of the track, stretch by stretch, at its height: the map's where a recording has them, else its own, cleaned. */
export const profileStretches = (t: Points): Point3[][] =>
  t.segments.map((s, i) => segmentCoords(s, walkedOf(t).stretches[i].heights));

/** The line walked, stretch by stretch, as its distance and climb are read from it. */
export const walkedStretches = (t: Points): Point3[][] => walkedOf(t).stretches.map((s) => s.line);

// Newest first; tracks of one file share a time and keep the file's order.
const order = (a: SavedTrack & { seq?: number }, b: SavedTrack & { seq?: number }) =>
  b.addedAt - a.addedAt || (a.seq ?? 0) - (b.seq ?? 0);

/** Every record as it is on the device now, newest first. Changes nothing in memory. */
export async function readTracks(): Promise<SavedTrack[]> {
  const opening = db();
  try {
    return (await (await opening).getAll('tracks')).map(upgraded).sort(order);
  } catch (e) {
    // A failure is not kept: the next to ask opens the database again.
    if (dbp === opening) dbp = null;
    throw e;
  }
}

let loading: Promise<void> | null = null;
/** Reads the saved tracks from the device. Safe to call from every page that shows them. */
export function loadTracks(): Promise<void> {
  if (loading) return loading;
  const reading = (async () => {
    list.set(await readTracks());
    loadedFlag.set(true);
  })();
  loading = reading;
  // Nor is a failure kept here: the next to ask reads the device again.
  reading.catch(() => { if (loading === reading) loading = null; });
  return reading;
}

const whole = (n: number | null) => (n === null ? null : Math.round(n));

export function measure(
  t: Pick<ParsedTrack, 'segments'> & { mapHeights?: (number | null)[][] }
): Pick<SavedTrack, 'distanceM' | 'ascentM' | 'startedAt' | 'endedAt' | 'bbox' | 'movingS'> {
  const { distanceM, ascentM, movingS } = walkedTrack(t.segments, t.mapHeights);
  let startedAt: number | null = null;
  let endedAt: number | null = null;
  const bbox: SavedTrack['bbox'] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const segment of t.segments) {
    for (const [lon, lat, , time] of segment) {
      bbox[0] = Math.min(bbox[0], lon);
      bbox[1] = Math.min(bbox[1], lat);
      bbox[2] = Math.max(bbox[2], lon);
      bbox[3] = Math.max(bbox[3], lat);
      if (time !== null) {
        startedAt = startedAt === null ? time : Math.min(startedAt, time);
        endedAt = endedAt === null ? time : Math.max(endedAt, time);
      }
    }
  }
  return {
    distanceM, ascentM: whole(ascentM), startedAt, endedAt, bbox, movingS: whole(movingS)
  };
}

/** Saves tracks read from one file, or one made from a recording. `ids` are for a caller that must know them first. */
export async function addTracks(parsed: ParsedTrack[], source: SavedTrack['source'], ids: string[] = []): Promise<SavedTrack[]> {
  await loadTracks();
  const addedAt = Date.now();
  const updatedAt = now();
  const owner = get(viewer);
  const saved = parsed.map((t, seq): SavedTrack & { seq: number } => ({
    ...t,
    id: ids[seq] ?? crypto.randomUUID(),
    source,
    addedAt,
    seq,
    ...measure(t),
    visible: true,
    updatedAt,
    deleted: false,
    owner,
    pending: true,
    uploaded: false
  }));
  const d = await db();
  const tx = d.transaction('tracks', 'readwrite');
  await Promise.all([...saved.map((t) => tx.store.put(t)), tx.done]);
  list.update((all) => [...all, ...saved].sort(order));
  notify();
  return saved;
}

/**
 * Puts back a track from an export file under its own id, on no account and waiting to sync
 * like any new track. False, and nothing written, when the phone already has a record with
 * that id (a tombstone or another account's track included).
 */
export async function restoreTrack(
  id: string, parsed: ParsedTrack, source: SavedTrack['source'], addedAt: number
): Promise<boolean> {
  const out = await mutate(id, (current) => current !== undefined ? undefined : {
    ...parsed,
    id,
    source,
    addedAt,
    ...measure(parsed),
    visible: true,
    updatedAt: now(),
    deleted: false,
    owner: null,
    pending: true,
    uploaded: false
  });
  if (out) notify();
  return !!out;
}

/**
 * Reads a track and writes what `fn` makes of it, in one transaction, so a sync write and a
 * local edit can never overwrite each other with a stale copy. `fn` returns the new record,
 * null to remove it, or undefined to leave it as it is.
 */
async function mutate(
  id: string,
  fn: (current: SavedTrack | undefined) => SavedTrack | null | undefined
): Promise<SavedTrack | null | undefined> {
  await loadTracks();
  const tx = (await db()).transaction('tracks', 'readwrite');
  const current = await tx.store.get(id);
  const made = fn(current === undefined ? undefined : upgraded(current));
  const next = made ? sound(made) : made;
  if (next === null) await tx.store.delete(id);
  else if (next !== undefined) await tx.store.put(next);
  await tx.done;
  if (next === null) list.update((all) => all.filter((x) => x.id !== id));
  else if (next !== undefined) {
    list.update((all) => (all.some((x) => x.id === id) ? all.map((x) => (x.id === id ? next : x)) : [...all, next].sort(order)));
  }
  return next;
}

/** A change that stays on this device: whether it is drawn, say. */
async function change(id: string, patch: Partial<SavedTrack>): Promise<void> {
  await mutate(id, (t) => t && { ...t, ...patch });
}

/** A change to sync: stamped, waiting, and the viewer's if it was on no account. */
async function edit(id: string, fn: (t: SavedTrack) => SavedTrack | null | undefined): Promise<void> {
  const out = await mutate(id, (t) => {
    if (!t || t.deleted) return undefined;
    if (trackLocked(t, get(viewer))) throw new LockedTrackError();
    const next = fn(t);
    if (!next) return next;
    const stamped: SavedTrack = { ...next, owner: next.owner ?? get(viewer), updatedAt: now(), pending: true };
    delete stamped.syncError;
    return stamped;
  });
  if (out !== undefined) notify();
}

/** Writes a sync result as `fn` makes it of the current record: no stamp, no listeners. */
export const applyServerTrack = mutate;

/**
 * Whether a track should take the map's heights: one that came without any, and a phone's
 * recording, whose GPS heights wander by tens of metres and drop away in a gorge (the profile
 * of a Skeleton Gorge walk showed holes the path never had). An imported file keeps its own.
 */
export function wantsMapHeights(t: SavedTrack): boolean {
  return t.heightsFrom !== 'map' && (t.ascentM === null || t.source === 'recorded');
}

/**
 * Gives a track that wantsMapHeights the map's, so it has a climb and a profile from the
 * terrain. Figures the account has from terrain as new or newer stay, and nothing is sent. Does nothing for
 * any other, and nothing when the terrain can be read only in part or not at all (no signal and the
 * region not downloaded): asking again later is harmless. One that has the map's gets them again where
 * the map's have been put right since.
 */
export async function giveHeights(id: string, read: TileReader): Promise<void> {
  if (await rereadHeights(id, read)) notify();
  const t = await (await db()).get('tracks', id);
  if (!t || !wantsMapHeights(t) || t.deleted || t.needsFile || t.segments.length === 0) return;
  // Read-only here: don't read the terrain for a change that would be refused.
  if (trackLocked(upgraded(t), get(viewer))) throw new LockedTrackError();
  if (t.ascentM !== null && t.source === 'recorded') {
    // The recording keeps its own heights: the map's go beside them, for the profile and climb.
    const mapHeights = await mapHeightsFor(t, read).catch(() => null);
    if (!mapHeights) return;
    await give(id, t, read, (c) => ({ mapHeights, ...measure({ segments: c.segments, mapHeights }) }));
    return;
  }
  const filled = await withMapHeights(t, read).catch(() => null);
  if (!filled) return;
  // Only onto the points the heights were read for; the file goes up again with them.
  await give(id, t, read, () => ({ segments: filled.segments, ...measure(filled), uploaded: false }));
}

/** Writes heights read for `t` and what is measured from them; only the heights where the account's figures are as good. */
async function give(id: string, t: SavedTrack, read: TileReader, made: (c: SavedTrack) => Partial<SavedTrack>): Promise<void> {
  const fits = (c: SavedTrack) => wantsMapHeights(c) && c.segments.length === t.segments.length;
  const from = { heightsFrom: 'map', terrain: read.edition } as const;
  const measuredOn = figuresMark(from);
  const heights = (c: SavedTrack) => { const { mapHeights, segments } = made(c); return mapHeights ? { mapHeights } : { segments: segments! }; };
  const kept = await mutate(id, (c) =>
    c && !c.deleted && fits(c) && c.measuredOn !== undefined && c.measuredOn >= measuredOn ? { ...c, ...heights(c), ...from } : undefined);
  if (!kept) await edit(id, (c) => (fits(c) ? { ...c, ...made(c), ...from, measuredOn } : undefined));
}

/** What to keep of a putting right that is about to be sent: which copy it is of. */
export const repairOf = (t: SavedTrack, to: number): RepairSent => ({ of: copyOf(t.updatedAt, t.measuredOn), to });
/** Whether the account was sent this for the copy it still has. */
export const repairRefused = (t: SavedTrack, to: number): boolean =>
  t.repairSent?.to === to && t.repairSent.of === copyOf(t.updatedAt, t.measuredOn);

/** Whether a track's heights are the map's, of older terrain than `edition`: what is not known is old. */
export const oldHeights = (t: SavedTrack, edition: number | undefined): boolean =>
  t.heightsFrom === 'map' && edition !== undefined && (t.terrain ?? 0) < edition;

/** Tracks the map had no terrain for, by its edition: not asked about again until the app starts again. */
const noTerrain = new Set<string>();

/**
 * Reads a track's heights again from the terrain here and measures it again, where they came from older terrain;
 * once, as the track then says which. Its figures change, and are sent, only where they are from older terrain
 * too and this is the terrain published: a phone with an older region keeps what it reads to itself. It is the
 * same version of the track, put right: its `updatedAt` stays, so on
 * the account it takes the place of that version and never of a later change. Nothing changes where the terrain
 * cannot be read. True when the track now waits to be sent.
 */
export async function rereadHeights(id: string, read: TileReader): Promise<boolean> {
  await loadTracks();
  const t = get(list).find((x) => x.id === id);
  if (!t || !oldHeights(t, read.edition) || t.deleted || t.needsFile || !t.segments.length || trackLocked(t, get(viewer))) return false;
  const asked = `${id} ${read.edition}`;
  if (noTerrain.has(asked)) return false;
  const beside = t.mapHeights !== undefined;
  const bare = { ...t, segments: t.segments.map((s) => s.map((p): TrackPt => [p[0], p[1], null, p[3]])) };
  let mapHeights: Awaited<ReturnType<typeof mapHeightsFor>> = null;
  let filled: ParsedTrack | null = null;
  try {
    if (beside) mapHeights = await mapHeightsFor(t, read);
    else filled = await withMapHeights(bare, read);
  } catch {
    return false;
  }
  if (!mapHeights && !filled) {
    noTerrain.add(asked);
    return false;
  }
  let sends = false;
  await mutate(id, (c) => {
    if (!c || c.deleted || !oldHeights(c, read.edition) || c.segments.length !== t.segments.length) return undefined;
    const points = mapHeights ? { segments: c.segments, mapHeights } : { segments: filled!.segments };
    const own = { ...c, ...points, terrain: read.edition };
    const measuredOn = figuresMark(own);
    if (!read.published || (c.measuredOn ?? 0) >= measuredOn || repairRefused(c, measuredOn)) return own;
    const figures = measure(points);
    const changed = !!filled || (['distanceM', 'ascentM', 'movingS'] as const).some((k) => Math.round(c[k] ?? -1) !== Math.round(figures[k] ?? -1));
    sends = changed && !c.syncError;
    return { ...own, ...figures, measuredOn, pending: c.pending || sends, uploaded: filled ? false : c.uploaded, ...(sends && !c.pending && { repairSent: repairOf(c, measuredOn) }) };
  });
  return sends;
}

export async function renameTrack(id: string, name: string): Promise<void> {
  const clean = name.trim();
  if (clean) await edit(id, (t) => ({ ...t, name: clean }));
}

export const setTrackVisible = (id: string, visible: boolean): Promise<void> => change(id, { visible });

/**
 * A track that never reached an account goes at once. One that did becomes a tombstone, its
 * points dropped, until the server confirms; only then is the record removed. `unseenOf` is the
 * account of a track that may not have come down yet: with no record of it here a tombstone is
 * written in its place, which the server takes and which keeps the track out when it arrives.
 */
export async function deleteTrack(id: string, unseenOf: string | null = null): Promise<void> {
  if (unseenOf !== null) {
    const written = await mutate(id, (t) => t ? undefined : {
      id, name: '', source: 'recorded', addedAt: Date.now(), segments: [], marks: [], ...measure({ segments: [] }),
      visible: false, updatedAt: now(), deleted: true, owner: unseenOf, pending: true, uploaded: false
    });
    if (written) return notify();
  }
  await edit(id, (t) =>
    t.owner === null && !t.uploaded
      ? null
      : { ...t, deleted: true, segments: [], marks: [], needsFile: false, uploaded: false });
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The track as GPX 1.1: its segments as they are, its marks as waypoints. */
export function trackGpx(t: ParsedTrack): string {
  const wpts = t.marks.map((m) => `  <wpt lat="${m.lat}" lon="${m.lon}"><name>${esc(m.name)}</name></wpt>`).join('\n');
  const segs = t.segments
    .map((s) => {
      const pts = s
        .map(([lon, lat, ele, time]) =>
          `      <trkpt lat="${lat}" lon="${lon}">${ele !== null ? `<ele>${ele}</ele>` : ''}${time !== null ? `<time>${new Date(time).toISOString()}</time>` : ''}</trkpt>`)
        .join('\n');
      return `    <trkseg>\n${pts}\n    </trkseg>`;
    })
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Spoorsny" xmlns="http://www.topografix.com/GPX/1/1">
${wpts}
  <trk>
    <name>${esc(t.name)}</name>
${segs}
  </trk>
</gpx>
`;
}

/** A finished recording as a track: a segment for each stretch between pauses, each point's own height and time. */
export function fromRecording(
  points: TrackPoint[],
  marks: { lon: number; lat: number; note: string }[],
  name: string
): ParsedTrack {
  const segments = trackSegments(points).map((s) => s.map((p): TrackPt => [p.lon, p.lat, p.alt ?? null, p.at]));
  // A stretch of one point is no line, as in a file (gpx.ts); kept only where there is nothing else.
  const lines = segments.filter((s) => s.length >= 2);
  return {
    name,
    segments: lines.length ? lines : segments,
    marks: marks.map((m) => ({ lon: m.lon, lat: m.lat, name: m.note || 'Marked spot' }))
  };
}

function duration(ms: number): string {
  const min = Math.round(ms / 60_000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

/**
 * How long a track took: a recording from its start to its end, pauses and all, as its hike says it. A file's
 * stretches may be days apart, so only the time across each counts.
 */
function takenMs(t: SavedTrack): number {
  if (t.source === 'recorded' || !t.segments.length) return (t.endedAt ?? 0) - (t.startedAt ?? 0);
  return t.segments.reduce((sum, s) => {
    const at = s.map((p) => p[3]).filter((x) => x !== null);
    return at.length ? sum + Math.max(0, at[at.length - 1] - at[0]) : sum;
  }, 0);
}

/**
 * A track's distance and climb: read afresh from the points where they are here, as it may have been measured by
 * an older build, unless the account has them measured as well or better: every device then says the same.
 */
export const figuresOf = (t: SavedTrack): Pick<SavedTrack, 'distanceM' | 'ascentM'> =>
  t.segments.length && (t.measuredOn ?? 0) < figuresMark(t) ? walkedOf(t) : t;

/** A track's figures, each said short: climb and time only where the file has them. */
export function trackFacts(t: SavedTrack): { source: string; distance: string; climb: string | null; time: string | null } {
  const ms = takenMs(t);
  const { distanceM, ascentM } = figuresOf(t);
  return {
    source: t.source === 'imported' ? 'Imported' : 'Recorded',
    distance: formatDistance(distanceM),
    climb: ascentM === null ? null : `${Math.round(ascentM).toLocaleString('en-US')} m up`,
    time: ms > 0 ? duration(ms) : null
  };
}

/** Closes the database and forgets what was read, as an app restart would. */
export async function resetTracksForTests(): Promise<void> {
  const p = dbp;
  dbp = null;
  loading = null;
  list.set([]);
  loadedFlag.set(false);
  noTerrain.clear();
  if (p) {
    try { (await p).close(); } catch { /* the open had failed */ }
  }
}
