import { describe, expect, it } from 'vitest';
import { HIDDEN_END_M, hideEndsDefault, trimEnds } from './hide-ends';
import type { TrackPt } from './gpx';
import { haversineM } from '$lib/map/snap';

// 0.001 degrees of latitude is about 111 m.
const pt = (lat: number): TrackPt => [19.32, lat, null, null];
const trailhead: [number, number] = [19.32, -33.48];
const summit: [number, number] = [19.32, -33.5];

describe('hideEndsDefault', () => {
  it('is false when both ends are within 300 m of a known point', () => {
    const walk = [[pt(-33.4815), pt(-33.49), pt(-33.502)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(false);
  });

  it('is true when one end is 400 m from everything known', () => {
    const walk = [[pt(-33.4815), pt(-33.49), pt(-33.4964)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(true);
  });

  it('reads the start from the first segment and the end from the last', () => {
    const walk = [[pt(-33.4815), pt(-33.485)], [pt(-33.495), pt(-33.502)]];
    expect(hideEndsDefault(walk, [trailhead, summit])).toBe(false);
    expect(hideEndsDefault(walk, [trailhead])).toBe(true);
  });

  it('hides the ends when nothing is known to measure them against', () => {
    expect(hideEndsDefault([[pt(-33.48), pt(-33.49)]], [])).toBe(true);
  });

  it('takes another radius', () => {
    const walk = [[pt(-33.4815), pt(-33.4964)]];
    expect(hideEndsDefault(walk, [trailhead, summit], 500)).toBe(false);
  });
});

const M_PER_DEG = (6371000 * Math.PI) / 180;
/** A straight walk north, a point every `stepM` metres, `lengthM` long, starting `fromM` along. */
const walk = (lengthM: number, stepM = 10, fromM = 0): TrackPt[] =>
  Array.from({ length: Math.floor(lengthM / stepM) + 1 }, (_, i) => [
    19.32,
    -33.48 + (fromM + i * stepM) / M_PER_DEG,
    100,
    i * 1000
  ]);
const alongFromStart = (p: TrackPt) => (p[1] + 33.48) * M_PER_DEG;

describe('trimEnds', () => {
  it('hides 300 m around each end by default', () => {
    expect(HIDDEN_END_M).toBe(300);
  });

  it('drops the points within m metres of the first point or the last', () => {
    const out = trimEnds([walk(1000)], 300);
    expect(out).toHaveLength(1);
    const kept = out[0];
    // The point 300 m out is on the edge: either side of it is fine, to the float.
    expect(alongFromStart(kept[0])).toBeGreaterThan(300 - 1e-6);
    expect(alongFromStart(kept[0])).toBeLessThan(311);
    expect(alongFromStart(kept.at(-1)!)).toBeLessThan(700 + 1e-6);
    expect(alongFromStart(kept.at(-1)!)).toBeGreaterThan(689);
    // Points keep their heights and times.
    expect(kept[0][2]).toBe(100);
    expect(kept[0][3]).not.toBeNull();
  });

  it('measures in a straight line from the ends, across segments', () => {
    // 0-200 m, a gap, then 700-1500 m: the first segment is all near the start; the second
    // loses only what is near the end.
    const out = trimEnds([walk(200), walk(800, 10, 700)], 300);
    expect(out).toHaveLength(1);
    expect(alongFromStart(out[0][0])).toBeCloseTo(700, 6);
    expect(alongFromStart(out[0].at(-1)!)).toBeLessThan(1200);
  });

  it('drops a return near the start in the middle of the walk, splitting the walk there', () => {
    // North 1000 m, back south to 100 m from the start, north again to 1000 m, then east 1000 m.
    const back = walk(900, 10, 100).reverse();
    const east = Array.from({ length: 101 }, (_, i): TrackPt => [19.32 + (i * 10) / (M_PER_DEG * Math.cos((33.48 * Math.PI) / 180)), -33.48 + 1000 / M_PER_DEG, 100, null]);
    const out = trimEnds([[...walk(1000), ...back, ...walk(900, 10, 100), ...east]], 300);
    expect(out.length).toBeGreaterThanOrEqual(2);
    const start: [number, number] = [19.32, -33.48];
    for (const p of out.flat()) expect(haversineM([p[0], p[1]], start)).toBeGreaterThan(300);
  });

  it('keeps nothing of a walk that never gets 300 m from both ends', () => {
    expect(trimEnds([walk(590)], 300)).toEqual([]);
    expect(trimEnds([], 300)).toEqual([]);
  });

  it('leaves a walk alone with nothing to trim', () => {
    const w = [walk(100)];
    expect(trimEnds(w, 0)).toEqual(w);
  });
});
