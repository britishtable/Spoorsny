import { describe, expect, it } from 'vitest';
import { acceptFix, RECORD_STEP_M, type TrackPoint } from '../track/track';
import { walkS } from '../map/walking-time';
import { syntheticWalk } from './fixtures/synthetic-walk';
import { paceSoFar, wholePace } from './pace';

const T0 = new Date(2026, 11, 10, 6).getTime();
const MIN = 60_000;
/** A point a minute, north from here: `m` metres on, at `alt`. */
const walk = (mins: number, mPerMin: number, over: { from?: number; m0?: number; alt?: (i: number) => number } = {}): TrackPoint[] =>
  Array.from({ length: mins + 1 }, (_, i) => ({
    lon: 19.3, lat: -33.5 + ((over.m0 ?? 0) + i * mPerMin) / 111_195, at: T0 + ((over.from ?? 0) + i) * MIN, accuracy: 5,
    ...(over.alt ? { alt: over.alt(i) } : {})
  }));
const pace = (track: TrackPoint[], now = track[track.length - 1].at) => wholePace(paceSoFar({ track }, now));

describe('a pace from a recording', () => {
  it('is not known before 15 minutes of moving, and a kilometre or 100 m of climb', () => {
    expect(pace(walk(14, 90))).toBeNull();
    expect(pace(walk(18, 50))).toBeNull();
    expect(pace(walk(18, 60))).not.toBeNull();
    expect(pace(walk(18, 30, { alt: (i) => 500 + i * 9 }))).not.toBeNull();
  });
  it('is the time taken over what the ground is timed at', () => {
    // 1.2 km in 30 minutes on the flat, timed at 25.
    expect(pace(walk(30, 40))).toBeCloseTo(1.19, 1);
  });
  it('of a hiker far quicker than allowed for is their own, not held at a floor', () => {
    const w = syntheticWalk();
    const kept: TrackPoint[] = [];
    for (const [lon, lat, alt, at] of w.segments[0]) {
      const fix: TrackPoint = { lon, lat, alt: alt!, at: at!, accuracy: 5 };
      if (acceptFix(kept, fix, RECORD_STEP_M)) kept.push(fix);
    }
    const got = paceSoFar({ track: kept }, kept.at(-1)!.at)!;
    const movingS = (kept.at(-1)!.at - kept[0].at) / 1000 - 600;
    const truth = movingS / walkS({ distanceM: 4480, climbM: 1000, descentM: 0 }, null);
    expect(Math.abs(got.ratio - truth) / truth).toBeLessThan(0.1);
    expect(got.ratio).toBeLessThan(0.5);
  });
  it('leaves out a pause in the recording: its ground, its climb and its time', () => {
    const first = walk(36, 40, { alt: () => 1000 });
    const after = walk(36, 40, { from: 66, m0: 3600, alt: () => 1400 });
    after[0] = { ...after[0], resumed: true };
    expect(pace([...first, ...after])).toBeCloseTo(pace(first)!, 2);
  });
  it('leaves out driving, and yesterday', () => {
    const t = walk(30, 66, { from: 20 });
    const drive: TrackPoint[] = [{ lon: 19.3, lat: -33.7, at: T0, accuracy: 5 }];
    expect(pace([...drive, ...t])).toBeCloseTo(pace(t)!, 5);
    expect(pace(walk(60, 60), T0 + 24 * 60 * MIN)).toBeNull();
  });
  it('does not count GPS height jitter as climb', () => {
    expect(pace(walk(60, 50, { alt: (i) => 1500 + (i % 2) * 6 }))).toBeCloseTo(pace(walk(60, 50))!, 1);
  });
  it('counts rests, up to as long as the walking', () => {
    const rest = (mins: number) => [...walk(30, 50), ...walk(30, 50, { from: 30 + mins, m0: 1500 })];
    expect(paceSoFar({ track: rest(30) }, T0 + 90 * MIN)!.stops).toBeCloseTo(0.5, 1);
    expect(paceSoFar({ track: rest(200) }, T0 + 260 * MIN)!.stops).toBe(1);
  });
});
