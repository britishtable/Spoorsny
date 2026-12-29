import { describe, expect, it } from 'vitest';
import { naismithS, dayProgress, formatDuration } from './trip-progress';

describe('naismithS', () => {
  it('allows an hour per 5 km plus an hour per 600 m of climb', () => {
    expect(naismithS(5000, 0)).toBe(3600);
    expect(naismithS(5000, 600)).toBe(7200);
  });
});

describe('formatDuration', () => {
  it.each([[600, '10 min'], [3600, '1 h'], [7800, '2 h 10']])('%ss is %s', (s, out) => {
    expect(formatDuration(s)).toBe(out);
  });
});

describe('dayProgress', () => {
  // A 2 km line due north, climbing 300 m evenly.
  const coords = Array.from({ length: 21 }, (_, i) => [19.3, -33.5 + i * 0.0009045, 1000 + i * 15] as [number, number, number]);
  const fix = (lat: number, lon = 19.3) => ({ lon, lat, accuracy: 6, at: 1_000_000 });
  it('on the line: distance and climb left, and before a pace is known what to allow, with no arrival', () => {
    const p = dayProgress({ coords, fix: fix(-33.5 + 10 * 0.0009045), prev: null, now: 1_000_000, pace: null })!;
    expect(p.status.kind).toBe('on');
    expect(p.headline).toBe('1.0 km · +150 m to go');
    // 1 km is 21 min; 150 m up, on ground of no known grade, 27.
    expect(p.detail).toBe('allow 48 min');
  });
  it("once the hiker's pace is known, the time left and the arrival", () => {
    const p = dayProgress({ coords, fix: fix(-33.5 + 10 * 0.0009045), prev: null, now: 1_000_000, pace: 0.8 })!;
    expect(p.detail).toMatch(/^~38 min left · arrive \d\d:\d\d$/);
  });
  it('off the line: says by how far', () => {
    const p = dayProgress({ coords, fix: fix(-33.5 + 10 * 0.0009045, 19.302), prev: null, now: 1_000_000, pace: null })!;
    expect(p.status.kind).toBe('off');
    expect(p.headline).toMatch(/^Off the day's line by 1\d\d m$/);
  });
});

describe('low-risk review fixes', () => {
  it('counts climb left from where the hiker is, the way the card counts it', () => {
    // 0 m to 1000 m: one 100 m rise per 100 m segment, then flat. A hiker halfway along the first
    // segment has 50 m of that rise left, not 100.
    const coords = Array.from({ length: 11 }, (_, i) => [19.4, -33.5 + i * 0.0009, 1000 + i * 100] as [number, number, number]);
    const fix = { lon: 19.4, lat: -33.5 + 0.00045, accuracy: 5, at: 0 };
    const p = dayProgress({ coords, fix, prev: null, now: 0, pace: null })!;
    expect(p.climbLeftM).toBe(950);
  });
});
