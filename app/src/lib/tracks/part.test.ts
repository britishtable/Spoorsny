import { describe, expect, it } from 'vitest';
import type { TrackPt } from './gpx';
import { canMovePart, cutTo, endsAt, placeNear, placesAt, placesOf, samePart, upTo, type Cuttable } from './part';

const T0 = Date.parse('2026-12-01T06:00:00Z');
const min = (n: number) => T0 + n * 60_000;
const pt = (n: number): TrackPt => [18.4 + n * 0.001, -33.95, 100 + n, min(n)];
const untimed = (n: number): TrackPt => [18.4 + n * 0.001, -33.95, 100 + n, null];
const line = { segments: [[pt(0), pt(1), pt(2)], [pt(5), pt(6), pt(7)]], mapHeights: [[1, 2, 3], [4, 5, 6]] };
const cut = (segments: TrackPt[][], from: number | null, to: number | null) => cutTo({ segments }, { from, to }).segments;

describe('the part of a line', () => {
  it('keeps the points from one mark to the other, with their heights', () => {
    const got = cutTo(line, { from: min(1), to: min(6) });
    expect(got.segments).toEqual([[pt(1), pt(2)], [pt(5), pt(6)]]);
    expect(got.mapHeights).toEqual([[2, 3], [4, 5]]);
  });

  it('a mark between two points keeps only what is inside it', () => {
    expect(cut(line.segments, null, min(6) + 30_000).at(-1)!.at(-1)).toEqual(pt(6));
    expect(cut(line.segments, min(1) - 1, null)[0][0]).toEqual(pt(1));
  });

  it('a mark a millisecond inside a point leaves it out', () => {
    expect(cut([[pt(0), pt(1), pt(2), pt(3), pt(4)]], min(1) + 1, min(4) - 1)).toEqual([[pt(2), pt(3)]]);
  });

  it('a stretch left with one point goes, with its heights', () => {
    const got = cutTo(line, { from: null, to: min(5) });
    expect(got.segments).toEqual([[pt(0), pt(1), pt(2)]]);
    expect(got.mapHeights).toEqual([[1, 2, 3]]);
  });

  it('a stretch wholly outside goes, and the heights of the other stay with it', () => {
    const got = cutTo(line, { from: min(5), to: null });
    expect(got.segments).toEqual([[pt(5), pt(6), pt(7)]]);
    expect(got.mapHeights).toEqual([[4, 5, 6]]);
  });

  it('with no marks it is the very same line', () => {
    expect(cutTo(line, undefined)).toBe(line);
    expect(cutTo(line, null)).toBe(line);
    expect(cutTo(line, { from: null, to: null })).toBe(line);
  });

  it('marks that cut nothing give the very same line', () => {
    expect(cutTo(line, { from: min(0), to: min(7) })).toBe(line);
  });

  it('cut twice the same, it is measured once', () => {
    const first = cutTo(line, { from: min(1), to: min(6) });
    const again = cutTo({ ...line }, { from: min(1), to: min(6) });
    expect(again.segments).toBe(first.segments);
    expect(again.mapHeights).toBe(first.mapHeights);
  });

  it('other marks, or other heights, are not answered with the cut before', () => {
    cutTo(line, { from: min(1), to: min(6) });
    expect(cutTo(line, { from: min(1), to: min(7) }).segments).toEqual([[pt(1), pt(2)], [pt(5), pt(6), pt(7)]]);
    const before = cutTo(line, { from: min(1), to: min(6) });
    const reread = cutTo({ ...line, mapHeights: [[10, 20, 30], [40, 50, 60]] }, { from: min(1), to: min(6) });
    expect(reread.mapHeights).toEqual([[20, 30], [40, 50]]);
    expect(reread.segments).toBe(before.segments);
  });

  it("never answers for one line with another's, though the marks and the times are the same", () => {
    const ends = { from: min(1), to: min(6) };
    const north = (s: TrackPt[]) => s.map((p): TrackPt => [p[0], -33.5, p[2], p[3]]);
    const here = () => ({ segments: structuredClone(line.segments), mapHeights: [[1, 2, 3], [4, 5, 6]] });
    const there = () => ({ segments: line.segments.map(north), mapHeights: [[10, 20, 30], [40, 50, 60]] });
    const isHere = (t: Cuttable) => expect(cutTo(t, ends)).toEqual({ segments: [[pt(1), pt(2)], [pt(5), pt(6)]], mapHeights: [[2, 3], [4, 5]] });
    const isThere = (t: Cuttable) => expect(cutTo(t, ends)).toEqual({ segments: [north([pt(1), pt(2)]), north([pt(5), pt(6)])], mapHeights: [[20, 30], [40, 50]] });
    const [a, b] = [here(), there()];
    isHere(a);
    isThere(b);
    isHere(a);
    const [c, d] = [here(), there()];
    isThere(d);
    isHere(c);
    isThere(d);
  });

  it('times that go back never let a later point in', () => {
    expect(cut([[pt(0), pt(1), pt(9), pt(2), pt(3)]], null, min(3))).toEqual([[pt(0), pt(1)]]);
    expect(cut([[pt(3), pt(1), pt(4), pt(5)]], min(2), null)).toEqual([[pt(4), pt(5)]]);
  });

  it('times that go back in another stretch cut there too', () => {
    expect(cut([[pt(0), pt(1)], [pt(9), pt(10)], [pt(2), pt(3)]], null, min(3))).toEqual([[pt(0), pt(1)]]);
    expect(cut([[pt(3), pt(4)], [pt(0), pt(1)], [pt(5), pt(6)]], min(2), null)).toEqual([[pt(5), pt(6)]]);
  });

  it('a part with no point in it is empty, not the whole line', () => {
    const got = cutTo(line, { from: min(3), to: min(4) });
    expect(got.segments).toEqual([]);
    expect(got.mapHeights).toEqual([]);
    expect(cut(line.segments, min(8), null)).toEqual([]);
    expect(cut(line.segments, null, min(-1))).toEqual([]);
  });

  it('a start after the finish leaves nothing', () => {
    expect(cut(line.segments, min(6), min(1))).toEqual([]);
    expect(cut([[pt(0), untimed(1), untimed(2), pt(3)]], min(2), min(1))).toEqual([]);
  });

  it('a mark that is no time leaves nothing', () => {
    expect(cut(line.segments, NaN, null)).toEqual([]);
    expect(cut(line.segments, null, NaN)).toEqual([]);
  });

  it('a line with no points is given back as it is', () => {
    const none: Cuttable = { segments: [], mapHeights: [] };
    expect(cutTo(none, { from: min(1), to: min(2) })).toBe(none);
    expect(cut([[]], min(1), null)).toEqual([[]]);
  });

  it('a point with no time stays between two that are in the part', () => {
    expect(cut([[pt(0), pt(1), untimed(2), pt(3), pt(4)]], min(1), min(3))).toEqual([[pt(1), untimed(2), pt(3)]]);
  });

  it('a point with no time beside a mark goes: nothing says that it was inside', () => {
    expect(cut([[pt(0), untimed(1), pt(2), pt(3), untimed(4), pt(5)]], min(2), min(3))).toEqual([[pt(2), pt(3)]]);
    expect(cut([[untimed(0), pt(1), pt(2)], [untimed(3), pt(9)]], min(1), min(4))).toEqual([[pt(1), pt(2)]]);
  });

  it('and stays at an end that has no mark', () => {
    expect(cut([[untimed(0), pt(1), pt(2), pt(3), untimed(4)]], min(2), null)).toEqual([[pt(2), pt(3), untimed(4)]]);
    expect(cut([[untimed(0), pt(1), pt(2), pt(3), untimed(4)]], null, min(2))).toEqual([[untimed(0), pt(1), pt(2)]]);
  });

  it('a line with no times and a mark is empty, not whole', () => {
    expect(cut([[untimed(0), untimed(1), untimed(2)]], min(1), null)).toEqual([]);
    expect(cut([[untimed(0), untimed(1), untimed(2)]], null, min(1))).toEqual([]);
  });

  it('a line without heights of the map gets none', () => {
    expect('mapHeights' in cutTo({ segments: line.segments }, { from: min(1), to: min(6) })).toBe(false);
  });

  it('heights that do not fit the points are not known, and never another point\'s', () => {
    const ends = { from: min(1), to: min(6) };
    const heights = (mapHeights: (number | null)[][]) => cutTo({ segments: line.segments, mapHeights }, ends).mapHeights;
    expect(heights([[1, 2], [4, 5, 6]])).toEqual([[null, null], [4, 5]]);
    expect(heights([[4, 5, 6]])).toEqual([[null, null], [null, null]]);
    expect(heights([])).toEqual([[null, null], [null, null]]);
  });

  it('changes nothing in what it is given, and keeps the rest of it', () => {
    const given = { ...structuredClone(line), name: 'Lion\'s Head' };
    const before = structuredClone(given);
    const got = cutTo(given, { from: min(1), to: min(5) });
    expect(given).toEqual(before);
    expect(got).toEqual({ name: 'Lion\'s Head', segments: [[pt(1), pt(2)]], mapHeights: [[2, 3]] });
  });
});

describe('how much of a line is from before an instant', () => {
  const at = (...times: number[]): TrackPt[] => times.map((t, i) => [19.3, -33.4 + i / 1000, null, t]);

  it.each([
    [0, 'none'], [1, 'none'], [1.5, 'none'], [2, 'part'], [3.5, 'part'], [4, 'all'], [9, 'all']
  ] as const)('at %s, of points at 1, 2, 3 and 4: %s', (to, is) => {
    expect(upTo([at(1, 2, 3, 4)], to)).toBe(is);
  });

  it('a point before a pause and one after it are no line', () => {
    expect(upTo([at(1, 5), at(6, 7)], 1)).toBe('none');
    expect(upTo([at(1, 5), at(6, 7)], 6)).toBe('part');
  });

  it('where the clock went back, it ends at the first point from after', () => {
    expect(upTo([at(1, 2, 9, 3, 4)], 5)).toBe('part');
    expect(upTo([at(1, 9, 2, 3, 4)], 5)).toBe('none');
  });
});

describe('two parts', () => {
  it('are the same when both their ends are, and none is the whole', () => {
    expect(samePart(undefined, { from: null, to: null })).toBe(true);
    expect(samePart(null, undefined)).toBe(true);
    expect(samePart({ from: 1, to: 2 }, { from: 1, to: 2 })).toBe(true);
    expect(samePart({ from: 1, to: 2 }, { from: 1, to: null })).toBe(false);
    expect(samePart({ from: 0, to: null }, undefined)).toBe(false);
  });
});

describe('moving the ends', () => {
  it('is offered only where every point has a time and none goes back', () => {
    expect(canMovePart(line.segments)).toBe(true);
    expect(canMovePart([[pt(0), untimed(1), pt(2)]])).toBe(false);
    expect(canMovePart([[pt(0), pt(2), pt(1)]])).toBe(false);
    expect(canMovePart([[pt(5), pt(6)], [pt(0), pt(1)]])).toBe(false);
    expect(canMovePart([[pt(0), pt(1)]])).toBe(false);
    expect(canMovePart([])).toBe(false);
  });

  it('is offered where points share an instant, as in a file with whole seconds', () => {
    expect(canMovePart([[pt(0), pt(1), pt(1), pt(2)]])).toBe(true);
  });

  // Two points at each of the instants 0, 2 and 4.
  const twin = (n: number): TrackPt => [pt(n)[0] + 0.0001, -33.95, 100, min(n)];
  const twins = [[pt(0), twin(0), pt(1), pt(2), twin(2), pt(3), pt(4), twin(4)]];

  it('a mark takes in every point of its instant, and the handles are on the outermost', () => {
    const places = placesOf(twins);
    for (const [first, last] of [[3, 4], [4, 3], [3, 3], [4, 4]]) {
      const ends = endsAt(places, first, last);
      expect(ends).toEqual({ from: min(2), to: min(2) });
      expect(cutTo({ segments: twins }, ends).segments).toEqual([[pt(2), twin(2)]]);
      expect(placesAt(places, ends)).toEqual({ first: 3, last: 4 });
    }
  });

  it("a mark at the instant of the recording's own end is none", () => {
    const places = placesOf(twins);
    expect(endsAt(places, 1, 6)).toEqual({ from: null, to: null });
    expect(placesAt(places, endsAt(places, 1, 6))).toEqual({ first: 0, last: 7 });
  });

  it('but not where the clock came back to that instant later', () => {
    const places = placesOf([[pt(3), pt(1), pt(3), pt(4), pt(0), pt(4), pt(2), pt(4)]]);
    expect(endsAt(places, 2, 5)).toEqual({ from: min(3), to: min(4) });
  });

  it('a point with no time is no place, and the way over it counts', () => {
    const places = placesOf([[pt(0), untimed(1), pt(2)]]);
    expect(places.map((p) => p.time)).toEqual([min(0), min(2)]);
    expect(places[1].alongM).toBeCloseTo(placesOf([[pt(0), pt(1), pt(2)]])[2].alongM, 6);
  });

  it('has a place for each point, as far along as was walked, gaps left out', () => {
    const places = placesOf(line.segments);
    expect(places.map((p) => p.time)).toEqual([0, 1, 2, 5, 6, 7].map(min));
    expect(places[3].at).toEqual([pt(5)[0], pt(5)[1]]);
    expect(places[0].alongM).toBe(0);
    const step = places[1].alongM;
    expect(step).toBeGreaterThan(80);
    [0, 1, 2, 2, 3, 4].forEach((steps, i) => expect(places[i].alongM).toBeCloseTo(steps * step, 3));
  });

  it("marks at the recording's own ends are none", () => {
    const places = placesOf(line.segments);
    expect(endsAt(places, 0, 5)).toEqual({ from: null, to: null });
    expect(endsAt(places, 1, 4)).toEqual({ from: min(1), to: min(6) });
    expect(placesAt(places, endsAt(places, 1, 4))).toEqual({ first: 1, last: 4 });
  });

  it('the places of no part are the first and the last', () => {
    expect(placesAt(placesOf(line.segments), undefined)).toEqual({ first: 0, last: 5 });
  });

  it('the places of an empty part are one place, never the whole', () => {
    const places = placesOf(line.segments);
    expect(placesAt(places, { from: min(3), to: min(4) })).toEqual({ first: 3, last: 3 });
    expect(placesAt(places, { from: min(9), to: null })).toEqual({ first: 5, last: 5 });
    expect(placesAt(places, { from: null, to: min(-1) })).toEqual({ first: 0, last: 0 });
  });

  it('on a way out and back, the nearest place is the one on the leg the handle is on', () => {
    const back = [5, 4, 3, 2, 1, 0].map((n, i): TrackPt => [pt(n)[0], pt(n)[1], 100, min(6 + i)]);
    const places = placesOf([[...[0, 1, 2, 3, 4, 5].map(pt), ...back]]);
    expect(placeNear(places, [18.402, -33.95], 9)).toBe(9);
    expect(placeNear(places, [18.402, -33.95], 1)).toBe(2);
  });

  // Points 4.6 m apart, as a phone records them.
  const dense = (i: number, north = 0): TrackPt => [18.4 + i * 0.00005, -33.95 + north, null, null];
  const timed = (points: TrackPt[]) => placesOf([points.map((p, i): TrackPt => [p[0], p[1], p[2], T0 + i * 1000])]);
  const oneWay = timed(Array.from({ length: 101 }, (_, i) => dense(i)));
  // Out over 0 to 100, and back 11 m beside it over 101 to 201.
  const outAndBack = timed(Array.from({ length: 202 }, (_, i) => (i <= 100 ? dense(i) : dense(201 - i, 0.0001))));

  it('where the line passes once, a handle goes to the nearest place, however close the others are', () => {
    expect(placeNear(oneWay, oneWay[100].at, 50)).toBe(100);
    expect(placeNear(oneWay, oneWay[0].at, 50)).toBe(0);
    expect(placeNear(oneWay, oneWay[53].at, 50)).toBe(53);
  });

  it('over both legs at once, a handle stays on its own, at the place nearest the pointer', () => {
    expect(placeNear(outAndBack, outAndBack[50].at, 160)).toBe(151);
    expect(placeNear(outAndBack, outAndBack[151].at, 40)).toBe(50);
  });

  it("can be dropped on the recording's own first and last place, where both legs meet", () => {
    expect(placeNear(outAndBack, outAndBack[0].at, 20)).toBe(0);
    expect(placeNear(outAndBack, outAndBack[201].at, 180)).toBe(201);
  });

  it('dropped between two legs, a handle stays on its own though the other is nearer', () => {
    // 36 m apart; the pointer is 17 m from the way out and 19 m from the way back.
    const apart = timed(Array.from({ length: 202 }, (_, i) => (i <= 100 ? dense(i) : dense(201 - i, 0.000324))));
    const at: [number, number] = [apart[50].at[0], -33.95 + 0.000153];
    expect(placeNear(apart, at, 160)).toBe(151);
    expect(placeNear(apart, at, 40)).toBe(50);
  });

  it('at the turn, of two places as near the pointer, takes the one closer to the handle', () => {
    const turn = timed([0, 1, 2, 1, 0].map((n) => dense(n)));
    expect(placeNear(turn, turn[1].at, 0)).toBe(1);
    expect(placeNear(turn, turn[1].at, 4)).toBe(3);
  });

  it('of two passes as close to the handle, takes the one nearer the pointer', () => {
    // The handle is on a point alone between two gaps, so no way was walked from it to either.
    const lone: TrackPt = [18.5, -33.95, null, min(1)];
    const places = placesOf([[pt(-1), pt(0)], [lone], [twin(0), pt(9)]]);
    expect(places[1].alongM).toBe(places[3].alongM);
    expect(placeNear(places, places[1].at, 2)).toBe(1);
    expect(placeNear(places, places[3].at, 2)).toBe(3);
  });

  it('from no place, a handle goes to the nearest', () => {
    expect(placeNear(oneWay, oneWay[53].at, -1)).toBe(53);
    expect(placeNear(oneWay, oneWay[53].at, 101)).toBe(53);
  });
});
