/**
 * Moving where a hike starts and ends on its recording. The recording keeps every point: what changes is which part of
 * it is the hike, and with that the line, the figures, the times, what the hike came to and where its photos are.
 */
import { get } from 'svelte/store';
import type { Hike, HikeLine, LinePart, PartEnds } from '../data/types';
import { beforeWrite } from '../journal/db';
import { hikes, isLocked, LockedHikeError, now, takePart, viewer } from '../journal/store';
import { keptSummary, measuredSummary } from '../library/figures';
import { haversineM } from '../map/snap';
import type { Points } from '../library/move';
import { pointsHere } from '../library/points';
import { pinFor, type Pin } from '../photos/pin';
import { applyServerPhoto, loadPhotos, photoRecords } from '../photos/store';
import { measure, timesOf } from '../tracks/measure';
import { cutTo, samePart } from '../tracks/part';
import { figuresMark, linesOf, loadTracks, trackRecords } from '../tracks/store';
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
  // Both ends are said by whoever asks for these: which of them the hiker moved, only movePart knows.
  const { partKept: _k, ...line } = hike.line;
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
    line: { ...line, startedAt, endedAt, bbox, part, partWaiting: true },
    distanceM, ascentM, movingS, measuredOn: figuresMark(hike.line),
    startedAt: moved(hike.startedAt, old?.from ?? null, part.from, whole.startedAt),
    finishedAt: moved(hike.finishedAt, old?.to ?? null, part.to, whole.endedAt)
  };
}

/** The end of marks still to be sent that the hiker did not move here (HikeLine.partKept); undefined where both are this phone's word. */
export const keptSide = (line: HikeLine): 'from' | 'to' | undefined =>
  line.partWaiting && line.part && line.partKept?.movedAt === line.part.movedAt ? line.partKept.side : undefined;

/**
 * Which end stays unmoved here once the hiker has moved to `ends`. Of marks the account has answered for, it is the one
 * that is where it was. Of marks still waiting, it is the one that was unmoved before and is again: an end moved here once
 * is this phone's word until the account has it.
 */
function unmoved(line: HikeLine, ends: PartEnds): 'from' | 'to' | undefined {
  const same = (['from', 'to'] as const).filter((k) => ends[k] === (line.part?.[k] ?? null));
  if (same.length !== 1) return undefined;
  return !line.partWaiting || keptSide(line) === same[0] ? same[0] : undefined;
}

/** To half a metre: found on the line again, a pin is not where it was to the last digit. */
const samePin = (a: Pin | null, b: Pin | null): boolean =>
  a === b || (a !== null && b !== null && haversineM([a.lon, a.lat], [b.lon, b.lat]) < 0.5 && Math.abs(a.alongM - b.alongM) < 0.5);

/**
 * Pins the hike's photos to its part: by when they were taken, else where they were if that is on it, else nowhere.
 * One taken outside an end that the hiker moved has no place on it, however near that end: the minutes of slack are
 * for an end that is the recording's own.
 * Each phone finds the pins for itself, so the photo is no later for it and is not sent: a caption changed on another
 * phone before the marks would be lost to it. What others are given of a pin outside the part, the account sees to.
 */
export async function pinAgain(hike: Hike): Promise<void> {
  const part = trackOf(hike, get(trackRecords));
  if (!part) return;
  await loadPhotos();
  for (const p of get(photoRecords)) {
    if (p.hikeId !== hike.id || p.deleted) continue;
    const pin = pinFor(part.segments, p.takenAt === null ? null : Date.parse(p.takenAt), p.pin, hike.line?.part);
    if (samePin(pin, p.pin)) continue;
    await applyServerPhoto(p.id, (c) => (c && !c.deleted ? { ...c, pin } : undefined)).catch((e) => console.warn('hike: a photo keeps its old place', e));
  }
}

/**
 * Moves where a hike starts and ends; an end not given stays where it is at the moment of writing. Throws LockedHikeError, NotOnThisPhoneError, NothingLeftError (under two points),
 * and changes nothing then. The hike is written once, with its line, figures and summary, and is no later for it
 * (takePart). Its photos are written after, and where that fails the move stands.
 */
export async function movePart(hikeId: string, to: Partial<PartEnds>): Promise<void> {
  await Promise.all([loadTracks(), beforeWrite()]);
  // From here to the write nothing waits, so the hike is the one that is changed.
  const hike = get(hikes).get(hikeId);
  if (!hike) throw new Error(`No hike ${hikeId}.`);
  if (isLocked(hike, get(viewer))) throw new LockedHikeError();
  const { line } = hike;
  const points = line && get(pointsHere).get(line.fileId);
  if (!line || !points) throw new NotOnThisPhoneError();
  const ends: PartEnds = {
    from: to.from === undefined ? (line.part?.from ?? null) : to.from,
    to: to.to === undefined ? (line.part?.to ?? null) : to.to
  };
  if (samePart(ends, line.part)) return;
  // Later than the last, even by a clock that is behind: the later of two moves is the one that counts.
  const movedAt = Math.max(Date.parse(now()), (line.part?.movedAt ?? -Infinity) + 1);
  const fields = partFields({ ...hike, line }, points, { from: ends.from, to: ends.to, movedAt });
  if (!fields) throw new NothingLeftError();
  const side = unmoved(line, ends);
  if (side) fields.line = { ...fields.line!, partKept: { side, movedAt } };
  const next: Hike = { ...hike, ...fields };
  const summary = summaryNow(next, trackOf(next, linesOf([next], [], get(pointsHere))));
  await takePart(hikeId, { ...fields, ...(summary && summary !== measuredSummary(next) ? { summary: keptSummary(summary) } : {}) });
  await pinAgain(get(hikes).get(hikeId)!).catch((e) => console.warn('hike: after moving its ends', e));
}
