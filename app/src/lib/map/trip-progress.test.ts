import { describe, expect, it } from 'vitest';
import { naismithS, paceFactor, dayProgress, formatDuration } from './trip-progress';
import { syntheticWalk } from '$lib/hike/fixtures/synthetic-walk';
import { acceptFix, RECORD_STEP_M, type TrackPoint } from '$lib/track/track';
import { walkS } from './walking-time';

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

describe('paceFactor', () => {
  const pt = (lat: number, at: number, alt?: number): TrackPoint => ({ lon: 19.3, lat, at, accuracy: 5, alt });
  it('is 1 until there is half an hour of today to go on', () => {
    expect(paceFactor([pt(-33.5, 0), pt(-33.49, 20 * 60_000)], 20 * 60_000)).toBe(1);
  });
  it('compares the time taken with what the same ground is timed at', () => {
    // 1.11 km in 30 min on the flat, timed at 23: the pace is about 1.3.
    expect(paceFactor([pt(-33.5, 0, 1000), pt(-33.49, 30 * 60_000, 1000)], 30 * 60_000)).toBeCloseTo(1.28, 1);
  });
  it('does not call a hiker slow for rough ground', () => {
    const climb = Array.from({ length: 11 }, (_, i) => pt(-33.5 + i * 0.0005, i * 6 * 60_000, 500 + i * 25));
    const now = 60 * 60_000;
    expect(paceFactor(climb, now, 4)).toBeLessThan(paceFactor(climb, now, 1));
  });
  it('counts the way down', () => {
    const down = (drop: number) => Array.from({ length: 11 }, (_, i) => pt(-33.5 + i * 0.001, i * 6 * 60_000, 900 - i * drop));
    expect(paceFactor(down(50), 60 * 60_000)).toBeLessThan(paceFactor(down(0), 60 * 60_000));
  });
  it('stays within 0.6-2.5', () => {
    expect(paceFactor([pt(-33.5, 0), pt(-33.5001, 3 * 3600_000)], 3 * 3600_000)).toBe(2.5);
  });
  it('leaves out a pause in the recording: its ground, its climb and its time', () => {
    const walked = Array.from({ length: 7 }, (_, i) => pt(-33.5 + i * 0.002, i * 6 * 60_000, 1000));
    const after = Array.from({ length: 7 }, (_, i) => pt(-33.47 + i * 0.002, (66 + i * 6) * 60_000, 1400));
    const now = 102 * 60_000;
    const pace = paceFactor([...walked, { ...after[0], resumed: true }, ...after.slice(1)], now);
    expect(pace).toBeCloseTo(paceFactor(walked, now), 5);
    expect(paceFactor([...walked, ...after], now)).not.toBeCloseTo(pace, 1);
  });
  it('counts only today', () => {
    const yesterday = -24 * 3600_000;
    expect(paceFactor([pt(-33.5, yesterday), pt(-33.4, yesterday + 3600_000)], 0)).toBe(1);
  });
});

describe('dayProgress', () => {
  // A 2 km line due north, climbing 300 m evenly.
  const coords = Array.from({ length: 21 }, (_, i) => [19.3, -33.5 + i * 0.0009045, 1000 + i * 15] as [number, number, number]);
  const fix = (lat: number, lon = 19.3) => ({ lon, lat, accuracy: 6, at: 1_000_000 });
  it('on the line: distance and climb left, and before a pace is known what to allow, with no arrival', () => {
    const p = dayProgress({ coords, fix: fix(-33.5 + 10 * 0.0009045), prev: null, now: 1_000_000, pace: 1 })!;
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
    const p = dayProgress({ coords, fix: fix(-33.5 + 10 * 0.0009045, 19.302), prev: null, now: 1_000_000, pace: 1 })!;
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
    const p = dayProgress({ coords, fix, prev: null, now: 0, pace: 1 })!;
    expect(p.climbLeftM).toBe(950);
  });
  it('leaves driving out of the pace', () => {
    const t0 = new Date(2026, 11, 10, 6).getTime();
    // 20 km in 20 min by car, then 2 km walked in 30 min on the flat.
    const drive = [0, 1].map((i) => ({ lon: 19.0 + i * 0.215, lat: -33.5, at: t0 + i * 20 * 60_000, accuracy: 5 }));
    const walk = Array.from({ length: 31 }, (_, i) => ({ lon: 19.215 + i * 0.000715, lat: -33.5, at: t0 + 20 * 60_000 + i * 60_000, accuracy: 5 }));
    const f = paceFactor([...drive, ...walk], t0 + 50 * 60_000);
    expect(f).toBeCloseTo(0.71, 1); // 30 min for 2 km, timed at 42
  });
  it("reads a noisy recording's climb as the hill's", () => {
    const w = syntheticWalk();
    const kept: TrackPoint[] = [];
    // The way up, all of it climbing, at half the speed: within what a pace may be.
    for (const [lon, lat, alt, at] of w.segments[0]) {
      const fix: TrackPoint = { lon, lat, alt: alt!, at: w.startedAt + (at! - w.startedAt) * 2, accuracy: 5 };
      if (acceptFix(kept, fix, RECORD_STEP_M)) kept.push(fix);
    }
    const now = kept.at(-1)!.at;
    const truth = (now - kept[0].at) / 1000 / walkS({ distanceM: 4480, climbM: 1000, descentM: 0 }, 2);
    expect(Math.abs(paceFactor(kept, now, 2) - truth) / truth).toBeLessThan(0.15);
  });
  it('does not count GPS height jitter as climb', () => {
    const t0 = new Date(2026, 11, 10, 6).getTime();
    const jitter = Array.from({ length: 61 }, (_, i) => ({ lon: 19.2 + i * 0.000536, lat: -33.5, at: t0 + i * 60_000, accuracy: 5, alt: 1500 + (i % 2) * 6 }));
    // 3 km in 60 min, flat: as it is timed.
    expect(paceFactor(jitter, t0 + 60 * 60_000)).toBeCloseTo(1, 1);
  });
});
