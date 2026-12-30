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

/** A walk of a fix a second whose speeds, east and up in m/s, are given for so many seconds each. */
function legs(parts: { s: number; east?: number; up?: number }[], { posM = 0, altM = 0, seed = 1 } = {}): TrackPt[] {
  let state = seed;
  const rand = () => ((state = (state * 48271) % 2147483647) / 2147483647);
  const normal = () => Math.sqrt(-2 * Math.log(1 - rand())) * Math.cos(2 * Math.PI * rand());
  const wander = (m: number, tauS: number) => {
    const k = Math.exp(-1 / tauS);
    let v = m * normal();
    return () => (v = k * v + Math.sqrt(1 - k * k) * m * normal());
  };
  const [x, y, z] = [wander(posM, 60), wander(posM, 60), wander(altM, 40)];
  const out: TrackPt[] = [];
  let [e, h, t] = [0, 500, 0];
  for (const p of parts) {
    for (let i = 0; i < p.s; i++) {
      out.push([19 + (e + x()) / 92_700, -33.5 + y() / 111_195, h + z(), t]);
      [e, h, t] = [e + (p.east ?? 0), h + (p.up ?? 0), t + 1000];
    }
  }
  return out;
}

describe('moving and stopped', () => {
  // 630 m of climb an hour on ground so steep that the map moves by 0.18 m a second.
  it.each([1, 2, 3])('a slow, steep climb is moving, however little ground it covers (walk %i)', (seed) => {
    const s = legs([{ s: 3600, east: 0.18, up: 0.175 }], { posM: 3, altM: 12, seed });
    expect(walkedStretch(s).movingS!).toBeGreaterThan(3300);
    expect(walkedStretch(s, s.map((_, i) => 500 + i * 0.175)).movingS!).toBeGreaterThan(3400);
  });

  it('and so is a slow, steep way down', () => {
    expect(walkedStretch(legs([{ s: 3600, east: 0.15, up: -0.175 }], { posM: 3, altM: 12 })).movingS!).toBeGreaterThan(3300);
  });

  it('a rest on such a climb is still a stop', () => {
    const s = legs([{ s: 1800, east: 0.18, up: 0.175 }, { s: 1200 }, { s: 1800, east: 0.18, up: 0.175 }], { posM: 3, altM: 5 });
    expect(Math.abs(walkedStretch(s).movingS! - 3600)).toBeLessThan(420);
  });

  it.each([1, 2, 3, 4])('a phone lying still under a rough sky walks nowhere (stand %i)', (seed) => {
    const s = legs([{ s: 600, east: 1.2 }, { s: 5400 }, { s: 600, east: 1.2 }], { posM: 8, altM: 12, seed });
    for (const got of [walkedStretch(s), walkedStretch(recorded([s], RECORD_STEP_M)[0])]) {
      expect(got.distanceM).toBeGreaterThan(1350);
      expect(got.distanceM).toBeLessThan(1650);
      expect(got.movingS!).toBeLessThan(1500);
    }
  });
});

describe('a clock that goes wrong', () => {
  const walk = () => syntheticWalk().segments[0].slice(0, 6000);
  const figures = (s: TrackPt[]) => walkedStretch(s);
  const spoil = (at: number, time: number | null) => walk().map((p, i): TrackPt => (i === at ? [p[0], p[1], p[2], time] : p));

  it.each([
    ['one missing time', 3000, null],
    ['one missing at the start', 0, null],
    ['one a year ahead', 3000, 366 * 86_400_000],
    ['one an hour ahead', 3000, 3_600_000],
    ['the last a year ahead', 5999, 366 * 86_400_000],
    ['the first a year ahead', 0, 366 * 86_400_000],
    ['one an hour back', 3000, -3_600_000],
    ['the first from 1970', 0, -Infinity]
  ])('%s changes nothing to speak of', (_what, at, off) => {
    const good = figures(walk());
    const got = figures(spoil(at, off === null ? null : off === -Infinity ? 0 : walk()[at][3]! + off));
    within(got.distanceM, good.distanceM, 0.01);
    within(got.ascentM!, good.ascentM!, 0.02);
    within(got.movingS!, good.movingS!, 0.02);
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

describe("the map's heights gone wrong", () => {
  it('are in no figure: a hike keeps its climb and its top with a spoilt map kept beside it', () => {
    const s = legs([{ s: 1800, east: 1, up: 0.1 }]);
    const ground = s.map((_, i) => Math.round(3000 + i * 0.1));
    // Along a band of 80 m, each cell's height is one of those an old map can hold there.
    const spoilt = ground.map((h, i) => (i >= 1000 && i < 1080 ? [6358, -195, 2723][Math.floor(i / 30) % 3] : h));
    const [good, bad] = [walkedStretch(s, ground), walkedStretch(s, spoilt)];
    expect(Math.abs(bad.ascentM! - good.ascentM!)).toBeLessThan(1);
    expect(Math.max(...bad.heights.map((h) => h!))).toBeLessThan(3181);
    expect(Math.min(...bad.heights.map((h) => h!))).toBeGreaterThan(2995);
  });

  it('nor in those of a drawn line', () => {
    const line = legs([{ s: 600, east: 1 }]).map((p): TrackPt => [p[0], p[1], null, null]);
    expect(walkedStretch(line, line.map((_, i) => (i === 300 ? 6000 : 3000))).ascentM).toBe(0);
  });
});
