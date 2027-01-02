/**
 * Hikes that "ended earlier" split from their recordings, before a hike could be a part of one: the hiker's own, with no
 * line, and one made for the recording. Once on each phone, for each account and for hikes on none, the two become one:
 * the hiker's hike has the recording, and ends on it where it did. The recording keeps every point.
 *
 * On an account the join is undone at the start of the next run where the account has not answered for it
 * (takeApartUnsent), and made again once all is heard: a hike is never given its line on what was known of it earlier.
 *
 * The made hike has the recording's file under its id, and its deletion takes the file from the account unless another hike
 * has the line there. So it is deleted only once an answer shows that; until then it is listed nowhere (`joinedTo`), and no
 * deletion of it is sent, whatever made it (push in sync/sync.ts).
 */
import { get } from 'svelte/store';
import type { Hike, HikeLine, LinePart, PartEnds } from '$lib/data/types';
import { partFields, pinAgain } from '$lib/hike/move-part';
import { summaryNow, trackOf } from '$lib/hike/summary-view';
import { beforeWrite, getMeta, setMeta } from '$lib/journal/db';
import { saDate } from '$lib/journal/sa-date';
import { applyHikes, hikes, now, scrubbed } from '$lib/journal/store';
import { applyServerPhoto, hikesWithPhotos, loadPhotos, photoRecords } from '$lib/photos/store';
import { timesOf } from '$lib/tracks/measure';
import { cutTo, samePart } from '$lib/tracks/part';
import { linesOf, loadTracks } from '$lib/tracks/store';
import { keptSummary } from './figures';
import { untouched, type Points } from './move';
import { pointsHere } from './points';
import { isDefaultName, pairs, spanOf, type Span } from './rule';

export interface Join { hikeId: string; madeId: string; part: LinePart }

/** A join the account has yet to answer for, or whose made hike is still there: with both hikes as they were. */
interface Waiting extends Join { hike: Hike; made: Hike }

/** Whether the step is done, and what of it waits; for hikes on no account under "none". */
const doneKey = (me: string | null) => `joined:${me ?? 'none'}`;
/** The hike made for a recording, with it: what a hike that never had a line may be joined to (joinsOf). */
export const hasOwnRecording = (h: Hike | undefined): boolean => h !== undefined && !h.deleted && h.line?.source === 'recorded' && h.line.fileId === h.id;
/**
 * One such has come to this phone since its hikes were joined: from another phone of the account on a build before the
 * join, from a file read in, or as a recording that its hike could not take when it was saved. The next run looks at all
 * of them again (joinSplitHikes); which are joined is for the rule there, as it was the first time.
 */
export async function lookAgain(me: string | null): Promise<void> {
  if (await getMeta<boolean>(doneKey(me))) await setMeta(doneKey(me), false);
}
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
  h.line === null && !h.lineKnown && !h.lineRemoved && !h.leftPart && h.distanceM === null && !h.summary?.shape.length;

/** When the recording was walked, all of it where its points are here. */
function recordedOf(h: Hike & { line: HikeLine }, points: Points | undefined): Span[] {
  const { startedAt, endedAt } = points ? timesOf(points.segments) : h.line;
  return startedAt === null || endedAt === null ? [] : [{ id: h.id, start: startedAt, end: endedAt, day: saDate(startedAt) }];
}

/**
 * Pure. What to join of these hikes, whose points are here. A hike and a recording are first matched by the moving rule
 * among all that could be a pair, and then left as they are where either may not be joined: another is never taken instead.
 * A hike that is shared is left: whoever may open it would be given its line, which they have not been. So are two that
 * share less than half of the hike's own time: two walks, one begun as the other ended. `later`: one that could be
 * joined has its points still to come.
 */
export function joinsOf(list: Hike[], points: ReadonlyMap<string, Points>, withPhotos: ReadonlySet<string>): { joins: Join[]; later: boolean } {
  const live = new Map(list.filter((h) => !h.deleted).map((h) => [h.id, h]));
  const all = [...live.values()];
  const own = all.flatMap((h) => (neverHadLine(h) ? spanOf(h) ?? [] : []));
  const recorded = all.flatMap((h) => (h.line?.source === 'recorded' && h.line.fileId === h.id ? recordedOf({ ...h, line: h.line }, points.get(h.id)) : []));
  const recordedAt = new Map(recorded.map((r) => [r.id, r]));
  let later = false;
  const joins = pairs(own, recorded).flatMap(({ hikeId, trackId: madeId }): Join[] => {
    const [hike, made, line] = [live.get(hikeId)!, live.get(madeId)!, points.get(madeId)];
    // A route the hiker put it on is something they did with it too.
    if (hike.visibility !== 'PRIVATE' || !untouched(made, withPhotos) || (made.routeId !== null && made.routeId !== hike.routeId)) return [];
    if (all.some((h) => h !== made && h.line?.fileId === madeId)) return [];
    // What is known of its times without them may be of a part.
    if (!line) { later = true; return []; }
    const { start, end } = spanOf(hike)!;
    const of = recordedAt.get(madeId)!;
    if ((Math.min(end, of.end) - Math.max(start, of.start)) * 2 < end - start) return [];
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
  return { joins, later };
}

/** The made hike's title, where the hiker gave it one. */
const typedTitle = (made: Pick<Hike, 'title'>): string => (isDefaultName(made.title) ? '' : made.title.trim());

/** The account takes no longer note. */
const NOTES_MAX = 5000;
const below = (own: string, other: string): string => (!other.trim() || own.includes(other.trim()) ? own : own.trim() ? `${own}\n\n${other}` : other);

/**
 * The hike with what was written in the one made for its recording: a note and a description below its own, a title and
 * a review where it has none. Null where it has all of it. It is a change of the hike's, as the hiker wrote it.
 */
function carried(hike: Hike, from: NonNullable<Hike['left']>): Hike | null {
  const next: Hike = {
    ...hike, title: hike.title.trim() ? hike.title : typedTitle(from), notes: below(hike.notes, from.notes), description: below(hike.description, from.description)
  };
  if (!hike.review && from.review) next.review = from.review;
  if ((['title', 'notes', 'description', 'review'] as const).every((k) => next[k] === hike[k])) return null;
  return { ...next, updatedAt: new Date(Math.max(Date.parse(now()), Date.parse(hike.updatedAt) + 1)).toISOString(), pending: true };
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
  // A title it lacks comes with the line. Nothing is stamped for it: one given on another phone since stands.
  return fields && summarised({ ...hike, ...fields, title: hike.title.trim() ? hike.title : typedTitle(made), visible: made.visible, hideEnds: hike.hideEnds || made.hideEnds, pending: true });
}

/** The hike made for a recording once `hikeId` has its line: as the account leaves it (settleTwins in sync/sync.ts), and shown nowhere. */
function withoutLine(made: Hike, hikeId: string): Hike {
  const { measuredOn: _m, repairSent: _r, ...rest } = made;
  return { ...rest, line: null, visible: false, lineKnown: true, joinedTo: hikeId };
}

const hasItsLine = (hike: Hike | undefined, w: Join): hike is Hike & { line: HikeLine } => !!hike && !hike.deleted && hike.line?.fileId === w.madeId;
/** The account has answered with the line on this hike. */
const taken = (line: HikeLine): boolean => line.uploaded && !line.untaken;

type Put = (h: Hike) => void;

/**
 * Takes apart the joins the account has not answered for: both hikes are as they were, with what was written in them
 * since. One whose ends the hiker has moved since is their own by now, and stays, unless it is shared. The made hike comes
 * back even where it was deleted here meanwhile, if the account has not heard: the recording would go with it. `again`: one is
 * to be tried again. `hear`: the account is to say all once more, as the joined hike was deleted here, and whether the
 * made one has its line there still is not known.
 */
function apart(waiting: Waiting[], all: ReadonlyMap<string, Hike>, put: Put): { again: boolean; hear: boolean } {
  let [again, hear] = [false, false];
  /** The made hike with its line: `line` as it is known now. */
  const giveBack = (w: Waiting, made: Hike | undefined, line: HikeLine): void => {
    if (!made || (made.deleted && !made.pending)) return;
    const { joinedTo: _j, lineKnown: _k, ...rest } = made.deleted ? w.made : made;
    if (rest.line && !made.deleted) return put(rest);
    // Marks left on it, heard of since, stay beside the line: they are to narrow the hike when it is joined again.
    const { startedAt, endedAt, bbox, part, partWaiting } = w.made.line!;
    const { untaken: _u, part: _p, partWaiting: _w, ...known } = line;
    put({
      ...rest, line: { ...known, startedAt, endedAt, bbox, ...(part && { part }), ...(partWaiting && { partWaiting }) }, visible: w.made.visible,
      ...(w.made.measuredOn !== undefined && { measuredOn: w.made.measuredOn })
    });
  };
  for (const w of waiting) {
    const [hike, made] = [all.get(w.hikeId), all.get(w.madeId)];
    if (hike?.deleted && made && !made.deleted && !made.line) {
      // Its points went with the hike that was deleted, and come again with the file.
      giveBack(w, made, { ...w.made.line!, ...(!get(pointsHere).has(w.madeId) && { needsFile: true }) });
      hear = true;
      continue;
    }
    if (!hasItsLine(hike, w) || taken(hike.line)) continue;
    if (hike.line.part?.movedAt !== w.part.movedAt && hike.visibility === 'PRIVATE') continue;
    const { measuredOn: _m, summary: _s, syncError, ...rest } = hike;
    const { startedAt, finishedAt, summary, hideEnds } = w.hike;
    put({
      ...rest, title: hike.title === typedTitle(w.made) && hike.updatedAt === w.hike.updatedAt ? w.hike.title : hike.title,
      line: null, distanceM: null, ascentM: null, movingS: null, visible: false, startedAt, finishedAt, ...(summary && { summary }),
      // Hidden by the join itself, they are as they were; by the hiker since, they stay so.
      hideEnds: w.made.hideEnds && !hike.hideEndsChosen ? hideEnds : hike.hideEnds,
      pending: w.hike.pending || hike.updatedAt !== w.hike.updatedAt
    });
    giveBack(w, made, hike.line);
    // Refused, it would be again.
    if (syncError === undefined) again = true;
  }
  return { again, hear };
}

/** Before a run sends anything: joins that the account has not answered for are undone, to be made again when all is heard. `only`: that of this hike alone. */
export async function takeApartUnsent(me: string, only?: string): Promise<void> {
  const waiting = ((await getMeta<Waiting[]>(waitingKey(me))) ?? []).filter((w) => only === undefined || w.hikeId === only);
  const changed = new Map<string, Hike>();
  // What waits stays noted: the account may have taken the line, and its answer been lost.
  const { again, hear } = apart(waiting, get(hikes), (h) => changed.set(h.id, h));
  if (changed.size) await applyHikes([...changed.values()], { ...(again && { [doneKey(me)]: false }), ...(hear && { [`syncCursor:${me}`]: 0 }) });
}

/** The ids of the hikes joined here, of which some may not have been answered for. */
export const joinedHere = async (me: string): Promise<ReadonlySet<string>> =>
  new Set(((await getMeta<Waiting[]>(waitingKey(me))) ?? []).map((w) => w.hikeId));

/** Whether a live hike here has this recording, made into a hike of its own, and the account has not answered with that: a deletion of the made one would take the file. */
export const heldUnanswered = (madeId: string): boolean =>
  [...get(hikes).values()].some((h) => !h.deleted && h.id !== madeId && h.line?.fileId === madeId && !taken(h.line));

/** The hiker's alone, with what was written in a hike made for a recording that another phone has deleted since: for the account that is for good, so it has an id of its own. */
const ofItsOwn = (id: string, me: string, { own: _o, named: _n, title, startedAt, ...left }: NonNullable<Hike['left']>): Hike => ({
  ...left, startedAt, id, title: title.trim() || (left.routeId === null ? 'Untitled hike' : ''), hideEnds: false, visibility: 'PRIVATE', notesVisibility: 'PRIVATE', shareConfirmed: true,
  line: null, lineKnown: true, distanceM: null, ascentM: null, movingS: null, visible: false, updatedAt: now(), deleted: false, owner: me, pending: true
});

/** Whether this phone has something for carryOver. */
export const hasLeft = (me: string): boolean => [...get(hikes).values()].some((h) => h.deleted && h.left && h.owner === me);

/**
 * What was put here on a hike made for a recording, and had not been heard of when another phone joined it to the hiker's own
 * and deleted it: what was written goes to that hike, and its photos, none of which the account has (it took those it had
 * away with the hike, and the photos' own pull said so). Only when told that all is heard: where no hike has the recording, the deletion was the hiker's, and they go.
 *
 * A hike that is shared by then is given no more than a note, which is never shared, and a title: with a photo, a
 * description or a review, all of it stays together in a hike of its own, the hiker's alone. So it is looked at as it is in
 * the account's last answer, and again after each thing sent: first what is written, and the photos once that is answered
 * for. Until then it is kept here too.
 *
 * What the account had of such a hike when it was deleted is not carried (`named`): the hiker deleted it, or the phone that
 * joined the two had seen to it. True when something waits to be sent, after which this is to be asked again.
 */
export async function carryOver(me: string): Promise<boolean> {
  let any = false;
  for (const { id } of [...get(hikes).values()].filter((h) => h.deleted && h.left && h.owner === me)) {
    await loadPhotos();
    const holder = () => [...get(hikes).values()].find((h) => !h.deleted && h.owner === me && h.id !== id && h.line?.fileId === id);
    const photos = get(photoRecords).filter((x) => x.hikeId === id && !x.deleted);
    const [gone, hike] = [get(hikes).get(id), holder()];
    if (!gone?.left) continue;
    let to = gone.left.own ?? hike?.id;
    // One that waits to be sent is not written over by what is heard, and may have it there.
    if (to === undefined && [...get(hikes).values()].some((h) => !h.deleted && h.owner === me && h.pending && !h.line)) continue;
    if (hike && to === hike.id) {
      // What it is on the account is not known until it is answered for.
      if (hike.pending) continue;
      const next = gone.left.named ? null : carried(hike, gone.left);
      const shows = photos.length > 0 || (next !== null && (next.description !== hike.description || next.review !== hike.review));
      if (shows && hike.visibility !== 'PRIVATE') {
        to = crypto.randomUUID();
        // Said on both in one write: closed before its photos follow, they are still for this one.
        await applyHikes([ofItsOwn(to, me, gone.left), { ...gone, left: { ...gone.left, own: to } }], {});
        any = true;
      } else if (next) {
        await applyHikes([next], {});
        any = true;
        continue;
      }
    }
    for (const p of photos) {
      await applyServerPhoto(p.id, (c) => {
        if (!c || to === undefined) return null;
        const { syncError: _s, nextTryAt: _n, attempts: _a, ...rest } = c;
        return { ...rest, hikeId: to, pending: true };
      });
      if (to !== undefined) any = true;
    }
    // Read now, as the photos took their time.
    const { left: _l, ...rest } = get(hikes).get(id)!;
    await applyHikes([rest], {});
    if (hike && to === hike.id) await pinAgain(hike).catch((e) => console.warn('hike: after photos came to it', e));
  }
  return any;
}

/** The account takes no longer description. */
const DESCRIPTION_MAX = 5000;
const sameReview = (a: Hike['review'], b: Hike['review']): boolean =>
  [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].every((k) => (a as Record<string, unknown> | undefined)?.[k] === (b as Record<string, unknown> | undefined)?.[k]);

/**
 * Before the deletion of a hike made for a recording is sent, where it was the join that deleted it and not the hiker
 * (`goneByJoin`): `there` is that hike as the account has it now, and the hike that has its recording is here as the
 * account has it, unless it waits to be sent. Another phone may have written in it meanwhile, which the account took, and
 * the deletion would take it from both. What it has that it had not when the two were joined goes as what is carried always
 * does (carryOver): to the hike, where that is the hiker's alone; a note and a title to one that is shared too. Then it is
 * `wait`: the deletion goes once the account has answered for the hike, and has been asked again. Where it cannot go to
 * the hike it is `keep`: the hike made for the recording is not deleted, and stays the hiker's alone, with no line. So
 * with a photo, which the account leaves on the hike it has it for; with a description or a review and a hike that is
 * shared; with a review where the hike has its own; and where no hike has the recording by now. The photos here must be
 * as the account has them. `send`: it has nothing more, or the hike has it all, and the account has answered for that:
 * it is then noted as had, and is not carried again should the deletion not get through and the hiker change the hike.
 */
export async function beforeGone(me: string, id: string, there: Pick<Hike, 'title' | 'notes' | 'description' | 'review'>): Promise<'send' | 'wait' | 'keep'> {
  const gone = get(hikes).get(id);
  const had = gone?.goneByJoin;
  if (!had) return 'send';
  await loadPhotos();
  const photos = get(photoRecords).some((p) => p.hikeId === id && !p.deleted);
  const from = {
    title: typedTitle(there) === typedTitle(had) ? '' : there.title, notes: there.notes === had.notes ? '' : there.notes,
    description: there.description === (had.description ?? '') ? '' : there.description,
    ...(there.review && !sameReview(there.review, had.review) && { review: there.review }), routeId: null, date: null, startedAt: null, finishedAt: null
  };
  if (!photos && !typedTitle(from) && !from.notes.trim() && !from.description.trim() && !from.review) return 'send';
  const hike = [...get(hikes).values()].find((h) => !h.deleted && h.owner === me && h.id !== id && h.line?.fileId === id);
  if (!hike || photos) return 'keep';
  // What it is on the account is not known until it is answered for.
  if (hike.pending) return 'wait';
  const next = carried(hike, from);
  const shows = next !== null && (next.description !== hike.description || next.review !== hike.review);
  if (from.review && hike.review && !sameReview(from.review, hike.review)) return 'keep';
  if (shows && hike.visibility !== 'PRIVATE') return 'keep';
  if (!next) {
    const { title, notes, description, review } = there;
    await applyHikes([{ ...gone, goneByJoin: { title, notes, description, ...(review && { review }) } }], {});
    return 'send';
  }
  if (next.notes.length > NOTES_MAX || next.description.length > DESCRIPTION_MAX) return 'keep';
  await applyHikes([next], {});
  return 'wait';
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

  const { again, hear } = apart(before, all, put);
  if (hear) meta[`syncCursor:${me}`] = 0;
  const entries = new Map(before.map((w) => [w.hikeId, w]));
  const joinedNow = new Set<string>();
  if (!done || again) {
    const found = joinsOf([...all.values()].filter((h) => h.owner === me), points, withPhotos);
    let { later } = found;
    for (const j of found.joins) {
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
        put(withoutLine(made, j.hikeId));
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
    /** No longer waited for: the made hike, where it stays, is listed again. */
    const left = (): false => {
      if (made?.joinedTo && !made.deleted) {
        const { joinedTo: _j, ...rest } = made;
        put(rest);
      }
      return false;
    };
    if (!hasItsLine(hike, w)) return left();
    if (!taken(hike.line)) return true;
    if (!made || made.deleted) return false;
    if (hike.line.partWaiting || made.line) return true;
    // A note reached it from another phone meanwhile. It goes to the hike first, and the account is to have it there.
    const next = carried(hike, made);
    if (!untouched({ ...made, notes: '' }, withPhotos) || (next?.notes.length ?? 0) > NOTES_MAX) return left();
    if (next) put(next);
    if (next || hike.pending) return true;
    // Said to be the join's, with what the hike has had of it: whatever else the account has of it by the time this is sent is not deleted with it (beforeGone).
    put({ ...scrubbed(made), updatedAt: now(), pending: true, goneByJoin: { title: made.title, notes: made.notes } });
    return false;
  });
  if (before.length || waiting.length) meta[waitingKey(me)] = waiting;

  if (changed.size || Object.keys(meta).length) await applyHikes([...changed.values()], meta);
  for (const h of changed.values()) {
    if (!h.deleted && h.line) await pinAgain(h).catch((e) => console.warn('hike: after joining it to its recording', e));
  }
  return changed.size > 0;
}
