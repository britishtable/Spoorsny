import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pointAtDistance, totalDistanceM, type Point3 } from '../map/profile';
import type { Fix } from '../position/source';
import { reversedPlan, type HikePlan } from './plan';
import type { RouteShape } from './shape';
import { HOLD_M, stepProgress, type HikeProgress } from './progress';

const LON = 18.4;
const LAT = -34;
const M_PER_DEG = (6371000 * Math.PI) / 180;
/** A point `north` metres along the fixture line and `east` metres to the side of it. */
const at = (north: number, east = 0): [number, number] => [
  LON + east / (M_PER_DEG * Math.cos((LAT * Math.PI) / 180)),
  LAT + north / M_PER_DEG
];
const line: Point3[] = [at(0), at(2000)];
const plan = (shape: RouteShape | null, coords = line): HikePlan => ({
  source: shape ? 'route' : 'free',
  routeIds: [],
  label: 'Test',
  shape,
  coords,
  regionId: 'cape'
});
const fix = (north: number, east = 0, accuracy = 10): Fix => {
  const [lon, lat] = at(north, east);
  return { lon, lat, accuracy, at: 0 };
};
const near = (actual: number | null | undefined, expected: number) => {
  expect(actual).not.toBeNull();
  expect(Math.abs((actual as number) - expected)).toBeLessThan(3);
};
/** Fixes along the line, each step given what the one before left, through JSON as a reload would. */
function walk(p: HikePlan, alongs: number[], from: HikeProgress | null = null): HikeProgress {
  let s = from;
  for (const a of alongs) s = stepProgress(s && JSON.parse(JSON.stringify(s)), fix(a), p, 0);
  return s as HikeProgress;
}
const oab = plan('out-and-back');

describe('stepProgress', () => {
  it('heads to the start from a car park off the line', () => {
    const s = stepProgress(null, fix(283, 283), oab, 0);
    expect(s.phase).toBe('to-start');
    near(s.toStart?.metres, 400);
    expect(s.toStart?.bearing).toBe('SW');
    expect(s.off).toBe(false);
    expect(s.doneM).toBe(0);
  });

  it('gives the compass point from the fix to the start', () => {
    expect(stepProgress(null, fix(-283, -283), oab, 0).toStart?.bearing).toBe('NE');
  });

  it('joins only within 40 m, then counts done from there', () => {
    let s = stepProgress(null, fix(1000, 45), oab, 0);
    expect(s.phase).toBe('to-start');
    s = stepProgress(s, fix(1000, 35), oab, 0);
    expect(s.phase).toBe('out');
    near(s.joinedAtM, 1000);
    near(s.doneM, 0);
    near(walk(oab, [1300], s).doneM, 300);
  });

  it('counts an out-and-back down to the turnaround, then turns once', () => {
    let s = walk(oab, [0, 1200]);
    expect(s.phase).toBe('out');
    near(s.leftM, 800);
    expect(s.leftLabel).toBe('to the turnaround');
    s = walk(oab, [1980], s);
    expect(s.phase).toBe('back');
    expect(s.turnedNow).toBe(true);
    s = walk(oab, [1980], s);
    expect(s.turnedNow).toBe(false);
  });

  it('counts both legs on the way back', () => {
    const s = walk(oab, [0, 1980, 500]);
    near(s.doneM, 1980 + 1480);
    near(s.leftM, 500);
    expect(s.leftLabel).toBe('to the start');
  });

  it('never counts done back on an out-and-back turned short of the far end', () => {
    let s = walk(oab, [0, 1500]);
    let [last, from] = [s.doneM, 1500];
    for (const a of [1450, 1400, 1350, 1300, 1200, 1000]) {
      s = walk(oab, [a], s);
      expect(s.doneM).toBeGreaterThanOrEqual(last);
      // Never more than the step and the held metres at once: none saved up for the turn.
      expect(s.doneM - last).toBeLessThanOrEqual(from - a + HOLD_M + 1);
      [last, from] = [s.doneM, a];
    }
    near(s.doneM, 2000);
  });

  it('turns back early after a steady fall of 150 m', () => {
    let s = walk(oab, [0, 1500, 1400, 1360]);
    expect(s.phase).toBe('out');
    s = walk(oab, [1340], s);
    expect(s.phase).toBe('back');
    expect(s.turnedNow).toBe(true);
    near(s.doneM, 1500 + 160);
  });

  it('is on the way out again once well past where a short backtrack began, and not before', () => {
    let s = walk(oab, [0, 1000, 900, 840, 800]);
    expect(s.phase).toBe('back');
    s = walk(oab, [900, 1000, 1025], s);
    expect(s.phase).toBe('back');
    s = walk(oab, [1040], s);
    expect(s).toMatchObject({ phase: 'out', leftLabel: 'to the turnaround', turnedNow: false, backM: null });
    near(s.doneM, 1040);
    // Turning for good after that is still a turn.
    expect(walk(oab, [1500, 1400, 1340, 1300], s).phase).toBe('back');
  });

  it('is not sent out again by one wild fix, nor at the far end', () => {
    expect(walk(oab, [0, 1000, 900, 840, 800, 1050]).phase).toBe('back');
    expect(walk(oab, [0, 1900, 1955, 1990, 2000]).phase).toBe('back');
  });

  it('is not turned by jitter at the furthest point, or by one wild fix after resting there', () => {
    expect(walk(oab, [0, 1500, 1470, 1510]).phase).toBe('out');
    expect(walk(oab, [0, 1500, 1475, 1525, 1495, 1500, 1320]).phase).toBe('out');
  });

  it('is not turned by one outlier after resting just short of the furthest point', () => {
    // Two resting fixes 31 m short, then a wild one 180 m short.
    expect(walk(oab, [0, 1500, 1469, 1469, 1320]).phase).toBe('out');
    // Three small growing falls are not 150 m of steady walking back either.
    expect(walk(oab, [0, 1500, 1469, 1465, 1460, 1320]).phase).toBe('out');
    // Walking on back from there is.
    expect(walk(oab, [0, 1500, 1469, 1469, 1320, 1300, 1280]).phase).toBe('back');
  });

  it('keeps the fall count through an off-route fix', () => {
    const s = walk(oab, [0, 1500, 1400, 1360]);
    const off = stepProgress(s, fix(1350, 60), oab, 0);
    expect(off.off).toBe(true);
    expect(walk(oab, [1340], off).phase).toBe('back');
  });

  it('changes nothing on a rough fix', () => {
    const s = walk(oab, [0, 1500, 1400, 1360]);
    const rough = stepProgress(s, fix(200, 0, 300), oab, 0);
    expect({ ...rough, status: null }).toEqual({ ...s, status: null });
    expect(walk(oab, [1340], rough).phase).toBe('back');
  });

  it('has no turnaround on a loop or one-way walk', () => {
    for (const shape of ['one-way', 'loop'] as const) {
      const s = walk(plan(shape), [0, 1990, 1700, 1600, 1500]);
      expect(s.phase).toBe('out');
      expect(s.leftLabel).toBe('to the end');
      near(s.leftM, 500);
    }
  });

  it('counts the breadcrumb on a free walk', () => {
    const s = stepProgress(null, fix(10), plan(null, []), 0, 640);
    expect(s).toMatchObject({ phase: 'free', doneM: 640, leftM: null, leftLabel: null, alongM: null });
  });

  it('says which side the route is when off it, as the hiker walks', () => {
    const s = walk(oab, [0, 500]);
    const off = stepProgress(s, fix(600, 60), oab, 0);
    expect(off.off).toBe(true);
    near(off.offM, 60);
    // East of a north-going line, walking north: the route is to the west, on the left.
    expect(off.toRoute?.side).toBe('left');
    near((off.toRoute!.point[1] - LAT) * M_PER_DEG, 600);
    // The position along the line holds at the last one on it.
    near(off.alongM, 500);
    // Hysteresis: 35 m is still off, 20 m is back on.
    expect(stepProgress(off, fix(600, 35), oab, 0).off).toBe(true);
    expect(stepProgress(off, fix(600, 20), oab, 0).off).toBe(false);
  });

  it('flips that side on the way back', () => {
    const s = walk(oab, [0, 1980, 1500]);
    expect(stepProgress(s, fix(1400, 60), oab, 0).toRoute?.side).toBe('right');
  });

  describe('a loop walked against the way it is drawn', () => {
    // A 1 km square, drawn north first and back to the start from the east: 4 km round.
    const square: Point3[] = [at(0), at(1000), at(1000, 1000), at(0, 1000), at(0)];
    const loop = plan('loop', square);
    const total = totalDistanceM(square);
    /** A fix `m` metres round the square the way it is NOT drawn: east first. */
    const against = (m: number): Fix => {
      const [lon, lat] = pointAtDistance(square, total - m);
      return { lon, lat, accuracy: 10, at: 0 };
    };
    /** Steps through the fixes as the session does: the plan turned round when progress says so. */
    function round(fixes: Fix[], p = loop, from: HikeProgress | null = null) {
      let s = from;
      let current = p;
      for (const f of fixes) {
        s = stepProgress(s && JSON.parse(JSON.stringify(s)), f, current, 0);
        if (s.reversedNow) current = reversedPlan(current);
      }
      return { s: s as HikeProgress, plan: current };
    }

    it('counts done and left the way the hiker goes, turning the plan round once', () => {
      const first = round([against(0), against(50)]);
      expect(first.s.reversedNow).toBe(true);
      near(first.s.doneM, 50);
      near(first.s.leftM, total - 50);
      expect(first.s.leftLabel).toBe('to the end');
      const on = round([against(400), against(1500)], first.plan, first.s);
      expect(on.s.reversedNow).toBe(false);
      near(on.s.doneM, 1500);
      near(on.s.leftM, total - 1500);
      near(on.s.alongM, 1500);
    });

    /** A fix `m` metres round the square the way it is drawn. */
    const drawn = (m: number): Fix => {
      const [lon, lat] = pointAtDistance(square, m);
      return { lon, lat, accuracy: 10, at: 0 };
    };

    it('is not turned round by a loop walked the way it is drawn', () => {
      const { s } = round([drawn(0), drawn(50), drawn(400), drawn(1500)]);
      expect(s.reversedNow).toBe(false);
      near(s.doneM, 1500);
      near(s.leftM, total - 1500);
    });

    it('counts from where the hiker joined partway round', () => {
      // Joined 2 km round the drawing (the far corner), then walked back toward its start.
      const first = round([drawn(2000), drawn(1950)]);
      expect(first.s.reversedNow).toBe(true);
      near(first.s.doneM, 50);
      const on = round([drawn(1700)], first.plan, first.s);
      near(on.s.doneM, 300);
      near(on.s.leftM, 1700);
    });

    it('does not settle the way round on a rough fix that jumps further than DIR_M', () => {
      let s = stepProgress(null, against(0), loop, 0);
      s = stepProgress(s, { ...against(40), accuracy: 60 }, loop, 0);
      expect(s.reversedNow).toBe(false);
      expect(s.netM).not.toBeNull();
      s = stepProgress(s, against(70), loop, 0);
      expect(s.reversedNow).toBe(true);
    });

    it('says nothing of what is left, or which side the line is, until the way round is known', () => {
      let s = stepProgress(null, against(0), loop, 0);
      s = stepProgress(s, against(10), loop, 0);
      expect(s.leftM).toBeNull();
      const [lon, lat] = pointAtDistance(square, total - 10);
      s = stepProgress(s, { lon, lat: lat - 60 / M_PER_DEG, accuracy: 10, at: 0 }, loop, 0);
      expect(s.off).toBe(true);
      expect(s.toRoute).toBeNull();
    });

    it('waits for the first metres to settle which way round it is', () => {
      const { s } = round([against(0), against(10)]);
      expect(s.reversedNow).toBe(false);
      near(s.doneM, 10);
    });
  });

  describe('the zigzags below the top of Skeleton Gorge', () => {
    // The real line, from data/route-lines.geojson: just below the top it doubles back on itself
    // in switchbacks a few metres apart.
    const lines = JSON.parse(readFileSync('../data/route-lines.geojson', 'utf-8')) as {
      features: { properties: { routeId: string }; geometry: { coordinates: Point3[] } }[];
    };
    const gorge = lines.features.find((f) => f.properties.routeId === 'table-mountain--newlands-east--skeleton-gorge')!
      .geometry.coordinates;
    const total = totalDistanceM(gorge);
    const up = plan('out-and-back', gorge);
    /** A fix `m` metres up the line, moved `north` and `east` metres by GPS error. */
    const onGorge = (m: number, north = 0, east = 0): Fix => {
      const [lon, lat] = pointAtDistance(gorge, m);
      return {
        lon: lon + east / (M_PER_DEG * Math.cos((lat * Math.PI) / 180)),
        lat: lat + north / M_PER_DEG,
        accuracy: 10,
        at: 0
      };
    };
    /** Walks up with a fix every `step` metres, checking done never falls and left never grows. */
    function climb(step: number, from: number, noise = 0) {
      let s: HikeProgress | null = null;
      let worst = 0;
      for (let m = from, i = 0; m < total - 60; m += step, i++) {
        const before = s;
        s = stepProgress(s, onGorge(m, noise * Math.sin(i * 1.3), noise * Math.cos(i * 2.1)), up, 0);
        if (!before || before.joinedAtM === null) continue;
        expect(s.doneM, `done at ${m} m`).toBeGreaterThanOrEqual(before.doneM);
        expect(s.leftM!, `left at ${m} m`).toBeLessThanOrEqual(before.leftM!);
        worst = Math.max(worst, Math.abs((s.alongM as number) - m));
      }
      return worst;
    }

    it('puts a fix on the switchback it is on, however far apart the fixes', () => {
      for (const step of [20, 40, 60, 100, 150]) {
        for (const from of [0, 7, 13]) {
          expect(climb(step, from), `fixes every ${step} m from ${from} m`).toBeLessThan(5);
        }
      }
    });

    it('never counts back for GPS wander between switchbacks', () => {
      for (const step of [10, 30, 60]) expect(climb(step, 0, 8), `fixes every ${step} m`).toBeLessThan(20);
    });
  });
});
