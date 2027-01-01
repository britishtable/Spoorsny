/**
 * Hikes that "ended earlier" split from their recordings, before a hike could be a part of one: the hiker's own, with no
 * line, and one made for the recording. Once on each phone, for each account and for hikes on none, the two become one:
 * the hiker's hike has the recording, and ends on it where it did. The recording keeps every point.
 *
 * On an account the join is undone at the start of the next run where the account has not answered for it
 * (takeApartUnsent), and made again once all is heard: a hike is never given its line on what was known of it earlier.
 */
import { get } from 'svelte/store';
import type { Hike, HikeLine, LinePart, PartEnds } from '$lib/data/types';
import { partFields, pinAgain } from '$lib/hike/move-part';
import { summaryNow, trackOf } from '$lib/hike/summary-view';
import { beforeWrite, getMeta } from '$lib/journal/db';
import { saDate } from '$lib/journal/sa-date';
import { applyHikes, hikes, now, scrubbed } from '$lib/journal/store';
import { hikesWithPhotos } from '$lib/photos/store';
import { timesOf } from '$lib/tracks/measure';
import { cutTo, samePart } from '$lib/tracks/part';
import { linesOf, loadTracks } from '$lib/tracks/store';
import { keptSummary } from './figures';
import { untouched, type Points } from './move';
import { pointsHere } from './points';
import { pairs, spanOf, type Span } from './rule';

export interface Join { hikeId: string; madeId: string; part: LinePart }

/** A join the account has yet to answer for, or whose made hike is still there: with both hikes as they were. */
interface Waiting extends Join { hike: Hike; made: Hike }

/** Whether the step is done, and what of it waits; for hikes on no account under "none". */
const doneKey = (me: string | null) => `joined:${me ?? 'none'}`;
const waitingKey = (me: string | null) => `joinedAway:${me ?? 'none'}`;

/** What is in both: the later start and the earlier finish. */
export function narrower(a: PartEnds, b: PartEnds | undefined): PartEnds {
  const pick = (of: (...n: number[]) => number, x: number | null, y: number | null) => (x === null ? y : y === null ? x : of(x, y));
  return { from: pick(Math.max, a.from, b?.from ?? null), to: pick(Math.min, a.to, b?.to ?? null) };
}

/** The marks left on a hike by its line, if that was the one of this file. */
const leftOf = (h: Hike, fileId: string): LinePart | undefined => (h.leftPart?.fileId === fileId ? h.leftPart : undefined);

/** The marks set on a hike made for a recording: those of its line, or those it kept when it lost it. */
const marksOf = (made: Hike): LinePart | undefined => made.line?.part ?? leftOf(made, made.id);

/** Never had a line, as far as it says. One that had is not given another. */
const neverHadLine = (h: Hike): boolean =>
  h.line === null && !h.lineRemoved && !h.leftPart && h.distanceM === null && !h.summary?.shape.length;

/** When the recording was walked, all of it where its points are here. */
function recordedOf(h: Hike & { line: HikeLine }, points: Points | undefined): Span[] {
  const { startedAt, endedAt } = points ? timesOf(points.segments) : h.line;
  return startedAt === null || endedAt === null ? [] : [{ id: h.id, start: startedAt, end: endedAt, day: saDate(startedAt) }];
}

/**
 * Pure. What to join of these hikes, whose points are here. A hike and a recording are first matched by the moving rule
 * among all that could be a pair, and then left as they are where either may not be joined: another is never taken instead.
 * A hike that is shared is left: whoever may open it would be given its line, which they have not been.
 */
export function joinsOf(list: Hike[], points: ReadonlyMap<string, Points>, withPhotos: ReadonlySet<string>): Join[] {
  const live = new Map(list.filter((h) => !h.deleted).map((h) => [h.id, h]));
  const all = [...live.values()];
  const own = all.flatMap((h) => (neverHadLine(h) ? spanOf(h) ?? [] : []));
  const recorded = all.flatMap((h) => (h.line?.source === 'recorded' && h.line.fileId === h.id ? recordedOf({ ...h, line: h.line }, points.get(h.id)) : []));
  return pairs(own, recorded).flatMap(({ hikeId, trackId: madeId }): Join[] => {
    const [hike, made, line] = [live.get(hikeId)!, live.get(madeId)!, points.get(madeId)];
    // A route the hiker put it on is something they did with it too.
    if (!line || hike.visibility !== 'PRIVATE' || !untouched(made, withPhotos) || (made.routeId !== null && made.routeId !== hike.routeId)) return [];
    if (all.some((h) => h !== made && h.line?.fileId === madeId)) return [];
    const { start, end } = spanOf(hike)!;
    const times = line.segments.flatMap((s) => s.flatMap((p) => p[3] ?? []));
    const marks = marksOf(made);
    const part: LinePart = {
      ...narrower({ from: times.some((t) => t < start) ? start : null, to: times.some((t) => t > end) ? end : null }, marks),
      // The same on every phone, and before any move of the hiker's own; later than the made hike's, whose marks the
      // account would give this one otherwise.
      movedAt: marks ? Math.max(end, marks.movedAt) + 1 : end
    };
    return cutTo({ segments: line.segments }, part).segments.length ? [{ hikeId, madeId, part }] : [];
  });
}

/** With its summary of its part: made without the line, or of another part, it says nothing of this one. */
function summarised(h: Hike): Hike {
  if (!h.summary) return h;
  // No part is at no time at all, so that it is made again whatever part this is.
  const old: Hike = { ...h, summary: { ...h.summary, part: { from: 0, to: 0 } } };
  return { ...h, summary: keptSummary(summaryNow(old, trackOf(old, linesOf([old], [], get(pointsHere))))!) };
}

/** The hiker's hike with the line of the one made for the recording. It is to be sent, and is no later for it: what another phone says of it stands. */
function joined(hike: Hike, made: Hike, points: Points, part: LinePart): Hike | null {
  const { part: _p, partWaiting: _w, ...line } = made.line!;
  const fields = partFields({ ...hike, line: { ...line, ...(line.uploaded && { untaken: true as const }) } }, points, part);
  // Hidden on either, the ends are not to show should it be shared one day.
  return fields && summarised({ ...hike, ...fields, visible: made.visible, hideEnds: hike.hideEnds || made.hideEnds, pending: true });
}

/** The hike made for a recording once another has its line: as the account leaves it (settleTwins in sync/sync.ts). */
function withoutLine(made: Hike): Hike {
  const { measuredOn: _m, repairSent: _r, ...rest } = made;
  return { ...rest, line: null, visible: false };
}

const hasItsLine = (hike: Hike | undefined, w: Join): hike is Hike & { line: HikeLine } => !!hike && !hike.deleted && hike.line?.fileId === w.madeId;
/** The account has answered with the line on this hike. */
const taken = (line: HikeLine): boolean => line.uploaded && !line.untaken;

type Put = (h: Hike) => void;

/**
 * Takes apart the joins the account has not answered for: both hikes are as they were, with what was written in them
 * since. One whose ends the hiker has moved since is their own by now, and stays, unless it is shared. True where one is to be tried again.
 */
function apart(waiting: Waiting[], all: ReadonlyMap<string, Hike>, put: Put): boolean {
  let again = false;
  for (const w of waiting) {
    const [hike, made] = [all.get(w.hikeId), all.get(w.madeId)];
    if (!hasItsLine(hike, w) || taken(hike.line)) continue;
    if (hike.line.part?.movedAt !== w.part.movedAt && hike.visibility === 'PRIVATE') continue;
    const { measuredOn: _m, summary: _s, syncError, ...rest } = hike;
    const { startedAt, finishedAt, summary, hideEnds } = w.hike;
    put({
      ...rest, line: null, distanceM: null, ascentM: null, movingS: null, visible: false, startedAt, finishedAt, ...(summary && { summary }),
      // Hidden by the join itself, they are as they were; by the hiker since, they stay so.
      hideEnds: w.made.hideEnds && !hike.hideEndsChosen ? hideEnds : hike.hideEnds,
      pending: w.hike.pending || hike.updatedAt !== w.hike.updatedAt
    });
    if (made && !made.deleted && !made.line) {
      // Marks left on it, heard of since, stay beside the line: they are to narrow the hike when it is joined again.
      const { startedAt, endedAt, bbox, part, partWaiting } = w.made.line!;
      const { untaken: _u, part: _p, partWaiting: _w, ...line } = hike.line;
      put({
        ...made, line: { ...line, startedAt, endedAt, bbox, ...(part && { part }), ...(partWaiting && { partWaiting }) }, visible: w.made.visible,
        ...(w.made.measuredOn !== undefined && { measuredOn: w.made.measuredOn })
      });
    }
    // Refused, it would be again.
    if (syncError === undefined) again = true;
  }
  return again;
}

/** Before a run sends anything: joins that the account has not answered for are undone, to be made again when all is heard. */
export async function takeApartUnsent(me: string): Promise<void> {
  const waiting = (await getMeta<Waiting[]>(waitingKey(me))) ?? [];
  const changed = new Map<string, Hike>();
  // What waits stays noted: the account may have taken the line, and its answer been lost.
  const again = apart(waiting, get(hikes), (h) => changed.set(h.id, h));
  if (changed.size) await applyHikes([...changed.values()], again ? { [doneKey(me)]: false } : {});
}

/**
 * A hike that has the recording of another, where marks were set on that other later than on it, by a phone that had not
 * heard: the narrower of the two on each side; null where there is nothing to narrow. The account may have given it
 * those very marks with the line: `w` says where the join had them.
 */
function narrowed(hike: Hike & { line: HikeLine }, marks: LinePart | undefined, points: Points | undefined, w: Waiting | undefined): Hike | null {
  const { part, ...line } = hike.line;
  if (!marks || !points) return null;
  const given = w !== undefined && part?.movedAt === marks.movedAt && samePart(part, marks) && part.movedAt > w.part.movedAt;
  if (!given && marks.movedAt <= (part?.movedAt ?? -Infinity)) return null;
  const ends = narrower(given ? w.part : (part ?? { from: null, to: null }), marks);
  if (samePart(ends, part)) return null;
  // Its own times, where an end is the recording's again, are those it had before the join.
  const of = given ? { ...hike, startedAt: w.hike.startedAt, finishedAt: w.hike.finishedAt, line } : hike;
  const fields = partFields(of, points, { ...ends, movedAt: marks.movedAt + 1 });
  return fields && summarised({ ...hike, ...fields, pending: true });
}

/**
 * Once for `me` (null: hikes on no account), and only when told that all is heard: joins the hikes that were split. Each
 * time it also goes on with those joined before: the made hike is deleted only when the account has its line with the other,
 * or the recording's file would go with it, and after any marks set on it meanwhile have narrowed that other. All it does is in one
 * transaction. True when something waits to be sent.
 */
export async function joinSplitHikes(me: string | null): Promise<boolean> {
  await Promise.all([loadTracks(), beforeWrite()]);
  const [done, before] = [await getMeta<boolean>(doneKey(me)), (await getMeta<Waiting[]>(waitingKey(me))) ?? []];
  const withPhotos = done && !before.length ? new Set<string>() : await hikesWithPhotos();
  // From here to the write nothing waits, so the hikes are the ones that are changed.
  const all = new Map(get(hikes));
  const points = get(pointsHere);
  const changed = new Map<string, Hike>();
  const put: Put = (h) => { all.set(h.id, h); changed.set(h.id, h); };
  const meta: Record<string, unknown> = {};

  const again = apart(before, all, put);
  const entries = new Map(before.map((w) => [w.hikeId, w]));
  const joinedNow = new Set<string>();
  if (!done || again) {
    let later = false;
    for (const j of joinsOf([...all.values()].filter((h) => h.owner === me), points, withPhotos)) {
      const [hike, made] = [all.get(j.hikeId)!, all.get(j.madeId)!];
      if (me !== null) {
        // Refused, it waits for the hiker; any other that waits is tried with the next run.
        if (hike.syncError !== undefined || made.syncError !== undefined || made.line!.refused !== undefined) continue;
        if (hike.pending || made.pending || !taken(made.line!)) { later = true; continue; }
      }
      const one = joined(hike, made, points.get(j.madeId)!, j.part);
      if (!one) continue;
      put(one);
      joinedNow.add(one.id);
      if (me === null) put({ ...scrubbed(made), updatedAt: now(), pending: true });
      else {
        put(withoutLine(made));
        entries.set(j.hikeId, { ...j, hike, made });
      }
    }
    meta[doneKey(me)] = !later;
  }

  for (const h of [...all.values()]) {
    if (h.deleted || h.owner !== me || !h.line || h.line.fileId === h.id || !taken(h.line)) continue;
    const made = all.get(h.line.fileId);
    const one = made && !made.line && narrowed({ ...h, line: h.line }, leftOf(made, h.line.fileId), points.get(h.line.fileId), entries.get(h.id));
    if (one) put(one);
  }

  const waiting = [...entries.values()].filter((w) => {
    const [hike, made] = [all.get(w.hikeId), all.get(w.madeId)];
    if (!made || made.deleted) return false;
    if (!hasItsLine(hike, w)) {
      // Deleted before the account was known to have the line with it: whether the made hike has it still, the account says.
      if (hike?.deleted && !made.line) meta[`syncCursor:${me}`] = 0;
      return false;
    }
    if (!taken(hike.line) || hike.line.partWaiting || made.line) return true;
    if (untouched(made, withPhotos)) put({ ...scrubbed(made), updatedAt: now(), pending: true });
    return false;
  });
  if (before.length || waiting.length) meta[waitingKey(me)] = waiting;

  if (changed.size || Object.keys(meta).length) await applyHikes([...changed.values()], meta);
  for (const h of changed.values()) {
    if (!h.deleted && h.line) await pinAgain(h).catch((e) => console.warn('hike: after joining it to its recording', e));
  }
  return changed.size > 0;
}
