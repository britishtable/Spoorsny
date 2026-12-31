/**
 * Moving where a hike starts and ends on its recording. The recording keeps every point: what changes is which part of
 * it is the hike, and with that the line, the figures, the times, what the hike came to and where its photos are.
 */
import { get } from 'svelte/store';
import type { Hike, HikeLine, LinePart, PartEnds } from '../data/types';
import { beforeWrite } from '../journal/db';
import { hikes, isLocked, LockedHikeError, now, setSummary, updateHike, viewer } from '../journal/store';
import { measuredSummary } from '../library/figures';
import type { Points } from '../library/move';
import { pointsHere } from '../library/points';
import { pinFor, type Pin } from '../photos/pin';
import { loadPhotos, photoRecords, updatePhoto } from '../photos/store';
import { measure, timesOf } from '../tracks/measure';
import { cutTo, samePart } from '../tracks/part';
import { figuresMark, loadTracks, trackRecords } from '../tracks/store';
import { summaryNow, trackOf } from './summary-view';

/** The points of its recording are not here, so there is nothing to move an end along. */
export class NotOnThisPhoneError extends Error {
  constructor() {
    super("This hike's line isn't on this phone.");
    this.name = 'NotOnThisPhoneError';
  }
}

/** Fewer than two points would be left. */
export class NothingLeftError extends Error {
  constructor() {
    super('That would leave nothing of the hike.');
    this.name = 'NothingLeftError';
  }
}

type PartFields = Pick<Hike, 'line' | 'distanceM' | 'ascentM' | 'movingS' | 'measuredOn' | 'startedAt' | 'finishedAt'>;

/**
 * The fields a hike has for this part of the points given: line, figures, startedAt, finishedAt; null when under two
 * points are left. Its start or its finish moves only on the side whose mark is another now: to the mark, or to the
 * recording's own first or last time where there is none. A hike that says no time still says none: the line's are not its own.
 */
export function partFields(hike: Hike & { line: HikeLine }, points: Points, part: LinePart): PartFields | null {
  const cut = cutTo({ segments: points.segments, mapHeights: points.mapHeights }, part);
  if (cut.segments.reduce((n, s) => n + s.length, 0) < 2) return null;
  const { startedAt, endedAt, bbox, distanceM, ascentM, movingS } = measure(cut);
  const whole = timesOf(points.segments);
  const old = hike.line.part;
  const moved = (was: string | null, from: number | null, to: number | null, end: number | null): string | null => {
    const at = to ?? end;
    return was === null || from === to || at === null ? was : new Date(at).toISOString();
  };
  return {
    line: { ...hike.line, startedAt, endedAt, bbox, part, partWaiting: true },
    distanceM, ascentM, movingS, measuredOn: figuresMark(hike.line),
    startedAt: moved(hike.startedAt, old?.from ?? null, part.from, whole.startedAt),
    finishedAt: moved(hike.finishedAt, old?.to ?? null, part.to, whole.endedAt)
  };
}

const samePin = (a: Pin | null, b: Pin | null): boolean =>
  a === b || (a !== null && b !== null && a.lon === b.lon && a.lat === b.lat && a.alongM === b.alongM);

/** Pins the hike's photos to its part: by when they were taken, else where they were if that is on it, else nowhere. */
async function pinAgain(hike: Hike): Promise<void> {
  const part = trackOf(hike, get(trackRecords));
  if (!part) return;
  await loadPhotos();
  for (const p of get(photoRecords)) {
    if (p.hikeId !== hike.id || p.deleted) continue;
    const pin = pinFor(part.segments, p.takenAt === null ? null : Date.parse(p.takenAt), p.pin);
    if (samePin(pin, p.pin)) continue;
    await updatePhoto(p.id, { pin }).catch((e) => console.warn('hike: a photo keeps its old place', e));
  }
}

/**
 * Moves where a hike starts and ends. Throws LockedHikeError, NotOnThisPhoneError, NothingLeftError (under two points),
 * and changes nothing then. The hike is written once, with its line and its figures; what follows from it is written
 * after, and where that fails the move stands: the summary is made again as it is read (summaryNow).
 */
export async function movePart(hikeId: string, ends: PartEnds): Promise<void> {
  await Promise.all([loadTracks(), beforeWrite()]);
  // From here to the write nothing waits, so the hike is the one that is changed.
  const hike = get(hikes).get(hikeId);
  if (!hike) throw new Error(`No hike ${hikeId}.`);
  if (isLocked(hike, get(viewer))) throw new LockedHikeError();
  const { line } = hike;
  const points = line && get(pointsHere).get(line.fileId);
  if (!line || !points) throw new NotOnThisPhoneError();
  if (samePart(ends, line.part)) return;
  // Later than the last, even by a clock that is behind: the later of two moves is the one that counts.
  const movedAt = Math.max(Date.parse(now()), (line.part?.movedAt ?? -Infinity) + 1);
  const fields = partFields({ ...hike, line }, points, { from: ends.from, to: ends.to, movedAt });
  if (!fields) throw new NothingLeftError();
  const { startedAt, finishedAt, ...taken } = fields;
  await updateHike(hikeId, { startedAt, finishedAt }, { fields: { ...taken, visible: hike.visible } });

  const moved = get(hikes).get(hikeId)!;
  try {
    const summary = summaryNow(moved, trackOf(moved, get(trackRecords)));
    if (summary && summary !== measuredSummary(moved)) await setSummary(hikeId, summary);
    await pinAgain(moved);
  } catch (e) {
    console.warn('hike: after moving its ends', e);
  }
}
