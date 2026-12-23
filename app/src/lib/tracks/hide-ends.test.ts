import { describe, expect, it } from 'vitest';
import { HIDDEN_END_M, hideEndsDefault, trimEnds } from './hide-ends';
import type { TrackPt } from './gpx';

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
  it('hides 300 m at each end by default', () => {
    expect(HIDDEN_END_M).toBe(300);
  });

  it('drops the first and the last m metres of the walk', () => {
    const out = trimEnds([walk(1000)], 300);
    expect(out).toHaveLength(1);
    const kept = out[0];
    expect(alongFromStart(kept[0])).toBeGreaterThanOrEqual(300 - 1e-6);
    expect(alongFromStart(kept[0])).toBeLessThan(311);
    expect(alongFromStart(kept.at(-1)!)).toBeLessThanOrEqual(700 + 1e-6);
    expect(alongFromStart(kept.at(-1)!)).toBeGreaterThan(689);
    // Points keep their heights and times.
    expect(kept[0][2]).toBe(100);
    expect(kept[0][3]).not.toBeNull();
  });

  it('measures across segments, a gap between them not walked', () => {
    // 200 m, then a gap of 500 m, then 800 m: the first 300 m walked end 100 m into the second.
    const out = trimEnds([walk(200), walk(800, 10, 700)], 300);
    expect(out).toHaveLength(1);
    expect(alongFromStart(out[0][0])).toBeGreaterThanOrEqual(800 - 1e-6);
    expect(alongFromStart(out[0][0])).toBeLessThan(811);
    expect(alongFromStart(out[0].at(-1)!)).toBeLessThanOrEqual(1200 + 1e-6);
  });

  it('keeps nothing of a walk shorter than both ends together', () => {
    expect(trimEnds([walk(590)], 300)).toEqual([]);
    expect(trimEnds([], 300)).toEqual([]);
  });

  it('leaves a walk alone with nothing to trim', () => {
    const w = [walk(100)];
    expect(trimEnds(w, 0)).toEqual(w);
  });
});
