import {
  DIFFICULTY_GRADED, DIFFICULTY_UNGRADED, NAVIGATION_ANSWERS,
  SAFETY_ANSWERS, WATER_ANSWERS,
  type Hike, type HikeLine, type JournalPlan, type LinePart, type OwnRoute, type Review, type RouteNotes, type Visibility
} from '../data/types';
import { keptSummary } from '../library/figures';
import { partFields, pinAgain } from '../hike/move-part';
import { hasOwnRecording, lookAgain, narrower } from '../library/join';
import { asLine, moveOf, notYetTaken, pointsOf, routeOf, type OldHike, type Points } from '../library/move';
import { givenUp, replaceLibrary } from '../library/routes';
import { hikesWithPhotos } from '../photos/store';
import { get } from 'svelte/store';
import { asSummary, cleanPlan, cleanReview, convertJournal, isPlan } from './convert';
import { loadTracks, measure, trackGpx, wholeLinesOf, type AnyLine, type SavedTrack, type WholeLine } from '../tracks/store';
import { cutTo, samePart } from '../tracks/part';
import { parseGpx } from '../tracks/gpx';
import { getAllHikes, getAllRouteNotes, type Replacement, type Stored } from './db';
import { canReview, hikes as hikesNow, isLocked, notesByRoute, now, reviewProblem, scrubbed, viewer as viewerNow } from './store';
import { saDate } from './sa-date';
import type { Visit } from '../visits/store';
import type { components } from '../api/schema';

export interface Data { hikes: Hike[]; routeNotes: RouteNotes[] }
/** What an export file of version 3 or before holds: its lines are apart, still to be read (tracksOf). */
export interface OldData { hikes: OldHike[]; routeNotes: RouteNotes[]; tracks: unknown[] }
/** What one of version 4 or 5 holds: each hike with its line, whose GPX is still to be read, under the line's id, and the routes to follow (tracksOf). */
export interface FileData extends Data { gpx: Map<string, string>; routes: unknown[] }

/** A route to follow in an export file, and in one of version 3 any line, a hike's too. */
export interface ExportedTrack { id: string; name: string; source: SavedTrack['source']; addedAt: number; gpx: string }

/**
 * The viewer's and unowned lines with their points (the same lock as exportableHikes). One whose
 * points are not on the phone is fetched with `ensure`, which resolves to the filled line,
 * or undefined or throws when it cannot; those are counted in `leftOut`. No `ensure` (signed
 * out): all of them are.
 */
export async function collectLines<T extends AnyLine>(
  all: T[], viewer: string | null,
  ensure: ((id: string) => Promise<T | undefined>) | null
): Promise<{ lines: T[]; leftOut: number }> {
  const lines: T[] = [];
  let leftOut = 0;
  for (const t of all.filter((x) => !x.deleted && (x.owner === null || x.owner === viewer))) {
    let full: T | undefined = t;
    if (t.needsFile || t.segments.length === 0) {
      try {
        full = ensure ? await ensure(t.id) : undefined;
      } catch {
        full = undefined;
      }
      if (!full || full.needsFile || full.segments.length === 0) { leftOut++; continue; }
    }
    lines.push(full);
  }
  return { lines, leftOut };
}

/** A time that a Date can hold. */
const isTime = (ms: number): boolean => !Number.isNaN(new Date(ms).getTime());

/** The points in a GPX of our own; null for one that cannot be read. An export holds one line in each: its segments and marks stay together. */
function readGpx(gpx: string, name: string): { name: string } & Pick<SavedTrack, 'segments' | 'marks'> | null {
  try {
    const parsed = parseGpx(gpx, name);
    return { name: parsed[0].name, segments: parsed.flatMap((p) => p.segments), marks: parsed.flatMap((p) => p.marks) };
  } catch {
    return null;
  }
}

/**
 * The lines listed in an export (its tracks before version 4, its routes since), as tracks: on no account and waiting
 * to be sent. An entry that is malformed or whose GPX doesn't read is skipped and counted.
 */
function tracksOf(entries: unknown[]): { tracks: SavedTrack[]; skipped: number } {
  const tracks = new Map<string, SavedTrack>();
  let skipped = 0;
  for (const x of entries) {
    const t = x as Partial<ExportedTrack> | null;
    if (
      !t || typeof t.id !== 'string' || !t.id || typeof t.name !== 'string' || typeof t.gpx !== 'string' ||
      (t.source !== 'imported' && t.source !== 'recorded') || typeof t.addedAt !== 'number' || !isTime(t.addedAt)
    ) { skipped++; continue; }
    const read = readGpx(t.gpx, t.name);
    if (!read) { skipped++; continue; }
    if (tracks.has(t.id)) continue;
    const line = { ...read, name: t.name.trim() || read.name };
    tracks.set(t.id, {
      ...line, id: t.id, source: t.source, addedAt: t.addedAt, ...measure(line), visible: true, updatedAt: now(), deleted: false,
      owner: null, pending: true, uploaded: false
    });
  }
  return { tracks: [...tracks.values()], skipped };
}

/** What a file brings: hikes with their lines, routes, and the points of both that are in it. `made`: ids of the hikes that are not in it, made for its recordings. `read`: ids of the lines whose points are in it. */
interface Brought { hikes: Hike[]; routes: OwnRoute[]; points: Points[]; made: ReadonlySet<string>; read: ReadonlySet<string> }

/**
 * Reads an export file into what is on this device: the hikes and the notes by `merge`, and what is in one from before
 * version 4 by the moving rule first, as a phone's own were (library/move.ts). A route is only ever added: one that is
 * here stays as it is, and one deleted here is not brought back. What is here is read from the device and all of it
 * written in one go: what is in memory may be behind, or not have been read. Refused where the hikes could not be
 * given their lines (NotMovedError). `skipped`: the lines in the file that could not be read, and those of which their
 * hikes' marks leave nothing. Photos here are pinned again
 * on a hike that is another part of its recording by it.
 */
export async function importFile(json: string, mode: 'merge' | 'replace'): Promise<{ skipped: number }> {
  const file = parse(json);
  const listed = tracksOf('routes' in file ? file.routes : file.tracks);
  let { skipped } = listed;
  const points: Points[] = [];
  if ('routes' in file) {
    for (const [id, gpx] of file.gpx) {
      const read = readGpx(gpx, '');
      if (read) points.push({ id, segments: read.segments, marks: read.marks });
      else skipped++;
    }
  }
  // Memory follows what is written once it has been read.
  await loadTracks();
  const withPhotos = await hikesWithPhotos().catch(() => new Set<string>());
  const me = get(viewerNow);
  const read = new Set([...points, ...listed.tracks].map((t) => t.id));
  let before: Hike[] = [];
  let emptied = 0;
  await replaceLibrary((stored) => {
    before = stored.hikes;
    if (!('routes' in file)) return withFile(stored, { ...movedIn(stored, file, listed.tracks, me, withPhotos), read }, file.routeNotes, mode, me);
    const whole = [...points, ...listed.tracks.map(pointsOf)];
    const { hikes, gone, unused } = withoutEmptyParts(file.hikes, points, stored);
    emptied = gone;
    const brought: Brought = {
      hikes, routes: listed.tracks.map(routeOf), points: whole.filter((p) => !unused.has(p.id)), made: new Set(),
      read: new Set([...read].filter((id) => !unused.has(id)))
    };
    return withFile(stored, brought, file.routeNotes, mode, me);
  });
  // A recording's own hike that was not here may be the other half of a hike with no line: the join looks again.
  const had = new Set(before.filter(hasOwnRecording).map((h) => h.id));
  for (const owner of new Set([...get(hikesNow).values()].filter((h) => hasOwnRecording(h) && !had.has(h.id)).map((h) => h.owner))) await lookAgain(owner);
  for (const h of before) {
    const is = get(hikesNow).get(h.id);
    if (!is || h.deleted || is.deleted || samePart(h.line?.part, is.line?.part)) continue;
    await pinAgain(is).catch((e) => console.warn('import: photos keep their old places', e));
  }
  return { skipped: skipped + emptied };
}

/**
 * The file's hikes, each whose marks leave nothing of its recording without its line and those marks: they do not say
 * where the hike was, and the whole recording is more than it was ever shown as. A line that such a hike has here stays
 * as it is (withLineOf), with the times and the summary that are of it. `gone`: how many hikes that is. `unused`: the
 * ids of their lines that no other hike in the file has, whose points are not wanted.
 */
function withoutEmptyParts(hikes: Hike[], points: Points[], stored: Stored): { hikes: Hike[]; gone: number; unused: ReadonlySet<string> } {
  const files = new Map([...stored.points, ...points].map((p) => [p.id, p]));
  const empty = ({ line }: Hike): boolean => {
    const p = line?.part && files.get(line.fileId);
    return !!p && p.segments.some((s) => s.length > 1) && !cutTo({ segments: p.segments }, line.part).segments.length;
  };
  const gone = hikes.filter(empty);
  const used = new Set(hikes.filter((h) => !gone.includes(h)).map((h) => h.line?.fileId));
  const without = (h: Hike): Hike => {
    const next: Hike = { ...h, line: null, distanceM: null, ascentM: null, movingS: null, visible: false };
    delete next.measuredOn;
    const own = stored.hikes.find((x) => x.id === h.id && !x.deleted && x.line);
    if (own) {
      const { startedAt, finishedAt, summary } = own;
      delete next.summary;
      return { ...next, startedAt, finishedAt, ...(summary ? { summary } : {}) };
    }
    if (h.summary) {
      const { part: _p, ...summary } = h.summary;
      next.summary = { ...summary, shape: [], profile: null, passed: [] };
    }
    return next;
  };
  return {
    hikes: hikes.map((h) => (gone.includes(h) ? without(h) : h)), gone: gone.length,
    unused: new Set(gone.map((h) => h.line!.fileId).filter((id) => !used.has(id)))
  };
}

const linesHere = (stored: Stored): Map<string, WholeLine> =>
  new Map(wholeLinesOf(stored.hikes, stored.routes, new Map(stored.points.map((p) => [p.id, p]))).map((t) => [t.id, t]));

/** As the moving rule takes a line: it knows of no parts, and what it gives is written, not shown. */
const asHad = ({ whole: _, ...t }: WholeLine): SavedTrack => t;

/**
 * The hikes and lines of a file from before version 4, moved. A line that is here is taken as it is here, and one
 * whose hike was deleted here is not brought back. Such a file knows of no marks, so those here stay, with the start and
 * the finish that go with them.
 */
function movedIn(stored: Stored, file: OldData, inFile: SavedTrack[], me: string | null, withPhotos: ReadonlySet<string>): Omit<Brought, 'read'> {
  const local = new Map(stored.hikes.map((h) => [h.id, h]));
  const lines = linesHere(stored);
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
    return !l ? t : l.segments.length ? asHad(l) : { ...asHad(l), segments: t.segments, marks: t.marks, needsFile: false };
  });
  // A hike in the file may have a line that is only here.
  const has = new Set(given.map((t) => t.id));
  for (const id of wanted) if (id !== null && !has.has(id) && lines.has(id) && usable(id)) given.push(asHad(lines.get(id)!));

  const deleted = new Set([...stored.hikes, ...file.hikes].filter((h) => h.deleted).map((h) => h.id));
  const moved = moveOf(coming, given, deleted, withPhotos);
  const inTheFile = new Set(file.hikes.map((h) => h.id));
  const marked = new Map(stored.hikes.flatMap((h) => (h.line?.part && !h.deleted ? [[h.line.fileId, h] as const] : [])));
  const withMarks = (h: Hike): Hike => {
    const own = h.line && marked.get(h.line.fileId);
    return own ? { ...h, line: { ...h.line!, part: own.line!.part, partWaiting: true }, startedAt: own.startedAt, finishedAt: own.finishedAt } : h;
  };
  return {
    ...moved,
    // One of two hikes of the same recording in the file is left out, never deleted here.
    hikes: moved.hikes.filter((h) => !h.deleted || deleted.has(h.id)).map(withMarks),
    made: new Set(moved.hikes.map((h) => h.id).filter((id) => !inTheFile.has(id)))
  };
}

const samePoints = (a: Points, b: Points): boolean =>
  (a.segments === b.segments || JSON.stringify(a.segments) === JSON.stringify(b.segments)) &&
  (a.marks === b.marks || JSON.stringify(a.marks) === JSON.stringify(b.marks));

/** The bounds of a line that has been given these points, where they were not known. */
const boundsOf = (line: HikeLine, p: Points): HikeLine['bbox'] => (line.bbox.every(Number.isFinite) ? line.bbox : measure(cutTo({ segments: p.segments }, line.part)).bbox);

/**
 * The marks of a line taken from a file, where the line has others here. Read in beside what is here (`merge`), the later
 * of the two is the hiker's last word, as between two phones. Otherwise a file never makes a hike wider than it is here:
 * the narrower of the two on each side, so what was cut off here stays off, whatever the file says or does not know
 * of marks (one from before version 5 knows of none), and what the file cut off goes. Those here stay as they are where
 * the file's are no narrower; any others are said now, later than both, for the account goes by the later. Of the same
 * ends, the later is kept. Both ends are this phone's word then (HikeLine.partKept).
 */
function marksOf(line: HikeLine, here: LinePart | undefined, mode: 'merge' | 'replace'): Pick<HikeLine, 'part' | 'partWaiting'> {
  const { part } = line;
  if (!here) return part ? { part, partWaiting: true } : {};
  if (part && part.movedAt > here.movedAt && (mode === 'merge' || samePart(part, here))) return { part, partWaiting: true };
  if (samePart(part, here)) return { part: here, partWaiting: true };
  const ends = narrower(part ?? { from: null, to: null }, here);
  if (samePart(ends, here)) return { part: here, partWaiting: true };
  if (part && samePart(ends, part) && part.movedAt > here.movedAt) return { part, partWaiting: true };
  return { part: { ...ends, movedAt: Math.max(Date.parse(now()), here.movedAt + 1, (part?.movedAt ?? -Infinity) + 1) }, partWaiting: true };
}

/**
 * The hike a file brought (`file`), once its line has other marks than the file's (`next`, marksOf): its start, its finish,
 * its figures and its line's times and box are of the part that the hike is now, not of the file's. As they are here,
 * where those are the marks here; else measured on the points, as when the hiker moves an end (partFields).
 */
function cutAs(file: Hike & { line: HikeLine }, next: Hike & { line: HikeLine }, points: Points | undefined, own: Hike | undefined): Hike & { line: HikeLine } {
  const { part } = next.line;
  if (!part || samePart(part, file.line.part)) return next;
  if (own && !own.deleted && own.line?.fileId === next.line.fileId && samePart(own.line.part, part)) {
    const { distanceM, ascentM, movingS, measuredOn, startedAt, finishedAt, summary } = own;
    const { startedAt: from, endedAt: to, bbox } = own.line;
    const as: Hike & { line: HikeLine } = { ...next, distanceM, ascentM, movingS, measuredOn, startedAt, finishedAt, summary, line: { ...next.line, startedAt: from, endedAt: to, bbox } };
    if (measuredOn === undefined) delete as.measuredOn;
    if (!summary) delete as.summary;
    return as;
  }
  const fields = points ? partFields(file, points, part) : null;
  if (!fields) return next;
  const { startedAt, endedAt, bbox } = fields.line!;
  const { distanceM, ascentM, movingS, measuredOn } = fields;
  const as: Hike & { line: HikeLine } = { ...next, distanceM, ascentM, movingS, measuredOn, startedAt: fields.startedAt, finishedAt: fields.finishedAt, line: { ...next.line, startedAt, endedAt, bbox } };
  if (measuredOn === undefined) delete as.measuredOn;
  return as;
}

/** The hike as the file has it, with the line it has here and all that is measured on it: the figures, and the summary's pace and profile. */
function withOwnLine(h: Hike, own: Hike): Hike {
  const { line, distanceM, ascentM, movingS, measuredOn, visible, summary } = own;
  const next: Hike = { ...h, line, distanceM, ascentM, movingS, measuredOn, visible, summary, pending: true };
  if (!summary) delete next.summary;
  return line?.part ? { ...next, startedAt: own.startedAt, finishedAt: own.finishedAt } : next;
}

/** What is on the device once `brought` is read into it. Pure. */
function withFile(stored: Stored, brought: Brought, routeNotes: RouteNotes[], mode: 'merge' | 'replace', me: string | null): Replacement {
  const local = new Map(stored.hikes.map((h) => [h.id, h]));
  const here = new Map(stored.points.map((p) => [p.id, p]));
  const lines = linesHere(stored);
  const routes = new Map(stored.routes.map((r) => [r.id, r]));
  const inFile = new Map(brought.points.map((p) => [p.id, p]));
  // `merge` hands on the line of the hike it takes one from as it is.
  const fileLines = new Map(brought.hikes.flatMap((h) => (h.line ? [[h.line, h.line.fileId] as const] : [])));
  const merged = merge({ hikes: stored.hikes, routeNotes: [...notesByRoute(stored.routeNotes).values()] }, { hikes: brought.hikes, routeNotes }, mode, me);

  const points: Points[] = [];
  /**
   * A line held back here from those its hike is shared with (HikeLine.held) is held back still, and the hiker told so,
   * whatever file the hike comes back in: a file says nothing of it (lessOwn), and read in, the line would go to them.
   */
  const heldStill = (next: Hike & { line: HikeLine }, visible = next.visible): Hike => {
    const own = local.get(next.id);
    return own && !own.deleted && own.line?.fileId === next.line.fileId && own.line.held === 'shared'
      ? { ...next, visible, line: { ...next.line, held: 'shared' }, notTaken: 'line' } : { ...next, visible };
  };
  /** The hike with its line as it is on this device: the points here stay, unless the file's hike is taken and brings others. */
  const settled = (h: Hike & { line: HikeLine }): Hike => {
    const { line } = h;
    const [l, kept, p] = [lines.get(line.fileId), here.get(line.fileId), inFile.get(line.fileId)];
    const ofFile = fileLines.has(line);
    // Another account's hike is left as it is.
    if (!ofFile && isLocked(h, me)) return h;
    if (p && (ofFile ? !kept || !samePoints(p, kept) : !kept)) {
      points.push(p);
      if (ofFile) return heldStill(cutAs(h, { ...h, line: { ...line, ...marksOf(line, l?.part, mode), bbox: boundsOf(line, p), needsFile: false }, visible: l?.visible ?? h.visible }, p, local.get(h.id)));
      // The heights are those of the points that came.
      const theirs = [...fileLines.keys()].find((x) => x.fileId === line.fileId);
      return { ...h, line: { ...line, bbox: boundsOf(line, p), heightsFrom: theirs?.heightsFrom, terrain: theirs?.terrain, needsFile: false } };
    }
    if (!ofFile) return h;
    if (!l) return { ...h, line: { ...line, needsFile: !kept } };
    const own = asLine(l);
    const marks = marksOf(line, l.part, mode);
    // Its times and box are the part's: where that is another in the file, and is taken, they come with it.
    const ofPart = samePart(marks.part, l.part) ? {} : { startedAt: line.startedAt, endedAt: line.endedAt, bbox: kept ? boundsOf(line, kept) : line.bbox };
    return heldStill(cutAs(h, { ...h, line: notYetTaken({ ...own.line!, ...ofPart, ...marks })! }, kept, local.get(h.id)) as Hike & { line: HikeLine }, own.visible);
  };

  // A line is one hike's: that of the one that has it here, else of the hiker's own before the one made for the
  // recording (under its id), else the first in the file's order.
  const place = ({ id, line }: Hike) => (line && local.get(id)?.line?.fileId === line.fileId ? 0 : id === line?.fileId ? 2 : 1);
  const inOrder = (all: Hike[]) => [...all].sort((a, b) => place(a) - place(b));

  // A hike gives up the line it has here only for one that the file brings the points of, or that has its points here
  // where its own has none, and that is nobody else's here: what it has may be nowhere else. One that keeps its line may be the one another was to have it from.
  let ordered = inOrder(merged.hikes);
  for (let settling = true; settling;) {
    settling = false;
    const holder = new Map<string, string>();
    for (const h of ordered) if (!h.deleted && h.line && !holder.has(h.line.fileId)) holder.set(h.line.fileId, h.id);
    ordered = inOrder(ordered.map((h) => {
      const own = local.get(h.id);
      if (h.deleted || !h.line || !own?.line || own.line.fileId === h.line.fileId) return h;
      const { fileId } = h.line;
      const route = routes.get(fileId);
      const drawn = brought.read.has(fileId) || (here.has(fileId) && !here.has(own.line.fileId));
      if (drawn && holder.get(fileId) === h.id && (!route || route.deleted)) return h;
      settling = true;
      return withOwnLine(h, own);
    }));
  }

  const holders = new Set<string>();
  const hikes = ordered.flatMap((h): Hike[] => {
    const { line } = h;
    if (!line || h.deleted) return [h];
    const l = lines.get(line.fileId);
    // Another account's here is not the file's to give.
    if (!holders.has(line.fileId) && !(fileLines.has(line) && l && isLocked(l, me))) {
      holders.add(line.fileId);
      const { leftPart: _l, ...rest } = h;
      return [settled({ ...rest, line })];
    }
    // Made for a recording that is another's here: the same walk twice.
    if (brought.made.has(h.id) && !local.has(h.id)) return [];
    const without: Hike = { ...h, line: null, visible: false };
    delete without.measuredOn;
    return [without];
  }).map((h): Hike => {
    const own = local.get(h.id);
    // The file does not say what this phone knows of a hike with no line: that it has had one, and that it waits to be deleted.
    return h.line || !own || own === h ? h : { ...h, ...((own.line || own.lineKnown) && { lineKnown: true }), ...(own.joinedTo && !h.deleted && { joinedTo: own.joinedTo }) };
  });

  // One deleted here and not yet on the account is not sent as such either: the hike's file would go with it.
  const taken = [...holders].flatMap((id) => { const r = routes.get(id); return r && (!r.deleted || r.pending) ? [r] : []; });
  const added = brought.routes.filter((r) => !r.deleted && !holders.has(r.id) && !routes.has(r.id))
    .map((r): OwnRoute => ({ ...r, owner: r.owner ?? me, pending: true }));
  return {
    hikes, routeNotes: merged.routeNotes,
    routes: [...added, ...taken.flatMap((r) => givenUp(r) ?? [])], routesGone: taken.filter((r) => !givenUp(r)).map((r) => r.id),
    points: [...points, ...added.flatMap((r) => (here.has(r.id) ? [] : (inFile.get(r.id) ?? [])))]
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
 * only unowned hikes: the same lock an import applies (see merge). Not one that gave its recording to another and waits to be deleted.
 */
export function exportableHikes<H extends Pick<Hike, 'deleted' | 'owner' | 'joinedTo'>>(all: H[], viewer: string | null): H[] {
  return all.filter((h) => !h.deleted && !h.joinedTo && (h.owner === null || h.owner === viewer));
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
interface Exporting {
  routeNotes: RouteNotes[];
  visits?: ExportedVisit[]; words?: ExportedWords; premium?: components['schemas']['PremiumRecord'];
}

const exportedLine = (t: AnyLine): ExportedTrack => ({ id: t.id, name: t.name, source: t.source, addedAt: t.addedAt, gpx: trackGpx(t) });

const fileOf = (version: 3 | 5, d: Exporting, own: object): string => JSON.stringify({
  version, exportedAt: new Date().toISOString(), ...own,
  routeNotes: d.routeNotes.map(({ owner: _o, pending: _p, syncError: _s, ...rest }) => rest),
  visits: d.visits ?? [], comments: d.words?.comments ?? [], reactions: d.words?.reactions ?? [], premium: d.premium
}, null, 2);

/** What this phone alone keeps of a hike, in either version. */
function lessOwn<H extends Hike | OldHike>(h: H) {
  const { owner: _o, pending: _p, syncError: _s, mapPictureCurrent: _m, routeFirstWaiting: _w, repairSent: _r, showEndsChosen: _e, hideEndsChosen: _h, nextTryAt: _n, attempts: _a, fetchFirst: _f, removedFile: _l, leftPart: _k, lineKnown: _q, notTaken: _t, joinedTo: _j, left: _x, ...rest } = h;
  return rest;
}

/**
 * The export file: each hike with its figures, its line and the line's GPX, and the routes to follow. The GPX is of the
 * whole recording, and the line says which part of it is the hike. `lines`: with their points (collectLines). A hike whose points are not in it has no GPX.
 */
export function serialize(d: Exporting & { hikes: Hike[]; lines?: WholeLine[] }): string {
  const lines = new Map((d.lines ?? []).map((t) => [t.id, t]));
  const walked = new Set<string>();
  const hikes = d.hikes.filter((h) => !h.deleted).map((h) => {
    const { line, lineRemoved: _l, visible: _v, ...rest } = lessOwn(h);
    if (!line) return { ...rest, line };
    const { fileId, source, startedAt, endedAt, bbox, heightsFrom, terrain, part } = line;
    walked.add(fileId);
    const full = lines.get(fileId);
    // Kept beside a recording's own, the map's heights are not in the file, and are read again where it is imported.
    const heights = full?.mapHeights ? {} : { heightsFrom, terrain };
    return { ...rest, line: { fileId, source, startedAt, endedAt, bbox, ...heights, part }, gpx: full && trackGpx(full) };
  });
  return fileOf(5, d, { hikes, routes: [...lines.values()].filter((t) => !walked.has(t.id)).map(exportedLine) });
}

/** The export of hikes that have not been given their lines (library/move-stores.ts), as it was then: version 3. */
export function serializeOld(d: Exporting & { hikes: OldHike[]; lines?: SavedTrack[] }): string {
  return fileOf(3, d, { hikes: d.hikes.filter((h) => !h.deleted).map(lessOwn), tracks: (d.lines ?? []).map(exportedLine) });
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
function v3Fields(h: Record<string, unknown>, version: 2 | 3, bare: boolean): Pick<OldHike, 'routeId' | 'title' | 'description' | 'hideEnds' | 'trackId'> | null {
  if (version === 2) {
    if (typeof h.routeId !== 'string') return null;
    return { routeId: h.routeId, title: '', description: '', hideEnds: true, trackId: null };
  }
  if (
    !isStrOrNull(h.routeId) || typeof h.title !== 'string' || typeof h.description !== 'string' ||
    typeof h.hideEnds !== 'boolean' || !isStrOrNull(h.trackId)
  ) return null;
  // What the server asks of a hike: a route, a title or a track.
  if (!bare && h.routeId === null && h.title.trim() === '' && h.trackId === null) return null;
  return {
    routeId: h.routeId as string | null, title: h.title, description: h.description,
    hideEnds: h.hideEnds, trackId: h.trackId as string | null
  };
}

/** `bare`: one with no route, title or track is taken too. */
function toHike(x: unknown, version: 2 | 3, bare = false): OldHike | null {
  if (typeof x !== 'object' || x === null) return null;
  const h = x as Record<string, unknown>;
  const fields = v3Fields(h, version, bare);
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
    if (reviewProblem(hike.review) || !canReview(hike, saDate(Date.now()))) return null;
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

/** The marks of a line, still to be sent; undefined when malformed: read as none, the hike would be the whole recording. */
function toPart(x: unknown): Pick<HikeLine, 'part' | 'partWaiting'> | undefined {
  if (x === undefined || x === null) return {};
  if (typeof x !== 'object') return undefined;
  const { from, to, movedAt } = x as Record<string, unknown>;
  const isAt = (v: unknown): v is number => typeof v === 'number' && isTime(v);
  if ((from !== null && !isAt(from)) || (to !== null && !isAt(to)) || !isAt(movedAt) || (from !== null && to !== null && from > to)) return undefined;
  return { part: { from, to, movedAt }, partWaiting: true };
}

/** A hike's line in a version 4 or 5 file, without its points; undefined when malformed. */
function toLine(x: unknown): HikeLine | null | undefined {
  if (x === null) return null;
  if (typeof x !== 'object') return undefined;
  const { fileId, source, startedAt, endedAt, bbox, heightsFrom, terrain, part } = x as Record<string, unknown>;
  const isNumOrNull = (v: unknown) => v === null || typeof v === 'number';
  // One that no Date can hold is left blank: the points are none the worse for it.
  const time = (v: unknown) => (typeof v === 'number' && isTime(v) ? v : null);
  if (
    typeof fileId !== 'string' || !fileId || (source !== 'recorded' && source !== 'imported') || !isNumOrNull(startedAt) || !isNumOrNull(endedAt) ||
    !Array.isArray(bbox) || bbox.length !== 4 || !bbox.every(isNumOrNull)
  ) return undefined;
  const marks = toPart(part);
  if (!marks) return undefined;
  const line: HikeLine = {
    ...marks, fileId, source, startedAt: time(startedAt), endedAt: time(endedAt),
    // JSON has no Infinity: a line whose points were never here has no bounds.
    bbox: bbox.includes(null) ? [Infinity, Infinity, -Infinity, -Infinity] : (bbox as HikeLine['bbox']), uploaded: false, needsFile: true
  };
  if (heightsFrom === 'map') line.heightsFrom = 'map';
  if (typeof terrain === 'number') line.terrain = terrain;
  return line;
}

function toWalk(x: unknown): Hike | null {
  if (typeof x !== 'object' || x === null) return null;
  const h = x as Record<string, unknown>;
  const line = toLine(h.line);
  if (line === undefined || ![h.distanceM, h.ascentM, h.movingS, h.measuredOn].every(isNum) || !isStr(h.gpx)) return null;
  // All else is as it was in version 3, but a hike that had only its line may have lost it.
  const old = toHike({ ...h, trackId: line?.fileId ?? null }, 3, true);
  if (!old) return null;
  const { trackId: _, summary, ...rest } = old;
  const figure = (v: unknown) => (v ?? null) as number | null;
  const hike: Hike = {
    ...rest, line: old.deleted ? null : line, distanceM: figure(h.distanceM), ascentM: figure(h.ascentM), movingS: figure(h.movingS), visible: !old.deleted && line !== null
  };
  if (typeof h.measuredOn === 'number') hike.measuredOn = h.measuredOn;
  if (summary?.actual) hike.summary = keptSummary(summary);
  return hike;
}

/** Reads an export file of any version. The lines in it are left as they are written (importFile). */
export function parse(json: string): OldData | FileData {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    throw new Error('Not valid JSON.');
  }
  if (typeof data !== 'object' || data === null) throw new Error('Not a Spoorsny export.');
  const obj = data as { version?: unknown; entries?: unknown; hikes?: unknown; routeNotes?: unknown; tracks?: unknown; routes?: unknown };

  if (obj.version === 1 && Array.isArray(obj.entries)) {
    return { ...convertJournal(obj.entries, now(), () => crypto.randomUUID()), tracks: [] };
  }
  const { version } = obj;
  if ((version === 2 || version === 3 || version === 4 || version === 5) && Array.isArray(obj.hikes) && Array.isArray(obj.routeNotes)) {
    const routeNotes = whole(obj.routeNotes.map(toNotes));
    if (version === 2 || version === 3) {
      return { hikes: whole(obj.hikes.map((x) => toHike(x, version))), routeNotes, tracks: Array.isArray(obj.tracks) ? obj.tracks : [] };
    }
    const hikes = whole(obj.hikes.map(toWalk));
    const gpx = new Map<string, string>();
    (obj.hikes as { gpx?: string | null }[]).forEach((x, i) => {
      const { line } = hikes[i];
      if (line && typeof x.gpx === 'string') gpx.set(line.fileId, x.gpx);
    });
    return { hikes, routeNotes, gpx, routes: Array.isArray(obj.routes) ? obj.routes : [] };
  }
  throw new Error('Not a Spoorsny export.');
}

/** All of them, or none is taken. */
function whole<T>(all: (T | null)[]): T[] {
  if (all.some((x) => x === null)) throw new Error('The file contains a malformed hike.');
  return all as T[];
}

function newer<T extends { updatedAt: string }>(a: T | undefined, b: T): T {
  // Compare as instants: "…:05Z" and "…:05.500Z" sort wrongly as strings.
  return a && Date.parse(a.updatedAt) > Date.parse(b.updatedAt) ? a : b;
}

/**
 * The hike that wins, with what the other copy of it has that is better: its line, where it has none itself and the
 * hiker did not remove it (a file may be without its line), and the figures of the same line, where they have a
 * greater mark. Those go by the mark alone, whichever is the later (figuresMark in tracks/walked.ts). Of two parts of a
 * line that differ, the one moved later is taken (`merge` only), with the times and figures that are of it. `fromFile`: `other` is the file's.
 */
function withLineOf(win: Hike, other: Hike | undefined, mode: 'merge' | 'replace', fromFile: boolean): Hike {
  if (win.lineRemoved || win.deleted || !other?.line) return win;
  const { line, distanceM, ascentM, movingS, measuredOn, visible } = other;
  const figures = { distanceM, ascentM, movingS, measuredOn, pending: true };
  const walked = { startedAt: other.startedAt, finishedAt: other.finishedAt };
  if (!win.line) return { ...win, line, ...figures, visible, ...(line.part ? walked : {}) };
  if (win.line.fileId !== line.fileId) return win;
  if (!samePart(win.line.part, line.part)) {
    if (mode === 'replace' || (line.part?.movedAt ?? -Infinity) <= (win.line.part?.movedAt ?? -Infinity)) return win;
    // What is taken from here is here as it is; what is taken from the file is still to be sent, on the line that is here.
    return { ...win, line: fromFile ? { ...win.line, part: line.part, partWaiting: true, startedAt: line.startedAt, endedAt: line.endedAt, bbox: line.bbox } : line, ...figures, ...walked };
  }
  if ((measuredOn ?? -1) <= (win.measuredOn ?? -1)) return win;
  return { ...win, ...figures };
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
    hikes.set(h.id, withLineOf(win, win === h ? local : h, mode, win !== h));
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
export function replaceEffect(current: Data, incoming: { hikes: { id: string }[]; routeNotes: RouteNotes[] }, viewer: string | null): { hikes: number; notes: number; fromAccount: number } {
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
