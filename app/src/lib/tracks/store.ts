import { derived, get, type Readable } from 'svelte/store';
import type { Hike, HikeLine, LinePart, OwnRoute } from '$lib/data/types';
import { walkedFigures } from '$lib/hike/summary';
import { applyServerHike, hikeName, hikes, isLocked, journalLoaded, notifyLocalWrite, now, setHikeVisible, viewer } from '$lib/journal/store';
import type { Points } from '$lib/library/move';
import { loadPoints, pointsHere, pointsLoaded, resetPointsForTests } from '$lib/library/points';
import {
  applyRoute, lineOrder, loadRoutes, LockedLineError, notifyRouteWrite, ownRouteRecords, resetRoutesForTests, routesLoaded, setRouteVisible
} from '$lib/library/routes';
import { formatDistance, type Point3 } from '$lib/map/profile';
import { haversineM } from '$lib/map/snap';
import { trackSegments, type TrackPoint } from '$lib/track/track';
import type { ParsedTrack, TrackPt } from './gpx';
import { mapHeightsFor, sound, withMapHeights, type TileReader } from './heights';
import { measure, timesOf, type Measured } from './measure';
import { resetOldTracksForTests } from './old-tracks';
import { cutTo, samePart } from './part';
import { copyOf, figuresMark, walkedTrack, type RepairSent, type Walked } from './walked';

export { figuresMark, LockedLineError, measure };

/**
 * The lines on this device, of hikes and of routes to follow, as one kind of thing: shown on the map, followed,
 * exported and measured alike. A view: what is said of a line is kept with its hike (journal/store.ts) or its route
 * (library/routes.ts), and its points apart (library/points.ts). Of a hike's recording it is the part that is the
 * hike (part.ts), and nothing outside it: what is kept of the line is a WholeLine.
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
  /** Where on its recording the hike starts and ends (HikeLine). */
  part?: LinePart;
  /** Never on a line that is shown: a WholeLine does not pass for one. */
  whole?: never;
}

/**
 * A line with every point it has: what is stored, uploaded, measured from and exported as data. Its times, box and
 * figures are the part's. Only this may be written back (applyLine): a line written without the points outside its part would
 * lose them for good. And it never passes for a SavedTrack, or what lies outside the part would be shown with it.
 */
export interface WholeLine extends Omit<SavedTrack, 'whole'> { whole: true }
/** For what asks or says nothing of a line's points to anyone. */
export type AnyLine = SavedTrack | WholeLine;

/** A hike's or a route's line with all its points: made once for the record and the points it has. */
const views = new WeakMap<object, { points: Points | undefined; view: WholeLine }>();
function viewOf(of: Hike | OwnRoute, points: Points | undefined, make: () => Omit<SavedTrack, keyof ParsedTrack | 'mapHeights' | 'needsFile'>, name: string): WholeLine {
  let v = views.get(of);
  if (!v || v.points !== points) {
    // Points that should be here and are not are waited for, as those still to download are.
    const view: WholeLine = { ...make(), name, segments: points?.segments ?? [], marks: points?.marks ?? [], ...(points ? {} : { needsFile: true }), whole: true };
    if (points && view.needsFile) view.needsFile = false;
    if (points?.mapHeights) view.mapHeights = points.mapHeights;
    views.set(of, (v = { points, view }));
  }
  return v.view;
}

/**
 * The spots marked on a line that are on its part: those nearer to a point of it than to any point outside. Nothing
 * else says where along the line one was marked. One as near to both was passed in the part too.
 */
function spotsOn(t: WholeLine, kept: TrackPt[][]): ParsedTrack['marks'] {
  if (!t.marks.length) return t.marks;
  const [all, inside] = [t.segments.flat(), new Set(kept.flat())];
  return t.marks.filter((m) => {
    let [near, far] = [Infinity, Infinity];
    for (const p of all) {
      const away = haversineM([m.lon, m.lat], [p[0], p[1]]);
      if (inside.has(p)) near = Math.min(near, away);
      else far = Math.min(far, away);
    }
    return near < Infinity && near <= far;
  });
}

/** The part of a line that is the hike, as it is shown: made once for each. */
const parts = new WeakMap<WholeLine, SavedTrack>();
function partOf(t: WholeLine): SavedTrack {
  let part = parts.get(t);
  if (!part) {
    const { whole: _, ...line } = t;
    part = cutTo(line, t.part);
    if (part.segments !== t.segments) part = { ...part, marks: spotsOn(t, part.segments) };
    parts.set(t, part);
  }
  return part;
}

/** What a whole line's part measures. With no point in it there is nothing to measure, and what is said of it stays. */
export function measureLine(t: WholeLine): Measured {
  const { segments, mapHeights } = cutTo(t, t.part);
  if (segments.length) return measure({ segments, mapHeights });
  const { distanceM, ascentM, movingS, startedAt, endedAt, bbox } = t;
  return { distanceM, ascentM, movingS, startedAt, endedAt, bbox };
}

/** When a hike's line came to be, for the order the lines are in: when it was walked. */
function walkedAt(h: Hike): number {
  const at = h.line?.startedAt ?? Date.parse(h.startedAt ?? h.date ?? h.updatedAt);
  return Number.isFinite(at) ? at : 0;
}

const hikeLine = (h: Hike & { line: HikeLine }, points: Points | undefined): WholeLine => viewOf(h, points, () => ({
  id: h.line.fileId, source: h.line.source, addedAt: walkedAt(h), startedAt: h.line.startedAt, endedAt: h.line.endedAt, bbox: h.line.bbox,
  distanceM: h.distanceM ?? 0, ascentM: h.ascentM, movingS: h.movingS, measuredOn: h.measuredOn, repairSent: h.repairSent,
  heightsFrom: h.line.heightsFrom, terrain: h.line.terrain, visible: h.visible, updatedAt: h.updatedAt, deleted: false, owner: h.owner,
  pending: h.pending, syncError: h.syncError, uploaded: h.line.uploaded, nextTryAt: h.line.nextTryAt, attempts: h.line.attempts,
  ...(h.line.part ? { part: h.line.part } : {})
}), hikeName(h));

const routeLine = (r: OwnRoute, points: Points | undefined): WholeLine => viewOf(r, points, () => {
  // The times are the file's own. None of them is the hiker's walking until they say that they walked it.
  const { name: _, ...rest } = r;
  return { ...rest, ...timesOf(points?.segments ?? []), movingS: null };
}, r.name);

const hasLine = (h: Hike): h is Hike & { line: HikeLine } => !h.deleted && h.line !== null;

/** Whether the device has been read: until then an absent line is not known to be gone. */
export const tracksLoaded: Readable<boolean> = derived([pointsLoaded, routesLoaded, journalLoaded], (all) => all.every(Boolean));

/** The live lines of these hikes and routes with all their points, in the order they are listed. */
export function wholeLinesOf(all: Iterable<Hike>, routes: OwnRoute[], points: ReadonlyMap<string, Points>): WholeLine[] {
  const walked = [...all].filter(hasLine);
  const owned = new Set(walked.map((h) => h.line.fileId));
  return [
    ...walked.map((h) => hikeLine(h, points.get(h.line.fileId))),
    ...routes.filter((r) => !r.deleted && !owned.has(r.id)).map((r) => routeLine(r, points.get(r.id)))
  ].sort(lineOrder);
}
/** The same as they are shown: of a hike's, its part. */
export const linesOf = (...of: Parameters<typeof wholeLinesOf>): SavedTrack[] => wholeLinesOf(...of).map(partOf);

/** Every live line on the device with all its points, for what stores, sends, measures or exports it as data. No page reads these. None until they have been read (loadTracks). */
export const wholeLines: Readable<WholeLine[]> = derived(
  [hikes, ownRouteRecords, pointsHere, pointsLoaded, routesLoaded],
  ([$hikes, $routes, $points, ...read]) => (read.every(Boolean) ? wholeLinesOf($hikes.values(), $routes, $points) : [])
);
/** One of them as it is now. */
export const wholeLine = (id: string): WholeLine | undefined => get(wholeLines).find((t) => t.id === id);

/** Every live line on the device as it is shown, a hike's (its id is the hike's `line.fileId`) or a route's, other accounts' too. None until they have been read (loadTracks). */
export const trackRecords: Readable<SavedTrack[]> = derived(wholeLines, ($l) => $l.map(partOf));
/**
 * The lines to show: those on no account, the viewer's, or (signed out) any account's.
 * Signed out, an account's lines stay in use but read-only (isLocked); only while another
 * account is signed in are they hidden.
 */
export const savedTracks: Readable<SavedTrack[]> = derived([trackRecords, viewer], ([$l, $v]) =>
  $l.filter((t) => t.owner === null || $v === null || t.owner === $v)
);

/** A segment as the map's line maths wants it: [lon, lat] or [lon, lat, height]. */
export const segmentCoords = (segment: TrackPt[], heights?: (number | null)[]): Point3[] =>
  segment.map((p, i): Point3 => {
    const z = heights?.[i] ?? p[2];
    return z === null ? [p[0], p[1]] : [p[0], p[1], z];
  });

type Line = Pick<SavedTrack, 'segments' | 'mapHeights'>;
const measured = new WeakMap<object, Walked & { of: Line['mapHeights'] }>();
/** The track measured (walked.ts), once for the points it has. */
export function walkedOf(t: Line): Walked {
  let m = measured.get(t.segments);
  if (!m || m.of !== t.mapHeights) measured.set(t.segments, (m = { ...walkedTrack(t.segments, t.mapHeights), of: t.mapHeights }));
  return m;
}

/** Every point of the track, stretch by stretch, at its height: the map's where a recording has them, else its own, cleaned. */
export const profileStretches = (t: Line & Pick<SavedTrack, 'whole'>): Point3[][] =>
  t.segments.map((s, i) => segmentCoords(s, walkedOf(t).stretches[i].heights));

/** The line walked, stretch by stretch, as its distance and climb are read from it. */
export const walkedStretches = (t: Line): Point3[][] => walkedOf(t).stretches.map((s) => s.line);

/** Reads the lines from the device. Safe to call from every page that shows them; the hikes themselves are the journal's (hydrate). */
export const loadTracks = (): Promise<void> => Promise.all([loadRoutes(), loadPoints()]).then(() => undefined);

/** What of a line is kept apart, with its points: the same object while they are the same. */
const pointsIn = (t: WholeLine, before: Points | undefined): Points =>
  before && before.segments === t.segments && before.marks === t.marks && before.mapHeights === t.mapHeights ? before
    : { id: t.id, segments: t.segments, marks: t.marks, ...(t.mapHeights ? { mapHeights: t.mapHeights } : {}) };

/** The hike with its line as `t` has it. Figures measured better are measured in its summary too: its pace and profile are of the same line. */
function withLine(h: Hike & { line: HikeLine }, t: WholeLine): Hike {
  const { heightsFrom, terrain, uploaded, needsFile, nextTryAt, attempts, startedAt, endedAt, bbox } = t;
  const next: Hike = {
    ...h, line: { ...h.line, heightsFrom, terrain, uploaded, needsFile, nextTryAt, attempts, startedAt, endedAt, bbox },
    distanceM: t.distanceM, ascentM: t.ascentM, movingS: t.movingS, measuredOn: t.measuredOn, repairSent: t.repairSent,
    owner: t.owner, pending: t.pending, syncError: t.syncError, visible: t.visible, updatedAt: t.updatedAt
  };
  const part = cutTo(t, t.part);
  // A summary of another part is made again as it is read (summaryNow in hike/summary-view.ts).
  if (h.summary && t.measuredOn !== h.measuredOn && part.segments.length && samePart(h.summary.part, t.part)) {
    const { actual, pace, profile } = walkedFigures(part, h.summary.actual.elapsedS);
    next.summary = { ...h.summary, actual: { elapsedS: actual.elapsedS, stoppedS: actual.stoppedS }, pace, profile };
  }
  return next;
}

function withRoute(r: OwnRoute, t: WholeLine): OwnRoute {
  const { name, distanceM, ascentM, bbox, heightsFrom, terrain, measuredOn, repairSent, visible, updatedAt, owner, pending, uploaded, needsFile, syncError, nextTryAt, attempts } = t;
  return { ...r, name, distanceM, ascentM, bbox, heightsFrom, terrain, measuredOn, repairSent, visible, updatedAt, owner, pending, uploaded, needsFile, syncError, nextTryAt, attempts };
}

/** The hike whose line this is; undefined when it is a route's, or nobody's. */
export const hikeOfLine = (id: string): Hike | undefined => [...get(hikes).values()].find((h) => hasLine(h) && h.line.fileId === id);

/**
 * Writes what `fn` makes of a line, to the hike or the route it is of: no stamp, no listeners. Undefined leaves it as
 * it is. `fn` is given the line as it is at the moment of writing, so a stale copy never undoes a change made meanwhile.
 * It is given every point and gives every point back; what it measures is the part (measureLine).
 */
export async function applyLine(id: string, fn: (current: WholeLine) => WholeLine | undefined): Promise<WholeLine | undefined> {
  await loadTracks();
  const current = wholeLine(id);
  const made = current && fn(current);
  if (!made) return undefined;
  const next = sound(made);
  const before = get(pointsHere).get(id);
  // Those still to download are no points at all.
  const now = before || next.segments.length ? pointsIn(next, before) : undefined;
  const points = now === before ? undefined : now;
  const hike = hikeOfLine(id);
  if (hike && hasLine(hike)) await applyServerHike(withLine(hike, next), { points });
  else await applyRoute(id, (r) => r && withRoute(r, next), points);
  return next;
}

/**
 * A change of the line itself, that syncs. A route is stamped with it. A hike is not: its words may have been changed
 * on another phone since, and this must never take their place. Figures measured better are taken whatever the time.
 */
async function edit(id: string, fn: (t: WholeLine) => WholeLine | undefined): Promise<void> {
  const ofHike = hikeOfLine(id) !== undefined;
  const out = await applyLine(id, (t) => {
    if (isLocked(t, get(viewer))) throw new LockedLineError();
    const next = fn(t);
    if (!next) return undefined;
    const owner = next.owner ?? get(viewer);
    if (ofHike) return { ...next, owner, pending: next.pending || !next.syncError };
    return { ...next, owner, updatedAt: now(), pending: true, syncError: undefined };
  });
  if (out) (ofHike ? notifyLocalWrite : notifyRouteWrite)();
}

/**
 * Whether a track should take the map's heights: one that came without any, and a phone's
 * recording, whose GPS heights wander by tens of metres and drop away in a gorge (the profile
 * of a Skeleton Gorge walk showed holes the path never had). An imported file keeps its own.
 */
export function wantsMapHeights(t: AnyLine): boolean {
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
  if (await rereadHeights(id, read)) (hikeOfLine(id) ? notifyLocalWrite : notifyRouteWrite)();
  const t = wholeLine(id);
  if (!t || !wantsMapHeights(t) || t.needsFile || t.segments.length === 0) return;
  // Read-only here: don't read the terrain for a change that would be refused.
  if (isLocked(t, get(viewer))) throw new LockedLineError();
  // Its part may be without heights where the rest of it has them.
  const own = t.ascentM !== null || t.segments.some((s) => s.some((p) => p[2] !== null));
  if (own && t.source === 'recorded') {
    // The recording keeps its own heights: the map's go beside them, for the profile and climb.
    const mapHeights = await mapHeightsFor(t, read).catch(() => null);
    if (!mapHeights) return;
    await give(id, t, read, (c) => ({ mapHeights, ...measureLine({ ...c, mapHeights }) }));
    return;
  }
  const filled = await withMapHeights(t, read).catch(() => null);
  if (!filled) return;
  // Only onto the points the heights were read for; the file goes up again with them.
  const { segments } = filled;
  await give(id, t, read, (c) => ({ segments, ...measureLine({ ...c, segments }), uploaded: false }));
}

/** Writes heights read for `t` and what is measured from them; only the heights where the account's figures are as good. */
async function give(id: string, t: WholeLine, read: TileReader, made: (c: WholeLine) => Partial<SavedTrack>): Promise<void> {
  const fits = (c: WholeLine) => wantsMapHeights(c) && c.segments.length === t.segments.length;
  const from = { heightsFrom: 'map', terrain: read.edition } as const;
  const measuredOn = figuresMark(from);
  const heights = (c: WholeLine) => { const { mapHeights, segments } = made(c); return mapHeights ? { mapHeights } : { segments: segments! }; };
  const kept = await applyLine(id, (c) =>
    fits(c) && c.measuredOn !== undefined && c.measuredOn >= measuredOn ? { ...c, ...heights(c), ...from } : undefined);
  if (!kept) await edit(id, (c) => (fits(c) ? { ...c, ...made(c), ...from, measuredOn } : undefined));
}

/** What to keep of a putting right that is about to be sent: which copy it is of. */
export const repairOf = (t: AnyLine, to: number): RepairSent => ({ of: copyOf(t.updatedAt, t.measuredOn), to });
/** Whether the account was sent this for the copy it still has. */
export const repairRefused = (t: AnyLine, to: number): boolean =>
  t.repairSent?.to === to && t.repairSent.of === copyOf(t.updatedAt, t.measuredOn);

/** Whether a track's heights are the map's, of older terrain than `edition`: what is not known is old. */
export const oldHeights = (t: AnyLine, edition: number | undefined): boolean =>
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
  const t = wholeLine(id);
  if (!t || !oldHeights(t, read.edition) || t.needsFile || !t.segments.length || isLocked(t, get(viewer))) return false;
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
  await applyLine(id, (c) => {
    if (!oldHeights(c, read.edition) || c.segments.length !== t.segments.length) return undefined;
    // The region read may not reach all of a recording, which is found by its part: where it says nothing, what is kept stays.
    const had = sound(c);
    const points = mapHeights
      ? { segments: c.segments, mapHeights: mapHeights.map((s, i) => s.map((h, j) => h ?? had.mapHeights?.[i]?.[j] ?? null)) }
      : { segments: filled!.segments.map((s, i) => s.map((p, j): TrackPt => (p[2] === null ? [p[0], p[1], had.segments[i]?.[j]?.[2] ?? null, p[3]] : p))) };
    const own = { ...c, ...points, terrain: read.edition };
    const measuredOn = figuresMark(own);
    if (!read.published || (c.measuredOn ?? 0) >= measuredOn || repairRefused(c, measuredOn)) return own;
    const figures = measureLine(own);
    const changed = !!filled || (hikeOfLine(id) ? (['distanceM', 'ascentM', 'movingS'] as const) : (['distanceM', 'ascentM'] as const)).some((k) => Math.round(c[k] ?? -1) !== Math.round(figures[k] ?? -1));
    sends = changed && !c.syncError;
    return { ...own, ...figures, measuredOn, pending: c.pending || sends, uploaded: filled ? false : c.uploaded, ...(sends && !c.pending && { repairSent: repairOf(c, measuredOn) }) };
  });
  return sends;
}

/** Puts a line on this device's map or takes it off: the hike's or the route's. */
export async function setTrackVisible(id: string, visible: boolean): Promise<void> {
  const hike = hikeOfLine(id);
  await (hike ? setHikeVisible(hike.id, visible) : setRouteVisible(id, visible));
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
export const lineFigures = (t: SavedTrack): Pick<SavedTrack, 'distanceM' | 'ascentM'> =>
  t.segments.length && (t.measuredOn ?? 0) < figuresMark(t) ? walkedOf(t) : t;

/** A track's figures, each said short: climb and time only where the file has them. */
export function trackFacts(t: SavedTrack): { source: string; distance: string; climb: string | null; time: string | null } {
  const ms = takenMs(t);
  const { distanceM, ascentM } = lineFigures(t);
  return {
    source: t.source === 'imported' ? 'Imported' : 'Recorded',
    distance: formatDistance(distanceM),
    climb: ascentM === null ? null : `${Math.round(ascentM).toLocaleString('en-US')} m up`,
    time: ms > 0 ? duration(ms) : null
  };
}

/** Forgets what was read, as an app restart would. */
export async function resetTracksForTests(): Promise<void> {
  resetRoutesForTests();
  resetPointsForTests();
  noTerrain.clear();
  await resetOldTracksForTests();
}
