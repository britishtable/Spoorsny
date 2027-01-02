/**
 * The part of a recording that is the hike: what lies between two marks, each an instant. This is the only place a
 * line's points are cut, and no point outside the marks may reach anyone else: where it is not known whether a point
 * was inside, it was not. Points only: what else is said of the line is for the caller to put right (see cutTo).
 */
import type { PartEnds } from '$lib/data/types';
import { haversineM } from '$lib/map/snap';
import type { TrackPt } from './gpx';

type Heights = (number | null)[][];

export interface Cuttable { segments: TrackPt[][]; mapHeights?: Heights }

/**
 * The first and the last of these times that are in the part; the first after the last where none is. All up to the last
 * time before `from` is out, and all from the first time after `to`, so a clock that went back loses points and lets none
 * in. A point with no time is in only between two that are, or towards an end that has no mark.
 */
function within(times: (number | null)[], part: PartEnds | null | undefined): [first: number, last: number] {
  const from = part?.from ?? null;
  const to = part?.to ?? null;
  let first = 0;
  let last = times.length - 1;
  // Asked as "not inside", so that a mark which is no number (NaN) leaves everything out.
  if (from !== null) {
    times.forEach((t, i) => { if (t !== null && !(t >= from)) first = i + 1; });
    while (first <= last && times[first] === null) first++;
  }
  if (to !== null) {
    const after = times.findIndex((t) => t !== null && !(t <= to));
    if (after >= 0) last = after - 1;
    while (last >= first && times[last] === null) last--;
  }
  return [first, last];
}

interface Kept { segment: number; start: number; end: number }
interface Cut extends PartEnds { kept: Kept[]; segments: TrackPt[][]; of?: Heights; mapHeights?: Heights }
/** The last cut of each line: its figures are kept by its segments (walkedOf in store.ts), and new arrays would be measured again. */
const cuts = new WeakMap<TrackPt[][], Cut>();

/** The map's heights under the points kept. Those that do not fit the points are not known: a wrong one would be another point's. */
function heightsOf(kept: Kept[], segments: TrackPt[][], heights: Heights): Heights {
  return kept.map(({ segment, start, end }) => {
    const own = heights.length === segments.length ? heights[segment] : undefined;
    return own?.length === segments[segment].length ? own.slice(start, end) : Array<null>(end - start).fill(null);
  });
}

/**
 * The same object when nothing is cut; the same arrays each time for the same segments and ends. Only `segments` and
 * `mapHeights` are cut: the box, times, figures and waypoints of what it returns are still the whole line's, for the
 * caller to measure again or filter.
 */
export function cutTo<T extends Cuttable>(t: T, part: PartEnds | null | undefined): T {
  if (samePart(part, null)) return t;
  const { from, to } = part!;
  let cut = cuts.get(t.segments);
  if (!cut || !samePart(cut, part)) {
    const times = t.segments.flatMap((s) => s.map((p) => p[3]));
    const [first, last] = within(times, part);
    if (first === 0 && last === times.length - 1) return t;
    const kept: Kept[] = [];
    let before = 0;
    t.segments.forEach(({ length }, segment) => {
      const start = Math.max(first - before, 0);
      const end = Math.min(last + 1 - before, length);
      if (end - start >= 2) kept.push({ segment, start, end });
      before += length;
    });
    cut = { from, to, kept, segments: kept.map((k) => t.segments[k.segment].slice(k.start, k.end)) };
    cuts.set(t.segments, cut);
  }
  if (!t.mapHeights) return { ...t, segments: cut.segments };
  if (cut.of !== t.mapHeights) {
    cut.of = t.mapHeights;
    cut.mapHeights = heightsOf(cut.kept, t.segments, t.mapHeights);
  }
  return { ...t, segments: cut.segments, mapHeights: cut.mapHeights };
}

/** Whether two parts have the same ends. None is the whole recording, as both ends null is. */
export function samePart(a: PartEnds | null | undefined, b: PartEnds | null | undefined): boolean {
  return (a?.from ?? null) === (b?.from ?? null) && (a?.to ?? null) === (b?.to ?? null);
}

/** How much of a line is the hike's that ended at this instant (ms): all of it, the part up to then, or none, as that would be no line. */
export function upTo(segments: TrackPt[][], at: number): 'all' | 'part' | 'none' {
  const line = { segments };
  const cut = cutTo(line, { from: null, to: at });
  return cut === line ? 'all' : cut.segments.length ? 'part' : 'none';
}

/** At least three points, each with a time, none before the last. */
export function canMovePart(segments: TrackPt[][]): boolean {
  const times = segments.flatMap((s) => s.map((p) => p[3]));
  return times.length >= 3 && times.every((t, i) => t !== null && t >= (times[i - 1] ?? -Infinity));
}

export interface Place { at: [number, number]; time: number; alongM: number }

/** The recording's points in one list, for the two handles. A point with no time is no place, since no mark can be there. */
export function placesOf(segments: TrackPt[][]): Place[] {
  const places: Place[] = [];
  let alongM = 0;
  for (const segment of segments) {
    segment.forEach(([lon, lat, , time], i) => {
      if (i > 0) alongM += haversineM([segment[i - 1][0], segment[i - 1][1]], [lon, lat]);
      if (time !== null) places.push({ at: [lon, lat], time, alongM });
    });
  }
  return places;
}

/**
 * Marks at these places; null at the recording's own first and last. A mark is an instant and takes in every place at
 * it, so one beside others of the same instant is as good as at the outermost of them, which is where placesAt has it.
 * Only for places of a line that canMovePart allows, whose times run on: on any other, a mark at a place's time could
 * take in more of the recording than what is between the two places.
 */
export function endsAt(places: Place[], first: number, last: number): PartEnds {
  while (first > 0 && places[first - 1].time === places[first].time) first--;
  while (last < places.length - 1 && places[last + 1].time === places[last].time) last++;
  return {
    from: first <= 0 ? null : places[first].time,
    to: last >= places.length - 1 ? null : places[last].time
  };
}

/** The places the marks are at: the first in the part and the last. Of a part with none, one place, so that it never reads as the whole. */
export function placesAt(places: Place[], part: PartEnds | null | undefined): { first: number; last: number } {
  const [first, last] = within(places.map((p) => p.time), part);
  if (first <= last) return { first, last };
  const only = Math.max(0, Math.min(first, places.length - 1));
  return { first: only, last: only };
}

/**
 * Where a handle at `now` goes when it is dropped at `at`: the nearest place. Where the line passes that spot more than
 * once (the places at most 30 m further from `at` than the nearest, each run of neighbours being one pass), the nearest
 * place on the pass closest to `now` along the recording, so that on a way out and back a handle stays on its leg.
 */
export function placeNear(places: Place[], at: [number, number], now: number): number {
  const away = places.map((p) => haversineM(p.at, at));
  let nearest = 0;
  away.forEach((m, i) => { if (m < away[nearest]) nearest = i; });
  const here = places[now]?.alongM;
  if (here === undefined) return nearest;
  const apart = (i: number) => Math.abs(places[i].alongM - here);
  const close = (i: number) => away[i] <= away[nearest] + 30;
  let best = nearest;
  let bestApart = Infinity;
  for (let i = 0; i < places.length; i++) {
    if (!close(i)) continue;
    // One pass: its place nearest `at`, and how far the pass is from `now`.
    let own = i;
    let ownApart = apart(i);
    while (i + 1 < places.length && close(i + 1)) {
      i++;
      if (away[i] < away[own] || (away[i] === away[own] && apart(i) < apart(own))) own = i;
      ownApart = Math.min(ownApart, apart(i));
    }
    if (ownApart < bestApart || (ownApart === bestApart && away[own] < away[best])) [best, bestApart] = [own, ownApart];
  }
  return best;
}
