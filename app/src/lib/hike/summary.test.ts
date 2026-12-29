import { describe, expect, it } from 'vitest';
import { totalAscentM, totalDistanceM, type Point3 } from '../map/profile';
import { haversineM } from '../map/snap';
import { naismithS } from '../map/trip-progress';
import type { TrackPt } from '../tracks/gpx';
import type { Pass } from './ahead';
import type { HikePlan } from './plan';
import type { RouteShape } from './shape';
import { STOP_MIN_S, STOP_SPEED_MS } from '../tracks/walked';
import { syntheticWalk } from './fixtures/synthetic-walk';
import { buildSummary } from './summary';

const LON = 19.32;
const LAT = -33.48;
const M_PER_DEG = (6371000 * Math.PI) / 180;
const KX = M_PER_DEG * Math.cos((LAT * Math.PI) / 180);
/** A point `north` metres from the start and `east` metres to the side. */
const at = (north: number, east = 0): [number, number] => [LON + east / KX, LAT + north / M_PER_DEG];

const T0 = Date.UTC(2026, 11, 22, 6, 0, 0);
const SPEED = 4000 / 3600; // 4 km/h
const STEP_S = 10;

/** A fixed sequence in [-1, 1], so the jitter is the same on every run. */
function jitter(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return (s / 2147483648) * 2 - 1;
  };
}

/**
 * A straight 5 km walk north at 4 km/h, a fix every 10 s, climbing 2 m in every 100, with a stop of
 * `stopS` seconds halfway where the fixes jitter by up to 10 m each way.
 */
function walkWithStop(stopS = 40 * 60, lengthM = 5000): { segments: TrackPt[][]; finishedAt: number } {
  const rand = jitter(7);
  const pts: TrackPt[] = [];
  const half = lengthM / 2;
  let t = T0;
  for (let d = 0; d <= half; d += SPEED * STEP_S, t += STEP_S * 1000) {
    pts.push([...at(d), 100 + d * 0.02, t]);
  }
  for (let s = 0; s < stopS; s += STEP_S, t += STEP_S * 1000) {
    pts.push([...at(half + rand() * 10, rand() * 10), 100 + half * 0.02 + rand(), t]);
  }
  for (let d = half; d <= lengthM; d += SPEED * STEP_S, t += STEP_S * 1000) {
    pts.push([...at(d), 100 + d * 0.02, t]);
  }
  return { segments: [pts], finishedAt: pts.at(-1)![3]! };
}

const line: Point3[] = Array.from({ length: 51 }, (_, i) => [...at(i * 100), 100 + i * 2] as Point3);
const plan = (shape: RouteShape | null, coords: Point3[] = line, source: HikePlan['source'] = 'route'): HikePlan => ({
  source,
  routeIds: source === 'route' ? ['r1'] : [],
  label: 'Test',
  shape,
  coords,
  regionId: 'cape'
});
const pass = (id: string, atMs: number, alongM: number): Pass => ({ id, name: `Place ${id}`, kind: 'viewpoint', at: atMs, alongM });

describe('buildSummary: actual', () => {
  it('stops of 2 minutes or more slower than 0.2 m/s are stopped, and their drift is no distance', () => {
    expect(STOP_SPEED_MS).toBe(0.2);
    expect(STOP_MIN_S).toBe(120);
    const { segments, finishedAt } = walkWithStop();
    const s = buildSummary({ plan: plan('one-way'), track: { segments }, passes: [], startedAt: T0, finishedAt, hideEnds: false });
    expect(s.version).toBe(1);
    expect(s.actual.elapsedS).toBe(Math.round((finishedAt - T0) / 1000));
    expect(s.actual.stoppedS).toBeGreaterThan(2400 - 60);
    expect(s.actual.stoppedS).toBeLessThan(2400 + 60);
    expect(s.actual.movingS! + s.actual.stoppedS!).toBe(s.actual.elapsedS);
    expect(Math.abs(s.actual.distanceM! - 5000) / 5000).toBeLessThan(0.02);
    // 100 m of climb, counted in steps of 10 m or more (the last part step is lost); the stop's
    // height wobble of a metre adds none.
    expect(s.actual.ascentM).toBeGreaterThanOrEqual(90);
    expect(s.actual.ascentM).toBeLessThan(110);
  });

  it('a walk without a stop is all moving', () => {
    const { segments, finishedAt } = walkWithStop(0);
    const s = buildSummary({ plan: null, track: { segments }, passes: [], startedAt: T0, finishedAt, hideEnds: false });
    expect(s.actual.stoppedS).toBe(0);
    expect(s.actual.movingS).toBe(s.actual.elapsedS);
  });

  it('a gap between segments is not walked', () => {
    const { segments } = walkWithStop(0, 1000);
    const pts = segments[0];
    const later = pts.map((p): TrackPt => [p[0] + 0.1, p[1], p[2], p[3]! + 3_600_000]);
    const s = buildSummary({ plan: null, track: { segments: [pts, later] }, passes: [], startedAt: T0, finishedAt: later.at(-1)![3]!, hideEnds: false });
    expect(Math.abs(s.actual.distanceM! - 2000)).toBeLessThan(40);
    // The time between the segments is stopped: the two add up to the whole.
    expect(Math.abs(s.actual.movingS! - 1800)).toBeLessThan(30);
    expect(s.actual.stoppedS).toBe(s.actual.elapsedS - s.actual.movingS!);
  });

  it('reads the map heights beside a recording before its own', () => {
    const { segments, finishedAt } = walkWithStop(0, 1000);
    const flat = segments.map((seg) => seg.map(() => 500));
    const s = buildSummary({ plan: null, track: { segments, mapHeights: flat }, passes: [], startedAt: T0, finishedAt, hideEnds: false });
    expect(s.actual.ascentM).toBe(0);
    expect(s.profile!.every((p) => p.elevationM === 500)).toBe(true);
  });

  it('a track without times has distance but no moving or stopped time', () => {
    const { segments } = walkWithStop(0, 1000);
    const untimed = segments.map((seg) => seg.map((p): TrackPt => [p[0], p[1], p[2], null]));
    const s = buildSummary({ plan: null, track: { segments: untimed }, passes: [], startedAt: T0, finishedAt: T0 + 900_000, hideEnds: false });
    expect(s.actual.distanceM).toBeGreaterThan(980);
    expect(s.actual.movingS).toBeNull();
    expect(s.actual.stoppedS).toBeNull();
    expect(s.actual.elapsedS).toBe(900);
  });

  it('pace is the moving time over what Naismith gives the walk', () => {
    const { segments, finishedAt } = walkWithStop();
    const s = buildSummary({ plan: null, track: { segments }, passes: [], startedAt: T0, finishedAt, hideEnds: false });
    const expected = s.actual.movingS! / naismithS(s.actual.distanceM!, s.actual.ascentM!);
    // Kept to two decimals.
    expect(Math.abs(s.pace! - expected)).toBeLessThanOrEqual(0.005);
  });
});

describe('buildSummary: a whole day out, recorded by a phone', () => {
  it.each([false, true])('every figure is the walk\'s own, ends hidden or not (%s)', (hideEnds) => {
    const w = syntheticWalk();
    const s = buildSummary({ plan: null, track: { segments: w.segments }, passes: [], startedAt: w.startedAt, finishedAt: w.finishedAt, hideEnds });
    const { actual } = s;
    expect(Math.abs(actual.distanceM! - w.truth.distanceM) / w.truth.distanceM).toBeLessThan(0.02);
    expect(Math.abs(actual.ascentM! - w.truth.ascentM) / w.truth.ascentM).toBeLessThan(0.1);
    expect(actual.elapsedS).toBe(w.truth.elapsedS);
    expect(actual.movingS! + actual.stoppedS!).toBe(actual.elapsedS);
    // The ten-minute stop and the quarter of an hour paused.
    expect(Math.abs(actual.stoppedS! - 1500)).toBeLessThan(120);
    const pace = w.truth.movingS / naismithS(w.truth.distanceM, w.truth.ascentM);
    expect(Math.abs(s.pace! - pace)).toBeLessThan(0.1);
    // The profile is as long as the walk, and never steeper than the hill (30 in 100) by much.
    const profile = s.profile!;
    expect(Math.abs(profile.at(-1)!.distanceM - actual.distanceM!)).toBeLessThanOrEqual(1);
    for (let i = 1; i < profile.length; i++) {
      const run = profile[i].distanceM - profile[i - 1].distanceM;
      expect(Math.abs(profile[i].elevationM - profile[i - 1].elevationM)).toBeLessThanOrEqual(run * 0.6 + 2);
    }
  });
});

describe('buildSummary: no recording', () => {
  it('shows the plan and the elapsed time only', () => {
    const passes = [pass('a', T0 + 600_000, 1000)];
    for (const track of [null, { segments: [] }, { segments: [[[LON, LAT, null, T0] as TrackPt]] }]) {
      const s = buildSummary({ plan: plan('one-way'), track, passes, startedAt: T0, finishedAt: T0 + 7_200_000, hideEnds: false });
      expect(s.shape).toEqual([]);
      expect(s.profile).toBeNull();
      expect(s.pace).toBeNull();
      expect(s.actual).toEqual({ distanceM: null, ascentM: null, elapsedS: 7200, movingS: null, stoppedS: null });
      expect(s.planned).not.toBeNull();
      expect(s.passed).toEqual([{ name: 'Place a', kind: 'viewpoint', at: T0 + 600_000 }]);
    }
  });
});

describe('buildSummary: planned', () => {
  it("is the plan line's distance and climb, and Naismith's time for them", () => {
    const s = buildSummary({ plan: plan('one-way'), track: null, passes: [], startedAt: T0, finishedAt: T0, hideEnds: false });
    expect(s.planned!.distanceM).toBe(Math.round(totalDistanceM(line)));
    expect(s.planned!.ascentM).toBe(Math.round(totalAscentM(line)!));
    expect(s.planned!.naismithS).toBe(Math.round(naismithS(s.planned!.distanceM, s.planned!.ascentM)));
    expect(s.routeLine!.length).toBeGreaterThanOrEqual(2);
    expect(s.routeLine![0]).toEqual([Number(line[0][0].toFixed(5)), Number(line[0][1].toFixed(5))]);
  });

  it('an out-and-back is the line out and the same line back', () => {
    const s = buildSummary({ plan: plan('out-and-back'), track: null, passes: [], startedAt: T0, finishedAt: T0, hideEnds: false });
    expect(s.planned!.distanceM).toBe(Math.round(2 * totalDistanceM(line)));
    // Out climbs 100 m; back climbs none.
    expect(s.planned!.ascentM).toBe(Math.round(totalAscentM(line)! + totalAscentM([...line].reverse())!));
    expect(s.planned!.naismithS).toBe(Math.round(naismithS(s.planned!.distanceM, s.planned!.ascentM)));
  });

  it('a free walk has no plan', () => {
    for (const p of [plan(null, [], 'free'), plan('one-way', [])]) {
      const s = buildSummary({ plan: p, track: null, passes: [], startedAt: T0, finishedAt: T0, hideEnds: false });
      expect(s.planned).toBeNull();
      expect(s.routeLine).toBeNull();
    }
    expect(buildSummary({ plan: null, track: null, passes: [], startedAt: T0, finishedAt: T0, hideEnds: false }).planned).toBeNull();
  });
});

describe('buildSummary: hidden ends', () => {
  const along = (p: [number, number]) => haversineM([LON, LAT], p);

  it('hides the ends of the shape and the times of places passed near them', () => {
    const { segments, finishedAt } = walkWithStop();
    const t150 = T0 + Math.round((150 / SPEED) * 1000);
    const passes = [pass('near-start', t150, 150), pass('middle', T0 + 1_000_000, 1100), pass('near-end', finishedAt - 60_000, 4930)];
    const s = buildSummary({ plan: plan('one-way'), track: { segments }, passes, startedAt: T0, finishedAt, hideEnds: true });
    expect(s.passed).toEqual([
      { name: 'Place near-start', kind: 'viewpoint', at: null },
      { name: 'Place middle', kind: 'viewpoint', at: T0 + 1_000_000 },
      { name: 'Place near-end', kind: 'viewpoint', at: null }
    ]);
    expect(s.shape).toHaveLength(1);
    expect(along(s.shape[0][0])).toBeGreaterThanOrEqual(300);
    expect(along(s.shape[0].at(-1)!)).toBeLessThanOrEqual(5000 - 300);
    expect(s.profile![0].distanceM).toBe(0);
    // The figures are the whole walk's: they say how far, not where.
    expect(Math.abs(s.actual.distanceM! - 5000) / 5000).toBeLessThan(0.02);
  });

  it('shows the same walk whole when its ends are not hidden', () => {
    const { segments, finishedAt } = walkWithStop();
    const t150 = T0 + Math.round((150 / SPEED) * 1000);
    const s = buildSummary({ plan: plan('one-way'), track: { segments }, passes: [pass('a', t150, 150)], startedAt: T0, finishedAt, hideEnds: false });
    expect(s.passed[0].at).toBe(t150);
    expect(along(s.shape[0][0])).toBeLessThan(1);
  });

  it('hides every point within 300 m of the start or the end, wherever in the walk', () => {
    // North 1000 m, back south to 100 m from the start, then east 1500 m: the walk comes back
    // within 300 m of where it began halfway through.
    const pts: TrackPt[] = [];
    let t = T0;
    const step = SPEED * STEP_S;
    let passAt = 0;
    for (let d = 0; d <= 1000; d += step, t += STEP_S * 1000) pts.push([...at(d), 100, t]);
    for (let d = 1000; d >= 100; d -= step, t += STEP_S * 1000) {
      if (passAt === 0 && d <= 150) passAt = t;
      pts.push([...at(d), 100, t]);
    }
    for (let e = 0; e <= 1500; e += step, t += STEP_S * 1000) pts.push([...at(100, e), 100, t]);
    const finishedAt = pts.at(-1)![3]!;
    const end = at(100, 1500);
    const middle = T0 + 400_000;
    const s = buildSummary({
      plan: null, track: { segments: [pts] }, passes: [pass('back-near-start', passAt, 0), pass('far', middle, 0)],
      startedAt: T0, finishedAt, hideEnds: true
    });
    const flat = s.shape.flat();
    expect(flat.length).toBeGreaterThan(2);
    for (const p of flat) {
      expect(along(p)).toBeGreaterThan(299);
      expect(haversineM(end, p)).toBeGreaterThan(299);
    }
    // No straight line is drawn across the hidden stretch: the shape is two runs.
    expect(s.shape).toHaveLength(2);
    expect(s.passed.map((p) => p.at)).toEqual([null, middle]);
    // The figures are still the whole walk's.
    expect(Math.abs(s.actual.distanceM! - 3400)).toBeLessThan(60);
  });

  it('a walk shorter than both hidden ends shows no line and no times', () => {
    const { segments, finishedAt } = walkWithStop(0, 500);
    const s = buildSummary({ plan: null, track: { segments }, passes: [pass('a', T0 + 200_000, 250)], startedAt: T0, finishedAt, hideEnds: true });
    expect(s.shape).toEqual([]);
    // How high and how far, not where: the hiker's own, like the figures.
    expect(s.profile!.at(-1)!.distanceM).toBe(s.actual.distanceM);
    expect(s.passed[0].at).toBeNull();
  });

  it('without a recording, hides the times of places within 300 m of either end of the plan line', () => {
    const passes = [pass('a', T0 + 1, 150), pass('b', T0 + 2, 2500), pass('c', T0 + 3, 4800)];
    const s = buildSummary({ plan: plan('one-way'), track: null, passes, startedAt: T0, finishedAt: T0 + 9, hideEnds: true });
    expect(s.passed.map((p) => p.at)).toEqual([null, T0 + 2, null]);
  });

  it("a followed track's own line is not drawn when the ends are hidden: it may start at home", () => {
    // All passed mid-walk, so only where they are on the followed line decides.
    const mid = T0 + 2_000_000;
    const passes = [pass('a', mid, 150), pass('b', mid, 2500), pass('c', mid, 4800)];
    const { segments, finishedAt } = walkWithStop(0);
    for (const track of [null, { segments }]) {
      const s = buildSummary({ plan: plan('one-way', line, 'track'), track, passes, startedAt: T0, finishedAt, hideEnds: true });
      expect(s.routeLine).toBeNull();
      // Still the plan's figures: how far, not where.
      expect(s.planned!.distanceM).toBe(Math.round(totalDistanceM(line)));
      // A place near either end of the followed line keeps its name, not its time.
      expect(s.passed.map((p) => p.at)).toEqual([null, mid, null]);
    }
    const shown = buildSummary({ plan: plan('one-way', line, 'track'), track: null, passes, startedAt: T0, finishedAt, hideEnds: false });
    expect(shown.routeLine!.length).toBeGreaterThanOrEqual(2);
  });

  it('a published route stays drawn whole when the ends are hidden', () => {
    const s = buildSummary({ plan: plan('one-way'), track: null, passes: [], startedAt: T0, finishedAt: T0, hideEnds: true });
    expect(s.routeLine![0]).toEqual([Number(line[0][0].toFixed(5)), Number(line[0][1].toFixed(5))]);
  });
});

describe('buildSummary: size', () => {
  it('keeps the record small: at most 300 points of shape and route, 200 of profile', () => {
    // A long day: 20 km at a fix a second, wandering.
    const rand = jitter(3);
    const pts: TrackPt[] = Array.from({ length: 20_000 }, (_, i) => [...at(i, rand() * 30), 100 + Math.sin(i / 500) * 200, T0 + i * 1000]);
    const long: Point3[] = pts.map((p) => [p[0], p[1], p[2]!]);
    const s = buildSummary({ plan: plan('loop', long), track: { segments: [pts] }, passes: [], startedAt: T0, finishedAt: T0 + 20_000_000, hideEnds: false });
    expect(s.shape.flat().length).toBeLessThanOrEqual(300);
    expect(s.routeLine!.length).toBeLessThanOrEqual(300);
    expect(s.profile!.length).toBeLessThanOrEqual(200);
    expect(s.profile!.at(-1)!.distanceM).toBeGreaterThan(19_000);
    for (const [lon, lat] of s.shape.flat()) {
      expect(lon).toBe(Number(lon.toFixed(5)));
      expect(lat).toBe(Number(lat.toFixed(5)));
    }
    for (const p of s.profile!) {
      expect(Number.isInteger(p.distanceM) && Number.isInteger(p.elevationM)).toBe(true);
    }
    expect(JSON.stringify(s).length).toBeLessThan(64 * 1024);
  });
});
