import { describe, expect, it } from 'vitest';
import { STOP_S, syntheticWalk } from '../hike/fixtures/synthetic-walk';
import { acceptFix, RECORD_STEP_M, type TrackPoint } from '../track/track';
import type { TrackPt } from './gpx';
import { climbOf, walkedStretch, walkedTrack } from './walked';

const within = (got: number, truth: number, share: number) => {
  expect(got).toBeGreaterThan(truth * (1 - share));
  expect(got).toBeLessThan(truth * (1 + share));
};

/** What the recorder keeps of a walk's fixes. */
function recorded(segments: TrackPt[][], stepM: number): TrackPt[][] {
  return segments.map((s) => {
    let last: TrackPoint[] = [];
    return s.filter((p) => {
      const fix = { lon: p[0], lat: p[1], at: p[3]!, accuracy: 5 };
      if (!acceptFix(last, fix, stepM)) return false;
      last = [fix];
      return true;
    });
  });
}

describe('climbOf', () => {
  it('counts a rise from its low to its high, however slow', () => {
    expect(climbOf(Array.from({ length: 101 }, (_, i) => 200 + i))).toBe(100);
  });
  it('a small fall on the way up is not climbed again', () => {
    expect(climbOf([0, 50, 44, 90, 84, 100])).toBe(100);
  });
  it('a fall as big as the swing is', () => {
    expect(climbOf([0, 50, 30, 100, 0])).toBe(120);
  });
  it('wander on the level is no climb', () => {
    expect(climbOf(Array.from({ length: 500 }, (_, i) => 100 + (i % 2) * 9))).toBe(0);
  });
  it('the way down walked back is as much climb', () => {
    const h = [0, 40, 25, 80, 20, 60];
    expect(climbOf([...h].reverse())).toBe(climbOf(h) - 60);
  });
});

describe('a noisy recording of a walk of known length', () => {
  it.each([1, 2, 3, 4])('comes to what was walked, a fix a second (walk %i)', (seed) => {
    const w = syntheticWalk({ seed });
    const got = walkedTrack(w.segments);
    within(got.distanceM, w.truth.distanceM, 0.02);
    within(got.ascentM!, w.truth.ascentM, 0.1);
    within(got.movingS!, w.truth.movingS, 0.02);
  });

  it.each([1, 2, 3, 4])('and with only the points the recorder keeps (walk %i)', (seed) => {
    const w = syntheticWalk({ seed });
    const got = walkedTrack(recorded(w.segments, RECORD_STEP_M));
    within(got.distanceM, w.truth.distanceM, 0.03);
    within(got.ascentM!, w.truth.ascentM, 0.1);
    within(got.movingS!, w.truth.movingS, 0.03);
  });

  it("climbs what the ground does with the map's heights", () => {
    const w = syntheticWalk();
    within(walkedTrack(w.segments, w.ground).ascentM!, w.truth.ascentM, 0.02);
  });

  it('a climb by tight zigzags is walking, not standing still', () => {
    const w = syntheticWalk({ posM: 3 });
    // The first stretch: up, with the one stop.
    const s = w.segments[0];
    const spanS = (s.at(-1)![3]! - s[0][3]!) / 1000;
    expect(Math.abs(spanS - STOP_S - walkedStretch(s).movingS!)).toBeLessThan(60);
  });
});
